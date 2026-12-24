//! The vault's public side (ADR 0018, 1): entries, their public fields,
//! custom fields, the Claude Code access policy and the activity, readable
//! and writable while the vault is locked. Nothing here returns or takes
//! a sealed value: those go through [`crate::vault::UnlockedVault`], which
//! uses the crate-internal helpers at the end of this file.
//!
//! The vault in backups (ADR 0018, 9) is here too: [`export_vault`] copies
//! the key records (never Windows Hello's) and sealed fields as they are
//! stored, so writing a backup never needs the vault unlocked; [`merge_vault`]
//! adopts, merges or adds another vault's key as foreign.

use std::collections::HashMap;

use base64::Engine as _;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};

use super::exchange::{
    Action, ImportReport, XStamp, collect, count, decide, local_id, merged_deleted, opt_id, xstamp,
};
use super::people::check_level;
use super::{Store, new_uuid, stamp};
use crate::error::{Error, Result};
use crate::model::{
    Author, ContactLevel, EpicId, Owner, Page, PageReq, Place, ProjectId, TopicId, VaultEntryId,
};
use crate::time::now_ms;
use crate::vault::crypto::{WrapKind, wrap_kind};
use crate::vault::{
    BUILTIN_NAMES, ENV_MAX, FIELD_NAME_MAX, FIELD_VALUE_MAX, FIELDS_MAX, ForeignKey,
    NewVaultActivity, PROP_SSH_PUBLIC_KEY, PUBLIC_KEY_MAX, SITES_MAX, SecretField, SecretState,
    TITLE_MAX, USERNAME_MAX, VaultAccess, VaultAction, VaultActivity, VaultEntry, VaultEntryPatch,
    VaultField, VaultInfo, VaultKind, file, is_builtin_name, normalise_site,
};

/// An entry's own values at one moment, for the undo of an edit: a sealed
/// value is here as it is stored, never opened.
#[derive(Clone, PartialEq, Eq)]
pub struct VaultSnapshot {
    pub id: VaultEntryId,
    level: ContactLevel,
    title: String,
    kind: VaultKind,
    username: Option<String>,
    sites: Vec<String>,
    /// uuid, name, secret, public value, position.
    fields: Vec<(String, String, bool, Option<String>, i64)>,
    /// Field, the key that sealed it, the sealed bytes.
    secrets: Vec<(String, String, Vec<u8>)>,
}

impl std::fmt::Debug for VaultSnapshot {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "VaultSnapshot({})", self.id)
    }
}

const ENTRY_COLS: &str = "x.id, x.uuid, x.created_at, x.updated_at, x.updated_by, x.deleted_at, x.deleted_by,
    x.project_id, x.epic_id, x.title, x.kind, x.username, x.sites, x.access, x.use_sign_in, x.use_http,
    x.use_run, x.http_hosts, x.ask, x.last_used_at, x.last_used_by, x.created_by";

fn level_of(project: Option<i64>, epic: Option<i64>) -> ContactLevel {
    match (project, epic) {
        (Some(p), Some(e)) => ContactLevel::Epic(ProjectId(p), EpicId(e)),
        (Some(p), None) => ContactLevel::Project(ProjectId(p)),
        _ => ContactLevel::All,
    }
}

fn entry_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<VaultEntry> {
    let level = level_of(r.get(7)?, r.get(8)?);
    let sites: String = r.get(12)?;
    let hosts: Option<String> = r.get(17)?;
    Ok(VaultEntry {
        id: VaultEntryId(r.get(0)?),
        stamp: stamp(r, 1)?,
        level,
        title: r.get(9)?,
        kind: r.get(10)?,
        username: r.get(11)?,
        sites: serde_json::from_str(&sites).unwrap_or_default(),
        access: VaultAccess {
            on: r.get(13)?,
            sign_in: r.get(14)?,
            http: r.get(15)?,
            run: r.get(16)?,
            http_hosts: hosts.and_then(|h| serde_json::from_str(&h).ok()),
            ask: r.get(18)?,
        },
        last_used_at: r.get(19)?,
        last_used_by: r.get(20)?,
        created_by: r.get(21)?,
        fields: Vec::new(),
        secrets: Vec::new(),
    })
}

/// The uuid of this database's vault, if it has one.
pub(crate) fn vault_uuid(conn: &Connection) -> Result<Option<String>> {
    Ok(conn
        .query_row("SELECT uuid FROM vault WHERE id = 1", [], |r| r.get(0))
        .optional()?)
}

/// An entry with its custom fields and the states of its secrets.
fn read_entry(conn: &Connection, id: VaultEntryId, any: bool) -> Result<VaultEntry> {
    let live = if any { "" } else { " AND x.deleted_at IS NULL" };
    let mut e = conn
        .query_row(
            &format!("SELECT {ENTRY_COLS} FROM vault_entries x WHERE x.id = ?1{live}"),
            [id.0],
            entry_row,
        )
        .optional()?
        .ok_or_else(|| Error::NotFound(id.to_string()))?;
    fill(conn, std::slice::from_mut(&mut e))?;
    Ok(e)
}

/// Loads the custom fields and secret states of `entries`.
fn fill(conn: &Connection, entries: &mut [VaultEntry]) -> Result<()> {
    if entries.is_empty() {
        return Ok(());
    }
    let local = vault_uuid(conn)?.unwrap_or_default();
    let ids: Vec<String> = entries.iter().map(|e| e.id.0.to_string()).collect();
    let ids = ids.join(",");
    let mut by_id: HashMap<i64, usize> = HashMap::new();
    for (i, e) in entries.iter().enumerate() {
        by_id.insert(e.id.0, i);
    }
    let fields = collect(
        conn,
        &format!(
            "SELECT entry_id, uuid, name, secret, value FROM vault_fields
             WHERE entry_id IN ({ids}) ORDER BY entry_id, position, id"
        ),
        |r| {
            Ok((
                r.get::<_, i64>(0)?,
                VaultField {
                    uuid: r.get(1)?,
                    name: r.get(2)?,
                    secret: r.get(3)?,
                    value: r.get(4)?,
                },
            ))
        },
    )?;
    for (entry, f) in fields {
        entries[by_id[&entry]].fields.push(f);
    }
    let secrets = collect(
        conn,
        &format!(
            "SELECT entry_id, field, key_id FROM vault_secrets
             WHERE entry_id IN ({ids}) ORDER BY entry_id, field"
        ),
        |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        },
    )?;
    for (entry, field, key) in secrets {
        if let Some(field) = SecretField::from_stored(&field) {
            entries[by_id[&entry]].secrets.push(SecretState {
                field,
                from_backup: key != local,
            });
        }
    }
    Ok(())
}

