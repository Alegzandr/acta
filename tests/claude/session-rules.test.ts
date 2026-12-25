/** The commit rules of a page and of its sessions, down to what the guard answers. */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { effectiveRules, type PageRules, pageRules, setPageRules } from "../../src/core/claude/commit-rules.ts";
import {
  beginSession,
  dataDirDenied,
  endAllSessions,
  endSession,
  restrictDetachedSessions,
  rulePath,
  rulesState,
  sessionPage,
} from "../../src/core/claude/session-rules.ts";
import { syncAllFolders } from "../../src/core/claude/settings.ts";
import { storedForm } from "../../src/core/folder-path.ts";
import type { CommitMode, Owner } from "../../src/core/model.ts";
import { addFolder, setCommitSettings } from "../../src/core/store/folders.ts";
import { moveToTrash } from "../../src/core/store/trash.ts";
import { Desk, quietDesk } from "../agent/desk.ts";
import { levels, refusal } from "../helpers.ts";

quietDesk();

const page = (mode: CommitMode): PageRules => ({ mode, as_user: null, on_default: false });
const [T1, T2] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];

/** A repository on a feature branch, attached to the project. */
function world() {
  const desk = new Desk();
  const { store, repo } = desk;
  repo.git("checkout", "-q", "-b", "feature");
  const at = levels(store);
  const folderId = addFolder(store, { owner: at.onProject, path: repo.dir }, "human");
  const folder = async (mode: CommitMode) => {
    setCommitSettings(store, { id: folderId, mode, asUser: null, onDefault: false }, "human");
    await syncAllFolders(store);
  };
  const choose = (owner: Owner, rules: PageRules | null) => setPageRules(store, { owner, folderId, rules });
  const mode = (owner: Owner) => effectiveRules(store, owner, storedForm(repo.dir)).rules.mode;
  const begin = (token: string, owner: Owner) => beginSession(store, { token, page: owner, folder: repo.dir });
  /** "ask", "deny" or null: left to Claude Code. */
  const guard = async (command: string, token?: string): Promise<string | null> => {
    const input = JSON.stringify({ cwd: repo.dir, tool_input: { command } });
    const said = await desk.run(["hook", "pre-git"], {
      input,
      ...(token && { env: { ACTA_PROJECT: "P-1", ACTA_LAUNCH: token } }),
    });
    return said ? JSON.parse(said).hookSpecificOutput.permissionDecision : null;
  };
  return { ...at, desk, store, repo, folderId, folder, choose, mode, begin, guard };
}
const permissions = (file: string) => JSON.parse(fs.readFileSync(file, "utf8")).permissions;

test("two pages on one folder with modes of their own", async () => {
  const w = world();
  await w.folder("commit");
  w.choose(w.onTopic, page("manual"));
  w.choose(w.onLoose, page("push"));
  const own = fs.readFileSync(path.join(w.repo.dir, ".claude", "settings.local.json"), "utf8");
  expect(own).not.toContain("Bash(git push)");

  const [manual, push] = [w.begin(T1, w.onTopic), w.begin(T2, w.onLoose)];
  expect(permissions(push).allow).toContain("Bash(git push)");
  expect(permissions(push)).not.toHaveProperty("ask");
  expect(permissions(manual)).not.toHaveProperty("allow");
  expect(permissions(manual).ask).toEqual(expect.arrayContaining(["Bash(git add *)", "Bash(git commit *)"]));
  // The attachments opened in other applications are denied to both.
  expect(permissions(manual).deny).toContain(`Read(${rulePath(path.join(w.store.dir, "open"))}/**)`);

  expect(await w.guard("git commit -m x", T1)).toBe("ask");
  expect(await w.guard("git commit -m x && git push", T2)).toBeNull();
  expect(await w.guard("git push --force", T2)).toBe("deny");
  // Outside Acta: the folder's own.
  expect(await w.guard("git commit -m x")).toBeNull();
  expect(await w.guard("git commit -n -m x")).toBe("deny");

  endSession(w.store, T2);
  expect(fs.existsSync(push)).toBe(false);
  expect(sessionPage(w.store, T2).kind).toBe("unknown");
  expect(await w.guard("git commit -m x", T2)).toBe("ask");
  endAllSessions(w.store);
  expect(fs.existsSync(manual)).toBe(false);
  expect(sessionPage(w.store, T1).kind).toBe("unknown");
});

