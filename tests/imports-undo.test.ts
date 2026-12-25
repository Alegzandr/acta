/** The undo of an import (ADR 0020, 5), on imports that `fill` wrote: the rules are read from the outline the person agrees to. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { LOCAL_SETTINGS, removeSettings, syncAllFolders } from "../src/core/claude/settings.ts";
import { exportFile } from "../src/core/exchange/export.ts";
import type { KbLink, RecordRef } from "../src/core/model.ts";
import { addFolder, CLAUDE_SETTINGS_PREFIX, resolveFolder } from "../src/core/store/folders.ts";
import { importRecord, nextPart } from "../src/core/store/imports.ts";
import { undoImport } from "../src/core/store/imports-settings.ts";
import { undoItems, undoRows } from "../src/core/store/imports-undo.ts";
import { entry as knowledge, update as updateKb } from "../src/core/store/kb.ts";
import { links } from "../src/core/store/kb-links.ts";
import { makeLive, merge, replaceWith, retire, verify } from "../src/core/store/kb-states.ts";
import { fileNotes, note } from "../src/core/store/notes.ts";
import { contact, mergeContacts, setReported, setReportTo } from "../src/core/store/people.ts";
import { purge, purgeAll } from "../src/core/store/purge.ts";
import { answer, question } from "../src/core/store/questions.ts";
import { createEpic, createProject, epic, project, topic, updateTopic } from "../src/core/store/records.ts";
import { log } from "../src/core/store/timeline.ts";
import { restore } from "../src/core/store/trash.ts";
import { ownWorld, World } from "./fill-world.ts";
import { refusal, refused } from "./helpers.ts";

const FIRST = `project "Harbour" · link
contact "Marie Dubois" · Head of legal, Acme [csv:12]
epic "Storage" · due 2027-01-15 [notes:storage]
  topic "Encrypted database" · active · report Marie Dubois [todo:4]
    question "May backups leave the EU?" · asked Marie Dubois
    entry decision 2026-10-02: Raw 32-byte key (Alexandre)
topic "Release checklist" · draft
note "Ask Alexandre about the logo" [notes:3]
memory project "Clippy runs with -D warnings" [notes:4]
  summary: CI fails on any clippy warning.
  > The CI job runs cargo clippy with -D warnings.
`;
const settingsOf = (w: World) => path.join(w.repo, LOCAL_SETTINGS);
const readSettings = (w: World) => fs.readFileSync(settingsOf(w), "utf8");

/** One whose project was made from the folder by its first import. */
async function first(): Promise<World> {
  const w = new World();
  await w.fill(FIRST);
  return w;
}

test("a first fill goes whole, as one delete", async () => {
  const w = await first();
  const { store } = w;
  expect(fs.existsSync(settingsOf(w))).toBe(true);
  expect(await w.undo(1)).toMatchObject({
    project: { id: 1, title: "Harbour" },
    // Every record of the import, its folder and Acta's events aside.
    ...{ records: 9, added: 0, values: 0, valuesKept: 0, contactsKept: 0 },
    link: { unlinked: true, shared: false, unreachable: false, settings: 1, settingsKept: 0 },
  });

  const { uuid } = importRecord(store, 1);
  const tables = ["projects", "epics", "topics", "entries", "questions", "contacts", "notes", "kb_entries", "folders"];
  for (const table of tables) {
    const other = `SELECT count(*) FROM ${table} WHERE deleted_batch IS NOT '${uuid}' OR deleted_by <> 'human'`;
    expect(w.count(other), table).toBe(0);
  }
  expect(w.keys()).toEqual([]);
  // The file and its folder were Acta's: both are gone.
  expect(fs.existsSync(path.join(w.repo, ".claude"))).toBe(false);
  expect(resolveFolder(store, w.repo)).toBeNull();

  // Kept for a restore: the records with their keys, and the link.
  const undone = importRecord(store, 1);
  expect(undone).toMatchObject({ undoneBy: "human", folderId: 1, settings: ["autoMemoryEnabled"] });
  for (const at of [undone.undoneAt, undone.seenAt, undone.noticeClosedAt, undone.folderPath]) {
    expect(at).not.toBeNull();
  }
  expect(w.items(1)).toHaveLength(9);
  // The snapshot from before the import is still there beside the undo's.
  expect(store.snapshots().map(({ kind }) => kind)).toEqual(expect.arrayContaining(["restore", "import"]));

  // The folder is free again: the same outline makes a new project.
  w.session.projectId = null;
  expect(importRecord(store, await w.import(FIRST)).projectId).toBe(2);
});

test("an undone import keeps what a restore needs", async () => {
  const w = await first();
  const keys = w.keys();
  await w.undo(1);
  for (const item of undoItems(w.store, 1)) {
    const held = keys.find(({ key }) => key === item.key);
    expect(item).toMatchObject({ bound: true, previous: null, id: held?.bound });
    const hashes = Object.entries(item.fields).map(([field, { wrote }]) => [field, wrote]);
    expect(Object.fromEntries(hashes)).toEqual(held?.fields);
  }
  // Whole or not at all: none of its records comes back alone.
  expect(refusal(() => restore(w.store, { kind: "project", id: 1 }, "human"))).toContain("I-1 is in");
  await w.restore({ kind: "import", id: 1 });
  for (const table of ["topics", "entries", "kb_entries", "contacts", "folders"]) {
    expect(w.count(`SELECT count(*) FROM ${table} WHERE deleted_at IS NOT NULL`), table).toBe(0);
  }
  expect(w.keys()).toEqual(keys);
});

