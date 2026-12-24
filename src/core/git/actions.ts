/**
 * What the user does with git from a folder's row (ADR 0011, addenda of
 * 2026-11-21): see where the branch stands, fetch, pull, switch, create. Never
 * for Claude Code. Nothing here stashes, forces or edits the config.
 *
 * The repository's hooks do not run. Its filters do when files are written
 * (`pull`, `switch`), as a repository encrypted by git-crypt would otherwise be
 * checked out unreadable, and so does its ssh command.
 */
import { refOf } from "./log.ts";
import { classify, filtersOff, GitError, output, text } from "./run.ts";

const STATUS_LIMIT = 2_000;
const LOCAL_LIMIT = 10_000;
const NETWORK_LIMIT = 60_000;
/** The guard asks from inside a hook. */
const ALIAS_LIMIT = 2_000;

const local = (dir: string, ...args: string[]) => text(dir, args, { limit: LOCAL_LIMIT });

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
  const env = await filtersOff(dir, { limit: STATUS_LIMIT });
  const args = ["status", "--ignore-submodules=dirty", "--porcelain=v2", "--branch"];
  return parseSummary(await text(dir, args, { limit: STATUS_LIMIT, env }));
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
  await text(dir, ["fetch", "--quiet"], { limit: NETWORK_LIMIT });
}

/** Fast-forwards the current branch to its upstream, or stops with nothing changed. Returns the commits gained. */
export async function pull(dir: string): Promise<number> {
  const before = await statusSummary(dir);
  if (!before.branch) throw new GitError("detached");
  if (!before.upstream) throw new GitError("no_upstream");
  const old = (await local(dir, "rev-parse", "HEAD")).trim();
  await text(dir, ["pull", "--ff-only", "--no-rebase", "--quiet"], { limit: NETWORK_LIMIT });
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
  await local(dir, "switch", track ? "--track" : "--no-guess", plainName(name));
}

/** From the current commit. */
export async function createBranch(dir: string, name: string): Promise<void> {
  const checked = await output(dir, ["check-ref-format", "--branch", plainName(name)], { limit: LOCAL_LIMIT });
  if (checked.code !== 0) throw new GitError("invalid_branch_name");
  await local(dir, "switch", "-c", name);
}

/** The name git commits under here. */
export async function userName(dir: string): Promise<string | null> {
  const { code, stdout } = await output(dir, ["config", "user.name"], { limit: LOCAL_LIMIT });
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

export async function isTracked(dir: string, file: string): Promise<boolean> {
  return (await local(dir, "ls-files", "--", file)).trim() !== "";
}
