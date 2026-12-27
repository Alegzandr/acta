/**
 * What is on this computer (ADR 0013, section 2): read only, never the network,
 * never an install. A tool found is asked its `--version`, and an agent
 * whether it is signed in, of which only the method is kept.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { ABOUT, type Provider } from "../../shared/providers.ts";
import { command } from "../claude/launch.ts";
import { envName, freshPath, gitBash, isFile, knownDirs, mergePaths, withoutSession } from "../claude/program.ts";
import { currentOs, type Os } from "../paths.ts";
import { runWithin } from "../process.ts";
import { managerOf } from "./commands.ts";
import {
  AUTH_METHODS,
  atLeast,
  type Distro,
  type Kind,
  MINIMUM,
  type Platform,
  parseVersion,
  type SignIn,
  TOOL_COMMANDS,
  type Tool,
  type ToolRow,
} from "./tools.ts";

const VERSION_MS = 5_000;
const AUTH_MS = 10_000;

export type Outcome = { code: number; stdout: string } | "timed_out" | "not_run";
/** Where to look, and how to run what is found: replaced in the tests. */
export interface Machine {
  os: Os;
  /** In search order. */
  dirs: string[];
  env: NodeJS.ProcessEnv;
  isFile(file: string): Promise<boolean>;
  /** Of a link. */
  target(file: string): Promise<string | null>;
  run(program: string, args: string[], limit: number): Promise<Outcome>;
}

/** Runs with `env`, a Windows shim through `cmd.exe`. */
export async function runTool(
  program: string,
  args: string[],
  { limit, env }: { limit: number; env: NodeJS.ProcessEnv },
): Promise<Outcome> {
  const shim = currentOs === "windows" && /\.(cmd|bat)$/i.test(program);
  const comspec = env[envName(currentOs, env, "ComSpec")] ?? "cmd.exe";
  const started = command(shim ? { kind: "shim", path: program, comspec } : { kind: "exe", path: program }, args);
  if (!started) return "not_run";
  try {
    return (await runWithin(started, { limit, env })) ?? "timed_out";
  } catch {
    return "not_run";
  }
}

/**
 * This computer. In development `ACTA_DEV_PREREQS_PATH` names the only
 * directories to look in, so that a test never finds the real tools.
 */
export async function thisMachine(development: boolean): Promise<Machine> {
  const only = development ? process.env.ACTA_DEV_PREREQS_PATH : undefined;
  const env = withoutSession(process.env);
  const name = envName(currentOs, env, "PATH");
  if (only === undefined) env[name] = await freshPath();
  const dirs = only ?? mergePaths(currentOs, env[name], knownDirs(currentOs, process.env).join(path.delimiter));
  return {
    ...{ os: currentOs, env, isFile },
    dirs: typeof dirs === "string" ? mergePaths(currentOs, dirs) : dirs,
    target: (file) => fs.realpath(file).catch(() => null),
    run: (program, args, limit) => runTool(program, args, { limit, env }),
  };
}

const join = (os: Os, ...parts: string[]) => (os === "windows" ? path.win32 : path.posix).join(...parts);

/** On Windows a program anywhere wins over a shim, which may be older or left alone. */
export async function locate({ os, dirs, isFile }: Pick<Machine, "os" | "dirs" | "isFile">, name: string) {
  for (const file of os === "windows" ? [`${name}.exe`, `${name}.cmd`] : [name]) {
    for (const dir of dirs) if (await isFile(join(os, dir, file))) return join(os, dir, file);
  }
  return null;
}

/** From the text of `/etc/os-release`. */
export function distroOf(release: string): Distro | null {
  const field = (name: string) =>
    (new RegExp(`^\\s*${name}\\s*=\\s*["']?([^"'\\n]*)`, "m").exec(release)?.[1] ?? "").trim().toLowerCase();
  const id = field("ID");
  if (id === "fedora") return "fedora";
  const words = [id, ...field("ID_LIKE").split(/\s+/)];
  const any = (...names: string[]) => names.some((name) => words.includes(name));
  if (any("debian", "ubuntu")) return "debian";
  if (any("rhel", "centos", "fedora")) return "rhel";
  if (any("arch")) return "arch";
  if (any("opensuse", "suse", "opensuse-leap", "opensuse-tumbleweed", "sles")) return "opensuse";
  return any("alpine") ? "alpine" : null;
}

