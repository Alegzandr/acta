//! Small pieces of docs/design/components.md 5 shared by several views.

pub mod fitted;
pub mod page_grid;

use crate::zoom::px;
use acta_core::model::{Author, Status};
use acta_ui::component::input::{Input, InputState};
use gpui::prelude::FluentBuilder as _;
use gpui::{
    BoxShadow, Div, ElementId, FocusHandle, Focusable as _, Hsla, InteractiveElement, IntoElement,
    ParentElement, SharedString, Stateful, StatefulInteractiveElement, Styled, Svg, div,
    transparent_black,
};

use crate::i18n::Key;
use crate::icons::{Icon, icon};
use crate::theme::{RADIUS_LG, RADIUS_MD, RADIUS_SM, RADIUS_XS, Tokens};
use crate::type_scale;

/// The keyboard focus ring of docs/design/components.md 5, drawn inside
/// the element's edge: a 2px `focus.ring` band, so it takes no layout
/// space and is never clipped by a parent. `gap` adds a 1px band of
/// `bg.base` inside it, for a control whose own fill is the accent.
pub fn ring_shadow(t: &Tokens, gap: bool) -> Vec<BoxShadow> {
    let ring = gpui::BoxShadow::new(px(0.), px(0.), t.focus_ring)
        .spread_radius(px(2.))
        .inset();
    if gap {
        let under = gpui::BoxShadow::new(px(0.), px(0.), t.bg_base)
            .spread_radius(px(3.))
            .inset();
        vec![under, ring]
    } else {
        vec![ring]
    }
}

/// Where typing goes (docs/design/components.md 5, Text input): while
/// `focus` holds the caret, the 2px `focus.ring` inside the edge of the
/// box this is a child of, and a flat 3px `accent.subtle` halo outside
/// it, for pointer focus too. The box is `relative` with a 1px border;
/// nothing here takes layout space. An `invalid` box keeps its own border.
pub fn typing_ring(
    focus: FocusHandle,
    radius: f32,
    invalid: bool,
    t: &Tokens,
) -> impl IntoElement + use<> {
    const HALO: f32 = 3.;
    let (ring, halo) = (t.focus_ring, t.accent_subtle);
    let band = |bounds, radius: f32, width: f32, color| {
        gpui::quad(
            bounds,
            px(radius),
            transparent_black(),
            px(width),
            color,
            gpui::BorderStyle::Solid,
        )
    };
    gpui::canvas(
        |_, _, _| {},
        move |bounds, (), window, _| {
            if !focus.is_focused(window) {
                return;
            }
            window.paint_quad(band(bounds.dilate(px(HALO)), radius + HALO, HALO, halo));
            if !invalid {
                window.paint_quad(band(bounds, radius, 2., ring));
            }
        },
    )
    .absolute()
    .inset(px(-1.))
}

/// The box of a text input (components.md 5, Text input), with the ring and
/// the halo of [`typing_ring`]; its height and what it holds are the
/// caller's.
pub fn typing_box(focus: FocusHandle, invalid: bool, t: &Tokens) -> Div {
    div()
        .relative()
        .px(px(8.))
        .rounded(px(RADIUS_SM))
        .bg(t.bg_raised)
        .border(px(1.))
        .border_color(if invalid { t.danger } else { t.border_strong })
        .child(typing_ring(focus, RADIUS_SM, invalid, t))
}

/// An input in its own box, with the ring and the halo of [`typing_ring`].
pub fn boxed_input(state: &gpui::Entity<InputState>, t: &Tokens, cx: &gpui::App) -> Div {
    // The ring stands on the box's edge: 1px in for `typing_ring`'s border.
    div().relative().child(Input::new(state)).child(
        div().absolute().inset(px(1.)).child(typing_ring(
            state.focus_handle(cx),
            RADIUS_SM,
            false,
            t,
        )),
    )
}

/// Where the keyboard goes when the rows of a list, one focus handle each,
/// become `new`: it was on the row `at` of `old`. It stays on its record;
/// a record gone leaves it to the row in its place, or to the last one.
/// `None` when the handle at `at` is still right.
pub fn row_after<T: PartialEq>(old: &[T], new: &[T], at: usize) -> Option<usize> {
    let was = old.get(at)?;
    if new.get(at) == Some(was) {
        return None;
    }
    let last = new.len().checked_sub(1).filter(|last| at > *last);
    new.iter().position(|row| row == was).or(last)
}

/// Make a control a tab stop that shows the focus ring for keyboard focus
/// only (not after a click). `Enter` and `Space` activate it like a click.
pub fn focusable<E: StatefulInteractiveElement + Styled>(el: E, t: &Tokens, gap: bool) -> E {
    let ring = ring_shadow(t, gap);
    el.tab_index(0).focus_visible(move |s| s.shadow(ring))
}

/// The focus ring around a control that tracks its own focus handle (the
/// settings controls): 2px `focus.ring`, 1px outside the control's edge,
/// radius plus 1 outside it, shown for keyboard focus only. It takes no
/// layout space.
pub fn focus_ring(
    id: &'static str,
    handle: &FocusHandle,
    radius: f32,
    t: &Tokens,
) -> Stateful<Div> {
    let ring = t.focus_ring;
    div()
        .id(id)
        .track_focus(handle)
        .tab_index(0)
        .m(px(-3.))
        .p(px(1.))
        .border(px(2.))
        .border_color(transparent_black())
        .rounded(px(radius + 3.))
        .focus_visible(move |style| style.border_color(ring))
}

/// A one-line tooltip (docs/design/components.md 5, Tooltip): `bg.overlay`,
/// 1px `border.default`, `radius.md`, `shadow.overlay`, padding 4 x 8,
/// `type.small` `text.primary`. Built with [`tip`].
pub struct Tip(SharedString);

impl gpui::Render for Tip {
    fn render(&mut self, _: &mut gpui::Window, cx: &mut gpui::Context<Self>) -> impl IntoElement {
        let t = cx.global::<Tokens>();
        let tip = type_scale::SMALL
            .el()
            .px(px(8.))
            .py(px(4.))
            .bg(t.bg_overlay)
            .border(px(1.))
            .border_color(t.border_default)
            .rounded(px(RADIUS_MD))
            .shadow(vec![t.shadow_overlay()])
            .text_color(t.text_primary)
            .child(self.0.clone());
        crate::fade::fade_in("tip-fade", tip)
    }
}

