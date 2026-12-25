/**
 * What an extension says of itself, what it asks for, and what Acta changes in
 * its copy so that it runs in Electron, which knows only a part of Chrome's
 * extensions (ADR 0026).
 */
import { isPlainPath } from "./unzip.ts";

export type Files = ReadonlyMap<string, Buffer>;

export class BadExtension extends Error {
  readonly why: "not_one" | "old" | "other_kind";
  constructor(why: BadExtension["why"]) {
    super(why);
    this.why = why;
  }
}

type Json = Record<string, unknown>;

export interface Manifest {
  name: string;
  version: string;
  /** What it may read and change: every site, or these. */
  access: "all" | string[];
  /** Permissions of Chrome that neither Electron nor Acta has: what needs them does not work. */
  missing: string[];
  /** The page of its button. Null: a click on it is told to the extension. */
  popup: string | null;
  hasButton: boolean;
  /** The page of its side panel. */
  panel: string | null;
  options: string | null;
  /** The largest picture it has of itself, 128 pixels at most. */
  icon: string | null;
  /** All that it asks for, to see whether a new version asks for more. */
  asks: string[];
  json: Json;
}

/** Those that Electron has, and those that Acta adds (`src/preload/extension-apis.ts`). */
const KNOWN = new Set([
  ...["activeTab", "alarms", "background", "clipboardWrite", "contextMenus", "declarativeNetRequest"],
  ...["declarativeNetRequestFeedback", "declarativeNetRequestWithHostAccess", "favicon", "idle", "management"],
  ...["offscreen", "scripting", "sidePanel", "storage", "system.storage", "tabs", "unlimitedStorage", "webRequest"],
]);
const EVERY_SITE = ["http://*/*", "https://*/*"];
const ICON_MAX = 128;
const NAME_MAX = 80;

const isJson = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((one): one is string => typeof one === "string") : [];
const isSites = (one: string) => one === "<all_urls>" || one.includes("://");
// Whatever the port and the path: every site has a page there.
const isEverySite = (one: string) => one === "<all_urls>" || /^(?:\*|https?):\/\/\*(?::[^/]*)?(?:\/|$)/.test(one);

function parse(file: Buffer | undefined): Json | null {
  try {
    const json: unknown = JSON.parse((file?.toString("utf8") ?? "").replace(/^\ufeff/, ""));
    return isJson(json) ? json : null;
  } catch {
    return null;
  }
}

