//! The unlocked vault: the one handle through which a sealed value is
//! read or written (ADR 0018, 3). Only the master password, the recovery
//! key or Windows Hello's signature makes one (ADR 0018, amendment), so
//! only the app holds one; locking is dropping it (the key is wiped).
//!
//! Windows Hello itself is the app's: it asks Windows to sign
//! [`hello_challenge`] with the key `Acta vault` and hands the signature
//! here. HKDF-SHA256 over the signature gives the key that wraps `VK`
//! (XChaCha20-Poly1305), so the signature is the secret and is wiped
//! after use. The RSA signature Windows Hello makes (PKCS#1 v1.5) is the
//! same each time for the same key and challenge.
//!
//! Unwrapping and wrapping take about a second (scrypt): the app calls
//! [`UnlockedVault::create`], [`UnlockedVault::unlock`],
//! [`UnlockedVault::change_master_password`] and
//! [`UnlockedVault::reseal_foreign`] on a background executor, never on
//! the UI thread. The others are one seal or open, microseconds.

use rusqlite::{OptionalExtension, params};

use zeroize::Zeroizing;

use super::crypto::{KEY_BYTES, LOG_N, LOG_N_RECOVERY, UnwrapError, VaultKey};
use super::file::{
    CERT_FINGERPRINT, CERT_ISSUER, CERT_SERIAL, CERT_SUBJECT, CERT_VALID_FROM, CERT_VALID_UNTIL,
    FILE_CHAIN, FILE_NAME, FILE_PASSWORD, FILE_SIZE, FILE_TEXT, FILE_TYPE, VaultFile, joined,
};
use super::{
    MIN_MASTER_PASSWORD_CHARS, MasterPassword, RecoveryKey, SECRET_MAX_BYTES, SecretField,
    SecretValue, TotpCode, parse_totp,
};
use crate::error::{Error, Result};
use crate::model::{Author, VaultEntryId};
use crate::store::Store;
use crate::store::new_uuid;
use crate::store::vault::{
    erase_entries, field_name_arg, field_value_arg, has_foreign, insert_field, live_uuid,
    read_field, remove_file, sealed, touch, vault_uuid,
};
use crate::time::now_ms;

/// The vault, unlocked: its uuid and its key. Not `Clone`; its `Debug`
/// shows nothing.
pub struct UnlockedVault {
    pub(super) uuid: String,
    pub(super) key: VaultKey,
}

impl std::fmt::Debug for UnlockedVault {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("UnlockedVault(..)")
    }
}

fn unwrap_error(e: UnwrapError) -> Error {
    match e {
        UnwrapError::Wrong => Error::WrongMasterPassword,
        UnwrapError::Damaged => Error::VaultKeyDamaged,
    }
}

fn check_new_password(password: &MasterPassword) -> Result<()> {
    if password.chars() < MIN_MASTER_PASSWORD_CHARS {
        return Err(Error::MasterPasswordTooShort {
            min: MIN_MASTER_PASSWORD_CHARS,
        });
    }
    Ok(())
}

/// What Windows Hello signs to unlock this vault (ADR 0018, 2): a fixed
/// prefix and the vault's uuid, so one Hello key serves one vault.
pub fn hello_challenge(vault_uuid: &str) -> Vec<u8> {
    let mut c = HELLO_PREFIX.to_vec();
    c.extend_from_slice(vault_uuid.as_bytes());
    c
}

const HELLO_PREFIX: &[u8] = b"acta vault hello v1";

/// Windows Hello's signature of [`hello_challenge`]. Wiped when dropped;
/// its `Debug` shows nothing.
pub struct HelloSignature(Zeroizing<Vec<u8>>);

impl HelloSignature {
    pub fn new(bytes: Vec<u8>) -> HelloSignature {
        HelloSignature(Zeroizing::new(bytes))
    }

    /// HKDF-SHA256 (RFC 5869) over the signature: the key that wraps `VK`.
    fn kek(&self) -> Zeroizing<[u8; KEY_BYTES]> {
        use hmac::{Hmac, KeyInit, Mac};
        type H = Hmac<sha2::Sha256>;
        let mut extract = <H as KeyInit>::new_from_slice(HELLO_PREFIX).expect("any length");
        extract.update(&self.0);
        let prk = Zeroizing::new(extract.finalize().into_bytes());
        let mut expand = <H as KeyInit>::new_from_slice(&prk).expect("any length");
        expand.update(b"vault key wrap");
        expand.update(&[1]);
        let okm = expand.finalize().into_bytes();
        let mut out = Zeroizing::new([0u8; KEY_BYTES]);
        out.copy_from_slice(&okm[..KEY_BYTES]);
        out
    }
}

