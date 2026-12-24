import { expect, test } from "vitest";
import { appliedZoom, grown, largestZoom, windowMin, zoomIn, zoomOut } from "../src/shared/zoom.ts";

const size = (width: number, height: number) => ({ width, height });

test("the least size of the window at each step", () => {
  for (const step of [90, 100, 110]) expect(windowMin(step)).toEqual(size(880, 560));
  expect(windowMin(125)).toEqual(size(950, 600));
  expect(windowMin(150)).toEqual(size(1140, 720));
  expect(windowMin(200)).toEqual(size(1520, 960));
});

test("the zoom applied is the largest the window holds, under the one chosen", () => {
  expect(largestZoom(size(1920, 1040))).toBe(200);
  expect(largestZoom(size(1536, 790))).toBe(150);
  expect(appliedZoom(150, size(1920, 520))).toBe(100);
  expect(appliedZoom(175, size(1200, 760))).toBe(150);
  expect(appliedZoom(175, size(1400, 900))).toBe(175);
  for (const step of [90, 100, 110]) expect(appliedZoom(step, size(880, 560))).toBe(step);
});

test("the keys go through the steps and stop where the screen does", () => {
  expect(zoomIn(100, 200)).toBe(110);
  expect(zoomIn(125, 150)).toBe(150);
  expect(zoomIn(150, 150)).toBeUndefined();
  expect(zoomIn(200, 200)).toBeUndefined();
  expect(zoomOut(100)).toBe(90);
  expect(zoomOut(175)).toBe(150);
  expect(zoomOut(90)).toBeUndefined();
});

test("zooming in makes a small window larger, within its screen", () => {
  expect(grown(150, size(1000, 700), size(1920, 1040))).toEqual(size(1140, 720));
  expect(grown(150, size(1400, 900), size(1920, 1040))).toBeNull();
  expect(grown(110, size(880, 560), size(1920, 1040))).toBeNull();
  expect(grown(200, size(1000, 700), size(1536, 1000))).toEqual(size(1520, 960));
});
