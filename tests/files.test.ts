import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import * as content from "../src/core/files/content.ts";
import { FOUND_MAX, findIn, placesOf } from "../src/core/files/find.ts";
import { parseIgnore, verdict } from "../src/core/files/ignore.ts";
import { imageHeader } from "../src/core/files/image.ts";
import { leadsHere } from "../src/core/files/links.ts";
import { listFolder, rank, runsAsProgram, walk } from "../src/core/files/tree.ts";
import { TestRepo } from "./git/repo.ts";
import { tempDir } from "./helpers.ts";

const { LineIndex, LINE_CUT, readLines, viewFile } = content;

function folder(files: Record<string, string | Buffer> = {}): string {
  const dir = fs.realpathSync(tempDir());
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  return dir;
}

/** A junction on Windows, where a link needs a privilege. */
const linkDir = (target: string, link: string) => fs.symlinkSync(target, link, "junction");

// ---- ignore rules ----

test("a pattern matches as git reads it", () => {
  // Pattern, path, folder, expected.
  const cases: [string, string, boolean, boolean | null][] = [
    ["target/", "target", true, true],
    ["target/", "target", false, null],
    ["target/", "a/target", true, true],
    ["/target", "a/target", true, null],
    ["a/b", "x/a/b", false, null],
    ["*.log", "x/a.log", false, true],
    ["*.log\n!keep.log", "keep.log", false, false],
    ["doc/*.txt", "doc/a.txt", false, true],
    ["doc/*.txt", "doc/x/a.txt", false, null],
    ["**/foo/bar", "x/y/foo/bar", false, true],
    ["a/**/b", "a/b", false, true],
    ["a/**/b", "a/x/y/b", false, true],
    ["logs/**", "logs", true, null],
    ["logs/**", "logs/x", false, true],
    ["**/logs/**", "logs/x", false, true],
    ["a/**/logs/**", "a/logs/x", false, true],
    ["**/logs/**", "logs", true, null],
    ["file?.[ch]", "file1.c", false, true],
    ["file[!0-9]", "file1", false, null],
    ["file[!0-9]", "filex", false, true],
    ["[]a]x", "]x", false, true],
    ["[[:digit:]]x", "1x", false, true],
    ["[z", "[z", false, null],
    ["# note", "# note", false, null],
    ["\\#note", "#note", false, true],
    ["\\!note", "!note", false, true],
    ["name  ", "name", false, true],
    ["name\\ ", "name ", false, true],
    ["crlf\r", "crlf", false, true],
    ["*a*b*c", "xaybzc", false, true],
    ["*a*b*c", "xaybz", false, null],
    ["*", "x", false, true],
    ["/", "x", true, null],
    ["Name", "name", false, null],
    [".*", ".env", false, true],
  ];
  for (const [text, file, isDir, expected] of cases) {
    expect(verdict(parseIgnore(text, false), file.split("/"), isDir), `${text} on ${file}`).toBe(expected);
  }
  expect(verdict(parseIgnore("NAME\n", true), ["name"], false)).toBe(true);
});

test("a pattern made to backtrack is matched at once", () => {
  const start = Date.now();
  const rules = parseIgnore(`${"*a".repeat(40)}b\n${"**/a/".repeat(20)}b\n`);
  expect(verdict(rules, Array(200).fill("a"), false)).toBeNull();
  expect(verdict(rules, ["a".repeat(250)], false)).toBeNull();
  expect(Date.now() - start).toBeLessThan(1_000);
});

test("the rules agree with git's own reading", async () => {
  const r = new TestRepo();
  r.write(".gitignore", "*.log\n!keep.log\n/build\nout/\n**/tmp/*.x\ndeep/**/z\n[Cc]ache\n");
  r.write("sub/.gitignore", "!a.log\nlocal.*\n/only\n");
  const files = `a.log keep.log build/x sub/build/y sub/a.log sub/local.txt sub/only sub/x/only sub/x/b.log out/1
    sub/out/2 q/tmp/a.x tmp/b.x tmp/c/d.x deep/z deep/1/2/z Cache/1 cache2 plain.txt`.split(/\s+/);
  for (const file of files) r.write(file, "x");
  const seen = r.git("ls-files", "-z", "--others", "--exclude-standard").split("\0").filter(Boolean).sort();
  expect((await walk(r.dir)).files.sort()).toEqual(seen);
});

