/**
 * An entry's sites: what is typed, stored as an exact origin. A sign-in fills
 * a page only when its origin matches one (ADR 0018, 6).
 */
import { getDomain } from "tldts";
import { invalid } from "../error.ts";
import { SITES_MAX } from "./model.ts";

const DEFAULT_PORT: Record<string, string> = { https: "443", http: "80" };
const LABEL = /^(?!-)[a-z0-9_-]{1,63}(?<!-)$/;

/** Whether strangers cannot own a name under it: `example.com`, never `com`, `co.uk` or `github.io`. */
const isRegistrable = (host: string) =>
  getDomain(host, { allowPrivateDomains: true, extractHostname: false, validateHostname: false, detectIp: false }) !==
  null;

function isHost(host: string): boolean {
  if (host.startsWith("[")) return /^\[[0-9a-f:.]+\]$/.test(host);
  const labels = host.split(".");
  if (labels[0] === "*") {
    labels.shift();
    if (labels.length < 2 || !isRegistrable(labels.join("."))) return false;
  }
  return labels.every((label) => LABEL.test(label));
}

function readSite(text: string): string | null {
  const m = /^(?:([a-z][a-z0-9+.-]*):\/\/)?(\[[^\]/?#]*\]|[^:/?#[\]]+)(?::(\d+))?(?:[/?#].*)?$/is.exec(text.trim());
  const scheme = (m?.[1] ?? "https").toLowerCase();
  if (!m?.[2] || !Object.hasOwn(DEFAULT_PORT, scheme)) return null;
  const host = m[2].toLowerCase().replace(/\.$/, "");
  const port = m[3] === undefined ? DEFAULT_PORT[scheme] : String(Number(m[3]));
  if (!isHost(host) || Number(port) < 1 || Number(port) > 65_535) return null;
  return `${scheme}://${host}${port === DEFAULT_PORT[scheme] ? "" : `:${port}`}`;
}

/** `github.com`, `HTTP://LocalHost:5173/app` or `*.example.com` as an origin; `https` when none is typed. */
export function normaliseSite(text: string): string {
  const site = readSite(text);
  if (site === null) throw invalid("type a host like github.com or an address like https://github.com");
  return site;
}

/** Normalised, each once. */
export function normaliseSites(sites: string[]): string[] {
  const out = [...new Set(sites.map(normaliseSite))];
  if (out.length > SITES_MAX) throw invalid(`an entry holds at most ${SITES_MAX} sites`);
  return out;
}

/**
 * Whether a page is on one of an entry's sites: the same scheme, host and
 * port, or a host strictly under `example.com` for `*.example.com`. The
 * stored site is read again, so one today's rules refuse never matches.
 */
export function siteMatches(stored: string, page: string): boolean {
  // Only a full address: a bare host would be read as https.
  const origin = page.includes("://") ? readSite(page) : null;
  const site = readSite(stored);
  if (!site || !origin || origin.includes("://*.")) return false;
  const [scheme, base] = site.split("://*.");
  if (base === undefined) return site === origin;
  // `*.0.1` is no name's.
  if (/^[\d.]+(:\d+)?$/.test(base)) return false;
  return origin.startsWith(`${scheme}://`) && origin.endsWith(`.${base}`) && !origin.includes("://.");
}
