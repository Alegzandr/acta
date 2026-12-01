//! Timings of the file viewer's large-file paths (components-repo.md
//! 5.R.4, Large files), for PLAN.md. Run in release:
//!
//! ```text
//! cargo run --release -p acta-core --example viewer_bench -- make-log <path> <MB>
//! cargo run --release -p acta-core --example viewer_bench -- make-png <path> <side>
//! cargo run --release -p acta-core --example viewer_bench -- text <path>
//! cargo run --release -p acta-core --example viewer_bench -- png <path>
//! ```
//!
//! `text` and `png` do what the viewer does for its first screen and
//! then for the rest; the peak memory is read from outside the process.

use std::fs::File;
use std::io::{BufWriter, Read, Write};
use std::path::Path;
use std::time::Instant;

use acta_core::repo::picture::{self, Picture};
use acta_core::repo::text::{self, CHUNK, LineIndex};

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let path = Path::new(args.get(2).map(String::as_str).unwrap_or("bench.out"));
    match args.get(1).map(String::as_str) {
        Some("make-log") => make_log(path, args[3].parse().unwrap_or(1024)),
        Some("make-png") => make_png(path, args[3].parse().unwrap_or(20_000)),
        Some("make-line") => make_line(path, args[3].parse().unwrap_or(1024)),
        Some("text") => bench_text(path),
        Some("png") => bench_png(path),
        _ => eprintln!("make-log | make-png | text | png"),
    }
}

fn make_log(path: &Path, megabytes: u64) {
    let mut out = BufWriter::new(File::create(path).unwrap());
    let mut written = 0u64;
    let mut i = 0u64;
    while written < megabytes * 1024 * 1024 {
        let line = format!(
            "2026-11-25T10:{:02}:{:02}.{:03}Z INFO acta::viewer request {i} served for Alexandre in {} ms\n",
            (i / 60_000) % 60,
            (i / 1000) % 60,
            i % 1000,
            i % 97
        );
        out.write_all(line.as_bytes()).unwrap();
        written += line.len() as u64;
        i += 1;
    }
    println!("{i} lines, {written} bytes");
}

/// One line of `megabytes` MB, no newline.
fn make_line(path: &Path, megabytes: u64) {
    let mut out = BufWriter::new(File::create(path).unwrap());
    let piece = b"{\"user\":\"Alexandre\",\"n\":12345},";
    let mut written = 0u64;
    while written < megabytes * 1024 * 1024 {
        out.write_all(piece).unwrap();
        written += piece.len() as u64;
    }
    println!("1 line, {written} bytes");
}

fn make_png(path: &Path, side: u32) {
    let out = BufWriter::new(File::create(path).unwrap());
    let mut encoder = png::Encoder::new(out, side, side);
    encoder.set_color(png::ColorType::Rgb);
    encoder.set_depth(png::BitDepth::Eight);
    encoder.set_compression(png::Compression::Fast);
    let mut writer = encoder.write_header().unwrap();
    let mut stream = writer.stream_writer().unwrap();
    let mut row = vec![0u8; side as usize * 3];
    for y in 0..side {
        for x in 0..side {
            let i = x as usize * 3;
            row[i] = (x * 255 / side) as u8;
            row[i + 1] = (y * 255 / side) as u8;
            row[i + 2] = ((x / 500 + y / 500) % 2 * 200) as u8;
        }
        stream.write_all(&row).unwrap();
    }
    stream.finish().unwrap();
    println!("{side} x {side}");
}

fn ms(at: Instant) -> String {
    format!("{:.0} ms", at.elapsed().as_secs_f64() * 1000.)
}

fn bench_text(path: &Path) {
    let start = Instant::now();
    let size = std::fs::metadata(path).unwrap().len();
    let mut file = File::open(path).unwrap();
    let mut head = vec![0; 8192];
    let n = file.read(&mut head).unwrap();
    let (bom, is_text) = text::sniff_text(&head[..n]);
    assert!(is_text);
    // The first screen: the core's indexer, one chunk, then 60 lines read.
    let mut index = LineIndex::new(size, bom);
    let mut buf = vec![0; CHUNK];
    let n = text::next_chunk(&mut file, index.scanned(), index.size(), &mut buf).unwrap();
    index.feed(&buf[..n]);
    let first =
        text::read_lines(&mut File::open(path).unwrap(), &index.cursor(0..60), 0..60).unwrap();
    println!("first screen: {} ({} lines)", ms(start), first.len());
    while !index.done() {
        match text::next_chunk(&mut file, index.scanned(), index.size(), &mut buf).unwrap() {
            0 => index.finish(),
            n => index.feed(&buf[..n]),
        }
    }
    println!(
        "index done: {} ({} lines, {} bytes, index {} KB)",
        ms(start),
        index.lines(),
        size,
        index.memory() / 1024
    );
    let at = Instant::now();
    let last = index.lines();
    let from = last.saturating_sub(60);
    let end = text::read_lines(
        &mut File::open(path).unwrap(),
        &index.cursor(from..last),
        from..last,
    )
    .unwrap();
    println!("last screen: {} ({} lines)", ms(at), end.len());
    let at = Instant::now();
    let middle = last / 2 + 77;
    let mid = text::read_lines(
        &mut File::open(path).unwrap(),
        &index.cursor(middle..middle + 60),
        middle..middle + 60,
    )
    .unwrap();
    println!("a screen in the middle: {} ({} lines)", ms(at), mid.len());
}

fn bench_png(path: &Path) {
    let start = Instant::now();
    let picture = Picture::probe(path).unwrap();
    println!(
        "probe: {} ({} x {}, streamed {})",
        ms(start),
        picture.width,
        picture.height,
        picture.streamed
    );
    // A 1456 x 908 window body at 150%.
    let at = Instant::now();
    let fit = picture::decode_fit(path, &picture, 2184, 1362).unwrap();
    println!("fit: {} ({} x {})", ms(at), fit.width, fit.height);
    let at = Instant::now();
    let (cx, cy) = (picture.width / 2, picture.height / 2);
    let region = picture::decode_region(path, &picture, cx - 2184, cy - 1362, 4368, 2724).unwrap();
    println!(
        "100% region at the centre: {} ({} x {})",
        ms(at),
        region.width,
        region.height
    );
    println!("total: {}", ms(start));
}
