/**
 * Per-OS locations. Pure: the OS and the base directories are arguments, so
 * the three layouts are tested on any host.
 *
 * | | Windows | macOS | Linux |
 * |---|---|---|---|
 * | data | `%LOCALAPPDATA%\ActaStore` | `~/Library/Application Support/Acta/store` | `$XDG_DATA_HOME/acta/store` |
 * | data of Acta 0.7 and earlier, only ever read | `%LOCALAPPDATA%\ActaData` | `~/Library/Application Support/Acta/data` | `$XDG_DATA_HOME/acta/data` |
 * | CLI | `%LOCALAPPDATA%\ActaCli\bin` | `~/Library/Application Support/ActaCli/bin` | `$XDG_DATA_HOME/acta-cli/bin` |
 *
 * On Windows the data is never under `%LOCALAPPDATA%\Acta`, the install root
 * that Velopack deletes at uninstall.
 */
import path from "node:path";

export type Os = "windows" | "macos" | "linux";

export const currentOs: Os =
  process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : "linux";

export interface BaseDirs {
  home?: string;
  localAppData?: string;
  xdgDataHome?: string;
  xdgStateHome?: string;
}

export function baseDirsFromEnv(env: NodeJS.ProcessEnv = process.env, os: Os = currentOs): BaseDirs {
  const dirs: BaseDirs = {};
  const home = os === "windows" ? env.USERPROFILE : env.HOME;
  if (home) dirs.home = home;
  if (env.LOCALAPPDATA) dirs.localAppData = env.LOCALAPPDATA;
  // The XDG specification says a relative value must be ignored.
  if (env.XDG_DATA_HOME?.startsWith("/")) dirs.xdgDataHome = env.XDG_DATA_HOME;
  if (env.XDG_STATE_HOME?.startsWith("/")) dirs.xdgStateHome = env.XDG_STATE_HOME;
  return dirs;
}

/** The directory Acta's own directories sit in, and the join of that OS. */
function root(os: Os, base: BaseDirs): { join: (...parts: string[]) => string; dir: string } {
  const need = (value: string | undefined, name: string): string => {
    if (!value) throw new Error(`${name} is not set`);
    return value;
  };
  switch (os) {
    case "windows":
      return { join: path.win32.join, dir: need(base.localAppData, "LOCALAPPDATA") };
    case "macos":
      return {
        join: path.posix.join,
        dir: path.posix.join(need(base.home, "HOME"), "Library", "Application Support"),
      };
    case "linux":
      return {
        join: path.posix.join,
        dir: base.xdgDataHome ?? path.posix.join(need(base.home, "HOME"), ".local", "share"),
      };
  }
}

/** `$XDG_DATA_HOME`: where the desktop looks for entries and icons. */
export const linuxDataHome = (base: BaseDirs) => root("linux", base).dir;

export function dataDir(os: Os, base: BaseDirs): string {
  const { join, dir } = root(os, base);
  return os === "windows" ? join(dir, "ActaStore") : join(dir, os === "macos" ? "Acta" : "acta", "store");
}

/** Where Acta 0.7 and earlier (the Rust app) kept its data. Never written. */
export function legacyDataDir(os: Os, base: BaseDirs): string {
  const { join, dir } = root(os, base);
  return os === "windows" ? join(dir, "ActaData") : join(dir, os === "macos" ? "Acta" : "acta", "data");
}

/** Holds the exported CLI and nothing else: uninstall deletes it whole. */
export function cliRoot(os: Os, base: BaseDirs): string {
  const { join, dir } = root(os, base);
  return join(dir, os === "linux" ? "acta-cli" : "ActaCli");
}

/** The local value that says what starts the installed app: the CLI starts it when its browser is asked for. */
export const APP_KEY = "app.path";
/** Started by Claude Code for its browser: behind what the user does. */
export const NO_FOCUS = "--no-focus";

/** The `acta` that the user and Claude Code run. */
export function exportedCli(os: Os = currentOs, base: BaseDirs = baseDirsFromEnv()): string {
  const { join } = root(os, base);
  return join(cliRoot(os, base), "bin", os === "windows" ? "acta.exe" : "acta");
}

export function logFile(os: Os, base: BaseDirs): string {
  switch (os) {
    case "windows":
      return path.win32.join(dataDir(os, base), "logs", "acta.log");
    case "macos":
      return path.posix.join(base.home ?? "/", "Library", "Logs", "Acta", "acta.log");
    case "linux":
      return path.posix.join(
        base.xdgStateHome ?? path.posix.join(base.home ?? "/", ".local", "state"),
        "acta",
        "acta.log",
      );
  }
}
