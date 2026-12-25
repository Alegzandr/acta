/**
 * What the agent browser never does (ADR 0010, decision 5). The app applies
 * `check` to every navigation of its pages and of their frames, and the
 * operations apply it before `open`, and the field rule before `type`.
 */

/** The Claude account lives in the chat's own profile and is never automated (ADR 0009, ADR 0010). */
const NEVER = ["claude.ai", "claude.com", "anthropic.com"];
/** Nor are the chats and the sign-in of the other providers (ADR 0023). Their documentation stays open. */
const NEVER_ELSE = ["chatgpt.com", "auth.openai.com", "gemini.google.com"];

/** With their subdomains, whatever the user blocks besides. */
export const NEVER_OPENED: readonly string[] = [...NEVER, ...NEVER_ELSE];

/** `blocked`: the user's blocked sites. A host blocks its subdomains too. */
export interface Policy {
  blocked: readonly string[];
}

const under = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);
const hostForm = (host: string) => host.trim().replace(/\.+$/, "").toLowerCase();

export type Checked = { url: URL } | { refusal: string };

/** The parsed URL, or the one line that says why not. */
export function check({ blocked }: Policy, raw: string): Checked {
  const refused = (why: string) => ({ refusal: `refused: ${why}` });
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return refused("not a URL");
  }
  if (url.href === "about:blank") return { url };
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return refused(`${url.protocol} URLs are not opened by the agent browser`);
  }
  const host = hostForm(url.hostname);
  if (!host) return refused("the URL has no host");
  if (NEVER.some((domain) => under(host, domain))) {
    return refused(`${host} is never automated (the Claude account stays in the chat panel)`);
  }
  if (NEVER_ELSE.some((domain) => under(host, domain))) {
    return refused(`${host} is never automated (the user's account there is theirs alone)`);
  }
  if (url.username || url.password) return refused("credentials in the URL");
  if (blocked.map(hostForm).some((domain) => domain && under(host, domain))) {
    return refused(`${host} is on the user's blocked sites`);
  }
  return { url };
}

export const allows = (policy: Policy, url: string): boolean => "url" in check(policy, url);

/** A frame may also hold `about:` and the page's own `blob:` documents. */
export const allowsFrame = (policy: Policy, url: string): boolean => /^(about|blob):/.test(url) || allows(policy, url);

/**
 * Scheme and host only, which is what logs, the activity line and `blocked:`
 * lines name: paths and queries can carry tokens.
 */
export function originOf(raw: string): string {
  try {
    const { protocol, host } = new URL(raw);
    return host ? `${protocol}//${host}` : protocol;
  } catch {
    return "(not a URL)";
  }
}

/** Passwords, one-time codes, payment cards: never typed into. `attributes` is DevTools' `[name, value, ...]`. */
export function isSecretField(nodeName: string, attributes: readonly string[]): boolean {
  if (nodeName.toLowerCase() !== "input") return false;
  const get = (name: string) => {
    const at = attributes.findIndex((value, i) => i % 2 === 0 && value.toLowerCase() === name);
    return at < 0 ? "" : (attributes[at + 1] ?? "").trim().toLowerCase();
  };
  return (
    get("type") === "password" ||
    get("autocomplete")
      .split(/\s+/)
      .some((token) => /^(current-password|new-password|one-time-code|cc-.*)$/.test(token))
  );
}

/** At most `max` characters, with "..." when cut. */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  // Never half of a surrogate pair.
  const cut = text.slice(0, max - 3);
  return `${/[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut}...`;
}
