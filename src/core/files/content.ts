/**
 * What the file viewer shows (docs/design/components-repo.md 5.R.4). A text is
 * never read whole: its lines are counted in the background, and the page asks
 * for those it draws. Nothing stays open between two reads.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { invalid } from "../error.ts";
import { type Found, findIn } from "./find.ts";
import { type ImageHeader, imageHeader } from "./image.ts";
import { diskError, isProgram, resolveInside } from "./tree.ts";

/** What tells a text from anything else (ADR 0012). */
const HEAD_BYTES = 8 * 1024;
/** A photo's size may stand after its thumbnail. */
const IMAGE_HEAD_BYTES = 1024 * 1024;
const TEXT_MAX = 2 * 1024 ** 3;
export const IMAGE_MAX = 50 * 1024 * 1024;
/** Decoded, 512 MB. */
const PIXELS_MAX = 128 * 1024 * 1024;
const SIDE_MAX = 32_767;
const CHUNK = 4 * 1024 * 1024;
/** A line is cut for display past this many characters. */
export const LINE_CUT = 10_000;
const CUT_BYTES = LINE_CUT * 4;
/** One line start is kept in this many, and that of each line after a long one. */
const MARK_EVERY = 256;
/** Bytes compared at both ends, to tell a file that grew from one that was edited. */
const EDGE = 4096;
/** Lines the page may ask for at once. */
export const LINES_MAX = 1_000;

export type FileView = {
  size: number;
  /** Opening it in another app would run it. */
  program: boolean;
} & (
  | {
      kind: "text";
      /** Another one: the lines read before are no longer these. */
      generation: number;
      /** Lines known so far. */
      lines: number;
      /** Columns of the longest one, a tab counting four. */
      widest: number;
      done: boolean;
    }
  /** `stamp` changes with the file. */
  | ({ kind: "image"; stamp: string } & ImageHeader)
  | { kind: "binary" | "not_utf8" | "too_large" | "not_a_file" }
);

/** A place in a text, both from 0. */
export interface Place {
  line: number;
  column: number;
}

export interface Line {
  text: string;
  cut?: true;
}

export type Reader = Pick<fs.FileHandle, "read">;

async function readAt(file: Reader, from: number, length: number): Promise<Buffer> {
  // Memory of its own: a small buffer of the shared pool would take all of it along to the page.
  const buffer = Buffer.alloc(Math.max(0, length));
  let filled = 0;
  while (filled < buffer.length) {
    const { bytesRead } = await file.read(buffer, filled, buffer.length - filled, from + filled);
    if (bytesRead === 0) break;
    filled += bytesRead;
  }
  return buffer.subarray(0, filled);
}

async function withFile<T>(file: string, action: (handle: fs.FileHandle) => Promise<T>): Promise<T> {
  const handle = await fs.open(file, "r");
  try {
    return await action(handle);
  } finally {
    await handle.close();
  }
}

const BOM = Buffer.from("\ufeff");
const hasBom = (head: Buffer) => head.subarray(0, 3).equals(BOM);

/** `cut`: a character may be cut at the end. */
export function isUtf8(bytes: Buffer, cut: boolean): boolean {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: cut });
    return true;
  } catch {
    return false;
  }
}

// ---- lines ----

/** Where the lines of a text start, as far as it was read. */
export class LineIndex {
  size: number;
  readonly #first: number;
  /** The kept starts, in order: line number and offset. */
  readonly #marks: { line: number; at: number }[] = [];
  #sinceMark = 0;
  #starts = 0;
  #lastStart = 0;
  /** Tabs in the line that is not ended. */
  #tabs = 0;
  #widest = 0;
  scanned: number;
  done = false;
  #head = Buffer.alloc(0);
  #tail = Buffer.alloc(0);

  constructor(size: number, bom = false) {
    this.#first = bom ? BOM.length : 0;
    this.size = size;
    this.scanned = this.#first;
    this.#startLine(this.#first, true);
    if (size <= this.#first) this.finish();
  }

  #startLine(at: number, mark: boolean): void {
    if (mark || this.#sinceMark === MARK_EVERY) {
      this.#marks.push({ line: this.#starts, at });
      this.#sinceMark = 0;
    }
    this.#sinceMark++;
    this.#starts++;
    this.#lastStart = at;
  }

