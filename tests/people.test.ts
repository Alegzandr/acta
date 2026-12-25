import { describe, expect, it } from "vitest";
import type { IsoDate } from "../src/core/date.ts";
import { ALL_PROJECTS, type ContactLevel, noteFate, type Owner, type RecordRef } from "../src/core/model.ts";
import * as notes from "../src/core/store/notes.ts";
import { attentionLines, overview } from "../src/core/store/overview.ts";
import * as people from "../src/core/store/people.ts";
import * as questions from "../src/core/store/questions.ts";
import * as records from "../src/core/store/records.ts";
import * as seen from "../src/core/store/seen.ts";
import type { Store } from "../src/core/store/store.ts";
import * as timeline from "../src/core/store/timeline.ts";
import { events, insert, insertTranscript, levels, openStore, refusal, trash, untrash } from "./helpers.ts";

function setup() {
  const store = openStore();
  const all = levels(store);
  const { project: projectId, epic: epicId } = all;
  return {
    store,
    ...all,
    inProject: { projectId, epicId: null },
    inEpic: { projectId, epicId },
    contact: (name: string, level: ContactLevel) => people.createContact(store, { name, level }, "human"),
    ask: (owner: Owner, text: string, askedTo: number | null = null, expectedOn: string | null = null) =>
      questions.ask(store, { owner, text, askedTo, expectedOn }, "claude"),
    reportTo: (record: RecordRef, contactId: number | null) =>
      people.setReportTo(store, { record, contactId }, "human"),
    level: (id: number) => people.contact(store, id).level,
  };
}

const day = (text: string) => text as IsoDate;

