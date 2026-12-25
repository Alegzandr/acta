/**
 * What the keys and menus of the editor do to a draft: each reads the text, the
 * parser's view of it and the selection, and answers with what to replace and
 * where the selection goes. They write `**`, `*`, backticks, `- `, `1. `,
 * `- [ ] `, `> ` and `# `; a list that goes on keeps the marker it has.
 */
import { classifyLink } from "../../shared/links.ts";
import {
  afterQuotes,
  containersEnd,
  continuation,
  headingAt,
  isBlankFrom,
  lineEnd,
  lineStart,
  lineStarts,
  type Marker,
  markerAt,
  nextMarker,
  spaces,
} from "./lines.ts";
import { type Kind, type Outline, quotesOver, type Span } from "./outline.ts";

export interface Selection {
  anchor: number;
  head: number;
}

export interface Draft {
  outline: Outline;
  selection: Selection;
}

export interface Edit {
  from: number;
  to: number;
  insert: string;
}

/** What a command changes; `null` for nothing. */
export type Change = { edits: Edit[]; selection: Selection } | null;
/** `"pass"`: the key is not the editor's here. */
export type KeyChange = Change | "pass";

const caret = (at: number): Selection => ({ anchor: at, head: at });
const range = ({ selection }: Draft) => ({
  from: Math.min(selection.anchor, selection.head),
  to: Math.max(selection.anchor, selection.head),
});
const replace = (from: number, to: number, insert: string): Change => ({
  edits: [{ from, to, insert }],
  selection: caret(from + insert.length),
});

/** Several replacements that keep the selection on what it held. */
class Splice {
  private readonly edits: Edit[] = [];

  replace(from: number, to: number, insert: string): void {
    this.edits.push({ from, to, insert });
  }
  insert(at: number, insert: string): void {
    this.replace(at, at, insert);
  }
  delete(from: number, to: number): void {
    if (from < to) this.replace(from, to, "");
  }

  /** Where `at` goes: after what is inserted there; to the end of a replacement around it. */
  map(at: number): number {
    let shift = 0;
    for (const { from, to, insert } of this.sorted()) {
      if (at < from || (at === from && from < to)) break;
      if (at < to) return from + shift + insert.length;
      shift += insert.length - (to - from);
    }
    return at + shift;
  }

  change(selection: Selection): Change {
    if (this.edits.length === 0) return null;
    return {
      edits: this.sorted(),
      selection: { anchor: this.map(selection.anchor), head: this.map(selection.head) },
    };
  }

  private sorted(): Edit[] {
    return this.edits.sort((a, b) => a.from - b.from || a.to - b.to);
  }
}

// Marks

export type Mark = "bold" | "italic" | "code" | "strike";
const MARKS = {
  bold: { kind: "strong", sign: "**" },
  italic: { kind: "emphasis", sign: "*" },
  strike: { kind: "delete", sign: "~~" },
  code: { kind: "inlineCode", sign: "`" },
} as const;

