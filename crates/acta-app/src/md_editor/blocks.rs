//! What the editor draws, block by block (components-editor.md 5, What the
//! caret's block looks like): the blocks of the draft's chunks, in order;
//! each one rendered as reading draws it (parsed on its own by
//! `markdown_view`'s kit, cached by its text) or, when the caret or the
//! selection touches it, shown as its source with its syntax in
//! `text.tertiary`. A chunk not parsed yet shows its lines as plain text.

use std::cell::Cell;
use std::collections::{HashMap, HashSet};
use std::hash::{Hash, Hasher};
use std::ops::Range;
use std::rc::Rc;
use std::sync::Arc;

use acta_editor::chunks::{Chunks, Parsed};
use acta_editor::outline::{Block, BlockKind, Kind, Outline};
use acta_editor::text::{line_end, line_start, next_line_start};
use acta_editor::view::{self, Shown, Style};
use acta_ui::base::text::editor_host::{BlockNode, InlineNode, Paragraph, TextMark};
use gpui::{Hsla, Pixels};

use crate::markdown_view::Facts;

/// One block as drawn.
#[derive(Clone, Debug)]
pub(crate) struct ViewBlock {
    /// Its source, in the whole text.
    pub range: Range<usize>,
    pub kind: BlockKind,
    /// Not parsed (a chunk not parsed yet, a text the guard refuses, the
    /// caret's blank line): its lines as plain text.
    pub plain: bool,
    /// How many lists hold it, past the first: its indent.
    pub depth: u8,
    pub quote: u8,
    pub place: Place,
    /// A task item's `[`, in the whole text.
    pub task: Option<usize>,
    /// Its outline, for the source styles: the chunk and the block in it.
    pub chunk: usize,
    pub local: Option<Block>,
    pub hash: u64,
    pub lines: u32,
    /// Its height when rendered, at a width (shared with the chunk's cache).
    pub height: Rc<Cell<Option<(u32, f32)>>>,
}

/// A chunk's blocks, kept while the chunk's parse is the same (offsets
/// from the chunk's start).
struct ChunkView {
    parsed: Arc<Parsed>,
    len: usize,
    blocks: Rc<Vec<ViewBlock>>,
}

/// A block parsed for rendering, kept by its text.
pub(crate) struct Rendered {
    /// `None`: the guard refused it; drawn as plain text.
    pub nodes: Option<(Vec<BlockNode>, Facts)>,
    /// For each text leaf, in tree order: where its characters come from,
    /// offsets from the block's start.
    pub leaves: Vec<Rc<Vec<(usize, usize)>>>,
}

/// What a frame laid out, for hit testing, the caret and the input method.
#[derive(Default)]
pub(crate) struct Frame {
    pub blocks: Vec<FrameBlock>,
    pub leaves: HashMap<u64, FrameLeaf>,
    /// The caret: top left, height, and the source offset it shows.
    pub caret: Option<(gpui::Point<Pixels>, Pixels)>,
    /// The text generation it was laid out for.
    pub generation: u64,
    pub bounds: gpui::Bounds<Pixels>,
    pub width: f32,
}

pub(crate) struct FrameBlock {
    pub range: Range<usize>,
    pub bounds: gpui::Bounds<Pixels>,
    pub leaves: Vec<u64>,
    pub active: bool,
    pub task: Option<usize>,
    pub indent: Pixels,
}

pub(crate) struct FrameLeaf {
    pub geometry: acta_ui::base::text::editor_host::LeafGeometry,
    pub map: LeafMap,
}

/// How a leaf's offsets map to the source.
pub(crate) enum LeafMap {
    /// An active block's source; with a composition spliced in at a shown
    /// offset, its length.
    Shown(Rc<Shown>, Option<(usize, usize)>),
    /// A rendered leaf: (leaf offset, source offset) points.
    Rendered(Rc<Vec<(usize, usize)>>, usize),
}

impl LeafMap {
    pub fn to_source(&self, at: usize) -> usize {
        match self {
            LeafMap::Shown(shown, comp) => {
                let at = match comp {
                    Some((c, len)) if at >= c + len => at - len,
                    Some((c, _)) if at > *c => *c,
                    _ => at,
                };
                shown.to_source(at)
            }
            LeafMap::Rendered(points, base) => base + view::rendered_to_source(points, at),
        }
    }

    pub fn to_leaf(&self, at: usize) -> usize {
        match self {
            LeafMap::Shown(shown, comp) => {
                let shown_at = shown.to_shown(at);
                match comp {
                    Some((c, len)) if shown_at >= *c => shown_at + len,
                    _ => shown_at,
                }
            }
            LeafMap::Rendered(points, base) => {
                view::source_to_rendered(points, at.saturating_sub(*base))
            }
        }
    }
}

