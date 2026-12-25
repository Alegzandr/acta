/**
 * What the page may ask of linked folders: files, git, never the store's data.
 * The page names a folder by its record and a file by its path in it, so it
 * can only reach what the user linked.
 */
import { createHash } from "node:crypto";
import type { Stats } from "node:fs";
import fs from "node:fs/promises";
import { namedPath } from "../shared/named-files.ts";
import { fileState } from "./claude/settings.ts";
import * as content from "./files/content.ts";
import type { KnownRules } from "./files/ignore.ts";
import { type ImageHeader, imageHeader } from "./files/image.ts";
import { diskError, type FileEntry, isProgram, listFolder, resolveInside, searchFiles, topOf } from "./files/tree.ts";
import { foldersOnDisk, lostFolders, sameMove } from "./folder-disk.ts";
import * as actions from "./git/actions.ts";
import { type Commit, findCommit, type LogPage, type LogQuery, logPage, type Refs, refs } from "./git/log.ts";
import * as git from "./git/repo.ts";
import { GitError } from "./git/run.ts";
import { folder } from "./store/folders.ts";
import type { Store } from "./store/store.ts";
import { vsCode } from "./vscode.ts";

type In = { folder: number };
type At = In & { path: string };

export interface Listing {
  /** Of what is listed. */
  stamp: string;
  /** Absent when nothing changed since the stamp given. */
  entries?: FileEntry[];
}

/** Several folders at once: those open in the tree are read again every two seconds. */
async function list(
  store: Store,
  a: In & { dirs: { path: string; stamp?: string }[]; ignored: boolean },
): Promise<(Listing | { problem: string })[]> {
  const root = pathOf(store, a);
  const listings: (Listing | { problem: string })[] = [];
  const rules: KnownRules = new Map();
  for (const { path, stamp: known } of a.dirs) {
    try {
      const entries = await listFolder(root, path, a.ignored === true, rules);
      const stamp = createHash("sha1").update(JSON.stringify(entries)).digest("base64");
      listings.push(stamp === known ? { stamp } : { stamp, entries });
    } catch (error) {
      listings.push({ problem: String(diskError(error).data.problem ?? "") });
    }
  }
  return listings;
}

/** A new file's diff is read up to here. */
const ADDED_BYTES = 2 * 1024 * 1024;
/** What may be asked for as one text: the largest Markdown file that is rendered. */
const TEXT_BYTES = 32 * 1024 * 1024;
/** Each version of a changed text. */
const TEXT_SIDE = 1024 * 1024;
/** What a selection may copy. */
export const COPY_BYTES = 16 * 1024 * 1024;

const pathOf = (store: Store, a: In) => folder(store, a.folder).path;
const repoOf = (store: Store, a: In) => git.openRepo(pathOf(store, a));

/** For what shows the history: of a folder that is gone, git only says that it is no repository. */
async function historyOf(store: Store, a: In): Promise<git.Repo> {
  const dir = pathOf(store, a);
  try {
    return await git.openRepo(dir);
  } catch (error) {
    if (error instanceof GitError && error.problem === "not_a_repository") {
      await fs.stat(dir).catch((gone) => {
        throw diskError(gone);
      });
    }
    throw error;
  }
}

/** By path in the folder, of the files that changed. */
export type Marks = Record<string, Pick<git.StatusEntry, "mark" | "from" | "isDir">>;

/** Null outside a repository. */
async function marks(store: Store, a: In): Promise<Marks | null> {
  let repo: git.Repo;
  try {
    repo = await repoOf(store, a);
  } catch (error) {
    if (error instanceof GitError && error.problem === "not_a_repository") return null;
    throw error;
  }
  const start = repo.prefix ? `${repo.prefix}/` : "";
  const { entries } = await git.status(repo);
  const inside = entries.filter(({ path }) => path.startsWith(start) && path !== start);
  return Object.fromEntries(
    inside.map(({ path, mark, from, isDir }) => [
      path.slice(start.length),
      { mark, ...(from && { from }), ...(isDir && { isDir }) },
    ]),
  );
}

export interface RepoState {
  /** The folder in its repository: paths of commits start at the repository's root. */
  prefix: string;
  refs: Refs;
  /** Files not committed; null when git could not tell in time. */
  changed: number | null;
}

async function state(store: Store, a: In): Promise<RepoState> {
  const repo = await historyOf(store, a);
  const [now, changed] = await Promise.all([
    refs(repo),
    git.status(repo).then(
      ({ entries }) => entries.length,
      () => null,
    ),
  ]);
  return { prefix: repo.prefix, refs: now, changed };
}

/** The search under way in each folder. */
const searches = new Map<number, AbortController>();