describe("questions", () => {
  it("are asked, edited, answered, dropped and reopened", () => {
    const { store, topic, onTopic, inProject, contact, ask } = setup();
    const marie = contact("  Marie   Dubois ", inProject);
    expect(people.contact(store, marie).name).toBe("Marie Dubois");
    const q = ask(onTopic, "  Can we keep the v1 export\nuntil March? ", marie, "2026-12-04");
    const read = () => questions.question(store, q);
    expect(read()).toMatchObject({
      text: "Can we keep the v1 export until March?",
      askedTo: { id: marie, name: "Marie Dubois", inTrash: false },
      ...{ expectedOn: "2026-12-04", status: "open", createdBy: "claude", owner: onTopic },
    });
    expect(records.topic(store, topic).updatedBy).toBe("claude");
    expect(seen.unread(store)).toMatchObject({ topics: [topic], questions: [{ id: q, owner: onTopic }] });
    expect(seen.markSeen(store, { kind: "question", id: q })).toBe(true);
    expect(seen.unread(store).questions).toEqual([]);

    expect(refusal(() => ask(onTopic, "x".repeat(301)))).toBe(
      "invalid: a question is 301 chars; the limit is 300. Shorten it.",
    );
    expect(refusal(() => ask(onTopic, " \n "))).toMatch(/must not be empty/);
    expect(refusal(() => ask(onTopic, "When?", null, "2100-01-01"))).toMatch(/2000 to 2099/);
    expect(refusal(() => questions.answer(store, { id: q, answer: "a".repeat(1501) }, "human"))).toMatch(/1500/);

    questions.editQuestion(store, { id: q, text: "Can we keep v1?", askedTo: null }, "human");
    expect(read()).toMatchObject({ text: "Can we keep v1?", askedTo: null });
    questions.setExpected(store, { id: q, expectedOn: null }, "human");
    expect(read().expectedOn).toBeNull();
    questions.answer(store, { id: q, answer: "Yes, until 31 March." }, "human");
    expect(read()).toMatchObject({ status: "answered", resolvedBy: "human", decisionEntryId: null });
    questions.reopenQuestion(store, q, "claude");
    const reopened = { status: "open", resolvedAt: null, resolvedBy: null, answer: "Yes, until 31 March." };
    expect(read()).toMatchObject(reopened);
    questions.dropQuestion(store, q, "claude");
    expect(read()).toMatchObject({ status: "dropped", resolvedBy: "claude" });
  });

  it("log their answer as a decision, in one step and once", () => {
    const { store, topic, loose, epic, onTopic, onEpic, onLoose, ask } = setup();
    const q = ask(onTopic, "Can the export leave the EU?");
    const answer = (id: number, text: string, logDecision = true) =>
      questions.answer(store, { id, answer: text, logDecision }, "human");
    const entry = answer(q, "Yes, inside the EEA only.");
    expect(entry).toMatchObject({
      ...{ kind: "decision", author: "human", topicId: topic },
      text: "> Can the export leave the EU?\n\nYes, inside the EEA only.",
    });
    const first = questions.question(store, q);
    expect(first.decisionEntryId).toBe(entry?.id);
    expect(refusal(() => answer(q, "Corrected."))).toBe(`invalid: Q-${q} is already logged as T-${topic}#1`);
    // A correction keeps when and by whom it was answered.
    questions.answer(store, { id: q, answer: "Yes, EEA only." }, "claude");
    const { resolvedAt, resolvedBy } = first;
    expect(questions.question(store, q)).toMatchObject({ answer: "Yes, EEA only.", resolvedAt, resolvedBy });

    const onE = ask(onEpic, "Budget for the disks?");
    expect(refusal(() => answer(onE, "200 EUR"))).toBe(
      `invalid: log_decision needs a question on a topic; Q-${onE} is on E-${epic}`,
    );
    expect(questions.question(store, onE).status).toBe("open");
    // The entry fails, so the answer is not kept.
    const q2 = ask(onLoose, "Which disk?");
    trash(store, "topics", loose);
    expect(refusal(() => answer(q2, "The big one"))).toBe(`not_found: T-${loose} not found`);
    expect(questions.question(store, q2)).toMatchObject({ status: "open", answer: null });
  });

  it("are late at every level once their day has passed", () => {
    const { store, project, epic, topic, loose, onProject, onEpic, onTopic, onLoose, ask } = setup();
    const today = day("2026-11-22");
    const a = ask(onProject, "Who pays?", null, "2026-11-12");
    const b = ask(onEpic, "Which cloud?", null, "2026-11-20");
    const c = ask(onTopic, "Format?", null, "2026-11-21");
    ask(onTopic, "Due today", null, "2026-11-22");
    ask(onLoose, "Undated");
    const done = ask(onLoose, "Done", null, "2026-11-01");
    questions.answer(store, { id: done }, "human");
    const late = (scope: questions.Scope) =>
      questions.lateAnswers(store, scope, today).map((x) => [x.questionId, x.days]);
    expect(late({ level: "project", id: project })).toEqual([
      [a, 10],
      [b, 2],
      [c, 1],
    ]);
    expect(late({ level: "epic", id: epic })).toEqual([
      [b, 2],
      [c, 1],
    ]);
    const o = overview(store, { level: "project", id: project }, today);
    expect([o.answersLate, attentionLines(o)]).toEqual([3, 1]);
    expect(questions.openQuestionsByTopic(store, project, today)).toEqual([
      { topicId: topic, open: 2, overdue: 1 },
      { topicId: loose, open: 1, overdue: 0 },
    ]);
  });

  it("keep an order, and move to another owner of their project", () => {
    const { store, epic, onTopic, onEpic, ask } = setup();
    const other = levels(store);
    const [a, b, c] = [ask(onTopic, "A?"), ask(onTopic, "B?"), ask(onTopic, "C?")];
    const order = () => questions.questionsOf(store, onTopic).map((q) => q.id);
    questions.reorderQuestion(store, { id: c, index: 0 }, "human");
    expect(order()).toEqual([c, a, b]);
    questions.answer(store, { id: a }, "human");
    expect(order()).toEqual([c, b, a]);
    expect(refusal(() => questions.reorderQuestion(store, { id: a, index: 0 }, "human"))).toMatch(/is closed/);
    questions.moveQuestion(store, { id: b, to: onEpic }, "human");
    expect(questions.question(store, b)).toMatchObject({ owner: onEpic, position: 0 });
    expect(refusal(() => questions.moveQuestion(store, { id: b, to: other.onProject }, "human"))).toBe(
      `invalid: P-${other.project} belongs to another project than Q-${b}`,
    );
    const find = (filter: questions.QuestionFilter) =>
      questions.findQuestions(store, records.epic(store, epic).projectId, filter).map((q) => q.id);
    expect(find({ epicId: epic, statuses: ["open"] })).toEqual([b, c]);
    expect(find({ owner: onTopic })).toEqual([c, a]);
  });

  it("mark their owner as written, at each write", () => {
    const { store, epic, topic, onTopic, onEpic, ask } = setup();
    const [a, b] = [ask(onTopic, "A?"), ask(onTopic, "B?")];
    const writes: [string, () => unknown][] = [
      ["edit", () => questions.editQuestion(store, { id: a, text: "A, again?" }, "claude")],
      ["expect", () => questions.setExpected(store, { id: a, expectedOn: "2026-12-04" }, "claude")],
      ["reorder", () => questions.reorderQuestion(store, { id: b, index: 0 }, "claude")],
      ["answer", () => questions.answer(store, { id: a }, "claude")],
      ["reopen", () => questions.reopenQuestion(store, a, "claude")],
      ["drop", () => questions.dropQuestion(store, a, "claude")],
      ["put", () => questions.putQuestion(store, questions.question(store, a), "claude")],
      ["move", () => questions.moveQuestion(store, { id: a, to: onEpic }, "claude")],
    ];
    for (const [name, write] of writes) {
      records.updateTopic(store, topic, {}, "human");
      write();
      expect([name, records.topic(store, topic).updatedBy]).toEqual([name, "claude"]);
    }
    // The new owner of a move or of an undo too.
    expect(records.epic(store, epic).updatedBy).toBe("claude");
    const onE = questions.question(store, a);
    questions.moveQuestion(store, { id: a, to: onTopic }, "human");
    records.updateEpic(store, epic, {}, "human");
    questions.putQuestion(store, onE, "claude");
    expect(records.epic(store, epic).updatedBy).toBe("claude");
  });

  it("reopen at the end, keep their first place, and are sorted by owner", () => {
    const { store, project, onProject, onEpic, onTopic, ask } = setup();
    const [a, b, c] = [ask(onTopic, "A?"), ask(onTopic, "B?"), ask(onTopic, "C?")];
    questions.dropQuestion(store, a, "human");
    questions.reopenQuestion(store, a, "human");
    expect(questions.questionsOf(store, onTopic).map((q) => q.id)).toEqual([b, c, a]);
    questions.reorderQuestion(store, { id: a, index: 0 }, "human");
    // Numbered from the lowest in use: 1, since the first one left 0.
    expect(questions.questionsOf(store, onTopic).map((q) => [q.id, q.position])).toEqual([
      [a, 1],
      [b, 2],
      [c, 3],
    ]);
    const onE = ask(onEpic, "Epic?");
    const onP = ask(onProject, "Project?");
    expect(questions.findQuestions(store, project).map((q) => q.id)).toEqual([onP, onE, a, b, c]);
  });

  it("are put back exactly as they were", () => {
    const { store, onTopic, onEpic, inProject, contact, ask } = setup();
    const marie = contact("Marie", inProject);
    const q = ask(onTopic, "Keep v1?", marie, "2026-12-04");
    ask(onTopic, "Second?");
    const before = questions.question(store, q);
    const entry = questions.answer(store, { id: q, answer: "Yes.", logDecision: true }, "human");
    const undo = () => {
      questions.putQuestion(store, before, "human");
      const { updatedAt: _, updatedBy: __, ...now } = questions.question(store, q);
      expect(before).toMatchObject(now);
    };
    undo();
    // The entry is the caller's to delete.
    expect(timeline.entry(store, entry?.id ?? 0).text).toContain("Yes.");
    questions.moveQuestion(store, { id: q, to: onEpic }, "human");
    undo();
  });
});

