import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { currentOs, type Os } from "../../src/core/paths.ts";
import {
  anyGithubRemote,
  checkFailures,
  detect,
  detectTool,
  hasGithubRemote,
  kindOf,
  type Machine,
  type Outcome,
  runTool,
  XCODE_SELECT,
} from "../../src/core/prereqs/detect.ts";
import type { Kind, Tool } from "../../src/core/prereqs/tools.ts";
import { tempDir } from "../helpers.ts";

const says = (stdout: string, code = 0): Outcome => ({ code, stdout });

/** `answers` by the end of the command; what has none cannot be run. */
function fake(os: Os, files: string[], answers: Record<string, Outcome>) {
  const calls: string[] = [];
  const win = os === "windows";
  const dirs = [...new Set(files.map((file) => file.slice(0, file.lastIndexOf(win ? "\\" : "/"))))];
  const machine: Machine = {
    ...{ os, dirs, env: {} },
    isFile: async (file) => files.includes(file),
    target: async () => null,
    run: async (program, args) => {
      const call = [program, ...args].join(" ");
      calls.push(call);
      return Object.entries(answers).find(([end]) => call.endsWith(end))?.[1] ?? "not_run";
    },
  };
  return { machine, calls };
}

test("Apple's git is never run before its tools are known to be there", async () => {
  const version = { "git --version": says("git version 2.39.5 (Apple Git-154)") };
  const without = fake("macos", ["/usr/bin/git"], { "xcode-select -p": says("", 2), ...version });
  expect((await detectTool(without.machine, "git")).row.state).toBe("missing");
  expect(without.calls).toEqual([`${XCODE_SELECT} -p`]);

  const having = fake("macos", ["/usr/bin/git"], { "xcode-select -p": says("/Library/Developer"), ...version });
  expect((await detectTool(having.machine, "git")).row).toMatchObject({ state: "ok", kind: "system" });
  expect(having.calls).toEqual([`${XCODE_SELECT} -p`, "/usr/bin/git --version"]);

  const brew = fake("macos", ["/usr/bin/git", "/opt/homebrew/bin/git"], version);
  expect((await detectTool(brew.machine, "git")).row).toMatchObject({ state: "ok", kind: "homebrew" });
  expect(brew.calls).toEqual(["/opt/homebrew/bin/git --version"]);
});

test("a version that fails names its program", async () => {
  const { machine } = fake("windows", ["C:\\bin\\git.exe"], { "git.exe --version": { code: 1, stdout: "" } });
  expect((await detectTool(machine, "git")).row).toMatchObject({ state: "unknown", reason: "git --version failed" });
});

test("a tool is found, too old, unknown or missing", async () => {
  const files = ["claude", "git", "gh"].map((name) => `C:\\bin\\${name}.exe`);
  const { machine } = fake("windows", files, {
    "claude.exe --version": says("2.1.100 (Claude Code)"),
    "git.exe --version": says("Alexandre's garbage"),
    "gh.exe --version": "timed_out",
  });
  const found = await detect(machine, ["claude"]);
  expect(found.agents.claude?.tool).toMatchObject({ state: "outdated", version: "2.1.100", gitBash: null });
  expect(found.git).toMatchObject({ state: "unknown", gitBash: false, reason: "it did not print a version" });
  expect(found.gh).toMatchObject({ state: "unknown", reason: "no answer within 5 s" });
  expect(found.agents.claude?.signIn).toEqual({ state: "unknown", reason: "claude could not be run" });
  expect(checkFailures(found)).toBe(
    "prereqs: could not check git (it did not print a version), gh (no answer within 5 s), claude signed in (claude could not be run)",
  );

  const none = await detect(fake("windows", [], {}).machine, ["claude"]);
  expect([none.agents.claude?.tool.state, none.git.state, none.gh.state]).toEqual(["missing", "missing", "missing"]);
  expect(none.agents.claude?.signIn).toEqual({ state: "no_program" });
  expect(checkFailures(none)).toBeNull();
});

test("on Windows a program anywhere wins over a shim", async () => {
  const { machine, calls } = fake("windows", ["C:\\npm\\claude.cmd", "C:\\native\\claude.exe"], {
    "--version": says("2.1.330"),
  });
  await detectTool(machine, "claude");
  expect(calls).toEqual(["C:\\native\\claude.exe --version"]);
});

test("of the sign-in only the method is kept", async () => {
  const signIn = async (status: Outcome) =>
    detect(fake("linux", ["/bin/claude"], { "--version": says("2.1.330"), "auth status": status }).machine, ["claude"]);
  const account = {
    ...{ loggedIn: true, authMethod: "claude.ai", email: "alexandre@example.com" },
    ...{ orgName: "Alexandre's org", subscriptionType: "max" },
  };
  const found = await signIn(says(JSON.stringify(account)));
  expect(found.agents.claude?.signIn).toEqual({ state: "in", method: "claude.ai" });
  expect(JSON.stringify(found)).not.toMatch(/alexandre|org|max/i);

  const method = async (status: Outcome) => (await signIn(status)).agents.claude?.signIn;
  expect(await method(says('{"authMethod":"api_key"}'))).toEqual({ state: "in", method: "api_key" });
  expect(await method(says('{"authMethod":"alexandre@example.com"}'))).toEqual({ state: "in", method: "other" });
  expect(await method(says("not json"))).toEqual({ state: "in", method: "other" });
  expect(await method(says('{"loggedIn":false}', 1))).toEqual({ state: "out" });
  expect(await method(says("", 2))).toMatchObject({ state: "unknown" });
});

