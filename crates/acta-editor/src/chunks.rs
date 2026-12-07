//! The draft's outline kept per chunk (components-editor.md 5, Large
//! texts). markdown-rs parses a text that holds a table in quadratic time
//! (16 KB: 47 ms, 132 KB: 2.5 s), and even without tables a whole 1 MB text
//! takes longer than a frame, so the text is cut into chunks, each a run of
//! top-level blocks from one top-level block start to the next, parsed on
//! its own. An edit reparses only the chunk it falls in (merged with a
//! neighbour when it touches a boundary); a chunk too costly for the UI
//! thread stays stale, used with the edit shifted onto its last parse,
//! until a parse off the UI thread lands.
//!
//! Why a chunk parses alone as it does inside the whole text: CommonMark
//! decides the block structure of each line from the lines before it only,
//! so a line that starts a top-level block in the parse of a prefix starts
//! one in the whole text, and nothing after a top-level block start changes
//! the blocks before it. A chunk's end is checked the same way: its text is
//! parsed with the next line, which must start a top-level block. The
//! exceptions are reference and footnote definitions, which act on the
//! whole text: each chunk is parsed with the text's definitions appended
//! after it, and their spans dropped.

use std::ops::Range;
use std::sync::Arc;

use crate::outline::{Block, Kind, Outline, Span, blocks};
use crate::text::{line_end, next_line_start};

/// The size a chunk aims for when the text is cut.
pub const TARGET: usize = 4 * 1024;

/// How much parsing one call may do where it runs: the most bytes parsed
/// in all, and the most of them in windows that may hold a table (whose
/// parse grows with the square of their length).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Budget {
    pub plain: usize,
    pub table: usize,
}

impl Budget {
    /// No limit: off the UI thread.
    pub const UNLIMITED: Budget = Budget {
        plain: usize::MAX,
        table: usize::MAX,
    };

    /// What the UI thread parses after a key: about 3 ms in a release
    /// build (see the "Large texts" numbers in PLAN.md).
    pub const UI: Budget = Budget {
        plain: 16 * 1024,
        table: 8 * 1024,
    };

    /// Takes the cost of parsing `window` with `defs` appended to it, if
    /// there is enough left.
    fn spend(&mut self, window: &str, defs: &str) -> bool {
        let defs = if appends_defs(window, defs) { defs } else { "" };
        let table = may_hold_table(window) || may_hold_table(defs);
        let cost = window.len() + defs.len();
        if cost > self.plain || (table && cost > self.table) {
            return false;
        }
        self.plain -= cost;
        if table {
            self.table -= cost;
        }
        true
    }
}

/// Whether a window's parse has the text's definitions appended (it may
/// refer to them).
fn appends_defs(window: &str, defs: &str) -> bool {
    !defs.is_empty() && window.contains('[')
}

/// Whether a text may hold a GFM table: some line holds a `|`.
fn may_hold_table(text: &str) -> bool {
    text.as_bytes().contains(&b'|')
}

/// The parse of one chunk, offsets relative to the chunk's start.
#[derive(Clone, Debug, Default)]
pub struct Parsed {
    pub outline: Outline,
    pub blocks: Vec<Block>,
    /// The first line of each reference or footnote definition it holds.
    defs: Vec<String>,
}

