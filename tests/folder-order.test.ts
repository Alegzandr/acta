import { expect, test } from "vitest";
import { folderDrop } from "../src/renderer/folders/order.ts";

// The second one is unfolded.
const rows = [
  { id: 7, top: 100, bottom: 160 },
  { id: 3, top: 160, bottom: 400 },
  { id: 9, top: 400, bottom: 460 },
];

test("a dragged folder lands in the gap closest to the pointer", () => {
  expect(folderDrop(rows, 9, 110)).toEqual({ index: 0, beside: 7, side: "before" });
  expect(folderDrop(rows, 9, 200)).toEqual({ index: 1, beside: 3, side: "before" });
  expect(folderDrop(rows, 7, 300)).toEqual({ index: 1, beside: 9, side: "before" });
  expect(folderDrop(rows, 7, 455)).toEqual({ index: 2, beside: 9, side: "after" });
});

test("nothing moves on its own place, outside the page's own folders, or when it is alone", () => {
  for (const y of [170, 279, 300, 420]) expect(folderDrop(rows, 3, y)).toBeNull();
  for (const y of [99, 461]) expect(folderDrop(rows, 7, y)).toBeNull();
  expect(folderDrop(rows.slice(0, 1), 7, 150)).toBeNull();
  expect(folderDrop(rows, 5, 110)).toBeNull();
  expect(folderDrop([], 7, 110)).toBeNull();
});