test("what was added under it goes too, and is counted", async () => {
  const w = ownWorld();
  await w.fill('epic "Docks"\n  topic "Lights"\ntopic "Gates"');
  const added = w.topicOf("Added", 1);
  const { id } = log(w.store, { topicId: added, kind: "progress", text: "Checked by Alexandre" }, "human");
  const outside = w.topicOf("Outside");
  expect(await w.undo(1)).toMatchObject({ records: 5, added: 2, project: null, link: null });
  const { uuid } = importRecord(w.store, 1);
  expect([w.batchOf("topics", added), w.batchOf("entries", id)]).toEqual([uuid, uuid]);
  expect(topic(w.store, outside).title).toBe("Outside");
  expect(project(w.store, w.project).title).toBe("Harbour");
});

test("a record deleted before keeps its own delete", async () => {
  const w = ownWorld();
  await w.fill('epic "Docks"\n  topic "Lights"\n    question "How many?"\ntopic "Gates"');
  w.trash({ kind: "topic", id: 1 });
  const before = [w.batchOf("topics", 1), w.batchOf("questions", 1)];
  expect(await w.undo(1)).toMatchObject({ records: 2, added: 0 });
  expect([w.batchOf("topics", 1), w.batchOf("questions", 1)]).toEqual(before);
  expect(w.batchOf("epics", 1)).toBe(importRecord(w.store, 1).uuid);
  // Its key goes with the others: nothing holds the outline back.
  expect(w.keys()).toEqual([]);
});

test("a second run undone leaves the first import as it was", async () => {
  const w = await first();
  const { store } = w;
  const [keys, one] = [w.keys(), topic(store, 1)];
  // The project's own line is only for the import that makes it.
  const source = FIRST.slice(FIRST.indexOf("\n") + 1);
  const next = `${source
    .replace('"Encrypted database" · active · report Marie Dubois', '"The database" · blocked · due 2027-02-01')
    .replace("2027-01-15", "2027-03-01")
    .replace('leave the EU?" · asked Marie Dubois', 'leave the EU?" · due 2027-01-20')
    .replace("about the logo", "about the colours")
    .replace("fails on any", "refuses any")}topic "New one" [notes:9]\n  > What Alexandre added to the list.\n`;
  const second = await w.import(next);
  expect(topic(store, 1)).toMatchObject({ title: "The database", status: "blocked" });
  const undone = await w.undo(second);
  expect(undone).toMatchObject({ records: 1, added: 0, valuesKept: 0, project: null, link: null });
  expect(undone.values).toBeGreaterThanOrEqual(6);

  const { title, status, dueOn, report } = one;
  expect(topic(store, 1)).toMatchObject({ title, status, dueOn, report });
  expect(epic(store, 1).dueOn).toBe("2027-01-15");
  expect(question(store, 1).expectedOn).toBeNull();
  expect(note(store, 1).text).toContain("logo");
  expect(knowledge(store, 1).summary).toContain("fails on any");
  // Keys and hashes as the first import left them, the link untouched.
  expect(w.keys()).toEqual(keys);
  expect(fs.existsSync(settingsOf(w))).toBe(true);

  // So the third run changes nothing, then writes what the second did.
  const same = await w.dry(source);
  expect(same).toContain("0 updated");
  expect(same).not.toContain("kept");
  const third = await w.import(next);
  expect(topic(store, 1).title).toBe("The database");
  expect(w.items(third).some(({ action }) => action === "updated")).toBe(true);
});

