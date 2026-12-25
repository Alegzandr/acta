/** The launch: what is asked before the page can, and how it is drawn. */
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { topicIn } from "../src/core/model.ts";
import * as records from "../src/core/store/records.ts";
import { drawsOnCpu, isSmall } from "../src/main/graphics.ts";
import type { StoredLayout } from "../src/shared/layout.ts";
import { opening } from "../src/shared/opening.ts";
import { levels, openStore, tempDir } from "./helpers.ts";

const layout = (...groups: { tabs: string[]; active: number }[]) =>
  ({ v: 1, page: { direction: "row", shares: [], focused: 0, groups } }) as unknown as StoredLayout;

test("the pages in front are asked for, each once, and no other", () => {
  const asked = opening(
    layout(
      { tabs: ["project:1", "topic:2"], active: 1 },
      { tabs: ["epic:3"], active: 0 },
      { tabs: ["topic:2"], active: 0 },
      { tabs: ["people"], active: 0 },
      { tabs: [], active: 0 },
    ),
  );
  expect(asked.map(({ name }) => name)).toEqual(["records.topic", "timeline.entries", "records.epic"]);
  expect(asked[1]).toMatchObject({ args: { id: 2 }, paged: true });
  expect(opening(null)).toEqual([]);
});

test("a tab finds its topic in the tree, in an epic or not", () => {
  const store = openStore();
  const { topic } = levels(store);
  const trees = records.trees(store);
  expect(topicIn(trees, topic)?.id).toBe(topic);
  expect(topicIn(trees, 999)).toBeUndefined();
});

test("Linux without a graphics card draws on the CPU, as a small machine does", () => {
  const [small, large] = [8 * 1024 ** 3, 16 * 1024 ** 3];
  expect([small, large].map(isSmall)).toEqual([true, false]);
  const dev = tempDir();
  expect(drawsOnCpu("linux", large, dev)).toBe(true);
  expect(drawsOnCpu("windows", large, dev)).toBe(false);
  expect(drawsOnCpu("macos", small, dev)).toBe(false);
  expect(drawsOnCpu("windows", small, dev)).toBe(true);
  fs.mkdirSync(path.join(dev, "dri"));
  fs.writeFileSync(path.join(dev, "dri", "card0"), "");
  expect(drawsOnCpu("linux", large, dev)).toBe(true);
  fs.writeFileSync(path.join(dev, "dri", "renderD128"), "");
  expect(drawsOnCpu("linux", large, dev)).toBe(false);
  expect(drawsOnCpu("linux", small, dev)).toBe(true);
});
