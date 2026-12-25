/**
 * The checker on the stored memories (ADR 0015, 2 and 3): what a memory looks
 * like or contradicts, the pairs found, the scan for duplicates, the flags.
 */
import { dayOf, daysBetween } from "../date.ts";
import { invalid } from "../error.ts";
import {
  type Comparison,
  candidateQuery,
  compare,
  flagsOf,
  type MemoryText,
  profile,
  VERDICTS,
  type Verdict,
} from "../kb-quality.ts";
import {
  AUTHORS,
  type Author,
  type KbFlag,
  type KbKind,
  type KbPair,
  type KbPairKind,
  type KbPairState,
  type Owner,
  type Status,
} from "../model.ts";
import { entry, IN_EPIC, rollup, scopeCondition } from "./kb.ts";
import { type OwnerRow, ownerOf } from "./owners.ts";
import type { SqlValue, Store } from "./store.ts";
import { isTrashed } from "./trash-rows.ts";

/** The candidates the full-text search hands to the checker. */
const CANDIDATES = 20;

/** Memories a page of the scan checks: under a tenth of a second, since the app waits for it. */
export const SCAN_PAGE = 10;

// ---- pairs ----

const PAIR_COLS = `a, b, kind, state, score, created_at AS createdAt, created_by AS createdBy,
  resolved_at AS resolvedAt, resolved_by AS resolvedBy`;

function ordered(x: number, y: number): [number, number] {
  if (x === y) throw invalid("a pair needs two entries");
  return x < y ? [x, y] : [y, x];
}

export const pairsOf = (store: Store, id: number): KbPair[] =>
  store.all(`SELECT ${PAIR_COLS} FROM kb_pairs WHERE a = ? OR b = ? ORDER BY a, b, kind`, id, id);

export const pairsBetween = (store: Store, x: number, y: number): KbPair[] =>
  store.all(`SELECT ${PAIR_COLS} FROM kb_pairs WHERE a = ? AND b = ? ORDER BY kind`, ...ordered(x, y));

export const pairState = (store: Store, x: number, y: number, kind: KbPairKind) =>
  store.value<KbPairState>("SELECT state FROM kb_pairs WHERE a = ? AND b = ? AND kind = ?", ...ordered(x, y), kind);

/** A trace comes back through the page: the columns SQL does not check are checked here. */
export function checkAuthor(author: Author): void {
  if (!AUTHORS.includes(author)) throw invalid("unknown author");
}

