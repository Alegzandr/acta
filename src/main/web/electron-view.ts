/**
 * A web page in Acta's window. It is not trusted: no Node, no preload, no part
 * of Acta to call, a profile of its own, and every address, window, permission
 * and download goes through `ViewEvents` first.
 */
import {
  type BaseWindow,
  type ContextMenuParams,
  Menu,
  type MenuItemConstructorOptions,
  type NativeImage,
  type Session,
  session,
  type WebContents,
  WebContentsView,
} from "electron";
import type { Part, Shot } from "../../core/browser/ops.ts";
import { originOf } from "../../core/browser/policy.ts";
import type { Translate } from "../../shared/i18n/index.ts";
import type { Rect, WebKind } from "../../shared/web.ts";
import { keptCommand } from "../../shared/web-keys.ts";
import type { View, ViewEvents } from "./view.ts";

const MAC = process.platform === "darwin";
/** Of a browser that was never on screen. */
const FIRST_SIZE = { x: 0, y: 0, width: 1280, height: 800 };
const JPEG_QUALITY = 70;
/** Just after a page opened there is nothing to capture yet. */
const CAPTURE_TRIES = 40;
const CAPTURE_AGAIN_MS = 50;
const ASKED_MS = 5_000;
/** The navigation was replaced by another one, or was not allowed. */
const NOT_FAILURES = [-3, -20];
/** On macOS they come from the menu bar, which does not have them all. */
const MAC_EDITS = { c: "copy", v: "paste", x: "cut", a: "selectAll", z: "undo" } as const;
/** What the user does in a page on purpose: the pointer passing over it is not. */
const DEEDS = new Set(["mouseDown", "rawKeyDown", "keyDown", "touchStart", "gestureTap"]);
/** Chromium's own viewer shows a PDF in a frame of this built-in extension. */
const PDF_VIEWER = "chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/";
const DEVTOOLS = "devtools://devtools/";

/** Its views by page of Chromium: what its session asks about one of them. */
const views = new Map<number, Told>();
/** For the pages of extensions, which are in the session of the browser too. */
export function answerFor(contents: WebContents, told: Told): void {
  const { id } = contents;
  views.set(id, told);
  contents.once("destroyed", () => views.delete(id));
}

/** What the view itself says: whether the user asked for it is added here. */
export type Told = Omit<ViewEvents, "refused" | "popup"> & {
  refused(url: string, inFrame: boolean): void;
  popup(url: string): void;
};

/** The cookies and the data of one kind of page, in `dir` and nowhere else. */
export function openProfile(dir: string): Session {
  const profile = session.fromPath(dir);
  // As in window.ts: Chromium fetches dictionaries from Google otherwise.
  profile.setSpellCheckerLanguages([]);
  profile.setSpellCheckerEnabled(false);
  profile.setPermissionCheckHandler((_contents, permission) => isGranted(permission));
  profile.setDevicePermissionHandler(() => false);
  profile.setPermissionRequestHandler((contents, permission, done, details) => {
    if (isGranted(permission)) return done(true);
    done(false);
    const events = views.get(contents.id);
    if (permission === "openExternal") {
      const url = "externalURL" in details ? (details.externalURL ?? "") : "";
      return events?.notice("external_app", url.split(":")[0] ?? "");
    }
    const kinds = "mediaTypes" in details ? details.mediaTypes : undefined;
    events?.notice("permission", permissionName(permission, kinds ?? []));
  });
  profile.on("will-download", (event, item, contents) => {
    event.preventDefault();
    if (contents) views.get(contents.id)?.notice("download", originOf(item.getURL()));
  });
  gateRequests(profile, true);
  return profile;
}

/**
 * The last gate: redirects and what DevTools opens come through here too. Off
 * while extensions run, which it would keep from the requests (`extensions/gate.ts`).
 */
export function gateRequests(profile: Session, on: boolean): void {
  if (!on) {
    profile.webRequest.onBeforeRequest(null);
    return;
  }
  profile.webRequest.onBeforeRequest(
    { urls: ["<all_urls>"], types: ["mainFrame", "subFrame"] },
    ({ url, webContentsId, resourceType }, done) => {
      const events = views.get(webContentsId ?? -1);
      const inFrame = resourceType === "subFrame";
      // Besides the views, only their developer tools are in this session.
      const allowed = events ? events.allows(url, inFrame) : url.startsWith(DEVTOOLS);
      if (!allowed) events?.refused(url, inFrame);
      done({ cancel: !allowed });
    },
  );
}

/** Copy buttons write to the clipboard after a click, as in any browser. Nothing reads it. */
const isGranted = (permission: string) => permission === "clipboard-sanitized-write";

function permissionName(permission: string, media: readonly string[]): string {
  if (permission === "media") return media.includes("video") ? "camera" : "microphone";
  if (permission === "geolocation") return "location";
  if (permission === "clipboard-read") return "clipboard";
  return permission === "notifications" ? permission : "other";
}

