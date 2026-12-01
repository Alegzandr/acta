//! Timeline entries and the notes inbox.

use super::records::{TopicPatch, apply_topic_patch};
use super::{STAMP_COLS, Store, new_uuid, required, stamp};
use crate::error::{Error, Result};
use crate::model::{
    AttachOwner, Author, Entry, EntryId, EntryKind, EpicId, EventKind, Note, NoteId, Owner, Page,
    PageReq, ProjectId, QuestionId, Record, Status, SystemEvent, TopicId,
};
use crate::time::now_ms;
use rusqlite::{OptionalExtension, params};

/// A timeline entry written by a person or an agent (ADR 0005 `log`), with
/// an optional state and status refresh in the same transaction.
#[derive(Clone, Debug)]
pub struct NewEntry {
    pub kind: EntryKind,
    pub text: String,
    pub state: Option<String>,
    pub status: Option<Status>,
}

#[derive(Clone, Debug, Default)]
pub struct EntryFilter {
    /// Empty means every kind except `System`, unless `include_system`.
    pub kinds: Vec<EntryKind>,
    pub include_system: bool,
    /// Only entries with a sequence number below this one (older).
    pub before_seq: Option<i64>,
}

const ENTRY_COLS: &str = "id, topic_id, seq, kind, author, text, event, old_value, new_value";

fn entry_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<Entry> {
    let event: Option<EventKind> = r.get(6)?;
    Ok(Entry {
        id: EntryId(r.get(0)?),
        topic: TopicId(r.get(1)?),
        seq: r.get(2)?,
        kind: r.get(3)?,
        author: r.get(4)?,
        text: r.get(5)?,
        event: match event {
            Some(kind) => Some(SystemEvent {
                kind,
                old: r.get(7)?,
                new: r.get(8)?,
            }),
            None => None,
        },
        stamp: stamp(r, 9)?,
    })
}

pub(super) const NOTE_COLS: &str =
    "id, project_id, text, author, filed_topic_id, filed_at, filed_epic_id, filed_by, report_contact_id,
    (SELECT c.name FROM contacts c WHERE c.id = report_contact_id),
    (SELECT c.deleted_at IS NOT NULL FROM contacts c WHERE c.id = report_contact_id), answers,
    filed_question_id";

pub(super) fn note_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<Note> {
    Ok(Note {
        id: NoteId(r.get(0)?),
        project: ProjectId(r.get(1)?),
        text: r.get(2)?,
        author: r.get(3)?,
        filed_topic: r.get::<_, Option<i64>>(4)?.map(TopicId),
        filed_at: r.get(5)?,
        filed_epic: r.get::<_, Option<i64>>(6)?.map(EpicId),
        filed_by: r.get(7)?,
        report_to: super::people::contact_ref(r, 8)?,
        answers: r.get::<_, Option<i64>>(11)?.map(QuestionId),
        filed_question: r.get::<_, Option<i64>>(12)?.map(QuestionId),
        stamp: stamp(r, 13)?,
    })
}

/// Writes a system entry: Acta's own record of a change (request 10).
pub(crate) fn system_event(
    tx: &rusqlite::Connection,
    topic: TopicId,
    kind: EventKind,
    old: Option<String>,
    new: Option<String>,
    author: Author,
    now: i64,
) -> Result<()> {
    tx.execute(
        "INSERT INTO entries (uuid, topic_id, kind, author, text, event, old_value, new_value,
                              created_at, updated_at, updated_by)
         VALUES (?1, ?2, 'system', ?3, '', ?4, ?5, ?6, ?7, ?7, ?3)",
        params![new_uuid(), topic.0, author, kind, old, new, now],
    )?;
    Ok(())
}

/// A write to a topic's timeline is a write to the topic: its Updated
/// value and author follow (components-records.md 5, Properties block).
pub(crate) fn touch_topic(
    tx: &rusqlite::Connection,
    topic: TopicId,
    author: Author,
    now: i64,
) -> Result<()> {
    tx.execute(
        "UPDATE topics SET updated_at = ?2, updated_by = ?3 WHERE id = ?1",
        params![topic.0, now, author],
    )?;
    Ok(())
}