impl std::fmt::Debug for HelloSignature {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("HelloSignature(..)")
    }
}

/// A new vault's uuid, made before the vault so Windows Hello can sign
/// its challenge first.
pub fn new_vault_uuid() -> String {
    new_uuid()
}

fn insert_key(tx: &rusqlite::Connection, key_id: &str, kind: &str, wrap: &[u8]) -> Result<()> {
    tx.execute(
        "INSERT INTO vault_keys (uuid, key_id, kind, wrap, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![new_uuid(), key_id, kind, wrap, now_ms()],
    )?;
    Ok(())
}

fn own_wrap(store: &Store, uuid: &str, kind: &str) -> Result<Option<Vec<u8>>> {
    Ok(store
        .conn
        .query_row(
            "SELECT wrap FROM vault_keys WHERE key_id = ?1 AND kind = ?2
             ORDER BY created_at DESC, id DESC LIMIT 1",
            params![uuid, kind],
            |r| r.get(0),
        )
        .optional()?)
}

impl UnlockedVault {
    /// Creates the vault on Windows (ADR 0018, amendment): a new random
    /// key wrapped by the recovery key and, when given, by Windows Hello's
    /// signature of [`hello_challenge`] of `uuid` (from
    /// [`new_vault_uuid`]). The vault is unlocked afterwards.
    pub fn create_with_recovery(
        store: &mut Store,
        uuid: &str,
        recovery: &RecoveryKey,
        hello: Option<&HelloSignature>,
    ) -> Result<UnlockedVault> {
        if vault_uuid(&store.conn)?.is_some() {
            return Err(Error::VaultExists);
        }
        let key = VaultKey::generate()?;
        let wrap = key.wrap(&recovery.passphrase(), LOG_N_RECOVERY)?;
        let hello_wrap = hello
            .map(|sig| key.wrap_with(&sig.kek(), &hello_challenge(uuid)))
            .transpose()?;
        let tx = store.write()?;
        if vault_uuid(&tx)?.is_some() {
            return Err(Error::VaultExists);
        }
        tx.execute(
            "INSERT INTO vault (id, uuid, created_at) VALUES (1, ?1, ?2)",
            params![uuid, now_ms()],
        )?;
        insert_key(&tx, uuid, "recovery", &wrap)?;
        if let Some(w) = hello_wrap {
            insert_key(&tx, uuid, "hello", &w)?;
        }
        tx.commit()?;
        Ok(UnlockedVault {
            uuid: uuid.to_owned(),
            key,
        })
    }

    /// Unlocks the vault with its recovery key.
    pub fn unlock_recovery(store: &Store, recovery: &RecoveryKey) -> Result<UnlockedVault> {
        let uuid = vault_uuid(&store.conn)?.ok_or(Error::NoVault)?;
        let wrap = own_wrap(store, &uuid, "recovery")?.ok_or(Error::NoRecoveryKey)?;
        let key = VaultKey::unwrap(&wrap, &recovery.passphrase()).map_err(|e| match e {
            UnwrapError::Wrong => Error::WrongRecoveryKey,
            UnwrapError::Damaged => Error::VaultKeyDamaged,
        })?;
        Ok(UnlockedVault { uuid, key })
    }

    /// Unlocks the vault with Windows Hello's signature.
    pub fn unlock_hello(store: &Store, signature: &HelloSignature) -> Result<UnlockedVault> {
        let uuid = vault_uuid(&store.conn)?.ok_or(Error::NoVault)?;
        let wrap = own_wrap(store, &uuid, "hello")?.ok_or(Error::NoHelloWrap)?;
        let key = VaultKey::unwrap_with(&wrap, &signature.kek(), &hello_challenge(&uuid)).map_err(
            |e| match e {
                UnwrapError::Wrong => Error::HelloMismatch,
                UnwrapError::Damaged => Error::VaultKeyDamaged,
            },
        )?;
        Ok(UnlockedVault { uuid, key })
    }

