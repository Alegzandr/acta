/**
 * Live working folders (ADR 0008, "Live files"): whether each attached folder
 * is still there, and where one went that was renamed or moved, when its
 * identity proves it is the same.
 *
 * Nothing keeps a handle on a user's folder: on Windows an open directory, a
 * watched one included, stops the user from renaming what is above it. So
 * presence is asked for, never watched. Everything is asynchronous: a network
 * drive that does not answer must not freeze the window.
 *
 * The identity is the volume and the file number, with the creation time
 * where the file system keeps one, which guards against a number used again. A
 * move to another volume changes it and is never followed.
 */
import fs from "node:fs";
import path from "node:path";
import { canonical } from "./folder-path.ts";

/** How deep below each place it looks the search goes. */
const SEARCH_DEPTH = 3;
/** Directories one pass may list, for all its searches: a missing folder beside a huge tree stays cheap. */
export const SEARCH_BUDGET = 4_000;
/** A missing folder is looked for again when the window gets the focus, at most this often. */
const SEARCH_AGAIN_MS = 60_000;
/** Matched, but never entered. */
const SKIPPED = new Set(["node_modules", "target", ".git"]);
/** A folder in one of these was deleted, not moved. */
const TRASH = new Set(["$recycle.bin", "recycler", "system volume information", ".trash", ".trashes"]);

export function inTrash(folder: string): boolean {
  const parts = folder.split(path.sep);
  return parts.some(
    (part, i) =>
      TRASH.has(part.toLowerCase()) ||
      part.startsWith(".Trash-") ||
      (part === ".local" && parts[i + 1] === "share" && parts[i + 2] === "Trash"),
  );
}

export interface Identity {
  volume: bigint;
  file: bigint;
  /** Creation time in nanoseconds, when the file system keeps one. */
  born: bigint | null;
}

/** `v1:<volume>:<file>:<born or ->`, the first two in hexadecimal. */
export const encodeIdentity = ({ volume, file, born }: Identity) =>
  `v1:${volume.toString(16)}:${file.toString(16)}:${born ?? "-"}`;

export function decodeIdentity(text: string): Identity | null {
  const m = /^v1:([0-9a-f]+):([0-9a-f]+):(-|\d+)$/.exec(text);
  if (!m) return null;
  return { volume: BigInt(`0x${m[1]}`), file: BigInt(`0x${m[2]}`), born: m[3] === "-" ? null : BigInt(m[3] as string) };
}

export const sameIdentity = (a: Identity, b: Identity) =>
  a.volume === b.volume && a.file === b.file && (a.born === null || b.born === null || a.born === b.born);

function identityOf(stat: fs.BigIntStats): Identity | null {
  if (!stat.isDirectory() || stat.ino === 0n) return null;
  return { volume: stat.dev, file: stat.ino, born: stat.birthtimeNs > 0n ? stat.birthtimeNs : null };
}

/** Null when it is not a folder, or its file system numbers nothing. */
export async function readIdentity(folder: string): Promise<Identity | null> {
  return fs.promises.stat(folder, { bigint: true }).then(identityOf, () => null);
}

export function readIdentitySync(folder: string): Identity | null {
  const stat = fs.statSync(folder, { bigint: true, throwIfNoEntry: false });
  return stat ? identityOf(stat) : null;
}

export const isFolder = (folder: string): Promise<boolean> =>
  fs.promises.stat(folder).then(
    (stat) => stat.isDirectory(),
    () => false,
  );

/** The directories a pass may still list, shared by its searches. */
export interface Budget {
  left: number;
}

/**
 * Where the folder that was at `old` is: looked for below the nearest folder
 * above it that still exists, then below the one above that. Null when none or
 * several have the identity.
 */
export async function findMoved(old: string, identity: Identity, budget: Budget): Promise<string | null> {
  let base = path.dirname(old);
  while (!(await isFolder(base))) {
    const above = path.dirname(base);
    if (above === base) return null;
    base = above;
  }
  if (inTrash(base)) return null;
  const found = await search(base, null, identity, budget);
  const above = path.dirname(base);
  if (found.length === 0 && above !== base) found.push(...(await search(above, base, identity, budget)));
  return found.length === 1 ? (found[0] as string) : null;
}

