import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import * as actions from "../../src/core/git/actions.ts";
import { leaves, TestRepo } from "./repo.ts";

/** A repository, its bare remote, and a clone of that. */
function remoteAndClone() {
  const r = new TestRepo();
  const bare = path.join(r.tmp, "remote.git");
  r.commit("a.txt", "one\n", "First");
  r.gitIn(r.tmp, "init", "--bare", "-q", "-b", "main", bare);
  r.git("remote", "add", "origin", bare);
  r.git("push", "-q", "-u", "origin", "main");
  r.gitIn(r.tmp, "-c", "core.autocrlf=false", "clone", "-q", bare, "clone");
  const clone = path.join(r.tmp, "clone");
  r.configure(clone);
  const inClone = (...args: string[]) => r.gitIn(clone, ...args);
  const commitInClone = (name: string, text: string) => {
    fs.writeFileSync(path.join(clone, name), text);
    inClone("add", name);
    inClone("commit", "-q", "-m", "Change");
  };
  const push = (name: string, text: string) => {
    r.commit(name, text, "Change");
    r.git("push", "-q");
  };
  const read = (name: string) => fs.readFileSync(path.join(clone, name), "utf8");
  return { r, clone, inClone, commitInClone, push, read };
}

const problem = (name: string) => ({ problem: name });

test("a status counts the changes and takes no lock", async () => {
  const { r, clone, inClone, push } = remoteAndClone();
  expect(await actions.statusSummary(clone)).toEqual({
    ...{ branch: "main", upstream: true, ahead: 0, behind: 0, changed: 0 },
    head: inClone("rev-parse", "--short=7", "HEAD").trim(),
  });
  fs.writeFileSync(path.join(clone, "a.txt"), "two\n");
  fs.writeFileSync(path.join(clone, "new.txt"), "x\n");
  push("b.txt", "b\n");
  // Someone else's lock does not stop a read.
  const lock = path.join(clone, ".git", "index.lock");
  fs.writeFileSync(lock, "");
  expect(await actions.statusSummary(clone)).toMatchObject({ changed: 2, behind: 0 });
  fs.rmSync(lock);
  await actions.fetch(clone);
  expect(await actions.statusSummary(clone)).toMatchObject({ behind: 1 });
  await expect(actions.statusSummary(r.tmp)).rejects.toMatchObject(problem("not_a_repository"));
  await expect(actions.statusSummary(path.join(r.tmp, "no"))).rejects.toMatchObject(problem("not_a_repository"));
});

test("a pull fast-forwards, or stops with nothing changed", async () => {
  const { clone, inClone, commitInClone, push, read } = remoteAndClone();
  expect(await actions.pull(clone)).toBe(0);
  push("a.txt", "remote\n");
  fs.writeFileSync(path.join(clone, "a.txt"), "local\n");
  await expect(actions.pull(clone)).rejects.toMatchObject(problem("local_changes"));
  expect(read("a.txt")).toBe("local\n");
  inClone("checkout", "-q", "--", "a.txt");
  expect(await actions.pull(clone)).toBe(1);
  push("s.txt", "s\n");
  commitInClone("c.txt", "c\n");
  const head = inClone("rev-parse", "HEAD");
  await expect(actions.pull(clone)).rejects.toMatchObject(problem("not_fast_forward"));
  expect(inClone("rev-parse", "HEAD")).toBe(head);
  inClone("switch", "-q", "-c", "solo");
  await expect(actions.pull(clone)).rejects.toMatchObject(problem("no_upstream"));
  inClone("switch", "-q", "--detach");
  await expect(actions.pull(clone)).rejects.toMatchObject(problem("detached"));
});

test("a limit never stops git while it writes files", { timeout: 20_000 }, async () => {
  const { r, clone, inClone, push, read } = remoteAndClone();
  r.git("switch", "-q", "-c", "feature");
  r.git("push", "-q", "-u", "origin", "feature");
  r.commit(".gitattributes", "*.slow filter=slow\n", "Attributes");
  push("a.slow", "one\n");
  await actions.fetch(clone);
  inClone("config", "filter.slow.smudge", "sleep 3; cat");
  const { local } = actions.LIMITS;
  actions.LIMITS.local = 2_000;
  try {
    await actions.switchBranch(clone, "origin/feature", true);
    expect(read("a.slow")).toBe("one\n");
    push("a.slow", "two\n");
    expect(await actions.pull(clone)).toBe(1);
    expect(read("a.slow")).toBe("two\n");
  } finally {
    actions.LIMITS.local = local;
  }
  expect(fs.existsSync(path.join(clone, ".git", "index.lock"))).toBe(false);
});

test("a pull says it when the branch is gone from the remote", async () => {
  const { r, clone } = remoteAndClone();
  r.git("push", "-q", "origin", "main:side");
  r.gitIn(clone, "fetch", "-q");
  await actions.switchBranch(clone, "origin/side", true);
  r.git("push", "-q", "origin", ":side");
  await expect(actions.pull(clone)).rejects.toThrow("no such ref was fetched");
});

