import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { commands, queries } from "../src/core/api.ts";
import type { IsoDate } from "../src/core/date.ts";
import { canonical } from "../src/core/folder-path.ts";
import { noteFate, type RecordRef } from "../src/core/model.ts";
import * as filing from "../src/core/store/filing.ts";
import * as folders from "../src/core/store/folders.ts";
import * as notes from "../src/core/store/notes.ts";
import * as people from "../src/core/store/people.ts";
import * as questions from "../src/core/store/questions.ts";
import * as records from "../src/core/store/records.ts";
import { saveText } from "../src/core/store/revise.ts";
import * as timeline from "../src/core/store/timeline.ts";
import { applyStep, matches } from "../src/core/undo.ts";
import { History } from "../src/renderer/history.ts";
import * as steps from "../src/renderer/steps.ts";

import { levels, openStore, refusal, tempDir } from "./helpers.ts";

const H = "human" as const;
const day = (text: string) => text as IsoDate;

function setup() {
  const store = openStore();
  const go = (step: steps.DataChange["undo"]) => applyStep(store, step, queries, commands);
  /** Undone, redone, undone again: each way finds what the other left. */
  const both = <T>(change: steps.DataChange, read: () => T): T[] => {
    const seen = [read()];
    for (const step of [change.undo, change.redo, change.undo]) {
      expect(go(step)).toBe(true);
      seen.push(read());
    }
    return seen;
  };
  const twice = <T>(before: T, after: T) => [after, before, after, before];
  return { store, go, both, twice, ...levels(store) };
}

describe("a step", () => {
  it("compares only what it says, at every depth", () => {
    expect(matches({ a: 1, b: { c: 2, d: 3 } }, { b: { c: 2 } })).toBe(true);
    expect(matches({ b: null }, { b: { c: 2 } })).toBe(false);
    expect(matches([{ id: 1, x: 1 }], [{ id: 1 }])).toBe(true);
    expect(matches([{ id: 1 }, { id: 2 }], [{ id: 1 }])).toBe(false);
  });

  it("is refused whole when it names what is not there", () => {
    const { store, project } = setup();
    const call = (name: string) => () =>
      applyStep(store, { expect: [], calls: [{ name, args: { id: project } }] }, queries, commands);
    expect(refusal(call("nothing"))).toMatch(/^invalid/);
    expect(refusal(call("toString"))).toMatch(/^invalid/);
    // A query is not a command.
    expect(refusal(call("records.project"))).toMatch(/^invalid/);
  });

  it("writes nothing when one of its commands no longer can", () => {
    const { store, go, topic } = setup();
    const calls = [
      { name: "records.updateTopic", args: { id: topic, patch: { title: "Half" } } },
      { name: "records.updateTopic", args: { id: 999, patch: { title: "Gone" } } },
    ];
    expect(go({ expect: [], calls })).toBe(false);
    expect(records.topic(store, topic).title).toBe("Embed the terminal");
  });

  it("leaves what changed since as it is", () => {
    const { store, go, project, topic, onTopic } = setup();
    records.updateTopic(store, topic, { title: "Mine" }, H);
    const change = steps.titleChange(project, onTopic, "Embed the terminal", "Mine");
    records.updateTopic(store, topic, { title: "Claude Code's" }, "claude");
    expect(go(change.undo)).toBe(false);
    expect(records.topic(store, topic).title).toBe("Claude Code's");
  });
});

