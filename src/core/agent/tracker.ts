/**
 * What one `acta mcp` process says of its session in `presence.db`.
 * The plugin's hooks move its state: a prompt or a tool is work, a permission
 * asked is a wait, a stop is rest, and the end is final.
 */
import { ABOUT } from "../../shared/providers.ts";
import type { SessionState } from "../../shared/sessions.ts";
import { numberAmong, parsePage } from "../../shared/sessions.ts";
import { type Owner, ownerId, shortId } from "../model.ts";
import { activityLine, type KbTouch, Presence, shortTool } from "../presence.ts";
import { epic, project, topic } from "../store/records.ts";
import type { Store } from "../store/store.ts";
import { ifThere } from "./agent.ts";
import { withPresence } from "./place.ts";
import { BUDGET, clipLine, Text } from "./render.ts";
import type { Session } from "./session.ts";

/** The same state again is not written before: a run of tool calls costs one write. */
export const THROTTLE_MS = 15_000;

export interface PresenceEvent {
  /** Null: `/clear`, after which the process goes on under a new session id. */
  state: SessionState | "ended" | null;
  tool: string | null;
}

const STATES: Record<string, PresenceEvent["state"]> = {
  prompt: "working",
  subagent: "working",
  subagentstart: "working",
  tool: "working",
  waiting: "waiting",
  stop: "idle",
  end: "ended",
};

/** From the `event` and `detail` of the `hook` tool; null for one that is not about presence. */
export function presenceEvent(event: string, detail?: string): PresenceEvent | null {
  const name = event.trim().toLowerCase();
  const state = Object.hasOwn(STATES, name) ? STATES[name] : undefined;
  if (state === undefined) return null;
  if (name === "end" && detail === "clear") return { state: null, tool: null };
  return { state, tool: name === "tool" && detail !== undefined ? shortTool(detail) : null };
}

/** Work for the presence, and a briefing for the subagent. */
export const isSubagent = (event: string) => /^\s*subagent(start)?\s*$/i.test(event);

const idOf = (owner: Owner | null) => owner && ownerId(owner);

/** A session of Acta's terminal stays on its page, whatever its focus becomes. */
function shownAt(session: Session) {
  const at =
    session.page ?? (session.projectId === null ? null : { projectId: session.projectId, focus: session.focus });
  return at && { projectId: at.projectId, focus: idOf(at.focus), worksOn: idOf(session.focus) };
}

export class Tracker {
  readonly #presence: Presence;
  #id: string;
  /** Null until this process wrote one: another one may have said that the session works. */
  #state: SessionState | "ended" | null = null;
  #writtenAt: number;
  #touched: KbTouch[] = [];

  private constructor(presence: Presence, id: string, now: number) {
    this.#presence = presence;
    this.#id = id;
    this.#writtenAt = now;
  }

  /** Null for a session that is not linked, or has no id. */
  static start(store: Store, session: Session, now = Date.now()): Tracker | null {
    const at = shownAt(session);
    const { sessionId: id, token: launch, instance, provider } = session;
    if (!at || !id) return null;
    const presence = store.openBeside((dir, key) => new Presence(dir, key));
    try {
      presence.register({ id, provider, ...at, launch, instance }, now);
      return new Tracker(presence, id, now);
    } catch (error) {
      presence.close();
      throw error;
    }
  }

  get #ended(): boolean {
    return this.#state === "ended";
  }

  /** A hook that comes after the end does not bring the row back. */
  on({ state, tool }: PresenceEvent, now = Date.now()): void {
    if (state === null || this.#ended) return;
    if (state === this.#state && now - this.#writtenAt < THROTTLE_MS) return;
    this.#presence.setState(this.#id, state, tool, now);
    this.#state = state;
    this.#writtenAt = now;
  }

  heartbeat(now = Date.now()): void {
    if (!this.#ended) this.#presence.heartbeat(this.#id, now);
  }

  /** What the agent wrote to Acta is what it is doing. */
  activity(text: string, now = Date.now()): void {
    if (this.#ended || !activityLine(text)) return;
    this.#presence.setActivity(this.#id, text, now);
    this.#writtenAt = now;
  }

  /** After each call: the focus and the knowledge entries read may have changed. */
  follow(session: Session): void {
    const at = shownAt(session);
    if (at) this.#presence.setFocus(this.#id, at);
  }

  kbRecent({ touched }: Session): void {
    if (this.#ended || touched === this.#touched) return;
    this.#presence.setKbRecent(this.#id, touched);
    this.#touched = touched;
  }

  /** `/clear`: the row goes on under the new id, live again. */
  adopt(id: string, now = Date.now()): void {
    if (!id || id === this.#id) return;
    this.#presence.rename(this.#id, id);
    this.#id = id;
    this.#presence.setState(id, "idle", null, now);
    this.#state = "idle";
    this.#writtenAt = now;
  }

  /** The process goes away, the session does not: a hook said something of it. */
  release(): void {
    this.#presence.close();
  }

  /** The process goes away. */
  end(now = Date.now()): void {
    this.on({ state: "ended", tool: null }, now);
    this.#presence.close();
  }
}

/** Those of one project, or all of them with null. `acta sessions`: `T-12 working · Embed the terminal · 4 min · last: WAL on · in Acta`. */
export function sessionsText(store: Store, projectId: number | null, now = Date.now()): string {
  const all = withPresence(store, (presence) => presence.live(now));
  const live = all.filter((s) => projectId === null || s.projectId === projectId);
  if (live.length === 0) {
    return `no agent session is running in ${projectId === null ? "a linked folder" : shortId("project", projectId)}`;
  }
  const out = new Text(BUDGET.hard);
  out.line(`${live.length} running`);
  const read = { topic, epic, project };
  for (const s of live) {
    const at = parsePage(s.focus) ?? { level: "project" as const, id: s.projectId };
    const record = ifThere(() => read[at.level](store, at.id));
    const n = numberAmong(s, live);
    const line = [
      `${shortId(at.level, at.id)} ${s.state}`,
      ...(record ? [clipLine(record.title, 60)] : []),
      ...(n !== null ? [`${ABOUT[s.provider].short} ${n}`] : s.provider === "claude" ? [] : [ABOUT[s.provider].name]),
      `${Math.floor(Math.max(0, now - s.startedAt) / 60_000)} min`,
      ...(s.activity ? [`last: ${s.activity}`] : s.tool ? [`last tool: ${s.tool}`] : []),
      s.launch === null ? "outside Acta" : "in Acta",
    ];
    if (!out.line(line.join(" · "))) break;
  }
  return out.finish();
}