test("branches are listed, switched and created", async () => {
  const { r, clone, inClone, push, read } = remoteAndClone();
  r.git("switch", "-q", "-c", "feature");
  r.git("push", "-q", "-u", "origin", "feature");
  push("f.txt", "f\n");
  await actions.fetch(clone);
  expect(await actions.branches(clone)).toEqual({ current: "main", local: ["main"], remote: ["origin/feature"] });
  await actions.switchBranch(clone, "origin/feature", true);
  expect(await actions.branches(clone)).toEqual({ current: "feature", local: ["feature", "main"], remote: [] });
  // A change that git would not carry.
  fs.writeFileSync(path.join(clone, "f.txt"), "edited\n");
  await expect(actions.switchBranch(clone, "main")).rejects.toMatchObject(problem("local_changes"));
  expect((await actions.branches(clone)).current).toBe("feature");
  expect(read("f.txt")).toBe("edited\n");
  inClone("checkout", "-q", "--", "f.txt");
  await expect(actions.switchBranch(clone, "nope")).rejects.toMatchObject(problem("branch_not_found"));
  await expect(actions.switchBranch(clone, "--force")).rejects.toMatchObject(problem("invalid_branch_name"));
  await actions.switchBranch(clone, "main");
  await actions.createBranch(clone, "alexandre/try");
  expect((await actions.branches(clone)).current).toBe("alexandre/try");
  await expect(actions.createBranch(clone, "main")).rejects.toMatchObject(problem("branch_exists"));
  for (const name of ["a..b", "-x", "a b", ""]) {
    await expect(actions.createBranch(clone, name)).rejects.toMatchObject(problem("invalid_branch_name"));
  }
  inClone("worktree", "add", "-q", path.join(r.tmp, "wt"), "feature");
  await expect(actions.switchBranch(clone, "feature")).rejects.toMatchObject(problem("checked_out_elsewhere"));
  expect(await actions.userName(clone)).toBe("Alexandre");
});

test("no hook runs on a switch, a pull or a fetch", async () => {
  const { r, clone, push } = remoteAndClone();
  const hooks = path.join(clone, ".git", "hooks");
  fs.mkdirSync(hooks, { recursive: true });
  for (const hook of ["post-checkout", "post-merge", "reference-transaction", "post-index-change"]) {
    fs.writeFileSync(path.join(hooks, hook), `#!/bin/sh\n${leaves("hook-ran")}\n`, { mode: 0o755 });
  }
  push("b.txt", "b\n");
  await actions.fetch(clone);
  expect(await actions.pull(clone)).toBe(1);
  await actions.createBranch(clone, "other");
  await actions.switchBranch(clone, "main");
  const ran = path.join(clone, "hook-ran");
  expect(fs.existsSync(ran)).toBe(false);
  r.gitIn(clone, "switch", "-q", "other");
  expect(fs.existsSync(ran)).toBe(true);
});

test("a hook of the config does not run either", async () => {
  const { clone, inClone } = remoteAndClone();
  inClone("config", "hook.acta-test.command", leaves("config-hook-ran"));
  inClone("config", "hook.acta-test.event", "post-checkout");
  await actions.createBranch(clone, "side");
  await actions.switchBranch(clone, "main");
  expect(fs.existsSync(path.join(clone, "config-hook-ran"))).toBe(false);
});

test("tracked files and aliases", async () => {
  const { clone, inClone } = remoteAndClone();
  inClone("config", "core.fsmonitor", leaves("monitor-ran"));
  expect(await actions.isTracked(clone, "a.txt")).toBe(true);
  expect(await actions.isTracked(clone, ".claude/settings.local.json")).toBe(false);
  inClone("config", "alias.ci", "commit");
  expect(await actions.alias(clone, "ci")).toBe("commit");
  expect(await actions.alias(clone, "nope")).toBeNull();
  expect(fs.existsSync(path.join(clone, "monitor-ran"))).toBe(false);
});

test("what git prints is read", () => {
  expect(actions.parseSummary("# branch.oid abc\n# branch.head (detached)\n1 .M N... a\n? b\n")).toMatchObject({
    ...{ branch: null, changed: 2, upstream: false },
  });
  const summary = "# branch.head main\n# branch.upstream origin/main\n# branch.ab +3 -2\n";
  expect(actions.parseSummary(summary)).toMatchObject({ ahead: 3, behind: 2, upstream: true });
  const refs = ["  refs/heads/b", "* refs/heads/a", "  refs/remotes/origin/HEAD", "  refs/remotes/origin/a"];
  expect(actions.parseBranches([...refs, "  refs/remotes/up/c", ""].join("\n"))).toEqual({
    ...{ current: "a", local: ["a", "b"], remote: ["up/c"] },
  });
});
