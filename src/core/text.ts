/** Comparing words: one folding for people, search and the memory checks. */

/** Lower case, accents removed, compatibility forms (a ligature, a full-width letter) unified. */
const plain = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

/** The same, with curly apostrophes made straight. */
export const fold = (text: string) => plain(text).replace(/[\u2018\u2019]/g, "'");

/** Some editors on Windows mark a file's start; `JSON.parse` refuses it. */
export const withoutBom = (text: string) => text.replace(/^\ufeff/, "");

export const collapse = (text: string) => text.trim().split(/\s+/).join(" ");

/**
 * Without the characters of `ends` at both ends. `/x+$/` starts again at every
 * run of `x`, which takes minutes on a long text made for it.
 */
export function trimOf(text: string, ends: string): string {
  let from = 0;
  let to = text.length;
  while (from < to && ends.includes(text[from] as string)) from++;
  while (to > from && ends.includes(text[to - 1] as string)) to--;
  return text.slice(from, to);
}

/** In characters, not UTF-16 units. */
export const length = (text: string) => [...text].length;

/** What makes two names the same person. Never shown. */
export const personKey = (name: string) => collapse(plain(name));

const SUFFIXES = [
  ...["ations", "ation", "tions", "tion", "ements", "ement", "ments", "ment", "ings", "ing"],
  ...["ees", "ee", "ers", "er", "ez", "ed", "es", "s", "x"],
];

/**
 * A light suffix strip for English and French (ADR 0015, 3): plurals, verb
 * endings, then a final `e`, so that `configure`, `configured`,
 * `configuration` and `configurée` meet. Takes a folded word; one with a
 * digit stays whole.
 */
export function stem(word: string): string {
  const n = length(word);
  if (n < 4 || /[0-9]/.test(word)) return word;
  const suffix = SUFFIXES.find((s) => {
    if (!word.endsWith(s) || n - s.length < 3) return false;
    if (s === "s") return !/(ss|us|is)$/.test(word);
    // Short `-er` words are English nouns: user, order.
    return !((s === "er" || s === "ers") && n - s.length < 4);
  });
  const stripped = suffix ? word.slice(0, -suffix.length) : word;
  return stripped.endsWith("e") && length(stripped) > 3 ? stripped.slice(0, -1) : stripped;
}
