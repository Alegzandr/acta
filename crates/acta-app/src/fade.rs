//! The fades of what stands over the window (docs/design/interaction.md
//! 6.3): in over 120 ms ease-out, out over 60 ms linear, by opacity only.
//! With the system's "reduce motion" both are instant: GPUI's animations
//! follow the flag `acta_ui` reads from the system, and [`Leaving`] keeps
//! nothing.

use std::time::Duration;

use gpui::{
    Animation, AnimationExt, AnyElement, App, Bounds, ContentMask, Context, Element, ElementId,
    GlobalElementId, InspectorElementId, IntoElement, LayoutId, ParentElement, Pixels, Styled,
    Task, Window, div,
};

const IN: Duration = Duration::from_millis(120);
const OUT: Duration = Duration::from_millis(60);

fn ease_out(delta: f32) -> f32 {
    1. - (1. - delta).powi(3)
}

/// `layer`, sized by its content, fading in from the frame it first shows.
/// It takes keys and clicks from that frame.
pub fn fade_in(id: impl Into<ElementId>, layer: impl IntoElement) -> AnyElement {
    entering(id, div().child(layer))
}

/// As [`fade_in`], for a layer that places itself in the window.
pub fn fade_in_window(id: impl Into<ElementId>, layer: impl IntoElement) -> AnyElement {
    entering(id, window_box().child(layer))
}

/// `layer` fading out in the window: painted, but the pointer goes through
/// it, since what is under it is already live.
pub fn fade_out_window(id: impl Into<ElementId>, layer: impl IntoElement) -> AnyElement {
    window_box()
        .child(Untouchable(layer.into_any_element()))
        .with_animation(id, Animation::new(OUT), |el, delta| el.opacity(1. - delta))
        .into_any_element()
}

fn entering(id: impl Into<ElementId>, el: gpui::Div) -> AnyElement {
    el.with_animation(id, Animation::new(IN).with_easing(ease_out), |el, delta| {
        el.opacity(delta)
    })
    .into_any_element()
}

fn window_box() -> gpui::Div {
    div().absolute().top_0().left_0().size_full()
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

/// Paints its child, whose hitboxes are all empty.
struct Untouchable(AnyElement);

impl Element for Untouchable {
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
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        window: &mut Window,
        cx: &mut App,
    ) -> (LayoutId, ()) {
        (self.0.request_layout(window, cx), ())
    }

    fn prepaint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        _: Bounds<Pixels>,
        _: &mut (),
        window: &mut Window,
        cx: &mut App,
    ) {
        // A hitbox is cut by the mask of the prepaint, a painted shape by
        // the mask of the paint: only the first is emptied here.
        let nothing = ContentMask {
            bounds: Bounds::default(),
        };
        window.with_content_mask(Some(nothing), |window| self.0.prepaint(window, cx));
    }

    fn paint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        _: Bounds<Pixels>,
        _: &mut (),
        _: &mut (),
        window: &mut Window,
        cx: &mut App,
    ) {
        self.0.paint(window, cx);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use gpui::{InteractiveElement, Render, TestAppContext, point, px};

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
                (Some(_), _) => Some(fade_in_window("in", layer)),
                (None, Some(_)) => Some(fade_out_window("out", layer)),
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
}
