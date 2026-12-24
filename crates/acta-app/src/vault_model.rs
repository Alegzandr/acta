//! What the vault's pages show, without GPUI (components-vault.md 5): the
//! kinds' glyphs and words, the groups of the Vault page, the search, and
//! the secret rows of an entry. Never a sealed value.

use acta_core::model::{ContactLevel, ProjectId, ProjectTree};
use acta_core::vault::{
    PROP_DATABASE, PROP_ENGINE, PROP_HOST, PROP_KEY_ID, PROP_PORT, PROP_PROTOCOL,
    PROP_SSH_PUBLIC_KEY, PROP_TENANT, SecretField, VaultEntry, VaultKind,
    file::{CERT_ISSUER, CERT_SUBJECT, FILE_FIELDS, FILE_NAME},
    ref_name, site_label,
};

use crate::i18n::{Arg, Key, Locale, text, tr};
use crate::icons::Icon;

pub fn kind_icon(kind: VaultKind) -> Icon {
    match kind {
        VaultKind::Login => Icon::LogIn,
        VaultKind::ApiToken => Icon::Key,
        VaultKind::Server => Icon::Server,
        VaultKind::Database => Icon::Database,
        VaultKind::EnvVars => Icon::Variable,
        VaultKind::Certificate => Icon::FileBadge,
        VaultKind::SecretNote => Icon::FileLock,
    }
}

pub fn kind_key(kind: VaultKind) -> Key {
    match kind {
        VaultKind::Login => Key::VaultKindLogin,
        VaultKind::ApiToken => Key::VaultKindApiToken,
        VaultKind::Server => Key::VaultKindServer,
        VaultKind::Database => Key::VaultKindDatabase,
        VaultKind::EnvVars => Key::VaultKindEnv,
        VaultKind::Certificate => Key::VaultKindFile,
        VaultKind::SecretNote => Key::VaultKindNote,
    }
}

/// The title input's placeholder of a new entry.
pub fn placeholder_key(kind: VaultKind) -> Key {
    match kind {
        VaultKind::Login => Key::VaultTitlePlaceholder,
        VaultKind::ApiToken => Key::VaultTitlePlaceholderApiToken,
        VaultKind::Server => Key::VaultTitlePlaceholderServer,
        VaultKind::Database => Key::VaultTitlePlaceholderDatabase,
        VaultKind::EnvVars => Key::VaultTitlePlaceholderEnv,
        VaultKind::Certificate => Key::VaultTitlePlaceholderFile,
        VaultKind::SecretNote => Key::VaultTitlePlaceholderNote,
    }
}

/// A built-in secret's label; an API key's `password` reads "Secret".
pub fn field_key(kind: VaultKind, field: &SecretField) -> Option<Key> {
    Some(match field {
        SecretField::Password if kind == VaultKind::ApiToken => Key::VaultFieldSecret,
        SecretField::Password => Key::VaultFieldPassword,
        SecretField::Totp => Key::VaultFieldTotp,
        SecretField::Note => Key::VaultFieldNote,
        SecretField::PrivateKey => Key::VaultFieldPrivate,
        SecretField::Passphrase => Key::VaultFieldPassphrase,
        SecretField::File => Key::VaultFieldFile,
        SecretField::Custom(_) => return None,
    })
}

/// The label of a public row the templates keep, by its stored name.
pub fn prop_key(name: &str) -> Option<Key> {
    Some(match name {
        PROP_PROTOCOL => Key::VaultPropProtocol,
        PROP_HOST => Key::VaultPropHost,
        PROP_PORT => Key::VaultPropPort,
        PROP_ENGINE => Key::VaultPropEngine,
        PROP_DATABASE => Key::VaultPropDatabase,
        PROP_KEY_ID => Key::VaultPropKeyId,
        PROP_TENANT => Key::VaultPropTenant,
        PROP_SSH_PUBLIC_KEY => Key::VaultPropSshPublic,
        _ => return None,
    })
}

/// The chip that adds an optional public row.
pub fn add_prop_key(name: &str) -> Key {
    match name {
        PROP_KEY_ID => Key::VaultAddKeyId,
        PROP_TENANT => Key::VaultAddTenant,
        _ => Key::VaultAddSshPublic,
    }
}