fn title_arg(title: &str) -> Result<String> {
    let t = title.trim();
    if t.is_empty() {
        return Err(Error::Invalid("an entry needs a title".into()));
    }
    limit("a title", t, TITLE_MAX)?;
    Ok(t.to_owned())
}

fn limit(what: &str, text: &str, max: usize) -> Result<()> {
    let n = text.chars().count();
    if n > max {
        return Err(Error::Invalid(format!(
            "{what} is {n} chars; the limit is {max}. Shorten it."
        )));
    }
    Ok(())
}

fn username_arg(name: Option<&str>) -> Result<Option<String>> {
    let Some(n) = name.map(str::trim).filter(|n| !n.is_empty()) else {
        return Ok(None);
    };
    limit("a username", n, USERNAME_MAX)?;
    Ok(Some(n.to_owned()))
}

/// Normalised, duplicates dropped in order, at most [`SITES_MAX`].
fn sites_arg(sites: &[String]) -> Result<Vec<String>> {
    let mut out: Vec<String> = Vec::new();
    for s in sites {
        let s = normalise_site(s)?;
        if !out.contains(&s) {
            out.push(s);
        }
    }
    if out.len() > SITES_MAX {
        return Err(Error::Invalid(format!(
            "an entry holds at most {SITES_MAX} sites"
        )));
    }
    Ok(out)
}

pub(crate) fn field_name_arg(name: &str) -> Result<String> {
    let n = name.trim();
    if n.is_empty() {
        return Err(Error::Invalid("a field needs a name".into()));
    }
    limit("a field name", n, FIELD_NAME_MAX)?;
    Ok(n.to_owned())
}

pub(crate) fn field_value_arg(name: &str, value: &str) -> Result<String> {
    // An RSA public key alone is longer than a custom field may be.
    let max = match name {
        PROP_SSH_PUBLIC_KEY => PUBLIC_KEY_MAX,
        // A DER certificate grows by a third in PEM.
        file::FILE_CHAIN => file::FILE_MAX_BYTES * 3 / 2,
        n if file::FILE_FIELDS.contains(&n) => file::FILE_FIELD_MAX,
        _ => FIELD_VALUE_MAX,
    };
    limit("a field value", value, max)?;
    Ok(value.to_owned())
}

/// Marks an entry changed, inside the caller's transaction.
pub(crate) fn touch(conn: &Connection, id: i64, author: Author, now: i64) -> Result<()> {
    conn.execute(
        "UPDATE vault_entries SET updated_at = ?2, updated_by = ?3 WHERE id = ?1",
        params![id, now, author],
    )?;
    Ok(())
}

/// A live entry's uuid, inside the caller's transaction.
pub(crate) fn live_uuid(conn: &Connection, id: VaultEntryId) -> Result<String> {
    conn.query_row(
        "SELECT uuid FROM vault_entries WHERE id = ?1 AND deleted_at IS NULL",
        [id.0],
        |r| r.get(0),
    )
    .optional()?
    .ok_or_else(|| Error::NotFound(id.to_string()))
}

/// Adds a custom field, inside the caller's transaction; its uuid.
pub(crate) fn insert_field(
    conn: &Connection,
    entry: VaultEntryId,
    name: &str,
    secret: bool,
    value: Option<&str>,
) -> Result<String> {
    // A template's own public rows (host, port...) do not count.
    if !is_builtin_name(name) {
        let kind: VaultKind = conn.query_row(
            "SELECT kind FROM vault_entries WHERE id = ?1",
            [entry.0],
            |r| r.get(0),
        )?;
        let max = if kind == VaultKind::EnvVars {
            ENV_MAX
        } else {
            FIELDS_MAX
        };
        let names = conn
            .prepare("SELECT name FROM vault_fields WHERE entry_id = ?1")?
            .query_map([entry.0], |r| r.get(0))?
            .collect::<rusqlite::Result<Vec<String>>>()?;
        if names.iter().filter(|n| !is_builtin_name(n)).count() >= max {
            return Err(Error::Invalid(format!(
                "an entry holds at most {max} fields"
            )));
        }
    }
    let uuid = new_uuid();
    conn.execute(
        "INSERT INTO vault_fields (uuid, entry_id, name, secret, value, position)
         VALUES (?1, ?2, ?3, ?4, ?5,
                 (SELECT coalesce(max(position), 0) + 1 FROM vault_fields WHERE entry_id = ?2))",
        params![uuid, entry.0, name, secret, value],
    )?;
    Ok(uuid)
}

/// Removes an entry's file, inside the caller's transaction: its sealed
/// parts, the password that opened it and the fields read from it. A
/// password the person typed for something else stays.
pub(crate) fn remove_file(conn: &Connection, entry: VaultEntryId) -> Result<()> {
    let marked = |name: &str| -> Result<bool> {
        Ok(conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM vault_fields WHERE entry_id = ?1 AND name = ?2)",
            params![entry.0, name],
            |r| r.get(0),
        )?)
    };
    let mut parts = vec![SecretField::File];
    if marked(file::FILE_CHAIN)? {
        parts.push(SecretField::PrivateKey);
    }
    if marked(file::FILE_PASSWORD)? {
        parts.push(SecretField::Password);
    }
    for field in parts {
        conn.execute(
            "DELETE FROM vault_secrets WHERE entry_id = ?1 AND field = ?2",
            params![entry.0, field.stored()],
        )?;
    }
    for name in file::FILE_FIELDS {
        conn.execute(
            "DELETE FROM vault_fields WHERE entry_id = ?1 AND name = ?2 AND secret = 0",
            params![entry.0, name],
        )?;
    }
    Ok(())
}

