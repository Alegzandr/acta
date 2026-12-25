/**
 * The one writer of a folder's `.claude/settings.local.json` (ADR 0011; ADR
 * 0005, auto memory). It adds only what is absent and never changes what the
 * user set. A ledger, one value per folder in this installation, says exactly
 * what Acta added, so that it takes out only that. A file that git tracks is
 * never written, and one that Acta created is kept out of commits.
 */
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { invalid } from "../error.ts";
import { contains, storedForm } from "../folder-path.ts";
import { isTracked } from "../git/actions.ts";
import { type GitInfo, inspect } from "../git/info.ts";
import { GitError } from "../git/run.ts";
import { currentOs } from "../paths.ts";
import { AUTO_MEMORY_PREFIX, allFolders, CLAUDE_SETTINGS_PREFIX } from "../store/folders.ts";
import type { Store } from "../store/store.ts";
import { withoutBom } from "../text.ts";
import { type CommitRules, foldersAt, isAutomatic, MANUAL, parsed, rulesOf, samePath } from "./commit-rules.ts";

export const LOCAL_SETTINGS = ".claude/settings.local.json";

// ---- what Acta adds ----

export const ALLOW_COMMIT = ["Bash(git add *)", "Bash(git commit *)"];
export const ALLOW_PUSH = "Bash(git push)";
export const DENY = [
  "Bash(git * --no-verify*)",
  "Bash(git push *--force*)",
  "Bash(git push -f*)",
  "Bash(git push * -f*)",
];
/** A push never waits for a sign-in that nobody sees. */
export const PUSH_ENV: Record<string, string> = { GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" };
const AUTO_MEMORY = "autoMemoryEnabled";
/** No line of Claude Code's in a commit or a pull request. */
const ATTRIBUTION = { commit: "", pr: "", sessionUrl: false };
const KEYS: Record<string, unknown> = { [AUTO_MEMORY]: false, attribution: ATTRIBUTION };

/** One thing in the file. Its label is what the ledger and an outcome call it. */
type Item =
  | { in: "keys"; name: string; value: unknown }
  | { in: "allow" | "deny"; name: string }
  | { in: "env"; name: string; value: string };
type Section = Item["in"];
const SECTIONS: Section[] = ["keys", "allow", "deny", "env"];

const labelOf = (section: Section, name: string) =>
  section === "keys" ? name : section === "env" ? `env.${name}` : `${section}:${name}`;

/** What the commit rules need, in writing order. */
export function commitItems(rules: CommitRules): Item[] {
  if (!isAutomatic(rules)) return [];
  const push = rules.mode === "push";
  const allow = push ? [...ALLOW_COMMIT, ALLOW_PUSH] : ALLOW_COMMIT;
  return [
    ...allow.map((name) => ({ in: "allow" as const, name })),
    ...DENY.map((name) => ({ in: "deny" as const, name })),
    ...(push ? Object.entries(PUSH_ENV).map(([name, value]) => ({ in: "env" as const, name, value })) : []),
    ...(rules.as_user ? [{ in: "keys" as const, name: "attribution", value: ATTRIBUTION }] : []),
  ];
}

// ---- the ledger ----

type Json = Record<string, unknown>;

/** As stored since Acta 0.6: a field that is absent is empty. */
interface Ledger {
  /** Acta created the file, and the directory. */
  created: boolean;
  dir_created: boolean;
  keys: string[];
  allow: string[];
  deny: string[];
  env: string[];
  /** Containers that Acta created: they go once they are empty. */
  made: string[];
  /** What the user took out of the file: not added again while it stays wanted. */
  user_removed: string[];
  auto_memory_off: boolean;
  commit: CommitRules | null;
}

const EMPTY: Ledger = {
  ...{ created: false, dir_created: false, auto_memory_off: false, commit: null },
  ...{ keys: [], allow: [], deny: [], env: [], made: [], user_removed: [] },
};

const holdsNothing = (ledger: Ledger) =>
  SECTIONS.every((section) => ledger[section].length === 0) && ledger.made.length === 0;

/** The key of the folder's ledger, whatever the case its path was written in. */
function ledgerKey(store: Store, folder: string): string {
  const at = storedForm(folder);
  if (store.localValue(CLAUDE_SETTINGS_PREFIX + at) !== null) return CLAUDE_SETTINGS_PREFIX + at;
  const known = [...store.localValues(CLAUDE_SETTINGS_PREFIX).keys()].find((p) => samePath(p, at));
  return CLAUDE_SETTINGS_PREFIX + (known ?? at);
}

function readLedger(store: Store, folder: string): Ledger | null {
  const text = store.localValue(ledgerKey(store, folder));
  return text === null ? null : { ...structuredClone(EMPTY), ...parsed<Partial<Ledger>>(text) };
}

function saveLedger(store: Store, folder: string, ledger: Ledger): void {
  const isEmpty = holdsNothing(ledger) && !ledger.auto_memory_off && !ledger.commit;
  store.setLocalValue(ledgerKey(store, folder), isEmpty ? null : JSON.stringify(ledger));
}

/** The commit rules that the folder's file may still hold. */
export const writtenRules = (store: Store, folder: string) => readLedger(store, folder)?.commit ?? null;

/** Versions before 0.6 kept a marker for auto memory alone. */
function takeOldMarkers(store: Store): void {
  for (const [folder, how] of store.localValues(AUTO_MEMORY_PREFIX)) {
    store.write(() => {
      const ledger = readLedger(store, folder) ?? structuredClone(EMPTY);
      ledger.auto_memory_off = true;
      ledger.created ||= how === "created";
      if (!ledger.keys.includes(AUTO_MEMORY)) ledger.keys.push(AUTO_MEMORY);
      saveLedger(store, folder, ledger);
      store.setLocalValue(AUTO_MEMORY_PREFIX + folder, null);
    });
  }
}

// ---- editing the text ----

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Where the items of a section are, or undefined. Refuses a file whose shape is not Claude Code's. */
function container(file: Json, section: Section): Json | unknown[] | undefined {
  if (section === "keys") return file;
  if (section === "env") {
    const { env } = file;
    if (env !== undefined && !isObject(env)) throw invalid(`env in ${LOCAL_SETTINGS} is not an object`);
    return env;
  }
  const { permissions } = file;
  if (permissions === undefined) return undefined;
  if (!isObject(permissions)) throw invalid(`permissions in ${LOCAL_SETTINGS} is not an object`);
  const list = permissions[section];
  if (list !== undefined && !Array.isArray(list)) {
    throw invalid(`permissions.${section} in ${LOCAL_SETTINGS} is not a list`);
  }
  return list;
}

function valueIn(file: Json, section: Section, name: string): unknown {
  const at = container(file, section);
  if (Array.isArray(at)) return at.includes(name) ? true : undefined;
  return at?.[name];
}

const actaValue = (section: Section, name: string) =>
  section === "keys" ? KEYS[name] : section === "env" ? PUSH_ENV[name] : true;

function drop(file: Json, section: Section, name: string): void {
  const at = container(file, section);
  if (Array.isArray(at)) at.splice(0, at.length, ...at.filter((rule) => rule !== name));
  else if (at) delete at[name];
}

function add(file: Json, ledger: Ledger, item: Item): void {
  const make = (parent: Json, name: string, label: string, value: unknown) => {
    if (parent[name] !== undefined) return;
    parent[name] = value;
    ledger.made.push(label);
  };
  if (item.in === "env") make(file, "env", "env", {});
  if (item.in === "allow" || item.in === "deny") {
    make(file, "permissions", "permissions", {});
    make(file.permissions as Json, item.in, `permissions.${item.in}`, []);
  }
  const at = container(file, item.in);
  if (Array.isArray(at)) at.push(item.name);
  else if (at && "value" in item) at[item.name] = structuredClone(item.value);
}

export interface Outcome {
  added: string[];
  removed: string[];
  /** Where the user's own value decides. */
  userKept: string[];
  /** Git tracks the file, so nothing was written: Claude Code asks before each commit. */
  tracked: boolean;
  /** The file was created, and may show as untracked. */
  excludeFailed: boolean;
}

const nothingDone = (): Outcome => ({ added: [], removed: [], userKept: [], tracked: false, excludeFailed: false });
export const changed = ({ added, removed }: Outcome) => added.length > 0 || removed.length > 0;

/** Brings `file` and `ledger` to the items wanted. */
function edit(file: Json, ledger: Ledger, items: Item[], outcome: Outcome): void {
  for (const section of SECTIONS) container(file, section);
  const wanted = new Set(items.map((item) => labelOf(item.in, item.name)));
  for (const section of SECTIONS) {
    ledger[section] = ledger[section].filter((name) => {
      const label = labelOf(section, name);
      const now = valueIn(file, section, name);
      if (now === undefined) {
        if (wanted.has(label)) ledger.user_removed.push(label);
        return false;
      }
      // Changed by the user, it is theirs.
      if (!isDeepStrictEqual(now, actaValue(section, name))) return false;
      if (wanted.has(label)) return true;
      drop(file, section, name);
      outcome.removed.push(label);
      return false;
    });
  }
  ledger.user_removed = [...new Set(ledger.user_removed)].filter((label) => wanted.has(label));

  for (const item of items) {
    const label = labelOf(item.in, item.name);
    if (ledger.user_removed.includes(label) || ledger[item.in].includes(item.name)) continue;
    const now = valueIn(file, item.in, item.name);
    if (now === undefined) {
      add(file, ledger, item);
      ledger[item.in].push(item.name);
      outcome.added.push(label);
    } else if (!isDeepStrictEqual(now, actaValue(item.in, item.name))) outcome.userKept.push(label);
  }

  ledger.made = ["permissions.allow", "permissions.deny", "permissions", "env"].filter((label) => {
    if (!ledger.made.includes(label)) return false;
    const [name = "", inner] = label.split(".");
    const parent = inner ? file[name] : file;
    const at = isObject(parent) ? parent[inner ?? name] : undefined;
    if (at === undefined) return false;
    if (typeof at !== "object" || at === null || Object.keys(at).length > 0) return true;
    delete (parent as Json)[inner ?? name];
    return false;
  });
}

// ---- the file ----

/** A `.claude` that leads out of the folder would put commit rules in another repository. */
function refuseLinks(folder: string): void {
  const dir = path.join(folder, ".claude");
  for (const file of [dir, path.join(folder, LOCAL_SETTINGS)]) {
    if (fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw invalid(`${LOCAL_SETTINGS} goes through a link; not written`);
    }
  }
  if (!fs.existsSync(dir)) return;
  const [inside, outside] = [fs.realpathSync.native(dir), fs.realpathSync.native(folder)];
  if (contains(currentOs, outside, inside) === null) {
    throw invalid(`${LOCAL_SETTINGS} is outside the folder; not written`);
  }
}

/** Null when there is no file. */
function readSettings(file: string, name: string): Json | null {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return null;
    throw invalid(`cannot read ${name}: ${code}`);
  }
  const value = parsed<unknown>(withoutBom(text));
  if (!isObject(value)) throw invalid(`${name} is not a JSON object`);
  return value;
}

