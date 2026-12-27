/**
 * Builds the site: `node site/build.mjs [--out dir] [--docs dir]`. Static pages, no dependency of its own, English at
 * the root and French under `fr/`. The chapters come from `docs/guide`, the films from `site/media`.
 */
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { chapterAt, readChapter } from "../src/renderer/guide/model.ts";
import { CHAPTERS } from "../src/shared/guide.ts";
import { render, summary } from "./markdown.mjs";
import { chapterPage, guidePage, homePage, installPage, missingPage } from "./pages.mjs";
import { REPO, TEXT } from "./text.mjs";

/** Where it is online: search engines and shared links want whole addresses. */
export const BASE = "https://alegzandr.github.io/acta/";
export const LANGUAGES = ["en", "fr"];
const root = path.join(import.meta.dirname, "..");
const site = path.join(root, "site");
const ALL_AGENTS = ["claude", "codex", "gemini"];

/** The theme of the app, followed from the system: the site has no switch and needs no script for it. */
function styles() {
  const tokens = fs.readFileSync(path.join(root, "src", "renderer", "design", "tokens.css"), "utf8");
  const dark = tokens.indexOf(':root[data-theme="dark"]');
  if (dark < 0 || !tokens.includes(':root[data-theme="light"]')) throw new Error("the themes of tokens.css moved");
  const end = tokens.indexOf("\n}", dark) + 2;
  const whole =
    tokens.slice(0, dark).replace(':root[data-theme="light"]', ":root") +
    `@media (prefers-color-scheme: dark) {\n${tokens.slice(dark, end).replace(':root[data-theme="dark"]', ":root")}\n}` +
    tokens.slice(end);
  return `${whole}\n${fs.readFileSync(path.join(site, "style.css"), "utf8")}`
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s*\n\s*/g, "\n");
}

/** Films by name, with what their captions say. */
function readFilms(language) {
  const films = {};
  for (const name of ["tour", ...CHAPTERS]) {
    const file = path.join(site, "media", `${name}-${language}.json`);
    if (fs.existsSync(file))
      films[name] = { name: `${name}-${language}`, ...JSON.parse(fs.readFileSync(file, "utf8")) };
  }
  return films;
}

function readGuide(docs, language) {
  const dir = path.join(docs, "guide", language === "en" ? "" : language);
  return CHAPTERS.map((id) => {
    const { title, body } = readChapter(fs.readFileSync(path.join(dir, `${id}.md`), "utf8"), ALL_AGENTS);
    const drawn = render(body, {
      language,
      copy: TEXT[language].copy,
      href(link) {
        if (/^(https:|#)/.test(link)) return link;
        const to = chapterAt(link);
        if (!to) throw new Error(`${language}/${id}: a link that leads nowhere: ${link}`);
        return `../${to.chapter}/${to.anchor ? `#${to.anchor}` : ""}`;
      },
    });
    const source = `${REPO}/blob/main/docs/guide/${language === "en" ? "" : `${language}/`}${id}.md`;
    return { id, title, summary: summary(body), source, ...drawn };
  });
}

/** Every page as its path and its HTML. `path` is what follows the language, "" for the first page. */
export function pages(docs = path.join(root, "docs")) {
  const all = [];
  for (const language of LANGUAGES) {
    const text = TEXT[language];
    const chapters = readGuide(docs, language);
    const films = readFilms(language);
    const at = { language, text, films, chapters, base: BASE };
    all.push({ language, path: "", html: homePage({ ...at, path: "" }) });
    all.push({ language, path: "install/", html: installPage({ ...at, path: "install/" }) });
    all.push({ language, path: "guide/", html: guidePage({ ...at, path: "guide/" }) });
    for (const chapter of chapters) {
      const here = `guide/${chapter.id}/`;
      all.push({ language, path: here, html: chapterPage({ ...at, path: here, chapter }) });
    }
  }
  return all;
}

const folder = (language) => (language === "en" ? "" : `${language}/`);

function searchIndex(docs, language) {
  return readGuide(docs, language).flatMap(({ id, title, sections }) =>
    sections
      .filter((one) => one.title || one.text.trim())
      .map((one) => [
        `${id}/${one.id ? `#${one.id}` : ""}`,
        title,
        one.title ?? "",
        one.text.replace(/\s+/g, " ").trim(),
      ]),
  );
}

function sitemap(all) {
  const url = ({ language, path: at }) => {
    const other = LANGUAGES.map(
      (one) => `<xhtml:link rel="alternate" hreflang="${one}" href="${BASE}${folder(one)}${at}"/>`,
    );
    return `<url><loc>${BASE}${folder(language)}${at}</loc>${other.join("")}</url>`;
  };
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${all.map(url).join("\n")}
</urlset>
`;
}

export function build({ out = path.join(site, "out"), docs = path.join(root, "docs") } = {}) {
  fs.rmSync(out, { recursive: true, force: true });
  const write = (name, content) => {
    const file = path.join(out, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  };
  const all = pages(docs);
  for (const page of all) write(path.join(folder(page.language), page.path, "index.html"), page.html);
  write("404.html", missingPage({ base: BASE }));
  write("style.css", styles());
  write("sitemap.xml", sitemap(all));
  for (const language of LANGUAGES) write(`search-${language}.json`, JSON.stringify(searchIndex(docs, language)));
  // Pages would otherwise hide what starts with an underscore, and run Jekyll for nothing.
  write(".nojekyll", "");
  fs.copyFileSync(path.join(site, "site.js"), path.join(out, "site.js"));
  fs.cpSync(path.join(site, "fonts"), path.join(out, "fonts"), { recursive: true });
  const media = path.join(site, "media");
  if (fs.existsSync(media))
    fs.cpSync(media, path.join(out, "media"), { recursive: true, filter: (from) => !from.endsWith(".json") });
  fs.copyFileSync(
    path.join(root, "assets", "icons", "hicolor", "128x128", "apps", "acta.png"),
    path.join(out, "icon.png"),
  );
  return all.length;
}

if (process.argv[1] === import.meta.filename) {
  const { values } = parseArgs({ options: { out: { type: "string" }, docs: { type: "string" } } });
  const count = build({
    ...(values.out && { out: path.resolve(values.out) }),
    ...(values.docs && { docs: path.resolve(values.docs) }),
  });
  console.log(`${count} pages`);
}
