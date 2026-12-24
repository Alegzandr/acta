/**
 * Files of the age format (https://age-encryption.org/v1) with one scrypt
 * recipient, a passphrase: what wraps the vault's key, and what a backup is.
 * scrypt runs on Node's thread pool, and what is secret is in Buffers the
 * caller wipes.
 */
import { createHmac, hkdfSync, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { chacha20poly1305 } from "@noble/ciphers/chacha.js";

const MAGIC = "age-encryption.org/v1";
const SALT_LABEL = "age-encryption.org/v1/scrypt";
const FILE_KEY = 16;
const CHUNK = 64 * 1024;
const TAG = 16;
/** 1 GiB of memory: a file that asks for more is refused before any work. */
const MAX_LOG_N = 20;

/** `wrong`: the passphrase does not open it. `damaged`: nothing will, or not without its bytes. */
export type AgeFailure = "wrong" | "damaged";
export class AgeError extends Error {
  readonly failure: AgeFailure;
  constructor(failure: AgeFailure) {
    super(`age: ${failure}`);
    this.failure = failure;
  }
}

const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64").replace(/=+$/, "");

/** Only the one spelling of these bytes, as the format asks. */
function unbase64(text: string, length: number): Buffer {
  const bytes = Buffer.from(text, "base64");
  if (bytes.length !== length || base64(bytes) !== text) throw new AgeError("damaged");
  return bytes;
}

function wrappingKey(passphrase: Buffer, salt: Buffer, logN: number): Promise<Buffer> {
  const N = 2 ** logN;
  const options = { N, r: 8, p: 1, maxmem: 128 * 8 * (N + 16) };
  return new Promise((resolve, reject) => {
    scrypt(passphrase, Buffer.concat([Buffer.from(SALT_LABEL), salt]), 32, options, (error, key) =>
      error ? reject(error) : resolve(key),
    );
  });
}

const derive = (fileKey: Buffer, salt: Buffer, info: string) =>
  Buffer.from(hkdfSync("sha256", fileKey, salt, info, 32));

function headerMac(fileKey: Buffer, header: string): Buffer {
  const key = derive(fileKey, Buffer.alloc(0), "header");
  const mac = createHmac("sha256", key).update(header).digest();
  key.fill(0);
  return mac;
}

const NO_NONCE = new Uint8Array(12);

function chunkNonce(index: number, last: boolean): Uint8Array {
  const nonce = Buffer.alloc(12);
  nonce.writeUIntBE(index, 5, 6);
  nonce[11] = last ? 1 : 0;
  return nonce;
}

export async function encrypt(plain: Buffer, passphrase: Buffer, logN: number): Promise<Buffer> {
  const salt = randomBytes(16);
  const wrapping = await wrappingKey(passphrase, salt, logN);
  const fileKey = randomBytes(FILE_KEY);
  const body = chacha20poly1305(wrapping, NO_NONCE).encrypt(fileKey);
  const header = `${MAGIC}\n-> scrypt ${base64(salt)} ${logN}\n${base64(body)}\n---`;
  const nonce = randomBytes(16);
  const key = derive(fileKey, nonce, "payload");
  const parts = [Buffer.from(`${header} ${base64(headerMac(fileKey, header))}\n`), nonce];
  for (let index = 0, at = 0; index === 0 || at < plain.length; index++, at += CHUNK) {
    const chunk = plain.subarray(at, at + CHUNK);
    parts.push(Buffer.from(chacha20poly1305(key, chunkNonce(index, at + CHUNK >= plain.length)).encrypt(chunk)));
  }
  for (const secret of [wrapping, fileKey, key]) secret.fill(0);
  return Buffer.concat(parts);
}

const HEADER = /^age-encryption\.org\/v1\n-> scrypt ([\w+/]{22}) ([1-9]\d?)\n([\w+/]{43})\n--- ([\w+/]{43})\n/;

/** The start of a file made for a passphrase, or null for anything else. */
function readHeader(file: Buffer) {
  // Such a header is 164 bytes at most.
  const m = HEADER.exec(file.toString("latin1", 0, 256));
  if (!m) return null;
  const [all, salt, logN, body, mac] = m as unknown as [string, string, string, string, string];
  return { length: all.length, text: all.slice(0, all.lastIndexOf("---") + 3), salt, logN: Number(logN), body, mac };
}

/** The work a file asks for, read before any passphrase. */
export const workFactor = (file: Buffer): number | null => readHeader(file)?.logN ?? null;

export async function decrypt(file: Buffer, passphrase: Buffer): Promise<Buffer> {
  const header = readHeader(file);
  if (!header || header.logN > MAX_LOG_N) throw new AgeError("damaged");
  const salt = unbase64(header.salt, 16);
  const body = unbase64(header.body, FILE_KEY + TAG);
  const mac = unbase64(header.mac, 32);
  const wrapping = await wrappingKey(passphrase, salt, header.logN);
  const fileKey = open(wrapping, NO_NONCE, body, "wrong");
  wrapping.fill(0);
  const secrets = [fileKey];
  const chunks: Buffer[] = [];
  try {
    if (!timingSafeEqual(headerMac(fileKey, header.text), mac)) throw new AgeError("damaged");
    const payload = file.subarray(header.length);
    if (payload.length < 16 + TAG) throw new AgeError("damaged");
    const key = derive(fileKey, payload.subarray(0, 16), "payload");
    secrets.push(key);
    const sealed = payload.subarray(16);
    for (let index = 0, at = 0; at < sealed.length; index++, at += CHUNK + TAG) {
      const last = at + CHUNK + TAG >= sealed.length;
      const chunk = open(key, chunkNonce(index, last), sealed.subarray(at, at + CHUNK + TAG), "damaged");
      chunks.push(chunk);
      // Only a file with nothing in it ends on an empty chunk.
      if (chunk.length === 0 && index > 0) throw new AgeError("damaged");
    }
    return Buffer.concat(chunks);
  } finally {
    for (const secret of [...secrets, ...chunks]) secret.fill(0);
  }
}

function open(key: Buffer, nonce: Uint8Array, sealed: Buffer, failure: AgeFailure): Buffer {
  if (sealed.length < TAG) throw new AgeError(failure);
  const out = Buffer.alloc(sealed.length - TAG);
  try {
    chacha20poly1305(key, nonce).decrypt(sealed, out);
    return out;
  } catch {
    out.fill(0);
    throw new AgeError(failure);
  }
}
