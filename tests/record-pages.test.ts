/** What the pages of records decide before drawing anything. */
import { describe, expect, it } from "vitest";
import type { IsoDate } from "../src/core/date.ts";
import type { ContactLevel, Owner, Status } from "../src/core/model.ts";
import { titleFromNote } from "../src/core/note-title.ts";
import { contactWork } from "../src/core/store/contact-page.ts";
import { fileNoteAt } from "../src/core/store/filing.ts";
import * as notes from "../src/core/store/notes.ts";
import { overview } from "../src/core/store/overview.ts";
import * as people from "../src/core/store/people.ts";
import * as questions from "../src/core/store/questions.ts";
import * as records from "../src/core/store/records.ts";
import { reviseQuestion, saveText } from "../src/core/store/revise.ts";
import type { Store } from "../src/core/store/store.ts";
import { entries } from "../src/core/store/timeline.ts";
import { destinations, outcome, reportPeople } from "../src/renderer/inbox/model.ts";
import {
  details,
  matchedRange,
  moveRefusal,
  outside,
  pageGroups,
  pickerList,
  sameName,
} from "../src/renderer/people.ts";
import { firstOf, monthGrid, moveCursor, preview, turn } from "../src/renderer/pickers/date-model.ts";
import { cleanText, counter, pageOf, rollup, sectionOf } from "../src/renderer/questions/model.ts";
import { attentionOf } from "../src/renderer/record/overview-model.ts";
import { FRESH, groupsOf, nextSort, shownGroups, type TableView } from "../src/renderer/record/topic-table.ts";
import { translator } from "../src/shared/i18n/index.ts";
import { parsePreferences } from "../src/shared/preferences.ts";
import { levels, openStore, refusal } from "./helpers.ts";

const H = "human" as const;
const en = translator("en");
const day = (text: string) => text as IsoDate;
const TODAY = day("2026-11-21");

function setup() {
  const store = openStore();
  const all = levels(store);
  const tree = () => records.trees(store)[0] as ReturnType<typeof records.trees>[number];
  const ask = (owner: Owner, text: string, expectedOn: string | null = null) =>
    questions.ask(store, { owner, text, expectedOn }, H);
  return { store, ...all, tree, ask };
}

