-- When each trashed record leaves the trash (data.md 11, request 30).
-- Local, never exported. `deleted_at` is the record's when the date was
-- given: a line that differs is about an earlier delete.
CREATE TABLE trash_dates (
    kind TEXT NOT NULL,
    record_id INTEGER NOT NULL,
    deleted_at INTEGER NOT NULL,
    purge_on INTEGER NOT NULL,
    noticed INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (kind, record_id)
) STRICT, WITHOUT ROWID;
