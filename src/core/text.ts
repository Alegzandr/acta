/** Words in normal form, for the search and for the checker of memories. */

/** Lower case, accents off, curly apostrophes straight. */
export function fold(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'");
}

const SUFFIXES = "ations ation tions tion ements ement ments ment ings ing ees ee ers er ez ed es s x".split(" ");

/**
 * A light suffix strip for English and French, on a folded word: "configure",
 * "configured", "configuration" and "configurée" meet. A word with a digit
 * stays whole, and so do short ones in "-er", which are English nouns.
 */
export function stem(word: string): string {
  const n = [...word].length;
  if (n < 4 || /\d/.test(word)) return word;
  let s = word;
  for (const suffix of SUFFIXES) {
    if (!s.endsWith(suffix) || n - suffix.length < 3) continue;
    if (suffix === "s" && /[sui]s$/.test(s)) continue;
    if ((suffix === "er" || suffix === "ers") && n - suffix.length < 4) continue;
    s = s.slice(0, -suffix.length);
    break;
  }
  return s.endsWith("e") && [...s].length > 3 ? s.slice(0, -1) : s;
}
