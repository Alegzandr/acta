/**
 * A browser with the extensions of its profile: the page, the popup of a button
 * over it, and a side panel beside it, or under it where it is narrow. An agent
 * reaches the page only: never a popup nor a panel.
 */
import { type BrowserWindow, type Session, type WebContents, WebContentsView } from "electron";
import type { Part, Shot } from "../../../core/browser/ops.ts";
import { allowsFrame, originOf } from "../../../core/browser/policy.ts";
import type { ExtensionPanel } from "../../../shared/browser-setup.ts";
import type { Translate } from "../../../shared/i18n/index.ts";
import { BROWSER_POLICY, type Rect } from "../../../shared/web.ts";
import type { Installed } from "../browser-setup.ts";
import { answerFor, ElectronView } from "../electron-view.ts";
import type { View, ViewEvents } from "../view.ts";
import type { ExtensionRuntime, Tab } from "./runtime.ts";

const POPUP_FIRST = { width: 360, height: 420 };
const POPUP_MIN = 60;
/** Chrome's own. */
const POPUP_MAX = { width: 800, height: 600 };
const MARGIN = 8;
/** From a choice in a menu to the page on screen again. */
const BACK_MS = 1_000;
const PANEL_WIDTH = 380;
/** Beside the panel, a page needs this much. */
const PAGE_MIN = 420;
const PANEL_SHARE = 0.5;

/** The page, and the panel beside it or under it. */
export function shared(at: Rect, whole: boolean): { page: Rect | null; panel: Rect } {
  const { x, y, width, height } = at;
  if (whole) return { page: null, panel: at };
  if (width >= PANEL_WIDTH + PAGE_MIN) {
    const left = width - PANEL_WIDTH;
    return { page: { ...at, width: left - 1 }, panel: { x: x + left, y, width: PANEL_WIDTH, height } };
  }
  const top = Math.round(height * (1 - PANEL_SHARE));
  return { page: { ...at, height: top - 1 }, panel: { x, y: y + top, width, height: height - top } };
}

/** Under the end of the address, inside the window. */
export function popupPlace(
  at: Rect,
  size: { width: number; height: number },
  window: { width: number; height: number },
) {
  const width = Math.round(Math.min(Math.max(size.width, POPUP_MIN), POPUP_MAX.width, window.width - 2 * MARGIN));
  const room = window.height - at.y - 2 * MARGIN;
  const height = Math.round(Math.min(Math.max(size.height, POPUP_MIN), POPUP_MAX.height, Math.max(room, POPUP_MIN)));
  const right = Math.min(at.x + at.width, window.width) - MARGIN;
  return { x: Math.max(MARGIN, right - width), y: at.y + 4, width, height };
}

export interface ExtendedViewOptions {
  window: BrowserWindow;
  profile: Session;
  runtime: ExtensionRuntime;
  events: ViewEvents;
  t: Translate;
  preload: string;
  /** False: this Chromium has none. */
  runs: boolean;
  /** A link of an extension: a browser beside this one. */
  open(url: string): void;
  /** An extension's page asks for a text, as `window.prompt` does. */
  ask(extension: Installed, message: string, value: string): Promise<string | null>;
}

interface Shown {
  view: WebContentsView;
  extension: Installed;
  whole: boolean;
}

export class ExtendedView implements View, Tab {
  readonly #options: ExtendedViewOptions;
  readonly #page: ElectronView;
  readonly #contents: WebContents;
  readonly id: number;
  #at: Rect | null = null;
  #popup: (Shown & { size: { width: number; height: number } }) | null = null;
  #panel: Shown | null = null;
  /** It waits for the user's answer, given in Acta's own page. */
  #asking = false;
  #said = "";
  #pressed: { extension: string; at: number } | null = null;
  #closed = false;

