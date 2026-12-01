//! What the live-preview element needs from the draft, without GPUI
//! (components-editor.md 5, What the caret's block looks like):
//! - the source of an active block as it is shown ([`Shown`]): a list
//!   item's own indentation and line endings' CRs are not drawn, and the
//!   caret never sits inside them;
//! - its styles ([`source_styles`]): syntax characters in `text.tertiary`,
//!   content in its rendered style (bold, italic, code, struck, link text);
//! - where the characters of a rendered block come from ([`align_rendered`]),
//!   so a click on rendered text puts the caret at the clicked character;
//! - caret movement by character and word, and UTF-16 offsets for the
//!   platform's input methods.

use std::ops::Range;

use unicode_segmentation::UnicodeSegmentation as _;

use crate::lex::{after_quotes, atx_at, marker_at};
use crate::outline::{Block, BlockKind, Kind, Outline};
use crate::text::{line_end, line_start, next_line_start};

/// An active block's source as drawn: its text, and which source bytes
/// each run of it shows.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Shown {
    pub text: String,
    /// Runs of shown text: (shown start, source start, length).
    runs: Vec<(usize, usize, usize)>,
    /// The source offset after the block.
    end: usize,
}

impl Shown {
    /// The block `range` of `text` as drawn. In a list item (`list`), the
    /// spaces before the marker and each later line's indentation up to the
    /// item's content column are not drawn. A CRLF shows as its LF, a lone
    /// CR as a LF.
    pub fn of(text: &str, range: Range<usize>, list: bool) -> Self {
        let mut shown = Shown {
            end: range.end,
            ..Shown::default()
        };
        let content_col = if list {
            marker_at(text, line_start(text, range.start))
                .map(|m| m.content - line_start(text, m.start))
        } else {
            None
        };
        let mut at = range.start;
        let mut first = true;
        loop {
            let end = line_end(text, at).min(range.end);
            let mut hide = 0;
            if list {
                let ws = text[at..end]
                    .bytes()
                    .take_while(|&c| c == b' ' || c == b'\t')
                    .count();
                hide = if first {
                    ws
                } else {
                    ws.min(content_col.unwrap_or(0))
                };
            }
            shown.push(at + hide, &text[at + hide..end]);
            first = false;
            if end >= range.end {
                break;
            }
            match next_line_start(text, end) {
                Some(next) if next <= range.end => {
                    shown.push_char(end, '\n');
                    at = next;
                }
                _ => break,
            }
        }
        shown
    }

    fn push(&mut self, src: usize, s: &str) {
        if s.is_empty() {
            return;
        }
        self.runs.push((self.text.len(), src, s.len()));
        self.text.push_str(s);
    }

    fn push_char(&mut self, src: usize, c: char) {
        self.runs.push((self.text.len(), src, c.len_utf8()));
        self.text.push(c);
    }

    /// The source offset of shown offset `at` (the end maps to the block's
    /// end; the end of a line to its line ending).
    pub fn to_source(&self, at: usize) -> usize {
        let i = self.runs.partition_point(|&(l, _, _)| l <= at);
        match i.checked_sub(1).map(|i| self.runs[i]) {
            Some((l, s, len)) if at < l + len => s + (at - l),
            Some((l, s, len)) if at == l + len && i == self.runs.len() => {
                if at == self.text.len() {
                    self.end.max(s + len)
                } else {
                    s + len
                }
            }
            Some((l, s, len)) => s + len.min(at - l),
            None => self.runs.first().map_or(self.end, |r| r.1),
        }
    }

    /// The shown offset of source offset `at`: a byte that is not drawn
    /// (indentation, a CR) maps to the next one that is.
    pub fn to_shown(&self, at: usize) -> usize {
        for &(l, s, len) in &self.runs {
            if at < s {
                return l;
            }
            if at < s + len {
                return l + (at - s);
            }
        }
        self.text.len()
    }

    /// `at` moved out of what is not drawn, onto the next drawn byte.
    pub fn snap(&self, at: usize) -> usize {
        self.to_source(self.to_shown(at))
    }
}

