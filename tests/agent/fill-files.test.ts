/** The files `fill` reads by itself: Claude Code's deny rules, and what is refused whatever they say. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, test } from "vitest";
import { DenyRules, settingsSources } from "../../src/core/agent/fill/deny.ts";
import { FileReader, type ReaderPlaces } from "../../src/core/agent/fill/file.ts";
import { currentOs } from "../../src/core/paths.ts";
import { refusal, tempDir } from "../helpers.ts";

const isWindows = currentOs === "windows";
let base = "";
let root = "";
let home = "";
beforeEach(() => {
  base = fs.realpathSync.native(tempDir());
  root = path.join(base, "repo");
  home = path.join(base, "home");
  for (const dir of ["repo/.claude", "repo/docs", "repo/.git", "home/.claude", "home/.ssh", "data"]) {
    fs.mkdirSync(path.join(base, dir), { recursive: true });
  }
});

describe("deny rules", () => {
  const rules = (managedDir: string | null = null) => {
    const dirs = [root];
    return new DenyRules(settingsSources({ configDir: path.join(home, ".claude"), managedDir, dirs }), { home, dirs });
  };
  const write = (dir: string, deny: unknown) =>
    fs.writeFileSync(path.join(dir, ".claude", "settings.json"), JSON.stringify({ permissions: { deny } }));
  const verdict = (file: string, deny: string[], from = root) => {
    write(from, deny);
    return rules().refusal([path.join(root, file)]);
  };

  test.each([
    ["Read", "docs/a.md"],
    ["Read(*)", "docs/a.md"],
    ["Read(**)", "docs/a.md"],
    ["*", "docs/a.md"],
    ["Re*", "docs/a.md"],
    ["Read(a.md)", "docs/deep/a.md"],
    ["Read(*.md)", "docs/deep/a.md"],
    ["Read(./docs/a.md)", "docs/a.md"],
    ["Read(docs/a.md)", "docs/a.md"],
    ["Read(/docs/a.md)", "docs/a.md"],
    ["Read(/docs)", "docs/deep/a.md"],
    ["Read(docs/)", "docs/deep/a.md"],
    ["Read(docs/**)", "docs/deep/a.md"],
    // One directory before /** matches at any depth.
    ["Read(private/**)", "docs/private/a.md"],
    ["Read(**/private/**)", "docs/private/a.md"],
    // `**/` stands for no directory too.
    ["Read(**/docs/**)", "docs/a.md"],
    ["Read(./**/docs/**)", "docs/a.md"],
    ["Read(docs/**/private/**)", "docs/private/a.md"],
    ["Read(**/**/**)", "a.md"],
    // Stars beside a name, whether they cross a directory or not.
    ["Read(docs**/a.md)", "docs/deep/a.md"],
    ["Read(docs/pri**.md)", "docs/private/a.md"],
    ["Read(docs/**.md)", "docs/deep/a.md"],
    ["Read(docs/**.md)", "docs/a.md"],
    ["Read(/docs/*/a.md)", "docs/x/a.md"],
    ["Read(DOCS/a.md)", "docs/a.md"],
    // Letters beyond ASCII, in any case and form.
    ["Read(Été/**)", "été/a.md"],
    ["Read(été/**)", "ÉTÉ/a.md"],
    ["Read(Été/**)", "e\u0301te\u0301/a.md"],
    ["Read(E\u0301TE\u0301/**)", "été/a.md"],
    ["Read(ΟΔΟΣ/**)", "οδος/a.md"],
    ["Read(ΟΔΟΣ.md)", "οδοσ.md"],
    ["Read(docs/STRASSE.md)", "docs/straße.md"],
    ["Read(?t?/**)", "été/a.md"],
    ["Read([éè]t*/**)", "été/a.md"],
    ["Read([!a]té/**)", "été/a.md"],
    // A range over both cases still covers what is between them.
    ["Read([A-z]x.md)", "_x.md"],
  ])("%s denies %s", (rule, file) => {
    expect(verdict(file, [rule])).toBe("denied");
  });

  test("a rule on an absolute path, or in the user's settings", () => {
    const absolute = root.replaceAll("\\", "/").replace(/^([A-Z]):/, (_, drive) => `/${drive.toLowerCase()}`);
    expect(verdict("docs/a.md", [`Read(/${absolute}/docs/**)`])).toBe("denied");
    write(root, []);
    // Relative rules start at the project there too.
    expect(verdict("docs/a.md", ["Read(docs/**)"], home)).toBe("denied");
  });

  test("rules from the home, and those of other tools", () => {
    write(home, ["Read(~/notes/**)", "Bash(curl *)", "Edit(docs/**)"]);
    expect(rules().refusal([path.join(home, "notes", "a.md")])).toBe("denied");
    expect(rules().refusal([path.join(root, "docs", "a.md")])).toBeNull();
  });

  test.each([
    ["Read(./.env)", "docs/a.md"],
    ["Read(secrets/**)", "docs/a.md"],
    ["Read(src/docs/a.md)", "docs/a.md"],
    ["Read(!docs/**)", "docs/a.md"],
    ["Read(~/x/**)", "docs/a.md"],
    ["WebFetch", "docs/a.md"],
    ["mcp__*", "docs/a.md"],
    ["Read(Été/**)", "docs/a.md"],
    ["Read(hiver/**)", "été/a.md"],
    ["Read(*.p?m)", "été/a.md"],
    ["Read(*.[pP]em)", "été/a.md"],
  ])("%s allows %s", (rule, file) => {
    expect(verdict(file, [rule])).toBeNull();
  });

  test.each([
    "Read()",
    "Read(../x/**)",
    "Read({a,b}/**)",
    "Read($HOME/x)",
    "Read(~alexandre/x)",
    "Read([z-a])",
    "Read([a)",
    "Read([[:alpha:]]x/**)",
    "Read(file_path:*docs*)",
  ])("%s cannot be interpreted, so it refuses", (rule) => {
    expect(verdict("docs/a.md", [rule])).toBe("pattern");
  });

  test("settings that cannot be read refuse", () => {
    expect(verdict("docs/a.md", ["Read(docs/**"])).toBe("settings");
    write(root, []);
    for (const text of [
      "{ not json",
      "[]",
      '{"permissions":[]}',
      '{"permissions":{"deny":"Read"}}',
      '{"permissions":{"deny":[1]}}',
    ]) {
      fs.writeFileSync(path.join(root, ".claude", "settings.local.json"), text);
      expect(rules().refusal([path.join(root, "docs", "a.md")]), text).toBe("settings");
    }
  });

  test("managed settings count too", () => {
    const managed = path.join(base, "managed");
    fs.mkdirSync(path.join(managed, "managed-settings.d"), { recursive: true });
    const text = JSON.stringify({ permissions: { deny: ["Read(docs/**)"] } });
    fs.writeFileSync(path.join(managed, "managed-settings.d", "20-x.json"), text);
    expect(rules(managed).refusal([path.join(root, "docs", "a.md")])).toBe("denied");
  });

  test.skipIf(isWindows)("a rule through a link applies where it leads", () => {
    const link = path.join(base, "link");
    fs.symlinkSync(root, link);
    expect(verdict("docs/a.md", [`Read(/${link}/docs/**)`])).toBe("denied");
  });
});

describe("reading", () => {
  const reader = (places: Partial<ReaderPlaces> = {}) =>
    new FileReader({
      ...{ root, home, dataDir: path.join(base, "data"), rules: new DenyRules([], { home: null, dirs: [] }) },
      ...places,
    });
  const refused = (name: string, places?: Partial<ReaderPlaces>) =>
    refusal(() => reader(places).read(name)).replace(/^invalid: /, "");
  const put = (name: string, content: string | Buffer) => {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  };
  beforeEach(() => {
    fs.writeFileSync(path.join(base, "data", "acta.db"), "sqlite");
    fs.writeFileSync(path.join(home, ".ssh", "config"), "Host x");
    put("docs/a.md", "# A\n\nAlexandre's notes.\n");
  });

  test("a plain file of the repository is read", () => {
    const found = reader().read("docs/a.md");
    expect(found).toMatchObject({ text: "# A\n\nAlexandre's notes.", secrets: [] });
    expect(reader().read("docs/../docs/a.md").path).toBe(found.path);
    expect(reader().read(path.join(root, "docs", "a.md")).path).toBe(found.path);
    put("docs/b.md", "\ufeffx\npassword=hunter2");
    expect(reader().read("docs/b.md").secrets).toEqual([2]);
  });

  test("a path outside the repository is refused", () => {
    expect(refused("docs/none.md")).toBe("no such file");
    expect(refused("../home/.ssh/config")).toBe("outside the repository");
    expect(refused("docs")).toBe("not a regular file");
    expect(refused(".")).toBe("not a regular file");
    expect(refused(path.join(base, "data", "acta.db"))).toBe("outside the repository");
    put("state/notes.md", "x");
    expect(refused("state/notes.md", { dataDir: path.join(root, "state") })).toBe("inside Acta's data directory");
    // A home inside the repository keeps its secret folders.
    expect(refused("home/.ssh/config", { root: base })).toBe("under ~/.ssh");
  });

  test.each([
    ...["acta.key", "x/Acta.KEY", "x.db", "x.db-wal", "x.db-shm", "open/a.md", "x/open/a.md", "snapshots/a.md"],
    ...[".git/config", "sub/.git/config", ".env", "sub/.ENV", ".env.local", "cert.pem", "server.key"],
    ...["id_rsa", "id_rsa.pub", "id_ed25519_work", "x/.ssh/a.md"],
  ])("%s is never read", (name) => {
    put(name, "x");
    expect(refused(name)).toMatch(/is never read$/);
  });

  test("a name that only starts like a reserved one is read", () => {
    put("docs/keyboard.md", "x");
    expect(reader().read("docs/keyboard.md").text).toBe("x");
  });

  test("only text of the right size is read", () => {
    const of = (content: string | Buffer) => {
      put("a.md", content);
      return refused("a.md");
    };
    expect(of("a\0b")).toBe("not a text file");
    expect(of(Buffer.from([0xff, 0xfe, 0x41]))).toBe("not UTF-8 text");
    expect(of(" \n")).toBe("it is empty");
    expect(of("é".repeat(16_000))).toBe("no error");
    expect(of("é".repeat(16_001))).toBe("16001 chars; the limit is 16000");
    expect(of("é".repeat(60_000))).toBe("longer than 16000 chars");
  });

  test("a hard link is refused", () => {
    fs.linkSync(path.join(base, "data", "acta.db"), path.join(root, "docs", "innocent.md"));
    expect(refused("docs/innocent.md")).toContain("hard links");
  });

  test.skipIf(isWindows)("links are judged by where they lead", () => {
    fs.symlinkSync(path.join(home, ".ssh"), path.join(root, "docs", "ssh"));
    expect(refused("docs/ssh/config")).toBe("outside the repository");
    fs.symlinkSync(path.join(root, ".git"), path.join(root, "meta"));
    put(".git/config", "x");
    expect(refused("meta/config")).toBe(".git/** is never read");
    // A link to a plain file of the repository is that file.
    fs.symlinkSync(path.join(root, "docs", "a.md"), path.join(root, "a-link.md"));
    expect(reader().read("a-link.md").path).toBe(path.join(root, "docs", "a.md"));
    // A pipe neither blocks nor passes.
    execFileSync("mkfifo", [path.join(root, "pipe")]);
    expect(refused("pipe")).toBe("not a regular file");
  });

  test("a deny rule refuses the file", () => {
    const text = JSON.stringify({ permissions: { deny: ["Read(docs/**)"] } });
    fs.writeFileSync(path.join(root, ".claude", "settings.json"), text);
    const dirs = [root];
    const rules = new DenyRules(settingsSources({ configDir: null, managedDir: null, dirs }), { home: null, dirs });
    expect(refused("docs/a.md", { rules })).toContain("deny rule");
  });
});
