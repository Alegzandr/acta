/**
 * Attached files (ADR 0012). A file is stored first (`stage`), then given its
 * row on a note, an entry, a topic or an epic (`attach`): what is added to a
 * note not saved yet is already safe, and an unused content goes by itself.
 */
import { ActaError, invalid, notFound } from "../error.ts";
import { cleanName, describe, kindOf } from "../files.ts";
import {
  type Attachment,
  type AttachmentVersion,
  type AttachOwner,
  type Author,
  type FileKind,
  refId,
  shortId,
} from "../model.ts";
import { newUuid } from "../time.ts";
import { blobId, hashOf, putBlob, readBlob } from "./blobs.ts";
import { STAMP_COLS } from "./rows.ts";
import type { SqlValue, Store } from "./store.ts";
import { batch } from "./trash-rows.ts";

const MAX_FILES_PER_OWNER = 20;
const MAX_THUMBNAIL_BYTES = 512 * 1024;
const MAX_THUMBNAIL_SIDE = 256;

const COLUMN = { note: "note_id", entry: "entry_id", topic: "topic_id", epic: "epic_id" } as const;

const PROJECT = {
  note: "SELECT project_id FROM notes WHERE id = ? AND deleted_at IS NULL",
  entry: `SELECT t.project_id FROM entries x JOIN topics t ON t.id = x.topic_id
          WHERE x.id = ? AND x.deleted_at IS NULL`,
  topic: "SELECT project_id FROM topics WHERE id = ? AND deleted_at IS NULL",
  epic: "SELECT project_id FROM epics WHERE id = ? AND deleted_at IS NULL",
} as const;

function ownerProject(store: Store, owner: AttachOwner): number {
  if (!Object.hasOwn(PROJECT, owner.kind)) throw invalid("files go on a note, an entry, a topic or an epic");
  const projectId = store.value<number>(PROJECT[owner.kind], owner.id);
  if (projectId === undefined) throw notFound(refId(owner));
  return projectId;
}

/** The end of the owner's strip. */
const nextPosition = (store: Store, { kind, id }: AttachOwner) =>
  store.value<number>(`SELECT coalesce(max(position), 0) + 1 FROM attachments WHERE ${COLUMN[kind]} = ?`, id) as number;

function move(store: Store, ids: readonly number[], to: AttachOwner, fromNote: number | null, author: Author): void {
  if (ids.length === 0) return;
  const projectId = ownerProject(store, to);
  for (const id of ids) {
    store.run(
      `UPDATE attachments SET note_id = ?, entry_id = ?, topic_id = ?, epic_id = ?, project_id = ?, position = ?,
              moved_from_note_id = ?, updated_at = ?, updated_by = ? WHERE id = ? AND deleted_at IS NULL`,
      to.kind === "note" ? to.id : null,
      to.kind === "entry" ? to.id : null,
      to.kind === "topic" ? to.id : null,
      to.kind === "epic" ? to.id : null,
      projectId,
      nextPosition(store, to),
      fromNote,
      Date.now(),
      author,
      id,
    );
  }
}

const idsOf = (store: Store, where: string, noteId: number) =>
  store
    .all<{ id: number }>(`SELECT id FROM attachments x WHERE ${where} ORDER BY position, id`, noteId)
    .map((row) => row.id);

/** Filing: the files of each note go to `to`, which remembers the note. Only inside a `write`. */
export function carryFromNotes(store: Store, notes: readonly number[], to: AttachOwner, author: Author): void {
  for (const note of notes) move(store, idsOf(store, "note_id = ? AND deleted_at IS NULL", note), to, note, author);
}

/** SQL: file `x` went to the trash with what holds it, not on its own. */
const WENT_WITH_HOLDER = [
  ["entries", "entry_id"],
  ["topics", "topic_id"],
  ["epics", "epic_id"],
]
  .map(([table, column]) => `${batch("x")} = (SELECT ${batch("o")} FROM ${table} o WHERE o.id = x.${column})`)
  .join(" OR ");

/**
 * The undo of a filing: what came from `note` goes back to it, also out of the
 * trash when it went there with what it was filed in. Only inside a `write`.
 */
