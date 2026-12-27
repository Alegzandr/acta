import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { app, dialog, Menu } from "electron";
import { setNativeDir } from "../core/native.ts";
import { currentOs, NO_FOCUS } from "../core/paths.ts";
import { addedNames } from "../shared/env.ts";
import { languageOf } from "../shared/preferences.ts";
import { drawsOnCpu, isSmall } from "./graphics.ts";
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
// On a first start, with the language: a file written before it would keep the start that failed in English.
if (!preferences.isNew && lastVersion !== app.getVersion()) preferences.update({ lastVersion: app.getVersion() });
const acceleration = preferences.value.hardwareAcceleration;
if (acceleration === "off" || (acceleration === "auto" && drawsOnCpu(currentOs, os.totalmem()))) {
  app.disableHardwareAcceleration();
}
// The page's memory while it is used: 100 MB rather than 280 after twenty screens, for code that runs a little slower.
if (isSmall(os.totalmem())) app.commandLine.appendSwitch("js-flags", "--optimize-for-size");
// Acta talks to its own release feed and to nothing else on Chromium's behalf.
for (const name of ["disable-component-update", "disable-background-networking", "disable-domain-reliability"]) {
  app.commandLine.appendSwitch(name);
}
// Smoothed in shades of grey: in colour, as Windows does it, small letters have red and blue edges. The pages of the web views too.
app.commandLine.appendSwitch("disable-lcd-text");
registerScheme();
// Started from Acta's own terminal: the proxy set there is not the person's.
for (const name of addedNames(process.env)) delete process.env[name];

async function launch(): Promise<void> {
  const readerThread = new ReaderThread(path.join(__dirname, "reader.cjs"), {
    released: app.isPackaged,
    nativeDir: app.isPackaged ? process.resourcesPath : null,
  });
  await app.whenReady();
  if (preferences.isNew) {
    const language = languageOf(app.getPreferredSystemLanguages());
    preferences.update({ language, lastVersion: app.getVersion() });
  }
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

/** Chromium keeps its lock beside the data: without it, it cannot tell that no other Acta runs. */
function canWrite(): boolean {
  try {
    // Asked of the disk: Windows does not say who may write.
    const probe = path.join(dir, `.write-${process.pid}`);
    fs.writeFileSync(probe, "");
    fs.rmSync(probe, { force: true });
    return true;
  } catch {
    return false;
  }
}

async function giveUp(why: "failed" | "read_only"): Promise<void> {
  try {
    await app.whenReady();
    const { sayNoStart } = await import("./start.ts");
    sayNoStart(why);
  } catch (error) {
    // The words are in the file that could not be read.
    dialog.showErrorBox("Acta", errorKind(error));
  } finally {
    app.exit(1);
  }
}

app.on("window-all-closed", () => app.quit());
if (app.requestSingleInstanceLock()) {
  launch().catch((error) => {
    log(`start failed (${errorKind(error)})`);
    return giveUp("failed");
  });
} else if (canWrite()) {
  // Another Acta runs, which has come forward.
  app.quit();
} else {
  log("start failed (the data folder is read-only)");
  void giveUp("read_only");
}
