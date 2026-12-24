/**
 * Cuts a text into parts that parse the same alone as in the whole, so that a
 * long text is parsed a little at a time and an edit costs its own part only.
 *
 * A cut comes after a blank line, before a line at column 0 that cannot belong
 * to anything above it. Where telling would take a real parse (a fence whose
 * list may have ended), nothing is cut any more: a larger part is only slower,
 * a wrong cut would draw another text.
 */

/** Where each part starts, 0 first. Parts keep the blank lines that end them. */
export function partStarts(text: string): number[] {
  const starts = [0];
  let at = frontMatterEnd(text);
  let blank = at > 0;
  /** The column where the last outer list item or footnote of this part holds its content; 0 without one. */
  let container = 0;
  /** ... and an unindented line followed: it may have ended. */
  let unsure = false;
  let fence: { char: string; run: number; indent: number; inside: boolean } | null = null;
  /** What ends an HTML block that goes on over blank lines. */
  let html: RegExp | null = null;

  while (at < text.length) {
    const newline = text.indexOf("\n", at);
    const end = newline < 0 ? text.length : newline;
    const line = text.slice(at, end);
    const start = at;
    at = newline < 0 ? text.length : newline + 1;

    const indent = indentOf(line);
    const body = line.trimStart();
    if (!body) {
      blank = true;
      continue;
    }

    if (html) {
      if (html.test(line)) html = null;
      blank = false;
      continue;
    }
    if (fence) {
      const run = runOf(body, fence.char);
      const closes = run >= fence.run && !body.slice(run).trim();
      if (fence.inside) {
        if (indent === 0) {
          // The list ended, and its fence with it.
          fence = null;
        } else {
          if (indent < fence.indent || (closes && indent > fence.indent)) return starts;
          if (closes) fence = null;
          blank = false;
          continue;
        }
      } else {
        if (closes && indent < 4) fence = null;
        blank = false;
        continue;
      }
    }

    const marker = MARKER.exec(line);
    if (blank && indent === 0 && start > 0 && !(marker && container > 0)) {
      starts.push(start);
      container = 0;
      unsure = false;
    }
    blank = false;

    let content = body;
    let column = indent;
    if (marker) {
      if (indent === 0) unsure = false;
      if (indent < container || container === 0)
        container = marker[0].includes("[") ? 4 : indentOf(marker[0]) + 1 + marker[0].trim().length;
      // `- 1. ```: what the innermost item holds.
      for (let m: RegExpExecArray | null = marker; m; m = MARKER.exec(content)) {
        const rest = content.slice(m[0].trimStart().length);
        content = rest.trimStart();
        column = -1;
      }
    } else if (indent === 0 && container > 0) {
      unsure = true;
    }

    const inside = container > 0 && (indent > 0 || marker !== null);
    const opened = openFence(content);
    if (opened && (inside || indent < 4)) {
      if (inside && (unsure || column < container)) {
        // A fence on the marker's own line, or in a list that may be over.
        return starts;
      }
      fence = { ...opened, indent, inside };
      continue;
    }
    const ends = indent < 4 || inside ? htmlEnd(content) : null;
    if (ends && !ends.test(content.slice(2))) {
      if (inside) return starts;
      html = ends;
    }
  }
  return starts;
}

/** A list marker or the label of a footnote. */
const MARKER = /^\s*(?:(?:[-*+]|\d{1,9}[.)])(?=\s|$)|\[\^[^\]\s]+\]:)/;

function indentOf(line: string): number {
  let columns = 0;
  for (const c of line) {
    if (c === " ") columns += 1;
    else if (c === "\t") columns += 4 - (columns % 4);
    else break;
  }
  return columns;
}

function runOf(text: string, char: string): number {
  let n = 0;
  while (text[n] === char) n += 1;
  return n;
}

function openFence(body: string): { char: string; run: number } | null {
  const char = body[0] ?? "";
  if (char !== "`" && char !== "~" && char !== "$") return null;
  const run = runOf(body, char);
  if (run < (char === "$" ? 2 : 3)) return null;
  return char !== "~" && body.includes(char, run) ? null : { char, run };
}

/** The end of an HTML block that blank lines do not end (CommonMark 4.6, kinds 1 to 5). */
function htmlEnd(body: string): RegExp | null {
  if (body[0] !== "<") return null;
  if (/^<(?:script|pre|style|textarea)(?:[\s>]|$)/i.test(body)) return /<\/(?:script|pre|style|textarea)>/i;
  if (body.startsWith("<!--")) return /-->/;
  if (body.startsWith("<?")) return /\?>/;
  if (body.startsWith("<![CDATA[")) return /\]\]>/;
  return /^<![a-z]/i.test(body) ? />/ : null;
}

/** Where the text goes on after its front matter; 0 without one. */
export function frontMatterEnd(text: string): number {
  const found = /^(---|\+\+\+)[ \t]*\n(?:[\s\S]*?\n)??\1[ \t]*(?:\n|$)/.exec(text);
  return found ? found[0].length : 0;
}
