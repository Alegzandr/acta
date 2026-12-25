/** The window's side of backups, imports, snapshots and reset, with made-up dialogs. */
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DB_FILE } from "../src/core/db.ts";
import { ActaError } from "../src/core/error.ts";
import { reportIntoEmpty } from "../src/core/exchange/import.ts";
import { MemoryKeyStore } from "../src/core/keys.ts";
import { unreadableName } from "../src/core/recover.ts";
import { addFolder } from "../src/core/store/folders.ts";
import { createProject, createTopic, projects } from "../src/core/store/records.ts";
import { Store } from "../src/core/store/store.ts";
import { createEntry, foreignKeys } from "../src/core/store/vault.ts";
import { type BackupKey, backupWrap, resealImported } from "../src/core/vault/backup.ts";
import { UnlockedVault } from "../src/core/vault/unlocked.ts";
import { LocalWork, NOTICE_KEY } from "../src/main/exchange-work.ts";
import type { VaultSession } from "../src/main/vault/session.ts";
import type { Lost, Notice } from "../src/shared/exchange.ts";
import type { Result } from "../src/shared/ipc.ts";
import { exported, openStore, refused, tempDir } from "./helpers.ts";

const chosen = vi.hoisted(() => ({ save: "", open: "", shown: [] as string[] }));
vi.mock("electron", () => ({
  app: { getPath: () => "/home/alexandre" },
  dialog: {
    showSaveDialog: async () => ({ filePath: chosen.save }),
    showOpenDialog: async () => ({ filePaths: chosen.open ? [chosen.open] : [] }),
  },
  shell: { showItemInFolder: (file: string) => chosen.shown.push(file) },
}));
const { ExchangeDesk, handleExchange, mayWrite } = await import("../src/main/exchange.ts");

/** On the test's own store, which stays open. */
class Here extends LocalWork {
  override async end(): Promise<void> {
    calls.push("work ended");
  }
}

const secret = () => Buffer.from("four words of Alexandre");
let dir: string;
let keys: MemoryKeyStore;
let calls: string[];
let reopened: { store?: Store | "empty"; notice?: Notice }[];
let installing: string | null;
let snapshotFails: boolean;
const opened = (store: Store | "empty" | undefined) => {
  if (!(store instanceof Store)) throw new Error("no store");
  return store;
};

function desk(store: Store | null, lost: Lost | null = null, vault: VaultSession | null = null) {
  return new ExchangeDesk({
    window: {} as never,
    dataChanged: (what) => calls.push(what?.folders ? "folders changed" : "changed"),
    installing: () => installing,
    restart: () => calls.push("restart"),
    snapshotFirst: async () => {
      if (snapshotFails) throw new Error("the snapshot could not be taken");
      calls.push("snapshot");
    },
    eraseSnapshots: async (records) => {
      calls.push(`erase ${JSON.stringify(records)}`);
      return { purged: true, snapshots: "gone", left: 0 };
    },
    work: () => new Here(() => store ?? openStore(dir, keys)),
    keepSettings: (on) => calls.push(on ? "settings on" : "settings off"),
    vault,
    config: { dir, keys: [keys] },
    reopen: (store, notice) => {
      reopened.push({ store, notice });
      return null;
    },
    ...{ store, lost },
  });
}

beforeEach(() => {
  dir = tempDir();
  keys = new MemoryKeyStore();
  calls = [];
  reopened = [];
  installing = null;
  snapshotFails = false;
  Object.assign(chosen, { save: "", open: "", shown: [] });
});

function first<T>([one]: T[]): T {
  if (one === undefined) throw new Error("there is none");
  return one;
}

/** A store with a project, and its backup. */
async function backedUp(): Promise<{ store: Store; file: string }> {
  const store = openStore();
  const projectId = createProject(store, { title: "Garden" }, "human");
  createTopic(store, { projectId, title: "Hedge" }, "human");
  const gone = path.join(tempDir(), "gone");
  fs.mkdirSync(gone);
  addFolder(store, { owner: { level: "project", id: projectId }, path: gone }, "human");
  fs.rmdirSync(gone);
  const file = path.join(tempDir(), "a.acta-backup");
  chosen.save = file;
  expect(await desk(store).backup(null, true, secret())).toEqual({
    ...{ name: "a.acta-backup", projects: 1, epics: 0, topics: 1 },
  });
  return { store, file };
}

