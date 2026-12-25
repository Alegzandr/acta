/**
 * The file a "Certificate or file" entry holds (ADR 0018, addendum of
 * 2026-12-24): what kind it is, the fields read from its certificate, and what
 * of it is sealed. Works on bytes already read: nothing here touches the disk,
 * and nothing about a file is logged.
 *
 * A PEM file is split: its certificates are public, its private key is sealed.
 * A PKCS#12 bundle and every other file are sealed whole.
 */
import { isUtf8 } from "node:buffer";
import { createPrivateKey, X509Certificate } from "node:crypto";
import { createSecureContext } from "node:tls";
import { FILE_MAX_BYTES, type FileType, SECRET_MAX_BYTES } from "./model.ts";

/** A field read from a certificate, at most: a longer one is cut. */
const FIELD_MAX = 2000;

/** The public fields of a certificate. */
export interface CertInfo {
  /** The most specific part first: "CN=api.example.com, O=Acme". */
  subject: string;
  issuer: string;
  /** Pairs of hexadecimal digits, as the fingerprint: the SHA-256 of the certificate. */
  serial: string;
  fingerprint: string;
  validFrom: number;
  validUntil: number;
}

/** A file read, ready to be kept: what is public and what is sealed. */
export interface VaultFile {
  name: string;
  type: FileType;
  size: number;
  /** Whether it can be read as text. */
  text: boolean;
  cert: CertInfo | null;
  /** The certificates in PEM, the entry's own first, of a file that was split: the rest of it is `privateKey`, and nothing else. */
  chain: string | null;
  /** The file whole, when it is sealed as it is. */
  sealed: Buffer | null;
  privateKey: Buffer | null;
  /** The password that opened it. */
  password: Buffer | null;
}

/** What it still needs: the password that locks it, or another one than was given. */
export type FileRefusal = "needs_password" | "wrong_password";

/**
 * Reads a file the person picked, of `FILE_MAX_BYTES` at most. `password` is
 * what they typed for it, null before they were asked. The buffers of the
 * answer are new ones, for their holder to wipe. `open`: where the work that a
 * bundle asks for is done.
 */
export async function readVaultFile(
  name: string,
  bytes: Buffer,
  password: Buffer | null,
  open: OpenBundle = async (...bundle) => openBundle(...bundle),
): Promise<VaultFile | FileRefusal> {
  if (bytes.length > FILE_MAX_BYTES) throw new RangeError("the file is too large for the vault");
  const text = isUtf8(bytes);
  const file: VaultFile = {
    ...{ name: cut(name), type: "file", size: bytes.length, text },
    ...{ cert: null, chain: null, sealed: null, privateKey: null, password: null },
  };
  let refusal: FileRefusal | null = null;
  if (text) {
    const content = bytes.toString();
    file.type = textType(name, content);
    if (file.type === "file") refusal = readPem(file, content, password);
  } else if (isPkcs12(bytes)) refusal = await readBundle(file, bytes, password, open);
  else {
    const cert = readCert(bytes);
    if (cert) {
      file.type = "der_cert";
      file.cert = infoOf(cert);
      file.chain = pemOf(cert.raw);
    } else if (isDerKey(bytes)) file.type = "der_key";
    // A PEM with a comment in an old encoding.
    else if (bytes.includes(KEY_MARK)) file.type = "pem_key";
  }
  if (refusal) return refusal;
  if (file.chain === null) file.sealed = Buffer.from(bytes);
  return file;
}

/** The private key a text holds (OpenSSH or PEM), and whether a passphrase locks it. */
export function privateKeyIn(text: string): { key: Buffer; locked: boolean } | null {
  const found = pemBlocks(text).blocks.find(({ label }) => isKey(label));
  if (!found) return null;
  const { label, block } = found;
  const key = Buffer.from(`${block.replaceAll("\r\n", "\n")}\n`);
  if (label === "ENCRYPTED PRIVATE KEY") return { key, locked: true };
  // The magic, then the name of the cipher that locks it.
  if (label === "OPENSSH PRIVATE KEY") {
    return { key, locked: !derOf(block).subarray(0, OPENSSH_OPEN.length).equals(OPENSSH_OPEN) };
  }
  return { key, locked: isOldLocked(block) };
}

/** The first certificate of a chain in DER, for a file that came so. */
export function derOfChain(chain: string): Buffer {
  const [own] = pemBlocks(chain).blocks;
  return own ? derOf(own.block) : Buffer.alloc(0);
}

const OPENSSH_OPEN = Buffer.from("openssh-key-v1\0\0\0\0\x04none", "latin1");
const isOldLocked = (block: string) => block.includes("Proc-Type: 4,ENCRYPTED");

