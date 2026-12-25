/** The profiles and the extensions as Acta keeps them: found, agreed to, installed, updated. */
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { Store } from "../../src/core/store/store.ts";
import { zip } from "../../src/main/client-doc/zip.ts";
import { type Installed, SetupBook } from "../../src/main/web/browser-setup.ts";
import { ExtensionLibrary, isNewer, newVersions } from "../../src/main/web/extensions/library.ts";
import { forgetExtensions, forgetProfiles, ProfileFolder } from "../../src/main/web/profiles.ts";
import { type Found, PROFILES_MAX } from "../../src/shared/browser-setup.ts";
import { later, openStore, tempDir } from "../helpers.ts";
import { crx, manifestOf, newAuthor } from "./made-up-extension.ts";

const ADMIN = "00112233445566ff";
let store: Store;
let book: SetupBook;
beforeEach(() => {
  store = openStore();
  book = new SetupBook(store, () => {});
  later(() => book.flush());
});

describe("profiles", () => {
  test("are named as the user likes, each name once", () => {
    const admin = book.addProfile("  Admin ") ?? "";
    expect(book.profiles).toEqual([
      { id: "main", name: null },
      { id: admin, name: "Admin" },
    ]);
    expect(book.addProfile("admin")).toBe(null);
    expect(book.addProfile(" ")).toBe(null);
    expect(book.renameProfile(admin, "ADMIN")).toBe(true);
    expect(book.renameProfile("main", "admin")).toBe(false);
    expect(book.renameProfile("main", 'Mine "x"')).toBe(true);
    // In another start too.
    expect(new SetupBook(store, () => {}).profiles.map(({ name }) => name)).toEqual(["Mine x", "ADMIN"]);
  });

  test("the last one used is where a new browser starts, until it is deleted. The first one stays", () => {
    const admin = book.addProfile("Admin") ?? "";
    book.used(admin);
    expect(new SetupBook(store, () => {}).last).toBe(admin);
    expect(book.removeProfile("main")).toBe(false);
    expect(book.removeProfile(admin)).toBe(true);
    expect(book.last).toBe("main");
  });

  test("there is a limit", () => {
    for (let i = 1; i < PROFILES_MAX; i++) expect(book.addProfile(`P${i}`)).not.toBe(null);
    expect(book.addProfile("One more")).toBe(null);
  });

  test("each has a folder of its own, that goes with it at the next start", () => {
    const data = tempDir();
    const main = new ProfileFolder(data, "browser");
    const other = new ProfileFolder(data, "browser", ADMIN);
    expect(other.path).toBe(path.join(data, "agent-browser", "profiles", ADMIN, "1"));
    for (const { path: at } of [main, other]) fs.mkdirSync(at, { recursive: true });
    // Clearing the first leaves the others and the extensions.
    fs.mkdirSync(path.join(data, "agent-browser", "extensions"));
    main.renew();
    expect(fs.readdirSync(path.join(data, "agent-browser")).toSorted()).toEqual(["1", "2", "extensions", "profiles"]);
    forgetProfiles(data, ["main", ADMIN]);
    expect(fs.existsSync(other.path)).toBe(true);
    forgetProfiles(data, ["main"]);
    expect(fs.existsSync(other.path)).toBe(false);
    expect(fs.existsSync(main.path)).toBe(true);
  });
});

test("a profile is an id, never a way elsewhere", () => {
  for (const id of ["../..", "..", "", "4f", "main/.."]) {
    expect(() => new ProfileFolder(tempDir(), "browser", id)).toThrow("not a profile");
  }
});

test("what removed extensions kept goes from the profiles that are not open", () => {
  const data = tempDir();
  const [gone, stays] = ["a".repeat(32), "b".repeat(32)];
  const [main, admin] = [new ProfileFolder(data, "browser"), new ProfileFolder(data, "browser", ADMIN)];
  for (const { path: at } of [main, admin]) {
    for (const id of [gone, stays]) {
      fs.mkdirSync(path.join(at, "Local Extension Settings", id), { recursive: true });
      fs.mkdirSync(path.join(at, "IndexedDB", `chrome-extension_${id}_0.indexeddb.leveldb`), { recursive: true });
    }
    fs.mkdirSync(path.join(at, "IndexedDB", "https_example.com_0.indexeddb.leveldb"));
  }
  forgetExtensions(data, (id) => id === gone, new Set([main.path]));
  const left = (at: string) => fs.readdirSync(at, { recursive: true }).length;
  expect(left(main.path)).toBe(7);
  expect(left(admin.path)).toBe(5);
  expect(fs.existsSync(path.join(admin.path, "Local Extension Settings", stays))).toBe(true);
  expect(fs.existsSync(path.join(admin.path, "Local Extension Settings", gone))).toBe(false);
});

