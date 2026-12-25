-- Speed only (ADR 0022): what was found by reading a whole table.
-- Rare rows of the largest one: what is in the trash, and who was told of a record.
CREATE INDEX entries_trashed ON entries(topic_id) WHERE deleted_at IS NOT NULL;
CREATE INDEX entries_reports ON entries(id) WHERE kind = 'system' AND event IN ('report', 'reported');

-- Each topic and entry deleted for good looks for what names it.
CREATE INDEX questions_topic ON questions(topic_id) WHERE topic_id IS NOT NULL;
CREATE INDEX questions_decision ON questions(decision_entry_id) WHERE decision_entry_id IS NOT NULL;
CREATE INDEX notes_filed_entry ON notes(filed_entry_id) WHERE filed_entry_id IS NOT NULL;
CREATE INDEX kb_created_topic ON kb_entries(created_topic_id) WHERE created_topic_id IS NOT NULL;
