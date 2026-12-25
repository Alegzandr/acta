/** The installs of Ready for Claude Code, with a made-up package manager. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { isFile } from "../../src/core/claude/program.ts";
import { currentOs } from "../../src/core/paths.ts";
import { commandText } from "../../src/core/prereqs/commands.ts";
import { type Machine, runTool } from "../../src/core/prereqs/detect.ts";
import { LOG_LINES, plainLine, runInstall } from "../../src/core/prereqs/installer.ts";
import type { Once } from "../../src/main/sessions.ts";
import type { Job } from "../../src/shared/ready.ts";
import { tempDir } from "../helpers.ts";

vi.mock("electron", () => ({ app: { getVersion: () => "0.0.0", getPath: () => "", isPackaged: false } }));
const { ReadyDesk } = await import("../../src/main/ready.ts");

const windows = currentOs === "windows";
let dir: string;
let desk: InstanceType<typeof ReadyDesk>;
let sessions: Once[];

/** A program of the made-up computer, in JavaScript. */
function program(name: string, script: string): string {
  const file = path.join(dir, windows ? `${name}.cmd` : name);
  fs.writeFileSync(path.join(dir, `${name}.cjs`), script);
  const start = windows
    ? `@"${process.execPath}" "%~dp0${name}.cjs" %*\r\n`
    : `#!/bin/sh\nexec "${process.execPath}" "${dir}/${name}.cjs" "$@"\n`;
  fs.writeFileSync(file, start, { mode: 0o755 });
  return file;
}
// Of the tools, GitHub CLI is the one that both install as a child process.
const manager = (script: string) => program(windows ? "winget" : "brew", script);
const machine = async (): Promise<Machine> => ({
  ...{ os: windows ? "windows" : "macos", dirs: [dir], env: process.env, isFile, target: async () => null },
  run: (file, args, limit) => runTool(file, args, { limit: Math.max(limit, 20_000), env: process.env }),
});

beforeEach(() => {
  dir = tempDir();
  sessions = [];
  desk = new ReadyDesk(
    {
      ...{ agents: () => ["claude"], folders: () => [], changed: () => {}, machine },
      session: (once) => `free#${sessions.push(once)}`,
    },
    false,
  );
});
afterEach(() => vi.useRealTimers());

const command = () => {
  const choice = desk.state.choices.gh;
  return choice && "plan" in choice ? commandText(choice.plan) : "";
};
const job = () => desk.state.jobs.gh as Job;
async function installed(): Promise<Job> {
  await desk.check();
  await desk.install("gh", command());
  await vi.waitFor(() => expect(job().phase).not.toBe("running"), { timeout: 30_000 });
  // The check that follows.
  await desk.check();
  return job();
}

test.skipIf(process.platform === "win32")("an installer that a signal stopped has no code", async () => {
  manager('process.kill(process.pid, "SIGTERM"); setTimeout(() => {}, 10_000);');
  const { phase, failure } = await installed();
  expect({ phase, failure }).toEqual({ phase: "failed", failure: { why: "exit", code: null } });
});

test("an installer that fails keeps its code and what it said", { timeout: 60_000 }, async () => {
  manager('console.log("Installing for Alexandre"); console.error("oops"); process.exitCode = 17;');
  const files = fs.readdirSync(dir);
  const { phase, failure, log } = await installed();
  expect({ phase, failure }).toEqual({ phase: "failed", failure: { why: "exit", code: 17 } });
  expect(log).toEqual(expect.arrayContaining(["Installing for Alexandre", "oops"]));
  expect(desk.installing).toBeNull();
  // Nothing of it in a file.
  expect(fs.readdirSync(dir)).toEqual(files);
});

