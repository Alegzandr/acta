/**
 * An image as a model receives it (ADR 0012, 10): as it is when it is small
 * enough, else made smaller. Only PNG and JPEG can be: a WebP or a GIF goes as
 * it is, and the model's own service makes it smaller.
 */
import jpeg from "jpeg-js";
import { describe, jpegFrame } from "../files.ts";
import { decodePng, encodePng, type Raster } from "./png.ts";

export interface ModelImage {
  data: Uint8Array;
  mediaType: string;
  width: number;
  height: number;
}

/** Those a model takes. */
const TAKEN = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const SMALL_BYTES = 1_500_000;
/** Under what the service accepts, once in base64. */
const MOST_BYTES = 3_500_000;
/** For the pixels of one image, and for its decoder. */
const MOST_PIXELS = 32_000_000;
const DECODER_MB = 512;

export function imageForModel(bytes: Buffer, side: number): ModelImage | null {
  const { mediaType, pixels } = describe(bytes);
  if (!pixels || !TAKEN.includes(mediaType)) return null;
  const asIs = { data: bytes, mediaType, ...pixels };
  const fits = Math.max(pixels.width, pixels.height) <= side;
  if (fits && bytes.length <= SMALL_BYTES) return asIs;
  if (pixels.width * pixels.height <= MOST_PIXELS) {
    try {
      const image =
        mediaType === "image/jpeg" ? decodeJpeg(bytes) : mediaType === "image/png" ? decodePng(bytes) : null;
      if (image) return encode(shrink(image, side), mediaType === "image/jpeg");
    } catch {
      // Damaged, or more memory than allowed.
      return null;
    }
  }
  return bytes.length <= MOST_BYTES ? asIs : null;
}

function encode(image: Raster, photo: boolean): ModelImage {
  const { width, height } = image;
  if (!photo) {
    const { png, opaque } = encodePng(image);
    // An opaque one that stays large is a photo saved as PNG.
    if (!opaque || png.length <= SMALL_BYTES) return { data: png, mediaType: "image/png", width, height };
  }
  return { data: jpeg.encode(image, 85).data, mediaType: "image/jpeg", width, height };
}

function decodeJpeg(bytes: Buffer): Raster {
  const { width, height, data } = jpeg.decode(bytes, {
    useTArray: true,
    maxResolutionInMP: MOST_PIXELS / 1_000_000,
    maxMemoryUsageInMB: DECODER_MB,
  });
  const image = { width, height, data: Buffer.from(data.buffer, data.byteOffset, data.length) };
  return turn(image, jpegFrame(bytes)?.orientation ?? 1);
}

/** Puts a photo upright, as its EXIF orientation says. */
function turn({ width, height, data }: Raster, orientation: number): Raster {
  if (orientation <= 1) return { width, height, data };
  const swapped = orientation >= 5;
  const flipX = [2, 3, 7, 8].includes(orientation);
  const flipY = [3, 4, 6, 7].includes(orientation);
  const [w, h] = swapped ? [height, width] : [width, height];
  const out = Buffer.alloc(data.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [u, v] = swapped ? [y, x] : [x, y];
      const from = ((flipY ? height - 1 - v : v) * width + (flipX ? width - 1 - u : u)) * 4;
      data.copy(out, (y * w + x) * 4, from, from + 4);
    }
  }
  return { width: w, height: h, data: out };
}

/** Each new pixel is the mean of those it covers. */
function shrink(image: Raster, side: number): Raster {
  const ratio = side / Math.max(image.width, image.height);
  if (ratio >= 1) return image;
  const [width, height] = [image.width, image.height].map((n) => Math.max(1, Math.round(n * ratio))) as [
    number,
    number,
  ];
  const data = Buffer.alloc(width * height * 4);
  const span = (i: number, of: number, from: number): [number, number] => {
    const start = Math.floor((i * from) / of);
    return [start, Math.max(start + 1, Math.floor(((i + 1) * from) / of))];
  };
  for (let y = 0; y < height; y++) {
    const [top, bottom] = span(y, height, image.height);
    for (let x = 0; x < width; x++) {
      const [left, right] = span(x, width, image.width);
      let [r, g, b, alpha] = [0, 0, 0, 0];
      for (let v = top; v < bottom; v++) {
        for (let u = left; u < right; u++) {
          const at = (v * image.width + u) * 4;
          // What is transparent gives no colour.
          const a = image.data[at + 3] ?? 0;
          r += (image.data[at] ?? 0) * a;
          g += (image.data[at + 1] ?? 0) * a;
          b += (image.data[at + 2] ?? 0) * a;
          alpha += a;
        }
      }
      const count = (bottom - top) * (right - left);
      const mean = (sum: number) => (alpha > 0 ? Math.round(sum / alpha) : 0);
      data.set([mean(r), mean(g), mean(b), Math.round(alpha / count)], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}
