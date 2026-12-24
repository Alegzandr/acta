//! The two sides of a binary change in the viewer (docs/design/components-
//! repo.md 5.R.7, Binary): their sizes, and for an image both pictures,
//! fitted, decoded from memory. Nothing is written to disk.

use std::sync::Arc;

use acta_core::repo::BinarySide;
use acta_core::repo::picture::{self, Picture, Source};
use gpui::{
    AnyElement, Context, ImageSource, InteractiveElement as _, IntoElement as _, ObjectFit,
    ParentElement as _, Styled as _, StyledImage as _, Window, div, img,
};

use super::{FileViewer, Showing};
use crate::i18n::{Arg, Key, Locale, text, tr};
use crate::theme::Tokens;
use crate::type_scale;
use crate::viewer_image::{self, Decoded};
use crate::zoom::px;

/// Under this group width the two pictures are stacked.
const STACKED: f32 = 560.;
/// Around each picture.
const PAD: f32 = 16.;
/// A label's row, with the space under it.
const LABEL: f32 = 28.;

/// One side as shown.
pub(super) struct Side {
    pub size: u64,
    picture: Option<(Arc<Vec<u8>>, Picture)>,
    shown: Option<Decoded>,
    decoding: bool,
    failed: bool,
}

impl Side {
    /// Reads the picture's header (off the UI thread).
    pub fn new(side: BinarySide) -> Self {
        let picture = side.image.and_then(|bytes| {
            let picture = Picture::probe(Source::Bytes(&bytes)).filter(Picture::fits)?;
            Some((Arc::new(bytes), picture))
        });
        Self {
            size: side.size,
            picture,
            shown: None,
            decoding: false,
            failed: false,
        }
    }

    pub fn take_image(&mut self) -> Option<Arc<gpui::RenderImage>> {
        self.shown.take().map(|d| d.image)
    }
}

/// Before and after; one is absent for an added or a deleted file.
pub(super) type Sides = [Option<Side>; 2];

pub(super) fn has_pictures(sides: &Sides) -> bool {
    sides.iter().flatten().any(|s| s.picture.is_some())
}

/// "Binary file, 12 KB to 14 KB."
pub(super) fn sizes(sides: &Sides, locale: Locale) -> String {
    let size = |s: &Side| crate::attach::size_label(locale, s.size);
    match sides {
        [Some(before), Some(after)] => tr(
            locale,
            Key::DiffBinary,
            &[
                ("before", Arg::Text(&size(before))),
                ("after", Arg::Text(&size(after))),
            ],
        ),
        [Some(one), None] | [None, Some(one)] => tr(
            locale,
            Key::DiffBinaryOne,
            &[("size", Arg::Text(&size(one)))],
        ),
        [None, None] => text(locale, Key::DiffBinaryShort),
    }
}

impl FileViewer {
    /// The box each picture is fitted in, in window pixels.
    fn side_box(&self, sides: &Sides) -> (f32, f32) {
        let (w, h) = self.view.get();
        let two = sides.iter().all(Option::is_some);
        let stacked = crate::zoom::eff(gpui::px(w)) < STACKED;
        let pad = f32::from(px(2. * PAD));
        let label = f32::from(px(LABEL));
        let (w, h) = match (two, stacked) {
            (true, true) => (w, h / 2.),
            (true, false) => (w / 2., h),
            (false, _) => (w, h),
        };
        ((w - pad).max(1.), (h - pad - label).max(1.))
    }

