/** Undone imports leaving the trash for good, by hand and by date, and what the import tables keep (ADR 0020, 5). */
import { describe, expect, test } from "vitest";
import { exportFile } from "../src/core/exchange/export.ts";
import { importFile } from "../src/core/exchange/import.ts";
import { type ImportKind, type RecordRef, refId } from "../src/core/model.ts";
import { fieldHash, importInTrash, importKeys, importRecord, imports, purgedKeys } from "../src/core/store/imports.ts";
import { type ImportPlan, type PlanFields, writeImport } from "../src/core/store/imports-write.ts";
import { trashMaintenance } from "../src/core/store/maintenance.ts";
import {
  contact,
  contactAny,
  createContact,
  mergeContacts,
  setReportTo,
  unmergeContacts,
} from "../src/core/store/people.ts";
import { purge, purgeAll, purgePreview } from "../src/core/store/purge.ts";
import { question } from "../src/core/store/questions.ts";
import { createEpic, epic, topic, updateTopic } from "../src/core/store/records.ts";
import { moveToTrash, restore, trash } from "../src/core/store/trash.ts";
import { TRASH_NOTICE_MS, TRASH_RETENTION_MS } from "../src/core/store/trash-dates.ts";
import { MS_PER_DAY } from "../src/core/time.ts";
import { filledWorld, ownWorld, ref as record, type World } from "./fill-world.ts";
import { openStore, refusal, tempDir } from "./helpers.ts";

const I = (id: number) => record("import", id);
const T = (id: number) => record("topic", id);
const E = (id: number) => record("epic", id);
const refs = (w: World) => w.rows().map((row) => row.record);
const on = (at: number) => ({ kind: "on", at });

/** An epic and two topics, one of them deleted before the undo. */
async function deletedBefore(): Promise<World> {
  const w = ownWorld();
  await w.fill('epic "Docks"\n  topic "Lights"\n    question "How many?"\n  topic "Gates"');
  w.trash(T(1));
  await w.undo(1);
  return w;
}

