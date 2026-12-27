/**
 * Where Claude Code starts and with what (ADR 0002 point 3, ADR 0008, ADR
 * 0011 section 1): the page's active folder is the working directory, the
 * others it sees are `--add-dir`, its focus travels in `ACTA_*` variables.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Provider } from "../../shared/providers.ts";
import type { Store } from "../store/store.ts";
import type { AgentProgram } from "./program.ts";

/** What to run. `args` is a string when it is a command line as it stands (Windows). */
export interface LaunchSpec {
  program: string;
  args: string[] | string;
  cwd: string;
  env: Record<string, string>;
}

/** Short ids of the page: `P-1`, `E-2`, `T-3`. */
export interface Focus {
  project: string;
  epic?: string;
  topic?: string;
}

export interface Conversation {
  id: string;
  resume: boolean;
}

export interface ClaudeOptions {
  focus: Focus;
  addDirs?: string[];
  /** Acta's plugin: its tools and hooks, whether or not `acta setup` ran. */
  pluginDir?: string | null;
  /** The page's commit rules (ADR 0011, addendum 2026-11-23). */
  settings?: string | null;
  conversation?: Conversation;
  /** For one that is resumed (`resume-model.ts`). A new one takes the user's own. */
  model?: string | null;
  /** Names this terminal, so its presence row is found again. */
  token?: string;
  /** Its number on the page, "Claude 2". */
  instance?: number;
  /** What it starts on, such as `/acta:triage`. */
  prompt?: string | null;
}

export interface AgentLaunch {
  spec: LaunchSpec;
  /** Folders whose name `cmd.exe` would interpret. */
  leftOut: string[];
  /** The commit rules could not be passed: they do not hold for this session. */
  settingsLeftOut: boolean;
}

