/**
 * Git's ignore rules, matched without running git: the global excludes file,
 * `info/exclude`, and each `.gitignore` from the worktree's root down. The
 * deepest file wins, and in a file the last pattern. A pattern is matched
 * segment by segment, never as a regular expression: one written to backtrack
 * for minutes cannot hold the app.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { inspect } from "../git/info.ts";

type Test = (name: string) => boolean;

interface Rule {
  ignores: boolean;
  dirOnly: boolean;
  /** One per path segment; `**` stands for any number of them. */
  segments: (Test | "**")[];
}

/** Git ignores case where the file system does. */
const FOLD = process.platform !== "linux";

const CLASSES: Record<string, RegExp> = {
  ...{ alnum: /[a-z0-9]/i, alpha: /[a-z]/i, blank: /[ \t]/, cntrl: /\p{Cc}/u, digit: /[0-9]/, graph: /[!-~]/ },
  ...{ lower: /[a-z]/, print: /[ -~]/, punct: /[!-/:-@[-`{-~]/, space: /\s/, upper: /[A-Z]/, xdigit: /[0-9a-f]/i },
};

export function parseIgnore(text: string, fold = FOLD): Rule[] {
  return text
    .replace(/^\ufeff/, "")
    .split("\n")
    .flatMap((line) => parseRule(line.replace(/\r$/, ""), fold) ?? []);
}

function parseRule(line: string, fold: boolean): Rule | null {
  // Trailing spaces do not count, unless escaped.
  let pattern = line.replace(/(\\\s|[^\s])\s*$|^\s+$/, "$1");
  if (!pattern || pattern.startsWith("#")) return null;
  const ignores = !pattern.startsWith("!");
  if (!ignores) pattern = pattern.slice(1);
  const dirOnly = pattern.endsWith("/");
  if (dirOnly) pattern = pattern.slice(0, -1);
  const anchored = pattern.includes("/");
  const parts = pattern.replace(/^\//, "").split("/");
  if (parts.length === 1 && !parts[0]) return null;
  const segments: Rule["segments"] = parts.map((part) => (part === "**" ? part : segmentTest(part, fold)));
  // `logs/**` is what is in `logs`, not `logs`; `**` elsewhere may stand for nothing.
  if (segments.at(-1) === "**") segments.push(() => true);
  return { ignores, dirOnly, segments: anchored ? segments : ["**", ...segments] };
}

function segmentTest(glob: string, fold: boolean): Test {
  const cased = (text: string) => (fold ? text.toLowerCase() : text);
  // What most patterns are: a name, `*.log`, `cache*`.
  const simple = glob.match(/^(\*?)([^*?[\\]*)(\*?)$/);
  if (simple) {
    const [, before, plain = "", after] = simple;
    const text = cased(plain);
    if (before && after) return (name) => cased(name).includes(text);
    if (before) return (name) => cased(name).endsWith(text);
    if (after) return (name) => cased(name).startsWith(text);
    return (name) => cased(name) === text;
  }
  const tokens = tokenize([...glob], fold);
  return (name) => tokens !== null && matches(tokens, [...name], "*", (token, c) => token(c));
}

/** Null for a pattern that cannot match: a class that does not end, a lone backslash. */
function tokenize(glob: string[], fold: boolean): (Test | "*")[] | null {
  const either = (test: Test): Test => (fold ? (c) => test(c.toLowerCase()) || test(c.toUpperCase()) : test);
  const tokens: (Test | "*")[] = [];
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*") {
      if (tokens.at(-1) !== "*") tokens.push("*");
    } else if (c === "?") tokens.push(() => true);
    else if (c === "[") {
      const negated = glob[i + 1] === "!" || glob[i + 1] === "^";
      if (negated) i++;
      const tests: Test[] = [];
      for (let first = true; ; first = false) {
        let from = glob[++i];
        if (from === undefined) return null;
        if (from === "]" && !first) break;
        const name =
          from === "[" &&
          glob[i + 1] === ":" &&
          glob
            .slice(i + 2)
            .join("")
            .match(/^([a-z]+):\]/)?.[1];
        if (name) {
          const known = CLASSES[name];
          if (!known) return null;
          tests.push((x) => known.test(x));
          i += name.length + 3;
          continue;
        }
        if (from === "\\") from = glob[++i];
        if (from === undefined) return null;
        const start = from;
        let end = start;
        if (glob[i + 1] === "-" && glob[i + 2] !== undefined && glob[i + 2] !== "]") {
          i += 2;
          end = (glob[i] === "\\" ? glob[++i] : glob[i]) ?? start;
        }
        tests.push((x) => start <= x && x <= end);
      }
      const within = either((x) => tests.some((test) => test(x)));
      tokens.push((x) => within(x) !== negated);
    } else {
      const plain = c === "\\" ? glob[++i] : c;
      if (plain === undefined) return null;
      tokens.push(either((x) => x === plain));
    }
  }
  return tokens;
}

/** Whether one segment of a pattern can be read, for a caller that must not take an unreadable one for a match of nothing. */
export const isGlob = (segment: string): boolean => {
  const tokens = tokenize([...segment], false);
  // A named class covers ASCII only, and a range the wrong way round nothing.
  const ranges = [...segment.matchAll(/\[[!^]?\]?[^\]]*\]?/g)].flatMap(([one]) => [...one.matchAll(/(.)-([^\]])/gsu)]);
  return tokens !== null && !segment.includes("[:") && ranges.every(([, from = "", to = ""]) => from <= to);
};

