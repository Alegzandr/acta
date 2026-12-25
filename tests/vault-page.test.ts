/** What the vault's pages and dialog decide, without a page. */
import { describe, expect, test } from "vitest";
import type { ProjectTree } from "../src/core/model.ts";
import type { ForeignKey, SecretField, VaultEntry, VaultInfo } from "../src/core/vault/model.ts";
import { vaultChange } from "../src/renderer/steps.ts";
import { foreignWith, otherForeign, stepAfterUnlock, unlockStep, withoutHello } from "../src/renderer/vault/flow.ts";
import {
  certificateText,
  codeGroups,
  entryExpiry,
  expiry,
  fileProblem,
  groupsOf,
  hostsOf,
  isHostName,
  isPort,
  levelName,
  matches,
  missingProps,
  missingSecrets,
  secretRef,
  secretRows,
} from "../src/renderer/vault/rows.ts";
import { translator } from "../src/shared/i18n/index.ts";

const info = (over: Partial<VaultInfo>): VaultInfo => ({
  ...{ uuid: "u", createdAt: 1, passwordChangedAt: null, recoveryMadeAt: null, hello: false, entries: 0 },
  ...over,
});
const foreign = (opensWith: Partial<ForeignKey["opensWith"]>): ForeignKey => ({
  ...{ keyId: "k", importedAt: 1, entries: 2 },
  opensWith: { passphrase: false, recovery: false, password: false, ...opensWith },
});
const entry = (over: Partial<VaultEntry>): VaultEntry => ({
  ...{ id: 1, uuid: "e", title: "GitHub", kind: "login", username: null, sites: [], fields: [], secrets: [] },
  ...{ level: { projectId: null, epicId: null }, lastUsedAt: null, lastUsedBy: null, createdBy: "human" },
  ...{ createdAt: 1, updatedAt: 1, updatedBy: "human", deletedAt: null, deletedBy: null },
  access: { on: false, signIn: true, http: false, run: false, httpHosts: null, ask: "each_time" },
  ...over,
});
const secrets = (...fields: SecretField[]) => fields.map((field) => ({ field, fromBackup: false }));
const field = (name: string, value: string | null) => ({ uuid: `u-${name}`, name, secret: value === null, value });

describe("the way in", () => {
  test("on Windows, Windows Hello, then the recovery key, then a password brought from elsewhere", () => {
    expect(unlockStep(info({ hello: true, recoveryMadeAt: 1 }), true)).toBe("hello");
    expect(unlockStep(info({ recoveryMadeAt: 1, passwordChangedAt: 1 }), true)).toEqual({
      name: "recovery",
      why: "not_set",
    });
    expect(unlockStep(info({ passwordChangedAt: 1 }), true)).toEqual({ name: "master" });
    expect(unlockStep(info({}), true)).toEqual({ name: "damaged" });
  });
  test("elsewhere, the master password, then the recovery key", () => {
    expect(unlockStep(info({ passwordChangedAt: 1, hello: true }), false)).toEqual({ name: "master" });
    expect(unlockStep(info({ recoveryMadeAt: 1, hello: true }), false)).toEqual({ name: "recovery", why: "plain" });
    expect(unlockStep(info({ hello: true }), false)).toEqual({ name: "damaged" });
  });
  test("when Windows Hello was reset", () => {
    expect(withoutHello(info({ recoveryMadeAt: 1 }))).toEqual({ name: "recovery", why: "reset" });
    expect(withoutHello(info({ passwordChangedAt: 1 }))).toEqual({ name: "master" });
    expect(withoutHello(info({}))).toEqual({ name: "damaged" });
  });
});

