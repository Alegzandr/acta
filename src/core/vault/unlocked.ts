/**
 * The unlocked vault: the only door to a sealed value (ADR 0018, 3). A master
 * password, the recovery key or Windows Hello's signature opens it, so only
 * the app's main process ever holds one. Locking wipes the key, and whatever
 * still holds the object is refused from then on.
 *
 * Secrets go in and out as Buffers their holder wipes. What runs scrypt is
 * async and reads or writes the database outside the wait only.
 */
import { randomBytes } from "node:crypto";
import { AgeError } from "../age.ts";
import { invalid, notFound, type VaultErrorCode, vaultError } from "../error.ts";
import type { Author } from "../model.ts";
import type { Store } from "../store/store.ts";
import {
  chainOf,
  dropUnusedForeignKeys,
  entry,
  eraseEntries,
  fieldNameArg,
  field as fieldOf,
  fieldValueArg,
  insertField,
  keyIsOfFile,
  removeFile,
  touchEntry,
  vaultUuid,
} from "../store/vault.ts";
import { newUuid } from "../time.ts";
import { KEY_BYTES, seal, unseal, unwrap, unwrapWithHello, type WrapKind, wrap, wrapForHello } from "./crypto.ts";
import { derOfChain, type VaultFile } from "./file.ts";
import {
  customSecret,
  FILE_MAX_BYTES,
  type FileField,
  fileOf,
  isBuiltinName,
  MASTER_PASSWORD_MIN,
  SECRET_MAX_BYTES,
  type SecretField,
} from "./model.ts";
import { recoveryPassphrase } from "./recovery.ts";
import { parseTotp, totpCode, totpUri } from "./totp.ts";

interface OwnWrap {
  kind: Opener["by"];
  wrap: Buffer;
}

/** What opens the vault, as typed or signed. Its holder wipes it. */
export type Opener = { by: "password" | "recovery" | "hello"; secret: Buffer };

const WRONG = { password: "wrong_password", recovery: "wrong_recovery_key", hello: "wrong_hello" } as const;
const MISSING = { password: "no_password", recovery: "no_recovery_key", hello: "no_hello" } as const;

const failed = (error: unknown, wrong: VaultErrorCode) =>
  error instanceof AgeError ? vaultError(error.failure === "wrong" ? wrong : "vault_damaged") : error;

function checkPassword(password: Buffer): void {
  if ([...password.toString()].length < MASTER_PASSWORD_MIN) {
    throw invalid(`a master password has at least ${MASTER_PASSWORD_MIN} characters`);
  }
}

/** The key wrapped by what the person keeps. */
async function wrapFor(key: Buffer, { by, secret }: Opener, uuid: string): Promise<OwnWrap> {
  if (by === "hello") return { kind: by, wrap: wrapForHello(key, secret, uuid) };
  if (by === "password") checkPassword(secret);
  const passphrase = by === "recovery" ? recoveryPassphrase(secret) : secret;
  try {
    return { kind: by, wrap: await wrap(key, passphrase, by) };
  } finally {
    if (passphrase !== secret) passphrase.fill(0);
  }
}

/** Replaces this vault's own wrap of that kind: the earlier one stops opening it. */
function putWrap(store: Store, uuid: string, made: OwnWrap): void {
  store.run("DELETE FROM vault_keys WHERE key_id = ? AND kind = ?", uuid, made.kind);
  store.run(
    "INSERT INTO vault_keys (uuid, key_id, kind, wrap, created_at) VALUES (?, ?, ?, ?, ?)",
    ...[newUuid(), uuid, made.kind, made.wrap, Date.now()],
  );
}

export class UnlockedVault {
  readonly uuid: string;
  readonly #key: Buffer;
  #locked = false;

  /** Takes `key` over: it is wiped when the vault locks. */
  constructor(uuid: string, key: Buffer) {
    this.uuid = uuid;
    this.#key = key;
  }

  /**
   * Makes the vault, opened by each of `openers`. Windows Hello signs the
   * uuid before there is a vault, so the caller may choose it.
   */
  static async create(store: Store, openers: Opener[], uuid = newUuid()): Promise<UnlockedVault> {
    if (vaultUuid(store) !== null) throw vaultError("vault_exists");
    if (!openers.some(({ by }) => by !== "hello")) throw invalid("a vault needs a master password or a recovery key");
    const key = randomBytes(KEY_BYTES);
    try {
      const wraps: OwnWrap[] = [];
      for (const opener of openers) wraps.push(await wrapFor(key, opener, uuid));
      store.write(() => {
        if (vaultUuid(store) !== null) throw vaultError("vault_exists");
        store.run("INSERT INTO vault (id, uuid, created_at) VALUES (1, ?, ?)", uuid, Date.now());
        for (const made of wraps) putWrap(store, uuid, made);
      });
      return new UnlockedVault(uuid, key);
    } catch (error) {
      key.fill(0);
      throw error;
    }
  }

