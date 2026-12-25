import { expect, it, vi } from "vitest";
import type { Priority, Status } from "../src/core/model.ts";
import { noteFate } from "../src/core/model.ts";
import * as notes from "../src/core/store/notes.ts";
import * as records from "../src/core/store/records.ts";
import type { Store } from "../src/core/store/store.ts";
import * as timeline from "../src/core/store/timeline.ts";
import { events, insertAttachment, levels, openStore, refusal, trash } from "./helpers.ts";

/** Each write a second after the one before. */
function ticking() {
  let now = Date.now();
  const clock = vi.spyOn(Date, "now").mockImplementation(() => {
    now += 1_000;
    return now;
  });
  return () => clock.mockRestore();
}

const newTopic = (store: Store, projectId: number, title: string, epicId: number | null = null, status?: Status) =>
  records.createTopic(store, { projectId, epicId, title, ...(status && { status }) }, "human");

it("the tree has loose topics, then epics with their progress", () => {
  const store = openStore();
  const p = records.createProject(store, { title: "Acta", description: " For Alexandre " }, "human");
  const storage = records.createEpic(store, { projectId: p, title: "Storage" }, "human");
  const terminal = records.createEpic(store, { projectId: p, title: "Terminal" }, "human");
  const loose = newTopic(store, p, "Loose");
  const a = newTopic(store, p, "Encrypted storage", storage);
  const b = newTopic(store, p, "Snapshots", storage);
  const c = newTopic(store, p, "Dropped idea", storage);
  records.updateTopic(store, a, { status: "done" }, "human");
  records.updateTopic(store, c, { status: "dropped" }, "human");
  records.reorder(store, { record: { kind: "epic", id: terminal }, index: 0 }, "human");
  records.reorder(store, { record: { kind: "topic", id: b }, index: 0 }, "human");
  records.createProject(store, { title: "Other" }, "human");

  const tree = records.tree(store, p);
  expect(tree.looseTopics.map((t) => t.id)).toEqual([loose]);
  expect(tree.epics.map((e) => e.epic.id)).toEqual([terminal, storage]);
  expect(tree.epics[1]?.topics.map((t) => t.id)).toEqual([b, a, c]);
  expect(tree.epics[1]?.epic.progress).toEqual({ done: 1, total: 2 });
  expect(tree.project.progress).toEqual({ done: 1, total: 3 });
  expect(records.trees(store)[0]).toEqual(tree);
  expect(refusal(() => records.tree(store, 99))).toBe("not_found: P-99 not found");

  const page = records.topics(store, { projectId: p }, { limit: 2 });
  expect([page.total, page.items.map((t) => t.id)]).toEqual([4, [loose, b]]);
  expect(records.topics(store, { statuses: ["draft"] }).total).toBe(2);
  expect(records.topics(store, { epicId: null }).items.map((t) => t.id)).toEqual([loose]);
  expect(records.topics(store, { epicId: storage }).total).toBe(3);
  records.setDue(store, { record: { level: "topic", id: c }, dueOn: "2026-12-01" }, "human");
  records.setDue(store, { record: { level: "topic", id: b }, dueOn: "2026-12-02" }, "human");
  records.setDue(store, { record: { level: "topic", id: a }, dueOn: "2026-12-03" }, "human");
  const due = records.topics(store, { dueBefore: "2026-12-03" as never });
  expect(due.items.map((t) => t.id)).toEqual([c, b]);
});

it("order changes stamp only what moves, and stop at the ends", () => {
  const store = openStore();
  const { project } = levels(store);
  const [a, b, c] = ["A", "B", "C"].map((title) => newTopic(store, project, title)) as [number, number, number];
  const index = (id: number) => records.orderIndex(store, { kind: "topic", id });
  const first = index(a);
  records.reorder(store, { record: { kind: "topic", id: c }, index: first + 1 }, "claude");
  expect([a, c, b].map(index)).toEqual([first, first + 1, first + 2]);
  expect([a, b, c].map((id) => records.topic(store, id).updatedBy)).toEqual(["human", "claude", "claude"]);
  records.reorder(store, { record: { kind: "topic", id: a }, index: 99 }, "human");
  expect(index(a)).toBe(first + 2);
  records.reorder(store, { record: { kind: "topic", id: a }, index: -5 }, "human");
  expect(index(a)).toBe(0);
  const note = { kind: "note", id: 1 } as const;
  expect(refusal(() => records.reorder(store, { record: note, index: 0 }, "human"))).toMatch(/cannot be reordered/);
});

