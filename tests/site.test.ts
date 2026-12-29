/** The site: its pages, its links and what search engines read, built from the Guide as it is. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
// @ts-expect-error: a script, without types.
import { BASE, build } from "../site/build.mjs";
// @ts-expect-error: a script, without types.
import { COMMANDS, MOVED, TEXT } from "../site/text.mjs";
import { CHAPTERS } from "../src/shared/guide.ts";

const root = path.join(import.meta.dirname, "..");
let out = "";
let pages: { name: string; html: string }[] = [];

beforeAll(() => {
  out = fs.mkdtempSync(path.join(os.tmpdir(), "acta-site-"));
  build({ out });
  pages = fs
    .readdirSync(out, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith("index.html"))
    .map((name) => ({ name: name.replaceAll("\\", "/"), html: fs.readFileSync(path.join(out, name), "utf8") }));
});
afterAll(() => fs.rmSync(out, { recursive: true, force: true }));

const all = (html: string, pattern: RegExp) => [...html.matchAll(pattern)].map((match) => match[1] ?? "");
const decoded = (text: string) => text.replaceAll("&quot;", '"').replaceAll("&amp;", "&");

test("every page exists in both languages", () => {
  const paths = ["", "install/", "guide/", ...CHAPTERS.map((chapter) => `guide/${chapter}/`)];
  const wanted = paths.flatMap((at) => [`${at}index.html`, `fr/${at}index.html`]);
  expect(pages.map(({ name }) => name).sort()).toEqual(wanted.sort());
});

test("each page offers both languages, and only an English one sends who reads French elsewhere", () => {
  for (const { name, html } of pages) {
    const [dialog = ""] = all(html, /<dialog class="languages"([\s\S]+?)<\/dialog>/g);
    expect(all(dialog, /hreflang="(\w+)"/g), name).toEqual(["en", "fr"]);
    expect(all(dialog, /hreflang="(\w+)" lang="\w+" aria-current="true"/g), name).toEqual([
      name.startsWith("fr/") ? "fr" : "en",
    ]);
    const [french] = all(html, /location\.replace\("([^"]+)"/g);
    if (name.startsWith("fr/")) expect(french, name).toBeUndefined();
    else expect(path.posix.join(path.posix.dirname(name), french ?? "", "index.html")).toBe(`fr/${name}`);
  }
});

test("no address of the site leads nowhere, films and anchors included", () => {
  const broken: string[] = [];
  for (const { name, html } of pages) {
    const data = all(html, /"(?:contentUrl|thumbnailUrl|image|screenshot)":"([^"]+)"/g);
    for (const link of [
      ...data,
      ...all(html, /(?:href|src|srcset|poster|data-index|og:image" content)="([^"]+)"/g),
    ].map(decoded)) {
      if (/^https:/.test(link) && !link.startsWith(BASE)) continue;
      const [to = "", anchor] = link.replace(BASE, "/").split("#");
      let file = path.join(out, to.startsWith("/") ? to : path.join(path.dirname(name), to));
      if (to === "") file = path.join(out, name);
      if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
      const there = fs.existsSync(file);
      if (!there || (anchor && !fs.readFileSync(file, "utf8").includes(`id="${anchor}"`)))
        broken.push(`${name}: ${link}`);
    }
  }
  expect(broken).toEqual([]);
});

test("a section that changed chapter is where its old address leads, and no longer where it was", () => {
  const has = (language: string, chapter: string, id = "") =>
    pages
      .find(({ name }) => name === `${language === "fr" ? "fr/" : ""}guide/${chapter}/index.html`)
      ?.html.includes(`id="${id}"`);
  for (const [language, chapters] of Object.entries<Record<string, Record<string, string>>>(MOVED))
    for (const [chapter, sections] of Object.entries(chapters))
      for (const [from, to] of Object.entries(sections)) {
        const [there = "", id] = to.split("#");
        expect(has(language, chapter, from), from).toBe(false);
        expect(has(language, there, id), to).toBe(true);
      }
});

test("the planet is on the first page of each language and on no other", () => {
  for (const { name, html } of pages) {
    const [src] = all(html, /<canvas id="orbit"[^>]* data-src="([^"]+)"/g);
    if (!/^(fr\/)?index\.html$/.test(name)) expect(html, name).not.toContain('id="orbit"');
    else expect(path.posix.join(path.posix.dirname(name), src ?? ""), name).toBe("orbit.js");
  }
  expect(fs.readFileSync(path.join(out, "orbit.js"), "utf8")).toContain("Three.js Authors");
});

test("search engines get one title, one description and one heading of a fit length for each page", () => {
  const titles = new Set<string>();
  const descriptions = new Set<string>();
  for (const { name, html } of pages) {
    const [title = ""] = all(html, /<title>([^<]+)<\/title>/g).map(decoded);
    const [description = ""] = all(html, /<meta name="description" content="([^"]+)"/g).map(decoded);
    expect(title.length, `${name}: ${title}`).toBeLessThanOrEqual(75);
    // The first page has the name first, the others last.
    expect(title, name).toMatch(/^(fr\/)?index\.html$/.test(name) ? /^Acta, / : / \| Acta$/);
    expect(description.length, `${name}: ${description}`).toBeGreaterThan(60);
    expect(description.length, `${name}: ${description}`).toBeLessThanOrEqual(175);
    expect(all(html, /<h1[^>]*>(.+?)<\/h1>/g), name).toHaveLength(1);
    titles.add(title);
    descriptions.add(description);
    // Each language says where the other one is, itself included.
    const here = name.replace(/index\.html$/, "").replace(/^fr\//, "");
    expect(html).toContain(`<link rel="canonical" href="${BASE}${name.replace(/index\.html$/, "")}">`);
    for (const [language, at] of [
      ["en", here],
      ["fr", `fr/${here}`],
      ["x-default", here],
    ])
      expect(html).toContain(`<link rel="alternate" hreflang="${language}" href="${BASE}${at}">`);
    for (const data of all(html, /<script type="application\/ld\+json">(.+?)<\/script>/g)) JSON.parse(data);
  }
  expect(titles.size).toBe(pages.length);
  expect(descriptions.size).toBe(pages.length);
  const listed = all(fs.readFileSync(path.join(out, "sitemap.xml"), "utf8"), /<loc>([^<]+)<\/loc>/g);
  expect(listed.sort()).toEqual(pages.map(({ name }) => BASE + name.replace(/index\.html$/, "")).sort());
});

test("the install commands are those of the README", () => {
  const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
  for (const command of Object.values<string>(COMMANDS)) expect(readme).toContain(command);
});

test("both languages say the same things", () => {
  const shape = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(shape)
      : value && typeof value === "object"
        ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, shape(one)]))
        : typeof value;
  expect(shape(TEXT.fr)).toEqual(shape(TEXT.en));
});

test("the screens of the first page are there in both languages and both themes, and say what they show", () => {
  const shots = fs.readdirSync(path.join(root, "site", "media", "shots"));
  const names = (end: string) => shots.filter((name) => name.endsWith(end)).map((name) => name.slice(0, -end.length));
  expect(names("-fr.webp")).toEqual(names("-en.webp"));
  // A report is on paper, which has no theme.
  const themed = names("-en.webp").filter((name) => !name.startsWith("report"));
  for (const language of ["en", "fr"]) expect(names(`-${language}-light.webp`)).toEqual(themed);
  for (const at of ["index.html", "fr/index.html"]) {
    const html = pages.find(({ name }) => name === at)?.html ?? "";
    const used = new Set(all(html, /media\/shots\/([\w-]+\.webp)/g));
    const language = at === "index.html" ? "en" : "fr";
    expect([...used].sort()).toEqual(shots.filter((name) => name.includes(`-${language}`)).sort());
    // In a card, the words beside the picture are its name.
    const said = all(html, /<article class="feature"([\s\S]+?)<\/article>/g).flatMap((one) =>
      all(one, /alt="([^"]*)"/g),
    );
    expect(said.length).toBeGreaterThan(0);
    for (const alt of said) expect(alt.length).toBeGreaterThan(30);
  }
});

test("every chapter that has a film has it in both languages, and the films stay light", () => {
  const media = fs.readdirSync(path.join(root, "site", "media"));
  const names = (language: string) =>
    media.filter((name) => name.endsWith(`-${language}.mp4`)).map((name) => name.slice(0, -7));
  expect(names("fr").sort()).toEqual(names("en").sort());
  expect(names("en")).toContain("tour");
  const sizes = media.map((name) => fs.statSync(path.join(root, "site", "media", name)).size);
  expect(Math.max(...sizes)).toBeLessThan(24 * 1024 * 1024);
  // Two languages and two themes, and all of it stays in git.
  expect(sizes.reduce((sum, size) => sum + size, 0)).toBeLessThan(280 * 1024 * 1024);
});