// ---- texts ----

/** The configuration files known by what they say. They may hold certificates of their own, which are not the entry's. */
function textType(name: string, text: string): FileType {
  const says = (pattern: RegExp) => pattern.test(text);
  if (/\.ovpn$/i.test(name) || (says(/^\s*(?:tls-)?client\s*$/im) && says(/^\s*remote /m))) return "openvpn";
  if (says(/^\s*\[Interface\]\s*$/im) && says(/^\s*PrivateKey/m)) return "wireguard";
  if (says(/^\s*clusters:/m) && says(/^\s*users:/m)) return "kubeconfig";
  return "file";
}

/** What ends the marker of every private key in PEM. */
const KEY_MARK = "PRIVATE KEY-----";
const isKey = (label: string) => label.endsWith("PRIVATE KEY");
const count = (text: string, wanted: string) => text.split(wanted).length - 1;

interface PemBlock {
  label: string;
  /** As written, with its markers. */
  block: string;
}

/** What OpenSSL writes around the blocks, which nobody needs back: labels, and names that the certificates say. */
const AROUND =
  /^\s*(?:Bag Attributes.*|Key Attributes.*|localKeyID:.*|friendlyName:.*|subject=.*|issuer=.*|\d+ s:.*|i:.*)?$/;

/**
 * The blocks of a PEM text, and whether they are all it says: a block that
 * never ends, or that another opens inside of, is not read, and a
 * configuration may hold its certificates between its own lines.
 */
function pemBlocks(text: string): { blocks: PemBlock[]; whole: boolean } {
  const BEGIN = "-----BEGIN ";
  const blocks: PemBlock[] = [];
  // Never past the next block: a certificate that does not end must not take the key after it along.
  const pieces = text.split(BEGIN).slice(1);
  for (const piece of pieces) {
    const label = /^([^\r\n]*?)-----/.exec(piece)?.[1];
    if (label === undefined) continue;
    const end = `-----END ${label}-----`;
    const at = piece.indexOf(end);
    if (at >= 0) blocks.push({ label, block: BEGIN + piece.slice(0, at + end.length) });
  }
  // A marker damaged at either end leaves the other one alone.
  const around = blocks.reduce((left, { block }) => left.replace(block, () => ""), text);
  const whole =
    around.split(/\r?\n/).every((line) => AROUND.test(line)) &&
    blocks.length === pieces.length &&
    count(text, "-----END ") === blocks.length &&
    count(text.toUpperCase(), "PRIVATE KEY") === 2 * blocks.filter(({ label }) => isKey(label)).length;
  return { blocks, whole };
}

/** The bytes of a block. Headers inside it (`Proc-Type`) are skipped. */
const derOf = (block: string) =>
  Buffer.from(
    block
      .split(/\r?\n/)
      .filter((line) => !line.startsWith("-----") && !line.includes(":"))
      .join(""),
    "base64",
  );

const pemOf = (der: Buffer) =>
  `-----BEGIN CERTIFICATE-----\n${der.toString("base64").replace(/.{64}(?=.)/g, "$&\n")}\n-----END CERTIFICATE-----\n`;

function readPem(file: VaultFile, text: string, password: Buffer | null): FileRefusal | null {
  const { blocks, whole } = pemBlocks(text);
  const keys = blocks.filter(({ label }) => isKey(label));
  const certs = blocks
    .filter(({ label }) => label === "CERTIFICATE" || label === "X509 CERTIFICATE")
    .flatMap(({ block }) => readCert(derOf(block)) ?? []);
  const own = ownCert(certs);
  const holdsKey = text.includes(KEY_MARK);
  if (own) {
    file.type = holdsKey ? "pem_pair" : "pem_cert";
    file.cert = infoOf(own);
  } else if (holdsKey) file.type = "pem_key";
  else return null;
  const [key, ...others] = keys;
  if (key) {
    const opened = keyPassword(key, password);
    if (typeof opened === "string") return opened;
    file.password = opened;
  }
  // Split only what is put back whole: a second key, DH parameters or a block
  // that does not read, or lines of something else, keep the file as it is, sealed.
  const splits = whole && others.length === 0 && certs.length + keys.length === blocks.length;
  if (!own || !splits || (key && key.block.length >= SECRET_MAX_BYTES)) return null;
  // Written again from their bytes, so nothing but certificates is ever public.
  file.chain = [own, ...certs.filter((cert) => cert !== own)].map(({ raw }) => pemOf(raw)).join("");
  file.privateKey = key ? Buffer.from(`${key.block}\n`) : null;
  return null;
}

