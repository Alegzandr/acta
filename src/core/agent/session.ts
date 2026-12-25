/**
 * What an agent's session is about (ADR 0005 "Binding", ADR 0008): its project
 * and its focus, a topic or an epic. In order: the `ACTA_*` variables of
 * Acta's terminal, the focus saved for this session of the agent, the one saved
 * for this worktree and branch, the deepest linked folder around the directory
 * it started in (for a linked worktree, also around the main checkout).
 */

import { isProvider, type Provider } from "../../shared/providers.ts";
import type { IsoDate } from "../date.ts";
import { today } from "../date.ts";
import { ActaError, notFound } from "../error.ts";
import { storedForm } from "../folder-path.ts";
import { inspect } from "../git/info.ts";
import { readLinkIndex } from "../link-index.ts";
import { type Author, type Owner, ownerId, parseShortId } from "../model.ts";
import { currentOs } from "../paths.ts";
import type { KbTouch } from "../presence.ts";
import { type FolderResolution, resolveFolder } from "../store/folders.ts";
import { placeOfOwner } from "../store/owners.ts";
import type { Store } from "../store/store.ts";
import { MS_PER_DAY } from "../time.ts";
import { GitCache } from "./git-flags.ts";

/** What a process knows of its session when it starts. */
export interface Launch {
  provider: Provider;
  dir: string | null;
  /** The agent's own. */
  sessionId: string | null;
  /** `ACTA_PROJECT`, `ACTA_EPIC`, `ACTA_TOPIC`: ids as given. */
  project: string | null;
  epic: string | null;
  topic: string | null;
  /** `ACTA_LAUNCH`: names the Acta terminal that started it. */
  token: string | null;
  /** `ACTA_INSTANCE`: the number of that terminal on its page, "Claude 2". */
  instance: number | null;
}

/**
 * Any variable of an agent's counts: clearing `CLAUDECODE` alone does not make
 * a call the user's. A guard rail, not a boundary (SECURITY.md). The other two
 * are looked for first: Claude Code may run them, with its own variables there.
 */
export function agentIn(env: NodeJS.ProcessEnv): Provider | null {
  if (env.CODEX_THREAD_ID || env.CODEX_SESSION_ID) return "codex";
  if (env.ANTIGRAVITY_CONVERSATION_ID) return "gemini";
  if (env.CLAUDECODE === "1" || env.CLAUDE_CODE_ENTRYPOINT || env.CLAUDE_PROJECT_DIR) return "claude";
  return isProvider(env.ACTA_AGENT) ? env.ACTA_AGENT : null;
}

const SESSION_ID: Record<Provider, string> = {
  claude: "CLAUDE_CODE_SESSION_ID",
  codex: "CODEX_THREAD_ID",
  gemini: "ANTIGRAVITY_CONVERSATION_ID",
};

/** From the environment the agent gives its MCP servers, its hooks and the commands it runs. */
export function launchFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  cwd = process.cwd(),
  provider: Provider = agentIn(env) ?? "claude",
): Launch {
  const value = (name: string) => env[name]?.trim() || null;
  const instance = value("ACTA_INSTANCE");
  return {
    provider,
    dir: (provider === "claude" ? value("CLAUDE_PROJECT_DIR") : null) ?? cwd,
    sessionId: value(SESSION_ID[provider]),
    project: value("ACTA_PROJECT"),
    epic: value("ACTA_EPIC"),
    topic: value("ACTA_TOPIC"),
    token: value("ACTA_LAUNCH"),
    instance: instance && /^\d{1,9}$/.test(instance) ? Number(instance) : null,
  };
}

/** Where to look for a linked folder: the directory, then the main checkout of its worktree. */
export async function lookupDirs(dir: string | null): Promise<string[]> {
  if (dir === null) return [];
  const mainRoot = (await inspect(dir))?.mainRoot;
  return [...new Set([dir, ...(mainRoot ? [mainRoot] : [])].map(storedForm))];
}

