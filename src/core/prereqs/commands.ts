/**
 * What Acta would run to install or update a tool (ADR 0013, section 3).
 *
 * Every word is a constant of this file: none comes from a file, the network,
 * the user or a path found on disk. An agent's own installer is run exactly as
 * its documentation gives it. Without a package manager that Acta uses, the
 * answer is the official download page.
 */
import type { Os } from "../paths.ts";
import { type Distro, type Kind, type Platform, TOOL_COMMANDS, type Tool } from "./tools.ts";

/** code.claude.com/docs/en/setup. */
export const CLAUDE_INSTALL_SH = "curl -fsSL https://claude.ai/install.sh | bash";
export const CLAUDE_INSTALL_PS1 = "irm https://claude.ai/install.ps1 | iex";
type AgentTool = Exclude<Tool, "git" | "gh">;
const isAgentTool = (tool: Tool): tool is AgentTool => tool !== "git" && tool !== "gh";
/** Each vendor's own: the README of @openai/codex, antigravity.google/docs/cli. */
export const INSTALLERS: Record<AgentTool, { sh: string; ps1: string }> = {
  claude: { sh: CLAUDE_INSTALL_SH, ps1: CLAUDE_INSTALL_PS1 },
  codex: {
    sh: "curl -fsSL https://chatgpt.com/codex/install.sh | sh",
    ps1: "irm https://chatgpt.com/codex/install.ps1 | iex",
  },
  gemini: {
    sh: "curl -fsSL https://antigravity.google/cli/install.sh | bash",
    ps1: "irm https://antigravity.google/cli/install.ps1 | iex",
  },
};
const NPM: Partial<Record<Tool, string>> = { claude: "@anthropic-ai/claude-code", codex: "@openai/codex" };

/**
 * One exact package of winget's catalogue, for this user, with no console
 * prompt: the dialog says that installing accepts the terms. Never `--silent`,
 * which would hide the installer's progress, nor `--ignore-security-hash`.
 */
export const WINGET_FLAGS = [
  ...["-e", "--source", "winget", "--scope", "user"],
  ...["--accept-package-agreements", "--accept-source-agreements", "--disable-interactivity"],
];
export const WINGET_IDS: Partial<Record<Tool, string>> = {
  claude: "Anthropic.ClaudeCode",
  git: "Git.Git",
  gh: "GitHub.cli",
};

const GH_PAGE = "https://cli.github.com/";
const everywhere = (page: string): Record<Os, string> => ({ windows: page, macos: page, linux: page });
export const PAGES: Record<Tool, Record<Os, string>> = {
  claude: everywhere("https://code.claude.com/docs/en/setup"),
  codex: everywhere("https://developers.openai.com/codex/cli"),
  gemini: everywhere("https://antigravity.google/download"),
  git: {
    windows: "https://git-scm.com/install/windows",
    macos: "https://git-scm.com/install/mac",
    linux: "https://git-scm.com/install/linux",
  },
  gh: {
    windows: GH_PAGE,
    macos: GH_PAGE,
    linux: "https://github.com/cli/cli/blob/trunk/docs/install_linux.md",
  },
};

export interface Plan {
  argv: string[];
  /**
   * `child`: with no window, its output in the row's log. `terminal`: in Acta's
   * terminal, where `sudo` asks for the password itself. `apple`: opens a window
   * of macOS and ends at once. `copy`: shown only, Acta does not run it.
   */
  runsIn: "child" | "terminal" | "apple" | "copy";
  /** `machine`: for all users, with administrator rights. */
  scope: "user" | "machine";
  source: "vendor" | "winget" | "homebrew" | "apple" | "system" | "npm";
  /** Windows may still ask for permission: Git's installer does when it wants to. */
  mayElevate: boolean;
}
export type Choice = { plan: Plan } | { page: string };

/** As the dialog and `acta setup --check` show it. */
export const commandWords = ({ argv }: Plan) => argv.map((word) => (word.includes(" ") ? `"${word}"` : word));
export const commandText = (plan: Plan) => commandWords(plan).join(" ");

const plan = (
  runsIn: Plan["runsIn"],
  scope: Plan["scope"],
  source: Plan["source"],
  argv: string[],
  mayElevate = false,
): Choice => ({ plan: { argv, runsIn, scope, source, mayElevate } });
const winget = (verb: "install" | "upgrade", tool: Tool) =>
  plan("child", "user", "winget", ["winget", verb, "--id", WINGET_IDS[tool] ?? "", ...WINGET_FLAGS], tool === "git");
