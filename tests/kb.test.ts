import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../src/core/api.ts";
import { connect, DB_FILE } from "../src/core/db.ts";
import { Key, MemoryKeyStore } from "../src/core/keys.ts";
import type { KbKind, Owner, RecordKind } from "../src/core/model.ts";
import { MIGRATIONS } from "../src/core/schema.ts";
import * as kb from "../src/core/store/kb.ts";
import { addSources, type KbSource, links } from "../src/core/store/kb-links.ts";
import { log, logSince, QUALITY_LOG_DAYS, qualityReport } from "../src/core/store/kb-log.ts";
import * as pairs from "../src/core/store/kb-pairs.ts";
import * as states from "../src/core/store/kb-states.ts";
import * as records from "../src/core/store/records.ts";
import type { Store } from "../src/core/store/store.ts";
import { MS_PER_DAY } from "../src/core/time.ts";
import { openStore, tempDir } from "./helpers.ts";

const START = new Date(2026, 11, 1, 10).getTime();
let store: Store;
let project: Owner;
let epic: Owner;
let topic: Owner;
/** Another topic of the same epic. */
let sibling: Owner;

beforeEach(() => {
  vi.useFakeTimers({ now: START, toFake: ["Date"] });
  store = openStore();
  const projectId = records.createProject(store, { title: "Alexandre's app" }, "human");
  const epicId = records.createEpic(store, { projectId, title: "Storage" }, "human");
  const add = (title: string): Owner => ({
    level: "topic",
    id: records.createTopic(store, { projectId, epicId, title, status: "active" }, "human"),
  });
  project = { level: "project", id: projectId };
  epic = { level: "epic", id: epicId };
  topic = add("Encryption");
  sibling = add("Backups");
});
afterEach(() => vi.useRealTimers());

const later = (ms = 1000) => vi.setSystemTime(Date.now() + ms);
const memory = (owner: Owner, title: string, summary = `About ${title}`, body = "Text"): kb.NewKb => ({
  owner,
  kind: "memory",
  title,
  summary,
  body,
});
const add = (owner: Owner, title: string, summary?: string, body?: string) =>
  kb.create(store, memory(owner, title, summary, body), "claude");
const keychain = (owner: Owner) =>
  add(owner, "Keychain entry name", "The key is stored under acta.db", "The keychain entry is named acta.db.");
const body = (text: string): kb.KbPatch => ({ edit: { type: "body", text } });
const entry = (id: number) => kb.entry(store, id);
const state = (id: number) => [entry(id).state, entry(id).supersededBy];
const changes = (id: number) => kb.history(store, id).items.map((r) => r.change);
const scopeIds = (owner: Owner, filter?: kb.KbFilter) => kb.scope(store, owner, filter).items.map((k) => k.id);
const sql = (text: string, ...params: (string | number)[]) => store.write(() => store.run(text, ...params));
const setVerified = (id: number, at: number) => sql("UPDATE kb_entries SET verified_at = ? WHERE id = ?", at, id);
function folder(name = "repo"): number {
  return sql(
    `INSERT INTO folders (uuid, project_id, path, position, created_at, updated_at, updated_by)
     VALUES (?, ?, ?, 0, 1, 1, 'human')`,
    name,
    project.id,
    `/home/alexandre/${name}`,
  ).id;
}
const trash = (table: string, id: number) =>
  sql(`UPDATE ${table} SET deleted_at = 1, deleted_by = 'human' WHERE id = ?`, id);

