import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "vitest";
import { inspect, isLinkedWorktree, onDefaultBranch } from "../../src/core/git/info.ts";
import { logPage, refs } from "../../src/core/git/log.ts";
import * as git from "../../src/core/git/repo.ts";
import { classify, environment, programsOff } from "../../src/core/git/run.ts";
import { tempDir } from "../helpers.ts";
import { leaves, TestRepo, untouched } from "./repo.ts";

const lines = (n: number, name = "line") => Array.from({ length: n }, (_, i) => `${name} ${i + 1}\n`).join("");

test("a rename and a merge: their files and diffs", async () => {
  const r = new TestRepo();
  r.commit("src/old.rs", lines(20), "Add");
  r.git("mv", "src/old.rs", "src/new.rs");
  r.write("src/new.rs", lines(20).replace("line 10\n", "line ten\n"));
  r.git("add", "-A");
  r.git("commit", "-q", "-m", "Rename");
  const repo = await git.openRepo(path.join(r.dir, "src"));
  expect(repo).toMatchObject({ root: r.dir, prefix: "src" });
  const { id, files } = await untouched(r.dir, () => git.commitDetails(repo, r.head()));
  const file = { path: "src/new.rs", from: "src/old.rs", kind: "R" as const, stats: { added: 1, removed: 1 } };
  expect(files).toEqual([file]);
  const diff = await untouched(r.dir, () => git.commitDiff(repo, id, file));
  expect(diff).toMatchObject({ added: 1, removed: 1, binary: false, truncated: false });
  expect(diff.hunks).toHaveLength(1);
  expect(diff.hunks[0]?.lines.filter(({ kind }) => kind !== "context")).toEqual([
    { kind: "removed", before: 10, text: "line 10" },
    { kind: "added", after: 10, text: "line ten" },
  ]);

  r.git("switch", "-q", "-c", "side");
  r.commit("side.txt", "s\n", "Side");
  r.git("switch", "-q", "main");
  r.commit("main.txt", "m\n", "Main");
  r.git("merge", "-q", "--no-ff", "-m", "Merge", "side");
  const merge = await git.commitDetails(repo, r.head());
  expect(merge.parents).toHaveLength(2);
  expect(merge.files).toEqual([{ path: "side.txt", kind: "A", stats: { added: 1, removed: 0 } }]);
  expect((await git.commitDiff(repo, merge.id, merge.files[0] as git.ChangedFile)).added).toBe(1);
});

test("binary files, their sizes and versions", async () => {
  const r = new TestRepo();
  const versions = [Buffer.from([0, 1, 2]), Buffer.from([0, 3, 4, 5, 6])] as const;
  const first = r.commit("logo.bin", versions[0], "Logo");
  const second = r.commit("logo.bin", versions[1], "Bigger logo");
  const repo = await git.openRepo(r.dir);
  const { files } = await git.commitDetails(repo, second);
  expect(files).toEqual([{ path: "logo.bin", kind: "M" }]);
  expect(await git.commitDiff(repo, second, files[0] as git.ChangedFile)).toMatchObject({
    ...{ binary: true, hunks: [], sizes: { before: 3, after: 5 } },
  });
  expect(await git.commitDiff(repo, first, { path: "logo.bin", kind: "A" })).toMatchObject({
    sizes: { before: null, after: 3 },
  });
  expect(await git.blob(repo, first, "logo.bin")).toEqual(versions[0]);
  expect(await git.blob(repo, second, "logo.bin")).toEqual(versions[1]);
  await expect(git.blob(repo, first, "missing.bin")).rejects.toThrow();
});

test("a diff is cut at 5,000 lines", async () => {
  const r = new TestRepo();
  r.commit("big.txt", "start\n", "Start");
  const id = r.commit("big.txt", `start\n${lines(6_000)}`, "Grow");
  const repo = await git.openRepo(r.dir);
  const { files } = await git.commitDetails(repo, id);
  expect(files[0]?.stats).toEqual({ added: 6_000, removed: 0 });
  const diff = await git.commitDiff(repo, id, files[0] as git.ChangedFile);
  expect(diff.truncated).toBe(true);
  expect(diff.hunks.flatMap((hunk) => hunk.lines)).toHaveLength(git.DIFF_LINES);
});

