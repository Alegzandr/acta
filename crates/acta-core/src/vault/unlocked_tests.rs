//! The vault end to end on a real (temporary) store: creation, unlock,
//! sealed fields and their failures, public fields, access and activity,
//! the trash, and the vault in backups (ADR 0018, 9).

use super::*;
use crate::model::{ContactLevel, PageReq, Record};
use crate::store::test_support::{self, TestStore};
use crate::store::{ExportFile, VaultImport};
use crate::vault::{
    BackupKey, NewVaultActivity, VaultAccess, VaultAction, VaultAsk, VaultEntryPatch, VaultKind,
    VaultOutcome, VaultUse,
};

const H: Author = Author::Human;
const MASTER: &str = "violet anchor pebble trumpet";

fn mp(text: &str) -> MasterPassword {
    MasterPassword::new(text.to_owned())
}

fn sv(text: &str) -> SecretValue {
    SecretValue::new(text.to_owned())
}

/// A store with a vault and a GitHub login of Alexandre's.
fn with_vault() -> (TestStore, UnlockedVault, VaultEntryId) {
    let mut ts = test_support::open();
    let vault = UnlockedVault::create(&mut ts.store, &mp(MASTER)).unwrap();
    let s = &mut ts.store;
    let id = s
        .create_vault_entry("GitHub", VaultKind::Login, ContactLevel::All, H)
        .unwrap();
    s.update_vault_entry(
        id,
        VaultEntryPatch {
            username: Some(Some("alexandre".into())),
            sites: Some(vec!["github.com".into()]),
            ..Default::default()
        },
        H,
    )
    .unwrap();
    vault
        .set_secret(
            s,
            id,
            &SecretField::Password,
            Some(&sv("hunter2-Alexandre")),
            H,
        )
        .unwrap();
    (ts, vault, id)
}

fn sealed_bytes(ts: &TestStore, id: VaultEntryId, field: &str) -> Vec<u8> {
    ts.store
        .conn
        .query_row(
            "SELECT sealed FROM vault_secrets WHERE entry_id = ?1 AND field = ?2",
            params![id.0, field],
            |r| r.get(0),
        )
        .unwrap()
}

fn contains(hay: &[u8], needle: &[u8]) -> bool {
    hay.windows(needle.len()).any(|w| w == needle)
}

#[test]
fn create_unlock_and_read_a_password() {
    let (ts, vault, id) = with_vault();
    let got = vault
        .secret(&ts.store, id, &SecretField::Password)
        .unwrap()
        .unwrap();
    assert_eq!(got.expose(), "hunter2-Alexandre");
    assert!(
        vault
            .secret(&ts.store, id, &SecretField::Note)
            .unwrap()
            .is_none()
    );
    let uuid = vault.vault_uuid().to_owned();
    vault.lock();

    let again = UnlockedVault::unlock(&ts.store, &mp(MASTER)).unwrap();
    assert_eq!(again.vault_uuid(), uuid);
    assert_eq!(
        again
            .secret(&ts.store, id, &SecretField::Password)
            .unwrap()
            .unwrap()
            .expose(),
        "hunter2-Alexandre"
    );
    let info = ts.store.vault_info().unwrap().unwrap();
    assert_eq!(info.uuid, uuid);
    assert_eq!(info.entries, 1);
    assert_eq!(info.password_changed_at, Some(info.created_at));
    assert_eq!((info.recovery_made_at, info.hello), (None, false));
    // The stored bytes hold no plaintext.
    assert!(!contains(&sealed_bytes(&ts, id, "password"), b"hunter2"));
}

#[test]
fn an_entry_names_what_it_holds_for_claude_code() {
    use crate::vault::Named;
    let (mut ts, vault, id) = with_vault();
    let store = &mut ts.store;
    let uuid = store.add_vault_field(id, "Region", "eu-west", H).unwrap();
    store.add_vault_field(id, "Empty", "", H).unwrap();
    let e = store.vault_entry(id).unwrap();
    let names: Vec<String> = e.names().into_iter().map(|(n, _)| n).collect();
    assert_eq!(names, ["password", "username", "region"]);
    let password = e.named("password").unwrap();
    assert_eq!(password, Named::Secret(SecretField::Password));
    assert_eq!(e.named("PASSWORD"), Some(password.clone()));
    assert_eq!(e.named("totp"), None);
    // A sealed name never gives its value here.
    assert_eq!(e.public_value(&password), None);
    assert_eq!(e.public_value(&Named::Username), Some("alexandre"));
    let region = e.named("region").unwrap();
    assert_eq!(region, Named::Public(uuid));
    assert_eq!(e.public_value(&region), Some("eu-west"));

    let token = store
        .create_vault_entry("Deploy", VaultKind::ApiToken, ContactLevel::All, H)
        .unwrap();
    vault
        .set_secret(store, token, &SecretField::Password, Some(&sv("tok-1")), H)
        .unwrap();
    let e = store.vault_entry(token).unwrap();
    assert_eq!(
        e.named("secret"),
        Some(Named::Secret(SecretField::Password))
    );
}

#[test]
fn a_kind_keeps_only_the_uses_it_offers() {
    let all = VaultAccess {
        on: true,
        sign_in: true,
        http: true,
        run: true,
        ..Default::default()
    };
    for kind in VaultKind::ALL {
        let a = all.for_kind(kind);
        assert_eq!(a.on, !kind.uses().is_empty(), "{kind:?}");
        for what in [VaultUse::SignIn, VaultUse::Http, VaultUse::Run] {
            assert_eq!(a.allows(what), kind.uses().contains(&what), "{kind:?}");
        }
    }
    assert!(!all.for_kind(VaultKind::SecretNote).on);
}

#[test]
fn master_password_rules_and_states() {
    let mut ts = test_support::open();
    assert!(matches!(
        UnlockedVault::unlock(&ts.store, &mp(MASTER)),
        Err(Error::NoVault)
    ));
    assert!(matches!(
        ts.store
            .create_vault_entry("GitHub", VaultKind::Login, ContactLevel::All, H),
        Err(Error::NoVault)
    ));
    assert!(ts.store.vault_info().unwrap().is_none());
    assert!(matches!(
        UnlockedVault::create(&mut ts.store, &mp("eleven char")),
        Err(Error::MasterPasswordTooShort { min: 12 })
    ));
    UnlockedVault::create(&mut ts.store, &mp(MASTER)).unwrap();
    assert!(matches!(
        UnlockedVault::create(&mut ts.store, &mp(MASTER)),
        Err(Error::VaultExists)
    ));
    let err = UnlockedVault::unlock(&ts.store, &mp("violet anchor pebble trumpeT")).unwrap_err();
    assert!(matches!(err, Error::WrongMasterPassword));
    assert_eq!(err.to_string(), "wrong master password");
}

#[test]
fn a_damaged_key_record_is_not_a_wrong_password() {
    let (ts, _vault, _) = with_vault();
    ts.store
        .conn
        .execute("UPDATE vault_keys SET wrap = X'00010203'", [])
        .unwrap();
    assert!(matches!(
        UnlockedVault::unlock(&ts.store, &mp(MASTER)),
        Err(Error::VaultKeyDamaged)
    ));
    ts.store.conn.execute("DELETE FROM vault_keys", []).unwrap();
    assert!(matches!(
        UnlockedVault::unlock(&ts.store, &mp(MASTER)),
        Err(Error::NoMasterPassword)
    ));
}

#[test]
fn tampered_ciphertext_is_refused() {
    let (ts, vault, id) = with_vault();
    let mut bytes = sealed_bytes(&ts, id, "password");
    let at = bytes.len() / 2;
    bytes[at] ^= 0x40;
    ts.store
        .conn
        .execute(
            "UPDATE vault_secrets SET sealed = ?2 WHERE entry_id = ?1",
            params![id.0, bytes],
        )
        .unwrap();
    let err = vault
        .secret(&ts.store, id, &SecretField::Password)
        .unwrap_err();
    assert!(
        matches!(err, Error::SecretDamaged(ref e) if e == "V-1"),
        "{err:?}"
    );
    // The message names the entry and nothing of the value.
    assert!(err.to_string().starts_with("some values of V-1"));
}

#[test]
fn a_field_moved_to_another_entry_or_field_fails() {
    let (mut ts, vault, id) = with_vault();
    let other = ts
        .store
        .create_vault_entry("GitLab", VaultKind::Login, ContactLevel::All, H)
        .unwrap();
    let bytes = sealed_bytes(&ts, id, "password");
    let key: String = ts
        .store
        .conn
        .query_row("SELECT key_id FROM vault_secrets", [], |r| r.get(0))
        .unwrap();
    // Copied as GitLab's password, and as GitHub's note.
    for (entry, field) in [(other, "password"), (id, "note")] {
        ts.store
            .conn
            .execute(
                "INSERT INTO vault_secrets (entry_id, field, key_id, sealed) VALUES (?1, ?2, ?3, ?4)",
                params![entry.0, field, key, bytes],
            )
            .unwrap();
    }
    assert!(matches!(
        vault.secret(&ts.store, other, &SecretField::Password),
        Err(Error::SecretDamaged(_))
    ));
    assert!(matches!(
        vault.secret(&ts.store, id, &SecretField::Note),
        Err(Error::SecretDamaged(_))
    ));
    // The original still opens.
    assert!(vault.secret(&ts.store, id, &SecretField::Password).is_ok());
}

#[test]
fn no_sealed_value_in_debug_output() {
    let (mut ts, vault, id) = with_vault();
    vault
        .set_secret(
            &mut ts.store,
            id,
            &SecretField::Note,
            Some(&sv("recovery: Alexandre-77")),
            H,
        )
        .unwrap();
    let field = vault
        .add_secret_field(&mut ts.store, id, "PIN", &sv("4242-Alexandre"), H)
        .unwrap();
    let entry = ts.store.vault_entry(id).unwrap();
    let value = vault.secret(&ts.store, id, &SecretField::Password).unwrap();
    let custom = vault
        .secret(&ts.store, id, &SecretField::Custom(field))
        .unwrap();
    let shown = format!(
        "{vault:?} {entry:?} {entry:#?} {value:?} {custom:?} {:?}",
        ts.store.export(None).unwrap().vault
    );
    for secret in ["hunter2", "Alexandre-77", "4242-"] {
        assert!(!shown.contains(secret), "{secret} in {shown}");
    }
    assert!(shown.contains("UnlockedVault(..)"));
    assert!(shown.contains("SecretValue(..)"));
}

