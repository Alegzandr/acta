//! Selecting the transcript's text (docs/design/components-transcripts.md
//! 5, Selection and copy): the speakers and the words, never the times, by
//! characters, words or rows, with the file viewer's selection. A place is
//! a row and a byte of [`Row::text`]. Read-only: there is no caret.

use std::cell::RefCell;
use std::collections::BTreeMap;
use std::rc::Rc;

use gpui::{
    AnyElement, Bounds, ClipboardItem, Context, IntoElement as _, MouseDownEvent, ParentElement,
    Pixels, Point, StatefulInteractiveElement as _, Styled as _, Task, TextLayout, Window,
    anchored, deferred, point,
};

use super::TranscriptPage;
use crate::file_viewer::select::{
    AUTOSCROLL, Selection, Unit, floor, follow_pointer, speed, word_at,
};
use crate::i18n::{Key, KeyName, text};
use crate::menu;
use crate::settings;
use crate::theme::Tokens;
use crate::transcripts_model as model;
use crate::ui;
use crate::viewer_text::Pos;
use crate::zoom::px;

/// A row as last drawn: what is under the pointer is read from it.
pub(super) struct DrawnRow {
    pub bounds: Bounds<Pixels>,
    pub speaker: Option<TextLayout>,
    pub words: TextLayout,
}

/// The rows drawn in the last frame, by their place in the text.
pub(super) type Drawn = Rc<RefCell<BTreeMap<usize, DrawnRow>>>;

/// A press being dragged.
pub(super) struct Drag {
    at: Point<Pixels>,
    _scroll: Task<()>,
}

/// The byte of `layout`'s text nearest to `at`, on the line `at` is level
/// with.
fn closest(layout: &TextLayout, at: Point<Pixels>) -> usize {
    let zero = gpui::px(0.);
    let bounds = layout.bounds();
    let Some(line) = layout.line_layouts().into_iter().next() else {
        return 0;
    };
    let last = (bounds.size.height - gpui::px(1.)).max(zero);
    let at = point(
        (at.x - bounds.left()).max(zero),
        (at.y - bounds.top()).clamp(zero, last),
    );
    match line.closest_index_for_position(at, layout.line_height()) {
        Ok(i) | Err(i) => i,
    }
}

impl TranscriptPage {
    /// The place in the text under `at` (window coordinates), the nearest
    /// one drawn outside it. In the time column, the row's first word.
    pub(super) fn place_at(&self, at: Point<Pixels>) -> Option<Pos> {
        let drawn = self.drawn.borrow();
        let (line, on) = drawn
            .iter()
            .find(|(_, row)| at.y < row.bounds.bottom())
            .or(drawn.iter().next_back())
            .map(|(line, row)| (*line, row))?;
        let row = self.rows.get(line)?;
        let words = row.words_at();
        let col = if at.y >= on.bounds.bottom() {
            row.len()
        } else if at.y < on.bounds.top() {
            0
        } else if let Some(speaker) = &on.speaker
            && (speaker.bounds().left()..on.words.bounds().left()).contains(&at.x)
        {
            let name = row.shown_speaker().unwrap_or_default();
            floor(name, closest(speaker, at))
        } else {
            words + floor(&row.words, closest(&on.words, at))
        };
        Some(Pos { line, col })
    }

    /// What `unit` takes around `pos`: a double click a word, a triple
    /// click the row's words.
    fn unit_at(&self, pos: Pos, unit: Unit) -> (Pos, Pos) {
        let Some(row) = self.rows.get(pos.line) else {
            return (pos, pos);
        };
        let (from, to) = match unit {
            Unit::Char => (pos.col, pos.col),
            Unit::Word => {
                let (start, part) = row.part_at(pos.col);
                let word = word_at(part, pos.col - start);
                (start + word.start, start + word.end)
            }
            Unit::Line => (row.words_at(), row.len()),
        };
        let at = |col| Pos {
            line: pos.line,
            col,
        };
        (at(from), at(to))
    }

    /// A press in the text.
    pub(super) fn press(
        &mut self,
        event: &MouseDownEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        window.focus(&self.focus, cx);
        let Some(pos) = self.place_at(event.position) else {
            return;
        };
        match &mut self.selection {
            Some(s) if event.modifiers.shift => s.extend_to(pos),
            _ => {
                let unit = match event.click_count {
                    0 | 1 => Unit::Char,
                    2 => Unit::Word,
                    _ => Unit::Line,
                };
                self.selection = Some(Selection::of(self.unit_at(pos, unit), unit));
            }
        }
        let scroll = cx.spawn(async move |page, cx| {
            loop {
                cx.background_executor().timer(AUTOSCROLL).await;
                if !page
                    .update(cx, |page, cx| page.autoscroll(cx))
                    .unwrap_or(false)
                {
                    break;
                }
            }
        });
        self.drag = Some(Drag {
            at: event.position,
            _scroll: scroll,
        });
        cx.notify();
    }

