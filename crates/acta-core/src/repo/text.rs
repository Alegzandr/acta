//! Large text for the file viewer (components-repo.md 5.R.4, Large
//! files): a sparse line index built in chunks, and ranged reads of lines.
//! A file is never held whole: the viewer asks for the lines it draws.

use std::fs::File;
use std::io::{self, BufRead, BufReader, Read, Seek, SeekFrom};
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
pub const CUT_BYTES: usize = LINE_CUT * 4;
/// The index keeps the start of one line in this many, and of every line
/// after a line longer than [`CUT_BYTES`]; a read scans from the nearest
/// kept start and jumps over the rest of a long line. A 2 GB file of empty
/// lines keeps 64 MB.
pub const MARK_EVERY: usize = 256;
/// The kept starts live in segments of this many, allocated whole, so
/// feeding the index never moves a large buffer.
const SEGMENT: usize = 1 << 15;
/// The bytes kept from the start and the end of what was indexed, to tell
/// an append from an edit.
const EDGE: usize = 4096;
/// Columns a tab counts for at most in the widest line.
const TAB: u64 = 4;

/// Where lines start, as far as the file has been scanned: (offset, line)
/// of one start in [`MARK_EVERY`] and of each line after a long one.
/// Offsets and lines fit 32 bits since a text is at most [`TEXT_MAX`].
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct LineIndex {
    marks: Vec<Vec<(u32, u32)>>,
    since_mark: usize,
    /// Starts seen, line 0 included.
    starts: usize,
    /// The start of the last line seen, and its tabs so far.
    last_start: u64,
    tabs: u64,
    first: u64,
    scanned: u64,
    size: u64,
    done: bool,
    /// The widest line closed, in columns (a tab counted as four).
    widest: u64,
    /// The first and last [`EDGE`] bytes fed.
    head: Vec<u8>,
    tail: Vec<u8>,
}

/// Where a read of lines begins: a kept start at or before the first line
/// wanted, the kept starts after it up to the last line wanted, and how
/// far the index knows the file.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Cursor {
    offset: u64,
    line: usize,
    jumps: Vec<(usize, u64)>,
    /// Lines known ([`LineIndex::lines`]).
    lines: usize,
    /// The end of what may be read.
    end: u64,
}

impl LineIndex {
    /// The index of a file of `size` bytes, starting after a UTF-8 BOM
    /// when `bom`.
    pub fn new(size: u64, bom: bool) -> Self {
        let first = if bom { 3 } else { 0 };
        let size = size.min(TEXT_MAX);
        let mut index = Self {
            last_start: first,
            first,
            scanned: first,
            size,
            done: size <= first,
            ..Self::default()
        };
        index.start_line(first, false);
        index
    }

    fn start_line(&mut self, at: u64, after_long: bool) {
        if after_long || self.since_mark == 0 {
            if self.marks.last().is_none_or(|s| s.len() == SEGMENT) {
                self.marks.push(Vec::with_capacity(SEGMENT));
            }
            if let Some(segment) = self.marks.last_mut() {
                segment.push((at as u32, self.starts as u32));
            }
            self.since_mark = 0;
        }
        self.since_mark = (self.since_mark + 1) % MARK_EVERY;
        self.starts += 1;
        self.last_start = at;
        self.tabs = 0;
    }

    /// The next bytes of the file, in order from where the scan is.
    pub fn feed(&mut self, chunk: &[u8]) {
        let chunk = &chunk[..chunk
            .len()
            .min((self.size - self.scanned.min(self.size)) as usize)];
        let base = self.scanned;
        for at in memchr::memchr2_iter(b'\n', b'\t', chunk) {
            if chunk[at] == b'\t' {
                self.tabs += 1;
                continue;
            }
            let newline = base + at as u64;
            let len = newline - self.last_start;
            self.widest = self.widest.max(len + (TAB - 1) * self.tabs);
            self.start_line(newline + 1, len > CUT_BYTES as u64);
        }
        if self.head.len() < EDGE {
            let take = (EDGE - self.head.len()).min(chunk.len());
            self.head.extend_from_slice(&chunk[..take]);
        }
        if chunk.len() >= EDGE {
            self.tail.clear();
            self.tail.extend_from_slice(&chunk[chunk.len() - EDGE..]);
        } else {
            self.tail.extend_from_slice(chunk);
            let over = self.tail.len().saturating_sub(EDGE);
            self.tail.drain(..over);
        }
        self.scanned += chunk.len() as u64;
        if self.scanned >= self.size {
            self.finish();
        }
    }

