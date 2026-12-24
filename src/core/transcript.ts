/**
 * Meeting transcripts in, one text out (ADR 0016, 2): WebVTT, SubRip, plain
 * text, Markdown and Word all become the lines of `transcript-lines.ts`. The
 * consecutive words of one speaker are one line, under its first time. Over a
 * limit a file is refused, never cut.
 */
import { inflateRawSync } from "node:zlib";
import { ActaError } from "./error.ts";
import { length, trimOf } from "./text.ts";
import { looksLikeName, oneLine, speakerName } from "./transcript-lines.ts";

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_TEXT_BYTES = 5 * 1024 * 1024;
export const MAX_LINES = 20_000;
export const MAX_CHARS = 1_000_000;
/** A line stops growing here: the speaker's next words start another. */
const MERGE_CHARS = 2_000;
const MAX_SPEAKERS = 50;

/** What the import dialog accepts. */
export const TRANSCRIPT_EXTENSIONS = ["vtt", "srt", "txt", "md", "docx"] as const;

export interface ParsedTranscript {
  text: string;
  lines: number;
  /** In order of appearance, to propose participants. */
  speakers: string[];
}

export type TranscriptProblem =
  "unsupported" | "tooLarge" | "tooLargeUnpacked" | "tooManyLines" | "tooLong" | "empty" | "notWord";

const refused = (problem: TranscriptProblem, message: string, limit?: number) =>
  new ActaError("invalid", message, limit === undefined ? { problem } : { problem, limit });
const tooLarge = (limit: number, problem: TranscriptProblem = "tooLarge") =>
  refused(problem, `the text is over the limit of ${limit / 1024} KB`, limit);

type Format = "cues" | "text" | "markdown";
const FORMATS: Record<string, Format> = {
  ...{ vtt: "cues", srt: "cues", txt: "text", text: "text", md: "markdown", markdown: "markdown" },
};

/** Reads an imported file, by the extension of its name. */
export function parseTranscriptFile(name: string, bytes: Buffer): ParsedTranscript {
  const extension = /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? "";
  if (extension !== "docx" && !Object.hasOwn(FORMATS, extension)) {
    throw refused("unsupported", "this file type cannot be read; use .vtt, .srt, .txt, .md or .docx");
  }
  const limit = extension === "docx" ? MAX_FILE_BYTES : MAX_TEXT_BYTES;
  if (bytes.length > limit) throw tooLarge(limit);
  if (extension === "docx") return parse(wordText(bytes), "text");
  return parse(decode(bytes), FORMATS[extension] as Format);
}

/** Reads a pasted text: subtitles are known by their shape. */
export function parsePastedTranscript(text: string): ParsedTranscript {
  if (Buffer.byteLength(text) > MAX_TEXT_BYTES) throw tooLarge(MAX_TEXT_BYTES);
  const [first = "", second = ""] = text
    .replace(/^\ufeff/, "")
    .slice(0, 10_000)
    .split(/[\r\n]+/)
    .map((line) => line.trim())
    .filter(Boolean);
  const isCues =
    first.startsWith("WEBVTT") || cueStart(first) !== null || (/^\d+$/.test(first) && cueStart(second) !== null);
  return parse(text, isCues ? "cues" : "text");
}

