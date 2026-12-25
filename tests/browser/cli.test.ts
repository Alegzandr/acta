/** `acta mcp browser` against the app's side of the connection, over a real socket or pipe. */
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { envOfApp } from "../../src/cli/app-link.ts";
import { BROWSER_TOOLS, BrowserServer, INSTRUCTIONS } from "../../src/cli/browser.ts";
import type { Cli } from "../../src/cli/cli.ts";
import { answer, type ToolResult } from "../../src/cli/mcp.ts";
import { INSTRUCTIONS as VAULT_INSTRUCTIONS, VAULT_TOOLS, VaultServer } from "../../src/cli/vault.ts";
import { isOfSession } from "../../src/core/agent/session.ts";
import { NO_PAGE, Server } from "../../src/core/browser/server.ts";
import { endpoint, KEY_LABEL } from "../../src/core/browser/wire.ts";
import { APP_KEY } from "../../src/core/paths.ts";
import * as records from "../../src/core/store/records.ts";
import type { Store } from "../../src/core/store/store.ts";
import type { Broker } from "../../src/core/vault/broker.ts";
import { Masks } from "../../src/core/vault/masks.ts";
import { listen } from "../../src/main/web/pipe.ts";
import { openStore, tempDir } from "../helpers.ts";
import { FakePages } from "./fake.ts";

let store: Store;
let page: string;
const closing: (() => unknown)[] = [];

beforeEach(() => {
  for (const name of Object.keys(process.env)) if (/^(ACTA|CLAUDE)/.test(name)) vi.stubEnv(name, undefined);
  // Its socket is in it, and the path of one is short.
  store = openStore();
  page = `P-${records.createProject(store, { title: "Alexandre" }, "human")}`;
  vi.stubEnv("ACTA_PROJECT", page);
  vi.stubEnv("CLAUDE_PROJECT_DIR", tempDir());
});
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
  vi.unstubAllEnvs();
});

/** The app, with browsers that are made up. */
async function openApp(pages = new FakePages(), broker: Broker | null = null) {
  const { address, key } = store.openBeside((dir, k) => {
    const secret = k.derive(KEY_LABEL);
    return { address: endpoint(dir, secret), key: secret };
  });
  const app = await listen(
    new Server(pages, key, { desk: broker && { broker, masks: new Masks(), route: async () => null } }),
    address,
  );
  closing.push(app.close);
  return app;
}

function session(startMs?: number) {
  const cli = { version: "0.0.0", store: () => store } as Cli;
  const server = new BrowserServer(cli, startMs);
  closing.push(() => server.ended());
  return async (name: string, args: object = {}) => {
    const reply = (await answer(server, { id: 1, method: "tools/call", params: { name, arguments: args } })) as {
      result: ToolResult;
    };
    const { content, isError } = reply.result;
    return { content, isError, text: content.map((c) => (c.type === "text" ? c.text : `<${c.mimeType}>`)).join("\n") };
  };
}

test("the tools are the ten operations, in few words", () => {
  expect(BROWSER_TOOLS.map(({ name }) => name)).toEqual([
    ...["snapshot", "open", "read", "click", "type", "screenshot", "console", "network", "fill_credential", "handoff"],
  ]);
  // Read by the model in every session.
  expect(JSON.stringify(BROWSER_TOOLS).length).toBeLessThanOrEqual(4_800);
  expect(INSTRUCTIONS.length).toBeLessThan(400);
});

test("a call reaches the browser of the session's page, and an image comes after its caption", async () => {
  await openApp();
  const call = session();
  expect((await call("console")).text).toMatch(/^browsers: 1 \(yours\)\nconsole/);
  const { content } = await call("screenshot");
  expect(content).toMatchObject([
    { type: "text", text: expect.stringMatching(/^browsers: 1 \(yours\)\nscreenshot 1024x640/) },
    { type: "image", mimeType: "image/jpeg" },
  ]);
});

test("a wrong field never leaves the process", async () => {
  const call = session();
  for (const [name, args] of [
    ["click", {}],
    ["open", { url: "x".repeat(3_000) }],
    ["type", { ref: "e1", text: "x".repeat(2_001) }],
    ["handoff", { message: "x".repeat(201) }],
  ] as const) {
    const { isError, text } = await call(name, args);
    expect(isError, name).toBe(true);
    expect(text, name).not.toContain("not running");
  }
});

test("a session that Acta knows no page for is told so", async () => {
  await openApp();
  vi.stubEnv("ACTA_PROJECT", undefined);
  expect((await session()("console")).text).toBe(NO_PAGE);
});

