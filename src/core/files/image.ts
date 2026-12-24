/** What an image says of itself in its first bytes: one too large to decode is refused before it is. */

export interface ImageHeader {
  type: "image/png" | "image/jpeg" | "image/gif" | "image/webp" | "image/bmp";
  width: number;
  height: number;
}

/** Null when it is not one of the five formats shown; "more" when its size stands further. */
export function imageHeader(head: Buffer): ImageHeader | "more" | null {
  const ascii = (from: number, to: number) => head.toString("latin1", from, to);
  const found = (type: ImageHeader["type"], width: number, height: number): ImageHeader | null =>
    width > 0 && height > 0 ? { type, width, height } : null;
  if (head.length < 26) return null;
  if (ascii(0, 8) === "\x89PNG\r\n\x1a\n") {
    return ascii(12, 16) === "IHDR" ? found("image/png", head.readUInt32BE(16), head.readUInt32BE(20)) : null;
  }
  if (/^GIF8[79]a/.test(ascii(0, 6))) return found("image/gif", head.readUInt16LE(6), head.readUInt16LE(8));
  if (ascii(0, 2) === "BM" && head.readUInt32LE(14) >= 40) {
    // A height below zero: the first row comes first.
    return found("image/bmp", head.readInt32LE(18), Math.abs(head.readInt32LE(22)));
  }
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return webp(head, ascii(12, 16), found);
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return jpeg(head, found);
  return null;
}

type Found = (type: ImageHeader["type"], width: number, height: number) => ImageHeader | null;

function webp(head: Buffer, chunk: string, found: Found): ImageHeader | null {
  if (head.length < 30) return null;
  if (chunk === "VP8X") return found("image/webp", head.readUIntLE(24, 3) + 1, head.readUIntLE(27, 3) + 1);
  if (chunk === "VP8 ") return found("image/webp", head.readUInt16LE(26) & 0x3fff, head.readUInt16LE(28) & 0x3fff);
  if (chunk !== "VP8L") return null;
  const bits = head.readUInt32LE(21);
  return found("image/webp", (bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
}

/** Segment by segment to the one that holds the size. */
function jpeg(head: Buffer, found: Found): ImageHeader | "more" | null {
  let at = 2;
  while (at + 9 <= head.length) {
    if (head[at] !== 0xff) return null;
    const marker = head[at + 1] ?? 0;
    if (marker === 0xff) at++;
    else if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return found("image/jpeg", head.readUInt16BE(at + 7), head.readUInt16BE(at + 5));
    } else if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) at += 2;
    else at += 2 + head.readUInt16BE(at + 2);
  }
  return "more";
}
