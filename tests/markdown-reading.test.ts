// @vitest-environment jsdom
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { Attachment } from "../src/core/model.ts";
import { copied } from "../src/renderer/markdown/copy.ts";
import { slugger } from "../src/renderer/markdown/document.ts";
import { type Drawing, filesNamed } from "../src/renderer/markdown/render.ts";
import { Surface } from "../src/renderer/markdown/surface.ts";
import { translator } from "../src/shared/i18n/index.ts";

const t = translator("en");
/** What the page does when it has nothing better to do. */
let idle: (() => void)[] = [];
let host: HTMLElement;
let surface: Surface;

beforeEach(() => {
  idle = [];
  vi.stubGlobal("requestIdleCallback", (run: (deadline: object) => void) =>
    idle.push(() => run({ timeRemaining: () => 50 })),
  );
  vi.stubGlobal("cancelIdleCallback", () => {
    idle = [];
  });
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      unobserve() {}
    },
  );
  Element.prototype.scrollIntoView = vi.fn();
  document.body.replaceChildren();
  host = document.body.appendChild(document.createElement("div"));
  surface = new Surface(host);
});

function show(text: string, look: Partial<Drawing> = {}): HTMLElement {
  surface.show(text, { t, paths: false, ...look });
  return host;
}
const one = (selector: string, index = 0) => host.querySelectorAll<HTMLElement>(selector)[index] as HTMLElement;

describe("tasks", () => {
  const box = (index: number) => one(".md-check", index);

  test("a click says the line as it was drawn", () => {
    show("Alexandre's list\r\n\r\n- [ ] one\r\n  - [x] two\n\n> 1. [ ] three", { ticks: true });
    expect(surface.tick(box(0))).toEqual({
      was: "- [ ] one",
      checked: true,
      nth: 0,
      among: 1,
      fenced: false,
      seen: 0,
    });
    expect(surface.tick(box(1))).toMatchObject({ was: "  - [x] two", checked: false });
    expect(surface.tick(box(2))).toMatchObject({ was: "> 1. [ ] three", checked: true });
    expect(box(0).getAttribute("aria-label")).toBe("one");
    expect(box(0).tabIndex).toBe(0);
  });

  test("one that a click could not find again is only shown", () => {
    show("a[^1]\n\n[^1]: - [ ] noted", { ticks: true });
    expect(box(0).getAttribute("aria-disabled")).toBe("true");
    expect(surface.tick(box(0))).toBeNull();
    show("- [ ] one");
    expect(surface.tick(box(0))).toBeNull();
  });

  test("the keyboard stays on the box, and a long text around it stays drawn", () => {
    const filler = Array.from({ length: 400 }, (_, i) => `Paragraph ${i} of a long text.`).join("\n\n");
    const text = `${filler}\n\n- [ ] one\n- [ ] two\n\n${filler}`;
    show(text, { ticks: true });
    while (idle.length > 0) idle.shift()?.();
    const count = host.children.length;
    box(1).focus();
    show(text.replace("- [ ] two", "- [x] two"), { ticks: true });
    expect(host.children).toHaveLength(count);
    expect(document.activeElement).toBe(box(1));
    expect(box(1).getAttribute("aria-checked")).toBe("true");
  });
});

describe("the keyboard, when the list changes", () => {
  const box = (index: number) => one(".md-check", index);
  const list = "- [ ] one\n- [ ] two";

  test("stays on its task, wherever it goes", () => {
    show(list, { ticks: true });
    box(1).focus();
    show(`- [ ] zero\n${list.replace("[ ] two", "[x] two")}`, { ticks: true });
    expect(document.activeElement).toBe(box(2));
    const kept = box(2);
    show(`First\n\n- [ ] zero\n${list.replace("[ ] two", "[x] two")}`, { ticks: true });
    expect(document.activeElement).toBe(kept);
  });

  test("stays on it among others that say the same", () => {
    const text = "## API\n\n- [ ] Write tests\n\n## UI\n\n- [ ] Write tests\n\n## End";
    show(text, { ticks: true });
    box(0).focus();
    expect(surface.tick(box(0))).toMatchObject({ nth: 0, among: 2 });
    const ticked = text.replace("[ ]", "[x]");
    show(ticked, { ticks: true });
    expect(document.activeElement).toBe(box(0));
    show(text, { ticks: true });
    expect(document.activeElement).toBe(box(0));
    box(1).focus();
    show(ticked, { ticks: true });
    expect(document.activeElement).toBe(box(1));
    // The sections changed places: which one it is now is not known for sure.
    show("## UI\n\n- [ ] Write tests\n\n## API\n\n- [ ] Write tests", { ticks: true });
    expect(document.activeElement).toBe(document.body);
  });

  test("goes to no other one", () => {
    show(list, { ticks: true });
    box(1).focus();
    show("- [ ] one\n- [ ] three", { ticks: true });
    expect(document.activeElement).toBe(document.body);
  });
});

