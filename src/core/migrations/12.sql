-- The vault (ADR 0018, stage 1).
--
-- - `vault`: the one vault of this database, if it was created (or came
-- with a backup): its uuid, which also names its key `VK`.
-- - `vault_keys`: wraps of a vault key. `key_id` is the uuid of the vault
-- whose key it wraps: this vault's own (`password`, the master
-- password's scrypt wrap; `hello`, Windows Hello's, stage 4), or
-- another vault's that came with a backup (`foreign`, with
-- `imported_at`), until its entries are re-sealed under this vault's
-- key and the row deleted.
-- - `vault_entries`: entries `V-n` at one level, as contacts (all
-- projects, a project, an epic of it). Public fields only: title, kind,
-- username, sites (a JSON array of normalised origins), the Claude Code
-- access policy (ADR 0018, 5; `http_hosts` null follows the sites), the
-- last use and by whom.
-- - `vault_fields`: custom fields, public (`value`) or secret (sealed in
-- `vault_secrets` under `field:<uuid>`, so a rename seals nothing).
-- - `vault_secrets`: sealed values, one per entry and field (`password`,
-- `totp`, `note`, `field:<uuid>`), with the vault key that sealed them.
-- - `vault_activity`: the audit lines (ADR 0018, 5): never a value.
--
-- No foreign key from an entry to its project or epic, so a schema 11
-- build can still purge a project from the trash.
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
