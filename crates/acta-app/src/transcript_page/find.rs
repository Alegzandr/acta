//! Find in the transcript (docs/design/components-transcripts.md 5, Find
//! in page): plain text, any case, in the speakers' names and the words,
//! off the UI thread, with the file viewer's needle and matches.

use std::sync::Arc;
use std::time::Duration;

use acta_ui::component::input::{Input, InputEvent, InputState};
use gpui::{
    AppContext as _, Context, Div, Entity, Focusable as _, InteractiveElement as _, KeyDownEvent,
    ListOffset, ParentElement as _, Styled as _, Subscription, Task, Window, div,
};

use super::TranscriptPage;
use crate::file_viewer::find::{Match, Needle, first_match};
use crate::i18n::{Arg, Key, Locale, text, tr};
use crate::settings;
use crate::theme::{RADIUS_XS, Tokens};
use crate::type_scale;
use crate::ui;
use crate::zoom::px;

/// The input (compact) and the row it stands in, a region's header row.
const FIELD_W: f32 = 240.;
const FIELD_H: f32 = 24.;
const BAR_H: f32 = 28.;
/// On a stacked page, the space above the row in the text's place, and
/// above and under it once it is pinned at the page's top.
const BAR_GAP: f32 = 12.;
const PIN_PAD: f32 = 8.;
/// A search longer than this says so.
const SLOW: Duration = Duration::from_millis(400);
/// Frames a jump to a row not measured yet may take to land by the least
/// scroll; the row then goes to the top.
const TRIES: u8 = 8;

/// What is scrolled to once the frame being drawn is on screen.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Reveal {
    /// The field, on a stacked page whose head is taller than the window.
    Field,
    Match(Match, u8),
}

pub(super) struct Find {
    input: Entity<InputState>,
    pub open: bool,
    needle: Option<Needle>,
    pub matches: Arc<Vec<Match>>,
    current: Option<usize>,
    /// Being searched; whether that has lasted long enough to say so.
    running: Option<bool>,
    reveal: Option<Reveal>,
    _search: Task<()>,
    _slow: Task<()>,
    _sub: Subscription,
}

impl Find {
    fn new(window: &mut Window, cx: &mut Context<TranscriptPage>) -> Self {
        let input = cx.new(|cx| {
            InputState::new(window, cx).placeholder(text(settings::locale(cx), Key::ViewerFind))
        });
        let sub = cx.subscribe_in(
            &input,
            window,
            |page, _, event: &InputEvent, _, cx| match event {
                InputEvent::Change => page.search(cx),
                InputEvent::PressEnter { shift, .. } => page.find_step(!shift, cx),
                _ => {}
            },
        );
        Self {
            input,
            open: false,
            needle: None,
            matches: Arc::default(),
            current: None,
            running: None,
            reveal: None,
            _search: Task::ready(()),
            _slow: Task::ready(()),
            _sub: sub,
        }
    }

    pub fn current_match(&self) -> Option<Match> {
        self.matches.get(self.current?).copied()
    }

    /// "3 of 12", that there is none, or that a long search is running.
    fn position(&self, locale: Locale) -> Option<String> {
        self.needle.as_ref()?;
        match (self.running, self.current) {
            (Some(slow), _) => slow.then(|| text(locale, Key::TranscriptSearching)),
            (None, Some(i)) => Some(tr(
                locale,
                Key::AttachPosition,
                &[
                    ("i", Arg::Count(i as u64 + 1)),
                    ("n", Arg::Count(self.matches.len() as u64)),
                ],
            )),
            (None, None) => Some(text(locale, Key::ViewerFindNone)),
        }
    }
}

impl TranscriptPage {
    pub(super) fn find_open(&self) -> bool {
        self.find.as_ref().is_some_and(|f| f.open)
    }

    /// `Mod+F`, "Find in transcript": the field opens with what was typed
    /// last, selected; open, its text is selected again.
    pub fn open_find(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.data.is_none() {
            return;
        }
        let find = self.find.get_or_insert_with(|| Find::new(window, cx));
        find.input.update(cx, |input, cx| {
            input.focus(window, cx);
            input.select_all(window, cx);
        });
        if !find.open {
            find.open = true;
            self.search(cx);
        }
        if let Some(find) = &mut self.find {
            find.reveal.get_or_insert(Reveal::Field);
        }
        cx.notify();
    }

