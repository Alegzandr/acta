/** The rules of the transcripts' screens (docs/design/components-transcripts.md 5). */

import type { IsoDate } from "../../core/date.ts";
import type { WireError } from "../../core/error.ts";
import type { ContactSummary, Owner, Transcript } from "../../core/model.ts";
import { personKey } from "../../core/text.ts";
import type { TranscriptProblem } from "../../core/transcript.ts";
import { splitLines } from "../../core/transcript-lines.ts";
import type { Translate } from "../../shared/i18n/index.ts";
import { sizeText } from "../../shared/i18n/size.ts";
import { dateText } from "../../shared/i18n/time.ts";
import type { Language } from "../../shared/preferences.ts";
import { type Provider, promptFor } from "../../shared/providers.ts";
import type { TranscriptLine } from "../design/index.ts";
import type { Person } from "../people.ts";

export const TITLE_MAX = 120;
export const PEOPLE_MAX = 30;
export const FILE_MAX = 10 * 1024 * 1024;
const EXTENSIONS = ["vtt", "srt", "txt", "text", "md", "markdown", "docx"];
export const ACCEPT = EXTENSIONS.map((one) => `.${one}`).join(",");

export const readable = (name: string) => EXTENSIONS.some((one) => name.toLowerCase().endsWith(`.${one}`));

export const dayText = (language: Language, day: IsoDate) => dateText(language, new Date(`${day}T00:00:00`));

/** The file's name without its extension, or "Meeting 24 Dec 2026" for a pasted text. */
export function defaultTitle(t: Translate, language: Language, file: string | null, day: IsoDate): string {
  const name = file?.trim() ?? "";
  const stem = name.replace(/\.[^.]*$/, "").trim() || name;
  const title = stem || t("transcript.default_title", { date: dayText(language, day) });
  return [...title].slice(0, TITLE_MAX).join("");
}

/** Why a file or a text cannot be taken. `size`: the file's. */
export function refusalText(t: Translate, language: Language, { data }: Pick<WireError, "data">, size = 0): string {
  const limit = typeof data.limit === "number" ? data.limit : 0;
  switch (data.problem as TranscriptProblem | undefined) {
    case "unsupported":
      return t("transcript.err_type");
    case "tooLarge":
      return t("transcript.err_large", { size: sizeText(language, size), limit: sizeText(language, limit) });
    case "tooLargeUnpacked":
      return t("transcript.err_unpacked", { limit: sizeText(language, limit) });
    case "tooManyLines":
      return t("transcript.err_lines", { limit });
    case "tooLong":
      return t("transcript.err_long");
    case "empty":
      return t("transcript.err_empty");
    case "notWord":
      return t("transcript.err_docx");
    default:
      return t("transcript.err_read");
  }
}

const seconds = (time: string) => time.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
const two = (n: number) => String(n).padStart(2, "0");

/** `at` in the shortest form that holds `last`, so every line of a transcript has the same one. */
export function shortTime(at: number, last: number): string {
  const [h, m, s] = [Math.floor(at / 3600), Math.floor(at / 60) % 60, at % 60];
  if (last >= 3600) return `${h}:${two(m)}:${two(s)}`;
  return `${last >= 600 ? two(m) : m}:${two(s)}`;
}

/** The lines to show, the speaker only when it changes. `timed`: one of them has a time. */
export function linesOf(text: string): { lines: TranscriptLine[]; timed: boolean } {
  const kept = splitLines(text);
  const last = kept.reduce((max, { time }) => Math.max(max, time === null ? 0 : seconds(time)), 0);
  let speaking: string | null = null;
  const lines = kept.map(({ time, speaker, words }, id): TranscriptLine => {
    const changed = speaker !== null && speaker !== speaking;
    speaking = speaker ?? speaking;
    return {
      ...{ id, text: words },
      ...(time !== null && { time: shortTime(seconds(time), last) }),
      ...(changed && { speaker }),
    };
  });
  return { lines, timed: kept.some(({ time }) => time !== null) };
}

export interface Speaker {
  name: string;
  /** The contact of that name nearest to the record; null: "Not a contact yet". */
  contact: { id: number; name: string } | null;
}

/** `visible`: the contacts seen from the record, the nearest first. */
export const matchSpeakers = (speakers: readonly string[], visible: readonly ContactSummary[]): Speaker[] =>
  speakers.map((name) => {
    const key = personKey(name);
    const found = visible.find(({ contact }) => contact.deletedAt === null && personKey(contact.name) === key);
    return { name, contact: found ? { id: found.contact.id, name: found.contact.name } : null };
  });

export const samePerson = (a: Person, b: Person) =>
  a.id === null && b.id === null ? personKey(a.name) === personKey(b.name) : a.id === b.id;

/** One more, unless they are there or the transcript names as many as it can. */
export const withPerson = (people: readonly Person[], person: Person): Person[] =>
  people.length >= PEOPLE_MAX || people.some((one) => samePerson(one, person)) ? [...people] : [...people, person];

/** An epic's own first, then its topics', in the store's order. */
export function sectionRows(owner: Owner, all: readonly Transcript[]): Transcript[] {
  const own = (one: Transcript) => one.owner.level === owner.level && one.owner.id === owner.id;
  return [...all.filter(own), ...all.filter((one) => !own(one))];
}

export const processCommand = (id: number, agent: Provider) => promptFor(agent, `/acta:transcript R-${id}`);
