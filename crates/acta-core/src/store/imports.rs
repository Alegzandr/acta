//! Imports by Claude Code (ADR 0020, sections 3 and 5; docs/design/data.md
//! request 29): the write of an agreed plan in one transaction, the batch
//! it belongs to, the keys it bound and what each field was before, which
//! is what an undo needs.
//!
//! The plan is computed by `agent::fill`; this module trusts its shape but
//! not its freshness: the caller recomputes it inside the transaction of
//! [`Store::atomically`] and calls [`Store::import_write`] there. Records
//! are written by the store's own commands, so every rule of a normal
//! write holds. All of it is local: none of these tables is exported.

use std::collections::{BTreeMap, BTreeSet};

use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::timeline::system_event;
use super::trash::any_in_batch;
use super::{
    ContactPatch, EpicPatch, ImportTrash, KbEdit, KbSource, KbSuccessor, KbUpdate, KbWriteCtx,
    NewEntry, NewKb, NewQuestion, NewTopic, ProjectPatch, Store, TopicPatch, new_uuid,
};
use crate::date::Date;
use crate::error::{Error, Result};
use crate::model::{
    Author, ChangeKind, ContactId, ContactLevel, EntryId, EntryKind, EpicId, EventKind, FolderId,
    ImportId, KbId, KbKind, KbLogEvent, KbPairKind, KbPairState, KbState, NoteId, Owner, ProjectId,
    QuestionId, QuestionStatus, Record, Status, TopicId,
};
use crate::time::now_ms;

/// Parts one import may have (ADR 0020, 3).
pub const MAX_IMPORT_PARTS: i64 = 40;
/// How long after its first write an import takes another part.
pub const PART_WINDOW_MS: i64 = 24 * 60 * 60 * 1_000;
/// Longest source label of a part, in characters.
pub const SOURCE_LABEL_MAX: usize = 80;

/// What an import writes, in the order the app counts them.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum ImportKind {
    Project,
    Epic,
    Topic,
    Question,
    Note,
    Contact,
    Memory,
    Document,
    Entry,
}

impl ImportKind {
    pub const ALL: [ImportKind; 9] = [
        ImportKind::Project,
        ImportKind::Epic,
        ImportKind::Topic,
        ImportKind::Question,
        ImportKind::Note,
        ImportKind::Contact,
        ImportKind::Memory,
        ImportKind::Document,
        ImportKind::Entry,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            ImportKind::Project => "project",
            ImportKind::Epic => "epic",
            ImportKind::Topic => "topic",
            ImportKind::Question => "question",
            ImportKind::Note => "note",
            ImportKind::Contact => "contact",
            ImportKind::Memory => "memory",
            ImportKind::Document => "document",
            ImportKind::Entry => "entry",
        }
    }

    pub fn parse(text: &str) -> Option<ImportKind> {
        Self::ALL.into_iter().find(|k| k.as_str() == text)
    }

    /// The record with this local id.
    pub fn record(self, id: i64) -> Record {
        match self {
            ImportKind::Project => Record::Project(ProjectId(id)),
            ImportKind::Epic => Record::Epic(EpicId(id)),
            ImportKind::Topic => Record::Topic(TopicId(id)),
            ImportKind::Question => Record::Question(QuestionId(id)),
            ImportKind::Note => Record::Note(NoteId(id)),
            ImportKind::Contact => Record::Contact(ContactId(id)),
            ImportKind::Memory | ImportKind::Document => Record::Kb(KbId(id)),
            ImportKind::Entry => Record::Entry(EntryId(id)),
        }
    }
}

/// The kinds and local id under which a record may be listed: a knowledge
/// entry is a memory or a document.
fn kinds_of(record: Record) -> Option<(&'static str, i64)> {
    Some(match record {
        Record::Project(i) => ("'project'", i.0),
        Record::Epic(i) => ("'epic'", i.0),
        Record::Topic(i) => ("'topic'", i.0),
        Record::Question(i) => ("'question'", i.0),
        Record::Note(i) => ("'note'", i.0),
        Record::Contact(i) => ("'contact'", i.0),
        Record::Kb(i) => ("'memory','document'", i.0),
        Record::Entry(i) => ("'entry'", i.0),
        _ => return None,
    })
}

/// A field an import writes.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Field {
    Title,
    Description,
    State,
    Status,
    Due,
    Report,
    Asked,
    Summary,
    Body,
    /// A question's, a note's or an entry's text.
    Text,
    /// An entry's type.
    Type,
    Job,
    Company,
    /// A knowledge entry's state: `live`, or `superseded` by this import.
    Live,
    /// When and by whom the person of Report to was told (`<ms> <author>`,
    /// or empty): a new person resets it.
    Reported,
    /// The repository file a `file:` key names and its version
    /// ([`FileVersion`] as JSON): an update reads it again.
    File,
    /// When and by whom a knowledge entry's text was verified (`<ms>
    /// <author>`): writing a body is a verification. Part of the body, never
    /// counted on its own.
    Verified,
}

impl Field {
    pub const ALL: [Field; 17] = [
        Field::Title,
        Field::Description,
        Field::State,
        Field::Status,
        Field::Due,
        Field::Report,
        Field::Asked,
        Field::Summary,
        Field::Body,
        Field::Text,
        Field::Type,
        Field::Job,
        Field::Company,
        Field::Live,
        Field::Reported,
        Field::File,
        Field::Verified,
    ];

    pub fn parse(text: &str) -> Option<Field> {
        Self::ALL.into_iter().find(|f| f.as_str() == text)
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Field::Title => "title",
            Field::Description => "description",
            Field::State => "state",
            Field::Status => "status",
            Field::Due => "due",
            Field::Report => "report",
            Field::Asked => "asked",
            Field::Summary => "summary",
            Field::Body => "body",
            Field::Text => "text",
            Field::Type => "type",
            Field::Job => "job",
            Field::Company => "company",
            Field::Live => "live",
            Field::Reported => "reported",
            Field::File => "file",
            Field::Verified => "verified",
        }
    }
}

/// The hash a field's value is remembered by (the first 16 bytes of
/// SHA-256, hex).
pub fn field_hash(value: &str) -> String {
    let d = Sha256::digest(value.as_bytes());
    d.iter().take(16).map(|b| format!("{b:02x}")).collect()
}

/// A value of the plan. A person may be a contact line of the same plan.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PlanValue {
    Text(String),
    /// The contact of item `n` of the plan.
    Contact(usize),
}

impl PlanValue {
    fn text(&self) -> &str {
        match self {
            PlanValue::Text(t) => t,
            PlanValue::Contact(_) => "",
        }
    }
}

/// Where a new record goes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Parent {
    Project,
    Existing(Owner),
    /// The record of item `n` of the plan.
    Item(usize),
}

/// A knowledge entry settled against another one.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum KbSettled {
    Existing(KbId),
    /// The entry of item `n` of the plan.
    Item(usize),
}

/// What a create or an update carries beyond its fields.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct CreatePlan {
    pub fields: Vec<(Field, PlanValue)>,
    /// Entries: the day it is dated.
    pub date: Option<Date>,
    /// Knowledge: the pairs kept apart on purpose (`keep`).
    pub keep: Vec<(KbSettled, KbPairKind)>,
    /// Knowledge: the entries it supersedes.
    pub supersedes: Vec<KbId>,
    /// Knowledge: the repository file its `file:` key names, and its blob.
    pub file: Option<(String, Option<String>)>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PlanAction {
    Create(CreatePlan),
    /// Rewrites the fields of `write`, each with the value it had when
    /// the plan was made.
    Update {
        id: i64,
        write: CreatePlan,
        before: Vec<(Field, String)>,
    },
    /// Binds the key and changes nothing.
    Adopt {
        id: i64,
    },
    /// An imported record with nothing to write.
    Unchanged {
        id: i64,
    },
    /// Not touched, nor anything under it (its record is in the trash).
    Skip,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PlanItem {
    /// Line of the outline.
    pub line: usize,
    pub kind: ImportKind,
    /// The key and whether it was derived; `None` for a line that only
    /// names a record.
    pub key: Option<(String, bool)>,
    /// Adopting with a source key: the derived key the record is known by
    /// so far, which the new key replaces where it is bound.
    pub base: Option<String>,
    pub parent: Parent,
    pub action: PlanAction,
    /// Values left alone because they were changed in Acta since.
    pub kept: usize,
}

/// The folder a new project is linked to.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ImportLink {
    /// The repository root, canonical.
    pub root: String,
    pub keep_memory: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Target {
    /// The plan's first item creates it.
    New,
    Project(ProjectId),
}

/// Everything one write does. Its `Debug` form is what the staleness check
/// hashes, so every value that matters is in it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ImportPlan {
    pub batch: Option<ImportId>,
    pub target: Target,
    pub link: Option<ImportLink>,
    /// The folder `file:` keys are relative to, in a linked project.
    pub folder: Option<FolderId>,
    /// The part's source label.
    pub source: String,
    pub items: Vec<PlanItem>,
}

