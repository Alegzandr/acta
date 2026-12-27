/**
 * `acta setup` (ADR 0005, section 1): the plugin and its registration by the
 * `claude` command, the rules that allow its tools, those that deny Acta's data
 * (ADR 0018, 8), and the status line. Every step looks before it writes, and
 * the record it keeps says what `--remove` undoes: only what it did. A settings
 * file that it cannot read is never rewritten.
 */
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { SetupCheck } from "../../shared/agent-setup.ts";
import { ABOUT, type Provider } from "../../shared/providers.ts";
import { ActaError, invalid } from "../error.ts";
import { storedForm } from "../folder-path.ts";
import { currentOs } from "../paths.ts";
import { type Ran, runWithin } from "../process.ts";
import { withoutBom } from "../text.ts";
import { samePath } from "./commit-rules.ts";
import { command } from "./launch.ts";
import { isPluginCurrent, PLUGIN, type PluginSource, pluginDir, pluginRoot, writePlugin } from "./plugin.ts";
import {
  type AgentProgram,
  envName,
  findAgent,
  freshPath,
  isFile,
  knownDirs,
  resolveAgent,
  splitPath,
} from "./program.ts";
import { dataDirDenied } from "./session-rules.ts";
import { settingsText, writeAtomic } from "./settings.ts";
import { isActaStatusLine, readRecord, type SetupRecord, saveRecord, statusLineCommand } from "./status-line.ts";

/** Asked before every call with `--ask-fill` (ADR 0020, 8). It wins over the rule that allows the whole server. */
export const ASK_FILL_RULE = "mcp__plugin_acta_acta__fill";
/** Its tools never ask: they only reach Acta. The browser and the vault ask in Acta itself. */
export const ALLOW_RULES = ["acta", "browser", "vault"].map((server) => `mcp__plugin_acta_${server}__*`);
const [ACTA_RULE = ""] = ALLOW_RULES;
const PLUGIN_ID = `${PLUGIN}@${PLUGIN}`;
const CLAUDE_MS = 60_000;
const SHELL_MS = 10_000;

export interface Setup extends PluginSource {
  /** Claude Code's own directory. */
  claudeDir: string;
  /** Runs `claude`: its output, or a refusal with what it said. */
  claude(args: string[]): Promise<string>;
}

/** One line of the report. */
export interface Step {
  name: string;
  ok: boolean;
  detail: string;
  /** A tool that Claude Code needs: what `--json` says besides. */
  prereq?: Prereq;
}

export interface Prereq {
  state: "ok" | "missing" | "outdated" | "optional" | "unknown";
  version: string | null;
  kind: string | null;
  /** What Acta would run, word by word. */
  command: string[] | null;
  /** On this computer, whatever its version. Not said of the sign-in. */
  found?: boolean;
}

// ---- the claude command ----

async function locate(agent: Provider, env: NodeJS.ProcessEnv): Promise<AgentProgram | null> {
  const dirs = [...splitPath(currentOs, await freshPath(env)), ...knownDirs(currentOs, env)];
  if (currentOs === "windows") return findAgent(agent, { os: currentOs, env, dirs, exists: isFile });
  // Not through the user's shell, which may print more than the answer.
  for (const dir of dirs) {
    const file = path.join(dir, ABOUT[agent].command);
    if (await isFile(file)) return { kind: "exe", path: file };
  }
  return null;
}

interface Found {
  program: AgentProgram;
  /** The `PATH` it was found in: it may be a script that looks for `node`. */
  searchPath: string;
}

/**
 * Acta opened from the Dock does not have the `PATH` of the user's shell, where
 * a session finds an agent that nvm installed: the shell is asked where it is.
 * Null when it says that it has none, a refusal when it does not say.
 */
async function askShell(agent: Provider, env: NodeJS.ProcessEnv): Promise<Found | null> {
  const { name, command: word } = ABOUT[agent];
  const shell = await resolveAgent(agent, "", env);
  const script = `printf '\\nacta-at:%s\\nacta-path:%s\\n' "$(command -v ${word})" "$PATH"`;
  const ran =
    shell?.kind === "shell" &&
    (await runWithin({ program: shell.path, args: ["-l", "-i", "-c", script] }, { limit: SHELL_MS, env }).catch(
      () => null,
    ));
  // Its own files may print anything before.
  const [, file, searchPath] = /\nacta-at:(.*)\nacta-path:(.*)\n$/.exec((ran || null)?.stdout ?? "") ?? [];
  if (file === "") return null;
  if (!file || !searchPath || !path.isAbsolute(file)) throw invalid(`cannot tell whether ${name} is installed`);
  return { program: { kind: "exe", path: file }, searchPath };
}

