//! The parser's view of the draft: every mdast node as a flat span with its
//! byte range, and the blocks the editor shows one at a time
//! (components-editor.md 5, What the caret's block looks like).

use std::ops::Range;

use markdown::mdast::Node;

use crate::text::{Selection, line_end, line_start};

/// The parse options of the rendering contract (components-editor.md 5,
/// Rendering contract): GFM, front matter, math recognised. The same as
/// `markdown_view::policy::parse_options` in acta-app.
pub fn parse_options() -> markdown::ParseOptions {
    let mut options = markdown::ParseOptions::gfm();
    options.constructs.frontmatter = true;
    options.constructs.math_text = true;
    options.constructs.math_flow = true;
    options
}

/// The kind of a node, without its content.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Root,
    Paragraph,
    /// `setext` is true for an underlined heading.
    Heading {
        depth: u8,
        setext: bool,
    },
    ThematicBreak,
    Blockquote,
    List {
        ordered: bool,
    },
    ListItem {
        checked: Option<bool>,
    },
    Code {
        fenced: bool,
    },
    Math,
    Html,
    Table,
    TableRow,
    TableCell,
    Definition,
    FootnoteDefinition,
    FrontMatter,
    Text,
    Strong,
    Emphasis,
    Delete,
    InlineCode,
    InlineMath,
    Link,
    LinkReference,
    Image,
    ImageReference,
    FootnoteReference,
    Break,
    Other,
}

impl Kind {
    /// Blocks whose source is not inline Markdown: commands that format
    /// text leave them alone.
    pub fn is_literal_block(self) -> bool {
        matches!(
            self,
            Kind::Code { .. } | Kind::Math | Kind::Html | Kind::FrontMatter
        )
    }
}

/// One node of the parse.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Span {
    pub kind: Kind,
    pub range: Range<usize>,
    pub parent: Option<usize>,
    pub depth: usize,
    /// The node's literal value (text, code), for offset mapping.
    pub value: Option<String>,
}

/// The parse of a whole draft, flattened in document order.
#[derive(Clone, Debug, Default)]
pub struct Outline {
    pub spans: Vec<Span>,
}

impl Outline {
    /// Parses `text`. A text markdown-rs refuses (it refuses only MDX, which
    /// is off), or on which it panics (see [`to_mdast`]), gives an outline
    /// with a root and no blocks.
    pub fn parse(text: &str) -> Self {
        let root = to_mdast(text);
        let mut spans = Vec::new();
        match root {
            Some(root) => {
                // Iterative walk: a deeply nested text never grows the stack.
                let mut stack: Vec<(&Node, Option<usize>, usize)> = vec![(&root, None, 0)];
                while let Some((node, parent, depth)) = stack.pop() {
                    let range = node
                        .position()
                        .map_or(0..0, |p| p.start.offset..p.end.offset);
                    let range = range.start.min(text.len())..range.end.min(text.len());
                    let (kind, value) = kind_of(node, text, &range);
                    let index = spans.len();
                    spans.push(Span {
                        kind,
                        range,
                        parent,
                        depth,
                        value,
                    });
                    if let Some(children) = node.children() {
                        for child in children.iter().rev() {
                            stack.push((child, Some(index), depth + 1));
                        }
                    }
                }
            }
            None => spans.push(Span {
                kind: Kind::Root,
                range: 0..text.len(),
                parent: None,
                depth: 0,
                value: None,
            }),
        }
        Self { spans }
    }

