import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";

const RENDERER = path.join(import.meta.dirname, "../src/renderer");
/** All that moves (DESIGN.md, Motion): it comes by itself. What answers the person is not to be added here. */
const FADES = [".a-entry[data-arrived]", ".a-skeleton", ".a-toast"];

test("nothing that answers the person is animated", () => {
  const animated: string[] = [];
  for (const file of fs.readdirSync(RENDERER, { recursive: true, encoding: "utf8" })) {
    if (!file.endsWith(".css")) continue;
    const css = fs.readFileSync(path.join(RENDERER, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const [, selector = "", body = ""] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const moves = /(?:^|[;\s])(?:transition|animation)(?:-[a-z]+)?\s*:(?!\s*0s)|scroll-behavior\s*:\s*smooth/.test(
        body,
      );
      if (moves) animated.push(selector.trim());
    }
  }
  expect(animated.sort()).toEqual(FADES);
});
