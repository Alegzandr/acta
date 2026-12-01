//! HTML paste: one test per saved clipboard (a browser, Word, Google Docs,
//! Notion; written by hand after the real ones, sample names "Alexandre"),
//! then the hostile cases. Set `ACTA_BLESS=1` to rewrite the expected
//! Markdown after a deliberate change, and review the diff.

use super::*;

fn fixture(name: &str) -> (String, bool) {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("testdata/paste");
    let html = std::fs::read_to_string(dir.join(format!("{name}.html"))).unwrap();
    let Converted::Markdown {
        text,
        images_dropped,
    } = html_to_markdown(&html)
    else {
        panic!("{name}: no Markdown");
    };
    let expected_path = dir.join(format!("{name}.md"));
    if std::env::var_os("ACTA_BLESS").is_some() {
        std::fs::write(&expected_path, format!("{text}\n")).unwrap();
    }
    let expected = std::fs::read_to_string(&expected_path)
        .unwrap()
        .replace("\r\n", "\n");
    assert_eq!(text, expected.trim_end_matches('\n'), "{name}");
    // What comes out is Markdown the parser reads without trouble.
    let outline = crate::outline::Outline::parse(&text);
    assert!(outline.spans.len() > 1);
    (text, images_dropped)
}

#[test]
fn browser_clipboard() {
    let (md, images) = fixture("browser");
    assert!(images, "the tracking pixel is reported as left out");
    assert!(
        !md.contains("evil"),
        "scripts are dropped with their content"
    );
    assert!(
        !md.contains("color: red"),
        "styles are dropped with their content"
    );
    assert!(
        !md.contains("javascript:"),
        "only web and e-mail links stay links"
    );
}

#[test]
fn word_clipboard() {
    let (md, images) = fixture("word");
    assert!(images);
    assert!(!md.contains("Cambria"), "the head is dropped");
    assert!(!md.contains('·'), "Word's list glyphs are dropped");
}

#[test]
fn google_docs_clipboard() {
    let (md, images) = fixture("gdocs");
    assert!(!images, "checklist boxes are not images");
    assert!(
        !md.contains("**Launch"),
        "Google Docs' normal-weight wrapper is not bold"
    );
}

#[test]
fn notion_clipboard() {
    let (md, images) = fixture("notion");
    assert!(!images);
    assert!(!md.contains("notion://"));
}

fn md(html: &str) -> String {
    match html_to_markdown(html) {
        Converted::Markdown { text, .. } => text,
        other => panic!("{other:?}"),
    }
}

#[test]
fn elements_of_the_table() {
    assert_eq!(md("<h3>Title</h3><p>Text</p>"), "### Title\n\nText");
    assert_eq!(md("<p>a<br>b</p>"), "a\\\nb");
    assert_eq!(
        md("<b>a</b> <i>b</i> <s>c</s> <code>d</code>"),
        "**a** *b* ~~c~~ `d`"
    );
    assert_eq!(md("<span style=\"font-weight:700\">a</span>"), "**a**");
    assert_eq!(md("<span style=\"font-style:italic\">a</span>"), "*a*");
    assert_eq!(md("<p>Run <code>a`b</code></p>"), "Run ``a`b``");
    assert_eq!(
        md("<p>x</p><pre class=\"lang-rust\">let a = 1;\n\nlet b = 2;</pre>"),
        "x\n\n```rust\nlet a = 1;\n\nlet b = 2;\n```"
    );
    assert_eq!(md("<pre>a ``` b</pre><p>x</p>"), "````\na ``` b\n````\n\nx");
    assert_eq!(
        md("<a href=\"https://e.com/a b\">x</a>"),
        "[x](https://e.com/a%20b)"
    );
    assert_eq!(md("<a href=\"file:///etc\">x</a>"), "x");
    assert_eq!(
        md("<ol start=\"7\"><li>a</li><li>b</li></ol>"),
        "7. a\n8. b"
    );
    assert_eq!(md("<ul><li>a<ul><li>b</li></ul></li></ul>"), "- a\n  - b");
    assert_eq!(md("<ol><li>a<ul><li>b</li></ul></li></ol>"), "1. a\n   - b");
    assert_eq!(
        md("<blockquote><p>a</p><p>b</p></blockquote>"),
        "> a\n>\n> b"
    );
    assert_eq!(
        md("<table><tr><td>a|b</td><td>c<br>d</td></tr></table>"),
        "| a\\|b | c<br>d |\n| --- | --- |"
    );
    assert_eq!(md("<p>a</p><hr><p>b</p>"), "a\n\n---\n\nb");
    assert_eq!(md("<div>a <section>b</section> c</div>"), "a\n\nb\n\nc");
}

