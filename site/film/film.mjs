/**
 * Films the real app on made-up work, once in each language: `node site/film/film.mjs [scene,...] [--only fr] [--stills dir]`.
 *
 * Needs `npm run build`, ffmpeg, and Playwright with its Chromium, which are not dependencies of Acta: nothing but
 * this script uses them. On Linux without a screen, run it under `xvfb-run -a -s "-screen 0 1400x900x24"`.
 * The films go to `site/media`. Look at each one before you commit it.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import electron from "electron";
import * as esbuild from "esbuild";
import { nodeOptions, root } from "../../scripts/build.mjs";
import { APP, develop, Reel } from "./camera.mjs";
import { SCENES } from "./scenes.mjs";

const { _electron, chromium } = createRequire(import.meta.url)("playwright");
const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: { only: { type: "string" }, stills: { type: "string" } },
});
const media = path.join(root, "site", "media");
const cache = path.join(root, ".cache", "film");
fs.mkdirSync(media, { recursive: true });
fs.mkdirSync(cache, { recursive: true });
const demo = path.join(cache, `demo-${process.pid}.cjs`);
await esbuild.build({ ...nodeOptions(true), sourcemap: false, entryPoints: ["site/film/demo.ts"], outfile: demo });

const strings = (language) =>
  JSON.parse(fs.readFileSync(path.join(root, "src", "shared", "i18n", `${language}.json`), "utf8"));

/** A home, a data directory and a working folder for one film, all made up. */
function stage(language, { empty = false } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "acta-film-"));
  const dir = path.join(home, "data", "acta", "store");
  const folder = path.join(home, "orders-platform");
  fs.cpSync(path.join(root, "site", "film", "orders"), folder, { recursive: true });
  const git = (when, ...args) =>
    execFileSync("git", ["-c", "user.name=Alexandre", "-c", "user.email=alexandre@example.com", ...args], {
      cwd: folder,
      env: { ...process.env, GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when, GIT_CONFIG_GLOBAL: os.devNull },
    });
  const ago = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString();
  git(ago(200), "init", "-q", "-b", "main");
  const commits = [
    [["README.md", "package.json"], "Start the orders platform", 700],
    [["infra/network.tf"], "Reach S3 without the NAT gateway", 98],
    [["src/ready.ts"], "Answer /ready once the database is reachable", 49],
    [["deploy/api.yaml"], "Send traffic to the pods that are ready", 28],
    [["test/ready.test.ts"], "Test a pod with half of its connections", 25],
  ];
  for (const [files, message, hours] of commits) {
    git(ago(hours), "add", ...files);
    git(ago(hours), "commit", "-q", "-m", message);
  }
  // Work in progress, not committed yet.
  fs.appendFileSync(
    path.join(folder, "src", "ready.ts"),
    `
/** Before it stops, a pod finishes its requests: no new ones, then ten seconds at most. */
export async function drain(server: Server, pool: Pool): Promise<void> {
  const late = setTimeout(() => server.closeAllConnections(), 10_000);
  await new Promise((done) => server.close(done));
  clearTimeout(late);
  pool.open = 0;
}
`,
  );
  if (!empty) {
    fs.mkdirSync(dir, { recursive: true });
    execFileSync(process.execPath, [demo, "seed", dir, language, folder], { stdio: "inherit" });
  } else fs.mkdirSync(dir, { recursive: true });
  const { width, height } = APP;
  fs.writeFileSync(
    path.join(dir, "preferences.json"),
    JSON.stringify({ version: 1, theme: "light", language, window: { width, height, maximized: false } }),
  );
  // Where a login shell finds Claude Code: the stand-in.
  const bin = path.join(home, "bin");
  fs.mkdirSync(bin);
  const steps = path.join(home, "steps.json");
  fs.writeFileSync(steps, "[]");
  const say =
    '[ "$1" = "--version" ] && { echo "2.1.358 (Claude Code)"; exit 0; }\n[ "$1" = "auth" ] && { echo \'{"loggedIn":true,"authMethod":"claude.ai"}\'; exit 0; }';
  fs.writeFileSync(
    path.join(bin, "claude"),
    `#!/bin/sh\n${say}\nexec "${process.execPath}" "${demo}" claude "${dir}" "${steps}"\n`,
    { mode: 0o755 },
  );
  for (const file of [".bash_profile", ".profile", ".zprofile"])
    fs.writeFileSync(path.join(home, file), `export PATH="${bin}:$PATH"\n`);
  return { home, dir, folder, steps };
}