impl Parsed {
    /// The part `lo..hi` of `outline` (the parse of `text`): the top-level
    /// blocks that start there, offsets moved to start at `lo`.
    fn slice(text: &str, outline: &Outline, lo: usize, hi: usize) -> Self {
        let mut spans = vec![Span {
            kind: Kind::Root,
            range: 0..hi - lo,
            parent: None,
            depth: 0,
            value: None,
        }];
        let mut map = vec![usize::MAX; outline.spans.len()];
        map[0] = 0;
        let mut keep = false;
        for (i, s) in outline.spans.iter().enumerate().skip(1) {
            if s.depth == 1 {
                keep = s.range.start >= lo && s.range.start < hi;
            }
            if !keep {
                continue;
            }
            let parent = s.parent.map(|p| map[p]);
            if parent == Some(usize::MAX) {
                continue;
            }
            map[i] = spans.len();
            let clip = |at: usize| at.clamp(lo, hi) - lo;
            spans.push(Span {
                kind: s.kind,
                range: clip(s.range.start)..clip(s.range.end),
                parent,
                depth: s.depth,
                value: s.value.clone(),
            });
        }
        let outline = Outline { spans };
        let part = &text[lo..hi];
        let blocks = blocks(part, &outline);
        let defs = outline
            .spans
            .iter()
            .filter(|s| matches!(s.kind, Kind::Definition | Kind::FootnoteDefinition))
            .map(|s| {
                let src = &part[s.range.clone()];
                // A footnote's label is all a reference needs; a link
                // definition may run over lines (label, address, title).
                match s.kind {
                    Kind::FootnoteDefinition => src[..line_end(src, 0)].to_string(),
                    _ => src.to_string(),
                }
            })
            .collect();
        Parsed {
            outline,
            blocks,
            defs,
        }
    }

    /// The same parse after `range` (local) became `new_len` bytes: spans
    /// before it kept, after it moved, over it stretched. Only good until
    /// the chunk is parsed again.
    fn shifted(&self, range: Range<usize>, new_len: usize) -> Parsed {
        let moved = |at: usize, end: bool| {
            if at < range.start || (at == range.start && !end) {
                at
            } else if at >= range.end {
                at + new_len - range.len()
            } else {
                range.start + new_len
            }
        };
        let mut out = self.clone();
        for s in &mut out.outline.spans {
            s.range = moved(s.range.start, false)..moved(s.range.end, true);
        }
        for b in &mut out.blocks {
            b.range = moved(b.range.start, false)..moved(b.range.end, true);
        }
        out
    }

    /// The part of `self` from `at` on (`len` bytes), offsets from `at`:
    /// the top-level blocks that start there.
    fn tail(&self, at: usize, len: usize) -> Parsed {
        let mut out = empty(len);
        let mut map = vec![usize::MAX; self.outline.spans.len()];
        map[0] = 0;
        let mut keep = false;
        for (i, s) in self.outline.spans.iter().enumerate().skip(1) {
            if s.depth == 1 {
                keep = s.range.start >= at;
            }
            let parent = s.parent.map(|p| map[p]);
            if !keep || parent == Some(usize::MAX) {
                continue;
            }
            map[i] = out.outline.spans.len();
            let mut s = s.clone();
            s.range = s.range.start - at..s.range.end.max(at) - at;
            s.parent = parent;
            out.outline.spans.push(s);
        }
        for b in &self.blocks {
            if b.range.start >= at && map[b.span] != usize::MAX {
                out.blocks.push(Block {
                    kind: b.kind,
                    range: b.range.start - at..b.range.end - at,
                    span: map[b.span],
                });
            }
        }
        out
    }

    /// `self` followed by `next`, whose offsets start at `at`.
    fn concat(&self, next: &Parsed, at: usize) -> Parsed {
        let mut out = self.clone();
        let base = out.outline.spans.len() - 1;
        for s in next.outline.spans.iter().skip(1) {
            let mut s = s.clone();
            s.range = s.range.start + at..s.range.end + at;
            s.parent = s.parent.map(|p| if p == 0 { 0 } else { p + base });
            out.outline.spans.push(s);
        }
        for b in &next.blocks {
            out.blocks.push(Block {
                kind: b.kind,
                range: b.range.start + at..b.range.end + at,
                span: b.span + base,
            });
        }
        out.defs.extend(next.defs.iter().cloned());
        let end = next.outline.spans.first().map_or(at, |r| r.range.end + at);
        out.outline.spans[0].range.end = end.max(out.outline.spans[0].range.end);
        out
    }
}

/// A run of top-level blocks parsed on its own.
#[derive(Clone, Debug)]
pub struct Chunk {
    pub start: usize,
    pub len: usize,
    pub parsed: Arc<Parsed>,
    /// The text changed since `parsed`, which has the edits shifted onto
    /// it; drawn and used as is until the chunk is parsed again.
    pub stale: bool,
}

impl Chunk {
    pub fn range(&self) -> Range<usize> {
        self.start..self.start + self.len
    }