async function search(root: string, skip: string | null, identity: Identity, budget: Budget): Promise<string[]> {
  const found: string[] = [];
  const queue = [{ dir: root, depth: 1 }];
  for (const { dir, depth } of queue) {
    if (budget.left === 0 || found.length > 1) break;
    budget.left--;
    const listed = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
    // Links and junctions are not directories here: a stored path is a resolved one.
    const folders = listed.filter((entry) => entry.isDirectory()).map((entry) => path.join(dir, entry.name));
    for (const folder of folders) {
      if (folder === skip || inTrash(folder)) continue;
      const its = await readIdentity(folder);
      if (its && sameIdentity(its, identity)) found.push(folder);
      if (depth < SEARCH_DEPTH && !SKIPPED.has(path.basename(folder))) queue.push({ dir: folder, depth: depth + 1 });
    }
  }
  return found;
}

/** An attached folder, with its stored path and identity. */
export interface KnownFolder {
  id: number;
  path: string;
  identity: string | null;
}

/** An identity read from the folder at `path`. */
export interface Learned {
  id: number;
  path: string;
  identity: string;
}

/** A folder found under another path. */
export interface Followed {
  id: number;
  from: string;
  to: string;
  identity: string;
}

export interface Pass {
  /** A folder appeared or went missing since the last pass. */
  changed: boolean;
  learned: Learned[];
  followed: Followed[];
}

/** Asks after the attached folders, again and again. The store writes what a pass found (`applyFolderPass`). */
export class FolderMonitor {
  #present = new Map<number, boolean>();
  /** Missing folders already looked for, by id and path, and when. */
  readonly #searched = new Map<string, number>();
  /** Folders whose file system numbers nothing. */
  readonly #unstable = new Set<string>();
  /** Searches made. */
  searches = 0;

  /**
   * A quick pass asks whether each folder is there, and reads the identity of
   * those that have none. A `thorough` one, when the window gets the focus,
   * reads every identity again and looks again for what is missing.
   */
  async pass(folders: readonly KnownFolder[], thorough: boolean, now = Date.now()): Promise<Pass> {
    const pass: Pass = { changed: false, learned: [], followed: [] };
    const budget = { left: SEARCH_BUDGET };
    const present = new Map<number, boolean>();
    for (const folder of folders) {
      const { id } = folder;
      const key = `${id}:${folder.path}`;
      const here = await isFolder(folder.path);
      present.set(id, here);
      if ((this.#present.get(id) ?? here) !== here) pass.changed = true;
      if (here) {
        this.#searched.delete(key);
        if (thorough || (folder.identity === null && !this.#unstable.has(key))) await this.#learn(folder, key, pass);
        continue;
      }
      const identity = folder.identity === null ? null : decodeIdentity(folder.identity);
      const searched = this.#searched.get(key);
      if (!identity || (searched !== undefined && (!thorough || now - searched < SEARCH_AGAIN_MS))) continue;
      this.searches++;
      const to = await findMoved(folder.path, identity, budget);
      // Also when it is found: a follow the store refuses is not searched again on every pass.
      this.#searched.set(key, now);
      if (to === null) continue;
      try {
        pass.followed.push({ id, from: folder.path, to: canonical(to), identity: encodeIdentity(identity) });
      } catch {
        // Moved again since it was found: the next pass looks for it.
        this.#searched.delete(key);
      }
    }
    if (this.#present.size > 0 && this.#present.size !== present.size) pass.changed = true;
    this.#present = present;
    return pass;
  }

  async #learn(folder: KnownFolder, key: string, pass: Pass): Promise<void> {
    const read = await readIdentity(folder.path);
    if (!read) {
      this.#unstable.add(key);
      return;
    }
    this.#unstable.delete(key);
    const identity = encodeIdentity(read);
    if (identity !== folder.identity) pass.learned.push({ id: folder.id, path: folder.path, identity });
  }
}
