/**
 * The `pre-git` guard (ADR 0011): what a Bash command that Claude Code is about
 * to run may not do in a folder with an automatic commit mode. It answers with
 * a one-line reason, or null to leave Claude Code to its own rules. It never
 * allows anything, so it can only make Claude Code stricter.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { contains } from "../folder-path.ts";
import type { CommitMode } from "../model.ts";
import { currentOs } from "../paths.ts";
import { pushConfig } from "./actions.ts";
import { type GitInfo, onDefaultBranch } from "./info.ts";
import { parseShell, SPLIT } from "./shell.ts";

/** `ask`: the user confirms, where a settings file would let it through but the session's page would not. */
export interface Verdict {
  decision: "deny" | "ask";
  reason: string;
}

/** The answer in the form Claude Code's hooks take. */
export const verdictJson = ({ decision, reason }: Verdict) =>
  JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: decision,
      permissionDecisionReason: reason,
    },
  });

/** What is known of a directory that git would act in. */
export type Place =
  | { kind: "unlinked" }
  /** Attached, but its settings cannot be read. */
  | { kind: "unreadable" }
  | {
      kind: "folder";
      name: string;
      mode: CommitMode;
      onDefault: boolean;
      /** Null when git's files cannot be read there. */
      git: GitInfo | null;
      /** What the session's page wants here. A commit or push beyond it, but within `granted`, is asked. */
      permitted: CommitMode;
      /** The most that a settings file of the session may allow here. */
      granted: CommitMode;
    };

type Folder = Extract<Place, { kind: "folder" }>;

export interface Session {
  /** The hook's working directory. */
  cwd: string;
  /** Where the session started: its settings file holds the allow rules. */
  start: string;
  place(dir: string): Place | Promise<Place>;
  /** What a git alias stands for, or null. Throws when git cannot say. */
  alias(dir: string, name: string): string | null | Promise<string | null>;
  /** `pushConfig` of the repository there, unless a test says it. */
  pushConfig?(dir: string): Promise<[string, string][]>;
}

const isAutomatic = (mode: CommitMode) => mode !== "manual";

const NO_VERIFY = "Acta: commits here run the git hooks (no --no-verify or -n). Fix what the hook reports.";
const FORCED = "Acta: forced, deleting, pruning or mirror pushes are refused here. Ask the user.";
const EXACT_PUSH = "Acta: run exactly `git push`, with no arguments.";
const REDIRECTED = "Acta: push.default or remote.*.push sends this push to other branches. Ask the user.";
const PUSH_UNKNOWN = "Acta: cannot read this repository's push settings. Ask the user before pushing.";
const DETACHED = "Acta: HEAD is detached. Ask the user before committing or pushing.";
const UNKNOWN = "Acta: cannot read this repository's branches. Ask the user before committing.";
const CONFIG = "Acta: no -c, --config-env or GIT_CONFIG_* on a commit or push here. Run git plainly.";
const DIRECT = "Acta: run git commit or git push directly here, not through another command.";
const ENV = "Acta: no environment variables on a commit or push here (LANG, LC_*, TZ, TERM only).";
const MOVES = "Acta: change the branch or git's settings in a command of its own, then commit or push.";
const DIR = "Acta: run git in this folder (no cd to a variable, ~ or -, no --git-dir).";
const FAIL = "Acta cannot read this folder's commit mode. Ask the user before committing.";
const READS = "Acta: -F, -t and pathspec files must be in this repository; -C/-c take a commit.";
const short = (name: string) => [...name].slice(0, 30).join("");
const onDefault = (branch: string) => `Acta: no automatic commit or push on ${short(branch)} here. Ask the user.`;
const manual = (name: string) => `Acta: commits in ${short(name)} are manual. Ask the user.`;
const outside = (name: string) => `Acta: automatic commits only in ${short(name)}. Ask the user.`;
const asks = (name: string, push: boolean) =>
  `Acta: ${push ? "pushing" : "committing"} in ${short(name)} is not automatic from this page. The user confirms.`;

export const REASONS = {
  ...{
    NO_VERIFY,
    FORCED,
    EXACT_PUSH,
    REDIRECTED,
    PUSH_UNKNOWN,
    DETACHED,
    UNKNOWN,
    CONFIG,
    DIRECT,
    ENV,
    MOVES,
    DIR,
    FAIL,
    READS,
  },
  ...{ onDefault, manual, outside, asks },
};

/** When the folder is attached and Acta cannot read it at all. */
export const FAIL_CLOSED: Verdict = { decision: "deny", reason: FAIL };

