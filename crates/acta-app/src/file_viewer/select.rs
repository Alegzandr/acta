//! Selecting text in the viewer (docs/design/components-repo.md 5.R.4,
//! Selecting): an invisible caret the pointer and the keys move, a drag by
//! characters, words or lines, the text scrolling past its edges, and the
//! copy, read from the file off the UI thread. Read-only.

use std::ops::Range;
use std::time::Duration;

use gpui::{
    AnyElement, ClipboardItem, Context, Hsla, IntoElement as _, KeyDownEvent, MouseButton,
    MouseDownEvent, MouseMoveEvent, MouseUpEvent, Pixels, Point, ScrollStrategy, SharedString,
    Styled as _, Task, TextRun, WeakEntity, Window, canvas, point,
};

use super::{COPY_MAX, FileViewer, LINE, ViewerEvent};
use crate::i18n::{Key, text};
use crate::settings;
use crate::theme::FONT_MONO;
use crate::type_scale;
use crate::viewer_text::{Copied, Pos};
use crate::zoom::px;

/// While a drag is past an edge, the text scrolls this often.
pub(crate) const AUTOSCROLL: Duration = Duration::from_millis(16);

/// What a drag extends by.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Unit {
    Char,
    Word,
    Line,
}

/// The selection: from `anchor` to `head` (where the caret is), in either
/// order.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Selection {
    pub anchor: Pos,
    pub head: Pos,
    /// What the press selected, which a drag never lets go of.
    origin: (Pos, Pos),
    pub unit: Unit,
    /// The column `Up` and `Down` aim for, in characters.
    goal: Option<usize>,
}

impl Selection {
    pub fn at(pos: Pos) -> Self {
        Self::of((pos, pos), Unit::Char)
    }

    pub fn of(range: (Pos, Pos), unit: Unit) -> Self {
        Self {
            anchor: range.0,
            head: range.1,
            origin: range,
            unit,
            goal: None,
        }
    }

    pub fn range(&self) -> (Pos, Pos) {
        (self.anchor.min(self.head), self.anchor.max(self.head))
    }

    pub fn is_empty(&self) -> bool {
        self.anchor == self.head
    }

    /// The drag reached `over`, what is under the pointer in its unit.
    pub fn drag_to(&mut self, over: (Pos, Pos)) {
        if over.0 < self.origin.0 {
            self.anchor = self.origin.1;
            self.head = over.0;
        } else {
            self.anchor = self.origin.0;
            self.head = over.1.max(self.origin.1);
        }
        self.goal = None;
    }

    /// The caret moves to `head`, the anchor stays (`Shift` with a key or
    /// a click).
    pub fn extend_to(&mut self, head: Pos) {
        self.head = head;
        self.origin = (self.anchor, self.anchor);
        self.unit = Unit::Char;
        self.goal = None;
    }

    /// What of line `line`, shown as `text`, is selected, and whether its
    /// line break is. Its ends are kept on characters: the line may have
    /// been read, or have changed, after they were set.
    pub fn on_line(&self, line: usize, text: &str) -> Option<(Range<usize>, bool)> {
        let (from, to) = self.range();
        if self.is_empty() || line < from.line || line > to.line {
            return None;
        }
        let start = if line == from.line {
            floor(text, from.col)
        } else {
            0
        };
        let end = if line == to.line {
            floor(text, to.col)
        } else {
            text.len()
        };
        let whole = line < to.line;
        (whole || start < end).then_some((start..end, whole))
    }
}

/// The word at `col` of `text` (letters, digits and `_`), else the one
/// character there. At the end of the line, what is before it.
pub(crate) fn word_at(text: &str, col: usize) -> Range<usize> {
    let is_word = |c: char| c.is_alphanumeric() || c == '_';
    let col = floor(text, col);
    let Some(here) = text[col..].chars().next().or(text.chars().next_back()) else {
        return 0..0;
    };
    let col = if col == text.len() {
        col - here.len_utf8()
    } else {
        col
    };
    if !is_word(here) {
        return col..col + here.len_utf8();
    }
    let start = text[..col]
        .char_indices()
        .rev()
        .take_while(|(_, c)| is_word(*c))
        .last()
        .map_or(col, |(i, _)| i);
    let end = text[col..]
        .char_indices()
        .find(|(_, c)| !is_word(*c))
        .map_or(text.len(), |(i, _)| col + i);
    start..end
}

