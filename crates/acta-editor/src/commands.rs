//! The editor's commands (components-editor.md 5, Keys inside the editor).
//! Each one reads the draft, its outline and the selection, and returns one
//! edit and the selection after it. Commands write the canonical forms
//! (`**`, `*`, backticks, `- `, `1. `, `- [ ] `, `> `, `# `), except that
//! continuing a list copies the marker of the item above.

mod slash;

use std::ops::Range;

use crate::lex::{after_quotes, atx_at, continuation_prefix, leading_ws, marker_at};
use crate::outline::{Kind, Outline};
use crate::text::{
    Change, Edit, LineEnding, Selection, Splice, is_blank_line, line_end, line_start, line_starts,
};

pub(crate) use slash::insert_block;
pub use slash::{SlashItem, slash_opens, slash_query};

/// What a command works on.
#[derive(Clone, Copy, Debug)]
pub struct Ctx<'a> {
    pub text: &'a str,
    pub outline: &'a Outline,
    pub selection: Selection,
    pub line_ending: LineEnding,
}

impl<'a> Ctx<'a> {
    pub fn new(text: &'a str, outline: &'a Outline, selection: Selection) -> Self {
        Self {
            text,
            outline,
            selection: selection.clamped(text),
            line_ending: LineEnding::dominant(text),
        }
    }

    fn le(&self) -> &'static str {
        self.line_ending.as_str()
    }

    /// The literal block (code, math, front matter, HTML block) holding
    /// `at`, if any.
    fn literal_at(&self, at: usize) -> Option<usize> {
        self.outline
            .innermost(at, Kind::is_literal_block)
            .filter(|&i| {
                // An HTML node inside a paragraph is inline, not a block.
                !self.outline.ancestors(i).any(|a| {
                    matches!(
                        self.outline.kind(a),
                        Kind::Paragraph | Kind::Heading { .. } | Kind::TableCell
                    )
                })
            })
    }

    fn table_at(&self, at: usize) -> Option<usize> {
        self.outline.innermost(at, |k| k == Kind::Table)
    }
}

/// The result of a key that may belong to the editor or pass on to the
/// focus order (`Tab`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum KeyResult {
    /// The draft changes.
    Changed(Change),
    /// The key is the editor's, but there is nothing to change.
    Consumed,
    /// The key is not the editor's here: it keeps its global meaning.
    Pass,
}

/// An inline format with a key or a menu entry.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Mark {
    Bold,
    Italic,
    Code,
    Strike,
}

impl Mark {
    fn kind(self) -> Kind {
        match self {
            Mark::Bold => Kind::Strong,
            Mark::Italic => Kind::Emphasis,
            Mark::Code => Kind::InlineCode,
            Mark::Strike => Kind::Delete,
        }
    }

    fn delimiters(self, content: &str) -> (String, String) {
        match self {
            Mark::Bold => ("**".into(), "**".into()),
            Mark::Italic => ("*".into(), "*".into()),
            Mark::Strike => ("~~".into(), "~~".into()),
            Mark::Code => code_fence(content),
        }
    }
}

/// Backticks around `content`: one more than its longest backtick run, and
/// a space inside each end when it starts or ends with a backtick.
pub(crate) fn code_fence(content: &str) -> (String, String) {
    let mut longest = 0;
    let mut run = 0;
    for c in content.chars() {
        if c == '`' {
            run += 1;
            longest = longest.max(run);
        } else {
            run = 0;
        }
    }
    let fence = "`".repeat(longest + 1);
    if content.starts_with('`') || content.ends_with('`') {
        (format!("{fence} "), format!(" {fence}"))
    } else {
        (fence.clone(), fence)
    }
}

/// Where a line's content starts: after its blockquote markers, list
/// markers, task box, ATX heading hashes and leading spaces.
pub fn content_start(text: &str, line: usize) -> usize {
    let i = container_end(text, line);
    atx_at(text, i).map_or(i, |(_, _, after)| after)
}

/// Where a line's containers end (quotes, list markers, task boxes, the
/// spaces around them), without looking at headings.
fn container_end(text: &str, line: usize) -> usize {
    let end = line_end(text, line);
    let b = text.as_bytes();
    let mut i = line;
    loop {
        let j = i + leading_ws(text, i);
        if j < end && b[j] == b'>' {
            i = j + 1;
            if i < end && (b[i] == b' ' || b[i] == b'\t') {
                i += 1;
            }
            continue;
        }
        match marker_at(text, j).filter(|m| m.start == j && m.text > j) {
            Some(m) => i = m.text,
            None => return j,
        }
    }
}