    /// The whole file was scanned (or it shrank while being read).
    pub fn finish(&mut self) {
        if !self.done {
            self.done = true;
            self.size = self.scanned;
            let len = self.size - self.last_start.min(self.size);
            self.widest = self.widest.max(len + (TAB - 1) * self.tabs);
        }
    }

    /// The file grew to `size` (appended to: see [`LineIndex::appended`]):
    /// the scan goes on from where it stopped. False when it did not grow.
    pub fn grow(&mut self, size: u64) -> bool {
        let size = size.min(TEXT_MAX);
        if size <= self.size {
            return false;
        }
        self.size = size;
        self.done = false;
        true
    }

    /// Whether `file` still holds, where the index saw them, the first and
    /// the last bytes it was fed: then a larger file was appended to, not
    /// edited (blocking: off the UI thread).
    pub fn appended(&self, file: &mut File) -> io::Result<bool> {
        let same = |file: &mut File, at: u64, seen: &[u8]| -> io::Result<bool> {
            Ok(read_range(file, at..at + seen.len() as u64)? == seen)
        };
        Ok(same(file, self.first, &self.head)?
            && same(file, self.scanned - self.tail.len() as u64, &self.tail)?)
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
        if self.done && self.last_start < self.size {
            self.starts
        } else {
            self.starts - 1
        }
    }

    /// The widest line so far, in columns with a tab as four, to size the
    /// horizontal scroll.
    pub fn widest(&self) -> u64 {
        self.widest
    }

    /// The bytes the index holds.
    pub fn memory(&self) -> usize {
        self.marks.len() * SEGMENT * std::mem::size_of::<(u32, u32)>()
    }

    /// Where to read from for the lines of `range`.
    pub fn cursor(&self, range: Range<usize>) -> Cursor {
        let at = |line: usize| {
            let segment = self
                .marks
                .partition_point(|s| s[0].1 as usize <= line)
                .max(1)
                - 1;
            let marks = &self.marks[segment];
            let i = marks.partition_point(|m| m.1 as usize <= line).max(1) - 1;
            (segment, i)
        };
        let (segment, i) = at(range.start);
        let (offset, line) = self.marks[segment][i];
        let jumps = self.marks[segment..]
            .iter()
            .flatten()
            .skip(i + 1)
            .take_while(|m| (m.1 as usize) < range.end)
            .map(|m| (m.1 as usize, u64::from(m.0)))
            .collect();
        Cursor {
            offset: u64::from(offset),
            line: line as usize,
            jumps,
            lines: self.lines(),
            end: self.scanned.min(self.size),
        }
    }
}

/// The identity of an open file (volume and file id on Windows, device and
/// inode on Unix): `None` where the file system gives none.
#[cfg(windows)]
pub fn file_identity(file: &File) -> Option<(u64, u128)> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{
        FILE_ID_INFO, FileIdInfo, GetFileInformationByHandleEx,
    };
    let mut info = FILE_ID_INFO::default();
    // SAFETY: the handle is open for the duration of the call, and the
    // buffer is a FILE_ID_INFO of the size passed.
    let ok = unsafe {
        GetFileInformationByHandleEx(
            file.as_raw_handle(),
            FileIdInfo,
            (&raw mut info).cast(),
            std::mem::size_of::<FILE_ID_INFO>() as u32,
        )
    };
    let id = u128::from_le_bytes(info.FileId.Identifier);
    (ok != 0 && id != 0).then_some((info.VolumeSerialNumber, id))
}

/// The identity of an open file (device and inode).
#[cfg(unix)]
pub fn file_identity(file: &File) -> Option<(u64, u128)> {
    use std::os::unix::fs::MetadataExt;
    let meta = file.metadata().ok()?;
    Some((meta.dev(), u128::from(meta.ino())))
}

#[cfg(not(any(windows, unix)))]
pub fn file_identity(_: &File) -> Option<(u64, u128)> {
    None
}

