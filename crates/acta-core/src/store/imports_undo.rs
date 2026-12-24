//! The undo of an import by Claude Code (ADR 0020, section 5; data.md
//! request 29): what it would do, counted, then the same in one
//! transaction.
//!
//! It is the person's: no tool and no code under `agent/` calls it, and the
//! store refuses it to Claude Code. What it puts in the trash is one delete
//! batch whose id is the import's UUID; the import's own rows (items, link,
//! settings) stay as they were written, but for the values that are not its
//! own any more, so a restore can bind the keys and
//! link the folder again.

use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

use rusqlite::{Connection, OptionalExtension, params};

use super::imports::{
    Field, FileVersion, ImportAction, ImportFacts, ImportKind, Known, PlanValue, field_hash,
};
use super::imports_people::{merged_people, person, person_named};
use super::kb_quality::ended_in;
use super::people::{place_of, uses_in};
use super::trash::{cascade, table_of};
use super::{Import, KbEdit, KbUpdate, KbWriteCtx, Store};
use crate::claude_settings::{self, Restore};
use crate::error::{Error, Result};
use crate::folder_path;
use crate::model::{
    Author, ContactId, ContactLevel, FolderId, ImportId, KbId, KbKind, KbState, ProjectId, Record,
    visible,
};
use crate::paths::Os;
use crate::snapshots::SnapshotKind;
use crate::time::now_ms;

/// Why an import cannot be undone now.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum UndoBlocked {
    /// It already was.
    Undone,
    /// Its project is in the trash: restore it first.
    ProjectInTrash(ProjectId),
    /// This one is the project's newest: undo it first.
    Newer(ImportId),
}

impl UndoBlocked {
    /// For a terminal, in one line.
    pub fn reason(self, id: ImportId) -> String {
        match self {
            UndoBlocked::Undone => format!("{id} was already undone"),
            UndoBlocked::ProjectInTrash(p) => format!("restore {p} from the trash first"),
            UndoBlocked::Newer(n) => format!("undo {n} first: it is newer than {id}"),
        }
    }
}

/// The link of an import and Acta's entries in the folder's settings file.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UndoLink {
    /// The folder, where it is now.
    pub path: String,
    /// Its record goes to the trash; false when the person removed it
    /// before.
    pub unlinked: bool,
    /// The folder is attached elsewhere in Acta too: its settings serve
    /// that link and stay.
    pub shared: bool,
    /// Entries taken out of the settings file, and those that stay because
    /// they were changed since.
    pub settings: usize,
    pub settings_kept: usize,
    /// The file cannot be read or written now: the folder keeps them.
    pub unreachable: bool,
}

/// What undoing an import does (the numbers of its confirmation).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct UndoPreview {
    /// Set: it cannot be undone, and nothing else here is counted.
    pub blocked: Option<UndoBlocked>,
    /// The project the import created, which goes with everything in it.
    pub project: Option<(ProjectId, String)>,
    /// Records that go to the trash. The link's folder is counted in
    /// [`UndoPreview::link`]; Acta's own timeline events are not records.
    pub records: usize,
    /// Those of them the import did not create.
    pub added: usize,
    /// Those the import created that were changed since: a value other than
    /// the one it wrote, a question settled, a note filed, a memory
    /// superseded or retired.
    pub edited: usize,
    /// Values put back, a memory made live again included: one the import
    /// superseded, or one of the person's that ended in what goes.
    pub values: usize,
    /// Values left alone: changed since, on a record deleted or settled
    /// since, or naming a person who is gone.
    pub values_kept: usize,
    /// Contacts it created that stay: something outside it names them.
    pub contacts_kept: usize,
    pub link: Option<UndoLink>,
}

/// What came of [`Store::undo_import`].
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum UndoOutcome {
    /// Done. `settings_left`: the folder's settings file could not be
    /// written, so it keeps Acta's entries.
    Undone { settings_left: bool },
    /// Nothing was done: the numbers are not the expected ones any more.
    Changed(UndoPreview),
}

/// A row of `import_items`, as the undo reads it.
pub(super) struct Item {
    pub(super) kind: ImportKind,
    pub(super) id: i64,
    pub(super) action: ImportAction,
    pub(super) key: Option<String>,
    pub(super) bound: bool,
    /// The import that held the key before, when it was not `bound`.
    pub(super) previous: Option<i64>,
    /// The derived key `key` stands for since this import: the record held
    /// it when `previous` is set, and an undo gives it back. A restore puts
    /// it in the binding's `base`.
    pub(super) base: Option<String>,
    pub(super) fields: BTreeMap<String, Known>,
}

