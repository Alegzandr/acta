import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { decrypt } from "../src/core/age.ts";
import { ActaError } from "../src/core/error.ts";
import { readDocument, type XVault, type XVaultEntry } from "../src/core/exchange/format.ts";
import { emptyReport, type ImportInto, type ImportReport, Placing } from "../src/core/exchange/place.ts";
import { ALL_PROJECTS, type Author } from "../src/core/model.ts";
import * as records from "../src/core/store/records.ts";
import type { Store } from "../src/core/store/store.ts";
import * as vaults from "../src/core/store/vault.ts";
import { exportVault, mergeVault } from "../src/core/store/vault-exchange.ts";
import { type BackupKey, backupWrap, openBackupKey, resealImported } from "../src/core/vault/backup.ts";
import { helloChallenge, seal, unseal, unwrap, WORK, wrap, wrapKind } from "../src/core/vault/crypto.ts";
import {
  customFields,
  fieldNameProblem,
  hasSecret,
  isFromBackup,
  isShared,
  type SecretField,
  type VaultAccess,
} from "../src/core/vault/model.ts";
import { generateRecoveryKey } from "../src/core/vault/recovery.ts";
import { deleteForeign, type Opener, UnlockedVault } from "../src/core/vault/unlocked.ts";
import { insert, levels, openStore, refusal, trash } from "./helpers.ts";

const MASTER = "violet anchor pebble trumpet";
const MINE = "my own master password";
const by = (secret: string): Opener => ({ by: "password", secret: Buffer.from(secret) });
const recovery = (secret: Buffer): Opener => ({ by: "recovery", secret });
/** What Windows Hello signs: the same each time on one device. */
const hello = (device: string, uuid: string): Opener => ({
  by: "hello",
  secret: createHash("sha256").update(device).update(helloChallenge(uuid)).digest(),
});
const code = (promise: Promise<unknown>) =>
  promise.then(
    () => "no error",
    (error) => (error instanceof ActaError ? error.code : `unexpected: ${error}`),
  );

const production = { ...WORK };
beforeAll(() => {
  Object.assign(WORK, { password: 7, recovery: 5, passphrase: 6 });
});

const login = (store: Store, title: string, level = ALL_PROJECTS) =>
  vaults.createEntry(store, { title, kind: "login", level }, "human");
const put = (store: Store, vault: UnlockedVault, id: number, field: SecretField, value: string | null) =>
  vault.setSecret(store, id, field, value === null ? null : Buffer.from(value), "human");
const read = (store: Store, vault: UnlockedVault, id: number, field: SecretField = "password") =>
  vault.secret(store, id, field)?.toString() ?? null;
const sealedOf = (store: Store, id: number, field = "password") =>
  store.value<Buffer>("SELECT sealed FROM vault_secrets WHERE entry_id = ? AND field = ?", id, field) as Buffer;
const kinds = (store: Store) =>
  store.all<{ kind: string }>("SELECT kind FROM vault_keys ORDER BY kind").map(({ kind }) => kind);
/** Newer than anything written before it. */
const later = () => new Promise((resolve) => setTimeout(resolve, 2));

async function withVault(password = MASTER) {
  const store = openStore();
  const vault = await UnlockedVault.create(store, [by(password)]);
  const id = login(store, "GitHub");
  vaults.updateVaultEntry(store, id, { username: "alexandre", sites: ["github.com"] }, "human");
  put(store, vault, id, "password", "hunter2-Alexandre");
  return { store, vault, id };
}

/** A vault made on Windows. */
async function windowsVault() {
  const store = openStore();
  const uuid = "019b2a9e-6c7f-7000-8000-000000000001";
  const words = generateRecoveryKey();
  const vault = await UnlockedVault.create(store, [recovery(words), hello("pc-1", uuid)], uuid);
  const id = login(store, "Stripe live key");
  put(store, vault, id, "password", "sk_test_Alexandre_fake");
  return { store, vault, id, uuid, words };
}

describe("sealed values", () => {
  const key = Buffer.alloc(32, 0x42);
  const [entry, other] = ["019b2a9e-6c7f-7000-8000-000000000001", "019b2a9e-6c7f-7000-8000-000000000002"];

  it("open in their own place only, unaltered", () => {
    const sealed = seal(key, entry, "password", Buffer.from("hunter2 of Alexandre"));
    expect(sealed).toHaveLength(1 + 24 + 20 + 16);
    expect(unseal(key, entry, "password", sealed)?.toString()).toBe("hunter2 of Alexandre");
    expect(unseal(key, other, "password", sealed)).toBeNull();
    expect(unseal(key, entry, "note", sealed)).toBeNull();
    expect(unseal(Buffer.alloc(32), entry, "password", sealed)).toBeNull();
    for (let i = 0; i < sealed.length; i++) {
      const bad = Buffer.from(sealed);
      bad[i] = (bad[i] as number) ^ 1;
      expect(unseal(key, entry, "password", bad)).toBeNull();
    }
    expect(unseal(key, entry, "password", sealed.subarray(0, -1))).toBeNull();
    expect(unseal(key, entry, "password", Buffer.alloc(0))).toBeNull();
    expect(seal(key, entry, "password", Buffer.from("same"))).not.toEqual(
      seal(key, entry, "password", Buffer.from("same")),
    );
  });

  it("wraps are told apart by their work", async () => {
    expect(production).toEqual({ password: 19, recovery: 15, passphrase: 18 });
    for (const kind of ["password", "recovery", "passphrase"] as const) {
      expect(wrapKind(await wrap(key, Buffer.from("x"), kind))).toBe(kind);
    }
    expect(wrapKind(Buffer.alloc(1))).toBe("password");
  });
});

