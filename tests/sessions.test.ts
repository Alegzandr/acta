import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { claudeConfigDir, projectDirName } from "../src/core/claude/launch.ts";
import * as programs from "../src/core/claude/program.ts";
import type { CommitMode } from "../src/core/model.ts";
import { currentOs } from "../src/core/paths.ts";
import { Presence } from "../src/core/presence.ts";
import { addFolder, folders, setCommitSettings } from "../src/core/store/folders.ts";
import { createTopic } from "../src/core/store/records.ts";
import { moveToTrash } from "../src/core/store/trash.ts";
import { SettingsKeeper } from "../src/main/folders.ts";
import { handleSessions, type Register } from "../src/main/ipc.ts";
import { PreferencesFile } from "../src/main/preferences.ts";
import { Pty } from "../src/main/pty.ts";
import { SessionManager } from "../src/main/sessions.ts";
import { BASE_FOLDERS, type Instance } from "../src/shared/sessions.ts";
import { levels, openStore, tempDir } from "./helpers.ts";

vi.mock("electron", () => ({ app: { getVersion: () => "0.0.0", getPath: () => "", isPackaged: false } }));

const size = { cols: 200, rows: 30 };
const node = (script: string) => ({ program: process.execPath, args: ["-e", script], cwd: tempDir(), env: {} });
const until = (check: () => boolean) => vi.waitFor(() => expect(check()).toBe(true), { timeout: 15_000, interval: 20 });

test("a program reads what is typed, knows its size and says how it ended", { timeout: 20_000 }, async () => {
  let shown = "";
  let ended: number | null | undefined;
  const pty = new Pty(
    node(`console.log("size " + process.stdout.columns + "x" + process.stdout.rows, process.env.TERM_PROGRAM);
      process.stdin.once("data", (d) => { console.log("read " + String(d).trim()); process.exit(3) })`),
    process.env.PATH ?? "",
    size,
    { data: (text) => (shown += text), exit: (code) => (ended = code) },
  );
  await until(() => shown.includes("size 200x30 Acta"));
  pty.write("bonjour\r");
  await until(() => ended !== undefined);
  expect(shown).toContain("read bonjour");
  expect(ended).toBe(3);
});

test("a flood waits for the page, and is whole once drawn", { timeout: 20_000 }, async () => {
  let received = 0;
  let tail = "";
  let ended = false;
  const pty = new Pty(
    node(`let n = 0; const go = () => { while (n < 40000) { n++; if (!process.stdout.write("x".repeat(49) + "\\n"))
      return process.stdout.once("drain", go) } console.log("the end") }; go()`),
    process.env.PATH ?? "",
    size,
    {
      data: (text) => {
        received += text.length;
        tail = (tail + text).slice(-2_000);
      },
      exit: () => (ended = true),
    },
  );
  await until(() => received > 400_000);
  await new Promise((resolve) => setTimeout(resolve, 300));
  const held = received;
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(received).toBe(held);
  expect(ended).toBe(false);
  let drawn = 0;
  const drawing = setInterval(() => {
    pty.drawn(received - drawn);
    drawn = received;
  }, 5);
  await until(() => ended);
  clearInterval(drawing);
  expect(tail).toContain("the end");
});

/** Just past what makes a program wait, so that its end fits in the system's buffer and it can go. */
const LETTERS = 402_000;
test("a program that ends while the page is behind loses nothing", { timeout: 20_000 }, async () => {
  let shown = "";
  let ended = false;
  const pty = new Pty(node(`process.stdout.write("é".repeat(${LETTERS}) + "the end")`), process.env.PATH ?? "", size, {
    data: (text) => (shown += text),
    exit: () => (ended = true),
  });
  // On macOS the system lets a program go only once its last words are read: there the page has to catch up.
  setTimeout(() => pty.drawn(shown.length), 1_000);
  await until(() => ended);
  // The Windows console draws again what it is given: it adds sequences, and may break the line.
  expect(shown.split("é").length - 1).toBe(LETTERS);
  expect(shown).toContain("the end");
  if (currentOs !== "windows") expect(shown.length).toBe(LETTERS + "the end".length);
});

