/**
 * The web pages in Acta's window: the chats of the agents' providers (ADR 0009,
 * 0023) and the browsers of the agents (ADR 0010). Each belongs to a page, a project, an
 * epic or a topic, and shows there only (docs/design/layout.md 4.5.1).
 */
import type { Activity } from "../core/browser/ops.ts";
import { allows, type Policy } from "../core/browser/policy.ts";
import { type ExtensionButton, type ExtensionPanel, MAIN_PROFILE } from "./browser-setup.ts";
import { ABOUT, isProvider, type Provider } from "./providers.ts";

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

export interface Driver {
  session: string | null;
  agent: Provider;
}

export interface WebInstance {
  key: string;
  kind: WebKind;
  /** Whose chat it is. A browser is whoever's drives it: null. */
  site: Provider | null;
  /** `T-42`, `E-3`, `P-1`. */
  page: string;
  n: number;
  /** Whose sign-ins it has. A chat has its own, whatever the browsers do. */
  profile: string;
  /** Of its extensions that have one. */
  buttons: ExtensionButton[];
  /** What one of them shows beside the page. */
  panel: ExtensionPanel | null;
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
  driver: Driver | null;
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
interface Chat {
  home: string;
  /** The sign-in pages it offers, on hosts of their own. Null: it cannot be opened in the panel. */
  signIn: readonly string[] | null;
}
const GOOGLE = "accounts.google.com";
const APPLE = "appleid.apple.com";
export const CHATS: Record<Provider, Chat> = {
  claude: { home: "https://claude.ai/new", signIn: [GOOGLE, APPLE] },
  codex: {
    home: "https://chatgpt.com/",
    signIn: ["auth.openai.com", GOOGLE, APPLE, "login.live.com", "login.microsoftonline.com"],
  },
  // Google refuses to sign anyone in inside another app.
  gemini: { home: "https://gemini.google.com/app", signIn: null },
};
/** For the texts about it. */
export const chatOf = (agent: Provider) => ({ who: ABOUT[agent].who, site: ABOUT[agent].site });
export const inPanel = (agent: Provider): boolean => CHATS[agent].signIn !== null;

/**
 * Where an address of a chat goes. Only its own site and the sign-in pages it
 * offers stay in the panel, everything else on the web is for the user's own
 * browser.
 */
export function chatTarget(raw: string, agent: Provider = "claude"): "panel" | "outside" | "nowhere" {
  const { signIn } = CHATS[agent];
  const { site } = ABOUT[agent];
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "nowhere";
  }
  if (url.href === "about:blank") return "panel";
  if (url.protocol === "blob:") return signIn && url.origin === `https://${site}` ? "panel" : "nowhere";
  if ((url.protocol !== "https:" && url.protocol !== "http:") || !url.hostname) return "nowhere";
  const { hostname: host } = url;
  const ours = signIn !== null && (host === site || host.endsWith(`.${site}`) || signIn.includes(host));
  return ours && url.protocol === "https:" && !url.port && !url.username && !url.password ? "panel" : "outside";
}

/** What a chat shows inside its page, artifacts for one, comes from other sites too. */
export const frameInChat = (raw: string): boolean => /^(?:https?|about|blob|data):/i.test(raw);

/** Without its query and its fragment, which can hold a token. Null when there is nothing worth coming back to. */
export function keptAddress(kind: WebKind, raw: string, agent: Provider = "claude"): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  // Not in the middle of a sign-in.
  if (kind === "chat" && (chatTarget(raw, agent) !== "panel" || !url.hostname.endsWith(ABOUT[agent].site))) return null;
  url.search = url.hash = url.username = url.password = "";
  return url.href;
}

// ---- kept in the encrypted database, a line for each page ----

const KEPT = { chat: "chat.instances.", browser: "browser.addresses." } as const;
export const keptKey = (kind: WebKind, page: string) => KEPT[kind] + page;
export const keptPrefix = (kind: WebKind) => KEPT[kind];

export interface Kept {
  n: number;
  /** Whose chat; Claude's without it, as before there was a choice. */
  site?: Provider;
  /** A chat that never left its first page has none. */
  address: string | null;
  /** A browser's; the first one without it, as before there were several. */
  profile?: string;
}

/** As Acta 0.7 wrote them: `[[1,"https://claude.ai/chat/..."]]` for chats, with the agent after the address of another one's, `["https://..."]` for browsers, with the profile after the address of one that is not in the first, `[["https://...", "4f..."]]`. */
export function writeKept(kind: WebKind, all: readonly Kept[]): string | null {
  const kept = all.map(({ n, address, site = "claude", profile = MAIN_PROFILE }) => ({
    ...{ n, site, profile, address: address ? keptAddress(kind, address, site) : null },
  }));
  const lines =
    kind === "chat"
      ? kept.map(({ n, address, site }) => (site === "claude" ? [n, address] : [n, address, site]))
      : kept.flatMap(({ address, profile }): (string | string[])[] => {
          if (!address) return [];
          return profile === MAIN_PROFILE ? [address] : [[address, profile]];
        });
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
    const read = lines.flatMap((line): Omit<Kept, "n">[] => {
      const [raw, profile] = Array.isArray(line) ? line : [line];
      const address = typeof raw === "string" ? keptAddress(kind, raw) : null;
      if (!address || !allows(policy, address)) return [];
      return [{ address, ...(typeof profile === "string" && { profile }) }];
    });
    return read.slice(0, WEB_PER_PAGE_MAX).map((one, i) => ({ ...one, n: i + 1 }));
  }
  const read = lines.flatMap((line): Kept[] => {
    const [n, raw, site = "claude"] = Array.isArray(line) ? line : [];
    if (!isProvider(site) || !inPanel(site)) return [];
    if (!Number.isInteger(n) || n < 1 || n > WEB_PER_PAGE_MAX) return [];
    return [
      { n, address: typeof raw === "string" ? keptAddress(kind, raw, site) : null, ...(site !== "claude" && { site }) },
    ];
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