it("projects and epics are edited, an absent field stays", () => {
  const store = openStore();
  const { project, epic } = levels(store);
  records.updateProject(store, project, { description: " Tracker " }, "claude");
  expect(records.project(store, project)).toMatchObject({ title: "Acta", description: "Tracker", updatedBy: "claude" });
  records.updateEpic(store, epic, { title: " Shell ", state: "Waiting" }, "human");
  expect(records.epic(store, epic)).toMatchObject({ title: "Shell", description: "", state: "Waiting" });
  expect(refusal(() => records.updateEpic(store, epic, { title: " " }, "human"))).toMatch(/title must not be empty/);
});

it("what changes on a topic is in its timeline", () => {
  const store = openStore();
  const { project, epic, loose } = levels(store);
  const other = levels(store);
  records.updateTopic(store, loose, { status: "active", state: "Key in the keychain.", epicId: epic }, "claude");
  const now = records.topic(store, loose);
  expect(now).toMatchObject({ epicId: epic, position: 1, stateUpdatedBy: "claude", updatedBy: "claude" });
  const { uuid } = records.epic(store, epic);
  expect(events(store, loose, "created", "status", "state", "moved")).toEqual([
    { kind: "created", old: null, new: null },
    { kind: "status", old: "draft", new: "active" },
    { kind: "state", old: null, new: null },
    { kind: "moved", old: null, new: uuid },
  ]);
  const cross = refusal(() => records.updateTopic(store, loose, { epicId: other.epic }, "human"));
  expect(cross).toBe(`invalid: E-${other.epic} belongs to another project than P-${project}`);
  expect(refusal(() => records.updateTopic(store, loose, { status: "late" as Status }, "human"))).toMatch(/^invalid/);
  records.updateTopic(store, loose, { epicId: null }, "human");
  expect(events(store, loose, "moved").at(-1)).toEqual({ kind: "moved", old: uuid, new: null });
  // System events are not entries.
  expect(timeline.entries(store, loose).total).toBe(0);
  expect(
    refusal(() => timeline.log(store, { topicId: loose, kind: "system" as "progress", text: "x" }, "human")),
  ).toMatch(/written by Acta/);
});

it("a priority is one of four or none, written once, with its event", () => {
  const store = openStore();
  const { project, topic } = levels(store);
  const set = (priority: Priority | null) => records.updateTopic(store, topic, { priority }, "human");
  expect(records.topic(store, topic).priority).toBeNull();
  set("high");
  set("high");
  records.updateTopic(store, topic, { title: "Same priority" }, "human");
  expect(records.tree(store, project).epics[0]?.topics[0]?.priority).toBe("high");
  set(null);
  expect(events(store, topic, "priority")).toEqual([
    { kind: "priority", old: null, new: "high" },
    { kind: "priority", old: "high", new: null },
  ]);
  expect(refusal(() => set("urgent" as Priority))).toMatch(/^invalid/);
  const made = records.createTopic(store, { projectId: project, title: "Made so", priority: "low" }, "human");
  expect(records.topic(store, made).priority).toBe("low");
});

it("a due day is written once, with its event on a topic", () => {
  const store = openStore();
  const { project, epic, topic } = levels(store);
  const set = (level: "project" | "epic" | "topic", id: number, dueOn: string | null, by: "human" | "claude") =>
    records.setDue(store, { record: { level, id }, dueOn }, by);
  set("topic", topic, "2026-12-15", "claude");
  set("topic", topic, "2026-12-15", "human");
  expect(records.topic(store, topic)).toMatchObject({ dueOn: "2026-12-15", updatedBy: "claude" });
  set("topic", topic, null, "human");
  expect(events(store, topic, "due")).toEqual([
    { kind: "due", old: null, new: "2026-12-15" },
    { kind: "due", old: "2026-12-15", new: null },
  ]);
  set("epic", epic, "2026-12-15", "claude");
  set("project", project, "2026-12-16", "human");
  expect(records.epic(store, epic)).toMatchObject({ dueOn: "2026-12-15", updatedBy: "claude" });
  const tree = records.tree(store, project);
  expect([tree.project.dueOn, tree.epics[0]?.epic.dueOn]).toEqual(["2026-12-16", "2026-12-15"]);
  for (const bad of ["2100-01-01", "1999-12-31", "2026-02-30", "soon"]) {
    expect(refusal(() => set("topic", topic, bad, "human"))).toMatch(/2000 to 2099/);
  }
});

