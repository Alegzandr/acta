import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exportFile } from "../src/core/exchange/export.ts";
import type { ExportFile } from "../src/core/exchange/format.ts";
import { type Handover, handoverFile } from "../src/core/exchange/handover.ts";
import { importFile, previewImport } from "../src/core/exchange/import.ts";
import { rename } from "../src/core/exchange/named.ts";
import { importPlaces } from "../src/core/exchange/place.ts";
import type { AttachOwner, Owner, RecordRef } from "../src/core/model.ts";
import * as attachments from "../src/core/store/attachments.ts";
import { addFolder, setActiveFolder } from "../src/core/store/folders.ts";
import * as kb from "../src/core/store/kb.ts";
import * as notes from "../src/core/store/notes.ts";
import * as people from "../src/core/store/people.ts";
import { ask } from "../src/core/store/questions.ts";
import * as records from "../src/core/store/records.ts";
import type { Store } from "../src/core/store/store.ts";
import { log } from "../src/core/store/timeline.ts";
import { addTranscript, markProcessed } from "../src/core/store/transcripts.ts";
import { moveToTrash } from "../src/core/store/trash.ts";
import { createEntry } from "../src/core/store/vault.ts";
import { exported, insertVault, openStore, refusal, tempDir, withContents } from "./helpers.ts";

const H = "human";

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 16, 9), toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});
/** What is written next is newer. */
const later = (ms = 1000) => vi.setSystemTime(Date.now() + ms);

const sql = (store: Store, text: string, ...params: (number | string | null)[]) =>
  store.write(() => store.run(text, ...params));
const ref = (kind: RecordRef["kind"], id: number): RecordRef => ({ kind, id });
const progress = (store: Store, topicId: number, text: string) => log(store, { topicId, kind: "progress", text }, H).id;
const attach = (store: Store, owner: AttachOwner, name: string, text = name) =>
  attachments.attach(store, { owner, name, hash: attachments.stage(store, Buffer.from(text)).hash }, H);

/**
 * Alexandre's renovation: Kitchen (Tiles, Sink), Garden (Hedge) and a loose
 * Budget topic, each with records around it, a folder, a vault and some trash.
 */
function renovation() {
  const store = openStore();
  insertVault(store);
  const folder = path.join(tempDir(), "renovation");
  fs.mkdirSync(folder);
  const project = records.createProject(store, { title: "Alexandre's renovation" }, H);
  const epic = (title: string) => records.createEpic(store, { projectId: project, title }, H);
  const topic = (title: string, epicId?: number) =>
    records.createTopic(store, { projectId: project, title, ...(epicId && { epicId }) }, H);
  const [kitchen, garden] = [epic("Kitchen"), epic("Garden")];
  const [tiles, sink] = [topic("Tiles", kitchen), topic("Sink", kitchen)];
  const [hedge, budget] = [topic("Hedge", garden), topic("Budget")];
  const onTopic = (id: number): Owner => ({ level: "topic", id });
  const onProject: Owner = { level: "project", id: project };
  const onKitchen = { level: "epic", id: kitchen } as const;

  createEntry(store, { title: "Supplier portal", kind: "login", level: { projectId: project, epicId: null } }, H);
  addFolder(store, { owner: onProject, path: folder }, H);
  const ownFolder = addFolder(store, { owner: onTopic(tiles), path: folder }, H);
  setActiveFolder(store, { owner: onTopic(tiles), folderId: ownFolder }, H);

  const contact = (name: string) =>
    people.createContact(store, { name, level: { projectId: project, epicId: null } }, H);
  const [martin, claire] = [contact("Alexandre Martin"), contact("Claire Dubois")];
  people.setReportTo(store, { record: ref("topic", budget), contactId: martin }, H);

  const laid = progress(store, tiles, "Laid the first row of tiles");
  attach(store, { kind: "entry", id: laid }, "tiles.jpg");
  moveToTrash(store, ref("entry", progress(store, tiles, "A line Alexandre deleted")), H);
  progress(store, budget, "Quote received");
  const ordered = progress(store, sink, "Ordered the sink");
  attach(store, { kind: "entry", id: ordered }, "sink.pdf");
  progress(store, hedge, "Trimmed the hedge");
  // The epic's own: only a whole Kitchen takes them.
  attach(store, { kind: "epic", id: kitchen }, "kitchen-plan.pdf");

  const note = (text: string) => notes.addNote(store, { projectId: project, text }, H);
  notes.fileNotes(store, { notes: [note("Kitchen opening hours")], to: onKitchen }, H);
  notes.fileNotes(store, { notes: [note("Grout colour: grey")], to: { level: "topic", id: tiles } }, H);
  notes.fileNotes(store, { notes: [note("Sink tap model")], to: { level: "topic", id: sink } }, H);
  note("Still in the inbox");
  const call = addTranscript(
    store,
    { owner: { level: "topic", id: tiles }, title: "Tiler call", source: "", text: "Tomorrow.", participants: [] },
    H,
  );
  markProcessed(store, { id: call, outputs: [ref("entry", laid), ref("entry", ordered)] }, H);

  const question = (owner: Owner, text: string, askedTo: number | null = null) =>
    ask(store, { owner, text, askedTo }, H);
  question(onTopic(budget), "Is the quote final?", martin);
  question(onTopic(sink), "Which tap?", claire);
  question(onKitchen, "Kitchen deadline?");
  question(onProject, "Overall budget?");

  const memory = (owner: Owner, title: string, context: kb.KbContext = {}) =>
    kb.create(store, { owner, kind: "memory", title, summary: `${title}, in one line`, body: title }, H, context);
  memory(onTopic(tiles), "Tile adhesive", { branch: "alexandre/tiles" });
  memory(onTopic(sink), "Sink drain");
  memory(onKitchen, "Kitchen layout");
  memory(onProject, "Supplier hours", { topicId: budget });
  memory(onProject, "Grout ratio", { sources: [{ type: "record", record: ref("topic", tiles) }] });
  memory(onProject, "Parking");
  return { store, project, kitchen, garden, tiles, sink, hedge, budget };
}
type Renovation = ReturnType<typeof renovation>;

