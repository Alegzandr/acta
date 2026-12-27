/**
 * Measures the contrast of the token pairs the design relies on, in both
 * themes and in the left sidebar of each, from the values in tokens.css. Run it after any colour change:
 *
 *   node src/renderer/design/check-contrast.ts
 *
 * Exits with 1 when a pair is under its requirement.
 */
import { readFileSync } from "node:fs";

type Rgba = [number, number, number, number];

const css = readFileSync(new URL("./tokens.css", import.meta.url), "utf8");

/** The values of the rule that `selector` starts or ends. */
function tokens(selector: string): Map<string, string> {
  const start = css.indexOf(selector);
  if (start < 0) throw new Error(`no rule ${selector}`);
  const block = css.slice(start, css.indexOf("\n}", start));
  return new Map(
    [...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, name = "", value = ""]) => [name, value.trim()]),
  );
}

const dark = tokens(':root[data-theme="dark"],');
const side = tokens("/* The left sidebar is dark in both themes");
const sideInLight = tokens(':root[data-theme="light"] :is(.a-shell-side');
const THEMES: Record<string, Map<string, string>> = {
  dark,
  light: tokens(':root[data-theme="light"],'),
  "dark sidebar": new Map([...dark, ...side]),
  "light sidebar": new Map([...dark, ...side, ...sideInLight]),
};

function parse(value: string): Rgba {
  const hex = /^#([0-9a-f]{6})$/i.exec(value)?.[1];
  if (hex) {
    const n = Number.parseInt(hex, 16);
    return [n >> 16, (n >> 8) & 255, n & 255, 1];
  }
  const rgb = /^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)%\)$/.exec(value);
  if (!rgb) throw new Error(`not a plain colour: ${value}`);
  return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), Number(rgb[4]) / 100];
}

const over = (top: Rgba, under: Rgba): Rgba => [
  Math.round(top[0] * top[3] + under[0] * (1 - top[3])),
  Math.round(top[1] * top[3] + under[1] * (1 - top[3])),
  Math.round(top[2] * top[3] + under[2] * (1 - top[3])),
  1,
];

function linear(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance([r, g, b]: Rgba): number {
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function ratio(a: Rgba, b: Rgba): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Lines of a file and of a diff. */
const CODE_ROWS = ["surface", "diff-added/surface", "diff-removed/surface"];
/** Text or glyph, the surfaces it sits on ("fill/surface" for a tint), the requirement. */
const PAIRS: [string[], string[], number][] = [
  [["text", "text-muted", "text-subtle"], ["canvas", "surface", "surface-muted"], 4.5],
  [["accent-text", "danger", "warning", "success"], ["canvas", "surface"], 4.5],
  [["focus-ring"], ["canvas", "surface"], 3],
  [["on-accent"], ["accent", "accent-hover"], 4.5],
  [["on-danger"], ["danger"], 4.5],
  [["text", "text-muted"], ["fill-selected/canvas", "fill-selected/surface"], 4.5],
  [["text-subtle"], ["fill-hover/canvas", "fill-hover/surface"], 4.5],
  [["text", "accent-text"], ["accent-soft/surface"], 4.5],
  [["success"], ["success-soft/surface"], 4.5],
  [["warning", "text", "text-muted"], ["warning-soft/surface"], 4.5],
  [["danger"], ["danger-soft/surface"], 4.5],
  [["text"], ["selection/surface", "diff-added/surface", "diff-removed/surface"], 4.5],
  [["success"], ["diff-added/surface"], 4.5],
  [["danger"], ["diff-removed/surface"], 4.5],
  [["code-fg", "code-string", "code-constant", "code-function", "code-type", "code-parameter"], ["code-bg"], 4.5],
  [["code-keyword", "code-comment", "code-line-number"], ["code-bg"], 3],
  [["code-string", "code-constant", "code-function", "code-type", "code-parameter"], CODE_ROWS, 4.5],
  [["code-keyword", "code-comment"], CODE_ROWS, 3],
  [["terminal-fg", "terminal-blue", "terminal-magenta", "terminal-bright-black"], ["surface"], 4.5],
];

let failed = 0;
for (const [theme, t] of Object.entries(THEMES)) {
  const color = (name: string): Rgba => {
    const [top = "", under] = name.split("/");
    const own = t.get(top);
    const value = t.get(/^var\(--([\w-]+)\)$/.exec(own ?? "")?.[1] ?? "") ?? own;
    if (!value) throw new Error(`${theme}: no token ${top}`);
    return under ? over(parse(value), color(under)) : parse(value);
  };
  for (const [fronts, backs, need] of PAIRS) {
    for (const front of fronts) {
      const row = backs.map((back) => ({ back, value: ratio(color(front), color(back)) }));
      const bad = row.filter((r) => r.value < need);
      failed += bad.length;
      const shown = row.map((r) => `${r.back} ${r.value.toFixed(2)}${r.value < need ? " LOW" : ""}`);
      console.log(`${theme}  ${front} (${need}): ${shown.join(", ")}`);
    }
  }
}
if (failed > 0) {
  console.error(`${failed} pairs under their requirement`);
  process.exit(1);
}
