/**
 * The web views in a real Electron, against pages of this computer: started by
 * `npm run test:web`. Each check is a function; the first that fails ends the run.
 */
import assert from "node:assert/strict";
import { X509Certificate } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { app, BaseWindow, BrowserWindow, type Session, type WebContents, webContents } from "electron";
import { openBundleApart } from "../../src/main/vault/bundle.ts";
import { ElectronView, openProfile } from "../../src/main/web/electron-view.ts";
import { translate } from "../../src/shared/i18n/index.ts";
import type { WebKind } from "../../src/shared/web.ts";

const dir = process.argv.at(-1) as string;
app.setPath("userData", path.join(dir, "chromium"));
app.on("window-all-closed", () => {});

/** One page, the text "Alexandre". */
const PDF = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R/Resources<</Font<</F 5 0 R>>>>>>endobj
4 0 obj<</Length 44>>stream
BT /F 24 Tf 20 100 Td (Alexandre) Tj ET     
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R>>
%%EOF`;

const asked: string[] = [];
let blocked = "";
const server = http.createServer(({ url = "/", headers }, reply) => {
  asked.push(`${headers.host?.startsWith("localhost") ? "blocked" : "site"} ${url}`);
  if (url === "/redirect") return reply.writeHead(302, { location: `${blocked}/from-redirect` }).end();
  if (url === "/pdf") return reply.writeHead(200, { "content-type": "application/pdf" }).end(PDF);
  reply.setHeader("content-type", "text/html");
  if (url === "/closes") return reply.end("<script>setTimeout(() => window.close(), 100)</script>");
  if (url === "/frame") return reply.end(`<iframe src="${blocked}/in-frame"></iframe>`);
  return reply.end(`<title>Alexandre</title><p>Hello Alexandre</p>`);
});

/** Waits for what comes, 10 s at most. */
async function until(is: () => unknown, what: string): Promise<void> {
  for (let tries = 0; !is(); tries++) {
    assert.ok(tries < 200, `never came: ${what}`);
    await sleep(50);
  }
}

let window: BaseWindow;
let site = "";
const profiles = new Map<WebKind, Session>();

/** A view at `address`, and what it said. */
async function opened(kind: WebKind, address: string) {
  const profile = profiles.get(kind) ?? openProfile(path.join(dir, kind));
  profiles.set(kind, profile);
  const said: string[] = [];
  let moves = 0;
  const known = new Set(webContents.getAllWebContents());
  const view = new ElectronView({
    ...{ window, kind, profile, t: (key, args) => translate("en", key, args) },
    events: {
      allows: (url) => url.startsWith(`${site}/`) || url === "about:blank",
      refused: (url, inFrame, byUser) =>
        void said.push(`refused ${inFrame ? "frame " : ""}${byUser ? "by the user " : ""}${url}`),
      popup: (url, byUser) => void said.push(`popup${byUser ? " by the user" : ""} ${url}`),
      notice: (what, about) => void said.push(`${what} ${about}`),
      moved: ({ address: at }) => void (at !== "about:blank" && moves++),
      failed: (_url, error) => void said.push(`failed ${error}`),
      gone: () => void said.push("gone"),
      closedItself: () => void said.push("closed itself"),
      ...{ focused() {}, command() {}, devtools() {} },
    },
  });
  const contents = webContents.getAllWebContents().find((one) => !known.has(one)) as WebContents;
  await view.start();
  view.place({ x: 0, y: 0, width: 400, height: 300 });
  view.load(address);
  return { view, contents, said, loaded: () => until(() => moves > 0 && !contents.isLoading(), `load of ${address}`) };
}
const run = (contents: WebContents, script: string) => contents.executeJavaScript(script);

const checks: Record<string, () => Promise<void>> = {
  async "a page has nothing of Node nor of Acta"() {
    const { view, contents, loaded } = await opened("chat", `${site}/`);
    await loaded();
    assert.equal(
      await run(contents, "[typeof process, typeof require, typeof acta].join()"),
      "undefined,undefined,undefined",
    );
    view.close();
  },

  async "a page that closes itself says so once, and nothing throws after"() {
    const { view, contents, said } = await opened("browser", `${site}/closes`);
    await until(() => said.includes("closed itself"), "the end of the page");
    assert.ok(contents.isDestroyed());
    for (const act of ["back", "forward", "reload", "stopLoading", "focus", "toggleDevTools"] as const) view[act]();
    view.awake(false);
    view.load(site);
    view.place(null);
    await assert.rejects(view.cdp("Page.reload"), /closed itself/);
    await assert.rejects(view.capture(null, 100), /closed itself/);
    view.close();
    assert.deepEqual(said, ["closed itself"]);
  },

  async "blocked addresses are never asked for, redirects and frames included"() {
    const { view, said, loaded } = await opened("browser", `${site}/frame`);
    await loaded();
    view.load(`${site}/redirect`);
    await until(() => said.includes(`refused ${blocked}/from-redirect`), "the refused redirect");
    assert.ok(said.includes(`refused frame ${blocked}/in-frame`));
    assert.deepEqual(
      asked.filter((one) => one.startsWith("blocked")),
      [],
    );
    view.close();
  },

  async "the developer tools open, on themselves only"() {
    const { view, contents, said, loaded } = await opened("browser", `${site}/`);
    await loaded();
    view.toggleDevTools();
    await until(() => contents.devToolsWebContents && !contents.devToolsWebContents.isLoading(), "the developer tools");
    const tools = contents.devToolsWebContents as WebContents;
    assert.equal(await run(tools, "typeof DevToolsAPI"), "object");
    // Not for the page itself.
    view.load("devtools://devtools/bundled/devtools_app.html");
    await until(() => said.some((one) => one.startsWith("refused devtools:")), "the refusal");
    view.close();
  },

  async "a PDF shows in Chromium's viewer"() {
    const { view, contents, said, loaded } = await opened("browser", `${site}/pdf`);
    await loaded();
    const frames = () => contents.mainFrame.framesInSubtree.map(({ url }) => url);
    await until(() => frames().some((url) => url.startsWith("chrome-extension://")), "the viewer");
    assert.deepEqual(said, []);
    view.close();
  },

  async "what leaves the chat is the user's doing once for each click, never for hovering"() {
    const { view, contents, said, loaded } = await opened("chat", `${site}/`);
    await loaded();
    const leave = () => run(contents, `window.open("${blocked}/a"); location.href = "${blocked}/b"; 0`);
    contents.sendInputEvent({ type: "mouseEnter", x: 5, y: 5 });
    contents.sendInputEvent({ type: "mouseMove", x: 6, y: 6 });
    await sleep(100);
    await leave();
    await sleep(200);
    assert.deepEqual(said.splice(0), [`popup ${blocked}/a`, `refused ${blocked}/b`]);
    contents.sendInputEvent({ type: "mouseDown", x: 5, y: 5, button: "left", clickCount: 1 });
    contents.sendInputEvent({ type: "mouseUp", x: 5, y: 5, button: "left", clickCount: 1 });
    await sleep(100);
    await leave();
    await sleep(200);
    assert.deepEqual(said, [`popup by the user ${blocked}/a`, `refused ${blocked}/b`]);
    view.close();
  },
  "a bundle is opened in a process of its own": async () => {
    const bundle = fs.readFileSync("tests/fixtures/vault/own.p12");
    assert.equal(await openBundleApart(bundle, Buffer.from("other")), "wrong_password");
    const opened = await openBundleApart(bundle, Buffer.from("alexandre"));
    assert(typeof opened === "object" && opened.cert);
    assert.match(new X509Certificate(opened.cert).subject, /api\.example\.test/);
    const readers = () => app.getAppMetrics().filter(({ name }) => name === "Acta Certificate Reader");
    await until(() => readers().length === 0, "the readers ended");
  },
  "a selection of a transcript, and a short status bar": async () => {
    const page = new BrowserWindow({ width: 900, height: 600, show: false });
    await page.loadFile(path.join(dir, "page.html"));
    assert.equal(await page.webContents.executeJavaScript("window.check()"), "ok");
    page.destroy();
  },
};

async function main(): Promise<void> {
  await app.whenReady();
  await new Promise<void>((ready) => server.listen(0, ready));
  const { port } = server.address() as AddressInfo;
  site = `http://127.0.0.1:${port}`;
  blocked = `http://localhost:${port}`;
  window = new BaseWindow({ width: 500, height: 400, show: false });
  window.showInactive();
  for (const [name, check] of Object.entries(checks)) {
    try {
      await check();
    } catch (error) {
      console.error(`FAILED: ${name}\n`, error);
      app.exit(1);
      return;
    }
    process.stdout.write(`ok: ${name}\n`);
  }
  app.exit(0);
}

for (const event of ["uncaughtException", "unhandledRejection"] as const) {
  process.on(event, (error) => {
    console.error(`FAILED: ${event}\n`, error);
    app.exit(1);
  });
}
void main();
