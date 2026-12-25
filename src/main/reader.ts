/** The page's queries: asked of the thread that reads, or answered here while there is none. */
import path from "node:path";
import { Worker } from "node:worker_threads";
import { type Answer, answer, isPure } from "../core/answer.ts";
import type { ApiName } from "../core/api.ts";
import type { Store } from "../core/store/store.ts";
import { errorKind, log } from "./log.ts";
import type { ReaderAsk, ReaderInput, ReaderSays } from "./reader-thread.ts";

/** What closing its connection may take, as Acta quits. */
const CLOSE_MS = 500;

interface Asked {
  name: ApiName;
  args: unknown;
  tag: string | undefined;
  done(found: Answer | null): void;
}

export class Reader {
  readonly #store: Store;
  readonly #closed = new Int32Array(new SharedArrayBuffer(4));
  readonly #asked = new Map<number, Asked>();
  #worker: Worker | null = null;
  #ready = false;
  #last = 0;

  constructor(store: Store) {
    this.#store = store;
  }

  /** `thread`: its built file. */
  start(thread: string, input: Omit<ReaderInput, "closed">): void {
    const workerData: ReaderInput = { ...input, closed: this.#closed };
    const worker = new Worker(path.resolve(thread), { workerData });
    this.#worker = worker;
    worker.on("message", (said: ReaderSays) => {
      if (said === "ready") {
        this.#ready = true;
        return;
      }
      const asked = this.#asked.get(said.id);
      this.#asked.delete(said.id);
      if (said.failed !== undefined) log(`${asked?.name}: ${said.failed}`);
      asked?.done(said.answer);
    });
    worker.on("error", (error) => log(`reader: ${errorKind(error)}`));
    worker.on("exit", () => this.#gone());
  }

  /** Null: the same as the answer of `tag`. */
  answer(name: ApiName, args: unknown, tag?: string): Promise<Answer | null> | Answer | null {
    if (!this.#ready || !this.#worker || !isPure(name)) return this.now(name, args, tag);
    const id = ++this.#last;
    const ask: ReaderAsk = { id, name, args, tag };
    return new Promise((done) => {
      this.#asked.set(id, { name, args, tag, done });
      this.#worker?.postMessage(ask);
    });
  }

  /** Waits for its connection to close: the database is then whole in one file. */
  dispose(): void {
    if (!this.#ready) return void this.#worker?.terminate();
    this.#ready = false;
    this.#worker?.postMessage("close" satisfies ReaderAsk);
    Atomics.wait(this.#closed, 0, 0, CLOSE_MS);
  }

  /** Without the thread. */
  now(name: ApiName, args: unknown, tag?: string): Answer | null {
    return answer(this.#store, { name, args, tag }, (error) => log(`${name}: ${errorKind(error)}`));
  }

  /** Without it Acta goes on, and what it was asked is answered here. */
  #gone(): void {
    this.#ready = false;
    this.#worker = null;
    const left = [...this.#asked.values()];
    this.#asked.clear();
    for (const { name, args, tag, done } of left) done(this.now(name, args, tag));
  }
}