async function film(name, language, browser) {
  const scene = SCENES[name];
  const t = strings(language);
  const { home, steps, folder } = stage(language, scene);
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^(CLAUDE|ACTA|ANTHROPIC)/.test(key)),
  );
  const tools = [path.join(home, "bin"), "/usr/local/bin", "/usr/bin", "/bin"].join(path.delimiter);
  const app = await _electron.launch({
    executablePath: electron,
    args: ["--no-sandbox", `--force-device-scale-factor=${APP.scale}`, root],
    colorScheme: "light",
    env: {
      ...inherited,
      HOME: home,
      XDG_DATA_HOME: path.join(home, "data"),
      XDG_STATE_HOME: path.join(home, "state"),
      XDG_CONFIG_HOME: path.join(home, "config"),
      ACTA_DEV_KEY_FILE: "1",
      // The tools of this computer are not those of the film.
      PATH: tools,
      ACTA_DEV_PREREQS_PATH: tools,
      LANG: "C.UTF-8",
      SHELL: "/bin/bash",
      TZ: "Europe/Paris",
      ...scene.env,
    },
  });
  const reel = new Reel(scene.pace);
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(8_000);
    await app.evaluate(
      ({ BrowserWindow }, { width, height }) => BrowserWindow.getAllWindows()[0].setContentSize(width, height),
      APP,
    );
    await page.waitForSelector(scene.empty ? "h1" : ".a-tree-row");
    await page.mouse.move(900, APP.height - 1);
    await sleep(700);
    // The stand-in has no plugins to list: the app is told that Acta is set up in it.
    const check = { files: true, plugin: true, rule: true };
    const claude = { check, checked: true, busy: false, cli: null };
    if (!scene.empty) {
      await app.evaluate(
        ({ BrowserWindow }, states) => {
          const { webContents } = BrowserWindow.getAllWindows()[0];
          const send = webContents.send.bind(webContents);
          webContents.send = (name, ...values) => send(name, ...(name === "agents.setups" ? [states] : values));
          webContents.send("agents.setups", states);
        },
        { claude },
      );
    }
    const set = director({ page, app, reel, t, language, steps, folder });
    try {
      await scene.play(set);
    } catch (error) {
      await page.screenshot({ path: path.join(cache, `${name}-${language}-failed.png`) });
      throw error;
    }
    set.end();
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(home, { recursive: true, force: true });
  }
  if (options.stills) {
    fs.mkdirSync(options.stills, { recursive: true });
    const wanted = reel.captions.map((_, n) => (reel.captions[n + 1]?.at ?? reel.now) - 60);
    for (const [n, at] of wanted.entries()) {
      const { jpeg } = reel.shots.findLast((one) => one.at <= at);
      fs.writeFileSync(path.join(options.stills, `${name}-${language}-${String(n + 1).padStart(2, "0")}.jpg`), jpeg);
    }
    console.log(`${name} ${language}: ${Math.round(reel.now / 1000)} s, ${wanted.length} stills`);
    return;
  }
  const file = path.join(media, `${name}-${language}.mp4`);
  const font = path.join(root, "site", "fonts", "Inter-SemiBold.woff2");
  const { seconds, bytes } = await develop(browser, reel, file, { font, poster: reel.poster });
  execFileSync("ffmpeg", [
    "-y",
    "-loglevel",
    "error",
    "-i",
    `${file}.jpg`,
    "-quality",
    "80",
    file.replace(/mp4$/, "webp"),
  ]);
  fs.rmSync(`${file}.jpg`);
  fs.writeFileSync(
    file.replace(/mp4$/, "json"),
    `${JSON.stringify({ seconds, filmed: new Date().toISOString().slice(0, 10), captions: reel.captions.map(({ text }) => text).filter(Boolean) }, null, 2)}\n`,
  );
  console.log(`${name} ${language}: ${seconds} s, ${Math.round(bytes / 1024)} KB`);
}

