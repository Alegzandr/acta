//! The "Large texts" budgets of components-editor.md 5, measured on the
//! editor's model: run in a release build with
//! `cargo test --release -p acta-editor --test large_texts -- --ignored --nocapture`.
//! The plain tests check the behaviour on long texts without timing it.

use std::time::Instant;

use acta_editor::chunks::Budget;
use acta_editor::outline::Outline;
use acta_editor::{Draft, Selection};

/// A document of about `bytes` bytes in the shape Claude Code writes:
/// headings, paragraphs, lists, code, quotes, and tables when `tables`.
pub fn document(bytes: usize, tables: bool) -> String {
    let mut text = String::from("# Storage notes\n\n");
    let mut i = 0;
    while text.len() < bytes {
        match i % 8 {
            0 => text.push_str(&format!(
                "## Section {i}\n\nAlexandre moved the **watcher** to a background thread in step {i}, \
                 so the UI never waits on disk; see [ADR 0003](https://example.org/adr-3) and `db.rs`.\n\n"
            )),
            1 => text.push_str(&format!(
                "- Snapshots before every migration ({i})\n- Daily snapshot, 7 kept\n  - nested detail\n- [ ] Import preview\n\n"
            )),
            2 => text.push_str(&format!(
                "```rust\nfn open_{i}(path: &Path) -> Result<Db> {{\n    let key = keychain::get(\"acta\")?;\n    Ok(Db::new(path, key))\n}}\n```\n\n"
            )),
            3 if tables => text.push_str(&format!(
                "| Step | Owner | Due | Notes |\n|------|-------|-----|-------|\n| Installer {i} | Alexandre | 15 Dec | Silent, per-user |\n| Updater | Alexandre | 20 Dec | Unsigned |\n| Backup | Alexandre | 22 Dec | Daily |\n\n"
            )),
            3 => text.push_str("1. First step\n2. Second step\n3. Third step\n\n"),
            4 => text.push_str(&format!("> Quoted remark {i}, kept for the record\n> on two lines.\n\n")),
            5 => text.push_str(&format!(
                "A longer paragraph {i} that wraps over several lines in the reading width, with *italic*, \
                 ~~struck~~ text and an autolink <https://example.org/{i}> to keep the inline parser busy.\n\n"
            )),
            6 => text.push_str("---\n\n"),
            _ => text.push_str(&format!("1) Ordered {i}\n2) Again\n\n")),
        }
        i += 1;
    }
    text
}

fn ms(start: Instant) -> f64 {
    start.elapsed().as_secs_f64() * 1000.
}

#[test]
#[ignore = "timing: run in release"]
fn parse_costs() {
    for tables in [false, true] {
        for kb in [4usize, 8, 16, 32, 64, 132] {
            let text = document(kb * 1024, tables);
            let t = Instant::now();
            let o = Outline::parse(&text);
            println!(
                "whole parse {kb:>4} KB tables={tables}: {:8.2} ms ({} spans)",
                ms(t),
                o.spans.len()
            );
        }
    }
}

