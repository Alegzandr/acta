/**
 * Which agent sessions are live, where and doing what (ADR 0005,
 * amendment). `presence.db` lies beside the main database, under the same key:
 * local, never exported, created again when it cannot be read. Heartbeats
 * there never make the app reload its pages.
 *
 * Each row is written by the `acta mcp` process of its session. It holds ids,
 * times, a coarse state, the last tool's name and one line of what the agent
 * wrote to Acta: never a prompt, a tool's input or output, or a file.
 */
import path from "node:path";
import type { Database } from "better-sqlite3";
import type { Provider } from "../shared/providers.ts";
import type { LiveSession, SessionState } from "../shared/sessions.ts";
import { connect, removeDatabase, withInitLock } from "./db.ts";
import { ActaError } from "./error.ts";
import type { Key } from "./keys.ts";

export const PRESENCE_FILE = "presence.db";
export const HEARTBEAT_MS = 30_000;
/** Three missed beats: crashed, killed, or a machine asleep. */
export const STALE_MS = 3 * HEARTBEAT_MS;
const PRUNE_MS = 24 * 3_600_000;
export const ACTIVITY_CHARS = 100;
/** Knowledge entries a session remembers in its row. */
export const KB_RECENT = 3;

const SCHEMA = `CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  project_id INTEGER NOT NULL,
  focus TEXT,
  launch TEXT,
  started_at INTEGER NOT NULL,
  activity_at INTEGER NOT NULL,
  alive_at INTEGER NOT NULL,
  state TEXT NOT NULL,
  tool TEXT,
  activity TEXT,
  ended_at INTEGER
) STRICT`;
/** Later columns. `works_on` is null when it is the focus, `-` for none, and `provider` for Claude Code. */
const ADDED = { kb_recent: "TEXT", instance: "INTEGER", works_on: "TEXT", provider: "TEXT" };

const SELECT = `SELECT id, project_id AS projectId, focus, launch, instance, started_at AS startedAt,
  activity_at AS activityAt, alive_at AS aliveAt,
  iif(state IN ('working', 'waiting'), state, 'idle') AS state, tool, activity,
  CASE works_on WHEN '-' THEN NULL ELSE coalesce(works_on, focus) END AS worksOn,
  coalesce(provider, 'claude') AS provider FROM sessions`;

export interface NewSession {
  /** The agent's own session id: opaque. */
  id: string;
  provider?: Provider;
  projectId: number;
  /** `T-12` or `E-3`; null is the project. */
  focus: string | null;
  worksOn: string | null;
  launch: string | null;
  instance: number | null;
}

/** A knowledge entry a session read or wrote (ADR 0015, 6). */
export interface KbTouch {
  id: number;
  rev: number;
  at: number;
}

export class Presence {
  readonly #db: Database;

  /** `patienceMs`: how long to wait for a process that is starting or migrating. */
  constructor(dir: string, key: Key, patienceMs = 5_000) {
    this.#db = open(dir, key, patienceMs);
  }

  close(): void {
    this.#db.close();
  }

  /** Changes when another connection commits. */
  dataVersion(): number {
    return this.#db.pragma("data_version", { simple: true }) as number;
  }

