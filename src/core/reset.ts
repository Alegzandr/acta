/**
 * Reset Acta (ADR 0006, amendment 2026-11-22): every record erased, a new
 * start, the settings kept.
 *
 * From the workbench it takes two steps, as Acta holds its database open:
 * 1. `requestReset`: Acta's entries leave the folders' Claude Code settings,
 *    and a random token goes in the database and in a request file. Acta
 *    starts again.
 * 2. `eraseIfRequested`, before the database is opened: it must hold the
 *    request's token, no Claude Code session may be live and no other
 *    connection open. Otherwise nothing is erased.
 *
 * When the database cannot be opened there is no token to keep: `eraseHere`,
 * from Acta's own dialog. No command and no tool resets.
 *
 * The data of Acta 0.7, in its own folder, is never touched.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { removeSettings } from "./claude/settings.ts";
import { USAGE_FILE } from "./claude/usage.ts";
import { connect, DB_FILE, removeDatabase, withInitLock } from "./db.ts";
import { writeNewPrivateFile } from "./fsutil.ts";
import { findKey, KEY_FILE, type Key, type KeyStore, MARKER_FILE } from "./keys.ts";
import { LINK_INDEX_FILE } from "./link-index.ts";
import { PRESENCE_FILE, STALE_MS } from "./presence.ts";
import { isUnreadable } from "./recover.ts";
import { SNAPSHOT_DIR } from "./snapshots.ts";
import type { Store } from "./store/store.ts";
import { vaultUuid } from "./store/vault.ts";
import { MODELS_DIR } from "./voice/models.ts";

const REQUEST_FILE = "reset-requested";
const TOKEN = "reset.token";
const ASIDE = "acta.resetting.db";
/** Unfinished work, and the copies of files that are open in other apps. */
const LEFTOVERS = ["import.partial.db", "import.partial.db-wal", "import.partial.db-shm", "import.work", "open"];
const WEB_PROFILES = ["webview", "agent-browser"];

export interface ResetOptions {
  /** The chat's and the browser's profiles: their sign-ins. */
  signOut: boolean;
  /** The downloaded dictation models. */
  voiceModels: boolean;
}

interface Request extends ResetOptions {
  token: string;
  /** Whose Windows Hello key is to be deleted once the data is gone. */
  vault: string | null;
}

/** What is erased, the trash included. */
export const resetCounts = (store: Store) =>
  store.get<
    Record<"projects" | "topics" | "notes" | "documents" | "memories" | "files" | "contacts" | "vault_entries", number>
  >(
    `SELECT (SELECT count(*) FROM projects) AS projects, (SELECT count(*) FROM topics) AS topics,
       (SELECT count(*) FROM notes) AS notes,
       (SELECT count(*) FROM kb_entries WHERE kind = 'document') AS documents,
       (SELECT count(*) FROM kb_entries WHERE kind = 'memory') AS memories,
       (SELECT count(*) FROM attachments) AS files, (SELECT count(*) FROM contacts) AS contacts,
       (SELECT count(*) FROM vault_entries) AS vault_entries`,
  );

/**
 * Step 1. The number of folders that could not be reached and keep Acta's
 * settings: nothing is then recorded, unless `anyway`. Zero: start Acta again.
 */
export async function requestReset(store: Store, options: ResetOptions, anyway: boolean): Promise<number> {
  store.checkWritable();
  const { kept } = await removeSettings(store);
  if (kept > 0 && !anyway) return kept;
  const token = randomBytes(16).toString("hex");
  const request: Request = {
    signOut: options.signOut,
    voiceModels: options.voiceModels,
    token,
    vault: vaultUuid(store),
  };
  store.setLocalValue(TOKEN, token);
  const file = path.join(store.dir, REQUEST_FILE);
  fs.rmSync(file, { force: true });
  writeNewPrivateFile(file, JSON.stringify(request));
  return 0;
}

export type Erased =
  /** `left` items could not be deleted. */
  | { done: true; left: number; vault: string | null }
  /** `busy`: something uses the data, the request waits. `refused`: this database did not ask, it is dropped. */
  | { done: false; why: "busy" | "refused" };

const busy = { done: false, why: "busy" } as const;
const refused = { done: false, why: "refused" } as const;

function readRequest(text: string): Request | null {
  try {
    const { signOut, voiceModels, token, vault } = JSON.parse(text) as Partial<Request>;
    if (typeof token !== "string" || token.length !== 32) return null;
    return {
      signOut: signOut === true,
      voiceModels: voiceModels === true,
      token,
      vault: typeof vault === "string" ? vault : null,
    };
  } catch {
    return null;
  }
}

