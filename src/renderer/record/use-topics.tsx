/** The table of topics of a project or an epic: what it lists, and what is done to a row. */
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { ProjectTree, TopicSummary } from "../../core/model.ts";
import { type Status, shortId } from "../../core/model.ts";
import type { Scope } from "../../core/store/questions.ts";
import { useKeyNames } from "../commands/hints.ts";
import { iconOf } from "../commands/icons.ts";
import { type CommandHandlers, useCommands } from "../commands/use-commands.ts";
import { type AppContext, useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { Button, Chip, type MenuOpener, PageState, type TopicGroupData, type TopicSort } from "../design/index.ts";
import { today, topicRow } from "../format.ts";
import { toggled } from "../group-folds.ts";
import { focusedRow } from "../list-keys.ts";
import { usePlaces } from "../places.ts";
import { type MenuAction, useMenu } from "../vault/use-menu.tsx";
import { createTopic, remove, rename, reorder } from "./actions.ts";
import { epicActions, ownerOfTopic, type RecordFacts, statusActions, topicClosed, useRecordPickers } from "./facts.tsx";
import { useUnfold } from "./folds.tsx";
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
  const keyName = useKeyNames();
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
      onSave={(title) => rename(app, { owner: ownerOfTopic(topic.id), projectId }, topic.title, title)}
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
    const actions: MenuAction[] = [
      { label: t("common.open"), icon: iconOf("tab.open"), run: () => go({ page: "topic", id: topic.id }) },
      "line",
      { label: t("tree.rename"), icon: iconOf("record.rename"), keys: "F2", run: act.rename },
      {
        ...{ label: t("tree.set_status"), icon: iconOf("record.status"), keys: "S" },
        run: () => openMenu(at, t("tree.set_status"), statusActions(app, topic)),
      },
      { label: t("cmd.due_set"), icon: iconOf("record.due"), keys: "D", run: () => act.due(rowAt(topic.id)) },
      { label: t("cmd.report_set"), icon: iconOf("record.report"), keys: "R", run: () => act.report(rowAt(topic.id)) },
      {
        ...{ label: t("tree.move_epic"), icon: iconOf("record.move"), keys: "M" },
        run: () => openMenu(at, t("tree.move_epic"), epicActions(app, places, topic)),
      },
      { label: t("meta.copy_id"), icon: iconOf("record.copy_id"), run: act.copyId },
      "line",
      {
        label: t("common.delete"),
        icon: iconOf("record.delete"),
        danger: true,
        keys: keyName("Delete"),
        run: act.remove,
      },
    ];
    openMenu(at, topic.title, actions);
  };
  const rowAt = (id: number) =>
    table.current?.querySelector<HTMLElement>(`[data-focus="topic:${id}"]`) ?? (table.current as HTMLElement);

  // With the focus on a row, the keys are for it.
  const onRow = (run: (topic: TopicSummary, row: HTMLElement) => void) => ({
    run: () => {
      const focused = row.current?.dataset.focus;
      const topic = topics.find(({ id }) => `topic:${id}` === focused);
      if (topic) run(topic, rowAt(topic.id));
    },
  });
  const move = (by: -1 | 1) =>
    onRow(
      (topic) => void reorder(app, { owner: ownerOfTopic(topic.id), projectId }, by).then(() => focusRow(topic.id)),
    );
  const grouped = shown.every(({ id }) => id !== "all");
  const handlers: CommandHandlers = {
    "record.rename": onRow((topic) => acts(topic).rename()),
    "record.status": onRow((topic, row) => openMenu(row, t("tree.set_status"), statusActions(app, topic))),
    "record.due": onRow((topic, row) => acts(topic).due(row)),
    "record.report": onRow((topic, row) => acts(topic).report(row)),
    "record.move": onRow((topic, row) => openMenu(row, t("tree.move_epic"), epicActions(app, places, topic))),
    "record.delete": onRow((topic) => acts(topic).remove()),
    // Sorted or filtered by date, the rows are not in the order one arranges.
    "record.reorder_up": { ...move(-1), disabled: !grouped },
    "record.reorder_down": { ...move(1), disabled: !grouped },
  };
  useCommands(handlers, row);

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
    copyId: () => {
      void window.acta.copyText(shortId("topic", id));
      app.toast(app.t("common.copied"));
    },
  };
}
