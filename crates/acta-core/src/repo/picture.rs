//! Large images for the file viewer (components-repo.md 5.R.4, Large
//! files): decoded off the UI thread to the size they are drawn at. A
//! PNG that is not interlaced is decoded a row at a time, so neither its
//! fit nor a region at full size ever holds the whole picture; other
//! formats are decoded whole up to [`FULL_DECODE_BYTES`].

use std::fs::File;
use std::io::{self, BufRead, BufReader, Cursor, Seek};
use std::path::Path;

use image::{DynamicImage, ImageFormat, ImageReader};

/// The largest image file the viewer opens.
pub const IMAGE_MAX_BYTES: u64 = 2 * 1024 * 1024 * 1024;
/// A whole decode (every format but a plain PNG) holds at most this many
/// bytes of RGBA: 128 megapixels.
pub const FULL_DECODE_BYTES: u64 = 512 * 1024 * 1024;
/// The most pixels a row-by-row PNG may have.
pub const STREAM_PIXELS: u64 = 4_000_000_000;
/// The longest side shown: a row of RGBA is then at most 4 MB, whatever a
/// header declares.
pub const MAX_SIDE: u32 = 1 << 20;
/// What the PNG decoder may allocate besides the rows it hands out.
const PNG_LIMIT: usize = 256 * 1024 * 1024;
/// A GIF stays animated (GPUI decodes every frame whole) only while its
/// frames take at most this much as RGBA; else its first frame is shown.
pub const GIF_ANIMATED_BYTES: u64 = 256 * 1024 * 1024;

/// Where an image is read from: a file, or bytes git gave (the two sides
/// of an image diff, never written to disk).
#[derive(Clone, Copy, Debug)]
pub enum Source<'a> {
    File(&'a Path),
    Bytes(&'a [u8]),
}

trait SeekRead: BufRead + Seek {}
impl<T: BufRead + Seek> SeekRead for T {}

impl<'a> Source<'a> {
    fn open(self) -> io::Result<Box<dyn SeekRead + 'a>> {
        Ok(match self {
            Source::File(path) => Box::new(BufReader::with_capacity(1 << 20, File::open(path)?)),
            Source::Bytes(bytes) => Box::new(Cursor::new(bytes)),
        })
    }
}

impl<'a> From<&'a Path> for Source<'a> {
    fn from(path: &'a Path) -> Self {
        Source::File(path)
    }
}

impl<'a> From<&'a std::path::PathBuf> for Source<'a> {
    fn from(path: &'a std::path::PathBuf) -> Self {
        Source::File(path)
    }
}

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
    /// Reads the header of `source`. `None` when it does not decode.
    pub fn probe<'a>(source: impl Into<Source<'a>>) -> Option<Picture> {
        let source = source.into();
        let reader = ImageReader::new(source.open().ok()?)
            .with_guessed_format()
            .ok()?;
        let format = reader.format()?;
        let (width, height) = reader.into_dimensions().ok()?;
        let streamed = format == ImageFormat::Png && !png_interlaced(source).unwrap_or(true);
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
        if self.width == 0 || self.height == 0 || self.width > MAX_SIDE || self.height > MAX_SIDE {
            return false;
        }
        if self.streamed {
            self.pixels() <= STREAM_PIXELS
        } else {
            self.pixels() * 4 <= FULL_DECODE_BYTES
        }
    }
}

fn png_interlaced(source: Source) -> io::Result<bool> {
    let decoder = png::Decoder::new_with_limits(source.open()?, png::Limits { bytes: PNG_LIMIT });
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
pub fn decode_fit<'a>(
    source: impl Into<Source<'a>>,
    picture: &Picture,
    max_w: u32,
    max_h: u32,
) -> io::Result<Rgba> {
    let source = source.into();
    refuse_unfit(picture)?;
    let (w, h) = fit(
        picture.width,
        picture.height,
        max_w.min(MAX_SIDE),
        max_h.min(MAX_SIDE),
    );
    if picture.streamed {
        return stream_png(source, picture, Target::Scaled(w, h));
    }
    let image = decode_whole(source, picture)?;
    let image = if (w, h) == (picture.width, picture.height) {
        image
    } else {
        image.thumbnail_exact(w, h)
    };
    Ok(to_rgba(image))
}

