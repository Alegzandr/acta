/**
 * Takes the pictures of the first page of the site again, `site/media/shots`: `npm run shots`, or
 * `npm run shots -- --only fr --theme light` for some. The real app on the made-up mission of the films, in both
 * languages and both themes. A picture is a part of the window as it is: nothing is drawn, moved or written over it.
 * A name that ends in `-small` is for phones, taken in a narrow page so that its words stay readable there. It needs
 * what `film.mjs` needs, and `pdftoppm`.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { root } from "../../scripts/build.mjs";
import { outcome, session, talk } from "./scenes.mjs";
import { cache, onStage, strings } from "./stage.mjs";

const { values } = parseArgs({ options: { only: { type: "string" }, theme: { type: "string" } } });
const out = path.join(root, "site", "media", "shots");
fs.mkdirSync(out, { recursive: true });

// It is always ten in the morning, for the app and for the made-up work: "today" and "tomorrow" are the same in all.
const west = new Date().getUTCHours() - 10;
process.env.TZ = `Etc/GMT${west < 0 ? west : `+${west}`}`.replace("+13", "-11");

const WIDE = { width: 1280, height: 760 };
/** The whole window, with a session beside its topic */
const WINDOW = { width: 1440, height: 900 };
/** With the terminal open and no sidebar, the page is as wide as a phone. */
const NARROW = { width: 880, height: 900 };

