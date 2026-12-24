/**
 * Keeps the nodes of one drawn text. A new text redraws the parts that
 * changed: the others keep their nodes, and with them the selection, the focus
 * and the scroll of a wide block. What is far down a long text follows when
 * the page has nothing better to do.
 */
import { Document, normalise, type Part } from "./document.ts";
import { highlight, paint } from "./highlight.ts";
import { type Drawing, drawNotes, drawPart } from "./render.ts";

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

  constructor(host: HTMLElement) {
    this.host = host;
  }

  show(text: string, drawing: Drawing): void {
    const kept = new Map<string, HTMLElement[][]>();
    if (this.drawing?.t === drawing.t && this.drawing.paths === drawing.paths) {
      for (const { key, nodes } of this.slots) {
        if (nodes) kept.set(key, [...(kept.get(key) ?? []), nodes]);
      }
    } else {
      this.notes = { key: "", node: null };
    }
    this.drawing = drawing;
    const doc = new Document(normalise(text), this.doc);
    this.doc = doc;

    const facts = factsKey(doc);
    this.slots = doc.parts.map((part) => {
      const key = `${part.source.includes("[") ? facts : ""}\n${doc.key(part)}`;
      return { part, key, nodes: kept.get(key)?.shift() ?? null };
    });
    let budget = AT_ONCE;
    for (const slot of this.slots) {
      if (slot.nodes) continue;
      if (budget <= 0) break;
      budget -= slot.part.source.length;
      slot.nodes = drawPart(doc, slot.part, drawing);
    }
    if (this.notes.key !== facts) this.notes = { key: facts, node: drawNotes(doc, drawing) };
    this.place();
    this.later();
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

/** What the drawing of a part with brackets depends on in the other parts. */
export function factsKey(doc: Document): string {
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
