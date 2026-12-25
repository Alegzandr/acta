// @vitest-environment jsdom
/** Esc in a dialog is the app's to answer, never the browser's alone (`tests/electron/page.tsx` tries it for real). */
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Dialog, Menu } from "../src/renderer/design/components/overlay.tsx";
import { press } from "./page.tsx";

let closed: string[];
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  closed = [];
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
let unmount = async () => {};
afterEach(() => unmount());

async function draw(node: ReactNode) {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  unmount = async () => {
    await act(() => root.unmount());
    document.body.replaceChildren();
  };
  await act(() => root.render(node));
  return (next: ReactNode) => act(() => root.render(next));
}
/** Whether the key was taken from the browser. */
const pressEsc = async (from: Element | null, more: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...more });
  await act(async () => void from?.dispatchEvent(e));
  return e.defaultPrevented;
};
const say = (what: string) => () => void closed.push(what);

test("each Esc asks the app and is taken from the browser, wherever the focus is", async () => {
  await draw(
    <Dialog label="Import" onClose={say("asked")}>
      <button type="button">Cancel</button>
    </Dialog>,
  );
  const button = document.querySelector("button");
  expect(await pressEsc(button)).toBe(true);
  // A button disabled meanwhile leaves the focus to the page.
  expect(await pressEsc(document.body)).toBe(true);
  expect(closed).toEqual(["asked", "asked"]);
  expect(await pressEsc(button, { isComposing: true })).toBe(false);
  expect(closed).toHaveLength(2);
});

test("one closed by the browser alone opens again, one the app closed does not", async () => {
  const render = await draw(
    <Dialog label="Import" onClose={say("asked")}>
      <button type="button" data-autofocus>
        Cancel
      </button>
    </Dialog>,
  );
  const dialog = document.querySelector("dialog") as HTMLDialogElement;
  (document.activeElement as HTMLElement).blur();
  dialog.open = false;
  dialog.dispatchEvent(new Event("close"));
  expect([dialog.open, document.activeElement?.textContent]).toEqual([true, "Cancel"]);
  await render(null);
  dialog.dispatchEvent(new Event("close"));
  expect(dialog.open).toBe(false);
});

test("Esc is for what is on top: a menu, a field with an Esc of its own, the inner dialog", async () => {
  const outer = (inner: ReactNode) => (
    <Dialog label="Outer" onClose={say("outer")}>
      <input onKeyDown={(e) => e.key === "Escape" && e.preventDefault()} />
      {inner}
    </Dialog>
  );
  const render = await draw(outer(null));
  await press(document.querySelector("input"), "Escape");
  expect(closed).toEqual([]);
  await render(
    outer(
      <Menu
        label="Into"
        items={[{ id: "a", label: "Acta" }]}
        anchor={{ x: 0, y: 0 }}
        onPick={() => {}}
        onClose={say("menu")}
      />,
    ),
  );
  await press(document.querySelector("[role=menuitem]"), "Escape");
  expect(closed).toEqual(["menu"]);
  await render(
    outer(
      <Dialog label="Inner" onClose={say("inner")}>
        <button type="button">Inner</button>
      </Dialog>,
    ),
  );
  await press(document.querySelector("dialog dialog button"), "Escape");
  await press(document.body, "Escape");
  expect(closed).toEqual(["menu", "inner", "inner"]);
  await render(outer(null));
  await press(document.body, "Escape");
  expect(closed).toEqual(["menu", "inner", "inner", "outer"]);
});
