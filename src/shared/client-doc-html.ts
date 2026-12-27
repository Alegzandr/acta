/**
 * The client's document as HTML: what the preview shows and what the PDF is
 * printed from, so that they cannot differ. Every text is escaped. Its colours
 * are those of a sheet of paper, whatever the theme of the app.
 */
import type { Block, ClientDoc, Run } from "./client-doc.ts";

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
export const escaped = (text: string) => text.replace(/[&<>"]/g, (char) => ESCAPES[char] as string);

export const DOC_CSS = `
.doc { color: #14161a; font: 10pt/1.5 "Schibsted Grotesk", system-ui, sans-serif; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.doc * { box-sizing: border-box; margin: 0; padding: 0; }
.doc h1 { margin-bottom: 1mm; font-size: 20pt; font-weight: 600; line-height: 1.25; }
.doc h2 { margin: 8mm 0 2.5mm; font-size: 13pt; font-weight: 600; line-height: 1.3; }
.doc h3 { margin: 5mm 0 2mm; font-size: 10.5pt; font-weight: 600; }
.doc h2 + h3 { margin-top: 0; }
.doc h1, .doc h2, .doc h3 { break-after: avoid; }
.doc p { margin-bottom: 1.5mm; }
.doc p.quiet { margin-bottom: 0; color: #5e6470; }
.doc p.quiet + p:not(.quiet) { margin-top: 5mm; }
.doc .item { display: flex; gap: 2mm; }
.doc .item > span:first-child { flex: none; min-width: 3.5mm; }
.doc .item > span:last-child { min-width: 0; }
.doc .quote { padding-left: 3mm; border-left: 0.6mm solid #d3d7de; color: #5e6470; }
.doc a { color: inherit; }
.doc code, .doc pre { font-family: "JetBrains Mono NL", ui-monospace, Consolas, monospace; font-size: 0.9em; }
.doc pre { margin-bottom: 1.5mm; padding: 2mm 3mm; border-radius: 1.5mm; background: #f3f4f6; white-space: pre-wrap; }
.doc hr { margin: 3mm 0; border: 0; border-top: 1px solid #e6e8ec; }
.doc table { width: 100%; border-collapse: collapse; table-layout: fixed; }
.doc th, .doc td { padding: 1.7mm 3mm 1.7mm 0; border-bottom: 1px solid #e6e8ec; text-align: left; vertical-align: top; }
.doc th { border-color: #d3d7de; color: #5e6470; font-size: 9pt; font-weight: 500; }
.doc thead { display: table-header-group; }
.doc tr { break-inside: avoid; }
.doc td > :last-child { margin-bottom: 0; }
.doc td > table { margin: 1mm 0 2mm; }
`;

/** Paper of A4 everywhere: a client prints it, if at all. */
export const PAGE_MARGIN_MM = 20;

function run({ text, bold, italic, strike, code, href }: Run): string {
  let html = escaped(text).replaceAll("\n", "<br>");
  if (code) html = `<code>${html}</code>`;
  if (strike) html = `<s>${html}</s>`;
  if (italic) html = `<em>${html}</em>`;
  if (bold) html = `<strong>${html}</strong>`;
  return href ? `<a href="${escaped(href)}">${html}</a>` : html;
}
const runs = (all: Run[]) => all.map(run).join("");

function block(one: Block): string {
  switch (one.kind) {
    case "heading":
      return `<h${one.level}>${runs(one.runs)}</h${one.level}>`;
    case "rule":
      return "<hr>";
    case "table": {
      const total = one.widths.reduce((sum, width) => sum + width, 0);
      const columns = one.widths.map((width) => `<col style="width:${((100 * width) / total).toFixed(2)}%">`).join("");
      const head = one.head.map((cell) => `<th scope="col">${runs(cell)}</th>`).join("");
      const rows = one.rows.map((row) => `<tr>${row.map((cell) => `<td>${blocks(cell)}</td>`).join("")}</tr>`).join("");
      return `<table><colgroup>${columns}</colgroup><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`;
    }
    default: {
      const quoted = one.quote ? " quote" : "";
      const place = one.indent ? ` style="margin-left:${one.indent * 5.5}mm"` : "";
      if (one.kind === "code") return `<pre class="${quoted.trim()}"${place}>${escaped(one.text)}</pre>`;
      if (one.kind === "text") return `<p class="${one.quiet ? "quiet" : ""}${quoted}"${place}>${runs(one.runs)}</p>`;
      const mark = escaped(one.mark);
      return `<p class="item${quoted}"${place}><span>${mark}</span><span>${runs(one.runs)}</span></p>`;
    }
  }
}
const blocks = (all: Block[]): string => all.map(block).join("");

export const docBody = (doc: ClientDoc): string => `<div class="doc">${blocks(doc.blocks)}</div>`;

/** `fonts`: rules for the fonts of the page. */
export const docPage = (doc: ClientDoc, fonts: string): string =>
  `<!doctype html><html lang="${doc.language}"><meta charset="utf-8"><title>${escaped(doc.title)}</title>
<style>${fonts}${DOC_CSS}body { margin: 0; }</style>${docBody(doc)}</html>`;
