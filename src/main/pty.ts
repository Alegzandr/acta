/**
 * One program in a pseudo terminal. Its output goes to the page in batches,
 * and the program waits while the page is behind: a flood of output never
 * piles up in memory.
 */
import fs from "node:fs";
import { StringDecoder } from "node:string_decoder";
import type { ReadStream } from "node:tty";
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
/** node-pty drops what is unread 200 ms after the program ended: a paused one is looked at more often. */
const ALIVE_MS = 50;

export interface PtyEvents {
  data(text: string): void;
  /** Once, whatever ended it. */
  exit(code: number | null): void;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** What node-pty holds and does not show, on macOS and Linux. */
interface UnixPty {
  _socket: ReadStream & { _handle: { readStop(): void; readStart(): void } | null };
  _fd: number;
}
const unix = (pty: IPty) => pty as unknown as UnixPty;

/**
 * Stops and restarts reading. `pause` of node-pty leaves Node reading into a
 * buffer, which is thrown away if the program ends meanwhile: on macOS and
 * Linux the handle itself stops, and the system keeps the rest.
 */
function setReading(pty: IPty, on: boolean): void {
  if (currentOs === "windows") {
    if (on) pty.resume();
    else pty.pause();
  } else if (on) unix(pty)._socket._handle?.readStart();
  else unix(pty)._socket._handle?.readStop();
}

/**
 * The output of `pty`, whole. Once a program has ended, libuv takes the first
 * short read for the end of a terminal, when the system may hold several more.
 */
function onOutput(pty: IPty, output: (text: string) => void): void {
  if (currentOs === "windows") {
    pty.onData(output);
    return;
  }
  // Bytes, one per character: what is read here goes on from where Node stopped, even inside a character.
  const { _socket: socket, _fd: fd } = unix(pty);
  socket.setEncoding("latin1");
  const utf8 = new StringDecoder("utf8");
  pty.onData((bytes) => output(utf8.write(Buffer.from(bytes, "latin1"))));
  socket.prependOnceListener("end", () => {
    const rest = Buffer.alloc(64 * 1024);
    try {
      for (let n = fs.readSync(fd, rest); n > 0; n = fs.readSync(fd, rest)) output(utf8.write(rest.subarray(0, n)));
    } catch {
      // Nothing is left: a terminal without a program answers with an error.
    }
  });
}

export class Pty {
  readonly #pty: IPty;
  readonly #events: PtyEvents;
  #batch = "";
  #timer: NodeJS.Timeout | null = null;
  #behind = 0;
  #paused = false;
  #ended = false;
  /** No more pauses: what is left is read to the end. */
  #draining = false;
  #alive: NodeJS.Timeout | undefined;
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
    onOutput(this.#pty, (text) => this.#receive(text));
    this.#pty.onExit(({ exitCode, signal }) => this.#exit(signal ? null : exitCode));
  }

  #receive(text: string): void {
    this.#batch += text;
    this.#behind += text.length;
    if (!this.#paused && !this.#draining && this.#behind > BEHIND_MAX) {
      this.#paused = true;
      setReading(this.#pty, false);
      this.#alive = setInterval(() => {
        if (!isAlive(this.#pty.pid)) this.#drain();
      }, ALIVE_MS);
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

  #resume(): void {
    clearInterval(this.#alive);
    if (this.#paused) setReading(this.#pty, true);
    this.#paused = false;
  }

  /** Little is left by then: what the system's own buffer holds. */
  #drain(): void {
    this.#draining = true;
    this.#resume();
  }

  #exit(code: number | null): void {
    if (this.#ended) return;
    this.#ended = true;
    clearInterval(this.#alive);
    this.#flush();
    this.#events.exit(code);
  }

  /** The page has drawn `length` characters. */
  drawn(length: number): void {
    this.#behind = Math.max(0, this.#behind - length);
    if (this.#paused && this.#behind < BEHIND_LOW && !this.#ended) this.#resume();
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
    this.#drain();
    this.#pty.kill();
    if (currentOs === "windows") return;
    // One that ignores the hang-up is not left behind.
    setTimeout(() => {
      if (!this.#ended) this.#pty.kill("SIGKILL");
    }, KILL_AFTER_MS).unref();
  }
}
