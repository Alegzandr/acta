//! Large images for the file viewer (components-repo.md 5.R.4, Large
//! files): decoded off the UI thread to the size they are drawn at. A
//! PNG that is not interlaced is decoded a row at a time, so neither its
//! fit nor a region at full size ever holds the whole picture; other
//! formats are decoded whole up to [`FULL_DECODE_BYTES`].

use std::fs::File;
use std::io::{self, BufReader};
use std::path::Path;

use image::{DynamicImage, ImageFormat, ImageReader};

/// The largest image file the viewer opens.
pub const IMAGE_MAX_BYTES: u64 = 2 * 1024 * 1024 * 1024;
/// A whole decode (every format but a plain PNG) holds at most this many
/// bytes of RGBA: 128 megapixels.
pub const FULL_DECODE_BYTES: u64 = 512 * 1024 * 1024;
/// The most pixels a row-by-row PNG may have.
pub const STREAM_PIXELS: u64 = 4_000_000_000;

/// RGBA pixels, 8 bits a channel, row after row.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Rgba {
    pub width: u32,
    pub height: u32,
    pub pixels: Vec<u8>,
}

impl Rgba {
    pub fn bytes(&self) -> usize {
        self.pixels.len()
    }
}

/// What the viewer knows of an image before decoding it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Picture {
    pub format: ImageFormat,
    pub width: u32,
    pub height: u32,
    /// A PNG decoded a row at a time.
    pub streamed: bool,
}

impl Picture {
    /// Reads the header of `path`. `None` when it does not decode.
    pub fn probe(path: &Path) -> Option<Picture> {
        let reader = ImageReader::open(path).ok()?.with_guessed_format().ok()?;
        let format = reader.format()?;
        let (width, height) = reader.into_dimensions().ok()?;
        let streamed = format == ImageFormat::Png && !png_interlaced(path).unwrap_or(true);
        Some(Picture {
            format,
            width,
            height,
            streamed,
        })
    }

    pub fn pixels(&self) -> u64 {
        u64::from(self.width) * u64::from(self.height)
    }

    /// Whether the viewer can show it at all.
    pub fn fits(&self) -> bool {
        if self.streamed {
            self.pixels() <= STREAM_PIXELS
        } else {
            self.pixels() * 4 <= FULL_DECODE_BYTES
        }
    }
}

fn png_interlaced(path: &Path) -> io::Result<bool> {
    let decoder = png::Decoder::new(BufReader::new(File::open(path)?));
    let reader = decoder.read_info().map_err(io::Error::other)?;
    Ok(reader.info().interlaced)
}

/// The size that fits `width` x `height` in `max_w` x `max_h`, never
/// larger than the image itself.
pub fn fit(width: u32, height: u32, max_w: u32, max_h: u32) -> (u32, u32) {
    let (max_w, max_h) = (max_w.max(1), max_h.max(1));
    if width <= max_w && height <= max_h {
        return (width.max(1), height.max(1));
    }
    let scale = (f64::from(max_w) / f64::from(width)).min(f64::from(max_h) / f64::from(height));
    (
        ((f64::from(width) * scale).round() as u32).clamp(1, max_w),
        ((f64::from(height) * scale).round() as u32).clamp(1, max_h),
    )
}

/// The picture scaled down to fit `max_w` x `max_h`.
pub fn decode_fit(path: &Path, picture: &Picture, max_w: u32, max_h: u32) -> io::Result<Rgba> {
    let (w, h) = fit(picture.width, picture.height, max_w, max_h);
    if picture.streamed {
        return stream_png(path, picture, Target::Scaled(w, h));
    }
    let image = decode_whole(path, picture)?;
    let image = if (w, h) == (picture.width, picture.height) {
        image
    } else {
        image.thumbnail_exact(w, h)
    };
    Ok(to_rgba(image))
}

/// The region `x, y, width, height` at full size (clamped to the image).
pub fn decode_region(
    path: &Path,
    picture: &Picture,
    x: u32,
    y: u32,
    width: u32,
    height: u32,
) -> io::Result<Rgba> {
    let x = x.min(picture.width.saturating_sub(1));
    let y = y.min(picture.height.saturating_sub(1));
    let width = width.clamp(1, picture.width - x);
    let height = height.clamp(1, picture.height - y);
    if picture.streamed {
        return stream_png(
            path,
            picture,
            Target::Region {
                x,
                y,
                width,
                height,
            },
        );
    }
    let image = decode_whole(path, picture)?;
    Ok(to_rgba(image.crop_imm(x, y, width, height)))
}

