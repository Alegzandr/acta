//! Property tests of the round-trip guarantee (components-editor.md 5) over
//! the conformance corpus (every CommonMark 0.31.2 and GFM example, the
//! Claude Code corpus of acta-app) and Claude-style samples, each also with
//! CRLF line endings:
//! - opening then saving is byte-identical, and nothing is written;
//! - any edit leaves the bytes outside its range identical, and stays
//!   inside the blocks the selection touches;
//! - undoing every edit gives the opened bytes back.

use std::path::Path;

use acta_editor::outline::Outline;
use acta_editor::text::{floor_boundary, line_end, line_start};
use acta_editor::{
    Clipboard, Command, Draft, KeyResult, ListKind, Mark, Selection, active_blocks, blocks,
    inline_map,
};

fn corpus() -> Vec<(String, String)> {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let conformance = root.join("../acta-app/src/markdown_view/testdata");
    let mut texts = Vec::new();
    for spec in ["commonmark-0.31.2.json", "gfm-0.29-extensions.json"] {
        let json = std::fs::read_to_string(conformance.join(spec)).unwrap();
        let examples: Vec<serde_json::Value> = serde_json::from_str(&json).unwrap();
        for ex in examples {
            let md = ex["markdown"].as_str().unwrap().to_string();
            texts.push((format!("{spec} #{}", ex["example"]), md));
        }
    }
    for dir in [conformance.join("corpus"), root.join("testdata/samples")] {
        let mut files: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().path())
            .filter(|p| p.extension().is_some_and(|e| e == "md"))
            .collect();
        files.sort();
        for f in files {
            let text = std::fs::read_to_string(&f).unwrap();
            texts.push((f.file_name().unwrap().to_string_lossy().into(), text));
        }
    }
    let crlf: Vec<_> = texts
        .iter()
        .filter(|(_, t)| t.contains('\n'))
        .map(|(n, t)| {
            (
                format!("{n} (CRLF)"),
                t.replace("\r\n", "\n").replace('\n', "\r\n"),
            )
        })
        .collect();
    texts.extend(crlf);
    // Texts as they come from elsewhere: a BOM, NUL bytes, lone CRs, mixed
    // line endings (on a part of the corpus, and a few written for it).
    let odd: Vec<_> = texts
        .iter()
        .enumerate()
        .filter(|(i, (_, t))| i % 5 == 0 && t.contains('\n'))
        .flat_map(|(i, (n, t))| {
            let lf = t.replace("\r\n", "\n");
            let mut k = 0;
            let mixed: String = lf
                .split_inclusive('\n')
                .map(|line| {
                    k += 1;
                    match (k + i) % 3 {
                        0 => line.replace('\n', "\r\n"),
                        1 => line.replace('\n', "\r"),
                        _ => line.to_string(),
                    }
                })
                .collect();
            [
                (format!("{n} (BOM)"), format!("\u{feff}{t}")),
                (format!("{n} (CR)"), lf.replace('\n', "\r")),
                (format!("{n} (mixed)"), mixed),
                (format!("{n} (NUL)"), lf.replacen(' ', "\0", 2)),
            ]
        })
        .collect();
    texts.extend(odd);
    for (n, t) in [
        ("lone CR list", "- a\r- b\r  - c\r\r> q\r"),
        ("mixed", "# T\r\n\r\n- a\n- b\r1. c\r\n\r```\rx\r```\r"),
        ("NUL", "a\0b\n\n- \0\n\n`\0`\n"),
        ("BOM", "\u{feff}- [ ] Alexandre\n"),
    ] {
        texts.push((n.to_string(), t.to_string()));
    }
    assert!(
        texts.len() > 1300,
        "the corpus is missing: {} texts",
        texts.len()
    );
    texts
}

/// A small deterministic generator (xorshift64*), so a failure replays.
struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        self.0.wrapping_mul(0x2545_f491_4f6c_dd1d)
    }

    fn below(&mut self, n: usize) -> usize {
        if n == 0 {
            0
        } else {
            (self.next() % n as u64) as usize
        }
    }

    fn offset(&mut self, text: &str) -> usize {
        floor_boundary(text, self.below(text.len() + 1))
    }
}

