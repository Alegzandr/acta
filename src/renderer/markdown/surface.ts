/**
 * Keeps the nodes of one drawn text. A new text redraws the parts that
 * changed: the others keep their nodes, and with them the selection, the focus
 * and the scroll of a wide block. What is far down a long text follows when
 * the page has nothing better to do.
 */
import { lineOfTask, type Tick, tickAt } from "../../core/tasks.ts";
import { Document, LEADS_INSIDE, normalise, type Part } from "./document.ts";
import { highlight, paint } from "./highlight.ts";
import { loadPictures } from "./pictures.ts";
import { type Drawing, drawNotes, drawPart, filesNamed, type Origin, type Origins } from "./render.ts";

/** What is drawn at once: more than a window of text. */
const AT_ONCE = 12 * 1024;

interface Slot {
  part: Part;
  key: string;
  /** `null` until drawn. */
  nodes: HTMLElement[] | null;
}

export class Surface {
  private readonly host: HTMLElement;
  private doc: Document | undefined;
  private drawing: Drawing | undefined;
  private slots: Slot[] = [];
  private notes: { key: string; node: HTMLElement | null } = { key: "", node: null };
  private idle = 0;
  private readonly origins: Origins = new WeakMap();

  constructor(host: HTMLElement) {
    this.host = host;
  }

  /** The text as drawn: what the offsets below point into. */
  get text(): string {
    return this.doc?.text ?? "";
  }

  get document(): Document | undefined {
    return this.doc;
  }

  show(text: string, look: Omit<Drawing, "origins">): void {
    const drawing = { ...look, origins: this.origins };
    const { activeElement } = this.host.ownerDocument;
    const focused = activeElement?.matches(".md-check") && this.host.contains(activeElement) ? activeElement : null;
    const task = focused && this.tick(focused as HTMLElement);
    const kept = new Map<string, HTMLElement[][]>();
    const { drawing: last } = this;
    if (
      last?.t === drawing.t &&
      last.paths === drawing.paths &&
      last.ticks === drawing.ticks &&
      last.keys === drawing.keys
    ) {
      for (const { key, nodes } of this.slots) {
        if (nodes) kept.set(key, [...(kept.get(key) ?? []), nodes]);
      }
    } else {
      this.notes = { key: "", node: null };
    }
    this.drawing = drawing;
    const doc = new Document(normalise(text), this.doc);
    this.doc = doc;

    const around = surroundings(doc, drawing.files, drawing.named);
    this.slots = doc.parts.map((part) => {
      const key = `${around(part)}\n${doc.key(part)}`;
      return { part, key, nodes: kept.get(key)?.shift() ?? null };
    });
    let budget = AT_ONCE;
    for (const slot of this.slots) {
      if (slot.nodes) continue;
      if (budget <= 0) break;
      budget -= slot.part.source.length;
      slot.nodes = drawPart(doc, slot.part, drawing);
    }
    const notes = [...doc.facts.notes.values()].map(({ part, cited }) => `${cited} ${around(part)}`).join("\n");
    if (this.notes.key !== notes) this.notes = { key: notes, node: drawNotes(doc, drawing) };
    this.place();
    // The keyboard stays on that task, never goes to another: its box may be drawn again, or its nodes used for a part that reads the same.
    if (focused) {
      const box = task && this.boxOf(task);
      if (!box) (focused as HTMLElement).blur();
      else if (box !== this.host.ownerDocument.activeElement) box.focus({ preventScroll: true });
    }
    this.later();
  }

  /** Where `node` was drawn from in the text, or the closest thing around it that says. */
  origin(node: Node): (Origin & { node: Node }) | null {
    const base = this.partOf(node)?.from ?? 0;
    for (let at: Node | null = node; at && at !== this.host; at = at.parentNode) {
      const origin = this.origins.get(at);
      if (origin) return { node: at, from: base + origin.from, to: base + origin.to };
    }
    return null;
  }

  /** What a click on a box asks for: the line as it was drawn, which the stored text may have left. */
  tick(box: HTMLElement): Tick | null {
    const origin = box.hasAttribute("aria-disabled") ? null : this.origin(box);
    if (!origin) return null;
    const line = this.text.slice(0, origin.from).split("\n").length - 1;
    return tickAt(this.text, line, box.getAttribute("aria-checked") !== "true");
  }

  /** The box of a task of an earlier text, where it is now. */
  private boxOf(task: Tick): HTMLElement | undefined {
    const line = lineOfTask(this.text, task);
    if (line === null) return;
    const lines = this.text.split("\n");
    const from = lines.slice(0, line).reduce((sum, { length }) => sum + length + 1, 0);
    const to = from + (lines[line]?.length ?? 0);
    const slot = this.slots.findLast(({ part }) => part.from <= from);
    return [...(slot?.nodes ?? []), ...(this.notes.node ? [this.notes.node] : [])]
      .flatMap((node) => [...node.querySelectorAll<HTMLElement>(".md-check")])
      .find((box) => {
        const at = this.origin(box)?.from ?? -1;
        return from <= at && at <= to;
      });
  }

  /** Follows a link inside the text: to a heading, to a footnote, and back. */
  goTo({ dataset: { anchor, note, back } }: HTMLElement): void {
    // The place to go to is right once all that is before it is there.
    this.drawAll();
    if (anchor !== undefined) this.goToHeading(anchor);
    else show(this.noteItem(note, back), "nearest");
  }

  goToHeading(slug: string): void {
    this.drawAll();
    const target = this.heading(slug);
    if (target) target.tabIndex = -1;
    show(target, "start");
  }

