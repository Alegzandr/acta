//! The file a "Certificate or file" entry holds (ADR 0018, amendment "every
//! kind of credential"; components-vault.md 5, Certificate or file): what
//! kind it is, the fields read from its certificate, and what of it is
//! sealed. Pure functions over bytes the app has read; nothing here touches
//! the disk, and nothing about a file is logged.
//!
//! A PEM file is split: its certificates are public, its private key is
//! sealed. A PKCS#12 bundle and every other file are sealed whole.

use sha2::{Digest, Sha256};
use x509_parser::prelude::{FromDer, X509Certificate};
use zeroize::Zeroizing;

use super::SecretValue;

/// The largest file an entry keeps.
pub const FILE_MAX_BYTES: usize = 256 * 1024;
/// A field read from a certificate, at most (a longer one is cut).
pub const FILE_FIELD_MAX: usize = 2000;

/// The public fields the file fills, stored beside an entry's own under
/// names no custom field takes.
pub const FILE_NAME: &str = "@file_name";
pub const FILE_TYPE: &str = "@file_type";
pub const FILE_SIZE: &str = "@file_size";
/// "1" when the sealed file is text, which can be revealed and copied.
pub const FILE_TEXT: &str = "@file_text";
/// The certificates in PEM, the entry's own first (never the key).
pub const FILE_CHAIN: &str = "@chain";
pub const CERT_SUBJECT: &str = "@subject";
pub const CERT_ISSUER: &str = "@issuer";
pub const CERT_SERIAL: &str = "@serial";
pub const CERT_FINGERPRINT: &str = "@fingerprint";
/// Milliseconds since 1970, in decimal.
pub const CERT_VALID_FROM: &str = "@valid_from";
pub const CERT_VALID_UNTIL: &str = "@valid_until";

pub const FILE_FIELDS: [&str; 11] = [
    FILE_NAME,
    FILE_TYPE,
    FILE_SIZE,
    FILE_TEXT,
    FILE_CHAIN,
    CERT_SUBJECT,
    CERT_ISSUER,
    CERT_SERIAL,
    CERT_FINGERPRINT,
    CERT_VALID_FROM,
    CERT_VALID_UNTIL,
];

/// What a file is (`vault.file.type.*`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FileType {
    /// A certificate with its private key, in PEM.
    PemPair,
    PemCert,
    DerCert,
    /// A private key alone, in PEM.
    PemKey,
    Pkcs12,
    OpenVpn,
    WireGuard,
    Kubeconfig,
    Other,
}

impl FileType {
    const ALL: [FileType; 9] = [
        FileType::PemPair,
        FileType::PemCert,
        FileType::DerCert,
        FileType::PemKey,
        FileType::Pkcs12,
        FileType::OpenVpn,
        FileType::WireGuard,
        FileType::Kubeconfig,
        FileType::Other,
    ];

    pub fn stored(self) -> &'static str {
        match self {
            FileType::PemPair => "pem_pair",
            FileType::PemCert => "pem_cert",
            FileType::DerCert => "der_cert",
            FileType::PemKey => "pem_key",
            FileType::Pkcs12 => "pkcs12",
            FileType::OpenVpn => "openvpn",
            FileType::WireGuard => "wireguard",
            FileType::Kubeconfig => "kubeconfig",
            FileType::Other => "file",
        }
    }

    /// An unknown type reads as a file.
    pub fn from_stored(text: &str) -> FileType {
        Self::ALL
            .into_iter()
            .find(|t| t.stored() == text)
            .unwrap_or(FileType::Other)
    }

    /// Whether its certificates are kept in clear, and the file made again
    /// from them (and the sealed key) by "Save as...".
    pub fn split(self) -> bool {
        matches!(
            self,
            FileType::PemPair | FileType::PemCert | FileType::DerCert
        )
    }

    /// Whether whoever reads the file gets in: it holds a private key, or
    /// the credentials of a VPN or a cluster.
    pub fn holds_key(self) -> bool {
        !matches!(
            self,
            FileType::PemCert | FileType::DerCert | FileType::Other
        )
    }
}

