/**
 * HTML of the clipboard to Markdown (components-editor.md 5, Paste).
 *
 * A web page decides what lands there, so hostile input is the normal case.
 * The browser parses it into a document of its own, where nothing runs and
 * nothing is fetched. Size, depth, nesting and output are bounded, images are
 * left out and reported, what holds no text for a reader is dropped with its
 * content, and the Markdown written is read back before it is trusted.
 */
import { Document, walk } from "../markdown/document.ts";
import { isBreak } from "../markdown/policy.ts";
import { codeSigns } from "./commands.ts";

export type Converted =
  | { kind: "markdown"; text: string; imagesDropped: boolean }
  /** Everything is code (from an editor, a terminal): the plain text is better. */
  | { kind: "code" }
  /** Too large, or nothing came out: the plain text. */
  | { kind: "nothing" };

const MAX_HTML = 1 << 20;
/** Elements inside each other. The browser itself stops at 512 and would put what is deeper elsewhere. */
const MAX_DEPTH = 500;
/** Lists and quotes inside each other; deeper ones flow into the last. Under the parser's own limit. */
const MAX_NEST = 8;
const MAX_OUTPUT = 256 * 1024;
/** Tables are the slowest to read back. */
const MAX_TABLES = 24 * 1024;
const MAX_COLUMNS = 64;

/** Past a limit: the conversion is given up, never cut short. */
class TooMuch extends Error {}

export function htmlToMarkdown(html: string): Converted {
  // The Windows clipboard puts a header before the first tag.
  const source = html.startsWith("Version:") ? html.slice(Math.max(0, html.indexOf("<"))) : html;
  if (source.length > MAX_HTML) return { kind: "nothing" };
  const { body } = new DOMParser().parseFromString(source.replace(/\r\n?/g, "\n"), "text/html");
  if (depthOf(body) > MAX_DEPTH) return { kind: "nothing" };
  const converter = new Converter();
  let text: string;
  try {
    text = converter.convert(body);
  } catch (error) {
    if (error instanceof TooMuch) return { kind: "nothing" };
    throw error;
  }
  if (converter.plainChars === 0 && converter.codeChars > 0) return { kind: "code" };
  if (!text.trim() || text.length > MAX_OUTPUT) return { kind: "nothing" };
  // A page of punctuation, made to be slow to parse.
  if (text.length > 16 * 1024 && text.split("\\").length * 4 > text.length) return { kind: "nothing" };
  if (!isInert(text, new Set(converter.links.map((link) => link.url)))) return { kind: "nothing" };
  return { kind: "markdown", text, imagesDropped: converter.imagesDropped };
}

/**
 * Whether the Markdown holds no link that the HTML did not ask for, and no
 * image, reference, definition, mathematics or HTML but `<br>`. It never
 * should: this is what stands behind the escaping.
 */
export function isInert(markdown: string, links: Set<string>): boolean {
  const document = new Document(markdown);
  return document.parts.every((part) => {
    const root = document.tree(part);
    let inert = root !== null;
    if (root) {
      walk(root, (node) => {
        switch (node.type) {
          case "link":
            inert &&= links.has(node.url);
            break;
          case "html":
            inert &&= isBreak(node.value);
            break;
          case "image":
          case "imageReference":
          case "linkReference":
          case "definition":
          case "footnoteReference":
          case "footnoteDefinition":
          case "math":
          case "inlineMath":
            inert = false;
        }
      });
    }
    return inert;
  });
}

function depthOf(root: Element): number {
  let depth = 0;
  let deepest = 0;
  for (let node: Element | null = root; node; ) {
    if (node.firstElementChild) {
      node = node.firstElementChild;
      depth += 1;
      deepest = Math.max(deepest, depth);
      continue;
    }
    while (node && node !== root && !node.nextElementSibling) {
      node = node.parentElement;
      depth -= 1;
    }
    node = node === root || !node ? null : node.nextElementSibling;
  }
  return deepest;
}

// What is read

interface Style {
  bold: boolean;
  italic: boolean;
  strike: boolean;
  code: boolean;
  link: Link | null;
  /** In a fixed-width font: only counts. */
  mono: boolean;
}
const PLAIN: Style = { bold: false, italic: false, strike: false, code: false, link: null, mono: false };

