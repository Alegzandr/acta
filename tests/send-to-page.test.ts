import { beforeEach, expect, test, vi } from "vitest";
import type { Instance } from "../src/shared/sessions.ts";

const world = vi.hoisted(() => ({
  start: vi.fn(async () => "T-1#3"),
  restart: vi.fn(async () => {}),
  send: vi.fn(),
}));
vi.mock("../src/renderer/terminal/screens.ts", () => ({
  screens: { get: () => ({ idle: true, send: world.send }) },
}));
vi.hoisted(() => {
  const nothing = async () => null;
  const sessions = { state: nothing, onChanged: () => {}, start: world.start, restart: world.restart };
  Object.assign(globalThis, { window: globalThis, acta: { sessions } });
});
const { conversationOn, sendToPage, sessions } = await import("../src/renderer/sessions.ts");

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
