/** The topics of a project or an epic, as their table lists them (docs/design/components-records.md 5). */
import { addDays, type IsoDate } from "../../core/date.ts";
import { isOpen, type Progress, type ProjectTree, priorityRank, type TopicSummary } from "../../core/model.ts";
import type { OverviewFilter } from "../../core/store/overview.ts";
import type { TopicFilter, TopicSort } from "../design/index.ts";

/** Set from a number of the Overview, in the place of the filter. */
export type Chip = Extract<OverviewFilter, "blocked" | "idle" | "done" | "decided" | "created">;

export interface TableView {
  filter: TopicFilter;
  sort: TopicSort | null;
  chip: Chip | null;
  /** Groups folded, by id. */
  folded: string[];
}
export const FRESH: TableView = { filter: "open", sort: null, chip: null, folded: [] };

export interface Group {
  id: string;
  /** Null for the topics outside any epic, undefined for one list without groups. */
  title: string | null | undefined;
  progress: Progress;
  topics: TopicSummary[];
}

/** The group of the topics outside any epic. */
export const LOOSE = "loose";

const progressOf = (topics: TopicSummary[]): Progress => {
  const counted = topics.filter(({ status }) => status !== "dropped");
  return { done: counted.filter(({ status }) => status === "done").length, total: counted.length };
};

/** An epic's topics are one list; a project's are grouped, once it has epics. */
export function groupsOf({ looseTopics, epics }: ProjectTree, epicId: number | null): Group[] {
  if (epicId !== null) {
    const topics = epics.find(({ epic }) => epic.id === epicId)?.topics ?? [];
    return [{ id: `E-${epicId}`, title: undefined, progress: progressOf(topics), topics }];
  }
  const title = epics.length > 0 ? null : undefined;
  const loose: Group = { id: LOOSE, title, progress: progressOf(looseTopics), topics: looseTopics };
  const rest = epics.map(({ epic, topics }) => ({
    ...{ id: `E-${epic.id}`, title: epic.title },
    ...{ progress: epic.progress, topics },
  }));
  return looseTopics.length > 0 ? [loose, ...rest] : rest;
}

const WEEK = 7;
/** Late topics are part of what must be done this week. */
const matches = (filter: TopicFilter, { status, dueOn }: TopicSummary, today: IsoDate) => {
  if (filter === "all") return true;
  if (filter === "closed") return !isOpen(status);
  if (!isOpen(status)) return false;
  if (filter === "open") return true;
  return dueOn !== null && dueOn < (filter === "overdue" ? today : addDays(today, WEEK));
};

export interface Counts {
  entries: Record<number, number>;
  questions: ReadonlyMap<number, number>;
}

/** Topics without a priority or a date come last both ways, and equal ones keep the tree's order. */
function sorted(topics: TopicSummary[], { column, descending }: TopicSort, counts: Counts): TopicSummary[] {
  const way = descending ? -1 : 1;
  const compare = (a: TopicSummary, b: TopicSummary): number => {
    switch (column) {
      case "title":
        return way * a.title.localeCompare(b.title, undefined, { sensitivity: "base", numeric: true });
      case "priority":
        if (!a.priority || !b.priority) return Number(!a.priority) - Number(!b.priority);
        // Down from the most pressing.
        return way * (priorityRank(b.priority) - priorityRank(a.priority));
      case "due":
        if (!a.dueOn || !b.dueOn) return Number(!a.dueOn) - Number(!b.dueOn);
        return way * a.dueOn.localeCompare(b.dueOn);
      case "updated":
        return way * (a.updatedAt - b.updatedAt);
      case "entries":
        return way * ((counts.entries[a.id] ?? 0) - (counts.entries[b.id] ?? 0));
      case "questions":
        return way * ((counts.questions.get(a.id) ?? 0) - (counts.questions.get(b.id) ?? 0));
    }
  };
  return topics.toSorted(compare);
}

interface Shown {
  view: TableView;
  today: IsoDate;
  counts: Counts;
  /** The topics behind the chip, in their own order. */
  chosen: number[];
}

export const hasDates = (groups: Group[]) => groups.some(({ topics }) => topics.some(({ dueOn }) => dueOn !== null));

/** Without a date left, the filters on dates mean nothing: back to Open. */
export const filterOf = ({ filter }: TableView, dated: boolean): TopicFilter =>
  !dated && (filter === "overdue" || filter === "week") ? "open" : filter;

/** What the table lists: grouped in the tree's order, or one list when it is sorted, filtered by date or chosen. */
export function shownGroups(groups: Group[], { view, today, counts, chosen }: Shown): Group[] {
  const filter = filterOf(view, hasDates(groups));
  const all = groups.flatMap(({ topics }) => topics);
  const list = (topics: TopicSummary[]): Group[] =>
    topics.length > 0 ? [{ id: "all", title: undefined, progress: progressOf(topics), topics }] : [];
  if (view.chip) {
    const byId = new Map(all.map((topic) => [topic.id, topic]));
    const topics = chosen.flatMap((id) => byId.get(id) ?? []);
    return list(view.sort ? sorted(topics, view.sort, counts) : topics);
  }
  const kept = (topics: TopicSummary[]) => topics.filter((topic) => matches(filter, topic, today));
  const byDate = filter === "overdue" || filter === "week";
  const sort = view.sort ?? (byDate ? ({ column: "due", descending: false } as const) : null);
  if (sort) return list(sorted(kept(all), sort, counts));
  return groups.map((group) => ({ ...group, topics: kept(group.topics) })).filter(({ topics }) => topics.length > 0);
}

/** A first click sorts the way one looks for: the latest and the most pressing first, the earliest due first. */
export function nextSort(now: TopicSort | null, column: TopicSort["column"]): TopicSort {
  if (now?.column === column) return { column, descending: !now.descending };
  return { column, descending: column !== "title" && column !== "due" };
}