describe("a record deleted before the undo", () => {
  test("waits for the import", async () => {
    const w = await deletedBefore();
    expect(w.row(T(1))).toMatchObject({ above: [I(1)], parentLabel: null });
    expect(w.row(I(1)).import).toMatchObject({ records: 2, separate: [T(1)] });
    expect(refusal(() => restore(w.store, T(1), "human"))).toContain("I-1 is in the trash");
    // The import alone leaves it in the trash.
    await w.back(1);
    expect(refs(w)).toEqual([T(1)]);
    expect(w.row(T(1)).above).toEqual([]);
    // Its key is bound again: the import does not write it anew.
    expect(w.keys()).toHaveLength(4);

    const both = await deletedBefore();
    expect((await both.restore(T(1), I(1))).restored).toEqual([I(1), T(1)]);
    expect(both.rows()).toEqual([]);
  });

  test("goes with the import by hand, once chosen too", async () => {
    const w = await deletedBefore();
    expect(purge(w.store, [I(1)])).toMatchObject({ skipped: [{ record: I(1), why: "holdsSeparate" }], counts: {} });
    expect(w.rows()).toHaveLength(2);
    expect(purge(w.store, [I(1), T(1)]).skipped).toEqual([]);
    expect(w.rows()).toEqual([]);
    expect(importInTrash(w.store, 1)).toBe("purged");
    for (const table of ["epics", "topics", "import_items"]) expect(w.count(`SELECT count(*) FROM ${table}`)).toBe(0);
    // The import itself stays listed, undone.
    expect(importRecord(w.store, 1).undoneAt).not.toBeNull();
    w.whole();

    // That record alone may go, and then the import can.
    const alone = await deletedBefore();
    purge(alone.store, [T(1)]);
    expect(alone.row(I(1)).import?.separate).toEqual([]);
    expect(purge(alone.store, [I(1)]).skipped).toEqual([]);
    const all = await deletedBefore();
    expect(purgeAll(all.store).skipped).toEqual([]);
    expect(all.rows()).toEqual([]);
  });

  test("holds the import back by date", async () => {
    const w = await deletedBefore();
    const at = w.undoneAt(1);
    w.daily(at);
    const end = at + TRASH_RETENTION_MS;
    expect(w.leaves(I(1), at)).toEqual(on(end));
    // The topic's date is later than the import's own.
    w.sql(
      `UPDATE trash_dates SET purge_on = CASE WHEN kind = 'topic' AND record_id = 1
         THEN ${end - MS_PER_DAY} ELSE ${end - 3 * MS_PER_DAY} END`,
    );
    expect(w.leaves(I(1), at)).toEqual(on(end - MS_PER_DAY));
    expect(w.daily(end - 2 * MS_PER_DAY).counts).toEqual({});
    expect(w.rows()).toHaveLength(2);
    w.daily(end - MS_PER_DAY);
    expect(w.rows()).toEqual([]);
    expect(w.count("SELECT count(*) FROM epics")).toBe(0);
    expect(w.count("SELECT count(*) FROM trash_dates WHERE kind = 'import'")).toBe(0);
  });

  test("leaves the import the date it showed", async () => {
    const w = await deletedBefore();
    const at = w.undoneAt(1);
    w.daily(at);
    w.sql(
      `UPDATE trash_dates SET purge_on = ${at + TRASH_RETENTION_MS - 5 * MS_PER_DAY} WHERE kind IN ('epic', 'import')`,
    );
    const shown = w.leaves(I(1), at);
    w.daily(at + MS_PER_DAY);
    // What gave it that date is deleted by hand: it goes no sooner.
    purge(w.store, [T(1)]);
    expect(w.leaves(I(1), at + MS_PER_DAY)).toEqual(shown);
  });

  test("purged while the import was undone, is marked by the restore", async () => {
    const w = ownWorld();
    const outline = 'epic "Docks"\n  topic "Lights" [n:1]\n  topic "Gates"';
    const id = await w.import(outline);
    await w.import("topic = T-2 [n:2]", id);
    w.trash(T(1), T(2));
    await w.undo(id);
    purge(w.store, [T(1), T(2)]);
    // Undone, its keys are free.
    const fresh = 'topic "Lights" [n:1]';
    expect(await w.dry(fresh)).toContain("\ncode ");
    expect(purgedKeys(w.store, w.project).size).toBe(0);
    await w.back(id);
    expect(await w.dry(outline)).toContain("2 deleted for good in Acta: left out");
    // Two keys, and the derived one that the second had replaced.
    const marks = purgedKeys(w.store, w.project);
    expect(marks.size).toBe(3);
    expect(marks.has(fieldHash("n:1"))).toBe(true);
    // Deleted before this undo: the mark stays.
    await w.undo(id);
    expect(await w.dry(fresh)).toContain("deleted for good");
  });
});

