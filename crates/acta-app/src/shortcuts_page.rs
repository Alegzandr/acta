//! The Keyboard shortcuts page (docs/design/components-app.md 5): `Mod+/`,
//! the palette, or About in Settings. A filter input, focused on open,
//! then the shortcuts of interaction.md 6.1 grouped under `type.label`
//! headings, rows of 28 with the keys as kbd hints. Read-only: no
//! rebinding in v1.
//!
//! Grouped by home menu (menus.md 4.10.3), generated from the command
//! registry and the keymap, then the keys of lists and the tree, editors
//! and the terminal.

use std::cell::RefCell;
use std::rc::Rc;

use crate::zoom::px;
use acta_ui::component::input::{Input, InputEvent, InputState};
use gpui::{
    AnyElement, App, AppContext, Context, Div, Entity, EventEmitter, Focusable as _, IntoElement,
    KeyBinding, ParentElement, Render, Styled, Subscription, Window, div,
};

use crate::command_keys;
use crate::commands::{Command, Home, MenuId};
use crate::i18n::{Arg, Key, KeyName, Locale, text, tr};
use crate::record_page::PageEvent;
use crate::settings;
use crate::theme::{RADIUS_SM, Tokens};
use crate::type_scale;
use crate::ui;
use crate::ui::fitted::{Column, FitState, Item, REGION_SIDE, Region, Shape};
use crate::ui::page_grid::GridPage;

/// One row: the action and its key combinations, alternatives in order
/// ("Ctrl+K", also "Ctrl+Shift+K").
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Row {
    pub label: String,
    pub keys: Vec<Vec<String>>,
}

fn row(locale: Locale, key: Key, keys: Vec<Vec<&str>>) -> Row {
    Row {
        label: text(locale, key),
        keys: keys
            .into_iter()
            .map(|k| k.into_iter().map(str::to_owned).collect())
            .collect(),
    }
}

/// The groups of the page, in order (menus.md 4.10.3): one per home menu,
/// generated from the registry with every key the keymap binds to each
/// command, so the page is complete by construction; then the row-only
/// keys of lists, editors and the terminal.
pub fn groups(locale: Locale, macos: bool, bindings: &[KeyBinding]) -> Vec<(String, Vec<Row>)> {
    let m = KeyName::Mod.label(locale, macos);
    let shift = KeyName::Shift.label(locale, macos);
    let alt = KeyName::Alt.label(locale, macos);
    let enter = KeyName::Enter.label(locale, macos);
    let esc = KeyName::Esc.label(locale, macos);
    let delete = KeyName::Delete.label(locale, macos);
    let (up, down, left, right) = ("\u{2191}", "\u{2193}", "\u{2190}", "\u{2192}");
    let r = |key: Key, keys: Vec<Vec<&str>>| row(locale, key, keys);
    let command_row = |c: Command| -> Option<Row> {
        let keys = command_keys::all_keys(c, bindings, locale, macos);
        (!keys.is_empty()).then(|| Row {
            label: match c {
                Command::SetStatus(_) => text(locale, Key::MenuSetStatus),
                c => c.menu_label(locale),
            },
            keys,
        })
    };

    let every = command_keys::every();
    let mut out: Vec<(String, Vec<Row>)> = Vec::new();
    for menu in MenuId::ALL {
        let mut rows: Vec<Row> = Vec::new();
        for c in every.iter().filter(|c| c.home() == Home::Menu(menu)) {
            if let Some(row) = command_row(*c)
                && !rows.iter().any(|r| r.label == row.label)
            {
                rows.push(row);
            }
        }
        // components-app.md 5: the menu bar's own keys end Help (Windows
        // and Linux; macOS has the system's).
        if menu == MenuId::Help && !macos {
            rows.push(r(Key::ShortcutsMenuBar, vec![vec![alt], vec!["F10"]]));
        }
        if !rows.is_empty() {
            out.push((text(locale, menu.title_key(macos)), rows));
        }
    }

    let lists = vec![
        r(
            Key::ShortcutsListMove,
            vec![vec![up], vec![down], vec!["K"], vec!["J"]],
        ),
        r(Key::ShortcutsListEnds, vec![vec!["Home"], vec!["End"]]),
        r(Key::ShortcutsListFold, vec![vec![left], vec![right]]),
        r(Key::CommonOpen, vec![vec![enter]]),
        r(Key::ShortcutsListPreview, vec![vec!["Space"]]),
        r(Key::TabOpenNew, vec![vec![m, enter]]),
        r(Key::TreeRename, vec![vec!["F2"], vec!["E"]]),
        r(Key::ShortcutsListStatus, vec![vec!["S"]]),
        r(Key::TreeMoveEpic, vec![vec!["M"]]),
        r(
            Key::ShortcutsListReorder,
            vec![vec![alt, up], vec![alt, down]],
        ),
        r(
            Key::CommonDelete,
            if macos {
                vec![vec![delete], vec![m, delete]]
            } else {
                vec![vec![delete]]
            },
        ),
        r(Key::ShortcutsListMenu, vec![vec![shift, "F10"]]),
    ];

    let mut editors = vec![
        r(Key::ShortcutsEditorSave, vec![vec![m, enter]]),
        r(Key::ShortcutsEditorCancel, vec![vec![esc]]),
    ];
    editors.extend(
        every
            .iter()
            .filter(|c| matches!(c, Command::Md(_)))
            .filter_map(|c| command_row(*c)),
    );

    // The terminal's own keys: what no menu group above lists already.
    let listed = |label: &str| {
        out.iter()
            .any(|(_, rows)| rows.iter().any(|r| r.label == label))
    };
    let mut terminal: Vec<Row> = Vec::new();
    for c in [
        Command::TerminalLarger,
        Command::TerminalSmaller,
        Command::ChatBrowser,
    ] {
        if let Some(row) = command_row(c)
            && !listed(&row.label)
        {
            terminal.push(row);
        }
    }

    out.push((text(locale, Key::ShortcutsGroupLists), lists));
    out.push((text(locale, Key::ShortcutsGroupEditors), editors));
    if !terminal.is_empty() {
        out.push((text(locale, Key::ShortcutsGroupTerminal), terminal));
    }
    out
}

