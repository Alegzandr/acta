import { beforeEach, expect, test, vi } from "vitest";
import type { OpenFiles } from "../src/core/store/open-files.ts";
import { type Change, pushUndo, redo, undo, undoFrom } from "../src/renderer/undo.ts";
import {
  bench,
  bring,
  change,
  closeOthers,
  closeTab,
  currentHistory,
  currentRoute,
  cycleTab,
  go,
  goFrom,
  hide,
  isAreaSeen,
  isShown,
  lastLayoutChange,
  move,
  moveViewTo,
  openBench,
  putAway,
  reopenTab,
  resizeArea,
  resized,
  retireRoute,
  saveNow,
  setWindowed,
  split,
  step,
  toggleArea,
  windowed,
} from "../src/renderer/workbench/bench.ts";
import { focusedPage, pageTabs, type StoredLayout, setAreaSize } from "../src/shared/layout.ts";
import type { Route } from "../src/shared/route.ts";

vi.mock("../src/renderer/data.ts", () => ({ call: () => Promise.reject(new Error("no data here")) }));
vi.stubGlobal("window", globalThis);
undoFrom({ t: (key: string) => key, toast: () => {} } as Parameters<typeof undoFrom>[0], null);

const topic = (id: number): Route => ({ page: "topic", id });
const steps: Change[] = [];
let kept: StoredLayout | null = null;
let files: OpenFiles = {};
const open = (stored: StoredLayout | null = null, named: OpenFiles = {}) =>
  openBench(stored, {
    has: () => true,
    files: named,
    save: (layout, open) => {
      kept = layout;
      files = open;
    },
    onStep: (one) => {
      steps.push(one);
      pushUndo(one);
    },
  });
const shown = () => pageTabs(bench.get().layout).map((tab) => bench.get().histories[tab]?.routes.at(-1));
const tab = () => focusedPage(bench.get().layout) ?? "tab:0";

beforeEach(() => {
  steps.length = 0;
  kept = null;
  setWindowed({ over: [], overlay: null, maximized: null, folded: false });
  open();
});

test("nothing leads back to a page that is no more", () => {
  const owner = { level: "project", id: 1 } as const;
  const made = (id: number): Route => ({ page: "newDocument", id, owner });
  go(topic(1));
  go(made(1));
  go(topic(2));
  step(-1);
  // Saved: the entry takes its place, between the pages around it.
  retireRoute(made(1), { page: "kb", id: 7 });
  expect(bench.get().histories[tab()]).toEqual({ routes: [topic(1), { page: "kb", id: 7 }, topic(2)], at: 1 });
  // Given up: back to the page before.
  go(made(2));
  retireRoute(made(2), null);
  expect(bench.get().histories[tab()]).toEqual({ routes: [topic(1), { page: "kb", id: 7 }], at: 1 });
  // Alone in its tab, the tab goes, and does not come back.
  go(made(3), { newTab: true });
  expect(pageTabs(bench.get().layout)).toHaveLength(2);
  retireRoute(made(3), null);
  expect(pageTabs(bench.get().layout)).toHaveLength(1);
  expect(bench.get().closed).toEqual([]);
  go(topic(3), { newTab: true });
  go(made(4));
  closeTab(tab());
  expect(bench.get().closed).toEqual([{ routes: [topic(3)], at: 0 }]);
  // Never in the preferences.
  go(made(5));
  saveNow();
  expect(JSON.stringify(kept)).not.toContain("newDocument");
});

test("pages follow each other in a tab, back and forward", () => {
  go(topic(1));
  go(topic(2));
  go(topic(2));
  expect(currentHistory()).toEqual({ routes: [topic(1), topic(2)], at: 1 });
  step(-1);
  expect(currentRoute()).toEqual(topic(1));
  step(-1);
  expect(currentRoute()).toEqual(topic(1));
  step(1);
  expect(currentRoute()).toEqual(topic(2));
  step(-1);
  go(topic(3));
  expect(currentHistory().routes).toEqual([topic(1), topic(3)]);
});