  static async unlock(store: Store, { by, secret }: Opener): Promise<UnlockedVault> {
    const uuid = vaultUuid(store);
    if (uuid === null) throw vaultError("vault_missing");
    const wrapped = store.value<Buffer>(
      "SELECT wrap FROM vault_keys WHERE key_id = ? AND kind = ? ORDER BY created_at DESC, id DESC LIMIT 1",
      ...[uuid, by],
    );
    if (!wrapped) throw vaultError(MISSING[by]);
    const passphrase = by === "recovery" ? recoveryPassphrase(secret) : secret;
    try {
      const key = by === "hello" ? unwrapWithHello(wrapped, secret, uuid) : await unwrap(wrapped, passphrase);
      const vault = new UnlockedVault(uuid, key);
      // Replaced by an import or a restore during the wait.
      if (vaultUuid(store) === uuid) return vault;
      vault.lock();
      throw vaultError("vault_missing");
    } catch (error) {
      throw failed(error, WRONG[by]);
    } finally {
      if (passphrase !== secret) passphrase.fill(0);
    }
  }

  get locked(): boolean {
    return this.#locked;
  }

  lock(): void {
    this.#locked = true;
    this.#key.fill(0);
  }

  /** Never the zeros a wiped key is made of. */
  get #open(): Buffer {
    if (this.#locked) throw vaultError("vault_locked");
    return this.#key;
  }

