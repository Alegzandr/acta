/** How the source of a block looks: what is Markdown's stands back, what is text keeps its style. */
import type { Block } from "./blocks.ts";
import { headingAt, lineEnd, lineStart, lineStarts, markerAt } from "./lines.ts";
import type { Outline, Span } from "./outline.ts";

export type Style = "syntax" | "strong" | "emphasis" | "delete" | "code" | "link" | "marker";
export interface Styled {
  from: number;
  to: number;
  style: Style;
}

/** Blocks shown in the code face, whose columns count. */
export const isMono = (kind: string): boolean => /^(table|code|math|html|yaml|toml)$/.test(kind);

/** The styled runs of `block`, in no order; they may overlap. */
export function sourceStyles(outline: Outline, block: Block): Styled[] {
  const { text } = outline;
  const styled: Styled[] = [];
  const add = (from: number, to: number, style: Style = "syntax") => {
    if (from < to) styled.push({ from, to, style });
  };
  /** The signs around what `span` holds, and that in its own style. */
  const around = (span: Span, inner: { from: number; to: number } | null, style: Style) => {
    if (!inner) return add(span.from, span.to);
    add(span.from, inner.from);
    add(inner.to, span.to);
    add(inner.from, inner.to, style);
  };

  // An item goes on past its block, with the lists it holds.
  const spans = outline
    .part(outline.partAt(block.from))
    .filter(({ node, from, to }) => from >= block.from && (node.type === "listItem" ? from : to) <= block.to);
  const inside = new Map<Span, { from: number; to: number }>();
  for (const span of spans) {
    if (!span.parent) continue;
    const known = inside.get(span.parent);
    inside.set(span.parent, { from: known?.from ?? span.from, to: span.to });
  }

  for (const span of spans) {
    const { node, from, to } = span;
    const inner = inside.get(span) ?? null;
    switch (node.type) {
      case "strong":
      case "emphasis":
      case "delete":
        around(span, inner, node.type);
        break;
      case "link":
      case "linkReference":
        // A bare address is all text.
        if (inner?.from === from && inner.to === to) add(from, to, "link");
        else around(span, inner, "link");
        break;
      case "inlineCode":
      case "inlineMath": {
        const signs = /^[`$]+/.exec(text.slice(from, to))?.[0].length ?? 0;
        around(span, { from: from + signs, to: to - signs }, "code");
        break;
      }
      case "image":
      case "imageReference":
      case "footnoteReference":
      case "definition":
      case "thematicBreak":
      case "break":
        add(from, to);
        break;
      case "text":
        escapes(text.slice(from, to), node.value, (start, end) => add(from + start, from + end));
        break;
      case "heading": {
        const heading = headingAt(text, from);
        if (heading) {
          add(from, inner?.from ?? to);
          if (inner) add(inner.to, to);
        } else add(lineStart(text, to), to);
        break;
      }
      case "listItem": {
        const marker = markerAt(text, from);
        if (marker) add(from, marker.content, "marker");
        if (marker?.task) add(marker.content, marker.task.at + 3);
        break;
      }
      case "footnoteDefinition":
        add(from, text.indexOf("]:", from) + 2);
        break;
      case "code":
      case "math":
      case "yaml": {
        const last = lineStart(text, to);
        if (/^\s*(```|~~~|\$\$|---|\+\+\+)/.test(text.slice(from, to))) add(from, lineEnd(text, from));
        if (last > from && /^[ \t>]*(`{3,}|~{3,}|\${2,}|---|\+\+\+)[ \t]*$/.test(text.slice(last, to))) add(last, to);
        break;
      }
      case "blockquote":
        for (const line of lineStarts(text, from, to)) {
          for (const mark of text.slice(line, to).matchAll(/ {0,3}>[ \t]?/gy)) {
            add(line + mark.index, line + mark.index + mark[0].length);
          }
        }
        break;
      case "table": {
        const codes = spans.filter((code) => code.node.type === "inlineCode");
        lineStarts(text, from, to).forEach((line, row) => {
          const end = lineEnd(text, line);
          if (row === 1) add(line, end);
          else
            for (const pipe of text.slice(line, end).matchAll(/(?<!\\)\|/g)) {
              const at = line + pipe.index;
              if (!codes.some((code) => code.from <= at && at < code.to)) add(at, at + 1);
            }
        });
        break;
      }
    }
  }
  return styled;
}

/** The characters of a text's source that what it shows does not hold: an escape's backslash, an entity. */
function escapes(source: string, shown: string, found: (from: number, to: number) => void): void {
  if (source === shown) return;
  let at = 0;
  for (const { 0: sign, index } of source.matchAll(/\\(?=[!-/:-@[-`{-~])|&#?\w+;/g)) {
    if (index < at) continue;
    at = index + sign.length;
    // An escaped `&` starts no entity.
    if (sign === "\\") at += 1;
    found(index, index + sign.length);
  }
}
