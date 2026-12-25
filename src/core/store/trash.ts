/**
 * The trash (ADR 0006). Deleting marks a record and everything under it with
 * the same time and batch id; nothing is erased, and parents and positions
 * are kept, so a restore puts back exactly what one delete took. The trash
 * lists what was deleted on its own. Records leave it for good after 30 days
 * (`trash-dates.ts`) or on demand (`purge.ts`).
 */
import { ActaError, invalid, notFound } from "../error.ts";
import {
  type Author,
  clampPage,
  isAgent,
  type Lift,
  type Page,
  type PageRequest,
  type RecordRef,
  refId,
  shortId,
  type TrashItem,
} from "../model.ts";
import { newUuid } from "../time.ts";
import { refreshLinkIndex } from "./folders.ts";
import { contactAny, liftOutOfScope } from "./people.ts";
import type { Store } from "./store.ts";
import { systemEvent } from "./timeline.ts";
import { dropStale, forgetNearDates, leaves } from "./trash-dates.ts";
import {
  batch,
  cascade,
  isTrashed,
  KINDS,
  namedOutside,
  parentOf,
  rank,
  roots,
  tableOfRecord,
  trashedAbove,
} from "./trash-rows.ts";

/** ADR 0016, 4 and ADR 0018, 5: these are the user's to delete and to bring back. */
function checkAuthor({ kind }: RecordRef, author: Author): void {
  if (!isAgent(author)) return;
  if (kind === "transcript") throw invalid("only the user deletes a transcript");
  if (kind === "vaultEntry") throw invalid("only the user deletes a vault entry");
}

/** Moves a record and everything it holds to the trash. */
export function moveToTrash(store: Store, record: RecordRef, author: Author): void {
  checkAuthor(record, author);
  store.write(() => {
    if (isTrashed(store, record) !== false) throw notFound(refId(record));
    const now = Date.now();
    const id = newUuid(now);
    for (const { table, where, params } of cascade(record)) {
      store.run(
        `UPDATE ${table} SET deleted_at = ?, deleted_by = ?, deleted_batch = ? WHERE (${where}) AND deleted_at IS NULL`,
        now,
        author,
        id,
        ...params,
      );
    }
  });
  refreshLinkIndex(store);
}

/**
 * Puts a record back where it was, with what was deleted with it. Returns the
 * contacts widened so that the records that name them still see them.
 */
export function restore(store: Store, record: RecordRef, author: Author): Lift[] {
  checkAuthor(record, author);
  const lifts = store.write(() => {
    const trashed = isTrashed(store, record);
    if (trashed === null) throw notFound(refId(record));
    if (!trashed) return [];
    if (record.kind === "contact") {
      // What named it now names the other: it would come back a duplicate that nothing names.
      const { mergedInto } = contactAny(store, record.id);
      if (mergedInto !== null) {
        throw invalid(`${refId(record)} was merged into ${shortId("contact", mergedInto)}; its uses are there`);
      }
    }
    // Named from the outside in, the way they can be brought back.
    const outermost = trashedAbove(store, record).at(-1);
    if (outermost) {
      throw new ActaError("parent_deleted", `${refId(outermost)} is in the trash; restore it first`, {
        ...{ kind: outermost.kind, id: outermost.id },
      });
    }
    restoreRows(store, record, author);
    return afterRestore(store, author);
  });
  refreshLinkIndex(store);
  return lifts;
}

/** Of a record in the trash whose holders are live: it and what the same delete took. */
function restoreRows(store: Store, record: RecordRef, author: Author): void {
  const now = Date.now();
  const id = store.value<string>(
    `SELECT ${batch("x")} FROM ${tableOfRecord(record)} x WHERE id = ?`,
    record.id,
  ) as string;
  for (const { table, where, params } of cascade(record)) {
    store.run(
      `UPDATE ${table} SET deleted_at = NULL, deleted_by = NULL, deleted_batch = NULL, updated_at = ?, updated_by = ?
       WHERE (${where}) AND deleted_at IS NOT NULL AND ${batch(table)} = ?`,
      now,
      author,
      ...params,
      id,
    );
  }
  if (record.kind === "topic") {
    systemEvent(store, record.id, { kind: "restored", old: null, new: null }, author, now);
  }
  if (record.kind === "attachment") toEndOfStrip(store, record.id);
}

/** Once for all that came back. A contact moved meanwhile may be out of these records' sight. */
function afterRestore(store: Store, author: Author): Lift[] {
  dropStale(store);
  return liftOutOfScope(store, author, Date.now());
}

/** A file restored on its own goes after the others of its owner. */
function toEndOfStrip(store: Store, id: number): void {
  store.run(
    `UPDATE attachments SET position = (
       SELECT coalesce(max(o.position), 0) + 1 FROM attachments o WHERE o.id <> attachments.id
         AND o.note_id IS attachments.note_id AND o.entry_id IS attachments.entry_id
         AND o.topic_id IS attachments.topic_id AND o.epic_id IS attachments.epic_id)
     WHERE id = ?`,
    id,
  );
}

