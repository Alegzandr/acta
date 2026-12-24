//! Soft delete, the trash and restore (ADR 0006).
//!
//! Deleting marks the record and everything under it with the same
//! `deleted_at`, `deleted_by` and batch id; nothing is erased. Records keep their
//! parent and position, so a restore puts them back where they were, with
//! everything that was deleted together with them. The trash lists what was
//! deleted on its own, not the descendants that went with it. Records stay
//! restorable for 30 days, then the app's daily maintenance deletes them for
//! good (trash_dates.rs). The human may do it before that, for a selection
//! or the whole trash ([`Store::trash_purge`], purge.rs; ADR 0006,
//! amendments of 2026-11-22 and 2026-12-24).
//!
//! An undone import (ADR 0020, 5) is one row, whatever its delete batch
//! holds: it is restored (imports_restore.rs) and purged as a whole.

use super::Store;
use super::imports_restore::RestoredImport;
use super::purge::{KINDS, Rows};
use super::trash_dates::{Leaves, drop_stale, forget_near_dates, is_trashed, leaves};
use crate::error::{Error, Result};
use crate::model::{
    AttachmentId, Author, ContactId, EntryId, EpicId, EventKind, FolderId, ImportId, KbId, NoteId,
    Page, PageReq, ProjectId, QuestionId, Record, TopicId, TranscriptId, VaultEntryId,
};
use crate::time::{MS_PER_DAY, now_ms};
use rusqlite::{OptionalExtension, params};
use std::collections::{HashMap, HashSet};

/// What identifies one delete: its batch id, or for records trashed
/// before batches existed (or imported trashed) their deletion time.
pub(super) const BATCH: &str = "coalesce(deleted_batch, CAST(deleted_at AS TEXT))";

/// How long a record stays in the trash.
pub const TRASH_RETENTION_MS: i64 = 30 * MS_PER_DAY;

/// What a row of the trash stands for.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum TrashRow {
    /// A record deleted on its own, with what went with it.
    Record(Record),
    /// An undone import, with every record of its delete batch.
    Import(ImportId),
}

impl TrashRow {
    pub fn record(self) -> Option<Record> {
        match self {
            TrashRow::Record(r) => Some(r),
            TrashRow::Import(_) => None,
        }
    }
}

impl From<Record> for TrashRow {
    fn from(r: Record) -> TrashRow {
        TrashRow::Record(r)
    }
}

impl From<ImportId> for TrashRow {
    fn from(i: ImportId) -> TrashRow {
        TrashRow::Import(i)
    }
}

impl PartialEq<Record> for TrashRow {
    fn eq(&self, other: &Record) -> bool {
        self.record() == Some(*other)
    }
}

impl std::fmt::Display for TrashRow {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            TrashRow::Record(r) => r.fmt(f),
            TrashRow::Import(i) => i.fmt(f),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TrashItem {
    pub record: TrashRow,
    pub project: ProjectId,
    /// Title, or the start of the text for entries and notes; the source
    /// labels of an import.
    pub label: String,
    pub deleted_at: i64,
    pub deleted_by: Author,
    /// When it goes for good.
    pub leaves: Leaves,
    /// A contact: how many records name it, live or trashed.
    pub named: u64,
    /// The rows of the trash it is under, the nearest first: it cannot be
    /// restored before the last one, and goes with any of them. An import
    /// also waits for an undone import it adds to, which does not take it.
    pub above: Vec<TrashRow>,
    /// The title of the last one of `above`; none for an import, which is
    /// named by its id alone.
    pub parent_label: Option<String>,
    /// Set for an undone import.
    pub import: Option<Box<TrashImport>>,
}

/// What the row of an undone import says beyond any other row's.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TrashImport {
    /// Its project's title, also when the project is in the trash with it.
    pub project_title: String,
    /// What a restore brings back, without the link's folder and Acta's own
    /// timeline events.
    pub records: u64,
    /// The same by kind, named as in [`super::PurgeReport::counts`], except
    /// that knowledge is `memory` and `document`.
    pub counts: Vec<(&'static str, u64)>,
    /// The rows deleted on their own that are under it: it is not deleted
    /// for good by hand without them.
    pub separate: Vec<TrashRow>,
    /// It cannot be restored: this import holds one of its keys now.
    pub rebound: Option<ImportId>,
}

/// What became of the records an undo put in the trash
/// ([`Store::import_in_trash`]).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ImportTrash {
    /// They wait there, as the import's row.
    Waiting,
    /// None of it is there, and nothing was deleted for good: the import only
    /// updated, or it is not undone.
    Nothing,
    /// They were deleted for good, or the last of them.
    Purged,
}

impl TrashItem {
    /// Why it cannot be restored now, known before any click.
    pub fn blocked(&self) -> Option<RestoreBlocked> {
        match (self.above.last(), &self.import) {
            (Some(row), _) => Some(RestoreBlocked::First(*row)),
            (None, Some(i)) => i.rebound.map(RestoreBlocked::Rebound),
            (None, None) => None,
        }
    }
}

/// Why a row of the trash cannot be restored.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RestoreBlocked {
    /// This row comes back first.
    First(TrashRow),
    /// An import: this one has imported the same things since.
    Rebound(ImportId),
}

impl From<RestoreBlocked> for Error {
    fn from(b: RestoreBlocked) -> Error {
        match b {
            RestoreBlocked::First(row) => Error::ParentDeleted(row.to_string()),
            RestoreBlocked::Rebound(i) => Error::Invalid(format!(
                "{i} has imported the same things since; undo it first"
            )),
        }
    }
}

/// What [`Store::restore_many`] did.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct RestoredMany {
    /// In the order they came back: what holds a record before it.
    pub restored: Vec<TrashRow>,
    /// The imports among them, and what did not come back with each.
    pub imports: Vec<RestoredImport>,
    pub refused: Vec<(TrashRow, Refused)>,
}

