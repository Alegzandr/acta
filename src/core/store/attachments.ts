/** Attached files (ADR 0012): what filing a note does with them. */
import { notFound } from "../error.ts";
import { type Author, type RecordRef, refId } from "../model.ts";
import type { Store } from "./store.ts";

/** A note, an entry, or the description of a topic or an epic. */
export type AttachOwner = RecordRef & { kind: "note" | "entry" | "topic" | "epic" };

const COLUMN = { note: "note_id", entry: "entry_id", topic: "topic_id", epic: "epic_id" } as const;

const PROJECT = {
  note: "SELECT project_id FROM notes WHERE id = ? AND deleted_at IS NULL",
  entry: `SELECT t.project_id FROM entries x JOIN topics t ON t.id = x.topic_id
          WHERE x.id = ? AND x.deleted_at IS NULL`,
  topic: "SELECT project_id FROM topics WHERE id = ? AND deleted_at IS NULL",
  epic: "SELECT project_id FROM epics WHERE id = ? AND deleted_at IS NULL",
} as const;

function move(store: Store, ids: number[], to: AttachOwner, fromNote: number | null, author: Author): void {
  if (ids.length === 0) return;
  const projectId = store.value<number>(PROJECT[to.kind], to.id);
  if (projectId === undefined) throw notFound(refId(to));
  const column = COLUMN[to.kind];
  for (const id of ids) {
    const position = store.value<number>(
      `SELECT coalesce(max(position), 0) + 1 FROM attachments WHERE ${column} = ?`,
      to.id,
    ) as number;
    store.run(
      `UPDATE attachments SET note_id = ?, entry_id = ?, topic_id = ?, epic_id = ?, project_id = ?, position = ?,
              moved_from_note_id = ?, updated_at = ?, updated_by = ? WHERE id = ? AND deleted_at IS NULL`,
      to.kind === "note" ? to.id : null,
      to.kind === "entry" ? to.id : null,
      to.kind === "topic" ? to.id : null,
      to.kind === "epic" ? to.id : null,
      projectId,
      position,
      fromNote,
      Date.now(),
      author,
      id,
    );
  }
}

const liveIds = (store: Store, column: "note_id" | "moved_from_note_id", noteId: number) =>
  store
    .all<{ id: number }>(
      `SELECT id FROM attachments WHERE ${column} = ? AND deleted_at IS NULL ORDER BY position, id`,
      noteId,
    )
    .map((row) => row.id);

/** Filing: the files of each note go to `to`, which remembers the note. Only inside a `write`. */
export function carryFromNotes(store: Store, notes: readonly number[], to: AttachOwner, author: Author): void {
  for (const note of notes) move(store, liveIds(store, "note_id", note), to, note, author);
}

/** The undo of a filing: what came from `note` goes back to it. Only inside a `write`. */
export function returnToNote(store: Store, note: number, author: Author): void {
  move(store, liveIds(store, "moved_from_note_id", note), { kind: "note", id: note }, null, author);
}
