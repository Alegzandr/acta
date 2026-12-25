/** An agent's way to a value: what it sees, what the person is asked, and what an answer covers. */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, queries } from "../src/core/api.ts";
import { fill } from "../src/core/browser/fill.ts";
import { run } from "../src/core/browser/ops.ts";
import { ALL_PROJECTS } from "../src/core/model.ts";
import * as records from "../src/core/store/records.ts";
import type { Store } from "../src/core/store/store.ts";
import { moveToTrash } from "../src/core/store/trash.ts";
import * as vaults from "../src/core/store/vault.ts";
import { applyStep } from "../src/core/undo.ts";
import { ANSWER_MS, type Caller, type FillRequest, LIST_BUDGET, vaultList } from "../src/core/vault/broker.ts";
import { WORK } from "../src/core/vault/crypto.ts";
import type { VaultAccess } from "../src/core/vault/model.ts";
import { UnlockedVault } from "../src/core/vault/unlocked.ts";
import { VaultBroker } from "../src/main/vault/broker.ts";
import { accessChange } from "../src/renderer/steps.ts";
import type { VaultAnswer, VaultAsks } from "../src/shared/vault.ts";
import { FakeHost } from "./browser/fake.ts";
import { openStore } from "./helpers.ts";

const PASSWORD = "hunter2-Alexandre";
const ACCESS: VaultAccess = { on: true, signIn: true, http: false, run: false, httpHosts: null, ask: "session" };

let store: Store;
let vault: UnlockedVault;
let open: boolean;
let page: string;
let states: VaultAsks[];
let broker: VaultBroker;
let id: number;

beforeAll(() => void Object.assign(WORK, { password: 7, recovery: 5, passphrase: 6 }));
beforeEach(async () => {
  store = openStore();
  vault = await UnlockedVault.create(store, [{ by: "password", secret: Buffer.from("violet anchor pebble trumpet") }]);
  open = true;
  states = [];
  page = `P-${records.createProject(store, { title: "Alexandre" }, "human")}`;
  broker = new VaultBroker({
    ...{ store, vault: () => (open ? vault : null), terminal: () => ({ page, n: 2 }) },
    ...{ used() {}, lock() {}, asked() {}, onWrite() {}, log() {}, changed: (state) => void states.push(state) },
  });
  id = login("GitHub");
  broker.attach(1, "s1");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
});
afterEach(() => void vi.useRealTimers());

function login(title: string, access = ACCESS): number {
  const made = vaults.createEntry(store, { title, kind: "login", level: ALL_PROJECTS }, "human");
  vaults.updateVaultEntry(store, made, { username: "alexandre", sites: ["https://github.com"] }, "human");
  vault.setSecret(store, made, "password", Buffer.from(PASSWORD), "human");
  vaults.setVaultAccess(store, { id: made, access });
  return made;
}
const caller = (over: Partial<Caller> = {}): Caller => ({
  ...{ agent: "claude", session: "s1", page, launch: "one", signal: new AbortController().signal },
  ...over,
});
const request = (over: Partial<FillRequest> = {}): FillRequest => ({
  ...{ caller: caller(), entry: id, field: "password", browser: 1, origin: "https://github.com", document: "d1" },
  ...over,
});
/** Once the bar can be read. */
async function answer(said: VaultAnswer, after = 700) {
  await vi.advanceTimersByTimeAsync(after);
  return broker.answer(broker.state.asks[0]?.id ?? 0, said);
}
const outcomes = () =>
  vaults
    .activity(store, id)
    .items.filter(({ actor }) => actor !== "human")
    .map(({ outcome }) => outcome);
const change = (access: Partial<VaultAccess>) => {
  vaults.setVaultAccess(store, { id, access: { ...ACCESS, ...access } });
  broker.dataChanged();
};

