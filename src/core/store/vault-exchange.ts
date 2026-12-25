/**
 * The vault in backups (ADR 0018, 9). Sealed values travel as they are stored,
 * with the wraps of their key and never Windows Hello's, bound to the device:
 * writing a backup needs no unlock, and a file never holds a readable secret.
 */
import { invalid, oneOf } from "../error.ts";
import type { XVault, XVaultEntry, XVaultKey } from "../exchange/format.ts";
import {
  type Action,
  count,
  decide,
  type ImportReport,
  localId,
  mergedDeleted,
  type Placing,
} from "../exchange/place.ts";
import { AUTHORS, type Author, isAgent } from "../model.ts";
import { newUuid } from "../time.ts";
import {
  BUILTIN_NAMES,
  isSecretField,
  VARIABLES_MAX,
  VAULT_ACTIONS,
  VAULT_ASKS,
  VAULT_KINDS,
  VAULT_OUTCOMES,
} from "../vault/model.ts";
import { normaliseSites } from "../vault/site.ts";
import type { SqlValue, Store } from "./store.ts";
import { fieldNameArg, fieldValueArg, titleArg, usernameArg, vaultUuid } from "./vault.ts";

/** The kind of the key's wrap under the backup's own passphrase: in the file only, never stored. */
export const BACKUP_WRAP = "backup";

/** A backup holds two or three wraps of a key. More is not Acta's, and each costs an unlock its scrypt. */
const FOREIGN_WRAPS_MAX = 8;

// ---- writing ----

type EntryRow = Omit<XVaultEntry, "sites" | "access" | "fields" | "secrets" | "activity"> & {
  id: number;
  sites: string;
  access: number;
  use_sign_in: number;
  use_http: number;
  use_run: number;
  http_hosts: string | null;
  ask: string;
};

/** Everything, or one project's entries, with every key record but Windows Hello's. */
export function exportVault(store: Store, projectId: number | null): XVault | null {
  const vault = store.get<{ uuid: string; created_at: number }>("SELECT uuid, created_at FROM vault WHERE id = 1");
  if (!vault) return null;
  const keys = store.all<Omit<XVaultKey, "wrap"> & { wrap: Buffer }>(
    `SELECT uuid, key_id, kind, wrap, created_at, imported_at FROM vault_keys
     WHERE kind IN ('password', 'recovery', 'foreign') ORDER BY uuid`,
  );
  const rows = store.all<EntryRow>(
    `SELECT x.id, x.uuid, x.created_at, x.updated_at, x.updated_by, x.deleted_at, x.deleted_by,
            p.uuid AS project, e.uuid AS epic, x.title, x.kind, x.username, x.sites, x.access, x.use_sign_in,
            x.use_http, x.use_run, x.http_hosts, x.ask, x.last_used_at, x.last_used_by, x.created_by
     FROM vault_entries x LEFT JOIN projects p ON p.id = x.project_id LEFT JOIN epics e ON e.id = x.epic_id
     WHERE ? IS NULL OR x.project_id = ? ORDER BY x.uuid`,
    ...[projectId, projectId],
  );
  const entries = rows.map((row): XVaultEntry => {
    const { id, sites, access, use_sign_in, use_http, use_run, http_hosts, ask, ...rest } = row;
    return {
      ...rest,
      sites: JSON.parse(sites),
      access: {
        ...{ on: access === 1, sign_in: use_sign_in === 1, http: use_http === 1, run: use_run === 1, ask },
        http_hosts: http_hosts === null ? null : JSON.parse(http_hosts),
      },
      fields: store
        .all<XVaultEntry["fields"][number]>(
          "SELECT uuid, name, secret, value, position FROM vault_fields WHERE entry_id = ? ORDER BY position, id",
          id,
        )
        .map((field) => ({ ...field, secret: Boolean(field.secret) })),
      secrets: store
        .all<{ field: string; key_id: string; sealed: Buffer }>(
          "SELECT field, key_id, sealed FROM vault_secrets WHERE entry_id = ? ORDER BY field",
          id,
        )
        .map((secret) => ({ ...secret, sealed: secret.sealed.toString("base64") })),
      activity: store.all(
        `SELECT uuid, at, actor, action, outcome, session, page, instance, target
         FROM vault_activity WHERE entry_id = ? ORDER BY at, uuid`,
        id,
      ),
    };
  });
  return { ...vault, keys: keys.map((key) => ({ ...key, wrap: key.wrap.toString("base64") })), entries };
}