describe("entries", () => {
  it("keep every revision, edit by section and refuse a stale write", () => {
    const id = kb.create(
      store,
      { ...memory(project, "Architecture", "How it fits", "# Crates\nThree.\n# Data flow\nDown.\n"), kind: "document" },
      "human",
    );
    const section = { type: "replace_section", section: "1", text: "Four." } as const;
    expect(kb.update(store, id, { expectedRev: 1, edit: section }, "claude")).toBe(2);
    expect(entry(id).body).toBe("# Crates\n\nFour.\n\n# Data flow\nDown.\n");
    expect(() => kb.update(store, id, { expectedRev: 1, ...body("lost") }, "claude")).toThrow(
      expect.objectContaining({ code: "stale_revision", data: { current: 2 } }),
    );
    kb.update(store, id, { edit: { type: "append_section", heading: "Open questions", text: "None." } }, "human");
    expect(kb.history(store, id).items.map((r) => [r.rev, r.change, r.section, r.author])).toEqual([
      [3, "appended_section", "Open questions", "human"],
      [2, "replaced_section", "Crates", "claude"],
      [1, "created", null, "human"],
    ]);
    expect(kb.history(store, id, { offset: 1, limit: 1 })).toMatchObject({ total: 3, offset: 1, items: [{ rev: 2 }] });
    expect(kb.restoreRevision(store, id, 1, "human")).toBe(4);
    expect(entry(id)).toMatchObject({ rev: 4, body: kb.revision(store, id, 1).body });
    // The same text again is no revision.
    expect(kb.update(store, id, { expectedRev: 4 }, "human")).toBe(4);
    expect(() => kb.update(store, id, { edit: { ...section, section: "7" } }, "human")).toThrow("section 7 of K-1");
    expect(() => kb.revision(store, id, 9)).toThrow("K-1 rev 9 not found");
  });

  it("need a title, a summary, a kind and an owner that is there", () => {
    expect(() => add(project, " ")).toThrow("title must not be empty");
    expect(() => add(project, "x", " ")).toThrow("summary must not be empty");
    expect(() => kb.create(store, { ...memory(project, "x"), kind: "note" as KbKind }, "human")).toThrow("document");
    expect(() => add({ level: "topic", id: 99 }, "x")).toThrow("T-99 not found");
    expect(() => add({ level: "planet" as "topic", id: 1 }, "x")).toThrow("a project, an epic or a topic");
    trash("kb_entries", add(project, "Gone"));
    expect(() => entry(1)).toThrow("K-1 not found");
  });

  it("number a revision above every one kept", () => {
    const id = add(project, "Fact");
    // What a merge import may bring.
    sql(
      `INSERT INTO kb_revisions (uuid, entry_id, rev, title, summary, body, author, change, created_at)
       VALUES ('remote', ?, 7, 'Fact', 'x', 'remote', 'human', 'from the future', 1)`,
      id,
    );
    expect(kb.update(store, id, body("after"), "human")).toBe(8);
    expect(kb.revision(store, id, 7).change).toBe("unknown");
  });

  it("are listed up from an agent's place and down from a person's", () => {
    const at = (owner: Owner, kind: KbKind, author: "human" | "claude") => {
      later();
      return kb.create(store, { ...memory(owner, `At ${owner.level} ${owner.id}`), kind }, author);
    };
    const onProject = at(project, "document", "human");
    const onEpic = at(epic, "document", "human");
    const onTopic = at(topic, "memory", "claude");
    const onSibling = at(sibling, "memory", "claude");
    expect(scopeIds(topic)).toEqual([onTopic, onEpic, onProject]);
    expect(scopeIds(epic)).toEqual([onEpic, onProject]);
    expect(scopeIds(project)).toEqual([onProject]);
    const down = (owner: Owner, filter?: kb.KbFilter) => kb.rollup(store, owner, filter).items.map((k) => k.id);
    expect(down(epic)).toEqual([onSibling, onTopic, onEpic]);
    expect(down(topic)).toEqual([onTopic]);
    expect(down(project)).toHaveLength(4);
    expect(down(project, { kind: "memory", createdBy: "claude" })).toEqual([onSibling, onTopic]);
    expect(down(project, { level: "epic" })).toEqual([onEpic]);
    expect(down(project, { level: "project" })).toEqual([onProject]);
    expect(kb.rollup(store, project, {}, { limit: 1, offset: 1 })).toMatchObject({ total: 4, offset: 1 });
    expect(kb.counts(store, topic)).toEqual({ documents: 2, memories: 1, superseded: 0, retired: 0 });
    expect(records.projects(store)[0]?.knowledge).toBe(4);

    expect(kb.move(store, onTopic, epic, "human")).toBe(2);
    expect(entry(onTopic).owner).toEqual(epic);
    expect(kb.move(store, onTopic, epic, "human")).toBe(2);
    expect(kb.scope(store, sibling).total).toBe(4);
  });

  it("say when they come from a file, and rename a section", () => {
    const text = "# Old\nText\n";
    const id = kb.create(store, { ...memory(project, "Notes", "x", text), fromFile: true }, "human");
    kb.update(store, id, { edit: { type: "replace_section", section: "1", heading: "New", text: "Text" } }, "human");
    expect(entry(id).body).toBe("# New\n\nText\n");
    expect(kb.history(store, id).items.map((r) => [r.change, r.section])).toEqual([
      ["replaced_section", "New"],
      ["created_from_file", null],
    ]);
  });

  it("are searched in scope, live ones only", () => {
    const onProject = add(project, "Key store", "x", "The keychain holds the key.");
    const onTopic = add(topic, "Keychain entry name", "x", "acta.db");
    const elsewhere = add(sibling, "Keychain of the backups");
    const found = (owner: Owner, text: string, filter = {}) =>
      kb.search(store, owner, text, filter).items.map((hit) => hit.id);
    expect(found(topic, "keychain").sort()).toEqual([onProject, onTopic]);
    expect(found(sibling, "keychains").sort()).toEqual([onProject, elsewhere]);
    expect(kb.search(store, topic, "acta.db").items).toEqual([
      { id: onTopic, owner: topic, title: "Keychain entry name", snippet: "\u0002acta.db\u0003" },
    ]);
    expect(found(topic, "keychain", { kind: "document" })).toEqual([]);
    expect(found(topic, `" OR *`)).toEqual([]);
    expect(kb.search(store, topic, "keychain", {}, { limit: 1, offset: 1 })).toMatchObject({ total: 2, offset: 1 });
    states.retire(store, onTopic, "claude");
    trash("kb_entries", onProject);
    expect(found(topic, "keychain")).toEqual([]);
  });

  it("give the size of the body in bytes", () => {
    const id = add(project, "Accents", "x", "été");
    expect(kb.scope(store, project).items[0]?.size).toBe(5);
    expect(kb.history(store, id).items[0]?.size).toBe(5);
  });
});