    /// The selection reaches what is under the pointer now.
    fn follow_drag(&mut self, cx: &mut Context<Self>) {
        let (Some(drag), Some(selection)) = (&self.drag, self.selection) else {
            return;
        };
        let Some(pos) = self.place_at(drag.at) else {
            return;
        };
        let mut moved = selection;
        moved.drag_to(self.unit_at(pos, selection.unit));
        if moved != selection {
            self.selection = Some(moved);
            cx.notify();
        }
    }

    /// One step of the scroll of a drag held past the text's top or bottom
    /// edge, faster the farther out; false once the drag is over.
    fn autoscroll(&mut self, cx: &mut Context<Self>) -> bool {
        let Some(drag) = &self.drag else {
            return false;
        };
        let view = self.list.viewport_bounds();
        let y = drag.at.y;
        let step = if y < view.top() {
            -speed(f32::from(view.top() - y))
        } else if y > view.bottom() {
            speed(f32::from(y - view.bottom()))
        } else {
            return true;
        };
        self.list.scroll_by(gpui::px(step));
        self.follow_drag(cx);
        cx.notify();
        true
    }

    fn release(&mut self, cx: &mut Context<Self>) {
        if self.drag.take().is_some() {
            cx.notify();
        }
    }

    /// The pointer followed over the whole window while a press is held.
    pub(super) fn drag_listener(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        self.drag.as_ref()?;
        Some(follow_pointer(
            cx.entity().downgrade(),
            |page: &mut Self, at, _, cx| {
                if let Some(drag) = &mut page.drag {
                    drag.at = at;
                }
                page.follow_drag(cx);
            },
            |page, cx| page.release(cx),
        ))
    }

    pub(super) fn has_selection(&self) -> bool {
        self.selection.is_some_and(|s| !s.is_empty())
    }

    /// `Mod+A`: the whole transcript.
    pub(super) fn select_all(&mut self, cx: &mut Context<Self>) {
        let Some(last) = self.rows.last() else { return };
        let mut all = Selection::at(Pos::default());
        all.extend_to(Pos {
            line: self.rows.len() - 1,
            col: last.len(),
        });
        self.selection = Some(all);
        cx.notify();
    }

    /// `Mod+C`, "Copy": the selection as plain text; false when nothing is
    /// selected.
    pub(super) fn copy_selection(&mut self, cx: &mut Context<Self>) -> bool {
        let Some(selection) = self.selection.filter(|s| !s.is_empty()) else {
            return false;
        };
        let (from, to) = selection.range();
        let copied = model::copied(&self.rows, from, to);
        if !copied.is_empty() {
            cx.write_to_clipboard(ClipboardItem::new_string(copied));
        }
        true
    }

    // ---- the text's context menu ----

    pub(super) fn open_text_menu(
        &mut self,
        at: Point<Pixels>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        window.focus(&self.focus, cx);
        self.menu = None;
        self.text_menu = Some(at);
        cx.notify();
    }

    /// A key while the text's menu is open: all of them are its own.
    pub(super) fn text_menu_key(&mut self, key: &str, cx: &mut Context<Self>) {
        match key {
            "enter" | "space" => {
                self.text_menu = None;
                self.copy_selection(cx);
            }
            "escape" => self.text_menu = None,
            _ => {}
        }
    }

    /// "Copy", at the pointer.
    pub(super) fn render_text_menu(
        &self,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        let at = self.text_menu?;
        let locale = settings::locale(cx);
        let mac = cfg!(target_os = "macos");
        let keys = ui::kbd_menu(&[KeyName::Mod.label(locale, mac), "C"], t).into_any_element();
        let label = text(locale, Key::MdCopy);
        let item = if self.has_selection() {
            menu::item("transcript-copy", None, label, Some(keys), true, t).on_click(cx.listener(
                |page, _, _, cx| {
                    page.text_menu = None;
                    page.copy_selection(cx);
                    cx.notify();
                },
            ))
        } else {
            menu::disabled_item("transcript-copy", label, Some(keys), t)
        };
        let panel = menu::panel("transcript-text-menu", t)
            .on_mouse_down_out(cx.listener(|page, _, _, cx| {
                page.text_menu = None;
                cx.notify();
            }))
            .child(item);
        Some(
            deferred(
                anchored()
                    .position(at)
                    .snap_to_window_with_margin(px(8.))
                    .child(crate::fade::fade_in("transcript-text-menu-fade", panel)),
            )
            .with_priority(1)
            .into_any_element(),
        )
    }
}
