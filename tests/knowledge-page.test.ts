import { describe, expect, it } from "vitest";
import { commands, queries } from "../src/core/api.ts";
import { kbAround } from "../src/core/kb-around.ts";
import type { KbEntry, KbRevisionSummary, KbSummary, Owner, ProjectTree } from "../src/core/model.ts";
import { mergeOver } from "../src/core/sections.ts";
import { entry, revision, update } from "../src/core/store/kb.ts";
import type { KbSource } from "../src/core/store/kb-links.ts";
import { findRows, kbRows, reading, saveText } from "../src/core/store/kb-page.ts";
import { log } from "../src/core/store/timeline.ts";
import { applyStep } from "../src/core/undo.ts";
import {
  changeText,
  draftAsNote,
  draftOf,
  excerptRuns,
  groupsOf,
  keepListed,
  kindRefusalText,
  lineDiff,
  mergeOf,
  middleOut,
  moveTargets,
  NO_FILTERS,
  noticeOf,
  provenanceOf,
  type Reason,
  readDraft,
  reasonsOf,
  reasonText,
  restorable,
  sessionTopic,
  sharesScope,
  toCheck,
} from "../src/renderer/knowledge/model.ts";
import { kbMove, kbPairChange, kbTextChange } from "../src/renderer/steps.ts";
import { translator } from "../src/shared/i18n/index.ts";
import { TestRepo } from "./git/repo.ts";
import { levels, openStore } from "./helpers.ts";

const [en, fr] = [translator("en"), translator("fr")];
const TOPIC: Owner = { level: "topic", id: 3 };

const memory = (over: Partial<KbEntry> = {}): KbEntry => ({
  ...{ id: 11, kind: "memory", owner: TOPIC, projectId: 1, title: "Shell detection" },
  ...{ summary: "Use COMSPEC on Windows", body: "COMSPEC names cmd.exe.", rev: 1, uuid: "" },
  ...{ createdBy: "claude", createdAt: 1_000, updatedAt: 1_000, updatedBy: "claude", deletedAt: null },
  ...{ deletedBy: null, verifiedAt: 1_000, verifiedBy: "claude", state: "live", supersededBy: null },
  ...{ contextBranch: null, contextFolderId: null, createdSession: null, createdTopicId: null },
  ...over,
});
const revOf = (rev: number, change: KbRevisionSummary["change"], over: Partial<KbRevisionSummary> = {}) => ({
  ...{ rev, change, author: "claude" as const, section: null, size: 0, createdAt: 1_000, session: null, branch: null },
  ...over,
});

describe("reasons to check", () => {
  it("follow the table, with the files of one kind on one line", () => {
    const found = reasonsOf([
      { kind: "old", days: 140 },
      { kind: "file_changed", detail: "crates/a/src/kb.rs" },
      { kind: "duplicate", id: 4 },
      { kind: "file_changed", detail: "crates/a/src/b.rs" },
      { kind: "branch_gone", detail: "feature/kb" },
      { kind: "file_gone", detail: "src/gone.rs" },
      { kind: "conflict", id: 9 },
    ]);
    expect(found.map((reason) => reasonText(en, reason))).toEqual([
      "May contradict K-9",
      "gone.rs was deleted or moved",
      "Branch feature/kb no longer exists",
      "kb.rs and 1 more file changed since they were checked",
      "Possible duplicate of K-4",
      "Not checked for 140 days",
    ]);
    expect(reasonText(fr, { kind: "old", days: 140 })).toBe("Non vérifiée depuis 140 jours");
    expect(reasonText(en, { kind: "topic_closed", status: "dropped" })).toBe("Its topic was dropped");
  });

  it("let the older entry survive a merge, and the label says which way", () => {
    expect(mergeOf(en, 11, 4)).toEqual({ survivor: 4, other: 11, label: "Merge into K-4" });
    expect(mergeOf(en, 4, 11)).toEqual({ survivor: 4, other: 11, label: "Merge K-11 into this" });
    expect(mergeOf(fr, 11, 4).label).toBe("Fusionner dans K-4");
  });

  it("make one notice, the first that applies", () => {
    const epic: Owner = { level: "epic", id: 2 };
    const notice = (reasons: Reason[], above: Owner | null = null) => noticeOf(memory(), [], reasons, above);
    expect(notice([])).toBeNull();
    const [conflict, duplicate] = [{ kind: "conflict", id: 9 } as const, { kind: "duplicate", id: 4 } as const];
    expect(notice([conflict, duplicate])).toEqual(conflict);
    expect(notice([{ kind: "file_changed", file: "a.rs", more: 0 }, duplicate])).toEqual(duplicate);
    const closed: Reason = { kind: "topic_closed", status: "done" };
    expect(notice([closed], epic)).toMatchObject({ kind: "reasons", action: "move_up" });
    expect(notice([closed, { kind: "old", days: 95 }], epic)).toMatchObject({ action: "verify" });
    expect(notice([{ kind: "branch_merged", branch: "feature/kb" }])).toMatchObject({ action: "retire" });

    const superseded = memory({ state: "superseded", supersededBy: 21 });
    const history = [revOf(3, "superseded", { createdAt: 5_000 }), revOf(2, "edited", { createdAt: 2_000 })];
    expect(noticeOf(superseded, history, [conflict], null)).toEqual({ kind: "superseded", by: 21, at: 5_000 });
    const retired = revOf(3, "retired", { createdAt: 6_000, section: "The store moved to schema 7." });
    expect(noticeOf(memory({ state: "retired" }), [retired], [], null)).toEqual({
      ...{ kind: "retired", by: "claude", at: 6_000, reason: "The store moved to schema 7." },
    });
  });
});

