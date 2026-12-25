import { expect, test } from "vitest";
import { moved, wordsAfter } from "../../src/renderer/voice/insert.ts";

test.each([
  ["", " Hello Alexandre.", "Hello Alexandre."],
  ["End of line.", " Next.", " Next."],
  ["End of line. ", "Next.", "Next."],
  ["Line one\n", "Line two.", "Line two."],
  ["Alex", "said", " said"],
  ["Tab\t", "x", "x"],
  ["Café", "noir.", " noir."],
  ["Notes", "   ", ""],
])("after %j, %j is written %j", (before, phrase, words) => {
  expect(wordsAfter(before, phrase)).toBe(words);
});

test("a place follows the edits around it", () => {
  // Before it, after it.
  expect(moved(7, "Start.  End.", "Alexandre Start.  End.")).toBe(17);
  expect(moved(7, "Start.  End.", "Start.  End. More.")).toBe(7);
  // Deleted before it, and over it.
  expect(moved(7, "abc defghi", "defghi")).toBe(3);
  expect(moved(3, "defghi", "dXhi")).toBe(2);
  // Typed at it: before it. Deleted from it: still there.
  expect(moved(4, "One.", "One. typed")).toBe(10);
  expect(moved(4, "One.Two", "One.")).toBe(4);
  expect(moved(2, "aaa", "aaaa")).toBe(3);
  expect(moved(3, "same", "same")).toBe(3);
});