describe("undo and redo", () => {
  it("of a record's title, texts, status, epic, date and place", () => {
    const { store, both, twice, project, epic, topic, loose, onTopic, onEpic } = setup();
    const read = () => records.topic(store, topic);

    records.updateEpic(store, epic, { title: "Shell" }, H);
    const renamed = steps.titleChange(project, onEpic, "Terminal", "Shell");
    expect(both(renamed, () => records.epic(store, epic).title)).toEqual(twice("Terminal", "Shell"));

    saveText(store, { owner: onTopic, field: "description", text: "New ", base: "" }, H);
    const described = steps.textChange(project, onTopic, "description", "", "New ");
    expect(both(described, () => read().description)).toEqual(twice("", "New"));

    records.updateTopic(store, topic, { status: "done" }, H);
    const done = steps.statusChange(project, topic, "planned", "done");
    expect(both(done, () => read().status)).toEqual(twice("planned", "done"));

    records.updateTopic(store, topic, { priority: "high" }, H);
    const ranked = steps.priorityChange(project, topic, null, "high");
    expect(both(ranked, () => read().priority)).toEqual(twice<string | null>(null, "high"));

    records.updateTopic(store, topic, { epicId: null }, H);
    expect(both(steps.epicChange(project, topic, epic, null), () => read().epicId)).toEqual(twice(epic, null));

    records.setDue(store, { record: onTopic, dueOn: day("2026-12-31") }, H);
    const due = steps.dueChange(project, onTopic, null, day("2026-12-31"));
    expect(both(due, () => read().dueOn)).toEqual(twice<string | null>(null, "2026-12-31"));

    const links = [{ name: "Dev", url: "https://dev.example.com/" }];
    records.setLinks(store, { projectId: project, links }, H);
    const linked = steps.linksChange(project, [], links);
    expect(both(linked, () => records.project(store, project).links)).toEqual(twice<typeof links>([], links));

    const other = records.createTopic(store, { projectId: project, title: "Second" }, H);
    const ref: RecordRef = { kind: "topic", id: other };
    const from = records.orderIndex(store, ref);
    records.reorder(store, { record: ref, index: 0 }, H);
    const order = steps.orderChange(project, ref, from, 0);
    expect(both(order, () => records.orderIndex(store, ref))).toEqual(twice(from, 0));
    expect(records.topic(store, loose).title).toBe("Loose");
  });

  it("of what is reported, and to whom", () => {
    const { store, both, twice, project, topic } = setup();
    const id = people.createContact(store, { name: "Alexandre", level: { projectId: project, epicId: null } }, H);
    const record = { kind: "topic", id: topic } as const;
    const report = () => records.topic(store, topic).report;
    const before = report();
    people.setReportTo(store, { record, contactId: id }, H);
    expect(both(steps.reportChange(project, record, before, id), () => report().to?.id ?? null)).toEqual(
      twice<number | null>(null, id),
    );
    people.setReportTo(store, { record, contactId: id }, H);
    people.setReported(store, { record, reported: true }, H);
    const reported = steps.reportedChange(project, record, id, true);
    expect(both(reported, () => report().at !== null)).toEqual(twice(false, true));
  });

  it("of something made, and of something deleted", () => {
    const { store, go, project } = setup();
    const id = records.createTopic(store, { projectId: project, title: "New" }, H);
    const change = steps.created(project, { kind: "topic", id });
    const there = () => refusal(() => records.topic(store, id)) === "no error";
    expect([go(change.undo), there(), go(change.redo), there()]).toEqual([true, false, true, true]);
    expect(go(steps.deleted(project, { kind: "topic", id }).redo)).toBe(true);
    expect(there()).toBe(false);
  });

  it("of an entry and of a question, answer included", () => {
    const { store, both, twice, topic, onTopic, project } = setup();
    const { id } = timeline.log(store, { topicId: topic, kind: "discussion", text: "a" }, H);
    const before = timeline.entry(store, id);
    timeline.updateEntry(store, { id, kind: "decision", text: "b" }, H);
    const edited = steps.entryChange(project, before, { kind: "decision", text: "b" });
    expect(both(edited, () => timeline.entry(store, id).kind)).toEqual(twice("discussion", "decision"));

    const q = questions.ask(store, { owner: onTopic, text: "When?" }, H);
    const asked = questions.question(store, q);
    questions.answer(store, { id: q, answer: "Friday" }, H);
    const change = steps.questionChange(asked, questions.question(store, q));
    const state = () => [questions.question(store, q).status, questions.question(store, q).answer].join();
    expect(both(change, state)).toEqual(twice("open,", "answered,Friday"));
  });

  it("of a contact: its details, its level, its merge", () => {
    const { store, both, twice, topic, project } = setup();
    const inProject = { projectId: project, epicId: null };
    const make = (name: string) => people.createContact(store, { name, level: inProject }, H);
    const [a, b] = [make("Alexandre"), make("Alexandre D")];
    const read = () => people.contactAny(store, a);

    const before = read();
    people.updateContact(store, a, { jobTitle: "Legal" }, H);
    const detail = steps.contactChange(before, { jobTitle: "Legal" });
    expect(both(detail, () => read().jobTitle)).toEqual(twice<string | null>(null, "Legal"));

    const all = { projectId: null, epicId: null };
    const placed = read();
    people.moveContact(store, { id: a, level: all }, H);
    expect(both(steps.contactMove(placed, all), () => read().level.projectId)).toEqual(
      twice<number | null>(project, null),
    );

    people.markDistinct(store, { a, b });
    expect(both(steps.keptApart(a, b), () => people.isDistinct(store, { a, b }))).toEqual(twice(false, true));

    people.setReportTo(store, { record: { kind: "topic", id: topic }, contactId: a }, H);
    const into = people.contactAny(store, b);
    const ties = { from: people.contactTies(store, a), into: people.contactTies(store, b) };
    const trace = people.mergeContacts(store, { from: a, into: b }, H);
    const change = steps.merged({ from: a, before: into, after: people.contactAny(store, b), ties, trace });
    expect(both(change, () => records.topic(store, topic).report.to?.id)).toEqual(twice(a, b));
  });

  it("of a note's filing, wherever it went", () => {
    const { store, go, project, epic, topic, onTopic } = setup();
    const places: filing.FilingPlace[] = [
      { kind: "topic", epicId: epic },
      { kind: "epic" },
      { kind: "entry", topicId: topic },
      { kind: "question", owner: onTopic },
    ];
    for (const to of places) {
      const id = notes.addNote(store, { projectId: project, text: "## Ship it\n\nSoon" }, H);
      const { created, carried, note } = filing.fileNoteAt(store, { id, to }, H);
      const fate = noteFate(note);
      expect(fate.kind).not.toBe("open");
      const change = steps.filingChange(note, { created, carried, answered: null });
      expect(go(change.undo)).toBe(true);
      expect(noteFate(notes.note(store, id)).kind).toBe("open");
      expect(go(change.redo)).toBe(true);
      expect(noteFate(notes.note(store, id))).toEqual(fate);
      // Undone twice: the note is back already.
      expect([go(change.undo), go(change.undo)]).toEqual([true, false]);
    }
    expect(records.trees(store)[0]?.epics).toHaveLength(1);
  });

  it("of an answer given by a note", () => {
    const { store, go, project, onTopic } = setup();
    const q = questions.ask(store, { owner: onTopic, text: "When?" }, H);
    const id = filing.captureNote(store, { projectId: project, text: "Friday", answers: q }, H);
    const { answered: before, note } = filing.fileNoteAt(store, { id, to: { kind: "answer" } }, H);
    if (!before) throw new Error("the question as it was");
    const answered = { before, after: questions.question(store, q) };
    const change = steps.filingChange(note, { created: null, carried: null, answered });
    expect(answered.after.answer).toBe("Friday");
    expect(go(change.undo)).toBe(true);
    expect(questions.question(store, q)).toMatchObject({ status: "open", answer: null });
    expect(notes.note(store, id).answersId).toBe(q);
    expect(go(change.redo)).toBe(true);
    expect(questions.question(store, q)).toMatchObject({ status: "answered", answer: "Friday" });
  });

  it("of a note's text and person", () => {
    const { store, both, twice, project } = setup();
    const id = notes.addNote(store, { projectId: project, text: "a" }, H);
    const before = notes.note(store, id);
    notes.updateNote(store, { id, text: "b" }, H);
    expect(both(steps.noteTextChange(before, "b "), () => notes.note(store, id).text)).toEqual(twice("a", "b"));
  });

  it("of a folder: its name, its commits, its place, the active one", () => {
    const { store, both, twice, project, onProject } = setup();
    const dir = canonical(tempDir());
    const at = (name: string) => {
      fs.mkdirSync(path.join(dir, name));
      return canonical(path.join(dir, name));
    };
    const [one, two, moved] = [at("one"), at("two"), at("moved")];
    const id = folders.addFolder(store, { owner: onProject, path: one }, H);
    const other = folders.addFolder(store, { owner: onProject, path: two }, H);
    const read = () => folders.folder(store, id);

    const before = read();
    folders.setFolderName(store, { id, name: "Main" }, H);
    expect(both(steps.folderChange(before, { name: "Main" }), () => read().name)).toEqual(
      twice<string | null>(before.name, "Main"),
    );
    const patch = { commitMode: "commit", commitAsUser: true, commitOnDefault: false } as const;
    const plain = read();
    folders.setCommitSettings(store, { id, mode: "commit", asUser: true, onDefault: false }, H);
    expect(both(steps.folderChange(plain, patch), () => read().commitMode)).toEqual(twice(plain.commitMode, "commit"));

    folders.setFolderPath(store, { id, path: moved }, H);
    expect(both(steps.folderPaths(project, [{ id, from: one, to: moved }]), () => read().path)).toEqual(
      twice(one, moved),
    );
    const active = () => records.project(store, project).activeFolderId;
    const was = active();
    folders.setActiveFolder(store, { owner: onProject, folderId: other }, H);
    expect(both(steps.activeChange(project, onProject, was, other), active)).toEqual(twice<number | null>(was, other));
  });

  it("of how Claude Code commits from one page", () => {
    const { store, both, twice, project, onProject, onTopic } = setup();
    const folderId = folders.addFolder(store, { owner: onProject, path: canonical(tempDir()) }, H);
    const at = { owner: onTopic, folderId };
    const rules = { mode: "push", as_user: null, on_default: false } as const;
    commands["commits.setPageRules"](store, { ...at, rules });
    const mode = () => queries["commits.modes"](store, { owner: onTopic })[folderId];
    expect(both(steps.pageCommits(project, at, null, rules), mode)).toEqual(twice("manual", "push"));
  });
});

