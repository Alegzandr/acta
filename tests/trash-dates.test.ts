import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { AttachOwner, RecordRef } from "../src/core/model.ts";
import * as attachments from "../src/core/store/attachments.ts";
import { sweepFiles } from "../src/core/store/blobs.ts";
import { dailyMaintenance, trashMaintenance } from "../src/core/store/maintenance.ts";
import { addNote } from "../src/core/store/notes.ts";
import * as people from "../src/core/store/people.ts";
import { purge, purgeAll } from "../src/core/store/purge.ts";
import * as records from "../src/core/store/records.ts";
import type { Store } from "../src/core/store/store.ts";
import { log } from "../src/core/store/timeline.ts";
import { moveToTrash, restore, trash } from "../src/core/store/trash.ts";
import { leaves } from "../src/core/store/trash-dates.ts";
import { tableOfRecord } from "../src/core/store/trash-rows.ts";
import { MS_PER_DAY as DAY } from "../src/core/time.ts";
import { insert, openStore, tempDir } from "./helpers.ts";

const H = "human";
const ref = (kind: RecordRef["kind"], id: number): RecordRef => ({ kind, id });
const sql = (store: Store, text: string, ...params: (number | string)[]) =>
  store.write(() => store.run(text, ...params));

function setup() {
  const store = openStore();
  return { store, project: records.createProject(store, { title: "Alexandre's site" }, H) };
}

const setDeletedAt = (store: Store, record: RecordRef, at: number) =>
  sql(store, `UPDATE ${tableOfRecord(record)} SET deleted_at = ? WHERE id = ?`, at, record.id);

/** A note in the trash since `at`. */
function trashedNote(store: Store, project: number, at: number): RecordRef {
  const record = ref("note", addNote(store, { projectId: project, text: "Ask Alexandre" }, H));
  moveToTrash(store, record, H);
  setDeletedAt(store, record, at);
  return record;
}

const file = (store: Store, owner: RecordRef) => {
  const { hash } = attachments.stage(store, Buffer.from("plan"));
  return attachments.attach(store, { owner: owner as AttachOwner, name: "plan.txt", hash }, H);
};

function run(store: Store, now: number) {
  const { counts, failed } = trashMaintenance(store, now);
  expect(failed).toEqual([]);
  expect(store.all("PRAGMA foreign_key_check")).toEqual([]);
  return counts;
}

/** As if a maintenance ran at `at`. */
const lastRun = (store: Store, at: number) =>
  sql(store, "INSERT OR REPLACE INTO meta (key, value) VALUES ('trash_maintenance_at', ?)", String(at));

/** The maintenance of `now`, with one the day before: no gap. */
function runDaily(store: Store, now: number) {
  lastRun(store, now - DAY);
  return run(store, now);
}

/** The date of a record, and whether its week of notice was given. */
const line = (store: Store, { kind, id }: RecordRef) => {
  const row = store.get<{ at: number; noticed: number }>(
    "SELECT purge_on AS at, noticed FROM trash_dates WHERE kind = ? AND record_id = ?",
    kind,
    id,
  );
  return row && [row.at, row.noticed];
};
const setLine = (store: Store, { kind, id }: RecordRef, on: number) =>
  sql(store, "UPDATE trash_dates SET purge_on = ? WHERE kind = ? AND record_id = ?", on, kind, id);
const on = (at: number) => ({ kind: "on", at });
const gone = (store: Store, record: RecordRef) =>
  store.get(`SELECT 1 FROM ${tableOfRecord(record)} WHERE id = ?`, record.id) === undefined;

