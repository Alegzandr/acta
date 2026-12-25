/** An undone import comes back from the trash as one row, or its row says what it waits for (ADR 0020, 5). */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { LOCAL_SETTINGS, removeSettings } from "../src/core/claude/settings.ts";
import { storedForm } from "../src/core/folder-path.ts";
import { readLinkIndex } from "../src/core/link-index.ts";
import { currentOs } from "../src/core/paths.ts";
import { addFolder, allFolders, resolveFolder } from "../src/core/store/folders.ts";
import { importInTrash, importRecord } from "../src/core/store/imports.ts";
import { entry as knowledge } from "../src/core/store/kb.ts";
import { pairsOf } from "../src/core/store/kb-pairs.ts";
import { makeLive } from "../src/core/store/kb-states.ts";
import { addNote } from "../src/core/store/notes.ts";
import { contact } from "../src/core/store/people.ts";
import { purge } from "../src/core/store/purge.ts";
import { createEpic, createProject, topic, updateTopic } from "../src/core/store/records.ts";
import { restore, restoreMany } from "../src/core/store/trash.ts";
import { TRASH_NOTICE_MS, TRASH_RETENTION_MS } from "../src/core/store/trash-dates.ts";
import { KINDS } from "../src/core/store/trash-rows.ts";
import { endedInAnImport, filledWorld, NEWER, ownWorld, RULE, ref, SMALL, World } from "./fill-world.ts";
import { refusal } from "./helpers.ts";

/** Another project of the person's, with the repository attached to it. */
function attachElsewhere(w: World): { project: number; folder: number } {
  const id = createProject(w.store, { title: "Other" }, "human");
  return { project: id, folder: addFolder(w.store, { owner: { level: "project", id }, path: w.repo }, "human") };
}
const refs = (w: World) => w.rows().map(({ record }) => record);
const keyOf = (w: World, key: string) => w.keys().find((k) => k.key === key);

test("an undone import is one row", async () => {
  const w = await filledWorld();
  await w.undo(1);
  const at = w.undoneAt(1);
  expect(w.rows()).toEqual([
    {
      ...{ record: ref("import", 1), projectId: 1, label: "csv, notes, repository", deletedAt: at, deletedBy: "human" },
      ...{ leaves: { kind: "on", at: at + TRASH_RETENTION_MS }, named: 0, above: [], parentLabel: null },
      import: {
        projectTitle: "Harbour",
        // What the undo said, without the folder and Acta's own events.
        records: 9,
        counts: { project: 1, epic: 1, topic: 2, entry: 1, note: 1, memory: 1, question: 1, contact: 1 },
        ...{ separate: [], rebound: null },
      },
    },
  ]);
  expect(importInTrash(w.store, 1)).toBe("waiting");
});

