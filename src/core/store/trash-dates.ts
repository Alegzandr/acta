/**
 * When trashed records leave the trash (data.md 11, request 30; ADR 0006).
 *
 * `trash_dates` holds the date shown for each trashed record. The app's daily
 * maintenance (`maintenance.ts`) gives the missing ones, moves those the user had no time to see,
 * and deletes for good what is due, in one transaction. A container goes at
 * the latest date at or under it, and never while something live is under it.
 * An undone import (ADR 0020, 5) is a container too, dated from its undo.
 * A contact deleted on its own has a date only while nothing names it.
 */
import { notFound } from "../error.ts";
import { type Leaves, type RecordKind, type RecordRef, refId, type TrashRef } from "../model.ts";
import { MS_PER_DAY } from "../time.ts";
import type { Store } from "./store.ts";
import {
  ALL_KINDS,
  CONTACT_UNNAMED,
  cascade,
  deletedAlone,
  KINDS,
  namedOutside,
  rowsUnder,
  sameRef,
  trashedAbove,
  waiting,
} from "./trash-rows.ts";

export const TRASH_RETENTION_MS = 30 * MS_PER_DAY;
/** The least time between giving or moving a date and that date. */
export const TRASH_NOTICE_MS = 7 * MS_PER_DAY;
/** Two maintenances further apart than this leave a notice: Acta may not have been opened in between. */
const GAP_MS = 2 * MS_PER_DAY;
/** The kind as `trash_dates` names it, which the Rust app wrote too. */
export const dateKind = (kind: TrashRef["kind"]) => (kind === "vaultEntry" ? "vault_entry" : kind);

/** SQL: contact `x` may have a date. */
const DATED_CONTACT = `${deletedAlone("contact")} AND ${CONTACT_UNNAMED}`;
type Dated = RecordKind | "import";
const DATED: readonly Dated[] = [...ALL_KINDS, "import"];
const mayHaveDate = (kind: Dated) =>
  kind === "contact" ? DATED_CONTACT : kind === "import" ? waiting("x.uuid") : "TRUE";
/** SQL: what a date of this kind is about. An import counts as deleted when it was undone. */
const datedRows = (kind: Dated) =>
  kind === "import"
    ? "(SELECT id, uuid, undone_at AS deleted_at FROM imports WHERE undone_at IS NOT NULL)"
    : KINDS[kind].table;

/**
 * SQL, with `n.now`: the date `x` gets if it is given one now. 30 days after
 * its delete, or from now when that is past; 7 to 30 days from now. A
 * contact's 30 days start when a maintenance first sees that nothing names it.
 */
const freshDate = (kind: Dated) =>
  kind === "contact"
    ? `n.now + ${TRASH_RETENTION_MS}`
    : `min(n.now + ${TRASH_RETENTION_MS}, max(n.now + ${TRASH_NOTICE_MS}, x.deleted_at + ${TRASH_RETENTION_MS}
         + CASE WHEN x.deleted_at + ${TRASH_RETENTION_MS} > n.now THEN 0 ELSE n.now - x.deleted_at END))`;

/** SQL: the date shown for `x`, with its line `d` of `trash_dates` if it is about this delete. */
const shownDate = (kind: Dated) =>
  `CASE WHEN d.deleted_at IS x.deleted_at THEN min(d.purge_on, n.now + ${TRASH_RETENTION_MS}) ELSE ${freshDate(kind)} END`;

/** Drops the dates of records restored, deleted again or gone, and of contacts that may not have one. */
export function dropStale(store: Store): void {
  for (const kind of DATED) {
    store.run(
      `DELETE FROM trash_dates WHERE kind = ? AND NOT EXISTS (
         SELECT 1 FROM ${datedRows(kind)} x WHERE x.id = trash_dates.record_id
           AND x.deleted_at = trash_dates.deleted_at AND ${mayHaveDate(kind)})`,
      dateKind(kind),
    );
  }
}

/** A date for every trashed record, and a notice after a gap. */
export function assign(store: Store, now: number, last: number | null, restored: boolean): void {
  dropStale(store);
  for (const kind of DATED) {
    store.run(
      `INSERT OR IGNORE INTO trash_dates (kind, record_id, deleted_at, purge_on)
       SELECT ?, x.id, x.deleted_at, ${freshDate(kind)} FROM ${datedRows(kind)} x, (SELECT ? AS now) n
       WHERE x.deleted_at IS NOT NULL AND ${mayHaveDate(kind)}`,
      dateKind(kind),
      now,
    );
  }
  if (restored) store.run("UPDATE trash_dates SET noticed = 0");
  const gap = restored || (last !== null && (last > now || now - last > GAP_MS));
  if (gap) {
    // A wrong clock may have cut a date short: never earlier than 30 days after
    // the delete. A delete in the future (another computer's clock) keeps its
    // date, or it would move at every gap.
    store.run(
      "UPDATE trash_dates SET purge_on = max(purge_on, deleted_at + ?) WHERE deleted_at <= ?",
      TRASH_RETENTION_MS,
      now,
    );
  }
  // Cut short here (the clock was set back), it is not the date that was
  // announced: it gets its notice again.
  const latest = now + TRASH_RETENTION_MS;
  store.run("UPDATE trash_dates SET purge_on = ?, noticed = 0 WHERE purge_on > ?", latest, latest);
  if (gap) {
    const soonest = now + TRASH_NOTICE_MS;
    store.run("UPDATE trash_dates SET purge_on = ?, noticed = 1 WHERE noticed = 0 AND purge_on < ?", soonest, soonest);
  }
}

