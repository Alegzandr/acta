//! Meeting transcripts (ADR 0016): typed content on a topic or an epic.
//!
//! Only the human adds a transcript, changes its title, meeting day and
//! participants, or deletes it (the commands below refuse Claude Code as
//! author; the CLI refuses first). Claude Code reads it and marks it
//! processed with what came out of it. The text is the normalised form of
//! [`crate::transcript`] and never changes once added.

use super::people::{check_ref, owner_place};
use super::{Store, new_uuid, owner_at, stamp};
use crate::date::Date;
use crate::error::{Error, Result};
use crate::model::{
    Author, ContactId, ContactRef, EntryId, EpicId, KbId, Owner, ProjectId, QuestionId, Record,
    TopicId, Transcript, TranscriptId, TranscriptOutput,
};
use crate::time::now_ms;
use rusqlite::{OptionalExtension, params};

/// Longest title, in characters.
pub const TRANSCRIPT_TITLE_MAX: usize = 120;
/// Longest source label (a file name), in characters.
pub const TRANSCRIPT_SOURCE_MAX: usize = 200;
/// Participants one transcript names.
pub const TRANSCRIPT_PEOPLE_MAX: usize = 30;
/// Records one processed mark names.
pub const TRANSCRIPT_OUTPUTS_MAX: usize = 100;

/// A transcript to add (the "Add a transcript" dialog, `acta transcript
/// add`). `text` is what [`crate::transcript::parse_file`] or
/// [`crate::transcript::parse_pasted`] gave.
#[derive(Clone, Debug)]
pub struct NewTranscript {
    /// A topic or an epic.
    pub owner: Owner,
    pub title: String,
    pub met_on: Option<Date>,
    pub participants: Vec<ContactId>,
    /// The imported file's name; empty when pasted.
    pub source: String,
    pub text: String,
}

/// A change to a transcript's details; `None` leaves a field as it is.
#[derive(Clone, Debug, Default)]
pub struct TranscriptPatch {
    pub title: Option<String>,
    /// `Some(None)` clears the day.
    pub met_on: Option<Option<Date>>,
    pub participants: Option<Vec<ContactId>>,
}

/// The columns [`transcript_row`] reads, on the alias `x`.
const COLS: &str = "x.id, x.project_id, x.epic_id, x.topic_id, x.title, x.met_on, x.source,
    x.lines, x.chars, x.processed_at, x.processed_by, x.outputs, x.created_by,
    x.uuid, x.created_at, x.updated_at, x.updated_by, x.deleted_at, x.deleted_by";

fn transcript_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<(Transcript, String)> {
    Ok((
        Transcript {
            id: TranscriptId(r.get(0)?),
            project: ProjectId(r.get(1)?),
            owner: owner_at(r, 1)?,
            title: r.get(4)?,
            met_on: r.get(5)?,
            source: r.get(6)?,
            lines: r.get(7)?,
            chars: r.get(8)?,
            processed_at: r.get(9)?,
            processed_by: r.get(10)?,
            outputs: Vec::new(),
            participants: Vec::new(),
            created_by: r.get(12)?,
            stamp: stamp(r, 13)?,
        },
        r.get(11)?,
    ))
}

/// A live transcript under a live topic or epic (with the joins `t`, `e`).
const LIVE: &str = "x.deleted_at IS NULL AND t.deleted_at IS NULL AND e.deleted_at IS NULL";
/// Newest meeting first, undated last.
const ORDER: &str = "x.met_on IS NULL, x.met_on DESC, x.created_at DESC, x.id DESC";

/// The transcripts an agent at `owner` sees: a topic's own; an epic's own
/// and its topics'; all of a project's.
fn under(owner: Owner) -> String {
    match owner {
        Owner::Topic(t) => format!("x.topic_id = {}", t.0),
        Owner::Epic(e) => format!(
            "(x.epic_id = {e} OR x.topic_id IN (SELECT id FROM topics WHERE epic_id = {e} AND deleted_at IS NULL))",
            e = e.0
        ),
        Owner::Project(p) => format!("x.project_id = {}", p.0),
    }
}

