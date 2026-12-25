// @vitest-environment jsdom
import { redo, undo } from "@codemirror/commands";
import { type ChangeSpec, EditorSelection, EditorState, Transaction } from "@codemirror/state";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { Stored } from "../src/renderer/editor/stored.ts";
import { Editor, type EditorOptions } from "../src/renderer/editor/view.ts";
import { align } from "../src/renderer/markdown/origins.ts";
import { editingHandlers } from "../src/renderer/menus/editing.ts";
import { translator } from "../src/shared/i18n/index.ts";

beforeAll(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  vi.stubGlobal("requestIdleCallback", () => 0);
});

let editor: Editor | undefined;
afterEach(() => editor?.destroy());

function open(text: string, options: Partial<EditorOptions> = {}): Editor {
  editor?.destroy();
  const nothing = () => {};
  editor = new Editor(document.body, {
    text,
    label: "Note",
    t: translator("en"),
    paths: false,
    source: false,
    onChange: nothing,
    onMove: nothing,
    onEscape: () => false,
    onLink: nothing,
    onLinkForm: nothing,
    onMenu: nothing,
    onSelected: nothing,
    onSourceToggle: nothing,
    onFiles: () => false,
    onImagesDropped: nothing,
    ...options,
  });
  return editor;
}

/** Far enough from 0, which the history reads as long ago. */
const START = 1e6;

const move = ({ view }: Editor, anchor: number, head = anchor) => view.dispatch({ selection: { anchor, head } });
/** Types `text` a letter at a time, as the keyboard does. */
function type({ view }: Editor, text: string, from: number, event = "input.type"): number {
  let time = from;
  for (const letter of text) {
    view.dispatch(view.state.replaceSelection(letter), {
      userEvent: event,
      annotations: Transaction.time.of(START + time),
    });
    time += 100;
  }
  return time;
}
function erase({ view }: Editor, time: number): void {
  const { head } = view.state.selection.main;
  view.dispatch({
    changes: { from: head - 1, to: head },
    userEvent: "delete.backward",
    annotations: Transaction.time.of(START + time),
  });
}
const text = (e: Editor) => e.view.state.doc.toString();
/** The texts undo goes back through. */
function steps(e: Editor): string[] {
  const seen: string[] = [];
  while (undo(e.view)) seen.push(text(e));
  return seen;
}

// Undo

test("a run of typing is one step, until a second without a key", () => {
  const e = open("");
  const time = type(e, "hello", 0);
  type(e, " you", time + 1_100);
  expect(steps(e)).toEqual(["hello", ""]);
  expect(redo(e.view) && text(e)).toBe("hello");
});

test("a move or another kind of change ends the run", () => {
  const e = open("");
  type(e, "ab", 0);
  move(e, 0);
  type(e, "c", 300);
  erase(e, 400);
  type(e, "d", 500);
  expect(steps(e)).toEqual(["ab", "cab", "ab", ""]);
});

test("a composition is one step of its own", () => {
  const e = open("");
  type(e, "a", 0);
  const compose = (from: number, insert: string, to: number, event: string) =>
    e.view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, userEvent: event });
  compose(1, "に", 1, "input.type.compose.start");
  compose(1, "にほ", 2, "input.type.compose");
  compose(1, "日本", 3, "input.type.compose");
  compose(3, "ご", 3, "input.type.compose.start");
  compose(3, "語", 4, "input.type.compose");
  expect(text(e)).toBe("a日本語");
  expect(steps(e)).toEqual(["a日本", "a", ""]);
});

test("each command is a step, and a new change forgets what could be redone", () => {
  const e = open("one two");
  move(e, 0, 3);
  e.run("bold");
  e.run("italic");
  e.run("bullets");
  e.insert("three");
  expect(steps(e)).toEqual(["- ***one*** two", "***one*** two", "**one** two", "one two"]);
  redo(e.view);
  e.insert("x");
  expect(redo(e.view)).toBe(false);
});

test("five hundred steps are kept", () => {
  const e = open("");
  for (let i = 0; i < 500; i++) e.insert("x");
  expect(steps(e)).toHaveLength(500);
});

// What is stored

test("nothing changes in the stored text but what was edited", () => {
  const original = "\ufeff* a\r\n\r\n1) b \r\nmixed\nold\rmac\r\n";
  const e = open(original);
  expect(e.value()).toBe(original);
  const at = text(e).indexOf("mixed");
  move(e, at);
  e.insert("un\n");
  expect(e.value()).toBe(original.replace("mixed", "un\r\nmixed"));
  undo(e.view);
  expect(e.value()).toBe(original);
  expect(open("a\nb\r\nc\n").value()).toBe("a\nb\r\nc\n");
});