export function returnToNote(store: Store, note: number, author: Author): void {
  const ids = idsOf(store, `moved_from_note_id = ? AND (deleted_at IS NULL OR ${WENT_WITH_HOLDER})`, note);
  store.run(
    `UPDATE attachments SET deleted_at = NULL, deleted_by = NULL, deleted_batch = NULL
     WHERE deleted_at IS NOT NULL AND id IN (SELECT value FROM json_each(?))`,
    JSON.stringify(ids),
  );
  move(store, ids, { kind: "note", id: note }, null, author);
}

/** Moves files to the end of another owner's strip. */
export function moveAttachments(store: Store, ids: readonly number[], to: AttachOwner, author: Author): void {
  store.write(() => move(store, ids, to, null, author));
}

// ---- adding ----

/** A stored content that has no row yet, or no longer. */
export interface Staged {
  hash: string;
  size: number;
  kind: FileKind;
  pixels: Attachment["pixels"];
}

/** Stores a content ahead of its row. It is kept for an hour, or since the last `touchStaged`. */
export function stage(store: Store, bytes: Uint8Array): Staged {
  store.write(() => {
    putBlob(store, bytes);
    touchStaged(store, [hashOf(bytes)]);
  });
  const { mediaType, pixels } = describe(bytes);
  return { hash: hashOf(bytes), size: bytes.length, kind: kindOf(mediaType), pixels };
}

/** Keeps the contents an open editor still holds for another hour. Always false: nothing on screen shows it. */
export function touchStaged(store: Store, hashes: readonly string[]): false {
  store.write(() =>
    store.run(
      "UPDATE attachment_blobs SET created_at = ? WHERE hash IN (SELECT value FROM json_each(?))",
      Date.now(),
      JSON.stringify(hashes),
    ),
  );
  return false;
}

function stagedBlob(store: Store, hash: string): number {
  const id = blobId(store, hash);
  if (id === null) throw new ActaError("file_gone", "the file is no longer stored; add it again");
  return id;
}

