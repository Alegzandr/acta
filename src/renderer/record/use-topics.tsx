/** The table of topics of a project or an epic: what it lists, and what is done to a row. */
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { ProjectTree, Status, TopicSummary } from "../../core/model.ts";
import type { Scope } from "../../core/store/questions.ts";
import { type CommandHandlers, useCommands } from "../commands/use-commands.ts";
import { type AppContext, useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { Button, Chip, type MenuOpener, PageState, type TopicGroupData, type TopicSort } from "../design/index.ts";
import { today, topicRow } from "../format.ts";
import { toggled } from "../group-folds.ts";
import { focusedRow } from "../list-keys.ts";
import { usePlaces } from "../places.ts";
import { NO_RECORD, placeBeside } from "../tree/model.ts";
import { useMenu } from "../vault/use-menu.tsx";
import { createTopic, remove, rename, reorderTo } from "./actions.ts";
import {
  epicActions,
  ownerOfTopic,
  type RecordFacts,
  recordCommands,
  statusActions,
  topicClosed,
  useRecordPickers,
} from "./facts.tsx";
import { useUnfold } from "./folds.tsx";
import { useRecordMenu } from "./record-menu.ts";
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
  const recordMenu = useRecordMenu();
  const { t, preferences, go } = app;
  const { language } = preferences;
  const epicId = owner.level === "epic" ? owner.id : null;
  const table = useRef<HTMLDivElement>(null);
  const row = useMemo(() => focusedRow("topic", () => table.current), []);
  const unfold = useUnfold(owner.level);
  const [adding, setAdding] = useState(false);
  const [naming, setNaming] = useState<number | null>(null);
  const [menu, openMenu] = useMenu();
  const [pickers, pick] = useRecordPickers();
  const places = usePlaces();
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

  const nameField = (topic: TopicSummary) => (
    <TitleEdit
      label={t("tree.rename")}
      value={topic.title}
      needed={t("topic.needs_title")}
      onSave={(title, gone) => rename(app, { owner: ownerOfTopic(topic.id), projectId }, topic.title, title, gone)}
      onClose={() => {
        setNaming(null);
        // Left by a click elsewhere, the focus is there.
        requestAnimationFrame(() => document.activeElement === document.body && focusRow(topic.id));
      }}
    />
  );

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
      naming: naming === topic.id && nameField(topic),
    })),
  }));

  const acts = (topic: TopicSummary) => rowActs(app, topic, () => setNaming(topic.id), pick);
  const rowMenu = (id: string, at: Parameters<MenuOpener>[0]) => {
    const topic = topics.find((one) => one.id === Number(id));
    if (!topic) return;
    const act = acts(topic);
    openMenu(
      at,
      topic.title,
      recordMenu(ownerOfTopic(topic.id), {
        status: statusActions(app, topic),
        due: () => act.due(rowAt(topic.id)),
        report: () => act.report(rowAt(topic.id)),
        copyId: () => act.commands["record.copy_id"]?.run(),
        rename: act.rename,
        epics: epicActions(app, places, topic),
        remove: act.remove,
      }),
    );
  };
  const rowAt = (id: number) =>
    table.current?.querySelector<HTMLElement>(`[data-focus="topic:${id}"]`) ?? (table.current as HTMLElement);

  const grouped = shown.every(({ id }) => id !== "all");
  const handlersOf = (topic: TopicSummary): CommandHandlers => {
    const act = acts(topic);
    const at = () => rowAt(topic.id);
    const idsIn = (all: typeof shown) =>
      all.map((group) => group.topics.map(({ id }) => id)).find((ids) => ids.includes(topic.id)) ?? [];
    const move = (by: -1 | 1) => {
      // Past those that the filter hides. Sorted or filtered by date, the rows are not in the order one arranges.
      const index = grouped ? placeBeside(idsIn(groups), idsIn(shown), topic.id, by) : null;
      return {
        run: () => index !== null && void reorderTo(app, act.record, index).then(() => focusRow(topic.id)),
        disabled: index === null,
      };
    };
    return {
      ...act.commands,
      "record.open_new_tab": { run: () => go({ page: "topic", id: topic.id }, { newTab: true }) },
      "record.rename": { run: act.rename },
      "record.status": { run: () => openMenu(at(), t("tree.set_status"), statusActions(app, topic)) },
      "record.due": { run: () => act.due(at()) },
      "record.report": { run: () => act.report(at()) },
      "record.move": { run: () => openMenu(at(), t("tree.move_epic"), epicActions(app, places, topic)) },
      "record.delete": { run: act.remove },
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
    layer: (
      <>
        {menu}
        {pickers}
      </>
    ),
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

function rowActs(
  app: AppContext,
  topic: TopicSummary,
  naming: () => void,
  pick: ReturnType<typeof useRecordPickers>[1],
) {
  const { id, projectId, epicId, dueOn, reportTo, reported } = topic;
  const status: Status = topic.status;
  const owner = ownerOfTopic(id);
  const record: RecordFacts = {
    ...{ owner, projectId, epicId, status, dueOn, closed: topicClosed(status) },
    report: { to: reportTo, at: reported ? topic.updatedAt : null, by: null },
  };
  const at = (row: HTMLElement) => row.getBoundingClientRect();
  return {
    rename: naming,
    due: (row: HTMLElement) => pick({ kind: "due", at: at(row), record }),
    report: (row: HTMLElement) => pick({ kind: "report", at: at(row), record }),
    remove: () => remove(app, { owner, projectId }, () => {}),
    record,
    commands: recordCommands(app, record),
  };
}
