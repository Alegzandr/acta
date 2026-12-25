import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ExportFile, readDocument, type X, type XKind } from "../src/core/exchange/format.ts";
import { handoverFile } from "../src/core/exchange/handover.ts";
import { importFile, previewImport } from "../src/core/exchange/import.ts";
import { MemoryKeyStore } from "../src/core/keys.ts";
import type { AttachOwner, Author, Owner, RecordRef } from "../src/core/model.ts";
import { SCHEMA_VERSION } from "../src/core/schema.ts";
import * as attachments from "../src/core/store/attachments.ts";
import * as folders from "../src/core/store/folders.ts";
import * as kb from "../src/core/store/kb.ts";
import { links } from "../src/core/store/kb-links.ts";
import { pairsOf, recordPair } from "../src/core/store/kb-pairs.ts";
import { supersede } from "../src/core/store/kb-states.ts";
import { trashMaintenance } from "../src/core/store/maintenance.ts";
import * as notes from "../src/core/store/notes.ts";
import * as people from "../src/core/store/people.ts";
import * as questions from "../src/core/store/questions.ts";
import * as records from "../src/core/store/records.ts";
import type { Store } from "../src/core/store/store.ts";
import { entryBySeq, log } from "../src/core/store/timeline.ts";
import {
  addTranscript,
  markProcessed,
  transcript,
  transcripts,
  transcriptText,
} from "../src/core/store/transcripts.ts";
import { moveToTrash, restore, restoreMany, trash } from "../src/core/store/trash.ts";
import { createEntry } from "../src/core/store/vault.ts";
import { MS_PER_DAY as DAY } from "../src/core/time.ts";
import { exported, insertVault, openStore, refusal, tempDir } from "./helpers.ts";

const H = "human";
const C = "claude";

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 24, 12), toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});
/** What is written next is newer. */
const later = (ms = 1000) => vi.setSystemTime(Date.now() + ms);

const sql = (store: Store, text: string, ...params: (number | string | null)[]) =>
  store.write(() => store.run(text, ...params));
const all = <T>(store: Store, text: string) => store.all<T>(text);
const ref = (kind: RecordRef["kind"], id: number): RecordRef => ({ kind, id });

function folderIn(dir: string, name: string): string {
  const folder = path.join(dir, name);
  fs.mkdirSync(folder, { recursive: true });
  return fs.realpathSync.native(folder);
}

function attach(store: Store, owner: AttachOwner, name: string, bytes: string | Buffer) {
  return attachments.attach(store, { owner, name, hash: attachments.stage(store, Buffer.from(bytes)).hash }, H);
}

/** At least one record of each kind, with every kind of reference and some trash. */
function populated() {
  const store = openStore();
  const dir = tempDir();
  const project = records.createProject(store, { title: "Acta", description: "Tracker for Alexandre" }, H);
  const epic = records.createEpic(store, { projectId: project, title: "Storage" }, H);
  const topic = records.createTopic(store, { projectId: project, epicId: epic, title: "Keys" }, H);
  const onTopic = { level: "topic", id: topic } as const;
  const onEpic = { level: "epic", id: epic } as const;
  const entry = log(store, { topicId: topic, kind: "decision", text: "Raw key", state: "Decided." }, C);
  records.setDue(store, { record: onTopic, dueOn: "2026-12-15" }, H);
  records.setDue(store, { record: onEpic, dueOn: "2027-01-31" }, H);

  const folder = folders.addFolder(store, { owner: onEpic, path: folderIn(dir, "repo") }, H);
  folders.setFolderName(store, { id: folder, name: "Storage repo" }, H);
  folders.setFolderIcon(store, { id: folder, icon: "database" }, H);
  folders.setCommitSettings(store, { id: folder, mode: "push", asUser: true, onDefault: true }, H);
  folders.addFolder(store, { owner: onTopic, path: folderIn(dir, "docs") }, H);
  folders.setActiveFolder(store, { owner: onTopic, folderId: folder }, H);

  const level = (projectId: number | null, epicId: number | null = null) => ({ projectId, epicId });
  const helene = people.createContact(store, { name: "Hélène", level: level(project, epic) }, H);
  const marie = people.createContact(store, { name: "Marie", level: level(null) }, H);
  const paul = people.createContact(store, { name: "Paul", level: level(project) }, H);
  people.updateContact(
    store,
    marie,
    { jobTitle: "Head of legal", company: "Acme", email: "m@example.com", addressNote: "Formal." },
    H,
  );
  people.setReportTo(store, { record: ref("topic", topic), contactId: marie }, H);
  people.setReported(store, { record: ref("topic", topic), reported: true }, H);
  people.setReportTo(store, { record: ref("epic", epic), contactId: helene }, H);
  people.setProfile(store, { name: "Alexandre", jobTitle: "Product designer" });

  const ask = (owner: Owner, text: string, askedTo: number | null = null) =>
    questions.ask(store, { owner, text, askedTo, expectedOn: askedTo ? "2026-12-04" : null }, H);
  const question = ask(onTopic, "Can we keep v1?", helene);
  questions.answer(store, { id: question, answer: "Yes.", logDecision: true }, H);
  const open = ask({ level: "project", id: project }, "Who pays?");

  const note = (text: string, author: Author = H) => notes.addNote(store, { projectId: project, text }, author);
  const filed = note("Note from Alexandre");
  attach(store, { kind: "note", id: filed }, "plan.txt", "plan");
  notes.fileNotes(store, { notes: [filed], to: onTopic }, H);
  notes.noteToEntry(store, { id: note("Became an entry"), topicId: topic }, H);
  notes.noteToQuestion(store, { id: note("Became a question?"), owner: onEpic }, H);
  notes.dismissNotes(store, [note("Duplicate")], C);
  const inbox = note("Tell Paul", C);
  people.setReportTo(store, { record: ref("note", inbox), contactId: paul }, H);
  notes.setNoteAnswers(store, { id: inbox, questionId: open }, H);
  attach(store, { kind: "entry", id: entry.id }, "again.txt", "plan");
  moveToTrash(store, ref("attachment", attach(store, { kind: "epic", id: epic }, "old.txt", "old").id), H);

  const call = addTranscript(
    store,
    {
      owner: onTopic,
      title: "Weekly",
      metOn: "2026-12-01",
      source: "call.vtt",
      text: "Marie: hello\nPaul: hi",
      participants: [marie, paul],
    },
    H,
  );
  markProcessed(store, { id: call, outputs: [ref("question", open)] }, C);

  const memory = (title: string): kb.NewKb => ({
    owner: onTopic,
    kind: "memory",
    title,
    summary: `${title}, in one line`,
    body: `# ${title}\nx\n`,
  });
  const old = kb.create(store, memory("Old fact"), H);
  const { id: fact } = supersede(store, { create: memory("New fact") }, [old], C, {
    ...{ session: "local-only", topicId: topic, branch: "feature/kb" },
    ...{ contextFolderId: folder, contextBranch: "feature/kb" },
    sources: [
      { type: "commit", commit: "9e92ba4" },
      { type: "record", record: ref("topic", topic) },
    ],
  });
  kb.update(store, fact, { edit: { type: "body", text: "# A\ny\n" } }, C);
  later();
  recordPair(store, fact, kb.create(store, memory("Another fact"), H), "duplicate", 0.75, C);

  moveToTrash(store, ref("topic", records.createTopic(store, { projectId: project, title: "Trashed" }, H)), H);
  const other = records.createProject(store, { title: "Other" }, H);
  records.createTopic(store, { projectId: other, title: "Elsewhere" }, H);
  return { store, dir, project, epic, topic, folder, fact, old, marie, helene, call };
}

