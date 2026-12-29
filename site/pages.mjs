/** The pages, as functions from texts to HTML. Every address in them is relative: they work under any folder. */
import { CHAPTERS, GUIDE_GROUPS } from "../src/shared/guide.ts";
import { codeBlock, escaped, keys, render } from "./markdown.mjs";
import { COMMANDS, FILES, MOVED, NAMES, REPO, TEXT } from "./text.mjs";

const other = (language) => (language === "en" ? "fr" : "en");
const folder = (language) => (language === "en" ? "" : `${language}/`);
const inline = (text, language) =>
  render(text, { language, href: (url) => url })
    .html.replace(/^<p>/, "")
    .replace(/<\/p>\n$/, "");

/** The addresses of a page: to the root, to the pages of its language, and its own, whole. */
function links({ language, path, base }) {
  const depth = path.split("/").length - 1;
  const home = "../".repeat(depth) || "./";
  const root = "../".repeat(depth + (language === "en" ? 0 : 1)) || "./";
  return { home, root, whole: `${base}${folder(language)}${path}` };
}

const json = (data) => `<script type="application/ld+json">${JSON.stringify(data).replaceAll("<", "\\u003c")}</script>`;

/** On a block of code. Once it is copied, the check takes the icon's place for a moment, and the name says so. */
export const copyButton = ({ text, icon }) =>
  `<button type="button" data-copy="${text.copied}" aria-label="${text.copy}" title="${text.copy}" hidden>${icon("copy")}${icon("check")}</button>`;

/** Before the first paint: the theme chosen with the button, else the system's. */
const THEME = `<script>try{document.documentElement.className="js",document.documentElement.dataset.theme=localStorage.theme||""}catch{}</script>`;

/**
 * On an English page, which is the one for any language: who reads French goes to the French one, unless they chose
 * (site.js keeps it) or come from a page of the site. Before the first paint, so that nothing is seen twice.
 */
const reader = (french) =>
  `<script>try{const l=localStorage.language||(navigator.languages.find((one)=>/^(en|fr)\\b/.test(one))||"en").slice(0,2);if(l==="fr"&&performance.getEntriesByType("navigation")[0]?.type!=="back_forward"&&!document.referrer.startsWith(location.origin+"/"))location.replace(${JSON.stringify(french)}+location.search+location.hash)}catch{}</script>`;

