/**
 * The numbers Acta gives its records (`T-12`, `R-1`, `T-3#2`) say nothing to a
 * client: they leave the words around them, or give way to what they name
 * (ADR 0024). Code, links and addresses stay as they were written.
 */
import type { Block, Run } from "../../shared/client-doc.ts";
import type { Translate } from "../../shared/i18n/index.ts";
import { bareAddress } from "./blocks.ts";

export interface Naming {
  /** The records that the texts name and that are there, as `T-12`. */
  known: ReadonlySet<string>;
  /** The title of a record that is in the document too. */
  titleOf(id: string): string | undefined;
  t: Translate;
}

const NUMBER = String.raw`(?:TE|[TEQRKACFNPV])-[1-9]\d{0,14}(?:#\d{1,9})?`;
/** A slash between two of them parts them; any other is an address or a path. */
const BEFORE = String.raw`(?:(?<![\p{L}\p{N}_/.\-#@=?&])|(?<=(?<![\p{L}\p{N}_/.\-#@=?&])${NUMBER}/))`;
const REF = String.raw`${BEFORE}${NUMBER}(?![\p{L}\p{N}_\-]|\.\d|/(?!${NUMBER}))`;
const AND = String.raw`\s{0,3}(?:,|&|\+|/|et|and)\s{0,3}`;
const REFS = String.raw`${REF}(?:${AND}${REF}){0,20}`;
/** What leads to a source: it goes with it. */
const LEAD = String.raw`(?:(?:[Vv]oir(?: aussi)?|[Cc]f\.?|[Ss]ee(?: also)?|[Ss]ources?|[Rr][ée]f\.?|[Ff]rom|[Ss]elon|[Dd]['’]après)\s{0,3}:?\s{0,3})`;
/** What is a source without a word that says so: a meeting, an entry, a document. */
const SOURCE = String.raw`(?=(?:R|TE|K)-)${REFS}`;

const ONE = new RegExp(REF, "gu");
const HAS = new RegExp(REF, "u");
const GROUP = new RegExp(REFS, "gu");
const BRACKETS = /[ \t\u00a0]{0,3}(\[\[|[([])([^()[\]]*)(?:\]\]|[)\]])/g;
const CITED = new RegExp(String.raw`^\s{0,3}${LEAD}?${REFS}\s{0,3}$`, "u");
/** At the start of a text: `R-1: what was said`. */
const OPENING = new RegExp(String.raw`^\s{0,3}${SOURCE}\s{0,3}:\s{1,3}`, "u");
/** After the last sentence, or the last comma: `The key is X. See R-1.` Not the last of a list. */
const CLOSING = new RegExp(
  String.raw`(?:(?<=[.!])\s{1,3}(?:${LEAD}${REFS}|${SOURCE})\.?$|(?:(?<!-\d{1,15})[,;]\s{1,3}|\s[-–—]\s)(?:${LEAD}${REFS}|${SOURCE})(?=\.?$))`,
  "u",
);
/** The kind of the record is said before its number: `the topics T-3 and T-5`. */
const SAID_BEFORE =
  /(?<!\p{L})(?:sujet|topic|epic|question|réunion|meeting|transcription|transcript|document|mémoire|memory|décision|decision)s?\s{1,3}$/iu;

/** The kinds that a text names as words of its sentence. The others look like words of the client: `A-4`, `C-19`. */
const NAMED = { T: "topic", E: "topic", Q: "question", R: "meeting", K: "document", TE: "decision" } as const;
/** "Exercice N-1" is last year, whatever the notes. */
const YEAR_BEFORE = /^N-[1-3]$/;
const kindOf = (id: string) =>
  NAMED[id.slice(0, id.indexOf("-")) as keyof typeof NAMED] as (typeof NAMED)[keyof typeof NAMED] | undefined;