/// The start of the last line `range` holds (its last char, not the byte
/// after it).
fn last_line_start(text: &str, range: &Range<usize>) -> usize {
    let last = text[..range.end]
        .chars()
        .next_back()
        .map_or(range.end, |c| range.end - c.len_utf8());
    line_start(text, last.max(range.start))
}

fn is_word_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

/// The word around `at`, if the caret touches one.
fn word_at(text: &str, at: usize) -> Option<Range<usize>> {
    let before = text[..at]
        .char_indices()
        .rev()
        .take_while(|(_, c)| is_word_char(*c))
        .last()
        .map_or(at, |(i, _)| i);
    let after = at
        + text[at..]
            .chars()
            .take_while(|&c| is_word_char(c))
            .map(char::len_utf8)
            .sum::<usize>();
    (before < after).then_some(before..after)
}

/// The parts of `range` that wrapping applies to: one per line, between
/// the line's content start and its end, without the whitespace at either
/// end. Lines of literal blocks and tables are left out of a multi-line
/// selection.
fn segments(ctx: &Ctx, range: Range<usize>) -> Vec<Range<usize>> {
    let text = ctx.text;
    let lines = line_starts(text, range.clone());
    let multi = lines.len() > 1;
    let mut out = Vec::new();
    for ls in lines {
        let cs = content_start(text, ls);
        if multi && (ctx.literal_at(cs).is_some() || ctx.table_at(cs).is_some()) {
            continue;
        }
        let start = range.start.max(cs);
        let end = range.end.min(line_end(text, ls));
        if start >= end {
            continue;
        }
        let seg = &text[start..end];
        let lead = seg.len() - seg.trim_start().len();
        let trail = seg.len() - seg.trim_end().len();
        if lead + trail >= seg.len() {
            continue;
        }
        out.push(start + lead..end - trail);
    }
    out
}

/// Wraps each segment of the selection in delimiters, or the word at the
/// caret, or inserts the pair with the caret between.
fn wrap(ctx: &Ctx, delims: impl Fn(&str) -> (String, String)) -> Option<Change> {
    let text = ctx.text;
    let r = ctx.selection.range();
    let forward = ctx.selection.anchor <= ctx.selection.head;
    let target = if r.is_empty() {
        match word_at(text, r.start) {
            Some(w) => w,
            None => {
                let (open, close) = delims("");
                let edit = Edit::new(r.start..r.start, format!("{open}{close}"));
                return Some(Change {
                    edit,
                    selection: Selection::caret(r.start + open.len()),
                });
            }
        }
    } else {
        r.clone()
    };
    let segs = segments(ctx, target.clone());
    if segs.is_empty() {
        return None;
    }
    let mut splice = Splice::new();
    let mut opens = Vec::new();
    for seg in &segs {
        let (open, close) = delims(&text[seg.clone()]);
        opens.push(open.len());
        splice.insert(seg.start, open);
        splice.insert(seg.end, close);
    }
    let selection = if r.is_empty() {
        // The caret keeps its place in the word.
        Selection::caret(r.start + opens[0])
    } else if segs.len() == 1 {
        // The selection keeps the text it held, inside the delimiters.
        let (s, e) = (segs[0].start + opens[0], segs[0].end + opens[0]);
        if forward {
            Selection::new(s, e)
        } else {
            Selection::new(e, s)
        }
    } else {
        let s = splice.map(r.start);
        let e = splice.map(r.end);
        if forward {
            Selection::new(s, e)
        } else {
            Selection::new(e, s)
        }
    };
    let edit = splice.edit(text)?;
    Some(Change { edit, selection })
}

/// `Mod+B`, `Mod+I`, `Mod+E` and Strikethrough: inside a span of that
/// format, removes it; else wraps the selection, or the word at the caret,
/// or inserts the pair with the caret between.
pub fn toggle_mark(ctx: &Ctx, mark: Mark) -> Option<Change> {
    let r = ctx.selection.range();
    if ctx.literal_at(r.start).is_some() || ctx.literal_at(r.end).is_some() {
        return None;
    }
    let kind = mark.kind();
    let existing = ctx
        .outline
        .innermost_over(r.clone(), |k| k == kind)
        .filter(|&i| {
            let span = ctx.outline.range(i);
            // A caret only counts inside the span, not on its edges.
            !r.is_empty() || (span.start < r.start && r.start < span.end)
        });
    if let Some(i) = existing {
        return unwrap_span(ctx, i, mark);
    }
    wrap(ctx, |content| mark.delimiters(content))
}

