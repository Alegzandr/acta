//! A text file in the viewer, however large (components-repo.md 5.R.4,
//! Large files): its line index built in the background, its lines read
//! a block at a time as they are drawn, and highlighted from parser
//! checkpoints kept every [`BLOCK`] lines. Nothing here runs on the UI
//! thread but the lookups of what is ready.

use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::ops::Range;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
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
/// Blocks of text kept in memory per file.
const BLOCKS_KEPT: usize = 32;

/// One line as drawn: tabs expanded, cut at [`core_text::LINE_CUT`].
pub struct ShownLine {
    pub text: String,
    pub cut: bool,
    pub runs: Vec<(Range<usize>, Role)>,
}

struct Block {
    lines: Arc<Vec<ShownLine>>,
    /// Every line of the block was known and highlighted when it was
    /// read; else it is read again once the index has more.
    complete: bool,
    known_at_read: usize,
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
    bom: bool,
    size: u64,
    lang: Option<String>,
    index: RwLock<LineIndex>,
    state: Mutex<State>,
    /// Bumped whenever something new can be drawn.
    generation: AtomicU64,
    closed: AtomicBool,
}

impl Doc {
    /// Opens `path` (`size` bytes, a BOM or not) and starts indexing it.
    /// `lang` highlights it unless the file is over [`HIGHLIGHT_MAX`].
    pub fn open(path: PathBuf, size: u64, bom: bool, lang: Option<String>) -> Arc<Doc> {
        let doc = Arc::new(Doc {
            path,
            bom,
            size,
            lang: lang.filter(|_| size <= HIGHLIGHT_MAX),
            index: RwLock::new(LineIndex::new(size, bom)),
            state: Mutex::new(State::default()),
            generation: AtomicU64::new(0),
            closed: AtomicBool::new(false),
        });
        let weak = Arc::downgrade(&doc);
        let _ = std::thread::Builder::new()
            .name("acta-viewer-index".into())
            .spawn(move || index(weak));
        doc
    }

    pub fn size(&self) -> u64 {
        self.size
    }

    /// Lines known so far, whether the index is done, the widest line.
    pub fn progress(&self) -> (usize, bool, usize) {
        let index = self.index.read().unwrap_or_else(|e| e.into_inner());
        (index.lines(), index.done(), index.widest().0)
    }

    pub fn generation(&self) -> u64 {
        self.generation.load(Ordering::Relaxed)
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

    /// The lines `range` is drawn with, one entry per line: `None` for a
    /// line not read yet (its block is asked for, with the next one).
    pub fn lines(
        self: &Arc<Self>,
        range: Range<usize>,
    ) -> Vec<Option<(Arc<Vec<ShownLine>>, usize)>> {
        let known = self.progress().0;
        let first = range.start / BLOCK;
        let last = range.end.saturating_sub(1) / BLOCK;
        let mut missing = Vec::new();
        let out = {
            let mut state = self.lock();
            state.wanted = first.saturating_sub(1)..last + 2;
            state.tick += 1;
            let tick = state.tick;
            let mut out = Vec::with_capacity(range.len());
            for i in range {
                let k = i / BLOCK;
                let found = state.blocks.get_mut(&k).and_then(|b| {
                    b.used = tick;
                    let stale = !b.complete && known > b.known_at_read;
                    if stale && !missing.contains(&k) {
                        missing.push(k);
                    }
                    let at = i - k * BLOCK;
                    (at < b.lines.len()).then(|| (b.lines.clone(), at))
                });
                if found.is_none() && !missing.contains(&k) {
                    missing.push(k);
                }
                out.push(found);
            }
            // Ahead of the screen: the next block.
            if !state.blocks.contains_key(&(last + 1)) && (last + 1) * BLOCK < known {
                missing.push(last + 1);
            }
            missing.retain(|k| state.pending.insert(*k));
            out
        };
        for k in missing {
            queue(Arc::downgrade(self), k);
        }
        out
    }

    /// The whole text when it is at most `max` bytes (copy).
    pub fn whole(&self, max: u64) -> Option<String> {
        core_text::read_text(&self.path, max).ok().flatten()
    }

    /// Reads and highlights block `k` (on the worker).
    fn load(&self, k: usize) {
        let spans = {
            let index = self.index.read().unwrap_or_else(|e| e.into_inner());
            index.spans(k * BLOCK..(k + 1) * BLOCK)
        };
        let (known, done, _) = self.progress();
        let full = spans.len() == BLOCK || done;
        let mut complete = full;
        let read = File::open(&self.path).and_then(|mut f| core_text::read_lines(&mut f, &spans));
        let Ok(lines) = read else {
            let mut state = self.lock();
            state.pending.remove(&k);
            state.failed = true;
            drop(state);
            self.bump();
            return;
        };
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
                used,
            },
        );
        while state.blocks.len() > BLOCKS_KEPT {
            let Some(oldest) = state
                .blocks
                .iter()
                .min_by_key(|(_, b)| b.used)
                .map(|(k, _)| *k)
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
            let spans = {
                let index = self.index.read().unwrap_or_else(|e| e.into_inner());
                index.spans(at * BLOCK..(at + 1) * BLOCK)
            };
            if spans.len() < BLOCK {
                // Not indexed that far yet.
                return None;
            }
            let lines = File::open(&self.path)
                .and_then(|mut f| core_text::read_lines(&mut f, &spans))
                .ok()?;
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

/// The indexer of one file: a chunk at a time, published as it goes.
fn index(doc: Weak<Doc>) {
    let Some((path, size, bom)) = doc.upgrade().map(|d| (d.path.clone(), d.size, d.bom)) else {
        return;
    };
    let Ok(mut file) = File::open(&path) else {
        if let Some(doc) = doc.upgrade() {
            doc.lock().failed = true;
            doc.index
                .write()
                .unwrap_or_else(|e| e.into_inner())
                .finish();
            doc.bump();
        }
        return;
    };
    let start = if bom { 3 } else { 0 };
    if file.seek(SeekFrom::Start(start)).is_err() {
        return;
    }
    let mut buf = vec![0; CHUNK];
    let size = size.min(core_text::TEXT_MAX);
    let mut scanned = start;
    loop {
        let Some(doc) = doc.upgrade() else { return };
        if doc.closed.load(Ordering::Relaxed) {
            return;
        }
        let want = (size - scanned.min(size)).min(CHUNK as u64) as usize;
        let n = if want == 0 {
            0
        } else {
            file.read(&mut buf[..want]).unwrap_or(0)
        };
        {
            let mut index = doc.index.write().unwrap_or_else(|e| e.into_inner());
            if n == 0 {
                index.finish();
            } else {
                index.feed(&buf[..n]);
            }
        }
        scanned += n as u64;
        doc.bump();
        if n == 0 || scanned >= size {
            doc.index
                .write()
                .unwrap_or_else(|e| e.into_inner())
                .finish();
            doc.bump();
            return;
        }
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
            let lines = doc.lines(range.clone());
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
        let want = crate::markdown_view::expand_tabs(&format!("line {}	Alexandre", 3 * BLOCK - 1));
        assert_eq!(last[0].0[last[0].1].text, want);
        doc.close();
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
