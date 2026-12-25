/**
 * Between `acta mcp browser` and the app (ADR 0010, decision 3): JSON lines on
 * a named pipe or a Unix socket, after a handshake where both sides prove that
 * they hold the same key without sending it. The key comes from the database's,
 * which both already have: nothing is stored, shown or passed in arguments.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import os from "node:os";
import path from "node:path";
import type { Duplex } from "node:stream";
import { isProvider, type Provider } from "../../shared/providers.ts";
import { currentOs, type Os } from "../paths.ts";
import { clip } from "./policy.ts";

/** In every proof too: two versions refuse each other at once, not at an operation that one does not know. */
export const PROTOCOL = "acta-agent-browser/4";
const PROTOCOL_FAMILY = "acta-agent-browser/";
/** For `Store.deriveSecret`. */
export const KEY_LABEL = "acta agent-browser ipc v1";

const HANDSHAKE_MAX = 4_096;
/** A request is small: its texts are capped, the longest being the body of `vault_http`, escaped. */
export const REQUEST_MAX = 512 * 1024;
/** A reply can carry an image. */
export const REPLY_MAX = 16 * 1024 * 1024;
/** Who connects and says nothing does not stay. */
const HANDSHAKE_MS = 5_000;

/** Lines that may wait for an answer. */
const READY_MAX = 16;

/** Linux takes 107 bytes, macOS 103. */
const SOCKET_PATH_MAX = 100;

/** Where the app listens for this data directory: a name that only a holder of the key knows. */
export function endpoint(dir: string, key: Buffer, system: Os = currentOs): string {
  const tag = createHmac("sha256", key).update(`endpoint ${dir}`).digest("hex").slice(0, 32);
  if (system === "windows") return `\\\\.\\pipe\\acta-browser-${tag}`;
  const beside = path.posix.join(dir, "browser.sock");
  return Buffer.byteLength(beside) <= SOCKET_PATH_MAX ? beside : path.posix.join(os.tmpdir(), `acta-${tag}.sock`);
}

/** A line that is too long or that is not JSON. It was read to its end, so the next one is in step. */
export class BadLine extends Error {}
export class Closed extends Error {}

type Message = Record<string, unknown>;

export class Conn {
  readonly #stream: Duplex;
  readonly #max: number;
  #limit = HANDSHAKE_MAX;
  /** The line being read; null once it is too long. */
  #parts: Buffer[] | null = [];
  #size = 0;
  readonly #ready: (Message | BadLine)[] = [];
  #ended = false;
  #wake = () => {};
  #onClosed = () => {};