// ---- the tree ----

test("a listing hides what git ignores", async () => {
  const r = new TestRepo();
  r.write(".gitignore", "target/\n*.log\n!keep.log\n");
  r.write("sub/.gitignore", "local.txt\n");
  fs.writeFileSync(path.join(r.dir, ".git", "info", "exclude"), "secret.txt\n");
  const files = `target/debug/app a.log keep.log secret.txt file10.txt file2.txt File3.txt .github/ci.yml sub/local.txt
    sub/kept.txt src/main.rs`.split(/\s+/);
  for (const file of files) r.write(file, "x");
  const names = async (rel: string, dir = r.dir) => (await listFolder(dir, rel)).map(({ name }) => name);
  expect(await names("")).toEqual([
    ...[".github", "src", "sub"],
    ...[".gitignore", "file2.txt", "File3.txt", "file10.txt", "keep.log"],
  ]);
  const all = await listFolder(r.dir, "", true);
  expect(all).toContainEqual({ name: "target", kind: "dir", ignored: true });
  expect(all).toContainEqual({ name: "a.log", kind: "file", ignored: true });
  expect(all).toContainEqual({ name: "secret.txt", kind: "file", ignored: true });
  expect(all).toContainEqual({ name: "keep.log", kind: "file" });
  expect(all.map(({ name }) => name)).not.toContain(".git");
  expect(await names("sub")).toEqual([".gitignore", "kept.txt"]);
  // The rules of the folders above count in a folder opened below them.
  expect(await names("", path.join(r.dir, "sub"))).toEqual([".gitignore", "kept.txt"]);
  expect(await listFolder(r.dir, "target", true)).toEqual([{ name: "debug", kind: "dir", ignored: true }]);
  expect(await listFolder(r.dir, "target/debug", true)).toEqual([{ name: "app", kind: "file", ignored: true }]);
  expect(await listFolder(r.dir, "target")).toEqual([]);

  const found = await walk(r.dir);
  expect(found.capped).toBe(false);
  expect(found.files.sort()).toEqual([
    ...[".github/ci.yml", ".gitignore", "File3.txt", "file10.txt", "file2.txt", "keep.log"],
    ...["src/main.rs", "sub/.gitignore", "sub/kept.txt"],
  ]);
  const everything = (await walk(r.dir, true)).files;
  expect(everything).toContain("target/debug/app");
  expect(everything.filter((file) => file.startsWith(".git/"))).toEqual([]);
  expect((await walk(r.dir, false, 0)).capped).toBe(true);
});

test("outside a repository nothing is hidden", async () => {
  const dir = folder({ ".gitignore": "*.log\n", "a.log": "x" });
  expect(await listFolder(dir, "")).toHaveLength(2);
  expect((await walk(dir)).files).toHaveLength(2);
});

test("a link is listed, never walked, and never leads outside", async () => {
  const r = new TestRepo();
  r.write("real/inside.txt", "x");
  linkDir(path.join(r.dir, "real"), path.join(r.dir, "link"));
  const outside = path.join(r.tmp, "outside");
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, "secret.txt"), "Alexandre's secret");
  linkDir(outside, path.join(r.dir, "away"));
  expect(await listFolder(r.dir, "")).toEqual([
    { name: "away", kind: "dir", link: true },
    { name: "link", kind: "dir", link: true },
    { name: "real", kind: "dir" },
  ]);
  expect((await walk(r.dir)).files).toEqual(["real/inside.txt"]);
  expect(await listFolder(r.dir, "link")).toEqual([{ name: "inside.txt", kind: "file" }]);
  expect((await viewFile(r.dir, "link/inside.txt")).kind).toBe("text");
  const refused = { code: "disk", data: { problem: "outside" } };
  await expect(listFolder(r.dir, "away")).rejects.toMatchObject(refused);
  await expect(viewFile(r.dir, "away/secret.txt")).rejects.toMatchObject(refused);
  await expect(viewFile(r.dir, "../outside/secret.txt")).rejects.toMatchObject(refused);
  await expect(content.readBytes(r.dir, "away/secret.txt", 99)).rejects.toMatchObject(refused);
  await expect(viewFile(r.dir, "a\0b")).rejects.toMatchObject({ code: "invalid" });
});

