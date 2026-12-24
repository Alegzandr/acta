/**
 * Draws Markdown as plain DOM nodes: no HTML is ever parsed, every string goes
 * in as text. The look is the design's (`.a-prose`) and `markdown.css`; what a
 * click does is read from `data-*` attributes by the surface around it.
 */
import type { Blockquote, Image, ImageReference, List, Nodes, Parent, Table, Text } from "mdast";
import type { Translate } from "../../shared/i18n/index.ts";
import { classifyLink } from "../../shared/links.ts";
import type { Document, Part } from "./document.ts";
import { walk } from "./document.ts";
import { expandTabs, languageOf } from "./highlight.ts";
import { icon } from "./icons.ts";
import { deceptiveHost, isBreak, looksLikePath, middleTruncate } from "./policy.ts";

export interface Drawing {
  t: Translate;
  /** Whether files of the folder can be opened from here. */
  paths: boolean;
  /** Filled with where each drawn text comes from, when given. */
  origins?: Origins;
}

/** Where a drawn text stands in the source of its part. */
export interface Origin {
  from: number;
  to: number;
}
export type Origins = WeakMap<Node, Origin>;

const ALERTS = ["note", "tip", "important", "warning", "caution"] as const;
const TIP_LENGTH = 200;

/** Draws one part of a text; nothing for a part of definitions only. */
export function drawPart(doc: Document, part: Part, drawing: Drawing): HTMLElement[] {
  const root = doc.tree(part);
  if (root) return new Renderer(doc, part, drawing).blocks(root.children);
  const plain = document.createElement("p");
  plain.className = "md-plain";
  plain.textContent = part.source.trimEnd();
  drawing.origins?.set(plain, { from: 0, to: part.source.length });
  return part.source.trim() ? [plain] : [];
}

/** Draws some blocks of a part, taken out of their place. */
export function drawNodes(doc: Document, part: Part, nodes: Nodes[], drawing: Drawing): HTMLElement[] {
  return new Renderer(doc, part, drawing).blocks(nodes);
}

/** The footnotes, after the text; `null` without any. */
export function drawNotes(doc: Document, drawing: Drawing): HTMLElement | null {
  const { notes } = doc.facts;
  if (notes.size === 0) return null;
  const list = document.createElement("ol");
  for (const { definition, part } of notes.values()) {
    const item = document.createElement("li");
    item.append(...new Renderer(doc, part, drawing).blocks(definition.children));
    list.append(item);
  }
  const section = document.createElement("section");
  section.className = "md-notes";
  section.append(list);
  return section;
}

/** What `node` shows, without its markup. */
export function plainText(node: Nodes): string {
  let text = "";
  walk(node, (inner) => {
    if (inner.type === "text" || inner.type === "inlineCode") text += inner.value;
    else if (inner.type === "break") text += " ";
    else if (inner.type === "image" || inner.type === "imageReference") text += inner.alt ?? "";
  });
  return text;
}

type Child = Node | string;

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  el.append(...children);
  return el;
}

class Renderer {
  private readonly doc: Document;
  private readonly part: Part;
  private readonly drawing: Drawing;

  constructor(doc: Document, part: Part, drawing: Drawing) {
    this.doc = doc;
    this.part = part;
    this.drawing = drawing;
  }

  blocks(nodes: Nodes[]): HTMLElement[] {
    return nodes.flatMap((node) => {
      const drawn = this.block(node);
      if (!drawn) return [];
      this.from(drawn, node);
      return [drawn];
    });
  }

  private block(node: Nodes): HTMLElement | null {
    switch (node.type) {
      case "paragraph":
        return element("p", "", ...this.inlines(node));
      case "heading":
        return element(`h${node.depth}`, "", ...this.inlines(node));
      case "blockquote":
        return this.quote(node);
      case "list":
        return this.list(node);
      case "table":
        return this.table(node);
      case "thematicBreak":
        return element("hr");
      case "code":
        return this.code(node, node.value, [node.lang, node.meta].filter(Boolean).join(" "), node.lang);
      case "html":
        return this.code(node, node.value, "html");
      case "math":
        return this.code(node, node.value, "math");
      case "yaml":
        return this.code(node, node.value, "yaml");
      case "definition":
      case "footnoteDefinition":
        return null;
      default:
        // TOML front matter, whose node mdast does not type.
        return "value" in node ? this.code(node as Nodes, (node as Text).value, "toml") : null;
    }
  }

