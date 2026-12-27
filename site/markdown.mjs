/** The Guide's Markdown as HTML. The app draws the same files its own way: `src/renderer/markdown`. */
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import { chordIn } from "../src/renderer/guide/model.ts";
import { plainText, slugger } from "../src/renderer/markdown/document.ts";

export const escaped = (text) =>
  String(text).replace(/[&<>"]/g, (sign) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[sign]);

/** As the app names them, but in letters: Ctrl becomes Cmd on a Mac, by site.js. */
const KEYS = {
  en: { Mod: "Ctrl", Escape: "Esc", Delete: "Del" },
  fr: {
    ...{ Mod: "Ctrl", Shift: "Maj", Space: "Espace", Enter: "Entrée", Escape: "Échap", Delete: "Suppr" },
    Backspace: "Retour",
  },
};
const SIGNS = { ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→" };

export const keys = (chord, language) =>
  `<span class="keys">${chord
    .split("+")
    .map((key) => `<kbd${key === "Mod" ? " data-mod" : ""}>${escaped(KEYS[language][key] ?? SIGNS[key] ?? key)}</kbd>`)
    .join("")}</span>`;

const ALERTS = {
  en: { NOTE: "Note", TIP: "Tip", IMPORTANT: "Important", WARNING: "Warning", CAUTION: "Caution" },
  fr: { NOTE: "Note", TIP: "Conseil", IMPORTANT: "Important", WARNING: "Attention", CAUTION: "Attention" },
};

export const parse = (text) =>
  fromMarkdown(text, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] }).children;

/** One text of the Guide. `href` turns a link of the file into one of the site, or refuses it. */
export function render(text, { language, href, copy }) {
  const slug = slugger();
  const headings = [];
  /** What the search reads: one piece for each heading. */
  const sections = [{ id: null, title: null, text: "" }];

  const all = (nodes) => nodes.map(html).join("");
  const cell = (tag, align) => (node) => `<${tag}${align ? ` class="${align}"` : ""}>${all(node.children)}</${tag}>`;

  function html(node) {
    switch (node.type) {
      case "text":
        return escaped(node.value);
      case "strong":
        return `<strong>${all(node.children)}</strong>`;
      case "emphasis":
        return `<em>${all(node.children)}</em>`;
      case "delete":
        return `<del>${all(node.children)}</del>`;
      case "break":
        return "<br>";
      case "inlineCode": {
        const chord = chordIn(node.value.trim());
        return chord ? keys(chord, language) : `<code>${escaped(node.value.trim())}</code>`;
      }
      case "link": {
        const to = href(node.url);
        const out = /^https:/.test(to) ? ' rel="noopener"' : "";
        return `<a href="${escaped(to)}"${out}>${all(node.children)}</a>`;
      }
      case "paragraph":
        return `<p>${all(node.children)}</p>\n`;
      case "heading": {
        const title = plainText(node);
        const id = slug(title);
        headings.push({ id, title, depth: node.depth });
        return `<h${node.depth} id="${escaped(id)}"><a class="anchor" href="#${escaped(id)}">${all(node.children)}</a></h${node.depth}>\n`;
      }
      case "list": {
        const tag = node.ordered ? "ol" : "ul";
        const items = node.children.map(({ children }) => {
          const tight = !node.spread && children.every((one) => one.type === "paragraph" || one.type === "list");
          const inner = children.map((one) => (tight && one.type === "paragraph" ? all(one.children) : html(one)));
          return `<li>${inner.join("")}</li>\n`;
        });
        return `<${tag}>\n${items.join("")}</${tag}>\n`;
      }
      case "code":
        return codeBlock(node.value, copy);
      case "blockquote": {
        const [first, ...rest] = node.children;
        const [, kind] = /^\[!([A-Z]+)\]\s*/.exec(first?.children?.[0]?.value ?? "") ?? [];
        const name = ALERTS[language][kind];
        if (!name) return `<blockquote>${all(node.children)}</blockquote>\n`;
        const start = first.children[0];
        const words = [{ ...start, value: start.value.replace(/^\[![A-Z]+\]\s*/, "") }, ...first.children.slice(1)];
        return `<aside class="alert"><p><strong>${name}</strong></p><p>${all(words)}</p>\n${all(rest)}</aside>\n`;
      }
      case "table": {
        const [head, ...rows] = node.children;
        const row = (tag) => (one) =>
          `<tr>${one.children.map((it, n) => cell(tag, node.align?.[n])(it)).join("")}</tr>\n`;
        return `<div class="table"><table>\n<thead>${row("th")(head)}</thead>\n<tbody>${rows.map(row("td")).join("")}</tbody>\n</table></div>\n`;
      }
      case "thematicBreak":
        return "<hr>\n";
      default:
        // Better a build that stops than a chapter that lost a line.
        throw new Error(`the site cannot draw this yet: ${node.type}`);
    }
  }

  const body = [];
  for (const node of parse(text)) {
    body.push(html(node));
    if (node.type === "heading") sections.push({ id: headings.at(-1).id, title: headings.at(-1).title, text: "" });
    else sections.at(-1).text += ` ${words(node)}`;
  }
  return { html: body.join(""), headings, sections };
}

/** The words of a block, apart from each other even where the page puts them in cells and items. */
function words(node) {
  if (node.type === "code") return node.value;
  if (["paragraph", "tableCell"].includes(node.type)) return plainText(node);
  return (node.children ?? []).map(words).join(" ");
}

export const codeBlock = (text, copy) =>
  `<div class="code"><pre tabindex="0"><code>${escaped(text)}</code></pre>${copy ? `<button type="button" data-copy hidden>${escaped(copy)}</button>` : ""}</div>\n`;

/** The first paragraph, cut at a sentence: what a search engine shows under the title. */
export function summary(text, max = 158) {
  const first = parse(text).find((node) => node.type === "paragraph");
  const whole = plainText(first).replace(/\s+/g, " ");
  let kept = "";
  for (const sentence of whole.split(/(?<=[.!?])\s+/)) {
    if (kept && `${kept} ${sentence}`.length > max) break;
    kept = kept ? `${kept} ${sentence}` : sentence;
  }
  return kept.length > max ? `${kept.slice(0, max - 1).replace(/\s+\S*$/, "")}…` : kept;
}
