//! Find in the viewer (docs/design/components-repo.md 5.R.4, Find): plain
//! text, any case, in a text file of any size (off the UI thread, a slice
//! at a time, matches shown as they come), in a diff's lines and in
//! rendered Markdown.

use std::ops::Range;
use std::sync::Arc;
use std::time::{Duration, Instant};

use acta_ui::base::text::{RangeHighlight, RenderedText, TextViewState};
use acta_ui::component::input::{InputEvent, InputState};
use gpui::{
    App, AppContext as _, Bounds, Context, Entity, Focusable as _, Pixels, ScrollStrategy, Task,
    Window, point,
};

use super::{Body, DiffRow, FileState, FileViewer, Load, Showing};
use crate::i18n::{Key, text};
use crate::settings;
use crate::theme::Tokens;
use crate::viewer_text::{BLOCK, Doc, Pos};

/// Matches kept at most (12 bytes each): one letter in a file of 2 GB.
const MATCHES_MAX: usize = 1_000_000;
/// Matches painted at most in rendered Markdown, whose text is searched
/// and painted whole.
const RENDERED_MAX: usize = 10_000;
/// How long the background search runs before it shows what it has.
const SLICE: Duration = Duration::from_millis(100);

/// One match: its line, and its bytes in the line as shown.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Match {
    pub line: u32,
    start: u32,
    end: u32,
}

impl Match {
    pub fn range(&self) -> Range<usize> {
        self.start as usize..self.end as usize
    }
}

/// What is looked for, folded once.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Needle(Vec<char>);

/// One character for one, so a match keeps its place in the text.
fn fold(c: char) -> char {
    if c.is_ascii() {
        return c.to_ascii_lowercase();
    }
    c.to_lowercase().next().unwrap_or(c)
}

impl Needle {
    pub fn new(typed: &str) -> Option<Self> {
        (!typed.is_empty()).then(|| Self(typed.chars().map(fold).collect()))
    }

    /// Where it is in `text`, from left to right, without overlap, at most
    /// `max` times.
    pub fn find_in(&self, text: &str, max: usize) -> Vec<Range<usize>> {
        let mut out = Vec::new();
        let first = self.0[0];
        let mut from = 0;
        while let Some(at) = text[from..]
            .char_indices()
            .find(|(_, c)| fold(*c) == first)
            .map(|(i, _)| from + i)
        {
            let mut rest = text[at..].char_indices();
            let mut end = at;
            let whole = self.0.iter().all(|want| {
                rest.next().is_some_and(|(i, c)| {
                    end = at + i + c.len_utf8();
                    fold(c) == *want
                })
            });
            if whole {
                out.push(at..end);
                if out.len() >= max {
                    break;
                }
                from = end;
            } else {
                from = at + text[at..].chars().next().map_or(1, char::len_utf8);
            }
        }
        out
    }

    /// Its matches in line `line`, which reads `text`, added to `out`.
    pub fn on_line(&self, line: usize, text: &str, out: &mut Vec<Match>) {
        let left = MATCHES_MAX.saturating_sub(out.len()).max(1);
        out.extend(self.find_in(text, left).into_iter().map(|r| Match {
            line: line as u32,
            start: r.start as u32,
            end: r.end as u32,
        }));
    }
}

pub(crate) struct Find {
    pub input: Entity<InputState>,
    pub open: bool,
    needle: Option<Needle>,
    pub matches: Arc<Vec<Match>>,
    pub current: Option<usize>,
    /// The line the search started from: its first match is the one at or
    /// after it.
    from: usize,
    /// The match to stay on when the text changed: the one at its place,
    /// else the next.
    keep: Option<Match>,
    /// Whether the first match found is scrolled to: something was typed,
    /// not the text that changed.
    reveal: bool,
    pub running: bool,
    /// The rendered text last searched: it is parsed again off the UI
    /// thread when the file changes.
    rendered: Option<RenderedText>,
    _task: Task<()>,
}

