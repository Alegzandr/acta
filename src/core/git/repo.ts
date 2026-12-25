/**
 * Git as the Files and Commits views read it (docs/design/components-repo.md
 * 5.R.10). Nothing here takes a lock, writes the index or a ref, downloads an
 * object or runs a program the repository names: see `run.ts`.
 */
import path from "node:path";
import { invalid } from "../error.ts";
import { type GitInfo, headOid, inspect } from "./info.ts";
import { GitError, type Output, programsOff, read, readText } from "./run.ts";

/** Milliseconds each call may take. */
const LIMIT = { status: 2_000, refs: 2_000, details: 5_000 };
/** Git output read for one file's diff. */
const DIFF_BYTES = 2 * 1024 * 1024;
export const DIFF_LINES = 5_000;
/** A version of an image. */
export const BLOB_BYTES = 50 * 1024 * 1024;

export interface Repo {
  /** Every call runs here, and every path is relative to it, with `/`. */
  root: string;
  /** The folder it was opened from, relative to the root: empty at the root. */
  prefix: string;
  info: GitInfo;
  /** Another program in git's place: a test's stand-in. */
  program?: string;
}

export async function openRepo(folder: string, program?: string): Promise<Repo> {
  const info = await inspect(folder);
  if (!info) throw new GitError("not_a_repository");
  const prefix = path.relative(info.root, folder).split(path.sep).join("/");
  return { root: info.root, prefix, info, ...(program && { program }) };
}

const options = (repo: Repo, limit: number, cap?: number) => ({
  limit,
  // The config may name another one (`core.worktree`), out of what the user linked.
  env: { GIT_WORK_TREE: repo.root },
  ...(cap !== undefined && { cap }),
  ...(repo.program && { program: repo.program }),
});

export const gitText = (repo: Repo, limit: number, args: string[]) => readText(repo.root, args, options(repo, limit));
export const gitOutput = (repo: Repo, limit: number, cap: number, args: string[], signal?: AbortSignal) =>
  read(repo.root, args, { ...options(repo, limit, cap), ...(signal && { signal }) });

/** For what looks into the working tree: the repository's own filters stay off, submodules are not entered. */
async function worktreeOutput(repo: Repo, limit: number, cap: number | undefined, args: string[]): Promise<Output> {
  const env = await programsOff(repo.root, options(repo, LIMIT.refs));
  return read(repo.root, [...args.slice(0, 1), "--ignore-submodules=dirty", ...args.slice(1)], {
    ...options(repo, limit, cap),
    env: { GIT_WORK_TREE: repo.root, ...env },
  });
}

/** At least 7 digits, so that a short form is never ambiguous, and never an option. */
export function checkedId(id: string): string {
  if (typeof id !== "string" || !/^[0-9a-f]{7,64}$/i.test(id)) throw invalid("not a commit id");
  return id;
}

export function checkedPath(file: string): string {
  if (typeof file !== "string" || !file || file.startsWith("/") || file.includes("\0")) {
    throw invalid("not a relative path");
  }
  return file;
}

// ---- status ----

/** Git's own letters: modified, added, deleted, renamed, untracked, conflict. */
export type Mark = "M" | "A" | "D" | "R" | "U" | "C";

export interface StatusEntry {
  path: string;
  mark: Mark;
  /** Where a rename came from. */
  from?: string;
  /** A whole untracked folder, which git lists once. */
  isDir?: boolean;
}

export interface Status {
  /** Null before the first commit. */
  head: string | null;
  /** Null when detached. */
  branch: string | null;
  entries: StatusEntry[];
}

export async function status(repo: Repo, paths: string[] = []): Promise<Status> {
  const args = [
    "status",
    "--porcelain=v2",
    "-z",
    "--branch",
    "--untracked-files=normal",
    "--ignored=no",
    "--",
    ...paths,
  ];
  const { stdout } = await worktreeOutput(repo, LIMIT.status, undefined, args);
  return parseStatus(stdout.toString("utf8"));
}

const ordinary = (xy: string): Mark => (xy.includes("D") ? "D" : xy.startsWith("A") ? "A" : "M");

/** What follows the first `n` fields. */
const after = (record: string, n: number) => record.split(" ").slice(n).join(" ");