/** The document without its time, as an import of it leaves a database: folders new there are Manual. */
const comparable = (file: ExportFile): ExportFile => ({
  ...file,
  exported_at: 0,
  folders: file.folders.map((f) => ({ ...f, commit_mode: "manual", commit_as_user: null, commit_on_default: false })),
});

const copyOf = (store: Store): Store => {
  const copy = openStore();
  importFile(copy, exported(store));
  return copy;
};

/** The file with each record that `patch` answers for changed, and newer by a minute. */
function edited<K extends XKind>(file: ExportFile, kind: K, patch: (x: X<K>) => Partial<X<K>> | null): ExportFile {
  const list = (file[kind] as X<K>[]).map((x) => {
    const changes = patch(x);
    return changes ? { ...x, updated_at: (x.updated_at as number) + 60_000, ...changes } : x;
  });
  return { ...file, [kind]: list };
}

const findIn = <K extends XKind>(file: ExportFile, kind: K, test: (x: X<K>) => boolean) =>
  (file[kind] as X<K>[]).find(test) as X<K>;
const storageRepo = (store: Store) => findIn(exported(store), "folders", (f) => f.name === "Storage repo");

const written = (report: ReturnType<typeof importFile>) =>
  Object.values(report).reduce((sum: number, c) => (c?.created === undefined ? sum : sum + c.created + c.updated), 0);