/** Whether `items` match `pattern`, whose `wild` stands for any number of them. Never exponential. */
function matches<T, I>(
  pattern: readonly (T | string)[],
  items: readonly I[],
  wild: string,
  test: (token: T, item: I) => boolean,
): boolean {
  let p = 0;
  let i = 0;
  let star = -1;
  let from = 0;
  while (i < items.length) {
    const token = pattern[p];
    if (token === wild) {
      star = p++;
      from = i;
    } else if (token !== undefined && test(token as T, items[i] as I)) {
      p++;
      i++;
    } else if (star !== -1) {
      p = star + 1;
      i = ++from;
    } else return false;
  }
  while (pattern[p] === wild) p++;
  return p === pattern.length;
}

function ruleMatches({ dirOnly, segments }: Rule, parts: string[], isDir: boolean): boolean {
  if (dirOnly && !isDir) return false;
  return matches<Test, string>(segments, parts, "**", (test, name) => test(name));
}

/** True or false when a rule of the list says so. */
export function verdict(rules: Rule[], parts: string[], isDir: boolean): boolean | null {
  return rules.findLast((rule) => ruleMatches(rule, parts, isDir))?.ignores ?? null;
}

/** `links`: the user's own file may be one. In a worktree git does not follow it either. */
const readRules = async (file: string, links = false): Promise<Rule[]> => {
  // Anything but a file (a pipe) would be waited for.
  const stat = await (links ? fs.stat(file) : fs.lstat(file)).catch(() => null);
  return stat?.isFile() ? parseIgnore(await fs.readFile(file, "utf8").catch(() => "")) : [];
};

/** The user's own excludes file, as `~/.gitconfig` names it. */
async function globalRules(): Promise<Rule[]> {
  const config = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  let named: string | undefined;
  for (const file of [path.join(config, "git", "config"), path.join(os.homedir(), ".gitconfig")]) {
    const text = await fs.readFile(file, "utf8").catch(() => "");
    const core = text.matchAll(/^\s*\[core\]([^[]*)/gim);
    for (const [, body = ""] of core) named = body.match(/^\s*excludesfile\s*=\s*"?(.*?)"?\s*$/im)?.[1] ?? named;
  }
  if (named === undefined) return readRules(path.join(config, "git", "ignore"), true);
  const file = named.replaceAll("\\\\", "\\").replace(/^~(?=[\\/])/, os.homedir());
  return path.isAbsolute(file) ? readRules(file, true) : [];
}

/** By directory. */
export type KnownRules = Map<string, Promise<IgnoreRules | null>>;

/** The rules that apply in one directory. */
export class IgnoreRules {
  readonly #levels: { rules: Rule[]; depth: number }[];
  /** From the worktree's root. */
  readonly #parts: string[];
  /** The directory is ignored itself, and so is all it holds. */
  readonly #ignored: boolean;

  private constructor(levels: { rules: Rule[]; depth: number }[], parts: string[], ignored: boolean) {
    this.#levels = levels;
    this.#parts = parts;
    this.#ignored = ignored;
  }

  /** Null outside a repository, where nothing is hidden. `known`: what a directory shares with those above it. */
  static in(dir: string, known: KnownRules = new Map()): Promise<IgnoreRules | null> {
    const found = known.get(dir) ?? IgnoreRules.#read(dir, known);
    known.set(dir, found);
    return found;
  }

  static async #read(dir: string, known: KnownRules): Promise<IgnoreRules | null> {
    if (!(await fs.lstat(path.join(dir, ".git")).catch(() => null))) {
      const parent = path.dirname(dir);
      const above = parent === dir ? null : await IgnoreRules.in(parent, known);
      return above ? above.enter(dir, path.basename(dir)) : null;
    }
    const info = await inspect(dir);
    if (!info) return null;
    const [global, exclude, own] = await Promise.all([
      globalRules(),
      readRules(path.join(info.commonDir, "info", "exclude"), true),
      readRules(path.join(info.root, ".gitignore")),
    ]);
    return new IgnoreRules(
      [global, exclude, own].map((list) => ({ rules: list, depth: 0 })),
      [],
      false,
    );
  }

  /** The rules of a directory in this one. `hasFile`: whether it holds a `.gitignore`, when known. */
  async enter(dir: string, name: string, hasFile = true): Promise<IgnoreRules> {
    const parts = [...this.#parts, name];
    if (this.ignores(name, true)) return new IgnoreRules([], parts, true);
    const own = hasFile ? await readRules(path.join(dir, ".gitignore")) : [];
    return new IgnoreRules(
      own.length ? [...this.#levels, { rules: own, depth: parts.length }] : this.#levels,
      parts,
      false,
    );
  }

  ignores(name: string, isDir: boolean): boolean {
    if (this.#ignored) return true;
    const parts = [...this.#parts, name];
    for (let i = this.#levels.length - 1; i >= 0; i--) {
      const level = this.#levels[i];
      const said = level && verdict(level.rules, parts.slice(level.depth), isDir);
      if (typeof said === "boolean") return said;
    }
    return false;
  }
}