/// The builder `.tooltip()` takes, for a tooltip reading `text`.
pub fn tip(
    text: impl Into<SharedString>,
) -> impl Fn(&mut gpui::Window, &mut gpui::App) -> gpui::AnyView + 'static {
    let text = text.into();
    move |_, cx| {
        use gpui::AppContext as _;
        let text = text.clone();
        cx.new(|_| Tip(text)).into()
    }
}

/// The tooltip of every `ellipsis` button: "More" (menus.md 4.10.6).
/// Not shown while the button's menu is open (components.md 5, Tooltip).
pub fn more_tip(
    cx: &gpui::App,
) -> impl Fn(&mut gpui::Window, &mut gpui::App) -> gpui::AnyView + 'static {
    tip(crate::i18n::text(
        crate::settings::locale(cx),
        Key::CommonMore,
    ))
}

/// A tooltip with its shortcut as kbd hints after the label
/// (docs/design/components.md 5, Tooltip).
pub struct TipKeys(SharedString, Vec<SharedString>);

impl gpui::Render for TipKeys {
    fn render(&mut self, _: &mut gpui::Window, cx: &mut gpui::Context<Self>) -> impl IntoElement {
        let t = cx.global::<Tokens>();
        let tip = type_scale::SMALL
            .el()
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .px(px(8.))
            .py(px(4.))
            .whitespace_nowrap()
            .bg(t.bg_overlay)
            .border(px(1.))
            .border_color(t.border_default)
            .rounded(px(RADIUS_MD))
            .shadow(vec![t.shadow_overlay()])
            .text_color(t.text_primary)
            .child(self.0.clone())
            .child(kbd(
                &self.1.iter().map(|k| k.as_ref()).collect::<Vec<&str>>(),
                t,
            ));
        crate::fade::fade_in("tip-fade", tip)
    }
}

/// The builder `.tooltip()` takes, for `text` and its `keys`.
pub fn tip_keys<K: Into<SharedString>>(
    text: impl Into<SharedString>,
    keys: Vec<K>,
) -> impl Fn(&mut gpui::Window, &mut gpui::App) -> gpui::AnyView + 'static {
    let text = text.into();
    let keys: Vec<SharedString> = keys.into_iter().map(Into::into).collect();
    move |_, cx| {
        use gpui::AppContext as _;
        let (text, keys) = (text.clone(), keys.clone());
        cx.new(|_| TipKeys(text, keys)).into()
    }
}

/// Keyboard shortcut hint: each key in its own 18-high box, `type.small`
/// with `tnum` in `text.tertiary`, 2 apart (docs/design/components.md 5, kbd).
pub fn kbd(keys: &[&str], tokens: &Tokens) -> Div {
    kbd_in(keys, tokens).text_color(tokens.text_tertiary)
}

/// The kbd hint on a row that can be highlighted (a palette row):
/// `text.secondary` while highlighted, where `text.tertiary` falls under
/// AA on `fill.selected` (menus.md 4.10.5).
pub fn kbd_on(keys: &[&str], highlighted: bool, tokens: &Tokens) -> Div {
    kbd_in(keys, tokens).text_color(if highlighted {
        tokens.text_secondary
    } else {
        tokens.text_tertiary
    })
}

/// The kbd hint inside a menu item: its text takes the item's hint colour
/// (`menu::item`), which turns `text.secondary` on the highlighted row.
pub fn kbd_menu(keys: &[&str], tokens: &Tokens) -> Div {
    kbd_in(keys, tokens)
}

fn kbd_in(keys: &[&str], tokens: &Tokens) -> Div {
    div()
        .flex()
        .flex_row()
        .flex_shrink_0()
        .gap(px(2.))
        .children(keys.iter().map(|key| {
            type_scale::SMALL
                .el()
                .font_features(type_scale::tabular())
                .h(px(18.))
                .min_w(px(18.))
                .px(px(4.))
                .flex()
                .items_center()
                .justify_center()
                .rounded(px(RADIUS_XS))
                .border(px(1.))
                .border_color(tokens.border_default)
                .child(key.to_string())
        }))
}

/// The kbd hint inside a primary button (components.md 5, kbd): no border,
/// `text.on-accent` at weight 400.
pub fn kbd_on_accent(keys: &[&str], tokens: &Tokens) -> Div {
    div()
        .flex()
        .flex_row()
        .flex_shrink_0()
        .gap(px(2.))
        .children(keys.iter().map(|key| {
            type_scale::SMALL
                .el()
                .font_features(type_scale::tabular())
                .h(px(18.))
                .min_w(px(18.))
                .px(px(4.))
                .flex()
                .items_center()
                .justify_center()
                .text_color(tokens.text_on_accent)
                .child(key.to_string())
        }))
}

/// A ghost icon button (docs/design/components.md 5, Button): `size` is 28, or 24 compact.
/// `selected` is the active state of a tool-window toggle. In an inactive
/// window its icon drops to `text.tertiary` (docs/design/layout.md 4.3).
pub fn ghost_icon_button(
    id: impl Into<SharedString>,
    glyph: Icon,
    size: f32,
    selected: bool,
    disabled: bool,
    window_active: bool,
    tokens: &Tokens,
) -> Stateful<Div> {
    let color = if disabled {
        tokens.text_disabled
    } else if !window_active {
        tokens.text_tertiary
    } else if selected {
        tokens.text_primary
    } else {
        tokens.text_secondary
    };
    let id: SharedString = id.into();
    // A selected control keeps its selected fill under the pointer: hover
    // (6%) never reads as less than selected (9%).
    let hover = if selected {
        tokens.fill_selected
    } else {
        tokens.fill_hover
    };
    let (pressed, primary) = (tokens.fill_pressed, tokens.text_primary);
    let glyph = icon(glyph, 16., color).when(!disabled, |this| {
        this.group_hover(id.clone(), move |style| style.text_color(primary))
    });
    let el = div()
        .id(id.clone())
        .group(id)
        .flex()
        .flex_shrink_0()
        .items_center()
        .justify_center()
        .size(px(size))
        .rounded(px(RADIUS_SM))
        .when(selected, |this| this.bg(tokens.fill_selected))
        .when(!disabled, |this| {
            this.hover(move |style| style.bg(hover))
                .active(move |style| style.bg(pressed))
        })
        .child(glyph);
    if disabled {
        el
    } else {
        focusable(el, tokens, false)
    }
}