export async function platformOf(machine: Machine): Promise<Platform> {
  const { os } = machine;
  const has = async (name: string) => (await locate(machine, name)) !== null;
  const release = os === "linux" ? await fs.readFile("/etc/os-release", "utf8").catch(() => "") : "";
  const distro = distroOf(release);
  return {
    ...{ os, distro },
    winget: os === "windows" && (await has("winget")),
    brew: os === "macos" && (await has("brew")),
    distroManager: distro !== null && (await has(managerOf(distro))),
  };
}

// ---- one tool ----

/** Apple's own `git` opens an install window when its tools are missing: this is asked first. */
export const XCODE_SELECT = "/usr/bin/xcode-select";
const BREW_GIT = ["/opt/homebrew/bin/git", "/usr/local/bin/git"];

const MISSING: ToolRow = { state: "missing", version: null, kind: "unknown", gitBash: null, reason: null };

export async function detectTool(machine: Machine, tool: Tool): Promise<{ row: ToolRow; file: string | null }> {
  const { os, env } = machine;
  let file = await locate(machine, TOOL_COMMANDS[tool]);
  if (!file) return { row: MISSING, file };
  if (tool === "git" && os === "macos" && file === "/usr/bin/git") {
    let brew: string | undefined;
    for (const one of BREW_GIT) if (!brew && (await machine.isFile(one))) brew = one;
    if (brew) file = brew;
    else {
      const asked = await machine.run(XCODE_SELECT, ["-p"], VERSION_MS);
      if (typeof asked === "string" || asked.code !== 0) return { row: { ...MISSING, kind: "system" }, file: null };
    }
  }
  const row: ToolRow = {
    ...MISSING,
    kind: kindOf(os, tool, file, await machine.target(file)),
    gitBash:
      tool === "git" && os === "windows" ? (await gitBash(env, machine.dirs, machine.isFile)) !== undefined : null,
  };
  const ran = await machine.run(file, ["--version"], VERSION_MS);
  const unknown = (reason: string) => ({ row: { ...row, state: "unknown" as const, reason }, file });
  if (ran === "timed_out") return unknown("no answer within 5 s");
  if (ran === "not_run") return unknown("it could not be run");
  if (ran.code !== 0) return unknown(`${TOOL_COMMANDS[tool]} --version failed`);
  const version = parseVersion(ran.stdout);
  if (!version) return unknown("it did not print a version");
  return { row: { ...row, version, state: atLeast(version, MINIMUM[tool]) ? "ok" : "outdated" }, file };
}

/** Each ends with 0 when it is signed in, 1 when it is not. */
const STATUS: Record<Provider, string[]> = {
  claude: ["auth", "status"],
  codex: ["login", "status"],
  gemini: ["login", "--status"],
};

async function detectSignIn(
  machine: Machine,
  agent: Provider,
  { row: { state }, file }: { row: ToolRow; file: string | null },
): Promise<SignIn> {
  if (!file || (state !== "ok" && state !== "outdated")) return { state: "no_program" };
  const { command } = ABOUT[agent];
  const ran = await machine.run(file, STATUS[agent], AUTH_MS);
  if (ran === "timed_out") return { state: "unknown", reason: "no answer within 10 s" };
  if (ran === "not_run") return { state: "unknown", reason: `${command} could not be run` };
  if (ran.code === 1) return { state: "out" };
  if (ran.code !== 0) return { state: "unknown", reason: `${[command, ...STATUS[agent]].join(" ")} failed` };
  return { state: "in", method: agent === "claude" ? methodIn(ran.stdout) : "other" };
}

function methodIn(json: string): (SignIn & { state: "in" })["method"] {
  try {
    const { authMethod } = JSON.parse(json);
    return AUTH_METHODS.find((method) => method === authMethod) ?? "other";
  } catch {
    return "other";
  }
}

/** Those asked for: one that is off is never looked for. */
export type AgentsFound = Partial<Record<Provider, { tool: ToolRow; signIn: SignIn }>>;

/** The agents and their sign-in only: what the status bar needs. */
export async function detectAgents(machine: Machine, agents: readonly Provider[]): Promise<AgentsFound> {
  const found = agents.map(async (agent) => {
    const at = await detectTool(machine, agent);
    return [agent, { tool: at.row, signIn: await detectSignIn(machine, agent, at) }] as const;
  });
  return Object.fromEntries(await Promise.all(found));
}

