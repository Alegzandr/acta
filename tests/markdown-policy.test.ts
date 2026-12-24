import { describe, expect, test } from "vitest";
import { expandTabs, highlight, languageOf } from "../src/renderer/markdown/highlight.ts";
import { deceptiveHost, isBreak, looksLikePath, middleTruncate } from "../src/renderer/markdown/policy.ts";
import { classifyLink } from "../src/shared/links.ts";

describe("links", () => {
  test("web and mail open, everything else does not", () => {
    expect(classifyLink("https://example.com/a?b#c")).toEqual({
      kind: "web",
      url: "https://example.com/a?b#c",
      host: "example.com",
    });
    expect(classifyLink("HTTP://Example.com").kind).toBe("web");
    expect(classifyLink("mailto:alexandre@example.com")).toEqual({
      kind: "mail",
      url: "mailto:alexandre@example.com",
    });
    expect(classifyLink("#storage-layer").kind).toBe("anchor");
    for (const path of ["src/main.rs", "../docs/a.md", "main.rs#L10", "C:\\Users\\a.txt", "//host/x"]) {
      expect(classifyLink(path).kind, path).toBe("path");
    }
    for (const blocked of [
      "file:///C:/Windows/system32",
      "javascript:alert(1)",
      "JavaScript:alert(1)",
      "data:text/html,<b>x</b>",
      "vbscript:x",
      "ms-settings:privacy",
      "vscode://file/a",
      "slack://open",
      "https://",
    ]) {
      expect(classifyLink(blocked).kind, blocked).toBe("blocked");
    }
    expect(classifyLink("https://bücher.example/x")).toMatchObject({ host: "xn--bcher-kva.example" });
  });

  test("a link lying about its host is caught", () => {
    const evil = "https://evil.example/";
    for (const [visible, destination, host] of [
      ["github.com/acta", "https://github.example.net/acta", "github.example.net"],
      ["https://github.com", evil, "evil.example"],
      ["example.org.", evil, "evil.example"],
      ["acta.dev)", evil, "evil.example"],
      ["docs", "https://github.com@evil.example/", "evil.example"],
      ["github.com@evil.example", "https://github.com/", "github.com"],
      // A Cyrillic letter.
      ["gіthub.com", "https://github.com/", "github.com"],
      ["github.com/acta", "https://github.com/acta", null],
      ["www.github.com", "https://github.com/", null],
      ["the docs", evil, null],
      ["README.md", evil, null],
      ["main.rs", evil, null],
      ["v1.2", evil, null],
      ["github.com", "mailto:a@b.c", null],
    ] as const) {
      expect(deceptiveHost(visible, destination), `${visible} to ${destination}`).toBe(host);
    }
  });

  test("what hides an address does not hide the lie", () => {
    const invisible = String.fromCodePoint(0x200b);
    for (const visible of [`${invisible}https://github.com`, "(https://github.com)", "github。com", "“github.com”"]) {
      expect(deceptiveHost(visible, "https://evil.example"), visible).toBe("evil.example");
      expect(deceptiveHost(visible, "https://github.com"), visible).toBeNull();
    }
    const start = performance.now();
    deceptiveHost(`${".".repeat(500_000)}a`, "https://x.y");
    expect(performance.now() - start).toBeLessThan(500);
  });

  test("long destinations are cut in the middle", () => {
    expect(middleTruncate("abcdef", 10)).toBe("abcdef");
    expect(middleTruncate("abcdefghij", 5)).toBe("ab…ij");
  });
});

test("inline code that names a file", () => {
  for (const path of ["src/main.rs", "README.md", "docs/plan.md", "crates/acta-app/", "a.toml", "/etc/hosts"]) {
    expect(looksLikePath(path), path).toBe(true);
  }
  for (const other of ["cargo build", "x.y()", "1.2.3", "--flag/x", "https://a.b/c", "main", "a//b", "1/2", "..."]) {
    expect(looksLikePath(other), other).toBe(false);
  }
});

test("a line break in every spelling and nothing else", () => {
  for (const tag of ["<br>", "<BR>", "<br/>", "<br />", "<Br  />", " <br> "]) expect(isBreak(tag), tag).toBe(true);
  for (const tag of ["<b>", '<br class="x">', "</br>", "<brx>", "br", "<img>"]) expect(isBreak(tag), tag).toBe(false);
});

describe("code colours", () => {
  const roles = async (code: string, language: string) =>
    (await highlight(code, language)).map(({ from, to, role }) => [code.slice(from, to), role]);

  test("Rust in the roles of Monokai", async () => {
    const found = await roles(
      '// Alexandre\'s store\npub fn open(n: u32) -> bool {\n    let s = "a";\n    n > 42\n}\n',
      "rust",
    );
    for (const run of [
      ["// Alexandre's store", "comment"],
      ["fn", "keyword"],
      ["open", "function"],
      ["u32", "type"],
      ['"a"', "string"],
      ["42", "constant"],
    ]) {
      expect(found).toContainEqual(run);
    }
  });

  test("one language in another keeps its place", async () => {
    const code = "<p>a</p><script>const x = 1;</script>";
    const found = await roles(code, "html");
    expect(found).toContainEqual(["const", "keyword"]);
    expect(found).toContainEqual(["1", "constant"]);
  });

  test("common languages are known, by any of their names", async () => {
    for (const [language, code] of [
      ["ts", "const x: number = 1;"],
      ["json", '{"a": 1}'],
      ["toml", 'a = "b"'],
      ["yaml", "a: 'b'"],
      ["python", "def f(): return None"],
      ["sh", 'echo "hi"'],
      ["go", "func main() { return }"],
      ["sql", "SELECT 1"],
      ["ps1", "Get-ChildItem -Path . | Where-Object { $_.Length -gt 0 }"],
    ] as const) {
      expect((await highlight(code, language)).length, language).toBeGreaterThan(0);
    }
    expect(await highlight("anything", "no-such-language")).toEqual([]);
  });

  test("a diff colours whole lines", async () => {
    expect(await roles("--- a/x\n+++ b/x\n@@ -1 +1 @@\n-old\n+new\n same\n", "diff")).toEqual([
      ["@@ -1 +1 @@", "comment"],
      ["-old", "keyword"],
      ["+new", "function"],
    ]);
  });

  test("what stays plain", async () => {
    expect(languageOf("Rust ignore")).toBe("rust");
    for (const plain of [null, undefined, "", "text", "mermaid", "math", "plaintext"]) {
      expect(languageOf(plain)).toBeNull();
    }
    expect(await highlight("let a = 1;\n".repeat(2_001), "rust")).toEqual([]);
    expect(await highlight(`let a = "${"x".repeat(8 * 1024)}";`, "rust")).toEqual([]);
  });

  test("tabs stop every four columns", () => {
    expect(expandTabs("\ta\n12\tb")).toBe("    a\n12  b");
  });
});