  private quote(node: Blockquote): HTMLElement {
    const [first, ...rest] = node.children;
    const marker = first?.type === "paragraph" ? first.children[0] : undefined;
    const [line = "", name = ""] = (marker?.type === "text" && /^\[!(\w+)\][ \t]*(?:\n|$)/.exec(marker.value)) || [];
    const kind = ALERTS.find((alert) => alert === name.toLowerCase());
    if (!kind || first?.type !== "paragraph" || marker?.type !== "text") {
      return element("blockquote", "", ...this.blocks(node.children));
    }
    // The marker stands alone on its line: a break or nothing may follow it.
    const others = first.children.slice(1);
    if (line.length === marker.value.length && others.length > 0) {
      if (others[0]?.type !== "break") return element("blockquote", "", ...this.blocks(node.children));
      others.shift();
    }
    const title = element("div", "md-alert-title", icon(kind, 16), this.drawing.t(`md.alert.${kind}`));
    const alert = element("div", "md-alert", title);
    alert.dataset.alert = kind;
    const text = marker.value.slice(line.length);
    if (text || others.length > 0) {
      const body = element("p", "", ...(text ? [this.text({ ...marker, value: text })] : []));
      for (const other of others) body.append(...this.inline(other));
      this.from(body, first);
      alert.append(body);
    }
    alert.append(...this.blocks(rest));
    return alert;
  }

  private list(node: List): HTMLElement {
    const list = document.createElement(node.ordered ? "ol" : "ul");
    if (list instanceof HTMLOListElement && node.start !== null && node.start !== undefined) list.start = node.start;
    const loose = node.spread || node.children.some((item) => item.spread);
    if (loose) list.dataset.loose = "";
    for (const item of node.children) {
      const li = element("li");
      this.from(li, item);
      for (const child of item.children) {
        if (child.type === "paragraph" && !loose) li.append(...this.inlines(child));
        else li.append(...this.blocks([child]));
      }
      if (typeof item.checked === "boolean") {
        const box = element("span", "md-check", ...(item.checked ? [icon("check")] : []));
        box.setAttribute("role", "checkbox");
        box.setAttribute("aria-checked", String(item.checked));
        box.setAttribute("aria-disabled", "true");
        li.className = "md-task";
        const start = item.position?.start.offset ?? 0;
        const mark = /\[[ \t\nxX]\]/.exec(this.part.source.slice(start));
        if (mark) this.drawing.origins?.set(box, { from: start + mark.index, to: start + mark.index + 3 });
        const first = li.firstElementChild;
        (loose && first?.tagName === "P" ? first : li).prepend(box);
      }
      list.append(li);
    }
    return list;
  }

  private table(node: Table): HTMLElement {
    const table = element("table");
    const width = node.children[0]?.children.length ?? 0;
    node.children.forEach((row, index) => {
      const tr = element("tr");
      for (let column = 0; column < width; column++) {
        const cell = row.children[column];
        const drawn = element(index === 0 ? "th" : "td", "", ...(cell ? this.inlines(cell) : []));
        if (cell) this.from(drawn, cell);
        const align = node.align?.[column];
        if (align) drawn.style.textAlign = align;
        tr.append(drawn);
      }
      if (index < 2) table.append(element(index === 0 ? "thead" : "tbody"));
      table.lastElementChild?.append(tr);
    });
    return table;
  }

  private code(node: Nodes, value: string, label: string, info: string | null | undefined = label): HTMLElement {
    const text = expandTabs(value);
    const code = element("code", "", text);
    const language = languageOf(info);
    if (language) code.dataset.language = language;
    this.from(code, node, node.type === "html" ? 0 : this.source(node).indexOf("\n") + 1);

    const copy = element("button", "md-copy", icon("copy"));
    copy.type = "button";
    copy.dataset.tip = this.drawing.t("md.copy_code");
    copy.setAttribute("aria-label", copy.dataset.tip);
    const bar = element("div", "md-code-bar", ...(label ? [element("span", "md-code-label", label)] : []), copy);
    return element("div", "md-code", element("pre", "", code), bar);
  }

