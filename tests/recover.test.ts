/** A database that is there and cannot be read: what is said of it, and what takes its place. */
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { DB_FILE } from "../src/core/db.ts";
import { MemoryKeyStore } from "../src/core/keys.ts";
import { readableSnapshot, startEmpty, startFromSnapshot, unreadableName } from "../src/core/recover.ts";
import { createProject, projects } from "../src/core/store/records.ts";
import { Store } from "../src/core/store/store.ts";
import { openStore, refusal, tempDir } from "./helpers.ts";

const PAGE = 4096;
const KEPT = unreadableName(Date.UTC(2026, 11, 25));

let dir: string;
let keys: MemoryKeyStore;
const file = () => path.join(dir, DB_FILE);
const titles = (store: Store) => projects(store).map(({ title }) => title);

/** Writes noise over pages, counted from 0. */
function damage(target: string, first: number, count: number): void {
  const fd = fs.openSync(target, "r+");
  fs.writeSync(fd, Buffer.alloc(count * PAGE, 7), 0, count * PAGE, first * PAGE);
  fs.closeSync(fd);
}

/** A project, in a snapshot, then another one that is not. */
beforeEach(() => {
  dir = tempDir();
  keys = new MemoryKeyStore();
  const store = openStore(dir, keys);
  createProject(store, { title: "Alexandre's garden" }, "human");
  store.snapshot("daily");
  createProject(store, { title: "Written since" }, "human");
  store.close();
});

describe("a damaged database", () => {
  it("is said to be unreadable, wherever the damage is", () => {
    const config = { dir, keys: [keys] };
    const store = Store.open(config);
    for (let n = 0; n < 40; n++) store.setLocalValue(`n${n}`, "x".repeat(PAGE));
    store.close();
    damage(file(), fs.statSync(file()).size / PAGE - 20, 10);
    // Opening it reads little of it.
    Store.open(config).close();
    expect(refusal(() => Store.open({ ...config, whole: true }))).toMatch(/^key_wrong/);
    damage(file(), 1, 4);
    expect(refusal(() => Store.open(config))).toMatch(/^key_wrong/);
    fs.truncateSync(file(), PAGE);
    expect(refusal(() => Store.open(config))).toMatch(/^key_wrong/);
  });

  it("a whole one passes the look for damage", () => {
    Store.open({ dir, keys: [keys], whole: true }).close();
  });

  it("gives its place to the snapshot and is kept", () => {
    const config = { dir, keys: [keys] };
    damage(file(), 1, 4);
    const snapshot = readableSnapshot(config);
    if (!snapshot) throw new Error("no snapshot");
    const store = startFromSnapshot(config, KEPT, snapshot);
    expect(titles(store)).toEqual(["Alexandre's garden"]);
    store.close();
    expect(fs.existsSync(path.join(dir, KEPT))).toBe(true);
    expect(fs.existsSync(snapshot.path)).toBe(true);
  });

  it("stays where it is while another process has it open", () => {
    const config = { dir, keys: [keys] };
    const agent = Store.open(config);
    const [snapshot] = agent.snapshots();
    if (!snapshot) throw new Error("no snapshot");
    expect(refusal(() => startFromSnapshot(config, KEPT, snapshot))).toMatch(/^disk: the data is in use/);
    expect(refusal(() => startEmpty(config, KEPT))).toMatch(/^disk: the data is in use/);
    createProject(agent, { title: "Still there" }, "claude");
    agent.close();
    const store = Store.open(config);
    expect(titles(store)).toContain("Still there");
    store.close();
    expect(fs.readdirSync(dir).filter((name) => /unreadable|restoring/.test(name))).toEqual([]);
  });

  it("stays where it is when the snapshot cannot take its place", () => {
    const config = { dir, keys: [keys] };
    damage(file(), 1, 4);
    const before = fs.readFileSync(file());
    const snapshot = readableSnapshot(config);
    if (!snapshot) throw new Error("no snapshot");
    damage(snapshot.path, 1, 4);
    expect(() => startFromSnapshot(config, KEPT, snapshot)).toThrow();
    expect(fs.readFileSync(file()).equals(before)).toBe(true);
    expect(fs.existsSync(path.join(dir, KEPT))).toBe(false);
  });
});

describe("the snapshot offered", () => {
  it("is the newest that is whole", () => {
    const store = openStore(dir, keys);
    store.snapshot("manual");
    const [newest, older] = store.snapshots();
    store.close();
    if (!newest || !older) throw new Error("two snapshots");
    expect(readableSnapshot({ dir, keys: [keys] })?.path).toBe(newest.path);
    damage(newest.path, fs.statSync(newest.path).size / PAGE - 20, 10);
    expect(readableSnapshot({ dir, keys: [keys] })?.path).toBe(older.path);
  });

  it("is none without the key", () => {
    expect(readableSnapshot({ dir, keys: [new MemoryKeyStore()] })).toBeNull();
  });
});
