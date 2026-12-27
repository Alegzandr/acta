import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import {
  type ClaudeOptions,
  claudeLaunch,
  pageConversation,
  plainLaunch,
  planFolders,
  projectDirName,
  transcriptExists,
} from "../src/core/claude/launch.ts";
import {
  type AgentProgram,
  envName,
  expandEnv,
  findAgent,
  mergePaths,
  parseRegistryPath,
  withoutSession,
} from "../src/core/claude/program.ts";
import { openStore, tempDir } from "./helpers.ts";

const exe: AgentProgram = { kind: "exe", path: "/bin/claude" };
const shim: AgentProgram = { kind: "shim", path: "C:\\npm\\claude.cmd", comspec: "cmd.exe" };
const shell: AgentProgram = { kind: "shell", path: "/bin/zsh", name: "claude" };
const focus = { project: "P-1", epic: "E-2", topic: "T-3" };
const launch = (program: AgentProgram, options: Partial<ClaudeOptions> = {}) =>
  claudeLaunch(program, "/work", { focus, ...options });

test("the other folders, the plugin, the rules, the conversation, then the first message", () => {
  const id = randomUUID();
  const started = launch(exe, {
    addDirs: ["/docs", "/a b"],
    pluginDir: "/data/plugin",
    settings: "/data/rules.json",
    conversation: { id, resume: false },
    token: "tok",
    instance: 2,
    prompt: "/acta:triage",
  });
  expect(started?.spec).toEqual({
    program: "/bin/claude",
    args: [
      ...["--add-dir", "/docs", "--add-dir", "/a b", "--plugin-dir", "/data/plugin"],
      ...["--settings", "/data/rules.json", "--session-id", id, "/acta:triage"],
    ],
    cwd: "/work",
    env: {
      ...{ ACTA_TERMINAL: "1", ACTA_PROJECT: "P-1", ACTA_EPIC: "E-2", ACTA_TOPIC: "T-3" },
      ...{ ACTA_LAUNCH: "tok", ACTA_INSTANCE: "2" },
    },
  });
  expect(launch(exe, { conversation: { id, resume: true } })?.spec.args).toEqual(["--resume", id]);
  expect(launch(exe, { conversation: { id, resume: true }, model: "opus" })?.spec.args).toEqual([
    ...["--resume", id, "--model", "opus"],
  ]);
  // A new one takes the user's own model.
  expect(launch(exe, { conversation: { id, resume: false }, model: "opus" })?.spec.args).toEqual(["--session-id", id]);
  expect(launch(exe, { conversation: { id: "--help", resume: true } })?.spec.args).toEqual([]);
  expect(launch(exe, { prompt: "--dangerously-skip-permissions" })?.spec.args).toEqual([]);
  expect(launch(exe, { focus: { project: "P-1" } })?.spec.env).toEqual({ ACTA_TERMINAL: "1", ACTA_PROJECT: "P-1" });
});

test("a shim runs through cmd.exe, without what it would interpret", () => {
  expect(launch(shim, { addDirs: ["D:\\", "C:\\a b"] })?.spec).toMatchObject({
    program: "cmd.exe",
    args: '/d /s /c ""C:\\npm\\claude.cmd" "--add-dir" "D:\\\\" "--add-dir" "C:\\a b""',
  });
  const unsafe = launch(shim, { addDirs: ["C:\\100%", "C:\\R&D", "C:\\ok"], settings: "C:\\a^b", prompt: 'say "hi"' });
  expect(unsafe).toMatchObject({ leftOut: ["C:\\100%", "C:\\R&D"], settingsLeftOut: true });
  expect(unsafe?.spec.args).toBe('/d /s /c ""C:\\npm\\claude.cmd" "--add-dir" "C:\\ok""');
  expect(launch({ ...shim, path: "C:\\R&D\\claude.cmd" })).toBeNull();
});

test("a login shell gets the arguments as words it never parses", () => {
  expect(launch(shell, { addDirs: ["/a $(b)"] })?.spec.args).toEqual([
    ...["-l", "-i", "-c", 'exec claude "$@"', "claude", "--add-dir", "/a $(b)"],
  ]);
});

test("Claude Code without a project has nothing of Acta's", () => {
  expect(plainLaunch(exe, "/home/alexandre")).toEqual({
    program: "/bin/claude",
    args: [],
    cwd: "/home/alexandre",
    env: {},
  });
});

