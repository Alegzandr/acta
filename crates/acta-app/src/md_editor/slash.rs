//! The slash menu (docs/design/components.md 5, Slash menu, and
//! components-editor.md 5, What each item writes): opened by a `/` typed at
//! the start of a line or after whitespace, filtered by the letters typed
//! after it. The caret stays in the text: the menu only takes the arrows,
//! `Home` / `End`, `Enter`, `Tab` and `Esc` while it is open.

use acta_editor::commands::slash_query;
use acta_editor::{Command, ListKind, SlashItem};
use gpui::{
    AnyElement, Bounds, Context, InteractiveElement as _, IntoElement as _, ParentElement as _,
    Pixels, ScrollHandle, StatefulInteractiveElement as _, Styled as _, Window, anchored, deferred,
    div, size,
};

use super::overlays::keys;
use super::{Format, MdEditor};
use crate::i18n::{Key, Locale, text};
use crate::icons::{Icon, icon};
use crate::menu::{Align, attach_spec};
use crate::settings;
use crate::theme::Tokens;
use crate::ui;
use crate::zoom::px;

/// Rows shown before the menu scrolls, and their height.
const ROWS: f32 = 8.;
const ROW: f32 = 28.;

pub(crate) struct Slash {
    /// Where its `/` is in the draft.
    at: usize,
    highlight: usize,
    scroll: ScrollHandle,
}

/// A row: its item, its label and its icon.
type Row = (SlashItem, Key, Icon);

/// Every item, in order; "Text" first where the block has a marker to
/// lose.
fn rows(text_first: bool, locale: Locale) -> Vec<Row> {
    use SlashItem::*;
    let mut rows = Vec::with_capacity(11);
    if text_first {
        rows.push((Heading(0), Key::SlashText, Icon::Pilcrow));
    }
    rows.extend([
        (Heading(1), Key::SlashH1, Icon::Heading1),
        (Heading(2), Key::SlashH2, Icon::Heading2),
        (Heading(3), Key::SlashH3, Icon::Heading3),
        (List(ListKind::Bulleted), Key::SlashBullets, Icon::List),
        (
            List(ListKind::Numbered),
            Key::SlashNumbers,
            Icon::ListOrdered,
        ),
        (List(ListKind::Task), Key::SlashTasks, Icon::ListChecks),
        (Quote, Key::SlashQuote, Icon::TextQuote),
        (Code, Key::SlashCode, Icon::SquareCode),
        (
            Table(text(locale, Key::SlashTableHeader)),
            Key::SlashTable,
            Icon::Table,
        ),
        (Divider, Key::SlashDivider, Icon::Minus),
    ]);
    rows
}

/// The rows whose name starts with `query`, case and accents aside.
fn matching(query: &str, text_first: bool, locale: Locale) -> Vec<Row> {
    let query = plain(query);
    let mut rows = rows(text_first, locale);
    rows.retain(|(_, key, _)| plain(&text(locale, *key)).starts_with(&query));
    rows
}

/// Lower case, without the accents of the interface's languages.
fn plain(text: &str) -> String {
    text.chars()
        .flat_map(char::to_lowercase)
        .map(|c| match c {
            'à' | 'â' | 'ä' => 'a',
            'ç' => 'c',
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'î' | 'ï' => 'i',
            'ô' | 'ö' => 'o',
            'ù' | 'û' | 'ü' => 'u',
            c => c,
        })
        .collect()
}

/// The key of an item, where it has one.
fn hint(item: &SlashItem, locale: Locale) -> Vec<&'static str> {
    match item {
        SlashItem::Heading(level) => keys(Format::Heading(*level), locale),
        SlashItem::List(kind) => keys(Format::List(*kind), locale),
        _ => Vec::new(),
    }
}

/// A key the open menu takes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum SlashKey {
    Up,
    Down,
    First,
    Last,
    Choose,
    Close,
}

impl MdEditor {
    /// After a character was typed: a `/` may open the menu.
    pub(super) fn slash_typed(&mut self, typed: &str, cx: &mut Context<Self>) {
        if typed == "/" && self.draft.slash_opens() {
            self.slash = Some(Slash {
                at: self.draft.selection().head - 1,
                highlight: 0,
                scroll: ScrollHandle::new(),
            });
            cx.notify();
        }
    }

