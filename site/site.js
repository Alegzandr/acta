/** The few things a page cannot do alone. Without this file, every page still reads and every film still plays. */
const agent = navigator.userAgent;
const system = /Windows/.test(agent)
  ? "windows"
  : /Mac OS X/.test(agent)
    ? "macos"
    : /Linux/.test(agent)
      ? "linux"
      : "";

if (system === "macos") for (const key of document.querySelectorAll("[data-mod]")) key.textContent = "Cmd";

// A section that is now in another chapter.
const moved = document.querySelector("[data-moved]");
if (moved && location.hash) {
  // The names are compared as addresses: a hash typed by hand may not decode.
  const asked = new URL(location.href).hash;
  for (const [old, to] of Object.entries(JSON.parse(moved.dataset.moved)))
    if (new URL(`#${old}`, location.href).hash === asked) location.replace(to);
}

// The system of this computer comes first.
const own = document.querySelector(`.systems > #${system || "none"}`);
if (own && !/Android|iPhone|iPad/.test(agent) && !location.hash) own.parentElement.prepend(own);

for (const button of document.querySelectorAll("[data-copy]")) {
  const label = button.title;
  let after;
  const say = (words, done) => {
    button.title = words;
    button.setAttribute("aria-label", words);
    button.toggleAttribute("data-done", done);
  };
  button.hidden = !navigator.clipboard;
  button.addEventListener("click", async () => {
    const code = button.parentElement.querySelector("code");
    try {
      await navigator.clipboard.writeText(code.textContent);
    } catch {
      // Refused by the browser: the command is selected, to copy by hand.
      return getSelection().selectAllChildren(code);
    }
    say(button.dataset.copy, true);
    clearTimeout(after);
    after = setTimeout(say, 1_500, label, false);
  });
}

// The theme: the system's, until the button chooses the other one.
const root = document.documentElement;
const night = matchMedia("(prefers-color-scheme: dark)");
const theme = () => root.dataset.theme || (night.matches ? "dark" : "light");
const themed = () => {
  for (const button of document.querySelectorAll(".theme")) button.dataset.now = theme();
  const ground = getComputedStyle(root).backgroundColor;
  for (const bar of document.querySelectorAll('[name="theme-color"]')) bar.content = ground;
  for (const video of document.querySelectorAll("video")) dress(video);
};
const phone = matchMedia("(max-width: 700px)");
/** A film in the theme of the page, where there is one. A phone gets the small version. */
function dress(video) {
  const { film, light, small } = video.closest(".film").dataset;
  const name = light !== undefined && theme() === "light" ? `${film}-light` : film;
  if (video.dataset.name === name) return;
  const first = !video.dataset.name && name === film;
  video.dataset.name = name;
  if (first) return;
  const { currentTime, paused } = video;
  video.poster = `${name}.webp`;
  video.src = `${name}${small !== undefined && phone.matches ? "-small" : ""}.mp4`;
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
// Chosen in another tab, or on a page this one comes back from: it is the same choice.
const again = () => {
  try {
    root.dataset.theme = localStorage.theme ?? "";
  } catch {}
  themed();
};
addEventListener("storage", again);
addEventListener("pageshow", (event) => event.persisted && again());

// The language: chosen at the bottom of the page, and kept for the next visit.
const languages = document.querySelector(".languages");
const world = document.querySelector(".world");
if (languages) {
  world.hidden = false;
  world.addEventListener("click", () => languages.showModal());
  languages.addEventListener("click", (event) => {
    const { target } = event;
    const chosen = target.closest("a");
    const here = chosen?.hasAttribute("aria-current");
    if (chosen) {
      try {
        localStorage.language = chosen.hreflang;
      } catch {}
      // The page one is on: nothing to load.
      if (here) event.preventDefault();
    }
    // The dialog itself is full of what it holds: only the ground behind hits it.
    if (target === languages || target.closest(".close") || here) languages.close();
  });
}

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
  const seek = Object.assign(document.createElement("input"), { type: "range", min: 0, step: 0.1 });
  // In seconds: known from the page, before the film is there.
  seek.max = says.seconds;
  seek.value = 0;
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
    video.currentTime = seek.value;
    if (!video.readyState) video.load();
    tell();
  });
  // An arrow is two seconds, not a tenth.
  seek.addEventListener("keydown", ({ key }) => {
    const way = { ArrowRight: 1.9, ArrowUp: 1.9, ArrowLeft: -1.9, ArrowDown: -1.9 }[key];
    if (way) seek.value = Number(seek.value) + way;
  });
  const tell = () => {
    seek.style.setProperty("--at", `${(seek.value / seek.max) * 100}%`);
    seek.setAttribute("aria-valuetext", `${Math.round(seek.value)} s / ${Math.round(seek.max)} s`);
  };
  const show = () => {
    seek.value = video.currentTime;
    tell();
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
  // The page only knows whole seconds.
  video.addEventListener("loadedmetadata", () => {
    seek.max = video.duration;
    tell();
  });
}