describe("values", () => {
  test("one that was changed since stays", async () => {
    const w = ownWorld();
    await w.fill('topic "Lights" · planned [n:1]\n  > From the list.');
    await w.fill('topic "Dock lights" · active [n:1]\n  > From the new list.');
    updateTopic(w.store, 1, { title: "The lights of Alexandre" }, "human");
    expect(await w.undo(2)).toMatchObject({ records: 0, values: 2, valuesKept: 1 });
    expect(topic(w.store, 1)).toMatchObject({
      ...{ title: "The lights of Alexandre", status: "planned", description: "From the list." },
    });
    // The key compares with what the first import wrote: the title is the person's from now on.
    expect(await w.dry('topic "Dock lights" · done [n:1]\n  > From the list.')).toContain("1 updated, 1 field kept");
  });

  test("one put back by hand is not counted", async () => {
    const w = ownWorld();
    await w.fill('topic "Lights" [n:1]');
    const id = await w.import('topic "Dock lights" [n:1]');
    updateTopic(w.store, 1, { title: "Lights" }, "human");
    expect(await w.undo(id)).toMatchObject({ values: 0, valuesKept: 0 });
  });

  test("a record updated, then deleted, is left in the trash", async () => {
    const w = ownWorld();
    await w.fill('topic "Lights" [n:1]');
    const id = await w.import('topic "Dock lights" [n:1]');
    w.trash({ kind: "topic", id: 1 });
    const batch = w.batchOf("topics", 1);
    expect(await w.undo(id)).toMatchObject({ records: 0, values: 0, valuesKept: 1 });
    expect(w.batchOf("topics", 1)).toBe(batch);
    restore(w.store, { kind: "topic", id: 1 }, "human");
    expect(topic(w.store, 1).title).toBe("Dock lights");
  });

  test("an updated topic that goes leaves nothing live behind", async () => {
    const w = ownWorld();
    await w.fill('topic "Lights" · planned [n:1]');
    const id = await w.import('epic "Docks"\ntopic "Lights" · active [n:1]');
    // The person puts it under the import's epic.
    updateTopic(w.store, 1, { epicId: 1 }, "human");
    expect(await w.undo(id)).toMatchObject({ records: 2, added: 1, values: 1 });
    // The event of the value put back went too.
    expect(w.count("SELECT count(*) FROM entries WHERE deleted_at IS NULL")).toBe(0);
  });

  test("a record settled since keeps what it says", async () => {
    const w = ownWorld();
    const { store } = w;
    await w.fill(`topic "Lights" [t:1]\n  question "How many?" [q:1]\nnote "Ask about the logo" [n:1]\n${RULE}`);
    const id = await w.import(
      `topic "Lights" [t:1]\n  question "How many boats?" [q:1]\nnote "Ask Alexandre" [n:1]\n${RULE.replace("fails on", "refuses")}`,
    );
    answer(store, { id: 1, answer: "Forty." }, "human");
    fileNotes(store, { notes: [1], to: { level: "topic", id: 1 } }, "human");
    retire(store, 1, "human");
    expect(await w.undo(id)).toMatchObject({ values: 0, valuesKept: 3 });
    expect(question(store, 1).text).toBe("How many boats?");
    expect(note(store, 1).text).toBe("Ask Alexandre");
    expect(knowledge(store, 1).summary).toContain("refuses");
  });

  test("the mark that a person was told goes back with that person", async () => {
    const two = 'contact "Alexandre" [c:1]\ncontact "Paul Morel" [c:2]\n';
    const world = async () => {
      const w = ownWorld();
      const { store } = w;
      await w.fill(`${two}epic "Docks" · report Alexandre [e:1]\ntopic "Lights" · report Alexandre [n:1]`);
      for (const kind of ["epic", "topic"] as const) {
        setReported(store, { record: { kind, id: 1 }, reported: true }, "claude");
      }
      w.sql("UPDATE topics SET reported_at = 5000 WHERE id = 1");
      const before = [topic(store, 1).report, epic(store, 1).report];
      expect(before[0]).toMatchObject({ at: 5000, by: "claude" });
      await w.fill('epic "Docks" · report Paul Morel [e:1]\ntopic "Lights" · report Paul Morel [n:1]');
      expect(topic(store, 1).report.at).toBeNull();
      return { w, before };
    };
    const { w, before } = await world();
    expect(await w.undo(2)).toMatchObject({ values: 4, valuesKept: 0 });
    expect([topic(w.store, 1).report, epic(w.store, 1).report]).toEqual(before);

    // The new person was told since: that is the person's, and stays.
    const told = (await world()).w;
    setReported(told.store, { record: { kind: "topic", id: 1 }, reported: true }, "human");
    expect(await told.undo(2)).toMatchObject({ values: 2, valuesKept: 2 });
    expect(topic(told.store, 1).report).toMatchObject({ to: { id: 2 }, by: "human" });

    // A mark made between two parts was for the person of the first.
    const parts = ownWorld();
    await parts.fill(`${two}topic "Lights" · report Alexandre [n:1]`);
    const id = await parts.import('topic "Lights" · report Paul Morel [n:1]');
    setReported(parts.store, { record: { kind: "topic", id: 1 }, reported: true }, "human");
    await parts.import('topic "Lights" · report C-1 [n:1]\ntopic "Gates"', id);
    await parts.undo(id);
    expect(topic(parts.store, 1).report).toMatchObject({ to: { id: 1 }, at: null });
  });
});

