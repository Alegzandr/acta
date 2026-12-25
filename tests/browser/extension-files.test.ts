/** What an extension brings with it: its archive, its signature, and what it says of itself. */
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, test } from "vitest";
import { idOfKey, readCrx } from "../../src/core/browser/extensions/crx.ts";
import {
  asksMore,
  BadExtension,
  cleanName,
  forElectron,
  matches,
  readManifest,
} from "../../src/core/browser/extensions/manifest.ts";
import { BadArchive, isPlainPath, unzip } from "../../src/core/browser/extensions/unzip.ts";
import { zip } from "../../src/main/client-doc/zip.ts";
import { storeId } from "../../src/shared/browser-setup.ts";
import { crx, manifestOf } from "./made-up-extension.ts";

describe("the archive", () => {
  test("gives its files", () => {
    const files = unzip(
      zip([
        ["a/b.js", "Alexandre"],
        ["é.txt", ""],
      ]),
    );
    expect([...files].map(([name, content]) => [name, content.toString()])).toEqual([
      ["a/b.js", "Alexandre"],
      ["é.txt", ""],
    ]);
  });

  test.each(["../a", "/a", "a/../b", "C:/a", "a\\b", "con.js", "a/nul", "a.", "a ", "a//b", "", "a\u0000b", "a:b"])(
    "a name that could lead elsewhere refuses it: %j",
    (name) => {
      expect(isPlainPath(name)).toBe(false);
      expect(() => unzip(zip([[name, "x"]]))).toThrow(BadArchive);
    },
  );

  test("two names that are one on Windows, more than it may hold, and what is cut", () => {
    expect(() =>
      unzip(
        zip([
          ["A.js", "1"],
          ["a.js", "2"],
        ]),
      ),
    ).toThrow("twice");
    expect(() => unzip(zip([["a", "x".repeat(100)]]), 99)).toThrow("too large");
    const whole = zip([["a", "Alexandre ".repeat(50)]]);
    expect(() => unzip(whole.subarray(0, 40))).toThrow(BadArchive);
    const changed = Buffer.from(whole);
    changed[35] = (changed[35] ?? 0) ^ 0xff;
    expect(() => unzip(changed)).toThrow(BadArchive);
    expect(() => unzip(Buffer.from("not a zip"))).toThrow(BadArchive);
  });

  test("a size that lies about what it unpacks to", () => {
    const lying = zip([["a", "x".repeat(10_000)]]);
    // In the list, at its end: 10 bytes instead of 10,000.
    lying.writeUInt32LE(10, lying.indexOf(Buffer.from([0x50, 0x4b, 1, 2])) + 24);
    expect(() => unzip(lying)).toThrow(BadArchive);
  });
});

describe("the signature", () => {
  const files = zip([["manifest.json", manifestOf()]]);
  test("names the extension by its author's key", () => {
    const made = crx(files);
    const read = readCrx(made.file);
    expect(read.id).toBe(made.id);
    expect(read.zip.equals(files)).toBe(true);
    expect(idOfKey(Buffer.from(read.key, "base64"))).toBe(made.id);
  });

  test("does not hold for other files, for another author, nor without its author's", () => {
    const { file } = crx(files);
    const changed = Buffer.from(file);
    changed[changed.length - 1] = (changed.at(-1) ?? 0) ^ 1;
    expect(() => readCrx(changed)).toThrow(BadArchive);
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const other = createHash("sha256")
      .update(publicKey.export({ type: "spki", format: "der" }))
      .digest();
    // Signed, for an id that is not that key's.
    expect(() => readCrx(crx(files, { id: other.subarray(0, 16) }).file)).toThrow("author");
    expect(() =>
      readCrx(crx(files, { sign: (data) => sign("sha256", Buffer.concat([data, data]), privateKey) }).file),
    ).toThrow("hold");
    expect(() => readCrx(files)).toThrow(BadArchive);
    expect(() => readCrx(file.subarray(0, 30))).toThrow(BadArchive);
  });
});

