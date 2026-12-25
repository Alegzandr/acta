/**
 * Draws Markdown as plain DOM nodes: no HTML is ever parsed, every string goes
 * in as text. The look is the design's (`.a-prose`) and `markdown.css`; what a
 * click does is read from `data-*` attributes by the surface around it.
 */
import type {
  Blockquote,
  FootnoteReference,
  Image,
  ImageReference,
  List,
  ListItem,
  Nodes,
  Parent,
  Table,
  Text,
} from "mdast";
import { type Attachment, parseShortId, shortId } from "../../core/model.ts";
import { taskAt } from "../../core/tasks.ts";
import type { Translate } from "../../shared/i18n/index.ts";
import { classifyLink } from "../../shared/links.ts";
import { filesInWords } from "../../shared/named-files.ts";
import { anchorOf, type Document, type Part, plainText } from "./document.ts";
import { expandTabs, languageOf } from "./highlight.ts";
import { icon } from "./icons.ts";
import { align } from "./origins.ts";
import { deceptiveHost, isBreak, looksLikePath, middleTruncate } from "./policy.ts";

export interface Drawing {
  t: Translate;
  /** Whether files of the folder can be opened from here. */
  paths: boolean;
  /** Whether a click ticks a task. */
  ticks?: boolean;
  /** The files images may name, by id: `null` for one that is not there, nothing for one not known yet. Without it no image shows. */
  files?: ReadonlyMap<number, Attachment | null>;
  /** The files of the project's folders that the text names, as it names them. Unlike with `paths`, each is there. */
  named?: ReadonlyMap<string, FileTarget>;
  /** Said after where a link leads: how to open it from an editor. */
  hint?: string;
  /** For a text of Acta's own, whose code names keys and no file of the folder: a key as it is shown, or null. */
  keys?: (code: string) => string | null;
  /** Filled with where each drawn text comes from, when given. */
  origins?: Origins;
}

/** `from`: the page it is opened from. */
export interface FileTarget {
  folder: number;
  path: string;
  line: number | null;
  from: string;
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
  for (const { definition, part, number, cited } of notes.values()) {
    const item = document.createElement("li");
    // The reference puts the focus here.
    item.tabIndex = -1;
    item.append(...new Renderer(doc, part, drawing).blocks(definition.children));
    if (cited) {
      const back = element("button", "md-back", icon("back", 12));
      back.type = "button";
      back.dataset.back = String(number);
      back.dataset.tip = drawing.t("md.footnote_back");
      back.setAttribute("aria-label", back.dataset.tip);
      const last = item.lastElementChild;
      (last?.tagName === "P" ? last : item).append(back);
    }
    list.append(item);
  }
  const section = document.createElement("section");
  section.className = "md-notes";
  section.append(list);
  return section;
}

/** The attached file an image names: `![alt](A-12)`. */
export const fileNamed = (destination: string): number | null =>
  /^A-\d+$/i.test(destination.trim()) ? parseShortId("attachment", destination.trim()) : null;

/** Every file the images of a text may name; more than are drawn, code included. */
export const filesNamed = (text: string): number[] =>
  text.includes("![")
    ? [...new Set([...text.matchAll(/\bA-(\d{1,15})\b/gi)].map(([, id]) => Number(id)))].toSorted((a, b) => a - b)
    : [];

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

/** The line of `source` that holds `at`. */
function lineOf(source: string, at: number): string {
  const end = source.indexOf("\n", at);
  return source.slice(source.lastIndexOf("\n", at - 1) + 1, end < 0 ? source.length : end);
}

