//! Context and dropdown menus (docs/design/components.md 5): `bg.overlay`,
//! 1px `border.default`, `radius.md`, `shadow.overlay`, padding 4, items of
//! 28 in `type.menu` (13 / 18). Hover and keyboard highlight are the same `fill.selected` row.

use std::cell::Cell;
use std::rc::Rc;

use crate::zoom::{self, px};
use gpui::prelude::FluentBuilder as _;
use gpui::{
    Anchor, AnyElement, App, Bounds, Div, ElementId, FocusHandle, InteractiveElement, IntoElement,
    ParentElement, Pixels, Point, SharedString, Stateful, Styled, Window, anchored, deferred, div,
    point,
};

use crate::icons::{Icon, icon};
use crate::theme::{RADIUS_LG, RADIUS_SM, Tokens};
use crate::type_scale;

/// The floating panel. The caller hangs it from its trigger
/// ([`AnchorBounds::below`]) and closes it on `on_mouse_down_out`.
pub fn panel(id: impl Into<ElementId>, tokens: &Tokens) -> Stateful<Div> {
    div()
        .id(id.into())
        .occlude()
        .flex()
        .flex_col()
        .min_w(px(200.))
        .max_w(px(320.))
        .p(px(4.))
        .bg(tokens.bg_overlay)
        .border(px(1.))
        .border_color(tokens.border_default)
        .rounded(px(RADIUS_LG))
        .shadow(vec![tokens.shadow_overlay()])
}

/// One item: optional leading glyph, the label, a trailing hint or check.
pub fn item(
    id: impl Into<ElementId>,
    leading: Option<AnyElement>,
    label: impl Into<SharedString>,
    trailing: Option<AnyElement>,
    highlighted: bool,
    tokens: &Tokens,
) -> Stateful<Div> {
    item_with(
        id,
        leading,
        label,
        None,
        trailing,
        highlighted,
        false,
        tokens,
    )
}

/// An item with a `badge` right after its label (the busy dot of a hidden
/// view), and `danger` for a destructive one: its label `danger` at rest,
/// `text.primary` on the highlighted or hovered row (menus.md 4.10.5).
#[allow(clippy::too_many_arguments)]
pub fn item_with(
    id: impl Into<ElementId>,
    leading: Option<AnyElement>,
    label: impl Into<SharedString>,
    badge: Option<AnyElement>,
    trailing: Option<AnyElement>,
    highlighted: bool,
    danger: bool,
    tokens: &Tokens,
) -> Stateful<Div> {
    let selected = tokens.fill_selected;
    let secondary = tokens.text_secondary;
    let primary = tokens.text_primary;
    let label_color = if danger && !highlighted {
        tokens.danger
    } else {
        primary
    };
    let id: ElementId = id.into();
    let group: SharedString = format!("menu-item-{id}").into();
    type_scale::MENU
        .el()
        .id(id)
        .group(group.clone())
        .flex()
        .flex_row()
        .items_center()
        .gap(px(8.))
        .h(px(28.))
        .px(px(8.))
        .rounded(px(RADIUS_SM))
        // The item's own colour is its hints' (`hint`, `ui::kbd_menu`):
        // `text.tertiary` at rest, `text.secondary` on the highlighted row,
        // where tertiary falls under AA (menus.md 4.10.5). The label sets
        // its own.
        .text_color(if highlighted {
            tokens.text_secondary
        } else {
            tokens.text_tertiary
        })
        .when(highlighted, |this| this.bg(selected))
        .hover(move |style| style.bg(selected).text_color(secondary))
        .children(leading)
        .child(
            div()
                .flex_1()
                .min_w_0()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(8.))
                .child(
                    div()
                        .min_w_0()
                        .truncate()
                        .text_color(label_color)
                        .group_hover(group, move |style| style.text_color(primary))
                        .child(label.into()),
                )
                .children(badge),
        )
        .children(trailing)
}