describe("questions", () => {
  const list = (store: Store, project: number) => questions.findQuestions(store, project);

  it("show six open ones and fold the closed", () => {
    const { store, onTopic, ask } = setup();
    const ids = Array.from({ length: 9 }, (_, i) => ask(onTopic, `Q${i}?`));
    questions.dropQuestion(store, ids[0] as number, H);
    const section = sectionOf(questions.questionsOf(store, onTopic));
    expect([section.open.length, section.total, section.closed.length]).toEqual([6, 8, 1]);
  });

  it("count those below the page, and the late ones", () => {
    const { store, project, onProject, onEpic, onTopic, ask } = setup();
    ask(onEpic, "Of the epic?", "2026-11-01");
    ask(onTopic, "Late?", "2026-11-20");
    ask(onTopic, "Due today is not late?", "2026-11-21");
    const answered = ask(onTopic, "Answered is not late?", "2026-11-01");
    questions.answer(store, { id: answered, answer: "Yes" }, H);
    const scope = list(store, project);
    expect(rollup(onEpic, scope, TODAY)).toEqual({ open: 2, late: 1 });
    expect(rollup(onProject, scope, TODAY)).toEqual({ open: 3, late: 2 });
  });

  it("are listed by owner widest first, the late ones earliest first", () => {
    const { store, project, onProject, onEpic, onTopic, ask } = setup();
    const [t1, p, t2, e, t3] = [
      ask(onTopic, "1?", "2026-11-18"),
      ask(onProject, "2?", "2026-11-01"),
      ask(onTopic, "3?"),
      ask(onEpic, "4?"),
      ask(onTopic, "5?"),
    ];
    for (const id of [e, t3]) questions.answer(store, { id, answer: "x" }, H);
    questions.reorderQuestion(store, { id: t2, index: 0 }, H);
    const order = ({ level }: Owner) => ["project", "epic", "topic"].indexOf(level);
    const page = (filter: Parameters<typeof pageOf>[1]) =>
      pageOf(list(store, project), filter, TODAY, order).map((group) => group.questions.map(({ id }) => id));
    expect(page("open")).toEqual([[p], [t2, t1]]);
    expect(page("all")).toEqual([[p], [e], [t2, t1, t3]]);
    expect(page("closed")).toEqual([[e], [t3]]);
    expect(page("overdue")).toEqual([[p, t1]]);
    expect(pageOf([], "overdue", TODAY, order)).toEqual([]);
  });

  it("are one paragraph, with a counter near the limit", () => {
    expect(cleanText("Keep v1\nuntil  March?")).toBe("Keep v1 until March?");
    expect(cleanText("a".repeat(400))).toHaveLength(300);
    expect([counter("a".repeat(240)), counter("a".repeat(264))]).toEqual([null, 264]);
  });

  it("are corrected with a person made on the way, or not at all", () => {
    const { store, onTopic, ask } = setup();
    const id = ask(onTopic, "Who?");
    reviseQuestion(store, { id, text: "Who signs?", askedTo: { name: "Alexandre" }, expectedOn: "2026-12-01" }, H);
    const now = questions.question(store, id);
    expect([now.text, now.askedTo?.name, now.expectedOn]).toEqual(["Who signs?", "Alexandre", "2026-12-01"]);
    const count = people.contactCount(store);
    const bad = { id, text: "Again?", askedTo: { name: "Second" }, expectedOn: "never" };
    expect(refusal(() => reviseQuestion(store, bad, H))).toMatch(/^invalid/);
    expect([people.contactCount(store), questions.question(store, id).text]).toEqual([count, "Who signs?"]);
  });
});