/// How a run of an active block's source is drawn.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Style {
    /// Markdown syntax: `text.tertiary`.
    Syntax,
    Strong,
    Emphasis,
    Strike,
    Code,
    /// A link's text: `accent`, not underlined.
    LinkText,
}

/// The styled runs of `block` (source offsets, possibly overlapping:
/// `Syntax` wins the colour, the other styles add up).
pub fn source_styles(text: &str, outline: &Outline, block: &Block) -> Vec<(Range<usize>, Style)> {
    let r = block.range.clone();
    let mut out: Vec<(Range<usize>, Style)> = Vec::new();
    let syntax = |range: Range<usize>, out: &mut Vec<(Range<usize>, Style)>| {
        if range.start < range.end {
            out.push((range, Style::Syntax));
        }
    };
    let inside = |s: &Range<usize>| s.start >= r.start && s.end <= r.end && s.start < s.end;
    // The extent of a span's children.
    let inner = |i: usize| {
        let mut lo = usize::MAX;
        let mut hi = 0;
        for c in outline.children(i) {
            lo = lo.min(outline.spans[c].range.start);
            hi = hi.max(outline.spans[c].range.end);
        }
        (lo <= hi).then_some(lo..hi)
    };
    let quotes = outline.quote_depth(block.span);
    for (i, s) in outline.spans.iter().enumerate() {
        let range = s.range.clone();
        if !inside(&range) {
            continue;
        }
        match s.kind {
            Kind::Strong | Kind::Emphasis | Kind::Delete => {
                let style = match s.kind {
                    Kind::Strong => Style::Strong,
                    Kind::Emphasis => Style::Emphasis,
                    _ => Style::Strike,
                };
                match inner(i) {
                    Some(inn) => {
                        syntax(range.start..inn.start, &mut out);
                        syntax(inn.end..range.end, &mut out);
                        out.push((inn, style));
                    }
                    None => syntax(range, &mut out),
                }
            }
            Kind::InlineCode | Kind::InlineMath => {
                let src = &text[range.clone()];
                let tick = if s.kind == Kind::InlineCode {
                    b'`'
                } else {
                    b'$'
                };
                let open = src.bytes().take_while(|&c| c == tick).count();
                let close = src
                    .bytes()
                    .rev()
                    .take_while(|&c| c == tick)
                    .count()
                    .min(src.len() - open);
                syntax(range.start..range.start + open, &mut out);
                syntax(range.end - close..range.end, &mut out);
                out.push((range.start + open..range.end - close, Style::Code));
            }
            Kind::Link | Kind::LinkReference | Kind::Image | Kind::ImageReference => {
                match inner(i) {
                    Some(inn) => {
                        syntax(range.start..inn.start, &mut out);
                        syntax(inn.end..range.end, &mut out);
                        out.push((inn, Style::LinkText));
                    }
                    None => syntax(range, &mut out),
                }
            }
            Kind::FootnoteReference | Kind::Definition | Kind::ThematicBreak | Kind::Break => {
                syntax(range, &mut out)
            }
            Kind::Text => escapes(text, range, s.value.as_deref().unwrap_or(""), &mut out),
            Kind::Heading { setext, .. } => {
                let ls = line_start(text, range.start);
                if setext {
                    // The underline.
                    let last = line_start(text, range.end.saturating_sub(1).max(range.start));
                    syntax(last..range.end, &mut out);
                } else if let Some((_, _, after)) = atx_at(text, ls) {
                    syntax(range.start.min(after)..after, &mut out);
                    if let Some(inn) = inner(i) {
                        syntax(inn.end..range.end, &mut out);
                    }
                }
            }
            Kind::ListItem { .. } => {
                if let Some(m) = marker_at(text, line_start(text, range.start)) {
                    syntax(m.start..m.text.max(m.end), &mut out);
                }
            }
            Kind::FootnoteDefinition => {
                if let Some(close) = text[range.clone()].find("]:") {
                    syntax(range.start..range.start + close + 2, &mut out);
                }
            }
            Kind::Code { fenced: true } | Kind::Math | Kind::FrontMatter => {
                let first_end = line_end(text, range.start);
                syntax(range.start..first_end, &mut out);
                let last = line_start(text, range.end.saturating_sub(1).max(range.start));
                if last > range.start {
                    let line = text[last..range.end].trim();
                    let fence = line.starts_with("```")
                        || line.starts_with("~~~")
                        || line.starts_with("$$")
                        || line == "---"
                        || line == "+++";
                    if fence {
                        syntax(last..range.end, &mut out);
                    }
                }
            }
            Kind::Table => table_syntax(text, outline, range, &mut out),
            _ => {}
        }
    }
    // Quote markers on every line of a block inside a blockquote.
    if quotes > 0 {
        let mut at = line_start(text, r.start);
        loop {
            let end = after_quotes(text, at, quotes);
            syntax(at..end, &mut out);
            match next_line_start(text, at) {
                Some(next) if next < r.end => at = next,
                _ => break,
            }
        }
    }
    out.sort_by_key(|(range, _)| (range.start, range.end));
    out
}