/// The rows whose label matches `query` (case-insensitive, anywhere in
/// the label).
pub fn matching(rows: &[Row], query: &str) -> Vec<Row> {
    let query = query.trim().to_lowercase();
    rows.iter()
        .filter(|r| query.is_empty() || r.label.to_lowercase().contains(&query))
        .cloned()
        .collect()
}

/// The groups flow in columns 320 to 400 wide, as many as fit, 4 at most
/// (layout.md 4.2.2), 32 apart.
const COLUMN_MIN: f32 = 320.;
const COLUMN_MAX: f32 = 400.;
const COLUMN_GAP: f32 = 32.;
const COLUMNS: usize = 4;
/// A row, and a group's heading with the 4 under it; 24 between groups.
const ROW: f32 = 28.;
const HEADING: f32 = 20.;
const GROUP_GAP: f32 = 24.;

/// How many columns `width` holds, and how wide each is.
fn columns_in(width: f32) -> (usize, f32) {
    let fit = ((width + COLUMN_GAP) / (COLUMN_MIN + COLUMN_GAP)).floor() as usize;
    let n = fit.clamp(1, COLUMNS);
    let each = (width - COLUMN_GAP * (n - 1) as f32) / n as f32;
    (n, each.min(COLUMN_MAX).floor())
}

/// Splits groups `heights` high, in order and never cut, into at most `n`
/// columns so that the tallest is as short as possible: how many groups
/// each column takes.
fn flow(heights: &[f32], n: usize) -> Vec<usize> {
    let columns = |limit: f32| {
        let mut out: Vec<usize> = Vec::new();
        let mut used = f32::INFINITY;
        for h in heights {
            if used + GROUP_GAP + h <= limit {
                used += GROUP_GAP + h;
                *out.last_mut().expect("a column is open") += 1;
            } else {
                used = *h;
                out.push(1);
            }
        }
        out
    };
    // The tallest column is some run of groups: the smallest that does.
    let mut runs: Vec<f32> = Vec::new();
    for from in 0..heights.len() {
        let mut sum = -GROUP_GAP;
        for h in &heights[from..] {
            sum += GROUP_GAP + h;
            runs.push(sum);
        }
    }
    let tallest = heights.iter().copied().fold(0., f32::max);
    runs.retain(|run| *run >= tallest);
    runs.sort_by(f32::total_cmp);
    runs.into_iter()
        .map(columns)
        .find(|c| c.len() <= n)
        .unwrap_or_default()
}

pub struct ShortcutsPage {
    filter: Entity<InputState>,
    fit: Rc<RefCell<FitState>>,
    _sub: Subscription,
}

impl EventEmitter<PageEvent> for ShortcutsPage {}

impl ShortcutsPage {
    pub fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let locale = settings::locale(cx);
        let filter = cx
            .new(|cx| InputState::new(window, cx).placeholder(text(locale, Key::ShortcutsFilter)));
        // The filter is focused on open.
        filter.update(cx, |state, cx| state.focus(window, cx));
        let sub = cx.subscribe(&filter, |_, _, event: &InputEvent, cx| {
            if let InputEvent::Change = event {
                cx.notify();
            }
        });
        Self {
            filter,
            fit: Rc::default(),
            _sub: sub,
        }
    }
}

