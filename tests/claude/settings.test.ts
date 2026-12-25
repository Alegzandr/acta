/** What Acta writes in the user's own `.claude/settings.local.json`, and takes out again. */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { chosenRules, setAsUserDefault } from "../../src/core/claude/commit-rules.ts";
import {
  applySettings,
  changed,
  fileState,
  LOCAL_SETTINGS,
  removeSettings,
  syncAllFolders,
  type Wanted,
  writtenRules,
} from "../../src/core/claude/settings.ts";
import { storedForm } from "../../src/core/folder-path.ts";
import type { CommitMode } from "../../src/core/model.ts";
import { addFolder, CLAUDE_SETTINGS_PREFIX, setCommitSettings, setFolderPath } from "../../src/core/store/folders.ts";
import { TestRepo } from "../git/repo.ts";
import { levels, openStore, refusal, refused, tempDir } from "../helpers.ts";

const rules = (mode: CommitMode, as_user = false): Wanted => ({ commit: { mode, as_user, on_default: false } });
const file = (dir: string) => path.join(dir, LOCAL_SETTINGS);
const text = (dir: string) => fs.readFileSync(file(dir), "utf8");
const read = (dir: string) => JSON.parse(text(dir));
function write(dir: string, content: string | object): void {
  fs.mkdirSync(path.dirname(file(dir)), { recursive: true });
  fs.writeFileSync(file(dir), typeof content === "string" ? content : `${JSON.stringify(content, null, 2)}\n`);
}
const ledgers = (store: ReturnType<typeof openStore>) => store.localValues(CLAUDE_SETTINGS_PREFIX).size;

const COMMIT = {
  permissions: {
    allow: ["Bash(git add *)", "Bash(git commit *)"],
    deny: ["Bash(git * --no-verify*)", "Bash(git push *--force*)", "Bash(git push -f*)", "Bash(git push * -f*)"],
  },
};