function frame(at, { title: name, description, body, data = [], image, kind = "website", home: first = false }) {
  const title = first ? name : `${name} | Acta`;
  const { language, text, path, base, icon } = at;
  const { home, root, whole } = links(at);
  const there = other(language);
  const picture = `${base}media/${image ?? `card-${language}.jpg`}`;
  const here = (name) => (path.startsWith(name) ? ' aria-current="true"' : "");
  return `<!doctype html>
<html lang="${language}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escaped(title)}</title>
<meta name="description" content="${escaped(description)}">
<link rel="canonical" href="${whole}">
<link rel="alternate" hreflang="en" href="${base}${path}">
<link rel="alternate" hreflang="fr" href="${base}fr/${path}">
<link rel="alternate" hreflang="x-default" href="${base}${path}">
<meta property="og:type" content="${kind}">
<meta property="og:site_name" content="Acta">
<meta property="og:title" content="${escaped(title)}">
<meta property="og:description" content="${escaped(description)}">
<meta property="og:url" content="${whole}">
<meta property="og:image" content="${picture}">
${image ? "" : `<meta property="og:image:width" content="1200">\n<meta property="og:image:height" content="630">\n`}<meta property="og:image:alt" content="${escaped(title)}">
<meta property="og:locale" content="${language === "fr" ? "fr_FR" : "en_US"}">
<meta property="og:locale:alternate" content="${language === "fr" ? "en_US" : "fr_FR"}">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#f1f1f3" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#0b0b0d" media="(prefers-color-scheme: dark)">
<link rel="icon" type="image/png" href="${root}icon.png">
<link rel="apple-touch-icon" href="${root}icon.png">
<link rel="preload" href="${root}fonts/SchibstedGrotesk.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${root}style.css">${first ? `\n<link rel="stylesheet" href="${root}home.css">` : ""}
${language === "en" ? `${reader(`${root}fr/${path}`)}\n` : ""}${THEME}
<script type="module" src="${root}site.js"></script>
${data.map(json).join("\n")}
</head>
<body>
<a class="skip" href="#content">${text.skip}</a>
<header class="top">
<a class="brand" href="${home}"><img src="${root}icon.png" width="28" height="28" alt="">Acta</a>
<nav aria-label="${text.nav.label}">
${["features", "how", "privacy", "faq"].map((id) => `<a class="part" href="${first ? "" : home}#${id}">${text.nav[id]}</a>`).join("\n")}
<a href="${home}guide/"${here("guide/")}>${text.nav.guide}</a>
</nav>
<div class="end">
<button type="button" class="theme" aria-label="${text.nav.theme}" hidden>${icon("sun")}${icon("moon")}</button>
<a class="button primary" href="${home}install/"${here("install/")}>${text.nav.install}</a>
</div>
</header>
<main id="content">
${body}
</main>
<footer class="bottom">
<p class="quiet">${text.footer.not}</p>
<p><a href="${home}guide/">${text.nav.guide}</a>
<a href="${home}install/">${text.nav.install}</a>
<a href="${REPO}/blob/main/CHANGELOG.md" rel="noopener">${text.footer.changes}</a>
<a href="${REPO}/issues" rel="noopener">${text.footer.issues}</a>
<a href="${REPO}" rel="noopener">GitHub</a>
<a href="${REPO}/blob/main/LICENSE" rel="noopener">${text.footer.licence}</a>
<button type="button" class="world" aria-haspopup="dialog" aria-label="${text.nav.language}${language === "fr" ? " :" : ":"} ${NAMES[language]}" hidden>${icon("world")}${NAMES[language]}</button>
<noscript><a href="${root}${folder(there)}${path}" hreflang="${there}" lang="${there}">${NAMES[there]}</a></noscript></p>
</footer>
<dialog class="languages" aria-labelledby="languages">
<div><h2 id="languages">${text.nav.language}</h2><button type="button" class="close" aria-label="${text.nav.close}">${icon("close", 18)}</button></div>
<ul>
${Object.entries(NAMES)
  .map(
    ([one, name]) =>
      `<li><a href="${root}${folder(one)}${path}" hreflang="${one}" lang="${one}"${one === language ? ' aria-current="true"' : ""}>${name}${one === language ? icon("check", 18) : ""}</a></li>`,
  )
  .join("\n")}
</ul>
</dialog>
</body>
</html>
`;
}

const clock = (seconds) => `PT${Math.floor(seconds / 60) ? `${Math.floor(seconds / 60)}M` : ""}${seconds % 60}S`;

/** Where the first film comes in its small version. The same is in site.js. */
const PHONE = "(max-width: 700px)";

/** A film and, for who does not play it, what it shows, line by line. */
function film(at, name, { label, tour = false }) {
  const shown = at.films[name];
  if (!shown) return "";
  const { root } = links(at);
  const { text } = at;
  const file = `${root}media/${shown.name}`;
  // The first film starts by itself (site.js), except for who asked for less movement or less data.
  // Its captions are at the bottom, where a browser puts its own controls: site.js puts these under it instead.
  const { play, pause, seek, whole } = text.film;
  const words = Object.entries({ play, pause, seek, whole }).map(([key, value]) => `data-${key}="${escaped(value)}"`);
  words.push(`data-film="${file}"`, ...(shown.light ? ["data-light"] : []), ...(shown.small ? ["data-small"] : []));
  return `<figure class="film" ${words.join(" ")} data-seconds="${shown.seconds}"${tour ? " data-tour" : ""}>
<video controls${tour ? " loop" : ""} muted playsinline preload="none" width="1440" height="1004" poster="${file}.webp" aria-label="${escaped(`${text.film.of} : ${label}`.replace(" :", at.language === "fr" ? " :" : ":"))}">
${shown.small ? `<source src="${file}-small.mp4" type="video/mp4" media="${PHONE}">\n` : ""}<source src="${file}.mp4" type="video/mp4">
</video>
<details><summary>${text.film.steps}</summary>
<ol>${shown.captions.map((line) => `<li>${escaped(line)}</li>`).join("")}</ol>
</details>
</figure>`;
}

const filmData = ({ films, base, language }, name, title, description) =>
  films[name] && [
    {
      "@context": "https://schema.org",
      "@type": "VideoObject",
      name: title,
      description,
      thumbnailUrl: `${base}media/${films[name].name}.webp`,
      contentUrl: `${base}media/${films[name].name}.mp4`,
      uploadDate: `${films[name].filmed}T12:00:00Z`,
      duration: clock(films[name].seconds),
      inLanguage: language,
      transcript: films[name].captions.map((line) => (/[.?!]$/.test(line) ? line : `${line}.`)).join(" "),
    },
  ];

