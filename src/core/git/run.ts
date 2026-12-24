/**
 * The one way Acta runs git (ADR 0011). Whatever the repository, a run never
 * waits for a person, never outlives its limit and starts no program the
 * repository names:
 *
 * - git is found on the PATH here and run by its full path, so that a
 *   `git.exe` lying in the repository is never taken for it.
 * - No hook (`core.hooksPath` points nowhere, and `programsOff` for those of the config) and no file system monitor.
 * - None of the `GIT_*` variables of a git process around Acta, and none of
 *   the config they may carry.
 * - No prompt: a sign-in fails. No console window on Windows.
 * - The whole process tree is killed at the limit.
 *
 * `read` adds what the views need: no lock taken, nothing downloaded, paths
 * taken literally, no pager, and no filter the repository defines.
 */
import { execFile, spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { ActaError } from "../error.ts";

export type GitProblem =
  | "no_git"
  | "not_a_repository"
  | "timed_out"
  | "no_upstream"
  | "detached"
  | "not_fast_forward"
  | "local_changes"
  | "sign_in_needed"
  | "network"
  | "branch_not_found"
  | "branch_exists"
  | "invalid_branch_name"
  | "checked_out_elsewhere"
  | "not_downloaded"
  | "other";

const MESSAGES: Record<Exclude<GitProblem, "other">, string> = {
  no_git: "git is not installed",
  not_a_repository: "not a git repository",
  timed_out: "git took too long",
  no_upstream: "the branch has no upstream",
  detached: "HEAD is detached",
  not_fast_forward: "the branch has diverged; not a fast-forward",
  local_changes: "local changes would be overwritten",
  sign_in_needed: "the remote needs a sign-in",
  network: "the remote could not be reached",
  branch_not_found: "no such branch",
  branch_exists: "a branch with this name exists",
  invalid_branch_name: "not a valid branch name",
  checked_out_elsewhere: "the branch is checked out in another worktree",
  not_downloaded: "not downloaded in this clone",
};

/** Why git did not do it. `message` is for the user: it may name a file, so it is never logged. */
export class GitError extends ActaError {
  readonly problem: GitProblem;

  constructor(problem: GitProblem, message = problem === "other" ? "git failed" : MESSAGES[problem]) {
    super("git", message, { problem });
    this.problem = problem;
  }
}

const PROBLEMS: [GitProblem, RegExp][] = [
  ["not_downloaded", /lazy fetching disabled/],
  ["not_a_repository", /not a git repository/],
  ["no_upstream", /no tracking information|no upstream/],
  ["detached", /not currently on a branch/],
  ["local_changes", /would be overwritten|please commit your changes or stash them/],
  ["not_fast_forward", /not possible to fast-forward|diverging branches|non-fast-forward/],
  [
    "sign_in_needed",
    /terminal prompts disabled|could not read (username|password)|authentication failed|permission denied \(publickey|host key verification failed/,
  ],
  ["network", /could not resolve host|unable to access|could not read from remote|connection (timed out|refused)/],
  ["checked_out_elsewhere", /is already used by worktree|is already checked out at/],
  ["branch_exists", /already exists/],
  ["invalid_branch_name", /not a valid branch name/],
  ["branch_not_found", /invalid reference|did not match any/],
];

/** Tells git's messages apart, which `LC_ALL=C` keeps in English. */
export function classify(stderr: string): GitError {
  const text = stderr.toLowerCase();
  const known = PROBLEMS.find(([, pattern]) => pattern.test(text));
  if (known) return new GitError(known[0]);
  const last = stderr
    .split("\n")
    .map((line) => line.trim())
    .findLast(Boolean);
  return new GitError("other", last?.slice(0, 200));
}

/** Variables the user may need for git to work at all: certificates, ssh, where git lives. */
const KEPT = /^GIT_(SSL_.*|SSH|SSH_VARIANT|EXEC_PATH|TEMPLATE_DIR|CONFIG_(GLOBAL|SYSTEM|NOSYSTEM))$/i;

export function environment(from: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const kept = Object.entries(from).filter(([name]) => !/^(GIT_|LC_ALL$|LANGUAGE$)/i.test(name) || KEPT.test(name));
  return {
    ...Object.fromEntries(kept),
    GIT_OPTIONAL_LOCKS: "0",
    GIT_TERMINAL_PROMPT: "0",
    GCM_INTERACTIVE: "never",
    LC_ALL: "C",
    LANGUAGE: "C",
  };
}

/** Absolute directories only: `.` in the PATH would be the repository. */
async function find(): Promise<string | null> {
  const windows = process.platform === "win32";
  const name = windows ? "git.exe" : "git";
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    const clean = windows ? dir.replaceAll('"', "") : dir;
    if (!path.isAbsolute(clean)) continue;
    const file = path.join(clean, name);
    const usable = await fs.access(file, windows ? fs.constants.F_OK : fs.constants.X_OK).then(
      async () => (await fs.stat(file)).isFile(),
      () => false,
    );
    if (usable) return file;
  }
  return null;
}

let found: string | null = null;

/** Looked for again until it is there: the user may install it while Acta runs. */
async function gitProgram(): Promise<string> {
  found ??= await find();
  if (!found) throw new GitError("no_git");
  return found;
}

export interface Run {
  /** Milliseconds. */
  limit: number;
  /** Bytes of output kept: git is stopped there. */
  cap?: number;
  /** Another program in git's place: a test's stand-in. */
  program?: string;
  config?: string[];
  env?: NodeJS.ProcessEnv;
  /** Stops git: nobody waits for the answer. */
  signal?: AbortSignal;
}

export interface Output {
  code: number;
  stdout: Buffer;
  stderr: string;
  /** The output reached its cap. */
  truncated: boolean;
}

const OUTPUT_BYTES = 64 * 1024 * 1024;
const STDERR_BYTES = 64 * 1024;

export function killTree(pid: number): void {
  if (process.platform === "win32") {
    const taskkill = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe");
    execFile(taskkill, ["/pid", String(pid), "/t", "/f"], { windowsHide: true }, () => {});
    return;
  }
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // Already gone.
  }
}

