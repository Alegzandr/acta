/** Which lines of a Markdown text are in fenced code, read a line at a time. */

/** Quote marks and list markers, then the signs of a fence and what follows them. */
const FENCE = /^((?:[ \t>]|(?:[-*+]|\d{1,9}[.)])(?=[ \t]))*)(`{3,}|~{3,})(.*)$/;

const quoteMarks = (text: string) => text.split(">").length - 1;

/**
 * Whether each line it is given, in order, is in fenced code or is a fence. A
 * fence closes on the same character, at least as long, with nothing after it,
 * or where the quote it was opened in ends. What follows an opening one of
 * backticks holds no backtick.
 */
export function fenceReader(): (line: string) => boolean {
  let open: { signs: string; quotes: number } | null = null;
  return (line) => {
    if (open !== null) {
      const { signs, quotes } = open;
      const inside = new RegExp(`^(?:[ \\t]*>){${quotes}}(.*)$`).exec(line)?.[1];
      if (inside !== undefined) {
        const closing = /^[ \t]*(`+|~+)[ \t]*$/.exec(inside)?.[1];
        if (closing?.startsWith(signs)) open = null;
        return true;
      }
      open = null;
    }
    const [, before = "", signs = "", info = ""] = FENCE.exec(line) ?? [];
    if (!signs || (signs[0] === "`" && info.includes("`"))) return false;
    open = { signs, quotes: quoteMarks(before) };
    return true;
  };
}
