//! A text file in the viewer, however large (components-repo.md 5.R.4,
//! Large files): its line index built in the background by the core's
//! indexer, its lines read a block at a time as they are drawn, and
//! highlighted from parser checkpoints kept every [`BLOCK`] lines. The UI
//! thread only reads atomics and the blocks that are ready.

use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::ops::Range;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock, RwLock, Weak};

use acta_core::repo::text::{self as core_text, CHUNK, LineIndex};

use crate::markdown_view::highlight::{LineHighlighter, Role};

/// Lines per block: what is read and cached at a time, and the spacing of
/// the highlighter's checkpoints.
pub const BLOCK: usize = 1000;
/// Above this size a file is drawn plain.
pub const HIGHLIGHT_MAX: u64 = 50 * 1024 * 1024;
/// A line longer than this is drawn plain (and skipped by the parser).
pub const HIGHLIGHT_LINE: usize = 8 * 1024;
/// Blocks of text kept in memory per file, and the bytes they may take.
const BLOCKS_KEPT: usize = 32;
const BLOCK_BYTES: usize = 128 * 1024 * 1024;

/// One line as drawn: tabs expanded, cut at [`core_text::LINE_CUT`].
pub struct ShownLine {
    pub text: String,
    pub cut: bool,
    pub runs: Vec<(Range<usize>, Role)>,
}

/// A place in the text: a line, and a byte offset in it as it is shown
/// (tabs expanded). An offset past the end of the line means its end.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord)]
pub struct Pos {
    pub line: usize,
    pub col: usize,
}

/// What a copy of part of a text gives.
#[derive(Debug, PartialEq, Eq)]
pub enum Copied {
    Text(String),
    TooLarge,
}

/// The byte of a line of the file that the shown offset `col` is at: tabs
/// were expanded and bytes that are not UTF-8 replaced when it was drawn.
/// Inside a tab, the byte after it.
fn raw_offset(line: &[u8], col: usize) -> usize {
    let (mut shown, mut raw, mut column) = (0, 0, 0);
    for chunk in line.utf8_chunks() {
        for c in chunk.valid().chars() {
            // Inside a character, its start, as the selection is painted.
            if shown >= col || (c != '\t' && shown + c.len_utf8() > col) {
                return raw;
            }
            raw += c.len_utf8();
            let wide = if c == '\t' { 4 - column % 4 } else { 1 };
            shown += if c == '\t' { wide } else { c.len_utf8() };
            column += wide;
        }
        if !chunk.invalid().is_empty() {
            if shown + char::REPLACEMENT_CHARACTER.len_utf8() > col {
                return raw;
            }
            raw += chunk.invalid().len();
            shown += char::REPLACEMENT_CHARACTER.len_utf8();
            column += 1;
        }
    }
    raw
}

struct Block {
    lines: Arc<Vec<ShownLine>>,
    /// Every line of the block was known and highlighted when it was
    /// read; else it is read again once the index has more.
    complete: bool,
    known_at_read: usize,
    bytes: usize,
    used: u64,
}

#[derive(Default)]
struct State {
    blocks: HashMap<usize, Block>,
    tick: u64,
    pending: HashSet<usize>,
    /// The parser at the start of block `k`, for every `k` reached.
    checkpoints: Vec<LineHighlighter>,
    /// The blocks on screen: queued work outside them is dropped.
    wanted: Range<usize>,
    failed: bool,
}

/// One open text file.
pub struct Doc {
    path: PathBuf,
    lang: Option<String>,
    index: RwLock<LineIndex>,
    state: Mutex<State>,
    /// What the UI thread reads: lines known, index done, the size, the
    /// widest line in bytes.
    lines: AtomicUsize,
    done: AtomicBool,
    size: AtomicU64,
    widest: AtomicU64,
    indexing: AtomicBool,
    /// The file's identity when the indexer opened it (see
    /// [`Doc::appended`]).
    identity: OnceLock<Option<(u64, u128)>>,
    /// Bumped whenever something new can be drawn.
    generation: AtomicU64,
    closed: AtomicBool,
}