describe("the verified date", () => {
  it("moves with the text only", () => {
    const id = add(project, "Keychain entry name");
    expect(entry(id)).toMatchObject({ verifiedAt: START, verifiedBy: "claude", createdAt: START });
    later();
    kb.update(store, id, { title: "Keychain entry", summary: "Its name", ...body("Text") }, "human");
    kb.move(store, id, epic, "human");
    expect(entry(id)).toMatchObject({ rev: 3, verifiedAt: START, updatedAt: START + 1000 });
    kb.update(store, id, body("acta.db"), "human");
    expect(entry(id)).toMatchObject({ verifiedAt: START + 1000, verifiedBy: "human" });
    later();
    kb.restoreRevision(store, id, 1, "claude");
    expect(entry(id)).toMatchObject({ verifiedAt: START + 2000, verifiedBy: "claude" });
  });

  it("is the last update for what an older Acta wrote", () => {
    const id = add(project, "Fact");
    sql("UPDATE kb_entries SET verified_at = NULL, verified_by = NULL WHERE id = ?", id);
    expect(entry(id)).toMatchObject({ verifiedAt: START, verifiedBy: "claude" });
  });

  it("is renewed by a verify of the revision read, which can be taken back", () => {
    const id = add(project, "Store layout");
    addSources(store, id, [{ type: "file", folderId: folder(), path: "src/kb.rs", blob: "aaaa" }], "claude");
    const link = links(store, id)[0]?.id as number;
    later();
    const from = { session: "session-1", branch: "feature/kb" };
    const blobs = [{ link, blob: "bbbb" }];
    expect(() => states.verify(store, id, "claude", { expectedRev: 7 })).toThrow("the current revision is 1");
    const trace = states.verify(store, id, "claude", { expectedRev: 1, blobs, from });
    expect(entry(id)).toMatchObject({ rev: 2, verifiedAt: START + 1000, body: "Text" });
    expect(kb.revision(store, id, 2)).toMatchObject({ change: "verified", ...from });
    expect(links(store, id)[0]?.blob).toBe("bbbb");
    expect(trace).toEqual({ id, rev: 2, verifiedAt: START, verifiedBy: "claude", blobs: [{ link, blob: "aaaa" }] });
    states.unverify(store, trace);
    expect(entry(id).verifiedAt).toBe(START);
    expect(links(store, id)[0]?.blob).toBe("aaaa");
    expect(changes(id)).toEqual(["verified", "created"]);
    kb.update(store, id, body("New"), "human");
    expect(() => states.unverify(store, trace)).toThrow("changed since");
  });
});

describe("the kind of an entry", () => {
  const document = (title: string, text = "Text") =>
    kb.create(store, { ...memory(topic, title, undefined, text), kind: "document" }, "claude");
  const why = (id: number) => states.kindRefusal(store, entry(id));

  it("changes alone, as a revision that vouches for nothing", () => {
    const id = add(topic, "WAL mode");
    setVerified(id, 1_000);
    const before = entry(id);
    later();
    expect(states.setKind(store, { id, kind: "document" }, "human")).toBe(2);
    expect(entry(id)).toEqual({
      ...before,
      ...{ kind: "document", rev: 2, updatedAt: START + 1000, updatedBy: "human" },
    });
    expect(changes(id)[0]).toBe("to_document");
    // The same kind again writes nothing.
    expect(states.setKind(store, { id, kind: "document" }, "human")).toBeNull();
    expect(entry(id).rev).toBe(2);
    states.setKind(store, { id, kind: "memory" }, "human");
    expect([entry(id).kind, changes(id)[0]]).toEqual(["memory", "to_memory"]);
    expect(() => states.setKind(store, { id, kind: "note" as KbKind }, "human")).toThrow("a document or a memory");
  });

  it("stays while the other cannot hold it, and says why", () => {
    const long = document("Guide", "é".repeat(801));
    expect(why(long)).toEqual({ why: "too_long", length: 801 });
    expect(() => states.setKind(store, { id: long, kind: "memory" }, "human")).toThrow("801 characters");
    expect(entry(long).rev).toBe(1);
    expect(why(document("Short guide", "é".repeat(800)))).toBeNull();

    const [a, b] = [add(topic, "One"), add(topic, "Two")];
    pairs.recordPair(store, a, b, "duplicate", 0.9, "claude");
    expect([why(a), why(b)]).toEqual([
      { why: "pair", id: b },
      { why: "pair", id: a },
    ]);
    expect(() => states.setKind(store, { id: b, kind: "document" }, "human")).toThrow(`the pair with K-${a}`);
    pairs.setPairState(store, a, b, "duplicate", "distinct", "human");
    expect(why(b)).toBeNull();

    const branch = add(topic, "On a branch");
    sql("UPDATE kb_entries SET context_branch = 'feature/kb' WHERE id = ?", branch);
    expect(why(branch)).toEqual({ why: "branch" });
    states.retire(store, a, "human");
    expect(() => states.setKind(store, { id: a, kind: "document" }, "human")).toThrow("make it live first");
  });

  it("puts documents first in a person's list, and in no agent's", () => {
    const old = document("Old guide");
    later();
    const recent = add(topic, "Recent");
    const ids = (filter: kb.KbFilter) => kb.rollup(store, topic, filter).items.map((one) => one.id);
    expect(ids({ documentsFirst: true })).toEqual([old, recent]);
    expect(ids({})).toEqual([recent, old]);
  });

  it("does not keep a merge from being taken back", () => {
    const [survivor, other] = [add(topic, "One"), add(topic, "Two")];
    const trace = states.merge(store, survivor, other, "human");
    states.setKind(store, { id: survivor, kind: "document" }, "human");
    // A document and a memory cannot be a pair again.
    expect(states.canUnmerge(store, trace)).toBe(false);
    states.setKind(store, { id: survivor, kind: "memory" }, "human");
    expect(states.canUnmerge(store, trace)).toBe(true);
  });

  it("keeps a replacement of its pair from being taken back", () => {
    const [successor, old] = [add(topic, "One"), add(topic, "Two")];
    pairs.recordPair(store, successor, old, "duplicate", 0.9, "claude");
    const [trace] = states.replaceWith(store, successor, [old], "human");
    if (!trace) throw new Error("nothing was replaced");
    states.setKind(store, { id: successor, kind: "document" }, "human");
    expect(() => states.revertState(store, trace, "human")).toThrow(`K-${successor} is now a document`);
    states.setKind(store, { id: successor, kind: "memory" }, "human");
    // In the trash, the successor does not stand in the way.
    sql("UPDATE kb_entries SET deleted_at = 1 WHERE id = ?", successor);
    states.revertState(store, trace, "human");
    expect(entry(old).state).toBe("live");
  });
});