describe("export and import", () => {
  it("lose nothing", () => {
    const { store } = populated();
    const first = exported(store);
    for (const [name, list] of Object.entries(first)) {
      // Its texts name no record: see handover.test.ts.
      if (Array.isArray(list) && name !== "names") expect(list.length, name).toBeGreaterThan(0);
    }
    const text = JSON.stringify(first);
    for (const local of ["local-only", "name_key", "commit_settings"]) expect(text).not.toContain(local);

    const copy = openStore();
    const report = importFile(copy, first);
    expect([report.topics.created, report.contacts.created, report.lifted, report.revived]).toEqual([3, 3, 0, 0]);
    expect(comparable(exported(copy))).toEqual(comparable(first));
    expect(copy.all("PRAGMA foreign_key_check")).toEqual([]);
    // Nothing shows as new, and the same file again changes nothing.
    expect(all(copy, "SELECT count(*) AS n FROM read_markers")).toEqual([{ n: 6 }]);
    expect(written(importFile(copy, first))).toBe(0);
    expect(comparable(exported(copy))).toEqual(comparable(first));
    expect(copy.snapshots().map(({ kind }) => kind)).toEqual(["import"]);
  });

  it("read back as the records they were", () => {
    const { store, fact, old, call } = populated();
    const copy = copyOf(store);
    const mine = <T>(table: string, id: number, read: (s: Store, id: number) => T) => {
      const uuid = store.value<string>(`SELECT uuid FROM ${table} WHERE id = ?`, id) as string;
      return [
        read(store, id),
        read(copy, copy.value<number>(`SELECT id FROM ${table} WHERE uuid = ?`, uuid) as number),
      ];
    };
    const [was, is] = mine("kb_entries", fact, kb.entry);
    expect(is).toMatchObject({ contextBranch: "feature/kb", verifiedAt: was?.verifiedAt, verifiedBy: "claude" });
    expect(is?.contextFolderId).not.toBeNull();
    expect(is?.createdSession).toBeNull();
    expect(mine("kb_entries", fact, (s, id) => links(s, id).length)).toEqual([2, 2]);
    expect(mine("kb_entries", fact, (s, id) => pairsOf(s, id).length)).toEqual([1, 1]);
    expect(mine("kb_entries", old, kb.entry)[1]).toMatchObject({ state: "superseded", supersededBy: is?.id });
    const [before, after] = mine("transcripts", call, transcript);
    expect(after).toMatchObject({ lines: 2, chars: before?.chars, title: "Weekly" });
    expect(after?.participants.map(({ name }) => name)).toEqual(["Marie", "Paul"]);
    expect(mine("transcripts", call, transcriptText)[1]).toBe("Marie: hello\nPaul: hi");
    expect(all(copy, "SELECT hash FROM attachment_blobs WHERE complete = 1")).toHaveLength(2);
  });

  it("of one project hold what is its own, and the contacts it names", () => {
    const { store, project, marie } = populated();
    people.createContact(store, { name: "Unnamed", level: { projectId: null, epicId: null } }, H);
    const file = exported(store, project);
    expect(file.projects.map(({ uuid }) => uuid)).toEqual([file.project]);
    expect(file.topics.every((t) => t.project === file.project)).toBe(true);
    expect(file.contacts.map(({ name }) => name).sort()).toEqual(["Hélène", "Marie", "Paul"]);
    expect(file.profile).toBeNull();
    const copy = openStore();
    importFile(copy, file);
    expect(records.projects(copy)).toHaveLength(1);
    expect(people.contact(store, marie).level.projectId).toBeNull();
    expect(refusal(() => exported(store, 99))).toBe("not_found: P-99 not found");
  });

  it("say version 9 only when an older Acta would not know one of the authors", () => {
    const { store } = populated();
    const version = () => exported(store).version;
    expect(version()).toBe(8);
    // The word alone, in a text, is not an author.
    const project = records.createProject(store, { title: "codex", description: "gemini" }, C);
    expect(version()).toBe(8);
    notes.addNote(store, { projectId: project, text: "Tell Marie" }, "codex");
    expect(version()).toBe(9);
    const copy = openStore();
    importFile(copy, exported(store));
    expect(exported(copy).version).toBe(9);
  });

  it("say version 10 only when a transcript is on a project, and bring it back there", () => {
    const { store } = populated();
    const project = records.trees(store).find(({ looseTopics }) => looseTopics.length > 0)?.project.id ?? 0;
    const input = { title: "Steering", text: "Alexandre: hello" };
    const id = addTranscript(store, { ...input, owner: { level: "project", id: project } }, H);
    const file = exported(store);
    expect(file.version).toBe(10);
    const copy = openStore();
    importFile(copy, file);
    importFile(copy, file);
    const uuid = store.value<string>("SELECT uuid FROM projects WHERE id = ?", project) ?? "";
    const there = copy.value<number>("SELECT id FROM projects WHERE uuid = ?", uuid) ?? 0;
    expect(transcripts(copy, { level: "project", id: there })).toMatchObject([{ title: "Steering" }]);
    // It is not one of the topics handed over: any Acta can read them.
    const [topic = 0] = store
      .all<{ id: number }>("SELECT id FROM topics WHERE project_id = ?", project)
      .map((t) => t.id);
    const given = handoverFile(store, { projectId: project, epics: [], topics: [topic] });
    expect(given.transcripts.map(({ title }) => title)).not.toContain("Steering");
    expect(given.version).toBe(8);
    moveToTrash(store, { kind: "transcript", id }, H);
    expect(exported(store).version).toBe(10);
  });

  it("refuse another format in memory too", () => {
    const { store } = populated();
    const file = exported(store);
    expect(refusal(() => previewImport(store, { ...file, version: 4 }))).toMatch(/^format_too_old/);
    expect(refusal(() => importFile(store, { ...file, version: 11 }))).toMatch(/^format_too_new/);
    expect(store.snapshots()).toEqual([]);
  });

  it("write nothing when a record names one that is nowhere", () => {
    const { store } = populated();
    const file = edited(exported(store), "topics", () => ({ epic: "Storage" }));
    const copy = openStore();
    expect(refusal(() => importFile(copy, file))).toMatch(/^invalid: .*epics/);
    expect(records.projects(copy)).toEqual([]);
  });

  it("can be tried on a read-only database", () => {
    const { store } = populated();
    const file = exported(store);
    const dir = tempDir();
    const keys = new MemoryKeyStore();
    const newer = openStore(dir, keys);
    sql(newer, "UPDATE meta SET value = ? WHERE key = 'min_compatible_version'", String(SCHEMA_VERSION + 1));
    const copy = openStore(dir, keys);
    expect(previewImport(copy, file).report.topics.created).toBe(3);
    expect(records.projects(copy)).toEqual([]);
    expect(all(copy, "SELECT 1 FROM attachment_blobs")).toEqual([]);
    expect(refusal(() => importFile(copy, file))).toMatch(/^read_only/);
    expect(fs.existsSync(path.join(dir, "snapshots"))).toBe(false);
  });
});

