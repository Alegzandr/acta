/**
 * The rows of the tree and where they are (docs/design/layout.md 4.2.1).
 * Everything here is a function of the records and of what is folded: only the
 * rows in view are drawn, so their places are counted, not measured.
 */

import type { IsoDate } from "../../core/date.ts";
import {
  type EpicSummary,
  isOpen,
  type Owner,
  ownerId,
  PRIORITIES,
  type ProjectSummary,
  type ProjectTree,
  STATUSES,
  type TopicSummary,
} from "../../core/model.ts";
import type { Route } from "../../shared/route.ts";
import type { CommandHandlers } from "../commands/use-commands.ts";

export type TreeRow = { key: string; depth: 0 | 1 | 2 } & (
  | { kind: "project"; projectId: number; open: boolean; record: ProjectSummary }
  | { kind: "epic"; projectId: number; open: boolean; record: EpicSummary }
  | { kind: "topic"; projectId: number; record: TopicSummary }
  | { kind: "inbox" | "knowledge" | "vault"; projectId: number }
  /** The closed topics of a group, under it while open. */
  | { kind: "closed"; projectId: number; open: boolean; topics: TopicSummary[] }
  /** All an epic without a topic holds. */
  | { kind: "new"; projectId: number; epicId: number }
);

export interface Folds {
  /** Projects and epics: `P-1`, `E-2`. */
  folded: string[];
  /** Groups whose closed topics are shown: `P-1.tree`, `E-2.tree`. */
  unfolded: string[];
}
const closedKey = (group: string) => `${group}.tree`;

interface Shown {
  /** Projects that hold vault entries. */
  vaults: number[];
  knowledge: boolean;
}

export function treeRows(trees: ProjectTree[], folds: Folds, { vaults, knowledge }: Shown): TreeRow[] {
  const folded = new Set(folds.folded);
  const unfolded = new Set(folds.unfolded);
  const rows: TreeRow[] = [];
  const topicRow = (record: TopicSummary, depth: 1 | 2): TreeRow => ({
    ...{ key: `T-${record.id}`, kind: "topic", depth },
    ...{ projectId: record.projectId, record },
  });
  const pushTopics = (projectId: number, group: string, topics: TopicSummary[], depth: 1 | 2) => {
    const closed = topics.filter(({ status }) => !isOpen(status));
    for (const topic of topics) if (isOpen(topic.status)) rows.push(topicRow(topic, depth));
    if (closed.length === 0) return;
    const key = closedKey(group);
    const open = unfolded.has(key);
    rows.push({ key, kind: "closed", depth, projectId, open, topics: closed });
    if (open) rows.push(...closed.map((topic) => topicRow(topic, depth)));
  };
  for (const { project, looseTopics, epics } of trees) {
    const projectId = project.id;
    const key = `P-${projectId}`;
    const open = !folded.has(key);
    rows.push({ key, kind: "project", depth: 0, projectId, open, record: project });
    if (!open) continue;
    const place = (kind: "inbox" | "knowledge" | "vault") =>
      rows.push({ key: `${kind}-${projectId}`, kind, depth: 1, projectId });
    place("inbox");
    if (knowledge) place("knowledge");
    if (vaults.includes(projectId)) place("vault");
    pushTopics(projectId, key, looseTopics, 1);
    for (const { epic, topics } of epics) {
      const epicKey = `E-${epic.id}`;
      const shown = !folded.has(epicKey);
      rows.push({ key: epicKey, kind: "epic", depth: 1, projectId, open: shown, record: epic });
      if (!shown) continue;
      if (topics.length === 0) rows.push({ key: `new-${epic.id}`, kind: "new", depth: 2, projectId, epicId: epic.id });
      else pushTopics(projectId, epicKey, topics, 2);
    }
  }
  return rows;
}

export function routeOf(row: TreeRow): Route | null {
  switch (row.kind) {
    case "project":
    case "epic":
    case "topic":
      return { page: row.kind, id: row.record.id };
    case "inbox":
    case "vault":
      return { page: row.kind, id: row.projectId };
    case "knowledge":
      return { page: "knowledge", owner: { level: "project", id: row.projectId } };
    default:
      return null;
  }
}

/** The record a row stands for: what can be renamed, moved and deleted. */
export const ownerOf = (row: TreeRow | undefined): Owner | null =>
  row && (row.kind === "project" || row.kind === "epic" || row.kind === "topic")
    ? { level: row.kind, id: row.record.id }
    : null;

