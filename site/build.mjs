/**
 * Builds the site: `node site/build.mjs [--out dir] [--docs dir]`. Static pages, three.js for the planet of the first one, English at
 * the root and French under `fr/`. The chapters come from `docs/guide`, the films from `site/media`.
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import * as esbuild from "esbuild";
import { chapterAt, readChapter } from "../src/renderer/guide/model.ts";
import { CHAPTERS } from "../src/shared/guide.ts";
import { render, summary } from "./markdown.mjs";
import { chapterPage, copyButton, guidePage, homePage, installPage, missingPage } from "./pages.mjs";
import { REPO, TEXT } from "./text.mjs";

/** Where it is online: search engines and shared links want whole addresses. */
export const BASE = "https://acta.alegzandr.com/";
export const LANGUAGES = ["en", "fr"];
const root = path.join(import.meta.dirname, "..");
const site = path.join(root, "site");
const ALL_AGENTS = ["claude", "codex", "gemini"];

/** The pieces of the app on the first page: React components, drawn here and never in the page. */
async function readPieces() {
  const outfile = path.join(root, ".cache", "site", `fragments-${process.pid}.mjs`);
  esbuild.buildSync({
    ...{ entryPoints: [path.join(site, "fragments.tsx")], outfile, bundle: true, packages: "external" },
    ...{ format: "esm", platform: "node", jsx: "automatic", logLevel: "error" },
  });
  try {
    return await import(pathToFileURL(outfile).href);
  } finally {
    fs.rmSync(outfile);
  }
}
const pieces = await readPieces();

const TOKENS = path.join(root, "src", "renderer", "design", "tokens.css");
const small = (css, options) => esbuild.transformSync(css, { loader: "css", minify: true, ...options }).code;

/** The two themes of the app: the system's, or the one chosen with the button (site.js). */
function styles() {
  const tokens = fs.readFileSync(TOKENS, "utf8");
  // The first rule of each theme: the page's own. What follows is for the sidebar, which the site does not show.
  const theme = (name) => new RegExp(`^:root\\[data-theme="${name}"\\],?[^{}]*{([^}]*)}`, "m").exec(tokens);
  const [day, dark] = [theme("light"), theme("dark")];
  if (!day || !dark) throw new Error("the themes of tokens.css moved");
  let own = fs.readFileSync(path.join(site, "style.css"), "utf8");
  const [, light, night] = /\/\* light \*\/\s*:root {([^}]*)}\s*\/\* dark \*\/\s*:root {([^}]*)}/.exec(own) ?? [];
  if (!night) throw new Error("the themes of style.css moved");
  own = own.slice(own.indexOf("}", own.indexOf("/* dark */")) + 1);
  const nightly = `${dark[1]}${night}`;
  return small(
    `${tokens.slice(0, day.index)}
:root {${day[1]}${light}}
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) {${nightly}} }
:root[data-theme="dark"] {${nightly}}
${own}`,
  );
}

/** The app's own style, for what is inside `.app` and nothing else. */
function appStyles() {
  const { outputFiles } = esbuild.buildSync({
    ...{ entryPoints: [path.join(root, "src", "renderer", "design", "index.css")], bundle: true, write: false },
    ...{ external: ["*.woff2", "*.ttf"], logLevel: "error" },
  });
  const flat = outputFiles[0].text.replace(/@font-face\s*{[^}]*}/g, "").replace(/:root[^{]*{[^}]*}/g, "");
  const moves = flat.match(/@keyframes[^{]*{(?:[^{}]*{[^}]*})*\s*}/g) ?? [];
  const rest = moves.reduce((css, one) => css.replace(one, ""), flat);
  const home = fs.readFileSync(path.join(site, "home.css"), "utf8");
  return small(`${moves.join("\n")}\n.app {\n${rest}\n${pieces.DOC_CSS.replace(/\bh1\b/g, ".doc-title")}\n}\n${home}`, {
    target: ["chrome111", "firefox113", "safari16.4"],
  });
}

/** Films by name, with what their captions say. */
function readFilms(language) {
  const films = {};
  for (const name of ["tour", ...CHAPTERS]) {
    const file = path.join(site, "media", `${name}-${language}.json`);
    if (fs.existsSync(file))
      films[name] = {
        ...{
          name: `${name}-${language}`,
          light: fs.existsSync(path.join(site, "media", `${name}-${language}-light.mp4`)),
          small: fs.existsSync(path.join(site, "media", `${name}-${language}-small.mp4`)),
        },
        ...JSON.parse(fs.readFileSync(file, "utf8")),
      };
  }
  return films;
}

function readGuide(docs, language) {
  const dir = path.join(docs, "guide", language === "en" ? "" : language);
  return CHAPTERS.map((id) => {
    const { title, body } = readChapter(fs.readFileSync(path.join(dir, `${id}.md`), "utf8"), ALL_AGENTS);
    const drawn = render(body, {
      language,
      copy: copyButton({ text: TEXT[language], icon: pieces.icon }),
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
    const at = { language, text, films, chapters, base: BASE, pieces: pieces.fragments(language), icon: pieces.icon };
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

/** French puts a space before some signs, and a line never starts with one of them. */
function unbroken(html) {
  let raw = 0;
  return html.replace(/<(\/?)(script|style|pre|code)\b[^>]*>|<[^>]*>|[^<]+/g, (part, closes, tag) => {
    if (tag) raw += closes ? -1 : 1;
    if (raw || part[0] === "<") return part;
    return part.replace(/ (?=[?!:;»])/g, "\u00a0").replace(/« /g, "«\u00a0");
  });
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
  for (const page of all)
    write(
      path.join(folder(page.language), page.path, "index.html"),
      page.language === "fr" ? unbroken(page.html) : page.html,
    );
  write("404.html", missingPage({ base: BASE }));
  write("style.css", styles());
  write("home.css", appStyles());
  write("sitemap.xml", sitemap(all));
  write("robots.txt", `User-agent: *\nAllow: /\n\nSitemap: ${BASE}sitemap.xml\n`);
  for (const language of LANGUAGES) write(`search-${language}.json`, JSON.stringify(searchIndex(docs, language)));
  // Pages would otherwise hide what starts with an underscore, and run Jekyll for nothing.
  write(".nojekyll", "");
  fs.copyFileSync(path.join(site, "site.js"), path.join(out, "site.js"));
  // three.js and the planet, for the first page only
  esbuild.buildSync({
    ...{ entryPoints: [path.join(site, "orbit.mjs")], outfile: path.join(out, "orbit.js"), bundle: true, minify: true },
    ...{ format: "esm", target: ["chrome111", "firefox113", "safari16.4"], legalComments: "eof", logLevel: "error" },
  });
  fs.cpSync(path.join(site, "fonts"), path.join(out, "fonts"), { recursive: true });
  const text = path.join(root, "assets", "fonts", "schibsted-grotesk");
  for (const name of fs.readdirSync(text)) fs.copyFileSync(path.join(text, name), path.join(out, "fonts", name));
  // The other family has a licence of the same name.
  fs.copyFileSync(
    path.join(root, "assets", "fonts", "jetbrains-mono-nl", "OFL.txt"),
    path.join(out, "fonts", "JetBrainsMono-OFL.txt"),
  );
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
