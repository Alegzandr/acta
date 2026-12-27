import fs from "node:fs";
import path from "node:path";
import {
  app,
  type BrowserWindow,
  clipboard,
  dialog,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  ipcMain,
  nativeTheme,
  shell,
} from "electron";
import { type Answer, isText } from "../core/answer.ts";
import { type ApiName, api, isApiName, isCommand } from "../core/api.ts";
import { DB_FILE, type OpenConfig, saysDamaged } from "../core/db.ts";
import { toWire, type WireError } from "../core/error.ts";
import type { TrashRef } from "../core/model.ts";
import { TOOLS } from "../core/prereqs/tools.ts";
import { allFolders, folder } from "../core/store/folders.ts";
import type { Erased } from "../core/store/maintenance.ts";
import { type OpenFiles, openFiles } from "../core/store/open-files.ts";
import type { Store } from "../core/store/store.ts";
import { appMasks } from "../core/vault/masks.ts";
import { openInVsCode } from "../core/vscode.ts";
import type { Lost, Notice } from "../shared/exchange.ts";
import { translate } from "../shared/i18n/index.ts";
import type { AppInfo, Changed, Reply, Result } from "../shared/ipc.ts";
import { classifyLink } from "../shared/links.ts";
import { isEdit } from "../shared/menus.ts";
import { type Asked, opening } from "../shared/opening.ts";
import { forgetRecords, type Preferences } from "../shared/preferences.ts";
import { isProvider, type Provider } from "../shared/providers.ts";
import { claudeRuns, type PageId, parsePage, type Size } from "../shared/sessions.ts";
import type { FileKept, FileProblem } from "../shared/vault.ts";
import { AgentSetups, type AgentWork } from "./agent-setup.ts";
import { ExchangeDesk, handleExchange, mayWrite } from "./exchange.ts";
import type { ExchangeWork } from "./exchange-work.ts";
import { FileDesk, handleFiles } from "./files.ts";
import { SettingsKeeper } from "./folders.ts";
import { errorKind, log } from "./log.ts";
import { parseMenus, setMenus } from "./menus.ts";
import type { Network } from "./network.ts";
import { openFile, showFile } from "./open-file.ts";
import type { PreferencesFile } from "./preferences.ts";
import { APP_ORIGIN } from "./protocol.ts";
import { Reader } from "./reader.ts";
import type { ReaderThread } from "./reader-start.ts";
import { ReadyDesk } from "./ready.ts";
import { SessionManager } from "./sessions.ts";
import { startVault } from "./vault/index.ts";
import type { VaultSession } from "./vault/session.ts";
import { handleVoice, VoiceDesk } from "./voice/index.ts";
import { startWeb, type Web } from "./web/index.ts";
import type { WindowZoom } from "./zoom.ts";

/** How often another process's commits are looked for, window visible. */
const POLL_MS = 100;
const POLL_HIDDEN_MS = 2_000;
/** What needs the user asks for it within this time of a key or a click. */
const ASKED_MS = 3_000;
/** What every window shows, whatever its page: given with the first answer, in place of a question each. */
const FIRST = (["records.trees", "seen.unread", "vault.projects", "people.count"] as const).map((name) => ({
  ...{ name, args: null },
}));
/** Then the page asks by itself: something keeps writing. */
const FIRST_TRIES = 2;
/** In the database: the name of a device can be a person's. */
const MICROPHONE = "voice.microphone";

export interface Context {
  window: BrowserWindow;
  zoom: WindowZoom;
  preferences: PreferencesFile;
  store: Store | null;
  readerThread: ReaderThread;
  network: Network;
  openError: WireError | null;
  config: OpenConfig;
  lost: Lost | null;
  /** Said once. */
  notice: Notice | null;
  /** The records are new ones: what the preferences keep of the others is forgotten. */
  fresh: boolean;
  /** Quits, then starts Acta again. */
  restart(): void;
  /** Part of the open database cannot be read. */
  damaged(): void;
  /** Before an import, away from the main process. */
  snapshotFirst(): Promise<void>;
  /** Deletes from the trash for good, then the older snapshots, as far from it. */
  eraseSnapshots(records: TrashRef[]): Promise<Erased>;
  /** Where backups and imports are done. */
  exchangeWork(): ExchangeWork;
  /** A new version is on the disk. */
  updateReady(): boolean;
  /** Goes on with a new store, or looks for the database again; the page opens again. */
  reopen(store?: Store | "empty", notice?: Notice): Running | null;
  showLog(): void;
  /** Acta's setup in an agent; null where this Acta may not do it. */
  agentWork(agent: Provider, store: Store): AgentWork | null;
  /** Where copies opened in another app are, in the data folder. */
  openDir: string;
  /** The models of dictation, whisper.cpp, and the native modules of a packaged app. */
  voice: { dir: string; library: string; nativeDir: string | null };
  /** The first launch of this version, on a computer that had an older one. */
  updated: boolean;
}

