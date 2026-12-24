//! "Show what changes" in the import preview (components-app.md 5): what
//! an import does to each topic and epic, read inside the dry run. What the
//! merge is about to write is read before it runs, then compared with what
//! it left, so the list is what the import writes and nothing it skips.

use std::collections::HashMap;

use rusqlite::{Connection, OptionalExtension, params};

use super::exchange::XStamp;
use crate::error::Result;
use crate::model::{EpicId, Record, Status, TopicId};

/// What a topic, an epic or the project around them gains.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Gains {
    /// Timeline entries people or Claude Code wrote, not Acta's own events.
    pub entries: u64,
    pub entries_changed: u64,
    pub questions: u64,
    pub questions_changed: u64,
    pub notes: u64,
    /// Documents and memories.
    pub knowledge: u64,
    pub knowledge_changed: u64,
    pub files: u64,
    pub transcripts: u64,
    pub contacts: u64,
}

/// One topic or epic the import creates or changes.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ImportChange {
    /// `T-12` or `E-3`; a new record's is the one it gets if nothing else
    /// is created before the import.
    pub record: Record,
    pub title: String,
    /// A topic's status after the import; `None` for an epic.
    pub status: Option<Status>,
    pub new: bool,
    /// The title it has here, when the import changes it.
    pub renamed_from: Option<String>,
    pub status_changed: bool,
    pub state: bool,
    pub description: bool,
    pub due: bool,
    pub report: bool,
    pub gains: Gains,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ImportChanges {
    /// Created ones first, then changed ones, each in the tree's order.
    pub rows: Vec<ImportChange>,
    /// What changes outside any topic or epic.
    pub elsewhere: Gains,
}

impl ImportChanges {
    pub fn is_empty(&self) -> bool {
        self.rows.is_empty() && self.elsewhere == Gains::default()
    }
}

/// The parts of a topic or epic the list compares.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Shown {
    title: String,
    status: Option<Status>,
    state: String,
    description: String,
    due: Option<String>,
    report: (Option<i64>, Option<i64>),
}

/// A record about to be written, as it is before the merge.
struct Known {
    table: &'static str,
    uuid: String,
    updated_at: i64,
    /// What it says now; `None` when it is not here yet.
    content: Option<String>,
}

/// What the merge is about to write, read before it.
pub(super) struct Before {
    known: Vec<Known>,
    topics: HashMap<i64, Shown>,
    epics: HashMap<i64, Shown>,
}

/// What a record says, as one text to compare: its content and owner, not
/// its times or its place in a list.
fn content_sql(table: &str) -> Option<&'static str> {
    Some(match table {
        "entries" => "SELECT json_array(text, deleted_at IS NULL) FROM entries WHERE uuid = ?1",
        "questions" => {
            "SELECT json_array(text, asked_contact_id, expected_on, status, answer, resolved_at,
                    project_id, epic_id, topic_id, deleted_at IS NULL) FROM questions WHERE uuid = ?1"
        }
        "kb_entries" => {
            "SELECT json_array(kind, title, summary, body, state, project_id, epic_id, topic_id,
                    deleted_at IS NULL) FROM kb_entries WHERE uuid = ?1"
        }
        // Only new ones are counted.
        "notes" => "SELECT '' FROM notes WHERE uuid = ?1",
        "transcripts" => "SELECT '' FROM transcripts WHERE uuid = ?1",
        "attachments" => "SELECT '' FROM attachments WHERE uuid = ?1",
        "contacts" => "SELECT '' FROM contacts WHERE uuid = ?1",
        "topics" => "SELECT '' FROM topics WHERE uuid = ?1",
        "epics" => "SELECT '' FROM epics WHERE uuid = ?1",
        _ => return None,
    })
}

fn content(tx: &Connection, table: &str, uuid: &str) -> Result<Option<String>> {
    let Some(sql) = content_sql(table) else {
        return Ok(None);
    };
    Ok(tx
        .prepare(sql)?
        .query_row([uuid], |r| r.get(0))
        .optional()?)
}

