/** The two tools that use a value outside the browser: what leaves, what is asked, and what comes back. */
import fs from "node:fs";
import https from "node:https";
import type { AddressInfo } from "node:net";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ALL_PROJECTS } from "../src/core/model.ts";
import * as records from "../src/core/store/records.ts";
import type { Store } from "../src/core/store/store.ts";
import * as vaults from "../src/core/store/vault.ts";
import type { Caller } from "../src/core/vault/broker.ts";
import { WORK } from "../src/core/vault/crypto.ts";
import { readVaultFile } from "../src/core/vault/file.ts";
import { Masks } from "../src/core/vault/masks.ts";
import type { VaultAccess, VaultKind } from "../src/core/vault/model.ts";
import { answerVault, type VaultDesk } from "../src/core/vault/ops.ts";
import { databaseVariables } from "../src/core/vault/run.ts";
import { UnlockedVault } from "../src/core/vault/unlocked.ts";
import { VaultBroker } from "../src/main/vault/broker.ts";
import type { VaultAnswer, VaultAsk } from "../src/shared/vault.ts";
import { openStore, tempDir } from "./helpers.ts";

const SECRET = 'Alexandre-S3cr&t/p"4ss';
const ACCESS: VaultAccess = { on: true, signIn: false, http: true, run: true, httpHosts: null, ask: "session" };
const fixture = (name: string) => fs.readFileSync(path.join(import.meta.dirname, "fixtures/net", name));
const PEM = fixture("localhost.pem").toString();
const onWindows = process.platform === "win32";

