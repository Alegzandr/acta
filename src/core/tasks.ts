/** Tasks of a Markdown text, ticked where they are read: one character of the text changes. */

/** What a click on a task box says: the text it was drawn from may be older than the stored one. */
export interface Tick {
  /** What the line of the box said. */
  was: string;
  checked: boolean;
  /** Which of the lines that say this it is, ticked or not, from 0, and how many there were. */
  nth: number;
  among: number;
  /** Whether the line looks like an example, between code fences. */
  fenced: boolean;
  /** The mark of the whole text, whatever is ticked in it, when several lines say this. */
  seen: number;
}

export interface Ticked {
  text: string;
  /** What the task says, as written, cut short. */
  item: string;
}

const ITEM_MAX = 60;

/** Quote marks and list markers, the last one right before the box: a list marker. */
const TASK = /^(?:[ \t>]|(?:[-*+]|\d{1,9}[.)])(?=[ \t]))*(?:[-*+]|\d{1,9}[.)])[ \t]+\[[ \txX]\](?=[ \t]|$)/;

/** Where the state of a task is on its line; -1 for a line without one. */
export const taskAt = (line: string): number => (TASK.exec(line)?.[0].length ?? 1) - 2;

const setState = (line: string, at: number, checked: boolean) =>
  line.slice(0, at) + (checked ? "x" : " ") + line.slice(at + 1);

/** The line that `tick` leaves: what undoes it looks for that one. */
export const tickedLine = ({ was, checked }: Tick): string => setState(was, taskAt(was), checked);

const isChecked = (line: string, at: number) => /[xX]/.test(line[at] ?? "");

/** The lines of `text`, with the endings between them, and without a byte order mark. */
const linesOf = (text: string) => text.replace(/^\ufeff/, "").split(/(\r\n|\r|\n)/);

const FENCE = /^(?:[ \t>]|(?:[-*+]|\d{1,9}[.)])(?=[ \t]))*(`{3,}|~{3,})(.*)$/;

/**
 * Where the lines are that say the same as `was`, ticked or not, and are as
 * much in code as it. Fences are only looked at by line: what matters is that
 * the text as drawn and as stored are read the same way.
 */
function twins(lines: string[], was: string, fenced: boolean): number[] {
  const at = taskAt(was);
  if (at < 0) return [];
  const plain = setState(was, at, false);
  const found: number[] = [];
  let fence = "";
  for (let i = 0; i < lines.length; i += 2) {
    const line = lines[i] ?? "";
    const [, signs = "", rest = ""] = FENCE.exec(line) ?? [];
    if (signs && !fence) {
      if (signs[0] === "~" || !rest.includes("`")) fence = signs;
    } else if (fence && signs.startsWith(fence) && !rest.trim()) fence = "";
    const same = line.length === was.length && taskAt(line) === at && setState(line, at, false) === plain;
    if (same && (fence !== "") === fenced) found.push(i);
  }
  return found;
}

/** A number for what `lines` say, the same whatever is ticked in them (FNV-1a). */
function markOf(lines: string[]): number {
  let mark = 0x811c9dc5;
  for (let i = 0; i < lines.length; i += 2) {
    const line = lines[i] ?? "";
    const at = taskAt(line);
    const plain = `${at < 0 ? line : setState(line, at, false)}\n`;
    for (let j = 0; j < plain.length; j++) mark = Math.imul(mark ^ plain.charCodeAt(j), 0x01000193);
  }
  return mark >>> 0;
}

/** The click on the box of the line `index` of `text`, as it is drawn; `null` when that is no task. */
export function tickAt(text: string, index: number, checked: boolean): Tick | null {
  const lines = linesOf(text);
  const was = lines[2 * index] ?? "";
  for (const fenced of [false, true]) {
    const all = twins(lines, was, fenced);
    const nth = all.indexOf(2 * index);
    if (nth >= 0) return { was, checked, nth, among: all.length, fenced, seen: all.length > 1 ? markOf(lines) : 0 };
  }
  return null;
}

/**
 * Which line of `text` the task is on now, from 0. `null` when it is gone or
 * changed. Where several say the same, nothing tells for sure which one was
 * meant once anything but what is ticked has changed: `null` then too.
 */
export function lineOfTask(text: string, { was, nth, among, fenced, seen }: Tick): number | null {
  const lines = linesOf(text);
  const all = twins(lines, was, fenced);
  if (all.length !== among || !Number.isInteger(nth) || (among > 1 && markOf(lines) !== seen)) return null;
  const found = all[nth];
  return found === undefined ? null : found / 2;
}

/**
 * `text` with the task ticked or cleared. "same" when it is so already (a
 * second click came before the text was drawn again), `null` when the task is
 * not found for sure.
 */
export function tickTask(text: string, tick: Tick): Ticked | "same" | null {
  const { was, checked } = tick;
  const index = lineOfTask(text, tick);
  if (index === null) return null;
  const at = taskAt(was);
  // The endings stay as they are, and so does a byte order mark.
  const lines = linesOf(text);
  const line = lines[2 * index] ?? "";
  if (isChecked(line, at) === checked) return "same";
  lines[2 * index] = setState(line, at, checked);
  const said = [...was.slice(at + 2).trim()];
  return {
    text: (text.startsWith("\ufeff") ? "\ufeff" : "") + lines.join(""),
    item: said.length > ITEM_MAX ? `${said.slice(0, ITEM_MAX).join("")}…` : said.join(""),
  };
}
