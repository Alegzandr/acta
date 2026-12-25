import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../src/core/api.ts";
import type { AttachOwner, RecordRef } from "../src/core/model.ts";
import * as attachments from "../src/core/store/attachments.ts";
import * as people from "../src/core/store/people.ts";
import * as questions from "../src/core/store/questions.ts";
import type { Store } from "../src/core/store/store.ts";
import { log } from "../src/core/store/timeline.ts";
import { moveToTrash, restore, restoreMany, trash } from "../src/core/store/trash.ts";
import { events, insert, insertKb, insertTranscript, levels, openStore, refusal } from "./helpers.ts";

const H = "human";
const rows = (store: Store) => trash(store, { limit: 200 }).items;
const ref = (kind: RecordRef["kind"], id: number): RecordRef => ({ kind, id });
const live = (store: Store, table: string) =>
  store.value<number>(`SELECT count(*) FROM ${table} WHERE deleted_at IS NULL`);

afterEach(() => void vi.useRealTimers());

describe("deleting and restoring", () => {
  it("a record is in the trash until it is restored or gone for good", () => {
    const store = openStore();
    const topic = { kind: "topic", id: levels(store).topic } as const;
    expect(api["trash.has"](store, topic)).toBe(false);
    moveToTrash(store, topic, H);
    expect(api["trash.has"](store, topic)).toBe(true);
    api["trash.purge"](store, { records: [topic] });
    expect(api["trash.has"](store, topic)).toBe(false);
  });

  it("takes everything under a record and brings exactly that back", () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 24, 12), toFake: ["Date"] });
    const store = openStore();
    const { project, epic, topic, loose } = levels(store);
    log(store, { topicId: topic, kind: "progress", text: "Compared three terminals" }, H);
    insertKb(store, { project_id: project, topic_id: topic });
    questions.ask(store, { owner: { level: "epic", id: epic }, text: "Which one?" }, H);
    const { hash } = attachments.stage(store, Buffer.from("plan"));
    attachments.attach(store, { owner: { kind: "epic", id: epic }, name: "plan.txt", hash }, H);
    // On its own first: the epic's restore leaves it in the trash.
    const entry = log(store, { topicId: topic, kind: "discussion", text: "Gone before" }, H).id;
    moveToTrash(store, ref("entry", entry), H);
    // Rows deleted within the same millisecond come in another order.
    vi.setSystemTime(Date.now() + 1000);
    moveToTrash(store, ref("epic", epic), "claude");

    expect(
      rows(store).map(({ record, label, deletedBy, above, parentLabel }) => [
        record,
        label,
        deletedBy,
        above,
        parentLabel,
      ]),
    ).toEqual([
      [ref("epic", epic), "Terminal", "claude", [], null],
      [ref("entry", entry), "Gone before", H, [ref("epic", epic)], "Terminal"],
    ]);
    expect(live(store, "topics")).toBe(1);
    expect(["kb_entries", "questions", "attachments"].map((t) => live(store, t))).toEqual([0, 0, 0]);
    expect(refusal(() => restore(store, ref("topic", topic), H))).toBe(
      `parent_deleted: E-${epic} is in the trash; restore it first`,
    );

    restore(store, ref("epic", epic), H);
    expect(rows(store).map((r) => r.record)).toEqual([ref("entry", entry)]);
    expect(live(store, "topics")).toBe(2);
    expect(["kb_entries", "questions", "attachments"].map((t) => live(store, t))).toEqual([1, 1, 1]);
    restore(store, ref("entry", entry), H);
    expect(rows(store)).toEqual([]);

    moveToTrash(store, ref("topic", loose), H);
    restore(store, ref("topic", loose), H);
    expect(events(store, loose, "restored")).toHaveLength(1);
    // Nothing to do twice.
    expect(restore(store, ref("topic", loose), H)).toEqual([]);
  });

  it("refuses what is not there, and what only the user may do", () => {
    const store = openStore();
    const { project, topic } = levels(store);
    const transcript = insertTranscript(store, { project_id: project, topic_id: topic });
    const vault = insert(store, "vault_entries", {
      ...{ uuid: "v", project_id: project, kind: "login", title: "Hosting" },
      ...{ created_by: H, created_at: 1, updated_at: 1, updated_by: H },
    });
    expect(refusal(() => moveToTrash(store, ref("topic", 99), H))).toBe("not_found: T-99 not found");
    expect(refusal(() => restore(store, ref("topic", 99), H))).toBe("not_found: T-99 not found");
    const odd = { kind: "constructor", id: 1 } as unknown as RecordRef;
    expect(refusal(() => moveToTrash(store, odd, H))).toBe("invalid: unknown kind of record");
    for (const record of [ref("transcript", transcript), ref("vaultEntry", vault)]) {
      expect(refusal(() => moveToTrash(store, record, "claude"))).toMatch(/only the user/);
      moveToTrash(store, record, H);
      expect(refusal(() => moveToTrash(store, record, H))).toMatch(/not_found/);
      expect(refusal(() => restore(store, record, "claude"))).toMatch(/only the user/);
    }
    expect(
      rows(store)
        .map((r) => r.label)
        .sort(),
    ).toEqual(["Hosting", "Weekly call"]);
  });

  it("tells one delete from another at the same time, and reads the deletes of older versions", () => {
    const store = openStore();
    const { project, topic } = levels(store);
    const note = insertKb(store, { project_id: project, topic_id: topic });
    moveToTrash(store, ref("kb", note), H);
    moveToTrash(store, ref("topic", topic), H);
    store.write(() => {
      for (const table of ["kb_entries", "topics"])
        store.run(`UPDATE ${table} SET deleted_at = 5 WHERE deleted_at > 5`);
    });
    restore(store, ref("topic", topic), H);
    expect(rows(store).map((r) => r.record)).toEqual([ref("kb", note)]);
    // Before batches, the time alone told.
    moveToTrash(store, ref("topic", topic), H);
    store.write(() => {
      for (const table of ["kb_entries", "topics", "entries"]) {
        store.run(`UPDATE ${table} SET deleted_at = 5, deleted_batch = NULL WHERE deleted_at IS NOT NULL`);
      }
    });
    expect(rows(store).map((r) => r.record)).toEqual([ref("topic", topic)]);
    restore(store, ref("topic", topic), H);
    expect(rows(store)).toEqual([]);
  });

  it("brings a file back at the end of its strip", () => {
    const store = openStore();
    const { topic } = levels(store);
    const { hash } = attachments.stage(store, Buffer.from("plan"));
    const owner = ref("topic", topic) as AttachOwner;
    const add = (name: string) => attachments.attach(store, { owner, name, hash }, H).id;
    const [first] = [add("a.txt"), add("b.txt")];
    moveToTrash(store, ref("attachment", first), H);
    add("c.txt");
    restore(store, ref("attachment", first), H);
    expect(attachments.attachments(store, [owner]).map((a) => a.name)).toEqual(["b.txt", "c.txt", "a.txt"]);
  });

  it("restores a contact where its records see it, unless it was merged", () => {
    const store = openStore();
    const { project, onProject } = levels(store);
    const add = (name: string) => people.createContact(store, { name, level: { projectId: project, epicId: null } }, H);
    const [alexandre, double] = [add("Alexandre"), add("Alexandre F.")];
    questions.ask(store, { owner: onProject, text: "Ready?", askedTo: alexandre }, H);
    people.mergeContacts(store, { from: double, into: alexandre }, H);
    expect(refusal(() => restore(store, ref("contact", double), H))).toMatch(/was merged into C-/);
    expect(restoreMany(store, [ref("contact", double)], H).refused).toEqual([
      { record: ref("contact", double), why: "merged" },
    ]);
  });
});

