//! One-time codes (RFC 6238, TOTP) from an `otpauth://` link or a setup
//! key. The seed is a sealed field (stored as a canonical `otpauth://`
//! URI); the code is computed by the app, never stored.

use zeroize::Zeroizing;

use super::SecretValue;
use crate::error::{Error, Result};

/// The hash of the HMAC (RFC 6238: SHA-1 by default).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TotpAlgorithm {
    Sha1,
    Sha256,
    Sha512,
}

impl TotpAlgorithm {
    fn name(self) -> &'static str {
        match self {
            TotpAlgorithm::Sha1 => "SHA1",
            TotpAlgorithm::Sha256 => "SHA256",
            TotpAlgorithm::Sha512 => "SHA512",
        }
    }
}

/// A parsed one-time code seed. Its secret is wiped when dropped and its
/// `Debug` shows only the parameters.
pub struct Totp {
    secret: Zeroizing<Vec<u8>>,
    pub algorithm: TotpAlgorithm,
    pub digits: u32,
    /// Seconds a code is valid.
    pub period: u64,
    /// The account label of the link (public).
    pub label: String,
    pub issuer: Option<String>,
}

/// A code and how long it stays valid.
#[derive(Debug)]
pub struct TotpCode {
    /// The digits, without a space.
    pub code: SecretValue,
    /// Seconds left before the next code.
    pub remaining: u64,
}

impl std::fmt::Debug for Totp {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Totp")
            .field("algorithm", &self.algorithm)
            .field("digits", &self.digits)
            .field("period", &self.period)
            .finish_non_exhaustive()
    }
}

/// The message shown for anything that is neither (copy of
/// `vault.totp_invalid`, without quoting what was pasted).
fn invalid() -> Error {
    Error::Invalid("paste the otpauth:// link or the setup key the site shows".into())
}

/// The fewest secret bytes a seed may have: 80 bits (RFC 4226 asks 128,
/// but sites with 80 exist).
const MIN_SECRET_BYTES: usize = 10;

/// Parses an `otpauth://totp/...` link or a bare setup key (base32, spaces
/// and dashes ignored, any case).
pub fn parse_totp(text: &str) -> Result<Totp> {
    let text = text.trim();
    let lower_head: String = text
        .chars()
        .take(10)
        .collect::<String>()
        .to_ascii_lowercase();
    if !lower_head.starts_with("otpauth:") {
        let key: String = text
            .chars()
            .filter(|c| !c.is_whitespace() && *c != '-')
            .collect();
        let key = Zeroizing::new(key);
        return Ok(Totp {
            secret: base32_decode(&key)
                .filter(|s| s.len() >= MIN_SECRET_BYTES)
                .ok_or_else(invalid)?,
            algorithm: TotpAlgorithm::Sha1,
            digits: 6,
            period: 30,
            label: String::new(),
            issuer: None,
        });
    }
    let rest = text
        .get("otpauth://".len()..)
        .filter(|_| text.len() > "otpauth://".len() && lower_head == "otpauth://")
        .ok_or_else(invalid)?;
    let (kind, rest) = rest.split_once('/').ok_or_else(invalid)?;
    if kind.eq_ignore_ascii_case("hotp") {
        return Err(Error::Invalid(
            "this is a counter-based (HOTP) code; Acta reads time-based codes only".into(),
        ));
    }
    if !kind.eq_ignore_ascii_case("totp") {
        return Err(invalid());
    }
    let (label, query) = rest.split_once('?').unwrap_or((rest, ""));
    let label = percent_decode(label, false).ok_or_else(invalid)?;
    let mut secret = None;
    let mut algorithm = TotpAlgorithm::Sha1;
    let mut digits = 6;
    let mut period = 30;
    let mut issuer = None;
    for pair in query.split('&').filter(|p| !p.is_empty()) {
        let (name, value) = pair.split_once('=').unwrap_or((pair, ""));
        let value = Zeroizing::new(percent_decode(value, true).ok_or_else(invalid)?);
        match name.to_ascii_lowercase().as_str() {
            "secret" => {
                let key: String = value.chars().filter(|c| !c.is_whitespace()).collect();
                secret = Some(
                    base32_decode(&Zeroizing::new(key))
                        .filter(|s| s.len() >= MIN_SECRET_BYTES)
                        .ok_or_else(invalid)?,
                );
            }
            "algorithm" => {
                algorithm = match value.to_ascii_uppercase().as_str() {
                    "SHA1" => TotpAlgorithm::Sha1,
                    "SHA256" => TotpAlgorithm::Sha256,
                    "SHA512" => TotpAlgorithm::Sha512,
                    _ => return Err(invalid()),
                }
            }
            "digits" => {
                digits = value
                    .parse()
                    .ok()
                    .filter(|d| (6..=8).contains(d))
                    .ok_or_else(invalid)?
            }
            "period" => {
                period = value
                    .parse()
                    .ok()
                    .filter(|p| (1..=3600).contains(p))
                    .ok_or_else(invalid)?
            }
            "issuer" => issuer = Some(value.to_string()).filter(|s| !s.is_empty()),
            _ => {}
        }
    }
    Ok(Totp {
        secret: secret.ok_or_else(invalid)?,
        algorithm,
        digits,
        period,
        label,
        issuer,
    })
}