// ---- merging ----

export function fromBase64(text: string): Buffer {
  const bytes = Buffer.from(text, "base64");
  if (bytes.toString("base64") !== text) throw invalid("the backup's vault is damaged");
  return bytes;
}

/** Entry and field ids are part of what a value is sealed with, and of its name. */
function checkUuid(what: string, uuid: string): void {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(uuid)) {
    throw invalid(`the file's vault has a malformed ${what} id`);
  }
}

interface FileWrap {
  kind: string;
  wrap: Buffer;
  createdAt: number;
}

/** Every wrap of the file, by the vault whose key it holds: its own first. */
function fileWraps(vault: XVault): Map<string, FileWrap[]> {
  const wraps = new Map<string, FileWrap[]>();
  const kinds = ["password", "recovery", BACKUP_WRAP, "foreign"];
  const known = vault.keys.filter(({ kind }) => kinds.includes(kind));
  for (const key of known.sort((a, b) => Number(a.kind === "foreign") - Number(b.kind === "foreign"))) {
    const wrap = { kind: key.kind, wrap: fromBase64(key.wrap), createdAt: key.created_at };
    wraps.set(key.key_id, [...(wraps.get(key.key_id) ?? []), wrap]);
  }
  return wraps;
}

function putKey(store: Store, keyId: string, kind: string, { wrap, createdAt }: FileWrap, importedAt: number | null) {
  store.run(
    "INSERT INTO vault_keys (uuid, key_id, kind, wrap, created_at, imported_at) VALUES (?, ?, ?, ?, ?, ?)",
    ...[newUuid(), keyId, kind, wrap, createdAt, importedAt],
  );
}

/**
 * Keeps every wrap the file has of another vault's key: two backups made
 * either side of a password change each bring theirs, and either opens them.
 */
function keepForeign(store: Store, keyId: string, wraps: FileWrap[] | undefined): void {
  if (!wraps) throw invalid("the file's vault names a key it does not hold");
  const now = Date.now();
  for (const wrap of wraps.slice(0, FOREIGN_WRAPS_MAX)) {
    if (!store.get("SELECT 1 FROM vault_keys WHERE key_id = ? AND wrap = ?", keyId, wrap.wrap)) {
      putKey(store, keyId, "foreign", wrap, now);
    }
  }
}

/** This database's vault from now on: the file's when there was none. */
function adoptOrKeep(store: Store, vault: XVault, wraps: Map<string, FileWrap[]>, report: ImportReport): string {
  const here = vaultUuid(store);
  if (here !== null) {
    report.vault = here === vault.uuid ? { kind: "same" } : { kind: "other", waiting: 0 };
    return here;
  }
  const own = (wraps.get(vault.uuid) ?? []).filter(({ kind }) => kind === "password" || kind === "recovery");
  if (own.length === 0) throw invalid("the file's vault has no master password or recovery key record");
  store.run("INSERT INTO vault (id, uuid, created_at) VALUES (1, ?, ?)", vault.uuid, vault.created_at);
  for (const wrap of own) putKey(store, vault.uuid, wrap.kind, wrap, null);
  report.vault = { kind: "adopted" };
  return vault.uuid;
}

/**
 * What the person allowed when they shared a live entry with agents: where its
 * values may go, a host in a public field included, what goes with them and
 * who sees it. Null for one that is in the trash, not shared or not here.
 */
