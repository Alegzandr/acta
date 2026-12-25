/**
 * Automatic snapshots (ADR 0006): encrypted copies of the database in
 * `snapshots/`, taken before every migration, import and restore and once per
 * day of use.
 *
 * Kept: the 7 newest daily ones, then the newest of each of the 4 weeks before
 * them; the 3 newest `restore` ones plus the oldest of their latest run (the
 * live state before the user started restoring); the newest of every other
 * kind.
 */
import fs from "node:fs";
import path from "node:path";
import type { Database } from "better-sqlite3";
import { createPrivateDir, makePrivate } from "./fsutil.ts";
import { dayNumber, fileStamp, parseFileStamp, weekNumber } from "./time.ts";

export const SNAPSHOT_DIR = "snapshots";
const KEEP_DAILY = 7;
const KEEP_WEEKLY = 4;
const KEEP_RESTORE = 3;

const KINDS = ["daily", "migration", "import", "restore", "manual"] as const;
export type SnapshotKind = (typeof KINDS)[number];

export interface Snapshot {
  path: string;
  kind: SnapshotKind;
  takenAt: number;
}

const fileName = (kind: SnapshotKind, at: number) => `acta-${fileStamp(at)}-${kind}.db`;

function parseName(name: string): Omit<Snapshot, "path"> | null {
  const m = /^acta-([0-9TZ]+)-([a-z]+)\.db$/.exec(name);
  const takenAt = m?.[1] ? parseFileStamp(m[1]) : null;
  const kind = KINDS.find((k) => k === m?.[2]);
  return kind && takenAt !== null ? { kind, takenAt } : null;
}

/** Newest first. */
export function listSnapshots(dir: string): Snapshot[] {
  const folder = path.join(dir, SNAPSHOT_DIR);
  if (!fs.existsSync(folder)) return [];
  return fs
    .readdirSync(folder)
    .flatMap((name) => {
      const parsed = parseName(name);
      return parsed ? [{ path: path.join(folder, name), ...parsed }] : [];
    })
    .sort((a, b) => b.takenAt - a.takenAt);
}

const PARTIAL = ".tmp-";
/** Longer than any snapshot takes: past it, the process that has the number is another one. */
const UNFINISHED_MS = 60 * 60 * 1000;

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Copies that a quit or a crash cut short: each is as large as the database. */
function dropUnfinished(folder: string): void {
  for (const name of fs.readdirSync(folder)) {
    if (!name.startsWith(PARTIAL)) continue;
    const file = path.join(folder, name);
    try {
      const pid = Number(/^\.tmp-(\d+)-/.exec(name)?.[1]);
      const old = Date.now() - fs.statSync(file).mtimeMs > UNFINISHED_MS;
      if (old || (pid && !isRunning(pid))) fs.rmSync(file, { force: true });
    } catch {
      // Gone meanwhile, or held by another program: the next snapshot tries again.
    }
  }
}

/** Takes a snapshot, then drops what retention no longer keeps. */
export function takeSnapshot(db: Database, dir: string, kind: SnapshotKind, protect?: string): Snapshot {
  const folder = path.join(dir, SNAPSHOT_DIR);
  createPrivateDir(folder);
  dropUnfinished(folder);
  let takenAt = Date.now();
  while (fs.existsSync(path.join(folder, fileName(kind, takenAt)))) takenAt++;
  const file = path.join(folder, fileName(kind, takenAt));
  const partial = path.join(folder, `${PARTIAL}${process.pid}-${fileName(kind, takenAt)}`);
  try {
    // Consistent while others write, compact, and encrypted with the same key.
    db.prepare("VACUUM INTO ?").run(partial);
    makePrivate(partial);
    fs.renameSync(partial, file);
  } finally {
    fs.rmSync(partial, { force: true });
  }
  for (const old of expired(listSnapshots(dir))) {
    if (!protect || path.resolve(protect) !== path.resolve(old.path)) fs.rmSync(old.path, { force: true });
  }
  return { path: file, kind, takenAt };
}

/**
 * Deletes every snapshot but `keep`, whole or cut short, whatever retention says. How many could not go: another
 * program holds them.
 */
export function dropOthers(dir: string, keep: Snapshot): number {
  const folder = path.join(dir, SNAPSHOT_DIR);
  let left = 0;
  for (const name of fs.readdirSync(folder)) {
    if (name === path.basename(keep.path) || !(name.startsWith("acta-") || name.startsWith(PARTIAL))) continue;
    try {
      fs.rmSync(path.join(folder, name), { force: true });
    } catch {
      left++;
    }
  }
  return left;
}

/** What retention drops, from a list sorted newest first. */
export function expired(all: readonly Snapshot[]): Snapshot[] {
  let runOldest = -1;
  for (const [i, s] of all.entries()) {
    if (s.kind === "restore") runOldest = i;
    else if ((s.kind === "import" || s.kind === "manual") && runOldest >= 0) break;
  }
  const weeks = new Set<number>();
  const others = new Set<SnapshotKind>();
  let daily = 0;
  let restores = 0;
  return all.filter((s, i) => {
    if (s.kind === "daily") {
      if (daily < KEEP_DAILY) {
        daily++;
        return false;
      }
      const week = weekNumber(s.takenAt);
      if (weeks.has(week) || weeks.size >= KEEP_WEEKLY) return true;
      weeks.add(week);
      return false;
    }
    if (s.kind === "restore") {
      if (restores >= KEEP_RESTORE && i !== runOldest) return true;
      restores++;
      return false;
    }
    if (others.has(s.kind)) return true;
    others.add(s.kind);
    return false;
  });
}

/** None taken yet on today's UTC date. */
export const dailyDue = (all: readonly Snapshot[], now = Date.now()) =>
  !all.some((s) => s.kind === "daily" && dayNumber(s.takenAt) === dayNumber(now));