describe("the manifest", () => {
  const read = (more: object, others: Record<string, string> = {}, language = "en") =>
    readManifest(
      new Map(Object.entries({ "manifest.json": manifestOf(more), ...others }).map(([k, v]) => [k, Buffer.from(v)])),
      language,
    );
  const why = (more: object) => {
    try {
      read(more);
      return null;
    } catch (error) {
      return error instanceof BadExtension ? error.why : error;
    }
  };

  test("says where it may go", () => {
    expect(read({}).access).toEqual([]);
    expect(read({ host_permissions: ["https://a.example/*", "*://*.b.example/x"] }).access).toEqual([
      "*.b.example",
      "a.example",
    ]);
    // What it may ask for later, and the page that is open, are given at once here.
    expect(read({ optional_host_permissions: ["https://*/*"] }).access).toBe("all");
    expect(read({ permissions: ["activeTab"] }).access).toBe("all");
    for (const site of ["https://*:443/*", "https://*/a*", "http://*/"]) {
      expect(read({ host_permissions: [site] }).access).toBe("all");
    }
    expect(read({ content_scripts: [{ matches: ["<all_urls>"] }] }).access).toBe("all");
  });

  test("says what Acta does not have", () => {
    expect(read({ permissions: ["storage", "debugger"], optional_permissions: ["cookies"] }).missing).toEqual([
      "cookies",
      "debugger",
    ]);
  });

  test("refuses what Chrome no longer runs, themes, and versions that are not", () => {
    expect(why({ manifest_version: 2 })).toBe("old");
    expect(why({ theme: {} })).toBe("other_kind");
    expect(why({ version: "../1" })).toBe("not_one");
    expect(why({})).toBe(null);
  });

  test("its name in the user's language, without what hides in it", () => {
    const messages = (name: string) => JSON.stringify({ NAME: { message: name } });
    const locales = { "_locales/fr/messages.json": messages("Niveau"), "_locales/en/messages.json": messages("Level") };
    const more = { name: "__MSG_name__", default_locale: "en" };
    expect(read(more, locales, "fr").name).toBe("Niveau");
    expect(read(more, locales, "de").name).toBe("Level");
    expect(cleanName(" Le\u202evel\n  up ")).toBe("Le vel up");
  });

  test("its pages are its own files", () => {
    const { popup, panel, hasButton } = read(
      { action: { default_popup: "/popup.html?x" }, side_panel: { default_path: "https://a.example/" } },
      { "popup.html": "" },
    );
    expect([popup, panel, hasButton]).toEqual(["popup.html", null, true]);
  });

  test("Acta's copy has its key, every site it may go to, and a worker for its settings", () => {
    const more = {
      ...{ permissions: ["activeTab", "storage"], update_url: "https://a.example/" },
      optional_host_permissions: ["https://*/*"],
    };
    const files = new Map([
      ["manifest.json", Buffer.from(manifestOf(more))],
      ["_metadata/verified_contents.json", Buffer.from("")],
    ]);
    const written = forElectron(files, readManifest(files), "KEY");
    expect([...written.keys()].toSorted()).toEqual(["acta-worker.js", "manifest.json"]);
    expect(JSON.parse(String(written.get("manifest.json")))).toEqual({
      ...{ manifest_version: 3, name: "Level for tests", version: "1.0", permissions: ["activeTab", "storage"] },
      ...{
        key: "KEY",
        host_permissions: ["https://*/*", "http://*/*"],
        background: { service_worker: "acta-worker.js" },
      },
    });
  });

  test("a new version that asks for more", () => {
    expect(asksMore(["storage", "https://*/*"], ["storage", "https://a.example/*"])).toEqual([]);
    expect(asksMore(["storage"], ["storage", "https://a.example/*", "tabs"])).toEqual(["https://a.example/*", "tabs"]);
    expect(asksMore(["<all_urls>"], ["debugger"])).toEqual(["debugger"]);
  });
});

test("the patterns of menus", () => {
  expect(matches("https://*.dynamics.com/*", "https://org.crm4.dynamics.com/main.aspx?id=1")).toBe(true);
  expect(matches("https://*.dynamics.com/*", "https://dynamics.com/")).toBe(true);
  expect(matches("https://*.dynamics.com/*", "https://notdynamics.com/")).toBe(false);
  expect(matches("*://*/main*id=1", "http://a.example/main.aspx?id=1")).toBe(true);
  expect(matches("*://*/main", "http://a.example/main.aspx")).toBe(false);
  expect(matches("nonsense", "http://a.example/")).toBe(false);
});

test("an address of the store, or an id", () => {
  const id = "bjnkkhimoaclnddigpphpgkfgeggokam";
  expect(storeId(` ${id} `)).toBe(id);
  expect(storeId(`https://chromewebstore.google.com/detail/level-up/${id}?hl=fr`)).toBe(id);
  expect(storeId(`chrome.google.com/webstore/detail/x/${id}`)).toBe(id);
  expect(storeId(`https://evil.example/detail/level-up/${id}`)).toBe(null);
  expect(storeId("https://chromewebstore.google.com/")).toBe(null);
});
