//! The vault (ADR 0018): passwords, tokens and notes that Claude Code can
//! use without reading.
//!
//! An entry's public fields (title, kind, username, sites, public custom
//! fields, the Claude Code access policy) live in the encrypted database
//! like any record, readable while the vault is locked; the store's
//! `vault_*` methods read and write them. Its sealed fields (password,
//! one-time code seed, secret note, secret custom fields) are stored
//! sealed under the vault key `VK` (`crypto.rs`), which only the master
//! password, the recovery key or Windows Hello unwraps (`recovery.rs`,
//! `unlocked.rs`).
//!
//! Every way to a sealed value goes through an [`UnlockedVault`], and the
//! only ways to one are the master password ([`UnlockedVault::unlock`],
//! [`UnlockedVault::create`]), the recovery key and Windows Hello's
//! signature. The app holds it; the CLI and the MCP server
//! never make one (ADR 0018, 3 and 4): no store method returns a sealed
//! value, and backups copy sealed fields as they are stored.

mod backup;
pub(crate) mod crypto;
mod env;
pub mod file;
mod generator;
mod names;
mod recovery;
mod site;
mod totp;
mod unlocked;

pub use backup::{BackupKey, VaultImported};
pub use env::{ENV_MAX, EnvRead, parse_env};
pub use generator::{
    CharSets, GenStrength, Generator, LENGTH_DEFAULT, LENGTH_MAX, LENGTH_MIN, Separator,
    WORDS_DEFAULT, WORDS_MAX, WORDS_MIN, gen_strength,
};
pub use names::{Named, secret_name};
pub use recovery::{
    RECOVERY_WORDS, RecoveryError, RecoveryInput, RecoveryKey, RecoveryWords, check_recovery_input,
    file_holds_key, lines_form, parse_recovery_input,
};
pub use site::{SITES_MAX, normalise_site, site_label, site_matches};
pub use totp::{Totp, TotpAlgorithm, TotpCode, parse_totp};
pub use unlocked::{HelloSignature, UnlockedVault, hello_challenge, new_vault_uuid};

use age::secrecy::{ExposeSecret, SecretString};
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::model::{Author, ContactLevel, Stamp, VaultEntryId};
use crate::store::Strength;

/// The shortest master password, in characters (ADR 0018, 2).
pub const MIN_MASTER_PASSWORD_CHARS: usize = 12;
/// The longest title of an entry, in characters.
pub const TITLE_MAX: usize = 120;
/// The longest username, in characters.
pub const USERNAME_MAX: usize = 200;
/// The longest custom field name, in characters.
pub const FIELD_NAME_MAX: usize = 40;
/// The longest public custom field value, in characters.
pub const FIELD_VALUE_MAX: usize = 500;
/// The SSH public key of a server, at most.
pub const PUBLIC_KEY_MAX: usize = 4096;
/// The most custom fields an entry holds; an Environment variables entry
/// holds [`ENV_MAX`] variables, and a template's own public rows do not
/// count.
pub const FIELDS_MAX: usize = 20;
/// The largest sealed value, in bytes (a long note or a key file).
pub const SECRET_MAX_BYTES: usize = 64 * 1024;

/// A secret value in memory: a password, a token, a note, a one-time code.
/// Wiped when dropped; its `Debug` shows nothing and it has no `Display`,
/// so it never reaches a log or an error by accident.
pub struct SecretValue(Zeroizing<String>);

impl SecretValue {
    pub fn new(text: String) -> SecretValue {
        SecretValue(Zeroizing::new(text))
    }

    /// The value itself, for the one place that uses it (the clipboard,
    /// the reveal, a fill).
    pub fn expose(&self) -> &str {
        &self.0
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
}

impl From<String> for SecretValue {
    fn from(text: String) -> Self {
        SecretValue::new(text)
    }
}

impl std::fmt::Debug for SecretValue {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("SecretValue(..)")
    }
}

/// The master password, wiped when dropped. Its `Debug` shows nothing.
pub struct MasterPassword(SecretString);

impl MasterPassword {
    pub fn new(text: String) -> MasterPassword {
        MasterPassword(SecretString::from(text))
    }

    /// Its length in characters.
    pub fn chars(&self) -> usize {
        self.0.expose_secret().chars().count()
    }

    /// Whether the two are the same text (the "repeat" check).
    pub fn same_as(&self, other: &MasterPassword) -> bool {
        self.0.expose_secret() == other.0.expose_secret()
    }