describe("notes and questions", () => {
  it("a note is filed as the answer it gives", () => {
    const { store, project, epic, onProject, onEpic, ask } = setup();
    const other = levels(store);
    const note = (text: string) => notes.addNote(store, { projectId: project, text }, "human");
    const link = (id: number, questionId: number | null) => notes.setNoteAnswers(store, { id, questionId }, "human");
    const q = ask(onEpic, "Which cipher for backups?");
    const foreign = ask(other.onProject, "Elsewhere?");
    const n = note("Alexandre: AES-256-GCM");
    expect(refusal(() => link(n, foreign))).toBe(`invalid: Q-${foreign} belongs to another project than N-${n}`);
    link(n, q);
    expect(notes.noteToAnswer(store, { id: n }, "human")).toEqual({ questionId: q, entry: null });
    expect(questions.question(store, q)).toMatchObject({ status: "answered", answer: "Alexandre: AES-256-GCM" });
    expect(notes.note(store, n)).toMatchObject({ answersId: q, filedEpicId: epic, filedQuestionId: q });

    const plain = note("Plain");
    expect(refusal(() => notes.noteToAnswer(store, { id: plain }, "human"))).toBe(
      `invalid: N-${plain} answers no question`,
    );
    // Forged past the check, or gone since: filing refuses it and writes nothing.
    for (const [forged, code] of [
      [foreign, "invalid"],
      [999, "not_found"],
    ] as const) {
      store.write(() => store.run("UPDATE notes SET answers = ? WHERE id = ?", forged, plain));
      expect(refusal(() => notes.noteToAnswer(store, { id: plain }, "human"))).toMatch(code);
    }
    expect(questions.question(store, foreign).status).toBe("open");
    expect(notes.note(store, plain).filedAt).toBeNull();
    // A project's question: answered, not dismissed.
    const own = ask(onProject, "Budget?");
    link(plain, own);
    notes.noteToAnswer(store, { id: plain, answer: "200 EUR" }, "human");
    expect(noteFate(notes.note(store, plain))).toEqual({ kind: "answered", id: own });
  });

  it("a note becomes a question asked of its contact", () => {
    const { store, project, topic, onProject, onTopic, inProject, contact, reportTo } = setup();
    const other = levels(store);
    const note = (text: string) => notes.addNote(store, { projectId: project, text }, "human");
    const marie = contact("Marie", inProject);
    const n = note(`Ask legal:\n${"can the export leave the EU ".repeat(20)}`);
    reportTo({ kind: "note", id: n }, marie);
    expect(refusal(() => notes.noteToQuestion(store, { id: n, owner: other.onProject }, "human"))).toMatch(
      /another project/,
    );
    const q = questions.question(store, notes.noteToQuestion(store, { id: n, owner: onTopic }, "human"));
    expect(q).toMatchObject({ owner: onTopic, status: "open", askedTo: { id: marie } });
    expect(q.text).toHaveLength(300);
    expect(q.text).toMatch(/^Ask legal: can the export/);
    expect(noteFate(notes.note(store, n))).toEqual({ kind: "topic", id: topic });

    const m = note("Budget for 2027?");
    reportTo({ kind: "note", id: m }, marie);
    trash(store, "contacts", marie);
    const asked = notes.noteToQuestion(store, { id: m, owner: onProject }, "human");
    // A contact in the trash is asked nothing.
    expect(questions.question(store, asked)).toMatchObject({ text: "Budget for 2027?", askedTo: null });
    expect(noteFate(notes.note(store, m))).toEqual({ kind: "asked", id: asked });
  });
});

