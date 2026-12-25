/** The table of topics of a project or an epic: what it lists, and what is done to a row. */
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { ProjectTree, TopicSummary } from "../../core/model.ts";
import type { Scope } from "../../core/store/questions.ts";
import { type CommandHandlers, useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { Button, Chip, type MenuOpener, PageState, type TopicGroupData, type TopicSort } from "../design/index.ts";
import { today, topicRow } from "../format.ts";
import { toggled } from "../group-folds.ts";
import { focusedRow } from "../list-keys.ts";
import { NO_RECORD, placeBeside } from "../tree/model.ts";
import { createTopic, reorderTo } from "./actions.ts";
import { useUnfold } from "./folds.tsx";
import { topicRecord, useRecordRows } from "./record-rows.tsx";
import { TitleEdit } from "./text-edit.tsx";
import {
  type Counts,
  filterOf,
  groupsOf,
  hasDates,
  LOOSE,
  nextSort,
  shownGroups,
  type TableView,
} from "./topic-table.ts";

const CHIPS = {
  blocked: "filter.blocked",
  idle: "filter.idle",
  done: "filter.done_week",
  decided: "filter.decided_week",
  created: "filter.created_week",
} as const;

const NO_IDS: number[] = [];

/** What the table needs beside the tree, asked for the topics of the page alone. */
function useCounts(projectId: number, topicIds: number[]) {
  const entries = useQuery("records.entryCounts", { topicIds }).data ?? {};
  const states = useQuery("records.stateLines", { topicIds }).data ?? {};
  const open = useQuery("questions.openByTopic", { id: projectId }).data ?? [];
  const questions = new Map(open.map((one) => [one.topicId, one.open]));
  return { counts: { entries, questions } satisfies Counts, states };
}

interface Props {
  owner: Scope;
  projectId: number;
  tree: ProjectTree | undefined;
  view: TableView;
  onView(patch: Partial<TableView>): void;
}

export function useTopics({ owner, projectId, tree, view, onView }: Props) {
  const app = useApp();
  const { t, preferences, go } = app;
  const { language } = preferences;
  const epicId = owner.level === "epic" ? owner.id : null;
  const table = useRef<HTMLDivElement>(null);
  const row = useMemo(() => focusedRow("topic", () => table.current), []);
  const unfold = useUnfold(owner.level);
  const [adding, setAdding] = useState(false);
  const rowAt = (id: number) =>
    table.current?.querySelector<HTMLElement>(`[data-focus="topic:${id}"]`) ?? (table.current as HTMLElement);
  const records = useRecordRows(({ id }) => rowAt(id));
  const unread = useQuery("seen.unread", null).data?.topics;

  const groups = tree ? groupsOf(tree, epicId) : [];
  const topics = groups.flatMap((group) => group.topics);
  const { counts, states } = useCounts(
    projectId,
    topics.map(({ id }) => id),
  );
  const chosen = useQuery("overview.lists", { scope: owner, filters: view.chip ? [view.chip] : [] }).data?.[0];
  const shown = shownGroups(groups, {
    ...{ view, today: today(), counts },
    chosen: chosen?.map(({ record }) => record.id) ?? NO_IDS,
  });

  const focusRow = (id: number) =>
    requestAnimationFrame(() => table.current?.querySelector<HTMLElement>(`[data-focus="topic:${id}"]`)?.focus());

  const rows: TopicGroupData[] = shown.map(({ id, title, progress: { done, total }, topics: listed }) => ({
    ...(title !== undefined && { title: title ?? t("tree.no_epic") }),
    ...{ id, done, total, progress: t("table.group_progress", { done, total }) },
    open: !view.folded.includes(id),
    rows: listed.map((topic) => ({
      ...topicRow(t, language, topic),
      state: states[topic.id],
      entries: counts.entries[topic.id],
      questions: counts.questions.get(topic.id),
      unread: unread?.includes(topic.id) ?? false,
      naming: records.naming(topicRecord(topic)),
    })),
  }));

  const rowMenu = (id: string, at: Parameters<MenuOpener>[0]) => {
    const topic = topics.find((one) => one.id === Number(id));
    if (topic) records.openMenu(topicRecord(topic), at);
  };

  const grouped = shown.every(({ id }) => id !== "all");
  const handlersOf = (topic: TopicSummary): CommandHandlers => {
    const record = topicRecord(topic);
    const idsIn = (all: typeof shown) =>
      all.map((group) => group.topics.map(({ id }) => id)).find((ids) => ids.includes(topic.id)) ?? [];
    const move = (by: -1 | 1) => {
      // Past those that the filter hides. Sorted or filtered by date, the rows are not in the order one arranges.
      const index = grouped ? placeBeside(idsIn(groups), idsIn(shown), topic.id, by) : null;
      return {
        run: () => index !== null && void reorderTo(app, record, index).then(() => focusRow(topic.id)),
        disabled: index === null,
      };
    };
    return {
      ...records.commands(record),
      "record.reorder_up": move(-1),
      "record.reorder_down": move(1),
    };
  };
  // With the focus on a row, the commands are for it, never for the page.
  useCommands((at) => {
    const topic = topics.find(({ id }) => `topic:${id}` === at.dataset.focus);
    return topic ? handlersOf(topic) : NO_RECORD;
  }, row);

  const add = () => {
    unfold("topics");
    setAdding(true);
  };
  const dated = hasDates(groups);
  const [wanted, setWanted] = useState(0);
  // Once the rows of a filter just set are there, the reader is taken to them.
  useEffect(() => {
    if (wanted === 0) return;
    const frame = requestAnimationFrame(() => {
      const at = table.current;
      at?.scrollIntoView({ block: "nearest" });
      at?.querySelector<HTMLElement>('[data-focus^="topic:"]')?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [wanted]);

  let empty: ReactNode;
  if (tree && topics.length === 0 && !adding) {
    empty = (
      <PageState
        title={t("topic.empty.heading")}
        text={owner.level === "project" ? t("topic.empty_project") : undefined}
        action={<Button onClick={add}>{t("topic.new")}</Button>}
      />
    );
  }
  return {
    add,
    isEmpty: tree !== undefined && topics.length === 0,
    /** Takes the reader to the table. */
    reveal() {
      unfold("topics");
      setWanted((n) => n + 1);
    },
    layer: records.layer,
    props: {
      groups: rows,
      topicCount: shown.reduce((n, group) => n + group.topics.length, 0),
      empty,
      sort: view.sort ?? undefined,
      onSort: (column: TopicSort["column"]) => onView({ sort: nextSort(view.sort, column) }),
      onNewTopic: add,
      tools: view.sort && (
        <Button variant="ghost" compact onClick={() => onView({ sort: null })}>
          {t("table.reset")}
        </Button>
      ),
      adding: adding && (
        <TitleEdit
          label={t("topic.new")}
          placeholder={t("topic.new")}
          value=""
          needed={t("topic.needs_title")}
          onSave={(title) =>
            createTopic(app, { projectId, epicId, title }).then((id) => {
              // Seen at once, whatever the table was filtered by or folded.
              onView({
                chip: null,
                filter: view.filter === "all" ? "all" : "open",
                folded: view.folded.filter((group) => group !== LOOSE),
              });
              if (id !== null) setTimeout(() => focusRow(id), 100);
              return id !== null;
            })
          }
          onClose={() => setAdding(false)}
        />
      ),
      topicsRef: table,
      chip: view.chip && (
        <Chip label={t(CHIPS[view.chip])} clearLabel={t("filter.clear")} onClear={() => onView({ chip: null })} />
      ),
      filter: filterOf(view, dated),
      onFilter: (filter: TableView["filter"]) => onView({ filter }),
      onToggleGroup: (id: string) => onView({ folded: toggled(view.folded, id) }),
      dated,
      onTopic: (id: string) => go({ page: "topic", id: Number(id) }),
      onTopicMenu: rowMenu,
    },
  };
}
