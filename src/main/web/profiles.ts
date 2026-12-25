/**
 * Where each kind of web page keeps its cookies and its data: `<data dir>/webview/1`,
 * then `/2` once the user cleared it. Chromium holds the files of a folder until
 * Acta quits: a new sign-in goes to a new folder, and the old one is deleted at
 * the next start.
 */
import fs from "node:fs";
import path from "node:path";
import type { WebKind } from "../../shared/web.ts";
import { errorKind, log } from "../log.ts";

/** The names of 0.7, whose WebView2 profiles are in there too, never read. */
const FOLDERS: Record<WebKind, string> = { chat: "webview", browser: "agent-browser" };

export class ProfileFolder {
  readonly #dir: string;
  #n: number;

  /** Before Chromium opens anything there. */
  constructor(dataDir: string, kind: WebKind) {
    this.#dir = path.join(dataDir, FOLDERS[kind]);
    const kept = this.#entries().filter((name) => /^[1-9]\d*$/.test(name));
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
    const others = this.#entries().filter((name) => !/^[1-9]\d*$/.test(name));
    if (others.map((name) => this.#delete(name)).includes(false)) throw new Error("something of 0.7 is left");
  }

  #entries(): string[] {
    return fs.existsSync(this.#dir) ? fs.readdirSync(this.#dir) : [];
  }

  #delete(name: string): boolean {
    try {
      fs.rmSync(path.join(this.#dir, name), { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      return true;
    } catch (error) {
      log(`web: a profile was not deleted (${errorKind(error)})`);
      return false;
    }
  }
}
