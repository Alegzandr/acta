-- Folder sets and commit modes (ADR 0011), due dates (data.md request 16)
-- and the Overview's index (request 17), in one additive step.
--
-- - Folders get a name (`''` = the last segment of the path), an icon
-- (`''` = automatic), a commit mode and its two options
-- (`commit_as_user` NULL = the Settings default).
-- - Projects, epics and topics get an optional pointer to their active
-- folder. No pointer is set: the default rule (the first own folder, else
-- the parent's active folder) gives every page its old primary folder.
-- `include_inherited_folders` stays, no longer read or written.
-- - Projects, epics and topics get an optional due day, `YYYY-MM-DD` in
-- 2000 to 2099. No backfill.
-- - `entries_recent` holds only the Overview's "last 7 days" rows;
-- `entries_live` gives a topic's last activity from the index alone.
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
