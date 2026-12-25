/** Where a session works, and who else works there (ADR 0015, 4 to 6). */
import { contains } from "../folder-path.ts";
import { type GitInfo, inspect } from "../git/info.ts";
import { shortId } from "../model.ts";
import { currentOs } from "../paths.ts";
import { KB_RECENT, Presence } from "../presence.ts";
import { allFolders } from "../store/folders.ts";
import type { KbContext, KbPlace } from "../store/kb.ts";
import type { Store } from "../store/store.ts";
import type { Agent } from "./agent.ts";
import { lookupDirs, type Session } from "./session.ts";

export const ALSO_OPEN_MS = 10 * 60_000;

/** The attached folder around the session's directory, or around its main checkout. */
export interface WorkPlace {
  folderId: number;
  /** The worktree's root, else the folder. */
  root: string;
  git: GitInfo | null;
}

/** Null outside the attached folders of its project. */
export async function workPlace({ store, session }: Agent): Promise<WorkPlace | null> {
  const { projectId, dir } = session;
  if (projectId === null || dir === null) return null;
  const folders = allFolders(store).filter((f) => f.projectId === projectId);
  for (const at of await lookupDirs(dir)) {
    const [deepest] = folders
      .flatMap((folder) => {
        const depth = contains(currentOs, folder.path, at);
        return depth === null ? [] : [{ folder, depth }];
      })
      .sort((a, b) => b.depth - a.depth || b.folder.id - a.folder.id);
    if (deepest) {
      const git = await inspect(dir);
      return { folderId: deepest.folder.id, root: git?.root ?? deepest.folder.path, git };
    }
  }
  return null;
}

/** What lists of knowledge rank by. */
export async function kbPlace(agent: Agent): Promise<KbPlace> {
  const at = await workPlace(agent);
  return { folderId: at?.folderId ?? null, branch: at?.git?.branch ?? null };
}

/** Where a write comes from: kept with every one, so no tool asks for it. */
export async function writeContext({ session }: Agent): Promise<KbContext> {
  const { sessionId, focus, dir } = session;
  return {
    session: sessionId,
    topicId: focus?.level === "topic" ? focus.id : null,
    branch: (dir === null ? null : await inspect(dir))?.branch ?? null,
  };
}

/** Remembers that the session read or wrote an entry. */
export function touch(session: Session, id: number, rev: number): void {
  const others = session.touched.filter((t) => t.id !== id);
  session.touched = [{ id, rev, at: Date.now() }, ...others].slice(0, KB_RECENT);
}

export function withPresence<T>(store: Store, use: (presence: Presence) => T): T {
  const presence = store.openBeside((dir, key) => new Presence(dir, key));
  try {
    return use(presence);
  } finally {
    presence.close();
  }
}

/** For an answer that presence only completes: null when it does not open or answer. */
export function askPresence<T>(store: Store, ask: (presence: Presence) => T): T | null {
  try {
    return withPresence(store, ask);
  } catch {
    return null;
  }
}

/** `K-4 is also open in a session on T-51 (2 min ago).`, or null. */
export function alsoOpen({ store, session }: Agent, id: number): string | null {
  const now = Date.now();
  const others = askPresence(store, (p) => p.kbTouchedElsewhere(session.sessionId, id, now - ALSO_OPEN_MS, now));
  const [last] = others ?? [];
  if (!last) return null;
  const on = last.worksOn === null ? "" : ` on ${last.worksOn}`;
  return `${shortId("kb", id)} is also open in a session${on} (${ago(now - last.at)} ago).`;
}

/** `40 s`, `3 min`, `2 h`, `5 d`. */
export function ago(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1_000));
  if (s < 60) return `${s} s`;
  if (s < 3_600) return `${Math.floor(s / 60)} min`;
  return s < 86_400 ? `${Math.floor(s / 3_600)} h` : `${Math.floor(s / 86_400)} d`;
}