describe("a merge", () => {
  it("takes the newer version, and never puts a live record in the trash", () => {
    const store = openStore();
    const projectId = records.createProject(store, { title: "Acta" }, H);
    const keys = records.createTopic(store, { projectId, title: "Keys" }, H);
    const gone = records.createTopic(store, { projectId, title: "Gone" }, H);
    const file = edited(exported(store), "topics", (t) =>
      t.title === "Keys"
        ? { title: "Keys, by Alexandre", deleted_at: t.updated_at, deleted_by: H as Author }
        : { title: "Stale", updated_at: t.updated_at - 10_000 },
    );
    moveToTrash(store, ref("topic", gone), H);
    const expected = { created: 0, updated: 1, skipped: 1 };
    expect(previewImport(store, file).report.topics).toEqual(expected);
    expect(records.topic(store, keys).title).toBe("Keys");
    expect(importFile(store, file).topics).toEqual(expected);
    expect(records.topic(store, keys).title).toBe("Keys, by Alexandre");
    expect(refusal(() => records.topic(store, gone))).toMatch(/^not_found/);

    // A newer version that is live brings it back, whole.
    importFile(
      store,
      edited(exported(store), "topics", () => ({ deleted_at: null, deleted_by: null })),
    );
    expect(records.topic(store, gone).title).toBe("Gone");
    expect(all(store, "SELECT 1 FROM topics WHERE deleted_batch IS NOT NULL")).toEqual([]);
  });

  it("keeps entry numbers unique", () => {
    const { store, topic } = populated();
    const copy = copyOf(store);
    const mine = log(store, { topicId: topic, kind: "progress", text: "from A" }, H);
    const there = copy.value<number>("SELECT id FROM topics WHERE title = 'Keys'") as number;
    const theirs = log(copy, { topicId: there, kind: "progress", text: "from B" }, H);
    expect(mine.seq).toBe(theirs.seq);
    importFile(store, exported(copy));
    expect(entryBySeq(store, topic, mine.seq as number).text).toBe("from A");
    expect(entryBySeq(store, topic, (mine.seq as number) + 1).text).toBe("from B");
  });

  it("keeps both histories of a document, and the one shown is the last text", () => {
    const store = openStore();
    const projectId = records.createProject(store, { title: "Acta" }, H);
    const owner: Owner = { level: "project", id: projectId };
    const id = kb.create(store, { owner, kind: "document", title: "Spec", summary: "x", body: "x" }, H);
    const write = (s: Store, body: string) => kb.update(s, id, { edit: { type: "body", text: body } }, H);
    const base = exported(store);
    const copy = copyOf(store);
    write(store, "y");
    write(store, "z");
    importFile(
      store,
      edited(base, "knowledge", () => ({ body: "remote" })),
    );
    expect(kb.entry(store, id)).toMatchObject({ body: "remote", rev: 4 });
    expect(kb.revision(store, id, 4).body).toBe("remote");

    write(copy, "b2");
    write(copy, "b3");
    const report = importFile(store, exported(copy));
    expect([report.knowledge.skipped, report.revisions.created]).toEqual([1, 2]);
    expect(kb.entry(store, id)).toMatchObject({ body: "remote", rev: 4 });
    expect(kb.history(store, id).total).toBe(6);
    expect(write(store, "after")).toBe(7);
  });

  it("follows a content edited elsewhere, and keeps the one here as a version", () => {
    const { store } = populated();
    const copy = copyOf(store);
    later();
    const id = copy.value<number>("SELECT id FROM attachments WHERE name = 'plan.txt'") as number;
    attachments.replaceContent(copy, { id, hash: attachments.stage(copy, Buffer.from("a better plan")).hash }, H);
    importFile(store, exported(copy));
    const here = store.value<number>("SELECT id FROM attachments WHERE name = 'plan.txt'") as number;
    expect(Buffer.from(attachments.content(store, { id: here })).toString()).toBe("a better plan");
    expect(attachments.versions(store, here)).toHaveLength(1);
  });

  it("refuses a content that is not the one it names", () => {
    const { store } = populated();
    const file = exported(store);
    const [blob, ...rest] = file.blobs as [ExportFile["blobs"][number], ...ExportFile["blobs"]];
    for (const changed of [{ content: Buffer.from("AAA") }, { size: blob.size + 1 }, { hash: "0".repeat(64) }]) {
      const bad = { ...file, blobs: [{ ...blob, ...changed }, ...rest] };
      expect(refusal(() => importFile(openStore(), bad))).toMatch(/^invalid.*damaged/);
    }
  });

  it("carries a merge of contacts to what named the merged one", () => {
    const { store, topic, marie } = populated();
    const copy = copyOf(store);
    const idIn = (uuid: string) => copy.value<number>("SELECT id FROM contacts WHERE uuid = ?", uuid) as number;
    const dubois = people.createContact(store, { name: "Marie Dubois", level: { projectId: null, epicId: null } }, H);
    const uuids = [marie, dubois].map((id) => people.contact(store, id).uuid) as [string, string];
    const there = records.projects(copy)[0]?.id as number;
    const note = notes.addNote(copy, { projectId: there, text: "Tell Marie" }, H);
    people.setReportTo(copy, { record: ref("note", note), contactId: idIn(uuids[0]) }, H);
    later();
    people.mergeContacts(store, { from: marie, into: dubois }, C);
    const file = exported(store);
    importFile(copy, file);
    const into = idIn(uuids[1]);
    expect(notes.note(copy, note).reportTo?.id).toBe(into);
    expect(people.contactAny(copy, idIn(uuids[0]))).toMatchObject({ mergedInto: into, deletedBy: C });
    const topicThere = copy.value<number>("SELECT id FROM topics WHERE title = 'Keys'") as number;
    expect(records.topic(copy, topicThere).report.to?.id).toBe(into);
    expect(records.topic(store, topic).report.to?.id).toBe(dubois);
    // A reference the file still makes to the merged one goes to the other.
    importFile(
      copy,
      edited(file, "topics", (t) => (t.title === "Keys" ? { report_to: uuids[0] } : null)),
    );
    expect(records.topic(copy, topicThere).report.to?.id).toBe(into);
  });

  it("carries a merge of contacts, and its undo, to the events that name them", () => {
    const { store, marie } = populated();
    const copy = copyOf(store);
    const dubois = people.createContact(store, { name: "Marie Dubois", level: { projectId: null, epicId: null } }, H);
    const [a, b] = [marie, dubois].map((id) => people.contact(store, id).uuid);
    const before = people.contact(store, dubois);
    const uses = people.contactUses(store, marie).map((use) => use.record);
    const named = () =>
      all<{ value: string }>(copy, "SELECT new_value AS value FROM entries WHERE event IN ('report', 'reported')").map(
        ({ value }) => value,
      );
    expect(named()).toEqual([a, a]);
    later();
    const trace = people.mergeContacts(store, { from: marie, into: dubois }, H);
    importFile(copy, exported(store));
    expect(named()).toEqual([b, b]);
    later();
    people.unmergeContacts(store, { from: marie, before, uses, trace }, H);
    importFile(copy, exported(store));
    expect(named()).toEqual([a, a]);
  });

  it("carries the undo of a merge, with what named each one", () => {
    const { store, topic, marie } = populated();
    const dubois = people.createContact(store, { name: "Marie Dubois", level: { projectId: null, epicId: null } }, H);
    const before = people.contact(store, dubois);
    const uses = people.contactUses(store, marie).map((use) => use.record);
    later();
    const trace = people.mergeContacts(store, { from: marie, into: dubois }, H);
    const copy = copyOf(store);
    later();
    people.unmergeContacts(store, { from: marie, before, uses, trace }, H);
    importFile(copy, exported(store));
    const there = copy.value<number>(
      "SELECT id FROM contacts WHERE uuid = ?",
      people.contact(store, marie).uuid,
    ) as number;
    expect(people.contact(copy, there).mergedInto).toBeNull();
    const topicThere = copy.value<number>("SELECT id FROM topics WHERE title = 'Keys'") as number;
    expect(records.topic(store, topic).report.to?.id).toBe(marie);
    expect(records.topic(copy, topicThere).report.to?.id).toBe(there);
    const attended = "SELECT 1 FROM transcript_people WHERE contact_id = ?";
    expect([store.value(attended, marie), copy.value(attended, there)]).toEqual([1, 1]);
  });

  it("does without a contact that what is in the trash names, moved to another project since", () => {
    const { store, project } = populated();
    const other = records.createProject(store, { title: "Other" }, H);
    const anne = people.createContact(store, { name: "Anne", level: { projectId: project, epicId: null } }, H);
    const topic = records.createTopic(store, { projectId: project, title: "Gone" }, H);
    people.setReportTo(store, { record: ref("topic", topic), contactId: anne }, H);
    questions.ask(store, { owner: { level: "topic", id: topic }, text: "When?", askedTo: anne }, H);
    moveToTrash(store, ref("topic", topic), H);
    people.moveContact(store, { id: anne, level: { projectId: other, epicId: null } }, H);

    const file = exported(store, project);
    const { uuid } = people.contact(store, anne);
    expect(findIn(file, "topics", (t) => t.title === "Gone").report_to).toBe(uuid);
    const named = `SELECT (SELECT report_contact_id FROM topics WHERE title = 'Gone') AS topic,
      (SELECT asked_contact_id FROM questions WHERE text = 'When?') AS question`;
    const copy = openStore();
    importFile(copy, file);
    expect(all(copy, named)).toEqual([{ topic: null, question: null }]);
    // Whoever is named here stays.
    const paul = copy.value<number>("SELECT id FROM contacts WHERE name = 'Paul'") as number;
    sql(copy, "UPDATE topics SET report_contact_id = ? WHERE title = 'Gone'", paul);
    sql(copy, "UPDATE questions SET asked_contact_id = ? WHERE text = 'When?'", paul);
    importFile(
      copy,
      edited(
        edited(file, "topics", () => ({})),
        "questions",
        () => ({}),
      ),
    );
    expect(all(copy, named)).toEqual([{ topic: paul, question: paul }]);
  });

  it("keeps a merge made here after the edit that the file brings", () => {
    const { store, marie } = populated();
    const { uuid } = people.contact(store, marie);
    const copy = copyOf(store);
    later();
    people.updateContact(store, marie, { jobTitle: "Lawyer" }, H);
    later();
    const from = copy.value<number>("SELECT id FROM contacts WHERE uuid = ?", uuid) as number;
    const into = people.createContact(copy, { name: "Marie Dubois", level: { projectId: null, epicId: null } }, H);
    people.mergeContacts(copy, { from, into }, H);
    importFile(copy, exported(store));
    expect(people.contactAny(copy, from).mergedInto).toBe(into);
    expect(copy.value("SELECT deleted_at FROM contacts WHERE id = ?", from)).not.toBeNull();
  });

  it("attaches a path to its owner once, and gives the folder there what names the other", () => {
    const { store, folder, fact } = populated();
    const { path: repo } = folders.folder(store, folder);
    const file = exported(store);
    const there = openStore();
    importFile(there, { ...file, folders: [], knowledge: [] });
    const idOf = (table: string, title: string) =>
      there.value<number>(`SELECT id FROM ${table} WHERE title = ?`, title) as number;
    const own = folders.addFolder(there, { owner: { level: "epic", id: idOf("epics", "Storage") }, path: repo }, H);
    const named = { kind: "file", target_uuid: null, target_text: "a.ts", folder: storageRepo(store).uuid, blob: null };
    const link = { ...named, uuid: "link", created_at: 1, created_by: H } as X<"knowledge">["links"][number];
    const { uuid } = kb.entry(store, fact);
    const withFile = {
      ...edited(file, "topics", () => ({})),
      knowledge: file.knowledge.map((x) => (x.uuid === uuid ? { ...x, links: [link] } : x)),
    };
    expect(importFile(there, withFile).folders).toEqual({ created: 1, updated: 0, skipped: 1 });
    const live = () => all(there, "SELECT id FROM folders WHERE epic_id IS NOT NULL AND deleted_at IS NULL");
    expect(live()).toEqual([{ id: own }]);
    expect(records.topic(there, idOf("topics", "Keys")).activeFolderId).toBe(own);
    const entry = there.value<number>("SELECT id FROM kb_entries WHERE uuid = ?", uuid) as number;
    expect(kb.entry(there, entry).contextFolderId).toBe(own);
    expect(links(there, entry)).toMatchObject([{ kind: "file", text: "a.ts", folderId: own }]);

    // Nor when the one it is comes back from the trash.
    const back = copyOf(store);
    const [copied] = back.all<{ id: number }>("SELECT id FROM folders WHERE epic_id IS NOT NULL");
    moveToTrash(back, ref("folder", copied?.id as number), H);
    const epicThere = back.value<number>("SELECT id FROM epics WHERE title = 'Storage'") as number;
    folders.addFolder(back, { owner: { level: "epic", id: epicThere }, path: repo }, H);
    later(5000);
    folders.setFolderName(store, { id: folder, name: "Renamed" }, H);
    expect(importFile(back, exported(store)).folders).toMatchObject({ created: 0, updated: 0 });
    expect(back.value("SELECT count(*) FROM folders WHERE epic_id IS NOT NULL AND deleted_at IS NULL")).toBe(1);
  });

  it("carries sources that changed while the text did not", () => {
    const store = openStore();
    const project = records.createProject(store, { title: "Acta" }, H);
    const owner: Owner = { level: "project", id: project };
    const commit = (commit: string) => ({ replaceSources: true, sources: [{ type: "commit", commit }] }) as const;
    const fact = kb.create(
      store,
      { owner, kind: "memory", title: "Fact", summary: "A fact", body: "x" },
      H,
      commit("aaaaaaa"),
    );
    const copy = openStore();
    importFile(copy, exported(store));
    later();
    kb.update(store, fact, {}, C, commit("bbbbbbb"));
    importFile(copy, exported(store));
    expect(links(copy, 1).map(({ text }) => text)).toContain("bbbbbbb");
    // A source checked again since goes with the version that says so.
    sql(store, "UPDATE kb_links SET blob = 'new' WHERE entry_id = ?", fact);
    kb.update(store, fact, { title: "Fact again" }, C);
    importFile(copy, exported(store));
    expect(all<{ blob: string }>(copy, "SELECT blob FROM kb_links WHERE target_text = 'bbbbbbb'")).toEqual([
      { blob: "new" },
    ]);
  });

  it("adds the sources of the knowledge it writes, each once", () => {
    const { store, fact } = populated();
    const copy = copyOf(store);
    const { uuid } = kb.entry(store, fact);
    const there = copy.value<number>("SELECT id FROM kb_entries WHERE uuid = ?", uuid) as number;
    const texts = () =>
      links(copy, there)
        .map(({ kind, text }) => text ?? kind)
        .sort();
    expect(texts()).toEqual(["9e92ba4", "topic"]);
    // Replaced here: the entry is newer than the file's.
    later();
    const edit = { type: "body", text: "# A\nz\n" } as const;
    kb.update(copy, there, { edit }, H, { replaceSources: true, sources: [{ type: "commit", commit: "aaaaaaa" }] });
    importFile(copy, exported(store));
    expect(texts()).toEqual(["aaaaaaa"]);
    // Named on each computer: once, with what is new.
    later();
    const sources = ["aaaaaaa", "bbbbbbb"].map((commit) => ({ type: "commit", commit }) as const);
    kb.update(store, fact, { edit: { type: "body", text: "# A\nw\n" } }, H, { replaceSources: true, sources });
    importFile(copy, exported(store));
    expect(texts()).toEqual(["aaaaaaa", "bbbbbbb"]);
  });

  it("widens a contact that the file puts out of sight of its topic", () => {
    const { store, project } = populated();
    const sync = records.createEpic(store, { projectId: project, title: "Sync" }, H);
    const { uuid } = records.epic(store, sync);
    const file = edited(exported(store), "contacts", (c) => (c.name === "Hélène" ? { epic: uuid } : null));
    const copy = openStore();
    expect(importFile(copy, file).lifted).toBe(1);
    const helene = copy.value<number>("SELECT id FROM contacts WHERE name = 'Hélène'") as number;
    expect(people.contact(copy, helene).level.epicId).toBeNull();
  });

  it("fills an empty profile only", () => {
    const { store } = populated();
    const copy = openStore();
    people.setProfile(copy, { name: "Someone else", jobTitle: null });
    importFile(copy, exported(store));
    expect(people.profile(copy).name).toBe("Someone else");
  });

  it("starts a folder without the identity left by an earlier one", () => {
    const { store, folder } = populated();
    const copy = openStore();
    copy.setLocalValue(`folderid.${folder}`, "v1:9:9:-");
    importFile(copy, exported(store));
    expect(copy.localValue(`folderid.${folder}`)).toBeNull();
  });
});