describe("superseded and retired entries", () => {
  it("leave the scope, stay readable and come back", () => {
    const old = add(topic, "Tests run in parallel");
    const gone = add(project, "Old release script");
    const { id, rev, traces } = states.supersede(
      store,
      { create: memory(topic, "Tests run serially") },
      [old],
      "claude",
    );
    expect([rev, traces.length]).toEqual([1, 1]);
    expect(state(old)).toEqual(["superseded", id]);
    expect(kb.revision(store, old, 2)).toMatchObject({ change: "superseded", section: `K-${id}` });
    states.retire(store, gone, "human", { expectedRev: 1, reason: "  replaced by   the CI job " });
    expect(kb.revision(store, gone, 2)).toMatchObject({ change: "retired", section: "replaced by the CI job" });
    expect(scopeIds(topic)).toEqual([id]);
    expect(kb.counts(store, topic)).toEqual({ documents: 0, memories: 1, superseded: 1, retired: 1 });
    expect(records.projects(store)[0]?.knowledge).toBe(1);
    expect(kb.rollup(store, project, { states: "inactive" }).total).toBe(2);
    expect(kb.rollup(store, project, { states: "all" }).total).toBe(3);
    expect(() => states.verify(store, old, "claude")).toThrow(`K-${old} is superseded; make it live first`);
    expect(() => states.retire(store, id, "claude", { reason: "x".repeat(201) })).toThrow("201 chars");

    states.makeLive(store, old, "human");
    states.makeLive(store, gone, "human");
    expect(state(old)).toEqual(["live", null]);
    expect(changes(gone)[0]).toBe("made_live");
    expect(() => states.makeLive(store, gone, "human")).toThrow("already live");
    expect(scopeIds(topic)).toHaveLength(3);
  });

  it("may be superseded by an edit, which names its session on both", () => {
    const [survivor, old] = [add(topic, "One"), add(topic, "Two")];
    const from = { session: "s1", branch: "feature/kb" };
    const successor = { id: survivor, patch: { expectedRev: 1, ...body("Both") } };
    expect(states.supersede(store, successor, [old], "claude", from)).toMatchObject({ id: survivor, rev: 2 });
    expect(entry(survivor).body).toBe("Both");
    expect(kb.revision(store, survivor, 2)).toMatchObject(from);
    expect(kb.revision(store, old, 2)).toMatchObject({ change: "superseded", ...from });
    states.retire(store, survivor, "claude", { from });
    expect(kb.revision(store, survivor, 3)).toMatchObject({ change: "retired", ...from });
    expect(() => states.supersede(store, successor, [old], "claude", from)).toThrow("stale revision");
  });

  it("are refused as a whole when one cannot be superseded", () => {
    const [a, b] = [add(topic, "One"), add(topic, "Two")];
    const other = records.createProject(store, { title: "Other" }, "human");
    const far = add({ level: "project", id: other }, "Elsewhere");
    states.retire(store, b, "human");
    const attempt = (...olds: number[]) => states.supersede(store, { create: memory(topic, "New") }, olds, "claude");
    expect(() => attempt()).toThrow("1 to 3 entries");
    expect(() => attempt(1, 2, 3, 4)).toThrow("1 to 3 entries");
    expect(() => attempt(a, a)).toThrow("named twice");
    expect(() => attempt(a, b)).toThrow("already retired");
    expect(() => attempt(a, far)).toThrow("another project");
    expect(() => attempt(a, 99)).toThrow("K-99 not found");
    expect(() => states.replaceWith(store, a, [a], "human")).toThrow("cannot supersede itself");
    expect(() => states.replaceWith(store, b, [a], "human")).toThrow("make it live first");
    expect(scopeIds(topic)).toEqual([a]);
    expect(entry(a).rev).toBe(1);
  });

  it("have an undo for every change", () => {
    const id = add(project, "Store layout");
    const other = add(topic, "Store layout, older");
    const retired = states.retire(store, id, "human");
    states.revertState(store, retired, "human");
    expect(state(id)).toEqual(["live", null]);
    expect(() => states.revertState(store, retired, "human")).toThrow("changed since");

    pairs.recordPair(store, id, other, "conflict", 0.5, "claude");
    const { rev } = entry(id);
    const [trace] = states.replaceWith(store, id, [other], "human");
    expect(state(other)).toEqual(["superseded", id]);
    expect(pairs.pairsOf(store, id)[0]).toMatchObject({ state: "resolved", resolvedBy: "human" });
    expect(entry(id).rev).toBe(rev);
    states.revertState(store, trace as states.KbStateTrace, "human");
    expect(state(other)).toEqual(["live", null]);
    expect(pairs.pairsOf(store, id)[0]).toMatchObject({ state: "open", score: 0.5, resolvedBy: null });

    states.replaceWith(store, id, [other], "human");
    const live = states.makeLive(store, other, "human");
    states.revertState(store, live, "human");
    expect(state(other)).toEqual(["superseded", id]);
    expect(kb.history(store, other).items[0]).toMatchObject({ change: "superseded", section: `K-${id}` });
    // Its successor purged since: still superseded, by nobody.
    sql("UPDATE kb_entries SET superseded_by = NULL WHERE id = ?", other);
    states.revertState(store, states.makeLive(store, other, "human"), "human");
    expect(state(other)).toEqual(["superseded", null]);
  });
});