/**
 * Whether the database is worth opening for this session: `ACTA_*` say so, or
 * the hooks' index knows its folder. It reads that one file, so that other
 * repositories never wait for a key (ADR 0005, section 6).
 */
export async function worthOpening(launch: Launch, dataDir: string): Promise<boolean> {
  if (launch.project ?? launch.epic ?? launch.topic) return true;
  const index = readLinkIndex(dataDir);
  return index?.matches(currentOs, await lookupDirs(launch.dir)) ?? false;
}

export interface Session {
  author: Author;
  provider: Provider;
  /** Null: the folder is not linked, and every tool says so. */
  projectId: number | null;
  /** A topic or an epic; null is the project. */
  focus: Owner | null;
  sessionId: string | null;
  /** `<worktree root>|<branch>`: what the last focus is also saved for. */
  worktree: string | null;
  /** The topics a folder linked to several could mean. */
  candidates: number[];
  /** Where the agent runs. */
  dir: string | null;
  /** Started by a terminal of Acta. */
  token: string | null;
  instance: number | null;
  /** The page of that terminal: the session is shown there whatever its focus becomes. */
  page: { projectId: number; focus: Owner | null } | null;
  /** The entries it read or wrote last, the newest first (ADR 0015, 6). */
  touched: KbTouch[];
  /** Entries a refusal named: a later edit of one means that it helped. */
  warned: Set<number>;
  git: GitCache;
  /** The local day. */
  today(): IsoDate;
}

export function unboundSession(author: Author, launch?: Partial<Launch>): Session {
  return {
    author,
    provider: launch?.provider ?? "claude",
    projectId: null,
    focus: null,
    sessionId: launch?.sessionId ?? null,
    worktree: null,
    candidates: [],
    dir: launch?.dir ?? null,
    token: launch?.token ?? null,
    instance: null,
    page: null,
    touched: [],
    warned: new Set(),
    git: new GitCache(),
    today,
  };
}

/** `T-42`, `E-7` or `P-1`; the letter is required. */
export function parseOwner(text: string): Owner | null {
  for (const level of ["topic", "epic", "project"] as const) {
    const id = text.includes("-") ? parseShortId(level, text) : null;
    if (id !== null) return { level, id };
  }
  return null;
}

/** The project of a live record, or null. */
function projectOf(store: Store, owner: Owner): number | null {
  try {
    return placeOfOwner(store, owner).projectId;
  } catch (error) {
    if (error instanceof ActaError && error.code === "not_found") return null;
    throw error;
  }
}

function fromVariables(store: Store, launch: Launch): Pick<Session, "projectId" | "focus"> {
  const live = (level: Owner["level"], text: string | null) => {
    const id = text === null ? null : parseShortId(level, text);
    const projectId = id === null ? null : projectOf(store, { level, id });
    return id === null || projectId === null ? null : { projectId, owner: { level, id } };
  };
  const focus = live("topic", launch.topic) ?? live("epic", launch.epic);
  const projectId = focus?.projectId ?? live("project", launch.project)?.projectId ?? null;
  return { projectId, focus: focus?.owner ?? null };
}

const DIR_KEY = "agent.dir.";

/**
 * Gemini starts its hooks and servers in the plugin's folder: the hook that is
 * told where the session works leaves it for the server.
 */
export function saveSessionDir(store: Store, id: string, dir: string, now = Date.now()): void {
  if (store.localValue(DIR_KEY + id)?.endsWith(` ${dir}`)) return;
  store.write(() => {
    for (const [other, saved] of store.localValues(DIR_KEY)) {
      if (now - Number(saved.split(" ", 1)[0]) > SESSION_FOCUS_MS) store.setLocalValue(DIR_KEY + other, null);
    }
    store.setLocalValue(DIR_KEY + id, `${now} ${dir}`);
  });
}

export function sessionDir(store: Store, id: string): string | null {
  const saved = store.localValue(DIR_KEY + id);
  return saved === null ? null : saved.slice(saved.indexOf(" ") + 1);
}

/** Where the session works, for a server that was started elsewhere. */
export const placed = (store: Store, launch: Launch): Launch =>
  launch.provider === "gemini" ? { ...launch, dir: launch.sessionId && sessionDir(store, launch.sessionId) } : launch;

