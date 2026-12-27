/**
 * The agents' sessions in Acta's terminal (docs/design/layout.md 4.5.1).
 * Each belongs to the page it was started from; navigation never stops,
 * restarts or moves one. A session is resolved here, and its process starts
 * when the page says how large its view is.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  type AgentLaunch,
  claudeConfigDir,
  claudeLaunch,
  type Focus,
  isUuid,
  keepConversation,
  type LaunchSpec,
  pageConversation,
  plainLaunch,
  planFolders,
} from "../core/claude/launch.ts";
import { pluginDir } from "../core/claude/plugin.ts";
import { freshPath, resolveAgent, withoutSession } from "../core/claude/program.ts";
import { resumeModel } from "../core/claude/resume-model.ts";
import { beginSession, endAllSessions, endSession, rulesState } from "../core/claude/session-rules.ts";
import { readUsage } from "../core/claude/usage.ts";
import { type Owner, shortId } from "../core/model.ts";
import { Presence } from "../core/presence.ts";
import { homeOf, lastConversation, otherLaunch, reviewLaunch } from "../core/providers/launch.ts";
import { askCodexUsage } from "../core/providers/usage.ts";
import { addFolder, setFolderPath, visibleFolders } from "../core/store/folders.ts";
import { epic, topic } from "../core/store/records.ts";
import type { Store } from "../core/store/store.ts";
import { translate } from "../shared/i18n/index.ts";
import { defaultAgent, type Provider, promptFor } from "../shared/providers.ts";
import {
  type Instance,
  type InstanceState,
  isRunning,
  keptSessions,
  newlyWaiting,
  nextNumber,
  ofLaunch,
  type PageId,
  parseKept,
  parsePage,
  type Sessions,
  type Size,
} from "../shared/sessions.ts";
import { makeBaseFolder } from "./base-folder.ts";
import { errorKind, log } from "./log.ts";
import type { PreferencesFile } from "./preferences.ts";
import { Pty } from "./pty.ts";

const POLL_MS = 500;
const POLL_HIDDEN_MS = 2_000;
/** The window waits meanwhile, and the next look tries again. */
const OPEN_MS = 100;
const USAGE_MS = 5_000;
const CODEX_USAGE_MS = 5 * 60_000;
/** Sessions expire without a write. */
const EXPIRE_MS = 15_000;
/** Sessions started again that lived this long did not bring Acta down. */
const SETTLED_MS = 15_000;

export interface SessionsHost {
  store: Store;
  preferences: PreferencesFile;
  changed(sessions: Sessions): void;
  /** Something was written to the store. */
  dataChanged(): void;
  data(key: string, run: number, text: string): void;
  chooseFolder(): Promise<string | null>;
  visible(): boolean;
  /** What a session needs to reach the internet, where the person's own environment does not say. */
  environment(): Promise<Record<string, string>>;
  /** Ends once nothing replaces the agent's program: it could not start meanwhile. */
  programReady(agent: Provider): Promise<void>;
  version: string;
  /** A session of Acta's began to wait for the user. */
  waiting(): void;
}

/** One command in a session of no project: its name, how it starts, and what follows its end. */
export interface Once {
  title: string;
  launch(searchPath: string): Promise<LaunchSpec | null>;
  ended(): void;
}

export interface StartOptions {
  once?: Once | null;
  /** Codex's reviewer, instead of a conversation. */
  review?: boolean;
  /** Without it, the agent that starts by default. */
  provider?: Provider;
}

/** What only this process knows of an instance. */
interface Entry {
  shown: Instance;
  spec: LaunchSpec | null;
  searchPath: string;
  pty: Pty | null;
  conversation: string | null;
  /** The launch its commit rules are recorded under. */
  ruled: string | null;
  /** It holds its page's last conversation with its agent; the others there record nothing. */
  first: boolean;
  once: Once | null;
  review: boolean;
}