#[derive(Default)]
pub(crate) struct View {
    chunks: Vec<ChunkView>,
    pub list: Vec<ViewBlock>,
    /// The draft generation and chunk count the list was built for.
    built: Option<(u64, usize, usize)>,
    rendered: HashMap<u64, Rc<Rendered>>,
    /// What `rendered` was made with (theme, text size, definitions).
    rendered_for: u64,
    /// Heights of active blocks by text, active, width.
    active_heights: HashMap<(u64, u32), f32>,
    pub frame: Frame,
    pub defs: String,
    /// Where `active` put the caret's blank-line block in `list`: taken
    /// out again at the next `sync`.
    blank: Option<usize>,
    /// Blocks too long to parse on the UI thread, waiting to be handed to
    /// a background parse; and those handed and not landed yet.
    pending: Vec<RenderJob>,
    in_flight: HashSet<u64>,
    /// Changes whenever `rendered` is emptied: a parse started before
    /// lands nowhere.
    epoch: u64,
}

/// A block's text above which it is parsed for rendering off the UI
/// thread (drawn as its source meanwhile): any block, or one that may
/// hold a table (a table's parse grows fastest with its length).
pub(crate) const OFF_THREAD_BYTES: usize = 16 * 1024;
pub(crate) const OFF_THREAD_TABLE_BYTES: usize = 8 * 1024;

/// Whether a block's text is parsed for rendering off the UI thread.
pub(crate) fn off_thread(kind: BlockKind, source: &str) -> bool {
    source.len() > OFF_THREAD_BYTES
        || (source.len() > OFF_THREAD_TABLE_BYTES
            && (kind == BlockKind::Table || source.contains('|')))
}

/// A block's parse for rendering, to run off the UI thread.
pub(crate) struct RenderJob {
    pub hash: u64,
    pub epoch: u64,
    /// What is parsed (the block, dedented, with the definitions).
    pub parse_text: String,
    /// The block's source, which the leaves are aligned on.
    pub source: String,
    /// [`Place::loose`].
    pub loose: bool,
}

/// What a [`RenderJob`] gives back.
pub(crate) struct RenderDone {
    hash: u64,
    epoch: u64,
    nodes: Option<(Vec<BlockNode>, Facts)>,
    leaves: Vec<Vec<(usize, usize)>>,
}

impl RenderJob {
    /// Parses the block (on a background thread).
    pub fn run(self, parse: impl FnOnce(&str) -> Option<(Vec<BlockNode>, Facts)>) -> RenderDone {
        let mut nodes = parse(&self.parse_text);
        if let Some((nodes, _)) = nodes.as_mut().filter(|_| self.loose) {
            loosen(nodes);
        }
        let leaves = match &nodes {
            Some((nodes, _)) => leaf_points(nodes, &self.source),
            None => Vec::new(),
        };
        RenderDone {
            hash: self.hash,
            epoch: self.epoch,
            nodes,
            leaves,
        }
    }
}

fn hash_of(s: &str, salt: u64) -> u64 {
    let mut h = std::collections::hash_map::DefaultHasher::new();
    s.hash(&mut h);
    salt.hash(&mut h);
    h.finish()
}

impl View {
    pub fn reset(&mut self) {
        // A parse still on its way lands nowhere.
        let epoch = self.epoch + 1;
        *self = View::default();
        self.epoch = epoch;
    }

    /// The block list for the draft's chunks as they are.
    pub fn sync(&mut self, text: &str, chunks: &Chunks, generation: u64) {
        let ptrs: usize = chunks
            .list
            .iter()
            .map(|c| Arc::as_ptr(&c.parsed) as usize)
            .fold(0usize, |a, p| a.wrapping_mul(31).wrapping_add(p));
        let key = (generation, chunks.list.len(), ptrs);
        if let Some(i) = self.blank.take() {
            self.list.remove(i);
        }
        if self.built == Some(key) {
            return;
        }
        self.built = Some(key);
        if self.defs != chunks.defs() {
            self.defs = chunks.defs().to_string();
            self.clear_rendered();
        }
        let mut next: Vec<ChunkView> = Vec::with_capacity(chunks.list.len());
        let mut old: HashMap<usize, ChunkView> = self
            .chunks
            .drain(..)
            .map(|c| (Arc::as_ptr(&c.parsed) as usize, c))
            .collect();
        for (k, c) in chunks.list.iter().enumerate() {
            let ptr = Arc::as_ptr(&c.parsed) as usize;
            let reuse = old.remove(&ptr).filter(|v| v.len == c.len);
            let view = match reuse {
                Some(v) => v,
                None => ChunkView {
                    parsed: c.parsed.clone(),
                    len: c.len,
                    blocks: Rc::new(chunk_blocks(&text[c.range()], &c.parsed, k)),
                },
            };
            next.push(view);
        }
        self.chunks = next;
        self.list.clear();
        for (k, (cv, c)) in self.chunks.iter().zip(&chunks.list).enumerate() {
            for b in cv.blocks.iter() {
                let mut b = b.clone();
                b.range = b.range.start + c.start..b.range.end + c.start;
                b.task = b.task.map(|t| t + c.start);
                b.chunk = k;
                self.list.push(b);
            }
        }
    }