impl Store {
    /// Appends an entry and returns it with its number in the topic.
    pub fn log(&mut self, topic: TopicId, new: NewEntry, author: Author) -> Result<Entry> {
        if new.kind == EntryKind::System {
            return Err(Error::Invalid("system entries are written by Acta".into()));
        }
        let text = required("text", &new.text)?;
        let tx = self.write()?;
        let cur = super::records::read_topic(&tx, topic)?;
        let now = now_ms();
        let seq: i64 = tx.query_row(
            "SELECT coalesce(max(seq), 0) + 1 FROM entries WHERE topic_id = ?1",
            [topic.0],
            |r| r.get(0),
        )?;
        tx.execute(
            "INSERT INTO entries (uuid, topic_id, seq, kind, author, text, created_at, updated_at, updated_by)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7, ?5)",
            params![new_uuid(), topic.0, seq, new.kind, author, text, now],
        )?;
        let id = EntryId(tx.last_insert_rowid());
        if new.state.is_some() || new.status.is_some() {
            let patch = TopicPatch {
                state: new.state,
                status: new.status,
                ..TopicPatch::default()
            };
            // A log changes no epic: nothing is lifted.
            apply_topic_patch(&tx, &cur, patch, author, now)?;
        } else {
            touch_topic(&tx, topic, author, now)?;
        }
        tx.commit()?;
        self.entry(id)
    }

    /// Edits an entry's text and type in place (the entry menu's Edit and
    /// Change type). System events are written by Acta and refused. The
    /// previous type and text are kept in an `edited` system event of the
    /// same transaction, so the timeline stays append-only in substance.
    pub fn update_entry(
        &mut self,
        id: EntryId,
        text: &str,
        kind: EntryKind,
        author: Author,
    ) -> Result<()> {
        if kind == EntryKind::System {
            return Err(Error::Invalid("system entries are written by Acta".into()));
        }
        let text = required("text", text)?;
        let tx = self.write()?;
        let current = tx
            .query_row(
                &format!(
                    "SELECT {ENTRY_COLS}, {STAMP_COLS} FROM entries WHERE id = ?1 AND deleted_at IS NULL"
                ),
                [id.0],
                entry_row,
            )
            .optional()?
            .ok_or_else(|| Error::NotFound(id.to_string()))?;
        if current.kind == EntryKind::System {
            return Err(Error::Invalid("system entries are written by Acta".into()));
        }
        if current.text == text && current.kind == kind {
            return Ok(());
        }
        let now = now_ms();
        let changed = tx.execute(
            "UPDATE entries SET text = ?2, kind = ?3, updated_at = ?4, updated_by = ?5
             WHERE id = ?1 AND deleted_at IS NULL",
            params![id.0, text, kind, now, author],
        )?;
        if changed == 0 {
            return Err(Error::NotFound(id.to_string()));
        }
        let before = serde_json::json!({"kind": current.kind.as_str(), "text": current.text});
        system_event(
            &tx,
            current.topic,
            EventKind::Edited,
            Some(before.to_string()),
            current.seq.map(|n| n.to_string()),
            author,
            now,
        )?;
        touch_topic(&tx, current.topic, author, now)?;
        tx.commit()?;
        Ok(())
    }

    pub fn entry(&self, id: EntryId) -> Result<Entry> {
        self.conn
            .query_row(
                &format!("SELECT {ENTRY_COLS}, {STAMP_COLS} FROM entries WHERE id = ?1 AND deleted_at IS NULL"),
                [id.0],
                entry_row,
            )
            .optional()?
            .ok_or_else(|| Error::NotFound(id.to_string()))
    }

    /// The entry `T-42#14`.
    pub fn entry_by_seq(&self, topic: TopicId, seq: i64) -> Result<Entry> {
        self.conn
            .query_row(
                &format!(
                    "SELECT {ENTRY_COLS}, {STAMP_COLS} FROM entries
                     WHERE topic_id = ?1 AND seq = ?2 AND deleted_at IS NULL ORDER BY id LIMIT 1"
                ),
                params![topic.0, seq],
                entry_row,
            )
            .optional()?
            .ok_or_else(|| Error::NotFound(format!("{topic}#{seq}")))
    }