describe("by hand", () => {
  test("an import under another goes with it", async () => {
    const w = ownWorld();
    const a = await w.import('epic "Docks" [e]');
    const b = await w.import('epic = [e]\n  topic "Lights"\n  topic "Gates"');
    w.trash(T(2));
    await w.undo(b);
    await w.undo(a);
    const under = w.row(I(a)).import?.separate.map(refId).sort();
    expect(under).toEqual([`I-${b}`, "T-2"]);
    // The topic is under the first one's epic, not under what the second
    // import wrote: the first waits for both.
    expect(purge(w.store, [I(a), I(b)]).skipped).toEqual([{ record: I(a), why: "holdsSeparate" }]);
    expect(w.rows()).toHaveLength(2);
    expect(purge(w.store, [I(a), T(2)]).skipped).toEqual([]);
    expect(w.rows()).toEqual([]);
  });

  test("an import that stays completes no other", async () => {
    const w = ownWorld();
    const a = await w.import('epic "Docks" [e]');
    const b = await w.import('epic = [e]\n  topic "Lights"\n    question "How many?"');
    const q = record("question", 1);
    w.trash(q);
    await w.undo(b);
    await w.undo(a);
    const { skipped, counts } = purge(w.store, [I(a), I(b)]);
    expect(skipped).toEqual([a, b].map((id) => ({ record: I(id), why: "holdsSeparate" })));
    expect(counts).toEqual({});
    expect(purge(w.store, [I(a), I(b), q]).skipped).toEqual([]);
    expect(w.rows()).toEqual([]);
  });

  test("the confirmation counts what the purge takes", async () => {
    const w = await deletedBefore();
    expect(purgePreview(w.store, [I(1)])).toEqual({
      ...{ chosen: [], separate: 0, projects: 0, topics: 0, notes: 0, imports: 0, importCounts: {} },
    });
    const all = purgePreview(w.store);
    expect(all).toMatchObject({ imports: 1, separate: 0, importCounts: { epic: 1, topic: 1 } });
    expect(all.chosen).toHaveLength(2);
    expect(w.rows()).toHaveLength(2);
    expect(purge(w.store, all.chosen).skipped).toEqual([]);
    expect(w.rows()).toEqual([]);

    // Under a project chosen alone, an undone import counts as its records.
    const under = await deletedBefore();
    const project = record("project", 1);
    under.trash(project);
    expect(purgePreview(under.store, [project])).toMatchObject({
      ...{ chosen: [project], imports: 0, projects: 1, topics: 2, separate: 3 },
    });
  });

  test("one restored meanwhile is skipped", async () => {
    const w = ownWorld();
    await w.fill('topic "Lights"');
    await w.undo(1);
    await w.back(1);
    expect(purge(w.store, [I(1)]).skipped).toEqual([{ record: I(1), why: "notInTrash" }]);
    expect(topic(w.store, 1).title).toBe("Lights");
  });

  test("a container takes part of an import, and the rest comes back", async () => {
    const w = ownWorld();
    createEpic(w.store, { projectId: w.project, title: "Mine" }, "human");
    await w.fill('epic = E-1\n  topic "Lights" [n:1]\ntopic "Gates" [n:2]');
    const kept = w.keys().filter(({ key }) => key === "n:2");
    await w.undo(1);
    w.trash(E(1));
    expect(purge(w.store, [E(1)]).skipped).toEqual([]);
    expect(refs(w)).toEqual([I(1)]);
    expect(w.row(I(1)).import?.records).toBe(1);
    expect((await w.back(1)).records).toBe(1);
    expect(w.keys()).toEqual(kept);
    // The import is back, and what went with the epic was its own.
    expect(await w.dry('topic "Lights" [n:1]')).toContain("1 deleted for good in Acta: left out");
  });

  test("a purged folder is not linked again", async () => {
    const w = await filledWorld();
    const folder = record("folder", importRecord(w.store, 1).folderId as number);
    await w.undo(1);
    purge(w.store, [folder]);
    expect(importRecord(w.store, 1).folderId).toBeNull();
    expect(await w.back(1)).toMatchObject({ records: 9, unlinked: null, settingsLeft: false });
    expect(w.count("SELECT count(*) FROM folders")).toBe(0);
  });

  test("nothing is kept of an import purged whole", async () => {
    const w = ownWorld();
    await w.fill('topic "Lights" [n:1]\ntopic "Gates" [n:2]');
    w.trash(T(1));
    await w.undo(1);
    purge(w.store, [T(1)]);
    expect(w.count("SELECT count(*) FROM import_purged")).toBe(1);
    purge(w.store, [I(1)]);
    expect(w.count("SELECT count(*) FROM import_purged")).toBe(0);
  });
});

/** A row is under rows only, also one that went with an import's project. */
test("above an import are rows only", async () => {
  const w = ownWorld();
  createEpic(w.store, { projectId: w.project, title: "Docks" }, "human");
  await w.fill('epic = E-1\n  topic "Lights"');
  await w.undo(1);
  // The epic goes with the project: it is no row.
  const project = record("project", w.project);
  w.trash(project);
  expect(w.row(I(1)).above).toEqual([project]);
  expect((await w.restore(I(1), project)).refused).toEqual([]);
  expect(w.rows()).toEqual([]);
});