// ---- the sessions of the app, with a `claude` of their own ----

const FAKE = `const fs = require("node:fs");
console.log("ready " + JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), launch: process.env.ACTA_LAUNCH }));
process.stdin.on("data", (d) => { if (String(d).includes("q")) process.exit(0) });`;

let env: NodeJS.ProcessEnv;
beforeEach(() => {
  env = { ...process.env };
  // The machine's own choice of a model or a gateway.
  for (const name of Object.keys(env)) if (/^(ANTHROPIC_|CLAUDE_CODE_USE_)/.test(name)) delete process.env[name];
  const home = tempDir();
  const bin = path.join(home, ".local", "bin");
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, "agent.cjs"), FAKE);
  for (const name of ["claude", "codex"]) {
    fs.writeFileSync(path.join(bin, `${name}.cmd`), `@"${process.execPath}" "%~dp0agent.cjs" %*\r\n`);
    fs.writeFileSync(path.join(bin, name), `#!/bin/sh\nexec "${process.execPath}" "${bin}/agent.cjs" "$@"\n`, {
      mode: 0o755,
    });
  }
  Object.assign(process.env, {
    HOME: home,
    USERPROFILE: home,
    SHELL: "",
    CLAUDE_CONFIG_DIR: path.join(home, ".claude"),
  });
});
afterEach(() => {
  for (const name of Object.keys(process.env)) if (!(name in env)) delete process.env[name];
  Object.assign(process.env, env);
});

function app(dir = tempDir()) {
  const store = openStore(dir);
  const preferences = new PreferencesFile(dir);
  const output = new Map<string, string>();
  const chosen: { dir: string | null; waited: number; replaced?: Promise<void> } = { dir: null, waited: 0 };
  const start = () =>
    new SessionManager({
      store,
      preferences,
      changed: () => {},
      dataChanged: () => {},
      data: (key, run, text) => output.set(`${key}/${run}`, (output.get(`${key}/${run}`) ?? "") + text),
      chooseFolder: async () => chosen.dir,
      visible: () => true,
      environment: async () => ({}),
      programReady: async () => chosen.replaced,
      version: "0",
      waiting: () => chosen.waited++,
    });
  let sessions = start();
  const at = (key: string) => sessions.state.instances.find((i) => i.key === key) as Instance;
  const phase = (key: string) => at(key)?.state.phase;
  return {
    store,
    preferences,
    chosen,
    at,
    phase,
    output: () => [...output.values()].join(""),
    get sessions() {
      return sessions;
    },
    restartApp() {
      sessions.dispose();
      sessions = start();
    },
    /** Resolved, shown and running: what it was started with. */
    async running(key: string) {
      await until(() => phase(key) === "ready");
      const { run } = at(key);
      sessions.open(key, run, size);
      await until(() => /ready .*\}/.test(output.get(`${key}/${run}`) ?? ""));
      const said = /ready (\{.*\})/.exec(output.get(`${key}/${run}`) ?? "")?.[1] ?? "";
      const { args, ...rest } = JSON.parse(said) as { args: string[]; cwd: string; launch?: string };
      // Its commit rules come first, for a page: the rest is what each test is about.
      const settings = args[0] === "--settings" ? args.splice(0, 2)[1] : undefined;
      return { ...rest, args, settings };
    },
  };
}

test("a database that is busy at the start does not keep the sessions from being there", () => {
  const a = app();
  a.store.setLocalValue("launch.old", "{}");
  const busy = vi.spyOn(a.store, "setLocalValue").mockImplementation(() => {
    throw Object.assign(new Error("database is locked"), { code: "SQLITE_BUSY" });
  });
  expect(() => a.restartApp()).not.toThrow();
  busy.mockRestore();
  a.sessions.dispose();
});

