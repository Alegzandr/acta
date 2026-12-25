/** How a text names a record of Acta: `T-12`, `R-1`, `T-3#2`. */

const NUMBER = String.raw`(?:TE|[TEQRKACFNPV])-[1-9]\d{0,14}(?:#\d{1,9})?`;
/** A slash between two of them parts them; any other is an address or a path. */
const BEFORE = String.raw`(?:(?<![\p{L}\p{N}_/.\-#@=?&])|(?<=(?<![\p{L}\p{N}_/.\-#@=?&])${NUMBER}/))`;
/** One, as the source of a pattern with the `u` flag. */
export const RECORD_NAME = String.raw`${BEFORE}${NUMBER}(?![\p{L}\p{N}_\-]|\.\d|/(?!${NUMBER}))`;

/** What stands between two of a list. */
export const LIST_AND = String.raw`\s{0,3}(?:,|&|\+|/|et|and)\s{0,3}`;
/** One or a list of them: what is said before it is said of them all. */
export const RECORD_NAMES = String.raw`${RECORD_NAME}(?:${LIST_AND}${RECORD_NAME}){0,20}`;

/** Numbers that a project gives to its own things. */
const THEIRS =
  /(?<!\p{L})(?:requirement|exigence|risk|risque|rule|règle|ticket|bug|incident|test|step|étape|lot|phase|type|version|release)s?\s{1,3}$/iu;
/** The days before a go-live: `T-3 days`, or any `T-3` where there is a `T0`. */
const UNIT = /^\s{0,3}(?:days?|weeks?|hours?|months?|jours?|semaines?|heures?|mois|d|w|h|j)(?!\p{L})/iu;
const COUNTDOWN = /(?<![\p{L}\p{N}])T(?:-?0|\s?\+\s?\d+)(?!\p{N})/u;
/** "Exercice N-1" is last year, whatever the notes. */
const YEAR_BEFORE = /^N-[1-3]$/;

/** Enough of the text before a number to know what leads to it. */
export const NEAR = 60;

/** Whether what stands before it gives the number to something else than a record: `requirement R-1`. */
export const isTheirs = (before: string) => THEIRS.test(before);
export const isYear = (name: string) => YEAR_BEFORE.test(name);
export const hasCountdown = (text: string) => COUNTDOWN.test(text);
/** Whether `name` counts days, in a text that has a countdown or by what stands after it. */
export const isCount = (name: string, after: string, counts: boolean) =>
  /^T-\d+$/.test(name) && (counts || UNIT.test(after.slice(0, 12)));
