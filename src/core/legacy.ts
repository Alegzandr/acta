/**
 * Bringing over the data of Acta 0.7 and earlier (the Rust app).
 *
 * The original is never opened by SQLite, only read as files: its database and
 * WAL are copied, still encrypted, into a working directory; everything then
 * happens on that copy, which is deleted at the end. The original stays where
 * it was, usable by the earlier version.
 */
import fs from "node:fs";
import path from "node:path";
import { copyTo } from "./copy.ts";
import { checkWhole, connect, DB_FILE, userVersion } from "./db.ts";
import { ActaError } from "./error.ts";
import { createPrivateDir } from "./fsutil.ts";
import { findKey, type Key, type KeyStore } from "./keys.ts";
import { SCHEMA_VERSION } from "./schema.ts";

export interface LegacySource {
  dir: string;
  keys: KeyStore[];
}

const FILES = ["", "-wal"];
const WORK_DIR = "import.work";
const ATTEMPTS = 5;

function stamp(file: string): string {
  return FILES.map((suffix) => {
    const s = fs.statSync(file + suffix, { bigint: true, throwIfNoEntry: false });
    return s ? `${s.size}:${s.mtimeNs}` : "absent";
  }).join("|");
}

/** A copy taken while nothing wrote: a writer in between means another try. */
function copyFiles(source: string, work: string): void {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const before = stamp(source);
    for (const suffix of FILES) {
      fs.rmSync(work + suffix, { force: true });
      if (fs.existsSync(source + suffix)) fs.copyFileSync(source + suffix, work + suffix);
    }
    if (stamp(source) === before) return;
  }
  throw new ActaError("legacy_busy", "the earlier Acta is writing to its data; close it and try again");
}

/** Reads the whole copy before it becomes the database: better no import than a damaged one. */
function checkCopy(target: string, key: Key): void {
  const db = connect(target, key, { readonly: true });
  try {
    checkWhole(db);
  } finally {
    db.close();
  }
}

/** Copies the earlier database into `target`, encrypted with the new key. */
export function importLegacy(source: LegacySource, dir: string, target: string, newKey: Key): void {
  const { key } = findKey(source.dir, source.keys);
  const workDir = path.join(dir, WORK_DIR);
  fs.rmSync(workDir, { recursive: true, force: true });
  createPrivateDir(workDir);
  try {
    const work = path.join(workDir, DB_FILE);
    copyFiles(path.join(source.dir, DB_FILE), work);
    // `create` lets this connection create the file it attaches.
    const db = connect(work, key, { create: true });
    try {
      const check = db.pragma("quick_check", { simple: true });
      if (check !== "ok") {
        throw new ActaError("key_wrong", "the earlier database is damaged; nothing was imported");
      }
      const version = userVersion(db);
      if (version < 1 || version > SCHEMA_VERSION) {
        throw new ActaError(
          "invalid",
          `the earlier database has schema ${version}; this Acta reads 1 to ${SCHEMA_VERSION}`,
        );
      }
      copyTo(db, target, newKey);
    } finally {
      db.close();
    }
    checkCopy(target, newKey);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}