    /// A page of a topic's timeline, newest first.
    pub fn entries(
        &self,
        topic: TopicId,
        filter: &EntryFilter,
        page: PageReq,
    ) -> Result<Page<Entry>> {
        let (offset, limit) = page.clamped();
        let mut cond = vec!["topic_id = ?1".to_owned(), "deleted_at IS NULL".to_owned()];
        if filter.kinds.is_empty() {
            if !filter.include_system {
                cond.push("kind <> 'system'".into());
            }
        } else {
            let list: Vec<String> = filter
                .kinds
                .iter()
                .map(|k| format!("'{}'", k.as_str()))
                .collect();
            cond.push(format!("kind IN ({})", list.join(", ")));
        }
        if let Some(before) = filter.before_seq {
            cond.push(format!("seq < {before}"));
        }
        let where_ = cond.join(" AND ");
        let total: i64 = self.conn.query_row(
            &format!("SELECT count(*) FROM entries WHERE {where_}"),
            [topic.0],
            |r| r.get(0),
        )?;
        let mut stmt = self.conn.prepare(&format!(
            "SELECT {ENTRY_COLS}, {STAMP_COLS} FROM entries WHERE {where_}
             ORDER BY created_at DESC, id DESC LIMIT {limit} OFFSET {offset}"
        ))?;
        let items = stmt
            .query_map([topic.0], entry_row)?
            .collect::<rusqlite::Result<_>>()?;
        Ok(Page {
            items,
            total,
            offset,
            capped: false,
        })
    }

    // ---- notes ----

