import { expect, test } from "vitest";
import type { IsoDate } from "../src/core/date.ts";
import type { ProjectTree, Status, TopicSummary } from "../src/core/model.ts";
import { autoScroll } from "../src/renderer/row-drag.tsx";
import {
  anchored,
  drawn,
  dropAt,
  dueMark,
  hasNewImport,
  isUnread,
  layRows,
  neighbourPlace,
  parentIndex,
  placeOf,
  ROW,
  revealed,
  scrollTo,
  startingWith,
  sticky,
  type TreeRow,
  treeRows,
} from "../src/renderer/tree/model.ts";

const progress = (done = 0, total = 0) => ({ done, total }) as ProjectTree["project"]["progress"];
const topic = (id: number, epicId: number | null, title: string, status: Status, projectId = 1): TopicSummary => ({
  ...{
    id,
    projectId,
    epicId,
    title,
    status,
    priority: null,
    position: id,
    dueOn: null,
    updatedAt: 0,
    updatedBy: "human",
  },
  ...{ reportTo: null, reported: false },
});
const epic = (id: number, title: string) => ({
  ...{ id, title, position: id, progress: progress(), dueOn: null, updatedAt: 0, reportTo: null, reported: false },
});
const project = (id: number, title: string) => ({
  ...{ id, title, position: id, progress: progress(), inbox: 0, knowledge: 0, dueOn: null, updatedAt: 0 },
});
/** Two projects: one with topics in no epic, a full epic, a long one and an empty one. */
const trees: ProjectTree[] = [
  {
    project: project(1, "Acta"),
    looseTopics: [
      topic(1, null, "Naming", "draft"),
      topic(2, null, "Old name", "done"),
      topic(3, null, "Notes", "planned"),
    ],
    epics: [
      { epic: epic(1, "Terminal"), topics: [topic(4, 1, "Embed", "active"), topic(5, 1, "Links", "planned")] },
      { epic: epic(2, "Notes"), topics: [] },
    ],
  },
  { project: project(2, "Atlas"), looseTopics: [topic(6, null, "Maps", "draft", 2)], epics: [] },
];
const NONE = { folded: [], unfolded: [] };
const shown = { vaults: [], knowledge: true };
const rowsOf = (folds = NONE as { folded: string[]; unfolded: string[] }) => treeRows(trees, folds, shown);
const keys = (rows: TreeRow[]) => rows.map(({ key }) => key);
const row = (rows: TreeRow[], key: string) => rows.find((one) => one.key === key) as TreeRow;

test("rows follow the shell order, closed topics folded at the end of their group", () => {
  expect(keys(rowsOf())).toEqual([
    ...["P-1", "inbox-1", "knowledge-1", "T-1", "T-3", "P-1.tree"],
    ...["E-1", "T-4", "T-5", "E-2", "new-2", "P-2", "inbox-2", "knowledge-2", "T-6"],
  ]);
  const folded = rowsOf({ folded: ["P-2", "E-1"], unfolded: ["P-1.tree"] });
  expect(keys(folded)).toEqual([
    ...["P-1", "inbox-1", "knowledge-1", "T-1", "T-3", "P-1.tree", "T-2", "E-1", "E-2", "new-2", "P-2"],
  ]);
  const withVault = treeRows(trees, NONE, { vaults: [2], knowledge: false });
  expect(keys(withVault).slice(-3)).toEqual(["inbox-2", "vault-2", "T-6"]);
});

test("a page shows its row: its project, its epic and the closed topics open", () => {
  const folds = { folded: ["P-1", "E-1", "P-2"], unfolded: [] };
  expect(revealed(trees, folds, { page: "topic", id: 4 })).toEqual({ folded: ["P-2"], unfolded: [] });
  expect(revealed(trees, folds, { page: "topic", id: 2 })).toEqual({ folded: ["E-1", "P-2"], unfolded: ["P-1.tree"] });
  // Its own fold is kept, and there is nothing to do when all is open.
  expect(revealed(trees, folds, { page: "epic", id: 1 })).toEqual({ folded: ["E-1", "P-2"], unfolded: [] });
  expect(revealed(trees, folds, { page: "project", id: 1 })).toBeNull();
  expect(revealed(trees, NONE, { page: "topic", id: 4 })).toBeNull();
  expect(revealed(trees, folds, { page: "settings" })).toBeNull();
  expect(placeOf(trees, { page: "inbox", id: 1 })).toEqual({ path: ["P-1"], key: "inbox-1" });
  expect(placeOf(trees, { page: "topic", id: 99 })).toEqual({ path: [], key: null });
});