describe("a document for a client", () => {
  const doc = { title: "Garden", author: "Alexandre", language: "en", blocks: [] };
  let asked = true;
  const handlers = new Map<string, (what: unknown) => Promise<Result<{ name: string } | null>>>();
  beforeEach(() =>
    handleExchange(
      desk(null),
      () => {},
      (channel, run) => void handlers.set(channel, run as never),
      () => asked,
    ),
  );
  const send = (what: object) => handlers.get("exchange.clientDoc")?.({ doc, format: "docx", name: "Garden", ...what });

  it("is written where asked, over the one before", async () => {
    expect(await send({})).toEqual({ ok: null });
    chosen.save = path.join(dir, "garden.docx");
    fs.writeFileSync(chosen.save, "before");
    expect(await send({})).toEqual({ ok: { name: "garden.docx" } });
    expect(fs.readFileSync(chosen.save).subarray(0, 2).toString()).toBe("PK");
    expect(fs.readdirSync(dir)).toEqual(["garden.docx"]);
    chosen.save = path.join(dir, "no such folder", "garden.docx");
    expect(await send({})).toMatchObject({ error: { code: "disk" } });
  });

  it("is refused when it is not one", async () => {
    chosen.save = path.join(dir, "garden.docx");
    for (const what of [{ doc: { ...doc, blocks: [{ kind: "script" }] } }, { format: "exe" }, { name: 1 }]) {
      expect(await send(what)).toMatchObject({ error: { code: "invalid" } });
    }
    asked = false;
    expect(await send({})).toMatchObject({ error: { code: "invalid" } });
    expect(fs.readdirSync(dir)).toEqual([]);
  });
});

describe("a backup", () => {
  it("is nothing without a place, and says so when the place refuses it", async () => {
    const store = openStore(dir, keys);
    expect(await desk(store).backup(null, true, secret())).toBeNull();
    chosen.save = path.join(dir, "no such folder", "a.acta-backup");
    expect(await refused(desk(store).backup(null, true, secret()))).toBe("disk: the file could not be written");
    expect(calls).toEqual(["work ended"]);
  });

  it("is imported in another Acta, after a preview that keeps nothing", async () => {
    const { file } = await backedUp();
    const store = openStore(dir, keys);
    const there = desk(store);
    chosen.open = file;
    expect(await there.choose()).toEqual({ name: "a.acta-backup", refused: null });
    expect(await refused(there.open(Buffer.from("another one")))).toMatch(/^wrong_passphrase/);
    const opened = await there.open(secret());
    expect(opened).toMatchObject({ projects: 1, report: { topics: { created: 1 } } });
    expect(projects(store)).toEqual([]);
    expect(await there.import(null)).toMatchObject({ missing: 1, report: { projects: { created: 1 } } });
    expect(projects(store).map(({ title }) => title)).toEqual(["Garden"]);
    expect(calls.slice(-3)).toEqual(["snapshot", "folders changed", "work ended"]);
    expect(store.snapshots()).toEqual([]);
    // Once: the file is let go.
    expect(await refused(there.import("own"))).toMatch(/^invalid/);
  });

  it("imports nothing without a snapshot", async () => {
    const { file } = await backedUp();
    const store = openStore(dir, keys);
    const there = desk(store);
    chosen.open = file;
    await there.choose();
    await there.open(secret());
    snapshotFails = true;
    expect(await refused(there.import(null))).toMatch(/could not be taken/);
    expect(projects(store)).toEqual([]);
  });

  it("closed while its passphrase is tried is not kept", async () => {
    const { file } = await backedUp();
    const there = desk(openStore(dir, keys));
    chosen.open = file;
    await there.choose();
    const opening = refused(there.open(secret()));
    there.close();
    expect(await opening).toMatch(/given up/);
    expect(await refused(there.import("own"))).toMatch(/^invalid/);
  });

  it("another file is refused before any passphrase", async () => {
    chosen.open = path.join(dir, "photo.jpg");
    fs.writeFileSync(chosen.open, "not a backup");
    const there = desk(openStore(tempDir()));
    expect(await there.choose()).toMatchObject({ name: "photo.jpg", refused: { code: "invalid" } });
    expect(await refused(there.open(secret()))).toMatch(/^invalid/);
  });
});