test("every kind of status, and the files not committed", async () => {
  const r = new TestRepo();
  r.commit("mod.txt", "1\n", "Base");
  r.commit("del.txt", "1\n", "Del");
  r.commit("ren.txt", "a\nb\nc\nd\n", "Ren");
  r.commit("conflict.txt", "base\n", "Conflict base");
  r.git("switch", "-q", "-c", "other");
  r.commit("conflict.txt", "other\n", "Other side");
  r.git("switch", "-q", "main");
  r.commit("conflict.txt", "main\n", "Main side");
  expect(r.tryGit(r.dir, ["merge", "-q", "other"]).status).not.toBe(0);
  r.write("mod.txt", "2\n");
  fs.rmSync(path.join(r.dir, "del.txt"));
  r.git("mv", "ren.txt", "renamed.txt");
  r.write("added.txt", "new\n");
  r.git("add", "added.txt");
  r.write("untracked é.txt", "u\n");
  r.write("newdir/inner.txt", "u\n");
  const repo = await git.openRepo(r.dir);
  const status = await untouched(r.dir, () => git.status(repo));
  expect(status.entries.toSorted((a, b) => (a.path < b.path ? -1 : 1))).toEqual([
    { path: "added.txt", mark: "A" },
    { path: "conflict.txt", mark: "C" },
    { path: "del.txt", mark: "D" },
    { path: "mod.txt", mark: "M" },
    { path: "newdir", mark: "U", isDir: true },
    { path: "renamed.txt", mark: "R", from: "ren.txt" },
    { path: "untracked é.txt", mark: "U" },
  ]);
  const files = await untouched(r.dir, () => git.uncommittedFiles(repo));
  const mod = files.find((file) => file.path === "mod.txt") as git.ChangedFile;
  expect(mod).toEqual({ path: "mod.txt", kind: "M", stats: { added: 1, removed: 1 } });
  expect(files).toContainEqual({ path: "untracked é.txt", kind: "A" });
  expect(files).toContainEqual({ path: "newdir", kind: "A", isDir: true });
  expect(await untouched(r.dir, () => git.worktreeDiff(repo, mod))).toMatchObject({ added: 1, removed: 1 });
  expect(await git.worktreeChange(repo, "renamed.txt")).toMatchObject({ kind: "R", from: "ren.txt" });
  expect(await git.worktreeChange(repo, "nothing.txt")).toBeNull();
  expect(await git.isUntracked(repo, "untracked é.txt")).toBe(true);
  expect(await git.isUntracked(repo, "mod.txt")).toBe(false);
});

test("before the first commit everything is new", async () => {
  const r = new TestRepo();
  r.write("first.txt", "1\n");
  const repo = await git.openRepo(r.dir);
  expect(await git.status(repo)).toEqual({
    ...{ head: null, branch: "main", entries: [{ path: "first.txt", mark: "U" }] },
  });
  expect(await git.uncommittedFiles(repo)).toEqual([{ path: "first.txt", kind: "A" }]);
});

test("a linked worktree reads like its main checkout", async () => {
  const r = new TestRepo();
  r.commit(".gitignore", "target/\n", "Ignore target");
  fs.writeFileSync(path.join(r.dir, ".git", "info", "exclude"), "secret.txt\n");
  const worktree = path.join(r.tmp, "wt");
  r.git("worktree", "add", "-q", "-b", "wt-branch", worktree);
  for (const name of ["secret.txt", "note.txt"]) fs.writeFileSync(path.join(worktree, name), "x");
  const repo = await git.openRepo(worktree);
  expect(isLinkedWorktree(repo.info)).toBe(true);
  expect(repo.info.mainRoot).toBe(r.dir);
  expect((await refs(repo)).branch).toBe("wt-branch");
  const { entries } = await untouched(worktree, () => git.status(repo));
  expect(entries).toEqual([{ path: "note.txt", mark: "U" }]);
});

test("a blobless clone never downloads for a read", async () => {
  const r = new TestRepo();
  r.commit("a.txt", "one\n", "One");
  r.commit("a.txt", "two\n", "Two");
  r.commit("b.txt", "b\n", "Three");
  r.git("config", "uploadpack.allowFilter", "true");
  r.git("config", "uploadpack.allowAnySHA1InWant", "true");
  r.gitIn(r.tmp, "clone", "-q", "--filter=blob:none", pathToFileURL(r.dir).href, "partial");
  const clone = path.join(r.tmp, "partial");
  const packs = () =>
    fs.readdirSync(path.join(clone, ".git", "objects", "pack")).filter((name) => name.endsWith(".pack")).length;
  const before = packs();
  const repo = await git.openRepo(clone);
  const { commits } = await logPage(repo, {});
  const [, two, one] = commits.map(({ id }) => id);
  const missing = { problem: "not_downloaded" };
  await expect(git.commitDiff(repo, two ?? "", { path: "a.txt", kind: "M" })).rejects.toMatchObject(missing);
  await expect(git.blob(repo, one ?? "", "a.txt")).rejects.toMatchObject(missing);
  expect(packs()).toBe(before);
});