function sharedTerms(store: Store, uuid: string): string | null {
  const here = store.get<{ id: number }>(
    `SELECT id, project_id, epic_id, kind, sites, username FROM vault_entries
     WHERE uuid = ? AND access = 1 AND deleted_at IS NULL`,
    uuid,
  );
  if (!here) return null;
  const fields = store.all(
    "SELECT uuid, name, secret, value FROM vault_fields WHERE entry_id = ? ORDER BY uuid",
    here.id,
  );
  // A sealed variable may be a host too. The password itself changes without going elsewhere, unless another vault sealed it.
  const sealed = store.all(
    `SELECT field, key_id, CASE WHEN field LIKE 'field:%' THEN hex(sealed) END AS sealed
     FROM vault_secrets WHERE entry_id = ? ORDER BY field`,
    here.id,
  );
  return JSON.stringify([here, fields, sealed]);
}

/**
 * Only the person shares an entry with agents, in Acta, and a file may come
 * from anyone. An entry that is new, or back from the trash, is not shared
 * whatever the file says. One that is here stays shared while its terms are
 * the same. Counts those the person may want to share again.
 */
function keepUnshared(store: Store, x: XVaultEntry, action: Action, before: string | null, report: ImportReport): void {
  if (action.do === "skip" || (before !== null && sharedTerms(store, x.uuid) === before)) return;
  store.run("UPDATE vault_entries SET access = 0 WHERE uuid = ?", x.uuid);
  const isLive = store.get("SELECT 1 FROM vault_entries WHERE uuid = ? AND deleted_at IS NULL", x.uuid);
  if (isLive && (action.do === "insert" ? x.access.on : before !== null)) report.vaultUnshared++;
}

