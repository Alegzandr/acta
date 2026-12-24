import { expect, test } from "vitest";
import {
  breakLine,
  type Change,
  completeAddress,
  type Draft,
  enter,
  indent,
  type KeyChange,
  type ListKind,
  type Mark,
  removeLink,
  setHeading,
  setLink,
  toggleList,
  toggleMark,
  toggleQuote,
  toggleTask,
  typeOver,
} from "../src/renderer/editor/commands.ts";
import { Outline } from "../src/renderer/editor/outline.ts";
import { Document } from "../src/renderer/markdown/document.ts";

/** In the texts, `‸` is the caret, `«` where the selection starts and `»` its head. */
function parse(marked: string): Draft {
  let text = "";
  let anchor = -1;
  let head = -1;
  for (const c of marked) {
    if (c === "‸") anchor = head = text.length;
    else if (c === "«") anchor = text.length;
    else if (c === "»") head = text.length;
    else text += c;
  }
  if (head < 0) head = Math.max(anchor, 0);
  return { outline: new Outline(new Document(text)), selection: { anchor, head } };
}

function show(draft: Draft, change: Change): string | null {
  if (!change) return null;
  let { text } = draft.outline;
  for (const { from, to, insert } of change.edits.toReversed()) text = text.slice(0, from) + insert + text.slice(to);
  const { anchor, head } = change.selection;
  const marks: [number, string][] =
    anchor === head
      ? [[head, "‸"]]
      : [
          [anchor, "«"],
          [head, "»"],
        ];
  for (const [at, mark] of marks.sort(([a], [b]) => b - a)) text = text.slice(0, at) + mark + text.slice(at);
  return text;
}

function run(marked: string, command: (draft: Draft) => KeyChange): string | null {
  const draft = parse(marked);
  const change = command(draft);
  return change === "pass" ? "pass" : show(draft, change);
}
const mark = (marked: string, name: Mark) => run(marked, (draft) => toggleMark(draft, name));
const heading = (marked: string, level: number) => run(marked, (draft) => setHeading(draft, level));
const list = (marked: string, kind: ListKind) => run(marked, (draft) => toggleList(draft, kind));
const typed = (marked: string, text: string) => run(marked, (draft) => typeOver(draft, text));
const tab = (marked: string) => run(marked, (draft) => indent(draft, false));
const shiftTab = (marked: string) => run(marked, (draft) => indent(draft, true));

test("bold wraps the selection", () => {
  expect(mark("Ask «Alexandre» now", "bold")).toBe("Ask **«Alexandre»** now");
  expect(mark("Ask« Alexandre »now", "bold")).toBe("Ask **«Alexandre»** now");
});

test("bold wraps the word at the caret", () => {
  expect(mark("Ask Alex‸andre now", "bold")).toBe("Ask **Alex‸andre** now");
});

test("bold inserts a pair with no word", () => {
  expect(mark("Ask ‸ now", "bold")).toBe("Ask **‸** now");
});

test("bold inside a span removes it", () => {
  expect(mark("Ask **Alex‸andre** now", "bold")).toBe("Ask Alex‸andre now");
  expect(mark("Ask __«Alexandre»__ now", "bold")).toBe("Ask «Alexandre» now");
  expect(mark("Ask **Alexandre**‸ now", "bold")).toBe("Ask **Alexandre****‸** now");
});

test("italic toggles", () => {
  expect(mark("a «b» c", "italic")).toBe("a *«b»* c");
  expect(mark("a _b‸c_ d", "italic")).toBe("a b‸c d");
  expect(mark("**bo‸ld**", "italic")).toBe("***bo‸ld***");
});

test("strikethrough toggles", () => {
  expect(mark("«gone»", "strike")).toBe("~~«gone»~~");
  expect(mark("~~go‸ne~~", "strike")).toBe("go‸ne");
  expect(mark("~go‸ne~", "strike")).toBe("go‸ne");
});

test("inline code toggles with a longer fence", () => {
  expect(mark("run «cargo» now", "code")).toBe("run `«cargo»` now");
  expect(mark("«a`b»", "code")).toBe("``«a`b»``");
  expect(mark("«`a»", "code")).toBe("`` «`a» ``");
  expect(mark("run `car‸go` now", "code")).toBe("run car‸go now");
  expect(mark("`` `a‸` ``", "code")).toBe("`a‸`");
});

test("marks wrap each line of a multi line selection", () => {
  expect(mark("- «one\n- two»", "bold")).toBe("- **«one**\n- **two**»");
  expect(mark("«# Title\n\nText»", "italic")).toBe("«# *Title*\n\n*Text*»");
});

test("marks do nothing in code", () => {
  expect(mark("```\nco‸de\n```", "bold")).toBe(null);
});