describe("dates", () => {
  it("leave the user time to act, whenever the record was deleted", () => {
    const { store, project } = setup();
    const now = Date.now();
    const cases = [
      [10, 20],
      [40, 30],
      [28, 7],
      [-400, 30],
      [0, 30],
    ] as const;
    const notes = cases.map(([ago, left]) => ({
      record: trashedNote(store, project, now - ago * DAY),
      at: now + left * DAY,
    }));
    // Before any maintenance the trash shows what it would give.
    for (const { record, at } of notes) expect(leaves(store, record, now)).toEqual(on(at));
    expect(run(store, now)).toEqual({});
    for (const { record, at } of notes) {
      expect(line(store, record)).toEqual([at, 0]);
      expect(leaves(store, record, now)).toEqual(on(at));
    }
  });

  it("are new for a new delete, and go with a restore", () => {
    const { store, project } = setup();
    const now = Date.now();
    const note = trashedNote(store, project, now - 10 * DAY);
    run(store, now);
    sql(store, "UPDATE trash_dates SET noticed = 1");
    setDeletedAt(store, note, now - DAY);
    expect(leaves(store, note, now)).toEqual(on(now + 29 * DAY));
    run(store, now);
    expect(line(store, note)).toEqual([now + 29 * DAY, 0]);
    // Never more than 30 days from now.
    setLine(store, note, now + 300 * DAY);
    expect(leaves(store, note, now)).toEqual(on(now + 30 * DAY));
    run(store, now);
    expect(line(store, note)).toEqual([now + 30 * DAY, 0]);
    restore(store, note, H);
    expect(line(store, note)).toBeUndefined();
  });
});

describe("the notice", () => {
  it("is a week, once, after Acta was not opened", () => {
    const { store, project } = setup();
    const start = Date.now();
    const note = trashedNote(store, project, start);
    run(store, start);
    const later = start + 40 * DAY;
    expect(run(store, later)).toEqual({});
    expect(line(store, note)).toEqual([later + 7 * DAY, 1]);
    expect(run(store, later + 10 * DAY)).toEqual({ note: 1 });
    expect(gone(store, note)).toBe(true);
    expect(store.value("SELECT count(*) FROM trash_dates")).toBe(0);
  });

  it("is not needed when Acta is opened every day", () => {
    const { store, project } = setup();
    const start = Date.now();
    trashedNote(store, project, start);
    run(store, start);
    expect(runDaily(store, start + 30 * DAY - 1)).toEqual({});
    expect(runDaily(store, start + 30 * DAY)).toEqual({ note: 1 });
  });

  it("also covers what is due within the week", () => {
    const { store, project } = setup();
    const start = Date.now();
    const soon = trashedNote(store, project, start - 25 * DAY);
    const far = trashedNote(store, project, start);
    run(store, start);
    const now = start + 4 * DAY;
    run(store, now);
    expect(line(store, soon)).toEqual([now + 7 * DAY, 1]);
    expect(line(store, far)).toEqual([start + 30 * DAY, 0]);
  });

  it("survives a clock set back, then corrected", () => {
    const { store, project } = setup();
    const start = Date.now();
    const note = trashedNote(store, project, start - 5 * DAY);
    run(store, start);
    const back = start - 365 * DAY;
    expect(run(store, back)).toEqual({});
    expect(line(store, note)).toEqual([back + 30 * DAY, 0]);
    expect(run(store, start + DAY)).toEqual({});
    expect(line(store, note)).toEqual([start + 25 * DAY, 0]);
    // By an hour only: still a gap, what is due waits.
    const due = start + 26 * DAY;
    runDaily(store, due - 2 * DAY);
    lastRun(store, due + 3_600_000);
    expect(run(store, due)).toEqual({});
    expect(line(store, note)).toEqual([due + 7 * DAY, 1]);
    // One already given is given again.
    run(store, start - 3000 * DAY);
    expect(run(store, due + DAY)).toEqual({});
    expect(line(store, note)).toEqual([due + 8 * DAY, 1]);
  });

  it("is given again after a snapshot was restored", () => {
    const { store, project } = setup();
    const now = Date.now();
    const month = now - 31 * DAY;
    const old = trashedNote(store, project, month - 10 * DAY);
    const tomorrow = trashedNote(store, project, now - 29 * DAY);
    const announced = trashedNote(store, project, month - 20 * DAY);
    run(store, month);
    setLine(store, tomorrow, now + DAY);
    setLine(store, announced, now - DAY);
    sql(store, "UPDATE trash_dates SET noticed = 1 WHERE record_id = ?", announced.id);
    // Its own last maintenance was yesterday: only the restore tells.
    lastRun(store, now - DAY);
    const { path: snapshot } = store.snapshot("daily");
    purgeAll(store);
    store.restoreSnapshot(snapshot);
    const after = Date.now();
    expect(run(store, after)).toEqual({});
    for (const note of [old, tomorrow, announced]) expect(line(store, note)).toEqual([after + 7 * DAY, 1]);
    run(store, after + DAY);
    expect(line(store, old)).toEqual([after + 7 * DAY, 1]);
    expect(runDaily(store, after + 7 * DAY)).toEqual({ note: 3 });
  });

  it("does not keep a delete from the future for ever", () => {
    const { store, project } = setup();
    const start = Date.now();
    const notes = [start + 1000 * DAY, Number.MAX_SAFE_INTEGER].map((at) => trashedNote(store, project, at));
    for (let day = 0; day < 45; day += 3) run(store, start + day * DAY);
    expect(notes.map((note) => gone(store, note))).toEqual([true, true]);
  });
});

