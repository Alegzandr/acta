/** The end of a mission: what is deleted for good leaves the snapshots too, and what stays keeps one. */
import fs from "node:fs";
import path from "node:path";
import { expect, it, vi } from "vitest";
import * as db from "../src/core/db.ts";
import { MemoryKeyStore } from "../src/core/keys.ts";
import * as attachments from "../src/core/store/attachments.ts";
import { dailyMaintenance, eraseSnapshots } from "../src/core/store/maintenance.ts";
import { addNote } from "../src/core/store/notes.ts";
import { createProject, createTopic, projects } from "../src/core/store/records.ts";
import type { Store } from "../src/core/store/store.ts";
import { moveToTrash } from "../src/core/store/trash.ts";
import { openStore, tempDir } from "./helpers.ts";

const H = "human";

/** Two clients, one in the trash, and snapshots of every kind that hold both. */
function missionOver(store = openStore()) {
  const client = createProject(store, { title: "Meridel" }, H);
  const other = createProject(store, { title: "Orchard" }, H);
  createTopic(store, { projectId: other, title: "Prune the hedge" }, H);
  createTopic(store, { projectId: client, title: "Zirconium audit" }, H);
  const note = addNote(store, { projectId: client, text: "The zirconium password of Alexandre" }, H);
  const { hash } = attachments.stage(store, Buffer.from("zirconium evidence"));
  attachments.attach(store, { owner: { kind: "note", id: note }, name: "proof.txt", hash }, H);
  for (const kind of ["migration", "import", "restore", "daily"] as const) store.snapshot(kind);
  const record = { kind: "project", id: client } as const;
  moveToTrash(store, record, H);
  return { store, record };
}

/** Every row of every table, the pages of the search indexes included. */
function everything(store: Store, file: string): string {
  const copy = store.openBeside((_, key) => db.connect(file, key, { readonly: true }));
  try {
    const tables = copy.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all() as string[];
    return tables
      .flatMap((name) => copy.prepare(`SELECT * FROM "${name}"`).raw().all() as unknown[][])
      .flat()
      .map((value) => (Buffer.isBuffer(value) ? value.toString("latin1") : String(value)))
      .join("\n")
      .toLowerCase();
  } finally {
    copy.close();
  }
}

it("leaves one snapshot, with the other client whole and nothing of the one that went", () => {
  const { store, record } = missionOver();
  const folder = path.join(store.dir, "snapshots");
  fs.writeFileSync(path.join(folder, ".tmp-1-acta-cut-short.db"), "x");
  fs.writeFileSync(path.join(folder, "mine.txt"), "x");
  const before = store.snapshots();
  expect(before).toHaveLength(4);
  expect(everything(store, before[0]?.path as string)).toContain("zirconium");

  expect(eraseSnapshots(store, [record])).toEqual({ purged: true, snapshots: "gone", left: 0 });

  const [only, ...more] = store.snapshots();
  expect(more).toEqual([]);
  expect(before.map((one) => one.path)).not.toContain(only?.path);
  expect(fs.readdirSync(folder).sort()).toEqual([path.basename(only?.path as string), "mine.txt"].sort());
  const kept = everything(store, only?.path as string);
  expect(kept).toContain("prune the hedge");
  for (const word of ["zirconium", "meridel"]) expect(kept).not.toContain(word);
  // It counts as the day's, and can be gone back to.
  expect(dailyMaintenance(store)).toBeNull();
  createProject(store, { title: "Later" }, H);
  store.restoreSnapshot(only?.path as string);
  expect(projects(store).map((one) => one.title)).toEqual(["Orchard"]);
});

it("works later too, for what was deleted before", () => {
  const { store } = missionOver();
  expect(eraseSnapshots(store, [])).toMatchObject({ purged: true, snapshots: "gone" });
  // Still in the trash: still in the snapshot.
  expect(everything(store, store.snapshots()[0]?.path as string)).toContain("zirconium");
});

it("keeps them all when the new one cannot be made, or read", () => {
  const { store, record } = missionOver();
  const before = store.snapshots().map((one) => one.path);
  const full = vi.spyOn(store, "snapshot").mockImplementation(() => {
    throw new Error("disk full");
  });
  expect(eraseSnapshots(store, [record])).toEqual({ purged: true, snapshots: "kept", left: 0 });
  expect(store.snapshots().map((one) => one.path)).toEqual(before);
  full.mockImplementation((kind) => {
    const file = path.join(store.dir, "snapshots", "acta-20990101T000000000Z-daily.db");
    fs.writeFileSync(file, "not a database");
    return { path: file, kind, takenAt: 0 };
  });
  expect(eraseSnapshots(store, [])).toMatchObject({ snapshots: "kept" });
  expect(before.every((file) => fs.existsSync(file))).toBe(true);
});

it("touches no snapshot when nothing chosen could go", () => {
  const { store } = missionOver();
  const [live] = projects(store);
  const before = store.snapshots();
  expect(eraseSnapshots(store, [{ kind: "project", id: live?.id as number }])).toMatchObject({ purged: false });
  expect(store.snapshots()).toEqual(before);
});

it("says how many another program holds", () => {
  const { store, record } = missionOver(openStore(tempDir(), new MemoryKeyStore()));
  const real = fs.rmSync;
  const held = store.snapshots()[0]?.path;
  const rm = vi.spyOn(fs, "rmSync").mockImplementation((file, options) => {
    if (file === held) throw Object.assign(new Error("held"), { code: "EBUSY" });
    real(file, options);
  });
  expect(eraseSnapshots(store, [record])).toEqual({ purged: true, snapshots: "gone", left: 1 });
  rm.mockRestore();
  expect(store.snapshots()).toHaveLength(2);
});