  private inlines(parent: Parent): Node[] {
    return parent.children.flatMap((child) => this.inline(child));
  }

  private inline(node: Nodes): Node[] {
    switch (node.type) {
      case "text":
        return [this.text(node)];
      case "emphasis":
        return [element("em", "", ...this.inlines(node))];
      case "strong":
        return [element("strong", "", ...this.inlines(node))];
      case "delete":
        return [element("del", "", ...this.inlines(node))];
      case "break":
        return [element("br")];
      case "inlineCode": {
        const code = element("code", "", node.value);
        this.from(code, node);
        if (this.drawing.paths && looksLikePath(node.value)) {
          code.dataset.path = node.value.trim();
          code.tabIndex = 0;
          code.setAttribute("role", "link");
        }
        return [code];
      }
      case "inlineMath": {
        // Not drawn: `$5 and $10` is money more often than mathematics.
        return [this.text({ type: "text", value: this.source(node), position: node.position })];
      }
      case "html":
        return [isBreak(node.value) ? element("br") : this.text({ ...node, type: "text" })];
      case "link":
        return [this.link(node, node.url)];
      case "linkReference":
        return [this.link(node, this.doc.facts.definitions.get(node.identifier)?.url ?? "")];
      case "image":
        return [this.image(node, node.url)];
      case "imageReference":
        return [this.image(node, this.doc.facts.definitions.get(node.identifier)?.url ?? "")];
      case "footnoteReference":
        return [this.noteReference(node.identifier, this.source(node))];
      default:
        return [];
    }
  }

  private text(node: Text): Node {
    const text = document.createTextNode(node.value);
    this.from(text, node);
    return text;
  }

  private link(node: Parent, destination: string): HTMLElement {
    const link = element("a", "", ...this.inlines(node));
    return this.leads(link, destination, plainText(node as Nodes));
  }

  /** An image is never fetched: a quiet line says so, and leads to it on the web. */
  private image(node: Image | ImageReference, destination: string): HTMLElement {
    const label = node.alt?.trim() || this.drawing.t("md.image");
    const line = element("a", "md-image", icon("imageOff"), label);
    if (classifyLink(destination).kind === "web") this.leads(line, destination, node.alt ?? "");
    line.dataset.tip = `${this.drawing.t("md.image_blocked")}\n${middleTruncate(destination, TIP_LENGTH)}`;
    this.from(line, node);
    return line;
  }

  /** Makes `link` lead to `destination`, when it is one that opens. It has no `href`: only our own handler opens it. */
  private leads(link: HTMLElement, destination: string, visible: string): HTMLElement {
    const target = classifyLink(destination);
    const opens = target.kind === "web" || target.kind === "mail" || (target.kind === "path" && this.drawing.paths);
    if (opens) {
      if (target.kind === "path") link.dataset.path = target.path;
      else link.dataset.link = target.url;
      link.tabIndex = 0;
      link.setAttribute("role", "link");
      const host = deceptiveHost(visible, destination);
      if (host) link.dataset.host = host;
    }
    const shown = middleTruncate(target.kind === "web" ? target.url : destination, TIP_LENGTH);
    link.dataset.tip = target.kind === "blocked" ? `${this.drawing.t("md.link_blocked")}\n${shown}` : shown;
    return link;
  }

  private noteReference(identifier: string, source: string): Node {
    const note = this.doc.facts.notes.get(identifier);
    if (!note) return document.createTextNode(source);
    const reference = element("sup", "md-note", String(note.number));
    reference.dataset.tip = middleTruncate(note.definition.children.map(plainText).join(" "), TIP_LENGTH);
    return reference;
  }

  private source(node: Nodes): string {
    return this.part.source.slice(node.position?.start.offset ?? 0, node.position?.end.offset ?? 0);
  }

  private from(drawn: Node, node: Nodes, skip = 0): void {
    const { position } = node;
    if (!this.drawing.origins || position?.start.offset === undefined || position.end.offset === undefined) return;
    this.drawing.origins.set(drawn, { from: position.start.offset + skip, to: position.end.offset });
  }
}
