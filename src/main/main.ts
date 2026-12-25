import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { app, type BrowserWindow, dialog, Menu, shell } from "electron";
import { claudeConfigDir } from "../core/claude/launch.ts";
import { writePlugin } from "../core/claude/plugin.ts";
import { runAgent, runClaude } from "../core/claude/setup.ts";
import { DB_FILE } from "../core/db.ts";
import { ActaError, toWire, type WireError } from "../core/error.ts";
import { setNativeDir } from "../core/native.ts";
import { proxyAtLaunch } from "../core/net/settings.ts";
import { userStore } from "../core/open.ts";
import {
  APP_KEY,
  baseDirsFromEnv,
  currentOs,
  dataDir,
  exportedCli,
  linuxDataHome,
  logFile,
  NO_FOCUS,
} from "../core/paths.ts";
import { unreadableName } from "../core/recover.ts";
import { dropRequest, eraseIfRequested, forgetRequest } from "../core/reset.ts";
import { dailyDue } from "../core/snapshots.ts";
import { Store } from "../core/store/store.ts";
import { modelsDir } from "../core/voice/models.ts";
import { addedNames } from "../shared/env.ts";
import type { Lost, Notice } from "../shared/exchange.ts";
import { translator } from "../shared/i18n/index.ts";
import type { Provider } from "../shared/providers.ts";
import { type AgentWork, claudeWork, otherWork } from "./agent-setup.ts";
import { exportCliInBackground } from "./cli-export.ts";
import { writeDesktopEntry } from "./desktop-entry.ts";
import { NOTICE_KEY } from "./exchange.ts";
import { followFolders } from "./folders.ts";
import { handleIpc, type Running } from "./ipc.ts";
import { errorKind, log, startLog } from "./log.ts";
import type { MaintenanceDone, MaintenanceInput } from "./maintenance.ts";
import { setMenus } from "./menus.ts";
import { Network } from "./network.ts";
import { PreferencesFile } from "./preferences.ts";
import { registerScheme, serveApp } from "./protocol.ts";
import { RELEASES_URL, Updater } from "./update.ts";
import { UpdaterWindow } from "./updater-window.ts";
import { forgetHello } from "./vault/index.ts";
import { installed, runHooks } from "./velopack.ts";
import { createWindow, guardPermissions } from "./window.ts";

/** 8 GB machines report a little less than 8 GiB, or a little more. */
const LOW_MEMORY_BYTES = 9 * 1024 ** 3;

const base = baseDirsFromEnv();
const dir = dataDir(currentOs, base);

startLog(logFile(currentOs, base), app.getVersion());
if (app.isPackaged) setNativeDir(process.resourcesPath);
const { startedByUpdater } = app.isPackaged ? runHooks() : { startedByUpdater: false };

app.setPath("userData", path.join(dir, "chromium"));
app.setPath("crashDumps", path.join(dir, "chromium", "crashes"));

const preferences = new PreferencesFile(dir);
const { lastVersion } = preferences.value;
const updated = lastVersion !== null && lastVersion !== app.getVersion();
if (lastVersion !== app.getVersion()) preferences.update({ lastVersion: app.getVersion() });
const acceleration = preferences.value.hardwareAcceleration;
const lowMemory = os.totalmem() < LOW_MEMORY_BYTES;
if (acceleration === "off" || (acceleration === "auto" && lowMemory && currentOs !== "macos")) {
  // Saves the GPU process's memory, about 75 MB, for drawing on the CPU. On macOS it costs more instead.
  app.disableHardwareAcceleration();
}
// Acta talks to its own release feed and to nothing else on Chromium's behalf.
for (const name of ["disable-component-update", "disable-background-networking", "disable-domain-reliability"]) {
  app.commandLine.appendSwitch(name);
}
registerScheme();

interface OpenedStore {
  store: Store | null;
  openError: WireError | null;
  lost: Lost | null;
}

const config = () => userStore({ released: app.isPackaged });

