/**
 * The extensions of one profile while a browser of it is open, and the parts of
 * `chrome` that Acta gives them (`src/preload/extension-apis.ts`). What they ask
 * comes from code that nobody here wrote: each call is answered for the
 * extension it comes from, about the browsers of its own profile and nothing
 * else of Acta.
 */
import type { MenuItemConstructorOptions, Session, WebContents } from "electron";
import { matches } from "../../../core/browser/extensions/manifest.ts";
import type { ExtensionButton } from "../../../shared/browser-setup.ts";
import { errorKind, log } from "../../log.ts";
import { type Area, type Installed, isArea, type Kept, type SetupBook } from "../browser-setup.ts";
import { Gate } from "./gate.ts";

/** What the user did in an extension counts as asking for what it does this much later. */
const ACTED_MS = 5_000;
/** A profile that meets an extension set up elsewhere: its welcome page was seen already. */
const WELCOME_MS = 10_000;
/** A worker is there by then, on a slow computer too. */
const START_MS = 15_000;
const ANSWERED_LEAVING = new Set<unknown>(["listen", "heard", "settings.start", "settings.cleared"]);
const MISSED_MAX = 100;
const ANSWER_MS = 2_000;
const TRIES_MAX = 4;
/**
 * For a removed extension to empty what it kept. Else it goes at the next start.
 * The first call is often lost with a worker that ends: the second and the third have the time to answer.
 */
const EMPTY_MS = 5 * ANSWER_MS;
const MENUS_MAX = 100;
const TEXT_MAX = 300;
const BADGE_MAX = 6;

/** A browser of the profile. */
export interface Tab {
  readonly id: number;
  readonly address: string;
  readonly loading: boolean;
  /** On screen now. */
  readonly seen: boolean;
  popup(extension: Installed, url: string): void;
  /** `whole`: over all of the page. The id of its contents. */
  panel(extension: Installed, url: string, whole: boolean): number;
  /** The extension whose panel it shows. */
  readonly panelOf: string | null;
  closePanel(): void;
  /** The extension is gone, or another version comes. */
  forget(extension: string): void;
  buttonsChanged(): void;
}

export interface RuntimeOptions {
  profile: string;
  session: Session;
  book: SetupBook;
  folder(extension: Installed): string;
  /** Of what keeps the browser from the sites it never opens, while extensions run. */
  gate: string;
  /** A new browser beside `from`. Its tab once it is there, null when Acta does not open it. */
  open(from: Tab, url: string, asked: boolean, front: boolean): Promise<number | null>;
  go(tab: Tab, url: string): void;
  front(tab: Tab): void;
  close(tab: Tab): void;
  /** What the settings show may have changed. */
  changed(): void;
}

type Json = Record<string, unknown>;
interface Options {
  path?: string | undefined;
  enabled?: boolean | undefined;
}
interface Loaded {
  extension: Installed;
  origin: string;
  /** The events that its worker listens to: nothing else wakes it. */
  heard: Set<string>;
  /** What happened while its worker started, before it said so. */
  missed: { name: string; args: unknown[] }[];
  /** What it was sent, by number, until it answers. */
  unheard: Map<number, NodeJS.Timeout>;
  /** What it said of its button, for every tab (0) or for one. */
  button: Map<number, Json>;
  panel: Map<number, Options>;
  onClick: boolean;
  actedAt: number;
  loadedAt: number;
  /** Its worker took over the settings since it was loaded. */
  shares: boolean;
  /** The first time in this profile, with what another one had already. */
  isNew: boolean;
  /** To be told once, when it listens. */
  installed: Json | null;
  started: boolean;
  /** Removed already: see `forget`. */
  leaves: boolean;
  /** Its worker emptied what it kept. */
  emptied: (() => void) | null;
}

const isJson = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown, max = TEXT_MAX) => (typeof value === "string" ? value.slice(0, max) : "");

