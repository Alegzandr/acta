/**
 * The agents' sessions as the app shows them (docs/design/layout.md 4.5.1).
 * A session belongs to the page it was started from, a project, an epic or a
 * topic, and shows there only; a page can have several, numbered. Claude Code
 * (no project) belongs to no page.
 */
import type { Usage } from "../core/claude/usage.ts";
import { type Owner, ownerId } from "../core/model.ts";
import type { Translate } from "./i18n/index.ts";
import { isProvider, type Provider } from "./providers.ts";
import type { Route } from "./route.ts";

/** The short id of the page that owns it (`T-12`), or null for an agent without a project. */
export type PageId = string | null;

export const PER_PAGE_MAX = 4;
/** Sessions Acta starts again after a restart. */
export const KEPT_MAX = 16;

/** In the home folder: where the projects that were given no folder get one of their own. */
export const BASE_FOLDERS = "acta-projects";

export type InstanceState =
  /** It ran when Acta last quit: it starts when it is shown. */
  | { phase: "kept" }
  | { phase: "starting" }
  /** Resolved: its process starts once the view knows its size. */
  | { phase: "ready" }
  | { phase: "running" }
  | { phase: "ended"; code: number | null }
  /** No working folder anywhere up the chain, and none could be made. */
  | { phase: "ask" }
  /** The active folder is not on this computer. */
  | { phase: "missing"; path: string }
  | { phase: "not_found" }
  | { phase: "failed" };

export interface Instance {
  /** `T-12#1`. */
  key: string;
  page: PageId;
  provider: Provider;
  /** "Claude 2": the lowest free number of its page, whichever agents are there. */
  n: number;
  /** What it runs, when it is not an agent: a command of Acta's, such as an install. */
  title: string | null;
  /** Counts its starts: a new one has a new screen. */
  run: number;
  /** Where it runs, once resolved. */
  cwd: string | null;
  /** Folders of its page that were not found, or could not be passed. */
  leftOut: string[];
  /** Its page's commit rules: whether they hold for it, and are still those it started with. Null without a page or a folder of it. */
  rules: "applied" | "changed" | "off" | null;
  /** Its presence row carries it. */
  token: string | null;
  /** The command it runs first, until its process has started: kept while a folder or its program is missing. */
  waiting: string | null;
  state: InstanceState;
}

export type SessionState = "working" | "waiting" | "idle";

/** A row of `presence.db`. */
export interface LiveSession {
  id: string;
  provider: Provider;
  projectId: number;
  focus: string | null;
  worksOn: string | null;
  launch: string | null;
  instance: number | null;
  startedAt: number;
  activityAt: number;
  aliveAt: number;
  state: SessionState;
  tool: string | null;
  activity: string | null;
}

export interface Sessions {
  instances: Instance[];
  live: LiveSession[];
  /** The limits of each plan, as its agent last reported them. */
  usage: Partial<Record<Provider, Usage>>;
  /** The last launch stopped while it started sessions again: this one did not, it could be why. */
  skipped: boolean;
}

/** Columns and rows. */
export interface Size {
  cols: number;
  rows: number;
}

// ---- which page owns ----

const PAGE = /^([PET])-([1-9]\d{0,14})$/;
const LEVELS = { P: "project", E: "epic", T: "topic" } as const;

export function parsePage(text: unknown): Owner | null {
  const m = typeof text === "string" ? PAGE.exec(text) : null;
  return m && { level: LEVELS[m[1] as keyof typeof LEVELS], id: Number(m[2]) };
}

/** The inbox and the questions stand for their record; Settings owns nothing. */
export function pageOf(route: Route | null): PageId {
  switch (route?.page) {
    case "project":
    case "inbox":
      return `P-${route.id}`;
    case "vault":
      return route.id === null ? null : `P-${route.id}`;
    case "epic":
      return `E-${route.id}`;
    case "topic":
      return `T-${route.id}`;
    case "questions":
    case "newDocument":
      return ownerId(route.owner);
    case "file":
    case "diff":
      return route.from;
    default:
      return null;
  }
}