    /// `Esc`: the field closes, the marks go, the scroll stays.
    pub(super) fn close_find(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(find) = &mut self.find {
            find.open = false;
        }
        self.search(cx);
        window.focus(&self.focus, cx);
        cx.notify();
    }

    /// Searches the whole transcript for what is typed; the first match
    /// from the first row on screen is then the current one.
    pub(super) fn search(&mut self, cx: &mut Context<Self>) {
        let from = self.list.logical_scroll_top().item_ix.saturating_sub(1);
        let rows = self.rows.clone();
        let Some(find) = &mut self.find else { return };
        find.matches = Arc::default();
        find.current = None;
        find.running = None;
        find.reveal = None;
        find._search = Task::ready(());
        find.needle = find
            .open
            .then(|| Needle::new(&find.input.read(cx).value()))
            .flatten();
        cx.notify();
        let Some(needle) = find.needle.clone() else {
            return;
        };
        find.running = Some(false);
        let search = cx.background_executor().spawn(async move {
            let mut out = Vec::new();
            for (line, row) in rows.iter().enumerate() {
                needle.on_line(line, &row.text(), &mut out);
            }
            out
        });
        find._search = cx.spawn(async move |page, cx| {
            let found = search.await;
            let _ = page.update(cx, |page, cx| {
                let Some(find) = &mut page.find else { return };
                find.running = None;
                find.current = (!found.is_empty()).then(|| {
                    let at = first_match(&found, from, None);
                    // None below: the first one above.
                    if at < found.len() { at } else { 0 }
                });
                find.matches = Arc::new(found);
                page.reveal_match(cx);
            });
        });
        find._slow = cx.spawn(async move |page, cx| {
            cx.background_executor().timer(SLOW).await;
            let _ = page.update(cx, |page, cx| {
                if let Some(Find {
                    running: Some(slow),
                    ..
                }) = &mut page.find
                {
                    *slow = true;
                    cx.notify();
                }
            });
        });
    }

    /// `Enter`, `Shift+Enter`: the next or the previous match, round.
    fn find_step(&mut self, next: bool, cx: &mut Context<Self>) {
        let Some(find) = &mut self.find else { return };
        let count = find.matches.len();
        let Some(at) = find.current.filter(|_| count > 0) else {
            return;
        };
        find.current = Some(if next {
            (at + 1) % count
        } else {
            (at + count - 1) % count
        });
        self.reveal_match(cx);
    }

    fn reveal_match(&mut self, cx: &mut Context<Self>) {
        if let Some(find) = &mut self.find {
            find.reveal = find.current_match().map(|m| Reveal::Match(m, 0));
        }
        cx.notify();
    }

    /// Something is still to be scrolled to.
    pub(super) fn revealing(&self) -> bool {
        self.find.as_ref().is_some_and(|f| f.reveal.is_some())
    }

