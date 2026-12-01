//! The draft's primitives: byte offsets, selections, one-range edits, line
//! endings and lines. Every offset is a byte offset on a char boundary.

use std::ops::Range;

/// A selection in the draft, in byte offsets. `anchor == head` is a caret.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Selection {
    pub anchor: usize,
    pub head: usize,
}

impl Selection {
    pub fn caret(at: usize) -> Self {
        Self {
            anchor: at,
            head: at,
        }
    }

    pub fn new(anchor: usize, head: usize) -> Self {
        Self { anchor, head }
    }

    pub fn range(&self) -> Range<usize> {
        self.anchor.min(self.head)..self.anchor.max(self.head)
    }

    pub fn is_empty(&self) -> bool {
        self.anchor == self.head
    }

    /// The same selection with both ends moved onto char boundaries of
    /// `text` and inside it.
    pub fn clamped(&self, text: &str) -> Self {
        Self {
            anchor: floor_boundary(text, self.anchor),
            head: floor_boundary(text, self.head),
        }
    }
}

/// One replacement of a byte range. Bytes outside `range` are never touched.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Edit {
    pub range: Range<usize>,
    pub text: String,
}

impl Edit {
    pub fn new(range: Range<usize>, text: impl Into<String>) -> Self {
        Self {
            range,
            text: text.into(),
        }
    }

    /// Applies the edit and returns the edit that undoes it.
    pub fn apply(&self, text: &mut String) -> Edit {
        let old = text[self.range.clone()].to_string();
        text.replace_range(self.range.clone(), &self.text);
        Edit {
            range: self.range.start..self.range.start + self.text.len(),
            text: old,
        }
    }

    /// The smallest edit that turns `text[range]` into `new`: the bytes the
    /// two share at both ends are left out of the range.
    pub fn minimal(text: &str, range: Range<usize>, new: &str) -> Edit {
        let old = &text[range.clone()];
        let mut prefix = old
            .bytes()
            .zip(new.bytes())
            .take_while(|(a, b)| a == b)
            .count();
        while !old.is_char_boundary(prefix) || !new.is_char_boundary(prefix) {
            prefix -= 1;
        }
        let max_suffix = (old.len() - prefix).min(new.len() - prefix);
        let mut suffix = old
            .bytes()
            .rev()
            .zip(new.bytes().rev())
            .take(max_suffix)
            .take_while(|(a, b)| a == b)
            .count();
        while !old.is_char_boundary(old.len() - suffix) || !new.is_char_boundary(new.len() - suffix)
        {
            suffix -= 1;
        }
        Edit {
            range: range.start + prefix..range.end - suffix,
            text: new[prefix..new.len() - suffix].to_string(),
        }
    }

    pub fn is_noop(&self, text: &str) -> bool {
        text.get(self.range.clone()) == Some(self.text.as_str())
    }
}

/// What a command does to the draft: one edit and the selection after it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Change {
    pub edit: Edit,
    pub selection: Selection,
}

/// The line ending new lines are written with (components-editor.md 5,
/// Round-trip guarantee): LF unless the text is mostly CRLF.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum LineEnding {
    #[default]
    Lf,
    CrLf,
}

impl LineEnding {
    /// The text's dominant line ending: CRLF when more lines end in CRLF
    /// than in a bare LF, else LF (an empty or one-line text is LF).
    pub fn dominant(text: &str) -> Self {
        let bytes = text.as_bytes();
        let (mut crlf, mut lf) = (0usize, 0usize);
        for (i, b) in bytes.iter().enumerate() {
            if *b == b'\n' {
                if i > 0 && bytes[i - 1] == b'\r' {
                    crlf += 1;
                } else {
                    lf += 1;
                }
            }
        }
        if crlf > lf { Self::CrLf } else { Self::Lf }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Lf => "\n",
            Self::CrLf => "\r\n",
        }
    }

    /// `s` with every line ending (CRLF, LF or a lone CR) written as this one.
    pub fn normalize(self, s: &str) -> String {
        let mut out = String::with_capacity(s.len());
        let mut chars = s.chars().peekable();
        while let Some(c) = chars.next() {
            match c {
                '\r' => {
                    if chars.peek() == Some(&'\n') {
                        chars.next();
                    }
                    out.push_str(self.as_str());
                }
                '\n' => out.push_str(self.as_str()),
                c => out.push(c),
            }
        }
        out
    }
}

