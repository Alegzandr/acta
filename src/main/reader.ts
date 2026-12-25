/** The page's queries: asked of the thread that reads, or answered here while there is none. */
import { type Answer, answer, isPure } from "../core/answer.ts";
import type { ApiName } from "../core/api.ts";
import type { Store } from "../core/store/store.ts";
import { errorKind } from "./log.ts";
import type { ReaderThread } from "./reader-start.ts";
import type { ReaderAsk, ReaderSays } from "./reader-thread.ts";

/** What closing its connection may take, as Acta quits. */
const CLOSE_MS = 500;

/** What opening the database there may take before the page is answered here: it asks the system for the key. */
const OPEN_MS = 500;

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
  /** It is still opening the database, after `OPEN_MS`. */
  #late = false;
  readonly #failed: (name: ApiName, kind: string) => void;

  /** `thread` opens the database that `store` has open. What it is asked meanwhile waits there, in order.
   * `failed` hears of what is not a refusal. */
  constructor(store: Store, thread: ReaderThread, failed: (name: ApiName, kind: string) => void) {
    this.#store = store;
    this.#failed = failed;
    this.#thread = thread.gone ? null : thread;
    this.#say("open");
    const slow = setTimeout(() => {
      this.#late = true;
      this.#answerAll();
    }, OPEN_MS);
    thread.worker.on("message", (said: ReaderSays) => {
      if (said === "open") {
        clearTimeout(slow);
        this.#late = false;
        return;
      }
      const asked = this.#asked.get(said.id);
      this.#asked.delete(said.id);
      if (asked && said.failed !== undefined) failed(asked.name, said.failed);
      asked?.done(said.answer);
    });
    thread.worker.on("exit", () => {
      clearTimeout(slow);
      this.#thread = null;
      this.#answerAll();
    });
  }

  #say(ask: ReaderAsk): void {
    this.#thread?.worker.postMessage(ask);
  }

  /** Null: the same as the answer of `tag`. */
  answer(name: ApiName, args: unknown, tag?: string): Promise<Answer | null> | Answer | null {
    if (!this.#thread || this.#late || !isPure(name)) return this.now(name, args, tag);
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
    return answer(this.#store, { name, args, tag }, (error) => this.#failed(name, errorKind(error)));
  }

  /** Without it Acta goes on, and what it was asked is answered here. */
  #answerAll(): void {
    const left = [...this.#asked.values()];
    this.#asked.clear();
    for (const { name, args, tag, done } of left) done(this.now(name, args, tag));
  }
}