describe("contacts", () => {
  test("one that is named from outside stays", async () => {
    const w = ownWorld();
    const mine = w.topicOf("Mine");
    const id = await w.import(
      'contact "Marie Dubois" [c:1]\ncontact "Paul Morel" [c:2]\ntopic "Lights" · report Paul Morel [n:1]',
    );
    setReportTo(w.store, { record: { kind: "topic", id: mine }, contactId: 1 }, "human");
    // One is named by the import alone, the other by a topic of the person.
    expect(await w.undo(id)).toMatchObject({ records: 2, contactsKept: 1 });
    expect(contact(w.store, 1).name).toBe("Marie Dubois");
    expect(w.batchOf("contacts", 2)).toBe(importRecord(w.store, id).uuid);
    // Released with the rest, and found again by its name.
    expect(w.keys()).toEqual([]);
    expect(await w.dry('contact "Marie Dubois" [c:1]\ntopic "X" · report Marie Dubois')).toContain("1 existing: C-1");
  });

  const twice = async () => {
    const w = ownWorld();
    await w.fill('contact "Alexandre" [c:1]\ntopic "Lights" · report Alexandre [n:1]');
    await w.fill('contact "Paul Morel" [c:2]\ntopic "Lights" · report Paul Morel [n:1]');
    return w;
  };

  test("one named only by a value that goes back does not stay", async () => {
    const w = await twice();
    expect(await w.undo(2)).toMatchObject({ records: 1, values: 1, contactsKept: 0 });
    expect(topic(w.store, 1).report.to).toMatchObject({ id: 1, inTrash: false });
  });

  test("a person who is gone is not named again", async () => {
    const w = await twice();
    w.trash({ kind: "contact", id: 1 });
    // Paul is then still named, by a topic that stays: so is their contact.
    expect(await w.undo(2)).toMatchObject({ records: 0, values: 0, valuesKept: 1, contactsKept: 1 });
    expect(topic(w.store, 1).report.to?.id).toBe(2);
  });

  test("one that the person merged theirs into stays", async () => {
    const w = ownWorld();
    const theirs = w.contactOf("M. Dubois");
    const id = await w.import('contact "Marie Dubois" [c:1]\ntopic "Lights"');
    const added = w.count("SELECT max(id) FROM contacts") as number;
    mergeContacts(w.store, { from: theirs, into: added }, "human");
    expect(await w.undo(id)).toMatchObject({ records: 1, contactsKept: 1 });
    expect(contact(w.store, added).id).toBe(added);
  });
});

const RULE = `memory project "Clippy runs with -D warnings" [m:1]
  summary: CI fails on any clippy warning.
  > The CI job runs cargo clippy with -D warnings.
`;
const NEWER = `memory project "The harbour opens at six" · supersedes K-1 [m:2]
  summary: Boats enter from six.
  > The gates open at six every day.
`;

