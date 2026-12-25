/**
 * Answers the page's queries in a thread with a connection of its own, so that
 * the main process, which carries the window, the keys and the terminals, never
 * waits for the database to be read. It writes nothing.
 */
import { parentPort, workerData } from "node:worker_threads";
import { answer } from "../core/answer.ts";
import type { ApiName } from "../core/api.ts";
import { setNativeDir } from "../core/native.ts";
import { userStore } from "../core/open.ts";
import { Store } from "../core/store/store.ts";
import { errorKind } from "./log.ts";

/** The key is not passed: the thread asks the system for it, as the app did. */
export interface ReaderInput {
  released: boolean;
  /** Where a packaged app has its native modules. */
  nativeDir: string | null;
  /** Set to 1 once the connection is closed. */
  closed: Int32Array;
}
/** `open` once the app has opened the database: a first start, an upgrade and a reset are its own. */
export type ReaderAsk = { id: number; name: ApiName; args: unknown; tag?: string | undefined } | "open" | "close";
export type ReaderSays = "open" | { id: number; answer: ReturnType<typeof answer>; failed?: string };

const { released, nativeDir, closed } = workerData as ReaderInput;
if (nativeDir) setNativeDir(nativeDir);
let store: Store | null = null;
const say = (what: ReaderSays) => parentPort?.postMessage(what);

parentPort?.on("message", (ask: ReaderAsk) => {
  if (ask === "open") {
    store?.close();
    store = Store.open(userStore({ released }));
    say("open");
    return;
  }
  if (ask === "close") {
    store?.close();
    Atomics.store(closed, 0, 1);
    Atomics.notify(closed, 0);
    parentPort?.close();
    return;
  }
  if (!store) return;
  let failed: string | undefined;
  const found = answer(store, ask, (error) => {
    failed = errorKind(error);
  });
  say({ id: ask.id, answer: found, ...(failed !== undefined && { failed }) });
});