const handover = (r: Renovation, selection: Partial<Handover>): ExportFile =>
  withContents(r.store, handoverFile(r.store, { projectId: r.project, epics: [], topics: [], ...selection }));
const wholeKitchen = (r: Renovation) => ({ epics: [r.kitchen], topics: [r.tiles, r.sink, r.budget] });

const titles = (list: { title: string }[]) => list.map(({ title }) => title).sort();
const names = (list: { name: string }[]) => list.map(({ name }) => name).sort();
const texts = (list: { text: string }[]) => list.map(({ text }) => text).sort();
const progressOf = (file: ExportFile) => texts(file.entries.filter(({ kind }) => kind === "progress"));

describe("a handover", () => {
  it("leaves the project's links out, and those of the colleague alone", () => {
    const r = renovation();
    records.setLinks(r.store, { projectId: r.project, links: [{ name: "Mine", url: "https://mine.example.com/" }] }, H);
    const first = handover(r, { topics: [r.tiles] });
    expect(JSON.stringify(first)).not.toContain("mine.example.com");
    const colleague = openStore();
    importFile(colleague, first);
    const links = [{ name: "Theirs", url: "https://theirs.example.com/" }];
    records.setLinks(colleague, { projectId: 1, links }, H);
    later();
    records.updateProject(r.store, r.project, { description: "Newer" }, H);
    importFile(colleague, handover(r, { topics: [r.tiles] }));
    expect(records.project(colleague, 1)).toMatchObject({ description: "Newer", links });
  });

  it("carries the ticked topics and what belongs to them only", () => {
    const r = renovation();
    expect(exportFile(r.store, r.project).vault).not.toBeNull();
    const file = handover(r, { topics: [r.tiles, r.budget] });
    expect(file.project).toBe(file.projects[0]?.uuid);
    expect(titles(file.epics)).toEqual(["Kitchen"]);
    expect(titles(file.topics)).toEqual(["Budget", "Tiles"]);
    expect(progressOf(file)).toEqual(["Laid the first row of tiles", "Quote received"]);
    expect(texts(file.notes)).toEqual(["Grout colour: grey"]);
    expect(texts(file.questions)).toEqual(["Is the quote final?"]);
    expect(titles(file.knowledge)).toEqual(["Grout ratio", "Supplier hours", "Tile adhesive"]);
    expect(names(file.contacts)).toEqual(["Alexandre Martin"]);
    expect(names(file.attachments)).toEqual(["tiles.jpg"]);
    expect(file.blobs).toHaveLength(1);
    // The transcript became an entry carried here, and one that is not.
    const laid = file.entries.find(({ text }) => text === "Laid the first row of tiles");
    expect(file.transcripts.map(({ outputs }) => outputs)).toEqual([[{ kind: "entry", uuid: laid?.uuid }]]);

    expect([file.vault, file.profile, file.folders]).toEqual([null, null, []]);
    const text = JSON.stringify(file);
    for (const pointer of ["active_folder", "context_folder", "branch"]) {
      expect(text).not.toMatch(new RegExp(`"${pointer}":"`));
    }
    for (const left of [
      ...["Supplier portal", "Sink", "Hedge", "Garden", "Claire", "inbox", "A line", "Parking", "Overall"],
      ...["Kitchen deadline", "Kitchen layout", "sink.pdf", "kitchen-plan", "Kitchen opening", "alexandre/tiles"],
    ]) {
      expect(text).not.toContain(left);
    }
  });

  it("of a whole epic brings the epic's own records, and no topic that was not shown", () => {
    const r = renovation();
    const late = records.createTopic(r.store, { projectId: r.project, epicId: r.kitchen, title: "Splashback" }, H);
    progress(r.store, late, "Started meanwhile");
    const file = handover(r, { epics: [r.kitchen], topics: [r.tiles, r.sink] });
    expect(titles(file.topics)).toEqual(["Sink", "Tiles"]);
    expect(texts(file.questions)).toEqual(["Kitchen deadline?", "Which tap?"]);
    expect(titles(file.knowledge)).toContain("Kitchen layout");
    expect(names(file.contacts)).toEqual(["Claire Dubois"]);
    expect(names(file.attachments)).toContain("kitchen-plan.pdf");
    expect(texts(file.notes)).toContain("Kitchen opening hours");
    expect(JSON.stringify(file)).not.toContain("Splashback");
    const empty = handover(r, { epics: [r.kitchen] });
    expect([titles(empty.epics), empty.topics]).toEqual([["Kitchen"], []]);

    const colleague = openStore();
    importFile(colleague, file);
    const mine = exported(colleague);
    expect(mine.questions.find(({ text }) => text === "Kitchen deadline?")).toMatchObject({ topic: null });
    expect(mine.questions.find(({ text }) => text === "Kitchen deadline?")?.epic).not.toBeNull();
    expect(mine.notes.find(({ text }) => text === "Kitchen opening hours")?.filed_epic).not.toBeNull();
    expect(mine.attachments.find(({ name }) => name === "kitchen-plan.pdf")?.epic).not.toBeNull();
  });

  it("needs a live topic or epic of the project", () => {
    const r = renovation();
    expect(refusal(() => handover(r, {}))).toMatch(/^invalid: nothing is selected/);
    moveToTrash(r.store, ref("topic", r.hedge), H);
    expect(refusal(() => handover(r, { topics: [r.hedge] }))).toMatch(/^invalid/);
    const projectId = records.createProject(r.store, { title: "Other" }, H);
    expect(refusal(() => handover(r, { projectId, epics: [r.garden], topics: [r.tiles] }))).toMatch(/^invalid/);
  });

  it("again updates the first one by UUID", () => {
    const r = renovation();
    const topics = [r.tiles, r.budget];
    const first = handover(r, { topics });
    const colleague = openStore();
    const report = importFile(colleague, first);
    expect([report.projects.created, report.epics.created, report.topics.created]).toEqual([1, 1, 2]);
    expect([report.entries.created, report.filesMissing]).toEqual([first.entries.length, []]);
    expect(colleague.value("SELECT count(*) FROM vault")).toBe(0);

    // Into an Acta that holds another topic of the project: nothing is there twice.
    const holder = openStore();
    importFile(holder, handover(r, { topics: [r.sink] }));
    const joined = importFile(holder, first);
    expect([joined.projects.created, joined.epics.created, joined.topics.created]).toEqual([0, 0, 2]);
    expect(titles(exported(holder).topics)).toEqual(["Budget", "Sink", "Tiles"]);

    later();
    progress(r.store, r.tiles, "Second row done");
    records.updateTopic(r.store, r.budget, { title: "Budget 2027" }, H);
    const second = importFile(colleague, handover(r, { topics }));
    expect(second.topics).toMatchObject({ created: 0, updated: 2 });
    const mine = exported(colleague);
    expect(titles(mine.topics)).toEqual(["Budget 2027", "Tiles"]);
    expect(progressOf(mine)).toEqual(["Laid the first row of tiles", "Quote received", "Second row done"]);
  });
});