/** Undoing a merge never leaves a live contact under what went with an import. */
test("a merge is not undone under an undone import", async () => {
  const w = ownWorld();
  const { store } = w;
  await w.fill('epic "Docks"');
  const from = createContact(store, { name: "Alex", level: { projectId: w.project, epicId: 1 } }, "human");
  const into = createContact(store, { name: "Alexandre", level: { projectId: null, epicId: null } }, "human");
  const before = contact(store, into);
  const merged = { from, before, uses: [], trace: mergeContacts(store, { from, into }, "human") };
  await w.undo(1);
  expect(refusal(() => unmergeContacts(store, merged, "human"))).toContain("not_found");
  expect(contactAny(store, from).mergedInto).toBe(into);
  await w.back(1);
  unmergeContacts(store, merged, "human");
  expect(contact(store, from).name).toBe("Alex");
});

describe("contacts", () => {
  test("one named by what stays takes a delete of its own", async () => {
    const w = ownWorld();
    await w.fill('contact "Marie Dubois" [c]\ntopic "Lights"');
    const named = w.topicOf("Mine");
    const marie = record("contact", 1);
    setReportTo(w.store, { record: T(named), contactId: 1 }, "human");
    w.trash(T(named));
    await w.undo(1);
    expect(w.row(I(1)).import?.records).toBe(2);
    // It does not hold the import back.
    expect(purge(w.store, [I(1)])).toMatchObject({ skipped: [], counts: { topic: 1, entry: 1 } });
    expect(refs(w)).toHaveLength(2);
    expect(w.row(marie).leaves).toEqual({ kind: "named", by: 1 });
    expect(importInTrash(w.store, 1)).toBe("purged");
    restore(w.store, marie, "human");
    expect(contact(w.store, 1).level.projectId).toBe(w.project);
  });

  // It cannot be chosen, so it does not hold the import back.
  test("a named one that was deleted before holds nothing back", async () => {
    const w = await filledWorld();
    w.trash(record("contact", 1));
    await w.undo(1);
    expect(w.row(I(1)).import?.separate).toEqual([]);
    expect(w.row(record("contact", 1)).named).toBeGreaterThan(0);
    expect(purge(w.store, [I(1)]).skipped).toEqual([]);
    expect(w.rows()).toEqual([]);
    expect(w.count("SELECT count(*) FROM imports")).toBe(0);
  });

  test("one purged while undone is the one it was merged into", async () => {
    const w = ownWorld();
    const outline = 'contact "Marie Dubois" [c:1]\ntopic "Lights"';
    await w.fill(outline);
    const into = w.contactOf("M. Dubois");
    mergeContacts(w.store, { from: 1, into }, "human");
    await w.undo(1);
    purge(w.store, [record("contact", 1)]);
    await w.back(1);
    expect(await w.dry(outline)).toContain(`1 existing: C-${into}`);
  });
});

