/**
 * A Markdown text ready to draw: its parts (split.ts), each parsed when asked,
 * and the facts that cross them, link definitions and footnotes. Everything is
 * found by the source of a part, so a changed text reparses what changed.
 */
import type { Definition, FootnoteDefinition, Nodes, Root } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { frontmatterFromMarkdown } from "mdast-util-frontmatter";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { mathFromMarkdown } from "mdast-util-math";
import { frontmatter } from "micromark-extension-frontmatter";
import { gfm } from "micromark-extension-gfm";
import { math } from "micromark-extension-math";
import { combineExtensions } from "micromark-util-combine-extensions";
import type { Extension, TokenizeContext, Tokenizer } from "micromark-util-types";
import { frontMatterEnd, partStarts } from "./split.ts";

/** Quotes, lists and notes inside each other, past which a part draws as plain text. */
export const MAX_DEPTH = 16;
/** Nesting of any kind the renderer follows. */
const MAX_TREE_DEPTH = 64;
/** A part with more than this, code aside, draws as plain text: some parse in quadratic time. */
const MAX_PROSE = 256 * 1024;
/** ... and so does one with a paragraph of more brackets and emphasis signs than this, the worst of them. */
const MAX_SIGNS = 4_000;

export interface Part {
  /** Where it starts in the text. */
  readonly from: number;
  readonly source: string;
}

export interface Note {
  number: number;
  definition: FootnoteDefinition;
  /** The source its positions point into. */
  part: Part;
  /** Whether the text has a reference to it. */
  cited: boolean;
}

export interface Facts {
  /** Link definitions by identifier; the first one counts. */
  definitions: Map<string, Definition>;
  /** Footnotes by identifier: cited ones in order of citation, then the others. */
  notes: Map<string, Note>;
}

/** Line endings as LF, no byte order mark: the offsets of everything below. */
export const normalise = (text: string): string => text.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");

const MDAST = [
  // Without its second look for addresses in the text, which would make a link of an escaped one.
  gfmFromMarkdown().map((extension) => ({ ...extension, transforms: [] })),
  mathFromMarkdown(),
  frontmatterFromMarkdown(["yaml", "toml"]),
];
const INLINE = combineExtensions([gfm(), math()]);
const START = combineExtensions([INLINE, frontmatter(["yaml", "toml"])]);

/** A link to a heading, or a definition that leads to one. */
export const LEADS_INSIDE = /\]\(\s*<?#|\]:\s*<?#/;

/** Names headings as GitHub does: a name already given takes `-1`, then `-2`. */
export function slugger(): (heading: string) => string {
  const given = new Map<string, number>();
  return (heading) => {
    const name = heading
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "")
      .replaceAll(" ", "-");
    let slug = name;
    let count = given.get(name) ?? 0;
    while (given.has(slug)) {
      count += 1;
      slug = `${name}-${count}`;
    }
    given.set(name, count);
    given.set(slug, given.get(slug) ?? 0);
    return slug;
  };
}

/** The name of the heading `#name` leads to, in any case. */
export function anchorOf(destination: string): string {
  const name = destination.trim().slice(1);
  try {
    return decodeURIComponent(name).toLowerCase();
  } catch {
    return name.toLowerCase();
  }
}

/** Where a node of a part is in the whole text. */
export const at = (part: Part, { position }: Nodes): { from: number; to: number } => ({
  from: part.from + (position?.start.offset ?? 0),
  to: part.from + (position?.end.offset ?? 0),
});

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

/** Makes the parser know the definitions of the other parts, before it reads anything. */
function knowing(links: Iterable<string>, notes: Iterable<string>): Extension {
  function tokenize(this: TokenizeContext, _effects: unknown, _ok: unknown, nok: unknown) {
    // The parser keeps them in upper case, the tree in lower case.
    for (const id of links) this.parser.defined.push(id.toUpperCase());
    this.parser.gfmFootnotes ??= [];
    for (const id of notes) this.parser.gfmFootnotes.push(id.toUpperCase());
    return nok;
  }
  let done = false;
  return {
    document: {
      null: {
        tokenize: tokenize as unknown as Tokenizer,
        previous: () => {
          const first = !done;
          done = true;
          return first;
        },
      },
    },
  };
}

const NO_HEADINGS: ReadonlyMap<string, number> = new Map();

export class Document {
  readonly text: string;
  readonly parts: Part[];
  readonly facts: Facts;
  /** What the facts are, as a key: a part that uses brackets depends on it. */
  private readonly known: string;
  private readonly trees: Map<string, Root | null>;
  private headings: Map<string, number> | undefined;

