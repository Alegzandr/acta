/** The pages, as functions from texts to HTML. Every address in them is relative: they work under any folder. */
import { codeBlock, escaped, keys, render } from "./markdown.mjs";
import { BRIEFING, COMMANDS, FILES, REPO, TEXT } from "./text.mjs";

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

function frame(at, { title, description, body, data = [], image, kind = "website", wide = false }) {
  const { language, text, path, base } = at;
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
<meta name="theme-color" content="#0e0f12" media="(prefers-color-scheme: dark)">
<link rel="icon" type="image/png" href="${root}icon.png">
<link rel="apple-touch-icon" href="${root}icon.png">
<link rel="preload" href="${root}fonts/Inter-Regular.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${root}style.css">
<script type="module" src="${root}site.js"></script>
${data.map(json).join("\n")}
</head>
<body${wide ? ' class="wide"' : ""}>
<a class="skip" href="#content">${text.skip}</a>
<header class="top">
<div class="in">
<a class="brand" href="${home}"><img src="${root}icon.png" width="28" height="28" alt="">Acta</a>
<nav aria-label="${text.nav.label}">
<a href="${home}guide/"${here("guide/")}>${text.nav.guide}</a>
<a href="${home}install/"${here("install/")}>${text.nav.install}</a>
<a href="${REPO}" rel="noopener">GitHub</a>
<a href="${root}${folder(there)}${path}" hreflang="${there}" lang="${there}">${text.nav.language}</a>
</nav>
</div>
</header>
<main id="content">
${body}
</main>
<footer class="bottom">
<div class="in">
<p><a href="${REPO}/blob/main/CHANGELOG.md" rel="noopener">${text.footer.changes}</a>
<a href="${REPO}/issues" rel="noopener">${text.footer.issues}</a>
<a href="${REPO}" rel="noopener">${text.nav.source}</a>
<a href="${REPO}/blob/main/LICENSE" rel="noopener">${text.footer.licence}</a></p>
<p class="quiet">${text.footer.not}</p>
</div>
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
  return `<figure class="film" ${words.join(" ")}${tour ? " data-tour" : ""}>
<video controls muted playsinline preload="none" width="1440" height="1004" poster="${file}.webp" aria-label="${escaped(`${text.film.of} : ${label}`.replace(" :", at.language === "fr" ? " :" : ":"))}">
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

export function homePage(at) {
  const { text, language, base, chapters } = at;
  const { home } = text;
  const command = (label, value) => `<div><h3>${label}</h3>${codeBlock(value, text.copy)}</div>`;
  const title = (id) => chapters.find((one) => one.id === id).title;
  const body = `<section class="first">
<h1>${home.h1}</h1>
<p class="lead">${home.lead}</p>
<p class="actions"><a class="button primary" href="install/">${home.install}</a> <a class="button" href="guide/">${home.guide}</a></p>
<p class="quiet">${home.facts}</p>
${film(at, "tour", { label: home.tour, tour: true })}
<p class="quiet note">${text.film.honest}</p>
</section>

<section>
<h2>${home.week.title}</h2>
<p class="lead">${home.week.lead}</p>
<dl class="moments">
${home.week.items.map(([when, then]) => `<div><dt>${escaped(when)}</dt><dd>${escaped(then)}</dd></div>`).join("\n")}
</dl>
</section>

<section>
<h2>${home.features.title}</h2>
${home.features.items
  .map(
    ([id, name, about]) => `<article class="feature">
<div><h3>${name}</h3><p>${escaped(about)}</p>
<p><a href="guide/${id}/">${home.features.more}<span class="unseen"> ${escaped(title(id))}</span></a></p></div>
${film(at, id, { label: name })}
</article>`,
  )
  .join("\n")}
</section>

<section>
<h2>${home.briefing.title}</h2>
<p class="lead">${home.briefing.lead}</p>
<div class="wrapped" lang="en">${codeBlock(BRIEFING)}</div>
</section>

<section>
<h2>${home.privacy.title}</h2>
<div class="three">
${home.privacy.items.map(([name, about]) => `<div class="card"><h3>${name}</h3><p>${escaped(about)}</p></div>`).join("\n")}
</div>
<p><a href="guide/privacy/">${home.privacy.more}</a></p>
</section>

<section>
<h2>${home.faq.title}</h2>
<dl class="faq">
${home.faq.items.map(([ask, answer]) => `<div><dt>${escaped(ask)}</dt><dd>${escaped(answer)}</dd></div>`).join("\n")}
</dl>
</section>

<section class="last">
<h2>${home.last.title}</h2>
<p class="lead">${home.last.lead}</p>
<div class="two">
${command("Windows, PowerShell", COMMANDS.windows)}
${command("macOS, Linux", COMMANDS.unix)}
</div>
<p class="actions"><a class="button primary" href="install/">${home.install}</a></p>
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
  return frame(at, { title: home.title, description: home.description, body, data });
}

