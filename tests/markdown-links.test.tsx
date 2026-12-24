// @vitest-environment jsdom
import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type AppContext, Context } from "../src/renderer/context.ts";
import { Markdown } from "../src/renderer/markdown.tsx";
import { translator } from "../src/shared/i18n/index.ts";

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

function draw(text: string): HTMLElement {
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  const app = { t: translator("en") } as AppContext;
  act(() =>
    root.render(
      <StrictMode>
        <Context value={app}>
          <Markdown text={text} />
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