describe("the list", () => {
  const row = (id: number, over: Partial<KbSummary> = {}): KbSummary => ({
    ...{ id, kind: "memory", owner: TOPIC, title: `K${id}`, summary: "", rev: 1, size: 10, createdBy: "claude" },
    ...{ updatedAt: id, updatedBy: "claude", verifiedAt: id, state: "live" },
    ...over,
  });

  it("orders what is to check by reason, then the longest unchecked", () => {
    const entries = [
      row(1, { verifiedAt: 300 }),
      row(2, { verifiedAt: 100 }),
      row(3, { verifiedAt: 900 }),
      row(4),
      row(5),
    ];
    const reasons = new Map<number, Reason[]>([
      [1, [{ kind: "old", days: 100 }]],
      [2, [{ kind: "old", days: 200 }]],
      [3, [{ kind: "conflict", id: 1 }]],
      [4, [{ kind: "duplicate", id: 5 }]],
      [5, []],
    ]);
    expect(toCheck(entries, reasons).map(({ id }) => id)).toEqual([3, 4, 2, 1]);
  });

  it("keeps its rows under the reader", () => {
    expect(keepListed([3, 4, 2, 1], [3, 7, 1])).toEqual([3, 7, 4, 2, 1]);
    expect(keepListed([], [8, 9])).toEqual([8, 9]);
    expect(keepListed([1], [6, 1])).toEqual([6, 1]);
  });

  it("groups by level, widest first, and filters together", () => {
    const project: Owner = { level: "project", id: 1 };
    const entries = [row(1), row(2, { owner: project, kind: "document" }), row(3, { kind: "document" })];
    const ids = (
      filters: Partial<typeof NO_FILTERS>,
      query = "",
      found: { id: number; snippet: string }[] | null = null,
    ) => groupsOf(entries, { ...NO_FILTERS, ...filters }, query, found).map(({ rows }) => rows.map((r) => r.entry.id));
    // Documents before memories, and what a search found by how well it matches.
    expect(ids({})).toEqual([[2], [3, 1]]);
    expect(ids({ kind: "memory", author: "claude" })).toEqual([[1]]);
    expect(ids({ level: "project" })).toEqual([[2]]);
    expect(
      ids({}, "k", [
        { id: 3, snippet: "a" },
        { id: 1, snippet: "b" },
        { id: 99, snippet: "c" },
      ]),
    ).toEqual([[3, 1]]);
    // Under a chip its own order stays, and what the index does not hold is found by its title.
    const gone = [row(7, { state: "retired", title: "Été" }), row(6, { state: "retired" })];
    const groups = groupsOf(gone, { ...NO_FILTERS, chip: "inactive" }, "ete", []);
    expect(groups).toEqual([{ owner: null, rows: [{ entry: gone[0], snippet: null }] }]);
  });

  it("says why an entry keeps its kind, and what its history calls a change of it", () => {
    expect(kindRefusalText(en, { why: "too_long", length: 3412 })).toBe(
      "A memory holds at most 800 characters, this document has 3,412.",
    );
    expect(kindRefusalText(fr, { why: "pair", id: 9 })).toBe("Réglez d’abord la paire avec K-9.");
    const changed = revOf(2, "to_memory");
    expect([changeText(en, changed, "memory"), restorable(changed)]).toEqual(["Changed to memory", false]);
  });

  it("splits an excerpt at the words found", () => {
    expect(excerptRuns("the grid \u0002resize\u0003s on every \u0002resize\u0003")).toEqual([
      { text: "the grid ", found: false },
      { text: "resize", found: true },
      { text: "s on every ", found: false },
      { text: "resize", found: true },
    ]);
  });
});