    /// The children of span `i`, in order.
    pub fn children(&self, i: usize) -> impl Iterator<Item = usize> + '_ {
        // Preorder: the children follow their parent, before its next sibling.
        let depth = self.spans[i].depth;
        self.spans[i + 1..]
            .iter()
            .enumerate()
            .take_while(move |(_, s)| s.depth > depth)
            .filter(move |(_, s)| s.parent == Some(i))
            .map(move |(k, _)| i + 1 + k)
    }

    /// The ancestors of span `i`, nearest first.
    pub fn ancestors(&self, i: usize) -> impl Iterator<Item = usize> + '_ {
        std::iter::successors(self.spans[i].parent, move |&p| self.spans[p].parent)
    }

    /// The deepest span whose range holds `at` (ends included) and that
    /// `pred` accepts.
    pub fn innermost(&self, at: usize, pred: impl Fn(Kind) -> bool) -> Option<usize> {
        let mut best: Option<usize> = None;
        for (i, s) in self.spans.iter().enumerate() {
            if s.range.start <= at
                && at <= s.range.end
                && pred(s.kind)
                && best.is_none_or(|b| self.spans[b].depth < s.depth)
            {
                best = Some(i);
            }
        }
        best
    }

    /// Like [`Outline::innermost`], with each span reaching to the end of
    /// its last line: an empty list item ends before its trailing spaces.
    pub fn innermost_on_line(
        &self,
        text: &str,
        at: usize,
        pred: impl Fn(Kind) -> bool,
    ) -> Option<usize> {
        let mut best: Option<usize> = None;
        for (i, s) in self.spans.iter().enumerate() {
            let at_line_start = s.range.end == 0 || text.as_bytes()[s.range.end - 1] == b'\n';
            let end = if at_line_start {
                s.range.end
            } else {
                line_end(text, s.range.end).max(s.range.end)
            };
            if s.range.start <= at
                && at <= end
                && pred(s.kind)
                && best.is_none_or(|b| self.spans[b].depth < s.depth)
            {
                best = Some(i);
            }
        }
        best
    }

    /// The deepest span holding the whole of `range` that `pred` accepts.
    pub fn innermost_over(
        &self,
        range: Range<usize>,
        pred: impl Fn(Kind) -> bool,
    ) -> Option<usize> {
        let mut best: Option<usize> = None;
        for (i, s) in self.spans.iter().enumerate() {
            if s.range.start <= range.start
                && range.end <= s.range.end
                && pred(s.kind)
                && best.is_none_or(|b| self.spans[b].depth <= s.depth)
            {
                best = Some(i);
            }
        }
        best
    }

    pub fn kind(&self, i: usize) -> Kind {
        self.spans[i].kind
    }

    pub fn range(&self, i: usize) -> Range<usize> {
        self.spans[i].range.clone()
    }

    /// How many blockquotes hold span `i`.
    pub fn quote_depth(&self, i: usize) -> usize {
        self.ancestors(i)
            .chain(std::iter::once(i))
            .filter(|&a| self.spans[a].kind == Kind::Blockquote)
            .count()
    }
}

/// markdown-rs's parse, with its panics caught: 1.0.0 hits an
/// `unreachable!` ("mismatched (non-jsx): ListOrdered / ListUnordered") on
/// some list texts a person can type (`parse_does_not_panic` below). A text
/// being edited or drawn must never take the app down; it then has no
/// outline. Needs `panic = "unwind"`, the workspace's setting (Cargo.toml).
pub fn to_mdast(text: &str) -> Option<Node> {
    guarded(|| markdown::to_mdast(text, &parse_options()).ok()).flatten()
}

/// Whether markdown-rs parses `text` without panicking, with the rendering
/// contract's options.
pub fn parses(text: &str) -> bool {
    guarded(|| markdown::to_mdast(text, &parse_options()).is_ok()).unwrap_or(false)
}

thread_local! {
    /// Set while a guarded parse runs on this thread: its panic is expected
    /// and caught, so the panic hook stays quiet for it.
    static QUIET: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// Runs `f`, catching a panic, with the panic hook silent for this thread
/// only while it runs. The hook in place is wrapped once, not replaced:
/// every other panic, on any thread, still reaches it.
fn guarded<T>(f: impl FnOnce() -> T) -> Option<T> {
    static WRAP: std::sync::Once = std::sync::Once::new();
    WRAP.call_once(|| {
        let previous = std::panic::take_hook();
        std::panic::set_hook(Box::new(move |info| {
            if !QUIET.try_with(std::cell::Cell::get).unwrap_or(false) {
                previous(info);
            }
        }));
    });
    let was = QUIET.with(|q| q.replace(true));
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(f));
    QUIET.with(|q| q.set(was));
    result.ok()
}