/// Provenance of the write.
#[derive(Clone, Debug, Default)]
pub struct ImportCtx {
    pub session: Option<String>,
    pub branch: Option<String>,
}

/// What a write did.
#[derive(Clone, Debug)]
pub struct ImportDone {
    pub import: ImportId,
    pub part: i64,
    pub project: ProjectId,
    pub folder: Option<FolderId>,
    /// Ids per kind, ascending.
    pub created: BTreeMap<ImportKind, Vec<i64>>,
    pub updated: BTreeMap<ImportKind, Vec<i64>>,
    pub adopted: BTreeMap<ImportKind, Vec<i64>>,
    pub kept: usize,
}

/// One write of an import.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ImportPart {
    pub part: i64,
    pub session: Option<String>,
    pub source: String,
    pub written_at: i64,
    pub created: Vec<(ImportKind, usize)>,
    pub updated: Vec<(ImportKind, usize)>,
    pub kept: usize,
}

/// An import by Claude Code (`I-n`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Import {
    pub id: ImportId,
    /// Also the delete batch of its undo (ADR 0020, 5).
    pub uuid: String,
    pub project: ProjectId,
    pub author: Author,
    pub created_at: i64,
    pub written_at: i64,
    /// It created its project.
    pub created_project: bool,
    /// The folder record it added, while it is not purged, and its path.
    pub folder: Option<FolderId>,
    pub folder_path: Option<String>,
    pub keep_memory: bool,
    /// Entries the settings writer added to the folder for it.
    pub settings: Vec<String>,
    pub seen_at: Option<i64>,
    pub notice_closed_at: Option<i64>,
    pub undone_at: Option<i64>,
    pub undone_by: Option<Author>,
    pub parts: Vec<ImportPart>,
}

impl Import {
    fn sum(
        &self,
        of: impl Fn(&ImportPart) -> &Vec<(ImportKind, usize)>,
    ) -> Vec<(ImportKind, usize)> {
        let mut all: BTreeMap<ImportKind, usize> = BTreeMap::new();
        for p in &self.parts {
            for (k, n) in of(p) {
                *all.entry(*k).or_default() += n;
            }
        }
        all.into_iter().collect()
    }

    /// Records created, per kind, all parts together.
    pub fn created(&self) -> Vec<(ImportKind, usize)> {
        self.sum(|p| &p.created)
    }

    /// Records updated, per kind, all parts together.
    pub fn updated(&self) -> Vec<(ImportKind, usize)> {
        self.sum(|p| &p.updated)
    }

    pub fn kept(&self) -> usize {
        self.parts.iter().map(|p| p.kept).sum()
    }

    /// The parts' source labels, each once, in order.
    pub fn sources(&self) -> Vec<&str> {
        let mut out: Vec<&str> = Vec::new();
        for p in &self.parts {
            if !out.contains(&p.source.as_str()) {
                out.push(&p.source);
            }
        }
        out
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ImportAction {
    Created,
    Updated,
    Adopted,
    /// A memory a memory of the import superseded.
    Superseded,
}

impl ImportAction {
    fn as_str(self) -> &'static str {
        match self {
            ImportAction::Created => "created",
            ImportAction::Updated => "updated",
            ImportAction::Adopted => "adopted",
            ImportAction::Superseded => "superseded",
        }
    }

    pub(super) fn parse(text: &str) -> ImportAction {
        match text {
            "created" => ImportAction::Created,
            "updated" => ImportAction::Updated,
            "superseded" => ImportAction::Superseded,
            _ => ImportAction::Adopted,
        }
    }
}

/// A field as an import changed it.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Known {
    /// The value before; absent for a record the import created.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub old: Option<String>,
    /// The hash of the value it wrote ([`field_hash`]); empty once the value
    /// is not the import's any more: an undo put back the one before, or
    /// found another. What it holds from then on is the person's.
    pub wrote: String,
    /// The hash the key held before; absent when it held none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub was: Option<String>,
}

/// What a memory's source of a file says, as an undo puts it back.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(super) struct FileVersion {
    pub folder: i64,
    pub path: String,
    /// Whether the memory names the file at all.
    pub linked: bool,
    pub blob: Option<String>,
}

/// One record of an import (`import_items`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ImportItem {
    pub kind: ImportKind,
    pub record: Record,
    pub part: i64,
    pub action: ImportAction,
    /// The source key, never a derived one.
    pub key: Option<String>,
    pub fields: BTreeMap<String, Known>,
}

/// Where a record came from (Provenance, request 29).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ImportOrigin {
    pub import: ImportId,
    pub source: String,
    /// The source key when the source gave one.
    pub key: Option<String>,
}

/// The live binding of a key (`import_keys`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ImportKey {
    pub key: String,
    pub derived: bool,
    pub kind: ImportKind,
    pub id: i64,
    pub import: ImportId,
    /// What the derived keys under it are made from, when not `key`.
    pub base: Option<String>,
    /// The hash of each field as the last import wrote it.
    pub fields: BTreeMap<String, String>,
}

/// A record as a plan reads it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ImportFacts {
    pub project: ProjectId,
    /// The record it sits under.
    pub parent: Owner,
    pub fields: Vec<(Field, String)>,
    /// Settled by someone since (an answered question, a filed note, a
    /// superseded memory): nothing on it is rewritten.
    pub locked: bool,
}

impl ImportFacts {
    pub fn get(&self, field: Field) -> Option<&str> {
        self.fields
            .iter()
            .find(|(f, _)| *f == field)
            .map(|(_, v)| v.as_str())
    }
}

fn counts_json(m: &BTreeMap<ImportKind, Vec<i64>>) -> String {
    let c: BTreeMap<&str, usize> = m
        .iter()
        .filter(|(_, v)| !v.is_empty())
        .map(|(k, v)| (k.as_str(), v.len()))
        .collect();
    serde_json::to_string(&c).expect("json")
}

fn counts_of(text: &str) -> Vec<(ImportKind, usize)> {
    let m: BTreeMap<String, usize> = serde_json::from_str(text).unwrap_or_default();
    let mut v: Vec<(ImportKind, usize)> = m
        .into_iter()
        .filter_map(|(k, n)| Some((ImportKind::parse(&k)?, n)))
        .collect();
    v.sort();
    v
}

/// The write in progress: the ids of the items already written.
struct Writer {
    import: ImportId,
    part: i64,
    project: ProjectId,
    folder: Option<FolderId>,
    ids: Vec<Option<i64>>,
    kinds: Vec<ImportKind>,
    done: ImportDone,
    /// Topics a child of the import touched.
    touched: BTreeSet<i64>,
}

impl Store {
    // ---- reading ----

    /// The imports, newest first, of one project or of all.
    pub fn imports(&self, project: Option<ProjectId>) -> Result<Vec<Import>> {
        self.read_imports("(?1 IS NULL OR project_id = ?1)", project.map(|p| p.0))
    }

    pub fn import_record(&self, id: ImportId) -> Result<Import> {
        self.read_imports("id = ?1", Some(id.0))?
            .pop()
            .ok_or_else(|| Error::NotFound(id.to_string()))
    }