impl Doc {
    /// Opens `path` (`size` bytes, a BOM or not) and starts indexing it.
    /// `lang` highlights it unless the file is over [`HIGHLIGHT_MAX`].
    pub fn open(path: PathBuf, size: u64, bom: bool, lang: Option<String>) -> Arc<Doc> {
        let index = LineIndex::new(size, bom);
        let doc = Arc::new(Doc {
            path,
            lang: lang.filter(|_| size <= HIGHLIGHT_MAX),
            done: AtomicBool::new(index.done()),
            index: RwLock::new(index),
            state: Mutex::new(State::default()),
            lines: AtomicUsize::new(0),
            size: AtomicU64::new(size),
            widest: AtomicU64::new(0),
            indexing: AtomicBool::new(false),
            identity: OnceLock::new(),
            generation: AtomicU64::new(0),
            closed: AtomicBool::new(false),
        });
        doc.publish(&doc.read_index());
        start_indexer(&doc);
        doc
    }

    fn read_index(&self) -> std::sync::RwLockReadGuard<'_, LineIndex> {
        self.index.read().unwrap_or_else(|e| e.into_inner())
    }

    fn publish(&self, index: &LineIndex) {
        self.lines.store(index.lines(), Ordering::Relaxed);
        self.widest.store(index.widest(), Ordering::Relaxed);
        self.done.store(index.done(), Ordering::Relaxed);
        self.size.store(index.size(), Ordering::Relaxed);
        self.bump();
    }

    pub fn path(&self) -> &std::path::Path {
        &self.path
    }

    pub fn size(&self) -> u64 {
        self.size.load(Ordering::Relaxed)
    }

    /// Lines known so far, whether the index is done, and the widest line
    /// in bytes. No lock: the UI thread calls it every frame.
    pub fn progress(&self) -> (usize, bool, u64) {
        (
            self.lines.load(Ordering::Relaxed),
            self.done.load(Ordering::Relaxed),
            self.widest.load(Ordering::Relaxed),
        )
    }

    pub fn generation(&self) -> u64 {
        self.generation.load(Ordering::Relaxed)
    }

    /// Indexing, or blocks being read: worth polling for.
    pub fn busy(&self) -> bool {
        !self.done.load(Ordering::Relaxed) || !self.lock().pending.is_empty()
    }

    /// Whether highlighting is on for this file.
    #[cfg(test)]
    pub fn highlighted(&self) -> bool {
        self.lang.is_some()
    }

    pub fn failed(&self) -> bool {
        self.lock().failed
    }

    /// Stops the indexer and drops queued work.
    pub fn close(&self) {
        self.closed.store(true, Ordering::Relaxed);
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn bump(&self) {
        self.generation.fetch_add(1, Ordering::Relaxed);
    }

    /// Whether the file at this path, now `size` bytes, is this one
    /// appended to: the same file (identity, where the system gives one),
    /// larger, its first and last indexed bytes unchanged. Blocking: off
    /// the UI thread. False while it is still being indexed.
    pub fn appended(&self, size: u64) -> bool {
        if !self.done.load(Ordering::Relaxed) || size <= self.size() {
            return false;
        }
        let Ok(mut file) = File::open(&self.path) else {
            return false;
        };
        let known = self.identity.get().copied().flatten();
        if let (Some(known), Some(now)) = (known, core_text::file_identity(&file))
            && known != now
        {
            return false;
        }
        let index = self.read_index();
        index.appended(&mut file).unwrap_or(false)
    }

    /// The file was appended to (see [`Doc::appended`]) and is `size`
    /// bytes: the index goes on from where it stopped and the open last
    /// block is read again. False when it is still indexing or did not
    /// grow (the caller opens it again).
    pub fn grow(self: &Arc<Self>, size: u64) -> bool {
        // Checked without the lock: the indexer holds it while feeding.
        if !self.done.load(Ordering::Relaxed) {
            return false;
        }
        let lines = {
            let mut index = self.index.write().unwrap_or_else(|e| e.into_inner());
            if !index.done() || !index.grow(size) {
                return false;
            }
            self.publish(&index);
            index.lines()
        };
        {
            let mut state = self.lock();
            let last = lines.saturating_sub(1) / BLOCK;
            state.blocks.retain(|k, _| *k < last);
            state.checkpoints.truncate(last + 1);
        }
        start_indexer(self);
        true
    }

    /// The lines of `range` that are read, one entry per line (`None`:
    /// not read yet). Asks for nothing: see [`Doc::want`].
    pub fn peek(&self, range: Range<usize>) -> Vec<Option<(Arc<Vec<ShownLine>>, usize)>> {
        let state = self.lock();
        range
            .map(|i| {
                let k = i / BLOCK;
                state.blocks.get(&k).and_then(|b| {
                    let at = i - k * BLOCK;
                    (at < b.lines.len()).then(|| (b.lines.clone(), at))
                })
            })
            .collect()
    }

    /// The lines on screen: their blocks (and the next one) are read if
    /// they are not, and work queued for blocks off screen is dropped.
    pub fn want(self: &Arc<Self>, range: Range<usize>) {
        let known = self.progress().0;
        let first = range.start / BLOCK;
        let last = range.end.saturating_sub(1) / BLOCK;
        let missing: Vec<usize> = {
            let mut state = self.lock();
            state.wanted = first.saturating_sub(1)..last + 2;
            state.tick += 1;
            let tick = state.tick;
            let mut missing = Vec::new();
            for k in first..=last + 1 {
                if k * BLOCK >= known {
                    break;
                }
                let fresh = match state.blocks.get_mut(&k) {
                    Some(b) => {
                        b.used = tick;
                        b.complete || known <= b.known_at_read
                    }
                    None => false,
                };
                if !fresh {
                    missing.push(k);
                }
            }
            missing.retain(|k| state.pending.insert(*k));
            missing
        };
        for k in missing {
            queue(Arc::downgrade(self), k);
        }
    }

    /// The whole text when it is at most `max` bytes (copy).
    pub fn whole(&self, max: u64) -> Option<String> {
        core_text::read_text(&self.path, max).ok().flatten()
    }

    /// The text from `from` to `to` as the file has it, at most `max`
    /// bytes. Blocking: off the UI thread.
    pub fn copy(&self, from: Pos, to: Pos, max: u64) -> std::io::Result<Copied> {
        let mut file = File::open(&self.path)?;
        let mut byte = |pos: Pos| -> std::io::Result<u64> {
            let at = self.read_index().cursor(pos.line..pos.line + 1);
            let start = core_text::line_start(&mut file, &at, pos.line)?;
            if pos.col == 0 {
                return Ok(start);
            }
            let end = (start + core_text::CUT_BYTES as u64).min(self.size());
            let bytes = core_text::read_range(&mut file, start..end.max(start))?;
            let line = bytes.split(|b| *b == b'\n').next().unwrap_or(&[]);
            let line = line.strip_suffix(b"\r").unwrap_or(line);
            Ok(start + raw_offset(line, pos.col) as u64)
        };
        let (start, end) = (byte(from)?, byte(to)?);
        let end = end.max(start);
        if end - start > max {
            return Ok(Copied::TooLarge);
        }
        let bytes = core_text::read_range(&mut file, start..end)?;
        Ok(Copied::Text(String::from_utf8_lossy(&bytes).into_owned()))
    }

    /// The lines of `range` as they are shown, for find. Blocking: off the
    /// UI thread. Nothing once the document is closed.
    pub fn shown_lines(&self, range: Range<usize>) -> std::io::Result<Vec<String>> {
        if self.closed.load(Ordering::Relaxed) {
            return Ok(Vec::new());
        }
        let lines = self.read(range)?;
        Ok(lines
            .into_iter()
            .map(|l| crate::markdown_view::expand_tabs(&l.text))
            .collect())
    }

    /// Lines `range`, read through the index (on the worker).
    fn read(&self, range: Range<usize>) -> std::io::Result<Vec<core_text::Line>> {
        let cursor = self.read_index().cursor(range.clone());
        let mut file = File::open(&self.path)?;
        core_text::read_lines(&mut file, &cursor, range)
    }

    /// Reads and highlights block `k` (on the worker).
    fn load(&self, k: usize) {
        let (known, done, _) = self.progress();
        let read = self.read(k * BLOCK..(k + 1) * BLOCK);
        let Ok(lines) = read else {
            let mut state = self.lock();
            state.pending.remove(&k);
            state.failed = true;
            drop(state);
            self.bump();
            return;
        };
        let full = lines.len() == BLOCK || done;
        let mut complete = full;
        let mut shown: Vec<ShownLine> = lines
            .into_iter()
            .map(|l| ShownLine {
                text: crate::markdown_view::expand_tabs(&l.text),
                cut: l.cut,
                runs: Vec::new(),
            })
            .collect();
        if let Some(lang) = &self.lang {
            match self.checkpoint(k, lang) {
                Some(mut parser) => {
                    for line in &mut shown {
                        if line.text.len() <= HIGHLIGHT_LINE && !line.cut {
                            line.runs = parser.line(&line.text);
                        }
                    }
                    if full {
                        let mut state = self.lock();
                        if state.checkpoints.len() == k + 1 {
                            state.checkpoints.push(parser);
                        }
                    }
                }
                // Not indexed far enough for the checkpoint: plain for
                // now, highlighted once the index has more.
                None if !done => complete = false,
                // A language with no syntax.
                None => {}
            }
        }
        let bytes = shown
            .iter()
            .map(|l| l.text.len() + l.runs.len() * 24 + 64)
            .sum();
        let mut state = self.lock();
        state.pending.remove(&k);
        state.tick += 1;
        let used = state.tick;
        state.blocks.insert(
            k,
            Block {
                lines: Arc::new(shown),
                complete,
                known_at_read: known,
                bytes,
                used,
            },
        );
        loop {
            let total: usize = state.blocks.values().map(|b| b.bytes).sum();
            if state.blocks.len() <= 1
                || (state.blocks.len() <= BLOCKS_KEPT && total <= BLOCK_BYTES)
            {
                break;
            }
            let Some(oldest) = state
                .blocks
                .iter()
                .filter(|(key, _)| **key != k)
                .min_by_key(|(_, b)| b.used)
                .map(|(key, _)| *key)
            else {
                break;
            };
            state.blocks.remove(&oldest);
        }
        drop(state);
        self.bump();
    }

    /// The parser at the start of block `k`, from the last checkpoint
    /// before it, keeping one at every block on the way.
    fn checkpoint(&self, k: usize, lang: &str) -> Option<LineHighlighter> {
        {
            let mut state = self.lock();
            if state.checkpoints.is_empty() {
                state.checkpoints.push(LineHighlighter::new(lang)?);
            }
            if let Some(found) = state.checkpoints.get(k) {
                return Some(found.clone());
            }
        }
        loop {
            let (at, mut parser) = {
                let state = self.lock();
                let at = state.checkpoints.len() - 1;
                if at >= k {
                    return state.checkpoints.get(k).cloned();
                }
                (at, state.checkpoints[at].clone())
            };
            if self.closed.load(Ordering::Relaxed) {
                return None;
            }
            let lines = self.read(at * BLOCK..(at + 1) * BLOCK).ok()?;
            if lines.len() < BLOCK {
                // Not indexed that far yet.
                return None;
            }
            for line in lines {
                let text = crate::markdown_view::expand_tabs(&line.text);
                if text.len() <= HIGHLIGHT_LINE && !line.cut {
                    parser.line(&text);
                }
            }
            let mut state = self.lock();
            if state.checkpoints.len() == at + 1 {
                state.checkpoints.push(parser);
            }
        }
    }

    #[cfg(test)]
    fn checkpoints(&self) -> usize {
        self.lock().checkpoints.len()
    }
}

