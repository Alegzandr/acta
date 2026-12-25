/**
 * Live preview: the blocks the selection touches show their source, the others
 * are drawn as in reading. Drawn blocks come from a state field, since they
 * decide the height of the text; the look of the source only for what is on
 * screen, from a plugin.
 */
import {
  type EditorState,
  type Extension,
  Facet,
  type Range,
  StateEffect,
  StateField,
  type Transaction,
} from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";
import { Document } from "../markdown/document.ts";
import { highlight, languageOf, type Run } from "../markdown/highlight.ts";
import { align } from "../markdown/origins.ts";
import { loadPictures } from "../markdown/pictures.ts";
import { type Drawing, drawNodes, drawPart, type Origins } from "../markdown/render.ts";
import { colour, surroundings } from "../markdown/surface.ts";
import { type Block, cut, extent, type Gap, gapAbove, hasUndrawn, isUndrawn } from "./blocks.ts";
import type { Draft } from "./commands.ts";
import { isBlankFrom, lineEnd, markerAt } from "./lines.ts";
import { Outline } from "./outline.ts";
import { isMono, sourceStyles } from "./source.ts";

interface Config {
  drawing: Omit<Drawing, "origins">;
  /** Shows the source of everything. */
  source: boolean;
}

export const config = Facet.define<Config, Config>({
  combine: ([first]) => first ?? { drawing: { t: (key) => key, paths: false }, source: false },
});

export const draftOf = (state: EditorState): Draft => ({
  outline: state.field(live).outline,
  selection: { anchor: state.selection.main.anchor, head: state.selection.main.head },
});

// What is drawn

interface Drawn {
  origins: Origins;
  /** Where the block starts in the source its origins speak of. */
  base: number;
}
/** What each drawn block on screen was made from. */
const drawn = new WeakMap<Element, Drawn>();

class DrawnBlock extends WidgetType {
  private readonly key: string;
  private readonly gap: Gap;
  private readonly level: number;
  private readonly source: string;
  private readonly drawing: Config["drawing"];
  private readonly draw: (drawing: Drawing) => { nodes: HTMLElement[]; base: number };

  constructor(
    drawing: Config["drawing"],
    gap: Gap,
    level: number,
    key: string,
    source: string,
    draw: DrawnBlock["draw"],
  ) {
    super();
    this.drawing = drawing;
    this.gap = gap;
    this.level = level;
    this.key = `${gap} ${level} ${key}`;
    this.source = source;
    this.draw = draw;
  }

  override eq(other: DrawnBlock): boolean {
    return other.key === this.key;
  }

  override get estimatedHeight(): number {
    let lines = 0;
    for (const line of this.source.split("\n")) lines += Math.max(1, Math.ceil(line.length / 90));
    return lines * 24 + 12;
  }

  override toDOM(): HTMLElement {
    const block = document.createElement("div");
    block.className = "ed-block a-prose md";
    block.dataset.gap = this.gap;
    block.style.setProperty("--level", String(this.level));
    const origins: Origins = new WeakMap();
    const { files, t } = this.drawing;
    const { nodes, base } = this.draw({ ...this.drawing, origins });
    block.append(...nodes);
    if (files) loadPictures(block, files, t);
    drawn.set(block, { origins, base });
    colour(block);
    return block;
  }

  /** The keys and the buttons inside are the page's; a press puts the caret. */
  override ignoreEvent(event: Event): boolean {
    return event.type !== "mousedown" || (event.target instanceof Element && event.target.closest("button") !== null);
  }
}

/** The drawn block at an event, and where it starts in the text. */
function drawnAt(view: EditorView, target: EventTarget | null) {
  const dom = target instanceof Element ? target.closest(".ed-block") : null;
  const made = dom && drawn.get(dom);
  if (!dom || !made) return null;
  const { text } = view.state.field(live).outline;
  let from = view.posAtDOM(dom);
  // It covers the blank lines around it too.
  while (from < text.length && isBlankFrom(text, from)) from = lineEnd(text, from) + 1;
  return { dom, from, ...made };
}