/** Writes the entry's own row; null when the one here is as new. */
function putEntry(store: Store, x: XVaultEntry, action: Action, place: Placing): number | null {
  const { projectId, epicId } = place.level("vault_entries", action, x);
  const { access } = x;
  const values: Record<string, SqlValue> = {
    project_id: projectId,
    epic_id: epicId,
    title: titleArg(x.title),
    kind: oneOf("kind", x.kind as never, VAULT_KINDS),
    username: usernameArg(x.username),
    sites: JSON.stringify(normaliseSites(x.sites)),
    updated_at: x.updated_at,
    updated_by: x.updated_by,
  };
  if (action.do === "skip") return null;
  if (action.do === "insert") {
    Object.assign(values, {
      ...{ uuid: x.uuid, created_at: x.created_at, created_by: x.created_by },
      ...{ deleted_at: x.deleted_at, deleted_by: x.deleted_by },
      // The uses, for when the person shares it. One that is here keeps its own.
      ...{ access: 0, use_sign_in: Number(access.sign_in), use_http: Number(access.http), use_run: Number(access.run) },
      http_hosts: access.http_hosts && JSON.stringify(normaliseSites(access.http_hosts)),
      ask: oneOf("ask", access.ask as never, VAULT_ASKS),
    });
    const columns = Object.keys(values);
    return store.run(
      `INSERT INTO vault_entries (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
      ...Object.values(values),
    ).id;
  }
  const deleted = mergedDeleted(action, x);
  store.run(
    `UPDATE vault_entries SET ${Object.keys(values).map((column) => `${column} = ?`)},
       deleted_batch = CASE WHEN deleted_at IS ? THEN deleted_batch END, deleted_at = ?, deleted_by = ? WHERE id = ?`,
    ...Object.values(values),
    ...[deleted.at, deleted.at, deleted.by, action.id],
  );
  return action.id;
}

/** Replaces the entry's fields and sealed values by the file's. Returns the other vaults' keys they need. */
function putFields(store: Store, id: number, x: XVaultEntry, own: string): Set<string> {
  for (const table of ["vault_fields", "vault_secrets"]) store.run(`DELETE FROM ${table} WHERE entry_id = ?`, id);
  // Variables outlive a change of kind, beside a template's own rows.
  if (x.fields.length > VARIABLES_MAX + BUILTIN_NAMES.length) throw invalid(`${x.uuid} has too many fields`);
  for (const { uuid, name, secret, value, position } of x.fields) {
    checkUuid("field", uuid);
    store.run(
      "INSERT INTO vault_fields (uuid, entry_id, name, secret, value, position) VALUES (?, ?, ?, ?, ?, ?)",
      ...[uuid, id, fieldNameArg(name), Number(secret), secret ? null : fieldValueArg(name, value ?? ""), position],
    );
  }
  const foreign = new Set<string>();
  for (const { field, key_id, sealed } of x.secrets) {
    if (!isSecretField(field)) throw invalid(`${x.uuid} has an unknown sealed field`);
    if (key_id !== own) foreign.add(key_id);
    store.run(
      "INSERT INTO vault_secrets (entry_id, field, key_id, sealed) VALUES (?, ?, ?, ?)",
      ...[id, field, key_id, fromBase64(sealed)],
    );
  }
  return foreign;
}

/**
 * Merges a file's vault inside the import's `write`. A written entry takes the
 * file's fields and sealed values as they are. This vault's own key records are
 * never replaced: an older master password never opens it again.
 */
export function mergeVault(store: Store, vault: XVault, author: Author, place: Placing, report: ImportReport): void {
  if (isAgent(author)) {
    report.vault = { kind: "skipped" };
    return;
  }
  checkUuid("vault", vault.uuid);
  const wraps = fileWraps(vault);
  const own = adoptOrKeep(store, vault, wraps, report);
  const kept = new Set<string>();
  let waiting = 0;
  for (const x of vault.entries) {
    checkUuid("entry", x.uuid);
    const action = decide(store, "vault_entries", x);
    count(report.vaultEntries, action);
    const before = sharedTerms(store, x.uuid);
    const written = putEntry(store, x, action, place);
    if (written !== null) {
      const foreign = putFields(store, written, x, own);
      for (const keyId of foreign.difference(kept)) keepForeign(store, keyId, wraps.get(keyId));
      for (const keyId of foreign) kept.add(keyId);
      if (foreign.size > 0) waiting++;
      keepUnshared(store, x, action, before, report);
    }
    const id = written ?? localId(store, "vault_entries", x.uuid);
    // A use changes nothing else: the later one wins either way.
    if (x.last_used_at !== null) {
      store.run(
        `UPDATE vault_entries SET last_used_at = ?, last_used_by = ?
         WHERE id = ? AND (last_used_at IS NULL OR last_used_at < ?)`,
        ...[x.last_used_at, x.last_used_by, id, x.last_used_at],
      );
    }
    for (const line of x.activity) {
      store.run(
        `INSERT INTO vault_activity (uuid, entry_id, at, actor, action, outcome, session, page, instance, target)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (uuid) DO NOTHING`,
        ...[line.uuid, id, line.at, oneOf<Author>("actor", line.actor as Author, AUTHORS)],
        ...[known(VAULT_ACTIONS, line.action), line.outcome && known(VAULT_OUTCOMES, line.outcome)],
        ...[line.session, line.page, line.instance, line.target],
      );
    }
  }
  if (report.vault.kind === "other") report.vault = { kind: "other", waiting };
}

/** What a newer Acta wrote is kept as unknown. */
const known = (all: readonly string[], value: string) => (all.includes(value) ? value : "unknown");

/** How many of the file's entries still wait here for another vault's key. */
export const stillWaiting = (store: Store, vault: XVault): number =>
  vault.entries.filter(({ uuid }) =>
    store.get(
      `SELECT 1 FROM vault_secrets s JOIN vault_entries e ON e.id = s.entry_id
       WHERE e.uuid = ? AND s.key_id <> (SELECT uuid FROM vault)`,
      uuid,
    ),
  ).length;