    /// No list until the chunks exist.
    pub fn forget_list(&mut self) {
        self.list.clear();
        self.blank = None;
        self.built = None;
    }

    /// The indices of the blocks a selection touches (ends included); with
    /// none (a caret on a blank line), a plain block for its line is put in
    /// the list first.
    pub fn active(&mut self, text: &str, selection: Range<usize>) -> Range<usize> {
        let first = self.list.partition_point(|b| b.range.end < selection.start);
        let mut last = first;
        while last < self.list.len() && self.list[last].range.start <= selection.end {
            last += 1;
        }
        if first < last {
            return first..last;
        }
        // The caret's line, not in any block (a blank line, the empty text).
        let at = selection.start.min(text.len());
        let range = line_start(text, at)..line_end(text, at);
        self.list.insert(first, plain_block(text, range));
        self.blank = Some(first);
        first..first + 1
    }

    /// `at` moved off a list item's hidden indentation.
    pub fn snap(&self, text: &str, at: usize) -> usize {
        match self.item_at(text, at) {
            Some(b) => Shown::of(text, b.range.clone(), true).snap(at),
            None => at,
        }
    }

    /// Moving left onto a hidden indentation goes on to the line before.
    pub fn snap_back(&self, text: &str, at: usize) -> usize {
        match self.item_at(text, at) {
            Some(b) => {
                let shown = Shown::of(text, b.range.clone(), true);
                if shown.snap(at) != at {
                    let ls = line_start(text, at);
                    if ls == 0 {
                        return shown.snap(at);
                    }
                    let prev = if text[..ls].ends_with("\r\n") {
                        ls - 2
                    } else {
                        ls - 1
                    };
                    prev.max(b.range.start.min(prev))
                } else {
                    at
                }
            }
            None => at,
        }
    }

    fn item_at(&self, text: &str, at: usize) -> Option<&ViewBlock> {
        let i = self.list.partition_point(|b| b.range.end < at);
        // A list built for another text (no `sync` since an edit) is not
        // trusted: its ranges may cut a character.
        self.list.get(i).filter(|b| {
            b.kind == BlockKind::ListItem
                && !b.plain
                && b.range.start <= at
                && text.get(b.range.clone()).is_some()
        })
    }

    fn clear_rendered(&mut self) {
        self.rendered.clear();
        self.in_flight.clear();
        self.pending.clear();
        self.epoch += 1;
    }

    /// The rendered form of block `b`: cached, else parsed now with
    /// `parse`; a long block is queued for a parse off the UI thread
    /// ([`View::take_jobs`]) and drawn as its source until it lands.
    pub fn rendered(
        &mut self,
        text: &str,
        b: &ViewBlock,
        style_key: u64,
        parse: impl FnOnce(&str) -> Option<(Vec<BlockNode>, Facts)>,
    ) -> Rc<Rendered> {
        if self.rendered_for != style_key {
            self.clear_rendered();
            self.rendered_for = style_key;
        }
        if let Some(r) = self.rendered.get(&b.hash) {
            return r.clone();
        }
        if self.rendered.len() > 4096 {
            self.clear_rendered();
        }
        let source = &text[b.range.clone()];
        let mut parse_text = if b.kind == BlockKind::ListItem {
            dedent_item(source)
        } else {
            source.to_string()
        };
        if !self.defs.is_empty() && parse_text.contains('[') {
            parse_text.push_str("\n\n");
            parse_text.push_str(&self.defs);
        }
        if !b.plain && off_thread(b.kind, &parse_text) {
            if self.in_flight.insert(b.hash) {
                self.pending.push(RenderJob {
                    hash: b.hash,
                    epoch: self.epoch,
                    parse_text,
                    source: source.to_string(),
                    loose: b.place.loose,
                });
            }
            return Rc::new(Rendered {
                nodes: None,
                leaves: Vec::new(),
            });
        }
        let mut nodes = if b.plain { None } else { parse(&parse_text) };
        if let Some((nodes, _)) = nodes.as_mut().filter(|_| b.place.loose) {
            loosen(nodes);
        }
        let leaves = match &nodes {
            Some((nodes, _)) => leaf_points(nodes, source),
            None => Vec::new(),
        };
        let r = Rc::new(Rendered {
            nodes,
            leaves: leaves.into_iter().map(Rc::new).collect(),
        });
        self.rendered.insert(b.hash, r.clone());
        r
    }

