/**
 * The Overview of a project or an epic (docs/design/data.md, request 17): a
 * few counts of what needs attention, and the records behind each. Nothing is
 * stored. A count is the length of the list it opens, from the same code, so
 * they cannot disagree. The one exception is `decisions`, which counts entries
 * while its list holds their topics.
 *
 * Days are local, and `today` is an argument so that the edges are testable.
 */

import { inboxNeedsAttention } from "../attention.ts";
import { addDays, dayOf, daysBetween, dueState, type IsoDate, midnight } from "../date.ts";
import { STALE_MEMORY_DAYS } from "../kb-quality.ts";
import { isOpen, type Progress, type RecordRef, type Status } from "../model.ts";
import { importsSince } from "./imports-page.ts";
import { lateAnswers, type Scope, scopeIds } from "./questions.ts";
import { topic } from "./records.ts";
import type { Store } from "./store.ts";

/** Days without activity before an Active topic is idle. */
export const IDLE_DAYS = 7;
/** "Last 7 days", today included. */
export const WEEK_DAYS = 7;

export const OVERVIEW_FILTERS = [
  "blocked",
  /** Open topics due before today, earliest first. */
  "overdue",
  /** Active topics without activity for 7 days, the longest idle first. */
  "idle",
  /** Open notes of the whole project, also for an epic, oldest first. */
  "inbox",
  /** Topics Done now that were marked so in the last 7 days. */
  "done",
  /** Topics with a decision in the last 7 days. */
  "decided",
  "created",
  /** Memories of the whole project to check, oldest first. */
  "staleMemories",
] as const;
export type OverviewFilter = (typeof OVERVIEW_FILTERS)[number];

export interface OverviewItem {
  record: RecordRef & { kind: "topic" | "note" | "kb" };
  /** Days overdue, idle, waiting or unverified, for the filters that count them. */
  days: number | null;
}

export interface OverviewEpic {
  /** Null: the topics outside any epic. */
  epicId: number | null;
  title: string;
  progress: Progress;
  dueOn: IsoDate | null;
}

export interface Overview {
  blocked: number;
  overdue: number;
  idle: number;
  inbox: number;
  /** Age in days of the oldest open note. */
  inboxOldestDays: number | null;
  done: number;
  decisions: number;
  decided: number;
  created: number;
  /** By Claude Code, of a project (ADR 0020). */
  imports: number;
  /** The newest entry, only when nothing was done, decided or created in the last 7 days. */
  lastActivity: number | null;
  /** Those with something left to do, for a project. */
  epics: OverviewEpic[];
  completeEpics: number;
  staleMemories: number;
  answersLate: number;
}

/** How many of the attention lines apply. */
export const attentionLines = (o: Overview) =>
  [o.blocked > 0, o.overdue > 0, o.answersLate > 0, o.idle > 0, inboxNeedsAttention(o)].filter(Boolean).length;

const LAST_ENTRY = `(SELECT e.created_at FROM entries e
  WHERE e.topic_id = t.id AND e.deleted_at IS NULL ORDER BY e.created_at DESC LIMIT 1)`;