/** `empty`: the data of an earlier Acta is not brought over, as after a reset. */
function openStore({ empty = false } = {}): OpenedStore {
  try {
    const started = performance.now();
    const { legacy, ...own } = config();
    const store = Store.open(legacy && !empty ? { ...own, legacy } : own);
    log(`database: ${store.outcome} (${Math.round(performance.now() - started)} ms)`);
    return { store, openError: null, lost: null };
  } catch (error) {
    const openError = toWire(error);
    log(`database: not opened (${openError.code}, ${errorKind(error)})`);
    const lost = openError.code === "key_missing" || openError.code === "key_wrong";
    return {
      ...{ store: null, openError },
      lost: lost ? { file: path.join(dir, DB_FILE), keptAs: unreadableName(Date.now()) } : null,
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

// Started from Acta's own terminal: the proxy set there is not the person's.
for (const name of addedNames(process.env)) delete process.env[name];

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

/** The system starts the AppImage, not what is mounted from it. */
function restart(): void {
  const { APPIMAGE } = process.env;
  app.relaunch(app.isPackaged ? { args: [], ...(APPIMAGE && { execPath: APPIMAGE }) } : undefined);
  app.quit();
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
async function updating(takesFocus: boolean, ready: () => void): Promise<true | UpdaterWindow | null> {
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

async function start(): Promise<void> {
  await app.whenReady();
  const reset = await resetIfAsked();
  startNetwork();
  // Without a menu, macOS has no key to copy, paste or quit.
  if (currentOs === "macos") setMenus([], preferences.value.language, () => {});
  else Menu.setApplicationMenu(null);
  guardPermissions(() => preferences.value.voice.engine === "whisper");
  serveApp(path.join(__dirname, "../renderer"));
  const takesFocus = !process.argv.includes(NO_FOCUS);
  let downloaded = false;
  let tellReady = () => {};
  const update =
    reset === "erased"
      ? null
      : await updating(takesFocus, () => {
          downloaded = true;
          tellReady();
        });
  if (update === true) return;
  let empty = reset === "erased";
  const first = openStore({ empty });
  const { window, zoom } = createWindow(preferences, takesFocus);
  update?.giveWayTo(window);
  tellReady = () => !window.isDestroyed() && window.webContents.send("update.ready");
  let running: Running | null = null;
  let store: Store | null = null;
  function begin(opened: OpenedStore, notice: Notice | null, fresh: boolean): Running | null {
    const { store: open } = opened;
    store = open;
    running = handleIpc({
      ...{ window, zoom, preferences, network, config: config(), ...opened, notice, fresh },
      ...{ agentWork, openDir: path.join(dir, "open"), restart, snapshotFirst, updated },
      updateReady: () => downloaded,
      voice: {
        dir: modelsDir(dir),
        library: app.isPackaged ? path.join(process.resourcesPath, "whisper") : devWhisper(),
        nativeDir: app.isPackaged ? process.resourcesPath : null,
      },
      showLog: () => shell.showItemInFolder(logFile(currentOs, base)),
      reopen(next, said) {
        if (next === "empty") empty = true;
        const given = next instanceof Store ? next : null;
        const again = given ? { store: given, openError: null, lost: null } : openStore({ empty });
        const begun = begin(again, said ?? null, next !== undefined);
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
  try {
    if (first.store) forgetRequest(first.store);
  } catch {
    // A newer Acta upgraded the database: nothing is written to it.
  }
  const notice: Notice | null = reset === "failed" ? { kind: "reset_failed" } : takeNotice(first.store);
  begin(first, notice, reset === "erased");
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

/** In a thread of its own: both copy the whole database. */
function runMaintenance(job: MaintenanceInput["job"]): Promise<MaintenanceDone> {
  const { isPackaged } = app;
  const workerData: MaintenanceInput = {
    job,
    released: isPackaged,
    nativeDir: isPackaged ? process.resourcesPath : null,
  };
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
  await exportCliInBackground();
  updatePlugin(exportedCli());
  const { APPIMAGE } = process.env;
  const started = APPIMAGE ?? process.execPath;
  if (store?.writable && store.localValue(APP_KEY) !== started) store.setLocalValue(APP_KEY, started);
  if (currentOs === "linux" && APPIMAGE) {
    const icon = fs.readFileSync(path.join(process.resourcesPath, "acta.png"));
    if (writeDesktopEntry(APPIMAGE, icon, linuxDataHome(base))) log("desktop entry: written");
  }
}

app.on("window-all-closed", () => app.quit());
if (app.requestSingleInstanceLock()) {
  start().catch((error) => {
    log(`start failed (${errorKind(error)})`);
    app.exit(1);
  });
} else {
  app.quit();
}