    /// The parses queued by `rendered`, to run off the UI thread.
    pub fn take_jobs(&mut self) -> Vec<RenderJob> {
        std::mem::take(&mut self.pending)
    }

    /// A background parse landed: cached, unless the cache was emptied
    /// since it started. True when it was kept (a frame is due).
    pub fn land(&mut self, done: RenderDone) -> bool {
        if done.epoch != self.epoch || !self.in_flight.remove(&done.hash) {
            return false;
        }
        let r = Rc::new(Rendered {
            nodes: done.nodes,
            leaves: done.leaves.into_iter().map(Rc::new).collect(),
        });
        self.rendered.insert(done.hash, r);
        true
    }

    pub fn active_height(&self, b: &ViewBlock, width: u32) -> Option<f32> {
        self.active_heights.get(&(b.hash, width)).copied()
    }

    pub fn set_active_height(&mut self, b: &ViewBlock, width: u32, h: f32) {
        if self.active_heights.len() > 1024 {
            self.active_heights.clear();
        }
        self.active_heights.insert((b.hash, width), h);
    }
}

/// A number for each kind of block (the cache keys hold it).
fn kind_code(kind: BlockKind) -> u64 {
    match kind {
        BlockKind::Paragraph => 2,
        BlockKind::Heading(level) => 10 + u64::from(level),
        BlockKind::ThematicBreak => 3,
        BlockKind::ListItem => 4,
        BlockKind::Code => 5,
        BlockKind::Math => 6,
        BlockKind::Html => 7,
        BlockKind::Table => 8,
        BlockKind::Definition => 9,
        BlockKind::FootnoteDefinition => 20,
        BlockKind::FrontMatter => 21,
        BlockKind::Other => 22,
    }
}

/// A plain block over `range`.
pub(crate) fn plain_block(text: &str, range: Range<usize>) -> ViewBlock {
    let src = &text[range.clone()];
    ViewBlock {
        hash: hash_of(src, 1),
        lines: src.lines().count().max(1) as u32,
        range,
        kind: BlockKind::Paragraph,
        plain: true,
        depth: 0,
        quote: 0,
        place: Place::default(),
        task: None,
        chunk: 0,
        local: None,
        height: Rc::default(),
    }
}

/// Where a block stands in the text's containers, which reading's gaps
/// follow.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct Place {
    /// The space above is that of a tight list's items: the whole list is
    /// tight or loose. What opens a nested list follows the list around
    /// it, and the first item of an outer one is a block like any other.
    pub tight: bool,
    /// An item of a loose list, whose own blocks are a paragraph apart.
    pub loose: bool,
    /// Without its own space above (a heading, a rule): it opens a quote
    /// or is in a list item.
    pub flush_above: bool,
    /// Without its own space below: it closes a quote or is in an item.
    pub flush_below: bool,
}

fn place(outline: &Outline, span: usize) -> Place {
    let parent = |i: usize| outline.spans[i].parent;
    // Preorder: a first child is right after its parent.
    let opens = |i: usize, parent: usize| i == parent + 1;
    let is_item = |i: usize| matches!(outline.kind(i), Kind::ListItem { .. });
    let loose = |i: usize| matches!(outline.kind(i), Kind::List { loose: true, .. });
    let mut place = Place::default();
    if let Some(around) = parent(span) {
        let in_quote = outline.kind(around) == Kind::Blockquote;
        let last = outline.spans[span + 1..]
            .iter()
            .find(|s| s.depth <= outline.spans[span].depth)
            .is_none_or(|next| next.parent != Some(around));
        place.loose = is_item(span) && loose(around);
        place.flush_above = in_quote && opens(span, around) || outline.ancestors(span).any(is_item);
        place.flush_below = in_quote && last || is_item(around);
    }
    let mut at = span;
    while let Some(around) = parent(at) {
        if !opens(at, around) {
            let list = match outline.kind(around) {
                Kind::List { .. } => Some(around),
                Kind::ListItem { .. } => parent(around),
                _ => None,
            };
            place.tight = list.is_some_and(|list| !loose(list));
            break;
        }
        at = around;
    }
    place
}

/// Gives the item that `nodes` draws the spacing of the loose list it is
/// cut from: parsed alone, it is a tight list of one.
fn loosen(nodes: &mut [BlockNode]) {
    for node in nodes {
        match node {
            BlockNode::Root { children, .. } | BlockNode::Blockquote { children, .. } => {
                loosen(children)
            }
            BlockNode::List { children, .. } => {
                for item in children {
                    if let BlockNode::ListItem { spread, .. } = item {
                        *spread = true;
                    }
                }
            }
            _ => {}
        }
    }
}

