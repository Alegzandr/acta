/** The vault, wired to the window, the clipboard, Windows Hello and the computer's sleep. */
import { app, type BrowserWindow, dialog, powerMonitor, shell } from "electron";
import type { Store } from "../../core/store/store.ts";
import { translator } from "../../shared/i18n/index.ts";
import { lockAfterMs } from "../../shared/vault.ts";
import { log } from "../log.ts";
import type { PreferencesFile } from "../preferences.ts";
import { vaultActions } from "./actions.ts";
import { showBadge } from "./badge.ts";
import { VaultBroker } from "./broker.ts";
import { openBundleApart } from "./bundle.ts";
import { secretClipboard } from "./clipboard.ts";
import { VaultFiles } from "./files.ts";
import { fakeHello, type Hello, windowsHello } from "./hello.ts";
import { VaultSession } from "./session.ts";

/** Null where a master password unlocks the vault. The real one loads at its first use. */
function hello(): Hello | null {
  const { ACTA_DEV_HELLO, ACTA_DEV_HELLO_DEVICE } = process.env;
  if (!app.isPackaged && ACTA_DEV_HELLO) return fakeHello(ACTA_DEV_HELLO, ACTA_DEV_HELLO_DEVICE ?? "dev");
  if (process.platform !== "win32") return null;
  let real: Hello | null = null;
  const get = () => {
    real ??= windowsHello();
    return real;
  };
  return {
    supported: async () => get().supported(),
    enrol: async (uuid) => get().enrol(uuid),
    sign: async (uuid) => get().sign(uuid),
    forget: async (uuid) => get().forget(uuid),
  };
}

/** The vault went with a reset: its Windows Hello key too. Without it, it is of no use and stays. */
export const forgetHello = (vaultUuid: string): Promise<void> =>
  Promise.resolve(hello()?.forget(vaultUuid)).catch(() => {});

export function startVault(parts: {
  window: BrowserWindow;
  store: Store;
  preferences: PreferencesFile;
  send: (channel: string, ...args: unknown[]) => void;
  onWrite: () => void;
  onLock: () => void;
  /** The page and the number of a terminal of Acta's, by its token. */
  terminal: (launch: string) => { page: string | null; n: number } | null;
  /** An agent asks to use an entry. */
  asked: () => void;
  /** The user just pressed a key or clicked. */
  byUser: () => boolean;
}) {
  const { window, store, preferences, send, onWrite, onLock } = parts;
  const broker = new VaultBroker({
    ...{ store, onWrite, log, terminal: parts.terminal, asked: parts.asked },
    vault: () => session.lend(),
    used: () => session.touch(),
    lock: () => session.lock(),
    changed(state) {
      send("vault.asks", state);
      const waiting = state.asks.filter(({ late }) => !late).length;
      showBadge(window, waiting, () => translator(preferences.value.language, preferences.value.providers));
    },
  });
  let open = false;
  const session = new VaultSession({
    store,
    clipboard: secretClipboard(),
    hello: hello(),
    lockAfterMs: () => lockAfterMs(preferences.value.vaultLock),
    onState(state) {
      send("vault", state);
      if (state.unlocked && !open) broker.unlocked();
      open = state.unlocked;
      if (state.unlocked) return;
      broker.locked();
      files.drop();
      onLock();
    },
    onWrite,
  });
  const files = new VaultFiles({
    session,
    store,
    async open(extensions) {
      const filters = extensions && [{ name: extensions.map((one) => `.${one}`).join(", "), extensions }];
      const { filePaths } = await dialog.showOpenDialog(window, {
        // A `.env` is hidden on macOS and Linux.
        properties: ["openFile", "showHiddenFiles"],
        ...(filters && { filters }),
      });
      return filePaths[0] ?? null;
    },
    save: async (name) => (await dialog.showSaveDialog(window, { defaultPath: name })).filePath || null,
    trash: (file) => shell.trashItem(file),
    openBundle: openBundleApart,
  });
  const lock = () => session.lock();
  powerMonitor.on("suspend", lock);
  // The computer may have slept without saying so first.
  powerMonitor.on("resume", lock);
  powerMonitor.on("lock-screen", lock);
  powerMonitor.on("shutdown", lock);
  const actions = vaultActions({
    session,
    store,
    window,
    preferences: () => preferences.value,
    t: () => translator(preferences.value.language, preferences.value.providers),
    onWrite,
    files,
    broker,
    byUser: parts.byUser,
  });
  return { session, actions, files, broker };
}
