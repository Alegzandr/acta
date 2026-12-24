/** Projects, epics and topics: create, read, update, and the tree. */
import type { IsoDate } from "../date.ts";
import { invalid, notFound } from "../error.ts";
import {
  type Author,
  type Epic,
  type EpicSummary,
  type Project,
  type ProjectSummary,
  type ProjectTree,
  type Status,
  shortId,
  type Topic,
  type TopicSummary,
} from "../model.ts";
import { newUuid } from "../time.ts";
import { contactRef, type ReportRow, reportCols, reportContactCols, STAMP_COLS, withReport } from "./rows.ts";
import { required, type Store } from "./store.ts";
import { systemEvent } from "./timeline.ts";

// ---- projects ----

export function createProject(
  store: Store,
  input: { title: string; description?: string },
  author: Author,
): number {
  const title = required("title", input.title);
  return store.write(() => {
    const now = Date.now();
    return store.run(
      `INSERT INTO projects (uuid, title, description, position, created_at, updated_at, updated_by)
       SELECT ?, ?, ?, coalesce(max(position) + 1, 0), ?, ?, ? FROM projects WHERE deleted_at IS NULL`,
      newUuid(now),
      title,
      (input.description ?? "").trim(),
      now,
      now,
      author,
    ).id;
  });
}

export function project(store: Store, id: number): Project {
  const row = store.get<Project>(
    `SELECT id, title, description, position, active_folder_id AS activeFolderId, due_on AS dueOn, ${STAMP_COLS}
     FROM projects WHERE id = ? AND deleted_at IS NULL`,
    id,
  );
  if (!row) throw notFound(shortId("project", id));
  return row;
}

interface ProjectRow extends Omit<ProjectSummary, "progress"> {
  done: number;
  total: number;
}

/** Every live project, in order, with its counts. */
export function projects(store: Store): ProjectSummary[] {
  return store
    .all<ProjectRow>(
      `SELECT p.id, p.title, p.position, p.updated_at AS updatedAt, p.due_on AS dueOn,
         (SELECT count(*) FROM topics t WHERE t.project_id = p.id AND t.deleted_at IS NULL AND t.status = 'done') AS done,
         (SELECT count(*) FROM topics t WHERE t.project_id = p.id AND t.deleted_at IS NULL AND t.status <> 'dropped') AS total,
         (SELECT count(*) FROM notes n WHERE n.project_id = p.id AND n.deleted_at IS NULL AND n.filed_at IS NULL) AS inbox,
         (SELECT count(*) FROM kb_entries k WHERE k.project_id = p.id AND k.deleted_at IS NULL AND k.state = 'live') AS knowledge
       FROM projects p WHERE p.deleted_at IS NULL ORDER BY p.position, p.id`,
    )
    .map(({ done, total, ...rest }) => ({ ...rest, progress: { done, total } }));
}

// ---- epics ----

export function createEpic(
  store: Store,
  input: { projectId: number; title: string; description?: string },
  author: Author,
): number {
  const title = required("title", input.title);
  return store.write(() => {
    project(store, input.projectId);
    const now = Date.now();
    return store.run(
      `INSERT INTO epics (uuid, project_id, title, description, position, created_at, updated_at, updated_by)
       SELECT ?, ?, ?, ?, coalesce(max(position) + 1, 0), ?, ?, ? FROM epics WHERE project_id = ? AND deleted_at IS NULL`,
      newUuid(now),
      input.projectId,
      title,
      (input.description ?? "").trim(),
      now,
      now,
      author,
      input.projectId,
    ).id;
  });
}

export function epic(store: Store, id: number): Epic {
  const row = store.get<Omit<Epic, "report"> & ReportRow>(
    `SELECT id, project_id AS projectId, title, description, state, position,
            active_folder_id AS activeFolderId, due_on AS dueOn, ${reportCols("epics")}, ${STAMP_COLS}
     FROM epics WHERE id = ? AND deleted_at IS NULL`,
    id,
  );
  if (!row) throw notFound(shortId("epic", id));
  return withReport(row);
}

type SummaryRow = ReportRow & { done: number; total: number } & Omit<
    EpicSummary,
    "progress" | "reportTo" | "reported"
  >;

function epics(store: Store): (EpicSummary & { projectId: number })[] {
  return store
    .all<SummaryRow & { projectId: number }>(
      `SELECT e.id, e.project_id AS projectId, e.title, e.position, e.updated_at AS updatedAt, e.due_on AS dueOn,
         (SELECT count(*) FROM topics t WHERE t.epic_id = e.id AND t.deleted_at IS NULL AND t.status = 'done') AS done,
         (SELECT count(*) FROM topics t WHERE t.epic_id = e.id AND t.deleted_at IS NULL AND t.status <> 'dropped') AS total,
         ${reportContactCols("e")}, e.reported_at AS reportedAt
       FROM epics e WHERE e.deleted_at IS NULL ORDER BY e.position, e.id`,
    )
    .map((r) => ({
      id: r.id,
      projectId: r.projectId,
      title: r.title,
      position: r.position,
      progress: { done: r.done, total: r.total },
      dueOn: r.dueOn,
      updatedAt: r.updatedAt,
      reportTo: contactRef(r),
      reported: r.reportedAt !== null,
    }));
}

