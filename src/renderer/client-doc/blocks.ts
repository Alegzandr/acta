/** A Markdown text as blocks of the client's document. All it says is shown: where a link leads, and what a picture is called. */
import type { ListItem, Nodes, Parent } from "mdast";
import type { Block, Run } from "../../shared/client-doc.ts";
import { classifyLink } from "../../shared/links.ts";
import { Document, normalise, plainText, walk } from "../markdown/document.ts";
import { isBreak } from "../markdown/policy.ts";

type Style = Omit<Run, "text">;
interface Place {
  indent?: number;
  quote?: boolean;
}

/** Fenced code, code in a line, or a comment. */
const CODE_OR_COMMENT =
  /^[ \t>]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t>]*\1[`~]*[ \t]*$|$(?![\s\S]))|(?<!`)(`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?(?<!`)\2(?!`)|<!--[\s\S]*?(?:-->|$(?![\s\S]))/gm;
/**
 * Before the text is read: Markdown takes the whole line of a comment for HTML,
 * and ends it at a blank line. One in code is shown by whoever wrote it. One
 * that is not closed goes to the end, as in a browser.
 */
const withoutComments = (text: string) =>
  text.includes("<!--") ? text.replace(CODE_OR_COMMENT, (found) => (found.startsWith("<!--") ? "" : found)) : text;
/** A line break in the source is a space. */
const oneLine = (text: string) => text.replace(/\s*\n\s*/g, " ");

/** An address as it is written on paper. */
export const bareAddress = (url: string) => url.replace(/^(?:https?:\/\/|mailto:)/i, "").replace(/\/$/, "");

class Reader {
  readonly blocks: Block[] = [];
  readonly #doc: Document;
  /** Numbered lists seen so far. Shared by the texts of a document, so that each counts for itself. */
  readonly #nextList: () => number;

  constructor(doc: Document, nextList: () => number) {
    this.#doc = doc;
    this.#nextList = nextList;
  }

  read(nodes: readonly Nodes[], place: Place = {}): void {
    for (const node of nodes) this.#block(node, place);
  }

  #block(node: Nodes, place: Place): void {
    switch (node.type) {
      case "paragraph":
        this.#text(this.runs(node), place);
        return;
      // The document has its own headings.
      case "heading":
        this.#text(this.runs(node, { bold: true }), place);
        return;
      case "blockquote":
        this.read(node.children, { ...place, quote: true });
        return;
      case "list": {
        const list = node.ordered ? this.#nextList() : undefined;
        node.children.forEach((item, i) => {
          this.#item(item, list, list === undefined ? "•" : `${(node.start ?? 1) + i}.`, place);
        });
        return;
      }
      case "table": {
        const [head, ...rows] = node.children.map((row) => row.children.map((cell) => this.runs(cell)));
        if (!head) return;
        this.blocks.push({
          ...{ kind: "table", head, widths: head.map(() => 1) },
          rows: rows.map((row) => head.map((_, i) => [{ kind: "text", runs: row[i] ?? [] }])),
        });
        return;
      }
      case "thematicBreak":
        this.blocks.push({ kind: "rule" });
        return;
      case "html":
        this.#text([{ text: withoutComments(node.value) }], place);
        return;
      case "code":
      case "math":
        this.blocks.push({ kind: "code", text: node.value, ...place });
        return;
      default:
        // Definitions are read where they are used, and front matter is for programs.
        return;
    }
  }

  #text(runs: Run[], place: Place): void {
    if (runs.some(({ text }) => text.trim())) this.blocks.push({ kind: "text", runs, ...place });
  }

  #item({ checked, children }: ListItem, list: number | undefined, mark: string, place: Place): void {
    const [first, ...rest] = children;
    const starts = first?.type === "paragraph";
    const box = typeof checked === "boolean";
    this.blocks.push({
      ...{ kind: "item", mark: box ? (checked ? "☑" : "☐") : mark, runs: starts ? this.runs(first) : [], ...place },
      ...(list !== undefined && !box && { list }),
    });
    this.read(starts ? rest : children, { ...place, indent: (place.indent ?? 0) + 1 });
  }

  runs(parent: Parent, style: Style = {}): Run[] {
    return parent.children.flatMap((node) => this.#inline(node, style));
  }

  #inline(node: Nodes, style: Style): Run[] {
    switch (node.type) {
      case "text":
        return [{ ...style, text: oneLine(node.value) }];
      case "strong":
        return this.runs(node, { ...style, bold: true });
      case "emphasis":
        return this.runs(node, { ...style, italic: true });
      case "delete":
        return this.runs(node, { ...style, strike: true });
      case "inlineCode":
        return [{ ...style, text: oneLine(node.value), code: true }];
      case "inlineMath":
        return [{ ...style, text: `$${oneLine(node.value)}$` }];
      case "break":
        return [{ ...style, text: "\n" }];
      case "html": {
        if (isBreak(node.value)) return [{ ...style, text: "\n" }];
        const said = withoutComments(node.value);
        return said ? [{ ...style, text: oneLine(said) }] : [];
      }
      case "link":
        return this.#link(node, node.url, style);
      case "linkReference":
        return this.#link(node, this.#doc.facts.definitions.get(node.identifier)?.url ?? "", style);
      // Pictures stay in Acta.
      case "image":
      case "imageReference":
        return node.alt?.trim() ? [{ ...style, text: `[${oneLine(node.alt.trim())}]`, italic: true }] : [];
      case "footnoteReference": {
        const note = this.#doc.facts.notes.get(node.identifier);
        return note ? [{ ...style, text: `[${note.number}]` }] : [];
      }
      default:
        return [];
    }
  }

  /** The address is written beside the words: on the preview as on paper, it is not to be guessed. */
  #link(node: Parent, destination: string, style: Style): Run[] {
    const target = classifyLink(destination);
    if (target.kind !== "web" && target.kind !== "mail") return this.runs(node, style);
    const href = target.url;
    const said = this.runs(node, { ...style, href });
    if (bareAddress(plainText(node as Nodes).trim()).toLowerCase() === bareAddress(href).toLowerCase()) return said;
    return [...said, { ...style, text: ` (${bareAddress(href)})` }];
  }
}

/** Reads texts, each once however often the document is made again. */
export class Texts {
  readonly #read = new Map<string, Block[]>();
  readonly #tasks = new Map<string, Run[][]>();
  #lists = 0;
  readonly #nextList = () => ++this.#lists;

  blocks(text: string): Block[] {
    let blocks = this.#read.get(text);
    if (!blocks) {
      const doc = new Document(withoutComments(normalise(text)));
      const reader = new Reader(doc, this.#nextList);
      for (const part of doc.parts) {
        const root = doc.tree(part);
        if (root) reader.read(root.children);
        // Too much for the parser: as it was written.
        else reader.blocks.push({ kind: "code", text: part.source.trim() });
      }
      for (const { number, definition } of doc.facts.notes.values()) {
        const at = reader.blocks.length;
        reader.read(definition.children);
        const first = reader.blocks[at];
        if (first?.kind === "text") first.runs.unshift({ text: `[${number}] ` });
      }
      blocks = reader.blocks;
      this.#read.set(text, blocks);
    }
    return blocks;
  }

  /** What is not ticked yet in a text. */
  tasks(text: string): Run[][] {
    let tasks = this.#tasks.get(text);
    if (!tasks) {
      tasks = [];
      if (/\[[ \t]\]/.test(text)) {
        const doc = new Document(withoutComments(normalise(text)));
        const reader = new Reader(doc, this.#nextList);
        for (const part of doc.parts) {
          const root = doc.tree(part);
          if (!root) continue;
          walk(root, (node) => {
            const [first] = node.type === "listItem" && node.checked === false ? node.children : [];
            if (first?.type === "paragraph") tasks?.push(reader.runs(first));
          });
        }
      }
      this.#tasks.set(text, tasks);
    }
    return tasks;
  }
}

export const textOf = (runs: readonly Run[]): string =>
  runs
    .map(({ text }) => text)
    .join("")
    .replace(/\s+/g, " ")
    .trim();