    /// Enrols Windows Hello again (the set-up step): its wrap replaces any
    /// earlier one.
    pub fn enrol_hello(&self, store: &mut Store, signature: &HelloSignature) -> Result<()> {
        let wrap = self
            .key
            .wrap_with(&signature.kek(), &hello_challenge(&self.uuid))?;
        let tx = store.write()?;
        tx.execute(
            "DELETE FROM vault_keys WHERE key_id = ?1 AND kind = 'hello'",
            [&self.uuid],
        )?;
        insert_key(&tx, &self.uuid, "hello", &wrap)?;
        tx.commit()?;
        Ok(())
    }

    /// Makes `recovery` the vault's recovery key: its wrap replaces the
    /// current one, which stops opening the vault ("Replace recovery
    /// key", or "Make a recovery key" for a vault that had none).
    pub fn set_recovery_key(&self, store: &mut Store, recovery: &RecoveryKey) -> Result<()> {
        let wrap = self.key.wrap(&recovery.passphrase(), LOG_N_RECOVERY)?;
        let tx = store.write()?;
        tx.execute(
            "DELETE FROM vault_keys WHERE key_id = ?1 AND kind = 'recovery'",
            [&self.uuid],
        )?;
        insert_key(&tx, &self.uuid, "recovery", &wrap)?;
        tx.commit()?;
        Ok(())
    }

    /// "Make a recovery key..." on Windows, for a vault made on macOS or
    /// Linux: its recovery key and Windows Hello's wrap in one step, so
    /// neither is there without the other. `hello` is `None` where Windows
    /// Hello is not set up or already opens the vault.
    pub fn make_recovery_key(
        &self,
        store: &mut Store,
        recovery: &RecoveryKey,
        hello: Option<&HelloSignature>,
    ) -> Result<()> {
        let wrap = self.key.wrap(&recovery.passphrase(), LOG_N_RECOVERY)?;
        let hello = hello
            .map(|sig| self.key.wrap_with(&sig.kek(), &hello_challenge(&self.uuid)))
            .transpose()?;
        let tx = store.write()?;
        for (kind, wrap) in [("recovery", Some(wrap)), ("hello", hello)] {
            let Some(wrap) = wrap else { continue };
            tx.execute(
                "DELETE FROM vault_keys WHERE key_id = ?1 AND kind = ?2",
                params![self.uuid, kind],
            )?;
            insert_key(&tx, &self.uuid, kind, &wrap)?;
        }
        tx.commit()?;
        Ok(())
    }

    /// Sets a master password on a vault that came from Windows (the
    /// set-up step on macOS and Linux); the recovery key still opens it.
    pub fn set_master_password(&self, store: &mut Store, password: &MasterPassword) -> Result<()> {
        check_new_password(password)?;
        let wrap = self.key.wrap(password.secret(), LOG_N)?;
        let tx = store.write()?;
        tx.execute(
            "DELETE FROM vault_keys WHERE key_id = ?1 AND kind = 'password'",
            [&self.uuid],
        )?;
        insert_key(&tx, &self.uuid, "password", &wrap)?;
        tx.commit()?;
        Ok(())
    }

    /// Creates the vault: a new random key wrapped by `password`. The
    /// vault is unlocked afterwards.
    pub fn create(store: &mut Store, password: &MasterPassword) -> Result<UnlockedVault> {
        check_new_password(password)?;
        if vault_uuid(&store.conn)?.is_some() {
            return Err(Error::VaultExists);
        }
        let key = VaultKey::generate()?;
        // The slow part, before the write lock is taken.
        let wrap = key.wrap(password.secret(), LOG_N)?;
        let uuid = new_uuid();
        let now = now_ms();
        let tx = store.write()?;
        if vault_uuid(&tx)?.is_some() {
            return Err(Error::VaultExists);
        }
        tx.execute(
            "INSERT INTO vault (id, uuid, created_at) VALUES (1, ?1, ?2)",
            params![uuid, now],
        )?;
        tx.execute(
            "INSERT INTO vault_keys (uuid, key_id, kind, wrap, created_at) VALUES (?1, ?2, 'password', ?3, ?4)",
            params![new_uuid(), uuid, wrap, now],
        )?;
        tx.commit()?;
        Ok(UnlockedVault { uuid, key })
    }