/// The public fields of a certificate.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CertInfo {
    /// "CN=api.client-acme.fr, O=Client Acme SA".
    pub subject: String,
    pub issuer: String,
    pub serial: String,
    /// SHA-256 of the certificate, colon-separated pairs.
    pub fingerprint: String,
    pub valid_from: i64,
    pub valid_until: i64,
}

/// A file read, ready to be kept: what is public and what is sealed.
pub struct VaultFile {
    pub name: String,
    pub kind: FileType,
    pub size: usize,
    pub cert: Option<CertInfo>,
    /// The certificates in PEM, of a split file.
    pub chain: Option<String>,
    /// The file whole, when it is sealed as it is.
    pub sealed: Option<Zeroizing<Vec<u8>>>,
    /// The private key of a split file.
    pub private_key: Option<SecretValue>,
    /// The password that opened it.
    pub password: Option<SecretValue>,
}

impl std::fmt::Debug for VaultFile {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("VaultFile")
            .field("kind", &self.kind)
            .finish_non_exhaustive()
    }
}

/// Why a file cannot be kept as given.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FileError {
    TooLarge,
    /// A bundle or a key locked with a password: ask it, then read again.
    NeedsPassword,
    WrongPassword,
}

/// Reads a file the person picked. `password` is what they typed for it,
/// `None` before they were asked.
pub fn read_file(
    name: &str,
    bytes: Zeroizing<Vec<u8>>,
    password: Option<&SecretValue>,
) -> Result<VaultFile, FileError> {
    if bytes.len() > FILE_MAX_BYTES {
        return Err(FileError::TooLarge);
    }
    let mut file = VaultFile {
        name: name.to_owned(),
        kind: FileType::Other,
        size: bytes.len(),
        cert: None,
        chain: None,
        sealed: None,
        private_key: None,
        password: None,
    };
    if let Ok(text) = std::str::from_utf8(&bytes) {
        file.kind = text_type(name, text);
        if file.kind == FileType::Other {
            read_pem(&mut file, text, password)?;
        }
    } else if is_pkcs12(&bytes) {
        read_bundle(&mut file, &bytes, password)?;
    } else if let Some(cert) = cert_info(&bytes) {
        file.kind = FileType::DerCert;
        file.cert = Some(cert);
        file.chain = Some(pem_of(&bytes));
    }
    if !file.kind.split() {
        file.sealed = Some(bytes);
    }
    Ok(file)
}

/// The configuration files recognised by what they say; they may hold
/// certificates of their own, which are not the entry's.
fn text_type(name: &str, text: &str) -> FileType {
    let line = |wanted: &str| text.lines().any(|l| l.trim().eq_ignore_ascii_case(wanted));
    let starts = |wanted: &str| text.lines().any(|l| l.trim_start().starts_with(wanted));
    if name.to_ascii_lowercase().ends_with(".ovpn")
        || ((line("client") || line("tls-client")) && starts("remote "))
    {
        FileType::OpenVpn
    } else if line("[Interface]") && starts("PrivateKey") {
        FileType::WireGuard
    } else if starts("clusters:") && starts("users:") {
        FileType::Kubeconfig
    } else {
        FileType::Other
    }
}

/// The blocks of a PEM text: the label and the block as written, its
/// markers included.
fn pem_blocks(text: &str) -> Vec<(&str, &str)> {
    let mut out = Vec::new();
    let mut rest = text;
    while let Some(start) = rest.find("-----BEGIN ") {
        let block = &rest[start..];
        let after = &block["-----BEGIN ".len()..];
        let Some(label) = after.split("-----").next().filter(|l| !l.contains('\n')) else {
            rest = after;
            continue;
        };
        let end = format!("-----END {label}-----");
        let Some(at) = block.find(&end) else {
            rest = after;
            continue;
        };
        out.push((label, &block[..at + end.len()]));
        rest = &block[at + end.len()..];
    }
    out
}