  /** `previous` lends its trees to the parts that did not change. */
  constructor(text: string, previous?: Document) {
    this.text = text;
    const starts = partStarts(text);
    this.parts = starts.map((from, i) => ({ from, source: text.slice(from, starts[i + 1] ?? text.length) }));

    this.facts = { definitions: new Map(), notes: new Map() };
    this.known = "";
    this.trees = new Map();
    const lent = previous?.known === "" ? previous.trees : undefined;
    const { definitions } = this.facts;
    const found = new Map<string, Omit<Note, "number" | "cited">>();
    for (const part of this.parts) {
      if (!part.source.includes("]:")) continue;
      const root = lent?.get(this.key(part)) ?? this.parse(part);
      if (!root) continue;
      walk(root, (node) => {
        if (node.type === "definition" && !definitions.has(node.identifier)) definitions.set(node.identifier, node);
        if (node.type === "footnoteDefinition" && !found.has(node.identifier)) {
          found.set(node.identifier, { definition: node, part });
        }
      });
    }
    this.known = JSON.stringify([[...definitions.keys()], [...found.keys()]]);
    if (this.known === "[[],[]]") this.known = "";
    if (this.known !== "") this.trees = new Map();
    for (const part of this.parts) {
      const key = this.key(part);
      const tree = previous?.trees.get(key);
      if (tree !== undefined) this.trees.set(key, tree);
    }

    if (found.size === 0) return;
    const { notes } = this.facts;
    const add = (id: string, cited: boolean) => {
      const note = found.get(id);
      if (note && !notes.has(id)) notes.set(id, { ...note, number: notes.size + 1, cited });
    };
    for (const part of this.parts) {
      const root = part.source.includes("[^") && this.tree(part);
      if (root) walk(root, (node) => node.type === "footnoteReference" && add(node.identifier, true));
    }
    for (const id of found.keys()) add(id, false);
  }

  /** Where each heading starts, by the name a link in the text gives it. Nothing when no link asks for one. */
  get anchors(): ReadonlyMap<string, number> {
    return LEADS_INSIDE.test(this.text) ? this.headingsByName : NO_HEADINGS;
  }

  /** The same, for what leads there from outside the text: every part is read. */
  get headingsByName(): ReadonlyMap<string, number> {
    if (this.headings) return this.headings;
    this.headings = new Map();
    const slug = slugger();
    for (const part of this.parts) {
      const root = this.tree(part);
      if (!root) continue;
      walk(root, (node) => {
        if (node.type === "heading") this.headings?.set(slug(plainText(node)), at(part, node).from);
      });
    }
    return this.headings;
  }

  /** The tree of a part, its positions from the part's start; `null` when it draws as plain text. */
  tree(part: Part): Root | null {
    const key = this.key(part);
    let tree = this.trees.get(key);
    if (tree === undefined) {
      tree = this.parse(part);
      this.trees.set(key, tree);
    }
    return tree;
  }

  /** Whether drawing `part` now takes no parse. */
  parsed(part: Part): boolean {
    return this.trees.has(this.key(part));
  }

  /** Says whether a part drawn for another text can stay as it is. */
  key(part: Part): string {
    // Front matter exists at the start of a text only.
    const start = part.from === 0 && /^(---|\+\+\+)/.test(part.source) ? "^" : "";
    return `${start}${part.source.includes("[") ? this.known : ""}\n${part.source}`;
  }

  private parse(part: Part): Root | null {
    const { source } = part;
    if (tooCostly(source)) return null;
    // Asked for when there is none, front matter makes the parser miss a list or a quote that follows.
    const extensions = [part.from === 0 && frontMatterEnd(source) > 0 ? START : INLINE];
    if (this.known) {
      const [links, notes] = JSON.parse(this.known) as [string[], string[]];
      extensions.push(knowing(links, notes));
    }
    const root = fromMarkdown(source, { extensions, mdastExtensions: MDAST });
    return shallow(root) ? root : null;
  }
}

/** Visits `root` and what it holds in reading order, without recursion. */
export function walk(root: Nodes, visit: (node: Nodes) => void): void {
  const stack: Nodes[] = [root];
  for (let node = stack.pop(); node; node = stack.pop()) {
    visit(node);
    if ("children" in node) for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i] as Nodes);
  }
}

function shallow(root: Root): boolean {
  let level: Nodes[] = [root];
  for (let depth = 0; level.length > 0; depth++) {
    if (depth > MAX_TREE_DEPTH) return false;
    level = level.flatMap((node) => ("children" in node ? (node.children as Nodes[]) : []));
  }
  return true;
}

/**
 * Whether the parse would take too long: its cost grows with the square of the
 * signs of a paragraph, and of the containers one line opens (each `>`, list marker and
 * footnote label counts one, and so do two columns of indent before them).
 */
export function tooCostly(text: string): boolean {
  let fence: { char: string; run: number; indent: number } | null = null;
  /** A fence may have ended with the list that held it: from there on, all counts. */
  let unsure = false;
  let prose = 0;
  let signs = 0;
  for (const line of text.split("\n")) {
    const indent = line.search(/\S/);
    const mark = /^ *(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence && indent >= 0 && indent < fence.indent) {
      fence = null;
      unsure = true;
    }
    if (fence) {
      const closes = mark?.[0] === fence.char && mark.length >= fence.run && !line.trim().slice(mark.length);
      if (closes) fence = null;
      continue;
    }
    // Backticks after a fence of backticks make it running text.
    if (mark && !unsure && indent < 4 && !(mark[0] === "`" && line.slice(indent + mark.length).includes("`"))) {
      fence = { char: mark[0] ?? "", run: mark.length, indent };
      continue;
    }
    prose += line.length + 1;
    // A blank line or a marker starts another paragraph.
    if (indent < 0 || /^\s*(?:[-*+]|\d{1,9}[.)])\s/.test(line)) signs = 0;
    for (const c of line) if (c === "[" || c === "*" || c === "_") signs += 1;
    if (prose > MAX_PROSE || signs > MAX_SIGNS) return true;
    let depth = 0;
    const containers = /[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t]|$)|\[\^[^[\]]+\]:)/y;
    while (containers.exec(line)) depth += 1;
    const columns = (/^[ \t]*/.exec(line)?.[0] ?? "").replaceAll("\t", "    ").length;
    if (depth > 0 && depth + Math.floor(columns / 2) > MAX_DEPTH) return true;
  }
  return false;
}
