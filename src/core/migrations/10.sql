-- Versions of attachments (ADR 0012, amendment 2026-11-25, "Open in
-- another app"): a save in the other app gives the attachment new content
-- and keeps the content it had.
--
-- - `attachment_versions`: the blob an attachment named before each
-- change of content, with when and by whom it was replaced. A blob a
-- version names is kept by every purge; versions go with their
-- attachment when it is purged.
-- - `attachments_fts` follows a change of content (`blob_id`).
-- - `open_copies`: the working copies the app wrote into
-- `<data dir>/open` (their random folder name), with the attachment,
-- the version and whether the copy is read-only, so the next start acts
-- on its own copies only; `refused` marks a copy whose last save back
-- was refused and is kept for the human. No foreign keys: a copy
-- outlives a purge of its file and is then kept, not saved back.
-- - `meta.min_compatible_version` is raised to 10: a schema 9 build's
-- purge would delete the blobs only versions name, so it opens this
-- database read-only.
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
