/**
 * The outline grammar (ADR 0020, 2): one record per line, strict, refused with
 * line numbers, nothing guessed. It is an interface: changes are additive.
 */
import { type IsoDate, parseIsoDate } from "../../date.ts";
import { ActaError, invalid } from "../../error.ts";
import type { EntryKind, ImportKind, Level, Status } from "../../model.ts";
import { ID_PREFIX, STATUSES } from "../../model.ts";
import { MAX_SUPERSEDES } from "../../store/kb-states.ts";
import { DETAIL_MAX, NAME_MAX } from "../../store/people.ts";
import { QUESTION_MAX } from "../../store/questions.ts";
import { length } from "../../text.ts";
import { checkLength, clipLine, defuse, LIMIT, linesOf, oneLine } from "../render.ts";

/** Longest outline of one call, in characters. */
export const MAX_OUTLINE = 24_000;
/** Records one call may name. */
export const MAX_RECORDS = 150;
/** Longest source key. */
export const MAX_KEY = 60;
/** Derived keys start with this, and a source key may not. */
export const DERIVED = "~";

/** A problem at a line of the outline, from 1, or 0 for the whole of it. */
export interface Problem {
  line: number;
  text: string;
}

/** Everything wrong with an outline. */
export class OutlineError extends Error {
  readonly problems: readonly Problem[];
  constructor(problems: readonly Problem[]) {
    super("the outline has problems");
    this.problems = problems;
  }
}

/** One record line, with the lines under it that describe it. */
export interface OutlineLine {
  line: number;
  kind: ImportKind;
  /** `kind "title"` (for an entry the text after the colon), `kind = X-n`, or `kind = [key]`. */
  head: { type: "new"; title: string } | { type: "id"; id: number } | { type: "key" };
  key: string | null;
  /** The index of the record above it; null at the top level. */
  parent: number | null;
  level?: Level;
  /** The `>` lines, joined. */
  body?: string;
  state?: string;
  summary?: string;
  status?: Status;
  due?: IsoDate;
  /** `report` of an epic or a topic, `asked` of a question. */
  person?: string;
  job?: string;
  company?: string;
  link?: { keepMemory: boolean };
  file?: string;
  secretsChecked?: boolean;
  keep?: true;
  supersedes?: number[];
  entry?: { type: EntryKind; date: IsoDate };
}

/** The title, a question's or an entry's text; empty for a reference. */
export const titleOf = ({ head }: OutlineLine) => (head.type === "new" ? head.title : "");
export const isKnowledgeLine = ({ kind }: Pick<OutlineLine, "kind">) => kind === "memory" || kind === "document";

/** A word of the outline quoted in a message: short, one line, harmless. */
const quoted = (text: string) => defuse(clipLine(text, 24));

const WORDS: Record<string, ImportKind> = {
  ...{ project: "project", contact: "contact", epic: "epic", topic: "topic", question: "question" },
  ...{ entry: "entry", note: "note", memory: "memory", doc: "document" },
};
/** The word an outline uses for a kind. */
export const wordOf = (kind: ImportKind) => (kind === "document" ? "doc" : kind);

function prefixOf(kind: ImportKind): string {
  if (kind === "memory" || kind === "document") return ID_PREFIX.kb;
  if (kind === "project" || kind === "entry") throw invalid(`${wordOf(kind)} cannot be adopted`);
  return ID_PREFIX[kind];
}

function idIn(prefix: string, text: string): number | null {
  const m = /^([a-z]+)-(\d{1,15})$/i.exec(text.trim());
  return m?.[1]?.toUpperCase() === prefix && Number(m[2]) > 0 ? Number(m[2]) : null;
}

const cut = (text: string, at: string): [string, string] | null => {
  const i = text.indexOf(at);
  return i < 0 ? null : [text.slice(0, i), text.slice(i + at.length)];
};

