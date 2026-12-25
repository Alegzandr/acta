/**
 * What the user does with git from a folder's row (ADR 0011, addenda of
 * 2026-11-21): see where the branch stands, fetch, pull, switch, create. Never
 * for Claude Code. Nothing here stashes, forces or edits the config.
 *
 * The repository's hooks do not run. Its filters do when files are written
 * (`pull`, `switch`), as a repository encrypted by git-crypt would otherwise be
 * checked out unreadable, and so does its ssh command.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { inspect } from "./info.ts";
import { refOf } from "./log.ts";
import { classify, GitError, output, programsOff, type Run, readText, text } from "./run.ts";

const STATUS_LIMIT = 2_000;
const NETWORK_LIMIT = 60_000;
/** `tree`: git stopped halfway through writing files leaves them so, and its lock. Only what hangs for good is. */
export const LIMITS = { local: 10_000, tree: 30 * 60_000 };
/** The guard asks from inside a hook. */
const ALIAS_LIMIT = 2_000;

/** The folder's own worktree, whatever the config says (`core.worktree`). */
async function here(dir: string): Promise<NodeJS.ProcessEnv> {
  const info = await inspect(dir);
  if (!info) throw new GitError("not_a_repository");
  return { GIT_WORK_TREE: info.root };
}

const local = async (dir: string, ...args: string[]) =>
  readText(dir, args, { limit: LIMITS.local, env: await here(dir) });

/** What writes: the repository's filters run, no hook does. */
async function write(dir: string, args: string[], options: Run): Promise<void> {
  const env = { ...(await here(dir)), ...(await programsOff(dir, { limit: LIMITS.local }, false)) };
  await text(dir, args, { ...options, env });
}

export interface StatusSummary {
  /** Null when detached. */
  branch: string | null;
  /** The current commit, 7 digits; null before the first one. */
  head: string | null;
  upstream: boolean;
  /** Against the upstream as of the last fetch. */
  ahead: number;
  behind: number;
  /** Files staged, not staged, in conflict or untracked. */
  changed: number;
}

export async function statusSummary(dir: string): Promise<StatusSummary> {
  const env = { ...(await here(dir)), ...(await programsOff(dir, { limit: STATUS_LIMIT })) };
  const args = ["status", "--ignore-submodules=dirty", "--porcelain=v2", "--branch"];
  return parseSummary(await readText(dir, args, { limit: STATUS_LIMIT, env }));
}

export function parseSummary(out: string): StatusSummary {
  const lines = out.split("\n").filter(Boolean);
  const header = (name: string) => {
    const start = `# branch.${name} `;
    return lines.find((line) => line.startsWith(start))?.slice(start.length);
  };
  const oid = header("oid");
  const branch = header("head");
  const [, ahead = 0, behind = 0] = header("ab")?.match(/\+(\d+) -(\d+)/) ?? [];
  return {
    branch: branch && branch !== "(detached)" ? branch : null,
    head: oid && oid !== "(initial)" ? oid.slice(0, 7) : null,
    upstream: header("upstream") !== undefined,
    ahead: Number(ahead),
    behind: Number(behind),
    changed: lines.filter((line) => !line.startsWith("#")).length,
  };
}

/** Of the current branch's remote; `statusSummary` then tells how far behind it is. */
export async function fetch(dir: string): Promise<void> {
  await write(dir, ["fetch", "--quiet"], { limit: NETWORK_LIMIT });
}

/**
 * Fast-forwards the current branch to its upstream, or stops with nothing
 * changed. Returns the commits gained. Not `git pull`: only the network half
 * may be stopped by a limit.
 */