describe("what someone else did since", () => {
  const people3 = (store: ReturnType<typeof openStore>, projectId: number) =>
    ["Alexandre", "Alexandre D", "Alexandre M"].map((name) =>
      people.createContact(store, { name, level: { projectId, epicId: null } }, H),
    ) as [number, number, number];

  it("is not undone with a merge", () => {
    const { store, go, project, topic } = setup();
    const [a, b] = people3(store, project);
    people.setReportTo(store, { record: { kind: "topic", id: topic }, contactId: a }, H);
    const merge = () => {
      const before = people.contact(store, b);
      const ties = { from: people.contactTies(store, a), into: people.contactTies(store, b) };
      const trace = people.mergeContacts(store, { from: a, into: b }, H);
      return steps.merged({ from: a, before, after: people.contact(store, b), ties, trace });
    };
    const first = merge();
    people.updateContact(store, b, { jobTitle: "Legal" }, H);
    expect(go(first.undo)).toBe(false);
    expect(people.contact(store, b).jobTitle).toBe("Legal");
    people.updateContact(store, b, { jobTitle: null }, H);
    expect(go(first.undo)).toBe(true);
    // Named somewhere more: merging again would forget it at the next undo.
    const owner = { level: "topic", id: topic } as const;
    const q = questions.ask(store, { owner, text: "When?", askedTo: a }, H);
    expect(go(first.redo)).toBe(false);
    // The other as much as the first.
    questions.editQuestion(store, { id: q, askedTo: b }, H);
    expect(go(first.redo)).toBe(false);
    questions.editQuestion(store, { id: q, askedTo: null }, H);
    people.markDistinct(store, { a, b });
    expect(go(first.redo)).toBe(false);
    people.clearDistinct(store, { a, b });
    expect([go(first.redo), go(first.undo)]).toEqual([true, true]);
  });

  it("is not undone with a report", () => {
    const { store, go, project, topic } = setup();
    const [a, b] = people3(store, project);
    const record = { kind: "topic", id: topic } as const;
    const report = () => records.topic(store, topic).report;
    const none = report();
    people.setReportTo(store, { record, contactId: a }, H);
    const given = steps.reportChange(project, record, none, a);
    people.setReported(store, { record, reported: true }, H);
    const told = steps.reportedChange(project, record, a, true);
    // Reported since: taking the person away would forget it.
    expect(go(given.undo)).toBe(false);
    people.setReportTo(store, { record, contactId: b }, H);
    people.setReported(store, { record, reported: true }, H);
    expect(go(told.undo)).toBe(false);
    expect(report()).toMatchObject({ to: { id: b } });
    // Back to someone it had been reported to.
    const was = report();
    people.setReportTo(store, { record, contactId: null }, H);
    const cleared = steps.reportChange(project, record, was, null);
    expect(go(cleared.undo)).toBe(true);
    expect(report().at).not.toBeNull();
    expect(go(cleared.redo)).toBe(true);
  });

  it("is not undone with a question: its place in the list", () => {
    const { store, go, project, onTopic } = setup();
    const [a, b, c] = ["A?", "B?", "C?"].map((text) => questions.ask(store, { owner: onTopic, text }, H)) as [
      number,
      number,
      number,
    ];
    const order = () => questions.questionsOf(store, onTopic).map(({ id }) => id);
    const before = questions.question(store, a);
    questions.editQuestion(store, { id: a, text: "A, really?" }, H);
    const edited = steps.questionChange(before, questions.question(store, a));
    questions.reorderQuestion(store, { id: a, index: 2 }, H);
    const moved = steps.questionOrder(project, a, 0, 2);
    expect(go(edited.undo)).toBe(true);
    expect(order()).toEqual([b, c, a]);
    questions.reorderQuestion(store, { id: a, index: 1 }, H);
    expect(go(moved.undo)).toBe(false);
    expect(order()).toEqual([b, a, c]);
  });

  it("leaves a topic without the person a filed note gave it", () => {
    const { store, go, project, topic } = setup();
    const [a] = people3(store, project);
    const id = filing.captureNote(store, { projectId: project, text: "Tell them", reportTo: a }, H);
    const { created, carried, note } = filing.fileNoteAt(store, { id, to: { kind: "entry", topicId: topic } }, H);
    const change = steps.filingChange(note, { created, carried, answered: null });
    const to = () => records.topic(store, topic).report.to?.id ?? null;
    expect(to()).toBe(a);
    expect([go(change.undo), to(), go(change.redo), to()]).toEqual([true, null, true, a]);
  });
});

