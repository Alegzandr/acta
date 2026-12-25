/**
 * Backups (ADR 0006, amended 2026-11-22): the document of `format.ts` as JSON
 * in an age file, under a passphrase the person chooses. The only way data
 * leaves Acta and comes back, and any age program opens it without Acta.
 *
 * Both ways the contents of files go through a piece at a time, and the rest
 * of the app keeps answering meanwhile. The passphrase is the caller's to wipe.
 */
import { createHash, type Hash, randomBytes } from "node:crypto";
import fs from "node:fs";
import type { FileHandle } from "node:fs/promises";
import path from "node:path";
import { setImmediate } from "node:timers/promises";
import { AGE_MAGIC, AgeError, AgeWriter, decryptStream, MAX_LOG_N, type Source, workFactor } from "../age.ts";
import { ActaError, invalid, vaultError } from "../error.ts";
import { shortId } from "../model.ts";
import { blobChunks, blobId } from "../store/blobs.ts";
import type { Store } from "../store/store.ts";
import { PASSPHRASE_MIN } from "../strength.ts";
import { checkFilesFit } from "./export.ts";
import { documentRow, type ExportFile, MAX_DOCUMENT_BYTES, type XBlob } from "./format.ts";
import { DocumentScanner } from "./scan.ts";

export const BACKUP_EXTENSION = "acta-backup";

/** N = 2^18: 256 MiB, and about a second on a recent computer. */
const LOG_N = 18;
/** What is done between two turns of the event loop. */
const STEP = 1024 * 1024;

// ---- when a backup was last made ----

const LAST_EXPORT = "last_export_at";

export const lastExportAt = (store: Store): number | null =>
  Number(store.value<string>("SELECT value FROM meta WHERE key = ?", LAST_EXPORT)) || null;

export const recordExport = (store: Store, now = Date.now()) =>
  store.write(() => {
    store.run(
      "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
      ...[LAST_EXPORT, String(now)],
    );
  });

// ---- writing ----

/** A content in base64. 1 MiB is no multiple of 3: what is left over goes with the next chunk. */
function* base64(chunks: Iterable<Buffer>): Generator<string> {
  let rest = Buffer.alloc(0);
  for (const chunk of chunks) {
    const bytes = Buffer.concat([rest, chunk]);
    const whole = bytes.length - (bytes.length % 3);
    yield bytes.toString("base64", 0, whole);
    rest = bytes.subarray(whole);
  }
  yield rest.toString("base64");
}

/** Trying again would not help: the person deletes the file, or makes the backup without files. */
function damagedFile(store: Store, blob: number): ActaError {
  const file = shortId("attachment", store.value<number>("SELECT id FROM attachments WHERE blob_id = ?", blob) ?? 0);
  return new ActaError("damaged", `the stored content of ${file} is damaged; delete it, or leave the files out`, {
    file,
  });
}

function* hashed(chunks: Iterable<Buffer>, hash: Hash): Generator<Buffer> {
  for (const chunk of chunks) {
    hash.update(chunk);
    yield chunk;
  }
}

function* blobText(store: Store, { hash, size, media_type }: XBlob, files: boolean): Generator<string> {
  const head = JSON.stringify({ hash, size, media_type });
  if (!files) {
    yield head;
    return;
  }
  yield `${head.slice(0, -1)},"content":"`;
  const id = blobId(store, hash);
  const read = createHash("sha256");
  if (id !== null) yield* base64(hashed(blobChunks(store, id), read));
  // The app runs on meanwhile: the file may have been purged before its first chunk or between two.
  if (read.digest("hex") !== hash) {
    if (id !== null && blobId(store, hash) === id) throw damagedFile(store, id);
    throw new ActaError("file_gone", "a file was deleted while the backup was written; try again");
  }
  yield '"}';
}

/** The document, one record a line. */
export function* documentText(store: Store, file: ExportFile, files: boolean): Generator<string> {
  let before = "{\n";
  for (const [name, value] of Object.entries(file)) {
    yield `${before}"${name}": `;
    before = ",\n";
    if (!Array.isArray(value)) {
      yield JSON.stringify(value);
      continue;
    }
    let separator = "[\n";
    for (const row of value) {
      yield separator;
      separator = ",\n";
      if (name === "blobs") yield* blobText(store, row as XBlob, files);
      else yield JSON.stringify(documentRow(name, row));
    }
    yield value.length > 0 ? "\n]" : "[]";
  }
  yield "\n}\n";
}

export interface BackupOptions {
  /** With the contents of the files; without, only their names and sizes. */
  files: boolean;
  /** Over a file that is there, as a save dialog agreed to; otherwise that file is refused. */
  replace: boolean;
  /** Tests ask for less work than `LOG_N`, and for a smaller limit. */
  logN?: number;
  limit?: number;
}

