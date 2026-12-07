//! Who writes what (docs/design/components-records.md 5): every multi-line
//! editor is a note, a correction of text that already exists, a setting
//! (a contact's "How to address them") or a read-only viewer. A blank
//! multi-line editor for anything but a note is a defect. Debug builds keep
//! a list of the editors made, so the `focus-walk` test hook can check that
//! none but a note editor is ever reachable blank.

use gpui_kit::Entity;
use gpui_kit::component::input::TextareaState;

use crate::md_editor::MdEditor;

/// What a multi-line editor is for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Class {
    /// Quick capture, the inbox's capture editor, a note being edited.
    Note,
    /// An editor opened on existing text (a state, a description, an
    /// entry, a question, an answer, a document): never blank when opened.
    Correction,
    /// A configuration value that may start empty.
    Setting,
    /// Text shown, not typed (a file viewer).
    Viewer,
}

/// An editor made: a plain multi-line input (a viewer, a setting) or a
/// Markdown editor.
#[cfg(debug_assertions)]
enum Made {
    Plain(gpui_kit::WeakEntity<TextareaState>),
    Markdown(gpui_kit::WeakEntity<MdEditor>),
}

#[cfg(debug_assertions)]
impl Made {
    fn alive(&self) -> bool {
        match self {
            Made::Plain(e) => e.upgrade().is_some(),
            Made::Markdown(e) => e.upgrade().is_some(),
        }
    }

    /// Its text and whether it has the keyboard, when it still exists.
    fn read(
        &self,
        window: Option<&gpui_kit::Window>,
        cx: &gpui_kit::App,
    ) -> Option<(String, bool)> {
        use gpui_kit::Focusable as _;
        match self {
            Made::Plain(e) => {
                let e = e.upgrade()?;
                let focused =
                    window.is_some_and(|w| e.read(cx).focus_handle(cx).contains_focused(w, cx));
                Some((e.read(cx).value().to_string(), focused))
            }
            Made::Markdown(e) => {
                let e = e.upgrade()?;
                let focused =
                    window.is_some_and(|w| e.read(cx).focus_handle(cx).contains_focused(w, cx));
                Some((e.read(cx).value().to_string(), focused))
            }
        }
    }
}

#[cfg(debug_assertions)]
thread_local! {
    static MADE: std::cell::RefCell<Vec<(Made, Class)>> =
        const { std::cell::RefCell::new(Vec::new()) };
}

#[cfg(debug_assertions)]
fn push(made: Made, class: Class) {
    MADE.with(|list| {
        let mut list = list.borrow_mut();
        list.retain(|(e, _)| e.alive());
        list.push((made, class));
    });
}

/// Declare what `editor` is for (kept in debug builds only).
pub fn track(editor: &Entity<TextareaState>, class: Class) {
    #[cfg(debug_assertions)]
    push(Made::Plain(editor.downgrade()), class);
    #[cfg(not(debug_assertions))]
    let _ = (editor, class);
}

/// Declare what a Markdown `editor` is for (kept in debug builds only).
pub fn track_md(editor: &Entity<MdEditor>, class: Class) {
    #[cfg(debug_assertions)]
    push(Made::Markdown(editor.downgrade()), class);
    #[cfg(not(debug_assertions))]
    let _ = (editor, class);
}

/// Debug builds: the live editors that break the rule, by class: a
/// correction editor with no text. Its text is checked as it is now, so a
/// walk that types nothing finds every blank one it could reach.
#[cfg(debug_assertions)]
pub fn blank_corrections(cx: &gpui_kit::App) -> usize {
    MADE.with(|made| {
        made.borrow()
            .iter()
            .filter_map(|(e, class)| Some((e.read(None, cx)?.0, *class)))
            .filter(|(value, class)| breaks_rule(*class, value))
            .count()
    })
}

/// Debug builds: the class of the editor that has the keyboard, if any.
#[cfg(debug_assertions)]
pub fn focused(window: &gpui_kit::Window, cx: &gpui_kit::App) -> Option<(Class, bool)> {
    MADE.with(|made| {
        made.borrow().iter().find_map(|(e, class)| {
            let (value, focused) = e.read(Some(window), cx)?;
            focused.then(|| (*class, blank(&value)))
        })
    })
}

/// No text to correct: empty or whitespace only.
#[cfg(any(debug_assertions, test))]
fn blank(text: &str) -> bool {
    text.trim().is_empty()
}

/// Whether reaching an editor of `class` that holds `text` breaks the rule.
#[cfg(any(debug_assertions, test))]
fn breaks_rule(class: Class, text: &str) -> bool {
    class == Class::Correction && blank(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_blank_correction_breaks_the_rule() {
        assert!(breaks_rule(Class::Correction, " \n"));
        assert!(!breaks_rule(Class::Correction, "Where it stands"));
        assert!(!breaks_rule(Class::Note, ""));
        assert!(!breaks_rule(Class::Setting, ""));
        assert!(!breaks_rule(Class::Viewer, ""));
    }
}