describe("the person's answer", () => {
  it("nothing is decrypted before it, and it tells what it covers", async () => {
    const read = vi.spyOn(vault, "secret");
    const asked = broker.fill(request());
    expect(broker.state.asks).toMatchObject([
      {
        ...{ agent: "claude", page, instance: 2, entry: id, title: "GitHub", forSession: true, late: false },
        wish: { use: "sign_in", site: "github.com", browser: 1, fields: ["username", "password"], once: false },
      },
    ]);
    expect(JSON.stringify(states)).not.toContain(PASSWORD);
    expect(read).not.toHaveBeenCalled();
    expect(await answer("allow")).toBe(true);
    expect(await asked).toEqual({ given: { value: PASSWORD } });
    expect(outcomes()).toEqual(["allowed"]);
    expect(broker.state.asks).toEqual([]);
  });

  it("a press before the bar can be read allows nothing", async () => {
    const asked = broker.fill(request());
    expect(await answer("allow", 100)).toBe(false);
    expect(await answer("deny", 0)).toBe(true);
    expect(await asked).toEqual({ refused: "denied" });
    expect(outcomes()).toEqual(["denied"]);
  });

  it("the request behind it starts its own wait to be read", async () => {
    const first = broker.fill(request());
    void broker.fill(request({ document: "d2" }));
    await answer("deny");
    await first;
    expect(await answer("allow", 100)).toBe(false);
    expect(await answer("allow")).toBe(true);
  });

  it("nobody answers: told no, and the bar stays until it is dismissed", async () => {
    const asked = broker.fill(request());
    await vi.advanceTimersByTimeAsync(ANSWER_MS);
    expect(await asked).toEqual({ refused: "timed_out" });
    const [late] = broker.state.asks;
    expect(late?.late).toBe(true);
    expect(broker.answer(late?.id ?? 0, "allow")).toBe(false);
    broker.dismiss(late?.id ?? 0);
    expect(broker.state.asks).toEqual([]);
  });

  it("the session ends: the request leaves the bar", async () => {
    const gone = new AbortController();
    const asked = broker.fill(request({ caller: caller({ signal: gone.signal }) }));
    gone.abort();
    expect(await asked).toEqual({ refused: "cancelled" });
    expect(broker.state.asks).toEqual([]);
  });

  it("locked: it waits for the vault to open, then is read again", async () => {
    open = false;
    const asked = broker.fill(request());
    expect(await answer("allow")).toBe(false);
    open = true;
    broker.unlocked();
    expect(await answer("allow", 100)).toBe(false);
    expect(await answer("allow")).toBe(true);
    expect(await asked).toEqual({ given: { value: PASSWORD } });
  });

  it.each([
    ["its access is off", { on: false }, "not_found"],
    ["the use is no longer allowed", { signIn: false }, "not_allowed"],
  ] as const)("%s by the time it is allowed: no value", async (_, access, refused) => {
    const asked = broker.fill(request());
    change(access);
    await answer("allow");
    expect(await asked).toEqual({ refused });
  });

  it("the site is gone by the time it is allowed: no value", async () => {
    const asked = broker.fill(request());
    vaults.updateVaultEntry(store, id, { sites: ["https://example.com"] }, "human");
    await answer("allow");
    expect(await asked).toEqual({ refused: "wrong_site" });
  });

  it("no line in the activity, no value", async () => {
    const asked = broker.fill(request());
    store.write(() =>
      store.run("CREATE TRIGGER full BEFORE INSERT ON vault_activity BEGIN SELECT RAISE(ABORT, 'full'); END"),
    );
    await answer("allow");
    expect(await asked).toEqual({ refused: "failed" });
  });

  it("a program that asks in a loop does not fill the bar", async () => {
    for (let n = 0; n < 20; n++) void broker.fill(request({ document: `d${n}` }));
    expect(await broker.fill(request())).toEqual({ refused: "busy" });
  });
});

