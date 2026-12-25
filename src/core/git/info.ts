/**
 * What git's own files say, without running git (ADR 0005 and 0011): the
 * worktree a directory is in, the checkout all worktrees share, the current
 * branch and the default one.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { leadsHere } from "../files/links.ts";

export interface GitInfo {
  /** Root of the worktree. */
  root: string;
  /** Root of the main checkout: `root` itself outside linked worktrees, null for a bare or unusual layout. */
  mainRoot: string | null;
  /** The worktree's own git directory. */
  gitDir: string;
  /** The one all worktrees share. */
  commonDir: string;
  /** Null when detached, or not known. */
  branch: string | null;
  /** False when HEAD cannot be read, or in a reftable repository, whose HEAD names `.invalid`. */
  headKnown: boolean;
  /** What `origin/HEAD` names, else `main`, else `master`. */
  defaultBranch: string | null;
  /** The branch the current one merges from, short form. */
  upstreamBranch: string | null;
}

export const isLinkedWorktree = (info: GitInfo) => info.mainRoot !== info.root;
export const onDefaultBranch = (info: GitInfo) => info.branch !== null && info.branch === info.defaultBranch;

const read = (file: string): Promise<string | null> => fs.readFile(file, "utf8").catch(() => null);

/** Null for a path on another computer: on Windows, looking is enough to send it the user's credentials. */
async function resolve(base: string, target: string): Promise<string | null> {
  const joined = path.resolve(base, target);
  if (!(await leadsHere(joined))) return null;
  return fs.realpath(joined).catch(() => joined);
}

/** The worktree that holds `dir`, if any. */
export async function inspect(dir: string): Promise<GitInfo | null> {
  for (let root = path.resolve(dir); ; root = path.dirname(root)) {
    const dot = path.join(root, ".git");
    let stat = await fs.lstat(dot).catch(() => null);
    if (stat?.isSymbolicLink()) stat = (await leadsHere(dot)) ? await fs.stat(dot).catch(() => null) : null;
    if (stat) return inspectRoot(root, dot, stat.isDirectory());
    if (path.dirname(root) === root) return null;
  }
}

async function inspectRoot(root: string, dot: string, isDirectory: boolean): Promise<GitInfo | null> {
  let gitDir = dot;
  let commonDir = dot;
  if (!isDirectory) {
    const target = (await read(dot))?.match(/^gitdir:(.*)/)?.[1]?.trim();
    if (!target) return null;
    const own = await resolve(root, target);
    if (!own) return null;
    const shared = (await read(path.join(own, "commondir")))?.trim();
    const common = shared ? await resolve(own, shared) : own;
    if (!common) return null;
    gitDir = own;
    commonDir = common;
  }
  const head = (await read(path.join(gitDir, "HEAD")))?.trim() ?? "";
  const named = head.match(/^ref: refs\/heads\/(.*)/)?.[1];
  const headKnown = head !== "" && named !== ".invalid";
  const branch = (headKnown && named) || null;
  return {
    root,
    mainRoot: path.basename(commonDir) === ".git" ? path.dirname(commonDir) : null,
    gitDir,
    commonDir,
    branch,
    headKnown,
    defaultBranch: await defaultBranch(commonDir),
    upstreamBranch: branch && (await upstream(commonDir, branch)),
  };
}

async function defaultBranch(commonDir: string): Promise<string | null> {
  const origin = await read(path.join(commonDir, "refs", "remotes", "origin", "HEAD"));
  const named = origin?.trim().match(/^ref: refs\/remotes\/origin\/(.+)/)?.[1];
  if (named) return named;
  for (const branch of ["main", "master"]) if (await branchOid(commonDir, branch)) return branch;
  return null;
}

/** `branch.<name>.merge` in the repository's config. */
async function upstream(commonDir: string, branch: string): Promise<string | null> {
  let inside = false;
  let found: string | null = null;
  for (const line of (await read(path.join(commonDir, "config")))?.split("\n") ?? []) {
    const text = line.trim();
    if (text.startsWith("[")) inside = text === `[branch "${branch}"]`;
    const value = inside && text.match(/^merge\s*=\s*(.*)$/i)?.[1];
    if (value) found = value.replace(/^"|"$/g, "").replace(/^refs\/heads\//, "");
  }
  return found;
}

/** The commit a local branch points at, loose or packed. */
export async function branchOid(commonDir: string, name: string): Promise<string | null> {
  const ref = `refs/heads/${name}`;
  const loose = (await read(path.join(commonDir, ...ref.split("/"))))?.trim();
  if (loose) return loose;
  for (const line of (await read(path.join(commonDir, "packed-refs")))?.split("\n") ?? []) {
    const [oid, packed] = line.split(" ");
    if (oid && packed?.trim() === ref) return oid;
  }
  return null;
}

/** The commit HEAD names; null before the first one. */
export async function headOid({ gitDir, commonDir }: GitInfo): Promise<string | null> {
  const head = (await read(path.join(gitDir, "HEAD")))?.trim() ?? "";
  const branch = head.match(/^ref: refs\/heads\/(.*)/)?.[1];
  if (branch) return branchOid(commonDir, branch);
  return head.length >= 40 ? head : null;
}
