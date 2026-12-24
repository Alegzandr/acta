/** Makes up passwords: characters from the chosen sets, or words of EFF's list. */
import { randomInt } from "node:crypto";
import { CHAR_SETS, chosenSets, clampGenerator, type GeneratorOptions, SEPARATORS } from "./generator-options.ts";
import { WORD_COUNT, words } from "./words.ts";

const pick = <T>(from: ArrayLike<T>): T => from[randomInt(from.length)] as T;

export function generatePassword(options: GeneratorOptions): string {
  const chosen = clampGenerator(options);
  if (chosen.mode === "words") {
    const picked = Array.from({ length: chosen.words }, () => words()[randomInt(WORD_COUNT)]);
    return picked.join(SEPARATORS[chosen.separator]);
  }
  const sets = chosenSets(chosen.sets).map((name) => CHAR_SETS[name]);
  const pool = sets.join("");
  // Drawn again until every set is there: that keeps all the others equally likely.
  for (;;) {
    const text = Array.from({ length: chosen.length }, () => pick(pool)).join("");
    if (sets.every((set) => [...text].some((c) => set.includes(c)))) return text;
  }
}