    /// The chunk's blocks, offsets in the whole text.
    pub fn blocks(&self) -> impl Iterator<Item = Block> + '_ {
        self.parsed.blocks.iter().map(move |b| Block {
            kind: b.kind,
            range: b.range.start + self.start..b.range.end + self.start,
            span: b.span,
        })
    }
}

/// Why a region could not be parsed where it was asked.
#[derive(Debug)]
enum Fail {
    /// Its end does not start a top-level block: it must take the next chunk.
    Boundary,
    /// The budget ran out: the chunks parsed up to the offset, the rest
    /// is left as it was.
    Budget(Vec<Chunk>, usize),
}

/// The whole text's chunks, in order, covering it without gaps.
#[derive(Clone, Debug)]
pub struct Chunks {
    pub list: Vec<Chunk>,
    /// The text's definitions, appended to each chunk's text when parsed.
    defs: String,
    /// A reparse found other definitions than `defs`: every chunk must be
    /// parsed again (off the UI thread).
    defs_dirty: bool,
    /// The size chunks aim for ([`TARGET`]; smaller in tests).
    target: usize,
}

impl Chunks {
    /// Every chunk of `text`, parsed (off the UI thread for a long text).
    pub fn build(text: &str) -> Self {
        Self::build_with_target(text, TARGET)
    }

    /// [`Chunks::build`] with chunks aiming at `target` bytes (tests cut
    /// small texts into many chunks with it).
    pub fn build_with_target(text: &str, target: usize) -> Self {
        let mut chunks = Self::stale_whole(text);
        chunks.target = target.max(1);
        chunks.defs = join_defs(&scan_defs(text));
        chunks.parse_all(text, Budget::UNLIMITED);
        let exact = chunks.collected_defs();
        if exact != chunks.defs {
            chunks.defs = exact;
            for c in &mut chunks.list {
                if text[c.range()].contains('[') {
                    c.stale = true;
                }
            }
            chunks.parse_all(text, Budget::UNLIMITED);
        }
        chunks.defs_dirty = false;
        chunks
    }

    /// The first chunks of `text`, parsed up to about `until` bytes, the
    /// rest one stale chunk with no blocks: what opening a long text draws
    /// first, before [`Chunks::build`] lands.
    pub fn build_prefix(text: &str, until: usize) -> Self {
        let mut chunks = Self::stale_whole(text);
        chunks.defs = join_defs(&scan_defs(text));
        if until >= text.len() {
            chunks.parse_all(text, Budget::UNLIMITED);
            return chunks;
        }
        let cut = line_after(text, until);
        let mut budget = Budget::UNLIMITED;
        match parse_region(text, 0, cut, &mut budget, &chunks.defs, true, TARGET) {
            Ok((mut first, end)) => {
                first.push(Chunk {
                    start: end,
                    len: text.len() - end,
                    parsed: Arc::new(empty(text.len() - end)),
                    stale: true,
                });
                chunks.list = first;
            }
            Err(_) => chunks.list[0].stale = true,
        }
        chunks.defs_dirty = true;
        chunks
    }

    fn stale_whole(text: &str) -> Self {
        Chunks {
            list: vec![Chunk {
                start: 0,
                len: text.len(),
                parsed: Arc::new(empty(text.len())),
                stale: true,
            }],
            defs: String::new(),
            defs_dirty: false,
            target: TARGET,
        }
    }

    fn collected_defs(&self) -> String {
        let all: Vec<String> = self
            .list
            .iter()
            .flat_map(|c| c.parsed.defs.iter().cloned())
            .collect();
        join_defs(&all)
    }

    /// The text's reference and footnote definitions, as appended to each
    /// part parsed on its own (the renderer of a block appends them too).
    pub fn defs(&self) -> &str {
        &self.defs
    }

    /// Whether every chunk is parsed from the text as it is.
    pub fn is_fresh(&self) -> bool {
        !self.defs_dirty && self.list.iter().all(|c| !c.stale)
    }

    /// Whether the parse off the UI thread has something to do.
    pub fn needs_build(&self) -> bool {
        !self.is_fresh()
    }

