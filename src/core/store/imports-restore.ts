/**
 * Restoring an undone import from the trash as a whole (ADR 0020, 5; data.md
 * 11, requests 29 and 30): its records, its keys and its link. The values the
 * undo put back stay: the trash restores records, not edits.
 */
import { samePath } from "../claude/commit-rules.ts";
import { ifThere, invalid } from "../error.ts";
import { type Author, type Import, isAgent, type Lift, type TrashRef } from "../model.ts";
import { allFolders } from "./folders.ts";
import { type Facts, type Field, fieldHash, importRecord, liveFacts } from "./imports.ts";
import { marksBack } from "./imports-purge.ts";
import {
  asNow,
  folderRow,
  knownOf,
  noLongerIts,
  recordOf,
  saveFields,
  type UndoItem,
  undoItems,
  valueNow,
} from "./imports-undo.ts";
import { recheck } from "./kb-pairs.ts";
import { liveWithoutSuccessor } from "./kb-states.ts";
import { liftOutOfScope } from "./people.ts";
import type { Store } from "./store.ts";
import { systemEvent } from "./timeline.ts";
import type { Refused } from "./trash.ts";
import { dropStale, forgetNearDates } from "./trash-dates.ts";
import {
  ALL_KINDS,
  isTrashed,
  KINDS,
  sameRef,
  tableOfRecord,
  totalOf,
  trashedAbove,
  undoneCounts,
  undoneWith,
} from "./trash-rows.ts";

/** An import back from the trash, and what did not come back with it. */
export interface RestoredImport {
  importId: number;
  /** As its trash row counted them. */
  records: number;
  /** The project its folder belongs to now, so it stays unlinked here. */
  unlinked: number | null;
  /** Values the undo put back, which stay as they are. */
  values: number;
  /** The folder where Claude Code's auto memory is to be turned off again, once this is committed. */
  memoryOffIn: string | null;
  /** Its settings file could not be written: auto memory stays on there. */
  settingsLeft: boolean;
}

/** What the undo of an import did with the key of one record. */
interface GivenBack {
  /** The undone imports it went through. */
  through: number[];
  /** The import that holds it now, and the name it has there. */
  holder: { importId: number; key: string } | null;
}

function givenBack(store: Store, item: UndoItem): GivenBack {
  const through: number[] = [];
  let at = item.bound ? null : item.previous;
  let key = item.base ?? item.key ?? "";
  while (at !== null && !through.includes(at)) {
    const undone = store.value<number>("SELECT undone_at IS NOT NULL FROM imports WHERE id = ?", at);
    if (undone === undefined) break;
    if (!undone) return { through, holder: { importId: at, key } };
    through.push(at);
    // Undone after this one: it handed the key on in its turn.
    const next = store.get<{ previous: number | null; base: string | null }>(
      `SELECT CASE WHEN bound THEN NULL ELSE previous_import END AS previous, base
       FROM import_items WHERE import_id = ? AND kind = ? AND record_id = ?`,
      at,
      item.kind,
      item.id,
    );
    at = next?.previous ?? null;
    key = next?.base ?? key;
  }
  return { through, holder: null };
}

/** The import that holds a key of an undone one now, or gave another key to one of its records: the newest. */
export function reboundTo(store: Store, id: number): number | null {
  const { projectId } = importRecord(store, id);
  let rebound = 0;
  for (const item of undoItems(store, id)) {
    if (item.key === null) continue;
    const { holder } = givenBack(store, item);
    const now = store.get<{ importId: number; key: string }>(
      "SELECT import_id AS importId, key FROM import_keys WHERE project_id = ? AND kind = ? AND record_id = ?",
      projectId,
      item.kind,
      item.id,
    );
    if (now && (now.importId !== holder?.importId || now.key !== holder.key)) rebound = Math.max(rebound, now.importId);
    // Its name, or the derived one that stands for it: an outline must find one record by either.
    const names = JSON.stringify([item.key, item.base].filter((name) => name !== null));
    const other = store.value<number | null>(
      `SELECT max(import_id) FROM import_keys, (SELECT ? AS names)
       WHERE project_id = ? AND (key IN (SELECT value FROM json_each(names)) OR base IN (SELECT value FROM json_each(names)))
         AND NOT (kind = ? AND record_id = ?)`,
      names,
      projectId,
      item.kind,
      item.id,
    );
    rebound = Math.max(rebound, other ?? 0);
  }
  return rebound || null;
}

/**
 * What must come back before an undone import: what holds something of it, one
 * row for each, and the undone imports whose keys it took over, since it adds
 * to what they wrote. The first deleted comes first.
 */