describe("restored", () => {
  test("it has its keys and its link again", async () => {
    const w = await filledWorld();
    const { store } = w;
    const [keys, settings, before] = [w.keys(), fs.readFileSync(w.settings, "utf8"), await w.preview(1)];
    for (let turn = 0; turn < 2; turn++) {
      await w.undo(1);
      expect(fs.existsSync(w.settings)).toBe(false);
      expect(await w.back(1)).toMatchObject({
        ...{ importId: 1, records: 9, unlinked: null, values: 0, settingsLeft: false },
      });
      for (const { table } of Object.values(KINDS)) {
        expect(w.count(`SELECT count(*) FROM ${table} WHERE deleted_at IS NOT NULL`), table).toBe(0);
      }
      expect(w.keys()).toEqual(keys);
      expect(fs.readFileSync(w.settings, "utf8")).toBe(settings);
      expect(resolveFolder(store, w.repo)?.projectId).toBe(1);
      expect(readLinkIndex(store.dir)?.matches(currentOs, [storedForm(w.repo)])).toBe(true);
      expect(importRecord(store, 1)).toMatchObject({
        ...{ undoneAt: null, undoneBy: null, settings: ["autoMemoryEnabled"] },
      });
      expect(w.rows()).toEqual([]);
      expect(importInTrash(store, 1)).toBe("nothing");
      // It can be undone again, with the same numbers.
      expect(await w.preview(1)).toEqual(before);
    }
    // Each topic says so in its timeline.
    for (const id of [1, 2]) {
      expect(w.count(`SELECT count(*) FROM entries WHERE topic_id = ${id} AND event = 'restored'`)).toBe(2);
    }
    // The outline finds everything again.
    expect(await w.dry(SMALL.slice(SMALL.indexOf("\n") + 1))).toContain("nothing to write");
  });

  test("already back, or gone, is told apart", async () => {
    const w = ownWorld();
    await w.fill('topic "Lights"');
    expect(await w.restore(ref("import", 1))).toEqual({ restored: [], imports: [], refused: [], lifts: [] });
    await w.undo(1);
    purge(w.store, [ref("import", 1)]);
    for (const id of [1, 9]) {
      expect((await w.restore(ref("import", id))).refused).toEqual([{ record: ref("import", id), why: "gone" }]);
    }
  });

  test("Claude Code restores none", async () => {
    const w = ownWorld();
    await w.fill('topic "Lights"');
    await w.undo(1);
    expect(refusal(() => restoreMany(w.store, [ref("import", 1)], "claude"))).toContain("only the user");
    expect(refs(w)).toEqual([ref("import", 1)]);
  });

  test("the values that the undo put back stay, and are counted", async () => {
    const w = ownWorld();
    await w.fill('topic "Lights" · planned [n:1]\n  > From the list.');
    const next = 'topic "Dock lights" · active [n:1]\n  > From the new list.\ntopic "New" [n:2]';
    const id = await w.import(next);
    updateTopic(w.store, 1, { title: "The lights of Alexandre" }, "human");
    const keys = w.keys();
    expect(await w.undo(id)).toMatchObject({ values: 2, valuesKept: 1 });
    const first = w.keys();
    expect(await w.back(id)).toMatchObject({ records: 1, values: 2 });
    expect(topic(w.store, 1)).toMatchObject({
      ...{ title: "The lights of Alexandre", status: "planned", description: "From the list." },
    });
    // The key is this import's again, with the hashes of the values there.
    const fields = first.find(({ key }) => key === "n:1")?.fields;
    expect(w.keys()).toEqual(keys.map((k) => (k.key === "n:1" ? { ...k, fields } : k)));
    // So the same outline writes the two again and keeps the person's.
    expect(await w.dry(next)).toContain("1 updated, 1 field kept");
    // And the undo gives the key back to the first import once more.
    expect(await w.undo(id)).toMatchObject({ records: 1, values: 0, valuesKept: 1 });
    expect(w.keys()).toEqual(first);
  });

  test("what the undo made live stays live beside it", async () => {
    const w = await endedInAnImport();
    await w.undo(1);
    expect(await w.back(1)).toMatchObject({ records: 1, values: 2 });
    for (const id of [1, 2, 3]) {
      expect(knowledge(w.store, id)).toMatchObject({ state: "live", supersededBy: null });
    }
    // The text that is in two of them is a pair for the person to settle.
    const open = pairsOf(w.store, 1).filter(({ state }) => state === "open");
    expect(open).toEqual([expect.objectContaining({ a: 1, b: 3, kind: "duplicate" })]);
    // Nothing of it is left to do twice.
    expect(await w.undo(1)).toMatchObject({ records: 1, edited: 1, values: 0 });
    expect((await w.back(1)).values).toBe(0);
  });

  test("a key that replaced a derived one is back in its place", async () => {
    const w = ownWorld();
    const old = 'epic "Storage"\n  topic "A"';
    await w.fill(old);
    const first = w.keys();
    const id = await w.import('epic = E-1 [notes:storage]\n  topic "B"');
    const keys = w.keys();
    await w.undo(id);
    await w.back(id);
    expect(w.keys()).toEqual(keys);
    // An outline that lacks the source key still finds the epic.
    expect(await w.dry(old)).toContain("nothing to write");
    await w.undo(id);
    expect(w.keys()).toEqual(first);

    // Given and restored within one import too.
    const docks = 'epic "Docks"\n  topic "C"';
    const again = await w.import(docks);
    await w.import("epic = E-2 [notes:docks]", again);
    const both = w.keys();
    await w.undo(again);
    await w.back(again);
    expect(w.keys()).toEqual(both);
    expect(await w.dry(docks)).toContain("nothing to write");
  });

  test("a key met by a later part goes back to its import", async () => {
    const w = ownWorld();
    const one = await w.import(RULE);
    const keys = w.keys();
    // Superseded by one part and updated by the next: its key is still the first import's.
    const two = await w.import(NEWER);
    makeLive(w.store, 1, "human");
    await w.import(RULE.replace("any clippy", "every clippy"), two);
    await w.undo(two);
    expect(w.keys()).toEqual(keys);
    await w.undo(one);
    await w.back(one);
    await w.back(two);
  });

  test("a contact out of scope is lifted", async () => {
    const w = ownWorld();
    const marie = w.contactOf("Marie Dubois");
    await w.fill('epic "Docks"\n  topic "Lights" · report Marie Dubois');
    await w.undo(1);
    const epicId = createEpic(w.store, { projectId: w.project, title: "Mine" }, "human");
    w.sql(`UPDATE contacts SET epic_id = ${epicId} WHERE id = ${marie}`);
    const { lifts, restored } = await w.restore(ref("import", 1));
    expect(restored).toHaveLength(1);
    expect(lifts).toHaveLength(1);
    expect(contact(w.store, marie).level).toEqual({ projectId: w.project, epicId: null });
  });
});