fn decode_whole(path: &Path, picture: &Picture) -> io::Result<DynamicImage> {
    if picture.pixels() * 4 > FULL_DECODE_BYTES {
        return Err(io::Error::other("too large to decode whole"));
    }
    let mut reader = ImageReader::open(path)?.with_guessed_format()?;
    let mut limits = image::Limits::default();
    limits.max_alloc = Some(FULL_DECODE_BYTES * 2);
    reader.limits(limits);
    reader.decode().map_err(io::Error::other)
}

fn to_rgba(image: DynamicImage) -> Rgba {
    let rgba = image.into_rgba8();
    Rgba {
        width: rgba.width(),
        height: rgba.height(),
        pixels: rgba.into_raw(),
    }
}

enum Target {
    /// The whole picture averaged down to this size.
    Scaled(u32, u32),
    /// A region at full size.
    Region {
        x: u32,
        y: u32,
        width: u32,
        height: u32,
    },
}

/// A PNG a row at a time: each source row is averaged into its output
/// row (a box filter) or cropped into the region, so only one output row
/// is ever accumulated.
fn stream_png(path: &Path, picture: &Picture, target: Target) -> io::Result<Rgba> {
    let mut decoder = png::Decoder::new_with_limits(
        BufReader::with_capacity(1 << 20, File::open(path)?),
        png::Limits { bytes: usize::MAX },
    );
    decoder.set_transformations(png::Transformations::normalize_to_color8());
    let mut reader = decoder.read_info().map_err(io::Error::other)?;
    let (color, _) = reader.output_color_type();
    let (src_w, src_h) = (picture.width, picture.height);
    let (out_w, out_h) = match target {
        Target::Scaled(w, h) => (w, h),
        Target::Region { width, height, .. } => (width, height),
    };
    let mut pixels = Vec::with_capacity(out_w as usize * out_h as usize * 4);
    let mut rgba_row = vec![0u8; src_w as usize * 4];
    // Scaled: the sums of the output row being built, and how many
    // source pixels each holds.
    let mut sums = vec![0u32; out_w as usize * 4];
    let mut counts = vec![0u32; out_w as usize];
    let column: Vec<u32> = (0..src_w)
        .map(|x| (u64::from(x) * u64::from(out_w) / u64::from(src_w)) as u32)
        .collect();
    let mut band = 0u32;
    let mut y = 0u32;
    while let Some(row) = reader.next_row().map_err(io::Error::other)? {
        if y >= src_h {
            break;
        }
        match target {
            Target::Region {
                x: rx,
                y: ry,
                width,
                height,
            } => {
                if y >= ry + height {
                    break;
                }
                if y >= ry {
                    expand(row.data(), color, &mut rgba_row);
                    let a = rx as usize * 4;
                    pixels.extend_from_slice(&rgba_row[a..a + width as usize * 4]);
                }
            }
            Target::Scaled(..) => {
                let out_y = (u64::from(y) * u64::from(out_h) / u64::from(src_h)) as u32;
                if out_y != band {
                    flush(&mut pixels, &mut sums, &mut counts);
                    band = out_y;
                }
                expand(row.data(), color, &mut rgba_row);
                for (x, px) in rgba_row.as_chunks::<4>().0.iter().enumerate() {
                    let o = column[x] as usize;
                    for (c, v) in px.iter().enumerate() {
                        sums[o * 4 + c] += u32::from(*v);
                    }
                    counts[o] += 1;
                }
            }
        }
        y += 1;
    }
    if matches!(target, Target::Scaled(..)) {
        flush(&mut pixels, &mut sums, &mut counts);
    }
    pixels.resize(out_w as usize * out_h as usize * 4, 0);
    Ok(Rgba {
        width: out_w,
        height: out_h,
        pixels,
    })
}

fn flush(pixels: &mut Vec<u8>, sums: &mut [u32], counts: &mut [u32]) {
    for (o, count) in counts.iter_mut().enumerate() {
        let n = (*count).max(1);
        for c in 0..4 {
            pixels.push((sums[o * 4 + c] / n) as u8);
            sums[o * 4 + c] = 0;
        }
        *count = 0;
    }
}

