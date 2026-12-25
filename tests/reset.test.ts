import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { autoMemoryOff } from "../src/core/claude/auto-memory.ts";
import { LOCAL_SETTINGS } from "../src/core/claude/settings.ts";
import { DB_FILE } from "../src/core/db.ts";
import { Key, MemoryKeyStore } from "../src/core/keys.ts";
import { Presence } from "../src/core/presence.ts";
import { startEmpty, unreadableName } from "../src/core/recover.ts";
import {
  dropRequest,
  eraseHere,
  eraseIfRequested,
  forgetRequest,
  requestReset,
  resetCounts,
} from "../src/core/reset.ts";
import { createProject, projects } from "../src/core/store/records.ts";
import { Store } from "../src/core/store/store.ts";
import { UnlockedVault } from "../src/core/vault/unlocked.ts";
import { legacyFixture, openStore, refusal, tempDir } from "./helpers.ts";

const REQUEST = "reset-requested";
const KEEP = { signOut: false, voiceModels: false };
const BUSY = { done: false, why: "busy" };

let dir: string;
let keys: MemoryKeyStore;
let store: Store;
const has = (name: string) => fs.existsSync(path.join(dir, name));

/** A store with a project and a snapshot, and the files around it. */
beforeEach(() => {
  dir = tempDir();
  keys = new MemoryKeyStore();
  store = openStore(dir, keys);
  createProject(store, { title: "Alexandre's garden" }, "human");
  store.snapshot("daily");
  for (const name of [
    ...[
      "usage.json",
      "linked-folders",
      "acta.unreadable-2026-11-20-101010.db",
      "acta.restoring.db",
      "open/T-1/plan.txt",
    ],
    ...["preferences.json", "claude/setup-record.json", "acta.log", "models/ggml-base.bin"],
    ...["webview/1/Cookies", "agent-browser/1/Cookies"],
  ]) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), "x");
  }
});

const ERASED = [
  ...["acta.db", "acta.db-wal", "presence.db", "usage.json", "linked-folders", "snapshots", "open", "keystore"],
  ...["acta.unreadable-2026-11-20-101010.db", "acta.resetting.db", "acta.restoring.db", REQUEST],
];
const KEPT = ["preferences.json", "claude/setup-record.json", "acta.log"];
const SIGNED_IN = ["models/ggml-base.bin", "webview/1/Cookies", "agent-browser/1/Cookies"];

function register(presence: Presence): void {
  const session = { id: "s-1", projectId: 1, focus: null, worksOn: null, launch: null, instance: null };
  presence.register(session, Date.now());
}

