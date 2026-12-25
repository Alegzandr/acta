/**
 * The vault in the app (ADR 0018, 3): the one holder of its key and of what
 * was copied, in the main process. It locks after a time without use, when
 * the session locks, on sleep, and when Acta quits.
 */
import { vaultError } from "../../core/error.ts";
import type { XVault, XVaultKey } from "../../core/exchange/format.ts";
import type { ImportReport } from "../../core/exchange/place.ts";
import type { ContactLevel } from "../../core/model.ts";
import type { Store } from "../../core/store/store.ts";
import {
  createEntry,
  entry,
  foreignKeys,
  recordUse,
  updateVaultEntry,
  vaultInfo,
  vaultUuid,
} from "../../core/store/vault.ts";
import { newUuid } from "../../core/time.ts";
import { type BackupKey, backupWrap, resealImported } from "../../core/vault/backup.ts";
import { type EnvText, parseEnv } from "../../core/vault/env.ts";
import { privateKeyIn, type VaultFile } from "../../core/vault/file.ts";
import type { ImportedEntry } from "../../core/vault/import.ts";
import { customFields, customSecret, refName, type SecretField, VARIABLES_MAX } from "../../core/vault/model.ts";
import { generateRecoveryKey, recoveryWords } from "../../core/vault/recovery.ts";
import { type Opener, UnlockedVault } from "../../core/vault/unlocked.ts";
import type { EnvPreview, HelloRefusal, Revealed, VaultState } from "../../shared/vault.ts";
import type { Mark, SecretClipboard } from "./clipboard.ts";
import type { Hello } from "./hello.ts";

/** How long a copied secret stays on the clipboard, and how long a refused clear is tried again. */
const CLEAR_AFTER_MS = 30_000;
const CLEAR_RETRY_MS = 10_000;
/** As Acta quits, another program is waited for this often, 3 s in all. */
const QUIT_TRIES = 15;
const QUIT_RETRY_MS = 200;
const TICK_MS = 1_000;

export interface VaultParts {
  store: Store;
  clipboard: SecretClipboard;
  /** Null where a master password unlocks the vault. */
  hello: Hello | null;
  /** The time without use after which it locks; null for never. */
  lockAfterMs: () => number | null;
  /** The page's view of it changed. */
  onState: (state: VaultState) => void;
  /** The database changed. */
  onWrite: () => void;
}

interface Copied {
  id: number;
  field: SecretField;
  until: number;
  /** When emptying the clipboard first failed. */
  failingSince: number | null;
  mark: Mark;
}

export class VaultSession {
  readonly #parts: VaultParts;
  #vault: UnlockedVault | null = null;
  /** Moves on at each unlock, lock and cancel: what waited since is dropped. */
  #turn = 0;
  /** Windows Hello, while it asks. */
  #asking: Promise<HelloRefusal | null> | null = null;
  #lastUse = 0;
  #idle: NodeJS.Timeout | null = null;
  #copied: Copied | null = null;
  #clearing: NodeJS.Timeout | null = null;
  #clearFailed = false;
  /** The recovery key on screen, until it opens the vault. */
  #recovery: Buffer | null = null;
  #env: { id: number; text: EnvText } | null = null;
  /** The key of a backup just imported, for the unlock that follows. */
  #waiting: BackupKey | null = null;
  #imported: VaultState["imported"] = null;

  constructor(parts: VaultParts) {
    this.#parts = parts;
  }

  // ---- state ----

  get state(): VaultState {
    const after = this.#parts.lockAfterMs();
    return {
      unlocked: this.#vault !== null,
      locksAt: this.#vault && after !== null ? this.#lastUse + after : null,
      copied: this.#copied && { id: this.#copied.id, field: this.#copied.field, until: this.#copied.until },
      clearFailed: this.#clearFailed,
      windowsHello: this.#parts.hello !== null,
      imported: this.#imported,
    };
  }

