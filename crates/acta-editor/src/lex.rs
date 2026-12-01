//! Line-level lexing of container syntax: blockquote markers, list markers
//! and task boxes. The parser says what a line is; this finds where its
//! markers sit, so commands can rewrite only those bytes.

use crate::text::line_end;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MarkerKind {
    /// `-`, `*` or `+`.
    Bullet(u8),
    /// The number as written and its delimiter, `.` or `)`.
    Ordered { number: u64, delim: u8 },
}

/// A list item's marker on its first line.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Marker {
    /// The first byte of the marker (after any indentation).
    pub start: usize,
    /// Just after the marker's characters (`-`, `12.`).
    pub end: usize,
    /// Where the item's content starts, after the marker's spacing.
    pub content: usize,
    pub kind: MarkerKind,
    /// The task box's `[`, and whether it is checked.
    pub task: Option<(usize, bool)>,
    /// Where the content starts after the task box and its space.
    pub text: usize,
}

impl Marker {
    /// The content offset an item's children are indented by: 2 for `- `,
    /// 3 for `1. ` (components-editor.md 5, `Tab`).
    pub fn width(&self) -> usize {
        self.content - self.start
    }

    /// The marker of the item after this one, as written ("continuing a
    /// list copies the marker and delimiter of the item above").
    pub fn next(&self) -> String {
        let mut s = match self.kind {
            MarkerKind::Bullet(c) => format!("{} ", c as char),
            MarkerKind::Ordered { number, delim } => {
                format!("{}{} ", number.saturating_add(1), delim as char)
            }
        };
        if self.task.is_some() {
            s.push_str("[ ] ");
        }
        s
    }
}

/// Lexes a list marker at `at`, after up to the line's spaces and tabs.
pub fn marker_at(text: &str, at: usize) -> Option<Marker> {
    let end_of_line = line_end(text, at);
    let line = &text.as_bytes()[..end_of_line];
    let mut i = at;
    while i < end_of_line && (line[i] == b' ' || line[i] == b'\t') {
        i += 1;
    }
    let start = i;
    let kind = match line.get(i) {
        Some(&c @ (b'-' | b'*' | b'+')) => {
            i += 1;
            MarkerKind::Bullet(c)
        }
        Some(c) if c.is_ascii_digit() => {
            let digits = line[i..].iter().take_while(|c| c.is_ascii_digit()).count();
            if digits > 9 {
                return None;
            }
            let number: u64 = text[i..i + digits].parse().ok()?;
            i += digits;
            match line.get(i) {
                Some(&d @ (b'.' | b')')) => {
                    i += 1;
                    MarkerKind::Ordered { number, delim: d }
                }
                _ => return None,
            }
        }
        _ => return None,
    };
    let end = i;
    // The spacing: none at the end of the line, 1 to 4 spaces (more means
    // indented code, and the content starts after one), or a tab.
    let content = if end == end_of_line {
        end
    } else {
        match line[end] {
            b'\t' => end + 1,
            b' ' => {
                let spaces = line[end..].iter().take_while(|&&c| c == b' ').count();
                if end + spaces == end_of_line || spaces <= 4 {
                    end + spaces
                } else {
                    end + 1
                }
            }
            _ => return None,
        }
    };
    let mut task = None;
    let mut body = content;
    let rest = &line[content..];
    if rest.len() >= 3
        && rest[0] == b'['
        && rest[2] == b']'
        && matches!(rest[1], b' ' | b'x' | b'X')
    {
        let after = content + 3;
        if after == end_of_line || matches!(line[after], b' ' | b'\t') {
            task = Some((content, rest[1] != b' '));
            body = if after == end_of_line {
                after
            } else {
                after + 1
            };
        }
    }
    Some(Marker {
        start,
        end,
        content,
        kind,
        task,
        text: body,
    })
}

