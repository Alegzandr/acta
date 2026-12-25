/** The Files tree of one folder: read from the disk, kept while Acta runs. */
import { useEffect, useRef, useState } from "react";
import type { Marks } from "../../core/on-disk.ts";
import { useApp } from "../context.ts";
import { call } from "../data.ts";
import { useLive } from "./live.ts";
import { perFolder } from "./state.ts";
import { type Dir, type Dirs, openDirs, parentOf } from "./tree.ts";

export interface Tree {
  dirs: Dirs;
  open: ReadonlySet<string>;
  /** The path of the row the keys start from. */
  cursor: string | null;
  /** Null outside a repository. */
  marks: Marks | null;
  /** The folder itself could not be read: the system's code. */
  problem: string | null;
}

const FOLDERS_MS = 2_000;
const MARKS_MS = 5_000;
const LOADING_MS = 400;

const treeOf = perFolder<Tree>(() => ({ dirs: new Map(), open: new Set(), cursor: null, marks: null, problem: null }));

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
  useEffect(() => void read(), [folder, ignored]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: as above
  useEffect(() => void readMarks(), [folder]);
  useLive(FOLDERS_MS, read);
  useLive(MARKS_MS, readMarks);

  return {
    tree,
    select: (cursor: string | null) => set({ cursor }),
    toggle(path: string) {
      const { dirs } = kept.get();
      const open = new Set(kept.get().open);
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
      set({
        open: new Set(),
        dirs: new Map([...dirs].filter(([path]) => path === "")),
        cursor: cursor && (cursor.split("/")[0] ?? null),
      });
    },
    refresh: () => Promise.all([read(), readMarks()]),
    /** Opens the folders above it and puts the cursor on it. */
    reveal(path: string) {
      const open = new Set(kept.get().open);
      for (let up = parentOf(path); up; up = parentOf(up)) open.add(up);
      set({ open, cursor: path });
      void read();
    },
  };
}