const search = ({ text, language }, root) =>
  `<search class="search" data-index="${root}search-${language}.json" data-none="${text.guide.none}" data-result="${text.guide.result}" data-results="${text.guide.results}" hidden>
<input type="search" aria-label="${text.guide.search}" placeholder="${text.guide.search}" autocomplete="off" spellcheck="false">
<p class="quiet" role="status"></p>
<ol></ol>
</search>`;

export function guidePage(at) {
  const { text, chapters, films, language } = at;
  const { root } = links(at);
  const cards = chapters.map(
    ({ id, title, summary }) =>
      `<li class="card"><h2><a href="${id}/">${escaped(title)}</a></h2><p>${escaped(summary)}</p>${
        films[id]
          ? `<img src="${root}media/${films[id].name}.webp" width="1440" height="1004" alt="" loading="lazy">`
          : ""
      }</li>`,
  );
  const body = `<section class="first">
<h1>${text.guide.heading}</h1>
<p class="lead">${text.guide.lead} ${keys("F1", language)}.</p>
<div data-guide="./">${search(at, root)}</div>
</section>
<ol class="chapters">
${cards.join("\n")}
</ol>`;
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
  const { root } = links(at);
  const n = chapters.indexOf(chapter);
  const step = (to, name, rel) =>
    to
      ? `<a class="button" rel="${rel}" href="../${to.id}/"><span class="quiet">${name}</span> ${escaped(to.title)}</a>`
      : "<span></span>";
  const sections = chapter.headings.filter(({ depth }) => depth === 2);
  const list = chapters.map(
    ({ id, title }) =>
      `<li><a href="../${id}/"${id === chapter.id ? ' aria-current="page"' : ""}>${escaped(title)}</a></li>`,
  );
  const body = `<div class="reader" data-guide="../">
<aside>
${search(at, root)}
<nav aria-label="${text.guide.chapters}"><details open><summary>${text.guide.chapters}</summary><ol>${list.join("\n")}</ol></details></nav>
</aside>
<article class="prose">
<h1>${escaped(chapter.title)}</h1>
${film(at, chapter.id, { label: chapter.title })}
${
  sections.length > 2
    ? `<nav class="sections" aria-label="${text.guide.sections}"><h2>${text.guide.sections}</h2><ul>${sections.map(({ id, title }) => `<li><a href="#${escaped(id)}">${escaped(title)}</a></li>`).join("")}</ul></nav>`
    : ""
}
${chapter.html}
<nav class="around" aria-label="${text.guide.chapters}">${step(chapters[n - 1], text.guide.previous, "prev")}${step(chapters[n + 1], text.guide.next, "next")}</nav>
<p class="quiet"><a href="${chapter.source}" rel="noopener">${text.guide.edit}</a></p>
</article>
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
    ...{ body, data, kind: "article", wide: true },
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
  const body = `<section class="first">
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
