/**
 * The records that texts name by their number, `T-12` or `T-3#2`. A number is
 * one installation's: the file says which record each one means, and the import
 * writes the number that the record has here (ADR 0006).
 */
import { hasCountdown, isCount, isTheirs, isYear, NEAR, RECORD_NAME } from "../../shared/record-names.ts";
import { ID_PREFIX } from "../model.ts";
import type { Store } from "../store/store.ts";
import { type ExportFile, TABLE, type XKind, type XName } from "./format.ts";
import { findId } from "./place.ts";

/** The texts that a person or an agent writes about the work. Not what was said in a meeting. */
export const TEXTS = {
  projects: ["description"],
  epics: ["title", "description", "state"],
  topics: ["title", "description", "state"],
  entries: ["text"],
  notes: ["text"],
  questions: ["text", "answer"],
  knowledge: ["title", "summary", "body"],
} as const satisfies Partial<Record<XKind, readonly string[]>>;
export const TEXT_KINDS = Object.keys(TEXTS) as (keyof typeof TEXTS)[];

/** The kinds that are followed. The others look like what a client names: `A-4`, `F-16`, `V-2`. */
const FOLLOWED: Readonly<Record<string, string>> = {
  [ID_PREFIX.topic]: TABLE.topics,
  [ID_PREFIX.epic]: TABLE.epics,
  [ID_PREFIX.question]: TABLE.questions,
  [ID_PREFIX.transcript]: TABLE.transcripts,
  [ID_PREFIX.kb]: TABLE.knowledge,
  [ID_PREFIX.note]: TABLE.notes,
  [ID_PREFIX.contact]: TABLE.contacts,
  [ID_PREFIX.entry]: TABLE.entries,
};

const NAME = new RegExp(RECORD_NAME, "gu");
/** Code is left as it is, unless it is nothing but a number. */
const CODE = /(```[\s\S]*?(?:```|$)|`[^`\n]+`)/;
const ONLY_A_NUMBER = /^`[A-Z]{1,2}-\d+(?:#\d+)?`$/;

/** `text` with each number that names a record replaced by what `put` answers. */
export function rename(text: string, put: (name: string) => string): string {
  if (!/[A-Z]-[1-9]/.test(text)) return text;
  return text
    .split(CODE)
    .map((part, i) => (i % 2 === 1 && !ONLY_A_NUMBER.test(part) ? part : renameIn(part, put)))
    .join("");
}

function renameIn(text: string, put: (name: string) => string): string {
  const counts = hasCountdown(text);
  return text.replace(NAME, (name, at: number) => {
    const end = at + name.length;
    const isOther =
      isYear(name) ||
      isCount(name, text.slice(end, end + 12), counts) ||
      isTheirs(text.slice(Math.max(0, at - NEAR), at));
    return isOther ? name : put(name);
  });
}

/** `T-3#2` as its table, its id, and the number of an entry in its topic. */
function parsed(name: string) {
  const [, prefix = "", id = "", seq] = /^([A-Z]+)-(\d+)(?:#(\d+))?$/.exec(name) ?? [];
  const table = FOLLOWED[prefix];
  return table === undefined ? null : { prefix, table, id: Number(id), seq: seq === undefined ? null : Number(seq) };
}

const entryUuid = (store: Store, topicId: number, seq: number) =>
  store.value<string>("SELECT uuid FROM entries WHERE topic_id = ? AND seq = ?", topicId, seq);

/** What the numbers in the texts of `file` name, among the records that go with it. */
export function namesIn(store: Store, file: ExportFile): XName[] {
  const names = new Set<string>();
  const seen = (name: string) => {
    names.add(name);
    names.add(name.replace(/#.*/, ""));
    return name;
  };
  const look = (row: object, fields: readonly string[]) => {
    for (const field of fields) rename((row as Record<string, string | null>)[field] ?? "", seen);
  };
  for (const kind of TEXT_KINDS) for (const row of file[kind]) look(row, TEXTS[kind]);
  for (const { revisions } of file.knowledge) for (const r of revisions) look(r, TEXTS.knowledge);

  const lists = [file.topics, file.epics, file.questions, file.transcripts, file.knowledge, file.notes, file.contacts];
  const carried = new Set([...lists, file.entries].flatMap((rows) => rows.map(({ uuid }) => uuid)));
  return [...names].sort().flatMap((name) => {
    const of = parsed(name);
    if (!of) return [];
    const { table, id, seq } = of;
    const uuid =
      seq === null ? store.value<string>(`SELECT uuid FROM ${table} WHERE id = ?`, id) : entryUuid(store, id, seq);
    return uuid !== undefined && carried.has(uuid) ? [{ name, uuid }] : [];
  });
}

/** Turns a text of the file into what it says here. A number that the file does not explain stays. */
export function namer(store: Store, { names }: ExportFile): (text: string) => string {
  const uuids = new Map(names.map(({ name, uuid }) => [name, uuid]));
  const known = new Map<string, string>();
  const here = (name: string): string => {
    const of = parsed(name);
    const uuid = uuids.get(name);
    if (!of) return name;
    const { prefix, table, seq } = of;
    if (seq === null) {
      const id = uuid === undefined ? null : findId(store, table, uuid);
      return id === null ? name : `${prefix}-${id}`;
    }
    const entry =
      uuid === undefined
        ? undefined
        : store.get<{ topicId: number; seq: number }>(
            "SELECT topic_id AS topicId, seq FROM entries WHERE uuid = ? AND seq IS NOT NULL",
            uuid,
          );
    return entry ? `${prefix}-${entry.topicId}#${entry.seq}` : `${here(name.replace(/#.*/, ""))}#${seq}`;
  };
  const put = (name: string) => {
    const found = known.get(name) ?? here(name);
    known.set(name, found);
    return found;
  };
  return (text) => (uuids.size === 0 ? text : rename(text, put));
}
