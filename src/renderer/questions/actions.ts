import type { IsoDate } from "../../core/date.ts";
import type { Owner, Question } from "../../core/model.ts";
import { act, liftText } from "../act.ts";
import { openCapture } from "../capture/open.ts";
import type { AppContext } from "../context.ts";
import { call } from "../data.ts";
import { saveError } from "../disk-reason.ts";
import { passRowOn } from "../list-keys.ts";
import { type Person, pickedOf } from "../people.ts";
import { deleted, questionChange, questionOrder } from "../steps.ts";
import { type Change, pushUndo, undoThis } from "../undo.ts";

/** Its undo puts the question back exactly as it was: what it is now has to be read first. */
async function kept(before: Question): Promise<Change | null> {
  const after = await call("questions.question", { id: before.id });
  if (!("ok" in after)) return null;
  const change = questionChange(before, after.ok);
  pushUndo(change);
  return change;
}

/** What it is just before a change: one held open on the page may have been answered since. */
async function current(question: Question): Promise<Question> {
  const now = await call("questions.question", { id: question.id });
  return "ok" in now ? now.ok : question;
}

/** Answered now; what was heard is a note, linked to it, which Claude Code files. */
export async function markAnswered(app: AppContext, question: Question): Promise<void> {
  const { id, projectId } = question;
  passRowOn();
  const result = await act(app, "questions.answer", { id, answer: question.answer });
  if (!("ok" in result)) return;
  await kept(question);
  openCapture({ answers: { questionId: id, projectId } });
}

export async function editAnswer(app: AppContext, question: Question, answer: string): Promise<boolean> {
  const before = await current(question);
  const result = await act(app, "questions.answer", { id: question.id, answer });
  if ("ok" in result) await kept(before);
  return "ok" in result;
}

export async function setExpected(app: AppContext, question: Question, expectedOn: IsoDate | null): Promise<void> {
  if ("ok" in (await act(app, "questions.setExpected", { id: question.id, expectedOn }))) await kept(question);
}

export async function drop(app: AppContext, question: Question): Promise<void> {
  passRowOn();
  if ("ok" in (await act(app, "questions.drop", { id: question.id }))) await kept(question);
}

export async function reopen(app: AppContext, question: Question): Promise<void> {
  passRowOn();
  if ("ok" in (await act(app, "questions.reopen", { id: question.id }))) await kept(question);
}

export async function move(app: AppContext, question: Question, to: Owner): Promise<void> {
  passRowOn();
  const result = await act(app, "questions.move", { id: question.id, to });
  if (!("ok" in result)) return;
  const change = await kept(question);
  const lifted = await liftText(app, result.ok);
  if (!change || !lifted) return;
  change.undone = lifted.undone;
  app.toast(lifted.done, { label: app.t("common.undo"), run: () => undoThis(change) });
}

/** `index` among the open ones of its owner. */
export function reorder(app: AppContext, { id, projectId }: Question, from: number, to: number): void {
  void act(app, "questions.reorder", { id, index: to }, { change: () => questionOrder(projectId, id, from, to) });
}

export function remove(app: AppContext, { id, projectId }: Question): void {
  const record = { kind: "question" as const, id };
  passRowOn();
  void act(app, "trash.delete", record, {
    change: () => deleted(projectId, record),
    done: () => app.t("question.deleted"),
  });
}

/** Only what was changed: the rest may have been meanwhile. */
export interface Revision {
  text?: string;
  askedTo?: Person | null;
  expectedOn?: IsoDate | null;
}

/** Why it was not saved: "person" when the one it is asked of is no longer seen from there. */
export async function revise(
  app: AppContext,
  question: Question,
  { askedTo, ...rest }: Revision,
): Promise<"saved" | "person" | "failed"> {
  let person = false;
  const input = { id: question.id, ...rest, ...(askedTo !== undefined && { askedTo: pickedOf(askedTo) }) };
  const before = await current(question);
  const result = await act(app, "questions.revise", input, {
    failed: (error) => {
      const { code } = error;
      person = code === "out_of_scope" || (code === "not_found" && askedTo?.id != null);
      return person ? null : saveError(app.t, error);
    },
  });
  if (!("ok" in result)) return person ? "person" : "failed";
  await kept(before);
  return "saved";
}