/** A file is where the projects' folders go: the user is asked. */
const noBaseFolder = () => fs.writeFileSync(path.join(os.homedir(), BASE_FOLDERS), "");

test("a project without a folder gets one of its own, which its topics share", { timeout: 30_000 }, async () => {
  const a = app();
  const { onProject, onTopic } = levels(a.store);
  const first = await a.running(a.sessions.start("T-1", null) as string);
  const [made, ...others] = folders(a.store, onProject);
  expect(others).toEqual([]);
  expect(path.basename(path.dirname(made?.path ?? ""))).toBe(BASE_FOLDERS);
  expect(fs.realpathSync.native(first.cwd)).toBe(made?.path);
  // Its commit rules are those of any folder of the project.
  expect(first.settings).toBeDefined();

  const second = createTopic(a.store, { projectId: onProject.id, title: "Second" }, "human");
  expect((await a.running(a.sessions.start(`T-${second}`, null) as string)).cwd).toBe(first.cwd);
  expect(folders(a.store, onProject)).toHaveLength(1);

  // A topic given another one starts there, and the rest stay where they were.
  const own = fs.realpathSync.native(tempDir());
  addFolder(a.store, { owner: onTopic, path: own }, "human");
  a.sessions.restart("T-1#1", null);
  expect(fs.realpathSync.native((await a.running("T-1#1")).cwd)).toBe(own);
  a.sessions.dispose();
});

test("sessions of one project that start together share its folder", async () => {
  const a = app();
  const { onProject } = levels(a.store);
  const keys = ["T-1", "T-1", "P-1"].map((page) => a.sessions.start(page, null) as string);
  await until(() => keys.every((key) => a.phase(key) === "ready"));
  const [made, ...others] = folders(a.store, onProject);
  expect(others).toEqual([]);
  expect(keys.map((key) => a.at(key).cwd)).toEqual(keys.map(() => made?.path));
  a.sessions.dispose();
});

test("a start that comes to nothing leaves no folder behind", async () => {
  const a = app();
  const { onProject } = levels(a.store);
  const root = path.join(os.homedir(), BASE_FOLDERS);
  const program = vi.spyOn(programs, "resolveAgent");
  let found = (_: programs.AgentProgram) => {};
  program.mockReturnValueOnce(new Promise((resolve) => (found = resolve)));
  const closed = a.sessions.start("T-1", null) as string;
  await until(() => program.mock.calls.length === 1);
  a.sessions.close(closed);
  found({} as programs.AgentProgram);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(folders(a.store, onProject)).toEqual([]);

  program.mockResolvedValue(null);
  const key = a.sessions.start("T-1", null) as string;
  await until(() => a.phase(key) === "not_found");
  program.mockRestore();
  expect(folders(a.store, onProject)).toEqual([]);
  expect(fs.existsSync(root)).toBe(false);
  a.sessions.dispose();
});

test("a session of a page, from the folder question to its end", { timeout: 30_000 }, async () => {
  const a = app();
  const { onProject } = levels(a.store);
  noBaseFolder();
  const key = a.sessions.start("T-1", "/acta:triage") as string;
  expect(key).toBe("T-1#1");
  await until(() => a.phase(key) === "ask");
  await a.sessions.chooseFolder(key, true);
  expect(a.phase(key)).toBe("ask");

  a.chosen.dir = fs.realpathSync.native(tempDir());
  await a.sessions.chooseFolder(key, true);
  const said = await a.running(key);
  // What it was to start on survived the question.
  expect(said.args).toEqual(["--session-id", expect.any(String), "/acta:triage"]);
  expect(fs.realpathSync.native(said.cwd)).toBe(a.chosen.dir);
  expect(said.launch).toBe(a.at(key).token);
  expect(a.preferences.value.sessions).toEqual(["T-1"]);

  // Its presence row, and the id `/clear` gives it, which the page resumes.
  const presence = a.store.openBeside((dir, k) => new Presence(dir, k));
  const cleared = "0a0a0a0a-1111-4222-8333-444444444444";
  const row = { projectId: onProject.id, focus: "T-1", worksOn: "T-1", launch: said.launch ?? null, instance: 1 };
  presence.register({ id: cleared, ...row }, Date.now());
  presence.setState(cleared, "waiting", null, Date.now());
  await until(() => a.sessions.state.live[0]?.state === "waiting");
  expect(a.chosen.waited).toBe(0);
  expect(a.store.localValue("terminal.conversation.T-1")).toBe(cleared);
  presence.close();

  a.sessions.input(key, "q\r");
  await until(() => a.phase(key) === "ended");
  expect(a.preferences.value.sessions).toEqual([]);
  a.sessions.restart(key, null);
  expect((await a.running(key)).args).toEqual(["--session-id", expect.any(String)]);
  expect(a.at(key).run).toBe(3);
  a.sessions.resize(key, { cols: 100, rows: 20 });
  a.sessions.close(key);
  expect(a.sessions.state.instances).toEqual([]);
  a.sessions.dispose();
});

