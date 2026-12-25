/** What the page asks of linked folders, by their records. */
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { onDisk } from "../src/core/on-disk.ts";
import { addFolder } from "../src/core/store/folders.ts";
import { createProject } from "../src/core/store/records.ts";
import { TestRepo } from "./git/repo.ts";
import { openStore, refused, tempDir } from "./helpers.ts";

function linked(dir: string) {
  const store = openStore();
  const id = createProject(store, { title: "Alexandre’s project" }, "human");
  return { store, folder: addFolder(store, { owner: { level: "project", id }, path: dir }, "human") };
}

function linkedTo(store: ReturnType<typeof openStore>, dir: string): number {
  return addFolder(store, { owner: { level: "project", id: 1 }, path: dir }, "human");
}

function inSubfolder() {
  const repo = new TestRepo();
  repo.write("app/a.ts", "one\n");
  repo.write("lib/b.ts", "one\n");
  repo.git("add", ".");
  repo.git("commit", "-qm", "Start");
  return { repo, ...linked(path.join(repo.dir, "app")) };
}

test("folders are listed together, and those that did not change say only so", async () => {
  const dir = fs.realpathSync(tempDir());
  fs.mkdirSync(path.join(dir, "src"));
  fs.writeFileSync(path.join(dir, "src", "a.ts"), "");
  const { store, folder } = linked(dir);
  const [root, src, gone] = await onDisk["files.list"](store, {
    folder,
    ignored: false,
    dirs: [{ path: "" }, { path: "src" }, { path: "gone" }],
  });
  expect(root).toMatchObject({ entries: [{ name: "src", kind: "dir" }] });
  expect(gone).toEqual({ problem: "ENOENT" });
  const stamp = src && "stamp" in src ? src.stamp : "";
  const again = () => onDisk["files.list"](store, { folder, ignored: false, dirs: [{ path: "src", stamp }] });
  expect(await again()).toEqual([{ stamp }]);
  fs.writeFileSync(path.join(dir, "src", "b.ts"), "");
  expect(await again()).toMatchObject([{ entries: [{ name: "a.ts" }, { name: "b.ts" }] }]);
});

test("nothing outside the linked folder is reached by its record", async () => {
  const dir = fs.realpathSync(tempDir());
  fs.mkdirSync(path.join(dir, "linked"));
  fs.writeFileSync(path.join(dir, "secret.txt"), "Alexandre");
  const { store, folder } = linked(path.join(dir, "linked"));
  for (const file of ["../secret.txt", "a/../../secret.txt"]) {
    expect(await refused(onDisk["files.view"](store, { folder, path: file })), file).toMatch(/^(disk|invalid)/);
    expect(await refused(onDisk["files.text"](store, { folder, path: file, max: 100 })), file).toMatch(/^(disk|inv)/);
  }
  expect(await refused(Promise.resolve().then(() => onDisk["files.view"](store, { folder: 999, path: "a" })))).toMatch(
    /^not_found/,
  );
});

test("the history of a folder that is gone says so, not that it is no repository", async () => {
  const dir = path.join(fs.realpathSync(tempDir()), "gone");
  fs.mkdirSync(dir);
  const { store, folder } = linked(dir);
  const log = () => onDisk["git.log"](store, { folder, query: {} });
  const problem = (problem: string) => ({ data: { problem } });
  await expect(log()).rejects.toMatchObject(problem("not_a_repository"));
  fs.rmdirSync(dir);
  await expect(log()).rejects.toMatchObject(problem("ENOENT"));
  await expect(onDisk["git.state"](store, { folder })).rejects.toMatchObject(problem("ENOENT"));
});

test("marks and changes are named from the folder, history from the repository", async () => {
  const { repo, store, folder } = inSubfolder();
  repo.write("app/a.ts", "two\n");
  repo.write("app/new.ts", "new\n");
  repo.write("lib/b.ts", "two\n");
  expect(await onDisk["git.marks"](store, { folder })).toEqual({ "a.ts": { mark: "M" }, "new.ts": { mark: "U" } });
  const change = await onDisk["git.change"](store, { folder, path: "a.ts" });
  expect(change).toMatchObject({ path: "app/a.ts", kind: "M" });
  expect(await onDisk["git.state"](store, { folder })).toMatchObject({ prefix: "app", changed: 3 });

  const diff = (file: string, kind: "M" | "A") =>
    onDisk["git.diff"](store, { folder, commit: null, file: { path: file, kind } });
  expect(await diff("app/a.ts", "M")).toMatchObject({ inFolder: "a.ts", added: 1, removed: 1 });
  expect(await diff("app/new.ts", "A")).toMatchObject({ inFolder: "new.ts", added: 1, removed: 0 });
  expect(await diff("lib/b.ts", "M")).toMatchObject({ inFolder: null, added: 1 });
});

test("a folder without a repository has no marks, and its history says why", async () => {
  const { store, folder } = linked(fs.realpathSync(tempDir()));
  expect(await onDisk["git.marks"](store, { folder })).toBeNull();
  expect(await refused(onDisk["git.log"](store, { folder, query: {} }))).toBe("git: not a git repository");
});

test("a commit named by its hash comes first, once", async () => {
  const { repo, store, folder } = inSubfolder();
  const first = repo.git("rev-parse", "HEAD").trim();
  repo.git("commit", "-q", "--allow-empty", "-m", `Follow ${first.slice(0, 7)}`);
  const { commits } = await onDisk["git.log"](store, { folder, query: { text: first.slice(0, 7) } });
  expect(commits.map(({ subject }) => subject)).toEqual(["Start", `Follow ${first.slice(0, 7)}`]);
});

