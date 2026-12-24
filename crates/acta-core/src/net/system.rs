//! The proxy the computer itself is set to use (ADR 0019, 2). Windows:
//! WinHTTP, a PAC file or automatic detection evaluated by Windows. macOS:
//! CFNetwork, the settings `scutil --proxy` shows, a PAC file evaluated by
//! the system's own script engine. Linux: GNOME's manual proxy, when there
//! is one; a PAC file there is not evaluated.

use super::proxy::{List, Proxy};

/// What the system says of one address.
#[derive(Debug)]
pub(super) struct Found {
    /// `None`: directly.
    pub proxy: Option<Proxy>,
    /// From a PAC file or automatic detection.
    pub pac: bool,
    /// The system's list of hosts that go around the proxy.
    pub bypass: Vec<String>,
    pub list: List,
}

/// The system's answer for `url`; `None` when no proxy is set. Blocks: a
/// PAC file may have to be downloaded.
pub(super) fn lookup(url: &str) -> Option<Found> {
    #[cfg(windows)]
    return windows::lookup(url);
    #[cfg(target_os = "macos")]
    return macos::lookup(url);
    #[cfg(not(any(windows, target_os = "macos")))]
    return gnome::lookup(url);
}

/// What is known of the PAC files. One on a company's network is out of
/// reach from home: it is waited for once, not at each request.
#[cfg(any(windows, target_os = "macos", test))]
struct Answers {
    /// Each file asked lately, and when it failed if it did.
    seen: std::sync::Mutex<Vec<(String, Option<std::time::Instant>)>>,
    /// Held while a file that has never answered is asked.
    first: std::sync::Mutex<()>,
}

#[cfg(any(windows, target_os = "macos"))]
static ANSWERS: Answers = Answers::new();

/// Failures are forgotten: a test of the connection asks again.
pub(super) fn look_again() {
    #[cfg(any(windows, target_os = "macos"))]
    ANSWERS.forget();
}

#[cfg(any(windows, target_os = "macos", test))]
impl Answers {
    const fn new() -> Self {
        Answers {
            seen: std::sync::Mutex::new(Vec::new()),
            first: std::sync::Mutex::new(()),
        }
    }

    fn seen(&self) -> std::sync::MutexGuard<'_, Vec<(String, Option<std::time::Instant>)>> {
        self.seen.lock().unwrap_or_else(|p| p.into_inner())
    }

    fn forget(&self) {
        self.seen().clear();
    }

    /// `ask`'s answer, or `None` at once when `pac` failed less than `keep`
    /// ago. Requests at the same time wait for the first one's answer, and
    /// run side by side once the file has given one.
    fn attempt<T>(
        &self,
        pac: &str,
        keep: std::time::Duration,
        ask: impl FnOnce() -> Option<T>,
    ) -> Option<T> {
        let state = || self.seen().iter().find(|(p, _)| p == pac).map(|(_, f)| *f);
        let failed =
            |state| matches!(state, Some(Some(at)) if std::time::Instant::elapsed(&at) < keep);
        let mut now = state();
        let _first = (now != Some(None)).then(|| {
            let turn = self.first.lock().unwrap_or_else(|p| p.into_inner());
            now = state();
            turn
        });
        if failed(now) {
            return None;
        }
        let answer = ask();
        let mut seen = self.seen();
        seen.retain(|(p, _)| p != pac);
        let failure = answer.is_none().then(std::time::Instant::now);
        seen.push((pac.to_owned(), failure));
        answer
    }
}

/// The proxy for an `https` address in Windows' own notation: one for
/// everything (`proxy:8080`), or one per kind
/// (`http=a:80;https=b:81;socks=c:1080`). The first that applies.
#[cfg(any(windows, test))]
fn from_windows(text: &str) -> Option<Proxy> {
    let parts: Vec<&str> = text
        .split([';', ' '])
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .collect();
    let kind = |name: &str| {
        parts.iter().find_map(|p| {
            let (k, v) = p.split_once('=')?;
            k.trim().eq_ignore_ascii_case(name).then_some(v.trim())
        })
    };
    if let Some(https) = kind("https") {
        return Proxy::parse(https);
    }
    if let Some(all) = parts.iter().find(|p| !p.contains('=')) {
        return Proxy::parse(all);
    }
    let socks = kind("socks")?;
    Proxy::parse(&match socks.contains("://") {
        true => socks.to_owned(),
        false => format!("socks4://{socks}"),
    })
}