describe("the link", () => {
  test("a folder attached elsewhere stays unlinked", async () => {
    const w = await filledWorld();
    const { store } = w;
    const own = importRecord(store, 1).folderId as number;
    await w.undo(1);
    const other = attachElsewhere(w);
    expect(await w.back(1)).toMatchObject({ unlinked: other.project, records: 9, settingsLeft: false });
    expect(fs.existsSync(w.settings)).toBe(false);
    expect(resolveFolder(store, w.repo)?.projectId).toBe(other.project);
    // Its record is a row of its own now, though it keeps the batch.
    expect(w.batchOf("folders", own)).toBe(w.uuid(1));
    expect(refs(w)).toEqual([ref("folder", own)]);

    // Undone again it is part of the import's row, and comes back once the folder is free.
    expect(await w.undo(1)).toMatchObject({ records: 9, link: null });
    expect(refs(w)).toEqual([ref("import", 1)]);
    expect(w.row(ref("import", 1)).import?.records).toBe(9);
    w.trash(ref("folder", other.folder));
    expect((await w.back(1)).unlinked).toBeNull();
    expect(fs.existsSync(w.settings)).toBe(true);
    expect(resolveFolder(store, w.repo)?.projectId).toBe(1);
  });

  test("a folder left behind gets time to be seen", async () => {
    const w = await filledWorld();
    const folder = ref("folder", importRecord(w.store, 1).folderId as number);
    await w.undo(1);
    w.daily(w.undoneAt(1));
    // Three days before the end.
    w.sql("UPDATE trash_dates SET purge_on = purge_on - 27 * 86400000");
    attachElsewhere(w);
    await w.back(1);
    const now = Date.now();
    const leaves = w.leaves(folder, now);
    expect(leaves.kind === "on" && leaves.at).toBeGreaterThanOrEqual(now + TRASH_NOTICE_MS);
  });

  test("a folder that the person unlinked stays so", async () => {
    const w = await filledWorld();
    const folder = ref("folder", importRecord(w.store, 1).folderId as number);
    w.trash(folder);
    await removeSettings(w.store, w.repo);
    await w.undo(1);
    expect(await w.back(1)).toMatchObject({ unlinked: null, settingsLeft: false });
    expect(fs.existsSync(w.settings)).toBe(false);
    expect(refs(w)).toEqual([folder]);
  });

  test("settings that cannot be written are said", async () => {
    const w = await filledWorld();
    await w.undo(1);
    const away = path.join(w.home, "away");
    fs.renameSync(w.repo, away);
    expect((await w.back(1)).settingsLeft).toBe(true);
    expect(importRecord(w.store, 1)).toMatchObject({ undoneAt: null, settings: [] });
    fs.renameSync(away, w.repo);

    // A renamed folder is followed to where its record says.
    await w.undo(1);
    const moved = path.join(w.home, "moved");
    fs.renameSync(w.repo, moved);
    w.store.write(() => w.store.run("UPDATE folders SET path = ?", storedForm(moved)));
    expect((await w.back(1)).settingsLeft).toBe(false);
    expect(fs.existsSync(path.join(moved, LOCAL_SETTINGS))).toBe(true);
  });

  test("an auto memory that was kept stays on", async () => {
    const w = new World();
    await w.fill(SMALL.replace("· link", "· link keep-memory"));
    expect(importRecord(w.store, 1).keepMemory).toBe(true);
    await w.undo(1);
    expect((await w.back(1)).settingsLeft).toBe(false);
    expect(fs.existsSync(w.settings)).toBe(false);
  });

  test("a restore that fails restores nothing", async () => {
    const w = await filledWorld();
    await w.undo(1);
    expect(() =>
      w.store.write(() => {
        restoreMany(w.store, [ref("import", 1)], "human");
        throw new Error("stop");
      }),
    ).toThrow("stop");
    expect(fs.existsSync(w.settings)).toBe(false);
    expect(refs(w)).toEqual([ref("import", 1)]);
    expect(w.keys()).toEqual([]);
    expect(allFolders(w.store)).toEqual([]);
  });
});