test("heading keys", () => {
  expect(heading("Ti‸tle", 1)).toBe("# Ti‸tle");
  expect(heading("# Ti‸tle", 1)).toBe("Ti‸tle");
  expect(heading("# Ti‸tle", 2)).toBe("## Ti‸tle");
  expect(heading("## Title ##‸", 2)).toBe("Title‸");
  expect(heading("one\ntw‸o", 3)).toBe("one\n### tw‸o");
  expect(heading("- it‸em", 2)).toBe("- ## it‸em");
  expect(heading("> quo‸te", 1)).toBe("> # quo‸te");
  expect(heading("Ti‸tle", 0)).toBe(null);
  expect(heading("### Ti‸tle", 0)).toBe("Ti‸tle");
});

test("heading keys on setext headings", () => {
  expect(heading("Ti‸tle\n=====\n\nNext", 1)).toBe("Ti‸tle\n\nNext");
  expect(heading("Ti‸tle\n-----", 1)).toBe("# Ti‸tle");
  expect(heading("One\ntw‸o\n===", 2)).toBe("## One tw‸o");
});

test("list keys add markers", () => {
  expect(list("«one\ntwo\n\nthree»", "numbers")).toBe("1. «one\n2. two\n\n3. three»");
  expect(list("o‸ne", "bullets")).toBe("- o‸ne");
  expect(list("- o‸ne", "tasks")).toBe("- [ ] o‸ne");
  expect(list("«1. a\n2. b»", "bullets")).toBe("«- a\n- b»");
  expect(list("«a\n  b\n  c\nd»", "numbers")).toBe("1. «a\n  1. b\n  2. c\n2. d»");
  expect(list("> quo‸te", "bullets")).toBe("> - quo‸te");
});

test("list keys remove markers of their kind", () => {
  expect(list("«- a\n* b»", "bullets")).toBe("«a\nb»");
  expect(list("«1. a\n2) b»", "numbers")).toBe("«a\nb»");
  expect(list("- [x] do‸ne", "tasks")).toBe("do‸ne");
});

test("list keys skip code", () => {
  expect(list("«a\n```\ncode\n```\nb»", "bullets")).toBe("- «a\n```\ncode\n```\n- b»");
});

test("quote toggles", () => {
  expect(run("«a\n\nb»", toggleQuote)).toBe("> «a\n>\n> b»");
  expect(run("«> a\n>\n> b»", toggleQuote)).toBe("«a\n\nb»");
});

test("enter makes a new paragraph", () => {
  expect(run("Alexandre ‸wrote", enter)).toBe("Alexandre \n\n‸wrote");
  expect(run("# Title‸", enter)).toBe("# Title\n\n‸");
  expect(run("a\n‸\nb", enter)).toBe("a\n\n‸\nb");
});

test("enter continues a list", () => {
  expect(run("- a‸", enter)).toBe("- a\n- ‸");
  expect(run("* a‸", enter)).toBe("* a\n* ‸");
  expect(run("+ a‸b", enter)).toBe("+ a\n+ ‸b");
  expect(run("9) a‸", enter)).toBe("9) a\n10) ‸");
  expect(run("- [x] done‸", enter)).toBe("- [x] done\n- [ ] ‸");
  expect(run("- [x] done\n- [ ] ‸", enter)).toBe("- [x] done\n\n‸");
  expect(run("- a\n  - b‸", enter)).toBe("- a\n  - b\n  - ‸");
  expect(run("> - a‸", enter)).toBe("> - a\n> - ‸");
  expect(run("-‸ a", enter)).toBe("- \n- ‸a");
});

test("enter on an empty item ends the list", () => {
  expect(run("- a\n- ‸", enter)).toBe("- a\n\n‸");
  expect(run("1. a\n2. ‸", enter)).toBe("1. a\n\n‸");
  expect(run("> - a\n> - ‸", enter)).toBe("> - a\n>\n> ‸");
});

test("enter on an empty nested item outdents it", () => {
  expect(run("- a\n  - b\n  - ‸", enter)).toBe("- a\n  - b\n- ‸");
  expect(run("1. a\n   - b\n   - ‸", enter)).toBe("1. a\n   - b\n2. ‸");
  expect(run("- [ ] a\n  - b\n  - ‸", enter)).toBe("- [ ] a\n  - b\n- [ ] ‸");
});

test("enter in a quote", () => {
  expect(run("> a‸", enter)).toBe("> a\n> ‸");
  expect(run("> > a‸", enter)).toBe("> > a\n> > ‸");
  expect(run("> a\n> ‸", enter)).toBe("> a\n\n‸");
  expect(run("> > a\n> > ‸", enter)).toBe("> > a\n>\n> ‸");
});

test("enter in code keeps the indentation", () => {
  expect(run("```\n    x‸\n```", enter)).toBe("```\n    x\n    ‸\n```");
  expect(run("- a\n\n  ```\n  x‸\n  ```", enter)).toBe("- a\n\n  ```\n  x\n  ‸\n  ```");
  expect(run("---\ntitle: a‸\n---\n", enter)).toBe("---\ntitle: a\n‸\n---\n");
});

test("enter in a table is a newline", () => {
  expect(run("| a | b |\n|---|---|\n| 1 | 2 |‸", enter)).toBe("| a | b |\n|---|---|\n| 1 | 2 |\n‸");
});

