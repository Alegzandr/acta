/**
 * One take at a time in the app: from the press that starts it to its last word
 * written (docs/design/components-voice.md 5). Nothing here knows React, the
 * editors or the microphone, which are given to it.
 */
import type { EngineFailure, VoiceBridge } from "../../shared/voice.ts";
import { store } from "../store.ts";
import type { Place } from "./insert.ts";
import type { Microphone, MicrophoneFailure, OpenMicrophone } from "./microphone.ts";

/** Held this long, the key or the button is push to talk. */
const HELD_MS = 300;

/** An editor one can dictate in. The object itself is its identity. */
export interface Field {
  /** Where its caret is now; null when it has none yet. */
  place(): Place | null;
  focus(): void;
}

export type Phase = "idle" | "starting" | "listening" | "writing";
/** What is said under the editor until its next take. */
export type Line =
  MicrophoneFailure | Exclude<EngineFailure, "failed"> | "nothing_heard" | "silence" | "limit" | "slow";

export interface View {
  phase: Phase;
  /** When the phase began. */
  since: number;
  line: Line | null;
}
export const IDLE: View = { phase: "idle", since: 0, line: null };

interface Take {
  id: number;
  field: Field;
  place: Place;
  /** Null until it is open, and once it is closed. */
  microphone: Microphone | null;
  /** The person or a limit ended it: no more is heard, the last words are written. */
  stopping: boolean;
  /** Esc, or its engine is gone: nothing more is written. */
  dropped: boolean;
  /** Phrases not answered yet, and whether the last one was given. */
  waiting: number;
  all: boolean;
  /** Its microphone was open: silence is worth saying. */
  listened: boolean;
  written: boolean;
  over: Promise<boolean>;
  settle(kept: boolean): void;
}

export interface Tools {
  engine: Pick<VoiceBridge, "allowed" | "begin" | "phrase" | "end">;
  open: OpenMicrophone;
  device(): string | null;
  now?(): number;
}

export class Dictation {
  readonly #tools: Tools;
  readonly #now: () => number;
  readonly views = store<ReadonlyMap<Field, View>>(new Map());
  /** Of the take that listens, from 0 to 1. */
  readonly level = store(0);
  /** The take that has the microphone, or is about to. */
  #active: Take | null = null;
  readonly #takes = new Map<Field, Take>();
  #count = 0;
  #pressed: { field: Field; at: number } | null = null;
  #slowSaid = false;

  constructor(tools: Tools) {
    this.#tools = tools;
    this.#now = tools.now ?? (() => performance.now());
  }

  view(field: Field): View {
    return this.views.get().get(field) ?? IDLE;
  }

  /** One that starts or listens. */
  get running(): Field | null {
    return this.#active?.field ?? null;
  }

