//! A native web view hosted in a GPUI window (ADR 0017): the chat panel
//! (ADR 0009) and the agent browser (ADR 0010).
//!
//! The page is a `wry` web view (WebView2 on Windows) built as a child of
//! the GPUI window. GPUI cannot draw over it, so the host keeps the native
//! view on the element's bounds while it paints, hides it where the
//! element's clip leaves nothing to show, and blocks GPUI's mouse handling
//! under it.
//!
//! Windows only for now: macOS and Linux show the link instead, so there
//! this crate is empty apart from the geometry it would use.
//!
//! The web view is built by the caller (acta-app's `webview_build`, which
//! builds outside every GPUI update) and handed to [`WebView::new`]; this
//! crate never builds one itself.

mod geometry;
#[cfg(windows)]
mod view;

#[cfg(windows)]
pub use view::{WebView, WebViewElement};
/// The `wry` this crate is built on: depend on it through here, so there
/// is one version.
#[cfg(windows)]
pub use wry;