/** The password kept beside a locked key; null for one that is not locked. A PKCS#8 key says whether it is the right one, the older form is taken as typed. */
function keyPassword({ label, block }: PemBlock, password: Buffer | null): Buffer | FileRefusal | null {
  const pkcs8 = label === "ENCRYPTED PRIVATE KEY";
  if (!pkcs8 && !isOldLocked(block)) return null;
  if (!password) return "needs_password";
  if (pkcs8 && workWithinLimits(derOf(block))) {
    try {
      createPrivateKey({ key: block, passphrase: password });
    } catch (error) {
      // A cipher this build does not read: kept as typed.
      if (!/unsupported|unknown/i.test(wordsOf(error))) return "wrong_password";
    }
  }
  return Buffer.from(password);
}

const wordsOf = (error: unknown) => {
  const { code, message } = error as { code?: string; message?: string };
  return `${code ?? ""} ${message ?? ""}`;
};

// ---- bytes ----

/** What follows the header of a DER sequence. */
function inSequence(bytes: Buffer): Buffer {
  const length = bytes[1];
  if (bytes[0] !== 0x30 || length === undefined) return Buffer.alloc(0);
  return bytes.subarray(length <= 0x80 ? 2 : 2 + (length & 0x7f));
}
const startsWith = (bytes: Buffer, start: readonly number[]) => start.every((byte, i) => bytes[i] === byte);

/** `SEQUENCE { INTEGER 3, SEQUENCE ... }`: a PKCS#12 bundle, and never a certificate. */
const isPkcs12 = (bytes: Buffer) => startsWith(inSequence(bytes), [0x02, 0x01, 0x03, 0x30]);

/** The object identifiers 1.2.840.113549.1.5 and 1.2.840.113549.1.12.1: what locks a PKCS#8 key. */
const LOCKS = [
  [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x05],
  [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x0c, 0x01],
] as const;

/** By how each form starts: PKCS#1, PKCS#8 (both its versions), SEC1, and a locked PKCS#8 key. */
function isDerKey(bytes: Buffer): boolean {
  const inside = inSequence(bytes);
  const starts = [
    [0x02, 0x01, 0x00, 0x02],
    [0x02, 0x01, 0x00, 0x30],
    [0x02, 0x01, 0x01, 0x30],
    [0x02, 0x01, 0x01, 0x04],
  ];
  const algorithm = inSequence(inside);
  return (
    starts.some((start) => startsWith(inside, start)) ||
    (algorithm[0] === 0x06 && LOCKS.some((lock) => startsWith(algorithm.subarray(2), lock)))
  );
}

export interface BundleRequest {
  bytes: Uint8Array;
  password: Uint8Array;
}
/** The certificate of the bundle's key in DER, null in a form this build does not read. Or no answer: it took too long. */
export type OpenedBundle = "wrong_password" | "no_answer" | { cert: Uint8Array | null };
export type OpenBundle = (bytes: Buffer, password: Buffer) => Promise<OpenedBundle>;

/** May take as long as the bundle asks: `workWithinLimits` does not see the parts that are locked in others. */
export function openBundle(bytes: Buffer, password: Buffer): OpenedBundle {
  try {
    const { context } = createSecureContext({ pfx: bytes, passphrase: password } as never);
    // Node has always had it, its types have not.
    return { cert: (context as { getCertificate?: () => Buffer | null }).getCertificate?.() ?? null };
  } catch (error) {
    return /incorrect.password|mac verify|bad.decrypt/i.test(wordsOf(error)) ? "wrong_password" : { cert: null };
  }
}

/** Written in a form this build does not read, it is kept whole with the password as typed and no field. */
async function readBundle(
  file: VaultFile,
  bytes: Buffer,
  password: Buffer | null,
  open: OpenBundle,
): Promise<FileRefusal | null> {
  file.type = "pkcs12";
  if (workWithinLimits(bytes)) {
    // Some bundles have no password: nothing to ask then.
    const opened = await open(bytes, password ?? Buffer.alloc(0));
    if (opened === "wrong_password") return password === null ? "needs_password" : "wrong_password";
    // Nothing says then whether it has a password: the person may know.
    if (opened === "no_answer") {
      if (password === null) return "needs_password";
      file.password = password.length > 0 ? Buffer.from(password) : null;
      return null;
    }
    const cert = opened.cert && readCert(Buffer.from(opened.cert));
    if (cert) file.cert = infoOf(cert);
  }
  file.password = password?.length ? Buffer.from(password) : null;
  return null;
}

// ---- certificates ----