// The first film starts alone once it is seen, silent as they all are, and stops when it is not.
const tour = document.querySelector("[data-tour] video");
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches || navigator.connection?.saveData;
if (tour && !calm) {
  let mine = true;
  let leaving = false;
  new IntersectionObserver(
    ([{ isIntersecting }]) => {
      if (isIntersecting && mine && !tour.ended) tour.play().catch(() => {});
      else if (!isIntersecting && !tour.paused) {
        leaving = true;
        tour.pause();
      }
    },
    { threshold: 0.5 },
  ).observe(tour);
  // Stopped by hand, it stays so.
  tour.addEventListener("pause", () => {
    if (!leaving && !tour.ended) mine = false;
    leaving = false;
  });
}

// The planet of the first screen: three.js comes only where it will be drawn, on a graphics card and not for who saves
// data. Elsewhere the first screen keeps no room for it.
const orbit = document.querySelector("#orbit");
if (orbit) {
  const card = () => {
    const gl = document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: true });
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return Boolean(gl);
  };
  const plain = () => {
    root.dataset.plain = "";
  };
  if (navigator.connection?.saveData || !card()) plain();
  else import(new URL(orbit.dataset.src, location.href).href).catch(plain);
}

// The pieces of the app that move do so when they come in sight, once: then the page is still.
const seen = new IntersectionObserver(
  (all) => {
    for (const { target, isIntersecting } of all) {
      target.toggleAttribute("data-seen", isIntersecting);
      if (isIntersecting) for (const move of target.getAnimations({ subtree: true })) move.currentTime = 0;
    }
  },
  { threshold: 0.3 },
);
for (const piece of document.querySelectorAll('[data-clock], [data-piece="where"]')) seen.observe(piece);

// Where one is in the chapter.
const marks = new Map(
  [...document.querySelectorAll(".sections a")].map((link) => [decodeURIComponent(link.hash.slice(1)), link]),
);
if (marks.size) {
  const titles = [...marks.keys()].map((id) => document.getElementById(id));
  const mark = () => {
    const top = (title) => title.getBoundingClientRect().top;
    // The first one from the top of the page. At the bottom, titles may never get up there: the one asked for if it
    // is in sight, else the last one.
    const end = scrollY > 0 && scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
    const asked = titles.find(({ id }) => marks.get(id).hash === location.hash);
    const now = end
      ? asked && top(asked) > 0
        ? asked
        : titles.at(-1)
      : (titles.findLast((title) => top(title) < 140) ?? titles[0]);
    for (const [id, link] of marks) {
      if (id === now.id) link.setAttribute("aria-current", "true");
      else link.removeAttribute("aria-current");
    }
  };
  new IntersectionObserver(mark, { rootMargin: "0px 0px -66% 0px" }).observe(titles[0]);
  addEventListener("scroll", mark, { passive: true });
  addEventListener("hashchange", mark);
  mark();
}

if (innerWidth <= 860) document.querySelector(".reader aside details")?.removeAttribute("open");

// The search of the guide: all of it fits in one small file, read at the first letter.
const plain = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replaceAll("’", "'");
// Words are looked for from their first letter: "est" is not in "question".
const spaced = (text) => ` ${plain(text).replace(/[^\p{L}\p{N}]/gu, " ")} `;
const box = document.querySelector(".search");
if (box) {
  box.hidden = false;
  const [input, status, list] = ["input", "[role=status]", "ol"].map((name) => box.querySelector(name));
  const guide = box.closest("[data-guide]").dataset.guide;
  let entries = null;
  const load = () => {
    entries ??= fetch(box.dataset.index)
      .then((answer) => answer.json())
      .then((all) => all.map((one) => ({ one, title: spaced(`${one[1]} ${one[2]}`), text: spaced(one[3]) })))
      .catch(() => {
        // Asked again at the next letter.
        entries = null;
        return null;
      });
    return entries;
  };
  input.addEventListener("focus", load);
  input.addEventListener("input", async () => {
    const asked = input.value;
    const typed = spaced(asked).split(" ").filter(Boolean);
    // "my", "le", "de" say nothing of what is looked for, unless they are all there is.
    const long = typed.filter((word) => word.length > 2);
    const words = (long.length ? long : typed).map((word) => ` ${word}`);
    const all = await load();
    if (input.value !== asked) return;
    if (!all) {
      status.textContent = "";
      return list.replaceChildren();
    }
    const hits = words.map((word) => all.filter(({ title, text }) => title.includes(word) || text.includes(word)));
    const matching = all
      .map((entry) => {
        const has = words.map((_, at) => hits[at].includes(entry));
        // A rare word tells more than one found everywhere, a title more than a text.
        const score = words.reduce((sum, word, at) => {
          if (!has[at]) return sum;
          return sum + Math.log(1 + all.length / hits[at].length) * (entry.title.includes(word) ? 5 : 1);
        }, 0);
        return { entry, score: has.every(Boolean) ? score * 2 : score };
      })
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score);
    // A whole sentence rarely has all its words in one place: the closest answers are enough.
    const found = matching.filter(({ score }) => score >= matching[0].score / 3);
    const { none, result, results } = box.dataset;
    const count = found.length;
    status.textContent = !words.length ? "" : count === 0 ? none : count === 1 ? result : results.replace("{n}", count);
    list.replaceChildren(
      ...found.slice(0, 8).map(({ entry: { one, text } }) => {
        const [to, chapter, section, whole] = one;
        const link = Object.assign(document.createElement("a"), { href: guide + to });
        const title = Object.assign(document.createElement("strong"), { textContent: section || chapter });
        const about = document.createElement("span");
        const at = text.indexOf(words.find((word) => text.includes(word)) ?? "");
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
