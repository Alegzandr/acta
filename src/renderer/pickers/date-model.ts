/** The date picker without its window (docs/design/components-records.md 5, Due date picker). */
import { addDays, type IsoDate, isoDate } from "../../core/date.ts";
import { addMonths, parseTyped } from "../../core/typed-date.ts";

export type Preview =
  | { kind: "empty" }
  | { kind: "day"; day: IsoDate }
  /** Not a date, or one whose year is outside 2000 to 2099. */
  | { kind: "invalid" | "range" };

export function preview(input: string, today: IsoDate): Preview {
  if (!input.trim()) return { kind: "empty" };
  const day = parseTyped(input, today);
  if (day) return { kind: "day", day };
  // The same text with its year put in range: would it be a date?
  const inRange = input.replace(/\d+/g, (n) => (n.length === 4 && (n < "2000" || n > "2099") ? "2050" : n));
  return { kind: inRange !== input && parseTyped(inRange, today) ? "range" : "invalid" };
}

export const firstOf = (day: IsoDate) => `${day.slice(0, 8)}01` as IsoDate;

/** From Monday, 0 to 6. */
const weekday = (day: IsoDate) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;

const MIN = isoDate(2000, 1, 1) as IsoDate;
const MAX = isoDate(2099, 12, 31) as IsoDate;
const inRange = (day: IsoDate): IsoDate => (day < MIN ? MIN : day > MAX ? MAX : day);

/** Six weeks from the Monday on or before the first of the month. */
export const monthGrid = (month: IsoDate): IsoDate[] =>
  Array.from({ length: 42 }, (_, i) => addDays(month, i - weekday(month)));

export const turn = (month: IsoDate, months: number) => firstOf(inRange(addMonths(month, months)));

export interface GridKey {
  key: string;
  shiftKey: boolean;
}

/** Where a key takes the cursor: another day, the input above the grid, or null for a key it does not read. */
export function moveCursor(cursor: IsoDate, { key, shiftKey }: GridKey, today: IsoDate): IsoDate | "input" | null {
  const by = (days: number) => inRange(addDays(cursor, days));
  switch (key) {
    case "ArrowLeft":
      return by(-1);
    case "ArrowRight":
      return by(1);
    case "ArrowDown":
      return by(7);
    case "ArrowUp":
      return cursor < (monthGrid(firstOf(cursor))[7] as IsoDate) ? "input" : by(-7);
    case "Home":
      return by(-weekday(cursor));
    case "End":
      return by(6 - weekday(cursor));
    case "PageUp":
      return inRange(addMonths(cursor, shiftKey ? -12 : -1));
    case "PageDown":
      return inRange(addMonths(cursor, shiftKey ? 12 : 1));
    case "t":
    case "T":
      return today;
    default:
      return null;
  }
}
