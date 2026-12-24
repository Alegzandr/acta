/**
 * What the human typed and has not saved, kept in the encrypted database so
 * that no crash, quit or closed page loses it. The keys start with a record
 * (`T-42.description`), and go with it when it is purged.
 */
import { invalid } from "../error.ts";
import type { Author } from "../model.ts";
import { addNote } from "./notes.ts";
import { project } from "./records.ts";
import type { Store } from "./store.ts";

const PLACE = /^(?:[A-Z]{1,2}-\d{1,15}|capture)$/;
const FIELD = /^[a-z_]{1,20}(?:_\d{1,15})?$/;

const valid = (key: string) => {
  const [place = "", field, ...rest] = key.split(".");
  return PLACE.test(place) && (field === undefined || FIELD.test(field)) && rest.length === 0;
};

function draftKey(key: string): string {
  if (!valid(key)) throw invalid("not the key of a draft");
  return `draft.${key}`;
}

/** The drafts of a page by field, `entry_7` for those of an item: `T-42`, `capture`. */
export function drafts(store: Store, place: string): Record<string, string> {
  if (!PLACE.test(place)) throw invalid("not the place of a draft");
  const found = Object.fromEntries(store.localValues(`draft.${place}.`));
  const own = store.localValue(`draft.${place}`);
  if (own !== null) found[""] = own;
  // The Rust app kept one entry and one question of a page, as `[id, text]`.
  for (const field of ["entry", "question"]) {
    const item = legacyItem(found[field]);
    delete found[field];
    if (item) found[`${field}_${item[0]}`] ??= item[1];
  }
  // And a contact's field with what it was typed over, as `[text, before]`.
  if (place.startsWith("C-")) {
    for (const [field, value] of Object.entries(found)) {
      const pair = parsed(value);
      if (!Array.isArray(pair) || pair.length !== 2) continue;
      const [text, before]: unknown[] = pair;
      if (typeof text === "string" && typeof before === "string") found[field] = text;
    }
  }
  return found;
}

const parsed = (raw: string): unknown => {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
};

function legacyItem(raw: string | undefined): [number, string] | null {
  if (raw === undefined) return null;
  const value = parsed(raw);
  return Array.isArray(value) && Number.isSafeInteger(value[0]) && typeof value[1] === "string"
    ? [value[0], value[1]]
    : null;
}

/** Null drops it. Always false: nothing on screen reads the drafts again. */
export function setDraft(store: Store, { key, value }: { key: string; value: string | null }): false {
  const name = draftKey(key);
  store.write(() => {
    if (store.localValue(name) !== value) store.setLocalValue(name, value);
    // What the Rust app left of the same page gives way.
    const legacy = /^(.+\.(?:entry|question))_\d+$/.exec(name)?.[1];
    if (legacy && store.localValue(legacy) !== null) store.setLocalValue(legacy, null);
  });
  return false;
}

/** Where the item of a draft can still be corrected: a note, only in the inbox. */
const ITEMS: Record<string, string> = {
  entry: "entries WHERE deleted_at IS NULL",
  question: "questions WHERE deleted_at IS NULL",
  note: "notes WHERE deleted_at IS NULL AND filed_at IS NULL",
};

/**
 * The drafts of a page whose entry, question or note is gone, or a note filed, become notes of
 * the inbox: what was typed is never lost. Returns how many.
 */
export function settleDrafts(
  store: Store,
  { place, projectId }: { place: string; projectId: number },
  author: Author,
): number | false {
  const orphans = Object.entries(drafts(store, place)).filter(([field]) => {
    const [, kind = "", id] = /^([a-z]+)_(\d+)$/.exec(field) ?? [];
    const live = ITEMS[kind];
    return live !== undefined && store.value(`SELECT 1 FROM ${live} AND id = ?`, Number(id)) === undefined;
  });
  if (orphans.length === 0) return false;
  store.write(() => {
    for (const [field, text] of orphans) {
      setDraft(store, { key: `${place}.${field}`, value: null });
      draftToNote(store, { projectId, text }, author);
    }
  });
  return orphans.length;
}

/** A text no editor may keep: its draft is that of another editor. */
export function draftToNote(
  store: Store,
  { projectId, text }: { projectId: number; text: string },
  author: Author,
): number | false {
  if (!text.trim()) return false;
  return addNote(store, { projectId: project(store, projectId).id, text }, author);
}
