/** Finding a text in a file of any size: read once from its start, a few megabytes at a time. */
import type { FileHandle } from "node:fs/promises";

/** Matches told to the page; past them the text is not read on. */
export const FOUND_MAX = 10_000;
const CHUNK = 4 * 1024 * 1024;

export interface Found {
  /** Line and column of each match, both from 0, in reading order. */
  matches: [line: number, column: number][];
  /** There are more. */
  capped: boolean;
}

/** Any case, and one unit for one unit, so that a place in it is a place in the text. */
export function folded(text: string): string {
  const lower = text.toLowerCase();
  if (lower.length === text.length) return lower;
  return text.replace(/./gsu, (char) => (char.toLowerCase().length === char.length ? char.toLowerCase() : char));
}

/** Where `query` is in `text`, one after the other. */
export function placesOf(text: string, query: string): number[] {
  const places: number[] = [];
  const wanted = folded(query);
  if (!wanted) return places;
  const source = folded(text);
  for (let at = source.indexOf(wanted); at !== -1; at = source.indexOf(wanted, at + wanted.length)) places.push(at);
  return places;
}

interface Search {
  query: string;
  /** Where the text starts, after a byte order mark, and where it ends. */
  from: number;
  to: number;
  /** What is drawn of a line, in characters, and never more bytes than this. */
  cut: { characters: number; bytes: number };
  signal: AbortSignal;
}

/** Only in what is drawn: the end of a very long line is not. */
export async function findIn(file: Pick<FileHandle, "read">, { query, from, to, cut, signal }: Search): Promise<Found> {
  const found: Found = { matches: [], capped: false };
  const wanted = folded(query);
  if (!wanted) return found;
  let line = 0;
  /** The start of a line whose end was not read yet, and whether more of it is worth keeping. */
  let rest: Buffer = Buffer.alloc(0);
  const buffer = Buffer.alloc(Math.min(CHUNK, Math.max(1, to - from)));

  /** False once there are enough. */
  const look = (bytes: Buffer): boolean => {
    const text = bytes.toString("utf8");
    const source = folded(text);
    let start = 0;
    let end = text.indexOf("\n");
    for (let at = source.indexOf(wanted); at !== -1; at = source.indexOf(wanted, at + wanted.length)) {
      for (; end !== -1 && end < at; end = text.indexOf("\n", start)) {
        start = end + 1;
        line++;
      }
      if (at - start + wanted.length > cut.characters) continue;
      if (found.matches.length === FOUND_MAX) {
        found.capped = true;
        return false;
      }
      found.matches.push([line, at - start]);
    }
    for (; end !== -1; end = text.indexOf("\n", start)) {
      start = end + 1;
      line++;
    }
    return true;
  };

  for (let at = from; at < to; ) {
    signal.throwIfAborted();
    const { bytesRead } = await file.read(buffer, 0, Math.min(buffer.length, to - at), at);
    if (bytesRead === 0) break;
    at += bytesRead;
    const chunk = buffer.subarray(0, bytesRead);
    const last = chunk.lastIndexOf(10);
    if (last === -1) {
      if (rest.length < cut.bytes) rest = Buffer.concat([rest, chunk.subarray(0, cut.bytes - rest.length)]);
      continue;
    }
    // The first line break ends the line under way, of which only its start was kept.
    const first = chunk.indexOf(10);
    const long = rest.length >= cut.bytes;
    if (!look(Buffer.concat([rest, chunk.subarray(long ? first : 0, last + 1)]))) return found;
    rest = Buffer.from(chunk.subarray(last + 1));
  }
  look(rest);
  return found;
}