test("the unread dot goes up to what is folded, no further", () => {
  const unread = { topics: [4, 2], kb: [{ projectId: 2 }], imports: [{ projectId: 1 }] };
  const is = (rows: TreeRow[], key: string) => {
    const one = row(rows, key);
    const tree = trees.find((t) => t.project.id === one.projectId);
    return isUnread(one, tree, unread);
  };
  const open = rowsOf();
  expect(["T-4", "P-1.tree", "knowledge-2"].every((key) => is(open, key))).toBe(true);
  expect(["T-1", "E-1", "P-1", "P-2", "knowledge-1"].some((key) => is(open, key))).toBe(false);
  const folded = rowsOf({ folded: ["E-1", "P-2"], unfolded: ["P-1.tree"] });
  expect(["E-1", "P-2", "T-2"].every((key) => is(folded, key))).toBe(true);
  expect(is(folded, "P-1.tree")).toBe(false);
  // A new import is said on the project, open or not, and only there.
  const said = (rows: TreeRow[]) => rows.filter((one) => hasNewImport(one, unread)).map(({ key }) => key);
  expect([said(open), said(folded)]).toEqual([["P-1"], ["P-1"]]);
});

test("due marks: late or today, while there is something left to do", () => {
  const today = "2026-12-24" as IsoDate;
  const mark = (dueOn: string, status: Status) =>
    dueMark(
      {
        key: "",
        kind: "topic",
        depth: 1,
        projectId: 1,
        record: { ...topic(1, null, "", status), dueOn: dueOn as IsoDate },
      },
      today,
    );
  expect(mark("2026-12-23", "active")).toBe("late");
  expect(mark("2026-12-24", "active")).toBe("today");
  expect(mark("2026-12-25", "active")).toBeNull();
  expect(mark("2026-12-23", "done")).toBeNull();
  const whole = (done: number, total: number) =>
    dueMark(
      {
        ...{ key: "", kind: "epic", depth: 1, projectId: 1, open: true },
        record: { ...epic(1, ""), dueOn: today, progress: progress(done, total) },
      } as TreeRow,
      today,
    );
  expect([whole(0, 0), whole(1, 2), whole(2, 2)]).toEqual(["today", "today", null]);
});

test("spaces follow the places and unfolded projects only", () => {
  const rows = rowsOf();
  const { tops } = layRows(rows);
  const at = (key: string) => tops[rows.findIndex((one) => one.key === key)] as number;
  expect(at("T-1") - at("knowledge-1")).toBe(ROW + 4);
  expect(at("P-2") - at("new-2")).toBe(ROW + 12);
  expect(layRows(rowsOf({ folded: ["P-1", "P-2"], unfolded: [] })).tops).toEqual([0, ROW]);
});

const long = (n: number): ProjectTree[] => [
  {
    ...{ project: project(1, "Acta"), epics: [] },
    looseTopics: Array.from({ length: n }, (_, i) => topic(i + 1, null, `Topic ${i}`, "draft")),
  },
  trees[1] as ProjectTree,
];

test("only the rows near the view are drawn", () => {
  const rows = treeRows(long(10_000), NONE, shown);
  const laid = layRows(rows);
  const { from, to } = drawn(laid, { top: 150_000, height: 600 });
  expect(to - from).toBeLessThan(45);
  expect(laid.tops[from]).toBeLessThan(150_000);
  expect(laid.tops[to - 1]).toBeGreaterThan(150_600);
  expect(drawn(laid, { top: 0, height: 600 }).from).toBe(0);
  expect(drawn(layRows([]), { top: 0, height: 600 })).toEqual({ from: 0, to: 0 });
});

test("the project of what is in view sticks, and the next one pushes it up", () => {
  const rows = treeRows(long(100), NONE, shown);
  const laid = layRows(rows);
  const next = laid.tops[rows.findIndex(({ key }) => key === "P-2")] as number;
  expect(sticky(rows, laid, 0)).toBeNull();
  expect(sticky(rows, laid, 500)).toEqual({ index: 0, y: 0 });
  expect(sticky(rows, laid, next - 20)).toEqual({ index: 0, y: 20 - ROW });
  expect(sticky(rows, laid, next)).toBeNull();
  expect(sticky([], layRows([]), 0)).toBeNull();
});

