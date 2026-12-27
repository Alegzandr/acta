/**
 * Copies a whole database into another encrypted one through SQL: a restore
 * (a snapshot into the live database, one ordinary commit for the other
 * processes) and the import of an earlier Acta's data under a new key.
 *
 * SQLite3 Multiple Ciphers has no backup API between two SQLCipher files, and
 * replacing or copying the live file with `fs` in this process would drop its
 * POSIX locks. better-sqlite3-multiple-ciphers is pinned to 13.0.3: 13.1.1 and
 * 13.2.0 (SQLite3 Multiple Ciphers 2.7) corrupt an encrypted database that
 * uses `auto_vacuum`, as Acta's do; the migration tests catch it.
 */
import type { Database } from "better-sqlite3";
import type { Key } from "./keys.ts";

interface SchemaRow {
  type: "table" | "index" | "trigger" | "view";
  name: string;
  sql: string;
}

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
const isVirtual = (row: SchemaRow) => /^CREATE VIRTUAL TABLE/i.test(row.sql);

/** What `schema` holds, without SQLite's own tables and FTS5's shadow tables. */
function objects(db: Database, schema: string): SchemaRow[] {
  const rows = db
    .prepare(
      `SELECT type, name, sql FROM ${schema}.sqlite_master
       WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY rowid`,
    )
    .all() as SchemaRow[];
  const virtual = rows.filter(isVirtual).map((r) => r.name);
  const isShadow = (name: string) =>
    virtual.some((v) => ["data", "idx", "content", "docsize", "config"].some((s) => name === `${v}_${s}`));
  return rows.filter((r) => !isShadow(r.name));
}

/** `CREATE TABLE x` as `CREATE TABLE schema.x`. */
function inSchema(sql: string, schema: string): string {
  const out = sql.replace(
    /^(CREATE\s+(?:VIRTUAL\s+TABLE|TABLE|UNIQUE\s+INDEX|INDEX|TRIGGER|VIEW)\s+)/i,
    `$1${schema}.`,
  );
  if (out === sql) throw new Error("unexpected statement in the schema");
  return out;
}

function columns(db: Database, schema: string, table: string): string {
  const info = db.prepare(`PRAGMA ${schema}.table_info(${quote(table)})`).all() as { name: string }[];
  return info.map((c) => quote(c.name)).join(", ");
}

/**
 * Replaces everything in `to` with what `from` holds. Runs in one write
 * transaction; the caller has attached both and turned foreign keys off.
 */
function replaceAll(db: Database, from: string, to: string): void {
  const source = objects(db, from);
  for (const type of ["trigger", "view"] as const) {
    for (const row of objects(db, to).filter((r) => r.type === type)) {
      db.exec(`DROP ${type.toUpperCase()} ${to}.${quote(row.name)}`);
    }
  }
  const old = objects(db, to).filter((r) => r.type === "table");
  for (const row of [...old.filter(isVirtual), ...old.filter((r) => !isVirtual(r))]) {
    db.exec(`DROP TABLE ${to}.${quote(row.name)}`);
  }

  const tables = source.filter((r) => r.type === "table" && !isVirtual(r));
  for (const row of tables) {
    db.exec(inSchema(row.sql, to));
    const cols = columns(db, from, row.name);
    db.exec(`INSERT INTO ${to}.${quote(row.name)} (${cols}) SELECT ${cols} FROM ${from}.${quote(row.name)}`);
  }
  for (const row of source.filter((r) => r.type === "index")) db.exec(inSchema(row.sql, to));
  for (const row of source.filter(isVirtual)) {
    db.exec(inSchema(row.sql, to));
    const name = quote(row.name);
    if (/\bcontent\s*=/i.test(row.sql)) {
      // Its text lives in the table it indexes.
      db.exec(`INSERT INTO ${to}.${name}(${name}) VALUES ('rebuild')`);
    } else {
      const cols = columns(db, from, row.name);
      db.exec(`INSERT INTO ${to}.${name} (rowid, ${cols}) SELECT rowid, ${cols} FROM ${from}.${name}`);
    }
  }
  // Last: while rows are copied no trigger may fire.
  for (const row of source.filter((r) => r.type === "view" || r.type === "trigger")) {
    db.exec(inSchema(row.sql, to));
  }
  const version = db.pragma(`${from}.user_version`, { simple: true }) as number;
  db.pragma(`${to}.user_version = ${version}`);
}

function withAttached<T>(db: Database, file: string, key: Key, action: () => T): T {
  db.prepare("ATTACH DATABASE ? AS other KEY ?").run(file, `x'${key.toHex()}'`);
  const foreignKeys = db.pragma("foreign_keys", { simple: true });
  db.pragma("foreign_keys = OFF");
  try {
    return action();
  } finally {
    db.pragma(`foreign_keys = ${foreignKeys}`);
    db.exec("DETACH DATABASE other");
  }
}

/**
 * Writes a copy of the open database to `file`, which must not exist.
 *
 * The copy is written in WAL mode. With a rollback journal, an encrypted file
 * that uses `auto_vacuum` breaks (`SQLITE_CORRUPT`) once one transaction
 * outgrows the page cache, which a few megabytes of attachments do.
 */
export function copyTo(db: Database, file: string, key: Key): void {
  withAttached(db, file, key, () => {
    db.pragma("other.auto_vacuum = INCREMENTAL");
    db.pragma("other.journal_mode = WAL");
    // Deferred: a read snapshot of the live database, no lock on writers.
    db.transaction(() => replaceAll(db, "main", "other")).deferred();
    // Brings the WAL into the file, which the caller may then rename alone.
    db.pragma("other.journal_mode = DELETE");
  });
}

/** Replaces the open database's content with `file`'s, in one commit that ends with `last`. */
export function copyFrom(db: Database, file: string, key: Key, last: () => void = () => {}): void {
  withAttached(db, file, key, () => {
    db.transaction(() => {
      replaceAll(db, "other", "main");
      last();
    }).immediate();
  });
}