/** Runs git to its end, whatever its exit code. */
export async function output(dir: string, args: string[], run: Run): Promise<Output> {
  const { limit, cap = OUTPUT_BYTES, config = [], env, signal } = run;
  if (signal?.aborted) throw new GitError("other", "stopped");
  const program = run.program ?? (await gitProgram());
  const settings = ["core.fsmonitor=false", "core.hooksPath=/dev/null", ...config].flatMap((c) => ["-c", c]);
  return new Promise((resolve, reject) => {
    const child = spawn(program, ["--no-optional-locks", ...settings, ...args], {
      cwd: dir,
      env: { ...environment(), ...env },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      // A process group of its own, to be killed whole.
      detached: process.platform !== "win32",
    });
    const out: Buffer[] = [];
    let size = 0;
    let stderr = "";
    let ended = false;
    const end = (action: () => void) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", aborted);
      action();
    };
    const stop = () => {
      if (child.pid !== undefined) killTree(child.pid);
      child.stdout.destroy();
      child.stderr.destroy();
    };
    const result = (code: number, truncated: boolean): Output => ({
      code,
      stdout: Buffer.concat(out),
      stderr,
      truncated,
    });
    const timer = setTimeout(
      () =>
        end(() => {
          stop();
          reject(new GitError("timed_out"));
        }),
      limit,
    );
    const aborted = () =>
      end(() => {
        stop();
        reject(new GitError("other", "stopped"));
      });
    signal?.addEventListener("abort", aborted);
    child.stdout.on("data", (chunk: Buffer) => {
      if (ended) return;
      const room = cap - size;
      size += Math.min(room, chunk.length);
      out.push(chunk.length > room ? chunk.subarray(0, room) : chunk);
      if (chunk.length <= room) return;
      end(() => {
        stop();
        resolve(result(0, true));
      });
    });
    child.stderr.setEncoding("utf8").on("data", (text: string) => {
      if (stderr.length < STDERR_BYTES) stderr += text;
    });
    child.on("error", (error: NodeJS.ErrnoException) =>
      end(() => {
        // Also what a folder that is gone gives.
        if (error.code !== "ENOENT") return reject(new GitError("other", error.code));
        fs.access(dir).then(
          () => {
            found = null;
            reject(new GitError("no_git"));
          },
          () => reject(new GitError("not_a_repository")),
        );
      }),
    );
    child.on("close", (code) => end(() => resolve(result(code ?? -1, false))));
  });
}