    fn read_imports(&self, cond: &str, arg: Option<i64>) -> Result<Vec<Import>> {
        let mut out: Vec<Import> = self
            .conn
            .prepare(&format!(
                "SELECT id, uuid, project_id, author, created_at, written_at, created_project, folder_id,
                        folder_path, keep_memory, settings, seen_at, notice_closed_at, undone_at, undone_by
                 FROM imports WHERE {cond} ORDER BY id DESC"
            ))?
            .query_map([arg], |r| {
                Ok(Import {
                    id: ImportId(r.get(0)?),
                    uuid: r.get(1)?,
                    project: ProjectId(r.get(2)?),
                    author: r.get(3)?,
                    created_at: r.get(4)?,
                    written_at: r.get(5)?,
                    created_project: r.get(6)?,
                    folder: r.get::<_, Option<i64>>(7)?.map(FolderId),
                    folder_path: r.get(8)?,
                    keep_memory: r.get(9)?,
                    settings: serde_json::from_str(&r.get::<_, String>(10)?).unwrap_or_default(),
                    seen_at: r.get(11)?,
                    notice_closed_at: r.get(12)?,
                    undone_at: r.get(13)?,
                    undone_by: r.get(14)?,
                    parts: Vec::new(),
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
        let mut parts = self.conn.prepare(
            "SELECT part, session, source, written_at, created, updated, kept
             FROM import_parts WHERE import_id = ?1 ORDER BY part",
        )?;
        for i in &mut out {
            i.parts = parts
                .query_map([i.id.0], |r| {
                    Ok(ImportPart {
                        part: r.get(0)?,
                        session: r.get(1)?,
                        source: r.get(2)?,
                        written_at: r.get(3)?,
                        created: counts_of(&r.get::<_, String>(4)?),
                        updated: counts_of(&r.get::<_, String>(5)?),
                        kept: r.get::<_, i64>(6)?.max(0) as usize,
                    })
                })?
                .collect::<rusqlite::Result<_>>()?;
        }
        Ok(out)
    }

    /// The records of an import (Show records): created first, by kind.
    pub fn import_records(&self, id: ImportId) -> Result<Vec<ImportItem>> {
        let mut items = self
            .conn
            .prepare(
                "SELECT kind, record_id, part, action, key, derived, fields
                 FROM import_items WHERE import_id = ?1",
            )?
            .query_map([id.0], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, i64>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, Option<String>>(4)?,
                    r.get::<_, bool>(5)?,
                    r.get::<_, String>(6)?,
                ))
            })?
            .filter_map(|row| {
                let (kind, record, part, action, key, derived, fields) = match row {
                    Ok(x) => x,
                    Err(e) => return Some(Err(e)),
                };
                let kind = ImportKind::parse(&kind)?;
                Some(Ok(ImportItem {
                    kind,
                    record: kind.record(record),
                    part,
                    action: ImportAction::parse(&action),
                    key: key.filter(|_| !derived),
                    fields: serde_json::from_str(&fields).unwrap_or_default(),
                }))
            })
            .collect::<rusqlite::Result<Vec<_>>>()?;
        items.sort_by_key(|i| (i.action as u8, i.kind, kinds_of(i.record).map(|k| k.1)));
        Ok(items)
    }

    /// The import that created `record`, if one did.
    pub fn import_origin(&self, record: Record) -> Result<Option<ImportOrigin>> {
        let Some((kinds, id)) = kinds_of(record) else {
            return Ok(None);
        };
        Ok(self
            .conn
            .query_row(
                &format!(
                    "SELECT i.import_id, p.source, i.key, i.derived
                     FROM import_items i
                     JOIN import_parts p ON p.import_id = i.import_id AND p.part = i.part
                     WHERE i.kind IN ({kinds}) AND i.record_id = ?1 AND i.action = 'created'
                     ORDER BY i.import_id LIMIT 1"
                ),
                [id],
                |r| {
                    let derived: bool = r.get(3)?;
                    Ok(ImportOrigin {
                        import: ImportId(r.get(0)?),
                        source: r.get(1)?,
                        key: r.get::<_, Option<String>>(2)?.filter(|_| !derived),
                    })
                },
            )
            .optional()?)
    }

    /// The import named by a system event's value (`import_created`,
    /// `import_updated`); `None` for one of another installation.
    pub fn import_by_uuid(&self, uuid: &str) -> Result<Option<ImportId>> {
        Ok(self
            .conn
            .query_row("SELECT id FROM imports WHERE uuid = ?1", [uuid], |r| {
                Ok(ImportId(r.get(0)?))
            })
            .optional()?)
    }

    /// The keys bound in a project.
    pub fn import_keys(&self, project: ProjectId) -> Result<Vec<ImportKey>> {
        let mut stmt = self.conn.prepare(
            "SELECT key, derived, kind, record_id, import_id, fields, base FROM import_keys
             WHERE project_id = ?1 ORDER BY kind, record_id",
        )?;
        let rows = stmt.query_map([project.0], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, bool>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, i64>(3)?,
                r.get::<_, i64>(4)?,
                r.get::<_, String>(5)?,
                r.get::<_, Option<String>>(6)?,
            ))
        })?;
        let mut out = Vec::new();
        for row in rows {
            let (key, derived, kind, id, import, fields, base) = row?;
            let Some(kind) = ImportKind::parse(&kind) else {
                continue;
            };
            let id = match kind {
                // A contact merged since: the one that holds its uses.
                ImportKind::Contact => super::people::follow_merges(&self.conn, id)?,
                _ => id,
            };
            out.push(ImportKey {
                key,
                derived,
                kind,
                id,
                import: ImportId(import),
                base,
                fields: serde_json::from_str(&fields).unwrap_or_default(),
            });
        }
        Ok(out)
    }

    /// The hashes ([`field_hash`]) of the keys whose records were deleted
    /// from the trash for good. With a contact: the record was one merged
    /// into it, so the key is that contact's now.
    pub fn import_purged(&self, project: ProjectId) -> Result<BTreeMap<String, Option<ContactId>>> {
        let rows: Vec<(String, Option<i64>)> = self
            .conn
            .prepare(
                "SELECT key_hash, contact_id FROM import_purged
                 WHERE project_id = ?1 AND waits_for = 0",
            )?
            .query_map([project.0], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<rusqlite::Result<_>>()?;
        rows.into_iter()
            .map(|(hash, c)| {
                let c = c.map(|c| super::people::follow_merges(&self.conn, c));
                Ok((hash, c.transpose()?.map(ContactId)))
            })
            .collect()
    }

    /// A live record as a plan compares it; `None` when it is not live.
    pub fn import_facts(&self, kind: ImportKind, id: i64) -> Result<Option<ImportFacts>> {
        let facts = self.live_facts(kind, id);
        match facts {
            Ok(f) => Ok(Some(f)),
            Err(Error::NotFound(_)) => Ok(None),
            Err(e) => Err(e),
        }
    }

    pub(super) fn live_facts(&self, kind: ImportKind, id: i64) -> Result<ImportFacts> {
        let day = |d: Option<Date>| d.map(|d| d.to_string()).unwrap_or_default();
        let who = |c: &Option<crate::model::ContactRef>| {
            c.as_ref().map(|c| c.id.to_string()).unwrap_or_default()
        };
        Ok(match kind {
            ImportKind::Project => {
                let p = self.project(ProjectId(id))?;
                ImportFacts {
                    project: p.id,
                    parent: Owner::Project(p.id),
                    fields: vec![
                        (Field::Title, p.title),
                        (Field::Description, p.description),
                        (Field::Due, day(p.due_on)),
                    ],
                    locked: false,
                }
            }
            ImportKind::Epic => {
                let e = self.epic(EpicId(id))?;
                ImportFacts {
                    project: e.project,
                    parent: Owner::Project(e.project),
                    fields: vec![
                        (Field::Title, e.title),
                        (Field::Description, e.description),
                        (Field::State, e.state),
                        (Field::Due, day(e.due_on)),
                        (Field::Report, who(&e.report.to)),
                    ],
                    locked: false,
                }
            }
            ImportKind::Topic => {
                let t = self.topic(TopicId(id))?;
                ImportFacts {
                    project: t.project,
                    parent: t.epic.map_or(Owner::Project(t.project), Owner::Epic),
                    fields: vec![
                        (Field::Title, t.title),
                        (Field::Description, t.description),
                        (Field::State, t.state),
                        (Field::Status, t.status.as_str().into()),
                        (Field::Due, day(t.due_on)),
                        (Field::Report, who(&t.report.to)),
                    ],
                    locked: false,
                }
            }
            ImportKind::Question => {
                let q = self.question(QuestionId(id))?;
                ImportFacts {
                    project: q.project,
                    parent: q.owner,
                    locked: q.status != QuestionStatus::Open,
                    fields: vec![
                        (Field::Text, q.text),
                        (Field::Asked, who(&q.asked_to)),
                        (Field::Due, day(q.expected_on)),
                    ],
                }
            }
            ImportKind::Note => {
                let n = self.note(NoteId(id))?;
                ImportFacts {
                    project: n.project,
                    parent: Owner::Project(n.project),
                    fields: vec![(Field::Text, n.text)],
                    locked: n.filed_at.is_some(),
                }
            }
            ImportKind::Entry => {
                let e = self.entry(EntryId(id))?;
                ImportFacts {
                    project: self.topic(e.topic)?.project,
                    parent: Owner::Topic(e.topic),
                    fields: vec![(Field::Type, e.kind.as_str().into()), (Field::Text, e.text)],
                    locked: false,
                }
            }
            ImportKind::Memory | ImportKind::Document => {
                let k = self.kb_entry(KbId(id))?;
                ImportFacts {
                    project: k.project,
                    parent: k.owner,
                    locked: k.state != KbState::Live,
                    fields: vec![
                        (Field::Title, k.title),
                        (Field::Summary, k.summary),
                        (Field::Body, k.body),
                    ],
                }
            }
            ImportKind::Contact => {
                let c = self.contact(ContactId(id))?;
                ImportFacts {
                    // A contact of all projects belongs to none.
                    project: c.level.project().unwrap_or(ProjectId(0)),
                    parent: Owner::Project(c.level.project().unwrap_or(ProjectId(0))),
                    fields: vec![
                        (Field::Title, c.name),
                        (Field::Job, c.job_title.unwrap_or_default()),
                        (Field::Company, c.company.unwrap_or_default()),
                    ],
                    // The details are the person's (ADR 0020, 9).
                    locked: true,
                }
            }
        })
    }

    /// A live document of the project with exactly this body.
    pub fn document_with_body(
        &self,
        project: ProjectId,
        body: &str,
        exclude: Option<KbId>,
    ) -> Result<Option<KbId>> {
        Ok(self
            .conn
            .query_row(
                "SELECT id FROM kb_entries WHERE project_id = ?1 AND kind = 'document'
                   AND deleted_at IS NULL AND state = 'live' AND trim(body) = trim(?2) AND id IS NOT ?3
                 ORDER BY id LIMIT 1",
                params![project.0, body, exclude.map(|k| k.0)],
                |r| Ok(KbId(r.get(0)?)),
            )
            .optional()?)
    }

    /// Whether `id` takes another part now, from a session of `project`:
    /// the part's number, or why not.
    pub fn import_next_part(&self, id: ImportId, project: ProjectId) -> Result<i64> {
        let i = self
            .import_record(id)
            .ok()
            .filter(|i| i.project == project)
            .ok_or_else(|| Error::Invalid(format!("no import {id} in this project")))?;
        if i.undone_at.is_some() {
            return Err(Error::Invalid(format!(
                "{id} was undone; start a new import"
            )));
        }
        if now_ms() - i.created_at > PART_WINDOW_MS {
            return Err(Error::Invalid(format!(
                "{id} is more than 24 hours old; start a new import"
            )));
        }
        // Undo goes newest first: a part joining an older import could
        // rewrite what the newer one wrote.
        let newer: Option<i64> = self.conn.query_row(
            "SELECT max(id) FROM imports WHERE project_id = ?1 AND id > ?2 AND undone_at IS NULL",
            params![project.0, id.0],
            |r| r.get(0),
        )?;
        if let Some(n) = newer {
            return Err(Error::Invalid(format!(
                "{} is newer than {id}; join that one or start a new import",
                ImportId(n)
            )));
        }
        // Nor while a newer one waits in the trash: the part could take a key
        // that one needs back, and each would then refuse the other's restore.
        for n in self.imports(Some(project))? {
            if n.id > id && self.import_in_trash(n.id)? == ImportTrash::Waiting {
                return Err(Error::Invalid(format!(
                    "{} is newer, and undone but still in the trash; start a new import",
                    n.id
                )));
            }
        }
        let part = i.parts.last().map_or(1, |p| p.part + 1);
        if part > MAX_IMPORT_PARTS {
            return Err(Error::Invalid(format!(
                "{id} has {MAX_IMPORT_PARTS} parts, the limit; start a new import"
            )));
        }
        Ok(part)
    }

    // ---- local markers ----

    /// The import's dot goes (request 29). Local, never exported.
    pub fn mark_import_seen(&mut self, id: ImportId) -> Result<bool> {
        let tx = self.write()?;
        let n = tx.execute(
            "UPDATE imports SET seen_at = ?2 WHERE id = ?1 AND (seen_at IS NULL OR seen_at < written_at)",
            params![id.0, now_ms()],
        )?;
        tx.commit()?;
        Ok(n > 0)
    }

    /// Closes the notice of an import and of the project's older ones.
    pub fn close_import_notice(&mut self, id: ImportId) -> Result<bool> {
        let tx = self.write()?;
        let n = tx.execute(
            "UPDATE imports SET notice_closed_at = ?2 WHERE id <= ?1 AND notice_closed_at IS NULL
               AND project_id = (SELECT project_id FROM imports WHERE id = ?1)",
            params![id.0, now_ms()],
        )?;
        tx.commit()?;
        Ok(n > 0)
    }

    /// Records what the settings writer added to the import's folder. It
    /// runs after the import's commit: a settings file cannot roll back.
    pub fn import_settings(&mut self, id: ImportId, added: &[String]) -> Result<()> {
        let tx = self.write()?;
        tx.execute(
            "UPDATE imports SET settings = ?2 WHERE id = ?1",
            params![id.0, serde_json::to_string(added).expect("json")],
        )?;
        tx.commit()?;
        Ok(())
    }

    // ---- writing ----

    /// Writes a plan as a new import or another part of one. Everything or
    /// nothing: call it inside [`Store::atomically`] after recomputing the
    /// plan there (it opens its own transaction otherwise).
    pub fn import_write(
        &mut self,
        plan: &ImportPlan,
        ctx: &ImportCtx,
        author: Author,
    ) -> Result<ImportDone> {
        self.atomically(|s| s.import_in(plan, ctx, author))
    }

    fn import_in(
        &mut self,
        plan: &ImportPlan,
        ctx: &ImportCtx,
        author: Author,
    ) -> Result<ImportDone> {
        let started = now_ms();
        let unread = self.unread()?.topics;

        // The project comes first: the import row points at it.
        let mut ids: Vec<Option<i64>> = vec![None; plan.items.len()];
        let (project, folder) = match plan.target {
            Target::Project(p) => {
                self.project(p)?;
                (p, plan.folder)
            }
            Target::New => {
                let (Some(first), Some(link)) = (plan.items.first(), &plan.link) else {
                    return Err(Error::Invalid(
                        "a new project needs its line and link".into(),
                    ));
                };
                let (ImportKind::Project, PlanAction::Create(c)) = (first.kind, &first.action)
                else {
                    return Err(Error::Invalid("the project line comes first".into()));
                };
                if plan.batch.is_some() {
                    return Err(Error::Invalid("an import creates one project".into()));
                }
                let p = self.create_project(
                    value(&c.fields, Field::Title),
                    value(&c.fields, Field::Description),
                    author,
                )?;
                self.set_day(Owner::Project(p), &c.fields, author)?;
                ids[0] = Some(p.0);
                let f = self.add_folder(Owner::Project(p), link.root.as_ref(), author)?;
                (p, Some(f))
            }
        };

        let (import, part) = match plan.batch {
            Some(id) => (id, self.import_next_part(id, project)?),
            None => {
                let tx = self.write()?;
                let link = plan.link.as_ref();
                tx.execute(
                    "INSERT INTO imports (uuid, project_id, author, session, created_at, written_at,
                                          created_project, folder_id, folder_path, keep_memory)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?6, ?7, ?8, ?9)",
                    params![
                        new_uuid(),
                        project.0,
                        author,
                        ctx.session,
                        started,
                        plan.target == Target::New,
                        folder.filter(|_| link.is_some()).map(|f| f.0),
                        link.map(|l| l.root.as_str()),
                        link.is_some_and(|l| l.keep_memory),
                    ],
                )?;
                let id = ImportId(tx.last_insert_rowid());
                tx.commit()?;
                (id, 1)
            }
        };

        let mut w = Writer {
            import,
            part,
            project,
            folder,
            ids,
            kinds: plan.items.iter().map(|i| i.kind).collect(),
            done: ImportDone {
                import,
                part,
                project,
                folder: folder.filter(|_| plan.link.is_some()),
                created: BTreeMap::new(),
                updated: BTreeMap::new(),
                adopted: BTreeMap::new(),
                kept: plan.items.iter().map(|i| i.kept).sum(),
            },
            touched: BTreeSet::new(),
        };
        let uuid: String =
            self.conn
                .query_row("SELECT uuid FROM imports WHERE id = ?1", [import.0], |r| {
                    r.get(0)
                })?;

        // Kind by kind, so ids are contiguous and a parent or a person
        // exists before what names it.
        let order = |k: ImportKind| match k {
            ImportKind::Project => 0,
            ImportKind::Contact => 1,
            ImportKind::Epic => 2,
            ImportKind::Topic => 3,
            ImportKind::Question => 4,
            ImportKind::Entry => 5,
            ImportKind::Note => 6,
            ImportKind::Memory | ImportKind::Document => 7,
        };
        let mut turn: Vec<usize> = (0..plan.items.len()).collect();
        turn.sort_by_key(|&i| (order(plan.items[i].kind), i));
        for i in turn {
            self.import_item(&mut w, plan, i, ctx, author, &uuid)?;
        }

        let now = now_ms();
        let tx = self.write()?;
        tx.execute(
            "INSERT INTO import_parts (import_id, part, session, source, started_at, written_at,
                                       created, updated, kept)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                import.0,
                part,
                ctx.session,
                plan.source,
                started,
                now,
                counts_json(&w.done.created),
                counts_json(&w.done.updated),
                w.done.kept as i64,
            ],
        )?;
        tx.execute(
            "UPDATE imports SET written_at = ?2 WHERE id = ?1",
            params![import.0, now],
        )?;
        tx.commit()?;

        // The import is the one unread thing (request 29): its records are
        // already read. A topic it only added to stays unread if it was.
        for (kind, list) in w.done.created.iter().chain(&w.done.updated) {
            for id in list {
                self.mark_seen(kind.record(*id))?;
            }
        }
        for t in &w.touched {
            if !unread.contains(&TopicId(*t)) {
                self.mark_seen(Record::Topic(TopicId(*t)))?;
            }
        }
        Ok(w.done)
    }

    fn import_item(
        &mut self,
        w: &mut Writer,
        plan: &ImportPlan,
        i: usize,
        ctx: &ImportCtx,
        author: Author,
        uuid: &str,
    ) -> Result<()> {
        let item = &plan.items[i];
        let kind = item.kind;
        match &item.action {
            PlanAction::Skip => {}
            PlanAction::Unchanged { id } => w.ids[i] = Some(*id),
            PlanAction::Adopt { id } => {
                w.ids[i] = Some(*id);
                w.done.adopted.entry(kind).or_default().push(*id);
                self.save_item(w, item, *id, ImportAction::Adopted, BTreeMap::new())?;
            }
            PlanAction::Create(c) => {
                let id = match w.ids[i] {
                    // The project, created before the import row.
                    Some(id) => id,
                    None => self.create_item(w, item, c, ctx, author)?,
                };
                w.ids[i] = Some(id);
                w.done.created.entry(kind).or_default().push(id);
                if kind == ImportKind::Topic {
                    // One creation event, naming the import; what the
                    // topic was created with is not a change.
                    let tx = self.write()?;
                    tx.execute(
                        "DELETE FROM entries WHERE topic_id = ?1 AND kind = 'system' AND event <> 'created'",
                        [id],
                    )?;
                    tx.execute(
                        "UPDATE entries SET event = ?2, old_value = ?3, new_value = ?4
                         WHERE topic_id = ?1 AND kind = 'system'",
                        params![id, EventKind::ImportCreated, plan.source, uuid],
                    )?;
                    tx.commit()?;
                }
                let fields = self
                    .live_facts(kind, id)?
                    .fields
                    .into_iter()
                    .map(|(f, v)| {
                        let known = Known {
                            wrote: field_hash(&v),
                            ..Known::default()
                        };
                        (f.as_str().to_owned(), known)
                    })
                    .collect();
                self.save_item(w, item, id, ImportAction::Created, fields)?;
            }
            PlanAction::Update { id, write, before } => {
                w.ids[i] = Some(*id);
                // What the write changes beside the fields it names.
                let mut before = before.clone();
                if has(&write.fields, Field::Report) {
                    before.push((Field::Reported, self.reported_value(kind, *id)?));
                }
                let knowledge = matches!(kind, ImportKind::Memory | ImportKind::Document);
                if knowledge && has(&write.fields, Field::Body) {
                    before.push((Field::Verified, self.verified_value(*id)?));
                }
                let file = match (&write.file, w.folder) {
                    (Some((path, _)), Some(f)) => Some((f.0, path.as_str())),
                    _ => None,
                };
                let version = |s: &Store| file.map(|(f, p)| s.file_value(*id, f, p)).transpose();
                before.extend(version(self)?.map(|v| (Field::File, v)));
                self.update_item(w, item, *id, write, ctx, author)?;
                w.done.updated.entry(kind).or_default().push(*id);
                if kind == ImportKind::Topic {
                    let tx = self.write()?;
                    system_event(
                        &tx,
                        TopicId(*id),
                        EventKind::ImportUpdated,
                        Some(plan.source.clone()),
                        Some(uuid.to_owned()),
                        author,
                        now_ms(),
                    )?;
                    tx.commit()?;
                }
                let now = self.live_facts(kind, *id)?;
                let mut fields = BTreeMap::new();
                for (f, old) in before {
                    let wrote = match f {
                        Field::Reported => self.reported_value(kind, *id)?,
                        Field::File => version(self)?.unwrap_or_default(),
                        Field::Verified => self.verified_value(*id)?,
                        f => now.get(f).unwrap_or_default().to_owned(),
                    };
                    if f == Field::File && wrote == old {
                        continue;
                    }
                    let known = Known {
                        old: Some(old),
                        wrote: field_hash(&wrote),
                        was: None,
                    };
                    fields.insert(f.as_str().to_owned(), known);
                }
                self.save_item(w, item, *id, ImportAction::Updated, fields)?;
            }
        }
        Ok(())
    }

    /// The value of [`Field::Reported`] now.
    pub(super) fn reported_value(&self, kind: ImportKind, id: i64) -> Result<String> {
        let report = match kind {
            ImportKind::Epic => self.epic(EpicId(id))?.report,
            ImportKind::Topic => self.topic(TopicId(id))?.report,
            _ => return Ok(String::new()),
        };
        Ok(match (report.at, report.by) {
            (Some(at), Some(by)) => format!("{at} {}", by.as_str()),
            (Some(at), None) => at.to_string(),
            _ => String::new(),
        })
    }

    /// The value of [`Field::Verified`] now.
    pub(super) fn verified_value(&self, id: i64) -> Result<String> {
        let k = self.kb_entry(KbId(id))?;
        Ok(format!("{} {}", k.verified_at, k.verified_by.as_str()))
    }

    /// The value of [`Field::File`] now, for one file.
    pub(super) fn file_value(&self, entry: i64, folder: i64, path: &str) -> Result<String> {
        let blob: Option<Option<String>> = self
            .conn
            .query_row(
                "SELECT blob FROM kb_links
                 WHERE entry_id = ?1 AND kind = 'file' AND folder_id = ?2 AND target_text = ?3",
                params![entry, folder, path],
                |r| r.get(0),
            )
            .optional()?;
        let version = FileVersion {
            folder,
            path: path.to_owned(),
            linked: blob.is_some(),
            blob: blob.flatten(),
        };
        Ok(serde_json::to_string(&version).expect("json"))
    }

    /// The owner an item goes under.
    fn parent_of(&self, w: &Writer, plan_parent: Parent) -> Result<Owner> {
        match plan_parent {
            Parent::Project => Ok(Owner::Project(w.project)),
            Parent::Existing(o) => Ok(o),
            Parent::Item(n) => {
                let id = w.ids.get(n).copied().flatten();
                let id =
                    id.ok_or_else(|| Error::Invalid("a parent line was not written".into()))?;
                match w.kinds[n] {
                    ImportKind::Epic => Ok(Owner::Epic(EpicId(id))),
                    ImportKind::Topic => Ok(Owner::Topic(TopicId(id))),
                    _ => Ok(Owner::Project(w.project)),
                }
            }
        }
    }

    fn set_day(
        &mut self,
        owner: Owner,
        fields: &[(Field, PlanValue)],
        author: Author,
    ) -> Result<()> {
        match day(fields)? {
            Some(d) => self.set_due(owner, Some(d), author),
            None => Ok(()),
        }
    }

    fn create_item(
        &mut self,
        w: &mut Writer,
        item: &PlanItem,
        c: &CreatePlan,
        ctx: &ImportCtx,
        author: Author,
    ) -> Result<i64> {
        let f = &c.fields;
        let owner = self.parent_of(w, item.parent)?;
        let person = |field| contact(f, field, &w.ids);
        Ok(match item.kind {
            ImportKind::Project => {
                return Err(Error::Invalid(
                    "an import creates one project, first".into(),
                ));
            }
            ImportKind::Contact => {
                let level = ContactLevel::Project(w.project);
                let id = self.create_contact(value(f, Field::Title), level, author)?;
                let detail = |field| Some(value(f, field).to_owned()).filter(|v| !v.is_empty());
                let (job, company) = (detail(Field::Job), detail(Field::Company));
                if job.is_some() || company.is_some() {
                    // Only here, at creation (ADR 0020, 9).
                    let patch = ContactPatch {
                        job_title: Some(job),
                        company: Some(company),
                        ..ContactPatch::default()
                    };
                    self.update_contact(id, patch, author)?;
                }
                id.0
            }
            ImportKind::Epic => {
                let id = self.create_epic(
                    w.project,
                    value(f, Field::Title),
                    value(f, Field::Description),
                    author,
                )?;
                if has(f, Field::State) {
                    let patch = EpicPatch {
                        state: Some(value(f, Field::State).to_owned()),
                        ..EpicPatch::default()
                    };
                    self.update_epic(id, patch, author)?;
                }
                self.set_day(Owner::Epic(id), f, author)?;
                if let Some(c) = person(Field::Report)? {
                    self.set_report_to(Record::Epic(id), Some(c), author)?;
                }
                id.0
            }
            ImportKind::Topic => {
                let id = self.create_topic(
                    NewTopic {
                        project: w.project,
                        epic: match owner {
                            Owner::Epic(e) => Some(e),
                            _ => None,
                        },
                        title: value(f, Field::Title).to_owned(),
                        description: value(f, Field::Description).to_owned(),
                        status: Status::parse(value(f, Field::Status)).unwrap_or(Status::Planned),
                    },
                    author,
                )?;
                if has(f, Field::State) {
                    let patch = TopicPatch {
                        state: Some(value(f, Field::State).to_owned()),
                        ..TopicPatch::default()
                    };
                    self.update_topic(id, patch, author)?;
                }
                self.set_day(Owner::Topic(id), f, author)?;
                if let Some(c) = person(Field::Report)? {
                    self.set_report_to(Record::Topic(id), Some(c), author)?;
                }
                id.0
            }
            ImportKind::Question => {
                let new = NewQuestion {
                    owner,
                    text: value(f, Field::Text).to_owned(),
                    asked_to: person(Field::Asked)?,
                    expected_on: day(f)?,
                };
                w.touch(owner);
                self.ask(new, author)?.0
            }
            ImportKind::Entry => {
                let Owner::Topic(t) = owner else {
                    return Err(Error::Invalid("an entry goes under a topic".into()));
                };
                let kind = EntryKind::parse(value(f, Field::Type))
                    .ok_or_else(|| Error::Invalid("an entry needs its type".into()))?;
                let new = NewEntry {
                    kind,
                    text: value(f, Field::Text).to_owned(),
                    state: None,
                    status: None,
                };
                let id = self.log(t, new, author)?.id;
                w.touch(owner);
                if let Some(d) = c.date {
                    // Dated by its source: noon UTC of that day, so it sits
                    // on that day of the timeline in nearly every zone.
                    let at = (d.days() * 86_400_000 + 43_200_000).min(now_ms());
                    let tx = self.write()?;
                    tx.execute(
                        "UPDATE entries SET created_at = ?2, updated_at = ?2 WHERE id = ?1",
                        params![id.0, at],
                    )?;
                    tx.commit()?;
                }
                id.0
            }
            ImportKind::Note => self.add_note(w.project, value(f, Field::Text), author)?.0,
            ImportKind::Memory | ImportKind::Document => {
                let new = NewKb {
                    owner,
                    kind: if item.kind == ImportKind::Memory {
                        KbKind::Memory
                    } else {
                        KbKind::Document
                    },
                    title: value(f, Field::Title).to_owned(),
                    summary: value(f, Field::Summary).to_owned(),
                    body: value(f, Field::Body).to_owned(),
                    from_file: false,
                };
                let kbctx = kb_ctx(w, c, ctx);
                let id = if c.supersedes.is_empty() {
                    self.kb_create_with(new, &kbctx, author)?
                } else {
                    self.kb_supersede(KbSuccessor::Create(new), &c.supersedes, &kbctx, author)?
                        .0
                };
                self.kb_import_revision(id, 1)?;
                self.settle(w, item, id, c, ctx, author)?;
                id.0
            }
        })
    }

    fn update_item(
        &mut self,
        w: &mut Writer,
        item: &PlanItem,
        id: i64,
        c: &CreatePlan,
        ctx: &ImportCtx,
        author: Author,
    ) -> Result<()> {
        let f = &c.fields;
        let text = |field| has(f, field).then(|| value(f, field).to_owned());
        match item.kind {
            ImportKind::Question => {
                self.patch_item(item.kind, id, f, &w.ids, author)?;
                let owner = self.question(QuestionId(id))?.owner;
                w.touch(owner);
            }
            ImportKind::Entry => {
                self.patch_item(item.kind, id, f, &w.ids, author)?;
                let topic = self.entry(EntryId(id))?.topic;
                w.touch(Owner::Topic(topic));
            }
            ImportKind::Memory | ImportKind::Document => {
                let id = KbId(id);
                let before = self.kb_entry(id)?.rev;
                let update = KbUpdate {
                    expected_rev: Some(before),
                    title: text(Field::Title),
                    summary: text(Field::Summary),
                    edit: text(Field::Body).map_or(KbEdit::Keep, KbEdit::Body),
                };
                if let (Some((path, _)), Some(folder)) = (&c.file, w.folder) {
                    // The same file, read again: its blob is the new one.
                    let tx = self.write()?;
                    tx.execute(
                        "DELETE FROM kb_links WHERE entry_id = ?1 AND kind = 'file'
                           AND folder_id = ?2 AND target_text = ?3",
                        params![id.0, folder.0, path],
                    )?;
                    tx.commit()?;
                }
                let kbctx = kb_ctx(w, c, ctx);
                let rev = if c.supersedes.is_empty() {
                    self.kb_update_with(id, update, &kbctx, author)?
                } else {
                    self.kb_supersede(
                        KbSuccessor::Update(id, update),
                        &c.supersedes,
                        &kbctx,
                        author,
                    )?
                    .1
                };
                if rev > before {
                    self.kb_import_revision(id, rev)?;
                }
                self.settle(w, item, id, c, ctx, author)?;
            }
            _ => self.patch_item(item.kind, id, f, &w.ids, author)?,
        }
        Ok(())
    }

    /// Writes these fields of a record through the store's own commands.
    /// Shared with the undo, which writes the values from before.
    /// Knowledge is not written here: its revisions differ.
    pub(super) fn patch_item(
        &mut self,
        kind: ImportKind,
        id: i64,
        f: &[(Field, PlanValue)],
        ids: &[Option<i64>],
        author: Author,
    ) -> Result<()> {
        let text = |field| has(f, field).then(|| value(f, field).to_owned());
        let person = |field| -> Result<Option<Option<ContactId>>> {
            if has(f, field) {
                Ok(Some(contact(f, field, ids)?))
            } else {
                Ok(None)
            }
        };
        let due = has(f, Field::Due).then(|| day(f)).transpose()?;
        match kind {
            ImportKind::Contact => {
                return Err(Error::Invalid("an import changes no contact".into()));
            }
            ImportKind::Project => {
                let patch = ProjectPatch {
                    title: text(Field::Title),
                    description: text(Field::Description),
                };
                self.update_project(ProjectId(id), patch, author)?;
                if let Some(d) = due {
                    self.set_due(Owner::Project(ProjectId(id)), d, author)?;
                }
            }
            ImportKind::Epic => {
                let patch = EpicPatch {
                    title: text(Field::Title),
                    description: text(Field::Description),
                    state: text(Field::State),
                };
                self.update_epic(EpicId(id), patch, author)?;
                if let Some(d) = due {
                    self.set_due(Owner::Epic(EpicId(id)), d, author)?;
                }
                if let Some(p) = person(Field::Report)? {
                    self.set_report_to(Record::Epic(EpicId(id)), p, author)?;
                }
            }
            ImportKind::Topic => {
                let patch = TopicPatch {
                    title: text(Field::Title),
                    description: text(Field::Description),
                    state: text(Field::State),
                    status: text(Field::Status).and_then(|s| Status::parse(&s)),
                    epic: None,
                };
                self.update_topic(TopicId(id), patch, author)?;
                if let Some(d) = due {
                    self.set_due(Owner::Topic(TopicId(id)), d, author)?;
                }
                if let Some(p) = person(Field::Report)? {
                    self.set_report_to(Record::Topic(TopicId(id)), p, author)?;
                }
            }
            ImportKind::Question => {
                let q = QuestionId(id);
                let asked = person(Field::Asked)?;
                self.edit_question(q, text(Field::Text).as_deref(), asked, author)?;
                if let Some(d) = due {
                    self.set_expected(q, d, author)?;
                }
            }
            ImportKind::Note => {
                self.update_note(NoteId(id), value(f, Field::Text), author)?;
            }
            ImportKind::Entry => {
                let e = self.entry(EntryId(id))?;
                let of = text(Field::Type)
                    .and_then(|t| EntryKind::parse(&t))
                    .unwrap_or(e.kind);
                let body = text(Field::Text).unwrap_or(e.text);
                self.update_entry(EntryId(id), &body, of, author)?;
            }
            ImportKind::Memory | ImportKind::Document => {
                return Err(Error::Invalid("knowledge has its own write".into()));
            }
        }
        Ok(())
    }

    /// The revision an import wrote says so (data.md request 29).
    fn kb_import_revision(&mut self, id: KbId, rev: i64) -> Result<()> {
        let tx = self.write()?;
        tx.execute(
            "UPDATE kb_revisions SET change = ?3 WHERE entry_id = ?1 AND rev = ?2",
            params![id.0, rev, ChangeKind::Import],
        )?;
        tx.commit()?;
        Ok(())
    }

    /// Records what the outline settled for a memory: the pairs kept apart
    /// and the entries it superseded (an undo makes those live again).
    fn settle(
        &mut self,
        w: &Writer,
        item: &PlanItem,
        id: KbId,
        c: &CreatePlan,
        ctx: &ImportCtx,
        author: Author,
    ) -> Result<()> {
        for (other, kind) in &c.keep {
            let other = match other {
                KbSettled::Existing(k) => *k,
                KbSettled::Item(n) => match w.ids.get(*n).copied().flatten() {
                    Some(k) => KbId(k),
                    None => continue,
                },
            };
            self.kb_set_pair_state(id, other, *kind, KbPairState::Distinct, author)?;
            self.kb_log(
                KbLogEvent::KeptBoth,
                Some(id),
                Some(other),
                ctx.session.as_deref(),
                author,
            )?;
        }
        for old in &c.supersedes {
            self.kb_log(
                KbLogEvent::Superseded,
                Some(*old),
                Some(id),
                ctx.session.as_deref(),
                author,
            )?;
            let known = Known {
                old: Some(KbState::Live.as_str().into()),
                wrote: field_hash(&format!("superseded:{id}")),
                was: None,
            };
            let kind = match self.kb_entry(*old)?.kind {
                KbKind::Memory => ImportKind::Memory,
                KbKind::Document => ImportKind::Document,
            };
            let line = PlanItem {
                kind,
                key: None,
                base: None,
                ..item.clone()
            };
            let fields = BTreeMap::from([(Field::Live.as_str().to_owned(), known)]);
            self.save_item(w, &line, old.0, ImportAction::Superseded, fields)?;
        }
        Ok(())
    }

    /// Writes the item's row and its key. A record a batch touches twice
    /// keeps its first action and the values it had before the batch.
    fn save_item(
        &mut self,
        w: &Writer,
        item: &PlanItem,
        id: i64,
        action: ImportAction,
        mut fields: BTreeMap<String, Known>,
    ) -> Result<()> {
        let kind = item.kind.as_str();
        let project = w.project.0;
        let tx = self.write()?;
        let base = item.base.as_deref().filter(|_| item.key.is_some());
        if let (Some(base), Some((key, _))) = (base, &item.key) {
            // The derived key it held becomes the source's, in place.
            tx.execute(
                "UPDATE import_keys SET key = ?3, derived = 0 WHERE project_id = ?1 AND key = ?2",
                params![project, base, key],
            )?;
        }
        // The key's binding before this write.
        let (known, previous): (BTreeMap<String, String>, Option<i64>) = match &item.key {
            Some((key, _)) => tx
                .query_row(
                    "SELECT fields, import_id FROM import_keys WHERE project_id = ?1 AND key = ?2",
                    params![project, key],
                    |r| Ok((r.get::<_, String>(0)?, r.get(1)?)),
                )
                .optional()?
                .map_or((BTreeMap::new(), None), |(f, i)| {
                    (serde_json::from_str(&f).unwrap_or_default(), Some(i))
                }),
            None => Default::default(),
        };
        let fresh = previous.is_none() && item.key.is_some();
        for (name, k) in &mut fields {
            k.was = known.get(name).cloned();
        }
        if let Some((key, derived)) = &item.key {
            let mut hashes = known;
            hashes.extend(fields.iter().map(|(n, k)| (n.clone(), k.wrote.clone())));
            tx.execute(
                "INSERT INTO import_keys (project_id, key, derived, kind, record_id, import_id, fields, base)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                 ON CONFLICT (project_id, key)
                 DO UPDATE SET import_id = ?6, fields = ?7, base = coalesce(base, ?8)",
                params![
                    project,
                    key,
                    derived,
                    kind,
                    id,
                    w.import.0,
                    serde_json::to_string(&hashes).expect("json"),
                    base
                ],
            )?;
        }
        let earlier: Option<(String, String)> = tx
            .query_row(
                "SELECT action, fields FROM import_items
                 WHERE import_id = ?1 AND kind = ?2 AND record_id = ?3",
                params![w.import.0, kind, id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        if let Some((_, earlier_fields)) = &earlier {
            let earlier: BTreeMap<String, Known> =
                serde_json::from_str(earlier_fields).unwrap_or_default();
            for (name, k) in earlier {
                match fields.get_mut(&name) {
                    // Put back by an undo, and written anew by this part.
                    Some(_) if k.wrote.is_empty() => {}
                    Some(now) => {
                        now.old = k.old;
                        now.was = k.was;
                    }
                    None => {
                        fields.insert(name, k);
                    }
                }
            }
        }
        // An adopted record updated by a later part is an update.
        let action = match earlier.as_ref().map(|(a, _)| ImportAction::parse(a)) {
            Some(ImportAction::Created) => ImportAction::Created,
            Some(ImportAction::Updated) if action == ImportAction::Adopted => ImportAction::Updated,
            _ => action,
        };
        let (key, derived) = match &item.key {
            Some((k, d)) => (Some(k.as_str()), *d),
            None => (None, false),
        };
        tx.execute(
            "INSERT INTO import_items (import_id, kind, record_id, part, action, key, derived, bound,
                                       previous_import, fields, base)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
             ON CONFLICT (import_id, kind, record_id)
             DO UPDATE SET action = ?5, fields = ?10,
                           key = CASE WHEN key IS NULL OR ?11 IS NOT NULL THEN ?6 ELSE key END,
                           derived = CASE WHEN key IS NULL OR ?11 IS NOT NULL THEN ?7 ELSE derived END,
                           bound = max(bound, ?8), base = coalesce(base, ?11)",
            params![
                w.import.0,
                kind,
                id,
                w.part,
                action.as_str(),
                key,
                derived,
                fresh,
                previous.filter(|p| *p != w.import.0),
                serde_json::to_string(&fields).expect("json"),
                base
            ],
        )?;
        tx.commit()?;
        Ok(())
    }
}

