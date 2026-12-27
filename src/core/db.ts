/**
 * Opening the encrypted database (ADR 0003): the open protocol, the pragmas of
 * each connection, the migration ladder with its snapshot, and the first
 * start's import of an earlier Acta's data.
 */
import fs from "node:fs";
import path from "node:path";
import type { Database } from "better-sqlite3";
import { copyFrom } from "./copy.ts";
import { ActaError } from "./error.ts";
import { createPrivateDir, makePrivate } from "./fsutil.ts";
import { findKey, type Key, type KeyStore, keyForNewDatabase } from "./keys.ts";
import { importLegacy, type LegacySource } from "./legacy.ts";
import { loadNative } from "./native.ts";
import { MIGRATIONS } from "./schema.ts";
import { takeSnapshot } from "./snapshots.ts";

export const DB_FILE = "acta.db";
const LOCK_FILE = "acta.init.lock";
export const BUSY_TIMEOUT_MS = 5000;
/** The WAL is truncated back to this size after a checkpoint. */
const JOURNAL_SIZE_LIMIT = 4 * 1024 * 1024;
/** Page cache in KiB, a cap filled only as pages are read (ADR 0003). */
const PAGE_CACHE_KIB = 16_384;

type Sqlite = typeof import("better-sqlite3");

export interface ConnectOptions {
  readonly?: boolean;
  create?: boolean;
  /** Fails with `SQLITE_BUSY` at once while any other connection, of any process, has the file open. */
  alone?: boolean;
}

/** What SQLite says of a file it cannot make sense of: another key, or damage. */
export const saysDamaged = (kind: unknown): boolean => /^SQLITE_(NOTADB|CORRUPT)/.test(String(kind));

const unreadable = () => new ActaError("key_wrong", "the key does not open the database (wrong key or damaged file)");

/** Reads the whole file, and throws `key_wrong` at the first damage. */
export function checkWhole(db: Database): void {
  let found: unknown;
  try {
    found = db.pragma("quick_check(1)", { simple: true });
  } catch (error) {
    if (!saysDamaged((error as { code?: string }).code)) throw error;
  }
  if (found !== "ok") throw unreadable();
}

/** One connection with a raw key. A key that does not fit is `key_wrong`. */
export function connect(file: string, key: Key, options: ConnectOptions = {}): Database {
  const SqliteDatabase = loadNative<Sqlite>("better-sqlite3-multiple-ciphers");
  const db = new SqliteDatabase(file, {
    readonly: options.readonly ?? false,
    fileMustExist: !options.create,
    timeout: options.alone ? 0 : BUSY_TIMEOUT_MS,
  });
  try {
    // SQLCipher 4's format, the one the Rust app wrote. The raw key skips
    // PBKDF2 and must come before anything that touches the file.
    db.pragma("cipher = 'sqlcipher'");
    db.pragma("legacy = 4");
    db.pragma(`key = "x'${key.toHex()}'"`);
    // Set before the first read, which then takes the file for itself.
    if (options.alone) db.pragma("locking_mode = EXCLUSIVE");
    db.prepare("SELECT count(*) FROM sqlite_master").get();
  } catch (error) {
    db.close();
    throw saysDamaged((error as { code?: string }).code) ? unreadable() : error;
  }
  if (!options.readonly) {
    if (options.create && db.pragma("page_count", { simple: true }) === 0) {
      db.pragma("auto_vacuum = INCREMENTAL");
    }
    db.pragma("journal_mode = WAL");
    db.pragma("synchronous = NORMAL");
    db.pragma("foreign_keys = ON");
    db.pragma(`journal_size_limit = ${JOURNAL_SIZE_LIMIT}`);
    db.pragma(`cache_size = -${PAGE_CACHE_KIB}`);
  }
  return db;
}

/**
 * Serialises first starts, migrations and restores between processes. Node has
 * no file lock, so an exclusive transaction on an empty SQLite file stands in:
 * the system releases it if the process dies.
 */