describe("Report to", () => {
  it("is set, marked, reset, and in the timeline", () => {
    const { store, project, epic, topic, inProject, inEpic, contact, reportTo } = setup();
    const marie = contact("Marie", inProject);
    const paul = contact("Paul", inEpic);
    const t = { kind: "topic", id: topic } as const;
    const reported = (record: RecordRef) => people.setReported(store, { record, reported: true }, "claude");
    expect(refusal(() => reported(t))).toBe(`invalid: T-${topic} has no report_to; set one first`);
    reportTo(t, marie);
    reported(t);
    const report = () => records.topic(store, topic).report;
    expect(report()).toMatchObject({ to: { name: "Marie" }, by: "claude" });
    reportTo(t, paul);
    expect(report()).toMatchObject({ to: { id: paul }, at: null, by: null });
    reportTo(t, null);
    expect(report().to).toBeNull();

    expect(refusal(() => reportTo({ kind: "project", id: project }, marie))).toMatch(/projects have no report_to/);
    const n = { kind: "note", id: notes.addNote(store, { projectId: project, text: "Tell Marie" }, "human") } as const;
    expect(refusal(() => reportTo(n, paul))).toBe(
      `out_of_scope: C-${paul} is not visible from N-${n.id} (it belongs to E-${epic})`,
    );
    reportTo(n, marie);
    expect(refusal(() => reported(n))).toMatch(/has no reported/);
    reportTo({ kind: "epic", id: epic }, paul);
    reported({ kind: "epic", id: epic });
    expect(records.tree(store, project).epics[0]?.epic).toMatchObject({ reportTo: { id: paul }, reported: true });

    const [um, up] = [marie, paul].map((id) => people.contact(store, id).uuid);
    expect(events(store, topic, "report", "reported")).toEqual([
      { kind: "report", old: null, new: um },
      { kind: "reported", old: null, new: um },
      { kind: "report", old: um, new: up },
      { kind: "report", old: up, new: null },
    ]);
  });

  it("comes with the first note filed that has one", () => {
    const { store, project, topic, inProject, contact, reportTo } = setup();
    const [marie, paul] = [contact("Marie", inProject), contact("Paul", ALL_PROJECTS)];
    const note = (text: string, to: number | null) => {
      const id = notes.addNote(store, { projectId: project, text }, "human");
      if (to !== null) reportTo({ kind: "note", id }, to);
      return id;
    };
    const target = (id: number) => records.topic(store, id).report.to?.id;
    const file = (ids: number[], level: "topic" | "epic", id: number) =>
      notes.fileNotes(store, { notes: ids, to: { level, id } }, "human");
    const t1 = notes.noteToTopic(store, { id: note("Ask the landlord", marie), title: "Landlord" }, "human");
    expect(target(t1)).toBe(marie);
    const t2 = records.createTopic(store, { projectId: project, title: "Mixed" }, "human");
    file([note("No one", null), note("For Paul", paul), note("For Marie", marie)], "topic", t2);
    expect(target(t2)).toBe(paul);
    const e = records.createEpic(store, { projectId: project, title: "Sync" }, "human");
    file([note("Sync", paul)], "epic", e);
    expect(records.epic(store, e).report.to?.id).toBe(paul);
    reportTo({ kind: "topic", id: topic }, paul);
    file([note("Entry for Marie", marie)], "topic", topic);
    expect(target(topic)).toBe(paul);

    const open = note("Later", marie);
    const targets = people.reportTargets(store, { projectId: project, contactId: marie });
    expect([targets.topics.map((t) => t.id), targets.epics, targets.notes.map((n) => n.id)]).toEqual([
      [t1],
      [],
      [open],
    ]);
    expect(people.reportTargets(store, { projectId: project, contactId: paul }).epics.map((x) => x.id)).toEqual([e]);
  });
});