test("a page open in a tab is shown there, not twice", () => {
  go(topic(1));
  go(topic(2), { newTab: true });
  expect(shown()).toEqual([topic(1), topic(2)]);
  go(topic(1), { newTab: true });
  expect(shown()).toEqual([topic(1), topic(2)]);
  expect(currentRoute()).toEqual(topic(1));
  cycleTab(1);
  expect(currentRoute()).toEqual(topic(2));
  cycleTab(1);
  expect(currentRoute()).toEqual(topic(1));
});

test("closed tabs come back with where they had been, the last one stays", () => {
  go(topic(1));
  go(topic(2), { newTab: true });
  go(topic(3));
  closeTab(tab());
  expect(shown()).toEqual([topic(1)]);
  closeTab(tab());
  expect(shown()).toEqual([topic(1)]);
  reopenTab();
  expect(currentHistory()).toEqual({ routes: [topic(2), topic(3)], at: 1 });
  go(topic(4), { newTab: true });
  closeOthers(tab());
  expect(shown()).toEqual([topic(4)]);
  // Reopened while its page is open elsewhere, a tab only shows it.
  go(topic(3));
  reopenTab();
  expect(shown()).toEqual([topic(3)]);
});

test("the topics seen last come first, five at most", () => {
  for (const id of [1, 2, 3, 4, 5, 6, 2]) go(topic(id));
  go({ page: "settings" });
  expect(bench.get().recent).toEqual([2, 6, 5, 4, 3]);
});

test("what is saved opens again, and names no path", () => {
  go(topic(1));
  go({ page: "contacts" }, { newTab: true });
  go({ page: "file", folder: 1, path: "Alexandre.md", from: null });
  go(topic(7), { newTab: true });
  split("row");
  bring("files");
  saveNow();
  expect(JSON.stringify(kept)).not.toContain("Alexandre");
  open(kept, files);
  expect(shown()).toEqual([topic(1), { page: "file", folder: 1, path: "Alexandre.md", from: null }, topic(7)]);
  expect(bench.get().layout.page.groups).toHaveLength(2);
  expect(currentRoute()).toEqual(topic(7));
  expect(isShown("files")).toBe(true);
});

test("the files of the tabs open again where they were, their paths apart from the layout", () => {
  const file = (path: string): Route => ({ page: "file", folder: 1, path, from: "T-1" });
  go(topic(1));
  go(file("a/Alexandre.md"), { newTab: true });
  go(file("b.ts"));
  // A change is of a moment: the file seen before it comes back.
  go({ page: "diff", folder: 1, commit: null, file: { path: "b.ts" } as never, from: null });
  go(topic(2), { newTab: true });
  saveNow();
  expect(JSON.stringify(kept)).not.toMatch(/Alexandre|b\.ts/);
  expect(files).toEqual({ 1: { folder: 1, path: "b.ts", from: "T-1" } });
  open(kept, files);
  expect(shown()).toEqual([topic(1), file("b.ts"), topic(2)]);
  // Its folder is linked no more: no tab without a page.
  open(kept, {});
  expect(shown()).toEqual([topic(1), topic(2)]);
});

test("a tab whose path was not written is dropped, never given another file", () => {
  const file = (path: string): Route => ({ page: "file", folder: 1, path, from: null });
  go(topic(1));
  go(file("a.ts"), { newTab: true });
  saveNow();
  const before = files;
  go(file("b.ts"));
  saveNow();
  open(kept, before);
  expect(shown()).toEqual([topic(1)]);
});

test("a layout change is undone and done again, the pages opened since stay", () => {
  go(topic(1));
  bring("commits");
  expect(isShown("commits")).toBe(true);
  go(topic(2), { newTab: true });
  expect(steps).toHaveLength(1);
  expect(lastLayoutChange()).toBe(steps[0]);
  undo();
  expect(isShown("commits")).toBe(false);
  expect(shown()).toEqual([topic(1), topic(2)]);
  expect(lastLayoutChange()).toBeNull();
  redo();
  expect(isShown("commits")).toBe(true);
  expect(lastLayoutChange()).toBe(steps[0]);
});

