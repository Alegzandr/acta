/**
 * `acta statusline`: Claude Code runs it with the session's state on stdin. It
 * keeps the plan's usage for the app and prints a short line, after the user's
 * own status line if they had one. No database and no key store: it runs often.
 */
import fs from "node:fs";
import path from "node:path";
import { originalStatusLine } from "../core/claude/status-line.ts";
import { limitsIn, readUsage, recordUsage, type Usage, usageText } from "../core/claude/usage.ts";
import { currentOs } from "../core/paths.ts";
import { runWithin } from "../core/process.ts";
import { type Cli, readInput } from "./cli.ts";

const INPUT_BYTES = 1 << 20;
const ORIGINAL_MS = 5_000;
/** Set for the user's command: an `acta statusline` that it runs does not run it again. */
const NESTED = "ACTA_STATUSLINE_NESTED";

export async function statusLine({ dataDir, print }: Cli): Promise<void> {
  const input = await readInput(INPUT_BYTES);
  print(await lineFor(input, dataDir()));
}

export async function lineFor(input: string, dataDir: string, env = process.env, now = Date.now()): Promise<string> {
  // First: Claude Code stops a status line that a newer one overtakes.
  const usage = usageSeen(input, dataDir, now);
  const command = env[NESTED] === "1" ? null : originalStatusLine(dataDir);
  const original = command && (await runOriginal(command, input, env));
  const focus = [env.ACTA_TOPIC, env.ACTA_EPIC].find((id) => id && /^[TE]-\d{1,10}$/.test(id));
  const ours = [focus, usage && usageText(usage, now)].filter(Boolean).join(" · ");
  return joined(original?.trimEnd() ?? "", ours);
}

/** Ours goes at the end of the user's first line. */
export function joined(original: string, ours: string): string {
  if (!original || !ours) return original || ours;
  const [first, ...rest] = original.split("\n");
  return [`${first}  ${ours}`, ...rest].join("\n");
}

function usageSeen(input: string, dataDir: string, now: number): Usage | null {
  try {
    const seen = limitsIn(JSON.parse(input));
    if (seen) return recordUsage(dataDir, seen, now);
  } catch {
    // Not JSON, or not written: the last usage does.
  }
  return readUsage(dataDir);
}

/** As Claude Code runs a status line: by `sh`, and on Windows by Git Bash or else PowerShell. */
function shell(command: string, env: NodeJS.ProcessEnv): { program: string; args: string[] } {
  if (currentOs !== "windows") return { program: "/bin/sh", args: ["-c", command] };
  const bash = gitBash(env);
  return bash
    ? { program: bash, args: ["-c", command] }
    : { program: "powershell.exe", args: ["-NoProfile", "-NonInteractive", "-Command", command] };
}

/** The user's choice, then beside `git`, then where its installer puts it. */
function gitBash(env: NodeJS.ProcessEnv): string | undefined {
  const search = Object.entries(env).find(([name]) => name.toUpperCase() === "PATH")?.[1] ?? "";
  const beside = search
    .split(";")
    .filter((dir) => dir && fs.existsSync(path.join(dir, "git.exe")))
    .map((dir) => path.dirname(dir));
  const usual = [
    env.ProgramFiles,
    env["ProgramFiles(x86)"],
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, "Programs"),
  ]
    .filter((dir) => dir !== undefined && dir !== "")
    .map((dir) => path.join(dir as string, "Git"));
  const files = [...beside, ...usual].map((git) => path.join(git, "bin", "bash.exe"));
  return [env.CLAUDE_CODE_GIT_BASH_PATH, ...files].find((file) => file && fs.existsSync(file));
}

/** What it printed, even when it failed. Null when it did not start or took too long. */
async function runOriginal(command: string, input: string, env: NodeJS.ProcessEnv): Promise<string | null> {
  try {
    const ran = await runWithin(shell(command, env), { limit: ORIGINAL_MS, input, env: { ...env, [NESTED]: "1" } });
    return ran?.stdout ?? null;
  } catch {
    return null;
  }
}