export function importAbove(store: Store, id: number): TrashRef[] {
  const me: TrashRef = { kind: "import", id };
  const { uuid } = importRecord(store, id);
  const above: TrashRef[] = [];
  for (const kind of ALL_KINDS) {
    const { table, holders } = KINDS[kind];
    if (holders.length === 0) continue;
    // One row of the batch under each parent.
    const rows = store.all<{ id: number }>(
      `SELECT min(id) AS id FROM ${table} WHERE deleted_batch = ? GROUP BY ${holders.map((h) => `${h}_id`).join(", ")}`,
      uuid,
    );
    for (const row of rows) {
      const chain = trashedAbove(store, { kind, id: row.id });
      // Under the import itself, what is nearer does not hold it back: each would wait for the other.
      above.push(...chain.slice(chain.findIndex((r) => sameRef(r, me)) + 1));
    }
  }
  for (const before of new Set(undoItems(store, id).flatMap((item) => givenBack(store, item).through))) {
    if (isTrashed(store, { kind: "import", id: before })) above.push({ kind: "import", id: before });
  }
  const deletedAt = (ref: TrashRef) =>
    ref.kind === "import"
      ? (importRecord(store, ref.id).undoneAt ?? 0)
      : (store.value<number>(`SELECT deleted_at FROM ${tableOfRecord(ref)} WHERE id = ?`, ref.id) ?? 0);
  return above
    .filter((row, i) => above.findIndex((other) => sameRef(other, row)) === i)
    .map((row) => ({ row, at: deletedAt(row) }))
    .sort((a, b) => a.at - b.at)
    .map(({ row }) => row);
}

/**
 * Inside the caller's transaction: brings back what the undo of an import
 * trashed, or says why it cannot. Null: it is not undone.
 */
export function restoreImport(
  store: Store,
  id: number,
  author: Author,
): Refused | { restored: RestoredImport; lifts: Lift[] } | null {
  if (isAgent(author)) throw invalid("only the user restores an import");
  const found = ifThere(() => importRecord(store, id));
  if (!found) return "gone";
  if (found.undoneAt === null) return null;
  if (!isTrashed(store, { kind: "import", id })) return "gone";
  if (importAbove(store, id).length > 0) return "parentInTrash";
  if (reboundTo(store, id) !== null) return "rebound";

  const { uuid, projectId, folderId } = found;
  const records = totalOf(undoneCounts(store, id));
  const items = undoItems(store, id);
  const folder = folderId === null ? null : folderRow(store, folderId);
  // One attached elsewhere in Acta since stays in the trash; one the person
  // removed before the undo is not of this batch.
  const elsewhere =
    folderId !== null && folder && undoneWith(store, { kind: "folder", id: folderId }) === id
      ? (allFolders(store).find((other) => samePath(other.path, folder.path))?.projectId ?? null)
      : null;
  const left = elsewhere === null ? null : folderId;
  const madeLive = liveSinceUndo(store, found);

  const now = Date.now();
  const back = new Map(
    ALL_KINDS.map((kind) => {
      const { table } = KINDS[kind];
      const rows = store.all<{ id: number }>(
        `UPDATE ${table} SET deleted_at = NULL, deleted_by = NULL, deleted_batch = NULL, updated_at = ?, updated_by = ?
         WHERE deleted_batch = ? AND id IS NOT ? RETURNING id`,
        ...[now, author, uuid, kind === "folder" ? left : null],
      );
      return [kind, rows.map((row) => row.id)] as const;
    }),
  );
  for (const topicId of back.get("topic") ?? []) {
    systemEvent(store, topicId, { kind: "restored", old: null, new: null }, author, now);
  }
  marksBack(store, id);
  store.run("UPDATE imports SET undone_at = NULL, undone_by = NULL WHERE id = ?", id);
  liveWithoutSuccessor(store, back.get("kb") ?? [], author, now);
  dropStale(store);
  // A row of its own from now on, whose date nobody has seen.
  if (left !== null) forgetNearDates(store, { kind: "folder", id: left }, now);
  const lifts = liftOutOfScope(store, author, now);

  let values = 0;
  for (const item of items) {
    // Changed while the import was undone: the person's.
    const fields = noLongerIts(store, item);
    if (fields) {
      saveFields(store, id, item, fields);
      item.fields = fields;
    }
    bindAgain(store, { id, projectId }, item);
    values += valuesStillBack(store, item);
  }
  // Those the undo made live stay live beside what had replaced them.
  for (const entryId of madeLive) {
    if (!items.some((i) => recordOf(i).kind === "kb" && i.id === entryId && i.fields.live)) values++;
    // The same text in both, as a merge leaves it, is a pair to settle.
    recheck(store, entryId, author);
  }
  const isLinked = folderId !== null && folderRow(store, folderId)?.live;
  return {
    restored: {
      ...{ importId: id, records, values, settingsLeft: false },
      unlinked: elsewhere === projectId ? null : elsewhere,
      memoryOffIn: isLinked && !found.keepMemory ? (folder?.path ?? null) : null,
    },
    lifts,
  };
}

