/** Packages of made-up extensions, as their author and the store would sign them. */
import { createHash, generateKeyPairSync, type KeyObject, sign } from "node:crypto";

export const manifestOf = (more: object = {}): string =>
  JSON.stringify({ manifest_version: 3, name: "Level for tests", version: "1.0", ...more });

const varint = (n: number): number[] => (n < 0x80 ? [n] : [(n & 0x7f) | 0x80, ...varint(n >>> 7)]);
const field = (n: number, value: Buffer) =>
  Buffer.concat([Buffer.from([...varint((n << 3) | 2), ...varint(value.length)]), value]);
const size = (n: number) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(n);
  return bytes;
};

export interface Author {
  privateKey: KeyObject;
  publicKey: KeyObject;
}
export const newAuthor = (): Author => generateKeyPairSync("rsa", { modulusLength: 2048 });

type Options = { author?: Author; id?: Buffer; sign?: (data: Buffer) => Buffer };

export function crx(zip: Buffer, options: Options = {}): { file: Buffer; id: string } {
  const { privateKey, publicKey } = options.author ?? newAuthor();
  const key = publicKey.export({ type: "spki", format: "der" });
  const id = options.id ?? createHash("sha256").update(key).digest().subarray(0, 16);
  const data = field(1, id);
  const signed = Buffer.concat([Buffer.from("CRX3 SignedData\0", "latin1"), size(data.length), data, zip]);
  const proof = options.sign?.(signed) ?? sign("sha256", signed, privateKey);
  const header = Buffer.concat([field(2, Buffer.concat([field(1, key), field(2, proof)])), field(10_000, data)]);
  const letters = [...id.toString("hex")].map((digit) => String.fromCharCode(97 + Number.parseInt(digit, 16)));
  return {
    file: Buffer.concat([Buffer.from("Cr24"), size(3), size(header.length), header, zip]),
    id: letters.join(""),
  };
}