/** Its program is nowhere on this computer. */
export class NotInstalled extends ActaError {
  constructor(agent: Provider) {
    const { name, command: word } = ABOUT[agent];
    super("invalid", `cannot run ${word}: is ${name} installed?`);
  }
}

/** Runs an agent's command, the one on this computer. */
export async function runAgent(agent: Provider, args: string[], env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const { command: word } = ABOUT[agent];
  const own = await locate(agent, env);
  const found = own
    ? { program: own, searchPath: await freshPath(env) }
    : currentOs === "windows"
      ? null
      : await askShell(agent, env);
  if (!found) throw new NotInstalled(agent);
  const { program } = found;
  const started = command(program, args);
  if (!started) throw invalid(`cannot run ${word}: its path has characters that cmd.exe would misread`);
  const searchPath = { [envName(currentOs, env, "PATH")]: found.searchPath };
  let ran: Ran | null;
  try {
    ran = await runWithin(started, { limit: CLAUDE_MS, env: { ...env, ...searchPath } });
  } catch (error) {
    throw invalid(`cannot run ${word} (${(error as NodeJS.ErrnoException).code})`);
  }
  if (!ran) throw invalid(`${word} did not answer within ${CLAUDE_MS / 1000} s`);
  if (ran.code !== 0) throw invalid(ran.stdout + ran.stderr);
  return ran.stdout;
}

export const runClaude = (args: string[], env?: NodeJS.ProcessEnv) => runAgent("claude", args, env);

/** `there`: from this very directory. `elsewhere`: an old data directory, or a development build. */
export type Registered = "absent" | "here" | "elsewhere";

async function listed(setup: Setup, args: string[]): Promise<Record<string, unknown>[]> {
  const text = await setup.claude([...args, "--json"]);
  try {
    const items: unknown = JSON.parse(text);
    if (Array.isArray(items)) return items;
  } catch {}
  throw invalid("unexpected output from the claude CLI; update Claude Code");
}

export function registered(item: { from: unknown } | undefined, dir: string): Registered {
  if (!item) return "absent";
  const { from } = item;
  return typeof from === "string" && from && samePath(storedForm(from), storedForm(dir)) ? "here" : "elsewhere";
}

async function marketplaceState(setup: Setup): Promise<Registered> {
  const item = (await listed(setup, ["plugin", "marketplace", "list"])).find(({ name }) => name === PLUGIN);
  return registered(item && { from: item.path ?? item.installLocation }, pluginRoot(setup.dataDir));
}

async function pluginState(setup: Setup): Promise<Registered> {
  const items = await listed(setup, ["plugin", "list"]);
  const item = items.find(({ id, scope }) => id === PLUGIN_ID && (typeof scope !== "string" || scope === "user"));
  return registered(item && { from: item.readFromFolder }, pluginDir(setup.dataDir));
}

/** Both are found, added and taken out in the same way. */
const REGISTRATIONS = [
  {
    name: "marketplace",
    record: "marketplace_added",
    state: marketplaceState,
    add: ({ dataDir }: Setup) => ["plugin", "marketplace", "add", pluginRoot(dataDir)],
    remove: ["plugin", "marketplace", "remove", PLUGIN],
    words: {
      ...{ here: "already added", added: "added", again: "re-added here (it pointed to another folder)" },
      ...{ present: "added", absent: "not added", removed: "removed" },
    },
  },
  {
    name: "plugin",
    record: "plugin_installed",
    state: pluginState,
    add: () => ["plugin", "install", PLUGIN_ID, "--scope", "user"],
    remove: ["plugin", "uninstall", PLUGIN_ID, "--scope", "user"],
    words: {
      ...{ here: "already installed", added: "installed (user scope)" },
      ...{ again: "reinstalled from here (it loaded from another folder)" },
      ...{ present: "installed", absent: "not installed", removed: "uninstalled" },
    },
  },
] as const;

// ---- Claude Code's settings.json ----

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const settingsFile = ({ claudeDir }: Setup) => path.join(claudeDir, "settings.json");
const backupFile = (setup: Setup) => `${settingsFile(setup)}.acta-backup`;

/** Null when there is no file. */
function readSettings(setup: Setup): Json | null {
  let text: string;
  try {
    text = fs.readFileSync(settingsFile(setup), "utf8");
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ENOENT") return null;
    throw invalid(`cannot read settings.json: ${code}`);
  }
  if (!text.trim()) return {};
  try {
    const value: unknown = JSON.parse(withoutBom(text));
    if (isObject(value)) return value;
  } catch {}
  throw invalid("settings.json is not a JSON object setup can edit; add the rule by hand");
}