/// The largest char boundary at or before `at`, inside `text`.
pub fn floor_boundary(text: &str, at: usize) -> usize {
    let mut at = at.min(text.len());
    while !text.is_char_boundary(at) {
        at -= 1;
    }
    at
}

/// The start of the line holding `at`. Lines end at LF, CRLF or a lone CR,
/// as for markdown-rs.
pub fn line_start(text: &str, at: usize) -> usize {
    match text[..at].rfind(['\n', '\r']) {
        // Between the CR and the LF of a CRLF: the line the CR ends.
        Some(i) if text.as_bytes()[i] == b'\r' && i + 1 == at && text[at..].starts_with('\n') => {
            line_start(text, i)
        }
        Some(i) => i + 1,
        None => 0,
    }
}

/// The end of the line holding `at`, before its line ending.
pub fn line_end(text: &str, at: usize) -> usize {
    text[at..].find(['\n', '\r']).map_or(text.len(), |i| at + i)
}

/// The start of the line after the one holding `at`, or `None` on the last line.
pub fn next_line_start(text: &str, at: usize) -> Option<usize> {
    let end = line_end(text, at);
    match text.as_bytes().get(end)? {
        b'\r' if text.as_bytes().get(end + 1) == Some(&b'\n') => Some(end + 2),
        _ => Some(end + 1),
    }
}

/// The starts of every line that `range` touches, in order.
pub fn line_starts(text: &str, range: Range<usize>) -> Vec<usize> {
    let mut starts = vec![line_start(text, range.start)];
    let mut at = starts[0];
    while let Some(next) = next_line_start(text, at) {
        // A selection ending at the very start of a line does not touch
        // that line.
        if next > range.end || (next == range.end && range.end > range.start) {
            break;
        }
        starts.push(next);
        at = next;
    }
    starts
}

/// True when the line from `start` holds only spaces and tabs.
pub fn is_blank_line(text: &str, start: usize) -> bool {
    text[start..line_end(text, start)]
        .chars()
        .all(|c| c == ' ' || c == '\t')
}

/// Several replacements in one region, each on the original text's
/// offsets, sorted and not overlapping. Turned into one minimal [`Edit`].
#[derive(Debug, Default)]
pub struct Splice {
    ops: Vec<(Range<usize>, String)>,
}

impl Splice {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn replace(&mut self, range: Range<usize>, text: impl Into<String>) {
        self.ops.push((range, text.into()));
    }

    pub fn insert(&mut self, at: usize, text: impl Into<String>) {
        self.replace(at..at, text);
    }

    pub fn delete(&mut self, range: Range<usize>) {
        self.replace(range, "");
    }

    pub fn is_empty(&self) -> bool {
        self.ops.is_empty()
    }

    fn sorted(&mut self) {
        self.ops.sort_by_key(|(r, _)| (r.start, r.end));
    }

    /// Where an offset of the original text lands after the replacements.
    /// An offset at an insertion point moves after the inserted text; one at
    /// the start of a replaced range stays at its start; one inside it lands
    /// at the end of its replacement.
    pub fn map(&mut self, at: usize) -> usize {
        self.sorted();
        let mut shift: isize = 0;
        for (r, new) in &self.ops {
            if at < r.start || (at == r.start && r.start < r.end) {
                break;
            }
            if at < r.end {
                return (r.start as isize + shift) as usize + new.len();
            }
            shift += new.len() as isize - (r.end - r.start) as isize;
        }
        (at as isize + shift) as usize
    }

    /// The one edit that does every replacement, trimmed to the bytes that
    /// change, or `None` when nothing changes.
    pub fn edit(mut self, text: &str) -> Option<Edit> {
        self.sorted();
        let first = self.ops.first()?.0.start;
        let last = self.ops.iter().map(|(r, _)| r.end).max()?;
        let mut new = String::new();
        let mut at = first;
        for (r, s) in &self.ops {
            debug_assert!(r.start >= at, "overlapping splice");
            new.push_str(&text[at..r.start]);
            new.push_str(s);
            at = r.end;
        }
        new.push_str(&text[at..last]);
        let edit = Edit::minimal(text, first..last, &new);
        (!edit.is_noop(text)).then_some(edit)
    }

