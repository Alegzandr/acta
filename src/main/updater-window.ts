/**
 * The small window of a launch that an update holds up (ADR 0004;
 * docs/design/components-app.md 5): nothing to press, gone once the main
 * window is there. Most launches are decided before it would show.
 */
import path from "node:path";
import { app, BrowserWindow, nativeTheme } from "electron";
import { translate } from "../shared/i18n/index.ts";
import type { Preferences } from "../shared/preferences.ts";
import type { UpdaterView } from "../shared/updater.ts";
import { APP_ORIGIN } from "./protocol.ts";
import type { UpdateStep } from "./update.ts";

const SIZE = { width: 360, height: 132 };
/** A launch decided sooner shows nothing. */
const LATE_MS = 300;

export class UpdaterWindow {
  readonly #preferences: Preferences;
  readonly #takesFocus: boolean;
  #step: UpdateStep = { step: "checking" };
  #window: BrowserWindow | null = null;
  #late: NodeJS.Timeout | null;

  constructor(preferences: Preferences, takesFocus: boolean) {
    this.#preferences = preferences;
    this.#takesFocus = takesFocus;
    this.#late = setTimeout(() => this.#open(), LATE_MS);
  }

  show(step: UpdateStep): void {
    this.#step = step;
    this.#tell();
  }

  /** The launch goes on without it: it stays until `main` is on screen. */
  giveWayTo(main: BrowserWindow): void {
    this.#cancel();
    main.once("show", () => this.#window?.destroy());
    main.once("closed", () => this.#window?.destroy());
  }

  #cancel(): void {
    if (this.#late) clearTimeout(this.#late);
    this.#late = null;
  }

  #open(): void {
    this.#cancel();
    if (this.#window) return;
    const zoom = this.#preferences.zoom / 100;
    nativeTheme.themeSource = this.#preferences.theme;
    const window = new BrowserWindow({
      width: Math.round(SIZE.width * zoom),
      height: Math.round(SIZE.height * zoom),
      ...{ show: false, frame: false, resizable: false, center: true, title: "Acta" },
      ...{ minimizable: false, maximizable: false, fullscreenable: false },
      webPreferences: {
        preload: path.join(__dirname, "../preload/updater.cjs"),
        ...{ sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, devTools: false },
        zoomFactor: zoom,
      },
    });
    this.#window = window;
    // By the person, not by `destroy`: the main window waits behind, not shown.
    window.on("close", () => app.quit());
    window.on("closed", () => {
      this.#window = null;
    });
    window.webContents.on("will-navigate", (event) => event.preventDefault());
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.once("did-finish-load", () => {
      this.#tell();
      if (this.#takesFocus) window.show();
      else window.showInactive();
    });
    // Without it the launch is only silent.
    window.loadURL(`${APP_ORIGIN}/updater.html`).catch(() => {});
  }

  #tell(): void {
    const { language } = this.#preferences;
    const { step } = this.#step;
    const done = this.#step.step === "downloading" ? this.#step.done : step === "restarting" ? 1 : null;
    const view: UpdaterView = {
      theme: nativeTheme.shouldUseDarkColors ? "dark" : "light",
      language,
      line: translate(language, step === "failed" ? "update.failed" : `updater.${step}`),
      failed: step === "failed",
      done,
      percent: done === null ? "" : new Intl.NumberFormat(language, { style: "percent" }).format(done),
    };
    this.#window?.webContents.send("updater", view);
  }
}
