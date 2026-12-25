-- Imports by Claude Code (ADR 0020, 5). Local: never exported.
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