/// A disabled item: `text.disabled`, no hover, no action.
pub fn disabled_item(
    id: impl Into<ElementId>,
    label: impl Into<SharedString>,
    trailing: Option<AnyElement>,
    tokens: &Tokens,
) -> Stateful<Div> {
    disabled_item_with(id, None, label, trailing, tokens)
}

/// A disabled item with a leading slot (the menu bar's check slot).
pub fn disabled_item_with(
    id: impl Into<ElementId>,
    leading: Option<AnyElement>,
    label: impl Into<SharedString>,
    trailing: Option<AnyElement>,
    tokens: &Tokens,
) -> Stateful<Div> {
    type_scale::MENU
        .el()
        .id(id.into())
        .flex()
        .flex_row()
        .items_center()
        .gap(px(8.))
        .h(px(28.))
        .px(px(8.))
        .rounded(px(RADIUS_SM))
        .text_color(tokens.text_disabled)
        .children(leading)
        .child(div().flex_1().min_w_0().truncate().child(label.into()))
        .children(trailing)
}

/// The 1px `border.default` line before a destructive item, 4 above and
/// below.
pub fn separator(tokens: &Tokens) -> Div {
    div().my(px(4.)).h(px(1.)).bg(tokens.border_default)
}

/// A check mark for the current value.
pub fn check(tokens: &Tokens) -> AnyElement {
    icon(Icon::Check, 16., tokens.text_secondary).into_any_element()
}

/// A number hint ("1" to "6" in the status menu), `type.small` in the
/// item's hint colour (`item`: tertiary, secondary while highlighted).
pub fn hint(text: impl Into<SharedString>, _tokens: &Tokens) -> AnyElement {
    type_scale::SMALL.el().child(text.into()).into_any_element()
}

/// Which edge of its trigger a floating layer lines up with.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Align {
    /// Left edges aligned: dropdowns, value menus, pickers.
    Start,
    /// Right edges aligned: the `ellipsis` and view menus at a right edge.
    End,
}

/// The gap between a trigger and the layer it opens (components.md 5,
/// menus: 4 below the anchor).
pub const GAP: f32 = 4.;

/// The trigger's corner the layer hangs from, the layer's corner put on
/// it, and the offset between them, for `align`. GPUI's `attach` moves the
/// layer above the trigger (offset mirrored) when there is more room there,
/// and slides it back inside the window along the trigger's edge.
pub fn attach_spec(align: Align) -> (Anchor, Anchor, Point<Pixels>) {
    match align {
        Align::Start => (Anchor::BottomLeft, Anchor::TopLeft, point(px(0.), px(GAP))),
        Align::End => (
            Anchor::BottomRight,
            Anchor::TopRight,
            point(px(0.), px(GAP)),
        ),
    }
}

/// The next item of the menu whose panel is `panel`, or the one before,
/// from the one with the keyboard; it wraps.
pub fn step(panel: &FocusHandle, down: bool, window: &mut Window, cx: &mut App) {
    let on_item =
        |window: &Window, cx: &App| panel.contains_focused(window, cx) && !panel.is_focused(window);
    if down {
        window.focus_next(cx);
        if !on_item(window, cx) {
            window.focus(panel, cx);
            window.focus_next(cx);
        }
        return;
    }
    if on_item(window, cx) {
        window.focus_prev(cx);
        if on_item(window, cx) {
            return;
        }
    }
    window.focus(panel, cx);
    window.focus_next(cx);
    let first = window.focused(cx);
    let mut last = first.clone();
    loop {
        window.focus_next(cx);
        // Past the last item, or back on the first.
        if !on_item(window, cx) || window.focused(cx) == first {
            break;
        }
        last = window.focused(cx);
    }
    if let Some(last) = last {
        window.focus(&last, cx);
    }
}