  /** The bytes that follow those already seen. */
  feed(chunk: Buffer): void {
    let tab = chunk.indexOf(9);
    const countTabs = (end: number) => {
      for (; tab !== -1 && tab < end; tab = chunk.indexOf(9, tab + 1)) this.#tabs++;
    };
    for (let at = chunk.indexOf(10); at !== -1; at = chunk.indexOf(10, at + 1)) {
      countTabs(at);
      const length = this.scanned + at - this.#lastStart;
      this.#widest = Math.max(this.#widest, length + this.#tabs * 3);
      this.#tabs = 0;
      this.#startLine(this.scanned + at + 1, length > CUT_BYTES);
    }
    countTabs(chunk.length);
    if (this.#head.length < EDGE) {
      this.#head = Buffer.concat([this.#head, chunk.subarray(0, EDGE - this.#head.length)]);
    }
    this.#tail = Buffer.concat([this.#tail, chunk.subarray(-EDGE)]).subarray(-EDGE);
    this.scanned += chunk.length;
    if (this.scanned >= this.size) this.finish();
  }

  /** The end was reached, or the file became shorter meanwhile. */
  finish(): void {
    this.done = true;
    this.size = this.scanned;
    this.#widest = Math.max(this.#widest, this.size - this.#lastStart + this.#tabs * 3);
  }

  /** More was added at the end. */
  grow(size: number): void {
    this.size = size;
    this.done = false;
  }

