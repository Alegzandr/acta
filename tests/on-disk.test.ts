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
