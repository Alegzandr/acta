import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { canonical, contains, isProbeSafe, normalize, same } from "../src/core/folder-path.ts";
import { ancestors, LINK_INDEX_FILE, readLinkIndex, writeLinkIndex } from "../src/core/link-index.ts";
import { tempDir } from "./helpers.ts";

describe("folder paths", () => {
  it("follow the rules of Windows", () => {
    expect(normalize("windows", "\\\\?\\c:\\Dev\\Acta\\")).toBe("C:\\Dev\\Acta");
    expect(normalize("windows", "\\\\?\\UNC\\server\\share\\x")).toBe("\\\\server\\share\\x");
    expect(normalize("windows", "\\\\?\\C:\\")).toBe("C:\\");
    expect(same("windows", "C:\\Dev\\Acta", "c:/dev/acta")).toBe(true);
    expect(contains("windows", "C:\\Dev", "c:\\dev\\acta\\src")).toBe(2);
    expect(contains("windows", "C:\\Dev", "C:\\Devices")).toBeNull();
    expect(contains("windows", "C:\\", "C:\\Dev")).toBe(1);
  });

  it("follow the rules of Unix", () => {
    expect(normalize("linux", "/home/alexandre/acta/")).toBe("/home/alexandre/acta");
    expect(normalize("linux", "/")).toBe("/");
    // A backslash is an ordinary character there.
    expect(normalize("linux", "/tmp/a\\")).toBe("/tmp/a\\");
    expect(same("linux", "/home/Alexandre", "/home/alexandre")).toBe(false);
    expect(same("macos", "/Users/Alexandre", "/users/alexandre")).toBe(true);
    expect(contains("linux", "/home/alexandre", "/home/alexandre/acta")).toBe(2);
    expect(contains("linux", "/home/alex", "/home/alexandre")).toBeNull();
    expect(contains("linux", "/", "/home")).toBe(0);
  });

  it("resolve an existing folder", () => {
    const dir = path.join(tempDir(), "Acta");
    fs.mkdirSync(dir);
    const stored = canonical(`${dir}${path.sep}..${path.sep}Acta${path.sep}`);
    expect(path.basename(stored)).toBe("Acta");
    expect(canonical(stored)).toBe(stored);
    expect(() => canonical(path.join(dir, "missing"))).toThrow();
    fs.writeFileSync(path.join(dir, "file"), "");
    expect(() => canonical(path.join(dir, "file"))).toThrow("not a folder");
  });

  it.each([
    ["C:\\Dev\\Acta", true],
    ["c:/dev", true],
    ["Z:\\", true],
    ["/home/alexandre/acta", true],
    ["/", true],
    ["/home/alexandre/net", true],
    ["/netlify/site", true],
    ["/Networks", true],
    ["\\\\attacker@SSL\\x", false],
    ["\\\\10.0.0.5\\share", false],
    ["\\\\?\\UNC\\server\\share", false],
    ["\\\\?\\C:\\Dev", false],
    ["\\\\.\\pipe\\x", false],
    ["\\??\\UNC\\server\\share", false],
    ["//server/share", false],
    ["/\\server\\share", false],
    ["/net/fileserver/home", false],
    ["/home/../net/fileserver", false],
    ["/./net/fileserver", false],
    ["/home//alexandre", false],
    ["/home/..", false],
    ["/proc/self/root/net/fileserver", false],
    ["/System/Volumes/Data/net/fileserver", false],
    ["/??/UNC/server/share", false],
    ["C:\\Dev\\..\\acta", false],
    ["/home/alexandre/.config/..acta", true],
    ["/net", false],
    ["/Network/Servers/host/x", false],
    ["/network/servers", false],
    ["\\Dev", false],
    ["C:Dev", false],
    ["relative/path", false],
    ["", false],
    ["/home/a\0b", false],
  ])("may look at %j: %s", (text, safe) => {
    expect(isProbeSafe(text)).toBe(safe);
  });
});

describe("the file hooks look at first", () => {
  const read = (dir: string) => fs.readFileSync(path.join(dir, LINK_INDEX_FILE), "utf8");

  it("matches the folders and what is inside them, and holds no path", () => {
    const dir = tempDir();
    writeLinkIndex(dir, "windows", ["C:\\work\\acta"]);
    expect(read(dir)).not.toMatch(/work|acta$/im);
    const index = readLinkIndex(dir);
    expect(index?.empty).toBe(false);
    expect(index?.matches("windows", ["C:\\work\\acta"])).toBe(true);
    expect(index?.matches("windows", ["c:\\WORK\\acta\\crates\\core"])).toBe(true);
    expect(index?.matches("windows", ["C:\\work"])).toBe(false);
    expect(index?.matches("windows", ["C:\\work\\actable"])).toBe(false);
    expect(index?.matches("windows", ["D:\\other", "C:\\elsewhere"])).toBe(false);
  });

  it("splits a path the way its OS does", () => {
    expect(ancestors("windows", "C:\\work\\acta")).toEqual(expect.arrayContaining(["C:\\work", "C:\\"]));
    expect(ancestors("linux", "/srv/a\\b")).toEqual(["/srv/a\\b", "/srv/", "/srv", "/"]);
  });

  it("keeps its salt, and is not rewritten without a change", () => {
    const dir = tempDir();
    writeLinkIndex(dir, "linux", ["/home/alexandre/a"]);
    const first = read(dir);
    const inode = fs.statSync(path.join(dir, LINK_INDEX_FILE), { bigint: true }).ino;
    writeLinkIndex(dir, "linux", ["/home/alexandre/a"]);
    expect(fs.statSync(path.join(dir, LINK_INDEX_FILE), { bigint: true }).ino).toBe(inode);
    writeLinkIndex(dir, "linux", ["/home/alexandre/a", "/home/alexandre/b"]);
    expect(read(dir).split("\n")[1]).toBe(first.split("\n")[1]);
    expect(read(dir).trimEnd().split("\n")).toHaveLength(4);
    const index = readLinkIndex(dir);
    expect(index?.matches("linux", ["/home/alexandre/b/src"])).toBe(true);
    expect(index?.matches("linux", ["/home/Alexandre/b"])).toBe(false);
  });

  it("reads a missing or foreign file as none", () => {
    const dir = tempDir();
    expect(readLinkIndex(dir)).toBeNull();
    fs.writeFileSync(path.join(dir, LINK_INDEX_FILE), "something else\n");
    expect(readLinkIndex(dir)).toBeNull();
  });

  // Written by the Rust app's rule: SHA-256 of the salt then the path, first 16 bytes.
  it("reads the file of Acta 0.7", async () => {
    const { createHash } = await import("node:crypto");
    const salt = Buffer.alloc(16, 7);
    const line = createHash("sha256").update(salt).update("/home/alexandre/a").digest().subarray(0, 16);
    const dir = tempDir();
    fs.writeFileSync(
      path.join(dir, LINK_INDEX_FILE),
      `acta-linked-folders 1\n${salt.toString("hex")}\n${line.toString("hex")}\n`,
    );
    expect(readLinkIndex(dir)?.matches("linux", ["/home/alexandre/a/b"])).toBe(true);
  });
});
