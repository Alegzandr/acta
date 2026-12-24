//! Why a request did not get through, in words a person can act on, and
//! Settings > Network's "Test connection" (components-app.md 5).
//!
//! `ureq` says that a proxy refused or that a certificate is not trusted,
//! not how the proxy wants its sign-in nor who issued the certificate.
//! After such a failure one more connection asks for just that: no request
//! goes through it, and a proxy that refused the password is not sent it
//! again.

use std::io::{Read as _, Write as _};
use std::net::{TcpStream, ToSocketAddrs as _};
use std::sync::mpsc::RecvTimeoutError;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use base64::Engine as _;
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{ClientConfig, ClientConnection, DigitallySignedStruct, SignatureScheme};

use super::proxy::{self, Proxy, Scheme};
use super::{Limits, Route, agent, certs, route_for};

/// Why a request failed (the `net.err.*` sentences). Never a password: a
/// reason is cleaned before it is kept.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum NetError {
    ProxyRefused,
    /// The proxy wants a user name and a password, or others.
    ProxyAuth,
    /// The proxy takes only the Windows sign-in (NTLM or Kerberos).
    WindowsSignIn,
    /// Not trusted; who issued it.
    Certificate(String),
    /// This host has no address: the server's or the proxy's.
    HostNotFound(String),
    /// No answer after this many seconds.
    Timeout(u64),
    /// The server, or a filter in its place, answered with this status.
    Status(u16),
    /// As the system says it.
    Other(String),
}

impl std::fmt::Display for NetError {
    /// For the log: the kind only, never a host or a reason.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            NetError::ProxyRefused => "the proxy refused",
            NetError::ProxyAuth => "the proxy asks for a password",
            NetError::WindowsSignIn => "the proxy asks for the Windows sign-in",
            NetError::Certificate(_) => "the certificate is not trusted",
            NetError::HostNotFound(_) => "host not found",
            NetError::Timeout(_) => "timeout",
            NetError::Status(_) => "the server refused",
            NetError::Other(_) => "the connection failed",
        })
    }
}

/// How long the extra connection may take at each step.
const ASK: Duration = Duration::from_secs(4);

/// The reason of `error`, a request to `url` on `route` that had `limit` to
/// answer. May connect once more.
pub fn explain(error: &ureq::Error, url: &str, route: &Route, limit: Duration) -> NetError {
    let (host, port) = proxy::host_port(url).unwrap_or_default();
    let by_proxy = route.proxy.as_ref();
    match error {
        ureq::Error::Timeout(_) => NetError::Timeout(limit.as_secs()),
        ureq::Error::HostNotFound => {
            NetError::HostNotFound(by_proxy.map_or(host, |p| p.host.clone()))
        }
        ureq::Error::ConnectProxyFailed(reason) => match (reason.contains("407"), by_proxy) {
            (true, Some(proxy)) => sign_in_wanted(proxy, url),
            // It hung up without an answer, which may be about the password.
            _ if !reason.contains("responded") => NetError::Other(without_sign_in(reason)),
            _ => NetError::ProxyRefused,
        },
        ureq::Error::ConnectionFailed if by_proxy.is_some() => NetError::ProxyRefused,
        ureq::Error::Rustls(e) => not_trusted(e, url, by_proxy),
        ureq::Error::Io(e) => {
            if let Some(tls) = e.get_ref().and_then(|e| e.downcast_ref::<rustls::Error>()) {
                return not_trusted(tls, url, by_proxy);
            }
            match e.kind() {
                std::io::ErrorKind::TimedOut => NetError::Timeout(limit.as_secs()),
                std::io::ErrorKind::ConnectionRefused if by_proxy.is_some() => {
                    NetError::ProxyRefused
                }
                // A name without an address has no kind of its own.
                _ => {
                    let (host, port) = match by_proxy {
                        Some(proxy) => (proxy.host.clone(), proxy.port),
                        None => (host, port),
                    };
                    if (host.as_str(), port).to_socket_addrs().is_err() {
                        NetError::HostNotFound(host)
                    } else {
                        NetError::Other(without_sign_in(&e.to_string()))
                    }
                }
            }
        }
        other => NetError::Other(without_sign_in(&other.to_string())),
    }
}

