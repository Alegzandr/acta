//! The schema as a ladder of migrations on `PRAGMA user_version` (ADR 0003).
//!
//! Additive only between releases: new tables, new nullable or defaulted
//! columns, new indexes. No rename, no drop, no change of meaning. Code never
//! uses `SELECT *` or positional inserts, so a newer schema stays readable.
//!
//! Every table: `id INTEGER PRIMARY KEY` (local; feeds short ids and FTS
//! rowids), `uuid` (UUIDv7, the identity across export and import),
//! `created_at`, `updated_at`, `updated_by`, `deleted_at`, `deleted_by`,
//! `deleted_batch` (the delete that trashed it; local, not exported)
//! (integer Unix ms; null `deleted_at` means live). Knowledge entries and
//! folders belong to exactly one owner: a project, or an epic, or a topic;
//! `project_id` is always set so roll-up queries need no join.

/// Step `i` takes `user_version` from `i` to `i + 1`.
pub const MIGRATIONS: &[&str] = &[
    V1, V2, V3, V4, V5, V6, V7, V8, V9, V10, V11, V12, V13, V14, IMPORTS,
];

/// The version this build writes.
pub const SCHEMA_VERSION: i64 = MIGRATIONS.len() as i64;

/// The first version with attachments: from it on the database runs with
/// `auto_vacuum = INCREMENTAL`, set by one `VACUUM` after the step (it
/// cannot run inside the step's transaction; see `db::migrate`).
pub const INCREMENTAL_VACUUM_FROM: i64 = 6;

const V1: &str = r#"
CREATE TABLE meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
) STRICT;

CREATE TABLE projects (
    id INTEGER PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    updated_by TEXT NOT NULL,
    deleted_at INTEGER,
    deleted_by TEXT,
    deleted_batch TEXT
) STRICT;

CREATE TABLE epics (
    id INTEGER PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    project_id INTEGER NOT NULL REFERENCES projects(id),
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    state TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL,
    include_inherited_folders INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    updated_by TEXT NOT NULL,
    deleted_at INTEGER,
    deleted_by TEXT,
    deleted_batch TEXT
) STRICT;
CREATE INDEX epics_project ON epics(project_id, position);

CREATE TABLE topics (
    id INTEGER PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    project_id INTEGER NOT NULL REFERENCES projects(id),
    epic_id INTEGER REFERENCES epics(id),
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT '',
    state_updated_at INTEGER,
    state_updated_by TEXT,
    position INTEGER NOT NULL,
    include_inherited_folders INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    updated_by TEXT NOT NULL,
    deleted_at INTEGER,
    deleted_by TEXT,
    deleted_batch TEXT
) STRICT;
CREATE INDEX topics_project ON topics(project_id, epic_id, position);

CREATE TABLE entries (
    id INTEGER PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    topic_id INTEGER NOT NULL REFERENCES topics(id),
    seq INTEGER,
    kind TEXT NOT NULL,
    author TEXT NOT NULL,
    text TEXT NOT NULL,
    event TEXT,
    old_value TEXT,
    new_value TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    updated_by TEXT NOT NULL,
    deleted_at INTEGER,
    deleted_by TEXT,
    deleted_batch TEXT
) STRICT;
CREATE INDEX entries_topic ON entries(topic_id, created_at);
-- One number per entry in a topic, even after a merge import.
CREATE UNIQUE INDEX entries_topic_seq ON entries(topic_id, seq) WHERE seq IS NOT NULL;

CREATE TABLE notes (
    id INTEGER PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    project_id INTEGER NOT NULL REFERENCES projects(id),
    text TEXT NOT NULL,
    author TEXT NOT NULL,
    filed_topic_id INTEGER REFERENCES topics(id),
    filed_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    updated_by TEXT NOT NULL,
    deleted_at INTEGER,
    deleted_by TEXT,
    deleted_batch TEXT
) STRICT;
CREATE INDEX notes_project ON notes(project_id, created_at);

CREATE TABLE kb_entries (
    id INTEGER PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    project_id INTEGER NOT NULL REFERENCES projects(id),
    epic_id INTEGER REFERENCES epics(id),
    topic_id INTEGER REFERENCES topics(id),
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    summary TEXT NOT NULL,
    body TEXT NOT NULL,
    rev INTEGER NOT NULL,
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    updated_by TEXT NOT NULL,
    deleted_at INTEGER,
    deleted_by TEXT,
    deleted_batch TEXT,
    CHECK (epic_id IS NULL OR topic_id IS NULL)
) STRICT;
CREATE INDEX kb_project ON kb_entries(project_id);
CREATE INDEX kb_epic ON kb_entries(epic_id);
CREATE INDEX kb_topic ON kb_entries(topic_id);

CREATE TABLE kb_revisions (
    id INTEGER PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    entry_id INTEGER NOT NULL REFERENCES kb_entries(id),
    rev INTEGER NOT NULL,
    title TEXT NOT NULL,
    summary TEXT NOT NULL,
    body TEXT NOT NULL,
    author TEXT NOT NULL,
    change TEXT NOT NULL,
    section TEXT,
    created_at INTEGER NOT NULL,
    UNIQUE (entry_id, rev)
) STRICT;

CREATE TABLE folders (
    id INTEGER PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    project_id INTEGER NOT NULL REFERENCES projects(id),
    epic_id INTEGER REFERENCES epics(id),
    topic_id INTEGER REFERENCES topics(id),
    path TEXT NOT NULL,
    position INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    updated_by TEXT NOT NULL,
    deleted_at INTEGER,
    deleted_by TEXT,
    deleted_batch TEXT,
    CHECK (epic_id IS NULL OR topic_id IS NULL)
) STRICT;
CREATE INDEX folders_owner ON folders(project_id, epic_id, topic_id, position);

