/** Where a link of a text may lead. The page draws by it, the app's process opens by it. */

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
