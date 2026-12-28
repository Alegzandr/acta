/** What an agent reaches when it runs `acta` itself, in its shell: its session's project, whatever it names and wherever it is (ADR 0005, amendment 2026-12-28). */
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { beginSession } from "../../src/core/claude/session-rules.ts";
import { storedForm } from "../../src/core/folder-path.ts";
import { addFolder, allFolders } from "../../src/core/store/folders.ts";
import { create as createKb, entry } from "../../src/core/store/kb.ts";
import { createProject, createTopic, projects } from "../../src/core/store/records.ts";
import { moveToTrash } from "../../src/core/store/trash.ts";
import { TestRepo } from "../git/repo.ts";
import { tempDir } from "../helpers.ts";
import { aside, Desk, quietDesk } from "./desk.ts";

quietDesk();

const AGENT = { CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "s1" };

interface More {
  input?: string;
  cwd?: string;
  env?: Record<string, string>;
}

/** P-1 with T-1 in the repository, and P-2 "Private" with T-2 and K-1 in a folder of its own. */
async function world() {
  const desk = new Desk();
  const { store } = desk;
  await desk.run(["link", "--keep-auto-memory"]);
  createTopic(store, { projectId: 1, title: "Plant the hedge" }, "human");
  const owner = { level: "project", id: createProject(store, { title: "Private" }, "human") } as const;
  createTopic(store, { projectId: owner.id, title: "Elsewhere" }, "human");
  createKb(store, { owner, kind: "document", title: "Elsewhere", summary: "x", body: "Elsewhere" }, "human");
  const elsewhere = storedForm(tempDir());
  addFolder(store, { owner, path: elsewhere }, "human");
  const agent = (argv: string[], more: More = {}) => desk.run(argv, { ...more, env: { ...AGENT, ...more.env } });
  return { desk, store, elsewhere, agent };
}

/** Nothing of P-2 but the ids that the call gave. */
const REFUSED = /^exit 1\nwarning: .*(is in another project|linked to another project)/;
const OTHERS = /Private|Elsewhere/;

test("a command names nothing of another project", async () => {
  const { store, elsewhere, agent } = await world();
  const out = path.join(tempDir(), "out.md");
  const file = aside("note.md", "# Note\n\nText\n");
  const calls = [
    ["brief", "P-2"],
    ["brief", "T-2", "--focus"],
    ["folders", "list", "P-2"],
    ["folders", "active", "--id", "T-2"],
    ["kb", "read", "K-1"],
    ["kb", "export", "K-1", out],
    ["kb", "import", file, "--owner", "P-2"],
    ["kb", "check", "--project", "P-2"],
    ["kb", "quality", "--project", "P-2"],
    ["transcript", "list", "P-2"],
    ["link", "--project", "P-2"],
    ["link", "--topic", "T-2", "--add"],
    ["link", "--attached", "--project", "P-2"],
    ["link", elsewhere],
    ["link", elsewhere, "--topic", "T-1"],
  ];
  const before = allFolders(store);
  for (const argv of calls) {
    const said = await agent(argv);
    expect(said, argv.join(" ")).toMatch(REFUSED);
    expect(said.replaceAll(elsewhere, ""), argv.join(" ")).not.toMatch(OTHERS);
  }
  expect(fs.existsSync(out)).toBe(false);
  expect(allFolders(store)).toEqual(before);
});

test("a session stays in its project when its command runs in another's folder, or under other variables", async () => {
  const { desk, elsewhere, agent } = await world();
  // Its server says which session is where.
  await desk.session("s1").call("brief", { id: "T-1", focus: true });
  const nowhere = tempDir();
  const moves: More[] = [
    ...[{ cwd: elsewhere }, { cwd: nowhere }],
    ...[{ env: { ACTA_PROJECT: "P-2" } }, { env: { ACTA_TOPIC: "T-2" } }],
  ];
  for (const more of moves) {
    for (const argv of [["brief"], ["brief", "P-1"], ["folders", "list"], ["find", "--status", "all"], ["kb"]]) {
      const said = await agent(argv, more);
      expect(said, argv.join(" ")).toMatch(/P-1|T-1/);
      expect(said, argv.join(" ")).not.toMatch(OTHERS);
    }
    expect(await agent(["log", "progress"], { ...more, input: "Dug the trench" })).toMatch(/^ok T-1/);
    expect(await agent(["brief", "P-2"], more)).toMatch(REFUSED);
  }
  expect(await agent(["link", "--remove"], { cwd: elsewhere })).toMatch(/is not linked to P-1$/);
});