impl Writer {
    fn touch(&mut self, owner: Owner) {
        if let Owner::Topic(t) = owner {
            self.touched.insert(t.0);
        }
    }
}

/// The person a field names, `None` when it names nobody; `ids` are the
/// records the plan's items became.
fn contact(
    fields: &[(Field, PlanValue)],
    field: Field,
    ids: &[Option<i64>],
) -> Result<Option<ContactId>> {
    match fields.iter().find(|(f, _)| *f == field).map(|(_, v)| v) {
        None => Ok(None),
        Some(PlanValue::Contact(n)) => match ids.get(*n).copied().flatten() {
            Some(id) => Ok(Some(ContactId(id))),
            None => Err(Error::Invalid("a contact line was not written".into())),
        },
        Some(PlanValue::Text(t)) if t.is_empty() => Ok(None),
        Some(PlanValue::Text(t)) => ContactId::parse(t)
            .map(Some)
            .ok_or_else(|| Error::Invalid("not a contact id".into())),
    }
}

fn has(fields: &[(Field, PlanValue)], field: Field) -> bool {
    fields.iter().any(|(f, _)| *f == field)
}

fn value(fields: &[(Field, PlanValue)], field: Field) -> &str {
    fields
        .iter()
        .find(|(f, _)| *f == field)
        .map_or("", |(_, v)| v.text())
}