test("an error of the disk never carries a path", async () => {
  const dir = folder();
  for (const action of [() => listFolder(dir, "no"), () => viewFile(dir, "no")]) {
    await expect(action()).rejects.toMatchObject({ code: "disk", message: "it does not exist" });
  }
});

test("a search puts names first, then short paths", () => {
  const files = ["src/resize/mod.rs", "docs/rsize.md", "src/term/resize.rs", "README.md"];
  const found = rank({ files, capped: false }, "rsize");
  expect(found.total).toBe(3);
  expect(found.matches.map((match) => match.path)).toEqual([
    "docs/rsize.md",
    "src/term/resize.rs",
    "src/resize/mod.rs",
  ]);
  expect(found.matches[0]?.positions).toEqual([5, 6, 7, 8, 9]);
  const one = rank({ files, capped: false }, "R S", 1);
  expect([one.matches.length, one.total]).toEqual([1, 3]);
  expect(rank({ files, capped: false }, "zzz").total).toBe(0);
  expect(rank({ files, capped: false }, " ").total).toBe(0);
});

test("a program is never opened", () => {
  const all = (names: string, test: (name: string) => boolean, expected: boolean) => {
    for (const name of names.split(" ")) expect(test(name), name).toBe(expected);
  };
  const windows = (name: string) => runsAsProgram(name, false, "windows", ".COM;.EXE;.BAT;.CMD");
  all("setup.EXE run.cmd x.ps1 a.lnk go.url trick.exe. tool.jar panel.cpl old.pif help.CHM", windows, true);
  all("app.appref-ms disk.iso disk.vhdx x.settingcontent-ms pkg.msix pkg.appinstaller a.xll", windows, true);
  expect(windows("trick.exe ")).toBe(true);
  all("x.py x.pyw setup.inf x.sct x.rb x.pl", windows, true);
  // Not in this list of what may be typed without its end, and run all the same.
  all("a.js a.vbs a.msc host.rdp x.theme x.msixbundle", windows, true);
  all("notes.md Makefile photo.png", windows, false);
  const macos = (name: string) => runsAsProgram(name, false, "macos");
  all("Acta.app go.command Disk.tool x.fileloc a.jar i.mpkg Do.workflow", macos, true);
  all("x.inetloc x.webloc x.scpt x.prefPane x.dmg x.mobileconfig x.jnlp x.py", macos, true);
  all("notes.md run.sh", macos, false);
  expect(runsAsProgram("tool", true, "macos")).toBe(true);
  const linux = (name: string) => runsAsProgram(name, false, "linux");
  all("acta.desktop Acta.AppImage tool.jar", linux, true);
  expect([linux("run.sh"), runsAsProgram("run.sh", true, "linux")]).toEqual([false, true]);
});

test("a link to another computer is told by its text, never followed", async () => {
  const dir = folder({ "a.txt": "x" });
  expect(await leadsHere(path.join(dir, "a.txt"))).toBe(true);
  if (process.platform === "win32") return;
  fs.symlinkSync("/net/acta-host/share", path.join(dir, "far"));
  fs.symlinkSync("far", path.join(dir, "further"));
  fs.symlinkSync("loop", path.join(dir, "loop"));
  for (const name of ["far", "far/x", "further/x", "loop"]) {
    expect(await leadsHere(path.join(dir, name)), name).toBe(false);
  }
  await expect(viewFile(dir, "far/x")).rejects.toMatchObject({ data: { problem: "outside" } });
  expect(await listFolder(dir, "")).toContainEqual({ name: "far", kind: "file", link: true });
});

// ---- texts ----