  #tell(): void {
    this.#parts.onState(this.state);
  }

  /** The unlocked vault, for a use that puts off its lock. */
  #use(): UnlockedVault {
    this.checkVault();
    if (!this.#vault) throw vaultError("vault_locked");
    this.touch();
    return this.#vault;
  }

  /** The vault this key is for is gone or another took its place: an import or a restore, here or elsewhere. */
  checkVault(): void {
    if (this.#vault && vaultUuid(this.#parts.store) !== this.#vault.uuid) this.lock();
  }

  /** For one value given to an agent. Null while locked. The use is told by `touch`, once the value is given. */
  lend(): UnlockedVault | null {
    this.checkVault();
    return this.#vault;
  }

  /** Something was read or changed in the vault, or "Lock after" was. */
  touch(): void {
    if (!this.#vault) return;
    this.#lastUse = Date.now();
    this.#watchIdle();
    this.#tell();
  }

  #watchIdle(): void {
    if (this.#idle) clearTimeout(this.#idle);
    const after = this.#parts.lockAfterMs();
    this.#idle = after === null ? null : setTimeout(() => this.lock(), after);
  }

  // ---- lock and unlock ----

  lock(): void {
    this.#giveUp();
    if (this.#idle) clearTimeout(this.#idle);
    this.#idle = null;
    this.#env = null;
    this.#dropCopied();
    // The key of a vault not made yet stays on screen: the person may be writing it down.
    if (!this.#vault) return;
    this.#dropRecovery();
    this.#vault.lock();
    this.#vault = null;
    this.#tell();
  }

  /** Acta quits: the clipboard is emptied before it ends. */
  async close(): Promise<void> {
    const mark = this.#copied?.mark;
    if (this.#clearing) clearInterval(this.#clearing);
    this.#copied = null;
    this.#forgetWaiting();
    this.lock();
    if (!mark) return;
    for (let tries = 1; !(await mark.clear()) && tries < QUIT_TRIES; tries++) {
      await new Promise((done) => setTimeout(done, QUIT_RETRY_MS));
    }
  }

  /** Whether there is something of the vault's left on the clipboard. */
  get holdsClipboard(): boolean {
    return this.#copied !== null;
  }

  /** The person closed the dialog: an unlock that ends later opens nothing. */
  cancel(): void {
    this.#giveUp();
    this.#dropRecovery();
    this.#env = null;
  }

  /** What was asked and not answered yet no longer counts. */
  #giveUp(): void {
    this.#turn++;
    this.#asking = null;
    this.#forgetWaiting();
  }

  /** Keeps what `open` opens, unless the wait outlived the wish for it. */
  async #unlockWith(open: () => Promise<UnlockedVault>): Promise<boolean> {
    const turn = ++this.#turn;
    const vault = await open();
    if (turn !== this.#turn) {
      vault.lock();
      return false;
    }
    this.#hold(vault);
    return true;
  }

  #hold(vault: UnlockedVault): void {
    this.#vault?.lock();
    this.#vault = vault;
    this.#resealWaiting();
    this.touch();
  }

  /** False when it was given up meanwhile. */
  unlock(opener: Opener): Promise<boolean> {
    return this.#unlockWith(() => UnlockedVault.unlock(this.#parts.store, opener)).finally(() => opener.secret.fill(0));
  }

  /** Asked again while Windows still asks, it is the same question. */
  unlockWithHello(): Promise<HelloRefusal | null> {
    if (this.#asking) return this.#asking;
    const asking = this.#askHello().finally(() => {
      if (this.#asking === asking) this.#asking = null;
    });
    this.#asking = asking;
    return asking;
  }

  async #askHello(): Promise<HelloRefusal | null> {
    const uuid = vaultUuid(this.#parts.store);
    if (!this.#parts.hello || uuid === null) return "failed";
    const turn = ++this.#turn;
    const signature = await this.#parts.hello.sign(uuid);
    if (!Buffer.isBuffer(signature)) return turn === this.#turn ? signature : "cancelled";
    if (turn !== this.#turn) {
      signature.fill(0);
      return "cancelled";
    }
    return (await this.unlock({ by: "hello", secret: signature })) ? null : "cancelled";
  }

  helloSupported = async (): Promise<boolean> => (await this.#parts.hello?.supported().catch(() => false)) ?? false;

  // ---- making it, and its ways in ----

  /** A new recovery key, shown once. */
  showRecovery(): string[] {
    this.#dropRecovery();
    this.#recovery = generateRecoveryKey();
    return recoveryWords(this.#recovery);
  }

  get recoveryOnScreen(): Buffer {
    if (!this.#recovery) throw vaultError("vault_locked");
    return this.#recovery;
  }

  #dropRecovery(): void {
    this.#recovery?.fill(0);
    this.#recovery = null;
  }

  async createWithPassword(password: Buffer): Promise<void> {
    await this.#unlockWith(() =>
      UnlockedVault.create(this.#parts.store, [{ by: "password", secret: password }]),
    ).finally(() => password.fill(0));
    this.#parts.onWrite();
  }

  /** With the recovery key on screen, and Windows Hello, which is asked first: without it nothing is made. */
  async createWithHello(): Promise<HelloRefusal | null> {
    const recovery = Buffer.from(this.recoveryOnScreen);
    const uuid = newUuid();
    const turn = this.#turn;
    const signature = (await this.#parts.hello?.enrol(uuid)) ?? "failed";
    try {
      if (!Buffer.isBuffer(signature)) return signature;
      if (turn !== this.#turn) return "cancelled";
      await this.#unlockWith(() =>
        UnlockedVault.create(
          this.#parts.store,
          [
            { by: "recovery", secret: recovery },
            { by: "hello", secret: signature },
          ],
          uuid,
        ),
      );
    } finally {
      recovery.fill(0);
      if (Buffer.isBuffer(signature)) signature.fill(0);
    }
    this.#dropRecovery();
    this.#parts.onWrite();
    return null;
  }

  /**
   * Makes the recovery key on screen the vault's. When Windows Hello does not
   * open the vault yet, it is asked first and both are written together.
   */
  async keepRecovery(): Promise<HelloRefusal | null> {
    const vault = this.#use();
    const recovery = Buffer.from(this.recoveryOnScreen);
    const openers: Opener[] = [{ by: "recovery", secret: recovery }];
    try {
      if (this.#parts.hello && !vaultInfo(this.#parts.store)?.hello && (await this.helloSupported())) {
        const signature = await this.#parts.hello.enrol(vault.uuid);
        if (!Buffer.isBuffer(signature)) return signature;
        openers.push({ by: "hello", secret: signature });
      }
      await vault.setOpeners(this.#parts.store, openers);
    } finally {
      for (const { secret } of openers) secret.fill(0);
    }
    this.#dropRecovery();
    this.#parts.onWrite();
    return null;
  }

  async setUpHello(): Promise<HelloRefusal | null> {
    const vault = this.#use();
    const signature = (await this.#parts.hello?.enrol(vault.uuid)) ?? "failed";
    if (!Buffer.isBuffer(signature)) return signature;
    await vault.setOpeners(this.#parts.store, [{ by: "hello", secret: signature }]).finally(() => signature.fill(0));
    this.#parts.onWrite();
    return null;
  }

  async setPassword(password: Buffer): Promise<void> {
    await this.#use()
      .setOpeners(this.#parts.store, [{ by: "password", secret: password }])
      .finally(() => password.fill(0));
    this.#parts.onWrite();
  }

  /** Works locked too, and leaves the vault unlocked. */
  async changePassword(current: Buffer, next: Buffer): Promise<void> {
    const turn = ++this.#turn;
    try {
      const vault = await UnlockedVault.unlock(this.#parts.store, { by: "password", secret: current });
      try {
        await vault.setOpeners(this.#parts.store, [{ by: "password", secret: next }]);
      } catch (error) {
        vault.lock();
        throw error;
      }
      if (turn === this.#turn) this.#hold(vault);
      else vault.lock();
    } finally {
      current.fill(0);
      next.fill(0);
    }
    this.#parts.onWrite();
  }

  // ---- values ----

  #read(vault: UnlockedVault, id: number, field: SecretField): { value: Buffer; secondsLeft: number | null } | null {
    const { store } = this.#parts;
    if (field !== "totp") {
      const value = vault.secret(store, id, field);
      return value && { value, secondsLeft: null };
    }
    const code = vault.totp(store, id, Math.floor(Date.now() / 1000));
    return code && { value: Buffer.from(code.code), secondsLeft: code.secondsLeft };
  }

  /** For Acta's own sign-in to the proxy. Null while the vault is locked. */
  passwordFor(id: number): string | null {
    const read = this.#vault && this.#read(this.#vault, id, "password");
    if (!read) return null;
    const text = read.value.toString();
    read.value.fill(0);
    return text;
  }

  /** `again`: the next one-time code of a value already on screen, no new use. */
  reveal(id: number, field: SecretField, again: boolean): Revealed | null {
    this.checkVault();
    if (!this.#vault) throw vaultError("vault_locked");
    const read = this.#read(this.#vault, id, field);
    if (!read) return null;
    const text = read.value.toString();
    read.value.fill(0);
    if (!again) this.#used(id);
    return { text, secondsLeft: read.secondsLeft };
  }

  #used(id: number): void {
    recordUse(this.#parts.store, id, "human");
    this.touch();
    this.#parts.onWrite();
  }

  /** False when another program holds the clipboard. */
  async copy(id: number, field: SecretField): Promise<boolean> {
    const read = this.#read(this.#use(), id, field);
    if (!read) return false;
    const turn = this.#turn;
    const mark = await this.#parts.clipboard.put(read.value).finally(() => read.value.fill(0));
    if (!mark) return false;
    if (this.#clearing) clearInterval(this.#clearing);
    this.#copied = { id, field, until: Date.now() + CLEAR_AFTER_MS, failingSince: null, mark };
    this.#clearFailed = false;
    this.#clearing = setInterval(() => void this.#watchCopied(), TICK_MS);
    if (turn !== this.#turn) {
      // Locked meanwhile.
      this.#dropCopied();
      return false;
    }
    this.#used(id);
    return true;
  }

  async #watchCopied(): Promise<void> {
    const copied = this.#copied;
    if (!copied) return;
    if (await copied.mark.holds()) {
      if (Date.now() < copied.until) return;
      if (!(await copied.mark.clear())) {
        // From the first try: a computer that slept has not been trying.
        copied.failingSince ??= Date.now();
        if (Date.now() - copied.failingSince < CLEAR_RETRY_MS) return;
        this.#clearFailed = true;
      }
    }
    // Another copy may have taken its place during the wait.
    if (this.#copied === copied) this.#forgetCopied();
  }

  #forgetCopied(): void {
    if (this.#clearing) clearInterval(this.#clearing);
    this.#clearing = null;
    this.#copied = null;
    this.#tell();
  }

  /** Its time is up now. While another program holds the clipboard, it is tried again. */
  #dropCopied(): void {
    if (!this.#copied) return;
    this.#copied.until = Math.min(this.#copied.until, Date.now());
    void this.#watchCopied();
  }

  #write(action: (vault: UnlockedVault, store: Store) => void): void {
    action(this.#use(), this.#parts.store);
    this.#parts.onWrite();
  }

  setSecret(id: number, field: SecretField, value: Buffer): void {
    try {
      this.#write((vault, store) => vault.setSecret(store, id, field, value, "human"));
    } finally {
      value.fill(0);
    }
  }

  addSecretField(id: number, name: string, value: Buffer): void {
    try {
      this.#write((vault, store) => vault.addSecretField(store, id, { name, value }, "human"));
    } finally {
      value.fill(0);
    }
  }

  makeReadable = (id: number, uuid: string): void =>
    this.#write((vault, store) => vault.makeReadable(store, id, uuid, "human"));

  makeSecret = (id: number, uuid: string): void =>
    this.#write((vault, store) => vault.makeSecret(store, id, uuid, "human"));

  // ---- files and keys ----

  /** Refused while locked. Counts as a use. */
  use(): void {
    this.#use();
  }

  setFile = (id: number, file: VaultFile): void =>
    this.#write((vault, store) => vault.setFile(store, id, file, "human"));

  /** Null without a file. The caller wipes it. */
  fileBytes = (id: number): Buffer | null => this.#use().fileBytes(this.#parts.store, id);

  /** Takes the private key on the clipboard and empties it. Null, and nothing done, when it holds none. */
  async pasteKey(id: number): Promise<{ locked: boolean } | null> {
    this.#use();
    const turn = this.#turn;
    const { text, mark } = await this.#parts.clipboard.take();
    if (turn !== this.#turn) throw vaultError("vault_locked");
    const found = privateKeyIn(text);
    if (!found) return null;
    this.setSecret(id, "private_key", found.key);
    await mark.clear();
    return { locked: found.locked };
  }

  // ---- .env ----

  /** Reads the clipboard and empties it: the page is told names and lengths only. */
  async readEnv(id: number): Promise<EnvPreview> {
    this.#use();
    const turn = this.#turn;
    const { text, mark } = await this.#parts.clipboard.take();
    if (turn !== this.#turn) throw vaultError("vault_locked");
    const preview = this.readEnvText(id, text);
    if (preview.variables.length > 0) await mark.clear();
    return preview;
  }

  /** The same of a text at hand. */
  readEnvText(id: number, text: string): EnvPreview {
    this.#use();
    const read = parseEnv(text);
    this.#env = read.variables.size > 0 ? { id, text: read } : null;
    const taken = this.#variables(id);
    const names = new Set([...taken.keys(), ...[...read.variables.keys()].map((name) => name.toLowerCase())]);
    return {
      variables: [...read.variables].map(([name, value]) => ({
        name,
        length: [...value].length,
        replaces: taken.has(name.toLowerCase()),
      })),
      skipped: read.skipped,
      reserved: read.reserved,
      tooMany: names.size > VARIABLES_MAX,
    };
  }

  /** The entry's variables by the name a reference gives them, which never differ by case only. */
  #variables(id: number) {
    const found = entry(this.#parts.store, id);
    return new Map(customFields(found).map((field) => [refName(field.name).toLowerCase(), field]));
  }

  /** Adds what was read, all of it or nothing. */
  addEnv(): void {
    const read = this.#env;
    if (!read) throw vaultError("vault_locked");
    const { id, text } = read;
    this.#write((vault, store) =>
      store.write(() => {
        for (const [name, value] of text.variables) {
          const bytes = Buffer.from(value);
          try {
            // Read again each time: the text may hold `foo` and `FOO`, which are one name.
            const field = this.#variables(id).get(name.toLowerCase());
            if (!field) vault.addSecretField(store, id, { name, value: bytes }, "human");
            else {
              if (!field.secret) vault.makeSecret(store, id, field.uuid, "human");
              vault.setSecret(store, id, customSecret(field.uuid), bytes, "human");
            }
          } finally {
            bytes.fill(0);
          }
        }
      }),
    );
    this.#env = null;
  }

  /** All that an export of another manager held, or none of it. No agent has access to it. */
  addImported(found: ImportedEntry[], level: ContactLevel): void {
    this.#write((vault, store) =>
      store.write(() => {
        for (const { kind, title, username, sites, fields, ...secrets } of found) {
          const id = createEntry(store, { title, kind, level }, "human");
          updateVaultEntry(store, id, { username, sites }, "human");
          const seal = (value: string | null, put: (bytes: Buffer) => void) => {
            if (value === null) return;
            const bytes = Buffer.from(value);
            put(bytes);
            bytes.fill(0);
          };
          for (const field of ["password", "totp", "note"] as const) {
            seal(secrets[field], (bytes) => vault.setSecret(store, id, field, bytes, "human"));
          }
          for (const { name, value } of fields) {
            seal(value, (bytes) => void vault.addSecretField(store, id, { name, value: bytes }, "human"));
          }
        }
      }),
    );
  }

  // ---- entries of other vaults ----

  async openForeign(keyId: string, by: "password" | "recovery" | "passphrase", secret: Buffer): Promise<number> {
    const vault = this.#use();
    const { damaged } = await vault
      .resealForeign(this.#parts.store, keyId, { by, secret })
      .finally(() => secret.fill(0));
    this.touch();
    this.#parts.onWrite();
    return damaged.length;
  }

  /** While unlocked, the key a backup is given so that its own passphrase opens its vault. */
  async backupWrap(passphrase: Buffer): Promise<XVaultKey | null> {
    this.checkVault();
    return this.#vault && backupWrap(this.#vault, passphrase);
  }

  /** After an import: seals the entries of another vault again under this one. False: it is locked, or it failed. */
  resealImported(file: XVault, key: BackupKey, report: ImportReport): boolean {
    const { store } = this.#parts;
    try {
      return store.write(() => resealImported(store, file, key, this.#vault, report));
    } catch {
      return false;
    }
  }

  /** The import brought a vault here with its key: it is unlocked. */
  adopt({ uuid, key }: BackupKey): void {
    this.#imported = "adopted";
    this.#hold(new UnlockedVault(uuid, key));
  }

  /** The import brought entries of another vault while this one was locked. */
  keepForUnlock(key: BackupKey): void {
    this.#forgetWaiting();
    this.#waiting = key;
    this.#imported = "waiting";
    this.#resealWaiting();
    this.#tell();
  }

  /** The page has taken up what an import left to do. */
  importSeen(): void {
    this.#imported = null;
  }

  #forgetWaiting(): void {
    this.#waiting?.key.fill(0);
    this.#waiting = null;
  }

  #resealWaiting(): void {
    const { store, onWrite } = this.#parts;
    const waiting = this.#waiting;
    const vault = this.#vault;
    if (!waiting || !vault) return;
    try {
      if (foreignKeys(store).some(({ keyId }) => keyId === waiting.uuid)) {
        store.write(() => vault.reseal(store, waiting.uuid, waiting.key));
        onWrite();
      }
    } catch {
      // It still waits: the dialog asks for what opens it.
    }
    this.#forgetWaiting();
  }
}
