/**
 * The vault's public side (ADR 0018, 1): entries, their fields and what
 * Claude Code may do with them, readable and writable while it is locked.
 * Nothing here returns or takes a secret: that is `vault/unlocked.ts`.
 */
import { createHash } from "node:crypto";
import { invalid, notFound, oneOf, vaultError } from "../error.ts";
import {
  type Author,
  type ContactLevel,
  clampPage,
  isVisible,
  type Page,
  type PageRequest,
  type Place,
  shortId,
} from "../model.ts";
import { newUuid } from "../time.ts";
import { wrapKind } from "../vault/crypto.ts";
import {
  customFields,
  FIELD_NAME_MAX,
  FIELD_VALUE_MAX,
  FILE_FIELDS,
  FILE_MAX_BYTES,
  type ForeignKey,
  fieldNameProblem,
  fieldsMax,
  fileOf,
  isBuiltinName,
  isFileField,
  isSecretField,
  PUBLIC_KEY_MAX,
  type SecretField,
  TITLE_MAX,
  USERNAME_MAX,
  VAULT_ASKS,
  VAULT_KINDS,
  type VaultAccess,
  type VaultAction,
  type VaultActivity,
  type VaultActivityLine,
  type VaultEntry,
  type VaultField,
  type VaultInfo,
  type VaultKind,
} from "../vault/model.ts";
import { normaliseSites } from "../vault/site.ts";
import { tableOf } from "./owners.ts";
import { checkLevel, width } from "./people.ts";
import { STAMP_COLS } from "./rows.ts";
import { required, type Store } from "./store.ts";

const ENTRY_COLS = `id, ${STAMP_COLS}, project_id AS projectId, epic_id AS epicId, title, kind, username, sites,
  access, use_sign_in AS signIn, use_http AS http, use_run AS run, http_hosts AS httpHosts, ask,
  last_used_at AS lastUsedAt, last_used_by AS lastUsedBy, created_by AS createdBy`;

type EntryRow = Omit<VaultEntry, "level" | "sites" | "access" | "fields" | "secrets"> &
  ContactLevel & {
    sites: string;
    access: number;
    signIn: number;
    http: number;
    run: number;
    httpHosts: string | null;
    ask: VaultAccess["ask"];
  };

/** The rows with their fields, but for the text of a certificate, and which secrets they hold. */
function entriesOf(store: Store, where: string, ...params: number[]): VaultEntry[] {
  const rows = store.all<EntryRow>(
    `SELECT ${ENTRY_COLS} FROM vault_entries x WHERE ${where} ORDER BY title COLLATE NOCASE, id`,
    ...params,
  );
  const vault = vaultUuid(store);
  const entries = rows.map((row): VaultEntry => {
    const { projectId, epicId, sites, access, signIn, http, run, httpHosts, ask, ...rest } = row;
    return {
      ...rest,
      level: { projectId, epicId },
      sites: JSON.parse(sites),
      access: {
        ...{ on: access === 1, signIn: signIn === 1, http: http === 1, run: run === 1, ask },
        httpHosts: httpHosts === null ? null : JSON.parse(httpHosts),
      },
      fields: [],
      secrets: [],
    };
  });
  const byId = new Map(entries.map((e) => [e.id, e]));
  const among = `entry_id IN (SELECT id FROM vault_entries x WHERE ${where})`;
  for (const { entryId, secret, ...field } of store.all<VaultField & { entryId: number }>(
    `SELECT entry_id AS entryId, uuid, name, secret, value FROM vault_fields
     WHERE ${among} AND name <> '@chain' ORDER BY position, id`,
    ...params,
  )) {
    byId.get(entryId)?.fields.push({ ...field, secret: Boolean(secret) });
  }
  for (const { entryId, field, keyId } of store.all<{ entryId: number; field: string; keyId: string }>(
    `SELECT entry_id AS entryId, field, key_id AS keyId FROM vault_secrets WHERE ${among} ORDER BY field`,
    ...params,
  )) {
    if (isSecretField(field)) byId.get(entryId)?.secrets.push({ field, fromBackup: keyId !== vault });
  }
  return entries;
}

export const vaultUuid = (store: Store) => store.value<string>("SELECT uuid FROM vault WHERE id = 1") ?? null;

