// Adapted from gpui-webview 0.10.0 (Copyright 2024 - 2026 Longbridge, Apache-2.0);
// modified for Acta (ADR 0017). See the crate's NOTICE.
//! The Windows host: a WebView2 child window kept on a GPUI element.

use std::cell::Cell;
use std::rc::Rc;

use gpui::{
    App, Bounds, ContentMask, Context, Element, ElementId, Entity, FocusHandle, Focusable,
    GlobalElementId, Hitbox, HitboxBehavior, InspectorElementId, InteractiveElement as _,
    IntoElement, LayoutId, MouseDownEvent, ParentElement as _, Pixels, Render, Size, Style,
    Styled as _, Window, div,
};
use wry::Rect;
use wry::dpi::{LogicalPosition, LogicalSize};

use crate::geometry::{LogicalRect, Placement, place};

/// A native web view shown in a GPUI window. Keep it in an [`Entity`] and
/// render that entity where the page goes: while it paints, the page
/// follows the element's bounds.
///
/// Dropping it hides the native view; the page itself is destroyed when
/// the last clone of the inner `wry::WebView` is gone.
pub struct WebView {
    focus_handle: FocusHandle,
    webview: Rc<wry::WebView>,
    /// What the owner asked for with [`WebView::set_visible`]. The clip can
    /// hide the native view for a frame without changing it.
    visible: Cell<bool>,
    /// The element's bounds when it last laid out.
    bounds: Cell<Bounds<Pixels>>,
    /// The zoom last given with [`WebView::set_zoom`].
    zoom: Cell<f64>,
    /// The last placement failed: logged once until one succeeds.
    geometry_failed: Cell<bool>,
}

impl WebView {
    /// Host `webview`, a child of `window` built by the caller. It starts
    /// with empty bounds until its element first paints.
    pub fn new(webview: wry::WebView, window: &mut Window, cx: &mut App) -> Self {
        let _ = window;
        let _ = webview.set_bounds(Rect::default());
        Self {
            focus_handle: cx.focus_handle(),
            webview: Rc::new(webview),
            visible: Cell::new(true),
            bounds: Cell::new(Bounds::default()),
            zoom: Cell::new(1.),
            geometry_failed: Cell::new(false),
        }
    }

    /// The `wry` web view, for its own API (URL, focus, its WebView2
    /// controller).
    pub fn raw(&self) -> &wry::WebView {
        &self.webview
    }

    /// Whether the owner wants the view shown.
    pub fn visible(&self) -> bool {
        self.visible.get()
    }

    /// Show or hide the native view; its page stays loaded. Hiding a shown
    /// view first gives the keyboard back to the GPUI window, so a hidden
    /// page never keeps it; the view is hidden even if that fails.
    pub fn set_visible(&self, visible: bool) -> wry::Result<()> {
        let focus = if !visible && self.visible.get() {
            self.webview.focus_parent()
        } else {
            Ok(())
        };
        self.webview.set_visible(visible)?;
        self.visible.set(visible);
        focus
    }

    /// [`WebView::set_visible`] with `true`, errors ignored.
    pub fn show(&mut self) {
        let _ = self.set_visible(true);
    }

    /// [`WebView::set_visible`] with `false`, errors ignored.
    pub fn hide(&mut self) {
        let _ = self.set_visible(false);
    }

    /// The element's bounds when it last laid out (window-relative,
    /// logical pixels); empty before the first frame.
    pub fn bounds(&self) -> Bounds<Pixels> {
        self.bounds.get()
    }

    /// Place the native view at `rect` (window-relative), for example
    /// outside the client area while its element is not painted. The next
    /// paint of the element places it again.
    pub fn set_bounds(&self, rect: Rect) -> wry::Result<()> {
        self.webview.set_bounds(rect)
    }

    /// Zoom the page (`1.0` is its natural size). The engine scales the
    /// page and keeps the factor across navigations.
    pub fn set_zoom(&self, zoom: f64) -> wry::Result<()> {
        self.zoom.set(zoom);
        self.webview.zoom(zoom)
    }

