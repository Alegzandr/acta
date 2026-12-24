/** What the disk and git say about the folders a page sees (docs/design/components-folders.md 5). */
import fs from "node:fs/promises";
import { planFolders } from "./claude/launch.ts";
import { type StatusSummary, statusSummary } from "./git/actions.ts";
import { type GitInfo, inspect, isLinkedWorktree } from "./git/info.ts";
import { type Folder, type Owner, ownerId } from "./model.ts";
import { allFolders, alsoAttached, movable, visibleFolders } from "./store/folders.ts";
import { epic, project, topic } from "./store/records.ts";
import type { Store } from "./store/store.ts";

export interface FolderGit extends Pick<StatusSummary, "branch" | "head" | "upstream" | "behind" | "changed"> {
  worktree: boolean;
  defaultBranch: string | null;
}

export interface FolderDisk {
  id: number;
  /** Not a folder of this computer. */
  missing: boolean;
  /** Null outside a repository. */
  git: FolderGit | null;
  /** An inherited folder left out of the sessions: another checkout of the active one's repository. */
  otherCheckout: boolean;
  /** The other topics, or epics, that have it too. */
  also: Owner[];
}

const isFolder = (path: string) =>
  fs.stat(path).then(
    (stat) => stat.isDirectory(),
    () => false,
  );

/** Without git, or when it takes too long, what its files say is enough. */
async function gitOf(path: string, info: GitInfo): Promise<FolderGit> {
  const { defaultBranch, branch } = info;
  const own = { worktree: isLinkedWorktree(info), defaultBranch };
  const quiet = { branch, head: null, upstream: info.upstreamBranch !== null, behind: 0, changed: 0 };
  const { head, upstream, behind, changed, ...now } = await statusSummary(path).catch(() => quiet);
  return { ...own, head, upstream, behind, changed, branch: now.branch };
}

export async function foldersOnDisk(store: Store, { owner }: { owner: Owner }): Promise<FolderDisk[]> {
  const seen = visibleFolders(store, owner);
  const own = ownerId(owner);
  const plan = await planFolders(
    seen.map(({ folder, origin, active }) => ({ path: folder.path, own: ownerId(origin) === own, active })),
  );
  return Promise.all(
    seen.map(async ({ folder }): Promise<FolderDisk> => {
      const missing = !(await isFolder(folder.path));
      const info = missing ? null : await inspect(folder.path).catch(() => null);
      return {
        ...{ id: folder.id, missing, otherCheckout: plan.otherCheckouts.includes(folder.path) },
        git: info && (await gitOf(folder.path, info)),
        also: alsoAttached(store, folder),
      };
    }),
  );
}

/** The first `count` parts of a path, with its own separators. */
const firstParts = (path: string, count: number) =>
  path
    .split(/(?<=[\\/])/)
    .slice(0, count)
    .join("")
    .replace(/[\\/]$/, "");

/** `/work/acta` found at `/home/dev/acta`: what changed is `/work`, now `/home/dev`. Null when nothing is left of one. */
export function changedRoot(old: string, now: string): { from: string; to: string } | null {
  const [a, b] = [old.split(/[\\/]/), now.split(/[\\/]/)] as const;
  let common = 0;
  while (
    common < Math.min(a.length, b.length) - 1 &&
    a.at(-1 - common)?.toLowerCase() === b.at(-1 - common)?.toLowerCase()
  ) {
    common++;
  }
  const from = firstParts(old, a.length - common);
  const to = firstParts(now, b.length - common);
  return from && to && from !== to ? { from, to } : null;
}

/** Other folders that are not found, and are where the same change says. */
export function sameMove(store: Store, { old, now }: { old: string; now: string }) {
  const root = changedRoot(old, now);
  return root && { ...root, folders: movable(store, root) };
}

export interface LostFolder {
  folder: Folder;
  /** Of the page that it is attached to. */
  title: string;
}

/** Those of every project that are not on this computer. */
export async function lostFolders(store: Store): Promise<LostFolder[]> {
  const all = allFolders(store);
  const here = await Promise.all(all.map(({ path }) => isFolder(path)));
  return all.filter((_, i) => !here[i]).map((folder) => ({ folder, title: titleOf(store, folder.owner) }));
}
const titleOf = (store: Store, { level, id }: Owner): string => RECORDS[level](store, id).title;
const RECORDS = { project, epic, topic };
