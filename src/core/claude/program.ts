/**
 * Finding an agent's command and the environment it starts in (ADR 0002 point 3, ADR
 * 0013 section 2). A running Acta keeps the `PATH` it started with, so on
 * Windows the registry's is read again: what was installed since is found.
 */
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { ABOUT, type Provider } from "../../shared/providers.ts";
import { currentOs, type Os } from "../paths.ts";

type Env = NodeJS.ProcessEnv;
type IsFile = (file: string) => Promise<boolean>;

export type AgentProgram =
  | { kind: "exe"; path: string }
  /** What npm leaves on Windows: only `cmd.exe` runs it. */
  | { kind: "shim"; path: string; comspec: string }
  /** macOS and Linux: a login shell knows the user's own `PATH`. */
  | { kind: "shell"; path: string; name: string };

/** On Windows an App Execution Alias cannot be followed: it still counts. */
export const isFile: IsFile = async (file) => {
  const stat = await fs.stat(file).catch(() => (currentOs === "windows" ? fs.lstat(file).catch(() => null) : null));
  return stat !== null && !stat.isDirectory();
};

// ---- the search path ----

const pathOf = (os: Os) => (os === "windows" ? path.win32 : path.posix);

function sameDir(os: Os, a: string, b: string): boolean {
  const plain = (dir: string) => dir.replace(/[\\/]+$/, "").toLowerCase();
  return os === "windows" ? plain(a) === plain(b) : a === b;
}

export function splitPath(os: Os, value: string | undefined): string[] {
  const parts = (value ?? "").split(pathOf(os).delimiter);
  return parts.map((dir) => (os === "windows" ? dir.replace(/^"(.*)"$/, "$1") : dir)).filter(Boolean);
}

/** Each directory once, in the order given. */
export function mergePaths(os: Os, ...values: (string | undefined)[]): string[] {
  const all: string[] = [];
  for (const dir of values.flatMap((value) => splitPath(os, value))) {
    if (!all.some((known) => sameDir(os, known, dir))) all.push(dir);
  }
  return all;
}

/** `%NAME%` replaced; an unknown name stays as written, as Windows does. */
export const expandEnv = (text: string, lookup: (name: string) => string | undefined) =>
  text.replace(/%([^%]+)%/g, (whole, name: string) => lookup(name) ?? whole);

/** Windows environment names ignore case, and `PATH` is usually spelled `Path`. */
export function envName(os: Os, env: Env, name: string): string {
  if (os !== "windows") return name;
  return Object.keys(env).find((key) => key.toUpperCase() === name.toUpperCase()) ?? name;
}

const REGISTRY_KEYS = ["HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment", "HKCU\\Environment"];

/**
 * The value in what `reg query` printed. It writes the console's code page,
 * which Node cannot decode: a directory that is not plain ASCII is left out.
 */
export function parseRegistryPath(output: string, env: Env): string {
  const value = /^\s+Path\s+REG_(?:EXPAND_)?SZ\s+(.*?)\s*$/im.exec(output)?.[1] ?? "";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the ASCII range
  const dirs = value.split(";").filter((dir) => /^[\x00-\x7f]*$/.test(dir));
  return expandEnv(dirs.join(";"), (name) => env[envName("windows", env, name)]);
}

async function registryPaths(env: Env): Promise<string[]> {
  if (currentOs !== "windows") return [];
  const reg = path.win32.join(env[envName("windows", env, "SystemRoot")] ?? "C:\\Windows", "System32", "reg.exe");
  const read = async (key: string) => {
    const options = { encoding: "latin1", timeout: 3_000, windowsHide: true } as const;
    const { stdout } = await promisify(execFile)(reg, ["query", key, "/v", "Path"], options);
    return parseRegistryPath(stdout, env);
  };
  // Without the registry, the process's own `PATH` does.
  return Promise.all(REGISTRY_KEYS.map((key) => read(key).catch(() => "")));
}

/** Acta's `PATH` and what the registry has besides. */
export async function freshPath(env: Env = process.env): Promise<string> {
  const own = env[envName(currentOs, env, "PATH")];
  return mergePaths(currentOs, own, ...(await registryPaths(env))).join(path.delimiter);
}

/** Where installers put things, searched after the `PATH`. */
export function knownDirs(os: Os, env: Env): string[] {
  const { join } = pathOf(os);
  if (os !== "windows") {
    const own = env.HOME ? [join(env.HOME, ".local", "bin")] : [];
    return [...own, ...(os === "macos" ? ["/opt/homebrew/bin"] : []), "/usr/local/bin", "/usr/bin"];
  }
  const dirs: string[] = [];
  if (env.USERPROFILE) dirs.push(join(env.USERPROFILE, ".local", "bin"));
  if (env.LOCALAPPDATA) {
    dirs.push(join(env.LOCALAPPDATA, "Microsoft", "WinGet", "Links"), join(env.LOCALAPPDATA, "Programs", "Git", "cmd"));
  }
  for (const all of programFiles(env)) dirs.push(join(all, "Git", "cmd"), join(all, "GitHub CLI"));
  return dirs;
}