    /// The rows of the open menu for the letters typed so far; none once
    /// they are plain text or match nothing.
    fn slash_rows(&mut self, locale: Locale) -> Vec<Row> {
        let Some(slash) = &self.slash else {
            return Vec::new();
        };
        let at = slash.at;
        let query = slash_query(self.draft.text(), at, self.draft.selection());
        let Some(query) = query.map(str::to_owned) else {
            return Vec::new();
        };
        let f = self.draft.formats();
        let marked = f.heading > 0 || f.bullets || f.numbers || f.tasks;
        matching(&query, marked, locale)
    }

    /// After an edit or a move: the menu closes for good once its text is
    /// no query any more, and starts again at its first row when the query
    /// changed.
    pub(super) fn slash_follow(&mut self, edited: bool, cx: &mut Context<Self>) {
        if self.slash.is_none() {
            return;
        }
        if self.slash_rows(settings::locale(cx)).is_empty() {
            self.slash = None;
        } else if let Some(slash) = self.slash.as_mut().filter(|_| edited) {
            slash.highlight = 0;
            slash.scroll.scroll_to_item(0);
        }
    }

    /// Whether the open menu took `key`.
    pub(super) fn slash_key(&mut self, key: SlashKey, cx: &mut Context<Self>) -> bool {
        if self.slash.is_none() {
            return false;
        }
        let count = self.slash_rows(settings::locale(cx)).len();
        let Some(slash) = self.slash.as_mut().filter(|_| count > 0) else {
            self.slash = None;
            return false;
        };
        let at = slash.highlight.min(count - 1);
        slash.highlight = match key {
            SlashKey::Up => (at + count - 1) % count,
            SlashKey::Down => (at + 1) % count,
            SlashKey::First => 0,
            SlashKey::Last => count - 1,
            SlashKey::Choose => {
                self.slash_choose(at, cx);
                return true;
            }
            SlashKey::Close => {
                self.slash = None;
                cx.notify();
                return true;
            }
        };
        slash.scroll.scroll_to_item(slash.highlight);
        cx.notify();
        true
    }

    fn slash_choose(&mut self, row: usize, cx: &mut Context<Self>) {
        let mut rows = self.slash_rows(settings::locale(cx));
        let Some(slash) = self.slash.take() else {
            return;
        };
        if row < rows.len() {
            let item = rows.swap_remove(row).0;
            let slash = slash.at;
            self.command(Command::Slash { slash, item }, cx);
        }
        cx.notify();
    }

    /// The open menu, under the line of its `/`, or above it where there is
    /// more room.
    pub(super) fn slash_menu(
        &mut self,
        t: &Tokens,
        window: &Window,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        if !self.focus.is_focused(window) {
            return None;
        }
        let locale = settings::locale(cx);
        let rows = self.slash_rows(locale);
        let slash = self.slash.as_ref().filter(|_| !rows.is_empty())?;
        let line = self.line_box(slash.at)?;
        let list = div()
            .id("md-slash-rows")
            .flex()
            .flex_col()
            .max_h(px(ROWS * ROW))
            .overflow_y_scroll()
            .track_scroll(&slash.scroll)
            .children(rows.iter().enumerate().map(|(i, (item, key, glyph))| {
                let keys = hint(item, locale);
                let keys = (!keys.is_empty()).then(|| ui::kbd_menu(&keys, t).into_any_element());
                crate::menu::item(
                    ("md-slash-row", i),
                    Some(icon(*glyph, 16., t.text_secondary).into_any_element()),
                    text(locale, *key),
                    keys,
                    i == slash.highlight,
                    t,
                )
                .flex_none()
                .on_click(cx.listener(move |e, _, _, cx| e.slash_choose(i, cx)))
            }));
        let panel = crate::menu::panel("md-slash", t)
            .on_mouse_down_out(cx.listener(|e, _, _, cx| {
                e.slash = None;
                cx.notify();
            }))
            .child(list);
        let (corner, anchor, offset) = attach_spec(Align::Start);
        Some(
            deferred(
                anchored()
                    .attach(line, corner)
                    .anchor(anchor)
                    .offset(offset)
                    .snap_to_window_with_margin(px(8.))
                    .child(crate::fade::fade_in("md-slash-fade", panel)),
            )
            .with_priority(1)
            .into_any_element(),
        )
    }