it("what may write waits for an import, a lock of the vault does not", () => {
  expect(mayWrite("call", "records.createTopic")).toBe(true);
  expect(mayWrite("call", "records.trees")).toBe(false);
  expect(mayWrite("vault", "setSecret")).toBe(true);
  expect(mayWrite("vault", "lock")).toBe(false);
  expect(mayWrite("sessions.start", null)).toBe(true);
  expect(mayWrite("exchange.import", null)).toBe(false);
  expect(mayWrite("preferences", {})).toBe(false);
});

it("ends its work when the dialog closes, when another file is chosen, and as Acta quits", async () => {
  const { file } = await backedUp();
  const there = desk(openStore(dir, keys));
  chosen.open = file;
  calls = [];
  await Promise.all([there.choose(), there.choose()]);
  expect(calls).toEqual(["work ended"]);
  expect(there.atWork).toBe(true);
  there.close();
  await vi.waitFor(() => expect(there.atWork).toBe(false));
  await there.choose();
  await there.stop();
  expect(there.atWork).toBe(false);
});

it("quitting does not wait for a drive that does not answer", async () => {
  const { file } = await backedUp();
  const there = desk(openStore(dir, keys));
  chosen.open = file;
  await there.choose();
  const end = vi.spyOn(Here.prototype, "end").mockReturnValue(new Promise(() => {}));
  await there.stop();
  end.mockRestore();
  expect(there.atWork).toBe(false);
});

describe("a backup of another vault", () => {
  const master = () => Buffer.from("master password of Alexandre");
  /** What the desk asks of the vault's session. */
  const sessionOf = (store: Store, vault: UnlockedVault, failing = false) =>
    ({
      backupWrap: (passphrase: Buffer) => backupWrap(vault, passphrase),
      resealImported: (...[file, key, report]: Parameters<VaultSession["resealImported"]>) =>
        !failing && store.write(() => resealImported(store, file, key, vault, report)),
      keepForUnlock: ({ key }: BackupKey) => calls.push(`kept ${key.some((byte) => byte !== 0)}`),
      adopt: () => calls.push("adopted"),
    }) as unknown as VaultSession;
  const withVault = async (store: Store) => {
    const projectId = createProject(store, { title: "Garden" }, "human");
    const vault = await UnlockedVault.create(store, [{ by: "password", secret: master() }]);
    const id = createEntry(store, { level: { projectId, epicId: null }, title: "Mail", kind: "login" }, "human");
    store.write(() => vault.setSecret(store, id, "password", Buffer.from("made up"), "human"));
    return vault;
  };

  it.each([false, true])("is sealed again under this one at once, or waits: %s", async (failing) => {
    const from = openStore();
    chosen.save = path.join(tempDir(), "a.acta-backup");
    await desk(from, null, sessionOf(from, await withVault(from))).backup(null, true, secret());
    const store = openStore(dir, keys);
    const there = desk(store, null, sessionOf(store, await withVault(store), failing));
    chosen.open = chosen.save;
    await there.choose();
    expect(await there.open(secret())).toMatchObject({ vault: { opened: true }, report: { vault: { kind: "other" } } });
    const imported = await there.import(null);
    expect(there.writing).toBeNull();
    expect(imported?.report.vault).toEqual({ kind: "other", waiting: failing ? 1 : 0 });
    expect(foreignKeys(store)).toHaveLength(failing ? 1 : 0);
    expect(calls.filter((call) => call.startsWith("kept"))).toEqual(failing ? ["kept true"] : []);
  });
});

it("says when an import may write, until it is over, failed or not", async () => {
  const { file } = await backedUp();
  const there = desk(openStore(dir, keys));
  chosen.open = file;
  await there.choose();
  expect(there.writing).toBeNull();
  const opening = refused(there.open(Buffer.from("another one")));
  await expect(there.writing).resolves.toBeUndefined();
  expect(await opening).toMatch(/^wrong_passphrase/);
  expect(there.writing).toBeNull();
});