describe("contacts", () => {
  it("go up freely, and down while every use stays in sight", () => {
    const { store, epic, loose, onProject, onTopic, inProject, inEpic, contact, ask, reportTo, level } = setup();
    const other = levels(store);
    const marie = contact("Marie", inProject);
    const move = (to: ContactLevel) => people.moveContact(store, { id: marie, level: to }, "human");
    reportTo({ kind: "topic", id: loose }, marie);
    const q = ask(onProject, "Who signs?", marie);
    ask(onTopic, "In the epic", marie);
    expect(refusal(() => move(inEpic))).toBe(
      `contact_in_use: C-${marie} is named outside E-${epic}: Q-${q} (asked), T-${loose} (report_to); change those first`,
    );
    for (const text of ["A?", "B?"]) ask(onProject, text, marie);
    expect(refusal(() => move(inEpic))).toMatch(/\(asked\) \+1; change those first$/);
    expect(level(marie)).toEqual(inProject);
    move(ALL_PROJECTS);
    expect(level(marie)).toEqual(ALL_PROJECTS);
    expect(refusal(() => move({ projectId: other.project, epicId: epic }))).toMatch(/another project/);
    expect(refusal(() => move({ projectId: null, epicId: epic }))).toMatch(/^invalid/);
  });

  it("widen when a record that names them moves", () => {
    const { store, project, epic, topic, onProject, onTopic, inProject, inEpic, contact, ask, reportTo, level } =
      setup();
    const e2 = records.createEpic(store, { projectId: project, title: "Sync" }, "human");
    const [paul, zoe, ines] = [contact("Paul", inEpic), contact("Zoé", inEpic), contact("Inès", inEpic)];
    reportTo({ kind: "topic", id: topic }, paul);
    const q = ask(onTopic, "Which format?", zoe);
    const r = insertTranscript(store, { project_id: project, topic_id: topic });
    insert(store, "transcript_people", { transcript_id: r, contact_id: ines, position: 1 });
    const lifts = records.updateTopic(store, topic, { epicId: e2 }, "human");
    const lift = { from: inEpic, to: inProject };
    expect(lifts).toHaveLength(3);
    expect(lifts).toEqual(
      expect.arrayContaining([
        { contactId: paul, ...lift, record: { kind: "topic", id: topic } },
        { contactId: zoe, ...lift, record: { kind: "question", id: q } },
        { contactId: ines, ...lift, record: { kind: "transcript", id: r } },
      ]),
    );
    expect([paul, zoe, ines].map(level)).toEqual([inProject, inProject, inProject]);

    const ann = contact("Ann", { projectId: project, epicId: e2 });
    const q2 = ask(onTopic, "Who signs?", ann);
    expect(questions.moveQuestion(store, { id: q2, to: onProject }, "human")).toHaveLength(1);
    expect(level(ann)).toEqual(inProject);
    expect(records.updateTopic(store, topic, { epicId: epic }, "human")).toEqual([]);
  });

  it("widen for a record that comes back", () => {
    const { store, project, topic, inProject, inEpic, contact, reportTo, level } = setup();
    const e2 = records.createEpic(store, { projectId: project, title: "Sync" }, "human");
    const paul = contact("Paul", inEpic);
    reportTo({ kind: "topic", id: topic }, paul);
    trash(store, "topics", topic);
    // Its only live use is gone, so it may go to another epic.
    people.moveContact(store, { id: paul, level: { projectId: project, epicId: e2 } }, "human");
    const lift = () => store.write(() => people.liftOutOfScope(store, "human", Date.now()));
    expect(lift()).toEqual([]);
    untrash(store, "topics", topic);
    expect(lift()).toMatchObject([{ contactId: paul, record: { kind: "topic", id: topic } }]);
    expect(level(paul)).toEqual(inProject);
  });

  it("are listed nearest level first, with their open items", () => {
    const { store, project, topic, loose, onProject, onTopic, inProject, inEpic, contact, ask, reportTo } = setup();
    const other = levels(store);
    const e2 = records.createEpic(store, { projectId: project, title: "Sync" }, "human");
    const zoe = contact("Zoe", ALL_PROJECTS);
    const [anna, marie] = [contact("Anna", inProject), contact("Marie", inProject)];
    const paul = contact("Paul", inEpic);
    contact("Sibling", { projectId: project, epicId: e2 });
    const elsewhere = contact("Elsewhere", { projectId: other.project, epicId: null });
    ask(onProject, "Fees?", zoe);
    ask(other.onProject, "Tax?", zoe);
    reportTo({ kind: "topic", id: loose }, marie);
    const visible = (place: { projectId: number; epicId: number | null }) =>
      people.contactsVisible(store, place).map((c) => [c.contact.id, c.open]);
    expect(visible(inEpic)).toEqual([
      [paul, 0],
      [marie, 1],
      [anna, 0],
      [zoe, 1],
    ]);
    expect(visible(inProject).map(([id]) => id)).toEqual([marie, anna, zoe]);
    expect(visible({ projectId: other.project, epicId: null }).map(([id]) => id)).toEqual([zoe, elsewhere].reverse());

    const open = (id: number) => people.contactsAll(store).find((c) => c.contact.id === id)?.open;
    expect([open(zoe), open(marie)]).toEqual([2, 1]);
    const count = people.contactCount(store);
    trash(store, "contacts", marie);
    expect(open(marie)).toBeUndefined();
    expect(people.contactCount(store)).toBe(count - 1);
    // Still named by what names it, but no longer to be named.
    const { uuid } = people.contactAny(store, marie);
    expect(people.contactNames(store, [uuid, "nope"])).toEqual({ [uuid]: "Marie" });
    expect(records.topic(store, loose).report.to).toEqual({ id: marie, name: "Marie", inTrash: true });
    expect(refusal(() => reportTo({ kind: "topic", id: topic }, marie))).toBe(`not_found: C-${marie} not found`);
    expect(ask(onTopic, "Anyone?")).toBeGreaterThan(0);
  });

  it("count open items only, then go by when they were last named", () => {
    const { store, topic, onProject, inProject, contact, ask, reportTo } = setup();
    const [ann, bea] = [contact("Ann", inProject), contact("Bea", inProject)];
    const [first, second] = [ask(onProject, "One?", bea), ask(onProject, "Two?", ann)];
    const at = (id: number, updatedAt: number) =>
      store.write(() => store.run("UPDATE questions SET updated_at = ? WHERE id = ?", updatedAt, id));
    const list = () => people.contactsVisible(store, inProject).map((c) => [c.contact.name, c.open, c.lastNamed]);
    at(first, 2_000);
    at(second, 1_000);
    expect(list()).toEqual([
      ["Bea", 1, 2_000],
      ["Ann", 1, 1_000],
    ]);
    at(second, 3_000);
    expect(list().map(([name]) => name)).toEqual(["Ann", "Bea"]);
    // A dropped topic is not open, and one reported neither.
    reportTo({ kind: "topic", id: topic }, bea);
    expect(list()[0]?.slice(0, 2)).toEqual(["Bea", 2]);
    records.updateTopic(store, topic, { status: "dropped" }, "human");
    expect(people.contactsAll(store).map((c) => c.open)).toEqual([1, 1]);
    records.updateTopic(store, topic, { status: "active" }, "human");
    people.setReported(store, { record: { kind: "topic", id: topic }, reported: true }, "human");
    expect(people.contactsAll(store).map((c) => c.open)).toEqual([1, 1]);
  });

  it("merge from a wider level: undone, the other has its own again, and transcripts are stamped", () => {
    const { store, project, topic, inEpic, contact, level } = setup();
    const [wide, narrow] = [contact("Marie", ALL_PROJECTS), contact("Marie", inEpic)];
    const r = insertTranscript(store, { project_id: project, topic_id: topic });
    insert(store, "transcript_people", { transcript_id: r, contact_id: wide, position: 1 });
    const before = people.contact(store, narrow);
    const uses = people.contactUses(store, wide).map((use) => use.record);
    const trace = people.mergeContacts(store, { from: wide, into: narrow }, "human");
    expect(level(narrow)).toEqual(ALL_PROJECTS);
    expect(store.value("SELECT updated_at FROM transcripts WHERE id = ?", r)).toBeGreaterThan(1);
    people.unmergeContacts(store, { from: wide, before, uses, trace }, "human");
    expect([level(narrow), level(wide)]).toEqual([inEpic, ALL_PROJECTS]);
  });

  it("come apart in the trash too, and with a trace that does not say its records", () => {
    const { store, project, topic, loose, epic, onTopic, inProject, contact, ask, reportTo } = setup();
    const [a, b] = [contact("Marie", inProject), contact("Marie Dubois", inProject)];
    const q = ask(onTopic, "Sign?", a);
    const live = ask(onTopic, "When?", a);
    const n = notes.addNote(store, { projectId: project, text: "Tell Marie" }, "human");
    const [one, both] = [1, 2].map(() => insertTranscript(store, { project_id: project, topic_id: topic })) as [
      number,
      number,
    ];
    insert(store, "transcript_people", { transcript_id: one, contact_id: a, position: 1 });
    insert(store, "transcript_people", { transcript_id: both, contact_id: a, position: 1 });
    insert(store, "transcript_people", { transcript_id: both, contact_id: b, position: 2 });
    reportTo({ kind: "topic", id: loose }, a);
    reportTo({ kind: "epic", id: epic }, a);
    reportTo({ kind: "note", id: n }, a);
    const gone = [
      ...[["questions", q] as const, ["topics", loose] as const, ["epics", epic] as const, ["notes", n] as const],
      ...[["transcripts", one] as const, ["transcripts", both] as const],
    ];
    for (const [table, id] of gone) trash(store, table, id);
    const named = () => {
      const of = (table: string, column: string, id: number) =>
        store.value<number>(`SELECT ${column} FROM ${table} WHERE id = ?`, id);
      return [
        ...[of("questions", "asked_contact_id", q), of("topics", "report_contact_id", loose)],
        ...[of("epics", "report_contact_id", epic), of("notes", "report_contact_id", n)],
        ...store
          .all<{ id: number }>("SELECT contact_id AS id FROM transcript_people ORDER BY transcript_id, contact_id")
          .map(({ id }) => id),
      ];
    };
    const before = people.contact(store, b);
    const uses = [{ kind: "question", id: live } as const];
    const trace = people.mergeContacts(store, { from: a, into: b }, "human");
    expect(named()).toEqual([b, b, b, b, b, b]);
    people.unmergeContacts(store, { from: a, before, uses, trace }, "human");
    expect(named()).toEqual([a, a, a, a, a, a, b]);
    expect(questions.question(store, live).askedTo?.id).toBe(a);

    const { rows: _, ...old } = people.mergeContacts(store, { from: a, into: b }, "human");
    people.unmergeContacts(store, { from: a, before, uses, trace: old }, "human");
    expect(questions.question(store, live).askedTo?.id).toBe(a);
    expect(named()[0]).toBe(b);
  });

  it("merge into the wider level, and come apart again", () => {
    const { store, project, topic, loose, onLoose, inProject, inEpic, contact, ask, reportTo, level } = setup();
    const a = contact("Marie", inEpic);
    const b = contact("Marie Dubois", inProject);
    const third = contact("Marie", ALL_PROJECTS);
    const jobTitle = "Head of legal";
    people.updateContact(
      store,
      a,
      { jobTitle, email: "marie@example.com", addressNote: "Formal, in French." },
      "human",
    );
    people.updateContact(store, b, { company: "Acme", addressNote: "Prefers e-mail." }, "human");
    reportTo({ kind: "topic", id: topic }, a);
    people.moveContact(store, { id: a, level: inProject }, "human");
    const q = ask(onLoose, "Sign?", a);
    const kept = ask(onLoose, "Other?", b);
    const both = insertTranscript(store, { project_id: project, topic_id: topic });
    const one = insertTranscript(store, { project_id: project, topic_id: loose });
    const attend = (transcript_id: number, contact_id: number, position: number) =>
      insert(store, "transcript_people", { transcript_id, contact_id, position });
    attend(both, a, 1);
    attend(both, b, 2);
    attend(one, a, 1);
    const attendees = (id: number) =>
      store.all<{ id: number }>(
        "SELECT contact_id AS id, position FROM transcript_people WHERE transcript_id = ? ORDER BY position",
        id,
      );
    people.markDistinct(store, { a: third, b: a });
    people.markDistinct(store, { a, b: a });
    expect(people.isDistinct(store, { a, b: third })).toBe(true);
    const before = people.contact(store, b);
    const uuidA = people.contact(store, a).uuid;
    const uses = people.contactUses(store, a).map((use) => use.record);
    expect(uses).toHaveLength(4);
    expect(refusal(() => people.mergeContacts(store, { from: a, into: a }, "human"))).toMatch(/into itself/);

    const trace = people.mergeContacts(store, { from: a, into: b }, "human");
    expect(people.contact(store, b)).toMatchObject({
      ...{ name: "Marie Dubois", level: inProject, jobTitle, company: "Acme" },
      email: "marie@example.com",
      addressNote: "Prefers e-mail.\n\nFormal, in French.",
    });
    const names = () => [records.topic(store, topic).report.to?.id, questions.question(store, q).askedTo?.id];
    expect(names()).toEqual([b, b]);
    expect(events(store, topic, "report")).toEqual([{ kind: "report", old: null, new: before.uuid }]);
    expect(refusal(() => people.contact(store, a))).toMatch(/not_found/);
    expect(people.contactAny(store, a).mergedInto).toBe(b);
    expect(people.followMerges(store, a)).toBe(b);
    expect(attendees(both)).toEqual([{ id: b, position: 1 }]);
    expect(attendees(one)).toEqual([{ id: b, position: 1 }]);
    expect(trace.bothParticipants).toEqual([both]);

    people.unmergeContacts(store, { from: a, before, uses, trace }, "human");
    const { updatedAt: _, ...details } = before;
    expect(people.contact(store, b)).toMatchObject(details);
    expect(people.contact(store, a)).toMatchObject({ mergedInto: null, level: inProject });
    expect(names()).toEqual([a, a]);
    expect(questions.question(store, kept).askedTo?.id).toBe(b);
    expect(events(store, topic, "report")).toEqual([{ kind: "report", old: null, new: uuidA }]);
    expect(people.isDistinct(store, { a, b: third })).toBe(true);
    expect(attendees(both).map((x) => x.id)).toEqual([b, a]);
    expect(attendees(one).map((x) => x.id)).toEqual([a]);

    // Those of two epics meet at their project.
    const e2 = records.createEpic(store, { projectId: project, title: "Sync" }, "human");
    const [x, y] = [contact("X", inEpic), contact("Y", { projectId: project, epicId: e2 })];
    people.mergeContacts(store, { from: x, into: y }, "human");
    expect(level(y)).toEqual(inProject);
  });

  it("merged elsewhere, are followed by what names them here", () => {
    const { store, topic, inProject, contact, reportTo } = setup();
    const [a, b, c] = [contact("A", inProject), contact("B", inProject), contact("C", inProject)];
    reportTo({ kind: "topic", id: topic }, a);
    const merged = (id: number, into: number) =>
      store.write(() => store.run("UPDATE contacts SET merged_into = ?, deleted_at = 1 WHERE id = ?", into, id));
    merged(a, b);
    merged(b, c);
    expect(people.followMerges(store, a)).toBe(c);
    store.write(() => people.repointMerged(store));
    expect(records.topic(store, topic).report.to?.id).toBe(c);
    // A loop, as a broken file may hold, ends.
    merged(c, a);
    expect([a, b, c]).toContain(people.followMerges(store, a));
  });

  it("have limits, and an empty detail is none", () => {
    const { store, inProject, contact } = setup();
    expect(refusal(() => contact(" ", inProject))).toBe("invalid: a contact needs a name");
    expect(refusal(() => contact("a".repeat(81), inProject))).toBe(
      "invalid: a person is 81 chars; the limit is 80. Shorten it.",
    );
    // In characters.
    const id = contact("𝒜".repeat(80), inProject);
    const update = (patch: people.ContactPatch) => people.updateContact(store, id, patch, "human");
    expect(refusal(() => update({ company: "a".repeat(81) }))).toMatch(/^invalid: a company is 81/);
    expect(refusal(() => update({ email: "marie at example" }))).toMatch(/^invalid: an e-mail address/);
    update({ email: " marie@example.com " });
    expect(people.contact(store, id).email).toBe("marie@example.com");
    update({ company: " Acme ", jobTitle: "x" });
    update({ jobTitle: " " });
    expect(people.contact(store, id)).toMatchObject({ company: "Acme", jobTitle: null });
  });
});

it("the profile is set and cleared", () => {
  const store: Store = openStore();
  expect(people.profile(store)).toEqual({ name: null, jobTitle: null });
  people.setProfile(store, { name: " Alexandre ", jobTitle: "Product designer" });
  expect(people.profile(store)).toEqual({ name: "Alexandre", jobTitle: "Product designer" });
  people.setProfile(store, { name: "Alexandre", jobTitle: "" });
  expect(people.profile(store)).toEqual({ name: "Alexandre", jobTitle: null });
  expect(refusal(() => people.setProfile(store, { name: "a".repeat(81), jobTitle: null }))).toMatch(/limit is 80/);
});