/** When `record`, a row of the trash, goes. */
export function leaves(store: Store, record: TrashRef, now: number): Leaves {
  if (record.kind === "contact") return contactLeaves(store, record, now);
  // What goes with it may be part of an undone import, which shows one date
  // for the whole: it waits for that one too, and for what that one holds.
  // Each once: two can hold a part of each other.
  const all = [record];
  let at: number | null = null;
  for (const one of all) {
    const own = ownDate(store, one, now);
    if (own === "holdsLive") return { kind: own };
    if (own !== null) at = Math.max(at ?? 0, own);
    all.push(...importsUnder(store, one).filter((found) => !all.some((known) => sameRef(known, found))));
  }
  if (at === null) throw notFound(refId(record));
  return { kind: "on", at };
}

/** The undone imports that records under a row went with. */
function importsUnder(store: Store, record: TrashRef): TrashRef[] {
  if (store.value("SELECT 1 FROM imports WHERE undone_at IS NOT NULL LIMIT 1") === undefined) return [];
  const ids = cascade(record).flatMap(({ table, where, params }) =>
    store.all<{ id: number }>(
      `SELECT id FROM imports WHERE undone_at IS NOT NULL AND uuid IN (SELECT deleted_batch FROM ${table} WHERE ${where})`,
      ...params,
    ),
  );
  return [...new Set(ids.map(({ id }) => id))].map((id) => ({ kind: "import", id }));
}

/** The latest date of a row and what is under it, without the imports those went with. */
function ownDate(store: Store, record: TrashRef, now: number): number | "holdsLive" | null {
  let at: number | null = null;
  if (record.kind === "import") {
    // Its own: what it holds may be contacts alone, which have none.
    at =
      store.value<number>(
        `SELECT ${shownDate("import")} FROM ${datedRows("import")} x JOIN (SELECT ? AS now) n
         LEFT JOIN trash_dates d ON d.kind = 'import' AND d.record_id = x.id WHERE x.id = ?`,
        now,
        record.id,
      ) ?? null;
  }
  for (const { kind, table, where, params } of cascade(record)) {
    // A contact that has no date of its own holds nothing back.
    const row = store.get<{ live: number; date: number | null }>(
      `SELECT count(*) FILTER (WHERE x.deleted_at IS NULL) AS live,
              max(CASE WHEN x.deleted_at IS NOT NULL AND ${mayHaveDate(kind)} THEN ${shownDate(kind)} END) AS date
       FROM (SELECT * FROM ${table} WHERE ${where}) x JOIN (SELECT ? AS now) n
       LEFT JOIN trash_dates d ON d.kind = ? AND d.record_id = x.id`,
      ...params,
      now,
      dateKind(kind),
    );
    if (row && row.live > 0) return "holdsLive";
    if (row?.date != null) at = Math.max(at ?? 0, row.date);
  }
  return at;
}

function contactLeaves(store: Store, record: RecordRef, now: number): Leaves {
  const by = namedOutside(store, record.id);
  if (by === 0) {
    const at = store.value<number>(
      `SELECT ${shownDate("contact")} FROM contacts x JOIN (SELECT ? AS now) n
       LEFT JOIN trash_dates d ON d.kind = 'contact' AND d.record_id = x.id WHERE x.id = ?`,
      now,
      record.id,
    );
    if (at === undefined) throw notFound(refId(record));
    return { kind: "on", at };
  }
  // Named only by what goes with its project or epic: it goes with it.
  for (const above of trashedAbove(store, record)) {
    if (namedOutside(store, record.id, rowsUnder(store, [above])) > 0) continue;
    const with_ = leaves(store, above, now);
    if (with_.kind === "on") return with_;
  }
  return { kind: "named", by };
}

/**
 * Drops the dates at and under `container` that leave less than the notice:
 * they came close unseen, while something held them. The next maintenance
 * gives new ones.
 */
export function forgetNearDates(store: Store, container: RecordRef, now: number): void {
  for (const { kind, table, where, params } of cascade(container)) {
    store.run(
      `DELETE FROM trash_dates WHERE kind = ? AND purge_on < ? AND record_id IN (SELECT id FROM ${table} WHERE ${where})`,
      dateKind(kind),
      now + TRASH_NOTICE_MS,
      ...params,
    );
  }
}
