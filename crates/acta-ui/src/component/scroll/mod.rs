// Modified for Acta (ADR 0017): ported to gpui 0.3.0.
mod scrollable;

pub use crate::base::AutoScroll;
pub use crate::base::ScrollableMask;
pub use crate::base::{
    Scrollbar, ScrollbarAxis, ScrollbarEntrance, ScrollbarHandle, ScrollbarMode, ScrollbarMotion,
    ScrollbarStyles, ScrollbarThumbStyle, ScrollbarTrackStyle,
};
pub use scrollable::*;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ui_scrollbar_is_the_base_type() {
        fn accepts_base(_: crate::base::Scrollbar) {}
        fn accepts_handle(_: impl crate::base::ScrollbarHandle) {}

        let handle = gpui::ScrollHandle::default();
        let scrollbar: crate::component::scroll::Scrollbar =
            Scrollbar::vertical(&handle).styles(|styles| {
                styles
                    .track(|style| style.bg(gpui::transparent_black()))
                    .thumb(|style| style.bg(gpui::transparent_black()))
                    .thumb_hover(|style| style.bg(gpui::transparent_black()))
                    .thumb_active(|style| style.bg(gpui::transparent_black()))
            });
        accepts_base(scrollbar);
        accepts_handle(handle);
    }
}