/** Where the text of a drawn block under the pointer is in the source; `null` outside of one. */
export function sourceAt(view: EditorView, event: MouseEvent): number | null {
  const block = drawnAt(view, event.target);
  if (!block) return null;
  const { text } = view.state.field(live).outline;
  const caret = document.caretPositionFromPoint(event.clientX, event.clientY);
  let node: Node | null = caret && block.dom.contains(caret.offsetNode) ? caret.offsetNode : null;
  if (!node || !caret) return block.from;
  const before = document.createRange();
  while (node && node !== block.dom) {
    const origin = block.origins.get(node);
    if (origin) {
      const from = block.from + origin.from - block.base;
      before.setStart(node, 0);
      before.setEnd(caret.offsetNode, caret.offset);
      return from + align(before.toString(), text.slice(from, block.from + origin.to - block.base));
    }
    node = node.parentNode;
  }
  return block.from;
}

/** The task box under the pointer, as where it is in the source. */
export function boxAt(view: EditorView, event: MouseEvent): number | null {
  const block = drawnAt(view, event.target);
  const box = event.target instanceof Element ? event.target.closest(".md-check") : null;
  const origin = block && box && block.origins.get(box);
  return origin ? block.from + origin.from - block.base : null;
}

// Which blocks are drawn

interface Piece {
  from: number;
  to: number;
  block: DrawnBlock | null;
}

export class Live {
  readonly outline: Outline;
  readonly decorations: DecorationSet;
  /** Everything shows its source, spaced as it is written. */
  readonly source: boolean;
  private readonly doc: EditorState["doc"];
  private readonly from: number;
  private readonly to: number;
  private readonly head: number;
  private readonly cuts: Map<number, Block[]>;

  constructor(state: EditorState, previous?: Live) {
    const same = previous?.doc === state.doc;
    this.doc = state.doc;
    this.outline = same
      ? previous.outline
      : new Outline(new Document(state.doc.toString(), previous?.outline.document));
    this.cuts = same ? previous.cuts : new Map();
    const { drawing, source } = state.facet(config);
    const { from, to, head } = state.selection.main;
    this.source = source;
    this.from = from;
    this.to = to;
    this.head = state.doc.lineAt(head).from;
    this.decorations = source ? Decoration.none : this.drawn(drawing);
  }
  /** The blocks of a part. */
  blocks(part: number): Block[] {
    let blocks = this.cuts.get(part);
    if (!blocks) {
      blocks = cut(this.outline, part);
      this.cuts.set(part, blocks);
    }
    return blocks;
  }

  /** Whether some of a part shows its source. */
  opened(index: number): boolean {
    const { document } = this.outline;
    const part = document.parts[index];
    const all = part && extent(part);
    if (!part || !all) return false;
    return this.source || this.touched(all) || hasUndrawn(document, part);
  }

  /** Whether a block shows its source. */
  shows(block: Block): boolean {
    return this.source || this.touched(block) || isUndrawn(block.kind);
  }

  /** Whether a blank line between two blocks takes no room: always, but where the caret is. */
  hides(line: number): boolean {
    return !this.source && line !== this.head;
  }

  /** What the caret moves over as one: the block that shows its source at `at`, or a blank line. */
  around(at: number): { from: number; to: number } {
    const part = this.outline.partAt(at);
    const block = this.blocks(part).find(({ from, to }) => from <= at && at <= to);
    const { text } = this.outline;
    return block ?? { from: text.lastIndexOf("\n", at - 1) + 1, to: lineEnd(text, at) };
  }

  /** The block after or before `at`. */
  next(at: number, forward: boolean): Block | null {
    const { parts } = this.outline.document;
    const step = forward ? 1 : -1;
    for (let part = this.outline.partAt(at); part >= 0 && part < parts.length; part += step) {
      const blocks = this.blocks(part);
      const found = forward ? blocks.find(({ from }) => from > at) : blocks.findLast(({ to }) => to < at);
      if (found) return found;
    }
    return null;
  }

  private touched({ from, to }: { from: number; to: number }): boolean {
    return from <= this.to && to >= this.from;
  }