test("a new file is read before the first commit, and a binary one by its size", async () => {
  const repo = new TestRepo();
  repo.write("a.txt", "Alexandre\n");
  repo.write("b.bin", Buffer.from([0, 1, 2, 3]));
  const { store, folder } = linked(repo.dir);
  const diff = (file: string) => onDisk["git.diff"](store, { folder, commit: null, file: { path: file, kind: "A" } });
  expect(await diff("a.txt")).toMatchObject({ added: 1, hunks: [{ lines: [{ kind: "added", text: "Alexandre" }] }] });
  expect(await diff("b.bin")).toMatchObject({ binary: true, sizes: { before: null, after: 4 } });
});

const PNG = (width: number, height: number) => {
  const head = Buffer.alloc(33);
  head.write("\x89PNG\r\n\x1a\n", 0, "latin1");
  head.write("IHDR", 12, "latin1");
  head.writeUInt32BE(width, 16);
  head.writeUInt32BE(height, 20);
  return head;
};

test("both versions of an image are read, from git and from the disk", async () => {
  const repo = new TestRepo();
  repo.commit("logo.png", PNG(10, 20), "Logo");
  const second = repo.commit("logo.png", PNG(30, 40), "Larger logo");
  repo.write("logo.png", PNG(50, 60));
  repo.write("new.png", PNG(1, 1));
  repo.write("huge.png", PNG(30_000, 30_000));
  repo.write("not.png", Buffer.from([0, 1, 2, 3]));
  const { store, folder } = linked(repo.dir);
  const images = (commit: string | null, path: string, kind: "M" | "A" | "D" = "M") =>
    onDisk["git.images"](store, { folder, commit, file: { path, kind } });
  expect(await images(second, "logo.png")).toMatchObject({
    ...{ before: { type: "image/png", width: 10, bytes: PNG(10, 20) }, after: { width: 30, size: 33 } },
  });
  expect(await images(null, "logo.png")).toMatchObject({ before: { width: 30 }, after: { width: 50 } });
  expect(await images(null, "logo.png", "D")).toMatchObject({ before: { width: 30 }, after: null });
  expect(await images(null, "new.png", "A")).toMatchObject({ before: null, after: { width: 1 } });
  expect(await images(null, "huge.png", "A")).toEqual({ before: null, after: { size: 33, problem: "too_large" } });
  expect(await images(null, "not.png", "A")).toBeNull();
  expect(await refused(images(null, "../secret.png", "A"))).toMatch(/^(disk|invalid)/);
  expect(
    await onDisk["git.diff"](store, { folder, commit: null, file: { path: "logo.png", kind: "M" } }),
  ).toMatchObject({ binary: true, sizes: { before: 33, after: 33 } });
});

test("a whole untracked folder is marked as one, and a file is told from what is not there", async () => {
  const { repo, store, folder } = inSubfolder();
  repo.write("app/new/a.ts", "new\n");
  expect(await onDisk["git.marks"](store, { folder })).toEqual({ new: { mark: "U", isDir: true } });
  const exists = (path: string) => onDisk["files.exists"](store, { folder, path });
  expect(await exists("new/a.ts")).toBe(true);
  for (const path of ["new", "gone.ts", "../lib/none.ts"]) expect(await exists(path), path).toBe(false);
});

test("the files texts name are told apart from what only looks like one", async () => {
  const dir = fs.realpathSync(tempDir());
  for (const sub of ["app/src", "docs"]) fs.mkdirSync(path.join(dir, sub), { recursive: true });
  for (const file of ["app/src/a.ts", "app/both.md", "docs/both.md", "docs/plan.md", "secret.txt"]) {
    fs.writeFileSync(path.join(dir, file), "");
  }
  const { store, folder } = linked(path.join(dir, "app"));
  const docs = linkedTo(store, path.join(dir, "docs"));
  const paths = ["src/a.ts", "./src/a.ts", "src", "src/b.ts", "../secret.txt", "both.md", "plan.md", "__proto__"];
  expect(await onDisk["files.named"](store, { folders: [folder, docs], paths })).toEqual({
    "src/a.ts": { folder, path: "src/a.ts" },
    "./src/a.ts": { folder, path: "src/a.ts" },
    "both.md": { folder, path: "both.md" },
    "plan.md": { folder: docs, path: "plan.md" },
  });
});

test("both versions of a changed text are read, and only those asked for", async () => {
  const { repo, store, folder } = inSubfolder();
  const file = { path: "app/a.ts", kind: "M" as const, isDir: false };
  repo.write("app/a.ts", "two\n");
  const ask = (more: object) =>
    onDisk["git.texts"](store, { folder, commit: null, file: file as never, before: true, after: true, ...more });
  expect(await ask({})).toEqual({ before: "one\n", after: "two\n" });
  expect(await ask({ before: false })).toEqual({ before: null, after: "two\n" });
  repo.git("commit", "-qam", "Change");
  const commit = repo.git("rev-parse", "HEAD").trim();
  expect(await ask({ commit })).toEqual({ before: "one\n", after: "two\n" });
  repo.write("app/a.ts", "x".repeat(1024 * 1024 + 1));
  expect(await ask({})).toEqual({ before: "two\n", after: null });
});
