/**
 * Working folders (ADR 0008 and 0011): ordered lists on projects, epics and
 * topics, always inherited, one active folder a page, and the way back from a
 * directory to the deepest attached folder.
 */
import fs from "node:fs";
import { invalid, notFound, oneOf } from "../error.ts";
import { encodeIdentity, type KnownFolder, type Pass, readIdentitySync } from "../folder-identity.ts";
import { canonical, contains, normalize, same } from "../folder-path.ts";
import { writeLinkIndex } from "../link-index.ts";
import {
  type Author,
  COMMIT_MODES,
  type CommitMode,
  FOLDER_ICONS,
  type Folder,
  type Owner,
  ownerId,
  shortId,
  type Topic,
  type VisibleFolder,
} from "../model.ts";
import { currentOs } from "../paths.ts";
import { newUuid } from "../time.ts";
import { type OwnerRow, ownedBy, ownerIds, ownerOf, sameOwner, tableOf } from "./owners.ts";
import { epic, orderIndex, project, reorder, topic } from "./records.ts";
import { STAMP_COLS } from "./rows.ts";
import type { Store } from "./store.ts";

/** Local values kept by folder path, which follow the folder: `<prefix><path>`. */
export const AUTO_MEMORY_PREFIX = "automemory.";
export const CLAUDE_SETTINGS_PREFIX = "claudesettings.";
/** Local value of a folder's identity: `folderid.<id>`. Never exported, as a path means nothing elsewhere. */
const IDENTITY_PREFIX = "folderid.";

const COLS = `id, project_id AS projectId, epic_id AS epicId, topic_id AS topicId, path, position, name, icon,
  commit_mode AS commitMode, commit_as_user AS commitAsUser, commit_on_default AS commitOnDefault, ${STAMP_COLS}`;

type FolderRow = Omit<Folder, "owner" | "commitAsUser" | "commitOnDefault"> &
  OwnerRow & { commitAsUser: number | null; commitOnDefault: number };

function folderOf({ epicId, topicId, ...row }: FolderRow): Folder {
  return {
    ...row,
    owner: ownerOf({ projectId: row.projectId, epicId, topicId }),
    commitAsUser: row.commitAsUser === null ? null : row.commitAsUser !== 0,
    commitOnDefault: row.commitOnDefault !== 0,
  };
}

const samePath = (a: string, b: string) => same(currentOs, a, b);

/** The stored form of a folder the user picked. */
function stored(path: string): string {
  try {
    return canonical(path);
  } catch (error) {
    // The system's own message holds the path.
    const missing = (error as { code?: string }).code === "ENOENT";
    throw invalid(`cannot use this folder: ${missing ? "it does not exist" : "it is not a folder Acta can read"}`);
  }
}

export function folder(store: Store, id: number): Folder {
  const row = store.get<FolderRow>(`SELECT ${COLS} FROM folders WHERE id = ? AND deleted_at IS NULL`, id);
  if (!row) throw notFound(shortId("folder", id));
  return folderOf(row);
}

/** The owner's own folders, in order. */
export const folders = (store: Store, owner: Owner): Folder[] =>
  store
    .all<FolderRow>(
      `SELECT ${COLS} FROM folders WHERE ${ownedBy(owner.level)} AND deleted_at IS NULL ORDER BY position, id`,
      owner.id,
    )
    .map(folderOf);

export const allFolders = (store: Store): Folder[] =>
  store.all<FolderRow>(`SELECT ${COLS} FROM folders WHERE deleted_at IS NULL ORDER BY project_id, id`).map(folderOf);

/** Those of owners that are not in the trash, by themselves or with what holds them. */
const reachableFolders = (store: Store): Folder[] =>
  store
    .all<FolderRow>(
      `SELECT ${COLS} FROM folders WHERE deleted_at IS NULL
         AND EXISTS (SELECT 1 FROM projects p WHERE p.id = folders.project_id AND p.deleted_at IS NULL)
         AND NOT EXISTS (SELECT 1 FROM epics e WHERE e.id = folders.epic_id AND e.deleted_at IS NOT NULL)
         AND NOT EXISTS (SELECT 1 FROM topics t WHERE t.id = folders.topic_id AND t.deleted_at IS NOT NULL)
       ORDER BY id`,
    )
    .map(folderOf);

// ---- what a page sees ----

interface PageLevel {
  owner: Owner;
  activeFolderId: number | null;
}