describe("refused", () => {
  test("it waits for the one it adds to", async () => {
    const w = ownWorld();
    const a = await w.import('epic "Docks" [e]');
    const b = await w.import('epic = [e]\n  topic "Lights"');
    await w.undo(b);
    await w.undo(a);
    expect(await w.heldBack(b)).toEqual({ shown: { first: "I-1" }, why: "parentInTrash" });
    expect(w.row(ref("import", b)).parentLabel).toBeNull();
    // Both chosen: in the right order, whatever the order given.
    const done = await w.restore(ref("import", b), ref("import", a));
    expect(done).toMatchObject({ restored: [ref("import", a), ref("import", b)], refused: [] });
    expect(w.rows()).toEqual([]);
  });

  test("it waits for the one whose values it changed", async () => {
    const w = ownWorld();
    const a = await w.import('topic "Lights" [n:1]');
    const b = await w.import('topic "Dock lights" [n:1]\ntopic "Gates" [n:2]');
    const holders = () => w.keys().map(({ key, importId }) => [key, importId]);
    const before = holders();
    await w.undo(b);
    await w.undo(a);
    expect(await w.heldBack(b)).toEqual({ shown: { first: "I-1" }, why: "parentInTrash" });
    expect((await w.restore(ref("import", b), ref("import", a))).restored).toHaveLength(2);
    expect(holders()).toEqual(before);
  });

  test("an undone import that left no row holds nothing back", async () => {
    const w = ownWorld();
    // The first import's one topic is live again from a backup, so that import has nothing left in the trash.
    const a = await w.import('topic "Lights" [n:1]');
    const next = 'topic "Dock lights" [n:1]';
    const b = await w.import(`${next}\ntopic "New" [n:2]`);
    await w.undo(b);
    await w.undo(a);
    for (const table of ["topics", "entries"]) {
      w.sql(`UPDATE ${table} SET deleted_at = NULL, deleted_batch = NULL WHERE deleted_batch = '${w.uuid(a)}'`);
    }
    expect(refs(w)).toEqual([ref("import", b)]);
    await w.back(b);
    expect(keyOf(w, "n:1")?.importId).toBe(b);
    // The value is the one from before, and so is what the key knows of it.
    const dry = await w.dry(next);
    expect(dry).toContain("1 updated");
    expect(dry).not.toContain("kept");
    await w.undo(b);
    expect(w.keys()).toEqual([]);
  });

  test("a key goes to the import that holds it now, past one undone between", async () => {
    const w = ownWorld();
    await w.fill('topic "Lights" [n:1]');
    const middle = await w.import('topic "Second name" [n:1]');
    const last = await w.import('topic "Third name" [n:1]\ntopic "Newer" [n:3]');
    await w.undo(last);
    await w.undo(middle);
    const keys = w.keys();
    await w.back(last);
    expect(keyOf(w, "n:1")?.importId).toBe(last);
    await w.undo(last);
    expect(w.keys()).toEqual(keys);
  });

  test("a parent deleted since comes back first", async () => {
    const w = ownWorld();
    const mine = ref("epic", createEpic(w.store, { projectId: w.project, title: "Mine" }, "human"));
    await w.fill('epic = E-1\n  topic "Lights"\ntopic "Gates"');
    await w.undo(1);
    w.trash(mine);
    expect(await w.heldBack(1)).toEqual({ shown: { first: "E-1" }, why: "parentInTrash" });
    expect(w.row(ref("import", 1)).parentLabel).toBe("Mine");
    // The outermost one, when its project went too.
    const project = ref("project", w.project);
    w.trash(project);
    expect((await w.heldBack(1)).shown).toEqual({ first: `P-${w.project}` });
    const done = await w.restore(ref("import", 1), mine, project);
    expect(done.restored).toEqual([project, mine, ref("import", 1)]);
    expect(w.rows()).toEqual([]);
  });

  test("keys bound since are named by their import", async () => {
    const w = ownWorld();
    const a = await w.import('topic "Lights" [n:1]');
    await w.undo(a);
    const b = await w.import('topic "Lights again" [n:1]');
    expect(await w.heldBack(a)).toEqual({ shown: { rebound: b }, why: "rebound" });
    // Undone, it is out of the way, then it is the other's turn to wait.
    await w.undo(b);
    await w.back(a);
    expect((await w.heldBack(b)).shown).toEqual({ rebound: a });

    // A record of the person's under another key is the same.
    const own = ownWorld();
    own.topicOf("Mine");
    const first = await own.import('topic = T-1 [gh#1]\ntopic "New"');
    await own.undo(first);
    await own.import("topic = T-1 [gh#2]");
    expect((await own.heldBack(first)).why).toBe("rebound");
  });

  test("one leaves the others to come back", async () => {
    const w = ownWorld();
    const a = await w.import('topic "Lights" [n:1]');
    await w.undo(a);
    await w.fill('topic "Lights again" [n:1]');
    const note = ref("note", addNote(w.store, { projectId: w.project, text: "Ask Alexandre" }, "human"));
    w.trash(note);
    expect(await w.restore(ref("import", a), note)).toMatchObject({
      restored: [note],
      refused: [{ record: ref("import", a), why: "rebound" }],
    });
  });
});