it("a timeline write is a write to the topic", () => {
  const store = openStore();
  const { project, loose } = levels(store);
  const real = ticking();
  const before = records.topic(store, loose).updatedAt;
  const { id } = timeline.log(store, { topicId: loose, kind: "progress", text: "Alexandre tried it" }, "claude");
  const logged = records.topic(store, loose);
  expect(logged.updatedAt).toBeGreaterThan(before);
  expect(logged.updatedBy).toBe("claude");
  expect(records.tree(store, project).looseTopics[0]?.updatedAt).toBe(logged.updatedAt);
  timeline.updateEntry(store, { id, kind: "progress", text: "Alexandre tried it twice" }, "human");
  const edited = records.topic(store, loose);
  expect(edited.updatedAt).toBeGreaterThan(logged.updatedAt);
  expect(edited.updatedBy).toBe("human");
  real();
});

it("log numbers entries and refreshes the state", () => {
  const store = openStore();
  const { project, loose: topicId } = levels(store);
  timeline.log(store, { topicId, kind: "discussion", text: "Alexandre prefers one file" }, "human");
  timeline.log(
    store,
    { topicId, kind: "decision", text: "Raw 32-byte key", state: "Raw key chosen.", status: "active" },
    "claude",
  );
  expect(timeline.entryBySeq(store, topicId, 2).text).toBe("Raw 32-byte key");
  expect(refusal(() => timeline.entryBySeq(store, topicId, 3))).toBe(`not_found: T-${topicId}#3 not found`);
  expect(records.topic(store, topicId)).toMatchObject({ state: "Raw key chosen.", status: "active" });
  const page = timeline.entries(store, topicId, {}, { limit: 1 });
  expect([page.total, page.items[0]?.seq]).toEqual([2, 2]);
  expect(timeline.entries(store, topicId, { beforeSeq: 2 }).items.map((e) => e.seq)).toEqual([1]);
  expect(timeline.entries(store, topicId, { kinds: ["decision"] }).total).toBe(1);
  expect(records.entryCounts(store, [topicId, project + 99])).toEqual({ [topicId]: 2 });
  expect(refusal(() => timeline.log(store, { topicId, kind: "progress", text: "  " }, "human"))).toMatch(/empty/);
});

it("an entry is edited in place, with what it said kept", () => {
  const store = openStore();
  const { loose } = levels(store);
  const before = timeline.log(store, { topicId: loose, kind: "progress", text: "Alexandre wrote this" }, "human");
  const edit = (id: number, kind: string, text: string) =>
    timeline.updateEntry(store, { id, kind: kind as "progress", text }, "claude");
  edit(before.id, "progress", " Alexandre wrote this ");
  expect(events(store, loose, "edited")).toEqual([]);
  edit(before.id, "decision", "Alexandre decided this");
  const after = timeline.entry(store, before.id);
  expect(after).toMatchObject({ kind: "decision", text: "Alexandre decided this", seq: before.seq });
  expect([after.author, after.updatedBy]).toEqual(["human", "claude"]);
  expect(events(store, loose, "edited")).toEqual([
    { kind: "edited", old: '{"kind":"progress","text":"Alexandre wrote this"}', new: "1" },
  ]);
  expect(refusal(() => edit(before.id, "progress", ""))).toMatch(/empty/);
  expect(refusal(() => edit(before.id, "system", "x"))).toMatch(/written by Acta/);
  expect(refusal(() => edit(9999, "progress", "x"))).toBe("not_found: TE-9999 not found");
  const event = timeline.entries(store, loose, { kinds: ["system"] }).items[0];
  expect(refusal(() => edit(event?.id ?? 0, "progress", "x"))).toMatch(/written by Acta/);
});