    /// The chunk holding `at` (the last one for the text's end).
    pub fn index_at(&self, at: usize) -> usize {
        self.list
            .partition_point(|c| c.start <= at)
            .saturating_sub(1)
            .min(self.list.len() - 1)
    }

    /// The bytes `range` of the text became `new_len` bytes. The chunks it
    /// touches become one stale chunk, with the one before when the edit
    /// reaches the first line of its chunk, since that line decides the
    /// boundary (`text`, after the edit, says where that line ends; without
    /// it the chunk before is always taken).
    pub fn edited(&mut self, range: Range<usize>, new_len: usize, text: Option<&str>) {
        let mut first = self.index_at(range.start);
        let mut last = self.index_at(range.end);
        // An edit ending at a chunk's start touches its first line.
        let s = self.list[first].start;
        let in_first_line = match text {
            Some(text) => range.start <= line_end(text, s.min(text.len())),
            None => true,
        };
        if first > 0 && in_first_line {
            first -= 1;
        }
        // Front matter reaches as far as its closing fence: an edit before
        // it, or anywhere while it is not closed, may move that fence.
        if let Some(text) = text
            && opens_front_matter(text)
            && front_matter_end(text).is_none_or(|end| range.start <= end)
        {
            first = 0;
        }
        last = last.max(first);
        let delta = new_len as isize - range.len() as isize;
        let start = self.list[first].start;
        let mut merged = (*self.list[first].parsed).clone();
        for c in &self.list[first + 1..=last] {
            merged = merged.concat(&c.parsed, c.start - start);
        }
        let old_len: usize = self.list[first..=last].iter().map(|c| c.len).sum();
        let local = range.start - start..range.end - start;
        let merged = merged.shifted(local, new_len);
        let chunk = Chunk {
            start,
            len: (old_len as isize + delta) as usize,
            parsed: Arc::new(merged),
            stale: true,
        };
        self.list.splice(first..=last, [chunk]);
        for c in &mut self.list[first + 1..] {
            c.start = (c.start as isize + delta) as usize;
        }
    }

    /// Parses every stale chunk this `budget` allows; true when none is
    /// left stale.
    pub fn parse_all(&mut self, text: &str, budget: Budget) -> bool {
        let mut budget = budget;
        let mut k = 0;
        while k < self.list.len() {
            if self.list[k].stale {
                k = self.reparse(text, k, &mut budget);
            } else {
                k += 1;
            }
        }
        self.list.iter().all(|c| !c.stale)
    }

    /// Parses the stale chunks around `range` (one chunk either side) that
    /// `budget` allows: what a command reads.
    pub fn parse_near(&mut self, text: &str, range: Range<usize>, budget: Budget) {
        let mut budget = budget;
        let mut k = self.index_at(range.start).saturating_sub(1);
        loop {
            let end = self.index_at(range.end) + 1;
            if k > end || k >= self.list.len() {
                break;
            }
            if self.list[k].stale {
                k = self.reparse(text, k, &mut budget);
            } else {
                k += 1;
            }
        }
    }

    /// Parses chunk `k` again, taking the next ones while its end does not
    /// start a top-level block; returns the index after what it parsed (or
    /// after `k`, left stale, when over budget).
    fn reparse(&mut self, text: &str, k: usize, budget: &mut Budget) -> usize {
        loop {
            let c = &self.list[k];
            let (a, b) = (c.start, c.start + c.len);
            let (parsed, rest) =
                match parse_region(text, a, b, budget, &self.defs, false, self.target) {
                    Ok((parsed, _)) => (parsed, None),
                    Err(Fail::Boundary) if k + 1 < self.list.len() => {
                        let next = self.list.remove(k + 1);
                        let c = &mut self.list[k];
                        let merged = c.parsed.concat(&next.parsed, next.start - c.start);
                        c.len += next.len;
                        c.parsed = Arc::new(merged);
                        c.stale = true;
                        continue;
                    }
                    Err(Fail::Budget(parsed, at)) if !parsed.is_empty() => {
                        // What was parsed is kept; the rest stays stale, drawn
                        // from the old parse.
                        let old = &self.list[k];
                        let rest = Chunk {
                            start: at,
                            len: b - at,
                            parsed: Arc::new(old.parsed.tail(at - a, b - at)),
                            stale: true,
                        };
                        (parsed, Some(rest))
                    }
                    Err(_) => return k + 1,
                };
            let old: Vec<String> = self.list[k].parsed.defs.clone();
            let new: Vec<String> = parsed.iter().flat_map(|c| c.parsed.defs.clone()).collect();
            if rest.is_none() && old != new {
                self.defs_dirty = true;
            }
            let n = parsed.len() + usize::from(rest.is_some());
            self.list.splice(k..=k, parsed.into_iter().chain(rest));
            return k + n;
        }
    }