    /// The place of the character at `at` as last laid out: no width, its
    /// line's height.
    fn line_box(&self, at: usize) -> Option<Bounds<Pixels>> {
        let view = self.view.borrow();
        let f = &view.frame;
        let block = f
            .blocks
            .iter()
            .find(|b| b.range.start <= at && at <= b.range.end)?;
        let leaf = f.leaves.get(block.leaves.first()?)?;
        let origin = leaf.geometry.position_for_index(leaf.map.to_leaf(at));
        Some(Bounds::new(
            origin,
            size(px(0.), leaf.geometry.line_height()),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn found(query: &str, text_first: bool, locale: Locale) -> Vec<Key> {
        let rows = matching(query, text_first, locale);
        rows.iter().map(|(_, key, _)| *key).collect()
    }

    #[test]
    fn the_menu_filters_by_the_start_of_a_name() {
        let en = Locale::En;
        assert_eq!(found("", false, en).len(), 10);
        assert_eq!(found("", true, en)[0], Key::SlashText);
        assert_eq!(found("co", false, en), [Key::SlashCode]);
        assert_eq!(
            found("HEA", false, en),
            [Key::SlashH1, Key::SlashH2, Key::SlashH3]
        );
        // Never inside a name.
        assert!(found("block", false, en).is_empty());
        assert!(found("src", false, en).is_empty());
        assert_eq!(found("se", false, Locale::Fr), [Key::SlashDivider]);
        assert_eq!(found("sé", false, Locale::Fr), [Key::SlashDivider]);
    }
    fn editor<'a>(
        text: &'static str,
        cx: &'a mut gpui::TestAppContext,
    ) -> (gpui::Entity<MdEditor>, &'a mut gpui::VisualTestContext) {
        cx.update(|cx| {
            acta_ui::init(cx);
            super::super::init(cx);
            settings::init_for_test(cx);
            crate::theme::apply(Default::default(), cx);
        });
        let (editor, cx) =
            cx.add_window_view(|window, cx| MdEditor::new(window, cx).default_value(text));
        editor.update_in(cx, |e, window, cx| {
            e.set_selected_range(text.len()..text.len(), cx);
            e.focus(window, cx);
        });
        cx.run_until_parked();
        (editor, cx)
    }

    #[gpui::test]
    fn keys_drive_the_open_menu_and_the_text_only_when_closed(cx: &mut gpui::TestAppContext) {
        let (editor, cx) = editor("", cx);
        let state = |cx: &mut gpui::VisualTestContext| {
            editor.read_with(cx, |e, _| {
                let row = e.slash.as_ref().map(|s| s.highlight);
                (e.value().to_string(), row)
            })
        };
        cx.simulate_input("/");
        assert_eq!(state(cx), ("/".into(), Some(0)));
        cx.simulate_keystrokes("up");
        assert_eq!(state(cx), ("/".into(), Some(9)));
        cx.simulate_keystrokes("down down");
        assert_eq!(state(cx), ("/".into(), Some(1)));
        cx.simulate_keystrokes("end enter");
        assert_eq!(state(cx), ("---\n\n".into(), None));
        cx.simulate_keystrokes(if cfg!(target_os = "macos") {
            "cmd-z"
        } else {
            "ctrl-z"
        });
        assert_eq!(state(cx).0, "/");
        // `Esc` closes the menu only, and it never opens again for this `/`.
        cx.simulate_input(" /");
        assert_eq!(state(cx), ("/ /".into(), Some(0)));
        cx.simulate_keystrokes("escape");
        assert_eq!(state(cx), ("/ /".into(), None));
        cx.simulate_input("h");
        assert_eq!(state(cx), ("/ /h".into(), None));
        // A path is only text.
        cx.simulate_input(" /co");
        assert_eq!(state(cx).1, Some(0));
        cx.simulate_input("/");
        assert_eq!(state(cx), ("/ /h /co/".into(), None));
        cx.simulate_keystrokes("backspace");
        assert_eq!(state(cx).1, None);
        cx.simulate_input(" /tab");
        cx.simulate_keystrokes("tab");
        assert!(state(cx).0.ends_with(
            "| Column | Column | Column |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |"
        ));
        // The first header cell is ready to be typed over.
        cx.simulate_input("N");
        assert!(state(cx).0.contains("| N | Column | Column |"));
    }

    #[gpui::test]
    fn a_click_chooses_and_a_move_away_closes(cx: &mut gpui::TestAppContext) {
        let (editor, cx) = editor("Plan ", cx);
        cx.simulate_input("/");
        cx.simulate_keystrokes("left");
        editor.read_with(cx, |e, _| assert!(e.slash.is_none()));
        cx.simulate_keystrokes("right backspace");
        cx.simulate_input("/");
        cx.run_until_parked();
        editor.update_in(cx, |e, window, cx| {
            let t = cx.global::<Tokens>().clone();
            assert!(e.slash_menu(&t, window, cx).is_some());
            e.slash_choose(1, cx);
            assert_eq!(e.value(), "## Plan ");
        });
    }
}
