//! The vault key and the seals made with it (ADR 0018, 2).
//!
//! The vault key `VK` is 256 random bits from the OS. It lives in a buffer
//! of its own memory page, locked out of the swap file where the OS allows
//! it (`VirtualLock`, `mlock`), and wiped when dropped. It is never stored
//! in the clear: the database holds it wrapped by the master password, as
//! an `age` file with one scrypt recipient (the format of a backup, so
//! `age -d` with the master password gives the 32 bytes back).
//!
//! A sealed field is `version (1) || nonce (24) || ciphertext || tag (16)`,
//! XChaCha20-Poly1305 under `VK` with a random nonce, its associated data
//! `entry uuid || field name || version`: a sealed value copied to another
//! entry or another field does not open.

use std::io::{Read, Write};

use age::secrecy::SecretString;
use chacha20poly1305::{AeadInOut, KeyInit, Tag, XChaCha20Poly1305, XNonce};
use zeroize::{Zeroize, Zeroizing};

use crate::error::{Error, Result};

/// The format version of a sealed field, its first byte and the last byte
/// of its associated data.
pub(crate) const SEAL_VERSION: u8 = 1;
const NONCE: usize = 24;
const TAG: usize = 16;
/// The vault key's length in bytes.
pub(crate) const KEY_BYTES: usize = 32;

/// scrypt work factor of the master password wrap: N = 2^19 (512 MiB of
/// memory). Measured on the lead's machine (ADR 0018, Evidence): 0.95 s to
/// unwrap, where 2^18 took 0.48 s and 2^20 1.9 s. Unit tests use a small
/// one.
#[cfg(not(test))]
pub(crate) const LOG_N: u8 = 19;
#[cfg(test)]
pub(crate) const LOG_N: u8 = 10;
/// scrypt work factor of the recovery key's wrap: N = 2^15 (ADR 0018,
/// amendment). The key is 256 random bits, so the work factor is not
/// what protects it; unlocking with it is instant.
#[cfg(not(test))]
pub(crate) const LOG_N_RECOVERY: u8 = 15;
#[cfg(test)]
pub(crate) const LOG_N_RECOVERY: u8 = 9;
/// scrypt work factor of the wrap a backup carries under its own
/// passphrase: N = 2^18, the backup file's own.
#[cfg(not(test))]
pub(crate) const LOG_N_BACKUP: u8 = 18;
#[cfg(test)]
pub(crate) const LOG_N_BACKUP: u8 = 11;
/// The most work an unwrap accepts: N = 2^20, 1 GiB, as for a backup. A
/// key record asking more (a hostile backup's) is refused as damaged
/// before scrypt runs.
const MAX_LOG_N: u8 = 20;

/// What opens a wrap of another vault's key.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum WrapKind {
    Password,
    Recovery,
    /// The passphrase of the backup it came with.
    Passphrase,
}

/// What opens `wrap`, read from its work factor: `vault_keys` keeps every
/// foreign wrap under one kind, and Acta has always written each kind at a
/// factor of its own (19, 15 and 18). It only chooses what the person is
/// asked for: whatever they type is tried on every wrap. A changed factor
/// needs its old value kept here.
pub(crate) fn wrap_kind(wrap: &[u8]) -> WrapKind {
    let head = String::from_utf8_lossy(&wrap[..wrap.len().min(128)]);
    let factor = head
        .lines()
        .nth(1)
        .filter(|l| l.starts_with("-> scrypt "))
        .and_then(|l| l.rsplit(' ').next())
        .and_then(|n| n.parse::<u8>().ok());
    match factor {
        Some(LOG_N_RECOVERY) => WrapKind::Recovery,
        Some(LOG_N_BACKUP) => WrapKind::Passphrase,
        _ => WrapKind::Password,
    }
}

/// Why a wrapped key did not open.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum UnwrapError {
    /// The password does not open it (or the part that checks it is
    /// damaged: the two cannot be told apart).
    Wrong,
    /// Not a wrap this build made, or damaged after the password check.
    Damaged,
}

