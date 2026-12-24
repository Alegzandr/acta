/**
 * What a selection in a drawn text copies: its source, so that it reads the
 * same where it is pasted, or its words with what the page shows beside them,
 * the bullets, the numbers and the boxes.
 */
import { afterQuotes, headingAt, lineEnd, lineStart, lineStarts, markerAt } from "../editor/lines.ts";
import { Outline, quotesOver, type Span } from "../editor/outline.ts";
import { align } from "./origins.ts";
import type { Surface } from "./surface.ts";

export interface Copied {
  source: string;
  plain: string;
}

/** `null` when nothing of the text is selected, or when the selection goes out of it. */
export function copied(surface: Surface, host: HTMLElement, range: Range): Copied | null {
  const { document: doc } = surface;
  if (range.collapsed || !doc || !host.contains(range.commonAncestorContainer)) return null;
  const nodes = selected(host, range);
  const [first] = nodes;
  const last = nodes.at(-1);
  if (!first || !last) return null;
  if (first.parentElement?.closest("pre")?.contains(last)) {
    const code = range.toString();
    return { source: code, plain: code };
  }

  const outline = new Outline(doc);
  // The footnotes show after the text, wherever they are written.
  const groups = new Map<Element | null, Node[]>();
  for (const node of nodes) {
    const parent = node instanceof Element ? node : node.parentElement;
    const note = parent?.closest(".md-notes > ol > li") ?? null;
    groups.set(note, [...(groups.get(note) ?? []), node]);
  }
  const places = [...groups.values()].map((group) => ({
    from: place(surface, range, group[0] as Node, false),
    to: place(surface, range, group.at(-1) as Node, true),
  }));
  const source = places
    // One written between two paragraphs came with them.
    .filter((one) => !places.some((other) => other !== one && other.from <= one.from && one.to <= other.to))
    .map(({ from, to }) => sourceOf(outline, from, to))
    .join("\n\n");
  const around = range.commonAncestorContainer;
  // From the start of an item, its marker shows too.
  const item = around instanceof HTMLLIElement && markerAt(source, 0) !== null;
  return { source, plain: plainOf((item && around.parentElement) || around, range) };
}

/** Drawn from a source of their own: taken whole or not at all. */
const WHOLE = ".md-note, .md-image, .md-picture, .md-alert-title, hr";
const ASIDE = "svg, .md-code-bar, .md-back";

/** The texts of the selection, and what stands for one, in order. */
function selected(host: HTMLElement, range: Range): Node[] {
  const nodes: Node[] = [];
  const visit = (node: Node) => {
    if (!range.intersectsNode(node)) return;
    if (node instanceof Text) {
      if (sliceOf(node, range)) nodes.push(node);
    } else if (node instanceof Element && node.matches(ASIDE)) return;
    else if (node instanceof Element && node.matches(WHOLE)) {
      if (plainOf(node, range)) nodes.push(node);
    } else for (const child of node.childNodes) visit(child);
  };
  visit(host);
  return nodes;
}

function sliceOf(node: Text, range: Range): string {
  const from = node === range.startContainer ? range.startOffset : 0;
  const to = node === range.endContainer ? range.endOffset : node.length;
  return node.data.slice(from, to);
}

/** Where the selection starts or ends in the source, in one of its nodes. */
function place(surface: Surface, range: Range, node: Node, end: boolean): number {
  const origin = surface.origin(node);
  if (!origin) return end ? surface.text.length : 0;
  if (!(node instanceof Text)) return end ? origin.to : origin.from;
  const before = node.ownerDocument.createRange();
  before.setStart(origin.node, 0);
  if (end) before.setEnd(node, node === range.endContainer ? range.endOffset : node.length);
  else before.setEnd(node, node === range.startContainer ? range.startOffset : 0);
  return origin.from + align(before.toString(), surface.text.slice(origin.from, origin.to));
}

// As Markdown

const MARKS = new Set(["strong", "emphasis", "delete", "link", "linkReference", "inlineCode"]);
const LITERAL = new Set(["code", "math", "html", "yaml", "toml"]);
const LEAVES = new Set([...LITERAL, "paragraph", "heading", "table", "thematicBreak", "definition"]);

