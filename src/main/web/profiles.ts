/**
 * Where each kind of web page keeps its cookies and its data: `<data dir>/webview/1`,
 * then `/2` once the user cleared it. Chromium holds the files of a folder until
 * Acta quits: a new sign-in goes to a new folder, and the old one is deleted at
 * the next start.
 */
import fs from "node:fs";
import path from "node:path";
import { MAIN_PROFILE } from "../../shared/browser-setup.ts";
import type { WebKind } from "../../shared/web.ts";
import { errorKind, log } from "../log.ts";

/** The names of 0.7, whose WebView2 profiles are in there too, never read. */
const FOLDERS: Record<WebKind, string> = { chat: "webview", browser: "agent-browser" };
/** In the browser's folder: those of its other profiles, by id, and the files of its extensions. */
const OTHERS = "profiles";
const EXTENSIONS = "extensions";
const GATE = "gate";
const OURS = [OTHERS, EXTENSIONS, GATE];

/** Acta's own (`extensions/gate.ts`). */
export const gateDir = (dataDir: string): string => path.join(dataDir, FOLDERS.browser, GATE);
export const extensionsDir = (dataDir: string): string => path.join(dataDir, FOLDERS.browser, EXTENSIONS);

/** At the start: those that the user deleted, whose files Chromium held until it quit. */
export function forgetProfiles(dataDir: string, kept: readonly string[]): void {
  const dir = path.join(dataDir, FOLDERS.browser, OTHERS);
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) if (!kept.includes(name)) deleted(path.join(dir, name));
}

/** What Chromium keeps of an extension in a profile, each in a folder named after its id. */
const OF_EXTENSIONS = ["Local Extension Settings", "Sync Extension Settings", "DNR Extension Rules", "IndexedDB"];

/** Of the extensions that are no longer installed, in the profiles that Chromium did not open since the start. */
export function forgetExtensions(dataDir: string, installed: readonly string[], open: readonly string[]): void {
  const browser = path.join(dataDir, FOLDERS.browser);
  const profiles = [browser, ...entries(path.join(browser, OTHERS)).map((id) => path.join(browser, OTHERS, id))];
  const folders = profiles.flatMap((dir) =>
    entries(dir)
      .filter(isNumber)
      .map((n) => path.join(dir, n)),
  );
  for (const folder of folders.filter((one) => !open.includes(one))) {
    for (const kind of OF_EXTENSIONS) {
      for (const name of entries(path.join(folder, kind))) {
        const id = /^(?:chrome-extension_)?([a-p]{32})(?:_|$)/.exec(name)?.[1];
        if (id && !installed.includes(id)) deleted(path.join(folder, kind, name));
      }
    }
  }
}

const isNumber = (name: string) => /^[1-9]\d*$/.test(name);
const entries = (dir: string) => (fs.existsSync(dir) ? fs.readdirSync(dir) : []);

export class ProfileFolder {
  readonly #dir: string;
  #n: number;

  /** Before Chromium opens anything there. */
  constructor(dataDir: string, kind: WebKind, profile: string = MAIN_PROFILE) {
    // It names a folder: nothing that leads elsewhere.
    if (profile !== MAIN_PROFILE && !/^[0-9a-f]{16}$/.test(profile)) throw new Error("not a profile");
    const own = profile === MAIN_PROFILE ? [] : [OTHERS, profile];
    this.#dir = path.join(dataDir, FOLDERS[kind], ...own);
    const kept = this.#entries().filter(isNumber);
    this.#n = Math.max(1, ...kept.map(Number));
    for (const name of kept) if (Number(name) !== this.#n) this.#delete(name);
  }

  get path(): string {
    return path.join(this.#dir, String(this.#n));
  }

  /** From here on, a new and empty folder. The sign-ins of 0.7 go at once: nothing holds them. */
  renew(): void {
    const next = this.#n + 1;
    // Its being there is what deletes the others at the next start.
    fs.mkdirSync(path.join(this.#dir, String(next)), { recursive: true, mode: 0o700 });
    this.#n = next;
    const others = this.#entries().filter((name) => !isNumber(name) && !OURS.includes(name));
    if (others.map((name) => this.#delete(name)).includes(false)) throw new Error("something of 0.7 is left");
  }

  #entries(): string[] {
    return entries(this.#dir);
  }

  #delete(name: string): boolean {
    return deleted(path.join(this.#dir, name));
  }
}

function deleted(dir: string): boolean {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    return true;
  } catch (error) {
    log(`web: a profile was not deleted (${errorKind(error)})`);
    return false;
  }
}