const trail = ({ base, language }, steps) => ({
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: steps.map(([name, path], n) => ({
    ...{ "@type": "ListItem", position: n + 1, name },
    item: `${base}${folder(language)}${path}`,
  })),
});

/** A subject: an icon of the app on the line of its name, then a sentence. */
const named = ({ icon }, id, name, about) =>
  `<h3>${icon(id, 20)}<span>${escaped(name)}</span></h3><p>${escaped(about)}</p>`;

/** A picture of the app, in the theme of the page (home.css): the browser fetches only the one that is seen. */
function shot(at, name, alt = "") {
  const { root } = links(at);
  const file = (called, theme = "") => `${called}-${at.language}${theme}`;
  const size = (id) => {
    if (!at.shots[id]) throw new Error(`no picture ${id}`);
    return `width="${at.shots[id].width}" height="${at.shots[id].height}"`;
  };
  const one = (theme, seen) => {
    const [id, small] = [file(name, theme), file(`${name}-small`, theme)];
    const phone = at.shots[small]
      ? `<source media="(max-width: 760px)" srcset="${root}media/shots/${small}.webp" ${size(small)}>`
      : "";
    return `<picture${seen ? ` data-seen-in="${seen}"` : ""}>${phone}<img src="${root}media/shots/${id}.webp" ${size(id)} alt="${escaped(alt)}" loading="lazy" decoding="async"></picture>`;
  };
  // Paper has no theme.
  if (!at.shots[file(name, "-light")]) return `<div class="shot">${one("", "")}</div>`;
  return `<div class="shot">${one("-light", "light")}${one("", "dark")}</div>`;
}

/** A card: a picture, then what it is. */
const card = (at, icon, [name, about], picture) =>
  `<div class="art">${picture}</div><div class="what">${named(at, icon, name, about)}</div>`;

/** One thing Acta does: its name, a sentence, and the screen that does it. */
const feature = (at, name) => {
  const [title, about, alt] = at.text.home.features[name];
  return `<article class="feature" data-feature="${name}">
<div class="say"><h2>${escaped(title)}</h2><p>${escaped(about)}</p></div>
${shot(at, name, alt)}
</article>`;
};