/// The kinds a processed mark may name, with their tables.
const OUTPUT_KINDS: [(&str, &str); 6] = [
    ("topic", "topics"),
    ("epic", "epics"),
    ("entry", "entries"),
    ("question", "questions"),
    ("contact", "contacts"),
    ("kb", "kb_entries"),
];

fn output_kind(record: Record) -> Option<(&'static str, &'static str, i64)> {
    Some(match record {
        Record::Topic(TopicId(id)) => ("topic", "topics", id),
        Record::Epic(EpicId(id)) => ("epic", "epics", id),
        Record::Entry(EntryId(id)) => ("entry", "entries", id),
        Record::Question(QuestionId(id)) => ("question", "questions", id),
        Record::Contact(ContactId(id)) => ("contact", "contacts", id),
        Record::Kb(KbId(id)) => ("kb", "kb_entries", id),
        _ => return None,
    })
}

fn to_record(kind: &str, id: i64) -> Option<Record> {
    Some(match kind {
        "topic" => Record::Topic(TopicId(id)),
        "epic" => Record::Epic(EpicId(id)),
        "entry" => Record::Entry(EntryId(id)),
        "question" => Record::Question(QuestionId(id)),
        "contact" => Record::Contact(ContactId(id)),
        "kb" => Record::Kb(KbId(id)),
        _ => return None,
    })
}

#[derive(serde::Serialize, serde::Deserialize)]
struct StoredOutput {
    kind: String,
    uuid: String,
}

/// The stored outputs list, resolved to local records where known. A
/// malformed list (a newer build's) reads as empty rather than failing.
fn read_outputs(conn: &rusqlite::Connection, json: &str) -> Result<Vec<TranscriptOutput>> {
    let list: Vec<StoredOutput> = serde_json::from_str(json).unwrap_or_default();
    let mut out = Vec::new();
    for o in list {
        let table = OUTPUT_KINDS
            .iter()
            .find(|(k, _)| *k == o.kind)
            .map(|(_, t)| *t);
        let record = match table {
            Some(t) => conn
                .query_row(
                    &format!("SELECT id FROM {t} WHERE uuid = ?1"),
                    [&o.uuid],
                    |r| r.get::<_, i64>(0),
                )
                .optional()?
                .and_then(|id| to_record(&o.kind, id)),
            None => None,
        };
        out.push(TranscriptOutput {
            kind: o.kind,
            uuid: o.uuid,
            record,
        });
    }
    Ok(out)
}

