/**
 * What the human typed and has not saved, kept in the encrypted database so
 * that no crash, quit or closed page loses it. The keys start with a record
 * (`T-42.description`), and go with it when it is purged.
 */
import { invalid, notFound } from "../error.ts";
import { type Author, ID_PREFIX, type RecordKind } from "../model.ts";
import { BASE } from "./draft-keys.ts";
import { addNote } from "./notes.ts";
import { project } from "./records.ts";
import type { Store } from "./store.ts";
import { KINDS } from "./trash-rows.ts";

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

/** The pages where a question was left being corrected. */
export const questionPlaces = (store: Store): string[] => [
  ...new Set(
    store
      .all<{ key: string }>("SELECT key FROM meta WHERE key GLOB 'local.draft.*' ORDER BY key")
      .flatMap(({ key }) => /^local\.draft\.([PET]-\d+)\.(?:question|asked)(?:_\d+)?$/.exec(key)?.[1] ?? []),
  ),
];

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
    if (item) found[itemField(store, field, item[0])] ??= item[1];
  }
  for (const field of Object.keys(found)) {
    if (field.endsWith(BASE)) delete found[field];
    else if (place.startsWith("C-") && !(field + BASE in found)) found[field] = contactDraft(found[field] ?? "").text;
  }
  return found;
}

/** Which of these documents and memories were left while they were written. */
export function draftedEntries(store: Store, ids: number[]): number[] {
  return ids.filter((id) => store.localValue(draftKey(`K-${id}.doc`)) !== null);
}

export interface Draft {
  text: string;
  /** The version it was typed over; null when the draft does not say. */
  base: string | null;
}

export function draft(store: Store, key: string): Draft | null {
  const name = draftKey(key);
  const [place = "", field = ""] = key.split(".");
  const text = drafts(store, place)[field];
  if (text === undefined) return null;
  const base = store.localValue(name + BASE);
  if (base !== null || !place.startsWith("C-")) return { text, base };
  return contactDraft(store.localValue(name) ?? "");
}

/** The Rust app kept a contact's field with what it was typed over, as `[text, before]`. */
function contactDraft(raw: string): Draft {
  const pair = parsed(raw);
  if (Array.isArray(pair) && pair.length === 2) {
    const [text, base]: unknown[] = pair;
    if (typeof text === "string" && typeof base === "string") return { text, base };
  }
  return { text: raw, base: null };
}

/** It had one draft for a question, of its words or of its answer. */
const itemField = (store: Store, field: string, id: number) =>
  field === "question" && store.value("SELECT 1 FROM questions WHERE id = ? AND status = 'answered'", id) !== undefined
    ? `answer_${id}`
    : `${field}_${id}`;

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

export interface DraftWrite {
  key: string;
  /** Null drops it. */
  value: string | null;
  /** The version it is typed over. */
  base?: string | null;
}

/** Always false: nothing on screen reads the drafts again. */
export function setDraft(store: Store, { key, value, base = null }: DraftWrite): false {
  const name = draftKey(key);
  for (const text of [value, base]) if (text !== null && typeof text !== "string") throw invalid("a draft is a text");
  store.write(() => {
    if (value !== null) checkPlace(store, key.split(".")[0] ?? "");
    const put = (to: string, text: string | null) => {
      if (store.localValue(to) !== text) store.setLocalValue(to, text);
    };
    put(name, value);
    put(name + BASE, value === null ? null : base);
    // What the Rust app left of the same item gives way.
    const [, page, field, id] = /^(.+\.)(entry|question|answer)_(\d+)$/.exec(name) ?? [];
    if (!page) return;
    const legacy = page + (field === "entry" ? "entry" : "question");
    if (legacyItem(store.localValue(legacy) ?? undefined)?.[0] === Number(id)) store.setLocalValue(legacy, null);
  });
  return false;
}

/** Ids are used again: what is typed on a page purged meanwhile must not wait for the next one. */
function checkPlace(store: Store, place: string): void {
  const [prefix, id] = place.split("-");
  if (id === undefined) return;
  const kind = (Object.keys(ID_PREFIX) as RecordKind[]).find((one) => ID_PREFIX[one] === prefix);
  if (!kind) throw invalid("not the place of a draft");
  if (store.value(`SELECT 1 FROM ${KINDS[kind].table} WHERE id = ?`, Number(id)) === undefined) throw notFound(place);
}

/** Where the item of a draft can still be corrected, and the page it is on: a note, only in the inbox. */
const QUESTION_PAGE = "coalesce('T-' || topic_id, 'E-' || epic_id, 'P-' || project_id)";
const ITEMS: Record<string, string> = {
  entry: "entries WHERE deleted_at IS NULL AND 'T-' || topic_id",
  question: `questions WHERE deleted_at IS NULL AND status = 'open' AND ${QUESTION_PAGE}`,
  answer: `questions WHERE deleted_at IS NULL AND status = 'answered' AND ${QUESTION_PAGE}`,
  asked: `questions WHERE deleted_at IS NULL AND status = 'open' AND ${QUESTION_PAGE}`,
  note: "notes WHERE deleted_at IS NULL AND filed_at IS NULL AND 'P-' || project_id",
};

/**
 * The drafts of a page whose entry, question or note is gone, closed or elsewhere become notes of
 * the inbox: what was typed is never lost. Returns how many. Whom a question was asked of
 * (`asked_7`, beside `question_7`) means nothing without it, and only goes.
 */
export function settleDrafts(
  store: Store,
  { place, projectId }: { place: string; projectId: number },
  author: Author,
): number | false {
  const orphans = Object.entries(drafts(store, place)).filter(([field]) => {
    const [, kind = "", id] = /^([a-z]+)_(\d+)$/.exec(field) ?? [];
    const live = Object.hasOwn(ITEMS, kind) ? ITEMS[kind] : undefined;
    return live !== undefined && store.value(`SELECT 1 FROM ${live} = ? AND id = ?`, place, Number(id)) === undefined;
  });
  if (orphans.length === 0) return false;
  const texts = orphans.filter(([field]) => !field.startsWith("asked_"));
  store.write(() => {
    for (const [field] of orphans) setDraft(store, { key: `${place}.${field}`, value: null });
    for (const [, text] of texts) draftToNote(store, { projectId, text }, author);
  });
  return texts.length || false;
}

/** A text no editor may keep: its draft is that of another editor. A contact of every project has none: the first. */
export function draftToNote(
  store: Store,
  { projectId, text }: { projectId: number | null; text: string },
  author: Author,
): number | false {
  if (!text.trim()) return false;
  const id =
    projectId ?? store.value<number>("SELECT id FROM projects WHERE deleted_at IS NULL ORDER BY position, id LIMIT 1");
  if (id === undefined) throw invalid("there is no project to keep the text in");
  return addNote(store, { projectId: project(store, id).id, text }, author);
}