/** Backticks for `content`: one more than its longest run, and spaces when it touches one. */
export function codeSigns(content: string): [string, string] {
  const longest = Math.max(0, ...(content.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longest + 1);
  const pad = content.startsWith("`") || content.endsWith("`") ? " " : "";
  return [fence + pad, pad + fence];
}

const signs = (mark: Mark, content: string): [string, string] =>
  mark === "code" ? codeSigns(content) : [MARKS[mark].sign, MARKS[mark].sign];

/** Removes the mark around the selection, or wraps the selection, the word at the caret, or nothing yet. */
export function toggleMark(draft: Draft, mark: Mark): Change {
  const { outline, selection } = draft;
  const { from, to } = range(draft);
  if (outline.literalAt(from) || outline.literalAt(to)) return null;
  const span = outline.over(from, to, MARKS[mark].kind);
  // A caret on the edge of a span is not in it.
  if (span && (from !== to || (span.from < from && from < span.to))) {
    const [open, close] = markWidths(outline.text.slice(span.from, span.to), mark);
    const splice = new Splice();
    splice.delete(span.from, span.from + open);
    splice.delete(span.to - close, span.to);
    return splice.change(selection);
  }
  return wrap(draft, (content) => signs(mark, content));
}

function markWidths(source: string, mark: Mark): [number, number] {
  if (mark === "bold") return [2, 2];
  if (mark === "italic") return [1, 1];
  const run = /^[`~]*/.exec(source)?.[0].length ?? 0;
  const inner = source.slice(run, source.length - run);
  const padded = mark === "code" && inner.length >= 2 && /^ .* $/s.test(inner) && inner.trim() !== "";
  return padded ? [run + 1, run + 1] : [run, run];
}

function wrap(draft: Draft, signsOf: (content: string) => [string, string]): Change {
  const { text } = draft.outline;
  const { from, to } = range(draft);
  const word = from === to ? wordAt(text, from) : { from, to };
  if (!word) {
    const [open, close] = signsOf("");
    return { edits: [{ from, to, insert: open + close }], selection: caret(from + open.length) };
  }
  const segments = segmentsOf(draft, word.from, word.to);
  const [first] = segments;
  if (!first) return null;
  const splice = new Splice();
  let opened = 0;
  for (const segment of segments) {
    const [open, close] = signsOf(text.slice(segment.from, segment.to));
    if (segment === first) opened = open.length;
    splice.insert(segment.from, open);
    splice.insert(segment.to, close);
  }
  const change = splice.change(draft.selection);
  if (!change) return null;
  if (from === to) change.selection = caret(from + opened);
  else if (segments.length === 1) {
    const [start, end] = [first.from + opened, first.to + opened];
    const forward = draft.selection.anchor <= draft.selection.head;
    change.selection = forward ? { anchor: start, head: end } : { anchor: end, head: start };
  }
  return change;
}

function wordAt(text: string, at: number): { from: number; to: number } | null {
  const before = /[\p{L}\p{N}_]*$/u.exec(text.slice(lineStart(text, at), at))?.[0].length ?? 0;
  const after = /^[\p{L}\p{N}_]*/u.exec(text.slice(at, lineEnd(text, at)))?.[0].length ?? 0;
  return before + after > 0 ? { from: at - before, to: at + after } : null;
}

/** What there is to wrap in `from..to`: the content of each line, without the spaces around it. */
function segmentsOf({ outline }: Draft, from: number, to: number): { from: number; to: number }[] {
  const { text } = outline;
  const lines = lineStarts(text, from, to);
  return lines.flatMap((line) => {
    const end = containersEnd(text, line);
    const content = headingAt(text, end)?.text ?? end;
    if (lines.length > 1 && (outline.literalAt(content) || outline.at(content, "table"))) return [];
    const start = Math.max(from, content);
    const source = text.slice(start, Math.min(to, lineEnd(text, line)));
    if (!source.trim()) return [];
    const lead = start + source.length - source.trimStart().length;
    return [{ from: lead, to: lead + source.trim().length }];
  });
}

/** Typing one of these over a selection wraps it; `null` lets the character be typed. */
export function typeOver(draft: Draft, typed: string): Change {
  const { from, to } = range(draft);
  if (from === to || !/^[*_~`]$/.test(typed) || draft.outline.literalAt(from)) return null;
  const sign = typed === "~" ? "~~" : typed;
  return wrap(draft, typed === "`" ? codeSigns : () => [sign, sign]);
}

// Lines

/** Makes the caret's line a heading, or plain text again: at level 0, or when it has that level already. */
export function setHeading({ outline, selection }: Draft, level: number): Change {
  const { text } = outline;
  const at = selection.head;
  if (outline.literalAt(at) || outline.at(at, "table")) return null;
  const sign = "#".repeat(level);
  const splice = new Splice();

  const heading = outline.at(at, "heading");
  const underline = heading && lineStart(text, heading.to);
  if (heading?.node.type === "heading" && underline && underline > heading.from) {
    // Underlined: the line of `=` goes, and the lines before it become one.
    splice.delete(underline - 1, lineEnd(text, underline));
    if (level !== 0 && level !== heading.node.depth) {
      const first = lineStart(text, heading.from);
      splice.insert(containersEnd(text, first), `${sign} `);
      for (const line of lineStarts(text, first, underline).slice(1)) {
        splice.replace(line - 1, containersEnd(text, line), " ");
      }
    }
    return splice.change(selection);
  }

  const start = containersEnd(text, lineStart(text, at));
  const found = headingAt(text, start);
  if (!found) {
    if (level === 0) return null;
    splice.insert(start, `${sign} `);
  } else if (level === 0 || level === found.to - found.from) {
    splice.delete(found.from, found.text);
    // `## Title ##`
    const closing = /(?:^|[ \t]+)#+[ \t]*$/.exec(text.slice(found.text, lineEnd(text, at)));
    if (closing) splice.delete(found.text + closing.index, lineEnd(text, at));
  } else {
    splice.replace(found.from, found.to, sign);
  }
  return splice.change(selection);
}

/** Makes the caret's line plain text: no heading, else no list item. */
export function plainLine(draft: Draft): Change {
  const { heading, list } = formats(draft);
  return heading === 0 && list ? toggleList(draft, list) : setHeading(draft, 0);
}