/// One allocation per key, aligned and sized to a whole memory page (16
/// KiB covers 4 KiB and 16 KiB pages), so locking it locks nothing else
/// and unlocking it unlocks nothing another key needs.
#[repr(C, align(16384))]
struct Page([u8; KEY_BYTES]);

/// A vault key in memory. Its `Debug` shows nothing; it is wiped and
/// unlocked when dropped.
pub(crate) struct VaultKey(Box<Page>);

impl VaultKey {
    fn zeroed() -> VaultKey {
        let key = VaultKey(Box::new(Page([0; KEY_BYTES])));
        memlock::lock(key.0.0.as_ptr(), KEY_BYTES);
        key
    }

    /// A new random key.
    pub(crate) fn generate() -> Result<VaultKey> {
        let mut key = Self::zeroed();
        getrandom::fill(&mut key.0.0).map_err(|_| random_failed())?;
        Ok(key)
    }

    /// A key with these bytes (known-answer tests).
    #[cfg(test)]
    pub(crate) fn from_bytes(bytes: [u8; KEY_BYTES]) -> VaultKey {
        let mut key = Self::zeroed();
        key.0.0 = bytes;
        key
    }

    fn cipher(&self) -> XChaCha20Poly1305 {
        XChaCha20Poly1305::new_from_slice(&self.0.0).expect("the key is 32 bytes")
    }

    /// Seals `plain` as the value of `field` of the entry `entry_uuid`.
    pub(crate) fn seal(&self, entry_uuid: &str, field: &str, plain: &[u8]) -> Result<Vec<u8>> {
        let mut nonce = [0u8; NONCE];
        getrandom::fill(&mut nonce).map_err(|_| random_failed())?;
        // Room for the tag from the start: the plaintext copied in is never
        // left behind by a reallocation.
        let mut out = Vec::with_capacity(1 + NONCE + plain.len() + TAG);
        out.push(SEAL_VERSION);
        out.extend_from_slice(&nonce);
        let body = out.len();
        out.extend_from_slice(plain);
        let tag = self
            .cipher()
            .encrypt_inout_detached(
                &XNonce::from(nonce),
                &aad(entry_uuid, field, SEAL_VERSION),
                (&mut out[body..]).into(),
            )
            .expect("a field is far below the cipher's limit");
        out.extend_from_slice(&tag);
        Ok(out)
    }

    /// The value sealed as `field` of `entry_uuid`, or `None` when it does
    /// not open: another key, another entry or field, or altered bytes.
    pub(crate) fn open(
        &self,
        entry_uuid: &str,
        field: &str,
        sealed: &[u8],
    ) -> Option<Zeroizing<Vec<u8>>> {
        if sealed.len() < 1 + NONCE + TAG || sealed[0] != SEAL_VERSION {
            return None;
        }
        let (nonce, rest) = sealed[1..].split_at(NONCE);
        let (body, tag) = rest.split_at(rest.len() - TAG);
        let mut buf = Zeroizing::new(body.to_vec());
        self.cipher()
            .decrypt_inout_detached(
                &XNonce::try_from(nonce).ok()?,
                &aad(entry_uuid, field, sealed[0]),
                (&mut buf[..]).into(),
                &Tag::try_from(tag).ok()?,
            )
            .ok()?;
        Some(buf)
    }

    /// This key wrapped by `password`: an age file with one scrypt
    /// recipient at work factor 2^`log_n`.
    pub(crate) fn wrap(&self, password: &SecretString, log_n: u8) -> Result<Vec<u8>> {
        let mut recipient = age::scrypt::Recipient::new(password.clone());
        recipient.set_work_factor(log_n);
        let encryptor =
            age::Encryptor::with_recipients(std::iter::once(&recipient as &dyn age::Recipient))
                .map_err(|_| Error::Invalid("the vault key could not be wrapped".into()))?;
        let mut out = Vec::new();
        let mut stream = encryptor.wrap_output(&mut out)?;
        stream.write_all(&self.0.0)?;
        stream.finish()?;
        Ok(out)
    }

