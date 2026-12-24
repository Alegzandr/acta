/** One-time codes (RFC 6238), from the `otpauth://` link or the setup key a site shows. */
import { createHmac } from "node:crypto";
import { invalid } from "../error.ts";

const ALGORITHMS = ["SHA1", "SHA256", "SHA512"] as const;
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
/** 80 bits: RFC 4226 asks 128, but sites that give 80 exist. */
const SECRET_MIN = 10;

export interface Totp {
  secret: Buffer;
  algorithm: (typeof ALGORITHMS)[number];
  digits: number;
  /** Seconds a code is good for. */
  period: number;
  label: string;
  issuer: string | null;
}

// Never quotes what was pasted.
const refused = () => invalid("paste the otpauth:// link or the setup key the site shows");

export function base32Decode(text: string): Buffer | null {
  const clean = text.toUpperCase().replace(/=+$/, "");
  const out = Buffer.alloc(Math.floor((clean.length * 5) / 8));
  let [bits, value, at] = [0, 0, 0];
  for (const c of clean) {
    const digit = BASE32.indexOf(c);
    if (digit < 0) return null;
    value = ((value << 5) | digit) & 0xfff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out[at++] = (value >> bits) & 0xff;
    }
  }
  return out;
}

export function base32Encode(bytes: Buffer): string {
  let [text, bits, value] = ["", 0, 0];
  for (const byte of bytes) {
    value = ((value << 8) | byte) & 0xfff;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      text += BASE32[(value >> bits) & 31];
    }
  }
  return bits > 0 ? text + BASE32[(value << (5 - bits)) & 31] : text;
}

function readSecret(text: string | null): Buffer {
  const secret = base32Decode((text ?? "").replace(/\s/g, ""));
  if (!secret || secret.length < SECRET_MIN) throw refused();
  return secret;
}

function whole(text: string | null, min: number, max: number, fallback: number): number {
  if (text === null) return fallback;
  const value = /^\d{1,4}$/.test(text) ? Number(text) : Number.NaN;
  if (!(value >= min && value <= max)) throw refused();
  return value;
}

export function parseTotp(input: string): Totp {
  const text = input.trim();
  if (!/^otpauth:/i.test(text)) {
    const secret = readSecret(text.replaceAll("-", ""));
    return { secret, algorithm: "SHA1", digits: 6, period: 30, label: "", issuer: null };
  }
  const m = /^otpauth:\/\/([^/]*)\/([^?]*)(?:\?(.*))?$/is.exec(text);
  const type = m?.[1]?.toLowerCase();
  if (type === "hotp") throw invalid("this is a counter-based (HOTP) code; Acta reads time-based codes only");
  if (!m || type !== "totp") throw refused();
  const given = new Map<string, string>();
  let label: string;
  try {
    label = decodeURIComponent(m[2] ?? "");
    for (const pair of (m[3] ?? "").split("&")) {
      const [name = "", ...value] = pair.split("=");
      given.set(name.toLowerCase(), decodeURIComponent(value.join("=").replaceAll("+", " ")));
    }
  } catch {
    throw refused();
  }
  const algorithm = ALGORITHMS.find((a) => a === (given.get("algorithm") ?? "SHA1").toUpperCase());
  if (!algorithm) throw refused();
  return {
    secret: readSecret(given.get("secret") ?? null),
    algorithm,
    digits: whole(given.get("digits") ?? null, 6, 8, 6),
    period: whole(given.get("period") ?? null, 1, 3600, 30),
    label,
    issuer: given.get("issuer") || null,
  };
}

/** The link it is stored as, whatever was pasted. */
export function totpUri({ secret, algorithm, digits, period, label, issuer }: Totp): string {
  const by = issuer === null ? "" : `&issuer=${encodeURIComponent(issuer)}`;
  const name = encodeURIComponent(label).replaceAll("%3A", ":").replaceAll("%40", "@");
  return `otpauth://totp/${name}?secret=${base32Encode(secret)}${by}&algorithm=${algorithm}&digits=${digits}&period=${period}`;
}

/** The digits at `seconds` since 1970, and how long they stay good. */
export function totpCode(totp: Totp, seconds: number): { code: string; secondsLeft: number } {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(seconds / totp.period)));
  const mac = createHmac(totp.algorithm, totp.secret).update(counter).digest();
  const number = mac.readUInt32BE((mac.at(-1) as number) & 0x0f) & 0x7fffffff;
  mac.fill(0);
  return {
    code: String(number % 10 ** totp.digits).padStart(totp.digits, "0"),
    secondsLeft: totp.period - (Math.floor(seconds) % totp.period),
  };
}