/** Gives a stored content its row, at the end of the owner's strip. */
export function attach(
  store: Store,
  { owner, name, hash }: { owner: AttachOwner; name: string; hash: string },
  author: Author,
): Attachment {
  return store.write(() => {
    const projectId = ownerProject(store, owner);
    const column = COLUMN[owner.kind];
    const count = store.value<number>(
      `SELECT count(*) FROM attachments WHERE ${column} = ? AND deleted_at IS NULL`,
      owner.id,
    ) as number;
    if (count >= MAX_FILES_PER_OWNER) {
      throw new ActaError("too_many_files", `at most ${MAX_FILES_PER_OWNER} files on ${refId(owner)}`, {
        limit: MAX_FILES_PER_OWNER,
      });
    }
    const now = Date.now();
    const { id } = store.run(
      `INSERT INTO attachments (uuid, project_id, ${column}, blob_id, name, position, created_by, created_at,
                                updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      newUuid(now),
      projectId,
      owner.id,
      stagedBlob(store, hash),
      cleanName(name),
      nextPosition(store, owner),
      author,
      now,
      now,
      author,
    );
    return attachment(store, id);
  });
}

/**
 * Gives a file the content saved from another app; the one it had is kept as
 * a version. A file in the trash takes it too. False when nothing changed.
 */
export function replaceContent(store: Store, { id, hash }: { id: number; hash: string }, author: Author): boolean {
  return store.write(() => {
    const current = blobOf(store, id);
    const blob = stagedBlob(store, hash);
    if (blob === current) return false;
    const now = Date.now();
    store.run(
      "INSERT INTO attachment_versions (attachment_id, blob_id, replaced_at, replaced_by) VALUES (?, ?, ?, ?)",
      id,
      current,
      now,
      author,
    );
    store.run("UPDATE attachments SET blob_id = ?, updated_at = ?, updated_by = ? WHERE id = ?", blob, now, author, id);
    return true;
  });
}

// ---- reading ----

type Row = Omit<Attachment, "owner" | "kind" | "pixels" | "versioned"> & {
  versioned: 0 | 1;
  ownerKind: AttachOwner["kind"];
  ownerId: number;
  width: number | null;
  height: number | null;
};

/** The files that the end of a query selects. */
const filesOf = (store: Store, rest: string, ...params: SqlValue[]): Attachment[] =>
  store
    .all<Row>(
      `SELECT id, project_id AS projectId, name, position, moved_from_note_id AS movedFromNoteId,
              created_by AS createdBy, hash, size, mediaType, width, height, ${STAMP_COLS},
              id IN (SELECT attachment_id FROM attachment_versions) AS versioned,
              coalesce(note_id, entry_id, topic_id, epic_id) AS ownerId,
              CASE WHEN note_id IS NOT NULL THEN 'note' WHEN entry_id IS NOT NULL THEN 'entry'
                   WHEN topic_id IS NOT NULL THEN 'topic' ELSE 'epic' END AS ownerKind
       FROM attachments JOIN (SELECT id AS blobId, hash, size, media_type AS mediaType, width, height FROM attachment_blobs)
         ON blobId = blob_id ${rest}`,
      ...params,
    )
    .map(({ ownerKind, ownerId, width, height, versioned, ...row }) => ({
      ...row,
      versioned: versioned === 1,
      owner: { kind: ownerKind, id: ownerId },
      kind: kindOf(row.mediaType),
      pixels: width === null || height === null ? null : { width, height },
    }));

/** A file, live or in the trash. */
export function attachmentAny(store: Store, id: number): Attachment {
  const [found] = filesOf(store, "WHERE id = ?", id);
  if (!found) throw notFound(shortId("attachment", id));
  return found;
}

export function attachment(store: Store, id: number): Attachment {
  const found = attachmentAny(store, id);
  if (found.deletedAt !== null) throw notFound(shortId("attachment", id));
  return found;
}

/** The live files of some records, each in its own order. */
export function attachments(store: Store, owners: readonly AttachOwner[]): Attachment[] {
  return Object.entries(COLUMN).flatMap(([kind, column]) => {
    const ids = owners.filter((owner) => owner.kind === kind).map((owner) => owner.id);
    if (ids.length === 0) return [];
    return filesOf(
      store,
      `WHERE ${column} IN (SELECT value FROM json_each(?)) AND deleted_at IS NULL ORDER BY position, id`,
      JSON.stringify(ids),
    );
  });
}

/** Those of `ids` that are live files of the project. */
export const attachmentsIn = (store: Store, { projectId, ids }: { projectId: number; ids: readonly number[] }) =>
  filesOf(
    store,
    "WHERE project_id = ? AND id IN (SELECT value FROM json_each(?)) AND deleted_at IS NULL",
    projectId,
    JSON.stringify(ids),
  );

/** The live files a filing took from a note. */
export const movedFrom = (store: Store, noteId: number) =>
  filesOf(store, "WHERE moved_from_note_id = ? AND deleted_at IS NULL ORDER BY position, id", noteId);

function blobOf(store: Store, id: number): number {
  const blob = store.value<number>("SELECT blob_id FROM attachments WHERE id = ?", id);
  if (blob === undefined) throw notFound(shortId("attachment", id));
  return blob;
}

/** A live file's content, or at most its first `max` bytes. */
export function content(store: Store, { id, max }: { id: number; max?: number }): Buffer {
  attachment(store, id);
  return readBlob(store, blobOf(store, id), max);
}

/** The contents a file had, the latest first. */
export function versions(store: Store, id: number): AttachmentVersion[] {
  return store.all<AttachmentVersion>(
    `SELECT v.id, b.size, v.replaced_at AS replacedAt, v.replaced_by AS replacedBy
     FROM attachment_versions v JOIN attachment_blobs b ON b.id = v.blob_id
     WHERE v.attachment_id = ? ORDER BY v.replaced_at DESC, v.id DESC`,
    id,
  );
}

/** The file has this content, or had it in a version that is kept. */
export function hasContent(store: Store, { id, hash }: { id: number; hash: string }): boolean {
  const blob = blobId(store, hash);
  if (blob === null) return false;
  if (blobOf(store, id) === blob) return true;
  const sql = "SELECT 1 FROM attachment_versions WHERE attachment_id = ? AND blob_id = ?";
  return store.value<number>(sql, id, blob) !== undefined;
}

export function versionContent(store: Store, { id, versionId }: { id: number; versionId: number }): Buffer {
  attachment(store, id);
  const blob = store.value<number>(
    "SELECT blob_id FROM attachment_versions WHERE id = ? AND attachment_id = ?",
    versionId,
    id,
  );
  if (blob === undefined) throw notFound(`version ${versionId} of ${shortId("attachment", id)}`);
  return readBlob(store, blob);
}

/** A PNG of at most 256 pixels a side; null until the page has drawn one. */
export function thumbnail(store: Store, hash: string): Buffer | null {
  return store.value<Buffer | null>("SELECT thumbnail FROM attachment_blobs WHERE hash = ?", hash) ?? null;
}

/** Keeps a thumbnail the page drew, for a content that is an image. Always false: the page has it already. */
export function setThumbnail(store: Store, { hash, png }: { hash: string; png: Uint8Array }): false {
  const { mediaType, pixels } = describe(png);
  const small = pixels && Math.max(pixels.width, pixels.height) <= MAX_THUMBNAIL_SIDE;
  if (mediaType !== "image/png" || !small || png.length > MAX_THUMBNAIL_BYTES) {
    throw invalid(`a thumbnail is a PNG of at most ${MAX_THUMBNAIL_SIDE} pixels`);
  }
  store.write(() =>
    store.run(
      "UPDATE attachment_blobs SET thumbnail = ? WHERE hash = ? AND media_type LIKE 'image/%'",
      Buffer.from(png),
      hash,
    ),
  );
  return false;
}

export interface FileTotals {
  files: number;
  bytes: number;
}

/** What an export of a project, or of everything, would hold: each content once, the trash included. */
export function fileTotals(store: Store, projectId: number | null): FileTotals {
  return store.get<FileTotals>(
    `WITH f AS (SELECT blob_id FROM attachments WHERE ? IS NULL OR project_id = ?)
     SELECT (SELECT count(*) FROM f) AS files,
            (SELECT coalesce(sum(size), 0) FROM attachment_blobs WHERE id IN (SELECT blob_id FROM f)) AS bytes`,
    projectId,
    projectId,
  ) as FileTotals;
}

/** What files take in the database, old versions included. */
export function storedTotals(store: Store): FileTotals {
  return store.get<FileTotals>(
    `SELECT (SELECT count(*) FROM attachments) AS files,
            (SELECT coalesce(sum(size), 0) FROM attachment_blobs WHERE id IN
              (SELECT blob_id FROM attachments UNION SELECT blob_id FROM attachment_versions)) AS bytes`,
  ) as FileTotals;
}

// ---- working copies opened in another app (ADR 0012, amendment 2026-11-25) ----

export interface OpenCopy {
  /** Its folder in `<data dir>/open`. */
  dir: string;
  attachmentId: number;
  versionId: number | null;
  readOnly: boolean;
  /** Its last save back was refused: kept for the user. */
  refused: boolean;
}

/** Recorded before the copy is written, so that the next start knows its own. */
export function addOpenCopy(store: Store, copy: Omit<OpenCopy, "refused">): void {
  store.write(() =>
    store.run(
      "INSERT INTO open_copies (dir, attachment_id, version_id, read_only, created_at) VALUES (?, ?, ?, ?, ?)",
      copy.dir,
      copy.attachmentId,
      copy.versionId,
      copy.readOnly ? 1 : 0,
      Date.now(),
    ),
  );
}

/** As it is now. Its row is written again when it went, with a database put back from a snapshot. */
export function updateOpenCopy(store: Store, { dir, attachmentId, versionId, readOnly, refused }: OpenCopy): void {
  store.write(() =>
    store.run(
      `INSERT INTO open_copies (dir, attachment_id, version_id, read_only, refused, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (dir) DO UPDATE SET attachment_id = excluded.attachment_id, refused = excluded.refused`,
      dir,
      attachmentId,
      versionId,
      readOnly ? 1 : 0,
      refused ? 1 : 0,
      Date.now(),
    ),
  );
}

export function removeOpenCopy(store: Store, dir: string): void {
  store.write(() => store.run("DELETE FROM open_copies WHERE dir = ?", dir));
}

export function openCopies(store: Store): OpenCopy[] {
  return store
    .all<Omit<OpenCopy, "readOnly" | "refused"> & { readOnly: number; refused: number }>(
      `SELECT dir, attachment_id AS attachmentId, version_id AS versionId, read_only AS readOnly, refused
       FROM open_copies ORDER BY created_at, id`,
    )
    .map((row) => ({ ...row, readOnly: row.readOnly === 1, refused: row.refused === 1 }));
}