  #run(sql: string, params: Record<string, unknown>): void {
    this.#db.prepare(sql).run(params);
  }

  /** Starts a session, or starts it again: it keeps what is not given. The hooks of the others may have told its state first. */
  register(session: NewSession, now: number): void {
    this.#run(
      `INSERT INTO sessions (id, project_id, focus, launch, started_at, activity_at, alive_at, state, instance, works_on, provider)
       VALUES (@id, @projectId, @focus, @launch, @now, @now, @now, 'idle', @instance, @worksOn, @provider)
       ON CONFLICT (id) DO UPDATE SET project_id = excluded.project_id, focus = excluded.focus,
         works_on = excluded.works_on, provider = excluded.provider, launch = coalesce(excluded.launch, launch),
         instance = iif(excluded.launch IS NULL, instance, excluded.instance),
         alive_at = excluded.alive_at, ended_at = NULL,
         state = iif(@provider = 'claude' OR state = 'ended', 'idle', state)`,
      { ...session, provider: session.provider ?? "claude", worksOn: worksOn(session), now },
    );
  }

  heartbeat(id: string, now: number): void {
    this.#run("UPDATE sessions SET alive_at = @now WHERE id = @id AND ended_at IS NULL", { id, now });
  }

  setState(id: string, state: SessionState | "ended", tool: string | null, now: number): void {
    this.#run(
      `UPDATE sessions SET state = @state, tool = coalesce(@tool, tool), activity_at = @now, alive_at = @now,
         ended_at = iif(@state = 'ended', @now, NULL) WHERE id = @id`,
      { id, state, tool, now },
    );
  }

  /** A terminal of Acta ended, and all that ran in it: Codex's reviewer has a session of its own there. */
  endLaunch(token: string, now: number): void {
    this.#run("UPDATE sessions SET state = 'ended', ended_at = @now WHERE launch = @token AND ended_at IS NULL", {
      token,
      now,
    });
  }

  setActivity(id: string, text: string, now: number): void {
    const line = activityLine(text);
    if (!line) return;
    this.#run("UPDATE sessions SET activity = @line, activity_at = @now, alive_at = @now WHERE id = @id", {
      id,
      line,
      now,
    });
  }

  setFocus(id: string, at: Pick<NewSession, "projectId" | "focus" | "worksOn">): void {
    const { projectId, focus } = at;
    this.#run("UPDATE sessions SET project_id = @projectId, focus = @focus, works_on = @worksOn WHERE id = @id", {
      id,
      projectId,
      focus,
      worksOn: worksOn(at),
    });
  }

  /** `/clear` gives the same process a new session id. */
  rename(from: string, to: string): void {
    if (from === to) return;
    this.#db.transaction(() => {
      this.#run("DELETE FROM sessions WHERE id = @to", { to });
      this.#run("UPDATE sessions SET id = @to WHERE id = @from", { from, to });
    })();
  }

  setKbRecent(id: string, touched: KbTouch[]): void {
    const recent = touched.slice(0, KB_RECENT).map((t) => `${t.id}:${t.rev}:${t.at}`);
    this.#run("UPDATE sessions SET kb_recent = @recent WHERE id = @id", { id, recent: recent.join(",") });
  }

  /** The other live sessions that touched `entry` since then, newest first. */
  kbTouchedElsewhere(
    me: string | null,
    entry: number,
    since: number,
    now: number,
  ): { id: string; worksOn: string | null; at: number }[] {
    const rows = this.#db.prepare("SELECT id, kb_recent AS recent FROM sessions WHERE kb_recent IS NOT NULL").all();
    const recent = new Map((rows as { id: string; recent: string }[]).map((row) => [row.id, row.recent]));
    return this.live(now)
      .filter(({ id }) => id !== me)
      .flatMap(({ id, worksOn }) => {
        const times = parseKbRecent(recent.get(id) ?? "")
          .filter((touch) => touch.id === entry && touch.at >= since)
          .map((touch) => touch.at);
        return times.length > 0 ? [{ id, worksOn, at: Math.max(...times) }] : [];
      })
      .sort((a, b) => b.at - a.at);
  }

  /** The project a session works in, ended or not. */
  projectOf(id: string): number | null {
    const sql = "SELECT project_id FROM sessions WHERE id = ?";
    return (this.#db.prepare(sql).pluck().get(id) as number | undefined) ?? null;
  }

  /** The session that a terminal of Acta started, when its hooks registered it. */
  ofLaunch(token: string): string | null {
    const sql = "SELECT id FROM sessions WHERE launch = ? AND state <> 'ended' ORDER BY activity_at DESC LIMIT 1";
    return (this.#db.prepare(sql).pluck().get(token) as string | undefined) ?? null;
  }

  /** Newest activity first. */
  live(now: number): LiveSession[] {
    const sql = `${SELECT} WHERE sessions.state <> 'ended' AND alive_at > ? ORDER BY activity_at DESC, id`;
    return this.#db.prepare(sql).all(now - STALE_MS) as LiveSession[];
  }

  /** Forgets what ended, or went silent, a day ago. */
  prune(now: number): void {
    this.#run("DELETE FROM sessions WHERE coalesce(ended_at, alive_at) < @before", { before: now - PRUNE_MS });
  }
}

const worksOn = ({ focus, worksOn }: Pick<NewSession, "focus" | "worksOn">) =>
  worksOn === focus ? null : (worksOn ?? "-");

/**
 * One process at a time: a file that another one is still creating reads as
 * one of another key, which would then be removed.
 */
function open(dir: string, key: Key, patienceMs: number): Database {
  const file = path.join(dir, PRESENCE_FILE);
  return withInitLock(
    dir,
    () => {
      let db: Database;
      try {
        db = connect(file, key, { create: true });
      } catch (error) {
        if (!(error instanceof ActaError && error.code === "key_wrong")) throw error;
        removeDatabase(file);
        db = connect(file, key, { create: true });
      }
      try {
        prepare(db);
        return db;
      } catch (error) {
        db.close();
        throw error;
      }
    },
    patienceMs,
  );
}

function prepare(db: Database): void {
  const missing = () => {
    const have = db.prepare("SELECT name FROM pragma_table_info('sessions')").pluck().all();
    return Object.entries(ADDED).filter(([name]) => !have.includes(name));
  };
  if (missing().length === 0) return;
  db.transaction(() => {
    db.exec(SCHEMA);
    for (const [name, type] of missing()) db.exec(`ALTER TABLE sessions ADD COLUMN ${name} ${type}`);
  }).immediate();
}

/** `4:3:1700000000000,9:1:...`: entry, revision, time. */
export function parseKbRecent(text: string): KbTouch[] {
  return text.split(",").flatMap((item) => {
    const m = /^(\d+):(\d+):(\d+)$/.exec(item.trim());
    return m ? [{ id: Number(m[1]), rev: Number(m[2]), at: Number(m[3]) }] : [];
  });
}

/** The first line that says something, on one line of `ACTIVITY_CHARS`. */
export function activityLine(text: string): string {
  const line = text.trim().split(/[\r\n]/, 1)[0] ?? "";
  const chars = [...line.replace(/\s+/g, " ").trim()];
  return chars.length <= ACTIVITY_CHARS ? chars.join("") : `${chars.slice(0, ACTIVITY_CHARS - 1).join("")}…`;
}

/** `mcp__plugin_acta_acta__log` as people read it: `acta log`. */
export function shortTool(name: string): string | null {
  const text = name.trim();
  if (text.startsWith("${")) return null;
  const mcp = /^mcp__(.*?)(?:__(.*))?$/.exec(text);
  const server = mcp?.[1]?.replace(/^plugin_(?:[^_]*_)?/, "");
  const short = (mcp ? `${server} ${mcp[2] ?? ""}` : text).trim().replace(/\p{Cc}/gu, "");
  return [...short].slice(0, 40).join("") || null;
}