describe("a merge", () => {
  it("lives at the narrowest level of both, takes the sources and is taken back", () => {
    const survivor = add(topic, "Keychain entry", "Name of the entry", "acta.db\n");
    const other = add(sibling, "Keychain entry name", "The entry's name", "It is acta.db.");
    const named: KbSource = { type: "record", record: { kind: "topic", id: sibling.id } };
    addSources(store, other, [named, { type: "commit", commit: "9E92BA4" }], "claude");
    addSources(store, survivor, [named], "claude");
    pairs.recordPair(store, survivor, other, "duplicate", 0.8, "claude");
    later();
    const trace = states.merge(store, survivor, other, "human");
    expect(entry(survivor)).toMatchObject({ owner: epic, body: "acta.db\n\nIt is acta.db.", verifiedAt: START + 1000 });
    expect(kb.history(store, survivor).items[0]).toMatchObject({ change: "merged", section: `K-${other}` });
    expect(state(other)).toEqual(["superseded", survivor]);
    expect(links(store, survivor).map((l) => l.text)).toEqual([null, "9e92ba4"]);
    expect(links(store, other)).toHaveLength(2);
    expect(pairs.pairsOf(store, survivor)[0]?.state).toBe("resolved");

    states.unmerge(store, trace, "human");
    expect(entry(survivor)).toMatchObject({ owner: topic, body: "acta.db\n", verifiedAt: START, verifiedBy: "claude" });
    expect(state(other)).toEqual(["live", null]);
    expect(links(store, survivor)).toHaveLength(1);
    expect(pairs.pairsOf(store, survivor)[0]?.state).toBe("open");
  });

  it("goes to the project when the epics differ, and keeps the only text there is", () => {
    const [a, b] = [add(project, "Release script", "x", "Run it."), add(topic, "Release script steps", "x", "\n")];
    states.merge(store, b, a, "human");
    expect(entry(b)).toMatchObject({ owner: project, body: "Run it." });
  });

  it("is refused between entries that do not go together", () => {
    const a = add(project, "One");
    const doc = kb.create(store, { ...memory(project, "Doc"), kind: "document" }, "human");
    const far = add({ level: "project", id: records.createProject(store, { title: "Other" }, "human") }, "Far");
    expect(() => states.merge(store, a, a, "human")).toThrow("into itself");
    expect(() => states.merge(store, a, doc, "human")).toThrow(`K-${doc} is a document and K-${a} a memory`);
    expect(() => states.merge(store, a, far, "human")).toThrow("another project");
    states.retire(store, a, "human");
    expect(() => states.merge(store, a, doc, "human")).toThrow("make it live first");
  });

  it("can be tidied by the human for a while, and by nobody else", () => {
    const pair = () => [add(topic, "One", "x", "acta.db"), add(sibling, "Two", "x", "It is acta.db.")] as const;
    const merged = (tidy: (id: number) => void) => {
      const [a, b] = pair();
      const trace = states.merge(store, a, b, "human");
      tidy(a);
      return { a, b, trace };
    };
    const tidied = merged((id) => {
      for (const text of ["acta.db (both said so).", "The entry is acta.db."])
        kb.update(store, id, body(text), "human");
    });
    expect(states.canUnmerge(store, tidied.trace)).toBe(true);
    states.unmerge(store, tidied.trace, "human");
    expect(entry(tidied.a).body).toBe("acta.db");
    expect(entry(tidied.b).state).toBe("live");

    for (const tidy of [
      (id: number) => kb.update(store, id, body("The agent's text."), "claude"),
      (id: number) => states.verify(store, id, "human"),
      (id: number) => {
        later(states.UNMERGE_WINDOW_MS + 1);
        kb.update(store, id, body("Too late."), "human");
      },
    ]) {
      const { trace } = merged(tidy);
      expect(states.canUnmerge(store, trace)).toBe(false);
      expect(() => states.unmerge(store, trace, "human")).toThrow("changed since the merge");
    }
    const revived = merged(() => {});
    states.makeLive(store, revived.b, "human");
    expect(() => states.unmerge(store, revived.trace, "human")).toThrow("no longer merged into");
  });

  it("taken back leaves the entry where it is when its topic went to the trash", () => {
    const [a, b] = [add(topic, "One"), add(sibling, "Two")];
    const trace = states.merge(store, a, b, "human");
    trash("topics", topic.id);
    states.unmerge(store, trace, "human");
    expect(entry(a).owner).toEqual(epic);
    expect(entry(b).state).toBe("live");
  });
});

