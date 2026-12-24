/**
 * Reads attached files in a thread of its own, one a file: a malformed one
 * runs out of time or memory there, and the server goes on (ADR 0012, 10).
 * The parsers are a bundle apart, so an idle server does not hold them.
 */
import { getAsset } from "node:sea";
import { Worker } from "node:worker_threads";
import type { FileReaders } from "../core/agent/files.ts";

export type ReaderJob = { bytes: Uint8Array } & (
  | { kind: "pdf"; pages: { from: number; to: number; chars: number } }
  | { kind: "image"; side: number }
);

export const READER_ASSET = "reader-worker.cjs";
const TIME_MS = 10_000;
const MEMORY_MB = 512;

/** Null when the file cannot be read, whatever the reason. */
function readApart<T>(job: ReaderJob): Promise<T | null> {
  const worker = new Worker(getAsset(READER_ASSET, "utf8"), {
    eval: true,
    workerData: job,
    resourceLimits: { maxOldGenerationSizeMb: MEMORY_MB },
    // It needs none of ours, and the parsers have nothing to say to the client.
    env: {},
    stdout: true,
    stderr: true,
  });
  return new Promise<T | null>((resolve) => {
    const timer = setTimeout(() => resolve(null), TIME_MS);
    worker.once("message", resolve);
    worker.once("error", () => resolve(null));
    worker.once("exit", () => {
      clearTimeout(timer);
      resolve(null);
    });
  }).finally(() => worker.terminate());
}

export const fileReaders: FileReaders = {
  pdf: (bytes, pages) => readApart({ kind: "pdf", bytes, pages }),
  image: (bytes, side) => readApart({ kind: "image", bytes, side }),
};
