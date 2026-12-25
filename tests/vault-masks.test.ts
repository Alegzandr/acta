import { afterEach, describe, expect, it, vi } from "vitest";
import { CODE_AFTER_MS, isOrdinary, Masks as Kept, labelOf, MASKS_MAX } from "../src/core/vault/masks.ts";

const SECRET = "S3cr&t/päss word+1";
const SITE = "https://github.com";
const about = (entry = 12, field = "password") => ({ entry, field, sites: [SITE] });
/** On the entry's own site. */
class Masks extends Kept {
  see = (text: string) => this.hide(text, { origin: SITE });
}
const LABEL = "[V-12.password]";
function masks(value = SECRET) {
  const made = new Masks();
  made.remember(about(), value);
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
    ["in HTML", SECRET.replace("&", "&amp;")],
    ["in JSON for a page", String.raw`S3cr\u0026t/p\u00e4ss word+1`],
    ["in a URL in a URL", encodeURIComponent(encodeURIComponent(SECRET))],
    ["with its accents apart", SECRET.normalize("NFD")],
    ["in base64 of UTF-16", Buffer.from(SECRET, "utf16le").toString("base64")],
    ["in base64", bytes.toString("base64")],
    ["in base64url", bytes.toString("base64url")],
    ["read as Latin-1", bytes.toString("latin1")],
  ])("%s", (_, form) => expect(masks().see(`before ${form} after`)).toBe(`before ${LABEL} after`));

  it.each(["", "a", "ab", "abc", "alexandre:"])("after %j in a longer base64", (before) => {
    const text = Buffer.from(`${before}${SECRET}`).toString("base64");
    expect(masks().see(text)).toContain(LABEL);
  });

  it("each line of a key, but not what all keys have", () => {
    const key = "-----BEGIN PRIVATE KEY-----\nTUFERS1VUC1GT1ItVEVTVFM\nU0VDT05ELUxJTkU\n-----END PRIVATE KEY-----";
    const made = masks(key);
    expect(made.see(key)).toBe(LABEL);
    expect(made.see("1 TUFERS1VUC1GT1ItVEVTVFM")).toBe(`1 ${LABEL}`);
    expect(made.see("-----BEGIN PRIVATE KEY-----")).toBe("-----BEGIN PRIVATE KEY-----");
  });
});

it("hides the longest first, and a replacement is no pattern", () => {
  const made = masks("alexandre");
  made.remember(about(13), "alexandre-2026");
  expect(made.see("alexandre-2026 alexandre")).toBe(`[V-13.password] ${LABEL}`);
  const odd = masks("Password");
  expect(odd.see(odd.see("Password"))).toBe(LABEL);
  const digits = masks("123");
  expect(digits.see('e1234 button "123"')).toBe(`e1234 button "${LABEL}"`);
});

it("what is written around a value does not make it pass", () => {
  const used = { entry: 12 };
  expect(masks().hide(`[V-1.${SECRET}]`, used)).toBe(`[V-1.${LABEL}]`);
  expect(masks().see(`[V-1.${SECRET}]`)).toBe(`[V-1.${LABEL}]`);
  for (const digits of ["48291736", "90817263-1b2c-4d5e"]) {
    expect(masks(digits).hide(`e${digits}`, used)).toBe(`e${LABEL}`);
  }
  // Two that overlap leave no piece of either.
  const made = masks("abcdefgh-1234");
  made.remember(about(13), "1234-ijklmnop");
  expect(made.hide("abcdefgh-1234-ijklmnop", used)).toBe(LABEL);
});

it("a large value is hidden, whole, by line and in base64 as programs cut it", () => {
  const lines = Array.from({ length: 1_500 }, (_, n) => `line ${n} of a made-up file`);
  const file = lines.join("\n");
  const made = masks(file);
  expect(made.see(`a ${file} b`)).toBe(`a ${LABEL} b`);
  expect(made.see(lines[700] as string)).toBe(LABEL);
  const cut = Buffer.from(file).toString("base64").replace(/.{76}/g, "$&\n");
  expect(made.see(cut)).toBe(LABEL);
});