describe("people", () => {
  function crowd() {
    const base = setup();
    const { store, project, epic } = base;
    const all = { projectId: null, epicId: null };
    const inProject = { projectId: project, epicId: null };
    const inEpic = { projectId: project, epicId: epic };
    const make = (name: string, level: ContactLevel, jobTitle?: string) => {
      const id = people.createContact(store, { name, level }, H);
      if (jobTitle) people.updateContact(store, id, { jobTitle }, H);
      return id;
    };
    const sami = make("Sami", inEpic, "Windows packaging");
    const team = make("Legal team", inProject);
    const marie = make("Marie", inProject, "Head of legal");
    const marius = make("Marius", inProject, "Accounting");
    const everywhere = make("Marie", all, "Head of legal");
    const seen = () => people.contactsVisible(store, inEpic);
    return { ...base, all, inProject, inEpic, make, sami, team, marie, marius, everywhere, seen };
  }

  it("are picked nearest level first, the best match first in each", () => {
    const { seen, team, marie, everywhere } = crowd();
    const names = (typed: string) => pickerList(seen(), typed).groups.map((g) => g.people.map((p) => p.contact.name));
    const [near, wide] = names("mar");
    expect(near?.toSorted()).toEqual(["Marie", "Marius"]);
    expect(wide).toEqual(["Marie"]);
    expect(pickerList(seen(), " MARIE ").groups.map((g) => g.people[0]?.contact.id)).toEqual([marie, everywhere]);
    expect(pickerList(seen(), "team").groups[0]?.people[0]?.contact.id).toBe(team);
    expect(pickerList(seen(), "  Paul ")).toEqual({ groups: [], create: "Paul" });
    expect(pickerList(seen(), " ").create).toBeNull();
  });

  it("are listed eight at most", () => {
    const { make, inProject, seen } = crowd();
    for (let i = 0; i < 9; i++) make(`C${i}`, inProject);
    expect(pickerList(seen(), "").groups.flatMap((g) => g.people)).toHaveLength(8);
  });

  it("are matched without case or accents", () => {
    expect(matchedRange("Hélène", "hel")).toEqual([0, 3]);
    expect(matchedRange("Marie Dubois", "dub")).toEqual([6, 9]);
    expect(matchedRange("Marie", "x")).toBeNull();
  });

  it("group on their page in the tree's order, found by what they do too", () => {
    const { store } = crowd();
    const groups = (query: string, only: number | null = null) =>
      pageGroups(people.contactsAll(store), records.trees(store), only, query).map((g) =>
        g.people.map((p) => p.contact.name),
      );
    expect(groups("")).toEqual([["Marie"], ["Legal team", "Marie", "Marius"], ["Sami"]]);
    expect(groups("legal")).toEqual([["Marie"], ["Legal team", "Marie"]]);
    expect(groups("nobody")).toEqual([]);
  });

  it("say what keeps a move back", () => {
    const { store, loose, marie, inEpic, all, project } = crowd();
    people.setReportTo(store, { record: { kind: "topic", id: loose }, contactId: marie }, H);
    const uses = people.contactUses(store, marie);
    expect(outside(uses, all)).toEqual([]);
    expect(moveRefusal(en, "Epic Terminal", outside(uses, inEpic))).toBe(
      `Named outside Epic Terminal: T-${loose} Loose (Report to). Change those first.`,
    );
    for (let i = 0; i < 4; i++) {
      const id = records.createTopic(store, { projectId: project, title: `Other ${i}` }, H);
      people.setReportTo(store, { record: { kind: "topic", id }, contactId: marie }, H);
    }
    expect(moveRefusal(en, "x", outside(people.contactUses(store, marie), inEpic))).toContain("+2 more");
  });

  it("have the same name as others only where one sees the other", () => {
    const { store, make, marie, everywhere, all } = crowd();
    const other = records.createProject(store, { title: "Atlas" }, H);
    const away = make("marie", { projectId: other, epicId: null });
    const same = (id: number) =>
      sameName(people.contact(store, id), people.contactsAll(store))
        .map((c) => c.id)
        .toSorted();
    expect(same(marie)).toEqual([everywhere]);
    expect(same(everywhere)).toEqual([marie, away]);
    people.markDistinct(store, { a: everywhere, b: marie });
    expect([people.distinctFrom(store, marie), people.distinctFrom(store, everywhere)]).toEqual([
      [everywhere],
      [marie],
    ]);
    people.clearDistinct(store, { a: marie, b: everywhere });
    expect(people.distinctFrom(store, marie)).toEqual([]);
    expect(details(people.contact(store, marie))).toBe("Head of legal");
    expect(all.projectId).toBeNull();
  });

  it("have on their page what is asked, to report, and reported", () => {
    const { store, project, epic, topic, loose, marie, onTopic } = crowd();
    questions.ask(store, { owner: onTopic, text: "Can we?", askedTo: marie }, H);
    const reports = [
      { kind: "topic", id: topic },
      { kind: "epic", id: epic },
      { kind: "topic", id: loose },
    ] as const;
    for (const record of reports) people.setReportTo(store, { record, contactId: marie }, H);
    people.setReported(store, { record: reports[2], reported: true }, H);
    const note = notes.addNote(store, { projectId: project, text: "# Tell\nmore" }, H);
    people.setReportTo(store, { record: { kind: "note", id: note }, contactId: marie }, H);
    const work = contactWork(store, marie);
    expect(work.questions.map((q) => q.text)).toEqual(["Can we?"]);
    expect(work.report.map(({ title }) => title)).toEqual(["Terminal", "Embed the terminal", "Tell"]);
    expect(work.reported.map(({ record }) => record.id)).toEqual([loose]);
    expect(work.projects).toBe(1);
  });
});