/** Applies `edit` to both. Neither changes unless the file could be written. */
function editSettings(
  setup: Setup,
  record: SetupRecord,
  edit: (settings: Json, record: SetupRecord) => string,
  { adds }: { adds: boolean },
): string {
  const before = readSettings(setup);
  const after = structuredClone(before ?? {});
  const noted = structuredClone(record);
  const detail = edit(after, noted);
  if (!isDeepStrictEqual(after, before ?? {})) {
    const file = settingsFile(setup);
    if (adds) note(noted, "created_settings", before === null);
    // One that setup made needs no backup.
    if (adds && before && !noted.created_settings && !fs.existsSync(backupFile(setup))) {
      fs.copyFileSync(file, backupFile(setup));
      noted.backup_created = true;
    }
    // First: a setup that dies in between must not lose the user's own status line.
    if (adds) saveRecord(setup.dataDir, noted);
    if (noted.created_settings && Object.keys(after).length === 0) fs.rmSync(file);
    else {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      writeAtomic(file, settingsText(after));
    }
  }
  Object.assign(record, noted);
  return detail;
}

type Created = "created_settings" | "created_permissions" | "created_allow" | "created_deny" | "created_ask";
/** What an earlier setup made stays noted. */
function note(record: SetupRecord, what: Created, made: boolean): void {
  if (made || record[what] === undefined) record[what] = made;
}

type List = "allow" | "deny" | "ask";
const RECORDED = { allow: "allow_rules_added", deny: "deny_rules_added", ask: "ask_rules_added" } as const;

const rulesIn = (settings: Json | null, list: List): unknown[] => {
  const { permissions } = settings ?? {};
  const rules = isObject(permissions) ? permissions[list] : undefined;
  return Array.isArray(rules) ? rules : [];
};

/** Those that setup added. */
function recorded(record: SetupRecord, list: List): string[] {
  const rules = record[RECORDED[list]] ?? [];
  if (list !== "allow") return rules;
  const known = rules.filter((rule) => ALLOW_RULES.includes(rule));
  return record.allow_rule_added && !known.includes(ACTA_RULE) ? [ACTA_RULE, ...known] : known;
}

/** Returns the rules that were not there. */
function addRules(settings: Json, record: SetupRecord, list: List, rules: string[]): string[] {
  const present = rulesIn(settings, list);
  const missing = rules.filter((rule) => !present.includes(rule));
  if (missing.length === 0) return missing;
  note(record, "created_permissions", settings.permissions === undefined);
  settings.permissions ??= {};
  const { permissions } = settings;
  if (!isObject(permissions)) throw invalid("settings.json has a permissions value that is not an object");
  note(record, `created_${list}`, permissions[list] === undefined);
  permissions[list] ??= [];
  const at = permissions[list];
  if (!Array.isArray(at)) throw invalid(`settings.json has a permissions.${list} value that is not a list`);
  at.push(...missing);
  record[RECORDED[list]] = [...new Set([...recorded(record, list), ...missing])];
  return missing;
}

function removeRules(settings: Json, record: SetupRecord, list: List): string {
  const ours = recorded(record, list);
  const { permissions } = settings;
  if (!isObject(permissions) || !rulesIn(settings, list).some((rule) => ours.includes(rule as string))) {
    return "already absent";
  }
  const kept = rulesIn(settings, list).filter((rule) => !ours.includes(rule as string));
  permissions[list] = kept;
  if (kept.length === 0 && record[`created_${list}`]) delete permissions[list];
  if (record.created_permissions && Object.keys(permissions).length === 0) delete settings.permissions;
  return "removed";
}

const denied = ({ dataDir }: Setup) => dataDirDenied(dataDir);

const commandIn = (settings: Json | null): string | null => {
  const line = settings?.statusLine;
  return isObject(line) && typeof line.command === "string" ? line.command : null;
};

/** Any `acta` is Acta's, wherever it is: an older install, a moved data directory. */
function addStatusLine(settings: Json, record: SetupRecord, wanted: string): string {
  const current = settings.statusLine;
  const now = commandIn(settings);
  record.statusline_opt_out = null;
  record.statusline_added = true;
  if (now === wanted) return "already present";
  settings.statusLine = { ...(isObject(current) && current), type: "command", command: wanted };
  if (now !== null && isActaStatusLine(now)) return "updated to this Acta";
  record.statusline_original = isObject(current) ? current : null;
  return current === undefined
    ? "added: plan usage is recorded"
    : "added after your own status line, which still shows first";
}

