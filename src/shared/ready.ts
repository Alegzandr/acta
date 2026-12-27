/** Ready for the agents, as Settings, the first run and the status bar show it (ADR 0013). */
import type { Choice, Plan } from "../core/prereqs/commands.ts";
import type { AgentsFound } from "../core/prereqs/detect.ts";
import type { Tool, ToolRow } from "../core/prereqs/tools.ts";
import type { Provider } from "./providers.ts";

export type Failure =
  /** The installer ended with this code; null when the system stopped it. */
  | { why: "exit"; code: number | null }
  | { why: "no_start" }
  /** It succeeded, but the tool is not found yet. */
  | { why: "not_found" };

/** An install, or an update, that the user confirmed. */
export interface Job {
  phase: "running" | "installed" | "failed";
  update: boolean;
  startedAt: number;
  failure: Failure | null;
  /** Its last lines. */
  log: string[];
}

export type SignInRow = `${Provider}.signin`;
export type ReadyRow = Tool | SignInRow;
export const signInRow = (agent: Provider): SignInRow => `${agent}.signin`;
/** The agent whose sign-in a row is about. */
export const signedInBy = (row: ReadyRow): Provider | null =>
  row.endsWith(".signin") ? (row.slice(0, -".signin".length) as Provider) : null;

/** Where the user finishes it. */
export type Wait = { in: "terminal"; session: string } | { in: "macos" };

/** A row is null until it was checked: it says nothing rather than a guess. */
export interface ReadyState {
  /** Those that are on. */
  agents: AgentsFound;
  git: ToolRow | null;
  gh: ToolRow | null;
  /** A working folder has a remote on github.com. */
  github: boolean;
  checking: boolean;
  /** What installs or updates each tool that is not ready. */
  choices: Partial<Record<Tool, Choice>>;
  /** Claude Code with winget, for when its own installer failed. */
  winget: Plan | null;
  /** The system's package manager: "apt". */
  manager: string | null;
  jobs: Partial<Record<Tool, Job>>;
  waits: Partial<Record<ReadyRow, Wait>>;
  /** The version Acta updated Claude Code to since it started, while a session ran an older one. */
  updated: string | null;
}

export const NOTHING_CHECKED: ReadyState = {
  ...{ agents: {}, git: null, gh: null, github: false, checking: false },
  ...{ choices: {}, winget: null, manager: null, jobs: {}, waits: {}, updated: null },
};

export const busyTool = ({ jobs }: Pick<ReadyState, "jobs">): Tool | null =>
  (Object.keys(jobs) as Tool[]).find((tool) => jobs[tool]?.phase === "running") ?? null;

/** Null for one that was not looked for. */
export function rowOf({ agents, git, gh }: Pick<ReadyState, "agents" | "git" | "gh">, tool: Tool): ToolRow | null {
  if (tool === "git") return git;
  return tool === "gh" ? gh : (agents[tool]?.tool ?? null);
}

/** For the status bar. Too old counts as ready: it runs. `null`: not known, nothing is claimed. */
export function readiness(
  { agents }: Pick<ReadyState, "agents">,
  agent: Provider,
): "missing" | "signed_out" | "ready" | null {
  const { tool, signIn } = agents[agent] ?? {};
  if (!tool || tool.state === "unknown") return null;
  if (tool.state === "missing") return "missing";
  if (signIn?.state === "out") return "signed_out";
  return signIn?.state === "in" ? "ready" : null;
}

export interface ReadyBridge {
  state(): Promise<ReadyState>;
  onChanged(listener: (state: ReadyState) => void): () => void;
  /** `soon`: only when the last check is not recent. */
  check(soon: boolean): Promise<void>;
  /**
   * Runs what the user confirmed, by the command they were shown: refused when
   * that is no longer the one. The session's key when it runs in the terminal.
   */
  install(tool: Tool, command: string): Promise<string | null>;
  /** The agent in a session of no project: its key, or null at the limit. */
  signIn(agent: Provider): Promise<string | null>;
}
