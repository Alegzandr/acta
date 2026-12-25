/**
 * Who the import tables name (ADR 0020). A contact's id is free once it is
 * deleted for good and SQLite gives it to the next one, so values name people
 * by UUID. A contact merged into another is that one from then on, also once
 * it is deleted for good: what the imports hold of it then hangs on a row of
 * `import_merged`, by the negative of that row's id.
 */
import { followMerges } from "./people.ts";
import type { Store } from "./store.ts";

/** The contact that a contact of the import tables is now: itself, or the one it was merged into. */
export function person(store: Store, id: number): number {
  const kept = id < 0 ? store.value<number>("SELECT contact_id FROM import_merged WHERE id = ?", -id) : undefined;
  return followMerges(store, kept ?? id);
}

/** The contact a value names by UUID, followed through merges; null when it is gone and nobody stands for it. */
export function personNamed(store: Store, uuid: string): number | null {
  const id =
    store.value<number>("SELECT id FROM contacts WHERE uuid = ?", uuid) ??
    store.value<number>("SELECT contact_id FROM import_merged WHERE uuid = ? ORDER BY id DESC LIMIT 1", uuid);
  return id === undefined ? null : followMerges(store, id);
}

/** The contacts merged into another, in the trash or deleted for good. */
export const mergedPeople = (store: Store): { id: number; uuid: string }[] =>
  store.all(
    `SELECT id, uuid FROM contacts WHERE merged_into IS NOT NULL
     UNION ALL SELECT -id, uuid FROM import_merged`,
  );

/**
 * Inside a purge, before the contacts go: those merged into one that stays
 * live on in `import_merged`. Returns the ids of the import tables whose
 * person is gone.
 */
export function keepMerged(store: Store, purged: ReadonlySet<number>): Set<number> {
  const gone = new Set<number>();
  const used = store.value("SELECT 1 FROM imports LIMIT 1") !== undefined;
  for (const id of purged) {
    const to = followMerges(store, id);
    if (to === id || purged.has(to)) {
      gone.add(id);
      for (const row of store.all<{ id: number }>("SELECT id FROM import_merged WHERE contact_id = ?", id)) {
        gone.add(-row.id);
      }
      store.run("DELETE FROM import_merged WHERE contact_id = ?", id);
      continue;
    }
    store.run("UPDATE import_merged SET contact_id = ? WHERE contact_id = ?", to, id);
    if (!used) continue;
    const kept = store.run(
      "INSERT INTO import_merged (uuid, contact_id) SELECT uuid, ? FROM contacts WHERE id = ?",
      to,
      id,
    );
    for (const table of ["import_items", "import_keys"]) {
      store.run(`UPDATE ${table} SET record_id = ? WHERE kind = 'contact' AND record_id = ?`, -kept.id, id);
    }
  }
  return gone;
}
