/**
 * The plan's usage (ADR 0005, amendment of 2026-11-21): the two rate limits
 * that Claude Code gives its status line. This is their only documented source:
 * nothing here calls a service, or reads a file or a token of Claude Code's.
 * `usage.json` holds the numbers and when they were seen, nothing else.
 */
import fs from "node:fs";
import path from "node:path";
import { createPrivateDir, writeNewPrivateFile } from "../fsutil.ts";

export const USAGE_FILE = "usage.json";
/** Numbers that did not change are not written again before this. */
const REPEAT_MS = 60_000;

export interface UsageWindow {
  /** 0 to 100. */
  used: number;
  /** In seconds. After it, the number says nothing of the current window. */
  resets_at: number;
}

export interface Windows {
  five_hour: UsageWindow | null;
  seven_day: UsageWindow | null;
}

export interface Usage extends Windows {
  observed_at: number;
}

type Json = Record<string, unknown> | undefined;

/** Null when it has none: only plans have limits, and only after a first answer. */
export function limitsIn(status: unknown): Windows | null {
  const limits = (status as Json)?.rate_limits as Json;
  const window = (name: string): UsageWindow | null => {
    const { used_percentage: used, resets_at } = (limits?.[name] ?? {}) as Record<string, unknown>;
    if (typeof used !== "number" || typeof resets_at !== "number") return null;
    return { used: Math.min(100, Math.max(0, used)), resets_at: Math.trunc(resets_at) };
  };
  const windows = { five_hour: window("five_hour"), seven_day: window("seven_day") };
  return windows.five_hour || windows.seven_day ? windows : null;
}

/** Null before any was seen. */
export function readUsage(dataDir: string): Usage | null {
  try {
    const { observed_at, ...windows } = JSON.parse(fs.readFileSync(path.join(dataDir, USAGE_FILE), "utf8"));
    return { observed_at, five_hour: windows.five_hour ?? null, seven_day: windows.seven_day ?? null };
  } catch {
    return null;
  }
}

/** A window that is not in `seen` keeps its last value. */
export function recordUsage(dataDir: string, seen: Windows, now = Date.now()): Usage {
  const old = readUsage(dataDir);
  const usage: Usage = {
    observed_at: now,
    five_hour: seen.five_hour ?? old?.five_hour ?? null,
    seven_day: seen.seven_day ?? old?.seven_day ?? null,
  };
  const same = old && JSON.stringify({ ...old, observed_at: now }) === JSON.stringify(usage);
  if (same && now - old.observed_at < REPEAT_MS) return old;
  createPrivateDir(dataDir);
  const file = path.join(dataDir, USAGE_FILE);
  const temporary = `${file}.${process.pid}.tmp`;
  fs.rmSync(temporary, { force: true });
  writeNewPrivateFile(temporary, JSON.stringify(usage));
  try {
    fs.renameSync(temporary, file);
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    throw error;
  }
  return usage;
}

export const isPast = ({ resets_at }: UsageWindow, now = Date.now()) => now >= resets_at * 1000;

/** `5h 42% · 7d 18%`, without the windows that ended. */
export function usageText({ five_hour, seven_day }: Windows, now = Date.now()): string {
  const part = (label: string, window: UsageWindow | null) =>
    window && !isPast(window, now) ? [`${label} ${Math.round(window.used)}%`] : [];
  return [...part("5h", five_hour), ...part("7d", seven_day)].join(" · ");
}
