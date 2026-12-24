//! The draft: the stored text as a string, edited one byte range at a time,
//! with its selection, its outline and its own undo history.

use std::ops::Range;

use crate::chunks::{Budget, Chunks};
use crate::commands::{self, Ctx, KeyResult, ListKind, Mark, SlashItem};
use crate::outline::{Block, Outline, active_blocks};
use crate::paste::{self, Clipboard, PasteOutcome};
use crate::text::{Change, Edit, LineEnding, Selection, floor_boundary};
use crate::undo::{EditKind, History};

/// An editor command with no text of its own.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Command {
    Mark(Mark),
    /// 1 to 3 from the keys (up to 6 accepted); 0 is "Text".
    Heading(u8),
    List(ListKind),
    Quote,
    Enter,
    ShiftEnter,
    Indent,
    Outdent,
    /// The link popover's `Enter` with a checked address.
    Link {
        url: String,
        label: Option<String>,
    },
    RemoveLink,
    /// The slash menu's choice; `slash` is where its `/` is, before the
    /// caret.
    Slash {
        slash: usize,
        item: SlashItem,
    },
    /// A task box at this offset was clicked.
    ToggleTask(usize),
}

#[derive(Clone, Debug)]
pub struct Draft {
    /// The text as opened: saving an unchanged draft writes nothing.
    original: String,
    text: String,
    selection: Selection,
    line_ending: LineEnding,
    history: History,
    /// The outline, per chunk (`chunks.rs`); built on first use.
    chunks: Option<Chunks>,
    /// The outline commands read: the chunks around the selection, merged,
    /// until the text or the selection changes.
    near: Option<Outline>,
    /// Counts the text's changes: a parse made off the UI thread applies to
    /// the text of its generation, then to the edits made since ([`log`]).
    generation: u64,
    /// The edits since the oldest parse still running: the generation they
    /// made, the range they replaced and the length written.
    log: Vec<(u64, Range<usize>, usize)>,
    /// The edits since [`Draft::take_changes`] was last called: what the
    /// editor tells dictation and the drafts about.
    changes: Vec<(Range<usize>, usize)>,
}

/// Texts up to this size are parsed whole when first used; longer ones
/// parse their start and leave the rest to [`Draft::parse_job`].
pub const SYNC_OPEN_BYTES: usize = 16 * 1024;

/// The most edits kept for a parse running off the UI thread; past it, the
/// parse is dropped when it lands and another one starts.
const LOG_MAX: usize = 4096;

/// A parse of the whole text to run off the UI thread.
pub struct ParseJob {
    generation: u64,
    text: String,
}

impl ParseJob {
    pub fn run(self) -> Parsed {
        Parsed {
            generation: self.generation,
            chunks: Chunks::build(&self.text),
        }
    }
}

/// What a [`ParseJob`] gives back to [`Draft::accept`].
pub struct Parsed {
    generation: u64,
    chunks: Chunks,
}

impl Draft {
    /// Opens `text` as is: nothing is normalised.
    pub fn open(text: impl Into<String>) -> Self {
        crate::guard::install_panic_guard();
        let text = text.into();
        Self {
            line_ending: LineEnding::dominant(&text),
            original: text.clone(),
            text,
            selection: Selection::default(),
            history: History::new(),
            chunks: None,
            near: None,
            generation: 0,
            log: Vec::new(),
            changes: Vec::new(),
        }
    }

    /// The edits made since the last call, in order: the range each
    /// replaced (in the text as it was then) and the length it wrote.
    pub fn take_changes(&mut self) -> Vec<(Range<usize>, usize)> {
        std::mem::take(&mut self.changes)
    }

    pub fn text(&self) -> &str {
        &self.text
    }

    pub fn selection(&self) -> Selection {
        self.selection
    }

    pub fn line_ending(&self) -> LineEnding {
        self.line_ending
    }

    /// The text to save, or `None` when it is byte for byte what was opened
    /// (no revision, no "edited by").
    pub fn save(&self) -> Option<&str> {
        (self.text != self.original).then_some(self.text.as_str())
    }

