//! The editor's overlays (components-editor.md 5): the selection bubble
//! over a pointer selection, the link popover (`Mod+K`), and the context
//! menu (`Shift+F10`, the menu key, a right click).

use acta_editor::{ListKind, Mark};
use acta_ui::component::input::{Escape, Input, InputEvent, InputState};
use gpui::prelude::FluentBuilder as _;
use gpui::{
    AnyElement, AppContext as _, Context, Entity, FocusHandle, InteractiveElement as _,
    IntoElement, KeyDownEvent, ParentElement as _, Pixels, Point, StatefulInteractiveElement as _,
    Styled as _, Subscription, Window, anchored, deferred, div, point,
};

use super::{Format, MdEditor};
use crate::i18n::{Key, KeyName, Locale, text};
use crate::icons::{Icon, icon};
use crate::settings;
use crate::theme::{RADIUS_MD, Tokens};
use crate::type_scale;
use crate::ui;
use crate::zoom::px;

/// The bubble's height and the room it needs above the selection.
const BUBBLE_H: f32 = 36.;
const BUBBLE_W: f32 = 4. + 4. * 28. + 3. * 2. + 9. + 4. * 28. + 3. * 2. + 12. + 4.;

/// Where the bubble goes: centred over the selection's first line, 8
/// above it, or 8 below its last line when fewer than 44 remain above
/// inside the page area (components-editor.md 5, Selection bubble).
pub(crate) fn bubble_origin(
    first_top: Pixels,
    last_bottom: Pixels,
    center_x: Pixels,
    area_top: Pixels,
) -> Point<Pixels> {
    let x = center_x - px(BUBBLE_W / 2.);
    let above = first_top - px(8. + BUBBLE_H);
    if first_top - area_top < px(44.) {
        point(x, last_bottom + px(8.))
    } else {
        point(x, above)
    }
}

/// The shortcut of a format, as `ui::tip_keys` shows it.
pub(crate) fn keys(f: Format, locale: Locale) -> Vec<&'static str> {
    let macos = cfg!(target_os = "macos");
    let m = KeyName::Mod.label(locale, macos);
    let shift = KeyName::Shift.label(locale, macos);
    match f {
        Format::Mark(Mark::Bold) => vec![m, "B"],
        Format::Mark(Mark::Italic) => vec![m, "I"],
        Format::Mark(Mark::Code) => vec![m, "E"],
        Format::Link => vec![m, "K"],
        Format::Heading(0) => vec![],
        Format::Heading(1) => vec![m, shift, "1"],
        Format::Heading(2) => vec![m, shift, "2"],
        Format::Heading(3) => vec![m, shift, "3"],
        Format::List(ListKind::Numbered) => vec![m, shift, "7"],
        Format::List(ListKind::Bulleted) => vec![m, shift, "8"],
        Format::List(ListKind::Task) => vec![m, shift, "9"],
        Format::Cut => vec![m, "X"],
        Format::Copy => vec![m, "C"],
        Format::Paste => vec![m, "V"],
        Format::PastePlain => vec![m, shift, "V"],
        Format::Source => vec![m, shift, "M"],
        _ => vec![],
    }
}

/// The label of a format (catalogue 10.4.21: the heading and list
/// commands reuse the slash menu's labels).
pub(crate) fn label(f: Format, locale: Locale, source_view: bool) -> String {
    let key = match f {
        Format::Mark(Mark::Bold) => Key::CmdMdBold,
        Format::Mark(Mark::Italic) => Key::CmdMdItalic,
        Format::Mark(Mark::Code) => Key::CmdMdCode,
        Format::Mark(Mark::Strike) => Key::CmdMdStrike,
        Format::Link => Key::CmdMdLink,
        Format::Heading(1) => Key::SlashH1,
        Format::Heading(2) => Key::SlashH2,
        Format::Heading(3) => Key::SlashH3,
        Format::Heading(_) => Key::SlashText,
        Format::List(ListKind::Bulleted) => Key::SlashBullets,
        Format::List(ListKind::Numbered) => Key::SlashNumbers,
        Format::List(ListKind::Task) => Key::SlashTasks,
        Format::Quote => Key::SlashQuote,
        Format::PastePlain => Key::CmdMdPastePlain,
        Format::Cut => Key::MdCut,
        Format::Copy => Key::MdCopy,
        Format::Paste => Key::MdPaste,
        Format::Source if source_view => Key::CmdMdSourceHide,
        Format::Source => Key::CmdMdSourceShow,
    };
    text(locale, key)
}

