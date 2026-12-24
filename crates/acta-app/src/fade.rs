//! The fades of what stands over the window (docs/design/interaction.md
//! 6.3): in over 120 ms ease-out, out over 60 ms linear, by opacity only.
//! With the system's "reduce motion" (the flag `acta_ui` reads) both are
//! instant, and [`Leaving`] keeps nothing.

use std::cell::{Cell, RefCell};
use std::time::{Duration, Instant};

use gpui::{
    AnyElement, AnyView, App, Bounds, ContentMask, Context, Element, ElementId, GlobalElementId,
    InspectorElementId, IntoElement, LayoutId, ParentElement, Pixels, Render, Styled, Task, Window,
    div,
};

use crate::menu::AnchorBounds;

const IN: Duration = Duration::from_millis(120);
const OUT: Duration = Duration::from_millis(60);

/// The opacity `since` the start of a fade that began at `from`: in,
/// ease-out, to 1; out, linear, to 0.
fn opacity(leaving: bool, from: f32, since: Duration) -> f32 {
    let part = |of: Duration| (since.as_secs_f32() / of.as_secs_f32()).min(1.);
    if leaving {
        from * (1. - part(OUT))
    } else {
        from + (1. - from) * (1. - (1. - part(IN)).powi(3))
    }
}

/// `layer`, sized by its content, fading in from the frame it first shows.
/// It takes keys and clicks from that frame.
pub fn fade_in(id: impl Into<ElementId>, layer: impl IntoElement) -> AnyElement {
    Fade::new(id, false, false, layer).into_any_element()
}

/// As [`fade_in`], or fading out when `leaving`: it is painted, but the
/// pointer goes through it.
pub fn fade(id: impl Into<ElementId>, leaving: bool, layer: impl IntoElement) -> AnyElement {
    Fade::new(id, leaving, false, layer).into_any_element()
}

/// As [`fade_in`], for a layer that places itself in the window.
pub fn fade_in_window(id: impl Into<ElementId>, layer: impl IntoElement) -> AnyElement {
    Fade::new(id, false, true, layer).into_any_element()
}

/// As [`fade`], for a layer that places itself in the window.
pub fn fade_window(id: impl Into<ElementId>, leaving: bool, layer: impl IntoElement) -> AnyElement {
    Fade::new(id, leaving, true, layer).into_any_element()
}

/// `layer` fading out in the window, under the `id` it faded in with, so
/// that what it holds (a scroll) stays as it was. It is painted, but the
/// pointer goes through it, since what is under it is already live.
pub fn fade_out_window(id: impl Into<ElementId>, layer: impl IntoElement) -> AnyElement {
    Fade::new(id, true, true, layer).into_any_element()
}

/// What was last shown in a place of the window, kept while it fades out.
pub struct Leaving<T> {
    shown: Option<T>,
    out: Option<(T, Task<()>)>,
}

impl<T> Default for Leaving<T> {
    fn default() -> Self {
        Self {
            shown: None,
            out: None,
        }
    }
}

impl<T: Clone + 'static> Leaving<T> {
    pub fn is_leaving(&self) -> bool {
        self.out.is_some()
    }

    /// Told at each render what the place shows now, answers what is still
    /// fading out of it. Anything new replaces what leaves at once.
    pub fn follow<V: 'static>(
        &mut self,
        now: Option<&T>,
        cx: &mut Context<V>,
        slot: impl Fn(&mut V) -> Option<&mut Self> + 'static,
    ) -> Option<T> {
        if let Some(now) = now {
            self.shown = Some(now.clone());
            self.out = None;
            return None;
        }
        if let Some(last) = self.shown.take()
            && !cx.reduce_motion()
        {
            let timer = cx.spawn(async move |view, cx| {
                cx.background_executor().timer(OUT).await;
                let _ = view.update(cx, |view, cx| {
                    if let Some(leaving) = slot(view) {
                        leaving.out = None;
                    }
                    cx.notify();
                });
            });
            self.out = Some((last, timer));
        }
        self.out.as_ref().map(|(last, _)| last.clone())
    }
}

