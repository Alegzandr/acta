/** Small images of attached pictures: drawn once by the page, kept encrypted with the file. */
import { useEffect, useState } from "react";
import type { Attachment } from "../../core/model.ts";
import { call } from "../data.ts";

const SIDE = 256;
const KEPT = 200;

export const blobOf = (bytes: Uint8Array, type = "") => new Blob([bytes as Uint8Array<ArrayBuffer>], { type });

/** One at a time: a decoded photo takes a hundred megabytes. */
let last: Promise<unknown> = Promise.resolve();

/** A PNG of at most 256 pixels a side, the first frame of a GIF. Null when it cannot be read. */
function draw(source: () => Promise<Blob | null>): Promise<Blob | null> {
  const drawn = last.then(async () => {
    const blob = await source();
    if (!blob) return null;
    const whole = await createImageBitmap(blob);
    const scale = Math.min(1, SIDE / Math.max(whole.width, whole.height));
    const size = (side: number) => Math.max(1, Math.round(side * scale));
    const canvas = new OffscreenCanvas(size(whole.width), size(whole.height));
    const context = canvas.getContext("2d");
    if (context) context.imageSmoothingQuality = "high";
    context?.drawImage(whole, 0, 0, canvas.width, canvas.height);
    whole.close();
    return await canvas.convertToBlob({ type: "image/png" });
  });
  const safe = drawn.catch(() => null);
  last = safe;
  return safe;
}

async function load({ id, hash, mediaType }: Attachment): Promise<Blob | null> {
  const kept = await call("files.thumbnail", { hash });
  if ("ok" in kept && kept.ok) return blobOf(kept.ok, "image/png");
  const drawn = await draw(async () => {
    const whole = await call("files.content", { id });
    return "ok" in whole ? blobOf(whole.ok, mediaType) : null;
  });
  if (drawn) void call("files.setThumbnail", { hash, png: new Uint8Array(await drawn.arrayBuffer()) });
  return drawn;
}

/** Addresses of the small images, the latest used last. */
const kept = new Map<string, Promise<string | null>>();

function addressOf(file: Attachment): Promise<string | null> {
  const address = kept.get(file.hash) ?? load(file).then((blob) => blob && URL.createObjectURL(blob));
  kept.delete(file.hash);
  kept.set(file.hash, address);
  const [oldest] = kept;
  if (kept.size > KEPT && oldest) {
    kept.delete(oldest[0]);
    void oldest[1].then((url) => url && URL.revokeObjectURL(url));
  }
  return address;
}

export function useThumbnail(file: Attachment): string | null {
  const [shown, setShown] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the hash stands for the picture
  useEffect(() => {
    let gone = false;
    void addressOf(file).then((url) => !gone && setShown(url));
    return () => {
      gone = true;
    };
  }, [file.hash]);
  return shown;
}

/** The same for a picture that has no record yet. */
export function useDraftThumbnail(source: Blob): string | null {
  const [shown, setShown] = useState<string | null>(null);
  useEffect(() => {
    let url: string | null = null;
    let gone = false;
    void draw(async () => (gone ? null : source)).then((blob) => {
      if (gone || !blob) return;
      url = URL.createObjectURL(blob);
      setShown(url);
    });
    return () => {
      gone = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [source]);
  return shown;
}