#[test]
#[ignore = "timing: run in release"]
fn budgets() {
    for (kb, tables) in [(100usize, false), (100, true), (1024, false), (1024, true)] {
        let text = document(kb * 1024, tables);
        // Opening: the start parsed on the UI thread, the rest off it.
        let t = Instant::now();
        let mut draft = Draft::open(text.clone());
        let _ = draft.chunks();
        let first = ms(t);
        let job = draft.parse_job();
        let t = Instant::now();
        let parsed = job.map(|j| j.run());
        let build = ms(t);
        let t = Instant::now();
        if let Some(p) = parsed {
            assert!(draft.accept(p));
        }
        let accept = ms(t);
        // Keys typed in the middle: the edit, the parse around it, the
        // active blocks. Every 20 keys the parse off the UI thread lands,
        // started 20 keys earlier (so it is rebased).
        let mid = text.len() / 2;
        draft.set_selection(Selection::caret(mid));
        let _ = draft.active_blocks_fresh();
        let (mut worst, mut total, n) = (0f64, 0f64, 200);
        let mut pending = None;
        let mut landing = 0f64;
        for k in 0..n {
            let t = Instant::now();
            draft.type_text(if k % 10 == 9 { " " } else { "a" }, k as u64 * 50);
            let _ = draft.refresh(Budget::UI);
            let _ = draft.active_blocks_fresh();
            let e = ms(t);
            worst = worst.max(e);
            total += e;
            if k % 20 == 0 {
                if let Some(job) = pending.take() {
                    let p = acta_editor::draft::ParseJob::run(job);
                    let t = Instant::now();
                    assert!(
                        draft.accept(p),
                        "a parse landing late is rebased, not dropped"
                    );
                    landing = landing.max(ms(t));
                }
                pending = draft.parse_job();
            }
        }
        println!(
            "{kb:>5} KB tables={tables}: open {first:6.2} ms on the UI thread, whole parse off it {build:7.2} ms ({} chunks), landing {accept:5.2} ms; key: mean {:5.3} ms, worst {worst:5.3} ms; rebased landing worst {landing:5.2} ms",
            draft.chunks().list.len(),
            total / n as f64,
        );
    }
}

/// One long table (Claude Code's specs have them): a key in it never
/// parses it on the UI thread; the parse off it lands, rebased.
#[test]
#[ignore = "timing: run in release"]
fn a_long_table() {
    let mut text = document(512 * 1024, true);
    let at = text.len() / 2;
    let at = acta_editor::text::line_start(&text, at);
    let mut table = String::from("\n| Step | Owner | Notes |\n|---|---|---|\n");
    while table.len() < 64 * 1024 {
        table.push_str("| Installer | Alexandre | Silent, per-user, unsigned |\n");
    }
    table.push('\n');
    text.insert_str(at, &table);
    let mut draft = Draft::open(text.clone());
    let job = draft.parse_job().unwrap();
    let t = Instant::now();
    let parsed = job.run();
    let build = ms(t);
    assert!(draft.accept(parsed));
    let inside = at + table.len() / 2;
    let inside = acta_editor::text::line_start(&text, inside) + 2;
    draft.set_selection(Selection::caret(inside));
    let (mut worst, mut job_ms) = (0f64, 0f64);
    for k in 0..50 {
        let t = Instant::now();
        draft.type_text("x", k * 50);
        let fresh = draft.refresh(Budget::UI);
        let _ = draft.active_blocks_fresh();
        worst = worst.max(ms(t));
        assert!(!fresh, "the table is not parsed on the UI thread");
        if k == 25 {
            let job = draft.parse_job().unwrap();
            let t = Instant::now();
            let p = job.run();
            job_ms = ms(t);
            draft.type_text("y", k * 50 + 10);
            assert!(draft.accept(p), "rebased");
        }
    }
    println!(
        "576 KB with a 64 KB table: whole parse off the UI thread {build:7.2} ms, again after keys {job_ms:7.2} ms; key in the table: worst {worst:5.3} ms on the UI thread"
    );
}

/// A parse that lands after more keys keeps them: the result is the
/// whole parse of the text as it is now.
#[test]
fn a_late_parse_is_rebased() {
    let text = document(64 * 1024, true);
    let mut draft = Draft::open(text);
    let job = draft
        .parse_job()
        .expect("a long text is parsed off the UI thread");
    for k in 0..30u64 {
        let at = draft.text().len() / 3 + (k as usize) * 7;
        let at = acta_editor::text::floor_boundary(draft.text(), at);
        draft.set_selection(Selection::caret(at));
        draft.type_text(if k % 5 == 0 { "\n\n" } else { "z" }, k * 2000);
    }
    assert!(draft.accept(job.run()));
    draft.refresh(Budget::UNLIMITED);
    let (whole, _) = draft.whole();
    let direct = Outline::parse(draft.text());
    let shape =
        |o: &Outline| -> Vec<_> { o.spans.iter().map(|s| (s.kind, s.range.clone())).collect() };
    assert_eq!(shape(&whole), shape(&direct));
}