test("settings beyond the limit stay with each profile, from then on", () => {
  const id = "a".repeat(32);
  book.install({ id, off: [] } as unknown as Installed);
  expect(book.keepSettings(id, { local: { theme: "dark" }, sync: {} })).toBe(true);
  expect(book.keepSettings(id, { local: { all: "x".repeat(3 * 1024 * 1024) }, sync: {} })).toBe(false);
  expect(book.keepSettings(id, { local: { theme: "light" }, sync: {} })).toBe(false);
  book.flush();
  expect(new SetupBook(store, () => {}).kept(id)).toMatchObject({ settings: null, apart: true });
});

describe("extensions", () => {
  const author = newAuthor();
  const { id } = crx(Buffer.alloc(0), { author });
  const packed = (version: string, more: object = {}) =>
    crx(zip([["manifest.json", manifestOf({ version, ...more })]]), { author }).file;
  /** What the store has now. */
  let inStore: { version: string; file: Buffer } | null;
  let asked: URL[];
  let running: string[];
  let forgotten: string[];
  let library: ExtensionLibrary;
  let dir: string;
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    asked = [];
    running = [];
    forgotten = [];
    inStore = { version: "1.0", file: packed("1.0") };
    dir = path.join(tempDir(), "extensions");
    library = new ExtensionLibrary({
      ...{ dir, book, chrome: "150", language: () => "en", changed() {} },
      runs: (_id, folder) => running.includes(folder.split("-")[0] ?? ""),
      forget: async ({ id }) => void forgotten.push(id),
      fetch: async (address) => {
        const url = new URL(address);
        asked.push(url);
        if (!inStore) return new Response(null, { status: 204 });
        if (url.searchParams.get("response") === "redirect") return new Response(new Uint8Array(inStore.file));
        return new Response(
          `<gupdate><app appid="${id}" status="ok"><updatecheck status="ok" version="${inStore.version}"/></app></gupdate>`,
        );
      },
    });
  });
  const tokenOf = (answer: Found) => ("found" in answer ? answer.found.token : JSON.stringify(answer));
  const installed = async () => library.install(tokenOf(await library.find(id)));
  const versions = () =>
    fs
      .readdirSync(path.join(dir, id))
      .map((folder) => folder.split("-")[0])
      .toSorted();

  test("nothing is written before the user agrees, and only to what they were shown", async () => {
    const answer = await library.find(`https://chromewebstore.google.com/detail/x/${id}`);
    expect(answer).toMatchObject({ found: { name: "Level for tests", version: "1.0", access: [], replaces: null } });
    expect(fs.existsSync(dir)).toBe(false);
    expect(library.install("another")).toBe(false);
    // Asked again: the first answer is no longer on screen.
    expect(library.install(tokenOf(answer))).toBe(false);
    expect(await installed()).toBe(true);
    expect(book.extensions.map((one) => [one.id, one.version, one.source])).toEqual([[id, "1.0", "store"]]);
    expect(versions()).toEqual(["1.0"]);
  });

  test("what cannot be installed says why", async () => {
    expect(await library.find("https://example.com")).toEqual({ problem: "address" });
    inStore = { version: "1", file: crx(zip([["manifest.json", manifestOf()]])).file };
    // Another extension than the one asked for.
    expect(await library.find(id)).toEqual({ problem: "damaged" });
    inStore = { version: "1", file: packed("1", { manifest_version: 2 }) };
    expect(await library.find(id)).toEqual({ problem: "old" });
    // From the store, without a signature.
    inStore = { version: "1", file: zip([["manifest.json", manifestOf()]]) };
    expect(await library.find(id)).toEqual({ problem: "damaged" });
    inStore = null;
    expect(await library.find(id)).toEqual({ problem: "unknown" });
  });

  test("a new version installs by itself, keeps its exceptions, and waits for what runs", async () => {
    await installed();
    book.change(id, { off: ["4f"] });
    running = ["1.0"];
    inStore = { version: "1.1", file: packed("1.1") };
    await library.update(false);
    expect(book.extension(id)).toMatchObject({ version: "1.1", off: ["4f"], waiting: null });
    expect(versions()).toEqual(["1.0", "1.1"]);
    running = [];
    library.tidy();
    expect(versions()).toEqual(["1.1"]);
    // Once a day, unless the user asks.
    const before = asked.length;
    await library.update(false);
    expect(asked.length).toBe(before);
    await library.update(true);
    expect(asked.length).toBe(before + 1);
  });

  test("one that asks for more waits for the user, and an older one never comes", async () => {
    await installed();
    inStore = { version: "2.0", file: packed("2.0", { host_permissions: ["<all_urls>"] }) };
    await library.update(true);
    expect(book.extension(id)).toMatchObject({ version: "1.0", waiting: { version: "2.0", access: "all" } });
    // Yet another one by the time they agree: they are asked again.
    inStore = { version: "2.1", file: packed("2.1", { host_permissions: ["<all_urls>"], permissions: ["debugger"] }) };
    expect(await library.allow(id)).toBe(false);
    expect(book.extension(id)).toMatchObject({ version: "1.0", waiting: { version: "2.1", missing: ["debugger"] } });
    expect(await library.allow(id)).toBe(true);
    expect(book.extension(id)).toMatchObject({ version: "2.1", waiting: null });
    inStore = { version: "1.9", file: packed("1.9") };
    await library.update(true);
    expect(book.extension(id)?.version).toBe("2.1");
  });

  test("from a file: the same one when it comes again, never updated, gone with its settings", async () => {
    const file = path.join(tempDir(), "made-up.zip");
    fs.writeFileSync(file, zip([["manifest.json", manifestOf()]]));
    expect(library.install(tokenOf(await library.findFile(file)))).toBe(true);
    const [first] = book.extensions;
    fs.writeFileSync(file, zip([["manifest.json", manifestOf({ version: "1.2" })]]));
    const again = await library.findFile(file);
    expect(again).toMatchObject({ found: { version: "1.2", replaces: "1.0" } });
    library.install(tokenOf(again));
    expect(book.extensions.map((one) => [one.id, one.version])).toEqual([[first?.id, "1.2"]]);
    await library.update(true);
    expect(asked).toEqual([]);

    const one = first?.id ?? "";
    book.keepSettings(one, { local: { theme: "dark" }, sync: {} });
    book.flush();
    expect(new SetupBook(store, () => {}).kept(one).settings?.local).toEqual({ theme: "dark" });
    await library.remove(one);
    expect(forgotten).toEqual([one]);
    expect(book.extensions).toEqual([]);
    expect(new SetupBook(store, () => {}).kept(one).settings).toBe(null);
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  test("the same version again, with other files: they are there once nothing runs the first", async () => {
    await installed();
    const first = book.extension(id)?.folder;
    running = ["1.0"];
    inStore = { version: "1.0", file: packed("1.0", { permissions: ["tabs"] }) };
    await installed();
    const next = book.extension(id);
    expect(next?.folder).not.toBe(first);
    expect(versions()).toEqual(["1.0", "1.0"]);
    const written = fs.readFileSync(path.join(library.folder(next as Installed), "manifest.json"), "utf8");
    expect(JSON.parse(written).permissions).toEqual(["tabs"]);
    running = [];
    library.tidy();
    expect(fs.readdirSync(path.join(dir, id))).toEqual([next?.folder]);
  });

  test("a search that failed is tried again, and says when a new version could not be had", async () => {
    await installed();
    const had = inStore;
    inStore = null;
    // An answer without its extensions.
    expect(await library.update(true)).toBe(true);
    book.checked(0);
    inStore = { version: "3.0", file: Buffer.from("not a package") };
    expect(await library.update(false)).toBe(false);
    expect(book.extension(id)?.version).toBe("1.0");
    inStore = had;
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 25 * 3_600_000);
    const before = asked.length;
    await library.update(false);
    expect(asked.length).toBe(before + 1);
  });

  test("a file that cannot be read is not the store's fault", async () => {
    expect(await library.findFile(path.join(tempDir(), "none.zip"))).toEqual({ problem: "damaged" });
  });

  test("versions compare by their numbers, and the store's answer is read", () => {
    expect(isNewer("1.10", "1.9")).toBe(true);
    expect(isNewer("1.0.0", "1")).toBe(false);
    expect(isNewer("4.1.3", "4.1.2.9")).toBe(true);
    expect(newVersions(`<app appid="${id}"><updatecheck status="noupdate"/></app>`).size).toBe(0);
  });
});
