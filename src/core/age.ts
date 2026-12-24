/**
 * Files encrypted with a passphrase, in the age v1 format
 * (https://age-encryption.org/v1) with its scrypt recipient: backups
 * (ADR 0006) and the wraps of the vault's key (ADR 0018). Any age
 * implementation opens them with the passphrase.
 *
 * scrypt runs in Node's thread pool. ChaCha20-Poly1305 comes from
 * @noble/ciphers, since Electron's BoringSSL does not offer it to Node.
 */
import { createHmac, hkdfSync, randomBytes, type ScryptOptions, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { chacha20poly1305 } from "@noble/ciphers/chacha.js";
import { ActaError } from "./error.ts";

/** How every age file starts. */
export const AGE_MAGIC = "age-encryption.org/v1\n";
const SCRYPT_LABEL = "age-encryption.org/v1/scrypt";
const CHUNK = 64 * 1024;
const TAG = 16;
/** More than the header of a file with one passphrase ever takes. */
const HEADER_MAX = 512;

const notAge = () => new ActaError("invalid", "this is not a file protected by a passphrase");
const damaged = () => new ActaError("damaged", "the file is damaged or incomplete");

const runScrypt = promisify<Buffer, Buffer, number, ScryptOptions, Buffer>(scrypt);

function wrapKey(passphrase: Buffer, salt: Buffer, logN: number): Promise<Buffer> {
  const N = 2 ** logN;
  const labelled = Buffer.concat([Buffer.from(SCRYPT_LABEL), salt]);
  return runScrypt(passphrase, labelled, 32, { N, r: 8, p: 1, maxmem: 256 * N * 8 });
}

const derive = (fileKey: Uint8Array, salt: Uint8Array, info: string) =>
  Buffer.from(hkdfSync("sha256", fileKey, salt, info, 32));

const headerMac = (fileKey: Uint8Array, header: string) =>
  createHmac("sha256", derive(fileKey, Buffer.alloc(0), "header"))
    .update(header)
    .digest();

const encode = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64").replace(/=+$/, "");

/** Null unless it is the one way to write `size` bytes. */
function decode(text: string, size: number): Buffer | null {
  const bytes = Buffer.from(text, "base64");
  return bytes.length === size && encode(bytes) === text ? bytes : null;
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
    const body = chacha20poly1305(key, Buffer.alloc(12)).encrypt(fileKey);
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

/** The header up to its MAC line; reads nothing of what follows. */
function readHeader(source: Source): string {
  let text = "";
  while (text.length < HEADER_MAX) {
    const byte = source(1);
    if (byte.length === 0) break;
    text += String.fromCharCode(byte[0] as number);
    if (text.length === AGE_MAGIC.length && text !== AGE_MAGIC) break;
    if (text.endsWith("\n") && /\n--- [^\n]*\n$/.test(text)) return text;
  }
  if (text.startsWith(AGE_MAGIC) && text.length < HEADER_MAX) throw damaged();
  throw notAge();
}

/**
 * The decrypted chunks of an age file, each authenticated. The header and the
 * passphrase are checked before this returns; a file cut short fails at its
 * last chunk, so what comes out must not be used before the end. A file that
 * asks for more than `maxLogN` is refused before any work.
 */
export async function ageDecrypt(source: Source, passphrase: Buffer, maxLogN: number): Promise<Generator<Buffer>> {
  const header = readHeader(source);
  const m = /^.*\n-> scrypt (\S+) ([1-9]\d?)\n(\S+)\n--- (\S+)\n$/.exec(header);
  const salt = m && decode(m[1] as string, 16);
  const body = m && decode(m[3] as string, 32);
  const mac = m && decode(m[4] as string, 32);
  if (!salt || !body || !mac) throw notAge();
  const logN = Number(m[2]);
  if (logN > maxLogN) throw notAge();
  const key = await wrapKey(passphrase, salt, logN);
  let fileKey: Uint8Array;
  try {
    fileKey = chacha20poly1305(key, Buffer.alloc(12)).decrypt(body);
  } catch {
    throw new ActaError("wrong_passphrase", "wrong passphrase");
  } finally {
    key.fill(0);
  }
  const expected = headerMac(fileKey, header.slice(0, header.lastIndexOf("\n---") + 4));
  if (!timingSafeEqual(expected, mac)) throw damaged();
  const nonce = source(16);
  if (nonce.length < 16) throw damaged();
  const payloadKey = derive(fileKey, nonce, "payload");
  fileKey.fill(0);
  return chunks(source, payloadKey);
}

function* chunks(source: Source, key: Buffer): Generator<Buffer> {
  // Copied: a source may reuse its buffer.
  const next = () => Buffer.from(source(CHUNK + TAG));
  try {
    let sealed = next();
    for (let index = 0; ; index++) {
      const after = next();
      const last = after.length === 0;
      let plain: Uint8Array;
      try {
        plain = chacha20poly1305(key, chunkNonce(index, last)).decrypt(sealed);
      } catch {
        throw damaged();
      }
      // Only an empty file ends with an empty chunk.
      if (plain.length === 0 && index > 0) throw damaged();
      yield Buffer.from(plain.buffer, plain.byteOffset, plain.length);
      if (last) return;
      sealed = after;
    }
  } finally {
    key.fill(0);
  }
}

/** A small secret under a passphrase, as one buffer. */
export async function ageWrap(passphrase: Buffer, plaintext: Uint8Array, logN: number): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  const writer = await AgeWriter.create(passphrase, logN, (bytes) => parts.push(bytes));
  writer.write(plaintext);
  writer.end();
  return Buffer.concat(parts);
}

export async function ageUnwrap(passphrase: Buffer, file: Uint8Array, maxLogN: number): Promise<Buffer> {
  return Buffer.concat([...(await ageDecrypt(sourceOf(file), passphrase, maxLogN))]);
}
