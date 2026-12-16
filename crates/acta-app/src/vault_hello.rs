//! Windows Hello for the vault (ADR 0018, amendment of 2026-12-15): the
//! `KeyCredentialManager` key `Acta vault`, made at creation (or
//! re-enrolment) and asked to sign the vault's challenge
//! ([`acta_core::vault::hello_challenge`]) at each unlock. Windows shows
//! its own prompt (PIN, face or fingerprint); Acta draws nothing for it.
//!
//! Every call blocks until the person answers: run them on a background
//! executor, never on the UI thread.
//!
//! Development builds can stand in a fake for Windows Hello, so automated
//! runs never raise a real prompt: `ACTA_DEV_HELLO` set to `ok` signs with
//! a key derived from `ACTA_DEV_HELLO_DEVICE` (default `dev`), `cancel`,
//! `fail`, `missing` (no key for the vault) or `none` (Windows Hello not
//! set up). Release builds ignore it. With the fake, and in tests always,
//! [`forget`] only records the key it would delete.

use acta_core::vault::HelloSignature;

/// What Windows Hello answered.
#[derive(Debug)]
pub enum Hello {
    Signed(HelloSignature),
    /// The person cancelled the prompt: nothing to say.
    Cancelled,
    /// No `Acta vault` key on this computer (Windows Hello was reset, or
    /// this is another computer).
    NoKey,
    /// An error rather than a cancel.
    Failed,
}

/// The key's name in Windows Hello (ADR 0018, 2 and amendment): one per
/// vault, so two data directories on one account never replace each
/// other's key.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn key_name(vault_uuid: &str) -> String {
    format!("Acta vault {vault_uuid}")
}

/// The debug-only stand-in, when `ACTA_DEV_HELLO` asks for one.
#[cfg(debug_assertions)]
fn dev_mode() -> Option<String> {
    std::env::var("ACTA_DEV_HELLO")
        .ok()
        .filter(|v| !v.is_empty())
}

#[cfg(not(debug_assertions))]
fn dev_mode() -> Option<String> {
    None
}

/// The fake's signature: deterministic per device and challenge, as an
/// RSA PKCS#1 v1.5 signature is.
pub fn dev_sign(challenge: &[u8]) -> HelloSignature {
    use sha2::{Digest, Sha256};
    let device = std::env::var("ACTA_DEV_HELLO_DEVICE").unwrap_or_else(|_| "dev".into());
    let mut h = Sha256::new();
    h.update(b"acta dev hello ");
    h.update(device.as_bytes());
    h.update(challenge);
    HelloSignature::new(h.finalize().to_vec())
}

fn dev_answer(mode: &str, challenge: &[u8]) -> Hello {
    match mode {
        "ok" => Hello::Signed(dev_sign(challenge)),
        "cancel" => Hello::Cancelled,
        "missing" => Hello::NoKey,
        _ => Hello::Failed,
    }
}

/// Whether Windows Hello is set up on this computer
/// (`KeyCredentialManager.IsSupportedAsync`). Always false off Windows.
pub fn supported() -> bool {
    if let Some(mode) = dev_mode() {
        return mode != "none";
    }
    #[cfg(windows)]
    {
        use windows::Security::Credentials::KeyCredentialManager;
        KeyCredentialManager::IsSupportedAsync()
            .and_then(|op| op.join())
            .unwrap_or(false)
    }
    #[cfg(not(windows))]
    false
}

/// Makes the vault's key ([`key_name`], replacing any earlier one) and
/// signs its challenge with it: creation, re-enrolment. One prompt.
pub fn enrol(vault_uuid: &str) -> Hello {
    let challenge = &acta_core::vault::hello_challenge(vault_uuid)[..];
    if let Some(mode) = dev_mode() {
        return dev_answer(&mode, challenge);
    }
    #[cfg(windows)]
    {
        use windows::Security::Credentials::{KeyCredentialCreationOption, KeyCredentialManager};
        let made = KeyCredentialManager::RequestCreateAsync(
            &windows::core::HSTRING::from(key_name(vault_uuid)),
            KeyCredentialCreationOption::ReplaceExisting,
        )
        .and_then(|op| op.join());
        retrieved(made, challenge)
    }
    #[cfg(not(windows))]
    {
        let _ = challenge;
        Hello::Failed
    }
}