// ---- instances ----

/** The lowest free number, or null at the limit. */
export function nextNumber(used: number[]): number | null {
  if (used.length >= PER_PAGE_MAX) return null;
  let n = 1;
  while (used.includes(n)) n++;
  return n;
}

export const instancesOf = (all: Instance[], page: PageId) =>
  all.filter((instance) => instance.page === page).sort((a, b) => a.n - b.n);

/** What closing `n` leaves selected: the next one, else the one before. */
export const afterClosing = (numbers: number[], n: number) =>
  numbers.find((other) => other > n) ?? numbers.findLast((other) => other < n) ?? null;

export const isRunning = ({ state }: Instance) => state.phase === "running";

/** Claude Code runs or is about to: a session of Acta's, or one it is told of in another terminal. */
export const claudeRuns = ({ instances, live }: Pick<Sessions, "instances" | "live">) =>
  live.some(({ provider }) => provider === "claude") ||
  instances.some(({ provider, state: { phase } }) => provider === "claude" && /^(starting|ready|running)$/.test(phase));

/** `T-12` with Claude Code, as before there was a choice; `T-12:codex`. */
export function parseKept(text: unknown): { page: string; provider: Provider } | null {
  const [page = "", provider = "claude", ...rest] = typeof text === "string" ? text.split(":") : [];
  return parsePage(page) && isProvider(provider) && rest.length === 0 ? { page, provider } : null;
}

/** What to start again next time, one of each agent on a page: what runs, or would if its folder or program were found. */
export function keptSessions(all: Instance[]): string[] {
  const phases: InstanceState["phase"][] = ["kept", "starting", "ready", "running", "missing", "not_found", "failed"];
  const kept = all
    .filter(({ page, title, state }) => page !== null && title === null && phases.includes(state.phase))
    .map(({ page, provider }) => (provider === "claude" ? `${page}` : `${page}:${provider}`));
  return [...new Set(kept)].slice(0, KEPT_MAX);
}

// ---- live sessions ----

export const placeOf = (session: LiveSession): string => session.focus ?? `P-${session.projectId}`;

const RANK: Record<SessionState, number> = { waiting: 3, working: 2, idle: 1 };

export interface Here {
  state: SessionState;
  count: number;
  /** Null when several agents are there. */
  agent: Provider | null;
}
/** The strongest state among the sessions of a page, how many there are, and whose. */
export function here(live: LiveSession[], page: PageId): Here | null {
  const there = live.filter((session) => placeOf(session) === page).sort((a, b) => RANK[b.state] - RANK[a.state]);
  const [first] = there;
  if (!first) return null;
  const agent = there.every(({ provider }) => provider === first.provider) ? first.provider : null;
  return { state: first.state, count: there.length, agent };
}

export const ofLaunch = (live: LiveSession[], token: string | null) =>
  token === null ? undefined : live.find(({ launch }) => launch === token);

/** Its number, when another of Acta's sessions is on its page: a `claude -p` it ran has the same one. */
export function numberAmong(session: LiveSession, live: LiveSession[]): number | null {
  const beside = (other: LiveSession) =>
    other.instance !== null && other.instance !== session.instance && placeOf(other) === placeOf(session);
  return session.instance !== null && live.some(beside) ? session.instance : null;
}

/** Acta's own sessions that began to wait: what flashes the taskbar. */
export const newlyWaiting = (before: LiveSession[], after: LiveSession[]) =>
  after.filter(
    ({ id, state, launch }) =>
      state === "waiting" && launch !== null && !before.some((b) => b.id === id && b.state === "waiting"),
  );

/** Each state that has sessions with its count, most urgent first. */
export function stateCounts(t: Translate, live: LiveSession[]): string[] {
  return (["waiting", "working", "idle"] as const).flatMap((state) => {
    const n = live.filter((session) => session.state === state).length;
    return n > 0 ? [t(`sessions.${state}`, { n })] : [];
  });
}
