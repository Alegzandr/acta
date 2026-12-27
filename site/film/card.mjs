/**
 * The picture that a shared link shows, one in each language: `node site/film/card.mjs`, after the first film is made.
 * Like `film.mjs`, it needs Playwright, which is not a dependency of Acta.
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { escaped } from "../markdown.mjs";
import { TEXT } from "../text.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const root = path.join(import.meta.dirname, "..", "..");
const data = (file, type) => `data:${type};base64,${fs.readFileSync(path.join(root, file)).toString("base64")}`;

const browser = await chromium.launch();
for (const [language, { home }] of Object.entries(TEXT)) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.setContent(`<!doctype html><style>
    @font-face { font-family: Inter; font-weight: 600; src: url(${data("site/fonts/Inter-SemiBold.woff2", "font/woff2")}) }
    body { margin: 0; height: 630px; overflow: hidden; background: #f7f8fa; color: #14161a; font: 600 44px/54px Inter }
    header { display: flex; align-items: center; gap: 28px; padding: 48px 64px 40px }
    p { margin: 0; text-wrap: balance }
    .shot { margin: 0 64px; border: 1px solid #d3d7de; border-radius: 14px; display: block; width: 1070px }
  </style><header><img src="${data("assets/icons/acta.png", "image/png")}" width="108" height="108"><p>${escaped(home.h1)}</p></header>
  <img class="shot" src="${data(`site/media/tour-${language}.webp`, "image/webp")}">`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(root, "site", "media", `card-${language}.jpg`), type: "jpeg", quality: 86 });
  await page.close();
}
await browser.close();