/// The open state of a menu, a dropdown or a popover, as its view holds
/// it: what must be put back for it to be drawn once more.
pub trait OpenState {
    type Kept: Clone + 'static;
    fn kept(&self) -> Option<Self::Kept>;
    fn put(&mut self, kept: Option<Self::Kept>);
}

impl<T: Clone + 'static> OpenState for Option<T> {
    type Kept = T;
    fn kept(&self) -> Option<T> {
        self.clone()
    }
    fn put(&mut self, kept: Option<T>) {
        *self = kept;
    }
}

impl OpenState for bool {
    type Kept = ();
    fn kept(&self) -> Option<()> {
        self.then_some(())
    }
    fn put(&mut self, kept: Option<()>) {
        *self = kept.is_some();
    }
}

/// The menus of one view that fade out, by their place in its
/// `fading_menus!`.
#[derive(Default)]
pub struct Fades {
    slots: Vec<Leaving<std::rc::Rc<dyn std::any::Any>>>,
    /// The menus put back while the view is drawn.
    lent: u32,
    /// Where something open hangs now: one trigger can open several.
    held: Vec<AnchorBounds>,
}

impl Fades {
    /// While the view is drawn: the menu of this place is not open, it
    /// fades out.
    pub fn is_leaving(&self, place: usize) -> bool {
        self.lent & (1 << place) != 0
    }

    /// First of all, before the menus are lent: which triggers have
    /// something open.
    pub fn hold(&mut self, state: &impl OpenState, anchor: &AnchorBounds) {
        if state.kept().is_some() {
            self.held.push(anchor.clone());
        }
    }

    /// Told what the menu of `place` is now, puts it back in `state` while
    /// it fades out, unless its trigger opened another meanwhile.
    pub fn lend<S: OpenState, V: 'static>(
        &mut self,
        place: usize,
        state: &mut S,
        anchor: Option<&AnchorBounds>,
        cx: &mut Context<V>,
        fades: fn(&mut V) -> &mut Fades,
    ) {
        use std::rc::Rc;
        if self.is_leaving(place) {
            return;
        }
        while self.slots.len() <= place {
            self.slots.push(Leaving::default());
        }
        let now = state
            .kept()
            .map(|kept| Rc::new(kept) as Rc<dyn std::any::Any>);
        let out = self.slots[place].follow(now.as_ref(), cx, move |view| {
            fades(view).slots.get_mut(place)
        });
        let Some(kept) = out.and_then(|out| out.downcast_ref::<S::Kept>().cloned()) else {
            return;
        };
        if let Some(anchor) = anchor {
            if self.held.iter().any(|held| held == anchor) {
                return;
            }
            anchor.set_leaving(true);
        }
        state.put(Some(kept));
        self.lent |= 1 << place;
    }

    /// Once the view is drawn: the menu is closed again.
    pub fn take_back(
        &mut self,
        place: usize,
        state: &mut impl OpenState,
        anchor: Option<&AnchorBounds>,
    ) {
        self.held.clear();
        if self.is_leaving(place) {
            state.put(None);
            self.lent &= !(1 << place);
            if let Some(anchor) = anchor {
                anchor.set_leaving(false);
            }
        }
    }
}

/// A view whose menus fade out; see `fading_menus!`.
pub trait FadingMenus: Sized + 'static {
    fn lend_menus(&mut self, cx: &mut Context<Self>);
    fn take_menus_back(&mut self);
}

/// Draw `view` with the menus that just closed still there, fading out. A
/// list that draws its rows later calls it again around them.
pub fn with_menus<V: FadingMenus, E>(
    view: &mut V,
    window: &mut Window,
    cx: &mut Context<V>,
    draw: impl FnOnce(&mut V, &mut Window, &mut Context<V>) -> E,
) -> E {
    view.lend_menus(cx);
    let drawn = draw(view, window, cx);
    view.take_menus_back();
    drawn
}

