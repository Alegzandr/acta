/**
 * What a file is, from its bytes and never from its name (ADR 0012): the
 * images Acta shows and their size in pixels, PDF, text, or anything else.
 */
import type { FileKind } from "./model.ts";

const SNIFF_BYTES = 8 * 1024;
const NAME_MAX = 255;
/** The largest side of an image Acta shows: a larger one is kept as an ordinary file. */
const MAX_SIDE = 16_384;

export interface Pixels {
  width: number;
  height: number;
}

const ascii = (bytes: Buffer, at: number, length: number) => bytes.toString("latin1", at, at + length);

/** Media type, first bytes, and where the size is. */
const IMAGES: readonly [type: string, is: (b: Buffer) => boolean, size: (b: Buffer) => Pixels | null][] = [
  [
    "image/png",
    (b) => ascii(b, 0, 8) === "\x89PNG\r\n\x1a\n",
    (b) => (ascii(b, 12, 4) === "IHDR" ? { width: b.readUInt32BE(16), height: b.readUInt32BE(20) } : null),
  ],
  ["image/jpeg", (b) => ascii(b, 0, 3) === "\xff\xd8\xff", jpegSize],
  [
    "image/gif",
    (b) => /^GIF8[79]a$/.test(ascii(b, 0, 6)),
    (b) => ({ width: b.readUInt16LE(6), height: b.readUInt16LE(8) }),
  ],
  ["image/webp", (b) => ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP", webpSize],
  [
    "image/bmp",
    (b) => ascii(b, 0, 2) === "BM",
    (b) =>
      b.readUInt32LE(14) === 12
        ? { width: b.readUInt16LE(18), height: b.readUInt16LE(20) }
        : { width: b.readInt32LE(18), height: Math.abs(b.readInt32LE(22)) },
  ],
];

function webpSize(b: Buffer): Pixels | null {
  switch (ascii(b, 12, 4)) {
    case "VP8 ":
      return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    case "VP8L": {
      const bits = b.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    case "VP8X":
      return { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 };
    default:
      return null;
  }
}

/** The size as people see it: a photo taken upright says so in its EXIF orientation. */
function jpegSize(b: Buffer): Pixels | null {
  const frame = jpegFrame(b);
  if (!frame || frame.orientation < 5) return frame && { width: frame.width, height: frame.height };
  return { width: frame.height, height: frame.width };
}

/** The size as stored, and how to turn the picture: 1 as it is, 5 to 8 swap its sides. */
export function jpegFrame(b: Buffer): (Pixels & { orientation: number }) | null {
  let orientation = 1;
  for (let at = 2; ; ) {
    if (b.readUInt8(at) !== 0xff) return null;
    const marker = b.readUInt8(at + 1);
    // Fill bytes, then markers without a length.
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      at += 2;
      continue;
    }
    const length = b.readUInt16BE(at + 2);
    if (marker === 0xe1 && ascii(b, at + 4, 6) === "Exif\0\0")
      orientation = exifOrientation(b.subarray(at + 10, at + 2 + length));
    const isFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isFrame) {
      return { width: b.readUInt16BE(at + 7), height: b.readUInt16BE(at + 5), orientation };
    }
    if (marker === 0xd9 || marker === 0xda || length < 2) return null;
    at += 2 + length;
  }
}

/** Tag 0x112 of the first directory. */
function exifOrientation(tiff: Buffer): number {
  try {
    const little = ascii(tiff, 0, 2) === "II";
    const u16 = (at: number) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
    const directory = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
    for (let i = 0; i < u16(directory); i++) {
      const at = directory + 2 + i * 12;
      if (u16(at) === 0x112) return u16(at + 8) <= 8 ? u16(at + 8) : 1;
    }
  } catch {
    // Damaged metadata: the picture itself may be fine.
  }
  return 1;
}

/** Valid UTF-8 without a NUL in its first bytes; a character cut by the end of the sample is fine. */
export function isTextLike(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, SNIFF_BYTES);
  if (head.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(head, { stream: true });
    return true;
  } catch {
    return false;
  }
}

/** Media type of a content, and its size when it is an image Acta can show. */
export function describe(content: Uint8Array): { mediaType: string; pixels: Pixels | null } {
  const bytes = Buffer.from(content.buffer, content.byteOffset, content.length);
  const image = IMAGES.find(([, is]) => is(bytes));
  if (image) {
    try {
      const pixels = image[2](bytes);
      const fits = (side: number) => side > 0 && side <= MAX_SIDE;
      if (pixels && fits(pixels.width) && fits(pixels.height)) return { mediaType: image[0], pixels };
    } catch {
      // Cut short: not an image after all.
    }
  }
  if (ascii(bytes, 0, 5) === "%PDF-") return { mediaType: "application/pdf", pixels: null };
  return { mediaType: isTextLike(bytes) ? "text/plain" : "application/octet-stream", pixels: null };
}

export function kindOf(mediaType: string): FileKind {
  if (IMAGES.some(([type]) => type === mediaType)) return "image";
  if (mediaType === "application/pdf") return "pdf";
  return mediaType.startsWith("text/") ? "text" : "other";
}

/** A name fit to show and to save: one line, at most 255 characters, its extension kept. */
export function cleanName(name: string): string {
  const flat = [...name.replace(/\p{Cc}/gu, " ").trim()];
  if (flat.length === 0) return "file";
  if (flat.length <= NAME_MAX) return flat.join("");
  const dot = flat.lastIndexOf(".");
  const extension = dot >= 0 && flat.length - dot > 1 && flat.length - dot <= 17 ? flat.slice(dot) : [];
  return [...flat.slice(0, NAME_MAX - extension.length - 1), "…", ...extension].join("");
}
