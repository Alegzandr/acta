/**
 * Calendar days (due dates, docs/design/data.md request 16). A due date is a
 * day, not a moment: stored and exchanged as `YYYY-MM-DD`, years 2000 to 2099.
 * What is relative ("today", "idle for 7 days") is counted in local days.
 */
export type IsoDate = string & { readonly __isoDate: unique symbol };

export function parseIsoDate(text: string): IsoDate | null {
  if (!/^20\d\d-\d\d-\d\d$/.test(text)) return null;
  const ms = Date.parse(`${text}T00:00:00Z`);
  // "2026-02-30" is either refused or rolled over, depending on the engine.
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== text) return null;
  return text as IsoDate;
}

/** Calendar days from `from` to `to`, negative when `to` is earlier. */
export function daysBetween(from: IsoDate, to: IsoDate): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

const pad = (n: number) => String(n).padStart(2, "0");

export function isoDate(year: number, month: number, day: number): IsoDate | null {
  return parseIsoDate(`${year}-${pad(month)}-${pad(day)}`);
}

/** The local day an instant falls on. */
export function dayOf(ms: number): IsoDate {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` as IsoDate;
}

export const today = (now = Date.now()) => dayOf(now);

/** The first instant of a local day. */
export function midnight(date: IsoDate): number {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  return new Date(year, month - 1, day).getTime();
}

/** May leave the years a due date is kept in: `parseIsoDate` says. */
export const addDays = (date: IsoDate, n: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10) as IsoDate;

export type DueState =
  | { state: "none" | "today" | "closed" }
  | { state: "overdue"; days: number }
  | { state: "soon" | "later"; days: number };

/** One rule for every due mark, filter and count. What is closed is never late. */
export function dueState(on: IsoDate | null, now: IsoDate, open: boolean): DueState {
  if (on === null) return { state: "none" };
  if (!open) return { state: "closed" };
  const days = daysBetween(now, on);
  if (days === 0) return { state: "today" };
  if (days < 0) return { state: "overdue", days: -days };
  return { state: days <= 3 ? "soon" : "later", days };
}
