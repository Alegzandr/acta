/**
 * Films the real app on made-up work, once in each language: `node site/film/film.mjs [scene,...] [--only fr] [--theme light] [--stills dir]`.
 * The site shows a film in the theme of the page: `-light` ends the name of those in the light one.
 *
 * Needs `npm run build`, ffmpeg, and Playwright with its Chromium, which are not dependencies of Acta: nothing but
 * this script uses them. It runs on Linux only. Without a screen, use `xvfb-run -a -s "-screen 0 4000x2600x24"`.
 * The films go to `site/media`. Look at each one before you commit it.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { root } from "../../scripts/build.mjs";
import { APP, develop, Reel } from "./camera.mjs";
import { SCENES } from "./scenes.mjs";
import { cache, chromium, onStage, strings } from "./stage.mjs";

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: { only: { type: "string" }, stills: { type: "string" }, theme: { type: "string" } },
});
const media = path.join(root, "site", "media");
fs.mkdirSync(media, { recursive: true });
async function film(name, language, theme, browser) {
  const called = `${name}-${language}${theme === "light" ? "-light" : ""}`;
  const scene = SCENES[name];
  const t = strings(language);
  const reel = new Reel(scene.pace);
  await onStage(
    { ...APP, theme, language, empty: scene.empty, env: scene.env },
    async ({ app, page, steps, folder }) => {
      const set = director({ page, app, reel, t, language, steps, folder });
      try {
        await scene.play(set);
      } catch (error) {
        await page.screenshot({ path: path.join(cache, `${called}-failed.png`) });
        throw error;
      }
      set.end();
    },
  );
  if (options.stills) {
    fs.mkdirSync(options.stills, { recursive: true });
    const wanted = reel.captions.map((_, n) => (reel.captions[n + 1]?.at ?? reel.now) - 60);
    for (const [n, at] of wanted.entries()) {
      const { jpeg } = reel.shots.findLast((one) => one.at <= at);
      fs.writeFileSync(path.join(options.stills, `${called}-${String(n + 1).padStart(2, "0")}.jpg`), jpeg);
    }
    console.log(`${called}: ${Math.round(reel.now / 1000)} s, ${wanted.length} stills`);
    return;
  }
  const file = path.join(media, `${called}.mp4`);
  const font = path.join(root, "assets", "fonts", "schibsted-grotesk", "SchibstedGrotesk.woff2");
  const { seconds, bytes } = await develop(browser, reel, file, { font, poster: reel.poster, theme });
  execFileSync("ffmpeg", [
    "-y",
    "-loglevel",
    "error",
    "-i",
    `${file}.jpg`,
    "-vf",
    "scale=1440:-2:flags=lanczos",
    "-quality",
    "80",
    file.replace(/mp4$/, "webp"),
  ]);
  fs.rmSync(`${file}.jpg`);
  // The first film starts by itself: a phone gets one that weighs less.
  if (name === "tour") {
    const small = ["-vf", "scale=960:-2:flags=lanczos,fps=30", "-c:v", "libx264", "-preset", "slow", "-crf", "24"];
    const out = ["-pix_fmt", "yuv420p", "-movflags", "+faststart", file.replace(/\.mp4$/, "-small.mp4")];
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", file, ...small, ...out]);
  }
  // The words are the same in both themes: the dark film keeps them.
  if (theme === "dark")
    fs.writeFileSync(
      file.replace(/mp4$/, "json"),
      `${JSON.stringify({ seconds, filmed: new Date().toISOString().slice(0, 10), captions: reel.captions.map(({ text }) => text).filter(Boolean) }, null, 2)}\n`,
    );
  console.log(`${called}: ${seconds} s, ${Math.round(bytes / 1024)} KB`);
}

/** What a scene is told with. Each thing it does is photographed. */
function director({ page, app, reel, t, language, steps, folder }) {
  const L = (en, fr) => (language === "fr" ? fr : en);
  const cdp = page.context().newCDPSession(page);
  const snap = async () => {
    const { data } = await (await cdp).send("Page.captureScreenshot", {
      format: "jpeg",
      quality: 98,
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
      for (const [n, letter] of [...text].entries()) {
        await page.keyboard.type(letter);
        await sleep(20);
        await snap();
        // Not as a machine: some letters come faster, a word starts later.
        reel.hold(each * (letter === " " ? 1.5 : 0.75 + 0.2 * (n % 3)));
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
          quality: 98,
          optimizeForSpeed: true,
        });
        if (data !== before) reel.shot(Buffer.from(data, "base64"));
        before = data;
        if (over) return;
        if (Date.now() - from > atMost) throw new Error("it did not happen");
        await sleep(60);
      }
    },
    /** The picture shown before the film is played: before the camera leaves for what comes next. */
    poster: () => {
      reel.poster = Math.max(0, reel.now - reel.pace.lead);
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
    for (const theme of options.theme ? [options.theme] : ["dark", "light"]) {
      try {
        await film(name, language, theme, browser);
      } catch (error) {
        failed = true;
        console.error(`${name} ${language} ${theme}: ${error.stack}`);
      }
    }
  }
}
await browser.close();
if (failed) process.exitCode = 1;
