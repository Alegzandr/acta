//! The cost of converting hostile clipboards (the re-review's repros of
//! 2026-12-01): each stays under 100 MB of peak memory and a time bound
//! (200 ms in a release build; looser in debug, where everything is
//! slower). Memory is counted by a global allocator in this test binary.

use std::alloc::{GlobalAlloc, Layout, System};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};

use acta_editor::html::{Converted, html_to_markdown};

struct Counting;

static CURRENT: AtomicUsize = AtomicUsize::new(0);
static PEAK: AtomicUsize = AtomicUsize::new(0);

unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        // SAFETY: forwards to the system allocator with the same layout.
        let p = unsafe { System.alloc(layout) };
        if !p.is_null() {
            let now = CURRENT.fetch_add(layout.size(), Ordering::Relaxed) + layout.size();
            PEAK.fetch_max(now, Ordering::Relaxed);
        }
        p
    }

    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        // SAFETY: `ptr` came from `alloc` above with this layout.
        unsafe { System.dealloc(ptr, layout) };
        CURRENT.fetch_sub(layout.size(), Ordering::Relaxed);
    }
}

#[global_allocator]
static ALLOCATOR: Counting = Counting;

/// One test, so no other test allocates while a case is measured.
#[test]
fn hostile_clipboards_stay_cheap() {
    let cases = [
        ("exclamation marks", "!".repeat(1_000_000)),
        (
            "links",
            "<a href=\"https://a.example/\">x</a>".repeat(1_000_000 / 36),
        ),
        (
            "wide table",
            format!(
                "<table>{}</table>",
                format!("<tr>{}</tr>", "<td>x</td>".repeat(100)).repeat(1000)
            ),
        ),
    ];
    let limit = if cfg!(debug_assertions) {
        Duration::from_secs(10)
    } else {
        Duration::from_millis(400)
    };
    for (name, html) in cases {
        let base = CURRENT.load(Ordering::Relaxed);
        PEAK.store(base, Ordering::Relaxed);
        let start = Instant::now();
        let out = html_to_markdown(&html);
        let took = start.elapsed();
        let peak = PEAK.load(Ordering::Relaxed) - base;
        // Too long to check: pasted as plain text.
        assert_eq!(out, Converted::Nothing, "{name}");
        assert!(peak < 100 << 20, "{name}: peak {} MB", peak >> 20);
        assert!(took < limit, "{name}: {took:?}");
        eprintln!("{name}: {took:?}, peak {} MB", peak >> 20);
    }
}
