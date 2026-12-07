//! The platform's input methods (components-editor.md 5, Caret and
//! composition): IME composition (Japanese, Chinese, Korean), dead keys
//! and macOS press-and-hold go through GPUI's input handler. The text they
//! see is the active block's (offsets in UTF-16 from its start): a long
//! text is never converted whole. A composition is drawn inline and kept
//! out of the draft until the input method commits it, then written as
//! one undo step.

use std::ops::Range;

use acta_editor::Selection;
use acta_editor::text::floor_boundary;
use acta_editor::view::{from_utf16, to_utf16};
use gpui_kit::{
    Bounds, Context, EntityInputHandler, Pixels, Point, UTF16Selection, Window, point, size,
};

use super::{Composition, MdEditor, now_ms};
use crate::zoom::px;

impl MdEditor {
    /// The text the input method sees: the active block's lines (from the
    /// start of the selection's first line to the end of its last), with
    /// the composition spliced in; and where it starts in the draft.
    pub(super) fn ime_doc(&self) -> (usize, String) {
        let text = self.draft.text();
        let sel = self.draft.selection().range();
        let anchor = self.ime.as_ref().map_or(sel.start, |c| c.at);
        // An edit since the last frame moved the blocks.
        self.sync_view();
        let view = self.view.borrow();
        let block = view
            .list
            .iter()
            .find(|b| b.range.start <= anchor && anchor <= b.range.end)
            .map(|b| b.range.clone());
        let Range { start, end } = ime_span(text, sel, anchor, block);
        let mut doc = text[start..end].to_string();
        if let Some(c) = &self.ime {
            doc.insert_str(c.at - start, &c.text);
        }
        (start, doc)
    }

    /// A source offset of the draft from a UTF-16 offset of the input
    /// method's text (no composition in it).
    fn source_of(&self, at16: usize) -> usize {
        let (start, doc) = self.ime_doc();
        start + from_utf16(&doc, at16)
    }

    fn utf16_of(&self, at: usize) -> usize {
        let (start, doc) = self.ime_doc();
        let at = at.clamp(start, start + doc.len()) - start;
        to_utf16(&doc, at)
    }
}

/// The span of the text the input method sees: the block holding `anchor`
/// (else its line), widened to the selection; always on character
/// boundaries, whatever `block` says (a list built before an edit).
fn ime_span(
    text: &str,
    sel: Range<usize>,
    anchor: usize,
    block: Option<Range<usize>>,
) -> Range<usize> {
    let anchor = anchor.min(text.len());
    let start = block
        .as_ref()
        .map_or(acta_editor::text::line_start(text, anchor), |r| r.start)
        .min(sel.start)
        .min(anchor);
    let end = block
        .map_or(acta_editor::text::line_end(text, anchor), |r| r.end)
        .max(sel.end)
        .max(anchor)
        .min(text.len());
    let start = floor_boundary(text, start.min(text.len()));
    let end = floor_boundary(text, end).max(start);
    start..end
}

impl EntityInputHandler for MdEditor {
    fn text_for_range(
        &mut self,
        range: Range<usize>,
        adjusted: &mut Option<Range<usize>>,
        _: &mut Window,
        _: &mut Context<Self>,
    ) -> Option<String> {
        let (_, doc) = self.ime_doc();
        let a = from_utf16(&doc, range.start);
        let z = from_utf16(&doc, range.end).max(a);
        *adjusted = Some(to_utf16(&doc, a)..to_utf16(&doc, z));
        Some(doc[a..z].to_string())
    }

    fn selected_text_range(
        &mut self,
        _: bool,
        _: &mut Window,
        _: &mut Context<Self>,
    ) -> Option<UTF16Selection> {
        let (start, doc) = self.ime_doc();
        if let Some(c) = &self.ime {
            let at = c.at - start;
            let sel = c.selected.clone().unwrap_or(c.text.len()..c.text.len());
            return Some(UTF16Selection {
                range: to_utf16(&doc, at + sel.start)..to_utf16(&doc, at + sel.end),
                reversed: false,
            });
        }
        let sel = self.draft.selection();
        let r = sel.range();
        let clamp = |at: usize| at.clamp(start, start + doc.len()) - start;
        Some(UTF16Selection {
            range: to_utf16(&doc, clamp(r.start))..to_utf16(&doc, clamp(r.end)),
            reversed: sel.head < sel.anchor,
        })
    }