describe("the entries of a commit mode", () => {
  test("each mode has its own, and Manual leaves nothing behind", async () => {
    const store = openStore();
    const repo = new TestRepo();
    const { dir } = repo;
    await applySettings(store, dir, rules("commit"));
    const commit = read(dir);
    expect(commit).toEqual(COMMIT);

    await applySettings(store, dir, rules("push", true));
    const push = read(dir);
    expect(push.permissions).toEqual({
      ...commit.permissions,
      allow: [...COMMIT.permissions.allow, "Bash(git push)"],
    });
    expect(push.env).toEqual({ GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" });
    expect(push.attribution).toEqual({ commit: "", pr: "", sessionUrl: false });
    await applySettings(store, dir, rules("commit"));
    expect(read(dir)).toEqual(commit);

    // Out of git's sight, by one line however often it is made.
    expect(repo.git("status", "--porcelain")).toBe("");
    await applySettings(store, dir, rules("manual"));
    expect(repo.has(".claude")).toBe(false);
    await applySettings(store, dir, rules("commit"));
    const exclude = fs.readFileSync(path.join(dir, ".git", "info", "exclude"), "utf8");
    expect(exclude.match(/^\/\.claude\/settings\.local\.json$/gm)).toHaveLength(1);
  });

  test("the user's own keys, rules and order come through every mode", async () => {
    const store = openStore();
    const dir = tempDir();
    const user = {
      model: "haiku",
      attribution: { commit: "Reviewed by Alexandre" },
      env: { GIT_TERMINAL_PROMPT: "1", FOO: "bar" },
      permissions: { allow: ["Bash(npm test)", "Bash(git add *)"], ask: ["Bash(rm *)"] },
    };
    write(dir, user);
    const original = text(dir);
    const done = await applySettings(store, dir, rules("push", true));
    expect(done.added).not.toContain("allow:Bash(git add *)");
    expect(read(dir)).toMatchObject({
      attribution: user.attribution,
      env: { ...user.env, GCM_INTERACTIVE: "never" },
      permissions: { allow: ["Bash(npm test)", "Bash(git add *)", "Bash(git commit *)", "Bash(git push)"] },
    });
    await applySettings(store, dir, rules("manual"));
    expect(text(dir)).toBe(original);
    expect(ledgers(store)).toBe(0);
  });

  test("a file with a byte order mark is read", async () => {
    const store = openStore();
    const dir = tempDir();
    write(dir, '\ufeff{"model": "haiku"}');
    await applySettings(store, dir, rules("commit"));
    expect(read(dir)).toEqual({ model: "haiku", ...COMMIT });
  });

  test("the file and what Acta wrote in it change under the database's lock", async () => {
    const store = openStore();
    const { dir } = new TestRepo();
    await applySettings(store, dir, () => {
      // Refused outside a write.
      store.run("UPDATE meta SET value = value WHERE key = ''");
      return rules("commit");
    });
    expect(writtenRules(store, dir)?.mode).toBe("commit");
  });

  test("what the user changes or takes out is theirs", async () => {
    const store = openStore();
    const dir = tempDir();
    await applySettings(store, dir, rules("push", true));
    const mine = read(dir);
    mine.attribution = { commit: "mine" };
    mine.permissions.allow = mine.permissions.allow.filter((rule: string) => rule !== "Bash(git push)");
    write(dir, mine);
    expect(changed(await applySettings(store, dir, rules("push", true)))).toBe(false);
    expect(read(dir)).toEqual(mine);
    // Not wanted, then wanted again: a new wish.
    await applySettings(store, dir, rules("commit"));
    expect((await applySettings(store, dir, rules("push"))).added).toContain("allow:Bash(git push)");
    await applySettings(store, dir, rules("manual"));
    expect(read(dir)).toEqual({ attribution: { commit: "mine" } });

    fs.rmSync(file(dir));
    await applySettings(store, dir, rules("commit"));
    fs.rmSync(file(dir));
    await applySettings(store, dir, rules("commit"));
    expect(fs.existsSync(file(dir))).toBe(false);
  });

  test("auto memory and commit modes do not touch each other, and a second time changes nothing", async () => {
    const store = openStore();
    const dir = tempDir();
    const both: Wanted = { autoMemoryOff: true, ...rules("commit", true) };
    expect(changed(await applySettings(store, dir, both))).toBe(true);
    const before = text(dir);
    expect(changed(await applySettings(store, dir, both))).toBe(false);
    expect(text(dir)).toBe(before);
    await applySettings(store, dir, { autoMemoryOff: false });
    expect(read(dir)).toHaveProperty("attribution");
    expect(read(dir)).not.toHaveProperty("autoMemoryEnabled");
  });
});

describe("a file Acta leaves alone", () => {
  test("tracked by git, and written once it no longer is", async () => {
    const store = openStore();
    const repo = new TestRepo();
    write(repo.dir, { model: "haiku" });
    repo.git("add", "-f", LOCAL_SETTINGS);
    const { onProject } = levels(store);
    const id = addFolder(store, { owner: onProject, path: repo.dir }, "human");
    setCommitSettings(store, { id, mode: "commit", asUser: false, onDefault: false }, "human");
    expect(await syncAllFolders(store)).toMatchObject({ written: 0 });
    expect(writtenRules(store, repo.dir)).toBeNull();
    repo.git("rm", "-q", "--cached", LOCAL_SETTINGS);
    expect(await syncAllFolders(store)).toMatchObject({ written: 1 });
    expect(read(repo.dir)).toEqual({ model: "haiku", ...COMMIT });
  });

  test("tracked by git", async () => {
    const store = openStore();
    const repo = new TestRepo();
    write(repo.dir, { model: "haiku" });
    repo.git("add", "-f", LOCAL_SETTINGS);
    const before = text(repo.dir);
    expect(await applySettings(store, repo.dir, rules("push"))).toMatchObject({ tracked: true, added: [] });
    expect(text(repo.dir)).toBe(before);
    expect((await fileState(store, repo.dir)).tracked).toBe(true);
  });

  test.each(["[1]", "{ not json", '{"permissions": []}', '{"permissions": {"allow": "x"}}', '{"env": 1}'])(
    "that it cannot read: %s",
    async (content) => {
      const store = openStore();
      const dir = tempDir();
      write(dir, content);
      expect(await refused(applySettings(store, dir, rules("push")))).toMatch(/^invalid: /);
      expect(text(dir)).toBe(content);
      expect(ledgers(store)).toBe(0);
    },
  );

  test("behind a link", async () => {
    const store = openStore();
    const [dir, other] = [tempDir(), tempDir()];
    fs.mkdirSync(path.join(other, ".claude"));
    fs.symlinkSync(path.join(other, ".claude"), path.join(dir, ".claude"), "junction");
    expect(await refused(applySettings(store, dir, rules("push")))).toContain("link");
    expect(fs.existsSync(file(other))).toBe(false);
  });
});

test("everything out: only a file that Acta made and that is empty goes", async () => {
  const store = openStore();
  const [made, added, empty] = [tempDir(), tempDir(), tempDir()];
  write(empty, "{}");
  for (const dir of [made, added, empty]) await applySettings(store, dir, { autoMemoryOff: true, ...rules("commit") });
  write(added, { ...read(added), model: "haiku" });
  expect(await removeSettings(store)).toEqual({ written: 3, kept: 0 });
  expect(fs.existsSync(path.join(made, ".claude"))).toBe(false);
  expect(read(added)).toEqual({ model: "haiku" });
  expect(read(empty)).toEqual({});
  expect(ledgers(store)).toBe(0);
});

test("the form tells the user's own values from Acta's", async () => {
  const store = openStore();
  const dir = tempDir();
  await applySettings(store, dir, rules("push", true));
  expect(await fileState(store, dir)).toMatchObject({ userAttribution: false, userEnv: false });
  const own = tempDir();
  write(own, { attribution: { commit: "Alexandre" }, env: { GIT_TERMINAL_PROMPT: "1" } });
  expect(await fileState(store, own)).toMatchObject({ userAttribution: true, userEnv: true });
});

describe("in line with the store", () => {
  const attached = () => {
    const store = openStore();
    const { onProject, onTopic } = levels(store);
    const dir = path.join(tempDir(), "work");
    fs.mkdirSync(dir);
    const id = addFolder(store, { owner: onProject, path: dir }, "human");
    const set = (mode: CommitMode, { folder = id, asUser = null as boolean | null, onDefault = false } = {}) =>
      setCommitSettings(store, { id: folder, mode, asUser, onDefault }, "human");
    return { store, dir, id, set, onTopic };
  };

  test("a mode is written at the next pass, and Claude Code cannot set one", async () => {
    const { store, dir, id, set } = attached();
    const push = { id, mode: "push", asUser: null, onDefault: false } as const;
    expect(refusal(() => setCommitSettings(store, push, "claude"))).toContain("set by the user");
    set("commit");
    expect(await syncAllFolders(store)).toEqual({ written: 1, kept: 0 });
    expect(await syncAllFolders(store)).toEqual({ written: 0, kept: 0 });
    expect(read(dir)).not.toHaveProperty("attribution");
    setAsUserDefault(store, true);
    await syncAllFolders(store);
    expect(read(dir)).toHaveProperty("attribution");
    set("manual");
    await syncAllFolders(store);
    expect(fs.existsSync(path.join(dir, ".claude"))).toBe(false);
  });

  test("a folder offline keeps its old rules until it is back", async () => {
    const { store, dir, set } = attached();
    set("push", { onDefault: true });
    await syncAllFolders(store);
    // While it is there: Windows cannot resolve a short name of a folder that is gone.
    const at = storedForm(dir);
    fs.renameSync(dir, `${dir}-away`);
    set("manual");
    await syncAllFolders(store);
    expect(chosenRules(store, at)?.rules.mode).toBe("manual");
    expect(writtenRules(store, at)?.mode).toBe("push");
    fs.renameSync(`${dir}-away`, dir);
    expect(await syncAllFolders(store)).toEqual({ written: 1, kept: 0 });
    expect(fs.existsSync(file(dir))).toBe(false);
  });

  test("one path at two levels takes the stricter of each", async () => {
    const { store, dir, set, onTopic } = attached();
    const again = addFolder(store, { owner: onTopic, path: dir }, "human");
    set("push", { asUser: true, onDefault: true });
    set("commit", { folder: again, asUser: false, onDefault: true });
    expect(chosenRules(store, storedForm(dir))?.rules).toEqual({ mode: "commit", as_user: false, on_default: true });
  });

  test("a mode set while the folder was missing is written where it is located", async () => {
    const { store, dir, id, set } = attached();
    fs.rmdirSync(dir);
    set("push");
    expect(await syncAllFolders(store)).toEqual({ written: 0, kept: 0 });
    const found = tempDir();
    setFolderPath(store, { id, path: found }, "human");
    await syncAllFolders(store);
    expect(read(found).permissions.allow).toContain("Bash(git push)");
  });
});