describe("knowledge", () => {
  test("a superseded memory is live again, unless it was changed", async () => {
    const w = ownWorld();
    const { store } = w;
    await w.fill(RULE);
    const id = await w.import(NEWER);
    expect(knowledge(store, 1).state).toBe("superseded");
    expect(await w.undo(id)).toMatchObject({ records: 1, values: 1, valuesKept: 0 });
    expect(knowledge(store, 1)).toMatchObject({ state: "live", supersededBy: null });

    // Retired by the person since: it stays retired.
    const again = await w.import(NEWER);
    makeLive(store, 1, "human");
    retire(store, 1, "human", { reason: "Alexandre says so" });
    expect(await w.undo(again)).toMatchObject({ values: 0, valuesKept: 1 });
    expect(knowledge(store, 1).state).toBe("retired");
  });

  /** The person's memories K-1 (merged) and K-2 (replaced) end in K-3 of the import. */
  async function endedInAnImport(): Promise<World> {
    const w = ownWorld();
    const tide = "Boats over ten metres wait for the tide at the outer wall.";
    const one = w.memoryOf("Large boats wait for the tide", tide);
    const two = w.memoryOf("Gates", "The gates open at seven.");
    await w.fill(NEWER.replace(" · supersedes K-1", ""));
    merge(w.store, 3, one, "human");
    replaceWith(w.store, 3, [two], "human");
    return w;
  }

  test("what the person ended in an imported memory is live again", async () => {
    const w = await endedInAnImport();
    expect(await w.undo(1)).toMatchObject({ records: 1, added: 0, edited: 1, values: 2, valuesKept: 0 });
    for (const id of [1, 2]) {
      expect(knowledge(w.store, id)).toMatchObject({ state: "live", supersededBy: null });
    }
    // What was merged in is still in the one in the trash.
    expect(w.count("SELECT count(*) FROM kb_entries WHERE id = 3 AND body LIKE '%outer wall%'")).toBe(1);
    expect(w.batchOf("kb_entries", 3)).toBe(importRecord(w.store, 1).uuid);

    // What the import itself superseded, taken over by a merge: once.
    const taken = ownWorld();
    await taken.fill(RULE);
    const id = await taken.import(
      `${NEWER}memory project "Boats dock on the left"\n  summary: Port side.\n  > Always dock on the left.\n`,
    );
    makeLive(taken.store, 1, "human");
    merge(taken.store, 3, 1, "human");
    expect(await taken.undo(id)).toMatchObject({ records: 2, values: 1, valuesKept: 0 });
    expect(knowledge(taken.store, 1).state).toBe("live");
  });

  test("what the person settled past the import stays settled", async () => {
    const w = await endedInAnImport();
    // The import's was merged into one that stays, with what it held.
    const last = w.memoryOf("Harbour rules", "Read them on the wall.");
    merge(w.store, last, 3, "human");
    expect(await w.undo(1)).toMatchObject({ values: 0, edited: 1 });
    expect(knowledge(w.store, 1).state).toBe("superseded");
    expect(knowledge(w.store, last).body).toContain("outer wall");

    // Retired by the person: so is what they put into it.
    const retired = await endedInAnImport();
    retire(retired.store, 3, "human");
    expect((await retired.undo(1)).values).toBe(0);
    expect(knowledge(retired.store, 1).state).toBe("superseded");
  });

  test("the date it was verified goes back with its text", async () => {
    const w = ownWorld();
    const { store } = w;
    await w.fill(RULE);
    w.sql("UPDATE kb_entries SET verified_at = 5000");
    const next = RULE.replace("runs cargo", "calls cargo");
    const id = await w.import(next);
    const was = () => {
      const { verifiedAt, verifiedBy, body } = knowledge(store, 1);
      return { verifiedAt, verifiedBy, isNew: body.includes("calls cargo") };
    };
    expect(was().verifiedAt).toBeGreaterThan(5000);
    expect(await w.undo(id)).toMatchObject({ values: 1, valuesKept: 0 });
    expect(was()).toEqual({ verifiedAt: 5000, verifiedBy: "claude", isNew: false });

    // What the person vouched for was the import's text.
    const vouched = await w.import(next);
    verify(store, 1, "human");
    expect(await w.undo(vouched)).toMatchObject({ values: 1, valuesKept: 0 });
    expect(was()).toEqual({ verifiedAt: 5000, verifiedBy: "claude", isNew: false });

    // Their own text is theirs, and so is its date.
    const edited = await w.import(next);
    updateKb(store, 1, { edit: { type: "body", text: "Alexandre calls cargo clippy by hand." } }, "human");
    expect(await w.undo(edited)).toMatchObject({ values: 0, valuesKept: 1 });
    expect(was()).toMatchObject({ verifiedBy: "human", isNew: true });
  });

  test("one updated, then superseded by the same import, gets both back", async () => {
    const w = ownWorld();
    await w.fill(RULE);
    const keys = w.keys();
    const id = await w.import(RULE.replace("fails on", "refuses"));
    expect(await w.import(NEWER, id)).toBe(id);
    expect(await w.undo(id)).toMatchObject({ records: 1, values: 2, valuesKept: 0 });
    expect(knowledge(w.store, 1).state).toBe("live");
    expect(knowledge(w.store, 1).summary).toContain("fails on");
    expect(w.keys()).toEqual(keys);
  });

  test("the version of its file goes back", async () => {
    const w = new World();
    const git = (...args: string[]) => {
      const who = ["-c", "user.name=Alexandre", "-c", "user.email=a@example.org", "-c", "commit.gpgsign=false"];
      execFileSync("git", [...who, ...args], { cwd: w.repo, stdio: "ignore" });
    };
    const commit = (text: string) => {
      w.file("RULES.md", text);
      git("add", "RULES.md");
      git("commit", "-q", "-m", "Rules");
    };
    fs.rmSync(path.join(w.repo, ".git"), { recursive: true });
    git("init", "-q");
    commit("one\n");
    const rule = 'memory project "Clippy rules" [file:RULES.md]\n  summary: One.\n  > Run clippy.\n';
    await w.fill(`project "Harbour" · link keep-memory\n${rule}`);
    const link = () => links(w.store, 1)[0] as KbLink;
    const one = link();
    commit("two\n");
    const id = await w.import(rule.replace("One.", "Two."));
    expect(link().blob).not.toBe(one.blob);
    expect(await w.undo(id)).toMatchObject({ values: 2, valuesKept: 0 });
    expect(link()).toMatchObject({ blob: one.blob, text: "RULES.md" });

    // Verified against a newer version since: it stays.
    const again = await w.import(rule.replace("One.", "Two."));
    w.sql("UPDATE kb_links SET blob = 'newer'");
    expect(await w.undo(again)).toMatchObject({ values: 1, valuesKept: 1 });
    expect(link().blob).toBe("newer");
  });
});

describe("the numbers the person agrees to", () => {
  test("records changed since are counted", async () => {
    const w = ownWorld();
    const { store } = w;
    const id = await w.import(
      `contact "Marie Dubois" [c:1]\nepic "Docks" · report Marie Dubois\n  topic "Lights"\n    question "How many?"\n  topic "Gates"\nnote "Ask about the logo"\n${RULE}`,
    );
    // Not the person's: a later part of the same import.
    await w.import('epic "Docks" · due 2027-01-15', id);
    const read = await w.preview(id);
    expect(read.edited).toBe(0);
    const changes = [
      () => updateTopic(store, 1, { title: "The lights" }, "human"),
      () => answer(store, { id: 1, answer: "Forty." }, "human"),
      () => fileNotes(store, { notes: [1], to: { level: "topic", id: 1 } }, "human"),
      () => setReported(store, { record: { kind: "epic", id: 1 }, reported: true }, "human"),
      () => retire(store, 1, "human"),
    ];
    for (const [i, change] of changes.entries()) {
      change();
      expect((await w.preview(id)).edited).toBe(i + 1);
    }
    // One added is not one changed, and one deleted before does not go.
    updateTopic(store, w.topicOf("Added", 1), { title: "Added by Alexandre" }, "human");
    updateTopic(store, 2, { title: "The gates" }, "human");
    w.trash({ kind: "topic", id: 2 });
    const now = await w.preview(id);
    expect(now).toMatchObject({ edited: 5, added: 1 });
    // A confirmation read before is refused.
    expect(await undoImport(store, { id, expected: read }, "human")).toEqual({ undone: false, preview: now });
    expect((await w.undo(id)).edited).toBe(5);
  });

  test("a change alone moves them, and another contact of the same person does not", async () => {
    const outline = 'contact "Marie Dubois" [c:1]\ntopic "Lights" · report Marie Dubois';
    const merged = ownWorld();
    await merged.fill(outline);
    const expected = await merged.preview(1);
    mergeContacts(merged.store, { from: 1, into: merged.contactOf("M. Dubois") }, "human");
    expect((await merged.preview(1)).edited).toBe(0);

    const w = ownWorld();
    await w.fill(outline);
    expect(await w.preview(1)).toEqual(expected);
    updateTopic(w.store, 1, { title: "The lights" }, "human");
    expect(await undoImport(w.store, { id: 1, expected }, "human")).toEqual({
      ...{ undone: false, preview: { ...expected, edited: 1 } },
    });
  });

  test("numbers that moved undo nothing, under the lock too", async () => {
    const w = ownWorld();
    const id = await w.import('epic "Docks"');
    const expected = await w.preview(id);
    w.topicOf("Added", 1);
    expect(await undoImport(w.store, { id, expected }, "human")).toMatchObject({
      ...{ undone: false, preview: { records: 2, added: 1 } },
    });
    expect(undoRows(w.store, id, expected, "human")).toBe(false);
    expect(epic(w.store, 1).title).toBe("Docks");
    expect(importRecord(w.store, id).undoneAt).toBeNull();
  });
});

