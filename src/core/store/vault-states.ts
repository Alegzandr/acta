/**
 * What an entry held, for undo and redo. A state is taken before and after a
 * change and kept here, in memory, with its values still sealed: an undo needs
 * no unlock, and the page only ever has the state's name.
 */
import { createHash } from "node:crypto";
import { notFound } from "../error.ts";
import type { Author, ContactLevel } from "../model.ts";
import { checkLevel } from "./people.ts";
import type { SqlValue, Store } from "./store.ts";
import { dropUnusedForeignKeys, entry, touchEntry, vaultUuid } from "./vault.ts";

type Row = Record<string, SqlValue>;
interface State {
  id: number;
  own: ContactLevel & { title: string; kind: string; username: string | null; sites: string };
  fields: Row[];
  secrets: Row[];
  /** The records of other vaults' keys that its values wait for. */
  keys: Row[];
  bytes: number;
}

const STATES_MAX = 400;
const BYTES_MAX = 32 * 1024 * 1024;

/** The oldest first. They go with their store. */
const kept = new WeakMap<Store, Map<string, State>>();

function statesOf(store: Store): Map<string, State> {
  const states = kept.get(store) ?? new Map<string, State>();
  kept.set(store, states);
  return states;
}

const weigh = (rows: Row[]) =>
  rows
    .flatMap((row) => Object.values(row))
    .reduce((sum: number, value) => sum + (typeof value === "string" || Buffer.isBuffer(value) ? value.length : 8), 0);

/** The name of what a live entry holds now: the same for the same content. Its use, its access and its dates do not count. */
export function stateOf(store: Store, id: number): string {
  entry(store, id);
  const own = store.get<State["own"]>(
    "SELECT title, kind, username, sites, project_id AS projectId, epic_id AS epicId FROM vault_entries WHERE id = ?",
    id,
  ) as State["own"];
  const fields = store.all<Row>(
    "SELECT uuid, name, secret, value, position FROM vault_fields WHERE entry_id = ? ORDER BY position, id",
    id,
  );
  const secrets = store.all<Row>(
    "SELECT field, key_id, sealed FROM vault_secrets WHERE entry_id = ? ORDER BY field",
    id,
  );
  const hash = createHash("sha256").update(JSON.stringify([id, own, fields]));
  for (const { field, key_id, sealed } of secrets) {
    hash.update(JSON.stringify([field, key_id])).update(sealed as Buffer);
  }
  const name = hash.digest("base64url");
  const states = statesOf(store);
  const known = states.get(name);
  // The last named is the last to go.
  states.delete(name);
  const keys = store.all<Row>(
    `SELECT uuid, key_id, kind, wrap, created_at, imported_at FROM vault_keys
     WHERE kind = 'foreign' AND key_id IN (SELECT key_id FROM vault_secrets WHERE entry_id = ?)`,
    id,
  );
  states.set(name, known ?? { id, own, fields, secrets, keys, bytes: weigh(fields) + weigh(secrets) });
  let bytes = 0;
  for (const state of states.values()) bytes += state.bytes;
  for (const [oldest, state] of states) {
    if ((states.size <= STATES_MAX && bytes <= BYTES_MAX) || oldest === name) break;
    states.delete(oldest);
    bytes -= state.bytes;
  }
  return name;
}

function insert(store: Store, table: string, row: Row): void {
  const columns = Object.keys(row);
  const marks = columns.map(() => "?");
  store.run(
    `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${marks.join(", ")})`,
    ...(Object.values(row) as SqlValue[]),
  );
}

/** Gives a live entry the content it had. Refused as not found once the state is forgotten, or its key is gone. */
export function putBack(store: Store, { id, state: name }: { id: number; state: string }, author: Author): void {
  const state = statesOf(store).get(name);
  if (!state || state.id !== id) throw notFound("what the entry held");
  store.write(() => {
    entry(store, id);
    const { title, kind, username, sites, ...level } = state.own;
    const { projectId, epicId } = checkLevel(store, level);
    store.run(
      "UPDATE vault_entries SET title = ?, kind = ?, username = ?, sites = ?, project_id = ?, epic_id = ? WHERE id = ?",
      ...[title, kind, username, sites, projectId, epicId, id],
    );
    for (const table of ["vault_fields", "vault_secrets"]) store.run(`DELETE FROM ${table} WHERE entry_id = ?`, id);
    for (const row of state.fields) insert(store, "vault_fields", { entry_id: id, ...row });
    for (const row of state.secrets) insert(store, "vault_secrets", { entry_id: id, ...row });
    for (const row of state.keys) {
      const there = store.get("SELECT 1 FROM vault_keys WHERE uuid = ?", row.uuid as string);
      if (!there) insert(store, "vault_keys", row);
    }
    // Another vault took this one's place: these would never open.
    const known = new Set([vaultUuid(store), ...store.all<Row>("SELECT key_id FROM vault_keys").map((k) => k.key_id)]);
    if (state.secrets.some((row) => !known.has(row.key_id as string))) throw notFound("the key of what the entry held");
    dropUnusedForeignKeys(store);
    touchEntry(store, id, author);
  });
}