describe("by date", () => {
  test("after a gap an import leaves a week", async () => {
    const w = ownWorld();
    await w.fill('contact "Marie Dubois"');
    await w.undo(1);
    // It holds a contact alone, which has no date of its own.
    const at = w.undoneAt(1);
    w.daily(at);
    expect(w.leaves(I(1), at)).toEqual(on(at + TRASH_RETENTION_MS));
    const now = at + 40 * MS_PER_DAY;
    trashMaintenance(w.store, now);
    expect(w.leaves(I(1), now)).toEqual(on(now + TRASH_NOTICE_MS));
    w.daily(now + TRASH_NOTICE_MS);
    expect(w.rows()).toEqual([]);
    expect(w.count("SELECT count(*) FROM contacts")).toBe(0);
  });

  test("restored, then undone, it is dated anew", async () => {
    const w = ownWorld();
    await w.fill('topic "Lights"');
    await w.undo(1);
    const at = w.undoneAt(1);
    w.daily(at);
    await w.back(1);
    expect(w.count("SELECT count(*) FROM trash_dates")).toBe(0);
    await w.undo(1);
    const again = w.undoneAt(1);
    expect(again).toBeGreaterThanOrEqual(at);
    expect(w.leaves(I(1), again)).toEqual(on(again + TRASH_RETENTION_MS));
  });

  test("it stays while something live is under it", async () => {
    const w = ownWorld();
    await w.fill('epic "Docks"\n  topic "Lights"\n    entry progress 2026-10-02: Counted by Alexandre');
    await w.undo(1);
    const at = w.undoneAt(1);
    w.daily(at);
    // As one an older Acta left: a live record at the deepest level.
    w.sql("UPDATE entries SET deleted_at = NULL, deleted_batch = NULL WHERE kind <> 'system'");
    expect(w.row(I(1)).leaves).toEqual({ kind: "holdsLive" });
    w.daily(at + 31 * MS_PER_DAY);
    expect(refs(w)).toEqual([I(1)]);
    expect(purge(w.store, [I(1)]).skipped).toEqual([{ record: I(1), why: "holdsLive" }]);
    expect(purgeAll(w.store).counts).toEqual({});
    await w.back(1);
    expect(topic(w.store, 1).title).toBe("Lights");
  });

  test("a container waits for the import it holds a part of", async () => {
    const w = ownWorld();
    createEpic(w.store, { projectId: w.project, title: "Mine" }, "human");
    await w.fill('epic = E-1\n  topic "Lights"\ntopic "Gates"\n  question "How many?"');
    w.trash(record("question", 1));
    await w.undo(1);
    w.trash(E(1));
    const at = w.undoneAt(1);
    w.daily(at);
    const end = at + TRASH_RETENTION_MS;
    w.sql(
      `UPDATE trash_dates SET purge_on = CASE kind WHEN 'question' THEN ${end - MS_PER_DAY} ELSE ${end - 5 * MS_PER_DAY} END`,
    );
    expect(w.leaves(I(1), at)).toEqual(on(end - MS_PER_DAY));
    expect(w.leaves(E(1), at)).toEqual(on(end - MS_PER_DAY));
    expect(w.daily(end - 3 * MS_PER_DAY).counts).toEqual({});
    w.daily(end - MS_PER_DAY);
    expect(w.rows()).toEqual([]);
  });

  /** Each holds a part of the other: one date, and no endless walk. */
  test("two imports that hold each other show one date", async () => {
    const w = ownWorld();
    const a = await w.import('epic "Docks" [a]\ntopic "Lights"');
    const b = await w.import('epic "Locks" [b]\nepic = [a]\n  topic "Gates"');
    // The first import's topic goes under the second one's epic.
    updateTopic(w.store, 1, { epicId: 2 }, "human");
    await w.undo(b);
    await w.undo(a);
    w.sql(`UPDATE topics SET deleted_batch = '${w.uuid(a)}' WHERE id = 1`);
    const at = w.undoneAt(a);
    w.daily(at);
    const later = at + TRASH_RETENTION_MS - MS_PER_DAY;
    for (const id of [a, b]) {
      w.sql(
        `UPDATE trash_dates SET purge_on = ${later} - CASE WHEN kind = 'import' AND record_id = ${id} THEN 0 ELSE 1000 END`,
      );
      expect(w.leaves(I(a), at)).toEqual(on(later));
      expect(w.leaves(I(b), at)).toEqual(on(later));
    }
  });
});

/** What only updated has no row, and what was purged had one. */
test("an import that left nothing in the trash was not deleted", async () => {
  const w = ownWorld();
  await w.fill('topic "Lights" [n:1]');
  const updated = await w.import('topic "Dock lights" [n:1]');
  await w.undo(updated);
  expect(importInTrash(w.store, updated)).toBe("nothing");
  const created = await w.import('topic "Gates" [n:2]\ntopic "Locks" [n:3]');
  await w.undo(created);
  const at = w.undoneAt(created);
  w.daily(at);
  w.daily(at + TRASH_RETENTION_MS);
  expect(importInTrash(w.store, created)).toBe("purged");
});