  private drawn(drawing: Config["drawing"]): DecorationSet {
    const { document } = this.outline;
    const around = surroundings(document, drawing.files);
    const pieces: Piece[] = [];
    document.parts.forEach((part, index) => {
      const all = extent(part);
      if (!all) return;
      const links = around(part);
      if (!this.opened(index)) {
        const block = new DrawnBlock(
          drawing,
          gapAbove(document, index),
          0,
          document.key(part) + links,
          part.source,
          (look) => ({
            nodes: drawPart(document, part, look),
            base: all.from - part.from,
          }),
        );
        pieces.push({ ...all, block });
      } else if (this.from <= all.from && this.to >= all.to) {
        // All of it shows: nothing to cut.
        pieces.push({ ...all, block: null });
      } else {
        for (const block of this.blocks(index)) {
          const { from, to, nodes, level, gap } = block;
          const source = part.source.slice(from - part.from, to - part.from);
          const [node] = nodes;
          const list = node?.type === "list" ? `${node.start} ${node.spread}` : "";
          const draw = (look: Drawing) => ({
            nodes: drawNodes(document, part, nodes, look),
            base: from - part.from,
          });
          const shown = this.shows(block)
            ? null
            : new DrawnBlock(drawing, gap, level, `${list}\n${source}${links}`, source, draw);
          pieces.push({ from, to, block: shown });
        }
      }
    });
    return Decoration.set(this.joined(pieces));
  }

  /** The drawn pieces as ranges, with the blank lines around them; all but the one with the caret. */
  private joined(pieces: Piece[]): Range<Decoration>[] {
    const { text } = this.outline;
    const ranges: Range<Decoration>[] = [];
    let start = this.head < (pieces[0]?.from ?? 0) ? lineEnd(text, this.head) + 1 : 0;
    pieces.forEach((piece, i) => {
      const next = pieces[i + 1];
      const after = next ? next.from - 1 : text.length;
      let to = piece.to;
      const caret = this.head > piece.to && this.head <= after;
      if (piece.block) {
        to = caret ? this.head - 1 : after;
        ranges.push(Decoration.replace({ widget: piece.block, block: true }).range(start, to));
      }
      // What this one leaves is for the next, if it is drawn too.
      start = caret ? lineEnd(text, this.head) + 1 : to + 1;
    });
    return ranges;
  }
}

