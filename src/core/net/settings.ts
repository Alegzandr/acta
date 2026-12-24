/**
 * The proxy a person set (components-app.md 5, Settings, Network): in the
 * encrypted database, never in `preferences.json`. Its password is only in an
 * entry of the vault, found again by its uuid.
 */
import fs from "node:fs";
import path from "node:path";
import { PROXY_MODES, type ProxyMode, type ProxyPatch, type ProxySettings } from "../../shared/network.ts";
import { connect, DB_FILE, type OpenConfig } from "../db.ts";
import { invalid } from "../error.ts";
import { writeNewPrivateFile } from "../fsutil.ts";
import { findKey } from "../keys.ts";
import { ALL_PROJECTS } from "../model.ts";
import type { Store } from "../store/store.ts";
import { createEntry, entries, entry as entryOf, updateVaultEntry } from "../store/vault.ts";
import type { VaultEntry } from "../vault/model.ts";
import { normaliseSite } from "../vault/site.ts";
import { labelOf, type ProxyAddress, parseTyped, splitList } from "./proxy.ts";

const KEY = "net.proxy";
/**
 * An empty file beside the database while another proxy than the system's is
 * set: the update check of a launch, before the database is open, reads the
 * database only when there is something to read.
 */
const MARKER = "proxy-set";

/** As Acta 0.7 wrote it. */
export interface StoredProxy {
  mode: ProxyMode;
  address: string | null;
  bypass: string[];
  username: string | null;
  /** The vault entry's uuid. */
  entry: string | null;
  /** That entry holds a password: known at launch, when the vault cannot be asked. */
  password_kept: boolean;
}
const DEFAULTS: StoredProxy = {
  ...{ mode: "system", address: null, bypass: [], username: null },
  ...{ entry: null, password_kept: false },
};

function parse(text: string | null | undefined): StoredProxy {
  let value: Partial<Record<keyof StoredProxy, unknown>> = {};
  try {
    value = JSON.parse(text ?? "{}") ?? {};
  } catch {}
  const string = (one: unknown) => (typeof one === "string" && one ? one : null);
  const { mode, bypass } = value;
  return {
    mode: PROXY_MODES.includes(mode as ProxyMode) ? (mode as ProxyMode) : DEFAULTS.mode,
    address: string(value.address),
    bypass: Array.isArray(bypass) ? bypass.filter((one) => typeof one === "string") : [],
    username: string(value.username),
    entry: string(value.entry),
    password_kept: value.password_kept === true,
  };
}

export const storedProxy = (store: Store): StoredProxy => parse(store.localValue(KEY));
export const manualProxy = ({ address }: StoredProxy): ProxyAddress | null => (address ? parseTyped(address) : null);

/** The site that the entry of this proxy's password carries. */
function siteOf(stored: StoredProxy): string | null {
  const proxy = manualProxy(stored);
  return proxy && normaliseSite(`http://${labelOf(proxy)}`);
}

/** An entry deleted, of another kind or for another host is no longer the proxy's. */
export function proxyEntry(store: Store, stored = storedProxy(store)): VaultEntry | null {
  const site = stored.entry && siteOf(stored);
  if (!site) return null;
  const found = entries(store, null).find(({ uuid }) => uuid === stored.entry);
  return found?.kind === "login" && found.sites.includes(site) ? found : null;
}
const hasPassword = (entry: VaultEntry | null) =>
  entry?.secrets.some(({ field, fromBackup }) => field === "password" && !fromBackup) ?? false;

export function proxySettings(store: Store): ProxySettings {
  const stored = storedProxy(store);
  const { mode, address, bypass, username } = stored;
  const entry = proxyEntry(store, stored);
  return {
    ...{ mode, address, bypass, username },
    entry: entry && { id: entry.id, title: entry.title, hasPassword: hasPassword(entry) },
  };
}

function save(store: Store, patch: Partial<StoredProxy>): void {
  store.write(() => {
    const now = { ...storedProxy(store), ...patch };
    now.password_kept = hasPassword(proxyEntry(store, now));
    const isDefault = JSON.stringify(now) === JSON.stringify(DEFAULTS);
    store.setLocalValue(KEY, isDefault ? null : JSON.stringify(now));
  });
}

/** What is typed in one field: another may be on its way. False when it is what was there. */
export function changeProxy(store: Store, patch: ProxyPatch): boolean {
  const before = store.localValue(KEY);
  save(store, typed(patch));
  return store.localValue(KEY) !== before;
}
function typed(patch: ProxyPatch): Partial<StoredProxy> {
  if ("mode" in patch) {
    if (!PROXY_MODES.includes(patch.mode)) throw invalid("no such proxy mode");
    return { mode: patch.mode };
  }
  if ("bypass" in patch) return { bypass: splitList(patch.bypass) };
  if ("username" in patch) return { username: patch.username.trim() || null };
  const address = patch.address.trim();
  if (!address) return { address: null };
  const proxy = parseTyped(address);
  if (!proxy) throw invalid("not the address of a proxy");
  return { address: labelOf(proxy) };
}

/**
 * The stored setting, in line with the vault, where its entry may have been
 * filled, changed or deleted, and the marker in line with it.
 */
export function followedProxy(store: Store): StoredProxy {
  const stored = storedProxy(store);
  const kept = hasPassword(proxyEntry(store, stored));
  if (stored.password_kept !== kept && store.writable) save(store, {});
  mark(store.dir, stored.mode !== "system");
  return { ...stored, password_kept: kept };
}

function mark(dir: string, set: boolean): void {
  const file = path.join(dir, MARKER);
  if (fs.existsSync(file) === set) return;
  if (set) writeNewPrivateFile(file, "");
  else fs.rmSync(file, { force: true });
}

/** The entry for this proxy's password, made if there is none, without Claude Code's access. The person types it there. */
export function makeProxyEntry(store: Store, { title }: { title: string }): number {
  return store.write(() => {
    const stored = storedProxy(store);
    const known = proxyEntry(store, stored);
    if (known) return known.id;
    const site = siteOf(stored);
    if (!site) throw invalid("the proxy has no address yet");
    const id = createEntry(store, { title, kind: "login", level: ALL_PROJECTS }, "human");
    updateVaultEntry(store, id, { username: stored.username, sites: [site] }, "human");
    save(store, { entry: entryOf(store, id).uuid });
    return id;
  });
}

/** Before the database is open: on a connection of its own, that creates and migrates nothing. */
export function proxyAtLaunch({ dir, keys }: OpenConfig): StoredProxy | null {
  const file = path.join(dir, DB_FILE);
  if (!fs.existsSync(path.join(dir, MARKER)) || !fs.existsSync(file)) return null;
  const db = connect(file, findKey(dir, keys).key);
  try {
    return parse(db.prepare("SELECT value FROM meta WHERE key = ?").pluck().get(`local.${KEY}`) as string | undefined);
  } finally {
    db.close();
  }
}
