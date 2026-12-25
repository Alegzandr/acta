/** The chats and the browsers of the agents: their profiles, their views, their pipe, and what the page may ask. */
import fs from "node:fs";
import path from "node:path";
import { app, type BrowserWindow, type Session, shell } from "electron";
import { Server } from "../../core/browser/server.ts";
import { endpoint, KEY_LABEL } from "../../core/browser/wire.ts";
import type { Store } from "../../core/store/store.ts";
import type { VaultDesk } from "../../core/vault/ops.ts";
import { type Translate, translate } from "../../shared/i18n/index.ts";
import { ABOUT, defaultAgent, isProvider } from "../../shared/providers.ts";
import { parsePage } from "../../shared/sessions.ts";
import { chatTarget, type Rect, URL_MAX, WEB_KINDS, type WebKind, type WebState } from "../../shared/web.ts";
import type { Register } from "../ipc.ts";
import type { PreferencesFile } from "../preferences.ts";
import type { WindowZoom } from "../zoom.ts";
import { BrowserDesk, empty } from "./desk.ts";
import { ElectronView, openProfile } from "./electron-view.ts";
import { WebManager } from "./manager.ts";
import { listen } from "./pipe.ts";
import { ProfileFolder } from "./profiles.ts";

const SIDE_MAX = 32_768;

export interface WebOptions {
  window: BrowserWindow;
  zoom: WindowZoom;
  store: Store;
  preferences: PreferencesFile;
  send(channel: string, ...args: unknown[]): void;
  /** The user just pressed a key or clicked. */
  asked(): boolean;
  pageOfLaunch(token: string): string | null;
  /** The vault, for the agents. */
  desk: VaultDesk | null;
  /** As Acta's own requests go. */
  fetch(url: string, options: { signal: AbortSignal }): Promise<Response>;
}

export interface Web {
  /** The agents in use changed. */
  closeUnused(): void;
  dispose(): void;
}

export function startWeb(options: WebOptions, handle: Register, on: Register): Web {
  const { window, zoom, store, preferences, send } = options;
  const t: Translate = (key, args) => translate(preferences.value, key, args);
  /** Its sign-ins are apart from every browser's: the same chat stays open whatever their profile. */
  const chatFolder = new ProfileFolder(store.dir, "chat");
  let chats: Session | null = null;
  const chatProfile = () => {
    chats ??= openProfile(chatFolder.path);
    return chats;
  };
  const desk = new BrowserDesk({
    ...{ window, store, t, send, asked: options.asked, fetch: options.fetch },
    preload: path.join(__dirname, "../preload/extension.cjs"),
    language: () => preferences.value.language,
  });

  const manager = new WebManager({
    store,
    agents: () => preferences.value.providers,
    profiles: desk.profiles,
    select: (key) => desk.select(key),
    create: (kind, events, profile, key) =>
      kind === "browser"
        ? desk.view(profile, events, key)
        : new ElectronView({ window, kind, profile: chatProfile(), events, t }),
    clear: async (kind, profile) => {
      if (kind === "browser") return desk.clear(profile);
      const opened = chatProfile();
      const { path: before } = chatFolder;
      let left: unknown;
      try {
        chatFolder.renew();
      } catch (error) {
        left = error;
      }
      if (chatFolder.path !== before) chats = null;
      // Its files go at the next start. What they hold goes now.
      await empty(opened);
      if (left) throw left;
    },
    exposed: () => isExposed([app.getPath("userData"), ...desk.folders]),
    pageOfLaunch: options.pageOfLaunch,
    outside: (url) => void shell.openExternal(url),
    changed: (state: WebState) => send("web", state),
    focused: (key) => send("web.focused", key),
    command: (id) => send("web.command", id),
  });

  // A page that loads again says anew where they are.
  window.webContents.on("did-navigate", () => manager.hideAll());

  desk.manager = manager;
  handleWeb(manager, options.asked, handle, on);
  desk.handle(manager, handle);
  on("web.place", (key, at) => {
    if (!isText(key) || !(at === null || isRect(at))) return;
    manager.place(key, at && scaled(at, zoom.state.applied / 100));
  });
  on("web.leave", () => {
    manager.leave();
    window.webContents.focus();
  });
  on("web.answer", (key, url, opens) => {
    if (isText(key) && isText(url, URL_MAX) && typeof opens === "boolean" && options.asked()) {
      manager.answer(key, url, opens);
    }
  });
  handle("web.outside", (key, agent) => {
    const chat = manager.state.instances.find((i) => i.key === key && i.kind === "chat");
    const on = preferences.value.providers;
    const site = chat?.site ?? on.find((one) => one === agent) ?? defaultAgent(on);
    const address = chat && chatTarget(chat.address, site) === "panel" ? chat.address : `https://${ABOUT[site].site}/`;
    if (options.asked()) void shell.openExternal(address);
  });

  const { server, address } = store.openBeside((dir, key) => {
    const secret = key.derive(KEY_LABEL);
    return { server: new Server(manager, secret, { desk: options.desk }), address: endpoint(dir, secret) };
  });
  const pipe = listen(server, address);
  void pipe.then(({ why }) => {
    if (why) manager.unreachable = why;
  });
  return {
    closeUnused: () => manager.closeUnused(),
    dispose: () => {
      server.close();
      void pipe.then(({ close }) => close());
      manager.dispose();
      desk.dispose();
    },
  };
}