/** The first page also looks a hash up: the commit it names comes first. */
async function log(store: Store, a: In & { query: LogQuery; skip?: number }): Promise<LogPage> {
  const { text } = a.query;
  // A search reads the whole history: only the last one asked for goes on.
  searches.get(a.folder)?.abort();
  const search = new AbortController();
  if (text) searches.set(a.folder, search);
  try {
    const repo = await historyOf(store, a);
    const named = !a.skip && typeof text === "string" ? findCommit(repo, text.trim()) : null;
    const [page, found] = await Promise.all([logPage(repo, a.query, a.skip, search.signal), named]);
    if (!found) return page;
    const others = page.commits.filter(({ id }: Commit) => id !== found.id);
    return { ...page, commits: [found, ...others] };
  } finally {
    if (searches.get(a.folder) === search) searches.delete(a.folder);
  }
}

export interface FileDiff extends git.Diff {
  /** The file as the folder names it; null when it is not in it. */
  inFolder: string | null;
  /** Of a binary file of the working tree: changes with it. */
  stamp?: number;
}

/** `commit`: null for the working tree. */
async function diff(store: Store, a: In & { commit: string | null; file: git.ChangedFile }): Promise<FileDiff> {
  const repo = await repoOf(store, a);
  const start = repo.prefix ? `${repo.prefix}/` : "";
  const inFolder = a.file.path.startsWith(start) ? a.file.path.slice(start.length) : null;
  return { ...(await diffOf(repo, a.commit, a.file)), inFolder };
}

async function diffOf(
  repo: git.Repo,
  commit: string | null,
  file: git.ChangedFile,
): Promise<Omit<FileDiff, "inFolder">> {
  if (commit !== null) return git.commitDiff(repo, commit, file);
  // Git has no diff for a file it does not know, nor before the first commit.
  const isNew = file.kind === "A" && (!(await git.hasCommits(repo)) || (await git.isUntracked(repo, file.path)));
  if (!isNew) {
    const diff = await git.worktreeDiff(repo, file);
    if (!diff.binary) return diff;
    const { before, after } = await git.sidesOf(repo, null, file);
    const now = after && (await statOf(repo, file.path));
    const sizes = {
      before: before && (await git.blobSize(repo, before.commit, before.path)),
      after: now?.size ?? null,
    };
    return { ...diff, sizes, ...(now && { stamp: now.mtimeMs }) };
  }
  const read = await content.readStart(repo.root, file.path, ADDED_BYTES);
  if (read) return git.addedDiff(read.text, read.cut);
  const { size, mtimeMs } = await statOf(repo, file.path);
  return { ...git.addedDiff("", false), binary: true, sizes: { before: null, after: size }, stamp: mtimeMs };
}

/** A file of the working tree. */
async function statOf(repo: git.Repo, file: string): Promise<Stats> {
  try {
    return await fs.stat(await resolveInside(repo.root, git.checkedPath(file)));
  } catch (error) {
    throw diskError(error);
  }
}

/** The change of a file named by its path in the folder. */
async function change(store: Store, a: At): Promise<git.ChangedFile | null> {
  const repo = await repoOf(store, a);
  return git.worktreeChange(repo, repo.prefix ? `${repo.prefix}/${a.path}` : a.path);
}

/** Null for the side the file is not in. */
export type ImageSide =
  { size: number; problem: "too_large"; bytes?: never } | (ImageHeader & { size: number; bytes: Uint8Array });
export interface ImageChange {
  before: ImageSide | null;
  after: ImageSide | null;
}

/** Both versions of a changed image; null when one of them is not an image this app draws. */
async function images(
  store: Store,
  a: In & { commit: string | null; file: git.ChangedFile },
): Promise<ImageChange | null> {
  const repo = await repoOf(store, a);
  const { before, after } = await git.sidesOf(repo, a.commit, a.file);
  // One after the other: two photos are two times 50 MB on their way to the page.
  const sides: ImageChange = { before: null, after: null };
  for (const [name, version] of Object.entries({ before, after }) as [keyof ImageChange, Version | null][]) {
    if (version === null) continue;
    const side = await imageSide(repo, version, a.file.path);
    if (!side) return null;
    sides[name] = side;
  }
  return sides;
}

/** Both versions of a changed text, as far as asked for: null past `TEXT_SIDE`, and for the side the file is not in. */
export interface TextSides {
  before: string | null;
  after: string | null;
}

/** What the page colours the lines of a diff by: a comment may start above what the diff shows. */
async function texts(
  store: Store,
  a: In & { commit: string | null; file: git.ChangedFile; before: boolean; after: boolean },
): Promise<TextSides> {
  const repo = await repoOf(store, a);
  const { before, after } = await git.sidesOf(repo, a.commit, a.file);
  const read = async (version: Version | null): Promise<string | null> => {
    if (version === null) return null;
    if (version === "disk") return content.readText(repo.root, git.checkedPath(a.file.path), TEXT_SIDE);
    return (await git.blob(repo, version.commit, version.path, TEXT_SIDE))?.toString("utf8") ?? null;
  };
  const [was, is] = await Promise.all([read(a.before ? before : null), read(a.after ? after : null)]);
  return { before: was, after: is };
}