export type ListKind = "bullets" | "numbers" | "tasks";
const listKind = (marker: Marker): ListKind => (marker.task ? "tasks" : marker.number === null ? "bullets" : "numbers");

/** Makes every line of the selection an item of that kind; when all are, takes their markers off. */
export function toggleList(draft: Draft, kind: ListKind): Change {
  const { outline, selection } = draft;
  const { text } = outline;
  const { from, to } = range(draft);
  const lines = lineStarts(text, from, to).flatMap((line) => {
    const quotes = afterQuotes(text, line);
    const start = quotes + spaces(text, quotes);
    // A blank line is one to write on when the caret is there, else what is between two.
    const between = isBlankFrom(text, quotes) && from !== to;
    if (between || outline.literalAt(start) || outline.at(start, "table")) return [];
    return [{ quotes, start, marker: markerAt(text, start) }];
  });
  const splice = new Splice();
  if (lines.every(({ marker }) => marker && listKind(marker) === kind)) {
    for (const { quotes, marker } of lines) if (marker) splice.delete(quotes, marker.text);
    return splice.change(selection);
  }
  // Numbers start at 1 at each indentation.
  const counters: { indent: number; count: number }[] = [];
  for (const { quotes, start, marker } of lines) {
    const indent = start - quotes;
    while ((counters.at(-1)?.indent ?? 0) > indent) counters.pop();
    let counter = counters.at(-1);
    if (counter?.indent !== indent) {
      counter = { indent, count: 0 };
      counters.push(counter);
    }
    counter.count += 1;
    // A task made a task again keeps its box as it is.
    if (marker && listKind(marker) === kind) continue;
    const sign = { bullets: "- ", numbers: `${counter.count}. `, tasks: "- [ ] " }[kind];
    splice.replace(start, marker ? marker.text : start, sign);
  }
  return splice.change(selection);
}

/** Quotes the lines of the selection, or takes one quote mark off when all have one. */
export function toggleQuote(draft: Draft): Change {
  const { text } = draft.outline;
  const { from, to } = range(draft);
  const lines = lineStarts(text, from, to);
  const quoted = (line: number) => afterQuotes(text, line, 1) > line;
  const all = lines.every((line) => isBlankFrom(text, line) || quoted(line));
  const splice = new Splice();
  for (const line of lines) {
    if (all) splice.delete(line, afterQuotes(text, line, 1));
    else splice.insert(line, isBlankFrom(text, line) ? ">" : "> ");
  }
  return splice.change(draft.selection);
}

/** A new paragraph; in a list a new item, in a quote a new line of it, and out of them on an empty one. */
export function enter(draft: Draft): Change {
  const { outline } = draft;
  const { text } = outline;
  const { from, to } = range(draft);
  const line = lineStart(text, from);
  const literal = outline.literalAt(from);
  if (literal) {
    const inside = afterQuotes(text, line, quotesOver(literal));
    const indent = Math.max(line, Math.min(inside + spaces(text, inside), from));
    return replace(from, to, `\n${continuation(text.slice(line, indent))}`);
  }
  if (outline.at(from, "table")) return replace(from, to, "\n");
  const item = outline.itemAt(from);
  const quote = outline.at(from, "blockquote");
  if (item && item.depth > (quote?.depth ?? -1)) {
    const change = enterItem(draft, item);
    if (change) return change;
  } else if (quote) {
    return enterQuote(draft, quote);
  }
  return replace(from, to, isBlankFrom(text, line) ? "\n" : "\n\n");
}

/** Ends the containers of `prefix` on a line of their own, so that what follows is not part of them. */
const leave = (prefix: string): string => {
  const kept = continuation(prefix).trimEnd();
  return kept ? `${kept}\n${kept} ` : "\n";
};

function enterItem(draft: Draft, item: Span): Change {
  const { outline } = draft;
  const { text } = outline;
  const { from, to } = range(draft);
  const marker = markerAt(text, item.from);
  if (!marker) return null;
  const markerLine = lineStart(text, marker.start);
  const line = lineStart(text, from);
  const before = text.slice(markerLine, marker.start);
  // A box with nothing after it is text to the parser.
  const own = marker.task ? 1 : 0;
  const empty = line === markerLine && outline.children(item).length <= own && isBlankFrom(text, marker.text);
  if (empty) {
    // Nested: one level out. At the top: the list ends.
    const parent = item.parent?.parent;
    const outer = parent?.node.type === "listItem" ? markerAt(text, parent.from) : null;
    const left = outer
      ? continuation(text.slice(lineStart(text, outer.start), outer.start)) + nextMarker(outer)
      : leave(before);
    return replace(line, lineEnd(text, line), left);
  }
  // The caret never splits a marker.
  const at = line === markerLine ? Math.max(from, marker.text) : from;
  return replace(at, Math.max(to, at), `\n${continuation(before)}${nextMarker(marker)}`);
}

