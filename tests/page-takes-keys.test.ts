// @vitest-environment jsdom
/** Where the keyboard goes when a page opens by its name, and the room the areas share. */
import { beforeEach, expect, test } from "vitest";
import { saysItself } from "../src/renderer/design/components/controls.tsx";
import { go } from "../src/renderer/workbench/bench.ts";
import { thenFocusPage } from "../src/renderer/workbench/focus.ts";
import { roomRect } from "../src/renderer/workbench/room.ts";

const byId = (id: string) => document.getElementById(id) as HTMLElement;
const focused = () => document.activeElement?.id;

beforeEach(() => {
  document.body.innerHTML = `
    <div class="a-shell" id="shell">
      <div class="a-shell-side" data-group="left-0"><div id="row" tabindex="0"></div></div>
      <div class="a-body" id="body"><div data-group="page-0" id="page"><button id="inside"></button></div></div>
    </div>`;
});

test("a page opened from a row of the tree has the keys", () => {
  byId("row").focus();
  thenFocusPage(() => go({ page: "topic", id: 1 }));
  expect(focused()).toBe("page");
});

test("nothing moves when no page opens, nor when the page had the keys", () => {
  byId("row").focus();
  thenFocusPage(() => {});
  expect(focused()).toBe("row");
  byId("inside").focus();
  thenFocusPage(() => go({ page: "topic", id: 2 }));
  expect(focused()).toBe("inside");
});

test("the room is as wide as the window, whether the sidebar stands in it or not", () => {
  const rect = (x: number, y: number, width: number, height: number) => () => new DOMRect(x, y, width, height);
  globalThis.DOMRect ??= class {
    constructor(
      public x = 0,
      public y = 0,
      public width = 0,
      public height = 0,
    ) {}
  } as unknown as typeof DOMRect;
  byId("shell").getBoundingClientRect = rect(0, 0, 1100, 700);
  byId("body").getBoundingClientRect = rect(227, 40, 873, 630);
  expect(roomRect()).toEqual({ x: 0, y: 40, width: 1100, height: 630 });
});

test("a tip says what is cut, and never what is there to read", () => {
  document.body.innerHTML = `<div class="a-truncate" id="around"><span id="tipped" data-tip="A long name">A long name</span></div>`;
  const tipped = byId("tipped");
  // jsdom lays nothing out, and has no innerText.
  Object.defineProperty(tipped, "innerText", { value: "A long name" });
  expect(saysItself(tipped)).toBe(true);
  Object.defineProperty(byId("around"), "scrollWidth", { value: 179 });
  expect(saysItself(tipped)).toBe(false);
  Object.defineProperty(byId("around"), "clientWidth", { value: 179 });
  tipped.dataset.tip = "Something else";
  expect(saysItself(tipped)).toBe(false);
});