test("an import in parts is one undo", async () => {
  const w = ownWorld();
  await w.fill('topic "Lights" · planned [n:1]');
  const keys = w.keys();
  const id = await w.import('epic "Docks" [n:0]\ntopic "Dock lights" [n:1]');
  await w.import('epic "The docks" [n:0]\n  topic "Gates" [n:2]\ntopic "All dock lights" · active [n:1]', id);
  // Written twice: the value before the first part is the one to go to.
  expect(await w.undo(id)).toMatchObject({ records: 2, added: 0, values: 2, valuesKept: 0 });
  expect(topic(w.store, 1)).toMatchObject({ title: "Lights", status: "planned" });
  expect(w.keys()).toEqual(keys);
  expect(refusal(() => nextPart(w.store, id, 1))).toContain("was undone");
});

test("an adopted record only loses its key", async () => {
  const w = ownWorld();
  w.topicOf("Mine");
  const id = await w.import('topic = T-1 [gh#1]\ntopic "New"');
  expect(w.keys().find(({ key }) => key === "gh#1")?.id).toBe(1);
  expect(await w.undo(id)).toMatchObject({ records: 1, values: 0 });
  expect(w.keys()).toEqual([]);
  expect(topic(w.store, 1).title).toBe("Mine");
});

test("only the newest of a project is undone, and once", async () => {
  const w = ownWorld();
  for (const n of [1, 2, 3]) await w.fill(`topic "Topic ${n}" [n:${n}]`);
  const blocked = async (id: number) => (await w.preview(id)).blocked;
  expect(await blocked(1)).toEqual({ why: "newer", importId: 3 });
  const expected = await w.preview(1);
  expect(await refused(undoImport(w.store, { id: 1, expected }, "human"))).toContain("undo I-3 first");
  await w.undo(3);
  expect(await blocked(3)).toEqual({ why: "undone" });
  expect(await blocked(1)).toEqual({ why: "newer", importId: 2 });
  await w.undo(2);
  expect(await blocked(1)).toBeNull();
  // Another project's import holds nothing back.
  const { project: mine } = w;
  w.session.projectId = createProject(w.store, { title: "Other" }, "human");
  await w.fill('topic "Elsewhere"');
  expect(await blocked(1)).toBeNull();
  w.trash({ kind: "project", id: mine });
  expect(await blocked(1)).toEqual({ why: "projectInTrash", projectId: mine });
});

describe("the folder", () => {
  test("a setting changed since stays", async () => {
    const w = await first();
    fs.writeFileSync(settingsOf(w), '{"autoMemoryEnabled": true, "model": "opus"}\n');
    expect((await w.undo(1)).link).toMatchObject({ settings: 0, settingsKept: 1 });
    expect(readSettings(w)).toMatch(/true[\s\S]*opus/);
    expect(w.store.localValues(CLAUDE_SETTINGS_PREFIX).size).toBe(0);
  });

  test("the user's own settings stay when Acta's go", async () => {
    const w = new World();
    w.file(LOCAL_SETTINGS, '{"model": "opus"}\n');
    await w.fill(FIRST);
    await w.undo(1);
    expect(readSettings(w)).toContain("opus");
    expect(readSettings(w)).not.toContain("autoMemory");
  });

  test("one attached elsewhere keeps its settings", async () => {
    const w = await first();
    const id = createProject(w.store, { title: "Other" }, "human");
    addFolder(w.store, { owner: { level: "project", id }, path: w.repo }, "human");
    expect((await w.undo(1)).link).toMatchObject({ unlinked: true, shared: true, settings: 0, settingsKept: 0 });
    expect(fs.existsSync(settingsOf(w))).toBe(true);
    expect(resolveFolder(w.store, w.repo)?.projectId).toBe(id);
  });

  test("one out of reach is unlinked, and said", async () => {
    const w = await first();
    const away = path.join(w.home, "away");
    fs.renameSync(w.repo, away);
    const expected = await w.preview(1);
    expect(expected.link).toMatchObject({ unlinked: true, unreachable: true });
    expect(await undoImport(w.store, { id: 1, expected }, "human")).toEqual({ undone: true, settingsLeft: true });
    // The ledger stays: the entries go when the folder is back.
    fs.renameSync(away, w.repo);
    await syncAllFolders(w.store);
    expect(fs.existsSync(settingsOf(w))).toBe(false);
  });

  test("one that the person unlinked before is not counted", async () => {
    const w = await first();
    const folder: RecordRef = { kind: "folder", id: importRecord(w.store, 1).folderId as number };
    w.trash(folder);
    await removeSettings(w.store, w.repo);
    const batch = w.batchOf("folders", folder.id);
    expect(await w.undo(1)).toMatchObject({ link: null, records: 9 });
    expect(w.batchOf("folders", folder.id)).toBe(batch);
  });
});