/// Starts the indexer unless one runs.
fn start_indexer(doc: &Arc<Doc>) {
    if doc.done.load(Ordering::Relaxed) || doc.indexing.swap(true, Ordering::AcqRel) {
        return;
    }
    let weak = Arc::downgrade(doc);
    if std::thread::Builder::new()
        .name("acta-viewer-index".into())
        .spawn(move || index(weak))
        .is_err()
    {
        doc.indexing.store(false, Ordering::Release);
    }
}

/// The indexer of one file, with the core's index: a chunk at a time,
/// read without the lock and fed under it (a few milliseconds), then
/// published to the atomics the UI reads.
fn index(doc: Weak<Doc>) {
    let Some(path) = doc.upgrade().map(|d| d.path.clone()) else {
        return;
    };
    let file = File::open(&path);
    if let (Some(doc), Ok(file)) = (doc.upgrade(), &file) {
        let _ = doc.identity.set(core_text::file_identity(file));
    }
    let mut buf = vec![0; CHUNK];
    loop {
        let Some(doc) = doc.upgrade() else { return };
        if doc.closed.load(Ordering::Relaxed) {
            doc.indexing.store(false, Ordering::Release);
            return;
        }
        // Where to read, copied under the lock; the read is done without
        // it.
        let (scanned, size) = {
            let index = doc.read_index();
            (index.scanned(), index.size())
        };
        let read = match &file {
            Ok(file) => {
                let mut file: &File = file;
                core_text::next_chunk(&mut file, scanned, size, &mut buf)
            }
            Err(_) => Err(std::io::Error::other("unreadable")),
        };
        let mut index = doc.index.write().unwrap_or_else(|e| e.into_inner());
        match read {
            Ok(0) => index.finish(),
            Ok(n) => index.feed(&buf[..n]),
            Err(_) => {
                index.finish();
                doc.lock().failed = true;
            }
        }
        if index.done() {
            // Cleared under the lock, before `done` is published: a grow
            // that sees the index done finds no indexer running and
            // starts one.
            doc.indexing.store(false, Ordering::Release);
            doc.publish(&index);
            return;
        }
        doc.publish(&index);
    }
}

