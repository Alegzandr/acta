import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { inboxNeedsAttention } from "../src/core/attention.ts";
import { addDays, type IsoDate, midnight } from "../src/core/date.ts";
import type { Status } from "../src/core/model.ts";
import { addNote, dismissNotes, fileNotes } from "../src/core/store/notes.ts";
import * as overview from "../src/core/store/overview.ts";
import type { Scope } from "../src/core/store/questions.ts";
import { createEpic, createProject, createTopic, topic } from "../src/core/store/records.ts";
import { markSeen, unread } from "../src/core/store/seen.ts";
import type { SqlValue, Store } from "../src/core/store/store.ts";
import { insert, insertKb, levels, openStore, trash } from "./helpers.ts";

const zone = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "Europe/Paris";
});
afterAll(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

/** A Tuesday: the last 7 days hold the change to summer time. */
const today = "2026-03-31" as IsoDate;
const start = (daysAgo: number) => midnight(addDays(today, -daysAgo));
const noon = (daysAgo: number) => start(daysAgo) + 12 * 3_600_000;

const set = (store: Store, sql: string, ...params: SqlValue[]) => store.write(() => store.run(sql, ...params));
const addEntry = (store: Store, topicId: number, kind: string, at: number, status: string | null = null) =>
  insert(store, "entries", {
    ...{ uuid: randomUUID(), topic_id: topicId, kind, author: "human", text: "", updated_by: "human" },
    ...{ event: status && "status", new_value: status, created_at: at, updated_at: at },
  });

/** A project with a case for every figure and its edges. */
function seeded() {
  const store = openStore();
  const p = createProject(store, { title: "Acta" }, "human");
  const epic = (title: string) => createEpic(store, { projectId: p, title }, "human");
  const [terminal, complete] = [epic("Terminal"), epic("Done epic")];
  epic("Empty epic");
  const make = (title: string, status: Status, epicId: number | null = null) =>
    createTopic(store, { projectId: p, epicId, title, status }, "human");
  const t = {
    blocked: make("blocked", "blocked"),
    blockedInEpic: make("blocked in epic", "blocked", terminal),
    overdue: make("overdue", "planned", terminal),
    overdueDone: make("overdue, done", "done"),
    dueToday: make("due today", "draft"),
    idle7: make("idle for 7 days", "active", terminal),
    busy6: make("busy 6 days ago", "active"),
    idleNoEntry: make("idle, no entry", "active"),
    idleDeleted: make("idle, newer entry deleted", "active"),
    done: make("done", "done"),
    reopened: make("done then reopened", "active"),
    doneBefore: make("done before", "done"),
    doneAtStart: make("done at the first instant", "done", terminal),
    decided: make("decided", "planned"),
    undecided: make("decision deleted", "planned"),
    created: make("created", "draft"),
    createdBefore: make("created just before", "draft"),
    dropped: make("dropped", "dropped"),
    complete: make("complete", "done", complete),
  };
  set(store, "UPDATE topics SET created_at = ?", noon(60));
  set(store, "UPDATE entries SET created_at = ?", noon(60));
  const due = (id: number, on: IsoDate) => set(store, "UPDATE topics SET due_on = ? WHERE id = ?", on, id);
  due(t.overdue, addDays(today, -3));
  due(t.overdueDone, addDays(today, -3));
  due(t.dueToday, today);
  set(store, "UPDATE epics SET due_on = ? WHERE id = ?", addDays(today, -1), terminal);

  addEntry(store, t.idle7, "progress", start(7) + 60_000);
  addEntry(store, t.busy6, "progress", start(5) - 60_000);
  // Not even its creation: when it was created counts.
  set(store, "DELETE FROM entries WHERE topic_id = ?", t.idleNoEntry);
  set(store, "UPDATE topics SET created_at = ? WHERE id = ?", noon(10), t.idleNoEntry);
  addEntry(store, t.idleDeleted, "progress", noon(20));
  trash(store, "entries", addEntry(store, t.idleDeleted, "progress", noon(1)));

  const since = start(6);
  addEntry(store, t.done, "system", noon(3), "done");
  addEntry(store, t.reopened, "system", noon(2), "done");
  addEntry(store, t.reopened, "system", noon(1), "active");
  addEntry(store, t.doneBefore, "system", since - 1, "done");
  addEntry(store, t.doneAtStart, "system", since, "done");
  for (const at of [noon(0), noon(6), since - 3_600_000]) addEntry(store, t.decided, "decision", at);
  trash(store, "entries", addEntry(store, t.undecided, "decision", noon(2)));
  set(store, "UPDATE topics SET created_at = ? WHERE id = ?", since, t.created);
  set(store, "UPDATE topics SET created_at = ? WHERE id = ?", since - 1, t.createdBefore);

  const note = (daysAgo: number) => {
    const id = addNote(store, { projectId: p, text: `${daysAgo} days` }, "human");
    set(store, "UPDATE notes SET created_at = ? WHERE id = ?", noon(daysAgo), id);
    return id;
  };
  note(12);
  note(2);
  dismissNotes(store, [note(30)], "human");
  trash(store, "notes", note(40));
  fileNotes(store, { notes: [note(50)], to: { level: "topic", id: t.decided } }, "human");

  const memory = (daysAgo: number, values: Record<string, string | number> = {}) =>
    insertKb(store, { project_id: p, updated_at: start(daysAgo), verified_at: start(daysAgo), ...values });
  memory(89);
  memory(90);
  memory(200, { kind: "document" });
  trash(store, "kb_entries", memory(200));
  memory(120, { topic_id: t.blocked });
  return { store, p, terminal, t, memory };
}

const project = (id: number): Scope => ({ level: "project", id });

describe("the figures", () => {
  it("hold at their edges", () => {
    const { store, p, terminal, t } = seeded();
    const list = (filter: overview.OverviewFilter) =>
      (overview.overviewLists(store, project(p), [filter], today)[0] ?? []).map(({ record, days }) =>
        record.kind === "topic" ? [record.id, days] : days,
      );
    expect(list("blocked")).toEqual([
      [t.blocked, null],
      [t.blockedInEpic, null],
    ]);
    expect(list("overdue")).toEqual([[t.overdue, 3]]);
    expect(list("idle")).toEqual([
      [t.idleDeleted, 20],
      [t.idleNoEntry, 10],
      [t.idle7, 7],
    ]);
    expect(list("inbox")).toEqual([12, 2]);
    expect(list("done")).toEqual([
      [t.done, null],
      [t.doneAtStart, null],
    ]);
    expect(list("decided")).toEqual([[t.decided, null]]);
    expect(list("created")).toEqual([[t.created, null]]);
    expect(list("staleMemories")).toEqual([120, 90]);

    const o = overview.overview(store, project(p), today);
    expect(o).toMatchObject({
      ...{ blocked: 2, overdue: 1, idle: 3, inbox: 2, inboxOldestDays: 12, answersLate: 0 },
      ...{ done: 2, decisions: 2, decided: 1, created: 1, lastActivity: null, staleMemories: 2 },
      completeEpics: 1,
    });
    expect(inboxNeedsAttention(o)).toBe(true);
    expect(overview.attentionLines(o)).toBe(4);
    expect(o.epics.map((e) => e.epicId)).toEqual([null, terminal]);
    expect(o.epics[1]).toMatchObject({ progress: { done: 1, total: 4 }, dueOn: addDays(today, -1) });

    // An epic has its own topics, and the inbox and memories of its project.
    expect(overview.overview(store, { level: "epic", id: terminal }, today)).toMatchObject({
      ...{ blocked: 1, overdue: 1, idle: 1, inbox: 2, staleMemories: 2 },
      ...{ done: 1, decisions: 0, created: 0, epics: [], completeEpics: 0 },
    });
    expect(overview.topicIdleDays(store, t.idle7, today)).toBe(7);
    expect(overview.topicIdleDays(store, t.busy6, today)).toBeNull();
    expect(overview.topicIdleDays(store, t.blocked, today)).toBeNull();
  });

  it("list the most overdue first", () => {
    const store = openStore();
    const { project: p, topic: a, loose: b } = levels(store);
    const due = (id: number, days: number) =>
      set(store, "UPDATE topics SET due_on = ? WHERE id = ?", addDays(today, -days), id);
    const days = () => overview.overviewLists(store, project(p), ["overdue"], today)[0]?.map((item) => item.days);
    due(a, 9);
    due(b, 2);
    expect(days()).toEqual([9, 2]);
    due(a, 2);
    due(b, 9);
    expect(days()).toEqual([9, 2]);
  });

  it("equal the length of their lists", () => {
    const { store, p, terminal } = seeded();
    for (const scope of [project(p), { level: "epic", id: terminal } as const]) {
      const o = overview.overview(store, scope, today);
      const lists = overview.overviewLists(store, scope, overview.OVERVIEW_FILTERS, today);
      for (const [i, filter] of overview.OVERVIEW_FILTERS.entries()) expect(lists[i]).toHaveLength(o[filter]);
    }
  });

  it("say when a quiet project last moved", () => {
    const store = openStore();
    const { project: p, epic, topic: inEpic, loose } = levels(store);
    set(store, "UPDATE topics SET created_at = ?", noon(30));
    set(store, "UPDATE entries SET created_at = ?", noon(30));
    addEntry(store, loose, "progress", noon(12));
    addEntry(store, inEpic, "progress", noon(15));
    const o = overview.overview(store, project(p), today);
    expect([overview.attentionLines(o), o.lastActivity, o.inboxOldestDays]).toEqual([0, noon(12), null]);
    expect(overview.overview(store, { level: "epic", id: epic }, today).lastActivity).toBe(noon(15));
  });

  it("count the memories with another reason to be checked", () => {
    const { store, p, t, memory } = seeded();
    const stale = () => overview.overview(store, project(p), today).staleMemories;
    const before = stale();
    memory(1, { topic_id: t.done });
    expect(stale()).toBe(before + 1);
    const [a, b] = [memory(1), memory(2)];
    insert(store, "kb_pairs", { a, b, kind: "duplicate", state: "open", score: 1, created_at: 1, created_by: "human" });
    expect(stale()).toBe(before + 3);
    trash(store, "kb_entries", b);
    expect(stale()).toBe(before + 1);
  });

  it("are read through their indexes", () => {
    const { store } = seeded();
    for (const { sql, index } of Object.values(overview.QUERIES)) {
      const marks = [...sql].filter((c) => c === "?").map(() => 1);
      const plan = store.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, ...marks).map((row) => row.detail);
      expect(plan.join("\n")).toContain(`INDEX ${index}`);
    }
  });
});

