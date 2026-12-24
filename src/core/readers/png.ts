/** PNG pixels, for what Node has no codec for: made smaller, then written again. */
import { crc32, deflateSync, inflateSync } from "node:zlib";

export interface Raster {
  width: number;
  height: number;
  /** Four bytes a pixel: red, green, blue, alpha. */
  data: Buffer;
}

const SIGNATURE = Buffer.from("\x89PNG\r\n\x1a\n", "latin1");
/** Samples a pixel, by colour type. */
const SAMPLES: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function* chunks(png: Buffer): Generator<[type: string, data: Buffer]> {
  for (let at = 8; at + 12 <= png.length; ) {
    const size = png.readUInt32BE(at);
    yield [png.toString("latin1", at + 4, at + 8), png.subarray(at + 8, at + 8 + size)];
    at += 12 + size;
  }
}

/** Null for one that is interlaced or damaged. */
export function decodePng(png: Buffer): Raster | null {
  const parts = [...chunks(png)];
  const find = (type: string) => parts.find(([t]) => t === type)?.[1];
  const header = find("IHDR");
  const samples = header && SAMPLES[header.readUInt8(9)];
  if (!header || !samples || header.readUInt8(12) !== 0) return null;
  const [width, height, depth, type] = [
    header.readUInt32BE(0),
    header.readUInt32BE(4),
    header.readUInt8(8),
    header.readUInt8(9),
  ];
  const stride = Math.ceil((width * samples * depth) / 8);
  const size = (stride + 1) * height;
  const raw = inflateSync(Buffer.concat(parts.filter(([t]) => t === "IDAT").map(([, d]) => d)), {
    maxOutputLength: size,
  });
  if (raw.length !== size) return null;
  unfilter(raw, stride, height, Math.max(1, (samples * depth) / 8));

  const palette = find("PLTE");
  const transparent = find("tRNS");
  const data = Buffer.alloc(width * height * 4, 255);
  const scale = depth < 8 && type === 0 ? 255 / (2 ** depth - 1) : 1;
  /** The bits of a sample; of 16, the high eight. */
  const sample = (row: number, i: number) => {
    if (depth === 8) return raw[row + i] ?? 0;
    if (depth === 16) return raw[row + i * 2] ?? 0;
    const bit = i * depth;
    return ((raw[row + (bit >> 3)] ?? 0) >> (8 - depth - (bit & 7))) & (2 ** depth - 1);
  };
  const clear =
    transparent && type !== 3
      ? Array.from({ length: samples }, (_, i) =>
          depth === 16 ? transparent.readUInt8(i * 2) : transparent.readUInt16BE(i * 2),
        )
      : null;
  for (let y = 0; y < height; y++) {
    const row = y * (stride + 1) + 1;
    for (let x = 0; x < width; x++) {
      const to = (y * width + x) * 4;
      const at = x * samples;
      const first = sample(row, at);
      if (type === 3) {
        palette?.copy(data, to, first * 3, first * 3 + 3);
        data[to + 3] = transparent?.[first] ?? 255;
        continue;
      }
      const colour = type === 2 || type === 6;
      for (let c = 0; c < 3; c++) data[to + c] = Math.round((colour ? sample(row, at + c) : first) * scale);
      if (type >= 4) data[to + 3] = sample(row, at + samples - 1);
      else if (clear?.every((value, c) => value === sample(row, at + c))) data[to + 3] = 0;
    }
  }
  return { width, height, data };
}

/** Undoes the filter of each row, in place. */
function unfilter(raw: Buffer, stride: number, height: number, pixel: number): void {
  for (let y = 0; y < height; y++) {
    const row = y * (stride + 1) + 1;
    const filter = raw[row - 1];
    if (filter === 0) continue;
    for (let i = 0; i < stride; i++) {
      const left = i >= pixel ? (raw[row + i - pixel] ?? 0) : 0;
      const up = y > 0 ? (raw[row + i - stride - 1] ?? 0) : 0;
      const corner = y > 0 && i >= pixel ? (raw[row + i - pixel - stride - 1] ?? 0) : 0;
      const guess = filter === 1 ? left : filter === 2 ? up : filter === 3 ? (left + up) >> 1 : paeth(left, up, corner);
      raw[row + i] = ((raw[row + i] ?? 0) + guess) & 255;
    }
  }
}

function paeth(left: number, up: number, corner: number): number {
  const guess = left + up - corner;
  const [a, b, c] = [Math.abs(guess - left), Math.abs(guess - up), Math.abs(guess - corner)];
  return a <= b && a <= c ? left : b <= c ? up : corner;
}

const isOpaque = ({ data }: Raster) => {
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return false;
  return true;
};

export function encodePng(image: Raster): { png: Buffer; opaque: boolean } {
  const { width, height, data } = image;
  const opaque = isOpaque(image);
  const pixel = opaque ? 3 : 4;
  const stride = width * pixel;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (stride + 1);
    // "Sub", the difference with the pixel on the left: simple, and good on screenshots.
    raw[row] = 1;
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < pixel; c++) {
        const at = (y * width + x) * 4 + c;
        raw[row + 1 + x * pixel + c] = (data[at] ?? 0) - (x > 0 ? (data[at - 4] ?? 0) : 0);
      }
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, opaque ? 2 : 6], 8);
  const chunk = (type: string, body: Buffer) => {
    const named = Buffer.concat([Buffer.from(type, "latin1"), body]);
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(body.length);
    sum.writeUInt32BE(crc32(named));
    return Buffer.concat([size, named, sum]);
  };
  const png = Buffer.concat([
    SIGNATURE,
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return { png, opaque };
}
