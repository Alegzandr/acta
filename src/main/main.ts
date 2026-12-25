import os from "node:os";
import path from "node:path";
import { app, dialog, Menu } from "electron";
import { setNativeDir } from "../core/native.ts";
import { currentOs, NO_FOCUS } from "../core/paths.ts";
import { addedNames } from "../shared/env.ts";
import { drawsOnCpu } from "./graphics.ts";
import { holdPage } from "./hold-page.ts";
import { dir, preferences } from "./home.ts";
import { errorKind, log } from "./log.ts";
import { registerScheme, serveApp } from "./protocol.ts";
import { ReaderThread } from "./reader-start.ts";
import { dropSwitches } from "./switches.ts";
import { runHooks } from "./velopack.ts";
import { createWindow, guardPermissions } from "./window.ts";

if (app.isPackaged) {
  dropSwitches(app.commandLine);
  setNativeDir(process.resourcesPath);
}
const { startedByUpdater } = app.isPackaged ? runHooks() : { startedByUpdater: false };

app.setPath("userData", path.join(dir, "chromium"));
app.setPath("crashDumps", path.join(dir, "chromium", "crashes"));

const { lastVersion } = preferences.value;
const updated = lastVersion !== null && lastVersion !== app.getVersion();
if (lastVersion !== app.getVersion()) preferences.update({ lastVersion: app.getVersion() });
const acceleration = preferences.value.hardwareAcceleration;
if (acceleration === "off" || (acceleration === "auto" && drawsOnCpu(currentOs, os.totalmem()))) {
  app.disableHardwareAcceleration();
}
// Acta talks to its own release feed and to nothing else on Chromium's behalf.
for (const name of ["disable-component-update", "disable-background-networking", "disable-domain-reliability"]) {
  app.commandLine.appendSwitch(name);
}
registerScheme();
// Started from Acta's own terminal: the proxy set there is not the person's.
for (const name of addedNames(process.env)) delete process.env[name];

async function launch(): Promise<void> {
  const readerThread = new ReaderThread(path.join(__dirname, "reader.cjs"), {
    released: app.isPackaged,
    nativeDir: app.isPackaged ? process.resourcesPath : null,
  });
  await app.whenReady();
  // macOS has its own in start.ts.
  if (currentOs !== "macos") Menu.setApplicationMenu(null);
  guardPermissions(() => preferences.value.voice.engine === "whisper");
  serveApp(path.join(__dirname, "../renderer"));
  const takesFocus = !process.argv.includes(NO_FOCUS);
  const letPageAsk = holdPage();
  const page = createWindow(preferences, takesFocus);
  // Read only now, while the page's process starts: most of Acta's code is not needed before.
  const { start } = await import("./start.ts");
  await start({ updated, startedByUpdater, takesFocus, readerThread, page, letPageAsk });
}

app.on("window-all-closed", () => app.quit());
if (app.requestSingleInstanceLock()) {
  launch().catch(async (error) => {
    log(`start failed (${errorKind(error)})`);
    try {
      // The words are in its file, which the launch had to read anyway.
      (await import("./start.ts")).sayStartFailed();
    } catch {
      dialog.showErrorBox("Acta", errorKind(error));
    }
    app.exit(1);
  });
} else {
  app.quit();
}
