/**
 * The blocks an editor shows one by one: those the selection touches as their
 * source, the others as in reading. A block is whole lines: a list is cut into
 * its items, anything else is one.
 */
import type { List, ListItem, Nodes, RootContent } from "mdast";
import type { Document, Part } from "../markdown/document.ts";
import { lineEnd, lineStart, markerAt } from "./lines.ts";
import type { Kind, Outline } from "./outline.ts";

/** The space above a block, as reading leaves it (`editor.css`). */
export type Gap = "none" | "item" | "block" | "heading" | "title" | "after-heading";

export interface Block {
  kind: Kind;
  from: number;
  to: number;
  /** What reading draws of it. */
  nodes: RootContent[];
  /** How many list items hold it, an item itself left out. */
  level: number;
  /** The columns its lines start with that its place already shows. */
  column: number;
  gap: Gap;
}

/** These draw as nothing where they stand: an editor always shows their source. */
const UNDRAWN = new Set<string>(["definition", "footnoteDefinition"]);
export const isUndrawn = (kind: Kind): boolean => UNDRAWN.has(kind);

/** Whether a part holds something reading does not draw in its place. Those parts are parsed from the start. */
export function hasUndrawn(document: Document, part: Part): boolean {
  if (!part.source.includes("]:")) return false;
  return document.tree(part)?.children.some((node) => UNDRAWN.has(node.type)) ?? false;
}

/** What is not blank in a part, as whole lines; `null` when all is. */
export function extent(part: Part): { from: number; to: number } | null {
  const { source } = part;
  const text = source.trimEnd();
  if (!text) return null;
  const blank = /^(?:[ \t]*\n)*/.exec(source)?.[0].length ?? 0;
  return { from: part.from + blank, to: part.from + lineEnd(source, text.length) };
}

/** The space above a whole part, as far as its first line and the last one before it tell without a parse. */
export function gapAbove(document: Document, index: number): Gap {
  const { parts } = document;
  const first = parts[index]?.source.trimStart() ?? "";
  const before = parts[index - 1]?.source.trimEnd() ?? "";
  if (!before) return "none";
  const heading = /^(#{1,6})(?=[ \t\n]|$)/.exec(first)?.[1]?.length;
  if (heading) return heading < 3 ? "title" : "heading";
  return /^ {0,3}#{1,6}(?=[ \t]|$)/.test(before.slice(before.lastIndexOf("\n") + 1)) ? "after-heading" : "block";
}

/** The blocks of a part in order; one for a part that shows as plain text. */
export function cut(outline: Outline, index: number): Block[] {
  const { document } = outline;
  const part = document.parts[index];
  const all = part && extent(part);
  if (!part || !all) return [];
  const above = gapAbove(document, index);
  const root = document.tree(part);
  if (!root) return [{ kind: "text", ...all, nodes: [], level: 0, column: 0, gap: above }];

  const { source } = part;
  const blocks: Block[] = [];
  const add = (from: number, to: number, block: Omit<Block, "from" | "to">) => {
    const start = lineStart(source, from);
    const end = lineEnd(source, Math.max(start, from + source.slice(from, to).trimEnd().length));
    const last = blocks.at(-1);
    // Two on one line are one block.
    if (last && part.from + start <= last.to) return;
    blocks.push({ ...block, from: part.from + start, to: part.from + end });
  };
  const items = (list: List, level: number, column: number, first: Gap) => {
    const loose = list.spread || list.children.some((item) => item.spread);
    list.children.forEach((item, i) => {
      const [from, to] = place(item);
      const nested = item.children.findIndex((child) => child.type === "list");
      const own = nested < 0 ? item.children : item.children.slice(0, nested);
      const start = lineStart(source, from);
      const inner = markerAt(source, from);
      const content = from - start + (inner ? inner.end - inner.start + 1 : 2);
      const gap = i === 0 ? first : loose ? "block" : "item";
      const [below] = nested < 0 ? [to] : place(item.children[nested] as Nodes);
      // `- - a`: the inner item holds the line.
      if (nested < 0 || lineStart(source, below) !== start) {
        const shown: ListItem = { ...item, children: own };
        const drawn: List = { ...list, spread: loose, start: list.ordered ? (list.start ?? 1) + i : null };
        add(from, below, { kind: "listItem", nodes: [{ ...drawn, children: [shown] }], level, column, gap });
      }
      if (nested < 0) return;
      let next: Gap = own.length > 0 || lineStart(source, below) !== start ? "item" : gap;
      for (const child of item.children.slice(nested)) {
        if (child.type === "list") items(child, level + 1, content, next);
        else
          add(...place(child), { kind: child.type, nodes: [child], level: level + 1, column: content, gap: "block" });
        next = "block";
      }
    });
  };
  let gap = above;
  let before: RootContent | undefined;
  for (const node of root.children) {
    if (before) gap = before.type === "heading" ? "after-heading" : "block";
    if (node.type === "heading" && (before || above !== "none")) gap = node.depth < 3 ? "title" : "heading";
    if (node.type === "list") items(node, 0, 0, gap);
    else add(...place(node), { kind: node.type, nodes: [node], level: 0, column: 0, gap });
    before = node;
  }
  return blocks;
}

function place(node: Nodes): [number, number] {
  return [node.position?.start.offset ?? 0, node.position?.end.offset ?? 0];
}
