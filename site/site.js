/** The few things a page cannot do alone. Without this file, every page still reads and every film still plays. */
const french = document.documentElement.lang === "fr";
const agent = navigator.userAgent;
const system = /Windows/.test(agent)
  ? "windows"
  : /Mac OS X/.test(agent)
    ? "macos"
    : /Linux/.test(agent)
      ? "linux"
      : "";

if (system === "macos") for (const key of document.querySelectorAll("[data-mod]")) key.textContent = "Cmd";

// The system of this computer comes first.
const own = document.querySelector(`.systems > #${system || "none"}`);
if (own && !/Android|iPhone|iPad/.test(agent) && !location.hash) own.parentElement.prepend(own);

for (const button of document.querySelectorAll("[data-copy]")) {
  const label = button.textContent;
  button.hidden = !navigator.clipboard;
  button.addEventListener("click", async () => {
    await navigator.clipboard.writeText(button.parentElement.querySelector("code").textContent);
    button.textContent = french ? "Copié" : "Copied";
    setTimeout(() => (button.textContent = label), 1_500);
  });
}

// The theme: the system's, until the button chooses the other one.
const root = document.documentElement;
const night = matchMedia("(prefers-color-scheme: dark)");
const theme = () => root.dataset.theme || (night.matches ? "dark" : "light");
const themed = () => {
  for (const button of document.querySelectorAll(".theme")) button.dataset.now = theme();
  for (const video of document.querySelectorAll("video")) dress(video);
};
/** A film in the theme of the page, where there is one. */
function dress(video) {
  const { film, light } = video.closest(".film").dataset;
  const name = light !== undefined && theme() === "light" ? `${film}-light` : film;
  if (video.dataset.name === name) return;
  const first = !video.dataset.name && name === film;
  video.dataset.name = name;
  if (first) return;
  const { currentTime, paused } = video;
  video.poster = `${name}.webp`;
  video.src = `${name}.mp4`;
  if (currentTime) video.currentTime = currentTime;
  if (!paused) video.play().catch(() => {});
}
for (const button of document.querySelectorAll(".theme")) {
  button.hidden = false;
  button.addEventListener("click", () => {
    const next = theme() === "dark" ? "light" : "dark";
    root.dataset.theme = next;
    try {
      localStorage.theme = next;
    } catch {}
    themed();
  });
}
night.addEventListener("change", themed);
themed();

const icon = (paths) => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  for (const d of paths) {
    const path = document.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
};
const PLAY = ["M6 4.5v15l13-7.5z"];
const PAUSE = ["M8 5v14", "M16 5v14"];
const WHOLE = [
  "M8 3H5a2 2 0 0 0-2 2v3",
  "M21 8V5a2 2 0 0 0-2-2h-3",
  "M3 16v3a2 2 0 0 0 2 2h3",
  "M16 21h3a2 2 0 0 0 2-2v-3",
];

for (const figure of document.querySelectorAll(".film")) {
  const video = figure.querySelector("video");
  const says = figure.dataset;
  const button = (paths, label) => {
    const made = Object.assign(document.createElement("button"), { type: "button" });
    made.setAttribute("aria-label", label);
    made.append(icon(paths));
    return made;
  };
  const play = button(PLAY, says.play);
  const big = button(PLAY, says.play);
  big.className = "big";
  // The small one says the same to a screen reader and to the keyboard.
  big.tabIndex = -1;
  big.setAttribute("aria-hidden", "true");
  const seek = Object.assign(document.createElement("input"), { type: "range", min: 0, max: 1, step: 0.001, value: 0 });
  seek.setAttribute("aria-label", says.seek);
  const whole = button(WHOLE, says.whole);
  const bar = Object.assign(document.createElement("div"), { className: "bar" });
  bar.append(play, seek);
  if (document.fullscreenEnabled) bar.append(whole);
  const frame = Object.assign(document.createElement("div"), { className: "frame" });
  video.before(frame);
  frame.append(video, big);
  frame.after(bar);
  video.controls = false;

  const toggle = () => (video.paused ? video.play().catch(() => {}) : video.pause());
  play.addEventListener("click", toggle);
  big.addEventListener("click", toggle);
  video.addEventListener("click", toggle);
  whole.addEventListener("click", () => video.requestFullscreen());
  document.addEventListener("fullscreenchange", () => {
    video.controls = document.fullscreenElement === video;
  });
  seek.addEventListener("input", () => {
    if (video.duration) video.currentTime = seek.value * video.duration;
    else video.load();
  });
  const show = () => {
    const at = video.duration ? video.currentTime / video.duration : 0;
    seek.value = at;
    seek.style.setProperty("--at", `${at * 100}%`);
    if (!video.paused) requestAnimationFrame(show);
  };
  const turned = () => {
    const { paused } = video;
    play.replaceChildren(icon(paused ? PLAY : PAUSE));
    play.setAttribute("aria-label", paused ? says.play : says.pause);
    figure.toggleAttribute("data-playing", !paused);
    show();
  };
  for (const event of ["play", "pause", "ended"]) video.addEventListener(event, turned);
  video.addEventListener("seeked", show);
}