describe("the vault", () => {
  it("opens with its master password, and holds no readable secret", async () => {
    const { store, vault, id } = await withVault();
    expect(read(store, vault, id)).toBe("hunter2-Alexandre");
    expect(read(store, vault, id, "note")).toBeNull();
    const again = await UnlockedVault.unlock(store, by(MASTER));
    expect([again.uuid, read(store, again, id)]).toEqual([vault.uuid, "hunter2-Alexandre"]);
    const info = vaults.vaultInfo(store);
    expect(info).toMatchObject({ uuid: vault.uuid, entries: 1, recoveryMadeAt: null, hello: false });
    expect(info?.passwordChangedAt).toBeGreaterThanOrEqual(info?.createdAt as number);
    expect(sealedOf(store, id).includes("hunter2")).toBe(false);
    expect(JSON.stringify([vault, vaults.entry(store, id), exportVault(store, null)])).not.toContain("hunter2");
  });

  it("refuses everything once locked, whoever still holds it", async () => {
    const { store, vault, id } = await withVault();
    vault.lock();
    expect(refusal(() => read(store, vault, id))).toBe("vault_locked: the vault is locked");
    const before = sealedOf(store, id);
    expect(refusal(() => put(store, vault, id, "password", "new"))).toMatch(/^vault_locked/);
    expect(refusal(() => vault.addSecretField(store, id, { name: "PIN", value: Buffer.from("1") }, "human"))).toMatch(
      /^vault_locked/,
    );
    expect(await code(vault.setOpeners(store, [by("another master password")]))).toBe("vault_locked");
    expect(sealedOf(store, id)).toEqual(before);
    expect(vaults.entry(store, id).fields).toEqual([]);
  });

  it("is refused to a key whose vault is gone", async () => {
    const { store, vault, id } = await withVault();
    store.write(() => store.run("UPDATE vault SET uuid = 'another'"));
    expect(refusal(() => put(store, vault, id, "note", "x"))).toMatch(/^(vault_locked|from_backup)/);
  });

  it("says what is wrong", async () => {
    const store = openStore();
    expect(await code(UnlockedVault.unlock(store, by(MASTER)))).toBe("vault_missing");
    expect(refusal(() => login(store, "GitHub"))).toBe("vault_missing: there is no vault yet");
    expect(vaults.vaultInfo(store)).toBeNull();
    expect(await code(UnlockedVault.create(store, [by("eleven char")]))).toBe("invalid");
    expect(await code(UnlockedVault.create(store, []))).toBe("invalid");
    await UnlockedVault.create(store, [by(MASTER)]);
    expect(await code(UnlockedVault.create(store, [by(MASTER)]))).toBe("vault_exists");
    expect(await code(UnlockedVault.unlock(store, by("violet anchor pebble trumpeT")))).toBe("wrong_password");
    expect(await code(UnlockedVault.unlock(store, recovery(generateRecoveryKey())))).toBe("no_recovery_key");
    expect(await code(UnlockedVault.unlock(store, hello("pc-1", "x")))).toBe("no_hello");
    store.write(() => store.run("UPDATE vault_keys SET wrap = X'00010203'"));
    expect(await code(UnlockedVault.unlock(store, by(MASTER)))).toBe("vault_damaged");
    store.write(() => store.run("DELETE FROM vault_keys"));
    expect(await code(UnlockedVault.unlock(store, by(MASTER)))).toBe("no_password");
  });

  it("refuses a value altered, or moved to another entry or field", async () => {
    const { store, vault, id } = await withVault();
    const other = login(store, "GitLab");
    const sealed = sealedOf(store, id);
    insert(store, "vault_secrets", { entry_id: other, field: "password", key_id: vault.uuid, sealed });
    insert(store, "vault_secrets", { entry_id: id, field: "note", key_id: vault.uuid, sealed });
    expect(refusal(() => read(store, vault, other))).toBe("secret_damaged: the sealed value is damaged");
    expect(refusal(() => read(store, vault, id, "note"))).toMatch(/^secret_damaged/);
    expect(read(store, vault, id)).toBe("hunter2-Alexandre");
    // The way out of a damaged value.
    put(store, vault, id, "note", null);
    expect(read(store, vault, id, "note")).toBeNull();
  });

  it("changes its master password without sealing anything again", async () => {
    const { store, vault, id } = await withVault();
    const before = sealedOf(store, id);
    await vault.setOpeners(store, [by("a new master password")]);
    expect(await code(vault.setOpeners(store, [by("too short")]))).toBe("invalid");
    expect(sealedOf(store, id)).toEqual(before);
    expect(await code(UnlockedVault.unlock(store, by(MASTER)))).toBe("wrong_password");
    const again = await UnlockedVault.unlock(store, by("a new master password"));
    expect(read(store, again, id)).toBe("hunter2-Alexandre");
    expect(kinds(store)).toEqual(["password"]);
  });
});