impl Totp {
    /// The code at `unix_secs`, and the seconds it stays valid.
    pub fn code_at(&self, unix_secs: u64) -> TotpCode {
        let counter = unix_secs / self.period;
        let mac = hmac(self.algorithm, &self.secret, &counter.to_be_bytes());
        let offset = usize::from(mac[mac.len() - 1] & 0x0f);
        let bin = (u32::from(mac[offset]) & 0x7f) << 24
            | u32::from(mac[offset + 1]) << 16
            | u32::from(mac[offset + 2]) << 8
            | u32::from(mac[offset + 3]);
        let value = bin % 10u32.pow(self.digits);
        TotpCode {
            code: SecretValue::new(format!("{value:0width$}", width = self.digits as usize)),
            remaining: self.period - unix_secs % self.period,
        }
    }

    /// The canonical link this seed is stored as.
    pub(crate) fn to_uri(&self) -> Zeroizing<String> {
        let mut uri = Zeroizing::new(String::with_capacity(96 + self.secret.len() * 2));
        uri.push_str("otpauth://totp/");
        uri.push_str(&percent_encode(&self.label));
        uri.push_str("?secret=");
        base32_encode_into(&self.secret, &mut uri);
        if let Some(issuer) = &self.issuer {
            uri.push_str("&issuer=");
            uri.push_str(&percent_encode(issuer));
        }
        uri.push_str("&algorithm=");
        uri.push_str(self.algorithm.name());
        uri.push_str(&format!("&digits={}&period={}", self.digits, self.period));
        uri
    }
}

fn hmac(algorithm: TotpAlgorithm, key: &[u8], msg: &[u8]) -> Zeroizing<Vec<u8>> {
    use hmac::{Hmac, KeyInit, Mac};
    let out = match algorithm {
        TotpAlgorithm::Sha1 => {
            let mut m = <Hmac<sha1::Sha1> as KeyInit>::new_from_slice(key).expect("any length");
            m.update(msg);
            m.finalize().into_bytes().to_vec()
        }
        TotpAlgorithm::Sha256 => {
            let mut m = <Hmac<sha2::Sha256> as KeyInit>::new_from_slice(key).expect("any length");
            m.update(msg);
            m.finalize().into_bytes().to_vec()
        }
        TotpAlgorithm::Sha512 => {
            let mut m = <Hmac<sha2::Sha512> as KeyInit>::new_from_slice(key).expect("any length");
            m.update(msg);
            m.finalize().into_bytes().to_vec()
        }
    };
    Zeroizing::new(out)
}

const BASE32: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/// RFC 4648 base32, any case, `=` padding optional.
fn base32_decode(text: &str) -> Option<Zeroizing<Vec<u8>>> {
    let text = text.trim_end_matches('=');
    let mut out = Zeroizing::new(Vec::with_capacity(text.len() * 5 / 8));
    let mut buffer: u64 = 0;
    let mut bits = 0;
    for c in text.bytes() {
        let v = BASE32.iter().position(|&b| b == c.to_ascii_uppercase())? as u64;
        buffer = (buffer << 5) | v;
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            out.push((buffer >> bits) as u8);
            buffer &= (1 << bits) - 1;
        }
    }
    (!out.is_empty()).then_some(out)
}

/// RFC 4648 base32 without padding.
fn base32_encode_into(bytes: &[u8], out: &mut String) {
    let mut buffer: u64 = 0;
    let mut bits = 0;
    for &b in bytes {
        buffer = (buffer << 8) | u64::from(b);
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            out.push(char::from(BASE32[((buffer >> bits) & 31) as usize]));
        }
        buffer &= (1 << bits) - 1;
    }
    if bits > 0 {
        out.push(char::from(BASE32[((buffer << (5 - bits)) & 31) as usize]));
    }
}

/// `%XX` decoded (and `+` as a space in a query value); `None` when the
/// result is not UTF-8 or an escape is broken.
fn percent_decode(text: &str, query: bool) -> Option<String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' => {
                let hex = text.get(i + 1..i + 3)?;
                out.push(u8::from_str_radix(hex, 16).ok()?);
                i += 3;
            }
            b'+' if query => {
                out.push(b' ');
                i += 1;
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8(out).ok()
}