describe("after an unlock", () => {
  test("this computer's own way in comes before the entries of a backup", () => {
    const keys = [foreign({ passphrase: true })];
    expect(stepAfterUnlock(info({}), keys, true)).toEqual({ name: "words", why: "make" });
    expect(stepAfterUnlock(info({ recoveryMadeAt: 1 }), keys, true, { fresh: true })).toEqual({
      name: "hello_setup",
      fresh: true,
    });
    expect(stepAfterUnlock(info({ recoveryMadeAt: 1, hello: true }), keys, true)).toEqual({ name: "foreign" });
    expect(stepAfterUnlock(info({ recoveryMadeAt: 1, hello: true }), keys, true, { reset: true })?.name).toBe(
      "hello_setup",
    );
    expect(stepAfterUnlock(info({ recoveryMadeAt: 1 }), keys, false)).toEqual({ name: "master_setup" });
    expect(stepAfterUnlock(info({ passwordChangedAt: 1 }), [], false)).toBeNull();
  });
  test("a backup is opened by its passphrase first, then by its vault's own key", () => {
    const all = foreign({ passphrase: true, recovery: true, password: true });
    expect(foreignWith(all)).toBe("passphrase");
    expect(otherForeign(all, "passphrase")).toBe("recovery");
    expect(otherForeign(all, "recovery")).toBe("password");
    expect(otherForeign(all, "password")).toBeNull();
    expect(foreignWith(foreign({ password: true }))).toBe("password");
    expect(otherForeign(foreign({ passphrase: true }), "passphrase")).toBeNull();
  });
});

describe("the rows of an entry", () => {
  test("the template's secrets, set or not, then its optional ones once set, then the custom ones", () => {
    const login = entry({
      fields: [field("Security answer", null), field("Team", "Atlas")],
      secrets: secrets("note", "field:u-Security answer"),
    });
    expect(secretRows(login).map((row) => [row.field, row.set])).toEqual([
      ["password", false],
      ["note", true],
      ["field:u-Security answer", true],
    ]);
    expect(missingSecrets(login)).toEqual(["totp"]);
  });
  test("a key pair is for SSH, and a passphrase for a private key", () => {
    const ssh = entry({ kind: "server" });
    expect(secretRows(ssh).map((row) => row.field)).toEqual(["password", "private_key"]);
    expect(missingProps(ssh)).toEqual(["ssh_public_key"]);
    expect(missingSecrets(ssh)).toEqual(["note"]);
    expect(missingSecrets(entry({ kind: "server", secrets: secrets("private_key") }))).toContain("passphrase");
    const rdp = entry({ kind: "server", fields: [field("protocol", "rdp")] });
    expect(secretRows(rdp).map((row) => row.field)).toEqual(["password"]);
    expect(missingProps(rdp)).toEqual([]);
  });
  test("a value of another kind is still shown", () => {
    const note = entry({ kind: "secret_note", secrets: secrets("password") });
    expect(secretRows(note).map((row) => row.field)).toEqual(["note", "password"]);
  });
  test("the name Claude Code asks a value by", () => {
    const row = { field: "password", custom: null, set: true } as const;
    expect(secretRef("api_token", row)).toBe("secret");
    expect(secretRef("login", row)).toBe("password");
    expect(secretRef("env", { field: "field:x", custom: { uuid: "x", name: "API key 2" }, set: true })).toBe(
      "API_key_2",
    );
  });
  test("hosts, codes, names and ports", () => {
    expect(hostsOf(entry({ sites: ["https://github.com", "http://localhost:5173"] }))).toEqual([
      "github.com",
      "http://localhost:5173",
    ]);
    expect(hostsOf(entry({ kind: "server", fields: [field("host", "10.0.0.4")] }))).toEqual(["10.0.0.4"]);
    expect(codeGroups("123456")).toBe("123 456");
    expect(codeGroups("12345678")).toBe("1234 5678");
    expect(["db.example.com", "::1", "10.0.0.4"].every(isHostName)).toBe(true);
    expect(["", "a b", "https://x.y", "x/y", "a..b"].some(isHostName)).toBe(false);
    expect(["1", "65535"].every(isPort)).toBe(true);
    expect(["0", "65536", "22a", ""].some(isPort)).toBe(false);
  });
});

