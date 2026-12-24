//! The vault key in a backup made while the vault was unlocked (ADR 0018,
//! amendment "Backups open with the backup passphrase alone"): one more
//! wrap of `VK`, under the backup's own passphrase, beside the recovery
//! key's or the master password's. It lives in the file only: the vault it
//! comes from never stores it, and an import keeps it only for entries
//! that wait for another vault's key.
//!
//! Wrapping and unwrapping run scrypt (about half a second): off the UI
//! thread.

use base64::Engine as _;
use rusqlite::Connection;

use super::crypto::{LOG_N_BACKUP, VaultKey};
use super::{UnlockedVault, VaultEntryId};
use crate::error::Result;
use crate::store::vault::{BACKUP_WRAP, XVaultKey, still_waiting, vault_uuid};
use crate::store::{
    ExportFile, ImportInto, ImportReport, Passphrase, Store, VaultImport, new_uuid,
};
use crate::time::now_ms;

/// The vault key of a backup, opened with its passphrase and held between
/// the import's preview and what the import does with it. Not `Clone`; its
/// `Debug` shows nothing; wiped when dropped.
pub struct BackupKey {
    uuid: String,
    key: VaultKey,
}

impl std::fmt::Debug for BackupKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("BackupKey(..)")
    }
}

/// What [`Store::import_backup`] did.
#[derive(Debug)]
pub struct VaultImported {
    pub report: ImportReport,
    /// The vault came with the backup, opened by its passphrase.
    pub unlocked: Option<UnlockedVault>,
    /// Entries of another vault wait, and this vault is locked: the key
    /// that re-seals them at the unlock that follows the import
    /// ([`UnlockedVault::reseal_backup`]).
    pub waiting: Option<BackupKey>,
}

impl BackupKey {
    /// The key of `file`'s vault, when the file carries it wrapped under
    /// `passphrase`. `None` for a file with no vault, one made while the
    /// vault was locked, or a wrap that does not open the file's own
    /// values: its entries then wait as without it. Acta writes one such
    /// wrap, so one is tried: a file cannot ask for hours of scrypt.
    pub fn open(file: &ExportFile, passphrase: &Passphrase) -> Option<BackupKey> {
        let b64 = base64::engine::general_purpose::STANDARD;
        let vault = file.vault.as_ref()?;
        let key = vault
            .keys
            .iter()
            .filter(|k| k.kind == BACKUP_WRAP && k.key_id == vault.uuid)
            .take(1)
            .find_map(|k| {
                let wrap = b64.decode(&k.wrap).ok()?;
                VaultKey::unwrap(&wrap, passphrase.secret()).ok()
            })?;
        // A key that opens none of the values it should is not this
        // vault's: adopting it would seal new values under a key no other
        // wrap opens.
        let mut own = vault.entries.iter().flat_map(|e| {
            e.secrets
                .iter()
                .filter(|s| s.key_id == vault.uuid)
                .map(move |s| (e, s))
        });
        let fits = |(e, s): (&crate::store::vault::XVaultEntry, _)| {
            let s: &crate::store::vault::XVaultSecret = s;
            b64.decode(&s.sealed)
                .is_ok_and(|bytes| key.open(&e.stamp.uuid, &s.field, &bytes).is_some())
        };
        let none = vault
            .entries
            .iter()
            .all(|e| e.secrets.iter().all(|s| s.key_id != vault.uuid));
        (none || own.any(fits)).then(|| BackupKey {
            uuid: vault.uuid.clone(),
            key,
        })
    }
}

impl UnlockedVault {
    /// This vault's key wrapped under a backup's own passphrase, for
    /// [`ExportFile::add_vault_wrap`]: made when the person asks for the
    /// backup, so the key itself is not held while they choose where to
    /// save it.
    pub fn backup_wrap(&self, passphrase: &Passphrase) -> Result<XVaultKey> {
        let wrap = self.key.wrap(passphrase.secret(), LOG_N_BACKUP)?;
        Ok(XVaultKey {
            uuid: new_uuid(),
            key_id: self.uuid.clone(),
            kind: BACKUP_WRAP.into(),
            wrap: base64::engine::general_purpose::STANDARD.encode(wrap),
            created_at: now_ms(),
            imported_at: None,
        })
    }

    /// Re-seals the entries that came with the backup `key` was opened
    /// from, as [`UnlockedVault::reseal_foreign`] does with a password.
    pub fn reseal_backup(
        &self,
        store: &mut Store,
        key: &BackupKey,
    ) -> Result<(usize, Vec<VaultEntryId>)> {
        let tx = store.write()?;
        let done = self.reseal_rows(&tx, &key.uuid, &key.key)?;
        tx.commit()?;
        Ok(done)
    }
}

impl ExportFile {
    /// Adds the wrap of [`UnlockedVault::backup_wrap`] to a payload about
    /// to be written: the backup's passphrase alone then opens its vault
    /// on another computer. Does nothing for a payload that holds no vault
    /// or another one.
    pub fn add_vault_wrap(&mut self, wrap: XVaultKey) {
        if let Some(vault) = self.vault.as_mut().filter(|v| v.uuid == wrap.key_id) {
            vault.keys.push(wrap);
        }
    }
}

impl Store {
    /// [`Store::import`], or [`Store::import_into`] with a place chosen,
    /// of a backup whose vault key was opened with its
    /// passphrase (`key`): a vault adopted here arrives unlocked, and
    /// another vault's entries are re-sealed under `current`, the vault
    /// unlocked here, in the import's own transaction. With this vault
    /// locked they wait, and the key comes back for the unlock that
    /// follows.
    pub fn import_backup(
        &mut self,
        file: &ExportFile,
        into: Option<ImportInto>,
        key: Option<BackupKey>,
        current: Option<&UnlockedVault>,
    ) -> Result<VaultImported> {
        let (report, resealed) = self.import_then(file, into, |tx: &Connection, report| {
            let (Some(key), Some(mine), VaultImport::Other { .. }) = (&key, current, report.vault)
            else {
                return Ok(false);
            };
            // Another vault took this one's place since the unlock.
            if vault_uuid(tx)?.as_deref() != Some(mine.vault_uuid()) {
                return Ok(false);
            }
            mine.reseal_rows(tx, &key.uuid, &key.key)?;
            // What did not open, and what the file holds of a third vault,
            // still waits.
            let waiting = match &file.vault {
                Some(v) => still_waiting(tx, v, mine.vault_uuid())?,
                None => 0,
            };
            report.vault = VaultImport::Other { waiting };
            Ok(true)
        })?;
        let (unlocked, waiting) = match (key, report.vault) {
            (Some(k), VaultImport::Adopted) => (
                Some(UnlockedVault {
                    uuid: k.uuid,
                    key: k.key,
                }),
                None,
            ),
            (Some(k), VaultImport::Other { waiting }) if !resealed && waiting > 0 => {
                (None, Some(k))
            }
            _ => (None, None),
        };
        Ok(VaultImported {
            report,
            unlocked,
            waiting,
        })
    }
}