/// Everything but unreserved characters (and `:` and `@`, common in
/// labels) as `%XX`.
fn percent_encode(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for b in text.bytes() {
        if b.is_ascii_alphanumeric() || b"-._~:@".contains(&b) {
            out.push(char::from(b));
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn b32(bytes: &[u8]) -> String {
        let mut s = String::new();
        base32_encode_into(bytes, &mut s);
        s
    }

    /// RFC 6238, Appendix B: the reference seeds and 8-digit codes.
    #[test]
    fn rfc_6238_test_vectors() {
        let seeds = [
            ("SHA1", b"12345678901234567890".to_vec()),
            ("SHA256", b"12345678901234567890123456789012".to_vec()),
            (
                "SHA512",
                b"1234567890123456789012345678901234567890123456789012345678901234".to_vec(),
            ),
        ];
        let vectors: [(u64, [&str; 3]); 6] = [
            (59, ["94287082", "46119246", "90693936"]),
            (1111111109, ["07081804", "68084774", "25091201"]),
            (1111111111, ["14050471", "67062674", "99943326"]),
            (1234567890, ["89005924", "91819424", "93441116"]),
            (2000000000, ["69279037", "90698825", "38618901"]),
            (20000000000, ["65353130", "77737706", "47863826"]),
        ];
        for (i, (alg, seed)) in seeds.iter().enumerate() {
            let uri = format!(
                "otpauth://totp/Example:alexandre@example.com?secret={}&issuer=Example&algorithm={alg}&digits=8&period=30",
                b32(seed)
            );
            let totp = parse_totp(&uri).unwrap();
            for (time, codes) in &vectors {
                assert_eq!(
                    totp.code_at(*time).code.expose(),
                    codes[i],
                    "{alg} at {time}"
                );
            }
        }
    }

    #[test]
    fn base32_round_trips_and_matches_rfc_4648() {
        assert_eq!(
            b32(b"12345678901234567890"),
            "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"
        );
        assert_eq!(b32(b"foobar"), "MZXW6YTBOI");
        assert_eq!(&base32_decode("MZXW6YTBOI======").unwrap()[..], b"foobar");
        assert_eq!(&base32_decode("mzxw6ytboi").unwrap()[..], b"foobar");
        assert!(base32_decode("MZXW1").is_none());
    }

    #[test]
    fn a_setup_key_is_read_with_the_defaults() {
        let totp = parse_totp("gezd gnbv gy3t qojq gezd gnbv gy3t qojq").unwrap();
        assert_eq!(totp.algorithm, TotpAlgorithm::Sha1);
        assert_eq!((totp.digits, totp.period), (6, 30));
        // The last six digits of the RFC's 8-digit code at 59 s.
        let code = totp.code_at(59);
        assert_eq!(code.code.expose(), "287082");
        assert_eq!(code.remaining, 1);
        assert_eq!(totp.code_at(60).remaining, 30);
    }

    #[test]
    fn the_stored_uri_reads_back_the_same() {
        let totp = parse_totp(
            "otpauth://totp/GitHub:alexandre?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Git%20Hub&digits=8&period=60&algorithm=sha256",
        )
        .unwrap();
        assert_eq!(totp.label, "GitHub:alexandre");
        assert_eq!(totp.issuer.as_deref(), Some("Git Hub"));
        let uri = totp.to_uri();
        let again = parse_totp(&uri).unwrap();
        assert_eq!(&again.secret[..], &totp.secret[..]);
        assert_eq!(again.algorithm, TotpAlgorithm::Sha256);
        assert_eq!((again.digits, again.period), (8, 60));
        assert_eq!(again.label, totp.label);
        assert_eq!(again.issuer, totp.issuer);
        assert_eq!(
            again.code_at(1_765_800_000).code.expose(),
            totp.code_at(1_765_800_000).code.expose()
        );
    }

    #[test]
    fn invalid_seeds_are_refused_without_quoting_them() {
        for bad in [
            "",
            "otpauth://totp/x",
            "otpauth://totp/x?secret=",
            "otpauth://totp/x?secret=GEZDGNBV",
            "otpauth://totp/x?secret=GEZDGNBVGY3TQOJQ&digits=5",
            "otpauth://totp/x?secret=GEZDGNBVGY3TQOJQ&algorithm=MD5",
            "otpauth://totp/x?secret=GEZDGNBVGY3TQOJQ&period=0",
            "otpauth://sms/x?secret=GEZDGNBVGY3TQOJQ",
            "https://example.com",
            "not base32 at all 1890",
        ] {
            let err = parse_totp(bad).unwrap_err();
            assert!(!err.to_string().contains("GEZD"), "{bad}");
        }
        assert!(
            parse_totp("otpauth://hotp/x?secret=GEZDGNBVGY3TQOJQ&counter=1")
                .unwrap_err()
                .to_string()
                .contains("HOTP")
        );
    }

    #[test]
    fn debug_shows_no_secret() {
        let totp = parse_totp("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ").unwrap();
        let shown = format!("{totp:?} {:?}", totp.code_at(59));
        assert!(
            !shown.contains("GEZD") && !shown.contains("287082"),
            "{shown}"
        );
        assert!(!shown.contains("49, 50, 51"));
    }
}