function enterQuote(draft: Draft, quote: Span): Change {
  const { text } = draft.outline;
  const { from, to } = range(draft);
  const line = lineStart(text, from);
  const end = containersEnd(text, line);
  const prefix = text.slice(line, Math.min(end, from));
  if (isBlankFrom(text, end) && line === lineStart(text, to)) {
    return replace(line, lineEnd(text, line), leave(prefix.slice(0, Math.max(0, prefix.lastIndexOf(">")))));
  }
  let next = continuation(prefix);
  if (!next.includes(">")) {
    // A lazy line: what the first line of the quote has.
    const first = lineStart(text, quote.from);
    next = continuation(text.slice(first, containersEnd(text, first)));
  }
  return replace(from, to, `\n${next}${next.endsWith(">") ? " " : ""}`);
}

/** A line break in the same paragraph, written so that it is seen in the source. */
export function breakLine(draft: Draft): Change {
  const { outline } = draft;
  const { text } = outline;
  const { from, to } = range(draft);
  if (outline.literalAt(from)) return enter(draft);
  if (outline.at(from, "table")) return replace(from, to, "<br>");
  if (outline.at(from, "heading")) return null;
  const line = lineStart(text, from);
  return replace(from, to, `\\\n${continuation(text.slice(line, Math.min(containersEnd(text, line), from)))}`);
}

/** Tab: moves an item under the one above, or indents code. Elsewhere the key goes to the next control. */
export function indent(draft: Draft, outdent: boolean): KeyChange {
  const { from } = range(draft);
  const code = draft.outline.at(from, "code");
  if (code) return indentCode(draft, code, outdent);
  const item = draft.outline.itemAt(from);
  return item ? indentItems(draft, item, outdent) : "pass";
}