/// A group: its heading, then its rows.
fn group_el((name, rows): (String, Vec<Row>), t: &Tokens) -> Div {
    div()
        .flex()
        .flex_col()
        .child(
            type_scale::LABEL
                .el()
                .mb(px(4.))
                .text_color(t.text_secondary)
                .child(name),
        )
        .children(rows.into_iter().map(|row| {
            let keys = row.keys.iter().map(|keys| {
                let keys: Vec<&str> = keys.iter().map(String::as_str).collect();
                ui::kbd(&keys, t)
            });
            div()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(16.))
                .min_h(px(ROW))
                .child(
                    type_scale::UI
                        .el()
                        .flex_1()
                        .min_w_0()
                        .text_color(t.text_primary)
                        .child(row.label),
                )
                .child(
                    div()
                        .flex_none()
                        .flex()
                        .flex_row()
                        .gap(px(8.))
                        .children(keys),
                )
        }))
}

impl ShortcutsPage {
    fn filter_input(&self, t: &Tokens, cx: &App) -> Div {
        div()
            .h(px(28.))
            .px(px(8.))
            .flex()
            .items_center()
            .rounded(px(RADIUS_SM))
            .bg(t.bg_raised)
            .border(px(1.))
            .border_color(t.border_strong)
            .relative()
            .child(ui::typing_ring(
                self.filter.read(cx).focus_handle(cx),
                RADIUS_SM,
                false,
                t,
            ))
            .child(
                Input::new(&self.filter)
                    .appearance(false)
                    .px(px(0.))
                    .text_size(px(type_scale::UI.size)),
            )
    }

    /// One region, the groups in columns under the filter (layout.md
    /// 4.2.2); `None` when the page is stacked.
    fn render_fitted(
        &self,
        mut shown: Vec<(String, Vec<Row>)>,
        none: Option<Div>,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        let widths = ui::fitted::columns(GridPage::List)?;
        let (n, width) = columns_in(widths[0] - 2. * REGION_SIDE);
        let heights: Vec<f32> = shown
            .iter()
            .map(|(_, rows)| HEADING + ROW * rows.len() as f32)
            .collect();
        let columns = flow(&heights, n).into_iter().map(|count| {
            div()
                .w(px(width))
                .flex_none()
                .flex()
                .flex_col()
                .gap(px(GROUP_GAP))
                .children(shown.drain(..count).map(|group| group_el(group, t)))
        });
        let body = div()
            .pt(px(8.))
            .flex()
            .flex_row()
            .items_start()
            .gap(px(COLUMN_GAP))
            .children(columns)
            .children(none);
        let columns = vec![Column {
            width: widths[0],
            items: vec![Item::Region(Region {
                key: "shortcuts.groups",
                header: Some(self.filter_input(t, cx).into_any_element()),
                body: Some(body.into_any_element()),
                shape: Shape::FLEX,
            })],
        }];
        let head = ui::fitted::list_head(text(locale, Key::CmdShortcuts), None, t);
        ui::fitted::page(&self.fit, cx.entity_id(), "", head, columns, None, t)
    }
}

impl Render for ShortcutsPage {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let t = cx.global::<Tokens>().clone();
        let locale = settings::locale(cx);
        let query = self.filter.read(cx).value().to_string();
        let bindings: Vec<KeyBinding> = cx.key_bindings().borrow().bindings().cloned().collect();
        let mut shown = groups(locale, cfg!(target_os = "macos"), &bindings);
        for (_, rows) in &mut shown {
            *rows = matching(rows, &query);
        }
        shown.retain(|(_, rows)| !rows.is_empty());
        let none = || {
            type_scale::UI.el().text_color(t.text_tertiary).child(tr(
                locale,
                Key::ShortcutsNone,
                &[("query", Arg::Text(query.trim()))],
            ))
        };
        let empty = shown.is_empty();
        let page = self.render_fitted(shown.clone(), empty.then(none), locale, &t, cx);
        if let Some(page) = page {
            return page;
        }
        let column = ui::column()
            .child(
                type_scale::TITLE
                    .el()
                    .text_color(t.text_primary)
                    .child(text(locale, Key::CmdShortcuts)),
            )
            .child(self.filter_input(&t, cx).mt(px(16.)))
            .children(
                shown
                    .into_iter()
                    .map(|group| group_el(group, &t).mt(px(GROUP_GAP))),
            )
            .children(empty.then(|| none().mt(px(24.))));
        ui::page_scroll("shortcuts-page")
            .child(column)
            .into_any_element()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bindings(mac: bool) -> Vec<KeyBinding> {
        let mut all = crate::shell::key_bindings_for(mac);
        all.extend(crate::md_editor::bindings(mac));
        all
    }