/** The vault, if there is one. */
export function vaultInfo(store: Store): VaultInfo | null {
  const vault = store.get<{ uuid: string; createdAt: number }>(
    "SELECT uuid, created_at AS createdAt FROM vault WHERE id = 1",
  );
  if (!vault) return null;
  const made = (kind: string) =>
    store.value<number>("SELECT max(created_at) FROM vault_keys WHERE key_id = ? AND kind = ?", vault.uuid, kind) ??
    null;
  return {
    ...vault,
    passwordChangedAt: made("password"),
    recoveryMadeAt: made("recovery"),
    hello: made("hello") !== null,
    entries: store.value<number>("SELECT count(*) FROM vault_entries WHERE deleted_at IS NULL") as number,
  };
}

/** The projects that hold an entry, at any level: they show a Vault row in the tree. */
export const vaultProjects = (store: Store): number[] =>
  store
    .all<{ id: number }>(
      `SELECT DISTINCT project_id AS id FROM vault_entries
       WHERE deleted_at IS NULL AND project_id IS NOT NULL ORDER BY 1`,
    )
    .map(({ id }) => id);

/** The keys of other vaults that came with backups, oldest import first. */
export function foreignKeys(store: Store): ForeignKey[] {
  const keys = new Map<string, ForeignKey>();
  const waiting = `SELECT count(DISTINCT entry_id) FROM vault_secrets s WHERE s.key_id = k.key_id`;
  for (const { wrap, ...row } of store.all<Omit<ForeignKey, "opensWith"> & { wrap: Buffer }>(
    `SELECT key_id AS keyId, coalesce(imported_at, created_at) AS importedAt, (${waiting}) AS entries, wrap
     FROM vault_keys k WHERE kind = 'foreign' ORDER BY importedAt, keyId`,
  )) {
    const key = keys.get(row.keyId) ?? {
      ...row,
      opensWith: { passphrase: false, recovery: false, password: false },
    };
    key.opensWith[wrapKind(wrap)] = true;
    keys.set(row.keyId, key);
  }
  return [...keys.values()];
}

export function entry(store: Store, id: number): VaultEntry {
  const [found] = entriesOf(store, "id = ? AND deleted_at IS NULL", id);
  if (!found) throw notFound(shortId("vaultEntry", id));
  return found;
}

/** Also one in the trash. */
export function entryAny(store: Store, id: number): VaultEntry {
  const [found] = entriesOf(store, "id = ?", id);
  if (!found) throw notFound(shortId("vaultEntry", id));
  return found;
}

/** Every entry, or with a project those it sees. The nearest level first, then by title. */
export function entries(store: Store, projectId: number | null): VaultEntry[] {
  const found =
    projectId === null
      ? entriesOf(store, "deleted_at IS NULL")
      : entriesOf(store, "deleted_at IS NULL AND (project_id IS NULL OR project_id = ?)", projectId);
  return found.sort((a, b) => width(a.level) - width(b.level));
}

/** What a Claude Code session sees from its place: with none, the entries of all projects only. */
export const entriesSeenFrom = (store: Store, place: Place | null): VaultEntry[] =>
  entries(store, place?.projectId ?? null).filter(({ level }) =>
    place ? isVisible(level, place) : level.projectId === null,
  );

// ---- writing ----

export function limited(what: string, text: string, max: number): string {
  const length = [...text].length;
  if (length > max) throw invalid(`${what} is ${length} chars; the limit is ${max}. Shorten it.`);
  return text;
}

export const titleArg = (title: string) => limited("a title", required("a title", title), TITLE_MAX);
export const usernameArg = (name: string | null) => limited("a username", name?.trim() ?? "", USERNAME_MAX) || null;
export const fieldNameArg = (name: string) => limited("a field name", required("a field name", name), FIELD_NAME_MAX);
export function fieldValueArg(name: string, value: string): string {
  // In PEM, the certificates of a file take a third more than its bytes.
  if (name === "@chain") return limited("a certificate", value, FILE_MAX_BYTES * 2);
  const max = name === "ssh_public_key" || isFileField(name) ? PUBLIC_KEY_MAX : FIELD_VALUE_MAX;
  return limited("a field value", value, max);
}
/** What a file says of itself is written with the file only. */
function typedNameArg(name: string): string {
  if (isFileField(name.trim())) throw invalid(`${name.trim()} is a built-in field name; choose another`);
  return fieldNameArg(name);
}

/** Marks an entry changed, inside the caller's `write`. */
export function touchEntry(store: Store, id: number, author: Author): void {
  store.run("UPDATE vault_entries SET updated_at = ?, updated_by = ? WHERE id = ?", Date.now(), author, id);
}

