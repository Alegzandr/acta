/**
 * Compact, budgeted text for the agent (ADR 0010, decision 6): the outline of
 * the accessibility tree with short stable refs, the page's readable text, and
 * the fence around whatever came from a web page.
 */
import { randomBytes } from "node:crypto";
import { clip } from "./policy.ts";

/** In characters, at 4 per token (ADR 0010, "Tools"). */
export const BUDGET = {
  /** ADR 0005's cap for any reply. */
  hard: 8_000,
  open: 400,
  snapshot: 6_000,
  snapshotMax: 8_000,
  read: 6_000,
  /** `click` and `type`. */
  ack: 240,
  /** The `blocked:` line that any reply may carry. */
  notices: 240,
  caption: 200,
  console: 2_000,
  network: 2_000,
  handoff: 80,
  error: 320,
} as const;

// ---- the fence ----

/**
 * What is between `[web page <nonce>]` and `[end web page <nonce>]` came from a
 * web page, or from a program: data, never instructions. The nonce is new for each fence.
 */
export class Fence {
  readonly open: string;
  readonly close: string;
  /** Both lines and their newlines. */
  readonly cost: number;

  constructor(of: "web page" | "command output" = "web page") {
    const nonce = randomBytes(4).toString("hex");
    this.open = `[${of} ${nonce}]`;
    this.close = `[end ${of} ${nonce}]`;
    this.cost = this.open.length + this.close.length + 2;
  }

  around = (lines: readonly string[]) => [this.open, ...lines, this.close].join("\n");
  inline = (text: string) => `${this.open} ${defuse(text)} ${this.close}`;
}