/// A custom field of a live entry: whether it is secret, and its public
/// value.
pub(crate) fn read_field(
    conn: &Connection,
    entry: VaultEntryId,
    uuid: &str,
) -> Result<(bool, Option<String>)> {
    conn.query_row(
        "SELECT secret, value FROM vault_fields WHERE entry_id = ?1 AND uuid = ?2",
        params![entry.0, uuid],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()?
    .ok_or_else(|| Error::NotFound(format!("{entry} field")))
}

/// The key id and sealed bytes of a field, if set.
pub(crate) fn sealed(
    conn: &Connection,
    entry: VaultEntryId,
    field: &SecretField,
) -> Result<Option<(String, Vec<u8>)>> {
    Ok(conn
        .query_row(
            "SELECT key_id, sealed FROM vault_secrets WHERE entry_id = ?1 AND field = ?2",
            params![entry.0, field.stored()],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?)
}

/// Whether some secret of the entry is sealed under another vault's key.
pub(crate) fn has_foreign(conn: &Connection, entry: VaultEntryId, local: &str) -> Result<bool> {
    let n: i64 = conn.query_row(
        "SELECT count(*) FROM vault_secrets WHERE entry_id = ?1 AND key_id <> ?2",
        params![entry.0, local],
        |r| r.get(0),
    )?;
    Ok(n > 0)
}

/// How many of the file's entries have a value here under another vault's
/// key than `local`'s.
pub(crate) fn still_waiting(conn: &Connection, file: &XVault, local: &str) -> Result<i64> {
    let mut n = 0;
    for e in &file.entries {
        let id = VaultEntryId(local_id(conn, "vault_entries", &e.stamp.uuid)?);
        n += i64::from(has_foreign(conn, id, local)?);
    }
    Ok(n)
}

/// Removes entries and everything that only exists for them, for good.
pub(crate) fn erase_entries(conn: &Connection, ids: &str) -> Result<usize> {
    if ids.is_empty() {
        return Ok(0);
    }
    for table in ["vault_activity", "vault_fields", "vault_secrets"] {
        conn.execute(
            &format!("DELETE FROM {table} WHERE entry_id IN ({ids})"),
            [],
        )?;
    }
    Ok(conn.execute(
        &format!("DELETE FROM vault_entries WHERE id IN ({ids})"),
        [],
    )?)
}

fn json(list: &[String]) -> String {
    serde_json::to_string(list).unwrap_or_else(|_| "[]".into())
}

impl Store {
    // ---- the vault (ADR 0018) ----

    /// The vault, if this database has one.
    pub fn vault_info(&self) -> Result<Option<VaultInfo>> {
        let row: Option<(String, i64)> = self
            .conn
            .query_row("SELECT uuid, created_at FROM vault WHERE id = 1", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .optional()?;
        let Some((uuid, created_at)) = row else {
            return Ok(None);
        };
        let made = |kind: &str| -> Result<Option<i64>> {
            Ok(self.conn.query_row(
                "SELECT max(created_at) FROM vault_keys WHERE key_id = ?1 AND kind = ?2",
                params![uuid, kind],
                |r| r.get(0),
            )?)
        };
        let changed = made("password")?;
        let recovery = made("recovery")?;
        let hello = made("hello")?.is_some();
        let entries: i64 = self.conn.query_row(
            "SELECT count(*) FROM vault_entries WHERE deleted_at IS NULL",
            [],
            |r| r.get(0),
        )?;
        Ok(Some(VaultInfo {
            uuid,
            created_at,
            password_changed_at: changed,
            recovery_made_at: recovery,
            hello,
            entries,
        }))
    }

    /// The projects that hold a live entry, at the project or one of its
    /// epics: they show a Vault row in the tree (components-vault.md 5).
    pub fn vault_projects(&self) -> Result<Vec<ProjectId>> {
        collect(
            &self.conn,
            "SELECT DISTINCT project_id FROM vault_entries
             WHERE deleted_at IS NULL AND project_id IS NOT NULL ORDER BY 1",
            |r| Ok(ProjectId(r.get(0)?)),
        )
    }

    /// Other vaults' keys that came with backups, oldest import first,
    /// with the entries waiting for each.
    pub fn vault_foreign_keys(&self) -> Result<Vec<ForeignKey>> {
        let mut keys = collect(
            &self.conn,
            "SELECT k.key_id, min(coalesce(k.imported_at, k.created_at)),
                    (SELECT count(DISTINCT s.entry_id) FROM vault_secrets s WHERE s.key_id = k.key_id)
             FROM vault_keys k WHERE k.kind = 'foreign' GROUP BY k.key_id ORDER BY 2, 1",
            |r| {
                Ok(ForeignKey {
                    key_id: r.get(0)?,
                    imported_at: r.get(1)?,
                    entries: r.get(2)?,
                    passphrase: false,
                    recovery: false,
                    password: false,
                })
            },
        )?;
        let wraps = collect(
            &self.conn,
            "SELECT key_id, wrap FROM vault_keys WHERE kind = 'foreign'",
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?)),
        )?;
        for (key_id, wrap) in wraps {
            if let Some(k) = keys.iter_mut().find(|k| k.key_id == key_id) {
                match wrap_kind(&wrap) {
                    WrapKind::Password => k.password = true,
                    WrapKind::Recovery => k.recovery = true,
                    WrapKind::Passphrase => k.passphrase = true,
                }
            }
        }
        Ok(keys)
    }

    /// A new entry at `level`, with its title. The vault must exist; it
    /// need not be unlocked.
    pub fn create_vault_entry(
        &mut self,
        title: &str,
        kind: VaultKind,
        level: ContactLevel,
        author: Author,
    ) -> Result<VaultEntryId> {
        let title = title_arg(title)?;
        let tx = self.write()?;
        if vault_uuid(&tx)?.is_none() {
            return Err(Error::NoVault);
        }
        check_level(&tx, level)?;
        let now = now_ms();
        tx.execute(
            "INSERT INTO vault_entries (uuid, project_id, epic_id, title, kind, created_by,
                                        created_at, updated_at, updated_by)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7, ?6)",
            params![
                new_uuid(),
                level.project().map(|p| p.0),
                level.epic().map(|e| e.0),
                title,
                kind,
                author,
                now
            ],
        )?;
        let id = VaultEntryId(tx.last_insert_rowid());
        tx.commit()?;
        Ok(id)
    }

    /// A live entry.
    pub fn vault_entry(&self, id: VaultEntryId) -> Result<VaultEntry> {
        read_entry(&self.conn, id, false)
    }

    /// An entry, also when it is in the trash.
    pub fn vault_entry_any(&self, id: VaultEntryId) -> Result<VaultEntry> {
        read_entry(&self.conn, id, true)
    }

    /// The live entries of a Vault page: every one (`None`), or those of a
    /// project, its epics and all projects (`Some`). Nearest level first,
    /// then by title (the page sorts with the locale's collation).
    pub fn vault_entries(&self, project: Option<ProjectId>) -> Result<Vec<VaultEntry>> {
        let scope = match project {
            None => String::new(),
            Some(p) => format!(" AND (x.project_id IS NULL OR x.project_id = {})", p.0),
        };
        let mut rows = collect(
            &self.conn,
            &format!(
                "SELECT {ENTRY_COLS} FROM vault_entries x WHERE x.deleted_at IS NULL{scope}
                 ORDER BY x.title COLLATE NOCASE, x.id"
            ),
            entry_row,
        )?;
        rows.sort_by_key(|e| e.level.width());
        fill(&self.conn, &mut rows)?;
        Ok(rows)
    }

    /// The live entries a Claude Code session on `place` sees (ADR 0018,
    /// 1): those of all projects, of its project and of its epic; with no
    /// place (a session Acta cannot put on a page), those of all projects
    /// only. Whether access is On is the caller's to check
    /// ([`VaultEntry::shared_with_claude_code`]).
    pub fn vault_entries_seen_from(&self, place: Option<Place>) -> Result<Vec<VaultEntry>> {
        let mut rows = self.vault_entries(place.map(|p| p.project))?;
        rows.retain(|e| match place {
            Some(place) => crate::model::visible(e.level, place),
            None => e.level == ContactLevel::All,
        });
        Ok(rows)
    }

    /// Changes an entry's public fields.
    pub fn update_vault_entry(
        &mut self,
        id: VaultEntryId,
        patch: VaultEntryPatch,
        author: Author,
    ) -> Result<()> {
        let title = patch.title.as_deref().map(title_arg).transpose()?;
        let username = match &patch.username {
            Some(u) => Some(username_arg(u.as_deref())?),
            None => None,
        };
        let sites = patch.sites.as_deref().map(sites_arg).transpose()?;
        let tx = self.write()?;
        let cur = read_entry(&tx, id, false)?;
        tx.execute(
            "UPDATE vault_entries SET title = ?2, kind = ?3, username = ?4, sites = ?5,
                    updated_at = ?6, updated_by = ?7 WHERE id = ?1",
            params![
                id.0,
                title.unwrap_or(cur.title),
                patch.kind.unwrap_or(cur.kind),
                username.unwrap_or(cur.username),
                json(&sites.unwrap_or(cur.sites)),
                now_ms(),
                author
            ],
        )?;
        tx.commit()?;
        Ok(())
    }

    /// Sets an entry's Claude Code access policy (ADR 0018, 5): the human
    /// only, from the app. Each change is an activity line of the human's.
    pub fn set_vault_access(&mut self, id: VaultEntryId, access: &VaultAccess) -> Result<()> {
        let hosts = access.http_hosts.as_deref().map(sites_arg).transpose()?;
        if hosts.iter().flatten().any(|h| !h.starts_with("https://")) {
            return Err(Error::Invalid(
                "HTTPS requests go to https hosts only".into(),
            ));
        }
        let tx = self.write()?;
        let cur = read_entry(&tx, id, false)?;
        let now = now_ms();
        let mut changes = Vec::new();
        if access.on != cur.access.on {
            changes.push(if access.on {
                VaultAction::AccessOn
            } else {
                VaultAction::AccessOff
            });
        }
        if (access.sign_in, access.http, access.run)
            != (cur.access.sign_in, cur.access.http, cur.access.run)
        {
            changes.push(VaultAction::UsesChanged);
        }
        if access.ask != cur.access.ask {
            changes.push(VaultAction::AskChanged);
        }
        if hosts != cur.access.http_hosts {
            changes.push(VaultAction::HostsChanged);
        }
        if changes.is_empty() {
            return Ok(());
        }
        tx.execute(
            "UPDATE vault_entries SET access = ?2, use_sign_in = ?3, use_http = ?4, use_run = ?5,
                    http_hosts = ?6, ask = ?7, updated_at = ?8, updated_by = 'human' WHERE id = ?1",
            params![
                id.0,
                access.on,
                access.sign_in,
                access.http,
                access.run,
                hosts.as_deref().map(json),
                access.ask,
                now
            ],
        )?;
        for action in changes {
            insert_activity(
                &tx,
                id,
                &NewVaultActivity {
                    at: now,
                    actor: Author::Human,
                    action,
                    outcome: None,
                    session: None,
                    page: None,
                    instance: None,
                    target: None,
                },
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    /// Moves an entry to another level. Never refused: nothing refers to
    /// an entry.
    pub fn move_vault_entry(
        &mut self,
        id: VaultEntryId,
        level: ContactLevel,
        author: Author,
    ) -> Result<()> {
        let tx = self.write()?;
        read_entry(&tx, id, false)?;
        check_level(&tx, level)?;
        tx.execute(
            "UPDATE vault_entries SET project_id = ?2, epic_id = ?3, updated_at = ?4, updated_by = ?5
             WHERE id = ?1",
            params![
                id.0,
                level.project().map(|p| p.0),
                level.epic().map(|e| e.0),
                now_ms(),
                author
            ],
        )?;
        tx.commit()?;
        Ok(())
    }

    /// Adds a public custom field; its uuid.
    pub fn add_vault_field(
        &mut self,
        id: VaultEntryId,
        name: &str,
        value: &str,
        author: Author,
    ) -> Result<String> {
        let name = field_name_arg(name)?;
        let value = field_value_arg(&name, value)?;
        let tx = self.write()?;
        live_uuid(&tx, id)?;
        let uuid = insert_field(&tx, id, &name, false, Some(&value))?;
        touch(&tx, id.0, author, now_ms())?;
        tx.commit()?;
        Ok(uuid)
    }

    /// Renames a custom field, public or secret (a secret one stays sealed:
    /// its seal names its uuid), or changes a public field's value.
    pub fn update_vault_field(
        &mut self,
        id: VaultEntryId,
        field: &str,
        name: Option<&str>,
        value: Option<&str>,
        author: Author,
    ) -> Result<()> {
        let name = name.map(field_name_arg).transpose()?;
        let tx = self.write()?;
        live_uuid(&tx, id)?;
        let stored: String = tx
            .query_row(
                "SELECT name FROM vault_fields WHERE entry_id = ?1 AND uuid = ?2",
                params![id.0, field],
                |r| r.get(0),
            )
            .optional()?
            .unwrap_or_default();
        let value = value.map(|v| field_value_arg(&stored, v)).transpose()?;
        let (secret, cur) = read_field(&tx, id, field)?;
        if secret && value.is_some() {
            return Err(Error::Invalid(
                "a secret field's value is changed with the vault unlocked".into(),
            ));
        }
        if let Some(name) = name {
            tx.execute(
                "UPDATE vault_fields SET name = ?3 WHERE entry_id = ?1 AND uuid = ?2",
                params![id.0, field, name],
            )?;
        }
        if let Some(value) = value.filter(|v| Some(v) != cur.as_ref()) {
            tx.execute(
                "UPDATE vault_fields SET value = ?3 WHERE entry_id = ?1 AND uuid = ?2",
                params![id.0, field, value],
            )?;
        }
        touch(&tx, id.0, author, now_ms())?;
        tx.commit()?;
        Ok(())
    }

    /// Removes an entry its maker gave up on before anything was typed in
    /// it, without a trace; anything else is left alone. Whether it went.
    pub fn discard_vault_entry(&mut self, id: VaultEntryId) -> Result<bool> {
        let tx = self.write()?;
        let e = read_entry(&tx, id, false)?;
        let untouched = e.username.is_none()
            && e.sites.is_empty()
            && e.fields.is_empty()
            && e.secrets.is_empty()
            && e.last_used_at.is_none()
            && e.stamp.created_at == e.stamp.updated_at;
        if untouched {
            erase_entries(&tx, &id.0.to_string())?;
        }
        tx.commit()?;
        Ok(untouched)
    }

    /// The entry as an undo step keeps it. Its sealed values stay sealed.
    pub fn vault_snapshot(&self, id: VaultEntryId) -> Result<VaultSnapshot> {
        let e = read_entry(&self.conn, id, false)?;
        let mut stmt = self.conn.prepare(
            "SELECT uuid, name, secret, value, position FROM vault_fields
              WHERE entry_id = ?1 ORDER BY id",
        )?;
        let fields = stmt
            .query_map([id.0], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
            })?
            .collect::<rusqlite::Result<_>>()?;
        let mut stmt = self.conn.prepare(
            "SELECT field, key_id, sealed FROM vault_secrets WHERE entry_id = ?1 ORDER BY field",
        )?;
        let secrets = stmt
            .query_map([id.0], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<rusqlite::Result<_>>()?;
        Ok(VaultSnapshot {
            id,
            level: e.level,
            title: e.title,
            kind: e.kind,
            username: e.username,
            sites: e.sites,
            fields,
            secrets,
        })
    }

    /// Puts a live entry back as `snapshot` has it.
    pub fn restore_vault_snapshot(
        &mut self,
        snapshot: &VaultSnapshot,
        author: Author,
    ) -> Result<()> {
        let id = snapshot.id;
        let tx = self.write()?;
        read_entry(&tx, id, false)?;
        check_level(&tx, snapshot.level)?;
        tx.execute(
            "UPDATE vault_entries SET project_id = ?2, epic_id = ?3, title = ?4, kind = ?5,
                    username = ?6, sites = ?7 WHERE id = ?1",
            params![
                id.0,
                snapshot.level.project().map(|p| p.0),
                snapshot.level.epic().map(|e| e.0),
                snapshot.title,
                snapshot.kind,
                snapshot.username,
                json(&snapshot.sites),
            ],
        )?;
        tx.execute("DELETE FROM vault_fields WHERE entry_id = ?1", [id.0])?;
        for (uuid, name, secret, value, position) in &snapshot.fields {
            tx.execute(
                "INSERT INTO vault_fields (uuid, entry_id, name, secret, value, position)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![uuid, id.0, name, secret, value, position],
            )?;
        }
        tx.execute("DELETE FROM vault_secrets WHERE entry_id = ?1", [id.0])?;
        for (field, key_id, sealed) in &snapshot.secrets {
            tx.execute(
                "INSERT INTO vault_secrets (entry_id, field, key_id, sealed)
                 VALUES (?1, ?2, ?3, ?4)",
                params![id.0, field, key_id, sealed],
            )?;
        }
        touch(&tx, id.0, author, now_ms())?;
        tx.commit()?;
        Ok(())
    }

    /// Removes the entry's file with every field read from it. It needs no
    /// unlock: it destroys, it reads nothing.
    pub fn clear_vault_file(&mut self, id: VaultEntryId, author: Author) -> Result<()> {
        let tx = self.write()?;
        live_uuid(&tx, id)?;
        remove_file(&tx, id)?;
        touch(&tx, id.0, author, now_ms())?;
        tx.commit()?;
        Ok(())
    }

    /// The certificates seen from a project (its own entries, its epics'
    /// and those at All projects): the entry, its level and when its
    /// certificate ends, the soonest first.
    pub fn vault_certificates(
        &self,
        project: ProjectId,
    ) -> Result<Vec<(VaultEntryId, ContactLevel, i64)>> {
        let mut stmt = self.conn.prepare(
            "SELECT x.id, x.project_id, x.epic_id, f.value FROM vault_entries x
               JOIN vault_fields f ON f.entry_id = x.id AND f.name = ?1 AND f.secret = 0
              WHERE x.deleted_at IS NULL AND x.kind = ?2
                AND (x.project_id IS NULL OR x.project_id = ?3)",
        )?;
        let rows = stmt.query_map(
            params![file::CERT_VALID_UNTIL, VaultKind::Certificate, project.0],
            |r| {
                let level = level_of(r.get(1)?, r.get(2)?);
                Ok((
                    VaultEntryId(r.get(0)?),
                    level,
                    r.get::<_, Option<String>>(3)?,
                ))
            },
        )?;
        let mut out = Vec::new();
        for row in rows {
            let (id, level, ends) = row?;
            if let Some(ends) = ends.and_then(|e| e.parse().ok()) {
                out.push((id, level, ends));
            }
        }
        out.sort_by_key(|(id, _, ends)| (*ends, id.0));
        Ok(out)
    }

    /// Deletes a custom field, and its sealed value if it is secret (that
    /// needs no unlock: it destroys, it reads nothing).
    pub fn delete_vault_field(
        &mut self,
        id: VaultEntryId,
        field: &str,
        author: Author,
    ) -> Result<()> {
        let tx = self.write()?;
        live_uuid(&tx, id)?;
        read_field(&tx, id, field)?;
        tx.execute(
            "DELETE FROM vault_secrets WHERE entry_id = ?1 AND field = ?2",
            params![id.0, SecretField::Custom(field.to_owned()).stored()],
        )?;
        tx.execute(
            "DELETE FROM vault_fields WHERE entry_id = ?1 AND uuid = ?2",
            params![id.0, field],
        )?;
        touch(&tx, id.0, author, now_ms())?;
        tx.commit()?;
        Ok(())
    }

    /// Records that a value of the entry was used now ("Last used"): filled,
    /// sent, given to a command, copied or revealed.
    pub fn record_vault_use(&mut self, id: VaultEntryId, by: Author) -> Result<()> {
        let tx = self.write()?;
        let n = tx.execute(
            "UPDATE vault_entries SET last_used_at = ?2, last_used_by = ?3
             WHERE id = ?1 AND deleted_at IS NULL",
            params![id.0, now_ms(), by],
        )?;
        if n == 0 {
            return Err(Error::NotFound(id.to_string()));
        }
        tx.commit()?;
        Ok(())
    }

    /// Adds an activity line (stage 2: Claude Code's requests); its uuid.
    pub fn add_vault_activity(
        &mut self,
        id: VaultEntryId,
        line: &NewVaultActivity,
    ) -> Result<String> {
        let tx = self.write()?;
        live_uuid(&tx, id)?;
        let uuid = insert_activity(&tx, id, line)?;
        tx.commit()?;
        Ok(uuid)
    }

    /// The live page an activity line names by its uuid, with its title;
    /// `None` once it is gone.
    pub fn page_by_uuid(&self, uuid: &str) -> Result<Option<(Owner, String)>> {
        let find = |table: &str| {
            self.conn
                .query_row(
                    &format!(
                        "SELECT id, title FROM {table} WHERE uuid = ?1 AND deleted_at IS NULL"
                    ),
                    [uuid],
                    |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)),
                )
                .optional()
        };
        if let Some((id, title)) = find("topics")? {
            return Ok(Some((Owner::Topic(TopicId(id)), title)));
        }
        if let Some((id, title)) = find("epics")? {
            return Ok(Some((Owner::Epic(EpicId(id)), title)));
        }
        Ok(find("projects")?.map(|(id, title)| (Owner::Project(ProjectId(id)), title)))
    }

    /// An entry's activity, newest first.
    pub fn vault_activity(&self, id: VaultEntryId, page: PageReq) -> Result<Page<VaultActivity>> {
        let (offset, limit) = page.clamped();
        let total: i64 = self.conn.query_row(
            "SELECT count(*) FROM vault_activity WHERE entry_id = ?1",
            [id.0],
            |r| r.get(0),
        )?;
        let mut stmt = self.conn.prepare(
            "SELECT uuid, at, actor, action, outcome, session, page, instance, target
             FROM vault_activity WHERE entry_id = ?1 ORDER BY at DESC, id DESC LIMIT ?2 OFFSET ?3",
        )?;
        let items = stmt
            .query_map(params![id.0, limit, offset], activity_row)?
            .collect::<rusqlite::Result<_>>()?;
        Ok(Page {
            items,
            total,
            offset,
            capped: false,
        })
    }
}