export function homePage(at) {
  const { text, language, base } = at;
  const { home } = text;
  const command = (label, value) =>
    `<div><h3>${at.icon("terminal")}${label}</h3>${codeBlock(value, copyButton(at))}</div>`;
  const install = `<a class="button primary big" href="install/">${at.icon("install", 18)}${home.install}</a>`;
  const body = `<section class="hero">
<canvas id="orbit" aria-hidden="true" data-src="${language === "en" ? "" : "../"}orbit.js"></canvas>
<div class="first">
<h1>${home.h1}</h1>
<div class="say">
<p class="lead">${home.lead}</p>
<p class="actions">${install} <a class="button big" href="guide/">${at.icon("guide", 18)}${home.see}</a></p>
<p class="quiet facts">${home.facts}</p>
</div>
</div>
<div class="stage">${film(at, "tour", { label: home.tour, tour: true })}</div>
<p class="quiet honest">${text.film.honest}</p>
</section>

<section id="why">
<h2>${home.why.title}</h2>
<ul class="cards pair">
${["without", "with"].map((one) => `<li><div class="art">${at.pieces[one]}</div><div class="what"><h3>${home.why.items[one][0]}</h3><p class="aloud">${escaped(home.why.items[one][1])}</p></div></li>`).join("\n")}
</ul>
</section>

<section id="features">
${["session", "report", "week"].map((name) => feature(at, name)).join("\n")}
</section>

<section id="beside">
<h2>${home.beside.title}</h2>
<dl class="beside">
${home.beside.items.map(([what, where]) => `<div><dt>${what}</dt><dd>${where}</dd></div>`).join("\n")}
</dl>
</section>

<section id="how">
<h2>${home.how.title}</h2>
<ol class="cards numbered">
${["folder", "plug", "agent"].map((icon, n) => `<li>${card(at, icon, home.how.steps[n], at.pieces[icon])}</li>`).join("\n")}
</ol>
</section>

<section id="more">
<h2>${home.others.title}</h2>
<ul class="cards others">
${Object.entries(home.others.items)
  .map(([id, item]) => `<li><a href="guide/${id}/">${card(at, id, item, shot(at, id))}</a></li>`)
  .join("\n")}
</ul>
</section>

<section id="privacy">
<h2>${home.privacy.title}</h2>
<div class="safe">
${at.pieces.where}
<ul>
${["computer", "lock", "out"].map((icon, n) => `<li>${named(at, icon, ...home.privacy.items[n])}</li>`).join("\n")}
</ul>
</div>
<p class="after"><a href="guide/privacy/">${home.privacy.more}</a></p>
</section>

<section id="faq" class="faq">
<h2>${home.faq.title}</h2>
<div>
${home.faq.items.map(([ask, answer]) => `<details><summary><h3>${escaped(ask)}</h3></summary><p>${escaped(answer)}</p></details>`).join("\n")}
</div>
</section>

<section class="last">
<h2>${home.last.title}</h2>
<p class="lead">${home.last.lead}</p>
<div class="commands">
${command("Windows, PowerShell", COMMANDS.windows)}
${command("macOS, Linux", COMMANDS.unix)}
</div>
<p><a href="install/">${home.last.more}</a></p>
</section>`;
  const data = [
    {
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      name: "Acta",
      description: home.description,
      url: `${base}${folder(language)}`,
      image: `${base}icon.png`,
      screenshot: `${base}media/tour-${language}.webp`,
      applicationCategory: "DeveloperApplication",
      operatingSystem: "Windows 10, Windows 11, macOS 13.5, Linux",
      downloadUrl: `${base}${folder(language)}install/`,
      license: `${REPO}/blob/main/LICENSE`,
      sameAs: REPO,
      inLanguage: ["en", "fr"],
      offers: { "@type": "Offer", price: "0", priceCurrency: "EUR" },
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: home.faq.items.map(([name, answer]) => ({
        ...{ "@type": "Question", name },
        acceptedAnswer: { "@type": "Answer", text: answer },
      })),
    },
    ...(filmData(at, "tour", home.tour, home.tourAbout) ?? []),
  ];
  return frame(at, { title: home.title, description: home.description, body, data, home: true });
}

const search = ({ text, language }, root) =>
  `<search class="search" data-index="${root}search-${language}.json" data-none="${text.guide.none}" data-result="${text.guide.result}" data-results="${text.guide.results}" hidden>
<input type="search" aria-label="${text.guide.search}" placeholder="${text.guide.find}" autocomplete="off" spellcheck="false">
<p class="quiet" role="status"></p>
<ol></ol>
</search>`;

const grouped = (at, line) =>
  Object.entries(GUIDE_GROUPS).map(([group, ids]) => [
    at.text.guide.groups[group],
    ids.map((id) => line(at.chapters.find((one) => one.id === id))).join("\n"),
  ]);

export function guidePage(at) {
  const { text, language } = at;
  const { root } = links(at);
  const groups = grouped(
    at,
    ({ id, title, summary }) =>
      `<li><a href="${id}/">${escaped(title)}</a>${at.films[id] ? ` <span class="time">${text.film.of}, ${at.films[id].seconds} s</span>` : ""}<p>${escaped(summary)}</p></li>`,
  );
  const body = `<section class="contents">
<h1>${text.guide.heading}</h1>
<p class="lead">${text.guide.lead} ${keys("F1", language)}.</p>
<div data-guide="./">${search(at, root)}</div>
${groups.map(([name, list]) => `<div class="group"><h2>${name}</h2><ul>${list}</ul></div>`).join("\n")}
</section>`;
  const data = [
    trail(at, [
      ["Acta", ""],
      [text.guide.title, "guide/"],
    ]),
  ];
  return frame(at, { title: text.guide.page, description: text.guide.description, body, data });
}