/** The project, epic and topic a record is in, as keys of rows, widest first; empty when it is gone. */
export function pathTo(trees: ProjectTree[], owner: Owner): string[] {
  for (const { project, looseTopics, epics } of trees) {
    const top = `P-${project.id}`;
    if (owner.level === "project" && owner.id === project.id) return [top];
    if (owner.level === "topic" && looseTopics.some(({ id }) => id === owner.id)) return [top, ownerId(owner)];
    for (const { epic, topics } of epics) {
      const key = `E-${epic.id}`;
      if (owner.level === "epic" && owner.id === epic.id) return [top, key];
      if (owner.level === "topic" && topics.some(({ id }) => id === owner.id)) return [top, key, ownerId(owner)];
    }
  }
  return [];
}

/** What a page's row is, and the rows it is under. A page without a row has its project's place at most. */
export function placeOf(trees: ProjectTree[], route: Route | null): { path: string[]; key: string | null } {
  const none = { path: [], key: null };
  if (!route) return none;
  const at = (owner: Owner) => {
    const path = pathTo(trees, owner);
    return { path, key: path.at(-1) ?? null };
  };
  switch (route.page) {
    case "project":
    case "epic":
    case "topic":
      return at({ level: route.page, id: route.id });
    case "inbox":
    case "vault": {
      if (route.id === null) return none;
      const { path } = at({ level: "project", id: route.id });
      return path.length > 0 ? { path, key: `${route.page}-${route.id}` } : none;
    }
    case "knowledge": {
      const found = at(route.owner);
      return route.owner.level === "project" && found.key ? { ...found, key: `knowledge-${route.owner.id}` } : found;
    }
    case "questions":
    case "newDocument":
      return { ...at(route.owner), key: null };
    default:
      return none;
  }
}

/** Unfolds what hides the row of a page, as if the person had. Null when nothing does. */
export function revealed(trees: ProjectTree[], folds: Folds, route: Route | null): Folds | null {
  const { path, key } = placeOf(trees, route);
  // The row itself may stay folded.
  const above = path.filter((one) => one !== key);
  const folded = folds.folded.filter((one) => !above.includes(one));
  const topic = trees
    .flatMap(({ looseTopics, epics }) => [...looseTopics, ...epics.flatMap(({ topics }) => topics)])
    .find(({ id }) => `T-${id}` === key);
  const group = topic && !isOpen(topic.status) ? closedKey(above.at(-1) ?? "") : null;
  const unfolded = group && !folds.unfolded.includes(group) ? [...folds.unfolded, group] : folds.unfolded;
  if (folded.length === folds.folded.length && unfolded === folds.unfolded) return null;
  return { folded, unfolded };
}

// ---- signals ----

interface Unread {
  topics: number[];
  kb: { projectId: number }[];
  imports: { projectId: number }[];
}
/** Claude Code filled it, and neither its page nor the Imports page was shown since. Folded or not. */
export const hasNewImport = (row: TreeRow, unread: Unread | undefined): boolean =>
  row.kind === "project" && (unread?.imports.some(({ projectId }) => projectId === row.projectId) ?? false);

/** Claude Code wrote it since it was last shown. A folded row says it for what it hides. */
export function isUnread(row: TreeRow, tree: ProjectTree | undefined, unread: Unread | undefined): boolean {
  if (!unread) return false;
  const some = (topics: TopicSummary[]) => topics.some(({ id }) => unread.topics.includes(id));
  const kb = () => unread.kb.some(({ projectId }) => projectId === row.projectId);
  switch (row.kind) {
    case "topic":
      return some([row.record]);
    case "knowledge":
      return kb();
    case "closed":
      return !row.open && some(row.topics);
    case "epic":
      return !row.open && some(tree?.epics.find(({ epic }) => epic.id === row.record.id)?.topics ?? []);
    case "project":
      return (
        !row.open && tree !== undefined && (kb() || [tree.looseTopics, ...tree.epics.map((e) => e.topics)].some(some))
      );
    default:
      return false;
  }
}

/** Only its own date, and only while there is something left to do. */
export function dueMark(row: TreeRow, today: IsoDate): "late" | "today" | null {
  if (row.kind !== "project" && row.kind !== "epic" && row.kind !== "topic") return null;
  const { dueOn } = row.record;
  if (!dueOn || dueOn > today) return null;
  if (row.kind === "topic") {
    if (!isOpen(row.record.status)) return null;
  } else if (row.record.progress.total > 0 && row.record.progress.done === row.record.progress.total) return null;
  return dueOn < today ? "late" : "today";
}

// ---- places ----

/** `--height-row-tree`. */
export const ROW = 36;
const AFTER_PLACES = 4;
const BEFORE_PROJECT = 12;

