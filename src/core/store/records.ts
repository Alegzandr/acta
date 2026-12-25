/** Projects, epics and topics: create, read, update, and the tree. */

import { cleanLinks, LINK_NAME_MAX, LINKS_MAX, type ProjectLink } from "../../shared/project-links.ts";
import { type IsoDate, parseIsoDate } from "../date.ts";
import { invalid, notFound, oneOf } from "../error.ts";
import {
  type Author,
  clampPage,
  type Epic,
  type EpicSummary,
  type Lift,
  type Owner,
  type Page,
  type PageRequest,
  PRIORITIES,
  type Priority,
  type Project,
  type ProjectSummary,
  type ProjectTree,
  type RecordRef,
  refId,
  STATUSES,
  type Status,
  shortId,
  type Topic,
  type TopicSummary,
} from "../model.ts";
import { firstLine } from "../note-title.ts";
import { newUuid } from "../time.ts";
import { folder } from "./folders.ts";
import { ownedBy, tableOf, touch } from "./owners.ts";
import { liftFor } from "./people.ts";
import { contactRef, type ReportRow, reportCols, reportContactCols, STAMP_COLS, withReport } from "./rows.ts";
import { required, type SqlValue, type Store } from "./store.ts";
import { systemEvent } from "./timeline.ts";

// ---- projects ----

export function createProject(store: Store, input: { title: string; description?: string }, author: Author): number {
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
  const row = store.get<Omit<Project, "links"> & { links: string }>(
    `SELECT id, title, description, position, active_folder_id AS activeFolderId, due_on AS dueOn, links, ${STAMP_COLS}
     FROM projects WHERE id = ? AND deleted_at IS NULL`,
    id,
  );
  if (!row) throw notFound(shortId("project", id));
  return { ...row, links: JSON.parse(row.links) };
}

/**
 * All of them at once, in their order. With `base`, the list the change was
 * made on: false, and nothing written, when it is no longer the one here.
 */
export function setLinks(
  store: Store,
  input: { projectId: number; links: ProjectLink[]; base?: ProjectLink[] },
  author: Author,
): boolean {
  const links = cleanLinks(input.links);
  if (links === null) {
    throw invalid(
      `links are at most ${LINKS_MAX} http or https addresses, without a password, named in ${LINK_NAME_MAX} characters`,
    );
  }
  return store.write(() => {
    const now = project(store, input.projectId).links;
    if (input.base && JSON.stringify(cleanLinks(input.base)) !== JSON.stringify(now)) return false;
    store.run(
      "UPDATE projects SET links = ?, updated_at = ?, updated_by = ? WHERE id = ?",
      ...[JSON.stringify(links), Date.now(), author, input.projectId],
    );
    return true;
  });
}

/** Those of every live project, in the order of the projects. */
export function allLinks(store: Store): (ProjectLink & { projectId: number })[] {
  return store
    .all<{ id: number; links: string }>(
      "SELECT id, links FROM projects WHERE deleted_at IS NULL AND links <> '[]' ORDER BY position, id",
    )
    .flatMap(({ id, links }) => (JSON.parse(links) as ProjectLink[]).map((link) => ({ projectId: id, ...link })));
}

export interface ProjectPatch {
  title?: string;
  description?: string;
}

const newTitle = (patch: { title?: string }, current: { title: string }) =>
  patch.title === undefined ? current.title : required("title", patch.title);

export function updateProject(store: Store, id: number, patch: ProjectPatch, author: Author): void {
  store.write(() => {
    const cur = project(store, id);
    store.run(
      "UPDATE projects SET title = ?, description = ?, updated_at = ?, updated_by = ? WHERE id = ?",
      newTitle(patch, cur),
      (patch.description ?? cur.description).trim(),
      Date.now(),
      author,
      id,
    );
  });
}

interface ProjectRow extends Omit<ProjectSummary, "progress"> {
  done: number;
  total: number;
}

/** Progress by `column`, all counted in one pass over the topics: one count for each project or epic reads them all again. */
const progressBy = (column: "project_id" | "epic_id") =>
  `(SELECT ${column} AS id, sum(status = 'done') AS done, sum(status <> 'dropped') AS total
    FROM topics WHERE deleted_at IS NULL GROUP BY ${column})`;