// ---- topics ----

export function createTopic(
  store: Store,
  input: { projectId: number; epicId?: number | null; title: string; description?: string; status?: Status },
  author: Author,
): number {
  const title = required("title", input.title);
  const epicId = input.epicId ?? null;
  return store.write(() => {
    project(store, input.projectId);
    if (epicId !== null && epic(store, epicId).projectId !== input.projectId) {
      throw invalid(`${shortId("epic", epicId)} is not in ${shortId("project", input.projectId)}`);
    }
    const now = Date.now();
    const { id } = store.run(
      `INSERT INTO topics (uuid, project_id, epic_id, title, description, status, position, created_at, updated_at, updated_by)
       SELECT ?, ?, ?, ?, ?, ?, coalesce(max(position) + 1, 0), ?, ?, ? FROM topics
       WHERE project_id = ? AND epic_id IS ? AND deleted_at IS NULL`,
      newUuid(now),
      input.projectId,
      epicId,
      title,
      (input.description ?? "").trim(),
      input.status ?? "draft",
      now,
      now,
      author,
      input.projectId,
      epicId,
    );
    systemEvent(store, id, { kind: "created", old: null, new: null }, author, now);
    return id;
  });
}

export function topic(store: Store, id: number): Topic {
  const row = store.get<Omit<Topic, "report"> & ReportRow>(
    `SELECT id, project_id AS projectId, epic_id AS epicId, title, description, status, state,
            state_updated_at AS stateUpdatedAt, state_updated_by AS stateUpdatedBy, position,
            active_folder_id AS activeFolderId, due_on AS dueOn, ${reportCols("topics")}, ${STAMP_COLS}
     FROM topics WHERE id = ? AND deleted_at IS NULL`,
    id,
  );
  if (!row) throw notFound(shortId("topic", id));
  return withReport(row);
}

export interface TopicPatch {
  title?: string;
  description?: string;
  /** Replaces the current state; the previous one stays in the timeline. */
  state?: string;
  status?: Status;
}

/** Status changes and state replacements are recorded in the timeline. */
export function updateTopic(store: Store, id: number, patch: TopicPatch, author: Author): void {
  store.write(() => {
    const cur = topic(store, id);
    const now = Date.now();
    const title = patch.title === undefined ? cur.title : required("title", patch.title);
    const status = patch.status ?? cur.status;
    if (status !== cur.status) {
      systemEvent(store, id, { kind: "status", old: cur.status, new: status }, author, now);
    }
    const state = patch.state === undefined ? cur.state : patch.state.trim();
    const newState = state !== cur.state;
    if (newState) systemEvent(store, id, { kind: "state", old: cur.state || null, new: null }, author, now);
    store.run(
      `UPDATE topics SET title = ?, description = ?, status = ?, state = ?, state_updated_at = ?,
              state_updated_by = ?, updated_at = ?, updated_by = ? WHERE id = ?`,
      title,
      (patch.description ?? cur.description).trim(),
      status,
      state,
      newState ? now : cur.stateUpdatedAt,
      newState ? author : cur.stateUpdatedBy,
      now,
      author,
      id,
    );
  });
}

type TopicRow = ReportRow & Omit<TopicSummary, "reportTo" | "reported"> & { projectId: number };

/** Every project with its topics and epics, in order: the sidebar. */
export function trees(store: Store): ProjectTree[] {
  const topics = new Map<string, TopicSummary[]>();
  const group = (projectId: number, epicId: number | null) => `${projectId}:${epicId ?? ""}`;
  for (const r of store.all<TopicRow>(
    `SELECT t.id, t.project_id AS projectId, t.epic_id AS epicId, t.title, t.status, t.position,
       (SELECT count(*) FROM entries e WHERE e.topic_id = t.id AND e.deleted_at IS NULL AND e.kind <> 'system') AS entries,
       t.updated_at AS updatedAt, t.updated_by AS updatedBy, t.due_on AS dueOn,
       ${reportContactCols("t")}, t.reported_at AS reportedAt
     FROM topics t WHERE t.deleted_at IS NULL ORDER BY t.position, t.id`,
  )) {
    const key = group(r.projectId, r.epicId);
    const summary: TopicSummary = {
      id: r.id,
      epicId: r.epicId,
      title: r.title,
      status: r.status,
      position: r.position,
      entries: r.entries,
      dueOn: r.dueOn as IsoDate | null,
      updatedAt: r.updatedAt,
      updatedBy: r.updatedBy,
      reportTo: contactRef(r),
      reported: r.reportedAt !== null,
    };
    const list = topics.get(key);
    if (list) list.push(summary);
    else topics.set(key, [summary]);
  }
  const allEpics = epics(store);
  return projects(store).map((p) => ({
    project: p,
    looseTopics: topics.get(group(p.id, null)) ?? [],
    epics: allEpics
      .filter((e) => e.projectId === p.id)
      .map(({ projectId, ...summary }) => ({
        epic: summary,
        topics: topics.get(group(projectId, summary.id)) ?? [],
      })),
  }));
}
