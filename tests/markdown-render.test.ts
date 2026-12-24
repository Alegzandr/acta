// @vitest-environment jsdom
import fs from "node:fs";
import { describe, expect, test } from "vitest";
import { Document, normalise } from "../src/renderer/markdown/document.ts";
import { expandTabs } from "../src/renderer/markdown/highlight.ts";
import { drawNotes, drawPart } from "../src/renderer/markdown/render.ts";
import { translator } from "../src/shared/i18n/index.ts";

const fixtures = `${import.meta.dirname}/fixtures/markdown/`;
const read = (name: string) => fs.readFileSync(fixtures + name, "utf8");
const t = translator("en");

function draw(text: string, paths = false): HTMLElement {
  const doc = new Document(normalise(text));
  const host = document.createElement("div");
  for (const part of doc.parts) host.append(...drawPart(doc, part, { t, paths }));
  const notes = drawNotes(doc, { t, paths });
  if (notes) host.append(notes);
  return host;
}

const TAGS =
  "p h1 h2 h3 h4 h5 h6 blockquote ul ol li pre code hr table thead tbody tr th td em strong del a img br input".split(
    " ",
  );
/** The HTML of an example, where any tag Markdown has no mark for stays the text it is. */
const known = (html: string) =>
  html.replace(/<(\/?)([^\s>/]*)/g, (all, slash, name) => (TAGS.includes(name) ? all : `&lt;${slash}${name}`));

/** Where a link leads, as shown or as written. */
function address(link: Element): string {
  const missing = /^No heading “(.*)” on this page$/.exec(link.getAttribute("data-tip") ?? "")?.[1];
  if (missing !== undefined) return `#${missing}`;
  const written = link.getAttribute("href") ?? link.getAttribute("data-tip")?.split("\n").at(-1) ?? "";
  const url = /^https?:/i.test(written) ? (URL.parse(written)?.href ?? written) : written;
  return url.replace(/(%[0-9a-f]{2})+/gi, (bytes) => Buffer.from(bytes.replaceAll("%", ""), "hex").toString());
}

const BLOCKS = new Set("P H1 H2 H3 H4 H5 H6 BLOCKQUOTE UL OL LI HR TABLE THEAD TBODY TR TH TD".split(" "));

/**
 * Drawn nodes as text, the same for our nodes and for the HTML of the
 * CommonMark examples: white space as it shows, links and images with their
 * decoded address, a block of code with its language.
 */
function outline(host: ParentNode): string {
  const lines: string[] = [];
  let run = "";
  const end = () => {
    const text = run.replace(/[ \n\t]+/g, " ").replace(/ ?⏎ ?/g, "⏎");
    if (text.trim()) lines.push(text.trim().replace(/⏎$/, ""));
    run = "";
  };
  const visit = (node: Node) => {
    if (node.nodeType === 3) run += node.textContent;
    if (!(node instanceof Element)) return;
    const name = node.tagName;
    if (name === "svg" || name === "BUTTON") return;
    const pre = name === "PRE" ? node : node.matches(".md-code") ? node.querySelector("pre") : null;
    if (pre) {
      end();
      const language =
        node.querySelector(".md-code-label")?.textContent ??
        /language-(.*)/.exec(pre.firstElementChild?.className ?? "")?.[1] ??
        "";
      const code = node === pre ? expandTabs((pre.textContent ?? "").replace(/\n$/, "")) : pre.textContent;
      lines.push(`code ${language.split(/\s/)[0]} ${JSON.stringify(code)}`);
    } else if (name === "BR") run += "⏎";
    else if (name === "INPUT" || node.matches(".md-check")) {
      const checked = node.hasAttribute("checked") || node.getAttribute("aria-checked") === "true";
      run += checked ? "[x] " : "[ ] ";
    } else if (name === "IMG") run += `![${node.getAttribute("alt")}]`;
    else if (node.matches(".md-image")) run += `![${node.textContent === "Image" ? "" : node.textContent}]`;
    else if (BLOCKS.has(name) || node.matches(".md-alert, .md-alert-title, .md-notes")) {
      end();
      const align = node.getAttribute("align") ?? ((node as HTMLElement).style.textAlign || "");
      const start = name === "OL" && node.hasAttribute("start") ? node.getAttribute("start") : "";
      if (name !== "P") lines.push(`<${name}${align && ` ${align}`}${start && start !== "1" ? ` ${start}` : ""}>`);
      for (const child of node.childNodes) visit(child);
      end();
      if (name !== "P") lines.push(`</${name}>`);
    } else if (name === "CODE") run += `\`${node.textContent}\``;
    else {
      run += name === "A" ? `<A ${address(node)}>` : `<${name}>`;
      for (const child of node.childNodes) visit(child);
      run += `</${name}>`;
    }
  };
  for (const child of host.childNodes) visit(child);
  end();
  return lines.join("\n");
}

