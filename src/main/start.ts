import fs from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { app, type BrowserWindow, dialog, shell } from "electron";
import { claudeConfigDir } from "../core/claude/launch.ts";
import { writePlugin } from "../core/claude/plugin.ts";
import { runAgent, runClaude } from "../core/claude/setup.ts";
import { DB_FILE, saysDamaged } from "../core/db.ts";
import { ActaError, toWire, type WireError } from "../core/error.ts";
import type { TrashRef } from "../core/model.ts";
import { setNativeDir } from "../core/native.ts";
import { proxyAtLaunch } from "../core/net/settings.ts";
import { userStore } from "../core/open.ts";
import { APP_KEY, currentOs, exportedCli, linuxDataHome, logFile, NO_FOCUS } from "../core/paths.ts";
import { readableSnapshot, unreadableName } from "../core/recover.ts";
import { dropRequest, eraseIfRequested, forgetRequest } from "../core/reset.ts";
import { dailyDue } from "../core/snapshots.ts";
import type { Erased } from "../core/store/maintenance.ts";
import { Store } from "../core/store/store.ts";
import { modelsDir } from "../core/voice/models.ts";
import type { Lost, Notice } from "../shared/exchange.ts";
import { translator } from "../shared/i18n/index.ts";
import type { Provider } from "../shared/providers.ts";
import { type AgentWork, claudeWork, otherWork } from "./agent-setup.ts";
import { exportCliInBackground } from "./cli-export.ts";
import { writeDesktopEntry } from "./desktop-entry.ts";
import { ExchangeThread } from "./exchange-start.ts";
import { NOTICE_KEY } from "./exchange-work.ts";
import { followFolders } from "./folders.ts";
import { base, dir, preferences } from "./home.ts";
import { handleIpc, type Running } from "./ipc.ts";
import { errorKind, log } from "./log.ts";
import type { MaintenanceDone, MaintenanceInput } from "./maintenance.ts";
import { setMenus } from "./menus.ts";
import { Network } from "./network.ts";
import type { ReaderThread } from "./reader-start.ts";
import { RELEASES_URL, Updater } from "./update.ts";
import { UpdaterWindow } from "./updater-window.ts";
import { forgetHello } from "./vault/index.ts";
import { installed } from "./velopack.ts";
import type { OpenedWindow } from "./window.ts";

/**
 * The launch from the moment the window is on its way: the reset that was asked
 * for, the update, the database, and what the page asks. Loaded by main.ts
 * once Chromium has started the page's process, which takes longer than this
 * file does.
 */
interface OpenedStore {
  store: Store | null;
  openError: WireError | null;
  lost: Lost | null;
}

const config = () => userStore({ released: app.isPackaged });

/** `empty`: the data of an earlier Acta is not brought over, as after a reset. */
function openStore({ empty = false, whole = false } = {}): OpenedStore {
  try {
    const started = performance.now();
    const { legacy, ...found } = config();
    const own = { ...found, whole };
    const store = Store.open(legacy && !empty ? { ...own, legacy } : own);
    log(`database: ${store.outcome} (${Math.round(performance.now() - started)} ms)`);
    return { store, openError: null, lost: null };
  } catch (error) {
    const openError = toWire(error);
    log(`database: not opened (${openError.code}, ${errorKind(error)})`);
    const lost = openError.code === "key_missing" || openError.code === "key_wrong";
    return {
      ...{ store: null, openError },
      lost: lost
        ? {
            ...{ file: path.join(dir, DB_FILE), keptAs: unreadableName(Date.now()) },
            snapshot: readableSnapshot(config())?.takenAt ?? null,
          }
        : null,
    };
  }
}

/** The sessions that Acta ended as it quit may still be closing. */
const ERASE_TRIES = 10;
const ERASE_RETRY_MS = 500;