test("a choice holds for the pages below, the nearest wins, and the folder's own page has none", () => {
  const w = world();
  w.choose(w.onEpic, page("push"));
  expect([w.onProject, w.onEpic, w.onTopic, w.onLoose].map(w.mode)).toEqual(["manual", "push", "push", "manual"]);
  w.choose(w.onTopic, page("commit"));
  expect(w.mode(w.onTopic)).toBe("commit");
  const inherited = effectiveRules(w.store, w.onTopic, storedForm(w.repo.dir), { inherited: true });
  expect(inherited).toMatchObject({ rules: { mode: "push" }, from: w.onEpic });
  w.choose(w.onTopic, null);
  expect(pageRules(w.store, w.onTopic, w.folderId)).toBeNull();
  expect(w.mode(w.onTopic)).toBe("push");
  expect(refusal(() => w.choose(w.onProject, page("commit")))).toContain("own folder");
});

test("the launch record alone says what a session works for", async () => {
  const w = world();
  await w.folder("push");
  w.choose(w.onTopic, page("manual"));
  w.begin(T1, w.onTopic);
  // A session may set any variable of its own.
  const env = { ACTA_LAUNCH: T1, ACTA_TOPIC: "T-2", ACTA_PROJECT: "P-1" };
  const input = JSON.stringify({ cwd: w.repo.dir, tool_input: { command: "git push" } });
  expect(await w.desk.run(["hook", "pre-git"], { input, env })).toContain('"ask"');
  expect(refusal(() => w.begin("../../x", w.onTopic))).toBe("invalid: bad launch token");
});

test("a keyring that waits for the person lets no commit through", async () => {
  const w = world();
  await w.folder("commit");
  const answers: [string | null, string | null][] = [
    ['{"verdict":null}', null],
    ['{"verdict":{"decision":"ask","reason":"x"}}', "ask"],
    // It was stopped, or its store did not open.
    [null, "deny"],
    ["", "deny"],
  ];
  let asked = "";
  for (const [answer, decision] of answers) {
    w.desk.apart = (args, input) => {
      asked = input;
      expect(args).toEqual(["hook", "judge"]);
      return answer;
    };
    expect(await w.guard("git commit -m x")).toBe(decision);
  }
  // What that process says of the same question.
  w.desk.apart = null;
  expect(await w.desk.run(["hook", "judge"], { input: asked })).toBe('{"verdict":null}');
  w.desk.apart = () => {
    throw new Error("not asked");
  };
  // Nothing to guard: nothing is asked.
  expect(await w.guard("git status")).toBeNull();
});

describe("a session whose page changed", () => {
  test("knows when a restart would give it other rules", async () => {
    const w = world();
    await w.folder("commit");
    w.begin(T1, w.onTopic);
    expect(rulesState(w.store, T1)).toBe("applied");
    w.choose(w.onEpic, page("push"));
    expect(rulesState(w.store, T1)).toBe("changed");
    // Not granted when it started: the guard still asks.
    expect(await w.guard("git push", T1)).not.toBe("deny");
    expect(rulesState(w.store, T2)).toBe("off");
  });

  test("keeps no right once its folder left the page", async () => {
    const w = world();
    await w.folder("push");
    const file = w.begin(T1, w.onTopic);
    moveToTrash(w.store, { kind: "folder", id: w.folderId }, "human");
    expect(rulesState(w.store, T1)).toBe("off");
    restrictDetachedSessions(w.store);
    expect(permissions(file).ask).toContain("Bash(git push)");
    expect(permissions(file)).not.toHaveProperty("allow");
    expect(await w.guard("git commit -m x", T1)).toBe("ask");
  });
});

test("Acta's data, as a permission rule of Claude Code names it", () => {
  expect(dataDirDenied("/home/alexandre/.local/share/acta/store")).toContain(
    "Read(//home/alexandre/.local/share/acta/store/*.db)",
  );
  expect(rulePath("C:\\Users\\Alexandre\\Acta")).toBe("//c/Users/Alexandre/Acta");
  expect(rulePath("\\\\?\\C:\\Acta")).toBe("//c/Acta");
  // It would be a pattern.
  expect(dataDirDenied("/home/alex[1]/acta")).toBeNull();
});
