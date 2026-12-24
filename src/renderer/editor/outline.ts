/** What the parser says of a draft, by position. */
import type { Nodes } from "mdast";
import type { Document } from "../markdown/document.ts";
import { lineEnd } from "./lines.ts";

export interface Span {
  node: Nodes;
  from: number;
  to: number;
  depth: number;
  parent: Span | null;
}

export type Kind = Nodes["type"] | "toml";

/** Blocks whose source is not text to format. */
const LITERAL = new Set<Kind>(["code", "math", "html", "yaml", "toml"]);

export class Outline {
  readonly document: Document;
  readonly text: string;
  private readonly spans = new Map<number, Span[]>();

  constructor(document: Document) {
    this.document = document;
    this.text = document.text;
  }

  /** The part that holds `at`. */
  partAt(at: number): number {
    const { parts } = this.document;
    let low = 0;
    let high = parts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if ((parts[middle]?.from ?? 0) <= at) low = middle;
      else high = middle - 1;
    }
    return low;
  }

  /** Every node of a part in reading order; none for a part that shows as plain text. */
  part(index: number): Span[] {
    const known = this.spans.get(index);
    if (known) return known;
    const spans: Span[] = [];
    const part = this.document.parts[index];
    const root = part && this.document.tree(part);
    const visit = (node: Nodes, parent: Span | null, depth: number) => {
      const { position } = node;
      let span = parent;
      if (position?.start.offset !== undefined && position.end.offset !== undefined && part) {
        const from = part.from + position.start.offset;
        span = { node, from, to: part.from + position.end.offset, depth, parent };
        spans.push(span);
      }
      if ("children" in node) for (const child of node.children) visit(child as Nodes, span, depth + 1);
    };
    for (const node of root ? root.children : []) visit(node, null, 0);
    this.spans.set(index, spans);
    return spans;
  }

  /** The deepest span of these kinds that holds `from..to`, ends included. */
  over(from: number, to: number, ...kinds: Kind[]): Span | null {
    let best: Span | null = null;
    for (const span of this.near(from)) {
      if (span.from <= from && to <= span.to && kinds.includes(span.node.type) && (best?.depth ?? -1) <= span.depth) {
        best = span;
      }
    }
    return best;
  }

  /** The deepest span of these kinds at `at`, ends included; the first of two that touch. */
  at(at: number, ...kinds: Kind[]): Span | null {
    let best: Span | null = null;
    for (const span of this.near(at)) {
      if (span.from <= at && at <= span.to && kinds.includes(span.node.type) && (best?.depth ?? -1) < span.depth) {
        best = span;
      }
    }
    return best;
  }

  /** The item whose lines hold `at`: an empty one ends before its last spaces. */
  itemAt(at: number): Span | null {
    let best: Span | null = null;
    for (const span of this.near(at)) {
      if (span.node.type !== "listItem" || span.from > at) continue;
      const ended = span.to > 0 && this.text[span.to - 1] === "\n";
      const end = ended ? span.to : lineEnd(this.text, span.to);
      if (at <= end && (best?.depth ?? -1) < span.depth) best = span;
    }
    return best;
  }

  /** The code, mathematics, HTML block or front matter that holds `at`. */
  literalAt(at: number): Span | null {
    const span = this.at(at, ...LITERAL);
    for (let up = span?.parent; up; up = up.parent) {
      // HTML in running text is no block.
      if (up.node.type === "paragraph" || up.node.type === "heading" || up.node.type === "tableCell") return null;
    }
    return span;
  }

  children(of: Span): Span[] {
    return this.near(of.from).filter((span) => span.parent === of);
  }

  /** The spans of the part at `at`, and of the one before when `at` is where they meet. */
  private near(at: number): Span[] {
    const index = this.partAt(at);
    const spans = this.part(index);
    return index > 0 && this.document.parts[index]?.from === at ? [...this.part(index - 1), ...spans] : spans;
  }
}

/** How many quotes hold `span`, itself included. */
export function quotesOver(span: Span): number {
  let count = 0;
  for (let up: Span | null = span; up; up = up.parent) if (up.node.type === "blockquote") count += 1;
  return count;
}