/** Runs git and requires that it succeeds. */
export async function run(dir: string, args: string[], options: Run): Promise<Output> {
  const done = await output(dir, args, options);
  if (done.code !== 0) throw classify(done.stderr);
  return done;
}

export const text = async (dir: string, args: string[], options: Run): Promise<string> =>
  (await run(dir, args, options)).stdout.toString("utf8");

// ---- reads ----

const READ = {
  config: ["core.quotepath=off"],
  // No protocol: a git too old to know `NO_LAZY_FETCH` downloads nothing either.
  env: { GIT_PAGER: "cat", GIT_LITERAL_PATHSPECS: "1", GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "none" },
};

/** Git LFS as `git lfs install --local` writes it: the user's own program, found on the PATH. */
const LFS = /^filter\.lfs\.(clean|process)\n(git-lfs clean -- %f|git-lfs filter-process)$/;
/** Programs of the repository's own that Git LFS would run. */
const LFS_EXTENSION = /^lfs\.extension\./i;

/**
 * Turns off, by the environment, what the config would have git start.
 *
 * `status` and `diff` run the clean filter of a changed file. A filter of the
 * user's own config is theirs; one that the repository brings in its config
 * could be anything, and is turned off. Such a file is compared as it lies.
 * Hooks, which newer versions of git also read from the config, are all off.
 */
export async function programsOff(dir: string, options: Run, filters = true): Promise<NodeJS.ProcessEnv> {
  const keys = "^(filter\\..*\\.(clean|process)|hook\\..*\\.command|lfs\\..*)$";
  const listed = await output(dir, ["config", "--show-scope", "-z", "--includes", "--get-regexp", keys], options);
  // 1: no such key.
  if (listed.code > 1 || listed.code < 0) throw classify(listed.stderr);
  if (listed.truncated) throw new GitError("other", "git printed too much");
  const fields = listed.stdout.toString("utf8").split("\0");
  const off = new Map<string, string>();
  const noFilter = (name: string) => {
    off.set(`${name}.clean`, "").set(`${name}.process`, "").set(`${name}.required`, "false");
  };
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const entry = fields[i + 1] ?? "";
    const key = entry.split("\n")[0] ?? "";
    const own = /^(local|worktree)$/.test(fields[i] ?? "");
    const name = key.slice(0, key.lastIndexOf("."));
    // A name that is not UTF-8 would not be found again: it stays on, so nothing is run.
    if (key.includes("\ufffd")) throw new GitError("other", "a filter or a hook has an unreadable name");
    if (key.startsWith("hook.")) off.set(`${name}.enabled`, "false");
    else if (!filters || !own) continue;
    else if (LFS_EXTENSION.test(key)) noFilter("filter.lfs");
    else if (key.startsWith("filter.") && !LFS.test(entry)) noFilter(name);
  }
  // By the environment: a name may hold a `=`, which `-c` would read as the end of the key.
  return {
    GIT_CONFIG_COUNT: String(off.size),
    ...Object.fromEntries(
      [...off].flatMap(([key, value], i) => [
        [`GIT_CONFIG_KEY_${i}`, key],
        [`GIT_CONFIG_VALUE_${i}`, value],
      ]),
    ),
  };
}

export async function read(dir: string, args: string[], options: Run): Promise<Output> {
  return run(dir, args, { ...options, config: READ.config, env: { ...READ.env, ...options.env } });
}

export async function readText(dir: string, args: string[], options: Run): Promise<string> {
  const { stdout, truncated } = await read(dir, args, options);
  if (truncated) throw new GitError("other", "git printed too much");
  return stdout.toString("utf8");
}