describe("sources and context", () => {
  it("are checked, kept once, and one folder becomes the context", () => {
    const folderId = folder();
    const record = { kind: "topic", id: topic.id } as const;
    const context: kb.KbContext = {
      session: "abc",
      branch: "feature/kb",
      topicId: topic.id,
      sources: [
        { type: "file", folderId, path: "src\\store\\kb.rs", blob: "0123abcd" },
        { type: "record", record },
      ],
    };
    const id = kb.create(store, memory(topic, "Store layout"), "claude", context);
    expect(entry(id)).toMatchObject({
      contextFolderId: folderId,
      contextBranch: null,
      createdSession: "abc",
      createdTopicId: topic.id,
    });
    expect(kb.revision(store, id, 1)).toMatchObject({ session: "abc", branch: "feature/kb" });
    expect(links(store, id)).toMatchObject([
      { kind: "file", text: "src/store/kb.rs", record: null, folderId, blob: "0123abcd" },
      { kind: "topic", text: null, record, folderId: null },
    ]);
    expect(addSources(store, id, context.sources ?? [], "claude")).toEqual([]);
    const file = (path: string): KbSource => ({ type: "file", folderId, path });
    const record99 = (kind: RecordKind): KbSource => ({ type: "record", record: { kind, id: 99 } });
    for (const [bad, message] of [
      [{ type: "commit", commit: "xyz" }, "7 to 40 hex"],
      [record99("project"), "P-99 cannot be a source"],
      [record99("topic"), "T-99 not found"],
      [file("../secret"), "relative"],
      [file("C:/x"), "relative"],
      [file("/etc"), "relative"],
      [file(" "), "1 to 300"],
      [file("x".repeat(301)), "1 to 300"],
      [{ type: "file", folderId: 99, path: "x" }, "F-99 not found"],
    ] satisfies [KbSource, string][]) {
      expect(() => addSources(store, id, [{ type: "commit", commit: "1234567" }, bad], "claude")).toThrow(message);
    }
    expect(links(store, id)).toHaveLength(2);
    // Named again by an edit, without a new text.
    const again: kb.KbContext = { sources: [file("src/kb.rs")], replaceSources: true };
    expect(kb.update(store, id, {}, "claude", again)).toBe(1);
    expect(links(store, id).map((l) => l.text)).toEqual(["src/kb.rs"]);
  });

  it("in two folders give no context, and a blob is set on the entry's own files only", () => {
    const file = (folderId: number): KbSource => ({ type: "file", folderId, path: "x.ts", blob: "aaaa" });
    const [one, two] = [folder("one"), folder("two")];
    const id = kb.create(store, memory(topic, "Two"), "claude", { sources: [file(one), file(two)] });
    expect(entry(id).contextFolderId).toBeNull();
    const other = add(topic, "Other");
    const link = links(store, id)[0]?.id as number;
    expect(states.verify(store, other, "claude", { blobs: [{ link, blob: "bbbb" }] }).blobs).toEqual([]);
    expect(links(store, id)[0]?.blob).toBe("aaaa");
  });

  it("show a record this database does not have as missing", () => {
    const id = add(topic, "Fact");
    sql(
      `INSERT INTO kb_links (uuid, entry_id, kind, target_uuid, created_at, created_by)
       VALUES ('l', ?, 'note', 'elsewhere', 1, 'claude')`,
      id,
    );
    expect(links(store, id)).toMatchObject([{ kind: "note", record: null, text: null }]);
  });

  it("hide the memories of other branches, and rank by place", () => {
    const folderId = folder();
    const on = (title: string, context: kb.KbContext) => kb.create(store, memory(topic, title), "claude", context);
    const branch = on("Schema at 7 here", { contextFolderId: folderId, contextBranch: "feature/kb" });
    const here = on("In this folder", { contextFolderId: folderId });
    later();
    const anywhere = add(topic, "Anywhere");
    const from = (at: string | null, folder: number | null = folderId) => ({ place: { folderId: folder, branch: at } });
    expect(scopeIds(topic, from("feature/kb"))).toEqual([branch, here, anywhere]);
    expect(scopeIds(topic, from("main"))).toEqual([here, anywhere]);
    expect(scopeIds(topic, from("feature/kb", null))).toEqual([anywhere, here]);
    // The last verified first, whatever was updated since.
    kb.update(store, here, { title: "In this folder still" }, "claude");
    expect(scopeIds(topic, from("main", null))).toEqual([anywhere, here]);
    const hidden = (place: kb.KbPlace) => kb.otherBranches(store, topic, place);
    expect(hidden({ folderId, branch: "main" })).toBe(1);
    expect(hidden({ folderId, branch: "feature/kb" })).toBe(0);
    expect(hidden({ folderId: null, branch: null })).toBe(1);
    expect(() => on("No folder", { contextBranch: "feature/x" })).toThrow("needs its folder");
    expect(() => on("Trashed", { contextFolderId: 99 })).toThrow("F-99 not found");

    const trace = states.clearBranch(store, branch, "human");
    expect(scopeIds(topic, from("main"))).toContain(branch);
    expect(entry(branch)).toMatchObject({ contextBranch: null, contextFolderId: folderId });
    expect(kb.history(store, branch).items[0]).toMatchObject({ change: "moved", section: "all branches" });
    expect(() => states.clearBranch(store, branch, "human")).toThrow("not a branch memory");
    states.restoreBranch(store, trace, "human");
    expect(entry(branch).contextBranch).toBe("feature/kb");
    const cleared = states.clearBranch(store, branch, "human");
    sql("UPDATE kb_entries SET context_folder_id = NULL WHERE id = ?", branch);
    expect(() => states.restoreBranch(store, cleared, "human")).toThrow("has no folder");
  });
});