/// A ghost control as tall as its bar, padding 0 x 8 (status bar items).
/// `id` is also the hover group, for an icon that follows the label.
pub fn bar_item(id: &'static str, tokens: &Tokens) -> Stateful<Div> {
    let (hover, text) = (tokens.fill_hover, tokens.text_secondary);
    let el = div()
        .id(id)
        .group(id)
        .flex()
        .flex_row()
        .items_center()
        .gap(px(8.))
        .h_full()
        .px(px(8.))
        .hover(move |style| style.bg(hover).text_color(text));
    focusable(el, tokens, false)
}

/// The glyph of a topic status (docs/design/color.md 2.3): a distinct
/// interior per status, so it never relies on colour.
pub fn status_icon(status: Status) -> Icon {
    match status {
        Status::Draft => Icon::CircleDashed,
        Status::Planned => Icon::Circle,
        Status::Active => Icon::CircleDot,
        Status::Blocked => Icon::CirclePause,
        Status::Done => Icon::CircleCheck,
        Status::Dropped => Icon::CircleSlash,
    }
}

pub fn status_color(status: Status, tokens: &Tokens) -> Hsla {
    match status {
        Status::Draft | Status::Dropped => tokens.text_tertiary,
        Status::Planned => tokens.text_secondary,
        Status::Active => tokens.accent,
        Status::Blocked => tokens.warning,
        Status::Done => tokens.success,
    }
}

pub fn status_key(status: Status) -> Key {
    match status {
        Status::Draft => Key::StatusDraft,
        Status::Planned => Key::StatusPlanned,
        Status::Active => Key::StatusActive,
        Status::Blocked => Key::StatusBlocked,
        Status::Done => Key::StatusDone,
        Status::Dropped => Key::StatusDropped,
    }
}

