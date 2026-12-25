/** The day of a meeting, from what its text says before anyone speaks, or from the name of its file. */
import type { IsoDate } from "../../core/date.ts";
import { splitLines } from "../../core/transcript-lines.ts";
import { parseTyped } from "../../core/typed-date.ts";

/** What stands above a transcript is short. */
const HEAD_LINES = 5;
const HEAD_CHARS = 160;

/** With its year, always: "le 3 mars" said in a meeting may be any other day. */
const DATES = [
  /(?<!\d)(?<iso>\d{4}[-_.]\d\d[-_.]\d\d)(?!\d)/g,
  /(?<!\d)(?<iso>(?:19|20)\d{2}[01]\d[0-3]\d)(?!\d)/g,
  /(?<![\d/.-])(?<a>\d\d?)[-/._](?<b>\d\d?)[-/._](?<year>\d{4})(?!\d)/g,
  /(?<!\d)(?<day>\d\d?)(?:er|st|nd|rd|th)?[ _-]+(?:of )?(?<month>\p{L}+)\.?,?[ _-]+(?<year>\d{4})(?!\d)/gu,
  /(?<!\p{L})(?<month>\p{L}+)\.?[ _-]+(?<day>\d\d?)(?:st|nd|rd|th)?,?[ _-]+(?<year>\d{4})(?!\d)/gu,
];

function dayIn(text: string, today: IsoDate): IsoDate | null {
  const found = DATES.flatMap((pattern) => [...text.matchAll(pattern)]).sort((x, y) => x.index - y.index);
  for (const { groups } of found) {
    const { iso, a, b, day, month, year } = groups ?? {};
    const digits = iso?.replace(/\D/g, "");
    const written = digits
      ? [`${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6)}`]
      : a
        ? // The day first, as in the date picker, unless it can only be the month.
          [`${a}/${b}/${year}`, `${b}/${a}/${year}`]
        : [`${day} ${month} ${year}`];
    for (const one of written) {
      const date = parseTyped(one, today);
      if (date === null) continue;
      // What was said has been: a later date is the next meeting's.
      if (date <= today) return date;
      break;
    }
  }
  return null;
}

/** `Date: 28 December 2026`, which a transcript reads as someone who speaks. */
const LABEL = /^(?:date|day|jour|when|quand|le|on|meeting|réunion|title|titre|subject|objet)$/iu;

export function meetingDay(file: string | null, text: string, today: IsoDate): IsoDate | null {
  // Enough for the lines above a transcript, however long it is.
  for (const { time, speaker, words } of splitLines(text.split("\n", HEAD_LINES).join("\n"))) {
    if (time !== null || (speaker !== null && !LABEL.test(speaker.split(" ", 1)[0] ?? ""))) break;
    const day = words.length <= HEAD_CHARS ? dayIn(words, today) : null;
    if (day) return day;
  }
  return file ? dayIn(file, today) : null;
}