export const live = StateField.define<Live>({
  create: (state) => new Live(state),
  update(value: Live, tr: Transaction) {
    const changed = tr.docChanged || tr.selection || tr.startState.facet(config) !== tr.state.facet(config);
    return changed ? new Live(tr.state, value) : value;
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
});

// How the source looks

const coloured = StateEffect.define<null>();
const MARKS = new Map<string, Decoration>();
const mark = (name: string): Decoration => {
  let decoration = MARKS.get(name);
  if (!decoration) {
    const role = name.startsWith("k-") ? { attributes: { "data-k": name.slice(2) } } : { class: `ed-${name}` };
    decoration = Decoration.mark(role);
    MARKS.set(name, decoration);
  }
  return decoration;
};
/** A link of the source, which says how to open it. */
const hinted = (hint: string) => Decoration.mark({ class: "ed-link", attributes: { "data-tip": hint } });
const hiddenIndent = Decoration.replace({});
const hiddenLine = Decoration.line({ class: "ed-blank" });

class Look {
  decorations: DecorationSet = Decoration.none;
  /** The spaces not drawn: the caret passes over them. */
  hidden: DecorationSet = Decoration.none;
  private readonly view: EditorView;
  private runs: { code: string; language: string; runs: Run[] } | null = null;
  private asked = "";
  private gone = false;

  constructor(view: EditorView) {
    this.view = view;
    this.build();
  }

  update(update: ViewUpdate): void {
    const asked = update.transactions.some((tr) => tr.effects.some((effect) => effect.is(coloured)));
    if (update.docChanged || update.selectionSet || update.viewportChanged || asked || changedConfig(update)) {
      this.build();
    }
  }

  destroy(): void {
    this.gone = true;
  }

  private build(): void {
    const { state, viewport } = this.view;
    const shown = state.field(live);
    const { outline } = shown;
    const { parts } = outline.document;
    const ranges: Range<Decoration>[] = [];
    const hidden: Range<Decoration>[] = [];
    const blankLines = (from: number, to: number) => {
      for (let at = from; at <= to; at = lineEnd(outline.text, at) + 1) {
        if (shown.hides(at)) ranges.push(hiddenLine.range(at));
        if (at === outline.text.length) break;
      }
    };
    for (let i = outline.partAt(viewport.from); i < parts.length; i++) {
      const part = parts[i];
      if (!part || part.from > viewport.to) break;
      let at = part.from;
      const end = parts[i + 1] ? part.from + part.source.length - 1 : outline.text.length;
      if (shown.opened(i)) {
        for (const block of shown.blocks(i)) {
          if (block.from > at) blankLines(at, block.from - 1);
          at = block.to + 1;
          if (shown.shows(block) && block.to >= viewport.from && block.from <= viewport.to) {
            this.block(shown, block, ranges, hidden);
          }
        }
        if (at <= end) blankLines(at, end);
      }
    }
    this.decorations = Decoration.set(ranges, true);
    this.hidden = Decoration.set(hidden, true);
  }

  private block(shown: Live, block: Block, ranges: Range<Decoration>[], hidden: Range<Decoration>[]): void {
    const { doc } = this.view.state;
    const { text } = shown.outline;
    const { viewport } = this.view;
    const node = block.nodes[0];
    const item = block.kind === "listItem";
    const marker = item ? markerAt(text, block.from) : null;
    const names = ["ed-source"];
    if (isMono(block.kind)) names.push("ed-mono");
    if (isMono(block.kind) && block.kind !== "table") names.push("ed-literal");
    if (block.kind === "blockquote") names.push("ed-quote");
    if (node?.type === "heading") names.push("ed-heading", `ed-h${node.depth}`);
    const level = block.level + (item ? 1 : 0);

    let line = doc.lineAt(Math.max(block.from, viewport.from));
    while (true) {
      const first = line.from === block.from;
      const last = line.to >= block.to;
      const attributes: Record<string, string> = { style: `--level:${level}` };
      if (first) attributes["data-gap"] = shown.source ? "none" : block.gap;
      const ends = `${first ? " ed-first" : ""}${last ? " ed-last" : ""}`;
      ranges.push(Decoration.line({ class: names.join(" ") + ends, attributes }).range(line.from));
      const indent = /^[ \t]*/.exec(line.text)?.[0].length ?? 0;
      const own = marker ? (first ? indent : marker.content - block.from) : block.column;
      const skipped = Math.min(indent, own);
      if (skipped > 0 && skipped < line.length) {
        ranges.push(hiddenIndent.range(line.from, line.from + skipped));
        hidden.push(hiddenIndent.range(line.from, line.from + skipped));
      }
      if (last || line.to >= viewport.to) break;
      line = doc.line(line.number + 1);
    }

    const { hint } = this.view.state.facet(config).drawing;
    for (const { from, to, style } of sourceStyles(shown.outline, block)) {
      if (to < viewport.from || from > viewport.to) continue;
      const look = style === "link" && hint ? hinted(hint) : mark(style);
      ranges.push(look.range(from, to));
    }
    if (node?.type === "code") this.colour(text, block, node.value, languageOf(node.lang), ranges);
  }

  /** The colours of a code block: they come a little later, and the last ones stay until then. */
  private colour(text: string, block: Block, code: string, language: string | null, ranges: Range<Decoration>[]): void {
    if (!language) return;
    const start = lineEnd(text, block.from) + 1;
    // One in a list has its indentation between: it stays plain while it is edited.
    if (!text.startsWith(code, start)) return;
    if (this.runs?.language === language) {
      for (const { from, to, role } of this.runs.runs) {
        if (to <= code.length) ranges.push(mark(`k-${role}`).range(start + from, start + to));
      }
      if (this.runs.code === code) return;
    }
    const asked = `${language}\n${code}`;
    if (this.asked === asked) return;
    this.asked = asked;
    void highlight(code, language).then((runs) => {
      if (this.gone || this.asked !== asked) return;
      this.runs = { code, language, runs };
      this.view.dispatch({ effects: coloured.of(null) });
    });
  }
}

const changedConfig = (update: ViewUpdate): boolean => update.startState.facet(config) !== update.state.facet(config);

const look = ViewPlugin.fromClass(Look, {
  decorations: (plugin) => plugin.decorations,
  provide: (plugin) => EditorView.atomicRanges.of((view) => view.plugin(plugin)?.hidden ?? Decoration.none),
});

export const livePreview: Extension = [live, look];
