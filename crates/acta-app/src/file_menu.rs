//! A file's menu (docs/design/components-repo.md 5.R.3, Row menu): the row
//! menu of the Files view and the `ellipsis` of the viewer's strip, one
//! model for both. It opens with the pointer or `Shift+F10`, and `Up`,
//! `Down`, `Enter` and `Esc` work in it.

use std::path::{Path, PathBuf};

use acta_core::repo::fs::Opening;
use gpui::prelude::FluentBuilder as _;
use gpui::{
    App, ClipboardItem, Context, Div, ParentElement, Stateful, StatefulInteractiveElement, Window,
};

use crate::files_view::FileRef;
use crate::i18n::{Key, Locale, text};
use crate::menu;
use crate::settings;
use crate::theme::Tokens;
use crate::ui;

/// What "Mention in Claude Code" names (5.R.8).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Mention {
    /// A file or a folder, by its full path.
    Path(PathBuf),
    /// A commit, by its hash.
    Commit(String),
}

impl Mention {
    /// The text put at Claude Code's prompt, for a session working in
    /// `cwd`: nothing is sent, so a space ends it and no line break may be
    /// in it (a name that holds a control character is not typed at all).
    pub fn text(&self, cwd: &Path) -> Option<String> {
        let words = match self {
            Self::Commit(hash) => format!("commit {}", hash.get(..12).unwrap_or(hash)),
            Self::Path(path) => {
                let named = match path.strip_prefix(cwd) {
                    Ok(rel) if rel.as_os_str().is_empty() => ".".into(),
                    Ok(rel) => rel
                        .to_string_lossy()
                        .replace(std::path::MAIN_SEPARATOR, "/"),
                    // One kind of separator: a path is a folder and a
                    // relative path joined.
                    Err(_) => path
                        .components()
                        .collect::<PathBuf>()
                        .to_string_lossy()
                        .into_owned(),
                };
                if named.contains(char::is_whitespace) {
                    format!("@\"{named}\"")
                } else {
                    format!("@{named}")
                }
            }
        };
        (!words.contains(char::is_control)).then(|| words + " ")
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Act {
    Open,
    OpenDefault,
    Show,
    Reveal,
    Mention,
    Changes,
    History,
    CopyPath,
    CopyRelative,
}

/// Where the menu was opened.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Place {
    /// A row of the Files view.
    Row,
    /// The viewer's strip, on a file.
    Viewer,
    /// The viewer's strip, on a diff.
    Diff,
}

pub struct FileMenu {
    pub file: FileRef,
    pub place: Place,
    pub dir: bool,
    /// On disk (a deleted file is not).
    pub exists: bool,
    /// In a repository.
    pub repo: bool,
    /// Whether the system may open it, read off the UI thread ("Open in
    /// default app" waits for it, disabled).
    pub opening: Option<Opening>,
    /// The item under the keyboard.
    at: Option<Act>,
}

/// What a key did in the menu.
#[derive(Debug, PartialEq, Eq)]
pub enum Pressed {
    Moved,
    Run(Act),
    Close,
}

impl FileMenu {
    pub fn new(file: FileRef, place: Place, dir: bool, exists: bool, repo: bool) -> Self {
        Self {
            file,
            place,
            dir,
            exists,
            repo,
            opening: None,
            at: None,
        }
    }

    /// [`Self::opening`] of `file`, unless the menu is another file's now.
    pub fn opens(&mut self, file: &FileRef, opening: Opening) {
        if self.file.folder == file.folder && self.file.rel == file.rel {
            self.opening = Some(opening);
        }
    }

    /// The items, in groups a separator parts.
    fn groups(&self) -> [Vec<Act>; 3] {
        let mut first = Vec::new();
        if !self.dir {
            if self.place != Place::Viewer && (self.exists || self.place == Place::Row) {
                first.push(Act::Open);
            }
            first.push(Act::OpenDefault);
        }
        first.push(Act::Show);
        if self.place != Place::Row {
            first.push(Act::Reveal);
        }
        let mut second = vec![Act::Mention];
        if self.file.mark.is_some() && !self.dir && self.place != Place::Diff {
            second.push(Act::Changes);
        }
        if self.repo {
            second.push(Act::History);
        }
        [first, second, vec![Act::CopyPath, Act::CopyRelative]]
    }

