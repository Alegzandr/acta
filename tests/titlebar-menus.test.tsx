// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Titlebar } from "../src/renderer/design/index.ts";

/** What jsdom does not lay out: the width of the bar, with the window's buttons in its padding, and what its content needs. */
const BUTTONS = 138;
let room = 1000;
let resized: () => void = () => {};
const needs = (header: Element) => (header.hasAttribute("data-folded") ? 500 : 800);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(told: () => void) {
        resized = told;
      }
      observe() {}
      disconnect() {}
    },
  );
  Object.defineProperty(document, "fonts", { configurable: true, value: new EventTarget() });
  vi.spyOn(window, "getComputedStyle").mockReturnValue({ paddingRight: `${BUTTONS}px` } as CSSStyleDeclaration);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const header = this.closest(".a-titlebar");
    const right = !header || header === this ? room + BUTTONS : Math.max(room, needs(header));
    return new DOMRect(0, 0, right, 40);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("the menus are named while they all fit, and behind their button otherwise", async () => {
  room = 1000;
  const place = document.body.appendChild(document.createElement("div"));
  const root = createRoot(place);
  const onMenuFold = vi.fn();
  const menus = [
    { id: "file", label: "File", letter: "f" },
    { id: "edit", label: "Edit", letter: "e" },
  ];
  const bar = { menus, onMenuFold, navigation: null, toggles: null, searchKeys: "", onSearch: () => {} };
  await act(() => root.render(createElement(Titlebar, bar)));
  const folded = () => place.querySelector(".a-titlebar")?.hasAttribute("data-folded");
  expect(folded()).toBe(false);
  room = 799;
  resized();
  expect(folded()).toBe(true);
  // Still too narrow: nothing changes place, so nothing that is open closes.
  room = 700;
  resized();
  expect(folded()).toBe(true);
  expect(onMenuFold).toHaveBeenCalledTimes(1);
  room = 800;
  resized();
  expect(folded()).toBe(false);
  expect(onMenuFold).toHaveBeenCalledTimes(2);
  expect(place.querySelector("u")).toBeNull();
  await act(() => root.render(createElement(Titlebar, { ...bar, showLetters: true })));
  expect([...place.querySelectorAll("u")].map((letter) => letter.textContent)).toEqual(["F", "E"]);
  await act(() => root.unmount());
});
