//! The proxy setting (components-app.md 5, Settings > Network): in the
//! encrypted database, never in `preferences.json`; the password only in a
//! vault entry, found again by its uuid.

use std::path::Path;

use serde::{Deserialize, Serialize};

use super::proxy::Proxy;
use crate::model::{Author, ContactLevel, VaultEntryId};
use crate::store::{Store, StoreConfig};
use crate::vault::{SecretField, VaultEntry, VaultEntryPatch, VaultKind, normalise_site};
use crate::{Result, db, fsutil, reset};

/// The local value holding the setting.
const KEY: &str = "net.proxy";
/// Beside the database while a proxy other than the system's is set: an
/// empty file, so the update check of a launch reads the database (and the
/// key store) before the app opens it only when there is something to read.
const MARKER: &str = "proxy-set";

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProxyMode {
    #[default]
    System,
    None,
    Manual,
}

impl ProxyMode {
    pub const ALL: [ProxyMode; 3] = [ProxyMode::System, ProxyMode::None, ProxyMode::Manual];
}

/// What the person set. The manual fields are kept when another mode is
/// chosen.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct ProxySettings {
    pub mode: ProxyMode,
    /// `host:port`, as [`Proxy::label`] writes it.
    pub address: Option<String>,
    pub bypass: Vec<String>,
    pub username: Option<String>,
    /// The vault entry holding the password, by its uuid.
    pub entry: Option<String>,
    /// That entry is this proxy's and holds a password: known at launch,
    /// before the vault can be asked.
    pub password_kept: bool,
}

impl ProxySettings {
    pub fn load(store: &Store) -> Result<ProxySettings> {
        Ok(Self::read(store.local_value(KEY)?.as_deref()))
    }

    fn read(stored: Option<&str>) -> ProxySettings {
        stored
            .and_then(|text| serde_json::from_str(text).ok())
            .unwrap_or_default()
    }

    /// Changes the stored setting in one transaction and returns it.
    pub fn change(store: &mut Store, f: impl FnOnce(&mut ProxySettings)) -> Result<ProxySettings> {
        let (now, dir) = store.atomically(|store| {
            let mut now = Self::load(store)?;
            f(&mut now);
            now.password_kept = now.keeps_password(store)?;
            let text = (now != ProxySettings::default())
                .then(|| serde_json::to_string(&now))
                .transpose()
                .map_err(|e| crate::Error::Invalid(e.to_string()))?;
            store.set_local_value(KEY, text.as_deref())?;
            Ok((now, store.data_dir().to_path_buf()))
        })?;
        mark(&dir, now.mode != ProxyMode::System);
        Ok(now)
    }

    fn keeps_password(&self, store: &Store) -> Result<bool> {
        let entry = self.entry(store)?;
        Ok(entry.is_some_and(|e| e.has(&SecretField::Password)))
    }

    /// The stored setting, brought in line with the vault: its entry may
    /// have been filled, changed or deleted there. What cannot be stored
    /// is still returned, and tried again the next time.
    pub fn current(store: &mut Store) -> Result<ProxySettings> {
        let mut now = Self::load(store)?;
        let kept = now.keeps_password(store)?;
        if now.password_kept == kept {
            return Ok(now);
        }
        now.password_kept = kept;
        Ok(Self::change(store, |_| {}).unwrap_or(now))
    }

    /// The manual proxy, if its address is one.
    pub fn proxy(&self) -> Option<Proxy> {
        Proxy::parse_typed(self.address.as_deref()?)
    }

    /// The site a password's entry carries for this proxy.
    fn site(&self) -> Option<String> {
        normalise_site(&format!("http://{}", self.proxy()?.label())).ok()
    }

    /// The vault entry holding this proxy's password. An entry deleted, of
    /// another kind or for another host is no longer the proxy's.
    pub fn entry(&self, store: &Store) -> Result<Option<VaultEntry>> {
        let (Some(uuid), Some(site)) = (&self.entry, self.site()) else {
            return Ok(None);
        };
        Ok(store.vault_entries(None)?.into_iter().find(|e| {
            &e.stamp.uuid == uuid && e.kind == VaultKind::Login && e.sites.contains(&site)
        }))
    }

    /// The entry for this proxy's password, made if there is none: a Login
    /// for all projects, without Claude Code's access. The vault must
    /// exist; the password is the person's to type there.
    pub fn make_entry(store: &mut Store, title: &str) -> Result<Option<VaultEntryId>> {
        store.atomically(|store| {
            let settings = Self::load(store)?;
            if let Some(entry) = settings.entry(store)? {
                return Ok(Some(entry.id));
            }
            let Some(site) = settings.site() else {
                return Ok(None);
            };
            let id = store.create_vault_entry(
                title,
                VaultKind::Login,
                ContactLevel::All,
                Author::Human,
            )?;
            store.update_vault_entry(
                id,
                VaultEntryPatch {
                    username: Some(settings.username.clone()),
                    sites: Some(vec![site]),
                    ..VaultEntryPatch::default()
                },
                Author::Human,
            )?;
            let uuid = store.vault_entry(id)?.stamp.uuid;
            Self::change(store, |s| s.entry = Some(uuid))?;
            Ok(Some(id))
        })
    }
}

/// Puts the marker in place, or takes it away.
fn mark(dir: &Path, set: bool) {
    let path = dir.join(MARKER);
    let _ = if set {
        fsutil::write_private_atomic(&path, b"")
    } else {
        std::fs::remove_file(&path)
    };
}