fn read_pem(
    file: &mut VaultFile,
    text: &str,
    password: Option<&SecretValue>,
) -> Result<(), FileError> {
    let blocks = pem_blocks(text);
    let key = blocks
        .iter()
        .find(|(label, _)| label.ends_with("PRIVATE KEY"))
        .map(|(label, block)| (*label, *block));
    let certs: Vec<(&str, Vec<u8>)> = blocks
        .iter()
        .filter(|(label, _)| matches!(*label, "CERTIFICATE" | "X509 CERTIFICATE"))
        .filter_map(|(_, block)| Some((*block, der_of(block)?)))
        .collect();
    let ders: Vec<&[u8]> = certs.iter().map(|(_, der)| der.as_slice()).collect();
    let own = own_cert(&ders);
    let info = own.and_then(|i| cert_info(ders[i]));
    if info.is_none() && key.is_none() {
        return Ok(());
    }
    if let Some((label, block)) = key {
        file.password = key_password(label, block, password)?;
    }
    let (Some(own), Some(info)) = (own, info) else {
        file.kind = FileType::PemKey;
        return Ok(());
    };
    file.cert = Some(info);
    // The entry's own certificate first, then the others as they came.
    let mut chain = String::new();
    for i in std::iter::once(own).chain((0..certs.len()).filter(|i| *i != own)) {
        chain.push_str(certs[i].0);
        chain.push('\n');
    }
    file.chain = Some(chain);
    file.kind = match key {
        Some((_, block)) => {
            file.private_key = Some(SecretValue::new(format!("{block}\n")));
            FileType::PemPair
        }
        None => FileType::PemCert,
    };
    Ok(())
}

/// The private key a text holds (OpenSSH or PEM), as "Paste key" and a
/// key file keep it, and whether it is locked with a passphrase.
pub fn private_key(text: &str) -> Option<(SecretValue, bool)> {
    let (label, block) = pem_blocks(text)
        .into_iter()
        .find(|(label, _)| label.ends_with("PRIVATE KEY"))?;
    let locked = match label {
        "ENCRYPTED PRIVATE KEY" => true,
        // The magic, then the name of the cipher that locks it.
        "OPENSSH PRIVATE KEY" => !der_of(block)?.starts_with(b"openssh-key-v1\0\0\0\0\x04none"),
        _ => block.contains("Proc-Type: 4,ENCRYPTED"),
    };
    Some((SecretValue::new(format!("{block}\n")), locked))
}

/// The password kept beside a locked private key. A PKCS#8 key says at once
/// whether it is the right one; the older forms are taken as typed.
fn key_password(
    label: &str,
    block: &str,
    password: Option<&SecretValue>,
) -> Result<Option<SecretValue>, FileError> {
    let pkcs8 = label == "ENCRYPTED PRIVATE KEY";
    if !pkcs8 && !block.contains("Proc-Type: 4,ENCRYPTED") {
        return Ok(None);
    }
    let password = password.ok_or(FileError::NeedsPassword)?;
    if pkcs8 && let Some(der) = der_of(block) {
        use pkcs8::{EncryptedPrivateKeyInfoRef, pkcs5::Error};
        if let Ok(info) = EncryptedPrivateKeyInfoRef::try_from(der.as_slice()) {
            match info.decrypt(password.expose()) {
                Ok(_) => {}
                // A cipher this build does not read: kept as typed.
                Err(pkcs8::Error::EncryptedPrivateKey(
                    Error::UnsupportedAlgorithm { .. } | Error::NoPbes1CryptSupport,
                )) => {}
                Err(_) => return Err(FileError::WrongPassword),
            }
        }
    }
    Ok(Some(SecretValue::new(password.expose().to_owned())))
}

/// `SEQUENCE { INTEGER 3, SEQUENCE ... }`: a PKCS#12 bundle, and never a
/// certificate.
fn is_pkcs12(bytes: &[u8]) -> bool {
    let after = match bytes {
        [0x30, len, ..] if *len <= 0x80 => 2,
        [0x30, len, ..] => 2 + usize::from(len & 0x7f),
        _ => return false,
    };
    bytes
        .get(after..)
        .is_some_and(|b| b.starts_with(&[0x02, 0x01, 0x03, 0x30]))
}

