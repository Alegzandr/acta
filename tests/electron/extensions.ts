/**
 * Extensions in a real Electron, against a page of this computer: started by
 * `npm run test:web`, with Chromium's sandbox, without which Electron gives
 * their workers nothing. The extension is made up. It uses what those for
 * Dynamics 365 use: a popup, a side panel, menus, a header added to requests.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { app, BrowserWindow, type Session, session, type WebContents, webContents } from "electron";
import type { Store } from "../../src/core/store/store.ts";
import { zip } from "../../src/main/client-doc/zip.ts";
import { SetupBook } from "../../src/main/web/browser-setup.ts";
import { openProfile } from "../../src/main/web/electron-view.ts";
import { ExtensionLibrary } from "../../src/main/web/extensions/library.ts";
import { ExtensionRuntime, shareSettings } from "../../src/main/web/extensions/runtime.ts";
import { ExtendedView } from "../../src/main/web/extensions/view.ts";
import type { ExtensionButton, ExtensionPanel } from "../../src/shared/browser-setup.ts";
import { translate } from "../../src/shared/i18n/index.ts";

const dir = process.argv.at(-1) as string;
app.setPath("userData", path.join(dir, "chromium-extensions"));
app.on("window-all-closed", () => {});

const WORKER = `
import "./other.js";
const note = (key, value) => chrome.storage.session.set({ [key]: value });
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await chrome.storage.session.set({ installed: reason });
  chrome.contextMenus.removeAll(() => chrome.contextMenus.create({ id: "panel", title: "Open the panel", contexts: ["page"] }));
  chrome.tabs.create({ url: "https://welcome.example/" });
});
chrome.contextMenus.onClicked.addListener(async ({ menuItemId }, tab) => {
  await note("menu", menuItemId + " " + tab.url);
  await chrome.sidePanel.open({ tabId: tab.id });
});
chrome.tabs.onUpdated.addListener(async (id, { status }, tab) => {
  if (status !== "complete" || tab.url.includes("again")) return;
  // Chrome refuses it without a click of the user.
  await chrome.sidePanel.open({ tabId: id }).catch((error) => note("refused", error.message + " " + tab.title));
  chrome.action.setBadgeText({ text: "D365", tabId: id });
});
chrome.notifications.onClicked.addListener(() => {});
chrome.runtime.onMessage.addListener((message, sender, answer) => {
  if (message === "who") answer(sender.tab ? "a tab" : "no tab");
  if (message !== "as") return;
  (async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [1],
      addRules: [{
        id: 1,
        action: { type: "modifyHeaders", requestHeaders: [{ header: "CallerObjectId", operation: "set", value: "Alexandre" }] },
        condition: { urlFilter: "/api/", tabIds: [tab.id], resourceTypes: ["xmlhttprequest"] },
      }],
    });
    answer("done");
  })();
  return true;
});
`;
const FILES = {
  "manifest.json": JSON.stringify({
    ...{ manifest_version: 3, name: "__MSG_name__", version: "1.0", default_locale: "en" },
    permissions: [
      ...["activeTab", "scripting", "sidePanel", "declarativeNetRequest", "storage", "contextMenus", "notifications"],
    ],
    optional_host_permissions: ["https://*/*"],
    content_scripts: [{ matches: ["http://*/*", "https://*/*"], js: ["content.js"] }],
    background: { service_worker: "/worker.js", type: "module" },
    side_panel: { default_path: "panel.html" },
    action: { default_title: "Level", default_popup: "popup.html" },
  }),
  "_locales/en/messages.json": JSON.stringify({ name: { message: "Level for tests" } }),
  "worker.js": WORKER,
  "other.js": "",
  "content.js": `document.title += " + content";
    addEventListener("message", async ({ data }) => {
      for (let n = data; n < data + 10; n++) await chrome.storage.local.set({ n });
    });
    chrome.runtime.onMessage.addListener((message, sender, answer) => answer(message + " heard by " + location.pathname));`,
  "popup.html": `<body style="width:300px;height:200px;margin:0"><script src="popup.js"></script>`,
  "popup.js": "",
  "panel.html": "<title>Panel</title><p>Panel",
};

const asked: { url: string; as: unknown }[] = [];
const server = http.createServer(({ url = "/", headers }, reply) => {
  asked.push({ url, as: headers.callerobjectid });
  reply.setHeader("content-type", "text/html").end("<title>Alexandre</title><p>Hello");
});