test("a type change reads as two parts, without header lines", async () => {
  const r = new TestRepo();
  r.commit("f", lines(5), "File");
  // In the index only: a link needs a privilege on Windows.
  fs.writeFileSync(path.join(r.tmp, "target"), "elsewhere/f");
  const blob = r.git("hash-object", "-w", path.join(r.tmp, "target")).trim();
  r.git("update-index", "--cacheinfo", `120000,${blob},f`);
  r.git("commit", "-q", "-m", "Link");
  const repo = await git.openRepo(r.dir);
  const { id, files } = await git.commitDetails(repo, r.head());
  expect(files.map(({ kind }) => kind)).toEqual(["M"]);
  const diff = await git.commitDiff(repo, id, files[0] as git.ChangedFile);
  expect(diff).toMatchObject({ added: 1, removed: 5 });
  expect(diff.hunks).toHaveLength(2);
  const texts = diff.hunks.flatMap((hunk) => hunk.lines.map(({ text }) => text));
  expect(texts).toEqual([...lines(5).trim().split("\n"), "elsewhere/f"]);
});

test("a changed mode is told, a pure one has no lines", () => {
  const diff = git.parseDiff("diff --git a/x b/x\nold mode 100644\nnew mode 100755\n");
  expect(diff).toMatchObject({ hunks: [], modes: { before: "100644", after: "100755" } });
});

test("a new file reads as added lines", () => {
  expect(git.addedDiff("\ufeffu\r\nv", false)).toMatchObject({
    ...{ added: 2, removed: 0, truncated: false },
    hunks: [
      {
        header: "@@ -0,0 +1,2 @@",
        lines: [
          { kind: "added", after: 1, text: "u" },
          { kind: "added", after: 2, text: "v" },
        ],
      },
    ],
  });
  expect(git.addedDiff("", false).hunks).toEqual([]);
  expect(git.addedDiff("whole\nhal", true)).toMatchObject({ added: 1, truncated: true });
});

test("no program that the repository names ever runs", async () => {
  const r = new TestRepo();
  r.commit(".gitattributes", "*.txt diff=evil filter=evil=1\n*.bin filter=lfs\n", "Attributes");
  r.commit("a.txt", "one\n", "One");
  r.commit("a.txt", "two\n", "Two");
  const settings = {
    "diff.external": `sh -c '${leaves("ext-ran")}'`,
    "diff.evil.textconv": `sh -c '${leaves("conv-ran")}; cat "$0"'`,
    "filter.evil=1.clean": `sh -c '${leaves("clean-ran")}; cat'`,
    "filter.evil=1.required": "true",
    "filter.lfs.clean": `sh -c '${leaves("lfs-ran")}; cat'`,
    "core.fsmonitor": leaves("monitor-ran"),
    "core.pager": `sh -c '${leaves("pager-ran")}'`,
    "gpg.program": "acta-no-such-gpg",
    "log.showSignature": "true",
  };
  for (const [key, value] of Object.entries(settings)) r.git("config", key, value);
  const hooks = path.join(r.dir, ".git", "hooks");
  fs.mkdirSync(hooks, { recursive: true });
  for (const hook of ["post-index-change", "reference-transaction", "fsmonitor-watchman"]) {
    fs.writeFileSync(path.join(hooks, hook), `#!/bin/sh\n${leaves("hook-ran")}\n`, { mode: 0o755 });
  }
  r.write("a.txt", "three\n");
  r.write("b.bin", "x\n");
  const repo = await git.openRepo(r.dir);
  await untouched(r.dir, async () => {
    await logPage(repo, {});
    await refs(repo);
    await git.status(repo);
    const { id, files } = await git.commitDetails(repo, r.head());
    expect(await git.commitDiff(repo, id, files[0] as git.ChangedFile)).toMatchObject({ added: 1, removed: 1 });
    const [file] = await git.uncommittedFiles(repo);
    expect(await git.worktreeDiff(repo, file as git.ChangedFile)).toMatchObject({ added: 1 });
  });
  const ran = () => fs.readdirSync(r.dir).filter((name) => name.endsWith("-ran"));
  expect(ran()).toEqual([]);
  // A plain git, as a user's would, runs them: the test is real. On CI only, as
  // a cloud session's own git is wrapped and runs none of them either.
  if (!process.env.CI) return;
  r.tryGit(r.dir, ["status"]);
  // Its answer, that nothing changed, would keep the others from running.
  r.git("config", "--unset", "core.fsmonitor");
  // Both hand over a file through the smudge filter, and there is none.
  r.git("config", "--unset", "filter.evil=1.required");
  r.tryGit(r.dir, ["diff", "HEAD"]);
  r.git("config", "--unset", "diff.external");
  const { stdout, stderr } = r.tryGit(r.dir, ["diff", "HEAD"]);
  expect(ran(), `${r.git("version")}${stdout}${stderr}`).toEqual(
    expect.arrayContaining(["clean-ran", "conv-ran", "ext-ran", "monitor-ran"]),
  );
});