fn activity_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<VaultActivity> {
    Ok(VaultActivity {
        uuid: r.get(0)?,
        at: r.get(1)?,
        actor: r.get(2)?,
        action: r.get(3)?,
        outcome: r.get(4)?,
        session: r.get(5)?,
        page: r.get(6)?,
        instance: r.get(7)?,
        target: r.get(8)?,
    })
}

fn insert_activity(conn: &Connection, id: VaultEntryId, a: &NewVaultActivity) -> Result<String> {
    let uuid = new_uuid();
    conn.execute(
        "INSERT INTO vault_activity (uuid, entry_id, at, actor, action, outcome, session, page, instance, target)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        params![
            uuid, id.0, a.at, a.actor, a.action, a.outcome, a.session, a.page, a.instance, a.target
        ],
    )?;
    Ok(uuid)
}

// ---- backups (ADR 0018, 9) ----

/// Version 7: the vault of a backup. Sealed fields stay sealed under the
/// key they name; the key records are the master password wraps (never
/// Windows Hello's, bound to the device) and the foreign keys still
/// waiting.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct XVault {
    pub uuid: String,
    pub created_at: i64,
    pub keys: Vec<XVaultKey>,
    pub entries: Vec<XVaultEntry>,
}

/// The kind of the wrap of the vault's own key under the backup's
/// passphrase, in a file made while the vault was unlocked. Never stored
/// as such. A build that does not know it leaves it out and imports the
/// rest, so it did not raise the payload version.
pub(crate) const BACKUP_WRAP: &str = "backup";