// ---- the worker ----

/// Jobs, newest first: what was scrolled to last is read first.
struct Queue {
    jobs: Mutex<Vec<(Weak<Doc>, usize)>>,
    ready: Condvar,
}

static QUEUE: OnceLock<Queue> = OnceLock::new();

fn queue(doc: Weak<Doc>, k: usize) {
    let q = QUEUE.get_or_init(|| {
        // The parser recurses (fancy-regex): a large stack, as the
        // Markdown highlighter's worker.
        let _ = std::thread::Builder::new()
            .name("acta-viewer-text".into())
            .stack_size(16 * 1024 * 1024)
            .spawn(work);
        Queue {
            jobs: Mutex::new(Vec::new()),
            ready: Condvar::new(),
        }
    });
    q.jobs
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .push((doc, k));
    q.ready.notify_one();
}

fn work() {
    let q = loop {
        if let Some(q) = QUEUE.get() {
            break q;
        }
        std::thread::yield_now();
    };
    loop {
        let (doc, k) = {
            let mut jobs = q.jobs.lock().unwrap_or_else(|e| e.into_inner());
            loop {
                if let Some(job) = jobs.pop() {
                    break job;
                }
                jobs = q.ready.wait(jobs).unwrap_or_else(|e| e.into_inner());
            }
        };
        let Some(doc) = doc.upgrade() else { continue };
        let skip = doc.closed.load(Ordering::Relaxed) || !doc.lock().wanted.contains(&k);
        if skip {
            doc.lock().pending.remove(&k);
            continue;
        }
        // A panic in the parser leaves the block unread; asked again later.
        if std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| doc.load(k))).is_err() {
            doc.lock().pending.remove(&k);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    fn wait_for(doc: &Arc<Doc>, range: Range<usize>) -> Vec<(Arc<Vec<ShownLine>>, usize)> {
        let deadline = Instant::now() + Duration::from_secs(20);
        loop {
            doc.want(range.clone());
            let lines = doc.peek(range.clone());
            if lines.iter().all(Option::is_some) {
                return lines.into_iter().flatten().collect();
            }
            assert!(Instant::now() < deadline, "lines never came");
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    fn write(name: &str, text: &str) -> (PathBuf, PathBuf) {
        let dir = std::env::temp_dir().join(format!("acta-viewer-{}-{name}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(name);
        std::fs::write(&path, text).unwrap();
        (dir, path)
    }

    fn wait_indexed(doc: &Doc) {
        let deadline = Instant::now() + Duration::from_secs(20);
        while !doc.progress().1 {
            assert!(Instant::now() < deadline);
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    /// A block far down is highlighted as the whole file read from the
    /// top would be: the checkpoints carry the state (here, a block
    /// comment opened in the first block and closed in the third).
    #[test]
    fn a_column_inside_a_character_is_its_start() {
        let line = "aéb".as_bytes();
        assert_eq!([1, 2, 3, 4].map(|c| raw_offset(line, c)), [1, 1, 3, 4]);
        // A byte that is not UTF-8 is drawn as a character of three.
        let line = b"a\xffb";
        assert_eq!([1, 2, 3, 4].map(|c| raw_offset(line, c)), [1, 1, 1, 2]);
    }

    #[test]
    fn a_far_block_is_highlighted_from_its_checkpoint() {
        let mut text = String::from("/* Alexandre's notes\n");
        for i in 0..2 * BLOCK + 10 {
            text.push_str(&format!("still inside {i}\n"));
        }
        text.push_str("*/\nfn after() {}\n");
        let (dir, path) = write("far.rs", &text);
        let doc = Doc::open(path, text.len() as u64, false, Some("rust".into()));
        wait_indexed(&doc);
        let total = doc.progress().0;
        assert_eq!(total, text.lines().count());
        let lines = wait_for(&doc, total - 3..total);
        let (block, at) = &lines[0];
        let inside = &block[*at];
        assert!(inside.text.starts_with("still inside"));
        assert!(
            inside.runs.iter().all(|(_, role)| *role == Role::Comment) && !inside.runs.is_empty(),
            "still a comment: {:?}",
            inside.runs
        );
        let (block, at) = &lines[2];
        assert!(
            block[*at].runs.iter().any(|(_, r)| *r != Role::Comment),
            "code again after the comment"
        );
        assert!(doc.checkpoints() >= 3, "one at every block on the way");
        doc.close();
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn large_files_and_long_lines_are_drawn_plain() {
        let long = format!("let x = \"{}\";", "a".repeat(HIGHLIGHT_LINE));
        let text = format!("let a = 1;\n{long}\nlet b = 2;\n");
        let (dir, path) = write("long.rs", &text);
        let doc = Doc::open(path.clone(), text.len() as u64, false, Some("rust".into()));
        wait_indexed(&doc);
        let lines = wait_for(&doc, 0..3);
        let runs = |i: usize| lines[i].0[lines[i].1].runs.len();
        assert!(runs(0) > 0 && runs(2) > 0);
        assert_eq!(runs(1), 0, "the long line is plain");
        assert_eq!(
            doc.progress().2,
            long.len() as u64,
            "the widest line, in bytes"
        );
        let big = Doc::open(path, HIGHLIGHT_MAX + 1, false, Some("rust".into()));
        assert!(!big.highlighted());
        doc.close();
        big.close();
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn lines_show_while_the_index_grows_and_a_bom_is_skipped() {
        let mut text = String::from("\u{feff}");
        for i in 0..3 * BLOCK {
            text.push_str(&format!("line {i}\tAlexandre\n"));
        }
        let (dir, path) = write("log.txt", &text);
        let doc = Doc::open(path, text.len() as u64, true, None);
        let first = wait_for(&doc, 0..2);
        assert_eq!(first[0].0[first[0].1].text, "line 0  Alexandre");
        wait_indexed(&doc);
        assert_eq!(doc.progress().0, 3 * BLOCK);
        let last = wait_for(&doc, 3 * BLOCK - 1..3 * BLOCK);
        let want = crate::markdown_view::expand_tabs(&format!("line {}\tAlexandre", 3 * BLOCK - 1));
        assert_eq!(last[0].0[last[0].1].text, want);
        doc.close();
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// A log that is appended to keeps its document: the index goes on
    /// and the last block is read again with the new lines.
    #[test]
    fn an_appended_file_keeps_its_doc() {
        let (dir, path) = write("app.log", "one\ntwo, Alexandre\n");
        let doc = Doc::open(path.clone(), 19, false, None);
        wait_indexed(&doc);
        let lines = wait_for(&doc, 0..2);
        assert_eq!(lines[1].0[lines[1].1].text, "two, Alexandre");
        std::fs::write(&path, "one\ntwo, Alexandre\nthree\n").unwrap();
        assert!(doc.appended(25));
        assert!(doc.grow(25));
        wait_indexed(&doc);
        assert_eq!(doc.progress().0, 3);
        let lines = wait_for(&doc, 0..3);
        assert_eq!(lines[2].0[lines[2].1].text, "three");
        assert!(!doc.grow(10), "a file that shrank is opened again");
        doc.close();
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// An edit that makes the file larger is not an append: the doc says
    /// so and the viewer opens the file again, whose lines match.
    #[test]
    fn an_edit_in_the_middle_is_no_append() {
        let lines: String = (0..3000).map(|i| format!("Alexandre {i}\n")).collect();
        let (dir, path) = write("edited.log", &lines);
        let doc = Doc::open(path.clone(), lines.len() as u64, false, None);
        wait_indexed(&doc);
        let edited = lines.replacen("Alexandre 1500\n", "Alexandre 1500\ninserted\n", 1);
        std::fs::write(&path, &edited).unwrap();
        assert!(!doc.appended(edited.len() as u64));
        let again = Doc::open(path.clone(), edited.len() as u64, false, None);
        wait_indexed(&again);
        let got = wait_for(&again, 1500..1503);
        let texts: Vec<&str> = got.iter().map(|(b, i)| b[*i].text.as_str()).collect();
        assert_eq!(texts, ["Alexandre 1500", "inserted", "Alexandre 1501"]);
        // Truncated, then grown past its old size.
        let renewed = format!(
            "{}{}",
            lines.replace("Alexandre", "Someone"),
            "tail\n".repeat(2000)
        );
        std::fs::write(&path, &renewed).unwrap();
        assert!(renewed.len() > lines.len());
        assert!(!doc.appended(renewed.len() as u64));
        doc.close();
        again.close();
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// A grow the moment the indexer finishes always finds an indexer:
    /// many appends in a row, each grown as soon as the index is done.
    #[test]
    fn a_grow_right_after_indexing_is_never_lost() {
        let (dir, path) = write("race.log", "start\n");
        let doc = Doc::open(path.clone(), 6, false, None);
        let mut text = String::from("start\n");
        for i in 0..200 {
            let deadline = Instant::now() + Duration::from_secs(20);
            while !doc.progress().1 {
                assert!(Instant::now() < deadline, "indexing stalled at {i}");
                std::thread::yield_now();
            }
            text.push_str(&format!("Alexandre {i}\n"));
            std::fs::write(&path, &text).unwrap();
            assert!(doc.grow(text.len() as u64), "grow {i}");
        }
        wait_indexed(&doc);
        assert_eq!(doc.progress().0, 201);
        doc.close();
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// Peeking asks for nothing: no block is read for a row that is only
    /// measured.
    #[test]
    fn peeking_reads_nothing() {
        let (dir, path) = write("peek.txt", "a\nb\n");
        let doc = Doc::open(path, 4, false, None);
        wait_indexed(&doc);
        assert!(doc.peek(0..2).iter().all(Option::is_none));
        std::thread::sleep(Duration::from_millis(50));
        assert!(doc.peek(0..2).iter().all(Option::is_none));
        assert!(!doc.busy());
        doc.close();
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// A shown offset is a byte of the file: tabs, accents and a byte that
    /// is not UTF-8 before it.
    #[test]
    fn shown_offsets_map_to_the_files_bytes() {
        let line = b"a\tb\xffc\xc3\xa9d";
        let shown = crate::markdown_view::expand_tabs(&String::from_utf8_lossy(line));
        assert_eq!(shown, "a   b\u{fffd}c\u{e9}d");
        for (c, raw) in [('b', 2), ('c', 4), ('\u{e9}', 5), ('d', 7)] {
            assert_eq!(raw_offset(line, shown.find(c).unwrap()), raw, "{c}");
        }
        assert_eq!(raw_offset(line, 0), 0);
        assert_eq!(raw_offset(line, 2), 2, "inside the tab: after it");
        assert_eq!(raw_offset(line, shown.len()), line.len());
        assert_eq!(raw_offset(line, usize::MAX), line.len());
    }

    /// Part of a text copies as the file has it, from lines never read by
    /// the view, and nothing past the limit.
    #[test]
    fn a_selection_copies_the_files_own_bytes() {
        let mut text = String::new();
        for i in 0..2 * BLOCK {
            text.push_str(&format!("\tAlexandre {i}\r\n"));
        }
        let (dir, path) = write("copy.txt", &text);
        let doc = Doc::open(path, text.len() as u64, false, None);
        wait_indexed(&doc);
        let at = |line, col| Pos { line, col };
        let copy = |a, b| doc.copy(a, b, COPY).unwrap();
        const COPY: u64 = 1 << 20;
        // From inside a line to inside the next one.
        assert_eq!(
            copy(at(1500, 14), at(1501, 6)),
            Copied::Text("1500\r\n\tAl".into())
        );
        // A whole line with its break, and the end of a line without it.
        assert_eq!(
            copy(at(1999, 0), at(2000, 0)),
            Copied::Text("\tAlexandre 1999\r\n".into())
        );
        assert_eq!(
            copy(at(3, 0), at(3, usize::MAX)),
            Copied::Text("\tAlexandre 3".into())
        );
        assert_eq!(copy(at(0, 0), at(2000, 0)), Copied::Text(text.clone()));
        assert_eq!(
            doc.copy(at(0, 0), at(2000, 0), 100).unwrap(),
            Copied::TooLarge
        );
        doc.close();
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
