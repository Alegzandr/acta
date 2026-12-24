//! The fades of what stands over the window (docs/design/interaction.md
//! 6.3): in over 120 ms ease-out, out over 60 ms linear, by opacity only.
//! With the system's "reduce motion" (the flag `acta_ui` reads) both are
//! instant, and [`Leaving`] keeps nothing.

use std::time::{Duration, Instant};

use gpui::{
    AnyElement, App, Bounds, ContentMask, Context, Element, ElementId, GlobalElementId,
    InspectorElementId, IntoElement, LayoutId, ParentElement, Pixels, Styled, Task, Window, div,
};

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

/// As [`fade_in`], for a layer that places itself in the window.
pub fn fade_in_window(id: impl Into<ElementId>, layer: impl IntoElement) -> AnyElement {
    Fade::new(id, false, true, layer).into_any_element()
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
}
