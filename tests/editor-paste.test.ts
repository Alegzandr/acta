// @vitest-environment jsdom
import fs from "node:fs";
import { describe, expect, test } from "vitest";
import { htmlToMarkdown } from "../src/renderer/editor/html.ts";
import { Outline } from "../src/renderer/editor/outline.ts";
import { paste } from "../src/renderer/editor/paste.ts";
import { Document } from "../src/renderer/markdown/document.ts";

const fixture = (name: string) => fs.readFileSync(`${import.meta.dirname}/fixtures/paste/${name}`, "utf8");
const md = (html: string) => {
  const converted = htmlToMarkdown(html);
  return converted.kind === "markdown" ? converted.text : converted.kind;
};

describe("saved clipboards", () => {
  // Written by hand after real ones.
  test.each([
    ["browser", true],
    ["word", true],
    ["gdocs", false],
    ["notion", false],
  ])("%s", (name, imagesDropped) => {
    const converted = htmlToMarkdown(fixture(`${name}.html`));
    expect(converted).toEqual({ kind: "markdown", text: fixture(`${name}.md`).trimEnd(), imagesDropped });
  });
});

test("elements of the table", () => {
  expect(md("<h3>Title</h3><p>Text</p>")).toBe("### Title\n\nText");
  expect(md("<p>a<br>b</p>")).toBe("a\\\nb");
  expect(md("<b>a</b> <i>b</i> <s>c</s> <code>d</code>")).toBe("**a** *b* ~~c~~ `d`");
  expect(md('<span style="font-weight:700">a</span>')).toBe("**a**");
  expect(md('<span style="font-style:italic">a</span>')).toBe("*a*");
  expect(md("<p>Run <code>a`b</code></p>")).toBe("Run ``a`b``");
  expect(md('<p>x</p><pre class="lang-rust">let a = 1;\n\nlet b = 2;</pre>')).toBe(
    "x\n\n```rust\nlet a = 1;\n\nlet b = 2;\n```",
  );
  expect(md("<pre>a ``` b</pre><p>x</p>")).toBe("````\na ``` b\n````\n\nx");
  expect(md('<a href="https://e.com/a b">x</a>')).toBe("[x](https://e.com/a%20b)");
  expect(md('<a href="file:///etc">x</a>')).toBe("x");
  expect(md('<ol start="7"><li>a</li><li>b</li></ol>')).toBe("7. a\n8. b");
  expect(md("<ul><li>a<ul><li>b</li></ul></li></ul>")).toBe("- a\n  - b");
  expect(md("<ol><li>a<ul><li>b</li></ul></li></ol>")).toBe("1. a\n   - b");
  expect(md("<blockquote><p>a</p><p>b</p></blockquote>")).toBe("> a\n>\n> b");
  expect(md("<table><tr><td>a|b</td><td>c<br>d</td></tr></table>")).toBe("| a\\|b | c<br>d |\n| --- | --- |");
  expect(md("<p>a</p><hr><p>b</p>")).toBe("a\n\n---\n\nb");
  expect(md("<div>a <section>b</section> c</div>")).toBe("a\n\nb\n\nc");
});

test("text is escaped where it would turn into markdown", () => {
  expect(md("<p>2 * 3 = 6, a_b, `x`, [y]</p>")).toBe("2 \\* 3 = 6, a\\_b, \\`x\\`, \\[y\\]");
  expect(md("<p>Look! ![x]</p>")).toBe("Look! \\!\\[x\\]");
  expect(md("<p># not a heading</p>")).toBe("\\# not a heading");
  expect(md("<p>- not an item</p><p>12. nor this</p>")).toBe("\\- not an item\n\n12\\. nor this");
  expect(md("<p>&lt;div&gt; &amp;amp;</p>")).toBe("\\<div> \\&amp;");
  expect(md("<p>a<br>-b</p>")).toBe("a\\\n\\-b");
  expect(md("<p>C:\\Users\\Alexandre</p>")).toBe("C:\\\\Users\\\\Alexandre");
  expect(md("<p>costs $5 and $10!</p>")).toBe("costs \\$5 and \\$10!");
  expect(md("<h2>C#</h2>")).toBe("## C\\#");
  expect(md("<p>see https://e.com, www.e.com and alexandre@e.com</p>")).toBe(
    "see https\\://e.com, www\\.e.com and alexandre\\@e.com",
  );
  expect(md("<table><tr><td>x <code>a|b</code></td></tr></table>")).toBe("| x `a\\|b` |\n| --- |");
});

test("pasted prose reads close to the original", () => {
  expect(
    md(
      "<p>Hello Alexandre! Mail alexandre@example.com or see https://example.com/docs and www.example.org. Costs $5 | 10% off [beta] C:\\Users\\Alexandre.</p>",
    ),
  ).toBe(
    "Hello Alexandre! Mail alexandre\\@example.com or see https\\://example.com/docs and www\\.example.org. Costs \\$5 \\| 10% off \\[beta\\] C:\\\\Users\\\\Alexandre.",
  );
  expect(
    md(
      '<p>See <a href="https://example.com/">https://example.com/</a> or <a href="mailto:alexandre@example.com">alexandre@example.com</a>.</p>',
    ),
  ).toBe("See <https://example.com/> or <mailto:alexandre@example.com>.");
  expect(md('<p>Wow!<a href="https://e.com">x</a></p>')).toBe("Wow\\![x](https://e.com)");
});

