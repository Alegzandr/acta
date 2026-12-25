/** What the hooks of Codex and Gemini say, and the session that each of their calls is in. */
import { expect, test } from "vitest";
import { AgentServer, sessionOf } from "../../src/cli/server.ts";
import { launchFromEnv } from "../../src/core/agent/session.ts";
import type { CommitMode } from "../../src/core/model.ts";
import { Presence } from "../../src/core/presence.ts";
import { allFolders, setCommitSettings } from "../../src/core/store/folders.ts";
import { createTopic } from "../../src/core/store/records.ts";
import { Desk, quietDesk } from "../agent/desk.ts";
import { tempDir } from "../helpers.ts";

quietDesk();

async function linked(mode?: CommitMode) {
  const desk = new Desk();
  await desk.run(["link", "--keep-auto-memory"]);
  const [folder] = allFolders(desk.store);
  if (mode && folder) setCommitSettings(desk.store, { id: folder.id, mode, onDefault: true, asUser: true }, "human");
  const hook = async (agent: string, event: string, input: object, cwd = desk.repo.dir) => {
    const said = await desk.run(["hook", event, "--for", agent], { input: JSON.stringify(input), cwd });
    return said && JSON.parse(said);
  };
  const presence = desk.store.openBeside((dir, key) => new Presence(dir, key));
  return { desk, hook, dir: desk.repo.dir, presence };
}

test("Codex is briefed, and only told no where a commit is refused", async () => {
  const { hook, dir, presence } = await linked("commit");
  presence.close();
  const bash = (command: string) => ({ cwd: dir, session_id: "c1", tool_name: "Bash", tool_input: { command } });
  const start = await hook("codex", "session-start", { cwd: dir, session_id: "c1" });
  expect(start.hookSpecificOutput.additionalContext).toContain("no co-author line");
  expect(await hook("codex", "pre-git", bash("git commit --no-verify -m x"))).toMatchObject({
    hookSpecificOutput: { permissionDecision: "deny" },
  });
  expect(await hook("codex", "pre-git", bash("git commit -m x"))).toBe("");
  const allowed = { hookSpecificOutput: { decision: { behavior: "allow" } } };
  expect(await hook("codex", "permission", bash("git commit -m x"))).toMatchObject(allowed);
  for (const command of ["git push", "git commit --no-verify -m x", "git commit -m x; rm -rf /", "git status", "ls"]) {
    expect(await hook("codex", "permission", bash(command)), command).toBe("");
  }
});

test("a commit is the user's to allow where they are not automatic", async () => {
  const { hook, dir, presence } = await linked("manual");
  presence.close();
  const input = { cwd: dir, tool_name: "Bash", tool_input: { command: "git commit -m x" } };
  expect(await hook("codex", "permission", input)).toBe("");
  const call = { name: "run_command", args: { CommandLine: "git commit -m x", Cwd: dir } };
  const said = await hook("gemini", "pre-git", { workspacePaths: [dir], toolCall: call });
  expect(said.decision).not.toBe("auto_approve");
});

test("Gemini is briefed once, and its hooks say how its session goes", async () => {
  const { hook, dir, presence } = await linked("commit");
  const at = { conversationId: "g1", rootConversationId: "g1", workspacePaths: [dir] };
  const states = () => presence.live(Date.now()).map(({ id, provider, state }) => [id, provider, state]);

  const start = await hook("gemini", "session-start", at);
  expect(JSON.stringify(start.injectSteps)).toContain("Acta briefing");
  expect(states()).toEqual([["g1", "gemini", "idle"]]);
  expect(await hook("gemini", "prompt", { ...at, invocationNum: 0 })).toEqual({});
  expect(states()).toEqual([["g1", "gemini", "working"]]);
  // Another process says that it rests, within the same second.
  expect(await hook("gemini", "stop", at)).toEqual({});
  expect(states()).toEqual([["g1", "gemini", "idle"]]);
  // A later call to the model, or one of an agent it started, says nothing of it.
  await hook("gemini", "prompt", { ...at, invocationNum: 3 });
  await hook("gemini", "prompt", { ...at, conversationId: "g2", invocationNum: 0 });
  expect(states()).toEqual([["g1", "gemini", "idle"]]);
  presence.close();
});

test("Gemini is told yes, no, or nothing before a command and a tool", async () => {
  const { hook, dir, presence } = await linked("commit");
  presence.close();
  const run = (CommandLine: string) =>
    hook("gemini", "pre-git", {
      workspacePaths: [dir],
      toolCall: { name: "run_command", args: { CommandLine, Cwd: dir } },
    });
  expect(await run("git commit -m x")).toEqual({ decision: "auto_approve" });
  expect(await run("git commit --no-verify -m x")).toMatchObject({ decision: "deny" });
  expect(await run("npm test")).toEqual({});
  const tool = (ServerName: string) =>
    hook("gemini", "acta-tool", { workspacePaths: [dir], toolCall: { name: "call_mcp_tool", args: { ServerName } } });
  expect(await tool("acta_acta")).toEqual({ decision: "auto_approve" });
  for (const name of ["another", "acta_vaults"]) expect(await tool(name)).toEqual({});
});

test("a new thread of Codex in the same process is a session of its own", async () => {
  const { desk, dir, presence } = await linked();
  const { store } = desk;
  createTopic(store, { projectId: 1, title: "Embed" }, "human");
  const server = new AgentServer(desk.cli, launchFromEnv({}, dir, "codex"));
  const call = async (name: string, args: object, threadId: string) => server.call(name, { ...args }, { threadId });
  await call("hook", { event: "prompt", session: "c1" }, "c1");
  await call("brief", {}, "c1");
  await call("hook", { event: "prompt", session: "c2" }, "c2");
  await call("brief", { id: "T-1", focus: true }, "c2");
  expect([...store.localValues("focus.session.").keys()]).toEqual(["c2"]);
  expect(presence.live(Date.now()).map(({ id }) => id)).toEqual(["c2"]);
  await server.ended();
  presence.close();
});

test("both are silent in a folder that is not linked", async () => {
  const { hook, presence } = await linked();
  presence.close();
  const dir = tempDir();
  for (const event of ["session-start", "pre-git", "permission", "stop"]) {
    expect(await hook("codex", event, { cwd: dir, tool_input: { command: "git push -f" } }, dir)).toBe("");
    const call = { args: { CommandLine: "git push -f", Cwd: dir } };
    expect(await hook("gemini", event, { workspacePaths: [dir], toolCall: call }, dir)).toEqual({});
  }
});

test("each call says its session, in its agent's own words", () => {
  expect(sessionOf("codex", { sessionId: "a", threadId: "b" })).toBe("a");
  expect(sessionOf("codex", { threadId: "b" })).toBe("b");
  expect(sessionOf("gemini", { "antigravity.google/conversation_id": "g", sessionId: "a" })).toBe("g");
  expect(sessionOf("gemini", { sessionId: 4 })).toBe(null);
});
