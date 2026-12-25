/**
 * The plaintext file hooks look at first (ADR 0005, 0008): salted hashes of
 * the attached folders, never their paths. A hook runs at every session start
 * of every repository: a miss here ends it before the key store and the
 * database are touched. Whoever changes the folders rewrites it.
 *
 * One item a line: the header, the salt (16 random bytes in hex), then for
 * each folder the first 16 bytes of SHA-256 over the salt and its path.
 */
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { normalize } from "./folder-path.ts";
import { createPrivateDir, writeNewPrivateFile } from "./fsutil.ts";
import type { Os } from "./paths.ts";

export const LINK_INDEX_FILE = "linked-folders";
const HEADER = "acta-linked-folders 1";

function hash(salt: Buffer, os: Os, folder: string): string {
  const text = normalize(os, folder);
  return createHash("sha256")
    .update(salt)
    .update(os === "linux" ? text : text.toLowerCase())
    .digest("hex")
    .slice(0, 32);
}

/**
 * `dir` and everything above it, split the way `os` does. Each ancestor comes
 * with and without its trailing separator, which matters for roots.
 */
export function ancestors(os: Os, dir: string): string[] {
  const found = [dir];
  for (let i = dir.length - 1; i >= 0; i--) {
    if (dir[i] === "/" || (os === "windows" && dir[i] === "\\")) {
      found.push(dir.slice(0, i + 1));
      if (i > 0) found.push(dir.slice(0, i));
    }
  }
  return found.filter(Boolean);
}

export class LinkIndex {
  readonly #salt: Buffer;
  readonly #hashes: ReadonlySet<string>;

  constructor(salt: Buffer, hashes: Iterable<string>) {
    this.#salt = salt;
    this.#hashes = new Set(hashes);
  }

  get empty(): boolean {
    return this.#hashes.size === 0;
  }

  get salt(): Buffer {
    return this.#salt;
  }

  /** Whether one of `dirs` (stored forms) is an attached folder or lies in one. */
  matches(os: Os, dirs: readonly string[]): boolean {
    return dirs.some((dir) => ancestors(os, dir).some((a) => this.#hashes.has(hash(this.#salt, os, a))));
  }
}

function readText(dataDir: string): string | null {
  try {
    return fs.readFileSync(path.join(dataDir, LINK_INDEX_FILE), "utf8");
  } catch {
    return null;
  }
}

/** Null when there is none, or when it is not one of ours. */
export function readLinkIndex(dataDir: string): LinkIndex | null {
  const [header, salt, ...hashes] = (readText(dataDir) ?? "").split("\n").map((line) => line.trim());
  if (header !== HEADER || !salt || !/^[0-9a-f]{32}$/i.test(salt)) return null;
  return new LinkIndex(Buffer.from(salt, "hex"), hashes.filter(Boolean));
}

/** Rewrites the file for `folders` (stored forms) when it changes, under the same salt. */
export function writeLinkIndex(dataDir: string, os: Os, folders: readonly string[]): void {
  const salt = readLinkIndex(dataDir)?.salt ?? randomBytes(16);
  const hashes = [...new Set(folders.map((folder) => hash(salt, os, folder)))].sort();
  const text = `${[HEADER, salt.toString("hex"), ...hashes].join("\n")}\n`;
  if (readText(dataDir) === text) return;
  createPrivateDir(dataDir);
  const file = path.join(dataDir, LINK_INDEX_FILE);
  const temporary = `${file}.tmp-${process.pid}`;
  fs.rmSync(temporary, { force: true });
  writeNewPrivateFile(temporary, text);
  fs.renameSync(temporary, file);
}