/** Through a temporary file beside it, with the permissions it had. */
function replaceFile(file: string, text: string): void {
  const temporary = path.join(path.dirname(file), `.${path.basename(file)}.acta-tmp-${process.pid}`);
  try {
    fs.writeFileSync(temporary, text);
    const mode = fs.statSync(file, { throwIfNoEntry: false })?.mode;
    if (mode !== undefined) fs.chmodSync(temporary, mode);
    fs.renameSync(temporary, file);
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    throw error;
  }
}

/** For the user's own settings: they may be a link to their dotfiles, which stays one. */
export function writeAtomic(file: string, text: string): void {
  const isLink = fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink();
  replaceFile(isLink ? fs.realpathSync(file) : file, text);
}

export const settingsText = (settings: Json) => `${JSON.stringify(settings, null, 2)}\n`;

/**
 * A line in the repository's own `info/exclude`, never in a file that is
 * committed. True when it is there, or not needed.
 */
function exclude(folder: string, git: GitInfo | null): boolean {
  if (!git) return true;
  const [root, at] = [storedForm(git.root), storedForm(folder)];
  if (contains(currentOs, root, at) === null) return false;
  const inside = at.slice(root.length).replaceAll("\\", "/").replace(/^\/+/, "");
  const line = `/${inside}${inside && "/"}${LOCAL_SETTINGS}`;
  const file = path.join(git.commonDir, "info", "exclude");
  try {
    const text = fs.existsSync(file) ? fs.readFileSync(file, "latin1") : "";
    if (text.split("\n").some((l) => l.trim() === Buffer.from(line).toString("latin1"))) return true;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${text && !text.endsWith("\n") ? "\n" : ""}${line}\n`);
    return true;
  } catch {
    return false;
  }
}

/** Outside a repository, or without git, nothing is. */
async function gitTracks(folder: string, git: GitInfo | null): Promise<boolean> {
  if (!git) return false;
  try {
    return await isTracked(folder, LOCAL_SETTINGS);
  } catch (error) {
    const problem = error instanceof GitError ? error.problem : null;
    if (problem === "not_a_repository" || problem === "no_git") return false;
    throw invalid(`cannot tell whether ${LOCAL_SETTINGS} is tracked: ${problem ?? "git failed"}`);
  }
}

const isDirectory = (dir: string) => fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory() ?? false;

/** What Acta wants in a folder; what is absent stays as it was. */
export interface Wanted {
  autoMemoryOff?: boolean;
  commit?: CommitRules;
}

/** Everything of Acta's out. */
const NOTHING: Wanted = { autoMemoryOff: false, commit: MANUAL };

/**
 * Refused with a short reason, nothing is written and the ledger is as it was.
 * The file and its ledger change under the database's write lock: the app, a
 * command and a session may write the same folder at once. For the same reason
 * `wanted` may be a function, asked under the lock.
 */
export async function applySettings(store: Store, folder: string, wanted: Wanted | (() => Wanted)): Promise<Outcome> {
  takeOldMarkers(store);
  const git = await inspect(folder);
  const tracked = isDirectory(folder) && (await gitTracks(folder, git));
  return store.write(() => write(store, folder, typeof wanted === "function" ? wanted() : wanted, { git, tracked }));
}

function write(
  store: Store,
  folder: string,
  wanted: Wanted,
  { git, tracked }: { git: GitInfo | null; tracked: boolean },
): Outcome {
  const outcome = nothingDone();
  const ledger = readLedger(store, folder) ?? structuredClone(EMPTY);
  const { commit: written } = ledger;
  if (wanted.autoMemoryOff !== undefined) ledger.auto_memory_off = wanted.autoMemoryOff;
  if (wanted.commit) ledger.commit = isAutomatic(wanted.commit) ? wanted.commit : null;
  const items: Item[] = [
    ...(ledger.auto_memory_off ? [{ in: "keys" as const, name: AUTO_MEMORY, value: false }] : []),
    ...commitItems(ledger.commit ?? MANUAL),
  ];
  if (items.length === 0 && holdsNothing(ledger)) {
    saveLedger(store, folder, ledger);
    return outcome;
  }
  if (!isDirectory(folder)) throw invalid("the folder is not on this computer");
  if (tracked) {
    // The rules are not in the file: once git lets go of it, they still have to be written.
    saveLedger(store, folder, { ...ledger, commit: written });
    return { ...outcome, tracked };
  }

  const file = path.join(folder, LOCAL_SETTINGS);
  refuseLinks(folder);
  const before = readSettings(file, LOCAL_SETTINGS);
  if (!before) {
    // Deleted by the user: what Acta had there counts as taken out by them.
    ledger.created = false;
    ledger.made = [];
  }
  const after = structuredClone(before ?? {});
  edit(after, ledger, items, outcome);
  const isEmpty = Object.keys(after).length === 0;
  if (isEmpty && ledger.created) removeCreated(file, ledger);
  else if (!isDeepStrictEqual(after, before ?? {})) {
    const dir = path.dirname(file);
    if (!isDirectory(dir)) {
      fs.mkdirSync(dir, { recursive: true });
      ledger.dir_created = true;
    }
    replaceFile(file, settingsText(after));
    if (!before) {
      ledger.created = true;
      outcome.excludeFailed = !exclude(folder, git);
    }
  }
  saveLedger(store, folder, ledger);
  return outcome;
}

function removeCreated(file: string, ledger: Ledger): void {
  fs.rmSync(file, { force: true });
  ledger.created = false;
  if (ledger.dir_created) {
    try {
      fs.rmdirSync(path.dirname(file));
    } catch {
      // Something else is in it.
    }
  }
  ledger.dir_created = false;
}

/** What taking everything of Acta's out of a folder would do, and what would stay because the user changed it. */
export interface Removal {
  removed: string[];
  kept: string[];
}

/**
 * Changes nothing. `added` names what an import added there, beside what the
 * ledger knows. Refused where the file could not be written either.
 */
export async function removal(store: Store, folder: string, added: readonly string[]): Promise<Removal> {
  takeOldMarkers(store);
  const ledger = readLedger(store, folder) ?? structuredClone(EMPTY);
  const labels = new Set([
    ...SECTIONS.flatMap((section) => ledger[section].map((name) => labelOf(section, name))),
    ...added,
  ]);
  const none = { removed: [], kept: [] };
  if (labels.size === 0) return none;
  if (!isDirectory(folder)) throw invalid("the folder is not on this computer");
  if (await gitTracks(folder, await inspect(folder))) throw invalid(`${LOCAL_SETTINGS} is tracked by git`);
  refuseLinks(folder);
  const file = readSettings(path.join(folder, LOCAL_SETTINGS), LOCAL_SETTINGS);
  if (!file) return none;
  const outcome = nothingDone();
  edit(file, ledger, [], outcome);
  const kept = [...labels].filter((label) => {
    const [, section = "keys", name = label] = /^(allow|deny|env)[:.](.*)$/s.exec(label) ?? [];
    return valueIn(file, section as Section, name) !== undefined;
  });
  return { removed: outcome.removed, kept };
}

// ---- in line with the store ----

/** One folder. One that is not on this computer waits until it is found. */
export async function syncFolder(store: Store, folder: string): Promise<Outcome> {
  const rules = () => rulesOf(store, foldersAt(store, folder));
  if (!isDirectory(folder) || isDeepStrictEqual(writtenRules(store, folder) ?? MANUAL, rules())) return nothingDone();
  return applySettings(store, folder, () => ({ commit: rules() }));
}

export interface Synced {
  written: number;
  /** Left as they were: offline, or a file Acta does not write. */
  kept: number;
}

/** Every folder, then the ledgers of paths that no folder has any more. */
export async function syncAllFolders(store: Store): Promise<Synced> {
  takeOldMarkers(store);
  const paths: string[] = [];
  for (const { path: at } of allFolders(store)) if (!paths.some((p) => samePath(p, at))) paths.push(at);
  const done: Synced = { written: 0, kept: 0 };
  for (const at of paths) {
    try {
      if (changed(await syncFolder(store, at))) done.written++;
    } catch {
      done.kept++;
    }
  }
  const orphans = [...store.localValues(CLAUDE_SETTINGS_PREFIX).keys()].filter(
    (at) => !paths.some((p) => samePath(p, at)),
  );
  return removeFrom(store, orphans, done);
}

async function removeFrom(store: Store, folders: string[], done: Synced = { written: 0, kept: 0 }): Promise<Synced> {
  for (const folder of folders) {
    const ledger = readLedger(store, folder);
    if (!ledger) continue;
    try {
      const outcome = await applySettings(store, folder, NOTHING);
      if (changed(outcome)) done.written++;
      else if (outcome.tracked && !holdsNothing(ledger)) done.kept++;
    } catch {
      done.kept++;
    }
  }
  return done;
}

/** `acta unlink`, `acta setup --remove`: everything of Acta's out, there or everywhere. */
export function removeSettings(store: Store, folder?: string): Promise<Synced> {
  takeOldMarkers(store);
  return removeFrom(store, folder === undefined ? [...store.localValues(CLAUDE_SETTINGS_PREFIX).keys()] : [folder]);
}

// ---- what the folder form says ----

export interface FileState {
  /** Git tracks it: Acta does not write it. */
  tracked: boolean;
  /** The user's own values decide. */
  userAttribution: boolean;
  userEnv: boolean;
  /** Claude Code takes the attribution of the repository's root, on macOS and Linux. */
  rootAttribution: boolean;
}

export async function fileState(store: Store, folder: string): Promise<FileState> {
  const { keys, env } = readLedger(store, folder) ?? EMPTY;
  const read = (dir: string) => {
    try {
      return readSettings(path.join(dir, LOCAL_SETTINGS), LOCAL_SETTINGS) ?? {};
    } catch {
      return {};
    }
  };
  const mine = read(folder);
  const git = await inspect(folder);
  const root = git && currentOs !== "windows" && !samePath(storedForm(git.root), storedForm(folder)) ? git.root : null;
  const own = isObject(mine.env) ? mine.env : {};
  return {
    tracked: await gitTracks(folder, git).catch(() => false),
    userAttribution: mine.attribution !== undefined && !keys.includes("attribution"),
    userEnv: Object.keys(PUSH_ENV).some((name) => own[name] !== undefined && !env.includes(name)),
    rootAttribution: root !== null && read(root).attribution !== undefined,
  };
}
