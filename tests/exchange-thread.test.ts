/** Backups and imports in their thread, built as the app builds it, beside a store this process has open. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { beforeAll, expect, test, vi } from "vitest";
import { openDatabase } from "../src/core/db.ts";
import { KeyFile } from "../src/core/keys.ts";
import { userStore } from "../src/core/open.ts";
import { createTopic, projects } from "../src/core/store/records.ts";
import { Store } from "../src/core/store/store.ts";
import { backupWrap } from "../src/core/vault/backup.ts";
import { UnlockedVault } from "../src/core/vault/unlocked.ts";
import { ExchangeThread } from "../src/main/exchange-start.ts";
import type { Opening } from "../src/main/exchange-work.ts";
import { later, levels, refused, tempDir } from "./helpers.ts";

const secret = () => Buffer.from("four words of Alexandre");
let code: string;
beforeAll(async () => {
  code = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "acta-exchange-")), "exchange.cjs");
  await build({
    ...{ entryPoints: ["src/main/exchange-thread.ts"], outfile: code, bundle: true, platform: "node" },
    ...{ external: ["electron"], loader: { ".sql": "text" }, logLevel: "error" },
  });
  return () => fs.rmSync(path.dirname(code), { recursive: true, force: true });
});

/** A new data folder, open here, that the next thread takes for the user's. */
function here(): Store {
  const home = tempDir();
  for (const name of ["HOME", "LOCALAPPDATA", "XDG_DATA_HOME"]) vi.stubEnv(name, home);
  vi.stubEnv("ACTA_DEV_KEY_FILE", "1");
  const { dir } = userStore({ released: false });
  const store = Store.open({ dir, keys: [new KeyFile(dir)] });
  later(() => store.close());
  return store;
}
function thread(): ExchangeThread {
  const work = new ExchangeThread(code, { released: false, nativeDir: process.cwd() });
  later(() => work.end());
  return work;
}
const opening = (file: string): Opening => ({ path: file, passphrase: secret(), alone: false });

/** A backup of a store with `topics`, and with a vault that was unlocked. */
async function backup(topics = 1) {
  const store = here();
  const { project } = levels(store);
  store.write(() => {
    for (let n = 0; n < topics; n++) createTopic(store, { projectId: project, title: `Hedge ${n}` }, "human");
  });
  const vault = await UnlockedVault.create(store, [{ by: "password", secret: secret() }]);
  const target = path.join(tempDir(), "a.acta-backup");
  const passphrase = secret();
  const wrap = await backupWrap(vault, passphrase);
  const saved = await thread().save({ what: { projectId: null }, files: true, target, passphrase, wrap });
  // The caller's is its own to wipe.
  expect(passphrase).toEqual(secret());
  expect(saved).toMatchObject({ name: "a.acta-backup", projects: 1 });
  return { file: target, vault };
}

test("a backup goes out, and comes into another Acta that hears of it", async () => {
  const { file, vault } = await backup();
  const store = here();
  const work = thread();
  const wrong = work.open({ ...opening(file), passphrase: Buffer.from("another one") });
  await expect(wrong).rejects.toMatchObject({ code: "wrong_passphrase" });
  const { backup: found, key } = await work.open(opening(file));
  expect(found).toMatchObject({ projects: 1, report: { projects: { created: 1 }, vault: { kind: "adopted" } } });
  expect(key?.uuid).toBe(vault.uuid);
  expect(key?.key.some((byte) => byte !== 0)).toBe(true);
  expect((await work.preview(null)).report).toEqual(found.report);
  expect(projects(store)).toEqual([]);
  const before = store.dataVersion();
  const merged = await work.merge(null);
  expect(merged).toMatchObject({ hadAutomatic: false, vault: { uuid: vault.uuid } });
  expect(await work.missing()).toBe(0);
  expect(merged.report).toEqual(found.report);
  expect(projects(store)).toHaveLength(1);
  expect(store.dataVersion()).not.toBe(before);
});

test("one given up halfway keeps nothing, and lets go of the database", async () => {
  const { file } = await backup(1_000);
  const store = here();
  const { db } = openDatabase({ dir: store.dir, keys: [new KeyFile(store.dir)] });
  later(() => db.close());
  db.pragma("busy_timeout = 0");
  const free = () => db.exec("BEGIN IMMEDIATE; COMMIT");
  const work = thread();
  await work.open(opening(file));
  free();
  const merging = refused(work.merge(null));
  await vi.waitFor(() => expect(free).toThrow("locked"), { interval: 5, timeout: 10_000 });
  await work.end();
  free();
  expect(await merging).toMatch(/given up/);
  expect(await refused(work.preview(null))).toMatch(/given up/);
  free();
  expect(projects(store)).toEqual([]);
});