const mentionsGitWrite = (text: string) => /commit|push/i.test(text);
const isWrite = ({ sub }: Call) => sub === "commit" || sub === "push";
const isWriteOrAlias = (call: Call) => isWrite(call) || !BUILTIN.has(call.sub);

/** Whether the command needs the guard at all: if not, the hook ends before it opens anything. */
export function needsCheck(command: string): boolean {
  const found = analyze(command);
  return found.calls.some(isWriteOrAlias) || (found.opaque && mentionsGitWrite(command));
}

/**
 * Judges each commit or push in the folder it acts in: the hook's directory,
 * then each `cd` before it (all of them, since a subshell's may not apply),
 * then `-C`, `--work-tree` and the like.
 */
export async function judge(command: string, session: Session): Promise<Verdict | null> {
  const found = analyze(command);
  const start = await session.place(session.start);
  const auto = start.kind === "folder" && isAutomatic(start.mode);
  const unreadable = start.kind === "unreadable";
  const strict = auto || unreadable;
  if (!strict && !found.calls.some(isWriteOrAlias)) return null;
  await resolveAliases(found, session);
  const deny = (reason: string): Verdict => ({ decision: "deny", reason });
  let ask: Verdict | null = null;
  let anyAuto = auto;
  for (const [i, call] of found.calls.entries()) {
    if (!isWrite(call)) continue;
    for (const steps of call.places) {
      if (!steps) {
        if (strict) return deny(DIR);
        continue;
      }
      const dir = walk(session.cwd, steps);
      const place = await session.place(dir);
      if (place.kind === "unreadable") return deny(FAIL);
      if (place.kind === "unlinked") {
        if (unreadable) return deny(FAIL);
        if (auto) return deny(outside(start.name));
        continue;
      }
      const push = call.sub === "push";
      const beyond = push
        ? place.permitted !== "push" && place.granted === "push"
        : !isAutomatic(place.permitted) && isAutomatic(place.granted);
      if (beyond) ask ??= { decision: "ask", reason: asks(place.name, push) };
      if (!isAutomatic(place.mode)) {
        if (auto) return deny(manual(place.name));
        continue;
      }
      anyAuto = true;
      // The branch and the settings are read now, before the command changes them.
      const before = found.calls.filter((_, k) => k < i || found.jumps);
      if (before.some((other) => moves(other, push, place))) return deny(MOVES);
      const reason = await checkCall(call, found, place, dir, session.pushConfig ?? pushConfig);
      if (reason) return deny(reason);
    }
  }
  if (found.aliasFailed && strict) return deny(DIRECT);
  const mentions = mentionsGitWrite(command);
  if (auto) {
    for (const { sub, config } of found.calls) {
      if (sub.includes("$") && mentions) return deny(DIRECT);
      if (config && !BUILTIN.has(sub)) return deny(CONFIG);
    }
  }
  if (found.opaque && mentions) {
    if (unreadable) return deny(FAIL);
    if (anyAuto) return deny(DIRECT);
  }
  return ask;
}

/** What a commit takes here without a question: a message, `-a`, and paths after `--`. */
function isPlainCommit(args: string[]): boolean {
  const end = args.indexOf("--");
  const options = end < 0 ? args : args.slice(0, end);
  for (let i = 0; i < options.length; i++) {
    const option = options[i] ?? "";
    // The next word is its value, whatever it looks like.
    if (/^(?:-m|-am|--message)$/.test(option)) {
      if (++i >= options.length) return false;
    } else if (!/^(?:-a|--all|--message=.*)$/s.test(option)) return false;
  }
  return true;
}

/**
 * Whether the command does nothing but add, commit and push what the user lets
 * an agent do unasked. For the agents whose hooks can answer their own question,
 * as Claude Code's settings do. It reads the simplest commands only: any other
 * is asked, as ever.
 */
export async function isPermitted(
  command: string,
  session: Session,
  windows = currentOs === "windows",
): Promise<boolean> {
  const steps = plainSteps(command, windows);
  if (!steps || steps.length === 0) return false;
  let pushes = false;
  for (const [program, sub, ...args] of steps) {
    if (program !== "git") return false;
    if (sub === "add") {
      if (!args.every((arg) => !arg.startsWith("-") || /^(?:--|-A|--all|-u|--update)$/.test(arg))) return false;
    } else if (sub === "push") {
      if (args.length > 0) return false;
      pushes = true;
    } else if (sub !== "commit" || !isPlainCommit(args)) return false;
  }
  const place = await session.place(session.cwd);
  if (place.kind !== "folder" || !isAutomatic(place.mode) || !isAutomatic(place.permitted)) return false;
  if (pushes && (place.mode !== "push" || place.permitted !== "push")) return false;
  return (await judge(command, session)) === null;
}