impl Find {
    pub fn new(window: &mut Window, cx: &mut Context<FileViewer>) -> Self {
        let input = cx.new(|cx| {
            InputState::new(window, cx).placeholder(text(settings::locale(cx), Key::ViewerFind))
        });
        cx.subscribe_in(
            &input,
            window,
            |v, _, event: &InputEvent, _, cx| match event {
                InputEvent::Change => v.find_changed(cx),
                InputEvent::PressEnter { shift, .. } => v.find_step(!shift, cx),
                _ => {}
            },
        )
        .detach();
        Self {
            input,
            open: false,
            needle: None,
            matches: Arc::default(),
            current: None,
            from: 0,
            keep: None,
            reveal: false,
            running: false,
            rendered: None,
            _task: Task::ready(()),
        }
    }

    /// The matches of `line`.
    pub fn on_line(matches: &[Match], line: usize) -> &[Match] {
        let line = line as u32;
        let from = matches.partition_point(|m| m.line < line);
        let len = matches[from..].partition_point(|m| m.line == line);
        &matches[from..from + len]
    }

    /// "3 of 12", or that there is none; nothing while nothing is typed or
    /// known.
    pub fn position(&self) -> Option<Result<(u64, u64), ()>> {
        self.needle.as_ref()?;
        match self.current {
            Some(i) => Some(Ok((i as u64 + 1, self.matches.len() as u64))),
            None if self.running => None,
            None => Some(Err(())),
        }
    }

    pub fn typed(&self, window: &Window, cx: &App) -> bool {
        self.open && self.input.read(cx).focus_handle(cx).is_focused(window)
    }
}

/// Among `matches`, the one a search stops on: at `keep`'s place or after
/// it, else from line `from` on. Past the end when there is none.
pub(crate) fn first_match(matches: &[Match], from: usize, keep: Option<Match>) -> usize {
    let (line, start) = keep.map_or((from as u32, 0), |m| (m.line, m.start));
    matches.partition_point(|m| (m.line, m.start) < (line, start))
}

/// Searches `doc` from line `from` for at most [`SLICE`]: the matches, and
/// the first line not searched.
fn slice(doc: &Doc, needle: &Needle, from: usize) -> std::io::Result<(Vec<Match>, usize)> {
    let started = Instant::now();
    let known = doc.progress().0;
    let mut out = Vec::new();
    let mut at = from;
    while at < known && started.elapsed() < SLICE && out.len() < MATCHES_MAX {
        let lines = doc.shown_lines(at..(at + BLOCK).min(known))?;
        if lines.is_empty() {
            return Err(std::io::Error::other("the text ended"));
        }
        for (i, line) in lines.iter().enumerate() {
            needle.on_line(at + i, line, &mut out);
        }
        at += lines.len();
    }
    Ok((out, at))
}

impl FileViewer {
    /// Whether what is shown can be searched.
    pub fn can_find(&self) -> bool {
        match &self.showing {
            Showing::File(f) => {
                matches!(f.body, Load::Ready(Body::Text(_) | Body::Markdown(_)))
            }
            Showing::Diff(d) => matches!(&d.diff, Load::Ready((_, rows)) if !rows.is_empty()),
            Showing::Nothing => false,
        }
    }

    /// `Mod+F`, "Find in file": the field opens with what was typed last.
    pub fn open_find(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if !self.can_find() {
            return;
        }
        self.go_to_open = false;
        self.find
            .input
            .update(cx, |input, cx| input.focus(window, cx));
        if !self.find.open {
            self.find.open = true;
            self.find_changed(cx);
        }
        cx.notify();
    }

    /// `Esc`: the field closes, the scroll stays.
    pub(super) fn close_find(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.find.open = false;
        self.clear_find(cx);
        window.focus(&self.focus, cx);
        cx.notify();
    }

