/**
 * `acta mcp`: one session of an agent, Claude Code unless `--for` says another. The database opens on the first call
 * or the first heartbeat, so a slow or locked key store never delays the start,
 * and never for presence alone in a folder that is not linked.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { type Agent, INSTRUCTIONS } from "../core/agent/agent.ts";
import { ARGS } from "../core/agent/args.ts";
import { Desk } from "../core/agent/fill/desk.ts";
import { withPresence } from "../core/agent/place.ts";
import {
  adoptSessionId,
  type Launch,
  launchFromEnv,
  placed,
  resolveSession,
  sessionDir,
  worthOpening,
} from "../core/agent/session.ts";
import { isSubagent, presenceEvent, Tracker } from "../core/agent/tracker.ts";
import { HEARTBEAT_MS } from "../core/presence.ts";
import type { Provider } from "../shared/providers.ts";
import type { Cli } from "./cli.ts";
import { type McpServer, serve, type ToolInfo, type ToolResult } from "./mcp.ts";
import { OFFERED, refused, TOOLS, type Tool } from "./tools.ts";

const RETRY_MS = 1_000;
/** An agent leaves a placeholder that it has no value for as it is. */
const sessionId = (args: Record<string, unknown>) =>
  typeof args.session === "string" && !args.session.startsWith("${") ? args.session : null;

export class AgentServer implements McpServer {
  readonly name = "acta";
  readonly version: string;
  readonly instructions = INSTRUCTIONS;
  readonly tools;
  readonly #cli: Cli;
  /** Not Claude Code: the session's id comes with the first call. */
  readonly #late: boolean;
  #launch: Launch;
  #agent: Agent | null = null;
  #tracker: Tracker | null = null;
  /** Whether presence may open the database at all; decided once. */
  #tracked: boolean | null = null;
  /** The calls run one after the other: they share the session. */
  #last: Promise<unknown> = Promise.resolve();
  #beat: "waiting" | "going" | "resting" = "waiting";
  /** The dry runs of `fill`: they outlive the session's rebinding. */
  readonly #desk = new Desk();
  readonly #stop = new AbortController();

  constructor(cli: Cli, launch = launchFromEnv()) {
    this.#cli = cli;
    this.#launch = launch;
    this.#late = launch.provider !== "claude";
    this.tools = launch.provider === "codex" ? OFFERED.map(withoutAsking) : OFFERED;
    this.version = cli.version;
  }

  call(name: string, args: Record<string, unknown>, meta: Record<string, unknown> = {}): Promise<ToolResult> | null {
    const tool = TOOLS.find((t) => t.name === name);
    if (!tool) return null;
    if (this.#late) {
      const id = (tool.internal ? sessionId(args) : null) ?? sessionOf(this.#launch.provider, meta);
      if (id) void this.#queued(async () => this.#identify(id));
    }
    if (tool.aside) return this.#queued(() => this.#open()).then((agent) => tool.run(agent, args, this.#desk), refused);
    return this.#queued(() => this.#run(tool, args)).catch(refused);
  }

  /** Not before: on Linux, a locked key store stops this whole process until the user answers. */
  started(): void {
    if (this.#beat === "waiting") void this.#keepBeating();
  }

  /** The session ended with its connection: Claude Code runs no hook of ours then. */
  async ended(): Promise<void> {
    this.#stop.abort();
    await this.#queued(async () => this.#tracker?.end()).catch(() => {});
  }

  #queued<T>(action: () => Promise<T>): Promise<T> {
    const done = this.#last.then(action);
    this.#last = done.catch(() => {});
    return done;
  }

  async #open(): Promise<Agent> {
    if (!this.#agent) {
      const store = this.#cli.store();
      this.#agent = { store, session: await resolveSession(store, placed(store, this.#launch), this.#launch.provider) };
    }
    return this.#agent;
  }

