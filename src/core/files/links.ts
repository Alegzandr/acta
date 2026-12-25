import fs from "node:fs/promises";
import path from "node:path";
import { isProbeSafe } from "../folder-path.ts";

const HOPS = 40;

/**
 * Whether a path leads to this computer, each link on it read and none
 * followed: on Windows, following one to another computer is enough to send it
 * the user's credentials.
 */
export async function leadsHere(file: string, hops = HOPS): Promise<boolean> {
  if (hops === 0 || !isProbeSafe(file)) return false;
  const { root } = path.parse(file);
  const parts = file.slice(root.length).split(path.sep).filter(Boolean);
  let at = root;
  for (const [i, part] of parts.entries()) {
    const target = await fs.readlink(path.join(at, part)).catch(() => null);
    if (target !== null) return leadsHere(path.resolve(at, target, ...parts.slice(i + 1)), hops - 1);
    at = path.join(at, part);
  }
  return true;
}
