import { expect, test } from "vitest";
import { cut } from "../src/renderer/editor/blocks.ts";
import { Outline } from "../src/renderer/editor/outline.ts";
import { sourceStyles } from "../src/renderer/editor/source.ts";
import { Document } from "../src/renderer/markdown/document.ts";

const open = (text: string) => new Outline(new Document(text));
const all = (outline: Outline) => outline.document.parts.flatMap((_, i) => cut(outline, i));
const blocks = (text: string) => all(open(text)).map(({ kind, from, to }) => [kind, text.slice(from, to)]);
const gaps = (text: string) => all(open(text)).map(({ gap }) => gap);

test("blocks are whole lines", () => {
  expect(blocks("# Title\n\nSome *text*\nwrapped.\n\n---\n\n```rust\nfn a() {}\n```\n")).toEqual([
    ["heading", "# Title"],
    ["paragraph", "Some *text*\nwrapped."],
    ["thematicBreak", "---"],
    ["code", "```rust\nfn a() {}\n```"],
  ]);
});

test("lists are cut into items", () => {
  expect(blocks("- a\n  more\n  - b\n  - c\n- d\n\n1) e\n")).toEqual([
    ["listItem", "- a\n  more"],
    ["listItem", "  - b"],
    ["listItem", "  - c"],
    ["listItem", "- d"],
    ["listItem", "1) e"],
  ]);
  expect(blocks("- - a\n")).toEqual([["listItem", "- - a"]]);
  expect(blocks("- a\n- \n")).toEqual([
    ["listItem", "- a"],
    ["listItem", "- "],
  ]);
  expect(blocks("- a\n  - b\n\n  after\n")).toEqual([
    ["listItem", "- a"],
    ["listItem", "  - b"],
    ["paragraph", "  after"],
  ]);
});

test("a quote, a table and front matter are whole", () => {
  expect(blocks("---\ntitle: Alexandre\n---\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n> a\n>\n> - b\n")).toEqual([
    ["yaml", "---\ntitle: Alexandre\n---"],
    ["table", "| a | b |\n|---|---|\n| 1 | 2 |"],
    ["blockquote", "> a\n>\n> - b"],
  ]);
});

test("the space above each block is that of reading", () => {
  expect(gaps("a\n\nb\n")).toEqual(["none", "block"]);
  expect(gaps("a\n\n- b\n- c\n  - d\n  - e\n- f\n\ng\n")).toEqual([
    "none",
    "block",
    "item",
    "item",
    "item",
    "item",
    "block",
  ]);
  expect(gaps("- b\n- c\n  - d\n  - e\n\n- f\n")).toEqual(["none", "block", "item", "item", "block"]);
  expect(gaps("a\n\n### h\n\n---\n")).toEqual(["none", "heading", "after-heading"]);
  expect(gaps("## h\ntext\n# i\n")).toEqual(["none", "after-heading", "title"]);
  expect(gaps("- a\n  - b\n\n  ## h\n")).toEqual(["none", "item", "block"]);
});

function styles(text: string): string[] {
  const outline = open(text);
  const block = all(outline)[0];
  if (!block) throw new Error("no block");
  return sourceStyles(outline, block).map(({ from, to, style }) => `${style}:${text.slice(from, to)}`);
}

test("signs stand back and content keeps its style", () => {
  expect(styles("**Keys** see [ADR](https://e.org/a) `x` \\* &amp; https://e.org").sort()).toEqual(
    [
      "syntax:**",
      "syntax:**",
      "strong:Keys",
      "syntax:[",
      "syntax:](https://e.org/a)",
      "link:ADR",
      "syntax:`",
      "syntax:`",
      "code:x",
      "syntax:\\",
      "syntax:&amp;",
      "link:https://e.org",
    ].sort(),
  );
  expect(styles("## Title ##")).toEqual(["syntax:## ", "syntax: ##"]);
  expect(styles("Title\n===")).toEqual(["syntax:==="]);
  expect(styles("- [ ] task")).toEqual(["marker:- ", "syntax:[ ]"]);
  expect(styles("> quoted *a*\n> > more")).toEqual(
    expect.arrayContaining(["syntax:> ", "syntax:*", "emphasis:a", "syntax:*"]),
  );
  const table = styles("| a | `b\\|c` |\n|---|---|\n| 1 | 2 |");
  expect(table).toContain("syntax:|---|---|");
  expect(table.filter((style) => style === "syntax:|")).toHaveLength(6);
  expect(styles("```rust\nfn a() {}\n```")).toEqual(["syntax:```rust", "syntax:```"]);
  expect(styles("[a]: https://e.org")).toEqual(["syntax:[a]: https://e.org"]);
});