it("counts for an empty Acta what an import there would create", () => {
  const store = openStore();
  const projectId = createProject(store, { title: "Garden" }, "human");
  createTopic(store, { projectId, title: "Hedge" }, "human");
  const report = reportIntoEmpty(exported(store));
  expect(report).toMatchObject({ projects: { created: 1 }, topics: { created: 1 }, notes: { created: 0 } });
});

it("a snapshot comes back at the next start, which says so once", () => {
  const store = openStore(dir, keys);
  createProject(store, { title: "Garden" }, "human");
  store.snapshot("daily");
  const { path: file, takenAt } = first(store.snapshots());
  createProject(store, { title: "Mistake" }, "human");
  expect(() => desk(store).restore("../acta.db")).toThrow(ActaError);
  desk(store).restore(path.basename(file));
  expect(calls).toEqual(["restart"]);
  expect(projects(store).map(({ title }) => title)).toEqual(["Garden"]);
  expect(JSON.parse(store.localValue(NOTICE_KEY) ?? "")).toEqual({ kind: "restored", at: takenAt });
});

describe("without the key", () => {
  const lose = (): Lost => {
    const store = Store.open({ dir, keys: [keys] });
    createProject(store, { title: "Lost" }, "human");
    store.close();
    keys = new MemoryKeyStore();
    return { file: path.join(dir, DB_FILE), keptAs: unreadableName(Date.now()), snapshot: null };
  };

  it("a backup starts a new database beside the unreadable one", async () => {
    const { file } = await backedUp();
    const lost = lose();
    const there = desk(null, lost);
    chosen.open = file;
    await there.choose();
    expect(await there.open(secret())).toMatchObject({ places: null, report: { topics: { created: 1 } } });
    expect(fs.existsSync(path.join(dir, lost.keptAs))).toBe(false);
    expect(await there.import(null)).toBeNull();
    // Said here, so not again at the next start.
    const { store: given, notice } = first(reopened);
    expect(opened(given).localValue(NOTICE_KEY)).toBeNull();
    const store = opened(given);
    expect(projects(store).map(({ title }) => title)).toEqual(["Garden"]);
    store.close();
    expect(notice).toMatchObject({ kind: "recovered", imported: { missing: 1 } });
    expect(fs.existsSync(path.join(dir, lost.keptAs))).toBe(true);
  });

  it("a recovery cut short is told at the next start", async () => {
    const { file } = await backedUp();
    const lost = lose();
    const there = desk(null, lost);
    chosen.open = file;
    await there.choose();
    await there.open(secret());
    const cut = Promise.withResolvers<never>();
    const merge = vi.spyOn(LocalWork.prototype, "merge").mockReturnValue(cut.promise);
    const importing = there.import(null);
    merge.mockRestore();
    const store = openStore(dir, keys);
    expect(JSON.parse(store.localValue(NOTICE_KEY) ?? "")).toEqual({ kind: "recovery_failed", keptAs: lost.keptAs });
    expect(reopened).toEqual([]);
    // Only to close the store it holds: Windows deletes no open file.
    cut.reject(new Error("the end"));
    await importing;
    opened(first(reopened).store).close();
  });

  it("a recovery that is whole is not told as failed, even when Acta quits before it hears of it", async () => {
    const { file } = await backedUp();
    const store = openStore(dir, keys);
    store.setLocalValue(NOTICE_KEY, "{}");
    const work = new Here(() => store);
    await work.open({ path: file, passphrase: secret(), alone: true });
    await work.merge(null);
    expect(projects(store)).toHaveLength(1);
    expect(store.localValue(NOTICE_KEY)).toBeNull();
  });

  it("a reset erases on the spot and goes on empty", async () => {
    lose();
    expect(
      await desk(null, { file: "", keptAs: "", snapshot: null }).reset({ signOut: false, voiceModels: false }, false),
    ).toBe(0);
    // The data of an earlier Acta is not brought over again.
    expect(reopened).toEqual([{ store: "empty", notice: undefined }]);
    expect(fs.existsSync(path.join(dir, DB_FILE))).toBe(false);
    expect(calls).toEqual([]);
  });

  it("a reset leaves alone a database that may still be opened", async () => {
    openStore(dir, keys).close();
    const reset = desk(null).reset({ signOut: false, voiceModels: false }, true);
    await expect(reset).rejects.toMatchObject({ code: "invalid" });
    expect(fs.existsSync(path.join(dir, DB_FILE))).toBe(true);
  });
});

