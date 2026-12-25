/**
 * What a page of the agent browser reports between two calls: loads, console,
 * requests, and what the policy blocked. The app feeds it the DevTools events
 * and its own, the operations read it and empty it.
 */
import { appMasks } from "../vault/masks.ts";
import { clip, originOf } from "./policy.ts";
import { oneLine } from "./render.ts";

/** Kept at most, the oldest dropped first. */
const KEPT = 300;
/** A page that opens file choosers in a loop does not grow this. */
export const NOTICES_MAX = 50;
/** A `data:` URL can be megabytes. */
const URL_KEPT = 2_048;
/** Where the vault's values are looked for, before the cut that is kept. */
const READ_MAX = 64 * 1024;
/** How often a wait looks whether the user pressed Stop. */
const STOP_CHECK_MS = 100;

export interface ConsoleMessage {
  severity: "error" | "warning" | "info";
  kind: string;
  /** The page's. One line. */
  text: string;
}

export interface NetworkRequest {
  method: string;
  /** The page's. */
  url: string;
  kind: string;
  status: number | null;
  size: number | null;
  failed: string | null;
  done: boolean;
}

/** What was refused or dismissed, said once, in the next reply. `what` is an origin, a kind or a scheme. */
export interface Notice {
  kind:
    | "navigation"
    | "download"
    /** A new window, opened in the same page instead. */
    | "popup_here"
    | "popup"
    | "dialog"
    | "permission"
    | "http_auth"
    | "file_chooser"
    /** `mailto:` and the like: never launched. */
    | "external_app";
  what: string;
}

interface RemoteObject {
  value?: unknown;
  description?: string;
  unserializableValue?: string;
}
interface Params {
  frameId?: string;
  frame?: { parentId?: string; url?: string };
  type?: string;
  args?: RemoteObject[];
  exceptionDetails?: { text?: string; exception?: RemoteObject };
  requestId?: string;
  request?: { method?: string; url?: string };
  response?: { status?: number };
  encodedDataLength?: number;
  canceled?: boolean;
  errorText?: string;
  message?: string;
}

const textOf = ({ value, description, unserializableValue }: RemoteObject): string => {
  if (typeof value === "string") return value;
  return value === undefined || value === null
    ? (description ?? unserializableValue ?? String(value))
    : JSON.stringify(value);
};

export class Events {
  loads = 0;
  /** Loads that the main frame started, and those that ended, well or not. */
  navigations = 0;
  stops = 0;
  mainFrame: string | null = null;
  /** The fields of the document in it that hold a value of the vault's, and what stands for it. */
  readonly filled: {
    document: string;
    nodes: Map<number, string>;
    /** A code that the page put in several boxes: each says no digit while the code may serve. */
    split: { label: string; until: number } | null;
  } = { document: "", nodes: new Map(), split: null };
  /** Of the page that is shown. */
  origin: string | null = null;
  /** The entry whose value came up on a page where it may not be used, until the next reply. */
  strayed: number | null = null;
  /** The values of the vault's that no reply may hold. */
  readonly masks = appMasks;
  #console: ConsoleMessage[] = [];
  #dropped = 0;
  #requests = new Map<string, NetworkRequest>();
  #notices: Notice[] = [];
  readonly #waiting = new Set<() => void>();