/** Takes a trailing ` [key]` off a record line. */
function takeKey(rest: string): [string, string | null] {
  const at = rest.endsWith("]") ? rest.slice(0, -1).lastIndexOf("[") : -1;
  if (at < 0 || (at > 0 && rest[at - 1] !== " ")) return [rest, null];
  const key = rest.slice(at + 1, -1).trim();
  if (!key) throw invalid("empty key []");
  if (key.startsWith(DERIVED)) throw invalid(`a key cannot start with ${DERIVED}`);
  if (/\p{Cc}/u.test(key)) throw invalid("a key has a control character");
  checkLength("the key", key, MAX_KEY);
  return [rest.slice(0, at).trimEnd(), key];
}

/** Takes `"title"` off the start; `\"` is a quote inside it. */
function takeTitle(rest: string): [string, string] {
  if (!rest.startsWith('"')) throw invalid("a title in double quotes is missing");
  const [whole, inside = ""] = /^"((?:[^"\\]|\\.)*)"/su.exec(rest) ?? [];
  if (whole === undefined) throw invalid("the title has no closing quote");
  return [oneLine(inside.replace(/\\(["\\])/g, "$1")), rest.slice(whole.length)];
}

function dateIn(text: string): IsoDate {
  const date = parseIsoDate(text.trim());
  if (!date) throw invalid(`"${quoted(text)}" is not a date YYYY-MM-DD`);
  return date;
}

function property(l: OutlineLine, text: string): void {
  const [name, arg] = cut(text, " ")?.map((part) => part.trim()) ?? [text, ""];
  const { kind } = l;
  const once = <K extends "due" | "person" | "status" | "file">(field: K, value: OutlineLine[K], what: string) => {
    if (l[field] !== undefined) throw invalid(`${what} is given twice`);
    l[field] = value;
  };
  const isDue = kind === "epic" || kind === "topic" || kind === "question";
  if (kind === "project" && name === "link" && !l.link) {
    if (arg && arg !== "keep-memory") throw invalid("link takes nothing, or keep-memory");
    l.link = { keepMemory: arg !== "" };
  } else if (kind === "contact" && l.job === undefined && l.company === undefined) {
    // `job, company`: the first comma, as a company may hold one.
    const [job, company] = cut(text, ",")?.map((part) => part.trim()) ?? [text, ""];
    checkLength("the job title", job as string, DETAIL_MAX);
    checkLength("the company", company as string, DETAIL_MAX);
    if (job) l.job = job;
    if (company) l.company = company;
  } else if (isDue && name === "due" && arg) once("due", dateIn(arg), "due");
  else if (isDue && name === (kind === "question" ? "asked" : "report") && arg) {
    checkLength(name, arg, NAME_MAX);
    once("person", arg, name);
  } else if (kind === "topic" && !arg && STATUSES.some((s) => s === name)) once("status", name as Status, "the status");
  else if (kind === "document" && name === "file" && arg) once("file", arg, "file");
  else if (kind === "document" && name === "secrets" && arg === "checked") l.secretsChecked = true;
  else if (isKnowledgeLine(l) && name === "keep" && !arg) l.keep = true;
  else if (isKnowledgeLine(l) && name === "supersedes" && !l.supersedes) {
    const ids = arg?.split(",").map((id) => idIn(ID_PREFIX.kb, id)) ?? [];
    if (ids.includes(null)) throw invalid("supersedes takes K ids, such as K-4");
    l.supersedes = [...new Set(ids as number[])];
    if (l.supersedes.length > MAX_SUPERSEDES) throw invalid(`supersedes takes at most ${MAX_SUPERSEDES} ids`);
  } else throw invalid(`${wordOf(kind)} takes no property "${quoted(text)}"`);
}

const ENTRY_FORM = "an entry is: entry progress|decision|discussion YYYY-MM-DD: text";
const TITLE_MAX: Partial<Record<ImportKind, number>> = { question: QUESTION_MAX, note: LIMIT.note, contact: NAME_MAX };

/** The record of a line, its indent taken off. */
function record(line: number, text: string, parent: number | null): OutlineLine {
  const [first, after] = cut(text, " ") ?? [text, ""];
  const kind = Object.hasOwn(WORDS, first) ? WORDS[first] : undefined;
  if (!kind) throw invalid(`unknown kind "${quoted(first)}"`);
  let [rest, key] = takeKey(after.trim());
  const l: OutlineLine = { line, kind, head: { type: "key" }, key, parent };

  if (rest.startsWith("=")) {
    const named = rest.slice(1).trim();
    if (kind === "project") throw invalid("a project cannot be adopted; linking an existing one is the user's");
    if (!named) {
      if (key === null) throw invalid("= takes an id or a [key]");
      return l;
    }
    const prefix = prefixOf(kind);
    const id = idIn(prefix, named);
    if (id === null) throw invalid(`= takes ${prefix}-n for ${wordOf(kind)}, then a [key]`);
    l.head = { type: "id", id };
    return l;
  }

  const [, level, untold] = (isKnowledgeLine(l) && /^(project|epic|topic) +(.*)$/s.exec(rest)) || [];
  if (level) {
    l.level = level as Level;
    rest = untold ?? "";
  }

  if (kind === "entry") {
    const [, type, date = "", said = ""] = /^(progress|decision|discussion) ([^:]*):(.*)$/s.exec(rest) ?? [];
    if (!type) throw invalid(ENTRY_FORM);
    l.entry = { type: type as EntryKind, date: dateIn(date) };
    const title = oneLine(said);
    if (!title) throw invalid(ENTRY_FORM);
    checkLength("the entry", title, LIMIT.logText);
    l.head = { type: "new", title };
    return l;
  }

  const [title, end] = takeTitle(rest);
  if (!title) throw invalid("the title is empty");
  checkLength("the title", title, TITLE_MAX[kind] ?? LIMIT.title);
  l.head = { type: "new", title };
  const properties = end.trim();
  if (!properties) return l;
  if (!properties.startsWith("·")) {
    throw invalid('after the title: properties, each after " · ", then a [key]');
  }
  for (const one of properties.slice(1).split("·")) {
    if (!one.trim()) throw invalid("an empty property");
    property(l, one.trim());
  }
  if (l.secretsChecked && l.file === undefined) throw invalid("secrets checked goes with file");
  return l;
}

/** Refused with where the kind may stand. */
function checkPlace(kind: ImportKind, parent: ImportKind | null): void {
  const no = (where: string) => invalid(`${wordOf(kind)} goes ${where}`);
  switch (kind) {
    case "topic":
      if (parent !== null && parent !== "epic") throw no("at the top level or under an epic");
      return;
    case "question":
      if (parent !== "epic" && parent !== "topic") throw no("under a topic or an epic");
      return;
    case "entry":
      // Only topics have a timeline.
      if (parent !== "topic") throw no("under a topic");
      return;
    case "memory":
    case "document":
      if (parent !== null && parent !== "epic" && parent !== "topic") {
        throw no("at the top level, or under an epic or a topic");
      }
      return;
    default:
      if (parent !== null) throw no("at the top level");
  }
}

/** What only the lines under a record complete. */
function checkWhole(l: OutlineLine): void {
  if (l.head.type !== "new") return;
  if (l.body !== undefined) {
    if (l.kind === "note") checkLength("the note", `${l.head.title}\n${l.body}`, LIMIT.note);
    else if (l.kind === "memory") checkLength("the memory body", l.body, LIMIT.memoryBody);
    else if (l.kind === "document") checkLength("the document", l.body, LIMIT.documentWrite);
    else checkLength("the description", l.body, LIMIT.description);
  }
  if (l.state !== undefined) checkLength("the state", l.state, LIMIT.state);
  if (l.summary !== undefined) checkLength("the summary", l.summary, LIMIT.summary);
  if (!isKnowledgeLine(l)) return;
  if (l.summary === undefined) throw invalid("a summary: line is missing under it");
  if (l.file !== undefined && l.body !== undefined) throw invalid("file or > lines, not both");
  if (l.file === undefined && l.body === undefined) throw invalid("its text is missing (> lines)");
}

const TAKES: Record<string, readonly ImportKind[]> = {
  ">": ["project", "epic", "topic", "note", "memory", "document"],
  "state:": ["epic", "topic"],
  "summary:": ["memory", "document"],
};

/** A `>`, `state:` or `summary:` line, on its record. */
function describe(l: OutlineLine, what: string, text: string): void {
  if (l.head.type !== "new" || !TAKES[what]?.includes(l.kind)) {
    throw invalid(`${wordOf(l.kind)} takes no "${what}" line here`);
  }
  if (what === ">") {
    l.body = l.body === undefined ? text : `${l.body}\n${text}`;
    return;
  }
  const field = what === "state:" ? "state" : "summary";
  const value = oneLine(text);
  if (!value) throw invalid(`an empty ${what}`);
  if (l[field] !== undefined) throw invalid(`${what} is given twice`);
  l[field] = value;
}

/** Throws an `OutlineError` with every problem found, by line. */
export function parseOutline(outline: string): OutlineLine[] {
  const refuseAll = (text: string) => new OutlineError([{ line: 0, text }]);
  const size = length(outline);
  if (size > MAX_OUTLINE) {
    throw refuseAll(`the outline is ${size} chars; the limit is ${MAX_OUTLINE}. Write it in parts (batch).`);
  }
  const lines: OutlineLine[] = [];
  const problems: Problem[] = [];
  const check = (line: number, action: () => void): boolean => {
    try {
      action();
      return true;
    } catch (error) {
      if (!(error instanceof ActaError)) throw error;
      problems.push({ line, text: error.message });
      return false;
    }
  };
  // The record open at each level; null where its line was refused, so that one
  // bad line is said once and not for each line under it.
  const open: (number | null)[] = [];
  // How deep the last record is: only its description may follow at once.
  let last = -1;

  linesOf(outline).forEach((raw, i) => {
    const text = raw.trimEnd();
    if (!text) return;
    check(i + 1, () => {
      const body = text.replace(/^ +/, "");
      const indent = text.length - body.length;
      if (body.startsWith("\t")) throw invalid("indent with two spaces, not tabs");
      if (indent % 2 !== 0) throw invalid("indent with two spaces per level");
      const depth = indent / 2;

      const [, what, said = ""] = /^(>(?= |$)|state:|summary:) ?(.*)$/s.exec(body) ?? [];
      if (what) {
        if (last < 0 || depth !== last + 1) {
          throw invalid(`a "${what}" line goes right under its record, two spaces in`);
        }
        const of = open[last];
        if (of != null) describe(lines[of] as OutlineLine, what, said);
        return;
      }
      if (depth > open.length) throw invalid("indented more than one level under the line above");
      open.length = depth;
      last = depth;
      const parent = depth === 0 ? null : (open[depth - 1] as number | null);
      open.push(null);
      // Its parent was refused: said once, there.
      if (depth > 0 && parent === null) return;
      const made = record(i + 1, body, parent);
      checkPlace(made.kind, parent === null ? null : (lines[parent]?.kind ?? null));
      if (made.kind === "project" && lines.length > 0) {
        throw invalid("the project is the first line, and there is one");
      }
      open[depth] = lines.push(made) - 1;
    });
  });

  for (const l of lines) {
    const body = l.body?.trim();
    if (body) l.body = body;
    else delete l.body;
    check(l.line, () => checkWhole(l));
  }
  if (lines.length > MAX_RECORDS) {
    throw refuseAll(`${lines.length} records; the limit is ${MAX_RECORDS} per call. Write it in parts (batch).`);
  }
  const keys = new Map<string, number>();
  for (const { key, line } of lines) {
    if (key === null) continue;
    const other = keys.get(key);
    if (other === undefined) keys.set(key, line);
    else problems.push({ line, text: `the same key as line ${other}` });
  }
  if (problems.length > 0) throw new OutlineError(problems.sort((a, b) => a.line - b.line));
  if (lines.length === 0) throw refuseAll("the outline is empty");
  return lines;
}