it("what a .env says besides its secrets is ordinary, and a secret is not", () => {
  const plain = {
    ...{ API_URL: "http://127.0.0.1:8080", AWS_REGION: "us-east-1", MAIL_FROM: "info@example.com", APP_PORT: "3000" },
    ...{ BUCKET: "alexandre-uploads-prod", API_VERSION: "2024-10-21", DATA_DIR: "/var/www/app" },
    ...{ SERVICE_URL: "https://x.example.com/v1beta" },
  };
  const sealed = {
    ...{ SMTP_PASSWORD: "qzxkvjwpbtrmhdla", HOOK_URL: "https://hooks.example.com/T00AB9X/xyz9Qa" },
    ...{ DB_URL: "postgres://a:b@localhost/x", API_TOKEN: "us-east-1", OTHER: "correct-horse-12", ID: "a8f3k2x9" },
  };
  const ordinary = (values: object) => Object.entries(values).filter(([name, value]) => isOrdinary(name, value));
  expect(ordinary(plain)).toEqual(Object.entries(plain));
  expect(ordinary(sealed)).toEqual([]);
  const made = new Masks();
  made.remember({ ...about(12, "API_URL"), isCustom: true }, plain.API_URL);
  expect(made.strayed("curl http://127.0.0.1:8080/health", null)).toBeNull();
  expect(made.hide(plain.API_URL, { entry: 12 })).toBe("[V-12.API_URL]");
});

it("a value printed without the spaces around it", () => {
  expect(masks("  My  Pa55word ").see("a\nMy  Pa55word")).toBe(`a\n${LABEL}`);
});

it("hides in all the strings of an answer, and leaves one without any as it is", () => {
  const made = masks();
  const answer = { nodes: [{ name: { value: `x ${SECRET}` }, id: 3 }], none: null };
  expect(made.hideIn(answer, { origin: SITE })).toEqual({
    nodes: [{ name: { value: `x ${LABEL}` }, id: 3 }],
    none: null,
  });
  const plain = { name: "x" };
  expect(made.hideIn(plain, { origin: SITE })).toBe(plain);
});

it("forgets a one-time code once no site takes it", () => {
  vi.useFakeTimers();
  const made = new Masks();
  made.remember(about(12, "totp"), "123456", 10_000);
  expect(made.see("123456")).toBe("[V-12.totp]");
  vi.advanceTimersByTime(10_001 + CODE_AFTER_MS);
  expect(made.see("123456")).toBe("123456");
  expect(made.isEmpty).toBe(true);
});

it("refuses a value more than it can hide, and drops none", () => {
  const made = new Masks();
  for (let n = 0; n < MASKS_MAX; n++) expect(made.remember(about(n), `value-${n}-x`)).toBe(true);
  expect(made.remember(about(999), "one more")).toBe(false);
  expect(made.remember(about(3), "value-3-x")).toBe(true);
  expect(made.see("value-0-x")).toBe("[V-0.password]");
});

describe("off the entry's sites", () => {
  const elsewhere = { origin: "http://localhost:3000" };

  it("a strong value is hidden, and said to have strayed", () => {
    const made = masks();
    expect(made.hide(SECRET, elsewhere)).toBe(LABEL);
    expect(made.strayed(`a ${SECRET}`, elsewhere.origin)).toBe(12);
    expect(made.strayed(`a ${SECRET}`, SITE)).toBe(null);
    expect(made.strayed(`a ${SECRET}`, null)).toBe(12);
  });

  it.each(["test", "Password", "123456"])("%s is ordinary text there: hiding it would confirm a guess", (weak) => {
    const made = masks(weak);
    expect(made.hide(weak, elsewhere)).toBe(weak);
    expect(made.strayed(weak, elsewhere.origin)).toBe(null);
    expect(made.hide(weak, { origin: SITE })).toBe(LABEL);
    expect(made.hide(weak, { entry: 12 })).toBe(LABEL);
    expect(made.hide(weak, { entry: 13 })).toBe(weak);
  });

  it("names it as its label", () => expect(labelOf(about())).toBe(LABEL));
});
