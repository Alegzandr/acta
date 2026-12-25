/**
 * The chats and the browsers of the agents, by page (docs/design/layout.md
 * 4.5.1): which exist, which are open, where they were. A view costs about as
 * much memory as the rest of Acta: it is made when it is first shown or driven,
 * and closed when nobody used it for a while.
 */
import type { Notice } from "../../core/browser/events.ts";
import type { Host } from "../../core/browser/ops.ts";
import { allows, allowsFrame, check, originOf } from "../../core/browser/policy.ts";
import type { BrowserOf, Pages } from "../../core/browser/server.ts";
import { recordExists } from "../../core/store/records.ts";
import type { Store } from "../../core/store/store.ts";
import { appMasks } from "../../core/vault/masks.ts";
import { MAIN_PROFILE } from "../../shared/browser-setup.ts";
import type { Provider } from "../../shared/providers.ts";
import { parsePage } from "../../shared/sessions.ts";
import {
  BROWSER_POLICY,
  CHATS,
  chatTarget,
  type Driver,
  frameInChat,
  inPanel,
  instancesOf,
  keptKey,
  keptPrefix,
  nextNumber,
  type Rect,
  readKept,
  typedAddress,
  URL_MAX,
  WEB_IDLE_MS,
  WEB_KINDS,
  WEB_PER_PAGE_MAX,
  type WebInstance,
  type WebKind,
  type WebState,
  webToClose,
  writeKept,
} from "../../shared/web.ts";
import { errorKind, log } from "../log.ts";
import { AgentHost, within } from "./agent-host.ts";
import type { View, ViewEvents } from "./view.ts";

const START_MS = 10_000;
/** After this many pages that closed themselves in a minute, no other opens by itself: it could go on for ever. */
const CLOSES_MAX = 3;
const CLOSES_MS = 60_000;
/** A chat whose user said no to this many sites asks no more. */
const REFUSED_MAX = 5;

export interface WebHost {
  store: Store;
  /** Those that are on: the chat of another one shows nowhere. */
  agents(): readonly Provider[];
  /** Makes a view, hidden. `key`: whose. */
  create(kind: WebKind, events: ViewEvents, profile: string, key: string): View;
  /** Everything the sites kept on this computer goes, for that profile. Its views are closed. */
  clear(kind: WebKind, profile: string): Promise<void>;
  /** The browser's profiles: one that is gone gives its browsers to the first. */
  profiles: {
    /** Where a new browser starts. */
    last(): string;
    used(profile: string): void;
    has(profile: string): boolean;
    /** Null while there is only one: nothing to tell apart. */
    nameOf(profile: string): string | null;
  };
  /** This browser is to be the one in view on its page. */
  select(key: string): void;
  /** Another program could drive the browser through a debugging port. */
  exposed(): boolean;
  /** The page and the number of the terminal with this token. */
  pageOfLaunch(token: string): string | null;
  /** In the user's own browser. */
  outside(url: string): void;
  changed(state: WebState): void;
  focused(key: string): void;
  command(id: string): void;
}

/** What only this process knows of an instance. */
interface Entry {
  shown: WebInstance;
  view: View | null;
  /** While its view is made. */
  opening: Promise<void> | null;
  place: Rect | null;
  /** The keyboard goes to it once it is there. */
  awaited: boolean;
  usedAt: number;
  /** What its view shows. */
  at: string;
  /** Where a page that closes itself leaves the user: what opened it, else what came before it. */
  before: string;
  popup: boolean;
  /** When its pages last closed themselves. */
  closes: number[];
  /** The sites that the user did not want in their browser. */
  unwanted: Set<string>;
  /** The session that opened it, as the server names it. */
  opener: string | null;
  /** The browsers' side of Claude Code. */
  agent: AgentHost | null;
}

export class WebManager implements Pages {
  readonly #host: WebHost;
  readonly #entries = new Map<string, Entry>();
  readonly #clearing = new Set<string>();
  #unreachable: WebState["unreachable"] = null;
  #timer: NodeJS.Timeout | undefined;
  #disposed = false;

  constructor(host: WebHost) {
    this.#host = host;
    for (const kind of WEB_KINDS) this.#restore(kind);
  }