describe("reset", () => {
  it("erases the data and its key, and keeps the settings", async () => {
    const presence = new Presence(dir, keys.key as Key);
    register(presence);
    presence.setState("s-1", "ended", null, Date.now());
    presence.close();
    const folder = path.join(tempDir(), "garden");
    fs.mkdirSync(path.join(folder, ".git"), { recursive: true });
    await autoMemoryOff(store, folder);
    expect(fs.existsSync(path.join(folder, LOCAL_SETTINGS))).toBe(true);

    expect(resetCounts(store)).toMatchObject({ projects: 1, topics: 0, files: 0 });
    expect(await requestReset(store, KEEP, false)).toBe(0);
    expect(fs.existsSync(path.join(folder, LOCAL_SETTINGS))).toBe(false);
    expect(fs.readFileSync(path.join(dir, REQUEST), "utf8")).not.toContain("Alexandre");
    store.close();

    expect(eraseIfRequested(dir, [keys])).toEqual({ done: true, left: 0, vault: null });
    expect(ERASED.filter(has)).toEqual([]);
    expect([...KEPT, ...SIGNED_IN].filter((name) => !has(name))).toEqual([]);
    expect(keys.key).toBeNull();
    // Used up: the next start erases nothing.
    expect(eraseIfRequested(dir, [keys])).toBeNull();
    expect(openStore(dir, keys).outcome).toBe("created");
  });

  it("waits while another connection has the database open, then names the vault that is gone", async () => {
    const vault = await UnlockedVault.create(store, [{ by: "password", secret: Buffer.from("a long master one") }]);
    await requestReset(store, KEEP, false);
    const other = Store.open({ dir, keys: [keys] });
    store.close();
    expect(eraseIfRequested(dir, [keys])).toEqual(BUSY);
    expect(["acta.db", "snapshots", REQUEST].every(has)).toBe(true);
    expect(keys.key).not.toBeNull();
    other.close();
    expect(eraseIfRequested(dir, [keys])).toEqual({ done: true, left: 0, vault: vault.uuid });
    expect(has("acta.db")).toBe(false);
  });

  it("given up, erases nothing at a later start", async () => {
    await requestReset(store, KEEP, false);
    expect(eraseIfRequested(dir, [keys])).toEqual(BUSY);
    dropRequest(dir);
    store.close();
    expect(eraseIfRequested(dir, [keys])).toBeNull();
    expect(projects(openStore(dir, keys))).toHaveLength(1);
  });

  it("refuses a request that the database forgot, when its file could not be deleted", async () => {
    await requestReset(store, KEEP, false);
    forgetRequest(store);
    store.close();
    expect(eraseIfRequested(dir, [keys])).toEqual({ done: false, why: "refused" });
    expect([has("acta.db"), has(REQUEST)]).toEqual([true, false]);
  });

  it("waits for a live session, and for a key store that does not answer", async () => {
    const presence = new Presence(dir, keys.key as Key);
    register(presence);
    await requestReset(store, KEEP, false);
    store.close();
    expect(eraseIfRequested(dir, [keys])).toEqual(BUSY);
    presence.setState("s-1", "ended", null, Date.now());
    presence.close();
    keys.failing = true;
    expect(eraseIfRequested(dir, [keys])).toEqual(BUSY);
    keys.failing = false;
    expect(eraseIfRequested(dir, [keys])).toMatchObject({ done: true });
  });

  it.each(['{"token":"00"}', `{"token":"${"0".repeat(32)}"}`, "{}", "{not json", "null"])(
    "drops a request this database did not make: %s",
    (text) => {
      store.close();
      fs.writeFileSync(path.join(dir, REQUEST), text);
      expect(eraseIfRequested(dir, [keys])).toEqual({ done: false, why: "refused" });
      expect(has("acta.db")).toBe(true);
      expect(has(REQUEST)).toBe(false);
    },
  );

  it("asks first when a folder cannot be reached", async () => {
    const folder = path.join(tempDir(), "garden");
    fs.mkdirSync(path.join(folder, ".git"), { recursive: true });
    await autoMemoryOff(store, folder);
    fs.rmSync(folder, { recursive: true });
    expect(await requestReset(store, KEEP, false)).toBe(1);
    expect(has(REQUEST)).toBe(false);
    expect(await requestReset(store, KEEP, true)).toBe(0);
    expect(has(REQUEST)).toBe(true);
  });

  it("erases here when the key is gone, sign-ins and models too when asked", () => {
    store.close();
    keys.key = null;
    expect(eraseHere(dir, [keys], { signOut: true, voiceModels: true })).toMatchObject({ done: true, left: 0 });
    expect([...ERASED, "models", "webview", "agent-browser"].filter(has)).toEqual([]);
    expect(KEPT.every(has)).toBe(true);
  });
});

describe("starting empty", () => {
  const kept = unreadableName(Date.UTC(2026, 10, 21, 8, 35, 12));

  it("keeps the unreadable database, and brings no earlier data back", () => {
    store.close();
    keys.key = Key.generate();
    const before = fs.readFileSync(path.join(dir, DB_FILE));
    expect(refusal(() => openStore(dir, keys))).toContain("key_wrong");
    const legacy = legacyFixture();
    const empty = startEmpty({ dir, keys: [keys], legacy: { dir: legacy, keys: [] } }, kept);
    expect(projects(empty)).toEqual([]);
    empty.close();
    expect(kept).toBe("acta.unreadable-2026-11-21-083512.db");
    expect(fs.readFileSync(path.join(dir, kept)).equals(before)).toBe(true);
  });

  it("puts it back when a new one cannot be made", () => {
    store.close();
    keys.failing = true;
    expect(refusal(() => startEmpty({ dir, keys: [keys] }, kept))).toContain("key_store");
    expect(has(DB_FILE)).toBe(true);
    expect(has(kept)).toBe(false);
  });
});