describe("what one answer covers", () => {
  /** Whether a request is given a value without asking. */
  const isCovered = async (over: Partial<FillRequest> = {}) => {
    const before = broker.state.asks.length;
    const asked = broker.fill(request(over));
    const now = broker.state.asks.slice(before)[0];
    if (now) broker.answer(now.id, "deny");
    await asked;
    return !now;
  };
  const allow = async (how: "allow" | "allow_session") => {
    const asked = broker.fill(request());
    await answer(how);
    await asked;
  };

  it("allow: this sign-in, for two minutes", async () => {
    await allow("allow");
    expect(await isCovered({ field: "username" })).toBe(true);
    expect(await isCovered({ document: "d2" })).toBe(false);
    expect(await isCovered({ browser: 2 })).toBe(false);
    expect(await isCovered({ caller: caller({ session: "s2" }) })).toBe(false);
    expect(await isCovered({ caller: caller({ session: null }) })).toBe(false);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(await isCovered()).toBe(false);
    expect(outcomes().toReversed().slice(0, 2)).toEqual(["allowed", "allowed_earlier"]);
  });

  it("allow for this session: any of its sign-ins, until its last connection closes", async () => {
    await allow("allow_session");
    expect(broker.state.allowed).toMatchObject([{ entry: id, use: "sign_in", agent: "claude", page }]);
    broker.attach(2, "s1");
    broker.detach(1);
    expect(await isCovered({ document: "d9", browser: 3 })).toBe(true);
    expect(await isCovered({ caller: caller({ session: "s2" }) })).toBe(false);
    broker.detach(2);
    broker.attach(3, "s1");
    expect(broker.state.allowed).toEqual([]);
    expect(await isCovered({ document: "d9" })).toBe(false);
  });

  it.each([
    [
      "a site",
      () => vaults.updateVaultEntry(store, id, { sites: ["https://github.com", "https://example.com"] }, "human"),
    ],
    ["its kind", () => vaults.updateVaultEntry(store, id, { kind: "server" }, "human")],
    [
      "its level",
      () => vaults.moveEntry(store, { id, level: { projectId: Number(page.slice(2)), epicId: null } }, "human"),
    ],
  ])("a change of %s ends it", async (_, turn) => {
    await allow("allow_session");
    turn();
    broker.dataChanged();
    expect(broker.state.allowed).toEqual([]);
  });

  it("answered once its last connection is closed, it is not kept", async () => {
    const asked = broker.fill(request());
    broker.detach(1);
    await answer("allow_session");
    await asked;
    expect(broker.state.allowed).toEqual([]);
  });

  it.each(["a lock", "Revoke"])("%s ends the two minutes of a sign-in", async (how) => {
    await allow("allow");
    const asked = broker.fill(request({ document: "d2" }));
    await answer("allow_session");
    await asked;
    if (how === "Revoke") broker.revoke(broker.state.allowed[0]?.id ?? 0);
    else broker.locked();
    expect(await isCovered()).toBe(false);
  });

  it("a lock ends it", async () => {
    await allow("allow_session");
    broker.locked();
    expect(broker.state.allowed).toEqual([]);
    expect(await isCovered()).toBe(false);
  });

  it("a change of the access ends it, and undoing the change does not bring it back", async () => {
    await allow("allow_session");
    change({ on: false });
    change({});
    expect(broker.state.allowed).toEqual([]);
    expect(await isCovered()).toBe(false);
  });

  it("revoked, the sign-in it is in asks again too", async () => {
    await allow("allow_session");
    broker.revoke(broker.state.allowed[0]?.id ?? 0);
    expect(await isCovered()).toBe(false);
  });

  it("without a session of its own, one field once", async () => {
    const mine = { caller: caller({ session: null }) };
    const asked = broker.fill(request(mine));
    expect(broker.state.asks[0]).toMatchObject({ forSession: false, wish: { fields: ["password"], once: true } });
    expect(await answer("allow_session")).toBe(false);
    expect(await answer("allow")).toBe(true);
    await asked;
    expect(await isCovered(mine)).toBe(false);
  });

  it("asked each time from now on: what the session was allowed is asked again", async () => {
    await allow("allow_session");
    change({ ask: "each_time" });
    expect(broker.state.allowed).toEqual([]);
    expect(await isCovered()).toBe(false);
  });

  it("asked each time: no answer is offered for the session", async () => {
    change({ ask: "each_time" });
    void broker.fill(request());
    expect(broker.state.asks[0]?.forSession).toBe(false);
    expect(await answer("allow_session")).toBe(false);
  });
});

