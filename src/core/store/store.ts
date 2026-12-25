/**
 * The open database shared by the app, the CLI and the MCP server.
 *
 * Each domain is a module of functions that take the `Store` first (records,
 * timeline, ...). A command is one `BEGIN IMMEDIATE` transaction: `write`
 * opens it, or a savepoint when a command runs inside another one's `write`.
 */
import type { Database, Statement } from "better-sqlite3";
import { copyFrom } from "../copy.ts";
import {
  BUSY_TIMEOUT_MS,
  checkWhole,
  closing,
  connect,
  migrate,
  type OpenConfig,
  type Opened,
  openDatabase,
  withInitLock,
} from "../db.ts";
import { ActaError, invalid } from "../error.ts";
import type { Key } from "../keys.ts";
import { SCHEMA_VERSION } from "../schema.ts";
import { dropOthers, listSnapshots, type Snapshot, type SnapshotKind, takeSnapshot } from "../snapshots.ts";

/** An import of 5,000 topics writes for 5 s: this leaves room for a slow disk. */
const IMPORT_TIMEOUT_MS = 120_000;

export type SqlValue = string | number | bigint | Buffer | null;

export class Store {
  readonly dir: string;
  readonly outcome: Opened["outcome"];
  readonly #db: Database;
  readonly #key: Key;
  readonly #statements = new Map<string, Statement>();
  /** Cleared for good once a newer Acta raised the minimum schema. */
  #writable: boolean;
  #dataVersion: number;
  #trial = false;

  static open(config: OpenConfig): Store {
    const opened = openDatabase(config);
    return closing(opened.db, () => new Store(opened));
  }

  private constructor(opened: Opened) {
    this.#db = opened.db;
    this.#key = opened.key;
    this.dir = opened.dir;
    this.outcome = opened.outcome;
    this.#dataVersion = this.dataVersion();
    this.#writable = this.#compatible();
  }

  close(): void {
    this.#db.close();
  }

  // ---- SQL, for the domain modules ----

