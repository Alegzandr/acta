/**
 * The contents of files (ADR 0012): each one stored once, by its SHA-256, in
 * chunks of 1 MiB. A content nothing names yet, such as a file added to a note
 * not saved yet, is kept for an hour.
 */
import { createHash } from "node:crypto";
import { ActaError } from "../error.ts";
import { describe } from "../files.ts";
import { MS_PER_DAY } from "../time.ts";
import type { Store } from "./store.ts";

const CHUNK_BYTES = 1024 * 1024;
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
const UNNAMED_GRACE_MS = 60 * 60 * 1000;
const VERSIONS_KEPT = 10;
const VERSIONS_KEPT_MS = 30 * MS_PER_DAY;

export const hashOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export function blobId(store: Store, hash: string): number | null {
  return store.value<number>("SELECT id FROM attachment_blobs WHERE hash = ? AND complete = 1", hash) ?? null;
}

/** Stores a content, unless it is there already. Only inside a `write`. */
export function putBlob(store: Store, bytes: Uint8Array): number {
  if (bytes.length > MAX_FILE_BYTES) {
    throw new ActaError("too_large", "a file can be at most 25 MB", { size: bytes.length, limit: MAX_FILE_BYTES });
  }
  const hash = hashOf(bytes);
  const known = blobId(store, hash);
  if (known !== null) return known;
  const { mediaType, pixels } = describe(bytes);
  const { id } = store.run(
    `INSERT INTO attachment_blobs (hash, size, media_type, width, height, complete, created_at)
     VALUES (?, ?, ?, ?, ?, 1, ?)`,
    hash,
    bytes.length,
    mediaType,
    pixels?.width ?? null,
    pixels?.height ?? null,
    Date.now(),
  );
  if (store.trial) return id;
  const content = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
  for (let seq = 0; seq * CHUNK_BYTES < content.length; seq++) {
    store.run(
      "INSERT INTO attachment_chunks (blob_id, seq, data) VALUES (?, ?, ?)",
      id,
      seq,
      content.subarray(seq * CHUNK_BYTES, (seq + 1) * CHUNK_BYTES),
    );
  }
  return id;
}

/** A content chunk by chunk, so that a large one is never whole in memory. */
export function* blobChunks(store: Store, id: number): Generator<Buffer> {
  for (let seq = 0; ; seq++) {
    const data = store.value<Buffer>("SELECT data FROM attachment_chunks WHERE blob_id = ? AND seq = ?", id, seq);
    if (!data) return;
    yield data;
  }
}

/** A content, or at most its first `max` bytes. */
export function readBlob(store: Store, id: number, max = Number.POSITIVE_INFINITY): Buffer {
  const chunks: Buffer[] = [];
  let size = 0;
  for (const chunk of blobChunks(store, id)) {
    chunks.push(chunk);
    size += chunk.length;
    if (size >= max) break;
  }
  return Buffer.concat(chunks).subarray(0, Math.min(size, max));
}

/** Contents removed, and their size. */
export interface Swept {
  blobs: number;
  bytes: number;
}

const ORPHAN = `NOT EXISTS (SELECT 1 FROM attachments a WHERE a.blob_id = b.id)
  AND NOT EXISTS (SELECT 1 FROM attachment_versions v WHERE v.blob_id = b.id) AND b.created_at <= ?`;

type Orphan = { id: number; size: number };

const orphans = (store: Store, now: number) =>
  store.all<Orphan>(`SELECT id, size FROM attachment_blobs b WHERE ${ORPHAN} ORDER BY id`, now - UNNAMED_GRACE_MS);

function deleteBlobs(store: Store, blobs: readonly Orphan[]): Swept {
  const ids = JSON.stringify(blobs.map(({ id }) => id));
  store.run("DELETE FROM attachment_chunks WHERE blob_id IN (SELECT value FROM json_each(?))", ids);
  store.run("DELETE FROM attachment_blobs WHERE id IN (SELECT value FROM json_each(?))", ids);
  return { blobs: blobs.length, bytes: blobs.reduce((sum, { size }) => sum + size, 0) };
}

/** A content that a file deleted for good had, and when that file got it. */
export interface PurgedContent {
  id: number;
  since: number;
}

/**
 * Deletes the contents that no file, live or trashed, and no version names. Only inside a `write`. `purged` go however
 * new they are, unless an editor has added or kept one since: it still holds it.
 */
export function sweepBlobs(store: Store, now: number, purged: readonly PurgedContent[] = []): Swept {
  const old = orphans(store, now);
  const known = new Set(old.map(({ id }) => id));
  const recent = store
    .all<Orphan>(
      `SELECT id, size FROM attachment_blobs b
       WHERE EXISTS (SELECT 1 FROM json_each(?) p
                     WHERE p.value ->> 'id' = b.id AND p.value ->> 'since' >= b.created_at) AND ${ORPHAN}`,
      JSON.stringify(purged),
      now,
    )
    .filter(({ id }) => !known.has(id));
  return deleteBlobs(store, [...old, ...recent]);
}

/** What one transaction deletes, so that no other process waits long to write. */
const SWEEP_BYTES = MAX_FILE_BYTES;
const SWEEP_BLOBS = 500;

/** Drops old versions (the last ten of a file and those of the last 30 days stay), then unnamed contents. */
export function sweepFiles(store: Store, now: number): Swept {
  store.write(() =>
    store.run(
      `DELETE FROM attachment_versions WHERE id IN (
         SELECT id FROM (SELECT id, replaced_at, row_number() OVER (
             PARTITION BY attachment_id ORDER BY replaced_at DESC, id DESC) AS rank FROM attachment_versions)
         WHERE rank > ? AND replaced_at < ?)`,
      VERSIONS_KEPT,
      now - VERSIONS_KEPT_MS,
    ),
  );
  const swept: Swept = { blobs: 0, bytes: 0 };
  for (let left = 1; left > 0; ) {
    // Read again each time: a file may name one of them since.
    const { blobs, bytes } = store.write(() => {
      const all = orphans(store, now);
      let size = 0;
      const some = all.slice(0, SWEEP_BLOBS).filter((blob, i) => {
        size += blob.size;
        return i === 0 || size <= SWEEP_BYTES;
      });
      left = all.length - some.length;
      return some.length > 0 ? deleteBlobs(store, some) : { blobs: 0, bytes: 0 };
    });
    swept.blobs += blobs;
    swept.bytes += bytes;
  }
  return swept;
}