describe("the inbox", () => {
  it("offers the answer, what is new, each epic, each topic, then a question for each", () => {
    const { tree, project, epic, topic, loose } = setup();
    const list = destinations(en, tree(), { id: 4, text: "When?" });
    expect(list.map(({ id }) => id)).toEqual([
      ...["answer", "topic", "epic", `in E-${epic}`],
      ...[`entry T-${loose}`, `entry T-${topic}`],
      ...[`ask P-${project}`, `ask E-${epic}`, `ask T-${loose}`, `ask T-${topic}`],
    ]);
    expect(list[0]).toMatchObject({ title: "When?", detail: "Answer to Q-4" });
    expect(list.find(({ id }) => id === `entry T-${topic}`)?.detail).toBe("Entry in Acta / Terminal");
    expect(list.at(-1)?.detail).toBe("Question for Acta / Terminal / Embed the terminal");
    expect(destinations(en, tree(), null)[0]?.id).toBe("topic");
  });

  it("says what became of a note", () => {
    const { store, project, onTopic, topic } = setup();
    const file = (to: Parameters<typeof fileNoteAt>[1]["to"]) => {
      const id = notes.addNote(store, { projectId: project, text: "Look" }, H);
      return outcome(en, fileNoteAt(store, { id, to }, H).note, () => "Title");
    };
    expect(file({ kind: "entry", topicId: topic })).toEqual({ text: `Filed as T-${topic} Title`, owner: onTopic });
    expect(file({ kind: "question", owner: { level: "project", id: project } }).text).toMatch(/^Asked Q-\d+$/);
    const id = notes.addNote(store, { projectId: project, text: "Look" }, H);
    expect(outcome(en, notes.note(store, id), () => "")).toEqual({ text: "", owner: null });
    notes.dismissNotes(store, [id], H);
    expect(outcome(en, notes.note(store, id), () => "")).toEqual({ text: "Dismissed", owner: null });
  });

  it("counts whom the notes are to be told to, by name", () => {
    const { store, project } = setup();
    for (const name of ["Zoé", "Alexandre", "Zoé"]) {
      const id = notes.addNote(store, { projectId: project, text: name }, H);
      const known = people.contactsAll(store).find(({ contact }) => contact.name === name)?.contact.id;
      people.reportToPicked(store, { record: { kind: "note", id }, to: known ?? { name } }, H);
    }
    const listed = reportPeople(notes.inbox(store, project, { limit: 9 }).items);
    expect(listed.map(({ name, count }) => [name, count])).toEqual([
      ["Alexandre", 1],
      ["Zoé", 2],
    ]);
  });

  it("takes a title from the first line with words", () => {
    expect(titleFromNote("\n\n## Ship it\nSoon")).toBe("Ship it");
    expect(titleFromNote("- [x")).toBe("[x");
    expect(titleFromNote("***")).toBe("***");
    expect(titleFromNote("é".repeat(100))).toBe(`${"é".repeat(80)}…`);
  });
});

describe("a text Claude Code wrote meanwhile", () => {
  const save = (store: Store, owner: Owner, text: string, base: string) =>
    saveText(store, { owner, field: "description", text, base }, H);

  it("becomes an entry of the topic, or a note of the inbox", () => {
    const { store, project, topic, onTopic, onEpic, epic } = setup();
    records.updateTopic(store, topic, { description: "Claude's" }, "claude");
    save(store, onTopic, "Mine", "Before");
    expect(records.topic(store, topic).description).toBe("Mine");
    const [entry] = entries(store, topic, {}, { limit: 1 }).items;
    expect([entry?.text, entry?.author]).toEqual(["Claude's", "claude"]);
    records.updateEpic(store, epic, { description: "Of the epic" }, "claude");
    save(store, onEpic, "Mine", "");
    expect(notes.inbox(store, project, { limit: 5 }).items.map(({ text }) => text)).toEqual(["Of the epic"]);
  });

  it("is written over only when it is what the editor opened on, whoever wrote it", () => {
    const { store, topic, onTopic } = setup();
    records.updateTopic(store, topic, { description: "Claude's" }, "claude");
    save(store, onTopic, "Mine", "Claude's");
    expect(entries(store, topic, {}, { limit: 5 }).items).toEqual([]);
    // Written in another tab.
    save(store, onTopic, "Mine again", "Older");
    expect(entries(store, topic, {}, { limit: 5 }).items.map(({ text, author }) => [text, author])).toEqual([
      ["Mine", "human"],
    ]);
  });
});