    /// The outline of the chunks around `range` (one either side), offsets
    /// in the whole text, under a root over the whole text: what commands
    /// read. Spans index into it, not into the chunks.
    pub fn outline_around(&self, range: Range<usize>, text_len: usize) -> Outline {
        let first = self.index_at(range.start).saturating_sub(1);
        let last = (self.index_at(range.end) + 1).min(self.list.len() - 1);
        let mut merged = Parsed {
            outline: Outline {
                spans: vec![Span {
                    kind: Kind::Root,
                    range: 0..0,
                    parent: None,
                    depth: 0,
                    value: None,
                }],
            },
            ..Parsed::default()
        };
        for c in &self.list[first..=last] {
            merged = merged.concat(&c.parsed, c.start);
        }
        let mut outline = merged.outline;
        outline.spans[0].range = 0..text_len;
        outline
    }

    /// The whole text's outline and blocks, merged (spans of the blocks
    /// index into that outline).
    pub fn whole(&self, text_len: usize) -> (Outline, Vec<Block>) {
        let mut merged = empty(0);
        for c in &self.list {
            merged = merged.concat(&c.parsed, c.start);
        }
        merged.outline.spans[0].range = 0..text_len;
        (merged.outline, merged.blocks)
    }

    /// Every block of the text, offsets in the whole text, with the chunk
    /// it is in.
    pub fn blocks(&self) -> Vec<(usize, Block)> {
        self.list
            .iter()
            .enumerate()
            .flat_map(|(k, c)| c.blocks().map(move |b| (k, b)))
            .collect()
    }
}

fn empty(len: usize) -> Parsed {
    Parsed {
        outline: Outline {
            spans: vec![Span {
                kind: Kind::Root,
                range: 0..len,
                parent: None,
                depth: 0,
                value: None,
            }],
        },
        blocks: Vec::new(),
        defs: Vec::new(),
    }
}

/// The start of the line after the one holding `at` (or the text's end).
fn line_after(text: &str, at: usize) -> usize {
    let mut at = at.min(text.len());
    while !text.is_char_boundary(at) {
        at += 1;
    }
    if at == 0 || at == text.len() {
        return at;
    }
    // Already at a line start.
    if matches!(text.as_bytes()[at - 1], b'\n')
        || (text.as_bytes()[at - 1] == b'\r' && text.as_bytes()[at] != b'\n')
    {
        return at;
    }
    next_line_start(text, at).unwrap_or(text.len())
}