pub fn status_glyph(status: Status, size: f32, tokens: &Tokens) -> Svg {
    icon(status_icon(status), size, status_color(status, tokens))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Variant {
    Primary,
    Secondary,
    Ghost,
    /// A ghost button in `danger`, for what deletes for good.
    GhostDanger,
}

/// A text button (docs/design/components.md 5, Button): 28 high, padding
/// 0 x 12, `radius.sm`. Never changes size between states.
pub fn button(
    id: impl Into<ElementId>,
    label: impl Into<SharedString>,
    variant: Variant,
    disabled: bool,
    tokens: &Tokens,
) -> Stateful<Div> {
    button_inner(id.into(), None, label.into(), variant, disabled, tokens)
}

/// A [`button`] with a leading glyph of 14, in the label's colour role
/// (`text.secondary` on a secondary or ghost button).
pub fn button_icon(
    id: impl Into<ElementId>,
    glyph: Icon,
    label: impl Into<SharedString>,
    variant: Variant,
    disabled: bool,
    tokens: &Tokens,
) -> Stateful<Div> {
    let color = match (variant, disabled) {
        (_, true) => tokens.text_disabled,
        (Variant::Primary, false) => tokens.text_on_accent,
        (Variant::GhostDanger, false) => tokens.danger,
        _ => tokens.text_secondary,
    };
    button_inner(
        id.into(),
        Some(icon(glyph, 14., color)),
        label.into(),
        variant,
        disabled,
        tokens,
    )
}

fn button_inner(
    id: ElementId,
    lead: Option<Svg>,
    label: SharedString,
    variant: Variant,
    disabled: bool,
    tokens: &Tokens,
) -> Stateful<Div> {
    let role = if variant == Variant::Primary {
        type_scale::UI_STRONG
    } else {
        type_scale::UI
    };
    let t = tokens;
    let base = role
        .el()
        .id(id)
        .flex()
        .flex_row()
        .flex_shrink_0()
        .items_center()
        .gap(px(8.))
        .h(px(28.))
        .px(px(12.))
        .rounded(px(RADIUS_SM))
        .children(lead)
        .child(label);
    let base = if disabled {
        base
    } else {
        focusable(base, t, variant == Variant::Primary)
    };
    match (variant, disabled) {
        (Variant::Primary, false) => {
            let (hover, pressed) = (t.accent_hover, t.accent_pressed);
            base.bg(t.accent)
                .text_color(t.text_on_accent)
                .hover(move |s| s.bg(hover))
                .active(move |s| s.bg(pressed))
        }
        (Variant::Primary, true) => base.bg(t.fill_selected).text_color(t.text_disabled),
        (Variant::Secondary, false) => {
            let (hover, pressed) = (t.fill_hover, t.fill_pressed);
            base.border(px(1.))
                .border_color(t.border_strong)
                .text_color(t.text_primary)
                .hover(move |s| s.bg(hover))
                .active(move |s| s.bg(pressed))
        }
        (Variant::Secondary, true) => base
            .border(px(1.))
            .border_color(t.border_default)
            .text_color(t.text_disabled),
        (Variant::Ghost, false) => {
            let (hover, pressed, primary) = (t.fill_hover, t.fill_pressed, t.text_primary);
            base.text_color(t.text_secondary)
                .hover(move |s| s.bg(hover).text_color(primary))
                .active(move |s| s.bg(pressed))
        }
        (Variant::GhostDanger, false) => {
            let (hover, pressed) = (t.fill_hover, t.fill_pressed);
            base.text_color(t.danger)
                .hover(move |s| s.bg(hover))
                .active(move |s| s.bg(pressed))
        }
        (Variant::Ghost | Variant::GhostDanger, true) => base.text_color(t.text_disabled),
    }
}

/// The author mark of a timeline entry or knowledge row (docs/design/
/// components-records.md 5): a circle with the initial for the human, a
/// square with a prompt chevron for Claude Code. Shape, not colour.
/// The unread dot: 6, `accent` (components.md 5, list / tree row).
pub fn unread_dot(t: &Tokens) -> Div {
    div()
        .flex_shrink_0()
        .size(px(6.))
        .rounded(px(3.))
        .bg(t.accent)
}

pub fn author_mark(author: Author, human_initial: &str, tokens: &Tokens) -> Div {
    let mark = div()
        .flex()
        .flex_shrink_0()
        .items_center()
        .justify_center()
        .size(px(20.));
    match author {
        Author::Human => mark
            .rounded_full()
            .bg(tokens.fill_selected)
            .text_size(px(type_scale::LABEL.size))
            .line_height(px(type_scale::LABEL.line))
            .font_weight(type_scale::LABEL.weight)
            .text_color(tokens.text_primary)
            .child(human_initial.to_owned()),
        Author::Claude => mark
            .rounded(px(RADIUS_XS))
            .border(px(1.))
            .border_color(tokens.border_strong)
            .child(icon(Icon::ChevronRight, 12., tokens.text_secondary)),
    }
}

/// A filter dropdown (docs/design/components.md 5): a compact ghost at rest,
/// "Kind: All" and its chevron; the filter chip's look once `set`, with an
/// `x` that resets this filter alone, as `Backspace` does. The caller opens
/// the menu.
pub fn filter_dropdown(
    id: &'static str,
    label: impl Into<SharedString>,
    set: bool,
    clear_tip: String,
    clear: impl Fn(&mut gpui::Window, &mut gpui::App) + Clone + 'static,
    t: &Tokens,
) -> Stateful<Div> {
    let (hover, pressed, primary) = (t.fill_hover, t.fill_pressed, t.text_primary);
    let el = focusable(type_scale::UI.el().id(id), t, false)
        .debug_selector(move || id.into())
        .relative()
        .flex()
        .flex_row()
        .flex_none()
        .items_center()
        .gap(px(4.))
        .h(px(24.))
        .px(px(8.))
        .rounded(px(RADIUS_SM))
        .child(label.into())
        .child(icon(
            Icon::ChevronDown,
            14.,
            // On the chip's fill, tertiary is too faint (color.md 2.2).
            if set {
                t.text_secondary
            } else {
                t.text_tertiary
            },
        ));
    if !set {
        return el
            .text_color(t.text_secondary)
            .hover(move |s| s.bg(hover).text_color(primary))
            .active(move |s| s.bg(pressed));
    }
    let on_x = clear.clone();
    el.pr(px(4.))
        .bg(t.fill_selected)
        .text_color(t.text_primary)
        .on_key_down(move |event: &gpui::KeyDownEvent, window, cx| {
            if event.keystroke.key == "backspace" && !event.keystroke.modifiers.modified() {
                clear(window, cx);
                cx.stop_propagation();
            }
        })
        .child(
            ghost_icon_button(format!("{id}-clear"), Icon::X, 16., false, false, true, t)
                .tooltip(tip(clear_tip))
                .on_click(move |_, window, cx| {
                    on_x(window, cx);
                    cx.stop_propagation();
                }),
        )
}

/// A 14 glyph in the 16 its text stands 8 after, so that the lines under
/// it start on the 24 of the grid (layout.md 4.1).
pub fn glyph_column(glyph: impl IntoElement) -> Div {
    div()
        .w(px(16.))
        .flex_none()
        .flex()
        .justify_center()
        .child(glyph)
}

/// A shown column with nothing for this row (components.md 5, Empty table
/// cell).
pub fn empty_cell(tokens: &Tokens) -> Div {
    type_scale::SMALL
        .el()
        .text_color(tokens.text_tertiary)
        .child("\u{2013}")
}

/// A Notice (docs/design/components.md 5): the one inline message.
pub fn notice(
    glyph: Option<(Icon, Hsla)>,
    message: impl Into<SharedString>,
    tokens: &Tokens,
) -> Div {
    notice_frame(glyph, tokens).child(
        type_scale::UI
            .el()
            .flex_1()
            .min_w_0()
            .py(px(4.))
            .text_color(tokens.text_primary)
            .child(message.into()),
    )
}

/// The notice's frame and icon, for a message the caller builds (one with
/// a link inside it, or several lines).
pub fn notice_frame(glyph: Option<(Icon, Hsla)>, tokens: &Tokens) -> Div {
    div()
        .flex()
        .flex_row()
        .items_start()
        .gap(px(8.))
        .w_full()
        .px(px(12.))
        .py(px(6.))
        .rounded(px(RADIUS_LG))
        .bg(tokens.bg_raised)
        .border(px(1.))
        .border_color(tokens.border_subtle)
        // Icon, message and actions share a 28 first line, so a message
        // that wraps keeps its icon on the first line and a one-line
        // message stays level with the ghost actions.
        .children(glyph.map(|(glyph, color)| {
            div()
                .flex_shrink_0()
                .h(px(28.))
                .flex()
                .items_center()
                .child(icon(glyph, 16., color))
        }))
}

/// The checkbox of components.md 5: 16, `radius.xs`, `border.strong`;
/// checked, `accent` with a `check` in `text.on-accent`. The caller makes
/// its row the control.
pub fn checkbox(checked: bool, t: &Tokens) -> Div {
    div()
        .size(px(16.))
        .flex_shrink_0()
        .flex()
        .items_center()
        .justify_center()
        .rounded(px(crate::theme::RADIUS_XS))
        .when(checked, |this| {
            this.bg(t.accent)
                .child(icon(Icon::Check, 12., t.text_on_accent))
        })
        .when(!checked, |this| {
            this.border(px(1.)).border_color(t.border_strong)
        })
}

/// A checkbox standing for several, some of them ticked (an epic in the
/// handover's tree): the checked box with `minus` for `check`.
pub fn checkbox_mixed(t: &Tokens) -> Div {
    div()
        .size(px(16.))
        .flex_shrink_0()
        .flex()
        .items_center()
        .justify_center()
        .rounded(px(crate::theme::RADIUS_XS))
        .bg(t.accent)
        .child(icon(Icon::Minus, 12., t.text_on_accent))
}

/// The header of a page section ("Current state", "Description",
/// "Knowledge", "Timeline", "Overview"): `type.ui-strong` in
/// `text.secondary`, one step under the title and over the rows
/// (typography.md 3.2).
pub fn section_header(text: impl Into<SharedString>, tokens: &Tokens) -> Div {
    type_scale::UI_STRONG
        .el()
        .text_color(tokens.text_secondary)
        .child(text.into())
}

/// How a section's fold toggle is drawn (components-records.md 5, Section
/// fold).
#[derive(Clone, Copy, Debug, Default)]
pub struct FoldLook {
    pub folded: bool,
    /// The toggle has the keyboard: `chevron-up` shows on an unfolded one.
    pub focused: bool,
    /// Another process wrote inside the folded section.
    pub unread: bool,
}

/// The fold toggle of a section header: one ghost hit target over the
/// label, the count that follows it, the unread dot and a 14 chevron 4
/// after them in `text.tertiary`. Unfolded at rest it is the plain header;
/// hover or focus shows `chevron-up` and lifts the label to `text.primary`;
/// folded, `chevron-down` always shows. No fill but the pressed one; the
/// 2px ring for keyboard focus. The chevron is drawn after the text, so
/// revealing it moves nothing. `tip_text` is the accessible name
/// ("Collapse Timeline"), also the tooltip. The caller makes it a tab stop
/// with its focus handle (a block of the page, or [`focusable`]).
pub fn fold_toggle(
    id: impl Into<SharedString>,
    label: impl Into<SharedString>,
    count: Option<String>,
    look: FoldLook,
    tip_text: String,
    tokens: &Tokens,
) -> Stateful<Div> {
    let id: SharedString = id.into();
    let (primary, pressed) = (tokens.text_primary, tokens.fill_pressed);
    let lifted = look.focused && !look.folded;
    let chevron = if look.folded {
        Icon::ChevronDown
    } else {
        Icon::ChevronUp
    };
    div()
        .id(id.clone())
        .group(id.clone())
        .relative()
        .flex()
        .flex_row()
        .flex_shrink_0()
        .items_center()
        .h(px(28.))
        .px(px(4.))
        .mx(px(-4.))
        .rounded(px(RADIUS_SM))
        .active(move |s| s.bg(pressed))
        .tooltip(tip(tip_text))
        .child(
            type_scale::UI_STRONG
                .el()
                .text_color(if lifted {
                    primary
                } else {
                    tokens.text_secondary
                })
                .group_hover(id.clone(), move |s| s.text_color(primary))
                .child(label.into()),
        )
        .children(count.map(|count| {
            type_scale::SMALL
                .el()
                .ml(px(8.))
                .text_color(tokens.text_tertiary)
                .font_features(type_scale::tabular())
                .child(count)
        }))
        .when(look.folded && look.unread, |this| {
            this.child(unread_dot(tokens).ml(px(8.)))
        })
        .child(
            div()
                .ml(px(4.))
                .size(px(14.))
                .flex_shrink_0()
                .when(!look.folded && !look.focused, |this| {
                    this.invisible().group_hover(id.clone(), |s| s.visible())
                })
                .child(icon(chevron, 14., tokens.text_tertiary)),
        )
}

/// A [`fold_toggle`] the keyboard reaches, for a page that is not a record
/// page: `Enter`, `Space` or a click toggles, `Left` folds, `Right`
/// unfolds; `set` is told which.
#[allow(clippy::too_many_arguments)]
pub fn section_fold(
    id: impl Into<SharedString>,
    handle: &FocusHandle,
    label: String,
    count: Option<String>,
    folded: bool,
    locale: crate::i18n::Locale,
    t: &Tokens,
    window: &gpui::Window,
    set: impl Fn(bool, &mut gpui::Window, &mut gpui::App) + 'static,
) -> Stateful<Div> {
    use crate::i18n::{Arg, Key, tr};
    let key = if folded {
        Key::SectionUnfold
    } else {
        Key::SectionFold
    };
    let tip = tr(locale, key, &[("section", Arg::Text(&label))]);
    let look = FoldLook {
        folded,
        focused: handle.is_focused(window),
        unread: false,
    };
    let set = std::rc::Rc::new(set);
    let click = std::rc::Rc::clone(&set);
    focusable(fold_toggle(id, label, count, look, tip, t), t, false)
        .track_focus(handle)
        .on_click(move |_, window, cx| click(!folded, window, cx))
        .on_key_down(move |event, window, cx| {
            if event.keystroke.modifiers.modified() {
                return;
            }
            let to = match event.keystroke.key.as_str() {
                "enter" | "space" => !folded,
                "left" => true,
                "right" => false,
                _ => return,
            };
            set(to, window, cx);
            cx.stop_propagation();
        })
}

/// A section label (`type.label`, `text.secondary`): "Current state",
/// "Knowledge", "Timeline".
pub fn label(text: impl Into<SharedString>, tokens: &Tokens) -> Div {
    type_scale::LABEL
        .el()
        .text_color(tokens.text_secondary)
        .child(text.into())
}

/// One segment of a segmented control (docs/design/components.md 5).
pub fn segment(
    id: impl Into<ElementId>,
    label: impl Into<SharedString>,
    selected: bool,
    tokens: &Tokens,
) -> Stateful<Div> {
    let role = if selected {
        type_scale::UI_STRONG
    } else {
        type_scale::UI
    };
    let hover = tokens.fill_hover;
    let el = role.el().id(id.into());
    focusable(el, tokens, false)
        .flex()
        .items_center()
        .h_full()
        .px(px(12.))
        .text_color(if selected {
            tokens.text_primary
        } else {
            tokens.text_secondary
        })
        .when(selected, |this| this.bg(tokens.fill_selected))
        .when(!selected, |this| this.hover(move |style| style.bg(hover)))
        .child(label.into())
}

/// The outline of a segmented control, holding its segments.
pub fn segmented(tokens: &Tokens) -> Div {
    // Sized to its segments, never stretched by a column (M7 S15).
    div()
        .flex()
        .flex_row()
        .flex_none()
        .self_start()
        .h(px(28.))
        .rounded(px(RADIUS_SM))
        .border(px(1.))
        .border_color(tokens.border_strong)
        .overflow_hidden()
}

/// The measure (typography.md 3.3): running prose never wraps wider than
/// 34 em of the reading size, at the Text size in force.
pub fn prose_measure() -> f32 {
    page_grid::measure(type_scale::text_size())
}

/// The measure of `type.ui` text that wraps to several lines (the text of
/// a question).
pub fn ui_measure() -> f32 {
    page_grid::ui_measure()
}

/// The measure of a document's text (`type.document`).
pub fn document_measure() -> f32 {
    page_grid::document_measure(type_scale::text_size())
}

/// The single centred column of first run, key-loss recovery and the
/// open failure (layout.md 4.2.2, Exceptions): one statement, one action.
pub const STATEMENT_COLUMN: f32 = 560.;

/// The stacked page's column: the width between the page's side padding,
/// at most [`page_grid::STACKED_MAX`], 32 above the title (layout.md
/// 4.2.2, Stacked layout). Only running prose wraps at the measure,
/// inside it ([`prose`]).
pub fn column() -> Div {
    div()
        .w_full()
        .max_w(px(page_grid::STACKED_MAX))
        .pt(px(32.))
        .pb(px(48.))
        .flex()
        .flex_col()
}

thread_local! {
    /// The side padding of the page being laid out: 32, or 16 in a narrow
    /// page group (workbench.md 4.8.8). Set around a group's page by
    /// [`NarrowPage`].
    static PAGE_PADDING: std::cell::Cell<f32> = const { std::cell::Cell::new(32.) };
    /// The width of the content column being laid out, set the same way
    /// (unknown: as wide as can be).
    static COLUMN_WIDTH: std::cell::Cell<f32> = const { std::cell::Cell::new(f32::MAX) };
    /// The space between the column and each edge of its page group, side
    /// padding included (unknown: plenty).
    static SIDE_SPACE: std::cell::Cell<f32> = const { std::cell::Cell::new(f32::MAX) };
    /// The page group being drawn, set the same way (`None` outside one:
    /// a view in a side area).
    static PAGE_GROUP: std::cell::Cell<Option<PageGroup>> = const { std::cell::Cell::new(None) };
}

/// The page group of the page being drawn, read while it renders.
pub fn page_group() -> Option<PageGroup> {
    PAGE_GROUP.with(|g| g.get())
}

/// How far a decision entry's box hangs into the gutter on each side: its
/// padding and border, so its author mark and text stay on the same
/// vertical lines as every other entry's (components-records.md 5).
pub const DECISION_HANG: f32 = 17.;

/// Whether a decision box can hang: while the column has at least the
/// hang beside it (32 on a stacked page, 24 in a fitted region), never
/// in the 16 of a narrow page group, where it sits inside the column.
pub fn decision_hangs(side_space: f32) -> bool {
    side_space >= DECISION_HANG
}

/// The side space of the column being laid out (see [`decision_hangs`]).
pub fn side_space() -> f32 {
    SIDE_SPACE.with(|s| s.get())
}

/// The widest a decision entry's box gets: its prose plus its padding
/// (layout.md 4.2.2), that is the author mark 20, the gap 12, the
/// measure, and 16 of padding and a 1px border a side
/// (components-records.md 5).
pub fn decision_box() -> f32 {
    decision_box_for(prose_measure())
}

fn decision_box_for(measure: f32) -> f32 {
    20. + 12. + measure + 2. * 16. + 2. * 1.
}

/// Under this column width, knowledge rows and the folder row take their
/// two-line, 52 high form (components-knowledge.md 5; components-folders.md
/// 5; screens.md 8.4).
pub const TWO_LINE_UNDER: f32 = 520.;

/// Whether rows in a column `width` wide take their two-line form.
pub fn two_line(width: f32) -> bool {
    width < TWO_LINE_UNDER
}

/// While alive, the content column is `width` wide with `side` of space
/// beside it, as [`NarrowPage`] sets them while a page is laid out: a
/// fitted page draws each region's sections at the region's width
/// (layout.md 4.2.2, "column width" means the region's). Dropping it puts
/// back what was there.
pub struct ColumnScope {
    column: f32,
    side: f32,
}

pub fn column_scope(width: f32, side: f32) -> ColumnScope {
    ColumnScope {
        column: COLUMN_WIDTH.with(|w| w.replace(width)),
        side: SIDE_SPACE.with(|s| s.replace(side)),
    }
}

impl Drop for ColumnScope {
    fn drop(&mut self) {
        COLUMN_WIDTH.with(|w| w.set(self.column));
        SIDE_SPACE.with(|s| s.set(self.side));
    }
}

/// The width of the content column being laid out (unknown: very wide).
pub fn column_width() -> f32 {
    COLUMN_WIDTH.with(|w| w.get())
}

/// Whether the rows of the column being laid out take their two-line form.
pub fn two_line_rows() -> bool {
    two_line(COLUMN_WIDTH.with(|w| w.get()))
}

/// The stacked column of a page group `group_width` wide: the group less
/// its side padding, at most the measure.
pub fn page_column_width(group_width: f32, narrow: bool) -> f32 {
    let padding = if narrow { 16. } else { 32. };
    (group_width - 2. * padding).clamp(0., page_grid::STACKED_MAX)
}

/// Running prose (a description, a current state, a document, a timeline
/// entry's text): at most the measure wide, in a column or a region of
/// any width (layout.md 4.2.2).
pub fn prose() -> Div {
    div().w_full().max_w(px(prose_measure()))
}

/// The width of a box holding prose (the current state, an editor's box,
/// the inbox capture): the measure plus 16 of padding and a 2px border a
/// side (the widest of the boxes' borders).
pub fn prose_box() -> f32 {
    prose_measure() + 2. * 16. + 2. * 2.
}

/// A document's text: at most the document measure wide.
pub fn document_prose() -> Div {
    div().w_full().max_w(px(document_measure()))
}

/// The side padding of pages (docs/design/layout.md 4.2; 16 in a page
/// group under 452 wide, workbench.md 4.8.8).
pub fn page_padding() -> f32 {
    PAGE_PADDING.with(|p| p.get())
}

/// The page of a group, laid out with the side padding its group's width
/// allows: pages render while they are laid out, so the padding is set
/// around that and put back after.
pub struct NarrowPage {
    child: gpui::AnyElement,
    narrow: bool,
    column: f32,
    side: f32,
    group: Option<PageGroup>,
}

/// The page group a page is drawn in, as the shell lays it out in this
/// frame: its size under its tab bar (effective px) and a count that moves
/// when its active tab changes (both layout acts, layout.md 4.2.2).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PageGroup {
    pub width: f32,
    pub height: f32,
    pub tab_act: u64,
    /// The height a bar of the shell takes at the bottom of `height`: the
    /// page is drawn that much shorter, and nothing above it moves
    /// (layout.md 4.2.2, Bars docked at the bottom of a page group).
    pub docked: f32,
}