#[test]
fn text_is_escaped_where_it_would_turn_into_markdown() {
    assert_eq!(
        md("<p>2 * 3 = 6, a_b, `x`, [y]</p>"),
        "2 \\* 3 = 6, a\\_b, \\`x\\`, \\[y\\]"
    );
    assert_eq!(md("<p>Look! ![x]</p>"), "Look! \\!\\[x\\]");
    assert_eq!(md("<p># not a heading</p>"), "\\# not a heading");
    assert_eq!(
        md("<p>- not an item</p><p>12. nor this</p>"),
        "\\- not an item\n\n12\\. nor this"
    );
    assert_eq!(md("<p>&lt;div&gt; &amp;amp;</p>"), "\\<div> \\&amp;");
    assert_eq!(md("<p>a<br>-b</p>"), "a\\\n\\-b");
    assert_eq!(
        md("<p>C:\\Users\\Alexandre</p>"),
        "C:\\\\Users\\\\Alexandre"
    );
    assert_eq!(md("<p>costs $5 and $10!</p>"), "costs \\$5 and \\$10!");
    assert_eq!(md("<h2>C#</h2>"), "## C\\#");
    assert_eq!(
        md("<p>see https://e.com, www.e.com and alexandre@e.com</p>"),
        "see https\\://e.com, www\\.e.com and alexandre\\@e.com"
    );
    assert_eq!(
        md("<table><tr><td>x <code>a|b</code></td></tr></table>"),
        "| x `a\\|b` |\n| --- |"
    );
}

/// The re-review's readability repro: escapes only where needed.
#[test]
fn pasted_prose_reads_close_to_the_original() {
    assert_eq!(
        md(
            "<p>Hello Alexandre! Mail alexandre@example.com or see https://example.com/docs \
            and www.example.org. Costs $5 | 10% off [beta] C:\\Users\\Alexandre.</p>"
        ),
        "Hello Alexandre! Mail alexandre\\@example.com or see https\\://example.com/docs \
         and www\\.example.org. Costs \\$5 \\| 10% off \\[beta\\] C:\\\\Users\\\\Alexandre."
    );
    // A link whose text is its address: an autolink.
    assert_eq!(
        md(
            "<p>See <a href=\"https://example.com/\">https://example.com/</a> or \
            <a href=\"mailto:alexandre@example.com\">alexandre@example.com</a>.</p>"
        ),
        "See <https://example.com/> or <mailto:alexandre@example.com>."
    );
    // A `!` before a link written by the converter is escaped.
    assert_eq!(
        md("<p>Wow!<a href=\"https://e.com\">x</a></p>"),
        "Wow\\![x](https://e.com)"
    );
}

/// The re-review's repro: a character reference in an address keeps its
/// link (the `&` is escaped in the destination).
#[test]
fn addresses_with_ampersands_keep_their_link() {
    assert_eq!(
        md("<p><a href=\"https://x.example/?a=1&amp;copy;=2\">q</a></p>"),
        "[q](https://x.example/?a=1\\&copy;=2)"
    );
}

/// The reviewer's repros (2026-12-01): text and addresses that came out as
/// live Markdown. Each must paste as text, with no link but the `<a>`'s.
#[test]
fn pasted_text_never_becomes_a_link_an_image_or_math() {
    let cases = [
        // A backslash before a bracket: the escape eaten by the text's own.
        "<p>\\[x](javascript:alert(1))</p>",
        "<p>\\![x](https://e.com/p.png)</p>",
        "<p>![x](https://e.com/p.png)</p>",
        "<p>[x](https://e.com) and [y][r]</p><p>[r]: https://e.com</p>",
        // An autolink swallowing the backslash of an escape.
        "<p>www.e.com\\[x](https://e.com)</p>",
        "<p>https://e.com/\\[x](javascript:x)</p>",
        // Math and HTML.
        "<p>$x$ and $$y$$</p>",
        "<p>&lt;img src=x onerror=alert(1)&gt;</p>",
        // An image after a link written by the converter.
        "<p>!<a href=\"https://e.com\">x</a></p>",
        // Addresses that break out of their link.
        "<a href=\"https://e.com/\\\">x</a>)[y](javascript:z)",
        "<a href=\"https://e.com/a`b\">x</a>`",
        "<table><tr><td><a href=\"https://e.com/a|b\">x</a></td><td>y</td></tr></table>",
        // A heading's closing hashes, a footnote, a definition.
        "<h1>Title #</h1><p>[^1]</p><p>[^1]: note</p>",
    ];
    for html in cases {
        let links: Vec<&str> = if html.contains("href=\"https") {
            vec!["a"]
        } else {
            vec![]
        };
        if let Ok((text, _, written)) = convert(html) {
            assert!(inert(&text, &written), "{html}\n{text}");
            assert!(written.len() <= links.len(), "{html}");
        }
    }
}