    /// Unlocks the vault with the master password.
    pub fn unlock(store: &Store, password: &MasterPassword) -> Result<UnlockedVault> {
        let uuid = vault_uuid(&store.conn)?.ok_or(Error::NoVault)?;
        let wrap: Vec<u8> = store
            .conn
            .query_row(
                "SELECT wrap FROM vault_keys WHERE key_id = ?1 AND kind = 'password'
                 ORDER BY created_at DESC, id DESC LIMIT 1",
                [&uuid],
                |r| r.get(0),
            )
            .optional()?
            .ok_or(Error::NoMasterPassword)?;
        let key = VaultKey::unwrap(&wrap, password.secret()).map_err(unwrap_error)?;
        Ok(UnlockedVault { uuid, key })
    }

    /// Changes the master password: the vault key is wrapped again, the
    /// sealed fields do not change (ADR 0018, 9). Works locked or
    /// unlocked; returns the vault unlocked. Backups made before keep
    /// opening with the previous master password.
    pub fn change_master_password(
        store: &mut Store,
        current: &MasterPassword,
        new: &MasterPassword,
    ) -> Result<UnlockedVault> {
        check_new_password(new)?;
        let vault = Self::unlock(store, current)?;
        let wrap = vault.key.wrap(new.secret(), LOG_N)?;
        let tx = store.write()?;
        tx.execute(
            "DELETE FROM vault_keys WHERE key_id = ?1 AND kind = 'password'",
            [&vault.uuid],
        )?;
        tx.execute(
            "INSERT INTO vault_keys (uuid, key_id, kind, wrap, created_at) VALUES (?1, ?2, 'password', ?3, ?4)",
            params![new_uuid(), vault.uuid, wrap, now_ms()],
        )?;
        tx.commit()?;
        Ok(vault)
    }

    /// Locks the vault: the key is wiped.
    pub fn lock(self) {}

    /// The vault's uuid.
    pub fn vault_uuid(&self) -> &str {
        &self.uuid
    }

    /// A sealed value of a live entry, or `None` when it is not set.
    pub fn secret(
        &self,
        store: &Store,
        entry: VaultEntryId,
        field: &SecretField,
    ) -> Result<Option<SecretValue>> {
        let Some(plain) = self.open_sealed(store, entry, field)? else {
            return Ok(None);
        };
        let text =
            std::str::from_utf8(&plain).map_err(|_| Error::SecretDamaged(entry.to_string()))?;
        Ok(Some(SecretValue::new(text.to_owned())))
    }

    /// The bytes of a sealed field, text or not.
    fn open_sealed(
        &self,
        store: &Store,
        entry: VaultEntryId,
        field: &SecretField,
    ) -> Result<Option<Zeroizing<Vec<u8>>>> {
        let uuid = live_uuid(&store.conn, entry)?;
        let Some((key_id, bytes)) = sealed(&store.conn, entry, field)? else {
            return Ok(None);
        };
        if key_id != self.uuid {
            return Err(Error::FromBackup(entry.to_string()));
        }
        self.key
            .open(&uuid, &field.stored(), &bytes)
            .map(Some)
            .ok_or_else(|| Error::SecretDamaged(entry.to_string()))
    }