export async function pull(dir: string): Promise<number> {
  const before = await statusSummary(dir);
  if (!before.branch) throw new GitError("detached");
  if (!before.upstream) throw new GitError("no_upstream");
  const old = (await local(dir, "rev-parse", "HEAD")).trim();
  await fetch(dir);
  // With nothing to merge, `merge` says that all is up to date.
  const fetched = await fs.readFile(path.join((await inspect(dir))?.gitDir ?? dir, "FETCH_HEAD"), "utf8");
  if (!/^\w+\t\t/m.test(fetched)) throw new GitError("other", "from the remote, but no such ref was fetched.");
  await write(dir, ["merge", "--ff-only", "--quiet", "FETCH_HEAD"], { limit: LIMITS.tree });
  return Number(await local(dir, "rev-list", "--count", `${old}..HEAD`));
}

export interface Branches {
  /** Null when detached. */
  current: string | null;
  local: string[];
  /** Those with no local branch of their name: `origin/feature`. */
  remote: string[];
}

export async function branches(dir: string): Promise<Branches> {
  return parseBranches(await local(dir, "for-each-ref", "--format=%(HEAD) %(refname)", "refs/heads", "refs/remotes"));
}

export function parseBranches(out: string): Branches {
  const found: Branches = { current: null, local: [], remote: [] };
  for (const line of out.split("\n")) {
    const ref = refOf(line.slice(2));
    if (ref?.kind === "branch") {
      found.local.push(ref.name);
      if (line.startsWith("*")) found.current = ref.name;
    } else if (ref?.kind === "remote") found.remote.push(ref.name);
  }
  found.remote = found.remote.filter((name) => !found.local.includes(name.slice(name.indexOf("/") + 1)));
  found.local.sort();
  found.remote.sort();
  return found;
}

/** Never taken for an option. */
function plainName(name: string): string {
  if (!name || name.startsWith("-") || /\s/.test(name)) throw new GitError("invalid_branch_name");
  return name;
}

/** `track`: a remote branch, for which a local one is created. Local changes in the way stop it. */
export async function switchBranch(dir: string, name: string, track = false): Promise<void> {
  await write(dir, ["switch", track ? "--track" : "--no-guess", plainName(name)], { limit: LIMITS.tree });
}

/** From the current commit. */
export async function createBranch(dir: string, name: string): Promise<void> {
  const checked = await output(dir, ["check-ref-format", "--branch", plainName(name)], { limit: LIMITS.local });
  if (checked.code !== 0) throw new GitError("invalid_branch_name");
  await write(dir, ["switch", "-c", name], { limit: LIMITS.tree });
}

/** The name git commits under here. */
export async function userName(dir: string): Promise<string | null> {
  const { code, stdout } = await output(dir, ["config", "user.name"], { limit: LIMITS.local });
  return (code === 0 && stdout.toString("utf8").trim()) || null;
}

/** What a git alias stands for; null when there is none. */
export async function alias(dir: string, name: string): Promise<string | null> {
  if (name.startsWith("-") || /\s/.test(name)) return null;
  const { code, stdout, stderr } = await output(dir, ["config", "--get", `alias.${name}`], { limit: ALIAS_LIMIT });
  // 1: no such key.
  if (code > 1 || code < 0) throw classify(stderr);
  return (code === 0 && stdout.toString("utf8").trim()) || null;
}

/**
 * What may send a plain `git push` to other branches than the current one:
 * `key` and value, in the order git reads them.
 */
export async function pushConfig(dir: string): Promise<[string, string][]> {
  const args = ["config", "--includes", "-z", "--get-regexp", "^(push\\.default|remote\\..*\\.(push|mirror))$"];
  const { code, stdout, stderr, truncated } = await output(dir, args, { limit: ALIAS_LIMIT });
  // 1: no such key.
  if (code > 1 || code < 0 || truncated) throw classify(stderr);
  return stdout
    .toString("utf8")
    .split("\0")
    .filter(Boolean)
    .map((entry) => {
      const at = entry.indexOf("\n");
      // A key alone is true.
      return at < 0 ? [entry, "true"] : [entry.slice(0, at), entry.slice(at + 1)];
    });
}

export async function isTracked(dir: string, file: string): Promise<boolean> {
  return (await local(dir, "ls-files", "--", file)).trim() !== "";
}
