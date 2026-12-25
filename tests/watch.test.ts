/** What tells the page that an agent wrote. */
import type { BrowserWindow } from "electron";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { watch } from "../src/main/ipc.ts";

vi.mock("electron", () => ({ app: { getVersion: () => "0.0.0", getPath: () => "", isPackaged: false } }));

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

test("a look that fails is not the last one, and what it missed is told later", () => {
  const window = { gone: false, isDestroyed: () => window.gone, isVisible: () => true, isMinimized: () => false };
  let version = 1;
  let busy = false;
  let told = 0;
  const read = () => {
    if (busy) throw new Error("busy");
    return version;
  };
  let failing = false;
  watch(window as unknown as BrowserWindow, { dataVersion: read }, () => {
    if (failing) throw new Error("busy");
    told++;
  });
  vi.advanceTimersByTime(1_000);
  expect(told).toBe(0);
  version++;
  busy = true;
  vi.advanceTimersByTime(1_000);
  busy = false;
  failing = true;
  vi.advanceTimersByTime(1_000);
  expect(told).toBe(0);
  failing = false;
  vi.advanceTimersByTime(1_000);
  expect(told).toBe(1);
  window.gone = true;
  version++;
  vi.advanceTimersByTime(1_000);
  expect(told).toBe(1);
  expect(vi.getTimerCount()).toBe(0);
});