-- Full-text search: external-content FTS5 tables kept in sync by triggers.
-- Soft-deleted rows stay indexed; queries join the base table on deleted_at.
CREATE VIRTUAL TABLE topics_fts USING fts5(
    title, description, state,
    content='topics', content_rowid='id',
    tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER topics_fts_ai AFTER INSERT ON topics BEGIN
    INSERT INTO topics_fts(rowid, title, description, state)
    VALUES (new.id, new.title, new.description, new.state);
END;
CREATE TRIGGER topics_fts_ad AFTER DELETE ON topics BEGIN
    INSERT INTO topics_fts(topics_fts, rowid, title, description, state)
    VALUES ('delete', old.id, old.title, old.description, old.state);
END;
CREATE TRIGGER topics_fts_au AFTER UPDATE OF title, description, state ON topics BEGIN
    INSERT INTO topics_fts(topics_fts, rowid, title, description, state)
    VALUES ('delete', old.id, old.title, old.description, old.state);
    INSERT INTO topics_fts(rowid, title, description, state)
    VALUES (new.id, new.title, new.description, new.state);
END;

CREATE VIRTUAL TABLE entries_fts USING fts5(
    text, content='entries', content_rowid='id',
    tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER entries_fts_ai AFTER INSERT ON entries BEGIN
    INSERT INTO entries_fts(rowid, text) VALUES (new.id, new.text);
END;
CREATE TRIGGER entries_fts_ad AFTER DELETE ON entries BEGIN
    INSERT INTO entries_fts(entries_fts, rowid, text) VALUES ('delete', old.id, old.text);
END;
CREATE TRIGGER entries_fts_au AFTER UPDATE OF text ON entries BEGIN
    INSERT INTO entries_fts(entries_fts, rowid, text) VALUES ('delete', old.id, old.text);
    INSERT INTO entries_fts(rowid, text) VALUES (new.id, new.text);
END;

CREATE VIRTUAL TABLE notes_fts USING fts5(
    text, content='notes', content_rowid='id',
    tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER notes_fts_ai AFTER INSERT ON notes BEGIN
    INSERT INTO notes_fts(rowid, text) VALUES (new.id, new.text);
END;
CREATE TRIGGER notes_fts_ad AFTER DELETE ON notes BEGIN
    INSERT INTO notes_fts(notes_fts, rowid, text) VALUES ('delete', old.id, old.text);
END;
CREATE TRIGGER notes_fts_au AFTER UPDATE OF text ON notes BEGIN
    INSERT INTO notes_fts(notes_fts, rowid, text) VALUES ('delete', old.id, old.text);
    INSERT INTO notes_fts(rowid, text) VALUES (new.id, new.text);
END;

CREATE VIRTUAL TABLE kb_fts USING fts5(
    title, summary, body,
    content='kb_entries', content_rowid='id',
    tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER kb_fts_ai AFTER INSERT ON kb_entries BEGIN
    INSERT INTO kb_fts(rowid, title, summary, body)
    VALUES (new.id, new.title, new.summary, new.body);
END;
CREATE TRIGGER kb_fts_ad AFTER DELETE ON kb_entries BEGIN
    INSERT INTO kb_fts(kb_fts, rowid, title, summary, body)
    VALUES ('delete', old.id, old.title, old.summary, old.body);
END;
CREATE TRIGGER kb_fts_au AFTER UPDATE OF title, summary, body ON kb_entries BEGIN
    INSERT INTO kb_fts(kb_fts, rowid, title, summary, body)
    VALUES ('delete', old.id, old.title, old.summary, old.body);
    INSERT INTO kb_fts(rowid, title, summary, body)
    VALUES (new.id, new.title, new.summary, new.body);
END;
"#;

/// M6: a note can become an epic, and the inbox shows who filed each note.
/// A note with `filed_at` set and no target was dismissed.
const V2: &str = r#"
ALTER TABLE notes ADD COLUMN filed_epic_id INTEGER REFERENCES epics(id);
ALTER TABLE notes ADD COLUMN filed_by TEXT;
CREATE INDEX notes_filed_topic ON notes(filed_topic_id) WHERE filed_topic_id IS NOT NULL;
"#;

/// M7: read markers (docs/design/data.md, request 1). When this
/// installation last showed a topic (`kind = 'topic'`) or a knowledge entry
/// (`kind = 'kb'`). Local: never exported or imported, never part of a
/// record's stamp. Records that exist when the step runs count as seen, so
/// an update does not light every row.
const V3: &str = r#"
CREATE TABLE read_markers (
    kind TEXT NOT NULL CHECK (kind IN ('topic', 'kb')),
    record_id INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    PRIMARY KEY (kind, record_id)
) WITHOUT ROWID;
INSERT INTO read_markers (kind, record_id, last_seen_at)
    SELECT 'topic', id, updated_at FROM topics;
INSERT INTO read_markers (kind, record_id, last_seen_at)
    SELECT 'kb', id, updated_at FROM kb_entries;
"#;

/// Folder sets and commit modes (ADR 0011), due dates (data.md request 16)
/// and the Overview's index (request 17), in one additive step.
///
/// - Folders get a name (`''` = the last segment of the path), an icon
///   (`''` = automatic), a commit mode and its two options
///   (`commit_as_user` NULL = the Settings default).
/// - Projects, epics and topics get an optional pointer to their active
///   folder. No pointer is set: the default rule (the first own folder, else
///   the parent's active folder) gives every page its old primary folder.
///   `include_inherited_folders` stays, no longer read or written.
/// - Projects, epics and topics get an optional due day, `YYYY-MM-DD` in
///   2000 to 2099. No backfill.
/// - `entries_recent` holds only the Overview's "last 7 days" rows;
///   `entries_live` gives a topic's last activity from the index alone.
const V4: &str = r#"
ALTER TABLE folders ADD COLUMN name TEXT NOT NULL DEFAULT '';
ALTER TABLE folders ADD COLUMN icon TEXT NOT NULL DEFAULT '';
ALTER TABLE folders ADD COLUMN commit_mode TEXT NOT NULL DEFAULT 'manual'
    CHECK (commit_mode IN ('manual', 'commit', 'push'));
ALTER TABLE folders ADD COLUMN commit_as_user INTEGER;
ALTER TABLE folders ADD COLUMN commit_on_default INTEGER NOT NULL DEFAULT 0;
ALTER TABLE projects ADD COLUMN active_folder_id INTEGER REFERENCES folders(id);
ALTER TABLE epics ADD COLUMN active_folder_id INTEGER REFERENCES folders(id);
ALTER TABLE topics ADD COLUMN active_folder_id INTEGER REFERENCES folders(id);

ALTER TABLE projects ADD COLUMN due_on TEXT
    CHECK (due_on IS NULL OR due_on GLOB '20[0-9][0-9]-[01][0-9]-[0-3][0-9]');
ALTER TABLE epics ADD COLUMN due_on TEXT
    CHECK (due_on IS NULL OR due_on GLOB '20[0-9][0-9]-[01][0-9]-[0-3][0-9]');
ALTER TABLE topics ADD COLUMN due_on TEXT
    CHECK (due_on IS NULL OR due_on GLOB '20[0-9][0-9]-[01][0-9]-[0-3][0-9]');
CREATE INDEX topics_due ON topics(project_id, due_on) WHERE due_on IS NOT NULL;
CREATE INDEX epics_due ON epics(project_id, due_on) WHERE due_on IS NOT NULL;

CREATE INDEX entries_recent ON entries(created_at)
    WHERE deleted_at IS NULL AND (kind = 'decision' OR (kind = 'system' AND event = 'status'));
-- The newest live entry of a topic from the index alone (the Overview's
-- "no activity" line): entries_topic needs a row read per entry for
-- deleted_at, which missed the 5 ms budget on 10,000 topics.
CREATE INDEX entries_live ON entries(topic_id, created_at) WHERE deleted_at IS NULL;
"#;

/// Questions (data.md request 18), contacts with Report to (requests 19
/// and 22) and the profile (request 23), in one additive step.
///
/// - `contacts`: a person work is asked of or reported to, at one level:
///   all projects (`project_id` and `epic_id` null), a project, or an epic
///   of that project. `name_key` is `person::person_key(name)`, written by
///   the store, never read from a file. `merged_into` names the contact a
///   merged one went into (the trash row).
/// - `contact_distinct`: pairs the human kept apart ("Keep both").
/// - `profile`: the human's own name and job title; one row.
/// - `questions`: exactly one owner, as knowledge entries and folders
///   have it (`project_id` always set; `epic_id` or `topic_id` for an
///   epic or a topic), the text, the contact asked, the day the answer is
///   expected, the state, the answer, who resolved it and when, the
///   decision entry logged with the answer, the stored order.
/// - Notes, topics and epics name the contact to report to; topics and
///   epics also when it was reported and by whom. Projects have none.
/// - `record_markers`: when this installation last showed a question or
///   a contact (request 1); local, never exported. Neither exists before
///   this step, so nothing is seeded.
const V5: &str = r#"
CREATE TABLE contacts (
    id INTEGER PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    project_id INTEGER REFERENCES projects(id),
    epic_id INTEGER REFERENCES epics(id),
    name TEXT NOT NULL,
    name_key TEXT NOT NULL,
    job_title TEXT,
    company TEXT,
    address_note TEXT,
    merged_into INTEGER REFERENCES contacts(id),
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    updated_by TEXT NOT NULL,
    deleted_at INTEGER,
    deleted_by TEXT,
    deleted_batch TEXT,
    CHECK (epic_id IS NULL OR project_id IS NOT NULL)
) STRICT;
CREATE INDEX contacts_key ON contacts(name_key) WHERE deleted_at IS NULL;
CREATE INDEX contacts_level ON contacts(project_id, epic_id) WHERE deleted_at IS NULL;

CREATE TABLE contact_distinct (
    a INTEGER NOT NULL REFERENCES contacts(id),
    b INTEGER NOT NULL REFERENCES contacts(id),
    PRIMARY KEY (a, b),
    CHECK (a < b)
) WITHOUT ROWID;

CREATE TABLE profile (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    name TEXT,
    job_title TEXT,
    updated_at INTEGER NOT NULL
) STRICT;

CREATE TABLE questions (
    id INTEGER PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    project_id INTEGER NOT NULL REFERENCES projects(id),
    epic_id INTEGER REFERENCES epics(id),
    topic_id INTEGER REFERENCES topics(id),
    text TEXT NOT NULL,
    asked_contact_id INTEGER REFERENCES contacts(id),
    expected_on TEXT
        CHECK (expected_on IS NULL OR expected_on GLOB '20[0-9][0-9]-[01][0-9]-[0-3][0-9]'),
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'answered', 'dropped')),
    answer TEXT,
    resolved_at INTEGER,
    resolved_by TEXT,
    decision_entry_id INTEGER REFERENCES entries(id) ON DELETE SET NULL,
    position INTEGER NOT NULL,
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    updated_by TEXT NOT NULL,
    deleted_at INTEGER,
    deleted_by TEXT,
    deleted_batch TEXT,
    CHECK (epic_id IS NULL OR topic_id IS NULL)
) STRICT;
CREATE INDEX questions_owner ON questions(project_id, epic_id, topic_id, status, position);
CREATE INDEX questions_due ON questions(project_id, status, expected_on);
CREATE INDEX questions_contact ON questions(project_id, asked_contact_id)
    WHERE asked_contact_id IS NOT NULL;

CREATE TABLE record_markers (
    kind TEXT NOT NULL CHECK (kind IN ('question', 'contact')),
    record_id INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    PRIMARY KEY (kind, record_id)
) WITHOUT ROWID;

ALTER TABLE notes ADD COLUMN report_contact_id INTEGER REFERENCES contacts(id);
ALTER TABLE topics ADD COLUMN report_contact_id INTEGER REFERENCES contacts(id);
ALTER TABLE topics ADD COLUMN reported_at INTEGER;
ALTER TABLE topics ADD COLUMN reported_by TEXT;
ALTER TABLE epics ADD COLUMN report_contact_id INTEGER REFERENCES contacts(id);
ALTER TABLE epics ADD COLUMN reported_at INTEGER;
ALTER TABLE epics ADD COLUMN reported_by TEXT;
CREATE INDEX notes_report ON notes(project_id, report_contact_id) WHERE report_contact_id IS NOT NULL;
CREATE INDEX topics_report ON topics(project_id, report_contact_id) WHERE report_contact_id IS NOT NULL;
CREATE INDEX epics_report ON epics(project_id, report_contact_id) WHERE report_contact_id IS NOT NULL;
"#;

/// Attachments (ADR 0012, data.md request 20).
///
/// - `attachment_blobs`: one row per distinct content, keyed by the
///   SHA-256 of the plaintext (hex; only ever inside the encrypted
///   database). A blob being written carries `pending:<uuid>` and
///   `complete = 0` until its last chunk is in; a crash leaves such a row,
///   which the purge removes. Images keep their pixel size and a 256 px
///   PNG thumbnail.
/// - `attachment_chunks`: the content, 1 MiB per row, so writes, reads and
///   exports stream with bounded memory and no transaction spans a file.
/// - `attachments`: one owner (a note, an entry, or a topic's or an
///   epic's description), the blob, the name as given, the order, the note
///   a filing moved it from, and the usual stamp and trash columns.
/// - `notes.filed_entry_id`: the entry a note was filed as, so its files
///   follow it there again when an undone filing is redone.
const V6: &str = r#"
CREATE TABLE attachment_blobs (
    id INTEGER PRIMARY KEY,
    hash TEXT NOT NULL UNIQUE,
    size INTEGER NOT NULL,
    media_type TEXT NOT NULL,
    width INTEGER,
    height INTEGER,
    thumbnail BLOB,
    complete INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE attachment_chunks (
    id INTEGER PRIMARY KEY,
    blob_id INTEGER NOT NULL REFERENCES attachment_blobs(id),
    seq INTEGER NOT NULL,
    data BLOB NOT NULL,
    UNIQUE (blob_id, seq)
) STRICT;

CREATE TABLE attachments (
    id INTEGER PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    project_id INTEGER NOT NULL REFERENCES projects(id),
    note_id INTEGER REFERENCES notes(id),
    entry_id INTEGER REFERENCES entries(id),
    topic_id INTEGER REFERENCES topics(id),
    epic_id INTEGER REFERENCES epics(id),
    blob_id INTEGER NOT NULL REFERENCES attachment_blobs(id),
    name TEXT NOT NULL,
    position INTEGER NOT NULL,
    moved_from_note_id INTEGER REFERENCES notes(id),
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    updated_by TEXT NOT NULL,
    deleted_at INTEGER,
    deleted_by TEXT,
    deleted_batch TEXT,
    CHECK ((note_id IS NOT NULL) + (entry_id IS NOT NULL) + (topic_id IS NOT NULL)
           + (epic_id IS NOT NULL) = 1)
) STRICT;
CREATE INDEX attachments_note ON attachments(note_id, position) WHERE note_id IS NOT NULL;
CREATE INDEX attachments_entry ON attachments(entry_id, position) WHERE entry_id IS NOT NULL;
CREATE INDEX attachments_topic ON attachments(topic_id, position) WHERE topic_id IS NOT NULL;
CREATE INDEX attachments_epic ON attachments(epic_id, position) WHERE epic_id IS NOT NULL;
CREATE INDEX attachments_project ON attachments(project_id);
CREATE INDEX attachments_blob ON attachments(blob_id);
CREATE INDEX attachments_moved ON attachments(moved_from_note_id)
    WHERE moved_from_note_id IS NOT NULL;

ALTER TABLE notes ADD COLUMN filed_entry_id INTEGER REFERENCES entries(id);
"#;

/// Memory quality (ADR 0015, 9; data.md request 24).
///
/// - `kb_entries`: the verified date (backfilled from the last update, the
///   best value there is), the state (`live`, `superseded`, `retired`) and
///   the successor, the context narrowing (a branch of a folder) and the
///   provenance of an agent write (the Claude Code session id, local and
///   never exported, and the focus topic). `kb_verified` serves the
///   Overview's count of memories to check.
/// - `kb_revisions`: the session and branch of each write.
/// - `kb_links`: the sources an entry names: a record (`target_uuid`), a
///   commit or a file (`target_text`, with the folder and the git blob id
///   at the last verification).
/// - `kb_pairs`: duplicate and conflict pairs found by the checker, open,
///   kept apart (`distinct`) or settled (`resolved`); `a < b`.
/// - `kb_quality_log`: warnings and their outcomes for `acta kb quality`.
///   Local: never exported, pruned after 180 days.
/// - `meta.min_compatible_version` is raised to 7: a schema 6 build (and
///   0.5.0, schema 5) opens this database read-only, since its writes would
///   skip the verified date, the state and the pairs (ADR 0015, Migration).
const V7: &str = r#"
INSERT INTO meta (key, value) VALUES ('min_compatible_version', '7')
    ON CONFLICT (key) DO UPDATE SET value = CAST(max(CAST(value AS INTEGER), 7) AS TEXT);
ALTER TABLE kb_entries ADD COLUMN verified_at INTEGER;
ALTER TABLE kb_entries ADD COLUMN verified_by TEXT;
ALTER TABLE kb_entries ADD COLUMN state TEXT NOT NULL DEFAULT 'live'
    CHECK (state IN ('live', 'superseded', 'retired'));
ALTER TABLE kb_entries ADD COLUMN superseded_by INTEGER REFERENCES kb_entries(id);
ALTER TABLE kb_entries ADD COLUMN context_branch TEXT;
ALTER TABLE kb_entries ADD COLUMN context_folder_id INTEGER REFERENCES folders(id);
ALTER TABLE kb_entries ADD COLUMN created_session TEXT;
ALTER TABLE kb_entries ADD COLUMN created_topic_id INTEGER REFERENCES topics(id);
UPDATE kb_entries SET verified_at = updated_at, verified_by = updated_by;
CREATE INDEX kb_verified ON kb_entries(project_id, kind, verified_at)
    WHERE deleted_at IS NULL AND state = 'live';
CREATE INDEX kb_superseded ON kb_entries(superseded_by) WHERE superseded_by IS NOT NULL;

ALTER TABLE kb_revisions ADD COLUMN session TEXT;
ALTER TABLE kb_revisions ADD COLUMN branch TEXT;

CREATE TABLE kb_links (
    id INTEGER PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    entry_id INTEGER NOT NULL REFERENCES kb_entries(id),
    kind TEXT NOT NULL
        CHECK (kind IN ('topic', 'entry', 'question', 'note', 'kb', 'commit', 'file')),
    target_uuid TEXT,
    target_text TEXT,
    folder_id INTEGER REFERENCES folders(id),
    blob TEXT,
    created_at INTEGER NOT NULL,
    created_by TEXT NOT NULL,
    CHECK ((target_uuid IS NULL) <> (target_text IS NULL))
) STRICT;
CREATE INDEX kb_links_entry ON kb_links(entry_id);

CREATE TABLE kb_pairs (
    a INTEGER NOT NULL REFERENCES kb_entries(id),
    b INTEGER NOT NULL REFERENCES kb_entries(id),
    kind TEXT NOT NULL CHECK (kind IN ('duplicate', 'conflict')),
    state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'distinct', 'resolved')),
    score REAL NOT NULL,
    created_at INTEGER NOT NULL,
    created_by TEXT NOT NULL,
    resolved_at INTEGER,
    resolved_by TEXT,
    PRIMARY KEY (a, b, kind),
    CHECK (a < b)
) STRICT, WITHOUT ROWID;
CREATE INDEX kb_pairs_b ON kb_pairs(b);

CREATE TABLE kb_quality_log (
    id INTEGER PRIMARY KEY,
    at INTEGER NOT NULL,
    event TEXT NOT NULL,
    entry_id INTEGER,
    other_id INTEGER,
    session TEXT,
    author TEXT NOT NULL
) STRICT;
CREATE INDEX kb_quality_log_at ON kb_quality_log(at);
"#;

/// Search everywhere covers content (the user's report of 2026-11-22:
/// "searches don't search in descriptions and contents"). Topics, entries,
/// notes and knowledge were indexed since V1; this adds, the same way
/// (external-content FTS5 kept in sync by triggers, accents folded by
/// `unicode61 remove_diacritics 2`):
/// - `projects_fts` (title, description), `epics_fts` (title, description,
///   state), `questions_fts` (text, answer), `contacts_fts` (name, job
///   title, company);
/// - `attachments_fts` (name, body): an attachment's name, and the text of
///   a text-like file of at most 256 KiB (its first chunk read as UTF-8);
///   a plain FTS5 table, since the body is derived, not a column.
///
/// Each index is filled from the rows already there.
const V8: &str = r#"
CREATE VIRTUAL TABLE projects_fts USING fts5(
    title, description,
    content='projects', content_rowid='id',
    tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER projects_fts_ai AFTER INSERT ON projects BEGIN
    INSERT INTO projects_fts(rowid, title, description) VALUES (new.id, new.title, new.description);
END;
CREATE TRIGGER projects_fts_ad AFTER DELETE ON projects BEGIN
    INSERT INTO projects_fts(projects_fts, rowid, title, description)
    VALUES ('delete', old.id, old.title, old.description);
END;
CREATE TRIGGER projects_fts_au AFTER UPDATE OF title, description ON projects BEGIN
    INSERT INTO projects_fts(projects_fts, rowid, title, description)
    VALUES ('delete', old.id, old.title, old.description);
    INSERT INTO projects_fts(rowid, title, description) VALUES (new.id, new.title, new.description);
END;
INSERT INTO projects_fts(projects_fts) VALUES ('rebuild');

CREATE VIRTUAL TABLE epics_fts USING fts5(
    title, description, state,
    content='epics', content_rowid='id',
    tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER epics_fts_ai AFTER INSERT ON epics BEGIN
    INSERT INTO epics_fts(rowid, title, description, state)
    VALUES (new.id, new.title, new.description, new.state);
END;
CREATE TRIGGER epics_fts_ad AFTER DELETE ON epics BEGIN
    INSERT INTO epics_fts(epics_fts, rowid, title, description, state)
    VALUES ('delete', old.id, old.title, old.description, old.state);
END;
CREATE TRIGGER epics_fts_au AFTER UPDATE OF title, description, state ON epics BEGIN
    INSERT INTO epics_fts(epics_fts, rowid, title, description, state)
    VALUES ('delete', old.id, old.title, old.description, old.state);
    INSERT INTO epics_fts(rowid, title, description, state)
    VALUES (new.id, new.title, new.description, new.state);
END;
INSERT INTO epics_fts(epics_fts) VALUES ('rebuild');

CREATE VIRTUAL TABLE questions_fts USING fts5(
    text, answer,
    content='questions', content_rowid='id',
    tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER questions_fts_ai AFTER INSERT ON questions BEGIN
    INSERT INTO questions_fts(rowid, text, answer) VALUES (new.id, new.text, new.answer);
END;
CREATE TRIGGER questions_fts_ad AFTER DELETE ON questions BEGIN
    INSERT INTO questions_fts(questions_fts, rowid, text, answer)
    VALUES ('delete', old.id, old.text, old.answer);
END;
CREATE TRIGGER questions_fts_au AFTER UPDATE OF text, answer ON questions BEGIN
    INSERT INTO questions_fts(questions_fts, rowid, text, answer)
    VALUES ('delete', old.id, old.text, old.answer);
    INSERT INTO questions_fts(rowid, text, answer) VALUES (new.id, new.text, new.answer);
END;
INSERT INTO questions_fts(questions_fts) VALUES ('rebuild');

CREATE VIRTUAL TABLE contacts_fts USING fts5(
    name, job_title, company,
    content='contacts', content_rowid='id',
    tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER contacts_fts_ai AFTER INSERT ON contacts BEGIN
    INSERT INTO contacts_fts(rowid, name, job_title, company)
    VALUES (new.id, new.name, new.job_title, new.company);
END;
CREATE TRIGGER contacts_fts_ad AFTER DELETE ON contacts BEGIN
    INSERT INTO contacts_fts(contacts_fts, rowid, name, job_title, company)
    VALUES ('delete', old.id, old.name, old.job_title, old.company);
END;
CREATE TRIGGER contacts_fts_au AFTER UPDATE OF name, job_title, company ON contacts BEGIN
    INSERT INTO contacts_fts(contacts_fts, rowid, name, job_title, company)
    VALUES ('delete', old.id, old.name, old.job_title, old.company);
    INSERT INTO contacts_fts(rowid, name, job_title, company)
    VALUES (new.id, new.name, new.job_title, new.company);
END;
INSERT INTO contacts_fts(contacts_fts) VALUES ('rebuild');

CREATE VIRTUAL TABLE attachments_fts USING fts5(
    name, body,
    tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER attachments_fts_ai AFTER INSERT ON attachments BEGIN
    INSERT INTO attachments_fts(rowid, name, body)
    SELECT new.id, new.name, coalesce((
        SELECT CAST(c.data AS TEXT) FROM attachment_blobs b
        JOIN attachment_chunks c ON c.blob_id = b.id AND c.seq = 0
        WHERE b.id = new.blob_id AND b.complete = 1 AND b.size <= 262144
          AND (b.media_type LIKE 'text/%' OR b.media_type IN
               ('application/json', 'application/xml', 'application/toml', 'application/x-yaml'))
    ), '');
END;
CREATE TRIGGER attachments_fts_ad AFTER DELETE ON attachments BEGIN
    DELETE FROM attachments_fts WHERE rowid = old.id;
END;
CREATE TRIGGER attachments_fts_au AFTER UPDATE OF name ON attachments BEGIN
    UPDATE attachments_fts SET name = new.name WHERE rowid = new.id;
END;
INSERT INTO attachments_fts(rowid, name, body)
    SELECT a.id, a.name, coalesce((
        SELECT CAST(c.data AS TEXT) FROM attachment_blobs b
        JOIN attachment_chunks c ON c.blob_id = b.id AND c.seq = 0
        WHERE b.id = a.blob_id AND b.complete = 1 AND b.size <= 262144
          AND (b.media_type LIKE 'text/%' OR b.media_type IN
               ('application/json', 'application/xml', 'application/toml', 'application/x-yaml'))
    ), '')
    FROM attachments a;
"#;

/// Meeting transcripts (ADR 0016).
///
/// - `transcripts`: on a topic or an epic (`project_id` always set), the
///   title, the meeting day, the source (the imported file's name, `''`
///   when pasted), the normalised text with its line and character counts
///   (so lists never read the text), who added it,
///   when and by whom it was marked processed, and what came out of it
///   (`outputs`: a JSON array of `{"kind", "uuid"}`, kinds as in
///   `kb_links`; records are named by UUID so the list survives export
///   and import).
/// - `transcript_people`: the contacts who took part, in order.
/// - `transcripts_fts` (title, text), kept in sync by triggers.
/// - `kb_links` is rebuilt with `transcript` among its kinds (a CHECK
///   cannot be altered in place); same columns, rows and index.
/// - `meta.min_compatible_version` is raised to 9: a schema 8 build would
///   trash a topic without its transcripts, fail a purge on them and fail
///   to read a memory citing one, so it opens this database read-only.
const V9: &str = r#"
INSERT INTO meta (key, value) VALUES ('min_compatible_version', '9')
    ON CONFLICT (key) DO UPDATE SET value = CAST(max(CAST(value AS INTEGER), 9) AS TEXT);
CREATE TABLE transcripts (
    id INTEGER PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    project_id INTEGER NOT NULL REFERENCES projects(id),
    epic_id INTEGER REFERENCES epics(id),
    topic_id INTEGER REFERENCES topics(id),
    title TEXT NOT NULL,
    met_on TEXT
        CHECK (met_on IS NULL OR met_on GLOB '20[0-9][0-9]-[01][0-9]-[0-3][0-9]'),
    source TEXT NOT NULL DEFAULT '',
    text TEXT NOT NULL,
    lines INTEGER NOT NULL,
    chars INTEGER NOT NULL,
    processed_at INTEGER,
    processed_by TEXT,
    outputs TEXT NOT NULL DEFAULT '[]',
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    updated_by TEXT NOT NULL,
    deleted_at INTEGER,
    deleted_by TEXT,
    deleted_batch TEXT,
    CHECK ((epic_id IS NULL) <> (topic_id IS NULL))
) STRICT;
CREATE INDEX transcripts_topic ON transcripts(topic_id, met_on) WHERE topic_id IS NOT NULL;
CREATE INDEX transcripts_epic ON transcripts(epic_id, met_on) WHERE epic_id IS NOT NULL;
CREATE INDEX transcripts_project ON transcripts(project_id);

CREATE TABLE transcript_people (
    transcript_id INTEGER NOT NULL REFERENCES transcripts(id),
    contact_id INTEGER NOT NULL REFERENCES contacts(id),
    position INTEGER NOT NULL,
    PRIMARY KEY (transcript_id, contact_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX transcript_people_contact ON transcript_people(contact_id);

CREATE VIRTUAL TABLE transcripts_fts USING fts5(
    title, text,
    content='transcripts', content_rowid='id',
    tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER transcripts_fts_ai AFTER INSERT ON transcripts BEGIN
    INSERT INTO transcripts_fts(rowid, title, text) VALUES (new.id, new.title, new.text);
END;
CREATE TRIGGER transcripts_fts_ad AFTER DELETE ON transcripts BEGIN
    INSERT INTO transcripts_fts(transcripts_fts, rowid, title, text)
    VALUES ('delete', old.id, old.title, old.text);
END;
CREATE TRIGGER transcripts_fts_au AFTER UPDATE OF title, text ON transcripts BEGIN
    INSERT INTO transcripts_fts(transcripts_fts, rowid, title, text)
    VALUES ('delete', old.id, old.title, old.text);
    INSERT INTO transcripts_fts(rowid, title, text) VALUES (new.id, new.title, new.text);
END;

CREATE TABLE kb_links_v9 (
    id INTEGER PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    entry_id INTEGER NOT NULL REFERENCES kb_entries(id),
    kind TEXT NOT NULL
        CHECK (kind IN ('topic', 'entry', 'question', 'note', 'kb', 'commit', 'file', 'transcript')),
    target_uuid TEXT,
    target_text TEXT,
    folder_id INTEGER REFERENCES folders(id),
    blob TEXT,
    created_at INTEGER NOT NULL,
    created_by TEXT NOT NULL,
    CHECK ((target_uuid IS NULL) <> (target_text IS NULL))
) STRICT;
INSERT INTO kb_links_v9 (id, uuid, entry_id, kind, target_uuid, target_text, folder_id, blob,
                         created_at, created_by)
    SELECT id, uuid, entry_id, kind, target_uuid, target_text, folder_id, blob, created_at, created_by
    FROM kb_links;
DROP TABLE kb_links;
ALTER TABLE kb_links_v9 RENAME TO kb_links;
CREATE INDEX kb_links_entry ON kb_links(entry_id);
"#;

/// Versions of attachments (ADR 0012, amendment 2026-11-25, "Open in
/// another app"): a save in the other app gives the attachment new content
/// and keeps the content it had.
///
/// - `attachment_versions`: the blob an attachment named before each
///   change of content, with when and by whom it was replaced. A blob a
///   version names is kept by every purge; versions go with their
///   attachment when it is purged.
/// - `attachments_fts` follows a change of content (`blob_id`).
/// - `open_copies`: the working copies the app wrote into
///   `<data dir>/open` (their random folder name), with the attachment,
///   the version and whether the copy is read-only, so the next start acts
///   on its own copies only; `refused` marks a copy whose last save back
///   was refused and is kept for the human. No foreign keys: a copy
///   outlives a purge of its file and is then kept, not saved back.
/// - `meta.min_compatible_version` is raised to 10: a schema 9 build's
///   purge would delete the blobs only versions name, so it opens this
///   database read-only.
const V10: &str = r#"
INSERT INTO meta (key, value) VALUES ('min_compatible_version', '10')
    ON CONFLICT (key) DO UPDATE SET value = CAST(max(CAST(value AS INTEGER), 10) AS TEXT);
CREATE TABLE attachment_versions (
    id INTEGER PRIMARY KEY,
    attachment_id INTEGER NOT NULL REFERENCES attachments(id),
    blob_id INTEGER NOT NULL REFERENCES attachment_blobs(id),
    replaced_at INTEGER NOT NULL,
    replaced_by TEXT NOT NULL
) STRICT;
CREATE INDEX attachment_versions_attachment ON attachment_versions(attachment_id);
CREATE INDEX attachment_versions_blob ON attachment_versions(blob_id);
CREATE TABLE open_copies (
    id INTEGER PRIMARY KEY,
    dir TEXT NOT NULL UNIQUE,
    attachment_id INTEGER NOT NULL,
    version_id INTEGER,
    read_only INTEGER NOT NULL,
    refused INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
) STRICT;
CREATE TRIGGER attachments_fts_blob AFTER UPDATE OF blob_id ON attachments BEGIN
    UPDATE attachments_fts SET body = coalesce((
        SELECT CAST(c.data AS TEXT) FROM attachment_blobs b
        JOIN attachment_chunks c ON c.blob_id = b.id AND c.seq = 0
        WHERE b.id = new.blob_id AND b.complete = 1 AND b.size <= 262144
          AND (b.media_type LIKE 'text/%' OR b.media_type IN
               ('application/json', 'application/xml', 'application/toml', 'application/x-yaml'))
    ), '') WHERE rowid = new.id;
END;
"#;

/// Notes that answer a question (data.md 11, request 26): "Mark answered"
/// opens quick capture with the question, and the note keeps it when filed.
///
/// - `notes.answers`: the question the note answers, always of the note's
///   project (the store checks it).
/// - `notes.filed_question_id`: the question the note was filed into, as
///   its answer or as a new question ("Question for ..."), so a note filed
///   on a project's question reads "Answered Q-12" or "Asked Q-12" rather
///   than dismissed.
///
/// No foreign keys, so a schema 10 build that purges a question still can;
/// a deleted question clears both links (the trigger, and the purge), so a
/// reused id never links a note to another question.
const V11: &str = r#"
ALTER TABLE notes ADD COLUMN answers INTEGER;
ALTER TABLE notes ADD COLUMN filed_question_id INTEGER;
CREATE TRIGGER notes_question_gone AFTER DELETE ON questions BEGIN
    UPDATE notes SET answers = NULL WHERE answers = old.id;
    UPDATE notes SET filed_question_id = NULL WHERE filed_question_id = old.id;
END;
"#;

/// The vault (ADR 0018, stage 1).
///
/// - `vault`: the one vault of this database, if it was created (or came
///   with a backup): its uuid, which also names its key `VK`.
/// - `vault_keys`: wraps of a vault key. `key_id` is the uuid of the vault
///   whose key it wraps: this vault's own (`password`, the master
///   password's scrypt wrap; `hello`, Windows Hello's, stage 4), or
///   another vault's that came with a backup (`foreign`, with
///   `imported_at`), until its entries are re-sealed under this vault's
///   key and the row deleted.
/// - `vault_entries`: entries `V-n` at one level, as contacts (all
///   projects, a project, an epic of it). Public fields only: title, kind,
///   username, sites (a JSON array of normalised origins), the Claude Code
///   access policy (ADR 0018, 5; `http_hosts` null follows the sites), the
///   last use and by whom.
/// - `vault_fields`: custom fields, public (`value`) or secret (sealed in
///   `vault_secrets` under `field:<uuid>`, so a rename seals nothing).
/// - `vault_secrets`: sealed values, one per entry and field (`password`,
///   `totp`, `note`, `field:<uuid>`), with the vault key that sealed them.
/// - `vault_activity`: the audit lines (ADR 0018, 5): never a value.
///
/// No foreign key from an entry to its project or epic, so a schema 11
/// build can still purge a project from the trash.
const V12: &str = r#"
CREATE TABLE vault (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    uuid TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE vault_keys (
    id INTEGER PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    key_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('password', 'hello', 'foreign')),
    wrap BLOB NOT NULL,
    created_at INTEGER NOT NULL,
    imported_at INTEGER
) STRICT;
CREATE INDEX vault_keys_key ON vault_keys(key_id);
CREATE TABLE vault_entries (
    id INTEGER PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    project_id INTEGER,
    epic_id INTEGER,
    title TEXT NOT NULL,
    kind TEXT NOT NULL,
    username TEXT,
    sites TEXT NOT NULL DEFAULT '[]',
    access INTEGER NOT NULL DEFAULT 0,
    use_sign_in INTEGER NOT NULL DEFAULT 0,
    use_http INTEGER NOT NULL DEFAULT 0,
    use_run INTEGER NOT NULL DEFAULT 0,
    http_hosts TEXT,
    ask TEXT NOT NULL DEFAULT 'session',
    last_used_at INTEGER,
    last_used_by TEXT,
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    updated_by TEXT NOT NULL,
    deleted_at INTEGER,
    deleted_by TEXT,
    deleted_batch TEXT,
    CHECK (epic_id IS NULL OR project_id IS NOT NULL)
) STRICT;
CREATE INDEX vault_entries_level ON vault_entries(project_id, epic_id) WHERE deleted_at IS NULL;
CREATE TABLE vault_fields (
    id INTEGER PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    entry_id INTEGER NOT NULL REFERENCES vault_entries(id),
    name TEXT NOT NULL,
    secret INTEGER NOT NULL,
    value TEXT,
    position INTEGER NOT NULL
) STRICT;
CREATE INDEX vault_fields_entry ON vault_fields(entry_id, position);
CREATE TABLE vault_secrets (
    id INTEGER PRIMARY KEY,
    entry_id INTEGER NOT NULL REFERENCES vault_entries(id),
    field TEXT NOT NULL,
    key_id TEXT NOT NULL,
    sealed BLOB NOT NULL,
    UNIQUE (entry_id, field)
) STRICT;
CREATE INDEX vault_secrets_key ON vault_secrets(key_id);
CREATE TABLE vault_activity (
    id INTEGER PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    entry_id INTEGER NOT NULL REFERENCES vault_entries(id),
    at INTEGER NOT NULL,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    outcome TEXT,
    session TEXT,
    page TEXT,
    instance INTEGER,
    target TEXT
) STRICT;
CREATE INDEX vault_activity_entry ON vault_activity(entry_id, at);
"#;

/// Windows Hello and the recovery key (ADR 0018, amendment of
/// 2026-12-15): `vault_keys.kind` gains `recovery`, the recovery key's
/// age scrypt wrap of this vault's key. SQLite cannot change a CHECK, so
/// the table is copied.
const V13: &str = r#"
CREATE TABLE vault_keys_new (
    id INTEGER PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    key_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('password', 'recovery', 'hello', 'foreign')),
    wrap BLOB NOT NULL,
    created_at INTEGER NOT NULL,
    imported_at INTEGER
) STRICT;
INSERT INTO vault_keys_new (id, uuid, key_id, kind, wrap, created_at, imported_at)
    SELECT id, uuid, key_id, kind, wrap, created_at, imported_at FROM vault_keys;
DROP TABLE vault_keys;
ALTER TABLE vault_keys_new RENAME TO vault_keys;
CREATE INDEX vault_keys_key ON vault_keys(key_id);
"#;

/// When each trashed record leaves the trash (data.md 11, request 30).
/// Local, never exported. `deleted_at` is the record's when the date was
/// given: a line that differs is about an earlier delete.
const V14: &str = r#"
CREATE TABLE trash_dates (
    kind TEXT NOT NULL,
    record_id INTEGER NOT NULL,
    deleted_at INTEGER NOT NULL,
    purge_on INTEGER NOT NULL,
    noticed INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (kind, record_id)
) STRICT, WITHOUT ROWID;
"#;

/// Imports by Claude Code (ADR 0020; docs/design/data.md request 29). All
/// local: never exported. Named, not numbered: its place in [`MIGRATIONS`]
/// is its only number.
///
/// - `imports`: one batch (`I-n`). `folder_id` and `folder_path` are the
///   link it made, `settings` the entries the settings writer added (JSON
///   list), `keep_memory` whether it left Claude Code's auto memory on.
///   `purged`: since its undo, something of it was deleted for good.
/// - `import_parts`: one write; `created` and `updated` are counts per kind
///   (JSON), `started_at`..`written_at` the time of its transaction.
/// - `import_items`: one line per record a batch created, updated, adopted
///   or superseded. `fields` is JSON: field name to `{"old": the value
///   before (absent when created), "wrote": the hash of the value written,
///   "was": the key's hash before}`; `wrote` is empty once an undo found the
///   value was not the batch's any more. `bound`: the batch bound `key` to it.
///   `base`, when `key` was given to a record that had none from its source:
///   the derived key it stands for since (it held that one unless `bound`).
/// - `import_keys`: the live binding of a source key to a record, with the
///   hash of each field as the last import wrote it. The derived keys of the
///   lines under the record are made from `base` when it has one, else from
///   `key`, so they still match once a source key is given.
/// - `import_purged`: the hash of each key whose record was deleted from the
///   trash for good, so a later import leaves its line out. Never the key: it
///   names what the person removed.
///   `waits_for`: the undone import (0: none) the record was of when it was
///   deleted for good. The undo released its keys, so that line marks
///   nothing until the import is restored, and goes when it cannot be.
/// - `import_merged`: a contact merged into `contact_id` and then deleted for
///   good. `import_items` and `import_keys` name it by `-id`, and values by
///   its `uuid`, so it still leads to who it became.
///
/// SQLite gives the id of a purged row to the next one, so no value in
/// `fields` holds a local id: people, memories and folders are named by UUID.
const IMPORTS: &str = r#"
CREATE TABLE imports (
    id INTEGER PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    project_id INTEGER NOT NULL REFERENCES projects(id),
    author TEXT NOT NULL,
    session TEXT,
    created_at INTEGER NOT NULL,
    written_at INTEGER NOT NULL,
    created_project INTEGER NOT NULL DEFAULT 0,
    folder_id INTEGER REFERENCES folders(id),
    folder_path TEXT,
    keep_memory INTEGER NOT NULL DEFAULT 0,
    settings TEXT NOT NULL DEFAULT '[]',
    seen_at INTEGER,
    notice_closed_at INTEGER,
    undone_at INTEGER,
    undone_by TEXT,
    purged INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX imports_project ON imports(project_id, id);

CREATE TABLE import_parts (
    import_id INTEGER NOT NULL REFERENCES imports(id),
    part INTEGER NOT NULL,
    session TEXT,
    source TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    written_at INTEGER NOT NULL,
    created TEXT NOT NULL,
    updated TEXT NOT NULL,
    kept INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (import_id, part)
) STRICT, WITHOUT ROWID;

CREATE TABLE import_items (
    import_id INTEGER NOT NULL REFERENCES imports(id),
    kind TEXT NOT NULL CHECK (kind IN ('project', 'epic', 'topic', 'question', 'note', 'contact',
                                       'memory', 'document', 'entry')),
    record_id INTEGER NOT NULL,
    part INTEGER NOT NULL,
    action TEXT NOT NULL CHECK (action IN ('created', 'updated', 'adopted', 'superseded')),
    key TEXT,
    derived INTEGER NOT NULL DEFAULT 0,
    bound INTEGER NOT NULL DEFAULT 0,
    previous_import INTEGER,
    base TEXT,
    fields TEXT NOT NULL DEFAULT '{}',
    PRIMARY KEY (import_id, kind, record_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX import_items_record ON import_items(kind, record_id);

CREATE TABLE import_keys (
    project_id INTEGER NOT NULL REFERENCES projects(id),
    key TEXT NOT NULL,
    derived INTEGER NOT NULL DEFAULT 0,
    kind TEXT NOT NULL,
    record_id INTEGER NOT NULL,
    import_id INTEGER NOT NULL REFERENCES imports(id),
    base TEXT,
    fields TEXT NOT NULL DEFAULT '{}',
    PRIMARY KEY (project_id, key),
    UNIQUE (project_id, kind, record_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE import_purged (
    project_id INTEGER NOT NULL REFERENCES projects(id),
    key_hash TEXT NOT NULL,
    waits_for INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (project_id, key_hash, waits_for)
) STRICT, WITHOUT ROWID;

CREATE TABLE import_merged (
    id INTEGER PRIMARY KEY,
    uuid TEXT NOT NULL,
    contact_id INTEGER NOT NULL REFERENCES contacts(id)
) STRICT;
CREATE INDEX import_merged_contact ON import_merged(contact_id);
"#;