/// The nearest character boundary at or before `col`.
pub(crate) fn floor(text: &str, col: usize) -> usize {
    let mut col = col.min(text.len());
    while !text.is_char_boundary(col) {
        col -= 1;
    }
    col
}

/// The byte of character `n` of `text`, its end past the last.
fn byte_of(text: &str, n: usize) -> usize {
    text.char_indices().nth(n).map_or(text.len(), |(i, _)| i)
}

/// How far a drag `out` px past an edge scrolls in one step.
pub(crate) fn speed(out: f32) -> f32 {
    (out * 0.25).clamp(1., 80.)
}

/// The backgrounds of a line's text, one layer over the other: find's
/// matches, the current one, the selection. `runs` are the text's colours;
/// under a background the text is `primary` (2.2).
pub(crate) struct Painted<'a> {
    pub matches: &'a [Range<usize>],
    pub current: Option<Range<usize>>,
    pub selected: Option<Range<usize>>,
    pub selection: Hsla,
    pub accent: Hsla,
    pub primary: Hsla,
}

impl Painted<'_> {
    pub fn over(
        &self,
        len: usize,
        runs: Vec<(Range<usize>, gpui::HighlightStyle)>,
    ) -> Vec<(Range<usize>, gpui::HighlightStyle)> {
        if self.matches.is_empty() && self.selected.is_none() && self.current.is_none() {
            return runs;
        }
        let mut cuts: Vec<usize> = Vec::new();
        for r in runs
            .iter()
            .map(|(r, _)| r)
            .chain(self.matches)
            .chain(self.current.iter())
            .chain(self.selected.iter())
        {
            cuts.push(r.start.min(len));
            cuts.push(r.end.min(len));
        }
        cuts.sort_unstable();
        cuts.dedup();
        let (mut run, mut hit) = (0, 0);
        let mut out = Vec::with_capacity(cuts.len());
        for pair in cuts.windows(2) {
            let (a, b) = (pair[0], pair[1]);
            while runs.get(run).is_some_and(|(r, _)| r.end <= a) {
                run += 1;
            }
            while self.matches.get(hit).is_some_and(|r| r.end <= a) {
                hit += 1;
            }
            let holds = |r: &Range<usize>| r.start <= a && b <= r.end;
            let mut style = runs
                .get(run)
                .filter(|(r, _)| holds(r))
                .map(|(_, s)| *s)
                .unwrap_or_default();
            let back = if self.current.as_ref().is_some_and(holds) {
                Some(self.accent)
            } else if self.selected.as_ref().is_some_and(holds)
                || self.matches.get(hit).is_some_and(holds)
            {
                Some(self.selection)
            } else {
                None
            };
            if let Some(back) = back {
                style.background_color = Some(back);
                style.color = Some(self.primary);
            } else if style == gpui::HighlightStyle::default() {
                continue;
            }
            out.push((a..b, style));
        }
        out
    }
}

/// The pointer followed over the whole window, for as long as this element
/// is drawn: where a drag of `view` is now, and its end.
pub(crate) fn follow_pointer<V: 'static>(
    view: WeakEntity<V>,
    dragged: impl Fn(&mut V, Point<Pixels>, &mut Window, &mut Context<V>) + Copy + 'static,
    released: impl Fn(&mut V, &mut Context<V>) + Copy + 'static,
) -> AnyElement {
    canvas(
        |_, _, _| (),
        move |_, _, window, _| {
            let moved = view.clone();
            window.on_mouse_event(move |e: &MouseMoveEvent, phase, window, cx| {
                if phase == gpui::DispatchPhase::Capture {
                    let _ = moved.update(cx, |v, cx| {
                        if e.pressed_button == Some(MouseButton::Left) {
                            dragged(v, e.position, window, cx)
                        } else {
                            // Released where the window did not see it.
                            released(v, cx)
                        }
                    });
                }
            });
            let up = view.clone();
            window.on_mouse_event(move |e: &MouseUpEvent, phase, _, cx| {
                if phase == gpui::DispatchPhase::Capture && e.button == MouseButton::Left {
                    let _ = up.update(cx, |v, cx| released(v, cx));
                }
            });
        },
    )
    .absolute()
    .size_0()
    .into_any_element()
}