/// The bubble over the selection, when the frame shows it.
pub(crate) fn bubble(
    e: &mut MdEditor,
    t: &Tokens,
    window: &mut Window,
    cx: &mut Context<MdEditor>,
) -> Option<AnyElement> {
    let sel = e.draft.selection().range();
    if sel.is_empty() {
        return None;
    }
    let (first, last, center) = {
        let view = e.view.borrow();
        let f = &view.frame;
        let pos = |at: usize| {
            f.blocks
                .iter()
                .filter(|fb| fb.range.start <= at && at <= fb.range.end)
                .find_map(|fb| {
                    let leaf = f.leaves.get(fb.leaves.first()?)?;
                    let p = leaf.geometry.position_for_index(leaf.map.to_leaf(at));
                    Some((p, leaf.geometry.line_height(), fb.bounds.right()))
                })
        };
        let (a, h, right) = pos(sel.start)?;
        let (z, hz, _) = pos(sel.end).unwrap_or((a, h, right));
        let center = if (z.y - a.y).abs() < px(1.) {
            (a.x + z.x) / 2.
        } else {
            (a.x + right) / 2.
        };
        (a.y, z.y + hz, center)
    };
    // Out of view: no bubble.
    let mask = window.content_mask().bounds;
    if last < mask.top() || first > mask.bottom() {
        return None;
    }
    let locale = settings::locale(cx);
    let formats = e.draft.formats();
    let origin = bubble_origin(first, last, center, mask.top().max(px(0.)));
    let button =
        |id: &'static str, glyph: Icon, f: Format, on: bool, cx: &mut Context<MdEditor>| {
            ui::ghost_icon_button(id, glyph, 28., on, false, true, t)
                .tooltip(ui::tip_keys(label(f, locale, false), keys(f, locale)))
                .on_click(cx.listener(move |e, _, window, cx| {
                    e.bubble = false;
                    e.run(f, window, cx);
                }))
        };
    let rule = div().mx(px(4.)).w(px(1.)).h(px(16.)).bg(t.border_default);
    let turn = div()
        .id("md-bubble-turn")
        .flex()
        .flex_row()
        .items_center()
        .h(px(28.))
        .px(px(4.))
        .gap(px(2.))
        .rounded(px(4.))
        .when(formats.heading > 0, |d| d.bg(t.fill_selected))
        .hover(|s| s.bg(t.fill_hover))
        .child(icon(Icon::Heading, 16., t.text_secondary))
        .child(icon(Icon::ChevronDown, 12., t.text_secondary))
        .tooltip(ui::tip(text(locale, Key::MdTurnInto)))
        .on_click(cx.listener(move |e, ev: &gpui::ClickEvent, window, cx| {
            let at = ev.position();
            e.menu = Some(Menu::turn_into(point(at.x, at.y + px(16.)), window, cx));
            cx.notify();
        }));
    let bar = div()
        .id("md-bubble")
        .occlude()
        .flex()
        .flex_row()
        .items_center()
        .gap(px(2.))
        .h(px(BUBBLE_H))
        .p(px(4.))
        .bg(t.bg_overlay)
        .border(px(1.))
        .border_color(t.border_default)
        .rounded(px(RADIUS_MD))
        .shadow(vec![t.shadow_overlay()])
        .child(button(
            "md-b-bold",
            Icon::Bold,
            Format::Mark(Mark::Bold),
            formats.bold,
            cx,
        ))
        .child(button(
            "md-b-italic",
            Icon::Italic,
            Format::Mark(Mark::Italic),
            formats.italic,
            cx,
        ))
        .child(button(
            "md-b-code",
            Icon::Code,
            Format::Mark(Mark::Code),
            formats.code,
            cx,
        ))
        .child(button(
            "md-b-link",
            Icon::Link,
            Format::Link,
            formats.link,
            cx,
        ))
        .child(rule)
        .child(turn)
        .child(button(
            "md-b-list",
            Icon::List,
            Format::List(ListKind::Bulleted),
            formats.bullets,
            cx,
        ))
        .child(button(
            "md-b-tasks",
            Icon::ListChecks,
            Format::List(ListKind::Task),
            formats.tasks,
            cx,
        ))
        .child(button(
            "md-b-quote",
            Icon::TextQuote,
            Format::Quote,
            formats.quote,
            cx,
        ));
    Some(
        deferred(
            anchored()
                .position(origin)
                .snap_to_window_with_margin(px(8.))
                .child(crate::fade::fade("bubble-fade", e.fades.is_leaving(0), bar)),
        )
        .with_priority(1)
        .into_any_element(),
    )
}

