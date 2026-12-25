// @vitest-environment jsdom
import { undo } from "@codemirror/commands";
import { Transaction } from "@codemirror/state";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import type { BlockName } from "../src/renderer/editor/slash.ts";
import { choices } from "../src/renderer/editor/slash.ts";
import { Editor, type Slash } from "../src/renderer/editor/view.ts";
import { translator } from "../src/shared/i18n/index.ts";

let editor: Editor;
let slash: Slash | null;
let keys: string[];

beforeAll(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("requestIdleCallback", () => 0);
  // jsdom lays nothing out.
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
});
beforeEach(() => {
  slash = null;
  keys = [];
});
afterEach(() => editor.destroy());

/** An editor on `text`, the caret where it says `|`. */
function open(text: string): void {
  slash = null;
  const nothing = () => {};
  editor = new Editor(document.body, {
    ...{ text: text.replace("|", ""), label: "Note", t: translator("en"), paths: false, source: false },
    hint: "Ctrl+click to open",
    ...{ onChange: nothing, onMove: nothing, onEscape: () => false, onLink: nothing, onLinkForm: nothing },
    ...{
      onMenu: nothing,
      onSelected: nothing,
      onSourceToggle: nothing,
      onFiles: () => false,
      onImagesDropped: nothing,
    },
    onSlash: (typed) => {
      slash = typed;
    },
    onSlashKey: (key) => keys.push(key) > 0,
  });
  editor.view.dispatch({ selection: { anchor: text.indexOf("|") } });
}
function type(text: string, event = "input.type"): void {
  for (const letter of text) {
    editor.view.dispatch(editor.view.state.replaceSelection(letter), {
      userEvent: event,
      annotations: Transaction.time.of(1e6),
    });
  }
}
/** The text, with what is selected in it. */
function now(): string {
  const { doc, selection } = editor.view.state;
  const { from, to } = selection.main;
  const text = doc.toString();
  return `${text.slice(0, from)}|${from === to ? "" : `${text.slice(from, to)}|`}${text.slice(to)}`;
}
function write(text: string, block: BlockName): string {
  open(text);
  type("/x");
  editor.choose(block, "Column");
  return now();
}

describe("the menu of the slash", () => {
  test("opens where a word could start, outside code and tables", () => {
    for (const text of ["|", "Some |", "- |", "> |", "a\n|\nb"]) {
      open(text);
      type("/");
      expect(slash, text).toEqual({ from: text.indexOf("|"), query: "" });
      editor.destroy();
    }
    for (const text of ["and|", "1|", "```\n|\n```", "a `b |c`", "| a |\n| - |\n| | |".replace("| | |", "|x |")]) {
      open(text);
      type("/");
      expect(slash, text).toBeNull();
      editor.destroy();
    }
    open("|");
    type("/", "input.type.compose");
    expect(slash).toBeNull();
    // Pasted or dictated, it is not a wish.
    type("/", "input.paste");
    expect(slash).toBeNull();
  });

  test("follows what is typed, and leaves with the word", () => {
    open("|");
    type("/ti");
    expect(slash).toEqual({ from: 0, query: "ti" });
    type(" ");
    expect(slash).toBeNull();
    for (const typed of ["/usr/", "/etc.", "/a\\"]) {
      open("|");
      type(typed);
      expect(slash?.query ?? "", typed).toBe("");
      editor.destroy();
    }
    open("one |");
    type("/h");
    editor.view.dispatch({ selection: { anchor: 0 } });
    expect(slash).toBeNull();
  });

  test("finds a block by a word of its name, with or without accents, or by its short name", () => {
    open("|");
    const french = (block: BlockName) => translator("fr")(`slash.${block}`);
    const offered = (query: string) => choices(editor.draft(), query, french);
    expect(offered("")).toEqual(["h1", "h2", "h3", "bullets", "numbers", "tasks", "quote", "code", "table", "divider"]);
    expect(offered("tac")).toEqual(["tasks"]);
    expect(offered("tâch")).toEqual(["tasks"]);
    expect(offered("sepa")).toEqual(["divider"]);
    expect(offered("h2")).toEqual(["h2"]);
    expect(offered("zz")).toEqual([]);
    editor.destroy();
    open("# Title |");
    expect(offered("tex")).toEqual(["text"]);
  });

  test("takes the keys only while it is open", () => {
    open("|");
    const press = (key: string) =>
      editor.view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    press("ArrowDown");
    expect(keys).toEqual([]);
    type("/");
    press("ArrowDown");
    press("Enter");
    expect(keys).toEqual(["ArrowDown", "Enter"]);
    expect(now()).toBe("/|");
    editor.closeSlash();
    press("Enter");
    expect(keys).toHaveLength(2);
    expect(now()).toBe("/\n\n|");
  });
});

