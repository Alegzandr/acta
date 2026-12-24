/** The lines of a draft and the container syntax on them: quotes, list markers, task boxes, headings. */

export const lineStart = (text: string, at: number): number => (at === 0 ? 0 : text.lastIndexOf("\n", at - 1) + 1);
export const lineEnd = (text: string, at: number): number => {
  const end = text.indexOf("\n", at);
  return end < 0 ? text.length : end;
};
export const isBlankFrom = (text: string, at: number): boolean => !text.slice(at, lineEnd(text, at)).trim();

/** The starts of the lines `from..to` touches; a line only its end reaches is not one. */
export function lineStarts(text: string, from: number, to: number): number[] {
  const starts = [lineStart(text, from)];
  for (let end = lineEnd(text, from); end + 1 < to; end = lineEnd(text, end + 1)) starts.push(end + 1);
  return starts;
}

/** How many spaces and tabs follow `at` on its line. */
export const spaces = (text: string, at: number): number => {
  let end = at;
  while (text[end] === " " || text[end] === "\t") end += 1;
  return end - at;
};

/** A list item's marker on its first line. */
export interface Marker {
  /** Its first character, and just after its last. */
  start: number;
  end: number;
  /** Where the content starts: after the spaces, then after the task box too. */
  content: number;
  text: number;
  /** `-`, `*`, `+`, `.` or `)`. */
  sign: string;
  number: number | null;
  task: { at: number; checked: boolean } | null;
}

/** The marker at `at`, after any spaces. */
export function markerAt(text: string, at: number): Marker | null {
  const line = text.slice(at, lineEnd(text, at));
  const found = /^([ \t]*)(?:([-*+])|(\d{1,9})([.)]))(?=[ \t]|$)(\t| *)(.*)$/s.exec(line);
  if (!found) return null;
  const [, indent = "", bullet, digits, delimiter, space = "", rest = ""] = found;
  const start = at + indent.length;
  const end = start + (bullet ?? `${digits}${delimiter}`).length;
  // More than four spaces hold indented code, which starts after the first.
  const content = end + (rest && space.length > 4 ? 1 : space.length);
  const box = /^\[([ xX])\](?=[ \t]|$)/.exec(text.slice(content, at + line.length));
  return {
    start,
    end,
    content,
    text: box ? Math.min(content + 4, at + line.length) : content,
    sign: bullet ?? delimiter ?? "",
    number: digits === undefined ? null : Number(digits),
    task: box ? { at: content, checked: box[1] !== " " } : null,
  };
}

/** The marker of the item after this one, written the same way. */
export const nextMarker = ({ number, sign, task }: Marker): string =>
  `${number === null ? "" : number + 1}${sign} ${task ? "[ ] " : ""}`;

/** The end of the first `levels` quote marks of the line starting at `at`; sooner on a lazy line. */
export function afterQuotes(text: string, at: number, levels = Number.POSITIVE_INFINITY): number {
  const mark = / {0,3}>[ \t]?/y;
  let end = at;
  for (let level = 0; level < levels; level++) {
    mark.lastIndex = end;
    if (!mark.test(text)) break;
    end = mark.lastIndex;
  }
  return end;
}

/** Where the quotes, markers and boxes of the line starting at `line` end. */
export function containersEnd(text: string, line: number): number {
  let at = line;
  while (true) {
    const next = at + spaces(text, at);
    if (text[next] === ">") {
      at = next + 1;
      if (text[at] === " " || text[at] === "\t") at += 1;
      continue;
    }
    const marker = markerAt(text, next);
    if (!marker) return next;
    at = marker.text;
  }
}

/** What a following line takes under `prefix`: quote marks stay, markers and boxes become spaces. */
export function continuation(prefix: string): string {
  let out = "";
  for (let at = 0; at < prefix.length; ) {
    const c = prefix[at] ?? "";
    const marker = /[ \t>]/.test(c) ? null : markerAt(prefix, at);
    if (marker) {
      out += " ".repeat(marker.text - at);
      at = marker.text;
    } else {
      out += /[ \t>]/.test(c) ? c : " ";
      at += 1;
    }
  }
  return out;
}

/** The `#`s of a heading at `at`, and the end of the spaces after them. */
export function headingAt(text: string, at: number): { from: number; to: number; text: number } | null {
  const found = /^( {0,3})(#{1,6})(?=[ \t]|$)([ \t]*)/.exec(text.slice(at, lineEnd(text, at)));
  if (!found) return null;
  const [all, indent = "", hashes = ""] = found;
  const from = at + indent.length;
  return { from, to: from + hashes.length, text: at + all.length };
}