describe("the state Claude Code wrote, on a topic changed since", () => {
  it("is kept under its author", () => {
    const { store, topic, onTopic } = setup();
    records.updateTopic(store, topic, { state: "Claude's" }, "claude");
    records.updateTopic(store, topic, { status: "active" }, H);
    saveText(store, { owner: onTopic, field: "state", text: "Mine", base: "" }, H);
    const texts = entries(store, topic, { kinds: ["discussion"] }, { limit: 5 }).items;
    expect(texts.map(({ text, author }) => [text, author])).toEqual([["Claude's", "claude"]]);
  });
});

describe("the topics of a project", () => {
  function table() {
    const base = setup();
    const { store, project, epic, topic, loose } = base;
    const make = (title: string, dueOn: string | null, status: Status, epicId: number | null = null) => {
      const id = records.createTopic(store, { projectId: project, epicId, title }, H);
      records.updateTopic(store, id, { status }, H);
      if (dueOn) records.setDue(store, { record: { level: "topic", id }, dueOn: day(dueOn) }, H);
      return id;
    };
    const late = make("Alpha", "2026-11-20", "active", epic);
    const week = make("beta", "2026-11-27", "planned");
    const far = make("Gamma", "2026-11-28", "planned");
    const done = make("Delta", "2026-11-01", "done", epic);
    const shown = (view: Partial<TableView>, chosen: number[] = []) => {
      const counts = { entries: { [week]: 3 }, questions: new Map([[late, 2]]) };
      return shownGroups(groupsOf(base.tree(), null), {
        view: { ...FRESH, ...view },
        today: TODAY,
        counts,
        chosen,
      }).map((group) => group.topics.map(({ id }) => id));
    };
    return { ...base, topic, loose, late, week, far, done, shown };
  }

  it("are grouped by epic, those of none first, and only the open ones", () => {
    const { shown, loose, week, far, topic, late, done } = table();
    expect(shown({})).toEqual([
      [loose, week, far],
      [topic, late],
    ]);
    expect(shown({ filter: "closed" })).toEqual([[done]]);
    expect(shown({ filter: "overdue" })).toEqual([[late]]);
    // The next seven days hold what is late already.
    expect(shown({ filter: "week" })).toEqual([[late, week]]);
  });

  it("sort by priority from the most pressing, those without one last both ways", () => {
    const { store, shown, late, week, far } = table();
    records.updateTopic(store, late, { priority: "low" }, H);
    records.updateTopic(store, week, { priority: "critical" }, H);
    records.updateTopic(store, far, { priority: "high" }, H);
    const first = nextSort(null, "priority");
    expect(shown({ sort: first })[0]?.slice(0, 3)).toEqual([week, far, late]);
    expect(shown({ sort: nextSort(first, "priority") })[0]?.slice(0, 3)).toEqual([late, far, week]);
  });

  it("sort in one list, those without a date last both ways", () => {
    const { shown, late, week, far, topic, loose } = table();
    const due = (descending: boolean) => shown({ sort: { column: "due", descending } })[0];
    expect(due(false)?.slice(0, 3)).toEqual([late, week, far]);
    expect(due(true)?.slice(0, 3)).toEqual([far, week, late]);
    expect(due(true)?.slice(3).toSorted()).toEqual([topic, loose].toSorted());
    expect(shown({ sort: { column: "title", descending: false } })[0]?.slice(0, 2)).toEqual([late, week]);
    expect(shown({ sort: { column: "entries", descending: true } })[0]?.[0]).toBe(week);
    expect(shown({ sort: { column: "questions", descending: true } })[0]?.[0]).toBe(late);
    expect(nextSort(null, "updated")).toEqual({ column: "updated", descending: true });
    expect(nextSort({ column: "due", descending: false }, "due").descending).toBe(true);
  });

  it("show those behind a number of the overview, closed or not", () => {
    const { shown, done, late } = table();
    expect(shown({ chip: "done", filter: "open" }, [done, 999, late])).toEqual([[done, late]]);
  });

  it("have no group title without epics, nor in an epic", () => {
    const store = openStore();
    const id = records.createProject(store, { title: "Flat" }, H);
    records.createTopic(store, { projectId: id, title: "One" }, H);
    const [tree] = records.trees(store);
    expect(tree && groupsOf(tree, null).map(({ title }) => title)).toEqual([undefined]);
    const { tree: full, epic, topic } = setup();
    expect(groupsOf(full(), epic)).toMatchObject([{ title: undefined, topics: [{ id: topic }] }]);
    expect(groupsOf(full(), null).map(({ title }) => title)).toEqual([null, "Terminal"]);
  });

  it("give the lines of what needs attention", () => {
    const { store, project } = setup();
    const figures = overview(store, { level: "project", id: project }, TODAY);
    const o = { ...figures, blocked: 1, overdue: 2, answersLate: 0, idle: 3, inbox: 4, inboxOldestDays: 8 };
    expect(attentionOf(o, "project").map(({ kind }) => kind)).toEqual(["blocked", "overdue", "idle", "inbox"]);
    expect(attentionOf(o, "epic").map(({ kind }) => kind)).toEqual(["blocked", "overdue", "idle"]);
    expect(attentionOf({ ...o, inboxOldestDays: 1 }, "project")).toHaveLength(3);
    expect(attentionOf(o, "project", 2)[2]).toEqual({ kind: "certs", n: 2 });
  });
});