/** Every live project, in order, with its counts. */
export function projects(store: Store): ProjectSummary[] {
  return store
    .all<ProjectRow>(
      `SELECT p.id, p.title, p.position, p.updated_at AS updatedAt, p.due_on AS dueOn,
         coalesce(c.done, 0) AS done, coalesce(c.total, 0) AS total,
         (SELECT count(*) FROM notes n WHERE n.project_id = p.id AND n.deleted_at IS NULL AND n.filed_at IS NULL) AS inbox,
         (SELECT count(*) FROM kb_entries k WHERE k.project_id = p.id AND k.deleted_at IS NULL AND k.state = 'live') AS knowledge
       FROM projects p LEFT JOIN ${progressBy("project_id")} c ON c.id = p.id
       WHERE p.deleted_at IS NULL ORDER BY p.position, p.id`,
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

export interface EpicPatch extends ProjectPatch {
  state?: string;
}

export function updateEpic(store: Store, id: number, patch: EpicPatch, author: Author): void {
  store.write(() => {
    const cur = epic(store, id);
    store.run(
      "UPDATE epics SET title = ?, description = ?, state = ?, updated_at = ?, updated_by = ? WHERE id = ?",
      newTitle(patch, cur),
      (patch.description ?? cur.description).trim(),
      (patch.state ?? cur.state).trim(),
      Date.now(),
      author,
      id,
    );
  });
}

/** The epic, refused when it is in another project. */
export function epicOf(store: Store, id: number, projectId: number): Epic {
  const found = epic(store, id);
  if (found.projectId !== projectId) {
    throw invalid(`${shortId("epic", id)} belongs to another project than ${shortId("project", projectId)}`);
  }
  return found;
}

type SummaryRow = ReportRow & { done: number; total: number } & Omit<EpicSummary, "progress" | "reportTo" | "reported">;

type ProjectEpic = EpicSummary & { projectId: number };

/** The live epics, of one project or of all, in order. */
export function epics(store: Store, projectId?: number): ProjectEpic[] {
  return store
    .all<SummaryRow & { projectId: number }>(
      `SELECT e.id, e.project_id AS projectId, e.title, e.position, e.updated_at AS updatedAt, e.due_on AS dueOn,
         coalesce(c.done, 0) AS done, coalesce(c.total, 0) AS total,
         ${reportContactCols("e")}, e.reported_at AS reportedAt
       FROM epics e LEFT JOIN ${progressBy("epic_id")} c ON c.id = e.id
       WHERE e.deleted_at IS NULL ${projectId === undefined ? "" : "AND e.project_id = ?"}
       ORDER BY e.position, e.id`,
      ...(projectId === undefined ? [] : [projectId]),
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
  input: {
    projectId: number;
    epicId?: number | null;
    title: string;
    description?: string;
    status?: Status;
    priority?: Priority | null;
  },
  author: Author,
): number {
  const title = required("title", input.title);
  const epicId = input.epicId ?? null;
  return store.write(() => {
    project(store, input.projectId);
    if (epicId !== null) epicOf(store, epicId, input.projectId);
    const now = Date.now();
    const { id } = store.run(
      `INSERT INTO topics (uuid, project_id, epic_id, title, description, status, priority, position, created_at, updated_at, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      newUuid(now),
      input.projectId,
      epicId,
      title,
      (input.description ?? "").trim(),
      oneOf("status", input.status ?? "draft", STATUSES),
      priorityOf(input.priority ?? null),
      nextPosition(store, input.projectId, epicId),
      now,
      now,
      author,
    );
    systemEvent(store, id, { kind: "created", old: null, new: null }, author, now);
    return id;
  });
}

const priorityOf = (priority: Priority | null) => (priority === null ? null : oneOf("priority", priority, PRIORITIES));

const nextPosition = (store: Store, projectId: number, epicId: number | null) =>
  store.value<number>(
    `SELECT coalesce(max(position) + 1, 0) FROM topics WHERE project_id = ? AND epic_id IS ? AND deleted_at IS NULL`,
    projectId,
    epicId,
  ) as number;

export function topic(store: Store, id: number): Topic {
  const row = store.get<Omit<Topic, "report"> & ReportRow>(
    `SELECT id, project_id AS projectId, epic_id AS epicId, title, description, status, priority, state,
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
  /** Null for none. */
  priority?: Priority | null;
  /** Null takes the topic out of any epic. */
  epicId?: number | null;
}

/**
 * Changes of status and priority, moves and state replacements are recorded in the timeline.
 * Returns the contacts a move widened so that the topic still sees them.
 */
export function updateTopic(store: Store, id: number, patch: TopicPatch, author: Author): Lift[] {
  return store.write(() => {
    const cur = topic(store, id);
    const now = Date.now();
    const title = newTitle(patch, cur);
    const status = oneOf("status", patch.status ?? cur.status, STATUSES);
    const priority = priorityOf(patch.priority === undefined ? cur.priority : patch.priority);
    const target = patch.epicId === undefined ? cur.epicId : patch.epicId;
    // An epic the patch does not name is not asked after: an import may have left it in the trash.
    const to = patch.epicId == null ? null : epicOf(store, patch.epicId, cur.projectId);
    if (status !== cur.status) {
      systemEvent(store, id, { kind: "status", old: cur.status, new: status }, author, now);
    }
    if (priority !== cur.priority) {
      systemEvent(store, id, { kind: "priority", old: cur.priority, new: priority }, author, now);
    }
    const state = patch.state === undefined ? cur.state : patch.state.trim();
    const newState = state !== cur.state;
    if (newState) systemEvent(store, id, { kind: "state", old: cur.state || null, new: null }, author, now);
    const moved = target !== cur.epicId;
    if (moved) {
      const from = store.value<string>("SELECT uuid FROM epics WHERE id = ?", cur.epicId) ?? null;
      systemEvent(store, id, { kind: "moved", old: from, new: to?.uuid ?? null }, author, now);
      // An active folder of the old epic is out of sight now (ADR 0011): the default rule applies again.
      store.run(
        `UPDATE topics SET active_folder_id = NULL WHERE id = ? AND active_folder_id IN
           (SELECT id FROM folders WHERE epic_id IS NOT NULL AND epic_id IS NOT ?)`,
        id,
        target,
      );
    }
    store.run(
      `UPDATE topics SET title = ?, description = ?, status = ?, priority = ?, state = ?, state_updated_at = ?,
              state_updated_by = ?, epic_id = ?, position = ?, updated_at = ?, updated_by = ? WHERE id = ?`,
      title,
      (patch.description ?? cur.description).trim(),
      status,
      priority,
      state,
      newState ? now : cur.stateUpdatedAt,
      newState ? author : cur.stateUpdatedBy,
      target,
      moved ? nextPosition(store, cur.projectId, target) : cur.position,
      now,
      author,
      id,
    );
    return moved ? liftFor(store, { kind: "topic", id }, author, now) : [];
  });
}

/** Sets or clears a due day. On a topic it is in the timeline; the date it already has writes nothing. */
export function setDue(store: Store, input: { record: Owner; dueOn: string | null }, author: Author): void {
  const { record } = input;
  const dueOn = input.dueOn === null ? null : parseIsoDate(input.dueOn);
  if (input.dueOn !== null && dueOn === null) throw invalid("a due date is a day as YYYY-MM-DD, in 2000 to 2099");
  store.write(() => {
    const table = tableOf(record.level);
    const current = { project, epic, topic }[record.level](store, record.id).dueOn;
    if (current === dueOn) return;
    const now = Date.now();
    store.run(`UPDATE ${table} SET due_on = ? WHERE id = ?`, dueOn, record.id);
    touch(store, record, author, now);
    if (record.level === "topic") systemEvent(store, record.id, { kind: "due", old: current, new: dueOn }, author, now);
  });
}

/** Whether the record still has a row, in the trash or not. */
export const recordExists = (store: Store, { level, id }: Owner) =>
  store.value(`SELECT 1 FROM ${tableOf(level)} WHERE id = ?`, id) !== undefined;

/** SQL: an import wrote at this time. */
const byImport = (at: string) => `EXISTS (SELECT 1 FROM import_parts p JOIN imports i ON i.id = p.import_id
  WHERE i.project_id = t.project_id AND ${at} BETWEEN p.started_at AND p.written_at)`;

/** The topic of the project that an agent wrote to last, and when. Imports do not count. */
export const lastAgentWrite = (store: Store, projectId: number): { id: number; title: string; at: number } | null =>
  store.get<{ id: number; title: string; at: number }>(
    `SELECT * FROM (
       SELECT t.id, t.title, max(
         CASE WHEN t.updated_by <> 'human' AND NOT ${byImport("t.updated_at")} THEN t.updated_at ELSE 0 END,
         coalesce((SELECT e.created_at FROM entries e WHERE e.topic_id = t.id AND e.deleted_at IS NULL
                     AND e.author <> 'human' AND NOT ${byImport("e.created_at")}
                     AND NOT EXISTS (SELECT 1 FROM import_items x WHERE x.kind = 'entry' AND x.record_id = e.id
                                       AND x.action = 'created')
                     ORDER BY e.created_at DESC LIMIT 1), 0)) AS at
       FROM topics t WHERE t.project_id = ? AND t.deleted_at IS NULL
     ) WHERE at > 0 ORDER BY at DESC, id DESC LIMIT 1`,
    projectId,
  ) ?? null;

type TopicRow = ReportRow & Omit<TopicSummary, "reportTo" | "reported">;

/** Topics of the table `t`; `rest` is the end of the query, with `e` for its epic. */
export function topicSummaries(store: Store, rest: string, ...params: SqlValue[]): TopicSummary[] {
  return store
    .all<TopicRow>(
      `SELECT t.id, t.project_id AS projectId, t.epic_id AS epicId, t.title, t.status, t.priority, t.position,
         t.updated_at AS updatedAt, t.updated_by AS updatedBy, t.due_on AS dueOn,
         ${reportContactCols("t")}, t.reported_at AS reportedAt
       FROM topics t LEFT JOIN epics e ON e.id = t.epic_id ${rest}`,
      ...params,
    )
    .map(({ reportId, reportName, reportTrashed, reportedAt, ...row }) => ({
      ...row,
      reportTo: contactRef({ reportId, reportName, reportTrashed }),
      reported: reportedAt !== null,
    }));
}

/**
 * Timeline entries by topic, system events excluded. Asked for the topics a
 * table shows, never for all of them: it reads every entry.
 */
export function entryCounts(store: Store, topicIds: readonly number[]): Record<number, number> {
  const rows = store.all<{ id: number; n: number }>(
    `SELECT topic_id AS id, count(*) AS n FROM entries
     WHERE topic_id IN (SELECT value FROM json_each(?)) AND deleted_at IS NULL AND kind <> 'system' GROUP BY topic_id`,
    JSON.stringify(topicIds),
  );
  return Object.fromEntries(rows.map(({ id, n }) => [id, n]));
}

/** Where each topic stands, in one line, for those that have a state. */
export function stateLines(store: Store, topicIds: readonly number[]): Record<number, string> {
  const rows = store.all<{ id: number; state: string }>(
    `SELECT id, substr(state, 1, 400) AS state FROM topics
     WHERE id IN (SELECT value FROM json_each(?)) AND state <> '' AND deleted_at IS NULL`,
    JSON.stringify(topicIds),
  );
  return Object.fromEntries(rows.map(({ id, state }) => [id, firstLine(state)]));
}

/** Loose topics, then each epic's in the epics' order. */
export const TREE_ORDER = "t.project_id, t.epic_id IS NOT NULL, e.position, t.epic_id, t.position, t.id";

export interface TopicFilter {
  projectId?: number;
  /** Null: topics outside any epic. */
  epicId?: number | null;
  /** None: every status. */
  statuses?: Status[];
  /** Only those due before this day, earliest first. */
  dueBefore?: IsoDate;
}

export function topics(store: Store, filter: TopicFilter, page?: PageRequest): Page<TopicSummary> {
  const { offset, limit } = clampPage(page);
  const conditions = ["t.deleted_at IS NULL"];
  const params: SqlValue[] = [];
  const add = (condition: string, ...values: SqlValue[]) => {
    conditions.push(condition);
    params.push(...values);
  };
  const { projectId, epicId, statuses = [], dueBefore } = filter;
  if (projectId !== undefined) add("t.project_id = ?", projectId);
  if (epicId !== undefined) add("t.epic_id IS ?", epicId);
  if (statuses.length > 0) add(`t.status IN (${statuses.map(() => "?").join(", ")})`, ...statuses);
  // A null date is never before another.
  if (dueBefore !== undefined) add("t.due_on < ?", dueBefore);
  const where = `WHERE ${conditions.join(" AND ")}`;
  const order = dueBefore === undefined ? TREE_ORDER : `t.due_on, ${TREE_ORDER}`;
  return {
    items: topicSummaries(store, `${where} ORDER BY ${order} LIMIT ? OFFSET ?`, ...params, limit, offset),
    total: store.value<number>(`SELECT count(*) FROM topics t ${where}`, ...params) ?? 0,
    offset,
  };
}

function treesOf(projects: ProjectSummary[], epics: ProjectEpic[], topics: TopicSummary[]): ProjectTree[] {
  const loose = Map.groupBy(
    topics.filter((t) => t.epicId === null),
    (t) => t.projectId,
  );
  const inEpic = Map.groupBy(topics, (t) => t.epicId);
  const byProject = Map.groupBy(epics, (e) => e.projectId);
  return projects.map((p) => ({
    project: p,
    looseTopics: loose.get(p.id) ?? [],
    epics: (byProject.get(p.id) ?? []).map(({ projectId: _, ...epic }) => ({
      epic,
      topics: inEpic.get(epic.id) ?? [],
    })),
  }));
}

/** Every project with its topics and epics, in order: the sidebar. */
export const trees = (store: Store): ProjectTree[] =>
  treesOf(projects(store), epics(store), topicSummaries(store, "WHERE t.deleted_at IS NULL ORDER BY t.position, t.id"));

export function tree(store: Store, projectId: number): ProjectTree {
  project(store, projectId);
  const topics = topicSummaries(
    store,
    "WHERE t.project_id = ? AND t.deleted_at IS NULL ORDER BY t.position, t.id",
    projectId,
  );
  const own = projects(store).filter((p) => p.id === projectId);
  return treesOf(own, epics(store, projectId), topics)[0] as ProjectTree;
}

// ---- order ----

interface Placed {
  id: number;
  position: number;
}

/** The table of a record that has an order, and its live siblings in it. */
function siblings(store: Store, ref: RecordRef): { table: string; rows: Placed[] } {
  const list = (table: string, scope: string, ...params: SqlValue[]) => ({
    table,
    rows: store.all<Placed>(
      `SELECT id, position FROM ${table} WHERE ${scope} AND deleted_at IS NULL ORDER BY position, id`,
      ...params,
    ),
  });
  switch (ref.kind) {
    case "project":
      project(store, ref.id);
      return list("projects", "TRUE");
    case "epic":
      return list("epics", "project_id = ?", epic(store, ref.id).projectId);
    case "topic": {
      const { projectId, epicId } = topic(store, ref.id);
      return list("topics", "project_id = ? AND epic_id IS ?", projectId, epicId);
    }
    case "folder": {
      const { owner } = folder(store, ref.id);
      return list("folders", ownedBy(owner.level), owner.id);
    }
    default:
      throw invalid(`${refId(ref)} cannot be reordered`);
  }
}

/** Where a record stands among its siblings: what `reorder` takes. */
export const orderIndex = (store: Store, record: RecordRef) =>
  siblings(store, record).rows.findIndex((row) => row.id === record.id);

/** Moves a record among its siblings. Only those that change place are stamped, so an import carries the order. */
export function reorder(store: Store, input: { record: RecordRef; index: number }, author: Author): void {
  store.write(() => {
    const { table, rows } = siblings(store, input.record);
    writeOrder(store, table, moveTo(rows, input.record.id, input.index), 0, author);
  });
}

/** `rows` with one of them at `index`, which stops at the ends. */
export function moveTo(rows: Placed[], id: number, index: number): Placed[] {
  const others = rows.filter((row) => row.id !== id);
  others.splice(Math.max(0, index), 0, ...rows.filter((row) => row.id === id));
  return others;
}

/** Numbers `rows` from `first`. Only inside a `write`. */
export function writeOrder(store: Store, table: string, rows: Placed[], first: number, author: Author): void {
  const now = Date.now();
  for (const [i, { id, position }] of rows.entries()) {
    if (position === first + i) continue;
    store.run(
      `UPDATE ${table} SET position = ?, updated_at = ?, updated_by = ? WHERE id = ?`,
      first + i,
      now,
      author,
      id,
    );
  }
}
