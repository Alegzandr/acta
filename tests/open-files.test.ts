import { expect, test } from "vitest";
import { addFolder } from "../src/core/store/folders.ts";
import { keepOpenFiles, openFiles } from "../src/core/store/open-files.ts";
import { purge } from "../src/core/store/purge.ts";
import { levels, openStore, refusal, tempDir, trash } from "./helpers.ts";

test("the open files are kept, without those of a folder that is gone", () => {
  const store = openStore();
  const { onProject } = levels(store);
  const add = () => addFolder(store, { owner: onProject, path: tempDir() }, "human");
  const [a, b] = [add(), add()];
  expect(openFiles(store)).toEqual({});
  const file = (folder: number) => ({ folder, path: "docs/Alexandre.md", from: null });
  expect(keepOpenFiles(store, { 1: file(a), 2: file(b) })).toBe(false);
  expect(openFiles(store)).toEqual({ 1: file(a), 2: file(b) });
  trash(store, "folders", b);
  expect(openFiles(store)).toEqual({ 1: file(a) });
  purge(store, [{ kind: "folder", id: b }]);
  expect(openFiles(store)).toEqual({ 1: file(a) });
  keepOpenFiles(store, {});
  expect(store.localValue("open_files")).toBeNull();
});

test("what is not a list of files is refused, and read as none", () => {
  const store = openStore();
  for (const wrong of [null, [], { a: {} }, { 1: { folder: "1", path: "a", from: null } }, { 1: { folder: 1 } }]) {
    expect(refusal(() => keepOpenFiles(store, wrong as never))).toMatch(/^invalid/);
  }
  for (const raw of ["{", "[]", '{"1":{"folder":1}}']) {
    store.setLocalValue("open_files", raw);
    expect(openFiles(store)).toEqual({});
  }
});
