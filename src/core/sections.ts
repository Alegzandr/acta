/**
 * Sections of a Markdown body (ADR 0005, 0007): the outline an agent reads
 * instead of a long document, and edits of one section, so that it never sends
 * a whole document again to change a paragraph.
 *
 * Headings are `#` to `######` outside fenced code. A section runs to the next
 * heading of the same or a higher level, so it holds its subsections. Sections
 * are numbered by position (`1`, `2.1`), which settles duplicate headings: a
 * number is valid for the revision it was read from.
 */
export interface Section {
  number: string;
  /** 1 to 6. */
  level: number;
  title: string;
  /** Lines of the section, heading included: from `start` to before `end`. */
  start: number;
  end: number;
  bytes: number;
}

function linesOf(text: string): string[] {
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

function headings(lines: readonly string[]): Pick<Section, "level" | "title" | "start">[] {
  const found = [];
  let fence: string | null = null;
  for (const [start, line] of lines.entries()) {
    const mark = /^\s*(```|~~~)/.exec(line)?.[1];
    if (fence !== null) {
      if (mark === fence) fence = null;
    } else if (mark) {
      fence = mark;
    } else {
      const m = /^ {0,3}(#{1,6})(?:[ \t]([\s\S]*))?$/.exec(line);
      if (m?.[1]) {
        const title = (m[2] ?? "").trim().replace(/#+$/, "").trimEnd();
        found.push({ start, level: m[1].length, title });
      }
    }
  }
  return found;
}

export function outline(body: string): Section[] {
  const lines = linesOf(body);
  const found = headings(lines);
  const open: { level: number; count: number }[] = [];
  return found.map(({ level, title, start }, i) => {
    // A heading that takes the place of deeper ones goes on with their count:
    // `# A`, `### C`, `## D` are 1, 1.1 and 1.2. Numbers never repeat.
    let freed = 0;
    while ((open.at(-1)?.level ?? 0) > level) freed = open.pop()?.count ?? 0;
    const last = open.at(-1);
    if (last?.level === level) last.count++;
    else open.push({ level, count: freed + 1 });
    const end = found.slice(i + 1).find((next) => next.level <= level)?.start ?? lines.length;
    return {
      number: open.map((o) => o.count).join("."),
      level,
      title,
      start,
      end,
      bytes: lines.slice(start, end).reduce((sum, line) => sum + Buffer.byteLength(line) + 1, 0),
    };
  });
}

const find = (body: string, number: string) => outline(body).find((s) => s.number === number);

/** The text of one section, heading included. */
export function sectionText(body: string, number: string): string | null {
  const s = find(body, number);
  return s ? `${linesOf(body).slice(s.start, s.end).join("\n")}\n` : null;
}

const trimLines = (text: string) => text.replace(/^\n+|\n+$/g, "");

/**
 * Replaces everything under a section's heading, subsections included, and
 * renames the heading when asked. Null when there is no such section.
 */
export function replaceSection(
  body: string,
  number: string,
  text: string,
  heading?: string,
): { body: string; title: string } | null {
  const s = find(body, number);
  if (!s) return null;
  const lines = linesOf(body);
  const title = heading?.trim() ?? s.title;
  const content = trimLines(text);
  const next = [
    ...lines.slice(0, s.start),
    `${"#".repeat(s.level)} ${title}`,
    "",
    ...(content ? [...linesOf(content), ""] : []),
    ...lines.slice(s.end),
  ];
  return { body: `${next.join("\n").replace(/\n+$/, "")}\n`, title };
}

/** Adds a section at the end, at the level of the highest heading, else 2. */
export function appendSection(body: string, heading: string, text: string): string {
  const levels = headings(linesOf(body)).map((h) => h.level);
  const level = levels.length > 0 ? Math.min(...levels) : 2;
  const parts = [body.replace(/\n+$/, ""), `${"#".repeat(level)} ${heading.trim()}`, trimLines(text)];
  return `${parts.filter(Boolean).join("\n\n")}\n`;
}
