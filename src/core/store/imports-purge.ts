/**
 * What the import tables keep of records deleted for good (ADR 0020, 5): only
 * the hash of their keys, so that a later run does not bring them back.
 */
import type { ImportKind } from "../model.ts";
import { fieldHash } from "./imports.ts";
import { keepMerged } from "./imports-people.ts";
import type { Store } from "./store.ts";
import { idList, type Rows, waiting } from "./trash-rows.ts";

const IDS = "(SELECT value FROM json_each(?))";

const TABLES: [table: string, ...kinds: ImportKind[]][] = [
  ["projects", "project"],
  ["epics", "epic"],
  ["topics", "topic"],
  ["questions", "question"],
  ["notes", "note"],
  ["contacts", "contact"],
  ["kb_entries", "memory", "document"],
  ["entries", "entry"],
];

interface Marked {
  projectId: number;
  key: string;
  base: string | null;
  /** The undone import whose restore makes the mark count: until then its key is free. 0: it counts now. */
  waitsFor: number;
}

/** Inside a purge, before `rows` go: their items and bindings become marks. */
export function forgetPurged(store: Store, rows: Rows): void {
  for (const [table, ...kinds] of TABLES) {
    const purged = rows.get(table);
    if (!purged) continue;
    // One merged into a contact that stays is not gone.
    const gone = table === "contacts" ? keepMerged(store, purged) : purged;
    if (gone.size === 0) continue;
    const ids = JSON.stringify([...gone]);
    const where = `kind IN (${kinds.map((kind) => `'${kind}'`).join(", ")}) AND record_id IN ${IDS}`;
    const marks = [
      ...store.all<Marked>(
        `SELECT project_id AS projectId, key, base, 0 AS waitsFor FROM import_keys WHERE ${where}`,
        ids,
      ),
      ...store.all<Marked>(
        `SELECT i.project_id AS projectId, x.key, x.base, i.id AS waitsFor
         FROM import_items x JOIN imports i ON i.id = x.import_id
         WHERE i.undone_at IS NOT NULL AND x.key IS NOT NULL AND x.${where.replace("record_id", "x.record_id")}`,
        ids,
      ),
    ];
    for (const { projectId, key, base, waitsFor } of marks) {
      for (const text of base === null ? [key] : [key, base]) {
        store.run(
          "INSERT OR IGNORE INTO import_purged (project_id, key_hash, waits_for) VALUES (?, ?, ?)",
          projectId,
          fieldHash(text),
          waitsFor,
        );
      }
    }
    for (const from of ["import_items", "import_keys"]) store.run(`DELETE FROM ${from} WHERE ${where}`, ids);
  }
  if (!rows.get("projects")?.size) return;
  const projects = idList(rows, "projects");
  const ofThem = `import_id IN (SELECT id FROM imports WHERE project_id IN ${IDS})`;
  store.run(`DELETE FROM import_keys WHERE project_id IN ${IDS} OR ${ofThem}`, projects, projects);
  store.run(`DELETE FROM import_purged WHERE project_id IN ${IDS}`, projects);
  for (const from of ["import_items", "import_parts"]) store.run(`DELETE FROM ${from} WHERE ${ofThem}`, projects);
  store.run(`DELETE FROM imports WHERE project_id IN ${IDS}`, projects);
  store.run("DELETE FROM import_merged WHERE NOT EXISTS (SELECT 1 FROM imports)");
}

/** With the restore of an undone import: what was deleted for good meanwhile counts from now on. */
export function marksBack(store: Store, importId: number): void {
  store.run(
    `INSERT OR IGNORE INTO import_purged (project_id, key_hash, waits_for)
     SELECT project_id, key_hash, 0 FROM import_purged WHERE waits_for = ?`,
    importId,
  );
  store.run("DELETE FROM import_purged WHERE waits_for = ?", importId);
}

/** After a purge: an undone import with nothing left in the trash never comes back, nor do its marks. */
export function dropWaitingMarks(store: Store): void {
  store.run(
    `DELETE FROM import_purged WHERE waits_for <> 0 AND NOT EXISTS (
       SELECT 1 FROM imports i WHERE i.id = waits_for AND i.undone_at IS NOT NULL AND ${waiting("i.uuid")})`,
  );
}