// The first film starts alone once it is seen, silent as they all are, and stops when it is not.
const tour = document.querySelector("[data-tour] video");
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches || navigator.connection?.saveData;
if (tour && !calm) {
  let mine = true;
  new IntersectionObserver(
    ([{ isIntersecting }]) => {
      if (isIntersecting && mine && !tour.ended) tour.play().catch(() => {});
      else if (!isIntersecting && !tour.paused) tour.pause();
    },
    { threshold: 0.5 },
  ).observe(tour);
  // Stopped by hand, it stays so.
  tour.addEventListener("pause", () => {
    const { top, bottom } = tour.getBoundingClientRect();
    if (top < innerHeight / 2 && bottom > innerHeight / 2) mine = false;
  });
}

// The films of the chapters share one player.
const shelf = document.querySelector(".shelf");
if (shelf) {
  const figure = shelf.querySelector(".film");
  const video = figure.querySelector("video");
  const list = shelf.querySelector(":scope > ol");
  list.addEventListener("click", (event) => {
    const link = event.target.closest("a");
    if (!link || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    list.querySelector("[aria-current]")?.removeAttribute("aria-current");
    link.setAttribute("aria-current", "true");
    const { film, light, steps } = link.dataset;
    figure.dataset.film = film;
    if (light === undefined) delete figure.dataset.light;
    else figure.dataset.light = "";
    video.pause();
    video.currentTime = 0;
    dress(video);
    video.setAttribute("aria-label", link.firstElementChild.textContent);
    figure
      .querySelector("details ol")
      .replaceChildren(
        ...JSON.parse(steps).map((textContent) => Object.assign(document.createElement("li"), { textContent })),
      );
    shelf.querySelector(".chapter a").href = link.href;
    video.play().catch(() => {});
    const { top } = figure.getBoundingClientRect();
    if (top < 0) figure.scrollIntoView({ block: "center" });
  });
}

// The pieces of the app move while they are seen.
const seen = new IntersectionObserver(
  (all) => {
    for (const { target, isIntersecting } of all) target.toggleAttribute("data-seen", isIntersecting);
  },
  { threshold: 0.3 },
);
for (const piece of document.querySelectorAll("[data-clock]")) seen.observe(piece);

// Where one is in the chapter.
const marks = new Map(
  [...document.querySelectorAll(".sections a")].map((link) => [decodeURIComponent(link.hash.slice(1)), link]),
);
if (marks.size) {
  const titles = [...marks.keys()].map((id) => document.getElementById(id));
  const mark = () => {
    const now = titles.findLast((title) => title.getBoundingClientRect().top < innerHeight / 3);
    for (const [id, link] of marks) link.toggleAttribute("aria-current", id === now?.id);
  };
  new IntersectionObserver(mark, { rootMargin: "0px 0px -66% 0px" }).observe(titles[0]);
  addEventListener("scroll", mark, { passive: true });
  mark();
}

if (innerWidth <= 860) document.querySelector(".reader aside details")?.removeAttribute("open");

// The search of the guide: all of it fits in one small file, read at the first letter.
const plain = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replaceAll("’", "'");
const box = document.querySelector(".search");
if (box) {
  box.hidden = false;
  const [input, status, list] = ["input", "[role=status]", "ol"].map((name) => box.querySelector(name));
  const guide = box.closest("[data-guide]").dataset.guide;
  let entries = null;
  const load = () => {
    entries ??= fetch(box.dataset.index)
      .then((answer) => answer.json())
      .then((all) => all.map((one) => ({ one, title: plain(`${one[1]} ${one[2]}`), text: plain(one[3]) })));
    return entries;
  };
  input.addEventListener("focus", load);
  input.addEventListener("input", async () => {
    const asked = input.value;
    const words = plain(asked).split(/\s+/).filter(Boolean);
    const all = await load();
    if (input.value !== asked) return;
    const found = all
      .map((entry) => {
        let score = 0;
        for (const word of words) {
          const inTitle = entry.title.includes(word);
          if (!inTitle && !entry.text.includes(word)) return { score: 0 };
          score += inTitle ? 5 : 1;
        }
        return { score, entry };
      })
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score);
    const { none, result, results } = box.dataset;
    const count = found.length;
    status.textContent = !words.length ? "" : count === 0 ? none : count === 1 ? result : results.replace("{n}", count);
    list.replaceChildren(
      ...found.slice(0, 8).map(({ entry: { one, text } }) => {
        const [to, chapter, section, whole] = one;
        const link = Object.assign(document.createElement("a"), { href: guide + to });
        const title = Object.assign(document.createElement("strong"), { textContent: section || chapter });
        const about = document.createElement("span");
        const at = text.indexOf(words[0]);
        // The plain text may be shorter than the real one: near enough for an extract.
        const from = Math.max(0, whole.lastIndexOf(" ", Math.max(0, at - 30)));
        const extract = whole.slice(from, from + 110).trim();
        about.textContent = `${section ? `${chapter}. ` : ""}${from > 0 ? "…" : ""}${extract}${from + 110 < whole.length ? "…" : ""}`;
        link.append(title, about);
        const item = document.createElement("li");
        item.append(link);
        return item;
      }),
    );
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") list.querySelector("a")?.click();
    if (event.key === "Escape") {
      input.value = "";
      input.dispatchEvent(new Event("input"));
    }
  });
}
