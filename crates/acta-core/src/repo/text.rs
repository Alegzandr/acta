//! Large text for the file viewer (components-repo.md 5.R.4, Large
//! files): a line index built in chunks, and ranged reads of lines. A file
//! is never held whole: the viewer asks for the lines it draws.

use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom};
use std::ops::Range;
use std::path::Path;

/// The largest text the viewer opens (read lazily).
pub const TEXT_MAX: u64 = 2 * 1024 * 1024 * 1024;
/// What the indexer reads at a time; the first screen shows once the first
/// chunk is indexed.
pub const CHUNK: usize = 4 * 1024 * 1024;
/// A line is cut for display past this many characters ("Line cut").
pub const LINE_CUT: usize = 10_000;
/// The bytes read of a line at most: enough for [`LINE_CUT`] characters.
const CUT_BYTES: u64 = (LINE_CUT * 4) as u64;
/// One read covers a range of lines up to this size; above, line by line.
const SPAN_BYTES: u64 = 8 * 1024 * 1024;

/// Where each line starts, as far as the file has been scanned. Offsets
/// fit 32 bits since a text is at most [`TEXT_MAX`].
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct LineIndex {
    starts: Vec<u32>,
    scanned: u64,
    size: u64,
    done: bool,
    /// The longest line seen: (index, bytes).
    widest: (usize, u64),
}

impl LineIndex {
    /// The index of a file of `size` bytes, starting after a UTF-8 BOM
    /// when `bom`.
    pub fn new(size: u64, bom: bool) -> Self {
        let first = if bom { 3 } else { 0 };
        let size = size.min(TEXT_MAX);
        Self {
            starts: vec![first],
            scanned: u64::from(first),
            size,
            done: size <= u64::from(first),
            widest: (0, 0),
        }
    }

    /// The next bytes of the file, in order from where the scan is.
    pub fn feed(&mut self, chunk: &[u8]) {
        let base = self.scanned;
        for at in memchr::memchr_iter(b'\n', chunk) {
            let next = base + at as u64 + 1;
            self.close_line(next);
            self.starts.push(next as u32);
        }
        self.scanned += chunk.len() as u64;
        if self.scanned >= self.size {
            self.finish();
        }
    }

    fn close_line(&mut self, next: u64) {
        let i = self.starts.len() - 1;
        let len = next - 1 - u64::from(self.starts[i]);
        if len > self.widest.1 {
            self.widest = (i, len);
        }
    }

    /// The whole file was scanned (or it shrank while being read).
    pub fn finish(&mut self) {
        if !self.done {
            self.done = true;
            self.size = self.scanned;
            self.close_line(self.size + 1);
        }
    }

    pub fn done(&self) -> bool {
        self.done
    }

    /// How far the scan is, in bytes.
    pub fn scanned(&self) -> u64 {
        self.scanned
    }

    pub fn size(&self) -> u64 {
        self.size
    }

    /// The lines known: every line whose end was found, and the last one
    /// once the scan is done (a final newline ends the last line, as
    /// `str::lines` counts).
    pub fn lines(&self) -> usize {
        let n = self.starts.len();
        if !self.done {
            return n - 1;
        }
        let last = u64::from(self.starts[n - 1]);
        if last >= self.size { n - 1 } else { n }
    }

    /// The longest line so far (to size the horizontal scroll).
    pub fn widest(&self) -> (usize, u64) {
        self.widest
    }

    /// The bytes of line `i`, its newline excluded (a `\r` before it is
    /// dropped when read).
    pub fn span(&self, i: usize) -> Option<Range<u64>> {
        if i >= self.lines() {
            return None;
        }
        let start = u64::from(self.starts[i]);
        let end = match self.starts.get(i + 1) {
            Some(next) => u64::from(*next) - 1,
            None => self.size,
        };
        Some(start..end.max(start))
    }

    /// [`LineIndex::span`] of each line in `range` that is known.
    pub fn spans(&self, range: Range<usize>) -> Vec<Range<u64>> {
        range.map_while(|i| self.span(i)).collect()
    }
}