describe("containers", () => {
  function nested(store: Store, project: number) {
    const epic = records.createEpic(store, { projectId: project, title: "Launch" }, H);
    const topic = records.createTopic(store, { projectId: project, epicId: epic, title: "Hosting" }, H);
    const entry = ref("entry", log(store, { topicId: topic, kind: "progress", text: "Compared three hosts" }, H).id);
    const attached = ref("attachment", file(store, entry).id);
    return { epic: ref("epic", epic), topic: ref("topic", topic), entry, attached };
  }
  const revive = (store: Store, record: RecordRef) =>
    sql(store, `UPDATE ${tableOfRecord(record)} SET deleted_at = NULL, deleted_batch = NULL WHERE id = ?`, record.id);

  it("stay while something live is under them, by hand too", () => {
    const { store, project } = setup();
    const { epic, topic, entry, attached } = nested(store, project);
    const top = ref("project", project);
    moveToTrash(store, top, H);
    revive(store, attached);
    const start = Date.now();
    run(store, start);
    const due = start + 31 * DAY;
    for (const record of [top, epic, topic, entry]) {
      expect(leaves(store, record, due)).toEqual({ kind: "holdsLive" });
    }
    expect(runDaily(store, due)).toEqual({});
    expect(purgeAll(store).skipped).toEqual([{ record: top, why: "holdsLive" }]);
    restore(store, top, H);
    expect(trash(store).total).toBe(0);
  });

  it("get a new date once nothing live holds them", () => {
    const { store, project } = setup();
    const epicId = records.createEpic(store, { projectId: project, title: "Launch" }, H);
    const epic = ref("epic", epicId);
    const contact = people.createContact(store, { name: "Alexandre", level: { projectId: project, epicId } }, H);
    moveToTrash(store, epic, H);
    revive(store, ref("contact", contact));
    const start = Date.now();
    run(store, start);
    const later = start + 60 * DAY;
    runDaily(store, later);
    expect(leaves(store, epic, later)).toEqual({ kind: "holdsLive" });
    people.moveContact(store, { id: contact, level: { projectId: null, epicId: null } }, H);
    expect(leaves(store, epic, later)).toEqual(on(later + 30 * DAY));
    expect(runDaily(store, later + DAY)).toEqual({});
    expect(runDaily(store, later + 31 * DAY)).toMatchObject({ epic: 1 });
  });

  it.each(["project", "epic", "topic"] as const)("wait for the latest date under them (%s)", (kind) => {
    const { store, project } = setup();
    const found = { ...nested(store, project), project: ref("project", project) };
    const early = ref("entry", log(store, { topicId: found.topic.id, kind: "progress", text: "First" }, H).id);
    moveToTrash(store, early, H);
    moveToTrash(store, found.attached, H);
    const container = found[kind];
    moveToTrash(store, container, H);
    const start = Date.now();
    run(store, start);
    sql(store, "UPDATE trash_dates SET purge_on = ?", start + 10 * DAY);
    setLine(store, early, start + 5 * DAY);
    setLine(store, found.attached, start + 20 * DAY);
    expect(leaves(store, container, start)).toEqual(on(start + 20 * DAY));
    // Due earlier: on its own, first.
    expect(runDaily(store, start + 5 * DAY)).toEqual({ entry: 1 });
    expect(runDaily(store, start + 15 * DAY)).toEqual({});
    runDaily(store, start + 20 * DAY);
    expect([container, found.entry, found.attached].map((r) => gone(store, r))).toEqual([true, true, true]);
  });

  it("keep the date they showed when what gave it leaves", () => {
    const { store, project } = setup();
    const { topic, entry } = nested(store, project);
    moveToTrash(store, entry, H);
    moveToTrash(store, topic, H);
    const start = Date.now();
    sql(store, "UPDATE topics SET deleted_at = ? WHERE deleted_at IS NOT NULL", start - 20 * DAY);
    sql(store, "UPDATE entries SET deleted_at = ? WHERE id <> ?", start - 20 * DAY, entry.id);
    setDeletedAt(store, entry, start - 40 * DAY);
    for (let day = 0; day <= 12; day++) run(store, start + day * DAY);
    const shown = on(start + 30 * DAY);
    expect(leaves(store, topic, start + 12 * DAY)).toEqual(shown);
    purge(store, [entry]);
    expect(run(store, start + 13 * DAY)).toEqual({});
    expect(leaves(store, topic, start + 13 * DAY)).toEqual(shown);
  });
});