it("the access is undone and done again on its own, and not over a later change", () => {
  const to = { ...ACCESS, on: false };
  const step = accessChange(null, id, ACCESS, to);
  vaults.setVaultAccess(store, { id, access: to });
  vaults.updateVaultEntry(store, id, { title: "Later" }, "human");
  expect(applyStep(store, step.undo, queries, commands)).toBe(true);
  expect(vaults.entry(store, id)).toMatchObject({ title: "Later", access: ACCESS });
  expect(applyStep(store, step.redo, queries, commands)).toBe(true);
  expect(vaults.entry(store, id).access).toEqual(to);
  vaults.setVaultAccess(store, { id, access: { ...to, run: true } });
  expect(applyStep(store, step.undo, queries, commands)).toBe(false);
});

it("the activity comes by pages, the newest first, each line with its record while there is one", () => {
  const topic = records.createTopic(store, { projectId: Number(page.slice(2)), title: "Sign in" }, "human");
  const { uuid } = records.topic(store, topic);
  const before = vaults.activity(store, id).total;
  for (const [at, page] of [uuid, uuid, "gone", null].entries()) {
    vaults.addActivity(store, id, { at: Date.now() + 1000 + at, actor: "claude", action: "sign_in", page });
  }
  const read = (offset: number) => queries["vault.activity"](store, { id, offset, limit: 3 });
  expect(read(0).total).toBe(before + 4);
  expect(read(0).items.map(({ record }) => record?.title ?? null)).toEqual([null, null, "Sign in"]);
  expect(read(3).items[0]?.record).toEqual({ kind: "topic", id: topic, title: "Sign in" });
  moveToTrash(store, { kind: "topic", id: topic }, "human");
  expect(read(3).items[0]?.record).toBeNull();
});

describe("what an agent sees", () => {
  it("only what is shared, at its page's level", () => {
    const hidden = login("Hidden", { ...ACCESS, on: false });
    const other = records.createProject(store, { title: "Other" }, "human");
    const elsewhere = vaults.createEntry(
      store,
      { title: "Elsewhere", kind: "login", level: { projectId: other, epicId: null } },
      "human",
    );
    vaults.setVaultAccess(store, { id: elsewhere, access: ACCESS });
    const seen = (over: Partial<Caller>) => broker.shared(caller(over)).map((one) => one.id);
    expect(seen({})).toEqual([id]);
    expect(seen({ page: null })).toEqual([id]);
    expect(seen({ page: `P-${other}` }).toSorted()).toEqual([id, elsewhere].toSorted());
    const { text } = vaultList(broker.shared(caller()), "claude", {});
    expect(text).toBe(
      `vault · 1 shared with Claude Code · values are never shown\nV-${id} "GitHub" login · alexandre · github.com · sign in`,
    );
    expect(hidden).toBeGreaterThan(0);
  });

  it("one with its access off answers as one that does not exist, and keeps no line", async () => {
    change({ on: false });
    expect(await broker.fill(request())).toEqual({ refused: "not_found" });
    expect(await broker.fill(request({ entry: 9_999 }))).toEqual({ refused: "not_found" });
    expect(outcomes()).toEqual([]);
  });

  it("the list keeps to its budget, and says what is left", () => {
    for (let n = 0; n < 60; n++) login(`Entry ${n} ${"x".repeat(80)}`);
    const { text } = vaultList(broker.shared(caller()), "codex", {});
    expect(text.length).toBeLessThanOrEqual(LIST_BUDGET);
    expect(text).toMatch(/\n\+\d+ more; narrow with query or level$/);
    expect(vaultList(broker.shared(caller()), "codex", { query: "github" }).text).toContain(`V-${id} `);
    expect(vaultList([], "codex", { level: "T-3" }).ok).toBe(false);
  });
});