/// A key record: an age scrypt wrap of the vault key `key_id`, base64.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct XVaultKey {
    pub uuid: String,
    pub key_id: String,
    /// `password`, `recovery` (the recovery key's wrap, ADR 0018,
    /// amendment), `foreign`, or [`BACKUP_WRAP`]; never `hello`, which is
    /// bound to the device.
    pub kind: String,
    pub wrap: String,
    pub created_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub imported_at: Option<i64>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct XVaultEntry {
    #[serde(flatten)]
    pub stamp: XStamp,
    pub project: Option<String>,
    pub epic: Option<String>,
    pub title: String,
    pub kind: VaultKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
    #[serde(default)]
    pub sites: Vec<String>,
    pub access: VaultAccess,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_used_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_used_by: Option<Author>,
    pub created_by: Author,
    #[serde(default)]
    pub fields: Vec<XVaultField>,
    #[serde(default)]
    pub secrets: Vec<XVaultSecret>,
    #[serde(default)]
    pub activity: Vec<VaultActivity>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct XVaultField {
    pub uuid: String,
    pub name: String,
    pub secret: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<String>,
    pub position: i64,
}

/// A sealed field as stored: its name, the key it is sealed under, and
/// the sealed bytes in base64.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct XVaultSecret {
    pub field: String,
    pub key_id: String,
    pub sealed: String,
}