/// The source characters of a text node that its value does not hold (an
/// escape's backslash, the rest of an entity) are syntax.
fn escapes(text: &str, range: Range<usize>, value: &str, out: &mut Vec<(Range<usize>, Style)>) {
    let src = &text[range.clone()];
    if src == value || !src.contains(['\\', '&']) {
        return;
    }
    let mut chars = value.chars().peekable();
    let mut i = 0;
    while i < src.len() {
        let c = src[i..].chars().next().unwrap_or(' ');
        match chars.peek() {
            Some(&v) if v == c => {
                chars.next();
            }
            _ if c == '\\' || c == '&' => {
                // The backslash, or the entity up to its `;`.
                let len = if c == '\\' {
                    1
                } else {
                    src[i..].find(';').map_or(1, |s| s + 1)
                };
                out.push((range.start + i..range.start + i + len, Style::Syntax));
                if c == '&' {
                    chars.next();
                }
                i += len;
                continue;
            }
            _ => {}
        }
        i += c.len_utf8();
    }
}

/// A table's pipes and its delimiter row (pipes inside code spans or
/// escaped are content).
fn table_syntax(
    text: &str,
    outline: &Outline,
    range: Range<usize>,
    out: &mut Vec<(Range<usize>, Style)>,
) {
    let codes: Vec<Range<usize>> = outline
        .spans
        .iter()
        .filter(|s| {
            s.kind == Kind::InlineCode && s.range.start >= range.start && s.range.end <= range.end
        })
        .map(|s| s.range.clone())
        .collect();
    let mut row = 0;
    let mut at = line_start(text, range.start);
    loop {
        let end = line_end(text, at).min(range.end);
        if row == 1 {
            out.push((at..end, Style::Syntax));
        } else {
            let b = text.as_bytes();
            for i in at..end {
                if b[i] == b'|'
                    && (i == 0 || b[i - 1] != b'\\')
                    && !codes.iter().any(|c| c.contains(&i))
                {
                    out.push((i..i + 1, Style::Syntax));
                }
            }
        }
        row += 1;
        match next_line_start(text, end) {
            Some(next) if next < range.end => at = next,
            _ => break,
        }
    }
}

/// Where each character of a rendered leaf comes from in `source` (the
/// block's source, starting at `base`): the leaf's characters are found in
/// order (whitespace matches any whitespace, a skipped run is syntax); an
/// object drawn in the flow (`U+FFFC`) maps to where the search stands. A
/// character not found within a short distance maps there too, so one odd
/// character never sends the rest to the block's end.
pub fn align_rendered(leaf: &str, source: &str, base: usize) -> Vec<(usize, usize)> {
    const REACH: usize = 48;
    let mut points = Vec::with_capacity(leaf.len());
    let mut cursor = 0;
    for (i, c) in leaf.char_indices() {
        if c == '\u{fffc}' {
            points.push((i, base + cursor));
            continue;
        }
        let rest = &source[cursor..];
        let window = &rest[..crate::text::floor_boundary(rest, REACH)];
        let found = window
            .char_indices()
            .find(|&(_, s)| s == c || (c.is_whitespace() && s.is_whitespace()));
        match found {
            Some((k, s)) => {
                points.push((i, base + cursor + k));
                cursor += k + s.len_utf8();
            }
            None => points.push((i, base + cursor)),
        }
    }
    points.push((leaf.len(), base + cursor));
    points
}