/// Parses `a..b` of `text` (`a` starts a top-level block) into chunks of
/// about [`TARGET`] bytes. With `cut_anywhere`, the region may end at the
/// last top-level block start found before `b` (the returned end);
/// otherwise `b` itself must start one, or be the text's end.
fn parse_region(
    text: &str,
    a: usize,
    b: usize,
    budget: &mut Budget,
    defs: &str,
    cut_anywhere: bool,
    target: usize,
) -> Result<(Vec<Chunk>, usize), Fail> {
    let mut out = Vec::new();
    let mut s = a;
    if a == b {
        out.push(Chunk {
            start: a,
            len: 0,
            parsed: Arc::new(empty(0)),
            stale: false,
        });
        return Ok((out, b));
    }
    while s < b {
        let mut e = if b - s <= 2 * target {
            b
        } else {
            let first = next_line_start(text, s).unwrap_or(text.len());
            line_after(text, s + target).max(first).min(b)
        };
        // Front matter is the one construct its later lines decide: the
        // first window holds all of it.
        if s == 0
            && let Some(end) = front_matter_end(text)
        {
            e = e.max(end.min(b));
        }
        loop {
            // The next line after `e` tells whether `e` starts a block.
            let look = if e >= text.len() {
                text.len()
            } else {
                next_line_start(text, e).unwrap_or(text.len())
            };
            if !budget.spend(&text[s..look], defs) {
                return Err(Fail::Budget(out, s));
            }
            let window = parse_window(text, s, look, defs);
            let mut cuts: Vec<usize> = top_starts(&text[s..look], &window.outline)
                .into_iter()
                .map(|c| s + c)
                .filter(|&c| c > s && c <= e)
                .collect();
            cuts.dedup();
            let whole = e == b && (e == text.len() || cuts.last() == Some(&e));
            if whole || (e < b && !cuts.is_empty()) || (cut_anywhere && e == b && !cuts.is_empty())
            {
                let end = if whole { e } else { *cuts.last().unwrap_or(&e) };
                let cuts: Vec<usize> = cuts.into_iter().filter(|&c| c < end).collect();
                // The definitions went into a block left open at the
                // window's end: parse up to the end used, where no block is
                // open, to resolve references.
                let outline = if window.swallowed {
                    parse_window(text, s, end, defs).outline
                } else {
                    window.outline
                };
                push_chunks(&mut out, text, s, end, &cuts, &outline, target);
                s = end;
                if cut_anywhere && !whole && e == b {
                    return Ok((out, end));
                }
                break;
            }
            if e == b {
                return Err(Fail::Boundary);
            }
            let grown = line_after(text, e + (e - s).max(target));
            // Always some progress, whatever the line ends.
            let next = next_line_start(text, e).unwrap_or(text.len());
            e = grown.max(next).min(b);
        }
    }
    Ok((out, b))
}

/// The parse of a window of the text.
struct Window {
    /// Offsets from the window's start, inside it.
    outline: Outline,
    /// The definitions appended went into a block the window leaves open:
    /// its block structure holds, its references may not resolve.
    swallowed: bool,
}

/// The parse of `s..end` with the definitions appended (dropped after).
fn parse_window(text: &str, s: usize, end: usize, defs: &str) -> Window {
    let part = &text[s..end];
    let mut owned = part.to_string();
    let with_defs = appends_defs(part, defs);
    if with_defs {
        owned.push_str("\n\n");
        owned.push_str(defs);
    }
    let mut outline = Outline::parse_part(&owned, s == 0);
    let mut swallowed = with_defs
        && outline
            .spans
            .iter()
            .any(|sp| sp.depth == 1 && sp.range.start < part.len() && sp.range.end > part.len());
    // A block left open at the end of the whole text takes all that
    // follows: no definitions can be appended (references to definitions
    // in other chunks stay unresolved there).
    let mut with_defs = with_defs;
    if swallowed && end == text.len() {
        outline = Outline::parse_part(part, s == 0);
        swallowed = false;
        with_defs = false;
    }
    // At the end of the whole text, a block ends with its last line; with
    // the definitions after it, markdown-rs may take the line ending too.
    let limit = if with_defs && end == text.len() {
        match part.rfind(|c: char| !matches!(c, ' ' | '\t' | '\r' | '\n')) {
            Some(at) => line_end(part, at),
            None => 0,
        }
    } else {
        part.len()
    };
    for sp in &mut outline.spans {
        sp.range = sp.range.start.min(part.len())
            ..sp.range.end.min(limit.max(sp.range.start.min(part.len())));
    }
    Window { outline, swallowed }
}

/// The line starts of the top-level blocks of a parse (after the first)
/// that follow a blank line: there no block of the lines before can go on
/// (a paragraph, or a definition and the paragraph it is part of, would
/// take the next line without one).
fn top_starts(text: &str, outline: &Outline) -> Vec<usize> {
    let mut out = Vec::new();
    let mut prev_end = 0;
    for s in outline.spans.iter().skip(1).filter(|s| s.depth == 1) {
        let at = crate::text::line_start(text, s.range.start.min(text.len()));
        if at >= prev_end && at > 0 && after_blank_line(text, at) {
            out.push(at);
        }
        prev_end = prev_end.max(s.range.end);
    }
    out
}