#[cfg(windows)]
mod windows {
    use std::ptr::{null, null_mut};
    use std::time::Duration;

    use windows_sys::Win32::Foundation::{GetLastError, GlobalFree};
    use windows_sys::Win32::Networking::WinHttp::{
        ERROR_WINHTTP_LOGIN_FAILURE, WINHTTP_ACCESS_TYPE_NAMED_PROXY, WINHTTP_ACCESS_TYPE_NO_PROXY,
        WINHTTP_AUTO_DETECT_TYPE_DHCP, WINHTTP_AUTO_DETECT_TYPE_DNS_A,
        WINHTTP_AUTOPROXY_AUTO_DETECT, WINHTTP_AUTOPROXY_CONFIG_URL, WINHTTP_AUTOPROXY_OPTIONS,
        WINHTTP_CURRENT_USER_IE_PROXY_CONFIG, WINHTTP_PROXY_INFO, WinHttpCloseHandle,
        WinHttpGetIEProxyConfigForCurrentUser, WinHttpGetProxyForUrl, WinHttpOpen,
        WinHttpSetTimeouts,
    };

    use super::{ANSWERS, Found, List, from_windows};
    use crate::net::proxy::split_list;

    /// How long each step of fetching a PAC file may take.
    const STEP_MS: i32 = 3_000;
    /// How long a PAC file that failed, and a network without one, are
    /// remembered.
    const LOOK_AGAIN: Duration = Duration::from_secs(60);
    const DETECT_AGAIN: Duration = Duration::from_secs(5 * 60);