fn read_bundle(
    file: &mut VaultFile,
    bytes: &[u8],
    password: Option<&SecretValue>,
) -> Result<(), FileError> {
    use p12_keystore::{Pkcs12Archive, error::Error};
    // Some bundles have no password: nothing to ask then.
    let typed = password.map_or("", |p| p.expose());
    let archive = match Pkcs12Archive::from_pkcs12(bytes, typed) {
        Ok(archive) => archive,
        // Written in a form this build does not read: kept whole, as a
        // file, with no field.
        Err(
            Error::UnsupportedContentType
            | Error::UnsupportedCertificateType
            | Error::UnsupportedEncryptionScheme
            | Error::UnsupportedMacAlgorithm
            | Error::InvalidVersion,
        ) => return Ok(()),
        Err(_) if bytes[1] == 0x80 => return Ok(()),
        Err(_) if password.is_none() => return Err(FileError::NeedsPassword),
        Err(_) => return Err(FileError::WrongPassword),
    };
    file.password = password
        .filter(|p| !p.is_empty())
        .map(|p| SecretValue::new(p.expose().to_owned()));
    // The certificate of the bundle's key, by its id, else the one that
    // signs no other.
    let of_key = archive.keys.iter().find_map(|k| {
        let id = k.local_key_id.as_ref()?;
        archive
            .certs
            .iter()
            .position(|c| c.local_key_id.as_ref() == Some(&id.0))
    });
    let ders: Vec<&[u8]> = archive.certs.iter().map(|c| c.cert.as_der()).collect();
    let info = of_key
        .or_else(|| own_cert(&ders))
        .and_then(|i| cert_info(ders[i]));
    if let Some(info) = info {
        file.kind = FileType::Pkcs12;
        file.cert = Some(info);
    }
    Ok(())
}

/// The entry's own certificate among a chain: the first that issued none
/// of the others.
fn own_cert(ders: &[&[u8]]) -> Option<usize> {
    let parsed: Vec<(usize, X509Certificate)> = ders
        .iter()
        .enumerate()
        .filter_map(|(i, der)| Some((i, X509Certificate::from_der(der).ok()?.1)))
        .collect();
    parsed
        .iter()
        .find(|(i, c)| {
            !parsed
                .iter()
                .any(|(j, other)| i != j && other.issuer().as_raw() == c.subject().as_raw())
        })
        .or(parsed.first())
        .map(|(i, _)| *i)
}

fn cert_info(der: &[u8]) -> Option<CertInfo> {
    let (rest, cert) = X509Certificate::from_der(der).ok()?;
    if !rest.is_empty() {
        return None;
    }
    let ms = |t: x509_parser::time::ASN1Time| t.timestamp().saturating_mul(1000);
    Some(CertInfo {
        subject: cut(name_of(cert.subject())),
        issuer: cut(name_of(cert.issuer())),
        serial: cut(cert.raw_serial_as_string()),
        fingerprint: hex_pairs(&Sha256::digest(der)),
        valid_from: ms(cert.validity().not_before),
        valid_until: ms(cert.validity().not_after),
    })
}

fn cut(text: String) -> String {
    match text.char_indices().nth(FILE_FIELD_MAX) {
        Some((at, _)) => text[..at].to_owned(),
        None => text,
    }
}

fn hex_pairs(bytes: &[u8]) -> String {
    let pairs: Vec<String> = bytes.iter().map(|b| format!("{b:02x}")).collect();
    pairs.join(":")
}

/// A name with its most specific part first, "CN=api.example.com, O=Acme",
/// on one line whatever the certificate says.
fn name_of(name: &x509_parser::x509::X509Name<'_>) -> String {
    use x509_parser::objects::{oid_registry, oid2abbrev};
    let mut parts: Vec<String> = name
        .iter_attributes()
        .map(|a| {
            let kind = oid2abbrev(a.attr_type(), oid_registry())
                .map(str::to_owned)
                .unwrap_or_else(|_| a.attr_type().to_id_string());
            let value = a
                .as_str()
                .map(|v| v.replace(char::is_control, " "))
                .unwrap_or_else(|_| hex_pairs(a.attr_value().data));
            format!("{kind}={value}")
        })
        .collect();
    parts.reverse();
    parts.join(", ")
}