const SESSION_KEY = "focus.session.";
const WORKTREE_KEY = "focus.worktree.";
const SESSION_FOCUS_MS = 30 * MS_PER_DAY;

export async function resolveSession(store: Store, launch: Launch, author: Author): Promise<Session> {
  const session: Session = { ...unboundSession(author, launch), ...fromVariables(store, launch) };
  if (launch.token !== null) {
    const { projectId, focus } = session;
    session.page = projectId === null ? null : { projectId, focus };
    session.instance = launch.instance;
  }

  let folder: FolderResolution | null = null;
  if (launch.dir !== null) {
    const info = await inspect(launch.dir);
    folder = resolveFolder(store, launch.dir) ?? (info?.mainRoot ? resolveFolder(store, info.mainRoot) : null);
    session.worktree = info
      ? `${storedForm(info.root)}|${info.branch ?? "-"}`
      : (folder?.folder ?? storedForm(launch.dir));
  }
  session.projectId ??= folder?.projectId ?? null;
  // A saved focus never links a session: only variables and folders do.
  session.focus ??= savedFocus(store, session);
  if (session.focus === null && folder && folder.projectId === session.projectId) {
    const { topicId, epicId, candidates } = folder;
    if (topicId !== null) session.focus = { level: "topic", id: topicId };
    else if (epicId !== null) session.focus = { level: "epic", id: epicId };
    session.candidates = candidates;
  }
  return session;
}

function savedFocus(store: Store, { sessionId, worktree, projectId }: Session): Owner | null {
  if (projectId === null) return null;
  const keys = [sessionId && SESSION_KEY + sessionId, worktree && WORKTREE_KEY + worktree].filter(Boolean) as string[];
  for (const key of keys) {
    const owner = parseOwner(store.localValue(key)?.split(" ", 1)[0] ?? "");
    if (owner && owner.level !== "project" && projectOf(store, owner) === projectId) return owner;
  }
  return null;
}

/** Moves the focus and saves it. A project takes it away. */
export function setFocus(store: Store, session: Session, owner: Owner): void {
  const projectId = projectOf(store, owner);
  if (projectId === null) throw notFound(ownerId(owner));
  session.projectId = projectId;
  session.focus = owner.level === "project" ? null : owner;
  session.candidates = [];
  saveFocus(store, session);
}

/** `/clear` gives the same process a new session id: the focus goes with it. */
export function adoptSessionId(store: Store, session: Session, id: string): void {
  if (!id || session.sessionId === id) return;
  session.sessionId = id;
  if (session.focus) saveFocus(store, session);
}

function saveFocus(store: Store, { focus, sessionId, worktree }: Session): void {
  const value = focus && ownerId(focus);
  const now = Date.now();
  store.write(() => {
    if (sessionId) {
      store.setLocalValue(SESSION_KEY + sessionId, value && `${value} ${now}`);
      for (const [id, saved] of store.localValues(SESSION_KEY)) {
        // One without a time was written before times were kept.
        if (!(now - Number(saved.split(" ")[1] ?? 0) <= SESSION_FOCUS_MS)) store.setLocalValue(SESSION_KEY + id, null);
      }
    }
    if (worktree) store.setLocalValue(WORKTREE_KEY + worktree, value);
  });
}

/** What the agent and Acta's terminal set for this session alone, and Anthropic's credentials. */
export const isOfSession = (name: string): boolean =>
  /^(?:CLAUDECODE$|CLAUDE_CODE_|CLAUDE_PLUGIN_|CLAUDE_PROJECT_DIR$|CLAUDE_ENV_FILE$|ANTHROPIC_|MCP_|CODEX_(?:THREAD|SESSION)_ID$|ANTIGRAVITY_CONVERSATION_ID$)/i.test(
    name,
  ) || /^ACTA_(?:PROJECT|EPIC|TOPIC|TERMINAL|LAUNCH|INSTANCE|AGENT)$/i.test(name);
