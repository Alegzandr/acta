//! Images in the viewer, however large (components-repo.md 5.R.4, Large
//! files): decoded off the UI thread at the size they are drawn, the fit
//! of the viewport or the region on screen at 100%, with the last two
//! decodes kept within a byte budget.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::SystemTime;

use acta_core::repo::picture::{self, Picture, Rgba};
use gpui::RenderImage;

/// Above this many pixels, 100% shows the region on screen, decoded again
/// as it scrolls; below, the whole picture at full size.
pub const REGION_PIXELS: u64 = 100_000_000;
/// 100% decodes the whole picture only when neither side is longer; else
/// the region on screen.
pub const WHOLE_SIDE: u32 = 8192;
/// The decodes kept, and the bytes they may take together.
const KEPT: usize = 2;
const KEPT_BYTES: usize = 768 * 1024 * 1024;

/// What a decode is of.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Area {
    /// The whole picture, fitted in this many device pixels.
    Fit(u32, u32),
    /// A region at full size: x, y, width, height.
    Region(u32, u32, u32, u32),
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct Key {
    path: PathBuf,
    stamp: Option<(u64, SystemTime)>,
    area: Area,
}

/// A decode, as GPUI draws it, with its size in pixels.
#[derive(Clone)]
pub struct Decoded {
    pub area: Area,
    pub image: Arc<RenderImage>,
    pub width: u32,
    pub height: u32,
    bytes: usize,
}

static CACHE: Mutex<Vec<(Key, Decoded)>> = Mutex::new(Vec::new());
/// Decodes that hold the whole picture (every format but a plain PNG)
/// run one at a time across the app: each may take 512 MB.
static WHOLE: Mutex<()> = Mutex::new(());

/// Decodes `area` of the picture at `path` (blocking: on a background
/// thread), or gives the kept decode of it.
pub fn decode(
    path: &Path,
    stamp: Option<(u64, SystemTime)>,
    picture: &Picture,
    area: Area,
    cancel: &AtomicBool,
) -> std::io::Result<Decoded> {
    let key = Key {
        path: path.to_path_buf(),
        stamp,
        area: area.clone(),
    };
    {
        let mut cache = CACHE.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(at) = cache.iter().position(|(k, _)| *k == key) {
            let entry = cache.remove(at);
            let decoded = entry.1.clone();
            cache.push(entry);
            return Ok(decoded);
        }
    }
    let _whole = (!picture.streamed).then(|| WHOLE.lock().unwrap_or_else(|e| e.into_inner()));
    // Its turn came after the viewer moved on: nothing is decoded.
    if cancel.load(Ordering::Relaxed) {
        return Err(std::io::Error::other("no longer wanted"));
    }
    let rgba = match area {
        Area::Fit(w, h) => picture::decode_fit(path, picture, w, h)?,
        Area::Region(x, y, w, h) => picture::decode_region(path, picture, x, y, w, h)?,
    };
    let decoded = to_render(rgba, area);
    let mut cache = CACHE.lock().unwrap_or_else(|e| e.into_inner());
    cache.push((key, decoded.clone()));
    keep_within(&mut cache, KEPT, KEPT_BYTES);
    Ok(decoded)
}

/// Decodes a picture held in memory (a side of an image diff), fitted;
/// blocking, on a background thread. Not kept: its caller holds it.
pub fn decode_bytes(
    bytes: &[u8],
    picture: &Picture,
    width: u32,
    height: u32,
    cancel: &AtomicBool,
) -> std::io::Result<Decoded> {
    let _whole = (!picture.streamed).then(|| WHOLE.lock().unwrap_or_else(|e| e.into_inner()));
    if cancel.load(Ordering::Relaxed) {
        return Err(std::io::Error::other("no longer wanted"));
    }
    let rgba = picture::decode_fit(picture::Source::Bytes(bytes), picture, width, height)?;
    Ok(to_render(rgba, Area::Fit(width, height)))
}

/// Drops the oldest decodes past `count` or `bytes` (the newest stays).
fn keep_within<T>(cache: &mut Vec<(T, Decoded)>, count: usize, bytes: usize) {
    while cache.len() > count
        || (cache.len() > 1 && cache.iter().map(|(_, d)| d.bytes).sum::<usize>() > bytes)
    {
        cache.remove(0);
    }
}

/// RGBA to the BGRA GPUI draws.
fn to_render(mut rgba: Rgba, area: Area) -> Decoded {
    for px in rgba.pixels.as_chunks_mut::<4>().0 {
        px.swap(0, 2);
    }
    let (width, height, bytes) = (rgba.width, rgba.height, rgba.pixels.len());
    let buffer = image::RgbaImage::from_raw(width, height, rgba.pixels)
        .unwrap_or_else(|| image::RgbaImage::new(width.max(1), height.max(1)));
    Decoded {
        area,
        image: Arc::new(RenderImage::new(vec![image::Frame::new(buffer)])),
        width,
        height,
        bytes,
    }
}

/// The region of a `width` x `height` picture that a viewport of
/// `view_w` x `view_h` device pixels shows at `(x, y)`, with a margin of
/// half a viewport around it so a short scroll needs no new decode.
pub fn region_around(
    width: u32,
    height: u32,
    x: f32,
    y: f32,
    view_w: f32,
    view_h: f32,
) -> (u32, u32, u32, u32) {
    let (mx, my) = (view_w / 2., view_h / 2.);
    let left = (x - mx).max(0.) as u32;
    let top = (y - my).max(0.) as u32;
    let w = ((view_w + 2. * mx) as u32)
        .min(width.saturating_sub(left))
        .max(1);
    let h = ((view_h + 2. * my) as u32)
        .min(height.saturating_sub(top))
        .max(1);
    (
        left.min(width.saturating_sub(1)),
        top.min(height.saturating_sub(1)),
        w,
        h,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn decoded(bytes: usize) -> Decoded {
        to_render(
            Rgba {
                width: 1,
                height: 1,
                pixels: vec![1, 2, 3, 4],
            },
            Area::Fit(1, 1),
        )
        .with_bytes(bytes)
    }

    impl Decoded {
        fn with_bytes(mut self, bytes: usize) -> Self {
            self.bytes = bytes;
            self
        }
    }

    #[test]
    fn two_decodes_are_kept_within_the_budget() {
        let mut cache = vec![(1, decoded(10)), (2, decoded(10)), (3, decoded(10))];
        keep_within(&mut cache, 2, 100);
        assert_eq!(cache.iter().map(|(k, _)| *k).collect::<Vec<_>>(), [2, 3]);
        keep_within(&mut cache, 2, 15);
        assert_eq!(cache.iter().map(|(k, _)| *k).collect::<Vec<_>>(), [3]);
        keep_within(&mut cache, 2, 1);
        assert_eq!(cache.len(), 1, "the newest stays whatever its size");
    }

    #[test]
    fn pixels_are_handed_to_gpui_as_bgra() {
        let d = decoded(4);
        assert_eq!(d.image.as_bytes(0), Some(&[3u8, 2, 1, 4][..]));
    }

    #[test]
    fn the_region_covers_the_view_and_half_a_view_around_it() {
        assert_eq!(
            region_around(20_000, 20_000, 10_000., 5_000., 2000., 1000.),
            (9_000, 4_500, 4000, 2000)
        );
        assert_eq!(
            region_around(20_000, 20_000, 0., 0., 2000., 1000.),
            (0, 0, 4000, 2000)
        );
        assert_eq!(
            region_around(3000, 2000, 2500., 1500., 2000., 1000.),
            (1500, 1000, 1500, 1000)
        );
    }
}