export class ExtensionRuntime {
  readonly #options: RuntimeOptions;
  readonly #loaded = new Map<string, Loaded>();
  readonly #tabs = new Set<Tab>();
  /** Popups and panels, by their contents. */
  readonly #pages = new Map<WebContents, { extension: string; tab: Tab }>();
  readonly #gate: Gate;
  readonly failed = new Set<string>();
  #active: Tab | null = null;
  #events = 0;
  #work: Promise<void> = Promise.resolve();

  constructor(options: RuntimeOptions) {
    this.#options = options;
    this.#gate = new Gate(options.session, options.gate);
    const { serviceWorkers } = options.session;
    serviceWorkers.on("running-status-changed", ({ runningStatus, versionId }) => {
      if (runningStatus !== "starting") return;
      const worker = serviceWorkers.getWorkerFromVersionID(versionId);
      const loaded = worker && [...this.#loaded.values()].find(({ origin }) => worker.scope === `${origin}/`);
      if (!loaded) return;
      worker.ipc.removeHandler("extension.ask");
      worker.ipc.handle("extension.ask", (_event, what, args) => this.#say(loaded.extension.id, null, what, args));
    });
  }

  // ---- which ones run ----

  /** Before a browser of the profile loads anything. */
  async enter(tab: Tab): Promise<void> {
    this.#tabs.add(tab);
    await this.sync();
    this.tell("tabs.onCreated", [{ id: tab.id, index: this.#indexOf(tab), active: tab.seen, windowId: 1 }]);
  }

  leave(tab: Tab): void {
    if (!this.#tabs.delete(tab)) return;
    if (this.#active === tab) this.#active = [...this.#tabs].at(-1) ?? null;
    for (const loaded of this.#loaded.values()) {
      loaded.button.delete(tab.id);
      loaded.panel.delete(tab.id);
    }
    if (this.#tabs.size > 0) this.tell("tabs.onRemoved", [tab.id, { windowId: 1, isWindowClosing: false }]);
    // Their processes go with the last browser.
    else void this.sync();
  }

  /** Those of the profile run while it has a browser. A new version waits until it has none. */
  sync(): Promise<void> {
    this.#work = this.#work.then(() => this.#sync()).catch((error) => log(`web: extensions (${errorKind(error)})`));
    return this.#work;
  }

  runs(id: string, folder: string): boolean {
    return this.#loaded.get(id)?.extension.folder === folder;
  }

  /** Other files than those that run are installed. */
  isBehind({ id, folder }: Installed): boolean {
    const running = this.#loaded.get(id)?.extension.folder;
    return running !== undefined && running !== folder;
  }

  isLoaded(url: string): boolean {
    return [...this.#loaded.values()].some(({ origin }) => url.startsWith(`${origin}/`));
  }

  async #sync(): Promise<void> {
    const { book, profile } = this.#options;
    const wanted = this.#tabs.size > 0 ? book.in(profile) : [];
    for (const id of this.#loaded.keys()) if (!wanted.some((one) => one.id === id)) this.#unload(id);
    if (wanted.length === 0) this.#gate.toRequests();
    // Extensions that change requests do not then, and the rest of them works.
    else await this.#gate.toRules().catch((error) => log(`web: the gate (${errorKind(error)})`));
    await Promise.all(wanted.filter(({ id }) => !this.#loaded.has(id)).map((extension) => this.#load(extension)));
    for (const tab of this.#tabs) tab.buttonsChanged();
    this.#options.changed();
  }

  #unload(id: string): void {
    for (const timer of this.#loaded.get(id)?.unheard.values() ?? []) clearTimeout(timer);
    for (const tab of this.#tabs) tab.forget(id);
    this.#loaded.delete(id);
    this.#options.session.extensions.removeExtension(id);
  }

  /** `leaves`: only for its worker to empty what it kept. Nothing else is told or answered. */
  async #load(extension: Installed, leaves = false): Promise<void> {
    const { book, profile, session, folder } = this.#options;
    const { id, version } = extension;
    const { ran, settings } = book.kept(id);
    const before = ran[profile];
    this.#loaded.set(id, {
      ...{ extension, origin: `chrome-extension://${id}`, heard: new Set(), missed: [], unheard: new Map() },
      ...{ button: new Map(), panel: new Map(), onClick: false, actedAt: Number.NEGATIVE_INFINITY },
      ...{ loadedAt: performance.now(), shares: false, isNew: before === undefined && settings !== null },
      installed:
        leaves || before === version
          ? null
          : before === undefined
            ? { reason: "install" }
            : { reason: "update", previousVersion: before },
      ...{ started: leaves, leaves, emptied: null },
    });
    try {
      const { id: given } = await session.extensions.loadExtension(folder(extension));
      if (given !== id) throw new Error("another id");
      this.failed.delete(id);
      if (before !== version && !leaves) book.keep(id, { ran: { ...book.kept(id).ran, [profile]: version } });
    } catch (error) {
      // Its own words name a path.
      log(`web: an extension did not start (${errorKind(error)})`);
      this.#loaded.delete(id);
      if (!leaves) this.failed.add(id);
    }
  }

  // ---- its pages ----

  /** Heard and answered like its worker. */
  attach(contents: WebContents, extension: string, tab: Tab): void {
    this.#pages.set(contents, { extension, tab });
    contents.ipc.handle("extension.ask", (event, what, args) => {
      // A frame of a site inside its page is not the extension.
      if (event.senderFrame !== contents.mainFrame || !this.#isIts(extension, contents.getURL())) {
        throw new Error("refused");
      }
      return this.#say(extension, tab, what, args);
    });
    contents.once("destroyed", () => this.#pages.delete(contents));
  }

  #isIts(extension: string, url: string): boolean {
    return url.startsWith(`${this.#loaded.get(extension)?.origin}/`);
  }

  /** The user pressed a key or clicked in it. */
  acted(extension: string): void {
    const loaded = this.#loaded.get(extension);
    if (loaded) loaded.actedAt = performance.now();
  }

  #justActed({ actedAt }: Loaded): boolean {
    return performance.now() - actedAt < ACTED_MS;
  }

  /** One of them did something for the user a moment ago: what opens now is what they asked for. */
  get acting(): boolean {
    return [...this.#loaded.values()].some((loaded) => this.#justActed(loaded));
  }

  // ---- events ----

  /** `args` end with the id of a tab where the extension gets the tab itself. */
  tell(name: string, args: unknown[], only?: string): void {
    for (const [id, { heard, missed, loadedAt, leaves }] of this.#loaded) {
      if (leaves || (only !== undefined && id !== only)) continue;
      for (const [contents, page] of this.#pages) {
        if (page.extension === id && !contents.isDestroyed()) contents.send("extension.event", name, args);
      }
      if (heard.has(name)) this.#wake(id, name, args);
      else if (performance.now() - loadedAt < START_MS && missed.length < MISSED_MAX) missed.push({ name, args });
    }
  }

  /**
   * A worker ends when it has nothing to do. One that ends just then takes what
   * it was sent with it: said again until the worker answers that it heard.
   */
  #wake(id: string, name: string, args: unknown[], event = ++this.#events, tries = 1): void {
    const loaded = this.#loaded.get(id);
    if (!loaded) return;
    const again = () => {
      loaded.unheard.delete(event);
      if (this.#loaded.get(id) === loaded && tries < TRIES_MAX) this.#wake(id, name, args, event, tries + 1);
    };
    loaded.unheard.set(event, setTimeout(again, ANSWER_MS * tries));
    const { serviceWorkers } = this.#options.session;
    serviceWorkers.startWorkerForScope(`chrome-extension://${id}/`).then(
      (worker) => worker.isDestroyed() || worker.send("extension.event", name, args, event),
      () => log("web: the worker of an extension did not start"),
    );
  }

  /** On screen, or the user went into it. */
  activate(tab: Tab): void {
    if (this.#active === tab) return;
    this.#active = tab;
    this.tell("tabs.onActivated", [{ tabId: tab.id, windowId: 1 }]);
  }

  moved(tab: Tab, change: { status?: "loading" | "complete"; url?: string; title?: string }): void {
    if (change.status === "loading") {
      // As in Chrome, what was said of a tab goes with its page.
      for (const { button } of this.#loaded.values()) button.delete(tab.id);
      tab.buttonsChanged();
    }
    this.tell("tabs.onUpdated", [tab.id, change, tab.id]);
  }

  #indexOf(tab: Tab): number {
    return [...this.#tabs].indexOf(tab);
  }

  // ---- buttons ----

  buttons(tab: Tab): ExtensionButton[] {
    return [...this.#loaded.values()]
      .filter(({ extension, leaves }) => extension.hasButton && !leaves)
      .map(({ extension, button }) => {
        const said = { ...button.get(0), ...button.get(tab.id) };
        return {
          id: extension.id,
          title: text(said.title) || extension.name,
          badge: text(said.text, BADGE_MAX),
          enabled: said.enabled !== false,
        };
      });
  }

  /** The user pressed its button. */
  press(tab: Tab, id: string): void {
    const loaded = this.#loaded.get(id);
    if (!loaded || loaded.leaves) return;
    this.activate(tab);
    this.acted(id);
    const said: Json = { ...loaded.button.get(0), ...loaded.button.get(tab.id) };
    if (said.enabled === false) return;
    const popup = typeof said.popup === "string" ? said.popup : loaded.extension.popup;
    if (popup) tab.popup(loaded.extension, this.#page(loaded, popup));
    else if (tab.panelOf === id) tab.closePanel();
    else if (loaded.onClick) this.#openPanel(loaded, tab);
    else this.tell("action.onClicked", [tab.id], id);
  }

  #page({ origin }: Loaded, path: string): string {
    const url = URL.parse(path, `${origin}/`);
    if (!url?.href.startsWith(`${origin}/`)) throw new Error("not a page of the extension");
    return url.href;
  }

  #openPanel(loaded: Loaded, tab: Tab): void {
    const options = { ...loaded.panel.get(0), ...loaded.panel.get(tab.id) };
    const path = options.path ?? loaded.extension.panel;
    if (!path || options.enabled === false) throw new Error("No active side panel for this tab.");
    tab.panel(loaded.extension, this.#page(loaded, path), false);
  }

  // ---- menus ----

  /** What the extensions add to the menu of a page. */
  menus(tab: Tab, on: MenuPlace): MenuItemConstructorOptions[] {
    return [...this.#loaded.values()].flatMap(({ extension }) => {
      const items = this.#items(tab, extension.id, on, undefined);
      if (items.length < 2) return items;
      return [{ label: extension.name.replaceAll("&", "&&"), submenu: items }];
    });
  }

  #items(tab: Tab, id: string, on: MenuPlace, parent: unknown, depth = 0): MenuItemConstructorOptions[] {
    const { menus } = this.#options.book.kept(id);
    const shown = menus.filter((menu) => menu.parentId === parent && menu.visible !== false && isFor(menu, on, tab));
    return shown.map((menu): MenuItemConstructorOptions => {
      if (menu.type === "separator") return { type: "separator" };
      const label = text(menu.title).replaceAll("%s", on.selectionText.slice(0, 40));
      const under = depth < 4 ? this.#items(tab, id, on, menu.id, depth + 1) : [];
      const ticks = menu.type === "checkbox" || menu.type === "radio";
      return {
        label: label || "...",
        enabled: menu.enabled !== false,
        ...(ticks && { type: "checkbox" as const, checked: menu.checked === true }),
        ...(under.length > 0 ? { submenu: under } : { click: () => this.#chosen(tab, id, menu, on) }),
      };
    });
  }

  #chosen(tab: Tab, id: string, menu: Json, on: MenuPlace): void {
    this.activate(tab);
    this.acted(id);
    const was = menu.checked === true;
    const ticks = menu.type === "checkbox" || menu.type === "radio";
    if (ticks) {
      const checked = menu.type === "radio" || !was;
      const others = (one: Json) => menu.type === "radio" && one.type === "radio" && one.parentId === menu.parentId;
      this.#keepMenus(id, (all) =>
        all.map((one) => (one.id === menu.id ? { ...one, checked } : others(one) ? { ...one, checked: false } : one)),
      );
    }
    const { selectionText, linkURL, srcURL, frameURL, isEditable, mediaType } = on;
    const info = {
      ...{ menuItemId: menu.id, pageUrl: tab.address, editable: isEditable },
      ...(menu.parentId !== undefined && { parentMenuItemId: menu.parentId }),
      ...(selectionText && { selectionText }),
      ...(linkURL && { linkUrl: linkURL }),
      ...(srcURL && { srcUrl: srcURL }),
      ...(frameURL && { frameUrl: frameURL }),
      ...(mediaType !== "none" && { mediaType }),
      ...(ticks && { wasChecked: was, checked: menu.type === "radio" || !was }),
    };
    this.tell("menus.onClicked", [info, tab.id], id);
  }

  #keepMenus(id: string, change: (menus: Json[]) => Json[]): void {
    const { book } = this.#options;
    book.keep(id, { menus: change(book.kept(id).menus).slice(0, MENUS_MAX) });
  }

  // ---- what they ask ----

  /** An error is an answer too: thrown here, Electron would write each on the console. */
  async #say(id: string, from: Tab | null, what: unknown, args: unknown): Promise<{ is?: unknown; error?: string }> {
    try {
      return { is: await this.#answer(id, from, what, args) };
    } catch (error) {
      return { error: error instanceof Error ? error.message : "failed" };
    }
  }

  async #answer(id: string, from: Tab | null, what: unknown, given: unknown): Promise<unknown> {
    const loaded = this.#loaded.get(id);
    const args = Array.isArray(given) ? given : [];
    if (!loaded || (loaded.leaves && !ANSWERED_LEAVING.has(what))) throw new Error("not running");
    const tabWith = (one: unknown) => {
      const tab = [...this.#tabs].find((other) => other.id === one);
      if (!tab) throw new Error(`No tab with id: ${Number(one)}.`);
      return tab;
    };
    // A worker may speak before its first browser is on screen.
    const here = from ?? this.#active ?? [...this.#tabs].at(-1) ?? null;
    /** For every tab, or for the one it names. */
    const about = (one: unknown) => (one === undefined || one === null ? 0 : tabWith(one).id);
    const [first, second, third] = args;
    switch (what) {
      case "listen":
        return this.#listens(loaded, from, first);
      case "heard":
        if (typeof first !== "number") return;
        clearTimeout(loaded.unheard.get(first));
        loaded.unheard.delete(first);
        return;
      case "tabs":
        return [...this.#tabs].map((tab, index) => ({
          ...{ id: tab.id, index, active: tab === here, status: tab.loading ? "loading" : "complete" },
        }));
      case "tabs.create":
        return this.#create(loaded, here, first, { front: second !== false, byWorker: from === null });
      case "tabs.update": {
        const tab = tabWith(first);
        if (typeof second === "string") this.#options.go(tab, second);
        if (third === true) this.#options.front(tab);
        return;
      }
      case "tabs.remove":
        for (const one of Array.isArray(first) ? first.slice(0, 10) : []) this.#options.close(tabWith(one));
        return;
      case "action.set": {
        const where = about(third);
        if (!isJson(second)) return;
        const { text: badge, title, popup, enabled } = second;
        const said = {
          ...(first === "BadgeText" && { text: text(badge) }),
          ...(first === "Title" && { title: text(title) }),
          ...(first === "Popup" && { popup: text(popup) }),
          ...(first === "Enabled" && { enabled: enabled !== false }),
          ...((first === "BadgeBackgroundColor" || first === "BadgeTextColor") && { [first]: second.color }),
        };
        loaded.button.set(where, { ...loaded.button.get(where), ...said });
        for (const tab of this.#tabs) tab.buttonsChanged();
        return;
      }
      case "action.get": {
        const said: Json = { ...loaded.button.get(0), ...loaded.button.get(about(second)) };
        if (first === "BadgeText") return said.text ?? "";
        if (first === "Title") return said.title ?? loaded.extension.name;
        if (first === "Popup") return said.popup ?? loaded.extension.popup ?? "";
        if (first === "Enabled") return said.enabled !== false;
        return said[text(first)] ?? [0, 0, 0, 0];
      }
      case "action.open": {
        const { popup } = loaded.extension;
        if (here?.seen && popup && this.#justActed(loaded)) here.popup(loaded.extension, this.#page(loaded, popup));
        return;
      }
      case "panel.open": {
        // As in Chrome: never by itself, whatever page comes.
        if (!this.#justActed(loaded)) {
          throw new Error("`sidePanel.open()` may only be called in response to a user gesture.");
        }
        const tab = typeof first === "number" ? tabWith(first) : here;
        if (tab) this.#openPanel(loaded, tab);
        return;
      }
      case "panel.close": {
        const tab = typeof first === "number" ? tabWith(first) : here;
        if (tab?.panelOf === id) tab.closePanel();
        return;
      }
      case "panel.set": {
        if (!isJson(first)) return;
        const where = about(second);
        const { path, enabled } = first;
        loaded.panel.set(where, {
          ...loaded.panel.get(where),
          ...(typeof path === "string" && { path: text(path) }),
          ...(typeof enabled === "boolean" && { enabled }),
        });
        return;
      }
      case "panel.get": {
        const options = { ...loaded.panel.get(0), ...loaded.panel.get(about(first)) };
        return { enabled: options.enabled !== false, path: options.path ?? loaded.extension.panel ?? undefined };
      }
      case "panel.behavior":
        if (typeof first === "boolean") loaded.onClick = first;
        return loaded.onClick;
      case "menus.create": {
        if (!isJson(first) || JSON.stringify(first).length > 4_000) return;
        return this.#keepMenus(id, (all) => [...all.filter((one) => one.id !== first.id), first]);
      }
      case "menus.update":
        if (!isJson(second) || JSON.stringify(second).length > 4_000) return;
        return this.#keepMenus(id, (all) =>
          all.map((one) => (one.id === first ? { ...one, ...second, id: first } : one)),
        );
      case "menus.remove":
        return this.#keepMenus(id, (all) => all.filter((one) => one.id !== first && one.parentId !== first));
      case "menus.removeAll":
        return this.#keepMenus(id, () => []);
      case "options": {
        const { options } = loaded.extension;
        if (here && options) here.panel(loaded.extension, this.#page(loaded, options), true);
        return;
      }
      case "settings.start":
        if (from) return { kept: null, isNew: false, isFirst: false };
        return this.#start(loaded);
      case "settings.first":
        if (!from && isJson(first) && isJson(first.local) && isJson(first.sync)) {
          const { settings } = this.#options.book.kept(id);
          // Another profile was first.
          if (settings) return settings;
          this.#options.book.keepSettings(id, { local: first.local, sync: first.sync });
        }
        return;
      case "settings.now":
        return from ? null : this.#options.book.kept(id).settings;
      case "settings.cleared":
        if (!from) loaded.emptied?.();
        return;
      case "settings.changed":
        if (!from && isArea(first) && isJson(second) && Array.isArray(third)) {
          this.#settings(loaded, first, second, third.map(String));
        }
        return;
      default:
        throw new Error("not something Acta does for extensions");
    }
  }

  #listens(loaded: Loaded, from: Tab | null, name: unknown): void {
    if (from || typeof name !== "string" || name.length > 60) return;
    loaded.heard.add(name);
    const { id } = loaded.extension;
    const missed = loaded.missed.filter((one) => one.name === name);
    loaded.missed = loaded.missed.filter((one) => one.name !== name);
    for (const { args } of missed) this.#wake(id, name, args);
    if (name === "runtime.onInstalled" && loaded.installed) {
      this.#wake(id, name, [loaded.installed]);
      loaded.installed = null;
    }
    if (name === "runtime.onStartup" && !loaded.started) {
      loaded.started = true;
      if (!loaded.isNew) this.#wake(id, name, []);
    }
  }

  async #create(
    loaded: Loaded,
    here: Tab | null,
    url: unknown,
    { front, byWorker }: { front: boolean; byWorker: boolean },
  ): Promise<number | null> {
    const asked = this.#justActed(loaded);
    const welcomes = byWorker && loaded.isNew && performance.now() - loaded.loadedAt < WELCOME_MS;
    if (!here || typeof url !== "string" || welcomes) return null;
    if (url.startsWith(`${loaded.origin}/`)) return here.panel(loaded.extension, url, true);
    return this.#options.open(here, url, asked, front);
  }

  // ---- settings, the same in every profile ----

  /** What its worker puts in place of what this profile has. Each other start of it finds everything there. */
  #start(loaded: Loaded): { kept: Kept["settings"]; isNew: boolean; isFirst: boolean } {
    const { settings, apart } = this.#options.book.kept(loaded.extension.id);
    const isFirst = settings === null && !apart;
    if (loaded.shares) return { kept: null, isNew: false, isFirst };
    loaded.shares = true;
    return { kept: settings, isNew: loaded.isNew, isFirst };
  }

  #settings({ extension: { id } }: Loaded, area: Area, values: Json, gone: string[]): void {
    const { book } = this.#options;
    const { settings } = book.kept(id);
    // Not said yet, or each profile has its own: a part of them would pass for all.
    if (!settings) return;
    const now = settings[area];
    const changed = Object.entries(values).filter(([key, value]) => JSON.stringify(now[key]) !== JSON.stringify(value));
    const left = gone.filter((key) => key in now);
    if (changed.length === 0 && left.length === 0) return;
    const next = { ...now, ...Object.fromEntries(changed) };
    for (const key of left) delete next[key];
    if (book.keepSettings(id, { ...settings, [area]: next })) this.shared?.(id);
  }

  /** Set by who knows the other profiles, for `shareSettings`. */
  shared: ((id: string) => void) | null = null;

  shares(id: string): boolean {
    return this.#loaded.get(id)?.shares ?? false;
  }

  /** They changed: its worker takes them as Acta has them by then. */
  receive(id: string): void {
    this.#wake(id, "settings.changed", []);
  }

  /** The user removed it: what it kept here goes, which only its own worker can empty while Chromium runs. */
  forget(extension: Installed): Promise<void> {
    this.#work = this.#work
      .then(() => this.#forget(extension))
      .catch((error) => log(`web: an extension was not emptied (${errorKind(error)})`));
    return this.#work;
  }

  async #forget(extension: Installed): Promise<void> {
    const { id } = extension;
    if (!this.#loaded.has(id)) await this.#load(extension, true);
    const loaded = this.#loaded.get(id);
    if (!loaded) return;
    loaded.leaves = true;
    if (extension.asks.includes("storage")) {
      await new Promise<void>((done) => {
        loaded.emptied = done;
        setTimeout(done, EMPTY_MS);
        this.#wake(id, "settings.clear", []);
      });
    }
    this.#unload(id);
    await this.#options.session.clearStorageData({ origin: loaded.origin });
  }
}

/**
 * To every profile that runs it, the one that changed them included: two that
 * change the same thing at once end up with the same.
 */
export function shareSettings(runtimes: Iterable<ExtensionRuntime>, id: string): void {
  const sharing = [...runtimes].filter((one) => one.shares(id));
  if (sharing.length > 1) for (const one of sharing) one.receive(id);
}

/** Where a menu opens in a page: a part of Electron's own. */
export interface MenuPlace {
  isEditable: boolean;
  selectionText: string;
  linkURL: string;
  srcURL: string;
  frameURL: string;
  mediaType: string;
}

function isFor(menu: Json, on: MenuPlace, { address }: Tab): boolean {
  const contexts = Array.isArray(menu.contexts) ? menu.contexts : ["page"];
  const { isEditable, selectionText, linkURL, mediaType } = on;
  const special = isEditable || selectionText || linkURL || mediaType !== "none";
  const fits =
    contexts.includes("all") ||
    (contexts.includes("page") && !special) ||
    (contexts.includes("selection") && selectionText !== "") ||
    (contexts.includes("editable") && isEditable) ||
    (contexts.includes("link") && linkURL !== "") ||
    contexts.includes(mediaType);
  const patterns = Array.isArray(menu.documentUrlPatterns) ? menu.documentUrlPatterns.map(String) : [];
  return fits && (patterns.length === 0 || patterns.some((pattern) => matches(pattern, address)));
}