/// The region `x, y, width, height` at full size (clamped to the image).
pub fn decode_region<'a>(
    source: impl Into<Source<'a>>,
    picture: &Picture,
    x: u32,
    y: u32,
    width: u32,
    height: u32,
) -> io::Result<Rgba> {
    let source = source.into();
    refuse_unfit(picture)?;
    let x = x.min(picture.width.saturating_sub(1));
    let y = y.min(picture.height.saturating_sub(1));
    let width = width.clamp(1, picture.width - x);
    let height = height.clamp(1, picture.height - y);
    if u64::from(width) * u64::from(height) * 4 > FULL_DECODE_BYTES {
        return Err(io::Error::other("region too large"));
    }
    if picture.streamed {
        return stream_png(
            source,
            picture,
            Target::Region {
                x,
                y,
                width,
                height,
            },
        );
    }
    let image = decode_whole(source, picture)?;
    Ok(to_rgba(image.crop_imm(x, y, width, height)))
}

/// A picture over the limits is never decoded, whatever the caller.
fn refuse_unfit(picture: &Picture) -> io::Result<()> {
    if picture.fits() {
        Ok(())
    } else {
        Err(io::Error::other("image over the limits"))
    }
}

/// Frames and canvas of a GIF, from its blocks alone (no frame decoded):
/// `None` when it is not a well-formed GIF up to its first frame.
pub fn gif_frames(bytes: &[u8]) -> Option<(u64, u32, u32)> {
    if bytes.len() < 13 || !(bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a")) {
        return None;
    }
    let width = u32::from(u16::from_le_bytes([bytes[6], bytes[7]]));
    let height = u32::from(u16::from_le_bytes([bytes[8], bytes[9]]));
    let table = |flags: u8| {
        if flags & 0x80 != 0 {
            3usize << ((flags & 7) + 1)
        } else {
            0
        }
    };
    let mut at = 13 + table(bytes[10]);
    // Data sub-blocks: a length byte then that many bytes, ended by 0.
    let skip_blocks = |mut at: usize| -> Option<usize> {
        loop {
            let len = usize::from(*bytes.get(at)?);
            at += 1 + len;
            if len == 0 {
                return Some(at);
            }
        }
    };
    let mut frames = 0u64;
    while let Some(&kind) = bytes.get(at) {
        match kind {
            0x21 => at = skip_blocks(at + 2)?,
            0x2C => {
                let flags = *bytes.get(at + 9)?;
                at = skip_blocks(at + 10 + table(flags) + 1)?;
                frames += 1;
            }
            0x3B => break,
            _ => break,
        }
    }
    (frames > 0).then_some((frames, width, height))
}

/// Whether a GIF may be handed to GPUI whole and animated.
pub fn gif_animates(bytes: &[u8]) -> bool {
    gif_frames(bytes).is_some_and(|(frames, w, h)| {
        frames.saturating_mul(u64::from(w) * u64::from(h) * 4) <= GIF_ANIMATED_BYTES
    })
}