    /// Seals a new value (`Some`) or clears it (`None`, or an empty value).
    /// A one-time code takes an `otpauth://` link or a setup key and is
    /// stored as a canonical link. A custom field must exist and be secret.
    /// Clearing also works on a value still sealed under a backup's key.
    pub fn set_secret(
        &self,
        store: &mut Store,
        entry: VaultEntryId,
        field: &SecretField,
        value: Option<&SecretValue>,
        author: Author,
    ) -> Result<()> {
        let value = value.filter(|v| !v.is_empty());
        let canonical = match (field, value) {
            (SecretField::Totp, Some(v)) => Some(parse_totp(v.expose())?.to_uri()),
            _ => None,
        };
        let plain: Option<&[u8]> = match (&canonical, value) {
            (Some(uri), _) => Some(uri.as_bytes()),
            (None, Some(v)) => Some(v.expose().as_bytes()),
            (None, None) => None,
        };
        if plain.is_some_and(|p| p.len() > SECRET_MAX_BYTES) {
            return Err(Error::Invalid(format!(
                "a secret holds at most {} KiB",
                SECRET_MAX_BYTES / 1024
            )));
        }
        let tx = store.write()?;
        let uuid = live_uuid(&tx, entry)?;
        if let SecretField::Custom(f) = field
            && !read_field(&tx, entry, f)?.0
        {
            return Err(Error::Invalid("that field is not secret".into()));
        }
        // Clearing a value destroys it and reads nothing, so it works even
        // on an entry waiting for a backup's master password (a damaged
        // value can only go this way); writing one does not.
        if plain.is_some() && has_foreign(&tx, entry, &self.uuid)? {
            return Err(Error::FromBackup(entry.to_string()));
        }
        let name = field.stored();
        if *field == SecretField::Password {
            // It is the person's from now on: it no longer goes with the
            // file it came with.
            tx.execute(
                "DELETE FROM vault_fields WHERE entry_id = ?1 AND name = ?2",
                params![entry.0, FILE_PASSWORD],
            )?;
        }
        match plain {
            Some(p) => {
                let bytes = self.key.seal(&uuid, &name, p)?;
                tx.execute(
                    "INSERT INTO vault_secrets (entry_id, field, key_id, sealed) VALUES (?1, ?2, ?3, ?4)
                     ON CONFLICT (entry_id, field) DO UPDATE SET key_id = excluded.key_id, sealed = excluded.sealed",
                    params![entry.0, name, self.uuid, bytes],
                )?;
            }
            None => {
                let before = sealed(&tx, entry, field)?;
                tx.execute(
                    "DELETE FROM vault_secrets WHERE entry_id = ?1 AND field = ?2",
                    params![entry.0, name],
                )?;
                // A backup's key goes with the last value it sealed.
                if let Some((key_id, _)) = before
                    && key_id != self.uuid
                {
                    tx.execute(
                        "DELETE FROM vault_keys WHERE key_id = ?1 AND kind = 'foreign'
                           AND NOT EXISTS (SELECT 1 FROM vault_secrets WHERE key_id = ?1)",
                        [&key_id],
                    )?;
                }
            }
        }
        touch(&tx, entry.0, author, now_ms())?;
        tx.commit()?;
        Ok(())
    }

    /// The entry's current one-time code at `unix_secs`, if it has a seed.
    pub fn totp(
        &self,
        store: &Store,
        entry: VaultEntryId,
        unix_secs: u64,
    ) -> Result<Option<TotpCode>> {
        let Some(uri) = self.secret(store, entry, &SecretField::Totp)? else {
            return Ok(None);
        };
        Ok(Some(parse_totp(uri.expose())?.code_at(unix_secs)))
    }

    /// Keeps `file` as the entry's one: it replaces the file before it and
    /// every field read from that one.
    pub fn set_file(
        &self,
        store: &mut Store,
        entry: VaultEntryId,
        file: &VaultFile,
        author: Author,
    ) -> Result<()> {
        let tx = store.write()?;
        let uuid = live_uuid(&tx, entry)?;
        if has_foreign(&tx, entry, &self.uuid)? {
            return Err(Error::FromBackup(entry.to_string()));
        }
        // A password the person typed stays unless the file has its own.
        remove_file(&tx, entry)?;
        let text = file
            .sealed
            .as_ref()
            .is_some_and(|b| std::str::from_utf8(b).is_ok());
        let mut fields = vec![
            (FILE_NAME, file.name.clone()),
            (FILE_TYPE, file.kind.stored().to_owned()),
            (FILE_SIZE, file.size.to_string()),
        ];
        if text {
            fields.push((FILE_TEXT, "1".to_owned()));
        }
        if file.password.is_some() {
            fields.push((FILE_PASSWORD, "1".to_owned()));
        }
        if let Some(chain) = &file.chain {
            fields.push((FILE_CHAIN, chain.clone()));
        }
        if let Some(c) = &file.cert {
            fields.extend([
                (CERT_SUBJECT, c.subject.clone()),
                (CERT_ISSUER, c.issuer.clone()),
                (CERT_SERIAL, c.serial.clone()),
                (CERT_FINGERPRINT, c.fingerprint.clone()),
                (CERT_VALID_FROM, c.valid_from.to_string()),
                (CERT_VALID_UNTIL, c.valid_until.to_string()),
            ]);
        }
        for (name, value) in fields {
            insert_field(
                &tx,
                entry,
                name,
                false,
                Some(&field_value_arg(name, &value)?),
            )?;
        }
        let sealed = [
            (
                SecretField::File,
                file.sealed.as_ref().map(|b| b.as_slice()),
            ),
            (
                SecretField::PrivateKey,
                file.private_key.as_ref().map(|k| k.expose().as_bytes()),
            ),
            (
                SecretField::Password,
                file.password.as_ref().map(|p| p.expose().as_bytes()),
            ),
        ];
        for (field, plain) in sealed {
            let Some(plain) = plain else { continue };
            let name = field.stored();
            let bytes = self.key.seal(&uuid, &name, plain)?;
            tx.execute(
                "INSERT OR REPLACE INTO vault_secrets (entry_id, field, key_id, sealed)
                 VALUES (?1, ?2, ?3, ?4)",
                params![entry.0, name, self.uuid, bytes],
            )?;
        }
        touch(&tx, entry.0, author, now_ms())?;
        tx.commit()?;
        Ok(())
    }