function insertPair(store: Store, x: number, y: number, pair: Omit<KbPair, "a" | "b">): void {
  for (const author of [pair.createdBy, pair.resolvedBy]) if (author !== null) checkAuthor(author);
  store.run(
    `INSERT INTO kb_pairs (a, b, kind, state, score, created_at, created_by, resolved_at, resolved_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ...ordered(x, y),
    pair.kind,
    pair.state,
    pair.score,
    pair.createdAt,
    pair.createdBy,
    pair.resolvedAt,
    pair.resolvedBy,
  );
}

/** Records a pair as open unless it is known, and returns its state. */
export function recordPair(
  store: Store,
  x: number,
  y: number,
  kind: KbPairKind,
  score: number,
  author: Author,
): KbPairState {
  return store.write(() => {
    entry(store, x);
    entry(store, y);
    const known = pairState(store, x, y, kind);
    if (known) return known;
    const resolved = { resolvedAt: null, resolvedBy: null };
    insertPair(store, x, y, { kind, state: "open", score, createdAt: Date.now(), createdBy: author, ...resolved });
    return "open";
  });
}

function changeState(store: Store, x: number, y: number, kind: KbPairKind, state: KbPairState, author: Author): void {
  const open = state === "open";
  store.run(
    "UPDATE kb_pairs SET state = ?, resolved_at = ?, resolved_by = ? WHERE a = ? AND b = ? AND kind = ?",
    state,
    open ? null : Date.now(),
    open ? null : author,
    ...ordered(x, y),
    kind,
  );
}

/** Keeps a pair apart ("keep both"), settles it, or opens it again; recorded first if it is not known. */
export function setPairState(
  store: Store,
  x: number,
  y: number,
  kind: KbPairKind,
  state: KbPairState,
  author: Author,
): void {
  store.write(() => {
    recordPair(store, x, y, kind, 0, author);
    changeState(store, x, y, kind, state, author);
  });
}

/** Settles what is between two entries: one took the other's place. */
export function resolvePairs(store: Store, x: number, y: number, author: Author, now: number): void {
  store.run(
    `UPDATE kb_pairs SET state = 'resolved', resolved_at = ?, resolved_by = ?
     WHERE a = ? AND b = ? AND state <> 'resolved'`,
    now,
    author,
    ...ordered(x, y),
  );
}

/** Puts the pairs between two entries back as they were. */
export function restorePairs(store: Store, x: number, y: number, pairs: readonly KbPair[]): void {
  store.run("DELETE FROM kb_pairs WHERE a = ? AND b = ?", ...ordered(x, y));
  for (const pair of pairs) insertPair(store, x, y, pair);
}

// ---- the check ----

/** A live memory that may be about the same thing. */
export interface KbCandidate extends MemoryText {
  id: number;
  rev: number;
  owner: Owner;
  verifiedAt: number;
}

export interface KbFinding extends Comparison {
  candidate: KbCandidate;
}

/**
 * The live memories that share a scope with one at `owner` (its own, those
 * above and those below) and share words with `text`, best match first.
 */
export function candidates(store: Store, owner: Owner, text: MemoryText, exclude?: number): KbCandidate[] {
  const words = candidateQuery(text);
  if (words === null) return [];
  const up = scopeCondition(store, owner);
  const down = { project: "k.project_id = ?", epic: IN_EPIC, topic: null }[owner.level];
  const within = down ? `(${up.sql} OR ${down})` : up.sql;
  const params: SqlValue[] = down ? [...up.params, owner.id] : up.params;
  return store
    .all<Omit<KbCandidate, "owner"> & OwnerRow>(
      `SELECT k.id, k.rev, k.project_id AS projectId, k.epic_id AS epicId, k.topic_id AS topicId, k.title, k.summary,
              k.body, coalesce(k.verified_at, k.updated_at) AS verifiedAt
       FROM kb_fts JOIN kb_entries k ON k.id = kb_fts.rowid
       WHERE kb_fts MATCH ? AND k.deleted_at IS NULL AND k.state = 'live' AND k.kind = 'memory'
         AND ${within} AND k.id IS NOT ?
       ORDER BY bm25(kb_fts), k.id LIMIT ${CANDIDATES}`,
      words,
      ...params,
      exclude ?? null,
    )
    .map(({ projectId, epicId, topicId, ...rest }) => ({ ...rest, owner: ownerOf({ projectId, epicId, topicId }) }));
}

/** The kind of pair a verdict makes, if any. */
export function pairKindOf(verdict: Verdict): KbPairKind | null {
  if (verdict === "conflict") return "conflict";
  return verdict === "same" || verdict === "duplicate" ? "duplicate" : null;
}

/**
 * What `text` at `owner` repeats, contradicts or is related to, most telling
 * first. For the text of an entry (`self`), pairs kept apart are left out.
 */
export function check(store: Store, owner: Owner, text: MemoryText, self?: number): KbFinding[] {
  const mine = profile(text);
  return candidates(store, owner, text, self)
    .map((candidate) => ({ candidate, ...compare(mine, profile(candidate)) }))
    .filter(({ candidate, verdict }) => {
      if (verdict === "unrelated") return false;
      const kind = pairKindOf(verdict);
      return !kind || self === undefined || pairState(store, self, candidate.id, kind) !== "distinct";
    })
    .sort(
      (x, y) =>
        VERDICTS.indexOf(x.verdict) - VERDICTS.indexOf(y.verdict) ||
        y.score - x.score ||
        x.candidate.id - y.candidate.id,
    );
}

/**
 * Checks a memory as it is now: each conflict or duplicate becomes an open
 * pair, a settled one is open again, one kept apart stays so, and an open one
 * no longer found is settled, unless its other side is in the trash, where it
 * was not looked at. Nothing for a document or an entry not live.
 */
export function recheck(store: Store, id: number, author: Author): void {
  store.write(() => {
    const memory = entry(store, id);
    if (memory.kind !== "memory" || memory.state !== "live") return;
    const found = new Set<string>();
    for (const { candidate, verdict, score } of check(store, memory.owner, memory, id)) {
      const kind = pairKindOf(verdict);
      if (!kind) continue;
      if (recordPair(store, id, candidate.id, kind, score, author) === "resolved") {
        changeState(store, id, candidate.id, kind, "open", author);
      }
      found.add(`${kind} ${candidate.id}`);
    }
    for (const { a, b, kind, state } of pairsOf(store, id)) {
      const other = a === id ? b : a;
      if (state === "open" && !found.has(`${kind} ${other}`) && !isTrashed(store, { kind: "kb", id: other })) {
        changeState(store, a, b, kind, "resolved", author);
      }
    }
  });
}

/** A write and the check of the memory it leaves, in one step: the human's writes are checked, never refused. */
export function thenRecheck<T>(store: Store, author: Author, action: () => T, idOf: (result: T) => number): T {
  return store.write(() => {
    const result = action();
    recheck(store, idOf(result), author);
    return result;
  });
}

export interface ScanPage {
  /** The open duplicate pairs found, the lower id first. */
  pairs: [number, number][];
  /** Where the next page starts; null after the last. */
  next: number | null;
}

/**
 * A page of "Find duplicate memories": live memories of a project, each
 * checked. No entry changes. By pages, so that the store is free in between.
 */
export function scanDuplicates(
  store: Store,
  projectId: number,
  author: Author,
  offset = 0,
  limit = SCAN_PAGE,
): ScanPage {
  const page = rollup(store, { level: "project", id: projectId }, { kind: "memory" }, { offset, limit });
  const found = new Map<string, [number, number]>();
  for (const { id } of page.items) {
    const memory = entry(store, id);
    for (const { candidate, verdict, score } of check(store, memory.owner, memory, id)) {
      if (pairKindOf(verdict) !== "duplicate") continue;
      const pair = ordered(id, candidate.id);
      if (found.has(pair.join())) continue;
      if (recordPair(store, id, candidate.id, "duplicate", score, author) === "open") found.set(pair.join(), pair);
    }
  }
  const next = page.offset + page.items.length;
  return { pairs: [...found.values()], next: page.items.length > 0 && next < page.total ? next : null };
}

// ---- flags ----

/**
 * The flags of some entries that the store can compute, by id (ADR 0015, 1).
 * An entry with none, or not found, is left out. What git knows (a source that
 * changed, a merged branch) is not here.
 */
export function flags(store: Store, ids: readonly number[], now = Date.now()): Record<number, KbFlag[]> {
  const found: Record<number, KbFlag[]> = {};
  for (const id of new Set(ids)) {
    const facts = store.get<{ kind: KbKind; verifiedAt: number; topicStatus: Status | null; removed: number }>(
      `SELECT k.kind, coalesce(k.verified_at, k.updated_at) AS verifiedAt, t.status AS topicStatus,
              k.context_folder_id IS NOT NULL AND (f.id IS NULL OR f.deleted_at IS NOT NULL) AS removed
       FROM kb_entries k LEFT JOIN topics t ON t.id = k.topic_id LEFT JOIN folders f ON f.id = k.context_folder_id
       WHERE k.id = ? AND k.deleted_at IS NULL`,
      id,
    );
    if (!facts) continue;
    const pairs = store.all<{ kind: KbPairKind; id: number }>(
      `SELECT p.kind, k.id FROM kb_pairs p JOIN kb_entries k ON k.id = CASE WHEN p.a = ? THEN p.b ELSE p.a END
       WHERE (p.a = ? OR p.b = ?) AND p.state = 'open' AND k.deleted_at IS NULL AND k.state = 'live'`,
      id,
      id,
      id,
    );
    const all = flagsOf({
      kind: facts.kind,
      verifiedDaysAgo: daysBetween(dayOf(facts.verifiedAt), dayOf(now)),
      topicStatus: facts.topicStatus,
      pairs,
      folderRemoved: facts.removed === 1,
    });
    if (all.length > 0) found[id] = all;
  }
  return found;
}