const programFiles = (env: Env) =>
  [...new Set([env.ProgramFiles, env.ProgramW6432, env["ProgramFiles(x86)"]])].filter(Boolean) as string[];

/** Git Bash, where Claude Code looks for it: the user's choice, beside a `git` of `dirs`, then where its installer puts it. */
export async function gitBash(env: Env, dirs: string[], exists: IsFile): Promise<string | undefined> {
  const { join, dirname } = path.win32;
  const beside: string[] = [];
  for (const dir of dirs) if (await exists(join(dir, "git.exe"))) beside.push(dirname(dir));
  const usual = [...programFiles(env), ...(env.LOCALAPPDATA ? [join(env.LOCALAPPDATA, "Programs")] : [])];
  const files = [...beside, ...usual.map((dir) => join(dir, "Git"))].map((git) => join(git, "bin", "bash.exe"));
  const chosen = env.CLAUDE_CODE_GIT_BASH_PATH;
  return (await firstFile([...(chosen ? [chosen] : []), ...files], exists)) ?? undefined;
}

// ---- the agent ----

/** Shells that take `-l -i -c script $0 args`: not fish, not nu. */
const POSIX_SHELLS = ["bash", "zsh", "sh", "dash", "ksh"];

async function firstFile(files: string[], exists: IsFile): Promise<string | null> {
  for (const file of files) if (await exists(file)) return file;
  return null;
}

/** `dirs` in search order; only used on Windows. */
export async function findAgent(
  agent: Provider,
  { os, env, dirs, exists }: { os: Os; env: Env; dirs: string[]; exists: IsFile },
): Promise<AgentProgram | null> {
  const name = ABOUT[agent].command;
  if (os === "windows") {
    const named = (file: string) => dirs.map((dir) => path.win32.join(dir, file));
    // An exe anywhere wins over a shim, which may be older or left alone.
    const exe = await firstFile(named(`${name}.exe`), exists);
    if (exe) return { kind: "exe", path: exe };
    const shim = await firstFile(named(`${name}.cmd`), exists);
    return shim ? { kind: "shim", path: shim, comspec: env[envName(os, env, "ComSpec")] ?? "cmd.exe" } : null;
  }
  const shell = env.SHELL;
  if (shell && POSIX_SHELLS.includes(path.posix.basename(shell)) && (await exists(shell))) {
    return { kind: "shell", path: shell, name };
  }
  const exe = await firstFile(
    knownDirs(os, env).map((dir) => path.posix.join(dir, name)),
    exists,
  );
  return exe ? { kind: "exe", path: exe } : null;
}

/** On this machine. `searchPath` is `freshPath`'s. */
export const resolveAgent = (agent: Provider, searchPath: string, env: Env = process.env) => {
  const dirs = [...splitPath(currentOs, searchPath), ...knownDirs(currentOs, env)];
  return findAgent(agent, { os: currentOs, env, dirs, exists: isFile });
};

// ---- the environment ----

/** What Acta gives the sessions of a page. */
const SESSION_NAMES = [
  ...["ACTA_PROJECT", "ACTA_EPIC", "ACTA_TOPIC", "ACTA_TERMINAL", "ACTA_LAUNCH", "ACTA_INSTANCE", "ACTA_AGENT"],
  // What Codex and Gemini give the commands they run.
  ...["CODEX_THREAD_ID", "CODEX_SESSION_ID", "ANTIGRAVITY_CONVERSATION_ID"],
];
/** What Electron adds for itself, or would change a program started from it. */
const ELECTRON_NAMES = ["ELECTRON_RUN_AS_NODE", "ELECTRON_NO_ATTACH_CONSOLE", "CHROME_DESKTOP"];

/**
 * The environment without the session it may come from: an Acta started by an
 * agent's session, or from its own terminal, would pass that session on.
 * `CLAUDE_CODE_*` goes only then, since a user may set such options.
 */
export function withoutSession(env: Env): Record<string, string> {
  const nested = Object.keys(env).some((name) => name.toUpperCase() === "CLAUDECODE");
  const dropped = (name: string) =>
    SESSION_NAMES.includes(name) ||
    ELECTRON_NAMES.includes(name) ||
    (nested && (name === "CLAUDECODE" || name === "CLAUDE_PID" || name.startsWith("CLAUDE_CODE_")));
  return Object.fromEntries(
    Object.entries(env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined && !dropped(entry[0].toUpperCase()),
    ),
  );
}
