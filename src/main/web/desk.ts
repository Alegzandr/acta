/** The browser's profiles and extensions at work: a session for each profile, and what the page may ask about them. */
import { app, type BrowserWindow, dialog, type Session } from "electron";
import { cleanName } from "../../core/browser/extensions/manifest.ts";
import type { Store } from "../../core/store/store.ts";
import {
  type BrowserSetup,
  type ExtensionAsk,
  type Found,
  MAIN_PROFILE,
  type UpdateAnswer,
} from "../../shared/browser-setup.ts";
import type { Translate } from "../../shared/i18n/index.ts";
import { URL_MAX } from "../../shared/web.ts";
import type { Register } from "../ipc.ts";
import { errorKind, log } from "../log.ts";
import { type Installed, SetupBook } from "./browser-setup.ts";
import { openProfile } from "./electron-view.ts";
import { ExtensionLibrary } from "./extensions/library.ts";
import { ExtensionRuntime, shareSettings, type Tab } from "./extensions/runtime.ts";
import { ExtendedView } from "./extensions/view.ts";
import type { WebManager } from "./manager.ts";
import { extensionsDir, forgetExtensions, forgetProfiles, gateDir, ProfileFolder } from "./profiles.ts";
import type { ViewEvents } from "./view.ts";

/** After a browser opened: it has better to do first. */
const UPDATE_AFTER_MS = 30_000;

export interface DeskOptions {
  window: BrowserWindow;
  store: Store;
  t: Translate;
  /** What runs before the code of an extension. */
  preload: string;
  language(): string;
  fetch(url: string, options: { signal: AbortSignal }): Promise<Response>;
  send(channel: string, ...args: unknown[]): void;
  asked(): boolean;
}

interface Opened {
  folder: ProfileFolder;
  session: Session;
  runtime: ExtensionRuntime;
}

export class BrowserDesk {
  readonly #options: DeskOptions;
  readonly #opened = new Map<string, Opened>();
  /** Every folder that Chromium opened: it lets go of them when Acta quits. */
  readonly #held = new Set<string>();
  readonly #keys = new Map<Tab, string>();
  readonly #asks = new Map<number, { ask: ExtensionAsk; from: Tab; answer(text: string | null): void }>();
  readonly #library: ExtensionLibrary;
  readonly #extensionsWork = !app.commandLine.hasSwitch("no-sandbox");
  readonly book: SetupBook;
  #manager: WebManager | null = null;
  #asked = 0;
  #timer: NodeJS.Timeout | undefined;
  #publishing = false;