test("addresses with ampersands keep their link", () => {
  expect(md('<p><a href="https://x.example/?a=1&amp;copy;=2">q</a></p>')).toBe("[q](https://x.example/?a=1\\&copy;=2)");
});

test("whitespace collapses as html does", () => {
  expect(md("<p>  a \n\t b  </p>")).toBe("a b");
  expect(md("<p><b>a </b>b</p>")).toBe("**a** b");
  expect(md("<p>a<b> b</b></p>")).toBe("a **b**");
  expect(md("<p><b>a</b><b> b</b></p>")).toBe("**a b**");
});

test("code from an editor or a terminal pastes as the plain text", () => {
  const editor = `<meta charset='utf-8'><div style="color: #ccc;font-family: Consolas, 'Courier New', monospace;white-space: pre;"><div><span style="color: #569cd6;">fn</span><span> </span><span>main() {}</span></div></div>`;
  expect(md(editor)).toBe("code");
  expect(md("<pre>$ acta setup\nDone.</pre>")).toBe("code");
  expect(md("<p>Run</p><pre>acta</pre>")).toBe("Run\n\n```\nacta\n```");
});

test("the header of the Windows clipboard is skipped", () => {
  const raw =
    "Version:0.9\r\nStartHTML:0000000097\r\n<html><body><!--StartFragment--><b>Alexandre</b><!--EndFragment--></body></html>";
  expect(md(raw)).toBe("**Alexandre**");
});

describe("lists", () => {
  test("a list in a list, wherever it is written", () => {
    expect(md("<ul><li>a</li><ul><li>b</li></ul><li>c</li></ul>")).toBe("- a\n  - b\n- c");
    expect(md("<ol><li>a<ol start='3'><li>b</li></ol></li></ol>")).toBe("1. a\n\n   3. b");
    expect(md("<ul><li><p>a</p><p>b</p></li><li>c</li></ul>")).toBe("- a\n\n  b\n- c");
  });

  test("Word paragraphs become items by level and by glyph", () => {
    const item = (level: number, glyph: string, text: string) =>
      `<p style="mso-list:l0 level${level} lfo1"><![if !supportLists]><span style="mso-list:Ignore">${glyph}</span><![endif]>${text}</p>`;
    expect(md(item(1, "1.", "a") + item(2, "o", "b") + item(2, "o", "c") + item(1, "2.", "d"))).toBe(
      "1. a\n   - b\n   - c\n2. d",
    );
    // A level that skips one, or starts deep, is one deeper at most.
    expect(md(item(3, "·", "a") + item(3, "·", "b"))).toBe("- a\n  - b");
    expect(md(`${item(1, "·", "a")}<p>text</p>${item(1, "·", "b")}`)).toBe("- a\n\ntext\n\n- b");
  });

  test("many boxes stay quick", () => {
    const start = performance.now();
    expect(md(`<ul>${"<li><input type=checkbox checked> x</li>".repeat(5_000)}</ul>`)).toMatch(/^- \[x\] x\n- \[x\] x/);
    expect(performance.now() - start).toBeLessThan(10_000);
  });
});