/// Why a record did not come back.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refused {
    /// What holds it is still in the trash.
    ParentInTrash,
    /// A contact merged into another, which has its uses.
    Merged,
    /// Deleted for good meanwhile.
    Gone,
    /// An import: this one has imported the same things since.
    Rebound(ImportId),
}

/// Containers before what they hold.
pub(super) fn rank(row: TrashRow) -> u8 {
    let TrashRow::Record(record) = row else {
        // It may hold a project.
        return 0;
    };
    match record {
        Record::Project(_) => 0,
        Record::Epic(_) => 1,
        Record::Topic(_) => 2,
        Record::Note(_) | Record::Contact(_) => 3,
        Record::Entry(_)
        | Record::Kb(_)
        | Record::Folder(_)
        | Record::Question(_)
        | Record::Transcript(_)
        | Record::VaultEntry(_) => 4,
        Record::Attachment(_) => 5,
    }
}

/// The tables under a row, as `(table, condition)` pairs on its local id.
pub(super) fn cascade(row: impl Into<TrashRow>) -> Vec<(&'static str, String)> {
    let record = match row.into() {
        TrashRow::Record(r) => r,
        TrashRow::Import(i) => return import_cascade(i),
    };
    match record {
        Record::Project(ProjectId(id)) => [
            "projects",
            "epics",
            "topics",
            "notes",
            "kb_entries",
            "folders",
            "questions",
            "contacts",
            "attachments",
            "transcripts",
            "vault_entries",
        ]
        .iter()
        .map(|t| {
            let col = if *t == "projects" { "id" } else { "project_id" };
            (*t, format!("{col} = {id}"))
        })
        .chain([(
            "entries",
            format!("topic_id IN (SELECT id FROM topics WHERE project_id = {id})"),
        )])
        .collect(),
        Record::Epic(EpicId(id)) => {
            let topics = format!("SELECT id FROM topics WHERE epic_id = {id}");
            vec![
                ("epics", format!("id = {id}")),
                ("topics", format!("epic_id = {id}")),
                ("entries", format!("topic_id IN ({topics})")),
                (
                    "kb_entries",
                    format!("epic_id = {id} OR topic_id IN ({topics})"),
                ),
                (
                    "folders",
                    format!("epic_id = {id} OR topic_id IN ({topics})"),
                ),
                (
                    "questions",
                    format!("epic_id = {id} OR topic_id IN ({topics})"),
                ),
                // An epic's contacts go with it (data.md request 22), and
                // its vault entries (components-vault.md, Levels).
                ("contacts", format!("epic_id = {id}")),
                ("vault_entries", format!("epic_id = {id}")),
                (
                    "transcripts",
                    format!("epic_id = {id} OR topic_id IN ({topics})"),
                ),
                (
                    "attachments",
                    format!(
                        "epic_id = {id} OR topic_id IN ({topics})
                         OR entry_id IN (SELECT id FROM entries WHERE topic_id IN ({topics}))"
                    ),
                ),
            ]
        }
        Record::Topic(TopicId(id)) => vec![
            ("topics", format!("id = {id}")),
            ("entries", format!("topic_id = {id}")),
            ("kb_entries", format!("topic_id = {id}")),
            ("folders", format!("topic_id = {id}")),
            ("questions", format!("topic_id = {id}")),
            ("transcripts", format!("topic_id = {id}")),
            (
                "attachments",
                format!(
                    "topic_id = {id} OR entry_id IN (SELECT id FROM entries WHERE topic_id = {id})"
                ),
            ),
        ],
        Record::Entry(EntryId(id)) => vec![
            ("entries", format!("id = {id}")),
            ("attachments", format!("entry_id = {id}")),
        ],
        Record::Note(NoteId(id)) => vec![
            ("notes", format!("id = {id}")),
            ("attachments", format!("note_id = {id}")),
        ],
        Record::Kb(KbId(id)) => vec![("kb_entries", format!("id = {id}"))],
        Record::Folder(FolderId(id)) => vec![("folders", format!("id = {id}"))],
        Record::Question(QuestionId(id)) => vec![("questions", format!("id = {id}"))],
        Record::Contact(ContactId(id)) => vec![("contacts", format!("id = {id}"))],
        Record::Attachment(AttachmentId(id)) => vec![("attachments", format!("id = {id}"))],
        Record::Transcript(TranscriptId(id)) => vec![("transcripts", format!("id = {id}"))],
        Record::VaultEntry(VaultEntryId(id)) => vec![("vault_entries", format!("id = {id}"))],
    }
}

/// The delete batch of an undone import and everything under it.
fn import_cascade(ImportId(id): ImportId) -> Vec<(&'static str, String)> {
    let batch = format!(
        "deleted_batch = (SELECT uuid FROM imports WHERE id = {id} AND undone_at IS NOT NULL)"
    );
    let of = |table: &str| format!("SELECT id FROM {table} WHERE {batch}");
    let in_project = format!("{batch} OR project_id IN ({})", of("projects"));
    let in_epic = format!("{in_project} OR epic_id IN ({})", of("epics"));
    let topics = format!("SELECT id FROM topics WHERE {in_epic}");
    let in_topic = format!("{in_epic} OR topic_id IN ({topics})");
    let entries = format!("{batch} OR topic_id IN ({topics})");
    let files = format!(
        "{in_topic} OR note_id IN ({}) OR entry_id IN (SELECT id FROM entries WHERE {entries})",
        of("notes")
    );
    vec![
        ("projects", batch.clone()),
        ("epics", in_project.clone()),
        ("topics", in_epic.clone()),
        ("entries", entries),
        ("notes", in_project),
        ("kb_entries", in_topic.clone()),
        ("folders", in_topic.clone()),
        ("questions", in_topic.clone()),
        ("contacts", in_epic.clone()),
        ("attachments", files),
        ("transcripts", in_topic),
        ("vault_entries", in_epic),
    ]
}