impl NarrowPage {
    pub fn new(child: gpui::AnyElement, narrow: bool) -> Self {
        Self {
            child,
            narrow,
            column: f32::MAX,
            side: f32::MAX,
            group: None,
        }
    }

    /// The page group's size and tab count (see [`page_group`]).
    pub fn group(mut self, width: f32, height: f32, tab_act: u64) -> Self {
        self.group = Some(PageGroup {
            width,
            height,
            tab_act,
            docked: 0.,
        });
        self
    }

    /// The height of the shell's bar under the page.
    pub fn docked(mut self, height: f32) -> Self {
        if let Some(group) = &mut self.group {
            group.docked = height;
        }
        self
    }

    /// The width of the content column inside (for the two-line rows).
    pub fn column(mut self, width: f32) -> Self {
        self.column = width;
        self
    }

    /// The space between the column and each edge (for the decision box).
    pub fn side(mut self, space: f32) -> Self {
        self.side = space;
        self
    }
}

impl gpui::Element for NarrowPage {
    type RequestLayoutState = ();
    type PrepaintState = ();

    fn id(&self) -> Option<ElementId> {
        None
    }

    fn source_location(&self) -> Option<&'static std::panic::Location<'static>> {
        None
    }

    fn request_layout(
        &mut self,
        _: Option<&gpui::GlobalElementId>,
        _: Option<&gpui::InspectorElementId>,
        window: &mut gpui::Window,
        cx: &mut gpui::App,
    ) -> (gpui::LayoutId, ()) {
        let before = PAGE_PADDING.with(|p| p.replace(if self.narrow { 16. } else { 32. }));
        let column = COLUMN_WIDTH.with(|w| w.replace(self.column));
        let side = SIDE_SPACE.with(|s| s.replace(self.side));
        let group = self
            .group
            .map(|g| PAGE_GROUP.with(|cell| cell.replace(Some(g))));
        let id = self.child.request_layout(window, cx);
        if let Some(group) = group {
            PAGE_GROUP.with(|cell| cell.set(group));
        }
        PAGE_PADDING.with(|p| p.set(before));
        COLUMN_WIDTH.with(|w| w.set(column));
        SIDE_SPACE.with(|s| s.set(side));
        (id, ())
    }

