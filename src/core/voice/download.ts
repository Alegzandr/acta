/**
 * Brings a model to the data folder (ADR 0014, 4): in a `.part` file that a cut
 * connection leaves to be resumed, checked against its pinned hash, then named.
 * A `.checked` file keeps the size and time of what was hashed, so that a model
 * is not hashed again each time it is loaded.
 */
import { createHash, type Hash } from "node:crypto";
import fs from "node:fs";
import type { FileHandle } from "node:fs/promises";
import path from "node:path";
import { type DownloadFailure, FREE_SPACE_MARGIN } from "../../shared/voice.ts";
import { createPrivateDir } from "../fsutil.ts";
import type { PinnedFile } from "./models.ts";

const SILENT_MS = 30_000;

export class DownloadError extends Error {
  readonly why: DownloadFailure | "cancelled";
  constructor(why: DownloadFailure | "cancelled") {
    super(why);
    this.why = why;
  }
}

export interface DownloadRequest {
  url: string;
  expected: PinnedFile;
  dir: string;
  fetch(url: string, options: { signal: AbortSignal; headers?: Record<string, string> }): Promise<Response>;
  freeSpace(dir: string): Promise<number>;
  signal: AbortSignal;
  /** Bytes there; null while they are checked. */
  progress(done: number | null): void;
}

const partOf = (dir: string, { file }: PinnedFile) => path.join(dir, `${file}.part`);
const recordOf = (dir: string, { file }: PinnedFile) => path.join(dir, `${file}.checked`);

export async function freeSpace(dir: string): Promise<number> {
  const { bavail, bsize } = await fs.promises.statfs(dir);
  return bavail * bsize;
}

/** One at a time for a folder: the caller sees to it. */
export async function download(request: DownloadRequest): Promise<void> {
  const { expected, dir, signal } = request;
  const part = partOf(dir, expected);
  try {
    createPrivateDir(dir);
    await bring(request, part);
    await fs.promises.rename(part, path.join(dir, expected.file));
    await record(dir, expected);
  } catch (error) {
    const known = signal.aborted ? new DownloadError("cancelled") : error;
    const failure = known instanceof DownloadError ? known : new DownloadError("failed");
    if (failure.why === "cancelled" || failure.why === "mismatch") await fs.promises.rm(part, { force: true });
    throw failure;
  }
}

async function bring({ url, expected, dir, fetch, freeSpace, signal, progress }: DownloadRequest, part: string) {
  if (!/^https:\/\/|^http:\/\/127\.0\.0\.1:\d+\//.test(url)) throw new DownloadError("failed");
  const file = await fs.promises.open(part, fs.constants.O_RDWR | fs.constants.O_CREAT, 0o600);
  // Nothing for a while, before the answer or in it, is a cut connection.
  const silent = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const heard = () => {
    clearTimeout(timer);
    timer = setTimeout(() => silent.abort(), SILENT_MS);
  };
  const ask = async (from: number): Promise<Response> => {
    heard();
    const response = await fetch(url, {
      signal: AbortSignal.any([signal, silent.signal]),
      ...(from > 0 && { headers: { range: `bytes=${from}-` } }),
    }).catch(() => {
      throw new DownloadError("offline");
    });
    return response;
  };
  try {
    let hash = createHash("sha256");
    let done = (await file.stat()).size;
    if (done > expected.size) done = 0;
    if (done > 0) await hashFile(file, hash, signal);
    else await file.truncate(0);
    if ((await freeSpace(dir)) < expected.size - done + FREE_SPACE_MARGIN) throw new DownloadError("no_space");

    if (done < expected.size) {
      let response = await ask(done);
      const range = `bytes ${done}-${expected.size - 1}/${expected.size}`;
      const { status, headers } = response;
      const refused = status === 200 || status === 416 || (status === 206 && headers.get("content-range") !== range);
      // From the start. A server that is only busy leaves what is there.
      if (done > 0 && refused) {
        await response.body?.cancel();
        await file.truncate(0);
        hash = createHash("sha256");
        done = 0;
        response = await ask(0);
      }
      if (response.status !== (done > 0 ? 206 : 200) || !response.body) throw new DownloadError("failed");
      progress(done);
      const reader = response.body.getReader();
      for (;;) {
        const { value, done: over } = await reader.read().catch(() => {
          throw new DownloadError("offline");
        });
        if (over) break;
        heard();
        if (done + value.length > expected.size) throw new DownloadError("mismatch");
        await file.write(value, 0, value.length, done);
        done += value.length;
        hash.update(value);
        progress(done);
      }
      if (done < expected.size) throw new DownloadError("offline");
    }
    clearTimeout(timer);
    progress(null);
    await file.sync();
    if (hash.digest("hex") !== expected.sha256) throw new DownloadError("mismatch");
    signal.throwIfAborted();
  } finally {
    clearTimeout(timer);
    await file.close();
  }
}

async function hashFile(file: FileHandle, hash: Hash, signal?: AbortSignal): Promise<void> {
  const chunk = Buffer.allocUnsafe(1 << 20);
  for (let at = 0; ; ) {
    signal?.throwIfAborted();
    const { bytesRead } = await file.read(chunk, 0, chunk.length, at);
    if (bytesRead === 0) return;
    hash.update(chunk.subarray(0, bytesRead));
    at += bytesRead;
  }
}

const stamp = async (file: string) => {
  const { size, mtimeNs } = await fs.promises.stat(file, { bigint: true });
  return `${size} ${mtimeNs}`;
};
const record = async (dir: string, expected: PinnedFile) =>
  fs.promises.writeFile(recordOf(dir, expected), await stamp(path.join(dir, expected.file)), { mode: 0o600 });

/** Whether a model is there and is the file it should be. */
export async function checkModel(dir: string, expected: PinnedFile): Promise<"missing" | "ready" | "damaged"> {
  const model = path.join(dir, expected.file);
  const size = await fs.promises.stat(model).then(
    (stat) => stat.size,
    () => null,
  );
  if (size === null) return "missing";
  if (size !== expected.size) return "damaged";
  const recorded = await fs.promises.readFile(recordOf(dir, expected), "utf8").catch(() => null);
  if (recorded === (await stamp(model).catch(() => ""))) return "ready";
  try {
    const file = await fs.promises.open(model);
    const hash = createHash("sha256");
    await hashFile(file, hash).finally(() => file.close());
    if (hash.digest("hex") !== expected.sha256) return "damaged";
    await record(dir, expected);
    return "ready";
  } catch {
    return "damaged";
  }
}

/** The model, what is left of its download and its record. */
export async function deleteModel(dir: string, expected: PinnedFile): Promise<void> {
  for (const file of [path.join(dir, expected.file), partOf(dir, expected), recordOf(dir, expected)])
    await fs.promises.rm(file, { force: true });
}
