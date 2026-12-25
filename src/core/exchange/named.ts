/**
 * The records that texts name by their number, `T-12` or `T-3#2`. A number is
 * one installation's: the file says which record each one means, and the import
 * writes the number that the record has here (ADR 0006).
 */
import { hasCountdown, isCount, isTheirs, isYear, LIST_AND, NEAR, RECORD_NAME } from "../../shared/record-names.ts";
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
/** A list may have each number as code: "`R-1`, `R-2`". */
const NAMES = new RegExp(
  String.raw`${RECORD_NAME}(?:` + "`" + String.raw`?${LIST_AND}` + "`" + String.raw`?${RECORD_NAME}){0,20}`,
  "gu",
);
/** Code is left as it is, unless it is nothing but a number. */
const CODE = new RegExp(
  [
    // A fence, in a list or a quote too.
    "^(?:[ \\t>]|[-*+] |\\d{1,9}[.)] ){0,12}(?:```[^`\\n]*\\n[^]*?(?:^[ \\t>]*```|(?![^]))|~~~[^]*?(?:^[ \\t>]*~~~|(?![^])))",
    "`[^`\\n]+`",
  ].join("|"),
  "gm",
);
const ONLY_A_NUMBER = /^`[A-Z]{1,2}-\d+(?:#\d+)?`$/;

/** `text` with each number that names a record replaced by what `put` answers. */
export function rename(text: string, put: (name: string) => string): string {
  if (!/[A-Z]-[1-9]/.test(text)) return text;
  const code = [...text.matchAll(CODE)].filter(([span]) => !ONLY_A_NUMBER.test(span));
  let next = 0;
  let out = "";
  let from = 0;
  // A countdown is said in its paragraph.
  let line = { end: -1, counts: false };
  for (const { 0: group, index } of text.matchAll(NAMES)) {
    // `requirement `R-1``: the mark of the code is not a word.
    if (isTheirs(text.slice(Math.max(0, index - NEAR), index).replace(/`$/, ""))) continue;
    if (index > line.end) {
      const end = text.indexOf("\n", index);
      line = { end: end < 0 ? text.length : end, counts: false };
      line.counts = hasCountdown(text.slice(text.lastIndexOf("\n", index) + 1, line.end));
    }
    for (const { 0: name, index: within } of group.matchAll(NAME)) {
      const [start, end] = [index + within, index + within + name.length];
      while (next < code.length && endOf(code[next] as RegExpExecArray) <= start) next++;
      if ((code[next]?.index ?? text.length) <= start) continue;
      if (isYear(name) || isCount(name, text.slice(end, end + 12), line.counts)) continue;
      out += text.slice(from, start) + put(name);
      from = end;
    }
  }
  return out + text.slice(from);
}

const endOf = ({ 0: span, index }: RegExpExecArray) => index + span.length;

/** `T-3#2` as its table, its id, and the number of an entry in its topic. */
function parsed(name: string) {
  const [, prefix = "", id = "", seq] = /^([A-Z]+)-(\d+)(?:#(\d+))?$/.exec(name) ?? [];
  const table = FOLLOWED[prefix];
  return table === undefined ? null : { prefix, table, id: Number(id), seq: seq === undefined ? null : Number(seq) };
}

const entryUuid = (store: Store, topicId: number, seq: number) =>
  store.value<string>("SELECT uuid FROM entries WHERE topic_id = ? AND seq = ?", topicId, seq);

/**
 * What the numbers in the texts of `file` name. A record that does not go with
 * it too: the other side may have it, and its text is right only if this says so.
 */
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

  return [...names].sort().flatMap((name) => {
    const of = parsed(name);
    if (!of) return [];
    const { table, id, seq } = of;
    const uuid =
      seq === null ? store.value<string>(`SELECT uuid FROM ${table} WHERE id = ?`, id) : entryUuid(store, id, seq);
    return uuid === undefined ? [] : [{ name, uuid }];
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