test("the bytes of a file bring nothing else of the memory along", async () => {
  const bytes = await content.readBytes(folder({ "a.png": "Alexandre" }), "a.png", 100);
  expect(bytes?.buffer.byteLength).toBe("Alexandre".length);
});

test("a file that grew, looked at twice at once, is indexed once", async () => {
  const block = "x\n".repeat(100_000);
  const dir = folder({ "a.log": block });
  const settled = async () => {
    const view = await viewFile(dir, "a.log");
    return "lines" in view && view.done && view.lines;
  };
  await expect.poll(settled).toBe(100_000);
  fs.appendFileSync(path.join(dir, "a.log"), block);
  await Promise.all([viewFile(dir, "a.log"), viewFile(dir, "a.log"), viewFile(dir, "a.log")]);
  await expect.poll(settled).toBe(200_000);
});

function indexOf(text: string | Buffer, chunk = 1 << 20, bom = false) {
  const bytes = Buffer.from(text);
  const index = new LineIndex(bytes.length, bom);
  for (let at = index.scanned; at < bytes.length; at += chunk) index.feed(bytes.subarray(at, at + chunk));
  return index;
}

/** A file in memory. */
const reader = (text: string | Buffer): content.Reader => {
  const bytes = Buffer.from(text);
  const read = async (buffer: Buffer, offset: number, length: number, position: number) => ({
    bytesRead: bytes.copy(buffer, offset, position, position + length),
    buffer,
  });
  return { read } as unknown as content.Reader;
};

const texts = async (text: string, index: content.LineIndex, from: number, count: number) =>
  (await index.read(reader(text), from, count)).map((line) => line.text);

test("the index counts the lines, in any chunking", () => {
  const cases: [string, number][] = [
    ...([
      ["", 0],
      ["a", 1],
      ["a\n", 1],
      ["a\nb", 2],
      ["a\nb\n", 2],
      ["\n\n", 2],
    ] as [string, number][]),
    ...([
      ["Alexandre\r\nwas here\r\n", 2],
      ["one\n\ntwo\nthree", 4],
    ] as [string, number][]),
  ];
  for (const [text, count] of cases) {
    for (const chunk of [1, 2, 3, 64]) expect(indexOf(text, chunk).lines, JSON.stringify(text)).toBe(count);
  }
  expect(indexOf("\ufeff", 1, true).lines).toBe(0);
});

test("a line is known once its end is", () => {
  const index = new LineIndex(12);
  index.feed(Buffer.from("one\ntw"));
  expect([index.lines, index.done]).toEqual([1, false]);
  index.feed(Buffer.from("o\nthr"));
  expect(index.lines).toBe(2);
  index.feed(Buffer.from("e"));
  expect([index.lines, index.done, index.widest]).toEqual([3, true, 4]);
  // A tab counts four columns.
  expect(indexOf("ab\n\t\tc\nabcd", 2).widest).toBe(9);
  expect(indexOf("abcdefghij\n\t", 3).widest).toBe(10);
});

test("lines are read without their endings, from any place", async () => {
  const text = "\ufefffirst\r\nsecond\n\nfourth, Alexandre\nlast";
  const index = indexOf(text, 1 << 20, true);
  expect(await texts(text, index, 0, 99)).toEqual(["first", "second", "", "fourth, Alexandre", "last"]);
  expect(await texts(text, index, 1, 2)).toEqual(["second", ""]);
  expect(await texts(text, index, 4, 5)).toEqual(["last"]);
  expect(await texts(text, index, 5, 5)).toEqual([]);

  const many = Array.from({ length: 785 }, (_, i) => `line ${i} for Alexandre`);
  for (const chunk of [7, 4096]) {
    const sparse = indexOf(`${many.join("\n")}\n`, chunk);
    expect(sparse.lines).toBe(785);
    for (const i of [0, 1, 255, 256, 517, 784]) {
      expect(await texts(`${many.join("\n")}\n`, sparse, i, 1)).toEqual([many[i]]);
    }
    expect(await texts(`${many.join("\n")}\n`, sparse, 254, 4)).toEqual(many.slice(254, 258));
  }
});

