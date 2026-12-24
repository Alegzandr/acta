/**
 * The lines of a transcript as kept: `[hh:mm:ss] Speaker: words`, the time and
 * the speaker when known (ADR 0016). Also used by the page, to show them.
 */
import { length } from "./text.ts";

const NAME_MAX = 40;

export interface TranscriptLine {
  time: string | null;
  speaker: string | null;
  words: string;
}

/** One line of text: runs of blanks and control characters to one space. */
export const oneLine = (text: string) => text.replace(/[\s\p{Cc}]+/gu, " ").trim();

/** A speaker's name as kept, null when it is no name at all. */
export function speakerName(text: string): string | null {
  const name = oneLine(text).replace(/^[*_\s]+|[*_\s]+$/g, "");
  return name && length(name) <= NAME_MAX ? name : null;
}

/**
 * Whether a text reads as a person's name: one to five words with a capital
 * or a particle, no digits, no sentence punctuation. `Speaker 1` counts too.
 */
export function looksLikeName(text: string): boolean {
  const name = text.trim();
  if (!name || length(name) > NAME_MAX) return false;
  if (/^speaker\s+\d+$/i.test(name)) return true;
  if (/[\d?!;:/\\()[\]{}<>=+"#@*]/.test(name)) return false;
  const words = name.split(/\s+/);
  return words.length <= 5 && words.every((w) => /^(?!\p{Ll})\p{L}|^(de|du|des|la|le|van|von|da|di)$/u.test(w));
}

function splitLine(line: string): TranscriptLine {
  const time = /^\[(\d\d:\d\d:\d\d)\] /.exec(line)?.[1] ?? null;
  const rest = time ? line.slice(11) : line;
  const at = rest.indexOf(": ");
  const name = at < 0 ? "" : rest.slice(0, at);
  if (name.trim() === name && looksLikeName(name)) return { time, speaker: name, words: rest.slice(at + 2) };
  return { time, speaker: null, words: rest };
}

/**
 * Takes a kept text apart. A prefix that does not read as a name (an address,
 * a user name, "(Guest)") is a speaker when it opens at least two lines.
 */
export function splitLines(text: string): TranscriptLine[] {
  const lines = text.split("\n").map(splitLine);
  const prefix = ({ speaker, words }: TranscriptLine) => {
    const at = speaker === null ? words.indexOf(": ") : -1;
    const name = words.slice(0, Math.max(at, 0));
    return name && !name.includes(":") && speakerName(name) === name ? name : null;
  };
  const seen = new Map<string, number>();
  for (const line of lines) {
    const name = prefix(line);
    if (name) seen.set(name, (seen.get(name) ?? 0) + 1);
  }
  return lines.map((line) => {
    const name = prefix(line);
    if (!name || (seen.get(name) ?? 0) < 2) return line;
    return { ...line, speaker: name, words: line.words.slice(name.length + 2) };
  });
}
