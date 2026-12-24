/**
 * What rendered Markdown may do (docs/design/components-editor.md 5): which
 * links lie, which inline code names a file. Which open is in shared/links.ts.
 */
import { classifyLink } from "../../shared/links.ts";

/** Endings of file names that are also top-level domains: a bare name with one is a file, not a host. */
const FILE_EXTENSIONS = new Set(
  (
    "md rs sh py js ts go rb pl cs fs kt so ps cc cpp hpp toml yaml yml json lock txt log csv xml html css sql zip " +
    "png jpg gif svg pdf exe dll bin ini bat"
  ).split(" "),
);

/** The host a visible text names when it is itself a web address, in ASCII. */
function hostInText(visible: string): string | null {
  // What does not show, and the other full stops an address may have.
  const shown = visible
    .replace(/\p{Cf}/gu, "")
    .replace(/[。．｡]/g, ".")
    .trim()
    .toLowerCase();
  let from = 0;
  let to = shown.length;
  while (from < to && "([{<'\"«“‘".includes(shown[from] ?? "")) from += 1;
  while (to > from && ".,;:!?)]}>'\"»”’".includes(shown[to - 1] ?? "")) to -= 1;
  const text = shown.slice(from, to);
  if (!text || /\s/.test(text)) return null;
  const [, scheme, authority = "", rest] = /^(https?:\/\/)?([^/?#]*)(.*)$/s.exec(text) ?? [];
  // `github.com@evil.example` goes to evil.example.
  const host = authority.slice(authority.lastIndexOf("@") + 1).split(":")[0] ?? "";
  const labels = host.split(".");
  const last = labels.at(-1) ?? "";
  const looksLikeHost =
    labels.length >= 2 &&
    labels.every((label) => /^(?:[\p{L}\p{N}-]|[^\0-\x7f])+$/u.test(label)) &&
    /^(?:\p{L}|[^\0-\x7f]){2,}$/u.test(last);
  const isFile = !scheme && !rest && !host.startsWith("www.") && FILE_EXTENSIONS.has(last);
  if (!looksLikeHost || isFile) return null;
  // So that "gіthub.com" with a Cyrillic i never equals the real one.
  return URL.parse(`https://${host}/`)?.hostname ?? null;
}

/**
 * The host to warn about when a web link's text is an address on another
 * host, or when its address hides the host behind a user name.
 */
export function deceptiveHost(visible: string, destination: string): string | null {
  const target = classifyLink(destination);
  if (target.kind !== "web") return null;
  const { username, password } = new URL(target.url);
  if (username || password) return target.host;
  const shown = hostInText(visible);
  const bare = (host: string) => host.replace(/^www\./, "");
  return shown !== null && bare(shown) !== bare(target.host) ? target.host : null;
}

/** `text` cut in the middle to at most `max` characters. */
export function middleTruncate(text: string, max: number): string {
  const chars = [...text];
  if (chars.length <= max || max < 3) return text;
  const head = Math.ceil((max - 1) / 2);
  return `${chars.slice(0, head).join("")}…${chars.slice(chars.length - (max - 1 - head)).join("")}`;
}

/** Whether inline code names a file of the folder: it opens in the file viewer. */
export function looksLikePath(text: string): boolean {
  const code = text.trim();
  if (code.length < 3 || code.length > 300 || code.startsWith("-") || !/^[\p{L}\p{N}._\-/@+~]+$/u.test(code)) {
    return false;
  }
  const parts = code.replace(/\/+$/, "").split("/");
  const hasExtension = /.\.(?=[a-z0-9]*[a-z])[a-z0-9]{1,10}$/i.test(parts.at(-1) ?? "");
  const nested =
    parts.length >= 2 &&
    parts.every((part, i) => part !== "" || (i === 0 && code.startsWith("/"))) &&
    parts.some((part) => /\p{L}/u.test(part));
  return hasExtension || nested;
}

/** The one tag drawn as what it means: `<br>`, `<br/>`, `<br />`. */
export const isBreak = (tag: string): boolean => /^\s*<br\s*\/?\s*>\s*$/i.test(tag);