/// Property: random HTML built from the risky pieces converts to Markdown
/// with no link the HTML's `<a>` did not ask for, and no image, reference,
/// HTML or math, before the backstop sees it.
#[test]
fn random_html_converts_to_inert_markdown() {
    const PIECES: [&str; 34] = [
        "[",
        "]",
        "(",
        ")",
        "!",
        "\\",
        "&lt;",
        "&gt;",
        "`",
        "*",
        "_",
        "~",
        "$",
        "|",
        "#",
        "-",
        "1.",
        "www.e.com",
        "https://e.com/x",
        "alexandre@e.com",
        "&amp;",
        "&amp;#91;",
        ":",
        "//",
        "javascript:",
        "^",
        "\n",
        " ",
        "=",
        "+",
        "&gt; ",
        "Alexandre",
        "<br>",
        "&nbsp;",
    ];
    const TAGS: [(&str, &str); 14] = [
        ("<p>", "</p>"),
        ("<b>", "</b>"),
        ("<i>", "</i>"),
        ("<code>", "</code>"),
        ("<a href=\"https://e.com/a\\b|c`d\">", "</a>"),
        ("<a href=\"javascript:alert(1)\">", "</a>"),
        ("<ul><li>", "</li></ul>"),
        ("<ol start=\"3\"><li>", "</li></ol>"),
        ("<blockquote>", "</blockquote>"),
        ("<table><tr><td>", "</td></tr></table>"),
        ("<h2>", "</h2>"),
        ("<pre>", "</pre>"),
        ("<s>", "</s>"),
        ("<span style=\"font-weight:700\">", "</span>"),
    ];
    for seed in [
        0x9e37_79b9_7f4a_7c15u64,
        0x2545_f491_4f6c_dd1d,
        0x0bad_5eed_0451_7a11,
    ] {
        let mut state = seed;
        let mut next = move |n: usize| {
            state ^= state >> 12;
            state ^= state << 25;
            state ^= state >> 27;
            (state.wrapping_mul(0x2545_f491_4f6c_dd1d) % n as u64) as usize
        };
        let mut converted = 0;
        for _ in 0..1_500 {
            let mut html = String::from("<p>x</p>");
            let mut open = Vec::new();
            for _ in 0..(4 + next(24)) {
                match next(3) {
                    0 if open.len() < 6 => {
                        let (o, c) = TAGS[next(TAGS.len())];
                        html.push_str(o);
                        open.push(c);
                    }
                    1 if !open.is_empty() => html.push_str(open.pop().unwrap_or("")),
                    _ => html.push_str(PIECES[next(PIECES.len())]),
                }
            }
            while let Some(c) = open.pop() {
                html.push_str(c);
            }
            if let Ok((text, _, links)) = convert(&html) {
                converted += 1;
                assert!(
                    links.iter().all(|l| l == "https://e.com/a%5Cb%7Cc%60d"),
                    "{html}\n{links:?}"
                );
                assert!(inert(&text, &links), "seed {seed:x}\n{html}\n---\n{text}");
            }
        }
        assert!(
            converted > 1_000,
            "seed {seed:x}: only {converted} converted"
        );
    }
}

#[test]
fn checkboxes_stay_linear() {
    let html = "<ul>".to_string() + &"<li><input type=checkbox checked> x</li>".repeat(25_000);
    let html = &html[..html.len().min(MAX_HTML)];
    let start = std::time::Instant::now();
    let text = md(html);
    assert!(text.starts_with("- [x] x\n- [x] x"));
    assert!(
        start.elapsed() < std::time::Duration::from_secs(20),
        "{:?}",
        start.elapsed()
    );
}

#[test]
fn whitespace_collapses_as_html_does() {
    assert_eq!(md("<p>  a \n\t b  </p>"), "a b");
    assert_eq!(md("<p><b>a </b>b</p>"), "**a** b");
    assert_eq!(md("<p>a<b> b</b></p>"), "a **b**");
    assert_eq!(md("<p><b>a</b><b> b</b></p>"), "**a b**");
}

