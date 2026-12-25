/**
 * Files encrypted with a passphrase, in the age v1 format
 * (https://age-encryption.org/v1) with its scrypt recipient: backups
 * (ADR 0006) and the wraps of the vault's key (ADR 0018). Any age
 * implementation opens them with the passphrase.
 *
 * What is secret is in Buffers: the caller wipes its own. scrypt runs in
 * Node's thread pool. ChaCha20-Poly1305 comes from @noble/ciphers, since
 * Electron's BoringSSL does not offer it to Node.
 */
import { createHmac, hkdfSync, randomBytes, type ScryptOptions, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { chacha20poly1305 } from "@noble/ciphers/chacha.js";

/** How every age file starts. */
export const AGE_MAGIC = "age-encryption.org/v1\n";
const SCRYPT_LABEL = "age-encryption.org/v1/scrypt";
const CHUNK = 64 * 1024;
const TAG = 16;
/** More than the header of a file with one passphrase ever takes. */
const HEADER_MAX = 512;

/** 1 GiB of memory: a file that asks for more is refused before any work. */
export const MAX_LOG_N = 20;

/** `wrong`: the passphrase does not open it. `damaged`: nothing will, or not without its missing bytes. */
export type AgeFailure = "wrong" | "damaged";
export class AgeError extends Error {
  readonly failure: AgeFailure;
  constructor(failure: AgeFailure) {
    super(`age: ${failure}`);
    this.failure = failure;
  }
}

const runScrypt = promisify<Buffer, Buffer, number, ScryptOptions, Buffer>(scrypt);

function wrapKey(passphrase: Buffer, salt: Buffer, logN: number): Promise<Buffer> {
  const N = 2 ** logN;
  const labelled = Buffer.concat([Buffer.from(SCRYPT_LABEL), salt]);
  return runScrypt(passphrase, labelled, 32, { N, r: 8, p: 1, maxmem: 256 * N * 8 });
}

const derive = (fileKey: Uint8Array, salt: Uint8Array, info: string) =>
  Buffer.from(hkdfSync("sha256", fileKey, salt, info, 32));

function headerMac(fileKey: Uint8Array, header: string): Buffer {
  const key = derive(fileKey, Buffer.alloc(0), "header");
  const mac = createHmac("sha256", key).update(header).digest();
  key.fill(0);
  return mac;
}

const encode = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64").replace(/=+$/, "");

/** Only the one way to write `size` bytes, as the format asks. */
function decode(text: string, size: number): Buffer {
  const bytes = Buffer.from(text, "base64");
  if (bytes.length !== size || encode(bytes) !== text) throw new AgeError("damaged");
  return bytes;
}

const FIRST_NONCE = new Uint8Array(12);

function open(key: Buffer, nonce: Uint8Array, sealed: Uint8Array, failure: AgeFailure): Buffer {
  if (sealed.length < TAG) throw new AgeError(failure);
  const plain = Buffer.alloc(sealed.length - TAG);
  try {
    chacha20poly1305(key, nonce).decrypt(sealed, plain);
    return plain;
  } catch {
    plain.fill(0);
    throw new AgeError(failure);
  }
}

/** 11 bytes of counter, then 1 for the last chunk. */
function chunkNonce(index: number, last: boolean): Buffer {
  const nonce = Buffer.alloc(12);
  nonce.writeUIntBE(index, 5, 6);
  nonce[11] = last ? 1 : 0;
  return nonce;
}

/** Encrypts what it is given to `out`, 64 KiB at a time. */
export class AgeWriter {
  readonly #key: Buffer;
  readonly #out: (bytes: Uint8Array) => void;
  readonly #pending = Buffer.alloc(CHUNK);
  #filled = 0;
  #index = 0;

  static async create(passphrase: Buffer, logN: number, out: (bytes: Uint8Array) => void): Promise<AgeWriter> {
    const fileKey = randomBytes(16);
    const salt = randomBytes(16);
    const key = await wrapKey(passphrase, salt, logN);
    const body = chacha20poly1305(key, FIRST_NONCE).encrypt(fileKey);
    const header = `${AGE_MAGIC}-> scrypt ${encode(salt)} ${logN}\n${encode(body)}\n---`;
    out(Buffer.from(`${header} ${encode(headerMac(fileKey, header))}\n`));
    const nonce = randomBytes(16);
    out(nonce);
    const payloadKey = derive(fileKey, nonce, "payload");
    fileKey.fill(0);
    key.fill(0);
    return new AgeWriter(payloadKey, out);
  }

  private constructor(key: Buffer, out: (bytes: Uint8Array) => void) {
    this.#key = key;
    this.#out = out;
  }

  write(bytes: Uint8Array): void {
    let at = 0;
    while (at < bytes.length) {
      // A full chunk waits: only what comes next says whether it is the last.
      if (this.#filled === CHUNK) this.#flush(false);
      const n = Math.min(CHUNK - this.#filled, bytes.length - at);
      this.#pending.set(bytes.subarray(at, at + n), this.#filled);
      this.#filled += n;
      at += n;
    }
  }

  end(): void {
    this.#flush(true);
    this.#pending.fill(0);
    this.#key.fill(0);
  }

  #flush(last: boolean): void {
    const nonce = chunkNonce(this.#index++, last);
    this.#out(chacha20poly1305(this.#key, nonce).encrypt(this.#pending.subarray(0, this.#filled)));
    this.#filled = 0;
  }
}

/** The next `size` bytes, fewer only at the end. */
export type Source = (size: number) => Uint8Array;

export function sourceOf(bytes: Uint8Array): Source {
  let at = 0;
  return (size) => {
    const part = bytes.subarray(at, at + size);
    at += part.length;
    return part;
  };
}

interface Header {
  text: string;
  salt: string;
  logN: number;
  body: string;
  mac: string;
}

const HEADER = /^(age-encryption\.org\/v1\n-> scrypt (\S+) ([1-9]\d?)\n(\S+)\n---) (\S+)\n$/;

/** The header, read a byte at a time so that nothing of what follows is taken. Null when it is not that of a file made for a passphrase. */
function readHeader(source: Source): Header | null {
  let text = "";
  while (text.length < HEADER_MAX && !/\n--- .*\n$/.test(text)) {
    const [byte] = source(1);
    if (byte === undefined) return null;
    text += String.fromCharCode(byte);
    if (text.length === AGE_MAGIC.length && text !== AGE_MAGIC) return null;
  }
  const m = HEADER.exec(text) as [string, string, string, string, string, string] | null;
  return m && { text: m[1], salt: m[2], logN: Number(m[3]), body: m[4], mac: m[5] };
}

/** The work a file asks for, read before any passphrase. */
export const workFactor = (file: Uint8Array): number | null => readHeader(sourceOf(file))?.logN ?? null;

/**
 * The decrypted chunks of an age file, each authenticated. The header and the
 * passphrase are checked before this returns; a file cut short fails at its
 * last chunk, so what comes out must not be used before the end.
 */
export async function decryptStream(source: Source, passphrase: Buffer): Promise<Generator<Buffer>> {
  const header = readHeader(source);
  if (!header || header.logN > MAX_LOG_N) throw new AgeError("damaged");
  const salt = decode(header.salt, 16);
  const body = decode(header.body, 32);
  const mac = decode(header.mac, 32);
  const wrapping = await wrapKey(passphrase, salt, header.logN);
  let fileKey: Buffer | null = null;
  try {
    fileKey = open(wrapping, FIRST_NONCE, body, "wrong");
    if (!timingSafeEqual(headerMac(fileKey, header.text), mac)) throw new AgeError("damaged");
    const nonce = source(16);
    if (nonce.length < 16) throw new AgeError("damaged");
    return chunks(source, derive(fileKey, nonce, "payload"));
  } finally {
    wrapping.fill(0);
    fileKey?.fill(0);
  }
}

function* chunks(source: Source, key: Buffer): Generator<Buffer> {
  // Copied: a source may reuse its buffer.
  const next = () => Buffer.from(source(CHUNK + TAG));
  try {
    let sealed = next();
    for (let index = 0; ; index++) {
      const after = next();
      const last = after.length === 0;
      const plain = open(key, chunkNonce(index, last), sealed, "damaged");
      // Only an empty file ends with an empty chunk.
      if (plain.length === 0 && index > 0) throw new AgeError("damaged");
      yield plain;
      if (last) return;
      sealed = after;
    }
  } finally {
    key.fill(0);
  }
}

/** Something small, whole in memory. */
export async function encrypt(plain: Uint8Array, passphrase: Buffer, logN: number): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  const writer = await AgeWriter.create(passphrase, logN, (bytes) => parts.push(bytes));
  writer.write(plain);
  writer.end();
  return Buffer.concat(parts);
}

export async function decrypt(file: Uint8Array, passphrase: Buffer): Promise<Buffer> {
  const parts: Buffer[] = [];
  try {
    for (const chunk of await decryptStream(sourceOf(file), passphrase)) parts.push(chunk);
    return Buffer.concat(parts);
  } finally {
    for (const part of parts) part.fill(0);
  }
}
