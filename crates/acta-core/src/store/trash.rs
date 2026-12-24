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

use super::Store;
use super::trash_dates::{Leaves, drop_stale, forget_near_dates, is_trashed, leaves};
use crate::error::{Error, Result};
use crate::model::{
    AttachmentId, Author, ContactId, EntryId, EpicId, EventKind, FolderId, KbId, NoteId, Page,
    PageReq, ProjectId, QuestionId, Record, TopicId, TranscriptId, VaultEntryId,
};
use crate::time::{MS_PER_DAY, now_ms};
use rusqlite::{OptionalExtension, params};
use std::collections::{HashMap, HashSet};

/// What identifies one delete: its batch id, or for records trashed
/// before batches existed (or imported trashed) their deletion time.
pub(super) const BATCH: &str = "coalesce(deleted_batch, CAST(deleted_at AS TEXT))";

/// How long a record stays in the trash.
pub const TRASH_RETENTION_MS: i64 = 30 * MS_PER_DAY;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TrashItem {
    pub record: Record,
    pub project: ProjectId,
    /// Title, or the start of the text for entries and notes.
    pub label: String,
    pub deleted_at: i64,
    pub deleted_by: Author,
    /// When it goes for good.
    pub leaves: Leaves,
    /// A contact: how many records name it, live or trashed.
    pub named: u64,
    /// The rows of the trash it is under, the nearest first: it cannot be
    /// restored before the last one, and goes with any of them.
    pub above: Vec<Record>,
    /// The title of the last one of `above`.
    pub parent_label: Option<String>,
}

/// What [`Store::restore_many`] did.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct RestoredMany {
    /// In the order they came back: what holds a record before it.
    pub restored: Vec<Record>,
    pub refused: Vec<(Record, Refused)>,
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
}