describe("hostile pages", () => {
  test("nothing runs, nothing is fetched, nothing hidden shows", () => {
    const converted = htmlToMarkdown(
      `<p>a</p><script>alert(1)</script><iframe src="https://e.com">x</iframe>
<form><input value="secret"><textarea>t</textarea></form><img src="https://e.com/i.png" onerror="alert(1)">
<p onclick="x()">b</p><a href="data:text/html,hi">c</a> <a href="vbscript:x">d</a>
<svg><text>e</text></svg><style>p{}</style><noscript>f</noscript><span style="display:none">g</span>`,
    );
    expect(converted).toEqual({ kind: "markdown", text: "a\n\nb\n\nc d", imagesDropped: true });
    expect(md("<p>a</p><script>b")).toBe("a");
  });

  test("size, depth and output are bounded", () => {
    expect(md(`<p>${"a".repeat(1 << 20)}</p>`)).toBe("nothing");
    expect(md("<p> </p><div></div>")).toBe("nothing");
    // Too deep to be followed: what it hides must not show either.
    for (const inner of ["<script>alert(1)</script>", '<span style="display:none">hidden</span>', "deep"]) {
      expect(md(`<p>a</p>${"<div>".repeat(600)}${inner}`)).toBe("nothing");
    }
    expect(md(`${"<ul><li>".repeat(100)}deep`)).toMatch(/- deep$/);
    expect(md(`<p>x</p>${"<ul><li>".repeat(32)}<pre>${"x\n".repeat(200_000)}</pre>`)).toBe("nothing");
    expect(md(`<table><tr>${"<td>h</td>".repeat(64)}</tr>${"<tr><td>x</td></tr>".repeat(2_000)}</table>`)).toBe(
      "nothing",
    );
    expect(md(`<p>${"[]".repeat(20_000)}</p>`)).toBe("nothing");
    expect(md('<ol start="999999999"><li>a</li><li>b</li></ol>')).toBe("999999999. a\n999999999. b");
  });

  test("text that looks like Markdown never comes alive", () => {
    for (const html of [
      "<p>\\[x](javascript:alert(1))</p>",
      "<p>\\![x](https://e.com/p.png)</p>",
      "<p>![x](https://e.com/p.png)</p>",
      "<p>[x](https://e.com) and [y][r]</p><p>[r]: https://e.com</p>",
      "<p>www.e.com\\[x](https://e.com)</p>",
      "<p>https://e.com/\\[x](javascript:x)</p>",
      "<p>$x$ and $$y$$</p>",
      "<p>&lt;img src=x onerror=alert(1)&gt;</p>",
      '<p>!<a href="https://e.com">x</a></p>',
      '<a href="https://e.com/\\">x</a>)[y](javascript:z)',
      '<a href="https://e.com/a`b">x</a>`',
      '<table><tr><td><a href="https://e.com/a|b">x</a></td><td>y</td></tr></table>',
      "<h1>Title #</h1><p>[^1]</p><p>[^1]: note</p>",
      "<p>---</p><p>a: b</p><p>---</p>",
    ]) {
      // "nothing" would be the check behind the escapes, which must not be needed.
      expect(md(html), html).not.toMatch(/^(nothing|code)$/);
    }
  });

  test("random pages of risky pieces need no second check", () => {
    const pieces =
      "[ ] ( ) ! \\ &lt; &gt; ` * _ ~ $ | # - 1. www.e.com https://e.com/x alexandre@e.com &amp; &amp;#91; : // javascript: ^ = + Alexandre <br> &nbsp;"
        .split(" ")
        .concat("\n", " ", "&gt; ");
    const tags: [string, string][] = [
      ["<p>", "</p>"],
      ["<b>", "</b>"],
      ["<i>", "</i>"],
      ["<code>", "</code>"],
      ['<a href="https://e.com/a\\b|c`d">', "</a>"],
      ['<a href="javascript:alert(1)">', "</a>"],
      ["<ul><li>", "</li></ul>"],
      ['<ol start="3"><li>', "</li></ol>"],
      ["<blockquote>", "</blockquote>"],
      ["<table><tr><td>", "</td></tr></table>"],
      ["<h2>", "</h2>"],
      ["<pre>", "</pre>"],
      ["<s>", "</s>"],
      ['<span style="font-weight:700">', "</span>"],
    ];
    let seed = 11;
    const next = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor((seed / 2147483648) * n);
    };
    for (let i = 0; i < 1_500; i++) {
      let html = "<p>x</p>";
      const open: string[] = [];
      for (let n = 4 + next(24); n > 0; n--) {
        const what = next(3);
        const tag = tags[next(tags.length)];
        if (what === 0 && open.length < 6 && tag) {
          html += tag[0];
          open.push(tag[1]);
        } else if (what === 1 && open.length > 0) html += open.pop();
        else html += pieces[next(pieces.length)];
      }
      html += open.reverse().join("");
      expect(md(html), html).not.toBe("nothing");
    }
  });
});

describe("what a paste does", () => {
  /** `«»` is the selection. */
  function pasted(marked: string, plain: string, html = "", plainOnly = false): string {
    const anchor = marked.indexOf("«");
    const head = marked.indexOf("»") - 1;
    const text = marked.replace(/[«»]/g, "");
    const draft = { outline: new Outline(new Document(text)), selection: { anchor, head } };
    let result = text;
    for (const { from, to, insert } of paste(draft, plain, html, plainOnly).change?.edits.toReversed() ?? []) {
      result = result.slice(0, from) + insert + result.slice(to);
    }
    return result;
  }

  test("by where the caret is", () => {
    const html = "<p><b>bold</b></p>";
    expect(pasted("a «»", "bold", html)).toBe("a **bold**");
    expect(pasted("a «»", "bold", html, true)).toBe("a bold");
    expect(pasted("```\n«»\n```", "bold", html)).toBe("```\nbold\n```");
    expect(pasted("`a«»b`", "bold", html)).toBe("`aboldb`");
    expect(pasted("| a |\n|---|\n| «»x |", "one\r\n\r\ntwo", html)).toBe("| a |\n|---|\n| one twox |");
    expect(pasted("«»", "a\r\nb\rc")).toBe("a\nb\nc");
  });

  test("an address over a selection makes a link", () => {
    const url = "https://acta.example/plan";
    expect(pasted("See «the plan»", ` ${url}\n`)).toBe(`See [the plan](${url})`);
    expect(pasted("See «»", url)).toBe(`See ${url}`);
    expect(pasted("See «the plan»", "acta.example")).toBe("See acta.example");
    expect(pasted("See «the plan»", "javascript:alert(1)")).toBe("See javascript:alert(1)");
  });
});