fn unwrap_span(ctx: &Ctx, i: usize, mark: Mark) -> Option<Change> {
    let text = ctx.text;
    let span = ctx.outline.range(i);
    let src = &text[span.clone()];
    let (open, close) = match mark {
        Mark::Bold => (2, 2),
        Mark::Italic => (1, 1),
        Mark::Strike => {
            let n = src.bytes().take_while(|&c| c == b'~').count();
            (n, n)
        }
        Mark::Code => {
            let n = src.bytes().take_while(|&c| c == b'`').count();
            let inner = &src[n..src.len() - n];
            // CommonMark strips one space at each end when both are there.
            let padded = inner.len() >= 2
                && inner.starts_with(' ')
                && inner.ends_with(' ')
                && !inner.trim().is_empty();
            if padded { (n + 1, n + 1) } else { (n, n) }
        }
    };
    if open + close > src.len() {
        return None;
    }
    let mut splice = Splice::new();
    splice.delete(span.start..span.start + open);
    splice.delete(span.end - close..span.end);
    splice.change(text, ctx.selection)
}

/// Typing `*`, `_`, `` ` `` or `~` over a selection wraps it (one character,
/// `~~` for `~`); any other text, or no selection, replaces the selection.
pub fn type_text(ctx: &Ctx, typed: &str) -> Option<Change> {
    let r = ctx.selection.range();
    if !r.is_empty() && ctx.literal_at(r.start).is_none() {
        let delim = match typed {
            "*" => Some("*"),
            "_" => Some("_"),
            "~" => Some("~~"),
            "`" => Some("`"),
            _ => None,
        };
        if let Some(d) = delim {
            let wrapped = if d == "`" {
                wrap(ctx, code_fence)
            } else {
                wrap(ctx, |_| (d.to_string(), d.to_string()))
            };
            if wrapped.is_some() {
                return wrapped;
            }
        }
    }
    let typed = ctx.line_ending.normalize(typed);
    if typed.is_empty() && r.is_empty() {
        return None;
    }
    Some(Change {
        selection: Selection::caret(r.start + typed.len()),
        edit: Edit::new(r, typed),
    })
}

/// `Mod+Shift+1` / `2` / `3` and "Text" (level 0): the caret's line becomes
/// a heading of that level; the same level on a heading makes it a
/// paragraph again.
pub fn set_heading(ctx: &Ctx, level: u8) -> Option<Change> {
    let text = ctx.text;
    let at = ctx.selection.head;
    let level = level.min(6);
    if ctx.literal_at(at).is_some() || ctx.table_at(at).is_some() {
        return None;
    }
    if let Some(h) = ctx
        .outline
        .innermost(at, |k| matches!(k, Kind::Heading { setext: true, .. }))
    {
        return set_setext(ctx, h, level);
    }
    let ls = line_start(text, at);
    let cs = container_end(text, ls);
    let mut splice = Splice::new();
    match atx_at(text, cs) {
        Some((h0, h1, h2)) => {
            let current = (h1 - h0) as u8;
            if level == current || level == 0 {
                splice.delete(h0..h2);
                if let Some(closing) = closing_sequence(text, h2) {
                    splice.delete(closing);
                }
            } else {
                splice.replace(h0..h1, "#".repeat(level as usize));
            }
        }
        // "Text" on a list item: its marker goes.
        None if level == 0 => {
            let quotes = after_quotes(text, ls, 64);
            let ws_end = quotes + leading_ws(text, quotes);
            let marker = marker_at(text, ws_end).filter(|m| m.start == ws_end)?;
            splice.delete(quotes..marker.text);
        }
        None => splice.insert(cs, format!("{} ", "#".repeat(level as usize))),
    }
    splice.change(text, ctx.selection)
}

/// An ATX heading's optional closing `#`s (with the spaces before them),
/// on the line whose content starts at `content`.
fn closing_sequence(text: &str, content: usize) -> Option<Range<usize>> {
    let end = line_end(text, content);
    let line = &text[content..end];
    let trimmed = line.trim_end_matches([' ', '\t']);
    let hashes = trimmed.len() - trimmed.trim_end_matches('#').len();
    if hashes == 0 {
        return None;
    }
    let before = &trimmed[..trimmed.len() - hashes];
    if before.is_empty() {
        return Some(content..end);
    }
    if !before.ends_with([' ', '\t']) {
        return None;
    }
    let start = before.trim_end_matches([' ', '\t']).len();
    Some(content + start..end)
}

