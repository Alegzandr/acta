//! The viewer tab's own back and forward (docs/design/components-repo.md
//! 5.R.4): the files and diffs it showed, each with its scroll. For the
//! session only, never written.

use super::DiffRef;
use crate::files_view::FileRef;

/// Entries kept; the oldest goes first.
const KEPT: usize = 100;

#[derive(Clone, Debug)]
pub(super) enum Entry {
    File(FileRef),
    Diff(DiffRef),
}

impl Entry {
    /// The same file or the same diff (a file's mark may have changed).
    fn same(&self, other: &Entry) -> bool {
        match (self, other) {
            (Entry::File(a), Entry::File(b)) => a.folder == b.folder && a.rel == b.rel,
            (Entry::Diff(a), Entry::Diff(b)) => {
                a.folder == b.folder && a.commit == b.commit && a.file.path == b.file.path
            }
            _ => false,
        }
    }
}

#[derive(Default)]
pub(super) struct History {
    entries: Vec<(Entry, u32)>,
    at: usize,
}

impl History {
    /// `entry` is shown, from a view scrolled to `scroll`: what was ahead
    /// is forgotten. What is shown already is not added again.
    pub fn push(&mut self, entry: Entry, scroll: u32) {
        if let Some((now, at)) = self.entries.get_mut(self.at) {
            *at = scroll;
            if now.same(&entry) {
                *now = entry;
                return;
            }
            self.entries.truncate(self.at + 1);
        }
        self.entries.push((entry, 0));
        if self.entries.len() > KEPT {
            self.entries.remove(0);
        }
        self.at = self.entries.len() - 1;
    }

    pub fn can(&self, back: bool) -> bool {
        if back {
            self.at > 0
        } else {
            self.at + 1 < self.entries.len()
        }
    }

    /// One step: what to show, and the scroll it had.
    pub fn step(&mut self, back: bool, scroll: u32) -> Option<(Entry, u32)> {
        if !self.can(back) {
            return None;
        }
        self.entries[self.at].1 = scroll;
        self.at = if back { self.at - 1 } else { self.at + 1 };
        self.entries.get(self.at).cloned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn file(rel: &str) -> Entry {
        Entry::File(FileRef {
            folder: PathBuf::from("/w/alexandre"),
            folder_name: "alexandre".into(),
            rel: rel.into(),
            mark: None,
        })
    }

    fn rel(step: Option<(Entry, u32)>) -> Option<(String, u32)> {
        match step? {
            (Entry::File(f), scroll) => Some((f.rel, scroll)),
            _ => None,
        }
    }

    #[test]
    fn back_and_forward_keep_the_scroll_and_a_new_file_drops_what_was_ahead() {
        let mut h = History::default();
        assert!(!h.can(true) && !h.can(false));
        h.push(file("a"), 0);
        h.push(file("b"), 120);
        h.push(file("c"), 40);
        // The same file again adds nothing.
        h.push(file("c"), 60);
        assert_eq!(rel(h.step(true, 60)), Some(("b".into(), 40)));
        assert_eq!(rel(h.step(true, 5)), Some(("a".into(), 120)));
        assert_eq!(rel(h.step(true, 0)), None);
        assert_eq!(rel(h.step(false, 7)), Some(("b".into(), 5)));
        assert!(h.can(false));
        h.push(file("d"), 0);
        assert!(!h.can(false));
        assert_eq!(rel(h.step(true, 0)), Some(("b".into(), 0)));
        for i in 0..2 * KEPT {
            h.push(file(&i.to_string()), 0);
        }
        assert_eq!(h.entries.len(), KEPT);
    }
}