test("Claude Code undoes nothing", async () => {
  const w = ownWorld();
  const id = await w.import('topic "One"');
  const expected = await w.preview(id);
  expect(await refused(undoImport(w.store, { id, expected }, "claude"))).toMatch(/^invalid/);
  expect(await w.preview(id)).toEqual(expected);
});

test("nothing that the agent reaches can undo", () => {
  const src = path.join(import.meta.dirname, "..", "src");
  const files = [
    ...fs
      .readdirSync(path.join(src, "core/agent"), { recursive: true, encoding: "utf8" })
      .map((f) => `core/agent/${f}`),
    ...["cli/server.ts", "cli/tools.ts", "cli/hook.ts"],
  ].filter((file) => file.endsWith(".ts"));
  expect(files.length).toBeGreaterThan(20);
  for (const file of files)
    expect(fs.readFileSync(path.join(src, file), "utf8"), file).not.toMatch(/undoImport|undoRows/);
});

test("a key that replaced a derived one goes back", async () => {
  const w = ownWorld();
  const old = 'epic "Storage"\n  topic "A"';
  await w.fill(old);
  const keys = w.keys();
  // At once, or in a part after one that wrote the record.
  const id = await w.import('epic = E-1 [notes:storage]\n  topic "B"');
  expect(w.keys().map(({ key }) => key)).toContain("notes:storage");
  await w.undo(id);
  expect(w.keys()).toEqual(keys);
  const parts = await w.import(old.replace('"Storage"', '"Storage" · due 2027-01-01'));
  await w.import("epic = E-1 [notes:storage]", parts);
  await w.import('epic "The storage" [notes:storage]', parts);
  expect(await w.undo(parts)).toMatchObject({ records: 0, values: 2 });
  expect(w.keys()).toEqual(keys);
  expect(await w.dry(old)).toContain("nothing to write");
});