    fn enabled(&self, act: Act) -> bool {
        match act {
            Act::OpenDefault => self.exists && self.opening == Some(Opening::Yes),
            Act::Show | Act::Reveal => self.exists,
            _ => true,
        }
    }

    fn label(&self, act: Act, locale: Locale) -> String {
        let key = match act {
            Act::Open if self.place == Place::Diff => Key::DiffOpenCurrent,
            Act::History if self.dir => Key::FilesFolderHistory,
            act => crate::repo_commands::act_key(act),
        };
        text(locale, key)
    }

    /// A key while the menu is open: `None` for a key it does not take.
    pub fn key(&mut self, key: &str) -> Option<Pressed> {
        let items: Vec<Act> = self
            .groups()
            .concat()
            .into_iter()
            .filter(|a| self.enabled(*a))
            .collect();
        let at = self.at.and_then(|a| items.iter().position(|i| *i == a));
        let last = items.len() - 1;
        let to = match key {
            "down" => at.map_or(0, |i| if i == last { 0 } else { i + 1 }),
            "up" => at.map_or(last, |i| if i == 0 { last } else { i - 1 }),
            "home" => 0,
            "end" => last,
            "enter" | "space" => {
                return Some(at.map_or(Pressed::Moved, |i| Pressed::Run(items[i])));
            }
            "escape" => return Some(Pressed::Close),
            _ => return None,
        };
        self.at = Some(items[to]);
        Some(Pressed::Moved)
    }

    /// The menu's panel; `run` does what was chosen and closes it.
    pub fn panel<V: 'static>(
        &self,
        id: &'static str,
        t: &Tokens,
        cx: &mut Context<V>,
        run: impl Fn(&mut V, Act, &mut Window, &mut Context<V>) + Clone + 'static,
    ) -> Stateful<Div> {
        let locale = settings::locale(cx);
        let mut panel = menu::panel(id, t);
        let mut n = 0usize;
        for (g, group) in self.groups().into_iter().enumerate() {
            if g > 0 {
                panel = panel.child(menu::separator(t));
            }
            for act in group {
                n += 1;
                let label = self.label(act, locale);
                if !self.enabled(act) {
                    let program = act == Act::OpenDefault && self.opening == Some(Opening::Program);
                    panel = panel.child(
                        menu::disabled_item(("file-menu", n), label, None, t)
                            .when(program, |item| {
                                item.tooltip(ui::tip(text(locale, Key::FilesNoRun)))
                            }),
                    );
                    continue;
                }
                let run = run.clone();
                panel = panel.child(
                    menu::item(("file-menu", n), None, label, None, self.at == Some(act), t)
                        .on_click(cx.listener(move |view, _, window, cx| {
                            run(view, act, window, cx);
                            cx.notify();
                        })),
                );
            }
        }
        panel
    }
}

