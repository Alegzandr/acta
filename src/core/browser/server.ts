/**
 * The app's side of the connection: answers a session's requests one at a time.
 * Browsers belong to pages (docs/design/layout.md 4.5.1): a session drives those
 * of its own page only, by default one of its own, opened on its first call, or
 * another one of the page by its number. The first line of each reply lists them.
 * One session drives a browser at a time (ADR 0010, decision 3).
 */

import type { Duplex } from "node:stream";
import { ABOUT, type Provider } from "../../shared/providers.ts";
import type { Driver } from "../../shared/web.ts";
import { ActaError } from "../error.ts";
import { isVaultOp, readVaultRequest, type VaultRequest } from "../vault/args.ts";
import type { Broker, Caller } from "../vault/broker.ts";
import type { VaultDesk } from "../vault/ops.ts";
import { failed, type Reply, type Request, readRequest } from "./args.ts";
import { type Host, run } from "./ops.ts";
import { BadLine, Closed, Conn, greetClient, type Hello, REQUEST_MAX } from "./wire.ts";

export const IN_USE = "the browser is in use by another Claude Code session";
export const NO_PAGE = "no Acta page for this session: start Claude Code from a project, epic or topic in Acta";
/** Claude Code reads the texts it was tuned on; the others are not told to start Claude Code. */
const said = (text: string, agent: Provider) =>
  agent === "claude" ? text : text.replace("another Claude Code", "another").replace("Claude Code", ABOUT[agent].name);
/** After this long without a call, another session may take the browser: one that went away holds nothing for good. */
const IDLE_MS = 300_000;
const NOT_AN_OPERATION = "bad request: not one of Acta's operations";

/** `opener`: the session that opened it, null when the user did. */
export interface BrowserOf {
  n: number;
  opener: string | null;
  /** The name of its profile, whose sign-ins it has. Absent while there is only one. */
  profile?: string;
}

/** The app's browsers by page (`T-42`, `E-3`, `P-1`) and number, and what it shows of them. */
export interface Pages {
  /** In the order of their numbers. */
  browsers(page: string): BrowserOf[];
  host(page: string, n: number): Host | null;
  /** Opens one for the session `opener`. Throws the line for the agent when the page has its limit. */
  open(page: string, opener: string, launch: string | null): number;
  /** Null when no terminal of the app has this token. */
  pageOfLaunch(launch: string): string | null;
  /** Who drives it now. */
  driven(page: string, n: number, driver: Driver | null): void;
  busy(page: string, n: number, busy: boolean): void;
}

/** `browsers: 2 (yours), 1`, and with several profiles `browsers: 2 (yours, profile "Admin"), 1 (profile "Sales")` */
export function browsersLine(list: readonly BrowserOf[], me: string): string {
  const said = ({ n, profile }: BrowserOf, yours: string[]) => {
    const about = [...yours, ...(profile === undefined ? [] : [`profile "${profile}"`])];
    return about.length > 0 ? `${n} (${about.join(", ")})` : String(n);
  };
  const mine = list.filter(({ opener }) => opener === me).map((one) => said(one, ["yours"]));
  const others = list.filter(({ opener }) => opener !== me).map((one) => said(one, []));
  return `browsers: ${[...mine, ...others].join(", ") || "none"}`;
}

/** The agent's own id of its session, as each request says it. */
const sessionIn = (value: unknown) => (typeof value === "string" && /^[\w.:-]{1,100}$/.test(value) ? value : null);
const isVaultRequest = (request: Request | VaultRequest): request is VaultRequest => isVaultOp(request.op);

interface Lease {
  holder: number;
  page: string;
  n: number;
  usedAt: number;
  /** A call runs, which a handoff does for up to 10 minutes: never idle. */
  busy: boolean;
}

export class Server {
  readonly #pages: Pages;
  readonly #key: Buffer;
  readonly #idle: number;
  readonly #desk: VaultDesk | null;
  readonly #leases = new Map<string, Lease>();
  readonly #conns = new Set<Conn>();
  #next = 1;

  constructor(pages: Pages, key: Buffer, { idle = IDLE_MS, desk = null as VaultDesk | null } = {}) {
    this.#pages = pages;
    this.#key = key;
    this.#idle = idle;
    this.#desk = desk;
  }

