import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { openDatabase } from "../src/core/db.ts";
import { MemoryKeyStore } from "../src/core/keys.ts";
import type { AttachOwner, RecordRef } from "../src/core/model.ts";
import * as attachments from "../src/core/store/attachments.ts";
import * as folders from "../src/core/store/folders.ts";
import { addNote, fileNotes, note } from "../src/core/store/notes.ts";
import * as people from "../src/core/store/people.ts";
import { purge, purgeAll, purgePreview } from "../src/core/store/purge.ts";
import { ask } from "../src/core/store/questions.ts";
import * as records from "../src/core/store/records.ts";
import type { Store } from "../src/core/store/store.ts";
import { log } from "../src/core/store/timeline.ts";
import { moveToTrash, restore, trash } from "../src/core/store/trash.ts";
import { insert, insertKb, insertTranscript, levels, openStore, tempDir } from "./helpers.ts";

const H = "human";
const ref = (kind: RecordRef["kind"], id: number): RecordRef => ({ kind, id });
const sql = (store: Store, text: string, ...params: (number | string)[]) =>
  store.write(() => store.run(text, ...params));
const count = (store: Store, table: string) => store.value<number>(`SELECT count(*) FROM ${table}`);
const add = (store: Store, owner: RecordRef, name: string, text: string) => {
  const { hash } = attachments.stage(store, Buffer.from(text));
  return attachments.attach(store, { owner: owner as AttachOwner, name, hash }, H);
};
/** Contents are stored now, within the hour nothing touches. */
const ageContents = (store: Store) => sql(store, "UPDATE attachment_blobs SET created_at = 0");
const nothingBroken = (store: Store) => expect(store.all("PRAGMA foreign_key_check")).toEqual([]);
const stamps = { created_by: H, created_at: 1, updated_at: 1, updated_by: H };

it("takes a project with everything under it, and says how much", () => {
  const store = openStore();
  const { project, epic, topic, loose, onEpic } = levels(store);
  const keep = records.createProject(store, { title: "Kept" }, H);
  log(store, { topicId: topic, kind: "progress", text: "Compared three hosts" }, H);
  const inbox = addNote(store, { projectId: project, text: "Ask Alexandre about DNS" }, H);
  insertKb(store, { project_id: project, topic_id: topic });
  insertTranscript(store, { project_id: project, topic_id: topic });
  ask(store, { owner: onEpic, text: "Which region?" }, H);
  add(store, ref("note", inbox), "plan.txt", "plan");
  const vault = insert(store, "vault_entries", {
    ...{ uuid: "v", project_id: project, title: "Hosting", kind: "login" },
    ...stamps,
  });
  insert(store, "vault_activity", { uuid: "a", entry_id: vault, at: 1, actor: H, action: "created" });
  // On its own before the project: it goes too.
  moveToTrash(store, ref("topic", loose), H);
  moveToTrash(store, ref("project", project), H);
  const stays = addNote(store, { projectId: keep, text: "Stays" }, H);
  ageContents(store);

  expect(purgePreview(store)).toEqual({
    chosen: [ref("project", project), ref("topic", loose)],
    ...{ separate: 0, projects: 1, topics: 2, notes: 1, imports: 0, importCounts: {} },
  });
  const one = [ref("project", project)];
  expect(purgePreview(store, one)).toMatchObject({ chosen: one, separate: 1 });

  const report = purge(store, one);
  expect(report).toMatchObject({ skipped: [], blobs: 1, bytes: 4 });
  expect(report.counts).toMatchObject({
    ...{ project: 1, epic: 1, topic: 2, note: 1, kb: 1, question: 1, attachment: 1, transcript: 1, vaultEntry: 1 },
  });
  for (const table of ["epics", "topics", "entries", "kb_entries", "attachment_chunks", "vault_activity"]) {
    expect([table, count(store, table)]).toEqual([table, 0]);
  }
  expect(records.projects(store).map((p) => p.id)).toEqual([keep]);
  expect(note(store, stays).text).toBe("Stays");
  expect(trash(store).total).toBe(0);
  nothingBroken(store);
  expect(epic).toBeGreaterThan(0);
});