fn kind_of(node: &Node, text: &str, range: &Range<usize>) -> (Kind, Option<String>) {
    let kind = match node {
        Node::Root(_) => Kind::Root,
        Node::Paragraph(_) => Kind::Paragraph,
        Node::Heading(h) => Kind::Heading {
            depth: h.depth,
            setext: !text[range.clone()].trim_start().starts_with('#'),
        },
        Node::ThematicBreak(_) => Kind::ThematicBreak,
        Node::Blockquote(_) => Kind::Blockquote,
        Node::List(l) => Kind::List { ordered: l.ordered },
        Node::ListItem(i) => Kind::ListItem { checked: i.checked },
        Node::Code(_) => {
            let src = text[range.clone()].trim_start_matches([' ', '\t']);
            Kind::Code {
                fenced: src.starts_with("```") || src.starts_with("~~~"),
            }
        }
        Node::Math(_) => Kind::Math,
        Node::Html(_) => Kind::Html,
        Node::Table(_) => Kind::Table,
        Node::TableRow(_) => Kind::TableRow,
        Node::TableCell(_) => Kind::TableCell,
        Node::Definition(_) => Kind::Definition,
        Node::FootnoteDefinition(_) => Kind::FootnoteDefinition,
        Node::Yaml(_) | Node::Toml(_) => Kind::FrontMatter,
        Node::Text(_) => Kind::Text,
        Node::Strong(_) => Kind::Strong,
        Node::Emphasis(_) => Kind::Emphasis,
        Node::Delete(_) => Kind::Delete,
        Node::InlineCode(_) => Kind::InlineCode,
        Node::InlineMath(_) => Kind::InlineMath,
        Node::Link(_) => Kind::Link,
        Node::LinkReference(_) => Kind::LinkReference,
        Node::Image(_) => Kind::Image,
        Node::ImageReference(_) => Kind::ImageReference,
        Node::FootnoteReference(_) => Kind::FootnoteReference,
        Node::Break(_) => Kind::Break,
        _ => Kind::Other,
    };
    let value = match node {
        Node::Text(t) => Some(t.value.clone()),
        Node::InlineCode(c) => Some(c.value.clone()),
        Node::InlineMath(m) => Some(m.value.clone()),
        Node::Code(c) => Some(c.value.clone()),
        Node::Math(m) => Some(m.value.clone()),
        Node::Html(h) => Some(h.value.clone()),
        Node::Yaml(y) => Some(y.value.clone()),
        Node::Toml(t) => Some(t.value.clone()),
        _ => None,
    };
    (kind, value)
}

/// What a block is, for the editor.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BlockKind {
    Paragraph,
    Heading(u8),
    ThematicBreak,
    /// A list item's marker line and the content that belongs to it,
    /// without its nested lists.
    ListItem,
    Code,
    Math,
    Html,
    Table,
    Definition,
    FootnoteDefinition,
    FrontMatter,
    Other,
}

/// One block the editor renders or shows as source: whole lines, in order,
/// never overlapping. Blank lines between blocks belong to none.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Block {
    pub kind: BlockKind,
    /// From the start of its first line to the end of its last line,
    /// before that line's ending.
    pub range: Range<usize>,
    /// The outline span it comes from.
    pub span: usize,
}