  /** Whether the file still holds the bytes seen at both ends: then it grew, and was not edited. */
  async stillStarts(file: Reader): Promise<boolean> {
    const head = await readAt(file, this.#first, this.#head.length);
    const tail = await readAt(file, this.scanned - this.#tail.length, this.#tail.length);
    return head.equals(this.#head) && tail.equals(this.#tail);
  }

  /** Lines whose end is known. A final line break ends the last line and starts none. */
  get lines(): number {
    return this.done && this.#lastStart < this.size ? this.#starts : this.#starts - 1;
  }

  get widest(): number {
    return this.#widest;
  }

  /** The index of the last mark at or before a line. */
  #markBefore(line: number): number {
    let low = 0;
    let high = this.#marks.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if ((this.#marks[middle]?.line ?? 0) <= line) low = middle;
      else high = middle - 1;
    }
    return low;
  }

  /** Where the text starts, after its byte order mark. */
  get first(): number {
    return this.#first;
  }

  /** Where a line starts; the end of the text past the last one. */
  async startOf(file: Reader, line: number): Promise<number> {
    if (line >= this.lines) return this.size;
    let { line: now, at } = this.#marks[this.#markBefore(line)] ?? { line: 0, at: this.#first };
    while (now < line) {
      const chunk = await readAt(file, at, Math.min(CHUNK, this.size - at));
      if (chunk.length === 0) return this.size;
      let end = -1;
      while (now < line) {
        const next = chunk.indexOf(10, end + 1);
        if (next === -1) break;
        end = next;
        now++;
      }
      at += now === line ? end + 1 : chunk.length;
    }
    return at;
  }

  async read(file: Reader, from: number, count: number): Promise<Line[]> {
    const end = Math.min(from + count, this.lines);
    const limit = this.size;
    if (from >= end) return [];
    let mark = this.#markBefore(from);
    let { line, at } = this.#marks[mark] ?? { line: 0, at: this.#first };
    const lines: Line[] = [];
    /** What is kept of the line being read. */
    let kept: Buffer[] = [];
    let length = 0;
    const endLine = () => {
      if (line >= from) lines.push(toLine(Buffer.concat(kept), length > CUT_BYTES));
      kept = [];
      length = 0;
      line++;
    };
    while (line < end) {
      const chunk = await readAt(file, at, Math.min(64 * 1024, limit - at));
      if (chunk.length === 0) {
        endLine();
        break;
      }
      let start = 0;
      while (line < end && start < chunk.length) {
        const newline = chunk.indexOf(10, start);
        const part = chunk.subarray(start, newline === -1 ? undefined : newline);
        if (length < CUT_BYTES) kept.push(part.subarray(0, CUT_BYTES - length));
        length += part.length;
        if (newline === -1) break;
        endLine();
        start = newline + 1;
      }
      at += chunk.length;
      if (length <= CUT_BYTES || line >= end) continue;
      // What is drawn of a long line is read: the next one starts at a mark.
      while ((this.#marks[mark]?.line ?? Number.POSITIVE_INFINITY) <= line) mark++;
      const next = this.#marks[mark];
      if (next?.line === line + 1) at = next.at;
      else if (line + 1 < end) continue;
      endLine();
    }
    return lines;
  }
}

function toLine(bytes: Buffer, over: boolean): Line {
  const text = bytes.toString("utf8").replace(/\r$/, "");
  if (text.length <= LINE_CUT) return over ? { text, cut: true } : { text };
  // Not in the middle of a character.
  const cut = /[\ud800-\udbff]/.test(text[LINE_CUT - 1] ?? "") ? LINE_CUT - 1 : LINE_CUT;
  return { text: text.slice(0, cut), cut: true };
}

// ---- the texts being read ----

interface Doc {
  file: string;
  /** The same file, at the same state. */
  identity: string;
  stamp: string;
  generation: number;
  index: LineIndex;
  /** No longer wanted: the reading stops. */
  dropped: boolean;
  /** What stopped the background reading: thrown by the next look. */
  failed?: unknown;
}

const DOCS_KEPT = 4;
const docs = new Map<string, Doc>();
let generations = 0;

type Stat = Awaited<ReturnType<typeof fs.stat>>;
const identityOf = (stat: Stat) => `${stat.dev}:${stat.ino}`;
const stampOf = (stat: Stat) => `${stat.size}:${stat.mtimeMs}`;

async function readOn(doc: Doc, chunks = Number.POSITIVE_INFINITY): Promise<void> {
  const { index } = doc;
  await withFile(doc.file, async (handle) => {
    for (let n = 0; n < chunks && !index.done && !doc.dropped; n++) {
      const chunk = await readAt(handle, index.scanned, Math.min(CHUNK, index.size - index.scanned));
      if (chunk.length === 0) index.finish();
      else index.feed(chunk);
    }
  });
}

/** The first screen is read before this answers, the rest after. */
async function start(doc: Doc): Promise<Doc> {
  const failed = (error: unknown) => {
    doc.failed = error;
  };
  await readOn(doc, 1).catch(failed);
  if (!doc.failed) readOn(doc).catch(failed);
  return doc;
}

async function docOf(file: string, stat: Stat, bom: boolean): Promise<Doc> {
  const known = docs.get(file);
  const identity = identityOf(stat);
  const stamp = stampOf(stat);
  if (known?.failed) docs.delete(file);
  else if (known && known.stamp === stamp && known.identity === identity) return keep(known);
  else if (known?.index.done && known.identity === identity && Number(stat.size) > known.index.size) {
    if (await withFile(file, (handle) => known.index.stillStarts(handle))) {
      known.stamp = stamp;
      known.index.grow(Number(stat.size));
      return start(keep(known));
    }
  }
  const index = new LineIndex(Number(stat.size), bom);
  const doc = { file, identity, stamp, index, generation: ++generations, dropped: false };
  return start(keep(doc));
}

/** The latest looked at stay, the oldest goes. */
function keep(doc: Doc): Doc {
  const other = docs.get(doc.file);
  if (other && other !== doc) other.dropped = true;
  docs.delete(doc.file);
  docs.set(doc.file, doc);
  for (const [file, oldest] of docs) {
    if (docs.size <= DOCS_KEPT) break;
    oldest.dropped = true;
    docs.delete(file);
  }
  return doc;
}

/** One look at a file at a time: two would both add what is new to its index. */
const looks = new Map<string, Promise<unknown>>();

async function inTurn<T>(file: string, look: () => Promise<T>): Promise<T> {
  const turn = (looks.get(file) ?? Promise.resolve()).then(look, look);
  looks.set(file, turn);
  try {
    return await turn;
  } finally {
    if (looks.get(file) === turn) looks.delete(file);
  }
}

/** Asked again from time to time: what did not change costs one `stat`. */
export async function viewFile(folder: string, rel: string): Promise<FileView> {
  try {
    const file = await resolveInside(folder, rel);
    return await inTurn(file, () => look(file));
  } catch (error) {
    throw diskError(error);
  }
}

async function look(file: string): Promise<FileView> {
  const stat = await fs.stat(file);
  const size = stat.size;
  // A folder, a pipe or a device is never opened.
  if (!stat.isFile()) return { kind: "not_a_file", size: 0, program: true };
  const program = await isProgram(file);
  const known = docs.get(file);
  const same = known && known.stamp === stampOf(stat) && known.identity === identityOf(stat);
  if (!same) {
    const head = await withFile(file, (handle) => readAt(handle, 0, HEAD_BYTES));
    const image = await imageOf(file, head);
    if (image) {
      if (size > IMAGE_MAX || !drawable(image)) return { kind: "too_large", size, program };
      return { kind: "image", size, program, stamp: stampOf(stat), ...image };
    }
    if (head.includes(0)) return { kind: "binary", size, program };
    if (!isUtf8(head, size > head.length)) return { kind: "not_utf8", size, program };
    if (size > TEXT_MAX) return { kind: "too_large", size, program };
    await docOf(file, stat, hasBom(head));
  }
  const doc = same ? keep(known) : docs.get(file);
  if (!doc) throw invalid("the file changed while it was read");
  if (doc.failed) {
    docs.delete(file);
    throw doc.failed;
  }
  const { lines, widest, done } = doc.index;
  return { kind: "text", size, program, generation: doc.generation, lines, widest, done };
}

/** Not so large that decoding it would fill the memory. */
export const drawable = ({ width, height }: Pick<ImageHeader, "width" | "height">) =>
  Math.max(width, height) <= SIDE_MAX && width * height <= PIXELS_MAX;

async function imageOf(file: string, head: Buffer): Promise<ImageHeader | null> {
  const found = imageHeader(head);
  if (found !== "more") return found;
  const more = imageHeader(await withFile(file, (handle) => readAt(handle, 0, IMAGE_HEAD_BYTES)));
  return more === "more" ? null : more;
}

/** Lines of a text that `viewFile` answered for. Fewer when they are not known, or no longer the same text. */
export async function readLines(folder: string, rel: string, generation: number, from: number, count: number) {
  if (![generation, from, count].every((n) => Number.isSafeInteger(n) && n >= 0)) throw invalid("not a line number");
  try {
    const file = await resolveInside(folder, rel);
    const doc = docs.get(file);
    if (doc?.generation !== generation) return [];
    return await withFile(file, (handle) => doc.index.read(handle, from, Math.min(count, LINES_MAX)));
  } catch (error) {
    throw diskError(error);
  }
}

/** The search under way in each viewer of a file: another one takes its place. */
const finds = new Map<string, AbortController>();

/** Null when it is no longer the same text, or another search took its place. */
export async function findText(
  folder: string,
  rel: string,
  generation: number,
  { query, viewer }: { query: string; viewer: string },
): Promise<Found | null> {
  if (typeof query !== "string" || query.length > LINE_CUT) throw invalid("not a text to find");
  // Before anything is waited for: the last one asked is the one that goes on.
  const place = `${viewer}\0${folder}\0${rel}`;
  finds.get(place)?.abort();
  const search = new AbortController();
  finds.set(place, search);
  try {
    const file = await resolveInside(folder, rel);
    const doc = docs.get(file);
    if (doc?.generation !== generation) return null;
    const { first: from, size: to } = doc.index;
    const cut = { characters: LINE_CUT, bytes: CUT_BYTES };
    return await withFile(file, (handle) => findIn(handle, { query, from, to, cut, signal: search.signal }));
  } catch (error) {
    if (search.signal.aborted) return null;
    throw diskError(error);
  } finally {
    if (finds.get(place) === search) finds.delete(place);
  }
}

export type Span = { text: string } | { problem: "too_large" | "changed" };
/** The text between two places. `changed`: they are places in another text than the file holds now. */
export async function readSpan(
  folder: string,
  rel: string,
  generation: number,
  { from, to, max }: { from: Place; to: Place; max: number },
): Promise<Span> {
  if (![from.line, from.column, to.line, to.column, max].every((n) => Number.isSafeInteger(n) && n >= 0)) {
    throw invalid("not a place in a text");
  }
  try {
    const file = await resolveInside(folder, rel);
    const doc = docs.get(file);
    if (doc?.generation !== generation) return { problem: "changed" };
    const { index } = doc;
    return await withFile(file, async (handle) => {
      const start = await index.startOf(handle, from.line);
      const last = await index.startOf(handle, to.line);
      if (last - start > max) return { problem: "too_large" };
      const lines = (await readAt(handle, start, last - start)).toString("utf8").replaceAll("\r\n", "\n");
      const end = (await index.read(handle, to.line, 1))[0]?.text.slice(0, to.column) ?? "";
      return { text: (lines + end).slice(from.column) };
    });
  } catch (error) {
    throw diskError(error);
  }
}

/** The whole text, without its byte order mark. Null past `max` bytes. */
export async function readText(folder: string, rel: string, max: number): Promise<string | null> {
  const bytes = await readBytes(folder, rel, max);
  return bytes?.toString("utf8").replace(/^\ufeff/, "") ?? null;
}

/** The whole file. Null past `max` bytes. */
export async function readBytes(folder: string, rel: string, max: number): Promise<Buffer | null> {
  try {
    const file = await resolveInside(folder, rel);
    if (!(await fs.stat(file)).isFile()) throw invalid("not a file");
    const bytes = await withFile(file, (handle) => readWhole(handle, max));
    return bytes;
  } catch (error) {
    throw diskError(error);
  }
}

async function readWhole(handle: fs.FileHandle, max: number): Promise<Buffer | null> {
  const { size } = await handle.stat();
  return size > max ? null : readAt(handle, 0, size);
}

/** Its first bytes when it is a text, else null. */
export async function readStart(
  folder: string,
  rel: string,
  max: number,
): Promise<{ text: string; cut: boolean } | null> {
  const file = await resolveInside(folder, rel);
  const stat = await fs.stat(file);
  if (!stat.isFile()) return null;
  const head = await withFile(file, (handle) => readAt(handle, 0, Math.min(max, stat.size)));
  const cut = stat.size > head.length;
  const sample = head.subarray(0, HEAD_BYTES);
  if (sample.includes(0) || !isUtf8(sample, head.length > sample.length || cut)) return null;
  return { text: head.toString("utf8"), cut };
}

export const nameOf = (rel: string) => path.posix.basename(rel);