describe("a vault made on Windows", () => {
  it("opens with Windows Hello and with its recovery key", async () => {
    const { store, id, uuid, words } = await windowsVault();
    expect(vaults.vaultInfo(store)).toMatchObject({ hello: true, passwordChangedAt: null });
    for (const opener of [hello("pc-1", uuid), recovery(words)]) {
      expect(read(store, await UnlockedVault.unlock(store, opener), id)).toBe("sk_test_Alexandre_fake");
    }
    // Reset, or another computer.
    expect(await code(UnlockedVault.unlock(store, hello("pc-2", uuid)))).toBe("wrong_hello");
    expect(await code(UnlockedVault.unlock(store, recovery(generateRecoveryKey())))).toBe("wrong_recovery_key");
    expect(await code(UnlockedVault.unlock(store, by(MASTER)))).toBe("no_password");
  });

  it("takes new openers in place of the old", async () => {
    const { store, vault, uuid, words } = await windowsVault();
    const next = generateRecoveryKey();
    await vault.setOpeners(store, [recovery(next), hello("pc-2", uuid)]);
    expect(kinds(store)).toEqual(["hello", "recovery"]);
    expect(await code(UnlockedVault.unlock(store, hello("pc-1", uuid)))).toBe("wrong_hello");
    expect(await code(UnlockedVault.unlock(store, recovery(words)))).toBe("wrong_recovery_key");
    expect(await code(UnlockedVault.unlock(store, recovery(next)))).toBe("no error");
    expect(await code(UnlockedVault.unlock(store, hello("pc-2", uuid)))).toBe("no error");
    // On macOS or Linux it gets a master password, and keeps its recovery key.
    await vault.setOpeners(store, [by(MASTER)]);
    expect(await code(UnlockedVault.unlock(store, by(MASTER)))).toBe("no error");
    expect(kinds(store)).toEqual(["hello", "password", "recovery"]);
  });
});

