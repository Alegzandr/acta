-- The links of a project (Dev, Test, DevOps...): a JSON list of {name, url}, in the person's order.
ALTER TABLE projects ADD COLUMN links TEXT NOT NULL DEFAULT '[]';