export interface Laid {
  tops: number[];
  height: number;
}
/** A space after a project's places, and after an unfolded project: folded ones read as one list. */
export function layRows(rows: TreeRow[]): Laid {
  const isPlace = (row: TreeRow | undefined) =>
    row?.kind === "inbox" || row?.kind === "knowledge" || row?.kind === "vault";
  let y = 0;
  const tops = rows.map((row, i) => {
    const previous = rows[i - 1];
    if (row.kind === "project") y += previous && previous.kind !== "project" ? BEFORE_PROJECT : 0;
    else if (isPlace(previous) && !isPlace(row)) y += AFTER_PLACES;
    const top = y;
    y += ROW;
    return top;
  });
  return { tops, height: y };
}

/** The row at that height, or the next one when it is in a space. */
function firstBelow({ tops }: Laid, y: number): number {
  let low = 0;
  let high = tops.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((tops[middle] as number) + ROW <= y) low = middle + 1;
    else high = middle;
  }
  return low;
}

export interface Seen {
  top: number;
  height: number;
}
/** The rows to draw: those in view, and half a view on either side. */
export function drawn(laid: Laid, { top, height }: Seen): { from: number; to: number } {
  const from = firstBelow(laid, top - height / 2);
  return { from, to: Math.min(laid.tops.length, firstBelow(laid, top + height * 1.5) + 1) };
}

/** The project of the rows in view, once its own row is above them, and how far the next one pushes it up. */
export function sticky(rows: TreeRow[], laid: Laid, top: number): { index: number; y: number } | null {
  let index = Math.min(firstBelow(laid, top), rows.length - 1);
  while (index >= 0 && !(rows[index]?.kind === "project" && (laid.tops[index] as number) < top)) index--;
  const row = rows[index];
  if (row?.kind !== "project" || !row.open) return null;
  let next = index + 1;
  while (next < rows.length && rows[next]?.kind !== "project") next++;
  if (next === index + 1 || (laid.tops[next - 1] as number) + ROW <= top) return null;
  return { index, y: next < rows.length ? Math.min(0, (laid.tops[next] as number) - top - ROW) : 0 };
}

/** The least scrolling that shows a row whole, below the project that sticks. Null when it is. */
export function scrollTo(rows: TreeRow[], laid: Laid, index: number, { top, height }: Seen): number | null {
  const at = laid.tops[index];
  if (at === undefined) return null;
  const cover = rows[index]?.kind === "project" ? 0 : ROW;
  if (at - cover < top) return Math.max(0, at - cover);
  return at + ROW > top + height ? at + ROW - height : null;
}

/** Where to scroll so that the row at the top of the view stays there when others come or go above it. */
export function anchored(before: { rows: TreeRow[]; laid: Laid }, rows: TreeRow[], laid: Laid, top: number): number {
  const first = firstBelow(before.laid, top);
  const now = rows.findIndex(({ key }) => key === before.rows[first]?.key);
  return now < 0 ? top : Math.max(0, top + (laid.tops[now] as number) - (before.laid.tops[first] as number));
}

// ---- keys ----

const nothing = { run() {}, disabled: true };
/** For a row one cannot rename, move or delete here: the Edit menu would do it to the page in front. */
export const NOT_THE_PAGE: CommandHandlers = {
  "record.rename": nothing,
  "record.move": nothing,
  "record.delete": nothing,
};
/** For one that is moved and deleted by commands of its own, but has no name to type. */
export const NO_NAME: CommandHandlers = { "record.rename": nothing };
/** For a row that is no record: without these, its keys would act on the page in front. */
export const NO_RECORD: CommandHandlers = {
  ...NOT_THE_PAGE,
  "record.open_new_tab": nothing,
  "record.due": nothing,
  "record.due_clear": nothing,
  "record.report": nothing,
  "record.report_clear": nothing,
  "record.reported": nothing,
  "record.copy_id": nothing,
  "record.status": nothing,
  ...Object.fromEntries(STATUSES.map((status) => [`record.status.${status}`, nothing])),
  "record.priority": nothing,
  ...Object.fromEntries([...PRIORITIES, "none"].map((priority) => [`record.priority.${priority}`, nothing])),
  "record.reorder_up": nothing,
  "record.reorder_down": nothing,
};

export const parentIndex = (rows: TreeRow[], at: number): number =>
  rows.findLastIndex((row, i) => i < at && row.depth < (rows[at]?.depth ?? 0));