describe("where it comes from and goes", () => {
  it("says only what the facts do not", () => {
    const first = revOf(1, "created", { branch: "feature/terminal" });
    const own = memory({ createdSession: "s1", createdTopicId: 3 });
    expect(provenanceOf(own, [{ ...first, branch: "main" }], ["main"])).toEqual([]);
    const later = memory({ createdTopicId: 12, rev: 3, verifiedBy: "human", verifiedAt: 9_000 });
    const verified = revOf(3, "verified", { author: "human", createdAt: 9_000 });
    expect(provenanceOf(later, [verified, revOf(2, "edited"), first], ["main"])).toEqual([
      { kind: "written", by: "claude", at: 1_000 },
      { kind: "from", topicId: 12 },
      { kind: "branch", branch: "feature/terminal" },
      { kind: "checked", by: "human", at: 9_000 },
    ]);
    // A branch memory has its branch among the facts, and a later text hides who checked the one before.
    const branch = { ...later, contextBranch: "feature/terminal" };
    const kinds = provenanceOf(branch, [revOf(4, "edited"), verified, first], []).map(({ kind }) => kind);
    expect(kinds).toEqual(["written", "from"]);
  });

  it("names a session by its topic when it is known", () => {
    const one = memory({ createdSession: "s1", createdTopicId: 12 });
    expect(sessionTopic("s1", one, {})).toBe("T-12");
    expect(sessionTopic("s2", one, {})).toBeNull();
    expect(sessionTopic("s2", one, { s2: "T-51" })).toBe("T-51");
    expect(sessionTopic(null, one, {})).toBeNull();
  });

  it("shares a scope up and down", () => {
    const epicOf = (topic: number) => (topic === 1 ? 7 : null);
    const at = (level: Owner["level"], id: number): Owner => ({ level, id });
    const shares = (a: Owner, b: Owner) => sharesScope(a, b, epicOf);
    expect(shares(at("topic", 1), at("topic", 1))).toBe(true);
    expect(shares(at("topic", 1), at("epic", 7)) && shares(at("epic", 7), at("topic", 1))).toBe(true);
    expect(shares(at("topic", 2), at("project", 1))).toBe(true);
    expect(shares(at("topic", 2), at("epic", 7))).toBe(false);
    expect(shares(at("topic", 2), at("topic", 1))).toBe(false);
    expect(shares(at("epic", 8), at("epic", 7))).toBe(false);
  });

  it("moves to any other level of its project", () => {
    const tree = {
      project: { id: 1, title: "Acta" },
      looseTopics: [{ id: 2, title: "Alone" }],
      epics: [{ epic: { id: 5, title: "Terminal" }, topics: [{ id: 3, title: "Scrollback" }] }],
    } as unknown as ProjectTree;
    const names = moveTargets(tree, { level: "topic", id: 2 }).map(({ title, path }) => [title, path]);
    expect(names).toEqual([
      ["Acta", ""],
      ["Terminal", "Acta"],
      ["Scrollback", "Acta / Terminal"],
    ]);
  });

  it("has a line for each change", () => {
    const text = (change: KbRevisionSummary["change"], section: string | null = null) =>
      changeText(en, revOf(1, change, { section }), "document");
    expect(text("appended_section", "Goals")).toBe("Replaced section Goals");
    expect(text("created_from_file")).toBe("Created from file");
    expect(text("retired")).toBe("Retired");
    expect(text("retired", "Moved")).toBe("Retired: Moved");
    expect(text("superseded", "K-4")).toBe("Superseded by K-4");
    expect(text("moved")).toBe("Edited");
  });

  it("shortens a path in its middle", () => {
    expect(middleOut("src/kb.rs", 64)).toBe("src/kb.rs");
    const short = middleOut(`crates/${"deep/".repeat(20)}kb.rs`, 40);
    expect(short).toHaveLength(40);
    expect(short).toMatch(/^crates\/.*….*kb\.rs$/);
  });
});