    #[test]
    fn columns_are_320_to_400_wide_and_four_at_most() {
        assert_eq!(columns_in(932.), (2, 400.));
        assert_eq!(columns_in(1132.), (3, 356.));
        assert_eq!(columns_in(1612.), (4, 379.));
        assert_eq!(columns_in(2300.), (4, 400.));
        assert_eq!(columns_in(200.), (1, 200.));
    }

    #[test]
    fn groups_flow_in_order_with_the_tallest_column_as_short_as_possible() {
        // 100 + 24 + 100 beside 200 and 100 + 24 + 50.
        assert_eq!(flow(&[100., 100., 200., 100., 50.], 3), [2, 1, 2]);
        assert_eq!(flow(&[100., 100., 200.], 1), [3]);
        // Fewer groups than columns: one each.
        assert_eq!(flow(&[50., 80.], 4), [1, 1]);
        assert!(flow(&[], 3).is_empty());
    }

    /// One region at every fitted size, stacked in a narrow group.
    #[gpui::test]
    fn the_groups_take_the_page(cx: &mut gpui::TestAppContext) {
        for (size, fitted) in [
            ((1180., 840.), true),
            ((1660., 1020.), true),
            ((900., 840.), false),
        ] {
            let drawn = ui::fitted::test_support::draw(cx, size, ShortcutsPage::new);
            drawn.page.read_with(drawn.cx, |page, _| {
                let regions = page.fit.borrow().shown();
                assert_eq!(!regions.is_empty(), fitted);
                if fitted {
                    assert_eq!(regions, [vec!["shortcuts.groups"]]);
                }
            });
        }
    }

    #[test]
    fn every_row_has_keys_and_the_filter_matches_labels() {
        for locale in Locale::ALL {
            for macos in [false, true] {
                for (_, rows) in groups(locale, macos, &bindings(macos)) {
                    for row in rows {
                        assert!(
                            !row.keys.is_empty() && row.keys.iter().all(|k| !k.is_empty()),
                            "{} has no key",
                            row.label
                        );
                    }
                }
            }
        }
        let all: Vec<Row> = groups(Locale::En, false, &bindings(false))
            .into_iter()
            .flat_map(|(_, r)| r)
            .collect();
        let hits = matching(&all, "TERMINAL");
        assert!(hits.iter().any(|r| r.label == "Terminal"));
        assert!(!hits.iter().any(|r| r.label == "New topic"));
        assert!(matching(&all, "zzz").is_empty());
    }

    #[test]
    fn the_page_groups_by_menu_with_every_key_of_the_keymap() {
        let groups = groups(Locale::En, false, &bindings(false));
        let find = |label: &str| {
            groups
                .iter()
                .flat_map(|(_, r)| r)
                .find(|r| r.label == label)
                .cloned()
                .unwrap_or_else(|| panic!("{label} missing"))
        };
        let keys = |k: &[&[&str]]| -> Vec<Vec<String>> {
            k.iter()
                .map(|k| k.iter().map(|s| s.to_string()).collect())
                .collect()
        };
        assert_eq!(
            find("Search\u{2026}").keys,
            keys(&[&["Ctrl", "K"], &["Ctrl", "Shift", "K"]])
        );
        assert!(find("Terminal").keys.contains(&vec![
            "Ctrl".to_string(),
            "Shift".into(),
            "J".into()
        ]));
        assert_eq!(find("Close tab").keys, keys(&[&["Ctrl", "W"]]));
        assert_eq!(
            find("Reopen closed tab").keys,
            keys(&[&["Ctrl", "Shift", "T"]])
        );
        assert_eq!(
            find("Redo").keys,
            keys(&[&["Ctrl", "Shift", "Z"], &["Ctrl", "Y"]])
        );
        assert_eq!(find("Next tab").keys, keys(&[&["Ctrl", "Tab"]]));
        assert_eq!(
            find("Open document or memory\u{2026}").keys,
            keys(&[&["Ctrl", "D"]])
        );
        assert_eq!(
            find("Save the editor in focus").keys,
            keys(&[&["Ctrl", "Enter"]])
        );
        assert_eq!(find("Focus Projects").keys, keys(&[&["Ctrl", "1"]]));
        let names: Vec<&str> = groups.iter().map(|(k, _)| k.as_str()).collect();
        assert_eq!(&names[..4], ["File", "Edit", "View", "Go"]);
        assert!(names.contains(&"Lists and tree"));
    }
}
