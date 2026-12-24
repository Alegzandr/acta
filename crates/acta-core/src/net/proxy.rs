//! A proxy's address: how it is written, shown and handed to `ureq`, and
//! the lists of hosts that go around it.

use std::sync::Arc;

use crate::vault::SecretValue;

/// How a proxy is spoken to.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Scheme {
    Http,
    Https,
    Socks4,
    Socks5,
}

impl Scheme {
    fn parse(text: &str) -> Option<Scheme> {
        Some(match text.to_ascii_lowercase().as_str() {
            "http" => Scheme::Http,
            "https" => Scheme::Https,
            "socks4" | "socks4a" => Scheme::Socks4,
            "socks" | "socks5" | "socks5h" => Scheme::Socks5,
            _ => return None,
        })
    }

    pub fn is_http(self) -> bool {
        matches!(self, Scheme::Http | Scheme::Https)
    }

    fn default_port(self) -> u16 {
        match self {
            Scheme::Http => 80,
            Scheme::Https => 443,
            Scheme::Socks4 | Scheme::Socks5 => 1080,
        }
    }
}

/// A proxy, with what it is signed in to with. Its `Debug` shows no
/// password ([`SecretValue`]'s shows nothing).
#[derive(Clone, Debug)]
pub struct Proxy {
    pub scheme: Scheme,
    /// Lowercase, an IPv6 address without its brackets.
    pub host: String,
    pub port: u16,
    pub username: Option<String>,
    pub password: Option<Arc<SecretValue>>,
}

impl Proxy {
    /// An address as an environment variable or the system writes it:
    /// `host`, `host:port` or a URL, credentials included.
    pub fn parse(text: &str) -> Option<Proxy> {
        let text = text.trim();
        let (scheme, rest) = match text.split_once("://") {
            Some((s, rest)) => (Scheme::parse(s)?, rest),
            None => (Scheme::Http, text),
        };
        let authority = rest.split(['/', '?', '#']).next()?;
        let (sign_in, address) = match authority.rsplit_once('@') {
            Some((s, a)) => (Some(s), a),
            None => (None, authority),
        };
        let (host, port) = split_host_port(address)?;
        let (username, password) = match sign_in.map(|s| s.split_once(':').unwrap_or((s, ""))) {
            Some((user, pass)) => (
                Some(percent_decoded(user)),
                (!pass.is_empty()).then(|| Arc::new(SecretValue::new(percent_decoded(pass)))),
            ),
            None => (None, None),
        };
        Some(Proxy {
            scheme,
            host,
            port: port.unwrap_or(scheme.default_port()),
            username,
            password,
        })
    }

    /// An address as a person types it in Settings: `host:port`,
    /// `http://host:port` or a bracketed IPv6 address with a port. Nothing
    /// else, a user name included.
    pub fn parse_typed(text: &str) -> Option<Proxy> {
        let text = text.trim();
        let text = match text.get(..7) {
            Some(s) if s.eq_ignore_ascii_case("http://") => &text[7..],
            _ => text,
        };
        let text = text.strip_suffix('/').unwrap_or(text);
        let (host, port) = split_host_port(text)?;
        Some(Proxy {
            scheme: Scheme::Http,
            host,
            port: port?,
            username: None,
            password: None,
        })
    }

    /// `host:port`, as it is shown and stored.
    pub fn label(&self) -> String {
        format!("{}:{}", bracketed(&self.host), self.port)
    }

    pub(super) fn without_sign_in(self) -> Proxy {
        Proxy {
            username: None,
            password: None,
            ..self
        }
    }

    /// `http://host:port`: what the terminal's `HTTPS_PROXY` holds.
    pub fn url_without_sign_in(&self) -> String {
        let scheme = match self.scheme {
            Scheme::Http => "http",
            Scheme::Https => "https",
            Scheme::Socks4 => "socks4",
            Scheme::Socks5 => "socks5",
        };
        format!("{scheme}://{}", self.label())
    }

    pub(super) fn for_ureq(&self) -> Result<ureq::Proxy, ureq::Error> {
        let mut builder = ureq::Proxy::builder(match self.scheme {
            Scheme::Http => ureq::ProxyProtocol::Http,
            Scheme::Https => ureq::ProxyProtocol::Https,
            Scheme::Socks4 => ureq::ProxyProtocol::Socks4,
            Scheme::Socks5 => ureq::ProxyProtocol::Socks5h,
        })
        .host(&bracketed(&self.host))
        .port(self.port);
        if self.username.is_some() || self.password.is_some() {
            builder = builder.username(self.username.as_deref().unwrap_or(""));
        }
        if let Some(password) = &self.password {
            builder = builder.password(password.expose());
        }
        builder.build()
    }
}

/// An IPv6 address in brackets, any other host as it is.
pub(super) fn bracketed(host: &str) -> String {
    if host.contains(':') {
        format!("[{host}]")
    } else {
        host.to_owned()
    }
}

