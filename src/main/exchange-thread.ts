/** The thread of `exchange-start.ts`: does what it is asked, one thing after the other. */
import { parentPort, workerData } from "node:worker_threads";
import { toWire, type WireError } from "../core/error.ts";
import { setNativeDir } from "../core/native.ts";
import { userStore } from "../core/open.ts";
import { Store } from "../core/store/store.ts";
import { type ExchangeWork, LocalWork, type Opened, type Opening, type Saving } from "./exchange-work.ts";
import { errorKind } from "./log.ts";

/** The key of the database is not passed: the thread asks the system for it, as the app did. */
export interface ExchangeInput {
  released: boolean;
  /** Where a packaged app has its native modules. */
  nativeDir: string | null;
}
export interface ExchangeAsk {
  name: Exclude<keyof ExchangeWork, "end">;
  what: unknown;
}
export type ExchangeSays = { ok: unknown } | { error: WireError; kind: string };

const { released, nativeDir } = workerData as ExchangeInput;
if (nativeDir) setNativeDir(nativeDir);
const work = new LocalWork(() => Store.open(userStore({ released })));

/** A passphrase is in memory that both threads see: the other one wipes it, even when this one is ended. */
async function run({ name, what }: ExchangeAsk): Promise<unknown> {
  if (name === "missing") return work.missing();
  if (name === "preview" || name === "merge") return work[name](what as never);
  const { passphrase, ...rest } = what as { passphrase: Uint8Array<SharedArrayBuffer> };
  return work[name]({ ...rest, passphrase: Buffer.from(passphrase.buffer) } as Saving & Opening);
}

/** A key is moved, not copied: none is left here. */
function sayKey(ok: Opened): void {
  if (!ok.key) return void parentPort?.postMessage({ ok });
  const key = Uint8Array.from(ok.key.key);
  ok.key.key.fill(0);
  parentPort?.postMessage({ ok: { ...ok, key: { ...ok.key, key } } }, [key.buffer]);
}

let queue = Promise.resolve();
parentPort?.on("message", (ask: ExchangeAsk) => {
  queue = queue.then(async () => {
    try {
      const ok = await run(ask);
      if (ask.name === "open") sayKey(ok as Opened);
      else parentPort?.postMessage({ ok } satisfies ExchangeSays);
    } catch (error) {
      parentPort?.postMessage({ error: toWire(error), kind: errorKind(error) } satisfies ExchangeSays);
    }
  });
});