/// The source offset of `at` in a leaf aligned by [`align_rendered`].
pub fn rendered_to_source(points: &[(usize, usize)], at: usize) -> usize {
    let i = points.partition_point(|&(r, _)| r <= at);
    points[i.saturating_sub(1)].1
}

/// The leaf offset of source offset `at` (the first character written at or
/// after it).
pub fn source_to_rendered(points: &[(usize, usize)], at: usize) -> usize {
    let i = points.partition_point(|&(_, s)| s < at);
    points
        .get(i)
        .map_or_else(|| points.last().map_or(0, |p| p.0), |p| p.0)
}

/// Whether a block of this kind shows a list item's indentation hidden.
pub fn hides_indent(kind: BlockKind) -> bool {
    kind == BlockKind::ListItem
}

// ---- caret movement ----

/// The grapheme boundary before `at` (a CRLF is one step).
pub fn prev_char(text: &str, at: usize) -> usize {
    text[..at]
        .grapheme_indices(true)
        .next_back()
        .map_or(0, |(i, _)| i)
}

/// The grapheme boundary after `at`.
pub fn next_char(text: &str, at: usize) -> usize {
    text[at..]
        .graphemes(true)
        .next()
        .map_or(text.len(), |g| at + g.len())
}

/// The start of the word before `at` (`Mod+Left`): over spaces and
/// punctuation, then over the word.
pub fn prev_word(text: &str, at: usize) -> usize {
    let mut last = 0;
    for (i, w) in text[..at].split_word_bound_indices() {
        if w.chars().any(char::is_alphanumeric) {
            last = i;
        }
    }
    last
}

/// The end of the word after `at` (`Mod+Right`).
pub fn next_word(text: &str, at: usize) -> usize {
    for (i, w) in text[at..].split_word_bound_indices() {
        if w.chars().any(char::is_alphanumeric) {
            return at + i + w.len();
        }
    }
    text.len()
}

/// The word around `at` (a double click): its range, or `at..at` off a word.
pub fn word_at(text: &str, at: usize) -> Range<usize> {
    let ls = line_start(text, at);
    let le = line_end(text, at);
    for (i, w) in text[ls..le].split_word_bound_indices() {
        let (s, e) = (ls + i, ls + i + w.len());
        if s <= at && at <= e && w.chars().any(char::is_alphanumeric) {
            return s..e;
        }
    }
    at..at
}

// ---- UTF-16, for the platform's input methods ----

/// The UTF-16 offset of byte offset `at`.
pub fn to_utf16(text: &str, at: usize) -> usize {
    text[..crate::text::floor_boundary(text, at)]
        .chars()
        .map(char::len_utf16)
        .sum()
}

