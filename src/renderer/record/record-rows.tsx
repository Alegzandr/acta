/** What is done to a project, an epic or a topic from its row in a list: its commands, its menu, its new name. */
import { type ReactNode, useState } from "react";
import { type EpicSummary, type Owner, ownerId, type ProjectSummary, type TopicSummary } from "../../core/model.ts";
import type { CommandHandlers } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import type { MenuOpener } from "../design/index.ts";
import { ownerRoute, usePlaces } from "../places.ts";
import { type MenuAction, useMenu } from "../vault/use-menu.tsx";
import { remove, rename } from "./actions.ts";
import {
  allDone,
  epicActions,
  ownerOfTopic,
  priorityActions,
  type RecordFacts,
  recordCommands,
  statusActions,
  topicClosed,
  useRecordPickers,
} from "./facts.tsx";
import { useRecordMenu } from "./record-menu.ts";
import { TitleEdit } from "./text-edit.tsx";

export interface RecordRow extends RecordFacts {
  title: string;
}

const reportOf = ({ reportTo, reported, updatedAt }: Pick<TopicSummary, "reportTo" | "reported" | "updatedAt">) => ({
  ...{ to: reportTo, at: reported ? updatedAt : null, by: null },
});

export const topicRecord = (topic: TopicSummary): RecordRow => ({
  ...{ owner: ownerOfTopic(topic.id), projectId: topic.projectId, epicId: topic.epicId, title: topic.title },
  ...{ status: topic.status, priority: topic.priority, dueOn: topic.dueOn, report: reportOf(topic) },
  ...{ closed: topicClosed(topic.status) },
});
export const epicRecord = (projectId: number, epic: EpicSummary): RecordRow => ({
  ...{ owner: { level: "epic", id: epic.id }, projectId, epicId: epic.id, title: epic.title },
  ...{ status: null, priority: null, dueOn: epic.dueOn, report: reportOf(epic), closed: allDone(epic.progress) },
});
export const projectRecord = ({ id, title, dueOn, progress }: ProjectSummary): RecordRow => ({
  ...{ owner: { level: "project", id }, projectId: id, epicId: null, title },
  ...{ status: null, priority: null, dueOn, report: null, closed: allDone(progress) },
});

/** `rowAt`: the row of a record, for what hangs from it and to give it the keyboard back. */
export function useRecordRows(rowAt: (owner: Owner) => HTMLElement | null) {
  const app = useApp();
  const { t, go } = app;
  const places = usePlaces();
  const recordMenu = useRecordMenu();
  const [menu, openMenu] = useMenu();
  const [pickers, pick] = useRecordPickers();
  const [naming, setNaming] = useState<string | null>(null);

  const topicOf = ({ owner, projectId, epicId, status, priority }: RecordRow) =>
    status === null ? null : { id: owner.id, projectId, epicId, status, priority };
  const pickAt = (kind: "due" | "report", record: RecordRow) => {
    const at = rowAt(record.owner)?.getBoundingClientRect();
    if (at) pick({ kind, at, record });
  };
  const menuAt = (owner: Owner, label: string, actions: MenuAction[]) => {
    const at = rowAt(owner);
    if (at) openMenu(at, label, actions);
  };
  const removeRow = ({ owner, projectId }: RecordRow) => remove(app, { owner, projectId }, () => {});

  const commands = (record: RecordRow): CommandHandlers => {
    const { owner, report } = record;
    const topic = topicOf(record);
    return {
      ...recordCommands(app, record),
      "record.open_new_tab": { run: () => go(ownerRoute(owner), { newTab: true }) },
      "record.rename": { run: () => setNaming(ownerId(owner)) },
      "record.due": { run: () => pickAt("due", record) },
      ...(report && { "record.report": { run: () => pickAt("report", record) } }),
      ...(topic && {
        "record.status": { run: () => menuAt(owner, t("tree.set_status"), statusActions(app, topic)) },
        "record.priority": { run: () => menuAt(owner, t("tree.set_priority"), priorityActions(app, topic)) },
        "record.move": { run: () => menuAt(owner, t("tree.move_epic"), epicActions(app, places, topic)) },
      }),
      "record.delete": { run: () => removeRow(record) },
    };
  };

  return {
    commands,
    openMenu(record: RecordRow, at: Parameters<MenuOpener>[0]) {
      const { owner, title, report } = record;
      const topic = topicOf(record);
      const own = commands(record);
      openMenu(
        at,
        title,
        recordMenu(owner, {
          status: topic ? statusActions(app, topic) : undefined,
          priority: topic ? priorityActions(app, topic) : undefined,
          due: () => pickAt("due", record),
          report: report ? () => pickAt("report", record) : undefined,
          ...(owner.level !== "project" && { copyId: () => own["record.copy_id"]?.run() }),
          rename: () => setNaming(ownerId(owner)),
          epics: topic ? epicActions(app, places, topic) : undefined,
          remove: () => removeRow(record),
        }),
      );
    },
    /** The field in place of its title, while it is renamed. */
    naming({ owner, projectId, title }: RecordRow): ReactNode {
      return (
        naming === ownerId(owner) && (
          <TitleEdit
            label={t("tree.rename")}
            value={title}
            needed={t(`${owner.level}.needs_title`)}
            onSave={(to, gone) => rename(app, { owner, projectId }, title, to, gone)}
            onClose={() => {
              setNaming(null);
              // Left by a click elsewhere, the focus is there.
              requestAnimationFrame(() => document.activeElement === document.body && rowAt(owner)?.focus());
            }}
          />
        )
      );
    },
    layer: (
      <>
        {menu}
        {pickers}
      </>
    ),
  };
}