test("a row is shown whole with the least scrolling, below the one that sticks", () => {
  const rows = treeRows(long(100), NONE, shown);
  const laid = layRows(rows);
  const top = laid.tops[50] as number;
  expect(scrollTo(rows, laid, 50, { top: top - 100, height: 600 })).toBeNull();
  expect(scrollTo(rows, laid, 50, { top: top - 10, height: 600 })).toBe(top - ROW);
  expect(scrollTo(rows, laid, 50, { top: 0, height: 600 })).toBe(top + ROW - 600);
  // What comes above does not move what is read.
  const more = treeRows(long(101), NONE, shown);
  const before = { rows: rows.slice(1), laid: layRows(rows.slice(1)) };
  expect(anchored(before, rows, laid, 300)).toBe(300 + ROW);
  expect(anchored({ rows, laid }, more, layRows(more), 300)).toBe(300);
});

test("keys: the parent, a title, a neighbour across the closed ones", () => {
  const rows = rowsOf();
  const index = (key: string) => keys(rows).indexOf(key);
  expect(keys(rows)[parentIndex(rows, index("T-4"))]).toBe("E-1");
  expect(keys(rows)[parentIndex(rows, index("E-1"))]).toBe("P-1");
  expect(parentIndex(rows, 0)).toBe(-1);
  expect(startingWith(rows, 0, "li")).toBe(index("T-5"));
  expect(startingWith(rows, index("T-3") + 1, "n")).toBe(index("E-2"));
  expect(startingWith(rows, index("T-6"), "na")).toBe(index("T-1"));
  expect(startingWith(rows, 0, "zz")).toBe(-1);
  // T-2, closed and hidden, is passed with T-3.
  expect(neighbourPlace(trees, rows, { level: "topic", id: 1 }, 1)).toBe(2);
  expect(neighbourPlace(trees, rows, { level: "topic", id: 3 }, -1)).toBe(0);
  expect(neighbourPlace(trees, rows, { level: "topic", id: 1 }, -1)).toBeNull();
  expect(neighbourPlace(trees, rows, { level: "epic", id: 1 }, 1)).toBe(1);
  expect(neighbourPlace(trees, rows, { level: "project", id: 2 }, -1)).toBe(0);
});

test("a topic drops between topics, onto epics and onto its project", () => {
  const rows = rowsOf();
  const laid = layRows(rows);
  const top = (key: string) => laid.tops[keys(rows).indexOf(key)] as number;
  const drop = (key: string, y: number) => dropAt(trees, rows, laid, row(rows, key), y);
  // Before and after T-5, in another epic.
  expect(drop("T-1", top("T-5") + 2)).toEqual({ epicId: 1, index: 1, show: { line: top("T-5"), depth: 2 } });
  expect(drop("T-1", top("T-5") + ROW - 2)).toMatchObject({ epicId: 1, index: 2 });
  expect(drop("T-1", top("E-2") + 5)).toMatchObject({ epicId: 2, index: 0, show: { onto: keys(rows).indexOf("E-2") } });
  expect(drop("T-4", top("P-1") + 5)).toMatchObject({ epicId: null, index: 3 });
  // Its own place, itself, a place of the project, another project.
  expect(drop("T-4", top("T-5") + 2)).toBeNull();
  expect(drop("T-4", top("T-4") + 2)).toBeNull();
  expect(drop("T-1", top("inbox-1") + 2)).toBeNull();
  expect(drop("T-1", top("T-6") + 2)).toBeNull();
  expect(drop("T-1", laid.height + 50)).toBeNull();
});

test("an epic or a project drops before or after the whole of another", () => {
  const rows = rowsOf();
  const laid = layRows(rows);
  const top = (key: string) => laid.tops[keys(rows).indexOf(key)] as number;
  const drop = (key: string, y: number) => dropAt(trees, rows, laid, row(rows, key), y);
  expect(drop("E-2", top("E-1") + 2)).toEqual({ epicId: null, index: 0, show: { line: top("E-1"), depth: 1 } });
  expect(drop("E-1", top("new-2") + 2)).toMatchObject({ index: 1, show: { line: top("new-2") + ROW } });
  expect(drop("E-2", top("T-4") + 2)).toBeNull();
  expect(drop("E-2", top("T-1") + 2)).toBeNull();
  expect(drop("P-1", top("T-6") + 2)).toMatchObject({ index: 1, show: { line: top("T-6") + ROW, depth: 0 } });
  expect(drop("P-2", top("P-1") + 2)).toMatchObject({ index: 0, show: { line: 0, depth: 0 } });
  expect(drop("inbox-1", 5)).toBeNull();
});

test("dragging near an edge scrolls, faster the nearer", () => {
  expect(autoScroll(300, 600)).toBe(0);
  expect(autoScroll(0, 600)).toBe(-12);
  expect(autoScroll(14, 600)).toBe(-6);
  expect(autoScroll(700, 600)).toBe(12);
  expect(autoScroll(10, 40)).toBe(0);
});