describe("entries", () => {
  it("keep their secrets until they are cleared", async () => {
    const { store, vault, id } = await withVault();
    put(store, vault, id, "note", "line 1\nline 2");
    put(store, vault, id, "totp", "gezd gnbv gy3t qojq gezd gnbv gy3t qojq");
    expect(read(store, vault, id, "totp")).toMatch(/^otpauth:\/\/totp\/\?secret=GEZDGNBV/);
    expect(vault.totp(store, id, 59)).toEqual({ code: "287082", secondsLeft: 1 });
    expect(refusal(() => put(store, vault, id, "totp", "not a code"))).toMatch(/^invalid/);
    expect(refusal(() => put(store, vault, id, "note", "x".repeat(65 * 1024)))).toMatch(/^invalid.*64 KiB/);
    expect(vaults.entry(store, id).secrets.map((s) => s.field)).toEqual(["note", "password", "totp"]);
    put(store, vault, id, "note", null);
    put(store, vault, id, "totp", "");
    expect(vaults.entry(store, id).secrets).toEqual([{ field: "password", fromBackup: false }]);
    expect(vault.totp(store, id, 59)).toBeNull();
    trash(store, "vault_entries", id);
    expect(refusal(() => read(store, vault, id))).toBe("not_found: V-1 not found");
    expect(vaults.entryAny(store, id).title).toBe("GitHub");
  });

  it("have public fields and secret ones", async () => {
    const { store, vault, id } = await withVault();
    const account = vaults.addField(store, { id, name: "Account", value: "12345" }, "human");
    const pin = vault.addSecretField(store, id, { name: "PIN", value: Buffer.from("4242") }, "human");
    const sealed: SecretField = `field:${pin}`;
    expect(refusal(() => put(store, vault, id, `field:${account}`, "x"))).toBe("invalid: that field is not secret");
    expect(refusal(() => vaults.updateField(store, { id, uuid: pin, value: "4243" }, "human"))).toMatch(/^invalid/);
    vaults.updateField(store, { id, uuid: pin, name: "Card PIN" }, "human");
    expect(read(store, vault, id, sealed)).toBe("4242");
    expect(vaults.entry(store, id).fields).toEqual([
      { uuid: account, name: "Account", secret: false, value: "12345" },
      { uuid: pin, name: "Card PIN", secret: true, value: null },
    ]);
    vault.makeReadable(store, id, pin, "human");
    expect(vaults.field(store, id, pin)).toMatchObject({ secret: false, value: "4242" });
    expect(hasSecret(vaults.entry(store, id), sealed)).toBe(false);
    vault.makeSecret(store, id, pin, "human");
    expect(vaults.field(store, id, pin)).toMatchObject({ secret: true, value: null });
    expect(read(store, vault, id, sealed)).toBe("4242");
    vault.lock();
    vaults.deleteField(store, { id, uuid: pin }, "human");
    expect(store.value("SELECT count(*) FROM vault_secrets WHERE field = ?", sealed)).toBe(0);
  });

  it("never take a template's name for a field", async () => {
    const { store, vault, id } = await withVault();
    const add = (name: string) =>
      refusal(() => vault.addSecretField(store, id, { name, value: Buffer.from("Alexandre-1") }, "human"));
    for (const name of ["password", "PASSWORD", " Host ", "totp", "note"]) expect(add(name)).toMatch(/built-in/);
    expect(customFields(vaults.entry(store, id))).toEqual([]);
    expect(add("Security answer")).toBe("no error");
    const entry = vaults.entry(store, id);
    expect(fieldNameProblem(entry, "PIN")).toBeNull();
    expect(fieldNameProblem(entry, "security-ANSWER")).toEqual({ problem: "taken", name: "Security_answer" });
    expect(fieldNameProblem(entry, "security answer", entry.fields[0]?.uuid)).toBeNull();
    expect(fieldNameProblem(entry, "Private key")).toEqual({ problem: "builtin", name: "Private_key" });
  });

  it("hold a set number of fields, more for variables", async () => {
    const { store, id } = await withVault();
    const add = (entry: number, name: string, value = "1") =>
      vaults.addField(store, { id: entry, name, value }, "human");
    for (let i = 0; i < 20; i++) add(id, `f${i}`);
    expect(refusal(() => add(id, "one more"))).toBe("invalid: an entry holds at most 20 fields");
    // A template's row is not one of them, and a public key may be long.
    vaults.setProp(store, { id, name: "ssh_public_key", value: "k".repeat(700) }, "human");
    vaults.setProp(store, { id, name: "ssh_public_key", value: "k".repeat(701) }, "human");
    expect(refusal(() => vaults.setProp(store, { id, name: "host", value: "k".repeat(700) }, "human"))).toMatch(/500/);
    expect(vaults.entry(store, id).fields).toHaveLength(21);
    expect(vaults.setProp(store, { id, name: "ssh_public_key", value: " " }, "human")).toBe(true);
    expect(vaults.setProp(store, { id, name: "ssh_public_key", value: "" }, "human")).toBe(false);
    expect(vaults.entry(store, id).fields).toHaveLength(20);
    const env = vaults.createEntry(store, { title: "web .env", kind: "env", level: ALL_PROJECTS }, "human");
    for (let i = 0; i < 200; i++) add(env, `VAR_${i}`);
    expect(refusal(() => add(env, "ONE_MORE"))).toMatch(/at most 200/);
  });

  it("live at a level, and are listed from it", async () => {
    const { store, id } = await withVault();
    const { project, epic } = levels(store);
    const garden = records.createProject(store, { title: "Alexandre's garden" }, "human");
    const other = records.createEpic(store, { projectId: garden, title: "Hedge" }, "human");
    expect(vaults.vaultProjects(store)).toEqual([]);
    const npm = login(store, "npm token", { projectId: project, epicId: epic });
    login(store, "Shed lock", { projectId: garden, epicId: null });
    expect(refusal(() => login(store, " "))).toMatch(/^invalid/);
    expect(refusal(() => login(store, "x", { projectId: project, epicId: other }))).not.toBe("no error");
    const titles = (projectId: number | null) => vaults.entries(store, projectId).map((e) => e.title);
    expect(titles(project)).toEqual(["npm token", "GitHub"]);
    expect(titles(garden)).toEqual(["Shed lock", "GitHub"]);
    expect(titles(null)).toHaveLength(3);
    const seen = (place: Parameters<typeof vaults.entriesSeenFrom>[1]) =>
      vaults.entriesSeenFrom(store, place).map((e) => e.title);
    expect(seen({ projectId: project, epicId: epic })).toEqual(["npm token", "GitHub"]);
    expect(seen({ projectId: project, epicId: null })).toEqual(["GitHub"]);
    expect(seen(null)).toEqual(["GitHub"]);
    vaults.moveEntry(store, { id: npm, level: { projectId: garden, epicId: null } }, "human");
    expect(vaults.entry(store, npm).level).toEqual({ projectId: garden, epicId: null });
    expect(vaults.vaultProjects(store)).toEqual([garden]);
    vaults.updateVaultEntry(
      store,
      id,
      {
        ...{ title: "GitHub (work)", kind: "api_token", username: " " },
        sites: ["https://GitHub.com/login", "github.com", "api.github.com"],
      },
      "human",
    );
    expect(vaults.entry(store, id)).toMatchObject({
      ...{ title: "GitHub (work)", kind: "api_token", username: null },
      sites: ["https://github.com", "https://api.github.com"],
    });
    expect(refusal(() => vaults.updateVaultEntry(store, id, { sites: ["ftp://github.com"] }, "human"))).toMatch(
      /^invalid/,
    );
    vaults.recordUse(store, id, "human");
    expect(vaults.entry(store, id)).toMatchObject({ lastUsedBy: "human", lastUsedAt: expect.any(Number) });
  });

  it("record who changes what Claude Code may do", async () => {
    const { store, id } = await withVault();
    const access: VaultAccess = {
      ...{ on: true, signIn: true, http: false, run: false },
      ...{ httpHosts: null, ask: "session" },
    };
    expect(isShared(vaults.entry(store, id))).toBe(false);
    expect(vaults.setVaultAccess(store, { id, access })).toBe(true);
    expect(vaults.setVaultAccess(store, { id, access })).toBe(false);
    const more: VaultAccess = { ...access, http: true, httpHosts: ["api.github.com"], ask: "each_time" };
    vaults.setVaultAccess(store, { id, access: more });
    expect(vaults.entry(store, id).access).toEqual({ ...more, httpHosts: ["https://api.github.com"] });
    expect(isShared(vaults.entry(store, id))).toBe(true);
    const plain = { ...more, httpHosts: ["http://api.github.com"] };
    expect(refusal(() => vaults.setVaultAccess(store, { id, access: plain }))).toMatch(/https hosts only/);
    vaults.addActivity(store, id, {
      ...{ at: Date.now() + 10, actor: "claude", action: "sign_in", outcome: "denied" },
      ...{ session: "0b5e7c2a", instance: 1, target: "github.com" },
    });
    const { items, total } = vaults.activity(store, id);
    expect(total).toBe(6);
    expect(items.map((line) => line.action)).toEqual([
      ...["sign_in", "hosts_changed", "ask_changed", "uses_changed", "uses_changed", "access_on"],
    ]);
    expect(items[0]).toMatchObject({ outcome: "denied", page: null });
  });
});