describe("the checker", () => {
  const parallel = (owner: Owner) =>
    add(owner, "Store tests in parallel", "The store tests run in parallel", "npm test runs them in parallel.");
  const never = {
    title: "Store tests in parallel",
    summary: "Never run the store tests in parallel",
    body: "They share a key store.",
  };

  it("compares with what is above and below, most telling first", () => {
    const onProject = parallel(project);
    const onTopic = keychain(topic);
    const elsewhere = keychain(sibling);
    const draft = entry(onTopic);
    const seen = (owner: Owner) => pairs.candidates(store, owner, draft).map((c) => c.id);
    // Best match first: the last one only shares the word "store".
    expect(seen(epic)).toEqual([onTopic, elsewhere, onProject]);
    expect(seen(project)).toEqual([onTopic, elsewhere, onProject]);
    expect(seen(topic)).toEqual([onTopic, onProject]);
    expect(pairs.check(store, topic, draft)).toMatchObject([
      { verdict: "same", candidate: { id: onTopic, owner: topic } },
    ]);
    expect(pairs.check(store, topic, draft, onTopic)).toEqual([]);

    expect(pairs.check(store, topic, never)).toMatchObject([{ verdict: "conflict", candidate: { id: onProject } }]);
    // Kept apart from this entry, it is not found again for it.
    pairs.setPairState(store, onTopic, onProject, "conflict", "distinct", "claude");
    expect(pairs.check(store, topic, never, onTopic)).toEqual([]);
    expect(pairs.check(store, topic, { title: "the", summary: "a", body: "" })).toEqual([]);
  });

  it("does not compare with documents, nor with what is retired or in the trash", () => {
    const [retired, trashed] = [keychain(topic), keychain(topic)];
    const document = kb.create(store, { ...entry(retired), kind: "document" }, "human");
    states.retire(store, retired, "human");
    trash("kb_entries", trashed);
    expect(pairs.check(store, topic, entry(document))).toEqual([]);
  });

  it("takes twenty candidates at most", () => {
    for (let i = 0; i < 25; i++) add(topic, `Keychain ${i}`);
    expect(pairs.candidates(store, topic, memory(topic, "Keychain"))).toHaveLength(20);
  });

  it("opens no pair for a document or an entry that is not live", () => {
    keychain(topic);
    const document = kb.create(store, { ...entry(1), kind: "document" }, "human");
    const retired = keychain(topic);
    states.retire(store, retired, "human");
    for (const id of [document, retired]) {
      pairs.recheck(store, id, "human");
      expect(pairs.pairsOf(store, id)).toEqual([]);
    }
  });

  it("keeps a pair apart once it was decided", () => {
    const [a, b] = [add(project, "One"), add(project, "Two")];
    const record = (score: number) => pairs.recordPair(store, b, a, "conflict", score, "claude");
    expect(record(0.5)).toBe("open");
    pairs.setPairState(store, a, b, "conflict", "distinct", "human");
    expect(record(0.6)).toBe("distinct");
    expect(pairs.pairsOf(store, b)).toMatchObject([{ a, b, score: 0.5, state: "distinct", resolvedBy: "human" }]);
    expect(() => pairs.recordPair(store, a, a, "conflict", 1, "claude")).toThrow("two entries");
    expect(() => pairs.recordPair(store, a, 99, "conflict", 1, "claude")).toThrow("K-99 not found");
  });

  it("opens and settles pairs as the human edits", () => {
    const theirs = parallel(project);
    const mine = api["kb.create"](store, { ...memory(topic, ""), ...never });
    const open = () => pairs.pairsOf(store, mine).filter((p) => p.state === "open");
    expect(open()).toMatchObject([{ a: theirs, b: mine, kind: "conflict" }]);
    const patch: kb.KbPatch = {
      title: "Keychain entry name",
      summary: "Alexandre's key lives in the keychain",
      ...body("The keychain entry is named acta.db."),
    };
    api["kb.update"](store, { id: mine, patch });
    expect(open()).toEqual([]);
    api["kb.restoreRevision"](store, { id: mine, rev: 1 });
    expect(open()).toHaveLength(1);
    // Moved out of sight of the other, which is on a topic now.
    kb.move(store, theirs, sibling, "human");
    api["kb.move"](store, { id: mine, owner: topic });
    expect(open()).toEqual([]);
  });

  it("does not stop a save when the other side of a pair is in the trash", () => {
    const theirs = parallel(project);
    const mine = api["kb.create"](store, { ...memory(topic, ""), ...never });
    trash("kb_entries", theirs);
    api["kb.update"](store, { id: mine, patch: body("Something else.") });
    // It could not be compared, so the pair waits as it was (ADR 0020, As built) and shows nowhere.
    expect(pairs.pairsOf(store, mine)[0]?.state).toBe("open");
    expect(pairs.flags(store, [mine])).toEqual({});
  });

  it("scans a project by pages and changes no entry", () => {
    const [a, b] = [keychain(topic), keychain(project)];
    add(sibling, "Backups run nightly");
    const scan = (limit?: number) => {
      const found = new Set<string>();
      let pages = 0;
      for (let next: number | null = 0; next !== null; pages++) {
        const page: pairs.ScanPage = pairs.scanDuplicates(store, project.id, "human", next, limit);
        for (const pair of page.pairs) found.add(pair.join());
        next = page.next;
      }
      return { pages, found: [...found] };
    };
    expect(scan(1)).toEqual({ pages: 3, found: [`${a},${b}`] });
    expect(scan()).toEqual({ pages: 1, found: [`${a},${b}`] });
    expect(entry(a).rev).toBe(1);
    expect(pairs.pairsOf(store, a)).toMatchObject([{ kind: "duplicate", state: "open" }]);
    pairs.setPairState(store, a, b, "duplicate", "distinct", "human");
    expect(scan().found).toEqual([]);
  });
});

describe("flags", () => {
  it("tell the age, a closed topic, open pairs and a removed folder", () => {
    const folderId = folder();
    const old = kb.create(store, memory(topic, "Old one"), "claude", { contextFolderId: folderId });
    const [twin, gone, fresh] = [add(topic, "Twin"), add(topic, "Gone twin"), add(project, "Fresh")];
    setVerified(old, new Date(2026, 6, 14, 23, 59).getTime());
    pairs.recordPair(store, old, twin, "duplicate", 0.8, "claude");
    pairs.recordPair(store, old, gone, "conflict", 0.5, "claude");
    states.retire(store, gone, "claude");
    records.updateTopic(store, topic.id, { status: "done" }, "human");
    trash("folders", folderId);
    expect(pairs.flags(store, [old, fresh, 99])).toEqual({
      [old]: [
        { kind: "duplicate", id: twin },
        { kind: "folder_removed" },
        { kind: "topic_closed", status: "done" },
        { kind: "old", days: 140 },
      ],
    });
  });
});

