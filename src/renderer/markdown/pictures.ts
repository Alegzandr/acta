/**
 * Loads the attached images of drawn texts: each when it comes near the window,
 * one at a time, no larger than it shows. Its place is there before (render.ts).
 */
import type { Attachment } from "../../core/model.ts";
import type { Translate } from "../../shared/i18n/index.ts";
import { icon } from "./icons.ts";

/** The widest column and the tallest picture (markdown.css), on a screen with two pixels for one. */
const ROOM = { width: 1600, height: 960 };
/** The last ones shown, compressed: a text drawn again shows them at once. */
const KEPT = 8;
const NEAR = "600px";

const kept = new Map<string, Promise<Blob | null>>();
const waiting = new WeakMap<Element, { file: Attachment; t: Translate }>();
let near: IntersectionObserver | null = null;

function loaded(file: Attachment): Promise<Blob | null> {
  const picture =
    kept.get(file.hash) ??
    import("../attach/images.ts").then(({ pictureOf }) => pictureOf(file, ROOM)).catch(() => null);
  kept.delete(file.hash);
  kept.set(file.hash, picture);
  const [oldest] = kept.keys();
  if (kept.size > KEPT && oldest !== undefined) kept.delete(oldest);
  return picture;
}

async function show(picture: HTMLElement): Promise<void> {
  const asked = waiting.get(picture);
  const image = picture.querySelector("img");
  if (!asked || !image) return;
  const failed = () => {
    kept.delete(asked.file.hash);
    picture.className = "md-image";
    picture.dataset.tip = asked.t("md.image_undecodable");
    picture.replaceChildren(icon("imageOff"), image.alt);
  };
  const blob = await loaded(asked.file);
  if (!blob) return failed();
  const url = URL.createObjectURL(blob);
  image.onload = () => URL.revokeObjectURL(url);
  image.onerror = () => {
    URL.revokeObjectURL(url);
    failed();
  };
  image.src = url;
}

/** Has the pictures in `root` load when they are near. */
export function loadPictures(root: Element, files: ReadonlyMap<number, Attachment | null>, t: Translate): void {
  for (const picture of root.querySelectorAll<HTMLElement>(".md-picture")) {
    const file = files.get(Number(picture.dataset.picture));
    if (!file || waiting.has(picture)) continue;
    waiting.set(picture, { file, t });
    near ??= new IntersectionObserver(
      (seen, observer) => {
        for (const { isIntersecting, target } of seen) {
          if (!isIntersecting) continue;
          observer.unobserve(target);
          void show(target as HTMLElement);
        }
      },
      { rootMargin: NEAR, scrollMargin: NEAR } as IntersectionObserverInit,
    );
    near.observe(picture);
  }
}