/// The optional public rows not on the entry yet; a server's public key
/// is for SSH only.
pub fn missing_props(e: &VaultEntry) -> Vec<&'static str> {
    e.kind
        .optional_props()
        .iter()
        .copied()
        .filter(|name| e.prop(name).is_none())
        .filter(|name| *name != PROP_SSH_PUBLIC_KEY || over_ssh(e))
        .collect()
}

/// The optional secret rows not on the entry yet (the Secrets header's
/// `plus`).
pub fn missing_secrets(e: &VaultEntry) -> Vec<SecretField> {
    let optional: &[SecretField] = match e.kind {
        VaultKind::Login => &[SecretField::Totp, SecretField::Note],
        VaultKind::Server => &[SecretField::Passphrase, SecretField::Note],
        VaultKind::ApiToken | VaultKind::Database | VaultKind::Certificate => &[SecretField::Note],
        VaultKind::EnvVars | VaultKind::SecretNote => &[],
    };
    optional
        .iter()
        .filter(|f| !e.has(f))
        .filter(|f| **f != SecretField::Passphrase || e.has(&SecretField::PrivateKey))
        .cloned()
        .collect()
}

/// A server reached over SSH (its default).
fn over_ssh(e: &VaultEntry) -> bool {
    e.kind == VaultKind::Server
        && e.prop(PROP_PROTOCOL)
            .and_then(|f| f.value.as_deref())
            .is_none_or(|p| p == "ssh")
}

/// A sealed value's name for Claude Code (Names for Claude Code), after
/// the entry's id: `password`, `secret`, a custom field's own.
pub fn secret_ref(kind: VaultKind, row: &SecretRow) -> String {
    match (&row.name, &row.field) {
        (Some(name), _) => ref_name(name),
        (None, SecretField::Password) if kind == VaultKind::ApiToken => "secret".into(),
        (None, field) => field.stored(),
    }
}

/// "Copy password", "Copy secret", "Copy note": the main secret's copy.
pub fn copy_main_key(kind: VaultKind) -> Option<Key> {
    match kind.main_secret()? {
        SecretField::Note => Some(Key::VaultCopyMainNote),
        _ if kind == VaultKind::ApiToken => Some(Key::VaultCopyMainSecret),
        _ => Some(Key::VaultCopyMainLogin),
    }
}

/// One secret row of an entry: its field, and the custom field's name
/// (a variable's name) when it is one.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SecretRow {
    pub field: SecretField,
    pub name: Option<String>,
    pub set: bool,
}

/// The entry's secret rows (Secrets region, Rows): the kind's listed ones
/// (set or not), then its optional ones once set, then the custom fields
/// marked secret.
pub fn secret_rows(e: &VaultEntry) -> Vec<SecretRow> {
    let mut out: Vec<SecretRow> = Vec::new();
    let push = |field: SecretField, out: &mut Vec<SecretRow>| {
        if !out.iter().any(|r| r.field == field) {
            let set = e.has(&field);
            out.push(SecretRow {
                field,
                name: None,
                set,
            });
        }
    };
    for field in e.kind.listed_secrets() {
        push(field.clone(), &mut out);
    }
    // A server reached over SSH lists its private key too.
    if over_ssh(e) {
        push(SecretField::PrivateKey, &mut out);
    }
    for field in [
        SecretField::Password,
        SecretField::Totp,
        SecretField::PrivateKey,
        SecretField::Passphrase,
        SecretField::File,
        SecretField::Note,
    ] {
        if e.has(&field) {
            push(field, &mut out);
        }
    }
    for f in e.fields.iter().filter(|f| f.secret) {
        out.push(SecretRow {
            field: SecretField::Custom(f.uuid.clone()),
            name: Some(f.name.clone()),
            set: e.has(&SecretField::Custom(f.uuid.clone())),
        });
    }
    out
}

/// The hosts a table row shows: a login's sites, a server's or a
/// database's host.
pub fn hosts(e: &VaultEntry) -> Vec<String> {
    if !e.sites.is_empty() {
        return e.sites.iter().map(|s| site_label(s).to_owned()).collect();
    }
    e.prop(acta_core::vault::PROP_HOST)
        .and_then(|f| f.value.clone())
        .into_iter()
        .collect()
}