function removeStatusLine(settings: Json, record: SetupRecord): string {
  record.statusline_added = false;
  if (!isActaStatusLine(commandIn(settings) ?? "")) return "left as is (changed since setup)";
  if (!record.statusline_original) {
    delete settings.statusLine;
    return "removed";
  }
  settings.statusLine = record.statusline_original;
  return "your own status line is back";
}

// ---- the steps ----

const describe = (error: unknown): string => {
  if (error instanceof ActaError) return error.message;
  const { code } = error as NodeJS.ErrnoException;
  return code ? `cannot write: ${code}` : "internal error";
};

const oneLine = (text: string) => {
  const line = text.trim().split(/\s+/).join(" ");
  return line.length > 160 ? `${[...line].slice(0, 157).join("")}...` : line;
};

/** The detail that `action` returns, or why it failed. */
export async function step(name: string, action: () => string | Promise<string>): Promise<Step> {
  try {
    return { name, ok: true, detail: await action() };
  } catch (error) {
    return { name, ok: false, detail: oneLine(describe(error)) };
  }
}

/** The plugin's files alone, as the app writes them. */
export const pluginStep = (source: PluginSource) =>
  step("plugin files", () => {
    const written = writePlugin(source);
    return written === 0 ? "up to date" : `${written} written`;
  });

export interface InstallOptions {
  /** The rules of both lists: without them the settings file is left alone. */
  rules: boolean;
  statusLine: boolean;
  /** Claude Code asks before every `fill`. Without it, a rule that an earlier setup added stays. */
  askFill?: boolean;
}

export async function install(setup: Setup, { rules, statusLine, askFill = false }: InstallOptions): Promise<Step[]> {
  const files = await pluginStep(setup);
  if (!files.ok) return [files];
  const steps = [files];
  const record = readRecord(setup.dataDir);
  for (const { name, record: key, state, add, remove, words } of REGISTRATIONS) {
    const done = await step(name, async () => {
      // A listing that cannot be read does not say that it is there.
      const now = await state(setup).catch(() => "absent" as const);
      if (now === "here") return words.here;
      if (now === "elsewhere") await setup.claude([...remove]);
      await setup.claude(add(setup));
      return now === "elsewhere" ? words.again : words.added;
    });
    if (done.ok) record[key] = true;
    steps.push(done);
  }
  const edit = (action: (settings: Json, record: SetupRecord) => string) => () =>
    editSettings(setup, record, action, { adds: true });
  if (rules) {
    const allow = edit((settings, noted) => {
      const added = addRules(settings, noted, "allow", ALLOW_RULES);
      return added.length === 0
        ? "already present"
        : `added ${added.join(" and ")} to settings.json (a backup was kept)`;
    });
    const deny = edit((settings, noted) => {
      const wanted = denied(setup);
      if (!wanted) return "skipped: the data folder's path cannot be written as a rule";
      return addRules(settings, noted, "deny", wanted).length === 0
        ? "already present"
        : "added: Claude Code's file tools cannot read or edit Acta's data folder";
    });
    steps.push(await step("allow rule", allow), await step("deny rules", deny));
  } else {
    const detail = "skipped (--no-allow)";
    steps.push({ name: "allow rule", ok: true, detail }, { name: "deny rules", ok: true, detail });
  }
  if (statusLine) {
    const wanted = statusLineCommand(setup.exe);
    steps.push(
      await step(
        "status line",
        edit((settings, noted) => addStatusLine(settings, noted, wanted)),
      ),
    );
  } else {
    record.statusline_opt_out = true;
    steps.push({ name: "status line", ok: true, detail: "skipped (--no-statusline)" });
  }
  if (askFill) {
    const ask = edit((settings, noted) => {
      const [added] = addRules(settings, noted, "ask", [ASK_FILL_RULE]);
      return added ? `added ${added}` : "already present";
    });
    steps.push(await step("ask rule", ask));
  }
  const saved = await step("record", () => {
    saveRecord(setup.dataDir, record);
    return "saved";
  });
  return saved.ok ? steps : [...steps, saved];
}

