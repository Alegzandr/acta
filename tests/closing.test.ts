import { EventEmitter } from "node:events";
import { setImmediate as settled } from "node:timers/promises";
import type { App, BrowserWindow } from "electron";
import { expect, test } from "vitest";
import { followClosing } from "../src/main/closing.ts";

test("a close that is held back leaves the window open", async () => {
  const app = new EventEmitter();
  const window = new EventEmitter();
  const isClosing = followClosing(app as App, window as BrowserWindow);
  let asks = true;
  // The question before quitting, which listens after.
  window.on("close", (event) => {
    if (asks) event.defaultPrevented = true;
  });
  const quit = async () => {
    app.emit("before-quit");
    window.emit("close", { defaultPrevented: false });
    expect(isClosing()).toBe(true);
    await settled();
  };
  expect(isClosing()).toBe(false);
  await quit();
  expect(isClosing()).toBe(false);
  asks = false;
  await quit();
  expect(isClosing()).toBe(true);
});
