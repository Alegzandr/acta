// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { heading } from "../src/renderer/design/aim.ts";
import { Menu, type MenuEntry } from "../src/renderer/design/components/overlay.tsx";

beforeAll(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(() => document.body.replaceChildren());

const items: MenuEntry[] = [
  { id: "open", label: "Open" },
  { id: "status", label: "Set status", submenu: [{ id: "done", label: "Done" }] },
];
const menu = (label: string) =>
  createElement(Menu, { key: label, label, items, anchor: { x: 0, y: 0 }, onPick() {}, onClose() {} });

test("a menu that closes gives the focus back at once, and only a copy of it fades", async () => {
  const button = document.body.appendChild(document.createElement("button"));
  button.focus();
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(() => root.render(menu("One")));
  expect(document.activeElement?.textContent).toBe("Open");
  // Another in its place: neither fades.
  await act(() => root.render(menu("Two")));
  expect(document.querySelector(".a-menu-gone")).toBeNull();
  expect(document.querySelector<HTMLElement>(".a-menu")?.style.animation).toBe("none");
  await act(() => root.render(null));
  expect(document.querySelector(".a-menu")).toBeNull();
  expect(document.activeElement).toBe(button);
  const gone = document.querySelector<HTMLElement>(".a-menu-gone");
  expect(gone?.ariaHidden).toBe("true");
  expect(gone?.getAttribute("role")).toBeNull();
  gone?.dispatchEvent(new Event("animationend"));
  expect(document.querySelector(".a-menu-gone")).toBeNull();
  await act(() => root.unmount());
});

test("a submenu that closes under its menu does not fade", async () => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(() => root.render(menu("One")));
  const [open, status] = document.querySelectorAll<HTMLElement>("[role=menuitem]");
  await act(() => status?.click());
  expect(document.querySelectorAll(".a-menu")).toHaveLength(2);
  const over = (row: HTMLElement | undefined) =>
    row?.dispatchEvent(new MouseEvent("pointerover", { bubbles: true, clientX: 0, clientY: 0 }));
  await act(() => over(open));
  expect(document.querySelectorAll(".a-menu")).toHaveLength(1);
  expect(document.querySelector(".a-menu-gone")).toBeNull();
  await act(() => root.unmount());
});

test("the pointer is on its way to a submenu inside the triangle to its near edge", () => {
  const beside = { left: 200, right: 400, top: 100, bottom: 300 };
  expect(heading({ x: 100, y: 110 }, { x: 110, y: 125 }, beside)).toBe(true);
  // Straight down, back, and too steep.
  expect(heading({ x: 100, y: 110 }, { x: 100, y: 130 }, beside)).toBe(false);
  expect(heading({ x: 100, y: 110 }, { x: 90, y: 112 }, beside)).toBe(false);
  expect(heading({ x: 100, y: 110 }, { x: 101, y: 130 }, beside)).toBe(false);
  // On the other side of its menu.
  const left = { left: -200, right: 0, top: 100, bottom: 300 };
  expect(heading({ x: 100, y: 110 }, { x: 90, y: 120 }, left)).toBe(true);
});

test("a submenu stays open while the pointer crosses other lines to reach it", async () => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(() => root.render(menu("One")));
  const [open, status] = document.querySelectorAll<HTMLElement>("[role=menuitem]");
  const at = (row: HTMLElement | undefined, type: string, x: number, y: number) =>
    act(() => row?.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y })));
  await at(status, "pointerover", 100, 110);
  const nested = document.querySelector<HTMLElement>(".a-menu[data-nested]");
  if (nested) nested.getBoundingClientRect = () => ({ left: 200, right: 400, top: 0, bottom: 200 }) as DOMRect;
  // The browser says the same point twice on entering a line.
  await at(open, "pointerover", 110, 105);
  await at(open, "pointermove", 110, 105);
  await at(open, "pointermove", 110, 104);
  expect(document.querySelectorAll(".a-menu")).toHaveLength(2);
  // Turned back.
  await at(open, "pointermove", 90, 104);
  expect(document.querySelectorAll(".a-menu")).toHaveLength(1);
  await act(() => root.unmount());
});

test("a digit picks the line it is written on, also after one that is on none", async () => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const picked: string[] = [];
  const items = ["High", "Low"].map((label, i) => ({ id: label, label, keys: `${i + 1}` }));
  const anchor = { x: 0, y: 0 };
  await act(() =>
    root.render(
      <Menu label="Priority" items={items} anchor={anchor} onPick={(id) => picked.push(id)} onClose={() => {}} />,
    ),
  );
  const press = (key: string) =>
    act(() => document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
  await press("3");
  expect(picked).toEqual([]);
  await press("2");
  expect(picked).toEqual(["Low"]);
  await act(() => root.unmount());
});