test("a very long line is cut, and those after it are found", async () => {
  const wide = "é".repeat(LINE_CUT + 50);
  const text = `${`${wide}\n`.repeat(3)}short`;
  const lines = await indexOf(text).read(reader(text), 0, 9);
  expect(lines.map((line) => [line.text.length, line.cut])).toEqual([
    ...Array(3).fill([LINE_CUT, true]),
    ...[[5, undefined]],
  ]);
  const long = "Alexandre,".repeat(400_000);
  const file = `first\n${long}\nafter\nlast`;
  let bytes = 0;
  const counted: content.Reader = {
    read: (async (buffer: Buffer, offset: number, length: number, position: number) => {
      bytes += length;
      return { bytesRead: Buffer.from(file.slice(position, position + length)).copy(buffer, offset), buffer };
    }) as unknown as content.Reader["read"],
  };
  const all = await indexOf(file).read(counted, 0, 4);
  expect(all.map((line) => line.text.slice(0, 9))).toEqual(["first", "Alexandre", "after", "last"]);
  expect(all[1]).toMatchObject({ cut: true });
  // Jumped over, not read through.
  expect(bytes).toBeLessThan(200_000);
  expect((await indexOf(long).read(reader(long), 0, 1))[0]).toMatchObject({ cut: true });
  // Not in the middle of a character.
  const faces = "😀".repeat(LINE_CUT);
  const odd = `a${faces}`;
  expect((await indexOf(odd).read(reader(odd), 0, 1))[0]?.text.isWellFormed()).toBe(true);
});

const done = async (dir: string, name: string) => {
  await expect.poll(async () => (await viewFile(dir, name)) as { done?: boolean }).toMatchObject({ done: true });
  return (await viewFile(dir, name)) as Extract<content.FileView, { kind: "text" }>;
};

test("an appended file is read on, an edited one again", async () => {
  const lines = Array.from({ length: 2_000 }, (_, i) => `Alexandre ${i}\n`);
  const dir = folder({ "app.log": lines.join("") });
  const write = (text: string) => fs.writeFileSync(path.join(dir, "app.log"), text);
  const first = await done(dir, "app.log");
  expect(first.lines).toBe(2_000);
  fs.appendFileSync(path.join(dir, "app.log"), "more\nand more");
  const second = await done(dir, "app.log");
  expect(second).toMatchObject({ generation: first.generation, lines: 2_002 });
  expect(await readLines(dir, "app.log", second.generation, 1_999, 9)).toEqual([
    ...[{ text: "Alexandre 1999" }, { text: "more" }, { text: "and more" }],
  ]);
  write(lines.toSpliced(1_000, 0, "inserted\n").join("").padEnd(40_000, "x"));
  const third = await done(dir, "app.log");
  expect(third.generation).not.toBe(first.generation);
  // Lines of the text that was there before.
  expect(await readLines(dir, "app.log", first.generation, 0, 1)).toEqual([]);
  expect(await readLines(dir, "app.log", third.generation, 1_000, 1)).toEqual([{ text: "inserted" }]);
  await expect(readLines(dir, "app.log", third.generation, -1, 1)).rejects.toMatchObject({ code: "invalid" });
});

test("the viewer tells what a file is", async () => {
  const cut = `${"a".repeat(8 * 1024 - 1)}é${"b".repeat(3 * 1024 * 1024)}`;
  const dir = folder({
    "bom.txt": "\ufeffAlexandre\r\nline 2\n",
    "nul.bin": "abc\0def",
    "latin.txt": Buffer.from("caf\xe9\n", "latin1"),
    "big.txt": cut,
    empty: "",
  });
  fs.mkdirSync(path.join(dir, "sub"));
  const bom = await done(dir, "bom.txt");
  expect(bom).toMatchObject({ kind: "text", size: 21, lines: 2 });
  expect(await readLines(dir, "bom.txt", bom.generation, 0, 1)).toEqual([{ text: "Alexandre" }]);
  expect(await content.readText(dir, "bom.txt", 99)).toBe("Alexandre\r\nline 2\n");
  expect(await content.readText(dir, "bom.txt", 20)).toBeNull();
  expect(await viewFile(dir, "nul.bin")).toMatchObject({ kind: "binary", size: 7 });
  expect(await viewFile(dir, "latin.txt")).toMatchObject({ kind: "not_utf8", size: 5 });
  expect(await done(dir, "big.txt")).toMatchObject({ kind: "text", lines: 1, size: Buffer.byteLength(cut) });
  expect(await done(dir, "empty")).toMatchObject({ kind: "text", lines: 0 });
  expect(await viewFile(dir, "sub")).toMatchObject({ kind: "not_a_file" });
  expect(await content.readStart(dir, "nul.bin", 100)).toBeNull();
  expect(await content.readStart(dir, "bom.txt", 6)).toEqual({ text: "\ufeffAle", cut: true });
});