#[test]
fn every_secret_field_round_trips_and_clears() {
    let (mut ts, vault, id) = with_vault();
    let s = &mut ts.store;
    vault
        .set_secret(s, id, &SecretField::Note, Some(&sv("line 1\nline 2")), H)
        .unwrap();
    vault
        .set_secret(
            s,
            id,
            &SecretField::Totp,
            Some(&sv("gezd gnbv gy3t qojq gezd gnbv gy3t qojq")),
            H,
        )
        .unwrap();
    // Stored as a canonical link.
    let uri = vault.secret(s, id, &SecretField::Totp).unwrap().unwrap();
    assert!(uri.expose().starts_with("otpauth://totp/?secret=GEZDGNBV"));
    let code = vault.totp(s, id, 59).unwrap().unwrap();
    assert_eq!(code.code.expose(), "287082");
    assert!(matches!(
        vault.set_secret(s, id, &SecretField::Totp, Some(&sv("not a code")), H),
        Err(Error::Invalid(_))
    ));
    let e = s.vault_entry(id).unwrap();
    assert!(
        e.has(&SecretField::Password) && e.has(&SecretField::Note) && e.has(&SecretField::Totp)
    );
    assert!(!e.from_backup());
    // Clearing, by None or by an empty value.
    vault
        .set_secret(s, id, &SecretField::Note, None, H)
        .unwrap();
    vault
        .set_secret(s, id, &SecretField::Totp, Some(&sv("")), H)
        .unwrap();
    let e = s.vault_entry(id).unwrap();
    assert_eq!(e.secrets.len(), 1);
    assert!(vault.totp(s, id, 59).unwrap().is_none());
    // A trashed entry's secrets are not read.
    s.delete(Record::VaultEntry(id), H).unwrap();
    assert!(matches!(
        vault.secret(s, id, &SecretField::Password),
        Err(Error::NotFound(_))
    ));
}

#[test]
fn a_secret_field_never_takes_a_built_in_name() {
    let (mut ts, vault, id) = with_vault();
    for name in ["password", "PASSWORD", " Host ", "totp", "note"] {
        assert!(
            matches!(
                vault.add_secret_field(&mut ts.store, id, name, &sv("Alexandre-1"), H),
                Err(Error::Invalid(_))
            ),
            "{name}"
        );
    }
    assert!(
        ts.store
            .vault_entry(id)
            .unwrap()
            .custom_fields()
            .next()
            .is_none()
    );
    vault
        .add_secret_field(&mut ts.store, id, "API_PASSWORD", &sv("Alexandre-2"), H)
        .unwrap();
}

