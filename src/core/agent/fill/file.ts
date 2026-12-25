/**
 * `doc ... · file <path>` (ADR 0020, 2): Acta reads the body itself, so the
 * path must not be a way around Claude Code's own limits. The checks run on
 * what is read: the file is opened, never through a link, then checked on the
 * open handle and read from it only. A refusal names the rule, never the
 * content.
 */
import fs from "node:fs";
import path from "node:path";
import { invalid } from "../../error.ts";
import { currentOs } from "../../paths.ts";
import { length } from "../../text.ts";
import { LIMIT } from "../render.ts";
import { type DenyRules, refusalText } from "./deny.ts";
import { suspiciousLines } from "./secrets.ts";

/** A file accepted and read. */
export interface Body {
  text: string;
  /** The file itself, links resolved. */
  path: string;
  /** Lines that look like secrets. */
  secrets: number[];
}

export interface ReaderPlaces {
  /** The repository's root, links resolved. */
  root: string;
  /** Acta's own data, links resolved. */
  dataDir: string;
  home: string | null;
  rules: DenyRules;
}

/** At most four bytes a character, and one character more to know that it is over. */
const MOST_BYTES = LIMIT.documentWrite * 4 + 4;

const isInside = (dir: string, file: string) => {
  const from = path.relative(dir, file);
  return from !== ".." && !from.startsWith(`..${path.sep}`) && !path.isAbsolute(from);
};

function real(file: string): string | null {
  try {
    return fs.realpathSync.native(file);
  } catch {
    return null;
  }
}

/** What tells a file from any other. The volume is not read the same way everywhere on Windows. */
const identity = ({ dev, ino }: fs.BigIntStats) => (currentOs === "windows" ? `${ino}` : `${dev}:${ino}`);

export class FileReader {
  readonly #places: ReaderPlaces;
  /** The identity of every file of Acta's data, once needed; null when it cannot be told. */
  #kept: Set<string> | null | undefined;

  constructor(places: ReaderPlaces) {
    this.#places = places;
  }

  /** Reads a path, relative to the root or absolute, or says which rule it breaks. */
  read(name: string): Body {
    const asked = path.resolve(this.#places.root, name);
    const file = real(asked);
    if (file === null) throw invalid("no such file");
    this.#checkPath(asked, file);
    const { O_RDONLY, O_NOFOLLOW = 0, O_NONBLOCK = 0 } = fs.constants;
    const lstat = () => fs.lstatSync(file, { bigint: true, throwIfNoEntry: false });
    if (!lstat()?.isFile()) throw invalid("not a regular file");
    let fd: number;
    try {
      fd = fs.openSync(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    } catch {
      throw invalid("it cannot be opened");
    }
    try {
      const stat = fs.fstatSync(fd, { bigint: true });
      if (!stat.isFile()) throw invalid("not a regular file");
      // A link or a directory swapped in since the checks above would lead
      // elsewhere: the path must still lead to the file held open.
      const now = real(asked) === file ? lstat() : undefined;
      if (!now?.isFile() || identity(now) !== identity(stat)) {
        throw invalid("it changed while it was checked; try again");
      }
      if (stat.nlink !== 1n) throw invalid("it has several hard links, so it may be another file");
      if (this.#kept === undefined) this.#kept = identities(this.#places.dataDir);
      if (this.#kept === null) throw invalid("Acta's data directory cannot be checked");
      if (this.#kept.has(identity(stat))) throw invalid("it is a file of Acta's data");
      return { ...textOf(readUpTo(fd, MOST_BYTES)), path: file };
    } finally {
      fs.closeSync(fd);
    }
  }

  /** What the path alone says, before anything is opened. */
  #checkPath(asked: string, file: string): void {
    const { root, dataDir, home, rules } = this.#places;
    if (!isInside(root, file)) throw invalid("outside the repository");
    if (file === root) throw invalid("not a regular file");
    if (isInside(dataDir, file)) throw invalid("inside Acta's data directory");
    for (const name of home === null ? [] : [".ssh", ".gnupg", ".aws"]) {
      const secret = path.join(home as string, name);
      const leads = [secret, real(secret), path.join(real(home as string) ?? (home as string), name)];
      if (leads.some((dir) => dir !== null && isInside(dir, file))) throw invalid(`under ~/${name}`);
    }
    // As asked and as resolved: an innocent link and a telling name are both refused.
    for (const one of [file, asked]) {
      const rule = reserved(isInside(root, one) ? path.relative(root, one) : one);
      if (rule) throw invalid(`${rule} is never read`);
    }
    const why = rules.refusal([file, asked]);
    if (why) throw invalid(refusalText(why));
  }
}

const RESERVED_DIRS = [".git", "open", "snapshots", ".ssh", ".gnupg", ".aws"];
const RESERVED_NAMES: [RegExp, string][] = [
  [/^acta\.key$/, "acta.key"],
  [/\.db(-wal|-shm)?$/, "*.db"],
  [/^\.env(\.|$)/, ".env"],
  [/\.pem$/, "*.pem"],
  [/\.key$/, "*.key"],
  [/^id_rsa/, "id_rsa*"],
  [/^id_ed25519/, "id_ed25519*"],
];

/** What is never read, whatever the settings say. */
function reserved(file: string): string | null {
  const parts = file.toLowerCase().split(/[\\/]/).filter(Boolean);
  const name = parts.pop() ?? "";
  const dir = RESERVED_DIRS.find((d) => parts.includes(d));
  if (dir) return `${dir}/**`;
  // The stream of a file, `x.md:y`, and the last dots and spaces that Windows
  // drops, would hide the name from what follows.
  if (currentOs === "windows" && /:|[. ]$/.test(name)) return "such a name";
  return RESERVED_NAMES.find(([pattern]) => pattern.test(name))?.[1] ?? null;
}

function readUpTo(fd: number, most: number): Buffer {
  const bytes = Buffer.alloc(most);
  let size = 0;
  try {
    for (let n = -1; n !== 0 && size < most; size += n) n = fs.readSync(fd, bytes, size, most - size, null);
  } catch {
    throw invalid("it cannot be read");
  }
  return bytes.subarray(0, size);
}

function textOf(bytes: Buffer): Pick<Body, "text" | "secrets"> {
  if (bytes.includes(0)) throw invalid("not a text file");
  if (bytes.length >= MOST_BYTES) throw invalid(`longer than ${LIMIT.documentWrite} chars`);
  let whole: string;
  try {
    whole = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw invalid("not UTF-8 text");
  }
  const text = whole.trim();
  const size = length(text);
  if (size > LIMIT.documentWrite) throw invalid(`${size} chars; the limit is ${LIMIT.documentWrite}`);
  if (!text) throw invalid("it is empty");
  // Of the whole file, so that the numbers are its own.
  return { text, secrets: suspiciousLines(whole) };
}

/** Every file under `dir`; null when one of its directories cannot be read. Links in it are not followed. */
function identities(dir: string): Set<string> | null {
  const found = new Set<string>();
  const todo = [dir];
  try {
    for (const at of todo) {
      for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
        const file = path.join(at, entry.name);
        if (entry.isDirectory()) todo.push(file);
        // Gone since it was listed (a WAL): nothing to match.
        const stat = entry.isFile() && fs.lstatSync(file, { bigint: true, throwIfNoEntry: false });
        if (stat) found.add(identity(stat));
      }
    }
  } catch {
    return null;
  }
  return found;
}
