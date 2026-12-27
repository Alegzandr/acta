import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { folders } from "../src/core/store/folders.ts";
import { createProject } from "../src/core/store/records.ts";
import { moveToTrash } from "../src/core/store/trash.ts";
import { makeBaseFolder } from "../src/main/base-folder.ts";
import { BASE_FOLDERS } from "../src/shared/sessions.ts";
import { openStore, tempDir } from "./helpers.ts";

function world() {
  const store = openStore();
  const home = fs.realpathSync.native(tempDir());
  const make = (title: string) => {
    const id = createProject(store, { title }, "human");
    return { id, name: path.relative(path.join(home, BASE_FOLDERS), makeBaseFolder(store, id, home)) };
  };
  return { store, home, make };
}

test("it is named after the project, whatever the title holds", () => {
  const { store, make } = world();
  const { id, name } = make("Meridel CRM");
  expect(name).toBe("Meridel CRM");
  expect(folders(store, { level: "project", id }).map((folder) => path.basename(folder.path))).toEqual([name]);
  expect(make("../../etc: a/b?").name).toBe("_.._etc_ a_b_");
  expect(make("--help").name).toBe("help");
  expect(make("...").name).toBe("project");
  expect(make("é".repeat(200)).name).toBe("é".repeat(30));
});

test("two projects of one name never share it", () => {
  const { make } = world();
  expect(make("Shop").name).toBe("Shop");
  // Still empty, but the other project's.
  expect(make("Shop").name).toBe("Shop 2");
});

test("a folder with something in it is not taken over", () => {
  const { home, make } = world();
  const root = path.join(home, BASE_FOLDERS);
  fs.mkdirSync(path.join(root, "Shop"), { recursive: true });
  fs.writeFileSync(path.join(root, "Shop", "mine.txt"), "");
  fs.writeFileSync(path.join(root, "Notes"), "");
  fs.mkdirSync(path.join(root, "Empty"));
  expect(make("Shop").name).toBe("Shop 2");
  expect(make("Notes").name).toBe("Notes 2");
  expect(make("Empty").name).toBe("Empty");
});

test("a project whose folder was taken off gets the same one again, with its files", () => {
  const { store, home, make } = world();
  const { id, name } = make("Shop");
  fs.writeFileSync(path.join(home, BASE_FOLDERS, name, "plan.md"), "");
  const [folder] = folders(store, { level: "project", id });
  moveToTrash(store, { kind: "folder", id: folder?.id ?? 0 }, "human");
  expect(path.basename(makeBaseFolder(store, id, home))).toBe("Shop");
});
