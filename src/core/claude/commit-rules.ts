/**
 * What Claude Code may commit without being asked (ADR 0011, section 3 and the
 * addendum of 2026-11-23): each folder has its mode, and a page may choose
 * another for a folder that it inherits. All of it is the user's choice, kept
 * in this installation: no import brings any, and Claude Code cannot set it.
 */

import { ifThere } from "../agent/agent.ts";
import { invalid, oneOf } from "../error.ts";
import { contains, same } from "../folder-path.ts";
import {
  COMMIT_MODES,
  type CommitMode,
  type Folder,
  folderName,
  type Level,
  type Owner,
  ownerId,
  shortId,
} from "../model.ts";
import { currentOs } from "../paths.ts";
import { allFolders, folder, pageLevels, visibleFolders } from "../store/folders.ts";
import { sameOwner } from "../store/owners.ts";
import type { Store } from "../store/store.ts";

/** As kept in the store and in the ledger of a settings file. */
export interface CommitRules {
  mode: CommitMode;
  /** Commits carry the user's name alone. */
  as_user: boolean;
  /** Also on the default branch. */
  on_default: boolean;
}

export const MANUAL: CommitRules = { mode: "manual", as_user: false, on_default: false };

const RANK: Record<CommitMode, number> = { manual: 0, commit: 1, push: 2 };
export const isAutomatic = ({ mode }: Pick<CommitRules, "mode">) => mode !== "manual";
export const laxer = (a: CommitMode, b: CommitMode) => (RANK[a] >= RANK[b] ? a : b);
export const isLaxer = (a: CommitMode, b: CommitMode) => RANK[a] > RANK[b];

export const samePath = (a: string, b: string) => same(currentOs, a, b);

/** JSON that Acta wrote, or null. */
export function parsed<T>(text: string | null): T | null {
  try {
    return text === null ? null : (JSON.parse(text) as T);
  } catch {
    return null;
  }
}

// ---- the default in Settings ----

const AS_USER_KEY = "commit.as_user_default";
export const asUserDefault = (store: Store) => store.localValue(AS_USER_KEY) === "1";
export const setAsUserDefault = (store: Store, on: boolean) => store.setLocalValue(AS_USER_KEY, on ? "1" : null);

// ---- a folder's own ----

/** A path attached several times has one settings file: the strictest of its rows holds. */
export function rulesOf(store: Store, rows: readonly Folder[]): CommitRules {
  const mode = rows.map((f) => f.commitMode).sort((a, b) => RANK[a] - RANK[b])[0];
  if (!mode || mode === "manual") return MANUAL;
  const byDefault = asUserDefault(store);
  return {
    mode,
    as_user: rows.every((f) => f.commitAsUser ?? byDefault),
    on_default: rows.every((f) => f.commitOnDefault),
  };
}

export const foldersAt = (store: Store, path: string) => allFolders(store).filter((f) => samePath(f.path, path));

export interface FolderRules {
  path: string;
  name: string;
  rules: CommitRules;
}

/** What the user chose for the deepest attached folder around `dir` (stored form). */
export function chosenRules(store: Store, dir: string): FolderRules | null {
  const all = allFolders(store).flatMap((f) => {
    const depth = contains(currentOs, f.path, dir);
    return depth === null ? [] : [{ f, depth }];
  });
  const deepest = all.sort((a, b) => b.depth - a.depth)[0]?.f;
  if (!deepest) return null;
  const rows = foldersAt(store, deepest.path);
  const named = rows.find((f) => f.name.trim()) ?? deepest;
  return { path: deepest.path, name: folderName(named), rules: rulesOf(store, rows) };
}

// ---- a page's own, for a folder it inherits ----

export interface PageRules {
  mode: CommitMode;
  /** Null follows the default in Settings. */
  as_user: boolean | null;
  on_default: boolean;
}

const PAGE_PREFIX = "pagecommit.";
const LETTER: Record<Level, string> = { project: "p", epic: "e", topic: "t" };
/** `t12`: a page in the keys and the records of this feature. */
export const pageKey = ({ level, id }: Owner) => `${LETTER[level]}${id}`;
export function parsePageKey(text: string): Owner | null {
  const [, letter, id] = /^([pet])(\d{1,15})$/.exec(text) ?? [];
  const level = (Object.keys(LETTER) as Level[]).find((l) => LETTER[l] === letter);
  return level ? { level, id: Number(id) } : null;
}

const overrideKey = (owner: Owner, folderId: number) => `${PAGE_PREFIX}${pageKey(owner)}.${folderId}`;

export const pageRules = (store: Store, owner: Owner, folderId: number) =>
  parsed<PageRules>(store.localValue(overrideKey(owner, folderId)));

/** Null: what the page inherits. The folder's own settings file does not change. */
export function setPageRules(
  store: Store,
  { owner, folderId, rules }: { owner: Owner; folderId: number; rules: PageRules | null },
): void {
  if (rules) {
    oneOf("mode", rules.mode, COMMIT_MODES);
    if (![true, false, null].includes(rules.as_user) || typeof rules.on_default !== "boolean")
      throw invalid("bad rules");
  }
  const seen = visibleFolders(store, owner).find((f) => f.folder.id === folderId);
  if (!seen) throw invalid(`${ownerId(owner)} does not see ${shortId("folder", folderId)}`);
  if (sameOwner(seen.origin, owner)) {
    throw invalid(`${shortId("folder", folderId)} is ${ownerId(owner)}'s own folder: set its commit mode`);
  }
  store.setLocalValue(overrideKey(owner, folderId), rules && JSON.stringify(rules));
}

/** The folders a page sees, nearest first; null once the page is gone. */
export const seenFolders = (store: Store, owner: Owner) =>
  ifThere(() => visibleFolders(store, owner).map((f) => f.folder));

export const sees = (seen: readonly Folder[], path: string) => seen.some((f) => samePath(f.path, path));

export interface Effective {
  rules: CommitRules;
  /** The page whose choice it is; null is the folder's own setting. */
  from: Owner | null;
}

/**
 * What a page uses for the folder at `path`: the nearest choice made from the
 * page up to the level that owns the folder, else the folder's own setting.
 * `inherited` leaves out the page's own choice.
 */
export function effectiveRules(store: Store, owner: Owner, path: string, { inherited = false } = {}): Effective {
  const row = visibleFolders(store, owner).find((f) => samePath(f.folder.path, path))?.folder;
  if (!row) return { rules: rulesOf(store, foldersAt(store, path)), from: null };
  for (const { owner: level } of pageLevels(store, owner)) {
    if (sameOwner(level, row.owner)) break;
    if (inherited && sameOwner(level, owner)) continue;
    const own = overrideAt(store, level, path);
    if (!own) continue;
    const { mode, as_user, on_default } = own;
    const rules = mode === "manual" ? MANUAL : { mode, as_user: as_user ?? asUserDefault(store), on_default };
    return { rules, from: level };
  }
  return { rules: rulesOf(store, [row]), from: null };
}

/** The choice may be on another row of the same path. */
function overrideAt(store: Store, level: Owner, path: string): PageRules | null {
  for (const [id, text] of store.localValues(`${PAGE_PREFIX}${pageKey(level)}.`)) {
    const at = ifThere(() => folder(store, Number(id)));
    const rules = at && samePath(at.path, path) ? parsed<PageRules>(text) : null;
    if (rules) return rules;
  }
  return null;
}
