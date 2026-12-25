/**
 * What git says of a knowledge entry (ADR 0015, 1 and 4): a file it names that
 * changed or is gone, its branch that is merged or gone. Read when the entry
 * is, and kept for as long as the commits are the same. A git that is slow or
 * absent gives no flag, never an error.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { branchOid, type GitInfo, headOid, inspect } from "../git/info.ts";
import { output, readText } from "../git/run.ts";
import { flagMarker } from "../kb-quality.ts";
import type { KbFlag } from "../model.ts";
import { folder } from "../store/folders.ts";
import { entry } from "../store/kb.ts";
import { links } from "../store/kb-links.ts";
import type { KbBlob } from "../store/kb-states.ts";
import type { Store } from "../store/store.ts";
import { ifThere } from "./agent.ts";

export const GIT_LIMIT = { limit: 2_000 };
/** So that a page of many files never makes a command line too long. */
const PATHS_PER_RUN = 64;

export interface GitFlag {
  kind: "file_gone" | "file_changed" | "branch_gone" | "branch_merged";
  /** The path or the branch: stored text. */
  detail: string;
}

export type Flag = KbFlag | GitFlag;

const isGitFlag = (flag: Flag): flag is GitFlag => "detail" in flag;

/** `?old 140d`, `?file changed`: 30 characters at most. */
export const marker = (flag: Flag) => (isGitFlag(flag) ? `?${flag.kind.replace("_", " ")}` : flagMarker(flag));

/** Most telling first. */
const RANK: Flag["kind"][] = [
  ...(["conflict", "branch_gone", "file_gone", "branch_merged", "file_changed"] as const),
  ...(["duplicate", "folder_removed", "topic_closed", "old"] as const),
];
export const byRank = (a: Flag, b: Flag) => RANK.indexOf(a.kind) - RANK.indexOf(b.kind);

/** What the flags of an entry are read from: gathered first, so that git runs without the store. */
export interface GitFacts {
  verifiedAt: number;
  branch: { name: string; dir: string } | null;
  /** Its file sources: the folder, the path in its repository, the blob when it was last verified. */
  files: { link: number; dir: string; path: string; blob: string | null }[];
}

/** Null when git has nothing to say of the entry. */
export function gitFacts(store: Store, id: number): GitFacts | null {
  const dirOf = (folderId: number | null) =>
    folderId === null ? undefined : ifThere(() => folder(store, folderId))?.path;
  const { verifiedAt, contextBranch, contextFolderId } = entry(store, id);
  const branchDir = contextBranch === null ? undefined : dirOf(contextFolderId);
  const files = links(store, id).flatMap(({ id: link, kind, text, folderId, blob }) => {
    const dir = dirOf(folderId);
    return kind === "file" && text !== null && dir !== undefined ? [{ link, dir, path: text, blob }] : [];
  });
  if (branchDir === undefined && files.length === 0) return null;
  const branch = contextBranch !== null && branchDir !== undefined ? { name: contextBranch, dir: branchDir } : null;
  return { verifiedAt, branch, files };
}

/** Blob ids of files at `HEAD`, null for one that is not there. */
async function listBlobs(root: string, paths: string[]): Promise<Map<string, string | null>> {
  const found = new Map<string, string | null>(paths.map((p) => [p, null]));
  const listed = await readText(root, ["ls-tree", "--full-tree", "-z", "HEAD", "--", ...paths], GIT_LIMIT);
  for (const line of listed.split("\0")) {
    const [, blob, file] = /^\d+ blob (\w+)\t([\s\S]+)$/.exec(line) ?? [];
    if (blob && file) found.set(file, blob);
  }
  return found;
}

/** What git's files say, read once for all that is asked together. */
class Pass {
  readonly #known = new Map<string, Promise<unknown>>();
  #once<T>(key: string, read: () => Promise<T>): Promise<T> {
    const known = (this.#known.get(key) as Promise<T> | undefined) ?? read();
    this.#known.set(key, known);
    return known;
  }
  inspect = (dir: string) => this.#once(`dir\0${dir}`, () => inspect(dir));
  head = (info: GitInfo) => this.#once(`head\0${info.gitDir}`, () => headOid(info));
  branch = (commonDir: string, name: string) =>
    this.#once(`branch\0${commonDir}\0${name}`, () => branchOid(commonDir, name));
}

export class GitCache {
  /** By worktree: its `HEAD`, and the blobs known there. */
  readonly #trees = new Map<string, { head: string; blobs: Map<string, string | null> }>();
  /** By worktree and the two commits. */
  readonly #merged = new Map<string, boolean>();