describe("the text", () => {
  it("marks the lines changed and keeps the rest", () => {
    const lines = lineDiff("a\nb\nc\n", "a\nx\nc\nd\n");
    expect(lines).toEqual([
      { kind: "context", text: "a", before: 1, after: 1 },
      { kind: "removed", text: "b", before: 2 },
      { kind: "added", text: "x", after: 2 },
      { kind: "context", text: "c", before: 3, after: 3 },
      { kind: "added", text: "d", after: 4 },
    ]);
    expect(lineDiff("", "a")).toEqual([{ kind: "added", text: "a", after: 1 }]);
    // Two long texts with nothing in common are one replaced by the other.
    const long = (word: string) => Array.from({ length: 4_500 }, (_, i) => `${word}${i}`).join("\n");
    expect(lineDiff(long("a"), long("b")).filter(({ kind }) => kind === "added")).toHaveLength(4_500);
  });

  it("reads the drafts of the Rust app too", () => {
    const draft = { title: "Title", summary: "Summary", body: "Body", base: 4 };
    expect(readDraft(draftOf(draft))).toEqual(draft);
    expect(readDraft('["Title","Summary","Body"]')).toEqual({ ...draft, base: null });
    expect(readDraft("not json")).toBeNull();
    expect(readDraft("[1]")).toBeNull();
    const lost = draftOf({ title: "Shell", summary: "", body: 'Say "hi"\nthen stop.\n', base: 1 });
    expect(draftAsNote(lost)).toBe('Shell\n\nSay "hi"\nthen stop.');
  });

  it("merges two changes only when they are in different sections", () => {
    const text = (body: string, title = "Doc") => ({ title, summary: "Sum", body });
    const base = text("Intro\n# Storage\nSQLite.\n# Keys\nKeychain.\n");
    const mine = text("Intro\n# Storage\nSQLCipher.\n# Keys\nKeychain.\n");
    const theirs = text("Intro\n# Storage\nSQLite.\n# Keys\nCredential Manager.\n");
    expect(mergeOver(base, mine, theirs)).toBe("Intro\n# Storage\nSQLCipher.\n# Keys\nCredential Manager.\n");
    expect(mergeOver(base, mine, text("Intro\n# Storage\nPostgres.\n# Keys\nKeychain.\n"))).toBeNull();
    expect(mergeOver(base, mine, text("Intro\n# Store\nSQLite.\n# Keys\nKeychain.\n"))).toBeNull();
    expect(mergeOver(base, text(mine.body, "Doc 2"), theirs)).toBeNull();
    expect(mergeOver(text("a"), text("b"), text("a"))).toBeNull();
  });
});