/// Brings the marker in line with the open database (a snapshot restored,
/// data erased).
pub fn refresh_marker(store: &Store, settings: &ProxySettings) {
    let set = settings.mode != ProxyMode::System;
    if store.data_dir().join(MARKER).exists() != set {
        mark(store.data_dir(), set);
    }
}

/// The setting, read before the app opens the database: on a connection of
/// its own, closed at once, creating and migrating nothing. `None` when
/// there is none, or when it cannot be read (the app says why later).
pub fn read_at_launch(config: &StoreConfig) -> Option<ProxySettings> {
    let dir = &config.data_dir;
    // A requested reset needs the database to itself.
    if !dir.join(MARKER).exists() || dir.join(reset::REQUEST_FILE).exists() {
        return None;
    }
    let path = dir.join(db::DB_FILE);
    if !path.exists() {
        return None;
    }
    let (key, _) = db::marked_key(dir, &config.keys)?;
    let conn = db::connect(&path, &key, db::Mode::Live { create: false }).ok()?;
    let stored: String = conn
        .query_row(
            "SELECT value FROM meta WHERE key = ?1",
            [format!("local.{KEY}")],
            |r| r.get(0),
        )
        .ok()?;
    Some(ProxySettings::read(Some(&stored)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::test_support;
    use crate::vault::{MasterPassword, SecretValue, UnlockedVault};

    fn set(store: &mut Store) -> ProxySettings {
        ProxySettings::change(store, |s| {
            s.mode = ProxyMode::Manual;
            s.address = Some("proxy.example.com:8080".into());
            s.username = Some("alexandre".into());
        })
        .unwrap()
    }

    #[test]
    fn the_setting_is_kept_and_read_before_the_app_opens() {
        let mut t = test_support::open();
        assert_eq!(
            ProxySettings::load(&t.store).unwrap(),
            ProxySettings::default()
        );
        assert_eq!(read_at_launch(&t.config()), None);
        let saved = set(&mut t.store);
        assert_eq!(ProxySettings::load(&t.store).unwrap(), saved);
        assert_eq!(read_at_launch(&t.config()), Some(saved));
        // Nothing of it outside the database.
        let marker = std::fs::read(t.dir.path().join(MARKER)).unwrap();
        assert!(marker.is_empty());
        std::fs::write(t.dir.path().join(reset::REQUEST_FILE), "{}").unwrap();
        assert_eq!(read_at_launch(&t.config()), None, "a reset comes first");
        std::fs::remove_file(t.dir.path().join(reset::REQUEST_FILE)).unwrap();
        ProxySettings::change(&mut t.store, |s| s.mode = ProxyMode::System).unwrap();
        assert!(!t.dir.path().join(MARKER).exists());
        assert!(ProxySettings::load(&t.store).unwrap().address.is_some());
    }

    #[test]
    fn the_password_s_entry_is_the_proxy_s_until_it_changes() {
        let mut t = test_support::open();
        let store = &mut t.store;
        set(store);
        assert!(
            ProxySettings::make_entry(store, "Proxy").is_err(),
            "no vault"
        );
        let password = MasterPassword::new("a long enough master password".into());
        let vault = UnlockedVault::create(store, &password).unwrap();
        let id = ProxySettings::make_entry(store, "Proxy").unwrap().unwrap();
        let again = ProxySettings::make_entry(store, "Proxy").unwrap();
        assert_eq!(again, Some(id), "one entry, not one per click");

        let settings = ProxySettings::load(store).unwrap();
        let entry = settings.entry(store).unwrap().unwrap();
        assert_eq!(entry.sites, ["http://proxy.example.com:8080"]);
        assert_eq!(entry.username.as_deref(), Some("alexandre"));
        assert_eq!(entry.level, ContactLevel::All);
        assert!(!entry.shared_with_claude_code());
        let secret = SecretValue::new("s3cret".into());
        vault
            .set_secret(
                store,
                id,
                &SecretField::Password,
                Some(&secret),
                Author::Human,
            )
            .unwrap();
        assert!(!store.local_value(KEY).unwrap().unwrap().contains("s3cret"));
        // Whether there is a password to wait for follows the vault and the
        // address.
        assert!(!settings.password_kept);
        assert!(ProxySettings::current(store).unwrap().password_kept);
        let at = |store: &mut Store, address: &str| {
            let address = Some(address.to_owned());
            ProxySettings::change(store, |s| s.address = address).unwrap()
        };
        assert!(!at(store, "other.example.com:8080").password_kept);
        assert!(at(store, "proxy.example.com:8080").password_kept);
        let settings = ProxySettings::load(store).unwrap();

        // Another proxy, another host in the entry, another kind, deleted.
        let elsewhere = ProxySettings {
            address: Some("other.example.com:8080".into()),
            ..settings.clone()
        };
        assert!(elsewhere.entry(store).unwrap().is_none());
        let patch = |store: &mut Store, patch| {
            store.update_vault_entry(id, patch, Author::Human).unwrap();
        };
        let sites = |s: &str| VaultEntryPatch {
            sites: Some(vec![s.into()]),
            ..VaultEntryPatch::default()
        };
        patch(store, sites("https://example.org"));
        assert!(settings.entry(store).unwrap().is_none());
        patch(store, sites("http://proxy.example.com:8080"));
        assert!(settings.entry(store).unwrap().is_some());
        patch(
            store,
            VaultEntryPatch {
                kind: Some(VaultKind::ApiToken),
                ..VaultEntryPatch::default()
            },
        );
        assert!(settings.entry(store).unwrap().is_none());
        let new = ProxySettings::make_entry(store, "Proxy").unwrap().unwrap();
        assert_ne!(new, id, "a new entry then");
    }
}
