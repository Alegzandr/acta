import { describe, expect, it } from "vitest";
import { commands, queries } from "../src/core/api.ts";
import type { RecordRef, TrashItem } from "../src/core/model.ts";
import { addNote } from "../src/core/store/notes.ts";
import { createContact, mergeContacts } from "../src/core/store/people.ts";
import { purgePreview } from "../src/core/store/purge.ts";
import { moveToTrash, restoreMany, trash } from "../src/core/store/trash.ts";
import { trashDetails } from "../src/core/store/trash-details.ts";
import { applyStep } from "../src/core/undo.ts";
import { restoredMany } from "../src/renderer/steps.ts";
import {
  confirmLines,
  confirmTitle,
  deletable,
  heldBack,
  isRecord,
  leavesText,
  restoredChange,
  restoredText,
  restoreFirst,
} from "../src/renderer/trash/model.ts";
import { click, extendTo, NOTHING, retain, step, toggle } from "../src/renderer/trash/selection.ts";
import { translator } from "../src/shared/i18n/index.ts";
import { levels, openStore } from "./helpers.ts";

const t = translator("en");
const DAY = 86_400_000;
const item = (kind: RecordRef["kind"], id: number, more: Partial<TrashItem> = {}): TrashItem => ({
  ...{ record: { kind, id }, projectId: 1, label: `Thing ${id}`, deletedAt: 0, deletedBy: "human" },
  ...{ leaves: { kind: "on", at: 30 * DAY }, named: 0, above: [], parentLabel: null },
  ...more,
});

describe("choosing rows", () => {
  const rows = ["T-1", "T-2", "T-3", "T-4", "T-5"];

  it("a click takes one, with Ctrl it adds or removes", () => {
    let s = click("T-2");
    expect(s.chosen).toEqual(["T-2"]);
    s = toggle(s, "T-4");
    expect(s.chosen).toEqual(["T-2", "T-4"]);
    expect(toggle(s, "T-2").chosen).toEqual(["T-4"]);
  });

  it("Shift takes the range from the last row clicked, either way", () => {
    let s = extendTo(click("T-3"), rows, "T-5");
    expect(s.chosen).toEqual(["T-3", "T-4", "T-5"]);
    s = extendTo(s, rows, "T-2");
    expect(s.chosen).toEqual(["T-2", "T-3"]);
    expect(extendTo(NOTHING, rows, "T-4").chosen).toEqual(["T-4"]);
  });

  it("the keys move without choosing, and choose with Shift", () => {
    let s = step(NOTHING, rows, 1, false);
    expect([s.cursor, s.chosen]).toEqual(["T-1", []]);
    s = step(step(s, rows, 1, false), rows, 1, true);
    expect(s.chosen).toEqual(["T-2", "T-3"]);
    expect(step(NOTHING, rows, -1, false).cursor).toBe("T-5");
    expect(step(click("T-5"), rows, 1, false).cursor).toBe("T-5");
    expect(step(NOTHING, [], 1, true)).toEqual(NOTHING);
  });

  it("what is no longer listed is no longer chosen", () => {
    const s = extendTo(click("T-1"), rows, "T-3");
    expect(retain(s, ["T-2", "T-4"])).toEqual({ chosen: ["T-2"], anchor: null, cursor: null });
  });
});

