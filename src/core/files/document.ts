/** "New document from file…" (docs/design/components-knowledge.md 5): what a Markdown or text file gives. */
import fs from "node:fs/promises";
import path from "node:path";
import { isUtf8 } from "./content.ts";

/** The largest file a document is made from. */
export const DOCUMENT_MAX = 1024 * 1024;
const TITLE_MAX = 120;
const HEAD_BYTES = 8 * 1024;

/** The name of the file, for what is said of it. */
export type FromFile = { name: string } & (
  | { title: string; body: string }
  | { refused: "not_text" | "unreadable" }
  | { refused: "too_large"; size: number }
);

export async function readDocument(file: string): Promise<FromFile> {
  const { base: name, name: stem } = path.parse(file);
  try {
    // A pipe or a device would never end.
    if (!(await fs.stat(file)).isFile()) return { name, refused: "unreadable" };
    const handle = await fs.open(file, "r");
    try {
      const bytes = Buffer.alloc(DOCUMENT_MAX + 1);
      let length = 0;
      while (length < bytes.length) {
        // The start alone says whether it is text at all, whatever its size.
        const until = length < HEAD_BYTES ? HEAD_BYTES : bytes.length;
        const { bytesRead } = await handle.read(bytes, length, until - length, length);
        if (bytesRead === 0) break;
        length += bytesRead;
        if (length === HEAD_BYTES && !isText(bytes.subarray(0, length), true)) return { name, refused: "not_text" };
      }
      const read = bytes.subarray(0, length);
      if (!isText(read.subarray(0, HEAD_BYTES), length > HEAD_BYTES)) return { name, refused: "not_text" };
      if (length > DOCUMENT_MAX) return { name, refused: "too_large", size: (await handle.stat()).size };
      if (!isText(read, false)) return { name, refused: "not_text" };
      // A mark of the byte order is dropped as it is decoded.
      return { name, ...split(new TextDecoder().decode(read), stem) };
    } finally {
      await handle.close();
    }
  } catch {
    return { name, refused: "unreadable" };
  }
}

const isText = (bytes: Buffer, cut: boolean) => !bytes.includes(0) && isUtf8(bytes, cut);

/**
 * A first line that is a heading of level 1 is the title, and leaves the body
 * with the blank lines after it, as "Save as file" writes it. Without one, the
 * name of the file is the title, and the body the whole text.
 */
export function split(text: string, stem: string): { title: string; body: string } {
  const [, heading = "", rest = ""] = /^# ([^\n]*)(?:\n|$)([\s\S]*)$/.exec(text) ?? [];
  if (!heading.trim()) return { title: cut(stem), body: text };
  return { title: cut(heading), body: withoutBlankStart(rest) };
}

function withoutBlankStart(text: string): string {
  let from = 0;
  for (let end = text.indexOf("\n"); end >= 0 && !text.slice(from, end).trim(); end = text.indexOf("\n", from)) {
    from = end + 1;
  }
  const body = text.slice(from);
  return body.trim() ? body : "";
}

/** At a word, when there is one to cut at. */
export function cut(title: string): string {
  const letters = [...title.trim()];
  if (letters.length <= TITLE_MAX) return letters.join("");
  // One more: a word that ends right at the limit stays.
  const end = letters.slice(0, TITLE_MAX + 1).findLastIndex((letter) => !letter.trim());
  return letters
    .slice(0, end > 0 ? end : TITLE_MAX)
    .join("")
    .trimEnd();
}
