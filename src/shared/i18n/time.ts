/** The time forms of docs/design/copy.md 10.2: 24-hour clock, day then month. */
import type { Language } from "../preferences.ts";
import { translate } from "./index.ts";

const MONTHS: Record<Language, readonly string[]> = {
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  fr: ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."],
};
// From Sunday, as Date.getDay counts.
const WEEKDAYS: Record<Language, readonly string[]> = {
  en: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
  fr: ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."],
};
const WEEKDAYS_FR_FULL = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];

const localDay = (d: Date) => Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000);
const clock = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
const dayOfMonth = (language: Language, d: Date) =>
  language === "fr" && d.getDate() === 1 ? "1er" : String(d.getDate());
const month = (language: Language, d: Date) => MONTHS[language][d.getMonth()];
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** "14:05", local. */
export const clockTime = (at: number) => clock(new Date(at));

/** "Mon", "lun.". */
export const shortWeekday = (language: Language, at: number) => WEEKDAYS[language][new Date(at).getDay()] ?? "";
export const isSameDay = (a: number, b: number) => localDay(new Date(a)) === localDay(new Date(b));
/** "42%", "42 %". */
export const percent = (language: Language, n: number) => (language === "fr" ? `${n}\u00a0%` : `${n}%`);

/** "3 Nov 2026". */
export const dateText = (language: Language, d: Date) =>
  `${dayOfMonth(language, d)} ${month(language, d)} ${d.getFullYear()}`;

/** "3 Nov". */
export const dayMonth = (language: Language, at: number) =>
  `${dayOfMonth(language, new Date(at))} ${month(language, new Date(at))}`;
/** Whole local days from now, negative once it is past. */
export const daysUntil = (at: number, now: number) => localDay(new Date(at)) - localDay(new Date(now));

/** "3 Nov 2026, 09:12". */
export const dateTime = (language: Language, at: number) =>
  translate(language, "time.datetime", { date: dateText(language, new Date(at)), time: clockTime(at) });

/** Always with its time, to tell apart what changed twice a day: "Today, 14:05", "Mon 09:12", "3 Nov 2026, 09:12". */
export function momentTime(language: Language, at: number, now = Date.now()): string {
  const days = localDay(new Date(now)) - localDay(new Date(at));
  if (days === 0) return capitalize(translate(language, "time.today", { time: clockTime(at) }));
  return days >= 1 && days <= 6 ? capitalize(longTime(language, at, now)) : dateTime(language, at);
}

/** In the name of a file, never localised: "2026-11-21" and "14.05", as Windows refuses ":". */
export function fileMoment(at: Date): { date: string; time: string } {
  const two = (n: number) => String(n).padStart(2, "0");
  return {
    date: `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`,
    time: `${two(at.getHours())}.${two(at.getMinutes())}`,
  };
}

/** The heading of a day in the timeline: "Today", "Yesterday", then the date. */
export function dayTitle(language: Language, at: number, now = Date.now()): string {
  const days = localDay(new Date(now)) - localDay(new Date(at));
  if (days === 0) return capitalize(translate(language, "time.today_word"));
  if (days === 1) return translate(language, "time.short.yesterday");
  return dateText(language, new Date(at));
}

/** "12 min ago", "yesterday 14:05", "Mon 09:12", "3 Nov 2026". */
export function longTime(language: Language, at: number, now = Date.now()): string {
  const [then, today] = [new Date(at), new Date(now)];
  const seconds = Math.floor((now - at) / 1000);
  if (seconds < 60) return translate(language, "time.now");
  if (seconds < 3600) return translate(language, "time.minutes", { n: Math.floor(seconds / 60) });
  const days = localDay(today) - localDay(then);
  const time = clock(then);
  if (days === 0) return translate(language, "time.hours", { n: Math.floor(seconds / 3600) });
  if (days === 1) return translate(language, "time.yesterday", { time });
  if (days <= 6) {
    const names = language === "fr" ? WEEKDAYS_FR_FULL : WEEKDAYS.en;
    return translate(language, "time.weekday", { weekday: names[then.getDay()] ?? "", time });
  }
  return translate(language, "time.date", { date: dateText(language, then) });
}

/** Under this many days, a day and its month name one day only, whatever the year. */
const SAME_HALF_YEAR = 183;

/** The short form of lists: "Yesterday", "Mon", "3 Nov", "Nov 2025". */
export function compactTime(language: Language, at: number, now = Date.now()): string {
  const [then, today] = [new Date(at), new Date(now)];
  const days = localDay(today) - localDay(then);
  if (now - at < 3_600_000 || days === 0) return capitalize(longTime(language, at, now));
  if (days === 1) return translate(language, "time.short.yesterday");
  if (days <= 6) return capitalize(shortWeekday(language, at));
  const text =
    then.getFullYear() === today.getFullYear() || (days > 0 && days < SAME_HALF_YEAR)
      ? dayMonth(language, at)
      : `${month(language, then)} ${then.getFullYear()}`;
  return capitalize(text);
}