/** UTF-8, UTF-16 with its mark, or else Windows-1252: what meeting tools and editors write. */
function decode(bytes: Buffer): string {
  const mark = bytes.toString("latin1", 0, 2);
  if (mark === "\xff\xfe") return new TextDecoder("utf-16le").decode(bytes);
  if (mark === "\xfe\xff") return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

function parse(text: string, format: Format): ParsedTranscript {
  const out = new Lines();
  const lines = text.replace(/^\ufeff/, "").split(/\r\n|\r|\n/);
  if (format === "cues") readCues(lines, out);
  else readText(lines, format === "markdown", out);
  return out.finish();
}

const clock = (seconds: number) =>
  [seconds / 3600, (seconds / 60) % 60, seconds % 60].map((n) => String(Math.floor(n)).padStart(2, "0")).join(":");

/** Collects what was said, refused as soon as it passes a limit. */
class Lines {
  readonly #lines: { time: number | null; speaker: string | null; words: string }[] = [];
  readonly #speakers = new Set<string>();
  #chars = 0;

  add(time: number | null, speaker: string | null, said: string): void {
    const words = oneLine(said);
    if (!words) return;
    if (speaker && this.#speakers.size < MAX_SPEAKERS) this.#speakers.add(speaker);
    const last = this.#lines.at(-1);
    if (last && speaker && last.speaker === speaker && last.words.length + words.length < MERGE_CHARS) {
      last.words += ` ${words}`;
      last.time ??= time;
      this.#chars += 1 + length(words);
    } else {
      this.#lines.push({ time, speaker, words });
      this.#chars += 1 + length(words) + (speaker ? length(speaker) + 2 : 0) + (time === null ? 0 : 11);
    }
    if (this.#lines.length > MAX_LINES) {
      throw refused("tooManyLines", `the transcript is over the limit of ${MAX_LINES} lines`, MAX_LINES);
    }
    if (this.#chars > MAX_CHARS + 1) {
      throw refused("tooLong", `the transcript is over the limit of ${MAX_CHARS} characters`);
    }
  }

  finish(): ParsedTranscript {
    if (this.#lines.length === 0) throw refused("empty", "there is no text in it");
    const text = this.#lines
      .map(({ time, speaker, words }) => {
        const at = time === null ? "" : `[${clock(time)}] `;
        return `${at}${speaker ? `${speaker}: ` : ""}${words}`;
      })
      .join("\n");
    return { text, lines: this.#lines.length, speakers: [...this.#speakers] };
  }
}

/** `h:mm:ss`, `mm:ss`, with or without a fraction, in seconds. */
function seconds(text: string): number | null {
  const parts = /^(\d{1,6})((?::\d{1,2}){1,2})(?:[.,].*)?$/.exec(text.trim());
  if (!parts) return null;
  const rest = (parts[2] as string).slice(1).split(":").map(Number);
  return rest.some((n) => n >= 60) ? null : rest.reduce((sum, n) => sum * 60 + n, Number(parts[1]));
}

// ---- WebVTT and SubRip ----

/** The start of `00:01:02.345 --> 00:01:04.000 align:start`; null for prose with an arrow. */
function cueStart(line: string): number | null {
  const at = line.indexOf("-->");
  if (
    at < 0 ||
    seconds(
      line
        .slice(at + 3)
        .trim()
        .split(/\s/, 1)[0] as string,
    ) === null
  )
    return null;
  return seconds(line.slice(0, at));
}

/** A time line opens a cue, a blank line ends it; what is outside one (notes, styles, numbers) is dropped. */
function readCues(lines: readonly string[], out: Lines): void {
  let time: number | null = null;
  let said: string[] = [];
  const end = () => {
    if (time !== null) {
      for (const [voice, words] of voices(said.join("\n"))) {
        const named = voice === null ? speakerPrefix(words) : null;
        out.add(time, named?.speaker ?? voice, named?.words ?? words);
      }
    }
    time = null;
    said = [];
  };
  for (const raw of lines) {
    const line = raw.trim();
    const start = cueStart(line);
    if (start !== null) {
      // With no blank line between, a number just before is this cue's.
      if (/^\d+$/.test(said.at(-1) ?? "")) said.pop();
      end();
      time = start;
    } else if (!line) end();
    else if (time !== null) said.push(line);
  }
  end();
}

/** `<v Alexandre>Hi</v> <v Marie>Hello` by voice; other tags go, their text stays. */
function voices(payload: string): [voice: string | null, words: string][] {
  const parts: [string | null, string][] = [[null, ""]];
  const add = (text: string) => {
    (parts.at(-1) as [string | null, string])[1] += text;
  };
  // Past the last `>` nothing closes: searching there for each `<` would take for ever.
  const end = payload.lastIndexOf(">") + 1;
  let from = 0;
  for (const tag of payload.slice(0, end).matchAll(/<([^>]*)>/g)) {
    add(payload.slice(from, tag.index));
    from = tag.index + tag[0].length;
    const voice = /^v(?:\.[^ \t]*)?(?:[ \t](.*))?$/s.exec(tag[1] as string);
    if (voice && tag[1] !== "v") parts.push([speakerName(decodeEntities(voice[1] ?? "")), ""]);
    else if (tag[1] === "/v") parts.push([null, ""]);
  }
  add(payload.slice(from));
  return parts
    .map(([voice, words]): [string | null, string] => [voice, decodeEntities(words)])
    .filter(([, w]) => w.trim());
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

const decodeEntities = (text: string) =>
  text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos|nbsp));/gi, (all, hex, decimal, name) => {
    if (name) return ENTITIES[name] ?? all;
    const code = hex ? Number.parseInt(hex, 16) : Number(decimal);
    return code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : all;
  });

/** `Alexandre Martin: words`, but not `https://...` nor `10:30`. */
function speakerPrefix(text: string): { speaker: string; words: string } | null {
  const at = text.indexOf(":");
  if (at < 0 || /^(\/\/|\d)/.test(text.slice(at + 1, at + 3))) return null;
  const name = trimOf(text.slice(0, at).trim(), "*");
  const speaker = looksLikeName(name) ? speakerName(name) : null;
  if (!speaker) return null;
  const words = text.slice(at + 1).replace(/^\*+/, "");
  return { speaker, words: words.trim() };
}

// ---- plain text, Markdown and Word ----

const bareTime = (text: string) => seconds(trimOf(text.trim(), "[]()"));

/** `Alexandre Martin   0:03` or `[Alexandre Martin] 14:02:11`: who speaks from here on. */
function header(line: string): { speaker: string; time: number } | null {
  const parts = /^(.*\S)\s+(\S+)$/s.exec(line);
  const time = parts && bareTime(parts[2] as string);
  const name = trimOf(parts?.[1] ?? "", "[]").trim();
  const speaker = time != null && looksLikeName(name) ? speakerName(name) : null;
  return speaker && time != null ? { speaker, time } : null;
}

/** `[00:01:02] words`, `(1:02) words` or `00:01:02 words`. */
function leadingTime(line: string): { time: number | null; rest: string } {
  const parts = /^(?:\[([^\]]*)\]|\(([^)]*)\)|(\S+)(?=\s))\s*[-|]*\s*(.*)$/s.exec(line);
  const time = parts && seconds(parts[1] ?? parts[2] ?? parts[3] ?? "");
  return time == null ? { time: null, rest: line } : { time, rest: parts?.[4] ?? "" };
}