fn set_setext(ctx: &Ctx, h: usize, level: u8) -> Option<Change> {
    let text = ctx.text;
    let Kind::Heading { depth, .. } = ctx.outline.kind(h) else {
        return None;
    };
    let span = ctx.outline.range(h);
    let underline = last_line_start(text, &span);
    if underline == line_start(text, span.start) {
        return None;
    }
    let mut splice = Splice::new();
    // The underline and the line ending before it.
    let prev_end = line_end(text, underline - 1);
    splice.delete(prev_end..line_end(text, underline));
    if level != 0 && level != depth {
        let first = line_start(text, span.start);
        splice.insert(
            container_end(text, first),
            format!("{} ", "#".repeat(level as usize)),
        );
        // An ATX heading is one line: the content lines join with a space.
        let mut ls = first;
        while let Some(next) = crate::text::next_line_start(text, ls) {
            if next >= underline {
                break;
            }
            splice.replace(line_end(text, ls)..container_end(text, next), " ");
            ls = next;
        }
    }
    splice.change(text, ctx.selection)
}

/// The list kinds of `Mod+Shift+7` / `8` / `9`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum ListKind {
    Numbered,
    Bulleted,
    Task,
}

/// `Mod+Shift+7` / `8` / `9`: every non-blank line of the selection becomes
/// an item of that kind; when all of them already are, the markers go.
pub fn toggle_list(ctx: &Ctx, kind: ListKind) -> Option<Change> {
    let text = ctx.text;
    struct Line {
        quotes: usize,
        ws_end: usize,
        marker: Option<crate::lex::Marker>,
        kind: Option<ListKind>,
    }
    let mut lines = Vec::new();
    for ls in line_starts(text, ctx.selection.range()) {
        let quotes = after_quotes(text, ls, 64);
        // The caret's own empty line becomes an empty item.
        if is_blank_line(text, quotes) && !ctx.selection.is_empty() {
            continue;
        }
        let ws_end = quotes + leading_ws(text, quotes);
        if ctx.literal_at(ws_end).is_some() || ctx.table_at(ws_end).is_some() {
            continue;
        }
        let marker = marker_at(text, ws_end).filter(|m| m.start == ws_end);
        let line_kind = marker.map(|m| match (m.task, m.kind) {
            (Some(_), _) => ListKind::Task,
            (None, crate::lex::MarkerKind::Ordered { .. }) => ListKind::Numbered,
            (None, crate::lex::MarkerKind::Bullet(_)) => ListKind::Bulleted,
        });
        lines.push(Line {
            quotes,
            ws_end,
            marker,
            kind: line_kind,
        });
    }
    if lines.is_empty() {
        return None;
    }
    let mut splice = Splice::new();
    if lines.iter().all(|l| l.kind == Some(kind)) {
        for l in &lines {
            if let Some(m) = l.marker {
                splice.delete(l.quotes..m.text);
            }
        }
        return splice.change(text, ctx.selection);
    }
    // Numbers count per indentation, from 1.
    let mut counters: Vec<(usize, u64)> = Vec::new();
    for l in &lines {
        let indent = l.ws_end - l.quotes;
        while counters.last().is_some_and(|c| c.0 > indent) {
            counters.pop();
        }
        let number = match counters.last_mut() {
            Some(c) if c.0 == indent => {
                c.1 += 1;
                c.1
            }
            _ => {
                counters.push((indent, 1));
                1
            }
        };
        let new = match kind {
            ListKind::Numbered => format!("{number}. "),
            ListKind::Bulleted => "- ".to_string(),
            ListKind::Task => "- [ ] ".to_string(),
        };
        match l.marker {
            Some(m) => {
                // A task line made a task again keeps its box as it is.
                if l.kind == Some(kind) {
                    continue;
                }
                splice.replace(m.start..m.text, new);
            }
            None => splice.insert(l.ws_end, new),
        }
    }
    splice.change(text, ctx.selection)
}