  #show(field: Field, change: Partial<View>): void {
    const shown = this.view(field);
    const since = change.phase && change.phase !== shown.phase ? this.#now() : shown.since;
    this.views.set(new Map(this.views.get()).set(field, { ...shown, since, ...change }));
  }

  /** The key or the button goes down. A key held repeats itself: only the first counts. */
  down(field: Field): void {
    if (this.#pressed) return;
    const running = this.#active?.field === field;
    this.#pressed = { field, at: running ? Number.POSITIVE_INFINITY : this.#now() };
    if (running) this.stop();
    else void this.start(field);
  }

  up(): void {
    const pressed = this.#pressed;
    this.#pressed = null;
    if (pressed && this.#now() - pressed.at >= HELD_MS && this.#active?.field === pressed.field) this.stop();
  }

  async start(field: Field): Promise<void> {
    if (this.view(field).phase !== "idle") return;
    // The last words of the other take are still written where it was.
    this.stop();
    const place = field.place();
    if (!place) return;
    let settle: Take["settle"] = () => {};
    const over = new Promise<boolean>((resolve) => {
      settle = resolve;
    });
    const take: Take = {
      ...{ id: ++this.#count, field, place, microphone: null, over, settle },
      ...{ stopping: false, dropped: false, waiting: 0, all: false, listened: false, written: false },
    };
    this.#active = take;
    this.#takes.set(field, take);
    this.#show(field, { phase: "starting", line: null });
    const { engine, open, device } = this.#tools;
    // A call to it that is not answered is an engine that is gone.
    const allowed = await engine.allowed().catch(() => null);
    if (!allowed) return this.#fail(take, allowed === null ? "engine" : "blocked");
    if (take.stopping) return this.#allHeard(take);
    void engine
      .begin(take.id)
      .catch(() => "engine" as const)
      .then((failure) => {
        if (failure && failure !== "failed") this.#fail(take, failure);
      });
    try {
      const microphone = await open(device(), {
        phrase: (samples) => void this.#heard(take, samples),
        level: (level) => this.#active === take && this.level.set(level),
        stopped: (why) => {
          take.microphone = null;
          this.#show(field, { line: why });
          this.#stop(take);
          this.#allHeard(take);
        },
      });
      // Stopped or dropped while it opened.
      if (take.stopping || take.dropped) {
        microphone.discard();
        return this.#allHeard(take);
      }
      take.microphone = microphone;
      take.listened = true;
      this.#show(field, { phase: "listening" });
    } catch (failure) {
      this.#fail(take, failure as MicrophoneFailure);
    }
  }

  /** Stops listening. What was said is still written. */
  stop(): void {
    if (this.#active) this.#stop(this.#active);
  }

  #stop(take: Take): void {
    if (take.stopping) return;
    take.stopping = true;
    if (this.#active === take) this.#active = null;
    this.level.set(0);
    const { microphone } = take;
    take.microphone = null;
    this.#show(take.field, { phase: "writing" });
    // Still opening, `start` ends it.
    if (microphone) void microphone.finish().then(() => this.#allHeard(take));
  }

  async #heard(take: Take, samples: Float32Array): Promise<void> {
    take.waiting++;
    const heard = await this.#tools.engine.phrase(take.id, samples).catch(() => ({ error: "engine" as const }));
    samples.fill(0);
    take.waiting--;
    if (take.dropped) return;
    if ("text" in heard) {
      if (heard.text.trim()) {
        take.written = true;
        take.place.write(heard.text);
      }
      if (heard.slow && !this.#slowSaid) {
        this.#slowSaid = true;
        this.#show(take.field, { line: "slow" });
      }
    } else if (heard.error !== "failed") return this.#fail(take, heard.error);
    this.#settle(take);
  }

  #allHeard(take: Take): void {
    take.all = true;
    this.#settle(take);
  }

  #settle(take: Take): void {
    if (this.#takes.get(take.field) !== take || !take.all || take.waiting > 0) return;
    if (take.listened && !take.written && !this.view(take.field).line)
      this.#show(take.field, { line: "nothing_heard" });
    this.#close(take, true);
  }

  #fail(take: Take, line: Line): void {
    if (this.#takes.get(take.field) !== take) return;
    this.#drop(take);
    this.#show(take.field, { line });
  }

  #drop(take: Take): void {
    take.dropped = true;
    take.stopping = true;
    take.microphone?.discard();
    take.microphone = null;
    if (this.#active === take) this.#active = null;
    this.level.set(0);
    this.#close(take, false);
  }

  #close(take: Take, kept: boolean): void {
    this.#takes.delete(take.field);
    take.place.end();
    this.#tools.engine.end(take.id);
    this.#show(take.field, { phase: "idle" });
    take.settle(kept);
  }

  /** Esc: what is not written yet is given up. False when there was no take. */
  drop(field: Field): boolean {
    const take = this.#takes.get(field);
    if (take) this.#drop(take);
    return take !== undefined;
  }

  /** Before a text is saved: resolves with its last words written, false when they were given up. */
  finish(field: Field): Promise<boolean> {
    const take = this.#takes.get(field);
    if (!take) return Promise.resolve(true);
    this.#stop(take);
    return take.over;
  }

  /** The editor lost the focus, or goes away. */
  leave(field: Field): void {
    if (this.#active?.field === field) this.stop();
  }

  /** The editor is gone: what it showed goes with it. */
  forget(field: Field): void {
    this.leave(field);
    const forget = () => {
      const views = new Map(this.views.get());
      if (views.delete(field)) this.views.set(views);
    };
    const take = this.#takes.get(field);
    if (take) void take.over.then(forget);
    else forget();
  }

  clearLine(field: Field): void {
    this.#show(field, { line: null });
  }
}