/// SQL: a row of any kind has the delete batch `uuid` (a column).
pub(super) fn any_in_batch(uuid: &str) -> String {
    let each: Vec<String> = KINDS
        .iter()
        .map(|(t, _)| format!("EXISTS (SELECT 1 FROM {t} b WHERE b.deleted_batch = {uuid})"))
        .collect();
    format!("({})", each.join(" OR "))
}

pub(super) fn table_of(record: Record) -> (&'static str, i64) {
    match record {
        Record::Project(id) => ("projects", id.0),
        Record::Epic(id) => ("epics", id.0),
        Record::Topic(id) => ("topics", id.0),
        Record::Entry(id) => ("entries", id.0),
        Record::Note(id) => ("notes", id.0),
        Record::Kb(id) => ("kb_entries", id.0),
        Record::Folder(id) => ("folders", id.0),
        Record::Question(id) => ("questions", id.0),
        Record::Contact(id) => ("contacts", id.0),
        Record::Attachment(id) => ("attachments", id.0),
        Record::Transcript(id) => ("transcripts", id.0),
        Record::VaultEntry(id) => ("vault_entries", id.0),
    }
}

/// The record of a row, the inverse of [`table_of`].
pub(super) fn record_in(table: &str, id: i64) -> Record {
    match table {
        "projects" => Record::Project(ProjectId(id)),
        "epics" => Record::Epic(EpicId(id)),
        "topics" => Record::Topic(TopicId(id)),
        "entries" => Record::Entry(EntryId(id)),
        "notes" => Record::Note(NoteId(id)),
        "kb_entries" => Record::Kb(KbId(id)),
        "questions" => Record::Question(QuestionId(id)),
        "contacts" => Record::Contact(ContactId(id)),
        "attachments" => Record::Attachment(AttachmentId(id)),
        "transcripts" => Record::Transcript(TranscriptId(id)),
        "vault_entries" => Record::VaultEntry(VaultEntryId(id)),
        _ => Record::Folder(FolderId(id)),
    }
}