export function parseStatus(out: string): Status {
  const status: Status = { head: null, branch: null, entries: [] };
  const add = (name: string, mark: Mark, from?: string) =>
    status.entries.push({
      path: name.replace(/\/$/, ""),
      mark,
      ...(from && { from }),
      ...(name.endsWith("/") && { isDir: true }),
    });
  const records = out.split("\0");
  for (let i = 0; i < records.length; i++) {
    const record = records[i] ?? "";
    const xy = record.slice(2, 4);
    if (record.startsWith("# branch.oid ")) status.head = record === "# branch.oid (initial)" ? null : after(record, 2);
    else if (record.startsWith("# branch.head ")) {
      status.branch = record === "# branch.head (detached)" ? null : after(record, 2);
    } else if (record.startsWith("1 ")) add(after(record, 8), ordinary(xy));
    else if (record.startsWith("2 ")) add(after(record, 9), /[RC]/.test(xy) ? "R" : ordinary(xy), records[++i]);
    else if (record.startsWith("u ")) add(after(record, 10), "C");
    else if (record.startsWith("? ")) add(record.slice(2), "U");
  }
  return status;
}

// ---- a commit's files ----

export interface ChangedFile {
  /** After the change; a deleted file's last path. */
  path: string;
  /** Where a rename came from. */
  from?: string;
  /** A type change reads as modified, a copy as added. */
  kind: "M" | "A" | "D" | "R";
  /** Lines added and removed. Absent for a binary or untracked file, which git does not count. */
  stats?: { added: number; removed: number };
  isDir?: boolean;
}

export interface CommitDetails {
  id: string;
  parents: string[];
  author: string;
  authorEmail: string;
  committer: string;
  /** Author date, in milliseconds. */
  time: number;
  subject: string;
  body: string;
  /** Against the first parent for a merge, against nothing for a root. */
  files: ChangedFile[];
}

const PLAIN = ["--no-ext-diff", "--no-textconv", "--no-color"];
const LISTED = ["-M", "--raw", "--numstat", "-z", ...PLAIN];
/** A submodule is its two commits: its own diff would follow its own config. */
const PATCH = ["-p", "-M", "-U3", "--submodule=short", ...PLAIN];
const TREE = ["diff-tree", "-r", "--root", "--no-commit-id"];

export async function commitDetails(repo: Repo, id: string): Promise<CommitDetails> {
  const format = "--format=%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%cn%x1f%B";
  const head = await gitText(repo, LIMIT.details, [
    ...["show", "-s", "--no-color", "--no-show-signature", "--no-mailmap", format],
    ...[checkedId(id), "--"],
  ]);
  const [full = "", parentList = "", author = "", authorEmail = "", time = "", committer = "", ...message] =
    head.split("\x1f");
  const parents = parentList.split(" ").filter(Boolean);
  const files = await gitText(repo, LIMIT.details, [...TREE, ...LISTED, ...parents.slice(0, 1), full, "--"]);
  const [subject = "", ...body] = message.join("\x1f").trimEnd().split("\n");
  return {
    ...{ id: full, parents, author, authorEmail, committer },
    time: Number(time) * 1000,
    subject,
    body: body.join("\n").trim(),
    files: parseChanged(files),
  };
}

const KIND: Record<Mark, ChangedFile["kind"]> = { M: "M", C: "M", A: "A", U: "A", D: "D", R: "R" };

/** The working tree against HEAD, untracked files included. `only`: of one path, whose rename is not seen. */
export async function uncommittedFiles(repo: Repo, only?: string): Promise<ChangedFile[]> {
  const paths = only === undefined ? [] : [checkedPath(only)];
  const { head, entries } = await status(repo, paths);
  const files =
    head === null
      ? []
      : parseChanged(
          (
            await worktreeOutput(repo, LIMIT.details, undefined, ["diff", ...LISTED, "HEAD", "--", ...paths])
          ).stdout.toString(),
        );
  const listed = new Set(files.map((file) => file.path));
  for (const { mark, ...entry } of entries) if (!listed.has(entry.path)) files.push({ ...entry, kind: KIND[mark] });
  return files;
}