    /// This key sealed under `kek` (Windows Hello's derived key), with
    /// `aad` binding it to its vault: `nonce (24) || ciphertext || tag`.
    pub(crate) fn wrap_with(&self, kek: &[u8; KEY_BYTES], aad: &[u8]) -> Result<Vec<u8>> {
        let mut nonce = [0u8; NONCE];
        getrandom::fill(&mut nonce).map_err(|_| random_failed())?;
        let cipher = XChaCha20Poly1305::new_from_slice(kek).expect("the key is 32 bytes");
        let mut out = Vec::with_capacity(NONCE + KEY_BYTES + TAG);
        out.extend_from_slice(&nonce);
        out.extend_from_slice(&self.0.0);
        let tag = cipher
            .encrypt_inout_detached(&XNonce::from(nonce), aad, (&mut out[NONCE..]).into())
            .expect("32 bytes are far below the cipher's limit");
        out.extend_from_slice(&tag);
        Ok(out)
    }

    /// The key [`VaultKey::wrap_with`] sealed, or `Wrong` when `kek` or
    /// `aad` differ (or the bytes were altered: the two cannot be told
    /// apart), `Damaged` when the record has the wrong length.
    pub(crate) fn unwrap_with(
        wrap: &[u8],
        kek: &[u8; KEY_BYTES],
        aad: &[u8],
    ) -> std::result::Result<VaultKey, UnwrapError> {
        if wrap.len() != NONCE + KEY_BYTES + TAG {
            return Err(UnwrapError::Damaged);
        }
        let (nonce, rest) = wrap.split_at(NONCE);
        let (body, tag) = rest.split_at(KEY_BYTES);
        let mut key = Self::zeroed();
        key.0.0.copy_from_slice(body);
        let cipher = XChaCha20Poly1305::new_from_slice(kek).expect("the key is 32 bytes");
        cipher
            .decrypt_inout_detached(
                &XNonce::try_from(nonce).map_err(|_| UnwrapError::Damaged)?,
                aad,
                (&mut key.0.0[..]).into(),
                &Tag::try_from(tag).map_err(|_| UnwrapError::Damaged)?,
            )
            .map_err(|_| UnwrapError::Wrong)?;
        Ok(key)
    }

    /// The key a wrap holds, given its password.
    pub(crate) fn unwrap(
        wrap: &[u8],
        password: &SecretString,
    ) -> std::result::Result<VaultKey, UnwrapError> {
        use age::DecryptError as D;
        let decryptor = age::Decryptor::new(wrap).map_err(|_| UnwrapError::Damaged)?;
        if !decryptor.is_scrypt() {
            return Err(UnwrapError::Damaged);
        }
        let mut identity = age::scrypt::Identity::new(password.clone());
        identity.set_max_work_factor(MAX_LOG_N);
        let mut reader = decryptor
            .decrypt(std::iter::once(&identity as &dyn age::Identity))
            .map_err(|e| match e {
                D::DecryptionFailed | D::KeyDecryptionFailed | D::NoMatchingKeys => {
                    UnwrapError::Wrong
                }
                _ => UnwrapError::Damaged,
            })?;
        let mut key = Self::zeroed();
        reader
            .read_exact(&mut key.0.0)
            .map_err(|_| UnwrapError::Damaged)?;
        let mut more = [0u8; 1];
        match reader.read(&mut more) {
            Ok(0) => Ok(key),
            _ => Err(UnwrapError::Damaged),
        }
    }
}

impl Drop for VaultKey {
    fn drop(&mut self) {
        self.0.0.zeroize();
        memlock::unlock(self.0.0.as_ptr(), KEY_BYTES);
    }
}

impl std::fmt::Debug for VaultKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("VaultKey(..)")
    }
}

