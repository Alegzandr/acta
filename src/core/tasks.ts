/** Tasks of a Markdown text, ticked where they are read: one character of the text changes. */

/** What a click on a task box says: the text it was drawn from may be older than the stored one. */
export interface Tick {
  /** The line of the box in that text, from 0, and what it said there. */
  line: number;
  was: string;
  checked: boolean;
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

/**
 * `text` with the task ticked or cleared. The task is where it was seen, or
 * on the only line that still says the same. "same" when it is so already (a
 * second click came before the text was drawn again), `null` when the task is
 * gone, changed, or there several times.
 */
export function tickTask(text: string, tick: Tick): Ticked | "same" | null {
  const { line, was, checked } = tick;
  const at = taskAt(was);
  if (at < 0) return null;
  // The endings stay as they are, and so does a byte order mark.
  const lines = text.split(/(\r\n|\r|\n)/);
  const textOf = (index: number) => {
    const found = lines[2 * index];
    return index === 0 ? found?.replace(/^\ufeff/, "") : found;
  };
  // `[X]` and `[x]` say the same.
  const isAs = (index: number, ticked: boolean) => {
    const found = textOf(index)?.replace(/\[X\]/g, "[x]");
    return found === (ticked ? setState(was, at, true) : setState(was, at, false)).replace(/\[X\]/g, "[x]");
  };
  let index = line;
  if (!isAs(line, !checked)) {
    if (isAs(line, checked)) return "same";
    const same: number[] = [];
    for (let i = 0; 2 * i < lines.length; i++) if (isAs(i, !checked)) same.push(i);
    if (same.length !== 1) return null;
    index = same[0] as number;
  }
  const mark = (lines[2 * index]?.length ?? 0) - was.length;
  lines[2 * index] = setState(lines[2 * index] ?? "", at + mark, checked);
  const said = [...was.slice(at + 2).trim()];
  return {
    text: lines.join(""),
    item: said.length > ITEM_MAX ? `${said.slice(0, ITEM_MAX).join("")}…` : said.join(""),
  };
}