/// The menus of a view, each with where it hangs when it has an
/// [`crate::menu::AnchorBounds`]:
/// `fading_menus!(Page { 0: menu @ menu_anchor, 1: q.date })`, then those
/// of a form that may be open: `; in edit { 2: date_picker @ date_anchor }`.
/// The view holds a [`Fades`] in `fades`.
#[macro_export]
macro_rules! fading_menus {
    ($view:ty {
        $($place:literal : $($state:ident).+ $(@ $($anchor:ident).+)?),* $(,)?
        $(; in $($parent:ident).+ { $in_place:literal : $in_state:ident @ $in_anchor:ident })*
    }) => {
        impl $crate::fade::FadingMenus for $view {
            fn lend_menus(&mut self, cx: &mut gpui::Context<Self>) {
                $(
                    let anchor: Option<&$crate::menu::AnchorBounds> = None;
                    $(let anchor = anchor.or(Some(&self.$($anchor).+));)?
                    if let Some(anchor) = anchor {
                        self.fades.hold(&self.$($state).+, anchor);
                    }
                )*
                $(if let Some(parent) = &mut self.$($parent).+ {
                    let anchor = parent.$in_anchor.clone();
                    self.fades.hold(&parent.$in_state, &anchor);
                    self.fades.lend(
                        $in_place,
                        &mut parent.$in_state,
                        Some(&anchor),
                        cx,
                        |view: &mut Self| &mut view.fades,
                    );
                })*
                $(
                    let anchor: Option<&$crate::menu::AnchorBounds> = None;
                    $(let anchor = anchor.or(Some(&self.$($anchor).+));)?
                    self.fades.lend(
                        $place,
                        &mut self.$($state).+,
                        anchor,
                        cx,
                        |view: &mut Self| &mut view.fades,
                    );
                )*
            }

            fn take_menus_back(&mut self) {
                $(
                    let anchor: Option<&$crate::menu::AnchorBounds> = None;
                    $(let anchor = anchor.or(Some(&self.$($anchor).+));)?
                    self.fades.take_back($place, &mut self.$($state).+, anchor);
                )*
                $(if let Some(parent) = &mut self.$($parent).+ {
                    let anchor = parent.$in_anchor.clone();
                    self.fades.take_back($in_place, &mut parent.$in_state, Some(&anchor));
                })*
            }
        }
    };
}

/// A layer at the opacity its fade has reached.
struct Fade {
    id: ElementId,
    leaving: bool,
    window: bool,
    layer: Option<AnyElement>,
}

/// The fade under way for an id: which way, since when and from what.
#[derive(Clone, Copy)]
struct Phase {
    leaving: bool,
    start: Instant,
    from: f32,
}

impl Fade {
    fn new(id: impl Into<ElementId>, leaving: bool, window: bool, layer: impl IntoElement) -> Self {
        Self {
            id: id.into(),
            leaving,
            window,
            layer: Some(layer.into_any_element()),
        }
    }
}

impl Element for Fade {
    type RequestLayoutState = AnyElement;
    type PrepaintState = ();

    fn id(&self) -> Option<ElementId> {
        Some(self.id.clone())
    }

    fn source_location(&self) -> Option<&'static std::panic::Location<'static>> {
        None
    }

    fn request_layout(
        &mut self,
        id: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        window: &mut Window,
        cx: &mut App,
    ) -> (LayoutId, AnyElement) {
        let now = cx.background_executor().now();
        let (leaving, still) = (self.leaving, cx.reduce_motion());
        let shown = match id {
            // Kept with reduced motion too: turned off under an open layer,
            // it does not fade that layer in again.
            Some(id) => {
                window.with_element_state(id, |phase: Option<Phase>, window| {
                    let phase = match phase {
                        Some(p) if p.leaving == leaving => p,
                        // Turned round, or a layer never seen fading in.
                        last => Phase {
                            leaving,
                            start: now,
                            from: last.map_or(if leaving { 1. } else { 0. }, |p| {
                                opacity(p.leaving, p.from, now - p.start)
                            }),
                        },
                    };
                    let since = now - phase.start;
                    if !still && since < if leaving { OUT } else { IN } {
                        window.request_animation_frame();
                    }
                    let shown = opacity(leaving, phase.from, since);
                    (if still { 1. } else { shown }, phase)
                })
            }
            None => 1.,
        };
        let place = if self.window {
            div().absolute().top_0().left_0().size_full()
        } else {
            div()
        };
        let mut el = place
            .opacity(shown)
            .children(self.layer.take())
            .into_any_element();
        (el.request_layout(window, cx), el)
    }

