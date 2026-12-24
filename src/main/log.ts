/** The diagnostic log. Never a title, a path of the user's, or a value. */
import fs from "node:fs";
import path from "node:path";

const MAX_BYTES = 1024 * 1024;
let file: string | null = null;
let version = "";

export function startLog(target: string, appVersion: string): void {
  version = appVersion;
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const size = fs.statSync(target, { throwIfNoEntry: false })?.size ?? 0;
    if (size > MAX_BYTES) fs.renameSync(target, `${target}.1`);
    file = target;
  } catch {
    file = null;
  }
}

export function log(line: string): void {
  if (!file) return;
  try {
    fs.appendFileSync(file, `${new Date().toISOString()} [${version} pid ${process.pid}] ${line}\n`);
  } catch {
    // A full disk must not take the app down.
  }
}

/** The kind of an error, without its message: that can quote a path. */
export const errorKind = (error: unknown): string =>
  error instanceof Error ? String((error as { code?: unknown }).code ?? error.name) : "unknown";