test("the page of Acta's terminal says the project, before any server does", async () => {
  const { store, elsewhere, agent } = await world();
  const token = "0a1b";
  const page = { level: "topic", id: 1 } as const;
  beginSession(store, { token, page, folder: storedForm(tempDir()) });
  const env = { ACTA_LAUNCH: token, ACTA_PROJECT: "P-2", ACTA_TOPIC: "T-2" };
  const said = await agent(["brief"], { cwd: elsewhere, env });
  expect(said).toContain("P-1");
  expect(said).not.toMatch(OTHERS);
});

test("the page of the terminal wins over what a server registered", async () => {
  const { desk, store, elsewhere, agent } = await world();
  await desk.session("s1", {}, elsewhere).call("brief");
  beginSession(store, { token: "0a1b", page: { level: "project", id: 1 }, folder: storedForm(tempDir()) });
  expect(await agent(["brief"], { cwd: elsewhere, env: { ACTA_LAUNCH: "0a1b" } })).toContain("P-1");
});

test("a session that ended says nothing of its project: the folder may have left it", async () => {
  const { desk, elsewhere, agent } = await world();
  const { server } = desk.session("s1");
  await server.call("brief", {});
  await server.ended();
  await desk.run(["link", "--remove"]);
  expect(await agent(["brief"])).toMatch(/^exit 1\n.*not linked/);
  // Nothing else says where such a session is: the folder does.
  expect(await agent(["brief"], { cwd: elsewhere })).toContain("P-2");
});

test("a folder of another project stays there: around it, inside it, and a worktree of it", async () => {
  const { desk, store, elsewhere, agent } = await world();
  await desk.session("s1").call("brief");
  const inside = path.join(elsewhere, "inside");
  fs.mkdirSync(inside);
  const repo = new TestRepo();
  repo.commit("a.txt", "a\n", "one");
  addFolder(store, { owner: { level: "project", id: 2 }, path: storedForm(repo.dir) }, "human");
  const tree = path.join(tempDir(), "tree");
  repo.git("worktree", "add", "-q", "-b", "other", tree);
  // One that P-2 shares with a third project, and one that it shares with P-1.
  createProject(store, { title: "Third" }, "human");
  const shared = tempDir();
  const both = tempDir();
  const share = (dir: string, id: number) =>
    addFolder(store, { owner: { level: "project", id }, path: storedForm(dir) }, "human");
  for (const id of [2, 3]) share(shared, id);
  for (const id of [1, 2]) share(both, id);
  fs.mkdirSync(path.join(shared, "inside"));
  const before = allFolders(store);
  for (const folder of [inside, repo.dir, tree, path.dirname(repo.dir), path.join(shared, "inside"), both]) {
    expect(await agent(["link", folder]), folder).toMatch(REFUSED);
  }
  expect(allFolders(store)).toEqual(before);
  // The session's own folder is linked to a topic, whatever it holds.
  const held = path.join(desk.repo.dir, "a", "b");
  fs.mkdirSync(held, { recursive: true });
  share(held, 2);
  expect(await agent(["link", "--topic", "T-1", "--add", "--keep-auto-memory"])).toMatch(/^ok linked .* to T-1/);
  expect(await agent(["link", path.dirname(held)])).toMatch(REFUSED);
  // In the trash, a project keeps its folders for the day it is put back.
  moveToTrash(store, { kind: "project", id: 2 }, "human");
  expect(await agent(["link", elsewhere])).toMatch(REFUSED);
  // One that nobody has goes to the session's project.
  expect(await agent(["link", tempDir(), "--add", "--keep-auto-memory"])).toMatch(/^ok linked .* to P-1/);
});

