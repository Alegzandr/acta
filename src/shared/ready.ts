/** Ready for Claude Code, as Settings, the first run and the status bar show it (ADR 0013). */
import type { Choice, Plan } from "../core/prereqs/commands.ts";
import type { SignIn, Tool, ToolRow } from "../core/prereqs/tools.ts";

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

/** The four rows, in their order. */
export const READY_ROWS = ["claude", "signin", "git", "gh"] as const;
export type ReadyRow = (typeof READY_ROWS)[number];

/** Where the user finishes it. */
export type Wait = { in: "terminal"; session: string } | { in: "macos" };

/** A row is null until it was checked: it says nothing rather than a guess. */
export interface ReadyState {
  claude: ToolRow | null;
  signIn: SignIn | null;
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
}

export const NOTHING_CHECKED: ReadyState = {
  ...{ claude: null, signIn: null, git: null, gh: null, github: false, checking: false },
  ...{ choices: {}, winget: null, manager: null, jobs: {}, waits: {} },
};

export const busyTool = ({ jobs }: Pick<ReadyState, "jobs">): Tool | null =>
  (Object.keys(jobs) as Tool[]).find((tool) => jobs[tool]?.phase === "running") ?? null;

/** For the status bar. Too old counts as ready: it runs. `null`: not known, nothing is claimed. */
export function readiness({
  claude,
  signIn,
}: Pick<ReadyState, "claude" | "signIn">): "missing" | "signed_out" | "ready" | null {
  if (!claude || claude.state === "unknown") return null;
  if (claude.state === "missing") return "missing";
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
  /** Claude Code in a session of no project: its key, or null at the limit. */
  signIn(): Promise<string | null>;
}