test("a conversation goes on with the current version of its model", { timeout: 30_000 }, async () => {
  const a = app();
  const { onProject } = levels(a.store);
  const folder = fs.realpathSync.native(tempDir());
  addFolder(a.store, { owner: onProject, path: folder }, "human");
  let done = () => {};
  a.chosen.replaced = new Promise((resolve) => {
    done = resolve;
  });
  const key = a.sessions.start("T-1", null) as string;
  await new Promise((resolve) => setTimeout(resolve, 300));
  // Its program is being replaced.
  expect(a.phase(key)).toBe("starting");
  done();
  const { args, cwd } = await a.running(key);
  const id = args.at(-1) as string;
  expect(args).toEqual(["--session-id", id]);
  const dir = path.join(claudeConfigDir(), "projects", projectDirName(cwd) as string);
  fs.mkdirSync(dir, { recursive: true });
  const answer = { type: "assistant", message: { role: "assistant", model: "claude-opus-5-5", content: [] } };
  fs.writeFileSync(path.join(dir, `${id}.jsonl`), `${JSON.stringify(answer)}\n`);
  a.sessions.restart(key, null);
  expect((await a.running(key)).args).toEqual(["--resume", id, "--model", "opus"]);
  a.sessions.dispose();
});

test("a session started again leaves no row of what it ran before", { timeout: 30_000 }, async () => {
  const a = app();
  const { onProject } = levels(a.store);
  addFolder(a.store, { owner: onProject, path: tempDir() }, "human");
  const key = a.sessions.start("T-1", null) as string;
  const { launch = null } = await a.running(key);
  const presence = a.store.openBeside((dir, k) => new Presence(dir, k));
  const row = { projectId: onProject.id, focus: "T-1", worksOn: "T-1", launch, instance: 1 };
  presence.register({ id: "0a0a0a0a-1111-4222-8333-444444444444", ...row }, Date.now());
  await until(() => a.sessions.state.live.length === 1);
  a.sessions.restart(key, null);
  expect(a.sessions.state.live).toEqual([]);
  expect(presence.live(Date.now())).toEqual([]);
  presence.close();
  await a.running(key);
  a.sessions.close(key);
  a.sessions.dispose();
});

