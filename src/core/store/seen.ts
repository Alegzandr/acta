/**
 * Read markers (docs/design/data.md, request 1): when this installation last
 * showed a record, for the dot on what Claude Code changed since. Never
 * exported, and never a write to the record.
 */
import type { Owner, RecordRef } from "../model.ts";
import { unseenImports } from "./imports-page.ts";
import { type OwnerRow, ownerOf } from "./owners.ts";
import type { Store } from "./store.ts";

/** Questions and contacts keep theirs apart: a check fixes the kinds of the first table. */
const MARKERS = {
  topic: { markers: "read_markers", table: "topics" },
  kb: { markers: "read_markers", table: "kb_entries" },
  question: { markers: "record_markers", table: "questions" },
  contact: { markers: "record_markers", table: "contacts" },
} as const;
type Marked = keyof typeof MARKERS;

/** Returns whether a marker was written: showing a page that is up to date costs no commit. */
export function markSeen(store: Store, { kind, id }: RecordRef): boolean {
  if (!Object.hasOwn(MARKERS, kind)) return false;
  const { markers, table } = MARKERS[kind as Marked];
  const upToDate = store.value(
    `SELECT 1 FROM ${markers} m JOIN ${table} x ON x.id = m.record_id
     WHERE m.kind = ? AND m.record_id = ? AND m.last_seen_at >= x.updated_at`,
    kind,
    id,
  );
  if (upToDate !== undefined) return false;
  return store.write(() => {
    const { changes } = store.run(
      `INSERT INTO ${markers} (kind, record_id, last_seen_at)
       SELECT ?, id, max(updated_at, ?) FROM ${table} WHERE id = ?
       ON CONFLICT (kind, record_id) DO UPDATE SET last_seen_at = excluded.last_seen_at`,
      kind,
      Date.now(),
      id,
    );
    return changes > 0;
  });
}

/** When this installation last showed a record; null when it never did. */
export function seenAt(store: Store, { kind, id }: RecordRef): number | null {
  if (!Object.hasOwn(MARKERS, kind)) return null;
  const { markers } = MARKERS[kind as Marked];
  return store.value<number>(`SELECT last_seen_at FROM ${markers} WHERE kind = ? AND record_id = ?`, kind, id) ?? null;
}

/** An import is the person's own act: what it wrote does not show as new. Only inside a `write`. */
export function seenOnImport(store: Store, kind: Marked, id: number, at: number): void {
  store.run(
    `INSERT INTO ${MARKERS[kind].markers} (kind, record_id, last_seen_at) VALUES (?, ?, ?)
     ON CONFLICT (kind, record_id) DO UPDATE SET last_seen_at = max(last_seen_at, excluded.last_seen_at)`,
    kind,
    id,
    at,
  );
}

/** Live records Claude Code wrote last, which this installation has not shown since. */
function unreadRows<Row>(store: Store, kind: Marked, cols: string, only = ""): Row[] {
  const { markers, table } = MARKERS[kind];
  return store.all<Row>(
    `SELECT ${cols} FROM ${table} x LEFT JOIN ${markers} m ON m.kind = '${kind}' AND m.record_id = x.id
     WHERE x.deleted_at IS NULL AND x.updated_by = 'claude' ${only}
       AND (m.last_seen_at IS NULL OR x.updated_at > m.last_seen_at) ORDER BY x.id`,
  );
}

export interface Unread {
  topics: number[];
  /** With its project, for the Knowledge row of the tree. */
  kb: { id: number; projectId: number }[];
  questions: { id: number; owner: Owner }[];
  contacts: number[];
  /** Imports by Claude Code not shown since they were written. */
  imports: { id: number; projectId: number }[];
}

export const unread = (store: Store): Unread => ({
  topics: unreadRows<{ id: number }>(store, "topic", "x.id").map((row) => row.id),
  kb: unreadRows(store, "kb", "x.id, x.project_id AS projectId", "AND x.state = 'live'"),
  questions: unreadRows<{ id: number } & OwnerRow>(
    store,
    "question",
    "x.id, x.project_id AS projectId, x.epic_id AS epicId, x.topic_id AS topicId",
  ).map(({ id, ...owner }) => ({ id, owner: ownerOf(owner) })),
  contacts: unreadRows<{ id: number }>(store, "contact", "x.id").map((row) => row.id),
  imports: unseenImports(store),
});