/** The colleague's own project, with an epic and a topic. */
function buildingSite() {
  const store = openStore();
  const mine = records.createProject(store, { title: "Building site" }, H);
  const works = records.createEpic(store, { projectId: mine, title: "Works" }, H);
  records.createTopic(store, { projectId: mine, title: "Permits" }, H);
  return { store, mine, works };
}

const idOf = (store: Store, table: string, text: string, column = "title") =>
  store.value<number>(`SELECT id FROM ${table} WHERE ${column} = ?`, text) as number;

/** Every record is in the project of what holds it, and a note's questions are in its own. */
function expectConsistent(store: Store): void {
  for (const [table, topic, epic] of [
    ...[
      ["topics", "NULL", "epic_id"],
      ["contacts", "NULL", "epic_id"],
      ["vault_entries", "NULL", "epic_id"],
    ],
    ...["questions", "kb_entries", "transcripts", "folders", "attachments"].map((t) => [t, "topic_id", "epic_id"]),
    ["notes", "filed_topic_id", "filed_epic_id"],
  ]) {
    const astray = store.all(
      `SELECT x.id FROM ${table} x LEFT JOIN topics t ON t.id = ${topic === "NULL" ? "NULL" : `x.${topic}`}
       LEFT JOIN epics e ON e.id = x.${epic}
       WHERE coalesce(t.project_id, e.project_id, x.project_id) <> x.project_id`,
    );
    expect(astray, table).toEqual([]);
  }
  expect(
    store.all(
      `SELECT a.id FROM attachments a LEFT JOIN notes n ON n.id = a.note_id
       LEFT JOIN entries e ON e.id = a.entry_id LEFT JOIN topics t ON t.id = e.topic_id
       WHERE coalesce(n.project_id, t.project_id, a.project_id) <> a.project_id`,
    ),
  ).toEqual([]);
  expect(
    store.all(
      `SELECT n.id FROM notes n JOIN questions q ON q.id IN (n.answers, n.filed_question_id)
       WHERE q.project_id <> n.project_id`,
    ),
  ).toEqual([]);
}

