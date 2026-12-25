/** The menu of a `/` typed in the text: when it is there, what it offers, and what a choice writes. */
import {
  type Change,
  type Draft,
  type Edit,
  formats,
  plainLine,
  type Selection,
  setHeading,
  toggleList,
  toggleQuote,
} from "./commands.ts";
import { isBlankFrom, lineEnd, lineStart } from "./lines.ts";

const TEXTS = ["text", "h1", "h2", "h3"] as const;
const LISTS = ["bullets", "numbers", "tasks"] as const;
const BLOCKS = [...TEXTS, ...LISTS, "quote", "code", "table", "divider"] as const;
export type BlockName = (typeof BLOCKS)[number];

/** Whether a `/` at `at` asks for a block: a path or a date does not, nor does code. */
export function opensAt({ outline }: Draft, at: number): boolean {
  const { text } = outline;
  if (at > 0 && !/\s/.test(text[at - 1] ?? "")) return false;
  return !outline.literalAt(at) && !outline.over(at, at + 1, "inlineCode", "table");
}

/** What was typed after the `/` at `from`; `null` once it is no longer a word, or the caret has left it. */
export function queryAt({ outline: { text }, selection: { anchor, head } }: Draft, from: number): string | null {
  if (anchor !== head || head <= from || text[from] !== "/") return null;
  const query = text.slice(from + 1, head);
  return /[\s/.\\]/.test(query) ? null : query;
}

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** The blocks a query leaves: one of the words of their name starts with it, or it is their short name. */
export function choices(draft: Draft, query: string, nameOf: (block: BlockName) => string): BlockName[] {
  const now = formats(draft);
  const wanted = plain(query);
  return BLOCKS.filter((block) => {
    if (block === "text" && now.heading === 0 && !now.list) return false;
    return [block, ...plain(nameOf(block)).split(/[\s']+/)].some((word) => word.startsWith(wanted));
  });
}

/** Makes the caret's line that block, or adds one after it. `null` when the line is so already. */
export function setBlock(draft: Draft, block: BlockName, header: string): Change {
  const { text } = draft.outline;
  const { head } = draft.selection;
  const now = formats(draft);
  switch (block) {
    case "text":
      return plainLine(draft);
    case "h1":
    case "h2":
    case "h3": {
      const level = Number(block[1]);
      return now.heading === level ? null : setHeading(draft, level);
    }
    case "bullets":
    case "numbers":
    case "tasks":
      return now.list === block ? null : toggleList(draft, block);
    case "quote": {
      if (now.quote) return null;
      const line = lineStart(text, head);
      return isBlankFrom(text, line)
        ? { edits: [{ from: head, to: head, insert: "> " }], selection: { anchor: head + 2, head: head + 2 } }
        : toggleQuote(draft);
    }
    case "code":
      return insertBlock(draft, "```\n\n```", 4);
    case "table": {
      const row = (cells: string[]) => `| ${cells.join(" | ")} |`;
      const names = row([header, header, header]);
      const empty = row(["", "", ""]);
      return insertBlock(draft, [names, row(["---", "---", "---"]), empty, empty].join("\n"), 2, header.length);
    }
    case "divider":
      return insertBlock(draft, "---\n\n", 5);
  }
}

/** Puts `block` on the caret's line when it is empty, else after the block it is in, a blank line on each side. */
function insertBlock({ outline, selection: { head } }: Draft, block: string, at: number, length = 0): Change {
  const { text } = outline;
  const line = lineStart(text, head);
  let edit: Edit;
  if (isBlankFrom(text, line)) {
    const crowded = line > 0 && !isBlankFrom(text, lineStart(text, line - 1));
    edit = { from: line, to: lineEnd(text, line), insert: `${crowded ? "\n" : ""}${block}` };
  } else {
    const around = outline
      .part(outline.partAt(head))
      .find((span) => !span.parent && span.from <= head && head <= span.to);
    const end = lineEnd(text, Math.max(head, line + text.slice(line, around?.to ?? head).trimEnd().length));
    edit = { from: end, to: end, insert: `\n\n${block}` };
  }
  const start = edit.from + edit.insert.length - block.length + at;
  const next = edit.to + 1;
  if (next < text.length && !isBlankFrom(text, next)) edit.insert += "\n";
  const selection: Selection = { anchor: start, head: start + length };
  return { edits: [edit], selection };
}
