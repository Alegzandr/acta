import path from "node:path";
import { Worker } from "node:worker_threads";
import { ActaError, invalid } from "../core/error.ts";
import type { ImportInto } from "../core/exchange/place.ts";
import type { Preview, SavedFile } from "../shared/exchange.ts";
import type { ExchangeAsk, ExchangeInput, ExchangeSays } from "./exchange-thread.ts";
import type { ExchangeWork, Merged, Opened, Opening, Saving } from "./exchange-work.ts";

interface Waiting {
  done(ok: unknown): void;
  fail(error: Error): void;
}

/**
 * Backups and imports in a thread that lives as long as their dialog: what it
 * read of a file, hundreds of MB at times, goes with it.
 */
export class ExchangeThread implements ExchangeWork {
  readonly #worker: Worker;
  readonly #exited: Promise<void>;
  /** Answered in the order they were asked. */
  readonly #waiting: Waiting[] = [];
  #gone: Error | null = null;

  /** `file`: its built code. */
  constructor(file: string, workerData: ExchangeInput) {
    this.#worker = new Worker(path.resolve(file), { workerData });
    this.#worker.on("message", (said: ExchangeSays) => {
      const waiting = this.#waiting.shift();
      if ("ok" in said) return waiting?.done(said.ok);
      const { code, message, data } = said.error;
      waiting?.fail(
        code === "internal"
          ? Object.assign(new Error(message), { code: said.kind })
          : new ActaError(code, message, { ...data }),
      );
    });
    this.#worker.on("error", (error) => {
      this.#gone = error;
    });
    // Only then has it let go of the database.
    this.#exited = new Promise((done) => {
      this.#worker.on("exit", () => {
        this.#gone ??= invalid("the import was given up");
        for (const { fail } of this.#waiting.splice(0)) fail(this.#gone);
        done();
      });
    });
  }

  #ask<T>(name: ExchangeAsk["name"], what: unknown = null): Promise<T> {
    if (this.#gone) return Promise.reject(this.#gone);
    return new Promise<T>((done, fail) => {
      this.#waiting.push({ done: done as Waiting["done"], fail });
      this.#worker.postMessage({ name, what } satisfies ExchangeAsk);
    });
  }

  /** The thread reads this copy of the passphrase in place, and it is wiped however that ends. */
  async #askWith<T>(name: "save" | "open", what: Saving | Opening): Promise<T> {
    const passphrase = new Uint8Array(new SharedArrayBuffer(what.passphrase.length));
    passphrase.set(what.passphrase);
    try {
      return await this.#ask(name, { ...what, passphrase });
    } finally {
      passphrase.fill(0);
    }
  }

  save(what: Saving): Promise<SavedFile> {
    return this.#askWith("save", what);
  }

  async open(what: Opening): Promise<Opened> {
    const { backup, key } = await this.#askWith<Opened>("open", what);
    return { backup, key: key && { ...key, key: Buffer.from(key.key.buffer) } };
  }

  preview(into: ImportInto | null): Promise<Preview> {
    return this.#ask("preview", into);
  }

  merge(into: ImportInto | null): Promise<Merged> {
    return this.#ask("merge", into);
  }

  missing(): Promise<number> {
    return this.#ask("missing");
  }

  async end(): Promise<void> {
    void this.#worker.terminate();
    await this.#exited;
  }
}
