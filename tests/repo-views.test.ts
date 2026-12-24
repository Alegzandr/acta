/** What the Files and Commits views and the viewer work out from what the core says. */
import { expect, test } from "vitest";
import type { Commit } from "../src/core/git/log.ts";
import { diffRows } from "../src/renderer/repo/diff-rows.ts";
import { chipsOf, rootPath, shortPath } from "../src/renderer/repo/history.ts";
import { type Dirs, namedPath, openDirs, visibleRows } from "../src/renderer/repo/tree.ts";
import { translator } from "../src/shared/i18n/index.ts";
import { sizeText } from "../src/shared/i18n/size.ts";
import { parsePreferences } from "../src/shared/preferences.ts";
import { isKept, type Route } from "../src/shared/route.ts";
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
  expect(parsePreferences({ route }).route).toBeNull();
  expect(parsePreferences({ commitsDetails: 0 }).commitsDetails).toBe(0);
  expect(parsePreferences({ commitsDetails: 9999, filesWidth: 1 })).toMatchObject({
    commitsDetails: 520,
    filesWidth: 200,
  });
});