    /// The strength line shown while it is typed.
    pub fn strength(&self) -> Strength {
        master_password_strength(self.0.expose_secret())
    }

    pub(crate) fn secret(&self) -> &SecretString {
        &self.0
    }
}

impl From<String> for MasterPassword {
    fn from(text: String) -> Self {
        MasterPassword::new(text)
    }
}

impl std::fmt::Debug for MasterPassword {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("MasterPassword(..)")
    }
}

/// The backup's estimate (`store::strength`), with the vault's minimum of
/// [`MIN_MASTER_PASSWORD_CHARS`].
pub fn master_password_strength(text: &str) -> Strength {
    if text.chars().count() < MIN_MASTER_PASSWORD_CHARS {
        Strength::TooShort
    } else {
        crate::store::strength(text)
    }
}

/// What an entry is (ADR 0018, 1). Changing it relabels the secrets and
/// keeps every value: a login's password is a token's token.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VaultKind {
    Login,
    /// An API key; stored as `api_token`, its `password` field read as
    /// its secret (components-vault.md 5, Kinds).
    ApiToken,
    Server,
    Database,
    /// A `.env` set: one secret custom field per variable. `env` in the
    /// database and in backups.
    #[serde(rename = "env")]
    EnvVars,
    /// A certificate or any file, sealed whole.
    Certificate,
    SecretNote,
}

impl VaultKind {
    /// In the order of the Kind menu.
    pub const ALL: [VaultKind; 7] = [
        VaultKind::Login,
        VaultKind::ApiToken,
        VaultKind::Server,
        VaultKind::Database,
        VaultKind::EnvVars,
        VaultKind::Certificate,
        VaultKind::SecretNote,
    ];

    /// The secret `Mod+C` and "Copy ..." copy; `None` for a `.env` set
    /// and a file.
    pub fn main_secret(self) -> Option<SecretField> {
        match self {
            VaultKind::Login | VaultKind::ApiToken | VaultKind::Server | VaultKind::Database => {
                Some(SecretField::Password)
            }
            VaultKind::SecretNote => Some(SecretField::Note),
            VaultKind::EnvVars | VaultKind::Certificate => None,
        }
    }

    /// Whether it has a username row.
    pub fn has_username(self) -> bool {
        matches!(
            self,
            VaultKind::Login | VaultKind::Server | VaultKind::Database
        )
    }

    /// Whether its password comes from the generator.
    pub fn generated(self) -> bool {
        matches!(
            self,
            VaultKind::Login | VaultKind::Server | VaultKind::Database
        )
    }

    /// Its listed public rows other than Username and Sites, by their
    /// names for Claude Code (stored as public fields of those names).
    pub fn listed_props(self) -> &'static [&'static str] {
        match self {
            VaultKind::Server => &[PROP_PROTOCOL, PROP_HOST, PROP_PORT],
            VaultKind::Database => &[PROP_ENGINE, PROP_HOST, PROP_PORT, PROP_DATABASE],
            _ => &[],
        }
    }

    /// Its optional public rows, added with a chip.
    pub fn optional_props(self) -> &'static [&'static str] {
        match self {
            VaultKind::ApiToken => &[PROP_KEY_ID, PROP_TENANT],
            VaultKind::Server => &[PROP_SSH_PUBLIC_KEY],
            _ => &[],
        }
    }

    /// Its listed secret rows (unset ones read "Not set").
    pub fn listed_secrets(self) -> &'static [SecretField] {
        match self {
            VaultKind::Login | VaultKind::ApiToken | VaultKind::Database => {
                &[SecretField::Password]
            }
            VaultKind::Server => &[SecretField::Password],
            VaultKind::Certificate => &[SecretField::File],
            VaultKind::SecretNote => &[SecretField::Note],
            VaultKind::EnvVars => &[],
        }
    }

    /// Whether its sites are labelled Sites (a login) or Hosts.
    pub fn has_sites(self) -> bool {
        matches!(
            self,
            VaultKind::Login | VaultKind::ApiToken | VaultKind::Certificate
        )
    }
}

/// The names of the public rows the templates store as fields
/// (components-vault.md 5, Names for Claude Code). A custom field never
/// takes one.
pub const PROP_PROTOCOL: &str = "protocol";
pub const PROP_HOST: &str = "host";
pub const PROP_PORT: &str = "port";
pub const PROP_DATABASE: &str = "database";
pub const PROP_ENGINE: &str = "engine";
pub const PROP_KEY_ID: &str = "key_id";
pub const PROP_TENANT: &str = "tenant";
pub const PROP_SSH_PUBLIC_KEY: &str = "ssh_public_key";

