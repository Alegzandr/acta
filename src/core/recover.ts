/**
 * When the database is there and cannot be read (ADR 0006): it is set aside,
 * never deleted, and a new one takes its place. Only when the user asks.
 */
import fs from "node:fs";
import path from "node:path";
import { DB_FILE, type OpenConfig, withInitLock } from "./db.ts";
import { Store } from "./store/store.ts";
import { fileStamp } from "./time.ts";

/** `acta.unreadable-2026-11-21-063012.db`, in UTC. */
export function unreadableName(at: number): string {
  const s = fileStamp(at);
  return `acta.unreadable-${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}-${s.slice(9, 15)}.db`;
}
export const isUnreadable = (name: string) => /^acta\.unreadable-[\d-]+\.db$/.test(name);

const JOURNALS = ["", "-wal", "-shm"];

function moveDatabase(from: string, to: string): void {
  for (const suffix of JOURNALS) {
    if (fs.existsSync(from + suffix)) fs.renameSync(from + suffix, to + suffix);
  }
}

/** A new, empty store beside the unreadable one, kept as `name`. A failure puts that one back. */
export function startEmpty(config: OpenConfig, name: string): Store {
  const file = path.join(config.dir, DB_FILE);
  const kept = path.join(config.dir, name);
  // A rename replaces the file it finds on Unix.
  if (fs.existsSync(kept)) throw new Error("there is a file of that name");
  try {
    withInitLock(config.dir, () => moveDatabase(file, kept));
    // Empty is empty: the data of an earlier Acta is not brought over again.
    return Store.open({ dir: config.dir, keys: config.keys });
  } catch (error) {
    if (!fs.existsSync(file)) moveDatabase(kept, file);
    throw error;
  }
}