/** No backslash between quotes: fish escapes with it in single ones too. */
const PLAIN_WORD = /[ \t]+|&&|((?:[\w./@:+=,-]|'[^'\\]*'|"[^"$`\\!]*")+)/y;
/**
 * On Windows the shell may be cmd.exe, PowerShell or Git Bash. A word is bare,
 * or whole between double quotes: elsewhere a single quote, a comma, a percent
 * sign, an empty string or two quotes in a row mean something else in one of them.
 */
const PLAIN_WINDOWS_WORD = /[ \t]+|&&|([\w./:+=-]+|"[^"$`\\!%\r\n]+")(?=[ \t]|&&|$)/y;

/** The words of `a && b`, or null for anything that a shell could read in another way. */
function plainSteps(command: string, windows: boolean): string[][] | null {
  // PowerShell takes the curly ones for quotes.
  if (/[\u2018-\u201f\0]/.test(command)) return null;
  const steps: string[][] = [[]];
  const token = new RegExp(windows ? PLAIN_WINDOWS_WORD : PLAIN_WORD);
  while (token.lastIndex < command.length) {
    const found = token.exec(command);
    if (!found) return null;
    const [text, said] = found;
    if (text === "&&") steps.push([]);
    else if (said !== undefined) steps.at(-1)?.push(said.replace(/'([^']*)'|"([^"]*)"/g, (_, a, b) => a ?? b));
  }
  return steps.every((words) => words.length > 0) ? steps : null;
}

async function checkCall(
  call: Call,
  found: Analysis,
  folder: Folder,
  dir: string,
  settings: typeof pushConfig,
): Promise<string | null> {
  const env = [...found.env, ...call.env];
  if (call.config || env.some((name) => /^GIT_CONFIG/i.test(name))) return CONFIG;
  if (!env.every((name) => /^(LANG|TZ|TERM|LC_.*)$/.test(name))) return ENV;
  if (call.openArgs) return DIRECT;
  if (!folder.git) return UNKNOWN;
  if (call.sub === "push") {
    return checkPush(call.args, folder, folder.git) ?? checkPushConfig(folder, dir, settings);
  }
  return checkCommit(call.args, { dir, root: folder.git.root, found }, folder, folder.git);
}

/** What follows the options, less the values some of them take. */
const operands = (args: string[], withValue: RegExp) =>
  args.filter((arg, i) => !arg.startsWith("-") && !withValue.test(args[i - 1] ?? ""));

/** Whether a commit or a push after it may act on another branch, or under other settings. */
function moves({ sub, args }: Call, push: boolean, folder: Folder): boolean {
  switch (sub) {
    case "symbolic-ref":
    case "update-ref":
      return true;
    case "switch":
    case "checkout": {
      // These only restore files.
      if (sub === "checkout" && args.some((arg) => /^(--|--ours|--theirs|-p|--patch)$/.test(arg))) return false;
      const created = args.findIndex((arg) => arg === (sub === "switch" ? "-c" : "-b") || arg === "--create");
      const name = args[created + 1] ?? "";
      const { git } = folder;
      // A new branch is as good as the current one. Made from another, it may push to that one.
      const isNew = created !== -1 && /^\w[\w./-]*$/.test(name) && name !== git?.defaultBranch;
      return !isNew || !git || branchRule(folder, git) !== null || (push && args.length > created + 2);
    }
    case "config": {
      const rest = args.filter(
        (arg) => !/^--(global|local|system|worktree|show-(origin|scope)|includes|null)$/.test(arg),
      );
      const [first = ""] = rest;
      return !/^(--get.*|--list|-l|get|list)$/.test(first) && (rest.length !== 1 || first.startsWith("-"));
    }
    case "branch":
      return args.some((arg) => /^(-[a-z]*[mMuUfcC]|--(mov|cop|forc|set|unset))/.test(arg));
    case "remote":
      return args[0] === "set-head" || args.some((arg) => arg.startsWith("--mi"));
    case "stash":
      return args[0] === "branch";
    case "rebase":
      // `git rebase <upstream> <branch>` switches first.
      return operands(args, /^(--onto|-s|--strategy|-X|--strategy-option|-x|--exec)$/).length > 1;
    default:
      return false;
  }
}

function branchRule(folder: Folder, git: GitInfo): string | null {
  if (!git.headKnown || git.defaultBranch === null) return UNKNOWN;
  if (git.branch === null) return DETACHED;
  return onDefaultBranch(git) && !folder.onDefault ? onDefault(git.branch) : null;
}

// ---- git commit ----

/** Long options that take the next word as their value. */
const COMMIT_VALUES = new Set(
  [
    ...["message", "file", "reuse-message", "reedit-message", "template", "author", "date", "cleanup"],
    ...["fixup", "squash", "trailer", "pathspec-from-file"],
  ].map((name) => `--${name}`),
);

type Source = "file" | "template" | "commit";

/** Options whose value names something git reads. */
const COMMIT_READS: [string, Source][] = [
  ["file", "file"],
  ["pathspec-from-file", "file"],
  ["template", "template"],
  ["reuse-message", "commit"],
  ["reedit-message", "commit"],
];
const COMMIT_READ_FLAGS: Record<string, Source> = { F: "file", t: "template", C: "commit", c: "commit" };

interface Reading {
  dir: string;
  root: string;
  found: Analysis;
}

/** Whether what a commit reads stays in the repository, so that no message can carry a secret out. */
async function mayRead(source: Source, value: string | undefined, { dir, root, found }: Reading): Promise<boolean> {
  // `<(...)` reads as a redirection and leaves no value.
  if (value === undefined) return source === "commit";
  if (source === "file" && value === "-") return !found.stdin;
  if (value === "" || value.startsWith("~") || /[$`]/.test(value)) return false;
  if (source === "commit") return !isRooted(msys(value));
  // A link made by the same command may lead anywhere once it runs.
  return !found.links && (await isInside(walk(dir, [value]), root));
}