/// The end of a line's first `levels` blockquote markers (each `>` with up
/// to three spaces before it and one optional space after), from the line
/// start `at`. Stops early where a line has fewer (a lazy line).
pub fn after_quotes(text: &str, at: usize, levels: usize) -> usize {
    let end = line_end(text, at);
    let b = text.as_bytes();
    let mut i = at;
    for _ in 0..levels {
        let mut j = i;
        while j < end && j - i < 3 && b[j] == b' ' {
            j += 1;
        }
        if j < end && b[j] == b'>' {
            j += 1;
            if j < end && (b[j] == b' ' || b[j] == b'\t') {
                j += 1;
            }
            i = j;
        } else {
            break;
        }
    }
    i
}

/// The prefix a continuation line takes under `prefix` (the bytes before
/// some content on a line): blockquote markers kept, list markers and task
/// boxes turned into spaces of the same width.
pub fn continuation_prefix(prefix: &str) -> String {
    let b = prefix.as_bytes();
    let mut out = String::new();
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b' ' | b'\t' | b'>' => {
                out.push(b[i] as char);
                i += 1;
            }
            _ => {
                if let Some(m) = marker_at(prefix, i).filter(|m| m.start == i) {
                    let to = m.text.min(b.len()).max(m.end);
                    out.extend(std::iter::repeat_n(' ', prefix[i..to].chars().count()));
                    i = to;
                } else {
                    // Not container syntax: keep its width.
                    let c = prefix[i..].chars().next().unwrap_or(' ');
                    out.push(' ');
                    i += c.len_utf8();
                }
            }
        }
    }
    // A marker at the very end leaves its space out of `prefix[..]`: keep
    // the content column.
    out
}

/// The leading spaces and tabs of the line from `at`, as a byte count.
pub fn leading_ws(text: &str, at: usize) -> usize {
    text[at..line_end(text, at)]
        .bytes()
        .take_while(|&c| c == b' ' || c == b'\t')
        .count()
}

/// An ATX heading's `#` run on the line after `at` (up to three spaces
/// first): the range of the `#`s and the end of the spaces after them.
pub fn atx_at(text: &str, at: usize) -> Option<(usize, usize, usize)> {
    let end = line_end(text, at);
    let b = text.as_bytes();
    let mut i = at;
    while i < end && i - at < 3 && b[i] == b' ' {
        i += 1;
    }
    let hashes = b[i..end].iter().take_while(|&&c| c == b'#').count();
    if hashes == 0 || hashes > 6 {
        return None;
    }
    let after = i + hashes;
    if after < end && b[after] != b' ' && b[after] != b'\t' {
        return None;
    }
    let spaces = b[after..end]
        .iter()
        .take_while(|&&c| c == b' ' || c == b'\t')
        .count();
    Some((i, after, after + spaces))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn markers() {
        let m = marker_at("  - [x] done", 0).unwrap();
        assert_eq!((m.start, m.end, m.content, m.text), (2, 3, 4, 8));
        assert_eq!(m.task, Some((4, true)));
        assert_eq!(m.next(), "- [ ] ");
        let m = marker_at("9) nine", 0).unwrap();
        assert_eq!(m.width(), 3);
        assert_eq!(m.next(), "10) ");
        let m = marker_at("-", 0).unwrap();
        assert_eq!((m.end, m.content), (1, 1));
        assert_eq!(marker_at("-a", 0), None);
        assert_eq!(marker_at("1.5", 0), None);
        let m = marker_at("-      code", 0).unwrap();
        assert_eq!(m.content, 2);
    }

    #[test]
    fn quotes_and_prefixes() {
        assert_eq!(after_quotes("> > a", 0, 2), 4);
        assert_eq!(after_quotes("> > a", 0, 1), 2);
        assert_eq!(after_quotes("lazy", 0, 1), 0);
        assert_eq!(continuation_prefix("> - "), ">   ");
        assert_eq!(continuation_prefix("- [ ] "), "      ");
        assert_eq!(continuation_prefix("1. > "), "   > ");
    }

    #[test]
    fn atx() {
        assert_eq!(atx_at("## Title", 0), Some((0, 2, 3)));
        assert_eq!(atx_at("#Title", 0), None);
        assert_eq!(atx_at("#", 0), Some((0, 1, 1)));
        assert_eq!(atx_at("####### seven", 0), None);
    }
}