/** Without its file, or once the database forgets that it asked (see `start`), nothing is erased later. */
function giveUpReset(): void {
  try {
    dropRequest(dir);
  } catch (error) {
    log(`reset: request not deleted (${errorKind(error)})`);
  }
}

/** Before anything opens the database. */
async function resetIfAsked(): Promise<"erased" | "failed" | null> {
  try {
    const { keys } = config();
    let erased = eraseIfRequested(dir, keys);
    for (let n = 1; n < ERASE_TRIES && erased && !erased.done && erased.why === "busy"; n++) {
      await new Promise((done) => setTimeout(done, ERASE_RETRY_MS));
      erased = eraseIfRequested(dir, keys);
    }
    if (!erased) return null;
    if (!erased.done) giveUpReset();
    log(erased.done ? `reset: data erased (${erased.left} left)` : `reset: not done (${erased.why})`);
    if (erased.done && erased.vault) void forgetHello(erased.vault);
    return erased.done ? "erased" : erased.why === "busy" ? "failed" : null;
  } catch (error) {
    log(`reset: failed (${errorKind(error)})`);
    // Without the database, part of it is done: the next start ends it.
    if (fs.existsSync(path.join(dir, DB_FILE))) giveUpReset();
    return "failed";
  }
}

/** What the database was given to say after a restart. */
function takeNotice(store: Store | null): Notice | null {
  try {
    const text = store?.localValue(NOTICE_KEY);
    if (!store || !text) return null;
    store.setLocalValue(NOTICE_KEY, null);
    return JSON.parse(text) as Notice;
  } catch {
    return null;
  }
}

/** Given to the next start: the database is damaged somewhere. */
const CHECK_DATA = "--check-data";

/** The system starts the AppImage, not what is mounted from it. */
function restart({ check = false } = {}): void {
  const { APPIMAGE } = process.env;
  const same = app.isPackaged ? [] : process.argv.slice(1).filter((arg) => arg !== CHECK_DATA);
  app.relaunch({
    args: check ? [...same, CHECK_DATA] : same,
    ...(app.isPackaged && APPIMAGE && { execPath: APPIMAGE }),
  });
  app.quit();
}

/** There is no page to say it. */
export function sayNoStart(why: "failed" | "read_only"): void {
  const t = translator(preferences.value.language, preferences.value.providers);
  if (why === "read_only") dialog.showErrorBox(t("openfail.title"), t("openfail.read_only", { folder: dir }));
  else dialog.showErrorBox(t("start_failed.title"), t("start_failed.text", { file: logFile(currentOs, base) }));
}

/** Said once: the lists that show nothing do not say why. */
let damageSaid = false;
async function sayDamaged(window: BrowserWindow): Promise<void> {
  if (damageSaid || window.isDestroyed()) return;
  damageSaid = true;
  const t = translator(preferences.value.language, preferences.value.providers);
  const { response } = await dialog.showMessageBox(window, {
    ...{ type: "warning" as const, message: t("damaged.title"), detail: t("damaged.body") },
    ...{ buttons: [t("damaged.restart"), t("damaged.later")], defaultId: 0, cancelId: 1, noLink: true },
  });
  if (response === 0) restart({ check: true });
}

/** The end to end test of the packaged app serves its feed on this machine. */
const testFeed = /^http:\/\/127\.0\.0\.1:\d+\/$/.exec(process.env.ACTA_UPDATE_FEED ?? "")?.[0];

const network = new Network(dir);

/** The proxy the person set, before the database is open. */
function startNetwork(): void {
  try {
    network.start(proxyAtLaunch(config()));
  } catch (error) {
    // Said when the database is opened.
    log(`network: setting not read (${errorKind(error)})`);
    network.start(null);
  }
}