test("the app is started when it is closed, or the user is asked for it", async () => {
  expect((await session()("console")).text).toBe(
    "Acta is not running and its app was not found; ask the user to open Acta",
  );
  store.setLocalValue(APP_KEY, path.join(tempDir(), "gone"));
  expect((await session(300)("console")).text).toContain("did not answer within 10 s");
  const waiting = session()("console");
  setTimeout(openApp, 100);
  expect((await waiting).text).toMatch(/^browsers: 1/);
});

test("a call cancelled while the app starts never runs", async () => {
  store.setLocalValue(APP_KEY, path.join(tempDir(), "gone"));
  const pages = new FakePages();
  const server = new BrowserServer({ version: "0.0.0", store: () => store } as Cli);
  closing.push(() => server.ended());
  const params = { name: "console", arguments: {} };
  const cancel = new AbortController();
  const cancelled = answer(server, { id: 1, method: "tools/call", params }, cancel.signal);
  setTimeout(() => cancel.abort(), 100);
  setTimeout(() => openApp(pages), 120);
  expect(JSON.stringify(await cancelled)).toContain("cancelled");
  expect(pages.seen).toEqual([]);
  // The next one does.
  expect(JSON.stringify(await answer(server, { id: 2, method: "tools/call", params }))).toContain("browsers: 1");
  expect(pages.seen).not.toEqual([]);
});

test("an app that closes is said once, then reached again", async () => {
  const first = await openApp();
  const call = session();
  await call("console");
  first.close();
  const { isError } = await call("console");
  expect(isError).toBe(true);
  await openApp();
  expect((await call("console")).isError).toBeUndefined();
});

test("only one program serves the browser", async () => {
  expect((await openApp()).why).toBe(null);
  expect((await openApp()).why).toBe("taken");
});

test("the app inherits nothing of the session that starts it", () => {
  const session = ["CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "CLAUDE_PROJECT_DIR", "CLAUDE_PLUGIN_ROOT", "ACTA_TOPIC"];
  for (const name of [...session, "ACTA_LAUNCH", "ACTA_INSTANCE", "ANTHROPIC_API_KEY", "mcp_timeout"]) {
    expect(isOfSession(name), name).toBe(true);
  }
  for (const name of ["PATH", "LOCALAPPDATA", "CLAUDE_CONFIG_DIR", "ACTA_DEV_KEY_FILE"]) {
    expect(isOfSession(name), name).toBe(false);
  }
});

test("the vault's server asks the app, says whose session it is, and lets go of it", async () => {
  expect(JSON.stringify(VAULT_TOOLS).length).toBeLessThanOrEqual(2_500);
  expect(VAULT_INSTRUCTIONS.length).toBeLessThan(400);
  const seen: string[] = [];
  const broker: Broker = {
    shared({ agent, session, page: of }) {
      seen.push(`${agent} ${session} ${of}`);
      return [];
    },
    fill: async () => ({ refused: "denied" }),
    audit() {},
    use: async () => ({ refused: "denied" }),
    attach: (_, session) => void seen.push(`attached ${session}`),
    detach: () => void seen.push("detached"),
  };
  await openApp(new FakePages(), broker);
  vi.stubEnv("CLAUDE_CODE_SESSION_ID", "0b9d6a3e-0000-4000-8000-000000000001");
  const server = new VaultServer({ version: "0.0.0", store: () => store } as Cli);
  const params = { name: "vault_list", arguments: {} };
  const reply = (await answer(server, { id: 1, method: "tools/call", params })) as { result: ToolResult };
  expect(JSON.stringify(reply.result.content)).toContain("no entry is shared here");
  expect(seen).toEqual([
    "attached 0b9d6a3e-0000-4000-8000-000000000001",
    `claude 0b9d6a3e-0000-4000-8000-000000000001 ${page}`,
  ]);
  await server.ended();
  await vi.waitFor(() => expect(seen.at(-1)).toBe("detached"));
});

test("nor the proxy that Acta gave its terminal, unlike the person's own", () => {
  const own = { PATH: "/bin", HTTP_PROXY: "http://own.example.com:3128" };
  const given = { HTTPS_PROXY: "http://proxy.example.com:8080", NO_PROXY: "localhost" };
  expect(envOfApp({ ...own, ...given, ACTA_NETWORK_ENV: "HTTPS_PROXY,NO_PROXY" })).toEqual(own);
  expect(envOfApp({ ...own, ...given })).toEqual({ ...own, ...given });
});
