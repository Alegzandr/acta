import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FolderMonitor } from "../src/core/folder-identity.ts";
import { canonical } from "../src/core/folder-path.ts";
import { readLinkIndex } from "../src/core/link-index.ts";
import { folderName, type Owner } from "../src/core/model.ts";
import { currentOs } from "../src/core/paths.ts";
import * as folders from "../src/core/store/folders.ts";
import { createEpic, createTopic, orderIndex, reorder, topic, updateTopic } from "../src/core/store/records.ts";
import type { Store } from "../src/core/store/store.ts";
import { levels, openStore, refusal, tempDir, trash, untrash } from "./helpers.ts";

function setup() {
  const dir = canonical(tempDir());
  const store = openStore();
  const make = (...names: string[]) => {
    const at = path.join(dir, ...names);
    fs.mkdirSync(at, { recursive: true });
    return at;
  };
  const add = (owner: Owner, ...names: string[]) => folders.addFolder(store, { owner, path: make(...names) }, "human");
  return { dir, store, make, add, ...levels(store) };
}

const active = (store: Store, owner: Owner) => folders.visibleFolders(store, owner).find((f) => f.active)?.folder.id;
const setActive = (store: Store, owner: Owner, folderId: number | null) =>
  folders.setActiveFolder(store, { owner, folderId }, "human");
const linked = (store: Store, at: string) => readLinkIndex(store.dir)?.matches(currentOs, [at]) ?? false;
const elsewhere = currentOs === "windows" ? "Z:\\old" : "/nonexistent/old";

describe("what a page sees", () => {
  it("lists its own folders, then those above it", () => {
    const { store, add, make, dir, onProject, onEpic, onTopic, onLoose } = setup();
    expect(folders.visibleFolders(store, onTopic)).toEqual([]);
    const acta = add(onProject, "acta");
    const docs = add(onProject, "docs");
    const again = path.join(make("acta", "src"), "..");
    expect(refusal(() => folders.addFolder(store, { owner: onProject, path: again }, "human"))).toMatch(/already/);
    const missing = refusal(() => folders.addFolder(store, { owner: onProject, path: path.join(dir, "no") }, "human"));
    expect(missing).toBe("invalid: cannot use this folder: it does not exist");
    // With nothing of their own, all follow the project.
    for (const owner of [onProject, onEpic, onTopic, onLoose]) expect(active(store, owner)).toBe(acta);
    setActive(store, onProject, docs);
    expect(active(store, onEpic)).toBe(docs);
    expect(active(store, onTopic)).toBe(docs);
    // A first folder of its own is the default of a level and of those below.
    const worktree = add(onEpic, "acta-wt");
    expect(active(store, onEpic)).toBe(worktree);
    expect(active(store, onTopic)).toBe(worktree);
    expect(active(store, onLoose)).toBe(docs);
    const own = add(onTopic, "embed");
    const seen = folders.visibleFolders(store, onTopic);
    expect(seen.map((f) => [f.folder.id, f.origin.level, f.active])).toEqual([
      [own, "topic", true],
      [worktree, "epic", false],
      [acta, "project", false],
      [docs, "project", false],
    ]);
  });

  it("starts where the page points, among what it sees", () => {
    const { store, add, onProject, onEpic, onTopic, onLoose, topic: id } = setup();
    const acta = add(onProject, "acta");
    const worktree = add(onEpic, "acta-wt");
    const own = add(onTopic, "embed");
    setActive(store, onTopic, acta);
    expect(topic(store, id).activeFolderId).toBe(acta);
    expect(active(store, onTopic)).toBe(acta);
    expect(active(store, onEpic)).toBe(worktree);
    const theirs = add(onLoose, "other");
    expect(refusal(() => setActive(store, onTopic, theirs))).toMatch(/does not see F-/);
    setActive(store, onTopic, null);
    expect(active(store, onTopic)).toBe(own);
  });

  it("ignores a trashed choice, and forgets one that a move puts out of sight", () => {
    const { store, add, project, epic, topic: id, onProject, onEpic, onTopic } = setup();
    const acta = add(onProject, "acta");
    const docs = add(onProject, "docs");
    const worktree = add(onEpic, "acta-wt");
    setActive(store, onTopic, docs);
    trash(store, "folders", docs);
    expect(active(store, onTopic)).toBe(worktree);
    untrash(store, "folders", docs);
    expect(active(store, onTopic)).toBe(docs);

    const move = (epicId: number | null) => updateTopic(store, id, { epicId }, "human");
    const other = createEpic(store, { projectId: project, title: "Notes" }, "human");
    setActive(store, onTopic, worktree);
    move(null);
    expect(topic(store, id).activeFolderId).toBeNull();
    expect(active(store, onTopic)).toBe(acta);
    // One of the project stays in sight.
    setActive(store, onTopic, acta);
    move(other);
    expect(topic(store, id).activeFolderId).toBe(acta);
    move(epic);
    setActive(store, onTopic, worktree);
    move(other);
    expect(topic(store, id).activeFolderId).toBeNull();
  });

  it("lists a path of two levels once, at the nearest", () => {
    const { store, add, onProject, onEpic, onTopic } = setup();
    const high = add(onProject, "acta");
    const middle = add(onEpic, "acta");
    const low = add(onTopic, "acta");
    expect(folders.visibleFolders(store, onTopic).map((f) => f.folder.id)).toEqual([low]);
    expect(folders.visibleFolders(store, onEpic).map((f) => f.folder.id)).toEqual([middle]);
    add(onTopic, "docs");
    setActive(store, onTopic, high);
    expect(active(store, onTopic)).toBe(low);
  });
});

