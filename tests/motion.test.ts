import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";

const RENDERER = path.join(import.meta.dirname, "../src/renderer");
/** All that moves (DESIGN.md, Motion): it comes by itself. What answers the person is not to be added here. */
const FADES = [".a-entry[data-arrived]", ".a-skeleton", ".a-toast"];

test("nothing that answers the person is animated", () => {
  const animated: string[] = [];
  for (const file of fs.readdirSync(RENDERER, { recursive: true, encoding: "utf8" })) {
    if (!/\.(css|tsx?)$/.test(file)) continue;
    const text = fs.readFileSync(path.join(RENDERER, file), "utf8");
    if (!file.endsWith(".css")) {
      if (/\b(transition|animation)\w*\s*[:=]\s*["'`]|\.animate\(|behavior:\s*"smooth"/.test(text)) animated.push(file);
      continue;
    }
    const css = text.replace(/\/\*[\s\S]*?\*\//g, "");
    for (const [, selector = "", body = ""] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const moves = /(?:^|[;\s])(?:transition|animation)(?:-[a-z]+)?\s*:(?!\s*0s)|scroll-behavior\s*:\s*smooth/.test(
        body,
      );
      if (moves) animated.push(selector.trim());
    }
  }
  expect(animated.sort()).toEqual(FADES);
});

/** Colours, and what is drawn or not in a place that is always there. */
const STILL =
  /^(--[\w-]+|background(-color)?|border-color|color|box-shadow|opacity|visibility|text-(decoration|underline)[\w-]*|z-index)$/;

test("nothing moves under the pointer: a hover only changes colours", () => {
  const moves: string[] = [];
  for (const file of fs.readdirSync(RENDERER, { recursive: true, encoding: "utf8" })) {
    if (!file.endsWith(".css")) continue;
    const css = fs.readFileSync(path.join(RENDERER, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const [, selector = "", body = ""] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!selector.includes(":hover")) continue;
      const properties = [...body.matchAll(/([\w-]+)\s*:[^;]*;/g)].map(([, name = ""]) => name);
      if (!properties.every((name) => STILL.test(name))) moves.push(`${selector.trim()} (${properties.join(", ")})`);
    }
  }
  expect(moves).toEqual([]);
});
