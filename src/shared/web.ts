/**
 * The web pages in Acta's window: chats on claude.ai (ADR 0009) and the
 * browsers of Claude Code (ADR 0010). Each belongs to a page, a project, an
 * epic or a topic, and shows there only (docs/design/layout.md 4.5.1).
 */
import type { Activity } from "../core/browser/ops.ts";
import { allows, type Policy } from "../core/browser/policy.ts";

export const WEB_KINDS = ["chat", "browser"] as const;
export type WebKind = (typeof WEB_KINDS)[number];

/** Of each kind, on one page. */
export const WEB_PER_PAGE_MAX = 3;
/** Pages kept in memory at once, of both kinds. */
export const WEB_OPEN_MAX = 6;
/** One off screen and unused for this long is closed. Its address stays. */
export const WEB_IDLE_MS = 600_000;

/** Of a web page's place in the window, in the units of the page around it. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type WebPhase =
  /** Nothing is loaded: never opened, or closed since. */
  | "closed"
  | "starting"
  | "open"
  /** It could not be opened, or its process ended. */
  | "failed"
  /** A debugging port is open on Acta: no browser. */
  | "refused";

export interface WebInstance {
  key: string;
  kind: WebKind;
  /** `T-42`, `E-3`, `P-1`. */
  page: string;
  n: number;
  phase: WebPhase;
  /** Why the address could not be loaded: Chromium's name for it. */
  error: string | null;
  /** Empty before any. */
  address: string;
  canBack: boolean;
  canForward: boolean;
  /** The token of the terminal whose session opened it. */
  launch: string | null;
  /** Who drives it now, by the record its session is about. */
  driver: { session: string | null } | null;
  /** The user told Claude Code to stop. */
  stopped: boolean;
  busy: boolean;
  activity: Activity | null;
  /** What Claude Code asks the user to do there. */
  handoff: string | null;
  /** An address that the chat wants in the user's browser, and nothing shows that the user asked for it. */
  leaving: string | null;
}

export interface WebState {
  instances: WebInstance[];
  /** Claude Code cannot reach the browsers: another program holds their address, or it failed. */
  unreachable: "taken" | "failed" | null;
}

export const instancesOf = (all: readonly WebInstance[], kind: WebKind, page: string | null) =>
  all.filter((i) => i.kind === kind && i.page === page).toSorted((a, b) => a.n - b.n);

/** Its number on its page, or null at the limit: the lowest free one. */
export function nextNumber(used: readonly number[]): number | null {
  if (used.length >= WEB_PER_PAGE_MAX) return null;
  for (let n = 1; ; n++) if (!used.includes(n)) return n;
}

// ---- the chat ----

/** The longest address that is passed on. */
export const URL_MAX = 8_192;
export const CHAT_HOME = "https://claude.ai/new";

/**
 * Where an address of the chat goes. Only claude.ai and the two sign-in
 * providers it offers stay in the panel, everything else on the web is for the
 * user's own browser.
 */
export function chatTarget(raw: string): "panel" | "outside" | "nowhere" {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "nowhere";
  }
  if (url.href === "about:blank") return "panel";
  if (url.protocol === "blob:") return url.origin === "https://claude.ai" ? "panel" : "nowhere";
  if ((url.protocol !== "https:" && url.protocol !== "http:") || !url.hostname) return "nowhere";
  const { hostname: host } = url;
  const ours =
    host === "claude.ai" ||
    host.endsWith(".claude.ai") ||
    host === "accounts.google.com" ||
    host === "appleid.apple.com";
  return ours && url.protocol === "https:" && !url.port && !url.username && !url.password ? "panel" : "outside";
}

/** What claude.ai shows inside its page, artifacts for one, comes from other sites too. */
export const frameInChat = (raw: string): boolean => /^(?:https?|about|blob|data):/i.test(raw);

/** Without its query and its fragment, which can hold a token. Null when there is nothing worth coming back to. */
export function keptAddress(kind: WebKind, raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  // Not in the middle of a sign-in.
  if (kind === "chat" && (chatTarget(raw) !== "panel" || !url.hostname.endsWith("claude.ai"))) return null;
  url.search = url.hash = url.username = url.password = "";
  return url.href;
}

// ---- kept in the encrypted database, a line for each page ----

const KEPT = { chat: "chat.instances.", browser: "browser.addresses." } as const;
export const keptKey = (kind: WebKind, page: string) => KEPT[kind] + page;
export const keptPrefix = (kind: WebKind) => KEPT[kind];

export interface Kept {
  n: number;
  /** A chat that never left its first page has none. */
  address: string | null;
}

/** As Acta 0.7 wrote them: `[[1,"https://claude.ai/chat/..."]]` for chats, `["https://..."]` for browsers. */
export function writeKept(kind: WebKind, all: readonly Kept[]): string | null {
  const kept = all.map(({ n, address }) => ({ n, address: address ? keptAddress(kind, address) : null }));
  const lines = kind === "chat" ? kept.map(({ n, address }) => [n, address]) : kept.flatMap((k) => k.address ?? []);
  return lines.length > 0 ? JSON.stringify(lines) : null;
}

/** Whatever is wrong in it is left out. */
export function readKept(kind: WebKind, text: string, policy: Policy): Kept[] {
  let lines: unknown;
  try {
    lines = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(lines)) return [];
  if (kind === "browser") {
    const addresses = lines.flatMap((line) => (typeof line === "string" && keptAddress(kind, line)) || []);
    return addresses
      .filter((address) => allows(policy, address))
      .slice(0, WEB_PER_PAGE_MAX)
      .map((address, i) => ({ n: i + 1, address }));
  }
  const read = lines.flatMap((line): Kept[] => {
    const [n, raw] = Array.isArray(line) ? line : [];
    if (!Number.isInteger(n) || n < 1 || n > WEB_PER_PAGE_MAX) return [];
    return [{ n, address: typeof raw === "string" ? keptAddress(kind, raw) : null }];
  });
  return read.filter(({ n }, i) => read.findIndex((other) => other.n === n) === i);
}

// ---- the browser ----

/** The user's blocked sites have no setting yet, in 0.7 neither. */
export const BROWSER_POLICY: Policy = { blocked: [] };

/** What the user typed, as an address: a bare host is on https, this computer's on http. */
export function typedAddress(typed: string): string {
  const text = typed.trim();
  if (text.includes("://") || text === "about:blank") return text;
  return /^(?:localhost|127\.|\[::1\])/i.test(text) ? `http://${text}` : `https://${text}`;
}

// ---- memory ----

export interface WebUse {
  key: string;
  onScreen: boolean;
  /** A call runs or waits for the user. */
  busy: boolean;
  usedAt: number;
}

/**
 * Those to close, among the open ones: unused off screen for long, then the
 * longest unused while more than `WEB_OPEN_MAX` are open. Never one that is on
 * screen or busy.
 */
export function webToClose(open: readonly WebUse[], now: number): string[] {
  const free = open.filter(({ onScreen, busy }) => !onScreen && !busy).toSorted((a, b) => a.usedAt - b.usedAt);
  const idle = free.filter(({ usedAt }) => now - usedAt >= WEB_IDLE_MS).length;
  return free.slice(0, Math.max(idle, open.length - WEB_OPEN_MAX)).map(({ key }) => key);
}
