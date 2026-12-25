/**
 * Path identity of working folders (ADR 0008). A folder is stored as an
 * absolute canonical path: links resolved, no trailing separator, no `\\?\`
 * prefix, drive letter in upper case. Two paths are the same folder when their
 * stored forms are equal, without case on Windows and macOS. All but
 * `canonical` is pure text, so every OS's rules are tested on any host.
 */
import fs from "node:fs";
import { currentOs, type Os } from "./paths.ts";

const isSeparator = (os: Os, c: string | undefined) => c === "/" || (os === "windows" && c === "\\");

/** The stored form of an existing folder on this machine. Throws when it is not one. */
export function canonical(folder: string): string {
  const resolved = fs.realpathSync.native(folder);
  if (!fs.statSync(resolved).isDirectory()) throw new Error("not a folder");
  return normalize(currentOs, resolved);
}

/** The textual part of `canonical`, for a path that is already resolved. */
export function normalize(os: Os, path: string): string {
  let p = path;
  if (os === "windows") {
    p = p.replace(/^\\\\\?\\UNC\\/, "\\\\").replace(/^\\\\\?\\/, "");
    p = p.replace(/^[a-z]:/, (drive) => drive.toUpperCase());
  }
  // What keeps its trailing separator: `C:\` or `/`.
  const drive = os === "windows" && /^.:[\\/]/.test(p);
  const root = drive ? 3 : isSeparator(os, p[0]) ? 1 : 0;
  let end = p.length;
  while (end > root && isSeparator(os, p[end - 1])) end--;
  return p.slice(0, end);
}

/** The stored form of any directory: resolved while it exists, as text once it is gone. */
export function storedForm(dir: string): string {
  try {
    return canonical(dir);
  } catch {
    return normalize(currentOs, dir);
  }
}

/** What two stored paths are compared by. */
export function key(os: Os, stored: string): string {
  if (os === "linux") return stored;
  return (os === "windows" ? stored.replaceAll("/", "\\") : stored).toLowerCase();
}

export const same = (os: Os, a: string, b: string) => key(os, a) === key(os, b);

/**
 * How deep `folder` is (its number of components) when `dir` is it or lies
 * inside it, so that the deepest attached folder can win; else null.
 */
export function contains(os: Os, folder: string, dir: string): number | null {
  const f = key(os, folder);
  const d = key(os, dir);
  const separator = os === "windows" ? "\\" : "/";
  const inside = d === f || d.startsWith(f.endsWith(separator) ? f : f + separator);
  return inside ? f.split(separator).filter(Boolean).length : null;
}

/**
 * Whether a path from somewhere else (an import) may be looked at on this
 * machine: a Windows drive path or a Unix absolute one. Whatever can name
 * another computer (`\\server`, `//server`, `/net/<host>`, `/Network/`, a
 * device) is refused on every OS: on Windows, asking whether it exists is
 * enough to send the user's credentials there. So is one that goes round by
 * `..`, `.` or an empty name, which no stored path has, or by another name of
 * the root (`/proc/self/root`, `/System/Volumes/Data`).
 */
export function isProbeSafe(path: string): boolean {
  if (path.includes("\0") || /[\\/]\.{0,2}[\\/]|[\\/]\.{1,2}$/.test(path)) return false;
  if (/^[a-z]:[\\/]/i.test(path)) return true;
  return /^\/(?![\\/])/.test(path) && !/^\/(net|network|\?\?|proc|system\/volumes)([\\/]|$)/i.test(path);
}