/// `entry uuid || field name || version`. The uuid has a fixed length and
/// the version is the last byte, so no two pairs give the same bytes.
fn aad(entry_uuid: &str, field: &str, version: u8) -> Vec<u8> {
    let mut a = Vec::with_capacity(entry_uuid.len() + field.len() + 1);
    a.extend_from_slice(entry_uuid.as_bytes());
    a.extend_from_slice(field.as_bytes());
    a.push(version);
    a
}

fn random_failed() -> Error {
    Error::Io(std::io::Error::other("the system random source failed"))
}

/// Keeping a key's page out of the swap file, where the OS allows it. A
/// refusal (a locked-memory limit) leaves the key usable, only swappable.
#[cfg(windows)]
mod memlock {
    use windows_sys::Win32::System::Memory::{VirtualLock, VirtualUnlock};

    pub(super) fn lock(ptr: *const u8, len: usize) {
        // SAFETY: the range is a live allocation of this process.
        unsafe { VirtualLock(ptr.cast(), len) };
    }

    pub(super) fn unlock(ptr: *const u8, len: usize) {
        // SAFETY: as above; unlocking a range that is not locked fails
        // without effect.
        unsafe { VirtualUnlock(ptr.cast(), len) };
    }
}

#[cfg(unix)]
mod memlock {
    pub(super) fn lock(ptr: *const u8, len: usize) {
        // SAFETY: the range is a live allocation of this process.
        unsafe { libc::mlock(ptr.cast(), len) };
    }

    pub(super) fn unlock(ptr: *const u8, len: usize) {
        // SAFETY: as above.
        unsafe { libc::munlock(ptr.cast(), len) };
    }
}

#[cfg(not(any(windows, unix)))]
mod memlock {
    pub(super) fn lock(_: *const u8, _: usize) {}
    pub(super) fn unlock(_: *const u8, _: usize) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    const ENTRY: &str = "019b2a9e-6c7f-7000-8000-000000000001";
    const OTHER: &str = "019b2a9e-6c7f-7000-8000-000000000002";

    fn pw(text: &str) -> SecretString {
        SecretString::from(text.to_owned())
    }

    #[test]
    fn a_sealed_value_opens_with_its_entry_and_field_only() {
        let key = VaultKey::generate().unwrap();
        let sealed = key
            .seal(ENTRY, "password", b"hunter2 of Alexandre")
            .unwrap();
        assert_eq!(sealed[0], SEAL_VERSION);
        assert_eq!(sealed.len(), 1 + NONCE + 20 + TAG);
        assert_eq!(
            &key.open(ENTRY, "password", &sealed).unwrap()[..],
            b"hunter2 of Alexandre"
        );
        // Moved to another entry, or to another field: refused.
        assert!(key.open(OTHER, "password", &sealed).is_none());
        assert!(key.open(ENTRY, "note", &sealed).is_none());
        // Another key.
        let other = VaultKey::generate().unwrap();
        assert!(other.open(ENTRY, "password", &sealed).is_none());
    }

    #[test]
    fn every_altered_byte_is_refused() {
        let key = VaultKey::generate().unwrap();
        let sealed = key.seal(ENTRY, "password", b"s3cret").unwrap();
        for i in 0..sealed.len() {
            let mut bad = sealed.clone();
            bad[i] ^= 0x01;
            assert!(key.open(ENTRY, "password", &bad).is_none(), "byte {i}");
        }
        assert!(
            key.open(ENTRY, "password", &sealed[..sealed.len() - 1])
                .is_none()
        );
        assert!(key.open(ENTRY, "password", &[]).is_none());
    }

    #[test]
    fn two_seals_of_one_value_differ() {
        let key = VaultKey::generate().unwrap();
        let a = key.seal(ENTRY, "password", b"same").unwrap();
        let b = key.seal(ENTRY, "password", b"same").unwrap();
        assert_ne!(a, b);
        assert_ne!(VaultKey::generate().unwrap().0.0, key.0.0);
    }

