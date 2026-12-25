import { expect, test } from "vitest";
import { nextStop, stopsOf } from "../src/renderer/list-keys.ts";

const groups = [
  { key: "P-1", open: true, ids: [1, 2] },
  { key: "E-2", open: false, ids: [3, 4] },
  { key: "T-3", open: true, ids: [5] },
];
const from = (at: { head: string } | { id: number }, by: 1 | -1, rowsOnly = false) =>
  nextStop({ groups, from: at, by, rowsOnly });

test("the arrows stop at each header, and at the rows of the open groups", () => {
  expect(stopsOf(groups)).toEqual([{ head: "P-1" }, { id: 1 }, { id: 2 }, { head: "E-2" }, { head: "T-3" }, { id: 5 }]);
  expect(from({ head: "P-1" }, 1)).toEqual({ id: 1 });
  expect(from({ id: 2 }, 1)).toEqual({ head: "E-2" });
  expect(from({ head: "E-2" }, 1)).toEqual({ head: "T-3" });
  expect(from({ head: "E-2" }, -1)).toEqual({ id: 2 });
  expect(from({ head: "P-1" }, -1)).toBeUndefined();
  expect(from({ id: 5 }, 1)).toBeUndefined();
});

test("J and K go from row to row, over what is folded", () => {
  expect(from({ id: 2 }, 1, true)).toEqual({ id: 5 });
  expect(from({ id: 5 }, -1, true)).toEqual({ id: 2 });
  expect(from({ id: 1 }, -1, true)).toBeUndefined();
});

test("a row chosen before its group was folded is where its header is", () => {
  expect(from({ id: 4 }, 1)).toEqual({ head: "T-3" });
  expect(from({ id: 4 }, 1, true)).toEqual({ id: 5 });
  expect(from({ id: 3 }, -1)).toEqual({ id: 2 });
  // Nothing is chosen: all was folded.
  expect(from({ id: -1 }, 1)).toEqual({ head: "P-1" });
});