test("a worktree of its project is linked to a topic, by a session that no server registered too", async () => {
  const { desk, agent } = await world();
  const tree = path.join(tempDir(), "tree");
  desk.repo.git("worktree", "add", "-q", "-b", "other", tree);
  expect(await agent(["link", "--topic", "T-1", "--keep-auto-memory"], { cwd: tree })).toMatch(/^ok linked .* to T-1/);
});

test("Codex says its session under either name", async () => {
  const { desk, elsewhere } = await world();
  await desk.session("c1").call("brief");
  for (const name of ["CODEX_THREAD_ID", "CODEX_SESSION_ID"]) {
    expect(await desk.run(["brief"], { cwd: elsewhere, env: { [name]: "c1" } }), name).toContain("P-1");
  }
});

test("sessions names those of its project only", async () => {
  const { desk, elsewhere, agent } = await world();
  await desk.session("s1").call("brief");
  const other = desk.session("s2", {}, elsewhere);
  await other.call("log", { type: "progress", text: "Elsewhere", topic: "T-2" });
  const said = await agent(["sessions"]);
  expect(said).toMatch(/^1 running/);
  expect(said).not.toMatch(OTHERS);
  expect(await agent(["sessions"], { cwd: tempDir(), env: { CLAUDE_CODE_SESSION_ID: "s3" } })).toMatch(
    /^exit 1\n.*not linked/,
  );
  const all = await desk.run(["sessions"]);
  expect(all).toMatch(/^2 running/);
  expect(all).toMatch(OTHERS);
});

test("an agent does not choose the project of a folder that has none", async () => {
  const { desk, store, agent } = await world();
  const cwd = tempDir();
  for (const argv of [["link"], ["link", "--project", "P-1"], ["link", "--attached"], ["link", "--remove"]]) {
    const said = await agent(argv, { cwd, env: { CLAUDE_CODE_SESSION_ID: "s3" } });
    expect(said, argv.join(" ")).toMatch(/^exit 1\n.*The user can link it in Acta/);
    expect(said).not.toMatch(/Private|work/);
  }
  expect(allFolders(store)).toHaveLength(2);
  // Nothing to choose from: `! acta link` on a first day.
  const first = new Desk();
  expect(await first.run(["link", "--keep-auto-memory"], { env: AGENT })).toMatch(/^ok linked .* to P-1/);
  expect(projects(first.store)).toHaveLength(1);
  // Nor by going to a folder of the project first.
  const moved = await agent(["link", cwd], { env: { CLAUDE_CODE_SESSION_ID: "s3" } });
  expect(moved).toMatch(/^exit 1\n.*only the user links this folder/);
  expect(allFolders(store)).toHaveLength(2);
  // In its own project, it links as before.
  createTopic(store, { projectId: 1, title: "Water the lawn" }, "human");
  expect(await agent(["link", "--keep-auto-memory"])).toMatch(/already linked to P-1/);
  expect(await agent(["link", "--topic", "T-3", "--keep-auto-memory"])).toMatch(/^ok linked .* to T-3/);
  expect(await agent(["link", "--attached", "--keep-auto-memory"])).toMatch(/^ok 1 attached folder/);
  expect(await desk.run(["link", "--attached", "--keep-auto-memory"])).toMatch(/^ok 2 attached folder/);
});

test("the person names any project in a terminal of their own", async () => {
  const { desk, store, elsewhere } = await world();
  const out = path.join(tempDir(), "out.md");
  const file = aside("note.md", "# Note\n\nText\n");
  expect(await desk.run(["folders", "list", "P-2"])).toContain(elsewhere);
  expect(await desk.run(["kb", "export", "K-1", out])).toMatch(/^ok K-1/);
  expect(await desk.run(["kb", "import", file, "--owner", "P-2"])).toMatch(/^ok K-2/);
  expect(entry(store, 2).projectId).toBe(2);
  expect(await desk.run(["kb", "check", "--project", "P-2"])).toMatch(/in P-2/);
  expect(await desk.run(["brief"], { cwd: elsewhere })).toContain("Private");
  expect(await desk.run(["link"], { cwd: tempDir() })).toMatch(/several projects \(P-1 work, P-2 Private\)/);
  expect(await desk.run(["link", "--project", "P-2", "--keep-auto-memory"])).toMatch(/^ok linked .* to P-2/);
});
