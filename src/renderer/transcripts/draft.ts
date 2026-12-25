/**
 * What was typed in "Add a transcript", kept until it is added or given up
 * (docs/design/components-transcripts.md 5, Follow-ups). Not the text itself:
 * it is pasted or dropped again.
 */
import { type IsoDate, parseIsoDate } from "../../core/date.ts";
import type { ContactSummary } from "../../core/model.ts";
import type { Person } from "../people.ts";
import { withPerson } from "./model.ts";

export interface AddDraft {
  /** Null while it is the one proposed. */
  title: string | null;
  day: IsoDate | null;
  /** Chosen by hand. */
  people: readonly Person[];
}

/** "" when nothing was typed or chosen. `visible`: ids are used again after a purge, so a contact is kept by its uuid. */
export function draftText({ title, day, people }: AddDraft, visible: readonly ContactSummary[]): string {
  if (!title?.trim() && day === null && people.length === 0) return "";
  const kept = people.map(({ id, name }) => {
    if (id === null) return { name };
    return { name, uuid: visible.find(({ contact }) => contact.id === id)?.contact.uuid ?? null };
  });
  return JSON.stringify({ title, day, people: kept });
}

/** As it was left, without the contacts that are gone since. */
export function readDraft(text: string, visible: readonly ContactSummary[]): AddDraft {
  const none: AddDraft = { title: null, day: null, people: [] };
  if (!text) return none;
  let kept: { title?: unknown; day?: unknown; people?: unknown } | null;
  try {
    kept = JSON.parse(text);
  } catch {
    return none;
  }
  const people = (Array.isArray(kept?.people) ? kept.people : []).flatMap((one: unknown): Person[] => {
    const { name, uuid } = (one ?? {}) as { name?: unknown; uuid?: unknown };
    if (typeof name !== "string") return [];
    if (uuid === undefined) return [{ id: null, name }];
    const found = visible.find(({ contact }) => contact.uuid === uuid && contact.deletedAt === null)?.contact;
    return found ? [{ id: found.id, name: found.name }] : [];
  });
  return {
    title: typeof kept?.title === "string" ? kept.title : null,
    day: typeof kept?.day === "string" ? parseIsoDate(kept.day) : null,
    people: people.reduce<Person[]>(withPerson, []),
  };
}

/** What of a draft reads as a note, should it have to be kept as one. */
export const draftTitle = (text: string): string => readDraft(text, []).title ?? "";
