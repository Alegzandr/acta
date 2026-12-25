-- A transcript on a whole project (ADR 0016, amendment 2026-12-25): neither an
-- epic nor a topic is one, as for a question. A CHECK cannot be altered in
-- place, so `transcripts` is rebuilt; ids stay, and with them its index
-- `transcripts_fts`.
-- `text` goes last: what is after a long text is only read by going through it.
-- Nothing an earlier build does harms such a row, so
-- `min_compatible_version` stays.
CREATE TABLE transcript_people_kept (
    transcript_id INTEGER NOT NULL,
    contact_id INTEGER NOT NULL,
    position INTEGER NOT NULL
) STRICT;
INSERT INTO transcript_people_kept (transcript_id, contact_id, position)
    SELECT transcript_id, contact_id, position FROM transcript_people;
-- They name the table that goes.
DELETE FROM transcript_people;

CREATE TABLE transcripts_new (
    id INTEGER PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    project_id INTEGER NOT NULL REFERENCES projects(id),
    epic_id INTEGER REFERENCES epics(id),
    topic_id INTEGER REFERENCES topics(id),
    title TEXT NOT NULL,
    met_on TEXT
        CHECK (met_on IS NULL OR met_on GLOB '20[0-9][0-9]-[01][0-9]-[0-3][0-9]'),
    source TEXT NOT NULL DEFAULT '',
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
    text TEXT NOT NULL,
    CHECK (epic_id IS NULL OR topic_id IS NULL)
) STRICT;
INSERT INTO transcripts_new (id, uuid, project_id, epic_id, topic_id, title, met_on, source, lines, chars,
                             processed_at, processed_by, outputs, created_by, created_at, updated_at, updated_by,
                             deleted_at, deleted_by, deleted_batch, text)
    SELECT id, uuid, project_id, epic_id, topic_id, title, met_on, source, lines, chars,
           processed_at, processed_by, outputs, created_by, created_at, updated_at, updated_by,
           deleted_at, deleted_by, deleted_batch, text
    FROM transcripts;
DROP TABLE transcripts;
ALTER TABLE transcripts_new RENAME TO transcripts;

CREATE INDEX transcripts_topic ON transcripts(topic_id, met_on) WHERE topic_id IS NOT NULL;
CREATE INDEX transcripts_epic ON transcripts(epic_id, met_on) WHERE epic_id IS NOT NULL;
CREATE INDEX transcripts_project ON transcripts(project_id);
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

INSERT INTO transcript_people (transcript_id, contact_id, position)
    SELECT transcript_id, contact_id, position FROM transcript_people_kept;
DROP TABLE transcript_people_kept;
