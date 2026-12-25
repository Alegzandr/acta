/** The timeline of a topic: what was logged, and what Acta recorded. */
import { invalid, notFound, oneOf } from "../error.ts";
import {
  type Author,
  clampPage,
  type Entry,
  type EntryKind,
  type EventKind,
  type Page,
  type PageRequest,
  type Status,
  shortId,
} from "../model.ts";
import { newUuid } from "../time.ts";
import { touch } from "./owners.ts";
import { topic, updateTopic } from "./records.ts";
import { STAMP_COLS } from "./rows.ts";
import { required, type SqlValue, type Store } from "./store.ts";

const EVENTS: ReadonlySet<string> = new Set([
  "created",
  "status",
  "moved",
  "state",
  "restored",
  "edited",
  "due",
  "priority",
  "report",
  "reported",
  "import_created",
  "import_updated",
]);

type EntryRow = Omit<Entry, "event"> & { eventKind: string | null; old: string | null; new: string | null };

const ENTRY_COLS = `id, topic_id AS topicId, seq, kind, author, text, event AS eventKind,
  old_value AS old, new_value AS new, ${STAMP_COLS}`;

function entryOf({ eventKind, old, new: to, ...rest }: EntryRow): Entry {
  const kind = eventKind !== null && EVENTS.has(eventKind) ? (eventKind as EventKind) : "unknown";
  return { ...rest, event: eventKind === null ? null : { kind, old, new: to } };
}

/** Acta's own record of a change. Only inside a `write`. */
export function systemEvent(
  store: Store,
  topicId: number,
  event: { kind: EventKind; old: string | null; new: string | null },
  author: Author,
  now: number,
): void {
  store.run(
    `INSERT INTO entries (uuid, topic_id, kind, author, text, event, old_value, new_value, created_at, updated_at, updated_by)
     VALUES (?, ?, 'system', ?, '', ?, ?, ?, ?, ?, ?)`,
    newUuid(now),
    topicId,
    author,
    event.kind,
    event.old,
    event.new,
    now,
    now,
    author,
  );
}

const KINDS = ["progress", "decision", "discussion"] as const;
type LoggedKind = (typeof KINDS)[number];

function loggedKind(kind: EntryKind): LoggedKind {
  if (kind === "system") throw invalid("system entries are written by Acta");
  return oneOf("kind", kind, KINDS);
}

export interface NewEntry {
  topicId: number;
  kind: LoggedKind;
  text: string;
  state?: string;
  status?: Status;
}

/** Appends an entry, with an optional state and status in the same commit. */
export function log(store: Store, input: NewEntry, author: Author): Entry {
  const kind = loggedKind(input.kind);
  const text = required("text", input.text);
  return store.write(() => {
    topic(store, input.topicId);
    const now = Date.now();
    const { id } = store.run(
      `INSERT INTO entries (uuid, topic_id, seq, kind, author, text, created_at, updated_at, updated_by)
       SELECT ?, ?, coalesce(max(seq), 0) + 1, ?, ?, ?, ?, ?, ? FROM entries WHERE topic_id = ?`,
      newUuid(now),
      input.topicId,
      kind,
      author,
      text,
      now,
      now,
      author,
      input.topicId,
    );
    // The topic's Updated follows its timeline, also with nothing to change.
    const { state, status } = input;
    updateTopic(store, input.topicId, { ...(state !== undefined && { state }), ...(status && { status }) }, author);
    return entry(store, id);
  });
}

export function entry(store: Store, id: number): Entry {
  const row = store.get<EntryRow>(`SELECT ${ENTRY_COLS} FROM entries WHERE id = ? AND deleted_at IS NULL`, id);
  if (!row) throw notFound(shortId("entry", id));
  return entryOf(row);
}

/** The entry `T-42#14`. */
export function entryBySeq(store: Store, topicId: number, seq: number): Entry {
  const row = store.get<EntryRow>(
    `SELECT ${ENTRY_COLS} FROM entries WHERE topic_id = ? AND seq = ? AND deleted_at IS NULL ORDER BY id LIMIT 1`,
    topicId,
    seq,
  );
  if (!row) throw notFound(`${shortId("topic", topicId)}#${seq}`);
  return entryOf(row);
}

export interface EntryEdit {
  id: number;
  kind: LoggedKind;
  text: string;
}

/** Edits an entry in place. The timeline keeps what it said, in an `edited` event. */
export function updateEntry(store: Store, input: EntryEdit, author: Author): void {
  const kind = loggedKind(input.kind);
  const text = required("text", input.text);
  store.write(() => {
    const cur = entry(store, input.id);
    loggedKind(cur.kind);
    if (cur.text === text && cur.kind === kind) return;
    const now = Date.now();
    store.run(
      "UPDATE entries SET text = ?, kind = ?, updated_at = ?, updated_by = ? WHERE id = ?",
      text,
      kind,
      now,
      author,
      cur.id,
    );
    const old = JSON.stringify({ kind: cur.kind, text: cur.text });
    const seq = cur.seq === null ? null : String(cur.seq);
    systemEvent(store, cur.topicId, { kind: "edited", old, new: seq }, author, now);
    touch(store, { level: "topic", id: cur.topicId }, author, now);
  });
}

export interface EntryFilter {
  /** None: every kind, `system` only with `includeSystem`. */
  kinds?: EntryKind[];
  includeSystem?: boolean;
  /** Only those older than this number. */
  beforeSeq?: number;
}

/** A page of a topic's timeline, newest first. */
export function entries(store: Store, topicId: number, filter: EntryFilter = {}, page?: PageRequest): Page<Entry> {
  const { offset, limit } = clampPage(page);
  const kinds = filter.kinds ?? [];
  const where =
    kinds.length > 0
      ? `kind IN (${kinds.map(() => "?").join(", ")})`
      : filter.includeSystem
        ? "TRUE"
        : "kind <> 'system'";
  const params: SqlValue[] = [topicId, ...kinds];
  if (filter.beforeSeq !== undefined) params.push(filter.beforeSeq);
  const older = filter.beforeSeq === undefined ? "" : "AND seq < ?";
  const from = `FROM entries WHERE topic_id = ? AND deleted_at IS NULL AND ${where} ${older}`;
  return {
    items: store
      .all<EntryRow>(
        `SELECT ${ENTRY_COLS} ${from} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
        ...params,
        limit,
        offset,
      )
      .map(entryOf),
    total: store.value<number>(`SELECT count(*) ${from}`, ...params) ?? 0,
    offset,
  };
}