/** Characters `cmd.exe` interprets even in quotes, with no way to escape them. */
const cmdSafe = (text: string) => !/["%!^&|<>\r\n]/.test(text);

/** Backslashes before the closing quote are doubled, or `"D:\"` would swallow the next word. */
const quoted = (word: string) => `"${word}${/\\*$/.exec(word)?.[0] ?? ""}"`;

const UUID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i;
export const isUuid = (text: string) => UUID.test(text);

/** The program as it is started, or null for a shim that cannot be named to `cmd.exe`. */
export function command(program: AgentProgram, args: string[]): Pick<LaunchSpec, "program" | "args"> | null {
  switch (program.kind) {
    case "exe":
      return { program: program.path, args };
    case "shim": {
      if (!cmdSafe(program.path)) return null;
      const line = [program.path, ...args].map(quoted).join(" ");
      return { program: program.comspec, args: `/d /s /c "${line}"` };
    }
    case "shell":
      // The arguments stay words of their own: the shell never parses them.
      return { program: program.path, args: ["-l", "-i", "-c", `exec ${program.name} "$@"`, program.name, ...args] };
  }
}

/** What tells the agent's own `acta` which page and terminal it belongs to. */
export function sessionEnv({ focus, token, instance }: Pick<ClaudeOptions, "focus" | "token" | "instance">) {
  const env: Record<string, string> = { ACTA_TERMINAL: "1", ACTA_PROJECT: focus.project };
  if (token) env.ACTA_LAUNCH = token;
  if (instance) env.ACTA_INSTANCE = String(instance);
  if (focus.epic) env.ACTA_EPIC = focus.epic;
  if (focus.topic) env.ACTA_TOPIC = focus.topic;
  return env;
}

/** Whether a word reaches the program as it is written. */
export const canPass = (program: AgentProgram, word: string) => program.kind !== "shim" || cmdSafe(word);

export function claudeLaunch(program: AgentProgram, cwd: string, options: ClaudeOptions): AgentLaunch | null {
  const usable = (word: string) => canPass(program, word);
  const { focus, addDirs = [], pluginDir, settings, conversation, model, token, instance, prompt } = options;
  const args = addDirs.filter(usable).flatMap((dir) => ["--add-dir", dir]);
  if (pluginDir && usable(pluginDir)) args.push("--plugin-dir", pluginDir);
  if (settings && usable(settings)) args.push("--settings", settings);
  if (conversation && isUuid(conversation.id)) {
    args.push(conversation.resume ? "--resume" : "--session-id", conversation.id);
    if (conversation.resume && model && usable(model)) args.push("--model", model);
  }
  // A word that starts with a dash would be an option.
  if (prompt && usable(prompt) && !prompt.startsWith("-")) args.push(prompt);

  const started = command(program, args);
  if (!started) return null;
  return {
    spec: { ...started, cwd, env: sessionEnv({ focus, token, instance }) },
    leftOut: addDirs.filter((dir) => !usable(dir)),
    settingsLeftOut: Boolean(settings && !usable(settings)),
  };
}

/** An agent of no project: as the user starts it, with nothing of Acta's. */
export function plainLaunch(program: AgentProgram, cwd = os.homedir()): LaunchSpec | null {
  const started = command(program, []);
  return started && { ...started, cwd, env: {} };
}

// ---- folders ----

/** A folder the page sees, in list order. */
export interface PlanFolder {
  path: string;
  /** The page's own, never left out as another checkout. */
  own: boolean;
  active: boolean;
}

export interface FolderPlan {
  /** The active folder, null when there is none or it was not found. */
  cwd: string | null;
  addDirs: string[];
  notFound: string[];
  /** Inherited folders that are another checkout of the active one's repository. */
  otherCheckouts: string[];
}

const isDirectory = (dir: string) =>
  fs.stat(dir).then(
    (stat) => stat.isDirectory(),
    () => false,
  );
const real = (file: string) => fs.realpath(file).catch(() => file);
const read = (file: string) => fs.readFile(file, "utf8").catch(() => null);

/** The checkout a folder is in, from git's files: its root, and what its worktrees share. */
async function checkout(dir: string): Promise<{ root: string; shared: string } | null> {
  for (let root = dir; ; root = path.dirname(root)) {
    const dot = path.join(root, ".git");
    const stat = await fs.stat(dot).catch(() => null);
    if (stat?.isDirectory()) return { root: await real(root), shared: await real(dot) };
    if (stat) {
      const target = /^gitdir:\s*(.+?)\s*$/m.exec((await read(dot)) ?? "")?.[1];
      if (!target) return null;
      const gitDir = path.resolve(root, target);
      const common = (await read(path.join(gitDir, "commondir")))?.trim();
      return { root: await real(root), shared: await real(common ? path.resolve(gitDir, common) : gitDir) };
    }
    if (path.dirname(root) === root) return null;
  }
}

/** `folders` holds each folder once. */
export async function planFolders(folders: PlanFolder[]): Promise<FolderPlan> {
  const active = folders.find((folder) => folder.active);
  const plan: FolderPlan = { cwd: null, addDirs: [], notFound: [], otherCheckouts: [] };
  if (active) {
    if (await isDirectory(active.path)) plan.cwd = active.path;
    else plan.notFound.push(active.path);
  }
  const main = plan.cwd ? await checkout(plan.cwd) : null;
  for (const folder of folders) {
    if (folder === active) continue;
    if (!(await isDirectory(folder.path))) {
      plan.notFound.push(folder.path);
      continue;
    }
    const other = main && !folder.own ? await checkout(folder.path) : null;
    const twin = main && other && other.shared === main.shared && other.root !== main.root;
    (twin ? plan.otherCheckouts : plan.addDirs).push(folder.path);
  }
  return plan;
}

// ---- conversations ----

export function claudeConfigDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");
}

/**
 * Claude Code's directory for a working directory: all but ASCII letters and
 * digits become `-`. It hashes names over 200 characters, which Acta does not.
 */
export function projectDirName(cwd: string): string | null {
  const name = cwd.replace(/[^a-z\d]/gi, "-");
  return name && name.length <= 200 ? name : null;
}

/** Resuming a transcript that is gone, or another folder's, ends at once: only existence is checked. */
export async function transcriptExists(configDir: string, cwd: string, id: string): Promise<boolean> {
  const name = projectDirName(cwd);
  if (!name || !isUuid(id)) return false;
  const stat = await fs.stat(path.join(configDir, "projects", name, `${id}.jsonl`)).catch(() => null);
  return stat?.isFile() ?? false;
}

/** The page's last conversation with each agent: a value of this installation, never exported. */
export const conversationKey = (page: string, agent: Provider = "claude") =>
  agent === "claude" ? `terminal.conversation.${page}` : `terminal.conversation.${agent}.${page}`;

export const keepConversation = (store: Store, page: string, id: string, agent: Provider = "claude") =>
  store.setLocalValue(conversationKey(page, agent), id);

/** The page's last conversation while Claude Code still has it, else a new one, kept as the page's. */
export async function pageConversation(
  store: Store,
  page: string,
  cwd: string,
  { alwaysNew, configDir }: { alwaysNew: boolean; configDir: string },
): Promise<Conversation> {
  const last = store.localValue(conversationKey(page));
  if (last && !alwaysNew && (await transcriptExists(configDir, cwd, last))) return { id: last, resume: true };
  const id = randomUUID();
  keepConversation(store, page, id);
  return { id, resume: false };
}
