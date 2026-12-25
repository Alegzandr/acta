/** What the page holds of the data: one answer for all who ask, however fast it changes. */

import { JSDOM } from "jsdom";
import { act, createElement, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { share } from "../src/renderer/share.ts";
import type { Changed, Reply } from "../src/shared/ipc.ts";
import { timelineArgs } from "../src/shared/opening.ts";

interface Request {
  name: string;
  tag: string | undefined;
  answer(value: unknown, tag?: string): Promise<void>;
  same(): Promise<void>;
  refuse(code: string): Promise<void>;
}
let asked: Request[];
let changed: (only?: Changed) => void;
let data: typeof import("../src/renderer/data.ts");
let root: Root;

beforeEach(async () => {
  const { window } = new JSDOM("<main></main>");
  asked = [];
  const acta = {
    onChanged: (listener: typeof changed) => {
      changed = listener;
    },
    call: (name: string, _args: unknown, tag?: string) =>
      new Promise<Reply<unknown>>((done) => {
        const reply = (value: Reply<unknown>) => act(async () => done(value));
        asked.push({
          ...{ name, tag },
          answer: (value, as = JSON.stringify(value)) => reply({ text: JSON.stringify({ ok: value }), tag: as }),
          same: () => reply(null),
          refuse: (code) => reply({ text: JSON.stringify({ error: { code, message: "" } }), tag: code }),
        });
      }),
  };
  vi.stubGlobal("window", Object.assign(window, { acta }));
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetModules();
  data = await import("../src/renderer/data.ts");
  root = createRoot(window.document.querySelector("main") as HTMLElement);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

type Name = "records.trees" | "seen.unread";
function One({ name, drawn }: { name: Name; drawn: unknown[] }) {
  drawn.push(data.useQuery(name, null).data);
  return null;
}
function List({ pages, drawn }: { pages: number; drawn: unknown[] }) {
  drawn.push(data.usePaged("timeline.entries", timelineArgs(1, []), pages).data?.items);
  return null;
}
/** `count` components that ask the same thing; what each drew, in order. */
async function show(count: number, name: Name = "records.trees") {
  const drawn: unknown[] = [];
  const all = Array.from({ length: count }, (_, key) => createElement(One, { key, name, drawn }));
  await act(async () => root.render(createElement(Fragment, null, all)));
  return drawn;
}
const last = () => asked.at(-1) as Request;

test("who asks the same thing shares one request and one value", async () => {
  const drawn = await show(3);
  expect(asked).toHaveLength(1);
  await last().answer([{ id: 1 }]);
  expect(drawn.slice(3)).toEqual([[{ id: 1 }], [{ id: 1 }], [{ id: 1 }]]);
  expect(new Set(drawn.slice(3)).size).toBe(1);
});

test("a change draws only what it changed", async () => {
  const drawn = await show(1);
  await last().answer([{ id: 1 }, { id: 2 }], "first");
  await act(async () => changed());
  expect(last().tag).toBe("first");
  await last().same();
  expect(drawn).toHaveLength(2);
  await act(async () => changed());
  await last().answer([{ id: 1 }, { id: 3 }], "second");
  const [before, after] = drawn.slice(1) as object[][];
  expect(after).toEqual([{ id: 1 }, { id: 3 }]);
  expect(after?.[0]).toBe(before?.[0]);
});

test("however fast the data changes, one request is under way", async () => {
  const drawn = await show(1);
  await last().answer(1);
  for (let n = 0; n < 5; n++) await act(async () => changed());
  expect(asked).toHaveLength(2);
  await last().answer(2);
  expect(asked).toHaveLength(3);
  await last().answer(3);
  expect(asked).toHaveLength(3);
  expect(drawn).toEqual([undefined, 1, 2, 3]);
});

test("a page opens on what is true now, unless the data never rests", async () => {
  const drawn = await show(1);
  for (const old of [1, 2, 3]) {
    await act(async () => changed());
    await last().answer(old);
  }
  expect(drawn).toEqual([undefined, 3]);
  expect(asked).toHaveLength(4);
});

test("what was read asks only for what depends on it", async () => {
  await show(1);
  await last().answer(1);
  await act(async () => changed("seen"));
  expect(asked).toHaveLength(1);
  await show(1, "seen.unread");
  await last().answer(1);
  await act(async () => changed("seen"));
  expect(asked.map(({ name }) => name)).toEqual(["records.trees", "seen.unread", "seen.unread"]);
});

test("a page that comes back shows what it had, until the data changes", async () => {
  await show(1);
  await last().answer(1);
  await show(0);
  const drawn = await show(1);
  expect(drawn).toEqual([1]);
  // What depends on the day or on the disk may have changed without a word.
  expect(asked).toHaveLength(2);
  expect(last().tag).toBe("1");
  await last().answer(2);
  expect(drawn).toEqual([1, 2]);
  await show(0);
  await act(async () => changed());
  expect((await show(1))[0]).toBeUndefined();
  expect(asked).toHaveLength(3);
});

test("a page left and opened again before its answer waits for that one", async () => {
  await show(1);
  await show(0);
  const drawn = await show(1);
  expect(asked).toHaveLength(1);
  await last().answer(1);
  expect(drawn).toEqual([undefined, 1]);
});

test("a button that tries again asks again", async () => {
  await show(1);
  await last().answer(1);
  // As a button calls it.
  await act(async () => (data.reload as (event: object) => void)({ type: "click" }));
  expect(asked).toHaveLength(2);
});

function List({ pages, drawn }: { pages: number; drawn: unknown[] }) {
  const { data: got, error } = data.usePaged("notes.inbox", { id: 1 }, pages);
  drawn.push(error ? error.code : got?.items);
  return null;
}
test("a list that grows keeps its first pages meanwhile, and says what fails", async () => {
  const drawn: unknown[] = [];
  const pages = (count: number) => act(async () => root.render(createElement(List, { pages: count, drawn })));
  await pages(1);
  await last().answer({ items: [1, 2], total: 3 });
  await pages(2);
  await last().answer({ items: [1, 2], total: 3 });
  expect(drawn.at(-1)).toEqual([1, 2]);
  await last().answer({ items: [3], total: 3 });
  expect(drawn).toEqual([undefined, [1, 2], [1, 2], [1, 2, 3]]);
  await act(async () => changed());
  await last().refuse("internal");
  expect(drawn.at(-1)).toBe("internal");
});

test("what came with the launch is not asked again", async () => {
  data.giveFirst([{ name: "records.trees", args: null, answer: { text: '{"ok":[7]}', tag: "launch" } }]);
  expect(await show(1)).toEqual([[7]]);
  expect(asked).toHaveLength(0);
  await act(async () => changed());
  expect(last().tag).toBe("launch");
});

test("the first page of a list comes with the launch, and the next one is asked", async () => {
  const args = timelineArgs(1, []);
  const text = '{"ok":{"items":[1],"total":2}}';
  data.giveFirst([{ name: "timeline.entries", args, paged: true, answer: { text, tag: "launch" } }]);
  const drawn: unknown[] = [];
  await act(async () => root.render(createElement(List, { pages: 1, drawn })));
  expect(drawn).toEqual([[1]]);
  expect(asked).toHaveLength(0);
  await act(async () => root.render(createElement(List, { pages: 2, drawn })));
  expect(asked).toHaveLength(1);
});

test("a request that fails does not hold the next ones", async () => {
  const drawn = await show(1);
  const { acta } = window;
  const call = vi.spyOn(acta, "call").mockRejectedValueOnce(new Error("gone"));
  const quiet = vi.fn();
  process.on("unhandledRejection", quiet);
  await last().answer(1);
  await act(async () => changed());
  await new Promise((done) => setTimeout(done));
  call.mockRestore();
  await act(async () => changed());
  await last().answer(2);
  process.off("unhandledRejection", quiet);
  expect(drawn.at(-1)).toBe(2);
});

test("equal parts keep their identity, and a missing key is a difference", () => {
  const held = { a: [1, { b: 2 }], c: null };
  expect(share(held, structuredClone(held))).toBe(held);
  const next = share(held, { a: [1, { b: 2 }], c: 3 });
  expect(next.a).toBe(held.a);
  expect(share({ a: undefined }, { b: undefined })).toEqual({ b: undefined });
  expect(Object.keys(share<object>({ a: undefined }, { b: undefined }))).toEqual(["b"]);
  expect(share([1, 2, 3], [1, 2])).toEqual([1, 2]);
  expect(share([], {})).toEqual({});
});
