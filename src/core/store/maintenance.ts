/**
 * The app's daily work on the database: a snapshot, then what is due leaves
 * the trash (data.md 11, request 30), then old versions of files and the
 * contents nothing names any more (ADR 0012, 4). Hooks, the CLI and the MCP
 * server never do it.
 */
import type { RecordKind, TrashRef } from "../model.ts";
import { dailyDue, type Snapshot } from "../snapshots.ts";
import { sweepFiles } from "./blobs.ts";
import { afterPurge, purge, purgeEach } from "./purge.ts";
import type { Store } from "./store.ts";
import { assign, dateKind, dropStale, leaves } from "./trash-dates.ts";
import { rank, roots } from "./trash-rows.ts";

/** In the database, so that a restored snapshot brings back its own. */
const LAST = "trash_maintenance_at";

export interface Daily {
  snapshot: Snapshot;
  trash: TrashMaintenance;
}

/**
 * Null when the day's snapshot is there already. Without a snapshot nothing
 * is deleted, so it still holds what went.
 */
export function dailyMaintenance(store: Store, now = Date.now()): Daily | null {
  if (!dailyDue(store.snapshots(), now)) return null;
  const snapshot = store.snapshot("daily");
  if (!store.writable) return { snapshot, trash: { counts: {}, failed: [] } };
  try {
    return { snapshot, trash: trashMaintenance(store, now) };
  } finally {
    // Also when the trash could not be done.
    if (sweepFiles(store, now).blobs > 0) store.reclaim();
  }
}

export interface TrashMaintenance {
  /** Rows deleted for good, by kind; kinds with none are left out. */
  counts: Partial<Record<RecordKind, number>>;
  /** What was due and could not go, and why (table names, never content). Tried again the next day. */
  failed: { record: TrashRef; why: string }[];
}

/** Dates the trash, then deletes for good what is due. */
export function trashMaintenance(store: Store, now = Date.now()): TrashMaintenance {
  const restores = store.snapshots().filter((s) => s.kind === "restore" && s.takenAt <= now);
  const done = store.write(() => {
    store.deferForeignKeys();
    const text = store.value<string>("SELECT value FROM meta WHERE key = ?", LAST);
    const last = text === undefined ? null : Number(text);
    // A restore first keeps the state it replaces: such a snapshot newer than
    // the last maintenance this database knows means that it was restored.
    const restored = last !== null && restores.some((s) => s.takenAt > last);
    assign(store, now, last, restored);

    const due: TrashRef[] = [];
    const held: TrashRef[] = [];
    for (const { record } of roots(store)) {
      const when = leaves(store, record, now);
      if (when.kind === "holdsLive") held.push(record);
      else if (when.kind === "on" && when.at <= now) due.push(record);
      else if (when.kind === "on") {
        // The date shown is a promise: a container keeps the latest one under
        // it even if what had it leaves first.
        store.run(
          "UPDATE trash_dates SET purge_on = ?, noticed = 0 WHERE kind = ? AND record_id = ? AND purge_on < ?",
          when.at,
          dateKind(record.kind),
          record.id,
          when.at,
        );
      }
    }
    // Contents first: one that cannot go does not hold the others.
    const done = purgeEach(
      store,
      due.toSorted((a, b) => rank(b) - rank(a)),
    );
    // It shows no date: once nothing live holds it, it gets one.
    for (const { kind, id } of held) {
      store.run("DELETE FROM trash_dates WHERE kind = ? AND record_id = ?", dateKind(kind), id);
    }
    if (Object.keys(done.counts).length > 0) dropStale(store);
    store.run(
      "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
      LAST,
      String(now),
    );
    return done;
  });
  if (Object.keys(done.counts).length > 0) afterPurge(store);
  return done;
}

export interface Erased {
  /** False: nothing of what was chosen could go, so the snapshots were not touched. */
  purged: boolean;
  /** The older snapshots: gone, or all kept as a new one could not be made. */
  snapshots: "gone" | "kept";
  /** Those that another program holds. */
  left: number;
}

/** Deletes `records` for good, then the snapshots that still hold them. Without records, only the snapshots. */
export function eraseSnapshots(store: Store, records: readonly TrashRef[]): Erased {
  if (records.length > 0 && purge(store, records).skipped.length >= records.length) {
    return { purged: false, snapshots: "kept", left: 0 };
  }
  try {
    return { purged: true, snapshots: "gone", left: store.renewSnapshots() };
  } catch {
    // A full disk, most often. What was purged is gone all the same.
    return { purged: true, snapshots: "kept", left: 0 };
  }
}