test.skipIf(process.platform === "win32")("a pipe is never opened", async () => {
  const dir = folder();
  execFileSync("mkfifo", [path.join(dir, "pipe"), path.join(dir, ".gitignore")]);
  expect((await viewFile(dir, "pipe")).kind).toBe("not_a_file");
  await expect(content.readBytes(dir, "pipe", 99)).rejects.toMatchObject({ code: "invalid" });
  const r = new TestRepo();
  execFileSync("mkfifo", [path.join(r.dir, ".gitignore")]);
  expect(await listFolder(r.dir, "")).toEqual([{ name: ".gitignore", kind: "file" }]);
});

// ---- images ----

const hex = (text: string, length = 64) =>
  Buffer.concat([Buffer.from(text.replace(/\s/g, ""), "hex"), Buffer.alloc(length)]);
const PNG = (width: string, height: string) => hex(`89504e470d0a1a0a 0000000d 49484452 ${width} ${height}`);

test("an image tells its size before it is decoded", () => {
  const cases: [string, Buffer, unknown][] = [
    ["png", PNG("00000008", "00000006"), { type: "image/png", width: 8, height: 6 }],
    ["gif", hex("474946383961 0800 0600"), { type: "image/gif", width: 8, height: 6 }],
    ["bmp", hex(`424d ${"00".repeat(12)} 28000000 08000000 faffffff`), { type: "image/bmp", width: 8, height: 6 }],
    ["jpeg", hex("ffd8 ffe0 0004 0000 ffc0 0011 08 0006 0008"), { type: "image/jpeg", width: 8, height: 6 }],
    [
      "webp",
      hex(`52494646 00000000 57454250 56503858 ${"00".repeat(8)} 070000 050000`),
      { type: "image/webp", width: 8, height: 6 },
    ],
    [
      "lossless",
      hex("52494646 00000000 57454250 5650384c 00000000 2f 07400100"),
      { width: 8, height: 6, type: "image/webp" },
    ],
    ["a photo with a long header", hex("ffd8 ffe1 ffff"), "more"],
    ["text", Buffer.from("just a text that is long enough"), null],
    ["no size", PNG("00000000", "00000006"), null],
  ];
  for (const [name, bytes, expected] of cases) expect(imageHeader(bytes), name).toEqual(expected);
});

test("an image that would fill the memory is not shown", async () => {
  const dir = folder({
    "ok.png": PNG("00000008", "00000006"),
    "bomb.png": PNG("00007fff", "00007fff"),
    "wide.png": PNG("00010000", "00000001"),
  });
  expect(await viewFile(dir, "ok.png")).toMatchObject({ kind: "image", type: "image/png", width: 8, height: 6 });
  for (const name of ["bomb.png", "wide.png"]) expect((await viewFile(dir, name)).kind).toBe("too_large");
});

// ---- find and copy ----

const find = (text: string, query: string, signal = new AbortController().signal) =>
  findIn(reader(text), {
    ...{ query, signal, from: 0, to: Buffer.byteLength(text) },
    cut: { characters: LINE_CUT, bytes: LINE_CUT * 4 },
  });

