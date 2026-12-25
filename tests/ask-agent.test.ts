import { beforeEach, expect, test, vi } from "vitest";
import type { SetupState } from "../src/shared/agent-setup.ts";
import type { Instance } from "../src/shared/sessions.ts";

const world = vi.hoisted(() => ({
  start: vi.fn(async () => "P-1#1"),
  send: vi.fn(),
  idle: true,
  route: { page: "transcript", id: 3 } as unknown,
}));
vi.mock("../src/renderer/terminal/screens.ts", () => ({
  screens: { get: () => ({ idle: world.idle, send: world.send }) },
}));
vi.hoisted(() => {
  const nothing = async () => null;
  const sessions = { state: nothing, onChanged: () => {}, start: world.start };
  const agents = { onSetups: () => {}, setups: async () => ({}) };
  const acta = { sessions, agents, network: { onAnswer: () => {} } };
  Object.assign(globalThis, { window: globalThis, acta, document: { body: {}, activeElement: {} } });
});
// The hooks are called outside of a component: they read their value, and an effect runs at once.
vi.mock("react", () => ({
  useSyncExternalStore: (_: unknown, read: () => unknown) => read(),
  useEffect: (run: () => void) => run(),
}));
vi.mock("../src/renderer/context.ts", () => ({ useApp: () => ({ route: world.route }) }));
vi.mock("../src/renderer/workbench/focus.ts", () => ({ focusView: () => {}, viewElement: () => null }));
vi.mock("../src/renderer/workbench/kept-place.ts", () => ({ forgetPlace: () => {} }));
const { useAskAgent } = await import("../src/renderer/ask-agent.ts");
const { useSessionPage, useTranscriptOn } = await import("../src/renderer/session-page.ts");
const { sessions } = await import("../src/renderer/sessions.ts");
const { setupDialog, setups } = await import("../src/renderer/settings/state.ts");

const toast = vi.fn();
const app = { t: (key: string) => key, toast, preferences: { providers: ["claude", "codex"] } } as never;
const state = (ok: boolean): SetupState => ({
  ...{ check: { files: ok, plugin: ok, rule: ok }, checked: true, busy: false, cli: null },
});
const run = () => useAskAgent(app, "P-1").ask("/acta:transcript R-3", "transcript.process_busy");
const show = (...instances: Partial<Instance>[]) =>
  sessions.set({ ...sessions.get(), instances: instances as Instance[] });

beforeEach(() => {
  vi.clearAllMocks();
  world.idle = true;
  setupDialog.set(null);
  setups.set({ claude: state(true), codex: state(true) });
  show();
});

test("the default agent starts with the command, also before its setup is known", async () => {
  setups.set({});
  await run();
  expect(world.start).toHaveBeenCalledWith("P-1", "/acta:transcript R-3", undefined);
  expect(setupDialog.get()).toBeNull();
});

test("one that is not set up is set up first", async () => {
  setups.set({ claude: state(false) });
  expect(useAskAgent(app, "P-1").ready).toBe(false);
  await run();
  expect(world.start).not.toHaveBeenCalled();
  expect(setupDialog.get()).toEqual({ ask: "install", agent: "claude" });
});

test("the conversation the page has takes it, in its agent's words, unless it works", async () => {
  show({ key: "P-1#1", page: "P-1", provider: "codex", n: 1, title: null, state: { phase: "running" } });
  expect(useAskAgent(app, "P-1").agent.agent).toBe("Codex");
  await run();
  expect(world.send).toHaveBeenCalledExactlyOnceWith("$acta:transcript R-3");
  world.idle = false;
  await run();
  expect(world.send).toHaveBeenCalledOnce();
  expect(toast).toHaveBeenCalledWith("transcript.process_busy");
});

test("a transcript's page shows the sessions of the record it is on", () => {
  expect(useSessionPage()).toBeNull();
  useTranscriptOn(3, { level: "project", id: 1 });
  expect(useSessionPage()).toBe("P-1");
  world.route = { page: "transcript", id: 4 };
  expect(useSessionPage()).toBeNull();
  world.route = { page: "topic", id: 2 };
  expect(useSessionPage()).toBe("T-2");
});
