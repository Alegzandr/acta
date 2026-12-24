/** The commit list (docs/design/components-repo.md 5.R.5): its pages, the refs, and the lookup of a hash. */
import fs from "node:fs/promises";
import path from "node:path";
import { headOid, inspect } from "./info.ts";
import { checkedPath, gitOutput, gitText, type Repo } from "./repo.ts";
import { GitError } from "./run.ts";

export const PAGE_SIZE = 1_000;
/** Commits listed, or searched, at most. */
export const MAX_COMMITS = 100_000;
const PAGE_LIMIT = 10_000;
const REFS_LIMIT = 2_000;
const OUTPUT_BYTES = 64 * 1024 * 1024;

/** The subject is last: a separator inside it stays in it. */
const FORMAT = "%H%x1f%P%x1f%an%x1f%cn%x1f%at%x1f%D%x1f%s";
const PLAIN = ["-z", "--decorate=full", "--no-color", "--no-show-signature", "--no-mailmap"];

export interface Ref {
  kind: "branch" | "remote" | "tag";
  /** `main`, `origin/main`, `v1.0`. */
  name: string;
}

export interface Commit {
  id: string;
  /** Rewritten under a path filter; none for a root or a shallow clone's oldest. */
  parents: string[];
  author: string;
  committer: string;
  /** Author date, in milliseconds. */
  time: number;
  refs: Ref[];
  /** HEAD is on it. */
  head: boolean;
  subject: string;
}

export interface LogQuery {
  /** Branches, remote branches, tags and HEAD, never the stash; HEAD alone; or one ref by its full name. */
  select?: "all" | "head" | `refs/${string}`;
  /** In the message or the author's name, whatever the case. */
  text?: string;
  /** Only commits that change it. */
  path?: string;
}

export interface LogPage {
  commits: Commit[];
  /** Where the next page starts: as many commits were taken from the history. */
  next: number;
  more: boolean;
  /** Older commits than the newest 100,000 were left out. */
  capped: boolean;
}

const EMPTY: LogPage = { commits: [], next: 0, more: false, capped: false };

/** The page that starts `skip` commits in. */
export async function logPage(repo: Repo, query: LogQuery, skip = 0, signal?: AbortSignal): Promise<LogPage> {
  if (!Number.isSafeInteger(skip) || skip < 0 || skip >= MAX_COMMITS) return { ...EMPTY, capped: true };
  const want = Math.min(PAGE_SIZE, MAX_COMMITS - skip);
  const text = query.text?.trim().toLowerCase();
  const head = await headOid(repo.info);
  const { select = "all" } = query;
  if (select === "head" && head === null) return EMPTY;
  if (select !== "all" && select !== "head" && !/^refs\/\S+$/.test(select)) throw new GitError("branch_not_found");
  const args = [
    ...["log", "--topo-order", "--parents", ...PLAIN],
    // Git wants both `--author` and `--grep` to match, the filter either: the messages are read and matched here.
    ...(text
      ? [`--format=${FORMAT}%x00%B`, `--max-count=${MAX_COMMITS}`]
      : [`--format=${FORMAT}`, `--max-count=${want + 1}`, `--skip=${skip}`]),
    ...(select === "all" ? ["--branches", "--remotes", "--tags"] : []),
    ...(select === "all" ? (head === null ? [] : ["HEAD"]) : [select === "head" ? "HEAD" : select]),
    "--",
    ...(query.path ? [checkedPath(query.path)] : []),
  ];
  const run = gitOutput(repo, PAGE_LIMIT, OUTPUT_BYTES, args, signal).catch((error) => {
    const none = /does not have any commits|bad default revision/;
    if (error instanceof GitError && none.test(error.message)) return null;
    throw error;
  });
  const out = await run;
  if (!out) return EMPTY;
  const printed = out.stdout.toString("utf8");
  if (!text) {
    if (out.truncated) throw new GitError("other", "git printed too much");
    const commits = parsePage(printed);
    const extra = commits.length > want;
    const full = skip + want >= MAX_COMMITS;
    const page = commits.slice(0, want);
    return { commits: page, next: skip + page.length, more: extra && !full, capped: extra && full };
  }
  const { found, scanned } = matching(printed, text, out.truncated);
  const extra = found.length > skip + want;
  const page = found.slice(skip, skip + want);
  return {
    commits: page,
    next: skip + page.length,
    more: extra,
    capped: !extra && (out.truncated || scanned >= MAX_COMMITS),
  };
}