describe("fill_credential", () => {
  let host: FakeHost;
  beforeEach(() => {
    host = new FakeHost();
    host.url = "https://github.com/login";
    host.events.origin = "https://github.com";
    host.isSetUp = true;
  });
  const filler = () => ({ broker, caller: caller(), browser: 1 });
  const ask = (args: object = {}) =>
    fill(host, filler(), { ref: "e5", entry: `V-${id}`, field: "password", ...args } as never);
  const allowed = async (args?: object) => {
    const asked = ask(args);
    await vi.advanceTimersByTimeAsync(0);
    await answer("allow");
    await vi.advanceTimersByTimeAsync(1_000);
    return asked;
  };

  it("fills the field, and no reply ever has the value", async () => {
    const reply = await allowed();
    expect(reply).toEqual({ ok: true, text: `ok filled the password of V-${id} into e5` });
    expect(host.typed.get(5)).toBe(PASSWORD);
    // The page writes it back.
    host.tree.nodes.push({ nodeId: "z", ignored: false, role: { value: "StaticText" }, name: { value: PASSWORD } });
    host.tree.nodes[0]?.childIds?.push("z");
    const read = await run(host, { op: "snapshot", args: {} } as never, filler());
    expect(read.text).not.toContain(PASSWORD);
    expect(read.text).toContain(`[V-${id}.password]`);
    const shot = await run(host, { op: "screenshot", args: {} } as never, filler());
    expect(shot.ok).toBe(false);
    expect(host.shots).toEqual([]);
  });

  it("the name goes into a field for an address", async () => {
    host.inputs.set(5, ["type", "email"]);
    await allowed({ field: "username" });
    expect(host.typed.get(5)).toBe("alexandre");
  });

  it("a one-time code is six digits, and its seed goes nowhere", async () => {
    vault.setSecret(store, id, "totp", Buffer.from("JBSWY3DPEHPK3PXP"), "human");
    host.inputs.set(5, ["type", "text"]);
    const reply = await allowed({ field: "totp" });
    expect(reply.ok).toBe(true);
    expect(host.typed.get(5)).toMatch(/^\d{6}$/);
    expect(reply.text).not.toContain(host.typed.get(5));
  });

  it("a code in several boxes: none says its digit", async () => {
    vault.setSecret(store, id, "totp", Buffer.from("JBSWY3DPEHPK3PXP"), "human");
    host.inputs.set(5, ["type", "text"]);
    host.keeps = 1;
    expect((await allowed({ field: "totp" })).ok).toBe(true);
    const box = { ignored: false, role: { value: "textbox" }, name: { value: "Digit 2" } };
    host.tree.nodes.push({ ...box, nodeId: "b2", backendDOMNodeId: 77, value: { value: "7" } });
    host.tree.nodes[0]?.childIds?.push("b2");
    const { text } = await run(host, { op: "snapshot", args: {} } as never, filler());
    const line = text.split("\n").find((one) => one.includes("e77"));
    expect(line).toContain(`[V-${id}.totp]`);
    expect(line).not.toContain('"7"');
  });

  it("a field left with text is replaced", async () => {
    host.typed.set(5, "old");
    await allowed();
    expect(host.typed.get(5)).toBe(PASSWORD);
  });

  it("what an edit would leave of a value is not told: the field cannot be edited, and says only its label", async () => {
    await allowed();
    host.inputs.set(5, ["type", "text"]);
    const type = (args: object) => run(host, { op: "type", args: { ref: "e5", ...args } } as never, filler());
    for (const args of [{ key: "Backspace" }, { clear: true }, { text: "x" }]) {
      expect((await type(args)).text).toMatch(/holds a value filled from the vault/);
    }
    const field = host.tree.nodes.find((one) => one.backendDOMNodeId === 5);
    Object.assign(field ?? {}, { value: { value: PASSWORD.slice(0, 9) } });
    const { text } = await run(host, { op: "snapshot", args: {} } as never, filler());
    expect(text).not.toContain(PASSWORD.slice(0, 9));
    expect(text).toContain(`[V-${id}.password]`);
  });

  it("a field that cuts the value is emptied, and the agent is told", async () => {
    host.keeps = 9;
    expect((await allowed()).text).toMatch(/does not keep the whole password/);
    expect(host.typed.get(5)).toBe("");
    expect(outcomes()).toEqual(["failed", "allowed"]);
  });

  it("a value in a frame stops the screenshot, and so does a frame that cannot be read", async () => {
    await allowed();
    const shot = async () => (await run(host, { op: "screenshot", args: {} } as never, filler())).text;
    expect(await shot()).toMatch(/^screenshot/);
    const root = host.tree.nodes[0];
    host.tree.nodes.push({ nodeId: "f", ignored: false, role: { value: "Iframe" }, name: { value: "" } });
    root?.childIds?.push("f");
    expect(await shot()).toMatch(/a frame of another site cannot be checked/);
    host.frames.set("f1", {
      nodes: [{ nodeId: "1", ignored: false, role: { value: "StaticText" }, name: { value: PASSWORD } }],
    });
    expect(await shot()).toMatch(/the page shows a value/);
  });

  it("a guess, on a page or in a call, says nothing and stops the browser", async () => {
    await allowed();
    const guess = await run(host, { op: "type", args: { ref: "e2", text: `a ${PASSWORD} b` } } as never, filler());
    expect(guess.text).toMatch(/^stopped by Acta/);
    expect(guess.text).not.toContain("[V-");
    expect(host.stopped).toBe(true);
    host.stopped = false;
    host.events.origin = "http://localhost:3000";
    host.tree.nodes.push({ nodeId: "z", ignored: false, role: { value: "StaticText" }, name: { value: PASSWORD } });
    host.tree.nodes[0]?.childIds?.push("z");
    expect((await run(host, { op: "read", args: {} } as never, filler())).text).toMatch(/^stopped by Acta/);
    expect(outcomes()).toEqual(["wrong_site", "wrong_site", "allowed"]);
  });

  it.each([
    ["another site", { url: "https://github.com.example.com/" }, {}, /not one of V-\d+'s sites/, ["wrong_site"]],
    ["http for an https site", { url: "http://github.com/" }, {}, /not one of V-\d+'s sites/, ["wrong_site"]],
    ["a document its site sandboxed", { origin: "null" }, {}, /not one of V-\d+'s sites/, ["wrong_site"]],
    ["a password in a text field", {}, { ref: "e2" }, /does not take the password/, ["refused"]],
    ["a field of a frame", {}, { ref: "e77" }, /not in the page's own document/, ["refused"]],
    ["no such value", {}, { field: "totp" }, /has no one-time code/, ["refused"]],
  ] as const)("%s: nobody is asked", async (_, on, args, said, lines) => {
    Object.assign(host, on);
    const reply = await ask(args);
    expect(reply.ok).toBe(false);
    expect(reply.text).toMatch(said);
    expect(broker.state.asks).toEqual([]);
    expect(host.typed.size).toBe(0);
    expect(outcomes()).toEqual(lines);
  });

  it.each([
    ["another document", (page: FakeHost) => void Object.assign(page, { document: "l2" })],
    ["another address", (page: FakeHost) => void Object.assign(page, { url: "https://example.com/" })],
    ["the field became a text one", (page: FakeHost) => void page.inputs.set(5, ["type", "text"])],
  ])("%s while the person was asked: nothing is filled", async (_, turn) => {
    const asked = ask();
    await vi.advanceTimersByTimeAsync(0);
    turn(host);
    await answer("allow");
    expect((await asked).text).toMatch(/the page changed .*nothing was filled/);
    expect(host.typed.size).toBe(0);
    expect(outcomes()).toEqual(["refused", "allowed"]);
  });

  it("Stop takes the request off the bar", async () => {
    const asked = ask();
    await vi.advanceTimersByTimeAsync(0);
    host.stopped = true;
    expect((await asked).text).toBe("cancelled: it was stopped while it waited");
    expect(broker.state.asks).toEqual([]);
  });
});