test("a submodule is not entered: its config could name a program too", async () => {
  const inner = new TestRepo();
  inner.commit("i.txt", "1\n", "Inner");
  const r = new TestRepo();
  r.commit("a.txt", "1\n", "One");
  r.git("-c", "protocol.file.allow=always", "submodule", "add", "-q", pathToFileURL(inner.dir).href, "sub");
  r.git("commit", "-q", "-m", "Submodule");
  const sub = path.join(r.dir, "sub");
  r.gitIn(sub, "config", "core.fsmonitor", leaves("monitor-ran"));
  fs.writeFileSync(path.join(sub, "i.txt"), "2\n");
  expect((await git.status(await git.openRepo(r.dir))).entries).toEqual([]);
  expect(fs.existsSync(path.join(sub, "monitor-ran"))).toBe(false);

  // Its commit moved, and the config asks for its own diff.
  r.gitIn(sub, "config", "--unset", "core.fsmonitor");
  inner.configure(sub);
  r.gitIn(sub, "commit", "-qam", "Two");
  r.gitIn(sub, "config", "diff.external", leaves("ext-ran"));
  r.git("config", "diff.submodule", "diff");
  const repo = await git.openRepo(r.dir);
  const change = await git.worktreeChange(repo, "sub");
  expect(change).toMatchObject({ path: "sub", kind: "M" });
  const { hunks } = await git.worktreeDiff(repo, change as git.ChangedFile);
  expect(hunks[0]?.lines.map(({ text }) => text.split(" ")[0])).toEqual(["Subproject", "Subproject"]);
  expect([fs.existsSync(path.join(sub, "ext-ran")), r.has("ext-ran")]).toEqual([false, false]);
});

test("Git LFS runs none of the programs that the repository adds to it", async () => {
  const r = new TestRepo();
  const off = async (dir: string) => Object.values(await programsOff(dir, { limit: 5_000 }));
  r.git("config", "filter.lfs.clean", "git-lfs clean -- %f");
  expect(await off(r.dir)).not.toContain("filter.lfs.clean");
  r.git("config", "lfs.extension.evil.clean", "evil");
  expect(await off(r.dir)).toContain("filter.lfs.clean");
  // Also when the filter is the user's.
  r.git("config", "--unset", "filter.lfs.clean");
  expect(await off(r.dir)).toContain("filter.lfs.clean");
});

test("a filter whose name cannot be turned off stops the read", async () => {
  const r = new TestRepo();
  r.write(".gitattributes", Buffer.from("*.txt filter=\xff\n", "latin1"));
  r.write("a.txt", "one\n");
  fs.appendFileSync(
    path.join(r.dir, ".git", "config"),
    Buffer.from(`[filter "\xff"]\n\tclean = ${leaves("clean-ran")}\n`, "latin1"),
  );
  await expect(git.status(await git.openRepo(r.dir))).rejects.toMatchObject({ code: "git" });
  expect(r.has("clean-ran")).toBe(false);
});

test("a repository does not move the reads to another folder", async () => {
  const r = new TestRepo();
  r.commit("a.txt", "one\n", "One");
  const other = path.join(r.tmp, "other");
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, "secret.txt"), "Alexandre");
  r.git("config", "core.worktree", other);
  expect((await git.status(await git.openRepo(r.dir))).entries).toEqual([]);
});

test("a .git file that leads to another computer is not followed", async () => {
  const dir = fs.realpathSync(tempDir());
  if (process.platform !== "win32") {
    fs.symlinkSync("/net/acta-host", path.join(dir, "far"));
    fs.writeFileSync(path.join(dir, ".git"), "gitdir: far/.git\n");
    expect(await inspect(dir)).toBeNull();
  }
  // On Unix two slashes are one, and on Windows `/net` is a folder of the drive.
  const target = process.platform === "win32" ? "//acta-host/share/.git" : "/net/acta-host/repo/.git";
  fs.writeFileSync(path.join(dir, ".git"), `gitdir: ${target}\n`);
  expect(await inspect(dir)).toBeNull();
});