    fn marked_text_range(&self, _: &mut Window, _: &mut Context<Self>) -> Option<Range<usize>> {
        let c = self.ime.as_ref()?;
        let (start, doc) = self.ime_doc();
        let at = c.at - start;
        Some(to_utf16(&doc, at)..to_utf16(&doc, at + c.text.len()))
    }

    fn unmark_text(&mut self, _: &mut Window, cx: &mut Context<Self>) {
        self.commit_composition(cx);
    }

    fn replace_text_in_range(
        &mut self,
        range: Option<Range<usize>>,
        text: &str,
        _: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let started = super::timing().then(std::time::Instant::now);
        if let Some(c) = self.ime.take() {
            // The input method commits: its text replaces the composition,
            // one undo step with what the composition replaced.
            self.draft.compose_commit(c.at, text, now_ms());
            self.after_edit(cx);
        } else {
            if let Some(r) = range {
                let a = self.source_of(r.start);
                let z = self.source_of(r.end);
                self.draft.set_selection(Selection::new(a.min(z), a.max(z)));
            }
            self.type_text(text, cx);
        }
        cx.notify();
        if let Some(t) = started {
            super::timing_line(format_args!(
                "md-editor: key {:.3} ms ({} bytes)",
                t.elapsed().as_secs_f64() * 1000.,
                self.draft.text().len()
            ));
        }
    }

    fn replace_and_mark_text_in_range(
        &mut self,
        range: Option<Range<usize>>,
        new_text: &str,
        new_selected: Option<Range<usize>>,
        _: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if self.ime.is_none() {
            // A composition starts: what it replaces goes first (a
            // selection, or the character a press-and-hold accents), in
            // the undo step its commit closes.
            if let Some(r) = range {
                let a = self.source_of(r.start);
                let z = self.source_of(r.end);
                self.draft.set_selection(Selection::new(a.min(z), a.max(z)));
            }
            let before = self.draft.generation();
            let at = self.draft.compose_start(now_ms());
            if self.draft.generation() != before {
                self.after_edit(cx);
            }
            self.ime = Some(Composition {
                at,
                ..Composition::default()
            });
        }
        if let Some(c) = &mut self.ime {
            c.text = new_text.to_string();
            c.selected =
                new_selected.map(|s| from_utf16(new_text, s.start)..from_utf16(new_text, s.end));
        }
        if new_text.is_empty() {
            self.ime = None;
        }
        self.touch(cx);
        cx.notify();
    }

    fn bounds_for_range(
        &mut self,
        range: Range<usize>,
        _: Bounds<Pixels>,
        _: &mut Window,
        _: &mut Context<Self>,
    ) -> Option<Bounds<Pixels>> {
        // The candidate window sits under the caret, or under the start of
        // the range asked for.
        let view = self.view.borrow();
        let (p, h) = view.frame.caret?;
        let _ = range;
        Some(Bounds::new(p, size(px(2.), h)))
    }

    fn character_index_for_point(
        &mut self,
        at: Point<Pixels>,
        _: &mut Window,
        _: &mut Context<Self>,
    ) -> Option<usize> {
        let off = self.offset_at(point(at.x, at.y))?;
        Some(self.utf16_of(off))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_input_method_span_never_cuts_a_character() {
        // `xéé`, `a` typed after the x, the input method asks before the
        // next frame: the list still holds the block as it was (0..5).
        let text = "xa\u{e9}\u{e9}";
        let span = ime_span(text, 2..2, 2, Some(0..5));
        assert_eq!(span, 0..4);
        assert!(text.get(span).is_some());
        // A block past the end of a text that got shorter.
        let span = ime_span("x\u{e9}", 3..3, 3, Some(0..9));
        assert_eq!(span, 0..3);
        // No block: the caret's line.
        assert_eq!(ime_span("one\ntwo", 5..5, 5, None), 4..7);
    }
}