/** Every query, with the index it must use: a test asks SQLite for its plan. */
export const QUERIES = {
  topics: {
    index: "topics_project",
    sql: `SELECT t.id, t.epic_id AS epicId, t.status, t.due_on AS dueOn, t.created_at AS createdAt, t.position
      FROM topics t WHERE t.project_id = ? AND t.deleted_at IS NULL`,
  },
  epics: {
    index: "epics_project",
    sql: `SELECT e.id AS epicId, e.title, e.due_on AS dueOn FROM epics e
      WHERE e.project_id = ? AND e.deleted_at IS NULL ORDER BY e.position, e.id`,
  },
  /** Active topics with their newest entry of any kind, one probe each. */
  active: {
    index: "entries_live",
    sql: `SELECT t.id, coalesce(${LAST_ENTRY}, t.created_at) AS at FROM topics t
      WHERE t.project_id = ? AND t.status = 'active' AND t.deleted_at IS NULL`,
  },
  /** The condition repeats the index's own, or the index is not used. */
  recent: {
    index: "entries_recent",
    sql: `SELECT e.topic_id AS id, e.kind FROM entries e
      WHERE e.deleted_at IS NULL AND (kind = 'decision' OR (kind = 'system' AND event = 'status'))
        AND e.created_at >= ? AND (e.kind = 'decision' OR e.new_value = 'done')`,
  },
  inbox: {
    index: "notes_project",
    sql: `SELECT n.id, n.created_at AS at FROM notes n
      WHERE n.project_id = ? AND n.deleted_at IS NULL AND n.filed_at IS NULL ORDER BY n.created_at, n.id`,
  },
  /**
   * Live memories with a reason to check them (ADR 0015, 1): not verified for
   * long (its update stands in for a missing date), a topic that is closed, a
   * context folder in the trash, or an open pair with another live entry.
   */
  stale: {
    index: "kb_verified",
    sql: `SELECT k.id, coalesce(k.verified_at, k.updated_at) AS at FROM kb_entries k
      WHERE k.project_id = ? AND k.kind = 'memory' AND k.deleted_at IS NULL AND k.state = 'live'
        AND (coalesce(k.verified_at, k.updated_at) < ?
          OR EXISTS (SELECT 1 FROM topics t WHERE t.id = k.topic_id AND t.status IN ('done', 'dropped'))
          OR (k.context_folder_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM folders f
                WHERE f.id = k.context_folder_id AND f.deleted_at IS NULL))
          OR EXISTS (SELECT 1 FROM kb_pairs p JOIN kb_entries o
                ON o.id = CASE WHEN p.a = k.id THEN p.b ELSE p.a END
                WHERE (p.a = k.id OR p.b = k.id) AND p.state = 'open'
                  AND o.deleted_at IS NULL AND o.state = 'live'))
      ORDER BY 2, k.id`,
  },
  lastActivity: {
    index: "entries_live",
    sql: `SELECT max(${LAST_ENTRY}) FROM topics t WHERE t.project_id = ? AND t.deleted_at IS NULL`,
  },
  lastActivityOfEpic: {
    index: "entries_live",
    sql: `SELECT max(${LAST_ENTRY}) FROM topics t WHERE t.project_id = ? AND t.epic_id = ? AND t.deleted_at IS NULL`,
  },
} as const;

interface ScopeTopic {
  id: number;
  epicId: number | null;
  status: Status;
  dueOn: IsoDate | null;
  createdAt: number;
  position: number;
}

type EpicRow = Omit<OverviewEpic, "progress">;

/** What the figures are computed from, each part read once and only if asked for. */
class Facts {
  readonly #store: Store;
  readonly #today: IsoDate;
  readonly projectId: number;
  readonly epicId: number | null;
  /** In tree order. */
  readonly topics: ScopeTopic[];
  readonly epics: EpicRow[];
  #recent: { done: Set<number>; decisions: Map<number, number> } | undefined;

  constructor(store: Store, scope: Scope, today: IsoDate) {
    this.#store = store;
    this.#today = today;
    const { projectId, epicId } = scopeIds(store, scope);
    this.projectId = projectId;
    this.epicId = epicId;
    this.epics = store.all<EpicRow>(QUERIES.epics.sql, projectId);
    const rank = new Map<number | null, number>([[null, -1], ...this.epics.map((e, i) => [e.epicId, i] as const)]);
    const last = this.epics.length;
    this.topics = store
      .all<ScopeTopic>(QUERIES.topics.sql, projectId)
      .filter((t) => epicId === null || t.epicId === epicId)
      .sort(
        (a, b) => (rank.get(a.epicId) ?? last) - (rank.get(b.epicId) ?? last) || a.position - b.position || a.id - b.id,
      );
  }

