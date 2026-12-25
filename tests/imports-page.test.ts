/** Imports by Claude Code on screen: the list, the notice, the undo dialog's lines, the trash row and the dots. */
import { beforeEach, expect, test } from "vitest";
import { api, commands, isCommand, queries } from "../src/core/api.ts";
import type { UndoPreview } from "../src/core/store/imports-undo.ts";
import { addNote } from "../src/core/store/notes.ts";
import { createProject, project } from "../src/core/store/records.ts";
import { moveToTrash } from "../src/core/store/trash.ts";
import { timelineDays } from "../src/renderer/format.ts";
import { countsText, noticeText, restoredImportText, stateText, undoLines } from "../src/renderer/imports/model.ts";
import { changeText } from "../src/renderer/knowledge/model.ts";
import { confirmLines, heldBack, importHolds, isRecord, restoredText, titleOf } from "../src/renderer/trash/model.ts";
import { translator } from "../src/shared/i18n/index.ts";
import { parseRoute, routeKey } from "../src/shared/route.ts";
import { firstWorld, type World } from "./fill-world.ts";

const t = translator("en");
let w: World;
beforeEach(async () => {
  w = await firstWorld();
});
const list = () => queries["imports.list"](w.store, null);
const said = { when: "today", author: "you" };
const undo = async (id: number) => {
  const expected = await api["imports.undoPreview"](w.store, { id });
  return commands["imports.undo"](w.store, { id, expected });
};

test("the list says what can be undone, and what became of the others", async () => {
  expect(list()).toMatchObject([{ id: 1, projectTitle: "Harbour", blocked: null, trash: "nothing" }]);
  await w.fill('topic "Dock gates" [csv:9]\n');
  const [second, first] = list();
  expect(second?.blocked).toBeNull();
  expect(stateText(t, first as never, said)).toBe("Undo I-2 first: it is newer.");
  moveToTrash(w.store, { kind: "project", id: 1 }, "human");
  expect(stateText(t, list()[0] as never, said)).toBe("Restore Harbour from the trash first.");
  commands["trash.restore"](w.store, { kind: "project", id: 1 });

  expect(await undo(2)).toEqual({ undone: true, settingsLeft: false });
  expect(list()[0]).toMatchObject({ id: 2, trash: "waiting", undoneBy: "human" });
  expect(stateText(t, list()[0] as never, said)).toBe("Undone today by you.");
  commands["trash.purge"](w.store, { records: [{ kind: "import", id: 2 }] });
  expect(stateText(t, list()[0] as never, said)).toBe("Undone today by you. Its records were deleted permanently.");
  expect(queries["imports.toUndo"](w.store, { id: 1 })).toBe(1);
});

test("the notice counts what was written, and closes with the older ones", async () => {
  const notice = () => queries["imports.notice"](w.store, { id: 1 });
  const text = () => noticeText(t, notice() as never);
  const folder = w.repo.split(/[\\/]/).at(-1);
  // The project itself is not one of the records it was filled with.
  expect(text()).toBe(`Claude Code created this project from the folder ${folder}: 10 records.`);
  await w.fill('topic "Dock gates" [csv:9]\n');
  expect(text()).toBe("Claude Code imported 1 record into this project.");
  await w.fill('topic "Dock gates at night" [csv:9]\n');
  expect(text()).toBe("Claude Code updated 1 record in this project.");
  expect(commands["imports.closeNotice"](w.store, { id: 3 })).toBe(true);
  expect(notice()).toBeNull();
  expect(commands["imports.closeNotice"](w.store, { id: 3 }), "nothing changed").toBe(false);
});

test("a project has its dot until an import was shown, and again for a later part", async () => {
  const dots = () => queries["seen.unread"](w.store, null).imports;
  expect(dots()).toEqual([{ id: 1, projectId: 1 }]);
  expect(commands["imports.seen"](w.store, { id: 1 })).toBe(true);
  expect(dots()).toEqual([]);
  await new Promise((resolve) => setTimeout(resolve, 3));
  await w.fill('topic "Dock gates" [csv:9]\n', "I-1");
  expect(dots()).toEqual([{ id: 1, projectId: 1 }]);
  await undo(1);
  expect(dots(), "an undone one is no news").toEqual([]);
});

