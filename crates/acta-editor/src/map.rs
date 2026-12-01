//! Rendered-to-source offset mapping for one block (components-editor.md 5:
//! a click on rendered text puts the caret at the clicked character; a
//! selection in rendered text copies its source).
//!
//! The rendered text is what reading shows of the block: the visible
//! characters of its inline content, a soft line break as a space, a hard
//! break as a newline, leaf blocks (paragraphs, headings) separated by a
//! newline and table cells by a tab. Each rendered character knows the
//! source byte it was written at; an escape maps to the escaped character,
//! an entity to its `&`.

use crate::outline::{Block, Kind, Outline};

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct InlineMap {
    /// What the block shows.
    pub rendered: String,
    /// For each rendered char: its byte offset in `rendered` and the source
    /// byte it comes from. Source offsets never decrease.
    points: Vec<(usize, usize)>,
    /// The source offset after the last rendered character.
    end: usize,
}

impl InlineMap {
    /// The source offset of the rendered offset `at`; the end of the
    /// rendered text maps to the end of the block's content.
    pub fn to_source(&self, at: usize) -> usize {
        if at >= self.rendered.len() {
            return self.end;
        }
        let i = self.points.partition_point(|&(r, _)| r <= at);
        self.points[i.saturating_sub(1)].1
    }

    /// The rendered offset of the source offset `at`: the rendered char
    /// written at or after it (syntax maps to the content that follows).
    pub fn to_rendered(&self, at: usize) -> usize {
        let i = self.points.partition_point(|&(_, s)| s < at);
        self.points.get(i).map_or(self.rendered.len(), |p| p.0)
    }
}

/// Builds the map of `block` from the draft's outline.
pub fn inline_map(text: &str, outline: &Outline, block: &Block) -> InlineMap {
    let range = block.range.clone();
    let mut map = InlineMap::default();
    let mut holder_seen: Option<usize> = None;
    let mut row_seen: Option<usize> = None;
    let leaf_holder = |i: usize| {
        outline.ancestors(i).find(|&a| {
            matches!(
                outline.kind(a),
                Kind::Paragraph | Kind::Heading { .. } | Kind::TableCell
            )
        })
    };
    for (i, span) in outline.spans.iter().enumerate() {
        if span.range.start < range.start || span.range.end > range.end {
            continue;
        }
        let inline_leaf = matches!(
            span.kind,
            Kind::Text | Kind::InlineCode | Kind::InlineMath | Kind::Break | Kind::Html
        );
        let holder = if inline_leaf { leaf_holder(i) } else { None };
        // A literal block (code, math, front matter, an HTML block) is its
        // own holder; an inline leaf needs a paragraph, heading or cell.
        let holder = match holder {
            Some(h) => h,
            None if span.kind.is_literal_block() => i,
            None => continue,
        };
        if holder_seen != Some(holder) {
            let row = (outline.kind(holder) == Kind::TableCell)
                .then(|| outline.spans[holder].parent)
                .flatten();
            if holder_seen.is_some() {
                let sep = if row.is_some() && row == row_seen {
                    '\t'
                } else {
                    '\n'
                };
                let at = map.points.last().map_or(range.start, |p| p.1);
                map.points.push((map.rendered.len(), at));
                map.rendered.push(sep);
            }
            holder_seen = Some(holder);
            row_seen = row;
        }
        if span.kind == Kind::Break {
            map.points.push((map.rendered.len(), span.range.start));
            map.rendered.push('\n');
            map.end = span.range.end;
            continue;
        }
        let value = span.value.as_deref().unwrap_or("");
        let src = &text[span.range.clone()];
        // A fenced block's value starts after its opening line; a code
        // span's after its backticks.
        let skip = match span.kind {
            Kind::Code { fenced: true } | Kind::Math | Kind::FrontMatter => {
                crate::text::next_line_start(src, 0).unwrap_or(src.len())
            }
            Kind::InlineCode | Kind::InlineMath => {
                src.bytes().take_while(|&c| c == b'`' || c == b'$').count()
            }
            _ => 0,
        };
        let soft_breaks = matches!(span.kind, Kind::Text | Kind::InlineCode);
        align(&mut map, src, span.range.start, skip, value, soft_breaks);
    }
    if map.points.is_empty() {
        map.end = range.start;
    }
    map
}

