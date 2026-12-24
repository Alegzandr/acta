/** The text of some pages of a PDF. */
import { getDocumentProxy } from "unpdf";
import { length } from "../text.ts";

export interface PdfText {
  /** Pages in the document. */
  count: number;
  /** The text of each page read, from the first one asked. */
  texts: string[];
}

/** Null when it cannot be read: damaged, or locked with a password. It stops once it has `chars` characters. */
export async function readPdf(
  bytes: Uint8Array,
  { from, to, chars }: { from: number; to: number; chars: number },
): Promise<PdfText | null> {
  try {
    // A copy: the parser takes the memory it is given.
    const document = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
    const texts: string[] = [];
    let used = 0;
    for (let page = from; page <= Math.min(to, document.numPages) && used < chars; page++) {
      const text = [...(await pageText(document, page))].slice(0, chars).join("");
      texts.push(text);
      used += length(text);
    }
    return { count: document.numPages, texts };
  } catch {
    return null;
  }
}

async function pageText(document: Awaited<ReturnType<typeof getDocumentProxy>>, page: number): Promise<string> {
  try {
    const { items } = await (await document.getPage(page)).getTextContent();
    return items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : "") : "")).join("");
  } catch {
    // The other pages still count.
    return "";
  }
}
