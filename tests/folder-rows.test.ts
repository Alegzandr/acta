/** What the rows of the working folders need of the disk. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { changedRoot, foldersOnDisk, sameMove } from "../src/core/folder-disk.ts";
import { canonical } from "../src/core/folder-path.ts";
import type { Owner } from "../src/core/model.ts";
import * as folders from "../src/core/store/folders.ts";
import { samePlace } from "../src/shared/path-text.ts";
import { levels, openStore, tempDir } from "./helpers.ts";

function setup() {
  const dir = canonical(tempDir());
  const store = openStore();
  const make = (...names: string[]) => {
    fs.mkdirSync(path.join(dir, ...names), { recursive: true });
    return path.join(dir, ...names);
  };
  const add = (owner: Owner, at: string) => folders.addFolder(store, { owner, path: at }, "human");
  const paths = () =>
    folders
      .allFolders(store)
      .map((f) => path.relative(dir, f.path).replaceAll("\\", "/"))
      .sort();
  return { dir, store, make, add, paths, ...levels(store) };
}

describe("a folder found elsewhere", () => {
  it("tells which part of its path changed", () => {
    expect(changedRoot("/work/acta", "/home/dev/acta")).toEqual({ from: "/work", to: "/home/dev" });
    expect(changedRoot("/work/acta", "/work/acta2")).toEqual({ from: "/work/acta", to: "/work/acta2" });
    expect(changedRoot("C:\\Work\\acta", "D:\\Work\\Acta")).toEqual({ from: "C:", to: "D:" });
    expect(changedRoot("/work/acta", "/work/acta")).toBeNull();
  });

  it("takes along those not found that are at the same new place, and no other", () => {
    const { store, dir, make, add, paths, onProject, onEpic, onTopic, onLoose } = setup();
    const [a, b, here, far] = [make("old", "a"), make("old", "b"), make("old", "here"), make("old", "far")];
    add(onProject, a);
    add(onEpic, b);
    add(onTopic, here);
    add(onLoose, far);
    make("new", "a");
    make("new", "here");
    // One its owner has there already.
    add(onEpic, make("new", "b"));
    for (const gone of [a, b, far]) fs.rmSync(gone, { recursive: true });
    const move = sameMove(store, { old: a, now: path.join(dir, "new", "a") });
    expect(move?.folders.map((f) => path.relative(dir, f.path).replaceAll("\\", "/"))).toEqual(["new/a"]);
    if (move) folders.relocateFolders(store, move, "human");
    expect(paths()).toEqual(["new/a", "new/b", "old/b", "old/far", "old/here"]);
  });
});

describe("the folders of a page", () => {
  it("say what is missing, what git knows, and who else has them", async () => {
    const { store, make, add, onProject, onTopic, onLoose } = setup();
    const repo = make("repo");
    const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, stdio: "pipe" });
    git("init", "-q", "-b", "main");
    fs.writeFileSync(path.join(repo, "a.txt"), "a");
    const gone = make("gone");
    const [inProject, inTopic] = [add(onProject, gone), add(onTopic, repo)];
    add(onLoose, repo);
    fs.rmSync(gone, { recursive: true });
    const seen = await foldersOnDisk(store, { owner: onTopic });
    expect(seen.map(({ id, missing, git, also }) => [id, missing, git?.branch, git?.changed, also])).toEqual([
      [inTopic, false, "main", 1, [onLoose]],
      [inProject, true, undefined, undefined, []],
    ]);
  });
});

it("a place is the same as one that holds it", () => {
  expect(samePlace("/work/acta", "/work/acta/")).toBe(true);
  expect(samePlace("/work", "/work/acta")).toBe(true);
  expect(samePlace("/work/acta", "/work/acta2")).toBe(false);
  expect(samePlace("/work/Acta", "/work/acta")).toBe(false);
  expect(samePlace("C:\\Work\\Acta", "c:/work/acta/src")).toBe(true);
});