    fn prepaint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        _: Bounds<Pixels>,
        el: &mut AnyElement,
        window: &mut Window,
        cx: &mut App,
    ) {
        // A hitbox is cut by the mask of the prepaint, a painted shape by
        // the mask of the paint: only the first is emptied here.
        let mask = self.leaving.then(|| ContentMask {
            bounds: Bounds::default(),
        });
        window.with_content_mask(mask, |window| el.prepaint(window, cx));
    }

    fn paint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        _: Bounds<Pixels>,
        el: &mut AnyElement,
        _: &mut (),
        window: &mut Window,
        cx: &mut App,
    ) {
        el.paint(window, cx);
    }
}

// ---- tooltips ----

/// The tooltip on screen, or the one that just left it: GPUI drops its
/// view with no word, so the window's root draws it once more ([`TipGhost`]).
struct ShownTip {
    view: AnyView,
    bounds: Bounds<Pixels>,
    /// Drawn in this frame.
    seen: bool,
    left: Option<Instant>,
}

thread_local! {
    static TIP: RefCell<Option<ShownTip>> = const { RefCell::new(None) };
    /// The ghost of a tooltip is being drawn: its view adds no fade.
    static GHOST: Cell<bool> = const { Cell::new(false) };
}

/// What a tooltip's view renders: `tip`, fading in, and out once GPUI has
/// dropped it.
pub fn tooltip<V: Render>(cx: &Context<V>, tip: impl IntoElement) -> AnyElement {
    if GHOST.get() {
        return tip.into_any_element();
    }
    let view: AnyView = cx.entity().into();
    let shown = div()
        .relative()
        .child(tip)
        .child(crate::ui::measure(move |bounds, _| {
            TIP.set(Some(ShownTip {
                view: view.clone(),
                bounds,
                seen: true,
                left: None,
            }));
        }));
    fade_in("tip-fade", shown)
}

/// In the window's root, over everything: the last tooltip, until it has
/// faded out. GPUI places tooltips after the root and before anything is
/// painted: whether one is still there is known when this is painted, not
/// when it is laid out, so it is made ready in every frame one is shown.
pub struct TipGhost;

impl Element for TipGhost {
    type RequestLayoutState = ();
    type PrepaintState = Option<AnyElement>;

    fn id(&self) -> Option<ElementId> {
        Some("tip-ghost".into())
    }

    fn source_location(&self) -> Option<&'static std::panic::Location<'static>> {
        None
    }

    fn request_layout(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        window: &mut Window,
        cx: &mut App,
    ) -> (LayoutId, ()) {
        let style = gpui::Style {
            position: gpui::Position::Absolute,
            ..Default::default()
        };
        (window.request_layout(style, [], cx), ())
    }