  /** `max`: how long a line may be, once the other side has proved who it is. */
  constructor(stream: Duplex, max: number) {
    this.#stream = stream;
    this.#max = max;
    stream.on("data", (chunk: Buffer) => this.#read(chunk));
    const end = () => {
      if (this.#ended) return;
      this.#ended = true;
      this.#onClosed();
      this.#wake();
    };
    stream.on("end", end).on("close", end).on("error", end);
  }

  authenticated(): void {
    this.#limit = this.#max;
  }

  get closed(): boolean {
    return this.#ended;
  }

  close(): void {
    this.#stream.destroy();
  }

  onClosed(action: () => void): void {
    if (this.#ended) action();
    else this.#onClosed = action;
  }

  send(message: object): void {
    if (!this.#ended) this.#stream.write(`${JSON.stringify(message)}\n`);
  }

  /** Throws `BadLine`, or `Closed` at the end. One at a time. */
  async receive(): Promise<Message> {
    for (;;) {
      const next = this.#ready.shift();
      if (this.#ready.length < READY_MAX) this.#stream.resume();
      if (next instanceof BadLine) throw next;
      if (next) return next;
      if (this.#ended) throw new Closed("closed");
      await new Promise<void>((resolve) => {
        this.#wake = resolve;
      });
    }
  }

  #read(chunk: Buffer): void {
    let rest = chunk;
    for (;;) {
      const end = rest.indexOf(10);
      const part = end < 0 ? rest : rest.subarray(0, end);
      this.#size += part.length;
      if (this.#size > this.#limit) this.#parts = null;
      this.#parts?.push(part);
      if (end < 0) return;
      this.#ready.push(this.#line());
      this.#parts = [];
      this.#size = 0;
      rest = rest.subarray(end + 1);
      // Who sends faster than it is answered waits. Not sooner: a paused stream does not say that it ended.
      if (this.#ready.length >= READY_MAX) this.#stream.pause();
      this.#wake();
    }
  }

  #line(): Message | BadLine {
    if (!this.#parts) return new BadLine("line too long");
    try {
      const value: unknown = JSON.parse(Buffer.concat(this.#parts).toString("utf8"));
      if (typeof value === "object" && value !== null && !Array.isArray(value)) return value as Message;
    } catch {
      // Not JSON.
    }
    return new BadLine("not a JSON object");
  }
}

// ---- the handshake ----

type Role = "client" | "server";

/** The nonces are swapped between the two roles, so that no proof can be given back as the other's. */
export function proof(key: Buffer, role: Role, server: Buffer, client: Buffer): Buffer {
  const hmac = createHmac("sha256", key).update(PROTOCOL).update(role);
  for (const nonce of role === "client" ? [server, client] : [client, server]) hmac.update(nonce);
  return hmac.digest();
}

const bytes = (value: unknown): Buffer | null =>
  typeof value === "string" && /^[0-9a-f]{64}$/.test(value) ? Buffer.from(value, "hex") : null;
const proves = (given: unknown, wanted: Buffer) => {
  const mac = bytes(given);
  return mac !== null && timingSafeEqual(mac, wanted);
};

/** What a session says of itself once it has proved the key. */
export interface Hello {
  /** As the view names who drives it: the topic or the epic it is about. */
  session: string | null;
  /** The page it is bound to: `T-42`, `E-3`, `P-1`. */
  page: string | null;
  /** `ACTA_LAUNCH`: the terminal of Acta that started it. */
  launch: string | null;
  agent: Provider;
}

/** The app's side. Throws what to log, never a key. */
export async function greetClient(conn: Conn, key: Buffer): Promise<Hello> {
  const late = setTimeout(() => conn.close(), HANDSHAKE_MS);
  try {
    const mine = randomBytes(32);
    conn.send({ protocol: PROTOCOL, nonce: mine.toString("hex") });
    const hello = await conn.receive();
    const theirs = bytes(hello.nonce);
    if (!theirs || !proves(hello.mac, proof(key, "client", mine, theirs))) {
      conn.send({ error: "not authenticated" });
      throw new Error("not authenticated");
    }
    conn.authenticated();
    conn.send({ mac: proof(key, "server", mine, theirs).toString("hex") });
    const field = (name: string, max: number) => {
      const value = hello[name];
      return typeof value === "string" && value.trim() ? clip(value.trim(), max) : null;
    };
    const agent = isProvider(hello.agent) ? hello.agent : "claude";
    return { session: field("session", 24), page: field("page", 24), launch: field("launch", 64), agent };
  } finally {
    clearTimeout(late);
  }
}

/** The session's side. Throws the line for the agent when what answers is not this Acta. */
export async function greetServer(conn: Conn, key: Buffer, hello: Hello): Promise<void> {
  const late = setTimeout(() => conn.close(), HANDSHAKE_MS);
  try {
    const first = await conn.receive();
    if (first.protocol !== PROTOCOL) {
      const isActa = typeof first.protocol === "string" && first.protocol.startsWith(PROTOCOL_FAMILY);
      throw new Error(
        isActa
          ? "the running Acta is another version; ask the user to quit and reopen Acta"
          : "not Acta's browser (wrong protocol)",
      );
    }
    const theirs = bytes(first.nonce);
    if (!theirs) throw new Error("not Acta's browser (no nonce)");
    const mine = randomBytes(32);
    conn.send({ nonce: mine.toString("hex"), mac: proof(key, "client", theirs, mine).toString("hex"), ...hello });
    const answer = await conn.receive();
    if (typeof answer.error === "string") throw new Error(`the app refused this client: ${clip(answer.error, 60)}`);
    if (!proves(answer.mac, proof(key, "server", theirs, mine))) {
      throw new Error("what answers there did not prove Acta's key: not the Acta app");
    }
    conn.authenticated();
  } catch (error) {
    if (error instanceof Closed) throw new Error("the app closed the connection during the handshake");
    throw error;
  } finally {
    clearTimeout(late);
  }
}