describe("a part", () => {
  const NEWER_WAITS = "I-2 is newer, and undone but still in the trash; start a new import";

  // It would hold what the newer one needs back, and each would refuse the other's restore for good.
  test("is refused while a newer import is in the trash", async () => {
    const w = ownWorld();
    const under = 'epic = [e]\n  topic "Lights"';
    const a = await w.import('epic "Docks" [e]');
    const b = await w.import(under);
    await w.undo(b);
    expect(await w.dry(under, `I-${a}`)).toContain(NEWER_WAITS);
    // As a new import it is the usual case: undone, it is out of the way.
    const c = await w.import(under);
    expect((await w.heldBack(b)).why).toBe("rebound");
    await w.undo(c);
    await w.back(b);
    // Back or gone, it holds nothing back.
    await w.undo(b);
    purge(w.store, [ref("import", b), ref("import", c)]);
    expect(await w.import(under, a)).toBe(c);

    const updated = ownWorld();
    const first = await updated.import('topic "Lights"');
    const second = await updated.import('topic "Lights" · active\ntopic "Gates"');
    await updated.undo(second);
    expect(await updated.dry("topic = T-1 [gh#1]", `I-${first}`)).toContain(NEWER_WAITS);
    await updated.back(second);
  });

  test("is taken when the newer one only updated", async () => {
    const w = ownWorld();
    const a = await w.import('topic "Lights"');
    await w.undo(await w.import('topic "Lights" · active'));
    expect(await w.fill("topic = T-1 [gh#1]", `I-${a}`)).toContain(`I-${a}`);
  });
});

