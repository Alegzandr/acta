/** A stored name as the name of a real file, on every system. */
import path from "node:path";
import { currentOs } from "../core/paths.ts";

const NAME_BYTES = 200;
/** Under what the older Windows apps take. */
const PATH_MAX = 240;

const bytes = (text: string) => Buffer.byteLength(text);
const trimmed = (name: string) => name.trimStart().replace(/[. ]+$/, "");
/** Windows keeps these for its devices, whatever follows the first dot. */
const DEVICE = /^(?:CON|PRN|AUX|NUL|(?:COM|LPT)[1-9¹²³])$/i;

/**
 * What a system refuses becomes `_`, trailing dots and spaces go, a device's
 * name takes a `_` in front; at most `max` bytes, the extension kept.
 */
export function safeFileName(name: string, max = NAME_BYTES): string {
  let safe = trimmed(name.replace(/[/\\:*?"<>|\p{Cc}]/gu, "_")) || "file";
  if (DEVICE.test((safe.split(".")[0] as string).trimEnd())) safe = `_${safe}`;
  if (bytes(safe) <= max) return safe;
  const dot = safe.lastIndexOf(".");
  const extension = dot > 0 && bytes(safe.slice(dot)) <= 16 ? safe.slice(dot) : "";
  let stem = "";
  for (const char of safe.slice(0, safe.length - extension.length)) {
    if (bytes(stem + char + extension) > max) break;
    stem += char;
  }
  return (trimmed(stem) || "file") + extension;
}

/** The longest name a file may take in a folder of `root` with a name of 32 characters. */
export const nameBudget = (root: string, os = currentOs) =>
  os === "windows" ? Math.min(NAME_BYTES, Math.max(12, PATH_MAX - path.resolve(root).length - 34)) : NAME_BYTES;