interface ElectronViewOptions {
  window: BaseWindow;
  kind: WebKind;
  profile: Session;
  events: ViewEvents;
  t: Translate;
  extensions?: ViewExtensions;
}

/** What the extensions of its profile add to a browser. */
export interface ViewExtensions {
  /** A page of one of them, which a site shows in a frame. */
  isTheirs(url: string): boolean;
  menu(place: ContextMenuParams): MenuItemConstructorOptions[];
}

export class ElectronView implements View {
  readonly #window: BaseWindow;
  readonly #view: WebContentsView;
  readonly #contents: WebContents;
  readonly #extensions: ViewExtensions | undefined;
  readonly #events: Told;
  readonly #id: number;
  readonly #agent: boolean;
  /** When the user last did something in the page. */
  #usedAt = Number.NEGATIVE_INFINITY;
  #closed = false;

  constructor({ window, kind, profile, events, t, extensions }: ElectronViewOptions) {
    this.#window = window;
    this.#extensions = extensions;
    this.#agent = kind === "browser";
    this.#events = {
      ...events,
      allows: (url, inFrame) =>
        (inFrame && (url.startsWith(PDF_VIEWER) || extensions?.isTheirs(url) === true)) || events.allows(url, inFrame),
      refused: (url, inFrame) => events.refused(url, inFrame, !inFrame && this.#asked()),
      popup: (url) => events.popup(url, this.#asked()),
    };
    this.#view = new WebContentsView({
      webPreferences: {
        session: profile,
        ...{ sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true },
        ...{
          spellcheck: false,
          backgroundThrottling: true,
          safeDialogs: true,
          autoplayPolicy: "user-gesture-required",
        },
        // Claude Code never takes the keyboard from the user, nor waits for a dialog.
        ...{ focusOnNavigation: false, disableDialogs: this.#agent, devTools: this.#agent },
      },
    });
    this.#contents = this.#view.webContents;
    this.#id = this.#contents.id;
    views.set(this.#id, this.#events);
    this.#view.setBackgroundColor("#ffffff");
    this.#view.setBounds(FIRST_SIZE);
    this.#view.setVisible(false);
    window.contentView.addChildView(this.#view);
    this.#listen(t);
  }

  #listen(t: Translate): void {
    const contents = this.#contents;
    const events = this.#events;
    contents.on("will-frame-navigate", (event) => {
      if (events.allows(event.url, !event.isMainFrame)) return;
      event.preventDefault();
      events.refused(event.url, !event.isMainFrame);
    });
    contents.on("will-redirect", (event) => {
      if (events.allows(event.url, !event.isMainFrame)) return;
      event.preventDefault();
      events.refused(event.url, !event.isMainFrame);
    });
    contents.on("input-event", (_event, { type }) => {
      if (DEEDS.has(type)) this.#usedAt = performance.now();
    });
    contents.setWindowOpenHandler(({ url }) => {
      events.popup(url);
      return { action: "deny" };
    });
    contents.on("login", (event, { url }, _auth, answer) => {
      event.preventDefault();
      answer();
      events.notice("http_auth", originOf(url));
    });
    contents.on("select-client-certificate", (event, _url, _list, answer) => {
      event.preventDefault();
      (answer as () => void)();
    });
    // The page may not keep the user, or Claude Code, from leaving it.
    contents.on("will-prevent-unload", (event) => event.preventDefault());
    const moved = () => {
      const { navigationHistory: history } = contents;
      // The empty page that a view starts with is not a page to go back to.
      if (history.getActiveIndex() > 0 && history.getEntryAtIndex(0)?.url === "about:blank") {
        history.removeEntryAtIndex(0);
      }
      events.moved({ address: contents.getURL(), canBack: history.canGoBack(), canForward: history.canGoForward() });
    };
    contents.on("did-navigate", moved);
    contents.on("did-navigate-in-page", (_event, _url, isMainFrame) => {
      if (isMainFrame) moved();
    });
    contents.on("did-fail-load", (_event, code, error, url, isMainFrame) => {
      if (isMainFrame && !NOT_FAILURES.includes(code)) events.failed(url, error);
    });
    contents.on("render-process-gone", () => events.gone());
    // A page may close itself, as those that end a sign-in do.
    contents.once("destroyed", () => {
      if (!this.#closed) events.closedItself();
    });
    contents.on("focus", () => events.focused());
    contents.on("before-input-event", (event, { type, key, code, control, shift, alt, meta, isAutoRepeat }) => {
      const press = { key, code, ctrlKey: control, shiftKey: shift, altKey: alt, metaKey: meta };
      const command = keptCommand(press, MAC);
      const isDevTools = this.#agent && key === "F12" && !control && !shift && !alt && !meta;
      const edit = MAC && meta && !control && !alt ? macEdit(key.toLowerCase(), shift) : undefined;
      if (!command && !isDevTools && !edit) return;
      event.preventDefault();
      if (type !== "keyDown" || (isAutoRepeat && !edit)) return;
      if (command) events.command(command);
      else if (isDevTools) this.toggleDevTools();
      else if (edit) contents[edit]();
    });
    contents.on("context-menu", (_event, params) => {
      const { editFlags: can, isEditable, selectionText } = params;
      const theirs = this.#extensions?.menu(params) ?? [];
      const edits = isEditable || selectionText !== "";
      if (!edits && theirs.length === 0) return;
      Menu.buildFromTemplate([
        ...(isEditable ? [{ label: t("md.cut"), enabled: can.canCut, click: () => contents.cut() }] : []),
        ...(edits ? [{ label: t("md.copy"), enabled: can.canCopy, click: () => contents.copy() }] : []),
        ...(isEditable ? [{ label: t("md.paste"), enabled: can.canPaste, click: () => contents.paste() }] : []),
        ...(edits && theirs.length > 0 ? [{ type: "separator" as const }] : []),
        ...theirs,
      ]).popup();
    });
  }

  /** For what its extensions need to know of the page. */
  get contents(): WebContents {
    return this.#contents;
  }

  /** True once for each thing that the user did there a moment ago. */
  #asked(): boolean {
    const asked = performance.now() - this.#usedAt < ASKED_MS;
    this.#usedAt = Number.NEGATIVE_INFINITY;
    return asked;
  }

  /** Nothing more is asked of a page that is gone. */
  #page(ask: (contents: WebContents) => void): void {
    if (!this.#contents.isDestroyed()) ask(this.#contents);
  }

  async start(): Promise<void> {
    if (!this.#agent) return;
    // The protocol answers nothing before a first page.
    await this.#contents.loadURL("about:blank");
    const { debugger: protocol } = this.#contents;
    const attach = () => {
      if (!this.#contents.isDestroyed() && !protocol.isAttached()) protocol.attach();
    };
    protocol.on("message", (_event, method, params) => {
      this.#events.devtools(method, params);
      if (method === "Page.javascriptDialogOpening") {
        this.cdp("Page.handleJavaScriptDialog", { accept: false }).catch(() => {});
      }
    });
    attach();
  }

  load(url: string): void {
    // `did-fail-load` says what went wrong.
    this.#page((contents) => contents.loadURL(url).catch(() => {}));
  }

  back(): void {
    this.#page((contents) => contents.navigationHistory.goBack());
  }

  forward(): void {
    this.#page((contents) => contents.navigationHistory.goForward());
  }

  reload(): void {
    this.#page((contents) => contents.reload());
  }

  stopLoading(): void {
    this.#page((contents) => contents.stop());
  }

  place(at: Rect | null): void {
    if (at) this.#view.setBounds(at);
    this.#view.setVisible(at !== null);
  }

  focus(): void {
    this.#page((contents) => contents.focus());
  }

  toggleDevTools(): void {
    this.#page((contents) => {
      if (contents.isDevToolsOpened()) contents.closeDevTools();
      else contents.openDevTools({ mode: "detach" });
    });
  }

  awake(on: boolean): void {
    this.#page((contents) => contents.setBackgroundThrottling(!on));
  }

  async draw(): Promise<void> {
    await this.#image({ x: 0, y: 0, width: 1, height: 1 });
  }

  async capture(part: Part | null, width: number): Promise<Shot> {
    let image = await this.#image(part && roundOut(part));
    if (image.getSize().width > width) image = image.resize({ width, quality: "good" });
    return { jpeg: image.toJPEG(JPEG_QUALITY), ...image.getSize() };
  }

  /** DevTools' own capture never answers for a page that is not on screen. This one does. */
  async #image(part: Rect | null): Promise<NativeImage> {
    for (let tries = 1; ; tries++) {
      if (this.#contents.isDestroyed()) throw new Error("the page closed itself");
      const image = await this.#contents
        .capturePage(part ?? undefined, { stayHidden: true })
        .catch((error: unknown) => {
          if (tries >= CAPTURE_TRIES || this.#contents.isDestroyed()) throw error;
          return null;
        });
      if (image && !image.isEmpty()) return image;
      if (tries >= CAPTURE_TRIES) throw new Error("the page has not drawn yet");
      await new Promise((again) => setTimeout(again, CAPTURE_AGAIN_MS));
    }
  }

  async cdp(method: string, params?: object): Promise<unknown> {
    if (this.#contents.isDestroyed()) throw new Error("the page closed itself");
    return this.#contents.debugger.sendCommand(method, params);
  }

  close(): void {
    this.#closed = true;
    views.delete(this.#id);
    if (!this.#window.isDestroyed()) this.#window.contentView.removeChildView(this.#view);
    if (!this.#contents.isDestroyed()) this.#contents.close();
  }
}

function macEdit(key: string, shift: boolean) {
  if (shift) return key === "z" ? "redo" : undefined;
  return MAC_EDITS[key as "c"];
}

function roundOut({ x, y, width, height }: Part): Rect {
  const [left, top] = [Math.floor(x), Math.floor(y)];
  return { x: left, y: top, width: Math.ceil(x + width) - left, height: Math.ceil(y + height) - top };
}