const same = (a: Style, b: Style): boolean =>
  a.bold === b.bold && a.italic === b.italic && a.strike === b.strike && a.code === b.code && a.link === b.link;
const shared = (a: Style, b: Style): Style => ({
  bold: a.bold && b.bold,
  italic: a.italic && b.italic,
  strike: a.strike && b.strike,
  code: a.code && b.code,
  link: a.link === b.link ? a.link : null,
  mono: false,
});

interface Link {
  href: string;
  /** What the parser reads the address back as, and how it is written. */
  url: string;
  written: string;
}

type Inline = { text: string; style: Style } | "break";

type Block =
  | { kind: "lines"; lines: string[] }
  | { kind: "quote"; blocks: Block[] }
  | { kind: "list"; ordered: boolean; items: Item[] }
  /** A paragraph Word calls a list item. */
  | { kind: "word"; level: number; ordered: boolean; blocks: Block[] };
interface Item {
  marker: string;
  blocks: Block[];
}

/** Where content goes: the page, a quote, an item, a cell. */
interface Flow {
  blocks: Block[];
  inline: Inline[];
  heading: number;
  nest: number;
  cell: boolean;
  /** The box of an item, to be set before its text. */
  task: "" | "[ ] " | "[x] " | null;
}

const words = (list: string): Set<string> => new Set(list.split(" "));
const DROPPED = words(
  "script style head title template iframe object embed noscript svg math canvas video audio select textarea button form plaintext",
);
const BLOCKS = words(
  "p div h1 h2 h3 h4 h5 h6 ul ol li blockquote pre table caption tr td th thead tbody tfoot section article header footer main nav aside figure figcaption dl dt dd address details summary",
);
const MONO_FONT = /monospace|consolas|courier|menlo|monaco|jetbrains|fira code|source code|cascadia|sf mono/;

function propertiesOf(element: Element): Map<string, string> {
  const properties = new Map<string, string>();
  for (const declaration of (element.getAttribute("style") ?? "").split(";")) {
    const colon = declaration.indexOf(":");
    if (colon < 0) continue;
    properties.set(
      declaration.slice(0, colon).trim().toLowerCase(),
      declaration
        .slice(colon + 1)
        .trim()
        .toLowerCase(),
    );
  }
  return properties;
}