describe("an import into a chosen project", () => {
  it("creates everything there and leaves the file's project out", () => {
    const r = renovation();
    const file = handover(r, wholeKitchen(r));
    const { store, mine } = buildingSite();
    expect(importPlaces(store, file)).toEqual({
      ownTitle: "Alexandre's renovation",
      ownId: null,
      others: [{ id: mine, title: "Building site" }],
      suggested: "own",
    });
    const into = { projectId: mine };
    const { report } = previewImport(store, file, { into });
    expect(report.projects).toEqual({ created: 0, updated: 0, skipped: 1 });
    expect([report.epics.created, report.topics.created]).toEqual([1, 3]);
    expect(records.tree(store, mine).epics).toHaveLength(1);

    expect(importFile(store, file, { into })).toEqual(report);
    expect(records.projects(store)).toHaveLength(1);
    // After what the project held.
    expect(records.epics(store, mine).map(({ title }) => title)).toEqual(["Works", "Kitchen"]);
    const loose = store.all("SELECT title FROM topics WHERE epic_id IS NULL ORDER BY position");
    expect(loose).toEqual([{ title: "Permits" }, { title: "Budget" }]);
    expectConsistent(store);
    const held = exported(store, mine);
    expect(titles(held.knowledge)).toContain("Supplier hours");
    expect(names(held.contacts)).toContain("Alexandre Martin");
    expect(held.attachments).toHaveLength(file.attachments.length);

    // The next one goes there again, and the same file changes nothing.
    expect(importPlaces(store, file)?.suggested).toEqual(into);
    const again = previewImport(store, file, { into });
    expect([again.report.topics.updated, again.report.entries.created, again.changes.rows]).toEqual([0, 0, []]);
  });

  it("never moves what is already here", () => {
    const r = renovation();
    const { store, mine, works } = buildingSite();
    importFile(store, handover(r, wholeKitchen(r)), { into: { projectId: mine } });
    const tiles = idOf(store, "topics", "Tiles");
    records.updateTopic(store, tiles, { epicId: works }, H);
    later();
    progress(r.store, r.tiles, "Second row done");
    ask(r.store, { owner: { level: "topic", id: r.tiles }, text: "Which joints?", askedTo: null }, H);
    records.updateTopic(r.store, r.tiles, { title: "Floor tiles" }, H);
    const hood = records.createTopic(r.store, { projectId: r.project, epicId: r.kitchen, title: "Hood" }, H);
    const selection = { epics: [r.kitchen], topics: [r.tiles, r.sink, r.budget, hood] };
    const second = handover(r, selection);

    const { rows } = previewImport(store, second, { into: "own" }).changes;
    expect(rows.map(({ title, isNew }) => [title, isNew])).toEqual([
      ["Hood", true],
      ["Floor tiles", false],
    ]);
    expect(rows[1]).toMatchObject({
      record: { kind: "topic", id: tiles },
      renamedFrom: "Tiles",
      changed: { status: false, description: false },
      gains: { entries: 1, questions: 1 },
    });
    importFile(store, second, { into: "own" });
    expect(records.topic(store, tiles)).toMatchObject({ projectId: mine, epicId: works, title: "Floor tiles" });
    // The new topic goes with its epic, where that one is.
    expect(records.topic(store, idOf(store, "topics", "Hood"))).toMatchObject({
      projectId: mine,
      epicId: idOf(store, "epics", "Kitchen"),
    });
    expectConsistent(store);

    // A plain import still puts records where the file has them.
    later();
    progress(r.store, r.tiles, "Third row done");
    importFile(store, handover(r, selection));
    expect(records.topic(store, tiles).projectId).not.toBe(mine);
  });

  it("takes a backup of one project with its folders and vault, never one of everything", () => {
    const r = renovation();
    const file = exported(r.store, r.project);
    const { store, mine } = buildingSite();
    importFile(store, file, { into: { projectId: mine } });
    expect(records.projects(store)).toHaveLength(1);
    expectConsistent(store);
    expect(store.value("SELECT project_id FROM vault_entries")).toBe(mine);
    expect(store.value("SELECT count(*) FROM folders WHERE project_id = ?", mine)).toBe(2);
    const everything = exported(r.store);
    expect(importPlaces(store, everything)).toBeNull();
    expect(refusal(() => importFile(store, everything, { into: "own" }))).toMatch(/^invalid.*one project/);
    moveToTrash(store, ref("project", mine), H);
    expect(refusal(() => importFile(store, file, { into: { projectId: mine } }))).toMatch(/^not_found/);
  });
});