/// Every name a custom field cannot take, compared without case.
pub const BUILTIN_NAMES: [&str; 18] = [
    "password",
    "totp",
    "secret",
    "private_key",
    "passphrase",
    "file",
    "note",
    "username",
    "sites",
    PROP_KEY_ID,
    PROP_TENANT,
    PROP_HOST,
    PROP_PORT,
    PROP_DATABASE,
    PROP_ENGINE,
    PROP_PROTOCOL,
    PROP_SSH_PUBLIC_KEY,
    "hosts",
];

/// Whether `name` is one of [`BUILTIN_NAMES`].
pub fn is_builtin_name(name: &str) -> bool {
    if file::FILE_FIELDS.contains(&name) {
        return true;
    }
    BUILTIN_NAMES.iter().any(|b| b.eq_ignore_ascii_case(name))
}

/// A custom field's name for Claude Code: every run of characters other
/// than ASCII letters, digits and `_` becomes one `_`, case kept.
pub fn ref_name(name: &str) -> String {
    let mut out = String::with_capacity(name.len());
    let mut run = false;
    for c in name.trim().chars() {
        let keep = c.is_ascii_alphanumeric() || c == '_';
        if keep {
            out.push(c);
        } else if !run {
            out.push('_');
        }
        run = !keep;
    }
    out
}

/// Why a custom field cannot take a name; each holds the name for Claude
/// Code to show.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum FieldNameProblem {
    Builtin(String),
    Taken(String),
}

/// The default port of a server's protocol or a database's engine,
/// shown while the port is empty.
pub fn default_port(kind: VaultKind, protocol_or_engine: Option<&str>) -> Option<u16> {
    match (kind, protocol_or_engine.unwrap_or("")) {
        (VaultKind::Server, "rdp") => Some(3389),
        (VaultKind::Server, "other") => None,
        (VaultKind::Server, _) => Some(22),
        (VaultKind::Database, "mysql") => Some(3306),
        (VaultKind::Database, "sqlserver") => Some(1433),
        (VaultKind::Database, "oracle") => Some(1521),
        (VaultKind::Database, "mongodb") => Some(27017),
        (VaultKind::Database, _) => Some(5432),
        _ => None,
    }
}

/// A sealed field of an entry. The stored name is part of the seal's
/// associated data, so it never changes: a custom field is named by its
/// uuid, not by its label.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub enum SecretField {
    /// A login's password, an API token's token.
    Password,
    /// The one-time code seed, as an `otpauth://` URI.
    Totp,
    /// A secret note (the note of a secret note, or of a login or token).
    Note,
    /// A server's or a certificate's private key (PEM or OpenSSH).
    PrivateKey,
    /// The passphrase of a private key.
    Passphrase,
    /// A certificate or file entry's file, sealed whole.
    File,
    /// A custom field marked secret, by its uuid.
    Custom(String),
}

impl SecretField {
    pub fn stored(&self) -> String {
        match self {
            SecretField::Password => "password".into(),
            SecretField::Totp => "totp".into(),
            SecretField::Note => "note".into(),
            SecretField::PrivateKey => "private_key".into(),
            SecretField::Passphrase => "passphrase".into(),
            SecretField::File => "file".into(),
            SecretField::Custom(uuid) => format!("field:{uuid}"),
        }
    }

    pub(crate) fn from_stored(text: &str) -> Option<SecretField> {
        match text {
            "password" => Some(SecretField::Password),
            "totp" => Some(SecretField::Totp),
            "note" => Some(SecretField::Note),
            "private_key" => Some(SecretField::PrivateKey),
            "passphrase" => Some(SecretField::Passphrase),
            "file" => Some(SecretField::File),
            _ => text
                .strip_prefix("field:")
                .filter(|u| !u.is_empty())
                .map(|u| SecretField::Custom(u.to_owned())),
        }
    }
}

/// What Claude Code may do with an entry (ADR 0018, 4).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum VaultUse {
    /// `fill_credential`.
    SignIn,
    /// `vault_http`.
    Http,
    /// `vault_run`.
    Run,
}

impl VaultKind {
    /// The uses the kind offers (components-vault.md 5, Claude Code access
    /// by kind). None for a secret note: it cannot be shared.
    pub fn uses(self) -> &'static [VaultUse] {
        match self {
            VaultKind::Login => &[VaultUse::SignIn, VaultUse::Http, VaultUse::Run],
            VaultKind::ApiToken | VaultKind::Certificate => &[VaultUse::Http, VaultUse::Run],
            VaultKind::Server | VaultKind::Database | VaultKind::EnvVars => &[VaultUse::Run],
            VaultKind::SecretNote => &[],
        }
    }
}

