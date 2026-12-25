// @vitest-environment jsdom
import { act, createElement, useMemo, useRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { commandsAt, listenToKeys, runCommand, useCommands } from "../src/renderer/commands/use-commands.ts";
import { focusedRow, passRowOn } from "../src/renderer/list-keys.ts";
import { nearest } from "../src/renderer/menus/model.ts";
import { NO_NAME } from "../src/renderer/tree/model.ts";

beforeAll(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(() => document.body.replaceChildren());

const ran: string[] = [];
const says = (what: string) => ({ run: () => void ran.push(what) });

/** A page with an entry and a topic in it, and the menu bar's button. */
function App() {
  const page = useRef<HTMLDivElement>(null);
  const entry = useMemo(() => focusedRow("entry", () => page.current), []);
  const topic = useMemo(() => focusedRow("topic", () => page.current), []);
  useCommands({ "record.delete": says("page") });
  useCommands({ "entry.delete": { run: () => void ran.push(entry()?.dataset.focus ?? "none") } }, entry);
  useCommands({ "record.delete": { run: () => void ran.push(topic()?.dataset.focus ?? "none") } }, topic);
  const row = (id: string) => createElement("div", { id, key: id, tabIndex: 0, "data-focus": id });
  return createElement(
    "div",
    null,
    createElement("button", { type: "button", id: "bar" }),
    createElement("div", { ref: page }, row("entry:7"), row("topic:3")),
  );
}

test("from the menu bar, Delete is still for the row that had the focus", async () => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(() => root.render(createElement(App)));
  const at = (id: string) => document.getElementById(id);
  const pick = (origin: HTMLElement | null) => {
    at("bar")?.focus();
    const handlers = commandsAt(origin);
    const handler = handlers.get(nearest("record.delete", handlers));
    origin?.focus();
    handler?.run();
    return ran.pop();
  };
  expect(pick(at("entry:7"))).toBe("entry:7");
  expect(pick(at("topic:3"))).toBe("topic:3");
  expect(pick(null)).toBe("page");
  at("topic:3")?.focus();
  runCommand("record.delete");
  expect(ran.pop()).toBe("topic:3");
  await act(() => root.unmount());
});

test("a row of a list that goes leaves the focus to its neighbour", async () => {
  document.body.innerHTML = `<div class="a-page">
    <div class="a-list-scroll"><div class="a-items">
      <div class="a-item" tabindex="0">One</div><div class="a-item" tabindex="0">Two</div></div></div>
    <div class="a-reader"><div class="a-items"><div class="a-item" tabindex="0">New topic</div></div></div></div>`;
  const [one, two] = document.querySelectorAll<HTMLElement>(".a-item");
  // The last of the list: never what the reader beside it offers.
  two?.focus();
  passRowOn();
  two?.remove();
  await vi.waitFor(() => expect(document.activeElement).toBe(one));
});

/** A memory on the page of its topic. */
function Row() {
  const box = useRef<HTMLDivElement>(null);
  useCommands({ "record.rename": says("page") });
  useCommands({ "kb.edit": says("entry"), ...NO_NAME }, box);
  return createElement("div", { ref: box, id: "memory", tabIndex: 0 });
}

test("E edits a row that has no name of its own, and Rename is not for the page", async () => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(() => root.render(createElement(Row)));
  const stop = listenToKeys({ mac: false, linux: false, passes: () => false });
  const row = document.getElementById("memory");
  row?.dispatchEvent(new KeyboardEvent("keydown", { key: "e", code: "KeyE", bubbles: true }));
  expect(ran.splice(0)).toEqual(["entry"]);
  row?.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", code: "F2", bubbles: true }));
  runCommand("record.rename", row);
  expect(ran).toEqual([]);
  stop();
  await act(() => root.unmount());
});

/** A row being renamed. */
function Naming() {
  const row = useRef<HTMLDivElement>(null);
  useCommands({ "record.delete": says("delete") }, row);
  return createElement("div", { ref: row, id: "row", tabIndex: 0 }, createElement("input", { id: "name" }));
}

test("on macOS, Cmd+Backspace deletes a row, never while its name is typed", async () => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(() => root.render(createElement(Naming)));
  const stop = listenToKeys({ mac: true, linux: false, passes: () => false });
  const press = (id: string) => {
    const key = new KeyboardEvent("keydown", { key: "Backspace", metaKey: true, bubbles: true, cancelable: true });
    document.getElementById(id)?.dispatchEvent(key);
    return key.defaultPrevented;
  };
  ran.length = 0;
  // The field's own, which must still get the key.
  expect(press("name")).toBe(false);
  expect(ran).toEqual([]);
  expect(press("row")).toBe(true);
  expect(ran).toEqual(["delete"]);
  stop();
  await act(() => root.unmount());
});