    /// The entry's file as "Save as..." writes it: the sealed bytes, or the
    /// certificates and their key put back together.
    pub fn file(&self, store: &Store, entry: VaultEntryId) -> Result<Option<Zeroizing<Vec<u8>>>> {
        let e = store.vault_entry(entry)?;
        let Some(kind) = e.file_type() else {
            return Ok(None);
        };
        if let Some(chain) = e.file_field(FILE_CHAIN) {
            let key = self.secret(store, entry, &SecretField::PrivateKey)?;
            return Ok(Some(joined(kind, chain, key.as_ref())));
        }
        self.open_sealed(store, entry, &SecretField::File)
    }

    /// Adds a secret custom field with its value; its uuid.
    pub fn add_secret_field(
        &self,
        store: &mut Store,
        entry: VaultEntryId,
        name: &str,
        value: &SecretValue,
        author: Author,
    ) -> Result<String> {
        let name = field_name_arg(name)?;
        // A template's own name would be read as that row, not as this
        // field (`custom_fields`).
        if super::is_builtin_name(&name) {
            return Err(Error::Invalid(format!(
                "{name} is a built-in field name; choose another"
            )));
        }
        if value.expose().len() > SECRET_MAX_BYTES {
            return Err(Error::Invalid("a secret is too long".into()));
        }
        let tx = store.write()?;
        let uuid = live_uuid(&tx, entry)?;
        if has_foreign(&tx, entry, &self.uuid)? {
            return Err(Error::FromBackup(entry.to_string()));
        }
        let field = insert_field(&tx, entry, &name, true, None)?;
        let stored = SecretField::Custom(field.clone()).stored();
        let bytes = self.key.seal(&uuid, &stored, value.expose().as_bytes())?;
        tx.execute(
            "INSERT INTO vault_secrets (entry_id, field, key_id, sealed) VALUES (?1, ?2, ?3, ?4)",
            params![entry.0, stored, self.uuid, bytes],
        )?;
        touch(&tx, entry.0, author, now_ms())?;
        tx.commit()?;
        Ok(field)
    }

    /// "Make readable...": a secret custom field becomes public, its value
    /// stored like a title (the app confirms first).
    pub fn make_readable(
        &self,
        store: &mut Store,
        entry: VaultEntryId,
        field: &str,
        author: Author,
    ) -> Result<()> {
        let value = self
            .secret(store, entry, &SecretField::Custom(field.to_owned()))?
            .unwrap_or_else(|| SecretValue::new(String::new()));
        let value = crate::store::vault::field_value_arg("", value.expose())?;
        let tx = store.write()?;
        if !read_field(&tx, entry, field)?.0 {
            return Ok(());
        }
        tx.execute(
            "UPDATE vault_fields SET secret = 0, value = ?3 WHERE entry_id = ?1 AND uuid = ?2",
            params![entry.0, field, value],
        )?;
        tx.execute(
            "DELETE FROM vault_secrets WHERE entry_id = ?1 AND field = ?2",
            params![entry.0, SecretField::Custom(field.to_owned()).stored()],
        )?;
        touch(&tx, entry.0, author, now_ms())?;
        tx.commit()?;
        Ok(())
    }

