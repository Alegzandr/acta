/**
 * What the areas share: the window between the titlebar and the status bar.
 * The left sidebar stands beside `.a-body`, so its width is the shell's: the
 * body's own changes with the sidebar, which would leave and come back at
 * each frame.
 */
import type { Rect } from "./zones.ts";

export const roomElements = () => {
  const body = document.querySelector(".a-body");
  const shell = body?.closest(".a-shell");
  return body && shell ? { body, shell } : null;
};

export function roomRect(): Rect | null {
  const at = roomElements();
  if (!at) return null;
  const { x, width } = at.shell.getBoundingClientRect();
  const { y, height } = at.body.getBoundingClientRect();
  return { x, y, width, height };
}
