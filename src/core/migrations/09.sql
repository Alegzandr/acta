-- Meeting transcripts (ADR 0016).
--
-- - `transcripts`: on a topic or an epic (`project_id` always set), the
-- title, the meeting day, the source (the imported file's name, `''`
-- when pasted), the normalised text with its line and character counts
-- (so lists never read the text), who added it,
-- when and by whom it was marked processed, and what came out of it
-- (`outputs`: a JSON array of `{"kind", "uuid"}`, kinds as in
-- `kb_links`; records are named by UUID so the list survives export
-- and import).
-- - `transcript_people`: the contacts who took part, in order.
-- - `transcripts_fts` (title, text), kept in sync by triggers.
-- - `kb_links` is rebuilt with `transcript` among its kinds (a CHECK
-- cannot be altered in place); same columns, rows and index.
-- - `meta.min_compatible_version` is raised to 9: a schema 8 build would
-- trash a topic without its transcripts, fail a purge on them and fail
-- to read a memory citing one, so it opens this database read-only.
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