/// `host`, `host:port`, `[v6]` or `[v6]:port`; the host in lowercase and
/// without brackets.
fn split_host_port(text: &str) -> Option<(String, Option<u16>)> {
    let port_of = |text: &str| {
        text.bytes()
            .all(|b| b.is_ascii_digit())
            .then(|| text.parse::<u16>().ok().filter(|p| *p > 0))
            .flatten()
    };
    if let Some(rest) = text.strip_prefix('[') {
        let (host, after) = rest.split_once(']')?;
        host.parse::<std::net::Ipv6Addr>().ok()?;
        let port = match after.strip_prefix(':') {
            Some(p) => Some(port_of(p)?),
            None if after.is_empty() => None,
            None => return None,
        };
        return Some((host.to_ascii_lowercase(), port));
    }
    let (host, port) = match text.split_once(':') {
        Some((h, p)) => (h, Some(port_of(p)?)),
        None => (text, None),
    };
    let host = host.strip_suffix('.').unwrap_or(host);
    let plain = !host.is_empty()
        && host.len() <= 253
        && host.split('.').all(|label| {
            !label.is_empty()
                && label
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        });
    plain.then(|| (host.to_ascii_lowercase(), port))
}

fn percent_decoded(text: &str) -> String {
    let bytes = text.as_bytes();
    let hex = |b: u8| (b as char).to_digit(16).map(|d| d as u8);
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && let (Some(a), Some(b)) = (
                bytes.get(i + 1).copied().and_then(hex),
                bytes.get(i + 2).copied().and_then(hex),
            )
        {
            out.push(a * 16 + b);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).unwrap_or_else(|_| text.to_owned())
}

/// The host and port of an `http` or `https` address.
pub(super) fn host_port(url: &str) -> Option<(String, u16)> {
    let (scheme, rest) = url.split_once("://")?;
    let default = match scheme.to_ascii_lowercase().as_str() {
        "https" => 443,
        "http" => 80,
        _ => return None,
    };
    let authority = rest.split(['/', '?', '#']).next()?;
    let (host, port) = split_host_port(authority)?;
    Some((host, port.unwrap_or(default)))
}

/// A redirect's `Location` against the address that gave it: a whole
/// address, or a path on the same host.
pub(super) fn redirected(base: &str, to: &str) -> Option<String> {
    if to.contains("://") {
        return host_port(to).map(|_| to.to_owned());
    }
    if to.starts_with('/') && !to.starts_with("//") {
        let after = base.find("://")? + 3;
        let end = base[after..]
            .find(['/', '?', '#'])
            .map_or(base.len(), |i| after + i);
        return Some(format!("{}{to}", &base[..end]));
    }
    None
}

pub(super) fn is_loopback(host: &str) -> bool {
    host == "localhost"
        || host.ends_with(".localhost")
        || host
            .parse::<std::net::IpAddr>()
            .is_ok_and(|ip| ip.is_loopback())
}

/// Whose list of hosts it is: each has its own rules.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum List {
    /// `NO_PROXY`: a name covers its subdomains too, as for curl.
    Env,
    /// Acta's Bypass and GNOME's: a name is that host, `*.` a whole domain.
    Here,
    /// Windows' and macOS's: `*` anywhere, `<local>` for names without a dot.
    Windows,
}

/// `a, b;c d` as its parts.
pub fn split_list(text: &str) -> Vec<String> {
    text.split([',', ';', ' ', '\t', '\n', '\r'])
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .collect()
}

/// Whether `host` goes around the proxy.
pub(super) fn bypassed(host: &str, port: u16, list: &[String], rules: List) -> bool {
    list.iter().any(|p| matches(host, port, p, rules))
}

fn matches(host: &str, port: u16, pattern: &str, rules: List) -> bool {
    let pattern = pattern.trim().to_ascii_lowercase();
    let pattern = pattern
        .strip_prefix("https://")
        .or_else(|| pattern.strip_prefix("http://"))
        .unwrap_or(&pattern);
    if pattern == "<local>" {
        return !host.contains(['.', ':']);
    }
    // `host:port`, never the colons of a bare IPv6 address.
    let (name, only) = match pattern.rsplit_once(':') {
        Some((h, p)) if !h.contains(':') || h.ends_with(']') => (h, p.parse::<u16>().ok()),
        _ => (pattern, None),
    };
    if only.is_some_and(|p| p != port) {
        return false;
    }
    let name = name.trim_start_matches('[').trim_end_matches(']');
    if name.is_empty() {
        return false;
    }
    if name == "*" {
        return true;
    }
    let under = |domain: &str| {
        host == domain
            || host
                .strip_suffix(domain)
                .is_some_and(|before| before.ends_with('.'))
    };
    if rules == List::Windows {
        return glob(name, host);
    }
    match name.strip_prefix("*.").or_else(|| name.strip_prefix('.')) {
        Some(domain) => !domain.is_empty() && under(domain),
        None if name.contains('*') => glob(name, host),
        None if rules == List::Env => under(name),
        None => host == name,
    }
}