    fn prepaint(
        &mut self,
        _: Option<&gpui::GlobalElementId>,
        _: Option<&gpui::InspectorElementId>,
        _: gpui::Bounds<gpui::Pixels>,
        _: &mut (),
        window: &mut gpui::Window,
        cx: &mut gpui::App,
    ) {
        // A lazy list builds its rows here, at the column's width too.
        let _scope = column_scope(self.column, self.side);
        self.child.prepaint(window, cx);
    }

    fn paint(
        &mut self,
        _: Option<&gpui::GlobalElementId>,
        _: Option<&gpui::InspectorElementId>,
        _: gpui::Bounds<gpui::Pixels>,
        _: &mut (),
        _: &mut (),
        window: &mut gpui::Window,
        cx: &mut gpui::App,
    ) {
        self.child.paint(window, cx);
    }
}

/// An element over its parent that reports the parent's bounds when it is
/// laid out (where a heading or an editor is, to scroll to it).
pub fn measure(
    record: impl Fn(gpui::Bounds<gpui::Pixels>, &mut gpui::Window) + 'static,
) -> gpui::AnyElement {
    gpui::canvas(
        move |bounds, window, _| record(bounds, window),
        |_, _, _, _| {},
    )
    .absolute()
    .top_0()
    .left_0()
    .size_full()
    .into_any_element()
}

