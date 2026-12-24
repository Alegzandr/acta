import { app, type BrowserWindow, clipboard, type IpcMainInvokeEvent, ipcMain, nativeTheme, shell } from "electron";
import { api, isApiName, isCommand } from "../core/api.ts";
import { toWire, type WireError } from "../core/error.ts";
import type { Store } from "../core/store/store.ts";
import type { AppInfo, Result } from "../shared/ipc.ts";
import { classifyLink } from "../shared/links.ts";
import type { Preferences } from "../shared/preferences.ts";
import { errorKind, log } from "./log.ts";
import type { PreferencesFile } from "./preferences.ts";
import { APP_ORIGIN } from "./protocol.ts";

/** How often another process's commits are looked for, window visible. */
const POLL_MS = 100;
const POLL_HIDDEN_MS = 2_000;

export interface Context {
  window: BrowserWindow;
  preferences: PreferencesFile;
  store: Store | null;
  openError: WireError | null;
}

export function handleIpc(context: Context): void {
  const { window, preferences, store, openError } = context;
  const send = (channel: string, ...args: unknown[]) => {
    if (!window.isDestroyed()) window.webContents.send(channel, ...args);
  };
  /** Only the page's own top frame may ask. */
  const trusted = (event: IpcMainInvokeEvent) =>
    event.senderFrame !== null &&
    event.senderFrame === window.webContents.mainFrame &&
    event.senderFrame.url.startsWith(`${APP_ORIGIN}/`);
  const handle = <T>(channel: string, action: (...args: unknown[]) => T) =>
    ipcMain.handle(channel, (event, ...args) => {
      if (!trusted(event)) throw new Error("refused");
      return action(...args);
    });

  handle(
    "info",
    (): AppInfo => ({
      version: app.getVersion(),
      platform: process.platform,
      preferences: preferences.value,
      openError,
    }),
  );

  handle("call", (name, args): Result<unknown> => {
    if (!isApiName(name) || !store) {
      return { error: { code: "internal", message: "internal error (no such call)", data: {} } };
    }
    try {
      const ok = (api[name] as (store: Store, args: unknown) => unknown)(store, args);
      // False: the command had nothing to write.
      if (isCommand(name) && ok !== false) send("changed");
      return { ok };
    } catch (error) {
      const wire = toWire(error);
      if (wire.code === "internal") log(`${name}: ${errorKind(error)}`);
      return { error: wire };
    }
  });

  handle("preferences", (patch) => {
    const next = preferences.update(patch as Partial<Preferences>);
    nativeTheme.themeSource = next.theme;
    send("preferences", next);
    return next;
  });

  handle("open-link", async (url) => {
    const target = classifyLink(typeof url === "string" ? url : "");
    if (target.kind === "web" || target.kind === "mail") await shell.openExternal(target.url);
  });

  handle("copy-text", async (text) => {
    if (typeof text === "string") await clipboard.writeText(text);
  });

  handle("paste", (plain) => {
    if (plain === true) window.webContents.pasteAndMatchStyle();
    else window.webContents.paste();
  });

  if (store) watch(window, store, () => send("changed"));
}

/** Tells the page when another process (an agent, the CLI) committed. */
function watch(window: BrowserWindow, store: Store, changed: () => void): void {
  let last = store.dataVersion();
  const tick = () => {
    if (window.isDestroyed()) return;
    const now = store.dataVersion();
    if (now !== last) {
      last = now;
      changed();
    }
    setTimeout(tick, window.isVisible() && !window.isMinimized() ? POLL_MS : POLL_HIDDEN_MS);
  };
  tick();
}
