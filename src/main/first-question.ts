/**
 * The page asks who it is for as soon as its code is loaded, which can be before
 * the update check and the database are done: its question waits for them.
 */
import { ipcMain } from "electron";
import { APP_ORIGIN } from "./protocol.ts";

/** Gives what waits to the real handler. */
export type HeldQuestion = (answer: () => Promise<unknown>) => void;

export function holdFirstQuestion(): HeldQuestion {
  let ready: (answer: () => Promise<unknown>) => void = () => {};
  const answered = new Promise<() => Promise<unknown>>((done) => {
    ready = done;
  });
  // Replaced by the real handler: only what was asked before it is here.
  ipcMain.handle("info", async (event) => {
    if (!event.senderFrame?.url.startsWith(`${APP_ORIGIN}/`)) throw new Error("refused");
    return (await answered)();
  });
  return ready;
}
