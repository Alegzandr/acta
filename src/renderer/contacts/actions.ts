/** What a person does to a contact, each with what undoes it. */
import type { Contact, ContactLevel } from "../../core/model.ts";
import type { ContactPatch } from "../../core/store/people.ts";
import { act } from "../act.ts";
import type { AppContext } from "../context.ts";
import { call } from "../data.ts";
import { contactChange, contactMove, created, deleted, keptApart, merged } from "../steps.ts";

export type ContactField = "name" | "jobTitle" | "company" | "addressNote";

export async function saveField(
  app: AppContext,
  contact: Contact,
  field: ContactField,
  text: string,
): Promise<boolean> {
  const patch: ContactPatch = field === "name" ? { name: text } : { [field]: text.trim() || null };
  const result = await act(
    app,
    "people.update",
    { id: contact.id, patch },
    { change: () => contactChange(contact, patch) },
  );
  return "ok" in result;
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
  const uses = await call("people.uses", { id: from });
  if (!("ok" in uses)) {
    app.toast(app.t("error.save"), "error");
    return false;
  }
  const records = uses.ok.map(({ record }) => record);
  const result = await act(
    app,
    "people.merge",
    { from, into: into.id },
    {
      change: (trace) => merged(from, into, records, trace),
      done: () => app.t("contact.merged", { name: into.name }),
    },
  );
  return "ok" in result;
}

export function keepBoth(app: AppContext, a: number, b: number): void {
  void act(app, "people.markDistinct", { a, b }, { change: () => keptApart(a, b) });
}

export async function removeContact(app: AppContext, id: number): Promise<boolean> {
  const record = { kind: "contact" as const, id };
  const result = await act(app, "trash.delete", record, {
    change: () => deleted(null, record),
    done: () => app.t("contact.deleted"),
  });
  return "ok" in result;
}
