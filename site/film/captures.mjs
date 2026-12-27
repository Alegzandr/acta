/**
 * Takes the pictures of the README again, `docs/images`: `node site/film/captures.mjs`. The same made-up mission as
 * the films, in both themes. Add a line to PICTURES for another one. It needs what `film.mjs` needs, except ffmpeg.
 */
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { root } from "../../scripts/build.mjs";
import { onStage } from "./stage.mjs";

const topic = async (page) => {
  await page.locator(".a-tree-row").filter({ hasText: "502 errors at" }).first().click();
  await page.getByText("Current state").first().waitFor();
};
const PICTURES = [
  { file: "docs/images/screenshot-light.png", language: "en", theme: "light", show: topic },
  { file: "docs/images/screenshot-dark.png", language: "en", theme: "dark", show: topic },
];

for (const { file, show, ...look } of PICTURES) {
  await onStage({ width: 1440, height: 900, scale: 2, ...look }, async ({ page }) => {
    await show(page);
    // Nothing under the pointer, nothing with the focus.
    await page.mouse.move(1_439, 899);
    await page.evaluate(() => document.activeElement?.blur());
    await sleep(600);
    await page.screenshot({ path: path.join(root, file) });
  });
  console.log(file);
}
