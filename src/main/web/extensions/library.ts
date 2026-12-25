/**
 * Finds, checks, installs and updates the extensions. Only the user installs
 * one: nothing here is reachable from an agent or from a web page.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { idOfKey, isCrx, newKey, readCrx } from "../../../core/browser/extensions/crx.ts";
import {
  asksMore,
  BadExtension,
  type Files,
  forElectron,
  type Manifest,
  readManifest,
} from "../../../core/browser/extensions/manifest.ts";
import { BadArchive, unzip } from "../../../core/browser/extensions/unzip.ts";
import {
  EXTENSIONS_MAX,
  type FindProblem,
  type Found,
  type FoundExtension,
  storeId,
} from "../../../shared/browser-setup.ts";
import { errorKind, log } from "../../log.ts";
import type { Installed, SetupBook } from "../browser-setup.ts";

const STORE = "https://clients2.google.com/service/update2/crx";
const DOWNLOAD_MS = 120_000;
const CHECK_MS = 20_000;
/** Chrome looks every few hours. Acta looks once a day, when a browser opens. */
const CHECK_EVERY_MS = 24 * 3_600_000;
export const PACKAGE_MAX = 64 * 1024 * 1024;
const ICON_MAX = 256 * 1024;
const ICON_TYPES: Record<string, string> = { ".png": "png", ".webp": "webp", ".jpg": "jpeg", ".jpeg": "jpeg" };

/** Read, checked, and not installed yet. */
interface Prepared {
  extension: Installed;
  files: Map<string, Buffer>;
}

export interface LibraryOptions {
  dir: string;
  book: SetupBook;
  /** Of Chromium: the store gives what runs there. */
  chrome: string;
  language(): string;
  fetch(url: string, options: { signal: AbortSignal }): Promise<Response>;
  /** It runs in an open browser: its files must stay. */
  runs(id: string, version: string): boolean;
  /** What is installed changed. */
  changed(id: string): void;
}

class Refused extends Error {
  readonly problem: FindProblem;
  constructor(problem: FindProblem) {
    super(problem);
    this.problem = problem;
  }
}

export class ExtensionLibrary {
  readonly #options: LibraryOptions;
  /** The last one shown to the user, by its token. */
  #shown: (Prepared & { token: string }) | null = null;
  #checking: Promise<void> | null = null;

  constructor(options: LibraryOptions) {
    this.#options = options;
    this.#tidy();
  }

