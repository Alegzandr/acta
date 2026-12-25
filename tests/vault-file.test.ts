/** The file of a "Certificate or file" entry, and the undo of what an entry holds. */
import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { ALL_PROJECTS } from "../src/core/model.ts";
import type { Store } from "../src/core/store/store.ts";
import { moveToTrash } from "../src/core/store/trash.ts";
import * as vaults from "../src/core/store/vault.ts";
import { exportVault } from "../src/core/store/vault-exchange.ts";
import { putBack, stateOf } from "../src/core/store/vault-states.ts";
import { WORK } from "../src/core/vault/crypto.ts";
import { privateKeyIn, readVaultFile, type VaultFile, workWithinLimits } from "../src/core/vault/file.ts";
import { fileOf, holdsKey, type SecretField, type VaultEntry, validUntil } from "../src/core/vault/model.ts";
import { UnlockedVault } from "../src/core/vault/unlocked.ts";
import { levels, openStore, refusal } from "./helpers.ts";

const fixture = (name: string) => fs.readFileSync(path.join(import.meta.dirname, "fixtures", "vault", name));
const PAIR = fixture("pair.pem");
const LOCKED = fixture("locked.pem");
const DER = fixture("own.der");
const P12 = fixture("own.p12");
const PASSWORD = "alexandre";

const read = (name: string, bytes: Buffer | string, password: string | null = null) =>
  readVaultFile(name, Buffer.from(bytes as never), password === null ? null : Buffer.from(password));
async function kept(name: string, bytes: Buffer | string, password: string | null = null): Promise<VaultFile> {
  const file = await read(name, bytes, password);
  if (typeof file === "string") throw new Error(file);
  return file;
}
const blocks = (pem: Buffer) => pem.toString().match(/-----BEGIN[\s\S]*?-----END[^\n]*/g) as string[];
const derOf = (block: string) => Buffer.from(block.replace(/-----.*-----/g, ""), "base64");
const own = {
  subject: "CN=api.example.test, O=Alexandre Test, C=FR",
  issuer: "CN=Test CA, O=Alexandre Test, C=FR",
  serial: "12:34:ab:cd",
  fingerprint: expect.stringMatching(/^74:a0:d9:95:7b:/),
  validFrom: 1_798_126_209_000,
  validUntil: 1_832_427_009_000,
};