describe("contacts", () => {
  /** A question that names a contact, past the rules of levels. */
  const naming = (store: Store, project: number, contact: number) =>
    ref(
      "question",
      insert(store, "questions", {
        ...{ uuid: randomUUID(), project_id: project, text: "Which region?", asked_contact_id: contact },
        ...{ status: "open", position: 1, created_by: H, created_at: 1, updated_at: 1, updated_by: H },
      }),
    );
  const add = (store: Store, name: string, projectId: number | null) =>
    ref("contact", people.createContact(store, { name, level: { projectId, epicId: null } }, H));

  it("wait until nothing names them", () => {
    const { store, project } = setup();
    const contact = add(store, "Alexandre", null);
    const question = naming(store, project, contact.id);
    moveToTrash(store, contact, H);
    const start = Date.now();
    run(store, start);
    expect(leaves(store, contact, start)).toEqual({ kind: "named", by: 1 });
    expect(trash(store).items[0]).toMatchObject({ named: 1 });
    expect(line(store, contact)).toBeUndefined();
    // A trashed record counts as a live one.
    moveToTrash(store, question, H);
    runDaily(store, start + 29 * DAY);
    expect(leaves(store, contact, start)).toEqual({ kind: "named", by: 1 });
    const unnamed = start + 36 * DAY;
    expect(runDaily(store, unnamed)).toEqual({ question: 1 });
    expect(line(store, contact)).toBeUndefined();
    // Its 30 days start when a maintenance first sees it unnamed.
    const seen = unnamed + DAY;
    runDaily(store, seen);
    expect(line(store, contact)).toEqual([seen + 30 * DAY, 0]);
    const again = naming(store, project, contact.id);
    runDaily(store, seen + DAY);
    expect(line(store, contact)).toBeUndefined();
    sql(store, "DELETE FROM questions WHERE id = ?", again.id);
    runDaily(store, seen + 2 * DAY);
    expect(runDaily(store, seen + 32 * DAY)).toEqual({ contact: 1 });
  });

  it.each([false, true])("outlive their project only for a record outside it (trashed: %s)", (trashedOutside) => {
    const { store, project: other } = setup();
    const project = ref("project", records.createProject(store, { title: "Gone" }, H));
    const [inside, named, alone] = ["Inside", "Alexandre", "Alone"].map((name) => add(store, name, project.id)) as [
      RecordRef,
      RecordRef,
      RecordRef,
    ];
    naming(store, project.id, inside.id);
    naming(store, project.id, alone.id);
    const outside = naming(store, other, named.id);
    moveToTrash(store, alone, H);
    moveToTrash(store, project, H);
    const start = Date.now();
    run(store, start);
    const when = leaves(store, project, start);
    expect(when.kind).toBe("on");
    // Named only by what goes with the project: it goes with it.
    expect(leaves(store, alone, start)).toEqual(when);
    const due = start + 30 * DAY + 1000;
    if (trashedOutside) {
      moveToTrash(store, outside, H);
      setDeletedAt(store, outside, start + 10 * DAY);
    }
    runDaily(store, due);
    expect([project, inside, alone].map((r) => gone(store, r))).toEqual([true, true, true]);
    const kept = people.contactAny(store, named.id);
    expect(kept.level).toEqual({ projectId: null, epicId: null });
    expect(kept.deletedAt).not.toBeNull();
    expect(leaves(store, named, due)).toEqual({ kind: "named", by: 1 });
    expect(trash(store).items.map((i) => i.record)).toContainEqual(named);
  });
});

