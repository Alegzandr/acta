/**
 * Claude Code's `Read(...)` deny rules, so that a document read by Acta is not
 * a way around them (ADR 0020, 2). The documented patterns
 * (code.claude.com/docs/en/permissions, "Read and Edit") are matched from every
 * directory they may be relative to, and what cannot be interpreted refuses the
 * file: it fails closed. A rule that only takes something back (`!`) is not
 * honoured.
 */
import fs from "node:fs";
import path from "node:path";
import { isGlob, parseIgnore, verdict } from "../../files/ignore.ts";
import { currentOs, type Os } from "../../paths.ts";
import { withoutBom } from "../../text.ts";

/** One settings file, and the directory its `/path` rules start from. */
export interface Source {
  file: string;
  base: string;
}

const REFUSALS = {
  denied: "a Read deny rule of Claude Code's settings matches it",
  settings: "Claude Code's settings cannot be read, so its deny rules are not known",
  pattern: "a Read deny rule of Claude Code's settings cannot be interpreted here",
};
/** Why a file may not be read: a rule, settings that are not readable or not of the documented shape, or a rule unknown to Acta. */
export type Refusal = keyof typeof REFUSALS;
export const refusalText = (why: Refusal) => REFUSALS[why];

/** The directory of the settings that an administrator put on this machine. */
export const managedDir = (os: Os = currentOs) =>
  ({
    windows: "C:\\Program Files\\ClaudeCode",
    macos: "/Library/Application Support/ClaudeCode",
    linux: "/etc/claude-code",
  })[os];

export interface SettingsPlaces {
  /** Claude Code's own directory, `~/.claude`. */
  configDir: string | null;
  managedDir: string | null;
  /** The start directory of the session, then each root. */
  dirs: readonly string[];
}

/** The settings files a session sees: the user's, each directory's, and the managed ones. */
export function settingsSources({ configDir, managedDir: managed, dirs }: SettingsPlaces): Source[] {
  const own = configDir === null ? [] : [{ file: path.join(configDir, "settings.json"), base: configDir }];
  const project = dirs.flatMap((base) =>
    ["settings.json", "settings.local.json"].map((name) => ({ file: path.join(base, ".claude", name), base })),
  );
  const base = dirs[0] ?? "";
  const parts = managed === null ? "" : path.join(managed, "managed-settings.d");
  const dropped = parts
    ? listed(parts)
        .filter((name) => name.endsWith(".json"))
        .sort()
        .map((name) => ({ file: path.join(parts, name), base }))
    : [];
  const byAdmin = managed === null ? [] : [{ file: path.join(managed, "managed-settings.json"), base }, ...dropped];
  const all = [...own, ...project, ...byAdmin];
  return all.filter(({ file }, i) => all.findIndex((other) => other.file === file) === i);
}