export function chapterPage(at) {
  const { text, chapters, chapter } = at;
  const { root, home } = links(at);
  const n = CHAPTERS.indexOf(chapter.id);
  const [group] = Object.entries(GUIDE_GROUPS).find(([, ids]) => ids.includes(chapter.id));
  const step = (id, name, rel) =>
    id
      ? `<a rel="${rel}" href="../${id}/"><span>${name}</span>${escaped(chapters.find((one) => one.id === id).title)}</a>`
      : "<span></span>";
  const sections = chapter.headings.filter(({ depth }) => depth === 2);
  const moved = Object.entries(MOVED[at.language][chapter.id] ?? {}).map(([from, to]) => {
    const [id, anchor] = to.split("#");
    return [from, `../${id}/#${anchor}`];
  });
  const groups = grouped(
    at,
    ({ id, title }) =>
      `<li><a href="../${id}/"${id === chapter.id ? ' aria-current="page"' : ""}>${escaped(title)}</a></li>`,
  );
  const body = `<div class="reader" data-guide="../">
<aside>
${search(at, root)}
<nav aria-label="${text.guide.chapters}"><details open><summary>${text.guide.chapters}</summary>
${groups.map(([name, list]) => `<p>${name}</p><ul>${list}</ul>`).join("\n")}
</details></nav>
</aside>
<article class="prose"${moved.length ? ` data-moved="${escaped(JSON.stringify(Object.fromEntries(moved)))}"` : ""}>
<p class="crumbs"><a href="${home}guide/">${text.guide.title}</a><span>${text.guide.groups[group]}</span></p>
<h1>${escaped(chapter.title)}</h1>
${film(at, chapter.id, { label: chapter.title })}
${chapter.html}
<nav class="around" aria-label="${text.guide.chapters}">${step(CHAPTERS[n - 1], text.guide.previous, "prev")}${step(CHAPTERS[n + 1], text.guide.next, "next")}</nav>
<p class="quiet"><a href="${chapter.source}" rel="noopener">${text.guide.edit}</a></p>
</article>
${
  sections.length > 1
    ? `<nav class="sections" aria-label="${text.guide.sections}"><p>${text.guide.sections}</p><ul>${sections.map(({ id, title }) => `<li><a href="#${escaped(id)}">${escaped(title)}</a></li>`).join("")}</ul></nav>`
    : ""
}
</div>`;
  const data = [
    trail(at, [
      ["Acta", ""],
      [text.guide.title, "guide/"],
      [chapter.title, `guide/${chapter.id}/`],
    ]),
    ...(filmData(at, chapter.id, `${chapter.title} | Acta`, chapter.summary) ?? []),
  ];
  return frame(at, {
    ...{ title: chapter.title, description: chapter.summary },
    ...{ body, data, kind: "article" },
  });
}

export function installPage(at) {
  const { text, language } = at;
  const { install } = text;
  const system = (id) => {
    const one = install.systems[id];
    const files = FILES[id].map(
      ([name, url], n) => `<a href="${url}" rel="noopener">${name}</a>${one.files ? ` (${one.files[n]})` : ""}`,
    );
    return `<section class="card system" id="${id}">
<h2>${one.name}</h2>
<p class="quiet">${one.needs}</p>
<p>${install.command.replace("{where}", one.where)}</p>
${codeBlock(id === "windows" ? COMMANDS.windows : COMMANDS.unix, copyButton(at))}
<p>${install.file} ${files.join(", ")}</p>
<h3>${install.warning}</h3>
<ul>${one.warnings.map((line) => `<li>${inline(line, language)}</li>`).join("")}</ul>
</section>`;
  };
  const body = `<section class="contents">
<h1>${install.h1}</h1>
<p class="lead">${install.lead}</p>
</section>
<div class="systems">
${["windows", "macos", "linux"].map(system).join("\n")}
</div>
<section>
<h2>${install.after.title}</h2>
<ol class="steps">${install.after.steps.map((line) => `<li>${inline(line, language)}</li>`).join("")}</ol>
<p><a href="../guide/getting-started/">${install.after.more}</a></p>
</section>
<section>
<h2>${install.more.title}</h2>
<p>${inline(install.more.text.replace("{url}", `${REPO}/blob/main/docs/install.md`), language)}</p>
</section>`;
  const data = [
    trail(at, [
      ["Acta", ""],
      [install.nav, "install/"],
    ]),
  ];
  return frame(at, { title: install.title, description: install.description, body, data });
}

/** Served for any address, so its own are whole. In both languages, as nothing says which one is wanted. */
export function missingPage({ base }) {
  const part = (language) => {
    const { title, text, home } = TEXT[language].missing;
    return `<section lang="${language}"><h1>${title}</h1><p>${text}</p><p><a class="button" href="${base}${folder(language)}">${home}</a></p></section>`;
  };
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${TEXT.en.missing.title} | Acta</title>
${THEME}
<link rel="icon" type="image/png" href="${base}icon.png">
<link rel="stylesheet" href="${base}style.css">
</head>
<body><main class="missing">${part("en")}${part("fr")}</main></body>
</html>
`;
}