impl Item {
    pub(super) fn record(&self) -> Record {
        self.kind.record(self.id)
    }
}

/// The values of one record that go back.
struct Revert {
    kind: ImportKind,
    id: i64,
    fields: Vec<(Field, String)>,
}

type Rows = BTreeMap<&'static str, BTreeSet<i64>>;

/// The whole undo, computed and not written.
struct Plan {
    preview: UndoPreview,
    items: Vec<Item>,
    reverts: Vec<Revert>,
    /// The records whose cascades go to the trash.
    roots: Vec<Record>,
}

/// The live rows under `roots`, by table: what a delete of each would take.
fn rows_under(conn: &Connection, roots: &[Record]) -> Result<Rows> {
    let mut rows = Rows::new();
    for &root in roots {
        let (table, id) = table_of(root);
        // Already under an earlier root, and all it holds with it.
        if rows.get(table).is_some_and(|s| s.contains(&id)) {
            continue;
        }
        for (t, cond) in cascade(root) {
            let mut stmt = conn.prepare(&format!(
                "SELECT id FROM {t} WHERE ({cond}) AND deleted_at IS NULL"
            ))?;
            let found = stmt
                .query_map([], |r| r.get::<_, i64>(0))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            rows.entry(t).or_default().extend(found);
        }
    }
    Ok(rows)
}

/// Row ids for an `IN (...)` (integers only, so inlined).
fn list(ids: &BTreeSet<i64>) -> String {
    let parts: Vec<String> = ids.iter().map(i64::to_string).collect();
    parts.join(",")
}

fn holds(rows: &Rows, record: Record) -> bool {
    let (table, id) = table_of(record);
    rows.get(table).is_some_and(|s| s.contains(&id))
}

fn is_live(conn: &Connection, record: Record) -> Result<bool> {
    let (table, id) = table_of(record);
    Ok(conn.query_row(
        &format!("SELECT EXISTS (SELECT 1 FROM {table} WHERE id = ?1 AND deleted_at IS NULL)"),
        [id],
        |r| r.get(0),
    )?)
}

impl Store {
    /// What undoing an import would do now, or why it cannot be undone.
    /// Reads the linked folder's settings file: call it off the UI thread.
    pub fn undo_import_preview(&self, id: ImportId) -> Result<UndoPreview> {
        let mut p = self.undo_plan(id)?.preview;
        let added = self.import_record(id)?.settings;
        if let Some(link) = &mut p.link {
            if !link.shared {
                match claude_settings::removal(self, Path::new(&link.path), &added) {
                    Ok(r) => {
                        link.settings = r.removed.len();
                        link.settings_kept = r.kept.len();
                    }
                    Err(_) => link.unreachable = true,
                }
            }
            if !link.unlinked && link.settings == 0 {
                // Unlinked by the person before, and nothing of it is left.
                p.link = None;
            }
        }
        Ok(p)
    }

    /// Undoes an import after a snapshot, if it still does what `expected`
    /// says. The records, values and keys change in one transaction; the
    /// settings file follows it, since a file cannot roll back (what fails
    /// there stays in the ledger, and is tried again when Acta syncs it).
    pub fn undo_import(
        &mut self,
        id: ImportId,
        expected: &UndoPreview,
        author: Author,
    ) -> Result<UndoOutcome> {
        if author == Author::Claude {
            return Err(Error::Invalid("only the user undoes an import".into()));
        }
        let now = self.undo_import_preview(id)?;
        if now != *expected {
            return Ok(UndoOutcome::Changed(now));
        }
        if let Some(b) = now.blocked {
            return Err(Error::Invalid(b.reason(id)));
        }
        // Of the kind of a restore: the snapshot from before the import is
        // of the other kind, of which only the newest is kept.
        self.snapshot(SnapshotKind::Restore)?;
        let done = self.atomically(|s| s.undo_in(id, expected, author));
        // Written from what was committed, or not.
        let _ = self.refresh_link_index();
        if !done? {
            return Ok(UndoOutcome::Changed(self.undo_import_preview(id)?));
        }
        let settings_left = match &expected.link {
            Some(l) if !l.shared => matches!(
                claude_settings::remove(self, Path::new(&l.path)),
                Ok(Restore::Kept) | Err(_)
            ),
            _ => false,
        };
        Ok(UndoOutcome::Undone { settings_left })
    }

