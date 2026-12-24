/**
 * The commit rules of a session that Acta starts (ADR 0011, addendum of
 * 2026-11-23). Its page may want other rules than the folder's own file holds:
 * they go in a file of its own, passed with `--settings`. The launch is
 * recorded under its token, and only that record says which page a session
 * works for: a variable or a presence row, which a session can change, never
 * gets it a laxer mode.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DB_FILE } from "../db.ts";
import { invalid } from "../error.ts";
import { contains, storedForm } from "../folder-path.ts";
import { createPrivateDir } from "../fsutil.ts";
import type { Place } from "../git/guard.ts";
import { type GitInfo, inspect } from "../git/info.ts";
import { KEY_FILE } from "../keys.ts";
import { type CommitMode, folderName, type Owner } from "../model.ts";
import { currentOs } from "../paths.ts";
import type { Store } from "../store/store.ts";
import {
  type CommitRules,
  chosenRules,
  effectiveRules,
  type FolderRules,
  isAutomatic,
  isLaxer,
  laxer,
  MANUAL,
  pageKey,
  parsed,
  parsePageKey,
  seenFolders,
  sees,
} from "./commit-rules.ts";
import { ALLOW_COMMIT, ALLOW_PUSH, commitItems, DENY, settingsText, writeAtomic, writtenRules } from "./settings.ts";

const LAUNCH_PREFIX = "launch.";
const SESSIONS_DIR = "claude-sessions";
/** Working copies of attachments, opened in another application (ADR 0012). */
const OPEN_COPIES = "open";
const SNAPSHOTS = "snapshots";
const WEB_PROFILES = ["webview", "agent-browser"];

// ---- the file of a session ----

type Settings = Record<string, unknown> & { permissions?: Record<string, string[]> };

/**
 * What a session's file says when its page wants `rules` in a folder whose own
 * file grants `granted`: the rules, and a question for each thing that the
 * folder allows and the page does not, since `ask` wins over any `allow`.
 */
export function sessionSettings(rules: CommitRules, granted: CommitMode): Settings {
  const items = commitItems(rules);
  const names = (section: string) => items.filter((item) => item.in === section).map((item) => item.name);
  const ask = [
    ...(granted !== "manual" && rules.mode === "manual" ? ALLOW_COMMIT : []),
    ...(granted === "push" && rules.mode !== "push" ? [ALLOW_PUSH] : []),
  ];
  const permissions = Object.entries({ allow: names("allow"), deny: names("deny"), ask });
  const own = (section: string) =>
    Object.fromEntries(items.flatMap((i) => (i.in === section && "value" in i ? [[i.name, i.value]] : [])));
  const env = own("env");
  return {
    ...own("keys"),
    permissions: Object.fromEntries(permissions.filter(([, list]) => list.length > 0)),
    ...(Object.keys(env).length > 0 && { env }),
  };
}

/** For a session whose folder is no longer its page's. */
const strictSettings = (): Settings => ({
  permissions: { ask: [...ALLOW_COMMIT, ALLOW_PUSH], deny: [...DENY] },
});

/** The attachments opened in other applications are never Claude Code's. */
export function denyCopies(settings: Settings, dataDir: string): Settings {
  const at = rulePath(path.join(dataDir, OPEN_COPIES));
  const deny = [...(settings.permissions?.deny ?? []), ...["Read", "Edit", "Write"].map((tool) => `${tool}(${at}/**)`)];
  return { ...settings, permissions: { ...settings.permissions, deny } };
}

