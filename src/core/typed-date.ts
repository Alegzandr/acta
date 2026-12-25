/**
 * What a person types into the date picker, in English or French whatever the
 * language of the interface (copy.md 10.2.1): `fri`, `+3`, `dans 2 sem`,
 * `15 déc`, `15/12/26`. Nothing is guessed: null when it is not a date.
 */
import { addDays, type IsoDate, isoDate, parseIsoDate } from "./date.ts";
import { fold } from "./text.ts";

const WEEKDAYS = [
  "mon monday lun lundi",
  "tue tues tuesday mar mardi",
  "wed wednesday mer mercredi",
  "thu thur thurs thursday jeu jeudi",
  "fri friday ven vendredi",
  "sat saturday sam samedi",
  "sun sunday dim dimanche",
];
const MONTHS = [
  "jan january janv janvier",
  "feb february fev fevr fevrier",
  "mar march mars",
  "apr april avr avril",
  "may mai",
  "jun june juin",
  "jul july juil juillet",
  "aug august aout",
  "sep sept september septembre",
  "oct october octobre",
  "nov november novembre",
  "dec december decembre",
];
const UNITS = ["d day days j jour jours", "w week weeks sem semaine semaines", "m month months mois"];

/** Which of the lists has the word; -1 when none does. */
const among = (lists: string[], word: string) => lists.findIndex((list) => list.split(" ").includes(word));

export function parseTyped(input: string, today: IsoDate): IsoDate | null {
  const words = fold(input)
    .split(/\s+/)
    // `déc.`, `3d`, `1er`.
    .flatMap((word) =>
      word
        .replace(/\.+$/, "")
        .replace(/(\d)(?=\p{L})|(\p{L})(?=\d)/gu, "$& ")
        .split(" "),
    )
    .filter(Boolean);
  const date = words.length === 1 ? oneWord(words[0] as string, today) : phrase(words, today);
  // An offset may leave the years a date is kept in.
  return date && parseIsoDate(date);
}

function oneWord(word: string, today: IsoDate): IsoDate | null {
  switch (word) {
    case "today":
    case "tod":
    case "aujourd'hui":
    case "aujourdhui":
    case "auj":
      return today;
    case "tomorrow":
    case "tom":
    case "tmr":
    case "demain":
      return addDays(today, 1);
    case "apres-demain":
      return addDays(today, 2);
    case "yesterday":
    case "hier":
      return addDays(today, -1);
    case "eom":
      return endOfMonth(today);
  }
  const weekday = among(WEEKDAYS, word);
  if (weekday >= 0) return nextWeekday(today, weekday);
  if (/^[+-]\d{1,4}$/.test(word)) return addDays(today, Number(word));
  const parts = /^(\d\d?)([/.])(\d\d?)(?:\2(\d\d|\d{4}))?$/.exec(word);
  if (parts) return dayMonth(today, Number(parts[1]), Number(parts[3]), parts[4]);
  if (/^\d\d?$/.test(word)) return nextDay(today, Number(word));
  return parseIsoDate(word);
}

function phrase(words: string[], today: IsoDate): IsoDate | null {
  const text = words.join(" ");
  if (text === "next week" || text === "semaine prochaine") return nextWeekday(today, 0);
  if (text === "next month" || text === "mois prochain") return `${addMonths(today, 1).slice(0, 8)}01` as IsoDate;
  if (text === "end of month" || text === "fin du mois") return endOfMonth(today);
  const named = /^next (\S+)$|^(\S+) prochain$/.exec(text);
  if (named) {
    const weekday = among(WEEKDAYS, named[1] ?? named[2] ?? "");
    return weekday < 0 ? null : nextWeekday(today, weekday);
  }

  // `+3 d`, `in 3 days`, `dans 2 sem`: a minus only without `in`.
  const offset = /^(?:(?:in|dans) \+?|([+-]?))(\d{1,4}) (\S+)$/.exec(text);
  const unit = offset ? among(UNITS, offset[3] as string) : -1;
  if (offset && unit >= 0) {
    const n = Number(offset[2]) * (offset[1] === "-" ? -1 : 1);
    return unit === 2 ? addMonths(today, n) : addDays(today, unit === 1 ? 7 * n : n);
  }

  const [first = "", second = "", year, ...rest] = words.filter((word) => word !== "er");
  if (rest.length > 0 || (year !== undefined && !/^(\d\d|\d{4})$/.test(year))) return null;
  const [day, month] = /^\d/.test(first) ? [first, second] : [second, first];
  return /^\d\d?$/.test(day) ? dayMonth(today, Number(day), among(MONTHS, month) + 1, year) : null;
}

const yearMonth = (date: IsoDate) => [Number(date.slice(0, 4)), Number(date.slice(5, 7))] as const;

/** Without a year, the next one on or after today: a 29 February waits for a leap year. */
function dayMonth(today: IsoDate, day: number, month: number, year?: string): IsoDate | null {
  if (year !== undefined) return isoDate(year.length === 2 ? 2000 + Number(year) : Number(year), month, day);
  const [thisYear] = yearMonth(today);
  return firstFrom(today, 4, (k) => isoDate(thisYear + k, month, day));
}

/** The next month with that day, on or after today. */
function nextDay(today: IsoDate, day: number): IsoDate | null {
  const [year, month] = yearMonth(today);
  return firstFrom(today, 12, (k) => isoDate(year + Math.floor((month - 1 + k) / 12), ((month - 1 + k) % 12) + 1, day));
}

function firstFrom(today: IsoDate, tries: number, at: (k: number) => IsoDate | null): IsoDate | null {
  for (let k = 0; k <= tries; k++) {
    const date = at(k);
    if (date !== null && date >= today) return date;
  }
  return null;
}

/** Never today itself: `fri` on a Friday is in 7 days. */
function nextWeekday(today: IsoDate, weekday: number): IsoDate {
  const now = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(today, (weekday - now + 7) % 7 || 7);
}

/** The same day of another month, or its last one. */
export function addMonths(date: IsoDate, n: number): IsoDate {
  const [year, month] = yearMonth(date);
  const lastDay = new Date(Date.UTC(year, month + n, 0));
  const day = Math.min(Number(date.slice(8)), lastDay.getUTCDate());
  return new Date(lastDay.setUTCDate(day)).toISOString().slice(0, 10) as IsoDate;
}

function endOfMonth(date: IsoDate): IsoDate {
  const [year, month] = yearMonth(date);
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10) as IsoDate;
}
