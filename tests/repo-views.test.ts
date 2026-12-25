/** What the Files and Commits views and the viewer work out from what the core says. */
import { expect, test } from "vitest";
import type { Commit } from "../src/core/git/log.ts";
import type { Marks } from "../src/core/on-disk.ts";
import { changesIn, diffRows, textOf } from "../src/renderer/repo/diff-rows.ts";
import { chipsOf, inFolder, rootPath, shortPath } from "../src/renderer/repo/history.ts";
import { spanOf } from "../src/renderer/repo/selection.ts";
import { changedDirs, type Dirs, isUnder, openDirs, visibleRows } from "../src/renderer/repo/tree.ts";
import { translator } from "../src/shared/i18n/index.ts";
import { sizeText } from "../src/shared/i18n/size.ts";
import { mentionText } from "../src/shared/mention.ts";
import { namedPath } from "../src/shared/named-files.ts";
import { parsePreferences } from "../src/shared/preferences.ts";
import { isKept, type Route, routeKey } from "../src/shared/route.ts";
import { pageOf } from "../src/shared/sessions.ts";

const dir = (name: string) => ({ name, kind: "dir" as const });
const file = (name: string) => ({ name, kind: "file" as const });

test("the tree shows what is open, and says what stands in a folder's place", () => {
  const dirs: Dirs = new Map([
    ["", { stamp: "1", entries: [dir("docs"), dir("src"), dir("wait"), file("a.md")] }],
    ["docs", { stamp: "2", entries: [] }],
    ["src", { stamp: "3", entries: [dir("ui"), file("b.ts")] }],
    ["src/ui", { missing: "outside" }],
    ["closed", { stamp: "4", entries: [file("never")] }],
  ]);
  const open = new Set(["docs", "src", "src/ui", "wait", "gone"]);
  expect(visibleRows(dirs, open).map(({ path, depth, note }) => [path, depth, note])).toEqual([
    ["docs", 0, undefined],
    ["docs/", 1, "empty"],
    ["src", 0, undefined],
    ["src/ui", 1, undefined],
    ["src/ui/", 2, "outside"],
    ["src/b.ts", 1, undefined],
    ["wait", 0, undefined],
    ["a.md", 0, undefined],
  ]);
  // Read again: what is on screen, one not read yet included, one that left the disk not.
  expect(openDirs(dirs, open)).toEqual(["", "docs", "src", "src/ui", "wait"]);
});

test("a tree nests without limit", () => {
  const deep = Array.from({ length: 20_000 }, (_, i) => "d/".repeat(i).slice(0, -1));
  const dirs: Dirs = new Map(deep.slice(0, 300).map((path) => [path, { stamp: "", entries: [dir("d")] }]));
  expect(visibleRows(dirs, new Set(deep.slice(1, 300)))).toHaveLength(300);
});

test("a path named in a document stays in the folder", () => {
  const at = (named: string, base = "docs") => namedPath("/home/alexandre/acta", base, named);
  expect(at("notes.md")).toBe("docs/notes.md");
  expect(at("../src/a.ts#L3")).toBe("src/a.ts");
  expect(at("/home/alexandre/acta/README.md")).toBe("README.md");
  for (const out of [
    "../../x",
    "/etc/passwd",
    "/home/alexandre/acta-other/x",
    "https://example.com/a",
    "a.txt:b",
    "",
  ]) {
    expect(at(out), out).toBeNull();
  }
  expect(namedPath("C:\\work\\acta", "", "C:\\work\\acta\\src\\a.ts")).toBe("src/a.ts");
});

test("a branch and its upstream on one commit are one chip, the current branch first", () => {
  const t = translator("en");
  const commit = {
    refs: [
      { kind: "tag", name: "v1" },
      { kind: "remote", name: "origin/main" },
      { kind: "remote", name: "origin/old" },
      { kind: "branch", name: "main" },
    ],
  } as Commit;
  const refs = { head: null, branch: "main", refs: [], upstreams: { main: "origin/main" }, shallow: [] };
  expect(chipsOf(t, commit, refs)).toEqual([
    { name: "main", kind: "branch", head: true, upstream: "main and origin/main" },
    { name: "v1", kind: "tag" },
    { name: "origin/old", kind: "remote" },
  ]);
  expect(chipsOf(t, commit, { ...refs, upstreams: {} })).toHaveLength(4);
});

test("a history is the folder's until its filter is cleared", () => {
  expect(rootPath("", "")).toBeNull();
  expect(rootPath("app", "")).toBe("app");
  expect(rootPath("app", "src/a.ts")).toBe("app/src/a.ts");
  expect(rootPath("app", null)).toBeNull();
  expect(shortPath("src/a.ts")).toBe("src/a.ts");
  expect(shortPath("crates/acta-app/src/record_page/folders.rs", 26)).toBe("…/record_page/folders.rs");
});

test("a diff is one list of rows with known places", () => {
  const line = (after: number, text = "x") => ({ kind: "added" as const, after, text });
  const { rows, starts, digits, widest } = diffRows({
    hunks: [
      { header: "@@ 1", lines: [line(1), line(2, "\tab")] },
      { header: "@@ 2", lines: [line(1200)] },
    ],
  });
  expect(rows).toHaveLength(5);
  expect(starts).toEqual([0, 28, 48, 68, 104, 124]);
  expect([digits, widest]).toEqual([4, 6]);
});