    fn prepaint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        _: Bounds<Pixels>,
        _: &mut (),
        window: &mut Window,
        cx: &mut App,
    ) -> Option<AnyElement> {
        let now = cx.background_executor().now();
        let (view, bounds, shown) = TIP.with_borrow_mut(|tip| {
            let gone = tip.as_ref().is_some_and(|t| {
                cx.reduce_motion() || t.left.is_some_and(|left| now - left >= OUT)
            });
            if gone {
                *tip = None;
            }
            let tip = tip.as_mut()?;
            tip.seen = false;
            let since = tip.left.map_or(Duration::ZERO, |left| now - left);
            Some((tip.view.clone(), tip.bounds, opacity(true, 1., since)))
        })?;
        let mut el = div().opacity(shown).child(view).into_any_element();
        GHOST.set(true);
        el.layout_as_root(bounds.size.into(), window, cx);
        el.prepaint_at(bounds.origin, window, cx);
        GHOST.set(false);
        Some(el)
    }

    fn paint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        _: Bounds<Pixels>,
        _: &mut (),
        ghost: &mut Option<AnyElement>,
        window: &mut Window,
        cx: &mut App,
    ) {
        let now = cx.background_executor().now();
        let leaving = TIP.with_borrow_mut(|tip| {
            let Some(tip) = tip.as_mut().filter(|tip| !tip.seen) else {
                return false;
            };
            tip.left.get_or_insert(now);
            true
        });
        if let Some(ghost) = ghost.as_mut().filter(|_| leaving) {
            ghost.paint(window, cx);
            window.request_animation_frame();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use gpui::{
        InteractiveElement, Render, StatefulInteractiveElement as _, TestAppContext, point, px,
    };

    #[derive(Default)]
    struct Place {
        open: Option<&'static str>,
        leaving: Leaving<&'static str>,
        drawn_out: Option<&'static str>,
        layer: usize,
        behind: usize,
    }

    impl Render for Place {
        fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
            self.drawn_out = self
                .leaving
                .follow(self.open.as_ref(), cx, |s: &mut Self| Some(&mut s.leaving));
            let layer = div()
                .size_full()
                .occlude()
                .on_any_mouse_down(cx.listener(|s, _, _, _| s.layer += 1));
            let layer = match (self.open, self.drawn_out) {
                (Some(_), _) => Some(fade_in_window("layer", layer)),
                (None, Some(_)) => Some(fade_out_window("layer", layer)),
                _ => None,
            };
            div()
                .relative()
                .size_full()
                .child(
                    div()
                        .size_full()
                        .on_any_mouse_down(cx.listener(|s, _, _, _| s.behind += 1)),
                )
                .children(layer)
        }
    }

    #[gpui::test]
    fn what_leaves_is_drawn_60_ms_and_lets_the_pointer_through(cx: &mut TestAppContext) {
        let (place, cx) = cx.add_window_view(|_, _| Place {
            open: Some("a"),
            ..Default::default()
        });
        let at = point(px(20.), px(20.));
        cx.simulate_click(at, Default::default());
        place.read_with(cx, |p, _| assert_eq!((p.layer, p.behind), (1, 0)));

        place.update(cx, |p, cx| {
            p.open = None;
            cx.notify();
        });
        cx.run_until_parked();
        place.read_with(cx, |p, _| assert_eq!(p.drawn_out, Some("a")));
        cx.simulate_click(at, Default::default());
        place.read_with(cx, |p, _| assert_eq!((p.layer, p.behind), (1, 1)));

        cx.executor().advance_clock(OUT);
        cx.run_until_parked();
        place.read_with(cx, |p, _| {
            assert_eq!(p.drawn_out, None);
            assert!(!p.leaving.is_leaving());
        });
    }

    /// A list with no scroll handle, in a layer.
    struct Scrolled {
        leaving: bool,
        top: std::rc::Rc<std::cell::Cell<f32>>,
    }

    impl Render for Scrolled {
        fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
            let top = self.top.clone();
            let list = div().id("list").size_full().overflow_y_scroll().child(
                div()
                    .relative()
                    .h(px(5000.))
                    .child(crate::ui::measure(move |b, _| {
                        top.set(f32::from(b.top()));
                    })),
            );
            div().relative().size_full().child(if self.leaving {
                fade_out_window("layer", list)
            } else {
                fade_in_window("layer", list)
            })
        }
    }

    #[gpui::test]
    fn what_leaves_keeps_its_scroll(cx: &mut TestAppContext) {
        let top = std::rc::Rc::<std::cell::Cell<f32>>::default();
        let (view, cx) = cx.add_window_view(|_, _| Scrolled {
            leaving: false,
            top: top.clone(),
        });
        cx.simulate_event(gpui::ScrollEvent {
            position: point(px(20.), px(20.)),
            delta: gpui::ScrollDelta::Pixels(point(px(0.), px(-300.))),
            ..Default::default()
        });
        cx.run_until_parked();
        assert_eq!(top.get(), -300.);
        view.update(cx, |v, cx| {
            v.leaving = true;
            cx.notify();
        });
        cx.run_until_parked();
        assert_eq!(top.get(), -300.);
    }

    #[gpui::test]
    fn reduced_motion_keeps_nothing(cx: &mut TestAppContext) {
        cx.update(|cx| cx.set_reduce_motion(true));
        let (place, cx) = cx.add_window_view(|_, _| Place {
            open: Some("a"),
            ..Default::default()
        });
        place.update(cx, |p, cx| {
            p.open = None;
            cx.notify();
        });
        cx.run_until_parked();
        place.read_with(cx, |p, _| assert_eq!(p.drawn_out, None));
    }

    #[test]
    fn a_fade_goes_from_where_the_last_one_was() {
        assert_eq!(opacity(false, 0., Duration::ZERO), 0.);
        assert_eq!(opacity(false, 0., IN), 1.);
        let half_out = opacity(true, 1., OUT / 2);
        assert!((half_out - 0.5).abs() < 0.01);
        assert_eq!(opacity(false, half_out, Duration::ZERO), half_out);
        assert_eq!(opacity(true, half_out, OUT * 2), 0.);
    }

    /// Two menus on one trigger, and one with no trigger.
    #[derive(Default)]
    struct Menus {
        first: Option<u8>,
        second: Option<u8>,
        lone: bool,
        anchor: crate::menu::AnchorBounds,
        fades: Fades,
        /// What the last frame drew: each menu, and whether it was leaving.
        drawn: [(bool, bool); 3],
    }

    crate::fading_menus!(Menus { 0: first @ anchor, 1: second @ anchor, 2: lone });

    impl Render for Menus {
        fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
            with_menus(self, window, cx, |m, _, _| {
                let open = [m.first.is_some(), m.second.is_some(), m.lone];
                m.drawn = [0, 1, 2].map(|i| (open[i], m.fades.is_leaving(i)));
                div()
            })
        }
    }

    #[gpui::test]
    fn a_closed_menu_is_drawn_once_more_and_stays_closed(cx: &mut TestAppContext) {
        let (view, cx) = cx.add_window_view(|_, _| Menus {
            first: Some(1),
            lone: true,
            ..Default::default()
        });
        view.update(cx, |m, cx| {
            assert_eq!(m.drawn, [(true, false), (false, false), (true, false)]);
            (m.first, m.lone) = (None, false);
            cx.notify();
        });
        cx.run_until_parked();
        view.read_with(cx, |m, _| {
            assert_eq!(m.drawn, [(true, true), (false, false), (true, true)]);
            // Nothing but the drawing sees it open.
            assert_eq!((m.first, m.lone), (None, false));
        });
        cx.executor().advance_clock(OUT);
        cx.run_until_parked();
        view.read_with(cx, |m, _| assert_eq!(m.drawn, [(false, false); 3]));
    }

    #[gpui::test]
    fn a_trigger_that_opens_another_menu_drops_the_first_at_once(cx: &mut TestAppContext) {
        let (view, cx) = cx.add_window_view(|_, _| Menus {
            first: Some(1),
            ..Default::default()
        });
        view.update(cx, |m, cx| {
            (m.first, m.second) = (None, Some(2));
            cx.notify();
        });
        cx.run_until_parked();
        view.read_with(cx, |m, _| {
            assert_eq!(m.drawn, [(false, false), (true, false), (false, false)]);
        });
    }

    struct Tip;

    impl Render for Tip {
        fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
            tooltip(cx, div().w(px(40.)).h(px(10.)))
        }
    }

    struct Tipped;

    impl Render for Tipped {
        fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
            use gpui::AppContext as _;
            div()
                .size_full()
                .child(
                    div()
                        .id("tipped")
                        .size(px(20.))
                        .tooltip(|_, cx| cx.new(|_| Tip).into()),
                )
                .child(gpui::deferred(TipGhost))
        }
    }

    #[gpui::test]
    fn a_tooltip_that_leaves_is_kept_for_its_fade_only(cx: &mut TestAppContext) {
        let left = || TIP.with_borrow(|t| t.as_ref().map(|t| t.left.is_some()));
        let (_, cx) = cx.add_window_view(|_, _| Tipped);
        cx.simulate_mouse_move(point(px(10.), px(10.)), None, Default::default());
        cx.executor().advance_clock(Duration::from_secs(1));
        cx.run_until_parked();
        assert_eq!(left(), Some(false), "shown");
        cx.simulate_mouse_move(point(px(300.), px(300.)), None, Default::default());
        cx.executor().advance_clock(OUT / 4);
        cx.run_until_parked();
        assert_eq!(left(), Some(true), "fading out");
        for _ in 0..3 {
            cx.executor().advance_clock(OUT);
            cx.run_until_parked();
            cx.update(|window, _| window.refresh());
            cx.run_until_parked();
        }
        assert_eq!(left(), None, "gone");
    }
}