/// How a scroll brings something into view.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reveal {
    /// Its top at the top of the viewport, less a margin (Go to heading).
    Top,
    /// The least scroll that shows it whole, or its top when it is taller
    /// than the viewport (an editor opened near the bottom).
    Whole,
}

/// The space a scroll leaves above what it brings to the top.
pub const REVEAL_MARGIN: f32 = 24.;

/// The vertical scroll offset (0 or negative, as GPUI keeps it) that
/// brings the span `top..bottom` into the viewport `view_top..view_bottom`.
/// Positions are in window coordinates measured at `offset`; `max` is the
/// furthest the content scrolls (positive).
pub fn reveal_offset(
    how: Reveal,
    offset: f32,
    (view_top, view_bottom): (f32, f32),
    (top, bottom): (f32, f32),
    max: f32,
) -> f32 {
    let to_top = offset - (top - view_top) + REVEAL_MARGIN;
    let target = match how {
        Reveal::Top => to_top,
        Reveal::Whole => {
            if bottom - top > view_bottom - view_top - 2. * REVEAL_MARGIN || top < view_top {
                to_top
            } else if bottom > view_bottom {
                offset - (bottom - view_bottom) - REVEAL_MARGIN
            } else {
                offset
            }
        }
    };
    target.clamp(-max.max(0.), 0.)
}

/// Scroll `handle` so the span measured as `bounds` shows, by `how`.
pub fn scroll_into_view(
    handle: &gpui::ScrollHandle,
    bounds: gpui::Bounds<gpui::Pixels>,
    how: Reveal,
) {
    let view = handle.bounds();
    let offset = handle.offset();
    let y = reveal_offset(
        how,
        f32::from(offset.y),
        (f32::from(view.top()), f32::from(view.bottom())),
        (f32::from(bounds.top()), f32::from(bounds.bottom())),
        f32::from(handle.max_offset().y),
    );
    // Offsets are logical px, as GPUI measures them.
    handle.set_offset(gpui::point(offset.x, gpui::px(y)));
}

/// The scrolling page area that centres the column, with 32 of side
/// padding (docs/design/layout.md 4.2), 16 in a narrow page group.
pub fn page_scroll(id: impl Into<ElementId>) -> Stateful<Div> {
    div()
        .id(id.into())
        .size_full()
        .overflow_y_scroll()
        .flex()
        .flex_col()
        .items_center()
        .px(px(page_padding()))
}

/// A view's scrolling content in a side area or the bottom panel
/// (workbench.md 4.8.3): it starts 12 below the area header, with side
/// padding 12, and takes the full width.
pub fn view_scroll(id: impl Into<ElementId>) -> Stateful<Div> {
    div()
        .id(id.into())
        .size_full()
        .overflow_y_scroll()
        .flex()
        .flex_col()
        .p(px(12.))
}

/// The column of a view: the full width, no page title.
pub fn view_column() -> Div {
    div().w_full().flex().flex_col()
}