    pub fn add_note(&mut self, project: ProjectId, text: &str, author: Author) -> Result<NoteId> {
        let text = required("text", text)?;
        let tx = self.write()?;
        super::records::read_project(&tx, project)?;
        let now = now_ms();
        tx.execute(
            "INSERT INTO notes (uuid, project_id, text, author, created_at, updated_at, updated_by)
             VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?4)",
            params![new_uuid(), project.0, text, author, now],
        )?;
        let id = NoteId(tx.last_insert_rowid());
        tx.commit()?;
        Ok(id)
    }

    pub fn note(&self, id: NoteId) -> Result<Note> {
        read_note(&self.conn, id)
    }

    pub fn update_note(&mut self, id: NoteId, text: &str, author: Author) -> Result<()> {
        let text = required("text", text)?;
        let tx = self.write()?;
        read_note(&tx, id)?;
        tx.execute(
            "UPDATE notes SET text = ?2, updated_at = ?3, updated_by = ?4 WHERE id = ?1",
            params![id.0, text, now_ms(), author],
        )?;
        tx.commit()?;
        Ok(())
    }

    /// The project's notes not yet filed, newest first.
    pub fn inbox(&self, project: ProjectId, page: PageReq) -> Result<Page<Note>> {
        self.notes_where(
            project,
            "filed_at IS NULL",
            "created_at DESC, id DESC",
            page,
        )
    }

    /// The project's notes that left the inbox (filed or dismissed), most
    /// recently filed first.
    pub fn filed_notes(&self, project: ProjectId, page: PageReq) -> Result<Page<Note>> {
        self.notes_where(
            project,
            "filed_at IS NOT NULL",
            "filed_at DESC, id DESC",
            page,
        )
    }

    fn notes_where(
        &self,
        project: ProjectId,
        cond: &str,
        order: &str,
        page: PageReq,
    ) -> Result<Page<Note>> {
        let (offset, limit) = page.clamped();
        let where_ = format!("project_id = ?1 AND deleted_at IS NULL AND {cond}");
        let total: i64 = self.conn.query_row(
            &format!("SELECT count(*) FROM notes WHERE {where_}"),
            [project.0],
            |r| r.get(0),
        )?;
        let mut stmt = self.conn.prepare(&format!(
            "SELECT {NOTE_COLS}, {STAMP_COLS} FROM notes WHERE {where_}
             ORDER BY {order} LIMIT {limit} OFFSET {offset}"
        ))?;
        let items = stmt
            .query_map([project.0], note_row)?
            .collect::<rusqlite::Result<_>>()?;
        Ok(Page {
            items,
            total,
            offset,
            capped: false,
        })
    }

    /// Files a note as a new topic in one transaction: the topic is created
    /// (title and description from the caller) and the note filed under it.
    pub fn note_to_topic(
        &mut self,
        note: NoteId,
        new: super::NewTopic,
        author: Author,
    ) -> Result<TopicId> {
        self.atomically(|store| {
            let project = read_note(&store.conn, note)?.project;
            if project != new.project {
                return Err(Error::Invalid(format!(
                    "{note} belongs to another project than {}",
                    new.project
                )));
            }
            let topic = store.create_topic(new, author)?;
            store.file_notes(&[note], topic, author)?;
            Ok(topic)
        })
    }

    /// Puts a filed or dismissed note back in the inbox (the undo of
    /// filing it). What filing created stays: the topic, epic or entries.
    /// Its files come back from wherever filing moved them (ADR 0012, 5).
    pub fn unfile_note(&mut self, id: NoteId, author: Author) -> Result<()> {
        let tx = self.write()?;
        read_note(&tx, id)?;
        tx.execute(
            "UPDATE notes SET filed_topic_id = NULL, filed_epic_id = NULL, filed_at = NULL,
                    filed_by = NULL, filed_question_id = NULL, updated_at = ?2, updated_by = ?3
             WHERE id = ?1",
            params![id.0, now_ms(), author],
        )?;
        super::attachments::return_to_note(&tx, id, author)?;
        tx.commit()?;
        Ok(())
    }

    /// Marks open notes as turned into, or filed under, a topic of their
    /// project. The topic takes the first note's person when it has none
    /// (request 19), and the notes' files move to its description (ADR
    /// 0012, 5). A note filed as an entry goes through
    /// [`Store::note_to_entry`], whose files go to the entry.
    pub fn file_notes(&mut self, notes: &[NoteId], topic: TopicId, author: Author) -> Result<()> {
        let tx = self.write()?;
        let project = super::records::read_topic(&tx, topic)?.project;
        set_fate(
            &tx,
            notes,
            project,
            &topic.to_string(),
            Some(topic.0),
            None,
            author,
        )?;
        super::people::carry_person(&tx, notes, Record::Topic(topic), author, now_ms())?;
        super::attachments::carry_from_notes(&tx, notes, AttachOwner::Topic(topic), author)?;
        tx.commit()?;
        Ok(())
    }

    /// Files an open note as a Discussion entry of a topic, in one
    /// transaction: the entry keeps the note's words and author, the note
    /// is filed under the topic, and its files move to the entry (ADR
    /// 0012, 5). Undone by [`Store::unfile_note`] (files back to the note)
    /// and the entry's deletion.
    pub fn note_to_entry(&mut self, note: NoteId, topic: TopicId, author: Author) -> Result<Entry> {
        self.atomically(|store| {
            let n = read_note(&store.conn, note)?;
            let entry = store.log(
                topic,
                NewEntry {
                    kind: EntryKind::Discussion,
                    text: n.text.clone(),
                    state: None,
                    status: None,
                },
                n.author,
            )?;
            let tx = store.write()?;
            let project = super::records::read_topic(&tx, topic)?.project;
            set_fate(
                &tx,
                &[note],
                project,
                &topic.to_string(),
                Some(topic.0),
                None,
                author,
            )?;
            super::people::carry_person(&tx, &[note], Record::Topic(topic), author, now_ms())?;
            tx.execute(
                "UPDATE notes SET filed_entry_id = ?2 WHERE id = ?1",
                params![note.0, entry.id.0],
            )?;
            super::attachments::carry_from_notes(
                &tx,
                &[note],
                AttachOwner::Entry(entry.id),
                author,
            )?;
            tx.commit()?;
            Ok(entry)
        })
    }

    /// Marks open notes as turned into an epic of their project.
    pub fn file_notes_in_epic(
        &mut self,
        notes: &[NoteId],
        epic: EpicId,
        author: Author,
    ) -> Result<()> {
        let tx = self.write()?;
        let project = super::records::read_epic(&tx, epic)?.project;
        set_fate(
            &tx,
            notes,
            project,
            &epic.to_string(),
            None,
            Some(epic.0),
            author,
        )?;
        super::people::carry_person(&tx, notes, Record::Epic(epic), author, now_ms())?;
        super::attachments::carry_from_notes(&tx, notes, AttachOwner::Epic(epic), author)?;
        tx.commit()?;
        Ok(())
    }

    /// Takes open notes out of the inbox without filing them anywhere
    /// (duplicates, done, noise). `unfile_note` brings one back.
    pub fn dismiss_notes(&mut self, notes: &[NoteId], author: Author) -> Result<()> {
        let Some(first) = notes.first() else {
            return Ok(());
        };
        let tx = self.write()?;
        let project = read_note(&tx, *first)?.project;
        set_fate(&tx, notes, project, &first.to_string(), None, None, author)?;
        tx.commit()?;
        Ok(())
    }

    /// Sets the question a note answers (request 26), or clears it. The
    /// question must be a live question of the note's project.
    pub fn set_note_answers(
        &mut self,
        id: NoteId,
        question: Option<QuestionId>,
        author: Author,
    ) -> Result<()> {
        let tx = self.write()?;
        let note = read_note(&tx, id)?;
        if let Some(q) = question {
            let q = super::questions::read_question(&tx, q)?;
            if q.project != note.project {
                return Err(Error::Invalid(format!(
                    "{} belongs to another project than {id}",
                    q.id
                )));
            }
        }
        tx.execute(
            "UPDATE notes SET answers = ?2, updated_at = ?3, updated_by = ?4 WHERE id = ?1",
            params![id.0, question.map(|q| q.0), now_ms(), author],
        )?;
        tx.commit()?;
        Ok(())
    }

    /// Files an open note that answers a question as that answer, in one
    /// transaction (request 26): the question is answered with `answer`
    /// (the note's own text when `None`), with its Decision entry when
    /// `log_decision`, and the note is filed under the question's topic
    /// or epic (a project's question files it with no target). The note
    /// keeps its files and its `answers`. Undone by [`Store::unfile_note`]
    /// and putting the question back.
    pub fn note_to_answer(
        &mut self,
        note: NoteId,
        answer: Option<&str>,
        log_decision: bool,
        author: Author,
    ) -> Result<(QuestionId, Option<Entry>)> {
        self.atomically(|store| {
            let n = read_note(&store.conn, note)?;
            let Some(q) = n.answers else {
                return Err(Error::Invalid(format!("{note} answers no question")));
            };
            let question = super::questions::read_question(&store.conn, q)?;
            if question.project != n.project {
                return Err(Error::Invalid(format!(
                    "{q} belongs to another project than {note}"
                )));
            }
            let entry = store.answer(q, Some(answer.unwrap_or(&n.text)), log_decision, author)?;
            let (topic, epic) = match question.owner {
                Owner::Topic(t) => (Some(t.0), None),
                Owner::Epic(e) => (None, Some(e.0)),
                Owner::Project(_) => (None, None),
            };
            let tx = store.write()?;
            set_fate(
                &tx,
                &[note],
                n.project,
                &question.owner.to_string(),
                topic,
                epic,
                author,
            )?;
            tx.execute(
                "UPDATE notes SET filed_question_id = ?2 WHERE id = ?1",
                params![note.0, q.0],
            )?;
            tx.commit()?;
            Ok((q, entry))
        })
    }

    /// Files an open note as an open question of `owner`, in one
    /// transaction (components-records.md 5, Question for): the question's
    /// text is the note's first 300 characters on one line, asked of the
    /// note's Report to contact when that contact can be asked there. The
    /// note is filed under the topic or epic (a project files it with no
    /// target). Undone by [`Store::unfile_note`] and the question's
    /// deletion.
    pub fn note_to_question(
        &mut self,
        note: NoteId,
        owner: Owner,
        author: Author,
    ) -> Result<QuestionId> {
        self.atomically(|store| {
            let n = read_note(&store.conn, note)?;
            let text: String = n
                .text
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
                .chars()
                .take(super::QUESTION_MAX)
                .collect();
            let ask = |asked_to| super::NewQuestion {
                owner,
                text: text.clone(),
                asked_to,
                expected_on: None,
            };
            let asked = n.report_to.as_ref().map(|c| c.id);
            // A contact the record cannot see: the question is asked of
            // no one rather than refused (the savepoint undoes the try).
            let id = match asked {
                Some(c) => match store.ask(ask(Some(c)), author) {
                    Ok(id) => id,
                    Err(Error::NotFound(_) | Error::OutOfScope { .. }) => {
                        store.ask(ask(None), author)?
                    }
                    Err(e) => return Err(e),
                },
                None => store.ask(ask(None), author)?,
            };
            if super::questions::read_question(&store.conn, id)?.project != n.project {
                return Err(Error::Invalid(format!(
                    "{owner} belongs to another project than {note}"
                )));
            }
            let (topic, epic) = match owner {
                Owner::Topic(t) => (Some(t.0), None),
                Owner::Epic(e) => (None, Some(e.0)),
                Owner::Project(_) => (None, None),
            };
            let tx = store.write()?;
            set_fate(
                &tx,
                &[note],
                n.project,
                &owner.to_string(),
                topic,
                epic,
                author,
            )?;
            tx.execute(
                "UPDATE notes SET filed_question_id = ?2 WHERE id = ?1",
                params![note.0, id.0],
            )?;
            tx.commit()?;
            Ok(id)
        })
    }

    /// Sets a note's fate exactly as it was (the undo of putting it back in
    /// the inbox): target, time and who filed it.
    pub fn restore_note_fate(&mut self, id: NoteId, before: &Note, author: Author) -> Result<()> {
        let tx = self.write()?;
        read_note(&tx, id)?;
        tx.execute(
            "UPDATE notes SET filed_topic_id = ?2, filed_epic_id = ?3, filed_at = ?4, filed_by = ?5,
                    updated_at = ?6, updated_by = ?7,
                    filed_question_id = (SELECT id FROM questions WHERE id = ?8 AND deleted_at IS NULL)
             WHERE id = ?1",
            params![
                id.0,
                before.filed_topic.map(|t| t.0),
                before.filed_epic.map(|e| e.0),
                before.filed_at,
                before.filed_by,
                now_ms(),
                author,
                before.filed_question.map(|q| q.0)
            ],
        )?;
        // The files follow the filing again: to the entry the note was
        // filed as, else to the description of its topic or epic.
        if before.filed_at.is_some() {
            let entry: Option<i64> = tx
                .query_row(
                    "SELECT x.id FROM notes n JOIN entries x ON x.id = n.filed_entry_id
                 WHERE n.id = ?1 AND x.deleted_at IS NULL AND x.topic_id IS ?2",
                    params![id.0, before.filed_topic.map(|t| t.0)],
                    |r| r.get(0),
                )
                .optional()?;
            let to = match (entry, before.filed_topic, before.filed_epic) {
                (Some(e), _, _) => Some(AttachOwner::Entry(EntryId(e))),
                (None, Some(t), _) => Some(AttachOwner::Topic(t)),
                (None, None, Some(e)) => Some(AttachOwner::Epic(e)),
                _ => None,
            };
            if let Some(to) = to {
                super::attachments::carry_from_notes(&tx, &[id], to, author)?;
            }
        }
        tx.commit()?;
        Ok(())
    }
}

