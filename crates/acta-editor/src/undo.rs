//! The draft's own undo history (components-editor.md 5, Undo): a run of
//! typing is one step until 1 s without a key, a caret jump, or a change of
//! kind; every command is a step of its own; 500 steps per editor session.

use crate::text::{Edit, Selection};

/// How long a pause ends a run of typing.
pub const GROUP_PAUSE_MS: u64 = 1_000;
/// Steps kept per editor session.
pub const MAX_STEPS: usize = 500;

/// What an edit was, for grouping.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EditKind {
    /// Characters typed (and a selection they replaced).
    Typing,
    /// `Backspace` and `Delete`.
    Deleting,
    /// Anything else: a format, a list key, a paste, a task toggle, a
    /// dictation take, a file attached. Always a step of its own.
    Command,
    /// An input method's composition: what it replaced and the text it
    /// committed are one step, however long it took, never part of the
    /// typing around it (the draft closes it once committed).
    Composition,
}

#[derive(Clone, Debug)]
struct Applied {
    /// The edit as applied, and the one that undoes it.
    edit: Edit,
    inverse: Edit,
}

/// One undo step: one or more edits applied in order.
#[derive(Clone, Debug)]
struct Step {
    kind: EditKind,
    edits: Vec<Applied>,
    before: Selection,
    after: Selection,
    /// When the last edit of the step was made, in ms.
    at_ms: u64,
    /// Typing may extend this step.
    open: bool,
}

#[derive(Clone, Debug, Default)]
pub struct History {
    undo: Vec<Step>,
    redo: Vec<Step>,
}

/// What `undo` or `redo` asks the draft to do: these edits, in order, then
/// this selection.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Replay {
    pub edits: Vec<Edit>,
    pub selection: Selection,
}

impl History {
    pub fn new() -> Self {
        Self::default()
    }

    /// Records an edit that was just applied: `inverse` undoes it,
    /// `before` and `after` are the selections around it.
    pub fn record(
        &mut self,
        kind: EditKind,
        edit: Edit,
        inverse: Edit,
        before: Selection,
        after: Selection,
        now_ms: u64,
    ) {
        self.redo.clear();
        let applied = Applied { edit, inverse };
        if let Some(last) = self.undo.last_mut() {
            let continues = last.open
                && kind != EditKind::Command
                && last.kind == kind
                && (kind == EditKind::Composition
                    || now_ms.saturating_sub(last.at_ms) < GROUP_PAUSE_MS)
                && last.after == before;
            if continues {
                last.edits.push(applied);
                last.after = after;
                last.at_ms = now_ms;
                return;
            }
            last.open = false;
        }
        self.undo.push(Step {
            kind,
            edits: vec![applied],
            before,
            after,
            at_ms: now_ms,
            open: kind != EditKind::Command,
        });
        if self.undo.len() > MAX_STEPS {
            self.undo.remove(0);
        }
    }

    /// Ends the current run of typing (a caret jump, a click).
    pub fn break_group(&mut self) {
        if let Some(last) = self.undo.last_mut() {
            last.open = false;
        }
    }

    /// Makes one step of the last two.
    pub fn join_last(&mut self) {
        if let Some(last) = self.undo.pop() {
            match self.undo.last_mut() {
                Some(step) => {
                    step.edits.extend(last.edits);
                    step.after = last.after;
                    step.at_ms = last.at_ms;
                    step.open = false;
                }
                None => self.undo.push(last),
            }
        }
    }

    pub fn can_undo(&self) -> bool {
        !self.undo.is_empty()
    }

    pub fn can_redo(&self) -> bool {
        !self.redo.is_empty()
    }

    /// The edits that undo the last step, or `None` when the draft's
    /// history is empty (`Mod+Z` then does nothing).
    pub fn undo(&mut self) -> Option<Replay> {
        let mut step = self.undo.pop()?;
        step.open = false;
        let replay = Replay {
            edits: step.edits.iter().rev().map(|a| a.inverse.clone()).collect(),
            selection: step.before,
        };
        self.redo.push(step);
        Some(replay)
    }

    /// The edits that redo the last undone step.
    pub fn redo(&mut self) -> Option<Replay> {
        let step = self.redo.pop()?;
        let replay = Replay {
            edits: step.edits.iter().map(|a| a.edit.clone()).collect(),
            selection: step.after,
        };
        self.undo.push(step);
        Some(replay)
    }

    pub fn steps(&self) -> usize {
        self.undo.len()
    }
}
