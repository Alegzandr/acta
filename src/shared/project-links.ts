/**
 * The links of a project: the few addresses one goes to all day, such as the
 * environments of a client. They are typed by a person or come from a backup,
 * which may come from anyone: only web addresses are kept, and none that hides
 * where it goes or carries a password.
 */
import { classifyLink } from "./links.ts";

export interface ProjectLink {
  name: string;
  url: string;
}

export const LINK_NAME_MAX = 60;
export const LINK_URL_MAX = 2_000;
export const LINKS_MAX = 30;

/** The address as typed, `https` when it says nothing else. Null for one that Acta does not open. */
export function webAddress(typed: string): string | null {
  const text = typed.trim();
  if (!text || /[\s\p{Cc}\p{Cf}]/u.test(text)) return null;
  // `localhost:3000` is a host and its port, not a scheme.
  const hasScheme = /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(text);
  const target = classifyLink(hasScheme ? text : `https://${text.replace(/^\/\//, "")}`);
  if (target.kind !== "web") return null;
  const { username, password } = new URL(target.url);
  return username || password ? null : target.url;
}

/** The same, or null too when it is longer than what is kept: accents take six characters each once written as an address. */
export function linkAddress(typed: string): string | null {
  const url = webAddress(typed);
  return url !== null && url.length <= LINK_URL_MAX ? url : null;
}

/** What joins two emoji into one. */
const JOINER = "(?<=[\\p{Extended_Pictographic}\\p{Emoji_Modifier}\\u{fe0f}])\\u{200d}(?=\\p{Extended_Pictographic})";
/** What does not show or turns the text around, and the letters that are drawn blank. */
const UNSEEN = new RegExp(`(?!${JOINER})[\\p{Cf}\\u{115f}\\u{1160}\\u{2800}\\u{3164}\\u{ffa0}]`, "gu");

/** Without what does not show. */
export const visible = (text: string): string => text.replace(UNSEEN, "");

/** On one line, with nothing hidden. The same when it is cleaned again: undo compares it with what was stored. */
export function linkName(typed: string): string {
  const name = visible(typed)
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim();
  return /^[\s\p{Default_Ignorable_Code_Point}]*$/u.test(name) ? "" : name;
}

/** The host, with its port: what a link without a name is called, and what is said of one that has a name. */
export const linkHost = (url: string): string => URL.parse(url)?.host ?? "";

/** What is kept of a list, or null when one of them cannot be. A link without a name is called by its host. */
export function cleanLinks(links: unknown): ProjectLink[] | null {
  if (!Array.isArray(links) || links.length > LINKS_MAX) return null;
  const kept: ProjectLink[] = [];
  for (const link of links as (Partial<ProjectLink> | null)[]) {
    const url = typeof link?.url === "string" ? linkAddress(link.url) : null;
    if (url === null || typeof link?.name !== "string") return null;
    const name = linkName(link.name) || linkHost(url).slice(0, LINK_NAME_MAX);
    if ([...name].length > LINK_NAME_MAX) return null;
    kept.push({ name, url });
  }
  return kept;
}