    /// "Make secret": a public custom field's value is sealed.
    pub fn make_secret(
        &self,
        store: &mut Store,
        entry: VaultEntryId,
        field: &str,
        author: Author,
    ) -> Result<()> {
        let tx = store.write()?;
        let uuid = live_uuid(&tx, entry)?;
        let (secret, value) = read_field(&tx, entry, field)?;
        if secret {
            return Ok(());
        }
        if has_foreign(&tx, entry, &self.uuid)? {
            return Err(Error::FromBackup(entry.to_string()));
        }
        let stored = SecretField::Custom(field.to_owned()).stored();
        let value = zeroize::Zeroizing::new(value.unwrap_or_default());
        if !value.is_empty() {
            let bytes = self.key.seal(&uuid, &stored, value.as_bytes())?;
            tx.execute(
                "INSERT INTO vault_secrets (entry_id, field, key_id, sealed) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT (entry_id, field) DO UPDATE SET key_id = excluded.key_id, sealed = excluded.sealed",
                params![entry.0, stored, self.uuid, bytes],
            )?;
        }
        tx.execute(
            "UPDATE vault_fields SET secret = 1, value = NULL WHERE entry_id = ?1 AND uuid = ?2",
            params![entry.0, field],
        )?;
        touch(&tx, entry.0, author, now_ms())?;
        tx.commit()?;
        Ok(())
    }

    /// Re-seals the entries that came with another vault's backup under
    /// this vault's key, given that backup's master password, in one
    /// transaction (ADR 0018, 9). Returns the entries re-sealed and the
    /// ones holding a value that does not open under the backup's key:
    /// those values stay sealed under it (the others of the entry move),
    /// and its key records go only once no value names it any more.
    /// "Delete them" is the way out for what stays.
    pub fn reseal_foreign(
        &self,
        store: &mut Store,
        key_id: &str,
        password: &MasterPassword,
    ) -> Result<(usize, Vec<VaultEntryId>)> {
        self.reseal_foreign_with(store, key_id, password.secret())
    }

    /// [`UnlockedVault::reseal_foreign`] with that vault's recovery key
    /// (its wrap travels in the backup like the master password's). A
    /// key that opens none of its wraps reads as a wrong recovery key.
    pub fn reseal_foreign_recovery(
        &self,
        store: &mut Store,
        key_id: &str,
        recovery: &RecoveryKey,
    ) -> Result<(usize, Vec<VaultEntryId>)> {
        self.reseal_foreign_with(store, key_id, &recovery.passphrase())
            .map_err(|e| match e {
                Error::WrongMasterPassword => Error::WrongRecoveryKey,
                e => e,
            })
    }

    /// [`UnlockedVault::reseal_foreign`] with the passphrase of the backup
    /// they came with, when that backup was made with its vault unlocked.
    pub fn reseal_foreign_passphrase(
        &self,
        store: &mut Store,
        key_id: &str,
        passphrase: &crate::store::Passphrase,
    ) -> Result<(usize, Vec<VaultEntryId>)> {
        self.reseal_foreign_with(store, key_id, passphrase.secret())
            .map_err(|e| match e {
                Error::WrongMasterPassword => Error::WrongPassphrase,
                e => e,
            })
    }

    fn reseal_foreign_with(
        &self,
        store: &mut Store,
        key_id: &str,
        password: &age::secrecy::SecretString,
    ) -> Result<(usize, Vec<VaultEntryId>)> {
        if key_id == self.uuid {
            return Err(Error::Invalid("that is this vault's own key".into()));
        }
        let wraps: Vec<Vec<u8>> = {
            let mut stmt = store.conn.prepare(
                "SELECT wrap FROM vault_keys WHERE key_id = ?1 AND kind = 'foreign' ORDER BY id",
            )?;
            stmt.query_map([key_id], |r| r.get(0))?
                .collect::<rusqlite::Result<_>>()?
        };
        if wraps.is_empty() {
            return Err(Error::NotFound("that backup's key".into()));
        }
        // Any wrap that the password opens will do. When none does, a
        // wrong password is the likelier story than damage, so it wins.
        let mut foreign = None;
        let mut failure = UnwrapError::Damaged;
        for wrap in &wraps {
            match VaultKey::unwrap(wrap, password) {
                Ok(key) => {
                    foreign = Some(key);
                    break;
                }
                Err(UnwrapError::Wrong) => failure = UnwrapError::Wrong,
                Err(UnwrapError::Damaged) => {}
            }
        }
        let foreign = foreign.ok_or_else(|| unwrap_error(failure))?;
        let tx = store.write()?;
        let done = self.reseal_rows(&tx, key_id, &foreign)?;
        tx.commit()?;
        Ok(done)
    }