const NO_SUCH_CALL: Result<never> = {
  error: { code: "internal", message: "internal error (no such call)", data: {} },
};

/** What Acta ends as it quits. */
export interface Running {
  reader: Reader;
  sessions: SessionManager;
  settings: SettingsKeeper;
  vault: VaultSession | null;
  web: Web;
  files: FileDesk;
  voice: VoiceDesk;
  agents: AgentSetups;
  ready: ReadyDesk;
  exchange: ExchangeDesk;
  /** The app itself wrote data, or found linked folders again. */
  changed(what?: { folders?: boolean }): void;
}

/** Null without a database. Called again once there is one. */
export function handleIpc(context: Context): Running | null {
  const { window, zoom, preferences, store, network, openError, agentWork, openDir, updated, voice: voiceAt } = context;
  let { notice, fresh } = context;
  /** The reset signed out of the chat too, which then starts as new. */
  const signedOut = fresh && store !== null && !fs.existsSync(path.join(store.dir, "webview"));
  const send = (channel: string, ...args: unknown[]) => {
    if (!window.isDestroyed()) window.webContents.send(channel, ...args);
  };
  let settings: SettingsKeeper | null = null;
  let exchange: ExchangeDesk | null = null;
  let ready: ReadyDesk | null = null;
  let providersChanged = () => {};
  /** The page's first answers, until it takes them or the data changes. */
  let early: Promise<(Asked & { answer: Answer | null })[]> | null = null;
  let changes = 0;
  const dataChanged: Running["changed"] = (what) => {
    // Before anything else reads it: what was allowed on other terms has ended.
    vault?.broker.dataChanged();
    followNetwork();
    early = null;
    changes++;
    send("changed");
    settings?.check(what);
  };
  /** Only the page's own top frame may ask. */
  const trusted = (event: IpcMainInvokeEvent | IpcMainEvent) =>
    event.senderFrame !== null &&
    event.senderFrame === window.webContents.mainFrame &&
    event.senderFrame.url.startsWith(`${APP_ORIGIN}/`);
  const handle = <T>(channel: string, action: (...args: unknown[]) => T) => {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, (event, ...args) => {
      if (!trusted(event)) throw new Error("refused");
      const writing = mayWrite(channel, args[0]) ? exchange?.writing : null;
      return writing ? writing.then(() => action(...args)) : action(...args);
    });
  };

  /** For what has no answer. */
  const on = (channel: string, action: (...args: unknown[]) => void) =>
    ipcMain.on(channel, (event, ...args) => {
      if (trusted(event)) action(...args);
    });

  const failed = (name: ApiName | "info", kind: string) => {
    log(`${name}: ${kind}`);
    if (saysDamaged(kind)) context.damaged();
  };
  const reader = store && new Reader(store, context.readerThread, failed);
  const askFirst = () =>
    Promise.all(
      [...FIRST, ...opening(fresh ? null : preferences.value.layout)].map(async (asked) => ({
        ...{ ...asked, answer: (await reader?.answer(asked.name, asked.args)) ?? null },
      })),
    );
  // On their way while the page loads its code.
  early = askFirst();
  /** Without them the page still opens. */
  const keptFiles = (): OpenFiles => {
    try {
      return store ? openFiles(store) : {};
    } catch (error) {
      failed("info", errorKind(error));
      return {};
    }
  };
  handle("info", async (): Promise<AppInfo> => {
    // Here, after the page before this one wrote its own as it closed.
    if (fresh) preferences.update(forgetRecords(preferences.value));
    if (fresh && signedOut) preferences.update({ chatStarted: false, chatHelpRead: false });
    fresh = false;
    const said = notice;
    notice = null;
    let first: Awaited<ReturnType<typeof askFirst>> = [];
    // The page heard of a change before it had anything to ask again: older answers are not for it.
    for (let tries = 0; tries < FIRST_TRIES; tries++) {
      const asOf = changes;
      first = await (early ?? askFirst());
      early = null;
      if (asOf === changes) break;
      first = [];
    }
    return {
      version: app.getVersion(),
      updated,
      platform: process.platform,
      preferences: preferences.value,
      ...{ openError, lost: context.lost, notice: said },
      first: first.flatMap(({ answer, ...asked }) => (answer ? [{ ...asked, answer }] : [])),
      openFiles: keptFiles(),
    };
  });

  handle("call", async (name, args, tag): Promise<Reply<unknown>> => {
    if (!isApiName(name) || !store || !reader) return NO_SUCH_CALL;
    if (isText(name)) return reader.answer(name, args, typeof tag === "string" ? tag : undefined);
    try {
      const ok = await (api[name] as (store: Store, args: unknown) => unknown)(store, args);
      // False: the command had nothing to write.
      // Reading a page marks it as seen: nothing else on screen says so.
      if (name === "seen.mark") ok !== false && send("changed", "seen" satisfies Changed);
      else if (isCommand(name) && ok !== false) dataChanged();
      return { ok };
    } catch (error) {
      const wire = toWire(error);
      if (wire.code === "internal") failed(name, errorKind(error));
      return { error: wire };
    }
  });

  handle("zoom", () => zoom.state);
  handle("preferences", (patch) => {
    const { zoom: before, providers } = preferences.value;
    const next = preferences.update(patch as Partial<Preferences>);
    nativeTheme.themeSource = next.theme;
    send("preferences", next);
    if (next.zoom !== before) zoom.chosen();
    if (next.providers.join() !== providers.join()) providersChanged();
    if ((patch as Partial<Preferences>).vaultLock) vault?.session.touch();
    return next;
  });

  // Only on the user's own key or click, never on the page's.
  let usedAt = 0;
  window.webContents.on("input-event", (_event, { type }) => {
    if (type === "rawKeyDown" || type === "keyDown" || type === "mouseDown" || type === "mouseUp") usedAt = Date.now();
  });
  const asked = () => Date.now() - usedAt < ASKED_MS;

  handle("openLink", async (url) => {
    const target = classifyLink(typeof url === "string" ? url : "");
    if (!asked() || (target.kind !== "web" && target.kind !== "mail")) return false;
    await shell.openExternal(target.url);
    return true;
  });
  handle("mailApp", () => app.getApplicationNameForProtocol("mailto:"));
  handle("copyText", async (text) => {
    if (typeof text === "string") await clipboard.writeText(text);
  });
  handle("paste", (plain) => {
    if (!asked()) return;
    if (plain === true) window.webContents.pasteAndMatchStyle();
    else window.webContents.paste();
  });

  handle("edit", (action) => {
    if (isEdit(action)) window.webContents[action]();
  });
  if (process.platform === "darwin") {
    handle("menus", (menus) =>
      setMenus(parseMenus(menus), preferences.value.language, (id) => {
        usedAt = Date.now();
        send("menu", id);
      }),
    );
  }

  let sessions: SessionManager | null = null;
  const terminalOf = (token: string) => sessions?.state.instances.find((one) => one.token === token) ?? null;
  const flash = () => {
    if (process.platform === "win32" && !window.isDestroyed() && !window.isFocused()) window.flashFrame(true);
  };
  const vault =
    store &&
    startVault({
      ...{ window, store, preferences, send, onWrite: dataChanged, onLock: () => network.forgetSignIn() },
      terminal: terminalOf,
      asked: () => preferences.value.flashWaiting && flash(),
      byUser: asked,
    });
  function followNetwork(): void {
    if (!store) return;
    try {
      network.follow(store, (entry) => vault?.session.passwordFor(entry) ?? null);
    } catch (error) {
      // What was written stays written, and Acta starts.
      log(`network: setting not followed (${errorKind(error)})`);
    }
  }
  followNetwork();
  const vaultResult = async <T>(name: string, run: () => T | Promise<T>): Promise<Result<T>> => {
    try {
      return { ok: await run() };
    } catch (error) {
      const wire = toWire(error);
      if (wire.code === "internal") log(`vault ${name}: ${errorKind(error)}`);
      return { error: wire };
    }
  };
  handle("vault", async (name, args): Promise<Result<unknown>> => {
    if (!vault || typeof name !== "string" || !Object.hasOwn(vault.actions, name)) return NO_SUCH_CALL;
    const action = vault.actions[name as keyof typeof vault.actions] as (args: unknown) => unknown;
    return vaultResult(name, () => action(args));
  });
  // The preload finds the path of a file dropped on the page: the page cannot name one itself.
  handle("vault.drop", (id, file): Promise<Result<FileKept | FileProblem | null>> | Result<never> =>
    vault && Number.isSafeInteger(id) && typeof file === "string" && file !== ""
      ? vaultResult("drop", () => vault.files.take(id as number, file))
      : NO_SUCH_CALL,
  );

  handle("update.ready", () => context.updateReady());
  handle("update.restart", () => {
    if (!asked() || !context.updateReady()) return null;
    const installing = ready?.installing ?? null;
    if (!installing) context.restart();
    return installing;
  });
  handle("showLog", () => asked() && context.showLog());
  exchange = new ExchangeDesk({
    ...{ window, store, vault: vault?.session ?? null, config: context.config, lost: context.lost },
    dataChanged,
    restart: context.restart,
    snapshotFirst: context.snapshotFirst,
    eraseSnapshots: context.eraseSnapshots,
    work: context.exchangeWork,
    installing: () => ready?.installing ?? null,
    keepSettings: (on) => settings?.pause(!on),
    reopen: (next, said) => context.reopen(next, said)?.vault ?? null,
  });
  handleExchange(exchange, () => void (store ?? context.reopen()), handle, asked);

  if (!store || !reader) return null;
  handle("network.route", () => network.route());
  handle("network.test", () =>
    network.test((place, answer) => send("network.answer", place, answer), preferences.value.providers),
  );
  handle("showDatabase", () => asked() && shell.showItemInFolder(path.join(store.dir, DB_FILE)));
  handle("openFile", (id, file) => asked() && openFile(store, id, file));
  handle("showFile", (id, file) => asked() && showFile(store, id, file));
  const pickFolder = async () => {
    const { filePaths } = await dialog.showOpenDialog(window, {
      title: translate(preferences.value, "folders.picker"),
      properties: ["openDirectory", "createDirectory"],
    });
    return filePaths[0] ?? null;
  };
  handle("pickFolder", () => (asked() ? pickFolder() : null));
  handle("openInVsCode", (id) => asked() && openInVsCode(folder(store, id as number).path));
  watch(window, store, () => {
    vault?.session.checkVault();
    dataChanged();
  });
  const running = new SessionManager({
    store,
    preferences,
    changed: (state) => {
      send("sessions", state);
      ready?.sessionsChanged();
    },
    dataChanged,
    data: (key, run, text) => send("sessions.data", key, run, text),
    chooseFolder: pickFolder,
    visible: () => isShown(window),
    environment: () => network.terminalEnv(),
    programReady: async (agent) => (agent === "claude" ? ready?.replaced() : undefined),
    version: app.getVersion(),
    waiting: flash,
  });
  sessions = running;
  handleSessions(running, handle, on);
  const web = startWeb(
    {
      ...{ window, zoom, store, preferences, send, asked },
      pageOfLaunch: (token) => terminalOf(token)?.page ?? null,
      fetch: (url, options) => network.fetch(url, options),
      desk: vault && { broker: vault.broker, masks: appMasks, route: (url) => network.direct(url) },
    },
    handle,
    on,
  );
  const files = new FileDesk({
    window,
    store,
    language: () => preferences.value.language,
    root: openDir,
    copiesChanged: (copies) => send("files.copies", copies),
    event: (event) => send("files.event", event),
    dataChanged: dataChanged,
  });
  handleFiles(files, handle, asked);
  const voice = new VoiceDesk({
    ...voiceAt,
    preferences,
    fetch: (url, options) => network.fetch(url, options),
    changed: (state) => send("voice.state", state),
    microphone: {
      get: () => store.localValue(MICROPHONE),
      set: (id) => store.setLocalValue(MICROPHONE, id),
    },
    ...(!app.isPackaged && { dev: { model: process.env.ACTA_VOICE_MODEL, url: process.env.ACTA_VOICE_URL } }),
  });
  window.webContents.on("did-navigate", () => voice.leave());
  handleVoice(voice, voiceAt.dir, handle, on, asked);
  const agents = new AgentSetups({
    work: (agent) => agentWork(agent, store),
    agents: () => preferences.value.providers,
    changed: (states) => send("agents.setups", states),
  });
  handle("agents.setups", () => agents.states);
  handle("agents.check", () => agents.check());
  handle(
    "agents.install",
    (agent, project) =>
      asked() && isProvider(agent) && agents.install(agent, Number.isSafeInteger(project) ? Number(project) : null),
  );
  handle("agents.remove", (agent) => asked() && isProvider(agent) && agents.remove(agent));
  ready = new ReadyDesk(
    {
      agents: () => preferences.value.providers,
      folders: () => allFolders(store).map(({ path }) => path),
      changed: (state) => send("ready", state),
      session: (once) => running.start(null, null, { once }),
      updates: () => preferences.value.providers.includes("claude") && !preferences.value.keepClaudeVersion,
      claudeRuns: () => claudeRuns(running.state),
      environment: () => network.terminalEnv(),
    },
    !app.isPackaged,
  );
  handle("ready.state", () => ready.state);
  handle("ready.check", (soon) => (soon === true ? ready.checkSoon() : ready.check()));
  handle("ready.install", (tool, command) => {
    const known = TOOLS.find((one) => one === tool);
    return asked() && known && typeof command === "string" ? ready.install(known, command) : null;
  });
  handle("ready.signIn", (agent) => (asked() && isProvider(agent) ? ready.signIn(agent) : null));
  window.on("focus", () => agents.focused());
  providersChanged = () => {
    running.closeUnused();
    web.closeUnused();
    settings?.check({ folders: true });
    send("agents.setups", agents.states);
    void Promise.all([agents.check(), ready?.check()]);
  };
  settings = new SettingsKeeper(
    store,
    () => running.checkRules(),
    () => preferences.value.providers.includes("claude"),
  );
  return {
    ...{
      reader,
      sessions: running,
      settings,
      vault: vault?.session ?? null,
      web,
      files,
      voice,
      agents,
      ready,
      exchange,
    },
    changed: dataChanged,
  };
}