test("in another Acta it is ordinary records, and here it stays whole", async () => {
  const w = ownWorld();
  await w.fill('epic "Docks"\n  topic "Lights"\ntopic "Gates"');
  await w.undo(1);
  const there = openStore();
  importFile(there, exportFile(w.store, null));
  const rowsThere = () => trash(there).items.map((row) => row.record);
  expect(rowsThere()).toHaveLength(2);
  expect(rowsThere()).toContainEqual(E(1));
  expect(imports(there, null)).toEqual([]);
  // Root by root.
  restore(there, E(1), "human");
  expect(rowsThere()).toHaveLength(1);

  // Back where it came from: nothing changed, the row is whole.
  importFile(w.store, exportFile(w.store, null));
  expect(refs(w)).toEqual([I(1)]);
  // What was restored there comes back alone, and the rest stays one row.
  importFile(w.store, exportFile(there, null));
  expect(epic(w.store, 1).title).toBe("Docks");
  expect(refs(w)).toEqual([I(1)]);
  expect(w.row(I(1)).import?.records).toBe(1);
  expect((await w.back(1)).records).toBe(1);
  expect(w.keys()).toHaveLength(3);
});

/** The rules of the outline are tested in `agent/fill.test.ts`. */
describe("a plan made by hand", () => {
  const item = (kind: ImportKind, key: string, parent: number | null, fields: PlanFields) => ({
    ...{ line: 1, kind, key: { text: key, derived: false }, base: null, kept: 0 },
    parent: parent === null ? null : { line: parent },
    action: { type: "create" as const, write: { fields } },
  });
  /** A new project linked to a folder: a contact, a topic reporting to them with a question, a memory. */
  const plan = (): ImportPlan => ({
    ...{ batch: null, projectId: null, folderId: null, source: "notes.md" },
    link: { root: tempDir(), keepMemory: false },
    items: [
      item("project", "p", null, { title: "Harbour" }),
      item("contact", "c", null, { title: "Alexandre", job: "CTO" }),
      item("topic", "t", null, { title: "Snapshots", status: "active", report: { line: 1 } }),
      item("question", "q", 2, { text: "How many?" }),
      item("memory", "m", 2, { title: "Daily", summary: "One a day.", body: "One snapshot a day." }),
    ],
  });
  const context = { session: null, branch: null };
  const written = () => {
    const store = openStore();
    return { store, done: writeImport(store, plan(), context, "claude") };
  };

  test("is written with its people and parents", () => {
    const { store, done } = written();
    expect(done.created.topic).toEqual([1]);
    expect(topic(store, 1).report.to?.name).toBe("Alexandre");
    expect(question(store, 1).owner).toEqual({ level: "topic", id: 1 });
    const keys = importKeys(store, done.projectId);
    expect(keys).toHaveLength(5);
    expect(keys.find(({ key }) => key === "t")?.fields.status).toBe(fieldHash("active"));
    expect(importRecord(store, done.importId).folderId).toBe(done.folderId);
  });

  test("purged, leaves nothing dangling", () => {
    const { store, done } = written();
    const go = (gone: RecordRef) => {
      moveToTrash(store, gone, "human");
      purge(store, [gone]);
    };
    const count = (table: string) => store.value(`SELECT count(*) FROM ${table}`);
    go(T(1));
    // The project and the contact are left.
    expect([count("import_items"), count("import_keys")]).toEqual([2, 2]);
    go(record("folder", done.folderId as number));
    expect(importRecord(store, done.importId).folderId).toBeNull();
    go(record("project", done.projectId));
    const tables = ["imports", "import_parts", "import_items", "import_keys", "import_purged", "import_merged"];
    for (const table of tables) expect(count(table), table).toBe(0);
  });

  test("a key follows a merged contact", () => {
    const { store, done } = written();
    const level = { projectId: done.projectId, epicId: null };
    const into = createContact(store, { name: "Alexandre M.", level }, "human");
    mergeContacts(store, { from: 1, into }, "human");
    expect(importKeys(store, done.projectId).find(({ key }) => key === "c")?.id).toBe(into);
  });

  test("a failed write leaves nothing", () => {
    const store = openStore();
    const bad = plan();
    // Refused by the store's own rule: an entry is under a topic.
    bad.items.push(item("entry", "e", null, { text: "x" }));
    expect(() => writeImport(store, bad, context, "claude")).toThrow();
    for (const table of ["projects", "imports", "contacts"])
      expect(store.value(`SELECT count(*) FROM ${table}`)).toBe(0);
  });
});