/// The bytes of a PEM block; headers inside it (`Proc-Type`) are skipped.
fn der_of(block: &str) -> Option<Vec<u8>> {
    use base64::Engine as _;
    let body: String = block
        .lines()
        .filter(|l| !l.starts_with("-----") && !l.contains(':'))
        .flat_map(|l| l.chars().filter(|c| !c.is_whitespace()))
        .collect();
    base64::engine::general_purpose::STANDARD.decode(body).ok()
}

fn pem_of(der: &[u8]) -> String {
    use base64::Engine as _;
    let body = base64::engine::general_purpose::STANDARD.encode(der);
    let mut out = String::from("-----BEGIN CERTIFICATE-----\n");
    for line in body.as_bytes().chunks(64) {
        out.push_str(std::str::from_utf8(line).expect("base64 is ASCII"));
        out.push('\n');
    }
    out.push_str("-----END CERTIFICATE-----\n");
    out
}

/// The bytes "Save as..." writes for a split file: the certificates, then
/// the key; a DER certificate as it came.
pub(super) fn joined(kind: FileType, chain: &str, key: Option<&SecretValue>) -> Zeroizing<Vec<u8>> {
    if kind == FileType::DerCert
        && let Some(der) = der_of(chain)
    {
        return Zeroizing::new(der);
    }
    let key = key.map_or("", |k| k.expose());
    let mut out = Zeroizing::new(Vec::with_capacity(chain.len() + key.len()));
    out.extend_from_slice(chain.as_bytes());
    out.extend_from_slice(key.as_bytes());
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const PAIR: &[u8] = include_bytes!("fixtures/pair.pem");
    const LOCKED: &[u8] = include_bytes!("fixtures/locked.pem");
    const DER: &[u8] = include_bytes!("fixtures/own.der");
    const P12: &[u8] = include_bytes!("fixtures/own.p12");
    const OLD: &[u8] = include_bytes!("fixtures/old.p12");
    const OPEN: &[u8] = include_bytes!("fixtures/open.p12");

    fn read(name: &str, bytes: &[u8], password: Option<&str>) -> Result<VaultFile, FileError> {
        let password = password.map(|p| SecretValue::new(p.into()));
        read_file(name, Zeroizing::new(bytes.to_vec()), password.as_ref())
    }

    fn is_the_certificate(file: &VaultFile) {
        let cert = file.cert.as_ref().unwrap();
        assert_eq!(cert.subject, "CN=api.example.test, O=Alexandre Test, C=FR");
        assert_eq!(cert.issuer, "CN=Test CA, O=Alexandre Test, C=FR");
        assert_eq!(cert.serial, "12:34:ab:cd");
        assert!(cert.fingerprint.starts_with("74:a0:d9:95:7b"));
        assert_eq!(cert.valid_from, 1_798_126_209_000);
        assert_eq!(cert.valid_until, 1_832_427_009_000);
    }

    #[test]
    fn a_pem_file_keeps_its_certificates_public_and_its_key_sealed() {
        let f = read("client.pem", PAIR, None).unwrap();
        assert_eq!(f.kind, FileType::PemPair);
        is_the_certificate(&f);
        assert!(f.sealed.is_none() && f.password.is_none());
        let chain = f.chain.unwrap();
        // Its own certificate first, though the CA's came first.
        assert_eq!(chain.matches("BEGIN CERTIFICATE").count(), 2);
        let first = der_of(pem_blocks(&chain)[0].1).unwrap();
        assert_eq!(first, DER);
        assert!(!chain.contains("PRIVATE KEY"));
        assert!(
            f.private_key
                .unwrap()
                .expose()
                .contains("BEGIN PRIVATE KEY")
        );
    }

    #[test]
    fn a_locked_key_asks_its_password_and_knows_a_wrong_one() {
        assert_eq!(
            read("c.pem", LOCKED, None).unwrap_err(),
            FileError::NeedsPassword
        );
        assert_eq!(
            read("c.pem", LOCKED, Some("other")).unwrap_err(),
            FileError::WrongPassword
        );
        let f = read("c.pem", LOCKED, Some("alexandre")).unwrap();
        is_the_certificate(&f);
        assert_eq!(f.password.unwrap().expose(), "alexandre");
    }

    #[test]
    fn a_bundle_is_sealed_whole_with_its_password() {
        for bytes in [P12, OLD] {
            assert_eq!(
                read("c.p12", bytes, None).unwrap_err(),
                FileError::NeedsPassword
            );
            assert_eq!(
                read("c.p12", bytes, Some("other")).unwrap_err(),
                FileError::WrongPassword
            );
            let f = read("c.p12", bytes, Some("alexandre")).unwrap();
            assert_eq!(f.kind, FileType::Pkcs12);
            is_the_certificate(&f);
            assert_eq!(f.sealed.unwrap().as_slice(), bytes);
            assert_eq!(f.password.unwrap().expose(), "alexandre");
            assert!(f.chain.is_none() && f.private_key.is_none());
        }
        // Nothing to ask of a bundle with no password.
        let f = read("c.pfx", OPEN, None).unwrap();
        is_the_certificate(&f);
        assert!(f.password.is_none());
    }

    #[test]
    fn a_der_certificate_has_no_secret_and_comes_back_as_it_was() {
        let f = read("c.cer", DER, None).unwrap();
        assert_eq!(f.kind, FileType::DerCert);
        is_the_certificate(&f);
        assert!(f.sealed.is_none() && f.private_key.is_none());
        let back = joined(f.kind, f.chain.as_deref().unwrap(), None);
        assert_eq!(back.as_slice(), DER);
    }

    #[test]
    fn a_private_key_is_found_in_a_text() {
        let text = |b| std::str::from_utf8(b).unwrap();
        let (key, locked) = private_key(text(PAIR)).unwrap();
        assert!(!locked && key.expose().starts_with("-----BEGIN PRIVATE KEY"));
        assert!(private_key(text(LOCKED)).unwrap().1);
        let ssh = |cipher: &str| {
            use base64::Engine;
            let mut b = b"openssh-key-v1\0\0\0\0".to_vec();
            b.push(cipher.len() as u8);
            b.extend(cipher.bytes());
            let body = base64::prelude::BASE64_STANDARD.encode(b);
            format!(
                "-----BEGIN OPENSSH PRIVATE KEY-----\n{body}\n-----END OPENSSH PRIVATE KEY-----"
            )
        };
        assert!(!private_key(&ssh("none")).unwrap().1);
        assert!(private_key(&ssh("aes256-ctr")).unwrap().1);
        assert!(private_key("ssh-ed25519 AAAA alexandre@acta").is_none());
    }

    #[test]
    fn other_files_are_told_apart_by_what_they_say() {
        let kind = |name: &str, text: &str| {
            let f = read(name, text.as_bytes(), None).unwrap();
            assert_eq!(f.sealed.unwrap().as_slice(), text.as_bytes());
            f.kind
        };
        let pair = std::str::from_utf8(PAIR).unwrap();
        let ovpn = format!("client\nremote vpn.example.test 1194\n<ca>\n{pair}</ca>\n");
        assert_eq!(kind("office.conf", &ovpn), FileType::OpenVpn);
        assert_eq!(
            kind("wg0.conf", "[Interface]\nPrivateKey = abc\n[Peer]\n"),
            FileType::WireGuard
        );
        assert_eq!(
            kind("config", "apiVersion: v1\nclusters:\n- x\nusers:\n- y\n"),
            FileType::Kubeconfig
        );
        let (_, key) = pem_blocks(pair)[0];
        assert_eq!(kind("own.key", key), FileType::PemKey);
        assert_eq!(kind("licence.txt", "Alexandre"), FileType::Other);
        // Damaged: kept as a file, never lost and never a panic.
        let broken = "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n";
        assert_eq!(kind("broken.pem", broken), FileType::Other);
        assert_eq!(
            kind("cut.pem", "-----BEGIN CERTIFICATE-----"),
            FileType::Other
        );
        assert_eq!(
            read("x", &[0x30, 0xff], None).unwrap().kind,
            FileType::Other
        );
        for cut in [1, 2, 5, 40] {
            let _ = read("x.p12", &P12[..cut], Some("alexandre"));
            let _ = read("x.cer", &DER[..cut], None);
        }
        let large = vec![b'a'; FILE_MAX_BYTES + 1];
        assert_eq!(read("x", &large, None).unwrap_err(), FileError::TooLarge);
    }
}
