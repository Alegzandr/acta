// @vitest-environment jsdom
import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Tick } from "../src/core/tasks.ts";
import { type AppContext, Context } from "../src/renderer/context.ts";
import { Markdown } from "../src/renderer/markdown.tsx";
import { translator } from "../src/shared/i18n/index.ts";

vi.hoisted(() => Object.assign(window, { acta: { onChanged: () => {} } }));

let root: Root;
const openLink = vi.fn(async () => {});
const copyText = vi.fn(async () => {});

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("requestIdleCallback", () => 0);
  vi.stubGlobal("cancelIdleCallback", () => {});
  Object.assign(window, { acta: { openLink, copyText } });
  vi.clearAllMocks();
});
afterEach(() => act(() => root.unmount()));

function draw(text: string, onTick?: (tick: Tick) => void): HTMLElement {
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  const app = { t: translator("en") } as AppContext;
  act(() =>
    root.render(
      <StrictMode>
        <Context value={app}>
          <Markdown text={text} onTick={onTick} />
        </Context>
      </StrictMode>,
    ),
  );
  return host;
}

test("Enter on a link that lies warns, and the same press does not answer", () => {
  for (const text of ["[github.com](https://evil.example)", "[![https://github.com](x.png)](https://evil.example)"]) {
    const link = draw(text).querySelector<HTMLElement>("[data-link]");
    const press = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    act(() => void link?.dispatchEvent(press));
    expect(press.defaultPrevented).toBe(true);
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("evil.example");
    expect(openLink).not.toHaveBeenCalled();
    act(() => root.unmount());
  }
  draw("");
});

test("code is copied while a text is selected", () => {
  const host = draw("some words\n\n```\nlet x\n```");
  getSelection()?.selectAllChildren(host.querySelector("p") as Node);
  act(() => host.querySelector<HTMLElement>(".md-copy")?.click());
  expect(copyText).toHaveBeenCalledWith("let x");
});

test("a click on a box ticks it, and nothing around the text hears it", () => {
  const onTick = vi.fn();
  const heard = vi.fn();
  const host = draw("- [ ] one", onTick);
  document.body.addEventListener("click", heard);
  document.body.addEventListener("dblclick", heard);
  const box = host.querySelector<HTMLElement>(".md-check");
  act(() => box?.click());
  act(() => void box?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
  expect(onTick.mock.calls).toEqual([
    [{ was: "- [ ] one", checked: true, nth: 0, among: 1, fenced: false, under: "" }],
  ]);
  const press = new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true });
  act(() => void box?.dispatchEvent(press));
  // The page would scroll.
  expect(press.defaultPrevented).toBe(true);
  expect(onTick).toHaveBeenCalledTimes(2);
  expect(heard).not.toHaveBeenCalled();
  document.body.removeEventListener("click", heard);
  document.body.removeEventListener("dblclick", heard);
});

test("a copy gives the Markdown of what is selected", () => {
  const host = draw("Some **bold** words");
  getSelection()?.selectAllChildren(host.querySelector("strong") as Node);
  const setData = vi.fn();
  const copy = Object.assign(new Event("copy", { bubbles: true, cancelable: true }), { clipboardData: { setData } });
  act(() => void host.querySelector("strong")?.dispatchEvent(copy));
  expect(setData).toHaveBeenCalledWith("text/plain", "**bold**");
  expect(copy.defaultPrevented).toBe(true);
});

test("a right click away from the selection keeps the menu of the page", () => {
  const host = draw("Some words and [a link](https://a.test)");
  getSelection()?.selectAllChildren(host.querySelector("p") as Node);
  Range.prototype.getClientRects = () => [new DOMRect(0, 0, 100, 20)] as unknown as DOMRectList;
  const click = (target: Element | null, clientX: number) => {
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX, clientY: 10 });
    act(() => void target?.dispatchEvent(event));
    return event.defaultPrevented;
  };
  expect(click(host.querySelector("p"), 300)).toBe(false);
  expect(document.querySelector("[role=menu]")).toBeNull();
  expect(click(host.querySelector("p"), 50)).toBe(true);
  expect(document.querySelector("[role=menu]")?.textContent).toBe("CopyCopy as plain text");
  act(() => document.querySelectorAll<HTMLElement>("[role=menuitem]")[1]?.click());
  expect(copyText).toHaveBeenCalledWith("Some words and a link");
  expect(click(host.querySelector("a"), 300)).toBe(true);
  expect(document.querySelector("[role=menu]")?.textContent).toBe("Open linkCopy link address");
});

test("the first image of a text leaves what is drawn in place", async () => {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
    },
  );
  const image = { id: 1, name: "plan.png", kind: "image", hash: "h", pixels: null };
  const call = vi.fn(async () => ({ ok: [image] }));
  Object.assign(window.acta, { call });
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  const app = { t: translator("en") } as AppContext;
  const show = (text: string) =>
    act(async () =>
      root.render(
        <Context value={app}>
          <Markdown text={text} projectId={1} />
        </Context>,
      ),
    );
  const words = Array.from({ length: 200 }, (_, i) => `Paragraph ${i} of a long text.`).join("\n\n");
  await show(words);
  expect(call).not.toHaveBeenCalled();
  const drawn = host.querySelector(".md");
  await show(`${words}\n\n![](A-1)`);
  expect(host.querySelector(".md")).toBe(drawn);
  const picture = host.querySelector(".md-picture");
  expect(picture).not.toBeNull();
  // Another one, not known yet: what is there stays.
  call.mockReturnValue(new Promise(() => {}));
  await show(`![](A-2)\n\n${words}\n\n![](A-1)`);
  expect(host.contains(picture)).toBe(true);
  await show(words);
  expect(host.querySelector(".md")).toBe(drawn);
});
