-- Notes that answer a question (data.md 11, request 26): "Mark answered"
-- opens quick capture with the question, and the note keeps it when filed.
--
-- - `notes.answers`: the question the note answers, always of the note's
-- project (the store checks it).
-- - `notes.filed_question_id`: the question the note was filed into, as
-- its answer or as a new question ("Question for ..."), so a note filed
-- on a project's question reads "Answered Q-12" or "Asked Q-12" rather
-- than dismissed.
--
-- No foreign keys, so a schema 10 build that purges a question still can;
-- a deleted question clears both links (the trigger, and the purge), so a
-- reused id never links a note to another question.
ALTER TABLE notes ADD COLUMN answers INTEGER;
ALTER TABLE notes ADD COLUMN filed_question_id INTEGER;
CREATE TRIGGER notes_question_gone AFTER DELETE ON questions BEGIN
    UPDATE notes SET answers = NULL WHERE answers = old.id;
    UPDATE notes SET filed_question_id = NULL WHERE filed_question_id = old.id;
END;