/** The Markdown of `from..to`: marks and blocks that it cuts are closed, and it stands by itself at the margin. */
export function sourceOf(outline: Outline, from: number, to: number): string {
  const { text } = outline;
  const { parts } = outline.document;
  const spans: Span[] = [];
  for (let i = outline.partAt(from); (parts[i]?.from ?? to) < to; i++) {
    spans.push(...outline.part(i).filter((span) => span.from < to && span.to > from));
  }

  const marks = spans.filter(({ node }) => MARKS.has(node.type)).toSorted((a, b) => b.depth - a.depth);
  const inside = new Map(marks.map((mark) => [mark, contentOf(outline, mark)]));
  let [start, end] = [from, to];
  for (const mark of marks) {
    const content = inside.get(mark) ?? mark;
    if (mark.from < start && start <= content.from) start = mark.from;
    if (content.to <= end && end < mark.to) end = mark.to;
  }
  let [open, close] = ["", ""];
  for (const mark of marks) {
    const content = inside.get(mark) ?? mark;
    if (content.from < start && start < content.to) open = text.slice(mark.from, content.from) + open;
    if (content.from < end && end < content.to) close += text.slice(content.to, mark.to);
  }

  const leaves = spans.filter(({ node, parent }) => LEAVES.has(node.type) && parent?.node.type !== "paragraph");
  const [first] = leaves;
  const last = leaves.at(-1);
  if (!first || !last) return text.slice(from, to);
  let [before, after] = ["", ""];
  if (first.node.type === "table" && (first !== last || cells(outline, first, start, end) > 1)) {
    const [head = first.from, rule = first.from] = lineStarts(text, first.from, first.to);
    start = lineStart(text, start);
    if (start > head) before = text.slice(lineStart(text, head), lineEnd(text, rule) + 1);
  } else if (LITERAL.has(first.node.type)) {
    const [fence = first.from, line = first.from] = lineStarts(text, first.from, first.to);
    const opens = isFence(text, first.from);
    if (opens && start > line) before = text.slice(fence, line);
    start = opens && start <= line ? fence : lineStart(text, start);
  } else if (start <= textStart(text, first) && (first !== last || end >= endOf(text, last))) {
    start = lineStart(text, first.from);
  }
  if (last.node.type === "table" && (first !== last || cells(outline, last, start, end) > 1)) {
    const [, rule = end] = lineStarts(text, last.from, last.to);
    end = lineEnd(text, Math.max(end, rule));
  } else if (LITERAL.has(last.node.type)) {
    const closing = lineStart(text, last.to);
    if (end >= closing - 1) end = last.to;
    else if (isFence(text, last.from) && isFence(text, closing)) after = `\n${text.slice(closing, last.to)}`;
  } else if (end >= endOf(text, last)) end = last.to;

  const body = text.slice(start, end);
  const lead = /^\s*/.exec(body)?.[0] ?? "";
  const kept = body.trimEnd();
  const tail = body.slice(kept.length);
  const shown = `${open && lead}${open}${open ? body.slice(lead.length, kept.length) : kept}${close}${tail}`;
  const whole = before + shown + after;
  return start === lineStart(text, start) ? dedent(whole) : unquoted(outline, whole, start, end);
}