    /// The matches go (another file, or the field closed).
    pub(super) fn clear_find(&mut self, cx: &mut Context<Self>) {
        self.find.matches = Arc::default();
        self.find.current = None;
        self.find.needle = None;
        self.find.running = false;
        self.find.rendered = None;
        self.find._task = Task::ready(());
        if let Some(state) = self.rendered() {
            state.update(cx, |s, cx| s.clear_range_highlights(cx));
        }
    }

    /// Something else was typed: searched from the first line on screen.
    pub(super) fn find_changed(&mut self, cx: &mut Context<Self>) {
        if !self.find.open {
            return;
        }
        self.find.from = self.visible_lines().start;
        self.find.keep = None;
        self.find.reveal = true;
        self.search(cx);
    }

    /// The text changed under an open search: searched again, the current
    /// match staying in its place, nothing scrolled.
    pub(super) fn find_again(&mut self, cx: &mut Context<Self>) {
        if self.find.open {
            if let Some(m) = self.current_match() {
                self.find.keep = Some(m);
            }
            self.find.reveal &= self.find.current.is_none();
            self.search(cx);
        }
    }

    fn search(&mut self, cx: &mut Context<Self>) {
        let typed = self.find.input.read(cx).value().to_string();
        self.clear_find(cx);
        self.find.needle = Needle::new(&typed);
        let Some(needle) = self.find.needle.clone() else {
            cx.notify();
            return;
        };
        match &self.showing {
            Showing::Diff(d) => {
                if let Load::Ready((_, rows)) = &d.diff {
                    let mut found = Vec::new();
                    for (i, row) in rows.iter().enumerate() {
                        if let DiffRow::Line { text, .. } = row {
                            let text = crate::markdown_view::expand_tabs(text);
                            needle.on_line(i, &text, &mut found);
                        }
                    }
                    self.found(found, true, cx);
                }
            }
            Showing::File(FileState {
                body: Load::Ready(Body::Text(doc)),
                ..
            }) => {
                let doc = doc.clone();
                self.find.running = true;
                self.find._task = cx.spawn(async move |this, cx| {
                    let mut from = 0;
                    loop {
                        let task = cx.background_executor().spawn({
                            let (doc, needle) = (doc.clone(), needle.clone());
                            async move { (doc.progress().1, slice(&doc, &needle, from)) }
                        });
                        let (done, read) = task.await;
                        let (found, to) = read.unwrap_or((Vec::new(), usize::MAX));
                        let over = to == usize::MAX || (done && to >= doc.progress().0);
                        let stuck = !over && to == from;
                        from = to;
                        let go_on = this
                            .update(cx, |v, cx| v.found(found, over, cx))
                            .unwrap_or(false);
                        if !go_on {
                            return;
                        }
                        // The index has not come this far yet.
                        if stuck {
                            cx.background_executor().timer(SLICE).await;
                        }
                    }
                });
            }
            // Rendered Markdown is searched as it is drawn, once parsed.
            _ => {}
        }
        cx.notify();
    }

    /// More matches; whether the search goes on.
    fn found(&mut self, found: Vec<Match>, over: bool, cx: &mut Context<Self>) -> bool {
        let first = self.find.current.is_none();
        if !found.is_empty() {
            Arc::make_mut(&mut self.find.matches).extend(found);
        }
        let over = over || self.find.matches.len() >= MATCHES_MAX;
        self.find.running = !over;
        if first {
            let at = first_match(&self.find.matches, self.find.from, self.find.keep);
            if at < self.find.matches.len() {
                self.find.current = Some(at);
            } else if over && at > 0 {
                // None below: the first one above.
                self.find.current = Some(0);
            }
            if self.find.current.is_some() && std::mem::take(&mut self.find.reveal) {
                self.reveal_match(cx);
            }
            // Nothing found: what the file brings later is not scrolled to.
            if over {
                self.find.reveal = false;
            }
        }
        cx.notify();
        !over
    }

    pub(super) fn current_match(&self) -> Option<Match> {
        self.find.matches.get(self.find.current?).copied()
    }