/// Cuts the draft into blocks: top-level blocks, narrowed to the list item
/// for a list and to the paragraph (or other block) inside a blockquote.
/// Tables, code, front matter, HTML blocks and footnote definitions are
/// blocks as a whole.
pub fn blocks(text: &str, outline: &Outline) -> Vec<Block> {
    let mut out: Vec<Block> = Vec::new();
    if outline.spans.is_empty() {
        return out;
    }
    let lines = |r: Range<usize>| {
        let start = line_start(text, r.start);
        let end_at = trim_end_ws(text, r.start, r.end);
        start..line_end(text, end_at.max(start))
    };
    // Containers whose children are cut further: the root and blockquotes.
    let mut work: Vec<usize> = vec![0];
    while let Some(container) = work.pop() {
        for child in outline.children(container).collect::<Vec<_>>() {
            let span = &outline.spans[child];
            match span.kind {
                Kind::Blockquote => work.push(child),
                Kind::List { .. } => list_blocks(text, outline, child, &lines, &mut out, &mut work),
                kind => out.push(Block {
                    kind: block_kind(kind),
                    range: lines(span.range.clone()),
                    span: child,
                }),
            }
        }
    }
    out.sort_by_key(|b| (b.range.start, b.range.end));
    let mut kept: Vec<Block> = Vec::with_capacity(out.len());
    for b in out {
        if b.range.is_empty() && b.kind != BlockKind::ListItem {
            continue;
        }
        if kept.last().is_some_and(|k| b.range.start <= k.range.end) {
            continue;
        }
        kept.push(b);
    }
    kept
}

fn list_blocks(
    text: &str,
    outline: &Outline,
    list: usize,
    lines: &dyn Fn(Range<usize>) -> Range<usize>,
    out: &mut Vec<Block>,
    work: &mut Vec<usize>,
) {
    // A list's items, and the lists nested in them, without recursion.
    let mut lists = vec![list];
    while let Some(list) = lists.pop() {
        for item in outline.children(list).collect::<Vec<_>>() {
            let item_range = outline.range(item);
            let children: Vec<usize> = outline.children(item).collect();
            let first_list = children
                .iter()
                .position(|&c| matches!(outline.kind(c), Kind::List { .. }));
            let own_end = match first_list {
                Some(k) => {
                    let nested = outline.range(children[k]);
                    if line_start(text, nested.start) == line_start(text, item_range.start) {
                        // `- - a`: the nested item holds the line.
                        None
                    } else {
                        Some(nested.start)
                    }
                }
                None => Some(item_range.end),
            };
            if let Some(end) = own_end {
                out.push(Block {
                    kind: BlockKind::ListItem,
                    range: lines(item_range.start..end),
                    span: item,
                });
            }
            // What follows a nested list is a block of its own.
            let mut after_list = false;
            for &c in &children {
                match outline.kind(c) {
                    Kind::List { .. } => {
                        lists.push(c);
                        after_list = true;
                    }
                    _ if !after_list => {}
                    Kind::Blockquote => work.push(c),
                    kind => out.push(Block {
                        kind: block_kind(kind),
                        range: lines(outline.range(c)),
                        span: c,
                    }),
                }
            }
        }
    }
}

fn block_kind(kind: Kind) -> BlockKind {
    match kind {
        Kind::Paragraph => BlockKind::Paragraph,
        Kind::Heading { depth, .. } => BlockKind::Heading(depth),
        Kind::ThematicBreak => BlockKind::ThematicBreak,
        Kind::ListItem { .. } => BlockKind::ListItem,
        Kind::Code { .. } => BlockKind::Code,
        Kind::Math => BlockKind::Math,
        Kind::Html => BlockKind::Html,
        Kind::Table => BlockKind::Table,
        Kind::Definition => BlockKind::Definition,
        Kind::FootnoteDefinition => BlockKind::FootnoteDefinition,
        Kind::FrontMatter => BlockKind::FrontMatter,
        _ => BlockKind::Other,
    }
}

/// `end` moved back over trailing spaces and line endings, not before `start`.
fn trim_end_ws(text: &str, start: usize, end: usize) -> usize {
    let trimmed = text[start..end].trim_end_matches([' ', '\t', '\r', '\n']);
    start + trimmed.len()
}

