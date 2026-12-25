import { expect, test } from "vitest";
import { rowBeside } from "../src/renderer/list-keys.ts";

test("the keys go to the row beside, and around a folded group to the closest one shown", () => {
  const listed = [1, 2, 3, 4, 5];
  expect(rowBeside(listed, listed, 3, 1)).toBe(4);
  expect(rowBeside(listed, listed, 3, -1)).toBe(2);
  expect(rowBeside(listed, listed, 5, 1)).toBeUndefined();
  expect(rowBeside(listed, listed, 1, -1)).toBeUndefined();
  // 3 is read, its group with 4 folded away.
  const shown = [1, 2, 5];
  expect(rowBeside(shown, listed, 3, 1)).toBe(5);
  expect(rowBeside(shown, listed, 3, -1)).toBe(2);
  expect(rowBeside([1, 2], listed, 4, 1)).toBeUndefined();
  expect(rowBeside([], listed, 4, -1)).toBeUndefined();
});