/** The raw records (letters and paths), then the counts in the same order. */
export function parseChanged(out: string): ChangedFile[] {
  const files: ChangedFile[] = [];
  const fields = out.split("\0");
  let i = 0;
  for (; fields[i]?.startsWith(":"); i++) {
    const letter = fields[i]?.split(" ").at(-1)?.[0];
    const first = fields[++i] ?? "";
    const two = letter === "R" || letter === "C";
    const kind = letter === "A" || letter === "C" ? "A" : letter === "D" || letter === "R" ? letter : "M";
    files.push({ path: two ? (fields[++i] ?? "") : first, kind, ...(letter === "R" && { from: first }) });
  }
  let at = 0;
  for (; i < fields.length; i++) {
    const [added = "", removed = "", name] = fields[i]?.split("\t") ?? [];
    if (name === undefined) continue;
    // A rename's two paths follow.
    if (name === "") i += 2;
    const file = files[at++];
    if (file && added !== "-") file.stats = { added: Number(added), removed: Number(removed) };
  }
  return files;
}

// ---- diffs ----

export interface DiffLine {
  kind: "context" | "added" | "removed";
  before?: number;
  after?: number;
  text: string;
}

export interface Hunk {
  /** Git's `@@ -12,7 +12,9 @@` and the function line after it. */
  header: string;
  lines: DiffLine[];
}

export interface Diff {
  hunks: Hunk[];
  /** No hunks then. */
  binary: boolean;
  /** Sizes of a binary file; null on the side it is not in. */
  sizes?: { before: number | null; after: number | null };
  /** The old and new mode when they differ. */
  modes?: { before: string; after: string };
  added: number;
  removed: number;
  truncated: boolean;
}

export async function commitDiff(repo: Repo, id: string, file: ChangedFile): Promise<Diff> {
  const commit = checkedId(id);
  const parent = await firstParent(repo, commit);
  const args = [...TREE, ...PATCH, ...(parent ? [parent] : []), commit, "--", ...pathsOf(file)];
  const { stdout, truncated } = await gitOutput(repo, LIMIT.details, DIFF_BYTES, args);
  const diff = parseDiff(stdout.toString("utf8"), truncated);
  if (!diff.binary) return diff;
  const before = parent && file.kind !== "A" ? blobSize(repo, parent, file.from ?? file.path) : null;
  const after = file.kind !== "D" ? blobSize(repo, commit, file.path) : null;
  return { ...diff, sizes: { before: await before, after: await after } };
}

/** Against HEAD. An untracked file is read by the caller: git has no diff for it. */
export async function worktreeDiff(repo: Repo, file: ChangedFile): Promise<Diff> {
  const args = ["diff", ...PATCH, "HEAD", "--", ...pathsOf(file)];
  const { stdout, truncated } = await worktreeOutput(repo, LIMIT.details, DIFF_BYTES, args);
  return parseDiff(stdout.toString("utf8"), truncated);
}

export const hasCommits = async (repo: Repo) => (await headOid(repo.info)) !== null;

export async function isUntracked(repo: Repo, file: string): Promise<boolean> {
  const args = ["ls-files", "-z", "--others", "--exclude-standard", "--", checkedPath(file)];
  return (await gitText(repo, LIMIT.details, args)).split("\0").includes(file);
}

/** The working tree's version of a changed path. */
export async function worktreeChange(repo: Repo, file: string): Promise<ChangedFile | null> {
  const find = (files: ChangedFile[]) => files.find((changed) => changed.path === file) ?? null;
  const alone = find(await uncommittedFiles(repo, file));
  // It may come from another path, which the whole tells.
  return alone?.kind === "A" ? find(await uncommittedFiles(repo)) : alone;
}

const pathsOf = ({ path: at, from }: ChangedFile) => [checkedPath(at), ...(from ? [checkedPath(from)] : [])];

async function firstParent(repo: Repo, id: string): Promise<string | undefined> {
  const line = await gitText(repo, LIMIT.details, ["rev-list", "--parents", "-n", "1", id, "--"]);
  return line.trim().split(" ")[1];
}

/** The object is asked for by its own id, so that one the clone lacks is told from a path that is not there. */
async function blobId(repo: Repo, id: string, file: string): Promise<string> {
  const args = ["rev-parse", "--verify", "--quiet", `${checkedId(id)}:${checkedPath(file)}`];
  return checkedId((await gitText(repo, LIMIT.details, args)).trim());
}

