/** Timeline entries and the notes inbox. */
import { invalid, notFound } from "../error.ts";
import {
  type Author,
  clampPage,
  type Entry,
  type EntryKind,
  type EventKind,
  type Note,
  type Page,
  type PageRequest,
  type Status,
  shortId,
} from "../model.ts";
import { newUuid } from "../time.ts";
import { project, topic, updateTopic } from "./records.ts";
import { contactRef, type ReportRow, reportContactCols, STAMP_COLS } from "./rows.ts";
import { required, type Store } from "./store.ts";

const EVENTS: ReadonlySet<string> = new Set([
  "created",
  "status",
  "moved",
  "state",
  "restored",
  "edited",
  "due",
  "report",
  "reported",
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

export interface NewEntry {
  topicId: number;
  kind: Exclude<EntryKind, "system">;
  text: string;
  state?: string;
  status?: Status;
}

/** Appends an entry, with an optional state and status in the same commit. */
export function log(store: Store, input: NewEntry, author: Author): Entry {
  if ((input.kind as EntryKind) === "system") throw invalid("system entries are written by Acta");
  const text = required("text", input.text);
  return store.write(() => {
    topic(store, input.topicId);
    const now = Date.now();
    const { id } = store.run(
      `INSERT INTO entries (uuid, topic_id, seq, kind, author, text, created_at, updated_at, updated_by)
       SELECT ?, ?, coalesce(max(seq), 0) + 1, ?, ?, ?, ?, ?, ? FROM entries WHERE topic_id = ?`,
      newUuid(now),
      input.topicId,
      input.kind,
      author,
      text,
      now,
      now,
      author,
      input.topicId,
    );
    // The topic's Updated follows its timeline, also with nothing to change.
    const { state, status } = input;
    updateTopic(
      store,
      input.topicId,
      { ...(state !== undefined && { state }), ...(status && { status }) },
      author,
    );
    return entry(store, id);
  });
}

export function entry(store: Store, id: number): Entry {
  const row = store.get<EntryRow>(
    `SELECT ${ENTRY_COLS} FROM entries WHERE id = ? AND deleted_at IS NULL`,
    id,
  );
  if (!row) throw notFound(shortId("entry", id));
  return entryOf(row);
}

export interface EntryFilter {
  /** None: every kind, `system` only with `includeSystem`. */
  kinds?: EntryKind[];
  includeSystem?: boolean;
}

/** A page of a topic's timeline, newest first. */
export function entries(
  store: Store,
  topicId: number,
  filter: EntryFilter = {},
  page?: PageRequest,
): Page<Entry> {
  const { offset, limit } = clampPage(page);
  const kinds = filter.kinds ?? [];
  const where =
    kinds.length > 0
      ? `kind IN (${kinds.map(() => "?").join(", ")})`
      : filter.includeSystem
        ? "TRUE"
        : "kind <> 'system'";
  const from = `FROM entries WHERE topic_id = ? AND deleted_at IS NULL AND ${where}`;
  return {
    items: store
      .all<EntryRow>(
        `SELECT ${ENTRY_COLS} ${from} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
        topicId,
        ...kinds,
        limit,
        offset,
      )
      .map(entryOf),
    total: store.value<number>(`SELECT count(*) ${from}`, topicId, ...kinds) ?? 0,
    offset,
  };
}

// ---- notes ----

export function addNote(store: Store, input: { projectId: number; text: string }, author: Author): number {
  const text = required("text", input.text);
  return store.write(() => {
    project(store, input.projectId);
    const now = Date.now();
    return store.run(
      `INSERT INTO notes (uuid, project_id, text, author, created_at, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      newUuid(now),
      input.projectId,
      text,
      author,
      now,
      now,
      author,
    ).id;
  });
}

type NoteRow = Omit<Note, "reportTo"> & Pick<ReportRow, "reportId" | "reportName" | "reportTrashed">;

/** The project's notes not yet filed, newest first. */
export function inbox(store: Store, projectId: number, page?: PageRequest): Page<Note> {
  const { offset, limit } = clampPage(page);
  const from = "FROM notes WHERE project_id = ? AND deleted_at IS NULL AND filed_at IS NULL";
  const rows = store.all<NoteRow>(
    `SELECT id, project_id AS projectId, text, author, filed_topic_id AS filedTopicId, filed_epic_id AS filedEpicId,
            filed_at AS filedAt, filed_by AS filedBy, answers AS answersId, filed_question_id AS filedQuestionId,
            ${reportContactCols("notes")}, ${STAMP_COLS}
     ${from} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
    projectId,
    limit,
    offset,
  );
  return {
    items: rows.map(({ reportId, reportName, reportTrashed, ...rest }) => ({
      ...rest,
      reportTo: contactRef({ reportId, reportName, reportTrashed }),
    })),
    total: store.value<number>(`SELECT count(*) ${from}`, projectId) ?? 0,
    offset,
  };
}