export function titleOf(row: TreeRow): string {
  return "record" in row ? row.record.title : "";
}
/** The next title that starts so, round the end. */
export function startingWith(rows: TreeRow[], from: number, typed: string): number {
  const text = typed.toLowerCase();
  const order = [...rows.keys()].map((i) => (from + i) % rows.length);
  return (
    order.find((i) =>
      titleOf(rows[i] as TreeRow)
        .toLowerCase()
        .startsWith(text),
    ) ?? -1
  );
}

/** The records beside one, in the stored order, the closed ones included. */
export function siblings(trees: ProjectTree[], { level, id }: Owner): number[] {
  if (level === "project") return trees.map(({ project }) => project.id);
  for (const { epics, looseTopics } of trees) {
    const groups =
      level === "epic"
        ? [epics.map(({ epic }) => epic.id)]
        : [looseTopics, ...epics.map(({ topics }) => topics)].map((topics) => topics.map((topic) => topic.id));
    const own = groups.find((ids) => ids.includes(id));
    if (own) return own;
  }
  return [];
}

/** The new place, among `stored`, of one that passes its neighbour among those shown. Null at either end. */
export function placeBeside(stored: number[], shown: number[], id: number, by: -1 | 1): number | null {
  const next = shown[shown.indexOf(id) + by];
  return next === undefined ? null : stored.indexOf(next);
}

/** The same for a row of the tree. */
export function neighbourPlace(trees: ProjectTree[], rows: TreeRow[], owner: Owner, by: -1 | 1): number | null {
  const stored = siblings(trees, owner);
  const own = new Set(stored);
  const shown = rows.flatMap((row) => {
    const one = ownerOf(row);
    return one?.level === owner.level && own.has(one.id) ? [one.id] : [];
  });
  return placeBeside(stored, shown, owner.id, by);
}

// ---- dragging ----

export interface Drop {
  /** For a topic, the epic it ends in. */
  epicId: number | null;
  /** Its place among its new siblings. */
  index: number;
  show: { line: number; depth: number } | { onto: number };
}

/**
 * Where a row lands with the pointer at `y`. A topic goes between two topics of
 * its project, onto an epic or onto the project itself (at the end), an epic
 * between the epics of its project, a project between projects. Null: nowhere,
 * or where it is.
 */
export function dropAt(trees: ProjectTree[], rows: TreeRow[], laid: Laid, dragged: TreeRow, y: number): Drop | null {
  const owner = ownerOf(dragged);
  const at = firstBelow(laid, y);
  const row = rows[at];
  if (!owner || !row) return null;
  const top = (i: number) => laid.tops[i] as number;
  const upper = y < top(at) + ROW / 2;
  const own = siblings(trees, owner);
  /** Without the one dragged. */
  const place = (ids: number[], other: number, after: boolean) =>
    ids.filter((id) => id !== owner.id).indexOf(other) + (after ? 1 : 0);

  if (dragged.kind === "topic") {
    const tree = trees.find(({ project }) => project.id === dragged.projectId);
    if (!tree || row.projectId !== dragged.projectId) return null;
    const { epicId } = dragged.record;
    let drop: Drop;
    if (row.kind === "topic") {
      if (row.record.id === owner.id) return null;
      const index = place(siblings(trees, { level: "topic", id: row.record.id }), row.record.id, !upper);
      const line = upper ? top(at) : top(at) + ROW;
      drop = { epicId: row.record.epicId, index, show: { line, depth: row.depth } };
    } else if (row.kind === "epic" || row.kind === "project") {
      const into = row.kind === "epic" ? row.record.id : null;
      const group = row.kind === "epic" ? tree.epics.find(({ epic }) => epic.id === into)?.topics : tree.looseTopics;
      const index = (group ?? []).filter(({ id }) => id !== owner.id).length;
      drop = { epicId: into, index, show: { onto: at } };
    } else return null;
    return drop.epicId === epicId && drop.index === own.indexOf(owner.id) ? null : drop;
  }

  // Over anything a record holds, it lands after the whole of it.
  const depth = dragged.kind === "epic" ? 1 : 0;
  let head = at;
  while (head >= 0 && (rows[head] as TreeRow).depth > depth) head--;
  const over = rows[head];
  if (over?.kind !== dragged.kind || (dragged.kind === "epic" && over.projectId !== dragged.projectId)) return null;
  const other = "record" in over ? over.record.id : 0;
  if (other === owner.id) return null;
  const after = head !== at || !upper;
  const index = place(own, other, after);
  if (index === own.indexOf(owner.id)) return null;
  let end = head;
  while (rows[end + 1] && (rows[end + 1] as TreeRow).depth > depth) end++;
  return { epicId: null, index, show: { line: after ? top(end) + ROW : top(head), depth } };
}
