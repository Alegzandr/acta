/**
 * What the app asks of a web page's view, whatever draws it (`electron-view.ts`,
 * or a made-up one in the tests), and what the view tells it.
 */
import type { Notice } from "../../core/browser/events.ts";
import type { Part, Shot } from "../../core/browser/ops.ts";
import type { ExtensionButton, ExtensionPanel } from "../../shared/browser-setup.ts";
import type { Rect } from "../../shared/web.ts";

export interface ViewEvents {
  /** Of every address before anything is loaded from it, in the page and in its frames. */
  allows(url: string, inFrame: boolean): boolean;
  /** `allows` said no. `byUser`: just after the user did something in the page. */
  refused(url: string, inFrame: boolean, byUser: boolean): void;
  /** It asked for a window of its own, and never gets one. */
  popup(url: string, byUser: boolean): void;
  notice(kind: Notice["kind"], what: string): void;
  moved(at: { address: string; canBack: boolean; canForward: boolean }): void;
  /** `error` is Chromium's name for it: `ERR_NAME_NOT_RESOLVED`. */
  failed(url: string, error: string): void;
  /** Its process ended. */
  gone(): void;
  /** The page closed its window: `window.close()`. */
  closedItself(): void;
  /** The user went into it. */
  focused(): void;
  /** One of the keys that Acta keeps (`src/shared/web-keys.ts`). */
  command(id: string): void;
  /** What its extensions show beside the address, and beside the page. */
  extended(now: { buttons: ExtensionButton[]; panel: ExtensionPanel | null }): void;
  /** A message of the DevTools protocol. */
  devtools(method: string, params: unknown): void;
}

export interface View {
  /** Before anything else: ready for `cdp`. */
  start(): Promise<void>;
  load(url: string): void;
  back(): void;
  forward(): void;
  reload(): void;
  stopLoading(): void;
  /** Its place in the window. Null hides it: it keeps its size. */
  place(at: Rect | null): void;
  focus(): void;
  toggleDevTools(): void;
  /** While hidden, it draws and takes input only awake. */
  awake(on: boolean): void;
  /** A page takes no input before it has drawn once: until it has. */
  draw(): Promise<void>;
  capture(part: Part | null, width: number): Promise<Shot>;
  cdp(method: string, params?: object): Promise<unknown>;
  /** The user pressed the button of an extension. */
  press?(extension: string): void;
  closePanel?(): void;
  close(): void;
}
