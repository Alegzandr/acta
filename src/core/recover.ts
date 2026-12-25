/**
 * When the database is there and cannot be read (ADR 0006): it is set aside,
 * never deleted, and a new one or a snapshot takes its place. Only when the
 * user asks.
 */
import fs from "node:fs";
import path from "node:path";
import { checkWhole, connect, DB_FILE, type OpenConfig, removeDatabase, withInitLock } from "./db.ts";
import { ActaError } from "./error.ts";
import { makePrivate } from "./fsutil.ts";
import { isBusy, isOpen, sessionLive } from "./in-use.ts";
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

/** An agent's session would go on writing in the file set aside. */
function refuseInUse({ dir, keys }: OpenConfig): void {
  let key: Key;
  try {
    key = findKey(dir, keys).key;
  } catch {
    // Without the key nobody opens it any more.
    return;
  }
  if (sessionLive(dir, key) || isOpen(path.join(dir, DB_FILE), key)) throw inUse();
}
const inUse = () => new ActaError("disk", "the data is in use", { problem: "busy" });

/**
 * Sets the unreadable database aside as `name`, puts `ready` in its place, if
 * given, and opens what is there. A failure puts the old one back.
 */
function startBeside(config: OpenConfig, name: string, ready?: string): Store {
  const { dir, keys } = config;
  const file = path.join(dir, DB_FILE);
  const kept = path.join(dir, name);
  // A rename replaces the file it finds on Unix.
  if (fs.existsSync(kept)) throw new Error("there is a file of that name");
  let replaced = false;
  try {
    // Under the lock nobody opens the database meanwhile.
    withInitLock(dir, () => {
      refuseInUse(config);
      moveDatabase(file, kept);
      if (!ready) return;
      fs.renameSync(ready, file);
      replaced = true;
    });
    // The data of an earlier Acta is not brought over again.
    return Store.open({ dir, keys });
  } catch (error) {
    if (replaced) dropDatabase(file);
    if (!fs.existsSync(file)) moveDatabase(kept, file);
    throw isBusy(error) ? inUse() : error;
  }
}

function dropDatabase(file: string): void {
  try {
    removeDatabase(file);
  } catch {
    // Held by another program: the old one stays under the name it was kept as.
  }
}

/** A new, empty store beside the unreadable one, kept as `name`. */
export const startEmpty = (config: OpenConfig, name: string): Store => startBeside(config, name);

/** The copy of a snapshot, until it takes the place of the database. */
export const RESTORING_FILE = "acta.restoring.db";

/** The store as `snapshot` has it, beside the unreadable one, kept as `name`. */
export function startFromSnapshot(config: OpenConfig, name: string, snapshot: Snapshot): Store {
  // Whole on the disk before the old one moves.
  const ready = path.join(config.dir, RESTORING_FILE);
  try {
    fs.copyFileSync(snapshot.path, ready);
    makePrivate(ready);
    if (!isWhole(ready, findKey(config.dir, config.keys).key)) throw new ActaError("disk", "the copy is damaged");
    return startBeside(config, name, ready);
  } finally {
    dropDatabase(ready);
  }
}