    /// The zoom last given with [`WebView::set_zoom`] (`1.0` before).
    pub fn zoom(&self) -> f64 {
        self.zoom.get()
    }

    /// Follow the element for this frame; the area GPUI must not handle
    /// the mouse in, if the view is shown.
    fn follow(&self, element: Bounds<Pixels>, clip: Bounds<Pixels>) -> Option<Bounds<Pixels>> {
        let placed = match place(element, clip, self.visible.get()) {
            Placement::Hidden => self.webview.set_visible(false).map(|()| None),
            Placement::Shown { rect, blocked } => self
                .webview
                .set_bounds(wry_rect(rect))
                .and_then(|()| self.webview.set_visible(true))
                .map(|()| Some(blocked)),
        };
        match placed {
            Ok(blocked) => {
                self.geometry_failed.set(false);
                blocked
            }
            Err(err) => {
                if !self.geometry_failed.replace(true) {
                    log::warn!("web view placement failed: {err}");
                }
                let _ = self.webview.set_visible(false);
                None
            }
        }
    }
}

fn wry_rect(rect: LogicalRect) -> Rect {
    Rect {
        position: LogicalPosition::new(rect.x, rect.y).into(),
        size: LogicalSize::new(rect.width, rect.height).into(),
    }
}

impl Drop for WebView {
    fn drop(&mut self) {
        self.hide();
    }
}

impl Focusable for WebView {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus_handle.clone()
    }
}

impl Render for WebView {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        div()
            .track_focus(&self.focus_handle)
            .size_full()
            .child(WebViewElement::new(cx.entity()))
    }
}

/// The element that keeps a [`WebView`] on its bounds. Rendering the
/// entity creates it; it is public for hosts that lay it out themselves.
pub struct WebViewElement {
    view: Entity<WebView>,
}

impl WebViewElement {
    /// The element for `view`.
    pub fn new(view: Entity<WebView>) -> Self {
        Self { view }
    }
}

impl Element for WebViewElement {
    type RequestLayoutState = ();
    type PrepaintState = Option<Hitbox>;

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
        let style = Style {
            size: Size::full(),
            flex_shrink: 1.,
            ..Default::default()
        };
        (window.request_layout(style, [], cx), ())
    }

    fn prepaint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        _: &mut (),
        window: &mut Window,
        cx: &mut App,
    ) -> Option<Hitbox> {
        let view = self.view.read(cx);
        view.bounds.set(bounds);
        if !view.visible() {
            return None;
        }
        let blocked = view.follow(bounds, window.content_mask().bounds)?;
        // The page covers this area: GPUI elements under it get no mouse.
        Some(window.insert_hitbox(blocked, HitboxBehavior::BlockMouse))
    }

    fn paint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        _: &mut (),
        hitbox: &mut Option<Hitbox>,
        window: &mut Window,
        cx: &mut App,
    ) {
        let bounds = hitbox.as_ref().map_or(bounds, |h| h.bounds);
        let webview = self.view.read(cx).webview.clone();
        window.with_content_mask(Some(ContentMask { bounds }), |window| {
            // A click in the GPUI window outside the page takes the
            // keyboard back from it (both dispatch phases: whichever runs).
            window.on_mouse_event(move |event: &MouseDownEvent, _, _, _| {
                if !bounds.contains(&event.position) {
                    let _ = webview.focus_parent();
                }
            });
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_native_bounds_are_the_logical_rect() {
        let rect = wry_rect(LogicalRect {
            x: 240.,
            y: 36.5,
            width: 640.,
            height: 480.,
        });
        // At 150 %, WebView2 gets device pixels from the same logical rect.
        let position = rect.position.to_physical::<f64>(1.5);
        let size = rect.size.to_physical::<f64>(1.5);
        assert_eq!((position.x, position.y), (360., 54.75));
        assert_eq!((size.width, size.height), (960., 720.));
    }
}