/// Containers before what they hold.
pub(super) fn rank(record: Record) -> u8 {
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

/// The tables under a record, as `(table, condition)` pairs on its local id.
pub(super) fn cascade(record: Record) -> Vec<(&'static str, String)> {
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

/// Everything `record` is under that is in the trash, the nearest first.
pub(super) fn trashed_above(tx: &rusqlite::Connection, record: Record) -> Result<Vec<Record>> {
    let mut above = Vec::new();
    let mut at = record;
    while let Some(parent) = parent_of(tx, at)? {
        if is_trashed(tx, parent)? {
            above.push(parent);
        }
        at = parent;
    }
    Ok(above)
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
        for (t, cond) in cascade(record) {
            tx.execute(
                &format!(
                    "UPDATE {t} SET deleted_at = NULL, deleted_by = NULL, deleted_batch = NULL,
                            updated_at = ?2, updated_by = ?3
                     WHERE ({cond}) AND deleted_at IS NOT NULL AND {BATCH} = ?1"
                ),
                params![batch, now, author],
            )?;
        }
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

    /// Restores several records in one transaction, containers first, so a
    /// topic comes back after the epic chosen with it. What cannot come back
    /// is left in the trash and returned with the reason; one that is
    /// already back is neither. Any other error restores nothing.
    pub fn restore_many(&mut self, records: &[Record], author: Author) -> Result<RestoredMany> {
        let mut records = records.to_vec();
        records.sort_by_key(|r| rank(*r));
        self.atomically(|store| {
            let mut done = RestoredMany::default();
            for record in records {
                if !is_trashed(&store.conn, record)? {
                    let (table, id) = table_of(record);
                    let exists: bool = store.conn.query_row(
                        &format!("SELECT EXISTS (SELECT 1 FROM {table} WHERE id = ?1)"),
                        [id],
                        |r| r.get(0),
                    )?;
                    if !exists {
                        done.refused.push((record, Refused::Gone));
                    }
                    continue;
                }
                if let Record::Contact(c) = record
                    && store.contact_any(c)?.merged_into.is_some()
                {
                    done.refused.push((record, Refused::Merged));
                    continue;
                }
                match store.restore(record, author) {
                    Ok(()) => done.restored.push(record),
                    Err(Error::ParentDeleted(_)) => {
                        done.refused.push((record, Refused::ParentInTrash));
                    }
                    Err(e) => return Err(e),
                }
            }
            Ok(done)
        })
    }

    /// What was deleted on its own, newest first.
    pub fn trash(&self, page: PageReq) -> Result<Page<TrashItem>> {
        let (offset, limit) = page.clamped();
        let now = now_ms();
        let all = roots(&self.conn)?;
        let total = all.len() as i64;
        let rows: HashSet<Record> = all.iter().map(|(record, _)| *record).collect();
        let items = all
            .into_iter()
            .skip(offset as usize)
            .take(limit as usize)
            .map(|(record, root)| {
                // What went with a project has no row: it comes back with it.
                let mut above = trashed_above(&self.conn, record)?;
                above.retain(|r| rows.contains(r));
                Ok(TrashItem {
                    record,
                    project: root.project,
                    label: root.label,
                    deleted_at: root.deleted_at,
                    deleted_by: root.deleted_by,
                    leaves: leaves(&self.conn, record, now)?,
                    named: match record {
                        Record::Contact(c) => {
                            super::purge::named_outside(&self.conn, c.0, &Default::default())?
                        }
                        _ => 0,
                    },
                    parent_label: match above.last() {
                        Some(last) => Some(label_of(&self.conn, *last)?),
                        None => None,
                    },
                    above,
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
}

/// A row of the trash: what was deleted on its own.
pub(super) struct Root {
    project: ProjectId,
    label: String,
    deleted_at: i64,
    deleted_by: Author,
}

/// Every row of the trash, newest first.
pub(super) fn roots(conn: &rusqlite::Connection) -> Result<Vec<(Record, Root)>> {
    let sql = "
            SELECT 'projects', x.id, x.id, x.title, x.deleted_at, x.deleted_by FROM projects x
             WHERE x.deleted_at IS NOT NULL
            UNION ALL
            SELECT 'epics', x.id, x.project_id, x.title, x.deleted_at, x.deleted_by FROM epics x
             JOIN projects p ON p.id = x.project_id
             WHERE x.deleted_at IS NOT NULL AND coalesce(p.deleted_batch, CAST(p.deleted_at AS TEXT)) IS NOT coalesce(x.deleted_batch, CAST(x.deleted_at AS TEXT))
            UNION ALL
            SELECT 'topics', x.id, x.project_id, x.title, x.deleted_at, x.deleted_by FROM topics x
             JOIN projects p ON p.id = x.project_id LEFT JOIN epics e ON e.id = x.epic_id
             WHERE x.deleted_at IS NOT NULL AND coalesce(p.deleted_batch, CAST(p.deleted_at AS TEXT)) IS NOT coalesce(x.deleted_batch, CAST(x.deleted_at AS TEXT))
               AND coalesce(e.deleted_batch, CAST(e.deleted_at AS TEXT)) IS NOT coalesce(x.deleted_batch, CAST(x.deleted_at AS TEXT))
            UNION ALL
            SELECT 'entries', x.id, t.project_id, substr(x.text, 1, 80), x.deleted_at, x.deleted_by FROM entries x
             JOIN topics t ON t.id = x.topic_id
             WHERE x.deleted_at IS NOT NULL AND coalesce(t.deleted_batch, CAST(t.deleted_at AS TEXT)) IS NOT coalesce(x.deleted_batch, CAST(x.deleted_at AS TEXT))
            UNION ALL
            SELECT 'notes', x.id, x.project_id, substr(x.text, 1, 80), x.deleted_at, x.deleted_by FROM notes x
             JOIN projects p ON p.id = x.project_id
             WHERE x.deleted_at IS NOT NULL AND coalesce(p.deleted_batch, CAST(p.deleted_at AS TEXT)) IS NOT coalesce(x.deleted_batch, CAST(x.deleted_at AS TEXT))
            UNION ALL
            SELECT 'kb_entries', x.id, x.project_id, x.title, x.deleted_at, x.deleted_by FROM kb_entries x
             JOIN projects p ON p.id = x.project_id LEFT JOIN epics e ON e.id = x.epic_id
             LEFT JOIN topics t ON t.id = x.topic_id
             WHERE x.deleted_at IS NOT NULL AND (CASE WHEN x.topic_id IS NOT NULL THEN coalesce(t.deleted_batch, CAST(t.deleted_at AS TEXT))
                   WHEN x.epic_id IS NOT NULL THEN coalesce(e.deleted_batch, CAST(e.deleted_at AS TEXT)) ELSE coalesce(p.deleted_batch, CAST(p.deleted_at AS TEXT)) END) IS NOT coalesce(x.deleted_batch, CAST(x.deleted_at AS TEXT))
            UNION ALL
            SELECT 'folders', x.id, x.project_id, x.path, x.deleted_at, x.deleted_by FROM folders x
             JOIN projects p ON p.id = x.project_id LEFT JOIN epics e ON e.id = x.epic_id
             LEFT JOIN topics t ON t.id = x.topic_id
             WHERE x.deleted_at IS NOT NULL AND (CASE WHEN x.topic_id IS NOT NULL THEN coalesce(t.deleted_batch, CAST(t.deleted_at AS TEXT))
                   WHEN x.epic_id IS NOT NULL THEN coalesce(e.deleted_batch, CAST(e.deleted_at AS TEXT)) ELSE coalesce(p.deleted_batch, CAST(p.deleted_at AS TEXT)) END) IS NOT coalesce(x.deleted_batch, CAST(x.deleted_at AS TEXT))
            UNION ALL
            SELECT 'questions', x.id, x.project_id, substr(x.text, 1, 80), x.deleted_at, x.deleted_by FROM questions x
             JOIN projects p ON p.id = x.project_id LEFT JOIN epics e ON e.id = x.epic_id
             LEFT JOIN topics t ON t.id = x.topic_id
             WHERE x.deleted_at IS NOT NULL AND (CASE WHEN x.topic_id IS NOT NULL THEN coalesce(t.deleted_batch, CAST(t.deleted_at AS TEXT))
                   WHEN x.epic_id IS NOT NULL THEN coalesce(e.deleted_batch, CAST(e.deleted_at AS TEXT)) ELSE coalesce(p.deleted_batch, CAST(p.deleted_at AS TEXT)) END) IS NOT coalesce(x.deleted_batch, CAST(x.deleted_at AS TEXT))
            UNION ALL
            SELECT 'contacts', x.id, coalesce(x.project_id, 0), x.name, x.deleted_at, x.deleted_by FROM contacts x
             LEFT JOIN projects p ON p.id = x.project_id LEFT JOIN epics e ON e.id = x.epic_id
             WHERE x.deleted_at IS NOT NULL AND (CASE WHEN x.epic_id IS NOT NULL THEN coalesce(e.deleted_batch, CAST(e.deleted_at AS TEXT))
                   WHEN x.project_id IS NOT NULL THEN coalesce(p.deleted_batch, CAST(p.deleted_at AS TEXT)) END)
                   IS NOT coalesce(x.deleted_batch, CAST(x.deleted_at AS TEXT))
            UNION ALL
            SELECT 'attachments', x.id, x.project_id, x.name, x.deleted_at, x.deleted_by FROM attachments x
             LEFT JOIN notes n ON n.id = x.note_id LEFT JOIN entries en ON en.id = x.entry_id
             LEFT JOIN topics t ON t.id = x.topic_id LEFT JOIN epics e ON e.id = x.epic_id
             WHERE x.deleted_at IS NOT NULL AND (CASE WHEN x.note_id IS NOT NULL THEN coalesce(n.deleted_batch, CAST(n.deleted_at AS TEXT))
                   WHEN x.entry_id IS NOT NULL THEN coalesce(en.deleted_batch, CAST(en.deleted_at AS TEXT))
                   WHEN x.topic_id IS NOT NULL THEN coalesce(t.deleted_batch, CAST(t.deleted_at AS TEXT))
                   ELSE coalesce(e.deleted_batch, CAST(e.deleted_at AS TEXT)) END)
                   IS NOT coalesce(x.deleted_batch, CAST(x.deleted_at AS TEXT))
            UNION ALL
            SELECT 'transcripts', x.id, x.project_id, x.title, x.deleted_at, x.deleted_by FROM transcripts x
             LEFT JOIN topics t ON t.id = x.topic_id LEFT JOIN epics e ON e.id = x.epic_id
             WHERE x.deleted_at IS NOT NULL AND (CASE WHEN x.topic_id IS NOT NULL THEN coalesce(t.deleted_batch, CAST(t.deleted_at AS TEXT))
                   ELSE coalesce(e.deleted_batch, CAST(e.deleted_at AS TEXT)) END)
                   IS NOT coalesce(x.deleted_batch, CAST(x.deleted_at AS TEXT))
            UNION ALL
            SELECT 'vault_entries', x.id, coalesce(x.project_id, 0), x.title, x.deleted_at, x.deleted_by FROM vault_entries x
             LEFT JOIN projects p ON p.id = x.project_id LEFT JOIN epics e ON e.id = x.epic_id
             WHERE x.deleted_at IS NOT NULL AND (CASE WHEN x.epic_id IS NOT NULL THEN coalesce(e.deleted_batch, CAST(e.deleted_at AS TEXT))
                   WHEN x.project_id IS NOT NULL THEN coalesce(p.deleted_batch, CAST(p.deleted_at AS TEXT)) END)
                   IS NOT coalesce(x.deleted_batch, CAST(x.deleted_at AS TEXT))
            ORDER BY 5 DESC, 1, 2 DESC";
    let mut stmt = conn.prepare(sql)?;
    let all = stmt
        .query_map([], |r| {
            let table: String = r.get(0)?;
            let record = record_in(&table, r.get(1)?);
            Ok((
                record,
                Root {
                    project: ProjectId(r.get(2)?),
                    label: r.get(3)?,
                    deleted_at: r.get(4)?,
                    deleted_by: r.get::<_, Option<Author>>(5)?.unwrap_or(Author::Human),
                },
            ))
        })?
        .collect::<rusqlite::Result<_>>()?;
    Ok(all)
}