/** Records of a header and a message, each ended by NUL. A cut output loses its last ones. */
export function matching(out: string, text: string, cut: boolean): { found: Commit[]; scanned: number } {
  const parts = out.split("\0");
  parts.pop();
  const records = Math.max(0, Math.floor(parts.length / 2) - (cut ? 1 : 0));
  const found: Commit[] = [];
  for (let i = 0; i < records; i++) {
    const header = parts[i * 2] ?? "";
    const author = header.split("\x1f")[2] ?? "";
    if (!author.toLowerCase().includes(text) && !parts[i * 2 + 1]?.toLowerCase().includes(text)) continue;
    found.push(...parsePage(header));
  }
  return { found, scanned: records };
}

/** The commit a hexadecimal search names, or null. */
export async function findCommit(repo: Repo, query: string): Promise<Commit | null> {
  if (!/^[0-9a-f]{4,64}$/i.test(query)) return null;
  const args = ["log", "--no-walk", ...PLAIN, `--format=${FORMAT}`, `${query}^{commit}`, "--"];
  try {
    return parsePage(await gitText(repo, PAGE_LIMIT, args))[0] ?? null;
  } catch (error) {
    if (error instanceof GitError && error.problem === "other") return null;
    throw error;
  }
}

export function parsePage(out: string): Commit[] {
  return out.split("\0").flatMap((text) => {
    const record = text.replace(/^\n/, "");
    if (!record) return [];
    const [id = "", parents = "", author = "", committer = "", time = "", decoration = "", ...subject] =
      record.split("\x1f");
    return {
      ...{ id, parents: parents.split(" ").filter(Boolean), author, committer, time: Number(time) * 1000 },
      ...parseDecoration(decoration),
      subject: subject.join("\x1f"),
    };
  });
}

/** `HEAD -> refs/heads/main, tag: refs/tags/v1, refs/remotes/origin/main` */
function parseDecoration(text: string): { refs: Ref[]; head: boolean } {
  let head = false;
  const refs = text.split(", ").flatMap((part) => {
    if (part === "HEAD" || part.startsWith("HEAD -> ")) head = true;
    return refOf(part.replace(/^HEAD -> /, "").replace(/^tag: /, "")) ?? [];
  });
  return { refs, head };
}

const REF_ROOTS = { "refs/heads/": "branch", "refs/remotes/": "remote", "refs/tags/": "tag" } as const;

/** Null for the stash, a remote's HEAD and anything else that is not listed. */
export function refOf(full: string): Ref | null {
  for (const [root, kind] of Object.entries(REF_ROOTS)) {
    const name = full.startsWith(root) ? full.slice(root.length) : "";
    if (name && !(kind === "remote" && name.endsWith("/HEAD"))) return { kind, name };
  }
  return null;
}

// ---- the refs ----

export interface Refs {
  /** Null before the first commit. */
  head: string | null;
  /** Null when detached. */
  branch: string | null;
  /** A tag's commit is the one it names. */
  refs: (Ref & { oid: string })[];
  /** Local branch to its upstream: `main` to `origin/main`. */
  upstreams: Record<string, string>;
  /** The oldest commits of a shallow clone. */
  shallow: string[];
}

/** Compared from time to time to know when to read the list again. */
export async function refs(repo: Repo): Promise<Refs> {
  const format = "--format=%(objectname) %(*objectname) %(refname) %(upstream)";
  const [out, info, shallow] = await Promise.all([
    gitText(repo, REFS_LIMIT, ["for-each-ref", format]),
    inspect(repo.root),
    fs.readFile(path.join(repo.info.commonDir, "shallow"), "utf8").catch(() => ""),
  ]);
  return {
    head: await headOid(info ?? repo.info),
    branch: info?.branch ?? null,
    ...parseRefs(out),
    shallow: shallow.split("\n").filter(Boolean),
  };
}

export function parseRefs(out: string): Pick<Refs, "refs" | "upstreams"> {
  const upstreams: Record<string, string> = {};
  const list = out.split("\n").flatMap((line) => {
    const [oid = "", peeled, name = "", merges = ""] = line.split(" ");
    const ref = refOf(name);
    if (!ref) return [];
    const upstream = refOf(merges);
    if (ref.kind === "branch" && upstream) upstreams[ref.name] = upstream.name;
    return { ...ref, oid: peeled || oid };
  });
  return { refs: list, upstreams };
}