/// Builds the index of `file` chunk by chunk, calling `step` after each
/// one with the index so far; `step` returns false to stop.
pub fn index_file(
    mut file: File,
    size: u64,
    bom: bool,
    mut step: impl FnMut(&LineIndex) -> bool,
) -> io::Result<LineIndex> {
    let mut index = LineIndex::new(size, bom);
    file.seek(SeekFrom::Start(index.scanned))?;
    let mut buf = vec![0; CHUNK];
    while !index.done {
        // Never past the size at open: a file that grows meanwhile is
        // read again by the viewer's change check.
        let want = (index.size - index.scanned).min(CHUNK as u64) as usize;
        let n = file.read(&mut buf[..want])?;
        if n == 0 {
            index.finish();
        } else {
            index.feed(&buf[..n]);
        }
        if !step(&index) {
            break;
        }
    }
    Ok(index)
}

/// A line as the viewer draws it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Line {
    pub text: String,
    /// Cut at [`LINE_CUT`] characters.
    pub cut: bool,
}

impl Line {
    fn from_bytes(bytes: &[u8], whole: bool) -> Self {
        let bytes = bytes.strip_suffix(b"\r").unwrap_or(bytes);
        let text = String::from_utf8_lossy(bytes);
        match text.char_indices().nth(LINE_CUT) {
            Some((at, _)) => Line {
                text: text[..at].to_owned(),
                cut: true,
            },
            None => Line {
                text: text.into_owned(),
                cut: !whole,
            },
        }
    }
}

/// `range` of `file`'s bytes.
pub fn read_range(file: &mut File, range: Range<u64>) -> io::Result<Vec<u8>> {
    file.seek(SeekFrom::Start(range.start))?;
    let mut out = Vec::with_capacity((range.end - range.start) as usize);
    file.take(range.end - range.start).read_to_end(&mut out)?;
    Ok(out)
}

/// The lines at `spans` (from [`LineIndex::spans`], consecutive): one
/// read when they are small together, else line by line with each cut at
/// what [`LINE_CUT`] needs.
pub fn read_lines(file: &mut File, spans: &[Range<u64>]) -> io::Result<Vec<Line>> {
    let (Some(first), Some(last)) = (spans.first(), spans.last()) else {
        return Ok(Vec::new());
    };
    if last.end - first.start <= SPAN_BYTES {
        let bytes = read_range(file, first.start..last.end)?;
        return Ok(spans
            .iter()
            .map(|s| {
                let a = ((s.start - first.start) as usize).min(bytes.len());
                let b = ((s.end - first.start) as usize).min(bytes.len());
                Line::from_bytes(&bytes[a..b], true)
            })
            .collect());
    }
    spans
        .iter()
        .map(|s| {
            let end = s.end.min(s.start + CUT_BYTES);
            let bytes = read_range(file, s.start..end)?;
            Ok(Line::from_bytes(&bytes, end == s.end))
        })
        .collect()
}

/// The start of a text file: whether it has a BOM, and whether its first
/// [`crate::files::SNIFF_BYTES`] are text (no NUL, UTF-8 but for a
/// character cut at the end).
pub fn sniff_text(head: &[u8]) -> (bool, bool) {
    let bom = head.starts_with(b"\xEF\xBB\xBF");
    let text = !head.contains(&0)
        && match std::str::from_utf8(head) {
            Ok(_) => true,
            Err(e) => e.error_len().is_none(),
        };
    (bom, text)
}

