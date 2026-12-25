import path from "node:path";
import { Worker } from "node:worker_threads";
import { errorKind, log } from "./log.ts";
import type { ReaderInput } from "./reader-thread.ts";

/** The thread, before it has anything to read. Early in the launch: it loads its code while Chromium starts. */
export class ReaderThread {
  readonly worker: Worker;
  readonly closed = new Int32Array(new SharedArrayBuffer(4));
  gone = false;

  /** `file`: its built code. */
  constructor(file: string, input: Omit<ReaderInput, "closed">) {
    const workerData: ReaderInput = { ...input, closed: this.closed };
    this.worker = new Worker(path.resolve(file), { workerData });
    this.worker.on("error", (error) => log(`reader: ${errorKind(error)}`));
    this.worker.on("exit", () => {
      this.gone = true;
    });
  }
}