/// Inside the caller's transaction: every note must be live, in `project`
/// and still open (read here, so a note filed by another process since the
/// caller looked is refused), then all are stamped.
fn set_fate(
    tx: &rusqlite::Connection,
    notes: &[NoteId],
    project: ProjectId,
    target: &str,
    topic: Option<i64>,
    epic: Option<i64>,
    author: Author,
) -> Result<()> {
    for id in notes {
        let note = read_note(tx, *id)?;
        if note.project != project {
            return Err(Error::Invalid(format!(
                "{id} belongs to another project than {target}"
            )));
        }
        if !note.is_open() {
            return Err(Error::Invalid(format!(
                "{id} is no longer in the inbox (filed or dismissed since)"
            )));
        }
    }
    let now = now_ms();
    for id in notes {
        tx.execute(
            "UPDATE notes SET filed_topic_id = ?2, filed_epic_id = ?3, filed_at = ?4, filed_by = ?5,
                    filed_entry_id = NULL, filed_question_id = NULL, updated_at = ?4, updated_by = ?5
             WHERE id = ?1",
            params![id.0, topic, epic, now, author],
        )?;
    }
    Ok(())
}

pub(crate) fn read_note(conn: &rusqlite::Connection, id: NoteId) -> Result<Note> {
    conn.query_row(
        &format!(
            "SELECT {NOTE_COLS}, {STAMP_COLS} FROM notes WHERE id = ?1 AND deleted_at IS NULL"
        ),
        [id.0],
        note_row,
    )
    .optional()?
    .ok_or_else(|| Error::NotFound(id.to_string()))
}
