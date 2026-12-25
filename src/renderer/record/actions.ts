/** What a person does to a project, an epic or a topic, each with what undoes it. */
import type { IsoDate } from "../../core/date.ts";
import type { WireError } from "../../core/error.ts";
import type { Entry, EntryKind, Owner, Priority, Report, Status, Topic } from "../../core/model.ts";
import { act, liftText } from "../act.ts";
import type { AppContext } from "../context.ts";
import { call } from "../data.ts";
import { saveError } from "../disk-reason.ts";
import { passRowOn } from "../list-keys.ts";
import { type Person, pickedOf } from "../people.ts";
import {
  created,
  deleted,
  dueChange,
  entryChange,
  epicChange,
  orderChange,
  placeChange,
  priorityChange,
  reportChange,
  reportedChange,
  statusChange,
  textChange,
  titleChange,
} from "../steps.ts";
import { type Change, pushUndo, undoThis } from "../undo.ts";

export interface OwnerIn {
  owner: Owner;
  projectId: number;
}

export async function rename(
  app: AppContext,
  { owner, projectId }: OwnerIn,
  from: string,
  title: string,
  /** Its field went away: with a record deleted meanwhile, there is nothing to say. */
  gone = false,
): Promise<boolean> {
  const said = {
    change: () => titleChange(projectId, owner, from, title),
    failed: (error: WireError) => (gone && error.code === "not_found" ? null : saveError(app.t, error)),
  };
  const args = { id: owner.id, patch: { title } };
  const written =
    owner.level === "topic"
      ? await act(app, "records.updateTopic", args, said)
      : owner.level === "epic"
        ? await act(app, "records.updateEpic", args, said)
        : await act(app, "records.updateProject", args, said);
  return "ok" in written;
}

export async function saveText(
  app: AppContext,
  { owner, projectId }: OwnerIn,
  field: "description" | "state",
  { text, base, stored }: { text: string; base: string; stored: string },
): Promise<boolean> {
  const change = () => textChange(projectId, owner, field, stored, text);
  return "ok" in (await act(app, "records.saveText", { owner, field, text, base }, { change }));
}

export function setStatus(app: AppContext, topic: Pick<Topic, "id" | "projectId" | "status">, status: Status): void {
  const { id, projectId, status: from } = topic;
  if (status === from) return;
  void act(
    app,
    "records.updateTopic",
    { id, patch: { status } },
    {
      change: () => statusChange(projectId, id, from, status),
    },
  );
}

export function setPriority(
  app: AppContext,
  { id, projectId, priority: from }: Pick<Topic, "id" | "projectId" | "priority">,
  priority: Priority | null,
): void {
  if (priority === from) return;
  void act(
    app,
    "records.updateTopic",
    { id, patch: { priority } },
    { change: () => priorityChange(projectId, id, from, priority) },
  );
}

export function setDue(app: AppContext, { owner, projectId }: OwnerIn, from: IsoDate | null, to: IsoDate | null): void {
  if (from === to) return;
  void act(
    app,
    "records.setDue",
    { record: owner, dueOn: to },
    { change: () => dueChange(projectId, owner, from, to) },
  );
}

type Reporting = { kind: "topic" | "epic"; id: number };

export function setReportTo(
  app: AppContext,
  projectId: number,
  record: Reporting,
  from: Report,
  to: Person | null,
): void {
  void act(
    app,
    "people.reportTo",
    { record, to: pickedOf(to) },
    {
      change: (contactId) => reportChange(projectId, record, from, contactId),
      failed: (error) =>
        error.code === "out_of_scope" || error.code === "not_found"
          ? app.t("contact.out_of_scope", { name: to?.name ?? "" })
          : saveError(app.t, error),
    },
  );
}

/** Marked as reported to the person of the record, or no longer. */
export function setReported(
  app: AppContext,
  projectId: number,
  record: Reporting,
  to: number,
  reported: boolean,
): void {
  void act(
    app,
    "people.setReported",
    { record, reported },
    {
      change: () => reportedChange(projectId, record, to, reported),
    },
  );
}

/** Moves a topic, to the end of the epic or to `index` in it, and says which contacts it widened. */
export async function moveTopic(
  app: AppContext,
  { id, projectId, epicId }: Pick<Topic, "id" | "projectId" | "epicId">,
  to: number | null,
  index?: number,
): Promise<void> {
  if (to === epicId) return;
  const record = { kind: "topic" as const, id };
  const from = index === undefined ? undefined : await call("records.orderIndex", record);
  const result = await act(app, "records.updateTopic", { id, patch: { epicId: to } });
  if (!("ok" in result)) return;
  const placed = index === undefined ? undefined : await act(app, "records.reorder", { record, index });
  const change: Change =
    index !== undefined && from && "ok" in from && placed && "ok" in placed
      ? placeChange(projectId, id, { epicId, index: from.ok }, { epicId: to, index })
      : epicChange(projectId, id, epicId, to);
  // Kept at once: the sentence is asked for after.
  pushUndo(change);
  const lifted = await liftText(app, result.ok);
  if (!lifted) return;
  change.undone = lifted.undone;
  app.toast(lifted.done, { label: app.t("common.undo"), run: () => undoThis(change) });
}

export function remove(app: AppContext, { owner, projectId }: OwnerIn, leave: () => void): void {
  const { level, id } = owner;
  const record = { kind: level, id };
  passRowOn();
  void act(app, "trash.delete", record, {
    // A project's own pages go with it.
    change: () => deleted(level === "project" ? null : projectId, record),
    done: () => app.t(`${level}.deleted`),
  }).then((result) => {
    if ("ok" in result) leave();
  });
}

export async function createTopic(
  app: AppContext,
  input: { projectId: number; epicId: number | null; title: string },
): Promise<number | null> {
  const result = await act(app, "records.createTopic", input, {
    change: (id) => created(input.projectId, { kind: "topic", id }),
  });
  return "ok" in result ? result.ok : null;
}

/** To a place among its siblings, counted without it. */
export async function reorderTo(app: AppContext, { owner, projectId }: OwnerIn, index: number): Promise<void> {
  const record = { kind: owner.level, id: owner.id };
  const at = await call("records.orderIndex", record);
  if (!("ok" in at)) return app.toast(app.t("error.save"), "error");
  if (index < 0) return;
  const result = await act(app, "records.reorder", { record, index });
  // At the end of the list, it stays where it is.
  const now = "ok" in result ? await call("records.orderIndex", record) : at;
  if ("ok" in now && now.ok !== at.ok) pushUndo(orderChange(projectId, record, at.ok, now.ok));
}

export async function editEntry(
  app: AppContext,
  projectId: number,
  entry: Entry,
  after: { kind: Exclude<EntryKind, "system">; text: string },
): Promise<boolean> {
  const result = await act(
    app,
    "timeline.updateEntry",
    { id: entry.id, ...after },
    {
      change: () => entryChange(projectId, entry, { ...after, text: after.text.trim() }),
      failed: () => app.t("error.save_entry"),
    },
  );
  return "ok" in result;
}

export function deleteEntry(app: AppContext, projectId: number, id: number): void {
  const record = { kind: "entry" as const, id };
  passRowOn();
  void act(app, "trash.delete", record, {
    change: () => deleted(projectId, record),
    done: () => app.t("entry.deleted"),
  });
}
