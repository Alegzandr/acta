//! Where the native view goes for an element's bounds and clip. Plain
//! logic, tested on every system; used by the Windows host.
#![cfg_attr(not(windows), allow(dead_code))]

use gpui::{Bounds, Pixels};

/// A rectangle in logical pixels, relative to the window's client area:
/// what the native view's bounds are set to.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct LogicalRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl LogicalRect {
    pub fn of(bounds: Bounds<Pixels>) -> Self {
        Self {
            x: f64::from(bounds.origin.x),
            y: f64::from(bounds.origin.y),
            width: f64::from(bounds.size.width),
            height: f64::from(bounds.size.height),
        }
    }
}

/// What the native view does this frame.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Placement {
    /// Hidden, its page kept: the owner hid it, or the clip leaves nothing
    /// of it on screen.
    Hidden,
    /// Shown on the whole element, even where the clip cuts it: a child
    /// window cannot be partly clipped, and resizing it to the visible part
    /// would change the page's layout. `blocked` is the part GPUI must not
    /// handle the mouse in (the element within its clip).
    Shown {
        rect: LogicalRect,
        blocked: Bounds<Pixels>,
    },
}

/// The placement of a view wanted `visible`, laid out on `element` within
/// `clip` (the content mask it paints in).
pub(crate) fn place(element: Bounds<Pixels>, clip: Bounds<Pixels>, visible: bool) -> Placement {
    let on_screen = element.intersect(&clip);
    if !visible || on_screen.is_empty() {
        return Placement::Hidden;
    }
    Placement::Shown {
        rect: LogicalRect::of(element),
        blocked: on_screen,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use gpui::{point, px, size};

    fn rect(x: f32, y: f32, w: f32, h: f32) -> Bounds<Pixels> {
        Bounds::new(point(px(x), px(y)), size(px(w), px(h)))
    }

    #[test]
    fn an_unclipped_view_takes_the_element_bounds() {
        let element = rect(240., 36.5, 640., 480.);
        let placement = place(element, rect(0., 0., 1280., 800.), true);
        assert_eq!(
            placement,
            Placement::Shown {
                rect: LogicalRect {
                    x: 240.,
                    y: 36.5,
                    width: 640.,
                    height: 480.,
                },
                blocked: element,
            }
        );
    }

    #[test]
    fn a_partly_clipped_view_keeps_its_size_and_blocks_only_the_visible_part() {
        let element = rect(100., 100., 400., 300.);
        let Placement::Shown { rect: r, blocked } = place(element, rect(0., 0., 300., 250.), true)
        else {
            panic!("a partly visible view is shown");
        };
        assert_eq!((r.width, r.height), (400., 300.));
        assert_eq!(blocked, rect(100., 100., 200., 150.));
    }

    #[test]
    fn a_view_clipped_away_or_hidden_is_hidden() {
        let element = rect(100., 100., 400., 300.);
        assert_eq!(
            place(element, rect(600., 0., 100., 100.), true),
            Placement::Hidden
        );
        assert_eq!(
            place(element, rect(0., 0., 1280., 800.), false),
            Placement::Hidden
        );
        assert_eq!(
            place(rect(0., 0., 0., 300.), rect(0., 0., 1280., 800.), true),
            Placement::Hidden
        );
    }
}
