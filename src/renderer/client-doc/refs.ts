/**
 * The numbers Acta gives its records (`T-12`, `R-1`, `T-3#2`) say nothing to a
 * client: they leave the words around them, or give way to what they name
 * (ADR 0024). Code, links and addresses stay as they were written.
 */
import type { Block, Run } from "../../shared/client-doc.ts";
import type { Translate } from "../../shared/i18n/index.ts";

export interface Naming {
  /** The records that the texts name and that are there, as `T-12`. */
  known: ReadonlySet<string>;
  /** The title of a record that is in the document too. */
  titleOf(id: string): string | undefined;
  t: Translate;
}

const REF = String.raw`(?<![\p{L}\p{N}_/.\-#@])(?:TE|[TEQRKACFNPV])-[1-9]\d{0,14}(?:#\d+)?(?![\p{L}\p{N}_/\-]|\.\d)`;
const REFS = String.raw`${REF}(?:\s*(?:,|&|\+|/|et|and)\s*${REF})*`;
/** What leads to a source: it goes with it. */
const LEAD = String.raw`(?:(?:voir(?: aussi)?|cf\.?|see(?: also)?|source|sources|ref|réf|from|selon|d['’]après)\s*:?\s*)?`;

const ONE = new RegExp(REF, "gu");
const HAS = new RegExp(REF, "u");
const BRACKETS = /[ \t\u00a0]*([([])([^()[\]]*)[)\]]/g;
const CITED = new RegExp(String.raw`^\s*${LEAD}${REFS}\s*$`, "iu");
/** At the start of a text: `R-1: what was said`. */
const OPENING = new RegExp(String.raw`^\s*${REFS}\s*:\s+`, "u");
/** After the last sentence, or the last comma: `The key is X. See R-1.` */
const CLOSING = new RegExp(
  String.raw`(?:(?:^|(?<=[.!?])\s+)${LEAD}${REFS}\.?|(?:[,;]\s+|\s+[-–—]\s+)${LEAD}${REFS}(?=\.?\s*$))(?=\.?\s*$)`,
  "iu",
);
/** The kind of the record is said before its number: `the topic T-3`. */
const SAID_BEFORE =
  /(?<!\p{L})(?:sujet|topic|epic|question|réunion|meeting|transcription|transcript|document|mémoire|memory|décision|decision)s?\s+$/iu;

/** The kinds that a text names as words of its sentence. The others look like words of the client: `N-1`, `A-4`, `C-19`. */
const NAMED = { T: "topic", E: "topic", Q: "question", R: "meeting", K: "document", TE: "decision" } as const;
/** "Exercice N-1" is last year, whatever the notes. */
const YEAR_BEFORE = /^N-[1-3]$/;
const prefix = (id: string) => id.slice(0, id.indexOf("-"));
const kindOf = (id: string) =>
  NAMED[prefix(id) as keyof typeof NAMED] as (typeof NAMED)[keyof typeof NAMED] | undefined;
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
  [...text.matchAll(ONE)].every(
    ([ref]) => kindOf(ref) !== undefined || (known.has(recordOf(ref)) && !YEAR_BEFORE.test(ref)),
  );

/** `(Inès, kickoff, R-1)` loses its last part, `(see T-3, R-1)` all of it. */
function brackets(line: Line, naming: Naming): Line {
  const edits: Edit[] = [];
  for (const found of line.text.matchAll(BRACKETS)) {
    const inside = found[2] as string;
    if (!HAS.test(inside)) continue;
    const open = found.index + found[0].length - inside.length - 1;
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

/** In a sentence, a number gives way to a title that the client reads too, or to what it is. */
function words(line: Line, { known, titleOf, t }: Naming): Line {
  const edits: Edit[] = [];
  for (const { 0: ref, index } of line.text.matchAll(ONE)) {
    const id = recordOf(ref);
    const kind = kindOf(id);
    if (!kind || !known.has(id)) continue;
    const end = index + ref.length;
    const before = line.text.slice(0, index);
    const title = titleOf(id);
    const beside = title && line.text.slice(Math.max(0, index - title.length - 4), end + title.length + 4);
    if (title && !beside?.includes(title)) {
      edits.push([index, end, t("client.ref.named", { title })]);
    } else if (title || SAID_BEFORE.test(before)) {
      // One of the two spaces around it goes with it.
      const space = /\s$/.test(before);
      edits.push([space ? index - 1 : index, !space && line.text[end] === " " ? end + 1 : end, ""]);
    } else {
      const said = t(`client.ref.${kind}`);
      const starts = /(?:^|[.!?]\s+)$/.test(before);
      edits.push([index, end, starts ? said.charAt(0).toUpperCase() + said.slice(1) : said]);
    }
  }
  return edits.length > 0 ? edit(line, edits) : line;
}

export function cleanRuns(runs: Run[], naming: Naming): Run[] {
  if (!runs.some((run) => !isKept(run) && HAS.test(run.text))) return runs;
  let line: Line = { text: "", from: [] };
  runs.forEach((run, i) => {
    const text = isKept(run) ? KEPT : run.text;
    line.text += text;
    for (let n = 0; n < text.length; n++) line.from.push(i);
  });
  line = brackets(line, naming);
  line = cut(line, OPENING, naming);
  line = cut(line, CLOSING, naming);
  line = words(line, naming);
  const cleaned: Run[] = [];
  for (let at = 0; at < line.text.length; ) {
    const i = line.from[at] as number;
    let end = at + 1;
    while (line.from[end] === i) end++;
    const run = runs[i] as Run;
    cleaned.push(isKept(run) ? run : { ...run, text: line.text.slice(at, end) });
    at = end;
  }
  return cleaned;
}

/** Without the texts that were nothing but numbers. */
export function cleanBlocks(blocks: Block[], naming: Naming): Block[] {
  return blocks.flatMap((block): Block[] => {
    if (block.kind === "rule" || block.kind === "code") return [block];
    if (block.kind === "table") {
      return [
        {
          ...block,
          head: block.head.map((runs) => cleanRuns(runs, naming)),
          rows: block.rows.map((row) => row.map((cell) => cleanBlocks(cell, naming))),
        },
      ];
    }
    const runs = cleanRuns(block.runs, naming);
    if (runs === block.runs) return [block];
    return runs.some(({ text }) => /[\p{L}\p{N}]/u.test(text)) ? [{ ...block, runs }] : [];
  });
}