test("shift enter writes a visible break", () => {
  expect(run("Alexandre‸ wrote", breakLine)).toBe("Alexandre\\\n‸ wrote");
  expect(run("- a‸", breakLine)).toBe("- a\\\n  ‸");
  expect(run("> a‸", breakLine)).toBe("> a\\\n> ‸");
  expect(run("# Ti‸tle", breakLine)).toBe(null);
  expect(run("| a‸ | b |\n|---|---|", breakLine)).toBe("| a<br>‸ | b |\n|---|---|");
  expect(run("```\na‸\n```", breakLine)).toBe("```\na\n‸\n```");
});

test("tab indents an item by its parent content offset", () => {
  expect(tab("- a\n- b‸")).toBe("- a\n  - b‸");
  expect(tab("1. a\n2. b‸")).toBe("1. a\n   2. b‸");
  expect(tab("10. a\n11. b‸")).toBe("10. a\n    11. b‸");
  expect(tab("- a\n- b‸\n  - c\n- d")).toBe("- a\n  - b‸\n    - c\n- d");
  expect(tab("> - a\n> - b‸")).toBe("> - a\n>   - b‸");
  expect(tab("- a\n- «b\n- c»")).toBe("- a\n  - «b\n  - c»");
  expect(tab("- a‸\n- b")).toBe(null);
});

test("shift tab outdents an item", () => {
  expect(shiftTab("- a\n  - b‸")).toBe("- a\n- b‸");
  expect(shiftTab("1. a\n   - b‸\n     - c")).toBe("1. a\n- b‸\n  - c");
  expect(shiftTab("- a‸")).toBe(null);
});

test("tab outside lists and code passes", () => {
  expect(tab("a ‸paragraph")).toBe("pass");
  expect(shiftTab("# He‸ading")).toBe("pass");
});

test("tab in code", () => {
  expect(tab("```\nfn‸ a\n```")).toBe("```\n    fn‸ a\n```");
  expect(shiftTab("```\n    fn‸ a\n```")).toBe("```\nfn‸ a\n```");
  expect(tab("```\n«a\nb»\n```")).toBe("```\n    «a\n    b»\n```");
  expect(shiftTab("```\n    «a\n      b»\n```")).toBe("```\n«a\n  b»\n```");
  expect(shiftTab("- x\n\n  ```\n      a‸\n  ```")).toBe("- x\n\n  ```\n  a‸\n  ```");
});

test("typing a mark over a selection wraps it", () => {
  expect(typed("«a b»", "*")).toBe("*«a b»*");
  expect(typed("«a»", "_")).toBe("_«a»_");
  expect(typed("«a»", "~")).toBe("~~«a»~~");
  expect(typed("«a»", "`")).toBe("`«a»`");
  // Anything else types itself, and nothing comes in pairs.
  expect(typed("a‸", "*")).toBeNull();
  expect(typed("«a»", "x")).toBeNull();
  expect(typed("```\n«a»\n```", "*")).toBeNull();
});

test("a box changes by one character", () => {
  const draft = parse("‸- [ ] Ship the installer\n- [X] Tell Alexandre\n");
  expect(toggleTask(draft, 3)?.edits).toEqual([{ from: 3, to: 4, insert: "x" }]);
  expect(toggleTask(draft, 30)?.edits).toEqual([{ from: 28, to: 29, insert: " " }]);
  expect(toggleTask(parse("- plain"), 3)).toBeNull();
});

test("links", () => {
  const url = "https://acta.example/plan";
  expect(run("See «the plan» now", (draft) => setLink(draft, url))).toBe(`See [the plan](${url})‸ now`);
  expect(run("See ‸", (draft) => setLink(draft, url, "plan"))).toBe(`See [plan](${url})‸`);
  expect(run("See ‸", (draft) => setLink(draft, url))).toBe(`See [${url}](${url})‸`);
  expect(run('[pl‸an](https://old.example "t")', (draft) => setLink(draft, url))).toBe(`[pl‸an](${url} "t")`);
  expect(run("‸", (draft) => setLink(draft, "https://e.com/a(b)", "x]y"))).toBe("[x\\]y](https://e.com/a%28b%29)‸");
  expect(run("a [pl‸an](https://e.com) b", removeLink)).toBe("a pl‸an b");
});

test("addresses are completed, and refused when they would not open", () => {
  for (const [typed, address] of [
    ["acta.example/x", "https://acta.example/x"],
    ["www.example.com", "https://www.example.com"],
    ["localhost:8080", "https://localhost:8080"],
    ["HTTPS://e.com", "HTTPS://e.com"],
    ["mailto:alexandre@example.com", "mailto:alexandre@example.com"],
    ["alexandre@example.com", "mailto:alexandre@example.com"],
    ["#storage", "#storage"],
    ["file:///c:/x", null],
    ["javascript:alert(1)", null],
    ["ms-settings:privacy", null],
    ["two words.com", null],
    ["notes", null],
    ["https:", null],
    ["", null],
  ] as const) {
    expect(completeAddress(typed), typed).toBe(address);
  }
});