    /// Takes a string WinHTTP allocated, and frees it.
    ///
    /// # Safety
    /// `text` is null or a NUL-terminated string from `GlobalAlloc`, not
    /// used again.
    unsafe fn taken(text: *mut u16) -> Option<String> {
        if text.is_null() {
            return None;
        }
        // SAFETY: NUL-terminated, as the caller promises.
        let owned = unsafe {
            let len = (0..).take_while(|i| *text.add(*i) != 0).count();
            String::from_utf16_lossy(std::slice::from_raw_parts(text, len))
        };
        // SAFETY: allocated by WinHTTP with `GlobalAlloc`, freed once.
        unsafe { GlobalFree(text.cast()) };
        Some(owned).filter(|t| !t.trim().is_empty())
    }

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain([0]).collect()
    }

    pub fn lookup(url: &str) -> Option<Found> {
        let mut config = WINHTTP_CURRENT_USER_IE_PROXY_CONFIG::default();
        // SAFETY: a valid out pointer; the strings it fills are taken below.
        if unsafe { WinHttpGetIEProxyConfigForCurrentUser(&mut config) } == 0 {
            return None;
        }
        // SAFETY: each string is WinHTTP's, taken once.
        let (pac, proxy, bypass) = unsafe {
            (
                taken(config.lpszAutoConfigUrl),
                taken(config.lpszProxy),
                taken(config.lpszProxyBypass),
            )
        };
        if config.fAutoDetect != 0 || pac.is_some() {
            // "Automatically detect settings" is on by default, and on most
            // networks there is nothing to detect.
            let keep = match pac {
                Some(_) => LOOK_AGAIN,
                None => DETECT_AGAIN,
            };
            let detect = config.fAutoDetect != 0;
            let found = ANSWERS.attempt(pac.as_deref().unwrap_or(""), keep, || {
                automatic(url, detect, pac.as_deref())
            });
            if found.is_some() {
                return found;
            }
        }
        // As browsers do: the fixed proxy when the automatic one gave nothing.
        Some(Found {
            proxy: Some(from_windows(&proxy?)?),
            pac: false,
            bypass: split_list(&bypass.unwrap_or_default()),
            list: List::Windows,
        })
    }

    /// The PAC file's answer, or `None` when there is none to evaluate.
    fn automatic(url: &str, detect: bool, pac: Option<&str>) -> Option<Found> {
        let agent = wide("Acta");
        // SAFETY: a NUL-terminated name; no proxy strings are needed.
        let session = unsafe {
            WinHttpOpen(
                agent.as_ptr(),
                WINHTTP_ACCESS_TYPE_NO_PROXY,
                null(),
                null(),
                0,
            )
        };
        if session.is_null() {
            return None;
        }
        // SAFETY: an open session.
        unsafe { WinHttpSetTimeouts(session, STEP_MS, STEP_MS, STEP_MS, STEP_MS) };
        let url = wide(url);
        let pac = pac.map(wide);
        let mut options = WINHTTP_AUTOPROXY_OPTIONS::default();
        if detect {
            options.dwFlags |= WINHTTP_AUTOPROXY_AUTO_DETECT;
            options.dwAutoDetectFlags =
                WINHTTP_AUTO_DETECT_TYPE_DHCP | WINHTTP_AUTO_DETECT_TYPE_DNS_A;
        }
        if let Some(pac) = &pac {
            options.dwFlags |= WINHTTP_AUTOPROXY_CONFIG_URL;
            options.lpszAutoConfigUrl = pac.as_ptr();
        }
        let mut info = WINHTTP_PROXY_INFO {
            dwAccessType: WINHTTP_ACCESS_TYPE_NO_PROXY,
            lpszProxy: null_mut(),
            lpszProxyBypass: null_mut(),
        };
        // SAFETY: an open session, NUL-terminated strings that outlive the
        // calls, valid in and out structures. Signing in to the server of
        // the PAC file is tried only once it asks, as Microsoft advises.
        let answered = unsafe {
            let mut ok = WinHttpGetProxyForUrl(session, url.as_ptr(), &mut options, &mut info);
            if ok == 0 && GetLastError() == ERROR_WINHTTP_LOGIN_FAILURE {
                options.fAutoLogonIfChallenged = 1;
                ok = WinHttpGetProxyForUrl(session, url.as_ptr(), &mut options, &mut info);
            }
            WinHttpCloseHandle(session);
            ok != 0
        };
        // SAFETY: WinHTTP's strings, or null, taken once.
        let (proxy, bypass) = unsafe { (taken(info.lpszProxy), taken(info.lpszProxyBypass)) };
        if !answered {
            return None;
        }
        let named = info.dwAccessType == WINHTTP_ACCESS_TYPE_NAMED_PROXY;
        Some(Found {
            proxy: proxy.filter(|_| named).and_then(|p| from_windows(&p)),
            pac: true,
            bypass: split_list(&bypass.unwrap_or_default()),
            list: List::Windows,
        })
    }

    #[cfg(test)]
    mod tests {
        /// Whatever this machine is set to, asking is safe.
        #[test]
        fn the_system_answers() {
            for _ in 0..3 {
                let _ = super::lookup("https://github.com/");
            }
        }
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use std::io::Read as _;
    use std::ptr::{null, null_mut};
    use std::sync::Mutex;
    use std::time::{Duration, Instant};

    use core_foundation::array::{CFArray, CFArrayRef};
    use core_foundation::base::{CFType, TCFType};
    use core_foundation::dictionary::{CFDictionary, CFDictionaryRef};
    use core_foundation::error::CFErrorRef;
    use core_foundation::number::CFNumber;
    use core_foundation::string::{CFString, CFStringRef};
    use core_foundation::url::{CFURL, CFURLCreateWithString, CFURLRef};

    use super::{ANSWERS, Found, List, Proxy};
    use crate::net::proxy::Scheme;

    #[link(name = "CFNetwork", kind = "framework")]
    unsafe extern "C" {
        static kCFProxyTypeKey: CFStringRef;
        static kCFProxyHostNameKey: CFStringRef;
        static kCFProxyPortNumberKey: CFStringRef;
        static kCFProxyAutoConfigurationURLKey: CFStringRef;
        static kCFProxyAutoConfigurationJavaScriptKey: CFStringRef;
        static kCFProxyTypeHTTP: CFStringRef;
        static kCFProxyTypeHTTPS: CFStringRef;
        static kCFProxyTypeSOCKS: CFStringRef;
        static kCFProxyTypeAutoConfigurationURL: CFStringRef;
        static kCFProxyTypeAutoConfigurationJavaScript: CFStringRef;

        fn CFNetworkCopySystemProxySettings() -> CFDictionaryRef;
        fn CFNetworkCopyProxiesForURL(url: CFURLRef, settings: CFDictionaryRef) -> CFArrayRef;
        fn CFNetworkCopyProxiesForAutoConfigurationScript(
            script: CFStringRef,
            url: CFURLRef,
            error: *mut CFErrorRef,
        ) -> CFArrayRef;
    }

    type Dict = CFDictionary<CFString, CFType>;

    /// How long the PAC file may take to arrive, and how long it is kept.
    const FETCH: Duration = Duration::from_secs(3);
    const KEEP: Duration = Duration::from_secs(60);
    const MAX_SCRIPT: u64 = 1024 * 1024;

    /// One of CFNetwork's constant names.
    fn name(constant: CFStringRef) -> CFString {
        // SAFETY: a constant string of the framework, never null.
        unsafe { CFString::wrap_under_get_rule(constant) }
    }

    fn address(url: &str) -> Option<CFURL> {
        let url = CFString::new(url);
        // SAFETY: a live string, the default allocator and no base; the
        // result is owned, or null for what is not an address.
        unsafe {
            let made = CFURLCreateWithString(null(), url.as_concrete_TypeRef(), null());
            (!made.is_null()).then(|| CFURL::wrap_under_create_rule(made))
        }
    }

    /// The dictionaries of an array CFNetwork returned; nothing for null.
    ///
    /// # Safety
    /// `array` is null or an owned array of dictionaries with string keys.
    unsafe fn proxies(array: CFArrayRef) -> Vec<Dict> {
        if array.is_null() {
            return Vec::new();
        }
        // SAFETY: owned by the caller, given to this wrapper; its items are
        // dictionaries, retained one by one before it goes.
        unsafe {
            let array: CFArray = CFArray::wrap_under_create_rule(array);
            array
                .get_all_values()
                .into_iter()
                .map(|item| Dict::wrap_under_get_rule(item as CFDictionaryRef))
                .collect()
        }
    }

    fn string(dict: &Dict, key: CFString) -> Option<String> {
        dict.find(&key)?
            .downcast::<CFString>()
            .map(|s| s.to_string())
    }

    /// The proxy of one of CFNetwork's answers; `None` for a direct one.
    fn read(dict: &Dict) -> Option<Proxy> {
        // SAFETY: constants of the framework.
        let (kind_key, host_key, port_key, http, https, socks) = unsafe {
            (
                name(kCFProxyTypeKey),
                name(kCFProxyHostNameKey),
                name(kCFProxyPortNumberKey),
                name(kCFProxyTypeHTTP),
                name(kCFProxyTypeHTTPS),
                name(kCFProxyTypeSOCKS),
            )
        };
        let kind = string(dict, kind_key)?;
        // "HTTPS" is the proxy for https addresses, spoken to over HTTP.
        let scheme = if http == kind.as_str() || https == kind.as_str() {
            Scheme::Http
        } else if socks == kind.as_str() {
            Scheme::Socks5
        } else {
            return None;
        };
        let port = dict
            .find(&port_key)
            .and_then(|n| n.downcast::<CFNumber>())
            .and_then(|n| n.to_i64())
            .and_then(|n| u16::try_from(n).ok())
            .filter(|n| *n > 0);
        let host = string(dict, host_key)?;
        let mut proxy = Proxy::parse(&match port {
            Some(port) => format!("{}:{port}", crate::net::proxy::bracketed(&host)),
            None => crate::net::proxy::bracketed(&host),
        })?;
        proxy.scheme = scheme;
        Some(proxy)
    }

    pub fn lookup(url: &str) -> Option<Found> {
        // SAFETY: returns an owned dictionary, or null.
        let settings: Dict = unsafe {
            let settings = CFNetworkCopySystemProxySettings();
            if settings.is_null() {
                return None;
            }
            Dict::wrap_under_create_rule(settings)
        };
        let target = address(url)?;
        // SAFETY: both arguments live across the call; the result is owned.
        let answers = unsafe {
            proxies(CFNetworkCopyProxiesForURL(
                target.as_concrete_TypeRef(),
                settings.as_concrete_TypeRef(),
            ))
        };
        let first = answers.first()?;
        // SAFETY: constants of the framework.
        let (kind_key, by_url, by_script, url_key, script_key) = unsafe {
            (
                name(kCFProxyTypeKey),
                name(kCFProxyTypeAutoConfigurationURL),
                name(kCFProxyTypeAutoConfigurationJavaScript),
                name(kCFProxyAutoConfigurationURLKey),
                name(kCFProxyAutoConfigurationJavaScriptKey),
            )
        };
        let kind = string(first, kind_key)?;
        let script = if by_url == kind.as_str() {
            let at = first.find(&url_key)?.downcast::<CFURL>()?;
            let name = at.get_string().to_string();
            Some(ANSWERS.attempt(&name, KEEP, || fetched(&name, &at))?)
        } else if by_script == kind.as_str() {
            Some(string(first, script_key)?)
        } else {
            None
        };
        let bypass = exceptions(&settings);
        Some(match script {
            Some(script) => Found {
                proxy: evaluate(&script, &target)?,
                pac: true,
                bypass: Vec::new(),
                list: List::Windows,
            },
            None => Found {
                proxy: Some(read(first)?),
                pac: false,
                bypass,
                list: List::Windows,
            },
        })
    }

    /// "Bypass proxy settings for these hosts".
    fn exceptions(settings: &Dict) -> Vec<String> {
        let Some(list) = settings.find(CFString::from_static_string("ExceptionsList")) else {
            return Vec::new();
        };
        let Some(list) = list.downcast::<CFArray>() else {
            return Vec::new();
        };
        list.get_all_values()
            .into_iter()
            .filter_map(|item| {
                // SAFETY: an item of a live array; its type is checked.
                unsafe { CFType::wrap_under_get_rule(item) }
                    .downcast::<CFString>()
                    .map(|s| s.to_string())
            })
            .collect()
    }

    /// The PAC file at `url`, asked for directly, kept a minute.
    fn fetched(url: &str, at: &CFURL) -> Option<String> {
        static KEPT: Mutex<Option<(String, Instant, String)>> = Mutex::new(None);
        let mut kept = KEPT.lock().unwrap_or_else(|p| p.into_inner());
        if let Some((of, since, script)) = &*kept
            && of == url
            && since.elapsed() < KEEP
        {
            return Some(script.clone());
        }
        let mut script = String::new();
        if url.starts_with("file:") {
            std::fs::File::open(at.to_path()?)
                .ok()?
                .take(MAX_SCRIPT)
                .read_to_string(&mut script)
                .ok()?;
        } else {
            crate::net::get_directly(url, FETCH)
                .ok()?
                .into_body()
                .into_reader()
                .take(MAX_SCRIPT)
                .read_to_string(&mut script)
                .ok()?;
        }
        *kept = Some((url.to_owned(), Instant::now(), script.clone()));
        Some(script)
    }

    /// The script's first answer for `url`: `Some(None)` is a direct
    /// connection, `None` a script that failed.
    fn evaluate(script: &str, url: &CFURL) -> Option<Option<Proxy>> {
        let script = CFString::new(script);
        let mut error: CFErrorRef = null_mut();
        // SAFETY: both arguments live across the call; the array is owned,
        // and so is an error, released by its wrapper.
        let answers = unsafe {
            let array = CFNetworkCopyProxiesForAutoConfigurationScript(
                script.as_concrete_TypeRef(),
                url.as_concrete_TypeRef(),
                &mut error,
            );
            if !error.is_null() {
                drop(core_foundation::error::CFError::wrap_under_create_rule(
                    error,
                ));
            }
            proxies(array)
        };
        Some(read(answers.first()?))
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn the_system_answers() {
            let _ = lookup("https://github.com/");
        }

        #[test]
        fn a_pac_file_is_evaluated_by_the_system() {
            let script = "function FindProxyForURL(url, host) {
                if (dnsDomainIs(host, '.example.org')) return 'DIRECT';
                return 'PROXY proxy.example.com:8080; DIRECT';
            }";
            let answer =
                |url: &str| evaluate(script, &address(url).unwrap()).map(|p| p.map(|p| p.label()));
            assert_eq!(
                answer("https://github.com/"),
                Some(Some("proxy.example.com:8080".into()))
            );
            assert_eq!(answer("https://a.example.org/"), Some(None));
        }
    }
}

