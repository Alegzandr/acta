/** The page's queries: asked of the thread that reads, or answered here while there is none. */
import { type Answer, answer, isPure } from "../core/answer.ts";
import type { ApiName } from "../core/api.ts";
import type { Store } from "../core/store/store.ts";
import { errorKind, log } from "./log.ts";
import type { ReaderThread } from "./reader-start.ts";
import type { ReaderAsk, ReaderSays } from "./reader-thread.ts";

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
  readonly #asked = new Map<number, Asked>();
  /** Null once it is gone. */
  #thread: ReaderThread | null;
  #last = 0;

  /** `thread` opens the database that `store` has open. What it is asked meanwhile waits there, in order. */
  constructor(store: Store, thread: ReaderThread) {
    this.#store = store;
    this.#thread = thread.gone ? null : thread;
    this.#say("open");
    thread.worker.on("message", (said: ReaderSays) => {
      const asked = this.#asked.get(said.id);
      this.#asked.delete(said.id);
      if (said.failed !== undefined) log(`${asked?.name}: ${said.failed}`);
      asked?.done(said.answer);
    });
    thread.worker.on("exit", () => this.#gone());
  }

  #say(ask: ReaderAsk): void {
    this.#thread?.worker.postMessage(ask);
  }

  /** Null: the same as the answer of `tag`. */
  answer(name: ApiName, args: unknown, tag?: string): Promise<Answer | null> | Answer | null {
    if (!this.#thread || !isPure(name)) return this.now(name, args, tag);
    const id = ++this.#last;
    return new Promise((done) => {
      this.#asked.set(id, { name, args, tag, done });
      this.#say({ id, name, args, tag });
    });
  }

  /** Waits for its connection to close: the database is then whole in one file. */
  dispose(): void {
    if (!this.#thread) return;
    const { closed } = this.#thread;
    this.#say("close");
    this.#thread = null;
    Atomics.wait(closed, 0, 0, CLOSE_MS);
  }

  /** Without the thread. */
  now(name: ApiName, args: unknown, tag?: string): Answer | null {
    return answer(this.#store, { name, args, tag }, (error) => log(`${name}: ${errorKind(error)}`));
  }

  /** Without it Acta goes on, and what it was asked is answered here. */
  #gone(): void {
    this.#thread = null;
    const left = [...this.#asked.values()];
    this.#asked.clear();
    for (const { name, args, tag, done } of left) done(this.now(name, args, tag));
  }
}