describe("deleted for good", () => {
  test("an undone import that is purged leaves no mark", async () => {
    const w = ownWorld();
    const outline = 'epic "Docks" [e]\n  topic "Lights"';
    await w.undo(await w.import(outline));
    purgeAll(w.store);
    expect(w.count("SELECT count(*) FROM epics")).toBe(0);
    expect(w.count("SELECT count(*) FROM import_purged")).toBe(0);
    expect(await w.dry(outline)).toContain("\ncode ");
  });

  test("a record is not imported again", async () => {
    const w = ownWorld();
    const outline =
      'contact "Paul Morel" [c:1]\nepic "Secret plan"\n  topic "A"\ntopic "B" [b]\ntopic "C" · report Paul Morel';
    await w.fill(outline);
    w.purge({ kind: "epic", id: 1 });
    const dry = await w.dry(outline);
    expect(dry).toContain("\n1 deleted for good in Acta: left out\n");
    expect(dry).toContain("\nline 2: this epic was deleted for good; left out with the 1 under it\nnothing");
    expect(dry).toMatch(/nothing to write$/);
    w.purge({ kind: "topic", id: 2 });
    // By reference too, with what is under it.
    expect(await w.dry('topic = [b]\n  question "Q?"\ntopic "New"')).toContain(
      "\n1 deleted for good in Acta: left out\nline 1: this topic was deleted for good; left out with the 1 under it\ncode ",
    );
    // A person deleted for good is left out where they were named.
    w.purge({ kind: "topic", id: 3 });
    w.purge({ kind: "contact", id: 1 });
    expect(await w.dry('contact "Paul Morel" [c:1]\ntopic "New" · report Paul Morel')).toContain(
      "\nline 1: this contact was deleted for good; left out\nline 2: report not written: the contact of line 1 is left out\ncode ",
    );
    // Another key brings one back, when the user wants it.
    expect(await w.dry('topic "B" [b2]')).toContain("\ncode ");

    // Only hashes are kept, and they go with the project.
    const kept = w.store.all<{ hash: string }>("SELECT key_hash AS hash FROM import_purged").map(({ hash }) => hash);
    expect(kept).toHaveLength(5);
    for (const hash of kept) expect(hash).toMatch(/^[0-9a-f]{32}$/);
    const text = JSON.stringify(exportFile(w.store, null));
    expect(text).not.toContain(kept[0]);
    expect(text).not.toContain("import_purged");
    w.purge({ kind: "project", id: w.project });
    expect(w.count("SELECT count(*) FROM import_purged")).toBe(0);
  });

  test("a merged contact leaves its key to the other", async () => {
    const w = ownWorld();
    await w.fill('contact "Marie Dubois" [c:1]');
    const into = w.contactOf("M. Dubois");
    mergeContacts(w.store, { from: 1, into }, "human");
    purge(w.store, [{ kind: "contact", id: 1 }]);
    expect(await w.dry('contact "Marie Dubois" [c:1]')).toContain(`1 existing: C-${into}`);
  });

  const TWO = 'contact "Marie Dubois" [c:1]\ncontact "M. Dubois" [c:2]\n';
  const merged = async () => {
    const w = ownWorld();
    await w.fill(TWO);
    mergeContacts(w.store, { from: 1, into: 2 }, "human");
    return w;
  };

  test("a merged contact is still the one it was merged into", async () => {
    const w = await merged();
    const { store } = w;
    const next = 'contact "Marie Dubois" [c:1]\ntopic "New" · report Marie Dubois';
    purge(store, [{ kind: "contact", id: 1 }]);
    const dry = await w.dry(next);
    expect(dry).toContain("1 existing: C-2");
    expect(dry).not.toContain("for good");
    expect(await w.dry(TWO)).toMatch(/Acta already has all of it$/);
    expect(await w.dry('contact = [c:1]\ntopic "New"')).toContain("\ncode ");
    await w.fill(next);
    expect(topic(store, 1).report.to?.id).toBe(2);
    expect(w.count("SELECT count(*) FROM contacts")).toBe(1);
    // In the trash, it is said by line; for good, both keys are.
    setReportTo(store, { record: { kind: "topic", id: 1 }, contactId: null }, "human");
    w.trash({ kind: "contact", id: 2 });
    const trashed = await w.dry(next);
    expect(trashed).toContain("line 1: C-2 is in Acta's trash; left there");
    expect(trashed).toContain("line 2: report not written: the contact of line 1 is left out");
    purge(store, [{ kind: "contact", id: 2 }]);
    expect((await w.dry(TWO)).match(/contact was deleted for good/g)).toHaveLength(2);
  });

  test.each([[[[2], [1]]], [[[1, 2]]]])("merged on into a third, purged as %j", async (purges) => {
    const w = await merged();
    mergeContacts(w.store, { from: 2, into: w.contactOf("Marie D.") }, "human");
    for (const ids of purges) {
      const { skipped } = purge(
        w.store,
        ids.map((id) => ({ kind: "contact", id })),
      );
      expect(skipped).toEqual([]);
    }
    expect(w.count("SELECT count(*) FROM contacts")).toBe(1);
    expect(await w.dry(TWO)).toMatch(/Acta already has all of it$/);
  });

  test("it names its line, and the record that has its title now", async () => {
    const w = ownWorld();
    const outline = `epic "Docks"
  topic "Lights"
    question "How many?"
memory project "Tide" [m:1]
  summary: High.
  > The tide is high at noon.
contact "Paul Morel" [c:1]
`;
    await w.fill(outline);
    for (const kind of ["epic", "kb", "contact"] as const) w.purge({ kind, id: 1 });
    createEpic(w.store, { projectId: w.project, title: "docks" }, "human");
    w.memoryOf("TIDE", "Low at six.");
    w.contactOf("Paul Morel");
    const dry = await w.dry(outline);
    for (const line of [
      'line 1: this epic was deleted for good; left out with the 2 under it. E-1 has the same title: write "epic = E-1" to use it',
      'line 4: this memory was deleted for good; left out. K-1 has the same title: write "memory = K-1" to use it',
      'line 7: this contact was deleted for good; left out. C-1 has the same name: write "contact = C-1" to use it',
      "3 deleted for good in Acta: left out",
    ]) {
      expect(dry).toContain(`\n${line}\n`);
    }
    // The person's own spelling of it is theirs, not shown.
    expect(dry).not.toMatch(/docks|TIDE/);
    const adopted = await w.dry(outline.replace('epic "Docks"', "epic = E-1"));
    expect(adopted).toContain("1 topic");
    expect(adopted).toContain("\ncode ");
  });

  test("many of them stay inside the answer, and give their code", async () => {
    const w = ownWorld();
    const outline = Array.from(
      { length: 40 },
      (_, n) => `epic "Epic number ${n}" [e:${n}]\n  topic "Topic ${n}" [t:${n}]\n`,
    );
    await w.fill(outline.join(""));
    for (let n = 1; n <= 40; n++) {
      w.purge({ kind: "epic", id: n });
      createEpic(w.store, { projectId: w.project, title: `Epic number ${n - 1}` }, "human");
    }
    const dry = await w.dry(`${outline.join("")}topic "New"\n`);
    expect(dry).toContain("\n+");
    expect(dry).toContain("\ncode ");
  });
});