  #prepare(sql: string): Statement {
    let statement = this.#statements.get(sql);
    if (!statement) {
      statement = this.#db.prepare(sql);
      this.#statements.set(sql, statement);
    }
    return statement;
  }

  all<Row>(sql: string, ...params: SqlValue[]): Row[] {
    return this.#prepare(sql).all(...params) as Row[];
  }

  get<Row>(sql: string, ...params: SqlValue[]): Row | undefined {
    return this.#prepare(sql).get(...params) as Row | undefined;
  }

  /** The first column of the first row. */
  value<T extends SqlValue>(sql: string, ...params: SqlValue[]): T | undefined {
    const row = this.get<Record<string, T>>(sql, ...params);
    return row && Object.values(row)[0];
  }

  /** Only inside `write`. Returns the new row's id and the rows changed. */
  run(sql: string, ...params: SqlValue[]): { id: number; changes: number } {
    if (!this.#db.inTransaction) throw new Error("a write outside a transaction");
    const result = this.#prepare(sql).run(...params);
    return { id: Number(result.lastInsertRowid), changes: result.changes };
  }

  /** Runs `action` in one write transaction; an error rolls all of it back. */
  write<T>(action: () => T): T {
    this.checkWritable();
    return this.#db
      .transaction(() => {
        // Again under the lock: a newer Acta may have committed meanwhile.
        this.checkWritable();
        return action();
      })
      .immediate();
  }

  /** Everything `action` reads is from one state, whatever other processes write meanwhile. */
  read<T>(action: () => T): T {
    return this.#db.transaction(action).deferred();
  }

  /** Runs `action` as `write` does and keeps nothing: it works on a read-only database too. */
  dryRun<T>(action: () => T): T {
    const kept: { result?: T } = {};
    const undo = new Error("dry run");
    this.#trial = true;
    try {
      this.#db
        .transaction(() => {
          kept.result = action();
          throw undo;
        })
        .immediate();
    } catch (error) {
      if (error !== undo) throw error;
    } finally {
      this.#trial = false;
    }
    return kept.result as T;
  }

  /** Inside a `dryRun`: large contents need not be written. */
  get trial(): boolean {
    return this.#trial;
  }

  /** Until the commit: rows that name each other may go in any order. Only inside `write`. */
  deferForeignKeys(): void {
    this.#db.pragma("defer_foreign_keys = ON");
  }

  /** While an import writes from a thread: a write here waits for its end rather than fail after 5 s. */
  waitForOthers(long: boolean): void {
    this.#db.pragma(`busy_timeout = ${long ? IMPORT_TIMEOUT_MS : BUSY_TIMEOUT_MS}`);
  }

  // ---- compatibility and changes (ADR 0003, 0004) ----

  get writable(): boolean {
    return this.#writable;
  }

  /** Changes when another connection, in any process, commits. */
  dataVersion(): number {
    return this.#db.pragma("data_version", { simple: true }) as number;
  }

  #compatible(): boolean {
    const min = this.value<string>("SELECT value FROM meta WHERE key = 'min_compatible_version'");
    return min === undefined || Number(min) <= SCHEMA_VERSION;
  }

  /** Refuses when a newer Acta upgraded the database. */
  checkWritable(): void {
    if (this.#trial) return;
    const version = this.dataVersion();
    if (this.#writable && version !== this.#dataVersion) {
      this.#dataVersion = version;
      this.#writable = this.#compatible();
    }
    if (!this.#writable) {
      throw new ActaError(
        "read_only",
        "the database was upgraded by a newer Acta; restart Acta, or the Claude Code session, to finish the update",
      );
    }
  }

  // ---- values of this installation, never exported ----

  localValue(key: string): string | null {
    return this.value<string>("SELECT value FROM meta WHERE key = ?", `local.${key}`) ?? null;
  }

  /** Those whose key starts with `prefix`, by the rest of the key. */
  localValues(prefix: string): Map<string, string> {
    const full = `local.${prefix}`;
    const rows = this.all<{ key: string; value: string }>(
      "SELECT key, value FROM meta WHERE substr(key, 1, ?) = ? ORDER BY key",
      [...full].length,
      full,
    );
    return new Map(rows.map((row) => [row.key.slice(full.length), row.value]));
  }

  setLocalValue(key: string, value: string | null): void {
    this.write(() => {
      if (value === null) this.run("DELETE FROM meta WHERE key = ?", `local.${key}`);
      else {
        this.run(
          "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
          `local.${key}`,
          value,
        );
      }
    });
  }

  /** `HMAC-SHA256(database key, label)`, the same in every process. */
  deriveSecret(label: string): Buffer {
    return this.#key.derive(label);
  }

  /** Another database of this data directory, under the same key. */
  openBeside<T>(open: (dir: string, key: Key) => T): T {
    return open(this.dir, this.#key);
  }

  // ---- snapshots (ADR 0006) ----

  snapshot(kind: SnapshotKind): Snapshot {
    return takeSnapshot(this.#db, this.dir, kind);
  }

  snapshots(): Snapshot[] {
    return listSnapshots(this.dir);
  }

  /**
   * One new snapshot in place of all the others, which hold what was purged since. They go only once the new one is
   * read whole: the data that stays is never without one. How many could not go.
   */
  renewSnapshots(): number {
    this.checkWritable();
    // The words of deleted rows stay in the search indexes until these are merged.
    const indexes = this.all<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND sql LIKE 'CREATE VIRTUAL TABLE%USING fts5%'",
    );
    for (const { name } of indexes) this.#db.exec(`INSERT INTO ${name} (${name}) VALUES ('optimize')`);
    const taken = this.snapshot("daily");
    const copy = connect(taken.path, this.#key, { readonly: true });
    try {
      checkWhole(copy);
    } finally {
      copy.close();
    }
    // A migration or a restore may be reading one of them.
    return withInitLock(this.dir, () => dropOthers(this.dir, taken));
  }

  /** After a purge: merges the search index of files and gives the free pages back to the disk. */
  reclaim(): void {
    if (this.#db.inTransaction) return;
    this.#db.exec("INSERT INTO attachments_fts (attachments_fts) VALUES ('optimize')");
    // In steps of 8 MiB: each is a transaction, and other processes write between two.
    const free = () => this.#db.pragma("freelist_count", { simple: true }) as number;
    for (let before = Number.POSITIVE_INFINITY, left = free(); left > 0 && left < before; ) {
      this.#db.pragma("incremental_vacuum(2048)");
      [before, left] = [left, free()];
    }
  }

  /** Replaces the content with a snapshot's; the current one is kept first. */
  restoreSnapshot(file: string): void {
    this.checkWritable();
    withInitLock(this.dir, () => {
      // A file that is not one of ours stops here, before anything changes.
      connect(file, this.#key, { readonly: true }).close();
      takeSnapshot(this.#db, this.dir, "restore", file);
      this.#statements.clear();
      const copies = openCopiesOf(this.#db);
      let kept = false;
      copyFrom(this.#db, file, this.#key, () => {
        kept = keepOpenCopies(this.#db, copies);
      });
      migrate(this.#db, this.dir, this.#key);
      if (!kept) keepOpenCopies(this.#db, copies);
    });
  }
}

interface OpenCopyRow {
  dir: string;
  uuid: string | null;
  version_id: number | null;
  read_only: number;
  refused: number;
  created_at: number;
}

/** The files open in another app, by the lasting id of each: they are on the disk whatever the database becomes. */
const openCopiesOf = (db: Database) =>
  db
    .prepare<[], OpenCopyRow>(
      `SELECT c.dir, a.uuid, c.version_id, c.read_only, c.refused, c.created_at
       FROM open_copies c LEFT JOIN attachments a ON a.id = c.attachment_id`,
    )
    .all();

/**
 * Recorded in the database put back, refused when it does not have their file, unless it
 * knows them itself. False when it is from before they were recorded.
 */
function keepOpenCopies(db: Database, copies: OpenCopyRow[]): boolean {
  const known = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'open_copies'").get();
  if (!known) return false;
  const find = db.prepare<[string | null], { id: number }>("SELECT id FROM attachments WHERE uuid = ?");
  const keep = db.prepare(
    `INSERT INTO open_copies (dir, attachment_id, version_id, read_only, refused, created_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (dir) DO UPDATE SET attachment_id = excluded.attachment_id, refused = excluded.refused
     WHERE excluded.attachment_id <> 0`,
  );
  db.transaction(() => {
    for (const { dir, uuid, version_id, read_only, refused, created_at } of copies) {
      const id = find.get(uuid)?.id;
      keep.run(dir, id ?? 0, version_id, read_only, id === undefined ? 1 : refused, created_at);
    }
  }).immediate();
  return true;
}

/** A title or a text that must not be blank. */
export function required(field: string, value: string): string {
  const text = value.trim();
  if (!text) throw invalid(`${field} must not be empty`);
  return text;
}