/// How Claude Code is asked before a use (ADR 0018, 5).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VaultAsk {
    EachTime,
    #[default]
    Session,
}

/// An entry's Claude Code access policy (ADR 0018, 5). Set by the human
/// only; stored from stage 1, used from stage 2. Kept when access is
/// turned off, for the next on.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct VaultAccess {
    /// Access On: Claude Code may see the entry and ask for the uses below.
    pub on: bool,
    pub sign_in: bool,
    pub http: bool,
    pub run: bool,
    /// The HTTPS hosts, normalised as sites; `None` follows the sites.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub http_hosts: Option<Vec<String>>,
    pub ask: VaultAsk,
}

impl VaultAccess {
    /// The policy for an entry that became a `kind`: the uses it does not
    /// offer unchecked, and off for a kind that cannot be shared.
    pub fn for_kind(&self, kind: VaultKind) -> VaultAccess {
        let offers = |what| kind.uses().contains(&what);
        VaultAccess {
            on: self.on && !kind.uses().is_empty(),
            sign_in: self.sign_in && offers(VaultUse::SignIn),
            http: self.http && offers(VaultUse::Http),
            run: self.run && offers(VaultUse::Run),
            http_hosts: self.http_hosts.clone(),
            ask: self.ask,
        }
    }

    /// Whether the use is checked, access on or not.
    pub fn allows(&self, what: VaultUse) -> bool {
        match what {
            VaultUse::SignIn => self.sign_in,
            VaultUse::Http => self.http,
            VaultUse::Run => self.run,
        }
    }
}

/// What an activity line records (ADR 0018, 5, Audit).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VaultAction {
    SignIn,
    Http,
    Run,
    AccessOn,
    AccessOff,
    UsesChanged,
    AskChanged,
    HostsChanged,
    /// Written by a newer build.
    #[serde(other)]
    Unknown,
}

/// How a request of Claude Code ended.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VaultOutcome {
    Allowed,
    AllowedSession,
    AllowedEarlier,
    Denied,
    TimedOut,
    Cancelled,
    WrongSite,
    /// Refused before anyone was asked, or after: the use is not allowed,
    /// the value is missing, the field or the page is not right.
    Refused,
    /// Allowed, then failed on the way.
    Failed,
    /// Typed, but the field did not take it: it may have gone elsewhere.
    Unconfirmed,
    /// Written by a newer build.
    #[serde(other)]
    Unknown,
}

/// One line of an entry's activity. Never a value.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct VaultActivity {
    pub uuid: String,
    pub at: i64,
    /// Claude Code for a request, the human for a change of access.
    pub actor: Author,
    pub action: VaultAction,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub outcome: Option<VaultOutcome>,
    /// The Claude Code session id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session: Option<String>,
    /// The uuid of the session's page (its focus record or project).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page: Option<String>,
    /// The session's instance number on its page ("Claude 2").
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub instance: Option<i64>,
    /// The site, the method and URL without query, or the command line.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<String>,
}

/// A new activity line; the store gives it its uuid.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NewVaultActivity {
    pub at: i64,
    pub actor: Author,
    pub action: VaultAction,
    pub outcome: Option<VaultOutcome>,
    pub session: Option<String>,
    pub page: Option<String>,
    pub instance: Option<i64>,
    pub target: Option<String>,
}

/// A custom field. A secret one has no value here: it is sealed.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VaultField {
    pub uuid: String,
    pub name: String,
    pub secret: bool,
    /// The value of a public field.
    pub value: Option<String>,
}

/// A sealed field that is set, and whether it waits for a backup's master
/// password (sealed under another vault's key, ADR 0018, 9).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SecretState {
    pub field: SecretField,
    pub from_backup: bool,
}

/// An entry's public fields, and which sealed fields are set. Nothing in
/// it is a sealed value.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VaultEntry {
    pub id: VaultEntryId,
    pub stamp: Stamp,
    pub level: ContactLevel,
    pub title: String,
    pub kind: VaultKind,
    pub username: Option<String>,
    /// Normalised origins (`https://github.com`, `https://*.example.com`).
    pub sites: Vec<String>,
    pub access: VaultAccess,
    pub last_used_at: Option<i64>,
    pub last_used_by: Option<Author>,
    pub created_by: Author,
    pub fields: Vec<VaultField>,
    pub secrets: Vec<SecretState>,
}