/** Writes the backup whole or not at all, and says so by returning. Needs the store until then. */
export async function writeBackup(
  store: Store,
  file: ExportFile,
  target: string,
  passphrase: Buffer,
  { files, replace, logN = LOG_N, limit = MAX_DOCUMENT_BYTES }: BackupOptions,
): Promise<void> {
  if ([...passphrase.toString()].length < PASSPHRASE_MIN) {
    throw new ActaError("passphrase_too_short", `the passphrase needs at least ${PASSPHRASE_MIN} characters`, {
      min: PASSPHRASE_MIN,
    });
  }
  if (files) checkFilesFit(file, limit);
  const name = `.${path.basename(target)}.${randomBytes(4).toString("hex")}.tmp`;
  const written = replace ? path.join(path.dirname(target), name) : target;
  const handle = await fs.promises.open(written, "wx", 0o600);
  try {
    try {
      await writeSealed(handle, documentText(store, file, files), passphrase, logN, limit);
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (replace) await fs.promises.rename(written, target);
  } catch (error) {
    await fs.promises.rm(written, { force: true });
    throw error;
  }
}

async function writeSealed(
  handle: FileHandle,
  text: Iterable<string>,
  passphrase: Buffer,
  logN: number,
  limit: number,
): Promise<void> {
  let sealed: Uint8Array[] = [];
  const flush = async () => {
    const bytes = Buffer.concat(sealed);
    sealed = [];
    // A single write may take less than it is given.
    for (let at = 0; at < bytes.length; ) at += (await handle.write(bytes, at)).bytesWritten;
  };
  const writer = await AgeWriter.create(passphrase, logN, (bytes) => sealed.push(bytes));
  let size = 0;
  let pending = 0;
  for (const piece of text) {
    const bytes = Buffer.from(piece);
    size += bytes.length;
    if (size > limit) throw tooLarge(size, limit);
    writer.write(bytes);
    pending += bytes.length;
    if (pending >= STEP) {
      pending = 0;
      await flush();
    }
  }
  writer.end();
  await flush();
}

// ---- reading ----

const notBackup = () => invalid("this is not an Acta backup");
/** age adds its header, and 16 bytes to each 64 KiB. */
const largestFile = (limit: number) => limit + limit / 4096 + 64 * 1024;
const tooLarge = (size: number, limit: number) =>
  new ActaError("too_large", "the backup is larger than an import reads", { size, limit });

/** Refuses, before a passphrase is asked, a file that is not a backup or that an import would not read. */
export async function checkBackupFile(file: string, limit = MAX_DOCUMENT_BYTES): Promise<void> {
  const handle = await fs.promises.open(file);
  try {
    const head = Buffer.alloc(AGE_MAGIC.length);
    await handle.read(head, 0, head.length, 0);
    if (head.toString("latin1") !== AGE_MAGIC) throw notBackup();
    const { size } = await handle.stat();
    if (size > largestFile(limit)) throw tooLarge(size, limit);
  } finally {
    await handle.close();
  }
}

function readFrom(fd: number): Source {
  return (size) => {
    const bytes = Buffer.alloc(size);
    let filled = 0;
    while (filled < size) {
      const n = fs.readSync(fd, bytes, filled, size - filled, null);
      if (n === 0) break;
      filled += n;
    }
    return bytes.subarray(0, filled);
  };
}

/** The document of a backup, once all of it was decrypted and checked: nothing of a damaged file is returned. */
export async function readBackup(file: string, passphrase: Buffer, limit = MAX_DOCUMENT_BYTES): Promise<ExportFile> {
  await checkBackupFile(file, limit);
  const fd = fs.openSync(file, "r");
  try {
    const head = Buffer.alloc(512);
    // Null for an age file made for a key. One that asks for too much work is not Acta's either.
    const work = workFactor(head.subarray(0, fs.readSync(fd, head, 0, head.length, 0)));
    if (work === null || work > MAX_LOG_N) throw notBackup();
    const scanner = new DocumentScanner();
    let size = 0;
    let step = 0;
    for (const chunk of await decryptStream(readFrom(fd), passphrase)) {
      size += chunk.length;
      if (size > limit) throw tooLarge(size, limit);
      scanner.push(chunk);
      step += chunk.length;
      if (step >= STEP) {
        step = 0;
        await setImmediate();
      }
    }
    return scanner.document();
  } catch (error) {
    if (!(error instanceof AgeError)) throw error;
    if (error.failure === "wrong") throw vaultError("wrong_passphrase");
    throw new ActaError("damaged", "the backup is damaged");
  } finally {
    fs.closeSync(fd);
  }
}