function listed(dir: string): string[] {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** `Read`, or a glob in the tool's place that covers it. */
const namesRead = (tool: string) =>
  /^[a-z*]+$/i.test(tool) && new RegExp(`^${tool.replace(/\*+/g, ".*")}$`).test("Read");

/** The deny rules of some settings files, ready to test files. */
export class DenyRules {
  readonly #home: string | null;
  /** Where relative rules may start from. */
  readonly #dirs: readonly string[];
  /** What each `Read(...)` names, and the base of its settings. */
  readonly #patterns: { pattern: string; base: string }[] = [];
  #all = false;
  #broken = false;

  constructor(sources: readonly Source[], { home, dirs }: { home: string | null; dirs: readonly string[] }) {
    this.#home = home;
    this.#dirs = dirs;
    for (const { file, base } of sources) {
      try {
        this.#add(withoutBom(fs.readFileSync(file, "utf8")), base);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        // `ENOTDIR`: something above it is a file, so there are no settings there.
        if (code !== "ENOENT" && code !== "ENOTDIR") this.#broken = true;
      }
    }
  }

  /** Throws on anything that is not the documented shape. */
  #add(text: string, base: string): void {
    if (!text.trim()) return;
    const settings: unknown = JSON.parse(text);
    if (!isObject(settings)) throw new Error("not an object");
    const permissions = settings.permissions ?? {};
    if (!isObject(permissions)) throw new Error("not an object");
    const deny = permissions.deny ?? [];
    if (!Array.isArray(deny)) throw new Error("not a list");
    for (const rule of deny) {
      if (typeof rule !== "string") throw new Error("not a rule");
      const [, tool = "", inside] = /^([^(]*)(?:\((.*))?$/s.exec(rule.trim()) ?? [];
      if (!namesRead(tool.trim())) continue;
      if (inside === undefined) this.#all = true;
      else if (inside.endsWith(")")) this.#patterns.push({ pattern: inside.slice(0, -1).trim(), base });
      else this.#broken = true;
    }
  }

  /** Why one of `paths` (a file's real path, and the path as asked) may not be read; null when all may. */
  refusal(paths: readonly string[]): Refusal | null {
    if (this.#broken) return "settings";
    if (this.#all) return "denied";
    const asked = paths.map(posix);
    const found = this.#patterns.map(({ pattern, base }) => this.#matches(pattern, base, asked));
    return found.includes(true) ? "denied" : found.includes(null) ? "pattern" : null;
  }

  /** Null when the pattern cannot be interpreted. */
  #matches(text: string, base: string, paths: readonly string[]): boolean | null {
    const pattern = currentOs === "windows" ? text.replaceAll("\\", "/") : text;
    if (pattern.startsWith("!")) return false;
    if (!pattern || /[{}$%\0\n]/.test(pattern) || pattern.split("/").includes("..")) return null;
    if (["*", "**", "/**", "//**", "./**", "**/*"].includes(pattern)) return true;
    // `Read(file_path:...)`, a rule on the parameter, has no documented meaning as a pattern.
    if (pattern.includes(":") && drivePath(pattern) === null) return null;
    const anchored = this.#anchored(pattern, base);
    if (!anchored) return null;
    // A rule through a linked directory applies where it leads too.
    const linked = [...anchored, ...anchored.flatMap((one) => throughLink(one) ?? [])];
    // `a**/b`: some matchers let these stars cross a `/`, others do not. Both are refused.
    const all = [...new Set(linked.flatMap((one) => [one, one.replace(/(?<=[^/])\*{2,}|\*{2,}(?=[^/*])/g, "*/**/*")]))];
    // As written, then with letter case and Unicode form out of the way: two of
    // the three systems tell neither apart, and refusing more is the safe side.
    // Both, as folding a class such as `[A-z]` drops what lies between the cases.
    const found = all.flatMap((one) => [matchesOne(one, paths), matchesOne(folded(one), paths.map(folded))]);
    return found.includes(true) ? true : found.includes(null) ? null : false;
  }

  /** As absolute patterns; null when it cannot be told where it starts. */
  #anchored(pattern: string, base: string): string[] | null {
    if (pattern.startsWith("//")) return [pattern.slice(1)];
    if (pattern.startsWith("~")) {
      const inHome = pattern.startsWith("~/") && this.#home !== null;
      return inHome ? [`${escaped(posix(this.#home as string))}${pattern.slice(1)}`] : null;
    }
    const drive = drivePath(pattern);
    if (drive !== null) return [drive];
    // From the settings file for `/path`, from the current directory
    // otherwise. Which one a session has is not known for sure: each counts.
    const rest = pattern.replace(/^(\.\/)+/, "").replace(/^\/+/, "");
    if (!rest) return null;
    // A bare name, and `dir/**`, match at any depth.
    const anywhere =
      !pattern.startsWith("/") &&
      !rest
        .replace(/\/+$/, "")
        .replace(/\/\*\*$/, "")
        .includes("/");
    return [base, ...this.#dirs].flatMap((dir) => {
      const from = escaped(posix(dir)).replace(/\/+$/, "");
      return [`${from}/${rest}`, ...(anywhere ? [`${from}/**/${rest}`] : [])];
    });
  }
}

/** Whether the pattern names one of `paths` or a directory above it, in any ASCII case. */
function matchesOne(pattern: string, paths: readonly string[]): boolean | null {
  const rules = parseIgnore(pattern, true);
  if (rules.length !== 1 || !pattern.split("/").every(isGlob)) return null;
  return paths.some((file) => {
    const parts = file.split("/").filter(Boolean);
    return parts.some((_, i) => verdict(rules, parts.slice(0, i + 1), i + 1 < parts.length) === true);
  });
}

/**
 * Letter by letter, through upper case first: it brings together letters with
 * two lower case forms (`σ` and `ς`), which a whole word would tell apart.
 */
const folded = (text: string) =>
  [...text.normalize("NFC").toUpperCase()]
    .map((c) => c.toLowerCase())
    .join("")
    .normalize("NFC");

/** A path as the rules write it: with `/`, and `/c/...` for a Windows drive. */
function posix(file: string): string {
  if (currentOs !== "windows") return file;
  const text = file.replaceAll("\\", "/").replace(/^\/\/\?\//, "");
  return drivePath(text) ?? text;
}

/** `C:/x` as `/c/x`. */
function drivePath(text: string): string | null {
  const [, drive, rest] = /^([a-z]):([\\/].*)$/is.exec(text) ?? [];
  return drive && rest ? `/${drive.toLowerCase()}${rest.replaceAll("\\", "/")}` : null;
}

const escaped = (text: string) => text.replace(/[*?[\]\\!#]/g, "\\$&");

/** The pattern with its plain leading directory resolved, when that leads elsewhere. */
function throughLink(pattern: string): string | null {
  const parts = pattern.split("/");
  const glob = parts.findIndex((part) => /[*?[\\]/.test(part));
  // The longest plain directory that exists.
  for (let n = glob < 0 ? parts.length : glob; n >= 2; n--) {
    const dir = parts.slice(0, n).join("/");
    const native = currentOs === "windows" ? dir.replace(/^\/([a-z])(\/|$)/i, "$1:/") : dir;
    let real: string;
    try {
      real = posix(fs.realpathSync.native(native));
    } catch {
      continue;
    }
    return real === dir ? null : [escaped(real.replace(/\/+$/, "")), ...parts.slice(n)].join("/");
  }
  return null;
}
