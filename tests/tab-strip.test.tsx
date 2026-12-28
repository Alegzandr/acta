// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeAll, expect, test, vi } from "vitest";
import { type TabItem, TabStrip } from "../src/renderer/design/index.ts";

beforeAll(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

test("a view and a page close by their cross, the page that has to stay has none", async () => {
  const place = document.body.appendChild(document.createElement("div"));
  const root = createRoot(place);
  const onSelect = vi.fn();
  const onClose = vi.fn();
  const tabs: TabItem[] = [
    { id: "view:chat", title: "Chat", view: true },
    { id: "tab:1", title: "Alexandre" },
    { id: "tab:2", title: "Stays", closable: false },
  ];
  await act(() => root.render(createElement(TabStrip, { label: "Tabs", tabs, active: "tab:1", onSelect, onClose })));
  const cross = (id: string) => place.querySelector<HTMLElement>(`[data-tab="${id}"] .a-tab-close`);
  expect(cross("view:chat")?.getAttribute("aria-label")).toBe("view.hide");
  expect(cross("tab:1")?.getAttribute("aria-label")).toBe("tab.close");
  expect(cross("tab:2")).toBeNull();
  await act(() => cross("view:chat")?.click());
  expect(onClose.mock.calls).toEqual([["view:chat"]]);
  expect(onSelect).not.toHaveBeenCalled();
  await act(() => root.unmount());
});

test("a tab comes in front on the press, not by its cross nor by another button", async () => {
  const place = document.body.appendChild(document.createElement("div"));
  const root = createRoot(place);
  const onSelect = vi.fn();
  const tabs: TabItem[] = [
    { id: "tab:1", title: "Alexandre" },
    { id: "tab:2", title: "Meridel" },
  ];
  await act(() =>
    root.render(createElement(TabStrip, { label: "Tabs", tabs, active: "tab:1", onSelect, onClose: vi.fn() })),
  );
  const tab = place.querySelector('[data-tab="tab:2"]');
  const press = (on: Element | null | undefined, button = 0) =>
    act(() => on?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button })));
  await press(tab?.querySelector(".a-tab-close"));
  await press(tab, 1);
  await press(tab, 2);
  expect(onSelect).not.toHaveBeenCalled();
  await press(tab);
  expect(onSelect.mock.calls).toEqual([["tab:2"]]);
  await act(() => root.unmount());
});
