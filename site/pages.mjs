/** The pages, as functions from texts to HTML. Every address in them is relative: they work under any folder. */
import { codeBlock, escaped, keys, render } from "./markdown.mjs";
import { BRIEFING, COMMANDS, FILES, GROUPS, REPO, TEXT } from "./text.mjs";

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

/** Before the first paint: the theme chosen with the button, else the system's. */
const THEME = `<script>try{document.documentElement.className="js",document.documentElement.dataset.theme=localStorage.theme||""}catch{}</script>`;

function frame(at, { title, description, body, data = [], image, kind = "website", home: first = false }) {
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
<meta property="og:locale" content="${language === "fr" ? "fr_FR" : "en_US"}">
<meta property="og:locale:alternate" content="${language === "fr" ? "en_US" : "fr_FR"}">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#f7f8fa" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#0b0b0d" media="(prefers-color-scheme: dark)">
<link rel="icon" type="image/png" href="${root}icon.png">
<link rel="apple-touch-icon" href="${root}icon.png">
<link rel="preload" href="${root}fonts/SchibstedGrotesk.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${root}style.css">${first ? `\n<link rel="stylesheet" href="${root}home.css">` : ""}
${THEME}
<script type="module" src="${root}site.js"></script>
${data.map(json).join("\n")}
</head>
<body>
<a class="skip" href="#content">${text.skip}</a>
<header class="top">
<a class="brand" href="${home}"><img src="${root}icon.png" width="28" height="28" alt="">Acta</a>
<nav aria-label="${text.nav.label}">
${["features", "claude", "films", "privacy", "faq"].map((id) => `<a class="part" href="${first ? "" : home}#${id}">${text.nav[id]}</a>`).join("\n")}
<a href="${home}guide/"${here("guide/")}>${text.nav.guide}</a>
</nav>
<div class="end">
<a class="quiet-link" href="${root}${folder(there)}${path}" hreflang="${there}" lang="${there}" aria-label="${text.nav.language}">${there.toUpperCase()}</a>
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
<a href="${root}${folder(there)}${path}" hreflang="${there}" lang="${there}">${text.nav.language}</a></p>
</footer>
</body>
</html>
`;
}

const clock = (seconds) => `PT${Math.floor(seconds / 60) ? `${Math.floor(seconds / 60)}M` : ""}${seconds % 60}S`;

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
  words.push(`data-film="${file}"`, ...(shown.light ? ["data-light"] : []));
  return `<figure class="film" ${words.join(" ")}${tour ? " data-tour" : ""}>
<video controls${tour ? " loop" : ""} muted playsinline preload="none" width="1440" height="1004" poster="${file}.webp" aria-label="${escaped(`${text.film.of} : ${label}`.replace(" :", at.language === "fr" ? " :" : ":"))}">
<source src="${file}.mp4" type="video/mp4">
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
      transcript: films[name].captions.join(". "),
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

const points = (items) =>
  `<ul class="points">${items.map(([name, about]) => `<li><h3>${escaped(name)}</h3><p>${escaped(about)}</p></li>`).join("")}</ul>`;

/** The films of the chapters: one player, and a list that says what each one shows. */
function shelf(at) {
  const { text, chapters, films } = at;
  const { root } = links(at);
  const filmed = Object.values(GROUPS)
    .flat()
    .map((id) => chapters.find((one) => one.id === id))
    .filter(({ id }) => films[id]);
  const [first] = filmed.filter(({ id }) => id === "claude-code");
  if (!first) return "";
  const line = ({ id, title }) => {
    const { name, seconds, light, captions } = films[id];
    const more = `data-film="${root}media/${name}"${light ? " data-light" : ""} data-steps="${escaped(JSON.stringify(captions))}"`;
    return `<li><a href="guide/${id}/" ${more}${id === first.id ? ' aria-current="true"' : ""}><span>${escaped(title)}</span><span class="time">${seconds} s</span></a></li>`;
  };
  return `<div class="shelf">
<div>${film(at, first.id, { label: first.title })}
<p class="chapter"><a href="guide/${first.id}/">${text.home.films.more}</a></p></div>
<ol>${filmed.map(line).join("\n")}</ol>
</div>`;
}

export function homePage(at) {
  const { text, language, base, pieces, icon } = at;
  const { home } = text;
  const { depth } = home;
  const command = (label, value) => `<div><h3>${label}</h3>${codeBlock(value, text.copy)}</div>`;
  const install = `<a class="button primary big" href="install/">${home.install}${icon("arrow")}</a>`;
  const part = (name, id, piece) => `<article class="part-${name}">
<div class="say"><h3>${escaped(depth[name][0])}</h3><p>${escaped(depth[name][1])}</p>
<p><a href="guide/${id}/">${depth.more}<span class="unseen"> ${escaped(at.chapters.find((one) => one.id === id).title)}</span></a></p></div>
${pieces[piece]}
</article>`;
  const body = `<section class="hero">
<svg class="orbit" viewBox="0 0 1320 420" aria-hidden="true"><g transform="rotate(-7 660 210)"><ellipse cx="660" cy="210" rx="620" ry="150"/><circle r="7"/></g></svg>
<h1>${home.h1}</h1>
<p class="lead">${home.lead}</p>
<p class="actions">${install} <a class="button big" href="#features">${home.see}</a></p>
<p class="quiet">${home.facts}</p>
<div class="stage">${film(at, "tour", { label: home.tour, tour: true })}</div>
<p class="quiet honest">${text.film.honest}</p>
</section>

<section id="features" class="list">
<div class="say">
<h2>${home.list.title}</h2>
<p class="lead">${home.list.lead}</p>
${points(home.list.points)}
</div>
${pieces.week}
</section>

<section id="claude">
<h2>${home.claude.title}</h2>
<p class="lead">${home.claude.lead}</p>
<div class="scene">${pieces.session}</div>
${points(home.claude.points)}
<details class="briefing"><summary>${home.claude.briefing}</summary>
<p>${home.claude.briefingAbout}</p>
<div class="wrapped" lang="en">${codeBlock(BRIEFING)}</div>
</details>
</section>

<section class="note">
<div class="say"><h2>${home.note.title}</h2>
<p class="lead">${home.note.lead}</p></div>
${pieces.note}
</section>

<section>
<h2>${depth.title}</h2>
<p class="lead">${depth.lead}</p>
<div class="depth">
${part("people", "people", "people")}
${part("knowledge", "knowledge", "knowledge")}
${part("meeting", "transcripts-and-voice", "meeting")}
${part("report", "data", "report")}
</div>
</section>

<section id="films">
<h2>${home.films.title}</h2>
<p class="lead">${home.films.lead}</p>
${shelf(at)}
</section>

<section id="privacy" class="privacy">
<span class="lock">${icon("lock")}</span>
<h2>${home.privacy.title}</h2>
<p class="lead">${home.privacy.lead}</p>
${points(home.privacy.items)}
<p class="after"><a href="guide/privacy/">${home.privacy.more}</a></p>
</section>

<section>
<h2>${home.spec.title}</h2>
<dl class="spec">
${home.spec.items.map(([name, about]) => `<div><dt>${escaped(name)}</dt><dd>${escaped(about)}</dd></div>`).join("\n")}
</dl>
</section>

<section id="faq" class="faq">
<h2>${home.faq.title}</h2>
<div>
${home.faq.items.map(([ask, answer]) => `<details><summary><h3>${escaped(ask)}</h3></summary><p>${escaped(answer)}</p></details>`).join("\n")}
</div>
</section>

<section class="last">
<img src="${links(at).root}icon.png" width="64" height="64" alt="" loading="lazy">
<h2>${home.last.title}</h2>
<p class="lead">${home.last.lead}</p>
<div class="commands">
${command("Windows, PowerShell", COMMANDS.windows)}
${command("macOS, Linux", COMMANDS.unix)}
</div>
<p class="actions">${install}</p>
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
<input type="search" aria-label="${text.guide.search}" placeholder="${text.guide.search}" autocomplete="off" spellcheck="false">
<p class="quiet" role="status"></p>
<ol></ol>
</search>`;

const grouped = (at, line) =>
  Object.entries(GROUPS).map(([group, ids]) => [
    at.text.guide.groups[group],
    ids.map((id) => line(at.chapters.find((one) => one.id === id))).join("\n"),
  ]);

export function guidePage(at) {
  const { text, language } = at;
  const { root } = links(at);
  const groups = grouped(
    at,
    ({ id, title, summary }) => `<li><a href="${id}/">${escaped(title)}</a><p>${escaped(summary)}</p></li>`,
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
  return frame(at, { title: text.guide.heading, description: text.guide.description, body, data });
}

export function chapterPage(at) {
  const { text, chapters, chapter } = at;
  const { root, home } = links(at);
  const order = Object.values(GROUPS).flat();
  const n = order.indexOf(chapter.id);
  const [group] = Object.entries(GROUPS).find(([, ids]) => ids.includes(chapter.id));
  const step = (id, name, rel) =>
    id
      ? `<a rel="${rel}" href="../${id}/"><span>${name}</span>${escaped(chapters.find((one) => one.id === id).title)}</a>`
      : "<span></span>";
  const sections = chapter.headings.filter(({ depth }) => depth === 2);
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
<article class="prose">
<p class="crumbs"><a href="${home}guide/">${text.guide.title}</a><span>${text.guide.groups[group]}</span></p>
<h1>${escaped(chapter.title)}</h1>
${film(at, chapter.id, { label: chapter.title })}
${chapter.html}
<nav class="around" aria-label="${text.guide.chapters}">${step(order[n - 1], text.guide.previous, "prev")}${step(order[n + 1], text.guide.next, "next")}</nav>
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
    ...(filmData(at, chapter.id, `${chapter.title}, ${text.guide.suffix}`, chapter.summary) ?? []),
  ];
  return frame(at, {
    ...{ title: `${chapter.title} | ${text.guide.suffix}`, description: chapter.summary },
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
${codeBlock(id === "windows" ? COMMANDS.windows : COMMANDS.unix, text.copy)}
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
<title>${TEXT.en.missing.title}, Acta</title>
<link rel="icon" type="image/png" href="${base}icon.png">
<link rel="stylesheet" href="${base}style.css">
</head>
<body><main class="missing">${part("en")}${part("fr")}</main></body>
</html>
`;
}
