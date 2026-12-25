import { afterEach, describe, expect, it, vi } from "vitest";
import { CODE_AFTER_MS, MASKS_MAX, Masks } from "../src/core/vault/masks.ts";

const SECRET = "S3cr&t/päss word+1";
const LABEL = "[V-12.password]";
function masks(value = SECRET) {
  const made = new Masks();
  made.remember(LABEL, value);
  return made;
}
afterEach(() => void vi.useRealTimers());

describe("what a value may come back as", () => {
  const bytes = Buffer.from(SECRET);
  it.each([
    ["as it is", SECRET],
    ["in capitals", SECRET.toUpperCase()],
    ["in a URL", encodeURIComponent(SECRET)],
    ["in a URL, in small letters", encodeURIComponent(SECRET).replace(/%../g, (hex) => hex.toLowerCase())],
    ["in a form", new URLSearchParams({ p: SECRET }).toString().slice(2)],
    ["in hex", bytes.toString("hex")],
    ["in JSON", JSON.stringify(SECRET).slice(1, -1)],
    ["in base64", bytes.toString("base64")],
    ["in base64url", bytes.toString("base64url")],
  ])("%s", (_, form) => expect(masks().hide(`before ${form} after`)).toBe(`before ${LABEL} after`));

  it.each(["", "a", "ab", "abc", "alexandre:"])("after %j in a longer base64", (before) => {
    const text = Buffer.from(`${before}${SECRET}`).toString("base64");
    expect(masks().hide(text)).toContain(LABEL);
  });

  it("each line of a key, but not what all keys have", () => {
    const key = "-----BEGIN PRIVATE KEY-----\nTUFERS1VUC1GT1ItVEVTVFM\nU0VDT05ELUxJTkU\n-----END PRIVATE KEY-----";
    const made = masks(key);
    expect(made.hide(key)).toBe(LABEL);
    expect(made.hide("1 TUFERS1VUC1GT1ItVEVTVFM")).toBe(`1 ${LABEL}`);
    expect(made.hide("-----BEGIN PRIVATE KEY-----")).toBe("-----BEGIN PRIVATE KEY-----");
  });
});

it("hides the longest first, and a replacement is no pattern", () => {
  const made = masks("alexandre");
  made.remember("[V-13.password]", "alexandre-2026");
  expect(made.hide("alexandre-2026 alexandre")).toBe(`[V-13.password] ${LABEL}`);
  const odd = new Masks();
  odd.remember("[$&]", "alexandre");
  expect(odd.hide("alexandre")).toBe("[$&]");
});

it("hides in all the strings of an answer, and leaves one without any as it is", () => {
  const made = masks();
  const answer = { nodes: [{ name: { value: `x ${SECRET}` }, id: 3 }], none: null };
  expect(made.hideIn(answer)).toEqual({ nodes: [{ name: { value: `x ${LABEL}` }, id: 3 }], none: null });
  const plain = { name: "x" };
  expect(made.hideIn(plain)).toBe(plain);
});

it("forgets a one-time code once no site takes it", () => {
  vi.useFakeTimers();
  const made = new Masks();
  made.remember("[V-12.totp]", "123456", 10_000);
  expect(made.hide("123456")).toBe("[V-12.totp]");
  vi.advanceTimersByTime(10_001 + CODE_AFTER_MS);
  expect(made.hide("123456")).toBe("123456");
  expect(made.isEmpty).toBe(true);
});

it("refuses a value more than it can hide, and drops none", () => {
  const made = new Masks();
  for (let n = 0; n < MASKS_MAX; n++) expect(made.remember(`[V-${n}.password]`, `value-${n}-x`)).toBe(true);
  expect(made.remember("[V-999.password]", "one more")).toBe(false);
  expect(made.remember("[V-3.password]", "value-3-x")).toBe(true);
  expect(made.hide("value-0-x")).toBe("[V-0.password]");
});