  /** Blob ids at `HEAD`; null when git does not answer. */
  async blobs(dir: string, paths: string[], pass = new Pass()): Promise<Map<string, string | null> | null> {
    const info = await pass.inspect(dir);
    const head = info && (await pass.head(info));
    if (!head) return null;
    let tree = this.#trees.get(info.root);
    if (tree?.head !== head) {
      tree = { head, blobs: new Map() };
      this.#trees.set(info.root, tree);
    }
    const { blobs } = tree;
    const missing = [...new Set(paths)].filter((p) => !blobs.has(p));
    try {
      for (let i = 0; i < missing.length; i += PATHS_PER_RUN) {
        for (const [file, blob] of await listBlobs(info.root, missing.slice(i, i + PATHS_PER_RUN))) {
          blobs.set(file, blob);
        }
      }
    } catch {
      return null;
    }
    return new Map(paths.map((p) => [p, blobs.get(p) ?? null]));
  }

  async #isMerged(root: string, branch: string, oid: string, into: string, intoOid: string): Promise<boolean> {
    const key = [root, oid, intoOid].join("\0");
    let merged = this.#merged.get(key);
    if (merged === undefined) {
      const refs = [`refs/heads/${branch}`, `refs/heads/${into}`];
      const asked = await output(root, ["merge-base", "--is-ancestor", ...refs], GIT_LIMIT).catch(() => null);
      merged = asked?.code === 0;
      // A git that did not answer is asked again.
      if (asked) this.#merged.set(key, merged);
    }
    return merged;
  }

  async #branchFlag({ name, dir }: { name: string; dir: string }, pass: Pass): Promise<GitFlag["kind"] | null> {
    const info = await pass.inspect(dir);
    if (!info) return null;
    const oid = await pass.branch(info.commonDir, name);
    if (!oid) return "branch_gone";
    const main = info.defaultBranch;
    const mainOid = main && main !== name ? await pass.branch(info.commonDir, main) : null;
    if (!main || !mainOid) return null;
    return (await this.#isMerged(info.root, name, oid, main, mainOid)) ? "branch_merged" : null;
  }

  async #fileFlag(
    file: GitFacts["files"][number],
    verifiedAt: number,
    blobs: Map<string, string | null> | null | undefined,
    pass: Pass,
  ): Promise<GitFlag["kind"] | null> {
    const info = await pass.inspect(file.dir);
    const blob = blobs?.get(file.path);
    if (blob) return file.blob !== null && blob !== file.blob ? "file_changed" : null;
    const onDisk = await fs.stat(path.join(info?.root ?? file.dir, file.path)).catch(() => null);
    if (!info) return !onDisk ? "file_gone" : onDisk.mtimeMs > verifiedAt ? "file_changed" : null;
    return !blobs || onDisk ? null : "file_gone";
  }

  async flags(facts: GitFacts): Promise<GitFlag[]> {
    return (await this.flagsOfAll([facts]))[0] ?? [];
  }

  /** The flags of each, in the same order. */
  async flagsOfAll(all: readonly GitFacts[]): Promise<GitFlag[][]> {
    const pass = new Pass();
    // Read together first, so that one git answers for all the files of a folder.
    const blobs = new Map<string, Map<string, string | null> | null>();
    const files = Map.groupBy(
      all.flatMap((facts) => facts.files),
      ({ dir }) => dir,
    );
    for (const [dir, own] of files) {
      const paths = own.map((file) => file.path);
      blobs.set(dir, await this.blobs(dir, paths, pass));
    }
    const found: GitFlag[][] = [];
    for (const { branch, files, verifiedAt } of all) {
      const flags: GitFlag[] = [];
      const ofBranch = branch && (await this.#branchFlag(branch, pass));
      if (ofBranch) flags.push({ kind: ofBranch, detail: branch.name });
      for (const file of files) {
        const kind = await this.#fileFlag(file, verifiedAt, blobs.get(file.dir), pass);
        if (kind) flags.push({ kind, detail: file.path });
      }
      found.push(flags);
    }
    return found;
  }

  /** The blobs a verify records again: none for a folder outside git, or a git that does not answer. */
  async currentBlobs({ files }: Pick<GitFacts, "files">): Promise<KbBlob[]> {
    const found: KbBlob[] = [];
    for (const { link, dir, path: file } of files) {
      const blobs = await this.blobs(dir, [file]);
      if (blobs) found.push({ link, blob: blobs.get(file) ?? null });
    }
    return found;
  }
}