describe("what is of this computer", () => {
  it("stays when the file does not have it", () => {
    const r = renovation();
    const first = handover(r, wholeKitchen(r));
    const store = openStore();
    importFile(store, first);
    const [tiles, budget] = [idOf(store, "topics", "Tiles"), idOf(store, "topics", "Budget")];
    const [adhesive, ratio] = [idOf(store, "kb_entries", "Tile adhesive"), idOf(store, "kb_entries", "Grout ratio")];
    const martin = idOf(store, "contacts", "Alexandre Martin", "name");
    const site = tempDir();
    const folder = addFolder(store, { owner: { level: "topic", id: tiles }, path: site }, H);
    setActiveFolder(store, { owner: { level: "topic", id: tiles }, folderId: folder }, H);
    sql(
      store,
      "UPDATE kb_entries SET context_folder_id = ?, context_branch = 'site', created_topic_id = ? WHERE id = ?",
      ...[folder, budget, adhesive],
    );
    sql(store, "UPDATE kb_entries SET state = 'superseded', superseded_by = ? WHERE id = ?", adhesive, ratio);
    sql(store, "UPDATE contacts SET epic_id = ? WHERE id = ?", idOf(store, "epics", "Kitchen"), martin);

    later();
    const updated_at = Date.now();
    const second: ExportFile = {
      ...first,
      topics: first.topics.map((t) => ({ ...t, updated_at, report_to: null })),
      knowledge: first.knowledge.map((k) => ({
        ...{ ...k, updated_at, created_topic: null, superseded_by: null },
        state: k.title === "Grout ratio" ? "superseded" : k.state,
      })),
      contacts: first.contacts.map((c) => ({ ...c, updated_at, job_title: "Tiler" })),
      questions: [],
    };
    // The question of Budget, outside Kitchen, would widen the contact.
    sql(store, "UPDATE questions SET asked_contact_id = NULL");
    expect(importFile(store, second).topics.updated).toBe(3);
    expect(records.topic(store, tiles).activeFolderId).toBe(folder);
    const pointers = (id: number) =>
      store.get<object>(
        "SELECT context_folder_id, context_branch, created_topic_id, superseded_by FROM kb_entries WHERE id = ?",
        id,
      );
    expect(pointers(adhesive)).toEqual({
      ...{ context_folder_id: folder, context_branch: "site", created_topic_id: budget, superseded_by: null },
    });
    expect(pointers(ratio)).toMatchObject({ superseded_by: adhesive });
    expect(people.contact(store, martin)).toMatchObject({ jobTitle: "Tiler", level: { epicId: 1 } });

    // What the file has replaces it, and an entry live again has no successor.
    const created_topic = first.topics.find(({ title }) => title === "Tiles")?.uuid ?? null;
    const knowledge = second.knowledge.map((k) => ({
      ...{ ...k, updated_at: updated_at + 1, created_topic },
      state: "live" as const,
    }));
    importFile(store, { ...second, knowledge });
    expect(pointers(adhesive)).toMatchObject({ created_topic_id: tiles, context_folder_id: folder });
    expect(pointers(ratio)).toMatchObject({ superseded_by: null });
  });
});