test("agents side by side on a page, what a closed terminal ran, and one that is turned off", {
  timeout: 30_000,
}, async () => {
  const a = app();
  const { onProject } = levels(a.store);
  addFolder(a.store, { owner: onProject, path: tempDir() }, "human");
  a.preferences.update({ providers: ["codex", "claude"] });
  const own = a.sessions.start("T-1", "/acta:triage") as string;
  const { args, launch = "" } = await a.running(own);
  expect(a.at(own).provider).toBe("codex");
  expect(args).toEqual(["--no-daemon", "$acta:triage"]);
  const claude = a.sessions.start("T-1", null, { provider: "claude" }) as string;
  expect((await a.running(claude)).args).toContain("--session-id");
  const review = a.sessions.start("T-1", null, { provider: "codex", review: true }) as string;
  const reviewing = await a.running(review);
  expect(reviewing.args).toEqual(["--no-daemon", "review", "--uncommitted"]);

  // Two sessions in one terminal, as Codex's reviewer has: both go with it.
  const presence = a.store.openBeside((dir, key) => new Presence(dir, key));
  const live = () => presence.live(Date.now()).map(({ id }) => id);
  for (const [id, token] of [
    ["c1", launch],
    ["r1", reviewing.launch],
    ["r2", reviewing.launch],
  ] as const) {
    const at = { projectId: 1, focus: "T-1", worksOn: null, instance: null };
    presence.register({ id, provider: "codex", ...at, launch: token ?? null }, Date.now());
  }
  await until(() => a.sessions.state.live.length === 3);
  a.sessions.input(review, "q\r");
  await until(() => a.phase(review) === "ended");
  expect(live()).toEqual(["c1"]);

  a.preferences.update({ providers: ["claude"] });
  a.sessions.closeUnused();
  expect(a.sessions.state.instances.map(({ key }) => key)).toEqual([claude]);
  expect(live()).toEqual([]);
  presence.close();
  a.sessions.dispose();
});

test("a folder used without saving it has its rules once it is saved", { timeout: 30_000 }, async () => {
  const a = app();
  const { onProject } = levels(a.store);
  noBaseFolder();
  a.chosen.dir = fs.realpathSync.native(tempDir());
  const key = a.sessions.start("P-1", null) as string;
  await until(() => a.phase(key) === "ask");
  await a.sessions.chooseFolder(key, false);
  expect((await a.running(key)).settings).toBeUndefined();
  addFolder(a.store, { owner: onProject, path: a.chosen.dir }, "human");
  a.sessions.restart(key, null);
  expect((await a.running(key)).settings).toBeDefined();
  a.sessions.dispose();
});

test("four a page, each in its own conversation, and none of Acta's without a project", {
  timeout: 30_000,
}, async () => {
  const a = app();
  const { onProject } = levels(a.store);
  const dir = fs.realpathSync.native(tempDir());
  addFolder(a.store, { owner: onProject, path: dir }, "human");
  const keys = [1, 2, 3, 4].map(() => a.sessions.start("P-1", null) as string);
  expect(keys).toEqual(["P-1#1", "P-1#2", "P-1#3", "P-1#4"]);
  expect(a.sessions.start("P-1", null)).toBeNull();
  const said = await Promise.all(keys.slice(0, 2).map((key) => a.running(key)));
  expect(new Set(said.map(({ args }) => args[1])).size).toBe(2);
  expect(a.store.localValue("terminal.conversation.P-1")).toBe(said[0]?.args[1]);

  const free = await a.running(a.sessions.start(null, null) as string);
  expect(free.args).toEqual([]);
  expect(free.launch).toBeUndefined();
  a.sessions.dispose();
});

test.skipIf(currentOs === "windows")(
  "what a closed session still says stays out of the next one",
  { timeout: 30_000 },
  async () => {
    const slow = `${FAKE}; process.on("SIGHUP", () => setTimeout(() => { console.log("LATE"); process.exit() }, 300));`;
    fs.writeFileSync(path.join(process.env.HOME ?? "", ".local/bin/agent.cjs"), slow);
    const a = app();
    const { onProject } = levels(a.store);
    addFolder(a.store, { owner: onProject, path: fs.realpathSync.native(tempDir()) }, "human");
    const key = a.sessions.start("P-1", null) as string;
    await a.running(key);
    a.sessions.close(key);
    expect(a.sessions.start("P-1", null)).toBe(key);
    await a.running(key);
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(a.output()).not.toContain("LATE");
    a.sessions.dispose();
  },
);