/// "Quote": every line of the selection gets `> `, or loses its first `>`
/// when all of them have one.
pub fn toggle_quote(ctx: &Ctx) -> Option<Change> {
    let text = ctx.text;
    let lines = line_starts(text, ctx.selection.range());
    let quoted = |ls: usize| after_quotes(text, ls, 1) > ls;
    let all_quoted = lines
        .iter()
        .all(|&ls| quoted(ls) || (is_blank_line(text, ls) && !ctx.selection.is_empty()));
    let mut splice = Splice::new();
    for &ls in &lines {
        if all_quoted {
            if quoted(ls) {
                splice.delete(ls..after_quotes(text, ls, 1));
            }
        } else if is_blank_line(text, ls) && !ctx.selection.is_empty() {
            splice.insert(ls, ">");
        } else {
            splice.insert(ls, "> ");
        }
    }
    splice.change(text, ctx.selection)
}

/// `Enter` (components-editor.md 5): a new paragraph; in a list item a new
/// item, or the end of the list on an empty item; in a blockquote `> `, or
/// out of the quote on an empty quote line; in code a newline with the
/// line's indentation; in a table a newline.
pub fn enter(ctx: &Ctx) -> Change {
    let text = ctx.text;
    let r = ctx.selection.range();
    let at = r.start;
    let le = ctx.le();
    let ls = line_start(text, at);
    let insert = |s: String| Change {
        selection: Selection::caret(at + s.len()),
        edit: Edit::new(r.clone(), s),
    };
    if let Some(lit) = ctx.literal_at(at) {
        // The line's indentation, up to the caret.
        let qd = ctx.outline.quote_depth(lit);
        let p = after_quotes(text, ls, qd);
        let ws_end = (p + leading_ws(text, p)).min(at.max(ls));
        let prefix = continuation_prefix(&text[ls..ws_end.max(ls)]);
        return insert(format!("{le}{prefix}"));
    }
    if ctx.table_at(at).is_some() {
        return insert(le.to_string());
    }
    let item = ctx
        .outline
        .innermost_on_line(text, at, |k| matches!(k, Kind::ListItem { .. }));
    let quote = ctx.outline.innermost(at, |k| k == Kind::Blockquote);
    let depth = |i: Option<usize>| i.map_or(0, |i| ctx.outline.spans[i].depth + 1);
    if item.is_some() && depth(item) > depth(quote) {
        if let Some(change) = enter_in_item(ctx, item.unwrap_or(0)) {
            return change;
        }
    } else if let Some(q) = quote {
        return enter_in_quote(ctx, q);
    }
    if is_blank_line(text, ls) {
        return insert(le.to_string());
    }
    insert(format!("{le}{le}"))
}

fn enter_in_item(ctx: &Ctx, item: usize) -> Option<Change> {
    let text = ctx.text;
    let le = ctx.le();
    let r = ctx.selection.range();
    let span = ctx.outline.range(item);
    let m = marker_at(text, span.start)?;
    let marker_line = line_start(text, m.start);
    let ls = line_start(text, r.start);
    let before = &text[marker_line..m.start];
    let empty = ls == marker_line
        && ctx.outline.children(item).next().is_none()
        && is_blank_line(text, m.text.min(line_end(text, ls)));
    if empty {
        let line = ls..line_end(text, ls);
        let parent_item = ctx.outline.spans[item]
            .parent
            .and_then(|list| ctx.outline.spans[list].parent)
            .filter(|&p| matches!(ctx.outline.kind(p), Kind::ListItem { .. }));
        let new_line = match parent_item.and_then(|p| marker_at(text, ctx.outline.range(p).start)) {
            // Nested: one level out, as a sibling of the parent item.
            Some(pm) => {
                let pl = line_start(text, pm.start);
                format!("{}{}", continuation_prefix(&text[pl..pm.start]), pm.next())
            }
            // Top level: the list ends, after a blank line so that what is
            // typed next is not part of the last item; the quote around
            // it, if any, stays.
            None => {
                let prefix = continuation_prefix(before);
                let kept = prefix.trim_end();
                if kept.is_empty() {
                    le.to_string()
                } else {
                    format!("{kept}{le}{kept} ")
                }
            }
        };
        let caret = line.start + new_line.len();
        return Some(Change {
            edit: Edit::new(line, new_line),
            selection: Selection::caret(caret),
        });
    }
    // The caret never splits the marker.
    let at = if ls == marker_line {
        r.start.max(m.text)
    } else {
        r.start
    };
    let end = r.end.max(at);
    let new = format!("{le}{}{}", continuation_prefix(before), m.next());
    Some(Change {
        selection: Selection::caret(at + new.len()),
        edit: Edit::new(at..end, new),
    })
}