describe("the date picker", () => {
  it("reads what is typed", () => {
    expect(preview(" ", TODAY)).toEqual({ kind: "empty" });
    expect(preview("2026-12-04", TODAY)).toEqual({ kind: "day", day: "2026-12-04" });
    expect(preview("nonsense", TODAY)).toEqual({ kind: "invalid" });
    expect(preview("1999-12-04", TODAY)).toEqual({ kind: "range" });
  });

  it("shows six weeks from a Monday", () => {
    const grid = monthGrid(day("2026-11-01"));
    expect([grid.length, grid[0], grid[6], grid[41]]).toEqual([42, "2026-10-26", "2026-11-01", "2026-12-06"]);
    expect(firstOf(TODAY)).toBe("2026-11-01");
    expect([turn(TODAY, 2), turn(day("2099-12-05"), 1)]).toEqual(["2027-01-01", "2099-12-01"]);
  });

  it("moves with the keys", () => {
    const go = (key: string, shiftKey = false, from = "2026-11-21") => moveCursor(day(from), { key, shiftKey }, TODAY);
    expect([go("ArrowLeft"), go("ArrowRight"), go("ArrowDown"), go("ArrowUp")]).toEqual([
      ...["2026-11-20", "2026-11-22"],
      ...["2026-11-28", "2026-11-14"],
    ]);
    expect([go("Home"), go("End"), go("PageUp"), go("PageDown", true)]).toEqual([
      ...["2026-11-16", "2026-11-22"],
      ...["2026-10-21", "2027-11-21"],
    ]);
    expect(go("ArrowUp", false, "2026-11-01")).toBe("input");
    expect(go("t", false, "2027-01-31")).toBe(TODAY);
    expect(go("x")).toBeNull();
    expect(go("ArrowLeft", false, "2000-01-01")).toBe("2000-01-01");
  });
});

it("the preferences keep ids and fixed keys, nothing else", () => {
  const kept = parsePreferences({
    folds: ["topic.timeline", "Alexandre", 3],
    unfolded: ["T-42.closed", "C-1.reported", "My title", "T-1.a b"],
  });
  expect([kept.folds, kept.unfolded]).toEqual([["topic.timeline"], ["T-42.closed", "C-1.reported"]]);
});