/// The whole text of `path` when it is at most `max` bytes (a BOM
/// dropped), for what needs it whole (Markdown, copy).
pub fn read_text(path: &Path, max: u64) -> io::Result<Option<String>> {
    let file = File::open(path)?;
    if file.metadata()?.len() > max {
        return Ok(None);
    }
    let mut bytes = Vec::new();
    file.take(max + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > max {
        return Ok(None);
    }
    let text = String::from_utf8_lossy(&bytes);
    Ok(Some(
        text.strip_prefix('\u{feff}').unwrap_or(&text).to_owned(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn index_of(text: &[u8], chunk: usize) -> LineIndex {
        let bom = text.starts_with(b"\xEF\xBB\xBF");
        let mut index = LineIndex::new(text.len() as u64, bom);
        let start = if bom { 3 } else { 0 };
        for part in text[start..].chunks(chunk) {
            index.feed(part);
        }
        index.finish();
        index
    }

    fn texts(path: &Path, index: &LineIndex) -> Vec<String> {
        let mut f = File::open(path).unwrap();
        read_lines(&mut f, &index.spans(0..index.lines()))
            .unwrap()
            .into_iter()
            .map(|l| l.text)
            .collect()
    }

    #[test]
    fn the_index_counts_lines_as_str_lines_does() {
        for text in [
            "",
            "a",
            "a\n",
            "a\nb",
            "a\nb\n",
            "\n\n",
            "Alexandre\r\nwas here\r\n",
            "one\n\ntwo\nthree",
        ] {
            for chunk in [1, 2, 3, 64] {
                let index = index_of(text.as_bytes(), chunk);
                assert_eq!(index.lines(), text.lines().count(), "{text:?} by {chunk}");
            }
        }
    }

    #[test]
    fn lines_are_known_as_the_scan_finds_their_end() {
        let mut index = LineIndex::new(12, false);
        index.feed(b"one\ntw");
        assert_eq!(index.lines(), 1, "the second line is not ended yet");
        assert!(!index.done());
        index.feed(b"o\nthr");
        assert_eq!(index.lines(), 2);
        index.feed(b"e");
        assert!(index.done());
        assert_eq!(index.lines(), 3);
        assert_eq!(index.span(2), Some(8..12));
        assert_eq!(index.span(3), None);
        assert_eq!(index.widest(), (2, 4));
    }

    #[test]
    fn ranged_reads_give_the_lines_without_their_endings() {
        let dir = std::env::temp_dir().join(format!("acta-text-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("log.txt");
        let text = "\u{feff}first\r\nsecond\n\nfourth, Alexandre\nlast";
        std::fs::write(&path, text).unwrap();
        let index = index_file(File::open(&path).unwrap(), text.len() as u64, true, |_| {
            true
        })
        .unwrap();
        assert_eq!(
            texts(&path, &index),
            ["first", "second", "", "fourth, Alexandre", "last"]
        );
        let mut f = File::open(&path).unwrap();
        let middle = read_lines(&mut f, &index.spans(1..3)).unwrap();
        assert_eq!(middle[0].text, "second");
        assert_eq!(middle[1].text, "");
        assert_eq!(index.spans(4..9).len(), 1, "only the known lines");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_very_long_line_is_cut_and_read_in_part() {
        let dir = std::env::temp_dir().join(format!("acta-text-cut-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("wide.txt");
        let long = "é".repeat(LINE_CUT + 50);
        let mut text = String::new();
        // Enough lines for line-by-line reads (over SPAN_BYTES together).
        for _ in 0..450 {
            text.push_str(&long);
            text.push('\n');
        }
        text.push_str("short");
        std::fs::write(&path, &text).unwrap();
        let index = index_of(text.as_bytes(), CHUNK);
        assert_eq!(index.widest().1, long.len() as u64);
        let mut f = File::open(&path).unwrap();
        let all = read_lines(&mut f, &index.spans(0..index.lines())).unwrap();
        assert_eq!(all.len(), 451);
        assert!(all[0].cut);
        assert_eq!(all[0].text.chars().count(), LINE_CUT);
        assert!(!all[450].cut);
        assert_eq!(all[450].text, "short");
        let few = read_lines(&mut f, &index.spans(0..2)).unwrap();
        assert!(few[1].cut, "cut in a single read too");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_cut_character_at_the_end_of_the_head_is_still_text() {
        let head = "Alexandre é".as_bytes();
        assert_eq!(sniff_text(&head[..head.len() - 1]), (false, true));
        assert_eq!(sniff_text(b"a\0b"), (false, false));
        assert_eq!(sniff_text(b"\xEF\xBB\xBFok"), (true, true));
        assert_eq!(sniff_text(b"\xff\xfeabc"), (false, false));
    }
}