test("what an import wrote, what it created first", async () => {
  await w.fill('topic "Dock gates" [csv:9]\ntopic "Encrypted store" [todo:TODO.md:4]\n');
  const records = (id: number, at = {}) => queries["imports.records"](w.store, { id, ...at });
  expect(records(2).items).toMatchObject([
    { record: { kind: "topic" }, label: "Dock gates", isNew: true, isTrashed: false },
    { record: { kind: "topic", id: 1 }, label: "Encrypted store", isNew: false },
  ]);
  const { items, total } = records(1);
  expect([items.length, total]).toEqual([11, 11]);
  expect(items[0]).toMatchObject({ kind: "project", label: "Harbour" });
  expect(records(1, { limit: 4, offset: 8 }).items).toHaveLength(3);
  moveToTrash(w.store, { kind: "topic", id: 1 }, "human");
  expect(records(2).items[1]).toMatchObject({ isTrashed: true });
});

test("where a record comes from is said on its page, in its timeline and its history", async () => {
  expect(queries["imports.origin"](w.store, { kind: "epic", id: 1 })).toMatchObject({
    importId: 1,
    source: "csv, notes, repository, GitHub issues (gh), notes.md",
  });
  const { items } = queries["timeline.entries"](w.store, { id: 1, filter: { includeSystem: true } });
  const uuids = items.flatMap(({ event }) => event?.new ?? []);
  const names = Object.fromEntries(
    Object.entries(queries["imports.names"](w.store, { uuids: [...uuids, "elsewhere"] })).map(([uuid, id]) => [
      uuid,
      `I-${id}`,
    ]),
  );
  const shown = (known: Record<string, string>) =>
    timelineDays(t, "en", items, { body: () => null, names: known, seenAt: null })
      .flatMap(({ entries }) => entries)
      .flatMap((entry) => (entry.kind === "event" ? [entry.text] : []));
  expect(shown(names)).toEqual(["Created by import I-1 (csv, notes, repository, GitHub issues (gh), notes.md)"]);
  expect(shown({}), "an import of another installation").toEqual([]);

  const [first] = queries["kb.history"](w.store, { id: 2 }).items;
  const from = queries["imports.ofRevisions"](w.store, { id: 2 });
  expect(from).toEqual({ 1: 1 });
  expect(changeText(t, first as never, "memory", from[1])).toBe("Written by import I-1");
  expect(changeText(t, first as never, "memory")).toBe("Written by an import");
});

test("the week counts the imports of a project, not of an epic", async () => {
  expect(queries["overview.figures"](w.store, { level: "project", id: 1 }).imports).toBe(1);
  expect(queries["overview.figures"](w.store, { level: "epic", id: 1 }).imports).toBe(0);
});

const NOTHING: UndoPreview = {
  ...{ blocked: null, project: null, link: null, records: 0, added: 0, edited: 0 },
  ...{ values: 0, valuesKept: 0, contactsKept: 0 },
};
const LINK = {
  path: "/home/alexandre/harbour",
  unlinked: true,
  shared: false,
  settings: 2,
  settingsKept: 0,
  unreachable: false,
};

test("the dialog says only what applies, and whether there is a way back", () => {
  const of = (part: Partial<UndoPreview>) => undoLines(t, { ...NOTHING, ...part });
  expect(
    of({ project: { id: 1, title: "Harbour" }, records: 65, added: 4, edited: 1, link: { ...LINK, settingsKept: 1 } }),
  ).toEqual({
    lines: [
      "The project Harbour goes to the trash, with everything in it.",
      "65 records go to the trash, 4 of them added since the import.",
      "1 of the import’s records was changed since it was written.",
      "harbour is no longer linked, and Acta’s settings for Claude Code are removed from it.",
      "1 setting stays: it was changed since.",
    ],
    way: "You can restore the import from the trash for 30 days.",
  });
  expect(of({ records: 1, values: 3, valuesKept: 2, contactsKept: 1 })).toEqual({
    lines: [
      "1 record goes to the trash.",
      "3 values go back to what they were before the import.",
      "2 values stay: they were changed since.",
      "1 contact stays: it is named elsewhere.",
    ],
    way: "You can restore the records from the trash for 30 days, but not these values.",
  });
  expect(of({ values: 1 }).way).toBe("Nothing goes to the trash: these values cannot be brought back afterwards.");
  expect(of({})).toEqual({ lines: ["Nothing of it is left to take back. It is marked undone."], way: null });
  const link = (part: object) => of({ link: { ...LINK, ...part } }).lines;
  expect(link({ shared: true, settings: 0 })).toEqual([
    "harbour is no longer linked here. It stays linked elsewhere in Acta, with its settings.",
  ]);
  expect(link({ settings: 0, unreachable: true })).toEqual([
    "harbour is no longer linked.",
    "The folder could not be reached; it keeps Acta’s settings for Claude Code.",
  ]);
  expect(link({ unlinked: false })).toEqual(["Acta’s settings for Claude Code are removed from harbour."]);
});

