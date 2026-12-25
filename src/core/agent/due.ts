/** Due days as agents read and give them (data.md requests 16 and 17): the UI's own rule, in text. */
import { addDays, daysBetween, dueState, type IsoDate, parseIsoDate } from "../date.ts";
import { invalid } from "../error.ts";
import { length } from "../text.ts";
import { clip, clipLine } from "./render.ts";

/** `2026-12-04`, or `""` for none. Exact on purpose: no words, nothing guessed. */
export function dueArg(text: string): IsoDate | null {
  const given = text.trim();
  const day = parseIsoDate(given);
  if (given && !day) throw invalid(`due must be YYYY-MM-DD (2000-2099) or "" to clear, got "${clipLine(text, 30)}"`);
  return day;
}

/** `11-27` in the reader's year, `2027-02-03` in another. */
export const shortDay = (day: IsoDate, today: IsoDate) => (day.slice(0, 4) === today.slice(0, 4) ? day.slice(5) : day);

/** In a header: ` · due 11-27 (6d)`, ` · overdue 3d (due 11-18)`. Never late once closed. */
export function dueSegment(due: IsoDate | null, today: IsoDate, open: boolean): string {
  const state = dueState(due, today, open);
  if (due === null) return "";
  const day = shortDay(due, today);
  if (!("days" in state)) return state.state === "today" ? " · due today" : ` · due ${day}`;
  if (state.state === "overdue") return ` · overdue ${state.days}d (due ${day})`;
  return state.days === 1 ? " · due tomorrow" : ` · due ${day} (${state.days}d)`;
}

/** In a list: ` · due 11-27`, ` · overdue 3d`; nothing for what is closed. */
export function shortDueSegment(due: IsoDate | null, today: IsoDate, open: boolean): string {
  const state = dueState(due, today, open);
  if (due === null || state.state === "closed") return "";
  if (!("days" in state)) return " · due today";
  if (state.state === "overdue") return ` · overdue ${state.days}d`;
  return state.days === 1 ? " · due tomorrow" : ` · due ${shortDay(due, today)}`;
}

/** What a write answers, so that the agent sees the day it set: `due 2026-12-15 (in 24d)`. */
export function dueAck(due: IsoDate | null, today: IsoDate, words = { set: "due", cleared: "due cleared" }): string {
  if (due === null) return words.cleared;
  const days = daysBetween(today, due);
  const when = days === 0 ? "today" : days === 1 ? "tomorrow" : days > 0 ? `in ${days}d` : `${-days}d ago`;
  return `${words.set} ${due} (${when})`;
}

export const isOverdue = (due: IsoDate | null, today: IsoDate, open: boolean) =>
  dueState(due, today, open).state === "overdue";

/** `find(due=...)`: the first day that is too late to match. */
export function dueCutoff(filter: string, today: IsoDate): IsoDate {
  const word = filter.trim().toLowerCase();
  if (word === "overdue") return today;
  if (word === "week") return addDays(today, 7);
  throw invalid("due must be overdue or week");
}

/** Length of the Attention line of a brief. */
export const ATTENTION = { project: 160, epic: 120 };

/**
 * `Attention: blocked T-1 +2 · overdue T-4 3d · inbox 5, oldest 9d`: null when
 * nothing needs it. Each list keeps its first item, then they grow in turn
 * while the line fits.
 */
export function attentionLine(lists: [label: string, items: string[]][], last: string | null, max: number) {
  const full = lists.filter(([, items]) => items.length > 0);
  if (full.length === 0 && last === null) return null;
  const shown = full.map(() => 1);
  const render = () => {
    const parts = full.map(([label, items], i) => {
      const more = items.length - (shown[i] ?? 0);
      return `${label} ${items.slice(0, shown[i]).join(", ")}${more > 0 ? ` +${more}` : ""}`;
    });
    return `Attention: ${[...parts, ...(last ? [last] : [])].join(" · ")}`;
  };
  for (let grew = true; grew; ) {
    grew = false;
    for (const [i, [, items]] of full.entries()) {
      const count = shown[i] ?? 0;
      if (count >= items.length) continue;
      shown[i] = count + 1;
      if (length(render()) <= max) grew = true;
      else shown[i] = count;
    }
  }
  return clip(render(), max);
}