describe("links inside the text", () => {
  test("headings are named as GitHub names them", () => {
    const slug = slugger();
    const names = ["Set up", "Set up", "L'été, `npm run` & co.", "Set up-1", "Set up", "日本 語", "!"].map(slug);
    expect(names).toEqual(["set-up", "set-up-1", "lété-npm-run--co", "set-up-1-1", "set-up-2", "日本-語", ""]);
  });

  test("lead to the heading, one far down too, or say that there is none", () => {
    const filler = Array.from({ length: 900 }, (_, i) => `Paragraph ${i} of a long text.`).join("\n\n");
    show(`[go](#Far%20down) [go](#far-down) [no](#nowhere)\n\n${filler}\n\n> # Far *down*`);
    expect(host.querySelector("h1")).toBeNull();
    const [dead, link, missing] = [one("a", 0), one("a", 1), one("a", 2)];
    expect(link.dataset.anchor).toBe("far-down");
    expect(dead.dataset.tip).toBe("No heading “far down” on this page");
    expect(missing.dataset).not.toHaveProperty("anchor");
    surface.goTo(link);
    expect(document.activeElement).toBe(host.querySelector("h1"));
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  test("a renamed heading changes the links to it", () => {
    show("[go](#one)\n\n# One");
    expect(one("a").dataset.anchor).toBe("one");
    show("[go](#one)\n\n# Two");
    expect(one("a").dataset.anchor).toBeUndefined();
  });

  test("a footnote is reached, and leads back", () => {
    show("Some[^b] and[^a] and[^b].\n\n[^a]: First written.\n[^b]: First cited.\n[^c]: Never cited.");
    surface.goTo(one(".md-note", 1));
    expect(document.activeElement).toBe(one(".md-notes li", 1));
    expect(document.activeElement?.textContent).toContain("First written.");
    surface.goTo(one(".md-back", 0));
    expect(document.activeElement).toBe(one(".md-note", 0));
    expect(host.querySelectorAll(".md-back")).toHaveLength(2);
    show("Text\n\n[^1]: n");
    expect(host.querySelectorAll(".md-back")).toHaveLength(0);
    show("Text[^1]\n\n[^1]: n");
    expect(host.querySelectorAll(".md-back")).toHaveLength(1);
  });
});

describe("attached images", () => {
  const file = (id: number, more: Partial<Attachment> = {}) =>
    [
      id,
      { id, name: `plan-${id}.png`, kind: "image", hash: `h${id}`, pixels: { width: 800, height: 400 }, ...more },
    ] as [number, Attachment];
  const files = new Map([file(1), file(2, { kind: "pdf", name: "plan.pdf" }), [3, null] as [number, null]]);

  test("alone in a paragraph, one takes its room before it is there", () => {
    show("![The plan](A-1)", { files });
    const picture = one(".md-picture");
    expect(picture.dataset.picture).toBe("1");
    expect(picture.style.getPropertyValue("--ratio")).toBe("2");
    expect(picture.getAttribute("aria-label")).toBe("The plan");
  });

  test("in running text one is its name; one that is not there says why", () => {
    show("See ![](a-1), ![x](A-2) and ![y](A-3), ![z](https://a.test/z.png)", { files });
    expect(host.querySelector(".md-picture")).toBeNull();
    expect(one(".md-image", 0).textContent).toBe("plan-1.png");
    expect(one(".md-image", 0).dataset.picture).toBe("1");
    expect(one(".md-image", 1).dataset.tip).toBe("This file cannot be shown as an image.\nA-2");
    expect(one(".md-image", 2).dataset.tip).toBe("File A-3 is not in this project.\nA-3");
    expect(one(".md-image", 3).dataset.tip).toContain("Not shown");
    // Not known yet: nothing false is said.
    show("![y](A-3)", { files: new Map() });
    expect(one(".md-image").dataset.tip).toBeUndefined();
    show("![y](A-3)", { files });
    expect(one(".md-image").dataset.tip).toContain("File A-3 is not in this project.");
    // Files that arrive draw what names them.
    show("![y](A-1)", { files: new Map() });
    show("![y](A-1)", { files });
    expect(one(".md-picture").dataset.picture).toBe("1");
  });

  test("one named by a definition far from it is drawn when it is known", () => {
    const text = "See ![plan][p] here\n\n[p]: A-1";
    show(text, { files: new Map() });
    expect(one(".md-image").dataset.picture).toBeUndefined();
    show(text, { files });
    expect(one(".md-image").dataset.picture).toBe("1");
  });

  test("the files of a text are looked for only where images are", () => {
    expect(filesNamed("![a](A-12) ![b](A-3) ![c](a-12)")).toEqual([3, 12]);
    expect(filesNamed("See A-12.")).toEqual([]);
  });
});

describe("copying", () => {
  /** The first text of the page that holds `words`, and where in it. */
  function find(words: string): [Text, number] {
    const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      if (node.data.includes(words)) return [node, node.data.indexOf(words)];
    }
    throw new Error(`no "${words}"`);
  }
  /** What copying from the start of `from` to the end of `to` gives. */
  function copy(text: string, from: string, to = from) {
    show(text);
    const range = document.createRange();
    const [start, at] = find(from);
    const [end, before] = find(to);
    range.setStart(start, at);
    range.setEnd(end, before + to.length);
    return copied(surface, host, range);
  }
  const source = (text: string, from: string, to = from) => copy(text, from, to)?.source;
  const plain = (text: string, from: string, to = from) => copy(text, from, to)?.plain;

  test("words keep their marks, cut ones are closed", () => {
    expect(source("a **bold and *more*** word", "bold", "more")).toBe("**bold and *more***");
    expect(source("a **bold and *more*** word", "and", "mor")).toBe("**and *mor***");
    expect(source("a **bold** word", "bold", "word")).toBe("**bold** word");
    expect(source("see [the docs](https://a.test) now", "docs")).toBe("[docs](https://a.test)");
    expect(source("use `npm run` here", "npm run")).toBe("`npm run`");
    expect(source("use `` a`b `` here", "a`b")).toBe("`` a`b ``");
    expect(source("1 \\* 2 &amp; 3", "1", "3")).toBe("1 \\* 2 &amp; 3");
    expect(source("one two three", "two")).toBe("two");
    expect(plain("a **bold** `x`", "a", "x")).toBe("a bold x");
  });

  test("blocks keep their signs, at the margin", () => {
    const text = "# Title\n\nWords here.\n\n- one\n  - nested\n  - other\n- [x] two\n\n> quoted\n> again\n";
    expect(source(text, "Title", "here.")).toBe("# Title\n\nWords here.");
    expect(source(text, "itle", "Words")).toBe("itle\n\nWords");
    expect(source(text, "one", "two")).toBe("- one\n  - nested\n  - other\n- [x] two");
    expect(source(text, "nested", "other")).toBe("- nested\n- other");
    expect(source(text, "ested", "other")).toBe("ested\n- other");
    expect(source(text, "quoted", "again")).toBe("> quoted\n> again");
    expect(source(text, "uoted", "again")).toBe("uoted\nagain");
    expect(source("Under\n===\n\nnext", "Under", "next")).toBe("Under\n===\n\nnext");
  });

  test("code is opened and closed where the selection leaves it", () => {
    const text = "Before\n\n```js\nlet a;\nlet b;\n```\n\nAfter";
    expect(source(text, "let a;\nlet b;")).toBe("let a;\nlet b;");
    expect(source(text, "Before", "let a;")).toBe("Before\n\n```js\nlet a;\n```");
    expect(source(text, "let b;", "After")).toBe("```js\nlet b;\n```\n\nAfter");
    expect(source(text, "Before", "After")).toBe(text);
  });

  test("indented code and character references come whole", () => {
    expect(source("    code\n    two\n\nend", "code", "end")).toBe("    code\n    two\n\nend".replace(/^ {4}/gm, ""));
    expect(source("a &copy; b", "a", "©")).toBe("a &copy;");
    expect(source("**a** &hellip;", "a", "…")).toBe("**a** &hellip;");
    expect(source("a &Gt; b", "a", "≫")).toBe("a &Gt;");
    expect(source("x &lt;b&gt;", "x", ">")).toBe("x &lt;b&gt;");
    expect(source("x&nbsp;y &#233; z", "x", "é")).toBe("x&nbsp;y &#233;");
    expect(source("so `&amp;` and &amp;amp; x", "so", "x")).toBe("so `&amp;` and &amp;amp; x");
  });

  test("cells copy as rows under their header", () => {
    const text = "| Name | Size |\n| --- | --: |\n| a | 1 |\n| **b** | 2 |";
    expect(source(text, "b")).toBe("**b**");
    expect(source(text, "b", "2")).toBe("| Name | Size |\n| --- | --: |\n| **b** | 2 |");
    expect(source(text, "Name", "Size")).toBe("| Name | Size |\n| --- | --: |");
    expect(source(text, "Name", "2")).toBe(text);
    expect(plain(text, "Name", "2")).toBe("Name\tSize\na\t1\nb\t2");
  });

  test("the plain text keeps the bullets, the numbers and the boxes", () => {
    const text = "Title\n\n3. three\n4. four\n   - [ ] sub\n   - [x] done\n\nLast  \nline[^1]\n\n[^1]: Note";
    expect(plain(text, "Title", "Note")).toBe(
      "Title\n\n3. three\n4. four\n   - [ ] sub\n   - [x] done\n\nLast\nline[1]\n\n1. Note",
    );
    expect(plain(text, "four", "done")).toBe("4. four\n   - [ ] sub\n   - [x] done");
  });

  test("notes come after the text, whole", () => {
    expect(source("Some[^1] words.\n\n[^1]: The note.\n\nThe end.", "The end.", "note.")).toBe(
      "The end.\n\n[^1]: The note.",
    );
    const text = "Some[^1] words.\n\n[^1]: The note.\n\nThe end.";
    expect(source(text, "words", "note.")).toBe("words.\n\n[^1]: The note.\n\nThe end.");
  });

  test("a selection that leaves the text is not ours", () => {
    show("a");
    const range = document.createRange();
    range.selectNodeContents(document.body);
    host.after("outside");
    expect(copied(surface, host, range)).toBeNull();
  });
});

test("a file named in a text becomes a link without a change to what is copied", () => {
  const file = { folder: 1, path: "src/a.ts", line: null, from: "P-1" };
  const text = "- One\n- See *all* of\n  src/a.ts &amp; `src/a.ts` now";
  show(text);
  const [first] = host.querySelectorAll("li");
  show(text, { named: new Map([["src/a.ts", file]]) });
  const links = [...host.querySelectorAll<HTMLElement>("[data-path]")];
  expect(links.map(({ tagName, dataset }) => [tagName, dataset.path, dataset.tip])).toEqual([
    ["A", "src/a.ts", "src/a.ts"],
    ["CODE", "src/a.ts", "src/a.ts"],
  ]);
  expect(first?.isConnected).toBe(false);
  const range = document.createRange();
  range.setStart(links[0]?.firstChild as Node, 4);
  range.setEnd(host.querySelectorAll("li")[1]?.lastChild as Node, 4);
  expect(copied(surface, host, range)?.source).toBe("a.ts &amp; `src/a.ts` now");
});