/** What the page sends is checked here: a wrong argument is dropped. */
function handleWeb(manager: WebManager, asked: () => boolean, handle: Register, on: Register): void {
  handle("web.state", () => manager.state);
  handle("web.open", (kind, page, agent) =>
    isKind(kind) && isText(page) && parsePage(page)
      ? manager.add(kind, page, isProvider(agent) ? agent : undefined)
      : null,
  );
  handle("web.close", (key) => isText(key) && manager.close(key));
  handle("web.go", (key, address) => isText(key) && isText(address, URL_MAX) && manager.go(key, address));
  handle(
    "web.clear",
    (kind, profile) => isKind(kind) && asked() && manager.clear(kind, isText(profile) ? profile : undefined),
  );
  for (const action of ["back", "forward", "reload", "done", "toggleDevTools", "focus"] as const) {
    on(`web.${action}`, (key) => isText(key) && manager[action](key));
  }
  on("web.stop", (key, stopped) => isText(key) && typeof stopped === "boolean" && manager.stop(key, stopped));
}

const isKind = (value: unknown): value is WebKind => WEB_KINDS.includes(value as WebKind);
const isText = (value: unknown, max = 200): value is string => typeof value === "string" && value.length <= max;
function isRect(value: unknown): value is Rect {
  const { x, y, width, height } = (value ?? {}) as Partial<Rect>;
  const isSide = (n: unknown) => typeof n === "number" && n >= 0 && n <= SIDE_MAX;
  return [x, y, width, height].every(isSide);
}

/** The page counts in its own zoom, the window does not. */
function scaled({ x, y, width, height }: Rect, by: number): Rect {
  const [left, top] = [Math.round(x * by), Math.round(y * by)];
  return { x: left, y: top, width: Math.round((x + width) * by) - left, height: Math.round((y + height) * by) - top };
}

/** Another program could read the browser through a debugging port of Chromium (ADR 0010, decision 1). */
function isExposed(dirs: readonly string[]): boolean {
  // For trying Acta from its sources: what drives it does so through that port.
  if (!app.isPackaged && process.env.ACTA_DEV_DEBUGGING === "1") return false;
  return (
    app.commandLine.hasSwitch("remote-debugging-port") ||
    app.commandLine.hasSwitch("remote-debugging-pipe") ||
    dirs.some((dir) => fs.existsSync(path.join(dir, "DevToolsActivePort")))
  );
}