/// The record `record` is directly under, read from its row.
fn parent_of(tx: &rusqlite::Connection, record: Record) -> Result<Option<Record>> {
    let one = |sql: &str, id: i64| -> rusqlite::Result<(Option<i64>, Option<i64>, Option<i64>)> {
        tx.query_row(sql, [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
    };
    let (p, e, t) = match record {
        Record::Project(_) => return Ok(None),
        // An attachment's parent is its owner: a note, an entry, or the
        // topic or epic whose description holds it.
        Record::Attachment(id) => {
            let (n, en, t, e): (Option<i64>, Option<i64>, Option<i64>, Option<i64>) = tx
                .query_row(
                    "SELECT note_id, entry_id, topic_id, epic_id FROM attachments WHERE id = ?1",
                    [id.0],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                )?;
            return Ok(match (n, en, t, e) {
                (Some(n), ..) => Some(Record::Note(NoteId(n))),
                (_, Some(en), ..) => Some(Record::Entry(EntryId(en))),
                (_, _, Some(t), _) => Some(Record::Topic(TopicId(t))),
                (_, _, _, Some(e)) => Some(Record::Epic(EpicId(e))),
                _ => None,
            });
        }
        Record::Epic(id) => one(
            "SELECT project_id, NULL, NULL FROM epics WHERE id = ?1",
            id.0,
        )?,
        Record::Topic(id) => one(
            "SELECT project_id, epic_id, NULL FROM topics WHERE id = ?1",
            id.0,
        )?,
        Record::Entry(id) => one(
            "SELECT NULL, NULL, topic_id FROM entries WHERE id = ?1",
            id.0,
        )?,
        Record::Note(id) => one(
            "SELECT project_id, NULL, NULL FROM notes WHERE id = ?1",
            id.0,
        )?,
        Record::Kb(id) => one(
            "SELECT project_id, epic_id, topic_id FROM kb_entries WHERE id = ?1",
            id.0,
        )?,
        Record::Folder(id) => one(
            "SELECT project_id, epic_id, topic_id FROM folders WHERE id = ?1",
            id.0,
        )?,
        Record::Question(id) => one(
            "SELECT project_id, epic_id, topic_id FROM questions WHERE id = ?1",
            id.0,
        )?,
        Record::Contact(id) => one(
            "SELECT project_id, epic_id, NULL FROM contacts WHERE id = ?1",
            id.0,
        )?,
        Record::Transcript(id) => one(
            "SELECT project_id, epic_id, topic_id FROM transcripts WHERE id = ?1",
            id.0,
        )?,
        Record::VaultEntry(id) => one(
            "SELECT project_id, epic_id, NULL FROM vault_entries WHERE id = ?1",
            id.0,
        )?,
    };
    Ok(match (p, e, t) {
        (_, _, Some(t)) => Some(Record::Topic(TopicId(t))),
        (_, Some(e), None) => Some(Record::Epic(EpicId(e))),
        (Some(p), None, None) => Some(Record::Project(ProjectId(p))),
        _ => None,
    })
}

/// The undone import a record in the trash went with, if any.
pub(super) fn undone_with(tx: &rusqlite::Connection, record: Record) -> Result<Option<ImportId>> {
    let (table, id) = table_of(record);
    Ok(tx
        .query_row(
            &format!(
                "SELECT i.id FROM {table} x JOIN imports i ON i.uuid = x.deleted_batch
                 WHERE x.id = ?1 AND i.undone_at IS NOT NULL"
            ),
            [id],
            |r| Ok(ImportId(r.get(0)?)),
        )
        .optional()?)
}

/// Everything `record` is under that is in the trash, the nearest first;
/// what went with an undone import is that import.
pub(super) fn trashed_above(tx: &rusqlite::Connection, record: Record) -> Result<Vec<TrashRow>> {
    let mut above = Vec::new();
    let mut at = record;
    while let Some(parent) = parent_of(tx, at)? {
        if is_trashed(tx, parent)? {
            let row = undone_with(tx, parent)?.map_or(parent.into(), TrashRow::Import);
            if !above.contains(&row) {
                above.push(row);
            }
        }
        at = parent;
    }
    Ok(above)
}

/// The same for an undone import: what its own rows are under, then the
/// undone imports whose records it changed. The one trashed last is the
/// last: a container is deleted after what is in it.
pub(super) fn import_above(store: &Store, id: ImportId) -> Result<Vec<TrashRow>> {
    let tx = &store.conn;
    let mut above: Vec<TrashRow> = Vec::new();
    for (table, parents) in [
        ("epics", "project_id"),
        ("topics", "project_id, epic_id"),
        ("entries", "topic_id"),
        ("notes", "project_id"),
        ("kb_entries", "project_id, epic_id, topic_id"),
        ("folders", "project_id, epic_id, topic_id"),
        ("questions", "project_id, epic_id, topic_id"),
        ("contacts", "project_id, epic_id"),
        ("attachments", "note_id, entry_id, topic_id, epic_id"),
        ("transcripts", "project_id, epic_id, topic_id"),
        ("vault_entries", "project_id, epic_id"),
    ] {
        // One row of the batch under each parent.
        let ids: Vec<i64> = tx
            .prepare(&format!(
                "SELECT min(id) FROM {table}
                 WHERE deleted_batch = (SELECT uuid FROM imports WHERE id = ?1) GROUP BY {parents}"
            ))?
            .query_map([id.0], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        for one in ids {
            let mut chain = trashed_above(tx, record_in(table, one))?;
            // Under the import itself, what is nearer does not hold it back:
            // each would wait for the other.
            if let Some(me) = chain.iter().position(|r| *r == TrashRow::Import(id)) {
                chain.drain(..=me);
            }
            above.extend(chain);
        }
    }
    above.extend(
        super::imports_restore::undone_before(store, id)?
            .into_iter()
            .map(TrashRow::Import),
    );
    let mut dated = Vec::new();
    for row in above {
        if !dated.iter().any(|(_, r)| *r == row) {
            dated.push((deleted_at(tx, row)?, row));
        }
    }
    dated.sort_by_key(|(at, _)| *at);
    Ok(dated.into_iter().map(|(_, row)| row).collect())
}

fn deleted_at(tx: &rusqlite::Connection, row: TrashRow) -> Result<Option<i64>> {
    let (table, col, id) = match row {
        TrashRow::Record(r) => {
            let (table, id) = table_of(r);
            (table, "deleted_at", id)
        }
        TrashRow::Import(i) => ("imports", "undone_at", i.0),
    };
    Ok(tx.query_row(
        &format!("SELECT {col} FROM {table} WHERE id = ?1"),
        [id],
        |r| r.get(0),
    )?)
}

/// What an undone import holds, by kind, as its row counts it; with
/// `within`, those of its records alone.
pub(super) fn import_counts(
    tx: &rusqlite::Connection,
    id: ImportId,
    within: Option<&Rows>,
) -> Result<Vec<(&'static str, u64)>> {
    let mut counts = Vec::new();
    for (table, kind) in KINDS {
        let split = match table {
            "entries" => vec![(kind, "x.kind <> 'system'")],
            "folders" => vec![(kind, "x.id IS NOT i.folder_id")],
            "kb_entries" => vec![
                ("memory", "x.kind = 'memory'"),
                ("document", "x.kind = 'document'"),
            ],
            _ => vec![(kind, "true")],
        };
        for (kind, cond) in split {
            let inside = match within {
                Some(rows) => format!(" AND x.id IN ({})", super::purge::set(rows, table)),
                None => String::new(),
            };
            let n: i64 = tx.query_row(
                &format!(
                    "SELECT count(*) FROM {table} x JOIN imports i ON i.uuid = x.deleted_batch
                     WHERE i.id = ?1 AND i.undone_at IS NOT NULL AND {cond}{inside}"
                ),
                [id.0],
                |r| r.get(0),
            )?;
            if n > 0 {
                counts.push((kind, n as u64));
            }
        }
    }
    Ok(counts)
}

/// Brings back what holds the records an import left live, at every depth
/// (data.md 11, request 30): those containers alone, stamped as written
/// now. What was deleted with them stays in the trash. Returns how many of
/// `trashed`, the containers in the trash before the import, came back
/// this way or with their own newer version from the file.
pub(super) fn revive_above(
    tx: &rusqlite::Connection,
    live: &[Record],
    trashed: &HashMap<Record, String>,
    author: Author,
    now: i64,
) -> Result<i64> {
    let mut seen = HashSet::new();
    let mut revived = 0;
    for &record in live {
        let mut at = record;
        while let Some(above) = parent_of(tx, at)? {
            at = above;
            if !seen.insert(above) {
                // What is above it was seen too.
                break;
            }
            revived += i64::from(trashed.contains_key(&above));
            if !is_trashed(tx, above)? {
                continue;
            }
            let (table, id) = table_of(above);
            tx.execute(
                &format!(
                    "UPDATE {table} SET deleted_at = NULL, deleted_by = NULL, deleted_batch = NULL,
                            updated_at = ?2, updated_by = ?3 WHERE id = ?1"
                ),
                params![id, now, author],
            )?;
            if let Record::Topic(t) = above {
                super::timeline::system_event(tx, t, EventKind::Restored, None, None, author, now)?;
            }
        }
    }
    // Also after the merge itself brought records back.
    drop_stale(tx)?;
    // What went with a container is a row of its own once that container is
    // back, or deleted anew by the file, and nobody saw its date until now.
    let now_trashed = trashed_containers(tx)?;
    for (&container, batch) in trashed {
        if now_trashed.get(&container) != Some(batch) {
            forget_near_dates(tx, container, now)?;
        }
    }
    Ok(revived)
}

/// Every record in the trash that can hold others, with its delete batch.
pub(super) fn trashed_containers(tx: &rusqlite::Connection) -> Result<HashMap<Record, String>> {
    let mut all = HashMap::new();
    for table in ["projects", "epics", "topics", "notes", "entries"] {
        let mut stmt = tx.prepare(&format!(
            "SELECT id, {BATCH} FROM {table} WHERE deleted_at IS NOT NULL"
        ))?;
        for row in stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))? {
            let (id, batch) = row?;
            all.insert(record_in(table, id), batch);
        }
    }
    Ok(all)
}

/// The name a trash row shows for a record that can hold others.
fn label_of(tx: &rusqlite::Connection, record: Record) -> Result<String> {
    let (table, id) = table_of(record);
    let col = match record {
        Record::Note(_) | Record::Entry(_) => "substr(text, 1, 80)",
        _ => "title",
    };
    Ok(tx.query_row(
        &format!("SELECT {col} FROM {table} WHERE id = ?1"),
        [id],
        |r| r.get(0),
    )?)
}

impl Store {
    /// Moves a record and everything under it to the trash.
    pub fn delete(&mut self, record: Record, author: Author) -> Result<()> {
        // ADR 0016, 4: only the user deletes a transcript.
        if matches!(record, Record::Transcript(_)) && author == Author::Claude {
            return Err(Error::Invalid("only the user deletes a transcript".into()));
        }
        // ADR 0018, 5: Claude Code never changes a vault entry.
        if matches!(record, Record::VaultEntry(_)) && author == Author::Claude {
            return Err(Error::Invalid("only the user deletes a vault entry".into()));
        }
        let (table, id) = table_of(record);
        let tx = self.write()?;
        let live: Option<i64> = tx
            .query_row(
                &format!("SELECT id FROM {table} WHERE id = ?1 AND deleted_at IS NULL"),
                [id],
                |r| r.get(0),
            )
            .optional()?;
        if live.is_none() {
            return Err(Error::NotFound(record.to_string()));
        }
        let now = now_ms();
        // Everything this delete trashes shares one batch id, so a restore
        // brings back exactly that set, even within the same millisecond.
        let batch = super::new_uuid();
        for (t, cond) in cascade(record) {
            tx.execute(
                &format!(
                    "UPDATE {t} SET deleted_at = ?1, deleted_by = ?2, deleted_batch = ?3
                     WHERE ({cond}) AND deleted_at IS NULL"
                ),
                params![now, author, batch],
            )?;
        }
        tx.commit()?;
        let _ = self.refresh_link_index();
        Ok(())
    }

    /// Restores a trashed record where it was, with what was deleted with it.
    pub fn restore(&mut self, record: Record, author: Author) -> Result<()> {
        if matches!(record, Record::VaultEntry(_)) && author == Author::Claude {
            return Err(Error::Invalid(
                "only the user restores a vault entry".into(),
            ));
        }
        let (table, id) = table_of(record);
        let tx = self.write()?;
        let batch: Option<String> = tx
            .query_row(
                &format!("SELECT {BATCH} FROM {table} WHERE id = ?1"),
                [id],
                |r| r.get(0),
            )
            .optional()?
            .ok_or_else(|| Error::NotFound(record.to_string()))?;
        let Some(batch) = batch else {
            return Ok(());
        };
        // It comes back with the whole import it went with.
        if let Some(i) = undone_with(&tx, record)? {
            return Err(Error::ParentDeleted(i.to_string()));
        }
        // A merged contact's uses went to the contact it was merged into:
        // restoring it would bring back a duplicate that names nothing.
        if let Record::Contact(c) = record {
            let into: Option<i64> = tx.query_row(
                "SELECT merged_into FROM contacts WHERE id = ?1",
                [c.0],
                |r| r.get(0),
            )?;
            if let Some(into) = into {
                return Err(Error::Invalid(format!(
                    "{record} was merged into {}; its uses are there",
                    ContactId(into)
                )));
            }
        }
        // Restoring under something trashed would leave it out of reach:
        // named from the outside in, the way it can be brought back.
        if let Some(outermost) = trashed_above(&tx, record)?.last() {
            return Err(Error::ParentDeleted(outermost.to_string()));
        }
        let now = now_ms();
        let mut knowledge = Vec::new();
        for (t, cond) in cascade(record) {
            let back = tx
                .prepare(&format!(
                    "UPDATE {t} SET deleted_at = NULL, deleted_by = NULL, deleted_batch = NULL,
                            updated_at = ?2, updated_by = ?3
                     WHERE ({cond}) AND deleted_at IS NOT NULL AND {BATCH} = ?1 RETURNING id"
                ))?
                .query_map(params![batch, now, author], |r| r.get(0))?
                .collect::<rusqlite::Result<Vec<i64>>>()?;
            if t == "kb_entries" {
                knowledge = back;
            }
        }
        super::kb_quality::live_without_successor(&tx, &knowledge, author, now)?;
        drop_stale(&tx)?;
        if let Record::Topic(t) = record {
            super::timeline::system_event(&tx, t, EventKind::Restored, None, None, author, now)?;
        }
        // A file restored on its own goes back at the end of its strip.
        if let Record::Attachment(a) = record {
            tx.execute(
                "UPDATE attachments SET position = (
                     SELECT coalesce(max(o.position), 0) + 1 FROM attachments o
                     WHERE o.id <> attachments.id
                       AND (o.note_id IS attachments.note_id AND o.entry_id IS attachments.entry_id
                            AND o.topic_id IS attachments.topic_id AND o.epic_id IS attachments.epic_id))
                 WHERE id = ?1",
                [a.0],
            )?;
        }
        // A contact moved while these records were in the trash may no
        // longer be visible from them: widen it, as a move would.
        let lifts = super::people::lift_out_of_scope(&tx, author, now)?;
        tx.commit()?;
        self.lifts.borrow_mut().extend(lifts);
        let _ = self.refresh_link_index();
        Ok(())
    }

    /// Restores several rows in one transaction, containers first, so a
    /// topic comes back after the epic or the import chosen with it. What
    /// cannot come back is left in the trash and returned with the reason;
    /// one that is already back is neither. Any other error restores nothing.
    ///
    /// The settings file of an import's folder is written after the commit,
    /// as a file cannot roll back: inside a caller's transaction it is left
    /// ([`RestoredImport::settings_left`]).
    pub fn restore_many<R: Into<TrashRow> + Copy>(
        &mut self,
        rows: &[R],
        author: Author,
    ) -> Result<RestoredMany> {
        let mut rows: Vec<TrashRow> = rows.iter().map(|r| (*r).into()).collect();
        rows.sort_by_key(|r| rank(*r));
        let (mut done, back) = self.atomically(|store| {
            let mut done = RestoredMany::default();
            let mut back = Vec::new();
            // An import and an epic can each hold the other's: again while
            // something came back.
            loop {
                let before = rows.len();
                let mut refused = Vec::new();
                for row in std::mem::take(&mut rows) {
                    let again = match row {
                        TrashRow::Record(r) => store.restore_one(r, author)?,
                        TrashRow::Import(i) => match store.restore_import_in(i, author)? {
                            Ok(None) => Ok(false),
                            Ok(Some(b)) => {
                                back.push(b);
                                Ok(true)
                            }
                            Err(why) => Err(why),
                        },
                    };
                    match again {
                        Ok(true) => done.restored.push(row),
                        Ok(false) => {}
                        Err(why) => refused.push((row, why)),
                    }
                }
                if refused.is_empty() || refused.len() == before {
                    done.refused = refused;
                    return Ok((done, back));
                }
                rows = refused.into_iter().map(|(row, _)| row).collect();
            }
        })?;
        if !back.is_empty() {
            // The hooks' pre-check file, from what was committed.
            let _ = self.refresh_link_index();
        }
        for b in back {
            done.imports.push(self.import_link_again(b));
        }
        Ok(done)
    }

    /// Restores a record: false when it is already back.
    fn restore_one(
        &mut self,
        record: Record,
        author: Author,
    ) -> Result<std::result::Result<bool, Refused>> {
        if !is_trashed(&self.conn, record)? {
            let (table, id) = table_of(record);
            let exists: bool = self.conn.query_row(
                &format!("SELECT EXISTS (SELECT 1 FROM {table} WHERE id = ?1)"),
                [id],
                |r| r.get(0),
            )?;
            return Ok(if exists {
                Ok(false)
            } else {
                Err(Refused::Gone)
            });
        }
        if let Record::Contact(c) = record
            && self.contact_any(c)?.merged_into.is_some()
        {
            return Ok(Err(Refused::Merged));
        }
        match self.restore(record, author) {
            Ok(()) => Ok(Ok(true)),
            Err(Error::ParentDeleted(_)) => Ok(Err(Refused::ParentInTrash)),
            Err(e) => Err(e),
        }
    }

    /// What the trash holds of an undone import.
    pub fn import_in_trash(&self, id: ImportId) -> Result<ImportTrash> {
        if is_trashed(&self.conn, id)? {
            return Ok(ImportTrash::Waiting);
        }
        let purged = self.conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM imports WHERE id = ?1 AND undone_at IS NOT NULL AND purged)",
            [id.0],
            |r| r.get(0),
        )?;
        Ok(if purged {
            ImportTrash::Purged
        } else {
            ImportTrash::Nothing
        })
    }

    /// What was deleted on its own, newest first.
    pub fn trash(&self, page: PageReq) -> Result<Page<TrashItem>> {
        let (offset, limit) = page.clamped();
        let now = now_ms();
        let all = roots(&self.conn)?;
        let total = all.len() as i64;
        let rows: HashSet<TrashRow> = all.iter().map(|(row, _)| *row).collect();
        let items = all
            .iter()
            .skip(offset as usize)
            .take(limit as usize)
            .map(|(row, root)| {
                let row = *row;
                let (mut above, import) = match row {
                    TrashRow::Record(r) => (trashed_above(&self.conn, r)?, None),
                    TrashRow::Import(i) => (
                        import_above(self, i)?,
                        Some(Box::new(self.trash_import(i, root.project, &all)?)),
                    ),
                };
                // What went with a project has no row: it comes back with it.
                above.retain(|r| rows.contains(r));
                Ok(TrashItem {
                    record: row,
                    project: root.project,
                    label: match row {
                        TrashRow::Record(_) => root.label.clone(),
                        TrashRow::Import(i) => self.import_record(i)?.sources().join(", "),
                    },
                    deleted_at: root.deleted_at,
                    deleted_by: root.deleted_by,
                    leaves: leaves(&self.conn, row, now)?,
                    named: match row {
                        TrashRow::Record(Record::Contact(c)) => {
                            super::purge::named_outside(&self.conn, c.0, &Default::default())?
                        }
                        _ => 0,
                    },
                    parent_label: match above.last() {
                        Some(TrashRow::Record(last)) => Some(label_of(&self.conn, *last)?),
                        _ => None,
                    },
                    above,
                    import,
                })
            })
            .collect::<Result<_>>()?;
        Ok(Page {
            items,
            total,
            offset,
            capped: false,
        })
    }

    fn trash_import(
        &self,
        id: ImportId,
        project: ProjectId,
        rows: &[(TrashRow, Root)],
    ) -> Result<TrashImport> {
        let counts = import_counts(&self.conn, id, None)?;
        Ok(TrashImport {
            project_title: label_of(&self.conn, Record::Project(project))?,
            records: counts.iter().map(|(_, n)| n).sum(),
            counts,
            separate: super::purge::separate_rows(&self.conn, id, rows.iter().map(|(r, _)| *r))?,
            rebound: self.import_rebound(id)?,
        })
    }
}