/// Whether the line before the line start `at` holds only spaces and tabs.
fn after_blank_line(text: &str, at: usize) -> bool {
    let bytes = text.as_bytes();
    let mut end = at - 1;
    if bytes[end] == b'\n' && end > 0 && bytes[end - 1] == b'\r' {
        end -= 1;
    }
    if end == 0 {
        return true;
    }
    let start = crate::text::line_start(text, end);
    text[start..end].bytes().all(|c| c == b' ' || c == b'\t')
}

/// Cuts `s..end` (parsed as `outline`, offsets from `s`) into chunks of
/// about [`TARGET`] bytes at the block starts `cuts`.
fn push_chunks(
    out: &mut Vec<Chunk>,
    text: &str,
    s: usize,
    end: usize,
    cuts: &[usize],
    outline: &Outline,
    target: usize,
) {
    let window = &text[s..end.max(s)];
    let mut lo = s;
    let mut bounds: Vec<usize> = Vec::new();
    for &c in cuts {
        if c - lo >= target {
            bounds.push(c);
            lo = c;
        }
    }
    bounds.push(end);
    let mut lo = s;
    for hi in bounds {
        if hi <= lo {
            continue;
        }
        let parsed = Parsed::slice(window, outline, lo - s, hi - s);
        out.push(Chunk {
            start: lo,
            len: hi - lo,
            parsed: Arc::new(parsed),
            stale: false,
        });
        lo = hi;
    }
}

/// Where front matter would end (the start of the line after its closing
/// fence), when the text opens with a `---` or `+++` line.
pub(crate) fn front_matter_end(text: &str) -> Option<usize> {
    if !opens_front_matter(text) {
        return None;
    }
    let body = text.strip_prefix('\u{feff}').unwrap_or(text);
    let bom = text.len() - body.len();
    let fence = body[..line_end(body, 0)].trim_end_matches([' ', '\t']);
    let mut at = next_line_start(body, 0)?;
    loop {
        let line = &body[at..line_end(body, at)];
        if line.trim_end_matches([' ', '\t']) == fence {
            return Some(bom + next_line_start(body, at).unwrap_or(body.len()));
        }
        at = next_line_start(body, at)?;
    }
}

/// Whether the text's first line is a front matter fence.
fn opens_front_matter(text: &str) -> bool {
    let body = text.strip_prefix('\u{feff}').unwrap_or(text);
    let fence = body[..line_end(body, 0)].trim_end_matches([' ', '\t']);
    fence == "---" || fence == "+++"
}

/// Lines that look like a reference or footnote definition, found without
/// parsing (some may sit in code: the parse of every chunk corrects them).
fn scan_defs(text: &str) -> Vec<String> {
    text.split(['\n', '\r'])
        .filter(|line| {
            let t = line.trim_start_matches(' ');
            line.len() - t.len() <= 3 && t.starts_with('[') && t.contains("]:")
        })
        .map(str::to_string)
        .collect()
}