#[test]
fn code_from_an_editor_or_a_terminal_is_plain_text() {
    let vscode = "<meta charset='utf-8'><div style=\"color: #cccccc;background-color: #1f1f1f;font-family: Consolas, 'Courier New', monospace;font-weight: normal;font-size: 14px;line-height: 19px;white-space: pre;\"><div><span style=\"color: #569cd6;\">fn</span><span style=\"color: #cccccc;\"> </span><span style=\"color: #dcdcaa;\">main</span><span style=\"color: #cccccc;\">() {}</span></div></div>";
    assert_eq!(html_to_markdown(vscode), Converted::Preformatted);
    assert_eq!(
        html_to_markdown("<pre>$ acta setup\nDone.</pre>"),
        Converted::Preformatted
    );
    assert_ne!(
        html_to_markdown("<p>Run</p><pre>acta</pre>"),
        Converted::Preformatted
    );
}

#[test]
fn hostile_html_is_contained() {
    // Nothing runs and nothing is fetched: the text of scripts, styles,
    // frames and forms is gone, images are only reported.
    let html = "<p>a</p><script>alert(1)</script><iframe src=\"https://e.com\">x</iframe>\
                <form><input value=\"secret\"><textarea>t</textarea></form>\
                <img src=\"https://e.com/i.png\" onerror=\"alert(1)\"><p onclick=\"x()\">b</p>\
                <a href=\"data:text/html,hi\">c</a> <a href=\"vbscript:x\">d</a>\
                <svg><text>e</text></svg><style>p{}</style><noscript>f</noscript>";
    match html_to_markdown(html) {
        Converted::Markdown {
            text,
            images_dropped,
        } => {
            assert_eq!(text, "a\n\nb\n\nc d");
            assert!(images_dropped);
        }
        other => panic!("{other:?}"),
    }
    // Unclosed raw text swallows the rest rather than leaking markup.
    assert_eq!(md("<p>a</p><script>b"), "a");
}

#[test]
fn size_and_depth_are_bounded() {
    // Over 1 MB: the plain text is pasted instead.
    let big = format!("<p>{}</p>", "a".repeat(MAX_HTML));
    assert_eq!(html_to_markdown(&big), Converted::Nothing);
    // Very deep nesting runs in a loop, not on the stack, and past 512
    // open elements the conversion fails closed: plain text.
    for open in [
        "<div>",
        "<b>",
        "<ul><li>",
        "<blockquote>",
        "<table><tr><td>",
        "<span style='font-weight:700'>",
    ] {
        let html = format!("{}deep", open.repeat(100_000 / open.len()));
        let html = &html[..html.len().min(MAX_HTML)];
        assert_eq!(html_to_markdown(html), Converted::Nothing, "{open}");
    }
    // Within the limit, nesting deeper than 8 lists flows into the last.
    let html = format!("{}deep", "<ul><li>".repeat(100));
    assert!(md(&html).ends_with("- deep"));
    assert_eq!(html_to_markdown("<p> </p><div></div>"), Converted::Nothing);
}

/// The reviewer's repro: what a dropped element holds must not show when
/// it sits past the depth limit.
#[test]
fn past_the_depth_limit_nothing_dropped_shows() {
    for inner in [
        "<script>alert(1)</script>",
        "<style>p{}</style>",
        "<template>t</template>",
        "<svg><text>s</text></svg>",
        "<span style=\"display:none\">hidden</span>",
    ] {
        let html = format!("<p>a</p>{}{inner}", "<div>".repeat(600));
        assert_eq!(html_to_markdown(&html), Converted::Nothing, "{inner}");
    }
}

#[test]
fn the_output_stays_near_its_cap() {
    // 32 nested lists repeat their prefix on every line of a code block.
    let lines = "x\n".repeat(400_000);
    let html = format!("{}<pre>{lines}</pre>", "<ul><li>".repeat(32));
    assert_eq!(
        html_to_markdown(&html[..html.len().min(MAX_HTML)]),
        Converted::Nothing
    );
    // Padding short rows of a wide table.
    let html = format!(
        "<table><tr>{}</tr>{}</table>",
        "<td>h</td>".repeat(64),
        "<tr><td>x</td></tr>".repeat(45_000)
    );
    assert_eq!(
        html_to_markdown(&html[..html.len().min(MAX_HTML)]),
        Converted::Nothing
    );
    // A start number past nine digits is held at nine.
    assert_eq!(
        md("<ol start=\"999999999\"><li>a</li><li>b</li></ol>"),
        "999999999. a\n999999999. b"
    );
}

#[test]
fn the_windows_clipboard_header_is_skipped() {
    let raw = "Version:0.9\r\nStartHTML:0000000097\r\nEndHTML:0000000170\r\n<html><body><!--StartFragment--><b>Alexandre</b><!--EndFragment--></body></html>";
    assert_eq!(md(raw), "**Alexandre**");
}