  constructor(options: DeskOptions) {
    this.#options = options;
    const { store } = options;
    this.book = new SetupBook(store, () => this.#publish());
    forgetProfiles(
      store.dir,
      this.book.profiles.map(({ id }) => id),
    );
    forgetExtensions(store.dir, (id) => !this.book.extension(id), this.#held);
    this.#library = new ExtensionLibrary({
      dir: extensionsDir(store.dir),
      book: this.book,
      chrome: process.versions.chrome ?? "",
      language: options.language,
      fetch: options.fetch,
      runs: (id, folder) => [...this.#opened.values()].some(({ runtime }) => runtime.runs(id, folder)),
      forget: (extension) => this.#forget(extension),
      changed: () => {
        for (const { runtime } of this.#opened.values()) void runtime.sync();
        this.#publish();
      },
    });
    options.window.webContents.on("did-navigate", () => {
      this.#unask(() => true);
    });
  }

  set manager(manager: WebManager) {
    this.#manager = manager;
  }

  get state(): BrowserSetup {
    const opened = [...this.#opened.values()];
    return {
      profiles: [...this.book.profiles],
      extensionsWork: this.#extensionsWork,
      extensions: this.book.extensions.map((one) => {
        const { id, name, version, source, access, missing, off, icon, waiting } = one;
        return {
          ...{ id, name, version, source, access, missing, off, icon, waiting },
          ready: opened.some(({ runtime }) => runtime.isBehind(one)),
          failed: opened.some(({ runtime }) => runtime.failed.has(id)),
        };
      }),
    };
  }

  dispose(): void {
    clearTimeout(this.#timer);
    this.book.flush();
  }

  /** What changes together is said once. */
  #publish(): void {
    if (this.#publishing) return;
    this.#publishing = true;
    setImmediate(() => {
      this.#publishing = false;
      this.#options.send("browser", this.state);
    });
  }

  // ---- profiles ----

  readonly profiles = {
    last: () => this.book.last,
    used: (profile: string) => this.book.used(profile),
    has: (profile: string) => this.book.has(profile),
    nameOf: (profile: string) => {
      const { profiles } = this.book;
      const name = profiles.find(({ id }) => id === profile)?.name ?? this.#options.t("browser.profile.main");
      return profiles.length > 1 ? name : null;
    },
  };

  /** Where Chromium keeps what an open one holds. */
  get folders(): string[] {
    return [...this.#opened.values()].map(({ folder }) => folder.path);
  }

  #open(profile: string): Opened {
    const known = this.#opened.get(profile);
    if (known) return known;
    const folder = new ProfileFolder(this.#options.store.dir, "browser", profile);
    const opened = { folder, ...this.#start(profile, folder) };
    this.#opened.set(profile, opened);
    return opened;
  }

  #start(profile: string, folder: ProfileFolder): Omit<Opened, "folder"> {
    this.#held.add(folder.path);
    const session = openProfile(folder.path);
    if (this.#extensionsWork) {
      session.registerPreloadScript({ type: "service-worker", filePath: this.#options.preload });
    }
    const runtime = new ExtensionRuntime({
      ...{ profile, session, book: this.book },
      folder: (extension) => this.#library.folder(extension),
      gate: gateDir(this.#options.store.dir),
      open: async (from, url, asked, front) => {
        const beside = this.#keys.get(from);
        const key = beside && (await this.#manager?.openBeside(beside, url, asked, front));
        return [...this.#keys].find(([, one]) => one === key)?.[0].id ?? null;
      },
      go: (tab, url) => void this.#manager?.go(this.#keys.get(tab) ?? "", url),
      front: (tab) => this.select(this.#keys.get(tab) ?? ""),
      close: (tab) => this.#manager?.close(this.#keys.get(tab) ?? ""),
      changed: () => {
        this.#publish();
        this.#library.tidy();
      },
    });
    runtime.shared = (id) => {
      shareSettings(
        [...this.#opened.values()].map((one) => one.runtime),
        id,
      );
    };
    return { session, runtime };
  }

  /** This browser is to be the one in view on its page. */
  select(key: string): void {
    this.#options.send("web.select", key);
  }

  view(profile: string, events: ViewEvents, key: string): ExtendedView {
    const { window, t } = this.#options;
    const { session, runtime } = this.#open(profile);
    const view: ExtendedView = new ExtendedView({
      ...{ window, profile: session, runtime, events, t, preload: this.#options.preload },
      runs: this.#extensionsWork,
      open: (url) => void this.#manager?.openBeside(this.#keys.get(view) ?? "", url, true, true),
      ask: (extension, message, value) => this.#ask(view, extension, message, value),
    });
    this.#keys.set(view, key);
    view.contents.once("destroyed", () => {
      this.#keys.delete(view);
      this.#unask(({ from }) => from === view);
    });
    this.#timer ??= setTimeout(() => {
      this.#timer = undefined;
      void this.#update(false);
    }, UPDATE_AFTER_MS);
    return view;
  }

  async clear(profile: string): Promise<void> {
    const { folder, session } = this.#open(profile);
    const { path: before } = folder;
    let left: unknown;
    try {
      folder.renew();
    } catch (error) {
      left = error;
    }
    if (folder.path !== before) {
      this.#opened.delete(profile);
      this.book.forgetRuns(profile);
    }
    await empty(session);
    if (left) throw left;
  }

  async #remove(profile: string): Promise<boolean> {
    if (profile === MAIN_PROFILE || !this.book.has(profile)) return false;
    this.#manager?.leaveProfile(profile);
    const opened = this.#opened.get(profile);
    this.#opened.delete(profile);
    if (!this.book.removeProfile(profile)) return false;
    // Its files go at the next start. What they hold goes now.
    if (opened) await empty(opened.session);
    else forgetProfiles(this.#options.store.dir, [...this.book.profiles.map(({ id }) => id), ...this.#opened.keys()]);
    return true;
  }

  // ---- extensions ----

  /** In the profiles that Chromium holds, their own workers do it. In the others, their files go. */
  async #forget(extension: Installed): Promise<void> {
    const { ran } = this.book.kept(extension.id);
    forgetExtensions(this.#options.store.dir, (id) => id === extension.id, this.#held);
    // They run nowhere then: what is left goes at the next start.
    if (!this.#extensionsWork) return;
    const opened = [...this.#opened].filter(([profile]) => ran[profile] !== undefined);
    await Promise.all(opened.map(([, { runtime }]) => runtime.forget(extension)));
  }

  async #update(asked: boolean): Promise<UpdateAnswer> {
    try {
      return (await this.#library.update(asked)) ? "done" : "partly";
    } catch (error) {
      log(`web: no news of the extensions (${errorKind(error)})`);
      return "failed";
    }
  }

  async #findFile(): Promise<Found | null> {
    const { window, t } = this.#options;
    const { filePaths } = await dialog.showOpenDialog(window, {
      filters: [{ name: t("extension.file"), extensions: ["crx", "zip"] }],
      properties: ["openFile"],
    });
    return filePaths[0] === undefined ? null : this.#library.findFile(filePaths[0]);
  }

  #switchIn(id: string, profile: string, on: boolean): void {
    const extension = this.book.extension(id);
    if (!extension || !this.book.has(profile)) return;
    const others = extension.off.filter((one) => one !== profile);
    this.book.change(id, { off: on ? others : [...others, profile] });
    void this.#opened.get(profile)?.runtime.sync();
  }

  #ask(from: Tab, { name }: Installed, message: string, value: string): Promise<string | null> {
    const id = ++this.#asked;
    const ask: ExtensionAsk = { id, extension: name, message: cleanName(message, 500), value };
    return new Promise((answer) => {
      this.#asks.set(id, { ask, from, answer });
      this.#sayAsks();
    });
  }

  #answer(id: number, answer: string | null): void {
    const asked = this.#asks.get(id);
    if (!asked) return;
    this.#asks.delete(id);
    asked.answer(answer);
    this.#sayAsks();
  }

  /** Nobody waits for the answer any more. */
  #unask(which: (one: { from: Tab }) => boolean): void {
    for (const [id, one] of [...this.#asks]) if (which(one)) this.#answer(id, null);
  }

  #sayAsks(): void {
    this.#options.send(
      "browser.asks",
      [...this.#asks.values()].map(({ ask }) => ask),
    );
  }

  /** What the page sends is checked here. What installs or deletes comes just after a key or a click. */
  handle(manager: WebManager, handle: Register): void {
    const { book } = this;
    const { asked } = this.#options;
    const isId = (value: unknown): value is string => typeof value === "string" && value.length <= 64;
    const isText = (value: unknown, max: number): value is string => typeof value === "string" && value.length <= max;
    handle("browser.state", () => this.state);
    handle("browser.addProfile", (name) => (isText(name, 200) ? book.addProfile(name) : null));
    handle("browser.renameProfile", (id, name) => isId(id) && isText(name, 200) && book.renameProfile(id, name));
    handle("browser.removeProfile", (id) => isId(id) && asked() && this.#remove(id));
    handle("browser.setProfile", (key, id) => isText(key, 200) && isId(id) && manager.setProfile(key, id));
    handle("browser.press", (key, id) => {
      if (isText(key, 200) && isId(id) && asked()) manager.press(key, id);
    });
    handle("browser.closePanel", (key) => isText(key, 200) && manager.closePanel(key));
    handle("browser.answer", (id, text) => {
      if (typeof id === "number" && (text === null || isText(text, 20_000))) this.#answer(id, text);
    });
    if (!this.#extensionsWork) return;
    handle("browser.find", (typed) => (isText(typed, URL_MAX) && asked() ? this.#library.find(typed) : null));
    handle("browser.findFile", () => (asked() ? this.#findFile() : null));
    handle("browser.install", (token) => isId(token) && asked() && this.#library.install(token));
    handle("browser.removeExtension", (id) => {
      if (isId(id) && asked()) return this.#library.remove(id);
    });
    handle("browser.switchIn", (id, profile, on) => {
      if (isId(id) && isId(profile) && typeof on === "boolean" && asked()) this.#switchIn(id, profile, on);
    });
    handle("browser.update", () => (asked() ? this.#update(true) : "failed"));
    handle("browser.allow", (id) => isId(id) && asked() && this.#library.allow(id));
  }
}

/** What Chromium holds of a session, whose files stay until Acta quits. */
export async function empty(session: Session): Promise<void> {
  await Promise.all([
    session.clearStorageData(),
    session.clearCache(),
    session.clearAuthCache(),
    session.clearCodeCaches({}),
    session.clearHostResolverCache(),
  ]);
  await session.cookies.flushStore();
}
