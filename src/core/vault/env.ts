/**
 * Reads a `.env` text (components-vault.md 5): `NAME=value` lines, `export`
 * dropped, `#` comments, values in double quotes with escapes or literal in
 * single quotes, both over several lines. What is not read is told by its
 * line number only.
 */
import { isBuiltinName } from "./model.ts";

export interface EnvText {
  /** In the order of the text; a name given twice keeps its last value. */
  variables: Map<string, string>;
  /** Lines that are no variable, from 1. */
  skipped: number[];
  /** Names no custom field takes, left out. */
  reserved: string[];
}

const ESCAPES: Record<string, string> = { n: "\n", r: "\r", t: "\t", "\n": "\\\n" };
const DOUBLE = /^"([^"\\]*(?:\\[\s\S][^"\\]*)*)"[^\S\n]*(?:#[^\n]*)?(?=\n|$)/;
const SINGLE = /^'([^']*)'[^\S\n]*(?:#[^\n]*)?(?=\n|$)/;

export function parseEnv(input: string): EnvText {
  const out: EnvText = { variables: new Map(), skipped: [], reserved: [] };
  let rest = input.replaceAll("\r\n", "\n");
  let line = 0;
  /** Drops what was read, whole lines at a time. */
  const next = (from: number) => {
    const end = rest.indexOf("\n", from);
    const read = end < 0 ? rest : rest.slice(0, end);
    line += read.split("\n").length;
    rest = end < 0 ? "" : rest.slice(end + 1);
  };
  while (rest !== "") {
    const number = line + 1;
    const head = /^[^\S\n]*(?:export[^\S\n]+)?([a-z_]\w*)[^\S\n]*=[^\S\n]*/i.exec(rest);
    if (!head) {
      const first = rest.split("\n", 1)[0] as string;
      if (first.trim() !== "" && !first.trimStart().startsWith("#")) out.skipped.push(number);
      next(0);
      continue;
    }
    const name = head[1] as string;
    const text = rest.slice(head[0].length);
    let value: string;
    if (text.startsWith('"') || text.startsWith("'")) {
      const quoted = (text.startsWith('"') ? DOUBLE : SINGLE).exec(text);
      if (!quoted) {
        // Reading goes on at the next line: an unclosed quote takes nothing else.
        out.skipped.push(number);
        next(0);
        continue;
      }
      value = quoted[1] as string;
      if (text.startsWith('"')) value = value.replace(/\\([\s\S])/g, (_, c: string) => ESCAPES[c] ?? c);
      next(head[0].length + quoted[0].length);
    } else {
      // A `#` after a space starts a comment, also where the value would be.
      const spaced = /\s$/.test(head[0]) ? " " : "";
      value = (spaced + text.split("\n", 1)[0]).replace(/\s#.*$/, "").trim();
      next(head[0].length);
    }
    if (!isBuiltinName(name)) out.variables.set(name, value);
    else if (!out.reserved.includes(name)) out.reserved.push(name);
  }
  return out;
}
