/** How hard a typed password or passphrase is to guess: a hint, no rule beyond the length. */
export type Strength = "too_short" | "weak" | "fair" | "strong";

export const PASSPHRASE_MIN = 8;

const CLASSES: readonly [RegExp, number][] = [
  [/[a-z]/, 26],
  [/[A-Z]/, 26],
  [/[0-9]/, 10],
  [/[^a-zA-Z0-9]/, 33],
];

/**
 * The length, at most twice the number of distinct characters, times the bits
 * of the classes used. Four random words are strong, "Password1!" is fair,
 * "12345678" is weak.
 */
export function strength(text: string): Strength {
  const chars = [...text];
  if (chars.length < PASSPHRASE_MIN) return "too_short";
  const pool = CLASSES.reduce((sum, [used, size]) => sum + (used.test(text) ? size : 0), 0);
  const bits = Math.min(chars.length, 2 * new Set(chars).size) * Math.log2(pool);
  return bits < 45 ? "weak" : bits < 70 ? "fair" : "strong";
}
