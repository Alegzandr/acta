/** What a person does to a contact, each with what undoes it. */
import type { Contact, ContactLevel } from "../../core/model.ts";
import type { ContactPatch } from "../../core/store/people.ts";
import { act } from "../act.ts";
import type { AppContext } from "../context.ts";
import { call } from "../data.ts";
import { passRowOn } from "../list-keys.ts";
import { contactChange, contactMove, created, deleted, keptApart, merged } from "../steps.ts";
import { pushUndo, undoThis } from "../undo.ts";

export type ContactField = "name" | "jobTitle" | "company" | "email" | "addressNote";

export async function saveField(
  app: AppContext,
  contact: Contact,
  field: ContactField,
  text: string,
): Promise<boolean> {
  const patch: ContactPatch = field === "name" ? { name: text } : { [field]: text.trim() || null };
  const result = await act(app, "people.update", { id: contact.id, patch });
  if (!("ok" in result)) return false;
  // As it was stored: a name loses its double spaces.
  const after = await call("people.contact", { id: contact.id });
  if ("ok" in after) pushUndo(contactChange(contact, { [field]: after.ok[field] }));
  return true;
}

export async function createContact(app: AppContext, name: string, level: ContactLevel): Promise<number | null> {
  const change = (id: number) => created(null, { kind: "contact", id });
  const result = await act(app, "people.create", { name, level }, { change });
  return "ok" in result ? result.ok : null;
}

export function moveTo(app: AppContext, contact: Contact, level: ContactLevel): void {
  void act(app, "people.move", { id: contact.id, level }, { change: () => contactMove(contact, level) });
}

export async function mergeInto(app: AppContext, { id: from }: Contact, into: Contact): Promise<boolean> {
  const [mine, theirs] = await Promise.all([call("people.ties", { id: from }), call("people.ties", { id: into.id })]);
  if (!("ok" in mine && "ok" in theirs)) {
    app.toast(app.t("error.save"), "error");
    return false;
  }
  const result = await act(app, "people.merge", { from, into: into.id });
  if (!("ok" in result)) return false;
  const after = await call("people.contact", { id: into.id });
  const text = app.t("contact.merged", { name: into.name });
  if (!("ok" in after)) {
    app.toast(text);
    return true;
  }
  const change = merged({
    from,
    before: into,
    after: after.ok,
    ties: { from: mine.ok, into: theirs.ok },
    trace: result.ok,
  });
  pushUndo(change);
  app.toast(text, { label: app.t("common.undo"), run: () => undoThis(change) });
  return true;
}

export function keepBoth(app: AppContext, a: number, b: number): void {
  void act(app, "people.markDistinct", { a, b }, { change: () => keptApart(a, b) });
}

export async function removeContact(app: AppContext, id: number): Promise<boolean> {
  const record = { kind: "contact" as const, id };
  passRowOn();
  const result = await act(app, "trash.delete", record, {
    change: () => deleted(null, record),
    done: () => app.t("contact.deleted"),
  });
  return "ok" in result;
}
