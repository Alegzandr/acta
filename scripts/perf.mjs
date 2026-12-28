/**
 * Measures how fast the app answers on years of data: 5,000 topics, 50,000
 * entries, a document of 1,500 sections (tests/perf/seed.ts).
 * `npm run perf -- [--check] [--only launch,open,...]`.
 *
 * It drives the real app from outside, through Chromium's debugging protocol,
 * with real key and pointer events, and times what the person sees: from the
 * event to the frame that shows its result. `--check` fails over a budget.
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import electron from "electron";
import * as esbuild from "esbuild";
import { nodeOptions, root } from "./build.mjs";

const { values: options } = parseArgs({
  options: {
    check: { type: "boolean" },
    only: { type: "string" },
    profile: { type: "boolean" },
  },
});

/** What a program prints at once in the terminal. */
const LINES = 60_000;

/**
 * In milliseconds, on a CI runner that draws on its CPU: about twice what is
 * measured there, so that only a real loss of speed fails.
 */
const BUDGETS = {
  "launch, to tree and page": 900,
  "open a topic": 150,
  "open it again": 150,
  "type in the palette, per key": 80,
  "scroll the tree, per frame": 50,
  "pointer over a row, to its colour": 40,
  "right click, to the menu as it stays": 60,
  "agent writing, main answers (p95)": 40,
  "agent writing, page stuck in all": 400,
  [`terminal, ${LINES} lines`]: 3_000,
  "terminal, per frame meanwhile (p95)": 100,
  "terminal, main answers (p95)": 100,
  "open a document of 600 KB": 300,
  "open its editor": 1_200,
  "type in it, per key": 80,
  "open 150 knowledge entries": 350,
};

const wanted = (name) => !options.only || options.only.split(",").includes(name);
const results = [];
/** `share`: of the samples, those at or under what is said. Half of them: the median. */
function report(name, samples, share = 0.5) {
  const sorted = samples.toSorted((a, b) => a - b);
  const value = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))];
  const worst = sorted.at(-1);
  const budget = BUDGETS[name];
  const over = budget !== undefined && value > budget;
  results.push({ name, value, worst, budget, over });
  console.log(
    `${name.padEnd(36)} ${value.toFixed(0).padStart(6)} ms   worst ${worst.toFixed(0).padStart(5)}${budget ? `   budget ${budget}` : ""}${over ? "   OVER" : ""}`,
  );
}

// ---- the data, made once ----

const cache = path.join(root, ".cache", "perf");
const seeder = path.join(cache, "seed.cjs");
fs.mkdirSync(cache, { recursive: true });
const built = await esbuild.build({
  ...nodeOptions(true),
  sourcemap: false,
  entryPoints: ["tests/perf/seed.ts"],
  outfile: seeder,
  write: false,
});
const code = built.outputFiles[0].text;
const store = path.join(cache, "store");
if (!fs.existsSync(path.join(store, "acta.db")) || fs.readFileSync(seeder, "utf8") !== code) {
  // Elsewhere first: one that was interrupted is never taken for the whole.
  const partial = `${store}.partial`;
  for (const old of [store, partial]) fs.rmSync(old, { recursive: true, force: true });
  fs.writeFileSync(seeder, code);
  execFileSync(process.execPath, [seeder, "seed", partial], { stdio: "inherit" });
  fs.renameSync(partial, store);
}

const home = fs.mkdtempSync(path.join(os.tmpdir(), "acta-perf-"));
const place = { win32: ["ActaStore"], darwin: ["Library", "Application Support", "Acta", "store"] }[process.platform];
const dir = path.join(home, ...(place ?? ["acta", "store"]));
fs.cpSync(store, dir, { recursive: true });
fs.writeFileSync(
  path.join(dir, "preferences.json"),
  JSON.stringify({ version: 1, theme: "light", layout: { v: 1, page: { groups: [{ tabs: ["topic:2", "kb:1"] }] } } }),
);

/** Stands in for Claude Code: it prints LINES lines at once, then waits. */
const bin = path.join(home, "bin");
fs.mkdirSync(bin);
fs.writeFileSync(
  path.join(bin, "claude"),
  `#!/bin/sh
[ "$1" = "--version" ] && { echo "2.0.0 (Claude Code)"; exit 0; }
seq -f "%06g the window keeps up with what a program prints, line after line" 1 ${LINES}
echo ACTA-PERF-END
exec sleep 60
`,
  { mode: 0o755 },
);
// A login shell says where programs are.
for (const file of [".bash_profile", ".zprofile", ".profile"])
  fs.writeFileSync(path.join(home, file), `export PATH="${bin}:$PATH"\n`);