export class SessionManager {
  readonly #host: SessionsHost;
  readonly #entries = new Map<string, Entry>();
  /** Folders chosen without saving them, by project, until Acta quits. */
  readonly #unsaved = new Map<number, string>();
  #live: Sessions["live"] = [];
  #usage: Sessions["usage"] = {};
  /** Codex is asked, which starts a process: not often, and only after it worked. */
  #codexAskedAt = Number.NEGATIVE_INFINITY;
  #skipped = false;
  #presence: Presence | null = null;
  #timer: NodeJS.Timeout | null = null;
  #quitting = false;
  /** Of every start, so what a closed session still says never reaches the next one. */
  #runs = 0;
  #settled: NodeJS.Timeout | undefined;

  constructor(host: SessionsHost) {
    this.#host = host;
    const { sessions, resuming } = host.preferences.value;
    this.#skipped = resuming && sessions.length > 0;
    if (resuming) host.preferences.update({ resuming: false, sessions: [] });
    else for (const one of sessions) this.#keep(one);
    try {
      if (host.store.writable) endAllSessions(host.store);
    } catch (error) {
      // Busy: what an earlier run left goes at a later start.
      log(`sessions: launch records not cleaned (${errorKind(error)})`);
    }
    this.#watch();
  }

  get state(): Sessions {
    return {
      instances: [...this.#entries.values()].map(({ shown }) => shown),
      // One of an agent that is off is not shown, wherever it was started.
      live: this.#live.filter(({ provider }) => this.#host.preferences.value.providers.includes(provider)),
      usage: this.#usage,
      skipped: this.#skipped,
    };
  }

  /** At quit: the list of what ran survives, so it starts again next time. */
  dispose(): void {
    this.#quitting = true;
    if (this.#timer) clearTimeout(this.#timer);
    clearTimeout(this.#settled);
    for (const entry of this.#entries.values()) {
      entry.pty?.kill();
      this.#endRules(entry);
    }
    this.#host.preferences.update({ resuming: false });
    this.#endPresence();
    this.#presence?.close();
  }

  // ---- what the page asks for ----

  /** A new session on `page`; null at the limit. */
  start(
    page: PageId,
    prompt: string | null,
    { once = null, review = false, provider = defaultAgent(this.#host.preferences.value.providers) }: StartOptions = {},
  ): string | null {
    if (!once && !this.#host.preferences.value.providers.includes(provider)) return null;
    const used = [...this.#entries.values()].filter(({ shown }) => shown.page === page).map(({ shown }) => shown.n);
    const n = nextNumber(used);
    if (n === null) return null;
    const entry = this.#add(page, n, provider, { phase: "starting" });
    entry.once = once;
    entry.review = review;
    const title = once?.title ?? (review ? translate(this.#host.preferences.value, "tool.review") : null);
    if (title) entry.shown = { ...entry.shown, title };
    void this.#launch(entry, prompt);
    return entry.shown.key;
  }

  /** Ends the session and starts it again, with its page's folders as they are now. */
  restart(key: string, prompt: string | null): void {
    const entry = this.#entries.get(key);
    if (entry) void this.#launch(entry, prompt ?? entry.shown.waiting);
  }

  /** The view is ready: its process starts, at the size it will be drawn. */
  open(key: string, run: number, size: Size): void {
    const entry = this.#entries.get(key);
    if (!entry?.spec || entry.shown.run !== run || entry.shown.state.phase !== "ready") return;
    try {
      const current = () => this.#entries.get(key) === entry && entry.shown.run === run;
      entry.pty = new Pty(entry.spec, entry.searchPath, size, {
        data: (text) => {
          if (current()) this.#host.data(key, run, text);
        },
        exit: (code) => {
          if (!current()) return;
          this.#endRules(entry);
          this.#endPresence([entry]);
          this.#set(entry, { rules: null, state: { phase: "ended", code } });
        },
      });
      this.#set(entry, { waiting: null, state: { phase: "running" } });
    } catch (error) {
      log(`sessions: not started (${errorKind(error)})`);
      this.#set(entry, { state: { phase: "failed" } });
    }
  }

  input(key: string, text: string): void {
    this.#entries.get(key)?.pty?.write(text);
  }

  resize(key: string, size: Size): void {
    this.#entries.get(key)?.pty?.resize(size);
  }

  drawn(key: string, run: number, length: number): void {
    const entry = this.#entries.get(key);
    if (entry?.shown.run === run) entry.pty?.drawn(length);
  }

  /** The process ends; its last screen stays. */
  end(key: string): void {
    this.#entries.get(key)?.pty?.kill();
  }

  close(key: string): void {
    const entry = this.#entries.get(key);
    if (!entry) return;
    this.#entries.delete(key);
    entry.pty?.kill();
    this.#endRules(entry);
    this.#endPresence([entry]);
    this.#publish();
    entry.once?.ended();
  }

  /** The agents in use changed: the sessions of one that is off end, since nothing shows them any more. */
  closeUnused(): void {
    const { providers } = this.#host.preferences.value;
    for (const { shown, once } of [...this.#entries.values()]) {
      if (!once && !providers.includes(shown.provider)) this.close(shown.key);
    }
    const kept = Object.entries(this.#usage).filter(([agent]) => providers.includes(agent as Provider));
    this.#usage = Object.fromEntries(kept);
    this.#publish();
  }

  /** Folders, commit modes or pages changed: which sessions still have the rules they started with. */
  checkRules(): void {
    let changed = false;
    for (const entry of this.#entries.values()) {
      if (!entry.ruled) continue;
      const rules = rulesState(this.#host.store, entry.ruled);
      if (rules === entry.shown.rules) continue;
      entry.shown = { ...entry.shown, rules };
      changed = true;
    }
    if (changed) this.#publish();
  }

  dismissSkipped(): void {
    this.#skipped = false;
    this.#publish();
  }

  /** "Where should Claude Code start?": saved as the project's folder, or used until Acta quits. */
  chooseFolder(key: string, save: boolean): Promise<void> {
    return this.#pickFolder(key, (dir, owner) => {
      const { projectId } = this.#focus(owner);
      if (save) addFolder(this.#host.store, { owner: { level: "project", id: projectId }, path: dir }, "human");
      else this.#unsaved.set(projectId, dir);
    });
  }

  /** The active folder was not found: the user shows where it is now. */
  locate(key: string): Promise<void> {
    return this.#pickFolder(key, (dir, owner) => {
      const active = visibleFolders(this.#host.store, owner).find((seen) => seen.active);
      if (active) setFolderPath(this.#host.store, { id: active.folder.id, path: dir }, "human");
      else this.#unsaved.set(this.#focus(owner).projectId, dir);
    });
  }

  async #pickFolder(key: string, use: (dir: string, owner: Owner) => void): Promise<void> {
    const entry = this.#entries.get(key);
    const owner = entry && parsePage(entry.shown.page);
    const dir = owner && (await this.#host.chooseFolder());
    if (!dir || this.#entries.get(key) !== entry) return;
    try {
      use(dir, owner);
    } catch (error) {
      // Refused, such as a folder already on the page: the question stays.
      log(`sessions: folder not taken (${errorKind(error)})`);
      return;
    }
    this.#host.dataChanged();
    this.restart(key, null);
  }

  // ---- launches ----

  /** One that ran when Acta last quit, unless its agent was turned off since. */
  #keep(kept: string): void {
    const { page, provider } = parseKept(kept) ?? {};
    if (!page || !provider || !this.#host.preferences.value.providers.includes(provider)) return;
    const used = [...this.#entries.values()].filter(({ shown }) => shown.page === page).map(({ shown }) => shown.n);
    const n = nextNumber(used);
    if (n !== null) this.#add(page, n, provider, { phase: "kept" });
  }

  #add(page: PageId, n: number, provider: Provider, state: InstanceState): Entry {
    const key = `${page ?? "free"}#${n}`;
    const shown: Instance = {
      key,
      page,
      provider,
      n,
      title: null,
      run: 0,
      cwd: null,
      leftOut: [],
      rules: null,
      token: null,
      waiting: null,
      state,
    };
    const entry: Entry = {
      shown,
      spec: null,
      searchPath: "",
      pty: null,
      conversation: null,
      ruled: null,
      first: false,
      once: null,
      review: false,
    };
    this.#entries.set(key, entry);
    return entry;
  }

  async #launch(entry: Entry, prompt: string | null): Promise<void> {
    const { key, page, provider } = entry.shown;
    const kept = entry.shown.state.phase === "kept";
    const run = ++this.#runs;
    if (kept) this.#guardRestart();
    // The page's first session with an agent holds its last conversation; the others start their own.
    entry.first =
      !entry.review &&
      ![...this.#entries.values()].some(
        (e) => e !== entry && e.first && e.shown.page === page && e.shown.provider === provider,
      );
    entry.pty?.kill();
    this.#endRules(entry);
    // The exit of what it ran is no longer listened to, and its token goes below.
    if (entry.shown.token) this.#endPresence([entry]);
    Object.assign(entry, { pty: null, spec: null });
    this.#set(entry, {
      ...{ run, cwd: null, leftOut: [], rules: null, token: null, waiting: prompt },
      state: { phase: "starting" },
    });
    const current = () => this.#entries.get(key) === entry && entry.shown.run === run;
    try {
      await this.#host.programReady(provider);
      const [searchPath, environment] = await Promise.all([freshPath(), this.#host.environment()]);
      const resolved =
        page === null
          ? await this.#resolvePlain(entry, searchPath)
          : await this.#resolve(entry, { prompt, kept, searchPath, current });
      if (!resolved || !current()) return;
      if ("phase" in resolved) {
        this.#set(entry, { state: resolved });
        return;
      }
      const { leftOut, rules, token } = resolved;
      const spec = { ...resolved.spec, env: { ...environment, ...resolved.spec.env } };
      Object.assign(entry, { spec, searchPath });
      this.#set(entry, { cwd: spec.cwd, leftOut, rules, token, state: { phase: "ready" } });
    } catch (error) {
      if (!current()) return;
      log(`sessions: not resolved (${errorKind(error)})`);
      // A page kept from last time may be gone.
      if (errorKind(error) === "not_found") this.close(key);
      else this.#set(entry, { state: { phase: "failed" } });
    }
  }

  async #resolvePlain({ once, shown }: Entry, searchPath: string): Promise<Resolved> {
    const program = once ? null : await resolveAgent(shown.provider, searchPath);
    const spec = once ? await once.launch(searchPath) : program && plainLaunch(program);
    return spec ? { spec, leftOut: [], rules: null, token: null } : { phase: "not_found" };
  }

  /** Null once another start of the session replaced this one. */
  async #resolve(
    entry: Entry,
    {
      prompt,
      kept,
      searchPath,
      current,
    }: { prompt: string | null; kept: boolean; searchPath: string; current(): boolean },
  ): Promise<Resolved | null> {
    const { store, preferences } = this.#host;
    const { page, n, provider } = entry.shown;
    const owner = parsePage(page);
    if (!owner || !page) return { phase: "failed" };
    const { focus, projectId } = this.#focus(owner);
    const seen = visibleFolders(store, owner).map(({ folder, origin, active }) => ({
      path: folder.path,
      own: origin.level === owner.level,
      active,
    }));
    // Once the page has folders, the one used without saving it no longer counts.
    const unsaved = seen.length === 0 ? this.#unsaved.get(projectId) : undefined;
    if (unsaved) seen.push({ path: unsaved, own: true, active: true });
    if (seen.length === 0) {
      // Made only for a session that can start: a failed one leaves nothing behind.
      if (!(await resolveAgent(provider, searchPath))) return { phase: "not_found" };
      if (!current()) return null;
      const base = this.#makeBaseFolder(owner, projectId);
      if (!base) return { phase: "ask" };
      seen.push({ path: base, own: true, active: true });
    }
    const active = seen.find((folder) => folder.active);
    if (!active) return { phase: "ask" };
    const plan = await planFolders(seen);
    if (plan.cwd === null) return { phase: "missing", path: active.path };
    const program = await resolveAgent(provider, searchPath);
    if (!program) return { phase: "not_found" };

    const alwaysNew = preferences.value.newConversations && !kept;
    const token = randomUUID();
    const common = { focus, addDirs: plan.addDirs, token, instance: n, prompt: prompt && promptFor(provider, prompt) };
    // A folder used without saving it has no rules: commits are asked, as anywhere.
    const beginRules = () => (unsaved ? null : this.#beginRules(entry, owner, active.path, token));
    let launch: AgentLaunch | null;
    if (entry.review) launch = reviewLaunch(program, plan.cwd, common);
    else if (provider === "claude") {
      const conversation = entry.first
        ? await pageConversation(store, page, plan.cwd, { alwaysNew, configDir: claudeConfigDir() })
        : { id: randomUUID(), resume: false };
      const model = conversation.resume
        ? await resumeModel(
            { configDir: claudeConfigDir(), cwd: plan.cwd, id: conversation.id },
            withoutSession(process.env),
          )
        : null;
      if (!current()) return null;
      entry.conversation = conversation.id;
      const plugin = pluginDir(store.dir);
      launch = claudeLaunch(program, plan.cwd, {
        ...common,
        pluginDir: fs.existsSync(path.join(plugin, ".claude-plugin", "plugin.json")) ? plugin : null,
        settings: beginRules(),
        ...{ conversation, model },
      });
    } else {
      const at = { agent: provider, page, home: homeOf(provider) };
      const resume = entry.first && !alwaysNew ? await lastConversation(store, at) : null;
      if (!current()) return null;
      entry.conversation = resume;
      // Nothing is passed: the guard of commits asks the record which page it works for.
      beginRules();
      launch = otherLaunch(provider, program, plan.cwd, { ...common, resume });
    }
    if (!launch) return { phase: "not_found" };
    const leftOut = [...plan.notFound, ...launch.leftOut];
    // The reviewer commits nothing.
    if (entry.review) return { spec: launch.spec, leftOut: plan.notFound, rules: null, token };
    if (unsaved) return { spec: launch.spec, leftOut, rules: null, token };
    if (launch.settingsLeftOut) this.#endRules(entry);
    if (!entry.ruled) log("sessions: the page's commit rules were not passed");
    return { spec: launch.spec, leftOut, rules: entry.ruled ? "applied" : "off", token };
  }

  /** Null when none can be made, such as in a home that cannot be written: the user is asked then. */
  #makeBaseFolder(page: Owner, projectId: number): string | null {
    const { store } = this.#host;
    if (!store.writable) return null;
    try {
      // Another session of the project may have made it meanwhile.
      const there = visibleFolders(store, page).find((seen) => seen.active);
      if (there) return there.folder.path;
      const made = makeBaseFolder(store, projectId, os.homedir());
      this.#host.dataChanged();
      return made;
    } catch (error) {
      log(`sessions: base folder not made (${errorKind(error)})`);
      return null;
    }
  }

  /** The settings file to pass. Without one the session still starts, and the guard asks for every commit. */
  #beginRules(entry: Entry, page: Owner, folder: string, token: string): string | null {
    try {
      const file = beginSession(this.#host.store, { token, page, folder });
      entry.ruled = token;
      return file;
    } catch (error) {
      log(`sessions: commit rules not written (${errorKind(error)})`);
      return null;
    }
  }

  #endRules(entry: Entry): void {
    if (!entry.ruled) return;
    try {
      endSession(this.#host.store, entry.ruled);
    } catch (error) {
      log(`sessions: a launch record stays (${errorKind(error)})`);
    }
    entry.ruled = null;
  }

  #focus({ level, id }: Owner): { focus: Focus; projectId: number } {
    const { store } = this.#host;
    const project = (projectId: number) => ({ project: shortId("project", projectId) });
    if (level === "project") return { focus: project(id), projectId: id };
    if (level === "epic") {
      const { projectId } = epic(store, id);
      return { focus: { ...project(projectId), epic: shortId("epic", id) }, projectId };
    }
    const { projectId, epicId } = topic(store, id);
    const above = epicId === null ? {} : { epic: shortId("epic", epicId) };
    return { focus: { ...project(projectId), ...above, topic: shortId("topic", id) }, projectId };
  }

  /** On disk, with the list, before a session starts again: a crash in between is seen next time. */
  #guardRestart(): void {
    const { preferences } = this.#host;
    if (!preferences.value.resuming) {
      preferences.update({ resuming: true });
      preferences.flush();
    }
    clearTimeout(this.#settled);
    this.#settled = setTimeout(() => preferences.update({ resuming: false }), SETTLED_MS);
    this.#settled.unref();
  }

  // ---- state ----

  #set(entry: Entry, patch: Partial<Instance>): void {
    entry.shown = { ...entry.shown, ...patch };
    this.#publish();
    const { phase } = patch.state ?? {};
    if (phase === "ended" || phase === "failed" || phase === "not_found") entry.once?.ended();
  }

  #publish(): void {
    if (this.#quitting) return;
    const { preferences } = this.#host;
    const kept = keptSessions(this.state.instances);
    if (kept.join() !== preferences.value.sessions.join()) preferences.update({ sessions: kept });
    this.#host.changed(this.state);
  }

  // ---- presence ----

  /** Ended with their terminal, whose hooks may have no time to say so. */
  #endPresence(entries: Iterable<Entry> = this.#entries.values()): void {
    try {
      for (const { shown } of entries) {
        if (shown.token) this.#presence?.endLaunch(shown.token, Date.now());
      }
      // The watch sees what other processes write, not this.
      if (this.#presence && !this.#quitting) this.#read(this.#presence.live(Date.now()));
    } catch (error) {
      log(`sessions: presence not ended (${errorKind(error)})`);
    }
  }

  #watch(): void {
    let version = -1;
    let readAt = 0;
    let usageAt = 0;
    const tick = () => {
      if (Date.now() - usageAt >= USAGE_MS) {
        usageAt = Date.now();
        this.#readUsage();
      }
      try {
        const now = Date.now();
        if (!this.#presence) {
          this.#presence = this.#host.store.openBeside((dir, key) => new Presence(dir, key, OPEN_MS));
          this.#presence.prune(now);
        }
        const next = this.#presence.dataVersion();
        if (next !== version || now - readAt >= EXPIRE_MS) {
          version = next;
          readAt = now;
          this.#read(this.#presence.live(now));
        }
      } catch (error) {
        // Busy, or a file that is being replaced: the next look tells.
        if (version !== -2) log(`sessions: presence not read (${errorKind(error)})`);
        version = -2;
      }
      this.#timer = setTimeout(tick, this.#host.visible() ? POLL_MS : POLL_HIDDEN_MS);
    };
    this.#timer = setTimeout(tick, POLL_MS);
  }

  #readUsage(): void {
    const claude = this.#host.preferences.value.providers.includes("claude") && readUsage(this.#host.store.dir);
    const { claude: _, ...others } = this.#usage;
    const usage = { ...others, ...(claude && { claude }) };
    if (JSON.stringify(usage) === JSON.stringify(this.#usage)) return;
    this.#usage = usage;
    this.#publish();
  }

  async #askCodex(): Promise<void> {
    if (Date.now() - this.#codexAskedAt < CODEX_USAGE_MS) return;
    this.#codexAskedAt = Date.now();
    const env = { ...withoutSession(process.env), ...(await this.#host.environment()) };
    const codex = await askCodexUsage(this.#host.version, env).catch(() => null);
    if (!codex || this.#quitting || !this.#host.preferences.value.providers.includes("codex")) return;
    this.#usage = { ...this.#usage, codex };
    this.#publish();
  }

  #read(live: Sessions["live"]): void {
    if (JSON.stringify(live) === JSON.stringify(this.#live)) return;
    const waiting = newlyWaiting(this.#live, live);
    const rested = live.some(
      ({ id, provider, state }) =>
        provider === "codex" && state === "idle" && this.#live.some((was) => was.id === id && was.state === "working"),
    );
    if (rested && this.#host.preferences.value.providers.includes("codex")) void this.#askCodex();
    this.#live = live;
    if (waiting.length > 0 && this.#host.preferences.value.flashWaiting) this.#host.waiting();
    for (const entry of this.#entries.values()) {
      // `/clear` gives a session a new id: its page resumes that one.
      const id = isRunning(entry.shown) ? ofLaunch(live, entry.shown.token)?.id : undefined;
      if (!id || id === entry.conversation || !isUuid(id)) continue;
      entry.conversation = id;
      if (entry.first && entry.shown.page)
        keepConversation(this.#host.store, entry.shown.page, id, entry.shown.provider);
    }
    this.#publish();
  }
}

type Resolved = { spec: LaunchSpec; leftOut: string[]; rules: Instance["rules"]; token: string | null } | InstanceState;
