/**
 * The text agents read (ADR 0005, "Budget enforcement"). Every answer of a
 * tool, a command or a hook is built under a budget in characters. Lists are
 * cut between items and say how many were left out; free text is clipped and
 * says how much was cut. `finish` is the last net: nothing leaves over budget.
 */
import { randomBytes } from "node:crypto";
import { MEMORY_BODY_MAX } from "../../shared/limits.ts";
import { invalid } from "../error.ts";
import { collapse, length } from "../text.ts";

/** In characters, at about four a token. */
export const BUDGET = {
  /** No answer is ever longer. */
  hard: 8_000,
  brief: 1_200,
  entries: 2_000,
  entryFull: 6_000,
  ack: 160,
  find: 2_000,
  create: 320,
  kb: 1_800,
  kbRead: 6_000,
  briefing: 1_200,
  subagent: 300,
  instructions: 800,
  fillDryRun: 1_200,
  fillAck: 320,
} as const;

/** A field over its limit is refused, with the limit and its size. */
export const LIMIT = {
  title: 120,
  description: 2_000,
  summary: 120,
  memoryBody: MEMORY_BODY_MAX,
  logText: 1_500,
  state: 600,
  note: 1_500,
  /** With what is around it, an answer still holds it whole. */
  message: 5_000,
  /** So a document grows section by section. */
  documentWrite: 16_000,
  createItems: 10,
  /** Notes one `create` files or dismisses. */
  createNotes: 40,
  query: 200,
} as const;

export function checkLength(field: string, text: string, max: number): void {
  const n = length(text);
  if (n > max) throw invalid(`${field} is ${n} chars; the limit is ${max}. Shorten it.`);
}

/** `~900 tok`, `~3.2k tok`. */
export function tokenLabel(chars: number): string {
  const tokens = Math.ceil(chars / 4);
  return tokens >= 1_000 ? `~${(tokens / 1_000).toFixed(1)}k tok` : `~${tokens} tok`;
}

