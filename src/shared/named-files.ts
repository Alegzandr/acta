/** The files a text names: `src/webhook.ts`, or `src/webhook.ts:42` for a line of it. */

export interface NamedFile {
  /** Where it starts in the text, and how it is written there. */
  start: number;
  text: string;
  path: string;
  line: number | null;
}

/** As many as are looked for in one text. */
const NAMED_MAX = 200;
const LENGTH_MAX = 300;
const WORD = /[^\s\p{Cc}`"'<>()[\]{}|*,;«»“”‘’]+/gu;
/** In code, a path may hold brackets: `app/[id]/page.tsx`. */
const CODE = /(?<!`)(`+)(?!`)([^`\n]+)\1(?!`)/g;
const FENCED = /^ {0,3}(`{3,}(?!`)|~{3,}(?!~))[^\n]*\n[\s\S]*?(?:^ {0,3}\1|$(?![\s\S]))/gm;
const LINE = /(?::(\d{1,9})(?:[:-]\d+)*|#L(\d{1,9})(?:-L?\d+)?)$/;

/** Null for what no file is called. */
function read(start: number, text: string): NamedFile | null {
  if (text.length < 3 || text.length > LENGTH_MAX || text.includes("://")) return null;
  const line = LINE.exec(text);
  const path = text.slice(0, line?.index);
  const isNested = /[^\\/][\\/]+[^\\/]/.test(path);
  const hasEnding = /[^\\/]\.(?=[a-z\d]*[a-z])[a-z\d]{1,10}$/i.test(path);
  if (!(isNested || hasEnding) || !/\p{L}/u.test(path)) return null;
  return { start, text, path, line: line ? Number(line[1] ?? line[2]) || null : null };
}

/** Those among the words of a plain text. */
export function filesInWords(text: string): NamedFile[] {
  return [...text.matchAll(WORD)].flatMap(({ index, 0: word }) =>
    word.length > LENGTH_MAX ? [] : (read(index, word.replace(/[.:!?…]+$/u, "")) ?? []),
  );
}

/** Those a Markdown text may name, once each. Whether they are there is for the disk to say. */
export function filesInMarkdown(text: string): NamedFile[] {
  if (!/[./\\]/.test(text)) return [];
  const prose = text.replace(FENCED, "");
  const found = new Map<string, NamedFile>();
  const inCode = [...prose.matchAll(CODE)].flatMap(({ index, 2: code = "" }) => read(index, code.trim()) ?? []);
  for (const file of [...inCode, ...filesInWords(prose)]) {
    if (found.size === NAMED_MAX) break;
    if (!found.has(file.text)) found.set(file.text, file);
  }
  return [...found.values()];
}

/**
 * The file a text names, by its path in the folder; null when it leads out of
 * it, to the web, or to an alternate stream of Windows. `base`: the directory
 * the text itself is in.
 */
export function namedPath(folder: string, base: string, named: string): string | null {
  const plain = named.trim().split(/[#?]/)[0] ?? "";
  if (!plain || plain.includes("://")) return null;
  const root = folder.replace(/[\\/]+$/, "");
  const absolute = /^([\\/]|[a-z]:[\\/])/i.test(plain);
  if (absolute && !(plain.startsWith(root) && /^[\\/]/.test(plain.slice(root.length)))) return null;
  const parts = absolute ? [] : base.split("/").filter(Boolean);
  for (const part of (absolute ? plain.slice(root.length) : plain).split(/[\\/]/)) {
    if (part.includes(":")) return null;
    if (part === "..") {
      if (parts.pop() === undefined) return null;
    } else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/") || null;
}
