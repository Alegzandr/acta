/**
 * The picture that a shared link shows, one in each language: `node site/film/card.mjs`, after the first film is made.
 * Like `film.mjs`, it needs Playwright, which is not a dependency of Acta.
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { TEXT } from "../text.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const root = path.join(import.meta.dirname, "..", "..");
const data = (file, type) => `data:${type};base64,${fs.readFileSync(path.join(root, file)).toString("base64")}`;
const font = data("assets/fonts/schibsted-grotesk/SchibstedGrotesk.woff2", "font/woff2");

const browser = await chromium.launch();
for (const [language, { home }] of Object.entries(TEXT)) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.setContent(`<!doctype html><style>
    @font-face { font-family: Schibsted; font-weight: 400 900; src: url(${font}) }
    body { margin: 0; height: 630px; overflow: hidden; color: #efeff1; font: 700 46px/54px Schibsted; letter-spacing: -0.03em;
      background: radial-gradient(60% 70% at 50% 0, #26272b, #0b0b0d) #0b0b0d }
    header { display: flex; align-items: center; gap: 32px; padding: 48px 64px 40px }
    p { margin: 0 }
    em { display: block; color: #7d7e88; font-style: normal }
    .shot { margin: 0 64px; border: 1px solid #33343a; border-radius: 14px; display: block; width: 1070px }
  </style><header><img src="${data("assets/icons/acta.png", "image/png")}" width="112" height="112"><p>${home.h1}</p></header>
  <img class="shot" src="${data(`site/media/tour-${language}.webp`, "image/webp")}">`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(root, "site", "media", `card-${language}.jpg`), type: "jpeg", quality: 86 });
  await page.close();
}
await browser.close();