describe("from a directory to a record", () => {
  it("takes the deepest folder", () => {
    const { store, dir, make, add, project, epic, topic: id, onProject, onTopic } = setup();
    add(onProject, "acta");
    add(onTopic, "acta-wt", "keys");
    const hit = (...names: string[]) => folders.resolveFolder(store, make(...names));
    expect(hit("acta-wt", "keys", "src")).toMatchObject({ projectId: project, epicId: epic, topicId: id });
    expect(hit("acta", "src")).toMatchObject({ projectId: project, epicId: null, topicId: null });
    expect(folders.resolveFolder(store, dir)).toBeNull();
    // On two topics of one epic: the epic, and both.
    const second = createTopic(store, { projectId: project, epicId: epic, title: "Scrollback" }, "human");
    add({ level: "topic", id: second }, "acta-wt", "keys");
    expect(hit("acta-wt", "keys")).toMatchObject({ epicId: epic, topicId: null, candidates: [id, second] });
    trash(store, "topics", second);
    expect(hit("acta-wt", "keys")).toMatchObject({ topicId: id, candidates: [] });
  });

  it("prefers the most specific level, and never guesses a project", () => {
    const { store, make, add, epic, topic: id, onProject, onEpic, onTopic } = setup();
    const repo = make("repo");
    add(onProject, "repo");
    add(onEpic, "repo");
    expect(folders.resolveFolder(store, repo)).toMatchObject({ epicId: epic, topicId: null, candidates: [] });
    add(onTopic, "repo");
    expect(folders.resolveFolder(store, repo)).toMatchObject({ epicId: epic, topicId: id, candidates: [] });
    add(levels(store).onProject, "repo");
    expect(folders.resolveFolder(store, repo)).toBeNull();
  });
});

