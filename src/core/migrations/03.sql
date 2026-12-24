-- M7: read markers (docs/design/data.md, request 1). When this
-- installation last showed a topic (`kind = 'topic'`) or a knowledge entry
-- (`kind = 'kb'`). Local: never exported or imported, never part of a
-- record's stamp. Records that exist when the step runs count as seen, so
-- an update does not light every row.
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