fn read_people(conn: &rusqlite::Connection, id: TranscriptId) -> Result<Vec<ContactRef>> {
    let mut stmt = conn.prepare(
        "SELECT c.id, c.name, c.deleted_at IS NOT NULL FROM transcript_people p
         JOIN contacts c ON c.id = p.contact_id
         WHERE p.transcript_id = ?1 ORDER BY p.position, c.id",
    )?;
    let rows = stmt.query_map([id.0], |r| {
        Ok(ContactRef {
            id: ContactId(r.get(0)?),
            name: r.get(1)?,
            in_trash: r.get(2)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

fn complete(
    conn: &rusqlite::Connection,
    (mut t, outputs): (Transcript, String),
) -> Result<Transcript> {
    t.participants = read_people(conn, t.id)?;
    t.outputs = read_outputs(conn, &outputs)?;
    Ok(t)
}

pub(crate) fn read_transcript(conn: &rusqlite::Connection, id: TranscriptId) -> Result<Transcript> {
    let row = conn
        .query_row(
            &format!("SELECT {COLS} FROM transcripts x WHERE x.id = ?1 AND x.deleted_at IS NULL"),
            [id.0],
            transcript_row,
        )
        .optional()?
        .ok_or_else(|| Error::NotFound(id.to_string()))?;
    complete(conn, row)
}

fn human_only(author: Author, what: &str) -> Result<()> {
    if author == Author::Claude {
        Err(Error::Invalid(format!(
            "only the user {what} a transcript; Claude Code reads it and marks it processed"
        )))
    } else {
        Ok(())
    }
}

fn title_text(title: &str) -> Result<String> {
    let t = title.split_whitespace().collect::<Vec<_>>().join(" ");
    let n = t.chars().count();
    if n == 0 {
        return Err(Error::Invalid("a transcript needs a title".into()));
    }
    if n > TRANSCRIPT_TITLE_MAX {
        return Err(Error::Invalid(format!(
            "a title is {n} chars; the limit is {TRANSCRIPT_TITLE_MAX}"
        )));
    }
    Ok(t)
}

fn check_day(day: Option<Date>) -> Result<()> {
    match day {
        Some(d) if !d.in_range() => Err(Error::Invalid(format!(
            "a meeting date must be in 2000 to 2099, got {d}"
        ))),
        _ => Ok(()),
    }
}

/// The text as kept: no blank lines, within the parser's caps.
fn body_text(text: &str) -> Result<(String, i64)> {
    use crate::transcript::{MAX_CHARS, MAX_LINES};
    let lines: Vec<&str> = text
        .lines()
        .map(str::trim_end)
        .filter(|l| !l.trim().is_empty())
        .collect();
    if lines.is_empty() {
        return Err(Error::Invalid("a transcript must not be empty".into()));
    }
    if lines.len() > MAX_LINES {
        return Err(Error::Invalid(format!(
            "a transcript has {} lines; the limit is {MAX_LINES}",
            lines.len()
        )));
    }
    let body = lines.join("\n");
    let n = body.chars().count();
    if n > MAX_CHARS {
        return Err(Error::Invalid(format!(
            "a transcript has {n} characters; the limit is {MAX_CHARS}"
        )));
    }
    Ok((body, lines.len() as i64))
}

/// The owner as columns: a topic or an epic, never a project.
fn owner_cols(tx: &rusqlite::Connection, owner: Owner) -> Result<(i64, Option<i64>, Option<i64>)> {
    if let Owner::Project(p) = owner {
        return Err(Error::Invalid(format!(
            "a transcript goes on a topic or an epic, not on {p}"
        )));
    }
    super::owner_ids(tx, owner)
}

/// Writes the participants of `id`, checked and in order, replacing any.
fn write_people(
    tx: &rusqlite::Connection,
    id: TranscriptId,
    owner: Owner,
    people: &[ContactId],
) -> Result<()> {
    if people.len() > TRANSCRIPT_PEOPLE_MAX {
        return Err(Error::Invalid(format!(
            "a transcript names at most {TRANSCRIPT_PEOPLE_MAX} participants"
        )));
    }
    let place = owner_place(tx, owner)?;
    // Already named: kept as they are (a contact since put in the trash
    // stays named); only a newly added one must be live and visible.
    let named: Vec<i64> = {
        let mut stmt =
            tx.prepare("SELECT contact_id FROM transcript_people WHERE transcript_id = ?1")?;
        let rows = stmt.query_map([id.0], |r| r.get(0))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    tx.execute(
        "DELETE FROM transcript_people WHERE transcript_id = ?1",
        [id.0],
    )?;
    let mut seen = Vec::new();
    for (i, c) in people.iter().enumerate() {
        let c = ContactId(super::people::follow_merges(tx, c.0)?);
        if seen.contains(&c) {
            continue;
        }
        if !named.contains(&c.0) {
            check_ref(tx, c, place, &id.to_string())?;
        }
        tx.execute(
            "INSERT INTO transcript_people (transcript_id, contact_id, position) VALUES (?1, ?2, ?3)",
            params![id.0, c.0, i as i64],
        )?;
        seen.push(c);
    }
    Ok(())
}

fn touch_owner(tx: &rusqlite::Connection, owner: Owner, author: Author, now: i64) -> Result<()> {
    let (table, id) = match owner {
        Owner::Project(p) => ("projects", p.0),
        Owner::Epic(e) => ("epics", e.0),
        Owner::Topic(t) => ("topics", t.0),
    };
    tx.execute(
        &format!("UPDATE {table} SET updated_at = ?2, updated_by = ?3 WHERE id = ?1"),
        params![id, now, author],
    )?;
    Ok(())
}

impl Store {
    /// Adds a transcript to a topic or an epic, as not processed.
    pub fn add_transcript(&mut self, new: NewTranscript, author: Author) -> Result<TranscriptId> {
        human_only(author, "adds")?;
        let title = title_text(&new.title)?;
        check_day(new.met_on)?;
        // A file name as given, one line, cut to its limit.
        let source: String = new
            .source
            .split(char::is_control)
            .collect::<Vec<_>>()
            .join(" ")
            .trim()
            .chars()
            .take(TRANSCRIPT_SOURCE_MAX)
            .collect();
        let (text, lines) = body_text(&new.text)?;
        let tx = self.write()?;
        let (project, epic, topic) = owner_cols(&tx, new.owner)?;
        let now = now_ms();
        tx.execute(
            "INSERT INTO transcripts (uuid, project_id, epic_id, topic_id, title, met_on, source, text, lines,
                                      chars, created_by, created_at, updated_at, updated_by)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, length(?8), ?10, ?11, ?11, ?10)",
            params![new_uuid(), project, epic, topic, title, new.met_on, source, text, lines, author, now],
        )?;
        let id = TranscriptId(tx.last_insert_rowid());
        write_people(&tx, id, new.owner, &new.participants)?;
        touch_owner(&tx, new.owner, author, now)?;
        tx.commit()?;
        Ok(id)
    }

    /// One live transcript, without its text.
    pub fn transcript(&self, id: TranscriptId) -> Result<Transcript> {
        read_transcript(&self.conn, id)
    }

    /// A live transcript's normalised text.
    pub fn transcript_text(&self, id: TranscriptId) -> Result<String> {
        self.conn
            .query_row(
                "SELECT text FROM transcripts WHERE id = ?1 AND deleted_at IS NULL",
                [id.0],
                |r| r.get(0),
            )
            .optional()?
            .ok_or_else(|| Error::NotFound(id.to_string()))
    }

    /// The live transcripts of one topic or epic (an epic's own only),
    /// newest meeting first, undated last.
    pub fn transcripts_of(&self, owner: Owner) -> Result<Vec<Transcript>> {
        let cond = match owner {
            Owner::Topic(t) => format!("x.topic_id = {}", t.0),
            Owner::Epic(e) => format!("x.epic_id = {}", e.0),
            Owner::Project(p) => format!("x.project_id = {}", p.0),
        };
        self.transcripts_where(&cond)
    }

    /// The live transcripts an agent working at `owner` sees: a topic's
    /// own; an epic's own and its topics'; a project's, all of them.
    pub fn transcripts_under(&self, owner: Owner) -> Result<Vec<Transcript>> {
        self.transcripts_where(&under(owner))
    }

    /// The live transcripts that name `contact` among their people, newest
    /// meeting first, undated last (components-contacts.md 5, In
    /// transcripts).
    pub fn transcripts_with(&self, contact: ContactId) -> Result<Vec<Transcript>> {
        self.transcripts_where(&format!(
            "EXISTS (SELECT 1 FROM transcript_people p
                     WHERE p.transcript_id = x.id AND p.contact_id = {})",
            contact.0
        ))
    }

    /// The agent's list: at most `limit` of the transcripts under `owner`
    /// (not processed first, then the newest meeting), with how many there
    /// are and how many are not processed. Reads no text.
    pub fn transcripts_page(
        &self,
        owner: Owner,
        limit: usize,
    ) -> Result<(Vec<Transcript>, i64, i64)> {
        let cond = under(owner);
        let (total, open): (i64, i64) = self.conn.query_row(
            &format!(
                "SELECT count(*), coalesce(sum(x.processed_at IS NULL), 0) FROM transcripts x
                 LEFT JOIN topics t ON t.id = x.topic_id LEFT JOIN epics e ON e.id = x.epic_id
                 WHERE {cond} AND {LIVE}"
            ),
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        let items = self.select(&format!(
            "{cond} AND {LIVE} ORDER BY x.processed_at IS NOT NULL, {ORDER} LIMIT {limit}"
        ))?;
        Ok((items, total, open))
    }

    /// The ids of the transcripts under `owner` not processed yet, oldest
    /// first: the briefing's line, in one query.
    pub fn unprocessed_transcript_ids(&self, owner: Owner) -> Result<Vec<TranscriptId>> {
        let mut stmt = self.conn.prepare(&format!(
            "SELECT x.id FROM transcripts x
             LEFT JOIN topics t ON t.id = x.topic_id LEFT JOIN epics e ON e.id = x.epic_id
             WHERE {} AND {LIVE} AND x.processed_at IS NULL ORDER BY x.id",
            under(owner)
        ))?;
        let rows = stmt.query_map([], |r| Ok(TranscriptId(r.get(0)?)))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    fn transcripts_where(&self, cond: &str) -> Result<Vec<Transcript>> {
        self.select(&format!("{cond} AND {LIVE} ORDER BY {ORDER}"))
    }

    /// Transcripts matching `tail` (a condition and its ordering).
    fn select(&self, tail: &str) -> Result<Vec<Transcript>> {
        let mut stmt = self.conn.prepare(&format!(
            "SELECT {COLS} FROM transcripts x
             LEFT JOIN topics t ON t.id = x.topic_id LEFT JOIN epics e ON e.id = x.epic_id
             WHERE {tail}"
        ))?;
        let rows = stmt
            .query_map([], transcript_row)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        rows.into_iter().map(|r| complete(&self.conn, r)).collect()
    }

    /// Changes a transcript's title, meeting day or participants. Nothing
    /// changed writes nothing.
    pub fn edit_transcript(
        &mut self,
        id: TranscriptId,
        patch: TranscriptPatch,
        author: Author,
    ) -> Result<()> {
        human_only(author, "edits")?;
        let title = patch.title.as_deref().map(title_text).transpose()?;
        if let Some(d) = patch.met_on {
            check_day(d)?;
        }
        let tx = self.write()?;
        let cur = read_transcript(&tx, id)?;
        let mut changed = false;
        if let Some(t) = title.filter(|t| *t != cur.title) {
            tx.execute(
                "UPDATE transcripts SET title = ?2 WHERE id = ?1",
                params![id.0, t],
            )?;
            changed = true;
        }
        if let Some(d) = patch.met_on.filter(|d| *d != cur.met_on) {
            tx.execute(
                "UPDATE transcripts SET met_on = ?2 WHERE id = ?1",
                params![id.0, d],
            )?;
            changed = true;
        }
        if let Some(people) = patch.participants {
            let before: Vec<ContactId> = cur.participants.iter().map(|c| c.id).collect();
            if people != before {
                write_people(&tx, id, cur.owner, &people)?;
                changed = true;
            }
        }
        if changed {
            tx.execute(
                "UPDATE transcripts SET updated_at = ?2, updated_by = ?3 WHERE id = ?1",
                params![id.0, now_ms(), author],
            )?;
            tx.commit()?;
        }
        Ok(())
    }

    /// Marks a transcript processed with what came out of it (records of
    /// its project, live), replacing an earlier mark. The list may be empty
    /// (nothing worth filing).
    pub fn mark_transcript_processed(
        &mut self,
        id: TranscriptId,
        outputs: &[Record],
        author: Author,
    ) -> Result<()> {
        if outputs.len() > TRANSCRIPT_OUTPUTS_MAX {
            return Err(Error::Invalid(format!(
                "a processed mark names at most {TRANSCRIPT_OUTPUTS_MAX} records"
            )));
        }
        let tx = self.write()?;
        let cur = read_transcript(&tx, id)?;
        let mut list: Vec<StoredOutput> = Vec::new();
        for r in outputs {
            let (kind, table, rid) = output_kind(*r).ok_or_else(|| {
                Error::Invalid(format!(
                    "{r} cannot be an output (a topic, epic, entry, question, contact or K id can)"
                ))
            })?;
            let row: Option<(String, Option<i64>)> = tx
                .query_row(
                    &format!(
                        "SELECT uuid, {} FROM {table} WHERE id = ?1 AND deleted_at IS NULL",
                        if table == "entries" {
                            "(SELECT t.project_id FROM topics t WHERE t.id = entries.topic_id)"
                        } else {
                            "project_id"
                        }
                    ),
                    [rid],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?;
            let Some((uuid, project)) = row else {
                return Err(Error::NotFound(r.to_string()));
            };
            // A contact at "all projects" has no project; any other record
            // must be in the transcript's.
            if project.is_some_and(|p| p != cur.project.0) {
                return Err(Error::Invalid(format!(
                    "{r} is in another project than {id}"
                )));
            }
            if !list.iter().any(|o| o.uuid == uuid) {
                list.push(StoredOutput {
                    kind: kind.to_owned(),
                    uuid,
                });
            }
        }
        let json = serde_json::to_string(&list)?;
        let now = now_ms();
        tx.execute(
            "UPDATE transcripts SET processed_at = ?2, processed_by = ?3, outputs = ?4,
                    updated_at = ?2, updated_by = ?3 WHERE id = ?1",
            params![id.0, now, author, json],
        )?;
        tx.commit()?;
        Ok(())
    }

    /// Takes a processed mark back (the human's "Mark as not processed",
    /// and the app's undo). The outputs list stays until the next mark.
    pub fn clear_transcript_processed(&mut self, id: TranscriptId, author: Author) -> Result<()> {
        let tx = self.write()?;
        let cur = read_transcript(&tx, id)?;
        if cur.processed_at.is_none() {
            return Ok(());
        }
        tx.execute(
            "UPDATE transcripts SET processed_at = NULL, processed_by = NULL,
                    updated_at = ?2, updated_by = ?3 WHERE id = ?1",
            params![id.0, now_ms(), author],
        )?;
        tx.commit()?;
        Ok(())
    }

    /// Puts back a processed mark the human took away (the app's undo of
    /// "Mark as not processed"): the time, who made it and its outputs, as
    /// they were read before. The human's only, like every write here but
    /// the mark itself.
    pub fn restore_transcript_processed(
        &mut self,
        id: TranscriptId,
        processed_at: i64,
        processed_by: Author,
        outputs: &[TranscriptOutput],
        author: Author,
    ) -> Result<()> {
        human_only(author, "restores the mark of")?;
        if outputs.len() > TRANSCRIPT_OUTPUTS_MAX {
            return Err(Error::Invalid(format!(
                "a processed mark names at most {TRANSCRIPT_OUTPUTS_MAX} records"
            )));
        }
        let list: Vec<StoredOutput> = outputs
            .iter()
            .map(|o| StoredOutput {
                kind: o.kind.clone(),
                uuid: o.uuid.clone(),
            })
            .collect();
        let json = serde_json::to_string(&list)?;
        let tx = self.write()?;
        read_transcript(&tx, id)?;
        tx.execute(
            "UPDATE transcripts SET processed_at = ?2, processed_by = ?3, outputs = ?4,
                    updated_at = ?5, updated_by = ?6 WHERE id = ?1",
            params![id.0, processed_at, processed_by, json, now_ms(), author],
        )?;
        tx.commit()?;
        Ok(())
    }

    /// Not processed transcripts per topic and per epic (own only) of a
    /// project, for the briefing and the tree.
    pub fn unprocessed_transcripts(
        &self,
        project: ProjectId,
    ) -> Result<Vec<(Owner, TranscriptId)>> {
        let mut stmt = self.conn.prepare(
            "SELECT x.id, x.project_id, x.epic_id, x.topic_id FROM transcripts x
             LEFT JOIN topics t ON t.id = x.topic_id LEFT JOIN epics e ON e.id = x.epic_id
             WHERE x.project_id = ?1 AND x.deleted_at IS NULL AND x.processed_at IS NULL
               AND t.deleted_at IS NULL AND e.deleted_at IS NULL
             ORDER BY x.id",
        )?;
        let rows = stmt.query_map([project.0], |r| {
            Ok((owner_at(r, 1)?, TranscriptId(r.get(0)?)))
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }
}