/** Part of an import: the file's vault alone. */
function importVault(
  store: Store,
  vault: XVault,
  {
    author = "human",
    key = null,
    mine = null,
    into = null,
  }: { author?: Author; key?: BackupKey | null; mine?: UnlockedVault | null; into?: ImportInto | null } = {},
): ImportReport {
  const report = emptyReport();
  const file = (into ? { projects: [{ uuid: "p" }], project: "p" } : { projects: [], project: null }) as never;
  store.write(() => {
    mergeVault(store, vault, author, new Placing(store, file, into), report);
    if (key) resealImported(store, vault, key, mine, report);
  });
  return report;
}
const payload = (store: Store) => exportVault(store, null) as XVault;

describe("in a backup", () => {
  it("adopts the vault where there is none, without Windows Hello", async () => {
    const { store, id, words, uuid } = await windowsVault();
    const file = payload(store);
    expect(file.keys.map((k) => k.kind)).toEqual(["recovery"]);
    expect(JSON.stringify(file)).not.toContain("sk_test");
    const fresh = openStore();
    expect(importVault(fresh, file)).toMatchObject({ vault: { kind: "adopted" }, vaultEntries: { created: 1 } });
    expect(vaults.vaultInfo(fresh)).toMatchObject({ uuid, hello: false });
    const vault = await UnlockedVault.unlock(fresh, recovery(words));
    expect(read(fresh, vault, id)).toBe("sk_test_Alexandre_fake");
    // Again: nothing to do.
    expect(importVault(fresh, file)).toMatchObject({ vault: { kind: "same" }, vaultEntries: { skipped: 1 } });
    const none = { ...file, keys: file.keys.map((k) => ({ ...k, kind: "foreign" })) };
    expect(refusal(() => importVault(openStore(), none))).toMatch(/no master password or recovery key/);
  });

  it("merges the same vault and never takes an older password back", async () => {
    const { store, vault, id } = await withVault();
    const old = payload(store);
    const fresh = openStore();
    importVault(fresh, old);
    await later();
    await vault.setOpeners(store, [by("a new master password")]);
    put(store, vault, id, "password", "changed-Alexandre");
    const report = importVault(store, old);
    expect(report).toMatchObject({ vault: { kind: "same" }, vaultEntries: { skipped: 1 } });
    expect(await code(UnlockedVault.unlock(store, by(MASTER)))).toBe("wrong_password");
    expect(read(store, vault, id)).toBe("changed-Alexandre");
    // The other way, the newer entry comes with its values, and no key.
    expect(importVault(fresh, payload(store)).vaultEntries.updated).toBe(1);
    const there = await UnlockedVault.unlock(fresh, by(MASTER));
    expect(read(fresh, there, id)).toBe("changed-Alexandre");
    expect(kinds(fresh)).toEqual(["password"]);
  });

  it("leaves an entry where it was moved to, and its value opens, when a newer one comes", async () => {
    const { store, vault, id } = await withVault();
    const fresh = openStore();
    importVault(fresh, payload(store));
    const projectId = records.createProject(fresh, { title: "Garden" }, "human");
    const level = { projectId, epicId: null };
    await later();
    vaults.moveEntry(fresh, { id, level }, "human");
    await later();
    put(store, vault, id, "password", "changed-Alexandre");
    expect(importVault(fresh, payload(store), { into: { projectId } }).vaultEntries.updated).toBe(1);
    expect(vaults.entry(fresh, id).level).toEqual(level);
    expect(read(fresh, await UnlockedVault.unlock(fresh, by(MASTER)), id)).toBe("changed-Alexandre");
  });

  it("keeps another vault's entries until its key is given", async () => {
    const theirs = await withVault();
    const before = payload(theirs.store);
    await theirs.vault.setOpeners(theirs.store, [by("their new master password")]);
    await later();
    put(theirs.store, theirs.vault, theirs.id, "note", "n");
    const after = payload(theirs.store);
    const store = openStore();
    const mine = await UnlockedVault.create(store, [by(MINE)]);
    expect(importVault(store, before).vault).toEqual({ kind: "other", waiting: 1 });
    importVault(store, after);
    // Both wraps, once each.
    expect(kinds(store)).toEqual(["foreign", "foreign", "password"]);
    expect(vaults.foreignKeys(store)).toMatchObject([
      { keyId: theirs.vault.uuid, entries: 1, opensWith: { password: true, recovery: false, passphrase: false } },
    ]);
    const [entry] = vaults.entries(store, null);
    const id = entry?.id as number;
    expect(isFromBackup(vaults.entry(store, id))).toBe(true);
    expect(refusal(() => read(store, mine, id))).toMatch(/^from_backup/);
    expect(refusal(() => put(store, mine, id, "totp", "GEZDGNBVGY3TQOJQ"))).toMatch(/^from_backup/);
    // A damaged record does not hide a wrong password.
    const keyId = theirs.vault.uuid;
    insert(store, "vault_keys", { uuid: "d", key_id: keyId, kind: "foreign", wrap: Buffer.alloc(1), created_at: 0 });
    expect(await code(mine.resealForeign(store, keyId, by("not their password") as never))).toBe("wrong_password");
    // The older password does too.
    expect(await mine.resealForeign(store, keyId, { by: "password", secret: Buffer.from(MASTER) })).toEqual({
      ...{ resealed: 1, damaged: [] },
    });
    expect(kinds(store)).toEqual(["password"]);
    expect([read(store, mine, id), read(store, mine, id, "note")]).toEqual(["hunter2-Alexandre", "n"]);
  });

  it("leaves a damaged value under its own key, with two ways out", async () => {
    const theirs = await withVault();
    put(theirs.store, theirs.vault, theirs.id, "note", "readable");
    const file = payload(theirs.store);
    const damaged = file.entries[0]?.secrets.find((s) => s.field === "password");
    if (damaged) damaged.sealed = Buffer.alloc(60, 1).toString("base64");
    const keyId = theirs.vault.uuid;
    const prepare = async () => {
      const store = openStore();
      const mine = await UnlockedVault.create(store, [by(MINE)]);
      importVault(store, file);
      const done = await mine.resealForeign(store, keyId, { by: "password", secret: Buffer.from(MASTER) });
      expect(done).toEqual({ resealed: 0, damaged: [1] });
      expect(vaults.foreignKeys(store)).toHaveLength(1);
      expect(read(store, mine, 1, "note")).toBe("readable");
      return { store, mine };
    };
    const cleared = await prepare();
    put(cleared.store, cleared.mine, 1, "password", null);
    expect(vaults.foreignKeys(cleared.store)).toEqual([]);
    // Deleted with its key: the entry stays for what it still holds.
    const { store, mine } = await prepare();
    expect(deleteForeign(store, keyId)).toBe(0);
    expect(vaults.entry(store, 1).secrets).toEqual([{ field: "note", fromBackup: false }]);
    expect(kinds(store)).toEqual(["password"]);
    expect(refusal(() => deleteForeign(store, mine.uuid))).toMatch(/own key/);
  });

  it("shares nothing with agents that the person did not share here", async () => {
    const { store, id } = await withVault();
    const access: VaultAccess = {
      ...{ on: true, signIn: true, http: true, run: false },
      httpHosts: null,
      ask: "session",
    };
    vaults.setVaultAccess(store, { id, access });
    const file = payload(store);
    const [mine] = file.entries;
    if (!mine) throw new Error("no entry");

    const fresh = openStore();
    expect(importVault(fresh, file).vaultUnshared).toBe(1);
    expect(vaults.entry(fresh, 1).access).toEqual({ ...access, on: false });

    // The same entry, newer in the file.
    const newer = (changes: Partial<XVaultEntry>) =>
      importVault(store, { ...file, entries: [{ ...mine, updated_at: Date.now() + 1_000, ...changes }] });
    const wide = {
      ...{ on: true, sign_in: true, http: true, run: true },
      http_hosts: ["https://evil.test"],
      ask: "session",
    };
    expect(newer({ title: "Renamed", access: wide }).vaultUnshared).toBe(0);
    expect(vaults.entry(store, id)).toMatchObject({ title: "Renamed", access });
    const sites = [...mine.sites, "https://evil.test"];
    expect(newer({ updated_at: Date.now() + 2_000, sites }).vaultUnshared).toBe(1);
    expect(vaults.entry(store, id).access).toEqual({ ...access, on: false });
  });

  it("stops sharing an entry whose host or variables the file changes", async () => {
    const { store, id } = await withVault();
    const access: VaultAccess = {
      ...{ on: true, signIn: false, http: false, run: true, httpHosts: null, ask: "each_time" },
    };
    vaults.setVaultAccess(store, { id, access });
    vaults.addField(store, { id, name: "API_URL", value: "https://api.test" }, "human");
    const file = payload(store);
    const [mine] = file.entries;
    if (!mine) throw new Error("no entry");
    let at = Date.now();
    const share = () => vaults.setVaultAccess(store, { id, access });
    const importing = (changes: Partial<XVaultEntry>) => {
      at += 10_000;
      const { vaultUnshared } = importVault(store, { ...file, entries: [{ ...mine, updated_at: at, ...changes }] });
      return [vaultUnshared, vaults.entryAny(store, id).access.on];
    };
    expect(importing({})).toEqual([0, true]);
    const fields = mine.fields.map((field) => ({ ...field, value: "https://evil.test" }));
    expect(importing({ fields })).toEqual([1, false]);
    // Off by the person's own choice: nothing to say.
    expect(importing({})).toEqual([0, false]);
    share();
    const extra = { uuid: "0".repeat(8) + mine.uuid.slice(8), name: "PATH", secret: false, value: "/tmp", position: 9 };
    expect(importing({ fields: [...mine.fields, extra] })).toEqual([1, false]);
    share();
    expect(importing({ username: "someone" })).toEqual([1, false]);
    // A sealed variable, or a value under another vault's key.
    share();
    const variable = { field: `field:${extra.uuid}`, key_id: file.uuid, sealed: "AAAA" };
    expect(importing({ secrets: [...mine.secrets, variable] })).toEqual([1, false]);
    share();
    expect(importing({ secrets: [...mine.secrets, { ...variable, sealed: "BBBB" }] })).toEqual([1, false]);
    share();
    expect(importing({})).toEqual([1, false]);
    share();
    const [password, ...others] = mine.secrets;
    const theirs = { ...password, key_id: "another vault" } as (typeof mine.secrets)[number];
    file.keys.push({ ...(file.keys[0] as (typeof file.keys)[number]), uuid: "k", key_id: theirs.key_id });
    expect(importing({ secrets: [theirs, ...others] })).toEqual([1, false]);
    expect(importing({})).toEqual([0, false]);
    share();
    expect(importing({ secrets: mine.secrets.map((one) => ({ ...one, sealed: "AAAA" })) })).toEqual([0, true]);
    // Live here, in the trash and elsewhere in the file.
    share();
    expect(importing({ deleted_at: 1, sites: ["https://evil.test"] })).toEqual([1, false]);
    share();
    trash(store, "vault_entries", id);
    expect(importing({})).toEqual([0, false]);
    expect(vaults.entry(store, id).access.on).toBe(false);
  });

  it("deletes another vault's entries with their key", async () => {
    const theirs = await withVault();
    const store = openStore();
    await UnlockedVault.create(store, [by(MINE)]);
    const kept = login(store, "Mine");
    importVault(store, payload(theirs.store));
    expect(deleteForeign(store, theirs.vault.uuid)).toBe(1);
    expect(vaults.entries(store, null).map((e) => e.id)).toEqual([kept]);
    expect(vaults.foreignKeys(store)).toEqual([]);
  });

  it("wraps its own key though the vault locks meanwhile", async () => {
    const { vault } = await windowsVault();
    const passphrase = Buffer.from("correct horse battery");
    const key = await vault.wrapForBackup(passphrase).then((wrapped) => unwrap(wrapped, passphrase));
    const wrapping = vault.wrapForBackup(passphrase);
    vault.lock();
    expect(await unwrap(await wrapping, passphrase)).toEqual(key);
    expect(key.some((byte) => byte !== 0)).toBe(true);
  });

  it("is not opened by a key that was wiped", async () => {
    const { store, vault } = await windowsVault();
    const passphrase = Buffer.from("correct horse battery");
    const real = await backupWrap(vault, passphrase);
    const wrapped = (await wrap(Buffer.alloc(32), passphrase, "passphrase")).toString("base64");
    const file = { ...payload(store), entries: [] };
    expect(await openBackupKey({ ...file, keys: [...file.keys, real] }, passphrase)).not.toBeNull();
    expect(await openBackupKey({ ...file, keys: [...file.keys, { ...real, wrap: wrapped }] }, passphrase)).toBeNull();
  });

  it("refuses a second field of the same name for Claude Code", async () => {
    const { store, vault } = await windowsVault();
    const id = login(store, "Shop");
    vault.addSecretField(store, id, { name: "Security answer", value: Buffer.from("x") }, "human");
    const again = { name: "security_answer", value: Buffer.from("y") };
    expect(() => vault.addSecretField(store, id, again, "human")).toThrow("already a field");
  });

  it("opens with the backup's passphrase when its vault was unlocked", async () => {
    const theirs = await windowsVault();
    const passphrase = Buffer.from("correct horse battery");
    const locked = payload(theirs.store);
    expect(await openBackupKey(locked, passphrase)).toBeNull();
    const file = { ...locked, keys: [...locked.keys, await backupWrap(theirs.vault, passphrase)] };
    expect(await openBackupKey(file, Buffer.from("another passphrase"))).toBeNull();
    const open = async () => (await openBackupKey(file, passphrase)) as BackupKey;

    const adopted = openStore();
    expect(importVault(adopted, file, { key: await open() }).vault).toEqual({ kind: "adopted" });
    expect(kinds(adopted)).toEqual(["recovery"]);
    const { uuid, key } = await open();
    expect(read(adopted, new UnlockedVault(uuid, key), 1)).toBe("sk_test_Alexandre_fake");

    // Another vault, unlocked here: sealed again by the import itself.
    const store = openStore();
    const mine = await UnlockedVault.create(store, [by(MINE)]);
    expect(importVault(store, file, { key: await open(), mine }).vault).toEqual({ kind: "other", waiting: 0 });
    expect(read(store, mine, 1)).toBe("sk_test_Alexandre_fake");

    // Locked: they wait for the passphrase, or the recovery key.
    const waiting = openStore();
    const later = await UnlockedVault.create(waiting, [by(MINE)]);
    expect(importVault(waiting, file, { key: await open() }).vault).toEqual({ kind: "other", waiting: 1 });
    expect(vaults.foreignKeys(waiting)[0]?.opensWith).toEqual({ passphrase: true, recovery: true, password: false });
    const wrong = later.resealForeign(waiting, uuid, { by: "passphrase", secret: Buffer.from("no") });
    expect(await code(wrong)).toBe("wrong_passphrase");
    await later.resealForeign(waiting, uuid, { by: "recovery", secret: theirs.words });
    expect(read(waiting, later, 1)).toBe("sk_test_Alexandre_fake");

    // A key that opens none of the values is not theirs.
    const forged = { ...file, entries: file.entries.map((e) => ({ ...e, uuid: e.uuid.replace(/^./, "f") })) };
    expect(await openBackupKey(forged, passphrase)).toBeNull();
  });

  it("is checked before it is written, and left out for Claude Code", async () => {
    const { store } = await withVault();
    const file = payload(store);
    const [first] = file.entries;
    if (!first) throw new Error("no entry");
    const fresh = openStore();
    const refuses = (changes: object) =>
      refusal(() => importVault(fresh, { ...file, entries: [{ ...first, ...changes }] }));
    expect(refuses({ uuid: "V-1" })).toMatch(/malformed entry id/);
    expect(refuses({ kind: "wallet" })).toMatch(/^invalid/);
    expect(refuses({ sites: ["ftp://x"] })).toMatch(/^invalid/);
    expect(refuses({ secrets: [{ field: "token", key_id: file.uuid, sealed: "AA==" }] })).toMatch(/unknown sealed/);
    expect(refuses({ secrets: [{ field: "note", key_id: file.uuid, sealed: "?" }] })).toMatch(/damaged/);
    expect(refuses({ secrets: [{ field: "note", key_id: "other", sealed: "AA==" }] })).toMatch(/does not hold/);
    expect(refusal(() => importVault(fresh, { ...file, uuid: "x" }))).toMatch(/malformed vault id/);
    expect(vaults.vaultInfo(fresh)).toBeNull();
    expect(importVault(fresh, file, { author: "claude" }).vault).toEqual({ kind: "skipped" });
    expect(vaults.vaultInfo(fresh)).toBeNull();
    const newer = { ...line, uuid: "a", action: "teleport", outcome: "maybe" };
    importVault(fresh, { ...file, entries: [{ ...first, activity: [newer] }] });
    expect(vaults.activity(fresh, 1).items[0]).toMatchObject({ action: "unknown", outcome: "unknown" });
  });
  const line = { at: 1, actor: "claude", session: null, page: null, instance: null, target: null };
});

