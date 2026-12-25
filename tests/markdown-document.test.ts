import fs from "node:fs";
import type { Nodes } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { frontmatterFromMarkdown } from "mdast-util-frontmatter";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { mathFromMarkdown } from "mdast-util-math";
import { frontmatter } from "micromark-extension-frontmatter";
import { gfm } from "micromark-extension-gfm";
import { math } from "micromark-extension-math";
import { describe, expect, test } from "vitest";
import { Document, MAX_DEPTH, normalise, tooCostly } from "../src/renderer/markdown/document.ts";
import { frontMatterEnd, partStarts } from "../src/renderer/markdown/split.ts";

const fixtures = new URL("./fixtures/markdown/", import.meta.url);
const read = (name: string) => fs.readFileSync(new URL(name, fixtures), "utf8");
const corpus = fs.readdirSync(new URL("corpus/", fixtures)).map((name) => read(`corpus/${name}`));
const examples = ["commonmark-0.31.2.json", "gfm-0.29-extensions.json"].flatMap((name) =>
  (JSON.parse(read(name)) as { markdown: string }[]).map((example) => example.markdown),
);

const MDAST = [
  gfmFromMarkdown().map((extension) => ({ ...extension, transforms: [] })),
  mathFromMarkdown(),
  frontmatterFromMarkdown(["yaml", "toml"]),
];
const whole = (text: string) =>
  fromMarkdown(text, {
    extensions: [gfm(), math(), ...(frontMatterEnd(text) > 0 ? [frontmatter(["yaml", "toml"])] : [])],
    mdastExtensions: MDAST,
  });

/** A tree as text, its offsets moved by `from`. */
function print(node: Nodes, from = 0): string {
  const { position, children, ...rest } = node as Nodes & { children?: Nodes[] };
  const at = position ? `${(position.start.offset ?? 0) + from}-${(position.end.offset ?? 0) + from}` : "-";
  return `${at} ${JSON.stringify(rest)}[${children?.map((child) => print(child, from)).join(",") ?? ""}]`;
}
const inParts = (text: string) => {
  const document = new Document(text);
  return document.parts.flatMap((part) => (document.tree(part)?.children ?? []).map((node) => print(node, part.from)));
};
const inOne = (text: string) => whole(text).children.map((node) => print(node));

describe("a text in parts", () => {
  test("reads as the whole: every example, alone and after any other", () => {
    for (const text of [...corpus, ...examples]) {
      if (tooCostly(text)) continue;
      expect(inParts(text), JSON.stringify(text)).toEqual(inOne(text));
    }
    // Pairs, a different neighbour each time: what one leaves open reaches the next.
    for (const step of [1, 7, 101]) {
      for (let i = 0; i < examples.length; i++) {
        const text = `${examples[i]}\n${examples[(i * step + step) % examples.length]}\n\nAlexandre\n`;
        if (!tooCostly(text)) expect(inParts(text), JSON.stringify(text)).toEqual(inOne(text));
      }
    }
  });

  test("a hostile mix of lines reads as the whole", () => {
    const lines = [
      "", "", "", "a", "- a", "  b", "    c", "1. d", "   ```", "```", "```js", "  ```", "~~~", "> q", "> ```",
      "- ```", "$$", "  $$", "# h", "<!-- x", "-->", "  <!--", "<div>", "<pre>", "</pre>", "[^n]: note", "[^n]", "[r]",
      "[r]: /x", "| a | b |", "|---|---|", "---", "\tcode", "1) e", "      ```",
    ]; // biome-ignore format: a grid of lines
    let seed = 7;
    const next = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor((seed / 2147483648) * n);
    };
    for (let i = 0; i < 1_500; i++) {
      const text = Array.from({ length: 3 + next(12) }, () => lines[next(lines.length)]).join("\n");
      expect(inParts(text), JSON.stringify(text)).toEqual(inOne(text));
    }
  });

  test("a long text is cut at its blocks", () => {
    const text = `# Plan\n\n${"Alexandre writes.\n\n```\ncode\n\nmore\n```\n\n- one\n\n- two\n\n".repeat(50)}`;
    expect(partStarts(text).length).toBe(151);
  });
});