it("the last write of Claude Code names its topic", () => {
  const store = openStore();
  const { project, topic, loose } = levels(store);
  expect(records.lastAgentWrite(store, project)).toBeNull();
  timeline.log(store, { topicId: topic, kind: "progress", text: "Tried" }, "claude");
  records.updateTopic(store, topic, { description: "Mine" }, "human");
  expect(records.lastAgentWrite(store, project)).toMatchObject({ id: topic, title: "Embed the terminal" });
  trash(store, "topics", topic);
  expect(records.lastAgentWrite(store, project)).toBeNull();
  expect(records.recordExists(store, { level: "topic", id: topic })).toBe(true);
  expect(records.recordExists(store, { level: "topic", id: loose + 99 })).toBe(false);
});

// ---- notes ----

it("notes leave the inbox for a topic, an epic or nowhere, and come back", () => {
  const store = openStore();
  const { project, epic, topic } = levels(store);
  const n = [0, 1, 2].map((i) => notes.addNote(store, { projectId: project, text: `Note ${i}` }, "human"));
  const [a, b, c] = n as [number, number, number];
  expect(notes.inbox(store, project).items.map((x) => x.id)).toEqual([c, b, a]);
  notes.fileNotes(store, { notes: [a], to: { level: "topic", id: topic } }, "claude");
  notes.fileNotes(store, { notes: [b], to: { level: "epic", id: epic } }, "claude");
  notes.dismissNotes(store, [c], "human");
  expect([notes.inbox(store, project).total, records.projects(store)[0]?.inbox]).toEqual([0, 0]);
  expect(notes.filedNotes(store, project).items.map(noteFate)).toEqual([
    { kind: "dismissed" },
    { kind: "epic", id: epic },
    { kind: "topic", id: topic },
  ]);
  expect(notes.note(store, b).filedBy).toBe("claude");
  // One that another process filed since is refused, and nothing is written.
  const d = notes.addNote(store, { projectId: project, text: "Note 3" }, "human");
  expect(refusal(() => notes.dismissNotes(store, [d, a], "human"))).toBe(
    `invalid: N-${a} is no longer in the inbox (filed or dismissed since)`,
  );
  expect(notes.note(store, d).filedAt).toBeNull();
  for (const id of n) notes.unfileNote(store, id, "human");
  expect(notes.inbox(store, project).total).toBe(4);
  expect(notes.note(store, b)).toMatchObject({ filedAt: null, filedBy: null, filedEpicId: null });
  notes.updateNote(store, { id: a, text: " Changed " }, "claude");
  expect(notes.note(store, a)).toMatchObject({ text: "Changed", author: "human", updatedBy: "claude" });
});

it("a note becomes a topic of its project in one step", () => {
  const store = openStore();
  const { project } = levels(store);
  const other = levels(store);
  const id = notes.addNote(store, { projectId: project, text: "Weekly digest of decisions" }, "human");
  const count = () => records.topics(store, {}).total;
  const before = count();
  const elsewhere = { id, epicId: other.epic, title: "Weekly digest" };
  expect(refusal(() => notes.noteToTopic(store, elsewhere, "human"))).toMatch(/another project/);
  const foreign = { notes: [id], to: { level: "topic", id: other.topic } } as const;
  expect(refusal(() => notes.fileNotes(store, foreign, "human"))).toMatch(/belongs to another project than T-/);
  expect(count()).toBe(before);
  const topicId = notes.noteToTopic(store, { id, title: "Weekly digest" }, "human");
  expect(records.topic(store, topicId).projectId).toBe(project);
  expect(noteFate(notes.note(store, id))).toEqual({ kind: "topic", id: topicId });
});