export type Register = (channel: string, action: (...args: unknown[]) => unknown) => void;

/** What the page sends is checked here: a wrong argument is dropped. */
export function handleSessions(sessions: SessionManager, handle: Register, on: Register): void {
  const text = (value: unknown, max = 1_000): value is string => typeof value === "string" && value.length <= max;
  const page = (value: unknown): value is PageId => value === null || parsePage(value) !== null;
  const count = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
  const size = (value: unknown): value is Size => {
    const { cols, rows } = (value ?? {}) as Partial<Size>;
    return count(cols) && count(rows) && cols >= 2 && rows >= 1 && cols <= 1_000 && rows <= 1_000;
  };
  /** A first message is one of Acta's own commands, on one line. */
  const prompt = (value: unknown) => (text(value) && /^\/acta:\P{Cc}*$/u.test(value) ? value : null);

  handle("sessions.state", () => sessions.state);
  handle("sessions.start", (at, first, agent) =>
    page(at) ? sessions.start(at, prompt(first), isProvider(agent) ? { provider: agent } : {}) : null,
  );
  handle("sessions.review", (at) =>
    page(at) && at !== null ? sessions.start(at, null, { provider: "codex", review: true }) : null,
  );
  handle("sessions.restart", (key, first) => text(key) && sessions.restart(key, prompt(first)));
  handle("sessions.end", (key) => text(key) && sessions.end(key));
  handle("sessions.close", (key) => text(key) && sessions.close(key));
  handle("sessions.chooseFolder", (key, save) => text(key) && sessions.chooseFolder(key, save === true));
  handle("sessions.locate", (key) => text(key) && sessions.locate(key));
  handle("sessions.dismissSkipped", () => sessions.dismissSkipped());
  on("sessions.open", (key, run, at) => text(key) && count(run) && size(at) && sessions.open(key, run, at));
  on("sessions.resize", (key, at) => text(key) && size(at) && sessions.resize(key, at));
  on("sessions.input", (key, typed) => text(key) && text(typed, Number.MAX_SAFE_INTEGER) && sessions.input(key, typed));
  on("sessions.drawn", (key, run, n) => text(key) && count(run) && count(n) && sessions.drawn(key, run, n));
}

const isShown = (window: BrowserWindow) => !window.isDestroyed() && window.isVisible() && !window.isMinimized();

/** Tells the page when another process (an agent, the CLI) committed. A failure, as of a busy database, is tried again. */
export function watch(window: BrowserWindow, store: Pick<Store, "dataVersion">, changed: () => void): void {
  let last: number | null = null;
  let failing = false;
  const tick = (first = false) => {
    if (window.isDestroyed()) return;
    try {
      const now = store.dataVersion();
      if (now !== last && !first) changed();
      last = now;
      failing = false;
    } catch (error) {
      if (!failing) log(`watch: not told (${errorKind(error)})`);
      failing = true;
    }
    setTimeout(tick, isShown(window) ? POLL_MS : POLL_HIDDEN_MS);
  };
  tick(true);
}