    /// Moves the caret or selection. A jump ends the current run of typing.
    pub fn set_selection(&mut self, selection: Selection) {
        let selection = selection.clamped(&self.text);
        if selection != self.selection {
            self.history.break_group();
            self.near = None;
        }
        self.selection = selection;
    }

    /// The chunks, built on first use: whole for a short text, the start
    /// only for a long one (the rest comes from [`Draft::parse_job`]).
    pub fn chunks(&mut self) -> &Chunks {
        self.chunks_mut()
    }

    fn chunks_mut(&mut self) -> &mut Chunks {
        self.with_chunks(|chunks, _| chunks)
    }

    /// The chunks (built on first use) and the text, borrowed together.
    fn with_chunks<'a, R: 'a>(&'a mut self, f: impl FnOnce(&'a mut Chunks, &'a str) -> R) -> R {
        let text = &self.text;
        let chunks = self.chunks.get_or_insert_with(|| {
            if text.len() <= SYNC_OPEN_BYTES {
                Chunks::build(text)
            } else {
                Chunks::build_prefix(text, SYNC_OPEN_BYTES)
            }
        });
        f(chunks, text)
    }

    /// The chunks as they are, if built.
    pub fn chunks_now(&self) -> Option<&Chunks> {
        self.chunks.as_ref()
    }

    /// Parses again, on this thread, the stale chunks around the selection
    /// (where the last edit was) that `budget` allows; true when no chunk
    /// is left stale anywhere (no [`Draft::parse_job`] needed).
    pub fn refresh(&mut self, budget: Budget) -> bool {
        let range = self.selection.range();
        self.with_chunks(|chunks, text| {
            chunks.parse_near(text, range, budget);
            chunks.is_fresh()
        })
    }

    /// The text's generation: it changes with every edit.
    pub fn generation(&self) -> u64 {
        self.generation
    }

    /// A parse of the whole text to run off the UI thread, when the chunks
    /// are not all fresh.
    pub fn parse_job(&mut self) -> Option<ParseJob> {
        if !self.chunks_mut().needs_build() {
            return None;
        }
        Some(ParseJob {
            generation: self.generation,
            text: self.text.clone(),
        })
    }

    /// A parse made off the UI thread lands: it replaces the chunks, with
    /// the edits made since it started shifted onto it (their chunks stale
    /// again). Dropped when those edits are no longer known.
    pub fn accept(&mut self, parsed: Parsed) -> bool {
        let mut chunks = parsed.chunks;
        if parsed.generation != self.generation {
            let since: Vec<_> = self
                .log
                .iter()
                .filter(|(g, _, _)| *g > parsed.generation)
                .collect();
            let known = self
                .log
                .first()
                .is_some_and(|(g, _, _)| *g <= parsed.generation + 1);
            if !known || since.len() as u64 != self.generation - parsed.generation {
                return false;
            }
            for (_, range, len) in since {
                chunks.edited(range.clone(), *len, None);
            }
        }
        self.log.retain(|(g, _, _)| *g > parsed.generation);
        self.chunks = Some(chunks);
        self.near = None;
        true
    }

    /// The whole outline and every block, its spans indexing into it
    /// (everything parsed first, on this thread).
    pub fn whole(&mut self) -> (Outline, Vec<Block>) {
        self.with_chunks(|chunks, text| {
            chunks.parse_all(text, Budget::UNLIMITED);
            chunks.whole(text.len())
        })
    }

    pub fn outline(&mut self) -> Outline {
        self.whole().0
    }

    pub fn blocks(&mut self) -> Vec<Block> {
        self.whole().1
    }

    /// The blocks that show their source: those the selection touches.
    pub fn active_blocks(&mut self) -> (Vec<Block>, Range<usize>) {
        let b = self.blocks();
        let active = active_blocks(&b, self.selection);
        (b, active)
    }

