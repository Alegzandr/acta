/** What the agents need on this computer (ADR 0013): the tools, what is known of each, and nothing that runs. */
import { ABOUT } from "../../shared/providers.ts";
import type { Os } from "../paths.ts";

export const TOOLS = ["claude", "codex", "gemini", "git", "gh"] as const;
export type Tool = (typeof TOOLS)[number];
/** Never translated. */
export const TOOL_NAMES: Record<Tool, string> = {
  ...{ claude: ABOUT.claude.program, codex: ABOUT.codex.program, gemini: ABOUT.gemini.program },
  ...{ git: "Git", gh: "GitHub CLI" },
};
/** What each is called on the disk. */
export const TOOL_COMMANDS: Record<Tool, string> = {
  ...{ claude: ABOUT.claude.command, codex: ABOUT.codex.command, gemini: ABOUT.gemini.command },
  ...{ git: "git", gh: "gh" },
};

/** The oldest versions Acta accepts: what its integration is proven on, what Claude Code needs of git, and what GitHub still supports. */
export const MINIMUM: Record<Tool, string> = {
  ...{ claude: "2.1.329", codex: "0.180.0", gemini: "1.6.4" },
  ...{ git: "2.31.0", gh: "2.47.0" },
};

/**
 * How it was installed, read from its path: it decides how it is updated.
 * `homebrew_latest`: Claude Code from its cask of newest versions, which has another name.
 */
export type Kind = "native" | "winget" | "homebrew" | "homebrew_latest" | "npm" | "system" | "unknown";

export interface ToolRow {
  /** `unknown`: found, but it could not be run or did not say its version. */
  state: "ok" | "missing" | "outdated" | "unknown";
  version: string | null;
  kind: Kind;
  /** Git on Windows: whether Git Bash is there too. */
  gitBash: boolean | null;
  /** Why the state is `unknown`, one line. */
  reason: string | null;
}

export const AUTH_METHODS = ["claude.ai", "oauth_token", "api_key", "api_key_helper", "third_party", "none"] as const;
export type SignIn =
  /** The method is all that is kept of the answer: never the account. */
  | { state: "in"; method: (typeof AUTH_METHODS)[number] | "other" }
  | { state: "out" }
  /** No program to ask. */
  | { state: "no_program" }
  | { state: "unknown"; reason: string };

export const usesApiKey = (signIn: SignIn) =>
  signIn.state === "in" && (signIn.method === "api_key" || signIn.method === "api_key_helper");

export const DISTROS = ["debian", "fedora", "rhel", "arch", "opensuse", "alpine"] as const;
export type Distro = (typeof DISTROS)[number];

/** What decides the command to run. */
export interface Platform {
  os: Os;
  distro: Distro | null;
  winget: boolean;
  brew: boolean;
  /** The distribution's own package manager is there. */
  distroManager: boolean;
}

/** The first `major.minor.patch` of the first line. */
export function parseVersion(text: string): string | null {
  const line = text.split("\n", 1)[0] ?? "";
  const found = /(?<![\d.])(\d{1,9})\.(\d{1,9})\.(\d{1,9})(?!\d)/.exec(line);
  return found?.slice(1).map(Number).join(".") ?? null;
}

export function atLeast(version: string, minimum: string): boolean {
  const [a, b] = [version, minimum].map((text) => text.split(".").map(Number)) as [number[], number[]];
  const at = a.findIndex((n, i) => n !== b[i]);
  return at < 0 || (a[at] ?? 0) > (b[at] ?? 0);
}