describe("unread marks", () => {
  it("show what Claude Code wrote until it is shown", () => {
    const store = openStore();
    const { project: p, topic: mine } = levels(store);
    const theirs = createTopic(store, { projectId: p, title: "Theirs" }, "claude");
    const mark = (kind: "topic" | "kb" | "project", id: number) => markSeen(store, { kind, id });
    expect(unread(store).topics).toEqual([theirs]);
    expect([mark("topic", theirs), mark("topic", theirs)]).toEqual([true, false]);
    expect(unread(store).topics).toEqual([]);
    set(store, "UPDATE topics SET updated_at = updated_at + 60000 WHERE id = ?", theirs);
    expect(unread(store).topics).toEqual([theirs]);
    const { updatedAt } = topic(store, theirs);
    expect(mark("topic", theirs)).toBe(true);
    expect(unread(store).topics).toEqual([]);
    expect(topic(store, theirs).updatedAt).toBe(updatedAt);

    const kb = insertKb(store, { project_id: p, topic_id: mine, updated_by: "claude" });
    expect(unread(store).kb).toEqual([{ id: kb, projectId: p }]);
    mark("kb", kb);
    expect(unread(store).kb).toEqual([]);
    expect(mark("project", p)).toBe(false);
    const gone = createTopic(store, { projectId: p, title: "Gone" }, "claude");
    trash(store, "topics", gone);
    expect(unread(store).topics).toEqual([]);
    insertKb(store, { project_id: p, updated_by: "claude", state: "retired" });
    expect(unread(store).kb).toEqual([]);
  });
});
