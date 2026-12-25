/** Claude Code's hold on one browser: what `core/browser/ops.ts` needs of it, Stop, Resume and Done. */
import { Events } from "../../core/browser/events.ts";
import { type Activity, type HandoffEnd, type Host, type Part, type Shot, setUp } from "../../core/browser/ops.ts";
import type { Policy } from "../../core/browser/policy.ts";
import type { WebInstance } from "../../shared/web.ts";
import type { View } from "./view.ts";

const ANSWER_MS = 10_000;
const OPEN_MS = 30_000;
const LOAD_MS = 15_000;
const HIGHLIGHT_MS = 300;
const HIGHLIGHT = {
  contentColor: { r: 70, g: 120, b: 230, a: 0.15 },
  borderColor: { r: 70, g: 120, b: 230, a: 0.9 },
};

interface AgentHostOptions {
  policy: Policy;
  /** Makes its view if it has none. */
  open(): Promise<void>;
  view(): View | null;
  address(): string;
  /** Stops it, as the user would. */
  halt(): void;
  changed(patch: Partial<Pick<WebInstance, "activity" | "handoff">>): void;
}

export class AgentHost implements Host {
  readonly events = new Events();
  readonly policy: Policy;
  readonly #options: AgentHostOptions;
  /** Ends every call that waits for the page: Stop, or its view was closed. */
  #calls = new AbortController();
  #stopped = false;
  #finish: ((end: HandoffEnd) => void) | null = null;
  #highlight: NodeJS.Timeout | undefined;

  constructor(options: AgentHostOptions) {
    this.#options = options;
    this.policy = options.policy;
  }

  get stopped(): boolean {
    return this.#stopped;
  }

  get signal(): AbortSignal {
    return this.#calls.signal;
  }

  // ---- the user ----

  stop(stopped: boolean): void {
    this.#stopped = stopped;
    if (!stopped) return;
    this.finish("stopped");
    this.#abort("stopped by the user");
  }

  /** Ends the handoff that waits, if one does. */
  finish(end: HandoffEnd): void {
    this.#finish?.(end);
  }

  /** The browser was closed for good. */
  end(): void {
    this.stop(true);
  }

  /** What the user sees is the same as when they press Stop. */
  halt(): void {
    this.#options.halt();
  }

  abandon(): void {
    this.finish("timeout");
    this.#abort("the session ended");
  }

  /** Its view is gone, for now. */
  closed(why = "the browser was closed"): void {
    clearTimeout(this.#highlight);
    this.#abort(why);
    this.events.reset();
  }

  /** Of a new view, before Claude Code or the user sees it. */
  setUp(view: View): Promise<void> {
    const cdp = <T>(method: string, params?: object) =>
      within(ANSWER_MS, `${method}: no answer in 10 s`, view.cdp(method, params)) as Promise<T>;
    return setUp({ cdp, events: this.events });
  }

  // ---- Claude Code ----

  async ensure(): Promise<void> {
    const { signal } = this.#calls;
    const wasOpen = this.#options.view() !== null;
    await this.#wait(OPEN_MS, "the agent browser did not start in 30 s", this.#options.open());
    this.#view().awake(true);
    // Closed since, it came back at its address.
    if (!wasOpen && this.#options.address()) {
      await this.events.until(
        () => this.events.loads > 0,
        LOAD_MS,
        () => signal.aborted,
      );
    }
    signal.throwIfAborted();
    await this.#wait(ANSWER_MS, "the page did not draw in 10 s", this.#view().draw());
  }

  async cdp<T>(method: string, params?: object): Promise<T> {
    this.#refuseStopped();
    return this.#wait(ANSWER_MS, `${method}: no answer in 10 s`, this.#view().cdp(method, params)) as Promise<T>;
  }

  async capture(part: Part | null, width: number): Promise<Shot> {
    this.#refuseStopped();
    return this.#wait(ANSWER_MS, "no image in 10 s", this.#view().capture(part, width));
  }

  activity(activity: Activity): void {
    this.#options.changed({ activity });
  }

  highlight(node: number): void {
    if (this.#stopped) return;
    const view = this.#options.view();
    view?.cdp("Overlay.highlightNode", { highlightConfig: HIGHLIGHT, backendNodeId: node }).catch(() => {});
    clearTimeout(this.#highlight);
    this.#highlight = setTimeout(() => view?.cdp("Overlay.hideHighlight").catch(() => {}), HIGHLIGHT_MS);
  }

  async handoff(message: string, ms: number): Promise<HandoffEnd> {
    if (this.#stopped) return "stopped";
    this.#options.changed({ handoff: message });
    let timer: NodeJS.Timeout | undefined;
    const end = await new Promise<HandoffEnd>((resolve) => {
      this.#finish = resolve;
      timer = setTimeout(resolve, ms, "timeout");
    });
    clearTimeout(timer);
    this.#finish = null;
    this.#options.changed({ handoff: null });
    return end;
  }

  /** Whatever an operation checks by itself, nothing reaches the page after Stop. */
  #refuseStopped(): void {
    if (this.#stopped) throw new Error("stopped by the user");
  }

  #view(): View {
    const view = this.#options.view();
    if (!view) throw new Error("the browser was closed");
    return view;
  }

  #abort(why: string): void {
    this.#calls.abort(new Error(why));
    this.#calls = new AbortController();
  }

  #wait<T>(ms: number, late: string, answer: Promise<T>): Promise<T> {
    return within(ms, late, answer, this.#calls.signal);
  }
}

export function within<T>(ms: number, late: string, answer: Promise<T>, signal?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(late)), ms);
    const aborted = () => reject(signal?.reason);
    signal?.addEventListener("abort", aborted, { once: true });
    answer.then(resolve, reject).finally(() => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", aborted);
    });
  });
}