/** By the text, and by where links lead when both exist. */
async function isInside(file: string, root: string): Promise<boolean> {
  const real = (at: string) => fs.realpath(at).catch(() => null);
  if (contains(currentOs, root, file) === null) return false;
  const [realFile, realRoot] = await Promise.all([real(file), real(root)]);
  return !realFile || !realRoot || contains(currentOs, realRoot, realFile) !== null;
}

async function checkCommit(args: string[], at: Reading, folder: Folder, git: GitInfo): Promise<string | null> {
  let noVerify = false;
  // An expansion may bring options with it, and one outside quotes even from a value.
  let expanded = false;
  const reads: [Source, string | undefined][] = [];
  let i = 0;
  for (; i < args.length; i++) {
    const arg = args[i] ?? "";
    if (arg === "--") break;
    if (/^[^=]*[$`]/.test(arg) && !/^-[a-zA-Z]*[mFtCc]/.test(arg)) expanded = true;
    if (arg.startsWith("--")) {
      const equals = arg.indexOf("=");
      const name = arg.slice(2, equals === -1 ? undefined : equals);
      // Git takes any unambiguous beginning of a long option.
      if (name.length >= 5 && "no-verify".startsWith(name)) noVerify = true;
      const source = name && COMMIT_READS.find(([option]) => option.startsWith(name))?.[1];
      if (source) reads.push([source, equals === -1 ? args[++i] : arg.slice(equals + 1)]);
      else if (equals === -1 && COMMIT_VALUES.has(arg)) i++;
    } else if (arg.startsWith("-")) {
      for (let k = 1; k < arg.length; k++) {
        const flag = arg[k] ?? "";
        if (flag === "n") noVerify = true;
        // An optional value, only ever attached.
        if (flag === "u" || flag === "S") break;
        if (flag !== "m" && !COMMIT_READ_FLAGS[flag]) continue;
        const value = arg.slice(k + 1) || args[++i];
        const source = COMMIT_READ_FLAGS[flag];
        if (source) reads.push([source, value]);
        break;
      }
    }
  }
  if (noVerify) return NO_VERIFY;
  for (const [source, value] of reads) if (!(await mayRead(source, value, at))) return READS;
  if (expanded || args.slice(0, i).some((arg) => arg.includes(SPLIT))) return DIRECT;
  return branchRule(folder, git);
}

// ---- git push ----

const PUSH_VALUES = new Set(["--repo", "--receive-pack", "--exec", "--push-option"]);

function isForced(args: string[]): boolean {
  let plain = 0;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? "";
    if (arg.startsWith("--")) {
      const name = arg.slice(2).split("=")[0] ?? "";
      if (name.startsWith("force")) return true;
      if (name.length >= 3 && ("delete".startsWith(name) || "prune".startsWith(name))) return true;
      if (name.length >= 2 && "mirror".startsWith(name)) return true;
      if (PUSH_VALUES.has(arg)) i++;
    } else if (arg.startsWith("-") && arg !== "-") {
      const flags = arg.slice(1).split("o")[0] ?? "";
      if (/[fd]/.test(flags)) return true;
      if (arg === `-${flags}o`) i++;
      // `+src:dst` forces and `:dst` deletes. The first one is the remote.
    } else if (++plain > 1 && /^[+:]/.test(arg)) return true;
  }
  return false;
}

function checkPush(args: string[], folder: Folder, git: GitInfo): string | null {
  if (isForced(args)) return FORCED;
  // Where only commits are automatic, a push is asked as usual.
  if (folder.mode !== "push") return null;
  if (args.length > 0) return EXACT_PUSH;
  const reason = branchRule(folder, git);
  if (reason) return reason;
  // It goes to the upstream, which may be the default branch.
  const upstream = git.upstreamBranch;
  return upstream !== null && upstream === git.defaultBranch && !folder.onDefault ? onDefault(upstream) : null;
}

/** Whether the config sends a push elsewhere. Any remote counts: which one git would take is not told from here. */
async function checkPushConfig(folder: Folder, dir: string, settings: typeof pushConfig): Promise<string | null> {
  let entries: [string, string][];
  try {
    entries = await settings(dir);
  } catch {
    return PUSH_UNKNOWN;
  }
  // The last value wins, but for refspecs, which add up: one is enough.
  for (const [key, value] of new Map(entries)) {
    if (key.endsWith(".mirror") && !/^(false|no|off|0*)$/i.test(value)) return FORCED;
    if (folder.mode !== "push") continue;
    if (key === "push.default" ? value === "matching" : key.endsWith(".push")) return REDIRECTED;
  }
  return null;
}

// ---- directories ----

const isRooted = (p: string) => path.isAbsolute(p) || /^[\\/]/.test(p);

/** Git Bash's `/c/work` is `C:\work`. */
const msys = (p: string) =>
  currentOs === "windows" ? p.replace(/^\/([a-z])(?:\/|$)/i, (_, drive: string) => `${drive.toUpperCase()}:\\`) : p;

/** Where `cd` steps lead, by the text alone. */
export const walk = (from: string, steps: readonly string[]) => path.resolve(from, ...steps.map(msys));

/** A directory that can be told from the text: no variable, home or previous directory. */
const plainDir = (word: string | undefined): string | null =>
  word && word !== "-" && !word.startsWith("~") && !/[$`]/.test(word) ? word : null;

// ---- the git calls of a command ----

type Steps = (string | null)[];

interface Call {
  sub: string;
  args: string[];
  /** `-c` or `--config-env` before the subcommand. */
  config: boolean;
  /** `xargs` adds more arguments. */
  openArgs: boolean;
  /** Variables set for this call. */
  env: string[];
  /** Each directory it may act in, as steps from the hook's; null for one that cannot be told. */
  places: (string[] | null)[];
}

interface Analysis {
  calls: Call[];
  /** Something that may run git could not be read. */
  opaque: boolean;
  /** Variables set for the rest of the command. */
  env: string[];
  /** The `cd` steps so far. */
  cds: Steps;
  aliasFailed: boolean;
  stdin: boolean;
  /** Something may be fed to a shell: a pipe, a redirection, a heredoc. */
  input: boolean;
  /** The command makes links. */
  links: boolean;
  /** Loops, functions: what stands later may run before. */
  jumps: boolean;
}

const MAX_DEPTH = 6;

const KEYWORDS = new Set("{ } ! if then else elif do while until time fi done".split(" "));
/** They print or search their arguments, and run nothing. */
const INERT = new Set("echo printf grep egrep fgrep rg man cat which type whereis head tail wc less".split(" "));
const SHELLS = new Set("bash sh zsh dash ksh fish".split(" "));
/** They run a text given as an argument, in a language not read here. */
const RUNNERS = new Set(
  "cmd powershell pwsh wsl ssh python python3 perl ruby node awk trap watch parallel script su flock".split(" "),
);
const DECLARATIONS = new Set("export declare typeset readonly local".split(" "));

/** Commands that run the command after their options, and which options take a value. */
const WRAPPERS: Record<string, string[]> = {
  ...{ command: [], builtin: [], noglob: [], nohup: [], setsid: [] },
  exec: ["-a"],
  nice: ["-n"],
  stdbuf: ["-i", "-o", "-e"],
  timeout: ["-s", "-k"],
  xargs: ["-I", "-n", "-L", "-P", "-d", "-E", "-s", "-a", "-l"],
};
const SUDO_VALUES = ["-u", "-g", "-C", "-D", "-h", "-p", "-r", "-t", "-U", "-T", "--chdir"];

/** Git's own subcommands, which no alias can replace. */
const BUILTIN = new Set(
  `add am annotate apply archive backfill bisect blame branch bugreport bundle cat-file check-attr check-ignore
  check-mailmap check-ref-format checkout checkout-index cherry cherry-pick citool clean clone column commit
  commit-graph commit-tree config count-objects credential describe diagnose diff diff-files diff-index diff-tree
  difftool fast-export fast-import fetch filter-branch fmt-merge-msg for-each-ref for-each-repo format-patch fsck gc
  get-tar-commit-id grep gui hash-object help hook imap-send index-pack init init-db instaweb interpret-trailers lfs
  log ls-files ls-remote ls-tree mailinfo mailsplit maintenance merge merge-base merge-file merge-tree mergetool mktag
  mktree multi-pack-index mv name-rev notes pack-objects pack-refs patch-id prune prune-packed pull push range-diff
  read-tree rebase reflog refs remote repack replace request-pull rerere reset restore rev-list rev-parse revert rm
  scalar send-email shortlog show show-branch show-index show-ref sparse-checkout stage stash status stripspace
  submodule subtree svn switch symbolic-ref tag unpack-objects update-index update-ref update-server-info var
  verify-commit verify-pack verify-tag version whatchanged worktree write-tree`.split(/\s+/),
);

const programName = (word: string) => (word.split(/[\\/]/).at(-1) ?? "").toLowerCase().replace(/\.exe$/, "");
const isAssignment = (word: string) => /^[A-Za-z_][A-Za-z0-9_]*\+?=/.test(word);
const nameOf = (word: string) => word.split("=")[0] ?? "";
const quoteAll = (words: string[]) => words.map((word) => `'${word.replaceAll("'", "'\\''")}'`).join(" ");

const runsGitWrite = (words: string[]) =>
  words.some(
    (word, i) => programName(word) === "git" && words.slice(i + 1).some((w) => w === "commit" || w === "push"),
  );

function analyze(source: string): Analysis {
  const found: Analysis = {
    ...{ calls: [], env: [], cds: [] },
    ...{ opaque: false, aliasFailed: false, stdin: false, input: false, links: false, jumps: false },
  };
  readScript(source, 0, found);
  return found;
}

function readScript(source: string, depth: number, found: Analysis): void {
  if (depth > MAX_DEPTH) {
    found.opaque = true;
    return;
  }
  const { commands, incomplete, stdin, input, functions } = parseShell(source);
  found.opaque ||= incomplete;
  found.stdin ||= stdin;
  found.input ||= input;
  found.jumps ||= functions || commands.some(([first]) => /^(for|while|until|select)$/.test(first ?? ""));
  found.links ||= commands.flat().some((word) => /^(ln|mklink)$/.test(programName(word)));
  for (const words of commands) readCommand(words, depth, found);
}

/** What follows the options; `--` ends them. */
function skipOptions(words: string[], withValue: string[] = []): string[] {
  let i = 0;
  for (; words[i]?.startsWith("-") && words[i] !== "-"; i++) {
    if (words[i] === "--") return words.slice(i + 1);
    if (withValue.includes(words[i] ?? "")) i++;
  }
  return words.slice(i);
}

/** One simple command: what wraps it is taken off, nested scripts are read, `cd` followed, a git call noted. */
function readCommand(command: string[], depth: number, found: Analysis): void {
  let words = command;
  let openArgs = false;
  const env: string[] = [];
  /** `env -C`, `sudo -D`: for this command alone. */
  const steps: Steps = [];
  for (;;) {
    while (words[0] !== undefined && isAssignment(words[0])) {
      env.push(nameOf(words[0]));
      words = words.slice(1);
    }
    const [first, ...rest] = words;
    if (first === undefined) {
      // Assignments alone change the shell's variables.
      found.env.push(...env);
      return;
    }
    const program = programName(first);
    // `git-commit`, as git installs its own parts.
    if (program.startsWith("git-")) {
      words = ["git", program.slice("git-".length), ...rest];
      continue;
    }
    const wrapped = Object.hasOwn(WRAPPERS, program) ? WRAPPERS[program] : undefined;
    // `command -v git` only tells where it is.
    if (program === "command" && /^-[vV]$/.test(rest[0] ?? "")) return;
    if (KEYWORDS.has(program)) words = skipOptions(rest);
    else if (wrapped) {
      openArgs ||= program === "xargs";
      words = skipOptions(rest, wrapped).slice(program === "timeout" ? 1 : 0);
    } else if (program === "sudo" || program === "doas") {
      words = skipOptions(rest, SUDO_VALUES);
      steps.push(...chdirs(rest.slice(0, rest.length - words.length), "-D"));
    } else if (program === "env") {
      const inner = readEnv(rest, depth, found, env, steps);
      if (!inner) return;
      words = inner;
    } else if (DECLARATIONS.has(program)) {
      found.env.push(...rest.filter((word) => !word.startsWith("-")).map(nameOf));
      return;
    } else if (program === "cd" || program === "pushd" || program === "chdir") {
      found.cds.push(plainDir(skipOptions(rest)[0]));
      return;
    } else if (program === "popd") {
      found.cds.push(null);
      return;
    } else if (SHELLS.has(program)) {
      readShell(words, depth, found);
      return;
    } else if (program === "eval") {
      readScript(rest.join(" "), depth + 1, found);
      return;
    } else if (program === "git") {
      const call = gitCall(rest, steps, found);
      if (!call) {
        // `xargs git`: what it does comes from elsewhere.
        found.opaque ||= openArgs;
        return;
      }
      found.opaque ||= runsText(call);
      // Pushes under another name have none of the arguments that are known here.
      const pushes = call.sub === "send-pack" || (call.sub === "subtree" && call.args.includes("push"));
      found.calls.push({ ...call, ...(pushes && { sub: "push" }), openArgs: openArgs || pushes, env });
      return;
    } else if (program === "." || program === "source") {
      // A script, unless it comes from this command.
      const [file] = skipOptions(rest);
      if (file === undefined ? found.input : isStdin(file)) found.opaque = true;
      return;
    } else {
      const text =
        RUNNERS.has(program) || (!INERT.has(program) && rest.some((word) => SHELLS.has(programName(word))))
          ? rest.join(" ")
          : "";
      if (first.includes("$") || (!INERT.has(program) && runsGitWrite(rest))) found.opaque = true;
      if (/\bgit\b/i.test(text) && mentionsGitWrite(text)) found.opaque = true;
      return;
    }
  }
}

function chdirs(options: string[], flag: string): Steps {
  return options.flatMap((word, i) => {
    if (word === flag || word === "--chdir") return plainDir(options[i + 1]);
    return word.startsWith("--chdir=") ? plainDir(word.slice("--chdir=".length)) : [];
  });
}

/** What `env` runs; null when nothing is left to read. */
function readEnv(words: string[], depth: number, found: Analysis, env: string[], steps: Steps): string[] | null {
  for (let i = 0; i < words.length; i++) {
    const word = words[i] ?? "";
    const apart = word === "-S" || word === "--split-string";
    const script = apart ? words[i + 1] : word.match(/^(?:--split-string=|-S)(.*)$/s)?.[1];
    if (script !== undefined) {
      found.env.push(...env.splice(0));
      readScript(`${script} ${quoteAll(words.slice(i + (apart ? 2 : 1)))}`, depth + 1, found);
      return null;
    }
    if (word === "-C" || word === "--chdir") steps.push(plainDir(words[++i]));
    else if (word.startsWith("--chdir=")) steps.push(plainDir(word.slice("--chdir=".length)));
    else if (word === "-u" || word === "--unset") i++;
    else if (isAssignment(word)) env.push(nameOf(word));
    else if (!word.startsWith("-")) return words.slice(i);
  }
  return null;
}

const isStdin = (file: string) => /^\/dev\/(stdin|fd\/|tty)/.test(file);

/** `bash -c '...'` is read. A script file cannot be, nor what comes by its input. */
function readShell(words: string[], depth: number, found: Analysis): void {
  if (/^--(version|help)$/.test(words[1] ?? "")) return;
  let i = 1;
  let isText = false;
  for (; /^[-+]./.test(words[i] ?? ""); i++) {
    const word = words[i] ?? "";
    if (word === "--") {
      i++;
      break;
    }
    // fish
    if (/^--(command|init-command)/.test(word)) found.opaque = true;
    if (word.startsWith("--")) {
      if (word === "--rcfile" || word === "--init-file") i++;
      continue;
    }
    if (word.startsWith("-") && word.includes("c")) isText = true;
    // `-eo pipefail`, `-O extglob`: each takes the next word.
    i += word.match(/o|O/g)?.length ?? 0;
  }
  const first = words[i];
  if (isText && first !== undefined) readScript(first, depth + 1, found);
  else if (first === undefined || first === "-") found.opaque ||= found.input;
  else if (isStdin(first) || runsGitWrite(words)) found.opaque = true;
}

/** Subcommands that run a command given to them. */
function runsText({ sub, args }: Pick<Call, "sub" | "args">): boolean {
  const runs =
    (sub === "submodule" && args.includes("foreach")) ||
    (sub === "rebase" && args.some((arg) => /^(-[a-z]*x|--ex)/.test(arg))) ||
    (sub === "bisect" && args[0] === "run") ||
    sub === "filter-branch" ||
    sub === "for-each-repo";
  return runs && mentionsGitWrite(args.join(" "));
}

const GIT_VALUES = [
  ...["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env"],
  ...["--attr-source", "--shallow-file", "--super-prefix"],
];
/** Git's options before a subcommand that take no value. One not known here could take the subcommand for its own. */
const GIT_FLAGS =
  /^(-[pPvh]|--(paginate|no-pager|no-replace-objects|no-lazy-fetch|no-optional-locks|no-advice|bare|version|help|exec-path|html-path|man-path|info-path|(literal|glob|noglob|icase)-pathspecs))$/;

function gitCall(
  words: string[],
  before: Steps,
  found: Analysis,
): Pick<Call, "sub" | "args" | "config" | "places"> | null {
  const { cds } = found;
  let config = false;
  const steps = [...before];
  let workTree: string | null | undefined;
  let gitDir: string | null | undefined;
  let i = 0;
  for (; words[i]?.startsWith("-"); i++) {
    const word = words[i] ?? "";
    const [name = ""] = word.split("=");
    // Another folder of git's own programs is as good as a setting.
    if (word.startsWith("-c") || name === "--config-env" || word.startsWith("--exec-path=")) config = true;
    else if (!GIT_VALUES.includes(name) && !GIT_FLAGS.test(name)) found.opaque = true;
    const value = word.includes("=") ? word.slice(word.indexOf("=") + 1) : words[i + 1];
    if (word === "-C") steps.push(plainDir(words[i + 1]));
    else if (name === "--work-tree") workTree = plainDir(value);
    else if (name === "--git-dir") gitDir = plainDir(value);
    if (GIT_VALUES.includes(word)) i++;
  }
  const sub = words[i];
  if (sub === undefined) return null;
  if (workTree !== undefined) steps.push(workTree);
  else if (gitDir !== undefined) {
    // The worktree of `<worktree>/.git` is its parent.
    const dir = gitDir?.replace(/[\\/]+$/, "");
    steps.push(dir && /(^|[\\/])\.git$/.test(dir) ? `${dir}/..` : null);
  }
  const places = new Map<string, string[] | null>();
  for (let k = 0; k <= cds.length; k++) {
    const all = [...cds.slice(0, k), ...steps];
    const known = all.includes(null) ? null : (all as string[]);
    places.set(JSON.stringify(known), known);
  }
  return { sub, args: words.slice(i + 1), config, places: [...places.values()] };
}

/** Puts what an alias runs in its place, a few levels deep. */
async function resolveAliases(found: Analysis, session: Session): Promise<void> {
  for (let level = 0; level < 5; level++) {
    let changed = false;
    for (const call of found.calls.splice(0)) {
      if (BUILTIN.has(call.sub) || call.sub.includes("$")) {
        found.calls.push(call);
        continue;
      }
      // In the repository the call acts in: the last directory that can be told.
      const dir = walk(session.cwd, call.places.findLast((steps) => steps !== null) ?? []);
      let value: string | null = null;
      try {
        value = await session.alias(dir, call.sub);
      } catch {
        found.aliasFailed = true;
      }
      if (value === null) {
        found.calls.push(call);
        continue;
      }
      changed = true;
      const args = quoteAll(call.args);
      const inner = analyze(value.startsWith("!") ? `${value.slice(1)} ${args}` : `git ${value} ${args}`);
      found.opaque ||= inner.opaque;
      found.env.push(...inner.env);
      for (const made of inner.calls) {
        found.calls.push({
          ...made,
          config: made.config || call.config,
          openArgs: made.openArgs || call.openArgs,
          env: [...made.env, ...call.env],
          places: call.places,
        });
      }
    }
    if (!changed) return;
  }
  // Still an alias after five levels.
  if (found.calls.some(({ sub }) => !BUILTIN.has(sub))) found.opaque = true;
}