/// The blocks a selection makes active: every block it touches (ends
/// included). A caret on a blank line between blocks makes none active.
pub fn active_blocks(blocks: &[Block], selection: Selection) -> Range<usize> {
    let r = selection.range();
    let first = blocks.partition_point(|b| b.range.end < r.start);
    let mut last = first;
    while last < blocks.len() && blocks[last].range.start <= r.end {
        last += 1;
    }
    first..last
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cut(text: &str) -> Vec<(BlockKind, &str)> {
        let outline = Outline::parse(text);
        blocks(text, &outline)
            .into_iter()
            .map(|b| (b.kind, &text[b.range]))
            .collect()
    }

    #[test]
    fn top_level_blocks_are_whole_lines() {
        assert_eq!(
            cut("# Title\n\nSome *text*\nwrapped.\n\n---\n\n```rust\nfn a() {}\n```\n"),
            vec![
                (BlockKind::Heading(1), "# Title"),
                (BlockKind::Paragraph, "Some *text*\nwrapped."),
                (BlockKind::ThematicBreak, "---"),
                (BlockKind::Code, "```rust\nfn a() {}\n```"),
            ]
        );
    }

    #[test]
    fn lists_are_cut_into_items() {
        assert_eq!(
            cut("- a\n  more\n  - b\n  - c\n- d\n\n1) e\n"),
            vec![
                (BlockKind::ListItem, "- a\n  more"),
                (BlockKind::ListItem, "  - b"),
                (BlockKind::ListItem, "  - c"),
                (BlockKind::ListItem, "- d"),
                (BlockKind::ListItem, "1) e"),
            ]
        );
        assert_eq!(cut("- - a\n"), vec![(BlockKind::ListItem, "- - a")]);
        assert_eq!(
            cut("- a\n- \n"),
            vec![(BlockKind::ListItem, "- a"), (BlockKind::ListItem, "- ")]
        );
    }

    #[test]
    fn quotes_are_cut_into_their_blocks() {
        assert_eq!(
            cut("> First\n> line.\n>\n> Second.\n\n> - item\n"),
            vec![
                (BlockKind::Paragraph, "> First\n> line."),
                (BlockKind::Paragraph, "> Second."),
                (BlockKind::ListItem, "> - item"),
            ]
        );
    }

    #[test]
    fn tables_and_front_matter_are_whole() {
        assert_eq!(
            cut("---\ntitle: Alexandre\n---\n\n| a | b |\n|---|---|\n| 1 | 2 |\n"),
            vec![
                (BlockKind::FrontMatter, "---\ntitle: Alexandre\n---"),
                (BlockKind::Table, "| a | b |\n|---|---|\n| 1 | 2 |"),
            ]
        );
    }

    #[test]
    fn parse_does_not_panic() {
        // markdown-rs 1.0.0 panics on an unclosed fence in a list item
        // followed by an item of the other kind: an outline with no blocks.
        for text in PANICS {
            let outline = Outline::parse(text);
            assert_eq!(outline.spans.len(), 1, "{text:?}");
            assert!(blocks(text, &outline).is_empty());
            assert!(!parses(text));
        }
        assert!(parses("- a\n1. b\n"));
    }

    const PANICS: [&str; 3] = ["- ```\n1. a\n", "1. ~~~\n- a\n", "- ~~~o~~~\n1. _o_ne_.\n"];

    #[test]
    fn the_guard_is_quiet_for_its_own_panic_only() {
        // A guarded panic leaves the flag as it was, and a panic outside
        // the guard still reaches the hook (caught here by the test).
        assert!(!parses(PANICS[0]));
        assert!(!QUIET.with(std::cell::Cell::get));
        assert!(std::panic::catch_unwind(|| panic!("not guarded")).is_err());
    }

    #[test]
    fn the_guard_works_on_a_small_stack() {
        let t = std::thread::Builder::new()
            .stack_size(1 << 20)
            .spawn(|| PANICS.iter().all(|t| !parses(t)))
            .unwrap();
        assert!(t.join().unwrap());
    }

    #[test]
    fn a_selection_activates_every_block_it_touches() {
        let text = "one\n\ntwo\n\nthree\n";
        let outline = Outline::parse(text);
        let b = blocks(text, &outline);
        assert_eq!(active_blocks(&b, Selection::caret(0)), 0..1);
        assert_eq!(active_blocks(&b, Selection::caret(3)), 0..1);
        assert_eq!(active_blocks(&b, Selection::caret(4)), 1..1);
        assert_eq!(active_blocks(&b, Selection::new(1, 6)), 0..2);
        assert_eq!(active_blocks(&b, Selection::new(16, 0)), 0..3);
    }
}