it("a note's files follow where it is filed, and come back", () => {
  const store = openStore();
  const { project, epic, topic } = levels(store);
  const id = notes.addNote(store, { projectId: project, text: "See the plan" }, "claude");
  const file = insertAttachment(store, { project_id: project, note_id: id });
  const at = () =>
    store.get(
      "SELECT note_id, entry_id, topic_id, epic_id, moved_from_note_id AS origin FROM attachments WHERE id = ?",
      file,
    );
  const nowhere = { note_id: null, entry_id: null, topic_id: null, epic_id: null, origin: id };
  const inNote = { ...nowhere, note_id: id, origin: null };

  const entry = notes.noteToEntry(store, { id, topicId: topic }, "human");
  expect(entry).toMatchObject({ kind: "discussion", text: "See the plan", author: "claude" });
  expect(at()).toEqual({ ...nowhere, entry_id: entry.id });
  const filed = notes.note(store, id);
  notes.unfileNote(store, id, "human");
  expect(at()).toEqual(inNote);
  notes.restoreNoteFate(store, filed, "human");
  expect(at()).toEqual({ ...nowhere, entry_id: entry.id });
  expect(notes.note(store, id)).toMatchObject({ filedAt: filed.filedAt, filedBy: "human", filedTopicId: topic });
  // Filed again, whole and twice over: the topic takes the files, not the entry of the first time.
  notes.unfileNote(store, id, "human");
  notes.fileNotes(store, { notes: [id, id], to: { level: "topic", id: topic } }, "human");
  const again = notes.note(store, id);
  notes.unfileNote(store, id, "human");
  notes.restoreNoteFate(store, again, "human");
  expect(at()).toEqual({ ...nowhere, topic_id: topic });
  notes.unfileNote(store, id, "human");
  store.write(() => store.run("UPDATE notes SET filed_entry_id = ? WHERE id = ?", entry.id, id));
  notes.restoreNoteFate(store, filed, "human");
  // The entry deleted since: the topic takes the files.
  notes.unfileNote(store, id, "human");
  trash(store, "entries", entry.id);
  notes.restoreNoteFate(store, filed, "human");
  expect(at()).toEqual({ ...nowhere, topic_id: topic });

  notes.unfileNote(store, id, "human");
  notes.fileNotes(store, { notes: [id], to: { level: "epic", id: epic } }, "human");
  expect(at()).toEqual({ ...nowhere, epic_id: epic });
  notes.unfileNote(store, id, "human");
  notes.dismissNotes(store, [id], "human");
  expect(at()).toEqual(inNote);
});

it("a topic whose epic alone is in the trash can still be written", () => {
  const store = openStore();
  const { epic, topic } = levels(store);
  const { uuid } = records.epic(store, epic);
  trash(store, "epics", epic);
  timeline.log(store, { topicId: topic, kind: "progress", text: "Still here" }, "claude");
  records.updateTopic(store, topic, { title: "Renamed" }, "human");
  expect(refusal(() => records.updateTopic(store, topic, { epicId: epic }, "human"))).toMatch(/not_found/);
  records.updateTopic(store, topic, { epicId: null }, "human");
  expect(records.topic(store, topic)).toMatchObject({ title: "Renamed", epicId: null });
  expect(events(store, topic, "moved")).toEqual([{ kind: "moved", old: uuid, new: null }]);
});

it("the state keeps who wrote it, and positions start over in each project", () => {
  const store = openStore();
  const { loose } = levels(store);
  records.updateTopic(store, loose, { state: "Waiting" }, "claude");
  const { stateUpdatedAt } = records.topic(store, loose);
  records.updateTopic(store, loose, { title: "Other", state: " Waiting " }, "human");
  expect(records.topic(store, loose)).toMatchObject({ stateUpdatedBy: "claude", stateUpdatedAt, updatedBy: "human" });
  expect(records.epic(store, levels(store).epic).position).toBe(0);
});

it("the topic Claude Code wrote to last is by entry or by edit", () => {
  const store = openStore();
  const { project, topic, loose } = levels(store);
  const real = ticking();
  const last = () => records.lastAgentWrite(store, project)?.id;
  expect(records.lastAgentWrite(store, project)).toBeNull();
  timeline.log(store, { topicId: topic, kind: "progress", text: "One" }, "claude");
  // The human's edit after it does not hide the entry.
  records.updateTopic(store, topic, { title: "Terminal" }, "human");
  expect(last()).toBe(topic);
  records.updateTopic(store, loose, { title: "Loose end" }, "claude");
  expect(last()).toBe(loose);
  trash(store, "topics", loose);
  expect(last()).toBe(topic);
  real();
});