/** As permission rules write an absolute path: `//home/...`, `//c/Users/...`. */
export function rulePath(file: string): string {
  const text = file
    .replaceAll("\\", "/")
    .replace(/^\/\/\?\//, "")
    .replace(/\/+$/, "");
  return `/${text.replace(/^([a-z]):/i, (_, drive: string) => `/${drive.toLowerCase()}`)}`;
}

/**
 * The files of the data directory, denied to Claude Code's file tools by `acta
 * setup` (ADR 0018, 8). Against a careless read, not a wall: a command can
 * still open them. The plugin stays readable. Null when the path has a
 * character that a rule would take for a pattern.
 */
export function dataDirDenied(dataDir: string): string[] | null {
  const at = rulePath(dataDir);
  if (/[*?[\]()\\!#]/.test(at) || at.length < 3) return null;
  const extension = path.extname(DB_FILE);
  const files = [`*${extension}`, `*${extension}-*`, KEY_FILE];
  const names = [...files, ...[SNAPSHOTS, OPEN_COPIES, ...WEB_PROFILES].map((dir) => `${dir}/**`)];
  return ["Read", "Edit"].flatMap((tool) => names.map((name) => `${tool}(${at}/${name})`));
}

// ---- the record of a launch ----

/** An Acta process; with its start time, a process id used again is not taken for it. */
export interface AppInstance {
  pid: number;
  started: number;
}

/** As stored. */
interface LaunchRecord {
  page: string;
  /** Its working directory, stored form. */
  folder: string;
  /** What its settings allow there. */
  granted: CommitRules;
  file?: string;
  app?: AppInstance;
  /** Its folder left the page: the file asks for everything. */
  strict?: boolean;
}

const TOKEN = /^[\da-f-]+$/i;
const isRecord = (value: LaunchRecord | null): value is LaunchRecord =>
  typeof value?.page === "string" && typeof value.folder === "string" && typeof value.granted === "object";

function recordOf(text: string | null): LaunchRecord | null {
  const record = parsed<LaunchRecord>(text);
  return isRecord(record) ? record : null;
}

const fileOf = (store: Store, name: string) => path.join(store.dir, SESSIONS_DIR, path.basename(name));
const save = (store: Store, token: string, record: LaunchRecord) =>
  store.setLocalValue(LAUNCH_PREFIX + token, JSON.stringify(record));

/** Records a session about to start, and returns the settings file to pass it. `endSession` ends it. */
export function beginSession(
  store: Store,
  { token, page, folder, app }: { token: string; page: Owner; folder: string; app?: AppInstance },
): string {
  if (!TOKEN.test(token)) throw invalid("bad launch token");
  const at = storedForm(folder);
  const { rules } = effectiveRules(store, page, at);
  const settings = denyCopies(sessionSettings(rules, writtenRules(store, at)?.mode ?? "manual"), store.dir);
  const name = `${randomUUID()}.json`;
  createPrivateDir(path.join(store.dir, SESSIONS_DIR));
  fs.writeFileSync(fileOf(store, name), settingsText(settings), { mode: 0o600 });
  save(store, token, { page: pageKey(page), folder: at, granted: rules, file: name, ...(app && { app }) });
  return fileOf(store, name);
}

export function endSession(store: Store, token: string): void {
  const text = store.localValue(LAUNCH_PREFIX + token);
  if (text === null) return;
  const file = recordOf(text)?.file;
  if (file) fs.rmSync(fileOf(store, file), { force: true });
  store.setLocalValue(LAUNCH_PREFIX + token, null);
}

const ORPHAN_MS = 60_000;

/** When the app starts: forgets the sessions of an Acta that is gone, not those of another one that runs. */
export function endGoneSessions(store: Store, isAlive: (app: AppInstance) => boolean): void {
  const kept = new Set<string>();
  for (const [token, text] of store.localValues(LAUNCH_PREFIX)) {
    const record = recordOf(text);
    if (record?.app && isAlive(record.app)) kept.add(record.file ?? "");
    else endSession(store, token);
  }
  const dir = path.join(store.dir, SESSIONS_DIR);
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    const age = Date.now() - (fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0);
    // Another Acta may have just written one that it has not recorded yet.
    if (name.endsWith(".json") && !kept.has(name) && age > ORPHAN_MS) fs.rmSync(file, { force: true });
  }
}

/** After a change of the folders: a session whose folder left its page no longer commits by itself. */
export function restrictDetachedSessions(store: Store): void {
  for (const [token, text] of store.localValues(LAUNCH_PREFIX)) {
    const record = recordOf(text);
    if (!record || record.strict || isAttached(store, record)) continue;
    if (record.file) writeAtomic(fileOf(store, record.file), settingsText(denyCopies(strictSettings(), store.dir)));
    save(store, token, { ...record, strict: true });
  }
}

function isAttached(store: Store, { page, folder }: LaunchRecord): boolean {
  const owner = parsePageKey(page);
  const seen = owner && seenFolders(store, owner);
  return seen ? sees(seen, folder) : false;
}

/** Whether a session started now would have other rules than `token` has: "Restart in". */
export function rulesChanged(store: Store, token: string): boolean {
  const record = recordOf(store.localValue(LAUNCH_PREFIX + token));
  const page = record && parsePageKey(record.page);
  if (!record || !page) return false;
  if (record.strict || !isAttached(store, record)) return true;
  const { mode, as_user, on_default } = effectiveRules(store, page, record.folder).rules;
  const { granted } = record;
  return mode !== granted.mode || as_user !== granted.as_user || on_default !== granted.on_default;
}

// ---- which rules hold in a directory ----

export type SessionPage =
  /** Started outside Acta: the folder's own rules. */
  | { kind: "outside" }
  | { kind: "launched"; page: Owner; folder: string; granted: CommitRules }
  /** A token that Acta has no record of: the strictest answer. */
  | { kind: "unknown" };

/** From the `ACTA_LAUNCH` token, and nothing else. */
export function sessionPage(store: Store, token: string | null): SessionPage {
  if (!token) return { kind: "outside" };
  const record = recordOf(store.localValue(LAUNCH_PREFIX + token));
  const page = record && parsePageKey(record.page);
  return record && page
    ? { kind: "launched", page, folder: record.folder, granted: record.granted }
    : { kind: "unknown" };
}

/** What the user chose for this session in `dir`: what the briefing says. */
export function rulesForSession(store: Store, dir: string, session: SessionPage): FolderRules | null {
  const here = chosenRules(store, dir);
  if (!here || session.kind === "outside") return here;
  if (session.kind === "unknown") return { ...here, rules: MANUAL };
  const seen = seenFolders(store, session.page);
  if (!seen) return { ...here, rules: MANUAL };
  return sees(seen, here.path) ? { ...here, rules: effectiveRules(store, session.page, here.path).rules } : here;
}

/** The folder's rules, or what its file still holds when that is laxer and could not be changed. */
function enforcedRules(store: Store, { path: at, rules }: FolderRules): CommitRules {
  const written = writtenRules(store, at);
  if (!written || !isLaxer(written.mode, rules.mode)) return rules;
  return { ...written, on_default: written.on_default && rules.on_default };
}

interface View {
  folder: FolderRules;
  permitted: CommitMode;
  granted: CommitMode;
}

function guardView(store: Store, dir: string, session: SessionPage): View | null {
  const here = chosenRules(store, dir);
  if (session.kind === "outside") {
    const rules = here && enforcedRules(store, here);
    return rules && { folder: { ...here, rules }, permitted: rules.mode, granted: rules.mode };
  }
  // Every commit and push is asked, none goes to the default branch.
  const asked = (folder: Omit<FolderRules, "rules">, granted: CommitMode): View => ({
    folder: { ...folder, rules: { ...MANUAL, mode: granted } },
    permitted: "manual",
    granted,
  });
  if (session.kind === "unknown") return here && asked(here, "push");
  const file = writtenRules(store, session.folder)?.mode ?? "manual";
  const granted = laxer(session.granted.mode, file);
  if (!here) {
    // Detached since: its files may still allow what nobody chose any more.
    const inside = contains(currentOs, session.folder, dir) !== null;
    const name = folderName({ name: "", path: session.folder });
    return inside && isAutomatic({ mode: granted }) ? asked({ path: session.folder, name }, granted) : null;
  }
  const seen = seenFolders(store, session.page);
  if (!seen) return asked(here, "push");
  const rules = sees(seen, here.path)
    ? effectiveRules(store, session.page, here.path).rules
    : enforcedRules(store, here);
  return { folder: { ...here, rules }, permitted: rules.mode, granted: laxer(granted, rules.mode) };
}

/** What the `pre-git` guard is told of a directory. */
export async function placeForGuard(store: Store, dir: string, session: SessionPage): Promise<Place> {
  const view = guardView(store, storedForm(dir), session);
  if (!view) return { kind: "unlinked" };
  const { folder, permitted, granted } = view;
  const git: GitInfo | null = await inspect(dir);
  const { mode, on_default } = folder.rules;
  return { kind: "folder", name: folder.name, mode, onDefault: on_default, git, permitted, granted };
}