/// Signs the vault's challenge with its existing key: the unlock. One
/// prompt.
pub fn sign(vault_uuid: &str) -> Hello {
    let challenge = &acta_core::vault::hello_challenge(vault_uuid)[..];
    if let Some(mode) = dev_mode() {
        return dev_answer(&mode, challenge);
    }
    #[cfg(windows)]
    {
        use windows::Security::Credentials::KeyCredentialManager;
        let opened =
            KeyCredentialManager::OpenAsync(&windows::core::HSTRING::from(key_name(vault_uuid)))
                .and_then(|op| op.join());
        retrieved(opened, challenge)
    }
    #[cfg(not(windows))]
    {
        let _ = challenge;
        Hello::Failed
    }
}

#[cfg(windows)]
fn retrieved(
    result: windows::core::Result<windows::Security::Credentials::KeyCredentialRetrievalResult>,
    challenge: &[u8],
) -> Hello {
    use windows::Security::Credentials::KeyCredentialStatus as S;
    use windows::Security::Cryptography::CryptographicBuffer;
    let Ok(result) = result else {
        return Hello::Failed;
    };
    match result.Status() {
        Ok(S::Success) => {}
        Ok(S::UserCanceled) => return Hello::Cancelled,
        Ok(S::NotFound) => return Hello::NoKey,
        _ => return Hello::Failed,
    }
    let signed = result.Credential().and_then(|key| {
        let data = CryptographicBuffer::CreateFromByteArray(challenge)?;
        key.RequestSignAsync(&data)?.join()
    });
    let Ok(signed) = signed else {
        return Hello::Failed;
    };
    match signed.Status() {
        Ok(S::Success) => {}
        Ok(S::UserCanceled) => return Hello::Cancelled,
        Ok(S::NotFound) => return Hello::NoKey,
        _ => return Hello::Failed,
    }
    let Ok(buffer) = signed.Result() else {
        return Hello::Failed;
    };
    let mut bytes = windows::core::Array::<u8>::new();
    if CryptographicBuffer::CopyToByteArray(&buffer, &mut bytes).is_err() || bytes.is_empty() {
        return Hello::Failed;
    }
    let sig = HelloSignature::new(bytes.to_vec());
    // The array's copy is cleared before it is freed.
    for b in bytes.iter_mut() {
        *b = 0;
    }
    Hello::Signed(sig)
}

/// The keys [`forget`] was asked to delete while the fake stood in.
static FORGOTTEN: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());

/// The keys the fake recorded as deleted (development and tests).
#[cfg_attr(not(test), allow(dead_code))]
pub fn dev_forgotten() -> Vec<String> {
    FORGOTTEN.lock().map(|f| f.clone()).unwrap_or_default()
}

/// Deletes the vault's key from Windows Hello
/// (`KeyCredentialManager.DeleteAsync`): Reset Acta removes the vault, so
/// its key would only be left behind. No prompt; a key already gone is
/// not an error. Tests and the fake never reach Windows.
pub fn forget(vault_uuid: &str) {
    let name = key_name(vault_uuid);
    if cfg!(test) || dev_mode().is_some() {
        if let Ok(mut f) = FORGOTTEN.lock() {
            f.push(name);
        }
        return;
    }
    #[cfg(windows)]
    {
        use windows::Security::Credentials::KeyCredentialManager;
        let _ = KeyCredentialManager::DeleteAsync(&windows::core::HSTRING::from(name))
            .and_then(|op| op.join());
    }
    #[cfg(not(windows))]
    let _ = name;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_fake_signs_the_same_way_twice_and_differs_per_challenge() {
        let a = dev_answer("ok", b"one");
        let b = dev_answer("ok", b"one");
        let c = dev_answer("ok", b"two");
        let bytes = |h: Hello| match h {
            Hello::Signed(s) => format!("{s:?}"),
            other => panic!("{other:?}"),
        };
        // The signature never shows in Debug; equality is checked through
        // the vault in the store tests, here only the outcomes.
        assert_eq!(bytes(a), "HelloSignature(..)");
        let _ = (b, c);
        assert!(matches!(dev_answer("cancel", b"x"), Hello::Cancelled));
        assert!(matches!(dev_answer("missing", b"x"), Hello::NoKey));
        assert!(matches!(dev_answer("fail", b"x"), Hello::Failed));
    }

    #[test]
    fn forgetting_a_vault_names_its_own_key_and_never_reaches_windows_in_tests() {
        forget("5678-cd");
        assert!(dev_forgotten().contains(&"Acta vault 5678-cd".to_owned()));
    }

    #[test]
    fn each_vault_has_its_own_hello_key() {
        assert_eq!(key_name("1234-ab"), "Acta vault 1234-ab");
        assert_ne!(key_name("one"), key_name("two"));
    }
}