test("one drag is one step, and so are resizes by keys in a row", () => {
  const size = () => bench.get().layout.left.size;
  resizeArea("left", 300);
  resizeArea("left", 320);
  expect(steps).toHaveLength(0);
  resized();
  expect(steps).toHaveLength(1);
  expect(size()).toBe(320);
  change(setAreaSize(bench.get().layout, "left", 360), "grow");
  change(setAreaSize(bench.get().layout, "left", 400), "grow");
  expect(steps).toHaveLength(2);
  undo();
  expect(size()).toBe(320);
});

test("without room beside the page, a sidebar comes over it and the layout stays as it is", () => {
  setWindowed({ over: ["left"] });
  expect(isAreaSeen("left")).toBe(false);
  expect(isShown("projects")).toBe(false);
  toggleArea("left");
  expect(windowed.get().overlay).toBe("left");
  expect(isShown("projects")).toBe(true);
  expect(steps).toHaveLength(0);
  // Opening a page from it puts it away.
  go(topic(1));
  expect(windowed.get().overlay).toBeNull();
  bring("projects");
  expect(isShown("projects")).toBe(true);
  expect(bench.get().layout.left.shown).toBe(true);
});

test("a view moves, hides, and comes back where it was", () => {
  go(topic(1));
  expect(moveViewTo("terminal", "bottom", 1)).toBe(true);
  expect(isShown("terminal")).toBe(true);
  hide("terminal");
  expect(isShown("terminal")).toBe(false);
  bring("terminal");
  expect(bench.get().layout.bottom.groups[0]?.tabs).toEqual(["view:terminal"]);
  // The inbox is a page of its project until it is moved to a side.
  expect(bring("inbox")).toBe(false);
});

test("undo brings back the page that a move took out of its tab, and redo takes it again", () => {
  go(topic(1));
  go({ page: "inbox", id: 1 }, { newTab: true });
  expect(move(tab(), { area: "right" }, 1)).toBe(true);
  expect(shown()).toEqual([topic(1)]);
  expect(isShown("inbox")).toBe(true);
  go(topic(2), { newTab: true });
  undo();
  expect(shown()).toHaveLength(3);
  expect(shown()).toContainEqual({ page: "inbox", id: 1 });
  expect(isShown("inbox")).toBe(false);
  redo();
  expect(shown()).toEqual([topic(1), topic(2)]);
  expect(isShown("inbox")).toBe(true);
});

test("the knowledge of a project goes to a side and comes back as its page", () => {
  const knowledge = (level: "project" | "topic", id: number): Route => ({ page: "knowledge", owner: { level, id } });
  go(topic(1));
  go(knowledge("topic", 1), { newTab: true });
  // The view follows a project: what a topic knows stays a page.
  expect(move(tab(), { area: "right" }, 1)).toBe(false);
  go(knowledge("project", 1), { newTab: true });
  expect(move(tab(), { area: "right" }, 1)).toBe(true);
  expect(isShown("knowledge")).toBe(true);
  expect(moveViewTo("knowledge", "page", 2)).toBe(true);
  expect(currentRoute()).toEqual(knowledge("project", 2));
});

test("a view that becomes a page takes the place of the tab that shows it already", () => {
  go(topic(1));
  go({ page: "inbox", id: 1 }, { newTab: true });
  move(tab(), { area: "right" }, 1);
  go({ page: "inbox", id: 1 }, { newTab: true });
  expect(moveViewTo("inbox", "page", 1)).toBe(true);
  expect(shown().filter((route) => route?.page === "inbox")).toHaveLength(1);
  undo();
  expect(shown().filter((route) => route?.page === "inbox")).toHaveLength(1);
  expect(isShown("inbox")).toBe(true);
});

