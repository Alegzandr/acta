/** What the app makes of the Guide's files, which are also read on GitHub as they are. */
import { type Chapter, isChapter } from "../../shared/guide.ts";

export interface ChapterText {
  title: string;
  /** Without its title. */
  body: string;
}

/** Above a heading: its section is for who uses one of these agents. */
const ONLY_WITH = /^<!-- only with: ([a-z ]+) -->$/;

/** `agents`: those that are on. What is about the others is left out. */
export function readChapter(text: string, agents: readonly string[] = ["claude"]): ChapterText {
  const lines = text.replaceAll("\r\n", "\n").split("\n");
  const title = lines[0]?.replace(/^# /, "").trim() ?? "";
  const kept: string[] = [];
  let fenced = false;
  /** The level of the section being left out: it ends at a heading of the same one, or above. */
  let without = 0;
  let next: string[] | null = null;
  for (const line of lines.slice(1)) {
    if (/^(?:```|~~~)/.test(line)) fenced = !fenced;
    const only = fenced ? null : ONLY_WITH.exec(line.trim());
    if (only) {
      next = only[1]?.split(" ") ?? [];
      continue;
    }
    const level = fenced ? 0 : (/^(#+) /.exec(line)?.[1]?.length ?? 0);
    if (level > 0) {
      if (level <= without) without = 0;
      if (without === 0 && next && !next.some((one) => agents.includes(one))) without = level;
      next = null;
    }
    if (without === 0) kept.push(line);
  }
  return { title, body: kept.join("\n").trim() };
}

/** Where a link between chapters leads: `records.md#the-overview`. */
export function chapterAt(link: string): { chapter: Chapter; anchor: string | null } | null {
  const [, chapter, anchor = null] = /^([a-z-]+)\.md(?:#(.+))?$/.exec(link) ?? [];
  if (!isChapter(chapter)) return null;
  if (anchor === null) return { chapter, anchor };
  try {
    return { chapter, anchor: decodeURIComponent(anchor) };
  } catch {
    return { chapter, anchor };
  }
}

const NAMES: Record<string, string> = {
  ...{ Up: "ArrowUp", Down: "ArrowDown", Left: "ArrowLeft", Right: "ArrowRight" },
  Esc: "Escape",
};
const HELD = "(?:Mod|Ctrl|Cmd|Alt|Shift)";
const KEY = "(?:Up|Down|Left|Right|PageUp|PageDown|Home|End|Esc|Enter|Tab|Space|Delete|Backspace|F\\d{1,2})";
const CHORD = new RegExp(`^(?:${HELD}(?:\\+${HELD})*(?:\\+(?:${KEY}|[^\\sa-z]))?|${KEY}|[A-Z0-9])$`);

/** A key as the commands write it, for a code of the text that is one: `Mod+K`, `Up`. */
export const chordIn = (code: string): string | null =>
  CHORD.test(code) ? code.replace(/[^+]+/g, (key) => NAMES[key] ?? key) : null;
