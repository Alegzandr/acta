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
    this.#worker.on("exit", () => {
      this.#gone ??= invalid("the import was given up");
      for (const { fail } of this.#waiting.splice(0)) fail(this.#gone);
    });
  }

  #ask<T>(name: ExchangeAsk["name"], what: unknown, moved: ArrayBuffer[] = []): Promise<T> {
    if (this.#gone) return Promise.reject(this.#gone);
    return new Promise<T>((done, fail) => {
      this.#waiting.push({ done: done as Waiting["done"], fail });
      this.#worker.postMessage({ name, what } satisfies ExchangeAsk, moved);
    });
  }

  /** The passphrase is moved: the caller wipes its own, the thread the other. */
  #askWith<T>(name: "save" | "open", what: Saving | Opening): Promise<T> {
    const passphrase = Uint8Array.from(what.passphrase);
    return this.#ask(name, { ...what, passphrase }, [passphrase.buffer]);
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

  end(): void {
    void this.#worker.terminate();
  }
}