function indentCode(draft: Draft, code: Span, outdent: boolean): Change {
  const { text } = draft.outline;
  const { from, to } = range(draft);
  const quotes = quotesOver(code);
  const first = lineStart(text, code.from);
  const last = lineStart(text, text[code.to - 1] === "\n" ? code.to - 1 : code.to);
  const firstText = afterQuotes(text, first, quotes);
  const base = spaces(text, firstText);
  const fenced = /^[ \t]*(```|~~~)/.test(text.slice(firstText));
  const splice = new Splice();
  for (const line of lineStarts(text, from, to)) {
    if (line < first || line > last || (fenced && (line === first || line === last))) continue;
    const start = afterQuotes(text, line, quotes);
    if (isBlankFrom(text, start)) continue;
    if (!outdent) {
      splice.insert(start, "    ");
      continue;
    }
    const lead = text.slice(start, start + spaces(text, start)).slice(base);
    splice.delete(start + base, start + base + (/^(?:\t| {1,4})/.exec(lead)?.[0].length ?? 0));
  }
  return splice.change(draft.selection);
}

/** Moves the items of the selection, and what they hold, by the width of the marker they go under. */
function indentItems(draft: Draft, item: Span, outdent: boolean): Change {
  const { outline, selection } = draft;
  const { text } = outline;
  const { to } = range(draft);
  const list = item.parent;
  const marker = markerAt(text, item.from);
  if (!list || !marker) return null;
  const siblings = outline.children(list);
  const index = siblings.indexOf(item);
  const quotes = quotesOver(list);
  const column = (at: number) => at - afterQuotes(text, lineStart(text, at), quotes);

  let width: number;
  if (outdent) {
    const outer = list.parent?.node.type === "listItem" ? markerAt(text, list.parent.from) : null;
    if (!outer) return null;
    width = column(marker.start) - column(outer.start);
  } else {
    const above = siblings[index - 1];
    const under = above && markerAt(text, above.from);
    if (!under) return null;
    width = under.content - under.start;
  }

  const last = siblings.filter((sibling, i) => i === index || (i > index && sibling.from <= to)).at(-1) ?? item;
  const splice = new Splice();
  for (const line of lineStarts(text, item.from, last.to)) {
    const start = afterQuotes(text, line, quotes);
    if (isBlankFrom(text, start)) continue;
    if (outdent) splice.delete(start, start + Math.min(width, /^ */.exec(text.slice(start))?.[0].length ?? 0));
    else splice.insert(start, " ".repeat(width));
  }
  return splice.change(selection);
}

/** Flips the box of the item at `at`: one character, the selection stays. */
export function toggleTask({ outline, selection }: Draft, at: number): Change {
  const item = outline.at(at, "listItem");
  const task = item && markerAt(outline.text, item.from)?.task;
  if (!task) return null;
  return { edits: [{ from: task.at + 1, to: task.at + 2, insert: task.checked ? " " : "x" }], selection };
}

// Links

/** An address typed or pasted, complete: `https://` for a bare host, `mailto:` for an e-mail; `null` if it would not open. */
export function completeAddress(input: string): string | null {
  const address = input.trim();
  if (!address || /\s/.test(address)) return null;
  if (address.startsWith("#")) return address.length > 1 ? address : null;
  // `localhost:8080` has a port, not a scheme.
  if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(address)) {
    if (/^https?:(?!\/\/)/i.test(address) || /^mailto:$/i.test(address)) return null;
    const { kind } = classifyLink(address);
    return kind === "web" || kind === "mail" ? address : null;
  }
  const authority = address.split(/[/?#]/)[0] ?? "";
  if (authority.includes("@") && !address.includes("/")) return `mailto:${address}`;
  const host = authority.slice(authority.lastIndexOf("@") + 1).split(":")[0] ?? "";
  return /^localhost$/i.test(host) || /^[^.].*\.(?:.*[^.])$/.test(host) ? `https://${address}` : null;
}

/** The link the selection is in, with its text and address; `null` when there is none to change. */
export function linkAt(draft: Draft): { span: Span; url: string } | null {
  const { from, to } = range(draft);
  const span = draft.outline.over(from, to, "link");
  return span?.node.type === "link" ? { span, url: span.node.url } : null;
}

/** Changes the address of the link here, or makes one of the selection, or of `label`. */
export function setLink(draft: Draft, address: string, label = ""): Change {
  const { outline, selection } = draft;
  const { from, to } = range(draft);
  if (outline.literalAt(from)) return null;
  const url = address.replace(/[ ()<>\\`]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  const link = linkAt(draft);
  const place = link && destinationOf(outline, link.span);
  if (place) {
    const splice = new Splice();
    splice.replace(place.from, place.to, url);
    return splice.change(selection);
  }
  if (from === to) {
    const shown = (label.trim() ? label : url).replace(/[[\]\\]/g, "\\$&").replaceAll("\n", " ");
    return replace(from, to, `[${shown}](${url})`);
  }
  const edits = [
    { from, to: from, insert: "[" },
    { from: to, to, insert: `](${url})` },
  ];
  return { edits, selection: caret(to + url.length + 4) };
}

/** Keeps the text of the link here, without its address. */
export function removeLink(draft: Draft): Change {
  const link = linkAt(draft);
  if (!link) return null;
  const { span } = link;
  const children = draft.outline.children(span);
  const splice = new Splice();
  splice.delete(span.from, children[0]?.from ?? span.to);
  if (children.length > 0) splice.delete(children.at(-1)?.to ?? span.to, span.to);
  return splice.change(draft.selection);
}

/** The address of `[text](address "title")` in the source; none for `<address>` and bare ones. */
function destinationOf(outline: Outline, link: Span): { from: number; to: number } | null {
  const after = outline.children(link).at(-1)?.to ?? link.from + 1;
  const found = /^[^\]]*\]\(\s*/.exec(outline.text.slice(after, link.to));
  if (!found) return null;
  const from = after + found[0].length;
  const rest = outline.text.slice(from, link.to);
  const length = /^(?:<[^>]*>|[^\s)]*)/.exec(rest)?.[0].length ?? 0;
  return { from, to: from + length };
}

export interface Formats extends Record<Mark, boolean> {
  link: boolean;
  /** 0 for none. */
  heading: number;
  list: ListKind | null;
  quote: boolean;
}

/** What the whole selection already is. */
export function formats(draft: Draft): Formats {
  const { from, to } = range(draft);
  const { outline } = draft;
  const over = (...kinds: Kind[]) => outline.over(from, to, ...kinds);
  const heading = over("heading")?.node;
  const item = over("listItem");
  const marker = item && markerAt(outline.text, item.from);
  return {
    bold: over("strong") !== null,
    italic: over("emphasis") !== null,
    code: over("inlineCode") !== null,
    strike: over("delete") !== null,
    link: over("link") !== null,
    heading: heading?.type === "heading" ? heading.depth : 0,
    list: marker ? listKind(marker) : null,
    quote: over("blockquote") !== null,
  };
}
