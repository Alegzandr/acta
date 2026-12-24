/**
 * The vault's key and what is sealed with it (ADR 0018, 2).
 *
 * The key is 32 random bytes, stored only wrapped: by a password, a recovery
 * key or a backup's passphrase as an age file, by Windows Hello's signature
 * with XChaCha20-Poly1305. A sealed value is `version || nonce || ciphertext ||
 * tag`, tied to its entry and its field: moved to another, it does not open.
 */
import { hkdfSync, randomBytes } from "node:crypto";
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import * as age from "../age.ts";
import type { SecretField } from "./model.ts";

const VERSION = 1;
const NONCE = 24;
const TAG = 16;
export const KEY_BYTES = 32;

export type WrapKind = "password" | "recovery" | "passphrase";

/**
 * scrypt's work for each wrap, as a power of two. A password takes 512 MiB
 * and about a second. A recovery key is random, so its work protects nothing.
 * Tests make them small. A changed one needs its old value in `WRITTEN`.
 */
export const WORK: Record<WrapKind, number> = { password: 19, recovery: 15, passphrase: 18 };
const WRITTEN = { ...WORK };

/** What opens a wrap: each kind has always had a work of its own. It only chooses what is asked first. */
export function wrapKind(wrap: Buffer): WrapKind {
  const work = age.workFactor(wrap);
  if (work === WRITTEN.recovery || work === WORK.recovery) return "recovery";
  if (work === WRITTEN.passphrase || work === WORK.passphrase) return "passphrase";
  return "password";
}

export const wrap = (key: Buffer, secret: Buffer, kind: WrapKind) => age.encrypt(key, secret, WORK[kind]);

/** Throws an `AgeError`. */
export async function unwrap(wrapped: Buffer, secret: Buffer): Promise<Buffer> {
  const key = await age.decrypt(wrapped, secret);
  if (key.length === KEY_BYTES) return key;
  key.fill(0);
  throw new age.AgeError("damaged");
}

function encrypt(key: Buffer, plain: Buffer, aad: Buffer): Buffer {
  const nonce = randomBytes(NONCE);
  return Buffer.concat([nonce, xchacha20poly1305(key, nonce, aad).encrypt(plain)]);
}

/** Null when it does not open: another key, another place, or altered bytes. */
function decrypt(key: Buffer, sealed: Buffer, aad: Buffer): Buffer | null {
  if (sealed.length < NONCE + TAG) return null;
  const out = Buffer.alloc(sealed.length - NONCE - TAG);
  try {
    xchacha20poly1305(key, sealed.subarray(0, NONCE), aad).decrypt(sealed.subarray(NONCE), out);
    return out;
  } catch {
    out.fill(0);
    return null;
  }
}

/** The uuid has a fixed length and the version is the last byte: no two places share theirs. */
const place = (entryUuid: string, field: SecretField) =>
  Buffer.concat([Buffer.from(entryUuid), Buffer.from(field), Buffer.from([VERSION])]);

export const seal = (key: Buffer, entryUuid: string, field: SecretField, plain: Buffer) =>
  Buffer.concat([Buffer.from([VERSION]), encrypt(key, plain, place(entryUuid, field))]);

export const unseal = (key: Buffer, entryUuid: string, field: SecretField, sealed: Buffer) =>
  sealed[0] === VERSION ? decrypt(key, sealed.subarray(1), place(entryUuid, field)) : null;

// ---- Windows Hello ----

const HELLO = "acta vault hello v1";

/** What Windows signs to open this vault. The signature is the same each time: it is the secret. */
export const helloChallenge = (vaultUuid: string) => Buffer.from(HELLO + vaultUuid);

const helloKey = (signature: Buffer) => Buffer.from(hkdfSync("sha256", signature, HELLO, "vault key wrap", KEY_BYTES));

export function wrapForHello(key: Buffer, signature: Buffer, vaultUuid: string): Buffer {
  const wrapping = helloKey(signature);
  const wrapped = encrypt(wrapping, key, helloChallenge(vaultUuid));
  wrapping.fill(0);
  return wrapped;
}

/** Throws an `AgeError`, as `unwrap`. */
export function unwrapWithHello(wrapped: Buffer, signature: Buffer, vaultUuid: string): Buffer {
  if (wrapped.length !== NONCE + KEY_BYTES + TAG) throw new age.AgeError("damaged");
  const wrapping = helloKey(signature);
  const key = decrypt(wrapping, wrapped, helloChallenge(vaultUuid));
  wrapping.fill(0);
  if (!key) throw new age.AgeError("wrong");
  return key;
}