/// The blocks of one chunk (`text` is the chunk's), offsets from its start.
fn chunk_blocks(text: &str, parsed: &Parsed, chunk: usize) -> Vec<ViewBlock> {
    let outline = &parsed.outline;
    if parsed.blocks.is_empty() {
        // Not parsed yet, or refused: paragraphs of plain lines.
        let mut out = Vec::new();
        let mut at = 0;
        while at < text.len() {
            let mut end = at;
            let mut lines = 0;
            loop {
                let le = line_end(text, end);
                lines += 1;
                match next_line_start(text, end) {
                    Some(n) if !acta_editor::text::is_blank_line(text, n) && lines < 64 => end = n,
                    _ => {
                        end = le;
                        break;
                    }
                }
            }
            if !text[at..end].trim().is_empty() {
                out.push(plain_block(text, at..end));
            }
            at = match next_line_start(text, end) {
                Some(n) => n,
                None => break,
            };
        }
        for b in &mut out {
            b.chunk = chunk;
        }
        return out;
    }
    let mut out = Vec::with_capacity(parsed.blocks.len());
    for b in &parsed.blocks {
        let lists = outline
            .ancestors(b.span)
            .filter(|&a| matches!(outline.kind(a), Kind::List { .. }))
            .count();
        let items = outline
            .ancestors(b.span)
            .filter(|&a| matches!(outline.kind(a), Kind::ListItem { .. }))
            .count();
        let depth = if b.kind == BlockKind::ListItem {
            lists.saturating_sub(1)
        } else {
            items
        };
        let place = place(outline, b.span);
        let task = match outline.kind(b.span) {
            Kind::ListItem { checked: Some(_) } => {
                acta_editor::lex::marker_at(text, line_start(text, b.range.start))
                    .and_then(|m| m.task.map(|t| t.0))
            }
            _ => None,
        };
        let src = &text[b.range.clone()];
        out.push(ViewBlock {
            range: b.range.clone(),
            kind: b.kind,
            plain: false,
            depth: depth.min(16) as u8,
            quote: outline.quote_depth(b.span).min(16) as u8,
            place,
            task,
            chunk,
            local: Some(b.clone()),
            hash: hash_of(
                src,
                kind_code(b.kind) * 131 + depth as u64 + (u64::from(place.loose) << 32),
            ),
            lines: src.lines().count().max(1) as u32,
            height: Rc::default(),
        });
    }
    out
}

/// A list item's lines without the indentation its first line has, so it
/// parses alone as the list item it is.
fn dedent_item(source: &str) -> String {
    let indent = source.bytes().take_while(|&c| c == b' ').count();
    if indent == 0 {
        return source.to_string();
    }
    let mut out = String::with_capacity(source.len());
    for line in source.split_inclusive('\n') {
        let ws = line.bytes().take_while(|&c| c == b' ').count();
        out.push_str(&line[ws.min(indent)..]);
    }
    out
}

/// The text of each paragraph leaf of `nodes`, in tree order, aligned on
/// the block's source.
fn leaf_points(nodes: &[BlockNode], source: &str) -> Vec<Vec<(usize, usize)>> {
    let mut texts = Vec::new();
    for node in nodes {
        walk(node, &mut |p: &Paragraph| texts.push(leaf_text(p)));
    }
    let mut cursor = 0;
    texts
        .into_iter()
        .map(|t| {
            let points = view::align_rendered(&t, &source[cursor..], cursor);
            cursor = points.last().map_or(cursor, |p| p.1).min(source.len());
            points
        })
        .collect()
}

/// A paragraph's text as its leaf lays it out: an image or a custom node
/// is one U+FFFC.
fn leaf_text(p: &Paragraph) -> String {
    let mut s = String::new();
    for run in p.children() {
        if run.as_image().is_some() || run.as_custom().is_some() {
            s.push('\u{fffc}');
        } else {
            s.push_str(run.text());
        }
    }
    s
}

/// Every paragraph of a block tree, in order.
fn walk(node: &BlockNode, f: &mut dyn FnMut(&Paragraph)) {
    match node {
        BlockNode::Paragraph(p) => f(p),
        BlockNode::Heading { children, .. } => f(children),
        BlockNode::Root { children, .. }
        | BlockNode::Blockquote { children, .. }
        | BlockNode::Surface { children, .. }
        | BlockNode::List { children, .. }
        | BlockNode::ListItem { children, .. } => {
            for c in children {
                walk(c, f);
            }
        }
        _ => {}
    }
}