/// What an import did with the file's vault.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum VaultImport {
    /// The file has no vault.
    #[default]
    None,
    /// Left out: an import by Claude Code never brings a vault, a key or
    /// an access policy in.
    Skipped,
    /// There was no vault here: the file's is now this one, and opens with
    /// the recovery key or master password in use when the backup was made
    /// (or with the backup's passphrase, `vault::BackupKey`).
    Adopted,
    /// The same vault: entries merged; the file's key records not added.
    Same,
    /// Another vault: its key is added as foreign, and `waiting` entries
    /// written by this import wait for that backup's passphrase or that
    /// vault's own key.
    Other { waiting: i64 },
}

fn b64() -> base64::engine::GeneralPurpose {
    base64::engine::general_purpose::STANDARD
}

/// The vault section of an export: everything (`None`) or one project's
/// entries, with every key record but Hello's.
pub(super) fn export_vault(
    conn: &Connection,
    project: Option<ProjectId>,
) -> Result<Option<XVault>> {
    let row: Option<(String, i64)> = conn
        .query_row("SELECT uuid, created_at FROM vault WHERE id = 1", [], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .optional()?;
    let Some((uuid, created_at)) = row else {
        return Ok(None);
    };
    let keys = collect(
        conn,
        "SELECT uuid, key_id, kind, wrap, created_at, imported_at FROM vault_keys
         WHERE kind IN ('password', 'recovery', 'foreign') ORDER BY uuid",
        |r| {
            let wrap: Vec<u8> = r.get(3)?;
            Ok(XVaultKey {
                uuid: r.get(0)?,
                key_id: r.get(1)?,
                kind: r.get(2)?,
                wrap: b64().encode(wrap),
                created_at: r.get(4)?,
                imported_at: r.get(5)?,
            })
        },
    )?;
    let only = project.map_or(String::new(), |p| format!(" AND x.project_id = {}", p.0));
    let rows = collect(
        conn,
        &format!(
            "SELECT x.id, x.uuid, x.created_at, x.updated_at, x.updated_by, x.deleted_at, x.deleted_by,
                    p.uuid, e.uuid, x.title, x.kind, x.username, x.sites, x.access, x.use_sign_in,
                    x.use_http, x.use_run, x.http_hosts, x.ask, x.last_used_at, x.last_used_by, x.created_by
             FROM vault_entries x LEFT JOIN projects p ON p.id = x.project_id
             LEFT JOIN epics e ON e.id = x.epic_id
             WHERE 1 = 1{only} ORDER BY x.uuid"
        ),
        |r| {
            let sites: String = r.get(12)?;
            let hosts: Option<String> = r.get(17)?;
            Ok((
                r.get::<_, i64>(0)?,
                XVaultEntry {
                    stamp: xstamp(r, 1)?,
                    project: r.get(7)?,
                    epic: r.get(8)?,
                    title: r.get(9)?,
                    kind: r.get(10)?,
                    username: r.get(11)?,
                    sites: serde_json::from_str(&sites).unwrap_or_default(),
                    access: VaultAccess {
                        on: r.get(13)?,
                        sign_in: r.get(14)?,
                        http: r.get(15)?,
                        run: r.get(16)?,
                        http_hosts: hosts.and_then(|h| serde_json::from_str(&h).ok()),
                        ask: r.get(18)?,
                    },
                    last_used_at: r.get(19)?,
                    last_used_by: r.get(20)?,
                    created_by: r.get(21)?,
                    fields: Vec::new(),
                    secrets: Vec::new(),
                    activity: Vec::new(),
                },
            ))
        },
    )?;
    let mut entries = Vec::with_capacity(rows.len());
    for (id, mut x) in rows {
        x.fields = collect(
            conn,
            &format!(
                "SELECT uuid, name, secret, value, position FROM vault_fields
                 WHERE entry_id = {id} ORDER BY position, id"
            ),
            |r| {
                Ok(XVaultField {
                    uuid: r.get(0)?,
                    name: r.get(1)?,
                    secret: r.get(2)?,
                    value: r.get(3)?,
                    position: r.get(4)?,
                })
            },
        )?;
        x.secrets = collect(
            conn,
            &format!(
                "SELECT field, key_id, sealed FROM vault_secrets WHERE entry_id = {id} ORDER BY field"
            ),
            |r| {
                let sealed: Vec<u8> = r.get(2)?;
                Ok(XVaultSecret {
                    field: r.get(0)?,
                    key_id: r.get(1)?,
                    sealed: b64().encode(sealed),
                })
            },
        )?;
        x.activity = collect(
            conn,
            &format!(
                "SELECT uuid, at, actor, action, outcome, session, page, instance, target
                 FROM vault_activity WHERE entry_id = {id} ORDER BY at, uuid"
            ),
            activity_row,
        )?;
        entries.push(x);
    }
    Ok(Some(XVault {
        uuid,
        created_at,
        keys,
        entries,
    }))
}

/// Refuses an id from a file that is not a uuid's 36 characters of hex
/// digits and hyphens: entry and field uuids go into the AAD of the sealed
/// values and into field names (`field:<uuid>`).
fn uuid_arg<'a>(what: &str, uuid: &'a str) -> Result<&'a str> {
    let shaped = uuid.len() == 36
        && uuid.char_indices().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => c == '-',
            _ => c.is_ascii_hexdigit(),
        });
    if shaped {
        Ok(uuid)
    } else {
        Err(Error::Invalid(format!(
            "the file's vault has a malformed {what} id"
        )))
    }
}