#[test]
fn custom_fields_public_and_secret() {
    let (mut ts, vault, id) = with_vault();
    let s = &mut ts.store;
    let account = s.add_vault_field(id, "Account", "12345", H).unwrap();
    let pin = vault
        .add_secret_field(s, id, "PIN", &sv("4242"), H)
        .unwrap();
    // A public field takes no sealed value, and a secret one no public
    // value.
    assert!(matches!(
        vault.set_secret(
            s,
            id,
            &SecretField::Custom(account.clone()),
            Some(&sv("x")),
            H
        ),
        Err(Error::Invalid(_))
    ));
    assert!(matches!(
        s.update_vault_field(id, &pin, None, Some("4243"), H),
        Err(Error::Invalid(_))
    ));
    // Renaming a secret field keeps its value: the seal names its uuid.
    s.update_vault_field(id, &pin, Some("Card PIN"), None, H)
        .unwrap();
    let custom = SecretField::Custom(pin.clone());
    assert_eq!(
        vault.secret(s, id, &custom).unwrap().unwrap().expose(),
        "4242"
    );
    let e = s.vault_entry(id).unwrap();
    assert_eq!(e.fields.len(), 2);
    assert_eq!(e.fields[0].value.as_deref(), Some("12345"));
    assert_eq!(e.fields[1].name, "Card PIN");
    assert_eq!(e.fields[1].value, None);
    assert!(e.fields[1].secret);

    // Make readable, then secret again.
    vault.make_readable(s, id, &pin, H).unwrap();
    let e = s.vault_entry(id).unwrap();
    assert_eq!(e.fields[1].value.as_deref(), Some("4242"));
    assert!(!e.has(&custom));
    vault.make_secret(s, id, &pin, H).unwrap();
    let e = s.vault_entry(id).unwrap();
    assert_eq!(e.fields[1].value, None);
    assert_eq!(
        vault.secret(s, id, &custom).unwrap().unwrap().expose(),
        "4242"
    );

    // Deleting a secret field destroys its sealed value, unlocked or not.
    s.delete_vault_field(id, &pin, H).unwrap();
    let n: i64 = s
        .conn
        .query_row(
            "SELECT count(*) FROM vault_secrets WHERE field = ?1",
            [custom.stored()],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(n, 0);
    // At most 20 fields.
    for i in 1..20 {
        s.add_vault_field(id, &format!("F{i}"), "", H).unwrap();
    }
    assert!(s.add_vault_field(id, "F21", "", H).is_err());
}

#[test]
fn changing_the_master_password_rewraps_only() {
    let (mut ts, vault, id) = with_vault();
    let before = sealed_bytes(&ts, id, "password");
    drop(vault);
    assert!(matches!(
        UnlockedVault::change_master_password(
            &mut ts.store,
            &mp("wrong wrong wrong"),
            &mp("a new master password")
        ),
        Err(Error::WrongMasterPassword)
    ));
    assert!(matches!(
        UnlockedVault::change_master_password(&mut ts.store, &mp(MASTER), &mp("too short")),
        Err(Error::MasterPasswordTooShort { .. })
    ));
    let vault = UnlockedVault::change_master_password(
        &mut ts.store,
        &mp(MASTER),
        &mp("a new master password"),
    )
    .unwrap();
    assert_eq!(
        vault
            .secret(&ts.store, id, &SecretField::Password)
            .unwrap()
            .unwrap()
            .expose(),
        "hunter2-Alexandre"
    );
    assert_eq!(sealed_bytes(&ts, id, "password"), before);
    assert!(matches!(
        UnlockedVault::unlock(&ts.store, &mp(MASTER)),
        Err(Error::WrongMasterPassword)
    ));
    UnlockedVault::unlock(&ts.store, &mp("a new master password")).unwrap();
    let keys: i64 = ts
        .store
        .conn
        .query_row("SELECT count(*) FROM vault_keys", [], |r| r.get(0))
        .unwrap();
    assert_eq!(keys, 1);
}

#[test]
fn public_fields_levels_and_listing() {
    let (mut ts, _vault, id) = with_vault();
    let s = &mut ts.store;
    let acta = s.create_project("Acta", "", H).unwrap();
    let garden = s.create_project("Alexandre's garden", "", H).unwrap();
    let terminal = s.create_epic(acta, "Terminal", "", H).unwrap();
    let npm = s
        .create_vault_entry(
            "npm token",
            VaultKind::ApiToken,
            ContactLevel::Epic(acta, terminal),
            H,
        )
        .unwrap();
    let shed = s
        .create_vault_entry(
            "Shed lock",
            VaultKind::SecretNote,
            ContactLevel::Project(garden),
            H,
        )
        .unwrap();
    assert!(
        s.create_vault_entry(" ", VaultKind::Login, ContactLevel::All, H)
            .is_err()
    );
    let other_epic = s.create_epic(garden, "Hedge", "", H).unwrap();
    assert!(
        s.create_vault_entry(
            "x",
            VaultKind::Login,
            ContactLevel::Epic(acta, other_epic),
            H
        )
        .is_err()
    );

    let e = s.vault_entry(id).unwrap();
    assert_eq!(e.username.as_deref(), Some("alexandre"));
    assert_eq!(e.sites, vec!["https://github.com".to_owned()]);
    assert_eq!(e.access, VaultAccess::default());
    s.update_vault_entry(
        id,
        VaultEntryPatch {
            title: Some("GitHub (work)".into()),
            kind: Some(VaultKind::ApiToken),
            username: Some(None),
            sites: Some(vec![
                "https://GitHub.com/login".into(),
                "github.com".into(),
                "api.github.com".into(),
            ]),
        },
        H,
    )
    .unwrap();
    let e = s.vault_entry(id).unwrap();
    assert_eq!(e.title, "GitHub (work)");
    assert_eq!(e.kind, VaultKind::ApiToken);
    assert_eq!(e.username, None);
    assert_eq!(
        e.sites,
        vec!["https://github.com", "https://api.github.com"]
    );
    assert!(
        s.update_vault_entry(
            id,
            VaultEntryPatch {
                sites: Some(vec!["ftp://github.com".into()]),
                ..Default::default()
            },
            H
        )
        .is_err()
    );

    let titles = |list: Vec<crate::vault::VaultEntry>| -> Vec<String> {
        list.into_iter().map(|e| e.title).collect()
    };
    assert_eq!(
        titles(s.vault_entries(Some(acta)).unwrap()),
        vec!["npm token", "GitHub (work)"]
    );
    assert_eq!(
        titles(s.vault_entries(Some(garden)).unwrap()),
        vec!["Shed lock", "GitHub (work)"]
    );
    assert_eq!(s.vault_entries(None).unwrap().len(), 3);

    s.move_vault_entry(npm, ContactLevel::Project(garden), H)
        .unwrap();
    assert_eq!(
        s.vault_entry(npm).unwrap().level,
        ContactLevel::Project(garden)
    );
    s.record_vault_use(shed, H).unwrap();
    let e = s.vault_entry(shed).unwrap();
    assert!(e.last_used_at.is_some());
    assert_eq!(e.last_used_by, Some(H));
}

#[test]
fn access_policy_changes_are_recorded() {
    let (mut ts, _vault, id) = with_vault();
    let s = &mut ts.store;
    let mut access = VaultAccess {
        on: true,
        sign_in: true,
        ..Default::default()
    };
    s.set_vault_access(id, &access).unwrap();
    // No change, no line.
    s.set_vault_access(id, &access).unwrap();
    access.ask = VaultAsk::EachTime;
    access.http = true;
    access.http_hosts = Some(vec!["api.github.com".into()]);
    s.set_vault_access(id, &access).unwrap();
    assert_eq!(
        s.vault_entry(id).unwrap().access.http_hosts,
        Some(vec!["https://api.github.com".to_owned()])
    );
    access.http_hosts = Some(vec!["http://api.github.com".into()]);
    assert!(s.set_vault_access(id, &access).is_err());
    s.add_vault_activity(
        id,
        &NewVaultActivity {
            at: crate::time::now_ms() + 10,
            actor: Author::Claude,
            action: VaultAction::SignIn,
            outcome: Some(VaultOutcome::Denied),
            session: Some("0b5e7c2a".into()),
            page: None,
            instance: Some(1),
            target: Some("github.com".into()),
        },
    )
    .unwrap();
    let lines = s.vault_activity(id, PageReq::first(10)).unwrap();
    // On and a use; then ask, a use and hosts; then the request.
    assert_eq!(lines.total, 6);
    let actions: Vec<VaultAction> = lines.items.iter().map(|l| l.action).collect();
    assert_eq!(actions[0], VaultAction::SignIn);
    assert_eq!(lines.items[0].outcome, Some(VaultOutcome::Denied));
    assert!(actions.contains(&VaultAction::AccessOn));
    assert!(actions.contains(&VaultAction::UsesChanged));
    assert!(actions.contains(&VaultAction::AskChanged));
    assert!(actions.contains(&VaultAction::HostsChanged));
}

#[test]
fn the_trash_takes_entries_with_their_project_and_purges_their_secrets() {
    let (mut ts, vault, _) = with_vault();
    let s = &mut ts.store;
    let p = s.create_project("Acta", "", H).unwrap();
    let e = s.create_epic(p, "Terminal", "", H).unwrap();
    let a = s
        .create_vault_entry(
            "npm token",
            VaultKind::ApiToken,
            ContactLevel::Epic(p, e),
            H,
        )
        .unwrap();
    vault
        .set_secret(s, a, &SecretField::Password, Some(&sv("npm_Alexandre")), H)
        .unwrap();
    s.delete(Record::Project(p), H).unwrap();
    assert!(s.vault_entry(a).is_err());
    assert!(s.vault_entry_any(a).unwrap().stamp.deleted_at.is_some());
    // Restoring the entry alone waits for its epic.
    assert!(matches!(
        s.restore(Record::VaultEntry(a), H),
        Err(Error::ParentDeleted(_))
    ));
    s.restore(Record::Project(p), H).unwrap();
    assert_eq!(
        vault
            .secret(s, a, &SecretField::Password)
            .unwrap()
            .unwrap()
            .expose(),
        "npm_Alexandre"
    );
    // On its own: delete, restore, delete, purge.
    // Claude Code never trashes or restores one.
    assert!(s.delete(Record::VaultEntry(a), Author::Claude).is_err());
    s.delete(Record::VaultEntry(a), H).unwrap();
    assert!(s.restore(Record::VaultEntry(a), Author::Claude).is_err());
    s.restore(Record::VaultEntry(a), H).unwrap();
    let report = s.trash_purge(&[Record::VaultEntry(a)]).unwrap();
    assert_eq!(
        report.skipped,
        vec![(Record::VaultEntry(a), crate::store::Skipped::NotInTrash)]
    );
    s.delete(Record::VaultEntry(a), H).unwrap();
    // It shows in the Trash under its project, and emptying it purges it.
    let trash = s.trash(PageReq::first(PageReq::MAX_LIMIT)).unwrap();
    let row = trash
        .items
        .iter()
        .find(|i| i.record == Record::VaultEntry(a))
        .unwrap();
    assert_eq!((row.project, row.label.as_str()), (p, "npm token"));
    s.trash_purge_all().unwrap();
    assert!(s.vault_entry_any(a).is_err());
    let left: i64 = s
        .conn
        .query_row(
            "SELECT count(*) FROM vault_secrets WHERE entry_id = ?1",
            [a.0],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(left, 0);
    // A project purged from the trash takes its entries' secrets with it.
    let b = s
        .create_vault_entry(
            "Deploy key",
            VaultKind::ApiToken,
            ContactLevel::Project(p),
            H,
        )
        .unwrap();
    vault
        .set_secret(s, b, &SecretField::Password, Some(&sv("deploy")), H)
        .unwrap();
    s.delete(Record::Project(p), H).unwrap();
    let report = s.trash_purge(&[Record::Project(p)]).unwrap();
    assert!(report.counts.contains(&("vault_entry", 1)));
    let left: i64 = s
        .conn
        .query_row(
            "SELECT count(*) FROM vault_secrets WHERE entry_id = ?1",
            [b.0],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(left, 0);
}

// ---- backups (ADR 0018, 9) ----

/// The payload of `ts`, written while no vault is unlocked anywhere.
fn payload(ts: &TestStore) -> ExportFile {
    ts.store.export(None).unwrap()
}

#[test]
fn a_backup_carries_the_vault_sealed_and_never_hello() {
    let (ts, vault, id) = with_vault();
    ts.store
        .conn
        .execute(
            "INSERT INTO vault_keys (uuid, key_id, kind, wrap, created_at) VALUES ('h', ?1, 'hello', X'01', 0)",
            [vault.vault_uuid()],
        )
        .unwrap();
    drop(vault);
    let file = payload(&ts);
    let json = file.to_json().unwrap();
    assert!(!json.contains("hunter2"));
    assert!(json.contains("GitHub") && json.contains("alexandre"));
    let v = file.vault.as_ref().unwrap();
    assert_eq!(v.keys.len(), 1);
    assert_eq!(v.keys[0].kind, "password");
    assert_eq!(v.entries.len(), 1);
    assert_eq!(v.entries[0].secrets.len(), 1);
    assert_eq!(v.entries[0].secrets[0].key_id, v.uuid);
    // Sealed as stored.
    use base64::Engine as _;
    let sealed = base64::engine::general_purpose::STANDARD
        .decode(&v.entries[0].secrets[0].sealed)
        .unwrap();
    assert_eq!(sealed, sealed_bytes(&ts, id, "password"));
    // A database without a vault writes none.
    assert!(payload(&test_support::open()).vault.is_none());
    // And the payload reads back.
    assert_eq!(ExportFile::from_json(&json).unwrap(), file);
}

#[test]
fn importing_into_an_acta_with_no_vault_adopts_it() {
    let (ts, vault, id) = with_vault();
    drop(vault);
    let file = payload(&ts);
    let mut fresh = test_support::open();
    let dry = fresh.store.import(&file, true).unwrap();
    assert_eq!(dry.vault, VaultImport::Adopted);
    assert!(fresh.store.vault_info().unwrap().is_none());
    let report = fresh.store.import(&file, false).unwrap();
    assert_eq!(report.vault, VaultImport::Adopted);
    assert_eq!(report.vault_entries.created, 1);
    let vault = UnlockedVault::unlock(&fresh.store, &mp(MASTER)).unwrap();
    let here = fresh.store.vault_entries(None).unwrap();
    assert_eq!(here.len(), 1);
    assert_eq!(
        here[0].stamp.uuid,
        ts.store.vault_entry(id).unwrap().stamp.uuid
    );
    assert_eq!(
        vault
            .secret(&fresh.store, here[0].id, &SecretField::Password)
            .unwrap()
            .unwrap()
            .expose(),
        "hunter2-Alexandre"
    );
    // Twice changes nothing.
    let again = fresh.store.import(&file, false).unwrap();
    assert_eq!(again.vault, VaultImport::Same);
    assert_eq!(again.vault_entries.skipped, 1);
}

#[test]
fn importing_the_same_vault_merges_and_never_adds_an_old_key_record() {
    let (mut ts, vault, id) = with_vault();
    drop(vault);
    let old = payload(&ts);
    // The master password changes (it leaked), then the old backup comes
    // back: the old password must not unlock the vault again.
    let vault = UnlockedVault::change_master_password(
        &mut ts.store,
        &mp(MASTER),
        &mp("a new master password"),
    )
    .unwrap();
    ts.store.delete(Record::VaultEntry(id), H).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(2));
    let report = ts.store.import(&old, false).unwrap();
    assert_eq!(report.vault, VaultImport::Same);
    assert!(matches!(
        UnlockedVault::unlock(&ts.store, &mp(MASTER)),
        Err(Error::WrongMasterPassword)
    ));
    let keys: i64 = ts
        .store
        .conn
        .query_row("SELECT count(*) FROM vault_keys", [], |r| r.get(0))
        .unwrap();
    assert_eq!(keys, 1);
    // The trash does not change the version, so both are equal: the
    // entry is skipped and its trash state stays the local one.
    assert_eq!(report.vault_entries.skipped, 1);
    assert!(ts.store.vault_entry(id).is_err());
    ts.store.restore(Record::VaultEntry(id), H).unwrap();
    assert_eq!(
        vault
            .secret(&ts.store, id, &SecretField::Password)
            .unwrap()
            .unwrap()
            .expose(),
        "hunter2-Alexandre"
    );
}

#[test]
fn a_newer_entry_from_the_same_vault_replaces_its_secrets_and_no_key() {
    // Alexandre's laptop and desktop share one vault through a backup.
    let (mut laptop, vault, id) = with_vault();
    let mut desktop = test_support::open();
    desktop.store.import(&payload(&laptop), false).unwrap();
    // The desktop changes the master password (the old one leaked) ...
    drop(
        UnlockedVault::change_master_password(
            &mut desktop.store,
            &mp(MASTER),
            &mp("a new master password"),
        )
        .unwrap(),
    );
    // ... while the laptop, still on the old one, changes the password.
    std::thread::sleep(std::time::Duration::from_millis(2));
    vault
        .set_secret(
            &mut laptop.store,
            id,
            &SecretField::Password,
            Some(&sv("rotated-Alexandre")),
            H,
        )
        .unwrap();
    let report = desktop.store.import(&payload(&laptop), false).unwrap();
    assert_eq!(report.vault, VaultImport::Same);
    assert_eq!(report.vault_entries.updated, 1);
    let keys: i64 = desktop
        .store
        .conn
        .query_row("SELECT count(*) FROM vault_keys", [], |r| r.get(0))
        .unwrap();
    assert_eq!(keys, 1);
    assert!(matches!(
        UnlockedVault::unlock(&desktop.store, &mp(MASTER)),
        Err(Error::WrongMasterPassword)
    ));
    let here = UnlockedVault::unlock(&desktop.store, &mp("a new master password")).unwrap();
    let entry = desktop.store.vault_entries(None).unwrap().remove(0);
    assert!(!entry.from_backup());
    assert_eq!(
        here.secret(&desktop.store, entry.id, &SecretField::Password)
            .unwrap()
            .unwrap()
            .expose(),
        "rotated-Alexandre"
    );
}

#[test]
fn importing_another_vault_adds_a_foreign_key_resealed_at_unlock() {
    let (theirs, their_vault, their_id) = with_vault();
    drop(their_vault);
    let file = payload(&theirs);
    let their_uuid = file.vault.as_ref().unwrap().uuid.clone();

    let mut ts = test_support::open();
    let mine = UnlockedVault::create(&mut ts.store, &mp("my own master password")).unwrap();
    let report = ts.store.import(&file, false).unwrap();
    assert_eq!(report.vault, VaultImport::Other { waiting: 1 });
    let entry = ts.store.vault_entries(None).unwrap().remove(0);
    assert!(entry.from_backup());
    assert!(matches!(
        mine.secret(&ts.store, entry.id, &SecretField::Password),
        Err(Error::FromBackup(_))
    ));
    assert!(matches!(
        mine.set_secret(
            &mut ts.store,
            entry.id,
            &SecretField::Note,
            Some(&sv("n")),
            H
        ),
        Err(Error::FromBackup(_))
    ));
    let waiting = ts.store.vault_foreign_keys().unwrap();
    assert_eq!(waiting.len(), 1);
    assert_eq!(waiting[0].key_id, their_uuid);
    assert_eq!(waiting[0].entries, 1);
    // My own master password still unlocks my vault.
    drop(mine);
    let mine = UnlockedVault::unlock(&ts.store, &mp("my own master password")).unwrap();
    assert!(matches!(
        mine.reseal_foreign(&mut ts.store, &their_uuid, &mp("my own master password")),
        Err(Error::WrongMasterPassword)
    ));
    assert_eq!(
        mine.reseal_foreign(&mut ts.store, &their_uuid, &mp(MASTER))
            .unwrap(),
        (1, vec![])
    );
    assert!(ts.store.vault_foreign_keys().unwrap().is_empty());
    let entry = ts.store.vault_entry(entry.id).unwrap();
    assert!(!entry.from_backup());
    assert_eq!(
        mine.secret(&ts.store, entry.id, &SecretField::Password)
            .unwrap()
            .unwrap()
            .expose(),
        "hunter2-Alexandre"
    );
    // Importing the same backup again: the local, re-sealed version is
    // newer, so nothing comes back under the foreign key.
    let again = ts.store.import(&file, false).unwrap();
    assert_eq!(again.vault, VaultImport::Other { waiting: 0 });
    assert!(ts.store.vault_foreign_keys().unwrap().is_empty());
    assert_eq!(
        entry.stamp.uuid,
        theirs.store.vault_entry(their_id).unwrap().stamp.uuid
    );
}

/// How many foreign key records of `key_id` are here.
fn foreign_rows(ts: &TestStore, key_id: &str) -> i64 {
    ts.store
        .conn
        .query_row(
            "SELECT count(*) FROM vault_keys WHERE key_id = ?1 AND kind = 'foreign'",
            [key_id],
            |r| r.get(0),
        )
        .unwrap()
}

#[test]
fn a_damaged_value_stays_under_its_backup_key_and_the_rest_moves() {
    let (mut theirs, their_vault, their_id) = with_vault();
    their_vault
        .set_secret(
            &mut theirs.store,
            their_id,
            &SecretField::Note,
            Some(&sv("recovery codes of Alexandre")),
            H,
        )
        .unwrap();
    let npm = theirs
        .store
        .create_vault_entry("npm token", VaultKind::ApiToken, ContactLevel::All, H)
        .unwrap();
    their_vault
        .set_secret(
            &mut theirs.store,
            npm,
            &SecretField::Password,
            Some(&sv("npm_Alexandre")),
            H,
        )
        .unwrap();
    drop(their_vault);
    let file = payload(&theirs);
    let their_uuid = file.vault.as_ref().unwrap().uuid.clone();
    let mut ts = test_support::open();
    let mine = UnlockedVault::create(&mut ts.store, &mp("my own master password")).unwrap();
    ts.store.import(&file, false).unwrap();
    let gh = ts
        .store
        .vault_entries(None)
        .unwrap()
        .into_iter()
        .find(|e| e.title == "GitHub")
        .unwrap();
    // One byte of GitHub's sealed password goes bad on disk.
    let mut bytes: Vec<u8> = ts
        .store
        .conn
        .query_row(
            "SELECT sealed FROM vault_secrets WHERE entry_id = ?1 AND field = 'password'",
            [gh.id.0],
            |r| r.get(0),
        )
        .unwrap();
    bytes[30] ^= 0xff;
    ts.store
        .conn
        .execute(
            "UPDATE vault_secrets SET sealed = ?2 WHERE entry_id = ?1 AND field = 'password'",
            rusqlite::params![gh.id.0, bytes],
        )
        .unwrap();
    let (resealed, damaged) = mine
        .reseal_foreign(&mut ts.store, &their_uuid, &mp(MASTER))
        .unwrap();
    assert_eq!((resealed, damaged), (1, vec![gh.id]));
    // The note moved, the password still waits, and so does the key.
    assert_eq!(
        mine.secret(&ts.store, gh.id, &SecretField::Note)
            .unwrap()
            .unwrap()
            .expose(),
        "recovery codes of Alexandre"
    );
    assert!(matches!(
        mine.secret(&ts.store, gh.id, &SecretField::Password),
        Err(Error::FromBackup(_))
    ));
    let waiting = ts.store.vault_foreign_keys().unwrap();
    assert_eq!((waiting.len(), waiting[0].entries), (1, 1));
    assert_eq!(foreign_rows(&ts, &their_uuid), 1);
    // "Delete them" is the way out for what stays: GitHub keeps its note
    // and loses only the damaged password.
    assert_eq!(mine.delete_foreign(&mut ts.store, &their_uuid).unwrap(), 0);
    assert_eq!(foreign_rows(&ts, &their_uuid), 0);
    assert!(
        mine.secret(&ts.store, gh.id, &SecretField::Password)
            .unwrap()
            .is_none()
    );
    assert!(
        mine.secret(&ts.store, gh.id, &SecretField::Note)
            .unwrap()
            .is_some()
    );
}

/// Another vault's GitHub entry with a password and a one-time code,
/// imported here and re-sealed with the code's sealed bytes damaged: the
/// password moved, the code still waits under the backup's key.
fn github_with_a_damaged_code() -> (TestStore, UnlockedVault, VaultEntryId, String) {
    let (mut theirs, their_vault, their_id) = with_vault();
    their_vault
        .set_secret(
            &mut theirs.store,
            their_id,
            &SecretField::Totp,
            Some(&sv("JBSWY3DPEHPK3PXP")),
            H,
        )
        .unwrap();
    drop(their_vault);
    let file = payload(&theirs);
    let their_uuid = file.vault.as_ref().unwrap().uuid.clone();
    let mut ts = test_support::open();
    let mine = UnlockedVault::create(&mut ts.store, &mp("my own master password")).unwrap();
    ts.store.import(&file, false).unwrap();
    let gh = ts.store.vault_entries(None).unwrap().remove(0).id;
    let mut bytes: Vec<u8> = ts
        .store
        .conn
        .query_row(
            "SELECT sealed FROM vault_secrets WHERE entry_id = ?1 AND field = 'totp'",
            [gh.0],
            |r| r.get(0),
        )
        .unwrap();
    bytes[30] ^= 0xff;
    ts.store
        .conn
        .execute(
            "UPDATE vault_secrets SET sealed = ?2 WHERE entry_id = ?1 AND field = 'totp'",
            rusqlite::params![gh.0, bytes],
        )
        .unwrap();
    assert_eq!(
        mine.reseal_foreign(&mut ts.store, &their_uuid, &mp(MASTER))
            .unwrap(),
        (0, vec![gh])
    );
    (ts, mine, gh, their_uuid)
}

#[test]
fn a_damaged_value_waiting_for_a_backup_can_be_cleared() {
    let (mut ts, mine, gh, their_uuid) = github_with_a_damaged_code();
    // A new value is refused while it waits; clearing destroys it.
    assert!(matches!(
        mine.set_secret(
            &mut ts.store,
            gh,
            &SecretField::Totp,
            Some(&sv("JBSWY3DPEHPK3PXP")),
            H
        ),
        Err(Error::FromBackup(_))
    ));
    mine.set_secret(&mut ts.store, gh, &SecretField::Totp, None, H)
        .unwrap();
    assert!(!ts.store.vault_entry(gh).unwrap().from_backup());
    assert!(mine.totp(&ts.store, gh, 59).unwrap().is_none());
    assert_eq!(
        mine.secret(&ts.store, gh, &SecretField::Password)
            .unwrap()
            .unwrap()
            .expose(),
        "hunter2-Alexandre"
    );
    // Nothing names the backup's key any more, so it went too.
    assert!(ts.store.vault_foreign_keys().unwrap().is_empty());
    assert_eq!(foreign_rows(&ts, &their_uuid), 0);
}

#[test]
fn deleting_a_backups_values_keeps_an_entry_with_values_of_its_own() {
    let (mut ts, mine, gh, their_uuid) = github_with_a_damaged_code();
    assert_eq!(mine.delete_foreign(&mut ts.store, &their_uuid).unwrap(), 0);
    assert_eq!(foreign_rows(&ts, &their_uuid), 0);
    let entry = ts.store.vault_entry(gh).unwrap();
    assert!(!entry.from_backup());
    assert!(mine.totp(&ts.store, gh, 59).unwrap().is_none());
    assert_eq!(
        mine.secret(&ts.store, gh, &SecretField::Password)
            .unwrap()
            .unwrap()
            .expose(),
        "hunter2-Alexandre"
    );
}

#[test]
fn every_wrap_of_another_vault_is_kept_and_a_wrong_password_says_so() {
    let (mut theirs, their_vault, their_id) = with_vault();
    drop(their_vault);
    let before = payload(&theirs);
    let their_uuid = before.vault.as_ref().unwrap().uuid.clone();
    // They change their master password, then their entry.
    let their_vault = UnlockedVault::change_master_password(
        &mut theirs.store,
        &mp(MASTER),
        &mp("their new master password"),
    )
    .unwrap();
    std::thread::sleep(std::time::Duration::from_millis(2));
    their_vault
        .set_secret(
            &mut theirs.store,
            their_id,
            &SecretField::Note,
            Some(&sv("n")),
            H,
        )
        .unwrap();
    let after = payload(&theirs);

    let mut ts = test_support::open();
    let mine = UnlockedVault::create(&mut ts.store, &mp("my own master password")).unwrap();
    ts.store.import(&before, false).unwrap();
    ts.store.import(&after, false).unwrap();
    // Both wraps are here, once each, even when a later change brings
    // the second one again.
    assert_eq!(foreign_rows(&ts, &their_uuid), 2);
    std::thread::sleep(std::time::Duration::from_millis(2));
    their_vault
        .set_secret(
            &mut theirs.store,
            their_id,
            &SecretField::Note,
            Some(&sv("n2")),
            H,
        )
        .unwrap();
    let report = ts.store.import(&payload(&theirs), false).unwrap();
    assert_eq!(report.vault_entries.updated, 1);
    assert_eq!(foreign_rows(&ts, &their_uuid), 2);
    // A damaged record after them does not hide a wrong password.
    ts.store
        .conn
        .execute(
            "INSERT INTO vault_keys (uuid, key_id, kind, wrap, created_at) VALUES ('d', ?1, 'foreign', X'00', 0)",
            [&their_uuid],
        )
        .unwrap();
    assert!(matches!(
        mine.reseal_foreign(&mut ts.store, &their_uuid, &mp("not their password")),
        Err(Error::WrongMasterPassword)
    ));
    // Either master password of theirs opens it: here the old one.
    assert_eq!(
        mine.reseal_foreign(&mut ts.store, &their_uuid, &mp(MASTER))
            .unwrap(),
        (1, vec![])
    );
    assert_eq!(foreign_rows(&ts, &their_uuid), 0);
}

#[test]
fn entries_from_another_vault_can_be_deleted_with_their_key() {
    let (theirs, their_vault, _) = with_vault();
    drop(their_vault);
    let file = payload(&theirs);
    let their_uuid = file.vault.as_ref().unwrap().uuid.clone();
    let mut ts = test_support::open();
    let mine = UnlockedVault::create(&mut ts.store, &mp("my own master password")).unwrap();
    let kept = ts
        .store
        .create_vault_entry("Mine", VaultKind::Login, ContactLevel::All, H)
        .unwrap();
    ts.store.import(&file, false).unwrap();
    assert_eq!(ts.store.vault_entries(None).unwrap().len(), 2);
    assert_eq!(mine.delete_foreign(&mut ts.store, &their_uuid).unwrap(), 1);
    let left = ts.store.vault_entries(None).unwrap();
    assert_eq!(left.len(), 1);
    assert_eq!(left[0].id, kept);
    assert!(ts.store.vault_foreign_keys().unwrap().is_empty());
}

#[test]
fn an_import_refuses_vault_ids_that_are_not_uuids() {
    let (mut ts, vault, id) = with_vault();
    drop(vault);
    ts.store.add_vault_field(id, "Account", "42", H).unwrap();
    let good = payload(&ts);
    let shapes = [
        "",
        "not-a-uuid",
        "019b2a9e-6c7f-7000-8000-00000000000g",
        "019b2a9e-6c7f-7000-8000-0000000000011",
        "019b2a9e+6c7f-7000-8000-000000000001",
    ];
    for bad in shapes {
        let mut file = good.clone();
        file.vault.as_mut().unwrap().entries[0].stamp.uuid = bad.into();
        let mut fresh = test_support::open();
        assert!(
            matches!(fresh.store.import(&file, false), Err(Error::Invalid(_))),
            "{bad}"
        );
        let mut file = good.clone();
        file.vault.as_mut().unwrap().entries[0].fields[0].uuid = bad.into();
        assert!(
            matches!(fresh.store.import(&file, false), Err(Error::Invalid(_))),
            "{bad}"
        );
        assert!(fresh.store.vault_info().unwrap().is_none());
    }
    let mut fresh = test_support::open();
    fresh.store.import(&good, false).unwrap();
}

#[test]
fn an_import_by_claude_code_leaves_the_vault_out() {
    let (ts, vault, _) = with_vault();
    drop(vault);
    let file = payload(&ts);
    let mut fresh = test_support::open();
    let report = fresh.store.import_by(&file, false, Author::Claude).unwrap();
    assert_eq!(report.vault, VaultImport::Skipped);
    assert!(fresh.store.vault_info().unwrap().is_none());
    assert!(fresh.store.vault_entries(None).unwrap().is_empty());
}

#[test]
fn the_newer_kinds_and_sealed_fields_round_trip_through_a_backup() {
    let (mut ts, vault, _) = with_vault();
    let s = &mut ts.store;
    let server = s
        .create_vault_entry("Staging server", VaultKind::Server, ContactLevel::All, H)
        .unwrap();
    vault
        .set_secret(
            s,
            server,
            &SecretField::PrivateKey,
            Some(&sv("fake-key-Alexandre")),
            H,
        )
        .unwrap();
    vault
        .set_secret(
            s,
            server,
            &SecretField::Passphrase,
            Some(&sv("fake-pass")),
            H,
        )
        .unwrap();
    for kind in [
        VaultKind::ApiToken,
        VaultKind::Database,
        VaultKind::EnvVars,
        VaultKind::Certificate,
        VaultKind::SecretNote,
    ] {
        s.create_vault_entry("Other", kind, ContactLevel::All, H)
            .unwrap();
    }
    drop(vault);
    let file = payload(&ts);
    assert_eq!(file.version, crate::store::FORMAT_VERSION);
    let text = file.to_json().unwrap();
    for word in [
        "\"server\"",
        "\"database\"",
        "\"env\"",
        "\"certificate\"",
        "\"private_key\"",
        "\"passphrase\"",
    ] {
        assert!(text.contains(word), "{word}");
    }
    let mut fresh = test_support::open();
    fresh
        .store
        .import(&ExportFile::from_json(&text).unwrap(), false)
        .unwrap();
    let vault = UnlockedVault::unlock(&fresh.store, &mp(MASTER)).unwrap();
    let e = fresh
        .store
        .vault_entries(None)
        .unwrap()
        .into_iter()
        .find(|e| e.kind == VaultKind::Server)
        .unwrap();
    assert_eq!(
        vault
            .secret(&fresh.store, e.id, &SecretField::PrivateKey)
            .unwrap()
            .unwrap()
            .expose(),
        "fake-key-Alexandre"
    );
    let kinds: Vec<VaultKind> = fresh
        .store
        .vault_entries(None)
        .unwrap()
        .iter()
        .map(|e| e.kind)
        .collect();
    for kind in VaultKind::ALL {
        assert!(kinds.contains(&kind), "{kind:?}");
    }
}

#[test]
fn a_backup_through_the_file_round_trips_the_vault() {
    let (ts, vault, _) = with_vault();
    drop(vault);
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("vault.acta-backup");
    let pass = crate::store::Passphrase::new("correct horse battery".into());
    payload(&ts).save_backup(&path, &pass).unwrap();
    let bytes = std::fs::read(&path).unwrap();
    for needle in ["hunter2", "GitHub", "alexandre"] {
        assert!(!contains(&bytes, needle.as_bytes()), "{needle}");
    }
    let file = ExportFile::read_backup(&path, &pass).unwrap();
    let mut fresh = test_support::open();
    fresh.store.import(&file, false).unwrap();
    let vault = UnlockedVault::unlock(&fresh.store, &mp(MASTER)).unwrap();
    let e = fresh.store.vault_entries(None).unwrap().remove(0);
    assert_eq!(
        vault
            .secret(&fresh.store, e.id, &SecretField::Password)
            .unwrap()
            .unwrap()
            .expose(),
        "hunter2-Alexandre"
    );
}

#[test]
fn a_project_backup_carries_that_project_s_entries_only() {
    let (mut ts, vault, _) = with_vault();
    let p = ts.store.create_project("Acta", "", H).unwrap();
    let npm = ts
        .store
        .create_vault_entry(
            "npm token",
            VaultKind::ApiToken,
            ContactLevel::Project(p),
            H,
        )
        .unwrap();
    vault
        .set_secret(
            &mut ts.store,
            npm,
            &SecretField::Password,
            Some(&sv("npm_x")),
            H,
        )
        .unwrap();
    let file = ts.store.export(Some(p)).unwrap();
    let v = file.vault.unwrap();
    assert_eq!(v.entries.len(), 1);
    assert_eq!(v.entries[0].title, "npm token");
    assert_eq!(v.keys.len(), 1);
}

/// ADR 0018, 1 and 5: what a Claude Code session sees is its levels' live
/// entries, and Claude Code knows only those shared with it.
#[test]
fn a_session_sees_its_levels_and_only_entries_shared_with_it() {
    use crate::model::Place;
    let (mut ts, _vault, github) = with_vault();
    let s = &mut ts.store;
    let acta = s.create_project("Acta", "", H).unwrap();
    let garden = s.create_project("Alexandre's garden", "", H).unwrap();
    let terminal = s.create_epic(acta, "Terminal", "", H).unwrap();
    let docs = s.create_epic(acta, "Docs", "", H).unwrap();
    let mk = |s: &mut crate::store::Store, title: &str, level| {
        s.create_vault_entry(title, VaultKind::Login, level, H)
            .unwrap()
    };
    let npm = mk(s, "npm", ContactLevel::Epic(acta, terminal));
    let wiki = mk(s, "wiki", ContactLevel::Epic(acta, docs));
    let ci = mk(s, "ci", ContactLevel::Project(acta));
    let shed = mk(s, "shed", ContactLevel::Project(garden));
    let ids = |place: Option<Place>, s: &crate::store::Store| {
        let mut v: Vec<VaultEntryId> = s
            .vault_entries_seen_from(place)
            .unwrap()
            .into_iter()
            .map(|e| e.id)
            .collect();
        v.sort();
        v
    };
    let in_terminal = Place {
        project: acta,
        epic: Some(terminal),
    };
    assert_eq!(ids(Some(in_terminal), s), vec![github, npm, ci]);
    let on_acta = Place {
        project: acta,
        epic: None,
    };
    assert_eq!(ids(Some(on_acta), s), vec![github, ci]);
    assert_eq!(ids(None, s), vec![github]);
    assert!(!ids(Some(in_terminal), s).contains(&wiki));
    assert!(!ids(Some(in_terminal), s).contains(&shed));
    // Shared only with access On.
    assert!(!s.vault_entry(github).unwrap().shared_with_claude_code());
    s.set_vault_access(
        github,
        &VaultAccess {
            on: true,
            ..Default::default()
        },
    )
    .unwrap();
    assert!(s.vault_entry(github).unwrap().shared_with_claude_code());
    // In the trash: seen by nobody.
    s.delete(Record::VaultEntry(npm), H).unwrap();
    assert_eq!(ids(Some(in_terminal), s), vec![github, ci]);
}

// ---- Windows Hello and the recovery key (ADR 0018, amendment) ----

/// What a fake Windows Hello signs: deterministic per device secret and
/// challenge, as an RSA PKCS#1 v1.5 signature is.
fn hello_sig(device: &str, uuid: &str) -> HelloSignature {
    use sha2::{Digest, Sha256};
    let mut h = Sha256::new();
    h.update(device.as_bytes());
    h.update(hello_challenge(uuid));
    HelloSignature::new(h.finalize().to_vec())
}

fn words_of(key: &RecoveryKey) -> String {
    key.words().iter().collect::<Vec<_>>().join(" ")
}

/// A Windows vault: a recovery key and Windows Hello on "pc-1".
fn windows_vault() -> (TestStore, UnlockedVault, String, VaultEntryId) {
    let mut ts = test_support::open();
    let recovery = RecoveryKey::generate().unwrap();
    let uuid = crate::vault::new_vault_uuid();
    let vault = UnlockedVault::create_with_recovery(
        &mut ts.store,
        &uuid,
        &recovery,
        Some(&hello_sig("pc-1", &uuid)),
    )
    .unwrap();
    let id = ts
        .store
        .create_vault_entry("Stripe live key", VaultKind::ApiToken, ContactLevel::All, H)
        .unwrap();
    vault
        .set_secret(
            &mut ts.store,
            id,
            &SecretField::Password,
            Some(&sv("sk_test_Alexandre_fake")),
            H,
        )
        .unwrap();
    (ts, vault, words_of(&recovery), id)
}

#[test]
fn a_windows_vault_unlocks_with_hello_and_with_its_recovery_key() {
    let (ts, vault, words, id) = windows_vault();
    let uuid = vault.vault_uuid().to_owned();
    drop(vault);
    let info = ts.store.vault_info().unwrap().unwrap();
    assert!(info.hello);
    assert!(info.recovery_made_at.is_some());
    assert_eq!(info.password_changed_at, None);

    let v = UnlockedVault::unlock_hello(&ts.store, &hello_sig("pc-1", &uuid)).unwrap();
    let read = |v: &UnlockedVault| {
        v.secret(&ts.store, id, &SecretField::Password)
            .unwrap()
            .unwrap()
            .expose()
            .to_owned()
    };
    assert_eq!(read(&v), "sk_test_Alexandre_fake");
    drop(v);
    // Windows Hello reset, or another computer: its signature differs.
    assert!(matches!(
        UnlockedVault::unlock_hello(&ts.store, &hello_sig("pc-2", &uuid)),
        Err(Error::HelloMismatch)
    ));
    let key = RecoveryKey::from_words(&words).unwrap();
    let v = UnlockedVault::unlock_recovery(&ts.store, &key).unwrap();
    assert_eq!(read(&v), "sk_test_Alexandre_fake");
    // A valid key of another vault.
    let other = RecoveryKey::generate().unwrap();
    assert!(matches!(
        UnlockedVault::unlock_recovery(&ts.store, &other),
        Err(Error::WrongRecoveryKey)
    ));
    // No master password on Windows.
    assert!(matches!(
        UnlockedVault::unlock(&ts.store, &mp(MASTER)),
        Err(Error::NoMasterPassword)
    ));
}

#[test]
fn hello_is_re_enrolled_and_the_recovery_key_replaced() {
    let (mut ts, vault, words, id) = windows_vault();
    let uuid = vault.vault_uuid().to_owned();
    vault
        .enrol_hello(&mut ts.store, &hello_sig("pc-2", &uuid))
        .unwrap();
    assert!(matches!(
        UnlockedVault::unlock_hello(&ts.store, &hello_sig("pc-1", &uuid)),
        Err(Error::HelloMismatch)
    ));
    assert!(UnlockedVault::unlock_hello(&ts.store, &hello_sig("pc-2", &uuid)).is_ok());

    let new = RecoveryKey::generate().unwrap();
    vault.set_recovery_key(&mut ts.store, &new).unwrap();
    let old = RecoveryKey::from_words(&words).unwrap();
    assert!(matches!(
        UnlockedVault::unlock_recovery(&ts.store, &old),
        Err(Error::WrongRecoveryKey)
    ));
    let v = UnlockedVault::unlock_recovery(&ts.store, &new).unwrap();
    assert!(
        v.secret(&ts.store, id, &SecretField::Password)
            .unwrap()
            .is_some()
    );
    let keys: i64 = ts
        .store
        .conn
        .query_row("SELECT count(*) FROM vault_keys", [], |r| r.get(0))
        .unwrap();
    assert_eq!(keys, 2);
}

#[test]
fn a_vault_without_hello_or_recovery_key_says_so() {
    let (mut ts, vault, _) = with_vault();
    let uuid = vault.vault_uuid().to_owned();
    assert!(matches!(
        UnlockedVault::unlock_hello(&ts.store, &hello_sig("pc-1", &uuid)),
        Err(Error::NoHelloWrap)
    ));
    assert!(matches!(
        UnlockedVault::unlock_recovery(&ts.store, &RecoveryKey::generate().unwrap()),
        Err(Error::NoRecoveryKey)
    ));
    // A Windows vault has no master password: said so, not "damaged".
    let (win, _, _, _) = windows_vault();
    assert!(matches!(
        UnlockedVault::unlock(&win.store, &mp(MASTER)),
        Err(Error::NoMasterPassword)
    ));
    // A vault made on macOS gets a recovery key on Windows; its master
    // password keeps opening it.
    let key = RecoveryKey::generate().unwrap();
    vault.set_recovery_key(&mut ts.store, &key).unwrap();
    assert!(UnlockedVault::unlock_recovery(&ts.store, &key).is_ok());
    assert!(UnlockedVault::unlock(&ts.store, &mp(MASTER)).is_ok());
    let info = ts.store.vault_info().unwrap().unwrap();
    assert!(info.password_changed_at.is_some() && info.recovery_made_at.is_some());
}

#[test]
fn a_windows_backup_carries_the_recovery_wrap_never_hello() {
    let (ts, vault, words, _) = windows_vault();
    drop(vault);
    let file = payload(&ts);
    assert_eq!(file.version, 8, "a recovery wrap needs version 8");
    let v = file.vault.as_ref().unwrap();
    let kinds: Vec<&str> = v.keys.iter().map(|k| k.kind.as_str()).collect();
    assert_eq!(kinds, ["recovery"]);
    // Restored on a new computer: the recovery key opens it, Hello does not.
    let mut fresh = test_support::open();
    assert_eq!(
        fresh.store.import(&file, false).unwrap().vault,
        VaultImport::Adopted
    );
    let info = fresh.store.vault_info().unwrap().unwrap();
    assert!(!info.hello && info.recovery_made_at.is_some());
    let key = RecoveryKey::from_words(&words).unwrap();
    assert!(UnlockedVault::unlock_recovery(&fresh.store, &key).is_ok());
}

#[test]
fn another_windows_vault_is_resealed_with_its_recovery_key() {
    let (theirs, their_vault, words, _) = windows_vault();
    let their_uuid = their_vault.vault_uuid().to_owned();
    drop(their_vault);
    let file = payload(&theirs);
    let (mut ts, mine, _) = with_vault();
    ts.store.import(&file, false).unwrap();
    assert!(matches!(
        mine.reseal_foreign_recovery(
            &mut ts.store,
            &their_uuid,
            &RecoveryKey::generate().unwrap()
        ),
        Err(Error::WrongRecoveryKey)
    ));
    let key = RecoveryKey::from_words(&words).unwrap();
    let (moved, damaged) = mine
        .reseal_foreign_recovery(&mut ts.store, &their_uuid, &key)
        .unwrap();
    assert_eq!((moved, damaged.len()), (1, 0));
    assert!(ts.store.vault_foreign_keys().unwrap().is_empty());
}

#[test]
fn the_projects_holding_entries_are_listed() {
    let (mut ts, _vault, id) = with_vault();
    assert!(ts.store.vault_projects().unwrap().is_empty());
    let p = ts.store.create_project("Acta", "", H).unwrap();
    ts.store
        .move_vault_entry(id, ContactLevel::Project(p), H)
        .unwrap();
    assert_eq!(ts.store.vault_projects().unwrap(), vec![p]);
    ts.store.delete(Record::VaultEntry(id), H).unwrap();
    assert!(ts.store.vault_projects().unwrap().is_empty());
}

fn pass(text: &str) -> crate::store::Passphrase {
    crate::store::Passphrase::new(text.to_owned())
}

const BACKUP: &str = "correct horse battery";

/// The payload of `ts` as Back up writes it while its vault is unlocked.
fn unlocked_payload(ts: &TestStore, vault: &UnlockedVault) -> ExportFile {
    let mut file = payload(ts);
    file.add_vault_wrap(vault.backup_wrap(&pass(BACKUP)).unwrap());
    file
}

fn value_of(ts: &TestStore, vault: &UnlockedVault, id: VaultEntryId) -> String {
    vault
        .secret(&ts.store, id, &SecretField::Password)
        .unwrap()
        .unwrap()
        .expose()
        .to_owned()
}

fn kinds(ts: &TestStore) -> Vec<String> {
    let mut stmt = ts
        .store
        .conn
        .prepare("SELECT kind FROM vault_keys ORDER BY kind")
        .unwrap();
    stmt.query_map([], |r| r.get(0))
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap()
}

#[test]
fn a_backup_made_unlocked_opens_with_its_passphrase_alone() {
    let (ts, vault, _) = with_vault();
    let file = unlocked_payload(&ts, &vault);
    assert_eq!(file.vault.as_ref().unwrap().keys.len(), 2);
    // The vault itself keeps no trace of it.
    assert_eq!(kinds(&ts), ["password"]);
    assert_eq!(payload(&ts).vault.unwrap().keys.len(), 1);

    let mut fresh = test_support::open();
    assert!(BackupKey::open(&file, &pass("another passphrase")).is_none());
    let key = BackupKey::open(&file, &pass(BACKUP)).unwrap();
    assert_eq!(format!("{key:?}"), "BackupKey(..)");
    let done = fresh.store.import_backup(&file, Some(key), None).unwrap();
    assert_eq!(done.report.vault, VaultImport::Adopted);
    assert!(done.waiting.is_none());
    let mine = done.unlocked.unwrap();
    let id = fresh.store.vault_entries(None).unwrap()[0].id;
    assert_eq!(value_of(&fresh, &mine, id), "hunter2-Alexandre");
    // Adopted without the backup's own wrap; the master password opens it.
    assert_eq!(kinds(&fresh), ["password"]);
    UnlockedVault::unlock(&fresh.store, &mp(MASTER)).unwrap();
    // The same vault again never unlocks one: that is its own keys' part.
    let key = BackupKey::open(&file, &pass(BACKUP));
    let again = fresh.store.import_backup(&file, key, None).unwrap();
    assert_eq!(again.report.vault, VaultImport::Same);
    assert!(again.unlocked.is_none() && again.waiting.is_none());
}

#[test]
fn a_backup_made_locked_has_no_passphrase_wrap() {
    let (ts, vault, _) = with_vault();
    let file = payload(&ts);
    assert!(BackupKey::open(&file, &pass(BACKUP)).is_none());
    // Nor does one take the wrap of another vault's key.
    let (other, _, _) = with_vault();
    let mut file = payload(&other);
    file.add_vault_wrap(vault.backup_wrap(&pass(BACKUP)).unwrap());
    assert_eq!(file.vault.as_ref().unwrap().keys.len(), 1);
    let mut fresh = test_support::open();
    let done = fresh.store.import_backup(&file, None, None).unwrap();
    assert_eq!(done.report.vault, VaultImport::Adopted);
    assert!(done.unlocked.is_none());
}

#[test]
fn a_backup_key_that_opens_none_of_the_values_is_refused() {
    let (ts, vault, _) = with_vault();
    let mut file = unlocked_payload(&ts, &vault);
    let stranger = UnlockedVault {
        uuid: vault.uuid.clone(),
        key: VaultKey::generate().unwrap(),
    };
    file.vault.as_mut().unwrap().keys.pop();
    file.add_vault_wrap(stranger.backup_wrap(&pass(BACKUP)).unwrap());
    assert!(BackupKey::open(&file, &pass(BACKUP)).is_none());
}

#[test]
fn another_vaults_backup_is_resealed_by_the_import() {
    let (theirs, their_vault, _) = with_vault();
    let file = unlocked_payload(&theirs, &their_vault);
    let mut ts = test_support::open();
    let mine = UnlockedVault::create(&mut ts.store, &mp("my own master password")).unwrap();
    let key = BackupKey::open(&file, &pass(BACKUP));
    let done = ts.store.import_backup(&file, key, Some(&mine)).unwrap();
    assert_eq!(done.report.vault, VaultImport::Other { waiting: 0 });
    assert!(done.unlocked.is_none() && done.waiting.is_none());
    assert!(ts.store.vault_foreign_keys().unwrap().is_empty());
    let e = ts.store.vault_entries(None).unwrap().remove(0);
    assert!(!e.from_backup());
    assert_eq!(value_of(&ts, &mine, e.id), "hunter2-Alexandre");
}

#[test]
fn another_vaults_backup_waits_for_the_unlock_after_the_import() {
    let (theirs, their_vault, _) = with_vault();
    let file = unlocked_payload(&theirs, &their_vault);
    let mut ts = test_support::open();
    drop(UnlockedVault::create(&mut ts.store, &mp("my own master password")).unwrap());
    let key = BackupKey::open(&file, &pass(BACKUP));
    let done = ts.store.import_backup(&file, key, None).unwrap();
    assert_eq!(done.report.vault, VaultImport::Other { waiting: 1 });
    let key = done.waiting.unwrap();
    // What the step asks for if that unlock is cancelled.
    let wait = ts.store.vault_foreign_keys().unwrap().remove(0);
    assert_eq!(
        (wait.passphrase, wait.recovery, wait.password),
        (true, false, true)
    );
    let mine = UnlockedVault::unlock(&ts.store, &mp("my own master password")).unwrap();
    assert!(matches!(
        mine.reseal_foreign_passphrase(&mut ts.store, &wait.key_id, &pass("not that one")),
        Err(Error::WrongPassphrase)
    ));
    assert_eq!(
        mine.reseal_backup(&mut ts.store, &key).unwrap(),
        (1, vec![])
    );
    assert!(ts.store.vault_foreign_keys().unwrap().is_empty());
    let e = ts.store.vault_entries(None).unwrap().remove(0);
    assert_eq!(value_of(&ts, &mine, e.id), "hunter2-Alexandre");
}

#[test]
fn waiting_entries_open_with_their_backups_passphrase_later() {
    let (theirs, their_vault, _, _) = windows_vault();
    let file = unlocked_payload(&theirs, &their_vault);
    let mut ts = test_support::open();
    let mine = UnlockedVault::create(&mut ts.store, &mp("my own master password")).unwrap();
    // As the CLI imports it: no key at all.
    ts.store.import(&file, false).unwrap();
    let wait = ts.store.vault_foreign_keys().unwrap().remove(0);
    assert_eq!(
        (wait.passphrase, wait.recovery, wait.password),
        (true, true, false)
    );
    mine.reseal_foreign_passphrase(&mut ts.store, &wait.key_id, &pass(BACKUP))
        .unwrap();
    let e = ts.store.vault_entries(None).unwrap().remove(0);
    assert_eq!(value_of(&ts, &mine, e.id), "sk_test_Alexandre_fake");
}

#[test]
fn a_recovery_key_and_hello_are_made_together() {
    let (mut ts, vault, id) = with_vault();
    let key = RecoveryKey::generate().unwrap();
    let sig = hello_sig("pc-1", vault.vault_uuid());
    vault
        .make_recovery_key(&mut ts.store, &key, Some(&sig))
        .unwrap();
    assert_eq!(kinds(&ts), ["hello", "password", "recovery"]);
    for open in [
        UnlockedVault::unlock_hello(&ts.store, &sig).unwrap(),
        UnlockedVault::unlock_recovery(&ts.store, &key).unwrap(),
    ] {
        assert_eq!(value_of(&ts, &open, id), "hunter2-Alexandre");
    }
    // Without Windows Hello, the recovery key alone; one of each at most.
    let next = RecoveryKey::generate().unwrap();
    vault.make_recovery_key(&mut ts.store, &next, None).unwrap();
    assert_eq!(kinds(&ts), ["hello", "password", "recovery"]);
    assert!(UnlockedVault::unlock_recovery(&ts.store, &key).is_err());
}

#[test]
fn wraps_are_told_apart_by_their_work_factor() {
    use crate::vault::crypto::{LOG_N, LOG_N_BACKUP, LOG_N_RECOVERY, WrapKind, wrap_kind};
    let key = VaultKey::generate().unwrap();
    let secret = age::secrecy::SecretString::from("x".to_owned());
    for (factor, kind) in [
        (LOG_N, WrapKind::Password),
        (LOG_N_RECOVERY, WrapKind::Recovery),
        (LOG_N_BACKUP, WrapKind::Passphrase),
    ] {
        assert_eq!(wrap_kind(&key.wrap(&secret, factor).unwrap()), kind);
    }
    assert_eq!(wrap_kind(b"\x00"), WrapKind::Password);
}

#[test]
fn an_env_entry_holds_two_hundred_variables_and_a_backup_keeps_them() {
    let mut ts = test_support::open();
    let vault = UnlockedVault::create(&mut ts.store, &mp(MASTER)).unwrap();
    let s = &mut ts.store;
    let env = s
        .create_vault_entry("web .env", VaultKind::EnvVars, ContactLevel::All, H)
        .unwrap();
    for i in 0..crate::vault::ENV_MAX {
        s.add_vault_field(env, &format!("VAR_{i}"), "1", H).unwrap();
    }
    assert!(s.add_vault_field(env, "ONE_MORE", "1", H).is_err());
    let login = s
        .create_vault_entry("GitHub", VaultKind::Login, ContactLevel::All, H)
        .unwrap();
    for i in 0..crate::vault::FIELDS_MAX {
        s.add_vault_field(login, &format!("f{i}"), "1", H).unwrap();
    }
    assert!(s.add_vault_field(login, "one more", "1", H).is_err());
    let file = unlocked_payload(&ts, &vault);
    let mut fresh = test_support::open();
    fresh.store.import(&file, false).unwrap();
    let env = fresh
        .store
        .vault_entries(None)
        .unwrap()
        .into_iter()
        .find(|e| e.kind == VaultKind::EnvVars)
        .unwrap();
    assert_eq!(
        fresh.store.vault_entry(env.id).unwrap().fields.len(),
        crate::vault::ENV_MAX
    );
}

#[test]
fn an_import_counts_what_its_passphrase_does_not_open() {
    // Theirs holds an entry of a third vault that still waits there, and a
    // value damaged in the file.
    let (third, third_vault, _) = with_vault();
    let (mut theirs, their_vault, _) = with_vault();
    theirs
        .store
        .import(&unlocked_payload(&third, &third_vault), false)
        .unwrap();
    for title in ["npm token", "Damaged"] {
        let id = theirs
            .store
            .create_vault_entry(title, VaultKind::ApiToken, ContactLevel::All, H)
            .unwrap();
        their_vault
            .set_secret(
                &mut theirs.store,
                id,
                &SecretField::Password,
                Some(&sv("npm_Alexandre")),
                H,
            )
            .unwrap();
    }
    let mut file = unlocked_payload(&theirs, &their_vault);
    let entries = &mut file.vault.as_mut().unwrap().entries;
    let other = entries
        .iter()
        .find(|e| e.title == "npm token")
        .unwrap()
        .secrets[0]
        .sealed
        .clone();
    entries
        .iter_mut()
        .find(|e| e.title == "Damaged")
        .unwrap()
        .secrets[0]
        .sealed = other;

    let mut ts = test_support::open();
    let mine = UnlockedVault::create(&mut ts.store, &mp("my own master password")).unwrap();
    let key = BackupKey::open(&file, &pass(BACKUP));
    let done = ts.store.import_backup(&file, key, Some(&mine)).unwrap();
    assert_eq!(done.report.vault, VaultImport::Other { waiting: 2 });
    assert_eq!(ts.store.vault_foreign_keys().unwrap().len(), 2);
    let open = ts
        .store
        .vault_entries(None)
        .unwrap()
        .into_iter()
        .filter(|e| !e.from_backup())
        .count();
    assert_eq!(open, 2);
}

#[test]
fn a_failure_after_the_merge_leaves_nothing_of_the_import() {
    let (theirs, their_vault, _) = with_vault();
    let file = unlocked_payload(&theirs, &their_vault);
    let mut ts = test_support::open();
    let failed = ts
        .store
        .import_then(&file, |_, _| Err::<(), _>(Error::NoVault));
    assert!(matches!(failed, Err(Error::NoVault)));
    assert!(ts.store.vault_info().unwrap().is_none());
}

#[test]
fn importing_the_backup_again_opens_what_was_left_waiting() {
    let (theirs, their_vault, _) = with_vault();
    let file = unlocked_payload(&theirs, &their_vault);
    let mut ts = test_support::open();
    let mine = UnlockedVault::create(&mut ts.store, &mp("my own master password")).unwrap();
    ts.store.import(&file, false).unwrap();
    assert_eq!(ts.store.vault_foreign_keys().unwrap().len(), 1);
    let key = BackupKey::open(&file, &pass(BACKUP));
    let again = ts.store.import_backup(&file, key, Some(&mine)).unwrap();
    assert_eq!(again.report.vault, VaultImport::Other { waiting: 0 });
    assert!(ts.store.vault_foreign_keys().unwrap().is_empty());
}

#[test]
fn a_custom_field_keeps_a_name_of_its_own() {
    use crate::vault::{FIELD_VALUE_MAX, FieldNameProblem, PROP_SSH_PUBLIC_KEY, ref_name};
    assert_eq!(ref_name("Security answer"), "Security_answer");
    assert_eq!(ref_name("DB_PASSWORD"), "DB_PASSWORD");
    assert_eq!(ref_name("Cl\u{e9}"), "Cl_");
    assert_eq!(ref_name("a -- b"), "a_b");
    let (mut ts, vault, id) = with_vault();
    let s = &mut ts.store;
    let uuid = vault
        .add_secret_field(s, id, "Security answer", &sv("blue"), H)
        .unwrap();
    let e = s.vault_entry(id).unwrap();
    assert_eq!(e.check_field_name("PIN", None), Ok(()));
    assert_eq!(
        e.check_field_name("security-ANSWER", None),
        Err(FieldNameProblem::Taken("Security_answer".into()))
    );
    // Renaming it to a form of its own name is not a clash.
    assert_eq!(e.check_field_name("security answer", Some(&uuid)), Ok(()));
    assert_eq!(
        e.check_field_name("Private key", None),
        Err(FieldNameProblem::Builtin("Private_key".into()))
    );
    // A server's public key may be longer than a custom field.
    let key = "k".repeat(FIELD_VALUE_MAX + 200);
    assert!(s.add_vault_field(id, "Long", &key, H).is_err());
    let uuid = s.add_vault_field(id, PROP_SSH_PUBLIC_KEY, &key, H).unwrap();
    s.update_vault_field(id, &uuid, None, Some(&format!("{key}k")), H)
        .unwrap();
}

#[test]
fn an_edit_is_taken_back_with_its_sealed_values() {
    let mut ts = test_support::open();
    let vault = UnlockedVault::create(&mut ts.store, &mp(MASTER)).unwrap();
    let s = &mut ts.store;
    let project = s.create_project("Acta", "", H).unwrap();
    let make = |s: &mut Store| {
        s.create_vault_entry("GitHub", VaultKind::Login, ContactLevel::All, H)
            .unwrap()
    };
    let id = make(s);
    let password = SecretField::Password;
    vault
        .set_secret(s, id, &password, Some(&sv("first")), H)
        .unwrap();
    s.add_vault_field(id, "Owner", "Alexandre", H).unwrap();
    let before = s.vault_snapshot(id).unwrap();
    vault
        .set_secret(s, id, &password, Some(&sv("second")), H)
        .unwrap();
    vault
        .add_secret_field(s, id, "Answer", &sv("blue"), H)
        .unwrap();
    s.move_vault_entry(id, ContactLevel::Project(project), H)
        .unwrap();
    let after = s.vault_snapshot(id).unwrap();
    assert!(before != after);
    assert_eq!(format!("{after:?}"), format!("VaultSnapshot({id})"));
    let read = |s: &Store| {
        let value = vault.secret(s, id, &password).unwrap().unwrap();
        value.expose().to_owned()
    };
    s.restore_vault_snapshot(&before, H).unwrap();
    assert!(s.vault_snapshot(id).unwrap() == before);
    assert_eq!(read(s), "first");
    assert_eq!(s.vault_entry(id).unwrap().level, ContactLevel::All);
    s.restore_vault_snapshot(&after, H).unwrap();
    assert_eq!(read(s), "second");
    assert_eq!(s.vault_entry(id).unwrap().fields.len(), 2);

    // An entry given up before anything was typed leaves no trace; one
    // that holds something stays.
    let empty = make(s);
    assert!(s.discard_vault_entry(empty).unwrap());
    assert!(s.vault_entry_any(empty).is_err());
    assert!(!s.discard_vault_entry(id).unwrap());
    assert!(s.vault_entry(id).is_ok());
}

#[test]
fn a_file_replaces_the_one_before_it_and_comes_back_whole() {
    use crate::vault::file::{self, FileType, read_file};
    let mut ts = test_support::open();
    let vault = UnlockedVault::create(&mut ts.store, &mp(MASTER)).unwrap();
    let s = &mut ts.store;
    let project = s.create_project("Acta", "", H).unwrap();
    let id = s
        .create_vault_entry(
            "Client",
            VaultKind::Certificate,
            ContactLevel::Project(project),
            H,
        )
        .unwrap();
    let read = |name: &str, bytes: &[u8], password: Option<&str>| {
        read_file(
            name,
            zeroize::Zeroizing::new(bytes.to_vec()),
            password.map(sv).as_ref(),
        )
        .unwrap()
    };
    // A password typed before there is any file is not the file's.
    vault
        .set_secret(s, id, &SecretField::Password, Some(&sv("typed")), H)
        .unwrap();
    vault
        .set_file(s, id, &read("licence.txt", b"Alexandre", None), H)
        .unwrap();
    // Nor is it lost with a file replaced or cleared.
    vault
        .set_file(s, id, &read("licence.txt", b"Alexandre 2", None), H)
        .unwrap();
    s.clear_vault_file(id, H).unwrap();
    assert!(s.vault_entry(id).unwrap().has(&SecretField::Password));
    let p12: &[u8] = include_bytes!("fixtures/own.p12");
    vault
        .set_file(s, id, &read("client.p12", p12, Some("alexandre")), H)
        .unwrap();
    let e = s.vault_entry(id).unwrap();
    assert_eq!(e.file_type(), Some(FileType::Pkcs12));
    assert!(e.has(&SecretField::File) && e.has(&SecretField::Password));
    assert_eq!(e.custom_fields().count(), 0);
    assert_eq!(vault.file(s, id).unwrap().unwrap().as_slice(), p12);
    // Not text: neither revealed nor copied.
    assert!(e.file_field(file::FILE_TEXT).is_none());
    assert!(vault.secret(s, id, &SecretField::File).is_err());
    let watched = s.vault_certificates(project).unwrap();
    assert_eq!(watched.len(), 1);
    assert_eq!(Some(watched[0].2), e.cert_ends());
    // The Overview's line, from 30 days before it ends (2028-01-25).
    let line = |s: &Store, day: &str| {
        use crate::date::{Date, Zone};
        let scope = crate::store::Scope::Project(project);
        let certs = s
            .overview(scope, Date::parse_iso(day).unwrap(), Zone::UTC)
            .unwrap();
        certs
            .certs
            .map(|c| (c.count, c.expired, c.soonest, c.all_projects))
    };
    assert_eq!(line(s, "2027-12-25"), None);
    assert_eq!(line(s, "2027-12-26"), Some((1, false, id, false)));
    assert_eq!(line(s, "2028-01-25"), Some((1, false, id, false)));
    assert_eq!(line(s, "2028-01-26"), Some((1, true, id, false)));

    // A password changed by hand is no longer the file's.
    vault
        .set_secret(s, id, &SecretField::Password, Some(&sv("typed")), H)
        .unwrap();
    vault
        .set_file(s, id, &read("licence.txt", b"Alexandre", None), H)
        .unwrap();
    let kept = vault.secret(s, id, &SecretField::Password).unwrap();
    assert_eq!(kept.unwrap().expose(), "typed");
    vault
        .set_secret(s, id, &SecretField::Password, None, H)
        .unwrap();

    let pair: &[u8] = include_bytes!("fixtures/pair.pem");
    vault
        .set_file(s, id, &read("client.pem", pair, None), H)
        .unwrap();
    let e = s.vault_entry(id).unwrap();
    assert!(!e.has(&SecretField::File) && !e.has(&SecretField::Password));
    assert!(e.has(&SecretField::PrivateKey));
    let whole = vault.file(s, id).unwrap().unwrap();
    let whole = std::str::from_utf8(&whole).unwrap();
    assert!(whole.contains("PRIVATE KEY") && whole.matches("BEGIN CERTIFICATE").count() == 2);

    // Through a backup and back.
    let payload = unlocked_payload(&ts, &vault);
    let mut fresh = test_support::open();
    fresh.store.import(&payload, false).unwrap();
    let e = fresh.store.vault_entries(None).unwrap().remove(0);
    assert_eq!(e.file_type(), Some(FileType::PemPair));
    assert!(e.cert_ends().is_some());

    let s = &mut ts.store;
    s.clear_vault_file(id, H).unwrap();
    let e = s.vault_entry(id).unwrap();
    assert!(e.fields.is_empty() && e.secrets.is_empty());
}
