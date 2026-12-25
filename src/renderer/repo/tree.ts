/** The Files tree as rows: what was read of each folder, and which are open. */
import type { FileEntry } from "../../core/files/tree.ts";
import type { Marks } from "../../core/on-disk.ts";

/** What stands in a folder's place while its entries are not known. */
export type Missing = "loading" | "failed" | "outside";
export type Dir = { stamp: string; entries: FileEntry[] } | { missing: Missing };
/** By path in the linked folder: "" is the folder itself. */
export type Dirs = ReadonlyMap<string, Dir>;

export interface TreeRow {
  path: string;
  depth: number;
  /** Absent for the line that says what is in a folder's place. */
  entry?: FileEntry;
  open?: boolean;
  note?: Missing | "empty";
}

export const inside = (parent: string, name: string) => (parent ? `${parent}/${name}` : name);
export const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
export const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** No recursion: a folder nests without limit. */
export function visibleRows(dirs: Dirs, open: ReadonlySet<string>): TreeRow[] {
  const rows: TreeRow[] = [];
  const stack = [{ path: "", depth: 0, next: 0 }];
  for (let at = stack.at(-1); at; at = stack.at(-1)) {
    const { path, depth } = at;
    const dir = dirs.get(path);
    const entries = dir && "entries" in dir ? dir.entries : [];
    if (at.next === 0 && path && dir && entries.length === 0) {
      rows.push({ path: `${path}/`, depth, note: "missing" in dir ? dir.missing : "empty" });
    }
    const entry = entries[at.next++];
    if (!entry) {
      stack.pop();
      continue;
    }
    const child = inside(path, entry.name);
    const isOpen = entry.kind === "dir" ? open.has(child) : undefined;
    rows.push({ path: child, depth, entry, ...(isOpen !== undefined && { open: isOpen }) });
    if (isOpen) stack.push({ path: child, depth: depth + 1, next: 0 });
  }
  return rows;
}

const natural = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const byKindAndName = (a: FileEntry, b: FileEntry) =>
  a.kind === b.kind ? natural.compare(a.name, b.name) || (a.name < b.name ? -1 : 1) : a.kind === "dir" ? -1 : 1;

/**
 * The folder as only its changed files: those deleted too, and a whole new
 * folder as one row, which opens on what is read of it.
 */
export function changedDirs(marks: Marks, read: Dirs): { dirs: Dirs; folders: string[]; added: string[] } {
  const entries = new Map<string, FileEntry[]>([["", []]]);
  const added: string[] = [];
  for (const [path, { isDir }] of Object.entries(marks)) {
    if (isDir) added.push(path);
    let entry: FileEntry = { name: nameOf(path), kind: isDir ? "dir" : "file" };
    // Up to the first folder that is there already.
    for (let up = parentOf(path); ; up = parentOf(up)) {
      const known = entries.get(up);
      if (known) {
        known.push(entry);
        break;
      }
      entries.set(up, [entry]);
      entry = { name: nameOf(up), kind: "dir" };
    }
  }
  const dirs = new Map<string, Dir>();
  for (const [path, list] of entries) dirs.set(path, { stamp: "", entries: list.sort(byKindAndName) });
  for (const [path, dir] of read) if (isUnder(path, added)) dirs.set(path, dir);
  return { dirs, folders: [...entries.keys()].filter(Boolean), added };
}

/** One of `folders`, or in one. */
export const isUnder = (path: string, folders: string[]) =>
  folders.some((folder) => path === folder || path.startsWith(`${folder}/`));

/** The folders whose entries are on screen, a closed one's children not. */
export function openDirs(dirs: Dirs, open: ReadonlySet<string>): string[] {
  return ["", ...visibleRows(dirs, open).flatMap((row) => (row.open ? row.path : []))];
}

/**
 * The file a text names, by its path in the folder; null when it leads out of
 * it, to the web, or to an alternate stream of Windows. `base`: the directory
 * the text itself is in.
 */
export function namedPath(folder: string, base: string, named: string): string | null {
  const plain = named.trim().split(/[#?]/)[0] ?? "";
  if (!plain || plain.includes("://")) return null;
  const root = folder.replace(/[\\/]+$/, "");
  const absolute = /^([\\/]|[a-z]:[\\/])/i.test(plain);
  if (absolute && !(plain.startsWith(root) && /^[\\/]/.test(plain.slice(root.length)))) return null;
  const parts = absolute ? [] : base.split("/").filter(Boolean);
  for (const part of (absolute ? plain.slice(root.length) : plain).split(/[\\/]/)) {
    if (part.includes(":")) return null;
    if (part === "..") {
      if (parts.pop() === undefined) return null;
    } else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/") || null;
}