/// "alexandre \u{b7} github.com": the username and the first host.
pub fn details(e: &VaultEntry) -> String {
    [e.username.clone(), hosts(e).into_iter().next()]
        .into_iter()
        .flatten()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" \u{b7} ")
}

/// Whether the search `query` finds the entry: its title, username,
/// sites and public fields (names and values), never a sealed value.
pub fn matches(e: &VaultEntry, query: &str) -> bool {
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return true;
    }
    let has = |s: &str| s.to_lowercase().contains(&q);
    has(&e.title)
        || e.username.as_deref().is_some_and(has)
        || e.sites.iter().any(|s| has(s))
        || e.fields
            .iter()
            .filter(|f| !FILE_FIELDS.contains(&f.name.as_str()))
            .any(|f| has(&f.name) || (!f.secret && f.value.as_deref().is_some_and(has)))
        || [FILE_NAME, CERT_SUBJECT, CERT_ISSUER]
            .iter()
            .any(|name| e.file_field(name).is_some_and(has))
}

/// The local days before the entry's certificate ends, once they are few
/// enough to say (Certificate expiry); negative after it ended.
pub fn cert_days(e: &VaultEntry) -> Option<i64> {
    let ends = crate::when::local(e.cert_ends()?).day_number();
    let days = ends - crate::when::now().day_number();
    (days <= acta_core::store::CERT_DAYS).then_some(days)
}

/// "in 12 days", "today", "expired 3 days ago".
pub fn cert_words(locale: Locale, days: i64) -> String {
    let n = [("n", Arg::Count(days.unsigned_abs()))];
    match days {
        0 => text(locale, Key::VaultCertToday),
        1.. => tr(locale, Key::VaultCertInDays, &n),
        _ => tr(locale, Key::VaultCertExpiredAgo, &n),
    }
}

/// The Vault page's groups (Groups): on a project's page the project,
/// then its epics with entries, then All projects; on the all-projects
/// page All projects first, then each project and its epics. Inside a
/// group, by title.
pub fn groups<'a>(
    entries: &'a [VaultEntry],
    scope: Option<ProjectId>,
    projects: &[ProjectTree],
) -> Vec<(ContactLevel, Vec<&'a VaultEntry>)> {
    let mut levels: Vec<ContactLevel> = Vec::new();
    let tree_levels = |p: &ProjectTree, out: &mut Vec<ContactLevel>| {
        out.push(ContactLevel::Project(p.project.id));
        for (epic, _) in &p.epics {
            out.push(ContactLevel::Epic(p.project.id, epic.id));
        }
    };
    match scope {
        Some(id) => {
            if let Some(p) = projects.iter().find(|t| t.project.id == id) {
                tree_levels(p, &mut levels);
            } else {
                levels.push(ContactLevel::Project(id));
            }
            levels.push(ContactLevel::All);
        }
        None => {
            levels.push(ContactLevel::All);
            for p in projects {
                tree_levels(p, &mut levels);
            }
        }
    }
    let mut out: Vec<(ContactLevel, Vec<&VaultEntry>)> = Vec::new();
    for level in levels {
        let mut rows: Vec<&VaultEntry> = entries.iter().filter(|e| e.level == level).collect();
        if rows.is_empty() {
            continue;
        }
        rows.sort_by_key(|e| (e.title.to_lowercase(), e.id.0));
        out.push((level, rows));
    }
    // Entries of a level the tree no longer has (a project not loaded):
    // last, so nothing is ever hidden.
    let shown: usize = out.iter().map(|(_, r)| r.len()).sum();
    if shown < entries.len() {
        let mut rest: Vec<&VaultEntry> = entries
            .iter()
            .filter(|e| !out.iter().any(|(l, _)| *l == e.level))
            .collect();
        rest.sort_by_key(|e| (e.title.to_lowercase(), e.id.0));
        if let Some(first) = rest.first() {
            out.push((first.level, rest));
        }
    }
    out
}