fn day(fields: &[(Field, PlanValue)]) -> Result<Option<Date>> {
    match value(fields, Field::Due) {
        "" => Ok(None),
        t => Date::parse_iso(t)
            .map(Some)
            .ok_or_else(|| Error::Invalid(format!("not a date: {t}"))),
    }
}

fn kb_ctx(w: &Writer, c: &CreatePlan, ctx: &ImportCtx) -> KbWriteCtx {
    let links = match (&c.file, w.folder) {
        (Some((path, blob)), Some(folder)) => vec![KbSource::File {
            folder,
            path: path.clone(),
            blob: blob.clone(),
        }],
        _ => Vec::new(),
    };
    KbWriteCtx {
        session: ctx.session.clone(),
        branch: ctx.branch.clone(),
        links,
        ..KbWriteCtx::default()
    }
}

/// Inside a purge's transaction: what the import tables hold of the purged
/// rows goes too, and a purged project's imports with it. Of a key only its
/// hash stays, so a later run does not bring back what was deleted for good.
/// An undone import released its keys: its marks wait for its restore.
pub(crate) fn forget_purged(
    tx: &rusqlite::Connection,
    rows: &BTreeMap<&'static str, BTreeSet<i64>>,
) -> Result<()> {
    let list = |table: &str| -> Option<String> {
        let ids = rows.get(table).filter(|s| !s.is_empty())?;
        Some(ids.iter().map(i64::to_string).collect::<Vec<_>>().join(","))
    };
    for (table, kinds) in [
        ("projects", "'project'"),
        ("epics", "'epic'"),
        ("topics", "'topic'"),
        ("questions", "'question'"),
        ("notes", "'note'"),
        ("contacts", "'contact'"),
        ("kb_entries", "'memory','document'"),
        ("entries", "'entry'"),
    ] {
        let Some(ids) = list(table) else { continue };
        if table == "contacts" {
            keep_merged_keys(tx, &rows[table])?;
        }
        let keys: Vec<(i64, String, Option<String>)> = tx
            .prepare(&format!(
                "SELECT project_id, key, base FROM import_keys
                 WHERE kind IN ({kinds}) AND record_id IN ({ids})"
            ))?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<rusqlite::Result<_>>()?;
        for (project, key, base) in keys {
            mark_purged(tx, project, key, base, None, 0)?;
        }
        let undone: Vec<(i64, i64, String, Option<String>, i64)> = tx
            .prepare(&format!(
                "SELECT i.project_id, x.record_id, x.key, x.base, i.id FROM import_items x
                 JOIN imports i ON i.id = x.import_id
                 WHERE i.undone_at IS NOT NULL AND x.key IS NOT NULL
                   AND x.kind IN ({kinds}) AND x.record_id IN ({ids})"
            ))?
            .query_map([], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
            })?
            .collect::<rusqlite::Result<_>>()?;
        for (project, id, key, base, import) in undone {
            let stands = match table {
                "contacts" => Some(super::people::follow_merges(tx, id)?)
                    .filter(|to| !rows[table].contains(to)),
                _ => None,
            };
            mark_purged(tx, project, key, base, stands, import)?;
        }
        for t in ["import_items", "import_keys"] {
            tx.execute(
                &format!("DELETE FROM {t} WHERE kind IN ({kinds}) AND record_id IN ({ids})"),
                [],
            )?;
        }
    }
    if let Some(ids) = list("projects") {
        let of = format!("import_id IN (SELECT id FROM imports WHERE project_id IN ({ids}))");
        for sql in [
            format!("DELETE FROM import_keys WHERE project_id IN ({ids}) OR {of}"),
            format!("DELETE FROM import_purged WHERE project_id IN ({ids})"),
            format!("DELETE FROM import_items WHERE {of}"),
            format!("DELETE FROM import_parts WHERE {of}"),
            format!("DELETE FROM imports WHERE project_id IN ({ids})"),
        ] {
            tx.execute(&sql, [])?;
        }
    }
    Ok(())
}