describe("editing", () => {
  it("names, icons, commit settings and order", () => {
    const { store, add, onProject } = setup();
    const a = add(onProject, "embed-terminal");
    const b = add(onProject, "docs");
    const read = () => folders.folder(store, a);
    expect(read()).toMatchObject({
      name: "",
      icon: "",
      commitMode: "manual",
      commitAsUser: null,
      commitOnDefault: false,
    });
    folders.setFolderName(store, { id: a, name: "  Terminal " }, "human");
    expect(folderName(read())).toBe("Terminal");
    folders.setFolderName(store, { id: a, name: "" }, "human");
    expect(folderName(read())).toBe("embed-terminal");
    expect(folderName({ name: "", path: "C:\\dev\\acta\\" })).toBe("acta");

    folders.setFolderIcon(store, { id: a, icon: "git-branch" }, "human");
    expect(refusal(() => folders.setFolderIcon(store, { id: a, icon: "rocket" as "" }, "human"))).toMatch(/^invalid/);
    expect(read().icon).toBe("git-branch");

    const settings = { id: a, mode: "commit", asUser: false, onDefault: true } as const;
    folders.setCommitSettings(store, settings, "human");
    expect(refusal(() => folders.setCommitSettings(store, settings, "claude"))).toMatch(/set by the user/);
    expect(read()).toMatchObject({ commitMode: "commit", commitAsUser: false, commitOnDefault: true });

    const order = () => folders.folders(store, onProject).map((f) => f.id);
    reorder(store, { record: { kind: "folder", id: a }, index: 5 }, "human");
    expect(order()).toEqual([b, a]);
    reorder(store, { record: { kind: "folder", id: a }, index: -3 }, "human");
    expect(order()).toEqual([a, b]);
    expect(orderIndex(store, { kind: "folder", id: b })).toBe(1);
  });

  it("moves folders to a new root where they exist there", () => {
    const { store, make, onProject } = setup();
    make("new", "acta");
    const sep = currentOs === "windows" ? "\\" : "/";
    const [kept, gone] = ["acta", "gone"].map((name) =>
      folders.attachStored(store, onProject, `${elsewhere}${sep}${name}`, "human"),
    ) as [number, number];
    const moved = folders.relocateFolders(store, { from: elsewhere, to: make("new") }, "human");
    expect(moved).toEqual([{ id: kept, path: make("new", "acta") }]);
    expect(folders.folder(store, kept).path).toBe(make("new", "acta"));
    expect(folders.folder(store, gone).path).toBe(`${elsewhere}${sep}gone`);
  });

  it("sets paths together, in stored form and without duplicates", () => {
    const { store, add, onProject } = setup();
    const [a, b] = [add(onProject, "a"), add(onProject, "b")];
    const at = (id: number) => folders.folder(store, id).path;
    const set = (...changes: folders.FolderPath[]) => folders.setFolderPaths(store, changes, "human");
    const [pathA, pathB] = [at(a), at(b)];
    expect(refusal(() => set({ id: a, path: `${elsewhere}/` }))).toMatch(/not in stored form/);
    expect(refusal(() => set({ id: a, path: pathB }))).toMatch(/already attached/);
    expect(at(a)).toBe(pathA);
    set({ id: a, path: pathB }, { id: b, path: pathA });
    expect([at(a), at(b)]).toEqual([pathB, pathA]);
  });

  it("carries what is kept by path, and the hooks' index", () => {
    const { store, make, add, loose, onProject } = setup();
    const id = add(onProject, "a");
    const [a, b] = [make("a"), make("b")];
    const kept = (at: string) =>
      [folders.CLAUDE_SETTINGS_PREFIX, folders.AUTO_MEMORY_PREFIX].map((prefix) => store.localValue(prefix + at));
    const none = [null, null];
    store.setLocalValue(folders.CLAUDE_SETTINGS_PREFIX + a, "{}");
    store.setLocalValue(folders.AUTO_MEMORY_PREFIX + a, "created");

    folders.setFolderPath(store, { id, path: b }, "human");
    expect([kept(b), kept(a)]).toEqual([["{}", "created"], none]);
    expect([linked(store, b), linked(store, a)]).toEqual([true, false]);
    folders.restoreFolderPath(store, { id, path: a }, "human");
    expect([kept(b), kept(a)]).toEqual([none, ["{}", "created"]]);
    expect([linked(store, b), linked(store, a)]).toEqual([false, true]);

    // Still attached elsewhere, a path keeps its own copy.
    const second = add({ level: "topic", id: loose }, "a");
    folders.setFolderPath(store, { id: second, path: b }, "human");
    expect([kept(b), kept(a)]).toEqual([
      ["{}", "created"],
      ["{}", "created"],
    ]);
  });
});

describe("a path with values of its own", () => {
  it("keeps them, and so does the one left", () => {
    const { store, add, make, onProject, onLoose } = setup();
    const [id, other] = [add(onProject, "a"), add(onProject, "b")];
    add(onLoose, "c");
    const [a, b, c] = [make("a"), make("b"), make("c")];
    const ledger = (at: string) => store.localValue(folders.CLAUDE_SETTINGS_PREFIX + at);
    for (const at of [a, b, c]) store.setLocalValue(folders.CLAUDE_SETTINGS_PREFIX + at, at);
    const all = () => [a, b, c].map(ledger);
    folders.setFolderPaths(
      store,
      [
        { id, path: b },
        { id: other, path: a },
      ],
      "human",
    );
    expect(all()).toEqual([a, b, c]);
    folders.setFolderPath(store, { id, path: c }, "human");
    expect(all()).toEqual([a, b, c]);
  });

  it("forgets the identity of the folder it leaves", () => {
    const { store, add, onProject } = setup();
    const id = add(onProject, "a");
    folders.setFolderPaths(store, [{ id, path: elsewhere }], "human");
    expect(folders.monitoredFolders(store)[0]?.identity).toBeNull();
    expect(refusal(() => folders.restoreFolderPath(store, { id, path: 5 as unknown as string }, "human"))).toMatch(
      /^invalid/,
    );
  });

  it("is no way to a record whose epic or project is in the trash", () => {
    const { store, add, make, project, epic, onProject, onEpic } = setup();
    add(onProject, "acta");
    add(onEpic, "acta", "wt");
    const at = make("acta", "wt");
    trash(store, "epics", epic);
    expect(folders.resolveFolder(store, at)).toMatchObject({ epicId: null, folder: make("acta") });
    trash(store, "projects", project);
    expect(folders.resolveFolder(store, at)).toBeNull();
  });
});

