/** The day of a meeting, from what its text says before anyone speaks, or from the name of its file. */
import type { IsoDate } from "../../core/date.ts";
import { parseTyped } from "../../core/typed-date.ts";

/** What stands above a transcript is short. */
const HEAD_LINES = 5;
const HEAD_CHARS = 100;

/** With its year, always: "le 3 mars" said in a meeting may be any other day. */
const DATES = [
  /(?<!\d)(?<iso>\d{4}[-_.]\d\d[-_.]\d\d)(?!\d)/g,
  /(?<!\d)(?<iso>(?:19|20)\d{2}[01]\d[0-3]\d)(?!\d)/g,
  /(?<![\d/.-])(?<a>\d\d?)[-/._](?<b>\d\d?)[-/._](?<year>\d{4})(?!\d)/g,
  /(?<!\d)(?<day>\d\d?)(?:er|st|nd|rd|th)?[ _-]+(?:of )?(?<month>\p{L}+)\.?,?[ _-]+(?<year>\d{4})(?!\d)/gu,
  /(?<!\p{L})(?<month>\p{L}+)\.?[ _-]+(?<day>\d\d?)(?:st|nd|rd|th)?,?[ _-]+(?<year>\d{4})(?!\d)/gu,
];

/** The latest day in a text that is not to come: a file is named, and a meeting held, after what it speaks of. */
function dayIn(text: string, today: IsoDate): IsoDate | null {
  const days = DATES.flatMap((pattern) => [...text.matchAll(pattern)]).flatMap(({ groups }) => {
    const { iso, a, b, day, month, year } = groups ?? {};
    const digits = iso?.replace(/\D/g, "");
    if (digits) return parseTyped(`${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6)}`, today) ?? [];
    if (!a) return parseTyped(`${day} ${month} ${year}`, today) ?? [];
    // The day first, as in the date picker, unless it can only be the month.
    return parseTyped(`${a}/${b}/${year}`, today) ?? parseTyped(`${b}/${a}/${year}`, today) ?? [];
  });
  return latest(days.filter((day) => day <= today));
}

const latest = (days: IsoDate[]) => days.sort().at(-1) ?? null;

/** `Date: 28 December 2026` says it outright. */
const LABEL =
  /^(?:date|meeting date|date (?:de|of) (?:la |l['’]|the )?(?:réunion|meeting|atelier|workshop|call|appel|point|séance|session)|date et heure|date and time|le|on|when|quand|day|jour)\s?$/iu;
/** `Kickoff: …`, `Compte rendu : …`. Any other word before a colon is someone who speaks. */
const HEADING =
  /^(?:(?:the|le|la|les) )?(?:réunion|meeting|kick-?off|atelier|workshop|comité|committee|steering|point|call|appel|compte[ -]rendu|minutes|notes|transcription|transcript|title|titre|subject|objet|sujet)(?!\p{L})/iu;

export function meetingDay(file: string | null, text: string, today: IsoDate): IsoDate | null {
  // Enough for the lines above a transcript, however long it is.
  const lines = text.split("\n", HEAD_LINES).map((line) => ({ line, label: /^([^:]{1,60}): /.exec(line)?.[1] }));
  for (const { line, label } of lines) {
    const day = label && LABEL.test(label) ? dayIn(line.slice(0, HEAD_CHARS), today) : null;
    if (day) return day;
  }
  const above: IsoDate[] = [];
  for (const { line, label } of lines) {
    if (/^\[\d\d:\d\d:\d\d\] /.test(line)) break;
    // `Réunion du 28/12/2026 : lancement`, not `Speaker 1: …`.
    if (label !== undefined && !HEADING.test(label) && !dayIn(label, today)) break;
    // A sentence is something said.
    if (line.length > HEAD_CHARS || (!label && /[.!?…]$/.test(line))) continue;
    const day = dayIn(line, today);
    if (day) above.push(day);
  }
  return latest(above) ?? (file ? dayIn(file, today) : null);
}