    /// `Enter`, `Shift+Enter`: the next or the previous match, round.
    fn find_step(&mut self, next: bool, cx: &mut Context<Self>) {
        let count = self.find.matches.len();
        let Some(at) = self.find.current.filter(|_| count > 0) else {
            return;
        };
        self.find.current = Some(if next {
            (at + 1) % count
        } else {
            (at + count - 1) % count
        });
        self.reveal_match(cx);
        cx.notify();
    }

    fn reveal_match(&mut self, cx: &mut Context<Self>) {
        let Some(found) = self.current_match() else {
            return;
        };
        if let Some(state) = self.rendered() {
            self.paint_rendered(&state, cx);
            state.update(cx, |s, cx| {
                let _ = s.reveal_range(found.range(), cx);
            });
            return;
        }
        let line = found.line as usize;
        if let Some(count) = self.doc().map(|d| d.progress().0) {
            self.scroll_to_pos(
                Pos {
                    line,
                    col: found.start as usize,
                },
                count,
            );
        } else if let Showing::Diff(d) = &self.showing
            && let Load::Ready((_, rows)) = &d.diff
            && let Some(DiffRow::Line { text, .. }) = rows.get(line)
        {
            self.scroll.scroll_to_item(line, ScrollStrategy::Nearest);
            let text = crate::markdown_view::expand_tabs(text);
            let chars = text
                .get(..found.start as usize)
                .map_or(0, |t| t.chars().count());
            self.scroll_to_x(super::DIFF_TEXT, chars);
        }
    }

    // ---- rendered Markdown ----

    /// The rendered text's state, once it was drawn.
    fn rendered(&self) -> Option<Entity<TextViewState>> {
        match &self.showing {
            Showing::File(FileState {
                body: Load::Ready(Body::Markdown(_)),
                ..
            }) => self.md_state.borrow().clone(),
            _ => None,
        }
    }

    /// Each frame with the field open: the rendered text is searched when
    /// it was not yet (it is parsed off the UI thread).
    pub(super) fn find_rendered(&mut self, cx: &mut Context<Self>) {
        if !self.find.open {
            return;
        }
        let (Some(needle), Some(state)) = (self.find.needle.clone(), self.rendered()) else {
            return;
        };
        let rendered = state.read(cx).rendered_text();
        if self.find.rendered.as_ref() == Some(&rendered) {
            return;
        }
        self.find.rendered = Some(rendered.clone());
        if let Some(m) = self.current_match() {
            self.find.keep = Some(m);
        }
        self.find.running = true;
        let task = cx.background_executor().spawn({
            let rendered = rendered.clone();
            // One line for the whole text: a match never holds a line break.
            async move { needle.find_in(rendered.as_str(), RENDERED_MAX) }
        });
        self.find._task = cx.spawn(async move |this, cx| {
            let found = task.await;
            let _ = this.update(cx, |v, cx| {
                // Another text by now is searched at the next frame.
                let still = v
                    .rendered()
                    .is_some_and(|state| state.read(cx).rendered_text() == rendered);
                if !still {
                    v.find.rendered = None;
                    cx.notify();
                    return;
                }
                v.find.matches = Arc::default();
                v.find.current = None;
                let found = found
                    .into_iter()
                    .map(|r| Match {
                        line: 0,
                        start: r.start as u32,
                        end: r.end as u32,
                    })
                    .collect();
                // The first one, not the first on screen: a rendered text
                // has no lines.
                v.find.from = 0;
                v.found(found, true, cx);
                if let Some(state) = v.rendered() {
                    v.paint_rendered(&state, cx);
                }
            });
        });
    }

    fn paint_rendered(&self, state: &Entity<TextViewState>, cx: &mut Context<Self>) {
        let t = cx.global::<Tokens>();
        let (all, one) = (t.selection, t.accent_subtle);
        let current = self.find.current;
        let ranges: Vec<RangeHighlight> = self
            .find
            .matches
            .iter()
            .enumerate()
            .map(|(i, m)| {
                RangeHighlight::new(m.range(), if Some(i) == current { one } else { all })
            })
            .collect();
        state.update(cx, |s, cx| {
            let _ = s.set_range_highlights(ranges, cx);
        });
    }