/// Does what needs nothing but the file: the system's opener and file
/// manager, and the two copies. False for what the caller does itself.
pub fn run_here(act: Act, file: &FileRef, cx: &mut App) -> bool {
    let path = file.path();
    match act {
        Act::OpenDefault => cx.open_with_system(&path),
        Act::Show => cx.reveal_path(&path),
        Act::CopyPath => cx.write_to_clipboard(ClipboardItem::new_string(
            path.to_string_lossy().into_owned(),
        )),
        Act::CopyRelative => cx.write_to_clipboard(ClipboardItem::new_string(file.rel.clone())),
        _ => return false,
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use acta_core::repo::Mark;

    fn file(mark: Option<Mark>) -> FileRef {
        FileRef {
            folder: PathBuf::from("/w/alexandre"),
            folder_name: "alexandre".into(),
            rel: "src/lib.rs".into(),
            mark,
        }
    }

    #[test]
    fn a_mention_is_relative_to_the_session_and_never_a_line() {
        let cwd = Path::new("/w/alexandre");
        let text = |p: &str| Mention::Path(PathBuf::from(p)).text(cwd);
        assert_eq!(
            text("/w/alexandre/src/lib.rs").as_deref(),
            Some("@src/lib.rs ")
        );
        assert_eq!(text("/w/alexandre").as_deref(), Some("@. "));
        assert_eq!(
            text("/w/alexandre/my notes.md").as_deref(),
            Some("@\"my notes.md\" ")
        );
        let outside = PathBuf::from("/w/other/a.md");
        assert_eq!(
            Mention::Path(outside.clone()).text(cwd),
            Some(format!(
                "@{} ",
                outside.components().collect::<PathBuf>().display()
            ))
        );
        assert_eq!(text("/w/alexandre/a\nb"), None);
        let commit = Mention::Commit("a1b2c3d4e5f60718293a".into());
        assert_eq!(commit.text(cwd).as_deref(), Some("commit a1b2c3d4e5f6 "));
    }

    #[test]
    fn a_program_and_a_deleted_file_are_never_opened() {
        let mut menu = FileMenu::new(file(None), Place::Row, false, true, true);
        assert!(!menu.enabled(Act::OpenDefault), "not known yet");
        menu.opening = Some(Opening::Never);
        assert!(!menu.enabled(Act::OpenDefault));
        menu.opening = Some(Opening::Program);
        assert!(!menu.enabled(Act::OpenDefault));
        menu.opening = Some(Opening::Yes);
        assert!(menu.enabled(Act::OpenDefault));
        menu.exists = false;
        assert!(!menu.enabled(Act::OpenDefault) && !menu.enabled(Act::Show));
        // The keyboard passes over what is disabled.
        assert_eq!(menu.key("down"), Some(Pressed::Moved));
        assert_eq!(menu.key("enter"), Some(Pressed::Run(Act::Open)));
        menu.key("down");
        assert_eq!(menu.key("enter"), Some(Pressed::Run(Act::Mention)));
        menu.key("end");
        menu.key("down");
        assert_eq!(menu.key("enter"), Some(Pressed::Run(Act::Open)));
        assert_eq!(menu.key("escape"), Some(Pressed::Close));
        assert_eq!(menu.key("x"), None);
    }

    #[test]
    fn a_late_answer_for_another_file_is_dropped() {
        let mut menu = FileMenu::new(file(None), Place::Viewer, false, true, true);
        let mut other = file(None);
        other.folder = PathBuf::from("/w/other");
        menu.opens(&other, Opening::Yes);
        assert!(!menu.enabled(Act::OpenDefault));
        menu.opens(&file(None), Opening::Yes);
        assert!(menu.enabled(Act::OpenDefault));
    }

    #[test]
    fn each_place_offers_its_own_items() {
        let has = |m: &FileMenu, a: Act| m.groups().concat().contains(&a);
        let row = FileMenu::new(file(Some(Mark::Modified)), Place::Row, false, true, true);
        assert!(has(&row, Act::Open) && has(&row, Act::Changes) && !has(&row, Act::Reveal));
        let viewer = FileMenu::new(file(None), Place::Viewer, false, true, false);
        assert!(has(&viewer, Act::Reveal) && !has(&viewer, Act::Open));
        assert!(!has(&viewer, Act::Changes) && !has(&viewer, Act::History));
        let gone = FileMenu::new(file(Some(Mark::Deleted)), Place::Diff, false, false, true);
        assert!(!has(&gone, Act::Open) && !has(&gone, Act::Changes));
        let folder = FileMenu::new(file(None), Place::Row, true, true, true);
        assert!(!has(&folder, Act::Open) && !has(&folder, Act::OpenDefault));
    }
}