/** A path of the manifest as the archive has it, or null: without its first `/`, its query and its fragment. */
function fileOf(files: Files, value: unknown): string | null {
  if (typeof value !== "string") return null;
  const path = value.replace(/^\.?\/+/, "").replace(/[?#].*$/, "");
  return isPlainPath(path) && files.has(path) ? path : null;
}

/** Throws `BadExtension`. */
export function readManifest(files: Files, language = "en"): Manifest {
  const json = parse(files.get("manifest.json"));
  if (!json || typeof json.name !== "string" || typeof json.version !== "string") throw new BadExtension("not_one");
  if (!/^\d{1,10}(?:\.\d{1,10}){0,3}$/.test(json.version)) throw new BadExtension("not_one");
  if (json.theme || json.app) throw new BadExtension("other_kind");
  // Chrome itself no longer runs the earlier ones.
  if (json.manifest_version !== 3) throw new BadExtension("old");
  const action = isJson(json.action) ? json.action : null;
  const panel = isJson(json.side_panel) ? json.side_panel.default_path : null;
  const options = isJson(json.options_ui) ? json.options_ui.page : json.options_page;
  const permissions = [...strings(json.permissions), ...strings(json.optional_permissions)];
  const sites = sitesOf(json);
  return {
    name: named(files, json, language),
    version: json.version,
    access: sites.some(isEverySite) ? "all" : [...new Set(sites.map(hostOf))].toSorted(),
    missing: permissions.filter((one) => !isSites(one) && !KNOWN.has(one)).toSorted(),
    popup: fileOf(files, action?.default_popup),
    hasButton: action !== null,
    panel: fileOf(files, panel),
    options: fileOf(files, options),
    icon: iconOf(files, json, action),
    asks: [...new Set([...permissions, ...sites])].toSorted(),
    json,
  };
}

/** Where it may go: what it asks for at once and later, and the pages it writes in. */
function sitesOf(json: Json): string[] {
  const scripts = (Array.isArray(json.content_scripts) ? json.content_scripts : []).filter(isJson);
  const asked = [json.host_permissions, json.optional_host_permissions, ...scripts.map(({ matches }) => matches)];
  // Chrome gives it the page on screen after a click on its button. Electron does not know how to: see `forElectron`.
  const active = strings(json.permissions).includes("activeTab") ? EVERY_SITE : [];
  return [...asked.flatMap(strings), ...active].filter(isSites);
}

const hostOf = (pattern: string) => /^[^:]+:\/\/([^/]*)/.exec(pattern)?.[1] || pattern;

/** `__MSG_name__` is in the file of a language. */
function named(files: Files, json: Json, language: string): string {
  const raw = String(json.name);
  const key = /^__MSG_(\w+)__$/.exec(raw)?.[1]?.toLowerCase();
  let name = raw;
  if (key) {
    name = "";
    for (const locale of [language, json.default_locale, "en"]) {
      if (typeof locale !== "string" || !/^[\w-]+$/.test(locale)) continue;
      const messages = parse(files.get(`_locales/${locale}/messages.json`));
      const found = Object.entries(messages ?? {}).find(([one]) => one.toLowerCase() === key)?.[1];
      if (isJson(found) && typeof found.message === "string") name = found.message;
      if (name) break;
    }
  }
  return cleanName(name) || "?";
}

/** One line, with nothing that hides or turns the text around. */
export const cleanName = (text: string, max = NAME_MAX): string =>
  [...text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/g, " ")].slice(0, max).join("").trim();

function iconOf(files: Files, json: Json, action: Json | null): string | null {
  const all = [json.icons, action?.default_icon].flatMap((icons) => (isJson(icons) ? Object.entries(icons) : []));
  const sized = all
    .map(([size, path]) => ({ size: Number(size), path: fileOf(files, path) }))
    .filter(({ size, path }) => path !== null && size <= ICON_MAX)
    .toSorted((a, b) => b.size - a.size);
  return sized[0]?.path ?? fileOf(files, action?.default_icon);
}

/** What `next` asks for and `before` did not. More sites than every site is nothing more. */
export function asksMore(before: readonly string[], next: readonly string[]): string[] {
  const every = before.some(isEverySite);
  return next.filter((one) => !before.includes(one) && !(every && isSites(one)));
}

/** Acta's own worker, for an extension that has none: it keeps its settings the same in every profile. */
const WORKER = "acta-worker.js";

/** The files as Electron loads them. */
export function forElectron(files: Files, { json }: Manifest, key: string): Map<string, Buffer> {
  const { update_url: _, ...rest } = json;
  const permissions = strings(json.permissions);
  const later = strings(json.optional_host_permissions);
  const hosts = [...strings(json.host_permissions), ...later];
  // Electron neither gives the page on screen at a click nor asks for more later: said when it is installed.
  if (permissions.includes("activeTab")) hosts.push(...EVERY_SITE);
  const written = new Map(files);
  // Chrome's own proof of the files, which this copy no longer matches.
  for (const name of files.keys()) if (name.startsWith("_metadata/")) written.delete(name);
  const alone = !json.background && permissions.includes("storage");
  if (alone) written.set(WORKER, Buffer.from("// Added by Acta: this extension has no worker of its own.\n"));
  const manifest = {
    ...rest,
    key,
    ...(hosts.length > 0 && { host_permissions: [...new Set(hosts)] }),
    ...(alone && { background: { service_worker: WORKER } }),
  };
  delete (manifest as Json).optional_host_permissions;
  written.set("manifest.json", Buffer.from(JSON.stringify(manifest)));
  return written;
}

/** Chrome's match patterns, for the entries of a menu. */
export function matches(pattern: string, address: string): boolean {
  const url = URL.parse(address);
  if (!url) return false;
  if (pattern === "<all_urls>") return /^(?:https?|file|ftp):$/.test(url.protocol);
  const [, scheme, host, path] = /^(\*|https?|file):\/\/([^/]*)(\/.*)$/.exec(pattern) ?? [];
  if (scheme === undefined || host === undefined || path === undefined) return false;
  if (scheme === "*" ? !/^https?:$/.test(url.protocol) : `${scheme}:` !== url.protocol) return false;
  const bare = host.replace(/^\*\.?/, "");
  const inHost = host === "*" || url.host === bare || (host.startsWith("*.") && url.hostname.endsWith(`.${bare}`));
  // Without a regular expression made from it: many stars would take for ever.
  const parts = path.split("*");
  const text = url.pathname + url.search;
  if (!inHost || !text.startsWith(parts[0] ?? "")) return false;
  let at = parts[0]?.length ?? 0;
  for (const part of parts.slice(1, -1)) {
    const next = text.indexOf(part, at);
    if (next < 0) return false;
    at = next + part.length;
  }
  const last = parts.at(-1) ?? "";
  return parts.length === 1 ? text === path : text.length - last.length >= at && text.endsWith(last);
}