/** What a scene is told with. Each thing it does is photographed. */
function director({ page, app, reel, t, language, steps, folder }) {
  const L = (en, fr) => (language === "fr" ? fr : en);
  const cdp = page.context().newCDPSession(page);
  const snap = async () => {
    const { data } = await (await cdp).send("Page.captureScreenshot", {
      format: "jpeg",
      quality: 92,
      optimizeForSpeed: true,
    });
    reel.shot(Buffer.from(data, "base64"));
  };
  /** What is drawn after an action: at once, then once it has settled. */
  const settle = async (ms = 260) => {
    await sleep(ms);
    await snap();
  };
  const middle = async (target, at) => {
    const box = await target.boundingBox();
    if (!box) throw new Error("nothing to point at");
    return { x: box.x + (at?.x ?? Math.min(box.width / 2, 160)), y: box.y + (at?.y ?? box.height / 2) };
  };
  const set = {
    ...{ page, app, L, folder, reel, snap, settle },
    t: (key, values = {}) => {
      const text = t[key];
      if (typeof text !== "string") throw new Error(`no text ${key}`);
      return text.replace(/\{(\w+)\}/g, (whole, name) => values[name] ?? whole).replaceAll("{agent}", "Claude Code");
    },
    /** By its role and name, the first one shown. */
    by: (role, name, more) =>
      page
        .getByRole(role, { name, ...more })
        .filter({ visible: true })
        .first(),
    text: (text, more) => page.getByText(text, more).filter({ visible: true }).first(),
    /** A caption, left long enough to be read. */
    say: async (en, fr, ms) => {
      const text = L(en, fr);
      reel.say(text);
      reel.until = reel.now + (ms ?? 1_100 + text.length * 38);
    },
    /** Until the caption was read, and a little more. */
    read: (more = 0) => reel.hold(Math.max(0, (reel.until ?? 0) - reel.now) + more),
    hold: (ms) => reel.hold(ms),
    point: async (target, at) => {
      const to = await middle(target, at);
      await page.mouse.move(to.x, to.y);
      reel.move(to);
      await settle(120);
    },
    click: async (target, { at, wait = 350, button = "left" } = {}) => {
      const to = await middle(target, at);
      reel.move(to);
      await page.mouse.move(to.x, to.y);
      await settle(90);
      reel.click();
      await page.mouse.click(to.x, to.y, { button });
      await settle(wait);
      reel.hold(350);
    },
    key: async (keys, { wait = 300, hold = 450 } = {}) => {
      await page.keyboard.press(keys);
      await settle(wait);
      reel.hold(hold);
    },
    type: async (text, { each = 45 } = {}) => {
      const letters = [...text];
      for (let n = 0; n < letters.length; n += 2) {
        await page.keyboard.type(letters.slice(n, n + 2).join(""));
        await sleep(30);
        await snap();
        reel.hold(each * 2);
      }
      await settle(200);
    },
    zoom: async (target, factor) => {
      if (!target) return reel.zoom(APP.width / 2, APP.height / 2, 1);
      const { x, y, width, height } = "width" in target ? target : await target.boundingBox();
      reel.zoom(x + width / 2, y + height / 2, factor);
    },
    /** What the stand-in will do the next time it starts. */
    script: (all) => fs.writeFileSync(steps, JSON.stringify(all)),
    /** Films as time goes, until `done` holds. */
    live: async (done, { atMost = 20_000, speed = 1 } = {}) => {
      const from = Date.now();
      const start = reel.now;
      let before = null;
      for (;;) {
        const over = await done();
        reel.now = Math.max(reel.now, start + (Date.now() - from) / speed);
        const { data } = await (await cdp).send("Page.captureScreenshot", {
          format: "jpeg",
          quality: 92,
          optimizeForSpeed: true,
        });
        if (data !== before) reel.shot(Buffer.from(data, "base64"));
        before = data;
        if (over) return;
        if (Date.now() - from > atMost) throw new Error("it did not happen");
        await sleep(60);
      }
    },
    /** The picture shown before the film is played. */
    poster: () => {
      reel.poster = reel.now;
    },
    end: () => reel.hold(Math.max(1_200, (reel.until ?? 0) - reel.now + 400)),
  };
  return set;
}

const names = positionals[0]?.split(",") ?? Object.keys(SCENES);
const browser = await chromium.launch();
let failed = false;
for (const name of names) {
  for (const language of ["en", "fr"]) {
    if (options.only && options.only !== language) continue;
    try {
      await film(name, language, browser);
    } catch (error) {
      failed = true;
      console.error(`${name} ${language}: ${error.stack}`);
    }
  }
}
await browser.close();
fs.rmSync(demo);
if (failed) process.exitCode = 1;