    /// The blocks the selection touches, from the chunks around it, parsed
    /// within the UI budget (a stale chunk gives its shifted blocks).
    pub fn active_blocks_fresh(&mut self) -> Vec<Block> {
        let range = self.selection.range();
        let near: Vec<Block> = self.with_chunks(|chunks, text| {
            chunks.parse_near(text, range.clone(), Budget::UI);
            let first = chunks.index_at(range.start);
            let last = chunks.index_at(range.end);
            chunks.list[first..=last]
                .iter()
                .flat_map(|c| c.blocks())
                .collect()
        });
        let active = active_blocks(&near, self.selection);
        near[active].to_vec()
    }

    fn ctx(&mut self) -> Ctx<'_> {
        if self.near.is_none() {
            let range = self.selection.range();
            let outline = self.with_chunks(|chunks, text| {
                chunks.parse_near(text, range.clone(), Budget::UI);
                chunks.outline_around(range, text.len())
            });
            self.near = Some(outline);
        }
        Ctx {
            text: &self.text,
            outline: self.near.as_ref().expect("set above"),
            selection: self.selection,
            line_ending: self.line_ending,
        }
    }

    /// The text changed: `range` became `new_len` bytes.
    fn changed(&mut self, range: Range<usize>, new_len: usize) {
        self.generation += 1;
        if let Some(chunks) = &mut self.chunks {
            chunks.edited(range.clone(), new_len, Some(&self.text));
        }
        self.near = None;
        if self.log.len() >= LOG_MAX {
            self.log.clear();
        }
        self.log.push((self.generation, range.clone(), new_len));
        self.changes.push((range, new_len));
    }

    /// Applies a change and records it for undo.
    pub fn apply(&mut self, change: Change, kind: EditKind, now_ms: u64) {
        let before = self.selection;
        let edit = change.edit;
        if edit.range.end > self.text.len()
            || !self.text.is_char_boundary(edit.range.start)
            || !self.text.is_char_boundary(edit.range.end)
        {
            return;
        }
        let inverse = edit.apply(&mut self.text);
        self.changed(edit.range.clone(), edit.text.len());
        self.selection = change.selection.clamped(&self.text);
        self.history
            .record(kind, edit, inverse, before, self.selection, now_ms);
    }

    /// An input method's composition starts at the selection: what the
    /// selection holds goes, in the step its commit will close. Returns
    /// where the composition is.
    pub fn compose_start(&mut self, now_ms: u64) -> usize {
        let range = self.selection.range();
        self.history.break_group();
        if !range.is_empty() {
            let change = Change {
                edit: Edit::new(range.clone(), ""),
                selection: Selection::caret(range.start),
            };
            self.apply(change, EditKind::Composition, now_ms);
        }
        range.start
    }

    /// An input method commits `text` at `at`: one undo step with what
    /// its start removed, closed so typing after it starts a step of its
    /// own.
    pub fn compose_commit(&mut self, at: usize, text: &str, now_ms: u64) {
        if !text.is_empty() {
            let change = Change {
                edit: Edit::new(at..at, text),
                selection: Selection::caret(at + text.len()),
            };
            self.apply(change, EditKind::Composition, now_ms);
        }
        self.history.break_group();
    }

    /// Text typed at the caret, with wrap-on-type over a selection.
    pub fn type_text(&mut self, typed: &str, now_ms: u64) -> bool {
        let wraps = !self.selection.is_empty() && matches!(typed, "*" | "_" | "`" | "~");
        let ctx = self.ctx();
        let change = commands::type_text(&ctx, typed);
        match change {
            Some(c) => {
                let kind = if wraps {
                    EditKind::Command
                } else {
                    EditKind::Typing
                };
                self.apply(c, kind, now_ms);
                true
            }
            None => false,
        }
    }

    /// `Backspace`: the selection, or the char before the caret (a CRLF
    /// is one).
    pub fn backspace(&mut self, now_ms: u64) -> bool {
        let r = self.selection.range();
        let range = if r.is_empty() {
            if r.start == 0 {
                return false;
            }
            let mut start = floor_boundary(&self.text, r.start - 1);
            if self.text[..r.start].ends_with("\r\n") {
                start = r.start - 2;
            }
            start..r.start
        } else {
            r
        };
        self.delete_range(range, now_ms)
    }

    /// `Delete`: the selection, or the char after the caret.
    pub fn delete_forward(&mut self, now_ms: u64) -> bool {
        let r = self.selection.range();
        let range = if r.is_empty() {
            let Some(c) = self.text[r.start..].chars().next() else {
                return false;
            };
            let len = if self.text[r.start..].starts_with("\r\n") {
                2
            } else {
                c.len_utf8()
            };
            r.start..r.start + len
        } else {
            r
        };
        self.delete_range(range, now_ms)
    }

    fn delete_range(&mut self, range: Range<usize>, now_ms: u64) -> bool {
        let start = range.start;
        self.apply(
            Change {
                edit: Edit::new(range, ""),
                selection: Selection::caret(start),
            },
            EditKind::Deleting,
            now_ms,
        );
        true
    }

    /// Runs a command; `KeyResult::Pass` leaves the key to the focus order.
    pub fn command(&mut self, command: Command, now_ms: u64) -> KeyResult {
        if let Command::ToggleTask(at) = command {
            // The box may be far from the caret: the outline around it.
            let outline = self.with_chunks(|chunks, text| {
                chunks.parse_near(text, at..at, Budget::UI);
                chunks.outline_around(at..at, text.len())
            });
            let change = commands::toggle_task(&self.text, &outline, at, self.selection);
            let result = opt(change);
            if let KeyResult::Changed(change) = &result {
                self.apply(change.clone(), EditKind::Command, now_ms);
            }
            return result;
        }
        if let Command::Slash { slash, item } = command {
            return self.slash(slash, item, now_ms);
        }
        let ctx = self.ctx();
        let result = match &command {
            Command::Mark(m) => opt(commands::toggle_mark(&ctx, *m)),
            Command::Heading(level) => opt(commands::set_heading(&ctx, *level)),
            Command::List(kind) => opt(commands::toggle_list(&ctx, *kind)),
            Command::Quote => opt(commands::toggle_quote(&ctx)),
            Command::Enter => KeyResult::Changed(commands::enter(&ctx)),
            Command::ShiftEnter => commands::shift_enter(&ctx),
            Command::Indent => commands::indent(&ctx, false),
            Command::Outdent => commands::indent(&ctx, true),
            Command::Link { url, label } => opt(commands::set_link(&ctx, url, label.as_deref())),
            Command::RemoveLink => opt(commands::remove_link(&ctx)),
            // Done above.
            Command::Slash { .. } | Command::ToggleTask(_) => KeyResult::Consumed,
        };
        if let KeyResult::Changed(change) = &result {
            self.apply(change.clone(), EditKind::Command, now_ms);
        }
        result
    }

    /// Whether the `/` just typed opens the slash menu.
    pub fn slash_opens(&mut self) -> bool {
        commands::slash_opens(&self.ctx())
    }

    /// Takes the typed `/query` away, then does what `item` says, as one
    /// step: `undo` brings the `/query` back.
    fn slash(&mut self, slash: usize, item: SlashItem, now_ms: u64) -> KeyResult {
        let at = self.selection.head;
        if commands::slash_query(&self.text, slash, self.selection).is_none() {
            return KeyResult::Consumed;
        }
        let typed = Change {
            edit: Edit::new(slash..at, ""),
            selection: Selection::caret(slash),
        };
        self.apply(typed.clone(), EditKind::Command, now_ms);
        let written = match item {
            SlashItem::Heading(level) => self.command(Command::Heading(level), now_ms),
            SlashItem::List(kind) => self.command(Command::List(kind), now_ms),
            SlashItem::Quote => self.command(Command::Quote, now_ms),
            block => {
                let result = opt(commands::insert_block(&self.ctx(), &block));
                if let KeyResult::Changed(change) = &result {
                    self.apply(change.clone(), EditKind::Command, now_ms);
                }
                result
            }
        };
        match written {
            KeyResult::Changed(change) => {
                self.history.join_last();
                KeyResult::Changed(change)
            }
            _ => KeyResult::Changed(typed),
        }
    }

    /// The destination of the link around the selection, if any (the link
    /// popover on an existing link).
    pub fn link_at(&mut self) -> Option<String> {
        let range = self.selection.range();
        let ctx = self.ctx();
        let link = ctx
            .outline
            .innermost_over(range, |k| k == crate::outline::Kind::Link)?;
        let src = &ctx.text[ctx.outline.range(link)];
        Some(link_destination(src))
    }

    /// The formats the whole selection has (the bubble shows them
    /// selected; pressing one removes it).
    pub fn formats(&mut self) -> Formats {
        use crate::outline::Kind;
        let range = self.selection.range();
        let ctx = self.ctx();
        let o = ctx.outline;
        let over = |kind: Kind| o.innermost_over(range.clone(), |k| k == kind).is_some();
        let heading = o
            .innermost_over(range.clone(), |k| matches!(k, Kind::Heading { .. }))
            .and_then(|h| match o.kind(h) {
                Kind::Heading { depth, .. } => Some(depth),
                _ => None,
            })
            .unwrap_or(0);
        let item = o.innermost_over(range.clone(), |k| matches!(k, Kind::ListItem { .. }));
        let (bullets, tasks, numbers) = match item.map(|i| (o.kind(i), o.spans[i].parent)) {
            Some((Kind::ListItem { checked }, Some(list))) => match o.kind(list) {
                Kind::List { ordered: true, .. } => (false, false, true),
                _ => (checked.is_none(), checked.is_some(), false),
            },
            _ => (false, false, false),
        };
        Formats {
            bold: over(Kind::Strong),
            italic: over(Kind::Emphasis),
            code: over(Kind::InlineCode),
            strike: over(Kind::Delete),
            link: over(Kind::Link),
            heading,
            bullets,
            numbers,
            tasks,
            quote: over(Kind::Blockquote),
        }
    }

    /// Pastes the clipboard's text (one undo step).
    pub fn paste(&mut self, clip: Clipboard, plain_only: bool, now_ms: u64) -> PasteOutcome {
        let ctx = self.ctx();
        let outcome = paste::paste(&ctx, clip, plain_only);
        if let Some(change) = &outcome.change {
            self.apply(change.clone(), EditKind::Command, now_ms);
        }
        outcome
    }

    /// `Mod+Z` inside the draft; `false` when its history is empty.
    pub fn undo(&mut self) -> bool {
        let Some(replay) = self.history.undo() else {
            return false;
        };
        self.replay(replay.edits, replay.selection);
        true
    }

    pub fn redo(&mut self) -> bool {
        let Some(replay) = self.history.redo() else {
            return false;
        };
        self.replay(replay.edits, replay.selection);
        true
    }

    fn replay(&mut self, edits: Vec<Edit>, selection: Selection) {
        for edit in edits {
            edit.apply(&mut self.text);
            self.changed(edit.range.clone(), edit.text.len());
        }
        self.selection = selection.clamped(&self.text);
    }

    pub fn can_undo(&self) -> bool {
        self.history.can_undo()
    }

    pub fn can_redo(&self) -> bool {
        self.history.can_redo()
    }
}

/// What formats a selection has, all over it.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Formats {
    pub bold: bool,
    pub italic: bool,
    pub code: bool,
    pub strike: bool,
    pub link: bool,
    /// 0 when not in a heading.
    pub heading: u8,
    pub bullets: bool,
    pub numbers: bool,
    pub tasks: bool,
    pub quote: bool,
}

/// A link's destination from its source: `[text](dest "title")`, `<dest>`,
/// or a bare address.
fn link_destination(src: &str) -> String {
    let dest = match src.rfind("](") {
        Some(i) if src.ends_with(')') => {
            let inner = &src[i + 2..src.len() - 1];
            let inner = inner.trim();
            if let Some(rest) = inner.strip_prefix('<') {
                rest.split('>').next().unwrap_or("")
            } else {
                inner.split_whitespace().next().unwrap_or("")
            }
        }
        _ => src.trim_start_matches('<').trim_end_matches('>'),
    };
    dest.to_string()
}

fn opt(change: Option<Change>) -> KeyResult {
    match change {
        Some(c) => KeyResult::Changed(c),
        None => KeyResult::Consumed,
    }
}
