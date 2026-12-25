import { expect, test } from "vitest";
import { type Rect, type Scene, zoneAt } from "../src/renderer/workbench/zones.ts";
import { addPage, defaults, type Layout, moveTab, type Tab } from "../src/shared/layout.ts";

const rect = (x: number, y: number, width: number, height: number): Rect => ({ x, y, width, height });
const body = rect(0, 40, 1600, 900);
const page = rect(256, 40, 1344, 900);
const layout = addPage(
  defaults(["tab:1"], () => true),
  "tab:2",
);
/** The left sidebar with the tree, and one group with two tabs. */
const scene = (tab: Tab, over: Partial<Scene> = {}): Scene => ({
  ...{ layout, tab, as: null, body, page },
  groups: [
    { place: "left", group: 0, rect: rect(0, 40, 256, 900), strip: null, tabs: [] },
    {
      ...{ place: "page", group: 0, rect: page, strip: rect(256, 40, 1344, 36) },
      tabs: [rect(260, 44, 100, 28), rect(364, 44, 100, 28)],
    },
  ],
  ...over,
});
const at = (x: number, y: number) => ({ x, y });

test("between two tabs, a line says where the tab goes", () => {
  expect(zoneAt(scene("tab:1"), at(440, 50))).toMatchObject({
    target: { place: "page", group: 0, index: 2 },
    line: true,
    preview: { x: 463 },
  });
  expect(zoneAt(scene("tab:2"), at(270, 50))?.target).toEqual({ place: "page", group: 0, index: 0 });
});

test("near the edge of a group, half of it: elsewhere in its own group, nothing", () => {
  const right = zoneAt(scene("tab:2"), at(1500, 500));
  expect(right?.target).toEqual({ place: "page", group: 0, edge: "right" });
  expect(right?.preview).toEqual(rect(932, 40, 668, 900));
  expect(zoneAt(scene("tab:2"), at(900, 450))).toBeNull();
  expect(zoneAt(scene("tab:2"), at(900, 10))).toBeNull();
});

test("a side not on screen is reached along its edge, by a view only", () => {
  const terminal: Tab = "view:terminal";
  expect(zoneAt(scene(terminal), at(1590, 500))?.target).toEqual({ area: "right" });
  expect(zoneAt(scene(terminal), at(900, 930))?.target).toEqual({ area: "bottom" });
  expect(zoneAt(scene(terminal), at(900, 930))?.preview).toEqual(rect(256, 620, 1344, 320));
  // A topic stays among the pages.
  expect(zoneAt(scene("tab:1"), at(900, 930))?.target).toEqual({ place: "page", group: 0, edge: "bottom" });
  expect(zoneAt(scene("tab:1"), at(100, 500))).toBeNull();
  // The inbox may leave them.
  expect(zoneAt(scene("tab:1", { as: "inbox" }), at(100, 500))).not.toBeNull();
});

test("no zone where the window would have no room for what is dropped", () => {
  const right = { place: "right" as const, group: 0, rect: rect(440, 40, 460, 600), strip: null, tabs: [] };
  const terminal = moveTab(layout, "view:terminal", { area: "right" }) as Layout;
  const shown = { layout: terminal, body: rect(0, 40, 900, 600), page: rect(0, 40, 432, 600), groups: [right] };
  expect(zoneAt(scene("view:commits", shown), at(10, 300))).toBeNull();
  expect(zoneAt(scene("view:commits", shown), at(200, 630))?.target).toEqual({ area: "bottom" });
});

test("a view alone in its group does not move onto itself", () => {
  const moved = moveTab(layout, "view:terminal", { area: "right" }) as Layout;
  const box = { place: "right" as const, group: 0, rect: rect(952, 40, 648, 900), strip: null, tabs: [] };
  const there = scene("view:terminal", { layout: moved, page: rect(256, 40, 688, 900), groups: [box] });
  expect(zoneAt(there, at(1300, 500))).toBeNull();
});