fn not_trusted(error: &rustls::Error, url: &str, proxy: Option<&Proxy>) -> NetError {
    match error {
        rustls::Error::InvalidCertificate(_) => issuer_of(url, proxy).map_or_else(
            || NetError::Other(without_sign_in(&error.to_string())),
            NetError::Certificate,
        ),
        other => NetError::Other(without_sign_in(&other.to_string())),
    }
}

/// Any `user:password@` taken out: a reason can quote a proxy's address.
fn without_sign_in(reason: &str) -> String {
    reason
        .split(' ')
        .map(|word| {
            let Some((before, after)) = word.rsplit_once('@') else {
                return word.to_owned();
            };
            let scheme = before.find("://").map_or("", |i| &before[..i + 3]);
            format!("{scheme}{after}")
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// A plain connection to `host`, each step bounded.
fn connect(host: &str, port: u16) -> Option<TcpStream> {
    let address = (host, port).to_socket_addrs().ok()?.next()?;
    let stream = TcpStream::connect_timeout(&address, ASK).ok()?;
    stream.set_read_timeout(Some(ASK)).ok()?;
    stream.set_write_timeout(Some(ASK)).ok()?;
    Some(stream)
}

/// Asks an HTTP proxy for a tunnel to `url`'s host: the stream and the
/// head of its answer, lowercase. `sign_in` sends the proxy's user name and
/// password.
fn tunnel(proxy: &Proxy, url: &str, sign_in: bool) -> Option<(TcpStream, String)> {
    if proxy.scheme != Scheme::Http {
        return None;
    }
    let (host, port) = proxy::host_port(url)?;
    let target = format!("{}:{port}", proxy::bracketed(&host));
    let mut stream = connect(&proxy.host, proxy.port)?;
    let mut request = zeroize::Zeroizing::new(format!(
        "CONNECT {target} HTTP/1.1\r\nHost: {target}\r\nUser-Agent: Acta/{}\r\n",
        crate::VERSION
    ));
    if sign_in && (proxy.username.is_some() || proxy.password.is_some()) {
        let pair = zeroize::Zeroizing::new(format!(
            "{}:{}",
            proxy.username.as_deref().unwrap_or(""),
            proxy.password.as_ref().map_or("", |p| p.expose())
        ));
        let basic = zeroize::Zeroizing::new(
            base64::engine::general_purpose::STANDARD.encode(pair.as_bytes()),
        );
        request.push_str("Proxy-Authorization: Basic ");
        request.push_str(&basic);
        request.push_str("\r\n");
    }
    request.push_str("\r\n");
    stream.write_all(request.as_bytes()).ok()?;
    let started = Instant::now();
    // Byte by byte: what follows the head is the server's.
    let mut head = Vec::new();
    let mut byte = [0u8];
    while !head.ends_with(b"\r\n\r\n") {
        if head.len() > 16 * 1024 || started.elapsed() > ASK || stream.read(&mut byte).ok()? == 0 {
            return None;
        }
        head.push(byte[0]);
    }
    Some((stream, String::from_utf8_lossy(&head).to_ascii_lowercase()))
}

/// What a proxy that answered 407 takes: a password, or only Windows'.
fn sign_in_wanted(proxy: &Proxy, url: &str) -> NetError {
    // Without the password: a proxy that just refused it counts the failures,
    // and too many lock the person's account.
    match tunnel(proxy, url, false) {
        Some((_, head)) => ways_in(&head),
        None => NetError::ProxyAuth,
    }
}

fn ways_in(head: &str) -> NetError {
    let ways: Vec<&str> = head
        .lines()
        .filter_map(|l| l.strip_prefix("proxy-authenticate:"))
        .flat_map(|v| v.split(','))
        .filter_map(|v| v.split_whitespace().next())
        .collect();
    let windows = |w: &&str| matches!(*w, "ntlm" | "negotiate" | "kerberos");
    if !ways.contains(&"basic") && ways.iter().any(windows) {
        NetError::WindowsSignIn
    } else {
        NetError::ProxyAuth
    }
}

/// Keeps who issued the server's certificate, and trusts nothing.
#[derive(Debug)]
struct Issuer {
    schemes: Vec<SignatureScheme>,
    seen: Mutex<Option<String>>,
}

impl ServerCertVerifier for Issuer {
    fn verify_server_cert(
        &self,
        end_entity: &CertificateDer<'_>,
        _: &[CertificateDer<'_>],
        _: &ServerName<'_>,
        _: &[u8],
        _: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        *self.seen.lock().unwrap_or_else(|p| p.into_inner()) = certs::issuer(end_entity);
        Err(rustls::CertificateError::UnknownIssuer.into())
    }

    fn verify_tls12_signature(
        &self,
        _: &[u8],
        _: &CertificateDer<'_>,
        _: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        Err(rustls::CertificateError::BadSignature.into())
    }

    fn verify_tls13_signature(
        &self,
        _: &[u8],
        _: &CertificateDer<'_>,
        _: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        Err(rustls::CertificateError::BadSignature.into())
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.schemes.clone()
    }
}

/// Who issued the certificate `url`'s server shows, a company's proxy that
/// opens the traffic included.
fn issuer_of(url: &str, proxy: Option<&Proxy>) -> Option<String> {
    let (host, port) = proxy::host_port(url)?;
    let mut stream = match proxy {
        Some(proxy) => {
            let (stream, head) = tunnel(proxy, url, true)?;
            head.split(' ').nth(1).filter(|s| *s == "200")?;
            stream
        }
        None => connect(&host, port)?,
    };
    let provider = rustls::crypto::aws_lc_rs::default_provider();
    let issuer = Arc::new(Issuer {
        schemes: provider
            .signature_verification_algorithms
            .supported_schemes(),
        seen: Mutex::new(None),
    });
    let config = ClientConfig::builder_with_provider(Arc::new(provider))
        .with_safe_default_protocol_versions()
        .ok()?
        .dangerous()
        .with_custom_certificate_verifier(issuer.clone())
        .with_no_client_auth();
    let name = ServerName::try_from(host).ok()?;
    let mut tls = ClientConnection::new(Arc::new(config), name).ok()?;
    // Always ends in an error: the verifier accepts no certificate.
    let _ = tls.complete_io(&mut stream);
    issuer.seen.lock().unwrap_or_else(|p| p.into_inner()).take()
}

/// A place Acta reaches.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Target {
    Updates,
    Models,
    Claude,
}

impl Target {
    pub const ALL: [Target; 3] = [Target::Updates, Target::Models, Target::Claude];

    pub fn host(self) -> &'static str {
        match self {
            Target::Updates => "github.com",
            Target::Models => "huggingface.co",
            Target::Claude => "api.anthropic.com",
        }
    }

    pub fn url(self) -> String {
        match self {
            Target::Updates => format!("{}/releases/latest", crate::REPO_URL),
            _ => format!("https://{}/", self.host()),
        }
    }
}

/// The longest a place is waited for.
pub const TEST_LIMIT: Duration = Duration::from_secs(10);

/// "Test connection": every place, one `HEAD` request each as Acta makes
/// them, [`TEST_LIMIT`] at most, finding the proxy included. `report` gets
/// each answer as it comes and says whether to go on. Blocks.
pub fn check_all(report: impl Fn(Target, Result<(), NetError>) -> bool + Sync) {
    super::system::look_again();
    let places = Target::ALL.map(|t| (t, super::signs_in(&t.url())));
    in_turn(&places, |t| check_url(t.url(), TEST_LIMIT), report);
}

/// The places side by side, but for those behind a proxy that is sent a
/// password: one after the other, until one ends in a way that may be a
/// refused password, whose answer the rest take. A SOCKS proxy, or one that
/// just hangs up, does not say so. A place that got through proves the
/// password, and the rest are then all tried. Several failures lock an account.
fn in_turn(
    places: &[(Target, bool)],
    check: impl Fn(Target) -> Result<(), NetError> + Sync,
    report: impl Fn(Target, Result<(), NetError>) -> bool + Sync,
) {
    let (check, report) = (&check, &report);
    std::thread::scope(|scope| {
        for (place, _) in places.iter().filter(|(_, signs_in)| !signs_in) {
            scope.spawn(move || report(*place, check(*place)));
        }
        let (mut refused, mut proven) = (None, false);
        for (place, _) in places.iter().filter(|(_, signs_in)| *signs_in) {
            let answer = refused.clone().unwrap_or_else(|| check(*place));
            proven |= matches!(
                answer,
                Ok(()) | Err(NetError::Certificate(_) | NetError::Status(_))
            );
            // Not reached, or a tunnel refused for another reason.
            if !proven && !matches!(answer, Err(NetError::ProxyRefused)) {
                refused = Some(answer.clone());
            }
            if !report(*place, answer) {
                return;
            }
        }
    });
}

fn check_url(url: String, limit: Duration) -> Result<(), NetError> {
    let (done, answer) = std::sync::mpsc::channel();
    let spawned = std::thread::Builder::new()
        .name("acta-net-check".into())
        .spawn(move || {
            let route = route_for(&url);
            let _ = done.send(head(&url, &route, limit));
        });
    if let Err(e) = spawned {
        return Err(NetError::Other(e.to_string()));
    }
    match answer.recv_timeout(limit) {
        Ok(answer) => answer,
        Err(RecvTimeoutError::Timeout) => Err(NetError::Timeout(limit.as_secs())),
        Err(RecvTimeoutError::Disconnected) => Err(NetError::Other("the check stopped".into())),
    }
}

fn head(url: &str, route: &Route, limit: Duration) -> Result<(), NetError> {
    let limits = Limits {
        whole: Some(limit),
        ..Limits::default()
    };
    let answer = agent(route, limits).and_then(|agent| agent.head(url).call());
    match answer.map(|r| r.status().as_u16()) {
        // Any answer of the server is a connection, except a refusal, which
        // is how a filter says no.
        Ok(status @ (403 | 451 | 500..)) => Err(NetError::Status(status)),
        Ok(_) => Ok(()),
        Err(e) => Err(explain(&e, url, route, limit)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::net::Source;
    use crate::net::certs::tests::LEAF;
    use rustls::pki_types::PrivateKeyDer;
    use rustls::pki_types::pem::PemObject as _;
    use std::net::TcpListener;

    const URL: &str = "https://places.example.com/";
    const LIMIT: Duration = Duration::from_secs(10);

    fn through(proxy: &str) -> Route {
        Route {
            proxy: Some(Proxy::parse(proxy).unwrap()),
            ..Route::direct(Source::Here)
        }
    }

    /// Reads a request's head.
    fn request(stream: &mut TcpStream) -> String {
        let mut head = Vec::new();
        let mut byte = [0u8];
        while !head.ends_with(b"\r\n\r\n") && stream.read(&mut byte).unwrap_or(0) == 1 {
            head.push(byte[0]);
        }
        String::from_utf8(head).unwrap()
    }

    /// A proxy that answers every tunnel with `answer`, then runs `then`;
    /// its address and the requests it saw.
    fn proxy(
        answer: &'static str,
        then: impl Fn(TcpStream) + Send + 'static,
    ) -> (String, Arc<Mutex<Vec<String>>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap().to_string();
        let seen = Arc::new(Mutex::new(Vec::new()));
        let kept = Arc::clone(&seen);
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let head = request(&mut stream);
                kept.lock().unwrap().push(head);
                let _ = stream.write_all(answer.as_bytes());
                then(stream);
            }
        });
        (address, seen)
    }

    /// The server side of a TLS handshake with the test certificate.
    fn serve_tls(mut stream: TcpStream) {
        let key = include_bytes!("testdata/leaf.key");
        let config = rustls::ServerConfig::builder_with_provider(Arc::new(
            rustls::crypto::aws_lc_rs::default_provider(),
        ))
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_no_client_auth()
        .with_single_cert(
            vec![CertificateDer::from_pem_slice(LEAF).unwrap()],
            PrivateKeyDer::from_pem_slice(key).unwrap(),
        )
        .unwrap();
        let mut tls = rustls::ServerConnection::new(Arc::new(config)).unwrap();
        let _ = tls.complete_io(&mut stream);
    }

    #[test]
    fn a_proxy_that_wants_a_password_says_so() {
        let (at, seen) = proxy(
            "HTTP/1.1 407 No\r\nProxy-Authenticate: NTLM\r\nProxy-Authenticate: Basic realm=\"x\"\r\nContent-Length: 0\r\n\r\n",
            |_| {},
        );
        let route = through(&format!("http://alexandre:s3cret@{at}"));
        assert_eq!(head(URL, &route, LIMIT), Err(NetError::ProxyAuth));
        let seen = seen.lock().unwrap();
        // alexandre:s3cret, to the proxy and only there.
        assert!(seen[0].contains("Basic YWxleGFuZHJlOnMzY3JldA=="));
        assert_eq!(seen.len(), 2);
        let again = seen[1].to_ascii_lowercase();
        assert!(!again.contains("proxy-authorization"), "a wrong one, twice");
        assert!(seen[0].starts_with("CONNECT places.example.com:443 "));
    }

    #[test]
    fn a_proxy_that_takes_only_windows_sign_in_says_so() {
        let (at, _) = proxy(
            "HTTP/1.1 407 No\r\nProxy-Authenticate: Negotiate\r\nProxy-Authenticate: NTLM\r\nContent-Length: 0\r\n\r\n",
            |_| {},
        );
        let route = through(&at);
        assert_eq!(head(URL, &route, LIMIT), Err(NetError::WindowsSignIn));
    }

    #[test]
    fn a_proxy_that_refuses_or_is_not_there() {
        let (at, _) = proxy("HTTP/1.1 403 No\r\nContent-Length: 0\r\n\r\n", |_| {});
        assert_eq!(head(URL, &through(&at), LIMIT), Err(NetError::ProxyRefused));
        let gone = TcpListener::bind("127.0.0.1:0").unwrap();
        let at = gone.local_addr().unwrap().to_string();
        drop(gone);
        assert_eq!(head(URL, &through(&at), LIMIT), Err(NetError::ProxyRefused));
    }

    #[test]
    fn a_name_without_an_address_is_said() {
        // `.invalid` never resolves (RFC 6761).
        let route = through("proxy.invalid:8080");
        let missing = |host: &str| Err(NetError::HostNotFound(host.into()));
        assert_eq!(head(URL, &route, LIMIT), missing("proxy.invalid"));
        let direct = Route::direct(Source::System);
        assert_eq!(
            head("https://places.invalid/", &direct, LIMIT),
            missing("places.invalid")
        );
    }

    #[test]
    fn an_unknown_certificate_names_its_issuer() {
        let untrusted = Err(NetError::Certificate("Example Corp Root CA".into()));
        // A company's proxy that opens the traffic.
        let (at, _) = proxy("HTTP/1.1 200 OK\r\n\r\n", serve_tls);
        assert_eq!(head(URL, &through(&at), LIMIT), untrusted);
        // A server reached directly.
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                serve_tls(stream.unwrap());
            }
        });
        let direct = Route::direct(Source::System);
        let url = format!("https://127.0.0.1:{port}/");
        assert_eq!(head(&url, &direct, LIMIT), untrusted);
    }

    #[test]
    fn silence_ends_at_the_limit() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        let limit = Duration::from_secs(1);
        assert_eq!(check_url(url, limit), Err(NetError::Timeout(1)));
    }

    #[test]
    fn a_socks_proxy_that_refuses_the_password_is_not_a_plain_refusal() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let at = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let mut read = [0u8; 256];
                // Version 5, a user name wanted, then refused.
                let _ = stream.read(&mut read);
                let _ = stream.write_all(&[5, 2]);
                let _ = stream.read(&mut read);
                let _ = stream.write_all(&[1, 1]);
            }
        });
        let route = through(&format!("socks5://alexandre:wrong@{at}"));
        let answer = head(URL, &route, LIMIT);
        assert!(matches!(answer, Err(NetError::Other(_))), "{answer:?}");
    }

    #[test]
    fn a_proxy_that_hangs_up_is_not_a_plain_refusal() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let at = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let _ = stream.unwrap().read(&mut [0u8; 1024]);
            }
        });
        let route = through(&format!("http://alexandre:wrong@{at}"));
        let answer = head(URL, &route, LIMIT);
        assert!(matches!(answer, Err(NetError::Other(_))), "{answer:?}");
    }

    #[test]
    fn a_place_that_got_through_proves_the_password() {
        let asked = Mutex::new(0);
        in_turn(
            &Target::ALL.map(|t| (t, true)),
            |_| {
                let mut asked = asked.lock().unwrap();
                *asked += 1;
                match *asked {
                    1 => Ok(()),
                    _ => Err(NetError::Other("closed".into())),
                }
            },
            |_, _| true,
        );
        assert_eq!(asked.into_inner().unwrap(), 3);
    }

    #[test]
    fn a_wrong_password_is_tried_once() {
        let run = |places: [bool; 3], answer: Result<(), NetError>| {
            let asked = Mutex::new(0);
            let told = Mutex::new(Vec::new());
            let places: Vec<_> = Target::ALL.into_iter().zip(places).collect();
            in_turn(
                &places,
                |_| {
                    *asked.lock().unwrap() += 1;
                    answer.clone()
                },
                |_, a| {
                    told.lock().unwrap().push(a);
                    true
                },
            );
            assert_eq!(told.into_inner().unwrap(), vec![answer.clone(); 3]);
            asked.into_inner().unwrap()
        };
        assert_eq!(run([true; 3], Err(NetError::ProxyAuth)), 1);
        assert_eq!(run([true; 3], Err(NetError::Timeout(10))), 1);
        assert_eq!(run([true; 3], Err(NetError::Other("closed".into()))), 1);
        assert_eq!(run([true; 3], Err(NetError::Status(403))), 3);
        assert_eq!(run([false, true, true], Err(NetError::ProxyAuth)), 2);
        assert_eq!(run([true; 3], Err(NetError::ProxyRefused)), 3);
        assert_eq!(run([false; 3], Ok(())), 3);
    }

    #[test]
    fn a_reason_never_quotes_a_password() {
        for (reason, clean) in [
            (
                "bad proxy http://alexandre:s3cret@p.example.com:80 here",
                "bad proxy http://p.example.com:80 here",
            ),
            ("alexandre:s3@cret@p.example.com", "p.example.com"),
            ("connection reset", "connection reset"),
        ] {
            assert_eq!(without_sign_in(reason), clean);
        }
    }

    #[test]
    fn the_ways_in_are_read_in_one_line_or_several() {
        assert_eq!(
            ways_in("http/1.1 407 no\r\nproxy-authenticate: negotiate, ntlm\r\n\r\n"),
            NetError::WindowsSignIn
        );
        assert_eq!(
            ways_in("http/1.1 407 no\r\nproxy-authenticate: ntlm, basic realm=\"a\"\r\n\r\n"),
            NetError::ProxyAuth
        );
        assert_eq!(ways_in("http/1.1 407 no\r\n\r\n"), NetError::ProxyAuth);
    }
}
