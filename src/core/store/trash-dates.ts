/**
 * When trashed records leave the trash (data.md 11, request 30; ADR 0006).
 *
 * `trash_dates` holds the date shown for each trashed record. The app's daily
 * maintenance (`maintenance.ts`) gives the missing ones, moves those the user had no time to see,
 * and deletes for good what is due, in one transaction. A container goes at
 * the latest date at or under it, and never while something live is under it.
 * A contact deleted on its own has a date only while nothing names it.
 */
import { notFound } from "../error.ts";
import { type Leaves, type RecordKind, type RecordRef, refId } from "../model.ts";
import { MS_PER_DAY } from "../time.ts";
import type { Store } from "./store.ts";
import {
  ALL_KINDS,
  cascade,
  deletedAlone,
  KINDS,
  NAMING,
  namedOutside,
  rowsUnder,
  trashedAbove,
} from "./trash-rows.ts";

export const TRASH_RETENTION_MS = 30 * MS_PER_DAY;
/** The least time between giving or moving a date and that date. */
export const TRASH_NOTICE_MS = 7 * MS_PER_DAY;
/** Two maintenances further apart than this leave a notice: Acta may not have been opened in between. */
const GAP_MS = 2 * MS_PER_DAY;
/** The kind as `trash_dates` names it, which the Rust app wrote too. */
export const dateKind = (kind: RecordKind) => (kind === "vaultEntry" ? "vault_entry" : kind);

/** SQL: contact `x` may have a date. */
const DATED_CONTACT = [
  deletedAlone("contact"),
  ...NAMING.map(([table, column]) => `NOT EXISTS (SELECT 1 FROM ${table} WHERE ${column} = x.id)`),
].join(" AND ");
const mayHaveDate = (kind: RecordKind) => (kind === "contact" ? DATED_CONTACT : "TRUE");

/**
 * SQL, with `n.now`: the date `x` gets if it is given one now. 30 days after
 * its delete, or from now when that is past; 7 to 30 days from now. A
 * contact's 30 days start when a maintenance first sees that nothing names it.
 */
const freshDate = (kind: RecordKind) =>
  kind === "contact"
    ? `n.now + ${TRASH_RETENTION_MS}`
    : `min(n.now + ${TRASH_RETENTION_MS}, max(n.now + ${TRASH_NOTICE_MS}, x.deleted_at + ${TRASH_RETENTION_MS}
         + CASE WHEN x.deleted_at + ${TRASH_RETENTION_MS} > n.now THEN 0 ELSE n.now - x.deleted_at END))`;

/** SQL: the date shown for `x`, with its line `d` of `trash_dates` if it is about this delete. */
const shownDate = (kind: RecordKind) =>
  `CASE WHEN d.deleted_at IS x.deleted_at THEN min(d.purge_on, n.now + ${TRASH_RETENTION_MS}) ELSE ${freshDate(kind)} END`;

/** Drops the dates of records restored, deleted again or gone, and of contacts that may not have one. */
export function dropStale(store: Store): void {
  for (const kind of ALL_KINDS) {
    store.run(
      `DELETE FROM trash_dates WHERE kind = ? AND NOT EXISTS (
         SELECT 1 FROM ${KINDS[kind].table} x WHERE x.id = trash_dates.record_id
           AND x.deleted_at = trash_dates.deleted_at AND ${mayHaveDate(kind)})`,
      dateKind(kind),
    );
  }
}

/** A date for every trashed record, and a notice after a gap. */
export function assign(store: Store, now: number, last: number | null, restored: boolean): void {
  dropStale(store);
  for (const kind of ALL_KINDS) {
    store.run(
      `INSERT OR IGNORE INTO trash_dates (kind, record_id, deleted_at, purge_on)
       SELECT ?, x.id, x.deleted_at, ${freshDate(kind)} FROM ${KINDS[kind].table} x, (SELECT ? AS now) n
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
export function leaves(store: Store, record: RecordRef, now: number): Leaves {
  if (record.kind === "contact") return contactLeaves(store, record, now);
  let at: number | null = null;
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
    if (row && row.live > 0) return { kind: "holdsLive" };
    if (row?.date != null) at = Math.max(at ?? 0, row.date);
  }
  if (at === null) throw notFound(refId(record));
  return { kind: "on", at };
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