    /// Inside the transaction: false when the numbers moved, with nothing
    /// written.
    pub(super) fn undo_in(
        &mut self,
        id: ImportId,
        expected: &UndoPreview,
        author: Author,
    ) -> Result<bool> {
        let mut plan = self.undo_plan(id)?;
        // The settings file was read before the lock and is checked again,
        // entry by entry, when it is written.
        match (&mut plan.preview.link, &expected.link) {
            (Some(now), Some(then)) => {
                now.settings = then.settings;
                now.settings_kept = then.settings_kept;
                now.unreachable = then.unreachable;
            }
            (now @ Some(_), None) if now.as_ref().is_some_and(|l| !l.unlinked) => *now = None,
            _ => {}
        }
        if plan.preview != *expected {
            return Ok(false);
        }
        let import = self.import_record(id)?;
        let started = now_ms();
        for r in &plan.reverts {
            self.put_back(r, author)?;
        }
        // Before the records go: only a live one can be read.
        let released: Vec<_> = (plan.items.iter())
            .map(|i| self.no_longer_its(i))
            .collect::<Result<_>>()?;
        let tx = self.write()?;
        let now = now_ms();
        // Dated with the undo, so a restore knows them (`live_since_undo`).
        for r in &plan.reverts {
            if r.fields.iter().any(|(f, _)| *f == Field::Live) {
                tx.execute(
                    "UPDATE kb_revisions SET created_at = ?3
                     WHERE entry_id = ?1 AND created_at >= ?2",
                    params![r.id, started, now],
                )?;
            }
        }
        // Read again: the values put back left events in the timelines.
        for (table, ids) in rows_under(&tx, &plan.roots)? {
            if ids.is_empty() {
                continue;
            }
            tx.execute(
                &format!(
                    "UPDATE {table} SET deleted_at = ?1, deleted_by = ?2, deleted_batch = ?3
                     WHERE id IN ({}) AND deleted_at IS NULL",
                    list(&ids)
                ),
                params![now, author, import.uuid],
            )?;
        }
        for (i, fields) in plan.items.iter().zip(&released) {
            release_key(&tx, &import, i)?;
            if let Some(fields) = fields {
                save_fields(&tx, id, i, fields)?;
            }
        }
        tx.execute(
            "UPDATE imports SET undone_at = ?2, undone_by = ?3, seen_at = ?2, purged = 0
             WHERE id = ?1",
            params![id.0, now, author],
        )?;
        tx.commit()?;
        // The notice offers the undo: it closes with it (components-app.md 5).
        self.close_import_notice(id)?;
        Ok(true)
    }