  folder({ id, version }: Pick<Installed, "id" | "version">): string {
    return path.join(this.#options.dir, id, version);
  }

  // ---- found, then installed ----

  /** In the store, by its address there or its id. */
  async find(typed: string): Promise<Found> {
    return this.#show(async () => {
      const id = storeId(typed);
      if (!id) throw new Refused("address");
      return this.#download(id);
    });
  }

  /** From a `.crx` or a `.zip`. */
  async findFile(file: string): Promise<Found> {
    return this.#show(async () => {
      if ((await fs.promises.stat(file)).size > PACKAGE_MAX) throw new Refused("damaged");
      return this.#prepare(await fs.promises.readFile(file), "file");
    });
  }

  async #show(prepare: () => Promise<Prepared>): Promise<Found> {
    this.#shown = null;
    try {
      const prepared = await prepare();
      const { extension } = prepared;
      const { book } = this.#options;
      const replaces = book.extension(extension.id)?.version ?? null;
      if (replaces === null && book.extensions.length >= EXTENSIONS_MAX) throw new Refused("full");
      const token = randomBytes(16).toString("hex");
      this.#shown = { ...prepared, token };
      const { name, version, icon, access, missing } = extension;
      const found: FoundExtension = { token, name, version, icon, access, missing, replaces };
      return { found };
    } catch (error) {
      if (error instanceof Refused) return { problem: error.problem };
      if (error instanceof BadExtension) return { problem: error.why === "not_one" ? "damaged" : error.why };
      if (error instanceof BadArchive) return { problem: "damaged" };
      log(`web: an extension could not be read (${errorKind(error)})`);
      return { problem: "offline" };
    }
  }

  /** The user said yes to what they were shown. */
  install(token: string): boolean {
    const shown = this.#shown;
    this.#shown = null;
    if (shown?.token !== token) return false;
    const before = this.#options.book.extension(shown.extension.id);
    return this.#put({ ...shown, extension: { ...shown.extension, off: before?.off ?? [] } });
  }

  /** Its files go once nothing runs them. */
  remove(id: string): void {
    this.#options.book.removeExtension(id);
    this.#options.changed(id);
    this.#tidy();
  }

  // ---- new versions ----

  /** Once a day at most, unless the user asks. */
  update(asked: boolean): Promise<void> {
    const { book } = this.#options;
    if (!asked && Date.now() - book.checkedAt < CHECK_EVERY_MS) return Promise.resolve();
    this.#checking ??= this.#update().finally(() => {
      this.#checking = null;
    });
    return this.#checking;
  }

  async #update(): Promise<void> {
    const { book, fetch } = this.#options;
    const all = book.extensions.filter(({ source }) => source === "store");
    if (all.length === 0) return;
    book.checked(Date.now());
    const url = this.#url("updatecheck", all);
    const answer = await fetch(url, { signal: AbortSignal.timeout(CHECK_MS) });
    if (!answer.ok) throw new Error("the store did not answer");
    const newer = newVersions(await answer.text());
    for (const { id, version, waiting } of all) {
      const next = newer.get(id);
      if (!next || !isNewer(next, version) || waiting?.version === next) continue;
      try {
        await this.#updateOne(id);
      } catch (error) {
        log(`web: an extension was not updated (${errorKind(error)})`);
      }
    }
  }

  async #updateOne(id: string): Promise<void> {
    const { book } = this.#options;
    const next = await this.#download(id);
    const now = book.extension(id);
    // Removed, or updated by hand, meanwhile.
    if (!now || !isNewer(next.extension.version, now.version)) return;
    const { version, access, missing, asks } = next.extension;
    if (asksMore(now.asks, asks).length > 0) return book.change(id, { waiting: { version, access, missing } });
    this.#put({ ...next, extension: { ...next.extension, off: now.off } });
  }

  /** The user said yes to a version that asks for more. False when it could not be had, or is another one by now. */
  async allow(id: string): Promise<boolean> {
    const waiting = this.#options.book.extension(id)?.waiting;
    if (!waiting) return false;
    try {
      const next = await this.#download(id);
      const now = this.#options.book.extension(id);
      if (!now) return false;
      const { version, access, missing } = next.extension;
      if (version !== waiting.version) {
        this.#options.book.change(id, { waiting: { version, access, missing } });
        return false;
      }
      return this.#put({ ...next, extension: { ...next.extension, off: now.off } });
    } catch (error) {
      log(`web: an extension was not updated (${errorKind(error)})`);
      return false;
    }
  }

  // ---- files ----

  #url(response: "redirect" | "updatecheck", of: readonly { id: string; version?: string }[]): string {
    const url = new URL(STORE);
    url.searchParams.set("response", response);
    url.searchParams.set("prodversion", this.#options.chrome);
    url.searchParams.set("acceptformat", "crx3");
    for (const { id, version } of of) url.searchParams.append("x", `id=${id}${version ? `&v=${version}` : ""}&uc`);
    return url.href;
  }

  async #download(id: string): Promise<Prepared> {
    const signal = AbortSignal.timeout(DOWNLOAD_MS);
    let file: Buffer;
    try {
      const answer = await this.#options.fetch(this.#url("redirect", [{ id }]), { signal });
      // The store says nothing about one that it does not have.
      if (answer.status === 204 || answer.status === 404) throw new Refused("unknown");
      if (!answer.ok || !answer.body) throw new Refused("offline");
      const parts: Uint8Array[] = [];
      let size = 0;
      for await (const part of answer.body) {
        size += part.length;
        if (size > PACKAGE_MAX) throw new Refused("damaged");
        parts.push(part);
      }
      file = Buffer.concat(parts);
    } catch (error) {
      if (error instanceof Refused) throw error;
      log(`web: the extension store was not reached (${errorKind(error)})`);
      throw new Refused("offline");
    }
    const prepared = await this.#prepare(file, "store");
    if (prepared.extension.id !== id) throw new Refused("damaged");
    return prepared;
  }

  async #prepare(file: Buffer, source: Installed["source"]): Promise<Prepared> {
    const crx = isCrx(file) ? readCrx(file) : null;
    if (!crx && source === "store") throw new BadArchive("not a package");
    const files = unzip(crx?.zip ?? file);
    const manifest = readManifest(files, this.#options.language());
    const key = crx?.key ?? this.#keyFor(manifest);
    const id = idOfKey(Buffer.from(key, "base64"));
    const { name, version, access, missing, asks, popup, hasButton, panel, options } = manifest;
    return {
      extension: {
        ...{ id, name, version, source, key, access, missing, asks, popup, hasButton, panel, options },
        ...{ off: [], waiting: null, icon: iconOf(files, manifest) },
      },
      files: forElectron(files, manifest, key),
    };
  }

  /** Its own, or that of the one of the same name that came from a file before, or a new one. */
  #keyFor({ json, name }: Manifest): string {
    if (typeof json.key === "string") {
      const key = json.key.replace(/\s/g, "");
      if (/^[A-Za-z0-9+/]{100,}={0,2}$/.test(key)) return key;
    }
    const before = this.#options.book.extensions.find((one) => one.source === "file" && one.name === name);
    return before?.key ?? newKey();
  }

  /** Whole or not at all. */
  #put({ extension, files }: Prepared): boolean {
    const folder = this.folder(extension);
    const beside = `${folder}.${randomBytes(4).toString("hex")}.new`;
    try {
      // The same version again, from a file: what runs keeps the files it has.
      if (!this.#options.runs(extension.id, extension.version)) {
        for (const [name, content] of files) {
          const file = path.join(beside, name);
          fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
          fs.writeFileSync(file, content, { mode: 0o600 });
        }
        fs.rmSync(folder, { recursive: true, force: true });
        fs.renameSync(beside, folder);
      }
    } catch (error) {
      log(`web: an extension was not installed (${errorKind(error)})`);
      fs.rmSync(beside, { recursive: true, force: true });
      return false;
    }
    this.#options.book.install(extension);
    this.#options.changed(extension.id);
    this.#tidy();
    return true;
  }

  /** Deletes the versions that are neither installed nor running. */
  #tidy(): void {
    const { dir, book, runs } = this.#options;
    for (const id of list(dir)) {
      const installed = book.extension(id);
      for (const version of list(path.join(dir, id))) {
        if (installed?.version === version || runs(id, version)) continue;
        remove(path.join(dir, id, version));
      }
      if (!installed && list(path.join(dir, id)).length === 0) remove(path.join(dir, id));
    }
  }

  tidy(): void {
    this.#tidy();
  }
}

