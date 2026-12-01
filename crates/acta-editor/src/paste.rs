//! Paste (components-editor.md 5, Paste), after files and images, which the
//! UI attaches before asking for text: plain text as is, a URL over a
//! selection as a link, HTML converted to Markdown unless it is all code.

use crate::commands::{Ctx, normalize_url, set_link};
use crate::html::{Converted, html_to_markdown};
use crate::outline::Kind;
use crate::text::{Change, Edit, Selection};

/// What the clipboard holds as text.
#[derive(Clone, Copy, Debug, Default)]
pub struct Clipboard<'a> {
    pub plain: Option<&'a str>,
    pub html: Option<&'a str>,
}

/// A paste: the change, if any, and whether images in the HTML were left
/// out (the UI then shows `md.paste_images_dropped` once).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct PasteOutcome {
    pub change: Option<Change>,
    pub images_dropped: bool,
}

/// Pastes `clip` over the selection. `plain_only` is `Mod+Shift+V`.
pub fn paste(ctx: &Ctx, clip: Clipboard, plain_only: bool) -> PasteOutcome {
    let r = ctx.selection.range();
    let plain = clip.plain.unwrap_or("");
    let in_code = ctx
        .outline
        .innermost(r.start, |k| {
            matches!(k, Kind::Code { .. } | Kind::Math | Kind::FrontMatter)
        })
        .is_some()
        || ctx
            .outline
            .innermost(r.start, |k| k == Kind::InlineCode)
            .is_some_and(|i| {
                let s = ctx.outline.range(i);
                s.start < r.start && r.start < s.end
            });
    let in_table = ctx
        .outline
        .innermost(r.start, |k| k == Kind::Table)
        .is_some();
    if in_table {
        // In a table's source every newline would end the row.
        let flat: String = plain
            .split(['\r', '\n'])
            .filter(|l| !l.is_empty())
            .collect::<Vec<_>>()
            .join(" ");
        return insert(ctx, &flat, false);
    }
    if in_code || plain_only {
        return insert(ctx, plain, false);
    }
    // A URL alone over a selection: a link.
    if !r.is_empty() {
        let candidate = plain.trim();
        let web = ["http://", "https://", "mailto:"].iter().any(|p| {
            candidate.len() > p.len()
                && candidate
                    .get(..p.len())
                    .is_some_and(|s| s.eq_ignore_ascii_case(p))
        });
        if web
            && let Some(url) = normalize_url(candidate)
            && let Some(change) = set_link(ctx, &url, None)
        {
            return PasteOutcome {
                change: Some(change),
                images_dropped: false,
            };
        }
    }
    if let Some(html) = clip.html
        && let Converted::Markdown {
            text,
            images_dropped,
        } = html_to_markdown(html)
    {
        return insert(ctx, &text, images_dropped);
    }
    insert(ctx, plain, false)
}

fn insert(ctx: &Ctx, text: &str, images_dropped: bool) -> PasteOutcome {
    let r = ctx.selection.range();
    let text = ctx.line_ending.normalize(text);
    if text.is_empty() && r.is_empty() {
        return PasteOutcome {
            change: None,
            images_dropped,
        };
    }
    PasteOutcome {
        change: Some(Change {
            selection: Selection::caret(r.start + text.len()),
            edit: Edit::new(r, text),
        }),
        images_dropped,
    }
}
