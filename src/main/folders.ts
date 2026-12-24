/** Keeps linked folders true while the app runs: see `src/core/folder-identity.ts`. */
import type { BrowserWindow } from "electron";
import { FolderMonitor } from "../core/folder-identity.ts";
import { applyFolderPass, monitoredFolders, refreshLinkIndex } from "../core/store/folders.ts";
import type { Store } from "../core/store/store.ts";
import { errorKind, log } from "./log.ts";

/** How often the folders are asked after while the window is shown. Hidden, they are not. */
const POLL_MS = 2_000;

export function followFolders(window: BrowserWindow, store: Store): void {
  // Another process, or an older Acta, may have left it behind.
  refreshLinkIndex(store);
  const monitor = new FolderMonitor();
  let thorough = true;
  let timer: NodeJS.Timeout | undefined;
  let running = false;

  const pass = async () => {
    if (running || window.isDestroyed()) return;
    clearTimeout(timer);
    running = true;
    const deep = thorough;
    thorough = false;
    try {
      const found = await monitor.pass(monitoredFolders(store), deep);
      if (window.isDestroyed()) return;
      // Read-only once a newer Acta upgraded the database.
      const followed = store.writable ? applyFolderPass(store, found) : [];
      if (followed.length > 0 || found.changed) window.webContents.send("changed");
    } catch (error) {
      log(`folders: ${errorKind(error)}`);
    } finally {
      running = false;
    }
    const shown = !window.isDestroyed() && window.isVisible() && !window.isMinimized();
    if (shown) timer = setTimeout(pass, POLL_MS);
  };

  window.on("focus", () => {
    thorough = true;
    void pass();
  });
  for (const event of ["show", "restore"] as const) window.on(event as "show", () => void pass());
  window.on("closed", () => clearTimeout(timer));
}
