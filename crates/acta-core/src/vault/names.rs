//! The names by which Claude Code calls what an entry holds, as
//! `V-12.password` (components-vault.md 5, Names for Claude Code): the one
//! place that lists them and reads them back.

use super::{
    PROP_DATABASE, PROP_ENGINE, PROP_HOST, PROP_KEY_ID, PROP_PORT, PROP_PROTOCOL,
    PROP_SSH_PUBLIC_KEY, PROP_TENANT, SecretField, VaultEntry, VaultKind, file, ref_name,
};

/// What a name stands for in its entry.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Named {
    Username,
    /// A public field's value: a template's row or a custom field.
    Public(String),
    Secret(SecretField),
}

const PROPS: [&str; 8] = [
    PROP_PROTOCOL,
    PROP_ENGINE,
    PROP_HOST,
    PROP_PORT,
    PROP_DATABASE,
    PROP_KEY_ID,
    PROP_TENANT,
    PROP_SSH_PUBLIC_KEY,
];

const SECRETS: [SecretField; 6] = [
    SecretField::Password,
    SecretField::Totp,
    SecretField::PrivateKey,
    SecretField::Passphrase,
    SecretField::File,
    SecretField::Note,
];

/// A sealed field's name; an API key's value is its `secret`.
pub fn secret_name(kind: VaultKind, field: &SecretField) -> String {
    match field {
        SecretField::Password if kind == VaultKind::ApiToken => "secret".into(),
        field => field.stored(),
    }
}

impl VaultEntry {
    /// The names of what the entry holds now, the sealed ones first, each
    /// with what it stands for. A field with no value has no name.
    pub fn names(&self) -> Vec<(String, Named)> {
        let filled = |v: &Option<String>| v.as_deref().is_some_and(|v| !v.is_empty());
        let mut out: Vec<(String, Named)> = SECRETS
            .into_iter()
            .filter(|f| self.has(f))
            .map(|f| (secret_name(self.kind, &f), Named::Secret(f)))
            .collect();
        for f in self.custom_fields().filter(|f| f.secret) {
            let field = SecretField::Custom(f.uuid.clone());
            if self.has(&field) {
                out.push((ref_name(&f.name), Named::Secret(field)));
            }
        }
        if filled(&self.username) {
            out.push(("username".into(), Named::Username));
        }
        for name in PROPS {
            if let Some(f) = self.prop(name).filter(|f| filled(&f.value)) {
                out.push((name.into(), Named::Public(f.uuid.clone())));
            }
        }
        for f in self.custom_fields().filter(|f| !f.secret) {
            if filled(&f.value) {
                out.push((ref_name(&f.name), Named::Public(f.uuid.clone())));
            }
        }
        out
    }

    /// What `name` stands for: exact first, as a variable's name is written,
    /// then without case.
    pub fn named(&self, name: &str) -> Option<Named> {
        let names = self.names();
        names
            .iter()
            .find(|(n, _)| n == name)
            .or_else(|| names.iter().find(|(n, _)| n.eq_ignore_ascii_case(name)))
            .map(|(_, what)| what.clone())
    }

    /// A public name's value.
    pub fn public_value(&self, what: &Named) -> Option<&str> {
        match what {
            Named::Username => self.username.as_deref(),
            Named::Public(uuid) => self
                .fields
                .iter()
                .find(|f| !f.secret && &f.uuid == uuid)?
                .value
                .as_deref(),
            Named::Secret(_) => None,
        }
    }

    /// Whether the sealed field holds bytes that are not text: a command
    /// receives it in base64.
    pub fn is_binary(&self, field: &SecretField) -> bool {
        *field == SecretField::File && self.file_field(file::FILE_TEXT).is_none()
    }

    /// The name as `vault_list` and the approval bar say it: a binary file
    /// is "file (base64)".
    pub fn shown_name(&self, name: &str, what: &Named) -> String {
        match what {
            Named::Secret(f) if self.is_binary(f) => format!("{name} (base64)"),
            _ => name.to_owned(),
        }
    }
}