describe("a file from someone else", () => {
  it("brings the links of a project, none that Acta would not open, and none by an agent", () => {
    const { store, project } = populated();
    const links = [{ name: "Test", url: "https://test.example.com/" }];
    records.setLinks(store, { projectId: project, links }, H);
    const file = exported(store);
    const read = (s: Store) => records.projects(s).map(({ id }) => records.project(s, id).links);
    const copy = openStore();
    importFile(copy, file);
    expect(read(copy)).toContainEqual(links);
    // The project of a handover has none yet, and is no older than this one.
    const afterHandover = openStore();
    importFile(afterHandover, { ...file, projects: file.projects.map((p) => ({ ...p, web_links: null })) });
    expect(read(afterHandover).flat()).toEqual([]);
    expect(importFile(afterHandover, file).projects).toMatchObject({ updated: 1 });
    expect(read(afterHandover)).toContainEqual(links);
    const byAgent = openStore();
    importFile(byAgent, file, { author: C });
    expect(read(byAgent).flat()).toEqual([]);

    for (const url of ["javascript:alert(1)", "file:///etc/passwd", "https://admin:secret@example.com/", ""]) {
      const wrong = edited(file, "projects", () => ({ web_links: [{ name: "Test", url }] }));
      const document = JSON.parse(JSON.stringify({ ...wrong, blobs: [] }));
      expect(refusal(() => readDocument(document))).toMatch(/web_links/);
    }
    // A backup of an Acta that knew no links leaves those here.
    later();
    records.updateProject(copy, 1, { title: "Newer" }, H);
    const older = edited(exported(copy), "projects", () => ({ title: "From before", web_links: null }));
    importFile(store, older);
    expect(records.project(store, project)).toMatchObject({ title: "From before", links });
  });

  it("brings the priority of a topic, and that it has none", () => {
    const { store } = populated();
    const [id = 0] = all<{ id: number }>(store, "SELECT id FROM topics WHERE deleted_at IS NULL").map((row) => row.id);
    const { uuid } = records.topic(store, id);
    const set = (priority: "critical" | null) => {
      later();
      records.updateTopic(store, id, { priority }, H);
      return exported(store);
    };
    const copy = openStore();
    const read = () =>
      all<{ priority: string | null }>(copy, `SELECT priority FROM topics WHERE uuid = '${uuid}'`)[0]?.priority;
    const ranked = set("critical");
    importFile(copy, ranked);
    expect(read()).toBe("critical");
    // A backup of an Acta that knew no priority leaves the one here.
    later();
    const newer = { title: "From before", updated_at: Date.now(), priority: undefined };
    importFile(
      copy,
      edited(ranked, "topics", (x) => (x.uuid === uuid ? newer : null)),
    );
    expect(all(copy, `SELECT title, priority FROM topics WHERE uuid = '${uuid}'`)).toEqual([
      { title: "From before", priority: "critical" },
    ]);
    importFile(copy, set(null));
    expect(read()).toBeNull();
    const wrong = edited(ranked, "topics", () => ({ priority: "urgent" as "high" }));
    expect(refusal(() => readDocument(JSON.parse(JSON.stringify({ ...wrong, blobs: [] }))))).toMatch(/priority/);
  });

  it("never grants commits", () => {
    const { store, dir } = populated();
    const pushing = edited(exported(store), "folders", () => ({
      ...({ commit_mode: "push", commit_as_user: true, commit_on_default: true } as const),
    }));
    const copy = openStore();
    importFile(copy, pushing);
    const settings = (s: Store) =>
      all(s, "SELECT DISTINCT commit_mode, commit_as_user, commit_on_default FROM folders");
    expect(settings(copy)).toEqual([{ commit_mode: "manual", commit_as_user: null, commit_on_default: 0 }]);
    // A folder known here keeps its own, and loses them when the file moves it.
    importFile(
      store,
      edited(pushing, "folders", () => ({ commit_mode: "commit" as const, commit_on_default: false })),
    );
    expect(storageRepo(store)).toMatchObject({ commit_mode: "push", commit_on_default: true });
    const elsewhere = folderIn(dir, "elsewhere");
    later(120_000);
    const moved = edited(exported(store), "folders", (f) => (f.name === "Storage repo" ? { path: elsewhere } : null));
    importFile(store, moved);
    expect(storageRepo(store)).toMatchObject({ path: elsewhere, commit_mode: "manual", commit_as_user: null });
  });

  it("names no other computer", () => {
    const { store } = populated();
    const file = edited(exported(store), "folders", (f) =>
      f.name === "Storage repo" ? { path: "\\\\attacker@SSL\\share" } : { path: "//10.0.0.5/share" },
    );
    const copy = openStore();
    expect(previewImport(copy, file).report.foldersRefused).toBe(2);
    expect(importFile(copy, file)).toMatchObject({ foldersRefused: 2, folders: { created: 0 } });
    expect(all(copy, "SELECT 1 FROM topics WHERE active_folder_id IS NOT NULL")).toEqual([]);
    // One known here keeps its path: nothing is missing.
    const { path: here } = storageRepo(store);
    expect(importFile(store, file)).toMatchObject({ foldersRefused: 0, folders: { updated: 0, skipped: 2 } });
    expect(importFile(store, file, { author: C }).foldersRefused).toBe(0);
    expect(storageRepo(store).path).toBe(here);
  });

  it("gives Claude Code nothing that only the person sets", () => {
    const { store } = populated();
    let file = exported(store);
    const copy = openStore();
    importFile(copy, file, { author: C });
    expect(all(copy, "SELECT 1 FROM topics WHERE active_folder_id IS NOT NULL")).toEqual([]);
    expect(all(copy, "SELECT DISTINCT created_by, updated_by FROM contacts")).toEqual([
      { created_by: C, updated_by: C },
    ]);

    file = edited(file, "contacts", (c) => ({ name: `Not ${c.name}`, job_title: "Intern" }));
    file = edited(file, "folders", (f) => ({ path: `${f.path}-2`, name: `${f.name}!` }));
    const { path: here, commit_mode } = storageRepo(store);
    importFile(store, file, { author: C });
    expect(all(store, "SELECT name, job_title AS job FROM contacts WHERE company = 'Acme'")).toEqual([
      { name: "Marie", job: "Head of legal" },
    ]);
    expect(findIn(exported(store), "folders", (f) => f.name === "Storage repo!")).toMatchObject({
      path: here,
      commit_mode,
    });
  });
});