  get state(): WebState {
    return { instances: [...this.#entries.values()].map(({ shown }) => shown), unreachable: this.#unreachable };
  }

  set unreachable(why: WebState["unreachable"]) {
    this.#unreachable = why;
    this.#publish();
  }

  dispose(): void {
    this.#disposed = true;
    clearTimeout(this.#timer);
    for (const entry of this.#entries.values()) this.#closeView(entry);
  }

  // ---- what the page asks for ----

  /** A new one on `page`, or null at the limit. It opens once it is shown. */
  add(kind: WebKind, page: string, agent = this.#host.agents().find(inPanel), profile?: string): string | null {
    const site = kind === "chat" ? agent : null;
    if (site === undefined || (site && !(inPanel(site) && this.#host.agents().includes(site)))) return null;
    const n = nextNumber(instancesOf(this.state.instances, kind, page).map((i) => i.n));
    if (n === null || !this.#exists(page)) return null;
    const { key } = this.#add(kind, page, n, { site, profile: this.#profileFor(kind, page, profile) }).shown;
    this.#save(kind, page);
    this.#publish();
    return key;
  }

  /** The one asked for, else that of the page's last browser, else the one used last. */
  #profileFor(kind: WebKind, page: string, asked?: string): string {
    if (kind === "chat") return MAIN_PROFILE;
    const { profiles } = this.#host;
    if (asked !== undefined && profiles.has(asked)) return asked;
    return instancesOf(this.state.instances, kind, page).at(-1)?.profile ?? profiles.last();
  }

  /** The same page with other sign-ins. */
  setProfile(key: string, profile: string): boolean {
    const entry = this.#entries.get(key);
    if (entry?.shown.kind !== "browser" || !this.#host.profiles.has(profile)) return false;
    this.#host.profiles.used(profile);
    if (entry.shown.profile === profile) return true;
    const { place } = entry;
    if (entry.view) this.#closeView(entry, "the user moved this browser to another profile; call again to go on");
    entry.before = "";
    entry.popup = false;
    // One that was starting ends by itself: the next does not wait for it.
    entry.opening = null;
    this.#set(entry, { profile, phase: "closed", error: null, canBack: false, canForward: false });
    this.#save("browser", entry.shown.page);
    this.place(key, place);
    return true;
  }

  /** It is about to go: its browsers stay, with the sign-ins of the first. */
  leaveProfile(profile: string): void {
    for (const { shown } of [...this.#entries.values()]) {
      if (shown.kind === "browser" && shown.profile === profile) this.setProfile(shown.key, MAIN_PROFILE);
    }
  }

  /** Beside `key`, with the same sign-ins; in its place when the page has its limit and the user asked. */
  async openBeside(key: string, address: string, asked: boolean, front: boolean): Promise<string | null> {
    const beside = this.#entries.get(key);
    const checked = check(BROWSER_POLICY, address);
    if (beside?.shown.kind !== "browser" || "refusal" in checked) return null;
    const { page, profile } = beside.shown;
    const opened = this.add("browser", page, undefined, profile);
    const entry = this.#entries.get(opened ?? "");
    if (!entry) return asked && this.go(key, address) ? key : null;
    this.#set(entry, { address: checked.url.href });
    if (front) this.#host.select(entry.shown.key);
    await this.#open(entry).catch(() => {});
    return entry.view && entry.shown.key;
  }

  press(key: string, extension: string): void {
    this.#entries.get(key)?.view?.press?.(extension);
  }

  closePanel(key: string): void {
    this.#entries.get(key)?.view?.closePanel?.();
  }

  close(key: string): void {
    const entry = this.#entries.get(key);
    if (!entry) return;
    this.#entries.delete(key);
    entry.agent?.end();
    this.#closeView(entry);
    this.#save(entry.shown.kind, entry.shown.page);
    this.#publish();
  }

  /** The agents in use changed: the chats of one that is off close. */
  closeUnused(): void {
    const on = this.#host.agents();
    for (const { shown } of [...this.#entries.values()]) {
      if (shown.site && !on.includes(shown.site)) this.close(shown.key);
    }
  }

  /** On screen there, or off screen. Seen again, a closed one opens at its address. */
  place(key: string, at: Rect | null): void {
    const entry = this.#entries.get(key);
    if (!entry) return;
    const seen = at !== null;
    if (seen !== (entry.place !== null)) entry.usedAt = Date.now();
    entry.place = at;
    entry.awaited &&= seen;
    entry.view?.place(entry.shown.error === null ? at : null);
    this.#focusAwaited(entry);
    // A browser without an address has nothing to show yet.
    const opens = entry.shown.kind === "chat" || entry.shown.address !== "";
    if (seen && opens && entry.shown.phase === "closed") this.#open(entry).catch(() => {});
    else this.#tidy();
  }

  /** The page that said where they are is gone. */
  hideAll(): void {
    for (const key of this.#entries.keys()) this.place(key, null);
  }

  focus(key: string): void {
    const entry = this.#entries.get(key);
    if (!entry) return;
    entry.awaited = true;
    this.#focusAwaited(entry);
  }

  #focusAwaited(entry: Entry): void {
    if (!entry.awaited || !entry.place || !entry.view || entry.opening) return;
    entry.awaited = false;
    entry.view.focus();
  }

  /** The keyboard goes elsewhere. */
  leave(): void {
    for (const entry of this.#entries.values()) entry.awaited = false;
  }

  /** False when Acta does not open this address there. */
  go(key: string, typed: string): boolean {
    const entry = this.#entries.get(key);
    if (entry?.shown.kind !== "browser") return false;
    const checked = check(BROWSER_POLICY, typedAddress(typed));
    if ("refusal" in checked) return false;
    entry.popup = false;
    this.#set(entry, { address: checked.url.href, error: null });
    if (entry.view && !entry.opening) {
      entry.view.place(entry.place);
      entry.view.load(checked.url.href);
    } else this.#open(entry).catch(() => {});
    return true;
  }

  /** To the address that the chat asked for, or not. */
  answer(key: string, url: string, opens: boolean): void {
    const entry = this.#entries.get(key);
    // The page may have asked for another one since the user read this one.
    if (!entry || !url || entry.shown.leaving !== url) return;
    if (opens) this.#host.outside(url);
    else entry.unwanted.add(new URL(url).host);
    this.#set(entry, { leaving: null });
  }

  back(key: string): void {
    this.#entries.get(key)?.view?.back();
  }

  forward(key: string): void {
    this.#entries.get(key)?.view?.forward();
  }

  /** Again, or for the first time after it failed. */
  reload(key: string): void {
    const entry = this.#entries.get(key);
    if (!entry) return;
    if (!entry.view) return void this.#open(entry).catch(() => {});
    if (entry.shown.error === null) {
      entry.view.reload();
      return;
    }
    this.#set(entry, { error: null });
    entry.view.place(entry.place);
    this.#load(entry);
  }

  /** Stop, and Resume. */
  stop(key: string, stopped: boolean): void {
    const entry = this.#entries.get(key);
    if (!entry?.agent) return;
    entry.agent.stop(stopped);
    if (stopped) entry.view?.stopLoading();
    this.#set(entry, { stopped });
  }

  /** The user did what Claude Code asked. */
  done(key: string): void {
    this.#entries.get(key)?.agent?.finish("done");
  }

  toggleDevTools(key: string): void {
    const entry = this.#entries.get(key);
    if (entry?.shown.kind === "browser") entry.view?.toggleDevTools();
  }

  /** Signs out of everything there and closes them all. False when something was left behind. */
  async clear(kind: WebKind, profile: string = MAIN_PROFILE): Promise<boolean> {
    const what = clearKey(kind, profile);
    if (kind === "chat" ? profile !== MAIN_PROFILE : !this.#host.profiles.has(profile)) return false;
    if (this.#clearing.has(what)) return false;
    this.#clearing.add(what);
    const isOf = ({ shown }: Entry) => shown.kind === kind && shown.profile === profile;
    try {
      for (const entry of [...this.#entries.values()]) if (isOf(entry)) this.close(entry.shown.key);
      await this.#host.clear(kind, profile);
      return true;
    } catch (error) {
      log(`web: ${kind} data not cleared (${errorKind(error)})`);
      return false;
    } finally {
      this.#clearing.delete(what);
      // Those opened meanwhile.
      for (const entry of this.#entries.values()) {
        if (isOf(entry) && entry.place && !entry.view) this.#open(entry).catch(() => {});
      }
    }
  }

  // ---- what Claude Code asks for (Pages) ----

  browsers(page: string): BrowserOf[] {
    return instancesOf(this.state.instances, "browser", page).map(({ key, n, profile }) => {
      const name = this.#host.profiles.nameOf(profile);
      return { n, opener: this.#entries.get(key)?.opener ?? null, ...(name !== null && { profile: name }) };
    });
  }

  host(page: string, n: number): Host | null {
    return this.#entries.get(keyOf("browser", page, n))?.agent ?? null;
  }

  open(page: string, opener: string, launch: string | null): number {
    const n = nextNumber(instancesOf(this.state.instances, "browser", page).map((i) => i.n));
    if (n === null) {
      throw new Error(
        `${WEB_PER_PAGE_MAX} is the most on one page; use one by its number (browser) or ask the user to close one`,
      );
    }
    if (!this.#exists(page)) throw new Error(`there is no ${page} in Acta`);
    const entry = this.#add("browser", page, n, { profile: this.#profileFor("browser", page) });
    entry.opener = opener;
    this.#set(entry, { launch });
    return n;
  }

  pageOfLaunch(launch: string): string | null {
    return this.#host.pageOfLaunch(launch);
  }

  driven(page: string, n: number, driver: Driver | null): void {
    const entry = this.#entries.get(keyOf("browser", page, n));
    if (entry) this.#set(entry, { driver });
  }

  busy(page: string, n: number, busy: boolean): void {
    const entry = this.#entries.get(keyOf("browser", page, n));
    if (!entry) return;
    entry.usedAt = Date.now();
    if (!busy) entry.view?.awake(false);
    this.#set(entry, { busy });
    this.#tidy();
  }

  // ---- views ----

  /** With its view, ready. Throws the line for Claude Code that says why not. */
  #open(entry: Entry): Promise<void> {
    if (entry.view && !entry.opening) return Promise.resolve();
    if (entry.opening) return entry.opening;
    const opening = this.#make(entry).finally(() => {
      if (entry.opening !== opening) return;
      entry.opening = null;
      this.#focusAwaited(entry);
    });
    entry.opening = opening;
    return opening;
  }

  async #make(entry: Entry): Promise<void> {
    const { kind, key, profile } = entry.shown;
    if (this.#clearing.has(clearKey(kind, profile)))
      throw new Error("the browser's data is being cleared; try again in a moment");
    if (kind === "browser" && this.#host.exposed()) {
      this.#set(entry, { phase: "refused" });
      throw new Error(
        "Acta did not start its browser: a debugging port is configured for Acta; the user must remove it",
      );
    }
    this.#set(entry, { phase: "starting", error: null });
    let view: View | null = null;
    try {
      view = this.#host.create(kind, this.#eventsOf(entry), profile, key);
      entry.view = view;
      await within(START_MS, "no answer in 10 s", view.start());
      if (entry.view !== view) throw new Error("closed meanwhile");
      await entry.agent?.setUp(view);
      if (entry.view !== view) throw new Error("closed meanwhile");
    } catch (error) {
      if (this.#entries.get(key) === entry && entry.view === view) {
        log(`web: no ${kind} (${errorKind(error)})`);
        this.#closeView(entry);
        this.#set(entry, { phase: "failed" });
      }
      throw new Error("the agent browser could not be created");
    }
    entry.usedAt = Date.now();
    view.place(entry.place);
    this.#set(entry, { phase: "open" });
    this.#load(entry);
    this.#tidy();
  }

  #load({ view, shown }: Entry): void {
    if (shown.site) {
      const kept = shown.address && chatTarget(shown.address, shown.site) === "panel";
      view?.load(kept ? shown.address : CHATS[shown.site].home);
    } else if (shown.address) view?.load(shown.address);
  }

  #eventsOf(entry: Entry): ViewEvents {
    const { kind, key } = entry.shown;
    const chat = kind === "chat";
    const site = entry.shown.site ?? "claude";
    const notice = (what: Notice["kind"], about: string) => entry.agent?.events.notice(what, about);
    /** A view that was closed says nothing more. */
    const live = () => this.#entries.get(key) === entry && entry.view !== null;
    const outside = (url: string, byUser: boolean) => {
      if (!live() || !/^https?:/i.test(url) || chatTarget(url, site) === "nowhere") return;
      // A click in a frame of another site does not reach us: then the user says so in Acta.
      if (byUser) this.#host.outside(url);
      const { unwanted } = entry;
      const asks = !byUser && url.length <= URL_MAX && unwanted.size < REFUSED_MAX && !unwanted.has(new URL(url).host);
      // The first one stays until it is answered: never another one under the user's click.
      const leaving = byUser ? null : (entry.shown.leaving ?? (asks ? url : null));
      if (leaving !== entry.shown.leaving) this.#set(entry, { leaving });
    };
    return {
      allows: (url, inFrame) => {
        if (chat) return inFrame ? frameInChat(url) : chatTarget(url, site) === "panel";
        return inFrame ? allowsFrame(BROWSER_POLICY, url) : allows(BROWSER_POLICY, url);
      },
      refused: (url, inFrame, byUser) => {
        log(`web: ${kind} did not open ${originOf(url)}`);
        if (chat) return inFrame ? undefined : outside(url, byUser);
        // It stays where it was.
        if (!inFrame && live() && entry.at) this.#set(entry, { address: entry.at });
        notice(...refusal(url));
      },
      popup: (url, byUser) => {
        if (chat) return outside(url, byUser);
        if (url === "about:blank" || !allows(BROWSER_POLICY, url)) return notice("popup", originOf(url));
        notice("popup_here", originOf(url));
        entry.before = entry.at;
        entry.popup = true;
        entry.view?.load(url);
      },
      notice,
      moved: (now) => {
        if (!live() || (now.address === "about:blank" && entry.opening)) return;
        const at = { ...now, address: withoutValues(now.address) };
        if (at.address !== entry.at && !entry.popup) entry.before = entry.at;
        entry.at = at.address;
        this.#set(entry, { ...at, error: null });
        entry.view?.place(entry.place);
        this.#save(kind, entry.shown.page);
      },
      failed: (given, error) => {
        if (!live()) return;
        const address = withoutValues(given);
        entry.popup = false;
        log(`web: ${kind} could not load ${originOf(address)} (${error})`);
        this.#set(entry, { address, error });
        // Chromium shows nothing for it: Acta says it in its place.
        entry.view?.place(null);
      },
      gone: () => {
        if (!live()) return;
        log(`web: the process of a ${kind} is gone`);
        this.#closeView(entry);
        this.#set(entry, { phase: "failed" });
      },
      closedItself: () => {
        if (!live()) return;
        const now = Date.now();
        entry.closes = [...entry.closes.filter((at) => now - at < CLOSES_MS), now].slice(-CLOSES_MAX - 1);
        const { length: closes } = entry.closes;
        // Beyond, the address itself is the trouble: Claude Code could not leave it.
        const before = closes > CLOSES_MAX ? "" : entry.before;
        const { place } = entry;
        this.#closeView(entry, "the page closed itself; call again to go on");
        ({ before: entry.at, popup: entry.popup } = { before, popup: false });
        entry.before = "";
        this.#set(entry, { phase: "closed", address: before, error: null, canBack: false, canForward: false });
        this.#save(kind, entry.shown.page);
        // A browser without an address stays closed. A chat would open claude.ai again.
        if (closes === CLOSES_MAX || (chat && !before)) this.#set(entry, { phase: "failed" });
        else this.place(key, place);
      },
      focused: () => this.#host.focused(key),
      command: (id) => this.#host.command(id),
      extended: (now) => {
        if (live()) this.#set(entry, now);
      },
      devtools: (method, params) => entry.agent?.events.on(method, params),
    };
  }

  #closeView(entry: Entry, why?: string): void {
    const { view } = entry;
    entry.view = null;
    entry.unwanted.clear();
    if (entry.shown.leaving) this.#set(entry, { leaving: null });
    if (entry.shown.buttons.length > 0 || entry.shown.panel) this.#set(entry, { buttons: [], panel: null });
    entry.agent?.closed(why);
    view?.close();
  }

  /** Closes what nobody uses, now and when the next one will have waited long enough. */
  #tidy(): void {
    clearTimeout(this.#timer);
    if (this.#disposed) return;
    const now = Date.now();
    const uses = () =>
      [...this.#entries.values()]
        .filter(({ view }) => view !== null)
        .map(({ shown, place, usedAt, opening }) => ({
          ...{ key: shown.key, usedAt, onScreen: place !== null, busy: shown.busy || opening !== null },
        }));
    for (const key of webToClose(uses(), now)) {
      const entry = this.#entries.get(key);
      if (!entry) continue;
      this.#closeView(entry);
      this.#set(entry, { phase: "closed", error: null, canBack: false, canForward: false });
    }
    const waiting = uses().filter(({ onScreen, busy }) => !onScreen && !busy);
    if (waiting.length === 0) return;
    const next = Math.min(...waiting.map(({ usedAt }) => usedAt)) + WEB_IDLE_MS - now;
    this.#timer = setTimeout(() => this.#tidy(), Math.max(next, 1_000));
  }

  // ---- what is kept ----

  #restore(kind: WebKind): void {
    const { store } = this.#host;
    for (const [page, text] of store.localValues(keptPrefix(kind))) {
      if (!this.#exists(page)) {
        // A record gone for good leaves nothing to reopen.
        try {
          if (store.writable) store.setLocalValue(keptKey(kind, page), null);
        } catch (error) {
          log(`web: addresses not cleaned (${errorKind(error)})`);
        }
        continue;
      }
      for (const { n, address, site = "claude", profile = MAIN_PROFILE } of readKept(kind, text, BROWSER_POLICY)) {
        if (kind === "chat" && !this.#host.agents().includes(site)) continue;
        const known = this.#host.profiles.has(profile) ? profile : MAIN_PROFILE;
        this.#add(kind, page, n, { site: kind === "chat" ? site : null, address: address ?? "", profile: known });
      }
    }
  }

  /** Encrypted, in the database: never in a file of its own. */
  #save(kind: WebKind, page: string): void {
    const { store } = this.#host;
    const text = writeKept(
      kind,
      instancesOf(this.state.instances, kind, page).map(({ n, address, site, profile }) => ({
        ...{ n, address, profile },
        ...(site && { site }),
      })),
    );
    const key = keptKey(kind, page);
    try {
      if (store.writable && store.localValue(key) !== text) store.setLocalValue(key, text);
    } catch (error) {
      log(`web: addresses not kept (${errorKind(error)})`);
    }
  }

  #exists(page: string): boolean {
    const owner = parsePage(page);
    return owner !== null && recordExists(this.#host.store, owner);
  }

  #add(
    kind: WebKind,
    page: string,
    n: number,
    {
      site = null,
      address = "",
      profile = MAIN_PROFILE,
    }: { site?: Provider | null; address?: string; profile?: string },
  ): Entry {
    const key = keyOf(kind, page, n);
    const shown: WebInstance = {
      ...{ key, kind, site, page, n, phase: "closed", error: null, address, canBack: false, canForward: false },
      ...{ profile, buttons: [], panel: null },
      ...{ launch: null, driver: null, stopped: false, busy: false, activity: null, handoff: null, leaving: null },
    };
    const entry: Entry = {
      ...{
        shown,
        view: null,
        opening: null,
        place: null,
        awaited: false,
        at: "",
        before: "",
        popup: false,
        closes: [],
        unwanted: new Set(),
        usedAt: Date.now(),
        opener: null,
        agent: null,
      },
    };
    if (kind === "browser") {
      entry.agent = new AgentHost({
        policy: BROWSER_POLICY,
        open: () => this.#open(entry),
        view: () => entry.view,
        address: () => entry.shown.address,
        halt: () => this.stop(key, true),
        changed: (patch) => {
          if (patch.activity?.kind === "opened") entry.popup = false;
          this.#set(entry, patch);
        },
      });
    }
    this.#entries.set(key, entry);
    return entry;
  }

  #set(entry: Entry, patch: Partial<WebInstance>): void {
    entry.shown = { ...entry.shown, ...patch };
    if (this.#entries.get(entry.shown.key) === entry) this.#publish();
  }

  #publish(): void {
    if (!this.#disposed) this.#host.changed(this.state);
  }
}

/** A form can put what was filled in its address: Acta neither shows it nor keeps it. */
const withoutValues = (address: string) => appMasks.hide(address, { origin: originOf(address) });

const clearKey = (kind: WebKind, profile: string) => `${kind} ${profile}`;
const keyOf = (kind: WebKind, page: string, n: number) => `${kind}:${page}#${n}`;

/** What the reply says of an address that was not opened. */
function refusal(url: string): [Notice["kind"], string] {
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1]?.toLowerCase() ?? "";
  const web = ["http", "https", "file", "data", "javascript", "blob", "about", "view-source"].includes(scheme);
  return web ? ["navigation", originOf(url)] : ["external_app", scheme];
}