/** Changes nothing. */
export async function check(setup: Setup): Promise<Step[]> {
  const row = (name: string, ok: boolean, yes: string, no: string): Step => ({ name, ok, detail: ok ? yes : no });
  const steps = [
    row("executable", await isFile(setup.exe), "found", "missing: run acta setup again"),
    row("plugin files", isPluginCurrent(setup), "up to date", "missing or outdated"),
  ];
  for (const { name, state, words } of REGISTRATIONS) {
    steps.push(
      await step(name, async () => {
        const now = await state(setup);
        if (now === "here") return words.present;
        throw invalid(now === "absent" ? words.absent : "points to another folder: run acta setup");
      }),
    );
  }
  let settings: Json | null = null;
  try {
    settings = readSettings(setup);
  } catch {
    // Its rows say what is missing.
  }
  const has = (list: List, rules: string[]) => rules.every((rule) => rulesIn(settings, list).includes(rule));
  const allowed = has("allow", ALLOW_RULES);
  steps.push(
    row(
      "allow rule",
      allowed && has("deny", denied(setup) ?? []),
      "present",
      allowed ? "deny rules on Acta's data absent: run acta setup" : "absent: every Acta tool call will prompt",
    ),
    { name: "status line", ...statusLineState(setup, commandIn(settings)) },
  );
  return steps;
}

function statusLineState({ dataDir, exe }: Setup, now: string | null): Omit<Step, "name"> {
  const record = readRecord(dataDir);
  if (now === statusLineCommand(exe)) {
    return { ok: true, detail: record.statusline_original ? "Acta's, after your own status line" : "Acta's" };
  }
  if (record.statusline_opt_out) return { ok: true, detail: "skipped (--no-statusline)" };
  if (now === null) return { ok: false, detail: "absent: plan usage is not recorded" };
  return {
    ok: false,
    detail: isActaStatusLine(now)
      ? "Acta's from another install: run acta setup"
      : "another status line: run acta setup to add plan usage after it",
  };
}

/** The plugin's files stay until all the rest is undone: they hold the record. */
export async function remove(setup: Setup): Promise<Step[]> {
  const { dataDir } = setup;
  const record = readRecord(dataDir);
  const steps: Step[] = [];
  for (const { name, state, remove, words } of REGISTRATIONS.toReversed()) {
    steps.push(
      await step(name, async () => {
        // Without the program there is nothing to take it out of. A listing that cannot be read does not say so.
        const now = await state(setup).catch((error) => (error instanceof NotInstalled ? "absent" : "here"));
        if (now === "absent") return words.absent;
        await setup.claude([...remove]);
        return words.removed;
      }),
    );
  }
  const edit = (name: string, action: (settings: Json, record: SetupRecord) => string) =>
    step(name, () => editSettings(setup, record, action, { adds: false }));
  if (record.statusline_added || hasActaLine(setup)) steps.push(await edit("status line", removeStatusLine));
  if (recorded(record, "allow").length > 0) {
    steps.push(await edit("allow rule", (settings, noted) => removeRules(settings, noted, "allow")));
  } else steps.push({ name: "allow rule", ok: true, detail: "left as is (not added by setup)" });
  if (recorded(record, "deny").length > 0) {
    steps.push(await edit("deny rules", (settings, noted) => removeRules(settings, noted, "deny")));
  }
  if (recorded(record, "ask").length > 0) {
    steps.push(await edit("ask rule", (settings, noted) => removeRules(settings, noted, "ask")));
  }
  if (record.backup_created && fs.existsSync(backupFile(setup))) {
    steps.push(
      await step("backup", () => {
        fs.rmSync(backupFile(setup));
        return "settings backup removed";
      }),
    );
  }
  const undone = steps.every(({ ok }) => ok);
  steps.push(
    await step("plugin files", () => {
      if (!undone) throw invalid("kept until the steps above succeed");
      if (!fs.existsSync(pluginRoot(dataDir))) return "already absent";
      fs.rmSync(pluginRoot(dataDir), { recursive: true });
      return "removed";
    }),
  );
  return steps;
}

function hasActaLine(setup: Setup): boolean {
  try {
    return isActaStatusLine(commandIn(readSettings(setup)) ?? "");
  } catch {
    return false;
  }
}

/** The three lines that Settings shows of `check`. */
export function setupCheck(steps: Step[]): SetupCheck {
  const ok = (...names: string[]) => names.every((name) => steps.some((step) => step.name === name && step.ok));
  return {
    files: ok("executable", "plugin files"),
    plugin: ok("marketplace", "plugin"),
    rule: ok("allow rule"),
  };
}

export function stepsText(steps: Step[]): string {
  return steps
    .map((s) => `${s.name.padEnd(12)} ${(s.prereq?.state ?? (s.ok ? "ok" : "todo")).padEnd(9)} ${s.detail}`)
    .join("\n");
}

export const stepsJson = (steps: Step[]) =>
  JSON.stringify({
    ok: steps.every(({ ok }) => ok),
    steps: steps.map(({ name, ok, detail, prereq }) => ({ step: name, ok, detail, ...prereq })),
  });