/** An entry can be made while the vault is locked, not before there is one. */
export function createEntry(
  store: Store,
  input: { title: string; kind: VaultKind; level: ContactLevel },
  author: Author,
): number {
  const title = titleArg(input.title);
  const kind = oneOf("kind", input.kind, VAULT_KINDS);
  return store.write(() => {
    if (vaultUuid(store) === null) throw vaultError("vault_missing");
    const { projectId, epicId } = checkLevel(store, input.level);
    const now = Date.now();
    return store.run(
      `INSERT INTO vault_entries (uuid, project_id, epic_id, title, kind, created_by, created_at, updated_at, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ...[newUuid(), projectId, epicId, title, kind, author, now, now, author],
    ).id;
  });
}

export interface VaultPatch {
  title?: string;
  kind?: VaultKind;
  username?: string | null;
  sites?: string[];
}

/** The human's only: the sites say where Claude Code may sign in. */
export function updateVaultEntry(store: Store, id: number, patch: VaultPatch, author: Author): void {
  store.write(() => {
    const now = entry(store, id);
    store.run(
      "UPDATE vault_entries SET title = ?, kind = ?, username = ?, sites = ? WHERE id = ?",
      patch.title === undefined ? now.title : titleArg(patch.title),
      patch.kind === undefined ? now.kind : oneOf("kind", patch.kind, VAULT_KINDS),
      patch.username === undefined ? now.username : usernameArg(patch.username),
      JSON.stringify(patch.sites === undefined ? now.sites : normaliseSites(patch.sites)),
      id,
    );
    touchEntry(store, id, author);
  });
}

/** Never refused: nothing refers to an entry. */
export function moveEntry(store: Store, input: { id: number; level: ContactLevel }, author: Author): void {
  store.write(() => {
    entry(store, input.id);
    const { projectId, epicId } = checkLevel(store, input.level);
    store.run("UPDATE vault_entries SET project_id = ?, epic_id = ? WHERE id = ?", projectId, epicId, input.id);
    touchEntry(store, input.id, author);
  });
}

/** Sets what Claude Code may do with an entry: the human only, in the app. Each change leaves a line. */
export function setVaultAccess(store: Store, input: { id: number; access: VaultAccess }): boolean {
  const { id, access } = input;
  const hosts = access.httpHosts && normaliseSites(access.httpHosts);
  if (hosts?.some((host) => !host.startsWith("https://"))) throw invalid("HTTPS requests go to https hosts only");
  oneOf("ask", access.ask, VAULT_ASKS);
  return store.write(() => {
    const now = entry(store, id).access;
    const changes: VaultAction[] = [];
    if (access.on !== now.on) changes.push(access.on ? "access_on" : "access_off");
    if (access.signIn !== now.signIn || access.http !== now.http || access.run !== now.run) {
      changes.push("uses_changed");
    }
    if (access.ask !== now.ask) changes.push("ask_changed");
    if (JSON.stringify(hosts) !== JSON.stringify(now.httpHosts)) changes.push("hosts_changed");
    if (changes.length === 0) return false;
    store.run(
      `UPDATE vault_entries SET access = ?, use_sign_in = ?, use_http = ?, use_run = ?, http_hosts = ?, ask = ?
       WHERE id = ?`,
      ...[access.on, access.signIn, access.http, access.run].map(Number),
      hosts && JSON.stringify(hosts),
      access.ask,
      id,
    );
    touchEntry(store, id, "human");
    const at = Date.now();
    for (const action of changes) addActivity(store, id, { at, actor: "human", action });
    return true;
  });
}

// ---- fields ----

/** A field of a live entry. */
export function field(store: Store, id: number, uuid: string): VaultField {
  const found = entry(store, id).fields.find((f) => f.uuid === uuid);
  if (!found) throw notFound(`${shortId("vaultEntry", id)} field`);
  return found;
}

/** Inside the caller's `write`. */
export function insertField(store: Store, id: number, name: string, value: string | null): string {
  const found = entry(store, id);
  const max = fieldsMax(found.kind);
  // A template's own rows do not count.
  if (!isBuiltinName(name) && customFields(found).length >= max) {
    throw invalid(`an entry holds at most ${max} fields`);
  }
  // Claude Code asks for a value by its field's name.
  if (!isBuiltinName(name) && fieldNameProblem(found, name)) throw invalid(`there is already a field named ${name}`);
  const uuid = newUuid();
  store.run(
    `INSERT INTO vault_fields (uuid, entry_id, name, secret, value, position)
     VALUES (?, ?, ?, ?, ?, (SELECT coalesce(max(position), 0) + 1 FROM vault_fields WHERE entry_id = ?))`,
    ...[uuid, id, name, value === null ? 1 : 0, value, id],
  );
  return uuid;
}

/** Adds a public field and returns its uuid. */
export function addField(store: Store, input: { id: number; name: string; value: string }, author: Author): string {
  const name = typedNameArg(input.name);
  const value = fieldValueArg(name, input.value);
  return store.write(() => {
    const uuid = insertField(store, input.id, name, value);
    touchEntry(store, input.id, author);
    return uuid;
  });
}

/** Renames a field, secret or not (its seal names its uuid), or changes a public one's value. */
export function updateField(
  store: Store,
  { id, uuid, name, value }: { id: number; uuid: string; name?: string; value?: string },
  author: Author,
): void {
  store.write(() => {
    const now = field(store, id, uuid);
    if (now.secret && value !== undefined) throw invalid("a secret field's value is changed with the vault unlocked");
    store.run(
      "UPDATE vault_fields SET name = ?, value = ? WHERE uuid = ?",
      name === undefined ? now.name : typedNameArg(name),
      value === undefined ? now.value : fieldValueArg(now.name, value),
      uuid,
    );
    touchEntry(store, id, author);
  });
}

/** Needs no unlock for a secret field either: it destroys, it reads nothing. */
export function deleteField(store: Store, { id, uuid }: { id: number; uuid: string }, author: Author): void {
  store.write(() => {
    field(store, id, uuid);
    store.run("DELETE FROM vault_secrets WHERE entry_id = ? AND field = ?", id, `field:${uuid}`);
    store.run("DELETE FROM vault_fields WHERE uuid = ?", uuid);
    dropUnusedForeignKeys(store);
    touchEntry(store, id, author);
  });
}

/** Sets a template's public row, or takes it away when `value` is blank. */
export function setProp(
  store: Store,
  { id, name, value }: { id: number; name: string; value: string },
  author: Author,
): boolean {
  if (!isBuiltinName(name) || isFileField(name)) throw invalid("not a row of a template");
  const text = value.trim();
  const now = entry(store, id).fields.find((f) => !f.secret && f.name === name);
  if (now) {
    if (text) updateField(store, { id, uuid: now.uuid, value: text }, author);
    else deleteField(store, { id, uuid: now.uuid }, author);
  } else if (text) addField(store, { id, name, value: text }, author);
  return Boolean(now || text);
}

/** An entry's file and all it brought: its fields, its key and its password. Inside the caller's `write`. */
export function removeFile(store: Store, id: number): void {
  const sealed: SecretField[] = ["file"];
  if (keyIsOfFile(store, id)) sealed.push("private_key");
  if (entry(store, id).fields.some((f) => f.name === "@file_password")) sealed.push("password");
  for (const field of sealed) store.run("DELETE FROM vault_secrets WHERE entry_id = ? AND field = ?", id, field);
  // By name: a field of the person's own may start with "@" too.
  for (const name of FILE_FIELDS) store.run("DELETE FROM vault_fields WHERE entry_id = ? AND name = ?", id, name);
  dropUnusedForeignKeys(store);
}

/** Needs no unlock: it destroys, it reads nothing. */
export function deleteFile(store: Store, { id }: { id: number }, author: Author): void {
  store.write(() => {
    removeFile(store, id);
    touchEntry(store, id, author);
  });
}

export const chainOf = (store: Store, id: number) =>
  store.value<string>("SELECT value FROM vault_fields WHERE entry_id = ? AND name = '@chain'", id) ?? null;

/** Whether the private key came with the file, which was split: another one was there before it, and stays after. */
export const keyIsOfFile = (store: Store, id: number): boolean =>
  chainOf(store, id) !== null && fileOf(entry(store, id))?.type === "pem_pair";

/** The name of what is sealed of the entry's file and key: another one each time either is set, and the same again after an undo. */
export function sealOf(store: Store, id: number): string {
  const sealed = store.all<{ sealed: Buffer }>(
    "SELECT sealed FROM vault_secrets WHERE entry_id = ? AND field IN ('file', 'private_key') ORDER BY field",
    id,
  );
  const hash = createHash("sha256");
  for (const one of sealed) hash.update(one.sealed);
  return hash.digest("base64url");
}

/** A new entry left before anything was typed. False, and nothing done, once it holds something. */
export function discardEntry(store: Store, { id }: { id: number }): boolean {
  return store.write(() => {
    const { username, sites, fields, secrets, createdAt, updatedAt } = entry(store, id);
    if (username || sites.length + fields.length + secrets.length > 0 || createdAt !== updatedAt) return false;
    eraseEntries(store, [id]);
    return true;
  });
}

export interface CertificateEnd {
  id: number;
  title: string;
  level: ContactLevel;
  validUntil: number;
}
/** The certificates a project sees, the soonest to end first. */
export function certificateEnds(store: Store, projectId: number): CertificateEnd[] {
  return store
    .all<ContactLevel & { id: number; title: string; validUntil: string }>(
      `SELECT x.id, x.title, x.project_id AS projectId, x.epic_id AS epicId, f.value AS validUntil
       FROM vault_entries x JOIN vault_fields f ON f.entry_id = x.id AND f.name = '@valid_until'
       WHERE x.kind = 'certificate' AND x.deleted_at IS NULL AND (x.project_id IS NULL OR x.project_id = ?)`,
      projectId,
    )
    .map(({ projectId, epicId, validUntil, ...rest }) => ({
      ...rest,
      level: { projectId, epicId },
      validUntil: Number(validUntil),
    }))
    .sort((a, b) => a.validUntil - b.validUntil);
}

/** Another vault's key goes with the last value it seals. Inside the caller's `write`. */
export function dropUnusedForeignKeys(store: Store): void {
  store.run(
    "DELETE FROM vault_keys WHERE kind = 'foreign' AND NOT EXISTS (SELECT 1 FROM vault_secrets s WHERE s.key_id = vault_keys.key_id)",
  );
}

/** Erases entries and all that exists only for them. Inside the caller's `write`. */
export function eraseEntries(store: Store, ids: number[]): void {
  for (const id of ids) {
    for (const table of ["vault_activity", "vault_fields", "vault_secrets"]) {
      store.run(`DELETE FROM ${table} WHERE entry_id = ?`, id);
    }
    store.run("DELETE FROM vault_entries WHERE id = ?", id);
  }
}

// ---- use and activity ----

/** "Last used": a value was filled, sent, given to a command, copied or shown. */
export function recordUse(store: Store, id: number, by: Author): void {
  store.write(() => {
    const { changes } = store.run(
      "UPDATE vault_entries SET last_used_at = ?, last_used_by = ? WHERE id = ? AND deleted_at IS NULL",
      ...[Date.now(), by, id],
    );
    if (changes === 0) throw notFound(shortId("vaultEntry", id));
  });
}

export type NewVaultActivity = Pick<VaultActivity, "at" | "actor" | "action"> &
  Partial<Omit<VaultActivity, "uuid" | "at" | "actor" | "action">>;

export function addActivity(store: Store, id: number, line: NewVaultActivity): string {
  return store.write(() => {
    entry(store, id);
    const uuid = newUuid();
    const { at, actor, action, outcome = null, session = null, page = null, instance = null, target = null } = line;
    store.run(
      `INSERT INTO vault_activity (uuid, entry_id, at, actor, action, outcome, session, page, instance, target)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ...[uuid, id, at, actor, action, outcome, session, page, instance, target],
    );
    return uuid;
  });
}