class Renderer {
  private readonly doc: Document;
  private readonly part: Part;
  private readonly drawing: Drawing;
  /** Inside a link, whose words lead where it does. */
  private inLink = false;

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
      case "paragraph": {
        const [only] = node.children;
        const picture = node.children.length === 1 && only?.type === "image" ? this.picture(only) : null;
        return picture ?? element("p", "", ...this.inlines(node));
      }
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
    const start = marker.position?.start.offset ?? 0;
    this.drawing.origins?.set(title, { from: start, to: start + line.trimEnd().length });
    const alert = element("div", "md-alert", title);
    alert.dataset.alert = kind;
    const text = marker.value.slice(line.length);
    if (text || others.length > 0) {
      const body = element("p", "", ...(text ? [this.text({ ...marker, value: text }, line.length)] : []));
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
        li.className = "md-task";
        const box = this.box(item, item.checked);
        const first = li.firstElementChild;
        (loose && first?.tagName === "P" ? first : li).prepend(box);
      }
      list.append(li);
    }
    return list;
  }

  private box(item: ListItem, checked: boolean): HTMLElement {
    const box = element("span", "md-check", ...(checked ? [icon("check")] : []));
    box.setAttribute("role", "checkbox");
    box.setAttribute("aria-checked", String(checked));
    const { source } = this.part;
    const start = item.position?.start.offset ?? 0;
    const mark = /\[[ \t\nxX]\]/.exec(source.slice(start));
    const from = start + (mark?.index ?? 0);
    if (mark) this.drawing.origins?.set(box, { from, to: from + 3 });
    // One a click would not find again, in a footnote for one, is only shown.
    if (this.drawing.ticks && mark && taskAt(lineOf(source, from)) >= 0) {
      box.tabIndex = 0;
      const [said] = item.children;
      box.setAttribute("aria-label", said ? middleTruncate(plainText(said), TIP_LENGTH) : "");
    } else box.setAttribute("aria-disabled", "true");
    return box;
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
    const source = this.source(node);
    const isBare = node.type === "html" || (node.type === "code" && !/^(?:`{3}|~{3})/.test(source));
    this.from(code, node, isBare ? 0 : source.indexOf("\n") + 1);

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
        return this.drawing.named?.size && !this.inLink ? this.words(node, this.drawing.named) : [this.text(node)];
      case "emphasis":
        return [element("em", "", ...this.inlines(node))];
      case "strong":
        return [element("strong", "", ...this.inlines(node))];
      case "delete":
        return [element("del", "", ...this.inlines(node))];
      case "break":
        return [element("br")];
      case "inlineCode": {
        const keys = this.drawing.keys?.(node.value);
        if (keys) {
          const shown = element("span", "a-kbd", ...keys.split(" ").map((key) => element("kbd", "", key)));
          this.from(shown, node);
          return [shown];
        }
        const code = element("code", "", node.value);
        this.from(code, node);
        const file = this.inLink ? undefined : this.drawing.named?.get(node.value.trim());
        if (file) return [this.leadsToFile(code, node.value.trim(), file)];
        if (this.drawing.paths && !this.drawing.keys && looksLikePath(node.value)) {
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
        return [this.noteReference(node)];
      default:
        return [];
    }
  }

  private text(node: Text, skip = 0): Node {
    const text = document.createTextNode(node.value);
    this.from(text, node, skip);
    return text;
  }

  /** A text whose words may name files. */
  private words(node: Text, named: ReadonlyMap<string, FileTarget>): Node[] {
    const { value } = node;
    const files = filesInWords(value).filter(({ text }) => named.has(text));
    if (files.length === 0) return [this.text(node)];
    const source = this.source(node);
    const start = node.position?.start.offset;
    // A line that goes on in a list starts with spaces that do not show.
    const placeOf = (at: number) => (source.length === value.length ? at : align(value.slice(0, at), source));
    const drawn: Node[] = [];
    const add = (from: number, to: number): globalThis.Text => {
      const text = document.createTextNode(value.slice(from, to));
      if (start !== undefined)
        this.drawing.origins?.set(text, { from: start + placeOf(from), to: start + placeOf(to) });
      return text;
    };
    let at = 0;
    for (const { start: from, text } of files) {
      const to = from + text.length;
      if (from > at) drawn.push(add(at, from));
      drawn.push(this.leadsToFile(element("a", "", add(from, to)), text, named.get(text) as FileTarget));
      at = to;
    }
    if (at < value.length) drawn.push(add(at, value.length));
    return drawn;
  }

  private leadsToFile(link: HTMLElement, written: string, { path, line }: FileTarget): HTMLElement {
    link.classList.add("md-file");
    link.dataset.path = written;
    link.dataset.tip = middleTruncate(line === null ? path : `${path}:${line}`, TIP_LENGTH);
    link.tabIndex = 0;
    link.setAttribute("role", "link");
    return link;
  }

  private link(node: Parent, destination: string): HTMLElement {
    const outer = this.inLink;
    this.inLink = true;
    const link = element("a", "", ...this.inlines(node));
    this.inLink = outer;
    return this.leads(link, destination, plainText(node as Nodes));
  }

  /** An attached image alone in its paragraph, in its place before it is loaded (pictures.ts). */
  private picture(node: Image): HTMLElement | null {
    const { files } = this.drawing;
    const id = fileNamed(node.url);
    const file = id === null ? undefined : files?.get(id);
    if (file?.kind !== "image") return null;
    const label = node.alt?.trim() || file.name;
    const image = element("img");
    image.alt = label;
    image.draggable = false;
    const picture = element("div", "md-picture", image);
    if (file.pixels) {
      const { width, height } = file.pixels;
      picture.style.setProperty("--width", `${width}px`);
      picture.style.setProperty("--ratio", String(width / Math.max(1, height)));
    }
    picture.dataset.tip = label;
    return this.shows(picture, file, label);
  }

  /** Makes `drawn` open the attached image it stands for. */
  private shows(drawn: HTMLElement, { id }: Attachment, label: string): HTMLElement {
    drawn.dataset.picture = String(id);
    drawn.tabIndex = 0;
    drawn.setAttribute("role", "button");
    drawn.setAttribute("aria-label", label);
    return drawn;
  }

  /** An attached image in running text is its name. Any other is never fetched: a quiet line says so, and leads to it on the web. */
  private image(node: Image | ImageReference, destination: string): HTMLElement {
    const { t, files } = this.drawing;
    const id = files === undefined ? null : fileNamed(destination);
    if (id !== null) {
      const file = files?.get(id);
      const isImage = file === undefined || file?.kind === "image";
      const label = node.alt?.trim() || file?.name || shortId("attachment", id);
      const line = element("a", "md-image", icon(isImage ? "image" : "imageOff"), label);
      this.from(line, node);
      if (file && isImage) return this.shows(line, file, label);
      if (!isImage) {
        const why = file ? t("md.image_undecodable") : t("md.image_missing", { id: shortId("attachment", id) });
        line.dataset.tip = `${why}\n${destination}`;
      }
      return line;
    }
    const label = node.alt?.trim() || t("md.image");
    const line = element("a", "md-image", icon("imageOff"), label);
    if (classifyLink(destination).kind === "web") this.leads(line, destination, node.alt ?? "");
    line.dataset.tip = `${t("md.image_blocked")}\n${middleTruncate(destination, TIP_LENGTH)}`;
    this.from(line, node);
    return line;
  }

  /** Makes `link` lead to `destination`, when it is one that opens. It has no `href`: only our own handler opens it. */
  private leads(link: HTMLElement, destination: string, visible: string): HTMLElement {
    const target = classifyLink(destination);
    if (target.kind === "anchor") return this.leadsInside(link, anchorOf(destination));
    const file = target.kind === "path" ? this.drawing.named?.get(target.path) : undefined;
    if (file) return this.leadsToFile(link, destination.trim(), file);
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
    if (opens) this.hint(link);
    return link;
  }

  private leadsInside(link: HTMLElement, slug: string): HTMLElement {
    const shown = middleTruncate(slug, TIP_LENGTH);
    if (this.doc.anchors.has(slug)) {
      link.dataset.anchor = slug;
      link.dataset.tip = `#${shown}`;
      link.tabIndex = 0;
      link.setAttribute("role", "link");
      this.hint(link);
    } else link.dataset.tip = this.drawing.t("md.anchor_missing", { slug: shown });
    return link;
  }

  private hint(link: HTMLElement): void {
    if (this.drawing.hint) link.dataset.tip += `\n${this.drawing.hint}`;
  }

  private noteReference(node: FootnoteReference): Node {
    const note = this.doc.facts.notes.get(node.identifier);
    if (!note) return this.text({ type: "text", value: this.source(node), position: node.position });
    const reference = element("sup", "md-note", String(note.number));
    reference.dataset.note = String(note.number);
    reference.dataset.tip = middleTruncate(note.definition.children.map(plainText).join(" "), TIP_LENGTH);
    reference.tabIndex = 0;
    reference.setAttribute("role", "link");
    this.hint(reference);
    this.from(reference, node);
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
