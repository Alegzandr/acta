/** The password generator's options, kept in the preferences, and what they are worth. */
export const CHAR_SETS = {
  upper: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  lower: "abcdefghijklmnopqrstuvwxyz",
  digits: "0123456789",
  symbols: "!#$%&()*+,-./:;<=>?@[]^_{|}~",
} as const;
export type CharSet = keyof typeof CHAR_SETS;

export const SEPARATORS = { hyphen: "-", dot: ".", space: " " } as const;

export const LENGTH = { min: 8, max: 128, start: 24 } as const;
export const WORDS = { min: 3, max: 12, start: 6 } as const;
const WORD_COUNT = 7776;

export type GeneratorOptions =
  | { mode: "chars"; length: number; sets: Record<CharSet, boolean> }
  | { mode: "words"; words: number; separator: keyof typeof SEPARATORS };

export const DEFAULT_GENERATOR: GeneratorOptions = {
  mode: "chars",
  length: LENGTH.start,
  sets: { upper: true, lower: true, digits: true, symbols: true },
};

export const chosenSets = (sets: Record<CharSet, boolean>) =>
  (Object.keys(CHAR_SETS) as CharSet[]).filter((name) => sets[name]);

const between = (value: unknown, { min, max, start }: { min: number; max: number; start: number }) =>
  Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value as number))) : start;

/** Whatever it is given, options that make a password: also how the preferences read them. */
export function clampGenerator(value: unknown): GeneratorOptions {
  const v = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  if (v.mode === "words") {
    const separator = Object.hasOwn(SEPARATORS, String(v.separator)) ? v.separator : "hyphen";
    return { mode: "words", words: between(v.words, WORDS), separator: separator as keyof typeof SEPARATORS };
  }
  if (v.mode !== "chars") return DEFAULT_GENERATOR;
  const given = (typeof v.sets === "object" && v.sets !== null ? v.sets : {}) as Record<string, unknown>;
  const sets = {
    upper: given.upper === true,
    lower: given.lower === true,
    digits: given.digits === true,
    symbols: given.symbols === true,
  };
  if (chosenSets(sets).length === 0) sets.lower = true;
  return { mode: "chars", length: between(v.length, LENGTH), sets };
}

export function generatorBits(options: GeneratorOptions): number {
  if (options.mode === "words") return options.words * Math.log2(WORD_COUNT);
  const pool = chosenSets(options.sets).reduce((sum, name) => sum + CHAR_SETS[name].length, 0);
  return options.length * Math.log2(pool);
}

export function generatorStrength(bits: number): "weak" | "fair" | "strong" {
  return bits < 60 ? "weak" : bits < 80 ? "fair" : "strong";
}