    /// Every item of an import, its keys and hashes included: what an undo
    /// takes back and what a restore binds again.
    pub(super) fn undo_items(&self, id: ImportId) -> Result<Vec<Item>> {
        let mut stmt = self.conn.prepare(
            "SELECT kind, record_id, action, key, bound, previous_import, fields, base
             FROM import_items WHERE import_id = ?1 ORDER BY kind, record_id",
        )?;
        let rows = stmt.query_map([id.0], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(6)?,
                (r.get(1)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(7)?),
            ))
        })?;
        let mut out = Vec::new();
        for row in rows {
            let (kind, action, fields, (id, key, bound, previous, base)) = row?;
            // A wrong guess here would trash or rewrite the wrong thing:
            // what cannot be read refuses the whole undo.
            let broken = || Error::Invalid("this import's record cannot be read".into());
            out.push(Item {
                kind: ImportKind::parse(&kind).ok_or_else(broken)?,
                id,
                action: ImportAction::parse(&action),
                key,
                bound,
                previous,
                base,
                fields: serde_json::from_str(&fields).map_err(|_| broken())?,
            });
        }
        Ok(out)
    }

    /// The fields of a record the import updated, with those whose value is
    /// not the one it wrote marked so ([`Known::wrote`]); `None` when there
    /// is none to mark, or the record is in the trash.
    pub(super) fn no_longer_its(&self, i: &Item) -> Result<Option<BTreeMap<String, Known>>> {
        if i.action == ImportAction::Created {
            return Ok(None);
        }
        let Some(facts) = self.import_facts(i.kind, i.id)? else {
            return Ok(None);
        };
        let mut fields = i.fields.clone();
        let mut any = false;
        for (name, k) in &mut fields {
            let (Some(field), Some(old)) = (Field::parse(name), &k.old) else {
                continue;
            };
            let now = self.value_now(i, &facts, field, old)?;
            if !k.wrote.is_empty() && now.is_some_and(|now| field_hash(&now) != k.wrote) {
                k.wrote.clear();
                any = true;
            }
        }
        Ok(any.then_some(fields))
    }

    /// What a field holds now; `old` names the file of [`Field::File`].
    pub(super) fn value_now(
        &self,
        i: &Item,
        facts: &ImportFacts,
        field: Field,
        old: &str,
    ) -> Result<Option<String>> {
        Ok(match field {
            Field::Live => Some(self.live_value(i.id)?),
            Field::Reported => Some(self.reported_value(i.kind, i.id)?),
            Field::Verified => Some(self.verified_value(i.id)?),
            Field::File => match serde_json::from_str::<FileVersion>(old) {
                Ok(v) => Some(self.file_value(i.id, &v.folder, &v.path)?),
                Err(_) => None,
            },
            f => facts.get(f).map(str::to_owned),
        })
    }

    fn undo_plan(&self, id: ImportId) -> Result<Plan> {
        let import = self.import_record(id)?;
        let mut plan = Plan {
            preview: UndoPreview {
                blocked: self.undo_blocked(&import)?,
                ..UndoPreview::default()
            },
            items: Vec::new(),
            reverts: Vec::new(),
            roots: Vec::new(),
        };
        if plan.preview.blocked.is_some() {
            return Ok(plan);
        }
        plan.items = self.undo_items(id)?;
        // What it created and nobody deleted since, containers first so that
        // what they hold is read once. Contacts wait for the rest.
        let mut created: Vec<Record> = Vec::new();
        let mut contacts: Vec<ContactId> = Vec::new();
        for i in &plan.items {
            if i.action != ImportAction::Created || !is_live(&self.conn, i.record())? {
                continue;
            }
            match i.record() {
                Record::Contact(c) => contacts.push(c),
                r => created.push(r),
            }
        }
        created.sort_by_key(|r| match r {
            Record::Project(_) => 0,
            Record::Epic(_) => 1,
            Record::Topic(_) => 2,
            _ => 3,
        });
        plan.roots = created;
        let folder = match import.folder {
            Some(f) => Some((f, self.folder_row(f)?)),
            None => None,
        };
        if let Some((f, (_, true))) = &folder {
            plan.roots.push(Record::Folder(*f));
        }
        let mut rows = rows_under(&self.conn, &plan.roots)?;

        // The values, before the contacts: one that goes back can name one.
        let mut again = self.live_again(&rows)?;
        let p = &mut plan.preview;
        for i in &plan.items {
            if i.action == ImportAction::Created {
                continue;
            }
            let knowledge = matches!(i.kind, ImportKind::Memory | ImportKind::Document);
            let live = knowledge && again.remove(&i.id).is_some();
            let (fields, kept) = self.undo_values(i, live)?;
            // The verified date is part of the body it goes back with.
            p.values += fields.iter().filter(|(f, _)| *f != Field::Verified).count();
            p.values_kept += kept;
            if !fields.is_empty() {
                plan.reverts.push(Revert {
                    kind: i.kind,
                    id: i.id,
                    fields,
                });
            }
        }
        p.values += again.len();
        plan.reverts
            .extend(again.into_iter().map(|(id, kind)| Revert {
                kind,
                id,
                fields: vec![(Field::Live, KbState::Live.as_str().into())],
            }));

        for c in contacts {
            if self.named_outside(c, &rows, &plan)? {
                plan.preview.contacts_kept += 1;
            } else {
                plan.roots.push(Record::Contact(c));
                rows.entry("contacts").or_default().insert(c.0);
            }
        }

        let p = &mut plan.preview;
        for i in &plan.items {
            if let (ImportKind::Project, ImportAction::Created) = (i.kind, i.action)
                && holds(&rows, i.record())
            {
                let project = self.project(ProjectId(i.id))?;
                p.project = Some((project.id, project.title));
            }
        }
        for (table, ids) in &rows {
            p.records += match *table {
                "entries" if !ids.is_empty() => self.conn.query_row(
                    &format!(
                        "SELECT count(*) FROM entries WHERE kind <> 'system' AND id IN ({})",
                        list(ids)
                    ),
                    [],
                    |r| r.get::<_, i64>(0),
                )? as usize,
                _ => ids.len(),
            };
        }
        if let Some((f, _)) = &folder
            && holds(&rows, Record::Folder(*f))
        {
            p.records -= 1;
        }
        let mut own = 0;
        for i in &plan.items {
            if i.action == ImportAction::Created && holds(&rows, i.record()) {
                own += 1;
                p.edited += usize::from(self.edited_since(i)?);
            }
        }
        p.added = p.records - own;

        if let Some(path) = import.folder_path {
            // Where the record says, live or not: a renamed folder is
            // followed there, and its settings with it.
            let (path, unlinked) = match folder {
                Some((_, (now, live))) => (now, live),
                None => (path, false),
            };
            let shared = self.all_folders()?.iter().any(|f| {
                f.stamp.deleted_at.is_none()
                    && !holds(&rows, Record::Folder(f.id))
                    && folder_path::same(Os::CURRENT, &f.path, &path)
            });
            p.link = Some(UndoLink {
                path,
                unlinked,
                shared,
                settings: 0,
                settings_kept: 0,
                unreachable: false,
            });
        }
        Ok(plan)
    }

    fn undo_blocked(&self, import: &Import) -> Result<Option<UndoBlocked>> {
        if import.undone_at.is_some() {
            return Ok(Some(UndoBlocked::Undone));
        }
        if !is_live(&self.conn, Record::Project(import.project))? {
            return Ok(Some(UndoBlocked::ProjectInTrash(import.project)));
        }
        let newest: Option<i64> = self.conn.query_row(
            "SELECT max(id) FROM imports WHERE project_id = ?1 AND undone_at IS NULL",
            [import.project.0],
            |r| r.get(0),
        )?;
        Ok(newest
            .filter(|n| *n != import.id.0)
            .map(|n| UndoBlocked::Newer(ImportId(n))))
    }

    /// A folder record's path, and whether it is live.
    pub(super) fn folder_row(&self, id: FolderId) -> Result<(String, bool)> {
        Ok(self.conn.query_row(
            "SELECT path, deleted_at IS NULL FROM folders WHERE id = ?1",
            [id.0],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?)
    }

    /// The live entries outside `rows` whose text ends in one of it, through
    /// others of it or of imports undone before: it would be live nowhere.
    fn live_again(&self, rows: &Rows) -> Result<BTreeMap<i64, ImportKind>> {
        let mut out = BTreeMap::new();
        let Some(going) = rows.get("kb_entries").filter(|s| !s.is_empty()) else {
            return Ok(out);
        };
        let ended = self
            .conn
            .prepare(
                "SELECT id, kind FROM kb_entries
                 WHERE deleted_at IS NULL AND state = 'superseded' AND superseded_by IS NOT NULL",
            )?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<rusqlite::Result<Vec<(i64, KbKind)>>>()?;
        for (id, kind) in ended {
            if going.contains(&id) {
                continue;
            }
            if ended_in(&self.conn, KbId(id), going)?.is_some_and(|k| going.contains(&k.0)) {
                let kind = match kind {
                    KbKind::Memory => ImportKind::Memory,
                    KbKind::Document => ImportKind::Document,
                };
                out.insert(id, kind);
            }
        }
        Ok(out)
    }

    /// Whether a live record the import created is not what it wrote any
    /// more.
    fn edited_since(&self, i: &Item) -> Result<bool> {
        let Some(facts) = self.import_facts(i.kind, i.id)? else {
            return Ok(false);
        };
        let wrote = |f: Field| i.fields.get(f.as_str()).map(|k| k.wrote.as_str());
        for (field, now) in &facts.fields {
            let Some(wrote) = wrote(*field) else { continue };
            if field_hash(now) == wrote {
                continue;
            }
            // The same person, merged into another contact since.
            let person = matches!(field, Field::Report | Field::Asked);
            if !person || !self.was_named(now, wrote)? {
                return Ok(true);
            }
        }
        Ok(match i.kind {
            ImportKind::Question | ImportKind::Note => facts.locked,
            ImportKind::Memory | ImportKind::Document => {
                let live = field_hash(KbState::Live.as_str());
                field_hash(&self.live_value(i.id)?) != wrote(Field::Live).unwrap_or(&live)
            }
            ImportKind::Epic | ImportKind::Topic => {
                let none = field_hash("");
                field_hash(&self.reported_value(i.kind, i.id)?)
                    != wrote(Field::Reported).unwrap_or(&none)
            }
            _ => false,
        })
    }

    /// Whether `wrote` is the hash of a contact merged into `now` since.
    fn was_named(&self, now: &str, wrote: &str) -> Result<bool> {
        for (id, uuid) in merged_people(&self.conn)? {
            if field_hash(&uuid) == wrote {
                let now = person_named(&self.conn, now)?;
                return Ok(now == Some(ContactId(person(&self.conn, id)?)));
            }
        }
        Ok(false)
    }

    /// A value from before as it reads now: the person it names may have been
    /// merged into another since.
    pub(super) fn as_now(&self, field: Field, old: String) -> Result<String> {
        if matches!(field, Field::Report | Field::Asked)
            && let Some(c) = person_named(&self.conn, &old)?
        {
            return self.import_uuid(Record::Contact(c));
        }
        Ok(old)
    }

    /// The value of [`Field::Live`] now.
    pub(super) fn live_value(&self, id: i64) -> Result<String> {
        let k = self.kb_entry(KbId(id))?;
        Ok(match (k.state, k.superseded_by) {
            (KbState::Superseded, Some(by)) => {
                format!("superseded:{}", self.import_uuid(Record::Kb(by))?)
            }
            (s, _) => s.as_str().to_owned(),
        })
    }

    /// The values of an updated record that go back, and how many stay.
    /// One the person already put back is neither. `again`: a knowledge
    /// entry that is live again whoever superseded it.
    fn undo_values(&self, i: &Item, again: bool) -> Result<(Vec<(Field, String)>, usize)> {
        let old = i.fields.iter().filter_map(|(name, k)| {
            let old = k.old.clone()?;
            let field = Field::parse(name);
            // The verified date goes with its body, below.
            if field == Some(Field::Verified) {
                return None;
            }
            // Not reported before: nothing of it to put back.
            (field != Some(Field::Reported) || !old.is_empty()).then_some((field, old, &k.wrote))
        });
        let Some(facts) = self.import_facts(i.kind, i.id)? else {
            // In the trash: left as the person left it.
            return Ok((Vec::new(), old.count()));
        };
        let (mut fields, mut kept) = (Vec::new(), 0);
        let live = match i.fields.get(Field::Live.as_str()) {
            Some(k) if !again => {
                let now = self.live_value(i.id)?;
                k.old.as_ref().is_some_and(|old| now != *old) && field_hash(&now) == k.wrote
            }
            _ => again,
        };
        if live {
            fields.push((Field::Live, KbState::Live.as_str().to_owned()));
        }
        // Settled since (answered, filed, replaced or retired): as the run
        // that finds one leaves it, except an entry that is live again.
        let settled = facts.locked && !live;
        // Told to the person the import named: theirs, so that person stays.
        let told = i.fields.contains_key(Field::Report.as_str())
            && !self.reported_value(i.kind, i.id)?.is_empty();
        for (field, old, wrote) in old {
            let now = match field {
                Some(Field::Live) if live => continue,
                Some(f) => self.value_now(i, &facts, f, &old)?,
                None => None,
            };
            let (Some(field), Some(now)) = (field, now) else {
                kept += 1;
                continue;
            };
            let old = self.as_now(field, old)?;
            if now == old {
                continue;
            }
            if settled || field_hash(&now) != *wrote || (field == Field::Report && told) {
                kept += 1;
                continue;
            }
            match field {
                Field::Report | Field::Asked if !old.is_empty() => {
                    match self.person_again(&old, i.record())? {
                        Some(c) => fields.push((field, self.import_uuid(Record::Contact(c))?)),
                        None => kept += 1,
                    }
                }
                _ => fields.push((field, old)),
            }
        }
        // What was known of the old text comes back with it, whoever verified
        // the import's since.
        if fields.iter().any(|(f, _)| *f == Field::Body)
            && let Some(k) = i.fields.get(Field::Verified.as_str())
            && let Some(old) = &k.old
        {
            fields.push((Field::Verified, old.clone()));
        }
        // The mark is about the person it was made for: it goes back only
        // where they are named again.
        let named = |fields: &[(Field, String)]| fields.iter().any(|(f, _)| *f == Field::Report);
        let before = i.fields.get(Field::Report.as_str());
        let before = before.and_then(|k| k.old.clone());
        let before = before.map(|old| self.as_now(Field::Report, old));
        if let Some(at) = fields.iter().position(|(f, _)| *f == Field::Reported)
            && !named(&fields)
            && before.transpose()?.as_deref() != facts.get(Field::Report)
        {
            fields.remove(at);
            kept += 1;
        }
        Ok((fields, kept))
    }

    /// The person a value named, if the record can still name them: live
    /// (followed through a merge) and visible from it.
    fn person_again(&self, old: &str, record: Record) -> Result<Option<ContactId>> {
        let Some(c) = person_named(&self.conn, old)? else {
            return Ok(None);
        };
        let place = place_of(&self.conn, record)?;
        match self.contact(c) {
            Ok(found) => Ok(visible(found.level, place).then_some(c)),
            Err(Error::NotFound(_)) => Ok(None),
            Err(e) => Err(e),
        }
    }

    /// Whether something that stays names a contact the import created: a
    /// live record as it will be once its values are back, or a contact of
    /// the person's merged into this one.
    fn named_outside(&self, c: ContactId, rows: &Rows, plan: &Plan) -> Result<bool> {
        // Its level goes: so does it, as when that level is deleted.
        let level = match self.contact(c)?.level {
            ContactLevel::All => None,
            ContactLevel::Project(p) => Some(Record::Project(p)),
            ContactLevel::Epic(_, e) => Some(Record::Epic(e)),
        };
        if level.is_some_and(|l| holds(rows, l)) {
            return Ok(false);
        }
        let value = |r: &Revert| {
            r.fields
                .iter()
                .find(|(f, _)| matches!(f, Field::Report | Field::Asked))
                .map(|(_, v)| v.clone())
        };
        let me = self.import_uuid(Record::Contact(c))?;
        for r in &plan.reverts {
            if value(r).as_deref() == Some(&me) && !holds(rows, r.kind.record(r.id)) {
                return Ok(true);
            }
        }
        for u in uses_in(&self.conn, c)? {
            let goes_back = plan
                .reverts
                .iter()
                .any(|r| r.kind.record(r.id) == u.record && value(r).is_some());
            if !holds(rows, u.record) && !goes_back {
                return Ok(true);
            }
        }
        for (m, _) in merged_people(&self.conn)? {
            let its = plan.items.iter().any(|i| {
                i.kind == ImportKind::Contact && i.id == m && i.action == ImportAction::Created
            });
            if !its && person(&self.conn, m)? == c.0 {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// Writes the values back as ordinary edits, each in its history.
    fn put_back(&mut self, r: &Revert, author: Author) -> Result<()> {
        let mut fields = r.fields.clone();
        if !matches!(r.kind, ImportKind::Memory | ImportKind::Document) {
            let fields: Vec<(Field, PlanValue)> = fields
                .into_iter()
                .map(|(f, v)| (f, PlanValue::Text(v)))
                .collect();
            self.patch_item(r.kind, r.id, &fields, &[], author)?;
            return match r.fields.iter().find(|(f, _)| *f == Field::Reported) {
                Some((_, was)) => self.reported_again(r, was, author),
                None => Ok(()),
            };
        }
        let id = KbId(r.id);
        let mut take = |field| {
            let at = fields.iter().position(|(f, _)| *f == field)?;
            Some(fields.remove(at).1)
        };
        if take(Field::Live).is_some() {
            self.kb_make_live(id, author)?;
        }
        let update = KbUpdate {
            expected_rev: None,
            title: take(Field::Title),
            summary: take(Field::Summary),
            edit: take(Field::Body).map_or(KbEdit::Keep, KbEdit::Body),
        };
        let (file, verified) = (take(Field::File), take(Field::Verified));
        self.kb_update_with(id, update, &KbWriteCtx::default(), author)?;
        if let Some((at, by)) = verified.as_deref().and_then(mark) {
            let tx = self.write()?;
            tx.execute(
                "UPDATE kb_entries SET verified_at = ?2, verified_by = ?3 WHERE id = ?1",
                params![id.0, at, by],
            )?;
            tx.commit()?;
        }
        if let Some(v) = file.and_then(|v| serde_json::from_str::<FileVersion>(&v).ok()) {
            let sql = if v.linked {
                "UPDATE kb_links SET blob = ?4
                 WHERE entry_id = ?1 AND kind = 'file' AND target_text = ?3
                   AND folder_id = (SELECT id FROM folders WHERE uuid = ?2)"
            } else {
                "DELETE FROM kb_links WHERE ?4 IS NULL
                   AND entry_id = ?1 AND kind = 'file' AND target_text = ?3
                   AND folder_id = (SELECT id FROM folders WHERE uuid = ?2)"
            };
            let tx = self.write()?;
            tx.execute(sql, params![id.0, v.folder, v.path, v.blob])?;
            tx.commit()?;
        }
        Ok(())
    }

    /// Marks a record reported again, by whom and when it was before.
    fn reported_again(&mut self, r: &Revert, was: &str, author: Author) -> Result<()> {
        let Some((at, by)) = mark(was) else {
            return Ok(());
        };
        let record = r.kind.record(r.id);
        self.set_reported(record, true, author)?;
        let (table, id) = table_of(record);
        let tx = self.write()?;
        tx.execute(
            &format!("UPDATE {table} SET reported_at = ?2, reported_by = ?3 WHERE id = ?1"),
            params![id, at, by],
        )?;
        tx.commit()?;
        Ok(())
    }
}

/// `<ms> <author>`, as [`Field::Reported`] and [`Field::Verified`] hold it.
fn mark(text: &str) -> Option<(i64, Option<Author>)> {
    let (at, by) = text.split_once(' ').unwrap_or((text, ""));
    Some((at.parse().ok()?, Author::parse(by)))
}

/// Writes the fields of an item back.
pub(super) fn save_fields(
    conn: &Connection,
    id: ImportId,
    i: &Item,
    fields: &BTreeMap<String, Known>,
) -> Result<()> {
    conn.execute(
        "UPDATE import_items SET fields = ?4
         WHERE import_id = ?1 AND kind = ?2 AND record_id = ?3",
        params![
            id.0,
            i.kind.as_str(),
            i.id,
            serde_json::to_string(fields).expect("json")
        ],
    )?;
    Ok(())
}

/// Gives up a key the import bound, or hands it back to the import that
/// held it, with the hashes it had then: the next run compares with those.
fn release_key(conn: &Connection, import: &Import, i: &Item) -> Result<()> {
    let Some(key) = &i.key else {
        return Ok(());
    };
    let held: Option<String> = conn
        .query_row(
            "SELECT fields FROM import_keys
             WHERE project_id = ?1 AND key = ?2 AND import_id = ?3",
            params![import.project.0, key, import.id.0],
            |r| r.get(0),
        )
        .optional()?;
    let Some(held) = held else {
        return Ok(());
    };
    match i.previous.filter(|_| !i.bound) {
        None => conn.execute(
            "DELETE FROM import_keys WHERE project_id = ?1 AND key = ?2",
            params![import.project.0, key],
        )?,
        Some(previous) => {
            let mut hashes: BTreeMap<String, String> =
                serde_json::from_str(&held).unwrap_or_default();
            for (name, k) in &i.fields {
                // Given back at an earlier undo: the hash there is the
                // holder's own.
                if k.wrote.is_empty() {
                    continue;
                }
                match &k.was {
                    Some(h) => hashes.insert(name.clone(), h.clone()),
                    None => hashes.remove(name),
                };
            }
            // The derived key it replaced comes back under its own name.
            conn.execute(
                "UPDATE import_keys SET import_id = ?3, fields = ?4, key = coalesce(?5, key),
                        derived = CASE WHEN ?5 IS NULL THEN derived ELSE 1 END,
                        base = CASE WHEN ?5 IS NULL THEN base END
                 WHERE project_id = ?1 AND key = ?2",
                params![
                    import.project.0,
                    key,
                    previous,
                    serde_json::to_string(&hashes).expect("json"),
                    i.base
                ],
            )?
        }
    };
    Ok(())
}