/**
 * The values of a record the import changed that are what they were before it.
 * The undo keeps no count: one the person had put back by hand reads the same.
 */
function valuesStillBack(store: Store, item: UndoItem): number {
  const facts = item.action === "created" ? null : liveFacts(store, item.kind, item.id);
  if (!facts) return 0;
  return knownOf(item.fields).filter(
    ([field, { old, wrote }]) =>
      old !== undefined &&
      wrote !== fieldHash(old) &&
      // The date a text was verified goes with it, uncounted.
      field !== "verified" &&
      !(field === "reported" && old === "") &&
      isBack(store, item, facts, field, old),
  ).length;
}

function isBack(store: Store, item: UndoItem, facts: Facts, field: Field, old: string): boolean {
  const before = asNow(store, field, old);
  return valueNow(store, item, facts, field, before) === before;
}

/** The live entries that something of an undone import had superseded until its undo. */
const liveSinceUndo = (store: Store, { projectId, undoneAt, uuid }: Import): number[] =>
  store
    .all<{ id: number }>(
      `SELECT k.id FROM kb_entries k
       WHERE k.project_id = ? AND k.deleted_at IS NULL AND k.state = 'live'
         AND EXISTS (SELECT 1 FROM kb_revisions was JOIN kb_revisions now
                       ON now.entry_id = was.entry_id AND now.rev > was.rev
                     WHERE was.entry_id = k.id AND was.change = 'superseded'
                       AND now.change = 'made_live' AND now.created_at >= ?
                       AND EXISTS (SELECT 1 FROM kb_entries x
                                   WHERE x.deleted_batch = ? AND was.section = 'K-' || x.id
                                     AND was.created_at >= x.created_at))
       ORDER BY k.id`,
      projectId,
      undoneAt,
      uuid,
    )
    .map((row) => row.id);

/**
 * Gives a record its key back, as the import had bound it. Nothing else holds
 * it (`reboundTo`). A record purged since has no item left, so no key.
 */
function bindAgain(store: Store, { id, projectId }: { id: number; projectId: number }, item: UndoItem): void {
  const { key, kind, id: record } = item;
  if (key === null) return;
  const mine = [id, kind, record];
  const { holder } = givenBack(store, item);
  // The name it had is what the keys of the lines under it are made from.
  const held =
    holder &&
    store.get<{ fields: string }>(
      `UPDATE import_keys SET import_id = ?, key = ? ${holder.key === key ? "" : ", derived = 0, base = key"}
       WHERE project_id = ? AND key = ? AND import_id = ? RETURNING fields`,
      ...[id, key, projectId, holder.key, holder.importId],
    );
  if (held) {
    // The hashes stay those of the import that held it, whose values the
    // records have, but for a value the undo left, still this import's.
    const hashes: Partial<Record<Field, string>> = JSON.parse(held.fields);
    for (const [field, { wrote }] of knownOf(item.fields)) if (wrote !== "") hashes[field] = wrote;
    store.run(
      "UPDATE import_keys SET fields = ? WHERE project_id = ? AND key = ?",
      JSON.stringify(hashes),
      projectId,
      key,
    );
    if (item.previous !== holder.importId) {
      // An undone import between the two is gone: the next undo hands the key
      // back to the one that holds it now.
      store.run(
        "UPDATE import_items SET previous_import = ?, base = ? WHERE import_id = ? AND kind = ? AND record_id = ?",
        ...[holder.importId, holder.key === key ? null : holder.key, ...mine],
      );
    }
    return;
  }
  // Where the value is the one from before, so is its hash.
  const hashes = knownOf(item.fields).flatMap(([field, { wrote, was }]) => {
    const hash = wrote || was;
    return hash ? [[field, hash]] : [];
  });
  store.run(
    `INSERT INTO import_keys (project_id, key, derived, kind, record_id, import_id, base, fields)
     SELECT ?, key, derived, kind, record_id, import_id, base, ? FROM import_items
     WHERE import_id = ? AND kind = ? AND record_id = ?`,
    ...[projectId, JSON.stringify(Object.fromEntries(hashes)), ...mine],
  );
  store.run("UPDATE import_items SET bound = 1 WHERE import_id = ? AND kind = ? AND record_id = ?", ...mine);
}