#[test]
fn open_then_save_is_byte_identical() {
    for (name, text) in corpus() {
        let mut draft = Draft::open(text.clone());
        let outline = Outline::parse(&text);
        let cut = blocks(&text, &outline);
        let mut last_end = 0;
        for (i, b) in cut.iter().enumerate() {
            // Whole lines, in order, never overlapping, on char boundaries.
            assert!(
                b.range.start <= b.range.end && b.range.end <= text.len(),
                "{name}"
            );
            assert!(i == 0 || b.range.start > last_end, "{name}: blocks overlap");
            assert!(text.is_char_boundary(b.range.start) && text.is_char_boundary(b.range.end));
            assert_eq!(b.range.start, line_start(&text, b.range.start), "{name}");
            assert_eq!(b.range.end, line_end(&text, b.range.end), "{name}");
            last_end = b.range.end;
            // Every rendered offset maps into the block, in order, and its
            // source offset maps back to a rendered char written there (a
            // tab or an entity shows as several chars from one source byte).
            let map = inline_map(&text, &outline, b);
            let mut last = b.range.start;
            for (r, _) in map.rendered.char_indices() {
                let s = map.to_source(r);
                assert!(b.range.start <= s && s <= b.range.end, "{name}: {r} -> {s}");
                assert!(text.is_char_boundary(s), "{name}");
                assert!(s >= last, "{name}: source offsets go back at {r}");
                last = s;
                let back = map.to_rendered(s);
                assert!(
                    back <= r && map.to_source(back) == s,
                    "{name}: {r} -> {s} -> {back}"
                );
            }
            let active = active_blocks(&cut, Selection::caret(b.range.start));
            assert!(
                active.contains(&i),
                "{name}: block {i} not active at its start"
            );
        }
        // Moving the caret around writes nothing.
        let mut rng = Rng(0x9e37_79b9_7f4a_7c15);
        for _ in 0..4 {
            let at = rng.offset(&text);
            draft.set_selection(Selection::caret(at));
            let _ = draft.active_blocks();
        }
        assert_eq!(draft.text().as_bytes(), text.as_bytes(), "{name}");
        assert_eq!(draft.save(), None, "{name}");
    }
}

fn random_command(rng: &mut Rng, text: &str) -> Command {
    match rng.below(16) {
        0 => Command::Mark(Mark::Bold),
        1 => Command::Mark(Mark::Italic),
        2 => Command::Mark(Mark::Code),
        3 => Command::Mark(Mark::Strike),
        4 => Command::Heading(rng.below(4) as u8),
        5 => Command::List(ListKind::Numbered),
        6 => Command::List(ListKind::Bulleted),
        7 => Command::List(ListKind::Task),
        8 => Command::Quote,
        9 => Command::Enter,
        10 => Command::ShiftEnter,
        11 => Command::Indent,
        12 => Command::Outdent,
        13 => Command::Link {
            url: "https://acta.example/a".into(),
            label: Some("Alexandre".into()),
        },
        14 => Command::RemoveLink,
        _ => Command::ToggleTask(rng.offset(text)),
    }
}

/// The bytes an edit at `selection` may touch: the lines of the selection
/// and of every top-level block it reaches.
fn scope(
    text: &str,
    outline: &Outline,
    selection: Selection,
    extra: Option<usize>,
) -> (usize, usize) {
    let r = selection.range();
    let (mut start, mut end) = (r.start, r.end);
    if let Some(at) = extra {
        start = start.min(at);
        end = end.max(at);
    }
    let (lo, hi) = (start, end);
    for s in &outline.spans {
        if s.parent == Some(0) && s.range.start <= hi && lo <= line_end(text, s.range.end) {
            start = start.min(s.range.start);
            end = end.max(s.range.end);
        }
    }
    (line_start(text, start), line_end(text, end))
}