describe("an import and the trash", () => {
  /** A project with an epic, a topic in it, an entry and a note, and a copy of it all on another computer. */
  function shared() {
    const store = openStore();
    const project = records.createProject(store, { title: "Alexandre's site" }, H);
    const epic = records.createEpic(store, { projectId: project, title: "Launch" }, H);
    const topic = records.createTopic(store, { projectId: project, epicId: epic, title: "Hosting" }, H);
    const entry = log(store, { topicId: topic, kind: "progress", text: "Compared three hosts." }, H).id;
    const note = notes.addNote(store, { projectId: project, text: "Ask Alexandre" }, H);
    return { store, other: copyOf(store), ...{ project, epic, topic, entry, note } };
  }
  const rows = (store: Store) => trash(store).items.map(({ record }) => record);

  it("brings back what holds the records it leaves live, and nothing more", () => {
    const { store, other, project, epic, topic } = shared();
    records.createTopic(other, { projectId: project, epicId: epic, title: "Written elsewhere" }, H);
    moveToTrash(store, ref("project", project), H);
    const file = exported(other);
    expect(previewImport(store, file).report.revived).toBe(2);
    expect(rows(store)).toEqual([ref("project", project)]);
    expect(importFile(store, file).revived).toBe(2);
    expect(records.epic(store, epic).title).toBe("Launch");
    expect(rows(store)).toContainEqual(ref("topic", topic));
    const again = importFile(store, file);
    expect([again.revived, again.lifted, written(again)]).toEqual([0, 0, 0]);
    restore(store, ref("topic", topic), H);
  });

  it("widens the contact named by a topic it brings back", () => {
    const { store, project, topic } = shared();
    const elsewhere = records.createProject(store, { title: "Elsewhere" }, H);
    const contact = people.createContact(store, { name: "Alexandre", level: { projectId: project, epicId: null } }, H);
    people.setReportTo(store, { record: ref("topic", topic), contactId: contact }, H);
    const other = copyOf(store);
    log(other, { topicId: topic, kind: "progress", text: "Written elsewhere." }, H);
    later();
    moveToTrash(store, ref("topic", topic), H);
    people.moveContact(store, { id: contact, level: { projectId: elsewhere, epicId: null } }, H);
    const { revived, lifted } = importFile(store, exported(other));
    expect([revived, lifted]).toEqual([1, 1]);
    expect(people.contact(store, contact).level).toEqual({ projectId: null, epicId: null });
  });

  it("does so for every kind of record", () => {
    const { store, project, epic, entry, note } = shared();
    const adds: [(s: Store) => unknown, number][] = [
      [(s) => attach(s, { kind: "note", id: note }, "plan.txt", "plan"), 2],
      [(s) => attach(s, { kind: "entry", id: entry }, "plan.txt", "plan"), 4],
      [(s) => people.createContact(s, { name: "Marie", level: { projectId: project, epicId: epic } }, H), 2],
      [
        (s) =>
          addTranscript(
            s,
            { owner: { level: "epic", id: epic }, title: "Kick-off", source: "", text: "hello", participants: [] },
            H,
          ),
        2,
      ],
      [
        (s) => {
          insertVault(s);
          createEntry(s, { title: "npm", kind: "api_token", level: { projectId: project, epicId: epic } }, H);
        },
        2,
      ],
    ];
    for (const [i, [add, revived]] of adds.entries()) {
      const other = copyOf(store);
      add(other);
      later();
      moveToTrash(store, ref("project", project), H);
      expect(importFile(store, exported(other)).revived, `${i}`).toBe(revived);
      restoreMany(store, rows(store), H);
      expect(rows(store)).toEqual([]);
      later();
    }
  });

  it("leaves time to see what stays in the trash", () => {
    const { store, other, project, epic, topic } = shared();
    records.createTopic(other, { projectId: project, epicId: epic, title: "Written elsewhere" }, H);
    moveToTrash(store, ref("epic", epic), H);
    const now = Date.now();
    trashMaintenance(store, now);
    // It waited for its epic while its own date passed.
    sql(store, "UPDATE trash_dates SET purge_on = ?", now - DAY);
    importFile(store, exported(other));
    expect(rows(store)).toEqual([ref("topic", topic)]);
    expect(trashMaintenance(store, now + DAY).counts).toEqual({});
    expect(rows(store)).toEqual([ref("topic", topic)]);
  });

  it("leaves time to see what was under a container the file deletes anew", () => {
    const { store, other, project, epic } = shared();
    const only = records.createTopic(store, { projectId: project, epicId: epic, title: "Only here" }, H);
    moveToTrash(store, ref("epic", epic), H);
    const now = Date.now();
    trashMaintenance(store, now);
    sql(store, "UPDATE trash_dates SET purge_on = ?", now - DAY);
    later();
    records.updateEpic(other, epic, { title: "Launch day" }, H);
    moveToTrash(other, ref("epic", epic), H);
    importFile(store, exported(other));
    expect(rows(store)).toContainEqual(ref("topic", only));
    expect(trashMaintenance(store, now + DAY).counts).toEqual({});
    expect(rows(store)).toContainEqual(ref("topic", only));
  });
});