// ---- the app ----

let running = null;
/** Starts it and talks to its page. */
async function launch() {
  const portFile = path.join(dir, "chromium", "DevToolsActivePort");
  fs.rmSync(portFile, { force: true });
  const args = ["--remote-debugging-port=0", ...(process.platform === "linux" ? ["--no-sandbox"] : [])];
  const spawned = Date.now();
  const app = spawn(electron, [...args, root], {
    stdio: "ignore",
    env: {
      ...process.env,
      HOME: home,
      PATH: `${bin}${path.delimiter}${process.env.PATH}`,
      LOCALAPPDATA: home,
      XDG_DATA_HOME: home,
      XDG_STATE_HOME: home,
      ACTA_DEV_KEY_FILE: "1",
    },
  });
  running = app;
  const until = async (ask) => {
    for (const end = Date.now() + 30_000; Date.now() < end; await sleep(20)) {
      const found = await ask();
      if (found) return found;
    }
    throw new Error("the app did not answer in 30 s");
  };
  const port = await until(() => fs.existsSync(portFile) && fs.readFileSync(portFile, "utf8").split("\n")[0]);
  const target = await until(async () =>
    (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(({ url }) => url.startsWith("acta://app/index")),
  );
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((done, fail) => {
    socket.onopen = done;
    socket.onerror = fail;
  });
  const waiting = new Map();
  let last = 0;
  socket.onmessage = ({ data }) => {
    const { id, result, error } = JSON.parse(data);
    const one = waiting.get(id);
    waiting.delete(id);
    if (error) one?.fail(new Error(error.message));
    else one?.done(result);
  };
  const send = (method, params = {}) =>
    new Promise((done, fail) => {
      const id = ++last;
      waiting.set(id, { done, fail });
      socket.send(JSON.stringify({ id, method, params }));
    });
  /** Runs in the page; a promise is waited for. */
  const page = async (expression) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const marks = await until(() =>
    page(`(() => {
      const at = (name) => performance.getEntriesByName(name)[0]?.startTime;
      const [tree, page] = [at("acta:tree"), at("acta:page")];
      return tree && page ? { origin: performance.timeOrigin, tree, page } : null;
    })()`),
  );
  await page(HELPERS);
  return {
    ...{ send, page },
    launched: marks.origin + Math.max(marks.tree, marks.page) - spawned,
    pageOnly: Math.max(marks.tree, marks.page),
    async quit() {
      const gone = new Promise((done) => app.once("exit", done));
      socket.close();
      app.kill();
      await Promise.race([gone, sleep(5_000)]);
      if (app.exitCode === null) app.kill("SIGKILL");
    },
  };
}

/** `perf.until(test)`: the time from now to the frame that shows it. */
const HELPERS = `window.perf = {
  frame: () => new Promise((done) => requestAnimationFrame(() => setTimeout(done))),
  title: () => document.querySelector(".a-page h1")?.textContent,
  async until(test, from = performance.now()) {
    while (!test()) {
      await this.frame();
      if (performance.now() - from > 20000) throw new Error("not shown: " + test);
    }
    await this.frame();
    return performance.now() - from;
  },
}; void 0`;

/** The keys and clicks go through Chromium's own input, as the person's do. */
async function type(app, text) {
  for (const key of text) {
    const code = key === " " ? "Space" : `Key${key.toUpperCase()}`;
    const shared = { key, code, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) };
    await app.send("Input.dispatchKeyEvent", { type: "keyDown", text: key, ...shared });
    await app.send("Input.dispatchKeyEvent", { type: "keyUp", ...shared });
    await sleep(60);
  }
}
/** Events under 16 ms are not told: none at all means fast only when the text is there. */
async function typed(app, where, text) {
  if (!(await app.page(where))?.includes(text)) throw new Error(`not typed: ${text}`);
}
const mac = process.platform === "darwin";
async function chord(app, key, modifiers = mac ? 4 : 2) {
  const code = key.length === 1 ? `Key${key.toUpperCase()}` : key;
  const windowsVirtualKeyCode = { Escape: 27, Enter: 13, ArrowDown: 40 }[key] ?? key.toUpperCase().charCodeAt(0);
  const shared = { key, code, modifiers, windowsVirtualKeyCode };
  await app.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...shared });
  await app.send("Input.dispatchKeyEvent", { type: "keyUp", ...shared });
}
/** From an event to the next frame, by Chromium's own clock (Event Timing, in steps of 8 ms). */
const watchEvents = (app) =>
  app.page(`(() => {
    perf.events = [];
    perf.observer?.disconnect();
    perf.observer = new PerformanceObserver((list) => {
      for (const { name, duration } of list.getEntries()) if (/^(keydown|keypress|input|click)$/.test(name)) perf.events.push(duration);
    });
    perf.observer.observe({ type: "event", durationThreshold: 16 });
  })()`);