#[test]
fn edits_leave_the_bytes_outside_their_range_identical() {
    let mut changed = 0usize;
    let texts = corpus();
    for seed in [0x2545_f491_4f6c_dd1d_u64, 0x9e37_79b9_7f4a_7c15] {
        let mut rng = Rng(seed);
        for (name, text) in texts.iter() {
            let mut draft = Draft::open(text.clone());
            for step in 0..16 {
                let before = draft.text().to_string();
                let outline = Outline::parse(&before);
                let a = rng.offset(&before);
                let b = if rng.below(3) == 0 {
                    a
                } else {
                    rng.offset(&before)
                };
                draft.set_selection(Selection::new(a, b));
                let selection = draft.selection();
                let now = (step as u64) * 2_000;
                let mut task_at = None;
                let change = match rng.below(5) {
                    0 => {
                        let s = ["x", "*", "_", "`", "~", "é", "\n"][rng.below(7)];
                        draft.type_text(s, now);
                        None
                    }
                    1 => {
                        let html = "<p>Hi <b>Alexandre</b></p><ul><li>one</li></ul>";
                        let plain = "Hi Alexandre\n- one";
                        let clip = Clipboard {
                            plain: Some(plain),
                            html: (rng.below(2) == 0).then_some(html),
                        };
                        draft.paste(clip, rng.below(4) == 0, now).change
                    }
                    2 => {
                        draft.backspace(now);
                        None
                    }
                    _ => {
                        let cmd = random_command(&mut rng, &before);
                        if let Command::ToggleTask(at) = cmd {
                            task_at = Some(at);
                        }
                        match draft.command(cmd, now) {
                            KeyResult::Changed(c) => Some(c),
                            _ => None,
                        }
                    }
                };
                let after = draft.text().to_string();
                if let Some(c) = &change {
                    // The reported edit is exactly what changed.
                    assert_eq!(
                        &after[..c.edit.range.start],
                        &before[..c.edit.range.start],
                        "{name}"
                    );
                    assert_eq!(
                        &after[after.len() - (before.len() - c.edit.range.end)..],
                        &before[c.edit.range.end..],
                        "{name}"
                    );
                }
                if after != before {
                    changed += 1;
                    // The bytes outside the selection's blocks are identical.
                    let (lo, hi) = scope(&before, &outline, selection, task_at);
                    // A backspace at a block's start reaches the line before.
                    let lo = lo.saturating_sub(2);
                    let (b, a) = (before.as_bytes(), after.as_bytes());
                    let tail = b.len() - hi;
                    assert!(
                        a.len() >= lo.max(tail)
                            && a[..lo] == b[..lo]
                            && a[a.len() - tail..] == b[hi..],
                        "{name}: changed outside {lo}..{hi}\n{before:?}\n{after:?}"
                    );
                }
                let sel = draft.selection();
                assert!(
                    sel.anchor <= after.len() && sel.head <= after.len(),
                    "{name}"
                );
                assert!(after.is_char_boundary(sel.anchor) && after.is_char_boundary(sel.head));
            }
            // Undo walks back through every state to the opened bytes.
            let last = draft.text().to_string();
            while draft.undo() {}
            assert_eq!(draft.text().as_bytes(), text.as_bytes(), "{name}: undo all");
            assert_eq!(draft.save(), None, "{name}");
            while draft.redo() {}
            assert_eq!(draft.text(), last, "{name}: redo all");
        }
    }
    assert!(changed > 20_000, "too few edits exercised: {changed}");
}

#[test]
fn spec_html_converts_without_trouble() {
    // The spec's expected HTML, as clipboards: nothing panics, and what
    // comes out parses.
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../acta-app/src/markdown_view/testdata");
    for spec in ["commonmark-0.31.2.json", "gfm-0.29-extensions.json"] {
        let json = std::fs::read_to_string(root.join(spec)).unwrap();
        let examples: Vec<serde_json::Value> = serde_json::from_str(&json).unwrap();
        for ex in examples {
            let html = ex["html"].as_str().unwrap();
            if let acta_editor::html::Converted::Markdown { text, .. } =
                acta_editor::html::html_to_markdown(html)
            {
                let _ = Outline::parse(&text);
            }
        }
    }
}

/// The outline as kinds, ranges and depths, for comparing two parses.
fn shape(outline: &Outline) -> Vec<(String, std::ops::Range<usize>, usize)> {
    outline
        .spans
        .iter()
        .map(|s| (format!("{:?}", s.kind), s.range.clone(), s.depth))
        .collect()
}