/// One row of 8-bit samples in `color` as RGBA.
fn expand(row: &[u8], color: png::ColorType, out: &mut [u8]) {
    match color {
        png::ColorType::Rgba => out.copy_from_slice(&row[..out.len()]),
        png::ColorType::Rgb => {
            for (o, i) in out
                .as_chunks_mut::<4>()
                .0
                .iter_mut()
                .zip(row.as_chunks::<3>().0)
            {
                o[..3].copy_from_slice(i);
                o[3] = 255;
            }
        }
        png::ColorType::GrayscaleAlpha => {
            for (o, i) in out
                .as_chunks_mut::<4>()
                .0
                .iter_mut()
                .zip(row.as_chunks::<2>().0)
            {
                o[..3].fill(i[0]);
                o[3] = i[1];
            }
        }
        // Grayscale, and Indexed which the expansion turned into RGB(A).
        _ => {
            for (o, i) in out.as_chunks_mut::<4>().0.iter_mut().zip(row.iter()) {
                o[..3].fill(*i);
                o[3] = 255;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Left half red, right half blue; the bottom row green.
    fn colour(x: u32, y: u32, w: u32, h: u32) -> [u8; 4] {
        if y == h - 1 {
            [0, 255, 0, 255]
        } else if x < w / 2 {
            [255, 0, 0, 255]
        } else {
            [0, 0, 255, 255]
        }
    }

    fn write_png(path: &Path, w: u32, h: u32, color: png::ColorType) {
        let file = std::io::BufWriter::new(File::create(path).unwrap());
        let mut encoder = png::Encoder::new(file, w, h);
        encoder.set_color(color);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header().unwrap();
        let channels = match color {
            png::ColorType::Rgb => 3,
            _ => 4,
        };
        let mut data = Vec::new();
        for y in 0..h {
            for x in 0..w {
                data.extend_from_slice(&colour(x, y, w, h)[..channels]);
            }
        }
        writer.write_image_data(&data).unwrap();
    }

    fn scratch(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("acta-picture-{}-{name}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn fitting_keeps_the_ratio_and_never_enlarges() {
        assert_eq!(fit(20_000, 20_000, 2184, 1362), (1362, 1362));
        assert_eq!(fit(4000, 1000, 1000, 1000), (1000, 250));
        assert_eq!(fit(10, 10, 1000, 1000), (10, 10));
    }

    #[test]
    fn a_plain_png_is_averaged_down_a_row_at_a_time() {
        let dir = scratch("fit");
        let path = dir.join("Alexandre.png");
        write_png(&path, 400, 201, png::ColorType::Rgb);
        let picture = Picture::probe(&path).unwrap();
        assert!(picture.streamed);
        assert_eq!((picture.width, picture.height), (400, 201));
        let small = decode_fit(&path, &picture, 100, 100).unwrap();
        assert_eq!((small.width, small.height), (100, 50));
        assert_eq!(small.bytes(), 100 * 50 * 4);
        assert_eq!(&small.pixels[..4], &[255, 0, 0, 255], "left is red");
        let right = (99 * 4) as usize;
        assert_eq!(&small.pixels[right..right + 4], &[0, 0, 255, 255]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_region_is_cropped_at_full_size() {
        let dir = scratch("region");
        let path = dir.join("wide.png");
        write_png(&path, 64, 32, png::ColorType::Rgba);
        let picture = Picture::probe(&path).unwrap();
        let region = decode_region(&path, &picture, 30, 30, 4, 10).unwrap();
        assert_eq!(
            (region.width, region.height),
            (4, 2),
            "clamped to the image"
        );
        assert_eq!(&region.pixels[..4], &[255, 0, 0, 255]);
        assert_eq!(&region.pixels[8..12], &[0, 0, 255, 255]);
        assert_eq!(&region.pixels[16..20], &[0, 255, 0, 255], "the bottom row");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn other_formats_are_decoded_whole_and_give_the_same_picture() {
        let dir = scratch("whole");
        let path = dir.join("Alexandre.bmp");
        image::RgbImage::from_fn(40, 21, |x, y| {
            let c = colour(x, y, 40, 21);
            image::Rgb([c[0], c[1], c[2]])
        })
        .save(&path)
        .unwrap();
        let picture = Picture::probe(&path).unwrap();
        assert_eq!(picture.format, ImageFormat::Bmp);
        assert!(!picture.streamed);
        assert!(picture.fits());
        let small = decode_fit(&path, &picture, 10, 10).unwrap();
        assert_eq!((small.width, small.height), (10, 5));
        let region = decode_region(&path, &picture, 0, 20, 2, 1).unwrap();
        assert_eq!(&region.pixels[..4], &[0, 255, 0, 255]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn whole_decodes_are_capped() {
        let picture = Picture {
            format: ImageFormat::Jpeg,
            width: 20_000,
            height: 20_000,
            streamed: false,
        };
        assert!(!picture.fits());
        let png = Picture {
            format: ImageFormat::Png,
            streamed: true,
            ..picture
        };
        assert!(png.fits());
    }
}