const missing = (error: unknown): never => {
  throw error instanceof GitError && error.problem === "other" ? new GitError("not_downloaded") : error;
};

export async function blobSize(repo: Repo, id: string, file: string): Promise<number> {
  const oid = await blobId(repo, id, file);
  return Number(await gitText(repo, LIMIT.details, ["cat-file", "-s", oid]).catch(missing));
}

/** A file as a commit has it, in memory. Null past the cap. */
export async function blob(repo: Repo, id: string, file: string, cap = BLOB_BYTES): Promise<Buffer | null> {
  const oid = await blobId(repo, id, file);
  const args = ["cat-file", "blob", oid];
  const { stdout, truncated } = await gitOutput(repo, LIMIT.details, cap, args).catch(missing);
  return truncated ? null : stdout;
}

/** Both versions of a changed file. Null for the side it is not in, "disk" for the working tree. */
export async function sidesOf(repo: Repo, commit: string | null, { path: file, from, kind }: ChangedFile) {
  const start = commit === null ? await headOid(repo.info) : await firstParent(repo, checkedId(commit));
  return {
    before: start && kind !== "A" ? { commit: start, path: from ?? file } : null,
    after: kind === "D" ? null : commit === null ? ("disk" as const) : { commit, path: file },
  };
}

/** The unified diff of one file. `cut`: its end is missing. */
export function parseDiff(out: string, cut = false): Diff {
  const diff: Diff = { hunks: [], binary: false, added: 0, removed: 0, truncated: cut };
  const lines = out.split("\n");
  // Nothing after the last line break, or half a line.
  lines.pop();
  let count = 0;
  let before = 0;
  let after = 0;
  // What the hunk still holds, from its header. Past it the lines are headers
  // again: a type change prints two diffs.
  let beforeLeft = 0;
  let afterLeft = 0;
  const modes: { before?: string; after?: string } = {};
  for (const raw of lines) {
    const line = raw.replace(/\r$/, "");
    if (beforeLeft <= 0 && afterLeft <= 0) {
      const range = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
      if (range) {
        if (count >= DIFF_LINES) {
          diff.truncated = true;
          break;
        }
        before = Number(range[1]);
        beforeLeft = Number(range[2] ?? 1);
        after = Number(range[3]);
        afterLeft = Number(range[4] ?? 1);
        diff.hunks.push({ header: line, lines: [] });
      } else if (line.startsWith("old mode ")) modes.before = line.slice(9);
      else if (line.startsWith("new mode ")) modes.after = line.slice(9);
      else if (line.startsWith("Binary files ") || line === "GIT binary patch") diff.binary = true;
      continue;
    }
    // "\ No newline at end of file"
    if (line.startsWith("\\")) continue;
    if (count++ >= DIFF_LINES) {
      diff.truncated = true;
      break;
    }
    const text = line.slice(1);
    const hunk = diff.hunks.at(-1)?.lines;
    if (line.startsWith("+")) {
      hunk?.push({ kind: "added", after: after++, text });
      diff.added++;
      afterLeft--;
    } else if (line.startsWith("-")) {
      hunk?.push({ kind: "removed", before: before++, text });
      diff.removed++;
      beforeLeft--;
    } else {
      hunk?.push({ kind: "context", before: before++, after: after++, text });
      beforeLeft--;
      afterLeft--;
    }
  }
  if (modes.before && modes.after) diff.modes = { before: modes.before, after: modes.after };
  return diff;
}

/** A file git does not know, as a diff that adds it. */
export function addedDiff(text: string, cut: boolean): Diff {
  const all = text.replace(/^\ufeff/, "").split("\n");
  if (all.at(-1) === "" || cut) all.pop();
  const lines = all
    .slice(0, DIFF_LINES)
    .map((line, i): DiffLine => ({ kind: "added", after: i + 1, text: line.replace(/\r$/, "") }));
  return {
    hunks: lines.length > 0 ? [{ header: `@@ -0,0 +1,${lines.length} @@`, lines }] : [],
    binary: false,
    added: lines.length,
    removed: 0,
    truncated: cut || all.length > DIFF_LINES,
  };
}