describe("what a row says", () => {
  it("counts the days left, rounded up", () => {
    const on = { kind: "on", at: 30 * DAY } as const;
    expect([0, 2 * DAY + 1, 40 * DAY].map((now) => leavesText(t, on, now))).toEqual([
      "30 days left",
      "28 days left",
      "0 days left",
    ]);
    expect(leavesText(t, { kind: "holdsLive" })).toBe("Kept: holds live records");
    expect(deletable(item("epic", 1, { leaves: { kind: "holdsLive" } }))).toBe(false);
  });

  it("names the outermost parent to restore first, unless it is chosen too", () => {
    const project: RecordRef = { kind: "project", id: 2 };
    const epic: RecordRef = { kind: "epic", id: 5 };
    const topic = item("topic", 1, { above: [epic, project], parentLabel: "House" });
    const items = [topic, item("epic", 5, { label: "Kitchen\nmore", above: [project], parentLabel: "House" })];
    const first = (...chosen: string[]) => restoreFirst(topic, items, chosen);
    expect(first("T-1")).toBe("P-2 House");
    expect(first("T-1", "P-2")).toBe("E-5 Kitchen");
    expect(first("T-1", "P-2", "E-5")).toBeNull();
    expect(heldBack(t, topic, { items, chosen: ["T-1"], detail: undefined })).toBe("Restore P-2 House first");
  });

  it("the confirmation counts what goes", () => {
    const goes = {
      chosen: [item("topic", 1).record, item("topic", 2).record],
      separate: 0,
      projects: 0,
      topics: 0,
      notes: 0,
      imports: 0,
      importCounts: {},
    };
    const end = `${t("trash.confirm_body")} ${t("trash.confirm_held")}`;
    expect(confirmTitle(t, 2, false)).toBe("Delete 2 items permanently?");
    expect(confirmLines(t, goes, false, true)).toEqual([end]);
    expect(confirmLines(t, goes, true, true)).toEqual(["2 items.", end]);
    expect(confirmLines(t, goes, false, false)).toEqual([t("trash.confirm_body")]);
    expect(confirmLines(t, { ...goes, projects: 1, topics: 31, notes: 12, separate: 3 }, true, true)).toEqual([
      "2 items. 1 project with 31 topics, 12 notes.",
      "This includes 3 records deleted separately.",
      end,
    ]);
  });
});

describe("with the store", () => {
  it("what cannot come back is said, and undoing puts back in the trash only what came", () => {
    const store = openStore();
    const { epic, topic, loose } = levels(store);
    const [t1, t2, e] = [
      { kind: "topic", id: topic },
      { kind: "topic", id: loose },
      { kind: "epic", id: epic },
    ] as const;
    for (const record of [t1, t2, e]) moveToTrash(store, record, "human");
    const some = restoreMany(store, [t1, t2], "human");
    expect(restoredText(t, some, [t1, t2])).toBe(
      "1 item restored. 1 item not restored: what holds it is still in the trash.",
    );
    const all = restoreMany(store, [t1, e], "human");
    expect(restoredText(t, all, [t1, e])).toBe("2 items restored.");
    const change = restoredMany(all.restored.filter(isRecord));
    const kinds = () => trash(store).items.map(({ record }) => record.kind);
    expect(applyStep(store, change.undo, queries, commands)).toBe(true);
    expect(kinds().toSorted()).toEqual(["epic", "topic"]);
    expect(applyStep(store, change.redo, queries, commands)).toBe(true);
    expect(kinds()).toEqual([]);
  });

  it("a project counts what went with it, a merged contact names the other", () => {
    const store = openStore();
    const { project } = levels(store);
    addNote(store, { projectId: project, text: "Buy paper" }, "human");
    const level = { projectId: null, epicId: null };
    const from = createContact(store, { name: "Alexandre B.", level }, "human");
    const into = createContact(store, { name: "Alexandre Brun", level }, "human");
    mergeContacts(store, { from, into }, "human");
    moveToTrash(store, { kind: "project", id: project }, "human");
    const records = trash(store)
      .items.map(({ record }) => record)
      .filter(isRecord);
    expect(trashDetails(store, records)).toEqual({
      [`P-${project}`]: { content: { topics: 2, notes: 1 } },
      [`C-${from}`]: { mergedInto: "Alexandre Brun" },
    });
    expect(purgePreview(store).projects).toBe(1);
  });
});

it("keeps an undo step for the records restored beside an import, never for the import", () => {
  const topic = { kind: "topic", id: 4 } as const;
  const undone = { kind: "import", id: 2 } as const;
  expect(restoredChange([undone, topic])).toEqual(restoredChange([topic]));
  expect(restoredChange([topic])?.undo.calls).toHaveLength(1);
  expect(restoredChange([undone])).toBeNull();
  expect(restoredChange([])).toBeNull();
  const back = { restored: [undone, topic], refused: [], lifts: [], imports: [] };
  expect(restoredText(t, back, [undone, topic])).toBe("1 item restored.");
});
