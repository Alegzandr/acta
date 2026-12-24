/**
 * The database key and where it is kept (ADR 0003): 256 random bits, given to
 * the cipher as a raw key and stored as 64 hex characters. Never logged, never
 * in process arguments or the environment.
 *
 * Which store a database uses is decided once, when it is created, and written
 * in the `keystore` marker beside it. A store that does not answer is an
 * error, never a reason to make a new key.
 */
import { createHmac, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ActaError } from "./error.ts";
import { createPrivateDir, writeNewPrivateFile } from "./fsutil.ts";
import { loadNative } from "./native.ts";
import type { Os } from "./paths.ts";

export const KEY_FILE = "acta.key";
export const MARKER_FILE = "keystore";
export const KEYCHAIN_SERVICE = "Acta";
/** The key of this app's database. */
export const KEYCHAIN_ACCOUNT = "database-key-v2";
/** The key of the database of Acta 0.7 and earlier: read, never written. */
export const LEGACY_KEYCHAIN_ACCOUNT = "database-key-v1";

export class Key {
  readonly #hex: string;

  private constructor(hex: string) {
    this.#hex = hex;
  }

  static generate(): Key {
    return new Key(randomBytes(32).toString("hex"));
  }

  static fromHex(text: string): Key | null {
    const hex = text.trim().toLowerCase();
    return /^[0-9a-f]{64}$/.test(hex) ? new Key(hex) : null;
  }

  toHex(): string {
    return this.#hex;
  }

  equals(other: Key | null): boolean {
    return other !== null && this.#hex === other.#hex;
  }

  /** `HMAC-SHA256(key, label)`: a secret for another purpose. */
  derive(label: string): Buffer {
    return createHmac("sha256", Buffer.from(this.#hex, "hex")).update(label).digest();
  }

  toString(): string {
    return "Key(..)";
  }

  toJSON(): string {
    return "Key(..)";
  }

  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return "Key(..)";
  }
}

export interface KeyStore {
  /** The name in the marker file. */
  readonly name: "keychain" | "file" | "memory";
  /** `null` when the store works and holds no key; throws when it fails. */
  load(): Key | null;
  save(key: Key): void;
  delete(): void;
}

const storeError = (what: string) => new ActaError("key_store", what);

export class KeyFile implements KeyStore {
  readonly name = "file";
  readonly #path: string;

  constructor(dir: string) {
    this.#path = path.join(dir, KEY_FILE);
  }

  load(): Key | null {
    let text: string;
    try {
      text = fs.readFileSync(this.#path, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw storeError(`key file: ${(error as NodeJS.ErrnoException).code}`);
    }
    const key = Key.fromHex(text);
    if (!key) throw storeError("key file is not a 256-bit hex key");
    return key;
  }

  save(key: Key): void {
    createPrivateDir(path.dirname(this.#path));
    writeNewPrivateFile(this.#path, key.toHex());
  }

  delete(): void {
    fs.rmSync(this.#path, { force: true });
  }
}

/** Windows Credential Manager, or the Secret Service on Linux. */
export class OsKeychain implements KeyStore {
  readonly name = "keychain";
  readonly #account: string;

  constructor(account: string = KEYCHAIN_ACCOUNT) {
    this.#account = account;
  }

  #entry() {
    const { Entry } = loadNative<typeof import("@napi-rs/keyring")>("@napi-rs/keyring");
    // Without this, a Linux session with no Secret Service would put the key in the
    // kernel's keyring, which forgets it: the database would be lost at the next login.
    return new Entry(KEYCHAIN_SERVICE, this.#account, { linux: { store: "secret-service" } });
  }

  #run<T>(action: () => T): T {
    try {
      return action();
    } catch (error) {
      throw storeError(`keychain: ${error instanceof Error ? error.message : "failed"}`);
    }
  }

  load(): Key | null {
    const text = this.#run(() => this.#entry().getPassword());
    if (text === null || text === undefined) return null;
    const key = Key.fromHex(text);
    if (!key) throw storeError("keychain entry is not a 256-bit hex key");
    return key;
  }

  save(key: Key): void {
    this.#run(() => this.#entry().setPassword(key.toHex()));
  }

  delete(): void {
    this.#run(() => this.#entry().deletePassword());
  }
}

/** For tests. */
export class MemoryKeyStore implements KeyStore {
  readonly name = "memory";
  key: Key | null = null;
  failing = false;

  #check() {
    if (this.failing) throw storeError("store unavailable");
  }

  load(): Key | null {
    this.#check();
    return this.key;
  }

  save(key: Key): void {
    this.#check();
    this.key = key;
  }

  delete(): void {
    this.#check();
    this.key = null;
  }
}

/**
 * The stores of ADR 0003, in order of preference for a new database: macOS the
 * key file only (an ad hoc signature changes at every update, so the keychain
 * would prompt), Windows the Credential Manager, Linux the Secret Service then
 * the key file.
 */
export function osKeyStores(os: Os, dir: string, account: string = KEYCHAIN_ACCOUNT): KeyStore[] {
  switch (os) {
    case "macos":
      return [new KeyFile(dir)];
    case "windows":
      return [new OsKeychain(account)];
    case "linux":
      return [new OsKeychain(account), new KeyFile(dir)];
  }
}

export function readMarker(dir: string): string | null {
  try {
    return fs.readFileSync(path.join(dir, MARKER_FILE), "utf8").trim() || null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

function named(stores: KeyStore[], name: string): KeyStore {
  const store = stores.find((s) => s.name === name);
  if (!store) {
    throw storeError(`the database's key is kept in \`${name}\`, which this build does not offer`);
  }
  return store;
}

/** The key of the existing database in `dir`. Creates nothing. */
export function findKey(dir: string, stores: KeyStore[]): { key: Key; store: KeyStore } {
  const marker = readMarker(dir);
  const candidates = marker ? [named(stores, marker)] : stores;
  let failure: unknown = null;
  for (const store of candidates) {
    try {
      const key = store.load();
      if (key) return { key, store };
    } catch (error) {
      failure = error;
    }
  }
  if (failure) throw failure;
  throw new ActaError("key_missing", "the database exists but its key was not found", {
    store: marker,
  });
}

/** The key of a new database: the one already stored, or a new one read back. */
export function keyForNewDatabase(dir: string, stores: KeyStore[]): Key {
  const marker = readMarker(dir);
  const candidates = marker ? [named(stores, marker)] : stores;
  let failure: unknown = null;
  for (const store of candidates) {
    try {
      let key = store.load();
      if (!key) {
        key = Key.generate();
        store.save(key);
        if (!key.equals(store.load())) {
          throw storeError("the key store did not return the key it was given");
        }
      }
      if (!marker) writeNewPrivateFile(path.join(dir, MARKER_FILE), store.name);
      return key;
    } catch (error) {
      failure = error;
    }
  }
  throw failure ?? storeError("no key store");
}
