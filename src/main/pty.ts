/**
 * One program in a pseudo terminal. Its output goes to the page in batches,
 * and the program waits while the page is behind: a flood of output never
 * piles up in memory.
 */
import { app } from "electron";
import type { IPty } from "node-pty";
import type { LaunchSpec } from "../core/claude/launch.ts";
import { envName, withoutSession } from "../core/claude/program.ts";
import { loadNative } from "../core/native.ts";
import { currentOs } from "../core/paths.ts";
import type { Size } from "../shared/sessions.ts";

const BATCH_MS = 5;
/** Characters sent and not yet drawn: above, the program waits; below, it goes on. */
const BEHIND_MAX = 400_000;
const BEHIND_LOW = 100_000;
const KILL_AFTER_MS = 3_000;

export interface PtyEvents {
  data(text: string): void;
  /** Once, whatever ended it. */
  exit(code: number | null): void;
}

export class Pty {
  readonly #pty: IPty;
  readonly #events: PtyEvents;
  #batch = "";
  #timer: NodeJS.Timeout | null = null;
  #behind = 0;
  #paused = false;
  #ended = false;
  #killed = false;
  #shown = false;
  #size: Size | null = null;

  /** Throws when the program cannot be started. */
  constructor(spec: LaunchSpec, searchPath: string, { cols, rows }: Size, events: PtyEvents) {
    this.#events = events;
    const env = withoutSession(process.env);
    env[envName(currentOs, env, "PATH")] = searchPath;
    this.#pty = loadNative<typeof import("node-pty")>("node-pty").spawn(spec.program, spec.args, {
      name: "xterm-256color",
      cols,
      rows,
      cwd: spec.cwd,
      env: {
        ...env,
        TERM: "xterm-256color",
        COLORTERM: "truecolor",
        TERM_PROGRAM: "Acta",
        TERM_PROGRAM_VERSION: app.getVersion(),
        ...spec.env,
      },
      // The same console on every version of Windows (ADR 0002, 4).
      useConptyDll: true,
    });
    this.#pty.onData((text) => this.#receive(text));
    this.#pty.onExit(({ exitCode, signal }) => this.#exit(signal ? null : exitCode));
  }

  #receive(text: string): void {
    this.#batch += text;
    this.#behind += text.length;
    if (!this.#paused && !this.#killed && this.#behind > BEHIND_MAX) {
      this.#paused = true;
      this.#pty.pause();
    }
    this.#timer ??= setTimeout(() => this.#flush(), BATCH_MS);
  }

  #flush(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    const text = this.#batch;
    this.#batch = "";
    if (text) this.#events.data(text);
    this.#shown = true;
    this.#applySize();
  }

  #exit(code: number | null): void {
    if (this.#ended) return;
    this.#ended = true;
    this.#flush();
    this.#events.exit(code);
  }

  /** The page has drawn `length` characters. */
  drawn(length: number): void {
    this.#behind = Math.max(0, this.#behind - length);
    if (this.#paused && this.#behind < BEHIND_LOW && !this.#ended) {
      this.#paused = false;
      this.#pty.resume();
    }
  }

  write(text: string): void {
    if (!this.#ended) this.#pty.write(text);
  }

  resize(size: Size): void {
    this.#size = size;
    this.#applySize();
  }

  /** Not before the first output: until then node-pty puts it off on Windows, out of reach of this `catch`. */
  #applySize(): void {
    if (!this.#size || !this.#shown || this.#ended) return;
    const { cols, rows } = this.#size;
    this.#size = null;
    try {
      this.#pty.resize(cols, rows);
    } catch {
      // The program is gone, and its end is on its way.
    }
  }

  kill(): void {
    if (this.#ended) return;
    // Its last output is read to the end, or node-pty would keep the pipe open.
    this.#killed = true;
    if (this.#paused) this.#pty.resume();
    this.#paused = false;
    this.#pty.kill();
    if (currentOs === "windows") return;
    // One that ignores the hang-up is not left behind.
    setTimeout(() => {
      if (!this.#ended) this.#pty.kill("SIGKILL");
    }, KILL_AFTER_MS).unref();
  }
}