/** True when Acta is about to be replaced; else the window that said what the launch waited for, if one did. */
async function updating(
  { takesFocus, startedByUpdater }: Pick<Early, "takesFocus" | "startedByUpdater">,
  ready: () => void,
): Promise<true | UpdaterWindow | null> {
  const current = app.isPackaged ? installed() : null;
  if (!current) return null;
  const said = new UpdaterWindow(preferences.value, takesFocus);
  const channel = { windows: "win-x64", macos: `osx-${process.arch}`, linux: "linux-x64" }[currentOs];
  const replaced = await new Updater({
    installed: current,
    dir: path.join(dir, "update"),
    channel,
    base: testFeed ?? RELEASES_URL,
    fetch: (url, init) => network.fetch(url, init),
    log,
    tell: (step) => said.show(step),
    ready,
  }).atLaunch(startedByUpdater);
  return replaced || said;
}

const AFTER_START_MS = 5_000;

// A file of its own, with its own copy of this module (scripts/build.mjs).
if (app.isPackaged) setNativeDir(process.resourcesPath);

/** What main.ts has ready before this file is loaded. */
export interface Early {
  /** The first launch of this version, on a computer that had an older one. */
  updated: boolean;
  startedByUpdater: boolean;
  takesFocus: boolean;
  readerThread: ReaderThread;
  /** The window, not shown yet, whose page is loading. */
  page: OpenedWindow;
  letPageAsk(): void;
}