fn decode_whole(source: Source, picture: &Picture) -> io::Result<DynamicImage> {
    if picture.pixels() * 4 > FULL_DECODE_BYTES {
        return Err(io::Error::other("too large to decode whole"));
    }
    let mut reader = ImageReader::new(source.open()?).with_guessed_format()?;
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
fn stream_png(source: Source, picture: &Picture, target: Target) -> io::Result<Rgba> {
    let mut decoder =
        png::Decoder::new_with_limits(source.open()?, png::Limits { bytes: PNG_LIMIT });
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

    /// The same picture from memory as from its file, streamed or whole.
    #[test]
    fn bytes_decode_as_their_file_does() {
        let dir = scratch("bytes");
        let path = dir.join("a.png");
        write_png(&path, 40, 20, png::ColorType::Rgb);
        let bytes = std::fs::read(&path).unwrap();
        let picture = Picture::probe(&path).unwrap();
        assert_eq!(Picture::probe(Source::Bytes(&bytes)), Some(picture));
        let from_file = decode_fit(&path, &picture, 10, 10).unwrap();
        let from_bytes = decode_fit(Source::Bytes(&bytes), &picture, 10, 10).unwrap();
        assert_eq!(from_file, from_bytes);
        assert_eq!((from_bytes.width, from_bytes.height), (10, 5));
        let whole = Picture {
            streamed: false,
            ..picture
        };
        assert!(decode_fit(Source::Bytes(&bytes), &whole, 10, 10).is_ok());
        assert_eq!(Picture::probe(Source::Bytes(b"Alexandre")), None);
        std::fs::remove_dir_all(&dir).unwrap();
    }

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

    fn crc32(data: &[u8]) -> u32 {
        let mut crc = 0xFFFF_FFFFu32;
        for b in data {
            crc ^= u32::from(*b);
            for _ in 0..8 {
                crc = if crc & 1 != 0 {
                    (crc >> 1) ^ 0xEDB8_8320
                } else {
                    crc >> 1
                };
            }
        }
        !crc
    }

    fn chunk(out: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]) {
        out.extend_from_slice(&(data.len() as u32).to_be_bytes());
        let mut body = kind.to_vec();
        body.extend_from_slice(data);
        out.extend_from_slice(&body);
        out.extend_from_slice(&crc32(&body).to_be_bytes());
    }

    /// A header that declares 2,000,000,000 x 2 pixels is never decoded:
    /// nothing is allocated for its rows.
    #[test]
    fn a_png_header_bomb_is_refused() {
        let dir = scratch("bomb");
        let path = dir.join("bomb.png");
        let mut png = b"\x89PNG\r\n\x1a\n".to_vec();
        let mut ihdr = Vec::new();
        ihdr.extend_from_slice(&2_000_000_000u32.to_be_bytes());
        ihdr.extend_from_slice(&2u32.to_be_bytes());
        ihdr.extend_from_slice(&[8, 2, 0, 0, 0]);
        chunk(&mut png, b"IHDR", &ihdr);
        chunk(
            &mut png,
            b"IDAT",
            &[0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01],
        );
        chunk(&mut png, b"IEND", &[]);
        std::fs::write(&path, &png).unwrap();
        let picture = Picture::probe(&path).unwrap_or(Picture {
            format: ImageFormat::Png,
            width: 2_000_000_000,
            height: 2,
            streamed: true,
        });
        assert!(!picture.fits());
        assert!(decode_fit(&path, &picture, 100, 100).is_err());
        assert!(decode_region(&path, &picture, 0, 0, 10, 2).is_err());
        let forced = Picture {
            streamed: true,
            ..picture
        };
        assert!(decode_fit(&path, &forced, 100, 100).is_err());
        assert!(matches!(
            super::super::fs::read_file(&dir, "bomb.png").unwrap(),
            super::super::fs::FileContent::TooLarge { .. }
                | super::super::fs::FileContent::Binary { .. }
        ));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// A GIF of 3,000 frames on a 4096 x 4096 canvas: counted from its
    /// blocks, too many to animate; a small one animates.
    #[test]
    fn many_frame_gifs_are_not_animated() {
        let gif = |frames: usize, side: u16| {
            let mut out = b"GIF89a".to_vec();
            out.extend_from_slice(&side.to_le_bytes());
            out.extend_from_slice(&side.to_le_bytes());
            // A global table of two colours.
            out.extend_from_slice(&[0x80, 0, 0, 0, 0, 0, 255, 255, 255]);
            for _ in 0..frames {
                // A graphic control extension, then a 1 x 1 frame.
                out.extend_from_slice(&[0x21, 0xF9, 4, 0, 1, 0, 0, 0]);
                out.extend_from_slice(&[0x2C, 0, 0, 0, 0, 1, 0, 1, 0, 0]);
                out.extend_from_slice(&[2, 2, 0x44, 0x01, 0]);
            }
            out.push(0x3B);
            out
        };
        let many = gif(3000, 4096);
        assert_eq!(gif_frames(&many), Some((3000, 4096, 4096)));
        assert!(!gif_animates(&many));
        let small = gif(10, 64);
        assert_eq!(gif_frames(&small), Some((10, 64, 64)));
        assert!(gif_animates(&small));
        assert_eq!(gif_frames(b"GIF89a"), None);
        assert_eq!(gif_frames(&many[..20]), None, "cut before any frame");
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