describe("the quality log", () => {
  it("is pruned as it is written", () => {
    log(store, { event: "conflict_warning", entryId: 1, otherId: 2, session: "s1" }, "claude");
    later(QUALITY_LOG_DAYS * MS_PER_DAY);
    log(store, { event: "kept_both" }, "claude");
    expect(logSince(store, 0).map((r) => r.event)).toEqual(["conflict_warning", "kept_both"]);
    later();
    log(store, { event: "stale_refused", entryId: 1 }, "claude");
    sql("INSERT INTO kb_quality_log (at, event, author) VALUES (?, 'newer', 'claude')", Date.now());
    expect(logSince(store, 0).map((r) => [r.event, r.entryId, r.session])).toEqual([
      ["kept_both", null, null],
      ["stale_refused", 1, null],
      ["unknown", null, null],
    ]);
  });

  it("gives the figures of one project", () => {
    const from = { session: "s1" };
    const create = (title: string) => kb.create(store, memory(project, title), "claude", from);
    const [a, b, c, d] = [create("One"), create("Two"), create("Three"), create("Four")];
    const far = add({ level: "project", id: records.createProject(store, { title: "Other" }, "human") }, "Far");
    later();
    log(store, { event: "duplicate_warning", entryId: far }, "claude");
    log(store, { event: "duplicate_warning", otherId: a, session: "s1" }, "claude");
    log(store, { event: "kept_both", entryId: b, otherId: a, session: "s1" }, "claude");
    for (const entryId of [a, b]) log(store, { event: "flagged_read", entryId, session: "s1" }, "claude");
    log(store, { event: "stale_refused", entryId: a, session: "s1" }, "claude");
    log(store, { event: "stale_refused", entryId: b, session: "s1" }, "claude");
    states.verify(store, a, "claude", { from });
    later(11 * 60_000);
    kb.update(store, b, body("Late"), "claude", from);
    kb.update(store, a, body("Corrected"), "human");
    kb.move(store, a, topic, "human");
    pairs.recordPair(store, a, b, "duplicate", 0.8, "claude");
    states.replaceWith(store, a, [b], "human");
    states.replaceWith(store, a, [c], "human");
    trash("kb_entries", d);
    sql("UPDATE kb_entries SET deleted_at = ? WHERE id = ?", Date.now(), d);
    expect(qualityReport(store, project.id, START)).toEqual({
      liveMemories: 1,
      unflagged: 1,
      flags: { old: 0, topic_closed: 0, conflict: 0, duplicate: 0, folder_removed: 0 },
      claudeWrites: 5,
      humanCorrections: 5,
      humanMerges: 2,
      missed: 1,
      warnings: 1,
      keptBoth: 1,
      verifies: 1,
      sessions: 1,
      flaggedReads: 2,
      flaggedActed: 2,
      staleRefused: 2,
      staleRecovered: 1,
      autoMerged: 0,
    });
    expect(qualityReport(store, project.id, Date.now() + 1)).toMatchObject({ claudeWrites: 0, liveMemories: 1 });
  });
});

describe("what the page sends", () => {
  it("is refused when it is stale, or no text", () => {
    const id = add(project, "Fact");
    expect(() => api["kb.verify"](store, { id, expectedRev: 7 })).toThrow("stale revision");
    expect(() => api["kb.retire"](store, { id, expectedRev: 7 })).toThrow("stale revision");
    expect(() => api["kb.update"](store, { id, patch: body(5 as unknown as string) })).toThrow("the text is missing");
    const { body: _, ...rest } = memory(project, "x");
    expect(() => api["kb.create"](store, rest as kb.NewKb)).toThrow("the text is missing");
    expect(kb.scope(store, project, { states: "constructor" as "all" }).total).toBe(0);
    expect(kb.scope(store, project, { level: "constructor" as "epic" }).total).toBe(0);
  });

  it("cannot pass for a session, nor put back what was never there", () => {
    const [id, other] = [add(project, "One"), add(project, "Two")];
    const extra = { id, from: { session: "s1" } };
    const verified = api["kb.verify"](store, extra);
    expect(kb.revision(store, id, 2).session).toBeNull();
    const nobody = "mallory" as "human";
    expect(() => api["kb.unverify"](store, { ...verified, verifiedBy: nobody })).toThrow("unknown author");
    const retired = api["kb.retire"](store, { id });
    const far: Owner = { level: "project", id: records.createProject(store, { title: "Other" }, "human") };
    for (const supersededBy of [id, add(far, "Far"), 99]) {
      expect(() => api["kb.revertState"](store, { ...retired, state: "superseded", supersededBy })).toThrow(
        "successor",
      );
    }
    api["kb.revertState"](store, retired);

    pairs.recordPair(store, id, other, "duplicate", 0.8, "claude");
    const merged = api["kb.merge"](store, { survivor: id, other });
    const forged = merged.pairs.map((pair) => ({ ...pair, createdBy: nobody }));
    expect(() => api["kb.unmerge"](store, { ...merged, pairs: forged })).toThrow("unknown author");
    api["kb.unmerge"](store, { ...merged, owner: far });
    expect(entry(id).owner).toEqual(project);
  });
});

it("takes the last update for the verified date of what Acta 0.6 wrote", () => {
  const dir = tempDir();
  const keys = new MemoryKeyStore();
  keys.key = Key.generate();
  const db = connect(path.join(dir, DB_FILE), keys.key, { create: true });
  for (const step of MIGRATIONS.slice(0, 6)) db.exec(step);
  db.pragma("user_version = 6");
  db.exec(`INSERT INTO projects (uuid, title, position, created_at, updated_at, updated_by)
             VALUES ('p', 'Old', 0, 1, 1, 'human');
           INSERT INTO kb_entries (uuid, project_id, kind, title, summary, body, rev, created_by, created_at,
                                   updated_at, updated_by)
             VALUES ('k', 1, 'memory', 'Fact', 'x', 'y', 1, 'claude', 500, 1000, 'human')`);
  db.close();
  const upgraded = openStore(dir, keys);
  expect(kb.entry(upgraded, 1)).toMatchObject({ verifiedAt: 1000, verifiedBy: "human", state: "live" });
});