it("keeps a content another file has, and gives the space of the others back", () => {
  const store = openStore();
  const { project } = levels(store);
  const [goes, stays] = ["Goes", "Stays"].map((text) =>
    ref("note", addNote(store, { projectId: project, text }, H)),
  ) as [RecordRef, RecordRef];
  add(store, goes, "shared.txt", "shared");
  add(store, goes, "only.txt", "x".repeat(3_000_000));
  const kept = add(store, stays, "copy.txt", "shared");
  moveToTrash(store, goes, H);
  ageContents(store);
  const pages = store.value<number>("PRAGMA page_count") as number;
  expect(purge(store, [goes])).toMatchObject({ counts: { note: 1, attachment: 2 }, blobs: 1, bytes: 3_000_000 });
  expect(attachments.content(store, { id: kept.id }).toString()).toBe("shared");
  expect(store.value("PRAGMA freelist_count")).toBe(0);
  expect(store.value("PRAGMA page_count")).toBeLessThan(pages - 700);
  nothingBroken(store);
});

it("skips a contact still named, and moves one of a purged project to all projects", () => {
  const store = openStore();
  const { project, onTopic, topic } = levels(store);
  const other = records.createProject(store, { title: "Other" }, H);
  const contact = (name: string, projectId: number | null) =>
    people.createContact(store, { name, level: { projectId, epicId: null } }, H);
  const [alexandre, marie] = [contact("Alexandre", project), contact("Marie", null)];
  ask(store, { owner: onTopic, text: "Which one?", askedTo: marie }, H);
  sql(store, "UPDATE topics SET report_contact_id = ? WHERE id = ?", marie, topic);
  moveToTrash(store, ref("contact", marie), H);
  expect(purge(store, [ref("contact", marie)])).toMatchObject({
    counts: {},
    skipped: [{ record: ref("contact", marie), why: "named" }],
  });

  // By hand: the rules of levels would refuse it.
  const outside = addNote(store, { projectId: other, text: "Call Alexandre" }, H);
  sql(store, "UPDATE notes SET report_contact_id = ? WHERE id = ?", alexandre, outside);
  moveToTrash(store, ref("project", project), H);
  expect(purge(store, [ref("project", project)]).counts.contact).toBeUndefined();
  expect(people.contactAny(store, alexandre).level).toEqual({ projectId: null, epicId: null });
  // Nothing names Marie any more.
  expect(purge(store, [ref("contact", marie)]).counts).toEqual({ contact: 1 });
  nothingBroken(store);
});

it("skips what came back meanwhile, or is gone", () => {
  const store = openStore();
  const { project, topic } = levels(store);
  const goes = ref("note", addNote(store, { projectId: project, text: "Goes" }, H));
  moveToTrash(store, ref("topic", topic), H);
  moveToTrash(store, goes, H);
  restore(store, ref("topic", topic), H);
  const report = purge(store, [ref("topic", topic), goes, ref("note", 999)]);
  expect(report.skipped).toEqual([
    { record: ref("topic", topic), why: "notInTrash" },
    { record: ref("note", 999), why: "notInTrash" },
  ]);
  expect(report.counts).toEqual({ note: 1 });
});

it("clears what the records that stay say of those that went", () => {
  const dir = tempDir();
  const store = openStore(dir);
  const { project, topic, onTopic } = levels(store);
  const filed = addNote(store, { projectId: project, text: "Filed note of Alexandre" }, H);
  fileNotes(store, { notes: [filed], to: { level: "topic", id: topic } }, H);
  const work = path.join(dir, "work");
  fs.mkdirSync(work);
  const folder = folders.addFolder(store, { owner: onTopic, path: work }, H);
  const kept = insertKb(store, { project_id: project, created_topic_id: topic, context_folder_id: folder });
  for (const id of [topic, 77]) {
    store.setLocalValue(`draft.T-${id}.state`, "Half a sentence");
    store.setLocalValue(`browser.addresses.T-${id}`, "[]");
    store.setLocalValue(`pagecommit.t${id}.5`, "1");
    store.setLocalValue(`terminal.conversation.T-${id}`, "a");
  }
  store.setLocalValue(`pagecommit.p1.${folder}`, "1");
  const index = () => fs.readFileSync(path.join(dir, "linked-folders"), "utf8").trim().split("\n").length;
  const linked = index();
  moveToTrash(store, ref("topic", topic), H);
  expect(index()).toBe(linked - 1);
  expect(purgeAll(store).counts).toMatchObject({ topic: 1, folder: 1 });
  expect(note(store, filed).filedTopicId).toBeNull();
  expect(store.get("SELECT created_topic_id AS t, context_folder_id AS f FROM kb_entries WHERE id = ?", kept)).toEqual({
    t: null,
    f: null,
  });
  expect([...store.localValues("").keys()].filter((k) => /T-|page/.test(k))).toEqual([
    "browser.addresses.T-77",
    "draft.T-77.state",
    "pagecommit.t77.5",
    "terminal.conversation.T-77",
  ]);
  nothingBroken(store);
  expect(purgeAll(store)).toEqual({ counts: {}, skipped: [], blobs: 0, bytes: 0 });
});

