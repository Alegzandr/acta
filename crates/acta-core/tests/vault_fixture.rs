//! A backup with a vault, written by the first build that has one, still
//! opens (ADR 0018, 9; ADR 0006: an older format is always importable by
//! a newer Acta). `data/alexandre-vault-v7.acta-backup` was made by Acta
//! 0.7.0 with the vault core (payload version 7), passphrase "correct
//! horse battery", at the production work factors (scrypt 2^18 for the
//! backup, 2^19 for the vault's key record). It holds a project
//! "Alexandre's garden" with an epic "Hedge", and a vault (master password
//! "violet anchor pebble trumpet") of five entries: GitHub (all projects;
//! password, one-time code, a public and a secret custom field, Claude
//! Code access on with sign-in, three activity lines), npm token (the
//! project), Shed lock (the epic; a secret note), Old router (in the
//! trash), and Bank, imported from another vault's backup (master
//! password "another vault master password") and not re-sealed yet, so
//! the file also carries that foreign key. It is never rewritten.

use acta_core::keys::MemoryKeyStore;
use acta_core::model::{Author, ContactLevel, PageReq, Record, VaultEntryId};
use acta_core::store::{ExportFile, Passphrase, VaultImport};
use acta_core::vault::{
    MasterPassword, SecretField, UnlockedVault, VaultAccess, VaultAction, VaultEntry, VaultKind,
};
use acta_core::{Error, Store, StoreConfig};
use base64::Engine as _;
use std::path::PathBuf;

const PASSPHRASE: &str = "correct horse battery";
const MASTER: &str = "violet anchor pebble trumpet";
const OTHER_MASTER: &str = "another vault master password";
const SECRETS: [&str; 7] = [
    "hunter2-Alexandre",
    "GEZDGNBVGY3TQOJQ",
    "aaaa-bbbb-cccc",
    "npm_Alexandre_token",
    "Code 4071",
    "admin-Alexandre",
    "bank-Alexandre",
];

fn fixture() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/data/alexandre-vault-v7.acta-backup")
}

fn read() -> ExportFile {
    ExportFile::read_backup(&fixture(), &Passphrase::new(PASSPHRASE.into())).unwrap()
}

fn mp(text: &str) -> MasterPassword {
    MasterPassword::new(text.into())
}

fn fresh(tmp: &tempfile::TempDir, name: &str) -> (Store, MemoryKeyStore) {
    let keys = MemoryKeyStore::new();
    let config = StoreConfig {
        data_dir: tmp.path().join(name),
        keys: keys.stores(),
    };
    (Store::open(&config).unwrap(), keys)
}

fn by_title(store: &Store, title: &str) -> VaultEntry {
    store
        .vault_entries(None)
        .unwrap()
        .into_iter()
        .find(|e| e.title == title)
        .unwrap()
}

fn secret(vault: &UnlockedVault, store: &Store, id: VaultEntryId, field: &SecretField) -> String {
    vault
        .secret(store, id, field)
        .unwrap()
        .unwrap()
        .expose()
        .to_owned()
}

#[test]
fn the_payload_carries_the_vault_sealed() {
    let file = read();
    assert_eq!(file.version, 7);
    assert_eq!(file.projects[0].title, "Alexandre's garden");
    let vault = file.vault.as_ref().unwrap();
    assert_eq!(vault.entries.len(), 5);
    let mut kinds: Vec<&str> = vault.keys.iter().map(|k| k.kind.as_str()).collect();
    kinds.sort_unstable();
    assert_eq!(kinds, ["foreign", "password"]);
    // The key records are age scrypt files at the production factor.
    for k in &vault.keys {
        let wrap = base64::engine::general_purpose::STANDARD
            .decode(&k.wrap)
            .unwrap();
        let header = String::from_utf8_lossy(&wrap[..60]).into_owned();
        assert!(
            header.starts_with("age-encryption.org/v1\n-> scrypt "),
            "{header}"
        );
        assert!(header.lines().nth(1).unwrap().ends_with(" 19"), "{header}");
    }
    // Titles, usernames and sites are readable; no secret is.
    let json = file.to_json().unwrap();
    assert!(json.contains("GitHub") && json.contains("alexandre"));
    for s in SECRETS {
        assert!(!json.contains(s), "{s}");
    }
}