/// Whether markdown-rs parses the text from one of `starts` (each a
/// top-level block start after a blank line in the whole parse) other than
/// the whole parse does from there: a parser quirk no cut can follow (such
/// as an empty list item after a paragraph, a list item with CRLF but not
/// with LF).
fn parser_leaks(text: &str, starts: &[usize]) -> bool {
    let whole = Outline::parse(text);
    starts.iter().any(|&c| {
        let alone = Outline::parse_part(&text[c..], false);
        let alone: Vec<_> = shape(&alone)
            .into_iter()
            .skip(1)
            .map(|(k, r, d)| (k, r.start + c..r.end + c, d))
            .collect();
        let mut tail = Vec::new();
        let mut keep = false;
        for (k, r, d) in shape(&whole).into_iter().skip(1) {
            if d == 1 {
                keep = r.start >= c;
            }
            if keep {
                tail.push((k, r, d));
            }
        }
        alone != tail
    })
}

/// The text cut into chunks of a few bytes (components-editor.md 5, Large
/// texts) parses to the outline of the whole text, before and after random
/// edits, each chunk parsed again on its own. Where they differ, markdown-rs
/// itself parses the text from a chunk's start otherwise than inside the
/// whole text (a quirk of the parser, checked), and that stays rare.
#[test]
fn chunked_parse_is_the_whole_parse() {
    use acta_editor::chunks::{Budget, Chunks};
    let snippets = [
        "\n",
        "\n\n",
        "```\n",
        "~~~",
        "- ",
        "1. ",
        "> ",
        "|",
        "| a |\n|---|\n",
        "    ",
        "a",
        "[x]: /y\n",
        "[^n]: note\n",
        "<div>\n",
        "<!--",
        "-->",
        "$$\n",
        "---\n",
        "#",
        "*",
    ];
    let mut rng = Rng(0x2545_f491_4f6c_dd1d);
    let (mut checks, mut quirks) = (0, Vec::new());
    let mut compare = |name: &str, text: &str, chunks: &Chunks| {
        checks += 1;
        let chunked = shape(&chunks.whole(text.len()).0);
        if chunked == shape(&Outline::parse(text)) {
            return;
        }
        let starts: Vec<usize> = chunks.list.iter().skip(1).map(|c| c.start).collect();
        assert!(
            parser_leaks(text, &starts),
            "{name}: the chunks disagree with the whole parse: {text:?}"
        );
        quirks.push(format!("{name}: {text:?}"));
    };
    for (name, original) in corpus() {
        let target = 1 + rng.below(24);
        let mut text = original.clone();
        let mut chunks = Chunks::build_with_target(&text, target);
        compare(&name, &text, &chunks);
        for step in 0..6 {
            let at = rng.offset(&text);
            let end = floor_boundary(&text, (at + rng.below(12)).min(text.len()));
            let new = if rng.below(3) == 0 {
                ""
            } else {
                snippets[rng.below(snippets.len())]
            };
            text.replace_range(at..end, new);
            chunks.edited(at..end, new.len(), Some(&text));
            if rng.below(2) == 0 {
                chunks.parse_all(&text, Budget::UNLIMITED);
            }
            let mut fresh = chunks.clone();
            fresh.parse_all(&text, Budget::UNLIMITED);
            let mut covered = 0;
            for c in &fresh.list {
                assert_eq!(c.start, covered, "{name} step {step}: a gap");
                covered += c.len;
            }
            assert_eq!(covered, text.len(), "{name} step {step}");
            if fresh.is_fresh() {
                compare(&format!("{name} step {step}"), &text, &fresh);
            } else {
                // Definitions changed: the parse off the UI thread builds
                // everything again.
                chunks = Chunks::build_with_target(&text, target);
                compare(&format!("{name} step {step} (rebuilt)"), &text, &chunks);
            }
        }
    }
    println!("{} quirks in {checks} checks:", quirks.len());
    for q in &quirks {
        println!("  {q}");
    }
    assert!(quirks.len() * 100 < checks, "{} quirks", quirks.len());
}