    /// The stored form is plain XChaCha20-Poly1305 over the documented
    /// associated data: the cipher used directly opens it.
    #[test]
    fn the_seal_is_xchacha20_poly1305_over_the_documented_aad() {
        let key = VaultKey::from_bytes([0x42; 32]);
        let sealed = key.seal(ENTRY, "password", b"Alexandre").unwrap();
        let cipher = XChaCha20Poly1305::new_from_slice(&[0x42; 32]).unwrap();
        let nonce = XNonce::try_from(&sealed[1..25]).unwrap();
        let mut aad = ENTRY.as_bytes().to_vec();
        aad.extend_from_slice(b"password");
        aad.push(1);
        let mut buf = sealed[25..sealed.len() - 16].to_vec();
        let tag = Tag::try_from(&sealed[sealed.len() - 16..]).unwrap();
        cipher
            .decrypt_inout_detached(&nonce, &aad, (&mut buf[..]).into(), &tag)
            .unwrap();
        assert_eq!(buf, b"Alexandre");
    }

    #[test]
    fn a_wrap_opens_with_its_password_only() {
        let key = VaultKey::generate().unwrap();
        let wrap = key
            .wrap(&pw("correct horse battery staple"), LOG_N)
            .unwrap();
        assert!(wrap.starts_with(b"age-encryption.org/v1\n-> scrypt "));
        let back = VaultKey::unwrap(&wrap, &pw("correct horse battery staple")).unwrap();
        assert_eq!(back.0.0, key.0.0);
        assert_eq!(
            VaultKey::unwrap(&wrap, &pw("correct horse battery stapl")).unwrap_err(),
            UnwrapError::Wrong
        );
        assert_eq!(
            VaultKey::unwrap(b"not a wrap", &pw("x")).unwrap_err(),
            UnwrapError::Damaged
        );
        // The payload altered after the password check: damaged.
        let mut bad = wrap.clone();
        let last = bad.len() - 1;
        bad[last] ^= 1;
        assert_eq!(
            VaultKey::unwrap(&bad, &pw("correct horse battery staple")).unwrap_err(),
            UnwrapError::Damaged
        );
    }

    #[test]
    fn a_wrap_asking_too_much_work_is_refused_before_scrypt() {
        let key = VaultKey::generate().unwrap();
        let wrap = key
            .wrap(&pw("correct horse battery staple"), LOG_N)
            .unwrap();
        let text = String::from_utf8_lossy(&wrap).into_owned();
        let from = format!(" {LOG_N}\n");
        assert!(text.contains(&from));
        let forged = wrap
            .windows(from.len())
            .position(|w| w == from.as_bytes())
            .map(|at| {
                let mut v = wrap[..at].to_vec();
                v.extend_from_slice(b" 30\n");
                v.extend_from_slice(&wrap[at + from.len()..]);
                v
            })
            .unwrap();
        let started = std::time::Instant::now();
        assert_eq!(
            VaultKey::unwrap(&forged, &pw("correct horse battery staple")).unwrap_err(),
            UnwrapError::Damaged
        );
        assert!(started.elapsed() < std::time::Duration::from_secs(5));
    }

    #[test]
    fn debug_shows_no_key() {
        let key = VaultKey::from_bytes([0xAB; 32]);
        let shown = format!("{key:?}");
        assert_eq!(shown, "VaultKey(..)");
    }

    /// The work factor's cost on this machine (ADR 0018, Evidence). Run
    /// by hand: `cargo test -p acta-core unwrap_timing -- --ignored
    /// --nocapture` (scrypt is optimised in debug builds too).
    #[test]
    #[ignore]
    fn unwrap_timing() {
        let key = VaultKey::generate().unwrap();
        let password = pw("correct horse battery staple");
        for log_n in [18u8, 19, 20] {
            let wrap = key.wrap(&password, log_n).unwrap();
            let mut times = Vec::new();
            for _ in 0..5 {
                let started = std::time::Instant::now();
                VaultKey::unwrap(&wrap, &password).unwrap();
                times.push(started.elapsed().as_millis());
            }
            times.sort_unstable();
            println!("log_n {log_n}: unwrap {times:?} ms (median {})", times[2]);
        }
    }
}
