/**
 * The client's document as a PDF, printed by Chromium from a page made in
 * memory: no script, no network, nothing on the disk but the file asked for.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { BrowserWindow, session } from "electron";
import type { ClientDoc } from "../../shared/client-doc.ts";
import { docPage, PAGE_MARGIN_MM } from "../../shared/client-doc-html.ts";

const ORIGIN = "acta://doc";
const CSP = "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'";
const FACES = [
  { file: /^Inter-Regular-.*\.woff2$/, family: "Inter", weight: 400, style: "normal" },
  { file: /^Inter-Medium-.*\.woff2$/, family: "Inter", weight: 500, style: "normal" },
  { file: /^Inter-SemiBold-.*\.woff2$/, family: "Inter", weight: 600, style: "normal" },
  { file: /^Inter-Italic-.*\.woff2$/, family: "Inter", weight: 400, style: "italic" },
  { file: /^Inter-SemiBoldItalic-.*\.woff2$/, family: "Inter", weight: 600, style: "italic" },
  { file: /^JetBrainsMonoNL-Regular-.*\.ttf$/, family: "JetBrains Mono NL", weight: 400, style: "normal" },
];

let turn: Promise<unknown> = Promise.resolve();
/** One at a time: they share a session. */
export function clientPdf(doc: ClientDoc, assets: string): Promise<Buffer> {
  const made = turn.then(() => print(doc, assets));
  turn = made.catch(() => {});
  return made;
}

/** `assets`: where the page's fonts are. Without them, the system's. */
async function print(doc: ClientDoc, assets: string): Promise<Buffer> {
  const there = await fs.readdir(assets).catch((): string[] => []);
  const faces = FACES.flatMap(({ file, ...face }) =>
    there.filter((name) => file.test(name)).map((name) => ({ name, ...face })),
  );
  const fonts = faces.map(
    ({ name, family, weight, style }) =>
      `@font-face{font-family:"${family}";font-weight:${weight};font-style:${style};src:url("${ORIGIN}/${name}")}`,
  );
  const html = docPage(doc, fonts.join(""));

  // Kept in memory, apart from the app's own.
  const apart = session.fromPartition("client-doc");
  // Without the empty list Chromium fetches a dictionary from Google.
  apart.setSpellCheckerLanguages([]);
  if (apart.protocol.isProtocolHandled("acta")) apart.protocol.unhandle("acta");
  apart.protocol.handle("acta", async ({ url }) => {
    const headers = { "content-security-policy": CSP, "x-content-type-options": "nosniff" };
    if (url === `${ORIGIN}/`) return new Response(html, { headers: { ...headers, "content-type": "text/html" } });
    const face = faces.find(({ name }) => url === `${ORIGIN}/${name}`);
    if (!face) return new Response(null, { status: 404 });
    return new Response(new Uint8Array(await fs.readFile(path.join(assets, face.name))), { headers });
  });
  const window = new BrowserWindow({
    show: false,
    webPreferences: {
      ...{ sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false, spellcheck: false },
      session: apart,
    },
  });
  try {
    await window.loadURL(`${ORIGIN}/`);
    const margin = PAGE_MARGIN_MM / 25.4;
    return await window.webContents.printToPDF({
      pageSize: "A4",
      printBackground: true,
      generateTaggedPDF: true,
      generateDocumentOutline: true,
      margins: { top: margin, bottom: margin, left: margin, right: margin },
      displayHeaderFooter: true,
      headerTemplate: "<span></span>",
      footerTemplate: `<div style="width:100%;padding:0 ${PAGE_MARGIN_MM}mm;text-align:right;color:#5e6470;font:11px sans-serif"><span class="pageNumber"></span></div>`,
    });
  } finally {
    window.destroy();
    apart.protocol.unhandle("acta");
  }
}