test("claude is found: an exe anywhere before a shim, a login shell elsewhere", async () => {
  const having =
    (...files: string[]) =>
    async (file: string) =>
      files.includes(file);
  const win = (...files: string[]) =>
    findAgent("claude", {
      os: "windows",
      env: { COMSPEC: "c.exe" },
      dirs: ["C:\\npm", "C:\\bin"],
      exists: having(...files),
    });
  expect(await win("C:\\npm\\claude.cmd", "C:\\bin\\claude.exe")).toEqual({ kind: "exe", path: "C:\\bin\\claude.exe" });
  expect(await win("C:\\npm\\claude.cmd")).toEqual({ kind: "shim", path: "C:\\npm\\claude.cmd", comspec: "c.exe" });
  expect(await win()).toBeNull();
  const unix = (SHELL: string, ...files: string[]) =>
    findAgent("claude", { os: "linux", env: { SHELL, HOME: "/home/alexandre" }, dirs: [], exists: having(...files) });
  expect(await unix("/bin/zsh", "/bin/zsh")).toEqual({ kind: "shell", path: "/bin/zsh", name: "claude" });
  const local = "/home/alexandre/.local/bin/claude";
  expect(await unix("/usr/bin/fish", "/usr/bin/fish", local)).toEqual({ kind: "exe", path: local });
  expect(await unix("/usr/bin/fish", "/usr/bin/fish")).toBeNull();
});

test("the PATH keeps its order, its spelling and each directory once", () => {
  expect(mergePaths("windows", 'C:\\A;"C:\\b c";', "c:\\a\\;D:\\")).toEqual(["C:\\A", "C:\\b c", "D:\\"]);
  expect(mergePaths("linux", "/a:/b", "/A:/a")).toEqual(["/a", "/b", "/A"]);
  expect(envName("windows", { Path: "x" }, "PATH")).toBe("Path");
  expect(envName("linux", { Path: "x" }, "PATH")).toBe("PATH");
  expect(expandEnv("%A%;%B%", (name) => (name === "A" ? "1" : undefined))).toBe("1;%B%");
  const printed =
    "\r\nHKEY_CURRENT_USER\\Environment\r\n    Path    REG_EXPAND_SZ    %HOME%\\bin;C:\\\u00e9;D:\\x\r\n\r\n";
  expect(parseRegistryPath(printed, { home: "C:\\Zoé" })).toBe("C:\\Zoé\\bin;D:\\x");
});

test("the session Acta was started from is not passed on", () => {
  const own = { HOME: "/h", CLAUDE_CODE_USE_BEDROCK: "1", ACTA_TOPIC: "T-1", ELECTRON_RUN_AS_NODE: "1" };
  expect(withoutSession(own)).toEqual({ HOME: "/h", CLAUDE_CODE_USE_BEDROCK: "1" });
  expect(withoutSession({ ...own, CLAUDECODE: "1", CLAUDE_CODE_SSE_PORT: "2", CLAUDE_CONFIG_DIR: "/c" })).toEqual({
    HOME: "/h",
    CLAUDE_CONFIG_DIR: "/c",
  });
});

test("the active folder is where it starts, and another checkout of it is left out", async () => {
  const dir = fs.realpathSync.native(tempDir());
  const at = (name: string) => path.join(dir, name);
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=Alexandre", "-c", "user.email=a@example.com", ...args], { cwd: at("repo") });
  for (const name of ["repo", "docs"]) fs.mkdirSync(at(name));
  git("init", "-q");
  git("commit", "-q", "--allow-empty", "-m", "First");
  git("worktree", "add", "-q", at("tree"));
  fs.mkdirSync(path.join(at("tree"), "inside"));

  const folder = (name: string, more = {}) => ({ path: at(name), own: false, active: false, ...more });
  expect(
    await planFolders([folder("docs"), folder("tree", { own: true, active: true }), folder("repo"), folder("gone")]),
  ).toEqual({ cwd: at("tree"), addDirs: [at("docs")], notFound: [at("gone")], otherCheckouts: [at("repo")] });
  // Its own folders are always passed, and so is one of the same checkout.
  const own = await planFolders([
    folder("tree", { active: true }),
    folder("repo", { own: true }),
    folder(path.join("tree", "inside")),
  ]);
  expect(own.addDirs).toEqual([at("repo"), path.join(at("tree"), "inside")]);
  expect(await planFolders([folder("gone", { active: true }), folder("docs")])).toMatchObject({
    cwd: null,
    notFound: [at("gone")],
  });
  expect((await planFolders([])).cwd).toBeNull();
});

test("a page resumes its conversation only while Claude Code has it for that folder", async () => {
  const store = openStore();
  const configDir = tempDir();
  const cwd = "/work/my app";
  expect(projectDirName(cwd)).toBe("-work-my-app");
  expect(projectDirName("C:\\Work\\é")).toBe("C--Work--");
  expect(projectDirName("a".repeat(201))).toBeNull();

  const next = (alwaysNew = false, at = cwd) => pageConversation(store, "T-1", at, { alwaysNew, configDir });
  const first = await next();
  expect(first.resume).toBe(false);
  const second = await next();
  expect(second.resume).toBe(false);
  const dir = path.join(configDir, "projects", "-work-my-app");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${second.id}.jsonl`), "{}");
  expect(await transcriptExists(configDir, cwd, second.id)).toBe(true);
  expect(await next()).toEqual({ id: second.id, resume: true });
  expect((await next(false, "/elsewhere")).resume).toBe(false);
  expect((await next(true)).resume).toBe(false);
});
