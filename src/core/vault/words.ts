/** EFF's long word list: 7,776 words of 12.9 bits (CC BY 3.0 US, notice in scripts/licenses). */
import text from "./eff_large_wordlist.txt?raw";

let list: string[] | undefined;
let index: Map<string, number> | undefined;

export const WORD_COUNT = 7776;

/** Split when first asked for: most sessions never do. */
export function words(): string[] {
  list ??= text.trimEnd().split(/\r?\n/);
  return list;
}

export function wordIndex(word: string): number | undefined {
  index ??= new Map(words().map((w, i) => [w, i]));
  return index.get(word);
}
