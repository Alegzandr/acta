/**
 * What is left of a ChatGPT plan (ADR 0022): Codex gives it to whoever drives
 * its own server, by its documented `account/rateLimits/read`. Codex asks
 * OpenAI, Acta reads no file or token of its. Gemini says it for a person only.
 */
import { spawn } from "node:child_process";
import { command } from "../claude/launch.ts";
import { type AgentProgram, freshPath, resolveAgent } from "../claude/program.ts";
import type { Usage, UsageWindow } from "../claude/usage.ts";
import { killTree } from "../git/run.ts";

const ASK_MS = 20_000;
const OUTPUT_MAX = 1 << 20;
const LIMITS = 2;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

/** The two windows that Acta shows, by their length: which one comes first is Codex's own affair. */
export function codexUsage(result: unknown, now = Date.now()): Usage | null {
  const limits = isObject(result) && isObject(result.rateLimits) ? result.rateLimits : {};
  const window = (minutes: number): UsageWindow | null => {
    const found = [limits.primary, limits.secondary].find(
      (one): one is Record<string, unknown> => isObject(one) && one.windowDurationMins === minutes,
    );
    const { usedPercent: used, resetsAt } = found ?? {};
    if (typeof used !== "number" || typeof resetsAt !== "number") return null;
    return { used: Math.min(100, Math.max(0, used)), resets_at: resetsAt };
  };
  const windows = { five_hour: window(300), seven_day: window(10_080) };
  return windows.five_hour || windows.seven_day ? { ...windows, observed_at: now } : null;
}

/** Null when it is not signed in to a plan, or gives no answer. */
export async function askCodexUsage(version: string, env: Record<string, string>): Promise<Usage | null> {
  const PATH = await freshPath();
  const program = await resolveAgent("codex", PATH);
  // Windows names it `Path`: one of the two must not hide the other.
  const others = Object.fromEntries(Object.entries(env).filter(([name]) => name.toUpperCase() !== "PATH"));
  return program && codexUsage(await ask(program, version, { ...others, PATH }));
}

function ask(program: AgentProgram, version: string, env: Record<string, string>): Promise<unknown> {
  const started = command(program, ["app-server"]);
  if (!started) return Promise.resolve(null);
  return new Promise((resolve) => {
    const child = spawn(started.program, [started.args].flat(), {
      ...{ env, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] },
      windowsVerbatimArguments: typeof started.args === "string",
      // A group of its own, to be ended whole.
      detached: process.platform !== "win32",
    });
    const end = (result: unknown) => {
      clearTimeout(late);
      if (child.pid !== undefined && child.exitCode === null) killTree(child.pid);
      resolve(result);
    };
    const late = setTimeout(end, ASK_MS, null);
    const say = (message: object) => child.stdin?.write(`${JSON.stringify(message)}\n`);
    let read = "";
    child.on("error", () => end(null));
    child.on("close", () => end(null));
    child.stdin?.on("error", () => {});
    child.stdout?.setEncoding("utf8").on("data", (text: string) => {
      read += text;
      if (read.length > OUTPUT_MAX) return end(null);
      const lines = read.split("\n");
      read = lines.pop() ?? "";
      for (const line of lines) {
        const message = parsed(line);
        if (message?.id === LIMITS) return end(message.result ?? null);
      }
    });
    say({ id: 1, method: "initialize", params: { clientInfo: { name: "acta", title: "Acta", version } } });
    say({ method: "initialized" });
    say({ id: LIMITS, method: "account/rateLimits/read" });
  });
}

function parsed(line: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(line);
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}
