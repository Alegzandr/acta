/** What Acta hands to the system: never a program, never something out of the linked folder. */
import fs from "node:fs";
import path from "node:path";
import { beforeEach, expect, test, vi } from "vitest";
import { addFolder } from "../src/core/store/folders.ts";
import { createProject } from "../src/core/store/records.ts";
import { openFile, showFile } from "../src/main/open-file.ts";
import { openStore, tempDir } from "./helpers.ts";

const shell = vi.hoisted(() => ({ openPath: vi.fn(async () => ""), showItemInFolder: vi.fn() }));
vi.mock("electron", () => ({ shell }));
beforeEach(() => vi.clearAllMocks());

function linked() {
  const dir = fs.realpathSync.native(tempDir());
  const root = path.join(dir, "linked");
  fs.mkdirSync(path.join(root, "docs"), { recursive: true });
  fs.writeFileSync(path.join(root, "docs", "a.txt"), "Alexandre");
  fs.writeFileSync(path.join(dir, "secret.txt"), "Alexandre");
  const store = openStore();
  const id = createProject(store, { title: "Alexandre’s project" }, "human");
  return { dir, root, store, folder: addFolder(store, { owner: { level: "project", id }, path: root }, "human") };
}

test("a file opens, a program and what is outside do not", async () => {
  const { root, store, folder } = linked();
  const program = process.platform === "win32" ? "run.bat" : "run.sh";
  fs.writeFileSync(path.join(root, program), "", { mode: 0o755 });
  expect(await openFile(store, folder, "docs/a.txt")).toBe(true);
  expect(shell.openPath.mock.calls).toEqual([[path.join(root, "docs", "a.txt")]]);
  for (const file of [program, "docs", "../secret.txt", "gone.txt", 3, null]) {
    expect(await openFile(store, folder, file), String(file)).toBe(false);
  }
  expect(await openFile(store, 999, "docs/a.txt")).toBe(false);
  expect(shell.openPath).toHaveBeenCalledTimes(1);
});

test("a file is shown in its folder, never one outside", async () => {
  const { dir, root, store, folder } = linked();
  await showFile(store, folder, "docs/a.txt");
  expect(shell.showItemInFolder.mock.calls).toEqual([[path.join(root, "docs", "a.txt")]]);
  if (process.platform !== "win32") fs.symlinkSync(dir, path.join(root, "out"));
  for (const file of ["../secret.txt", "docs/../../secret.txt", "out/secret.txt", "..", "docs/..", "a\0b", "", null]) {
    await showFile(store, folder, file);
  }
  await showFile(store, 999, "docs/a.txt");
  expect(shell.showItemInFolder).toHaveBeenCalledTimes(1);
});