type Version = "disk" | { commit: string; path: string };

async function imageSide(repo: git.Repo, version: Version, file: string): Promise<ImageSide | null> {
  const size =
    version === "disk" ? (await statOf(repo, file)).size : await git.blobSize(repo, version.commit, version.path);
  if (size > content.IMAGE_MAX) return { size, problem: "too_large" };
  const bytes =
    version === "disk"
      ? await content.readBytes(repo.root, file, content.IMAGE_MAX)
      : await git.blob(repo, version.commit, version.path);
  if (!bytes) return { size, problem: "too_large" };
  const header = imageHeader(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  if (!header || header === "more") return null;
  return content.drawable(header) ? { ...header, size, bytes } : { size, problem: "too_large" };
}

/** Asked for at once by the texts of a page. */
const NAMED_MAX = 2_000;

/** The files texts name, by the path as written; those that are not there are left out. The first folder that has one gives it. */
async function named(
  store: Store,
  { folders, paths }: { folders: number[]; paths: string[] },
): Promise<Record<string, At>> {
  const found = new Map<string, At>();
  for (const folder of folders) {
    const root = pathOf(store, { folder });
    const top = await topOf(root).catch(() => root);
    await Promise.all(
      paths.slice(0, NAMED_MAX).map(async (written) => {
        const path = found.has(written) ? null : namedPath(root, "", written);
        if (path && (await isFile(root, path, top))) found.set(written, { folder, path });
      }),
    );
  }
  return Object.fromEntries(found);
}

const exists = async (store: Store, a: At): Promise<boolean> => isFile(pathOf(store, a), a.path);

async function isFile(root: string, path: string, top?: string): Promise<boolean> {
  try {
    return (await fs.stat(await resolveInside(root, path, top))).isFile();
  } catch {
    return false;
  }
}

export const onDisk = {
  "files.list": list,
  "files.search": (s: Store, a: In & { query: string; ignored: boolean; fresh?: boolean }) =>
    searchFiles(pathOf(s, a), a.query, { showIgnored: a.ignored === true, fresh: a.fresh === true }),
  "files.view": (s: Store, a: At) => content.viewFile(pathOf(s, a), a.path),
  "files.lines": (s: Store, a: At & { generation: number; from: number; count: number }) =>
    content.readLines(pathOf(s, a), a.path, a.generation, a.from, a.count),
  "files.text": (s: Store, a: At & { max: number }) =>
    content.readText(pathOf(s, a), a.path, Math.min(a.max, TEXT_BYTES)),
  "files.find": (s: Store, a: At & { generation: number; query: string; viewer: string }) =>
    content.findText(pathOf(s, a), a.path, a.generation, { query: a.query, viewer: String(a.viewer) }),
  /** What a selection holds. */
  "files.span": (s: Store, a: At & { generation: number; from: content.Place; to: content.Place }) =>
    content.readSpan(pathOf(s, a), a.path, a.generation, { from: a.from, to: a.to, max: COPY_BYTES }),
  "files.exists": exists,
  "files.named": named,
  "files.image": (s: Store, a: At): Promise<Uint8Array | null> =>
    content.readBytes(pathOf(s, a), a.path, content.IMAGE_MAX),
  "files.isProgram": async (s: Store, a: At) => isProgram(await resolveInside(pathOf(s, a), a.path)),
  "files.hasVsCode": async (_: Store, __: null) => (await vsCode()) !== null,
  "folders.disk": foldersOnDisk,
  "folders.lost": (s: Store, _: null) => lostFolders(s),
  "folders.sameMove": sameMove,
  /** What Claude Code's settings file there keeps Acta from doing. */
  "folders.settingsFile": (s: Store, a: In) => fileState(s, pathOf(s, a)),
  "git.marks": marks,
  "git.state": state,
  "git.log": log,
  "git.details": async (s: Store, a: In & { id: string }) => git.commitDetails(await repoOf(s, a), a.id),
  "git.uncommitted": async (s: Store, a: In) => git.uncommittedFiles(await repoOf(s, a)),
  "git.diff": diff,
  "git.images": images,
  "git.texts": texts,
  "git.change": change,
  // A folder's row. What changes files is asked for by the user alone (ADR 0011).
  "git.summary": (s: Store, a: In) => actions.statusSummary(pathOf(s, a)),
  "git.branches": (s: Store, a: In) => actions.branches(pathOf(s, a)),
  "git.userName": (s: Store, a: In) => actions.userName(pathOf(s, a)),
  "git.fetch": (s: Store, a: In) => actions.fetch(pathOf(s, a)),
  "git.pull": (s: Store, a: In) => actions.pull(pathOf(s, a)),
  "git.switch": (s: Store, a: In & { branch: string; track?: boolean }) =>
    actions.switchBranch(pathOf(s, a), a.branch, a.track === true),
  "git.createBranch": (s: Store, a: In & { branch: string }) => actions.createBranch(pathOf(s, a), a.branch),
};
