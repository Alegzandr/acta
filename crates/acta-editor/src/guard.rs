//! Every parse with markdown-rs goes through here (the editor's outline,
//! acta-app's renderer and its facts read), because markdown-rs 1.0.0 can
//! take the app down on text a person can type:
//! - it panics (`unreachable!` "mismatched (non-jsx): ListOrdered /
//!   ListUnordered") on an unclosed fence in a list item followed by an item
//!   of the other kind, such as `- ` and three backticks then `1. a`;
//! - it builds and drops its tree recursively, so a text nested deep enough
//!   overflows the stack, which no `catch_unwind` can catch.
//!
//! So: a text nested deeper than [`MAX_DEPTH`] is never parsed, the parse
//! runs under `catch_unwind` with the panic hook quiet for it, and the
//! editor drops its trees without recursion. This needs `panic = "unwind"`,
//! the workspace's setting (Cargo.toml).

use std::cell::Cell;

use markdown::mdast::Node;

use crate::outline::parse_options;

/// The deepest nesting of containers (quotes, list items) parsed as
/// Markdown; a deeper text draws as plain text and has no blocks. gpui-base
/// parses a short text on the UI thread, recursively: a debug build
/// survives 32 levels on a 1 MB stack, and the UI thread has 8 MB on every
/// system (acta-app's build.rs raises it on Windows).
pub const MAX_DEPTH: usize = 16;

/// The deepest mdast tree handed to gpui-base: [`MAX_DEPTH`] containers take
/// two levels each (a list and its item), and inline formats a few more.
pub const MAX_TREE_DEPTH: usize = 64;

thread_local! {
    /// Set while a guarded parse runs on this thread: its panic is expected
    /// and caught, so the panic hook stays quiet for it.
    static QUIET: Cell<bool> = const { Cell::new(false) };
}

/// Wraps the panic hook in place, once, so that it stays quiet for the
/// guarded parse's own thread only while that parse runs; every other
/// panic, on any thread, still reaches it. Called at startup (acta-app's
/// main, `Draft::open`) and before each guarded parse; only the first call
/// does anything. A hook set later by someone else replaces the wrapper,
/// which then costs only the quiet: the panic is still caught.
pub fn install_panic_guard() {
    static WRAP: std::sync::Once = std::sync::Once::new();
    WRAP.call_once(|| {
        let previous = std::panic::take_hook();
        std::panic::set_hook(Box::new(move |info| {
            if !QUIET.try_with(Cell::get).unwrap_or(false) {
                previous(info);
            }
        }));
    });
}

/// Runs `f`, catching a panic, with the panic hook quiet for this thread
/// while it runs.
fn guarded<T>(f: impl FnOnce() -> T) -> Option<T> {
    install_panic_guard();
    let was = QUIET.with(|q| q.replace(true));
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(f));
    QUIET.with(|q| q.set(was));
    result.ok()
}

/// markdown-rs's parse with the rendering contract's options, or `None`
/// for a text nested too deep ([`too_deep`]) or one it panics on. Drop the
/// tree with [`drop_tree`] where it may be deep.
///
/// Front matter is on as gpui-base's render parse has it (Acta's
/// extensions call `frontmatter()`), a fence never closed included: what
/// [`parses`] accepts is then exactly what the render parses.
pub fn to_mdast(text: &str) -> Option<Node> {
    if too_deep(text) {
        return None;
    }
    let options = parse_options();
    guarded(|| markdown::to_mdast(text, &options).ok()).flatten()
}

/// [`to_mdast`] for a part of a text: front matter is recognised only at
/// the start of the whole text (`at_start`), as it would be there.
pub fn to_mdast_with(text: &str, at_start: bool) -> Option<Node> {
    if too_deep(text) {
        return None;
    }
    let mut options = parse_options();
    // A front matter fence never closed is not front matter; markdown-rs
    // would still let its attempt change how later lines parse, which no
    // part of the text could reproduce (chunks.rs).
    options.constructs.frontmatter = at_start && crate::chunks::front_matter_end(text).is_some();
    guarded(|| markdown::to_mdast(text, &options).ok()).flatten()
}