/// The same tree with each paragraph keyed, in the order of [`walk`]; the
/// keys come from `next`.
pub(crate) fn keyed(node: &BlockNode, next: &mut dyn FnMut() -> u64) -> BlockNode {
    match node {
        BlockNode::Paragraph(p) => BlockNode::Paragraph(p.clone().with_leaf_key(next())),
        BlockNode::Heading {
            level,
            children,
            span,
        } => BlockNode::Heading {
            level: *level,
            children: children.clone().with_leaf_key(next()),
            span: *span,
        },
        BlockNode::Root { children, span } => BlockNode::Root {
            children: children.iter().map(|c| keyed(c, next)).collect(),
            span: *span,
        },
        BlockNode::Blockquote { children, span } => BlockNode::Blockquote {
            children: children.iter().map(|c| keyed(c, next)).collect(),
            span: *span,
        },
        BlockNode::Surface {
            name,
            children,
            span,
        } => BlockNode::Surface {
            name: name.clone(),
            children: children.iter().map(|c| keyed(c, next)).collect(),
            span: *span,
        },
        BlockNode::List {
            children,
            ordered,
            start,
            span,
        } => BlockNode::List {
            children: children.iter().map(|c| keyed(c, next)).collect(),
            ordered: *ordered,
            start: *start,
            span: *span,
        },
        BlockNode::ListItem {
            children,
            spread,
            checked,
            task_marker,
            span,
        } => BlockNode::ListItem {
            children: children.iter().map(|c| keyed(c, next)).collect(),
            spread: *spread,
            checked: *checked,
            task_marker: *task_marker,
            span: *span,
        },
        other => other.clone(),
    }
}

/// An active block's paragraph: its shown source with the content styles
/// as marks, and the foreground ranges (syntax `text.tertiary`, link text
/// `accent`, quoted text `text.secondary`, a composition underlined).
pub(crate) struct SourceLeaf {
    pub paragraph: Paragraph,
    pub foreground: Vec<(Range<usize>, Hsla)>,
    pub shown: Rc<Shown>,
    pub composition: Option<(usize, usize)>,
}

pub(crate) struct Colors {
    pub syntax: Hsla,
    pub link: Hsla,
    pub quote: Hsla,
}

pub(crate) fn source_leaf(
    text: &str,
    chunks: &Chunks,
    b: &ViewBlock,
    composition: Option<(usize, &str)>,
    colors: &Colors,
) -> SourceLeaf {
    let shown = Rc::new(Shown::of(
        text,
        b.range.clone(),
        b.kind == BlockKind::ListItem && !b.plain,
    ));
    let mut styles: Vec<(Range<usize>, Style)> = Vec::new();
    if let (Some(local), Some(chunk)) = (&b.local, chunks.list.get(b.chunk)) {
        let chunk_text = &text[chunk.range()];
        if local.range.end <= chunk_text.len() && local.span < chunk.parsed.outline.spans.len() {
            styles = view::source_styles(chunk_text, &chunk.parsed.outline, local)
                .into_iter()
                .map(|(r, s)| (r.start + chunk.start..r.end + chunk.start, s))
                .collect();
        }
    }
    let mut shown_text = shown.text.clone();
    let comp = composition.map(|(at, s)| (shown.to_shown(at), s.len()));
    let shift = |at: usize| match comp {
        Some((c, len)) if at >= c => at + len,
        _ => at,
    };
    if let (Some((c, _)), Some((_, s))) = (comp, composition) {
        shown_text.insert_str(c, s);
    }
    let mut marks: Vec<(Range<usize>, TextMark)> = Vec::new();
    let mut foreground: Vec<(Range<usize>, Hsla)> = Vec::new();
    if b.quote > 0 {
        foreground.push((0..shown_text.len(), colors.quote));
    }
    for (r, s) in styles {
        let a = shift(shown.to_shown(r.start));
        let z = shift(shown.to_shown(r.end));
        if a >= z {
            continue;
        }
        match s {
            Style::Syntax => foreground.push((a..z, colors.syntax)),
            Style::LinkText => foreground.push((a..z, colors.link)),
            Style::Strong => marks.push((a..z, TextMark::default().bold())),
            Style::Emphasis => marks.push((a..z, TextMark::default().italic())),
            Style::Strike => marks.push((a..z, TextMark::default().strikethrough())),
            Style::Code => marks.push((a..z, TextMark::default().code())),
        }
    }
    if let Some((c, len)) = comp {
        marks.push((c..c + len, TextMark::default().underline()));
    }
    // acta-ui's editor host takes the marks in order, without overlaps: cut them into
    // runs, each with the union of its marks.
    let marks = flatten_marks(marks, shown_text.len());
    let mut paragraph = Paragraph::default();
    paragraph.push(InlineNode::new(shown_text).marks(marks));
    SourceLeaf {
        paragraph,
        foreground,
        shown,
        composition: comp,
    }
}