interface Heard {
  method: string;
  url: string;
  headers: Record<string, unknown>;
  body: string;
  client: string | null;
}
const heard: Heard[] = [];
/** Answers with what it was sent, as a server that keeps nothing to itself. */
const server = https.createServer({ key: PEM, cert: PEM, ca: PEM, requestCert: true, rejectUnauthorized: false });
let origin = "";
/** Lets the answer of `/later` go. */
let release: (() => void) | null = null;
beforeAll(async () => {
  Object.assign(WORK, { password: 7, recovery: 5, passphrase: 6 });
  server.on("request", async (request, answer) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString();
    const { method = "", url = "", headers } = request;
    const cert = (request.socket as import("node:tls").TLSSocket).getPeerCertificate();
    heard.push({ method, url, headers, body, client: cert?.subject?.CN ? String(cert.subject.CN) : null });
    if (url === "/moved") return answer.writeHead(302, { location: `https://evil.example/?${SECRET}` }).end();
    if (url === "/bytes") return answer.end(Buffer.from([0, 1, 2, 255]));
    if (url === "/long") return answer.end("line of text\n".repeat(200_000));
    if (url === "/slow") return;
    if (url === "/later") await new Promise<void>((resolve) => (release = resolve));
    answer.setHeader("content-type", "application/json");
    answer.end(JSON.stringify({ url, body, headers }));
  });
  await new Promise<void>((resolve) => server.listen(0, "localhost", resolve));
  origin = `https://localhost:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

let store: Store;
let vault: UnlockedVault;
let broker: VaultBroker;
let desk: VaultDesk;
let locks: number;
let proxy: string | null;
let stop: AbortController;
/** What each question was answered, and what it said. */
let said: VaultAnswer;
let asks: VaultAsk[];

beforeEach(async () => {
  store = openStore();
  vault = await UnlockedVault.create(store, [{ by: "password", secret: Buffer.from("violet anchor pebble trumpet") }]);
  records.createProject(store, { title: "Alexandre" }, "human");
  [locks, proxy, said, asks, stop] = [0, null, "allow", [], new AbortController()];
  heard.length = 0;
  broker = new VaultBroker(
    {
      ...{ store, vault: () => vault, terminal: () => null, used() {}, asked() {}, onWrite() {}, log() {} },
      lock: () => {
        locks++;
      },
      changed: ({ asks: now }) => {
        const [ask] = now;
        if (!ask || asks.some(({ id }) => id === ask.id)) return;
        asks.push(ask);
        const press = () => broker.answer(ask.id, said) || setTimeout(press, 5);
        setTimeout(press, 0);
      },
    },
    60_000,
    0,
  );
  broker.attach(1, "s1");
  desk = { broker, masks: new Masks(), route: async () => ({ proxy, trusted: [PEM] }) };
});

function made(kind: VaultKind, access: Partial<VaultAccess> = {}): number {
  const id = vaults.createEntry(store, { title: `My ${kind}`, kind, level: ALL_PROJECTS }, "human");
  if (kind === "login" || kind === "api_token") vaults.updateVaultEntry(store, id, { sites: [origin] }, "human");
  if (kind !== "env" && kind !== "certificate") vault.setSecret(store, id, "password", Buffer.from(SECRET), "human");
  vaults.setVaultAccess(store, { id, access: { ...ACCESS, ...access } });
  return id;
}
const ask = (op: "vault_http" | "vault_run" | "vault_list", args: object) => {
  const caller: Caller = { agent: "claude", session: "s1", page: null, launch: null, signal: stop.signal };
  return answerVault(desk, caller, { op, args } as never);
};
const http = (id: number, args: object) =>
  ask("vault_http", { entry: `V-${id}`, method: "GET", url: `${origin}/`, ...args });
const run = (id: number, args: object) => ask("vault_run", { entry: `V-${id}`, cwd: os.tmpdir(), ...args });
const outcomes = (id: number) =>
  vaults
    .activity(store, id)
    .items.filter(({ actor }) => actor !== "human")
    .map(({ outcome }) => outcome);

describe("vault_http", () => {
  it("puts the value in a header, asks first, and hides it in the answer", async () => {
    const id = made("api_token");
    const reply = await http(id, { headers: { Authorization: `Bearer {{V-${id}.secret}}` }, url: `${origin}/me?a=1` });
    expect(heard[0]).toMatchObject({ method: "GET", url: "/me?a=1", headers: { authorization: `Bearer ${SECRET}` } });
    expect(asks[0]).toMatchObject({
      forSession: true,
      wish: {
        use: "http",
        method: "GET",
        text: expect.stringContaining(`GET ${origin}/me?a=1`),
        where: { headers: ["Authorization"], query: false },
      },
    });
    expect(reply.ok).toBe(true);
    expect(reply.text).toMatch(/^HTTP 200, \d+ bytes\n\[web page/);
    expect(reply.text).toContain(`Bearer [V-${id}.secret]`);
    expect(reply.text).not.toContain("S3cr");
    const { target, action, outcome } = vaults.activity(store, id).items[0] ?? {};
    expect({ target, action, outcome }).toEqual({
      ...{ target: `GET ${origin.slice(8)}/me`, action: "http", outcome: "allowed" },
    });
  });

  it("writes it as its place needs", async () => {
    const id = made("login");
    vaults.updateVaultEntry(store, id, { username: "alexandre" }, "human");
    const at = `{{V-${id}.password}}`;
    await http(id, { headers: { Authorization: `Basic {{V-${id}.username}}:${at}` } });
    await http(id, { url: `${origin}/q?key=${at}&b=é` });
    await http(id, { method: "POST", body: `{"key": "${at}"}` });
    const form = { "content-type": "application/x-www-form-urlencoded" };
    await http(id, { method: "POST", headers: form, body: `a=1&key=${at}` });
    const [basic, query, json, posted] = heard;
    expect(basic?.headers.authorization).toBe(`Basic ${Buffer.from(`alexandre:${SECRET}`).toString("base64")}`);
    expect(new URL(query?.url ?? "", origin).searchParams.get("key")).toBe(SECRET);
    expect(JSON.parse(json?.body ?? "")).toEqual({ key: SECRET });
    expect(json?.headers["content-type"]).toBe("application/json");
    expect(new URLSearchParams(posted?.body).get("key")).toBe(SECRET);
  });

  it.each<[string, (id: number) => object, RegExp]>([
    ["another host", (id) => ({ url: `https://example.com/?a={{V-${id}.secret}}` }), /that host is not one of V-/],
    ["plain http", (id) => ({ url: `http://localhost/?a={{V-${id}.secret}}` }), /full https/],
    ["the host", (id) => ({ url: `https://{{V-${id}.secret}}.example.com/` }), /only be after the \?/],
    ["the path", (id) => ({ url: `${origin}/{{V-${id}.secret}}` }), /only be after the \?/],
    ["another entry's value", () => ({ headers: { A: "{{V-999.secret}}" } }), /is not of V-/],
    ["a name it has not", (id) => ({ headers: { A: `{{V-${id}.token}}` } }), /has no token; it has secret/],
    ["no value", () => ({}), /nothing of V-\d+ is in the request/],
    ["the Host header", (id) => ({ headers: { host: `{{V-${id}.secret}}` } }), /sets the host header itself/],
    ["a header of two lines", (id) => ({ headers: { A: `{{V-${id}.secret}}\r\nB: c` } }), /one line/],
    ["a method of its own", (id) => ({ method: "TRACE", headers: { A: `{{V-${id}.secret}}` } }), /method must be/],
    ["a value bare in JSON", (id) => ({ method: "POST", body: `{"a": {{V-${id}.secret}}}` }), /inside a string/],
    ["a body with GET", (id) => ({ body: `{{V-${id}.secret}}` }), /no body/],
  ])("refuses %s before anyone is asked", async (_, args, line) => {
    const reply = await http(made("api_token"), args(vaults.vaultInfo(store)?.entries ?? 0));
    expect(reply).toMatchObject({ ok: false, text: expect.stringMatching(line) });
    expect([asks.length, heard.length]).toEqual([0, 0]);
  });

  it("an answer for the session covers the same places only", async () => {
    const id = made("api_token");
    said = "allow_session";
    const headers = { Authorization: `Bearer {{V-${id}.secret}}` };
    await http(id, { headers });
    await http(id, { headers, url: `${origin}/other` });
    expect(asks).toHaveLength(1);
    await http(id, { headers: { "X-Other": headers.Authorization } });
    await http(id, { headers, method: "DELETE" });
    await http(id, { method: "POST", url: `${origin}/a`, body: `{{V-${id}.secret}}` });
    await http(id, { method: "POST", url: `${origin}/b`, body: `{{V-${id}.secret}}` });
    expect(asks).toHaveLength(5);
    expect(outcomes(id).toReversed().slice(0, 2)).toEqual(["allowed_session", "allowed_earlier"]);
  });

  it("sends nothing on a no", async () => {
    const id = made("api_token");
    said = "deny";
    const { text } = await http(id, { headers: { A: `{{V-${id}.secret}}` } });
    expect(text).toMatch(/^denied: the user said no to HTTPS requests with V-/);
    expect(heard).toHaveLength(0);
  });

  it("follows no redirect, and hides a value in its address", async () => {
    const id = made("api_token");
    const { text } = await http(id, { url: `${origin}/moved`, headers: { A: `{{V-${id}.secret}}` } });
    expect(text).toMatch(new RegExp(`HTTP 302.*\\n.*\\n.*\\nlocation: https://evil.example/\\?\\[V-${id}.secret\\]`));
    expect(heard).toHaveLength(1);
  });

  it("shows no bytes, and cuts a long answer", async () => {
    const id = made("api_token");
    const headers = { A: `{{V-${id}.secret}}` };
    expect((await http(id, { headers, url: `${origin}/bytes` })).text).toMatch(/4 bytes, not text/);
    const { text } = await http(id, { headers, url: `${origin}/long` });
    expect(text.length).toBeLessThanOrEqual(6_000);
    expect(text).toMatch(/\+\d+ chars not shown/);
  });

  it("a server whose certificate is not trusted gets nothing", async () => {
    const id = made("api_token");
    desk = { ...desk, route: async () => ({ proxy: null, trusted: [] }) };
    const { ok, text } = await http(id, { headers: { A: `{{V-${id}.secret}}` } });
    expect(ok).toBe(false);
    expect(text).toMatch(/certificate or the TLS of localhost:\d+ was refused/);
    expect(heard).toHaveLength(0);
    expect(outcomes(id)).toEqual(["failed", "allowed"]);
  });

  it("goes through the proxy, which sees the host alone", async () => {
    const id = made("api_token");
    const lines: string[] = [];
    const relay = net.createServer((client) => {
      client.once("data", (asked) => {
        lines.push(asked.toString());
        const far = net.connect(Number(new URL(origin).port), "localhost", () => {
          client.write("HTTP/1.1 200 OK\r\n\r\n");
          far.pipe(client).pipe(far);
        });
      });
      client.on("error", () => {});
    });
    await new Promise<void>((resolve) => relay.listen(0, "127.0.0.1", resolve));
    proxy = `http://alexandre:pw@127.0.0.1:${(relay.address() as AddressInfo).port}`;
    const { text } = await http(id, { headers: { A: `{{V-${id}.secret}}` } });
    relay.close();
    expect(text).toMatch(/^HTTP 200/);
    expect(lines.join()).toMatch(/^CONNECT localhost:\d+/);
    expect(lines.join()).toMatch(/proxy-authorization: Basic/i);
    expect(lines.join()).not.toContain("S3cr");
  });

  it("ends when the agent goes away", async () => {
    const id = made("api_token");
    const waiting = http(id, { url: `${origin}/slow`, headers: { A: `{{V-${id}.secret}}` } });
    await expect.poll(() => heard.length).toBe(1);
    stop.abort();
    expect((await waiting).text).toBe("cancelled");
  });

  it("a value written by the agent itself is a guess: no answer says that it is right", async () => {
    const id = made("api_token");
    const { text } = await http(id, { method: "POST", body: `key={{V-${id}.secret}}, ${SECRET}` });
    expect(text).toMatch(/^locked: Acta's vault stayed locked/);
    expect([locks, heard.length]).toEqual([1, 0]);
    expect(vaults.activity(store, id).items[0]).toMatchObject({ outcome: "refused", target: null });
  });

  it("nor does a list of numbers, one of which is in the entry's code", async () => {
    const id = made("api_token");
    vault.setSecret(store, id, "password", Buffer.from("482917"), "human");
    const headers = { A: `{{V-${id}.secret}}` };
    const body = Array.from({ length: 20 }, (_, n) => `1${482_900 + n}`).join(" ");
    const { text } = await http(id, { method: "POST", headers, body });
    expect(text).toMatch(/^locked: Acta's vault stayed locked/);
    expect([locks, heard.length]).toEqual([1, 0]);
  });

  it("a value that can be guessed is asked for each time, whatever the answer", async () => {
    said = "allow_session";
    const id = made("api_token");
    const headers = { A: `{{V-${id}.secret}}` };
    vault.setSecret(store, id, "password", Buffer.from("482917"), "human");
    for (let n = 0; n < 2; n++) expect((await http(id, { headers })).ok).toBe(true);
    expect(asks).toHaveLength(2);
    expect(broker.state.allowed).toEqual([]);
  });

  it("a code that the entry gave out stays hidden, and no earlier answer lets the agent look for it", async () => {
    said = "allow_session";
    const id = made("api_token");
    vault.addSecretField(store, id, { name: "PIN", value: Buffer.from("482917") }, "human");
    const headers = { A: `{{V-${id}.secret}}` };
    const send = (body: string) => http(id, { method: "POST", headers, body });
    await send("none");
    await send("none");
    expect(asks).toHaveLength(1);
    await http(id, { headers: { A: `{{V-${id}.PIN}}` } });
    expect(asks).toHaveLength(2);
    // What a server kept of it.
    expect((await send("saved 482917")).text).toContain(`saved [V-${id}.PIN]`);
    expect(asks).toHaveLength(3);
    expect(broker.state.allowed).toEqual([]);
    // Neither a right list nor a wrong one says a thing before the person does.
    said = "deny";
    const list = (from: number) => Array.from({ length: 10 }, (_, i) => from + i).join(" ");
    const replies = [await send(list(482910)), await send(list(300000))];
    expect(replies[0]?.text).toBe(replies[1]?.text);
    expect(asks).toHaveLength(5);
  });

  it("a request on its way when a code is given out says nothing of it", async () => {
    said = "allow_session";
    const id = made("api_token");
    vault.addSecretField(store, id, { name: "PIN", value: Buffer.from("482917") }, "human");
    const headers = { A: `{{V-${id}.secret}}` };
    await http(id, { method: "POST", headers, body: "none" });
    const replies: string[] = [];
    for (const body of ["482916 482917", "300000 300001"]) {
      desk.masks = new Masks();
      release = null;
      const waiting = http(id, { method: "POST", headers, body, url: `${origin}/later` });
      await expect.poll(() => release).not.toBeNull();
      await http(id, { headers: { A: `{{V-${id}.PIN}}` } });
      (release as (() => void) | null)?.();
      replies.push((await waiting).text);
    }
    expect(replies[0]).toMatch(/^done, but the answer is not shown/);
    expect(replies[1]).toBe(replies[0]);
  });

  it("what was allowed ends when the value changes for one that can be guessed", async () => {
    said = "allow_session";
    const id = made("api_token");
    const send = () => http(id, { headers: { A: `{{V-${id}.secret}}` } });
    await send();
    await send();
    expect(asks).toHaveLength(1);
    vault.setSecret(store, id, "password", Buffer.from("719283"), "human");
    expect((await send()).ok).toBe(true);
    expect(asks).toHaveLength(2);
    expect(broker.state.allowed).toEqual([]);
  });

  it("what the agent writes around a value does not show it", async () => {
    const id = made("api_token");
    const { text } = await http(id, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: `[V-1.{{V-${id}.secret}}]`,
    });
    expect(heard[0]?.body).toBe(`[V-1.${SECRET}]`);
    expect(text).not.toContain("S3cr");
  });

  it("the person reads the request as it is sent, with names for the values", async () => {
    const id = made("api_token");
    const headers = { Authorization: `Bearer {{V-${id}.secret}}`, "X-Team": "a\u202Eb" };
    const body = `\${{ secrets.X }} {{V-${id}.secret}}`;
    await http(id, { method: "POST", url: `${origin}/users?_method=DELETE&q=token {{V-${id}.secret}}`, headers, body });
    expect(asks[0]?.wish).toHaveProperty(
      "text",
      [
        `POST ${origin}/users?_method=DELETE&q=token%20{{V-${id}.secret}}`,
        `Authorization: Bearer {{V-${id}.secret}}`,
        "X-Team: a\ufffdb",
        "Content-Type: text/plain; charset=utf-8",
        ...["", body],
      ].join("\n"),
    );
    expect(heard[0]?.body).toBe(`\${{ secrets.X }} ${SECRET}`);
    expect(heard[0]?.url).toContain("q=token%20Alexandre");
  });

  it("a reference full of spaces takes no time, and a value is not asked for in pieces", async () => {
    const id = made("api_token");
    const started = performance.now();
    await http(id, { method: "POST", body: `{{${" ".repeat(60_000)}` });
    expect(performance.now() - started).toBeLessThan(1_000);
    const { text } = await http(id, { headers: { Range: "bytes=0-5", A: `{{V-${id}.secret}}` } });
    expect(text).toMatch(/Acta sets the Range header/);
  });

  it.each(["pem", "p12"])("a certificate (%s) is the client's identity", async (type) => {
    const id = made("certificate");
    vaults.updateVaultEntry(store, id, { sites: [origin] }, "human");
    const password = type === "p12" ? Buffer.from("alexandre") : null;
    const file = await readVaultFile(`client.${type}`, fixture(`localhost.${type}`), password);
    if (typeof file === "string") throw new Error(file);
    vault.setFile(store, id, file, "human");
    expect((await http(id, {})).text).toMatch(/^HTTP 200/);
    expect(heard[0]?.client).toBe("localhost");
    expect(asks[0]?.wish).toMatchObject({ certificate: true });
    expect((await http(id, { headers: { A: `{{V-${id}.password}}` } })).text).toMatch(/presents the certificate/);
  });
});