fn enter_in_quote(ctx: &Ctx, quote: usize) -> Change {
    let text = ctx.text;
    let le = ctx.le();
    let r = ctx.selection.range();
    let ls = line_start(text, r.start);
    let ce = container_end(text, ls).min(r.start.max(ls));
    let prefix = &text[ls..ce];
    if is_blank_line(text, container_end(text, ls)) && ls == line_start(text, r.end) {
        // An empty quote line: out of the innermost quote.
        let outer = prefix.rfind('>').map_or("", |i| &prefix[..i]);
        let outer = continuation_prefix(outer);
        let kept = outer.trim_end().to_string();
        let new_line = if kept.is_empty() {
            le.to_string()
        } else {
            format!("{kept}{le}{kept} ")
        };
        let line = ls..line_end(text, ls);
        let caret = line.start + new_line.len();
        return Change {
            edit: Edit::new(line, new_line),
            selection: Selection::caret(caret),
        };
    }
    let mut cont = continuation_prefix(prefix);
    if !cont.contains('>') {
        // A lazy line: the prefix of the quote's first line.
        let first = line_start(text, ctx.outline.range(quote).start);
        cont = continuation_prefix(&text[first..container_end(text, first)]);
    }
    if cont.ends_with('>') {
        cont.push(' ');
    }
    let new = format!("{le}{cont}");
    Change {
        selection: Selection::caret(r.start + new.len()),
        edit: Edit::new(r, new),
    }
}

/// `Shift+Enter`: a line break in the same paragraph or item, written as a
/// trailing `\` and a newline; in code the same as `Enter`; in a table cell
/// `<br>`; nothing in a heading.
pub fn shift_enter(ctx: &Ctx) -> KeyResult {
    let text = ctx.text;
    let r = ctx.selection.range();
    if ctx.literal_at(r.start).is_some() {
        return KeyResult::Changed(enter(ctx));
    }
    if ctx.table_at(r.start).is_some() {
        return KeyResult::Changed(Change {
            selection: Selection::caret(r.start + 4),
            edit: Edit::new(r, "<br>"),
        });
    }
    if ctx
        .outline
        .innermost(r.start, |k| matches!(k, Kind::Heading { .. }))
        .is_some()
    {
        return KeyResult::Consumed;
    }
    let ls = line_start(text, r.start);
    let prefix = continuation_prefix(&text[ls..container_end(text, ls).min(r.start.max(ls))]);
    let new = format!("\\{}{prefix}", ctx.le());
    KeyResult::Changed(Change {
        selection: Selection::caret(r.start + new.len()),
        edit: Edit::new(r, new),
    })
}

/// `Tab` (`outdent` false) and `Shift+Tab`: in a list item, indent or
/// outdent the item and its children by the parent item's content offset;
/// in a code block, 4 spaces at the start of each selected line; elsewhere
/// the key passes on to the focus order.
pub fn indent(ctx: &Ctx, outdent: bool) -> KeyResult {
    let r = ctx.selection.range();
    if let Some(code) = ctx
        .outline
        .innermost(r.start, |k| matches!(k, Kind::Code { .. }))
    {
        return indent_code(ctx, code, outdent);
    }
    match ctx
        .outline
        .innermost_on_line(ctx.text, r.start, |k| matches!(k, Kind::ListItem { .. }))
    {
        Some(item) => match indent_items(ctx, item, outdent) {
            Some(change) => KeyResult::Changed(change),
            None => KeyResult::Consumed,
        },
        None => KeyResult::Pass,
    }
}

