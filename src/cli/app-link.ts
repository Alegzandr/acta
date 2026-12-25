/**
 * An MCP server's way to the running app, which alone has the browsers and the
 * vault: a connection that both sides prove, and the app is started when it is
 * closed.
 */
import { spawn } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { isOfSession, type Launch, placed, resolveSession } from "../core/agent/session.ts";
import type { Reply } from "../core/browser/args.ts";
import { Closed, Conn, endpoint, greetServer, type Hello, KEY_LABEL, REPLY_MAX } from "../core/browser/wire.ts";
import { invalid } from "../core/error.ts";
import { ownerId } from "../core/model.ts";
import { APP_KEY, NO_FOCUS } from "../core/paths.ts";
import { addedNames } from "../shared/env.ts";
import type { Cli } from "./cli.ts";
import type { ToolResult } from "./mcp.ts";
import { sessionOf } from "./server.ts";
import { refused } from "./tools.ts";

const START_MS = 10_000;
const AGAIN_MS = 200;

/** Where the app answers, who asks, and what starts it. */
interface Link {
  address: string;
  key: Buffer;
  hello: Hello;
  app: string | null;
}

/** A call that was cancelled while it waited must not run once Acta answers. */
function checkWanted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw invalid("cancelled");
}

export class AppLink {
  readonly #cli: Cli;
  readonly #launch: Launch;
  /** What the texts say does not answer. */
  readonly #what: string;
  readonly #startMs: number;
  #conn: Conn | null = null;
  /** One after the other: they share the connection, and act on the same page. */
  #last: Promise<unknown> = Promise.resolve();

  constructor(cli: Cli, launch: Launch, what: string, startMs = START_MS) {
    this.#cli = cli;
    this.#launch = launch;
    this.#what = what;
    this.#startMs = startMs;
  }

  /** `read`: the request, checked. A wrong one never leaves the process. */
  call(meta: Record<string, unknown>, read: () => object, signal?: AbortSignal): Promise<ToolResult> {
    // One process can serve several conversations: each call says which it is of.
    const by = sessionOf(this.#launch.provider, meta) ?? this.#launch.sessionId;
    this.#launch.sessionId ??= by;
    const answered = this.#last.then(async () => {
      checkWanted(signal);
      // The app stops what it does for a connection that closes, and takes its question off the screen.
      const stop = () => this.close();
      signal?.addEventListener("abort", stop);
      try {
        return result(await this.#ask({ ...read(), ...(by && { by }) }, signal));
      } finally {
        signal?.removeEventListener("abort", stop);
      }
    });
    this.#last = answered.catch(() => {});
    return answered.catch(refused);
  }

  close(): void {
    this.#conn?.close();
  }

  async #ask(request: object, signal?: AbortSignal): Promise<Reply> {
    if (!this.#conn || this.#conn.closed) this.#conn = await this.#connect(signal);
    checkWanted(signal);
    try {
      this.#conn.send(request);
      return (await this.#conn.receive()) as unknown as Reply;
    } catch (error) {
      this.#conn.close();
      this.#conn = null;
      if (error instanceof Closed) throw invalid("Acta closed; call again to reopen it, or ask the user");
      throw error;
    }
  }

  async #connect(signal?: AbortSignal): Promise<Conn> {
    // Looked up each time: the session may be about another record since.
    const link = await this.#link();
    const conn = await this.#reach(link);
    if (conn) return conn;
    checkWanted(signal);
    start(link.app);
    const end = performance.now() + this.#startMs;
    while (performance.now() < end) {
      await sleep(AGAIN_MS);
      checkWanted(signal);
      const started = await this.#reach(link);
      if (started) return started;
    }
    throw invalid(`${this.#what} did not answer within 10 s; ask the user to open Acta`);
  }

  async #link(): Promise<Link> {
    const store = this.#cli.store();
    const agent = this.#launch.provider;
    const { focus, projectId, token } = await resolveSession(store, placed(store, this.#launch), agent);
    const session = focus && ownerId(focus);
    const hello = { session, page: session ?? (projectId === null ? null : `P-${projectId}`), launch: token, agent };
    const app = store.localValue(APP_KEY);
    return store.openBeside((dir, key) => {
      const secret = key.derive(KEY_LABEL);
      return { address: endpoint(dir, secret), key: secret, hello, app };
    });
  }

  /** Null when nobody answers there. */
  async #reach({ address, key, hello }: Link): Promise<Conn | null> {
    const socket = net.connect(address);
    try {
      await new Promise<void>((resolve, reject) => {
        socket.once("connect", resolve);
        socket.once("error", reject);
      });
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (code === "ENOENT" || code === "ECONNREFUSED") return null;
      throw invalid(`${this.#what} cannot be reached (${code}); ask the user to restart Acta`);
    }
    const conn = new Conn(socket, REPLY_MAX);
    try {
      await greetServer(conn, key, hello);
    } catch (error) {
      conn.close();
      // One of its own lines.
      throw invalid((error as Error).message);
    }
    return conn;
  }
}

/** What is left for an Acta started from a session: neither the session's, nor what Acta gave the terminal for the network. */
export function envOfApp(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const added = addedNames(env);
  return Object.fromEntries(Object.entries(env).filter(([name]) => !isOfSession(name) && !added.includes(name)));
}

/** Behind the user's windows, and outliving this session. One that runs already is not started twice: it sees to it. */
function start(app: string | null): void {
  if (!app) throw invalid("Acta is not running and its app was not found; ask the user to open Acta");
  const env = envOfApp(process.env);
  // Not the session's folder, which a running Acta would keep from being deleted.
  const child = spawn(app, [NO_FOCUS], { cwd: path.dirname(app), env, detached: true, stdio: "ignore" });
  // Not there anymore: nobody answers, and the user is asked.
  child.on("error", () => {});
  child.unref();
}

function result({ ok, text, image }: Reply): ToolResult {
  return {
    content: [
      { type: "text", text: String(text) },
      ...(image ? [{ type: "image" as const, data: image, mimeType: "image/jpeg" }] : []),
    ],
    ...(!ok && { isError: true }),
  };
}
