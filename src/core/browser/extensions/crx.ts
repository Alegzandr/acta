/**
 * A package of the Chrome Web Store (CRX3): a header with who signed it, then a
 * ZIP archive. The id of an extension is the start of the hash of its author's
 * key: a package whose signature holds for that key is that extension, whoever
 * brought it here.
 */
import { createHash, createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { BadArchive } from "./unzip.ts";

const MAGIC = "Cr24";
const SIGNED = Buffer.from("CRX3 SignedData\0", "latin1");
const HEADER_MAX = 1024 * 1024;

export interface Crx {
  id: string;
  /** The author's public key, as `key` in a manifest has it. */
  key: string;
  zip: Buffer;
}

export const isExtensionId = (text: string): boolean => /^[a-p]{32}$/.test(text);

/** Chrome writes the 16 first bytes of the hash with the letters a to p. */
export const idOfKey = (key: Buffer): string => letters(createHash("sha256").update(key).digest().subarray(0, 16));
const letters = (bytes: Buffer) =>
  [...bytes.toString("hex")].map((digit) => String.fromCharCode(97 + Number.parseInt(digit, 16))).join("");

/** For an extension that has none: its id then stays the same from one version to the next. */
export const newKey = (): string =>
  generateKeyPairSync("rsa", { modulusLength: 2048 })
    .publicKey.export({ type: "spki", format: "der" })
    .toString("base64");

export const isCrx = (file: Buffer): boolean => file.subarray(0, 4).toString("latin1") === MAGIC;

/** Throws `BadArchive` when it is not what its author signed. */
export function readCrx(file: Buffer): Crx {
  try {
    return read(file);
  } catch (error) {
    if (error instanceof BadArchive) throw error;
    throw new BadArchive("damaged");
  }
}

function read(file: Buffer): Crx {
  if (!isCrx(file) || file.readUInt32LE(4) !== 3) throw new BadArchive("not a CRX3 package");
  const length = file.readUInt32LE(8);
  if (length > HEADER_MAX || 12 + length > file.length) throw new BadArchive("damaged");
  const header = fields(file.subarray(12, 12 + length));
  const zip = file.subarray(12 + length);
  const data = header.find(({ n }) => n === 10_000)?.value;
  const wanted = data && fields(data).find(({ n }) => n === 1)?.value;
  if (!data || wanted?.length !== 16) throw new BadArchive("no signature");
  const size = Buffer.alloc(4);
  size.writeUInt32LE(data.length);
  const signed = Buffer.concat([SIGNED, size, data, zip]);
  let author: Buffer | null = null;
  // 2: RSA, 3: ECDSA. The store adds a proof of its own: each of them must hold.
  for (const { n, value } of header) {
    if (n !== 2 && n !== 3) continue;
    const proof = fields(value);
    const key = proof.find((field) => field.n === 1)?.value;
    const signature = proof.find((field) => field.n === 2)?.value;
    if (!key || !signature) throw new BadArchive("no signature");
    const publicKey = createPublicKey({ key, format: "der", type: "spki" });
    if (publicKey.asymmetricKeyType !== (n === 2 ? "rsa" : "ec") || !verify("sha256", signed, publicKey, signature)) {
      throw new BadArchive("a signature that does not hold");
    }
    if (createHash("sha256").update(key).digest().subarray(0, 16).equals(wanted)) author = key;
  }
  if (!author) throw new BadArchive("not signed by its author");
  return { id: letters(wanted), key: author.toString("base64"), zip };
}

/** The fields of a protobuf message that hold bytes: the header has no others. */
function fields(message: Buffer): { n: number; value: Buffer }[] {
  const found: { n: number; value: Buffer }[] = [];
  let at = 0;
  const varint = () => {
    let value = 0;
    for (let shift = 0; ; shift += 7) {
      const byte = message[at++];
      if (byte === undefined || shift > 28) throw new BadArchive("damaged");
      value += (byte & 0x7f) * 2 ** shift;
      if (byte < 0x80) return value;
    }
  };
  while (at < message.length) {
    const tag = varint();
    if ((tag & 7) !== 2) throw new BadArchive("damaged");
    const length = varint();
    if (at + length > message.length) throw new BadArchive("damaged");
    found.push({ n: tag >>> 3, value: message.subarray(at, at + length) });
    at += length;
  }
  return found;
}