describe("a file read for the vault", () => {
  it("keeps the certificates of a PEM public and its key sealed", async () => {
    const file = await kept("client.pem", PAIR);
    expect(file).toMatchObject({ type: "pem_pair", cert: own, sealed: null, password: null, size: PAIR.length });
    // Its own certificate first, though the authority's came first.
    const chain = blocks(Buffer.from(file.chain as string));
    expect(chain).toHaveLength(2);
    expect(derOf(chain[0] as string).equals(DER)).toBe(true);
    expect(file.chain).not.toContain("PRIVATE KEY");
    expect(file.privateKey?.toString()).toContain("BEGIN PRIVATE KEY");
  });

  it("asks the password of a locked key, and knows a wrong one", async () => {
    expect(await read("c.pem", LOCKED)).toBe("needs_password");
    expect(await read("c.pem", LOCKED, "other")).toBe("wrong_password");
    const file = await kept("c.pem", LOCKED, PASSWORD);
    expect(file).toMatchObject({ type: "pem_pair", cert: own });
    expect(file.password?.toString()).toBe(PASSWORD);
    expect(file.privateKey?.toString()).toContain("BEGIN ENCRYPTED PRIVATE KEY");
  });

  it("takes the password of an older locked key as typed", async () => {
    const key = "-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\n\nAAAA\n-----END RSA PRIVATE KEY-----\n";
    expect(await read("own.key", key)).toBe("needs_password");
    expect(await kept("own.key", key, "anything")).toMatchObject({ type: "pem_key", chain: null });
  });

  it("seals a bundle whole with its password", async () => {
    expect(await read("c.p12", P12)).toBe("needs_password");
    expect(await read("c.p12", P12, "other")).toBe("wrong_password");
    const file = await kept("c.p12", P12, PASSWORD);
    expect(file).toMatchObject({ type: "pkcs12", cert: own, chain: null, privateKey: null, text: false });
    expect(file.sealed?.equals(P12)).toBe(true);
    expect(file.password?.toString()).toBe(PASSWORD);
    // Nothing to ask of a bundle with no password.
    expect(await kept("c.pfx", fixture("open.p12"))).toMatchObject({ cert: own, password: null });
  });

  it("keeps a bundle in the old form of Windows, read or not", async () => {
    // Electron reads it, Node alone does not: either way it is kept whole.
    const old = fixture("old.p12");
    const file = await kept("c.p12", old, PASSWORD);
    expect(file.type).toBe("pkcs12");
    expect(file.sealed?.equals(old)).toBe(true);
    expect(file.password?.toString()).toBe(PASSWORD);
    if (file.cert) expect(file.cert).toEqual(own);
  });

  it("finds the private key of a text, and whether it is locked", async () => {
    expect(privateKeyIn(PAIR.toString())).toMatchObject({ locked: false });
    expect(privateKeyIn(PAIR.toString())?.key.toString()).toMatch(/^-----BEGIN PRIVATE KEY/);
    expect(privateKeyIn(LOCKED.toString())?.locked).toBe(true);
    const ssh = (cipher: string) => {
      const body = Buffer.from(`openssh-key-v1\0\0\0\0${String.fromCharCode(cipher.length)}${cipher}`, "latin1");
      return `-----BEGIN OPENSSH PRIVATE KEY-----\n${body.toString("base64")}\n-----END OPENSSH PRIVATE KEY-----`;
    };
    expect(privateKeyIn(ssh("none"))?.locked).toBe(false);
    expect(privateKeyIn(ssh("aes256-ctr"))?.locked).toBe(true);
    expect(privateKeyIn("ssh-ed25519 AAAA alexandre@acta")).toBeNull();
  });

  it("is sealed whole when splitting it would lose something", async () => {
    const [key, ca, cert] = blocks(PAIR) as [string, string, string];
    const dh = "-----BEGIN DH PARAMETERS-----\nAAAA\n-----END DH PARAMETERS-----";
    for (const text of [
      `${ca.replace("-----END CERTIFICATE-----", "")}\n${key}\n${ca}\n${cert}\n`,
      `${cert}\n${key}\n${dh}\n`,
      `${cert}\n${key}\n${key}\n`,
      // A marker short of a dash, at one end or at both.
      `${cert}\n${key.slice(1)}\n`,
      `${cert}\n${key.slice(1).replace("-----END", "----END")}\n`,
    ]) {
      const file = await kept("site.pem", text);
      expect(file).toMatchObject({ type: "pem_pair", cert: own, chain: null, privateKey: null });
      expect(file.sealed?.toString()).toBe(text);
    }
    // Between the lines of something else, which a split would lose.
    for (const text of [`server_name = a.test\n${cert}\n${key}\n`, `${cert}\n${key}\n# renew with Alexandre\n`]) {
      expect((await kept("site.pem", text)).sealed?.toString()).toBe(text);
    }
    // What OpenSSL writes around them says nothing more.
    const bag = "Bag Attributes\n    friendlyName: own\n    localKeyID: 01 02\nsubject=CN = own\n\nissuer=CN = ca\n";
    expect((await kept("site.pem", `${bag}${cert}\n${bag}${key}\n`)).chain).not.toBeNull();
    // Even unrecognised, a key is never dropped in silence.
    const file = await kept("site.pem", `${cert}\n${key.replaceAll("-----", "----")}\n`);
    expect(file).toMatchObject({ type: "pem_cert", chain: null });
    expect(holdsKey(file.type, true) && !holdsKey(file.type, false)).toBe(true);
    // A key beside a comment that is not UTF-8.
    expect((await kept("k", Buffer.concat([Buffer.from("# cl\xe9\n", "latin1"), Buffer.from(key)]))).type).toBe(
      "pem_key",
    );
    expect((await kept("k.der", derOf(key))).type).toBe("der_key");
    expect((await kept("k.der", derOf(blocks(LOCKED).find((one) => one.includes("ENCRYPTED")) as string))).type).toBe(
      "der_key",
    );
  });

  it("tells other files apart by what they say", async () => {
    const type = async (name: string, text: string) => {
      const file = await kept(name, text);
      expect(file.sealed?.toString()).toBe(text);
      return file.type;
    };
    expect(await type("office.conf", `client\nremote vpn.example.test 1194\n<ca>\n${PAIR}</ca>\n`)).toBe("openvpn");
    expect(await type("wg0.conf", "[Interface]\nPrivateKey = abc\n[Peer]\n")).toBe("wireguard");
    expect(await type("config", "apiVersion: v1\nclusters:\n- x\nusers:\n- y\n")).toBe("kubeconfig");
    expect(await type("own.key", blocks(PAIR)[0] as string)).toBe("pem_key");
    expect(await type("licence.txt", "Alexandre")).toBe("file");
    expect(await type("empty", "")).toBe("file");
  });

  it("keeps what is damaged as a file", async () => {
    expect((await kept("b.pem", "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n")).type).toBe("file");
    expect((await kept("b.pem", "-----BEGIN CERTIFICATE-----")).type).toBe("file");
    expect((await kept("x", Buffer.from([0x30, 0xff]))).type).toBe("file");
    for (const cut of [1, 2, 5, 40, 300]) {
      await read("x.p12", P12.subarray(0, cut), PASSWORD);
      expect((await kept("x.cer", DER.subarray(0, cut))).cert).toBeNull();
    }
    expect((await kept("x.cer", Buffer.concat([DER, Buffer.from([0xff])]))).cert).toBeNull();
  });

  it("keeps a bundle whole when its opener gives up", async () => {
    const file = await readVaultFile("own.p12", Buffer.from(P12), Buffer.from(PASSWORD), async () => ({ cert: null }));
    expect(file).toMatchObject({ type: "pkcs12", cert: null });
    expect((file as VaultFile).sealed?.equals(P12)).toBe(true);
  });

  it("asks the password of a bundle that gave no answer, and keeps it", async () => {
    const silent = (password: string | null) =>
      readVaultFile(
        "own.p12",
        Buffer.from(P12),
        password === null ? null : Buffer.from(password),
        async () => "no_answer",
      );
    expect(await silent(null)).toBe("needs_password");
    const file = (await silent(PASSWORD)) as VaultFile;
    expect([file.cert, file.password?.toString()]).toEqual([null, PASSWORD]);
  });

  it("does not pay for work out of reach", async () => {
    const der = derOf(blocks(LOCKED).find((one) => one.includes("ENCRYPTED")) as string);
    expect(workWithinLimits(der) && workWithinLimits(P12)).toBe(true);
    const tlv = (tag: number, ...parts: Buffer[]) => {
      const body = Buffer.concat(parts);
      return Buffer.concat([Buffer.from([tag, body.length]), body]);
    };
    const int = (n: number) => {
      const hex = n.toString(16);
      const bytes = Buffer.from(hex.padStart(hex.length + (hex.length % 2), "0"), "hex");
      return tlv(2, (bytes[0] as number) >= 0x80 ? Buffer.concat([Buffer.alloc(1), bytes]) : bytes);
    };
    const salt = tlv(4, Buffer.alloc(8, 1));
    const asks = (...numbers: number[]) => workWithinLimits(tlv(0x30, tlv(0x30, salt, ...numbers.map(int))));
    expect([asks(600_000), asks(1_000_000, 32), asks(16_384, 8, 1)]).toEqual([true, true, true]);
    expect([asks(1_000_001), asks(0xffffffff, 32), asks(2 ** 24, 8, 1), asks(1024, 8, 17)]).toEqual(
      Array(4).fill(false),
    );
    // Each part within the limit, and too many of them. One is inside an octet string, as in a bundle.
    const part = tlv(0x30, salt, int(900_000));
    expect(workWithinLimits(tlv(0x30, part, part, part, tlv(4, part)))).toBe(true);
    expect(workWithinLimits(tlv(0x30, part, part, part, part, tlv(4, part)))).toBe(false);
    // A salt written in pieces does not hide the number after it.
    const pieces = tlv(0x24, tlv(4, Buffer.alloc(4, 1)), tlv(4, Buffer.alloc(4, 1)));
    expect(workWithinLimits(tlv(0x30, tlv(0x30, pieces, int(0xffffffff))))).toBe(false);
    // A length left open is not DER.
    expect(workWithinLimits(Buffer.from([0x30, 0x80, 0, 0]))).toBe(false);
  });
});

