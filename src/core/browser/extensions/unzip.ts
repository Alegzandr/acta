/**
 * Reads a ZIP archive in memory. It comes from the internet or from a file that
 * someone sent: whatever is odd in it refuses the whole of it, and no name in it
 * can lead outside the folder it is written to, on any system.
 */
import { crc32, inflateRawSync } from "node:zlib";

const FILES_MAX = 10_000;
/** Of all its files once unpacked. */
export const UNPACKED_MAX = 200 * 1024 * 1024;
const NAME_MAX = 240;

const END = 0x06054b50;
const LISTED = 0x02014b50;
const LOCAL = 0x04034b50;
const SYMLINK = 0o120000;

export class BadArchive extends Error {}
const bad = (why: string) => new BadArchive(why);

/** What Windows keeps for itself, in any case and with any extension. */
const DEVICE = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i;

/** A relative path with `/`, that every system writes where it says. */
export function isPlainPath(name: string): boolean {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: those are what it refuses
  if (!name || name.length > NAME_MAX || /[\u0000-\u001f<>:"|?*\\]/.test(name)) return false;
  return name.split("/").every((part) => part !== "" && !/^\.{1,2}$|[. ]$/.test(part) && !DEVICE.test(part));
}

/** Its files by path. Folders are left out: a file's path names them. */
export function unzip(archive: Buffer, max = UNPACKED_MAX): Map<string, Buffer> {
  try {
    return read(archive, max);
  } catch (error) {
    if (error instanceof BadArchive) throw error;
    // A length that goes past the end, or a stream that does not inflate.
    throw bad("damaged");
  }
}

function read(archive: Buffer, max: number): Map<string, Buffer> {
  const end = archive.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  if (end < 0 || archive.readUInt32LE(end) !== END) throw bad("not an archive");
  const count = archive.readUInt16LE(end + 10);
  if (count > FILES_MAX) throw bad("too many files");
  let at = archive.readUInt32LE(end + 16);
  let left = max;
  const files = new Map<string, Buffer>();
  const seen = new Set<string>();
  for (let i = 0; i < count; i++) {
    if (archive.readUInt32LE(at) !== LISTED) throw bad("damaged");
    const flags = archive.readUInt16LE(at + 8);
    const method = archive.readUInt16LE(at + 10);
    const crc = archive.readUInt32LE(at + 16);
    const packed = archive.readUInt32LE(at + 20);
    const size = archive.readUInt32LE(at + 24);
    const [nameLength, extra, comment] = [28, 30, 32].map((o) => archive.readUInt16LE(at + o)) as [
      number,
      number,
      number,
    ];
    const mode = archive.readUInt32LE(at + 38) >>> 16;
    const local = archive.readUInt32LE(at + 42);
    const name = archive.toString("utf8", at + 46, at + 46 + nameLength);
    at += 46 + nameLength + extra + comment;
    if (name.endsWith("/") && size === 0) continue;
    if (flags & 1) throw bad("encrypted");
    if ((mode & 0o170000) === SYMLINK || !isPlainPath(name)) throw bad("a name that is not a plain path");
    // Two names that a system without capitals takes for one.
    const folded = name.normalize("NFC").toLowerCase();
    if (seen.has(folded)) throw bad("the same name twice");
    seen.add(folded);
    left -= size;
    if (left < 0) throw bad("too large");
    if (archive.readUInt32LE(local) !== LOCAL) throw bad("damaged");
    const start = local + 30 + archive.readUInt16LE(local + 26) + archive.readUInt16LE(local + 28);
    if (start + packed > archive.length) throw bad("damaged");
    const body = archive.subarray(start, start + packed);
    if (method !== 0 && method !== 8) throw bad("an unknown compression");
    // What it says of its size is the most it may take.
    const content = method === 0 ? Buffer.from(body) : inflateRawSync(body, { maxOutputLength: Math.max(size, 1) });
    if (content.length !== size || crc32(content) !== crc) throw bad("damaged");
    files.set(name, content);
  }
  return files;
}
