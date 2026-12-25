/** What a person does to a note, each with what undoes it. */
import { type Note, shortId } from "../../core/model.ts";
import type { FilingPlace } from "../../core/store/filing.ts";
import type { Route } from "../../shared/route.ts";
import { act } from "../act.ts";
import type { AppContext } from "../context.ts";
import { call } from "../data.ts";
import { passRowOn } from "../list-keys.ts";
import { type Person, pickedOf } from "../people.ts";
import { deleted, filingChange, noteReportChange, noteTextChange, unfiled } from "../steps.ts";
import { pushUndo } from "../undo.ts";

/** Files a note. The reader stays with the notes left: what was made of this one is named, and opens from there. */
export async function file(app: AppContext, note: Note, to: FilingPlace): Promise<void> {
  passRowOn();
  const result = await act(app, "notes.fileAt", { id: note.id, to });
  if (!("ok" in result)) return;
  const { created, answered: before, carried, note: filed } = result.ok;
  const after = before && (await call("questions.question", { id: before.id }));
  const answered = before && after && "ok" in after ? { before, after: after.ok } : null;
  pushUndo(filingChange(filed, { created, answered, carried }));
  if (created?.kind === "topic" || created?.kind === "epic") {
    const { kind, id } = created;
    const made = await call(`records.${kind}`, { id });
    const words = [app.t("inbox.filed_as"), shortId(kind, id), "ok" in made && made.ok.title];
    app.toast(words.filter(Boolean).join(" "), {
      label: app.t("common.open"),
      run: () => app.go({ page: kind, id } satisfies Route),
    });
  }
}

export function unfile(app: AppContext, note: Note): void {
  passRowOn();
  void act(app, "notes.unfile", { id: note.id }, { change: () => unfiled(note) });
}

export async function editNote(app: AppContext, note: Note, text: string): Promise<boolean> {
  const result = await act(app, "notes.update", { id: note.id, text }, { change: () => noteTextChange(note, text) });
  return "ok" in result;
}

export function removeNote(app: AppContext, { id, projectId }: Note): void {
  const record = { kind: "note" as const, id };
  passRowOn();
  void act(app, "trash.delete", record, {
    change: () => deleted(projectId, record),
    done: () => app.t("note.deleted"),
  });
}

export function reportNote(app: AppContext, note: Note, person: Person | null): void {
  void act(
    app,
    "people.reportTo",
    { record: { kind: "note", id: note.id }, to: pickedOf(person) },
    {
      change: (contactId) => noteReportChange(note, contactId),
      failed: ({ code }) =>
        app.t(code === "out_of_scope" ? "contact.out_of_scope" : "error.save", { name: person?.name ?? "" }),
    },
  );
}
