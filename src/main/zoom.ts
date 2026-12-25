/** Applies the zoom of the preferences to the window: its page, its least size, its caption buttons. */
import { type BrowserWindow, screen } from "electron";
import { appliedZoom, grown, largestZoom, windowMin, type ZoomState } from "../shared/zoom.ts";
import type { PreferencesFile } from "./preferences.ts";

const MOVED_MS = 200;

export interface WindowZoom {
  readonly state: ZoomState;
  /** Another step was chosen: a window too small for it grows. */
  chosen(): void;
}

export function followZoom(window: BrowserWindow, preferences: PreferencesFile, applied: () => void): WindowZoom {
  let state: ZoomState = { applied: 100, limit: 100 };
  const apply = () => {
    // Minimized, it has no size of its own.
    if (window.isDestroyed() || window.isMinimized()) return;
    const { workArea } = screen.getDisplayMatching(window.getBounds());
    const [width = 0, height = 0] = window.getContentSize();
    const limit = largestZoom(workArea);
    const next = appliedZoom(preferences.value.zoom, { width, height });
    const least = windowMin(Math.min(preferences.value.zoom, limit));
    window.setMinimumSize(Math.ceil(least.width), Math.ceil(least.height));
    // Chromium remembers a factor of its own for the page: it is set even when ours did not change.
    window.webContents.setZoomFactor(next / 100);
    if (next === state.applied && limit === state.limit) return;
    state = { applied: next, limit };
    applied();
  };
  const grow = () => {
    if (window.isMaximized() || window.isFullScreen()) return;
    const { workArea } = screen.getDisplayMatching(window.getBounds());
    const bounds = window.getBounds();
    const size = grown(Math.min(preferences.value.zoom, largestZoom(workArea)), bounds, workArea);
    if (!size) return;
    const within = (at: number, extent: number, from: number, room: number) =>
      Math.round(Math.max(from, Math.min(at, from + room - extent)));
    window.setBounds({
      x: within(bounds.x, size.width, workArea.x, workArea.width),
      y: within(bounds.y, size.height, workArea.y, workArea.height),
      width: Math.round(size.width),
      height: Math.round(size.height),
    });
  };
  window.on("resize", apply);
  // On another screen, or with the screen changed under it. Linux says only that it is moving.
  let moving: NodeJS.Timeout | undefined;
  window.on("move", () => {
    clearTimeout(moving);
    moving = setTimeout(apply, MOVED_MS);
  });
  window.on("restore", apply);
  screen.on("display-metrics-changed", apply);
  window.webContents.on("dom-ready", apply);
  return {
    get state() {
      return state;
    },
    chosen() {
      grow();
      apply();
    },
  };
}