// ---- the link popover ----

#[derive(Clone)]
pub(crate) struct LinkPopover {
    at: Point<Pixels>,
    /// With no selection: the link's text first.
    label: Option<Entity<InputState>>,
    url: Entity<InputState>,
    /// On an existing link: its destination, with Open and Remove link.
    existing: Option<String>,
    invalid: bool,
    _subs: std::rc::Rc<Vec<Subscription>>,
}

impl LinkPopover {
    pub(crate) fn new(e: &mut MdEditor, window: &mut Window, cx: &mut Context<MdEditor>) -> Self {
        let locale = settings::locale(cx);
        let existing = e.draft.link_at();
        let empty = e.draft.selection().is_empty() && existing.is_none();
        let url_value = existing.clone().unwrap_or_default();
        let url = cx.new(|cx| {
            InputState::new(window, cx)
                .placeholder(text(locale, Key::MdLinkPlaceholder))
                .default_value(url_value)
        });
        let label = empty.then(|| {
            cx.new(|cx| InputState::new(window, cx).placeholder(text(locale, Key::MdLinkText)))
        });
        let first = label.clone().unwrap_or_else(|| url.clone());
        first.update(cx, |s, cx| s.focus(window, cx));
        let mut subs = Vec::new();
        for input in [Some(url.clone()), label.clone()].into_iter().flatten() {
            subs.push(
                cx.subscribe_in(&input, window, |e, _, ev: &InputEvent, window, cx| {
                    if let InputEvent::PressEnter { .. } = ev {
                        e.submit_link(window, cx);
                    }
                }),
            );
        }
        let at = super::element::caret_point(e, window);
        LinkPopover {
            at: point(at.x, at.y + px(4.)),
            label,
            url,
            existing,
            invalid: false,
            _subs: std::rc::Rc::new(subs),
        }
    }

