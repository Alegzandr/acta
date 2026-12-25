/**
 * While the app runs, keeps linked folders true (see
 * `src/core/folder-identity.ts`), and Claude Code's settings in them in line
 * with the store.
 */
import type { BrowserWindow } from "electron";
import { asUserDefault } from "../core/claude/commit-rules.ts";
import { restrictDetachedSessions } from "../core/claude/session-rules.ts";
import { syncAllFolders } from "../core/claude/settings.ts";
import { FolderMonitor } from "../core/folder-identity.ts";
import { allFolders, applyFolderPass, monitoredFolders, refreshLinkIndex } from "../core/store/folders.ts";
import type { Store } from "../core/store/store.ts";
import { errorKind, log } from "./log.ts";

/** How often the folders are asked after while the window is shown. Hidden, they are not. */
const POLL_MS = 2_000;

export function followFolders(window: BrowserWindow, store: Store, moved: () => void): void {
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
      if (followed.length > 0 || found.changed) moved();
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

/** A few writes in a row are one change. */
const SETTLE_MS = 100;

/**
 * Asked after every change of the data, here or in another process: a commit
 * mode, a folder that left its page, a page in the trash. `folders` says that
 * one was found again or moved, which nothing in the store tells.
 */
export class SettingsKeeper {
  readonly #store: Store;
  readonly #checked: () => void;
  readonly #inUse: () => boolean;
  #timer: NodeJS.Timeout | undefined;
  /** What the settings files were last written from. */
  #from = "";
  #pass: Promise<void> = Promise.resolve();
  #paused = false;

  /** `inUse`: Claude Code is on. Without it, nothing is written for it in anybody's folders. */
  constructor(store: Store, checked: () => void, inUse: () => boolean = () => true) {
    this.#store = store;
    this.#inUse = inUse;
    this.#checked = checked;
    this.check();
  }

  check({ folders = false } = {}): void {
    if (this.#paused || !this.#store.writable) return;
    if (folders) this.#from = "";
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      this.#pass = this.#pass
        .then(() => this.#settle())
        .catch((error) => log(`folders: Claude Code settings not checked (${errorKind(error)})`));
    }, SETTLE_MS);
  }

  /** Before a reset, which takes Acta's settings out: not written until the folders are followed again. */
  pause(on: boolean): void {
    this.#paused = on;
    clearTimeout(this.#timer);
    if (!on) this.check({ folders: true });
  }

  dispose(): void {
    clearTimeout(this.#timer);
  }

  async #settle(): Promise<void> {
    restrictDetachedSessions(this.#store);
    this.#checked();
    if (!this.#inUse()) return;
    const from = JSON.stringify([allFolders(this.#store), asUserDefault(this.#store)]);
    if (from === this.#from) return;
    this.#from = from;
    const { written, kept } = await syncAllFolders(this.#store);
    if (written + kept > 0) log(`folders: Claude Code settings written in ${written}, left as they were in ${kept}`);
  }
}
