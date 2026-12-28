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

test("a menu that closes gives the focus back and is gone at once", async () => {
  const button = document.body.appendChild(document.createElement("button"));
  button.focus();
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(() => root.render(menu("One")));
  expect(document.activeElement?.textContent).toBe("Open");
  await act(() => root.render(null));
  expect(document.querySelector(".a-menu")).toBeNull();
  expect(document.activeElement).toBe(button);
  expect(document.body.childElementCount).toBe(2);
  await act(() => root.unmount());
});

test("the pointer on another line closes a submenu", async () => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(() => root.render(menu("One")));
  const [open, status] = document.querySelectorAll<HTMLElement>("[role=menuitem]");
  await act(() => status?.click());
  expect(document.querySelectorAll(".a-menu")).toHaveLength(2);
  const over = (row: HTMLElement | undefined) =>
    row?.dispatchEvent(new MouseEvent("pointerover", { bubbles: true, clientX: 0, clientY: 0 }));
  await act(() => over(open));
  expect(document.querySelectorAll(".a-menu")).toHaveLength(1);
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

test("a press outside a menu of the right click only closes it, and one of a button lets it through", async () => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const button = document.body.appendChild(document.createElement("button"));
  const onClose = vi.fn();
  const open = (anchor: HTMLElement | { x: number; y: number }) =>
    act(() => root.render(<Menu label="Row" items={items} anchor={anchor} onPick={() => {}} onClose={onClose} />));
  const press = (on: Element | null) => {
    const focused = document.activeElement;
    on?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true }));
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    on?.dispatchEvent(down);
    expect(document.activeElement).toBe(focused);
    return down.defaultPrevented;
  };
  await open({ x: 0, y: 0 });
  expect(press(document.querySelector(".a-menu-under"))).toBe(true);
  expect(onClose).toHaveBeenCalledTimes(1);
  await open(button);
  expect(document.querySelector(".a-menu-under")).toBeNull();
  expect(press(button)).toBe(false);
  expect(onClose).toHaveBeenCalledTimes(2);
  await act(() => root.unmount());
});

const over = (on: Element | null | undefined) =>
  act(() => on?.dispatchEvent(new MouseEvent("pointerover", { bubbles: true, clientX: 0, clientY: 0 })));
const key = (name: string) =>
  act(() => document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true })));
const lit = () => document.activeElement?.closest("[role=menuitem]")?.textContent ?? null;

test("only the line under the pointer is lit, none on a greyed one, a separator or outside", async () => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const items: MenuEntry[] = [
    { id: "open", label: "Open" },
    "line",
    { id: "paste", label: "Paste", disabled: true },
    { id: "status", label: "Set status", submenu: [{ id: "done", label: "Done" }] },
    { id: "last", label: "Last" },
  ];
  // Opened by a click: nothing is lit, and the keys start at an end.
  document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
  await act(() =>
    root.render(<Menu label="Row" items={items} anchor={{ x: 0, y: 0 }} onPick={() => {}} onClose={() => {}} />),
  );
  const menu = document.querySelector(".a-menu");
  expect([lit(), document.activeElement]).toEqual([null, menu]);
  await key("ArrowUp");
  expect(lit()).toBe("Last");
  const line = (text: string) =>
    [...document.querySelectorAll("[role=menuitem]")].find((one) => one.textContent === text);
  for (const away of [line("Paste"), document.querySelector(".a-menu-line"), menu]) {
    await over(line("Open"));
    expect(lit()).toBe("Open");
    await over(away);
    expect(lit()).toBeNull();
  }
  // A submenu that the pointer opens leaves the keyboard on its line, and closes on a greyed one.
  await over(line("Set status"));
  expect([lit(), document.querySelectorAll(".a-menu").length]).toEqual(["Set status", 2]);
  await key("ArrowRight");
  expect(lit()).toBe("Done");
  await key("Escape");
  expect([lit(), document.querySelectorAll(".a-menu").length]).toEqual(["Set status", 1]);
  // In again by the key, once the pointer has touched its line.
  await key("ArrowRight");
  await over(line("Set status"));
  expect(lit()).toBe("Set status");
  await key("ArrowRight");
  expect(lit()).toBe("Done");
  await key("Escape");
  await over(line("Set status"));
  await over(line("Paste"));
  expect([lit(), document.querySelectorAll(".a-menu").length]).toEqual([null, 1]);
  await act(() => root.unmount());
});

test("a menu that the pointer slides to has no line lit, whatever the last key", async () => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(() => root.render(menu("File")));
  await key("ArrowDown");
  const moved = new MouseEvent("pointermove", { bubbles: true });
  Object.defineProperty(moved, "movementX", { value: 4 });
  document.body.dispatchEvent(moved);
  await act(() => root.render(menu("Edit")));
  expect(lit()).toBeNull();
  await key("ArrowDown");
  await act(() => root.render(menu("View")));
  expect(lit()).toBe("Open");
  await act(() => root.unmount());
});