test("a commit id is at least 7 digits, a path is relative", async () => {
  const r = new TestRepo();
  const id = r.commit("a.txt", "1\n", "One");
  const repo = await git.openRepo(r.dir);
  await expect(git.commitDetails(repo, id.slice(0, 6))).rejects.toMatchObject({ code: "invalid" });
  expect((await git.commitDetails(repo, id.slice(0, 7))).id).toBe(id);
  await expect(git.commitDetails(repo, "--output=x")).rejects.toMatchObject({ code: "invalid" });
  for (const file of ["", "/etc/passwd", "a\0b"]) {
    await expect(git.blob(repo, id, file)).rejects.toMatchObject({ code: "invalid" });
  }
});

test("no git and no repository are told apart", async () => {
  const r = new TestRepo();
  const none = await git.openRepo(r.dir, path.join(r.tmp, "acta-no-such-git"));
  await expect(git.status(none)).rejects.toMatchObject({ problem: "no_git" });
  await expect(git.openRepo(r.tmp)).rejects.toMatchObject({ problem: "not_a_repository" });
});

test.skipIf(process.platform === "win32")("a git that hangs is killed with its children at the limit", async () => {
  const r = new TestRepo();
  const slow = path.join(r.tmp, "slow-git");
  fs.writeFileSync(slow, `#!/bin/sh\nsleep 30 &\necho $! > '${r.tmp}/child'\nwait\n`, { mode: 0o755 });
  const start = Date.now();
  await expect(git.status(await git.openRepo(r.dir, slow))).rejects.toMatchObject({ problem: "timed_out" });
  expect(Date.now() - start).toBeLessThan(4_000);
  const child = Number(fs.readFileSync(path.join(r.tmp, "child"), "utf8"));
  await expect
    .poll(() => {
      // A zombie is dead too.
      const state = fs.existsSync(`/proc/${child}/stat`) && fs.readFileSync(`/proc/${child}/stat`, "utf8");
      return !state || state.includes(") Z ");
    })
    .toBe(true);
});

test("the environment of a git process around Acta is not passed on", () => {
  const env = environment({
    ...{ PATH: "/bin", GIT_DIR: "/x", GIT_CONFIG_PARAMETERS: "'a=b'", GIT_EXTERNAL_DIFF: "evil" },
    ...{ GIT_SSL_CAINFO: "/ca", LANGUAGE: "fr" },
  });
  expect(env).toEqual({
    ...{ PATH: "/bin", GIT_SSL_CAINFO: "/ca", LANGUAGE: "C", LC_ALL: "C" },
    ...{ GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" },
  });
});

test("an odd message of git is kept", () => {
  expect(classify("hint: x\nfatal: something odd\n")).toMatchObject({
    ...{ problem: "other", message: "fatal: something odd" },
  });
});

// ---- git's own files ----

function layout(files: Record<string, string>): string {
  const root = fs.realpathSync(tempDir());
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  return root;
}

test("the default branch is origin's, then main, then master", async () => {
  const root = layout({ ".git/HEAD": "ref: refs/heads/topic\n" });
  const put = (name: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  };
  expect((await inspect(root))?.defaultBranch).toBeNull();
  put(".git/packed-refs", "# pack-refs with: peeled\n0123 refs/heads/master\n");
  expect((await inspect(root))?.defaultBranch).toBe("master");
  put(".git/refs/heads/main", "0123\n");
  const main = await inspect(root);
  expect(main?.defaultBranch).toBe("main");
  expect(main && onDefaultBranch(main)).toBe(false);
  put(".git/refs/remotes/origin/HEAD", "ref: refs/remotes/origin/topic\n");
  const topic = await inspect(root);
  expect(topic?.defaultBranch).toBe("topic");
  expect(topic && onDefaultBranch(topic)).toBe(true);
});

test("a reftable HEAD is not known, a detached one has no branch, the upstream is read", async () => {
  const config = '[core]\n\tbare = false\n[branch "feature"]\n\tMerge = refs/heads/main\n[branch "x"]\n\tmerge = y\n';
  const at = (head: string) => inspect(layout({ ".git/HEAD": `${head}\n`, ".git/config": config }));
  expect(await at("ref: refs/heads/.invalid")).toMatchObject({ headKnown: false, branch: null });
  expect(await at("0123abcd")).toMatchObject({ headKnown: true, branch: null });
  expect(await at("ref: refs/heads/feature")).toMatchObject({ branch: "feature", upstreamBranch: "main" });
});