it("a reset restarts Acta, and leaves the folders' settings alone meanwhile", async () => {
  expect(await desk(openStore(dir, keys)).reset({ signOut: false, voiceModels: false }, false)).toBe(0);
  expect(calls).toEqual(["settings off", "restart"]);
});

it("nothing that restarts Acta is written while an install runs", async () => {
  const store = openStore(dir, keys);
  createProject(store, { title: "Garden" }, "human");
  store.snapshot("daily");
  installing = "Git";
  const refused = { code: "disk", data: { problem: "installing", name: "Git" } };
  const there = desk(store);
  await expect(there.reset({ signOut: false, voiceModels: false }, false)).rejects.toMatchObject(refused);
  const [snapshot] = store.snapshots();
  expect(() => there.restore(path.basename(snapshot?.path ?? ""))).toThrow(expect.objectContaining(refused));
  expect(calls).toEqual([]);
  expect(fs.existsSync(path.join(dir, "reset-requested"))).toBe(false);
  store.close();
});

it("the page's arguments are checked, and windows need the user's own action", async () => {
  const channels = new Map<string, (...args: unknown[]) => unknown>();
  let asked = false;
  const store = openStore(dir, keys);
  handleExchange(
    desk(store),
    () => calls.push("retry"),
    (channel, action) => void channels.set(channel, action as never),
    () => asked,
  );
  const ask = async (channel: string, ...args: unknown[]) =>
    (await channels.get(channel)?.(...args)) as Result<unknown>;
  const wrong = { error: { code: "invalid" } };
  chosen.save = path.join(dir, "a.acta-backup");
  const what = { projectId: null, files: true, passphrase: "four words of Alexandre" };
  expect(await ask("exchange.backup", what)).toMatchObject(wrong);
  expect(await ask("exchange.reset", {}, true)).toMatchObject(wrong);
  expect(await ask("exchange.startEmpty")).toMatchObject(wrong);
  asked = true;
  expect(await ask("exchange.backup", { ...what, projectId: "1" })).toMatchObject(wrong);
  expect(await ask("exchange.backup", { ...what, passphrase: undefined })).toMatchObject(wrong);
  expect(await ask("exchange.handover", { ...what, projectId: 1, epics: [], topics: ["1"] })).toMatchObject(wrong);
  expect(await ask("exchange.restore", 3)).toMatchObject(wrong);
  expect(await ask("exchange.startEmpty")).toMatchObject(wrong);
  expect(fs.existsSync(chosen.save)).toBe(false);
  expect(await ask("exchange.backup", what)).toMatchObject({ ok: { name: "a.acta-backup" } });
});

it("deletes the snapshots on the user's own press only, with records of the trash only", async () => {
  const store = openStore(dir, keys);
  let asked = true;
  const handlers = new Map<string, (records: unknown) => Promise<Result<unknown>>>();
  handleExchange(
    desk(store),
    () => {},
    (channel, run) => void handlers.set(channel, run as never),
    () => asked,
  );
  const send = (records: unknown) => handlers.get("exchange.eraseSnapshots")?.(records);
  const records = [
    { kind: "project", id: 1 },
    { kind: "import", id: 2 },
  ];
  expect(await send(records)).toEqual({ ok: { purged: true, snapshots: "gone", left: 0 } });
  expect(calls).toEqual([`erase ${JSON.stringify(records)}`, "folders changed"]);
  for (const wrong of [null, [{ kind: "constructor", id: 1 }], [{ kind: "topic", id: "1" }], [null]]) {
    expect(await send(wrong)).toMatchObject({ error: { code: "invalid" } });
  }
  asked = false;
  expect(await send([])).toMatchObject({ error: { code: "invalid" } });
  expect(calls).toHaveLength(2);
});

it("lets Acta quit only once the snapshots are gone", async () => {
  const of = desk(openStore(dir, keys));
  const erasing = of.eraseSnapshots([]);
  expect(of.atWork).toBe(true);
  await of.stop();
  await erasing;
  expect(of.atWork).toBe(false);
});