  private heading(slug: string): HTMLElement | null {
    const at = this.doc?.headingsByName.get(slug);
    if (at === undefined) return null;
    const slot = this.slots.findLast(({ part }) => part.from <= at);
    const headings = slot?.nodes?.flatMap((node) => [
      node,
      ...node.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6"),
    ]);
    const found = headings?.find((node) => this.origins.get(node)?.from === at - (slot?.part.from ?? 0));
    return found ?? null;
  }

  private noteItem(note: string | undefined, back: string | undefined): HTMLElement | null {
    if (note === undefined) return this.host.querySelector(`[data-note="${back}"]`);
    return this.notes.node?.querySelector(`:scope > ol > li:nth-child(${note})`) ?? null;
  }

  private partOf(node: Node): Part | undefined {
    if (this.notes.node?.contains(node)) {
      const items = [...(this.notes.node.firstElementChild?.children ?? [])];
      const index = items.findIndex((item) => item.contains(node));
      return [...(this.doc?.facts.notes.values() ?? [])][index]?.part;
    }
    return this.slots.find(({ nodes }) => nodes?.some((one) => one.contains(node)))?.part;
  }

  private drawAll(): void {
    const { doc, drawing } = this;
    if (!doc || !drawing || this.slots.every(({ nodes }) => nodes)) return;
    for (const slot of this.slots) slot.nodes ??= drawPart(doc, slot.part, drawing);
    this.place();
  }

  destroy(): void {
    cancelIdleCallback(this.idle);
  }

  private place(): void {
    const nodes: Node[] = this.slots.flatMap((slot) => slot.nodes ?? []);
    if (this.notes.node) nodes.push(this.notes.node);
    const wanted = new Set(nodes);
    for (const child of [...this.host.childNodes]) if (!wanted.has(child)) child.remove();
    let next = this.host.firstChild;
    for (const node of nodes) {
      if (node === next) next = next.nextSibling;
      else this.host.insertBefore(node, next);
    }
    const { files, t } = this.drawing ?? {};
    if (files && t) loadPictures(this.host, files, t);
    for (const node of nodes) if (node instanceof Element) colour(node);
  }

  private later(): void {
    cancelIdleCallback(this.idle);
    if (this.slots.every((slot) => slot.nodes)) return;
    this.idle = requestIdleCallback((deadline) => {
      const { doc, drawing } = this;
      if (!doc || !drawing) return;
      for (const slot of this.slots) {
        if (slot.nodes) continue;
        slot.nodes = drawPart(doc, slot.part, drawing);
        if (deadline.timeRemaining() < 4) break;
      }
      this.place();
      this.later();
    });
  }
}

function show(target: HTMLElement | null, block: "nearest" | "start"): void {
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block });
}

/** What the drawing of a part depends on beside its source: the other parts, the attached files, and those of the folders. */
export function surroundings(doc: Document, files: Drawing["files"], named?: Drawing["named"]): (part: Part) => string {
  const facts = factsKey(doc);
  const headings = doc.anchors.size > 0 ? JSON.stringify([...doc.anchors.keys()]) : "";
  const images = (source: string) =>
    JSON.stringify(
      filesNamed(source).map((id) => {
        const file = files?.get(id);
        return file ? [id, file.hash, file.name, file.kind] : [id, file === null];
      }),
    );
  const leading = [...(named ?? [])];
  /** Those of the text itself, and of the definitions its links may use. */
  const paths = (source: string) =>
    leading.length === 0
      ? ""
      : JSON.stringify(leading.filter(([text]) => source.includes(text)).map(([text, { path }]) => [text, path]));
  return ({ source }) => {
    if (!source.includes("[")) return paths(source);
    const inside = facts || LEADS_INSIDE.test(source) ? headings : "";
    return `${facts}${inside}${files && source.includes("![") ? images(source + facts) : ""}${paths(source + facts)}`;
  };
}

/** Definitions and notes, by which a part with brackets may draw differently. */
function factsKey(doc: Document): string {
  const { definitions, notes } = doc.facts;
  if (definitions.size === 0 && notes.size === 0) return "";
  return JSON.stringify([
    [...definitions.values()].map(({ identifier, url }) => [identifier, url]),
    [...notes].map(([id, { definition, part }]) => [
      id,
      part.source.slice(definition.position?.start.offset, definition.position?.end.offset),
    ]),
  ]);
}

const waiting = new Set<HTMLElement>();
let colouring = false;
/** A block below the window is coloured before it is reached. */
const NEAR = "600px";
let near: IntersectionObserver | null = null;

function watch(): IntersectionObserver {
  const options: IntersectionObserverInit & { scrollMargin: string } = { rootMargin: NEAR, scrollMargin: NEAR };
  return new IntersectionObserver((seen, observer) => {
    for (const { isIntersecting, target } of seen) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      waiting.add(target as HTMLElement);
    }
    if (!colouring && waiting.size > 0) void colourWaiting();
  }, options);
}

/**
 * Colours the code blocks in `root` once they come near the window, one at a
 * time, when the page is idle: each one makes the browser lay the text out
 * again, and a long document holds hundreds.
 */
export function colour(root: Element): void {
  for (const code of root.querySelectorAll<HTMLElement>("code[data-language]")) {
    near ??= watch();
    near.observe(code);
  }
}

async function colourWaiting(): Promise<void> {
  colouring = true;
  for (const code of waiting) {
    waiting.delete(code);
    await new Promise((resolve) => requestIdleCallback(resolve));
    if (!code.isConnected) {
      // It may come back.
      near?.observe(code);
      continue;
    }
    const text = code.textContent;
    const runs = await highlight(text, code.dataset.language ?? "").catch(() => []);
    delete code.dataset.language;
    if (runs.length > 0) paint(code, text, runs);
  }
  colouring = false;
}