/// A row of the trash: what was deleted on its own, or an undone import.
pub(super) struct Root {
    project: ProjectId,
    label: String,
    deleted_at: i64,
    deleted_by: Author,
}

/// Every row of the trash, newest first.
pub(super) fn roots(conn: &rusqlite::Connection) -> Result<Vec<(TrashRow, Root)>> {
    let sql = "
            SELECT 'projects', x.id, x.id, x.title, x.deleted_at, x.deleted_by, x.deleted_batch FROM projects x
             WHERE x.deleted_at IS NOT NULL
            UNION ALL
            SELECT 'epics', x.id, x.project_id, x.title, x.deleted_at, x.deleted_by, x.deleted_batch FROM epics x
             JOIN projects p ON p.id = x.project_id
             WHERE x.deleted_at IS NOT NULL AND coalesce(p.deleted_batch, CAST(p.deleted_at AS TEXT)) IS NOT coalesce(x.deleted_batch, CAST(x.deleted_at AS TEXT))
            UNION ALL
            SELECT 'topics', x.id, x.project_id, x.title, x.deleted_at, x.deleted_by, x.deleted_batch FROM topics x
             JOIN projects p ON p.id = x.project_id LEFT JOIN epics e ON e.id = x.epic_id
             WHERE x.deleted_at IS NOT NULL AND coalesce(p.deleted_batch, CAST(p.deleted_at AS TEXT)) IS NOT coalesce(x.deleted_batch, CAST(x.deleted_at AS TEXT))
               AND coalesce(e.deleted_batch, CAST(e.deleted_at AS TEXT)) IS NOT coalesce(x.deleted_batch, CAST(x.deleted_at AS TEXT))
            UNION ALL
            SELECT 'entries', x.id, t.project_id, substr(x.text, 1, 80), x.deleted_at, x.deleted_by, x.deleted_batch FROM entries x
             JOIN topics t ON t.id = x.topic_id
             WHERE x.deleted_at IS NOT NULL AND coalesce(t.deleted_batch, CAST(t.deleted_at AS TEXT)) IS NOT coalesce(x.deleted_batch, CAST(x.deleted_at AS TEXT))
            UNION ALL
            SELECT 'notes', x.id, x.project_id, substr(x.text, 1, 80), x.deleted_at, x.deleted_by, x.deleted_batch FROM notes x
             JOIN projects p ON p.id = x.project_id
             WHERE x.deleted_at IS NOT NULL AND coalesce(p.deleted_batch, CAST(p.deleted_at AS TEXT)) IS NOT coalesce(x.deleted_batch, CAST(x.deleted_at AS TEXT))
            UNION ALL
            SELECT 'kb_entries', x.id, x.project_id, x.title, x.deleted_at, x.deleted_by, x.deleted_batch FROM kb_entries x
             JOIN projects p ON p.id = x.project_id LEFT JOIN epics e ON e.id = x.epic_id
             LEFT JOIN topics t ON t.id = x.topic_id
             WHERE x.deleted_at IS NOT NULL AND (CASE WHEN x.topic_id IS NOT NULL THEN coalesce(t.deleted_batch, CAST(t.deleted_at AS TEXT))
                   WHEN x.epic_id IS NOT NULL THEN coalesce(e.deleted_batch, CAST(e.deleted_at AS TEXT)) ELSE coalesce(p.deleted_batch, CAST(p.deleted_at AS TEXT)) END) IS NOT coalesce(x.deleted_batch, CAST(x.deleted_at AS TEXT))
            UNION ALL
            SELECT 'folders', x.id, x.project_id, x.path, x.deleted_at, x.deleted_by, x.deleted_batch FROM folders x
             JOIN projects p ON p.id = x.project_id LEFT JOIN epics e ON e.id = x.epic_id
             LEFT JOIN topics t ON t.id = x.topic_id
             WHERE x.deleted_at IS NOT NULL AND (CASE WHEN x.topic_id IS NOT NULL THEN coalesce(t.deleted_batch, CAST(t.deleted_at AS TEXT))
                   WHEN x.epic_id IS NOT NULL THEN coalesce(e.deleted_batch, CAST(e.deleted_at AS TEXT)) ELSE coalesce(p.deleted_batch, CAST(p.deleted_at AS TEXT)) END) IS NOT coalesce(x.deleted_batch, CAST(x.deleted_at AS TEXT))
            UNION ALL
            SELECT 'questions', x.id, x.project_id, substr(x.text, 1, 80), x.deleted_at, x.deleted_by, x.deleted_batch FROM questions x
             JOIN projects p ON p.id = x.project_id LEFT JOIN epics e ON e.id = x.epic_id
             LEFT JOIN topics t ON t.id = x.topic_id
             WHERE x.deleted_at IS NOT NULL AND (CASE WHEN x.topic_id IS NOT NULL THEN coalesce(t.deleted_batch, CAST(t.deleted_at AS TEXT))
                   WHEN x.epic_id IS NOT NULL THEN coalesce(e.deleted_batch, CAST(e.deleted_at AS TEXT)) ELSE coalesce(p.deleted_batch, CAST(p.deleted_at AS TEXT)) END) IS NOT coalesce(x.deleted_batch, CAST(x.deleted_at AS TEXT))
            UNION ALL
            SELECT 'contacts', x.id, coalesce(x.project_id, 0), x.name, x.deleted_at, x.deleted_by, x.deleted_batch FROM contacts x
             LEFT JOIN projects p ON p.id = x.project_id LEFT JOIN epics e ON e.id = x.epic_id
             WHERE x.deleted_at IS NOT NULL AND (CASE WHEN x.epic_id IS NOT NULL THEN coalesce(e.deleted_batch, CAST(e.deleted_at AS TEXT))
                   WHEN x.project_id IS NOT NULL THEN coalesce(p.deleted_batch, CAST(p.deleted_at AS TEXT)) END)
                   IS NOT coalesce(x.deleted_batch, CAST(x.deleted_at AS TEXT))
            UNION ALL
            SELECT 'attachments', x.id, x.project_id, x.name, x.deleted_at, x.deleted_by, x.deleted_batch FROM attachments x
             LEFT JOIN notes n ON n.id = x.note_id LEFT JOIN entries en ON en.id = x.entry_id
             LEFT JOIN topics t ON t.id = x.topic_id LEFT JOIN epics e ON e.id = x.epic_id
             WHERE x.deleted_at IS NOT NULL AND (CASE WHEN x.note_id IS NOT NULL THEN coalesce(n.deleted_batch, CAST(n.deleted_at AS TEXT))
                   WHEN x.entry_id IS NOT NULL THEN coalesce(en.deleted_batch, CAST(en.deleted_at AS TEXT))
                   WHEN x.topic_id IS NOT NULL THEN coalesce(t.deleted_batch, CAST(t.deleted_at AS TEXT))
                   ELSE coalesce(e.deleted_batch, CAST(e.deleted_at AS TEXT)) END)
                   IS NOT coalesce(x.deleted_batch, CAST(x.deleted_at AS TEXT))
            UNION ALL
            SELECT 'transcripts', x.id, x.project_id, x.title, x.deleted_at, x.deleted_by, x.deleted_batch FROM transcripts x
             LEFT JOIN topics t ON t.id = x.topic_id LEFT JOIN epics e ON e.id = x.epic_id
             WHERE x.deleted_at IS NOT NULL AND (CASE WHEN x.topic_id IS NOT NULL THEN coalesce(t.deleted_batch, CAST(t.deleted_at AS TEXT))
                   ELSE coalesce(e.deleted_batch, CAST(e.deleted_at AS TEXT)) END)
                   IS NOT coalesce(x.deleted_batch, CAST(x.deleted_at AS TEXT))
            UNION ALL
            SELECT 'vault_entries', x.id, coalesce(x.project_id, 0), x.title, x.deleted_at, x.deleted_by, x.deleted_batch FROM vault_entries x
             LEFT JOIN projects p ON p.id = x.project_id LEFT JOIN epics e ON e.id = x.epic_id
             WHERE x.deleted_at IS NOT NULL AND (CASE WHEN x.epic_id IS NOT NULL THEN coalesce(e.deleted_batch, CAST(e.deleted_at AS TEXT))
                   WHEN x.project_id IS NOT NULL THEN coalesce(p.deleted_batch, CAST(p.deleted_at AS TEXT)) END)
                   IS NOT coalesce(x.deleted_batch, CAST(x.deleted_at AS TEXT))
            ORDER BY 5 DESC, 1, 2 DESC";
    // The delete batches of the undone imports: their roots are one row.
    let undone: HashMap<String, (TrashRow, Root)> = conn
        .prepare("SELECT uuid, id, project_id, undone_at, undone_by FROM imports WHERE undone_at IS NOT NULL")?
        .query_map([], |r| {
            Ok((
                r.get(0)?,
                (
                    TrashRow::Import(ImportId(r.get(1)?)),
                    Root {
                        project: ProjectId(r.get(2)?),
                        label: String::new(),
                        deleted_at: r.get(3)?,
                        deleted_by: r.get::<_, Option<Author>>(4)?.unwrap_or(Author::Human),
                    },
                ),
            ))
        })?
        .collect::<rusqlite::Result<_>>()?;
    let mut present = HashSet::new();
    let mut all = Vec::new();
    let mut stmt = conn.prepare(sql)?;
    let mut rows = stmt.query([])?;
    while let Some(r) = rows.next()? {
        if let Some(batch) = r.get::<_, Option<String>>(6)?
            && undone.contains_key(&batch)
        {
            present.insert(batch);
            continue;
        }
        let table: String = r.get(0)?;
        all.push((
            record_in(&table, r.get(1)?).into(),
            Root {
                project: ProjectId(r.get(2)?),
                label: r.get(3)?,
                deleted_at: r.get(4)?,
                deleted_by: r.get::<_, Option<Author>>(5)?.unwrap_or(Author::Human),
            },
        ));
    }
    if !present.is_empty() {
        all.extend(
            undone
                .into_iter()
                .filter(|(uuid, _)| present.contains(uuid))
                .map(|(_, row)| row),
        );
        // Two of one instant: the newer import first, after the records.
        all.sort_by_key(|(row, root)| {
            let id = match row {
                TrashRow::Import(i) => i.0,
                TrashRow::Record(_) => i64::MAX,
            };
            std::cmp::Reverse((root.deleted_at, id))
        });
    }
    Ok(all)
}