const list = (dir: string) => (fs.existsSync(dir) ? fs.readdirSync(dir) : []);
function remove(at: string): void {
  try {
    fs.rmSync(at, { recursive: true, force: true });
  } catch (error) {
    log(`web: an old extension was not deleted (${errorKind(error)})`);
  }
}

function iconOf(files: Files, { icon }: Manifest): string | null {
  const type = icon && ICON_TYPES[path.extname(icon).toLowerCase()];
  const file = icon && files.get(icon);
  return type && file && file.length <= ICON_MAX ? `data:image/${type};base64,${file.toString("base64")}` : null;
}

/** The versions in the store's answer, by id. */
export function newVersions(xml: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const [, attributes = "", inside = ""] of xml.matchAll(/<app\b([^>]*)>([\s\S]*?)<\/app>/g)) {
    const id = /\bappid="([a-p]{32})"/.exec(attributes)?.[1];
    const check = /<updatecheck\b[^>]*>/.exec(inside)?.[0] ?? "";
    const version = /\bversion="([\d.]{1,43})"/.exec(check)?.[1];
    if (id && version && /\bstatus="ok"/.test(check)) found.set(id, version);
  }
  return found;
}

export function isNewer(version: string, than: string): boolean {
  const [a, b] = [version, than].map((one) => one.split(".").map(Number)) as [number[], number[]];
  for (let i = 0; i < 4; i++) {
    const by = (a[i] ?? 0) - (b[i] ?? 0);
    if (by !== 0) return by > 0;
  }
  return false;
}
