//! The palette's commands of Files, Commits and the file viewer
//! (docs/design/components-repo.md 5.R.11): what applies, and the labels.
//! The shell runs them (`shell_repo.rs`).

use crate::file_menu::Act;
use crate::files_view::show_key;
use crate::i18n::{Key, Locale, text};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum RepoCommand {
    /// "Show files of folder...", "Show commits of folder...".
    FilesOf,
    CommitsOf,
    /// "Show changed files only" / "Show all files": whether only the
    /// changed ones are shown now.
    ChangedOnly(bool),
    /// On the focused file, or the viewer's (or the focused commit, for
    /// "Mention in Claude Code").
    File(Act),
    FolderHistory,
    /// "Find in file".
    Find,
    /// "Show source" / "Show rendered": whether the source is shown now.
    Source(bool),
    NextChange,
    PreviousChange,
    NextFile,
    PreviousFile,
}

/// The file the commands act on.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct FocusedFile {
    pub dir: bool,
    pub changed: bool,
    /// On disk (a deleted file is not).
    pub exists: bool,
    /// In a repository.
    pub repo: bool,
    /// The viewer's, not a row of Files.
    pub viewer: bool,
}

/// What the palette needs to know to offer them.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct RepoContext {
    /// The followed page has folders.
    pub folders: bool,
    /// Files shows a repository, and whether only its changed files.
    pub changed_only: Option<bool>,
    pub file: Option<FocusedFile>,
    /// A commit has the keyboard.
    pub commit: bool,
    pub find: bool,
    /// The viewer shows a Markdown file, and whether its source.
    pub source: Option<bool>,
    /// The viewer shows a diff.
    pub diff: bool,
}

pub fn available(ctx: &RepoContext) -> Vec<RepoCommand> {
    use RepoCommand as C;
    let mut out = Vec::new();
    if ctx.find {
        out.push(C::Find);
    }
    if let Some(source) = ctx.source {
        out.push(C::Source(source));
    }
    if ctx.diff {
        out.extend([
            C::NextChange,
            C::PreviousChange,
            C::NextFile,
            C::PreviousFile,
        ]);
    }
    if let Some(f) = ctx.file {
        out.push(C::File(Act::Mention));
        if f.changed && !f.dir && !ctx.diff {
            out.push(C::File(Act::Changes));
        }
        if f.repo {
            out.push(if f.dir {
                C::FolderHistory
            } else {
                C::File(Act::History)
            });
        }
        if f.exists {
            if f.viewer {
                out.push(C::File(Act::Reveal));
            }
            if !f.dir {
                out.push(C::File(Act::OpenDefault));
            }
            out.push(C::File(Act::Show));
        }
        out.extend([C::File(Act::CopyPath), C::File(Act::CopyRelative)]);
    } else if ctx.commit {
        out.push(C::File(Act::Mention));
    }
    if ctx.folders {
        out.extend([C::FilesOf, C::CommitsOf]);
    }
    if let Some(on) = ctx.changed_only {
        out.push(C::ChangedOnly(on));
    }
    out
}

impl RepoCommand {
    pub fn label(self, locale: Locale) -> String {
        let key = match self {
            Self::FilesOf => Key::CmdFilesFolder,
            Self::CommitsOf => Key::CmdCommitsFolder,
            Self::ChangedOnly(false) => Key::FilesChangedOnly,
            Self::ChangedOnly(true) => Key::CmdFilesAll,
            Self::File(act) => act_key(act),
            Self::FolderHistory => Key::FilesFolderHistory,
            Self::Find => Key::CmdViewerFind,
            Self::Source(false) => Key::CmdViewerSource,
            Self::Source(true) => Key::CmdViewerRendered,
            Self::NextChange => Key::DiffNextChange,
            Self::PreviousChange => Key::DiffPrevChange,
            Self::NextFile => Key::CmdDiffNextFile,
            Self::PreviousFile => Key::CmdDiffPrevFile,
        };
        text(locale, key)
    }
}

/// The label of an item, in the file's menu and in the palette.
pub fn act_key(act: Act) -> Key {
    match act {
        Act::Open => Key::CommonOpen,
        Act::OpenDefault => Key::FilesOpenDefault,
        Act::Show => show_key(),
        Act::Reveal => Key::FilesReveal,
        Act::Mention => Key::FilesMention,
        Act::Changes => Key::FilesShowChanges,
        Act::History => Key::FilesHistory,
        Act::CopyPath => Key::FoldersCopyPath,
        Act::CopyRelative => Key::FilesCopyRelative,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_deleted_file_offers_nothing_that_needs_it_on_disk() {
        let ctx = |file| RepoContext {
            file: Some(file),
            ..RepoContext::default()
        };
        let here = FocusedFile {
            changed: true,
            exists: true,
            repo: true,
            viewer: true,
            ..FocusedFile::default()
        };
        let has = |c: &RepoContext, a| available(c).contains(&RepoCommand::File(a));
        assert!(has(&ctx(here), Act::OpenDefault) && has(&ctx(here), Act::Reveal));
        let gone = ctx(FocusedFile {
            exists: false,
            ..here
        });
        for act in [Act::OpenDefault, Act::Show, Act::Reveal] {
            assert!(!has(&gone, act), "{act:?}");
        }
        assert!(has(&gone, Act::Changes) && has(&gone, Act::Mention));
        assert_eq!(available(&RepoContext::default()), []);
        let commit = RepoContext {
            commit: true,
            ..RepoContext::default()
        };
        assert_eq!(available(&commit), [RepoCommand::File(Act::Mention)]);
    }
}
