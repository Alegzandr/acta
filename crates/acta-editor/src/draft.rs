//! The draft: the stored text as a string, edited one byte range at a time,
//! with its selection, its outline and its own undo history.

use std::ops::Range;

use crate::commands::{self, Ctx, KeyResult, ListKind, Mark};
use crate::outline::{Block, Outline, active_blocks, blocks};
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
    outline: Option<Outline>,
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
            outline: None,
        }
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
        }
        self.selection = selection;
    }

    pub fn outline(&mut self) -> &Outline {
        self.outline
            .get_or_insert_with(|| Outline::parse(&self.text))
    }

    pub fn blocks(&mut self) -> Vec<Block> {
        let outline = self
            .outline
            .get_or_insert_with(|| Outline::parse(&self.text));
        blocks(&self.text, outline)
    }

    /// The blocks that show their source: those the selection touches.
    pub fn active_blocks(&mut self) -> (Vec<Block>, Range<usize>) {
        let b = self.blocks();
        let active = active_blocks(&b, self.selection);
        (b, active)
    }

    fn ctx(&mut self) -> Ctx<'_> {
        let outline = self
            .outline
            .get_or_insert_with(|| Outline::parse(&self.text));
        Ctx {
            text: &self.text,
            outline,
            selection: self.selection,
            line_ending: self.line_ending,
        }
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
        self.outline = None;
        self.selection = change.selection.clamped(&self.text);
        self.history
            .record(kind, edit, inverse, before, self.selection, now_ms);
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
            Command::ToggleTask(at) => opt(commands::toggle_task(
                ctx.text,
                ctx.outline,
                *at,
                ctx.selection,
            )),
        };
        if let KeyResult::Changed(change) = &result {
            self.apply(change.clone(), EditKind::Command, now_ms);
        }
        result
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
        }
        self.outline = None;
        self.selection = selection.clamped(&self.text);
    }

    pub fn can_undo(&self) -> bool {
        self.history.can_undo()
    }

    pub fn can_redo(&self) -> bool {
        self.history.can_redo()
    }
}

fn opt(change: Option<Change>) -> KeyResult {
    match change {
        Some(c) => KeyResult::Changed(c),
        None => KeyResult::Consumed,
    }
}