#[cfg(any(test, not(any(windows, target_os = "macos"))))]
mod gnome {
    use super::{Found, List, Proxy};

    #[cfg(not(any(windows, target_os = "macos")))]
    pub fn lookup(_url: &str) -> Option<Found> {
        use std::process::Command;
        use std::time::Duration;
        let mut command = Command::new("gsettings");
        command.args(["list-recursively", "org.gnome.system.proxy"]);
        let out = crate::process::output_within(&mut command, Duration::from_secs(2)).ok()??;
        if !out.status.success() {
            return None;
        }
        read(&String::from_utf8_lossy(&out.stdout))
    }

    /// The manual proxy in what `gsettings list-recursively` prints: the
    /// one for `https`, else the SOCKS one.
    pub fn read(settings: &str) -> Option<Found> {
        let value = |schema: &str, key: &str| {
            settings.lines().find_map(|line| {
                let mut parts = line.trim().splitn(3, ' ');
                (parts.next() == Some(schema) && parts.next() == Some(key))
                    .then(|| parts.next().unwrap_or("").trim())
            })
        };
        let text = |v: &str| v.trim_matches(['\'', '"']).to_owned();
        const PROXY: &str = "org.gnome.system.proxy";
        if text(value(PROXY, "mode")?) != "manual" {
            return None;
        }
        let one = |kind: &str, scheme: &str| {
            let schema = format!("{PROXY}.{kind}");
            let host = text(value(&schema, "host")?);
            let port: u16 = value(&schema, "port")?.parse().ok()?;
            if host.is_empty() || port == 0 {
                return None;
            }
            Proxy::parse(&format!(
                "{scheme}://{}:{port}",
                crate::net::proxy::bracketed(&host)
            ))
        };
        let bypass = value(PROXY, "ignore-hosts")
            .unwrap_or("")
            .trim_start_matches("@as ")
            .trim_matches(['[', ']'])
            .split(',')
            .map(|h| text(h.trim()))
            .filter(|h| !h.is_empty())
            .collect();
        Some(Found {
            proxy: Some(one("https", "http").or_else(|| one("socks", "socks5"))?),
            pac: false,
            bypass,
            list: List::Here,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_pac_file_that_failed_is_not_waited_for_again() {
        let minute = std::time::Duration::from_secs(60);
        let failures = Answers::new();
        let asked = std::cell::Cell::new(0);
        let ask = |pac: &str, keep, answer: Option<u8>| {
            failures.attempt(pac, keep, || {
                asked.set(asked.get() + 1);
                answer
            })
        };
        assert_eq!(ask("a", minute, None), None);
        assert_eq!(ask("a", minute, Some(1)), None, "remembered");
        assert_eq!(ask("b", minute, Some(2)), Some(2), "another file");
        assert_eq!(ask("a", std::time::Duration::ZERO, Some(3)), Some(3));
        assert_eq!(ask("a", minute, Some(4)), Some(4), "answers again");
        assert_eq!(ask("b", minute, None), None);
        failures.forget();
        assert_eq!(ask("b", minute, Some(5)), Some(5), "forgotten");
        assert_eq!(asked.get(), 6);
    }

    #[test]
    fn windows_notation_gives_the_https_proxy() {
        let label = |t: &str| from_windows(t).map(|p| p.url_without_sign_in());
        assert_eq!(
            label("proxy.example.com:8080").as_deref(),
            Some("http://proxy.example.com:8080")
        );
        assert_eq!(
            label("http=a:80;https=b:81;ftp=c:82").as_deref(),
            Some("http://b:81")
        );
        assert_eq!(label("a:80;b:81").as_deref(), Some("http://a:80"));
        assert_eq!(label("socks=s:1080").as_deref(), Some("socks4://s:1080"));
        assert_eq!(label("http=a:80"), None, "not for https addresses");
        assert_eq!(label(""), None);
    }

    #[test]
    fn gnome_s_manual_proxy_is_read() {
        let text = "org.gnome.system.proxy autoconfig-url ''\n\
            org.gnome.system.proxy ignore-hosts ['localhost', '127.0.0.0/8', '*.example.org']\n\
            org.gnome.system.proxy mode 'manual'\n\
            org.gnome.system.proxy.http host 'a.example.com'\n\
            org.gnome.system.proxy.http port 80\n\
            org.gnome.system.proxy.https host 'b.example.com'\n\
            org.gnome.system.proxy.https port 8080\n\
            org.gnome.system.proxy.socks host ''\n\
            org.gnome.system.proxy.socks port 0\n";
        let found = gnome::read(text).unwrap();
        assert_eq!(found.proxy.unwrap().label(), "b.example.com:8080");
        assert_eq!(found.bypass, ["localhost", "127.0.0.0/8", "*.example.org"]);
        assert!(gnome::read(&text.replace("'manual'", "'none'")).is_none());
        assert!(gnome::read(&text.replace("'b.example.com'", "''")).is_none());
        let none = text.replace("['localhost', '127.0.0.0/8', '*.example.org']", "@as []");
        assert!(gnome::read(&none).unwrap().bypass.is_empty());
    }
}