try {
  let app = await launch();
  if (wanted("launch")) {
    const [cold, pages] = [[], []];
    for (let n = 0; n < 5; n++) {
      await sleep(700);
      await app.quit();
      app = await launch();
      cold.push(app.launched);
      pages.push(app.pageOnly);
    }
    report("launch, to tree and page", cold);
    report("launch, the page's share", pages);
  }

  if (wanted("open")) {
    // Each topic for the first time, then again.
    const open = `(async () => {
      const rows = [...document.querySelectorAll('.a-tree-row[data-kind="topic"]')].slice(2, 12);
      const times = [];
      for (const row of rows) {
        const title = row.querySelector(".a-tree-title").textContent;
        const from = performance.now();
        row.click();
        times.push(await perf.until(() => perf.title() === title && document.querySelector(".a-page .a-entry, .a-page [data-focus^=entry]"), from));
        await new Promise((done) => setTimeout(done, 150));
      }
      return times;
    })()`;
    report("open a topic", await app.page(open));
    report("open it again", await app.page(open));
  }

  if (wanted("search")) {
    await watchEvents(app);
    await chord(app, "k");
    await sleep(300);
    await type(app, "terminal window sess");
    await sleep(500);
    await typed(app, "document.activeElement.value", "terminal window sess");
    report("type in the palette, per key", await app.page("perf.events.length ? perf.events : [8]"));
    await chord(app, "Escape", 0);
    await sleep(200);
  }

  if (wanted("scroll")) {
    const frames = await app.page(`(async () => {
      const box = document.querySelector(".a-tree");
      const times = [];
      let last = performance.now();
      for (let n = 0; n < 90; n++) {
        box.scrollTop += 400;
        await new Promise((done) => requestAnimationFrame(done));
        const now = performance.now();
        times.push(now - last);
        last = now;
      }
      box.scrollTop = 0;
      return times.slice(5);
    })()`);
    report("scroll the tree, per frame", frames);
  }

  if (wanted("hover")) {
    // From the event to the frame after which nothing changes any more.
    await app.page(`(() => {
      perf.settled = [];
      const settle = async (type) => {
        const from = performance.now();
        await perf.until(() => (type === "pointerover" || document.querySelector(".a-menu")) && document.getAnimations().length === 0, from);
        perf.settled.push(performance.now() - from);
      };
      for (const type of ["pointerover", "contextmenu"])
        document.addEventListener(type, () => { if (perf.watch === type) settle(type); }, true);
    })()`);
    const places =
      await app.page(`[".a-tree-row", ".a-page .a-item, .a-page .a-table-row, .a-page button"].flatMap((of) =>
      [...document.querySelectorAll(of)].map((one) => one.getBoundingClientRect())
        .filter(({ top, bottom, width }) => width > 0 && top > 60 && bottom < innerHeight - 60).slice(0, 20)
        .map(({ left, top, width, height }) => ({ x: left + width / 2, y: top + height / 2 })))`);
    const pointer = (type, { x, y }, more = {}) => app.send("Input.dispatchMouseEvent", { type, x, y, ...more });
    const cost = async () => {
      const { metrics } = await app.send("Performance.getMetrics");
      return metrics.find(({ name }) => name === "RecalcStyleDuration").value * 1000;
    };
    await app.send("Performance.enable");
    await app.page("perf.watch = 'pointerover'");
    const before = await cost();
    for (const at of places) {
      await pointer("mouseMoved", at);
      await sleep(200);
    }
    report(
      "pointer over a row, styles",
      [(await cost()) - before].map((all) => all / places.length),
    );
    report("pointer over a row, to its colour", await app.page("perf.settled.splice(0)"));
    await app.page("perf.watch = 'contextmenu'");
    const topics =
      await app.page(`[...document.querySelectorAll('.a-tree-row[data-kind="topic"]')].map((one) => one.getBoundingClientRect())
      .filter(({ top, bottom }) => top > 60 && bottom < innerHeight - 60).slice(0, 5)
      .map(({ left, top, height }) => ({ x: left + 60, y: top + height / 2 }))`);
    for (const at of topics) {
      await pointer("mousePressed", at, { button: "right", clickCount: 1 });
      await pointer("mouseReleased", at, { button: "right", clickCount: 1 });
      await sleep(300);
      if (!(await app.page("document.querySelector('.a-menu') !== null"))) throw new Error("no menu");
      await chord(app, "Escape", 0);
      await sleep(200);
    }
    report("right click, to the menu as it stays", await app.page("perf.settled.splice(0)"));
    await app.page("perf.watch = null");
  }

  if (wanted("agent")) {
    // Claude Code writes ten times a second while a page is open.
    await app.page(`(() => {
      perf.lags = []; perf.busy = []; perf.stop = false;
      perf.tasks = new PerformanceObserver((list) => perf.busy.push(...list.getEntries().map((one) => one.duration)));
      perf.tasks.observe({ type: "longtask" });
      (async () => { while (!perf.stop) { const from = performance.now(); await window.acta.zoom(); perf.lags.push(performance.now() - from); await new Promise((done) => setTimeout(done, 10)); } })();
    })()`);
    const env = { stdio: "inherit" };
    const writer = spawn(process.execPath, [seeder, "write", dir, "30", "100"], env);
    const code = await new Promise((done) => writer.once("exit", done));
    if (code !== 0) throw new Error(`the process that writes ended with ${code}`);
    await sleep(300);
    const { lags, busy } = await app.page(
      "perf.stop = true, perf.tasks.disconnect(), { lags: perf.lags, busy: perf.busy }",
    );
    if (options.profile) console.log(lags.map(Math.round).join(" "));
    report("agent writing, main answers (p95)", lags, 0.95);
    report("agent writing, page stuck in all", [busy.reduce((sum, one) => sum + one, 0)]);
  }

  if (wanted("terminal") && process.platform !== "win32") {
    await app.page(`(async () => {
      await acta.call("folders.add", { owner: { level: "project", id: 1 }, path: ${JSON.stringify(home)} });
      perf.lags = []; perf.frames = []; perf.over = 0;
      acta.sessions.onData((_key, _run, text) => { if (text.includes("ACTA-PERF-END")) perf.over = performance.now(); });
      [...document.querySelectorAll("button")].find((one) => /Start Claude Code/.test(one.textContent)).click();
      perf.from = performance.now();
      let last = perf.from;
      const frame = (now) => { perf.frames.push(now - last); last = now; if (!perf.over) requestAnimationFrame(frame); };
      requestAnimationFrame(frame);
      (async () => { while (!perf.over) { const from = performance.now(); await acta.zoom(); perf.lags.push(performance.now() - from); await new Promise((done) => setTimeout(done, 10)); } })();
    })()`);
    const { frames, lags, took } = await app.page(
      "perf.until(() => perf.over).then((took) => ({ frames: perf.frames.slice(1), lags: perf.lags, took }))",
    );
    report(`terminal, ${LINES} lines`, [took]);
    report("terminal, per frame meanwhile (p95)", frames, 0.95);
    report("terminal, main answers (p95)", lags, 0.95);
  }

  if (wanted("document")) {
    // 1,500 sections, 600 KB: read, then typed in.
    const shown = await app.page(`(async () => {
      const tab = document.querySelectorAll(".a-tab")[1];
      const from = performance.now();
      tab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      tab.click();
      return [await perf.until(() => document.querySelector(".a-reader-page .a-reader-body"), from)];
    })()`);
    report("open a document of 600 KB", shown);
    await app.page("perf.from = performance.now()");
    await chord(app, "e", 0);
    report("open its editor", [await app.page("perf.until(() => document.querySelector('.cm-content'), perf.from)")]);
    await sleep(500);
    await app.page("document.querySelector('.cm-content').focus()");
    await watchEvents(app);
    await type(app, "the window keeps up with the keys");
    await sleep(700);
    await typed(app, "document.querySelector('.cm-content').textContent", "the window keeps up with the keys");
    report("type in it, per key", await app.page("perf.events.length ? perf.events : [8]"));
  }

  if (wanted("knowledge")) {
    const time = await app.page(`(async () => {
      const row = [...document.querySelectorAll(".a-tree-row")].find((one) => /Knowledge/.test(one.textContent));
      const from = performance.now();
      row.click();
      return [await perf.until(() => document.querySelectorAll(".a-list-scroll .a-item").length > 20, from)];
    })()`);
    report("open 150 knowledge entries", time);
  }
  await app.quit();
} finally {
  if (running && running.exitCode === null && running.signalCode === null) {
    const gone = new Promise((done) => running.once("exit", done));
    running.kill("SIGKILL");
    await gone;
  }
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
if (options.check && results.some(({ over }) => over)) process.exitCode = 1;