beforeAll(() => {
  Object.assign(WORK, { password: 7, recovery: 5, passphrase: 6 });
});

async function withVault() {
  const store = openStore();
  const opener = { by: "password", secret: Buffer.from("violet anchor pebble trumpet") } as const;
  const vault = await UnlockedVault.create(store, [opener]);
  const id = vaults.createEntry(store, { title: "Client VPN", kind: "certificate", level: ALL_PROJECTS }, "human");
  const secret = (field: SecretField) => vault.secret(store, id, field)?.toString() ?? null;
  const names = (entry: VaultEntry = vaults.entry(store, id)) => entry.secrets.map(({ field }) => field);
  return { store, vault, id, secret, names };
}

describe("the file of an entry", () => {
  it("is put back together as it is saved, and replaced with all it brought", async () => {
    const { store, vault, id, secret, names } = await withVault();
    vault.setFile(store, id, await kept("client.pem", LOCKED, PASSWORD), "human");
    const entry = vaults.entry(store, id);
    expect(fileOf(entry)).toEqual({ name: "client.pem", type: "pem_pair", size: LOCKED.length, text: false });
    expect(names()).toEqual(["password", "private_key"]);
    expect(validUntil(entry)).toBe(own.validUntil);
    // The text of the certificates is not read with each list.
    expect(entry.fields.some(({ name }) => name === "@chain")).toBe(false);
    const saved = vault.fileBytes(store, id) as Buffer;
    expect(await kept("again.pem", saved, PASSWORD)).toMatchObject({ type: "pem_pair", cert: own });
    expect(saved.toString()).not.toContain("null");

    vault.setFile(store, id, await kept("own.cer", DER), "human");
    expect(names()).toEqual([]);
    expect(vault.fileBytes(store, id)?.equals(DER)).toBe(true);

    // A password of the entry's own stays.
    vault.setSecret(store, id, "password", Buffer.from("typed"), "human");
    vault.setFile(store, id, await kept("licence.txt", "Alexandre"), "human");
    expect(names()).toEqual(["file", "password"]);
    expect(fileOf(vaults.entry(store, id))?.text).toBe(true);
    expect(validUntil(vaults.entry(store, id))).toBeNull();
    expect(vault.fileBytes(store, id)?.toString()).toBe("Alexandre");
    vaults.deleteFile(store, { id }, "human");
    expect(names()).toEqual(["password"]);
    expect(secret("password")).toBe("typed");
    expect(vaults.entry(store, id).fields).toEqual([]);
  });

  it("may be larger than a typed secret, and its fields are nobody's to write", async () => {
    const { store, vault, id } = await withVault();
    vault.setFile(store, id, await kept("big.bin", Buffer.alloc(256 * 1024, 0xff)), "human");
    expect(refusal(() => vault.setSecret(store, id, "note", Buffer.alloc(65 * 1024, 65), "human"))).toContain("64 KiB");
    const refused = "is a built-in field name";
    expect(refusal(() => vaults.addField(store, { id, name: "@subject", value: "x" }, "human"))).toContain(refused);
    expect(refusal(() => vaults.setProp(store, { id, name: "@subject", value: "x" }, "human"))).toContain("not a row");
    const uuid = vaults.addField(store, { id, name: "Team", value: "x" }, "human");
    expect(refusal(() => vaults.updateField(store, { id, uuid, name: "@chain" }, "human"))).toContain(refused);
  });

  it("travels in a backup", async () => {
    const { store, vault, id } = await withVault();
    vault.setFile(store, id, await kept("client.pem", PAIR), "human");
    const [entry] = exportVault(store, null)?.entries ?? [];
    expect(entry?.fields.find(({ name }) => name === "@chain")?.value).toContain("BEGIN CERTIFICATE");
    expect(JSON.stringify(entry)).not.toContain("BEGIN PRIVATE KEY");
  });

  it("ends one day, seen from the projects that see it", async () => {
    const { store, vault, id } = await withVault();
    const { project } = levels(store);
    vault.setFile(store, id, await kept("own.cer", DER), "human");
    vault.lock();
    expect(vaults.certificateEnds(store, project)).toEqual([
      { id, title: "Client VPN", level: ALL_PROJECTS, validUntil: own.validUntil },
    ]);
    // The fields stay with another kind, which shows none.
    vaults.updateVaultEntry(store, id, { kind: "login" }, "human");
    expect(vaults.certificateEnds(store, project)).toEqual([]);
  });
});