/** The page and what is above it, nearest first. */
export function pageLevels(store: Store, owner: Owner): PageLevel[] {
  if (owner.level === "project") return [{ owner, activeFolderId: project(store, owner.id).activeFolderId }];
  const record = owner.level === "epic" ? epic(store, owner.id) : topic(store, owner.id);
  const epicId = "epicId" in record ? (record as Topic).epicId : null;
  const above: Owner = epicId === null ? { level: "project", id: record.projectId } : { level: "epic", id: epicId };
  return [{ owner, activeFolderId: record.activeFolderId }, ...pageLevels(store, above)];
}

/**
 * The page's own folders, then its epic's, then its project's, each in order;
 * a path found at two levels is listed once, at the nearest. The active one is
 * the page's choice while it sees that folder, else its first own folder, else
 * the one active a level above.
 */
export function visibleFolders(store: Store, owner: Owner): VisibleFolder[] {
  const levels = pageLevels(store, owner).map((level) => ({ ...level, own: folders(store, level.owner) }));
  const listed: VisibleFolder[] = [];
  let active: Folder | undefined;
  let inSight: Folder[] = [];
  for (const { activeFolderId, own } of levels.toReversed()) {
    inSight = [...inSight, ...own];
    active = inSight.find((f) => f.id === activeFolderId) ?? own[0] ?? active;
  }
  for (const { owner: origin, own } of levels) {
    for (const f of own) {
      if (listed.some((l) => samePath(l.folder.path, f.path))) continue;
      // The active one may be the hidden copy of this path at a higher level.
      listed.push({ folder: f, origin, active: active !== undefined && samePath(active.path, f.path) });
    }
  }
  return listed;
}

/** Null goes back to the default rule. */
export function setActiveFolder(
  store: Store,
  { owner, folderId }: { owner: Owner; folderId: number | null },
  author: Author,
): void {
  store.write(() => {
    const seen = pageLevels(store, owner).flatMap((level) => folders(store, level.owner));
    if (folderId !== null && !seen.some((f) => f.id === folderId)) {
      throw invalid(`${ownerId(owner)} does not see ${shortId("folder", folderId)}`);
    }
    store.run(
      `UPDATE ${tableOf(owner.level)} SET active_folder_id = ?, updated_at = ?, updated_by = ? WHERE id = ?`,
      folderId,
      Date.now(),
      author,
      owner.id,
    );
  });
}

// ---- edits ----

/** Attaches a folder at the end of the owner's list. */
export function addFolder(store: Store, { owner, path }: { owner: Owner; path: string }, author: Author): number {
  const at = stored(path);
  const id = attachStored(store, owner, at, author);
  rememberIdentity(store, id, at);
  return id;
}

