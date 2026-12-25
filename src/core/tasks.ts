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
  /** The heading it was under, as written: it tells apart lines that say the same. */
  under: string;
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
function twins(lines: string[], was: string, fenced: boolean): { index: number; under: string }[] {
  const at = taskAt(was);
  if (at < 0) return [];
  const plain = setState(was, at, false);
  const found: { index: number; under: string }[] = [];
  let fence = "";
  let under = "";
  for (let i = 0; i < lines.length; i += 2) {
    const line = lines[i] ?? "";
    const [, signs = "", rest = ""] = FENCE.exec(line) ?? [];
    if (signs && !fence) {
      if (signs[0] === "~" || !rest.includes("`")) fence = signs;
    } else if (fence && signs.startsWith(fence) && !rest.trim()) fence = "";
    if (!fence && /^ {0,3}#{1,6}(?:[ \t]|$)/.test(line)) under = line;
    const same = line.length === was.length && taskAt(line) === at && setState(line, at, false) === plain;
    if (same && (fence !== "") === fenced) found.push({ index: i, under });
  }
  return found;
}

/** The click on the box of the line `index` of `text`, as it is drawn; `null` when that is no task. */
export function tickAt(text: string, index: number, checked: boolean): Tick | null {
  const lines = linesOf(text);
  const was = lines[2 * index] ?? "";
  for (const fenced of [false, true]) {
    const all = twins(lines, was, fenced);
    const nth = all.findIndex((one) => one.index === 2 * index);
    const found = all[nth];
    if (found) return { was, checked, nth, among: all.length, fenced, under: found.under };
  }
  return null;
}

/**
 * Which line of `text` the task is on now, from 0. `null` when it is gone or
 * changed. Where several say the same, also when there are not as many as before
 * or when it is under another heading: which one was meant is not known then.
 * Two under one heading that changed places are the same to a reader too.
 */
export function lineOfTask(text: string, { was, nth, among, fenced, under }: Tick): number | null {
  const all = twins(linesOf(text), was, fenced);
  const found = all.length === among && Number.isInteger(nth) ? all[nth] : undefined;
  return found && (among === 1 || found.under === under) ? found.index / 2 : null;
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