/// `*` stands for any run of characters.
fn glob(pattern: &str, text: &str) -> bool {
    let mut parts = pattern.split('*');
    let first = parts.next().unwrap_or("");
    let Some(mut rest) = text.strip_prefix(first) else {
        return false;
    };
    let Some(last) = parts.next_back() else {
        return rest.is_empty();
    };
    for part in parts {
        match rest.find(part) {
            Some(i) => rest = &rest[i + part.len()..],
            None => return false,
        }
    }
    rest.ends_with(last)
}

/// A bypass list as `NO_PROXY` says it: `*.example.com` is `.example.com`;
/// what it has no word for is left out.
pub(super) fn no_proxy_of(list: &[String]) -> Vec<String> {
    list.iter()
        .filter_map(|p| {
            let p = p.trim();
            let p = match p.strip_prefix("*.") {
                Some(domain) => format!(".{domain}"),
                None => p.to_owned(),
            };
            (p == "*" || !p.is_empty() && !p.contains(['*', '<', ',', '/'])).then_some(p)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_typed_address_takes_a_host_and_a_port_only() {
        for (typed, label) in [
            ("proxy.example.com:8080", "proxy.example.com:8080"),
            (" http://Proxy.example.com:8080/ ", "proxy.example.com:8080"),
            ("proxy:3128", "proxy:3128"),
            ("10.0.0.1:80", "10.0.0.1:80"),
            ("[2001:DB8::1]:8080", "[2001:db8::1]:8080"),
        ] {
            assert_eq!(
                Proxy::parse_typed(typed).map(|p| p.label()).as_deref(),
                Some(label),
                "{typed}"
            );
        }
        for bad in [
            "",
            "proxy.example.com",
            "proxy.example.com:",
            "proxy.example.com:0",
            "proxy.example.com:99999",
            "proxy.example.com:+80",
            "https://proxy.example.com:8080",
            "socks5://proxy.example.com:1080",
            "alexandre:x@proxy.example.com:8080",
            "proxy.example.com:8080/pac",
            "2001:db8::1:8080",
            "[nope]:8080",
            "a b:80",
            "é:80",
        ] {
            assert!(Proxy::parse_typed(bad).is_none(), "{bad:?}");
        }
    }

    #[test]
    fn a_variable_s_address_keeps_its_sign_in_apart() {
        let p = Proxy::parse("http://alexandre:p%40ss@proxy.example.com:81/").unwrap();
        assert_eq!(p.username.as_deref(), Some("alexandre"));
        assert_eq!(p.password.as_ref().unwrap().expose(), "p@ss");
        assert_eq!(p.label(), "proxy.example.com:81");
        assert_eq!(p.url_without_sign_in(), "http://proxy.example.com:81");
        let u = p.for_ureq().unwrap();
        assert_eq!(u.username(), Some("alexandre"));
        assert_eq!(u.password(), Some("p@ss"));
        assert_eq!((u.host(), u.port()), ("proxy.example.com", 81));

        assert_eq!(Proxy::parse("proxy").unwrap().port, 80);
        assert_eq!(Proxy::parse("socks5h://s").unwrap().port, 1080);
        assert!(Proxy::parse("ftp://proxy").is_none());
        let v6 = Proxy::parse("http://[::1]:81").unwrap();
        assert_eq!(v6.for_ureq().unwrap().port(), 81);
    }

    #[test]
    fn each_list_has_its_rules() {
        let on = |pattern: &str, host: &str, rules| matches(host, 443, pattern, rules);
        for rules in [List::Env, List::Here] {
            assert!(on("*.example.com", "a.b.example.com", rules));
            assert!(on(".example.com", "a.example.com", rules));
            assert!(on("*.example.com", "example.com", rules), "a whole domain");
            assert!(!on("*.example.com", "notexample.com", rules));
            assert!(on("*", "anything", rules));
            assert!(on("Example.com:443", "example.com", rules));
            assert!(!on("example.com:80", "example.com", rules));
            assert!(on("::1", "::1", rules) && on("[::1]:443", "::1", rules));
        }
        assert!(on("example.com", "a.example.com", List::Env));
        assert!(!on("example.com", "a.example.com", List::Here));
        assert!(on("<local>", "wiki", List::Windows));
        assert!(!on("<local>", "wiki.example.com", List::Windows));
        assert!(on("10.*", "10.1.2.3", List::Windows));
        assert!(on("*intra*.com", "a.intranet.com", List::Windows));
        assert!(!on("*intra*.com", "a.intranet.org", List::Windows));
        assert!(!on("aXbXa", "axbxa.com", List::Windows));
    }

    #[test]
    fn a_bypass_list_becomes_no_proxy() {
        let list = split_list("localhost, *.example.com;<local>;10.*;169.254/16");
        assert_eq!(no_proxy_of(&list), ["localhost", ".example.com"]);
    }

    #[test]
    fn redirects_stay_whole_addresses() {
        let to = |t| redirected("https://a.example.com/x?y", t);
        assert_eq!(to("/z").as_deref(), Some("https://a.example.com/z"));
        assert_eq!(to("https://b.org/z").as_deref(), Some("https://b.org/z"));
        assert_eq!(to("//b.org/z"), None);
        assert_eq!(to("z"), None);
        assert_eq!(to("ftp://b.org/z"), None);
    }
}