describe("a chosen block", () => {
  test("is made of the line of the caret", () => {
    expect(write("|", "h2")).toBe("## |");
    expect(write("Some |words", "h1")).toBe("# Some |words");
    expect(write("## Some |words", "h2")).toBe("## Some |words");
    expect(write("|", "bullets")).toBe("- |");
    expect(write("> |", "tasks")).toBe("> - [ ] |");
    expect(write("- one |", "numbers")).toBe("1. one |");
    expect(write("|", "quote")).toBe("> |");
    expect(write("Said |", "quote")).toBe("> Said |");
    expect(write("# Title |", "text")).toBe("Title |");
    expect(write("- [x] done |", "text")).toBe("done |");
  });

  test("goes after the one it cannot be in, with room around", () => {
    expect(write("|", "code")).toBe("```\n|\n```");
    expect(write("Before\n|\nAfter", "code")).toBe("Before\n\n```\n|\n```\n\nAfter");
    expect(write("- one |\n- two\n\nAfter", "code")).toBe("- one \n- two\n\n```\n|\n```\n\nAfter");
    expect(write("|", "table")).toBe("| |Column| | Column | Column |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |");
    expect(write("Some |", "divider")).toBe("Some \n\n---\n\n|");
  });

  test("is one step to undo, which brings back what was typed", () => {
    open("Some |");
    type("/ta");
    editor.choose("table", "Column");
    undo(editor.view);
    expect(now()).toBe("Some /ta|");
    expect(slash).toBeNull();
  });
});

test("the keys of the palette are left to it", () => {
  open("some |word");
  const press = (key: string, shiftKey: boolean) => {
    const event = { key, code: "KeyB", keyCode: 66, ctrlKey: true, shiftKey, bubbles: true, cancelable: true };
    return !editor.view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", event));
  };
  expect(press("B", true)).toBe(false);
  expect(now()).toBe("some |word");
  expect(press("b", false)).toBe(true);
  expect(now()).toBe("some **|word**");
});

describe("links inside the text", () => {
  test("lead to a heading and to a footnote", () => {
    open("|[a](#far)[^n]\n\n# Far\n\n[^n]: Note");
    expect(editor.goTo({ anchor: "far" })).toBe(true);
    expect(now()).toContain("|# Far");
    expect(editor.goTo({ note: "1" })).toBe(true);
    expect(now()).toContain("|[^n]: Note");
    expect(editor.goTo({ anchor: "none" })).toBe(false);
  });

  test("say how they open", () => {
    open("text|\n\n[a](https://a.test)\n\n[b](https://b.test)");
    const drawn = editor.view.dom.querySelector<HTMLElement>("[data-link]");
    expect(drawn?.dataset.tip).toBe("https://a.test/\nCtrl+click to open");
    editor.view.dispatch({ selection: { anchor: 8 } });
    expect(editor.view.dom.querySelector<HTMLElement>(".ed-link")?.dataset.tip).toBe("Ctrl+click to open");
  });
});

test("dictated words go on inside the block that is chosen", () => {
  for (const [block, text] of [
    ["code", "```\nHello there.\n```"],
    ["table", "| Column Hello there. |"],
    ["h2", "## Hello there."],
  ] as const) {
    open("|");
    const place = editor.dictate(() => {});
    type("/");
    editor.choose(block, "Column");
    place.write("Hello there.");
    expect(editor.value()).toContain(text);
    if (block !== "h2") editor.destroy();
  }
});

test("words dictated at the end of the paragraph stay in it, whatever block comes after", () => {
  for (const block of ["code", "table", "divider"] as const) {
    open("Say words|");
    const place = editor.dictate(() => {});
    editor.view.dispatch({ selection: { anchor: 4 } });
    type("/");
    editor.choose(block, "Column");
    place.write("Hello.");
    expect(editor.value()).toMatch(/^Say words Hello\.\n\n(```\n\n```|\| Column .*\| {2}\| {2}\| {2}\||---)\s*$/s);
    if (block !== "divider") editor.destroy();
  }
});