fn shown(tx: &Connection, table: &str, uuid: &str) -> Result<Option<(i64, Shown)>> {
    let status = if table == "topics" { "status" } else { "NULL" };
    Ok(tx
        .prepare(&format!(
            "SELECT id, title, {status}, state, description, due_on, report_contact_id, reported_at
             FROM {table} WHERE uuid = ?1"
        ))?
        .query_row([uuid], |r| {
            Ok((
                r.get(0)?,
                Shown {
                    title: r.get(1)?,
                    status: r.get(2)?,
                    state: r.get(3)?,
                    description: r.get(4)?,
                    due: r.get(5)?,
                    report: (r.get(6)?, r.get(7)?),
                },
            ))
        })
        .optional()?)
}

/// The topic or epic a record belongs to; `None` for the project's own.
fn owner(tx: &Connection, table: &str, id: i64) -> Result<Option<Record>> {
    let sql = match table {
        "entries" => "SELECT topic_id, NULL FROM entries WHERE id = ?1",
        "notes" => "SELECT filed_topic_id, filed_epic_id FROM notes WHERE id = ?1",
        "kb_entries" => "SELECT topic_id, epic_id FROM kb_entries WHERE id = ?1",
        "questions" => "SELECT topic_id, epic_id FROM questions WHERE id = ?1",
        "transcripts" => "SELECT topic_id, epic_id FROM transcripts WHERE id = ?1",
        "attachments" => {
            "SELECT coalesce(a.topic_id, e.topic_id, n.filed_topic_id), coalesce(a.epic_id, n.filed_epic_id)
             FROM attachments a LEFT JOIN entries e ON e.id = a.entry_id LEFT JOIN notes n ON n.id = a.note_id
             WHERE a.id = ?1"
        }
        _ => return Ok(None),
    };
    let (topic, epic): (Option<i64>, Option<i64>) = tx
        .prepare(sql)?
        .query_row([id], |r| Ok((r.get(0)?, r.get(1)?)))?;
    Ok(topic
        .map(|t| Record::Topic(TopicId(t)))
        .or(epic.map(|e| Record::Epic(EpicId(e)))))
}

