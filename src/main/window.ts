import path from "node:path";
import { app, BrowserWindow, nativeTheme, screen, session } from "electron";
import { WINDOW_MIN } from "../shared/zoom.ts";
import { log } from "./log.ts";
import type { PreferencesFile } from "./preferences.ts";
import { APP_ORIGIN } from "./protocol.ts";
import { followZoom, type WindowZoom } from "./zoom.ts";

/** `--canvas` and `--text-muted` of design/tokens.css: the first frame and the system's caption buttons. */
const CHROME = {
  dark: { color: "#0e0f12", symbolColor: "#a0a6b1" },
  light: { color: "#f7f8fa", symbolColor: "#5e6470" },
};
const TITLEBAR_HEIGHT = 40;
/** A page that crashes sooner than this after a reload stays as it is, or it would loop. */
const RELOAD_AGAIN_MS = 10_000;
const chrome = () => (nativeTheme.shouldUseDarkColors ? CHROME.dark : CHROME.light);

/** On some screen by at least 100 px, or the system places the window. */
function visible(p: { x?: number; y?: number; width: number }): { x: number; y: number } | null {
  if (p.x === undefined || p.y === undefined) return null;
  const { x, y, width } = { x: p.x, y: p.y, width: p.width };
  const shown = screen.getAllDisplays().some(({ workArea: a }) => {
    const across = Math.min(x + width, a.x + a.width) - Math.max(x, a.x);
    return across >= 100 && y >= a.y && y < a.y + a.height - 40;
  });
  return shown ? { x, y } : null;
}

export interface OpenedWindow {
  window: BrowserWindow;
  zoom: WindowZoom;
  /** Until then it stays hidden: an update may be about to replace Acta. */
  allowShow(): void;
}

export function createWindow(preferences: PreferencesFile, takesFocus = true): OpenedWindow {
  const { window: saved, theme } = preferences.value;
  nativeTheme.themeSource = theme;
  const window = new BrowserWindow({
    width: saved.width,
    height: saved.height,
    ...visible(saved),
    minWidth: WINDOW_MIN.width,
    minHeight: WINDOW_MIN.height,
    show: false,
    title: "Acta",
    backgroundColor: chrome().color,
    titleBarStyle: "hidden",
    // macOS keeps its traffic lights, the others their own three buttons.
    ...(process.platform === "darwin"
      ? { trafficLightPosition: { x: 12, y: 13 } }
      : { titleBarOverlay: { ...chrome(), height: TITLEBAR_HEIGHT } }),
    webPreferences: {
      preload: path.join(__dirname, "../preload/preload.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      backgroundThrottling: true,
    },
  });
  /** The caption buttons are the system's: they follow the theme and the zoom of the titlebar around them. */
  const dress = () => {
    if (window.isDestroyed()) return;
    window.setBackgroundColor(chrome().color);
    if (process.platform === "darwin") return;
    window.setTitleBarOverlay({ ...chrome(), height: Math.round((TITLEBAR_HEIGHT * zoom.state.applied) / 100) });
  };
  const zoom = followZoom(window, preferences, () => {
    dress();
    window.webContents.send("zoom", zoom.state);
  });
  nativeTheme.on("updated", dress);
  let allowed = false;
  let drawn = false;
  let shown = false;
  const show = () => {
    if (!allowed || !drawn || window.isDestroyed()) return;
    shown = true;
    // It also shows the window: never sooner.
    if (saved.maximized) window.maximize();
    if (takesFocus) window.show();
    else window.showInactive();
  };
  window.once("ready-to-show", () => {
    drawn = true;
    show();
  });
  const allowShow = () => {
    allowed = true;
    show();
  };

  // The page is ours and stays ours: no navigation, no window, no permission.
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));

  // Without its process the page is blank and cannot answer: a window being closed would wait for it.
  let closing = false;
  let reloadedAt = Number.NEGATIVE_INFINITY;
  app.on("before-quit", () => {
    closing = true;
  });
  window.on("close", () => {
    closing = true;
  });
  window.webContents.on("render-process-gone", (_event, { reason }) => {
    if (closing) return window.destroy();
    log(`page: its process is gone (${reason})`);
    if (performance.now() - reloadedAt < RELOAD_AGAIN_MS) return;
    reloadedAt = performance.now();
    window.webContents.reload();
  });

  const save = () => {
    const maximized = shown ? window.isMaximized() : saved.maximized;
    const bounds = window.getNormalBounds();
    preferences.update({ window: { ...bounds, maximized } });
  };
  for (const event of ["resized", "moved", "maximize", "unmaximize", "close"] as const) {
    window.on(event as "close", save);
  }
  void window.loadURL(`${APP_ORIGIN}/index.html`);
  return { window, zoom, allowShow };
}

/** `mayListen`: dictation is on. It hears through the page, which may ask for nothing else. */
export function guardPermissions(mayListen: () => boolean): void {
  // No language, no dictionary: off or not, Chromium fetches those of its languages from Google.
  session.defaultSession.setSpellCheckerLanguages([]);
  session.defaultSession.setSpellCheckerEnabled(false);
  session.defaultSession.setPermissionRequestHandler((_contents, permission, done, details) => {
    const { isMainFrame, requestingUrl } = details;
    const kinds = "mediaTypes" in details ? details.mediaTypes : undefined;
    const microphone = permission === "media" && kinds?.length === 1 && kinds[0] === "audio";
    done(microphone && isMainFrame && requestingUrl.startsWith(`${APP_ORIGIN}/`) && mayListen());
  });
  session.defaultSession.setPermissionCheckHandler(
    (_contents, permission, _origin, { isMainFrame, requestingUrl, mediaType }) =>
      permission === "media" &&
      mediaType === "audio" &&
      isMainFrame &&
      (requestingUrl ?? "").startsWith(`${APP_ORIGIN}/`) &&
      mayListen(),
  );
}