/// Merges a file's vault, inside the import's transaction (ADR 0018, 9).
/// Entries merge on uuid as every record does; a written entry takes the
/// file's custom fields and sealed fields as they are. A key that a
/// written sealed field needs and this database does not hold is added as
/// foreign; this vault's own key records are never replaced, so an older
/// master password never unlocks the live vault again.
pub(super) fn merge_vault(
    tx: &Connection,
    x: &XVault,
    author: Author,
    rep: &mut ImportReport,
) -> Result<()> {
    if author == Author::Claude {
        rep.vault = VaultImport::Skipped;
        return Ok(());
    }
    // Every wrap the file holds, by the vault whose key it wraps; the
    // file's own vault's password record first.
    let mut wraps: HashMap<&str, Vec<(&XVaultKey, Vec<u8>)>> = HashMap::new();
    for k in &x.keys {
        if !matches!(
            k.kind.as_str(),
            "password" | "recovery" | "foreign" | BACKUP_WRAP
        ) {
            continue;
        }
        let wrap = b64()
            .decode(&k.wrap)
            .map_err(|_| Error::Invalid(format!("the vault key {} is not base64", k.uuid)))?;
        let all = wraps.entry(&k.key_id).or_default();
        if k.kind != "foreign" {
            all.insert(0, (k, wrap));
        } else {
            all.push((k, wrap));
        }
    }
    let now = now_ms();
    let local = match vault_uuid(tx)? {
        None => {
            // Its own wraps: the master password's, the recovery key's,
            // or both (a vault that went from one system to another).
            let own: Vec<_> = wraps
                .get(x.uuid.as_str())
                .map(|all| {
                    all.iter()
                        .filter(|(k, _)| matches!(k.kind.as_str(), "password" | "recovery"))
                        .collect()
                })
                .unwrap_or_default();
            if own.is_empty() {
                return Err(Error::Invalid(
                    "the file's vault has no master password or recovery key record".into(),
                ));
            }
            tx.execute(
                "INSERT INTO vault (id, uuid, created_at) VALUES (1, ?1, ?2)",
                params![x.uuid, x.created_at],
            )?;
            for (k, wrap) in own {
                tx.execute(
                    "INSERT INTO vault_keys (uuid, key_id, kind, wrap, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![new_uuid(), x.uuid, k.kind, wrap, k.created_at],
                )?;
            }
            rep.vault = VaultImport::Adopted;
            x.uuid.clone()
        }
        Some(l) if l == x.uuid => {
            rep.vault = VaultImport::Same;
            l
        }
        Some(l) => {
            rep.vault = VaultImport::Other { waiting: 0 };
            l
        }
    };
    let mut waiting = 0;
    let mut ensured = std::collections::HashSet::new();
    uuid_arg("vault", &x.uuid)?;
    for e in &x.entries {
        let s = &e.stamp;
        uuid_arg("entry", &s.uuid)?;
        for f in &e.fields {
            uuid_arg("field", &f.uuid)?;
        }
        let action = decide(tx, "vault_entries", s)?;
        count(&mut rep.vault_entries, &action);
        let project = opt_id(tx, "projects", &e.project)?;
        let epic = opt_id(tx, "epics", &e.epic)?.filter(|_| project.is_some());
        let title = title_arg(&e.title)?;
        let username = username_arg(e.username.as_deref())?;
        let sites = json(&sites_arg(&e.sites)?);
        let hosts = e.access.http_hosts.as_deref().map(sites_arg).transpose()?;
        let hosts = hosts.as_deref().map(json);
        let a = &e.access;
        let id = match action {
            Action::Insert => {
                tx.execute(
                    "INSERT INTO vault_entries (uuid, project_id, epic_id, title, kind, username, sites,
                         access, use_sign_in, use_http, use_run, http_hosts, ask, last_used_at, last_used_by,
                         created_by, created_at, updated_at, updated_by, deleted_at, deleted_by)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21)",
                    params![s.uuid, project, epic, title, e.kind, username, sites,
                            a.on, a.sign_in, a.http, a.run, hosts, a.ask, e.last_used_at, e.last_used_by,
                            e.created_by, s.created_at, s.updated_at, s.updated_by, s.deleted_at, s.deleted_by],
                )?;
                Some(tx.last_insert_rowid())
            }
            Action::Update(l) => {
                let (d, db) = merged_deleted(&l, s);
                tx.execute(
                    "UPDATE vault_entries SET project_id = ?2, epic_id = ?3, title = ?4, kind = ?5, username = ?6,
                            sites = ?7, access = ?8, use_sign_in = ?9, use_http = ?10, use_run = ?11,
                            http_hosts = ?12, ask = ?13,
                            updated_at = ?14, updated_by = ?15, deleted_at = ?16, deleted_by = ?17,
                            deleted_batch = CASE WHEN deleted_at IS ?16 THEN deleted_batch ELSE NULL END
                     WHERE id = ?1",
                    params![l.id, project, epic, title, e.kind, username, sites,
                            a.on, a.sign_in, a.http, a.run, hosts, a.ask,
                            s.updated_at, s.updated_by, d, db],
                )?;
                Some(l.id)
            }
            Action::Skip => None,
        };
        if let Some(id) = id {
            for table in ["vault_fields", "vault_secrets"] {
                tx.execute(&format!("DELETE FROM {table} WHERE entry_id = ?1"), [id])?;
            }
            // The most any entry holds: variables, kept through a change of
            // kind beside a template's own rows.
            if e.fields.len() > ENV_MAX + BUILTIN_NAMES.len() + file::FILE_FIELDS.len() {
                return Err(Error::Invalid(format!("{} has too many fields", s.uuid)));
            }
            for f in &e.fields {
                let value = if f.secret {
                    None
                } else {
                    Some(field_value_arg(&f.name, f.value.as_deref().unwrap_or(""))?)
                };
                tx.execute(
                    "INSERT INTO vault_fields (uuid, entry_id, name, secret, value, position)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                    params![
                        f.uuid,
                        id,
                        field_name_arg(&f.name)?,
                        f.secret,
                        value,
                        f.position
                    ],
                )?;
            }
            let mut foreign = false;
            for sec in &e.secrets {
                if SecretField::from_stored(&sec.field).is_none() {
                    return Err(Error::Invalid(format!(
                        "{} has an unknown sealed field",
                        s.uuid
                    )));
                }
                let sealed = b64().decode(&sec.sealed).map_err(|_| {
                    Error::Invalid(format!("{} has a damaged sealed field", s.uuid))
                })?;
                if sec.key_id != local {
                    if ensured.insert(sec.key_id.as_str()) {
                        ensure_foreign(tx, &sec.key_id, &wraps, now)?;
                    }
                    foreign = true;
                }
                tx.execute(
                    "INSERT INTO vault_secrets (entry_id, field, key_id, sealed) VALUES (?1, ?2, ?3, ?4)",
                    params![id, sec.field, sec.key_id, sealed],
                )?;
            }
            if foreign {
                waiting += 1;
            }
        }
        let id = match id {
            Some(id) => id,
            None => local_id(tx, "vault_entries", &s.uuid)?,
        };
        // A use does not change an entry: the later one wins either way.
        tx.execute(
            "UPDATE vault_entries SET last_used_at = ?2, last_used_by = ?3
             WHERE id = ?1 AND ?2 IS NOT NULL AND (last_used_at IS NULL OR last_used_at < ?2)",
            params![id, e.last_used_at, e.last_used_by],
        )?;
        for line in &e.activity {
            tx.execute(
                "INSERT INTO vault_activity (uuid, entry_id, at, actor, action, outcome, session, page, instance, target)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10) ON CONFLICT (uuid) DO NOTHING",
                params![line.uuid, id, line.at, line.actor, line.action, line.outcome, line.session,
                        line.page, line.instance, line.target],
            )?;
        }
    }
    if let VaultImport::Other { .. } = rep.vault {
        rep.vault = VaultImport::Other { waiting };
    }
    Ok(())
}