/** What a mark holds, without its signs. */
function contentOf(outline: Outline, mark: Span): { from: number; to: number } {
  if (mark.node.type === "inlineCode") {
    const source = outline.text.slice(mark.from, mark.to);
    const signs = /^`+/.exec(source)?.[0].length ?? 0;
    const pad = source.length - 2 * signs > mark.node.value.length ? 1 : 0;
    return { from: mark.from + signs + pad, to: mark.to - signs - pad };
  }
  const children = outline.children(mark);
  return { from: children[0]?.from ?? mark.from, to: children.at(-1)?.to ?? mark.to };
}

const cells = (outline: Outline, table: Span, from: number, to: number): number =>
  outline
    .children(table)
    .flatMap((row) => outline.children(row))
    .filter((cell) => cell.from < to && cell.to > from).length;

const isFence = (text: string, at: number): boolean =>
  /^[ \t>]*(?:`{3}|~{3}|\${2}|---|\+{3})/.test(text.slice(at, lineEnd(text, at)));

const textStart = (text: string, { node, from }: Span): number =>
  node.type === "heading" ? (headingAt(text, from)?.text ?? from) : from;
/** Where the words of a block end: a heading may close with `##`, or be underlined. */
const endOf = (text: string, { node, from, to }: Span): number =>
  node.type === "heading"
    ? (node.children.at(-1)?.position?.end.offset ?? 0) - (node.position?.start.offset ?? 0) + from
    : text.slice(from, to).trimEnd().length + from;

/** Lines without the margin of the first one. */
function dedent(source: string): string {
  const margin = /^[ \t]*/.exec(source)?.[0].length ?? 0;
  return margin === 0 ? source : source.replace(new RegExp(`^[ \\t]{1,${margin}}`, "gm"), "");
}

/** Lines that follow a cut one, without the quotes and the margin of the item all are in. */
function unquoted(outline: Outline, source: string, from: number, to: number): string {
  const { text } = outline;
  const quote = outline.over(from, to, "blockquote");
  const item = outline.over(from, to, "listItem");
  const marker = item && markerAt(text, item.from);
  const quotes = quote ? quotesOver(quote) : 0;
  const line = item ? lineStart(text, item.from) : 0;
  const margin = marker ? marker.content - afterQuotes(text, line, quotes) : 0;
  const [first = "", ...rest] = source.split("\n");
  const indent = new RegExp(`^[ \\t]{0,${margin}}`);
  return [first, ...rest.map((one) => one.slice(afterQuotes(one, 0, quotes)).replace(indent, ""))].join("\n");
}

// As it shows

const BLOCKS = new Set("P H1 H2 H3 H4 H5 H6 BLOCKQUOTE UL OL LI HR TABLE THEAD TBODY TR DIV SECTION PRE".split(" "));

function plainOf(node: Node, range: Range): string {
  if (!range.intersectsNode(node)) return "";
  if (node instanceof Text) return sliceOf(node, range);
  if (!(node instanceof HTMLElement)) return "";
  if (node.matches(ASIDE) || node.matches(".md-check")) return "";
  if (node.tagName === "BR") return "\n";
  if (node.tagName === "HR") return "---";
  if (node instanceof HTMLImageElement) return node.alt;
  if (node.matches(".md-note")) return `[${node.textContent}]`;
  if (node.tagName === "TR") return [...node.children].map((cell) => plainOf(cell, range)).join("\t");
  let text = "";
  let block = false;
  for (const child of node.childNodes) {
    const isBlock = child instanceof Element && BLOCKS.has(child.tagName);
    let shown = plainOf(child, range);
    if (!shown) continue;
    if (child instanceof HTMLLIElement) shown = marked(child, shown);
    if (text && (isBlock || block)) text = `${text.trimEnd()}${apart(node, child) ? "\n\n" : "\n"}`;
    text += shown;
    block = isBlock;
  }
  return text;
}

/** Whether a line is left empty between two blocks. */
function apart(parent: HTMLElement, block: Node): boolean {
  if (/^(?:UL|OL)$/.test(parent.tagName)) return parent.dataset.loose !== undefined;
  if (/^(?:TABLE|THEAD|TBODY)$/.test(parent.tagName) || parent.matches(".md-alert")) return false;
  return !(parent.tagName === "LI" && /^(?:UL|OL)$/.test(block.nodeName));
}

function marked(item: HTMLLIElement, text: string): string {
  const list = item.parentElement;
  const box = item.matches(".md-task") && item.querySelector(".md-check");
  const number = list instanceof HTMLOListElement ? list.start + [...list.children].indexOf(item) : null;
  const marker = number === null ? "- " : `${number}. `;
  const state = box ? (box.getAttribute("aria-checked") === "true" ? "[x] " : "[ ] ") : "";
  return marker + state + text.replaceAll("\n", `\n${" ".repeat(marker.length)}`).replace(/^ +$/gm, "");
}