fn indent_code(ctx: &Ctx, code: usize, outdent: bool) -> KeyResult {
    let text = ctx.text;
    let r = ctx.selection.range();
    let span = ctx.outline.range(code);
    let fenced = matches!(ctx.outline.kind(code), Kind::Code { fenced: true });
    let qd = ctx.outline.quote_depth(code);
    let first = line_start(text, span.start);
    let last = last_line_start(text, &span);
    let base = {
        let p = after_quotes(text, first, qd);
        leading_ws(text, p)
    };
    let mut splice = Splice::new();
    for ls in line_starts(text, r.clone()) {
        if ls < first || ls > last || (fenced && (ls == first || ls == last)) {
            continue;
        }
        let p = after_quotes(text, ls, qd);
        if is_blank_line(text, p) {
            continue;
        }
        if outdent {
            let ws = &text.as_bytes()[p..p + leading_ws(text, p)];
            let floor = if fenced { base } else { base.min(ws.len()) };
            if ws.len() <= floor {
                continue;
            }
            let removable = ws[floor..]
                .iter()
                .take(4)
                .take_while(|&&c| c == b' ')
                .count();
            let n = if removable == 0 && ws[floor] == b'\t' {
                1
            } else {
                removable
            };
            splice.delete(p + floor..p + floor + n);
        } else {
            splice.insert(p, "    ");
        }
    }
    match splice.change(text, ctx.selection) {
        Some(c) => KeyResult::Changed(c),
        None => KeyResult::Consumed,
    }
}

fn indent_items(ctx: &Ctx, item: usize, outdent: bool) -> Option<Change> {
    let text = ctx.text;
    let outline = ctx.outline;
    let r = ctx.selection.range();
    let list = outline.spans[item].parent?;
    let siblings: Vec<usize> = outline.children(list).collect();
    let first_pos = siblings.iter().position(|&s| s == item)?;
    let chosen: Vec<usize> = siblings[first_pos..]
        .iter()
        .copied()
        .take_while(|&s| s == item || outline.range(s).start <= r.end)
        .collect();
    let qd = outline.quote_depth(list);
    let col = |at: usize| {
        let ls = line_start(text, at);
        at - after_quotes(text, ls, qd)
    };
    let m = marker_at(text, outline.range(item).start)?;
    let amount = if outdent {
        let parent = outline.spans[list]
            .parent
            .filter(|&p| matches!(outline.kind(p), Kind::ListItem { .. }))?;
        let pm = marker_at(text, outline.range(parent).start)?;
        col(m.start).checked_sub(col(pm.start))?
    } else {
        let prev = *siblings.get(first_pos.checked_sub(1)?)?;
        marker_at(text, outline.range(prev).start)?.width()
    };
    if amount == 0 {
        return None;
    }
    let start = outline.range(chosen[0]).start;
    let end = chosen
        .iter()
        .map(|&c| outline.range(c).end)
        .max()
        .unwrap_or(start);
    let mut splice = Splice::new();
    for ls in line_starts(text, start..end) {
        let p = after_quotes(text, ls, qd);
        if is_blank_line(text, p) {
            continue;
        }
        if outdent {
            let n = text.as_bytes()[p..line_end(text, ls)]
                .iter()
                .take(amount)
                .take_while(|&&c| c == b' ')
                .count();
            splice.delete(p..p + n);
        } else {
            splice.insert(p, " ".repeat(amount));
        }
    }
    splice.change(text, ctx.selection)
}

/// A task box click or `Space` on it: flips the one character between the
/// brackets of the item holding `at`.
pub fn toggle_task(
    text: &str,
    outline: &Outline,
    at: usize,
    selection: Selection,
) -> Option<Change> {
    let item = outline.innermost(at, |k| matches!(k, Kind::ListItem { checked: Some(_) }))?;
    let m = marker_at(text, outline.range(item).start)?;
    let (bracket, checked) = m.task?;
    Some(Change {
        edit: Edit::new(bracket + 1..bracket + 2, if checked { " " } else { "x" }),
        selection,
    })
}

/// Checks an address typed or pasted into the link popover: web and e-mail
/// addresses and `#slug` are kept, a bare host or `www.` gets `https://`, a
/// bare e-mail address gets `mailto:`; anything else is refused.
pub fn normalize_url(input: &str) -> Option<String> {
    let s = input.trim();
    if s.is_empty() || s.chars().any(char::is_whitespace) {
        return None;
    }
    if let Some(slug) = s.strip_prefix('#') {
        return (!slug.is_empty()).then(|| s.to_string());
    }
    if let Some(colon) = s.find(':') {
        let scheme = &s[..colon];
        let is_scheme = scheme
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_alphabetic())
            && scheme
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'));
        let port = s[colon + 1..].starts_with(|c: char| c.is_ascii_digit());
        if is_scheme && !port {
            let lower = scheme.to_ascii_lowercase();
            return match lower.as_str() {
                "http" | "https" => s[colon + 1..].starts_with("//").then(|| s.to_string()),
                "mailto" => (s.len() > colon + 1).then(|| s.to_string()),
                _ => None,
            };
        }
    }
    let host = s.split(['/', '?', '#']).next().unwrap_or("");
    if host.contains('@') && !s.contains('/') {
        return Some(format!("mailto:{s}"));
    }
    let host_name = host.rsplit('@').next().unwrap_or(host);
    let host_name = host_name.split(':').next().unwrap_or(host_name);
    if host_name.eq_ignore_ascii_case("localhost")
        || (host_name.contains('.') && !host_name.starts_with('.') && !host_name.ends_with('.'))
    {
        return Some(format!("https://{s}"));
    }
    None
}

