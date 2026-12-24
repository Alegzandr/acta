//! How Acta's own requests reach the internet (ADR 0019): the updates, the
//! dictation models and, later, the vault's `vault_http`. Every `ureq`
//! agent is made here, so no call site chooses a proxy or a certificate
//! list of its own.
//!
//! The proxy of an address, in order: Acta's setting if one is set, else
//! `HTTPS_PROXY` / `ALL_PROXY` with `NO_PROXY`, else the system's
//! ([`system`]). This computer itself (`localhost`, `127.0.0.1`) never goes
//! through one. Servers are checked against the system's certificates, so a
//! company's root installed by its IT is trusted as in every browser.
//!
//! The person's setting and the proxy's password are handed over by the app
//! ([`configure`], [`set_password`]); the password is in memory only while
//! the vault is unlocked and goes nowhere but the proxy's own sign-in.

pub mod certs;
pub mod check;
pub mod proxy;
pub mod settings;
mod system;

use std::sync::RwLock;
use std::time::{Duration, Instant};

use ureq::tls::{RootCerts, TlsConfig};

pub use check::NetError;
pub use proxy::{Proxy, Scheme};
pub use settings::{ProxyMode, ProxySettings};

use crate::vault::SecretValue;
use proxy::List;

/// Where Claude Code connects: the address the terminal's proxy is for.
pub const CLAUDE_URL: &str = "https://api.anthropic.com/";

struct State {
    /// `None` until the app or the update worker has read them.
    settings: Option<ProxySettings>,
    password: Option<SecretValue>,
}

static STATE: RwLock<State> = RwLock::new(State {
    settings: None,
    password: None,
});

fn state() -> std::sync::RwLockReadGuard<'static, State> {
    STATE.read().unwrap_or_else(|p| p.into_inner())
}

/// The person's proxy setting, from the open database or a change of it.
pub fn configure(settings: ProxySettings) {
    let mut state = STATE.write().unwrap_or_else(|p| p.into_inner());
    // A password belongs to the proxy it was read for.
    if state.settings.as_ref().and_then(|s| s.address.as_ref()) != settings.address.as_ref() {
        state.password = None;
    }
    state.settings = Some(settings);
}

/// [`configure`], unless the settings are already known: the update worker
/// runs before the database is open and must not undo a later reading.
pub fn configure_first(settings: ProxySettings) {
    let mut state = STATE.write().unwrap_or_else(|p| p.into_inner());
    state.settings.get_or_insert(settings);
}

/// The manual proxy's password, while the vault is unlocked, for the proxy
/// at `address`: dropped when another one is set by now.
pub fn set_password(address: Option<&str>, password: Option<SecretValue>) {
    let mut state = STATE.write().unwrap_or_else(|p| p.into_inner());
    let current = state.settings.as_ref().and_then(|s| s.address.as_deref());
    state.password = password.filter(|_| address.is_some() && address == current);
}

/// Where a proxy came from.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Source {
    /// Acta's own setting.
    Here,
    /// This environment variable.
    Env(&'static str),
    /// The system's settings, through a PAC file.
    Pac,
    /// The system's settings.
    System,
}

/// How one address is reached.
#[derive(Clone, Debug)]
pub struct Route {
    /// `None`: directly.
    pub proxy: Option<Proxy>,
    pub source: Source,
    /// The hosts that go around the proxy, as a `NO_PROXY` value takes them.
    pub no_proxy: Vec<String>,
}

impl Route {
    fn direct(source: Source) -> Route {
        Route {
            proxy: None,
            source,
            no_proxy: Vec::new(),
        }
    }
}

/// How `url` is reached now. May wait on the system (a PAC file is
/// evaluated by Windows or macOS): call it off the UI thread.
pub fn route_for(url: &str) -> Route {
    let (settings, password) = known();
    route_with(&settings, password, env, system::lookup, url)
}

/// The settings and the password of the moment.
fn known() -> (ProxySettings, Option<SecretValue>) {
    let state = state();
    (
        state.settings.clone().unwrap_or_default(),
        state
            .password
            .as_ref()
            .map(|p| SecretValue::new(p.expose().to_owned())),
    )
}

