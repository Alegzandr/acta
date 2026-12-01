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
fn text_is_escaped_only_where_it_would_turn_into_markdown() {
    assert_eq!(
        md("<p>2 * 3 = 6, a_b, `x`, [y]</p>"),
        "2 \\* 3 = 6, a\\_b, \\`x\\`, \\[y\\]"
    );
    assert_eq!(md("<p># not a heading</p>"), "\\# not a heading");
    assert_eq!(
        md("<p>- not an item</p><p>12. nor this</p>"),
        "\\- not an item\n\n12\\. nor this"
    );
    assert_eq!(md("<p>&lt;div&gt; &amp;amp;</p>"), "\\<div> \\&amp;");
    assert_eq!(md("<p>a<br>-b</p>"), "a\\\n\\-b");
    assert_eq!(md("<p>C:\\Users\\Alexandre</p>"), "C:\\Users\\Alexandre");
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
    // Very deep nesting runs in a loop, not on the stack.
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
        match html_to_markdown(html) {
            Converted::Markdown { text, .. } => {
                assert!(text.contains("deep"), "{open}");
                assert!(text.len() < 10_000, "{open}: {} bytes", text.len());
            }
            other => panic!("{open}: {other:?}"),
        }
    }
    assert_eq!(html_to_markdown("<p> </p><div></div>"), Converted::Nothing);
}

#[test]
fn the_windows_clipboard_header_is_skipped() {
    let raw = "Version:0.9\r\nStartHTML:0000000097\r\nEndHTML:0000000170\r\n<html><body><!--StartFragment--><b>Alexandre</b><!--EndFragment--></body></html>";
    assert_eq!(md(raw), "**Alexandre**");
}