/// The link popover's `Enter`: on an existing link, its destination
/// changes; with a selection, `[selection](url)`; with none,
/// `[label](url)` (the label defaults to the address).
pub fn set_link(ctx: &Ctx, url: &str, label: Option<&str>) -> Option<Change> {
    let text = ctx.text;
    let r = ctx.selection.range();
    if ctx.literal_at(r.start).is_some() {
        return None;
    }
    let url = escape_destination(url);
    if let Some(link) = ctx.outline.innermost_over(r.clone(), |k| k == Kind::Link)
        && let Some(dest) = link_destination(ctx, link)
    {
        let mut splice = Splice::new();
        splice.replace(dest, url);
        return splice.change(text, ctx.selection);
    }
    if r.is_empty() {
        let label = escape_label(label.filter(|l| !l.trim().is_empty()).unwrap_or(&url));
        let new = format!("[{label}]({url})");
        return Some(Change {
            selection: Selection::caret(r.start + new.len()),
            edit: Edit::new(r, new),
        });
    }
    let mut splice = Splice::new();
    splice.insert(r.start, "[");
    splice.insert(r.end, format!("]({url})"));
    let caret = splice.map(r.end);
    let edit = splice.edit(text)?;
    Some(Change {
        edit,
        selection: Selection::caret(caret),
    })
}

/// "Remove link": the link's text stays, its brackets and destination go.
pub fn remove_link(ctx: &Ctx) -> Option<Change> {
    let r = ctx.selection.range();
    let link = ctx.outline.innermost_over(r, |k| k == Kind::Link)?;
    let span = ctx.outline.range(link);
    let children: Vec<usize> = ctx.outline.children(link).collect();
    let mut splice = Splice::new();
    match (children.first(), children.last()) {
        (Some(&f), Some(&l)) => {
            let (cs, ce) = (ctx.outline.range(f).start, ctx.outline.range(l).end);
            splice.delete(span.start..cs);
            splice.delete(ce..span.end);
        }
        _ => splice.delete(span),
    }
    splice.change(ctx.text, ctx.selection)
}

/// The destination's bytes of an inline link `[text](dest "title")`.
fn link_destination(ctx: &Ctx, link: usize) -> Option<Range<usize>> {
    let text = ctx.text;
    let span = ctx.outline.range(link);
    let children_end = ctx
        .outline
        .children(link)
        .map(|c| ctx.outline.range(c).end)
        .max()
        .unwrap_or(span.start + 1);
    let rest = &text[children_end..span.end];
    let open = rest.find("](")? + 2;
    let after = &rest[open..];
    let after_ws = after.len() - after.trim_start().len();
    let dest_src = &after[after_ws..];
    let len = if dest_src.starts_with('<') {
        dest_src.find('>')? + 1
    } else {
        dest_src
            .find(|c: char| c.is_whitespace() || c == ')')
            .unwrap_or(dest_src.len())
    };
    let start = children_end + open + after_ws;
    Some(start..start + len)
}

fn escape_destination(url: &str) -> String {
    let mut out = String::with_capacity(url.len());
    for c in url.chars() {
        match c {
            ' ' => out.push_str("%20"),
            '(' => out.push_str("%28"),
            ')' => out.push_str("%29"),
            '<' => out.push_str("%3C"),
            '>' => out.push_str("%3E"),
            '\\' => out.push_str("%5C"),
            '`' => out.push_str("%60"),
            c => out.push(c),
        }
    }
    out
}

fn escape_label(label: &str) -> String {
    let mut out = String::with_capacity(label.len());
    for c in label.chars() {
        if matches!(c, '[' | ']' | '\\') {
            out.push('\\');
        }
        if c == '\n' || c == '\r' {
            out.push(' ');
        } else {
            out.push(c);
        }
    }
    out
}

#[cfg(test)]
mod tests;