impl Before {
    /// Reads what `written`, the records the merge will write, are now.
    pub(super) fn read(tx: &Connection, written: &[(&'static str, &XStamp)]) -> Result<Before> {
        let mut before = Before {
            known: Vec::with_capacity(written.len()),
            topics: HashMap::new(),
            epics: HashMap::new(),
        };
        for (table, stamp) in written {
            let content = content(tx, table, &stamp.uuid)?;
            if content.is_some() {
                match *table {
                    "topics" => before.topics.extend(shown(tx, table, &stamp.uuid)?),
                    "epics" => before.epics.extend(shown(tx, table, &stamp.uuid)?),
                    _ => {}
                }
            }
            before.known.push(Known {
                table,
                uuid: stamp.uuid.clone(),
                updated_at: stamp.updated_at,
                content,
            });
        }
        Ok(before)
    }

    /// What changed, once the merge has run in the same transaction.
    pub(super) fn changes(&self, tx: &Connection) -> Result<ImportChanges> {
        let mut out = ImportChanges::default();
        let mut gains: HashMap<Record, Gains> = HashMap::new();
        let mut new: Vec<Record> = Vec::new();
        for k in &self.known {
            // Written after all, and live: a file without its content is
            // left out, and what the file trashes is not shown. (A new
            // contact may have been lifted since, with a newer time.)
            let created = k.content.is_none();
            let id: Option<i64> = tx
                .prepare(&format!(
                    "SELECT id FROM {} WHERE uuid = ?1 AND (?3 OR updated_at = ?2) AND deleted_at IS NULL",
                    k.table
                ))?
                .query_row(params![k.uuid, k.updated_at, created], |r| r.get(0))
                .optional()?;
            let Some(id) = id else { continue };
            match k.table {
                "topics" => {
                    let record = Record::Topic(TopicId(id));
                    gains.entry(record).or_default();
                    if created {
                        new.push(record);
                    }
                    continue;
                }
                "epics" => {
                    let record = Record::Epic(EpicId(id));
                    gains.entry(record).or_default();
                    if created {
                        new.push(record);
                    }
                    continue;
                }
                "entries" => {
                    let event: bool =
                        tx.query_row("SELECT seq IS NULL FROM entries WHERE id = ?1", [id], |r| {
                            r.get(0)
                        })?;
                    if event {
                        continue;
                    }
                }
                "notes" | "attachments" | "contacts" | "transcripts" if !created => continue,
                _ => {}
            }
            if !created && content(tx, k.table, &k.uuid)? == k.content {
                continue;
            }
            let at = match owner(tx, k.table, id)? {
                Some(record) => gains.entry(record).or_default(),
                None => &mut out.elsewhere,
            };
            let slot = match (k.table, created) {
                ("entries", true) => &mut at.entries,
                ("entries", false) => &mut at.entries_changed,
                ("questions", true) => &mut at.questions,
                ("questions", false) => &mut at.questions_changed,
                ("kb_entries", true) => &mut at.knowledge,
                ("kb_entries", false) => &mut at.knowledge_changed,
                ("notes", _) => &mut at.notes,
                ("attachments", _) => &mut at.files,
                ("transcripts", _) => &mut at.transcripts,
                ("contacts", _) => &mut at.contacts,
                _ => continue,
            };
            *slot += 1;
        }
        // As the sidebar draws it: a project's topics outside any epic, then
        // its epics, each followed by its topics; closed after open ones.
        let mut stmt = tx.prepare(
            "SELECT 1, e.id, e.uuid, 0 AS loose, e.position AS ep, e.id AS eid, 0 AS topic, 0 AS closed,
                    e.position AS pos, p.position AS pp, p.id AS pid
             FROM epics e JOIN projects p ON p.id = e.project_id
             WHERE e.deleted_at IS NULL AND p.deleted_at IS NULL
             UNION ALL
             SELECT 0, t.id, t.uuid, t.epic_id IS NULL, e.position, e.id, 1, t.status IN ('done', 'dropped'),
                    t.position, p.position, p.id
             FROM topics t JOIN projects p ON p.id = t.project_id LEFT JOIN epics e ON e.id = t.epic_id
             WHERE t.deleted_at IS NULL AND p.deleted_at IS NULL AND (e.id IS NULL OR e.deleted_at IS NULL)
             ORDER BY pp, pid, loose DESC, ep, eid, topic, closed, pos, 2",
        )?;
        let tree = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, bool>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, String>(2)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let new: std::collections::HashSet<Record> = new.into_iter().collect();
        let mut changed = Vec::new();
        for (is_epic, id, uuid) in tree {
            let (record, table, was) = if is_epic {
                (Record::Epic(EpicId(id)), "epics", self.epics.get(&id))
            } else {
                (Record::Topic(TopicId(id)), "topics", self.topics.get(&id))
            };
            let Some(gains) = gains.get(&record).copied() else {
                continue;
            };
            let Some((_, now)) = shown(tx, table, &uuid)? else {
                continue;
            };
            let differs = |f: fn(&Shown, &Shown) -> bool| was.is_some_and(|was| f(was, &now));
            let row = ImportChange {
                record,
                new: new.contains(&record),
                renamed_from: was
                    .filter(|w| w.title != now.title)
                    .map(|w| w.title.clone()),
                status_changed: differs(|a, b| a.status != b.status),
                state: differs(|a, b| a.state != b.state),
                description: differs(|a, b| a.description != b.description),
                due: differs(|a, b| a.due != b.due),
                report: differs(|a, b| a.report != b.report),
                status: now.status,
                title: now.title,
                gains,
            };
            if row.new {
                out.rows.push(row);
            } else if row.renamed_from.is_some()
                || row.status_changed
                || row.state
                || row.description
                || row.due
                || row.report
                || row.gains != Gains::default()
            {
                changed.push(row);
            }
        }
        out.rows.append(&mut changed);
        Ok(out)
    }
}