describe("the list of changes", () => {
  it("is what the import writes", () => {
    const r = renovation();
    const file = handover(r, wholeKitchen(r));
    const store = openStore();
    const first = previewImport(store, file, { into: "own" }).changes;
    expect(first.rows.map(({ title, isNew }) => [title, isNew])).toEqual([
      ["Budget", true],
      ["Kitchen", true],
      ["Tiles", true],
      ["Sink", true],
    ]);
    const none = { entriesChanged: 0, questionsChanged: 0, knowledgeChanged: 0 };
    // Acta's own events are not entries here.
    expect(first.rows[2]?.gains).toEqual({
      ...{ ...none, entries: 1, questions: 0, notes: 1, knowledge: 1, files: 1, transcripts: 1, contacts: 0 },
    });
    expect(first.elsewhere).toMatchObject({ contacts: 2, knowledge: 2 });
    importFile(store, file, { into: "own" });

    later();
    const patch = { status: "blocked", state: "Waiting for the bank", description: "Alexandre's budget" } as const;
    records.updateTopic(r.store, r.budget, patch, H);
    // A newer time alone is no change.
    sql(r.store, "UPDATE topics SET updated_at = updated_at + 1000 WHERE id = ?", r.sink);
    const { report, changes } = previewImport(store, handover(r, wholeKitchen(r)), { into: "own" });
    expect(report.topics.updated).toBe(2);
    expect(changes.rows).toMatchObject([
      {
        ...{ title: "Budget", status: "blocked", isNew: false, renamedFrom: null },
        changed: { status: true, state: true, description: true, due: false, report: false },
      },
    ]);
  });
});