  get #broker(): Broker | null {
    return this.#desk?.broker ?? null;
  }

  close(): void {
    for (const conn of this.#conns) conn.close();
  }

  /** Until the connection closes. Throws only what to log of a failed handshake. */
  async serve(stream: Duplex): Promise<void> {
    const conn = new Conn(stream, REQUEST_MAX);
    this.#conns.add(conn);
    const id = this.#next++;
    const open = new AbortController();
    // At once, whatever a call is still waiting for.
    conn.onClosed(() => {
      open.abort(new Error("the session ended"));
      for (const { holder, page, n, busy } of this.#leases.values()) {
        if (holder === id && busy) this.#pages.host(page, n)?.abandon();
      }
      this.#release(id);
      this.#broker?.detach(id);
    });
    try {
      const hello = await greetClient(conn, this.#key);
      for (;;) conn.send(await this.#answer(id, hello, conn, open.signal));
    } catch (error) {
      if (!(error instanceof Closed)) throw error;
    } finally {
      this.#conns.delete(conn);
      conn.close();
      open.abort(new Error("the session ended"));
      this.#release(id);
      this.#broker?.detach(id);
    }
  }

  async #answer(id: number, hello: Hello, conn: Conn, signal: AbortSignal): Promise<Reply> {
    let request: Request | VaultRequest;
    let session: string | null;
    try {
      const message = await conn.receive();
      session = sessionIn(message.by);
      request = isVaultOp(message.op) ? readVaultRequest(message) : readRequest(message);
    } catch (error) {
      if (error instanceof BadLine) return failed(NOT_AN_OPERATION);
      if (error instanceof ActaError) return failed(error.message);
      throw error;
    }
    // Its terminal, or without one this very connection.
    const me = hello.launch === null ? `connection:${id}` : `launch:${hello.launch}`;
    const page = this.#pageOf(hello);
    const caller: Caller = { agent: hello.agent, session, page, launch: hello.launch, signal };
    if (session) this.#broker?.attach(id, session);
    if (isVaultRequest(request)) {
      if (!this.#desk) return failed("Acta's vault is not available");
      // Loaded when first asked for, with what sends a request and runs a command.
      const { answerVault } = await import("../vault/ops.ts");
      return answerVault(this.#desk, caller, request);
    }
    if (page === null) return failed(said(NO_PAGE, hello.agent));
    let n: number;
    try {
      n = this.#target(page, me, hello.launch, request.args.browser);
    } catch (error) {
      return failed((error as Error).message);
    }
    const host = this.#pages.host(page, n);
    if (!host) return failed(`browser ${n} was closed; call again`);
    const lease = this.#acquire(id, page, n, hello);
    if (!lease) return failed(said(IN_USE, hello.agent));
    this.#pages.busy(page, n, true);
    try {
      const reply = await run(host, request, this.#broker ? { broker: this.#broker, caller, browser: n } : undefined);
      return { ...reply, text: `${browsersLine(this.#pages.browsers(page), me)}\n${reply.text}` };
    } finally {
      lease.usedAt = performance.now();
      lease.busy = false;
      this.#pages.busy(page, n, false);
      if (conn.closed) this.#release(id);
    }
  }

  /**
   * With a token, the page of the terminal that started the session, whatever
   * the session says: it cannot reach another page by naming it. This scopes
   * sessions. It is no boundary against another program of the same user.
   */
  #pageOf({ launch, page }: Hello): string | null {
    return launch === null ? page : this.#pages.pageOfLaunch(launch);
  }

  #target(page: string, me: string, launch: string | null, named: number | undefined): number {
    const list = this.#pages.browsers(page);
    if (named !== undefined) {
      if (list.some(({ n }) => n === named)) return named;
      throw new Error(`no browser ${named} on this page; ${browsersLine(list, me)}`);
    }
    return list.find(({ opener }) => opener === me)?.n ?? this.#pages.open(page, me, launch);
  }

  /** Null while another session drives it. */
  #acquire(holder: number, page: string, n: number, { session, agent }: Hello): Lease | null {
    const key = `${page}/${n}`;
    const held = this.#leases.get(key);
    const mine = held?.holder === holder;
    if (held && !mine && (held.busy || performance.now() - held.usedAt < this.#idle)) return null;
    const lease = { holder, page, n, usedAt: performance.now(), busy: true };
    this.#leases.set(key, lease);
    if (!mine) this.#pages.driven(page, n, { session, agent });
    return lease;
  }

  /** A call that still runs keeps its lease until it ends. */
  #release(holder: number): void {
    for (const [key, lease] of this.#leases) {
      if (lease.holder !== holder || lease.busy) continue;
      this.#leases.delete(key);
      this.#pages.driven(lease.page, lease.n, null);
    }
  }
}
