/**
 * The disk side of the Files view (docs/design/components-repo.md 5.R.3): a
 * folder's entries, and the search by name. Nothing is written, no program is
 * run, nothing stays open, and a link is never followed out of the folder.
 */
import type { Dirent } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { ActaError, invalid } from "../error.ts";
import { contains, isProbeSafe } from "../folder-path.ts";
import { inspect } from "../git/info.ts";
import { currentOs, type Os } from "../paths.ts";
import { IgnoreRules, type KnownRules } from "./ignore.ts";
import { leadsHere } from "./links.ts";

/** What the search visits and lists at most, and how long it may take. */
const SEARCH_CAP = 100_000;
const SEARCH_LIMIT = 3_000;
const MATCHES_SHOWN = 200;

/** An error of the disk without its path, which must not reach a log. */
export function diskError(error: unknown): ActaError {
  if (error instanceof ActaError) return error;
  const code = (error as NodeJS.ErrnoException | null)?.code ?? "";
  const known: Record<string, string> = {
    ENOENT: "it does not exist",
    EACCES: "access is denied",
    EPERM: "access is denied",
    ENOTDIR: "it is not a folder",
    EBUSY: "it is in use",
  };
  return new ActaError("disk", known[code] ?? `the disk said ${code || "nothing"}`, { problem: code });
}

const outside = () => new ActaError("disk", "link to outside the folder", { problem: "outside" });

/** The full path of `rel`, which is relative and written with `/`. */
export function join(folder: string, rel: string): string {
  if (typeof rel !== "string" || rel.includes("\0") || (currentOs === "windows" && /[:\\]/.test(rel))) {
    throw invalid("not a relative path");
  }
  if (!isProbeSafe(folder)) throw new ActaError("disk", "it is on another computer", { problem: "ENOENT" });
  const parts = rel.split("/").filter((part) => part && part !== ".");
  return path.join(folder, ...parts);
}

/**
 * `rel` with its links resolved. It must stay in the folder's worktree, or in
 * the folder itself outside a repository.
 */
export async function resolveInside(folder: string, rel: string): Promise<string> {
  const file = join(folder, rel);
  const root = (await inspect(folder))?.root ?? folder;
  if (!(await leadsHere(file))) throw outside();
  const [realRoot, real] = await Promise.all([fs.realpath(root), fs.realpath(file)]);
  if (contains(currentOs, realRoot, real) === null) throw outside();
  return real;
}

export interface FileEntry {
  name: string;
  kind: "dir" | "file";
  /** A link: to a folder, to a file, or to nothing. */
  link?: boolean;
  ignored?: boolean;
}

/** "file2" before "file10", whatever the case. */
const natural = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const byName = (a: string, b: string) => natural.compare(a, b) || (a < b ? -1 : 1);

async function entryOf(dir: string, entry: Dirent): Promise<FileEntry> {
  const { name } = entry;
  // A Windows junction reads as a link too.
  if (!entry.isSymbolicLink()) return { name, kind: entry.isDirectory() ? "dir" : "file" };
  const full = path.join(dir, name);
  const target = (await leadsHere(full)) ? await fs.stat(full).catch(() => null) : null;
  return { name, kind: target?.isDirectory() ? "dir" : "file", link: true };
}

/** Folders first, then files. `known`: the rules read for the folders listed with it. What git ignores is left out, or marked when `showIgnored`. */
export async function listFolder(
  folder: string,
  rel: string,
  showIgnored = false,
  known?: KnownRules,
): Promise<FileEntry[]> {
  try {
    await resolveInside(folder, rel);
    const dir = join(folder, rel);
    const [rules, found] = await Promise.all([IgnoreRules.in(dir, known), fs.readdir(dir, { withFileTypes: true })]);
    const entries: FileEntry[] = [];
    for (const dirent of found) {
      if (dirent.name === ".git") continue;
      const entry = await entryOf(dir, dirent);
      // To git a link is a file, whatever it leads to.
      const ignored = rules?.ignores(entry.name, entry.kind === "dir" && !entry.link) ?? false;
      if (!ignored) entries.push(entry);
      else if (showIgnored) entries.push({ ...entry, ignored });
    }
    return entries.sort((a, b) => (a.kind === b.kind ? byName(a.name, b.name) : a.kind === "dir" ? -1 : 1));
  } catch (error) {
    throw diskError(error);
  }
}

// ---- search by name ----

export interface Walk {
  /** Relative to the folder, with `/`. */
  files: string[];
  /** Stopped before the end. */
  capped: boolean;
}

