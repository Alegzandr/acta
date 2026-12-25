import { FolderOpen, Layers, UserRound } from "lucide-react";
import { lazy, type ReactNode, Suspense, useEffect, useRef, useState } from "react";
import type { IsoDate } from "../../core/date.ts";
import {
  folderName,
  isOpen,
  type Owner,
  PRIORITIES,
  type Priority,
  type Report,
  STATUSES,
  type Status,
  shortId,
} from "../../core/model.ts";
import { dateText } from "../../shared/i18n/time.ts";
import { iconOf } from "../commands/icons.ts";
import { useCommandItem } from "../commands/menu-item.ts";
import type { CommandHandlers } from "../commands/use-commands.ts";
import { type AppContext, useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { AddFact, DueText, Fact, PriorityBadge, StatusBadge, StatusGlyph } from "../design/index.ts";
import { exchangeDialog } from "../exchange/state.ts";
import { activate, addFolder } from "../folders/actions.ts";
import type { FolderStart } from "../folders/dialog.tsx";
import { due } from "../format.ts";
import type { Anchor } from "../markdown/popover.tsx";
import { writeMessage } from "../messages/open.ts";
import { DatePicker } from "../pickers/date-picker.tsx";
import { PersonPicker } from "../pickers/person-field.tsx";
import { type Places, usePlaces } from "../places.ts";
import { openAddTranscript } from "../transcripts/open.ts";
import { type MenuAction, useMenu } from "../vault/use-menu.tsx";
import {
  moveTopic,
  type OwnerIn,
  remove,
  setDue,
  setPriority,
  setReported,
  setReportTo,
  setStatus,
} from "./actions.ts";

/** What the head of a page, a row of the table and their menus need of a record. */
export interface RecordFacts extends OwnerIn {
  epicId: number | null;
  /** Null for an epic and a project. */
  status: Status | null;
  /** Of a topic, when it has one. */
  priority: Priority | null;
  dueOn: IsoDate | null;
  /** Null for a project, which reports to no one. */
  report: Report | null;
  /** Nothing is left to do: its date is never late. */
  closed: boolean;
}

export const statusActions = (app: AppContext, record: { id: number; projectId: number; status: Status }) =>
  STATUSES.map(
    (status, i): MenuAction => ({
      label: app.t(`status.${status}`),
      lead: <StatusGlyph status={status} />,
      keys: `${i + 1}`,
      checked: status === record.status,
      run: () => setStatus(app, record, status),
    }),
  );

type Ranked = { id: number; projectId: number; priority: Priority | null };
const LEVELS = [...PRIORITIES, null] as const;

export const priorityActions = (app: AppContext, record: Ranked) =>
  LEVELS.map(
    (priority, i) =>
      ({
        label: app.t(`priority.${priority ?? "none"}`),
        keys: `${i + 1}`,
        checked: priority === record.priority,
        run: () => setPriority(app, record, priority),
      }) satisfies MenuAction,
  );

/** Out of any epic, then each epic of the project. */
export const epicActions = (
  app: AppContext,
  places: Places,
  topic: { id: number; projectId: number; epicId: number | null },
): MenuAction[] => [
  {
    label: app.t("tree.no_epic"),
    checked: topic.epicId === null,
    run: () => void moveTopic(app, topic, null),
  },
  ...(places.tree(topic.projectId)?.epics ?? []).map(
    ({ epic }): MenuAction => ({
      label: epic.title,
      icon: Layers,
      checked: epic.id === topic.epicId,
      run: () => void moveTopic(app, topic, epic.id),
    }),
  ),
];

/** What is done to a record at once, by its page, its row in a table or in the tree: all of them, so that none is for another record. */
export function recordCommands(app: AppContext, record: RecordFacts): CommandHandlers {
  const { owner, projectId, status, priority, dueOn, report } = record;
  const { level, id } = owner;
  const person = report?.to;
  return {
    "record.due_clear": { run: () => setDue(app, record, dueOn, null), disabled: !dueOn },
    "record.copy_id": {
      run() {
        void window.acta.copyText(shortId(level, id));
        app.toast(app.t("common.copied"));
      },
    },
    ...(report &&
      level !== "project" && {
        "record.report_clear": {
          run: () => setReportTo(app, projectId, { kind: level, id }, report, null),
          disabled: !person,
        },
        "record.reported": {
          args: { done: Number(report.at !== null) },
          run: () => person && setReported(app, projectId, { kind: level, id }, person.id, report.at === null),
          disabled: !person,
          checked: report.at !== null,
        },
      }),
    ...(status !== null &&
      Object.fromEntries(
        STATUSES.map((one) => [
          `record.status.${one}`,
          { run: () => setStatus(app, { id, projectId, status }, one), checked: one === status },
        ]),
      )),
    ...(status !== null &&
      Object.fromEntries(
        LEVELS.map((one) => [
          `record.priority.${one ?? "none"}`,
          { run: () => setPriority(app, { id, projectId, priority }, one), checked: one === priority },
        ]),
      )),
  };
}

type Picking = { kind: "due" | "report"; at: Anchor; record: RecordFacts };

/** The two pickers of a record, over a page or a row: what draws them, and what opens each. */
export function useRecordPickers(): [ReactNode, (picking: Picking) => void] {
  const app = useApp();
  const { t } = app;
  const [picking, pick] = useState<Picking | null>(null);
  const close = () => pick(null);
  if (!picking) return [null, pick];
  const { kind, at, record } = picking;
  const { owner, projectId, epicId, dueOn, report } = record;
  if (kind === "due") {
    return [
      <DatePicker
        key="due"
        label={t("prop.due")}
        at={at}
        current={dueOn}
        onPick={(day) => setDue(app, record, dueOn, day)}
        onClose={close}
      />,
      pick,
    ];
  }
  if (!report || owner.level === "project") return [null, pick];
  const target = { kind: owner.level, id: owner.id };
  return [
    <PersonPicker
      key="report"
      label={t("prop.report_to")}
      place={{ projectId, epicId }}
      at={at}
      current={report.to}
      onPick={(person) => setReportTo(app, projectId, target, report, person)}
      onClose={close}
    />,
    pick,
  ];
}

interface HeadProps {
  record: RecordFacts;
  onRename(): void;
  /** The page of a record deleted here has nothing left to show. */
  onDeleted(): void;
}

/** Loaded when the folders are first opened. */
const FoldersDialog = lazy(() => import("../folders/dialog.tsx").then((module) => ({ default: module.FoldersDialog })));

/** The facts under the title of a page, what they open, and what the page does with a key or from the palette. */
export function useRecordHead({ record, onRename, onDeleted }: HeadProps) {
  const app = useApp();
  const { t, go, preferences } = app;
  const item = useCommandItem();
  const { language } = preferences;
  const { owner, projectId, epicId, status, priority, dueOn, report, closed } = record;
  const places = usePlaces();
  const [menu, openMenu] = useMenu();
  const [pickers, pick] = useRecordPickers();
  const seen = useQuery("folders.visible", { owner }).data;
  const folder = seen?.find(({ active }) => active);
  const none = seen?.length === 0;
  const [folders, setFolders] = useState<{ start?: FolderStart } | null>(null);
  const line = useRef<HTMLDivElement>(null);

  const { level, id } = owner;
  const topic = status === null ? null : { id, projectId, epicId, status, priority };
  const person = report?.to;
  /** From a key, a picker hangs from its fact, or from the line when the fact is not there yet. */
  const anchor = (fact: string) =>
    line.current?.querySelector<HTMLElement>(`[data-fact=${fact}] > button`) ??
    line.current?.querySelector<HTMLElement>(".a-fact") ??
    (line.current?.parentElement as HTMLElement);
  const pickAt = (kind: Picking["kind"], at: HTMLElement) => pick({ kind, at: at.getBoundingClientRect(), record });
  const statusMenu = (at: HTMLElement) => topic && openMenu(at, t("tree.set_status"), statusActions(app, topic));
  /** "+ Priority" and the fact take each other's place: the focus goes to the one that is there. */
  const ranked = useRef(false);
  const priorityMenu = (at: HTMLElement) =>
    topic &&
    openMenu(
      at,
      t("tree.set_priority"),
      priorityActions(app, topic).map((action) => ({
        ...action,
        run: () => {
          ranked.current = !action.checked;
          action.run();
        },
      })),
    );
  // biome-ignore lint/correctness/useExhaustiveDependencies: once the priority has changed
  useEffect(() => {
    if (ranked.current && document.activeElement === document.body) anchor("priority").focus();
    ranked.current = false;
  }, [priority]);
  const moveMenu = (at: HTMLElement) => topic && openMenu(at, t("tree.move_epic"), epicActions(app, places, topic));
  /** With no folder anywhere, it is the project's: every page then has one. */
  const newFolder = async () => {
    const path = await window.acta.pickFolder();
    if (path) await addFolder(app, projectId, none ? { level: "project", id: projectId } : owner, path);
  };
  const folderMenu = (at: HTMLElement) =>
    openMenu(
      at,
      t("cmd.folder_switch"),
      (seen ?? []).map((one) => ({
        ...{ label: folderName(one.folder), checked: one.active },
        run: () => void (one.active || activate(app, projectId, owner, one.folder.id)),
      })),
    );
  const reportMenu = (at: HTMLElement) =>
    person &&
    level !== "project" &&
    openMenu(at, t("prop.report_to"), [
      {
        label: t(report.at === null ? "report.mark" : "report.unmark"),
        icon: iconOf("record.reported"),
        run: () => person && setReported(app, projectId, { kind: level, id }, person.id, report.at === null),
      },
      {
        label: t("contact.go", { name: person.name }),
        icon: UserRound,
        run: () => go({ page: "contact", id: person.id }),
      },
      "line",
      {
        label: t("cmd.report_set"),
        icon: iconOf("record.report"),
        keys: "R",
        run: () => pickAt("report", anchor("report")),
      },
      {
        label: t("cmd.report_clear"),
        icon: iconOf("record.report_clear"),
        run: () => setReportTo(app, projectId, { kind: level, id }, report, null),
      },
    ]);

  const dueNow = due(t, language, dueOn);
  const dateOnly = dueOn && dateText(language, new Date(`${dueOn}T00:00:00`));
  const facts = (
    <div ref={line} className="a-facts-line">
      {status && (
        <span data-fact="status">
          <Fact onEdit={statusMenu} tooltip={t("tree.set_status")} keys="S">
            <StatusBadge status={status} label={t(`status.${status}`)} />
          </Fact>
        </span>
      )}
      {topic && priority && (
        <span data-fact="priority">
          <Fact onEdit={priorityMenu} label={t("prop.priority")} tooltip={t("tree.set_priority")} keys="P">
            <PriorityBadge priority={priority} label={t(`priority.${priority}`)} closed={closed} />
          </Fact>
        </span>
      )}
      {dueNow && (
        <span data-fact="due">
          <Fact onEdit={(at) => pickAt("due", at)} label={t("prop.due")} tooltip={dueNow.tooltip} keys="D">
            {closed ? dateOnly : <DueText due={{ ...dueNow, tooltip: undefined }} />}
          </Fact>
        </span>
      )}
      {person && (
        <span data-fact="report">
          <Fact
            onEdit={reportMenu}
            icon={UserRound}
            label={t("prop.report_to")}
            tooltip={
              report.at === null
                ? t("report.pending")
                : t("report.done", { date: dateText(language, new Date(report.at)) })
            }
            keys="R"
          >
            {person.name}
          </Fact>
        </span>
      )}
      {topic && epicId === null && (places.tree(projectId)?.epics.length ?? 0) > 0 && (
        <AddFact label={t("prop.epic")} keys="M" onAdd={() => moveMenu(anchor("status"))} />
      )}
      {folder && (
        <span data-fact="folder">
          <Fact icon={FolderOpen} tooltip={folder.folder.path} onEdit={() => setFolders({})}>
            {folderName(folder.folder)}
          </Fact>
        </span>
      )}
      {none && <AddFact label={t("folders.set")} onAdd={() => setFolders({})} />}
      {topic && !priority && (
        <AddFact label={t("prop.priority")} keys="P" onAdd={() => priorityMenu(anchor("priority"))} />
      )}
      {!dueOn && <AddFact label={t("prop.add_due")} keys="D" onAdd={() => pickAt("due", anchor("due"))} />}
      {report && !person && (
        <AddFact label={t("prop.add_report_to")} keys="R" onAdd={() => pickAt("report", anchor("report"))} />
      )}
    </div>
  );

  const own = recordCommands(app, record);
  const write = { run: () => writeMessage(app, owner) };
  const commands: CommandHandlers = {
    ...own,
    "message.write": write,
    "record.rename": { run: onRename },
    "record.due": { run: () => pickAt("due", anchor("due")) },
    "transcript.add": { run: () => openAddTranscript(owner) },
    "folder.show_all": { run: () => setFolders({}) },
    "folder.set": { run: () => void newFolder(), disabled: !none },
    "folder.add": { run: () => void newFolder(), disabled: !folder },
    "folder.switch": { run: () => folderMenu(anchor("folder")), disabled: (seen?.length ?? 0) < 2 },
    ...Object.fromEntries(
      (
        [
          ["commit_mode", "settings"],
          ["settings", "settings"],
          ["pull", "pull"],
          ["fetch", "fetch"],
          ["branch", "branch"],
          ["new_branch", "new_branch"],
        ] as const
      ).map(([name, start]) => [`folder.${name}`, { run: () => setFolders({ start }), disabled: !folder }]),
    ),
    "record.delete": { run: () => remove(app, record, onDeleted), keyless: true },
    ...(report &&
      level !== "project" && {
        "record.report": { run: () => pickAt("report", anchor("report")) },
      }),
    ...(topic && {
      "record.status": { run: () => statusMenu(anchor("status")) },
      "record.priority": { run: () => priorityMenu(anchor("priority")) },
      "record.move": { run: () => moveMenu(anchor("status")) },
    }),
  };

  /** The page's own menu, at the end of its head. */
  const more = (at: HTMLElement) =>
    openMenu(at, t("common.more"), [
      ...(topic ? [item("record.priority", { submenu: priorityActions(app, topic) })] : []),
      item("record.due", { run: () => pickAt("due", anchor("due")), ...(!dueOn && { label: t("prop.add_due") }) }),
      ...(report && !person ? [item("record.report", { run: () => pickAt("report", anchor("report")) })] : []),
      ...(level === "project" ? [] : [item("record.copy_id", { run: () => own["record.copy_id"]?.run() })]),
      "line",
      item("transcript.add", { run: () => openAddTranscript(owner) }),
      item("message.write", write),
      "line",
      item("data.handover", {
        detail: t("cmd.handover_hint"),
        run: () => exchangeDialog.set({ kind: "handover", record: owner }),
      }),
      ...(level === "project"
        ? [
            item("data.client", {
              detail: t("cmd.client_hint"),
              run: () => exchangeDialog.set({ kind: "client", projectId }),
            }),
          ]
        : []),
      "line",
      item("record.rename", { run: onRename }),
      ...(topic ? [item("record.move", { submenu: epicActions(app, places, topic) })] : []),
      "line",
      item("record.delete", { run: () => remove(app, record, onDeleted), keyless: true }),
    ]);

  return {
    facts,
    more,
    commands,
    layer: (
      <>
        {menu}
        {pickers}
        {folders && (
          <Suspense>
            <FoldersDialog {...folders} owner={owner} projectId={projectId} onClose={() => setFolders(null)} />
          </Suspense>
        )}
      </>
    ),
  };
}

/** An epic or a project is closed once every topic that counts is done. */
export const allDone = ({ done, total }: { done: number; total: number }) => total > 0 && done === total;
export const topicClosed = (status: Status) => !isOpen(status);
export const ownerOfTopic = (id: number): Owner => ({ level: "topic", id });
