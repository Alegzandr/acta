import { beforeEach, expect, test, vi } from "vitest";
import type { Instance } from "../src/shared/sessions.ts";

const world = vi.hoisted(() => ({
  start: vi.fn(async () => "T-1#3"),
  restart: vi.fn(async () => {}),
  send: vi.fn(),
  paste: vi.fn(),
  document: { body: {}, activeElement: {} },
}));
vi.mock("../src/renderer/terminal/screens.ts", () => ({
  screens: { get: () => ({ idle: true, send: world.send, paste: world.paste }) },
}));
vi.hoisted(() => {
  const nothing = async () => null;
  const sessions = { state: nothing, onChanged: () => {}, start: world.start, restart: world.restart };
  Object.assign(globalThis, { window: globalThis, acta: { sessions }, document: world.document });
});
// The hooks are called outside of a component: they read their value.
vi.mock("react", () => ({ useSyncExternalStore: (_: unknown, read: () => unknown) => read() }));
vi.mock("../src/renderer/context.ts", () => ({
  useApp: () => ({ t: (key: string) => key, info: { platform: "linux" }, toast: () => {} }),
}));
vi.mock("../src/renderer/workbench/focus.ts", () => ({
  focusView: () => {},
  viewElement: () => null,
}));
vi.mock("../src/renderer/workbench/bench.ts", () => ({
  currentRoute: () => ({ page: "topic", id: 1 }),
  go: () => {},
}));
const { useMention } = await import("../src/renderer/repo/mention.ts");
const { conversationOn, select, startSession, takesFocus, sendToPage, sessions, shownInstance, useSelected } =
  await import("../src/renderer/sessions.ts");

const PAGE = "T-1";
const instance = (n: number, more: Partial<Instance>) =>
  ({ key: `${PAGE}#${n}`, page: PAGE, provider: "codex", n, title: null, ...more }) as Instance;
const review = instance(1, { title: "Codex review", state: { phase: "ended", code: 0 } });
const show = (...instances: Instance[]) => sessions.set({ ...sessions.get(), instances });

beforeEach(() => vi.clearAllMocks());

test("a finished review is not the conversation of its page", async () => {
  show(review);
  expect(conversationOn(PAGE)).toBeUndefined();
  expect(await sendToPage(PAGE, "/acta:init")).toBe("sent");
  expect(world.start).toHaveBeenCalled();
  expect(world.restart).not.toHaveBeenCalled();

  const beside = instance(2, { state: { phase: "ended", code: 0 } });
  show(review, beside);
  await sendToPage(PAGE, "/acta:init");
  expect(world.restart).toHaveBeenCalledWith(beside.key, "/acta:init");
});

test("a command never takes the place of one that has not run yet", async () => {
  const waiting = "/acta:transcript R-1";
  const at = (phase: "starting" | "ready" | "ask" | "not_found" | "failed", more: Partial<Instance> = { waiting }) =>
    show(instance(1, { state: { phase }, ...more }));
  for (const phase of ["starting", "ready", "ask", "not_found", "failed"] as const) {
    at(phase);
    expect(await sendToPage(PAGE, "/acta:transcript R-2"), phase).toBe("busy");
  }
  show(instance(1, { waiting, state: { phase: "missing", path: "/gone" } }));
  expect(await sendToPage(PAGE, "/acta:transcript R-2")).toBe("busy");
  expect(world.restart).not.toHaveBeenCalled();
  expect(await sendToPage(PAGE, waiting)).toBe("sent");

  // A session that asks for its folder with nothing to run takes the command.
  at("ask", { waiting: null });
  expect(await sendToPage(PAGE, "/acta:transcript R-2")).toBe("sent");
  expect(world.restart).toHaveBeenLastCalledWith(`${PAGE}#1`, "/acta:transcript R-2");
});

test("a file mentioned while a review is in view brings the conversation back", async () => {
  const running = instance(2, { state: { phase: "running" } });
  show(review, running);
  select(PAGE, review.key);
  const inView = () => shownInstance(sessions.get().instances, useSelected(), PAGE)?.key;
  expect(inView()).toBe(review.key);
  await useMention()(PAGE, { commit: "abc1234" });
  expect(inView()).toBe(running.key);
  expect(world.paste).toHaveBeenCalledWith("commit abc1234 ");
});

test("a session started takes the focus once, unless the user went to write elsewhere", async () => {
  const { document } = world;
  const [button, note] = [{}, {}];
  document.activeElement = button;
  await startSession(PAGE);
  // Its button is gone.
  document.activeElement = document.body;
  expect(takesFocus("T-1#3", PAGE)).toBe(true);
  expect(takesFocus("T-1#3", PAGE)).toBe(false);

  document.activeElement = button;
  await startSession(PAGE);
  document.activeElement = note;
  expect(takesFocus("T-1#3", PAGE)).toBe(false);
  document.activeElement = document.body;
  expect(takesFocus("T-1#3", PAGE)).toBe(false);
});