describe("a note of a project that both have", () => {
  /** With three notes in the inbox; the ids are the same on both sides. */
  function shared() {
    const r = renovation();
    const ids = ["First", "Second", "Third"].map((text) => notes.addNote(r.store, { projectId: r.project, text }, H));
    const store = openStore();
    importFile(store, exported(r.store, r.project));
    later();
    const here = (text: string) => idOf(store, "notes", text, "text");
    const row = (id: number) =>
      store.get<object>(
        "SELECT project_id, text, filed_at, filed_topic_id, filed_question_id, answers FROM notes WHERE id = ?",
        id,
      );
    return {
      r,
      ids: ids as [number, number, number],
      store,
      here,
      row,
      own: idOf(store, "projects", "Alexandre's renovation"),
    };
  }

  it("takes its files to the project it is filed in", () => {
    const { r, ids, store, here, row, own } = shared();
    const first = here("First");
    attach(store, { kind: "note", id: first }, "local.pdf");
    moveToTrash(store, ref("attachment", attach(store, { kind: "note", id: first }, "trashed.pdf").id), H);
    const other = records.createProject(store, { title: "Other" }, H);
    const topicId = records.createTopic(r.store, { projectId: r.project, title: "New here" }, H);
    notes.fileNotes(r.store, { notes: [ids[0]], to: { level: "topic", id: topicId } }, H);
    importFile(store, exported(r.store, r.project), { into: { projectId: other } });
    expectConsistent(store);
    expect(row(first)).toMatchObject({ project_id: other });
    // Each project's backup still restores alone.
    for (const id of [own, other]) importFile(openStore(), exported(store, id));
  });

  it("stays dismissed, or filed where it is here", () => {
    const { r, ids, store, here, row, own } = shared();
    const [dismissed, filed] = [here("Second"), here("Third")];
    notes.dismissNotes(store, [dismissed], H);
    const sink = store.value<number>("SELECT id FROM topics WHERE title = 'Sink' AND project_id = ?", own) as number;
    notes.fileNotes(store, { notes: [filed], to: { level: "topic", id: sink } }, H);
    later();
    for (const id of ids.slice(1)) {
      const { text } = notes.note(r.store, id);
      notes.updateNote(r.store, { id, text: `${text}!` }, H);
    }
    notes.noteToQuestion(r.store, { id: ids[2], owner: { level: "topic", id: r.tiles } }, H);
    importFile(store, exported(r.store, r.project), { into: "own" });
    expect(row(dismissed)).toMatchObject({ text: "Second!", filed_topic_id: null, filed_question_id: null });
    expect(row(dismissed)).not.toMatchObject({ filed_at: null });
    expect(row(filed)).toMatchObject({ text: "Third!", filed_topic_id: sink, filed_question_id: null });
  });

  it("goes with the question it became, unless it was settled here", () => {
    const { r, ids, store, here, row, own } = shared();
    const [dismissed, open] = [here("First"), here("Second")];
    notes.dismissNotes(store, [dismissed], H);
    notes.setNoteAnswers(store, { id: open, questionId: idOf(store, "questions", "Overall budget?", "text") }, H);
    sql(store, "UPDATE projects SET position = 7 WHERE id = ?", own);
    const other = records.createProject(store, { title: "Other" }, H);
    later();
    for (const id of ids.slice(0, 2)) {
      notes.noteToQuestion(r.store, { id, owner: { level: "project", id: r.project } }, H);
    }
    records.updateProject(r.store, r.project, { description: "Changed" }, H);
    const file = exported(r.store, r.project);
    importFile(store, file, { into: { projectId: other } });
    importFile(store, file, { into: "own" });
    expectConsistent(store);
    expect(row(dismissed)).toMatchObject({ project_id: own, filed_question_id: null, answers: null });
    expect(row(open)).toMatchObject({ project_id: other, filed_question_id: expect.any(Number), answers: null });
    // The project keeps its place in the sidebar.
    expect(records.project(store, own)).toMatchObject({ description: "Changed" });
    expect(store.value("SELECT position FROM projects WHERE id = ?", own)).toBe(7);
  });
});