/// A press being dragged.
pub(super) struct Drag {
    at: Point<Pixels>,
    _scroll: Task<()>,
}

impl FileViewer {
    /// The numbers' width, padding included, in effective pixels.
    pub(super) fn gutter(count: usize) -> f32 {
        let digits = count.max(1).to_string().len() as f32;
        digits * Self::advance() + 28.
    }

    /// JetBrains Mono's advance is 0.6 em.
    pub(super) fn advance() -> f32 {
        type_scale::CODE.size * 0.6
    }

    /// Where the text starts in a row.
    fn text_left(count: usize) -> f32 {
        Self::gutter(count) + 4.
    }

    /// A line as shown, when it is read.
    fn shown_line(&self, line: usize) -> Option<String> {
        let (block, at) = self.doc()?.peek(line..line + 1).pop()??;
        Some(block[at].text.clone())
    }

    /// The place under `at` (window coordinates), the nearest one outside
    /// the text.
    fn pos_at(&self, at: Point<Pixels>, window: &Window) -> Option<Pos> {
        let count = self.doc()?.progress().0;
        if count == 0 {
            return None;
        }
        let handle = self.base_scroll();
        let (bounds, offset) = (handle.bounds(), handle.offset());
        let y = f32::from(at.y - bounds.top() - offset.y) / f32::from(px(LINE));
        if y < 0. {
            return Some(Pos::default());
        }
        let line = y as usize;
        if line >= count {
            return Some(Pos {
                line: count - 1,
                col: self.shown_line(count - 1).map_or(usize::MAX, |t| t.len()),
            });
        }
        let x = at.x - bounds.left() - offset.x - px(Self::text_left(count));
        let text = self.shown_line(line).unwrap_or_default();
        let col = if x <= gpui::px(0.) || text.is_empty() {
            0
        } else {
            let run = TextRun {
                len: text.len(),
                font: gpui::font(FONT_MONO),
                color: Hsla::default(),
                background_color: None,
                underline: None,
                strikethrough: None,
            };
            let size = px(type_scale::CODE.size);
            window
                .text_system()
                .shape_line(SharedString::from(text), size, &[run], None)
                .closest_index_for_x(x)
        };
        Some(Pos { line, col })
    }

    /// What `unit` takes around `pos`.
    fn unit_at(&self, pos: Pos, unit: Unit) -> (Pos, Pos) {
        let line = pos.line;
        match unit {
            Unit::Char => (pos, pos),
            Unit::Word => {
                let text = self.shown_line(line).unwrap_or_default();
                let word = word_at(&text, pos.col);
                (
                    Pos {
                        line,
                        col: word.start,
                    },
                    Pos {
                        line,
                        col: word.end,
                    },
                )
            }
            Unit::Line => (
                Pos { line, col: 0 },
                Pos {
                    line: line + 1,
                    col: 0,
                },
            ),
        }
    }

