/**
 * Reads a backup's JSON as it is decrypted. The contents of its files, in
 * base64, would not fit in one JavaScript string: each is taken out of the
 * text and decoded, and a number stands for it until the text is parsed.
 */
import { invalid } from "../error.ts";
import { MAX_FILE_BYTES } from "../store/blobs.ts";
import { type ExportFile, readDocument } from "./format.ts";

const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const MAX_CONTENT = Math.ceil(MAX_FILE_BYTES / 3) * 4;
/** Longer than any name looked for: `blobs` and `content`. */
const WORD_MAX = 8;

export class DocumentScanner {
  readonly #text: Buffer[] = [];
  readonly #contents: Buffer[] = [];
  /** The pieces of the content being read, between its quotes. */
  #content: Buffer[] | null = null;
  #contentSize = 0;
  #inString = false;
  #escaped = false;
  /** The start of the last string. */
  #word = "";
  #depth = 0;
  /** The name whose value is being read in the document itself, and in an item of one of its lists. */
  #list = "";
  #field = "";

  push(chunk: Buffer): void {
    /** Where the text not kept yet starts. */
    let start = 0;
    let at = 0;
    while (at < chunk.length) {
      if (this.#content) {
        const end = chunk.indexOf(QUOTE, at);
        this.#take(chunk.subarray(at, end < 0 ? chunk.length : end));
        if (end < 0) return;
        this.#endContent();
        at = start = end + 1;
        continue;
      }
      const byte = chunk[at] as number;
      if (this.#inString) this.#stringByte(byte);
      else if (byte === QUOTE && this.#depth === 3 && this.#list === "blobs" && this.#field === "content") {
        this.#text.push(chunk.subarray(start, at));
        this.#content = [];
        this.#contentSize = 0;
      } else this.#structure(byte);
      at++;
    }
    if (!this.#content) this.#text.push(chunk.subarray(start));
  }

  #stringByte(byte: number): void {
    if (this.#escaped) this.#escaped = false;
    else if (byte === BACKSLASH) this.#escaped = true;
    else if (byte === QUOTE) {
      this.#inString = false;
      return;
    }
    if (this.#word.length < WORD_MAX) this.#word += String.fromCharCode(byte);
  }

  #structure(byte: number): void {
    switch (String.fromCharCode(byte)) {
      case '"':
        this.#inString = true;
        this.#word = "";
        break;
      case "{":
      case "[":
        this.#depth++;
        this.#name("");
        break;
      case "}":
      case "]":
        this.#depth--;
        break;
      case ":":
        this.#name(this.#word);
        break;
      case ",":
        this.#name("");
        break;
    }
  }

  #name(name: string): void {
    if (this.#depth === 1) this.#list = name;
    if (this.#depth === 3) this.#field = name;
  }

  #take(bytes: Buffer): void {
    this.#contentSize += bytes.length;
    if (this.#contentSize > MAX_CONTENT) throw invalid("a file in the backup is over the limit of 25 MB");
    this.#content?.push(bytes);
  }

  #endContent(): void {
    const text = Buffer.concat(this.#content ?? []).toString("latin1");
    this.#content = null;
    this.#text.push(Buffer.from(String(this.#contents.length)));
    // What is not base64 is skipped: the content then fails its hash.
    this.#contents.push(Buffer.from(text, "base64"));
  }

  /** Checked field by field (`readDocument`). */
  document(): ExportFile {
    let parsed: unknown;
    try {
      parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(this.#text)));
    } catch {
      throw invalid("this is not an Acta backup");
    }
    const { blobs } = (parsed ?? {}) as { blobs?: unknown };
    for (const blob of Array.isArray(blobs) ? blobs : []) {
      if (typeof blob?.content === "number") blob.content = this.#contents[blob.content] ?? null;
    }
    return readDocument(parsed);
  }
}