describe("numbers in texts", () => {
  const second = () => {
    const store = openStore();
    records.createTopic(store, { projectId: records.createProject(store, { title: "Mine" }, H), title: "Other" }, H);
    return store;
  };
  const texts = (store: Store) =>
    store
      .all<{ id: number; title: string; state: string }>("SELECT id, title, state FROM topics ORDER BY id")
      .map(({ id, title, state }) => [`T-${id}`, title, state]);

  /** Tiles is T-1, Sink T-2; `Pipes` K-1 says both. */
  function kitchen() {
    const store = openStore();
    const project = records.createProject(store, { title: "Renovation" }, H);
    const topic = (title: string) => {
      later();
      return records.createTopic(store, { projectId: project, title }, H);
    };
    const [tiles, sink] = [topic("Tiles"), topic("Sink")];
    const first = progress(store, sink, "Measured");
    const state = "Waits for T-2 and `T-2#1`. Not requirement T-2, `rm T-2 x`, a/T-2 nor T-2 days. T-99 is nobody.";
    log(store, { topicId: tiles, kind: "progress", text: "See T-2#1, then K-1.", state }, H);
    const owner: Owner = { level: "project", id: project };
    kb.create(store, { owner, kind: "memory", title: "Pipes", summary: "Order", body: "T-1 before T-2" }, H);
    return { store, project, tiles, sink, first };
  }

  it("name the same records in an Acta that has others", () => {
    const { store, project } = kitchen();
    const there = second();
    const file = exportFile(store, project);
    importFile(there, file);
    const state = "Waits for T-3 and `T-3#1`. Not requirement T-2, `rm T-2 x`, a/T-2 nor T-2 days. T-99 is nobody.";
    expect(texts(there)).toEqual([
      ["T-1", "Other", ""],
      ["T-2", "Tiles", state],
      ["T-3", "Sink", ""],
    ]);
    expect(there.value("SELECT text FROM entries WHERE text LIKE 'See%'")).toBe("See T-3#1, then K-1.");
    expect(there.value("SELECT body FROM kb_entries")).toBe("T-2 before T-3");
    // The search finds the new words, and no revision was made of the change.
    expect(there.all("SELECT rev, body FROM kb_revisions")).toEqual([{ rev: 1, body: "T-2 before T-3" }]);
    importFile(there, file);
    expect(there.value("SELECT count(*) FROM kb_revisions")).toBe(1);

    // What the colleague changes comes back in the first one's numbers.
    later();
    records.updateTopic(there, 3, { title: "Sink, after T-2" }, H);
    importFile(
      store,
      exportFile(there, there.value<number>("SELECT id FROM projects WHERE title = 'Renovation'") ?? 0),
    );
    expect(records.topic(store, 2).title).toBe("Sink, after T-1");
  });

  it("come back right from a handover of one topic, and stay right after a second one", () => {
    const { store, project, tiles, sink } = kitchen();
    const there = second();
    const hand = (topics: number[]) => handoverFile(store, { projectId: project, epics: [], topics });
    importFile(there, hand([tiles, sink]));
    const state = (s: Store, title: string) => texts(s).find((row) => row[1] === title)?.[2];
    expect(state(there, "Tiles")).toMatch(/^Waits for T-3 /);
    const before = state(store, "Tiles");

    later();
    records.updateTopic(there, 2, { description: "Changed" }, H);
    const own = there.value<number>("SELECT id FROM projects WHERE title = 'Renovation'") as number;
    importFile(store, handoverFile(there, { projectId: own, epics: [], topics: [2] }));
    expect(records.topic(store, tiles)).toMatchObject({ description: "Changed" });
    expect(state(store, "Tiles")).toBe(before);

    later();
    records.updateTopic(store, tiles, { description: "Again" }, H);
    importFile(there, hand([tiles]));
    expect(records.topic(there, 2)).toMatchObject({ description: "Again" });
    expect(state(there, "Tiles")).toMatch(/^Waits for T-3 /);
  });

  it("stay as written when the file does not say what they mean", () => {
    const { store, project } = kitchen();
    const file = exportFile(store, project);
    expect(file.names.map(({ name }) => name)).toEqual(["K-1", "T-1", "T-2", "T-2#1"]);
    const there = second();
    importFile(there, { ...file, names: [] });
    expect(texts(there)[1]?.[2]).toMatch(/^Waits for T-2 /);
  });

  it.each([
    ["requirements R-1, R-2 and R-3, not R-4", "requirements R-1, R-2 and R-3, not R-104"],
    ["requirement `R-1`, meeting `R-1`", "requirement `R-1`, meeting `R-101`"],
    [
      "T0 is Monday, run `deploy.sh`, at T-3 freeze\nSee T-3",
      "T0 is Monday, run `deploy.sh`, at T-3 freeze\nSee T-103",
    ],
    ["T-1/T-2, T-3.", "T-101/T-102, T-103."],
    ["T-1\n```\nT-2\n```\nT-3 ~~~ T-4\n~~~\nT-5", "T-101\n```\nT-2\n```\nT-103 ~~~ T-104\n~~~\nT-5"],
    ["requirements `R-1`, `R-2`; R-3, `x R-4`", "requirements `R-1`, `R-2`; R-103, `x R-4`"],
    [
      "- ```sh\n  T-1\n  ```\n- T-2\n> ```\n> T-3\n> ```\nT-4",
      "- ```sh\n  T-1\n  ```\n- T-102\n> ```\n> T-3\n> ```\nT-104",
    ],
    ["```x T-1``` then T-2", "```x T-1``` then T-102"],
    ["Exercice N-1, N-12", "Exercice N-1, N-112"],
  ])("%s", (text, expected) => {
    expect(rename(text, (name) => name.replace(/\d+/, (n) => String(Number(n) + 100)))).toBe(expected);
  });
});