test("an install counts once the tool is found", { timeout: 60_000 }, async () => {
  manager("");
  expect(await installed()).toMatchObject({ phase: "failed", failure: { why: "not_found" } });

  program("other", 'console.log("gh version 2.105.0 (2026-11-18)")');
  const [from, to] = windows ? ["other.cmd", "gh.cmd"] : ["other", "gh"];
  manager(`require("node:fs").copyFileSync(${JSON.stringify(path.join(dir, from))}, ${JSON.stringify(path.join(dir, to))});
    ${windows ? `require("node:fs").copyFileSync(${JSON.stringify(path.join(dir, "other.cjs"))}, ${JSON.stringify(path.join(dir, "gh.cjs"))});` : ""}`);
  expect(await installed()).toMatchObject({ phase: "installed", failure: null });
  expect(desk.state.gh).toMatchObject({ state: "ok", version: "2.105.0" });
  expect(desk.state.choices.gh).toBeUndefined();
});

test("one install at a time, and only the command that was shown", { timeout: 60_000 }, async () => {
  manager('setTimeout(() => process.exit(1), 1500); console.log("up")');
  await desk.check();
  await desk.install("gh", "brew install something-else");
  expect(desk.state.jobs).toEqual({});
  await desk.install("gh", command());
  expect(desk.installing).toBe("GitHub CLI");
  const { startedAt } = job();
  await desk.install("gh", command());
  expect(job().startedAt).toBe(startedAt);
  await vi.waitFor(() => expect(desk.installing).toBeNull(), { timeout: 30_000 });
});

test("the sign-in waits in its session until it ends", { timeout: 60_000 }, async () => {
  await desk.check();
  const key = await desk.signIn("claude");
  expect(key).toBe("free#1");
  expect(desk.state.waits).toEqual({ "claude.signin": { in: "terminal", session: key } });
  // Asked again: the same one.
  expect(await desk.signIn("claude")).toBe(key);
  expect(sessions).toHaveLength(1);
  sessions[0]?.ended();
  expect(desk.state.waits).toEqual({});
  // Its tab, closed once another one waits, takes nothing from that one.
  const next = await desk.signIn("claude");
  sessions[0]?.ended();
  expect(desk.state.waits).toEqual({ "claude.signin": { in: "terminal", session: next } });
  await desk.check();
});

test("a program that cannot start says so", async () => {
  const none = path.join(dir, "none");
  const ended = await runInstall([none], { env: process.env, line: () => {} });
  // A shell starts it: it answers for the program that is not there.
  expect(ended === "no_start" || (ended.code !== 0 && ended.code !== null)).toBe(true);
});

test.skipIf(windows)("an installer goes on when Acta is gone, even one that stops at its first error", async () => {
  const done = path.join(dir, "done");
  const file = path.join(dir, "install.sh");
  fs.writeFileSync(file, `#!/bin/bash\nset -e\necho one\nsleep 1\necho two\necho three >&2\necho x > "${done}"\n`, {
    mode: 0o755,
  });
  const acta = path.join(dir, "acta.mts");
  const installer = path.resolve("src/core/prereqs/installer.ts");
  fs.writeFileSync(
    acta,
    `import { runInstall } from ${JSON.stringify(installer)};
     void runInstall([${JSON.stringify(file)}], { env: process.env, line: () => process.exit(0) });`,
  );
  execFileSync(process.execPath, [acta]);
  expect(fs.existsSync(done)).toBe(false);
  await vi.waitFor(() => expect(fs.existsSync(done)).toBe(true), { timeout: 10_000 });
});

test("the log keeps the last 400 lines", { timeout: 60_000 }, async () => {
  manager('for (let i = 1; i <= 450; i++) console.log("line " + i); process.exitCode = 1;');
  const { log } = await installed();
  expect(log).toHaveLength(LOG_LINES);
  expect([log[0], log.at(-1)]).toEqual(["line 51", "line 450"]);
});

test("a line is kept as one reads it", () => {
  expect(plainLine("\u001b[1;32mDone\u001b[0m\r")).toBe("Done");
  expect(plainLine("  10%\r  55%\r 100% Alexandre")).toBe(" 100% Alexandre");
  expect(plainLine("\u001b]0;title\u0007text\u001b]8;;x\u001b\\ok")).toBe("textok");
  expect(plainLine("a\u0008b\u0007\tc\u001b(B")).toBe("ab c");
  expect(plainLine("\u001b[?25l\u001b[2K")).toBe("");
});