/** The `language-x` or `lang-x` class of a code block. */
const languageOf = (element: Element): string =>
  /(?:^|\s)lang(?:uage)?-([a-z0-9+#._-]{1,32})(?=\s|$)/i.exec(element.className)?.[1] ?? "";

class Converter {
  readonly links: Link[] = [];
  imagesDropped = false;
  codeChars = 0;
  plainChars = 0;
  /** The bullet or number Word draws itself, while it is read. */
  private glyph: string | null = null;
  private written = 0;
  private tables = 0;

  convert(body: Element): string {
    const flow = this.flow(0);
    this.children(body, PLAIN, flow);
    this.flush(flow);
    return print(flow.blocks).join("\n").trimEnd();
  }

  private flow(nest: number, cell = false): Flow {
    return { blocks: [], inline: [], heading: 0, nest, cell, task: null };
  }

  private children(element: Element, style: Style, flow: Flow): void {
    for (const child of element.childNodes) this.node(child, style, flow);
  }

  private node(node: Node, style: Style, flow: Flow): void {
    if (node.nodeType === Node.COMMENT_NODE) this.comment(node.nodeValue?.trim().toLowerCase() ?? "");
    else if (node.nodeType === Node.TEXT_NODE) this.text(node.nodeValue ?? "", style, flow);
    else if (node instanceof Element || node.nodeType === Node.ELEMENT_NODE) this.element(node as Element, style, flow);
  }

  private text(text: string, style: Style, flow: Flow): void {
    if (this.glyph !== null) {
      this.glyph += text;
      return;
    }
    this.count(text, style);
    flow.inline.push({ text, style });
  }

  private count(text: string, style: Style): void {
    const visible = text.replace(/\s+/g, "").length;
    if (style.mono || style.code) this.codeChars += visible;
    else this.plainChars += visible;
  }

  private element(element: Element, outer: Style, flow: Flow): void {
    const name = element.localName;
    const properties = propertiesOf(element);
    if (name === "img" || name === "picture") {
      // Google Docs draws the boxes of a checklist as images.
      this.imagesDropped ||= element.getAttribute("aria-roledescription") !== "checkbox";
      return;
    }
    if (DROPPED.has(name) || properties.get("display") === "none") return;
    if (name === "br") {
      flow.inline.push("break");
      return;
    }
    if (name === "hr") {
      if (flow.cell) return;
      this.flush(flow);
      this.push(flow, ["---"]);
      return;
    }
    if (name === "input") {
      if (element.getAttribute("type")?.toLowerCase() === "checkbox") this.box(flow, element.hasAttribute("checked"));
      return;
    }
    if (element.classList.contains("checkbox-on")) this.box(flow, true);
    else if (element.classList.contains("checkbox-off")) this.box(flow, false);

    const style = this.styleOf(element, properties, outer);
    if (properties.get("mso-list") === "ignore" && this.glyph === null) {
      this.glyph = "";
      this.children(element, style, flow);
      this.endGlyph();
    } else if (BLOCKS.has(name)) {
      this.block(element, name, properties, style, flow);
    } else {
      this.children(element, style, flow);
    }
  }

  private styleOf(element: Element, properties: Map<string, string>, outer: Style): Style {
    const style = { ...outer };
    const weight = properties.get("font-weight");
    const slant = properties.get("font-style");
    const line = properties.get("text-decoration") ?? properties.get("text-decoration-line");
    if (weight !== undefined) style.bold = /^bold/.test(weight) || Number(weight) >= 600;
    if (slant !== undefined) style.italic = /italic|oblique/.test(slant);
    if (line !== undefined) style.strike = line.includes("line-through");
    if (MONO_FONT.test(properties.get("font-family") ?? "")) style.mono = true;
    switch (element.localName) {
      case "strong":
      case "b":
        // Google Docs wraps everything in a `b` of normal weight.
        if (weight === undefined) style.bold = true;
        break;
      case "em":
      case "i":
      case "cite":
      case "dfn":
      case "var":
        if (slant === undefined) style.italic = true;
        break;
      case "s":
      case "del":
      case "strike":
        style.strike = true;
        break;
      case "code":
      case "kbd":
      case "samp":
      case "tt":
        style.code = true;
        break;
      case "a":
        style.link = this.link(element.getAttribute("href") ?? "");
        break;
    }
    return style;
  }

  /** Only web and e-mail links stay links. */
  private link(attribute: string): Link | null {
    const href = attribute.trim();
    // biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is refused
    if (!/^(?:https?:\/\/|mailto:)/i.test(href) || /[\x00-\x1f\x7f-\x9f]/.test(href)) return null;
    // Each of these would end the address, the cell around it, or open code.
    const url = href.replace(/[ ()<>\\|`]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    const link = { href, url, written: url.replaceAll("&", "\\&") };
    this.links.push(link);
    return link;
  }

  private block(element: Element, name: string, properties: Map<string, string>, style: Style, flow: Flow): void {
    if (flow.cell) {
      // One line per block, and a table in a table flows as text.
      if (/^t[dhr]$/.test(name)) flow.inline.push({ text: " ", style: PLAIN });
      else this.flush(flow);
      this.children(element, style, flow);
      if (!/^t[dhr]$/.test(name)) this.flush(flow);
      return;
    }
    this.flush(flow);
    const level = /level(\d+)/.exec(properties.get("mso-list") ?? "")?.[1];
    if (name === "p" && level) {
      const inner = this.flow(flow.nest);
      const item: Block = { kind: "word", level: Number(level), ordered: false, blocks: inner.blocks };
      flow.blocks.push(item);
      this.wordItem = item;
      this.children(element, style, inner);
      this.flush(inner);
      this.wordItem = null;
    } else if (name === "pre") {
      this.code(element, style, flow);
    } else if (name === "table") {
      this.table(element, style, flow);
    } else if (name === "blockquote" && flow.nest < MAX_NEST) {
      const inner = this.flow(flow.nest + 1);
      this.children(element, style, inner);
      this.flush(inner);
      if (inner.blocks.length > 0) flow.blocks.push({ kind: "quote", blocks: inner.blocks });
    } else if ((name === "ul" || name === "ol") && flow.nest < MAX_NEST) {
      this.list(element, style, flow);
    } else {
      const heading = flow.heading;
      if (/^h[1-6]$/.test(name)) flow.heading = Number(name[1]);
      this.children(element, style, flow);
      this.flush(flow);
      flow.heading = heading;
    }
  }
  private wordItem: (Block & { kind: "word" }) | null = null;

  private list(element: Element, style: Style, flow: Flow): void {
    const ordered = element.localName === "ol";
    let number = Math.min(Math.max(Number.parseInt(element.getAttribute("start") ?? "", 10) || 1, 0), 999_999_999);
    const items: Item[] = [];
    for (const child of element.childNodes) {
      const isItem = child instanceof Element ? child.localName === "li" : false;
      const last = items.at(-1);
      const inner = this.flow(flow.nest + 1);
      if (!isItem) {
        // Google Docs puts a list straight inside the one it belongs to.
        this.node(child, style, inner);
        this.flush(inner);
        if (inner.blocks.length === 0) continue;
        if (last) {
          last.blocks.push(...inner.blocks);
          continue;
        }
      } else {
        const li = child as Element;
        inner.task = "";
        if (li.getAttribute("role") === "checkbox") this.box(inner, li.getAttribute("aria-checked") === "true");
        this.children(li, this.styleOf(li, propertiesOf(li), style), inner);
        this.flush(inner);
        // An empty item says nothing, unless it numbers the ones after it.
        if (inner.blocks.length === 0 && !inner.task && !ordered) continue;
      }
      items.push({ marker: `${ordered ? `${number}. ` : "- "}${inner.task ?? ""}`, blocks: inner.blocks });
      if (ordered) number = Math.min(number + 1, 999_999_999);
    }
    if (items.length > 0) flow.blocks.push({ kind: "list", ordered, items });
  }

  private box(flow: Flow, checked: boolean): void {
    const empty = flow.blocks.length === 0 && flow.inline.every((inline) => inline === "break" || !inline.text.trim());
    if (flow.task === "" && empty) flow.task = checked ? "[x] " : "[ ] ";
  }

  private code(element: Element, style: Style, flow: Flow): void {
    let text = "";
    let language = languageOf(element);
    const read = (node: Node) => {
      if (node.nodeType === Node.TEXT_NODE) text += node.nodeValue;
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const inner = node as Element;
      const line = inner.localName === "div" || inner.localName === "p";
      if (inner.localName === "br") text += "\n";
      if (DROPPED.has(inner.localName) || propertiesOf(inner).get("display") === "none") return;
      if (inner.localName === "code") language ||= languageOf(inner);
      if (line && text && !text.endsWith("\n")) text += "\n";
      for (const child of inner.childNodes) read(child);
      if (line && !text.endsWith("\n")) text += "\n";
    };
    for (const child of element.childNodes) read(child);
    text = text.replace(/\n+$/, "");
    this.count(text, { ...style, mono: true });
    if (!text.trim()) return;
    const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((run) => run.length));
    const fence = "`".repeat(longest + 1);
    this.push(flow, [fence + language, ...text.split("\n"), fence]);
  }

  private table(element: Element, style: Style, flow: Flow): void {
    const rows: string[][] = [];
    for (const row of element.querySelectorAll("tr")) {
      if (row.closest("table") !== element) continue;
      const cells = [...row.children].filter((cell) => cell.localName === "td" || cell.localName === "th");
      rows.push(
        cells.slice(0, MAX_COLUMNS).map((cell) => {
          const inner = this.flow(flow.nest, true);
          this.children(cell, this.styleOf(cell, propertiesOf(cell), style), inner);
          return this.inline(inner.inline, "cell");
        }),
      );
    }
    const columns = Math.max(0, ...rows.map((row) => row.length));
    if (columns === 0) return;
    const line = (cells: string[]) => `|${Array.from({ length: columns }, (_, i) => ` ${cells[i] ?? ""} |`).join("")}`;
    this.tables += (rows.length + 1) * columns * 3 + rows.flat().join("").length;
    if (this.tables > MAX_TABLES) throw new TooMuch();
    const [head = [], ...rest] = rows.map(line);
    this.push(flow, [head as string, `|${" --- |".repeat(columns)}`, ...rest]);
  }

  private comment(comment: string): void {
    if (comment === "[if !supportlists]") this.glyph = "";
    else if (comment === "[endif]" && this.glyph !== null) this.endGlyph();
  }

  /** Word's own bullet tells a numbered list from another. */
  private endGlyph(): void {
    const glyph = this.glyph?.replaceAll("\u00a0", " ").trim() ?? "";
    this.glyph = null;
    if (this.wordItem && /^[a-z0-9]{1,6}[.)]$/i.test(glyph)) this.wordItem.ordered = true;
  }

  /** Ends the running paragraph, heading or line of a cell. */
  private flush(flow: Flow): void {
    if (flow.inline.length === 0) return;
    if (flow.cell) {
      if (flow.inline.at(-1) !== "break") flow.inline.push("break");
      return;
    }
    const text = this.inline(flow.inline, flow.heading ? "heading" : "paragraph");
    flow.inline = [];
    if (text) this.push(flow, `${flow.heading ? `${"#".repeat(flow.heading)} ` : ""}${text}`.split("\n"));
  }

  private push(flow: Flow, lines: string[]): void {
    this.written += lines.reduce((sum, line) => sum + line.length + 1, 0);
    if (this.written > MAX_OUTPUT) throw new TooMuch();
    flow.blocks.push({ kind: "lines", lines });
  }

  /** Running text as Markdown. */
  private inline(items: Inline[], mode: "paragraph" | "heading" | "cell"): string {
    const runs = collapse(items, mode === "heading");
    // A link that shows its own address is written as `<https://…>`, which needs no escape.
    const shown = new Map<Link, string>();
    for (const run of runs) {
      if (run !== "break" && run.style.link) {
        shown.set(run.style.link, (shown.get(run.style.link) ?? "") + run.text);
      }
    }
    const isBare = (link: Link) => {
      const text = shown.get(link)?.trim();
      const own = text === link.href || `mailto:${text}` === link.href;
      return own && link.url === link.href && !/[&\\]/.test(link.url);
    };

    let out = "";
    let open: string[] = [];
    let link: Link | null = null;
    let bare: Link | null = null;
    let start = true;
    const close = () => {
      out += open.reverse().join("");
      open = [];
      if (link) out += `](${link.written})`;
      link = null;
    };
    for (const run of runs) {
      if (run === "break") {
        close();
        out += mode === "cell" ? "<br>" : "\\\n";
        start = mode !== "cell";
        continue;
      }
      const { style } = run;
      if (style.link && isBare(style.link)) {
        close();
        if (bare !== style.link) out += `<${style.link.url}>`;
        bare = style.link;
        start = false;
        continue;
      }
      bare = null;
      if (style.link !== link) {
        close();
        if (style.link) {
          // `!` before it would make it an image.
          if (endsWithBang(out)) out = `${out.slice(0, -1)}\\!`;
          out += "[";
          link = style.link;
          start = false;
        }
      }
      const wanted = [style.bold && "**", style.italic && "*", style.strike && "~~"].filter((sign) => sign !== false);
      let kept = 0;
      while (kept < open.length && open[kept] === wanted[kept]) kept += 1;
      out += open.splice(kept).reverse().join("");
      for (const sign of wanted.slice(kept)) {
        out += sign;
        open.push(sign);
        start = false;
      }
      if (style.code) {
        // In a cell, a pipe ends the cell even inside code.
        const text = mode === "cell" ? run.text.replaceAll("|", "\\|") : run.text;
        const [before, after] = codeSigns(text);
        out += before + text + after;
      } else {
        out += escaped(run.text, start, mode === "heading");
      }
      start = false;
    }
    close();
    return out;
  }
}

/** White space as HTML shows it, and no mark that starts or ends on a space. */
function collapse(items: Inline[], heading: boolean): Inline[] {
  const runs: Inline[] = [];
  const last = () => runs.at(-1);
  const endLine = () => {
    const run = last();
    if (run && run !== "break" && run.text === " ") runs.pop();
  };
  for (const item of items) {
    if (item === "break" && !heading) {
      endLine();
      // Several in a row make one, and none starts the text.
      if (runs.length > 0 && last() !== "break") runs.push("break");
      continue;
    }
    const { text, style } = item === "break" ? { text: " ", style: PLAIN } : item;
    // biome-ignore lint/suspicious/noControlCharactersInRegex: no control character is text
    const clean = text.replace(/\s+/g, " ").replace(/[\x00-\x1f\x7f-\x9f]/g, "");
    for (const piece of clean.split(/^( )|( )$/)) {
      if (!piece) continue;
      const before = last();
      if (piece === " " && (!before || before === "break" || before.text === " ")) continue;
      // A heading is bold already.
      runs.push({ text: piece, style: heading ? { ...style, bold: false } : style });
    }
  }
  endLine();
  if (last() === "break") runs.pop();

  const merged: Inline[] = [];
  runs.forEach((run, i) => {
    if (run === "break") {
      merged.push(run);
      return;
    }
    let { text, style } = run;
    if (text === " ") {
      const [before, after] = [runs[i - 1], runs[i + 1]];
      style = before && after && before !== "break" && after !== "break" ? shared(before.style, after.style) : PLAIN;
    }
    const previous = merged.at(-1);
    if (previous && previous !== "break" && same(previous.style, style)) previous.text += text;
    else merged.push({ text, style });
  });
  return merged;
}

/**
 * Text that stays text: nothing in it may become Markdown, least of all a
 * link, an image, HTML or mathematics. Addresses are broken too (`\:` before
 * `//`, `www\.`, `\@`): as links of their own, they would swallow the
 * backslash of the escape after them.
 */
function escaped(text: string, atStart: boolean, heading: boolean): string {
  let out = text
    .replace(/[*_`<~\\$|@[\]]|!(?=\[)|:(?=\/\/)|&(?=[a-z0-9#]{1,32};)/gi, "\\$&")
    .replace(/(?<![\p{L}\p{N}])www(?=\.)/giu, "$&\\");
  if (heading) out = out.replaceAll("#", "\\#");
  if (atStart) out = out.replace(/^(?:[-+>=]|#(?!\\))/, "\\$&").replace(/^(\d+)([.)])/, "$1\\$2");
  return out;
}

/** The lines of blocks that follow each other. */
function print(blocks: Block[], inItem = false): string[] {
  const lines: string[] = [];
  let previous: Block | null = null;
  for (const block of gather(blocks)) {
    const follows =
      // Under the text of its item, unless it could not interrupt it.
      inItem && block.kind === "list" && (!block.ordered || /^1\. /.test(block.items[0]?.marker ?? ""));
    if (previous && !follows) lines.push("");
    lines.push(...printBlock(block));
    previous = block;
  }
  return lines;
}

function printBlock(block: Block): string[] {
  if (block.kind === "lines") return block.lines;
  if (block.kind === "quote") return print(block.blocks).map((line) => `> ${line}`.trimEnd());
  if (block.kind === "word") return print(block.blocks);
  return block.items.flatMap(({ marker, blocks }) => {
    const width = /^\S+ /.exec(marker)?.[0].length ?? 2;
    const [first = "", ...rest] = print(blocks, true);
    return [(marker + first).trimEnd(), ...rest.map((line) => (line ? " ".repeat(width) + line : ""))];
  });
}

/** Lists that are one: Notion writes a list per item, Word a paragraph per item. */
function gather(blocks: Block[]): Block[] {
  const out: Block[] = [];
  /** The open lists of a run of Word items, the outer one first. */
  let word: (Block & { kind: "list" })[] = [];
  for (const block of blocks) {
    if (block.kind !== "word") {
      word = [];
      const previous = out.at(-1);
      if (block.kind === "list" && previous?.kind === "list" && previous.ordered === block.ordered) {
        out[out.length - 1] = { ...previous, items: [...previous.items, ...block.items] };
      } else {
        out.push(block);
      }
      continue;
    }
    // A level is at most one deeper than the item before.
    const level = Math.min(Math.max(block.level, 1), word.length + 1, MAX_NEST);
    word.length = Math.min(word.length, level);
    if (word[level - 1]?.ordered !== block.ordered) word.length = level - 1;
    let list = word[level - 1];
    if (!list) {
      list = { kind: "list", ordered: block.ordered, items: [] };
      word.push(list);
      (word[level - 2]?.items.at(-1)?.blocks ?? out).push(list);
    }
    list.items.push({ marker: list.ordered ? `${list.items.length + 1}. ` : "- ", blocks: block.blocks });
  }
  return out;
}

function endsWithBang(text: string): boolean {
  let at = text.length - 1;
  if (text[at] !== "!") return false;
  while (text[at - 1] === "\\") at -= 1;
  return (text.length - 1 - at) % 2 === 0;
}