describe("restoring several records", () => {
  it("does containers first and says what stays", () => {
    const store = openStore();
    const { project, epic, topic, loose } = levels(store);
    moveToTrash(store, ref("topic", topic), H);
    moveToTrash(store, ref("epic", epic), H);
    moveToTrash(store, ref("topic", loose), H);
    const all = [ref("topic", topic), ref("topic", 99), ref("epic", epic), ref("project", project)];
    expect(restoreMany(store, all, H)).toEqual({
      restored: [ref("epic", epic), ref("topic", topic)],
      refused: [{ record: ref("topic", 99), why: "gone" }],
      ...{ lifts: [], imports: [] },
    });
    moveToTrash(store, ref("project", project), H);
    expect(restoreMany(store, [ref("topic", loose)], H).refused).toEqual([
      { record: ref("topic", loose), why: "parentInTrash" },
    ]);
  });
});

it("pages the trash, and shows no row for what went with a project", () => {
  const store = openStore();
  const { project, epic, topic } = levels(store);
  const entry = log(store, { topicId: topic, kind: "discussion", text: "First" }, H).id;
  // Each a moment after the other: the list goes by time.
  vi.useFakeTimers({ now: Date.now(), toFake: ["Date"] });
  for (const record of [ref("entry", entry), ref("epic", epic), ref("project", project)]) {
    moveToTrash(store, record, H);
    vi.advanceTimersByTime(1000);
  }
  vi.useRealTimers();
  const { items, total } = trash(store, { limit: 1, offset: 2 });
  expect(total).toBe(3);
  // The topic went with the epic: not a row to restore first.
  expect(items[0]?.above).toEqual([ref("epic", epic), ref("project", project)]);
  expect(items[0]).toMatchObject({ projectId: project, parentLabel: "Acta" });
});