describe("a folder that moved", () => {
  it("found where another is attached already, stays, and is not searched on every pass", async () => {
    const { store, dir, make, add, onProject } = setup();
    const id = add(onProject, "a");
    const old = make("a");
    const renamed = path.join(dir, "b");
    fs.renameSync(old, renamed);
    folders.addFolder(store, { owner: onProject, path: renamed }, "human");
    const monitor = new FolderMonitor();
    for (let i = 0; i < 3; i++) {
      const pass = await monitor.pass(folders.monitoredFolders(store), false);
      expect(pass.followed).toHaveLength(i === 0 ? 1 : 0);
      expect(folders.applyFolderPass(store, pass)).toEqual([]);
    }
    expect(monitor.searches).toBe(1);
    expect(folders.folder(store, id).path).toBe(old);
  });

  it("is followed with what is linked to it", async () => {
    const { store, make, dir, add, project, onProject } = setup();
    const id = add(onProject, "repos", "acta");
    const old = make("repos", "acta");
    const known = folders.monitoredFolders(store);
    expect(known[0]?.identity).toMatch(/^v1:/);
    store.setLocalValue(folders.AUTO_MEMORY_PREFIX + old, "created");
    const monitor = new FolderMonitor();
    expect(await monitor.pass(known, false)).toEqual({ changed: false, learned: [], followed: [] });

    const renamed = path.join(dir, "repos", "acta-alexandre");
    fs.renameSync(old, renamed);
    const pass = await monitor.pass(known, false);
    expect(pass.changed).toBe(true);
    expect(folders.applyFolderPass(store, pass)).toEqual([id]);
    expect(folders.folder(store, id).path).toBe(renamed);
    expect(folders.monitoredFolders(store)[0]?.identity).toBe(known[0]?.identity);
    expect(store.localValue(folders.AUTO_MEMORY_PREFIX + renamed)).toBe("created");
    expect([linked(store, renamed), linked(store, old)]).toEqual([true, false]);
    expect(folders.resolveFolder(store, renamed)?.projectId).toBe(project);
    // The path has moved since: applied again, the pass does nothing.
    expect(folders.applyFolderPass(store, pass)).toEqual([]);
  });

  it("stays not found without a proven identity, or at a path that changed since", async () => {
    const { store, dir, make, add, onProject } = setup();
    const id = add(onProject, "acta");
    const old = make("acta");
    folders.forgetIdentity(store, id);
    const known = folders.monitoredFolders(store);
    const now = path.join(dir, "acta-2");
    fs.renameSync(old, now);
    const pass = await new FolderMonitor().pass(known, true);
    expect(pass).toEqual({ changed: false, learned: [], followed: [] });

    folders.setFolderPath(store, { id, path: now }, "human");
    const followed = [{ id, from: old, to: old, identity: "v1:1:2:-" }];
    expect(folders.applyFolderPass(store, { learned: [], followed })).toEqual([]);
    expect(folders.folder(store, id).path).toBe(now);
  });

  it("keeps an identity only for the path it was read at", () => {
    const { store, make, add, onProject } = setup();
    const id = add(onProject, "a");
    const identity = () => folders.monitoredFolders(store)[0]?.identity;
    const before = identity();
    const learn = (at: string) =>
      folders.applyFolderPass(store, { learned: [{ id, path: at, identity: "v1:1:2:-" }], followed: [] });
    learn(`${make("a")}-elsewhere`);
    expect(identity()).toBe(before);
    // One left for a folder that has no row is dropped on the way.
    store.setLocalValue("folderid.999", "v1:9:9:-");
    learn(make("a"));
    expect(identity()).toBe("v1:1:2:-");
    expect(store.localValue("folderid.999")).toBeNull();
  });
});
