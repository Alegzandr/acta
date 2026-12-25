/**
 * The page asks things as soon as its code is loaded, which can be before the
 * update check and the database are done. Its preload keeps them until this
 * channel answers.
 */
import { ipcMain } from "electron";
import { OPENED } from "../shared/ipc.ts";
import { APP_ORIGIN } from "./protocol.ts";

/** Returns what lets the page ask, once all that answers it is there. */
export function holdPage(): () => void {
  let letGo = () => {};
  const opened = new Promise<void>((done) => {
    letGo = done;
  });
  ipcMain.handle(OPENED, (event) => {
    if (!event.senderFrame?.url.startsWith(`${APP_ORIGIN}/`)) throw new Error("refused");
    return opened;
  });
  return letGo;
}