test("the group that covers the window gives way to what is opened elsewhere", () => {
  const cover = (place: "page" | "right") => setWindowed({ maximized: { place, group: 0 } });
  go(topic(1));
  bring("terminal");
  cover("page");
  expect(isShown("terminal")).toBe(false);
  go(topic(2));
  expect(windowed.get().maximized).not.toBeNull();
  bring("terminal");
  expect(windowed.get().maximized).toBeNull();
  expect(isShown("terminal")).toBe(true);
  cover("right");
  expect(isShown("terminal")).toBe(true);
  go({ page: "contacts" });
  expect(windowed.get().maximized).toBeNull();
  cover("page");
  toggleArea("right");
  expect(isAreaSeen("right")).toBe(true);
  // Closing its last tab leaves another group in its place.
  go(topic(3), { newTab: true });
  split("row");
  cover("page");
  closeTab(tab());
  expect(windowed.get().maximized).toBeNull();
});

test("a resize that changes nothing is no step", () => {
  resizeArea("left", bench.get().layout.left.size);
  resized();
  expect(steps).toHaveLength(0);
});

const inbox: Route = { page: "inbox", id: 1 };
const inboxes = () => shown().filter((route) => route?.page === "inbox").length;

test("undo never brings a page back empty, nor twice", () => {
  go(topic(1));
  go(inbox, { newTab: true });
  move(tab(), { area: "right" }, 1);
  undo();
  closeTab(tab());
  redo();
  undo();
  expect(shown().every(Boolean)).toBe(true);
  go(inbox, { newTab: true });
  move(tab(), { area: "right" }, 1);
  go(inbox, { newTab: true });
  undo();
  expect(inboxes()).toBe(1);
});

test("undo keeps the page someone went to since", () => {
  go(topic(1));
  go(inbox, { newTab: true });
  move(tab(), { area: "right" }, 1);
  moveViewTo("inbox", "page", 1);
  go(topic(9));
  undo();
  expect(shown()).toContainEqual(topic(9));
  expect(isShown("inbox")).toBe(true);
});

test("undo shows the whole window again", () => {
  go(topic(1));
  bring("terminal");
  setWindowed({ maximized: { place: "right", group: 0 } });
  undo();
  expect(windowed.get().maximized).toBeNull();
  expect(isShown("terminal")).toBe(false);
});

test("what a view among the pages opens does not cover it", () => {
  const file = (path: string): Route => ({ page: "file", folder: 1, path, from: null });
  const opened = (width: number) => {
    vi.stubGlobal("document", { querySelector: () => ({ clientWidth: width }) });
    open();
    go(topic(1));
    moveViewTo("files", "page", null);
    goFrom("files", file("a"));
    goFrom("files", file("b"));
    const { groups } = bench.get().layout.page;
    return groups.map(({ tabs }) => tabs.map((tab) => (tab === "view:files" ? "files" : 1)));
  };
  // Beside it when there is room for two, the second one in the same place.
  expect(opened(1_000)).toEqual([[1, "files"], [1]]);
  expect(currentRoute()).toEqual(file("b"));
  expect(isShown("files")).toBe(true);
  // In one tab of its own otherwise.
  expect(opened(700)).toEqual([[1, "files", 1]]);
  expect(currentHistory().routes).toEqual([file("a"), file("b")]);
  vi.unstubAllGlobals();
  vi.stubGlobal("window", globalThis);
});

test("the terminal put away takes its sidebar with it, and comes back in front", () => {
  open();
  bring("terminal");
  expect(isShown("terminal")).toBe(true);
  putAway("terminal");
  expect([isShown("terminal"), isAreaSeen("right"), isShown("chat")]).toEqual([false, false, false]);
  bring("terminal");
  expect(isShown("terminal")).toBe(true);
  // Another view leaves the sidebar as it is.
  bring("chat");
  putAway("chat");
  expect([isShown("chat"), isAreaSeen("right")]).toEqual([false, true]);
});