/** Newest first. */
export function activity(store: Store, id: number, page?: PageRequest): Page<VaultActivityLine> {
  const { offset, limit } = clampPage(page);
  const lines = store.all<VaultActivity>(
    `SELECT uuid, at, actor, action, outcome, session, page, instance, target
     FROM vault_activity WHERE entry_id = ? ORDER BY at DESC, id DESC LIMIT ? OFFSET ?`,
    ...[id, limit, offset],
  );
  const pages = [...new Set(lines.flatMap(({ page }) => page ?? []))];
  const among = `uuid IN (${pages.map(() => "?").join(", ")}) AND deleted_at IS NULL`;
  const records = store.all<NonNullable<VaultActivityLine["record"]> & { uuid: string }>(
    (["project", "epic", "topic"] as const)
      .map((level) => `SELECT '${level}' AS kind, id, title, uuid FROM ${tableOf(level)} WHERE ${among}`)
      .join(" UNION ALL "),
    ...[...pages, ...pages, ...pages],
  );
  const byUuid = new Map(records.map(({ uuid, ...record }) => [uuid, record]));
  return {
    items: lines.map((line) => ({ ...line, record: byUuid.get(line.page ?? "") ?? null })),
    total: store.value<number>("SELECT count(*) FROM vault_activity WHERE entry_id = ?", id) as number,
    offset,
  };
}
