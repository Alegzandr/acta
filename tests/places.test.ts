import { expect, test } from "vitest";
import { PLACES_MAX, parsePlaces } from "../src/shared/places.ts";

test("a place holds fixed names, numbers and record ids, nothing else", () => {
  const good = {
    "topic:4": { scroll: { "a-topic-log.a-region.0": 120 }, focus: "entry:12" },
    "contact:2": { focus: "report:T-4" },
  };
  expect(parsePlaces(good)).toEqual(good);
  expect(
    parsePlaces({
      "topic:4": { scroll: { "Alexandre Dupont": 3, a: -1, b: "4", c: Number.NaN, d: 7.6 }, focus: "entry:une note" },
      "file:/home/alexandre": { focus: "entry:1" },
      settings: "no",
      "topic:5": { scroll: [], focus: 3 },
    }),
  ).toEqual({ "topic:4": { scroll: { d: 8 } } });
  expect(parsePlaces(null)).toEqual({});
});

test("the last ones are kept when there are too many", () => {
  const many = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`topic:${i + 1}`, { scroll: { a: 1 } }]));
  const kept = Object.keys(parsePlaces(many));
  expect(kept).toHaveLength(PLACES_MAX);
  expect(kept.at(-1)).toBe("topic:100");
});