/// Where a layer of `size` lands under `trigger` before any flip or slide
/// (both are GPUI's, tested there): what [`attach_spec`] asks for.
#[cfg(test)]
pub fn layer_bounds(
    trigger: Bounds<Pixels>,
    size: gpui::Size<Pixels>,
    align: Align,
) -> Bounds<Pixels> {
    let (corner, anchor, offset) = attach_spec(align);
    Bounds::from_anchor_and_size(anchor, trigger.corner(corner) + offset, size)
}

/// Where a floating layer hangs: the bounds of its trigger in window
/// coordinates, recorded each time the trigger is laid out. A layer placed
/// from them follows the trigger wherever the page or a pane scrolled it.
///
/// One anchor can serve a family of triggers (the `ellipsis` of every
/// entry): each measures under its own key, and a layer only hangs from
/// the bounds of the key it asks for, never from another trigger's.
#[derive(Clone, Default)]
pub struct AnchorBounds {
    measured: Rc<Cell<Measured>>,
    /// What hangs from it is closed, and fades out.
    leaving: Rc<Cell<bool>>,
}

/// The same trigger, wherever it is.
impl PartialEq for AnchorBounds {
    fn eq(&self, other: &Self) -> bool {
        Rc::ptr_eq(&self.measured, &other.measured)
    }
}

/// The key of the trigger last measured, and its bounds.
type Measured = Option<(u64, Bounds<Pixels>)>;

impl AnchorBounds {
    /// An element over the trigger that records its bounds; a change
    /// redraws on the next frame, so a layer opened before the trigger was
    /// laid out, or after the window was resized, lands at its place. The
    /// trigger is its parent.
    pub fn measure(&self) -> AnyElement {
        self.measure_keyed(0)
    }

    /// As [`Self::measure`], for the trigger `key` of a family.
    pub fn measure_keyed(&self, key: u64) -> AnyElement {
        let cell = self.measured.clone();
        crate::ui::measure(move |bounds, window| {
            if cell.get() != Some((key, bounds)) {
                cell.set(Some((key, bounds)));
                // A refresh asked for while the frame is being drawn is
                // dropped (GPUI), so the layer would keep the old place
                // after a resize until something else redraws: ask for
                // it on the next frame instead.
                window.on_next_frame(|window, _| window.refresh());
            }
        })
    }

    /// Whether what hangs from it now is closed, drawn while it fades out
    /// ([`crate::fade::Fades`]).
    pub fn set_leaving(&self, leaving: bool) {
        self.leaving.set(leaving);
    }

    /// The trigger's width as last measured.
    pub fn width(&self) -> Option<f32> {
        self.measured.get().map(|(_, b)| zoom::eff(b.size.width))
    }

    /// `layer` 4 below the trigger, lined up with its start or end edge,
    /// flipped above when there is more room there (components.md 5).
    pub fn below(&self, layer: impl IntoElement, align: Align) -> Option<AnyElement> {
        self.below_keyed(0, layer, align, 1)
    }

    /// As [`Self::below`], drawn at `priority` among deferred layers.
    pub fn below_at(
        &self,
        layer: impl IntoElement,
        align: Align,
        priority: usize,
    ) -> Option<AnyElement> {
        self.below_keyed(0, layer, align, priority)
    }

