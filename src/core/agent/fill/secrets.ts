/**
 * Lines of a file that look like secrets (ADR 0020, 2). Reported by number
 * only, never with the value. It errs towards flagging: the user says when a
 * line is not one.
 */
import { linesOf } from "../render.ts";

/** Tokens whose shape alone names what they are. */
const TOKEN = /^(ghp_|gho_|ghs_|github_pat_|glpat-|sk-|xoxb-|xoxp-|AKIA).{12}/;
const NAMES = /password|passwd|pwd|token|secret|api_key|apikey|access_key/gi;
/** After such a name: its end, a closing quote, then `= x`, or `: x` when it looks like a value and not a sentence. */
const ASSIGNED = /[a-z0-9_-]*["'`]*\s*(?:=(?!=)[ "'`]*[^\s"'`,;]|:[ "'`]*(?=[^\s"'`,;]{8})[^\s"'`,;\d]*\d)/iy;
const URL_WITH_PASSWORD = /:\/\/[^\s/?#"'`<>:]*:[^\s/?#"'`<>]+@/;

/** The numbers, from 1, of the lines that look like secrets. */
export const suspiciousLines = (text: string): number[] =>
  linesOf(text).flatMap((line, i) => (looksSecret(line) ? [i + 1] : []));

function looksSecret(line: string): boolean {
  if (/-----begin/i.test(line) && /private key/i.test(line)) return true;
  for (const { 0: name, index } of line.matchAll(NAMES)) {
    ASSIGNED.lastIndex = index + name.length;
    if (ASSIGNED.test(line)) return true;
  }
  if (URL_WITH_PASSWORD.test(line)) return true;
  const words = line.match(/[A-Za-z0-9+/=_-]+/g) ?? [];
  return words.some((word) => TOKEN.test(word)) || (/key/i.test(line) && words.some(isRandom));
}

/** A long run of letters and digits with little repetition. */
function isRandom(word: string): boolean {
  if (word.length < 20 || !/\d/.test(word) || !/[a-z]/i.test(word)) return false;
  // A path or a slug in lower case is words, not a key.
  if (/[/_-]/.test(word) && !/[A-Z]/.test(word)) return false;
  const counts = new Map<string, number>();
  for (const c of word) counts.set(c, (counts.get(c) ?? 0) + 1);
  const entropy = [...counts.values()].reduce((sum, n) => sum - (n / word.length) * Math.log2(n / word.length), 0);
  return entropy >= 3;
}
