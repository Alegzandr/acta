// @vitest-environment jsdom
/** What is typed in Settings is never lost, and one press of "Test connection" is one test. */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { KeptField } from "../src/renderer/settings/kept-field.tsx";

let root: Root;
let value: string;
let save: (text: string) => Promise<string | null | false>;
const saved: string[] = [];
const field = () => document.querySelector("input") as HTMLInputElement;
const draw = () => act(async () => root.render(createElement(KeptField, { label: "Name", value, save })));
const type = (text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field(), text);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
const press = (key: string) =>
  act(async () => void field().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  saved.length = 0;
  value = "";
  save = async (text) => {
    saved.push(text);
    return null;
  };
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await draw();
});
afterEach(() => act(async () => root.unmount()));

test("Enter keeps what is typed, Esc brings back what is stored", async () => {
  await type(" Alexandre ");
  await press("Enter");
  expect(saved).toEqual(["Alexandre"]);
  value = "Alexandre";
  await draw();
  expect(field().value).toBe("Alexandre");
  await type("Alex");
  await press("Escape");
  expect(field().value).toBe("Alexandre");
  expect(saved).toHaveLength(1);
});

test("typing that goes on after Enter stays", async () => {
  await type("Alexandre");
  await press("Enter");
  await type("Alexandre D");
  value = "Alexandre";
  await draw();
  expect(field().value).toBe("Alexandre D");
});

test("what is typed is kept when the page goes, and when Acta ends", async () => {
  await type("Alexandre");
  window.dispatchEvent(new Event("beforeunload"));
  expect(saved).toEqual(["Alexandre"]);
  await type("Alexandre D");
  await act(async () => root.unmount());
  expect(saved.at(-1)).toBe("Alexandre D");
  root = createRoot(document.body);
});

test("what is refused stays there, with why", async () => {
  save = async () => "Type an address like proxy.example.com:8080.";
  await draw();
  await type("not an address");
  await press("Enter");
  expect(field().value).toBe("not an address");
  expect(document.querySelector("[role=alert]")?.textContent).toContain("Type an address");
  await press("Escape");
  expect(document.querySelector("[role=alert]")).toBeNull();
});

test("presses while a forgotten test still answers ask for one more, not one each", async () => {
  const ends: (() => void)[] = [];
  const setup = { check: null, checked: false, busy: false, cli: null };
  vi.stubGlobal(
    "acta",
    Object.assign(window, {
      acta: {
        claude: { onSetup: () => {}, setup: async () => setup },
        network: { onAnswer: () => {}, test: vi.fn(() => new Promise<void>((resolve) => ends.push(resolve))) },
      },
    }).acta,
  );
  const { checks, isTesting, testNetwork } = await import("../src/renderer/settings/state.ts");
  const { test: asked } = window.acta.network;
  testNetwork();
  testNetwork();
  expect(asked).toHaveBeenCalledTimes(1);
  checks.set({});
  testNetwork();
  testNetwork();
  expect(asked).toHaveBeenCalledTimes(1);
  ends[0]?.();
  await vi.waitFor(() => expect(asked).toHaveBeenCalledTimes(2));
  expect(isTesting()).toBe(true);
  await Promise.resolve();
  expect(asked).toHaveBeenCalledTimes(2);
});