const recordOf = (ref: string) => ref.replace(/#.*/, "");

/** Stands for a run that is left alone. */
const KEPT = "\ufffc";
const isKept = ({ code, href }: Run) => code === true || href !== undefined;

/** Characters, each with the run it comes from. */
interface Line {
  text: string;
  from: number[];
}

type Edit = [start: number, end: number, put: string];

function edit(line: Line, edits: Edit[]): Line {
  let text = "";
  const from: number[] = [];
  let at = 0;
  const copy = (end: number) => {
    text += line.text.slice(at, end);
    for (; at < end; at++) from.push(line.from[at] as number);
  };
  for (const [start, end, put] of edits) {
    copy(start);
    text += put;
    for (let i = 0; i < put.length; i++) from.push(line.from[start] as number);
    at = end;
  }
  copy(line.text.length);
  return { text, from };
}

/** Whether all the numbers of a citation are ours to take away. */
const ours = (text: string, { known }: Naming) =>
  [...text.matchAll(ONE)].every(([ref]) => known.has(recordOf(ref)) && !YEAR_BEFORE.test(ref));

/** `(Inès, kickoff, R-1)` loses its last part, `(see T-3, R-1)` all of it. */
function brackets(line: Line, naming: Naming): Line {
  const edits: Edit[] = [];
  for (const found of line.text.matchAll(BRACKETS)) {
    const inside = found[2] as string;
    if (!HAS.test(inside)) continue;
    const open = found.index + found[0].indexOf(found[1] as string) + (found[1] as string).length;
    const cuts: Edit[] = [];
    let kept = 0;
    let at = 0;
    const parts = inside.split(/([,;])/);
    for (let i = 0; i < parts.length; i += 2) {
      const part = parts[i] as string;
      const end = at + part.length;
      const next = Math.min(end + 1, inside.length);
      if (!CITED.test(part) || !ours(part, naming)) kept++;
      // The comma before it goes too, or the one after when nothing is before.
      else if (kept > 0) cuts.push([open + at - 1, open + end, ""]);
      else {
        const space = /^\s*/.exec(inside.slice(next))?.[0].length ?? 0;
        cuts.push([open + at, open + next, ""], [open + next, open + next + space, ""]);
      }
      at = next;
    }
    if (kept === 0) edits.push([found.index, found.index + found[0].length, ""]);
    else edits.push(...cuts);
  }
  return edits.length > 0 ? edit(line, edits) : line;
}

function cut(line: Line, pattern: RegExp, naming: Naming): Line {
  const found = pattern.exec(line.text);
  return found && ours(found[0], naming) ? edit(line, [[found.index, found.index + found[0].length, ""]]) : line;
}

/** Enough of the text before a number to know what leads to it. */
const NEAR = 60;

/** In a sentence, numbers give way to titles that the client reads too, or to what they are. */
function words(line: Line, naming: Naming): Line {
  const edits: Edit[] = [];
  for (const { 0: group, index } of line.text.matchAll(GROUP)) {
    const end = index + group.length;
    const before = line.text.slice(Math.max(0, index - NEAR), index);
    const refs = [...group.matchAll(ONE)].map(([ref]) => ref);
    const [first] = refs;
    const title = refs.length === 1 && first ? naming.titleOf(recordOf(first)) : undefined;
    const beside = title ? besideTitle(line.text, index, end, title) : null;
    if (beside) edits.push(beside);
    else {
      const said = saying(refs, naming);
      if (said) edits.push(inSentence(said, before, index, end));
    }
  }
  return edits.length > 0 ? edit(line, edits) : line;
}

/** `T-3: Load contacts` and `Load contacts T-3` have the title already: the number goes, with what parts them. */
function besideTitle(text: string, start: number, end: number, title: string): Edit | null {
  const [parted = ""] = /^\s{0,3}(?:[:–—-]\s{0,3})?/.exec(text.slice(end, end + 8)) ?? [];
  const after = text.slice(end + parted.length, end + parted.length + title.length + 3);
  if (after.replace(/^["“«]\s?/, "").startsWith(title)) return [start, end + parted.length, ""];
  const before = text.slice(Math.max(0, start - title.length - 4), start);
  const [quoted = ""] = /(?:\s?["”»])?\s{0,2}$/.exec(before) ?? [];
  if (!before.slice(0, before.length - quoted.length).endsWith(title)) return null;
  return [start - (/\s$/.test(before) ? 1 : 0), end, ""];
}

interface Said {
  text: string;
  /** No title in it, nor a number that is not ours. */
  isVague: boolean;
}

/** Null when none of them is to be changed. */
function saying(refs: string[], { known, titleOf, t }: Naming): Said | null {
  const others = refs.filter((ref) => {
    const id = recordOf(ref);
    return kindOf(id) === "topic" && known.has(id) && titleOf(id) === undefined;
  }).length;
  const changes = refs.map((ref) => {
    const id = recordOf(ref);
    const kind = kindOf(id);
    if (!kind || !known.has(id)) return { text: ref, isOurs: false, isVague: false };
    const title = titleOf(id);
    if (title !== undefined) return { text: t("client.ref.named", { title }), isOurs: true, isVague: false };
    const text = t(kind === "topic" && others > 1 ? "client.ref.topics" : `client.ref.${kind}`);
    return { text, isOurs: true, isVague: true };
  });
  if (!changes.some(({ isOurs }) => isOurs)) return null;
  const all = [...new Set(changes.map(({ text }) => text))];
  const last = all.pop() as string;
  return {
    text: all.length > 0 ? t("client.ref.and", { list: all.join(", "), last }) : last,
    isVague: changes.every(({ isVague }) => isVague),
  };
}

/** The article before a number has no use before "another topic", and French elides. */
const ARTICLE = /(?<!\p{L})(le|the|du|au)\s$/iu;
const ARTICLES: Record<string, string> = { du: "de ", au: "à " };
const elided = (text: string) => text.replace(/^de (?=un)/, "d’").replace(/^de (?=d’)/, "");

function inSentence({ text, isVague }: Said, before: string, start: number, end: number): Edit {
  if (isVague && SAID_BEFORE.test(before)) return [start - 1, end, ""];
  let put = text;
  let from = start;
  const lead = (isVague && (ARTICLE.exec(before)?.[0] ?? /(?<!\p{L})de\s$/u.exec(before)?.[0])) || "";
  if (lead) {
    const word = lead.trim().toLowerCase();
    from -= lead.length;
    put = elided(`${word === "de" ? "de " : (ARTICLES[word] ?? "")}${text}`);
  }
  const opens = isVague && /(?:^|[.!?]\s{1,3})$/.test(before.slice(0, before.length - lead.length));
  return [from, end, opens ? put.charAt(0).toUpperCase() + put.slice(1) : put];
}

/** The address that is written beside the words of a link. */
const isAddress = (run: Run, before: Run | undefined) =>
  before?.href !== undefined && run.text === ` (${bareAddress(before.href)})`;

export function cleanRuns(runs: Run[], naming: Naming): Run[] {
  const kept = runs.map((run, i) => isKept(run) || isAddress(run, runs[i - 1]));
  if (!runs.some((run, i) => !kept[i] && HAS.test(run.text))) return runs;
  let line: Line = { text: "", from: [] };
  runs.forEach((run, i) => {
    const text = kept[i] ? KEPT : run.text;
    line.text += text;
    for (let n = 0; n < text.length; n++) line.from.push(i);
  });
  const cited = cut(cut(brackets(line, naming), OPENING, naming), CLOSING, naming);
  // What is nothing but a number still says something.
  if (/[\p{L}\p{N}\ufffc]/u.test(cited.text)) line = cited;
  line = words(line, naming);
  const cleaned: Run[] = [];
  for (let at = 0; at < line.text.length; ) {
    const i = line.from[at] as number;
    let end = at + 1;
    while (line.from[end] === i) end++;
    const run = runs[i] as Run;
    cleaned.push(kept[i] ? run : { ...run, text: line.text.slice(at, end) });
    at = end;
  }
  return cleaned;
}

/** All but the name of the project, which is the title of the file too. */
export function cleanBlocks(blocks: Block[], naming: Naming): Block[] {
  return blocks.map((block): Block => {
    if (block.kind === "rule" || block.kind === "code") return block;
    if (block.kind === "heading" && block.level === 1) return block;
    if (block.kind !== "table") return { ...block, runs: cleanRuns(block.runs, naming) };
    return {
      ...block,
      head: block.head.map((runs) => cleanRuns(runs, naming)),
      rows: block.rows.map((row) => row.map((cell) => cleanBlocks(cell, naming))),
    };
  });
}