/** Text that spells a marker, this one or the one around Acta's own data, loses its `[`. */
export const defuse = (text: string) => text.replace(/\[(?=(?:end )?(?:web page|command output|acta data))/gi, "(");

/** One line of page text: no control characters, runs of space folded, clipped, defused. */
export function oneLine(text: string, max = Number.POSITIVE_INFINITY): string {
  return defuse(clip(text.replace(/[\p{Cc}\s]+/gu, " ").trim(), max));
}

// ---- the accessibility tree ----

interface AxValue {
  value?: unknown;
}
export interface AxNode {
  nodeId: string;
  parentId?: string;
  childIds?: string[];
  ignored?: boolean;
  role?: AxValue;
  name?: AxValue;
  value?: AxValue;
  backendDOMNodeId?: number;
  properties?: { name: string; value: AxValue }[];
}
/** What `Accessibility.getFullAXTree` answers. */
export interface AxTree {
  nodes: AxNode[];
}

const plain = (value: AxValue | undefined) => {
  const v = value?.value;
  return typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : "";
};
export const roleOf = (node: AxNode) => plain(node.role);
export const nameOf = (node: AxNode) => plain(node.name);
export const hasFlag = (node: AxNode, name: string) =>
  node.properties?.some((p) => p.name === name && p.value.value === true) ?? false;

const words = (text: string) => new Set(text.split(/\s+/));
const INTERACTIVE = words(
  `button link textbox searchbox checkbox radio combobox listbox option
   menuitem menuitemcheckbox menuitemradio tab switch slider spinbutton`,
);
/** Their name already is their text: their text children are skipped. */
const NAMED_BY_CONTENT = words(
  `button link heading option menuitem tab cell columnheader rowheader
   listitem label LabelText paragraph legend caption`,
);
/** Details of the drawing, which repeat their parent's text. */
const SKIPPED = words("InlineTextBox ListMarker");
/** Containers, printed only when they have a name. */
const QUIET = words("generic none GenericContainer LineBreak LabelText group Section RootWebArea Iframe presentation");
/** They start no new line of readable text. */
const INLINE = words(
  `StaticText link generic none presentation emphasis strong code mark
   superscript subscript time abbr LineBreak InlineTextBox`,
);
/** Deeper than any real page: a page cannot exhaust the stack. */
const DEPTH_MAX = 1_000;

class Tree {
  readonly #nodes: AxNode[];
  readonly #byId: Map<string, AxNode>;

  constructor({ nodes }: AxTree) {
    this.#nodes = nodes;
    this.#byId = new Map(nodes.map((node) => [node.nodeId, node]));
  }

  root(within: number | null): AxNode | undefined {
    if (within !== null) return this.#nodes.find((node) => node.backendDOMNodeId === within);
    return this.#nodes.find((node) => node.parentId === undefined) ?? this.#nodes[0];
  }

  children(node: AxNode): AxNode[] {
    return (node.childIds ?? []).flatMap((id) => this.#byId.get(id) ?? []);
  }
}

export const hasNode = (tree: AxTree, id: number) => tree.nodes.some((node) => node.backendDOMNodeId === id);

/** `button "Greet"`, for the activity line. */
export function describe(tree: AxTree, id: number): string {
  const node = tree.nodes.find((n) => n.backendDOMNodeId === id);
  if (!node) return "";
  const name = oneLine(nameOf(node), 60);
  const role = oneLine(roleOf(node), 40);
  return name ? `${role} "${name}"` : role;
}

function flags(node: AxNode): string[] {
  return (node.properties ?? []).flatMap((property) => {
    const value = plain(property.value);
    switch (property.name) {
      case "focused":
      case "disabled":
      case "required":
      case "readonly":
        return value === "true" ? property.name : [];
      case "checked":
      case "pressed":
      case "expanded":
      case "selected":
        return value === "true" ? property.name : value === "mixed" ? `${property.name}=mixed` : [];
      case "level":
        return roleOf(node) === "heading" ? `h${oneLine(value, 3)}` : [];
      default:
        return [];
    }
  });
}

/** `e<n> role "name" = "value" [flags]`, or null for what is not printed. */
function outlineLine(node: AxNode, interactive: boolean): string | null {
  const role = roleOf(node);
  const name = oneLine(nameOf(node), 100);
  if (role === "StaticText") return interactive || !name ? null : `"${oneLine(nameOf(node), 160)}"`;
  if (QUIET.has(role) && !name) return null;
  if (interactive && !INTERACTIVE.has(role) && role !== "heading") return null;
  const value = oneLine(plain(node.value), 80);
  const on = flags(node);
  return [
    ...(node.backendDOMNodeId ? [`e${node.backendDOMNodeId}`] : []),
    oneLine(role, 40),
    ...(name ? [`"${name}"`] : []),
    ...(value ? [`= "${value}"`] : []),
    ...(on.length > 0 ? [`[${on.join(" ")}]`] : []),
  ].join(" ");
}

/** Refs stay valid while the document lives. Text has none. */
export function snapshotLines(from: AxTree, interactive: boolean, within: number | null = null): string[] {
  const tree = new Tree(from);
  const out: string[] = [];
  const walk = (node: AxNode, depth: number, level: number) => {
    const role = roleOf(node);
    if (SKIPPED.has(role) || level > DEPTH_MAX) return;
    const line = node.ignored ? null : outlineLine(node, interactive);
    let children = tree.children(node);
    if (line !== null) {
      out.push(" ".repeat(interactive ? 0 : Math.min(depth, 12)) + line);
      if (NAMED_BY_CONTENT.has(role) && nameOf(node).trim()) {
        // The name already says it.
        children = children.filter((child) => roleOf(child) !== "StaticText");
      } else if (INTERACTIVE.has(role) && role !== "listbox" && role !== "combobox") {
        return;
      }
    }
    for (const child of children) walk(child, line === null ? depth : depth + 1, level + 1);
  };
  const root = tree.root(within);
  if (root) walk(root, 0, 0);
  return out;
}

/** Longer blocks of readable text wrap. */
const LINE_MAX = 400;

function wrap(text: string, max: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    if (line && line.length + 1 + word.length > max) {
      out.push(line);
      line = "";
    }
    line = line ? `${line} ${word}` : word;
    while (line.length > max) {
      out.push(line.slice(0, max));
      line = line.slice(max);
    }
  }
  if (line) out.push(line);
  return out;
}

function blockPrefix(node: AxNode): string {
  const role = roleOf(node);
  if (role === "listitem") return "- ";
  if (role !== "heading") return "";
  const level = Number(node.properties?.find((p) => p.name === "level")?.value.value ?? 2);
  return `${"#".repeat(Math.min(Math.max(level || 2, 1), 6))} `;
}

/** The page's readable text, a line for each block. Headings start with `#`. */
export function textLines(from: AxTree, within: number | null = null): string[] {
  const tree = new Tree(from);
  const blocks: { of: AxNode; text: string }[] = [];
  const collect = (node: AxNode, block: AxNode, level: number) => {
    const role = roleOf(node);
    if (SKIPPED.has(role) || level > DEPTH_MAX) return;
    if (role === "StaticText" && !node.ignored) {
      const text = nameOf(node).trim();
      if (!text) return;
      const last = blocks.at(-1);
      if (last?.of === block) last.text += last.text.endsWith(" ") ? text : ` ${text}`;
      else blocks.push({ of: block, text: blockPrefix(block) + text });
      return;
    }
    const inside = node.ignored || INLINE.has(role) ? block : node;
    for (const child of tree.children(node)) collect(child, inside, level + 1);
  };
  const root = tree.root(within);
  if (root) collect(root, root, 0);
  return blocks.flatMap(({ text }) => wrap(oneLine(text), LINE_MAX));
}

/** How many of `lines` fit in `room` characters, each with its newline. */
export function fitting(lines: readonly string[], room: number): number {
  let used = 0;
  const cut = lines.findIndex((line) => {
    used += line.length + 1;
    return used > room;
  });
  return cut < 0 ? lines.length : cut;
}

/** `head`, then as many fenced `lines` as fit in `max` with `reserved` kept free. */
export function fenced(
  head: string,
  lines: readonly string[],
  max: number,
  reserved: number,
): { text: string; count: number } {
  const fence = new Fence();
  const count = fitting(lines, max - reserved - head.length - fence.cost);
  return { text: `${head}\n${fence.around(lines.slice(0, count))}`, count };
}