describe("what cannot go", () => {
  const TRIGGER = "CREATE TRIGGER block BEFORE DELETE ON topics BEGIN SELECT RAISE(ABORT, 'held'); END";
  it.each([
    ["is refused", [TRIGGER], "DROP TRIGGER block"],
    [
      "would leave a reference",
      ["CREATE TABLE block (t INTEGER REFERENCES topics(id))", "INSERT INTO block SELECT max(id) FROM topics"],
      "DROP TABLE block",
    ],
  ])("holds no other, and goes the next day (%s)", (_, block, unblock) => {
    const { store, project } = setup();
    const start = Date.now();
    trashedNote(store, project, start);
    const topic = ref("topic", records.createTopic(store, { projectId: project, title: "Hosting" }, H));
    const entry = ref("entry", log(store, { topicId: topic.id, kind: "progress", text: "Compared" }, H).id);
    moveToTrash(store, topic, H);
    trashedNote(store, project, start);
    run(store, Date.now());
    for (const statement of block) sql(store, statement);
    const due = start + 31 * DAY;
    lastRun(store, due - DAY);
    const done = trashMaintenance(store, due);
    expect(done.counts).toEqual({ note: 2 });
    expect(done.failed.map((f) => f.record)).toEqual([topic]);
    expect(done.failed[0]?.why).not.toContain("Hosting");
    // Rolled back whole.
    expect([topic, entry].map((r) => gone(store, r))).toEqual([false, false]);
    sql(store, unblock);
    run(store, due + DAY);
    expect([topic, entry].map((r) => gone(store, r))).toEqual([true, true]);
  });
});

describe("the daily maintenance", () => {
  const due = (store: Store, record: RecordRef) => {
    run(store, Date.now());
    lastRun(store, Date.now() - DAY);
    setLine(store, record, Date.now() - 1);
  };

  it("deletes nothing without its snapshot, which still holds what went", () => {
    const dir = tempDir();
    const store = openStore(dir);
    const project = records.createProject(store, { title: "Alexandre's site" }, H);
    const note = trashedNote(store, project, Date.now() - 40 * DAY);
    due(store, note);
    // A file where the snapshots go: none can be taken.
    const snapshots = path.join(dir, "snapshots");
    fs.rmSync(snapshots, { recursive: true, force: true });
    fs.writeFileSync(snapshots, "");
    expect(() => dailyMaintenance(store)).toThrow();
    expect(gone(store, note)).toBe(false);
    fs.rmSync(snapshots);
    const done = dailyMaintenance(store);
    expect(done?.trash.counts).toEqual({ note: 1 });
    // One a day.
    const again = trashedNote(store, project, Date.now());
    due(store, again);
    expect(dailyMaintenance(store)).toBeNull();
    expect(gone(store, again)).toBe(false);
    store.restoreSnapshot(done?.snapshot.path as string);
    expect(gone(store, note)).toBe(false);
  });

  it("cleans up file contents even when the trash failed", () => {
    const { store, project } = setup();
    const note = ref("note", addNote(store, { projectId: project, text: "Ask Alexandre" }, H));
    file(store, note);
    sql(store, "DELETE FROM attachments");
    sql(store, "UPDATE attachment_blobs SET created_at = 0");
    sql(store, "ALTER TABLE trash_dates RENAME TO away");
    expect(() => dailyMaintenance(store)).toThrow();
    expect(store.value("SELECT count(*) FROM attachment_blobs")).toBe(0);
  });

  it("leaves a file its content until its last day", () => {
    const { store, project } = setup();
    const note = ref("note", addNote(store, { projectId: project, text: "Ask Alexandre" }, H));
    const kept = file(store, note);
    const alone = ref("attachment", file(store, note).id);
    moveToTrash(store, alone, H);
    moveToTrash(store, note, H);
    const start = Date.now();
    run(store, start);
    sweepFiles(store, start + 29 * DAY);
    restore(store, note, H);
    expect(runDaily(store, start + 30 * DAY)).toEqual({ attachment: 1 });
    sweepFiles(store, start + 30 * DAY);
    expect(gone(store, alone)).toBe(true);
    expect(attachments.content(store, { id: kept.id }).toString()).toBe("plan");
  });
});