it("refuses to leave a new broken reference, and lives with an old one", () => {
  const store = openStore();
  const { project, topic } = levels(store);
  sql(store, "CREATE TABLE block (t INTEGER REFERENCES topics(id))");
  sql(store, "INSERT INTO block VALUES (?)", topic);
  const goes = ref("note", addNote(store, { projectId: project, text: "Goes" }, H));
  moveToTrash(store, goes, H);
  moveToTrash(store, ref("topic", topic), H);
  expect(() => purge(store, [ref("topic", topic)])).toThrow("a purge would leave references in block");
  expect(trash(store).total).toBe(2);
  expect(purge(store, [goes]).counts).toEqual({ note: 1 });
});

it("does not let an old broken reference that goes hide a new one", () => {
  const dir = tempDir();
  const keys = new MemoryKeyStore();
  const store = openStore(dir, keys);
  const { project, topic } = levels(store);
  const entry = insertKb(store, { project_id: project, topic_id: topic });
  const { db } = openDatabase({ dir, keys: [keys] });
  db.pragma("foreign_keys = OFF");
  db.prepare("UPDATE kb_entries SET context_folder_id = 999 WHERE id = ?").run(entry);
  db.close();
  sql(store, "CREATE TABLE block (t INTEGER REFERENCES topics(id))");
  sql(store, "INSERT INTO block VALUES (?)", topic);
  moveToTrash(store, ref("topic", topic), H);
  expect(() => purgeAll(store)).toThrow("a purge would leave references in block");
  expect(trash(store).total).toBe(1);
});

it("is out of reach of Claude Code and the command line", () => {
  const files = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((f) => {
      const file = path.join(dir, f.name);
      return f.isDirectory() ? files(file) : [file];
    });
  const sources = files(path.join(import.meta.dirname, "..", "src", "cli"));
  expect(sources.length).toBeGreaterThan(0);
  for (const file of sources) {
    expect(fs.readFileSync(file, "utf8"), file).not.toMatch(/purge|maintenance\.ts|trash\.\w+All/i);
  }
});

it("what a delete for good looks for is found by an index", () => {
  const store = openStore();
  const plan = (sql: string) =>
    store
      .all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`)
      .map(({ detail }) => detail)
      .join("\n");
  expect(plan("SELECT id FROM entries WHERE topic_id = 1 AND deleted_at IS NOT NULL")).toContain("entries_trashed");
  expect(plan("SELECT id FROM entries WHERE deleted_at IS NOT NULL")).toContain("entries_trashed");
  expect(plan("SELECT 1 FROM questions WHERE topic_id = 1")).toContain("questions_topic");
  expect(plan("SELECT 1 FROM questions WHERE decision_entry_id = 1")).toContain("questions_decision");
  expect(plan("SELECT 1 FROM notes WHERE filed_entry_id = 1")).toContain("notes_filed_entry");
  expect(plan("SELECT 1 FROM kb_entries WHERE created_topic_id = 1")).toContain("kb_created_topic");
  const told = "kind = 'system' AND event IN ('report', 'reported') AND (old_value = 'a' OR new_value = 'a')";
  expect(plan(`SELECT id FROM entries WHERE ${told}`)).toContain("entries_reports");
});
