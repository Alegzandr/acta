//! The system's own root certificates, for Claude Code in the terminal
//! (ADR 0019, 4): those Mozilla's list lacks, a company's among them,
//! written once per start as a PEM that `NODE_EXTRA_CA_CERTS` names. Public
//! certificates only, nothing of the person's.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use base64::Engine as _;
use rustls::pki_types::CertificateDer;

use crate::fsutil;

/// In the data directory.
const DIR: &str = "certs";
const FILE: &str = "system-roots.pem";

static DATA_DIR: OnceLock<PathBuf> = OnceLock::new();

/// Where [`exported`] writes, told once the database is open.
pub fn keep_in(data_dir: &Path) {
    let _ = DATA_DIR.set(data_dir.to_owned());
}

/// The exported file, or `None` when the system trusts nothing more than
/// Mozilla's list, or before [`keep_in`]. The first call of the process
/// writes it, any other waits for that one: call it off the UI thread.
pub fn exported() -> Option<PathBuf> {
    static EXPORTED: OnceLock<Option<PathBuf>> = OnceLock::new();
    let data_dir = DATA_DIR.get()?;
    EXPORTED
        .get_or_init(|| {
            let found = rustls_native_certs::load_native_certs().certs;
            export(data_dir, &found).ok().flatten()
        })
        .clone()
}

/// Writes what `roots` have beyond Mozilla's list; `None` when nothing.
fn export(data_dir: &Path, roots: &[CertificateDer<'_>]) -> std::io::Result<Option<PathBuf>> {
    let path = data_dir.join(DIR).join(FILE);
    let extra = beyond_mozilla(roots);
    if extra.is_empty() {
        // One left by an earlier start names roots since removed.
        let _ = std::fs::remove_file(&path);
        return Ok(None);
    }
    let text = pem(&extra);
    if std::fs::read(&path).ok().as_deref() != Some(text.as_bytes()) {
        fsutil::create_private_dir(&data_dir.join(DIR))?;
        fsutil::write_private_atomic(&path, text.as_bytes())?;
    }
    Ok(Some(path))
}

/// The roots whose name and key are not in Mozilla's list, once each.
fn beyond_mozilla<'a>(roots: &'a [CertificateDer<'a>]) -> Vec<&'a CertificateDer<'a>> {
    let known: HashSet<(&[u8], &[u8])> = webpki_roots::TLS_SERVER_ROOTS
        .iter()
        .map(|a| (a.subject.as_ref(), a.subject_public_key_info.as_ref()))
        .collect();
    let mut seen: HashSet<&'a [u8]> = HashSet::new();
    roots
        .iter()
        .filter(|&cert| {
            webpki::anchor_from_trusted_cert(cert).is_ok_and(|a| {
                !known.contains(&(a.subject.as_ref(), a.subject_public_key_info.as_ref()))
            }) && seen.insert(cert.as_ref())
        })
        .collect()
}

fn pem(certs: &[&CertificateDer<'_>]) -> String {
    let mut out = String::new();
    for cert in certs {
        let text = base64::engine::general_purpose::STANDARD.encode(cert.as_ref());
        out.push_str("-----BEGIN CERTIFICATE-----\n");
        for line in text.as_bytes().chunks(64) {
            out.push_str(std::str::from_utf8(line).unwrap_or_default());
            out.push('\n');
        }
        out.push_str("-----END CERTIFICATE-----\n");
    }
    out
}

/// The name a certificate was issued by, as people read it: its common
/// name, else its organisation. Only for a message: nothing is decided on
/// it, and a certificate that is not one gives nothing.
pub(super) fn issuer(cert: &[u8]) -> Option<String> {
    const COMMON_NAME: &[u8] = &[0x55, 4, 3];
    const ORGANISATION: &[u8] = &[0x55, 4, 10];
    let (_, certificate, _) = der(cert)?;
    let (_, mut body, _) = der(certificate)?;
    // [0] version (absent in version 1), serial, algorithm, then the issuer.
    if body.first() == Some(&0xa0) {
        body = der(body)?.2;
    }
    let body = der(der(body)?.2)?.2;
    let (_, mut names, _) = der(body)?;
    let mut organisation = None;
    while let Some((_, set, rest)) = der(names) {
        names = rest;
        let (_, pair, _) = der(set)?;
        let (_, kind, value) = der(pair)?;
        let (tag, value, _) = der(value)?;
        if kind == COMMON_NAME {
            return readable(tag, value);
        }
        if kind == ORGANISATION {
            organisation = readable(tag, value);
        }
    }
    organisation
}

/// The tag and content of the first DER value, and what follows it.
fn der(bytes: &[u8]) -> Option<(u8, &[u8], &[u8])> {
    let (&tag, rest) = bytes.split_first()?;
    let (&first, mut rest) = rest.split_first()?;
    let mut len = usize::from(first);
    if first >= 0x80 {
        let count = usize::from(first & 0x7f);
        if count == 0 || count > 4 || rest.len() < count {
            return None;
        }
        len = rest[..count]
            .iter()
            .fold(0, |n, b| n << 8 | usize::from(*b));
        rest = &rest[count..];
    }
    (rest.len() >= len).then(|| (tag, &rest[..len], &rest[len..]))
}

/// A name's text, without control characters and never longer than a line.
fn readable(tag: u8, value: &[u8]) -> Option<String> {
    let text = if tag == 0x1e {
        // BMPString: UTF-16, big end first.
        let (units, _) = value.as_chunks::<2>();
        String::from_utf16_lossy(
            &units
                .iter()
                .map(|u| u16::from_be_bytes(*u))
                .collect::<Vec<_>>(),
        )
    } else {
        String::from_utf8_lossy(value).into_owned()
    };
    let text: String = text.chars().filter(|c| !c.is_control()).take(80).collect();
    let text = text.trim().to_owned();
    (!text.is_empty()).then_some(text)
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;
    use rustls::pki_types::pem::PemObject as _;

    /// A root of a made-up company, and a server certificate it issued for
    /// `localhost` (testdata/README.md says how they were made).
    pub const ROOT: &[u8] = include_bytes!("testdata/root.pem");
    pub const LEAF: &[u8] = include_bytes!("testdata/leaf.pem");

    fn cert(pem: &[u8]) -> CertificateDer<'static> {
        CertificateDer::from_pem_slice(pem).unwrap()
    }

    #[test]
    fn a_company_s_root_is_exported_and_goes_with_it() {
        let dir = tempfile::tempdir().unwrap();
        let roots = [cert(ROOT), cert(ROOT)];
        let path = export(dir.path(), &roots).unwrap().unwrap();
        let text = std::fs::read_to_string(&path).unwrap();
        assert_eq!(text.matches("BEGIN CERTIFICATE").count(), 1, "once");
        assert_eq!(cert(text.as_bytes()), roots[0]);
        assert_eq!(export(dir.path(), &[]).unwrap(), None);
        assert!(!path.exists());
    }

    #[test]
    fn mozilla_s_own_roots_are_not_exported() {
        // Any of Mozilla's, by the system's list: none of them may remain.
        let system = rustls_native_certs::load_native_certs().certs;
        let extra = beyond_mozilla(&system);
        assert!(extra.len() < system.len().max(1), "{} left", extra.len());
    }

    #[test]
    fn the_issuer_is_read_from_the_certificate() {
        let leaf = cert(LEAF);
        assert_eq!(issuer(&leaf).as_deref(), Some("Example Corp Root CA"));
        assert_eq!(issuer(b""), None);
        for cut in 0..leaf.len() {
            let _ = issuer(&leaf[..cut]);
        }
    }
}
