// @vitest-environment jsdom
import { act, createElement, useRef } from "react";
import { createRoot } from "react-dom/client";
import { beforeAll, expect, test, vi } from "vitest";
import { type CommandHandlers, listenToKeys, useCommands } from "../src/renderer/commands/use-commands.ts";
import { NO_RECORD } from "../src/renderer/tree/model.ts";

beforeAll(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

const ran: string[] = [];
const page: CommandHandlers = Object.fromEntries(
  Object.keys(NO_RECORD).map((id) => [id, { run: () => void ran.push(id) }]),
);
function App() {
  const rows = useRef<HTMLDivElement>(null);
  useCommands(page);
  useCommands(NO_RECORD, rows);
  return createElement("div", { ref: rows }, createElement("div", { id: "inbox", tabIndex: 0 }));
}

test("the keys of a row that is no record do not reach the page in front", async () => {
  const place = document.body.appendChild(document.createElement("div"));
  const root = createRoot(place);
  await act(() => root.render(createElement(App)));
  const stop = listenToKeys({ mac: false, linux: true, passes: () => false });
  const press = (target: Element | null, key: string, held = {}) =>
    target?.dispatchEvent(new KeyboardEvent("keydown", { key, ...held, bubbles: true, cancelable: true }));
  const all = (target: Element | null) => {
    for (const key of ["Delete", "F2", "e", "s", "m", "d", "r"]) press(target, key);
    press(target, "ArrowUp", { altKey: true });
  };
  all(document.querySelector("#inbox"));
  expect(ran).toEqual([]);
  all(document.body);
  expect(ran).toContain("record.status");
  stop();
  await act(() => root.unmount());
});