/** Step 2. Null: no reset was asked for. */
export function eraseIfRequested(dir: string, stores: KeyStore[]): Erased | null {
  const file = path.join(dir, REQUEST_FILE);
  if (!fs.existsSync(file)) return null;
  const request = readRequest(fs.readFileSync(file, "utf8"));
  const erased = request ? erase(dir, stores, request, request.token) : refused;
  if (erased.done || erased.why === "refused") fs.rmSync(file, { force: true });
  return erased.done && request ? { ...erased, vault: request.vault } : erased;
}

/** Given up: the user was told that nothing was erased, so nothing may be erased later. */
export const dropRequest = (dir: string) => fs.rmSync(path.join(dir, REQUEST_FILE), { force: true });

/** For a request whose file could not be deleted: it is then refused. */
export function forgetRequest(store: Store): void {
  if (store.localValue(TOKEN) !== null) store.setLocalValue(TOKEN, null);
}

/** Nobody can open this database any more, or only this process could: no token. */
export const eraseHere = (dir: string, stores: KeyStore[], options: ResetOptions): Erased =>
  erase(dir, stores, options, null);

const isBusy = (error: unknown) => /^(SQLITE_BUSY|SQLITE_LOCKED|EBUSY|EPERM|EACCES)/.test(codeOf(error));
const codeOf = (error: unknown) => String((error as { code?: string } | null)?.code ?? "");

function erase(dir: string, stores: KeyStore[], options: ResetOptions, token: string | null): Erased {
  const file = path.join(dir, DB_FILE);
  return withInitLock(dir, () => {
    let found: { key: Key; store: KeyStore } | null = null;
    try {
      found = findKey(dir, stores);
    } catch (error) {
      // A key store that does not answer may do so later.
      if (token !== null) return codeOf(error) === "key_missing" ? refused : busy;
    }
    if (fs.existsSync(file)) {
      if (found) {
        try {
          if (sessionLive(dir, found.key)) return busy;
          if (tokenOf(file, found.key) !== token && token !== null) return refused;
        } catch (error) {
          if (isBusy(error)) return busy;
          if (token !== null) return refused;
        }
      }
      try {
        // Refused by Windows while any process has it open.
        fs.renameSync(file, path.join(dir, ASIDE));
      } catch (error) {
        if (isBusy(error)) return busy;
        throw error;
      }
    }
    const left = eraseFiles(dir, options);
    return { done: true, left: left + eraseKey(dir, found, file), vault: null };
  });
}

/** Throws `SQLITE_BUSY` while another connection, of any process, has the database open. */
function tokenOf(file: string, key: Key): string | null {
  const db = connect(file, key, { alone: true });
  try {
    db.exec("BEGIN EXCLUSIVE; COMMIT");
    return (db.prepare("SELECT value FROM meta WHERE key = ?").pluck().get(`local.${TOKEN}`) as string) ?? null;
  } finally {
    db.close();
  }
}

function sessionLive(dir: string, key: Key): boolean {
  const file = path.join(dir, PRESENCE_FILE);
  if (!fs.existsSync(file)) return false;
  try {
    const db = connect(file, key, { readonly: true });
    try {
      const sql = "SELECT 1 FROM sessions WHERE state <> 'ended' AND alive_at > ?";
      return db.prepare(sql).get(Date.now() - STALE_MS) !== undefined;
    } finally {
      db.close();
    }
  } catch (error) {
    if (isBusy(error)) throw error;
    return false;
  }
}

/** How many could not be deleted. */
function eraseFiles(dir: string, { signOut, voiceModels }: ResetOptions): number {
  let left = 0;
  const attempt = (action: () => void) => {
    try {
      action();
    } catch {
      left++;
    }
  };
  for (const name of [ASIDE, DB_FILE, PRESENCE_FILE, ...fs.readdirSync(dir).filter(isUnreadable)]) {
    attempt(() => removeDatabase(path.join(dir, name)));
  }
  const names = [USAGE_FILE, SNAPSHOT_DIR, LINK_INDEX_FILE, ...LEFTOVERS];
  if (signOut) names.push(...WEB_PROFILES);
  if (voiceModels) names.push(MODELS_DIR);
  for (const name of names) attempt(() => fs.rmSync(path.join(dir, name), { recursive: true, force: true }));
  return left;
}

/** The key goes last. One that could not be deleted keeps its marker. */
function eraseKey(dir: string, found: { key: Key; store: KeyStore } | null, file: string): number {
  try {
    found?.store.delete();
  } catch {
    return 1;
  }
  if (found && fs.existsSync(file)) {
    // Made meanwhile by a process that found this key: it stays readable.
    found.store.save(found.key);
    return 0;
  }
  try {
    for (const name of [KEY_FILE, MARKER_FILE]) fs.rmSync(path.join(dir, name), { force: true });
    return 0;
  } catch {
    return 1;
  }
}