async function shoot(language, theme) {
  const L = (en, fr) => (language === "fr" ? fr : en);
  const texts = strings(language);
  const t = (key) => texts[key].replace(/{agent}/gi, "Claude Code");
  const env = { TZ: process.env.TZ };
  await onStage({ ...WIDE, scale: 2, language, theme, env }, async ({ app, page, steps }) => {
    const save = (name, png) => {
      const file = path.join(cache, `shot-${process.pid}.png`);
      fs.writeFileSync(file, png);
      const to = path.join(out, `${name}.webp`);
      execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", file, "-quality", "84", to]);
      fs.rmSync(file);
      console.log(path.relative(root, to), Math.round(fs.statSync(to).size / 1024), "KB");
    };
    const called = (name) => `${name}-${language}${theme === "light" ? "-light" : ""}`;
    /** A part of the window, in its pixels. Nothing under the pointer, nothing with the focus. */
    const shot = async (name, part) => {
      await page.mouse.move(700, 1);
      await page.evaluate(() => document.activeElement?.blur());
      await sleep(500);
      const clip = typeof part === "function" ? await part() : part;
      save(called(name), await page.screenshot({ clip }));
    };
    const main = page.locator("main");
    /** The card something is in. */
    const around = (one) =>
      one.evaluate((inside) => {
        for (let at = inside; at; at = at.parentElement) {
          const { x, y, width, height } = at.getBoundingClientRect();
          const { borderTopWidth, borderTopLeftRadius } = getComputedStyle(at);
          if (width > 300 && borderTopWidth === "1px" && Number.parseFloat(borderTopLeftRadius) >= 8)
            return { x, y, width, height };
        }
        throw new Error("no card around");
      });
    const size = (to) =>
      app.evaluate(({ BrowserWindow }, { width, height }) => {
        BrowserWindow.getAllWindows()[0].setContentSize(width, height);
      }, to);
    const region = (title) =>
      page
        .locator(".a-region")
        .filter({ has: page.getByRole("heading", { name: title, exact: true }) })
        .first();
    const tree = (title) => page.locator(".a-tree-row").filter({ hasText: title }).first().click();
    const command = async (key) => {
      await page.keyboard.press("Control+k");
      await page.keyboard.type(t(key).replace("…", ""), { delay: 30 });
      await sleep(600);
      await page.keyboard.press("Enter");
      await sleep(600);
    };
    /** A page, by the sidebar, which goes away again. */
    const visit = async (name) => {
      await main.click({ position: { x: 4, y: 4 } });
      await page.keyboard.press("Control+b");
      await sleep(300);
      await page.locator(".a-sidebar .a-tree-row").filter({ hasText: name }).first().click();
      await sleep(400);
    };
    const script = (all) => fs.writeFileSync(steps, JSON.stringify(all));

    // The week, before anything else is made.
    await page.getByText(t("week.title")).first().click();
    await size({ width: 1100, height: 760 });
    await shot("week", { x: 264, y: 40, width: 836, height: 600 });
    await size(WIDE);

    await tree(L("502 errors at", "Erreurs 502"));
    await shot("people", () => region(t("section.questions")).boundingBox());

    // An agent takes the topic up, and writes down what it did.
    await size(WINDOW);
    script(session(L));
    await main
      .getByRole("button", { name: t("tool.start_with") })
      .first()
      .click();
    await main.getByText(L("Ready for production", "Prêt pour la production")).first().waitFor();
    await sleep(1_500);
    await shot("session", { x: 0, y: 0, ...WINDOW });

    await page.keyboard.press("Control+b");
    await size(NARROW);
    await sleep(500);
    const log = region(t("section.timeline"));
    await log.evaluate((one) => one.scrollIntoView({ block: "start" }));
    const { y } = await log.boundingBox();
    await shot("session-small", { x: 8, y: Math.max(48, y - 20), width: 428, height: 560 });

    await page.keyboard.press("Control+i");
    await main.getByText(t("inbox.filter.filed")).first().waitFor();
    await shot("notes", () => around(main.getByText(t("inbox.filter.filed")).first()));

    await page.keyboard.press("Control+l");
    await page.getByText(L("Never run terraform", "Jamais de terraform")).first().click();
    await sleep(400);
    await shot("knowledge", () => around(main.getByText(L("The state was locked", "En octobre")).first()));

    // A meeting, and what an agent takes out of it.
    await visit(L("Orders platform", "Plateforme commandes"));
    await command("transcript.add");
    await app.evaluate(({ clipboard }, words) => clipboard.writeText(words), talk(L));
    await page.keyboard.press("Control+v");
    await sleep(800);
    await page
      .getByRole("button", { name: t("transcript.add_button"), exact: true })
      .last()
      .click();
    await sleep(800);
    script(outcome(L));
    await page
      .getByRole("button", { name: t("transcript.process") })
      .first()
      .click();
    await main.getByText(L("Write the rollback", "Écrire la procédure")).first().waitFor();
    await sleep(2_500);
    await shot("transcripts-and-voice", () =>
      around(main.getByText(L("Write the rollback", "Écrire la procédure")).first()),
    );

    await visit(t("week.title"));
    await shot("week-small", { x: 8, y: 48, width: 428, height: 560 });

    // What changed in the code, before it is committed.
    await page.keyboard.press("Control+Shift+G");
    await page
      .getByRole("option", { name: L(/^Uncommitted/, /non commit/i) })
      .first()
      .click();
    await sleep(800);
    await page.getByText("ready.ts").last().click();
    await sleep(1_000);
    await shot("files-and-commits", async () => ({
      ...(await around(main.getByText("src/ready.ts").first())),
      height: 330,
    }));

    // The report, as the app writes it: the first page of the PDF itself.
    await visit(L("Orders platform", "Plateforme commandes"));
    await command("client.title");
    const dialog = page.getByRole("dialog");
    await dialog.getByText(t("client.span.week")).first().click();
    await dialog.getByText("PDF").first().click();
    const pdf = path.join(cache, `report-${process.pid}.pdf`);
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, pdf);
    await dialog.getByRole("button", { name: t("client.choose") }).click();
    for (let n = 0; n < 40 && !fs.existsSync(pdf); n++) await sleep(250);
    await sleep(500);
    // On paper there is no theme. A phone gets the columns that matter, large enough to be read.
    const paper = (name, part) => save(name, execFileSync("pdftoppm", ["-r", "190", "-png", "-l", "1", ...part, pdf]));
    if (theme === "light") {
      paper(`report-${language}`, ["-H", "1150", "-W", "1571"]);
      paper(`report-small-${language}`, ["-x", "110", "-y", "120", "-W", "1040", "-H", "1100"]);
    }
    fs.rmSync(pdf);

    // A key, and what an agent may do with it.
    await visit(t("vault.title"));
    await page
      .getByRole("button", { name: t("vault.create_ellipsis") })
      .first()
      .click();
    const words = "correct horse battery staple";
    await sleep(500);
    await page.keyboard.type(words);
    await dialog.locator("input").nth(1).click();
    await page.keyboard.type(words);
    await dialog.getByRole("button", { name: t("vault.create.continue") }).click();
    await dialog.getByText(t("vault.create.written")).click();
    await dialog.getByRole("button", { name: t("vault.create.confirm") }).click();
    await sleep(2_500);
    await page
      .getByRole("button", { name: t("vault.new") })
      .last()
      .click();
    await page.getByRole("menuitem", { name: t("vault.kind.api_key") }).click();
    await sleep(700);
    await page.keyboard.type("Datadog, production");
    await page.keyboard.press("Enter");
    await sleep(500);
    await page.keyboard.type("9f2c71d04be8");
    await page.keyboard.press("Enter");
    await sleep(700);
    await page
      .getByRole("radio", { name: t("vault.access.on"), exact: true })
      .first()
      .click();
    await sleep(500);
    await page.getByText(t("vault.use.run"), { exact: true }).first().click();
    const may = main.getByRole("heading", { name: t("vault.section.access"), exact: true }).first();
    await may.evaluate((one) => {
      one.style.scrollMarginTop = "40px";
      one.scrollIntoView({ block: "start" });
    });
    await shot("vault", async () => {
      const card = await around(may);
      const [top, end] = [
        await may.boundingBox(),
        await main.getByText(t("vault.access.on_hint_run")).first().boundingBox(),
      ];
      return { ...card, y: top.y - 16, height: end.y + end.height + 6 - (top.y - 16) };
    });
  });
}

for (const language of values.only ? [values.only] : ["en", "fr"])
  for (const theme of values.theme ? [values.theme] : ["light", "dark"]) await shoot(language, theme);