    /// The change for these replacements with the selection mapped through
    /// them.
    pub fn change(mut self, text: &str, selection: Selection) -> Option<Change> {
        let selection = Selection::new(self.map(selection.anchor), self.map(selection.head));
        let edit = self.edit(text)?;
        Some(Change { edit, selection })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dominant_line_ending() {
        assert_eq!(LineEnding::dominant(""), LineEnding::Lf);
        assert_eq!(LineEnding::dominant("a\r\nb\r\nc\n"), LineEnding::CrLf);
        assert_eq!(LineEnding::dominant("a\r\nb\nc\n"), LineEnding::Lf);
        assert_eq!(LineEnding::dominant("a\r\nb"), LineEnding::CrLf);
        assert_eq!(
            LineEnding::CrLf.normalize("a\nb\r\nc\rd"),
            "a\r\nb\r\nc\r\nd"
        );
        assert_eq!(LineEnding::Lf.normalize("a\r\nb"), "a\nb");
    }

    #[test]
    fn minimal_edit_trims_shared_bytes() {
        let e = Edit::minimal("- a\n- b", 0..7, "- a\n  - b");
        assert_eq!(e, Edit::new(4..4, "  "));
        // A shared byte inside a multi-byte char is not split.
        let e = Edit::minimal("é", 0..2, "è");
        assert_eq!(e.range, 0..2);
    }

    #[test]
    fn lines() {
        let t = "ab\r\ncd\nef";
        assert_eq!(line_start(t, 5), 4);
        assert_eq!(line_end(t, 0), 2);
        assert_eq!(line_end(t, 4), 6);
        assert_eq!(line_end(t, 7), 9);
        assert_eq!(line_starts(t, 0..9), vec![0, 4, 7]);
        assert_eq!(line_starts(t, 0..4), vec![0]);
        assert_eq!(line_starts(t, 4..4), vec![4]);
        // A lone CR ends a line too.
        let t = "ab\rcd\r\nef\r";
        assert_eq!(line_start(t, 4), 3);
        assert_eq!(line_end(t, 0), 2);
        assert_eq!(line_end(t, 3), 5);
        assert_eq!(line_start(t, 6), 3, "between the CR and the LF");
        assert_eq!(line_starts(t, 0..t.len()), vec![0, 3, 7]);
        assert_eq!(next_line_start(t, 7), Some(10));
        assert!(is_blank_line(t, 10));
    }

    #[test]
    fn splice_maps_offsets() {
        let mut s = Splice::new();
        s.insert(0, "# ");
        s.delete(3..5);
        assert_eq!(s.map(0), 2);
        assert_eq!(s.map(4), 5);
        assert_eq!(s.map(6), 6);
        let e = s.edit("abcdefg").unwrap();
        let mut t = "abcdefg".to_string();
        e.apply(&mut t);
        assert_eq!(t, "# abcfg");
    }
}

/// Whether `gap` (the text between the end of one block's last line and
/// the start of the next block) holds a blank line: one with nothing but
/// spaces, tabs and blockquote markers.
pub fn has_blank_line(gap: &str) -> bool {
    let mut lines = gap.split(['\n', '\r']).peekable();
    let mut breaks = 0;
    let mut prev_cr = false;
    for c in gap.chars() {
        match c {
            '\r' => {
                breaks += 1;
                prev_cr = true;
            }
            '\n' if prev_cr => prev_cr = false,
            '\n' => breaks += 1,
            _ => prev_cr = false,
        }
    }
    if breaks < 2 {
        return false;
    }
    // The first piece ends the previous line and the last starts the next
    // one: a blank line is one in between.
    lines.next();
    let middle: Vec<&str> = lines.collect();
    middle[..middle.len().saturating_sub(1)]
        .iter()
        .any(|l| l.chars().all(|c| matches!(c, ' ' | '\t' | '>')))
}

#[cfg(test)]
mod gap_tests {
    use super::has_blank_line;

    #[test]
    fn blank_lines_between_blocks() {
        assert!(!has_blank_line("\n"));
        assert!(!has_blank_line("\r\n  "));
        assert!(has_blank_line("\n\n"));
        assert!(has_blank_line("\r\n\r\n"));
        assert!(has_blank_line("\n  \n  "));
        assert!(has_blank_line("\n>\n> "));
        assert!(has_blank_line("\r\r"));
    }
}