/// Whether `text` may be handed to markdown-rs, and so to gpui-base's
/// `TextView`: not too deep, parsed without a panic, and so is every inline
/// math span's source, which gpui-base parses again on its own with math
/// off (`flatten_unclaimed_math`; Acta claims no inline math, which shows
/// as typed).
pub fn parses(text: &str) -> bool {
    let Some(root) = to_mdast(text) else {
        return false;
    };
    let mut prose = parse_options();
    prose.constructs.math_text = false;
    prose.constructs.math_flow = false;
    let mut ok = true;
    let mut stack = vec![(&root, 0usize)];
    while let Some((node, depth)) = stack.pop() {
        // gpui-base converts the tree recursively: deep inline nesting
        // (emphasis in emphasis...) is refused like deep containers.
        if depth > MAX_TREE_DEPTH {
            ok = false;
            break;
        }
        if let Node::InlineMath(_) = node {
            let literal = node
                .position()
                .and_then(|p| text.get(p.start.offset..p.end.offset))
                .unwrap_or("");
            let parsed = guarded(|| markdown::to_mdast(literal, &prose).ok().map(drop_tree));
            if parsed.is_none() {
                ok = false;
                break;
            }
        }
        if let Some(children) = node.children() {
            stack.extend(children.iter().map(|c| (c, depth + 1)));
        }
    }
    drop_tree(root);
    ok
}

/// Drops a tree without recursion: an mdast tree's own drop recurses once
/// per level.
pub fn drop_tree(root: Node) {
    let mut stack = vec![root];
    while let Some(mut node) = stack.pop() {
        if let Some(children) = node.children_mut() {
            stack.append(children);
        }
    }
}

/// Whether some line of `text` opens more nested containers than
/// [`MAX_DEPTH`]: each `>` and list marker counts one, and so do two
/// columns of indent before them. Lines end at LF, CRLF or a lone CR, as
/// for markdown-rs.
pub fn too_deep(text: &str) -> bool {
    // Lines inside a fenced code block nest nothing.
    let mut fence: Option<(u8, usize)> = None;
    text.split(['\n', '\r']).any(|line| {
        let trimmed = line.trim_start_matches(' ');
        let run = |c: u8| trimmed.bytes().take_while(|b| *b == c).count();
        match fence {
            Some((c, n)) => {
                if run(c) >= n
                    && trimmed
                        .bytes()
                        .skip(run(c))
                        .all(|b| b == b' ' || b == b'\t')
                {
                    fence = None;
                }
                return false;
            }
            None => {
                for c in *b"`~" {
                    if run(c) >= 3 && line.len() - trimmed.len() < 4 {
                        fence = Some((c, run(c)));
                        return false;
                    }
                }
            }
        }
        let bytes = line.as_bytes();
        // A marker counts when a space, a tab or the line's end follows.
        let ends_marker = |at: usize| bytes.get(at).is_none_or(|b| *b == b' ' || *b == b'\t');
        let (mut depth, mut i, mut spaces) = (0usize, 0usize, 0usize);
        while i < bytes.len() {
            match bytes[i] {
                // Only the indent before the first marker stands for the
                // levels above; spaces between markers belong to them.
                b' ' | b'\t' if depth > 0 => {}
                b' ' => spaces += 1,
                b'\t' => spaces += 4,
                b'>' => depth += 1,
                b'-' | b'*' | b'+' if ends_marker(i + 1) => depth += 1,
                b'0'..=b'9' => {
                    let digits = bytes[i..].iter().take_while(|b| b.is_ascii_digit()).count();
                    match bytes.get(i + digits) {
                        Some(b'.' | b')') if digits <= 9 && ends_marker(i + digits + 1) => {
                            depth += 1;
                            i += digits;
                        }
                        _ => break,
                    }
                }
                // A footnote definition `[^x]:` holds its content as a
                // container does.
                b'[' if bytes.get(i + 1) == Some(&b'^') => {
                    match bytes[i + 2..].windows(2).position(|w| w == b"]:") {
                        Some(n) if n > 0 && !bytes[i + 2..i + 2 + n].contains(&b'[') => {
                            depth += 1;
                            i += 2 + n + 1;
                        }
                        _ => break,
                    }
                }
                _ => break,
            }
            i += 1;
        }
        // Indent alone nests nothing; before a marker it stands for the
        // levels above it.
        depth > 0 && depth + spaces / 2 > MAX_DEPTH
    })
}

