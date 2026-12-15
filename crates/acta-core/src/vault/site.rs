//! An entry's sites (components-vault.md, Entry page, Sites): what the
//! person types, normalised to an origin. Sign-in fills only on a page
//! whose origin matches one (ADR 0018, 6), so the stored form is exact.

use crate::error::{Error, Result};

/// The most sites an entry holds.
pub const SITES_MAX: usize = 20;

fn invalid() -> Error {
    Error::Invalid("type a host like github.com or an address like https://github.com".into())
}

/// `github.com`, `https://github.com/login?x=1`, `HTTP://LocalHost:5173`
/// or `*.example.com` as an origin: the scheme (`https` when none is
/// typed; only `http` and `https`), the lowercased host and the port, the
/// path, query and fragment dropped. A `*.` wildcard is allowed as the
/// first label only, over a registrable name, never over a public suffix
/// of the Public Suffix List (`*.com`, `*.co.uk`, `*.github.io`), which
/// would match strangers' sites;
/// credentials (`user@host`) are refused.
pub fn normalise_site(text: &str) -> Result<String> {
    let text = text.trim();
    let (scheme, rest) = match text.split_once("://") {
        Some((s, rest)) => (s.to_ascii_lowercase(), rest),
        None => ("https".to_owned(), text),
    };
    if scheme != "https" && scheme != "http" {
        return Err(invalid());
    }
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.contains('@') || authority.is_empty() {
        return Err(invalid());
    }
    let (host, port) = split_port(authority, &scheme)?;
    let host = host.to_ascii_lowercase();
    let host = host.strip_suffix('.').unwrap_or(&host);
    if host.starts_with('[') {
        let inner = host
            .strip_prefix('[')
            .and_then(|h| h.strip_suffix(']'))
            .ok_or_else(invalid)?;
        if inner.is_empty()
            || !inner
                .chars()
                .all(|c| c.is_ascii_hexdigit() || c == ':' || c == '.')
        {
            return Err(invalid());
        }
    } else {
        let labels: Vec<&str> = host.split('.').collect();
        // `*.example.com`, never `*.com` nor `*.co.uk`: what follows `*.`
        // must hold a registrable name (the `psl` crate's list, private
        // domains included; `cargo update -p psl` refreshes it).
        let over = host.strip_prefix("*.").unwrap_or("");
        let registrable = labels.len() > 2 && psl::domain(over.as_bytes()).is_some();
        for (i, label) in labels.iter().enumerate() {
            let wildcard = i == 0 && *label == "*" && registrable;
            let plain = !label.is_empty()
                && label.len() <= 63
                && label
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
                && !label.starts_with('-')
                && !label.ends_with('-');
            if !(wildcard || plain) {
                return Err(invalid());
            }
        }
    }
    Ok(match port {
        Some(p) => format!("{scheme}://{host}:{p}"),
        None => format!("{scheme}://{host}"),
    })
}

/// The host and port of an authority; the scheme's default port is
/// dropped.
fn split_port<'a>(authority: &'a str, scheme: &str) -> Result<(&'a str, Option<u16>)> {
    let (host, port) = if let Some(end) = authority.rfind(']') {
        match authority[end + 1..].strip_prefix(':') {
            Some(p) => (&authority[..=end], Some(p)),
            None if end + 1 == authority.len() => (authority, None),
            None => return Err(invalid()),
        }
    } else {
        match authority.split_once(':') {
            Some((h, p)) => (h, Some(p)),
            None => (authority, None),
        }
    };
    let port = match port {
        None => None,
        Some(p) if !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()) => Some(
            p.parse::<u16>()
                .ok()
                .filter(|p| *p > 0)
                .ok_or_else(invalid)?,
        ),
        Some(_) => return Err(invalid()),
    };
    let default = if scheme == "https" { 443 } else { 80 };
    Ok((host, port.filter(|p| *p != default)))
}

/// How a site is shown: the host, with the scheme only when it is not
/// `https` (`github.com`, `http://localhost:5173`).
pub fn site_label(site: &str) -> &str {
    site.strip_prefix("https://").unwrap_or(site)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sites_are_normalised_to_origins() {
        for (typed, stored) in [
            ("github.com", "https://github.com"),
            ("  GitHub.COM  ", "https://github.com"),
            ("https://github.com/login?return=1#x", "https://github.com"),
            ("HTTP://LocalHost:5173/app", "http://localhost:5173"),
            ("*.example.com", "https://*.example.com"),
            ("*.example.co.uk", "https://*.example.co.uk"),
            ("*.alexandre.github.io", "https://*.alexandre.github.io"),
            ("*.example.internal", "https://*.example.internal"),
            ("https://github.com:443", "https://github.com"),
            ("http://example.com:80", "http://example.com"),
            ("https://example.com:80", "https://example.com:80"),
            ("http://intranet:8080", "http://intranet:8080"),
            ("example.com.", "https://example.com"),
            ("http://[::1]:3000", "http://[::1]:3000"),
            ("api.github.com", "https://api.github.com"),
        ] {
            assert_eq!(normalise_site(typed).unwrap(), stored, "{typed}");
        }
    }

    #[test]
    fn invalid_sites_are_refused() {
        for bad in [
            "",
            "https://",
            "ftp://example.com",
            "javascript:alert(1)",
            "user:pass@example.com",
            "https://alexandre@example.com",
            "a.*.example.com",
            "*example.com",
            "*",
            "*.com",
            "*.co.uk",
            "*.github.io",
            "*.myshopify.com",
            "*.gov.in",
            "*.s3.amazonaws.com",
            "exa mple.com",
            "example..com",
            "-example.com",
            "example.com:0",
            "example.com:99999",
            "example.com:+80",
            "[::1",
        ] {
            assert!(normalise_site(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn labels_drop_https_only() {
        assert_eq!(site_label("https://github.com"), "github.com");
        assert_eq!(site_label("http://localhost:5173"), "http://localhost:5173");
        assert_eq!(site_label("https://*.example.com"), "*.example.com");
    }
}