  /** Inside a write: the vault this key is for is still the one here. */
  #checkVault(store: Store): Buffer {
    if (vaultUuid(store) !== this.uuid) throw vaultError("vault_locked");
    return this.#open;
  }

  /** New ways to open it, all written together or none; each replaces the one of its kind. */
  async setOpeners(store: Store, openers: Opener[]): Promise<void> {
    // A copy: the vault may lock while scrypt works, and what the person confirmed is still written.
    const key = Buffer.from(this.#open);
    try {
      const wraps: OwnWrap[] = [];
      for (const opener of openers) wraps.push(await wrapFor(key, opener, this.uuid));
      store.write(() => {
        if (vaultUuid(store) !== this.uuid) throw vaultError("vault_missing");
        for (const made of wraps) putWrap(store, this.uuid, made);
      });
    } finally {
      key.fill(0);
    }
  }

  // ---- secrets ----

  /** Null when not set. The caller wipes it. */
  secret(store: Store, id: number, field: SecretField): Buffer | null {
    const { uuid } = entry(store, id);
    const row = store.get<{ keyId: string; sealed: Buffer }>(
      "SELECT key_id AS keyId, sealed FROM vault_secrets WHERE entry_id = ? AND field = ?",
      ...[id, field],
    );
    if (!row) return null;
    if (row.keyId !== this.uuid) throw vaultError("from_backup");
    const plain = unseal(this.#open, uuid, field, row.sealed);
    if (!plain) throw vaultError("secret_damaged");
    return plain;
  }

  /** The current one-time code, or null without a seed. */
  totp(store: Store, id: number, seconds: number): { code: string; secondsLeft: number } | null {
    const uri = this.secret(store, id, "totp");
    if (!uri) return null;
    const text = uri.toString();
    uri.fill(0);
    const totp = parseTotp(text);
    const code = totpCode(totp, seconds);
    totp.secret.fill(0);
    return code;
  }

  #put(store: Store, id: number, entryUuid: string, field: SecretField, value: Buffer): void {
    const max = field === "file" ? FILE_MAX_BYTES : SECRET_MAX_BYTES;
    if (value.length > max) throw invalid(`a secret holds at most ${max / 1024} KiB`);
    const sealed = seal(this.#checkVault(store), entryUuid, field, value);
    store.run(
      `INSERT INTO vault_secrets (entry_id, field, key_id, sealed) VALUES (?, ?, ?, ?)
       ON CONFLICT (entry_id, field) DO UPDATE SET key_id = excluded.key_id, sealed = excluded.sealed`,
      ...[id, field, this.uuid, sealed],
    );
  }

  /** The entry, for a write that seals: not while some of it waits for another vault's key. */
  #sealable(store: Store, id: number): string {
    const { uuid, secrets } = entry(store, id);
    if (secrets.some((s) => s.fromBackup)) throw vaultError("from_backup");
    return uuid;
  }

  /**
   * Seals a value, or clears it when empty or null. Clearing reads nothing, so
   * it works on a value that waits for another vault's key: a damaged one has
   * no other way out.
   */
  setSecret(store: Store, id: number, field: SecretField, value: Buffer | null, author: Author): void {
    let plain = value?.length ? value : null;
    if (plain && field === "totp") {
      const totp = parseTotp(plain.toString());
      plain = Buffer.from(totpUri(totp));
      totp.secret.fill(0);
    }
    try {
      store.write(() => {
        if (field.startsWith("field:") && !fieldOf(store, id, field.slice("field:".length)).secret) {
          throw invalid("that field is not secret");
        }
        if (plain) this.#put(store, id, this.#sealable(store, id), field, plain);
        else {
          entry(store, id);
          store.run("DELETE FROM vault_secrets WHERE entry_id = ? AND field = ?", id, field);
          dropUnusedForeignKeys(store);
        }
        touchEntry(store, id, author);
      });
    } finally {
      if (plain !== value) plain?.fill(0);
    }
  }

  // ---- the file of a certificate ----

  /** Keeps a file in the place of the one before and of all that one brought. */
  setFile(store: Store, id: number, file: VaultFile, author: Author): void {
    const { cert } = file;
    const fields: Partial<Record<FileField, string | null>> = {
      "@file_name": file.name,
      "@file_type": file.type,
      "@file_size": String(file.size),
      "@file_text": file.sealed && file.text ? "1" : null,
      "@file_password": file.password && "1",
      "@chain": file.chain,
      ...(cert && {
        "@subject": cert.subject,
        "@issuer": cert.issuer,
        "@serial": cert.serial,
        "@fingerprint": cert.fingerprint,
        "@valid_from": String(cert.validFrom),
        "@valid_until": String(cert.validUntil),
      }),
    };
    const sealed = { file: file.sealed, private_key: file.privateKey, password: file.password };
    store.write(() => {
      const entryUuid = this.#sealable(store, id);
      removeFile(store, id);
      for (const [name, value] of Object.entries(fields)) {
        if (value) insertField(store, id, name, fieldValueArg(name, value));
      }
      for (const [field, value] of Object.entries(sealed)) {
        if (value) this.#put(store, id, entryUuid, field as SecretField, value);
      }
      touchEntry(store, id, author);
    });
  }

  /** The file as it is saved: what was sealed, or its certificates and its key put back together. Null without one. */
  fileBytes(store: Store, id: number): Buffer | null {
    const file = fileOf(entry(store, id));
    const chain = chainOf(store, id);
    if (!file || chain === null) return this.secret(store, id, "file");
    if (file.type === "der_cert") return derOfChain(chain);
    const key = keyIsOfFile(store, id) ? this.secret(store, id, "private_key") : null;
    const bytes = Buffer.concat([Buffer.from(chain), key ?? Buffer.alloc(0)]);
    key?.fill(0);
    return bytes;
  }

  /** Adds a secret field with its value and returns its uuid. */
  addSecretField(store: Store, id: number, input: { name: string; value: Buffer }, author: Author): string {
    const name = fieldNameArg(input.name);
    // It would be read as the template's row.
    if (isBuiltinName(name)) throw invalid(`${name} is a built-in field name; choose another`);
    return store.write(() => {
      const entryUuid = this.#sealable(store, id);
      const uuid = insertField(store, id, name, null);
      this.#put(store, id, entryUuid, customSecret(uuid), input.value);
      touchEntry(store, id, author);
      return uuid;
    });
  }

  /** "Make readable": the value of a secret field is stored like a title. */
  makeReadable(store: Store, id: number, uuid: string, author: Author): void {
    store.write(() => {
      if (!fieldOf(store, id, uuid).secret) return;
      const value = this.secret(store, id, customSecret(uuid));
      const plain = value?.toString() ?? "";
      value?.fill(0);
      const text = fieldValueArg("", plain);
      store.run("UPDATE vault_fields SET secret = 0, value = ? WHERE uuid = ?", text, uuid);
      store.run("DELETE FROM vault_secrets WHERE entry_id = ? AND field = ?", id, customSecret(uuid));
      touchEntry(store, id, author);
    });
  }

  makeSecret(store: Store, id: number, uuid: string, author: Author): void {
    store.write(() => {
      const { secret, value } = fieldOf(store, id, uuid);
      if (secret) return;
      const entryUuid = this.#sealable(store, id);
      if (value) this.#put(store, id, entryUuid, customSecret(uuid), Buffer.from(value));
      store.run("UPDATE vault_fields SET secret = 1, value = NULL WHERE uuid = ?", uuid);
      touchEntry(store, id, author);
    });
  }

  // ---- other vaults' values, brought by backups ----

  /**
   * Seals again under this vault's key what waits for the vault `keyId`,
   * given what opens that vault or the backup it came in.
   */
  async resealForeign(store: Store, keyId: string, { by, secret }: ForeignOpener): Promise<Resealed> {
    const key = await openForeign(store, keyId, { by, secret });
    try {
      return store.write(() => this.reseal(store, keyId, key));
    } finally {
      key.fill(0);
    }
  }

  /** The same with that vault's key at hand. A value it does not open stays, and so do its key records. */
  reseal(store: Store, keyId: string, key: Buffer): Resealed {
    const own = this.#checkVault(store);
    if (keyId === this.uuid) throw invalid("that is this vault's own key");
    const moved = new Set<number>();
    const damaged = new Set<number>();
    for (const row of store.all<{ secret: number; id: number; uuid: string; field: SecretField; sealed: Buffer }>(
      `SELECT s.id AS secret, e.id, e.uuid, s.field, s.sealed FROM vault_secrets s
       JOIN vault_entries e ON e.id = s.entry_id WHERE s.key_id = ? ORDER BY s.id`,
      keyId,
    )) {
      const plain = unseal(key, row.uuid, row.field, row.sealed);
      if (!plain) {
        damaged.add(row.id);
        continue;
      }
      const sealed = seal(own, row.uuid, row.field, plain);
      plain.fill(0);
      store.run("UPDATE vault_secrets SET key_id = ?, sealed = ? WHERE id = ?", this.uuid, sealed, row.secret);
      moved.add(row.id);
    }
    for (const id of moved) touchEntry(store, id, "human");
    dropUnusedForeignKeys(store);
    return { resealed: moved.difference(damaged).size, damaged: [...damaged].sort((a, b) => a - b) };
  }

  /** The key wrapped for a backup made now, under that backup's own passphrase. */
  async wrapForBackup(passphrase: Buffer): Promise<Buffer> {
    // A copy: a lock during the wait wipes the vault's own.
    const key = Buffer.from(this.#open);
    try {
      return await wrap(key, passphrase, "passphrase");
    } finally {
      key.fill(0);
    }
  }
}

export type ForeignOpener = { by: WrapKind; secret: Buffer };

export interface Resealed {
  /** Entries whose values all moved. */
  resealed: number;
  /** Entries with a value the other key does not open. */
  damaged: number[];
}

async function openForeign(store: Store, keyId: string, { by, secret }: ForeignOpener): Promise<Buffer> {
  const wraps = store.all<{ wrap: Buffer }>(
    "SELECT wrap FROM vault_keys WHERE key_id = ? AND kind = 'foreign' ORDER BY id",
    keyId,
  );
  if (wraps.length === 0) throw notFound("that backup's key");
  const passphrase = by === "recovery" ? recoveryPassphrase(secret) : secret;
  const wrong = by === "recovery" ? "wrong_recovery_key" : by === "password" ? "wrong_password" : "wrong_passphrase";
  let failure: unknown;
  try {
    // Any wrap it opens will do. When none does, a wrong password is likelier than damage.
    for (const { wrap: wrapped } of wraps) {
      try {
        return await unwrap(wrapped, passphrase);
      } catch (error) {
        if (!(failure instanceof AgeError && failure.failure === "wrong")) failure = error;
      }
    }
    throw failed(failure, wrong);
  } finally {
    if (passphrase !== secret) passphrase.fill(0);
  }
}

/**
 * Destroys what waits for the vault `keyId`, and its key records. An entry
 * with nothing else is erased, not put in the trash: nothing could open it.
 * Returns how many were.
 */
export function deleteForeign(store: Store, keyId: string): number {
  return store.write(() => {
    if (keyId === vaultUuid(store)) throw invalid("that is this vault's own key");
    const ids = (sql: string) => store.all<{ id: number }>(sql, keyId).map(({ id }) => id);
    const waiting = ids("SELECT DISTINCT entry_id AS id FROM vault_secrets WHERE key_id = ?");
    store.run("DELETE FROM vault_secrets WHERE key_id = ?", keyId);
    const left = new Set(ids("SELECT DISTINCT entry_id AS id FROM vault_secrets WHERE key_id <> ?"));
    for (const id of waiting) if (left.has(id)) touchEntry(store, id, "human");
    const gone = waiting.filter((id) => !left.has(id));
    eraseEntries(store, gone);
    store.run("DELETE FROM vault_keys WHERE key_id = ? AND kind = 'foreign'", keyId);
    return gone.length;
  });
}
