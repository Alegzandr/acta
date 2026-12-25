/** `acta mcp browser` against the app's side of the connection, over a real socket or pipe. */
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { BROWSER_TOOLS, BrowserServer, envOfApp, INSTRUCTIONS, isOfSession } from "../../src/cli/browser.ts";
import type { Cli } from "../../src/cli/cli.ts";
import { answer, type ToolResult } from "../../src/cli/mcp.ts";
import { NO_PAGE, Server } from "../../src/core/browser/server.ts";
import { endpoint, KEY_LABEL } from "../../src/core/browser/wire.ts";
import { APP_KEY } from "../../src/core/paths.ts";
import * as records from "../../src/core/store/records.ts";
import type { Store } from "../../src/core/store/store.ts";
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
async function openApp(pages = new FakePages()) {
  const { address, key } = store.openBeside((dir, k) => {
    const secret = k.derive(KEY_LABEL);
    return { address: endpoint(dir, secret), key: secret };
  });
  const app = await listen(new Server(pages, key), address);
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

test("the tools are the nine operations, in few words", () => {
  expect(BROWSER_TOOLS.map(({ name }) => name)).toEqual([
    ...["snapshot", "open", "read", "click", "type", "screenshot", "console", "network", "handoff"],
  ]);
  // Read by the model in every session.
  expect(JSON.stringify(BROWSER_TOOLS).length).toBeLessThanOrEqual(4_600);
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

test("nor the proxy that Acta gave its terminal, unlike the person's own", () => {
  const own = { PATH: "/bin", HTTP_PROXY: "http://own.example.com:3128" };
  const given = { HTTPS_PROXY: "http://proxy.example.com:8080", NO_PROXY: "localhost" };
  expect(envOfApp({ ...own, ...given, ACTA_NETWORK_ENV: "HTTPS_PROXY,NO_PROXY" })).toEqual(own);
  expect(envOfApp({ ...own, ...given })).toEqual({ ...own, ...given });
});