async function until<T>(is: () => T | Promise<T>, what: string): Promise<NonNullable<Awaited<T>>> {
  for (let tries = 0; ; tries++) {
    const found = await is();
    if (found) return found as NonNullable<Awaited<T>>;
    assert.ok(tries < 200, `never came: ${what}`);
    await sleep(50);
  }
}

const ok = (what: string) => process.stdout.write(`ok: ${what}\n`);
const namesIn = ({ extensions }: Session) =>
  extensions
    .getAllExtensions()
    .map(({ name }) => name)
    .toSorted()
    .join(", ");

async function main(): Promise<void> {
  await app.whenReady();
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  session.defaultSession.setSpellCheckerLanguages([]);
  const window = new BrowserWindow({ width: 1200, height: 800, show: false, webPreferences: { spellcheck: false } });
  window.showInactive();
  const kept = new Map<string, string>();
  const store = {
    writable: true,
    localValue: (key: string) => kept.get(key) ?? null,
    setLocalValue: (key: string, value: string | null) => (value === null ? kept.delete(key) : kept.set(key, value)),
  } as unknown as Store;
  const book = new SetupBook(store, () => {});
  const runtimes: ExtensionRuntime[] = [];
  const library = new ExtensionLibrary({
    ...{ dir: path.join(dir, "extensions"), book, chrome: "150", language: () => "fr", changed() {} },
    fetch: () => Promise.reject(new Error("offline")),
    runs: (id, folder) => runtimes.some((one) => one.runs(id, folder)),
    forget: async (one) => void (await Promise.all(runtimes.map((runtime) => runtime.forget(one)))),
  });

  const file = path.join(dir, "made-up.zip");
  fs.writeFileSync(file, zip(Object.entries(FILES)));
  const answer = await library.findFile(file);
  assert.ok("found" in answer, JSON.stringify(answer));
  assert.equal(answer.found.name, "Level for tests");
  assert.equal(answer.found.access, "all");
  assert.deepEqual(answer.found.missing, ["notifications"]);
  assert.ok(library.install(answer.found.token));
  const id = book.extensions[0]?.id ?? "";

  const opened: string[] = [];
  const questions: string[] = [];
  let shares = 0;
  /** A profile with its extensions, and a browser of it. */
  const profile = (name: string) => {
    const chromium: Session = openProfile(path.join(dir, name));
    chromium.registerPreloadScript({ type: "service-worker", filePath: path.join(dir, "extension.cjs") });
    const runtime = new ExtensionRuntime({
      ...{
        profile: name,
        session: chromium,
        book,
        folder: (one) => library.folder(one),
        gate: path.join(dir, "gate"),
        changed() {},
      },
      open: async (_from, url) => {
        opened.push(`${name} ${url}`);
        return null;
      },
      ...{ go() {}, front() {}, close() {} },
    });
    runtime.shared = (id) => {
      shares++;
      shareSettings(runtimes, id);
    };
    runtimes.push(runtime);
    const browser = async (address: string) => {
      let now: { buttons: ExtensionButton[]; panel: ExtensionPanel | null } = { buttons: [], panel: null };
      const said: string[] = [];
      const view: ExtendedView = new ExtendedView({
        ...{ window, profile: chromium, runtime, preload: path.join(dir, "extension.cjs"), runs: true },
        t: (key, args) => translate("en", key, args),
        open: (url) => void opened.push(url),
        ask: async (_extension, message, value) => {
          questions.push(`${message} ${value}`);
          return "a GUID";
        },
        events: {
          allows: (url) => url.startsWith(site) || url === "about:blank",
          refused: (url) => void said.push(`refused ${url}`),
          ...{ popup() {}, notice() {}, moved() {}, failed() {}, gone() {}, closedItself() {}, focused() {} },
          ...{ command() {}, devtools() {} },
          extended: (next) => {
            now = next;
          },
        },
      });
      await view.start();
      view.place({ x: 0, y: 0, width: 1000, height: 700 });
      view.load(address);
      await until(() => view.contents.getTitle().includes("content"), "the content script");
      return { view, said, now: () => now };
    };
    return { chromium, runtime, browser };
  };
  const pageOf = (name: string): WebContents | undefined =>
    webContents.getAllWebContents().find((one) => !one.isDestroyed() && one.getURL().endsWith(`/${name}.html`));
  const run = (contents: WebContents, script: string) => contents.executeJavaScript(script, true);
  /** Again when it closed meanwhile: whatever takes the keyboard closes it. A press while it opens would too. */
  const openPopup = (view: ExtendedView) => {
    let tries = 0;
    return until(() => {
      const there = pageOf("popup");
      if (!there && tries++ % 40 === 0) view.press(id);
      return there && !there.isLoading() ? there : undefined;
    }, "the popup");
  };
  /** In the popup, opened when it is not. */
  const inPopup = async (view: ExtendedView, script: string) => {
    for (let tries = 0; ; tries++) {
      const there = await openPopup(view);
      const gone = new Promise<never>((_, reject) => there.once("destroyed", () => reject(new Error("closed"))));
      gone.catch(() => {});
      try {
        return await Promise.race([run(there, script), gone]);
      } catch (error) {
        if (!there.isDestroyed() || tries === 5) throw error;
      }
    }
  };
  const closePopup = async () => {
    pageOf("popup")?.close();
    await until(() => !pageOf("popup"), "the popup's end");
  };

  const first = profile("first");
  const one = await first.browser(`${site}/main.aspx`);
  ok("a content script runs in the first page");

  await until(() => one.now().buttons[0]?.badge === "D365", "the badge");
  assert.equal(one.now().buttons[0]?.title, "Level for tests");
  assert.equal(one.now().panel, null);
  const popup = await openPopup(one.view);
  const active = "chrome.tabs.query({ active: true, currentWindow: true })";
  const tab = await run(popup, `${active}.then(([tab]) => tab)`);
  assert.equal(tab.id, one.view.id);
  assert.equal(tab.url, `${site}/main.aspx`);
  assert.equal(await run(popup, `chrome.tabs.sendMessage(${tab.id}, "Hi")`), "Hi heard by /main.aspx");
  const scripted = `chrome.scripting.executeScript({ target: { tabId: ${tab.id} }, func: () => document.title })`;
  assert.equal(await run(popup, `${scripted}.then(([{ result }]) => result)`), "Alexandre + content");
  const wide = () => run(popup, "innerWidth");
  await until(async () => (await wide()) === 300, "the popup as wide as its body");
  await run(
    popup,
    `{ const b = document.createElement("div"); b.style.width = "640px"; b.textContent = "Wide";
    document.body.append(b); document.body.style.height = "150px"; }`,
  );
  await until(async () => (await wide()) === 640, "the popup as wide as what it holds");
  ok("the popup knows its tab, talks to it and runs a script in it");

  assert.equal(await run(popup, `prompt("Record?", "x")`), "a GUID");
  assert.deepEqual(questions, ["Record? x"]);
  ok("a page of an extension asks for a text");

  assert.equal(await inPopup(one.view, `chrome.runtime.sendMessage("who")`), "no tab");
  assert.equal(await inPopup(one.view, `chrome.runtime.sendMessage("as")`), "done");
  // The rule reaches the network a moment after the extension is told so.
  await until(async () => {
    await run(one.view.contents, `fetch("/api/data").then((r) => r.text())`);
    return asked.some(({ url, as }) => url === "/api/data" && as === "Alexandre");
  }, "the header");
  ok("a header is added to the requests of the tab");

  // Without the listener that sees each request, which would keep that header from it.
  const frame = `{ const f = document.createElement("iframe"); f.src = "https://claude.ai/"; document.body.append(f); }`;
  await run(one.view.contents, frame);
  await one.view.contents.loadURL("https://claude.ai/").then(
    () => assert.fail("claude.ai opened"),
    ({ code }) => assert.equal(code, "ERR_BLOCKED_BY_CLIENT"),
  );
  one.view.load(`${site}/main.aspx?again`);
  await until(() => one.view.contents.getTitle().includes("content") && !one.view.loading, "the page again");
  ok("the sites that the browser never opens stay closed");

  const memory = () => inPopup(one.view, "chrome.storage.session.get()");
  assert.match(await until(async () => (await memory()).refused, "the refusal"), /user gesture/);
  assert.equal(await until(async () => (await memory()).installed, "installed"), "install");
  await until(() => opened.includes("first https://welcome.example/"), "its welcome page");
  ok("installed is said once, and no panel opens by itself");

  const place = { isEditable: false, selectionText: "", linkURL: "", srcURL: "", frameURL: "", mediaType: "none" };
  const entry = await until(() => first.runtime.menus(one.view, place)[0], "the menu");
  assert.ok(entry.click);
  assert.equal(entry.label, "Open the panel");
  (entry.click as unknown as () => void)();
  const panel = await until(() => pageOf("panel"), "the panel");
  assert.deepEqual(one.now().panel, { id, title: "Level for tests" });
  one.view.closePanel();
  await until(() => panel.isDestroyed(), "the panel's end");
  assert.equal((await memory()).menu, `panel ${site}/main.aspx?again`);
  ok("a menu opens the panel, which closes");

  // Neither the page nor a frame in the popup is the extension.
  const refused = `chrome.runtime?.id ?? "no extension"`;
  assert.equal(await run(one.view.contents, refused), "no extension");

  await inPopup(one.view, `chrome.storage.local.set({ theme: "dark" })`);
  const setting = (view: ExtendedView) => inPopup(view, `chrome.storage.local.get().then(({ theme }) => theme)`);
  await until(() => book.kept(id).settings?.local.theme === "dark", "the setting in Acta");
  await inPopup(one.view, `chrome.storage.local.set({ "https://contoso.example/": "Alexandre" })`);
  await closePopup();
  const second = profile("second");
  const two = await second.browser(`${site}/main.aspx?second`);
  await until(async () => (await setting(two.view)) === "dark", "the setting in the new profile");
  // What is about a site is this profile's own, here and there.
  const ofSite = `chrome.storage.local.get().then((all) => all["https://contoso.example/"])`;
  assert.equal(await inPopup(two.view, ofSite), undefined);
  // Once it has settled, what is chosen there goes back.
  await sleep(3_500);
  await inPopup(two.view, `chrome.storage.local.set({ theme: "light" })`);
  await closePopup();
  await sleep(500);
  await until(async () => (await setting(one.view)) === "light", "the setting back in the first");
  assert.equal(await inPopup(one.view, ofSite), "Alexandre");
  assert.ok(!opened.includes("second https://welcome.example/"));
  ok("settings are the same in every profile, and a new one shows no welcome page");

  // Many at once, in both: they end up the same, and it stops there.
  shares = 0;
  const count = ({ view }: { view: ExtendedView }, from: number) => run(view.contents, `postMessage(${from})`);
  await Promise.all([count(one, 10), count(two, 20)]);
  await until(() => shares > 1, "the changes");
  await sleep(2_000);
  const now = shares;
  await sleep(500);
  assert.ok(shares <= 20 && shares === now, `shared ${shares} times`);
  const n = book.kept(id).settings?.local.n;
  assert.ok(n === 19 || n === 29, `${n} is the last of neither`);
  await closePopup();
  for (const { view } of [one, two]) {
    assert.equal(await inPopup(view, "chrome.storage.local.get().then(({ n }) => n)"), n);
    await closePopup();
  }
  ok("quick changes are shared once each, and do not come back");

  book.change(id, { off: ["second"] });
  await second.runtime.sync();
  assert.equal(two.now().buttons.length, 0);
  assert.equal(namesIn(second.chromium), "");
  assert.equal(namesIn(first.chromium), "Acta, Level for tests");
  one.view.close();
  await until(() => namesIn(first.chromium) === "", "their end with the last browser");
  ok("off in one profile only, and gone with the last browser");

  // It runs nowhere then: installed again, it finds nothing of before.
  const removed = book.extensions[0];
  assert.ok(removed);
  opened.length = 0;
  // Off in the second, whose browser is still open: it does not start there as a new one.
  await library.remove(id);
  await Promise.all(runtimes.map((one) => one.sync()));
  assert.equal(namesIn(first.chromium) + namesIn(second.chromium), "");
  // With its key, it is the same one.
  const manifest = JSON.stringify({ ...JSON.parse(FILES["manifest.json"]), key: removed.key });
  fs.writeFileSync(file, zip(Object.entries({ ...FILES, "manifest.json": manifest })));
  const back = await library.findFile(file);
  assert.ok("found" in back && library.install(back.found.token));
  assert.equal(book.extensions[0]?.id, id);
  assert.deepEqual(opened, []);
  two.view.close();
  const three = await first.browser(`${site}/main.aspx?third`);
  const fresh = await until(() => book.kept(id).settings, "its settings at the start");
  assert.deepEqual(fresh.local, {});
  three.view.close();
  ok("removed, it leaves no settings behind");
  app.exit(0);
}

for (const event of ["uncaughtException", "unhandledRejection"] as const) {
  process.on(event, (error) => {
    console.error(`FAILED: ${event}\n`, error);
    app.exit(1);
  });
}
void main();
