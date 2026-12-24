/**
 * The local quality log and the figures of `acta kb quality` (ADR 0015, 8).
 * Nothing here is exported or leaves the machine.
 */
import type { Author, KbFlag } from "../model.ts";
import { MS_PER_DAY } from "../time.ts";
import { flags } from "./kb-pairs.ts";
import { project } from "./records.ts";
import type { Store } from "./store.ts";

/** How long a row is kept. */
export const QUALITY_LOG_DAYS = 180;

const EVENTS = [
  "duplicate_warning",
  "conflict_warning",
  "related_note",
  // What followed a warning: the old entry replaced or edited, the same call
  // made again, or nothing before the session ended.
  "superseded",
  "fixed",
  "kept_both",
  "abandoned",
  "stale_refused",
  "auto_merged",
  "flagged_read",
] as const;
export type KbLogEvent = (typeof EVENTS)[number] | "unknown";

export interface KbLogRow {
  at: number;
  event: KbLogEvent;
  entryId: number | null;
  otherId: number | null;
  session: string | null;
  author: Author;
}

export function log(
  store: Store,
  row: { event: (typeof EVENTS)[number]; entryId?: number; otherId?: number; session?: string | null },
  author: Author,
): void {
  store.write(() => {
    const now = Date.now();
    store.run(
      "INSERT INTO kb_quality_log (at, event, entry_id, other_id, session, author) VALUES (?, ?, ?, ?, ?, ?)",
      now,
      row.event,
      row.entryId ?? null,
      row.otherId ?? null,
      row.session ?? null,
      author,
    );
    store.run("DELETE FROM kb_quality_log WHERE at < ?", now - QUALITY_LOG_DAYS * MS_PER_DAY);
  });
}

/** The log since an instant, oldest first. */
export function logSince(store: Store, since: number): KbLogRow[] {
  return store
    .all<KbLogRow>(
      `SELECT at, event, entry_id AS entryId, other_id AS otherId, session, author FROM kb_quality_log
       WHERE at >= ? ORDER BY at, id`,
      since,
    )
    .map((row) => ({ ...row, event: (EVENTS as readonly string[]).includes(row.event) ? row.event : "unknown" }));
}

/** Memories of one project; writes, reads and warnings since an instant. */
export interface KbQualityReport {
  liveMemories: number;
  unflagged: number;
  flags: Record<KbFlag["kind"], number>;
  claudeWrites: number;
  /** Edits, moves, retires and deletes by the human of what Claude Code filed. */
  humanCorrections: number;
  /** Supersedes and merges by the human, and those of pairs the checker never found. */
  humanMerges: number;
  missed: number;
  warnings: number;
  keptBoth: number;
  verifies: number;
  sessions: number;
  flaggedReads: number;
  flaggedActed: number;
  staleRefused: number;
  staleRecovered: number;
  autoMerged: number;
}

const TEXT_CHANGES = "'edited', 'replaced_section', 'appended_section', 'checked', 'unchecked'";

export function qualityReport(store: Store, projectId: number, since: number, now = Date.now()): KbQualityReport {
  project(store, projectId);
  const count = (sql: string) => store.value<number>(sql, projectId, since) ?? 0;

  const revisions = (what: string, counted = "*") =>
    count(
      `SELECT count(${counted}) FROM kb_revisions r JOIN kb_entries k ON k.id = r.entry_id
       WHERE k.project_id = ? AND k.kind = 'memory' AND r.created_at >= ? AND ${what}`,
    );

  const events = (event: KbLogEvent, followedBy = "TRUE") =>
    store.value<number>(
      `SELECT count(*) FROM kb_quality_log l
       WHERE l.event = ? AND l.at >= ? AND ${followedBy}
         AND EXISTS (SELECT 1 FROM kb_entries k WHERE k.project_id = ? AND k.id IN (l.entry_id, l.other_id))`,
      event,
      since,
      projectId,
    ) ?? 0;
  const thenSame = (what: string) =>
    `EXISTS (SELECT 1 FROM kb_revisions v WHERE v.entry_id = l.entry_id AND v.session = l.session
             AND v.created_at >= l.at AND ${what})`;

  const memories = store
    .all<{ id: number }>(
      `SELECT id FROM kb_entries
       WHERE project_id = ? AND kind = 'memory' AND deleted_at IS NULL AND state = 'live'`,
      projectId,
    )
    .map((row) => row.id);
  const flagged = Object.values(flags(store, memories, now));
  const byKind = { old: 0, topic_closed: 0, conflict: 0, duplicate: 0, folder_removed: 0 };
  for (const flag of flagged.flat()) byKind[flag.kind]++;

  return {
    liveMemories: memories.length,
    unflagged: memories.length - flagged.length,
    flags: byKind,
    claudeWrites: revisions(`r.author = 'claude' AND r.change IN ('created', 'created_from_file', ${TEXT_CHANGES})`),
    humanCorrections:
      revisions(`r.author = 'human' AND k.created_by = 'claude'
                 AND r.change IN (${TEXT_CHANGES}, 'retired', 'superseded', 'moved')`) +
      count(
        `SELECT count(*) FROM kb_entries
         WHERE project_id = ? AND kind = 'memory' AND created_by = 'claude' AND deleted_by = 'human' AND deleted_at >= ?`,
      ),
    humanMerges: revisions("r.author = 'human' AND r.change = 'superseded'"),
    missed: revisions(`r.author = 'human' AND r.change = 'superseded' AND k.superseded_by IS NOT NULL
                       AND NOT EXISTS (SELECT 1 FROM kb_pairs p WHERE p.a = min(k.id, k.superseded_by)
                                       AND p.b = max(k.id, k.superseded_by))`),
    warnings: events("duplicate_warning") + events("conflict_warning"),
    keptBoth: events("kept_both"),
    verifies: revisions("r.author = 'claude' AND r.change = 'verified'"),
    sessions: revisions("r.author = 'claude'", "DISTINCT r.session"),
    flaggedReads: events("flagged_read"),
    flaggedActed: events(
      "flagged_read",
      thenSame(`v.change IN ('verified', 'retired', 'superseded', ${TEXT_CHANGES})`),
    ),
    staleRefused: events("stale_refused"),
    staleRecovered: events("stale_refused", thenSame("v.created_at < l.at + 600000")),
    autoMerged: events("auto_merged"),
  };
}