test("sizes read as file managers show them", () => {
  const en = (bytes: number) => sizeText("en", bytes);
  const MB = 1024 * 1024;
  expect([0, 812, 1023, 1024, 340 * 1024, 2_202_010].map(en)).toEqual([
    ...["0 B", "812 B", "1023 B", "1.0 KB", "340 KB", "2.1 MB"],
  ]);
  expect([12 * MB + 300, 48 * MB, MB - 10, 312 * MB, 3 * 1024 * MB].map(en)).toEqual([
    ...["12 MB", "48 MB", "1.0 MB", "312 MB", "3.0 GB"],
  ]);
  expect([812, 340 * 1024, 2_202_010].map((bytes) => sizeText("fr", bytes))).toEqual([
    ...["812\u202fo", "340\u202fKo", "2,1\u202fMo"],
  ]);
});

test("an open file is never kept in the preferences, and the tool windows follow the page it came from", () => {
  const route: Route = { page: "file", folder: 1, path: "Alexandre.md", from: "T-2" };
  expect(isKept(route)).toBe(false);
  expect(pageOf(route)).toBe("T-2");
  expect(routeKey(route)).toBeNull();
  expect(parsePreferences({ commitsDetails: 0 }).commitsDetails).toBe(0);
  expect(parsePreferences({ commitsDetails: 9999 }).commitsDetails).toBe(520);
});

test("only what changed is one tree, deleted files and whole new folders in it", () => {
  const marks: Marks = {
    ...{ "src/ui/b.ts": { mark: "M" }, "src/a10.ts": { mark: "D" }, "src/a9.ts": { mark: "A" } },
    ...{ new: { mark: "U", isDir: true }, "z.md": { mark: "U" } },
  };
  const read: Dirs = new Map([
    ["", { stamp: "1", entries: [dir("new"), dir("src"), file("unchanged")] }],
    ["src", { stamp: "2", entries: [file("unchanged")] }],
    ["new", { stamp: "3", entries: [dir("deep"), file("c.ts")] }],
  ]);
  const { dirs, folders, added } = changedDirs(marks, read);
  expect(folders).toEqual(["src/ui", "src"]);
  expect(added).toEqual(["new"]);
  const open = new Set([...folders, "new"]);
  expect(visibleRows(dirs, open).map(({ path }) => path)).toEqual([
    ...["new", "new/deep", "new/c.ts", "src", "src/ui", "src/ui/b.ts", "src/a9.ts", "src/a10.ts", "z.md"],
  ]);
  expect(isUnder("new/deep", added)).toBe(true);
  expect(isUnder("newer", added)).toBe(false);
  expect(visibleRows(changedDirs({}, read).dirs, open)).toEqual([]);
});

test("a diff knows where its changes start, and gives the text of a selection", () => {
  const line = (kind: "context" | "added" | "removed", text: string) => ({ kind, text });
  const { rows } = diffRows({
    hunks: [
      { header: "@@ -1 +1 @@", lines: [line("context", "a"), line("removed", "b"), line("added", "c")] },
      { header: "@@ -9 +9 @@", lines: [line("added", "d"), line("context", "e"), line("added", "f")] },
    ],
  });
  expect(changesIn(rows)).toEqual([2, 5, 7]);
  const text = (row: number) => textOf(rows[row] as (typeof rows)[number]);
  expect(spanOf(rows.length, text, { row: 1, column: 0 }, { row: 3, column: 1 })).toBe("a\nb\nc");
  expect(spanOf(3, () => "Alexandre", { row: 0, column: 4 }, { row: 1, column: 4 })).toBe("andre\nAlex");
  expect(spanOf(3, () => "Alexandre", { row: 1, column: 4 }, { row: 1, column: 6 })).toBe("an");
  expect(spanOf(2, () => "Alexandre", { row: 1, column: 0 }, { row: 5, column: 1 })).toBe("Alexandre");
});

test("a path of the repository is named from the folder, or is not in it", () => {
  expect(inFolder("", "a/b.ts")).toBe("a/b.ts");
  expect(inFolder("app", "app/b.ts")).toBe("b.ts");
  expect(inFolder("app", "apps/b.ts")).toBeNull();
});

test("a mention is typed as Claude Code reads it, and never presses a key", () => {
  const text = (path: string, cwd: string | null, platform = "linux") => mentionText({ path }, cwd, platform);
  expect(text("/work/acta/src/a.ts", "/work/acta")).toBe("@src/a.ts ");
  expect(text("/work/acta/my notes/a.md", "/work/acta/")).toBe('@"my notes/a.md" ');
  expect(text("/work/acta", "/work/acta")).toBe("@. ");
  expect(text("/work/acta-2/a.ts", "/work/acta")).toBe("@/work/acta-2/a.ts ");
  expect(text("/work/Acta/a.ts", "/work/acta")).toBe("@/work/Acta/a.ts ");
  expect(text("/work/a.ts", null)).toBe("@/work/a.ts ");
  expect(text("C:\\Work\\acta\\src\\a.ts", "c:\\work\\acta", "win32")).toBe("@src/a.ts ");
  expect(text("D:\\a.ts", "C:\\work", "win32")).toBe("@D:\\a.ts ");
  for (const name of ["a\nrm", "a\u001b[A", "a\u007f", 'a"b', "a\u2028b"])
    expect(text(`/w/${name}`, "/w"), name).toBeNull();
  expect(mentionText({ commit: "0123456789abcdef0123" }, null, "linux")).toBe("commit 0123456789ab ");
});