test("a session has its page's commit rules, and says when they changed or no longer hold", {
  timeout: 30_000,
}, async () => {
  const a = app();
  const { onProject } = levels(a.store);
  const dir = fs.realpathSync.native(tempDir());
  execFileSync("git", ["init", "-q"], { cwd: dir });
  const folder = addFolder(a.store, { owner: onProject, path: dir }, "human");
  const commits = (mode: CommitMode) =>
    setCommitSettings(a.store, { id: folder, mode, asUser: null, onDefault: false }, "human");
  const keeper = new SettingsKeeper(a.store, () => a.sessions.checkRules());
  commits("commit");
  const key = a.sessions.start("T-1", null) as string;
  const { settings = "" } = await a.running(key);
  const file = () => JSON.parse(fs.readFileSync(settings, "utf8")).permissions;
  expect(file().allow).toContain("Bash(git commit *)");
  expect(a.at(key).rules).toBe("applied");

  commits("push");
  keeper.check();
  await until(() => a.at(key).rules === "changed");
  const own = () => fs.readFileSync(path.join(dir, ".claude", "settings.local.json"), "utf8");
  await until(() => own().includes("Bash(git push)"));

  // Its folder leaves the page: what it runs with asks for everything.
  moveToTrash(a.store, { kind: "folder", id: folder }, "human");
  keeper.check();
  await until(() => a.at(key).rules === "off");
  expect(file().ask).toContain("Bash(git push)");
  await until(() => !fs.existsSync(path.join(dir, ".claude")));

  a.sessions.close(key);
  expect(fs.existsSync(settings)).toBe(false);
  expect(a.store.localValues("launch.").size).toBe(0);
  keeper.dispose();
  a.sessions.dispose();
});

test("a folder that is gone is said, and what ran starts again once seen", { timeout: 30_000 }, async () => {
  const a = app();
  const { onProject } = levels(a.store);
  const dir = path.join(fs.realpathSync.native(tempDir()), "work");
  fs.mkdirSync(dir);
  addFolder(a.store, { owner: onProject, path: dir }, "human");
  await a.running(a.sessions.start("P-1", null) as string);
  a.restartApp();
  expect(a.phase("P-1#1")).toBe("kept");
  expect(a.preferences.value.resuming).toBe(false);
  // The process that held it is gone before the folder is moved.
  await vi.waitFor(() => fs.renameSync(dir, `${dir}-moved`), { timeout: 10_000 });
  a.sessions.restart("P-1#1", "/acta:transcript R-3");
  // Started again before it was up: the command stays.
  a.sessions.restart("P-1#1", null);
  // On disk before anything starts: a crash now is seen by the next launch.
  const onDisk = JSON.parse(fs.readFileSync(path.join(a.store.dir, "preferences.json"), "utf8"));
  expect(onDisk).toMatchObject({ resuming: true, sessions: ["P-1"] });
  await until(() => a.phase("P-1#1") === "missing");
  a.chosen.dir = `${dir}-moved`;
  await a.sessions.locate("P-1#1");
  const said = await a.running("P-1#1");
  expect(fs.realpathSync.native(said.cwd)).toBe(`${dir}-moved`);
  // What it was asked survived the question.
  expect(said.args.at(-1)).toBe("/acta:transcript R-3");
  a.sessions.dispose();
});

test("sessions that may have brought Acta down are not started again", () => {
  const dir = tempDir();
  new PreferencesFile(dir).flush();
  const a = app(dir);
  a.sessions.dispose();
  a.preferences.update({ sessions: ["T-1"], resuming: true });
  a.restartApp();
  // `dispose` cleared the mark: a normal quit.
  expect(a.sessions.state).toMatchObject({ skipped: false, instances: [{ page: "T-1" }] });
  a.sessions.dispose();
  a.preferences.update({ resuming: true });
  const after = new SessionManager({
    ...{ store: a.store, preferences: a.preferences, changed: () => {}, dataChanged: () => {}, data: () => {} },
    ...{
      chooseFolder: async () => null,
      visible: () => true,
      environment: async () => ({}),
      programReady: async () => {},
      waiting: () => {},
      version: "0",
    },
  });
  expect(after.state).toMatchObject({ skipped: true, instances: [] });
  expect(a.preferences.value).toMatchObject({ resuming: false, sessions: [] });
  after.dispose();
});

