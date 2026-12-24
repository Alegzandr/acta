/**
 * The recovery key (ADR 0018, amendment 2026-12-15): 256 random bits shown
 * once as 24 words and never stored. The words hold 310 bits: the key, then
 * the first 54 bits of a hash of it, so a word typed wrong is caught at once.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { WORD_COUNT, wordIndex, words } from "./words.ts";

export const RECOVERY_WORDS = 24;
const KEY = 32;
const CHECK = 7;
/** The key, the checksum on 56 bits and one byte of room. */
const BYTES = 1 + KEY + CHECK;

/** 54 bits: the last two of the seven bytes are zero. */
function checksum(key: Buffer): Buffer {
  const check = createHash("sha256").update("acta vault recovery v1").update(key).digest().subarray(0, CHECK);
  check[CHECK - 1] = (check[CHECK - 1] as number) & 0xfc;
  return check;
}

/** Divides a big-endian number in place and returns the remainder. */
function divide(number: Buffer, by: number): number {
  let rest = 0;
  for (let i = 0; i < number.length; i++) {
    const value = rest * 256 + (number[i] as number);
    number[i] = Math.floor(value / by);
    rest = value % by;
  }
  return rest;
}

/** `number * by + add` in place, and what does not fit. */
function multiply(number: Buffer, by: number, add: number): number {
  let carry = add;
  for (let i = number.length - 1; i >= 0; i--) {
    const value = (number[i] as number) * by + carry;
    number[i] = value % 256;
    carry = Math.floor(value / 256);
  }
  return carry;
}

export const generateRecoveryKey = () => randomBytes(KEY);

/** In reading order. */
export function recoveryWords(key: Buffer): string[] {
  const number = Buffer.concat([Buffer.alloc(1), key, checksum(key)]);
  divide(number, 4);
  const found = Array.from({ length: RECOVERY_WORDS }, () => words()[divide(number, WORD_COUNT)] as string);
  return found.reverse();
}

/** What the age wrap takes as its passphrase. */
export const recoveryPassphrase = (key: Buffer) => Buffer.from(recoveryWords(key).join(" "));

/** The text of "Save as file". */
export const recoveryFile = (key: Buffer, heading: string, date: string) =>
  Buffer.from(
    `${heading}\n${date}\n\n${recoveryWords(key)
      .map((word, i) => `${i + 1}. ${word}\n`)
      .join("")}`,
  );

/** The words of the `N. word` lines of a saved file, by their number; null when it has none. */
function numberedWords(text: string): string[] | null {
  const placed: (string | undefined)[] = [];
  for (const line of text.split("\n")) {
    const m = /^\s*(\d{1,9})\s*\.\s*(\S+)\s*$/.exec(line);
    if (m?.[1] && m[2] && Number(m[1]) > 0) placed[Number(m[1]) - 1] = m[2].toLowerCase();
    if (placed.length > 1000) return [];
  }
  return placed.length === 0 ? null : placed.slice(0, RECOVERY_WORDS).filter((word) => word !== undefined);
}

const typedWords = (text: string) =>
  numberedWords(text) ??
  text
    .toLowerCase()
    .split(/[\s,]+/)
    .filter(Boolean);

function decode(list: string[]): Buffer | null {
  if (list.length !== RECOVERY_WORDS) return null;
  const number = Buffer.alloc(BYTES);
  for (const word of list) {
    const digit = wordIndex(word);
    if (digit === undefined || multiply(number, WORD_COUNT, digit) !== 0) return null;
  }
  if (multiply(number, 4, 0) !== 0 || number[0] !== 0) return null;
  const read = Buffer.from(number.subarray(1, 1 + KEY));
  const fits = timingSafeEqual(checksum(read), number.subarray(1 + KEY));
  number.fill(0);
  if (fits) return read;
  read.fill(0);
  return null;
}

/** The key these words spell, typed, pasted, or as a saved file writes them. */
export const readRecoveryKey = (text: string): Buffer | null => decode(typedWords(text));

export type RecoveryInput =
  | { state: "typing"; count: number }
  | { state: "unknown_word"; word: string }
  | { state: "invalid" }
  | { state: "valid" };

/** What the field says while it is typed. The word being typed is not called unknown yet. */
export function checkRecoveryInput(text: string): RecoveryInput {
  const list = typedWords(text);
  const unfinished = numberedWords(text) === null && /[^\s,]$/.test(text) && list.length < RECOVERY_WORDS;
  const finished = unfinished ? list.slice(0, -1) : list;
  const unknown = finished.find((word) => wordIndex(word) === undefined);
  if (unknown !== undefined) return { state: "unknown_word", word: unknown };
  if (list.length < RECOVERY_WORDS) return { state: "typing", count: list.length };
  const key = decode(list);
  key?.fill(0);
  return { state: key ? "valid" : "invalid" };
}

/** The 24 words of a saved file, or null when it is not one. */
export function wordsOfFile(text: string): string | null {
  const list = numberedWords(text);
  return list?.length === RECOVERY_WORDS ? list.join(" ") : null;
}
