import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ALL_PROJECTS } from "../src/core/model.ts";
import type { Store } from "../src/core/store/store.ts";
import * as vaults from "../src/core/store/vault.ts";
import { WORK } from "../src/core/vault/crypto.ts";
import type { VaultKind } from "../src/core/vault/model.ts";
import { readRecoveryKey } from "../src/core/vault/recovery.ts";
import { UnlockedVault } from "../src/core/vault/unlocked.ts";
import type { SecretClipboard } from "../src/main/vault/clipboard.ts";
import { VaultFiles } from "../src/main/vault/files.ts";
import { fakeHello, type Hello } from "../src/main/vault/hello.ts";
import { recoveryPage } from "../src/main/vault/print.ts";
import { VaultSession } from "../src/main/vault/session.ts";
import type { VaultState } from "../src/shared/vault.ts";
import { openStore, refused, tempDir } from "./helpers.ts";

const MASTER = "violet anchor pebble trumpet";
const MINUTE = 60_000;

beforeAll(() => {
  Object.assign(WORK, { password: 7, recovery: 5, passphrase: 6 });
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

function fakeClipboard() {
  const board = { text: "", busy: false };
  const markOf = (text: string) => ({
    holds: async () => board.text === text,
    async clear() {
      if (board.busy) return false;
      if (board.text === text) board.text = "";
      return true;
    },
  });
  const clipboard: SecretClipboard = {
    async put(text) {
      if (board.busy) return null;
      board.text = text.toString();
      return markOf(board.text);
    },
    take: async () => ({ text: board.text, mark: markOf(board.text) }),
  };
  return { board, clipboard };
}

function session({ store = openStore(), hello = null as Hello | null } = {}) {
  const { board, clipboard } = fakeClipboard();
  const states: VaultState[] = [];
  const settings = { lockAfter: (30 * MINUTE) as number | null };
  const made = new VaultSession({
    store,
    clipboard,
    hello,
    lockAfterMs: () => settings.lockAfter,
    onState: (state) => states.push(state),
    onWrite: () => {},
  });
  return { store, board, states, settings, vault: made };
}

const newEntry = (store: Store, kind: VaultKind = "login") =>
  vaults.createEntry(store, { title: "GitHub", kind, level: ALL_PROJECTS }, "human");

/** Unlocked, with one login whose password is set. */
async function withLogin() {
  const all = session();
  await all.vault.createWithPassword(Buffer.from(MASTER));
  const id = newEntry(all.store);
  all.vault.setSecret(id, "password", Buffer.from("hunter2-Alexandre"));
  return { ...all, id };
}
const unlock = (vault: VaultSession, password = MASTER) =>
  vault.unlock({ by: "password", secret: Buffer.from(password) });

describe("locking", () => {
  it("locks after the time without use, and a use puts it off", async () => {
    const { vault, id, states } = await withLogin();
    await vi.advanceTimersByTimeAsync(29 * MINUTE);
    vault.reveal(id, "password", false);
    await vi.advanceTimersByTimeAsync(29 * MINUTE);
    expect(vault.state.unlocked).toBe(true);
    // The next code of a value on screen is no new use.
    vault.reveal(id, "password", true);
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(vault.state.unlocked).toBe(false);
    expect(states.at(-1)).toMatchObject({ unlocked: false, locksAt: null });
  });

  it("follows the setting at once, and never locks by time on 'when Acta quits'", async () => {
    const { vault, settings } = await withLogin();
    settings.lockAfter = null;
    vault.touch();
    expect(vault.state.locksAt).toBeNull();
    await vi.advanceTimersByTimeAsync(600 * MINUTE);
    expect(vault.state.unlocked).toBe(true);
    settings.lockAfter = 5 * MINUTE;
    vault.touch();
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    expect(vault.state.unlocked).toBe(false);
  });

  it("refuses every value once locked, and wipes the key it held", async () => {
    const { vault, id } = await withLogin();
    vault.lock();
    expect(() => vault.reveal(id, "password", false)).toThrow("the vault is locked");
    expect(() => vault.setSecret(id, "password", Buffer.from("x"))).toThrow("the vault is locked");
    expect(await refused(vault.copy(id, "password"))).toContain("vault_locked");
    expect(await refused(vault.readEnv(id))).toContain("vault_locked");
  });

  it("opens nothing when the unlock ends after a lock or a cancel", async () => {
    const { vault } = await withLogin();
    vault.lock();
    for (const stop of [() => vault.lock(), () => vault.cancel()]) {
      const opening = unlock(vault);
      stop();
      expect(await opening).toBe(false);
      expect(vault.state.unlocked).toBe(false);
    }
    expect(await unlock(vault)).toBe(true);
  });

  it("wipes what was typed, right or wrong", async () => {
    const { vault } = await withLogin();
    const wrong = Buffer.from("not the master password");
    expect(await refused(vault.unlock({ by: "password", secret: wrong }))).toContain("wrong_password");
    expect(wrong.every((byte) => byte === 0)).toBe(true);
  });

  it("locks when another vault took its place", async () => {
    const { vault, store, id } = await withLogin();
    store.write(() => store.run("UPDATE vault SET uuid = 'another'"));
    expect(() => vault.reveal(id, "password", false)).toThrow("the vault is locked");
    expect(vault.state.unlocked).toBe(false);
  });

  it("changes the master password while locked, and stays unlocked", async () => {
    const { vault } = await withLogin();
    vault.lock();
    const next = "a longer one for Alexandre";
    expect(await refused(vault.changePassword(Buffer.from("wrong"), Buffer.from(next)))).toContain("wrong_password");
    expect(vault.state.unlocked).toBe(false);
    await vault.changePassword(Buffer.from(MASTER), Buffer.from(next));
    expect(vault.state.unlocked).toBe(true);
    vault.lock();
    expect(await refused(unlock(vault))).toContain("wrong_password");
    expect(await unlock(vault, next)).toBe(true);
  });
});

describe("the clipboard", () => {
  it("holds a copied secret for 30 s", async () => {
    const { vault, board, id, store } = await withLogin();
    expect(await vault.copy(id, "password")).toBe(true);
    expect(board.text).toBe("hunter2-Alexandre");
    expect(vault.state.copied).toMatchObject({ id, field: "password" });
    expect(vaults.entry(store, id).lastUsedBy).toBe("human");
    await vi.advanceTimersByTimeAsync(29_000);
    expect(board.text).not.toBe("");
    await vi.advanceTimersByTimeAsync(2_000);
    expect(board.text).toBe("");
    expect(vault.state.copied).toBeNull();
  });

  it("leaves what was copied since, and says at once that it is gone", async () => {
    const { vault, board, id } = await withLogin();
    await vault.copy(id, "password");
    board.text = "something else";
    await vi.advanceTimersByTimeAsync(1_000);
    expect(vault.state.copied).toBeNull();
    await vi.advanceTimersByTimeAsync(40_000);
    expect(board.text).toBe("something else");
  });

  it("is emptied by a lock and as Acta quits", async () => {
    const { vault, board, id } = await withLogin();
    await vault.copy(id, "password");
    vault.lock();
    await vi.advanceTimersByTimeAsync(0);
    expect(board.text).toBe("");
    await unlock(vault);
    await vault.copy(id, "password");
    expect(vault.holdsClipboard).toBe(true);
    await vault.close();
    expect(board.text).toBe("");
    expect(vault.holdsClipboard).toBe(false);
  });

  it("is tried again for 10 s while another program holds it, then says so", async () => {
    const { vault, board, id } = await withLogin();
    await vault.copy(id, "password");
    board.busy = true;
    expect(await vault.copy(id, "password")).toBe(false);
    await vi.advanceTimersByTimeAsync(35_000);
    expect(vault.state).toMatchObject({ clearFailed: false, copied: { id } });
    await vi.advanceTimersByTimeAsync(6_000);
    expect(vault.state).toMatchObject({ clearFailed: true, copied: null });
  });
});

describe("a lock while another program holds the clipboard", () => {
  it("empties it as soon as it can", async () => {
    const { vault, board, id } = await withLogin();
    await vault.copy(id, "password");
    board.busy = true;
    vault.lock();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(board.text).toBe("hunter2-Alexandre");
    board.busy = false;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(board.text).toBe("");
    expect(vault.state).toMatchObject({ unlocked: false, copied: null, clearFailed: false });
  });
});

describe("quitting while another program holds the clipboard", () => {
  it("waits for it a moment", async () => {
    const { vault, board, id } = await withLogin();
    await vault.copy(id, "password");
    board.busy = true;
    const closed = vault.close();
    await vi.advanceTimersByTimeAsync(1_000);
    board.busy = false;
    await vi.advanceTimersByTimeAsync(200);
    await closed;
    expect(board.text).toBe("");
    board.busy = true;
    const given = vault.close();
    await vi.advanceTimersByTimeAsync(5_000);
    await given;
  });
});

describe("pasting a .env", () => {
  it("tells names and lengths, empties the clipboard, and writes nothing before it is confirmed", async () => {
    const { vault, board, store } = await withLogin();
    const id = newEntry(store, "env");
    vault.addSecretField(id, "API_KEY", Buffer.from("old"));
    vaults.addField(store, { id, name: "MODE", value: "test" }, "human");
    board.text = "API_KEY=new-value\nMODE=live\nPORT=1\nnot a variable\nURL=https://example.com\n";
    const preview = await vault.readEnv(id);
    expect(preview).toEqual({
      variables: [
        { name: "API_KEY", length: 9, replaces: true },
        { name: "MODE", length: 4, replaces: true },
        { name: "URL", length: 19, replaces: false },
      ],
      skipped: [4],
      reserved: ["PORT"],
      tooMany: false,
    });
    expect(board.text).toBe("");
    expect(vaults.entry(store, id).fields).toHaveLength(2);
    vault.addEnv();
    const { fields } = vaults.entry(store, id);
    expect(fields.map(({ name, secret }) => [name, secret])).toEqual([
      ["API_KEY", true],
      ["MODE", true],
      ["URL", true],
    ]);
    const values = fields.map(({ uuid }) => vault.reveal(id, `field:${uuid}`, false)?.text);
    expect(values).toEqual(["new-value", "live", "https://example.com"]);
    expect(() => vault.addEnv()).toThrow();
  });

  it("takes names that differ by case only for one", async () => {
    const { vault, board, store } = await withLogin();
    const id = newEntry(store, "env");
    board.text = "foo=1\nFOO=2";
    await vault.readEnv(id);
    vault.addEnv();
    expect(vaults.entry(store, id).fields.map(({ name }) => name)).toEqual(["foo"]);
  });

  it("leaves a clipboard that holds no variable", async () => {
    const { vault, board, store } = await withLogin();
    board.text = "just some text";
    expect((await vault.readEnv(newEntry(store, "env"))).variables).toEqual([]);
    expect(board.text).toBe("just some text");
  });

  it("forgets what it read when the vault locks", async () => {
    const { vault, board, store } = await withLogin();
    const id = newEntry(store, "env");
    board.text = "A=1";
    await vault.readEnv(id);
    vault.lock();
    await unlock(vault);
    expect(() => vault.addEnv()).toThrow();
    expect(vaults.entry(store, id).fields).toEqual([]);
  });
});

describe("files", () => {
  const fixtures = path.join(import.meta.dirname, "fixtures", "vault");
  async function withFiles(kind: VaultKind = "certificate") {
    const all = await withLogin();
    const id = newEntry(all.store, kind);
    const dir = tempDir();
    const picked = { open: null as string | null, save: null as string | null };
    const trashed: string[] = [];
    const files = new VaultFiles({
      session: all.vault,
      store: all.store,
      open: async () => picked.open,
      save: async (name) => picked.save ?? path.join(dir, name),
      trash: async (file) => {
        if (file.includes("refused")) throw new Error("no trash here");
        trashed.push(file);
      },
    });
    const fields = () => vaults.entry(all.store, id).secrets.map(({ field }) => field);
    return { ...all, id, dir, picked, trashed, files, fields };
  }

  it("take in the export of another manager, and tell the page no value", async () => {
    const { files, picked, dir, store, vault, trashed, id } = await withFiles();
    expect(await files.readExport()).toBeNull();
    picked.open = path.join(dir, "export.csv");
    fs.writeFileSync(
      picked.open,
      "name,url,username,password,note\nExample,https://example.com,alexandre,made-up-1,\n",
    );
    expect(await files.readExport()).toEqual({ name: "export.csv", format: "chrome", entries: 1, skipped: 0 });
    const done = files.importExport({ projectId: null, epicId: null });
    expect(done).toEqual({ entries: 1, source: { name: "export.csv", token: 1 } });
    const added = vaults.entry(store, id + 1);
    expect(added).toMatchObject({ title: "Example", username: "alexandre", sites: ["https://example.com"] });
    expect(added.access.on).toBe(false);
    expect(vault.reveal(id + 1, "password", false)).toMatchObject({ text: "made-up-1" });
    expect(files.importExport({ projectId: null, epicId: null })).toBeNull();
    expect(await files.trashSource(1)).toBeNull();
    expect(trashed).toEqual([picked.open]);
  });

  it("read no export when the vault locked under the dialog", async () => {
    const { files, picked, dir, vault } = await withFiles();
    const file = path.join(dir, "export.csv");
    fs.writeFileSync(file, "name,url,username,password\nA,,,made-up-1\n");
    picked.open = file;
    const reading = files.readExport();
    vault.lock();
    files.drop();
    expect(await refused(reading)).toContain("vault_locked");
    await unlock(vault);
    expect(files.importExport({ projectId: null, epicId: null })).toBeNull();
  });

  it("forget an export at a lock or a cancel, and import all of it or nothing", async () => {
    const { files, picked, dir, store, vault, id } = await withFiles();
    picked.open = path.join(dir, "other.csv");
    fs.writeFileSync(picked.open, "a,b\n1,2\n");
    expect(await files.readExport()).toEqual({ name: "other.csv", format: null });
    expect(files.importExport({ projectId: null, epicId: null })).toBeNull();
    fs.writeFileSync(picked.open, "name,url,username,password\nA,,,made-up-1\nB,,,made-up-2\n");
    await files.readExport();
    expect(() => files.importExport({ projectId: 999, epicId: null })).toThrow();
    files.drop();
    expect(files.importExport({ projectId: null, epicId: null })).toBeNull();
    vault.lock();
    await expect(files.readExport()).rejects.toThrow();
    expect(() => vaults.entry(store, id + 1)).toThrow();
  });

  it("ask the password of a bundle, keep it, and offer to throw the source away", async () => {
    const { files, picked, id, fields, trashed } = await withFiles();
    expect(await files.choose(id)).toBeNull();
    const file = path.join(fixtures, "own.p12");
    picked.open = file;
    expect(await files.choose(id)).toEqual({ problem: "needs_password", name: "own.p12" });
    expect(await files.unlock(Buffer.from("other"))).toEqual({ problem: "wrong_password", name: "own.p12" });
    expect(fields()).toEqual([]);
    const typed = Buffer.from("alexandre");
    expect(await files.unlock(typed)).toEqual({ source: { name: "own.p12", token: 1 } });
    expect(typed.every((byte) => byte === 0)).toBe(true);
    expect(fields()).toEqual(["file", "password"]);
    expect(await files.trashSource(1)).toBeNull();
    // Once: what was thrown away is not asked for again.
    expect(await files.trashSource(1)).toBeNull();
    expect(trashed).toEqual([file]);
  });

  it("forget what waits for a password with a lock", async () => {
    const { files, id, vault } = await withFiles();
    await files.take(id, path.join(fixtures, "own.p12"));
    vault.lock();
    files.drop();
    await unlock(vault);
    expect(await files.unlock(Buffer.from("alexandre"))).toBeNull();
    vault.lock();
    expect(await refused(files.take(id, path.join(fixtures, "own.der")))).toContain("vault_locked");
  });

  it("come back as they were, for their owner alone", async () => {
    const { files, id, dir } = await withFiles();
    expect(await files.take(id, path.join(fixtures, "own.der"))).toEqual({ source: null });
    expect(await files.saveAs(id)).toEqual({ file: "own.der", key: false });
    expect(fs.readFileSync(path.join(dir, "own.der")).equals(fs.readFileSync(path.join(fixtures, "own.der")))).toBe(
      true,
    );
    await files.take(id, path.join(fixtures, "pair.pem"));
    expect(await files.saveAs(id)).toEqual({ file: "pair.pem", key: true });
    const saved = path.join(dir, "pair.pem");
    expect(fs.readFileSync(saved, "utf8")).toContain("BEGIN PRIVATE KEY");
    if (process.platform !== "win32") expect(fs.statSync(saved).mode & 0o777).toBe(0o600);
  });

  it("are refused when too large, a folder or gone, without their path", async () => {
    const { files, id, dir, fields } = await withFiles();
    fs.writeFileSync(path.join(dir, "big"), Buffer.alloc(256 * 1024 + 1));
    expect(await files.take(id, path.join(dir, "big"))).toEqual({ problem: "too_large" });
    for (const file of [dir, path.join(dir, "gone")]) {
      const answer = await files.take(id, file);
      expect(answer).toMatchObject({ problem: "unreadable" });
      expect(JSON.stringify(answer)).not.toContain("acta-test");
    }
    expect(fields()).toEqual([]);
  });

  it("say where the source is when the system does not take it", async () => {
    const { files, id, dir } = await withFiles();
    const file = path.join(dir, "refused.key");
    fs.copyFileSync(path.join(fixtures, "pair.pem"), file);
    expect(await files.take(id, file)).toEqual({ source: { name: "refused.key", token: 1 } });
    expect(await files.trashSource(1)).toEqual({ left: file });
  });

  it("give a server its private key, and so does the clipboard, which is emptied", async () => {
    const { files, id, picked, vault, board } = await withFiles("server");
    picked.open = path.join(fixtures, "locked.pem");
    expect(await files.chooseKey(id)).toEqual({ source: { name: "locked.pem", token: 1 }, locked: true });
    picked.open = path.join(fixtures, "own.der");
    expect(await files.chooseKey(id)).toEqual({ problem: "no_key" });
    expect(vault.reveal(id, "private_key", false)?.text).toContain("BEGIN ENCRYPTED PRIVATE KEY");
    board.text = "not a key";
    expect(await vault.pasteKey(id)).toBeNull();
    expect(board.text).toBe("not a key");
    board.text = fs.readFileSync(path.join(fixtures, "pair.pem"), "utf8");
    expect(await vault.pasteKey(id)).toEqual({ locked: false });
    expect(board.text).toBe("");
    expect(vault.reveal(id, "private_key", false)?.text).toMatch(/^-----BEGIN PRIVATE KEY[\s\S]*KEY-----\n$/);
  });

  it("bring variables, named before they are added", async () => {
    const { files, id, dir, picked, vault, store, trashed } = await withFiles("env");
    picked.open = path.join(dir, ".env");
    fs.writeFileSync(picked.open, "API_KEY=x\nPORT=1\n");
    const preview = await files.importEnv(id);
    expect(preview).toMatchObject({
      source: { name: ".env" },
      variables: [{ name: "API_KEY", length: 1 }],
      reserved: ["PORT"],
    });
    expect(vaults.entry(store, id).fields).toEqual([]);
    vault.addEnv();
    expect(vaults.entry(store, id).fields.map(({ name }) => name)).toEqual(["API_KEY"]);
    const { source } = preview as { source: { token: number } };
    await files.trashSource(source.token);
    expect(trashed).toEqual([picked.open]);
  });

  it("throw away the file that was asked, whatever was read since", async () => {
    const { files, id, dir, picked, trashed } = await withFiles();
    const kept = await files.take(id, path.join(fixtures, "pair.pem"));
    picked.open = path.join(dir, ".env");
    fs.writeFileSync(picked.open, "API_KEY=x\n");
    await files.importEnv(id);
    await files.trashSource((kept as { source: { token: number } }).source.token);
    expect(trashed).toEqual([path.join(fixtures, "pair.pem")]);
  });

  it("are not taken in when the vault locks, or the wait ends, under their reading", async () => {
    const { files, id, fields, vault } = await withFiles();
    for (const file of ["own.der", "own.p12", "pair.pem"]) {
      const taken = files.take(id, path.join(fixtures, file));
      files.drop();
      expect(await taken, file).toBeNull();
    }
    await files.take(id, path.join(fixtures, "own.p12"));
    const opened = files.unlock(Buffer.from("alexandre"));
    const again = files.unlock(Buffer.from("alexandre"));
    vault.lock();
    files.drop();
    expect([await opened, await again]).toEqual([null, null]);
    expect(fields()).toEqual([]);
  });

  it("leave a key that did not come with them where it is, and out of what is saved", async () => {
    const { files, id, dir, vault, fields, store } = await withFiles();
    vault.setSecret(id, "private_key", Buffer.from("the key of a server"));
    // As an import of older data may bring one.
    store.write(() =>
      store.run(
        "INSERT INTO vault_fields (uuid, entry_id, name, secret, value, position) VALUES ('c', ?, '@company', 0, 'Acme', 0)",
        id,
      ),
    );
    const pem = path.join(dir, "public.pem");
    fs.writeFileSync(
      pem,
      /-----BEGIN CERT[\s\S]*?-----END CERTIFICATE-----/.exec(
        fs.readFileSync(path.join(fixtures, "pair.pem"), "utf8"),
      )?.[0] ?? "",
    );
    const before = vaults.sealOf(store, id);
    await files.take(id, pem);
    expect(vaults.sealOf(store, id)).toBe(before);
    expect(await files.saveAs(id)).toEqual({ file: "public.pem", key: false });
    expect(fs.readFileSync(pem, "utf8")).not.toContain("server");
    vaults.deleteFile(store, { id }, "human");
    expect(fields()).toEqual(["private_key"]);
    expect(vaults.entry(store, id).fields.map(({ name }) => name)).toEqual(["@company"]);
  });

  it("print a recovery key as a page that loads and runs nothing", () => {
    const html = recoveryPage(["one", "two"], { heading: "Key <1>", date: "25 Dec", hint: "Keep it" });
    expect(html).toContain("<li>one</li><li>two</li>");
    expect(html).toContain("Key &lt;1&gt;");
    expect(html).toContain("default-src 'none'");
  });
});

describe("Windows Hello", () => {
  it("asks once for two presses, and wipes a signature nobody waits for", async () => {
    const hello = fakeHello("ok", "laptop");
    const asked: ((value: Buffer) => void)[] = [];
    const signed: Buffer[] = [];
    const slow: Hello = {
      ...hello,
      sign: async (uuid) => {
        const signature = (await hello.sign(uuid)) as Buffer;
        signed.push(signature);
        return new Promise((done) => asked.push(done));
      },
    };
    const { vault } = session({ hello: slow });
    vault.showRecovery();
    await vault.createWithHello();
    vault.lock();
    const both = [vault.unlockWithHello(), vault.unlockWithHello()];
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    asked[0]?.(signed[0] as Buffer);
    expect(await Promise.all(both)).toEqual([null, null]);
    expect(vault.state.unlocked).toBe(true);

    vault.lock();
    const late = vault.unlockWithHello();
    await vi.waitFor(() => expect(asked).toHaveLength(2));
    vault.cancel();
    asked[1]?.(signed[1] as Buffer);
    expect(await late).toBe("cancelled");
    expect(signed[1]?.every((byte) => byte === 0)).toBe(true);
    expect(vault.state.unlocked).toBe(false);
  });

  it("makes the vault with the recovery key shown, and unlocks it", async () => {
    const { vault, store } = session({ hello: fakeHello("ok", "laptop") });
    const words = vault.showRecovery();
    expect(await vault.createWithHello()).toBeNull();
    expect(vaults.vaultInfo(store)).toMatchObject({ hello: true, passwordChangedAt: null });
    vault.lock();
    expect(await vault.unlockWithHello()).toBeNull();
    vault.lock();
    const key = readRecoveryKey(words.join(" ")) as Buffer;
    expect(await vault.unlock({ by: "recovery", secret: key })).toBe(true);
  });

  it("makes nothing when Windows Hello does not confirm, and can try again with the same words", async () => {
    const hello = { ...fakeHello("cancel", "laptop") };
    const { vault, store } = session({ hello });
    vault.showRecovery();
    expect(await vault.createWithHello()).toBe("cancelled");
    expect(vaults.vaultInfo(store)).toBeNull();
    hello.enrol = fakeHello("ok", "laptop").enrol;
    // The computer may have locked while the words were written down.
    vault.lock();
    expect(await vault.createWithHello()).toBeNull();
  });

  it("opens nothing when the lock comes during its prompt", async () => {
    const hello = { ...fakeHello("ok", "laptop") };
    const { vault } = session({ hello });
    vault.showRecovery();
    await vault.createWithHello();
    vault.lock();
    const { sign } = hello;
    hello.sign = async (uuid) => {
      vault.lock();
      return sign(uuid);
    };
    expect(await vault.unlockWithHello()).toBe("cancelled");
    expect(vault.state.unlocked).toBe(false);
  });

  it("is set up with a new recovery key for a vault that has neither", async () => {
    const store = openStore();
    (await UnlockedVault.create(store, [{ by: "password", secret: Buffer.from(MASTER) }])).lock();
    const { vault } = session({ store, hello: fakeHello("ok", "laptop") });
    await unlock(vault);
    vault.showRecovery();
    expect(await vault.keepRecovery()).toBeNull();
    expect(vaults.vaultInfo(store)).toMatchObject({ hello: true, recoveryMadeAt: expect.any(Number) });
  });
});

describe("after an import", () => {
  it("is unlocked by the vault a backup brought", async () => {
    const store = openStore();
    (await UnlockedVault.create(store, [{ by: "password", secret: Buffer.from(MASTER) }])).lock();
    const { vault } = session({ store });
    vault.adopt({ uuid: vaults.vaultUuid(store) as string, key: Buffer.alloc(32, 1) });
    expect(vault.state).toMatchObject({ unlocked: true, imported: "adopted" });
    vault.importSeen();
    expect(vault.state.imported).toBeNull();
  });

  it("says when the entries of another vault could not be sealed again", async () => {
    const { vault, store } = await withLogin();
    const report = { vault: { kind: "other", waiting: 1 } } as never;
    vi.spyOn(store, "write").mockImplementationOnce(() => {
      throw new Error("the disk is full");
    });
    expect(vault.resealImported({} as never, { uuid: "other", key: Buffer.alloc(32, 1) }, report)).toBe(false);
    vault.lock();
    expect(vault.resealImported({} as never, { uuid: "other", key: Buffer.alloc(32, 1) }, report)).toBe(false);
  });

  it("keeps a backup's key for the next unlock, then wipes it", async () => {
    const { vault } = await withLogin();
    vault.lock();
    const key = Buffer.alloc(32, 1);
    vault.keepForUnlock({ uuid: "other", key });
    expect(vault.state.imported).toBe("waiting");
    expect(key[0]).toBe(1);
    await unlock(vault);
    expect(key[0]).toBe(0);
  });
});