test("one command in a session of no project: its name, its launch, its end", { timeout: 30_000 }, async () => {
  const a = app();
  let ended = 0;
  const { program, args } = node('console.log("ready " + JSON.stringify({ args: ["once"], cwd: "" }))');
  const once = {
    title: "Git",
    launch: async () => ({ program, args, cwd: tempDir(), env: {} }),
    ended: () => void ended++,
  };
  const key = a.sessions.start(null, null, { once }) as string;
  expect(a.at(key)).toMatchObject({ page: null, title: "Git" });
  expect((await a.running(key)).args).toEqual(["once"]);
  await until(() => ended === 1);
  a.sessions.dispose();

  // Closed before it ran: it ended all the same. And it is not a session to resume.
  const b = app();
  const closed = b.sessions.start(null, null, { once: { ...once, title: "Claude Code" } }) as string;
  b.sessions.close(closed);
  expect(ended).toBe(2);
  const none = b.sessions.start(null, null, { once: { ...once, launch: async () => null } }) as string;
  await until(() => b.phase(none) === "not_found");
  expect(ended).toBe(3);
  b.sessions.close(none);
  expect(b.sessions.state.instances).toEqual([]);
  b.sessions.dispose();
});

test.skipIf(currentOs === "windows")(
  "a program that ignores the hang-up is ended all the same",
  { timeout: 20_000 },
  async () => {
    let shown = "";
    let ended = false;
    const pty = new Pty(
      node('process.on("SIGHUP", () => {}); setInterval(() => {}, 1000); console.log("up")'),
      "",
      size,
      {
        data: (text) => (shown += text),
        exit: () => (ended = true),
      },
    );
    await until(() => shown.includes("up"));
    pty.kill();
    await until(() => ended);
  },
);

test("what the page sends is checked before it reaches a session", () => {
  const said: unknown[][] = [];
  const sessions = new Proxy(
    {},
    {
      get:
        (_, name) =>
        (...args: unknown[]) =>
          said.push([name, ...args]),
    },
  );
  const channels = new Map<string, (...args: unknown[]) => unknown>();
  const register: Register = (channel, action) => channels.set(channel, action);
  handleSessions(sessions as SessionManager, register, register);
  const send = (channel: string, ...args: unknown[]) => {
    said.length = 0;
    channels.get(`sessions.${channel}`)?.(...args);
    return said[0];
  };
  expect(send("start", "T-1", "/acta:triage N-4")).toEqual(["start", "T-1", "/acta:triage N-4", {}]);
  expect(send("start", "T-1", null, "codex")).toEqual(["start", "T-1", null, { provider: "codex" }]);
  expect(send("start", "T-1", null, "copilot")).toEqual(["start", "T-1", null, {}]);
  expect(send("review", null)).toBeUndefined();
  expect(send("start", "T-1", "--mcp-config=x")).toEqual(["start", "T-1", null, {}]);
  expect(send("start", "T-1", "/acta:triage\nrm")).toEqual(["start", "T-1", null, {}]);
  expect(send("start", "../T-1")).toBeUndefined();
  expect(send("open", "T-1#1", 1, { cols: 80, rows: 24 })).toEqual(["open", "T-1#1", 1, { cols: 80, rows: 24 }]);
  for (const size of [null, { cols: 1, rows: 1 }, { cols: 80.5, rows: 24 }, { cols: 1e9, rows: 24 }]) {
    expect(send("resize", "T-1#1", size)).toBeUndefined();
  }
  expect(send("input", "T-1#1", { text: "x" })).toBeUndefined();
  expect(send("drawn", "T-1#1", 1, -5)).toBeUndefined();
});