  /** Before the store is opened for the session: its saved focus is looked up by its id. */
  #identify(id: string): void {
    if (this.#launch.sessionId) {
      // Another conversation in the same process. A subagent's own is not one: no hook told its folder.
      if (id === this.#launch.sessionId || this.#launch.provider !== "gemini" || !this.#agent) return;
      if (sessionDir(this.#agent.store, id) === null) return;
      this.#launch = { ...this.#launch, sessionId: id };
      adoptSessionId(this.#agent.store, this.#agent.session, id);
      this.#tracker?.adopt(id);
      return;
    }
    this.#launch = { ...this.#launch, sessionId: id };
    // A call without an id came first.
    if (this.#agent) adoptSessionId(this.#agent.store, this.#agent.session, id);
  }

  /** The hook that started the session registered it: this is how its server finds it before any call. */
  #findSession(): void {
    const { sessionId: id, token } = this.#launch;
    if (id || !token || this.#launch.provider !== "gemini") return;
    const found = withPresence(this.#cli.store(), (presence) => presence.ofLaunch(token));
    if (found) this.#identify(found);
  }

  /** Its folder may be linked now: the tools, the focus and presence start anew (ADR 0020, 3). */
  async #rebind({ store, session: { sessionId } }: Agent): Promise<Agent> {
    const session = await resolveSession(store, placed(store, { ...this.#launch, sessionId }), this.#launch.provider);
    this.#agent = { store, session };
    if (session.projectId !== null) {
      this.#tracker = null;
      this.#tracked = null;
      if (this.#beat === "resting") void this.#keepBeating();
    }
    return this.#agent;
  }

  /** Registered on first use. Null when it cannot be, now or ever (`#untracked`). */
  async #presence(): Promise<Tracker | null> {
    if (this.#tracker) return this.#tracker;
    try {
      if (this.#late) this.#findSession();
      if (this.#late && !this.#launch.sessionId) return null;
      // The folder of a Gemini session is not known before the store is open: a call opens it.
      if (this.#launch.provider === "gemini" && this.#agent) this.#tracked = true;
      this.#tracked ??= await worthOpening(this.#launch, this.#cli.dataDir());
      if (this.#tracked) {
        const { store, session } = await this.#open();
        this.#tracker = Tracker.start(store, session);
      }
    } catch {
      // Presence is a help: the tools say what is wrong, if anything is.
    }
    return this.#tracker;
  }

  /** Not a failure, which is tried again: this session has nothing to show. */
  get #untracked(): boolean {
    const session = this.#agent?.session;
    if (this.#tracked === false) return this.#launch.provider !== "gemini";
    return !!session && (session.projectId === null || (!session.sessionId && !this.#late));
  }

  async #run(tool: Tool, args: Record<string, unknown>): Promise<ToolResult> {
    if (tool.internal) {
      const answered = await this.#presenceHook(args);
      if (answered) return answered;
    }
    let agent = await this.#open();
    const result = await tool.run(agent, args, this.#desk);
    if (result.isError) return result;
    if (tool.binds && agent.session.projectId === null) agent = await this.#rebind(agent);
    const tracker = await this.#presence();
    try {
      if (tracker) {
        // `/clear`: the process goes on under the new session id.
        const id = tool.internal ? sessionId(args) : null;
        if (id) tracker.adopt(id);
        tool.after(tracker, agent, args);
        tracker.kbRecent(agent.session);
      }
    } catch {
      // The call did its work.
    }
    return result;
  }

  /**
   * An event that only moves the session's state is answered with an empty text,
   * so that nothing reaches the model. A subagent is work, and has its briefing.
   */
  async #presenceHook(args: Record<string, unknown>): Promise<ToolResult | null> {
    const { event, detail } = ARGS.hook.read(args, "");
    const seen = presenceEvent(event, detail);
    if (!seen) return null;
    const tracker = await this.#presence();
    try {
      const id = sessionId(args);
      // A new conversation in the same process: the focus and what is read are of this one from now on.
      if (id && this.#agent) adoptSessionId(this.#agent.store, this.#agent.session, id);
      if (id) tracker?.adopt(id);
      tracker?.on(seen);
    } catch {
      // The next one will do.
    }
    return isSubagent(event) ? null : { content: [{ type: "text", text: "" }] };
  }

  /** Until the end, or until it is sure that this session is not shown: it rests then, unless `fill` links its folder. */
  async #keepBeating(): Promise<void> {
    this.#beat = "going";
    let retry = RETRY_MS;
    while (!this.#stop.signal.aborted) {
      const tracker = await this.#queued(() => this.#presence());
      try {
        tracker?.heartbeat();
      } catch {
        // Busy: at the next beat.
      }
      if (!tracker && this.#untracked) break;
      // Only `presence.db` failed: soon again, not to stay unseen for a whole beat. When the
      // database itself did not open, a locked key store is not asked again and again.
      const soon = !tracker && this.#agent !== null;
      await sleep(soon ? retry : HEARTBEAT_MS, null, { signal: this.#stop.signal }).catch(() => {});
      if (soon) retry = Math.min(retry * 2, HEARTBEAT_MS);
    }
    this.#beat = "resting";
  }
}

/** The id of its session that an agent sends with each call. */
export function sessionOf(provider: Provider, meta: Record<string, unknown>): string | null {
  const id = provider === "gemini" ? meta["antigravity.google/conversation_id"] : (meta.sessionId ?? meta.threadId);
  return typeof id === "string" && id ? id : null;
}

/** Codex asks for every tool that may destroy or reach outside. Acta's do neither: what they write can be undone in it. */
export const withoutAsking = (tool: ToolInfo): ToolInfo => ({
  ...tool,
  annotations: { readOnlyHint: false, ...tool.annotations, destructiveHint: false, openWorldHint: false },
});

export const serveAgent = (cli: Cli, provider: Provider) =>
  serve(new AgentServer(cli, launchFromEnv(process.env, process.cwd(), provider)));