interface Example {
  markdown: string;
  html: string;
  example: number;
}

/** `accepted.md`: `- <suite> <n>: <reason>` lines. */
const accepted = new Map(
  read("accepted.md")
    .split("\n")
    .flatMap((line) => {
      const [, key, reason] = /^- (\w+ \d+): (.+)$/.exec(line) ?? [];
      return key && reason ? [[key, reason] as const] : [];
    }),
);

describe("the examples of the specifications", () => {
  test.each([
    ["commonmark", "commonmark-0.31.2.json"],
    ["gfm", "gfm-0.29-extensions.json"],
  ])("%s", (suite, file) => {
    const differ: string[] = [];
    for (const { markdown, html, example } of JSON.parse(read(file)) as Example[]) {
      const expected = document.createElement("template");
      expected.innerHTML = known(html);
      const [ours, theirs] = [outline(draw(markdown)), outline(expected.content)];
      if (ours === theirs) continue;
      differ.push(`${suite} ${example}`);
      if (process.env.ACTA_MD_DIFF && !accepted.has(`${suite} ${example}`)) {
        console.error(`== ${suite} ${example}\n${JSON.stringify(markdown)}\n-- expected\n${theirs}\n-- drawn\n${ours}`);
      }
    }
    // Both ways: a difference that is gone leaves the list.
    expect(differ).toEqual([...accepted.keys()].filter((key) => key.startsWith(`${suite} `)));
  });
});

