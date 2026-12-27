/** The few things a page cannot do alone. Without this file, every page still reads and every film still plays. */
const french = document.documentElement.lang === "fr";
const agent = navigator.userAgent;
const system = /Windows/.test(agent) ? "windows" : /Mac OS X/.test(agent) ? "macos" : /Linux/.test(agent) ? "linux" : "";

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

if (innerWidth <= 860) document.querySelector(".reader aside details")?.removeAttribute("open");

// The search of the guide: all of it fits in one small file, read at the first letter.
const plain = (text) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll("’", "'");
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