test("random edits leave every other byte alone", () => {
  let seed = 5;
  const next = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor((seed / 2147483648) * n);
  };
  const pieces = ["a", "b ", "\r\n", "\n", "\r", "é", "**"];
  for (let round = 0; round < 300; round++) {
    const original = Array.from({ length: next(30) }, () => pieces[next(pieces.length)]).join("");
    const stored = new Stored(original);
    const start = EditorState.create({ doc: stored.text });
    // Capitals are new, small letters are what was there.
    const changes: ChangeSpec[] = [];
    let at = 0;
    for (let i = next(4); i > 0 && at < start.doc.length; i--) {
      const from = at + next(start.doc.length - at + 1);
      const to = Math.min(start.doc.length, from + next(3));
      changes.push({ from, to, insert: next(2) ? "X\nY" : "" });
      at = to + 1;
    }
    const { state, changes: set } = start.update({ changes });
    const after = stored.after(set, state.doc.toString());
    expect(new Stored(after).text).toBe(state.doc.toString());
    const kept: string[] = [];
    const normal = (text: string) => text.replace(/\r\n?/g, "\n");
    set.iterGaps((from, _to, length) => kept.push(start.doc.sliceString(from, from + length)));
    for (const run of kept) expect(normal(after)).toContain(run);
    // A `\r\n` is kept whole or taken whole.
    const pairs = (text: string) => (text.match(/\r\n/g) ?? []).length;
    const added = changes.length === 0 ? 0 : (after.match(/X\r\nY/g) ?? []).length;
    expect(pairs(after) - added).toBeLessThanOrEqual(pairs(original));
  }
});

// Which blocks show their source

const drawn = (e: Editor) => [...e.view.dom.querySelectorAll(".ed-block")].map((block) => block.textContent?.trim());
const sources = (e: Editor) =>
  [...e.view.dom.querySelectorAll(".cm-line:not(.ed-blank)")].map((line) => line.textContent);

test("the blocks the selection touches show their source, the others are drawn", () => {
  const e = open("one\n\n**two**\n\n- a\n- b\n  - c\n\nend\n");
  expect(sources(e)).toEqual(["one"]);
  expect(drawn(e)).toEqual(["two", expect.stringMatching(/a\s*b\s*c/), "end"]);
  move(e, 6);
  expect(sources(e)).toEqual(["**two**"]);
  move(e, text(e).indexOf("b\n"));
  expect(sources(e)).toEqual(["- b"]);
  expect(drawn(e)).toEqual(["one", "two", "a", "c", "end"]);
  move(e, 1, 8);
  expect(sources(e)).toEqual(["one", "**two**"]);
  // Between two blocks: a line to write on.
  move(e, 4);
  expect(sources(e)).toEqual([""]);
  move(e, 0, text(e).length);
  expect(drawn(e)).toEqual([]);
});

test("definitions always show, and source view shows everything", () => {
  const e = open("one\n\n[a][b]\n\n[b]: https://e.org\n");
  expect(sources(e)).toEqual(["one", "[b]: https://e.org"]);
  e.configure({ label: "Text", t: translator("en"), paths: false, source: true });
  expect(drawn(e)).toEqual([]);
  expect(sources(e)).toEqual(["one", "", "[a][b]", "", "[b]: https://e.org", ""]);
});

test("drawn text is found in its source", () => {
  const source = "Some **bold** and `code` with \\*star &amp; [a link](https://e.com).";
  const shown = "Some bold and code with *star & a link.";
  const at = (word: string) => source.slice(align(shown.slice(0, shown.indexOf(word) + 1), source) - 1);
  expect(at("bold")).toMatch(/^bold/);
  expect(at("*star")).toMatch(/^\*star/);
  expect(at("a link")).toMatch(/^a link/);
  expect(align("one t", "one\ntwo")).toBe(5);
});

test("a paste keeps what the page meant, and says when images were left out", () => {
  const dropped = vi.fn();
  const e = open("see ", { onImagesDropped: dropped });
  move(e, 4);
  const paste = (data: Record<string, string>) => {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    const clipboardData = { getData: (type: string) => data[type] ?? "", files: [] };
    e.view.contentDOM.dispatchEvent(Object.assign(event, { clipboardData }));
  };
  const html = { "text/plain": "it", "text/html": '<b>it</b><img src="https://e.org/i.png">' };
  paste(html);
  expect(text(e)).toBe("see **it**");
  expect(dropped).toHaveBeenCalledOnce();
  e.expectPlainPaste();
  paste(html);
  expect(text(e)).toBe("see **it**it");
  expect(steps(e)).toEqual(["see **it**", "see "]);
  expect(e.view.state.selection.eq(EditorSelection.single(4))).toBe(true);
});

