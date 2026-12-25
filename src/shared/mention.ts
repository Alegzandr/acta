/** What "Mention in Claude Code" types at its prompt (docs/design/components-repo.md 5.R.8). */

/** A file or a folder by its full path, or a commit. */
export type Mention = { path: string } | { commit: string };

/** `@src/app.ts `, or `commit a1b2c3d4e5f6 `. Null for a name that would press keys. */
export function mentionText(mention: Mention, cwd: string | null, platform: string): string | null {
  if ("commit" in mention) return `commit ${mention.commit.slice(0, 12)} `;
  const path = fromFolder(mention.path, cwd, platform);
  // A line break would send it, and an escape or a delete would do worse.
  if (/[\p{Cc}\u2028\u2029"]/u.test(path)) return null;
  return /\s/.test(path) ? `@"${path}" ` : `@${path} `;
}

/** Relative to `cwd` inside it, with `/`; whole outside. */
function fromFolder(path: string, cwd: string | null, platform: string): string {
  if (!cwd) return path;
  const windows = platform === "win32";
  const plain = (text: string) => (windows ? text.replaceAll("\\", "/") : text);
  const same = (text: string) => (windows || platform === "darwin" ? text.toLowerCase() : text);
  const root = plain(cwd).replace(/\/+$/, "");
  const full = plain(path);
  if (same(full) === same(root)) return ".";
  return same(full).startsWith(`${same(root)}/`) ? full.slice(root.length + 1) : path;
}