  /** The first instant of a window of `days` that ends today. */
  since(days: number): number {
    return midnight(addDays(this.#today, 1 - days));
  }

  recent() {
    if (this.#recent) return this.#recent;
    const mine = new Set(this.topics.map((t) => t.id));
    const done = new Set<number>();
    const decisions = new Map<number, number>();
    const rows = this.#store.all<{ id: number; kind: string }>(QUERIES.recent.sql, this.since(WEEK_DAYS));
    for (const { id, kind } of rows) {
      if (!mine.has(id)) continue;
      if (kind === "decision") decisions.set(id, (decisions.get(id) ?? 0) + 1);
      else done.add(id);
    }
    this.#recent = { done, decisions };
    return this.#recent;
  }

  list(filter: OverviewFilter): OverviewItem[] {
    const store = this.#store;
    const topics = (rows: { id: number }[]): OverviewItem[] =>
      rows.map(({ id }) => ({ record: { kind: "topic", id }, days: null }));
    const aged = (kind: "topic" | "note" | "kb", rows: { id: number; at: number }[]): OverviewItem[] =>
      rows.map(({ id, at }) => ({ record: { kind, id }, days: daysBetween(dayOf(at), this.#today) }));
    switch (filter) {
      case "blocked":
        return topics(this.topics.filter((t) => t.status === "blocked"));
      case "overdue":
        return this.topics
          .flatMap((t): OverviewItem[] => {
            const due = dueState(t.dueOn, this.#today, isOpen(t.status));
            return due.state === "overdue" ? [{ record: { kind: "topic", id: t.id }, days: due.days }] : [];
          })
          .sort((a, b) => (b.days ?? 0) - (a.days ?? 0));
      case "idle": {
        const mine = new Set(this.topics.map((t) => t.id));
        const since = this.since(IDLE_DAYS);
        const idle = store
          .all<{ id: number; at: number }>(QUERIES.active.sql, this.projectId)
          .filter((t) => t.at < since && mine.has(t.id))
          .sort((a, b) => a.at - b.at || a.id - b.id);
        return aged("topic", idle);
      }
      case "inbox":
        return aged("note", store.all(QUERIES.inbox.sql, this.projectId));
      case "done":
        return topics(this.topics.filter((t) => t.status === "done" && this.recent().done.has(t.id)));
      case "decided":
        return topics(this.topics.filter((t) => this.recent().decisions.has(t.id)));
      case "created":
        return topics(this.topics.filter((t) => t.createdAt >= this.since(WEEK_DAYS)));
      case "staleMemories":
        return aged("kb", store.all(QUERIES.stale.sql, this.projectId, this.since(STALE_MEMORY_DAYS)));
    }
  }

  lastActivity(): number | null {
    const at =
      this.epicId === null
        ? this.#store.value<number | null>(QUERIES.lastActivity.sql, this.projectId)
        : this.#store.value<number | null>(QUERIES.lastActivityOfEpic.sql, this.projectId, this.epicId);
    return at ?? null;
  }

  progress(epicId: number | null): Progress {
    const mine = this.topics.filter((t) => t.epicId === epicId && t.status !== "dropped");
    return { done: mine.filter((t) => t.status === "done").length, total: mine.length };
  }
}

export function overview(store: Store, scope: Scope, today: IsoDate): Overview {
  const facts = new Facts(store, scope, today);
  const count = (filter: OverviewFilter) => facts.list(filter).length;
  const inbox = facts.list("inbox");
  const done = count("done");
  const created = count("created");
  const imports = facts.epicId === null ? importsSince(store, facts.projectId, facts.since(WEEK_DAYS)) : 0;
  const decisions = [...facts.recent().decisions.values()].reduce((sum, n) => sum + n, 0);

  const epics =
    facts.epicId === null
      ? facts.epics.map((e) => ({ ...e, progress: facts.progress(e.epicId) })).filter((e) => e.progress.total > 0)
      : [];
  const left = epics.filter((e) => e.progress.done < e.progress.total);
  const loose = facts.progress(null);
  if (facts.epicId === null && loose.total > 0) left.unshift({ epicId: null, title: "", dueOn: null, progress: loose });

  return {
    blocked: count("blocked"),
    overdue: count("overdue"),
    idle: count("idle"),
    inbox: inbox.length,
    inboxOldestDays: inbox[0]?.days ?? null,
    done,
    decisions,
    decided: count("decided"),
    created,
    imports,
    lastActivity: done + decisions + created === 0 ? facts.lastActivity() : null,
    epics: left,
    completeEpics: epics.filter((e) => e.progress.done === e.progress.total).length,
    staleMemories: count("staleMemories"),
    answersLate: lateAnswers(store, scope, today).length,
  };
}

/** The records behind several figures, one list per filter, in the order given. */
export function overviewLists(
  store: Store,
  scope: Scope,
  filters: readonly OverviewFilter[],
  today: IsoDate,
): OverviewItem[][] {
  const facts = new Facts(store, scope, today);
  return filters.map((filter) => facts.list(filter));
}

/** Days since an Active topic's last activity when it is idle, else null. */
export function topicIdleDays(store: Store, topicId: number, today: IsoDate): number | null {
  const { status, projectId } = topic(store, topicId);
  if (status !== "active") return null;
  const idle = new Facts(store, { level: "project", id: projectId }, today).list("idle");
  return idle.find((item) => item.record.id === topicId)?.days ?? null;
}
