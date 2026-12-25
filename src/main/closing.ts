import type { App, BrowserWindow } from "electron";

/**
 * Whether the window is on its way out. No longer once another listener held
 * the close back, as the question before quitting does: that is known only
 * when all of them have run.
 */
export function followClosing(app: Pick<App, "on">, window: Pick<BrowserWindow, "on">): () => boolean {
  let closing = false;
  app.on("before-quit", () => {
    closing = true;
  });
  window.on("close", (event) => {
    closing = true;
    setImmediate(() => {
      if (event.defaultPrevented) closing = false;
    });
  });
  return () => closing;
}