export async function start({
  updated,
  startedByUpdater,
  takesFocus,
  readerThread,
  page,
  letPageAsk,
}: Early): Promise<void> {
  const { window, zoom } = page;
  // Without a menu, macOS has no key to copy, paste or quit.
  if (currentOs === "macos") setMenus([], preferences.value.language, () => {});
  const reset = await resetIfAsked();
  startNetwork();
  let downloaded = false;
  let tellReady = () => {};
  const update =
    reset === "erased"
      ? null
      : await updating({ takesFocus, startedByUpdater }, () => {
          downloaded = true;
          tellReady();
        });
  if (update === true) return;
  let empty = reset === "erased";
  const whole = process.argv.includes(CHECK_DATA);
  const first = openStore({ empty, whole });
  update?.giveWayTo(window);
  page.allowShow();
  tellReady = () => !window.isDestroyed() && window.webContents.send("update.ready");
  let running: Running | null = null;
  let store: Store | null = null;
  function begin(opened: OpenedStore, notice: Notice | null, fresh: boolean): Running | null {
    const { store: open } = opened;
    store = open;
    running = handleIpc({
      ...{ window, zoom, preferences, network, config: config(), ...opened, notice, fresh },
      ...{
        readerThread,
        agentWork,
        openDir: path.join(dir, "open"),
        snapshotFirst,
        eraseSnapshots,
        exchangeWork,
        updated,
      },
      restart: () => restart(),
      damaged: () => void sayDamaged(window),
      updateReady: () => downloaded,
      voice: {
        dir: modelsDir(dir),
        library: app.isPackaged ? path.join(process.resourcesPath, "whisper") : devWhisper(),
        nativeDir: app.isPackaged ? process.resourcesPath : null,
      },
      showLog: () => shell.showItemInFolder(logFile(currentOs, base)),
      reopen(next, said) {
        if (next === "empty") empty = true;
        // Tried again after the look for damage: what can still be read is worth having.
        const given = next instanceof Store ? next : null;
        const again = given ? { store: given, openError: null, lost: null } : openStore({ empty });
        const begun = beginOrLook(again, said ?? null, next !== undefined);
        if (begun === "looking") return null;
        window.webContents.reload();
        if (begun) void begun.agents.check();
        if (begun) void begun.ready.atLaunch();
        return begun;
      },
    });
    if (open) {
      followFolders(window, open, () => running?.changed({ folders: true }));
      setTimeout(maintain, AFTER_START_MS, window, open, () => running?.changed());
    }
    return running;
  }
  /** Damage can show only now, in what is read once the database is open: Acta then starts again to look for it. */
  function beginOrLook(...given: Parameters<typeof begin>): Running | null | "looking" {
    try {
      return begin(...given);
    } catch (error) {
      if (!saysDamaged(errorKind(error))) throw error;
      log(`database: damaged (${errorKind(error)})`);
      restart({ check: true });
      return "looking";
    }
  }
  try {
    if (first.store) forgetRequest(first.store);
  } catch {
    // A newer Acta upgraded the database: nothing is written to it.
  }
  const notice: Notice | null = reset === "failed" ? { kind: "reset_failed" } : takeNotice(first.store);
  // Already looked for: starting again would find nothing more.
  if (whole) begin(first, notice, reset === "erased");
  else if (beginOrLook(first, notice, reset === "erased") === "looking") return;
  letPageAsk();
  app.on("second-instance", (_event, argv) => {
    // Claude Code asked for the browser while Acta was starting.
    if (window.isDestroyed() || argv.includes(NO_FOCUS)) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  askBeforeQuitting(window, () => running?.ready.installing ?? null);
  let copiesLeft = false;
  // Not before Electron is done with the event: until then it takes itself to be quitting, and does nothing.
  const quitAgain = () => setImmediate(() => app.quit());
  app.on("will-quit", (event) => {
    if (running?.exchange.atWork) {
      // First: what follows writes, and would wait for the end of an import.
      event.preventDefault();
      void running.exchange.stop().finally(quitAgain);
      return;
    }
    if (running?.vault?.holdsClipboard) {
      // The clipboard is emptied first, which takes a moment.
      event.preventDefault();
      void running.vault.close().finally(quitAgain);
      return;
    }
    if (!copiesLeft && running && running.files.copies.length > 0) {
      event.preventDefault();
      copiesLeft = true;
      void running.files.close().finally(quitAgain);
      return;
    }
    running?.vault?.lock();
    running?.settings.dispose();
    running?.web.dispose();
    running?.ready.dispose();
    running?.sessions.dispose();
    running?.voice.dispose();
    preferences.flush();
    running?.reader.dispose();
    store?.close();
  });
  // Out of the way of the first frame.
  setTimeout(() => {
    afterStart(store)
      .catch((error) => log(`after start: ${errorKind(error)}`))
      .then(() => Promise.all([running?.agents.check(), running?.ready.atLaunch()]));
  }, AFTER_START_MS);
}

/** An install cannot be stopped, and quitting loses what it says. */
function askBeforeQuitting(window: BrowserWindow, installing: () => string | null): void {
  let answered = false;
  let asking = false;
  window.on("close", (event) => {
    const name = installing();
    if (!name || answered) return;
    event.preventDefault();
    if (asking) return;
    asking = true;
    const t = translator(preferences.value.language, preferences.value.providers);
    const question = {
      ...{ type: "question" as const, message: t("quit.title"), detail: t("quit.installing", { name }) },
      ...{ buttons: [t("quit.confirm"), t("common.cancel")], defaultId: 1, cancelId: 1, noLink: true },
    };
    void dialog.showMessageBox(window, question).then(({ response }) => {
      asking = false;
      if (response !== 0) return;
      answered = true;
      app.quit();
    });
  });
}

/** Where `node scripts/whisper.mjs` put it. */
const devWhisper = () => {
  const channel = { windows: "win-x64", macos: `osx-${process.arch}`, linux: "linux-x64" }[currentOs];
  return path.join(__dirname, "../../.cache/whisper", channel);
};

const threadInput = () => ({
  released: app.isPackaged,
  nativeDir: app.isPackaged ? process.resourcesPath : null,
});

const exchangeWork = () => new ExchangeThread(path.join(__dirname, "exchange.cjs"), threadInput());

let maintaining: Promise<unknown> = Promise.resolve();
/** In a thread of its own: each copies the whole database. One after the other: a copy begun before an erase would outlive it. */
function runMaintenance(job: MaintenanceInput["job"], records?: TrashRef[]): Promise<MaintenanceDone> {
  const done = maintaining.then(() => maintenanceThread({ job, records, ...threadInput() }));
  maintaining = done.catch(() => {});
  return done;
}

function maintenanceThread(workerData: MaintenanceInput): Promise<MaintenanceDone> {
  return new Promise((done, fail) => {
    const worker = new Worker(path.join(__dirname, "maintenance.cjs"), { workerData });
    worker.once("message", done);
    worker.once("error", fail);
    // After the message, if there was one.
    worker.once("exit", () => fail(new Error("the thread ended")));
  });
}

/** Before an import: without it, nothing is imported. */
async function snapshotFirst(): Promise<void> {
  const { failed } = await runMaintenance("import");
  if (failed) throw new ActaError("disk", "the snapshot could not be taken", { problem: failed });
}

async function eraseSnapshots(records: TrashRef[]): Promise<Erased> {
  const { failed, log: lines, erased } = await runMaintenance("erase", records);
  for (const line of lines) log(line);
  if (!erased) throw new ActaError("disk", "nothing was deleted", { problem: failed ?? "thread" });
  return erased;
}

/** Once a day, even when Acta stays open for days: asked every hour, which costs one look at a folder. */
function maintain(window: BrowserWindow, store: Store, changed: () => void): void {
  if (window.isDestroyed()) return;
  setTimeout(maintain, 3_600_000, window, store, changed);
  const failed = (error: unknown) => log(`maintenance: ${errorKind(error)}`);
  try {
    if (!dailyDue(store.snapshots())) return;
    runMaintenance("daily").then((done) => {
      for (const line of done.log) log(line);
      if (done.changed && !window.isDestroyed()) changed();
    }, failed);
  } catch (error) {
    failed(error);
  }
}

/** Claude Code's plugin, for the sessions that Acta starts: it names the exported CLI. */
function updatePlugin(exe: string): void {
  const written = writePlugin({ dataDir: dir, exe, version: app.getVersion() });
  if (written > 0) log(`plugin: ${written} files written`);
}

/** Built by `node scripts/cli.mjs --dev`. */
const DEV_CLI = path.join(__dirname, "../cli-dev", currentOs === "windows" ? "acta.exe" : "acta");

/** Development data is never registered in the person's own agents: each needs a place of its own then. */
const DEV_PLACE: Record<Provider, string> = {
  claude: "CLAUDE_CONFIG_DIR",
  codex: "CODEX_HOME",
  gemini: "ACTA_DEV_AGENTS",
};
function agentWork(agent: Provider, store: Store): AgentWork | null {
  if (!app.isPackaged && !process.env[DEV_PLACE[agent]]) return null;
  const source = { dataDir: dir, exe: app.isPackaged ? exportedCli() : DEV_CLI, version: app.getVersion() };
  if (agent !== "claude") return otherWork({ ...source, agent, run: (args) => runAgent(agent, args) });
  return claudeWork(store, { ...source, claudeDir: path.resolve(claudeConfigDir()), claude: runClaude });
}

async function afterStart(store: Store | null): Promise<void> {
  if (!app.isPackaged) {
    if (fs.existsSync(DEV_CLI)) updatePlugin(DEV_CLI);
    return;
  }
  // The CLI of an earlier start may still be there: the rest does not wait for a better one.
  await exportCliInBackground().catch((error) => log(`cli: not exported (${errorKind(error)})`));
  updatePlugin(exportedCli());
  const { APPIMAGE } = process.env;
  const started = APPIMAGE ?? process.execPath;
  if (store?.writable && store.localValue(APP_KEY) !== started) store.setLocalValue(APP_KEY, started);
  if (currentOs === "linux" && APPIMAGE) {
    const icon = fs.readFileSync(path.join(process.resourcesPath, "acta.png"));
    if (writeDesktopEntry(APPIMAGE, icon, linuxDataHome(base))) log("desktop entry: written");
  }
}
