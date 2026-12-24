/**
 * Where each page was left (docs/design/interaction.md 6.6): how far it was
 * scrolled and what had the keyboard, by fixed names and record ids only.
 */
import { parseRoute } from "./route.ts";

export interface KeptPlace {
  /** By what scrolls, as its style names it: `a-topic-log.a-region.0`. */
  scroll?: Record<string, number>;
  /** `entry:12`. */
  focus?: string;
}
/** By route key. */
export type KeptPlaces = Record<string, KeptPlace>;

export const PLACES_MAX = 64;
const NAME = /^[a-z][a-z0-9._-]{0,60}$/;
const FOCUS = /^[a-z_]{1,30}:[A-Za-z0-9-]{1,40}$/;
const FARTHEST = 10_000_000;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function parsePlace(value: unknown): KeptPlace | null {
  if (!isObject(value)) return null;
  const scroll = Object.entries(isObject(value.scroll) ? value.scroll : {}).filter(
    (one): one is [string, number] =>
      NAME.test(one[0]) && Number.isFinite(one[1]) && (one[1] as number) > 0 && (one[1] as number) <= FARTHEST,
  );
  const focus = typeof value.focus === "string" && FOCUS.test(value.focus) ? value.focus : undefined;
  if (scroll.length === 0 && !focus) return null;
  return {
    ...(scroll.length > 0 && { scroll: Object.fromEntries(scroll.map(([name, at]) => [name, Math.round(at)])) }),
    ...(focus && { focus }),
  };
}

/** Whatever the file or the page holds, the places that may be kept, the last ones first to stay. */
export function parsePlaces(value: unknown): KeptPlaces {
  const kept = Object.entries(isObject(value) ? value : {}).flatMap(([key, one]) => {
    const place = parseRoute(key) ? parsePlace(one) : null;
    return place ? [[key, place] as const] : [];
  });
  return Object.fromEntries(kept.slice(-PLACES_MAX));
}