/// The next bytes after `scanned`, at most `buf.len()` and never past
/// `size` (both copied from the index, so the read needs no lock): 0 at
/// the end.
pub fn next_chunk<F: Read + Seek>(
    file: &mut F,
    scanned: u64,
    size: u64,
    buf: &mut [u8],
) -> io::Result<usize> {
    let want = (size.saturating_sub(scanned) as usize).min(buf.len());
    if want == 0 {
        return Ok(0);
    }
    file.seek(SeekFrom::Start(scanned))?;
    let mut n = 0;
    while n < want {
        let read = file.read(&mut buf[n..want])?;
        if read == 0 {
            break;
        }
        n += read;
    }
    Ok(n)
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
    let mut buf = vec![0; CHUNK];
    while !index.done() {
        match next_chunk(&mut file, index.scanned(), index.size(), &mut buf)? {
            0 => index.finish(),
            n => index.feed(&buf[..n]),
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

/// Where line `line` starts, in bytes, read on from `at` (from
/// [`LineIndex::cursor`] of a range that starts with it): the end of what
/// is indexed for a line past the last.
pub fn line_start(file: &mut File, at: &Cursor, line: usize) -> io::Result<u64> {
    if line >= at.lines {
        return Ok(at.end);
    }
    let mut reader = BufReader::with_capacity(64 * 1024, &mut *file);
    reader.seek(SeekFrom::Start(at.offset))?;
    let mut pos = at.offset;
    for _ in at.line..line {
        pos += reader.skip_until(b'\n')? as u64;
    }
    Ok(pos.min(at.end))
}

/// The known lines of `range`, read from `at` (from [`LineIndex::cursor`]
/// of `range`): the lines before it are skipped, each line kept up to what
/// [`LINE_CUT`] needs, and the rest of a long line jumped over to the next
/// kept start.
pub fn read_lines(file: &mut File, at: &Cursor, range: Range<usize>) -> io::Result<Vec<Line>> {
    let last = range.end.min(at.lines);
    if range.start >= last || at.line > range.start {
        return Ok(Vec::new());
    }
    let mut reader = BufReader::with_capacity(64 * 1024, &mut *file);
    reader.seek(SeekFrom::Start(at.offset))?;
    let mut pos = at.offset;
    let mut jumps = at.jumps.iter().peekable();
    let mut line = at.line;
    let mut out = Vec::with_capacity(last - range.start);
    let mut current: Vec<u8> = Vec::new();
    let mut over = false;
    while line < last {
        let buf = reader.fill_buf()?;
        let buf = &buf[..buf.len().min((at.end - pos.min(at.end)) as usize)];
        if buf.is_empty() {
            // The end of what is indexed ends the last line.
            if line >= range.start {
                out.push(Line::from_bytes(&current, !over));
            }
            break;
        }
        let newline = memchr::memchr(b'\n', buf);
        let part = &buf[..newline.unwrap_or(buf.len())];
        if line >= range.start {
            let room = CUT_BYTES - current.len().min(CUT_BYTES);
            if part.len() > room {
                current.extend_from_slice(&part[..room]);
                over = true;
            } else {
                current.extend_from_slice(part);
            }
        }
        if over && newline.is_none() {
            // A long line: what is drawn of it is read; the next line
            // starts at a kept start, or nothing more is wanted.
            while jumps.next_if(|j| j.0 <= line).is_some() {}
            if let Some(&&(next, offset)) = jumps.peek()
                && next == line + 1
            {
                out.push(Line::from_bytes(&std::mem::take(&mut current), false));
                over = false;
                line += 1;
                reader.seek(SeekFrom::Start(offset))?;
                pos = offset;
                continue;
            }
            if line + 1 >= last {
                out.push(Line::from_bytes(&current, false));
                break;
            }
        }
        let used = newline.map_or(buf.len(), |i| i + 1);
        reader.consume(used);
        pos += used as u64;
        if newline.is_some() {
            if line >= range.start {
                out.push(Line::from_bytes(&std::mem::take(&mut current), !over));
                over = false;
            }
            line += 1;
        }
    }
    Ok(out)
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

    fn read(path: &Path, index: &LineIndex, range: Range<usize>) -> Vec<Line> {
        let mut f = File::open(path).unwrap();
        read_lines(&mut f, &index.cursor(range.clone()), range).unwrap()
    }

    fn texts(path: &Path, index: &LineIndex, range: Range<usize>) -> Vec<String> {
        read(path, index, range)
            .into_iter()
            .map(|l| l.text)
            .collect()
    }

    fn scratch(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("acta-text-{}-{name}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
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
        assert_eq!(index_of(b"\xEF\xBB\xBF", 1).lines(), 0, "a BOM alone");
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
        assert_eq!(index.widest(), 4);
    }

    #[test]
    fn ranged_reads_give_the_lines_without_their_endings() {
        let dir = scratch("ranged");
        let path = dir.join("log.txt");
        let text = "\u{feff}first\r\nsecond\n\nfourth, Alexandre\nlast";
        std::fs::write(&path, text).unwrap();
        let index = index_file(File::open(&path).unwrap(), text.len() as u64, true, |_| {
            true
        })
        .unwrap();
        assert_eq!(
            texts(&path, &index, 0..index.lines()),
            ["first", "second", "", "fourth, Alexandre", "last"]
        );
        assert_eq!(texts(&path, &index, 1..3), ["second", ""]);
        assert_eq!(texts(&path, &index, 4..9), ["last"], "only the known lines");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// Lines between two kept starts are found by scanning from the one
    /// before, in any chunking, and the index stays small.
    #[test]
    fn a_sparse_index_finds_every_line() {
        let dir = scratch("sparse");
        let path = dir.join("many.txt");
        let n = 3 * MARK_EVERY + 17;
        let text: String = (0..n)
            .map(|i| format!("line {i} for Alexandre\n"))
            .collect();
        std::fs::write(&path, &text).unwrap();
        for chunk in [7, 4096] {
            let index = index_of(text.as_bytes(), chunk);
            assert_eq!(index.lines(), n);
            for i in [0, 1, MARK_EVERY - 1, MARK_EVERY, 2 * MARK_EVERY + 5, n - 1] {
                assert_eq!(
                    texts(&path, &index, i..i + 1),
                    [format!("line {i} for Alexandre")]
                );
            }
            let across = texts(&path, &index, MARK_EVERY - 2..MARK_EVERY + 2);
            assert_eq!(across.len(), 4);
            assert_eq!(across[3], format!("line {} for Alexandre", MARK_EVERY + 1));
            assert_eq!(index.memory(), SEGMENT * 8, "one segment of starts");
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// A 2 GB file of empty lines keeps at most 64 MB of starts.
    #[test]
    fn the_index_is_bounded() {
        let marks = TEXT_MAX as usize / MARK_EVERY + TEXT_MAX as usize / CUT_BYTES;
        let worst = marks.div_ceil(SEGMENT) * SEGMENT * 8;
        assert!(worst <= 66 * 1024 * 1024, "{worst}");
    }

    #[test]
    fn an_appended_file_is_indexed_on_from_where_it_stopped() {
        let dir = scratch("grow");
        let path = dir.join("app.log");
        std::fs::write(&path, "one\ntwo").unwrap();
        let mut index = index_file(File::open(&path).unwrap(), 7, false, |_| true).unwrap();
        assert_eq!(index.lines(), 2);
        std::fs::write(&path, "one\ntwo, Alexandre\nthree\n").unwrap();
        assert!(index.grow(25));
        assert!(!index.grow(25));
        assert_eq!(index.lines(), 1, "the last line is open again");
        assert!(index.appended(&mut File::open(&path).unwrap()).unwrap());
        let mut f = File::open(&path).unwrap();
        let mut buf = vec![0; 16];
        while !index.done() {
            match next_chunk(&mut f, index.scanned(), index.size(), &mut buf).unwrap() {
                0 => index.finish(),
                n => index.feed(&buf[..n]),
            }
        }
        assert_eq!(
            texts(&path, &index, 0..index.lines()),
            ["one", "two, Alexandre", "three"]
        );
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_very_long_line_is_cut_and_read_in_part() {
        let dir = scratch("cut");
        let path = dir.join("wide.txt");
        let long = "é".repeat(LINE_CUT + 50);
        let mut text = String::new();
        for _ in 0..3 {
            text.push_str(&long);
            text.push('\n');
        }
        text.push_str("short");
        std::fs::write(&path, &text).unwrap();
        let index = index_of(text.as_bytes(), CHUNK);
        assert_eq!(index.widest(), long.len() as u64);
        let all = read(&path, &index, 0..index.lines());
        assert_eq!(all.len(), 4);
        assert!(all[0].cut);
        assert_eq!(all[0].text.chars().count(), LINE_CUT);
        assert!(!all[3].cut);
        assert_eq!(all[3].text, "short");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// An edit is not an append, even when the file grew: an inserted
    /// line moves what the index saw at the end; a file truncated then
    /// grown no longer starts or ends with it.
    #[test]
    fn only_an_append_counts_as_growing() {
        let dir = scratch("edit");
        let path = dir.join("notes.txt");
        let lines: String = (0..2000).map(|i| format!("Alexandre {i}\n")).collect();
        std::fs::write(&path, &lines).unwrap();
        let index = index_file(
            File::open(&path).unwrap(),
            lines.len() as u64,
            false,
            |_| true,
        )
        .unwrap();
        let open = || File::open(&path).unwrap();
        assert!(index.appended(&mut open()).unwrap(), "unchanged");
        std::fs::write(&path, format!("{lines}more\n")).unwrap();
        assert!(index.appended(&mut open()).unwrap(), "appended");
        let inserted = lines.replacen("Alexandre 1000\n", "Alexandre 1000\ninserted\n", 1);
        std::fs::write(&path, &inserted).unwrap();
        assert!(
            !index.appended(&mut open()).unwrap(),
            "a line inserted in the middle"
        );
        let renewed = format!(
            "{}{}",
            "x".repeat(10),
            lines.replace("Alexandre", "Someone!!")
        );
        std::fs::write(&path, &renewed).unwrap();
        assert!(
            !index.appended(&mut open()).unwrap(),
            "truncated then grown"
        );
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn an_open_file_has_an_identity() {
        let dir = scratch("identity");
        let (a, b) = (dir.join("a.txt"), dir.join("b.txt"));
        std::fs::write(&a, "a").unwrap();
        std::fs::write(&b, "b").unwrap();
        let id = |p: &Path| file_identity(&File::open(p).unwrap());
        if let (Some(x), Some(y)) = (id(&a), id(&b)) {
            assert_ne!(x, y);
            assert_eq!(id(&a), Some(x));
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// A line of several MB: its start is drawn, and the lines after it
    /// are reached by a jump, not by reading it through.
    #[test]
    fn a_multi_megabyte_line_is_jumped_over() {
        let dir = scratch("long");
        let path = dir.join("one-line.json");
        let long = "Alexandre,".repeat(400_000);
        let text = format!("first\n{long}\nafter\nlast");
        std::fs::write(&path, &text).unwrap();
        let index = index_of(text.as_bytes(), 1 << 20);
        assert_eq!(index.lines(), 4);
        let cursor = index.cursor(2..4);
        assert_eq!(cursor.line, 2, "a kept start right after the long line");
        let all = read(&path, &index, 0..4);
        assert_eq!(all.len(), 4);
        assert!(all[1].cut);
        assert_eq!(all[1].text.chars().count(), LINE_CUT);
        assert_eq!(all[2].text, "after");
        assert_eq!(all[3].text, "last");
        // A file of one long line and nothing else.
        std::fs::write(&path, &long).unwrap();
        let one = index_of(long.as_bytes(), 1 << 20);
        let line = read(&path, &one, 0..1);
        assert_eq!(line.len(), 1);
        assert!(line[0].cut);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_tab_counts_four_columns_in_the_widest_line() {
        assert_eq!(index_of(b"ab\n\t\tc\nabcd", 2).widest(), 9);
        assert_eq!(index_of(b"abcdefghij\n\t", 3).widest(), 10);
    }

    #[test]
    fn a_cut_character_at_the_end_of_the_head_is_still_text() {
        let head = "Alexandre é".as_bytes();
        assert_eq!(sniff_text(&head[..head.len() - 1]), (false, true));
        assert_eq!(sniff_text(b"a\0b"), (false, false));
        assert_eq!(sniff_text(b"\xEF\xBB\xBFok"), (true, true));
        assert_eq!(sniff_text(b"\xff\xfeabc"), (false, false));
    }

    /// The byte a line starts at, from any kept start: after long lines,
    /// past the last line, with a BOM.
    #[test]
    fn a_line_start_is_found_from_the_index() {
        let mut text = String::from("\u{feff}first\n");
        for i in 0..600 {
            text.push_str(&format!("Alexandre {i}\n"));
            if i == 300 {
                text.push_str(&"x".repeat(CUT_BYTES + 10));
                text.push('\n');
            }
        }
        text.push_str("last");
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("starts.txt");
        std::fs::write(&path, &text).unwrap();
        let open = || File::open(&path).unwrap();
        let index = index_file(open(), text.len() as u64, true, |_| true).unwrap();
        let mut want = vec![3u64];
        want.extend(
            text.bytes()
                .enumerate()
                .filter(|(_, b)| *b == b'\n')
                .map(|(i, _)| i as u64 + 1),
        );
        for (line, start) in want.iter().enumerate() {
            let at = index.cursor(line..line + 1);
            assert_eq!(line_start(&mut open(), &at, line).unwrap(), *start);
        }
        let past = want.len();
        let at = index.cursor(past..past + 1);
        assert_eq!(
            line_start(&mut open(), &at, past).unwrap(),
            text.len() as u64
        );
    }
}
