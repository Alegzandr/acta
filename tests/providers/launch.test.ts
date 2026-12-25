/** How Codex and Gemini start, go on with a conversation, and say what is left of a plan. */
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { keepConversation } from "../../src/core/claude/launch.ts";
import type { AgentProgram } from "../../src/core/claude/program.ts";
import {
  conversationExists,
  homeOf,
  lastConversation,
  otherLaunch,
  reviewLaunch,
} from "../../src/core/providers/launch.ts";
import { codexUsage } from "../../src/core/providers/usage.ts";
import { openStore, tempDir } from "../helpers.ts";

const exe: AgentProgram = { kind: "exe", path: "/bin/agent" };
const options = { focus: { project: "P-1", topic: "T-3" }, token: "tok", instance: 2, addDirs: ["/docs"] };
// Its first digits are the time it began: 2026-12-24, 12:00 UTC.
const ID = `${Date.UTC(2026, 11, 24, 12)
  .toString(16)
  .padStart(12, "0")
  .replace(/^(.{8})/, "$1-")}-7abc-8def-0123456789ab`;

test("each starts alone, in the folders and with the first message, as it wants them", () => {
  const started = otherLaunch("codex", exe, "/work", { ...options, resume: null, prompt: "$acta:triage" });
  expect(started?.spec).toEqual({
    ...{ program: "/bin/agent", args: ["--no-daemon", "--add-dir", "/docs", "$acta:triage"], cwd: "/work" },
    env: {
      ...{ ACTA_TERMINAL: "1", ACTA_PROJECT: "P-1", ACTA_TOPIC: "T-3", ACTA_LAUNCH: "tok", ACTA_INSTANCE: "2" },
      ACTA_AGENT: "codex",
    },
  });
  const args = (agent: "codex" | "gemini", more: object) =>
    otherLaunch(agent, exe, "/work", { focus: { project: "P-1" }, resume: null, ...more })?.spec.args;
  expect(args("codex", { resume: ID })).toEqual(["resume", ID, "--no-daemon"]);
  expect(args("gemini", { resume: ID })).toEqual(["--no-server", "--conversation", ID]);
  expect(args("gemini", { prompt: "Go on" })).toEqual(["--no-server", "-i", "Go on"]);
  expect(args("gemini", { prompt: "--dangerously" })).toEqual(["--no-server"]);
});

test("the reviewer looks at what is not committed, in the session's name", () => {
  const spec = reviewLaunch(exe, "/work", options)?.spec;
  expect(spec?.args).toEqual(["--no-daemon", "review", "--uncommitted"]);
  expect(spec?.env).toMatchObject({ ACTA_LAUNCH: "tok", ACTA_AGENT: "codex" });
});

test("a conversation is gone on with only while its agent has it", async () => {
  const home = tempDir();
  const store = openStore();
  const at = (agent: "codex" | "gemini") => ({ agent, page: "T-3", home });
  keepConversation(store, "T-3", ID, "codex");
  expect(await lastConversation(store, at("codex"))).toBe(null);
  const day = path.join(home, "sessions", "2026", "12", "24");
  fs.mkdirSync(day, { recursive: true });
  fs.writeFileSync(path.join(day, `rollout-2026-12-24T12-00-00-${ID}.jsonl`), "");
  expect(await lastConversation(store, at("codex"))).toBe(ID);
  // Each agent has its own.
  expect(await lastConversation(store, at("gemini"))).toBe(null);

  fs.mkdirSync(path.join(home, "conversations"));
  fs.writeFileSync(path.join(home, "conversations", `${ID}.db`), "");
  expect(await conversationExists("gemini", home, ID)).toBe(true);
  expect(await conversationExists("gemini", home, "../../x")).toBe(false);
  expect(homeOf("codex", { CODEX_HOME: "/elsewhere" })).toBe("/elsewhere");
});

test("a plan's windows are told by their length", () => {
  const window = (windowDurationMins: number, usedPercent: number) => ({
    windowDurationMins,
    usedPercent,
    resetsAt: 9,
  });
  const read = (primary: object | null, secondary: object | null) =>
    codexUsage({ rateLimits: { primary, secondary } }, 5);
  const both = { five_hour: { used: 12, resets_at: 9 }, seven_day: { used: 100, resets_at: 9 }, observed_at: 5 };
  expect(read(window(300, 12), window(10_080, 140))).toEqual(both);
  expect(read(window(10_080, 140), window(300, 12))).toEqual(both);
  expect(read(window(60, 12), null)).toBe(null);
  for (const nothing of [null, {}, { rateLimits: null }, "x"]) expect(codexUsage(nothing)).toBe(null);
});