    /// The decodes the two pictures need at the current size, off the UI
    /// thread.
    pub(super) fn want_sides(&mut self, window: &Window, cx: &mut Context<Self>) {
        let (vw, vh) = self.view.get();
        if vw < 1. || vh < 1. {
            return;
        }
        let Showing::Diff(d) = &self.showing else {
            return;
        };
        let Some(sides) = &d.sides else { return };
        let (w, h) = self.side_box(sides);
        let scale = window.scale_factor();
        let (w, h) = ((w * scale).ceil() as u32, (h * scale).ceil() as u32);
        let (seq, cancel) = (self.seq, self.decode_cancel.clone());
        let Showing::Diff(d) = &mut self.showing else {
            return;
        };
        for (i, side) in d.sides.iter_mut().flatten().enumerate() {
            let Some(side) = side else { continue };
            let Some((bytes, picture)) = side.picture.clone() else {
                continue;
            };
            let want = picture::fit(picture.width, picture.height, w, h);
            let sharp = side
                .shown
                .as_ref()
                .is_some_and(|s| s.width as f32 >= want.0 as f32 * 0.9);
            if sharp || side.decoding || side.failed {
                continue;
            }
            side.decoding = true;
            let cancel = cancel.clone();
            let task = cx
                .background_executor()
                .spawn(async move { viewer_image::decode_bytes(&bytes, &picture, w, h, &cancel) });
            cx.spawn(async move |this, cx| {
                let decoded = task.await;
                let _ = this.update(cx, |v, cx| {
                    if v.seq != seq {
                        return;
                    }
                    if let Showing::Diff(d) = &mut v.showing
                        && let Some(side) = d.sides.as_mut().and_then(|s| s[i].as_mut())
                    {
                        side.decoding = false;
                        match decoded {
                            Ok(d) => v.dropped.extend(side.shown.replace(d).map(|d| d.image)),
                            Err(_) => side.failed = true,
                        }
                    }
                    cx.notify();
                });
            })
            .detach();
        }
    }

    /// "Before" and "After" side by side, stacked in a narrow group.
    pub(super) fn sides_body(
        &self,
        sides: &Sides,
        t: &Tokens,
        window: &Window,
        locale: Locale,
    ) -> AnyElement {
        let scale = window.scale_factor();
        let (bw, bh) = self.side_box(sides);
        let stacked = crate::zoom::eff(gpui::px(self.view.get().0)) < STACKED;
        let panel = |side: &Side, key: Key| {
            let inner = match &side.picture {
                Some((_, p)) if !side.failed => {
                    let (w, h) =
                        picture::fit(p.width, p.height, (bw * scale) as u32, (bh * scale) as u32);
                    let (w, h) = (gpui::px(w as f32 / scale), gpui::px(h as f32 / scale));
                    match &side.shown {
                        Some(d) => img(ImageSource::Render(d.image.clone()))
                            .w(w)
                            .h(h)
                            .object_fit(ObjectFit::Fill)
                            .into_any_element(),
                        // While it decodes, a box of its final size.
                        None => div().w(w).h(h).bg(t.bg_base).into_any_element(),
                    }
                }
                // Not a picture this viewer can show: its size.
                _ => type_scale::SMALL
                    .el()
                    .text_color(t.text_tertiary)
                    .child(tr(
                        locale,
                        Key::DiffBinaryOne,
                        &[(
                            "size",
                            Arg::Text(&crate::attach::size_label(locale, side.size)),
                        )],
                    ))
                    .into_any_element(),
            };
            div()
                .flex_1()
                .min_w_0()
                .min_h_0()
                .flex()
                .flex_col()
                .p(px(PAD))
                .child(
                    type_scale::LABEL
                        .el()
                        .flex_none()
                        .h(px(LABEL))
                        .text_color(t.text_secondary)
                        .child(text(locale, key)),
                )
                .child(
                    div()
                        .flex_1()
                        .min_h_0()
                        .flex()
                        .items_center()
                        .justify_center()
                        .child(inner),
                )
        };
        let mut body = div()
            .id("viewer-sides")
            .flex_1()
            .min_h_0()
            .w_full()
            .flex()
            .bg(t.bg_sunken);
        body = if stacked {
            body.flex_col()
        } else {
            body.flex_row()
        };
        let [before, after] = sides;
        body.children(before.as_ref().map(|s| panel(s, Key::DiffBefore)))
            .children(after.as_ref().map(|s| panel(s, Key::DiffAfter)))
            .into_any_element()
    }
}