/// The byte offset of UTF-16 offset `at` (inside a surrogate pair: after it).
pub fn from_utf16(text: &str, at: usize) -> usize {
    let mut units = 0;
    for (i, c) in text.char_indices() {
        if units >= at {
            return i;
        }
        units += c.len_utf16();
    }
    text.len()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::outline::blocks;

    #[test]
    fn a_list_item_hides_its_indentation_and_crs() {
        let text = "  - one\r\n    more\r\n";
        let r = 0..line_end(text, 9);
        let s = Shown::of(text, r.clone(), true);
        assert_eq!(s.text, "- one\nmore");
        assert_eq!(s.to_source(0), 2);
        assert_eq!(&text[s.to_source(6)..s.to_source(6) + 4], "more");
        // The end of the first line maps to its CR.
        assert_eq!(s.to_source(5), 7);
        // Hidden indentation maps to the next shown byte.
        assert_eq!(s.to_shown(0), 0);
        assert_eq!(s.to_shown(10), 6);
        assert_eq!(s.snap(9), 13);
        assert_eq!(s.to_source(s.text.len()), r.end);
        let plain = Shown::of("a\rb", 0..3, false);
        assert_eq!(plain.text, "a\nb");
    }

    fn styles(text: &str) -> Vec<(&str, Style)> {
        let outline = Outline::parse(text);
        let b = blocks(text, &outline);
        source_styles(text, &outline, &b[0])
            .into_iter()
            .map(|(r, s)| (&text[r], s))
            .collect()
    }

    #[test]
    fn syntax_and_content_styles() {
        let s = styles("**Keys** see [ADR](https://e.org/a) `x` \\*");
        assert!(s.contains(&("**", Style::Syntax)));
        assert!(s.contains(&("Keys", Style::Strong)));
        assert!(s.contains(&("[", Style::Syntax)));
        assert!(s.contains(&("](https://e.org/a)", Style::Syntax)));
        assert!(s.contains(&("ADR", Style::LinkText)));
        assert!(s.contains(&("`", Style::Syntax)));
        assert!(s.contains(&("x", Style::Code)));
        assert!(s.contains(&("\\", Style::Syntax)));
        let s = styles("## Title ##");
        assert!(s.contains(&("## ", Style::Syntax)));
        assert!(s.contains(&(" ##", Style::Syntax)));
        let s = styles("- [ ] task");
        assert!(s.contains(&("- [ ] ", Style::Syntax)));
        let s = styles("> quoted *a*\n> more");
        assert!(s.contains(&("> ", Style::Syntax)));
        assert!(s.contains(&("a", Style::Emphasis)));
        let s = styles("| a | `b\\|c` |\n|---|---|\n| 1 | 2 |");
        assert!(s.contains(&("|---|---|", Style::Syntax)));
        assert_eq!(s.iter().filter(|(t, _)| *t == "|").count(), 6);
        let s = styles("```rust\nfn a() {}\n```");
        assert!(s.contains(&("```rust", Style::Syntax)));
        assert!(s.contains(&("```", Style::Syntax)));
    }

    #[test]
    fn rendered_text_finds_its_source() {
        let src = "Some **bold** and `code` with \\*star &amp; [a link](https://e.com).";
        let leaf = "Some bold and code with *star & a link.";
        let p = align_rendered(leaf, src, 100);
        let at = |s: &str| rendered_to_source(&p, leaf.find(s).unwrap()) - 100;
        assert_eq!(at("bold"), 7);
        assert_eq!(&src[at("*star")..at("*star") + 1], "*");
        assert_eq!(&src[at("a link")..at("a link") + 6], "a link");
        assert_eq!(source_to_rendered(&p, 107), 5);
        // An object in the flow keeps the alignment going.
        let p = align_rendered("a \u{fffc} b", "a `x` b", 0);
        assert_eq!(rendered_to_source(&p, 6), 6);
        // Soft breaks render as spaces.
        let p = align_rendered("one two", "one\ntwo", 0);
        assert_eq!(rendered_to_source(&p, 4), 4);
    }

    #[test]
    fn moving_by_char_and_word() {
        let t = "Alexandre écrit, ici.\r\nfin";
        assert_eq!(next_char(t, 10), 12);
        assert_eq!(prev_char(t, 12), 10);
        let crlf = t.find('\r').unwrap();
        assert_eq!(next_char(t, crlf), crlf + 2);
        assert_eq!(next_word(t, 0), 9);
        assert_eq!(next_word(t, 9), 16);
        assert_eq!(prev_word(t, 16), 10);
        assert_eq!(word_at(t, 3), 0..9);
        assert_eq!(word_at(t, 16), 10..16);
        assert_eq!(word_at(t, 17), 17..17);
    }

    #[test]
    fn utf16_offsets() {
        let t = "a😀é";
        assert_eq!(to_utf16(t, 5), 3);
        assert_eq!(from_utf16(t, 3), 5);
        assert_eq!(from_utf16(t, 2), 5);
        assert_eq!(to_utf16(t, t.len()), 4);
        assert_eq!(from_utf16(t, 99), t.len());
    }
}