    /// The last frame is on screen: scrolls by the least amount that shows
    /// what is to be shown, a match with a row above it. A row that was
    /// not drawn is brought in first, over a frame or a few.
    pub(super) fn reveal_step(&mut self, cx: &mut Context<Self>) {
        let Some(find) = &mut self.find else { return };
        let Some(reveal) = find.reveal.take() else {
            return;
        };
        let view = self.list.viewport_bounds();
        cx.notify();
        let (found, tries) = match reveal {
            Reveal::Field => {
                let top = self.list.logical_scroll_top();
                let below = self.header_h.get() - top.offset_in_item - view.size.height;
                if !self.fitted && top.item_ix == 0 && below > gpui::px(0.) {
                    self.list.scroll_by(below);
                }
                return;
            }
            Reveal::Match(found, tries) => (found, tries),
        };
        let line = found.line as usize;
        let place = {
            let drawn = self.drawn.borrow();
            drawn
                .get(&line)
                .zip(self.rows.get(line))
                .and_then(|(on, row)| {
                    let at = found.range().start;
                    let words = row.words_at();
                    let (layout, at) = match &on.speaker {
                        Some(speaker) if at < words => (speaker, at),
                        _ => (&on.words, at.saturating_sub(words)),
                    };
                    let top = layout.position_for_index(at).map(|p| p.y);
                    Some((top.unwrap_or(on.bounds.top()), layout.line_height()))
                })
        };
        let Some((top, height)) = place else {
            if tries >= TRIES {
                self.list.scroll_to(ListOffset {
                    item_ix: line + 1,
                    offset_in_item: gpui::px(0.),
                });
            } else {
                // Rows never drawn count as one line each, else as none.
                let _ = self
                    .list
                    .clone()
                    .with_uniform_item_height(px(type_scale::READING.line()));
                self.list.scroll_to_reveal_item(line + 1);
            }
            if tries <= TRIES {
                find.reveal = Some(Reveal::Match(found, tries + 1));
            }
            return;
        };
        let row = px(type_scale::READING.line());
        let covered = if self.fitted {
            gpui::px(0.)
        } else {
            px(BAR_H + 2. * PIN_PAD)
        };
        let above = top - row - (view.top() + covered);
        let below = top + height + px(PIN_PAD) - view.bottom();
        if above < gpui::px(0.) {
            self.list.scroll_by(above);
        } else if below > gpui::px(0.) {
            self.list.scroll_by(below);
        }
    }

    /// The field and what it found.
    pub(super) fn find_bar(&self, t: &Tokens, cx: &mut Context<Self>) -> Option<Div> {
        let find = self.find.as_ref().filter(|f| f.open)?;
        let locale = settings::locale(cx);
        let field = div()
            .flex_none()
            .relative()
            .w(px(FIELD_W))
            .h(px(FIELD_H))
            .px(px(6.))
            .flex()
            .items_center()
            .rounded(px(RADIUS_XS))
            .border(px(1.))
            .border_color(t.border_default)
            .bg(t.bg_base)
            .child(ui::typing_ring(
                find.input.read(cx).focus_handle(cx),
                RADIUS_XS,
                false,
                t,
            ))
            .child(
                Input::new(&find.input)
                    .appearance(false)
                    .px(px(0.))
                    .text_size(px(type_scale::UI.size())),
            )
            .on_key_down(cx.listener(|page, e: &KeyDownEvent, window, cx| {
                if e.keystroke.key == "escape" {
                    page.close_find(window, cx);
                    cx.stop_propagation();
                }
            }));
        Some(
            div()
                .h(px(BAR_H))
                .flex()
                .flex_row()
                .items_center()
                .gap(px(8.))
                .child(field)
                .children(find.position(locale).map(|label| {
                    type_scale::SMALL
                        .el()
                        .flex_none()
                        .text_color(t.text_tertiary)
                        .font_features(type_scale::tabular())
                        .child(label)
                })),
        )
    }

    /// Stacked: the field has reached the page's top, where it stays while
    /// the text scrolls under it.
    pub(super) fn find_pinned(&self) -> bool {
        let top = self.list.logical_scroll_top();
        let place = self.header_h.get() - px(super::HEADER_BOTTOM + BAR_H + PIN_PAD);
        top.item_ix > 0 || top.offset_in_item > place.max(gpui::px(0.))
    }

    /// Stacked: the field's place at the end of the header, above the
    /// text; empty while it is pinned.
    pub(super) fn find_in_header(&self, t: &Tokens, cx: &mut Context<Self>) -> Option<Div> {
        self.find_open().then(|| {
            let bar = (!self.find_pinned())
                .then(|| self.find_bar(t, cx))
                .flatten();
            div().mt(px(BAR_GAP)).h(px(BAR_H)).children(bar)
        })
    }

    /// Stacked: the field at the page's top.
    pub(super) fn pinned_find(&self, t: &Tokens, cx: &mut Context<Self>) -> Option<Div> {
        if self.fitted || !self.find_pinned() {
            return None;
        }
        let bar = self.find_bar(t, cx)?;
        Some(
            div()
                .absolute()
                .top_0()
                .left_0()
                .right_0()
                .py(px(PIN_PAD))
                .bg(t.bg_base)
                .border_b(px(1.))
                .border_color(t.border_subtle)
                .occlude()
                .child(super::stacked_column(bar)),
        )
    }
}