/// Adds every wrap the file holds of another vault's key as a foreign
/// key record, unless a record of that key with the same wrap is already
/// here: two backups of that vault made either side of a master password
/// change each bring their own, and either password then opens them.
fn ensure_foreign(
    tx: &Connection,
    key_id: &str,
    wraps: &HashMap<&str, Vec<(&XVaultKey, Vec<u8>)>>,
    now: i64,
) -> Result<()> {
    let all = wraps
        .get(key_id)
        .filter(|all| !all.is_empty())
        .ok_or_else(|| Error::Invalid("the file's vault names a key it does not hold".into()))?;
    // A backup holds two or three; more is not one of Acta's, and each costs
    // the unlock a scrypt.
    for (k, wrap) in all.iter().take(8) {
        let known: i64 = tx.query_row(
            "SELECT count(*) FROM vault_keys WHERE key_id = ?1 AND wrap = ?2",
            params![key_id, wrap],
            |r| r.get(0),
        )?;
        if known == 0 {
            tx.execute(
                "INSERT INTO vault_keys (uuid, key_id, kind, wrap, created_at, imported_at)
                 VALUES (?1, ?2, 'foreign', ?3, ?4, ?5)",
                params![new_uuid(), key_id, wrap, k.created_at, now],
            )?;
        }
    }
    Ok(())
}