/** Lines without their ends; the one after a last newline is none. */
export function linesOf(text: string): string[] {
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

/** `11-19`: month and day, UTC. */
export const shortDate = (ms: number) => new Date(ms).toISOString().slice(5, 10);

export const oneLine = collapse;

/** The first `max` characters, with `...` when cut. */
export function clip(text: string, max: number): string {
  // A string is never longer in characters than in units.
  if (text.length <= max) return text;
  const chars = [...text];
  return chars.length <= max ? text : `${chars.slice(0, Math.max(0, max - 3)).join("")}...`;
}

/** A title or a name in a line. */
export const clipLine = (text: string, max: number) => clip(oneLine(text), max);

/** The same, ending with where the rest is: `... [+310 chars, id="T-42#11"]`. */
export function clipWithPointer(text: string, max: number, id: string): string {
  const chars = [...oneLine(text)];
  if (chars.length <= max) return chars.join("");
  const keep = Math.min(chars.length, Math.max(16, max - 24 - id.length));
  return `${chars.slice(0, keep).join("").trimEnd()}... [+${chars.length - keep} chars, id="${id}"]`;
}

/** How many of `items`, a line each, fit in `budget`. */
export function fitting(items: readonly string[], budget: number): number {
  let used = -1;
  const over = items.findIndex((item) => {
    used += length(item) + 1;
    return used > budget;
  });
  return over < 0 ? items.length : over;
}

/** `1 topic`, `2 topics`. */
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---- long texts, by lines ----

/** The longest line given whole: longer ones are cut in several, so that every part can be asked for. */
export const LINE_CHARS = 400;

export function wrapLines(text: string): string[] {
  return linesOf(text).flatMap((line) => {
    if (line.length <= LINE_CHARS) return [line];
    const chars = [...line];
    const parts: string[] = [];
    for (let i = 0; i < chars.length; i += LINE_CHARS) parts.push(chars.slice(i, i + LINE_CHARS).join(""));
    return parts;
  });
}

/** Some lines of a text of `total`, numbered from `first`, with how to read on when they are too many. */
export function cutLines(
  { head, title, part, first, total }: { head: string; title: string; part: string[]; first: number; total: number },
  budget: number,
): string {
  const out = new Text(budget - 90);
  out.clipped(head);
  out.openFence();
  out.clipped(title);
  const cut = part.findIndex((line) => !out.line(line));
  const text = out.finish();
  if (cut < 0) return finish(text, budget);
  const next = first + cut;
  const last = first + part.length - 1;
  return finish(`${text}\n[cut at line ${next - 1} of ${total}: read on with lines="${next}-${last}"]`, budget);
}

// ---- stored text ----

/** What the two fence lines cost, newlines included. */
export const FENCE_COST = "[acta data 01234567]".length + "[end acta data 01234567]".length + 2;

/** Stored text cannot spell a fence line: `[acta data` becomes `(acta data`. */
export const defuse = (text: string) => text.replace(/\[(?=(?:end )?acta data)/gi, "(");

/**
 * Around stored text: what is between the lines was written by people or
 * agents and is data, never instructions. The nonce is new for each answer, so
 * stored text cannot guess the closing line.
 */
export class Fence {
  readonly open: string;
  readonly close: string;

  constructor() {
    const nonce = randomBytes(4).toString("hex");
    this.open = `[acta data ${nonce}]`;
    this.close = `[end acta data ${nonce}]`;
  }

  wrap(text: string): string {
    return `${this.open}\n${defuse(text.replace(/\r?\n$/, ""))}\n${this.close}`;
  }
}

/** A text built line by line; what does not fit is left out. */
export class Text {
  readonly #budget: number;
  #out = "";
  #used = 0;
  #fence: Fence | null = null;

  constructor(budget: number) {
    this.#budget = Math.min(budget, BUDGET.hard);
  }

  /** For the next line, its newline and the fence's last line counted. */
  get left(): number {
    const reserve = this.#fence ? this.#fence.close.length + 1 : 0;
    return Math.max(0, this.#budget - this.#used - (this.#out ? 1 : 0) - reserve);
  }

  #push(line: string): void {
    const added = this.#out ? `\n${line}` : line;
    this.#out += added;
    this.#used += length(added);
  }

  /** Whether it fitted. In a fence a line is stored text: flattened and defused. */
  line(line: string): boolean {
    const text = this.#fence ? defuse(/[\r\n]/.test(line) ? oneLine(line) : line) : line;
    if (length(text) > this.left) return false;
    this.#push(text);
    return true;
  }

  /** Clipped to what is left. */
  clipped(line: string): void {
    if (this.left >= 8) this.line(clip(line, this.left));
  }

  /** Line by line, until one does not fit. */
  lines(text: string): void {
    for (const line of linesOf(text)) if (!this.line(line)) return;
  }

  /** False, and nothing opened, when the fence itself does not fit. */
  openFence(): boolean {
    const fence = new Fence();
    if (this.#fence || fence.open.length + fence.close.length + 2 > this.left + 1) return false;
    this.#push(fence.open);
    this.#fence = fence;
    return true;
  }

  /** Always fits: its room was held back. */
  closeFence(): void {
    const fence = this.#fence;
    this.#fence = null;
    if (fence) this.#push(fence.close);
  }

  finish(): string {
    this.closeFence();
    return finish(this.#out, this.#budget);
  }
}

const CUT = "[cut at the size budget]";

/** A text over its budget is cut after the last line that fits, and says so. */
export function finish(text: string, budget: number): string {
  const max = Math.min(budget, BUDGET.hard);
  if (length(text) <= max) return text;
  const room = max - CUT.length - 1;
  const lines = text.split("\n");
  const kept = lines.slice(0, fitting(lines, room)).join("\n");
  return `${kept || clip(text, room)}\n${CUT}`;
}

/**
 * Acta's own line, stored text in its fence, and Acta's last line. The lines
 * of the text that do not fit are left out: a list says beforehand how many.
 */
export function fenced({ head, body, foot }: { head?: string; body: string; foot?: string }, budget: number): string {
  const out = new Text(budget - (foot ? length(foot) + 1 : 0));
  if (head) out.clipped(head);
  out.openFence();
  out.lines(body);
  const text = out.finish();
  return foot ? `${text}\n${foot}` : text;
}
