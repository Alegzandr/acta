/** The Files tree of one folder: read from the disk, kept while Acta runs. */
import { useEffect, useMemo, useRef, useState } from "react";
import type { Marks } from "../../core/on-disk.ts";
import { useApp } from "../context.ts";
import { call } from "../data.ts";
import { useLive } from "./live.ts";
import { perFolder } from "./state.ts";
import { changedDirs, type Dir, type Dirs, isUnder, openDirs, parentOf } from "./tree.ts";

export interface Tree {
  dirs: Dirs;
  open: ReadonlySet<string>;
  /** The path of the row the keys start from. */
  cursor: string | null;
  /** Null outside a repository. */
  marks: Marks | null;
  /** The folder itself could not be read: the system's code. */
  problem: string | null;
  /** Only what git says changed, all of it open but for `folded`. */
  changedOnly: boolean;
  folded: ReadonlySet<string>;
  /** Counts the files shown here from elsewhere. */
  revealed: number;
  /** The last of them that took the keyboard. */
  reached: number;
}

const FOLDERS_MS = 2_000;
const MARKS_MS = 5_000;
const LOADING_MS = 400;

const treeOf = perFolder<Tree>(() => ({
  ...{ dirs: new Map(), open: new Set(), cursor: null, marks: null, problem: null },
  ...{ changedOnly: false, folded: new Set(), revealed: 0, reached: 0 },
}));

const withParents = (open: ReadonlySet<string>, path: string) => {
  const all = new Set(open);
  for (let up = parentOf(path); up; up = parentOf(up)) all.add(up);
  return all;
};

/** Opens the folders above a file and puts the cursor on it: "Reveal in Files". */
export function reveal(folder: number, path: string): void {
  const kept = treeOf(folder);
  const now = kept.get();
  kept.set({
    ...now,
    ...{ open: withParents(now.open, path), cursor: path, changedOnly: false, revealed: now.revealed + 1 },
  });
}

export function useTree(folder: number) {
  const ignored = useApp().preferences.filesIgnored;
  const kept = treeOf(folder);
  const tree = kept.use();
  const set = (change: Partial<Tree>) => kept.set({ ...kept.get(), ...change });
  const [reading] = useState(() => ({ busy: false, again: false }));
  const wanted = useRef(ignored);
  wanted.current = ignored;

  /** Reads what is open, and what that opens in turn. One reading at a time, so that an old one never wins. */
  async function read(): Promise<void> {
    if (reading.busy) {
      reading.again = true;
      return;
    }
    reading.busy = true;
    const slow = window.setTimeout(() => {
      const { dirs, open } = kept.get();
      const waiting = openDirs(dirs, open).filter((path) => path && !dirs.has(path));
      if (waiting.length > 0) {
        set({ dirs: new Map([...dirs, ...waiting.map((path): [string, Dir] => [path, { missing: "loading" }])]) });
      }
    }, LOADING_MS);
    try {
      const done = new Set<string>();
      do {
        reading.again = false;
        for (;;) {
          const { dirs, open } = kept.get();
          const paths = openDirs(dirs, open).filter((path) => !done.has(path));
          if (paths.length === 0) break;
          const showIgnored = wanted.current;
          const result = await call("files.list", {
            folder,
            ignored: showIgnored,
            dirs: paths.map((path) => {
              const dir = dirs.get(path);
              return dir && "stamp" in dir ? { path, stamp: dir.stamp } : { path };
            }),
          });
          if (!("ok" in result)) break;
          for (const path of paths) done.add(path);
          const next = new Map(kept.get().dirs);
          let changed = false;
          let { problem } = kept.get();
          for (const [i, listing] of result.ok.entries()) {
            const path = paths[i] ?? "";
            const failed = "problem" in listing;
            if (path === "") problem = failed ? listing.problem : null;
            const before = next.get(path);
            if (failed) {
              const missing = listing.problem === "outside" ? "outside" : "failed";
              if (before && "missing" in before && before.missing === missing) continue;
              next.set(path, { missing });
            } else if (listing.entries) next.set(path, { stamp: listing.stamp, entries: listing.entries });
            else continue;
            changed = true;
          }
          if (changed || problem !== kept.get().problem) set({ dirs: next, problem });
        }
        done.clear();
      } while (reading.again);
    } finally {
      window.clearTimeout(slow);
      reading.busy = false;
    }
  }

  async function readMarks(): Promise<void> {
    const result = await call("git.marks", { folder });
    // Git was slow or busy: what it said before stands.
    if (!("ok" in result)) return;
    const marks = result.ok;
    if (JSON.stringify(marks) !== JSON.stringify(kept.get().marks)) set({ marks });
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: read again when these change
  useEffect(() => void read(), [folder, ignored, tree.revealed]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: as above
  useEffect(() => void readMarks(), [folder]);
  useLive(FOLDERS_MS, read);
  useLive(MARKS_MS, readMarks);

  const { dirs, open, marks, folded } = tree;
  const changedOnly = tree.changedOnly && marks !== null;
  /** What is drawn: all of the folder, or what changed in it. */
  const shown = useMemo(() => {
    if (!changedOnly || !marks) return { dirs, open, added: [], folders: [] };
    const changed = changedDirs(marks, dirs);
    const opened = [...open].filter((path) => isUnder(path, changed.added));
    return { ...changed, open: new Set([...changed.folders.filter((path) => !folded.has(path)), ...opened]) };
  }, [changedOnly, marks, folded, dirs, open]);

  return {
    tree,
    shown,
    changedOnly,
    setChangedOnly(changedOnly: boolean) {
      set({ changedOnly, folded: new Set() });
      void readMarks();
    },
    select: (cursor: string | null) => set({ cursor }),
    toggle(path: string) {
      const { dirs } = kept.get();
      if (changedOnly && !isUnder(path, shown.added)) {
        const folded = new Set(kept.get().folded);
        if (!folded.delete(path)) folded.add(path);
        return set({ folded, cursor: path });
      }
      // A new folder shown alone is read through those above it.
      const open = new Set(changedOnly ? withParents(kept.get().open, path) : kept.get().open);
      if (!open.delete(path)) open.add(path);
      // What a closed one held is let go, and one that failed is tried again.
      const before = dirs.get(path);
      const stale = !open.has(path) || (before && "missing" in before);
      const others = [...dirs].filter(([known]) => known !== path && !known.startsWith(`${path}/`));
      set({ open, cursor: path, dirs: stale ? new Map(others) : dirs });
      if (open.has(path)) void read();
    },
    retry(path: string) {
      set({ dirs: new Map([...kept.get().dirs].filter(([known]) => known !== path)) });
      void read();
    },
    collapse() {
      const { cursor, dirs } = kept.get();
      if (changedOnly) return set({ folded: new Set(shown.folders), cursor: cursor && (cursor.split("/")[0] ?? null) });
      set({
        open: new Set(),
        dirs: new Map([...dirs].filter(([path]) => path === "")),
        cursor: cursor && (cursor.split("/")[0] ?? null),
      });
    },
    refresh: () => Promise.all([read(), readMarks()]),
    reached: () => set({ reached: kept.get().revealed }),
    reveal: (path: string) => reveal(folder, path),
  };
}