export function withInitLock<T>(dir: string, action: () => T, timeout = 60_000): T {
  const SqliteDatabase = loadNative<Sqlite>("better-sqlite3-multiple-ciphers");
  const file = path.join(dir, LOCK_FILE);
  const lock = new SqliteDatabase(file, { timeout });
  try {
    lock.exec("BEGIN EXCLUSIVE");
    return action();
  } finally {
    lock.close();
  }
}

export const userVersion = (db: Database) => db.pragma("user_version", { simple: true }) as number;

/**
 * Runs the ladder. A database that is behind is copied to a snapshot first; if
 * a step fails, that snapshot is restored. One ahead of this build is left
 * alone. The caller holds the init lock.
 */
export function migrate(db: Database, dir: string, key: Key, steps = MIGRATIONS): void {
  const start = userVersion(db);
  if (start >= steps.length) return;
  const snapshot = start > 0 ? takeSnapshot(db, dir, "migration") : null;
  try {
    steps.forEach((sql, i) => {
      db.transaction(() => {
        if (userVersion(db) > i) return;
        db.exec(sql);
        db.pragma(`user_version = ${i + 1}`);
      }).immediate();
    });
  } catch (error) {
    const kind = (error as { code?: string }).code ?? "failed";
    if (snapshot && !kind.startsWith("SQLITE_BUSY")) copyFrom(db, snapshot.path, key);
    throw new ActaError("migration_failed", `database upgrade failed (${kind})`, {}, { cause: error });
  }
}

export interface OpenConfig {
  dir: string;
  keys: KeyStore[];
  /** Data of Acta 0.7 or earlier to bring over when `dir` has no database. */
  legacy?: LegacySource;
  /** Looks for damage in the whole file first: opening it alone reads little of it. */
  whole?: boolean;
}

export interface Opened {
  db: Database;
  key: Key;
  dir: string;
  outcome: "existing" | "created" | "imported";
}

/**
 * | database | key | result |
 * |---|---|---|
 * | absent, earlier data found | | new key, new database, data copied in |
 * | absent | absent | new key, stored, read back, then the database |
 * | absent | present | the database, with that key |
 * | present | absent | `key_missing`, nothing touched |
 * | present | does not decrypt | `key_wrong`, nothing touched |
 */
export function openDatabase(config: OpenConfig): Opened {
  const { dir, keys } = config;
  createPrivateDir(dir);
  return withInitLock(dir, () => {
    const file = path.join(dir, DB_FILE);
    if (fs.existsSync(file)) {
      const { key } = findKey(dir, keys);
      const db = connect(file, key);
      return closing(db, () => {
        if (config.whole) checkWhole(db);
        migrate(db, dir, key);
        return { db, key, dir, outcome: "existing" };
      });
    }
    const imports = config.legacy && fs.existsSync(path.join(config.legacy.dir, DB_FILE));
    const key = keyForNewDatabase(dir, keys);
    if (imports && config.legacy) {
      // Built under another name: a failure leaves no half-filled database, nor the room it took.
      const partial = path.join(dir, "import.partial.db");
      removeDatabase(partial);
      try {
        importLegacy(config.legacy, dir, partial, key);
        fs.renameSync(partial, file);
      } catch (error) {
        try {
          removeDatabase(partial);
        } catch {
          // The next import removes it. What stopped this one is what to report.
        }
        throw error;
      }
    }
    const db = connect(file, key, { create: !imports });
    return closing(db, () => {
      for (const suffix of ["", "-wal", "-shm"]) makePrivate(file + suffix);
      migrate(db, dir, key);
      return { db, key, dir, outcome: imports ? "imported" : "created" };
    });
  });
}

/** What `action` gives; the connection is closed if it fails. */
export function closing<T>(db: Database, action: () => T): T {
  try {
    return action();
  } catch (error) {
    db.close();
    throw saysDamaged((error as { code?: string }).code) ? unreadable() : error;
  }
}

export function removeDatabase(file: string): void {
  for (const suffix of ["", "-wal", "-shm", "-journal"]) fs.rmSync(file + suffix, { force: true });
}
