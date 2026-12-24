import { app, type BrowserWindow, type IpcMainInvokeEvent, ipcMain, nativeTheme } from "electron";
import { api, isApiName, isCommand } from "../core/api.ts";
import { toWire, type WireError } from "../core/error.ts";
import type { Store } from "../core/store/store.ts";
import type { AppInfo, Result } from "../shared/ipc.ts";
import type { Preferences } from "../shared/preferences.ts";
import { errorKind, log } from "./log.ts";
import type { PreferencesFile } from "./preferences.ts";
import { APP_ORIGIN } from "./protocol.ts";
import { startVault } from "./vault/index.ts";
import type { VaultSession } from "./vault/session.ts";

/** How often another process's commits are looked for, window visible. */
const POLL_MS = 100;
const POLL_HIDDEN_MS = 2_000;

export interface Context {
  window: BrowserWindow;
  preferences: PreferencesFile;
  store: Store | null;
  openError: WireError | null;
}

const NO_SUCH_CALL: Result<never> = {
  error: { code: "internal", message: "internal error (no such call)", data: {} },
};

/** Returns the vault, for the end of the app. */
export function handleIpc(context: Context): VaultSession | null {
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
    if (!isApiName(name) || !store) return NO_SUCH_CALL;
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
    if ((patch as Partial<Preferences>).vaultLock) vault?.session.touch();
    return next;
  });

  const vault = store && startVault({ window, store, preferences, send });
  handle("vault", async (name, args): Promise<Result<unknown>> => {
    if (!vault || typeof name !== "string" || !Object.hasOwn(vault.actions, name)) return NO_SUCH_CALL;
    const action = vault.actions[name as keyof typeof vault.actions] as (args: unknown) => unknown;
    try {
      return { ok: await action(args) };
    } catch (error) {
      const wire = toWire(error);
      if (wire.code === "internal") log(`vault ${name}: ${errorKind(error)}`);
      return { error: wire };
    }
  });

  if (store) {
    watch(window, store, () => {
      vault?.session.checkVault();
      send("changed");
    });
  }
  return vault?.session ?? null;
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