/** Why a record did not come back: what holds it is still in the trash, it was merged, or it is gone. */
export type Refused = "parentInTrash" | "merged" | "gone";

export interface RestoredMany {
  /** In the order they came back: containers first. */
  restored: RecordRef[];
  refused: { record: RecordRef; why: Refused }[];
  lifts: Lift[];
}

/**
 * Restores several records at once, containers first, so that a topic comes
 * back after the epic chosen with it. What cannot come back stays in the
 * trash; what is already back is neither restored nor refused.
 */
export function restoreMany(store: Store, records: readonly RecordRef[], author: Author): RestoredMany {
  const all = store.write(() => {
    const done: RestoredMany = { restored: [], refused: [], lifts: [] };
    for (const record of records.toSorted((a, b) => rank(a) - rank(b))) {
      const trashed = isTrashed(store, record);
      if (trashed === null) done.refused.push({ record, why: "gone" });
      if (!trashed) continue;
      if (record.kind === "contact" && contactAny(store, record.id).mergedInto !== null) {
        done.refused.push({ record, why: "merged" });
      } else if (trashedAbove(store, record).length > 0) {
        done.refused.push({ record, why: "parentInTrash" });
      } else {
        checkAuthor(record, author);
        restoreRows(store, record, author);
        done.restored.push(record);
      }
    }
    if (done.restored.length > 0) done.lifts = afterRestore(store, author);
    return done;
  });
  refreshLinkIndex(store);
  return all;
}

const labelOf = (store: Store, record: RecordRef) =>
  store.value<string>(
    `SELECT ${KINDS[record.kind].label} FROM ${KINDS[record.kind].table} x WHERE id = ?`,
    record.id,
  ) ?? null;

/** What was deleted on its own, newest first. */
export function trash(store: Store, page?: PageRequest, now = Date.now()): Page<TrashItem> {
  const { offset, limit } = clampPage(page);
  const all = roots(store);
  const rows = new Set(all.map((root) => refId(root.record)));
  const items = all.slice(offset, offset + limit).map(({ record, projectId, label, deletedAt, deletedBy }) => {
    // What went with a project has no row: it comes back with it.
    const above = trashedAbove(store, record).filter((r) => rows.has(refId(r)));
    const last = above.at(-1);
    return {
      ...{ record, projectId, label, deletedAt, deletedBy: deletedBy ?? "human" },
      leaves: leaves(store, record, now),
      named: record.kind === "contact" ? namedOutside(store, record.id) : 0,
      above,
      parentLabel: last ? labelOf(store, last) : null,
    };
  });
  return { items, total: all.length, offset };
}

// ---- for an import ----

/** Every record in the trash that can hold others, by short id, with its delete. */
export function trashedContainers(store: Store): Map<string, { record: RecordRef; batch: string }> {
  const kinds = ["project", "epic", "topic", "note", "entry"] as const;
  return new Map(
    kinds.flatMap((kind) =>
      store
        .all<{ id: number; batch: string }>(
          `SELECT id, ${batch("x")} AS batch FROM ${KINDS[kind].table} x WHERE deleted_at IS NOT NULL`,
        )
        .map((row) => [shortId(kind, row.id), { record: { kind, id: row.id }, batch: row.batch }] as const),
    ),
  );
}

/**
 * Brings back what holds the records an import left live, at every depth:
 * those containers alone, stamped now. What was deleted with them stays in the
 * trash. Returns how many of `trashed`, the containers in the trash before the
 * import, came back this way or with their own newer version from the file.
 */
export function reviveAbove(
  store: Store,
  live: readonly RecordRef[],
  trashed: ReturnType<typeof trashedContainers>,
  author: Author,
  now: number,
): number {
  const seen = new Set<string>();
  let revived = 0;
  for (const record of live) {
    for (let at = parentOf(store, record); at; at = parentOf(store, at)) {
      const id = refId(at);
      // What is above it was seen too.
      if (seen.has(id)) break;
      seen.add(id);
      if (trashed.has(id)) revived++;
      if (!isTrashed(store, at)) continue;
      store.run(
        `UPDATE ${KINDS[at.kind].table} SET deleted_at = NULL, deleted_by = NULL, deleted_batch = NULL,
                updated_at = ?, updated_by = ? WHERE id = ?`,
        now,
        author,
        at.id,
      );
      if (at.kind === "topic") systemEvent(store, at.id, { kind: "restored", old: null, new: null }, author, now);
    }
  }
  // Also after the merge itself brought records back.
  dropStale(store);
  // What went with a container is a row of its own once that container is
  // back, or deleted anew by the file: nobody saw its date until now.
  const after = trashedContainers(store);
  for (const [id, { record, batch: before }] of trashed) {
    if (after.get(id)?.batch !== before) forgetNearDates(store, record, now);
  }
  return revived;
}