test("how a tool was installed is read from its path", () => {
  const local = "C:\\Users\\Alexandre\\AppData\\Local\\Microsoft\\WinGet";
  const home = "/home/alexandre";
  const cases: [Os, Tool, string, string | null, Kind][] = [
    ["windows", "claude", "C:\\Users\\Alexandre\\.local\\bin\\claude.exe", null, "native"],
    ["linux", "claude", `${home}/.local/bin/claude`, `${home}/.local/share/claude/versions/2.1.330`, "native"],
    ["windows", "claude", `${local}\\Links\\claude.exe`, null, "winget"],
    ["windows", "gh", `${local}\\Packages\\GitHub.cli_x\\bin\\gh.exe`, null, "winget"],
    ["macos", "claude", "/opt/homebrew/bin/claude", null, "homebrew"],
    ["macos", "gh", "/usr/local/bin/gh", "/usr/local/Cellar/gh/2.105.0/bin/gh", "homebrew"],
    ["macos", "claude", "/usr/local/bin/claude", "/usr/local/Caskroom/claude-code/2.1.330/claude", "homebrew"],
    [
      ...(["macos", "claude", "/opt/homebrew/bin/claude"] as const),
      ...(["/opt/homebrew/Caskroom/claude-code@latest/2.1.358/claude", "homebrew_latest"] as const),
    ],
    ["windows", "claude", "C:\\Users\\Alexandre\\AppData\\Roaming\\npm\\claude.cmd", null, "npm"],
    [
      ...(["linux", "claude", `${home}/.npm-global/bin/claude`] as const),
      ...([`${home}/.npm-global/lib/node_modules/@anthropic-ai/claude-code/bin/claude`, "npm"] as const),
    ],
    [
      ...(["macos", "claude", "/opt/homebrew/bin/claude"] as const),
      ...(["/opt/homebrew/lib/node_modules/@anthropic-ai/claude-code/bin/claude", "npm"] as const),
    ],
    ["linux", "git", "/usr/bin/git", null, "system"],
    ["macos", "git", "/usr/bin/git", null, "system"],
    ["windows", "git", "C:\\Program Files\\Git\\cmd\\git.exe", null, "unknown"],
    ["linux", "git", `${home}/.local/bin/git`, null, "unknown"],
    ["linux", "gh", "/opt/tools/gh", null, "unknown"],
    // For every user: an upgrade for this one would not replace it.
    ["windows", "gh", "C:\\Program Files\\WinGet\\Links\\gh.exe", null, "unknown"],
    ["windows", "claude", `${local}\\Links\\claude.exe`, "C:\\Program Files (x86)\\Anthropic\\claude.exe", "unknown"],
  ];
  for (const [os, tool, file, target, kind] of cases) expect(kindOf(os, tool, file, target), file).toBe(kind);
});

test("a program that never answers is stopped at the limit", async () => {
  const windows = currentOs === "windows";
  const file = path.join(tempDir(), windows ? "claude.cmd" : "claude");
  fs.writeFileSync(file, windows ? "@echo off\r\nping -n 30 127.0.0.1 >NUL\r\n" : "#!/bin/sh\nsleep 30\n", {
    mode: 0o755,
  });
  const before = performance.now();
  expect(await runTool(file, ["--version"], { limit: 500, env: process.env })).toBe("timed_out");
  expect(performance.now() - before).toBeLessThan(8_000);
  expect(await runTool(path.join(tempDir(), "none"), [], { limit: 500, env: process.env })).toBe("not_run");
});

test("a remote on GitHub is read from the repository's config, a worktree's too", async () => {
  const remote = (url: string) => `[core]\n\tbare = false\n[remote "origin"]\n\turl = ${url}\n`;
  const read = [
    [remote("git@github.com:alexandre/acta.git"), true],
    [remote("https://github.com/alexandre/acta"), true],
    [remote("https://alexandre@GitHub.com/a/b.git"), true],
    [remote("ssh://git@github.com:22/a/b.git"), true],
    [`${remote("https://gitlab.com/a/b.git")}[branch "main"]\n\turl = https://github.com/x\n`, false],
    [remote("https://github.com.evil.example/a"), false],
    [remote("https://evil.example/github.com/a"), false],
    ["", false],
  ] as const;
  for (const [config, found] of read) expect(hasGithubRemote(config), config).toBe(found);

  const dir = tempDir();
  const [main, tree] = [path.join(dir, "acta"), path.join(dir, "tree")];
  const own = path.join(main, ".git", "worktrees", "tree");
  fs.mkdirSync(own, { recursive: true });
  fs.mkdirSync(tree);
  fs.writeFileSync(path.join(main, ".git", "config"), remote("git@github.com:alexandre/acta.git"));
  fs.writeFileSync(path.join(own, "commondir"), "../..\n");
  fs.writeFileSync(path.join(tree, ".git"), `gitdir: ${own}\n`);
  expect(await anyGithubRemote([tree])).toBe(true);
  expect(await anyGithubRemote([main])).toBe(true);
  expect(await anyGithubRemote([path.join(dir, "none")])).toBe(false);
});

test("only the agents that are on are looked for, each by its own command", async () => {
  const { machine, calls } = fake("linux", ["/bin/claude", "/bin/codex", "/bin/agy"], {
    "--version": says("codex-cli 0.180.0"),
    "login status": says("Logged in using ChatGPT"),
    "login --status": says("", 1),
  });
  const found = await detect(machine, ["codex", "gemini"]);
  expect(found.agents.codex).toMatchObject({ tool: { state: "ok" }, signIn: { state: "in", method: "other" } });
  expect(found.agents.gemini?.signIn).toEqual({ state: "out" });
  expect(calls.filter((call) => !/git|gh /.test(call)).toSorted()).toEqual([
    ...["/bin/agy --version", "/bin/agy login --status", "/bin/codex --version", "/bin/codex login status"],
  ]);
});