export interface Detection {
  agents: AgentsFound;
  git: ToolRow;
  gh: ToolRow;
}

export async function detect(machine: Machine, wanted: readonly Provider[]): Promise<Detection> {
  const [agents, git, gh] = await Promise.all([
    detectAgents(machine, wanted),
    detectTool(machine, "git"),
    detectTool(machine, "gh"),
  ]);
  return { agents, git: git.row, gh: gh.row };
}

/** The rows that could not be checked, for the log: never a path, a version or an account. */
export function checkFailures({ agents, git, gh }: Detection): string | null {
  const tools = Object.fromEntries(Object.entries(agents).map(([agent, { tool }]) => [agent, tool]));
  const failed = Object.entries({ ...tools, git, gh })
    .filter(([, { state }]) => state === "unknown")
    .map(([name, { reason }]) => `${name} (${reason})`);
  for (const [agent, { signIn }] of Object.entries(agents)) {
    if (signIn.state === "unknown") failed.push(`${agent} signed in (${signIn.reason})`);
  }
  return failed.length > 0 ? `prereqs: could not check ${failed.join(", ")}` : null;
}

/** From where it is and, for a link, what it points to. Unknown is a valid answer. */
export function kindOf(os: Os, tool: Tool, file: string, target: string | null): Kind {
  const plain = (one: string) => {
    const slashes = one.replaceAll("\\", "/");
    return os === "windows" ? slashes.toLowerCase() : slashes;
  };
  const files = [...(target ? [target] : []), file].map(plain);
  // Installed for every user: an upgrade for one would not replace it.
  if (os === "windows" && files.some((one) => /:\/program files( \(x86\))?\//.test(one))) return "unknown";
  const of = (one: string): Kind => {
    const has = (...parts: string[]) => parts.some((part) => one.includes(part));
    if (tool === "claude" && has("/.local/bin/", "/.local/share/claude/")) return "native";
    if ((tool === "codex" || tool === "gemini") && has("/.local/bin/")) return "native";
    if (has("/winget/links/", "/winget/packages/")) return "winget";
    // Before Homebrew's folders: npm puts it there when Node.js comes from Homebrew.
    if (has("/node_modules/", "/appdata/roaming/npm/", "/.npm-global/")) return "npm";
    if (tool === "claude" && has("/Caskroom/claude-code@latest/")) return "homebrew_latest";
    if (has("/opt/homebrew/", "/Caskroom/", "/Cellar/", "/home/linuxbrew/")) return "homebrew";
    return os !== "windows" && one.startsWith("/usr/bin/") ? "system" : "unknown";
  };
  return files.map(of).find((kind) => kind !== "unknown") ?? "unknown";
}

// ---- GitHub ----

/** Whether a repository's `config` names a remote on github.com. */
export function hasGithubRemote(config: string): boolean {
  let inRemote = false;
  for (const line of config.split("\n").map((one) => one.trim())) {
    if (line.startsWith("[")) inRemote = line.startsWith("[remote ");
    const url = inRemote && /^url\s*=\s*"?([^"]*)/i.exec(line)?.[1]?.toLowerCase();
    // `https://user@host:port/path`, or `user@host:path`.
    if (url && /^(?:[a-z+]+:\/\/)?(?:[^/]*@)?github\.com(?=[:/]|$)/.test(url.trim())) return true;
  }
  return false;
}

/** Of a folder's repository, or of the one that a worktree belongs to. */
async function configOf(folder: string): Promise<string> {
  const read = (file: string) => fs.readFile(file, "utf8").catch(() => null);
  const dot = path.join(folder, ".git");
  const own = await read(path.join(dot, "config"));
  if (own !== null) return own;
  const pointed = /^gitdir:\s*(.+?)\s*$/m.exec((await read(dot)) ?? "")?.[1];
  if (!pointed) return "";
  const dir = path.resolve(folder, pointed);
  const common = (await read(path.join(dir, "commondir")))?.trim();
  return (await read(path.join(common ? path.resolve(dir, common) : dir, "config"))) ?? "";
}

export async function anyGithubRemote(folders: string[]): Promise<boolean> {
  const configs = await Promise.all(folders.map(configOf));
  return configs.some(hasGithubRemote);
}