fn join_defs(defs: &[String]) -> String {
    defs.join("\n\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn whole(text: &str) -> Vec<(crate::outline::BlockKind, Range<usize>)> {
        let outline = Outline::parse(text);
        blocks(text, &outline)
            .into_iter()
            .map(|b| (b.kind, b.range))
            .collect()
    }

    fn chunked(chunks: &Chunks) -> Vec<(crate::outline::BlockKind, Range<usize>)> {
        chunks
            .blocks()
            .into_iter()
            .map(|(_, b)| (b.kind, b.range))
            .collect()
    }

    fn long_text() -> String {
        let mut text = String::from("---\ntitle: Alexandre\n---\n\n# Notes\n\n");
        for i in 0..1200 {
            match i % 7 {
                0 => text.push_str(&format!("Paragraph {i} with *emphasis* and a [ref].\n\n")),
                1 => text.push_str(&format!("- item {i}\n  - nested\n- next\n\n")),
                2 => text.push_str(&format!("```rust\nfn f{i}() {{}}\n\n\nlet x = 1;\n```\n\n")),
                3 => text.push_str("| a | b |\n|---|---|\n| 1 | 2 |\n\n"),
                4 => text.push_str(&format!("> quote {i}\n> more\n\n")),
                5 => text.push_str(&format!("Heading {i}\n---\n\n")),
                _ => text.push_str("1. one\n2. two [^n]\n\n"),
            }
        }
        text.push_str("[ref]: https://example.com\n\n[^n]: A note.\n");
        text
    }

    #[test]
    fn the_ui_budget_counts_the_definitions_appended() {
        let defs = format!("[ref]: https://example.com/{}", "a".repeat(20 * 1024));
        // A short window that refers to nothing: the definitions are not
        // appended, nothing to pay for them.
        let mut ui = Budget::UI;
        assert!(ui.spend("Just text.", &defs));
        // One that may refer to them parses them too: over the budget.
        let mut ui = Budget::UI;
        assert!(!ui.spend("See [ref].", &defs));
        let mut b = Budget::UI;
        assert!(b.spend("See [ref].", "[ref]: https://example.com"));
        assert_eq!(
            b.plain,
            Budget::UI.plain - "See [ref].".len() - "[ref]: https://example.com".len()
        );
    }

    #[test]
    fn chunked_blocks_are_the_whole_parse() {
        let text = long_text();
        let chunks = Chunks::build(&text);
        assert!(chunks.list.len() > 3, "{}", chunks.list.len());
        assert!(chunks.is_fresh());
        assert_eq!(chunked(&chunks), whole(&text));
        // Chunks cover the text without gaps.
        let mut at = 0;
        for c in &chunks.list {
            assert_eq!(c.start, at);
            at += c.len;
        }
        assert_eq!(at, text.len());
    }

    #[test]
    fn references_resolve_across_chunks() {
        let text = long_text();
        let chunks = Chunks::build(&text);
        let outline = chunks.outline_around(0..10, text.len());
        assert!(
            outline.spans.iter().any(|s| s.kind == Kind::LinkReference),
            "the reference in the first chunk resolves to the definition at the end"
        );
    }

    #[test]
    fn edits_reparse_their_chunk() {
        let mut text = long_text();
        let mut chunks = Chunks::build(&text);
        // Open a fence in the middle: everything after it becomes code.
        let at = text.len() / 2;
        let at = crate::text::line_start(&text, at);
        let at = next_line_start(&text, at).unwrap();
        let insert = "\n```\n";
        text.insert_str(at, insert);
        chunks.edited(at..at, insert.len(), Some(&text));
        chunks.parse_all(&text, Budget::UNLIMITED);
        assert_eq!(chunked(&chunks), whole(&text));
        // Close it again.
        text.replace_range(at..at + insert.len(), "");
        chunks.edited(at..at + insert.len(), 0, Some(&text));
        chunks.parse_all(&text, Budget::UNLIMITED);
        assert_eq!(chunked(&chunks), whole(&text));
    }

    #[test]
    fn a_costly_chunk_stays_stale_until_parsed_off_thread() {
        let mut text = String::new();
        for i in 0..800 {
            text.push_str(&format!("| row {i} | value |\n"));
            if i == 0 {
                text.push_str("|---|---|\n");
            }
        }
        let mut chunks = Chunks::build(&text);
        assert_eq!(chunks.list.len(), 1);
        text.insert(2, 'x');
        chunks.edited(2..2, 1, Some(&text));
        assert!(!chunks.parse_all(&text, Budget::UI));
        // Drawn from the shifted parse meanwhile.
        assert_eq!(
            chunks.list[0].parsed.blocks[0].range,
            0..text.trim_end().len()
        );
        assert!(chunks.parse_all(&text, Budget::UNLIMITED));
        assert_eq!(chunked(&chunks), whole(&text));
    }

    #[test]
    fn prefix_then_build() {
        let text = long_text();
        let chunks = Chunks::build_prefix(&text, 2000);
        assert!(chunks.list.len() >= 2);
        assert!(chunks.list.last().unwrap().stale);
        let prefix = chunked(&chunks);
        assert_eq!(prefix[..], whole(&text)[..prefix.len()]);
    }
}