test("a text is found whatever its case, by line and column", async () => {
  const found = await find("Alexandre\r\nÉté alexandre ALEXANDRE\n\n\nalexandre", "alexandre");
  expect(found).toEqual({
    matches: [
      [0, 0],
      [1, 4],
      [1, 14],
      [4, 0],
    ],
    capped: false,
  });
  expect((await find("un été, un ÉTÉ", "ÉTÉ")).matches).toEqual([
    [0, 3],
    [0, 11],
  ]);
  expect((await find("aaaa", "aa")).matches).toEqual([
    [0, 0],
    [0, 2],
  ]);
  expect((await find("a\nb", "")).matches).toEqual([]);
  // A letter whose small form is longer does not move what follows it.
  expect(placesOf("İİ Alexandre", "alex")).toEqual([3]);
});

test("a search passes over the chunks of a large file and the end of a very long line", async () => {
  const wide = `${"é".repeat(LINE_CUT - 5)}needle${"x".repeat(5 * 1024 * 1024)}needle\nneedle\n`;
  // The first one starts in what is drawn and ends after it.
  expect((await find(wide, "needle")).matches).toEqual([[1, 0]]);
  const long = `${"line\n".repeat(900_000)}needle`;
  expect((await find(long, "needle")).matches).toEqual([[900_000, 0]]);
  const many = await find("x\n".repeat(FOUND_MAX + 1), "x");
  expect(many.matches).toHaveLength(FOUND_MAX);
  expect(many.capped).toBe(true);
  await expect(find("x", "x", AbortSignal.abort())).rejects.toThrow();
});

const asked = (query: string) => ({ query, viewer: "v" });
test("another search in the same file ends the one before", async () => {
  const dir = folder({ "a.txt": "line\n".repeat(3_000_000) });
  const { generation } = await done(dir, "a.txt");
  const [first, second] = [1, 2].map((n) =>
    content.findText(dir, "a.txt", generation, asked(n === 1 ? "none" : "absent")),
  );
  expect(await first).toBeNull();
  expect((await second)?.matches).toEqual([]);
  expect(await content.findText(dir, "a.txt", generation + 1, asked("line"))).toBeNull();
  // The same file open twice: each has its own.
  const both = ["a", "b"].map((viewer) => content.findText(dir, "a.txt", generation, { query: "absent", viewer }));
  expect((await Promise.all(both)).every((found) => found?.matches.length === 0)).toBe(true);
});

test("a selection is read from the disk, from any line to any other", async () => {
  const lines = Array.from({ length: 2_000 }, (_, i) => `Alexandre ${i}`);
  const dir = folder({ "a.txt": `\ufeff${lines.join("\r\n")}`, "wide.txt": `${"x".repeat(200_000)}\nend` });
  const { generation } = await done(dir, "a.txt");
  const span = (from: [number, number], to: [number, number], max = 1 << 20) =>
    content.readSpan(dir, "a.txt", generation, {
      ...{ from: { line: from[0], column: from[1] }, to: { line: to[0], column: to[1] }, max },
    });
  expect(await span([0, 0], [0, 9])).toEqual({ text: "Alexandre" });
  expect(await span([0, 10], [2, 4])).toEqual({ text: "0\nAlexandre 1\nAlex" });
  expect(await span([700, 0], [1_999, 99])).toEqual({ text: lines.slice(700).join("\n") });
  expect(await span([0, 0], [1_000, 0], 100)).toEqual({ problem: "too_large" });
  const other = { from: { line: 0, column: 0 }, to: { line: 0, column: 9 }, max: 100 };
  expect(await content.readSpan(dir, "a.txt", generation + 1, other)).toEqual({ problem: "changed" });
  await expect(span([-1, 0], [1, 0])).rejects.toMatchObject({ code: "invalid" });
  // A line cut on screen is copied whole when the selection goes past it.
  const wide = await done(dir, "wide.txt");
  const past = { from: { line: 0, column: 0 }, to: { line: 1, column: 3 }, max: 1 << 20 };
  expect(await content.readSpan(dir, "wide.txt", wide.generation, past)).toEqual({
    text: expect.stringMatching(/^x{200000}\nend$/),
  });
});