    /// A press in the text (5.R.4, Selecting).
    pub(super) fn press(
        &mut self,
        event: &MouseDownEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        window.focus(&self.focus, cx);
        self.all = false;
        let Some(pos) = self.pos_at(event.position, window) else {
            self.selection = None;
            return;
        };
        match &mut self.selection {
            Some(s) if event.modifiers.shift && self.caret => s.extend_to(pos),
            _ => {
                let unit = match event.click_count {
                    0 | 1 => Unit::Char,
                    2 => Unit::Word,
                    _ => Unit::Line,
                };
                self.selection = Some(Selection::of(self.unit_at(pos, unit), unit));
            }
        }
        self.caret = true;
        let scroll = cx.spawn_in(window, async move |this, cx| {
            loop {
                cx.background_executor().timer(AUTOSCROLL).await;
                let go_on = this
                    .update_in(cx, |v, window, cx| v.autoscroll(window, cx))
                    .unwrap_or(false);
                if !go_on {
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

    fn dragged(&mut self, at: Point<Pixels>, window: &Window, cx: &mut Context<Self>) {
        let Some(drag) = &mut self.drag else { return };
        drag.at = at;
        self.follow_drag(window, cx);
    }

    /// The selection reaches what is under the pointer now.
    fn follow_drag(&mut self, window: &Window, cx: &mut Context<Self>) {
        let (Some(drag), Some(selection)) = (&self.drag, self.selection) else {
            return;
        };
        let Some(pos) = self.pos_at(drag.at, window) else {
            return;
        };
        let mut moved = selection;
        moved.drag_to(self.unit_at(pos, selection.unit));
        if moved != selection {
            self.selection = Some(moved);
            cx.notify();
        }
    }

    pub(super) fn release(&mut self, cx: &mut Context<Self>) {
        if self.drag.take().is_some() {
            cx.notify();
        }
    }

    /// One step of the scroll of a drag held past an edge; false once the
    /// drag is over.
    fn autoscroll(&mut self, window: &mut Window, cx: &mut Context<Self>) -> bool {
        let Some(drag) = &self.drag else {
            return false;
        };
        let handle = self.base_scroll();
        let bounds = handle.bounds();
        let past = |at: Pixels, low: Pixels, high: Pixels| -> f32 {
            if at < low {
                speed(f32::from(low - at))
            } else if at > high {
                -speed(f32::from(at - high))
            } else {
                0.
            }
        };
        let step = point(
            gpui::px(past(drag.at.x, bounds.left(), bounds.right())),
            gpui::px(past(drag.at.y, bounds.top(), bounds.bottom())),
        );
        if self.scroll_by(step) {
            self.follow_drag(window, cx);
            cx.notify();
        }
        true
    }

    /// Scrolls by `step` within the content; whether it moved.
    pub(super) fn scroll_by(&self, step: Point<Pixels>) -> bool {
        let handle = self.base_scroll();
        let (from, max) = (handle.offset(), handle.max_offset());
        let zero = gpui::px(0.);
        let to = point(
            (from.x + step.x).clamp(-max.x.max(zero), zero),
            (from.y + step.y).clamp(-max.y.max(zero), zero),
        );
        handle.set_offset(to);
        to != from
    }

    /// The pointer followed over the whole window while a press is held.
    pub(super) fn drag_listener(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        self.drag.as_ref()?;
        Some(follow_pointer(
            cx.entity().downgrade(),
            |v, at, window, cx| v.dragged(at, window, cx),
            |v, cx| v.release(cx),
        ))
    }

    /// `Shift` with a movement key: the caret moves and the selection
    /// follows. After a scroll by keys, the caret starts at the first
    /// visible line. False for another key.
    pub(super) fn extend_key(&mut self, event: &KeyDownEvent, cx: &mut Context<Self>) -> bool {
        let Some(count) = self.doc().map(|d| d.progress().0).filter(|n| *n > 0) else {
            return false;
        };
        let key = event.keystroke.key.as_str();
        let m = &event.keystroke.modifiers;
        let primary = super::primary(m);
        if m.alt
            || (primary && !matches!(key, "home" | "end"))
            || !matches!(
                key,
                "left" | "right" | "up" | "down" | "home" | "end" | "pageup" | "pagedown"
            )
        {
            return false;
        }
        let mut selection = match self.selection {
            Some(s) if self.caret => s,
            _ => Selection::at(Pos {
                line: self.first_whole_line().min(count - 1),
                col: 0,
            }),
        };
        self.all = false;
        let at = selection.head;
        // A whole line selected to the end of the text leaves the caret
        // after the last line.
        let line = at.line.min(count - 1);
        let text = self.shown_line(line);
        let text = text.as_deref().unwrap_or("");
        let col = if at.line > line {
            text.len()
        } else {
            floor(text, at.col)
        };
        let page = (self.visible_lines().len()).saturating_sub(3).max(1);
        let mut goal = None;
        let to = match key {
            "left" if col > 0 => Pos {
                line,
                col: floor(text, col - 1),
            },
            "left" if line > 0 => Pos {
                line: line - 1,
                col: self.shown_line(line - 1).map_or(usize::MAX, |t| t.len()),
            },
            "left" => Pos::default(),
            "right" if col < text.len() => Pos {
                line,
                col: col + text[col..].chars().next().map_or(1, char::len_utf8),
            },
            "right" if line + 1 < count => Pos {
                line: line + 1,
                col: 0,
            },
            "right" => Pos { line, col },
            "home" if primary => Pos::default(),
            "home" => Pos { line, col: 0 },
            "end" => {
                let line = if primary { count - 1 } else { line };
                Pos {
                    line,
                    col: self.shown_line(line).map_or(usize::MAX, |t| t.len()),
                }
            }
            _ => {
                let chars = selection
                    .goal
                    .unwrap_or_else(|| text[..col].chars().count());
                goal = Some(chars);
                let by = if matches!(key, "up" | "down") {
                    1
                } else {
                    page
                };
                let line = if matches!(key, "up" | "pageup") {
                    line.saturating_sub(by)
                } else {
                    (line + by).min(count - 1)
                };
                Pos {
                    line,
                    col: self.shown_line(line).map_or(chars, |t| byte_of(&t, chars)),
                }
            }
        };
        selection.extend_to(to);
        selection.goal = goal;
        self.selection = Some(selection);
        self.caret = true;
        self.scroll_to_pos(to, count);
        cx.notify();
        true
    }

    /// The first line wholly on screen.
    fn first_whole_line(&self) -> usize {
        let y = -f32::from(self.base_scroll().offset().y) / f32::from(px(LINE));
        (y.max(0.) - 0.01).ceil() as usize
    }

    /// Brings `pos` on screen, scrolling by the least amount, sideways too.
    pub(super) fn scroll_to_pos(&self, pos: Pos, count: usize) {
        self.scroll
            .scroll_to_item(pos.line, ScrollStrategy::Nearest);
        let text = self.shown_line(pos.line).unwrap_or_default();
        let chars = text[..floor(&text, pos.col)].chars().count();
        self.scroll_to_x(Self::text_left(count), chars);
    }

    /// Brings column `chars` of a text that starts at `left` on screen.
    pub(super) fn scroll_to_x(&self, left: f32, chars: usize) {
        let handle = self.base_scroll();
        let offset = handle.offset();
        let x = left + chars as f32 * Self::advance();
        let from = crate::zoom::eff(-offset.x);
        let wide = crate::zoom::eff(handle.bounds().size.width);
        let margin = 4. * Self::advance();
        let to = if x + margin < wide {
            0.
        } else if x < from + margin {
            x - margin
        } else if x + margin > from + wide {
            x + margin - wide
        } else {
            from
        };
        if to != from {
            handle.set_offset(point(-px(to), offset.y));
        }
    }

    /// `Mod+C` with part of the text selected, read off the UI thread.
    pub(super) fn copy_selection(&mut self, cx: &mut Context<Self>) -> bool {
        let (Some(doc), Some(selection)) = (self.doc().cloned(), self.selection) else {
            return false;
        };
        if selection.is_empty() {
            return false;
        }
        let (from, to) = selection.range();
        let task = cx
            .background_executor()
            .spawn(async move { doc.copy(from, to, COPY_MAX) });
        cx.spawn(async move |this, cx| match task.await {
            Ok(Copied::Text(text)) => {
                cx.update(|cx| cx.write_to_clipboard(ClipboardItem::new_string(text)));
            }
            Ok(Copied::TooLarge) => {
                let _ = this.update(cx, |_, cx| {
                    cx.emit(ViewerEvent::Toast(text(
                        settings::locale(cx),
                        Key::ViewerSelectionTooLarge,
                    )))
                });
            }
            Err(e) => {
                let _ = this.update(cx, |v, cx| v.copy_failed(&e, cx));
            }
        })
        .detach();
        true
    }

    /// The text could not be read for a copy: said, not passed over.
    fn copy_failed(&mut self, e: &std::io::Error, cx: &mut Context<Self>) {
        let name = self.title(cx).1;
        cx.emit(ViewerEvent::Toast(crate::i18n::tr(
            settings::locale(cx),
            Key::ViewerReadFailed,
            &[
                ("name", crate::i18n::Arg::Text(&name)),
                ("reason", crate::i18n::Arg::Text(&e.to_string())),
            ],
        )));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(line: usize, col: usize) -> Pos {
        Pos { line, col }
    }

    #[test]
    fn a_word_is_letters_digits_and_underscores() {
        let text = "let été_2 = f(x);";
        assert_eq!(&text[word_at(text, 5)], "été_2");
        assert_eq!(&text[word_at(text, 0)], "let");
        assert_eq!(&text[word_at(text, 3)], " ");
        assert_eq!(&text[word_at(text, text.len())], ";");
        assert_eq!(&text[word_at(text, usize::MAX)], ";");
        assert_eq!(word_at("", 4), 0..0);
        // Inside a character: the one it starts.
        assert_eq!(&"é"[word_at("é", 1)], "é");
    }

    #[test]
    fn a_drag_keeps_what_the_press_took() {
        // A double click on 4..8, dragged back then forward.
        let mut s = Selection::of((at(3, 4), at(3, 8)), Unit::Word);
        s.drag_to((at(2, 0), at(2, 3)));
        assert_eq!(s.range(), (at(2, 0), at(3, 8)));
        s.drag_to((at(3, 5), at(3, 8)));
        assert_eq!(s.range(), (at(3, 4), at(3, 8)));
        s.drag_to((at(4, 1), at(4, 6)));
        assert_eq!(s.range(), (at(3, 4), at(4, 6)));
        // Shift and a click: from the anchor.
        s.extend_to(at(1, 0));
        assert_eq!(s.range(), (at(1, 0), at(3, 4)));
    }

    #[test]
    fn a_line_takes_its_part_of_the_selection() {
        let mut s = Selection::at(at(1, 2));
        assert_eq!(s.on_line(1, &"abcdefghij"[..10]), None, "nothing selected");
        s.extend_to(at(3, 4));
        assert_eq!(s.on_line(0, &"abcdefghij"[..10]), None);
        assert_eq!(s.on_line(1, &"abcdefghij"[..10]), Some((2..10, true)));
        assert_eq!(s.on_line(2, ""), Some((0..0, true)), "an empty line");
        assert_eq!(s.on_line(3, &"abcdefghij"[..10]), Some((0..4, false)));
        assert_eq!(s.on_line(3, &"abcdefghij"[..2]), Some((0..2, false)));
        // Columns set before the line was read: never inside a letter.
        assert_eq!(s.on_line(3, "ééé"), Some((0..4, false)));
        assert_eq!(s.on_line(3, "aéé"), Some((0..3, false)));
        assert_eq!(s.on_line(4, &"abcdefghij"[..10]), None);
        // A whole line ends at the start of the next, which has none of it.
        let line = Selection::of((at(5, 0), at(6, 0)), Unit::Line);
        assert_eq!(line.on_line(5, &"abcdefghij"[..3]), Some((0..3, true)));
        assert_eq!(line.on_line(6, &"abcdefghij"[..3]), None);
    }

    #[test]
    fn backgrounds_lie_over_the_colours_without_overlap() {
        let (red, blue) = (gpui::red(), gpui::blue());
        let colour = |c| gpui::HighlightStyle {
            color: Some(c),
            ..Default::default()
        };
        let painted = Painted {
            matches: &[2..4, 6..8],
            current: Some(6..8),
            selected: Some(3..7),
            selection: gpui::green(),
            accent: gpui::white(),
            primary: gpui::black(),
        };
        let out = painted.over(10, vec![(0..5, colour(red)), (5..9, colour(blue))]);
        let flat: Vec<_> = out
            .iter()
            .map(|(r, s)| (r.clone(), s.background_color.is_some(), s.color))
            .collect();
        let black = Some(gpui::black());
        assert_eq!(
            flat,
            [
                (0..2, false, Some(red)),
                (2..3, true, black),
                (3..4, true, black),
                (4..5, true, black),
                (5..6, true, black),
                (6..7, true, black),
                (7..8, true, black),
                (8..9, false, Some(blue)),
            ]
        );
        assert_eq!(out[5].1.background_color, Some(gpui::white()));
        assert_eq!(out[2].1.background_color, Some(gpui::green()));
    }
}