describe("what is drawn", () => {
  test("the texts agents write", () => {
    for (const name of fs.readdirSync(`${fixtures}corpus`)) {
      expect(outline(draw(read(`corpus/${name}`)))).toMatchSnapshot(name);
    }
  });

  test("a hostile text loads nothing and opens nothing but the web", () => {
    const host =
      draw(`![pixel](https://tracker.example/p.png) ![local](file:///C:/a.png) ![data](data:image/png;base64,AAAA)
[settings](ms-settings:privacy) [files](file:///C:/Windows) [js](javascript:alert(1)) [ok](https://example.com)
<img src="https://tracker.example/q.png"> <span style="color:red">red</span> a<br>b [x](vbscript:x) <https://ok.example>

<script>alert(1)</script>

<iframe src="https://example.com"></iframe>

[ref]\n\n[ref]: javascript:alert(2)
`);
    expect(host.querySelectorAll("img, script, iframe, [href], [src], [style], [onclick]")).toHaveLength(0);
    expect([...host.querySelectorAll<HTMLElement>("[data-link]")].map((link) => link.dataset.link)).toEqual([
      "https://tracker.example/p.png",
      "https://example.com/",
      "https://ok.example/",
    ]);
    expect(host.querySelectorAll("[data-path]")).toHaveLength(0);
    expect(host.querySelectorAll("br")).toHaveLength(1);
    expect(host.textContent).toContain('<span style="color:red">red</span>');
    expect([...host.querySelectorAll(".md-code code")].map((code) => code.textContent)).toEqual([
      "<script>alert(1)</script>",
      '<iframe src="https://example.com"></iframe>',
    ]);
  });

  test("a link says where it goes, and one that lies is marked", () => {
    const host = draw(
      "[github.com/acta](https://github.example.net/acta) [docs](https://docs.example.com) [www.example.com][r] " +
        "[docs](https://github.com@evil.example/) [mail](mailto:alexandre@example.com)\n\n[r]: https://evil.example/\n",
    );
    const links = [...host.querySelectorAll<HTMLElement>("a")];
    expect(links.map((link) => link.dataset.host)).toEqual([
      "github.example.net",
      undefined,
      "evil.example",
      "evil.example",
      undefined,
    ]);
    expect(links[1]?.dataset.tip).toBe("https://docs.example.com/");
    expect(links.every((link) => link.tabIndex === 0)).toBe(true);
    expect(draw("[a](file:///x)").querySelector("a")?.dataset.tip).toMatch(/^Not opened.*\nfile:\/\/\/x$/);
  });

  test("paths lead to the file viewer where there is one", () => {
    const text = "See `src/main.rs`, `cargo build` and [the plan](docs/plan.md).";
    const paths = (host: HTMLElement) =>
      [...host.querySelectorAll<HTMLElement>("[data-path]")].map((el) => el.dataset.path);
    expect(paths(draw(text, true))).toEqual(["src/main.rs", "docs/plan.md"]);
    expect(paths(draw(text))).toEqual([]);
  });

  test("alerts, front matter, mathematics and footnotes", () => {
    const alert = draw("> [!WARNING]\n> Mind *this*.\n>\n> More.\n").querySelector<HTMLElement>(".md-alert");
    expect(alert?.dataset.alert).toBe("warning");
    expect([...(alert?.children ?? [])].map((el) => el.textContent)).toEqual(["Warning", "Mind this.", "More."]);
    expect(draw("> [!NOPE]\n> x").querySelector("blockquote")?.textContent).toBe("[!NOPE]\nx");
    expect(draw("> [!NOTE] same line").querySelector("blockquote")).not.toBeNull();

    expect(outline(draw("---\ntitle: Storage\nauthor: Alexandre\n---\n\n# Storage\n"))).toBe(
      'code yaml "title: Storage\\nauthor: Alexandre"\n<H1>\nStorage\n</H1>',
    );
    expect(outline(draw("+++\na = 1\n+++\n"))).toBe('code toml "a = 1"');
    expect(outline(draw("$$\nx^2\n$$\n\ncosts $5 and $10\n"))).toBe('code math "x^2"\ncosts $5 and $10');

    const notes = draw("B[^b], A[^a], B[^b] and [^none].\n\n[^a]: Note A.\n[^b]: Note *B*\n    continued.\n");
    expect(notes.querySelector("p")?.textContent).toBe("B1, A2, B1 and [^none].");
    expect(notes.querySelector<HTMLElement>("sup")?.dataset.tip).toBe("Note B\ncontinued.");
    expect([...notes.querySelectorAll(".md-notes li")].map((note) => note.textContent)).toEqual([
      "Note B\ncontinued.",
      "Note A.",
    ]);
  });

  test("ordered lists keep their numbers at any depth", () => {
    const starts = [...draw("3. a\n\n   7. b\n\n      - x\n\n        2. c\n").querySelectorAll("ol")].map(
      (list) => list.start,
    );
    expect(starts).toEqual([3, 7, 2]);
  });

  test("a table keeps its shape whatever its rows", () => {
    const table = draw("| a | b |\n|:-:|--:|\n| 1 |\n| 1 | 2 | 3 |\n").querySelector("table");
    expect([...(table?.rows ?? [])].map((row) => row.cells.length)).toEqual([2, 2, 2]);
    expect(table?.rows[2]?.cells[1]?.style.textAlign).toBe("right");
  });

  test("what cannot be parsed shows as it is written", () => {
    const text = `${"> ".repeat(100)}deep`;
    expect(draw(text).querySelector(".md-plain")?.textContent).toBe(text);
  });
});
