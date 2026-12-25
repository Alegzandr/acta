-- M6: a note can become an epic, and the inbox shows who filed each note.
-- A note with `filed_at` set and no target was dismissed.
ALTER TABLE notes ADD COLUMN filed_epic_id INTEGER REFERENCES epics(id);
ALTER TABLE notes ADD COLUMN filed_by TEXT;
CREATE INDEX notes_filed_topic ON notes(filed_topic_id) WHERE filed_topic_id IS NOT NULL;