    pub(crate) fn render(
        &self,
        leaving: bool,
        t: &Tokens,
        cx: &mut Context<MdEditor>,
    ) -> AnyElement {
        let locale = settings::locale(cx);
        let input = |state: &Entity<InputState>| {
            div()
                .h(px(32.))
                .flex_1()
                .px(px(8.))
                .flex()
                .items_center()
                .rounded(px(4.))
                .border(px(1.))
                .border_color(if self.invalid {
                    t.danger
                } else {
                    t.border_default
                })
                .child(ui::role_input(Input::new(state), type_scale::UI))
        };
        let existing = self.existing.clone();
        let panel = crate::menu::panel("md-link", t)
            .w(px(360.))
            .max_w(px(360.))
            .p(px(8.))
            .gap(px(8.))
            .on_action(cx.listener(|e, _: &Escape, window, cx| {
                e.popover = None;
                e.focus(window, cx);
                cx.notify();
            }))
            .on_mouse_down_out(cx.listener(|e, _, _, cx| {
                e.popover = None;
                cx.notify();
            }))
            .children(self.label.as_ref().map(|l| div().flex().child(input(l))))
            .child(
                div()
                    .flex()
                    .flex_row()
                    .items_center()
                    .gap(px(8.))
                    .child(input(&self.url))
                    .when_some(existing, |row, url| {
                        row.child(
                            ui::button(
                                "md-link-open",
                                text(locale, Key::MdLinkOpen),
                                ui::Variant::Ghost,
                                false,
                                t,
                            )
                            .on_click(move |_, _, cx| {
                                if let Some(target) = acta_editor::commands::normalize_url(&url) {
                                    cx.open_url(&target);
                                }
                            }),
                        )
                        .child(
                            ui::button(
                                "md-link-remove",
                                text(locale, Key::MdLinkRemove),
                                ui::Variant::Ghost,
                                false,
                                t,
                            )
                            .on_click(cx.listener(|e, _, window, cx| e.remove_link(window, cx))),
                        )
                    }),
            )
            .when(self.invalid, |p| {
                p.child(
                    type_scale::SMALL
                        .el()
                        .text_color(t.danger)
                        .child(text(locale, Key::MdLinkInvalid)),
                )
            });
        deferred(
            anchored()
                .position(self.at)
                .snap_to_window_with_margin(px(8.))
                .child(crate::fade::fade("link-popover-fade", leaving, panel)),
        )
        .with_priority(2)
        .into_any_element()
    }
}

impl MdEditor {
    /// The popover's `Enter`: the address checked (a bare host gets
    /// `https://`; `mailto:` and `#slug` kept; anything else refused).
    fn submit_link(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(p) = &mut self.popover else {
            return;
        };
        let raw = p.url.read(cx).value().to_string();
        let label = p.label.as_ref().map(|l| l.read(cx).value().to_string());
        match acta_editor::commands::normalize_url(raw.trim()) {
            Some(url) => {
                let label = label.filter(|l| !l.trim().is_empty());
                self.link(url, label, window, cx);
            }
            None => {
                p.invalid = true;
                cx.notify();
            }
        }
    }
}

// ---- the context menu ----

/// The rows of the context menu, in order (`None` is a separator, a
/// `Some(Err(key))` a section label).
fn menu_rows(turn_only: bool) -> Vec<Option<Result<Format, Key>>> {
    let turn = [
        Format::Heading(0),
        Format::Heading(1),
        Format::Heading(2),
        Format::Heading(3),
        Format::List(ListKind::Bulleted),
        Format::List(ListKind::Numbered),
        Format::List(ListKind::Task),
        Format::Quote,
    ];
    if turn_only {
        return turn[..4].iter().map(|f| Some(Ok(*f))).collect();
    }
    let mut rows: Vec<Option<Result<Format, Key>>> =
        [Format::Cut, Format::Copy, Format::Paste, Format::PastePlain]
            .into_iter()
            .map(|f| Some(Ok(f)))
            .collect();
    rows.push(None);
    rows.extend(
        [
            Format::Mark(Mark::Bold),
            Format::Mark(Mark::Italic),
            Format::Mark(Mark::Code),
            Format::Link,
        ]
        .into_iter()
        .map(|f| Some(Ok(f))),
    );
    rows.push(None);
    rows.push(Some(Err(Key::MdTurnInto)));
    rows.extend(turn.into_iter().map(|f| Some(Ok(f))));
    rows
}

#[derive(Clone)]
pub(crate) struct Menu {
    at: Point<Pixels>,
    /// Only Text and the headings (the bubble's Turn into).
    turn_only: bool,
    highlight: usize,
    focus: FocusHandle,
}

impl Menu {
    pub(crate) fn new(at: Point<Pixels>, window: &mut Window, cx: &mut Context<MdEditor>) -> Self {
        let focus = cx.focus_handle();
        window.focus(&focus, cx);
        Menu {
            at,
            turn_only: false,
            highlight: 0,
            focus,
        }
    }