/// Marks a key, with what it replaced: an outline may still lack it.
/// `waits_for`: the undone import whose restore makes it a mark, or 0.
fn mark_purged(
    tx: &rusqlite::Connection,
    project: i64,
    key: String,
    base: Option<String>,
    contact: Option<i64>,
    waits_for: i64,
) -> Result<()> {
    for k in [Some(key), base].into_iter().flatten() {
        tx.execute(
            "INSERT INTO import_purged (project_id, key_hash, waits_for, contact_id)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT (project_id, key_hash, waits_for) DO UPDATE SET contact_id = ?4",
            params![project, field_hash(&k), waits_for, contact],
        )?;
    }
    Ok(())
}

/// An import is back: what was deleted for good meanwhile was its own, so a
/// later run leaves it out.
pub(super) fn marks_back(tx: &rusqlite::Connection, id: ImportId) -> Result<()> {
    tx.execute(
        "INSERT INTO import_purged (project_id, key_hash, waits_for, contact_id)
         SELECT project_id, key_hash, 0, contact_id FROM import_purged WHERE waits_for = ?1
         ON CONFLICT (project_id, key_hash, waits_for) DO UPDATE SET contact_id = excluded.contact_id",
        [id.0],
    )?;
    tx.execute("DELETE FROM import_purged WHERE waits_for = ?1", [id.0])?;
    Ok(())
}

