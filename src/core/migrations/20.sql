-- How much a topic matters, or how grave what it tells is: one level, or none.
ALTER TABLE topics ADD COLUMN priority TEXT
    CHECK (priority IS NULL OR priority IN ('critical', 'high', 'medium', 'low'));