test("a hostile text shows as plain text instead of holding the page", () => {
  const start = performance.now();
  const hostile = [
    "[a](b".repeat(50_000),
    "[a]".repeat(80_000),
    "a_b*c".repeat(50_000),
    `\`\`\`\n\`\`\`\n${"a b [c](d) ".repeat(30_000)}`,
    `- a\n\n  \`\`\`\nout\n${"a [c](d) ".repeat(30_000)}`,
    `  \`\`\`\nin\n\`\`\`\n${"a [c](d) ".repeat(30_000)}`,
    `---\n${"a [c](d) ".repeat(30_000)}`,
  ];
  for (const text of hostile) {
    const document = new Document(text);
    expect(document.parts.some((part) => document.tree(part) === null)).toBe(true);
  }
  expect(performance.now() - start).toBeLessThan(5_000);
  const code = new Document(`\`\`\`js\n${"list[0] = [1];\n".repeat(30_000)}\`\`\`\n`);
  expect(code.parts.map((part) => code.tree(part)?.children[0]?.type)).toEqual(["code"]);
});

describe("facts across parts", () => {
  test("footnotes are numbered by first citation, uncited ones last", () => {
    const { facts } = new Document(
      "B[^b] then A[^a] and B again[^b].\n\n[^c]: Never cited.\n\n[^a]: Note A.\n\n[^b]: Note B\n    continued.\n\n[^b]: Twice.\n",
    );
    expect([...facts.notes].map(([id, note]) => [id, note.number])).toEqual([
      ["b", 1],
      ["a", 2],
      ["c", 3],
    ]);
  });

  test("a link finds its definition in another part", () => {
    const document = new Document("See [the plan][p].\n\n[p]: https://example.com/plan\n");
    expect(document.facts.definitions.get("p")?.url).toBe("https://example.com/plan");
    const [first] = document.parts;
    expect(first && JSON.stringify(document.tree(first))).toContain("linkReference");
  });

  test("an edit keeps the trees of the other parts", () => {
    const before = new Document("One.\n\nTwo.\n\nThree [x].\n");
    for (const part of before.parts) before.tree(part);
    const after = new Document("One.\n\nTwo and a half.\n\nThree [x].\n", before);
    expect(after.parts.map((part) => after.parsed(part))).toEqual([true, false, true]);
    // A new definition changes what the last one is.
    const defined = new Document("One.\n\nTwo.\n\nThree [x].\n\n[x]: /y\n", after);
    expect(defined.parts.map((part) => defined.parsed(part)).slice(0, 3)).toEqual([true, false, false]);
  });
});

test("line endings and a byte order mark", () => {
  expect(normalise("\ufeffa\r\nb\rc\n")).toBe("a\nb\nc\n");
});

test("what is nested too deep is never parsed", () => {
  const start = performance.now();
  for (const deep of [
    ">".repeat(100_000),
    `${"- ".repeat(50_000)}a`,
    `${"1. ".repeat(MAX_DEPTH + 1)}a`,
    `${"[^a]: ".repeat(5_000)}x`,
    Array.from({ length: 40 }, (_, i) => `${"  ".repeat(i)}- x`).join("\n"),
    `${"*".repeat(4_000)}a${"*".repeat(4_000)}`,
  ]) {
    const document = new Document(deep);
    expect(document.parts.map((part) => document.tree(part))).toEqual([null]);
  }
  expect(performance.now() - start).toBeLessThan(5_000);
  for (const fine of [
    "- ".repeat(MAX_DEPTH),
    "> ".repeat(MAX_DEPTH),
    "[^1]: [link][x] and [^2]",
    `\`\`\`\n${"> ".repeat(99)}\n\`\`\``,
  ]) {
    expect(tooCostly(fine)).toBe(false);
  }
});