impl VaultEntry {
    /// A template's public row stored as a field (`host`, `port`...).
    pub fn prop(&self, name: &str) -> Option<&VaultField> {
        self.fields.iter().find(|f| !f.secret && f.name == name)
    }

    /// A public field the entry's file filled (`file::FILE_FIELDS`).
    pub fn file_field(&self, name: &str) -> Option<&str> {
        self.prop(name)?.value.as_deref()
    }

    /// What the entry's file is, once it has one.
    pub fn file_type(&self) -> Option<file::FileType> {
        self.file_field(file::FILE_TYPE)
            .map(file::FileType::from_stored)
    }

    /// When the certificate it holds ends (milliseconds since 1970); only
    /// a Certificate or file entry is watched.
    pub fn cert_ends(&self) -> Option<i64> {
        if self.kind != VaultKind::Certificate {
            return None;
        }
        self.file_field(file::CERT_VALID_UNTIL)?.parse().ok()
    }

    /// The custom fields: those whose name no template keeps.
    pub fn custom_fields(&self) -> impl Iterator<Item = &VaultField> {
        self.fields.iter().filter(|f| !is_builtin_name(&f.name))
    }

    /// Whether a custom field may be named `name` (`renamed`: the field
    /// that takes it): neither a name Acta keeps nor another field's,
    /// compared as Claude Code writes them, without case.
    pub fn check_field_name(
        &self,
        name: &str,
        renamed: Option<&str>,
    ) -> std::result::Result<(), FieldNameProblem> {
        let wanted = ref_name(name);
        if is_builtin_name(&wanted) || is_builtin_name(name.trim()) {
            return Err(FieldNameProblem::Builtin(wanted));
        }
        let taken = self
            .custom_fields()
            .filter(|f| Some(f.uuid.as_str()) != renamed)
            .map(|f| ref_name(&f.name))
            .find(|n| n.eq_ignore_ascii_case(&wanted));
        match taken {
            Some(name) => Err(FieldNameProblem::Taken(name)),
            None => Ok(()),
        }
    }

    /// Whether one more custom field (or variable) fits.
    pub fn field_room(&self) -> bool {
        let max = if self.kind == VaultKind::EnvVars {
            ENV_MAX
        } else {
            FIELDS_MAX
        };
        self.custom_fields().count() < max
    }

    /// Whether the sealed field is set.
    pub fn has(&self, field: &SecretField) -> bool {
        self.secrets.iter().any(|s| &s.field == field)
    }

    /// "Locked: from a backup": some of its secrets wait for that backup's
    /// master password. Claude Code does not see such an entry.
    pub fn from_backup(&self) -> bool {
        self.secrets.iter().any(|s| s.from_backup)
    }

    /// Whether Claude Code may know the entry exists (ADR 0018, 5): access
    /// On, and no secret waiting for a backup's master password. A secret
    /// note is never shared. Every other entry is "not found" to every tool.
    pub fn shared_with_claude_code(&self) -> bool {
        self.access.on && !self.from_backup() && !self.kind.uses().is_empty()
    }

    /// Whether Claude Code may ask for this use of it: shared, the use
    /// checked, and one its kind offers (a login turned into a database
    /// keeps its settings, not its sign-in).
    pub fn allows(&self, what: VaultUse) -> bool {
        self.shared_with_claude_code()
            && self.access.allows(what)
            && self.kind.uses().contains(&what)
    }
}

/// A change of an entry's public fields; `None` keeps the current value.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct VaultEntryPatch {
    pub title: Option<String>,
    pub kind: Option<VaultKind>,
    /// `Some(None)` removes the username.
    pub username: Option<Option<String>>,
    /// The whole list, normalised on save; duplicates dropped.
    pub sites: Option<Vec<String>>,
}

/// The vault of this database.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VaultInfo {
    pub uuid: String,
    pub created_at: i64,
    /// When the current master password wrap was made ("Changed 15 Dec
    /// 2026"); `None` for a vault made on Windows, which has none.
    pub password_changed_at: Option<i64>,
    /// When the current recovery key was made ("Made 15 Dec 2026");
    /// `None` until the vault has one (made on macOS or Linux).
    pub recovery_made_at: Option<i64>,
    /// Whether Windows Hello unlocks the vault on this computer.
    pub hello: bool,
    /// Live entries.
    pub entries: i64,
}