describe("the list", () => {
  const trees = [
    { project: { id: 1, title: "Atlas" }, epics: [{ epic: { id: 5, title: "Import" }, topics: [] }], looseTopics: [] },
    { project: { id: 2, title: "Acta" }, epics: [], looseTopics: [] },
  ] as unknown as ProjectTree[];
  const at = (id: number, projectId: number | null, epicId: number | null = null) =>
    entry({ id, level: { projectId, epicId } });
  const ids = (entries: VaultEntry[], projectId: number | null) =>
    groupsOf(entries, projectId, trees).map((group) => group.entries.map(({ id }) => id));

  test("a project's page starts with the project, the whole vault with the entries of all", () => {
    const entries = [at(3, 1, 5), at(2, 1), at(1, null)];
    expect(ids(entries, 1)).toEqual([[2], [3], [1]]);
    expect(ids([...entries, at(4, 2)], null)).toEqual([[1], [2], [3], [4]]);
  });
  test("an entry of a level the tree does not show is not lost", () => {
    expect(ids([at(1, 9), at(2, null)], null)).toEqual([[2], [1]]);
  });
  test("a level by its name", () => {
    expect(levelName({ projectId: 1, epicId: 5 }, trees)).toBe("Import");
    expect(levelName({ projectId: 2, epicId: null }, trees)).toBe("Acta");
    expect(levelName({ projectId: null, epicId: null }, trees)).toBeNull();
  });
  test("a search reads titles, usernames, sites and fields, a secret one by its name", () => {
    const found = entry({
      username: "alexandre",
      sites: ["https://github.com"],
      fields: [field("Team", "Atlas"), field("Security answer", null)],
    });
    for (const query of ["git", " ALEX ", "github.com", "atlas", "security"]) expect(matches(found, query)).toBe(true);
    expect(matches(found, "gitlab")).toBe(false);
  });
});

describe("a certificate", () => {
  const t = translator("en");
  const now = new Date(2026, 11, 25, 15).getTime();
  const on = (month: number, day: number, hour = 12) => new Date(2027, month - 1, day, hour).getTime();
  const left = (until: number) => expiry(t, "en", until, now)?.left ?? null;

  test("says when it ends within 30 local days, and once it has", () => {
    expect(expiry(t, "en", null, now)).toBeNull();
    expect(left(on(1, 25))).toBeNull();
    expect(expiry(t, "en", on(1, 24, 1), now)).toEqual({
      ...{ tone: "warning", left: "in 30 days", short: "Expires 24 Jan" },
    });
    expect(left(new Date(2026, 11, 26, 0).getTime())).toBe("in 1 day");
    expect(left(now - 1)).toBe("today");
    expect(expiry(t, "en", new Date(2026, 11, 24, 23).getTime(), now)).toEqual({
      ...{ tone: "danger", left: "expired 1 day ago", short: "Expired" },
    });
  });
  test("counts only while the entry is of the kind that shows one", () => {
    const fields = [field("@valid_until", "1000")];
    expect(entryExpiry(t, "en", entry({ kind: "certificate", fields }))?.tone).toBe("danger");
    expect(entryExpiry(t, "en", entry({ kind: "login", fields }))).toBeNull();
  });
  test("is read in words, and found by whom it names, not by its serial", () => {
    expect(certificateText(t, "en", "@file_type", "pkcs12")).toBe("PKCS#12 bundle");
    expect(certificateText(t, "en", "@valid_from", String(on(1, 3)))).toBe("3 Jan 2027");
    const fields = [
      field("@file_name", "client.p12"),
      field("@subject", "CN=api.example.com"),
      field("@issuer", "CN=Test CA"),
      field("@serial", "0a:bc"),
    ];
    const one = entry({ kind: "certificate", title: "Client", fields });
    for (const query of ["client.p12", "api.example", "test ca"]) expect(matches(one, query)).toBe(true);
    for (const query of ["0a:bc", "@subject", "serial"]) expect(matches(one, query)).toBe(false);
  });
  test("a file that was not taken in says why, unless it waits for its password", () => {
    expect(fileProblem(t, { problem: "too_large" }, "file")).toContain("256 KB");
    expect(fileProblem(t, { problem: "too_large" }, "env")).toContain(".env");
    expect(fileProblem(t, { problem: "unreadable", reason: "EACCES" }, "file")).toBe(
      "Could not read the file. Access is denied.",
    );
    expect(fileProblem(t, { problem: "needs_password", name: "a.p12" }, "file")).toBeNull();
  });
});

test("a change of an entry is undone by the name of what it held", () => {
  const { projectId, undo, redo } = vaultChange(3, 7, "before", "after");
  expect(projectId).toBe(3);
  expect(undo.expect[0]).toMatchObject({ query: "vault.stateOf", args: { id: 7 }, is: "after" });
  expect(undo.calls).toEqual([{ name: "vault.putBack", args: { id: 7, state: "before" } }]);
  expect(redo.calls).toEqual([{ name: "vault.putBack", args: { id: 7, state: "after" } }]);
});