/** Without list, quote and heading marks; `**Alexandre:**` and `**Alexandre**:` become `Alexandre:`. */
const withoutMarkdown = (line: string) =>
  line
    .replace(/^(?:[-*+>]\s+)+/, "")
    .replace(/^#+\s*/, "")
    .replace(":**", "**:")
    .replace("**", "")
    .replace("**", "");

function readText(lines: readonly string[], markdown: boolean, out: Lines): void {
  let speaker: string | null = null;
  let time: number | null = null;
  const say = (at: number | null, who: string | null, words: string) => {
    out.add(at ?? time, who, words);
    time = null;
  };
  for (const raw of lines) {
    const line = markdown ? withoutMarkdown(raw.trim()).trim() : raw.trim();
    if (!line || (markdown && /^(```.*|---|\*\*\*)$/.test(line))) continue;
    const head = header(line);
    const alone = bareTime(line);
    if (head) ({ speaker, time } = head);
    else if (alone !== null) time = alone;
    else if (/^\[.*\]$/.test(line) && looksLikeName(line.slice(1, -1))) speaker = speakerName(line.slice(1, -1));
    else {
      const { time: at, rest } = leadingTime(line);
      const named = speakerPrefix(rest);
      if (named) speaker = null;
      say(at, named?.speaker ?? speaker, named?.words ?? rest);
    }
  }
}

// ---- Word ----

/** The body of a Word document, a line for each paragraph. */
function wordText(bytes: Buffer): string {
  const xml = zipEntry(bytes, "word/document.xml", MAX_TEXT_BYTES * 4).toString("utf8");
  const parts: string[] = [];
  let size = 0;
  const add = (text: string) => {
    parts.push(text);
    size += Buffer.byteLength(text);
    if (size > MAX_TEXT_BYTES) throw tooLarge(MAX_TEXT_BYTES, "tooLargeUnpacked");
  };
  let from = 0;
  let inText = false;
  for (const tag of xml.slice(0, xml.lastIndexOf(">") + 1).matchAll(/<(\/?)([^\s/>]*)[^>]*?(\/?)>/g)) {
    if (inText) add(decodeEntities(xml.slice(from, tag.index)));
    from = tag.index + tag[0].length;
    const [, closing, name, empty] = tag;
    if (name === "w:t") inText = !closing && !empty;
    else if (name === "w:tab" && !closing) add(" ");
    else if ((name === "w:br" || name === "w:cr") && !closing) add("\n");
    else if (name === "w:p" && (closing || empty)) add("\n");
  }
  return parts.join("");
}

/** One file of a zip archive, unpacked to at most `limit` bytes. */
function zipEntry(zip: Buffer, wanted: string, limit: number): Buffer {
  try {
    const end = zip.lastIndexOf("PK\x05\x06");
    let at = zip.readUInt32LE(end + 16);
    for (let left = zip.readUInt16LE(end + 10); left > 0; left--) {
      if (zip.toString("latin1", at, at + 4) !== "PK\x01\x02") break;
      const nameEnd = at + 46 + zip.readUInt16LE(at + 28);
      if (zip.toString("utf8", at + 46, nameEnd) !== wanted) {
        at = nameEnd + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
        continue;
      }
      const [encrypted, method] = [zip.readUInt16LE(at + 8) & 1, zip.readUInt16LE(at + 10)];
      const local = zip.readUInt32LE(at + 42);
      if (encrypted || (method !== 0 && method !== 8) || zip.toString("latin1", local, local + 4) !== "PK\x03\x04")
        break;
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const data = zip.subarray(start, start + zip.readUInt32LE(at + 20));
      return method === 0 ? data : inflateRawSync(data, { maxOutputLength: limit });
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE") throw tooLarge(MAX_TEXT_BYTES);
    // Any other: cut short or damaged.
  }
  throw refused("notWord", "this is not a readable Word document");
}