describe("what the app remembers", () => {
  const change = (projectId: number | null) => ({ projectId, undo: () => {}, redo: () => {} });

  it("gives a project its own changes and those of none, latest first", () => {
    const history = new History();
    const [one, two, any] = [change(1), change(2), change(null)];
    for (const each of [one, any, two]) history.push(each);
    expect(history.last("undo", 1)).toBe(any);
    history.settle(any, "undo", true);
    expect(history.last("undo", 1)).toBe(one);
    expect(history.last("redo", 2)).toBe(any);
    expect(history.last("undo", null)).toBe(two);
  });

  it("forgets what can no longer be applied, and what was undone once something new is done", () => {
    const history = new History();
    const [a, b, c] = [change(1), change(1), change(1)];
    history.push(a);
    history.push(b);
    history.settle(b, "undo", false);
    expect(history.last("redo", 1)).toBeUndefined();
    history.settle(a, "undo", true);
    history.push(c);
    expect(history.last("redo", 1)).toBeUndefined();
  });

  it("keeps a hundred a project", () => {
    const history = new History();
    const first = change(1);
    const other = change(2);
    history.push(other);
    history.push(first);
    for (let i = 0; i < 100; i++) history.push(change(1));
    expect(history.has(first)).toBe(false);
    expect(history.has(other)).toBe(true);
  });
});
