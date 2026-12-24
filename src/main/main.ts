import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { app, type BrowserWindow, Menu } from "electron";
import { claudeConfigDir } from "../core/claude/launch.ts";
import { writePlugin } from "../core/claude/plugin.ts";
import { runClaude, type Setup } from "../core/claude/setup.ts";
import { toWire, type WireError } from "../core/error.ts";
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
import { dailyDue } from "../core/snapshots.ts";
import { Store } from "../core/store/store.ts";
import { exportCliInBackground } from "./cli-export.ts";
import { writeDesktopEntry } from "./desktop-entry.ts";
import { followFolders } from "./folders.ts";
import { handleIpc } from "./ipc.ts";
import { errorKind, log, startLog } from "./log.ts";
import type { MaintenanceDone, MaintenanceInput } from "./maintenance.ts";
import { setMenus } from "./menus.ts";
import { Network } from "./network.ts";
import { PreferencesFile } from "./preferences.ts";
import { registerScheme, serveApp } from "./protocol.ts";
import { RELEASES_URL, Updater } from "./update.ts";
import { UpdaterWindow } from "./updater-window.ts";
import { installed, runHooks } from "./velopack.ts";
import { createWindow, denyPermissions } from "./window.ts";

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

function openStore(): { store: Store | null; openError: WireError | null } {
  try {
    const started = performance.now();
    const store = Store.open(userStore({ released: app.isPackaged }));
    log(`database: ${store.outcome} (${Math.round(performance.now() - started)} ms)`);
    return { store, openError: null };
  } catch (error) {
    const openError = toWire(error);
    log(`database: not opened (${openError.code}, ${errorKind(error)})`);
    return { store: null, openError };
  }
}

/** The end to end test of the packaged app serves its feed on this machine. */
const testFeed = /^http:\/\/127\.0\.0\.1:\d+\/$/.exec(process.env.ACTA_UPDATE_FEED ?? "")?.[0];

const network = new Network(dir);

/** The proxy the person set, before the database is open. */
function startNetwork(): void {
  try {
    network.start(proxyAtLaunch(userStore({ released: app.isPackaged })));
  } catch (error) {
    // Said when the database is opened.
    log(`network: setting not read (${errorKind(error)})`);
    network.start(null);
  }
}

/** True when Acta is about to be replaced; else the window that said what the launch waited for, if one did. */
async function updating(takesFocus: boolean): Promise<true | UpdaterWindow | null> {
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
  }).atLaunch(startedByUpdater);
  return replaced || said;
}

async function start(): Promise<void> {
  await app.whenReady();
  startNetwork();
  // Without a menu, macOS has no key to copy, paste or quit.
  if (currentOs === "macos") setMenus([], preferences.value.language, () => {});
  else Menu.setApplicationMenu(null);
  denyPermissions();
  serveApp(path.join(__dirname, "../renderer"));
  const takesFocus = !process.argv.includes(NO_FOCUS);
  const update = await updating(takesFocus);
  if (update === true) return;
  const { store, openError } = openStore();
  const { window, zoom } = createWindow(preferences, takesFocus);
  update?.giveWayTo(window);
  const running = handleIpc({
    window,
    zoom,
    preferences,
    store,
    network,
    openError,
    claudeSetup,
    openDir: path.join(dir, "open"),
    updated,
  });
  if (store) followFolders(window, store, () => running?.changed({ folders: true }));
  app.on("second-instance", (_event, argv) => {
    // Claude Code asked for the browser while Acta was starting.
    if (window.isDestroyed() || argv.includes(NO_FOCUS)) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  let copiesLeft = false;
  app.on("will-quit", (event) => {
    if (running?.vault?.holdsClipboard) {
      // The clipboard is emptied first, which takes a moment.
      event.preventDefault();
      void running.vault.close().finally(() => app.quit());
      return;
    }
    if (!copiesLeft && running && running.files.copies.length > 0) {
      event.preventDefault();
      copiesLeft = true;
      void running.files.close().finally(() => app.quit());
      return;
    }
    running?.vault?.lock();
    running?.settings.dispose();
    running?.web.dispose();
    running?.sessions.dispose();
    preferences.flush();
    store?.close();
  });
  // Out of the way of the first frame.
  setTimeout(() => {
    if (store) maintain(window, store, () => running?.changed());
    afterStart(store)
      .catch((error) => log(`after start: ${errorKind(error)}`))
      .then(() => running?.claude.check());
  }, 5_000);
}

/** Once a day, even when Acta stays open for days: asked every hour, which costs one look at a folder. */
function maintain(window: BrowserWindow, store: Store, changed: () => void): void {
  if (window.isDestroyed()) return;
  setTimeout(maintain, 3_600_000, window, store, changed);
  const failed = (error: unknown) => log(`maintenance: ${errorKind(error)}`);
  try {
    if (!dailyDue(store.snapshots())) return;
    const workerData: MaintenanceInput = {
      released: app.isPackaged,
      nativeDir: app.isPackaged ? process.resourcesPath : null,
    };
    const worker = new Worker(path.join(__dirname, "maintenance.cjs"), { workerData });
    worker.on("message", (done: MaintenanceDone) => {
      for (const line of done.log) log(line);
      if (done.changed && !window.isDestroyed()) changed();
    });
    worker.on("error", failed);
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

/** Development data is never registered in the person's own Claude Code. */
function claudeSetup(): Setup | null {
  if (!app.isPackaged && !process.env.CLAUDE_CONFIG_DIR) return null;
  return {
    ...{ dataDir: dir, exe: app.isPackaged ? exportedCli() : DEV_CLI, version: app.getVersion() },
    ...{ claudeDir: path.resolve(claudeConfigDir()), claude: runClaude },
  };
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
