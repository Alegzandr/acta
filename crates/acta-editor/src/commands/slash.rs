//! What the slash menu writes (components-editor.md 5, Slash menu). Its
//! formats are the commands of their keys; the blocks here are its own.

use super::{Ctx, ListKind};
use crate::outline::Kind;
use crate::text::{Change, Edit, Selection, is_blank_line, line_end, line_start, next_line_start};

/// An item of the slash menu.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SlashItem {
    /// 0 is "Text".
    Heading(u8),
    List(ListKind),
    Quote,
    Code,
    /// The text of the header cells.
    Table(String),
    Divider,
}

/// Whether a `/` just typed before the caret opens the menu: at the start
/// of a line or after whitespace, outside code.
pub fn slash_opens(ctx: &Ctx) -> bool {
    let at = ctx.selection.head;
    let Some(slash) = at.checked_sub(1).filter(|_| ctx.selection.is_empty()) else {
        return false;
    };
    if !ctx.text[..at].ends_with('/') {
        return false;
    }
    let before = ctx.text[..slash].chars().next_back();
    before.is_none_or(char::is_whitespace)
        && ctx.literal_at(slash).is_none()
        && ctx
            .outline
            .innermost(slash, |k| matches!(k, Kind::InlineCode | Kind::InlineMath))
            .is_none()
}

/// The letters typed after the `/` at `slash`, up to the caret, or `None`
/// once they are plain text: a second `/`, a `.`, a `\` or a space.
pub fn slash_query(text: &str, slash: usize, selection: Selection) -> Option<&str> {
    if !selection.is_empty() {
        return None;
    }
    let typed = text.get(slash..selection.head)?.strip_prefix('/')?;
    let plain = |c: char| matches!(c, '/' | '.' | '\\') || c.is_whitespace();
    (!typed.contains(plain)).then_some(typed)
}

/// Inserts a code block, a table or a divider: on the caret's line when it
/// is empty, else after the top-level block around it, a blank line on each
/// side.
pub(crate) fn insert_block(ctx: &Ctx, item: &SlashItem) -> Option<Change> {
    let text = ctx.text;
    let le = ctx.le();
    // The block, and the selection in it.
    let (block, selected) = match item {
        SlashItem::Code => {
            let at = 3 + le.len();
            (format!("```{le}{le}```"), at..at)
        }
        SlashItem::Table(header) => {
            // A `|` of a translation would open a cell.
            let header = header.replace('|', "");
            let row = format!("|{}", format!(" {header} |").repeat(3));
            let rule = format!("|{}", " --- |".repeat(3));
            let empty = format!("|{}", "  |".repeat(3));
            let table = [row, rule, empty.clone(), empty].join(le);
            (table, 2..2 + header.len())
        }
        SlashItem::Divider => {
            let block = format!("---{le}{le}");
            let at = block.len();
            (block, at..at)
        }
        SlashItem::Heading(_) | SlashItem::List(_) | SlashItem::Quote => return None,
    };
    let at = ctx.selection.head;
    let (ls, end) = (line_start(text, at), line_end(text, at));
    let blank = is_blank_line(text, ls);
    let around = ctx.outline.children(0).map(|i| ctx.outline.range(i));
    let around = around
        .map(|r| {
            let last = text[..r.end].trim_end_matches(['\n', '\r']).len();
            r.start..line_end(text, last.max(r.start))
        })
        .filter(|r| r.start <= end && ls <= r.end)
        // A blank line at a block's edge is not in it.
        .find(|r| !blank || (r.start < ls && end < r.end));
    let (range, before) = match around {
        Some(block) => (block.end..block.end, format!("{le}{le}")),
        None if !blank => (end..end, format!("{le}{le}")),
        None => {
            let under = ls > 0 && !is_blank_line(text, line_start(text, ls - 1));
            (ls..end, if under { le.into() } else { String::new() })
        }
    };
    let over = next_line_start(text, range.end).is_some_and(|next| !is_blank_line(text, next));
    let after = if over { le } else { "" };
    let start = range.start + before.len();
    Some(Change {
        edit: Edit::new(range, format!("{before}{block}{after}")),
        selection: Selection::new(start + selected.start, start + selected.end),
    })
}