    fn turn_into(at: Point<Pixels>, window: &mut Window, cx: &mut Context<MdEditor>) -> Self {
        Menu {
            turn_only: true,
            ..Self::new(at, window, cx)
        }
    }

    fn actions(&self) -> Vec<Format> {
        menu_rows(self.turn_only)
            .into_iter()
            .filter_map(|r| r.and_then(Result::ok))
            .collect()
    }

    pub(crate) fn render(
        &self,
        e: &MdEditor,
        t: &Tokens,
        cx: &mut Context<MdEditor>,
    ) -> AnyElement {
        let locale = settings::locale(cx);
        let mut panel = crate::menu::panel("md-menu", t)
            .track_focus(&self.focus)
            .on_mouse_down_out(cx.listener(|e, _, _, cx| {
                e.menu = None;
                cx.notify();
            }))
            .on_key_down(cx.listener(move |e, ev: &KeyDownEvent, window, cx| {
                let Some(menu) = &mut e.menu else {
                    return;
                };
                let n = menu.actions().len();
                match ev.keystroke.key.as_str() {
                    "down" => menu.highlight = (menu.highlight + 1) % n,
                    "up" => menu.highlight = (menu.highlight + n - 1) % n,
                    "enter" | "space" => {
                        let f = menu.actions()[menu.highlight];
                        e.menu = None;
                        e.run(f, window, cx);
                    }
                    "escape" => {
                        e.menu = None;
                        e.focus(window, cx);
                    }
                    _ => return,
                }
                cx.stop_propagation();
                cx.notify();
            }));
        let mut ix = 0;
        for (row, r) in menu_rows(self.turn_only).into_iter().enumerate() {
            match r {
                None => panel = panel.child(crate::menu::separator(t)),
                Some(Err(key)) => {
                    panel = panel.child(
                        type_scale::LABEL
                            .el()
                            .px(px(8.))
                            .pt(px(4.))
                            .pb(px(2.))
                            .text_color(t.text_tertiary)
                            .child(text(locale, key)),
                    )
                }
                Some(Ok(f)) => {
                    let hint = keys(f, locale);
                    let trailing =
                        (!hint.is_empty()).then(|| ui::kbd_menu(&hint, t).into_any_element());
                    let item = crate::menu::item(
                        ("md-menu-row", row),
                        None,
                        label(f, locale, false),
                        trailing,
                        ix == self.highlight,
                        t,
                    )
                    .on_click(cx.listener(move |e, _, window, cx| {
                        e.menu = None;
                        e.run(f, window, cx);
                    }));
                    panel = panel.child(item);
                    ix += 1;
                }
            }
        }
        deferred(
            anchored()
                .position(self.at)
                .snap_to_window_with_margin(px(8.))
                .child(crate::fade::fade(
                    "insert-menu-fade",
                    e.fades.is_leaving(2),
                    panel,
                )),
        )
        .with_priority(2)
        .into_any_element()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_bubble_goes_below_when_the_top_is_near() {
        let at = bubble_origin(px(300.), px(340.), px(400.), px(100.));
        assert_eq!(at.y, px(300. - 8. - BUBBLE_H));
        assert_eq!(at.x, px(400. - BUBBLE_W / 2.));
        let at = bubble_origin(px(130.), px(170.), px(400.), px(100.));
        assert_eq!(at.y, px(178.));
    }

    #[test]
    fn the_context_menu_lists_the_spec_order() {
        let rows = menu_rows(false);
        let acts: Vec<Format> = rows.iter().filter_map(|r| r.and_then(Result::ok)).collect();
        assert_eq!(acts.len(), 16);
        assert_eq!(acts[0], Format::Cut);
        assert_eq!(acts[3], Format::PastePlain);
        assert_eq!(acts[7], Format::Link);
        assert_eq!(acts[8], Format::Heading(0));
        assert_eq!(acts[15], Format::Quote);
        assert_eq!(menu_rows(true).len(), 4);
    }
}