    /// As [`Self::below_at`], under the trigger `key` of a family.
    pub fn below_keyed(
        &self,
        key: u64,
        layer: impl IntoElement,
        align: Align,
        priority: usize,
    ) -> Option<AnyElement> {
        let (measured, bounds) = self.measured.get()?;
        if measured != key {
            return None;
        }
        let (corner, anchor, offset) = attach_spec(align);
        Some(
            deferred(
                anchored()
                    .attach(bounds, corner)
                    .anchor(anchor)
                    .offset(offset)
                    .snap_to_window_with_margin(px(8.))
                    .child(crate::fade::fade(
                        // The trigger's own cell tells its menu from the others.
                        ElementId::NamedInteger(
                            "menu-fade".into(),
                            (Rc::as_ptr(&self.measured) as usize as u64)
                                .wrapping_mul(31)
                                .wrapping_add(key),
                        ),
                        self.leaving.get(),
                        layer,
                    )),
            )
            .with_priority(priority)
            .into_any_element(),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use gpui::size;

    fn trigger() -> Bounds<Pixels> {
        Bounds::new(point(px(300.), px(331.)), size(px(120.), px(28.)))
    }

    #[test]
    fn a_dropdown_hangs_4_under_its_trigger_left_edges_aligned() {
        let layer = layer_bounds(trigger(), size(px(200.), px(80.)), Align::Start);
        assert_eq!(layer.origin, point(px(300.), px(331. + 28. + 4.)));
    }

    #[test]
    fn an_end_menu_hangs_4_under_its_trigger_right_edges_aligned() {
        let layer = layer_bounds(trigger(), size(px(200.), px(80.)), Align::End);
        assert_eq!(layer.origin, point(px(300. + 120. - 200.), px(363.)));
        assert_eq!(layer.right(), trigger().right());
    }

    #[test]
    fn the_layer_follows_the_trigger_not_the_page_scroll() {
        // The same trigger scrolled 150 up: the layer moves with it.
        let mut scrolled = trigger();
        scrolled.origin.y -= px(150.);
        let before = layer_bounds(trigger(), size(px(200.), px(80.)), Align::Start);
        let after = layer_bounds(scrolled, size(px(200.), px(80.)), Align::Start);
        assert_eq!(before.origin.y - after.origin.y, px(150.));
    }

    #[test]
    fn the_layer_hangs_from_the_bottom_corner_and_only_flips_vertically() {
        // `attach` flips an axis only when the layer is outside the
        // trigger along it: below, never beside.
        for align in [Align::Start, Align::End] {
            let (corner, anchor, offset) = attach_spec(align);
            assert!(matches!(corner, Anchor::BottomLeft | Anchor::BottomRight));
            assert!(matches!(anchor, Anchor::TopLeft | Anchor::TopRight));
            assert_eq!(offset, point(px(0.), px(GAP)));
        }
    }

    struct Items {
        panel: FocusHandle,
        items: Vec<FocusHandle>,
    }

    impl gpui::Render for Items {
        fn render(&mut self, _: &mut Window, _: &mut gpui::Context<Self>) -> impl IntoElement {
            let stop = |id: &'static str| div().id(id).size(px(10.)).tab_index(0);
            div().child(stop("before")).child(
                div().track_focus(&self.panel).tab_group().children(
                    self.items
                        .iter()
                        .map(|f| div().size(px(10.)).track_focus(f)),
                ),
            )
        }
    }

    #[gpui::test]
    fn the_arrows_walk_the_items_of_the_menu_and_wrap(cx: &mut gpui::TestAppContext) {
        let (view, cx) = cx.add_window_view(|_, cx| Items {
            panel: cx.focus_handle(),
            items: (0..3)
                .map(|_| cx.focus_handle().tab_index(0).tab_stop(true))
                .collect(),
        });
        view.update_in(cx, |v, window, cx| window.focus(&v.panel, cx));
        cx.run_until_parked();
        for (down, at) in [
            (true, 0),
            (true, 1),
            (true, 2),
            (true, 0),
            (false, 2),
            (false, 1),
        ] {
            view.update_in(cx, |v, window, cx| step(&v.panel, down, window, cx));
            cx.run_until_parked();
            view.update_in(cx, |v, window, _| {
                let focused = v.items.iter().position(|f| f.is_focused(window));
                assert_eq!(focused, Some(at), "down: {down}");
            });
        }
        // From the panel itself, up starts at the last.
        view.update_in(cx, |v, window, cx| {
            window.focus(&v.panel, cx);
            step(&v.panel, false, window, cx);
            assert!(v.items[2].is_focused(window));
        });
    }
}