/** The same for a path already in stored form, which need not exist here. */
export function attachStored(store: Store, owner: Owner, path: string, author: Author): number {
  const id = store.write(() => {
    const { projectId, epicId, topicId } = ownerIds(store, owner);
    const own = folders(store, owner);
    if (own.some((f) => samePath(f.path, path))) {
      throw invalid(`this folder is already attached to ${ownerId(owner)}`);
    }
    const now = Date.now();
    return store.run(
      `INSERT INTO folders (uuid, project_id, epic_id, topic_id, path, position, created_at, updated_at, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      newUuid(now),
      projectId,
      epicId,
      topicId,
      path,
      (own.at(-1)?.position ?? -1) + 1,
      now,
      now,
      author,
    ).id;
  });
  refreshLinkIndex(store);
  return id;
}

function update(store: Store, id: number, column: string, value: string, author: Author): void {
  store.write(() => {
    folder(store, id);
    store.run(
      `UPDATE folders SET ${column} = ?, updated_at = ?, updated_by = ? WHERE id = ?`,
      value,
      Date.now(),
      author,
      id,
    );
  });
}

/** An empty name follows the last segment of the path. */
export const setFolderName = (store: Store, { id, name }: { id: number; name: string }, author: Author) =>
  update(store, id, "name", name.trim(), author);

/** An empty icon is the automatic one. */
export const setFolderIcon = (store: Store, { id, icon }: { id: number; icon: Folder["icon"] }, author: Author) =>
  update(store, id, "icon", oneOf("icon", icon, ["", ...FOLDER_ICONS]), author);

export interface CommitSettings {
  id: number;
  mode: CommitMode;
  /** Null follows the default in Settings. */
  asUser: boolean | null;
  onDefault: boolean;
}

export function setCommitSettings(store: Store, input: CommitSettings, author: Author): void {
  if (author === "claude") throw invalid("Commit modes are set by the user in Acta.");
  const mode = oneOf("mode", input.mode, COMMIT_MODES);
  store.write(() => {
    folder(store, input.id);
    store.run(
      `UPDATE folders SET commit_mode = ?, commit_as_user = ?, commit_on_default = ?, updated_at = ?, updated_by = ?
       WHERE id = ?`,
      mode,
      input.asUser === null ? null : Number(input.asUser),
      Number(input.onDefault),
      Date.now(),
      author,
      input.id,
    );
  });
}

/** Up (negative) or down among the owner's folders, stopping at the ends. */
export function moveFolder(store: Store, { id, by }: { id: number; by: number }, author: Author): void {
  const record = { kind: "folder", id } as const;
  store.write(() => reorder(store, { record, index: orderIndex(store, record) + by }, author));
}

/** The other topics, or the other epics, that have the same folder: a session started there is about them all. */
export const alsoAttached = (store: Store, { owner, path }: Folder): Owner[] =>
  owner.level === "project"
    ? []
    : reachableFolders(store)
        .filter((f) => f.owner.level === owner.level && !sameOwner(f.owner, owner) && samePath(f.path, path))
        .map((f) => f.owner);

// ---- paths ----

const isHere = (path: string) => fs.statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;

export interface FolderPath {
  id: number;
  path: string;
}

/** Writes the paths, with the local values kept under the old ones. Only inside a `write`. */
function writePath(store: Store, id: number, path: string, author: Author): void {
  const old = folder(store, id).path;
  store.run("UPDATE folders SET path = ?, updated_at = ?, updated_by = ? WHERE id = ?", path, Date.now(), author, id);
  // Another folder now: its identity is read again.
  forgetIdentity(store, id);
  if (old === path) return;
  const kept = store.value("SELECT 1 FROM folders WHERE path = ? AND deleted_at IS NULL", old) !== undefined;
  for (const prefix of [AUTO_MEMORY_PREFIX, CLAUDE_SETTINGS_PREFIX]) {
    const value = store.localValue(prefix + old);
    if (value === null) continue;
    // A value the new path has already is its own: the old one stays where it was written.
    if (store.localValue(prefix + path) !== null) continue;
    store.setLocalValue(prefix + path, value);
    if (!kept) store.setLocalValue(prefix + old, null);
  }
}

/** Points a folder at another one that exists (Locate). */
export function setFolderPath(store: Store, { id, path }: FolderPath, author: Author): void {
  const at = stored(path);
  setFolderPaths(store, [{ id, path: at }], author);
  rememberIdentity(store, id, at);
}

/** Sets several paths, already in stored form, together. Nothing here looks at the disk. */
export function setFolderPaths(store: Store, changes: FolderPath[], author: Author): void {
  store.write(() => {
    for (const { id, path } of changes) {
      if (normalize(currentOs, path) !== path) {
        throw invalid(`${shortId("folder", id)}: path is not in stored form`);
      }
      writePath(store, id, path, author);
    }
    // Checked once all are written: two folders may trade places.
    for (const { id, path } of changes) {
      const own = folders(store, folder(store, id).owner);
      if (own.some((f) => f.id !== id && samePath(f.path, path))) {
        throw invalid(`${shortId("folder", id)}: the same folder is already attached here`);
      }
    }
  });
  refreshLinkIndex(store);
}

/** The undo of a Locate: the old path as it was, though nothing may be there. */
export function restoreFolderPath(store: Store, { id, path }: FolderPath, author: Author): void {
  if (typeof path !== "string" || !path) throw invalid(`${shortId("folder", id)}: a path is needed`);
  store.write(() => writePath(store, id, path, author));
  refreshLinkIndex(store);
}

/** The folders under `from` that are not found, and where they are under `to`. */
export function movable(store: Store, { from, to }: { from: string; to: string }): FolderPath[] {
  const root = normalize(currentOs, from);
  const changes: FolderPath[] = [];
  const all = allFolders(store);
  for (const { id, path, owner } of all) {
    if (contains(currentOs, root, path) === null || isHere(path)) continue;
    const rest = path.slice(root.length).replace(currentOs === "windows" ? /^[\\/]+/ : /^\/+/, "");
    try {
      const at = canonical(rest ? `${to}/${rest}` : to);
      // One its owner has there already stays as it is.
      if (!all.some((f) => sameOwner(f.owner, owner) && samePath(f.path, at))) changes.push({ id, path: at });
    } catch {
      // Not there: it stays "not found".
    }
  }
  return changes;
}

/** Moves them. Returns those moved. */
export function relocateFolders(store: Store, roots: { from: string; to: string }, author: Author): FolderPath[] {
  const changes = movable(store, roots);
  store.write(() => {
    for (const { id, path } of changes) writePath(store, id, path, author);
  });
  refreshLinkIndex(store);
  return changes;
}

// ---- following a folder that moved ----

/** A new row must not inherit the identity of an earlier one with its id. */
export const forgetIdentity = (store: Store, id: number) => store.setLocalValue(IDENTITY_PREFIX + id, null);

function rememberIdentity(store: Store, id: number, path: string): void {
  try {
    const identity = readIdentitySync(path);
    if (identity) store.setLocalValue(IDENTITY_PREFIX + id, encodeIdentity(identity));
  } catch {
    // The folder is attached all the same, and the monitor learns it later.
  }
}

export function monitoredFolders(store: Store): KnownFolder[] {
  const identities = store.localValues(IDENTITY_PREFIX);
  return allFolders(store).map(({ id, path }) => ({ id, path, identity: identities.get(String(id)) ?? null }));
}

/**
 * Writes what a pass found, for the folders still at the path it saw. One
 * whose new path is attached to the same owner already stays "not found".
 * Returns the folders followed.
 */
export function applyFolderPass(store: Store, { learned, followed }: Pick<Pass, "learned" | "followed">): number[] {
  if (learned.length === 0 && followed.length === 0) return [];
  const moved = store.write(() => {
    const now = new Map(allFolders(store).map((f) => [f.id, f]));
    for (const { id, path, identity } of learned) {
      if (now.get(id)?.path === path) store.setLocalValue(IDENTITY_PREFIX + id, identity);
    }
    for (const id of store.localValues(IDENTITY_PREFIX).keys()) {
      if (store.value("SELECT 1 FROM folders WHERE id = ?", Number(id)) === undefined)
        forgetIdentity(store, Number(id));
    }
    return followed.filter(({ id, from, to, identity }) => {
      const current = now.get(id);
      if (current?.path !== from || normalize(currentOs, to) !== to) return false;
      if (folders(store, current.owner).some((f) => f.id !== id && samePath(f.path, to))) return false;
      writePath(store, id, to, "human");
      store.setLocalValue(IDENTITY_PREFIX + id, identity);
      return true;
    });
  });
  if (moved.length > 0) refreshLinkIndex(store);
  return moved.map((f) => f.id);
}

// ---- from a directory to a record ----

export interface FolderResolution {
  /** The deepest attached folder that is the directory or holds it. */
  folder: string;
  projectId: number;
  epicId: number | null;
  topicId: number | null;
  /** The topics it could be, when the folder is attached to several. */
  candidates: number[];
}

const NEAREST: Owner["level"][] = ["topic", "epic", "project"];

/** What a session started in `dir`, outside Acta, is about. Null when nothing says so for certain. */
export function resolveFolder(store: Store, dir: string): FolderResolution | null {
  let at: string;
  try {
    at = canonical(dir);
  } catch {
    at = normalize(currentOs, dir);
  }
  const around = reachableFolders(store).flatMap((f) => {
    const depth = contains(currentOs, f.path, at);
    return depth === null ? [] : [{ ...f, depth }];
  });
  const deepest = Math.max(...around.map((f) => f.depth));
  const hits = around.filter((f) => f.depth === deepest);
  const [first] = hits;
  if (!first || hits.some((f) => f.projectId !== first.projectId)) return null;

  // The most specific level wins; only owners at that level can be several.
  const level = NEAREST.find((l) => hits.some((f) => f.owner.level === l));
  const owners = hits
    .map((f) => f.owner)
    .filter((o, i, all) => o.level === level && all.findIndex((x) => sameOwner(x, o)) === i);
  const epicOf = (o: Owner) => (o.level === "topic" ? topic(store, o.id).epicId : o.level === "epic" ? o.id : null);
  const epics = new Set(owners.map(epicOf));
  const topics = level === "topic" ? owners.map((o) => o.id) : [];
  return {
    folder: first.path,
    projectId: first.projectId,
    epicId: epics.size === 1 ? ([...epics][0] ?? null) : null,
    topicId: topics.length === 1 ? (topics[0] ?? null) : null,
    candidates: topics.length > 1 ? topics : [],
  };
}

// ---- the hooks' index ----

const failed = new WeakSet<Store>();

/**
 * Rewrites the file hooks look at first. Called after each change of the
 * folders, or of what holds them. A failure never undoes that change: hooks may
 * miss a folder until the next one, and `linkIndexFailed` says so.
 */
export function refreshLinkIndex(store: Store): boolean {
  try {
    const paths = reachableFolders(store).map((f) => f.path);
    writeLinkIndex(store.dir, currentOs, paths);
    failed.delete(store);
    return true;
  } catch {
    failed.add(store);
    return false;
  }
}

export const linkIndexFailed = (store: Store) => failed.has(store);
