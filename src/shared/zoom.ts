/**
 * Zoom (docs/design/layout.md 4.9): one factor for all Acta draws. The chosen
 * step is kept, the applied one is the largest under it that the window holds.
 */
import { ZOOMS } from "./preferences.ts";

const DEFAULT = 100;
export interface Extent {
  width: number;
  height: number;
}
/** The window's least size at 100%, and what a zoomed page needs, in its own pixels. */
export const WINDOW_MIN: Extent = { width: 880, height: 560 };
const PAGE_MIN: Extent = { width: 760, height: 480 };

/** What the page shows of it. */
export interface ZoomState {
  applied: number;
  /** The largest step the screen has room for. */
  limit: number;
}

export function windowMin(step: number): Extent {
  if (step <= DEFAULT) return WINDOW_MIN;
  return {
    width: Math.max(WINDOW_MIN.width, (PAGE_MIN.width * step) / 100),
    height: Math.max(WINDOW_MIN.height, (PAGE_MIN.height * step) / 100),
  };
}

/** Half a pixel of slack for the rounding of the system's sizes. */
function fits(step: number, { width, height }: Extent): boolean {
  const least = windowMin(step);
  return step <= DEFAULT || (width + 0.5 >= least.width && height + 0.5 >= least.height);
}

/** Up to 100%, a step always applies. */
export const appliedZoom = (chosen: number, window: Extent): number =>
  ZOOMS.findLast((step) => step <= chosen && fits(step, window)) ?? Math.min(chosen, DEFAULT);
export const largestZoom = (workArea: Extent): number => appliedZoom(ZOOMS[ZOOMS.length - 1] ?? DEFAULT, workArea);

/** Undefined at the end of what the screen has room for. */
export const zoomIn = (from: number, limit: number) => ZOOMS.find((step) => step > from && step <= limit);
export const zoomOut = (from: number) => ZOOMS.findLast((step) => step < from);

/** The size at which the window holds `step`, within its screen. Null when it does already. */
export function grown(step: number, size: Extent, workArea: Extent): Extent | null {
  const least = windowMin(step);
  const width = Math.min(Math.max(size.width, least.width), workArea.width);
  const height = Math.min(Math.max(size.height, least.height), workArea.height);
  return width > size.width + 0.5 || height > size.height + 0.5 ? { width, height } : null;
}