    /// Moves every value sealed under `foreign`, the key of the vault
    /// `key_id`, to this vault's key, inside the caller's transaction.
    pub(super) fn reseal_rows(
        &self,
        tx: &rusqlite::Connection,
        key_id: &str,
        foreign: &VaultKey,
    ) -> Result<(usize, Vec<VaultEntryId>)> {
        if key_id == self.uuid {
            return Err(Error::Invalid("that is this vault's own key".into()));
        }
        let rows: Vec<(i64, i64, String, String, Vec<u8>)> = {
            let mut stmt = tx.prepare(
                "SELECT s.id, e.id, e.uuid, s.field, s.sealed FROM vault_secrets s
                 JOIN vault_entries e ON e.id = s.entry_id WHERE s.key_id = ?1 ORDER BY s.id",
            )?;
            stmt.query_map([key_id], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
            })?
            .collect::<rusqlite::Result<_>>()?
        };
        let now = now_ms();
        let mut moved = std::collections::BTreeSet::new();
        let mut damaged = std::collections::BTreeSet::new();
        for (sid, eid, euuid, field, bytes) in rows {
            let Some(plain) = foreign.open(&euuid, &field, &bytes) else {
                damaged.insert(eid);
                continue;
            };
            let again = self.key.seal(&euuid, &field, &plain)?;
            tx.execute(
                "UPDATE vault_secrets SET key_id = ?2, sealed = ?3 WHERE id = ?1",
                params![sid, self.uuid, again],
            )?;
            moved.insert(eid);
        }
        for eid in &moved {
            touch(tx, *eid, Author::Human, now)?;
        }
        if damaged.is_empty() {
            tx.execute(
                "DELETE FROM vault_keys WHERE key_id = ?1 AND kind = 'foreign'",
                [key_id],
            )?;
        }
        let resealed = moved.difference(&damaged).count();
        Ok((resealed, damaged.into_iter().map(VaultEntryId).collect()))
    }

    /// "Delete them": destroys what waits for that backup's master
    /// password, and its key records. An entry that holds nothing else is
    /// erased (not trashed: its secrets cannot be opened); one that also
    /// holds values under another key (re-sealed ones, beside a damaged
    /// value) keeps them and loses only the values under that key. Returns
    /// the number of entries erased.
    pub fn delete_foreign(&self, store: &mut Store, key_id: &str) -> Result<usize> {
        if key_id == self.uuid {
            return Err(Error::Invalid("that is this vault's own key".into()));
        }
        let tx = store.write()?;
        let ids = |sql: &str| -> Result<Vec<i64>> {
            let mut stmt = tx.prepare(sql)?;
            Ok(stmt
                .query_map([key_id], |r| r.get::<_, i64>(0))?
                .collect::<rusqlite::Result<_>>()?)
        };
        let kept = ids(
            "SELECT DISTINCT entry_id FROM vault_secrets s WHERE key_id = ?1
               AND EXISTS (SELECT 1 FROM vault_secrets o WHERE o.entry_id = s.entry_id AND o.key_id <> ?1)
             ORDER BY entry_id",
        )?;
        let gone = ids(
            "SELECT DISTINCT entry_id FROM vault_secrets s WHERE key_id = ?1
               AND NOT EXISTS (SELECT 1 FROM vault_secrets o WHERE o.entry_id = s.entry_id AND o.key_id <> ?1)
             ORDER BY entry_id",
        )?;
        tx.execute("DELETE FROM vault_secrets WHERE key_id = ?1", [key_id])?;
        let now = now_ms();
        for eid in kept {
            touch(&tx, eid, Author::Human, now)?;
        }
        let gone: Vec<String> = gone.iter().map(i64::to_string).collect();
        let n = erase_entries(&tx, &gone.join(","))?;
        tx.execute(
            "DELETE FROM vault_keys WHERE key_id = ?1 AND kind = 'foreign'",
            [key_id],
        )?;
        tx.commit()?;
        Ok(n)
    }
}

#[cfg(test)]
#[path = "unlocked_tests.rs"]
mod tests;