  constructor(options: ExtendedViewOptions) {
    const { window, profile, runtime, events, t } = options;
    this.#options = options;
    this.#page = new ElectronView({
      ...{ window, kind: "browser", profile, t },
      events: {
        ...events,
        focused: () => {
          this.#closePopup();
          runtime.activate(this);
          events.focused();
        },
      },
      extensions: { isTheirs: (url) => runtime.isLoaded(url), menu: (place) => runtime.menus(this, place) },
    });
    const { contents } = this.#page;
    this.#contents = contents;
    this.id = contents.id;
    contents.on("did-start-loading", () => runtime.moved(this, { status: "loading" }));
    contents.on("did-stop-loading", () => runtime.moved(this, { status: "complete", url: this.address }));
    contents.on("did-navigate-in-page", (_event, url, isMainFrame) => {
      if (isMainFrame) runtime.moved(this, { url });
    });
    contents.on("page-title-updated", (_event, title) => runtime.moved(this, { title }));
    contents.once("destroyed", () => this.#end());
  }

  get contents(): WebContents {
    return this.#contents;
  }

  // ---- the page, as every view ----

  async start(): Promise<void> {
    // Before it loads anything: they write in its pages.
    if (this.#options.runs) await this.#options.runtime.enter(this);
    if (!this.#closed) await this.#page.start();
  }

  load = (url: string) => this.#page.load(url);
  back = () => this.#page.back();
  forward = () => this.#page.forward();
  reload = () => this.#page.reload();
  stopLoading = () => this.#page.stopLoading();
  toggleDevTools = () => this.#page.toggleDevTools();
  awake = (on: boolean) => this.#page.awake(on);
  draw = () => this.#page.draw();
  capture = (part: Part | null, width: number): Promise<Shot> => this.#page.capture(part, width);
  cdp = (method: string, params?: object) => this.#page.cdp(method, params);

  focus(): void {
    if (this.#panel?.whole) this.#panel.view.webContents.focus();
    else this.#page.focus();
  }

  place(at: Rect | null): void {
    this.#at = at;
    if (at) this.#options.runtime.activate(this);
    // What hides it is the question that its popup asks.
    if (!at && !this.#asking) this.#closePopup();
    this.#lay();
    const pressed = this.#pressed;
    if (!at || !pressed) return;
    this.#pressed = null;
    if (performance.now() - pressed.at < BACK_MS) this.press(pressed.extension);
  }

  close(): void {
    this.#end();
    this.#page.close();
  }

  #end(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#closePopup();
    this.closePanel();
    this.#options.runtime.leave(this);
  }

  #lay(): void {
    const at = this.#at;
    const parts = at && this.#panel ? shared(at, this.#panel.whole) : { page: at, panel: null };
    this.#page.place(parts.page);
    if (this.#panel) lay(this.#panel.view, parts.panel);
    if (!this.#popup) return;
    const [width = 0, height = 0] = this.#options.window.getContentSize();
    lay(this.#popup.view, at && !this.#asking ? popupPlace(at, this.#popup.size, { width, height }) : null);
  }

  // ---- as its extensions know it ----

  get address(): string {
    return this.#contents.isDestroyed() ? "" : this.#contents.getURL();
  }

  get loading(): boolean {
    return !this.#contents.isDestroyed() && this.#contents.isLoading();
  }

  get seen(): boolean {
    return this.#at !== null;
  }

  get panelOf(): string | null {
    return this.#panel?.extension.id ?? null;
  }

  press(extension: string): void {
    if (!this.#at) {
      // Pressed in a menu that was over the page: it is back in a moment.
      this.#pressed = { extension, at: performance.now() };
      return;
    }
    try {
      this.#options.runtime.press(this, extension);
    } catch {
      // It has nothing to show for this page.
    }
  }

  popup(extension: Installed, url: string): void {
    const again = this.#popup?.extension.id === extension.id;
    this.#closePopup();
    if (again || !this.#at) return;
    const view = this.#open(extension, url);
    const contents = view.webContents;
    this.#popup = { view, extension, whole: false, size: POPUP_FIRST };
    contents.ipc.on("extension.size", (event, width, height) => {
      if (event.senderFrame !== contents.mainFrame || this.#popup?.view !== view) return;
      if (!Number.isFinite(width) || !Number.isFinite(height)) return;
      this.#popup.size = { width, height };
      this.#lay();
    });
    contents.on("blur", () => {
      if (this.#popup?.view === view && !this.#asking && !contents.isDevToolsOpened()) this.#closePopup();
    });
    contents.on("before-input-event", (event, { type, key }) => {
      if (type !== "keyDown" || key !== "Escape") return;
      event.preventDefault();
      this.#closePopup();
      this.focus();
    });
    this.#lay();
    contents.focus();
  }

  panel(extension: Installed, url: string, whole: boolean): number {
    const { view: was } = this.#panel ?? {};
    if (this.#panel?.extension.id === extension.id && was?.webContents.getURL() === url) return was.webContents.id;
    this.#closeShown(this.#panel);
    const view = this.#open(extension, url);
    view.webContents.on("focus", () => this.#options.events.focused());
    this.#panel = { view, extension, whole };
    this.#lay();
    this.buttonsChanged();
    return view.webContents.id;
  }

  closePanel(): void {
    const panel = this.#panel;
    if (!panel) return;
    this.#panel = null;
    this.#closeShown(panel);
    if (this.#closed) return;
    this.#lay();
    this.buttonsChanged();
  }

  forget(extension: string): void {
    if (this.#popup?.extension.id === extension) this.#closePopup();
    if (this.#panel?.extension.id === extension) this.closePanel();
  }

  buttonsChanged(): void {
    if (this.#closed) return;
    const panel: ExtensionPanel | null = this.#panel && {
      id: this.#panel.extension.id,
      title: this.#panel.extension.name,
    };
    const now = { buttons: this.#options.runtime.buttons(this), panel };
    const said = JSON.stringify(now);
    if (said === this.#said) return;
    this.#said = said;
    this.#options.events.extended(now);
  }

  #closePopup(): void {
    const popup = this.#popup;
    this.#popup = null;
    this.#closeShown(popup);
  }

  #closeShown(shown: Shown | null): void {
    if (!shown) return;
    const { window } = this.#options;
    const { webContents } = shown.view;
    if (!window.isDestroyed()) window.contentView.removeChildView(shown.view);
    if (webContents && !webContents.isDestroyed()) webContents.close();
  }

  /** A page of an extension, and nothing else: its links open in a browser. */
  #open(extension: Installed, url: string): WebContentsView {
    const { window, profile, runtime, open, events } = this.#options;
    const view = new WebContentsView({
      webPreferences: {
        ...{ session: profile, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true },
        ...{ spellcheck: false, safeDialogs: true, devTools: true },
        preload: this.#options.preload,
      },
    });
    const { webContents: contents } = view;
    const own = `chrome-extension://${extension.id}/`;
    const isOwn = (to: string) => to.startsWith(own);
    const leave = (to: string) => {
      if (/^https?:/.test(to)) open(to);
    };
    runtime.attach(contents, extension.id, this);
    answerFor(contents, {
      ...events,
      allows: (to, inFrame) => isOwn(to) || (inFrame && allowsFrame(BROWSER_POLICY, to)),
      refused: () => {},
      popup: leave,
      // An agent is not told what an extension does.
      notice: () => {},
    });
    contents.on("will-navigate", (event) => {
      if (isOwn(event.url)) return;
      event.preventDefault();
      leave(event.url);
    });
    contents.setWindowOpenHandler(({ url: to }) => {
      if (isOwn(to)) setImmediate(() => this.#closed || this.panel(extension, to, true));
      else leave(to);
      return { action: "deny" };
    });
    contents.on("will-prevent-unload", (event) => event.preventDefault());
    contents.on("input-event", (_event, { type }) => {
      if (type === "mouseDown" || type === "rawKeyDown" || type === "keyDown" || type === "gestureTap") {
        runtime.acted(extension.id);
      }
    });
    contents.ipc.on("extension.prompt", (event, message, value) => {
      if (event.senderFrame !== contents.mainFrame || !isOwn(contents.getURL()) || this.#asking) {
        event.returnValue = null;
        return;
      }
      void this.#ask(extension, message, value).then((answer) => {
        if (contents.isDestroyed()) return;
        event.returnValue = answer;
        runtime.acted(extension.id);
        this.#lay();
        contents.focus();
      });
    });
    // It closed itself: `window.close()`.
    contents.once("destroyed", () => {
      if (this.#popup?.view === view) this.#closePopup();
      if (this.#panel?.view === view) this.closePanel();
    });
    contents.once("render-process-gone", () => {
      if (this.#popup?.view === view) this.#closePopup();
      if (this.#panel?.view === view) this.closePanel();
    });
    view.setBackgroundColor("#ffffff");
    view.setVisible(false);
    window.contentView.addChildView(view);
    contents.loadURL(url).catch(() => events.notice("navigation", originOf(url)));
    return view;
  }

  async #ask(extension: Installed, message: unknown, value: unknown): Promise<string | null> {
    this.#asking = true;
    this.#lay();
    try {
      return await this.#options.ask(extension, String(message).slice(0, 500), String(value).slice(0, 2_000));
    } finally {
      this.#asking = false;
    }
  }
}

function lay(view: WebContentsView, at: Rect | null): void {
  if (at) view.setBounds(at);
  view.setVisible(at !== null);
}