/// Another vault's key that came with a backup, and the entries waiting
/// for its master password (the backup step of the unlock dialog).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ForeignKey {
    /// The other vault's uuid, which names its key.
    pub key_id: String,
    pub imported_at: i64,
    /// Entries (live or trashed) with a secret sealed under it.
    pub entries: i64,
    /// What opens it: the passphrase of the backup it came with (made
    /// while that vault was unlocked), that vault's recovery key, its
    /// master password.
    pub passphrase: bool,
    pub recovery: bool,
    pub password: bool,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn secret_types_never_show_their_value() {
        let v = SecretValue::new("hunter2-Alexandre".into());
        let m = MasterPassword::new("correct horse battery staple".into());
        let shown = format!("{v:?} {m:?} {:#?}", (&v, &m));
        assert!(!shown.contains("hunter2"));
        assert!(!shown.contains("horse"));
        assert_eq!(v.expose(), "hunter2-Alexandre");
    }

    #[test]
    fn master_password_rules() {
        assert_eq!(master_password_strength("short"), Strength::TooShort);
        assert_eq!(master_password_strength("elevenchars"), Strength::TooShort);
        assert_ne!(master_password_strength("twelve chars"), Strength::TooShort);
        assert_eq!(
            MasterPassword::new("violet anchor pebble trumpet".into()).strength(),
            Strength::Strong
        );
        let a = MasterPassword::new("violet anchor pebble".into());
        assert_eq!(a.chars(), 20);
        assert!(a.same_as(&MasterPassword::new("violet anchor pebble".into())));
        assert!(!a.same_as(&MasterPassword::new("violet anchor pebbl".into())));
    }

    /// ADR 0018, 3 and 4: the CLI and the MCP server (both in acta-cli)
    /// never unlock the vault, so nothing they run can return a sealed
    /// value. A structural check for the reviewer, not a boundary.
    #[test]
    fn the_cli_and_the_mcp_server_never_hold_an_unlocked_vault() {
        // Nor change who may use an entry or where (ADR 0018, 4 and 5):
        // the access policy and the sites (only a patch changes them) are
        // the person's, set in the app.
        const BANNED: [&str; 6] = [
            "UnlockedVault",
            "BackupKey",
            "import_backup",
            "set_vault_access",
            "update_vault_entry",
            "VaultEntryPatch",
        ];
        fn walk(dir: &std::path::Path, found: &mut Vec<(std::path::PathBuf, &'static str)>) {
            for entry in std::fs::read_dir(dir).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    walk(&path, found);
                } else if path.extension().is_some_and(|e| e == "rs") {
                    let text = std::fs::read_to_string(&path).unwrap();
                    for name in BANNED {
                        if text.contains(name) {
                            found.push((path.clone(), name));
                        }
                    }
                }
            }
        }
        let cli = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../acta-cli/src");
        let mut found = Vec::new();
        walk(&cli, &mut found);
        assert!(found.is_empty(), "{found:?}");
    }

    #[test]
    fn every_kind_has_its_template() {
        assert_eq!(VaultKind::ALL.len(), 7);
        for k in VaultKind::ALL {
            assert_eq!(VaultKind::parse(k.as_str()), Some(k));
        }
        assert_eq!(VaultKind::Login.main_secret(), Some(SecretField::Password));
        assert_eq!(VaultKind::EnvVars.main_secret(), None);
        assert_eq!(VaultKind::Certificate.main_secret(), None);
        assert_eq!(VaultKind::SecretNote.main_secret(), Some(SecretField::Note));
        assert!(VaultKind::Server.has_username() && !VaultKind::ApiToken.has_username());
        assert_eq!(default_port(VaultKind::Server, Some("rdp")), Some(3389));
        assert_eq!(default_port(VaultKind::Database, None), Some(5432));
        assert_eq!(default_port(VaultKind::Login, None), None);
        assert!(is_builtin_name("Password") && is_builtin_name("HOST"));
        assert!(!is_builtin_name("Security_answer"));
    }

    #[test]
    fn secret_field_names_round_trip() {
        for f in [
            SecretField::Password,
            SecretField::Totp,
            SecretField::Note,
            SecretField::PrivateKey,
            SecretField::Passphrase,
            SecretField::File,
            SecretField::Custom("019b2a9e-6c7f-7000-8000-000000000001".into()),
        ] {
            assert_eq!(SecretField::from_stored(&f.stored()), Some(f));
        }
        assert_eq!(SecretField::from_stored("field:"), None);
        assert_eq!(SecretField::from_stored("token"), None);
    }
}
