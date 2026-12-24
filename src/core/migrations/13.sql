-- Windows Hello and the recovery key (ADR 0018, amendment of
-- 2026-12-15): `vault_keys.kind` gains `recovery`, the recovery key's
-- age scrypt wrap of this vault's key. SQLite cannot change a CHECK, so
-- the table is copied.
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