#[test]
fn into_an_acta_with_no_vault_it_is_adopted_and_opens() {
    let file = read();
    let tmp = tempfile::tempdir().unwrap();
    let (mut store, _keys) = fresh(&tmp, "data");
    let report = store.import(&file, false).unwrap();
    assert_eq!(report.vault, VaultImport::Adopted);
    assert_eq!(report.vault_entries.created, 5);
    assert!(matches!(
        UnlockedVault::unlock(&store, &mp("violet anchor pebble trumpeT")),
        Err(Error::WrongMasterPassword)
    ));
    let vault = UnlockedVault::unlock(&store, &mp(MASTER)).unwrap();

    let gh = by_title(&store, "GitHub");
    assert_eq!(gh.level, ContactLevel::All);
    assert_eq!(gh.kind, VaultKind::Login);
    assert_eq!(gh.username.as_deref(), Some("alexandre"));
    assert_eq!(gh.sites, ["https://github.com", "https://*.github.com"]);
    assert_eq!(
        gh.access,
        VaultAccess {
            on: true,
            sign_in: true,
            ..Default::default()
        }
    );
    assert_eq!(
        secret(&vault, &store, gh.id, &SecretField::Password),
        "hunter2-Alexandre"
    );
    assert_eq!(
        vault
            .totp(&store, gh.id, 59)
            .unwrap()
            .unwrap()
            .code
            .expose(),
        "287082"
    );
    let account = gh.fields.iter().find(|f| f.name == "Account").unwrap();
    assert_eq!(account.value.as_deref(), Some("12345"));
    let codes = gh
        .fields
        .iter()
        .find(|f| f.name == "Recovery codes")
        .unwrap();
    assert!(codes.secret && codes.value.is_none());
    assert_eq!(
        secret(
            &vault,
            &store,
            gh.id,
            &SecretField::Custom(codes.uuid.clone())
        ),
        "aaaa-bbbb-cccc"
    );
    let lines = store.vault_activity(gh.id, PageReq::first(10)).unwrap();
    assert_eq!(lines.total, 3);
    assert_eq!(lines.items[0].action, VaultAction::SignIn);

    let npm = by_title(&store, "npm token");
    assert!(matches!(npm.level, ContactLevel::Project(_)));
    assert_eq!(
        secret(&vault, &store, npm.id, &SecretField::Password),
        "npm_Alexandre_token"
    );
    let shed = by_title(&store, "Shed lock");
    assert!(matches!(shed.level, ContactLevel::Epic(..)));
    assert_eq!(
        secret(&vault, &store, shed.id, &SecretField::Note),
        "Code 4071\nLeft door"
    );

    // The trashed entry came back trashed, and opens once restored.
    let all: Vec<i64> = (1..=5).collect();
    let old = all
        .iter()
        .map(|i| store.vault_entry_any(VaultEntryId(*i)).unwrap())
        .find(|e| e.title == "Old router")
        .unwrap();
    assert!(old.stamp.deleted_at.is_some());
    store
        .restore(Record::VaultEntry(old.id), Author::Human)
        .unwrap();
    assert_eq!(
        secret(&vault, &store, old.id, &SecretField::Password),
        "admin-Alexandre"
    );

    // Bank still waits for its own backup's master password.
    let bank = by_title(&store, "Bank");
    assert!(bank.from_backup());
    let waiting = store.vault_foreign_keys().unwrap();
    assert_eq!(waiting.len(), 1);
    assert_eq!(waiting[0].entries, 1);
    assert_eq!(
        vault
            .reseal_foreign(&mut store, &waiting[0].key_id, &mp(OTHER_MASTER))
            .unwrap(),
        (1, vec![])
    );
    assert_eq!(
        secret(&vault, &store, bank.id, &SecretField::Password),
        "bank-Alexandre"
    );
}

#[test]
fn into_an_acta_with_another_vault_everything_waits_then_reseals() {
    let file = read();
    let tmp = tempfile::tempdir().unwrap();
    let (mut store, _keys) = fresh(&tmp, "data");
    let mine = UnlockedVault::create(&mut store, &mp("Alexandre's own master password")).unwrap();
    let report = store.import(&file, false).unwrap();
    assert_eq!(report.vault, VaultImport::Other { waiting: 5 });
    let waiting = store.vault_foreign_keys().unwrap();
    assert_eq!(waiting.len(), 2);
    let fixture_vault = file.vault.as_ref().unwrap().uuid.clone();
    for key in &waiting {
        let password = if key.key_id == fixture_vault {
            MASTER
        } else {
            OTHER_MASTER
        };
        let (n, damaged) = mine
            .reseal_foreign(&mut store, &key.key_id, &mp(password))
            .unwrap();
        assert_eq!(n as i64, key.entries);
        assert!(damaged.is_empty());
    }
    assert!(store.vault_foreign_keys().unwrap().is_empty());
    let gh = by_title(&store, "GitHub");
    assert_eq!(
        secret(&mine, &store, gh.id, &SecretField::Password),
        "hunter2-Alexandre"
    );
    let bank = by_title(&store, "Bank");
    assert_eq!(
        secret(&mine, &store, bank.id, &SecretField::Password),
        "bank-Alexandre"
    );
}