/// A one-time code read as "123 456" (or "1234 5678").
pub fn code_groups(code: &str) -> String {
    let n = code.chars().count();
    let half = if n == 8 { 4 } else { n / 2 };
    if n < 6 {
        return code.to_owned();
    }
    let (a, b) = code.split_at(code.char_indices().nth(half).map_or(code.len(), |(i, _)| i));
    format!("{a} {b}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use acta_core::model::{Author, Stamp, VaultEntryId};
    use acta_core::vault::{SecretState, VaultAccess, VaultField};

    fn entry(id: i64, title: &str, kind: VaultKind, level: ContactLevel) -> VaultEntry {
        VaultEntry {
            id: VaultEntryId(id),
            stamp: Stamp {
                uuid: format!("u{id}"),
                created_at: 0,
                updated_at: 0,
                updated_by: Author::Human,
                deleted_at: None,
                deleted_by: None,
            },
            level,
            title: title.into(),
            kind,
            username: None,
            sites: Vec::new(),
            access: VaultAccess::default(),
            last_used_at: None,
            last_used_by: None,
            created_by: Author::Human,
            fields: Vec::new(),
            secrets: Vec::new(),
        }
    }

    #[test]
    fn an_api_key_names_its_password_secret() {
        assert_eq!(
            field_key(VaultKind::ApiToken, &SecretField::Password),
            Some(Key::VaultFieldSecret)
        );
        assert_eq!(
            field_key(VaultKind::Login, &SecretField::Password),
            Some(Key::VaultFieldPassword)
        );
        assert_eq!(copy_main_key(VaultKind::EnvVars), None);
        assert_eq!(
            copy_main_key(VaultKind::SecretNote),
            Some(Key::VaultCopyMainNote)
        );
    }

    #[test]
    fn secret_rows_list_the_template_then_what_is_set() {
        let mut e = entry(1, "Client web server", VaultKind::Server, ContactLevel::All);
        let rows = secret_rows(&e);
        assert_eq!(
            rows.iter().map(|r| r.field.clone()).collect::<Vec<_>>(),
            vec![SecretField::Password, SecretField::PrivateKey]
        );
        assert!(rows.iter().all(|r| !r.set));
        e.secrets.push(SecretState {
            field: SecretField::Note,
            from_backup: false,
        });
        e.fields.push(VaultField {
            uuid: "u1".into(),
            name: "Security answer".into(),
            secret: true,
            value: None,
        });
        e.fields.push(VaultField {
            uuid: "u2".into(),
            name: PROP_PROTOCOL.into(),
            secret: false,
            value: Some("rdp".into()),
        });
        let rows = secret_rows(&e);
        assert_eq!(
            rows.iter().map(|r| r.field.clone()).collect::<Vec<_>>(),
            vec![
                SecretField::Password,
                SecretField::Note,
                SecretField::Custom("u1".into())
            ]
        );
        assert_eq!(rows[2].name.as_deref(), Some("Security answer"));
    }

    #[test]
    fn the_search_reads_public_fields_only() {
        let mut e = entry(1, "GitHub", VaultKind::Login, ContactLevel::All);
        e.username = Some("alexandre".into());
        e.sites = vec!["https://github.com".into()];
        assert!(matches(&e, "git"));
        assert!(matches(&e, "ALEX"));
        assert!(matches(&e, ""));
        assert!(!matches(&e, "password"));
        assert_eq!(hosts(&e), vec!["github.com".to_owned()]);
    }

    #[test]
    fn groups_follow_the_page_and_sort_by_title() {
        use acta_core::model::ProjectId;
        let p = ProjectId(1);
        let entries = vec![
            entry(1, "zeta", VaultKind::Login, ContactLevel::All),
            entry(2, "Beta", VaultKind::Login, ContactLevel::Project(p)),
            entry(3, "alpha", VaultKind::Login, ContactLevel::All),
        ];
        let all = groups(&entries, None, &[]);
        assert_eq!(all[0].0, ContactLevel::All);
        assert_eq!(
            all[0]
                .1
                .iter()
                .map(|e| e.title.as_str())
                .collect::<Vec<_>>(),
            vec!["alpha", "zeta"]
        );
        // The project of no loaded tree still shows, last.
        assert_eq!(all[1].0, ContactLevel::Project(p));
        let mine = groups(&entries, Some(p), &[]);
        assert_eq!(mine[0].0, ContactLevel::Project(p));
        assert_eq!(mine[1].0, ContactLevel::All);
    }

    #[test]
    fn a_code_reads_in_two_groups() {
        assert_eq!(code_groups("123456"), "123 456");
        assert_eq!(code_groups("12345678"), "1234 5678");
    }
}
