/**
 * The palette as data: what matches what is typed, and in which order
 * (docs/design/components.md 5, Command palette). Groups keep a fixed order so
 * that results do not jump, except that a title typed whole leads.
 */
export const GROUPS = [
  ...["recent", "links", "topics", "epics", "knowledge", "content", "commands", "projects", "choices"],
] as readonly Group[];
export type Group =
  "recent" | "links" | "topics" | "epics" | "knowledge" | "content" | "commands" | "projects" | "choices";
/** What the palette may be narrowed to. */
export type Scope = Exclude<Group, "recent" | "choices">;

export type Range = [start: number, end: number];
export interface Found<T> {
  group: Group;
  title: string;
  matches: Range[];
  score: number;
  of: T;
}

const isWord = (char: string | undefined) => char !== undefined && /[\p{L}\p{N}]/u.test(char);
/** One unit for one unit, so that places in the text stay the same. */
const lower = (text: string) => text.split("").map((char) => char.toLowerCase()[0] ?? char);

/**
 * Letters of `query` found in order in `text`, any case. Higher is better: the
 * query as typed, at the start of a word, then letters that follow each other
 * or start words. Null when they are not all there.
 */
export function fuzzy(query: string, text: string): { score: number; matches: Range[] } | null {
  const wanted = lower(query.replaceAll(/\s/g, ""));
  if (wanted.length === 0) return { score: 0, matches: [] };
  if (!holds(text, wanted)) return null;
  const chars = lower(text);
  const startsWord = (i: number) => i === 0 || !isWord(chars[i - 1]);

  const whole = chars.join("");
  const run = wanted.join("");
  let first = -1;
  for (let at = whole.indexOf(run); at >= 0; at = whole.indexOf(run, at + 1)) {
    if (first < 0) first = at;
    if (!startsWord(at)) continue;
    first = at;
    break;
  }
  if (first >= 0) {
    const exact = run.length === chars.length ? 20 : 0;
    const score = run.length * 6 + (startsWord(first) ? 40 : 20) + exact - Math.trunc(first / 4);
    return { score, matches: [[first, first + run.length]] };
  }

  const matches: Range[] = [];
  let score = 0;
  let next = 0;
  for (const [i, char] of chars.entries()) {
    if (next === wanted.length) break;
    if (char !== wanted[next]) continue;
    next++;
    const last = matches.at(-1);
    score += startsWord(i) ? 9 : 1;
    if (last?.[1] === i) {
      last[1] = i + 1;
      score += 5;
    } else matches.push([i, i + 1]);
  }
  if (next < wanted.length) return null;
  return { score: score - Math.trunc((matches[0]?.[0] ?? 0) / 4), matches };
}

/**
 * Letters scattered in the words of a title: "siret" in "Saisir une note". A
 * command is not proposed for so little, once a few letters are typed.
 */
export function isScattered(query: string, title: string, matches: readonly Range[]): boolean {
  const typed = query.replaceAll(/\s/g, "").length;
  if (typed < 4 || matches.length <= typed / 2) return false;
  const starting = matches.filter(([start]) => start === 0 || !isWord(title[start - 1])).length;
  return starting < matches.length / 2;
}

/** Whether the letters are there, in order: a title is taken apart only then, and most of thousands are not. */
function holds(text: string, wanted: string[]): boolean {
  // The one letter whose lower case depends on where it is.
  const whole = text.toLowerCase().replaceAll("ς", "σ");
  let at = 0;
  for (const char of wanted) {
    at = whole.indexOf(char === "ς" ? "σ" : char, at) + 1;
    if (at === 0) return false;
  }
  return true;
}

/**
 * A link of a project leads the list and Enter leaves the app: loose letters
 * are not enough. Each word typed starts one of its name, or of its project's.
 */
export function namesLink(query: string, project: string, name: string): boolean {
  const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const [typed, all, own] = [words(query), words(`${project} ${name}`), words(name)];
  const starts = (list: string[]) => (word: string) => list.some((one) => one.startsWith(word));
  return typed.some(starts(own)) && typed.every(starts(all));
}

/** What someone who types a name whole means to open. */
export function isExact(query: string, title: string): boolean {
  const typed = query.trim();
  // Told by the length first: a palette asks it of every title that matches.
  if (typed === "" || title.length < typed.length) return false;
  const text = title.trim();
  return Math.abs(text.length - typed.length) <= 2 && text.toLowerCase() === typed.toLowerCase();
}

/**
 * Before anything is typed: a topic opened lately is under Recent. In a palette
 * narrowed to topics the others follow, the last written first.
 */
export function idleTopic(
  recent: number,
  scope: Scope | null,
  updatedAt: number,
): { group: Group; score: number } | null {
  if (recent >= 0) return { group: "recent", score: -recent };
  return scope === "topics" ? { group: "topics", score: updatedAt } : null;
}

/** In their final order, `limit` at most in each group. A stable sort: equal scores keep the order given. */
export function arrange<T>(
  found: Found<T>[],
  scope: Scope | "choices" | null,
  limit: number,
  query: string,
): Found<T>[] {
  const kept = scope
    ? found.filter(({ group }) => group === scope || (scope === "topics" && group === "recent"))
    : found;
  const named = new Set(kept.filter(({ title }) => isExact(query, title)).map(({ group }) => group));
  const lead = GROUPS.find((group) => named.has(group));
  const order = lead ? [lead, ...GROUPS.filter((group) => group !== lead)] : GROUPS;
  const exact = ({ title }: Found<T>) => Number(isExact(query, title));
  return order.flatMap((group) =>
    kept
      .filter((one) => one.group === group)
      .toSorted((a, b) => exact(b) - exact(a) || b.score - a.score)
      .slice(0, limit),
  );
}

/** The rows of a picker: as given until something is typed, then titles that match before the rest. */
export function choices<T extends { title: string; path?: string | undefined }>(rows: T[], query: string): Found<T>[] {
  return rows.flatMap((row, i) => {
    const inTitle = fuzzy(query, row.title);
    const inPath = inTitle ? null : fuzzy(query, row.path ?? "");
    if (!inTitle && !inPath) return [];
    const score = query.trim() === "" ? -i : (inTitle?.score ?? (inPath?.score ?? 0) - 1_000);
    return [{ group: "choices" as const, title: row.title, matches: inTitle?.matches ?? [], score, of: row }];
  });
}

/** What Markdown puts at the start of a line, and the time of a line said. */
const LINE_MARKS = /(^|\n)[ \t]*(?:[-*+>]\s+(?:\[[ x]\]\s+)?|#{1,6}\s+|\[\d\d:\d\d:\d\d\] )/gi;

/** What the search found, on one line and without its marks, with the words it marks (`SNIPPET_OPEN` of core/store/search.ts). */
export function marked(snippet: string): { text: string; matches: Range[] } {
  const matches: Range[] = [];
  let text = "";
  let from = 0;
  for (const char of snippet
    .replace(LINE_MARKS, "$1")
    .replaceAll(/\*\*|`/g, "")
    .replaceAll(/\s+/g, " ")
    .trim()) {
    if (char === "\u0002") from = text.length;
    else if (char === "\u0003") matches.push([from, text.length]);
    else text += char;
  }
  return { text, matches };
}
