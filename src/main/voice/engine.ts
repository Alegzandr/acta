/**
 * Acta's side of the engine's process: started for a take, kept warm between
 * two, ended after five minutes without one. One request at a time is given to
 * it, so that what a take no longer wants is never decoded.
 */
import type { Heard, Spoken } from "../../shared/voice.ts";
import type { WhisperOptions } from "./whisper.ts";
import type { Probe, Reply, Request } from "./worker.ts";

const IDLE_MS = 5 * 60_000;
/** A phrase nobody waits for any more may take this long, before its process is ended. */
const LEFT_MS = 10_000;
const SLOW = 3;
const SAMPLES_PER_MS = 16;

export interface EngineProcess {
  post(request: Request): void;
  end(): void;
}
export type Spawn = (on: { reply(reply: Reply): void; exit(): void }) => EngineProcess;

export interface EngineOptions {
  spawn: Spawn;
  nativeDir: string | null;
  now?: () => number;
}

/** `gone`: its process ended by itself. `stopped`: Acta ended it. */
type Answer = Reply | "gone" | "stopped";
interface Asked {
  request: Request;
  since: number;
  answer(answer: Answer): void;
}
interface Phrase {
  take: number;
  language: Spoken;
  samples: Float32Array;
  heard(heard: Heard): void;
}

export class Engine {
  readonly #options: EngineOptions;
  readonly #now: () => number;
  #process: EngineProcess | null = null;
  #asked: Asked | null = null;
  #model: WhisperOptions | null = null;
  /** Resolves with what the last load gave. */
  #loaded: Promise<"model" | "engine" | null> | null = null;
  /** The graphics card took the process down: not used again until Acta restarts. */
  #cardFailed = false;
  #queue: Phrase[] = [];
  #working = false;
  #idle: NodeJS.Timeout | undefined;

  constructor(options: EngineOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  /** In a process of its own: a driver may take it down. */
  async probe(dir: string): Promise<Probe | null> {
    const reply = await new Promise<Answer>((answer) => {
      const process = this.#options.spawn({ reply: (reply) => end(reply), exit: () => answer("gone") });
      const end = (reply: Reply) => {
        answer(reply);
        process.end();
      };
      process.post({ kind: "probe", nativeDir: this.#options.nativeDir, dir });
    });
    return typeof reply === "object" && "ok" in reply ? (reply.ok as Probe) : null;
  }

  /** Makes `options` the model loaded, if it is not already. */
  load(options: WhisperOptions): Promise<"model" | "engine" | null> {
    this.#touch();
    const wanted = { ...options, gpu: options.gpu && !this.#cardFailed };
    const same = this.#process && JSON.stringify(wanted) === JSON.stringify(this.#model);
    if (!same || !this.#loaded) {
      this.stop();
      this.#model = wanted;
      this.#loaded = this.#start(wanted);
    }
    return this.#loaded;
  }

  async #start(options: WhisperOptions): Promise<"model" | "engine" | null> {
    const reply = await this.#ask({ kind: "load", nativeDir: this.#options.nativeDir, options });
    if (reply === "stopped") return "engine";
    if (reply !== "gone" && "ok" in reply) return null;
    if (options.gpu) {
      this.#cardFailed = true;
      return this.load(options);
    }
    this.stop();
    return reply === "gone" ? "engine" : "model";
  }

  /** In the order they come. */
  hear(take: number, language: Spoken, samples: Float32Array): Promise<Heard> {
    this.#touch();
    return new Promise((heard) => {
      this.#queue.push({ take, language, samples, heard });
      void this.#work();
    });
  }

  async #work(): Promise<void> {
    if (this.#working) return;
    this.#working = true;
    for (let phrase = this.#queue.shift(); phrase; phrase = this.#queue.shift()) {
      const heard = await this.#decode(phrase);
      phrase.samples.fill(0);
      phrase.heard(heard);
    }
    this.#working = false;
    this.#touch();
  }

  async #decode({ take, language, samples }: Phrase): Promise<Heard> {
    const failed = await (this.#loaded ?? "engine");
    if (failed) return { error: failed };
    const card = this.#model?.gpu;
    const from = this.#now();
    const reply = await this.#ask({ kind: "hear", take, language, samples });
    if (reply === "stopped") return { error: "engine" };
    if (reply === "gone") {
      if (!card || !this.#model) return { error: "engine" };
      this.#cardFailed = true;
      const again = await this.load(this.#model);
      return again ? { error: again } : this.#decode({ take, language, samples, heard: () => {} });
    }
    if ("error" in reply) return { error: reply.error };
    const slow = this.#now() - from > (SLOW * samples.length) / SAMPLES_PER_MS;
    return { text: reply.ok as string, slow };
  }

  #ask(request: Request): Promise<Answer> {
    return new Promise((answer) => {
      this.#process ??= this.#spawn();
      this.#asked = { request, since: this.#now(), answer };
      this.#process.post(request);
    });
  }

  #spawn(): EngineProcess {
    const process = this.#options.spawn({
      reply: (reply) => {
        if (this.#process === process) this.#settle(reply);
      },
      exit: () => {
        if (this.#process !== process) return;
        this.#process = null;
        this.#loaded = null;
        this.#settle("gone");
      },
    });
    return process;
  }

  #settle(answer: Answer): void {
    const asked = this.#asked;
    this.#asked = null;
    asked?.answer(answer);
  }

  /** What a take still had to say is not wanted any more. */
  end(take: number): void {
    const left = this.#queue.filter((phrase) => phrase.take === take);
    this.#queue = this.#queue.filter((phrase) => phrase.take !== take);
    for (const { samples, heard } of left) {
      samples.fill(0);
      heard({ text: "", slow: false });
    }
    const asked = this.#asked;
    if (asked) {
      if (asked.request.kind !== "hear" || asked.request.take !== take) return;
      const wait = Math.max(0, LEFT_MS - (this.#now() - asked.since));
      setTimeout(() => this.#asked === asked && this.#again(), wait).unref();
    }
    this.#process?.post({ kind: "end" });
  }

  #again(): void {
    const model = this.#model;
    this.stop();
    if (model) void this.load(model);
  }

  #touch(): void {
    clearTimeout(this.#idle);
    this.#idle = setTimeout(() => (this.#working ? this.#touch() : this.stop()), IDLE_MS);
    this.#idle.unref();
  }

  stop(): void {
    const process = this.#process;
    this.#process = null;
    this.#loaded = null;
    this.#model = null;
    this.#settle("stopped");
    process?.end();
  }
}
