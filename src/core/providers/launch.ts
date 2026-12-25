/**
 * How Codex and Gemini start on a page (ADR 0022): in its active folder, with
 * the other folders it sees, its last conversation, and `ACTA_*` for its focus,
 * as Claude Code does (`../claude/launch.ts`). Neither lets Acta choose a new
 * conversation's id: presence tells it once the session has begun.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  type AgentLaunch,
  type ClaudeOptions,
  canPass,
  command,
  conversationKey,
  isUuid,
  sessionEnv,
} from "../claude/launch.ts";
import type { AgentProgram } from "../claude/program.ts";
import type { Store } from "../store/store.ts";
import type { Other } from "./plugin.ts";

export interface OtherOptions extends Pick<ClaudeOptions, "focus" | "addDirs" | "token" | "instance" | "prompt"> {
  /** The conversation to go on with; null starts one. */
  resume: string | null;
}

/** Both keep one server for all their sessions unless told not to: it would have another session's variables. */
const ALONE: Record<Other, string> = { codex: "--no-daemon", gemini: "--no-server" };

export function otherLaunch(
  agent: Other,
  program: AgentProgram,
  cwd: string,
  options: OtherOptions,
): AgentLaunch | null {
  const { addDirs = [], resume, prompt } = options;
  const usable = (word: string) => canPass(program, word);
  const args = resume !== null && agent === "codex" ? ["resume", resume, ALONE.codex] : [ALONE[agent]];
  for (const dir of addDirs.filter(usable)) args.push("--add-dir", dir);
  if (resume !== null && agent === "gemini") args.push("--conversation", resume);
  // A word that starts with a dash would be an option.
  if (prompt && usable(prompt) && !prompt.startsWith("-")) args.push(...(agent === "gemini" ? ["-i"] : []), prompt);
  const started = command(program, args);
  if (!started) return null;
  return {
    spec: { ...started, cwd, env: { ...sessionEnv(options), ACTA_AGENT: agent } },
    leftOut: addDirs.filter((dir) => !usable(dir)),
    settingsLeftOut: false,
  };
}

// ---- conversations ----

export const homeOf = (agent: Other, env: NodeJS.ProcessEnv = process.env): string =>
  agent === "codex"
    ? env.CODEX_HOME || path.join(os.homedir(), ".codex")
    : path.join(os.homedir(), ".gemini", "antigravity-cli");

const DAY_MS = 86_400_000;

/** Codex files a conversation under the local day it began, which its id tells. */
function codexDays(id: string): string[] {
  const began = Number.parseInt(id.replaceAll("-", "").slice(0, 12), 16);
  return [0, -1, 1].map((days) => new Date(began + days * DAY_MS).toISOString().slice(0, 10).replaceAll("-", path.sep));
}

/** Going on with a conversation that is gone ends at once: only existence is checked. */
export async function conversationExists(agent: Other, home: string, id: string): Promise<boolean> {
  if (!isUuid(id)) return false;
  if (agent === "gemini") {
    const stat = await fs.stat(path.join(home, "conversations", `${id}.db`)).catch(() => null);
    return stat?.isFile() ?? false;
  }
  // Only the ids that carry their time can be found without reading every folder.
  if (id[14] !== "7") return false;
  for (const day of codexDays(id)) {
    const files = await fs.readdir(path.join(home, "sessions", day)).catch(() => [] as string[]);
    if (files.some((file) => file.startsWith("rollout-") && file.includes(id))) return true;
  }
  return false;
}

/** The page's last conversation with this agent, while it still has it. */
export async function lastConversation(
  store: Store,
  { agent, page, home }: { agent: Other; page: string; home: string },
): Promise<string | null> {
  const last = store.localValue(conversationKey(page, agent));
  return last && (await conversationExists(agent, home, last)) ? last : null;
}

// ---- what a session starts on ----

/** Claude Code's `/acta:triage go`, as each of the others is asked for it. */
export function promptFor(agent: "claude" | Other, prompt: string | null): string | null {
  const [, skill, rest = ""] = /^\/acta:([\w-]+)(?:\s+(.*))?$/s.exec(prompt ?? "") ?? [];
  if (agent === "claude" || !skill) return prompt;
  if (agent === "codex") return `$acta:${skill}${rest && ` ${rest}`}`;
  return `Use the ${skill} skill of the acta plugin${rest && `, with: ${rest}`}.`;
}
