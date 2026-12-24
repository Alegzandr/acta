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
/** A single block larger than this, code aside, draws as plain text: some parse in quadratic time. */
const MAX_PART = 256 * 1024;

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

export class Document {
  readonly text: string;
  readonly parts: Part[];
  readonly facts: Facts;
  /** What the facts are, as a key: a part that uses brackets depends on it. */
  private readonly known: string;
  private readonly trees: Map<string, Root | null>;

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
    const found = new Map<string, Omit<Note, "number">>();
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
    const add = (id: string) => {
      const note = found.get(id);
      if (note && !notes.has(id)) notes.set(id, { ...note, number: notes.size + 1 });
    };
    for (const part of this.parts) {
      const root = part.source.includes("[^") && this.tree(part);
      if (root) walk(root, (node) => node.type === "footnoteReference" && add(node.identifier));
    }
    for (const id of found.keys()) add(id);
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
    if (tooDeep(source) || (source.length > MAX_PART && !/^\s{0,3}(```|~~~|\$\$|---|\+\+\+)/.test(source))) return null;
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
 * Whether some line opens more than MAX_DEPTH containers: each `>`, list
 * marker and footnote label counts one, and so do two columns of indent before
 * them. Checked before the parse, whose cost grows with the square of it.
 */
export function tooDeep(text: string): boolean {
  let fence: { char: string; run: number } | null = null;
  for (const line of text.split("\n")) {
    const mark = /^ *(`{3,}|~{3,})/.exec(line);
    if (fence) {
      const run = mark?.[1] ?? "";
      if (run[0] === fence.char && run.length >= fence.run && !line.trim().slice(run.length)) fence = null;
      continue;
    }
    if (mark?.[1] && line.search(/\S/) < 4) {
      fence = { char: mark[1][0] ?? "", run: mark[1].length };
      continue;
    }
    const [indent = ""] = /^[ \t]*/.exec(line) ?? [];
    let depth = 0;
    const containers = /[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t]|$)|\[\^[^[\]]+\]:)/y;
    while (containers.exec(line)) depth += 1;
    if (depth > 0 && depth + Math.floor(indent.replaceAll("\t", "    ").length / 2) > MAX_DEPTH) return true;
  }
  return false;
}