/** Words of the package manager, then the package. Null where the distribution has none, or only from a third party. */
const system = (words: string | null, page: string): Choice =>
  words === null ? { page } : plan("terminal", "machine", "system", ["sudo", ...words.split(" ")]);

/**
 * PowerShell by its full path in the system's folder, never one found first on
 * the `PATH`: the one word that is not a constant.
 */
export const powershell = (env: NodeJS.ProcessEnv = process.env) =>
  `${env.SystemRoot || "C:\\Windows"}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;

const MANAGERS: Record<Distro, string> = {
  ...{ debian: "apt-get", fedora: "dnf", rhel: "dnf" },
  ...{ arch: "pacman", opensuse: "zypper", alpine: "apk" },
};
export const managerOf = (distro: Distro) => MANAGERS[distro];

type Packages = Partial<Record<Distro, string>>;
const INSTALL: Partial<Record<Tool, Packages>> = {
  git: {
    debian: "apt-get install git",
    fedora: "dnf install git",
    rhel: "dnf install git",
    arch: "pacman -S git",
    opensuse: "zypper install git",
    alpine: "apk add git",
  },
  // Debian and Ubuntu: GitHub's own way adds a third party's source, which Acta does not do for the user.
  gh: { fedora: "dnf install gh", arch: "pacman -S github-cli", opensuse: "zypper install gh" },
};
const UPDATE: Partial<Record<Tool, Packages>> = {
  claude: { fedora: "dnf upgrade claude-code", rhel: "dnf upgrade claude-code" },
  git: {
    debian: "apt-get install --only-upgrade git",
    fedora: "dnf upgrade git",
    rhel: "dnf upgrade git",
    arch: "pacman -S git",
    opensuse: "zypper update git",
    alpine: "apk upgrade git",
  },
  gh: { fedora: "dnf upgrade gh", arch: "pacman -S github-cli", opensuse: "zypper update gh" },
};
const BREW: Partial<Record<Tool, string>> = { claude: "claude-code", codex: "codex", git: "git", gh: "gh" };

/** For a tool that is missing. */
export function installChoice(tool: Tool, { os, distro, winget: hasWinget, brew, distroManager }: Platform): Choice {
  const page = PAGES[tool][os];
  if (isAgentTool(tool)) {
    const { sh, ps1 } = INSTALLERS[tool];
    const argv =
      os === "windows" ? [powershell(), "-NoProfile", "-NonInteractive", "-Command", ps1] : ["bash", "-c", sh];
    return plan("child", "user", "vendor", argv);
  }
  if (os === "windows") return hasWinget ? winget("install", tool) : { page };
  if (os === "macos") {
    if (tool === "git") return plan("apple", "machine", "apple", ["xcode-select", "--install"]);
    return brew ? plan("child", "machine", "homebrew", ["brew", "install", BREW[tool] ?? tool]) : { page };
  }
  return system((distroManager && distro && INSTALL[tool]?.[distro]) || null, page);
}

/** For a tool that is too old, by how it was installed. */
export function updateChoice(tool: Tool, kind: Kind, platform: Platform): Choice {
  const { os, distro, distroManager } = platform;
  const page = PAGES[tool][os];
  if (isAgentTool(tool) && (kind === "native" || (kind === "unknown" && tool !== "claude"))) {
    return plan("child", "user", "vendor", [TOOL_COMMANDS[tool], "update"]);
  }
  if (NPM[tool] && kind === "npm") return plan("copy", "user", "npm", ["npm", "install", "-g", `${NPM[tool]}@latest`]);
  if (kind === "winget" && WINGET_IDS[tool] && os === "windows" && platform.winget) return winget("upgrade", tool);
  if (kind === "homebrew" && BREW[tool] && os !== "windows") {
    return plan("child", "machine", "homebrew", ["brew", "upgrade", BREW[tool] ?? ""]);
  }
  if (kind === "homebrew_latest" && tool === "claude" && os !== "windows") {
    return plan("child", "machine", "homebrew", ["brew", "upgrade", "claude-code@latest"]);
  }
  if (kind === "system" && os === "linux") {
    return system((distroManager && distro && UPDATE[tool]?.[distro]) || null, page);
  }
  return { page };
}

/** Claude Code with winget, for when its own installer failed on Windows. */
export function wingetInstead(tool: Tool, { os, winget: hasWinget }: Platform): Plan | null {
  if (tool !== "claude" || os !== "windows" || !hasWinget) return null;
  const choice = winget("install", tool);
  return "plan" in choice ? choice.plan : null;
}
