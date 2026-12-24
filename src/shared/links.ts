/** Links: where one of a text may lead, by which the page draws and the app's process opens, and those in what a program wrote. */

export type LinkTarget =
  /** `http:` or `https:`; `host` in its ASCII form, `url` normalised. */
  | { kind: "web"; url: string; host: string }
  | { kind: "mail"; url: string }
  /** `#slug`: a heading of the same text. */
  | { kind: "anchor" }
  /** A relative path or a bare file name. */
  | { kind: "path"; path: string }
  /** Any other scheme (`file:`, `javascript:`, `data:`...): never opened. */
  | { kind: "blocked" };

/** Classifies a destination as written in the Markdown. */
export function classifyLink(destination: string): LinkTarget {
  const dest = destination.trim();
  if (dest.startsWith("#")) return { kind: "anchor" };
  // One letter before the colon is a Windows drive, not a scheme.
  const scheme = /^([a-z][a-z0-9+.-]+):/i.exec(dest)?.[1]?.toLowerCase();
  if (!scheme) return { kind: "path", path: dest };
  if (scheme === "mailto") return { kind: "mail", url: dest };
  if (scheme !== "http" && scheme !== "https") return { kind: "blocked" };
  const url = URL.parse(dest);
  return url?.host ? { kind: "web", url: url.href, host: url.hostname } : { kind: "blocked" };
}

/** Only `http` and `https`, with a host: the system would run what other schemes name. */
export const isWebLink = (url: string) => /^https?:\/\/[^\s\p{Cc}/?#@][^\s\p{Cc}]*$/iu.test(url);

/** Claude Code frames text with box drawing characters: they end an address too. */
const ADDRESS = /(?<![\p{L}\p{N}])https?:\/\/[^\s\p{Cc}<>"`{}|\\^\u2500-\u259f]+/gu;

/** Without the sentence's punctuation, or a bracket that closes one opened before the address. */
function trimmed(url: string): string {
  let end = url.length;
  for (; end > 0; end--) {
    const text = url.slice(0, end);
    const last = text[end - 1] ?? "";
    const count = (c: string) => text.split(c).length;
    const extra = (last === ")" && count(")") > count("(")) || (last === "]" && count("]") > count("["));
    if (!extra && !".,;:!?'*".includes(last)) break;
  }
  return url.slice(0, end);
}

export function findLinks(text: string): { start: number; url: string }[] {
  return [...text.matchAll(ADDRESS)]
    .map(({ index, 0: url }) => ({ start: index, url: trimmed(url) }))
    .filter(({ url }) => isWebLink(url));
}