#[cfg(test)]
mod tests {
    use std::time::{Duration, Instant};

    use super::*;
    use crate::outline::{Outline, blocks};

    /// Texts markdown-rs 1.0.0 panics on.
    pub const PANICS: [&str; 3] = ["- ```\n1. a\n", "1. ~~~\n- a\n", "- ~~~o~~~\n1. _o_ne_.\n"];

    #[test]
    fn texts_the_parser_panics_on_have_no_blocks() {
        for text in PANICS {
            let outline = Outline::parse(text);
            assert_eq!(outline.spans.len(), 1, "{text:?}");
            assert!(blocks(text, &outline).is_empty());
            assert!(!parses(text));
        }
        assert!(parses("- a\n1. b\n\ncosts $5 and *$10*\n"));
        assert!(parses("Alexandre[^1]\n\n[^1]: - a note\n"));
        assert!(!too_deep("[^1]: [link][x] and [^2] inline\n"));
    }

    #[test]
    fn the_guard_is_quiet_for_its_own_panic_only() {
        assert!(!parses(PANICS[0]));
        assert!(!QUIET.with(Cell::get));
        assert!(std::panic::catch_unwind(|| panic!("not guarded")).is_err());
    }

    /// Runs `f` on a thread with a 1 MB stack, within `limit`.
    fn small_stack<T: Send + 'static>(
        limit: Duration,
        f: impl FnOnce() -> T + Send + 'static,
    ) -> T {
        let start = Instant::now();
        let out = std::thread::Builder::new()
            .stack_size(1 << 20)
            .spawn(f)
            .unwrap()
            .join()
            .unwrap();
        assert!(start.elapsed() < limit, "took {:?}", start.elapsed());
        out
    }

    #[test]
    fn deep_texts_are_never_parsed_on_a_small_stack() {
        let deep = [
            format!("{} a\n", ">".repeat(100_000)),
            format!("{}a\n", "- ".repeat(50_000)),
            "- a\r".to_string() + &"  ".repeat(40) + "- b\r",
            (0..40)
                .map(|i| format!("{}- x\r", "  ".repeat(i)))
                .collect(),
            // Footnote definitions nest as containers do.
            format!("{}x\n", "[^a]: ".repeat(5_000)),
            format!("{}x\n", "[^a]: > - ".repeat(2_000)),
        ];
        let empty = small_stack(Duration::from_secs(10), move || {
            deep.iter()
                .all(|t| too_deep(t) && !parses(t) && Outline::parse(t).spans.len() == 1)
        });
        assert!(empty);
    }

    #[test]
    fn the_guard_works_on_a_small_stack() {
        assert!(small_stack(Duration::from_secs(10), || PANICS
            .iter()
            .all(|t| !parses(t))));
    }

    #[test]
    fn deep_inline_nesting_is_dropped_without_recursion() {
        let text = format!("{}a{}\n", "*".repeat(20_000), "*".repeat(20_000));
        let text2 = format!("{}a\n", "[".repeat(50_000));
        let ok = small_stack(Duration::from_secs(30), move || {
            let a = Outline::parse(&text).spans.len();
            let b = Outline::parse(&text2).spans.len();
            // Too deep for gpui-base's recursive conversion.
            a > 0 && b > 0 && !parses(&text) && parses(&text2)
        });
        assert!(ok);
    }
}