    /// Scrolls the rendered text by the least amount that shows `line`
    /// (window coordinates).
    pub(super) fn reveal_rendered(&mut self, line: Bounds<Pixels>, cx: &mut Context<Self>) {
        let view = self.base_scroll().bounds();
        let margin = crate::zoom::px(16.);
        let by = if line.top() < view.top() {
            view.top() - line.top() + margin
        } else if line.bottom() > view.bottom() {
            view.bottom() - line.bottom() - margin
        } else {
            return;
        };
        if self.scroll_by(point(gpui::px(0.), by)) {
            cx.notify();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hits<'a>(needle: &str, text: &'a str) -> Vec<&'a str> {
        Needle::new(needle)
            .unwrap()
            .find_in(text, usize::MAX)
            .into_iter()
            .map(|r| &text[r])
            .collect()
    }

    #[test]
    fn matches_ignore_case_and_never_overlap() {
        assert_eq!(hits("alex", "Alexandre, ALEX, al"), ["Alex", "ALEX"]);
        assert_eq!(hits("ÉTÉ", "un été, l'Été"), ["été", "Été"]);
        assert_eq!(hits("aa", "aaaaa"), ["aa", "aa"]);
        assert_eq!(hits("aab", "aaab"), ["aab"]);
        assert_eq!(hits("a.b", "a.b axb"), ["a.b"], "plain text, no pattern");
        // A capital whose lower case is longer keeps its place.
        assert_eq!(hits("x", "\u{130}x"), ["x"]);
        assert!(hits("long", "lon").is_empty());
        assert_eq!(Needle::new(""), None);
    }

    #[test]
    fn a_line_finds_its_own_matches() {
        let m = |line, start| Match {
            line,
            start,
            end: start + 1,
        };
        let all = [m(1, 0), m(1, 4), m(3, 2)];
        assert_eq!(Find::on_line(&all, 0), &[]);
        assert_eq!(Find::on_line(&all, 1), &all[..2]);
        assert_eq!(Find::on_line(&all, 2), &[]);
        assert_eq!(Find::on_line(&all, 3), &all[2..]);
    }

    #[test]
    fn a_changed_text_keeps_the_match_it_was_on() {
        let at = |line, start| Match {
            line,
            start,
            end: start + 2,
        };
        let all = [at(1, 0), at(4, 0), at(4, 9), at(7, 3)];
        assert_eq!(first_match(&all, 2, None), 1);
        assert_eq!(
            first_match(&all, 0, Some(at(4, 9))),
            2,
            "not the line's first"
        );
        assert_eq!(first_match(&all, 0, Some(at(5, 0))), 3);
        assert_eq!(first_match(&all, 9, None), 4);
        let needle = Needle::new("a").unwrap();
        assert_eq!(needle.find_in("aaaa", 3).len(), 3);
    }

    /// A search goes through every line of a text longer than one block,
    /// from where the last slice stopped.
    #[test]
    fn a_whole_text_is_searched_in_slices() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("log.txt");
        let lines = 3 * BLOCK + 5;
        let text: String = (0..lines).map(|i| format!("\tAlexandre {i}\n")).collect();
        std::fs::write(&path, &text).unwrap();
        let doc = Doc::open(path, text.len() as u64, false, None);
        while !doc.progress().1 {
            std::thread::sleep(Duration::from_millis(5));
        }
        let needle = Needle::new("alexandre").unwrap();
        let (mut all, mut at) = (Vec::new(), 0);
        while at < lines {
            let (found, to) = slice(&doc, &needle, at).unwrap();
            assert!(to > at);
            all.extend(found);
            at = to;
        }
        assert_eq!(all.len(), lines);
        assert_eq!(all[lines - 1].line as usize, lines - 1);
        assert_eq!(all[0].range(), 4..13, "in the line as it is shown");
        doc.close();
    }
}