/// Overlapping marks cut into consecutive runs, each with the merge of the
/// marks over it.
fn flatten_marks(
    marks: Vec<(Range<usize>, TextMark)>,
    len: usize,
) -> Vec<(Range<usize>, TextMark)> {
    if marks.is_empty() {
        return marks;
    }
    let mut cuts: Vec<usize> = marks.iter().flat_map(|(r, _)| [r.start, r.end]).collect();
    cuts.push(0);
    cuts.push(len);
    cuts.sort_unstable();
    cuts.dedup();
    let mut out = Vec::new();
    for w in cuts.windows(2) {
        let (a, z) = (w[0], w[1]);
        let mut mark = TextMark::default();
        let mut any = false;
        for (r, m) in &marks {
            if r.start <= a && z <= r.end {
                mark.merge(m.clone());
                any = true;
            }
        }
        if any && a < z {
            out.push((a..z, mark));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_nested_item_parses_alone_without_its_indent() {
        assert_eq!(dedent_item("      - deep\n        more"), "- deep\n  more");
        assert_eq!(dedent_item("- top"), "- top");
    }

    #[test]
    fn marks_are_cut_into_runs() {
        let runs = flatten_marks(
            vec![
                (0..6, TextMark::default().bold()),
                (2..4, TextMark::default().italic()),
            ],
            8,
        );
        assert_eq!(runs.len(), 3);
        assert_eq!(runs[1].0, 2..4);
        assert!(runs[1].1.bold && runs[1].1.italic);
        assert!(runs[2].1.bold && !runs[2].1.italic);
    }

    #[test]
    fn blocks_of_a_chunk_know_their_lists() {
        let text = "- a\n- b\n  - c\n\n- d\n\n> q\n";
        let chunks = Chunks::build(text);
        let mut view = View::default();
        view.sync(text, &chunks, 0);
        let got: Vec<_> = view
            .list
            .iter()
            .map(|b| (&text[b.range.clone()], b.depth, b.place.tight, b.quote))
            .collect();
        assert_eq!(
            got,
            vec![
                ("- a", 0, false, 0),
                ("- b", 0, false, 0),
                ("  - c", 1, false, 0),
                ("- d", 0, false, 0),
                ("> q", 0, false, 1),
            ]
        );
        // The caret on the blank line gets a block of its own.
        let active = view.active(text, 14..14);
        assert!(view.list[active.start].plain);
    }

    #[test]
    fn an_item_of_a_loose_list_is_drawn_loose_and_kept_apart_from_a_tight_one() {
        let item = "1. Step\n   ```\n   cmd\n   ```\n";
        let quoted = "> 1. Step\n>    ```\n>    cmd\n>    ```\n>\n> 2. Next\n";
        for (text, loose) in [
            (format!("{item}\n{item}"), true),
            (item.repeat(2), false),
            (quoted.to_owned(), true),
        ] {
            let mut view = View::default();
            view.sync(&text, &Chunks::build(&text), 0);
            let b = view.list[0].clone();
            let parse = |source: &str| {
                let nodes =
                    acta_ui::base::text::editor_host::parse_markdown(source, Default::default())
                        .unwrap();
                Some((nodes, Facts::default()))
            };
            let r = view.rendered(&text, &b, 1, parse);
            let (nodes, _) = r.nodes.as_ref().unwrap();
            let list = match &nodes[0] {
                BlockNode::Blockquote { children, .. } => &children[0],
                list => list,
            };
            let BlockNode::List { children, .. } = list else {
                panic!("a list");
            };
            assert!(
                matches!(children[0], BlockNode::ListItem { spread, .. } if spread == loose),
                "{text:?}"
            );
        }
    }

    #[test]
    fn hidden_indentation_is_skipped() {
        let text = "- a\n  - b\n";
        let chunks = Chunks::build(text);
        let mut view = View::default();
        view.sync(text, &chunks, 0);
        // Inside the nested item's two spaces: onto its marker.
        assert_eq!(view.snap(text, 5), 6);
        // Left from the marker goes to the end of the line before.
        assert_eq!(view.snap_back(text, 5), 3);
    }

    /// A table of about `bytes`, in the shape Claude Code writes them.
    fn long_table(bytes: usize) -> String {
        let mut table = String::from("| Step | Owner | Notes |\n|---|---|---|\n");
        while table.len() < bytes {
            table.push_str("| Installer | Alexandre | Silent, per-user, unsigned |\n");
        }
        table
    }

    fn table_block(text: &str) -> ViewBlock {
        let mut b = plain_block(text, 0..text.len());
        b.kind = BlockKind::Table;
        b.plain = false;
        b
    }

    #[test]
    fn a_long_table_not_active_is_never_parsed_on_the_ui_thread() {
        let text = long_table(64 * 1024);
        let b = table_block(&text);
        let mut view = View::default();
        // The first frame that shows it: drawn as its source at once, its
        // parse queued for a background thread.
        let t = std::time::Instant::now();
        let r = view.rendered(&text, &b, 1, |_| panic!("parsed on the UI thread"));
        let first_frame = t.elapsed();
        assert!(r.nodes.is_none());
        assert!(
            first_frame < std::time::Duration::from_millis(50),
            "{first_frame:?}"
        );
        // Shown again before the parse lands: not queued twice.
        view.rendered(&text, &b, 1, |_| panic!("parsed on the UI thread"));
        let jobs = view.take_jobs();
        assert_eq!(jobs.len(), 1);
        assert!(view.take_jobs().is_empty());
        // It lands: the next frame draws it rendered, from the cache.
        let done = jobs
            .into_iter()
            .next()
            .unwrap()
            .run(|_| Some((Vec::new(), Facts::default())));
        assert!(view.land(done));
        let r = view.rendered(&text, &b, 1, |_| panic!("parsed again"));
        assert!(r.nodes.is_some());
        // A short table still parses at once.
        let short = long_table(1024);
        let sb = table_block(&short);
        let r = view.rendered(&short, &sb, 1, |_| Some((Vec::new(), Facts::default())));
        assert!(r.nodes.is_some());
        assert!(view.take_jobs().is_empty());
    }

    #[test]
    fn a_parse_started_before_the_style_changed_lands_nowhere() {
        let text = long_table(64 * 1024);
        let b = table_block(&text);
        let mut view = View::default();
        view.rendered(&text, &b, 1, |_| None);
        let job = view.take_jobs().pop().unwrap();
        // The theme changed meanwhile: the cache was emptied.
        view.rendered(&text, &b, 2, |_| None);
        let done = job.run(|_| Some((Vec::new(), Facts::default())));
        assert!(!view.land(done));
        // The block's parse for the new style is queued again.
        assert_eq!(view.take_jobs().len(), 1);
    }

    #[test]
    fn which_blocks_parse_off_the_ui_thread() {
        assert!(off_thread(BlockKind::Table, &long_table(9 * 1024)));
        assert!(!off_thread(BlockKind::Table, &long_table(4 * 1024)));
        assert!(off_thread(BlockKind::Paragraph, &"word ".repeat(4000)));
        assert!(!off_thread(BlockKind::Paragraph, &"word ".repeat(2000)));
        // Pipes in a long paragraph may make it a table once parsed.
        assert!(off_thread(BlockKind::Paragraph, &"a | b ".repeat(1600)));
    }

    #[test]
    fn a_blank_line_visited_adds_no_rows() {
        let text = "One\n\n\n\nTwo\n";
        let chunks = Chunks::build(text);
        let mut view = View::default();
        view.sync(text, &chunks, 0);
        let rows = view.list.len();
        for _ in 0..3 {
            view.sync(text, &chunks, 0);
            let active = view.active(text, 5..5);
            assert!(view.list[active.start].plain);
            view.sync(text, &chunks, 0);
            view.active(text, 0..0);
        }
        view.sync(text, &chunks, 0);
        assert_eq!(view.list.len(), rows);
    }

    #[test]
    fn a_list_from_before_an_edit_never_cuts_a_character() {
        let text = "- x\u{e9}\u{e9}";
        let chunks = Chunks::build(text);
        let mut view = View::default();
        view.sync(text, &chunks, 0);
        // `a` typed after the x; no frame, no sync yet.
        let edited = "- xa\u{e9}\u{e9}";
        assert_eq!(view.snap(edited, 4), 4);
        assert_eq!(view.snap_back(edited, 4), 4);
        // Synced, it holds again.
        let chunks = Chunks::build(edited);
        view.sync(edited, &chunks, 1);
        assert_eq!(view.snap(edited, 4), 4);
    }

    #[test]
    fn a_composition_is_underlined_inside_the_source() {
        let text = "Some **bold** text";
        let chunks = Chunks::build(text);
        let mut view = View::default();
        view.sync(text, &chunks, 0);
        let colors = Colors {
            syntax: Hsla::default(),
            link: Hsla::default(),
            quote: Hsla::default(),
        };
        let leaf = source_leaf(text, &chunks, &view.list[0], Some((5, "ab")), &colors);
        let shown: String = leaf
            .paragraph
            .children()
            .iter()
            .map(|r| r.text().to_string())
            .collect();
        assert_eq!(shown, "Some ab**bold** text");
        let map = LeafMap::Shown(leaf.shown.clone(), leaf.composition);
        assert_eq!(map.to_leaf(7), 9);
        assert_eq!(map.to_source(9), 7);
        assert_eq!(map.to_source(6), 5);
        let marks = leaf.paragraph.children()[0].mark_runs();
        assert!(marks.iter().any(|(r, m)| *r == (5..7) && m.underline));
        assert!(marks.iter().any(|(r, m)| *r == (9..13) && m.bold));
    }
}
