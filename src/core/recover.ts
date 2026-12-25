/**
 * When the database is there and cannot be read (ADR 0006): it is set aside,
 * never deleted, and a new one or a snapshot takes its place. Only when the
 * user asks.
 */
import fs from "node:fs";
import path from "node:path";
import { checkWhole, connect, DB_FILE, type OpenConfig, removeDatabase, withInitLock } from "./db.ts";
import { makePrivate } from "./fsutil.ts";
import { findKey, type Key } from "./keys.ts";
import { listSnapshots, type Snapshot } from "./snapshots.ts";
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

/** The newest snapshot that opens and is whole, when the key is still there. */
export function readableSnapshot({ dir, keys }: OpenConfig): Snapshot | null {
  try {
    const { key } = findKey(dir, keys);
    return listSnapshots(dir).find(({ path: file }) => isWhole(file, key)) ?? null;
  } catch {
    return null;
  }
}

function isWhole(file: string, key: Key): boolean {
  try {
    const db = connect(file, key, { readonly: true });
    try {
      checkWhole(db);
      return true;
    } finally {
      db.close();
    }
  } catch {
    return false;
  }
}

/**
 * Sets the unreadable database aside as `name`, lets `fill` put another in its
 * place, if any, and opens what is there. A failure puts the old one back.
 */
function startBeside({ dir, keys }: OpenConfig, name: string, fill?: (file: string) => void): Store {
  const file = path.join(dir, DB_FILE);
  const kept = path.join(dir, name);
  // A rename replaces the file it finds on Unix.
  if (fs.existsSync(kept)) throw new Error("there is a file of that name");
  let filled = false;
  try {
    withInitLock(dir, () => {
      moveDatabase(file, kept);
      if (!fill) return;
      filled = true;
      fill(file);
    });
    // The data of an earlier Acta is not brought over again.
    return Store.open({ dir, keys });
  } catch (error) {
    if (filled) removeDatabase(file);
    if (!fs.existsSync(file)) moveDatabase(kept, file);
    throw error;
  }
}

/** A new, empty store beside the unreadable one, kept as `name`. */
export const startEmpty = (config: OpenConfig, name: string): Store => startBeside(config, name);

/** The store as `snapshot` has it, beside the unreadable one, kept as `name`. */
export const startFromSnapshot = (config: OpenConfig, name: string, snapshot: Snapshot): Store =>
  startBeside(config, name, (file) => {
    fs.copyFileSync(snapshot.path, file);
    makePrivate(file);
  });