test("an image alone deletes nothing, and a dropped file is not written out", () => {
  const dropped = vi.fn();
  const files = vi.fn(() => false);
  const e = open("hello world", { onImagesDropped: dropped, onFiles: files });
  move(e, 0, 5);
  const send = (type: string, name: string, data: object) =>
    e.view.contentDOM.dispatchEvent(
      Object.assign(new Event(type, { bubbles: true, cancelable: true }), { [name]: data }),
    );
  const file = new File(["SECRET=1"], ".env");
  send("paste", "clipboardData", { getData: () => "", files: [file] });
  const html = '<img src="https://e.org/i.png">';
  send("paste", "clipboardData", { getData: (type: string) => (type === "text/html" ? html : ""), files: [] });
  expect(dropped).toHaveBeenCalledTimes(2);
  send("drop", "dataTransfer", { files: [file], getData: () => "" });
  expect(files).toHaveBeenCalledTimes(2);
  expect(text(e)).toBe("hello world");
});

test("undo then redo from the Edit menu bring the text back", () => {
  const e = open("");
  const next = type(e, "one", 0);
  move(e, 0);
  type(e, "A", next + 5000);
  // jsdom does not know it.
  Object.defineProperty(e.view.contentDOM, "isContentEditable", { value: true });
  const menu = editingHandlers(e.view.contentDOM, false);
  menu.undo?.run();
  expect(text(e)).toBe("one");
  menu.redo?.run();
  expect(text(e)).toBe("Aone");
});

// Dictation: tests/voice/insert.test.ts has the words themselves.

const late = () => {
  throw new Error("the editor is there");
};

test("dictated words go where the caret was, whatever is typed around them", () => {
  const { view } = open("Start.  End.");
  const place = (editor as Editor).dictate(late);
  // At the start of the text: before everything.
  move(editor as Editor, 7);
  const here = (editor as Editor).dictate(late);
  here.write(" One. ");
  expect(view.state.doc.toString()).toBe("Start. One. End.");
  expect(view.state.selection.main.head).toBe(11);
  view.dispatch({ changes: { from: 0, insert: "Alexandre " }, selection: { anchor: 0 }, userEvent: "input.type" });
  here.write("Two.");
  expect(view.state.doc.toString()).toBe("Alexandre Start. One. Two. End.");
  // The caret was elsewhere: it stays.
  expect(view.state.selection.main.head).toBe(0);
  here.write("  ");
  place.end();
  here.end();
  expect(view.state.doc.toString()).toBe("Alexandre Start. One. Two. End.");
});

test("one take is one step to undo, unless something is typed in between", () => {
  const made = open("Notes");
  const text = () => made.view.state.doc.toString();
  let time = type(made, "", 0);
  move(made, 5);
  time = type(made, ":", time);
  const place = made.dictate(late);
  vi.useFakeTimers({ now: START + time, toFake: ["Date"] });
  for (const phrase of ["One.", "Two.", "Three."]) {
    vi.advanceTimersByTime(5_000);
    place.write(phrase);
  }
  expect(text()).toBe("Notes: One. Two. Three.");
  undo(made.view);
  expect(text()).toBe("Notes:");
  redo(made.view);
  expect(text()).toBe("Notes: One. Two. Three.");
  made.view.dispatch(made.view.state.replaceSelection("!"), { userEvent: "input.type" });
  place.write("Four.");
  expect(text()).toBe("Notes: One. Two. Three.! Four.");
  undo(made.view);
  expect(text()).toBe("Notes: One. Two. Three.!");
  undo(made.view);
  expect(text()).toBe("Notes: One. Two. Three.");
  vi.useRealTimers();
});

test("words that come once the editor is gone are given with all of its text", () => {
  const texts: string[] = [];
  const made = open("a\r\nb");
  move(made, 3);
  const place = made.dictate((text) => texts.push(text));
  place.write("One.");
  made.destroy();
  place.write("Two.");
  place.write("Three.");
  expect(texts).toEqual(["a\r\nb One. Two.", "a\r\nb One. Two. Three."]);
});