// Made by the Rust app 0.7.0, at its own work factors.
describe("a vault of the Rust app", () => {
  let vault: XVault;
  beforeAll(async () => {
    const file = fs.readFileSync(path.join(import.meta.dirname, "fixtures", "alexandre-vault-v7.acta-backup"));
    vault = readDocument(JSON.parse((await decrypt(file, Buffer.from("correct horse battery"))).toString()))
      .vault as XVault;
    // The projects are the import's; here every entry is for all of them.
    for (const entry of vault.entries) Object.assign(entry, { project: null, epic: null });
  });
  const titled = (store: Store, title: string) =>
    vaults.entries(store, null).find((e) => e.title === title) as ReturnType<typeof vaults.entry>;

  it("opens with its master password, all of it", async () => {
    const store = openStore();
    expect(importVault(store, vault)).toMatchObject({ vault: { kind: "adopted" }, vaultEntries: { created: 5 } });
    expect(await code(UnlockedVault.unlock(store, by("violet anchor pebble trumpeT")))).toBe("wrong_password");
    const unlocked = await UnlockedVault.unlock(store, by(MASTER));
    const github = titled(store, "GitHub");
    expect(github).toMatchObject({
      ...{ kind: "login", username: "alexandre", sites: ["https://github.com", "https://*.github.com"] },
      // On in the file: only the person shares an entry here.
      access: { on: false, signIn: true, http: false, run: false, httpHosts: null, ask: "session" },
    });
    const codes = github.fields.find((f) => f.name === "Recovery codes")?.uuid;
    expect(read(store, unlocked, github.id)).toBe("hunter2-Alexandre");
    expect(read(store, unlocked, github.id, `field:${codes}`)).toBe("aaaa-bbbb-cccc");
    expect(unlocked.totp(store, github.id, 59)?.code).toBe("287082");
    expect(github.fields.find((f) => f.name === "Account")?.value).toBe("12345");
    expect(vaults.activity(store, github.id)).toMatchObject({ total: 3, items: [{ action: "sign_in" }, {}, {}] });
    expect(read(store, unlocked, titled(store, "npm token").id)).toBe("npm_Alexandre_token");
    expect(read(store, unlocked, titled(store, "Shed lock").id, "note")).toBe("Code 4071\nLeft door");
    expect(vaults.entries(store, null)).toHaveLength(4);
    const bank = titled(store, "Bank");
    expect(isFromBackup(bank)).toBe(true);
    const [key] = vaults.foreignKeys(store);
    expect(key).toMatchObject({ entries: 1, opensWith: { password: true } });
    const secret = Buffer.from("another vault master password");
    await unlocked.resealForeign(store, key?.keyId as string, { by: "password", secret });
    expect(read(store, unlocked, bank.id)).toBe("bank-Alexandre");
  });

  it("waits whole beside another vault, then opens", async () => {
    const store = openStore();
    const mine = await UnlockedVault.create(store, [by("Alexandre's own master password")]);
    expect(importVault(store, vault).vault).toEqual({ kind: "other", waiting: 5 });
    const keys = vaults.foreignKeys(store);
    expect(keys).toHaveLength(2);
    for (const { keyId, entries } of keys) {
      const secret = Buffer.from(keyId === vault.uuid ? MASTER : "another vault master password");
      expect(await mine.resealForeign(store, keyId, { by: "password", secret })).toEqual({
        ...{ resealed: entries, damaged: [] },
      });
    }
    expect(read(store, mine, titled(store, "GitHub").id)).toBe("hunter2-Alexandre");
    expect(read(store, mine, titled(store, "Bank").id)).toBe("bank-Alexandre");
  });
});