/// Walks `value` along `src` (from `skip`), recording where each char of
/// the value was written. Characters of the source the value does not
/// hold (indentation, quote markers, escapes' backslashes, the rest of an
/// entity) are passed over.
fn align(map: &mut InlineMap, src: &str, base: usize, skip: usize, value: &str, soft_breaks: bool) {
    let mut cursor = skip.min(src.len());
    let mut chars = value.chars().peekable();
    while let Some(c) = chars.next() {
        let pos = loop {
            let rest = &src[cursor..];
            let Some(first) = rest.chars().next() else {
                break src.len();
            };
            if first == c {
                let at = cursor;
                cursor += c.len_utf8();
                break at;
            }
            if first == '\\' && rest[1..].starts_with(c) {
                let at = cursor + 1;
                cursor += 1 + c.len_utf8();
                break at;
            }
            if first == '&' {
                let window = &rest[..floor(rest, 40)];
                if let Some(semi) = window.find(';') {
                    let name = &rest[1..semi];
                    if !name.is_empty()
                        && name
                            .chars()
                            .all(|ch| ch.is_ascii_alphanumeric() || ch == '#')
                    {
                        let at = cursor;
                        cursor += semi + 1;
                        break at;
                    }
                }
            }
            cursor += first.len_utf8();
        };
        // A CRLF shows as its LF; a lone CR is a line ending too.
        if c == '\r' && chars.peek() == Some(&'\n') {
            continue;
        }
        let c = if c == '\r' { '\n' } else { c };
        let shown = if soft_breaks && c == '\n' { ' ' } else { c };
        map.points.push((map.rendered.len(), base + pos));
        map.rendered.push(shown);
        map.end = base + cursor;
    }
}

fn floor(s: &str, at: usize) -> usize {
    crate::text::floor_boundary(s, at)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::outline::blocks;

    fn map_of(text: &str, n: usize) -> InlineMap {
        let outline = Outline::parse(text);
        let b = blocks(text, &outline);
        inline_map(text, &outline, &b[n])
    }

    #[test]
    fn rendered_text_and_offsets() {
        let text = "Some **bold** and `code` with \\*star &amp; [a link](https://e.com).";
        let m = map_of(text, 0);
        assert_eq!(m.rendered, "Some bold and code with *star & a link.");
        // "bold" starts after "**".
        assert_eq!(m.to_source(5), 7);
        // The escaped star maps to the star, not the backslash.
        let star = m.to_source(m.rendered.find('*').unwrap());
        assert_eq!(&text[star - 1..star + 1], "\\*");
        // The entity maps to its `&`.
        let amp = m.to_source(m.rendered.find('&').unwrap());
        assert_eq!(&text[amp..amp + 5], "&amp;");
        // Syntax maps to the content after it.
        assert_eq!(m.to_rendered(5), 5);
        assert_eq!(m.to_rendered(6), 5);
        assert_eq!(m.to_source(m.rendered.len()), text.len());
    }

    #[test]
    fn breaks_items_quotes_and_cells() {
        let m = map_of("line one\nline two\\\nthree", 0);
        assert_eq!(m.rendered, "line one line two\nthree");
        let text = "> - quoted *item*\n>   wrapped";
        let m = map_of(text, 0);
        assert_eq!(m.rendered, "quoted item wrapped");
        assert_eq!(&text[m.to_source(12)..m.to_source(12) + 7], "wrapped");
        let m = map_of("| a | b |\n|---|---|\n| c | d |", 0);
        assert_eq!(m.rendered, "a\tb\nc\td");
        let text = "```rust\nfn main() {}\n```";
        let m = map_of(text, 0);
        assert_eq!(m.rendered, "fn main() {}");
        assert_eq!(m.to_source(0), 8);
    }

    #[test]
    fn crlf_and_multibyte() {
        let text = "Alexandre écrit\r\nici";
        let m = map_of(text, 0);
        assert_eq!(m.rendered, "Alexandre écrit ici");
        let i = m.rendered.find("ici").unwrap();
        assert_eq!(&text[m.to_source(i)..], "ici");
        assert_eq!(m.to_rendered(m.to_source(i)), i);
    }
}