/// A row of the properties block (docs/design/components-records.md 5):
/// 28 high, the label in a column as wide as `label_width`, gap 16.
pub fn property(
    label: impl Into<SharedString>,
    label_width: f32,
    value: impl IntoElement,
    tokens: &Tokens,
) -> Div {
    let label: SharedString = label.into();
    property_tipped(label.clone(), label, None, label_width, value, tokens)
}

/// As [`property`], the label `id` with a tooltip.
pub fn property_tipped(
    id: impl Into<ElementId>,
    label: impl Into<SharedString>,
    tooltip: Option<String>,
    label_width: f32,
    value: impl IntoElement,
    tokens: &Tokens,
) -> Div {
    let mut label = type_scale::UI
        .el()
        .id(id)
        .flex_shrink_0()
        .w(px(label_width))
        .max_w(gpui::relative(0.4))
        .h(px(28.))
        .flex()
        .items_center()
        .text_color(tokens.text_tertiary)
        .truncate()
        .child(label.into());
    if let Some(tooltip) = tooltip {
        label = label.tooltip(tip(tooltip));
    }
    div()
        .flex()
        .flex_row()
        .items_start()
        .gap(px(16.))
        .min_h(px(28.))
        .child(label)
        .child(
            div()
                .flex_1()
                .min_w_0()
                .min_h(px(28.))
                .flex()
                .items_center()
                .child(value),
        )
}

/// The label column of a properties block: as wide as its longest label in
/// the current language, measured in `type.ui` with the font's own
/// advances. The 40% cap is applied against the actual column by
/// [`property`].
pub fn label_width(labels: &[&str], cx: &gpui::App) -> f32 {
    let system = cx.text_system();
    let font = system.resolve_font(&gpui::font(type_scale::UI.family()));
    // Measured at 100%: widths are effective px.
    let size = gpui::px(type_scale::UI.size);
    let width = |label: &str| -> f32 {
        label
            .chars()
            .map(|ch| {
                system
                    .advance(font, size, ch)
                    .map(|a| f32::from(a.width))
                    .unwrap_or(type_scale::UI.size * 0.6)
            })
            .sum()
    };
    labels.iter().map(|l| width(l)).fold(0., f32::max).ceil() + 1.
}

/// The width `text` takes in `role` (at the current text size), measured
/// with the font's own advances, rounded up: for rows that allocate their
/// width by priority instead of letting parts overlap.
pub fn text_width(role: type_scale::TypeRole, text: &str, cx: &gpui::App) -> f32 {
    let system = cx.text_system();
    let mut font = gpui::font(role.family());
    font.weight = role.weight;
    let font = system.resolve_font(&font);
    let size = role.size();
    let width: f32 = text
        .chars()
        .map(|ch| {
            system
                .advance(font, gpui::px(size), ch)
                .map(|a| f32::from(a.width))
                .unwrap_or(size * 0.6)
        })
        .sum();
    width.ceil() + 1.
}

/// A ghost value in the properties block: padding 0 x 8, shifted left by 8
/// so its text aligns with plain values.
pub fn ghost_value(id: impl Into<ElementId>, tokens: &Tokens) -> Stateful<Div> {
    let hover = tokens.fill_hover;
    let el = type_scale::UI.el().id(id.into());
    focusable(el, tokens, false)
        .flex()
        .flex_row()
        .items_center()
        .gap(px(8.))
        .h(px(28.))
        .px(px(8.))
        .ml(px(-8.))
        .rounded(px(RADIUS_SM))
        .text_color(tokens.text_primary)
        .hover(move |s| s.bg(hover))
}

/// A bare single-line input set in `role` (no box, no side padding): the
/// component's own text size is overridden, so editing a title or a
/// summary never changes its size.
pub fn role_input(
    input: acta_ui::component::input::Input,
    role: type_scale::TypeRole,
) -> acta_ui::component::input::Input {
    input
        .appearance(false)
        .px(px(0.))
        .py(px(0.))
        .h(px(role.line()))
        .text_size(px(role.size()))
        .line_height(px(role.line()))
        .font_weight(role.weight)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_decision_box_hangs_wherever_the_side_space_holds_it() {
        // A narrow page group's 16: inside the column.
        assert!(!decision_hangs(16.));
        // A fitted region's 24 and a stacked page's 32: it hangs.
        assert!(decision_hangs(24.));
        assert!(decision_hangs(32.));
    }

    #[test]
    fn a_decision_box_is_its_prose_plus_its_padding() {
        // At the default measure of 510: mark 20 + 12 + 510 + 32 + 2.
        assert_eq!(decision_box_for(510.), 576.);
    }

    #[test]
    fn a_target_is_scrolled_to_the_top_or_just_into_view() {
        let view = (100., 600.);
        // A heading further down comes to the top, less the margin.
        assert_eq!(
            reveal_offset(Reveal::Top, 0., view, (900., 930.), 2000.),
            -776.
        );
        // Never past the end of the content, never above the start.
        assert_eq!(
            reveal_offset(Reveal::Top, 0., view, (900., 930.), 500.),
            -500.
        );
        assert_eq!(
            reveal_offset(Reveal::Top, -300., view, (120., 150.), 2000.),
            -296.
        );
        assert_eq!(
            reveal_offset(Reveal::Top, -10., view, (110., 140.), 2000.),
            0.
        );
        // An editor half below the viewport scrolls just enough.
        assert_eq!(
            reveal_offset(Reveal::Whole, 0., view, (500., 700.), 2000.),
            -124.
        );
        // Already whole on screen: no scroll.
        assert_eq!(
            reveal_offset(Reveal::Whole, -40., view, (200., 400.), 2000.),
            -40.
        );
    }

    #[test]
    fn rows_take_two_lines_in_a_column_under_520() {
        // screens.md 8.4: at 880 with the terminal docked the column is
        // 468, so the rows fold; a wide page keeps one line.
        assert!(two_line(page_column_width(532., false)));
        assert!(!two_line(page_column_width(1100., false)));
        // The column is the group less its padding (4.2.2, Stacked), at
        // most 896 in a group wide enough to be fitted.
        assert_eq!(page_column_width(900., false), 836.);
        assert_eq!(page_column_width(1660., false), 896.);
        // A narrow group pads 16 a side.
        assert_eq!(page_column_width(440., true), 408.);
        assert!(!two_line(f32::MAX), "unknown width: one line");
    }
}