describe("in the store", () => {
  const setup = () => {
    const store = openStore();
    const { project, epic, topic } = levels(store);
    const create = (owner: Owner, title: string, body = "Text.", kind: "document" | "memory" = "document") =>
      commands["kb.create"](store, { owner, kind, title, summary: "A summary", body });
    const apply = (step: Parameters<typeof applyStep>[1]) => applyStep(store, step, queries, commands);
    return { store, project, epic, topic, create, apply };
  };

  it("saves over a newer revision that did not change the text", () => {
    const { store, project, create } = setup();
    const id = create({ level: "project", id: project }, "Shell", "One line.", "memory");
    commands["kb.verify"](store, { id });
    const text = { title: "The shell", summary: "A summary", body: "One line, edited." };
    expect(commands["kb.save"](store, { id, base: 1, ...text })).toEqual({ rev: 3, before: 2, merged: false });
    // Another text since: it is not written over.
    expect(() => commands["kb.save"](store, { id, base: 1, ...text, body: "Late." })).toThrow("stale");
  });

  it("does a change again only to the text it was made on", () => {
    const { store, project, create } = setup();
    const owner: Owner = { level: "project", id: project };
    const [a, b] = [create(owner, "A", "a", "memory"), create(owner, "B", "b", "memory")];
    const claude = (id: number) => update(store, id, { summary: `Rewritten by Claude ${id}` }, "claude");

    const mark = commands["kb.verify"](store, { id: a, expectedRev: 1 });
    commands["kb.unverify"](store, mark);
    claude(a);
    expect(() => commands["kb.verify"](store, { id: a, expectedRev: mark.rev })).toThrow("stale");

    const gone = commands["kb.revertState"](store, commands["kb.retire"](store, { id: b }));
    expect(commands["kb.retire"](store, { id: b, expectedRev: gone })).toMatchObject({ state: "live" });
    const back = commands["kb.makeLive"](store, { id: b });
    claude(b);
    expect(() => commands["kb.retire"](store, { id: b, expectedRev: back.rev })).toThrow("stale");

    const merged = commands["kb.merge"](store, { survivor: a, other: b });
    const expected = commands["kb.unmerge"](store, merged);
    expect(commands["kb.unmerge"](store, commands["kb.merge"](store, { survivor: a, other: b, expected }))).not.toEqual(
      expected,
    );
    expect(() => commands["kb.merge"](store, { survivor: a, other: b, expected })).toThrow("stale");
    expect(() => commands["kb.replaceWith"](store, { by: a, olds: [b], expected })).toThrow("stale");
  });

  it("takes back Keep both only while the pair is as it was left", () => {
    const { store, project, create, apply } = setup();
    const owner: Owner = { level: "project", id: project };
    const [a, b] = [create(owner, "A", "a", "memory"), create(owner, "B", "b", "memory")];
    const pair = { a, b, kind: "duplicate" } as const;
    commands["kb.setPairState"](store, { ...pair, state: "distinct" });
    const change = kbPairChange(project, pair, "open", "distinct");
    expect(apply(change.undo)).toBe(true);
    expect(apply(change.redo)).toBe(true);
    commands["kb.replaceWith"](store, { by: a, olds: [b] });
    expect(apply(change.undo)).toBe(false);
  });

  it("lists all that an owner holds, and finds in it", () => {
    const { store, project, topic, create } = setup();
    const at = (level: Owner["level"], id: number): Owner => ({ level, id });
    const ids = Array.from({ length: 210 }, (_, i) => create(at("project", project), `Page ${i}`));
    const deep = create(at("topic", topic), "Resize", "The grid reflows.");
    const old = create(at("topic", topic), "Old", "The grid too.");
    commands["kb.retire"](store, { id: old });
    const rows = kbRows(store, at("project", project));
    expect(rows.live).toHaveLength(ids.length + 1);
    expect(rows.inactive.map(({ id }) => id)).toEqual([old]);
    const find = (query: string, owner = at("project", project)) => findRows(store, { owner, query });
    expect(find("grid")).toEqual([{ id: deep, snippet: expect.stringContaining("\u0002grid\u0003") }]);
    expect(find("  ")).toBeNull();
    expect(find("page", at("topic", topic))).toEqual([]);
  });

  it("reads an entry with its sources, a missing one included", () => {
    const { store, project, epic, topic } = setup();
    const said = log(store, { topicId: topic, kind: "decision", text: "We keep it." }, "human");
    const other = commands["records.createTopic"](store, { projectId: project, title: "Gone" });
    const id = commands["kb.create"](store, {
      ...{ owner: { level: "topic", id: topic }, kind: "memory", title: "A", summary: "B", body: "C" },
    });
    const sources: KbSource[] = [
      { type: "record", record: { kind: "topic", id: topic } },
      { type: "record", record: { kind: "entry", id: said.id } },
      { type: "record", record: { kind: "topic", id: other } },
    ];
    update(store, id, { title: "A2" }, "claude", { sources });
    commands["trash.delete"](store, { kind: "topic", id: other });
    const page = reading(store, id);
    expect(page.sources.map(({ kind }) => kind)).toEqual(["record", "entry", "missing"]);
    expect(page.above).toEqual({ level: "epic", id: epic });
    expect(page.history.map(({ rev }) => rev)).toEqual([2, 1]);
  });

  it("saves over a newer text when they do not meet, else refuses", () => {
    const { store, project, create, apply } = setup();
    const id = create({ level: "project", id: project }, "Doc", "# A\none\n# B\ntwo\n");
    const at = { id, base: 1, title: "Doc", summary: "A summary" };
    update(store, id, { edit: { type: "body", text: "# A\none\n# B\ntheirs\n" } }, "claude");
    const saved = saveText(store, { ...at, body: "# A\nmine\n# B\ntwo\n" }, "human");
    expect(saved).toEqual({ rev: 3, before: 2, merged: true });
    expect(entry(store, id).body).toBe("# A\nmine\n# B\ntheirs\n");
    expect(() => saveText(store, { ...at, body: "# A\nother\n# B\ntwo\n" }, "human")).toThrow(/stale/);
    expect(entry(store, id).rev).toBe(3);

    // Undone and done again as often as asked, unless it changed since.
    const change = kbTextChange(project, id, 2, 3);
    for (const _ of [1, 2]) {
      expect(apply(change.undo)).toBe(true);
      expect(entry(store, id).body).toBe(revision(store, id, 2).body);
      expect(apply(change.redo)).toBe(true);
    }
    update(store, id, { title: "Theirs" }, "claude");
    expect(apply(change.undo)).toBe(false);
  });

  it("undoes a move and a pair kept apart", () => {
    const { store, project, topic, create, apply } = setup();
    const [from, to]: Owner[] = [
      { level: "topic", id: topic },
      { level: "project", id: project },
    ];
    if (!from || !to) throw new Error("two owners");
    const same = "COMSPEC names cmd.exe on every Windows machine.";
    const [a, b] = [create(from, "Shell", same, "memory"), create(from, "The shell", same, "memory")];
    commands["kb.move"](store, { id: a, owner: to });
    const moved = kbMove(project, a, from, to);
    expect(apply(moved.undo)).toBe(true);
    expect(entry(store, a).owner).toEqual(from);
    expect(apply(moved.undo)).toBe(false);

    const flagged = () => (kbRows(store, from).flags[a] ?? []).map(({ kind }) => kind);
    expect(flagged()).toContain("duplicate");
    commands["kb.setPairState"](store, { a, b, kind: "duplicate", state: "distinct" });
    expect(flagged()).not.toContain("duplicate");
    expect(apply(kbPairChange(project, { a, b, kind: "duplicate" }, "open", "distinct").undo)).toBe(true);
    expect(flagged()).toContain("duplicate");
  });
  it("knows from git that a file changed, until it is checked", async () => {
    const { store, project, create } = setup();
    const repo = new TestRepo();
    repo.commit("kb.rs", "one\n", "a");
    const owner: Owner = { level: "project", id: project };
    const folderId = commands["folders.add"](store, { owner, path: repo.dir }) as unknown as number;
    const id = create(owner, "Doc");
    const blob = repo.git("rev-parse", "HEAD:kb.rs").trim();
    update(store, id, {}, "claude", { sources: [{ type: "file", folderId, path: "kb.rs", blob }] });
    const flags = () => kbAround["kb.gitFlags"](store, { owner });
    expect(await flags()).toEqual({});
    repo.commit("kb.rs", "two\n", "b");
    expect(await flags()).toEqual({ [id]: [{ kind: "file_changed", detail: "kb.rs" }] });
    // Asked again while it looks: one scan answers all of them.
    const [first, second, third] = [flags(), flags(), flags()];
    expect(second).toBe(third);
    expect(await second).toEqual(await first);
    const around = await kbAround["kb.around"](store, { id });
    expect(around).toMatchObject({ defaults: ["main"], alsoOpen: null });
    expect(around.flags).toHaveLength(1);
    commands["kb.verify"](store, { id, blobs: await kbAround["kb.blobs"](store, { id }) });
    expect(await flags()).toEqual({});
  });
});