  readonly #handlers: Record<string, (params: Params) => void> = {
    "Page.loadEventFired": () => {
      this.loads++;
    },
    "Page.frameNavigated": ({ frame }) => {
      if (!frame || frame.parentId) return;
      this.origin = originOf(frame.url ?? "");
      this.filled.split = null;
    },
    "Page.frameStartedLoading": ({ frameId }) => {
      if (this.#isMain(frameId)) this.navigations++;
    },
    "Page.frameStoppedLoading": ({ frameId }) => {
      if (this.#isMain(frameId)) this.stops++;
    },
    "Page.fileChooserOpened": () => this.notice("file_chooser"),
    "Page.javascriptDialogOpening": ({ type }) => this.notice("dialog", type === "beforeunload" ? "leave-page" : type),
    "Runtime.consoleAPICalled": ({ type: kind = "log", args = [] }) =>
      this.#log(
        kind === "error" || kind === "assert" ? "error" : kind === "warning" ? "warning" : "info",
        kind,
        args.map(textOf).join(" "),
      ),
    "Runtime.exceptionThrown": ({ exceptionDetails: details }) =>
      this.#log("error", "exception", details?.exception?.description ?? details?.text ?? "exception"),
    "Network.requestWillBeSent": ({ requestId, request, type }) => {
      if (!requestId) return;
      this.#requests.set(requestId, {
        method: request?.method ?? "GET",
        url: this.hide((request?.url ?? "").slice(0, READ_MAX)).slice(0, URL_KEPT),
        kind: type ?? "Other",
        ...{ status: null, size: null, failed: null, done: false },
      });
      for (const oldest of this.#requests.keys()) {
        if (this.#requests.size <= KEPT) break;
        this.#requests.delete(oldest);
      }
    },
    "Network.responseReceived": ({ requestId, response, type }) =>
      this.#request(requestId, { status: response?.status ?? null, ...(type && { kind: type }) }),
    "Network.loadingFinished": ({ requestId, encodedDataLength }) =>
      this.#request(requestId, { size: encodedDataLength ?? null, done: true }),
    "Network.loadingFailed": ({ requestId, canceled, errorText }) =>
      this.#request(requestId, { failed: clip(canceled ? "canceled" : (errorText ?? "failed"), 40), done: true }),
  };

  /** What the page says, without the values of the vault's. */
  hide(text: string): string {
    this.strayed ??= this.masks.strayed(text, this.origin);
    return this.masks.hide(text, this);
  }

  hideIn<T>(value: T): T {
    if (this.masks.isEmpty) return value;
    this.strayed ??= this.masks.strayed(JSON.stringify(value) ?? "", this.origin);
    return this.masks.hideIn(value, this);
  }

  on(method: string, params: unknown): void {
    this.#handlers[method]?.((params ?? {}) as Params);
    for (const wake of this.#waiting) wake();
  }

  notice(kind: Notice["kind"], what = ""): void {
    if (this.#notices.length < NOTICES_MAX) this.#notices.push({ kind, what });
  }

  /** The page was closed or made again. */
  reset(): void {
    this.loads = this.navigations = this.stops = this.#dropped = 0;
    this.mainFrame = null;
    this.filled.nodes.clear();
    this.filled.split = null;
    this.origin = null;
    this.#console = [];
    this.#requests.clear();
    this.#notices = [];
    for (const wake of this.#waiting) wake();
  }

  /** Until `is` holds, `stopped` says to give up, or the time is over: whether it holds. */
  async until(is: () => boolean, ms: number, stopped: () => boolean): Promise<boolean> {
    const end = performance.now() + ms;
    while (!is()) {
      const left = end - performance.now();
      if (left <= 0 || stopped()) return false;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => wake(), Math.min(left, STOP_CHECK_MS));
        const wake = () => {
          clearTimeout(timer);
          this.#waiting.delete(wake);
          resolve();
        };
        this.#waiting.add(wake);
      });
    }
    return true;
  }

  /** Those since the last call, and how many older ones nobody read. */
  drainConsole(): { messages: ConsoleMessage[]; dropped: number } {
    const drained = { messages: this.#console, dropped: this.#dropped };
    this.#console = [];
    this.#dropped = 0;
    return drained;
  }

  /** Those that ended since the last call. The others stay for the next one. */
  drainNetwork(): NetworkRequest[] {
    const ended = [...this.#requests].filter(([, request]) => request.done);
    for (const [id] of ended) this.#requests.delete(id);
    return ended.map(([, request]) => request);
  }

  drainNotices(): Notice[] {
    const drained = this.#notices;
    this.#notices = [];
    return drained;
  }

  #isMain(frame: string | undefined): boolean {
    return this.mainFrame === null || frame === this.mainFrame;
  }

  #request(id: string | undefined, change: Partial<NetworkRequest>): void {
    const request = this.#requests.get(id ?? "");
    if (request) Object.assign(request, change);
  }

  #log(severity: ConsoleMessage["severity"], kind: string, text: string): void {
    this.#console.push({ severity, kind, text: oneLine(this.hide(text.slice(0, READ_MAX)), 160) });
    if (this.#console.length > KEPT) {
      this.#console.shift();
      this.#dropped++;
    }
  }
}