describe("the undo of an entry", () => {
  const undo = (store: Store, id: number, state: string) => putBack(store, { id, state }, "human");

  it("brings back what it held, still sealed, with the vault locked", async () => {
    const { store, vault, id, secret } = await withVault();
    const { project, epic } = levels(store);
    vault.setSecret(store, id, "password", Buffer.from("first"), "human");
    vault.addSecretField(store, id, { name: "PIN", value: Buffer.from("1234") }, "human");
    vault.setFile(store, id, await kept("client.pem", PAIR), "human");
    const before = stateOf(store, id);
    const was = vaults.entry(store, id);
    expect(stateOf(store, id)).toBe(before);

    vault.setSecret(store, id, "password", Buffer.from("second"), "human");
    vaults.deleteField(store, { id, uuid: was.fields.find(({ name }) => name === "PIN")?.uuid as string }, "human");
    vault.setFile(store, id, await kept("licence.txt", "Alexandre"), "human");
    vaults.updateVaultEntry(store, id, { title: "Other", kind: "login", username: "a", sites: ["b.fr"] }, "human");
    vaults.moveEntry(store, { id, level: { projectId: project, epicId: epic } }, "human");
    const after = stateOf(store, id);

    undo(store, id, before);
    expect(stateOf(store, id)).toBe(before);
    expect(vaults.entry(store, id)).toEqual({ ...was, updatedAt: expect.any(Number) });
    expect(secret("password")).toBe("first");
    vault.lock();
    undo(store, id, after);
    expect(vaults.entry(store, id)).toMatchObject({ title: "Other", level: { projectId: project, epicId: epic } });
  });

  it("is refused once its level, its state or the entry is gone", async () => {
    const { store, id } = await withVault();
    const { project } = levels(store);
    vaults.moveEntry(store, { id, level: { projectId: project, epicId: null } }, "human");
    const there = stateOf(store, id);
    vaults.moveEntry(store, { id, level: ALL_PROJECTS }, "human");
    expect(refusal(() => undo(store, id, "forgotten"))).toContain("not_found");
    moveToTrash(store, { kind: "project", id: project }, "human");
    expect(refusal(() => undo(store, id, there))).toContain("not_found");
    expect(vaults.entry(store, id).level).toEqual(ALL_PROJECTS);
  });

  it("brings back the key a value of another vault waits for", async () => {
    const { store, id } = await withVault();
    store.write(() => {
      store.run("INSERT INTO vault_secrets (entry_id, field, key_id, sealed) VALUES (?, 'note', 'other', x'01')", id);
      store.run(
        "INSERT INTO vault_keys (uuid, key_id, kind, wrap, created_at) VALUES ('w', 'other', 'foreign', x'02', 1)",
      );
    });
    const before = stateOf(store, id);
    vaults.deleteFile(store, { id }, "human");
    store.write(() => {
      store.run("DELETE FROM vault_secrets WHERE entry_id = ?", id);
      vaults.dropUnusedForeignKeys(store);
    });
    expect(vaults.foreignKeys(store)).toEqual([]);
    undo(store, id, before);
    expect(vaults.foreignKeys(store)).toMatchObject([{ keyId: "other", entries: 1 }]);
  });

  it("a new entry goes without a trace only while it holds nothing", async () => {
    const { store, id } = await withVault();
    const typed = vaults.createEntry(store, { title: "Login", kind: "login", level: ALL_PROJECTS }, "human");
    vaults.updateVaultEntry(store, typed, { username: "alexandre" }, "human");
    expect(vaults.discardEntry(store, { id: typed })).toBe(false);
    expect(vaults.discardEntry(store, { id })).toBe(true);
    expect(vaults.entries(store, null).map((entry) => entry.id)).toEqual([typed]);
  });
});