test("an undo that no longer does what was read does nothing", async () => {
  const expected = await api["imports.undoPreview"](w.store, { id: 1 });
  addNote(w.store, { projectId: 1, text: "Written while Alexandre reads" }, "human");
  const done = await commands["imports.undo"](w.store, { id: 1, expected });
  expect(done).toMatchObject({ undone: false, preview: { records: expected.records + 1, added: 1 } });
  expect(project(w.store, 1).title).toBe("Harbour");
});

test("an undone import is one row of the trash, restored and deleted as a whole", async () => {
  moveToTrash(w.store, { kind: "topic", id: 3 }, "human");
  await undo(1);
  const rows = () => queries["trash.list"](w.store, {}).items;
  const row = rows().find(({ record }) => record.kind === "import");
  if (!row?.import) throw new Error("no row");
  expect(titleOf(t, row)).toBe("Import I-1, 10 records");
  expect(countsText(t, row.import.counts)).toContain("1 project, 1 epic, 2 topics");

  // A record deleted before the undo keeps its own row: for good, they go together.
  expect(importHolds(t, [row], ["I-1"])).toBe(
    "To delete it permanently, also select the 1 record deleted before the undo: T-3.",
  );
  expect(importHolds(t, [row], ["I-1", "T-3"])).toBeNull();
  const both = [row.record, { kind: "topic", id: 3 } as const];
  const [counted] = confirmLines(t, queries["trash.purgePreview"](w.store, { records: both }), false);
  expect(counted).toMatch(/^1 import with 1 project, 1 epic, 2 topics, .*\.$/);
  expect(confirmLines(t, queries["trash.purgePreview"](w.store, {}), true)[0]).toMatch(/^2 items\. 1 import with/);

  const back = await commands["trash.restoreRows"](w.store, { records: [row.record] });
  expect(back.imports).toMatchObject([{ importId: 1, unlinked: null, values: 0, settingsLeft: false }]);
  expect(back.restored.every(isRecord), "no undo of its own").toBe(false);
  expect(restoredText(t, back, [row.record]), "its row leaving says it").toBe("");
  expect(rows().map(({ record }) => record)).toEqual([{ kind: "topic", id: 3 }]);
});

test("what does not come back with an import is said", () => {
  const back = { importId: 3, records: 4, unlinked: null, values: 0, memoryOffIn: null, settingsLeft: false };
  const text = (part: object, title?: string) => restoredImportText(t, { ...back, ...part }, () => title);
  expect(text({})).toBeNull();
  expect(text({ unlinked: 2, values: 3 }, "House")).toBe(
    "Import I-3 restored. The folder stays unlinked: it now belongs to House. The 3 values the undo put back stay as they are.",
  );
  expect(text({ unlinked: 2 })).toBe("Import I-3 restored. The folder stays unlinked.");
  expect(text({ settingsLeft: true })).toMatch(/could not be written\.$/);
});

test("an import that adds to another, or was made again since, says what comes first", async () => {
  await w.fill('topic "Dock gates" [csv:9]\n');
  await undo(2);
  await undo(1);
  const items = queries["trash.list"](w.store, {}).items;
  const row = items.find(({ record }) => record.id === 2);
  if (!row) throw new Error("no row");
  const why = (chosen: string[]) => heldBack(t, row, { items, chosen, detail: undefined });
  expect(why(["I-2"])).toBe("Restore I-1 first: this import adds to it.");
  expect(why(["I-2", "I-1"])).toBeNull();
  const rebound = { ...row, import: { ...row.import, rebound: 4 } } as typeof row;
  expect(heldBack(t, rebound, { items, chosen: [], detail: undefined })).toBe(
    "I-4 has imported the same things since. Undo it first.",
  );
});

test("the page is kept by its name, and what writes tells the pages", () => {
  expect(routeKey({ page: "imports" })).toBe("imports");
  expect(parseRoute("imports")).toEqual({ page: "imports" });
  expect(["imports.undo", "trash.restoreRows", "imports.seen"].map((name) => isCommand(name as never))).toEqual([
    true,
    true,
    true,
  ]);
  expect(isCommand("imports.undoPreview")).toBe(false);
  expect(queries["imports.total"](w.store, null)).toBe(1);
  expect(createProject(w.store, { title: "House" }, "human")).toBe(2);
  expect(queries["imports.notice"](w.store, { id: 2 })).toBeNull();
});