/** Null when the bytes are not one certificate and nothing else. */
function readCert(der: Buffer): X509Certificate | null {
  // It would read a PEM too.
  if (der[0] !== 0x30) return null;
  try {
    const cert = new X509Certificate(der);
    return cert.raw.equals(der) ? cert : null;
  } catch {
    return null;
  }
}

/** The entry's own among a chain: the first that issued none of the others. */
const ownCert = (certs: X509Certificate[]) =>
  certs.find((one) => !certs.some((other) => other !== one && other.issuer === one.subject)) ?? certs[0];

function infoOf(cert: X509Certificate): CertInfo {
  const pairs = cert.serialNumber.toLowerCase().match(/.{1,2}/g) ?? [];
  return {
    subject: nameOf(cert.subject),
    issuer: nameOf(cert.issuer),
    serial: cut(pairs.join(":")),
    fingerprint: cert.fingerprint256.toLowerCase(),
    validFrom: Date.parse(cert.validFrom),
    validUntil: Date.parse(cert.validTo),
  };
}

/** Node writes one part per line, the widest first. One line here, whatever the certificate says. */
const nameOf = (lines: string | undefined) =>
  cut(
    (lines ?? "")
      .split("\n")
      .filter((part) => part !== "")
      .reverse()
      .join(", ")
      .replace(/\p{Cc}/gu, " "),
  );
const cut = (text: string) => ([...text].length > FIELD_MAX ? [...text].slice(0, FIELD_MAX).join("") : text);

// ---- the work a file asks for ----

const ROUNDS_MAX = 1_000_000;
/** Of all its parts: a bundle may lock each on its own. */
const ALL_ROUNDS_MAX = 4_000_000;
const SCRYPT_MEMORY_MAX = 2 ** 30;

/**
 * Whether opening it is work a person waits for: a hostile file could ask for
 * hours, or for more memory than there is. Each way to make a key from a
 * password writes its salt, then its numbers: the rounds of PBKDF2, of PBES1,
 * of a PKCS#12 bundle and of its seal, or scrypt's N, r and p.
 */
export function workWithinLimits(der: Buffer): boolean {
  let rounds = 0;
  const within = (numbers: number[]): boolean => {
    const [first = 0, blocks, lanes] = numbers;
    if (blocks !== undefined && lanes !== undefined) {
      return lanes <= 16 && first * blocks * 128 <= SCRYPT_MEMORY_MAX;
    }
    rounds += first;
    return first <= ROUNDS_MAX && rounds <= ALL_ROUNDS_MAX;
  };
  const visit = (bytes: Buffer, depth: number): boolean => {
    const parts = depth > 24 ? null : partsOf(bytes);
    if (!parts) return false;
    for (const [i, { tag, value }] of parts.entries()) {
      // Also written in pieces, which no bundle does but one that hides its numbers.
      if ((tag & ~CONSTRUCTED) === OCTETS) {
        const after = parts.slice(i + 1);
        const end = after.findIndex((part) => part.tag !== INTEGER);
        const numbers = (end < 0 ? after : after.slice(0, end)).map((part) => numberOf(part.value));
        if (numbers.length > 0 && !within(numbers)) return false;
        // A bundle keeps its parts in there. Other bytes only look like some by chance.
        if (value[0] === 0x30 && partsOf(value) && !visit(value, depth + 1)) return false;
      } else if (tag & CONSTRUCTED && !visit(value, depth + 1)) return false;
    }
    return true;
  };
  return visit(der, 0);
}

const INTEGER = 0x02;
const OCTETS = 0x04;
const CONSTRUCTED = 0x20;

/** More than any limit when it is negative or long. */
const numberOf = (value: Buffer) =>
  value.length === 0 || value.length > 6 || (value[0] as number) >= 0x80
    ? Number.POSITIVE_INFINITY
    : value.readUIntBE(0, value.length);

/** The values one after the other, or null when the bytes are not that: DER writes every length. */
function partsOf(bytes: Buffer): { tag: number; value: Buffer }[] | null {
  const parts: { tag: number; value: Buffer }[] = [];
  let at = 0;
  while (at < bytes.length) {
    const tag = bytes[at] as number;
    const short = bytes[at + 1];
    if (short === undefined || (tag & 0x1f) === 0x1f || short === 0x80 || short > 0x84) return null;
    const long = short > 0x80 ? short & 0x7f : 0;
    if (at + 2 + long > bytes.length) return null;
    const length = long === 0 ? short : bytes.readUIntBE(at + 2, long);
    const start = at + 2 + long;
    if (start + length > bytes.length) return null;
    parts.push({ tag, value: bytes.subarray(start, start + length) });
    at = start + length;
  }
  return parts;
}