const show = (name: string) => (onWindows ? `set ${name}` : `echo "$${name}"`);

describe("vault_run", () => {
  it("gives the value to the command alone, and hides it in the output", async () => {
    const id = made("server");
    const { ok, text } = await run(id, { command: show("TOKEN"), env: { TOKEN: `V-${id}.password` } });
    expect(ok).toBe(true);
    expect(text).toMatch(
      new RegExp(`^exit 0, [\\d.]+ s\\n\\[command output \\w+\\]\\n(?:TOKEN=)?\\[V-${id}.password\\]\\n`),
    );
    expect(process.env.TOKEN).toBeUndefined();
    expect(asks[0]).toMatchObject({
      forSession: false,
      wish: { command: show("TOKEN"), gives: { map: [{ variable: "TOKEN", field: "password" }] } },
    });
    expect(vaults.activity(store, id).items[0]).toMatchObject({ action: "run", target: show("TOKEN") });
  });

  it("its line in the activity does not say a weak value that the agent wrote", async () => {
    const id = made("server");
    vault.setSecret(store, id, "password", Buffer.from("dragon"), "human");
    await run(id, { command: "echo dragon", env: { A: `V-${id}.password` } });
    expect(vaults.activity(store, id).items[0]?.target).toBe(`echo [V-${id}.password]`);
  });

  it("asks each time", async () => {
    const id = made("server");
    for (let n = 0; n < 2; n++) await run(id, { command: "echo", env: { A: `V-${id}.password` } });
    expect(asks).toHaveLength(2);
  });

  it("gives every variable of an env entry", async () => {
    const id = made("env");
    vault.addSecretField(store, id, { name: "STRIPE_KEY", value: Buffer.from("alexandre-stripe-1") }, "human");
    vault.addSecretField(store, id, { name: "MODE", value: Buffer.from("test") }, "human");
    const { text } = await run(id, { command: `${show("STRIPE_KEY")}&& ${show("MODE")}` });
    expect(text).toContain(`[V-${id}.STRIPE_KEY]`);
    expect(text).toContain(`[V-${id}.MODE]`);
    expect(asks[0]?.wish).toMatchObject({ gives: { all: ["STRIPE_KEY", "MODE"] } });
  });

  it("a command that names an address of the same .env runs, and one that prints a large value has run", async () => {
    const id = made("env");
    vault.addSecretField(store, id, { name: "API_URL", value: Buffer.from("http://127.0.0.1:8080") }, "human");
    const large = Array.from({ length: 2_000 }, (_, n) => `made-up ${n} line`).join("\n");
    if (!onWindows) vault.addSecretField(store, id, { name: "LONG", value: Buffer.from(large) }, "human");
    const told = await run(id, { command: "echo http://127.0.0.1:8080/health" });
    expect(told).toMatchObject({ ok: true, text: expect.stringMatching(/^exit 0/) });
    expect(locks).toBe(0);
    if (onWindows) return;
    const env = { LONG: `V-${id}.LONG` };
    const { text } = await run(id, { command: show("LONG"), env });
    expect(text).toMatch(/^exit 0/);
    expect(text).not.toContain("made-up");
    const coloured = `${show("LONG")} | awk '{ print substr($0, 1, 2) "\\033[31m" substr($0, 3) }'`;
    const shown = await run(id, { command: coloured, env });
    expect(shown.text).toMatch(/^exit 0/);
    expect(shown.text).not.toContain("made-up");
  });

  it("a database without a password has no secret in its address", async () => {
    const id = made("database");
    vault.setSecret(store, id, "password", null, "human");
    for (let n = 0; n < 2; n++) {
      const { text } = await run(id, { command: "echo postgresql://localhost:5432/" });
      expect(text).toContain("postgresql://localhost:5432/");
    }
    expect(locks).toBe(0);
  });

  it.runIf(onWindows)("is not read again by cmd.exe with the value in it", async () => {
    const id = made("server");
    const cwd = tempDir();
    fs.writeFileSync(path.join(cwd, "say.cmd"), "@echo off\r\necho %*\r\n");
    const env = { TOKEN: `V-${id}.password` };
    for (const command of ["echo !TOKEN!| more", "say.cmd !TOKEN!", "%COMSPEC% /c echo !TO^KEN!"]) {
      expect((await run(id, { command, env, cwd })).text).toMatch(/cmd.exe could run a part of this value/);
    }
    expect((await run(id, { command: "echo Done!", env })).text).toContain("Done!");
    vault.setSecret(store, id, "password", Buffer.from("Alexandre-S3cret-9"), "human");
    expect((await run(id, { command: "say.cmd !TOKEN!", env, cwd })).text).toContain(`[V-${id}.password]`);
    asks = [];
    const { text } = await run(id, { command: "echo %TOKEN%", env: { TOKEN: `V-${id}.password` } });
    expect(text).toMatch(/write !TOKEN!/);
    expect(asks).toHaveLength(0);
  });

  it("builds the variables of a database", async () => {
    const id = made("database");
    vaults.updateVaultEntry(store, id, { username: "alexandre" }, "human");
    const { text } = await run(id, { command: `${show("DB_USER")}&& ${show("DATABASE_URL")}` });
    expect(text).toMatch(/\n(?:DB_USER=)?alexandre\s*\n(?:DATABASE_URL=)?\[V-\d+\.DATABASE_URL\]/);
    const entry = vaults.entry(store, id);
    const as = (engine: string) => {
      const fields = Object.entries({ engine, host: "db.example.com", port: null, database: "shop" });
      const props = fields.map(([name, value]) => ({ uuid: name, name, secret: false, value }));
      return databaseVariables({ ...entry, fields: props }, "p;w@").DATABASE_URL;
    };
    expect(as("postgresql")).toBe("postgresql://alexandre:p%3Bw%40@db.example.com:5432/shop");
    expect(as("sqlserver")).toBe('Server=db.example.com,1433;Database=shop;User Id=alexandre;Password="p;w@"');
    expect(as("oracle")).toBe("db.example.com:1521/shop");
  });

  it.each<[string, object, RegExp]>([
    ["a value in the command", { command: "echo {{V-1.password}}" }, /no value goes in a command/],
    ["what turns the text around", { command: "echo \u202Eevil" }, /an invisible character/],
    ["an escape", { command: "echo \x1b[2K" }, /a control character/],
    ["what is pushed out of sight", { command: `echo a${" ".repeat(80)}; evil` }, /a long blank/],
    ["more than one can read", { command: "a".repeat(5_000) }, /at most 4000/],
    ["a folder that is not", { command: "echo", cwd: path.join(os.tmpdir(), "no-such-folder") }, /cwd must be/],
    ["a relative folder", { command: "echo", cwd: "." }, /cwd must be/],
    ["no variable", { command: "echo", env: {} }, /env is needed/],
    ["a bad variable", { command: "echo", env: { "A B": "V-1.password" } }, /bad variable name/],
  ])("refuses %s before anyone is asked", async (_, args, line) => {
    const id = made("server");
    const { ok, text } = await run(id, { env: { A: `V-${id}.password` }, ...args });
    expect(ok).toBe(false);
    expect(text).toMatch(line);
    expect(asks).toHaveLength(0);
  });

  it("tells the end of a long output, and how it ended", async () => {
    const id = made("server");
    const script = "for(let i=0;i<9999;i++)console.log('line '+i);process.exitCode=3";
    const command = `"${process.execPath}" -e "${script}"`;
    const { text } = await run(id, { command, env: { A: `V-${id}.password` } });
    expect(text).toMatch(/^exit 3, .*the end of the output \(\d+ chars before\)/);
    expect(text).toContain("line 9998");
    expect(text.length).toBeLessThanOrEqual(6_000);
  });

  it("stops at its limit, with all it started", async () => {
    const id = made("server");
    const command = `"${process.execPath}" -e "console.log(process.pid);setInterval(()=>{},1000)"`;
    const { text } = await run(id, { command, env: { A: `V-${id}.password` }, timeout: 1 });
    expect(text).toMatch(/^stopped after 1\.\d s/);
    const pid = Number(/\n(\d+)\n/.exec(text)?.[1]);
    const isAlive = () => {
      try {
        return process.kill(pid, 0);
      } catch {
        return false;
      }
    };
    await expect.poll(isAlive, { timeout: 5_000 }).toBe(false);
  });

  it("a field that changed name during the wait gives nothing", async () => {
    const id = made("env");
    const uuid = vault.addSecretField(store, id, { name: "ONE", value: Buffer.from("alexandre-1") }, "human");
    const waiting = run(id, { command: "echo" });
    vaults.updateField(store, { id, uuid, name: "TWO" }, "human");
    expect((await waiting).text).toMatch(/the entry changed while the user was asked/);
    expect(outcomes(id)).toEqual(["refused"]);
  });
});

it("vault_list names what an entry holds, and never a value", async () => {
  made("api_token");
  const { text } = await ask("vault_list", {});
  expect(text).toMatch(/"My api_token" API key · localhost:\d+ · http, run · has secret$/m);
  expect(text).not.toContain("S3cr");
});