fn env(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|v| !v.trim().is_empty())
}

/// The first of `names` that is set, in capitals or not.
fn first_env(
    env: &impl Fn(&str) -> Option<String>,
    names: &[&'static str],
) -> Option<(&'static str, String)> {
    names
        .iter()
        .find_map(|n| Some((*n, env(n).or_else(|| env(&n.to_ascii_lowercase()))?)))
}

/// Whether `url` goes through a proxy that is sent a user name or a
/// password. The system's own proxies are sent none, so it is not asked.
fn signs_in(url: &str) -> bool {
    let (settings, password) = known();
    route_with(&settings, password, env, |_| None, url)
        .proxy
        .is_some_and(|p| p.username.is_some() || p.password.is_some())
}

/// [`route_for`] on given settings, environment and system.
fn route_with(
    settings: &ProxySettings,
    password: Option<SecretValue>,
    env: impl Fn(&str) -> Option<String>,
    system: impl FnOnce(&str) -> Option<system::Found>,
    url: &str,
) -> Route {
    let Some((host, port)) = proxy::host_port(url) else {
        return Route::direct(Source::System);
    };
    let here = proxy::is_loopback(&host);
    match settings.mode {
        ProxyMode::None => return Route::direct(Source::Here),
        ProxyMode::Manual => {
            let mut route = Route::direct(Source::Here);
            let Some(mut found) = settings.proxy() else {
                return route;
            };
            // With its password in the locked vault, nothing: the name alone
            // goes with an empty password, a failed sign-in of the person's
            // account at each start.
            found.username = settings
                .username
                .clone()
                .filter(|_| password.is_some() || !settings.password_kept);
            found.password = password.map(std::sync::Arc::new);
            route.no_proxy = proxy::no_proxy_of(&settings.bypass);
            if !here && !proxy::bypassed(&host, port, &settings.bypass, List::Here) {
                route.proxy = Some(found);
            }
            return route;
        }
        ProxyMode::System => {}
    }
    if let Some((name, value)) = first_env(&env, &["HTTPS_PROXY", "ALL_PROXY"])
        && let Some(found) = Proxy::parse(&value)
    {
        let bypass =
            proxy::split_list(&first_env(&env, &["NO_PROXY"]).map_or(String::new(), |v| v.1));
        let mut route = Route::direct(Source::Env(name));
        if !here && !proxy::bypassed(&host, port, &bypass, List::Env) {
            route.proxy = Some(found);
        }
        route.no_proxy = bypass;
        return route;
    }
    if here {
        return Route::direct(Source::System);
    }
    match system(url) {
        None => Route::direct(Source::System),
        Some(found) => Route {
            proxy: found
                .proxy
                .map(Proxy::without_sign_in)
                .filter(|_| !proxy::bypassed(&host, port, &found.bypass, found.list)),
            source: if found.pac {
                Source::Pac
            } else {
                Source::System
            },
            no_proxy: proxy::no_proxy_of(&found.bypass),
        },
    }
}

/// What the terminal's environment needs for `url`'s route: nothing the
/// person's own environment already says (ADR 0019, 4). Never a user name
/// or a password.
pub fn terminal_env(extra_certs: Option<&std::path::Path>) -> Vec<(String, String)> {
    terminal_env_with(env, || route_for(CLAUDE_URL), extra_certs)
}

fn terminal_env_with(
    env: impl Fn(&str) -> Option<String>,
    route: impl FnOnce() -> Route,
    extra_certs: Option<&std::path::Path>,
) -> Vec<(String, String)> {
    let mut out = Vec::new();
    if first_env(&env, &["HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY"]).is_none() {
        let route = route();
        // Claude Code takes no SOCKS proxy: a variable naming one would
        // break what might work without.
        if let Some(proxy) = route.proxy.filter(|p| p.scheme.is_http()) {
            let address = proxy.url_without_sign_in();
            out.push(("HTTPS_PROXY".to_owned(), address.clone()));
            out.push(("HTTP_PROXY".to_owned(), address));
            if first_env(&env, &["NO_PROXY"]).is_none() {
                // The tools a session talks to on this computer.
                let mut hosts: Vec<String> =
                    ["localhost", "127.0.0.1", "::1"].map(str::to_owned).into();
                for host in route.no_proxy {
                    if !hosts.contains(&host) {
                        hosts.push(host);
                    }
                }
                out.push(("NO_PROXY".to_owned(), hosts.join(",")));
            }
        }
    }
    if env("NODE_EXTRA_CA_CERTS").is_none()
        && let Some(path) = extra_certs.and_then(|p| p.to_str())
    {
        out.push(("NODE_EXTRA_CA_CERTS".to_owned(), path.to_owned()));
    }
    out
}

/// How long a request may take.
#[derive(Clone, Copy, Debug, Default)]
pub struct Limits {
    /// To connect.
    pub connect: Option<Duration>,
    /// Without a byte arriving.
    pub per_read: Option<Duration>,
    /// From the start to the last byte.
    pub whole: Option<Duration>,
}

/// An agent for requests on `route`: the system's certificates, no redirect
/// followed (the next address may have another proxy), every status
/// returned.
pub fn agent(route: &Route, limits: Limits) -> Result<ureq::Agent, ureq::Error> {
    let proxy = route.proxy.as_ref().map(Proxy::for_ureq).transpose()?;
    Ok(ureq::Agent::config_builder()
        .proxy(proxy)
        .tls_config(
            TlsConfig::builder()
                .root_certs(RootCerts::PlatformVerifier)
                .build(),
        )
        .max_redirects(0)
        .http_status_as_error(false)
        .timeout_connect(limits.connect)
        .timeout_per_read(limits.per_read)
        .timeout_global(limits.whole)
        .user_agent(format!("Acta/{}", crate::VERSION))
        .build()
        .into())
}

/// The most redirects [`get`] follows.
const MAX_REDIRECTS: usize = 5;

/// `GET url` over HTTPS, redirects followed by hand: each address is
/// reached through its own proxy. A status other than a success is an
/// error, and `whole` covers the body too.
pub fn get(url: &str, whole: Duration) -> Result<ureq::http::Response<ureq::Body>, ureq::Error> {
    follow(url, whole, true, route_for)
}

/// [`get`] without a proxy, plain HTTP allowed: for the PAC file, which is
/// what names the proxies.
#[cfg(target_os = "macos")]
fn get_directly(
    url: &str,
    whole: Duration,
) -> Result<ureq::http::Response<ureq::Body>, ureq::Error> {
    follow(url, whole, false, |_| Route::direct(Source::System))
}

fn not_https() -> ureq::Error {
    ureq::Error::RequireHttpsOnly("not an https address".into())
}

fn follow(
    url: &str,
    whole: Duration,
    https_only: bool,
    route: impl Fn(&str) -> Route,
) -> Result<ureq::http::Response<ureq::Body>, ureq::Error> {
    let started = Instant::now();
    let mut url = url.to_owned();
    for _ in 0..=MAX_REDIRECTS {
        if https_only && !url.starts_with("https://") {
            return Err(not_https());
        }
        let left = whole
            .checked_sub(started.elapsed())
            .filter(|left| !left.is_zero())
            .ok_or(ureq::Error::Timeout(ureq::Timeout::Global))?;
        let limits = Limits {
            whole: Some(left),
            ..Limits::default()
        };
        let response = agent(&route(&url), limits)?.get(&url).call()?;
        match response.status().as_u16() {
            200..=299 => return Ok(response),
            301 | 302 | 303 | 307 | 308 => {
                url = response
                    .headers()
                    .get("location")
                    .and_then(|v| v.to_str().ok())
                    .and_then(|to| proxy::redirected(&url, to))
                    .ok_or(ureq::Error::RedirectFailed)?;
            }
            status => return Err(ureq::Error::StatusCode(status)),
        }
    }
    Err(ureq::Error::TooManyRedirects)
}

#[cfg(test)]
mod tests {
    use super::*;

    const URL: &str = "https://github.com/Alegzandr/acta";

    fn vars(pairs: &'static [(&'static str, &'static str)]) -> impl Fn(&str) -> Option<String> {
        move |name| {
            pairs
                .iter()
                .find(|(n, _)| *n == name)
                .map(|(_, v)| (*v).to_owned())
        }
    }

    fn no_system(_: &str) -> Option<system::Found> {
        None
    }

    fn system_proxy(_: &str) -> Option<system::Found> {
        Some(system::Found {
            proxy: Proxy::parse("sys.example.com:3128"),
            pac: true,
            bypass: vec!["*.intra.example.com".into(), "<local>".into()],
            list: List::Windows,
        })
    }

    fn manual() -> ProxySettings {
        ProxySettings {
            mode: ProxyMode::Manual,
            address: Some("proxy.example.com:8080".into()),
            bypass: vec!["*.example.org".into()],
            username: Some("alexandre".into()),
            entry: None,
            password_kept: false,
        }
    }

    fn label(route: &Route) -> Option<String> {
        route.proxy.as_ref().map(Proxy::label)
    }

    #[test]
    fn acta_s_setting_wins_then_the_environment_then_the_system() {
        let env = vars(&[("HTTPS_PROXY", "http://env.example.com:81")]);
        let route = route_with(&manual(), None, &env, system_proxy, URL);
        assert_eq!(label(&route).as_deref(), Some("proxy.example.com:8080"));
        assert_eq!(route.source, Source::Here);

        let system = ProxySettings::default();
        let route = route_with(&system, None, &env, system_proxy, URL);
        assert_eq!(label(&route).as_deref(), Some("env.example.com:81"));
        assert_eq!(route.source, Source::Env("HTTPS_PROXY"));

        let route = route_with(&system, None, vars(&[]), system_proxy, URL);
        assert_eq!(label(&route).as_deref(), Some("sys.example.com:3128"));
        assert_eq!(route.source, Source::Pac);

        let route = route_with(&system, None, vars(&[]), no_system, URL);
        assert!(route.proxy.is_none());
    }

    #[test]
    fn none_goes_directly_whatever_the_computer_says() {
        let none = ProxySettings {
            mode: ProxyMode::None,
            ..manual()
        };
        let env = vars(&[("HTTPS_PROXY", "http://env.example.com:81")]);
        assert!(
            route_with(&none, None, env, system_proxy, URL)
                .proxy
                .is_none()
        );
    }

    #[test]
    fn manual_without_an_address_goes_directly() {
        let empty = ProxySettings {
            address: None,
            ..manual()
        };
        let env = vars(&[("HTTPS_PROXY", "http://env.example.com:81")]);
        assert!(
            route_with(&empty, None, env, system_proxy, URL)
                .proxy
                .is_none()
        );
    }

    #[test]
    fn the_bypass_lists_apply_and_this_computer_is_never_proxied() {
        let to = |url| route_with(&manual(), None, vars(&[]), no_system, url).proxy;
        assert!(to("https://a.example.org/x").is_none());
        assert!(to("https://example.net/x").is_some());
        assert!(to("http://127.0.0.1:9000/x").is_none());
        assert!(to("http://localhost:9000/x").is_none());

        let system = ProxySettings::default();
        let to = |url| route_with(&system, None, vars(&[]), system_proxy, url).proxy;
        assert!(to("https://a.intra.example.com/").is_none());
        assert!(to("https://wiki/").is_none());
        assert!(to(URL).is_some());

        let env = vars(&[
            ("https_proxy", "http://env.example.com:81"),
            ("no_proxy", "github.com"),
        ]);
        let route = route_with(&system, None, env, system_proxy, URL);
        assert!(
            route.proxy.is_none(),
            "NO_PROXY means directly, not the system's"
        );
    }

    #[test]
    fn the_sign_in_goes_to_the_manual_proxy_only() {
        let secret = || Some(SecretValue::new("s3cret".into()));
        let route = route_with(&manual(), secret(), vars(&[]), no_system, URL);
        let proxy = route.proxy.unwrap();
        assert_eq!(proxy.username.as_deref(), Some("alexandre"));
        assert_eq!(proxy.password.as_ref().unwrap().expose(), "s3cret");
        let system = ProxySettings::default();
        let route = route_with(&system, secret(), vars(&[]), system_proxy, URL);
        assert!(route.proxy.unwrap().password.is_none());
    }

    #[test]
    fn the_terminal_gets_the_proxy_without_its_sign_in() {
        let secret = Some(SecretValue::new("s3cret".into()));
        let route = route_with(&manual(), secret, vars(&[]), no_system, CLAUDE_URL);
        let certs = std::path::Path::new("/data/certs/system-roots.pem");
        let env = terminal_env_with(vars(&[]), || route, Some(certs));
        let get = |n: &str| env.iter().find(|(k, _)| k == n).map(|(_, v)| v.as_str());
        assert_eq!(get("HTTPS_PROXY"), Some("http://proxy.example.com:8080"));
        assert_eq!(get("HTTP_PROXY"), Some("http://proxy.example.com:8080"));
        assert_eq!(
            get("NO_PROXY"),
            Some("localhost,127.0.0.1,::1,.example.org")
        );
        assert_eq!(
            get("NODE_EXTRA_CA_CERTS"),
            Some("/data/certs/system-roots.pem")
        );
        let all = format!("{env:?}");
        assert!(!all.contains("alexandre") && !all.contains("s3cret"));
    }

    #[test]
    fn the_person_s_own_environment_is_left_alone() {
        let own = vars(&[
            ("http_proxy", "http://own.example.com:1"),
            ("NODE_EXTRA_CA_CERTS", "/own.pem"),
        ]);
        let route = || route_with(&manual(), None, vars(&[]), no_system, CLAUDE_URL);
        let certs = std::path::Path::new("/data/certs/system-roots.pem");
        assert!(terminal_env_with(own, route, Some(certs)).is_empty());
        // A list of its own stays; a SOCKS proxy is not Claude Code's.
        let env = terminal_env_with(vars(&[("NO_PROXY", "a")]), route, None);
        assert!(!env.iter().any(|(k, _)| k == "NO_PROXY") && env.len() == 2);
        let socks = || Route {
            proxy: Proxy::parse("socks5://s.example.com:1080"),
            ..Route::direct(Source::System)
        };
        assert!(terminal_env_with(vars(&[]), socks, None).is_empty());
    }

    #[test]
    fn a_debug_print_shows_no_password() {
        let secret = Some(SecretValue::new("s3cret".into()));
        let route = route_with(&manual(), secret, vars(&[]), no_system, URL);
        assert!(!format!("{route:?}").contains("s3cret"));
        let env = vars(&[("HTTPS_PROXY", "http://alexandre:s3cret@p.example.com:81")]);
        let route = route_with(&ProxySettings::default(), None, env, no_system, URL);
        assert!(!format!("{route:?}").contains("s3cret"));
    }

    #[test]
    fn a_name_whose_password_is_locked_away_is_not_sent_alone() {
        let mut settings = ProxySettings {
            mode: ProxyMode::Manual,
            address: Some("proxy.example.com:8080".into()),
            username: Some("alexandre".into()),
            ..ProxySettings::default()
        };
        let name = |s: &ProxySettings, password: Option<&str>| {
            let password = password.map(|p| SecretValue::new(p.into()));
            let route = route_with(s, password, |_| None, no_system, CLAUDE_URL);
            route.proxy.unwrap().username
        };
        assert!(name(&settings, None).is_some(), "a proxy that takes a name");
        settings.password_kept = true;
        assert_eq!(name(&settings, None), None);
        assert!(name(&settings, Some("s3cret")).is_some());
    }

    /// Through the proxy and the certificates of the machine that runs it.
    #[test]
    #[ignore = "network"]
    fn a_page_is_fetched_with_the_system_s_certificates() {
        let page = get(URL, Duration::from_secs(20)).unwrap();
        assert_eq!(page.status().as_u16(), 200);
    }
}
