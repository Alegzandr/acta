/**
 * Finds VS Code and opens a folder in it. The program is started by its full
 * path with the folder as its one argument, never through a shell.
 */
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { envName, freshPath, isFile, splitPath, withoutSession } from "./claude/program.ts";
import { currentOs, type Os } from "./paths.ts";

type Env = NodeJS.ProcessEnv;
type Exists = (at: string) => Promise<boolean>;

/** What to run, before the folder. */
export type VsCode = [program: string, ...args: string[]];

const FLATPAKS = ["com.visualstudio.code", "com.visualstudio.code-insiders"];

/** The first of `candidates` that is there, each looked at in turn. */
async function first(candidates: string[], exists: Exists): Promise<string | null> {
  for (const candidate of candidates) if (await exists(candidate)) return candidate;
  return null;
}

/** `dirs` is the search path. */
export async function findVsCode(os: Os, env: Env, dirs: string[], file: Exists, dir: Exists): Promise<VsCode | null> {
  const { join, dirname } = os === "windows" ? path.win32 : path.posix;
  const named = (base: string, ...names: string[]) => names.map((name) => join(base, name));
  if (os === "windows") {
    // `code.cmd` would need cmd.exe, which reads the folder's name: the program beside it does not.
    const shims = dirs.map(
      async (at) => (await first(named(at, "code.cmd", "code-insiders.cmd"), file)) && dirname(at),
    );
    const value = (name: string) => env[envName(os, env, name)];
    const local = value("LOCALAPPDATA");
    const bases = [local && join(local, "Programs"), value("ProgramFiles"), value("ProgramFiles(x86)")];
    const installs = bases.flatMap((base) =>
      base ? named(base, "Microsoft VS Code", "Microsoft VS Code Insiders") : [],
    );
    const roots = [...(await Promise.all(shims)).filter((root) => root !== null), ...installs];
    const exe = await first(
      roots.flatMap((root) => named(root, "Code.exe", "Code - Insiders.exe")),
      file,
    );
    return exe ? [exe] : null;
  }
  const home = env.HOME;
  if (os === "macos") {
    const bases = ["/Applications", ...(home ? [join(home, "Applications")] : [])];
    const app = await first(
      bases.flatMap((base) => named(base, "Visual Studio Code.app", "Visual Studio Code - Insiders.app")),
      dir,
    );
    if (app) return ["/usr/bin/open", "-a", app];
  }
  // `/snap/bin` is not on the path of an app started from the menu.
  const bins = [...dirs, ...(os === "linux" ? ["/snap/bin"] : [])];
  const program = await first(
    ["code", "code-insiders"].flatMap((name) => bins.flatMap((bin) => named(bin, name))),
    file,
  );
  if (program || os === "macos") return program ? [program] : null;
  const flatpak = await first(
    dirs.flatMap((bin) => named(bin, "flatpak")),
    file,
  );
  if (!flatpak) return null;
  const roots = ["/var/lib/flatpak/app", ...(home ? [join(home, ".local/share/flatpak/app")] : [])];
  for (const id of FLATPAKS) {
    const installed = roots.flatMap((root) => named(root, id));
    if (await first(installed, dir)) return [flatpak, "run", id];
  }
  return null;
}

const isDir: Exists = (at) =>
  fs.stat(at).then(
    (stat) => stat.isDirectory(),
    () => false,
  );

let found: Promise<VsCode | null> | null = null;

/** On this computer, looked for once. */
export function vsCode(): Promise<VsCode | null> {
  found ??= freshPath().then((search) => {
    const dirs = splitPath(currentOs, search).filter((dir) => path.isAbsolute(dir));
    return findVsCode(currentOs, process.env, dirs, isFile, isDir);
  });
  return found;
}

/** False when it could not be started. It lives on after Acta. */
export async function openInVsCode(folder: string): Promise<boolean> {
  const [program, ...args] = (await vsCode()) ?? [];
  if (!program || !path.isAbsolute(folder)) return false;
  const child = spawn(program, [...args, folder], {
    cwd: path.dirname(folder),
    env: withoutSession(process.env),
    stdio: "ignore",
    detached: true,
  });
  return new Promise((resolve) => {
    child.once("error", () => resolve(false));
    child.once("spawn", () => {
      child.unref();
      resolve(true);
    });
  });
}
