import os from "node:os";
import path from "node:path";
import { app, type BrowserWindow, Menu, net } from "electron";
import { toWire, type WireError } from "../core/error.ts";
import { KeyFile, LEGACY_KEYCHAIN_ACCOUNT, osKeyStores } from "../core/keys.ts";
import { setNativeDir } from "../core/native.ts";
import { baseDirsFromEnv, currentOs, dataDir, legacyDataDir, logFile } from "../core/paths.ts";
import { Store } from "../core/store/store.ts";
import { exportCli } from "./cli-export.ts";
import { handleIpc } from "./ipc.ts";
import { errorKind, log, startLog } from "./log.ts";
import { PreferencesFile } from "./preferences.ts";
import { registerScheme, serveApp } from "./protocol.ts";
import { RELEASES_URL, Updater } from "./update.ts";
import { installed, runHooks } from "./velopack.ts";
import { createWindow, denyPermissions } from "./window.ts";

/** 8 GB machines report a little less than 8 GiB, or a little more. */
const LOW_MEMORY_BYTES = 9 * 1024 ** 3;

const base = baseDirsFromEnv();
const dir = dataDir(currentOs, base);
const legacyDir = legacyDataDir(currentOs, base);
// A development build must not reach for the user's keychain or old data.
const devKeyFile = !app.isPackaged && process.env.ACTA_DEV_KEY_FILE === "1";

startLog(logFile(currentOs, base), app.getVersion());
if (app.isPackaged) setNativeDir(process.resourcesPath);
const { startedByUpdater } = app.isPackaged ? runHooks() : { startedByUpdater: false };

app.setPath("userData", path.join(dir, "chromium"));
app.setPath("crashDumps", path.join(dir, "chromium", "crashes"));

const preferences = new PreferencesFile(dir);
const acceleration = preferences.value.hardwareAcceleration;
if (acceleration === "off" || (acceleration === "auto" && os.totalmem() < LOW_MEMORY_BYTES)) {
  // Saves the GPU process's memory, about 75 MB, for drawing on the CPU.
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
    const store = Store.open({
      dir,
      keys: devKeyFile ? [new KeyFile(dir)] : osKeyStores(currentOs, dir),
      legacy: {
        dir: legacyDir,
        keys: devKeyFile ? [new KeyFile(legacyDir)] : osKeyStores(currentOs, legacyDir, LEGACY_KEYCHAIN_ACCOUNT),
      },
    });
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

async function updating(): Promise<boolean> {
  const current = app.isPackaged ? installed() : null;
  if (!current) return false;
  const channel = { windows: "win-x64", macos: `osx-${process.arch}`, linux: "linux-x64" }[currentOs];
  return new Updater({
    installed: current,
    dir: path.join(dir, "update"),
    channel,
    base: testFeed ?? RELEASES_URL,
    fetch: (url: string, init: RequestInit) => net.fetch(url, { ...init, cache: "no-store" }),
    log,
  }).atLaunch(startedByUpdater);
}

async function start(): Promise<void> {
  await app.whenReady();
  if (await updating()) return;
  Menu.setApplicationMenu(null);
  denyPermissions();
  serveApp(path.join(__dirname, "../renderer"));
  const { store, openError } = openStore();
  const window: BrowserWindow = createWindow(preferences);
  handleIpc({ window, preferences, store, openError });
  app.on("second-instance", () => {
    if (window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  app.on("will-quit", () => {
    preferences.flush();
    store?.close();
  });
  // Out of the way of the first frame.
  setTimeout(() => {
    try {
      if (app.isPackaged) exportCli();
      store?.snapshotIfDue();
    } catch (error) {
      log(`after start: ${errorKind(error)}`);
    }
  }, 5_000);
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