/** An import given a source key stands for the derived one too: another record that took it since is found by the same line. */
test("a derived key never stands for two records", async () => {
  const w = ownWorld();
  const old = 'topic "Lights"';
  const a = await w.import(old);
  await w.import("topic = T-1 [gh#1]", a);
  await w.undo(a);
  const b = await w.import(old);
  expect((await w.heldBack(a)).shown).toEqual({ rebound: b });
  // The other way round, by the key that stands for it there.
  await w.undo(b);
  await w.back(a);
  expect((await w.heldBack(b)).shown).toEqual({ rebound: a });
  await w.undo(a);
  await w.back(b);
  // And where both have a source key.
  await w.import("topic = T-2 [gh#2]", b);
  expect((await w.heldBack(a)).shown).toEqual({ rebound: b });
});

describe("the person's values", () => {
  const NEXT = 'topic "Lights" · active [n:1]\ntopic "Gates"';
  const twice = async () => {
    const w = ownWorld();
    await w.fill('topic "Lights" [n:1]');
    return { w, id: await w.import(NEXT) };
  };
  const statusOf = (w: World) => topic(w.store, 1).status;

  // The undo gave the value back: from then on it is the person's, also when it is the one the import had written.
  test.each(["while it was undone", "after the restore"])(
    "one set again by hand %s is not undone twice",
    async (when) => {
      const { w, id } = await twice();
      await w.undo(id);
      if (when === "while it was undone") updateTopic(w.store, 1, { status: "active" }, "human");
      await w.back(id);
      updateTopic(w.store, 1, { status: "active" }, "human");
      expect(await w.undo(id)).toMatchObject({ values: 0, valuesKept: 1 });
      expect(statusOf(w)).toBe("active");
    },
  );

  test("a part that writes it again is undone again, to what was there", async () => {
    const { w, id } = await twice();
    await w.undo(id);
    await w.back(id);
    await w.import('topic "Lights" · blocked [n:1]', id);
    expect(await w.undo(id)).toMatchObject({ values: 1, valuesKept: 0 });
    expect(statusOf(w)).toBe("planned");
  });

  test("one written by hand while the import stood stays", async () => {
    const { w, id } = await twice();
    updateTopic(w.store, 1, { status: "done" }, "human");
    await w.undo(id);
    await w.back(id);
    updateTopic(w.store, 1, { status: "active" }, "human");
    await w.undo(id);
    expect(statusOf(w)).toBe("active");
  });

  test("one that Claude Code left is still its own", async () => {
    const w = ownWorld();
    await w.fill('topic "Lights" [n:1]');
    const next = (status: string, title: string) => `topic "Lights" · ${status} [n:1]\ntopic "${title}"`;
    const b = await w.import(next("active", "B"));
    const c = await w.import(next("blocked", "C"));
    await w.undo(c);
    await w.undo(b);
    await w.back(b);
    await w.back(c);
    await w.undo(c);
    const dry = await w.dry('topic "Lights" · done [n:1]');
    expect(dry).toContain("1 updated");
    expect(dry).not.toContain("kept");
  });

  test("one of a record in the trash at the undo is still the import's", async () => {
    const { w, id } = await twice();
    w.trash(ref("topic", 1));
    await w.undo(id);
    restore(w.store, ref("topic", 1), "human");
    await w.back(id);
    const dry = await w.dry('topic "Lights" · done [n:1]');
    expect(dry).toContain("1 updated");
    expect(dry).not.toContain("kept");
    expect((await w.undo(id)).values).toBe(1);
    expect(statusOf(w)).toBe("planned");
  });
});

test("undone, restored, then run again is an ordinary update", async () => {
  const w = ownWorld();
  const a = await w.import('topic "Lights" · planned [n:1]');
  await w.undo(a);
  await w.back(a);
  const b = await w.import('topic "Lights" · active [n:1]\ntopic "Gates" [n:2]');
  expect(topic(w.store, 1).status).toBe("active");
  expect((await w.preview(a)).blocked).toEqual({ why: "newer", importId: b });
  expect(await w.undo(b)).toMatchObject({ records: 1, values: 1 });
  expect(keyOf(w, "n:1")?.importId).toBe(a);
  await w.undo(a);
  expect(w.keys()).toEqual([]);
});