/// The marks that waited for an import nothing can bring back any more go.
pub(super) fn drop_waiting_marks(tx: &rusqlite::Connection) -> Result<()> {
    tx.execute(
        &format!(
            "DELETE FROM import_purged WHERE waits_for <> 0 AND NOT EXISTS (
                 SELECT 1 FROM imports i WHERE i.id = waits_for AND i.undone_at IS NOT NULL
                   AND {})",
            any_in_batch("i.uuid")
        ),
        [],
    )?;
    Ok(())
}

/// The key of a purged contact that was merged goes on to the one it was
/// merged into, when that one stays: the person is not gone. A contact holds
/// one key a project, so where that one has its own, the hash of this one
/// names it.
fn keep_merged_keys(tx: &rusqlite::Connection, purged: &BTreeSet<i64>) -> Result<()> {
    for &c in purged {
        let to = super::people::follow_merges(tx, c)?;
        let to = Some(to).filter(|to| *to != c && !purged.contains(to));
        tx.execute(
            "UPDATE import_purged SET contact_id = ?2 WHERE contact_id = ?1",
            params![c, to],
        )?;
        let Some(to) = to else { continue };
        tx.execute(
            "UPDATE OR IGNORE import_keys SET record_id = ?2 WHERE kind = 'contact' AND record_id = ?1",
            [c, to],
        )?;
        let left: Vec<(i64, String, Option<String>)> = tx
            .prepare(
                "DELETE FROM import_keys WHERE kind = 'contact' AND record_id = ?1
                 RETURNING project_id, key, base",
            )?
            .query_map([c], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<rusqlite::Result<_>>()?;
        for (project, key, base) in left {
            mark_purged(tx, project, key, base, Some(to), 0)?;
        }
    }
    Ok(())
}