/** Every file under the folder. Links to folders are not entered. */
export async function walk(folder: string, showIgnored = false, limit = SEARCH_LIMIT): Promise<Walk> {
  const deadline = Date.now() + limit;
  const files: string[] = [];
  let seen = 0;
  const pending: { rel: string; rules: IgnoreRules | null }[] = [
    { rel: "", rules: showIgnored ? null : await IgnoreRules.in(join(folder, "")) },
  ];
  for (let at = pending.shift(); at; at = pending.shift()) {
    const dir = join(folder, at.rel);
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    const hasFile = new Set(entries.map(({ name }) => name)).has(".gitignore");
    const parent = at.rel.slice(at.rel.lastIndexOf("/") + 1);
    // The first one is read whole already.
    const rules = at.rel && at.rules ? await at.rules.enter(dir, parent, hasFile) : at.rules;
    for (const entry of entries) {
      if (++seen > SEARCH_CAP || Date.now() >= deadline) return { files, capped: true };
      const { name } = entry;
      if (name === ".git" || rules?.ignores(name, entry.isDirectory())) continue;
      const rel = at.rel ? `${at.rel}/${name}` : name;
      if (entry.isDirectory()) pending.push({ rel, rules });
      else if (!entry.isSymbolicLink() || (await entryOf(dir, entry)).kind === "file") files.push(rel);
    }
  }
  return { files, capped: false };
}

export interface Match {
  path: string;
  /** Where the letters asked for are in the path. */
  positions: number[];
}

export interface Matches {
  /** The best ones. */
  matches: Match[];
  total: number;
  capped: boolean;
}

/** The letters in their order, whatever the case and what stands between: names first, then short paths. */
export function rank({ files, capped }: Walk, query: string, shown = MATCHES_SHOWN): Matches {
  const wanted = [...query.replace(/\s/g, "").toLowerCase()];
  if (wanted.length === 0) return { matches: [], total: 0, capped };
  const found: (Match & { inName: boolean })[] = [];
  for (const file of files) {
    const name = file.lastIndexOf("/") + 1;
    const inName = lettersIn(file, wanted, name);
    const positions = inName ?? lettersIn(file, wanted, 0);
    if (positions) found.push({ path: file, positions, inName: inName !== null });
  }
  found.sort(
    (a, b) => Number(b.inName) - Number(a.inName) || a.path.length - b.path.length || (a.path < b.path ? -1 : 1),
  );
  return {
    matches: found.slice(0, shown).map(({ path: at, positions }) => ({ path: at, positions })),
    total: found.length,
    capped,
  };
}

function lettersIn(text: string, wanted: string[], from: number): number[] | null {
  const lower = text.toLowerCase();
  // A letter whose lower case is longer would shift the positions.
  const source = lower.length === text.length ? lower : text;
  const positions: number[] = [];
  let at = from;
  for (const letter of wanted) {
    const found = source.indexOf(letter, at);
    if (found === -1) return null;
    positions.push(found);
    at = found + letter.length;
  }
  return positions;
}

/** The last walk, kept while the same folder is searched. */
let last: { key: string; walk: Promise<Walk> } | null = null;
let forget: NodeJS.Timeout | undefined;
const WALK_KEPT = 60_000;

export async function searchFiles(
  folder: string,
  query: string,
  { showIgnored = false, fresh = false } = {},
): Promise<Matches> {
  const key = JSON.stringify([folder, showIgnored]);
  if (fresh || last?.key !== key) last = { key, walk: walk(folder, showIgnored) };
  clearTimeout(forget);
  forget = setTimeout(() => {
    last = null;
  }, WALK_KEPT).unref();
  return rank(await last.walk, String(query));
}

// ---- opening in another app ----

/** Besides what PATHEXT lists: what installs, mounts, links or runs when it is opened. */
const PROGRAMS: Record<Os, Set<string>> = {
  windows: new Set(
    `msi lnk scr ps1 vbs wsf hta reg url jar cpl pif chm msp appref-ms application settingcontent-ms library-ms
    search-ms scf website xll diagcab appx msix appinstaller iso img vhd vhdx
    py pyw pyz wsc sct inf rb pl`.split(/\s+/),
  ),
  macos: new Set(
    `app command pkg terminal tool fileloc inetloc webloc ftploc jar mpkg workflow scpt prefpane dmg
    mobileconfig`.split(/\s+/),
  ),
  linux: new Set("desktop appimage jar".split(" ")),
};
const PATHEXT = ".COM;.EXE;.BAT;.CMD;.VBS;.VBE;.JS;.JSE;.WSF;.WSH;.MSC";

/** Whether opening a file of this name would run it. Acta never does that. */
export function runsAsProgram(
  name: string,
  executable = false,
  os = currentOs,
  pathext = process.env.PATHEXT || PATHEXT,
) {
  // Windows drops trailing dots and spaces.
  const clean = os === "windows" ? name.replace(/[. ]+$/, "") : name;
  const dot = clean.lastIndexOf(".");
  const extension = dot === -1 ? null : clean.slice(dot + 1).toLowerCase();
  if (executable && os !== "windows") return true;
  if (extension === null) return false;
  if (PROGRAMS[os].has(extension)) return true;
  return os === "windows" && pathext.toLowerCase().split(";").includes(`.${extension}`);
}

/** The same for a file on this computer; one that cannot be read counts as a program. */
export async function isProgram(file: string): Promise<boolean> {
  const stat = await fs.stat(file).catch(() => null);
  if (!stat) return true;
  return runsAsProgram(path.basename(file), !stat.isDirectory() && (stat.mode & 0o111) !== 0);
}
