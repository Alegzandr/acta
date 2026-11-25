//! What the Files and Commits views and the file viewer share
//! (docs/design/components-repo.md 5): the followed page's folders and the
//! folder each view shows, the tree's rows as a pure model, the language
//! a file is highlighted in, and VS Code, detected once.

use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use acta_core::model::{FolderId, Owner};
use acta_core::repo::Mark;
use acta_core::repo::fs::{Entry, EntryKind};
use acta_core::vscode::VsCode;

use crate::i18n::Key;

/// One folder the followed page sees (5.R.2).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FolderChoice {
    pub id: FolderId,
    pub name: String,
    pub path: PathBuf,
    /// The page's active folder.
    pub active: bool,
    /// Not found on this computer.
    pub missing: bool,
}

/// The page the views follow, with its folders in list order.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PageFolders {
    pub owner: Owner,
    /// The page's title, for the chooser's tooltip.
    pub name: String,
    pub folders: Vec<FolderChoice>,
}

/// What a view shows (5.R.2, Nothing to show).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Shown {
    /// No record page was shown yet.
    NoPage,
    /// The page sees no folder.
    NoFolder,
    /// The folder shown was not found on this computer.
    NotFound(FolderChoice),
    Folder(FolderChoice),
}

/// The folder a view shows on `page`: its own choice for that page while
/// the page still sees it, else the page's active folder.
pub fn shown(page: Option<&PageFolders>, choice: Option<FolderId>) -> Shown {
    let Some(page) = page else {
        return Shown::NoPage;
    };
    let chosen = choice.and_then(|id| page.folders.iter().find(|f| f.id == id && !f.missing));
    match chosen.or_else(|| page.folders.iter().find(|f| f.active)) {
        None => Shown::NoFolder,
        Some(f) if f.missing => Shown::NotFound(f.clone()),
        Some(f) => Shown::Folder(f.clone()),
    }
}

/// A folder of the tree, as read.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Dir {
    Loading,
    Loaded(Vec<Entry>),
    Failed,
    /// A link that leads out of the folder: never read.
    Outside,
}

/// What a row of the tree is.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RowKind {
    Entry {
        kind: EntryKind,
        ignored: bool,
        expanded: bool,
    },
    /// The one row under a folder being read, empty, unreadable or a link
    /// leading out (5.R.3, Lazy loading).
    Loading,
    Empty,
    Failed,
    Outside,
}

/// One row of the tree: its path relative to the folder (`/`), its name
/// and depth (the folder's children are depth 0).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TreeRow {
    pub rel: String,
    pub name: String,
    pub depth: usize,
    pub kind: RowKind,
}

/// `parent`/`name`, relative and `/`-separated.
pub fn join_rel(parent: &str, name: &str) -> String {
    if parent.is_empty() {
        name.to_string()
    } else {
        format!("{parent}/{name}")
    }
}

/// The rows on screen: the folder's entries, each expanded folder's under
/// it. Iterative, so a deep tree cannot exhaust the stack.
pub fn visible_rows(dirs: &HashMap<String, Dir>, expanded: &BTreeSet<String>) -> Vec<TreeRow> {
    let mut out = Vec::new();
    // (directory, depth of its children)
    let mut stack: Vec<(String, usize, usize)> = vec![(String::new(), 0, 0)];
    while let Some((dir, depth, from)) = stack.pop() {
        let Some(state) = dirs.get(&dir) else {
            continue;
        };
        let entries = match state {
            Dir::Loaded(entries) => entries,
            other => {
                // The root's own state shows as nothing: the view says it.
                if !dir.is_empty() {
                    out.push(TreeRow {
                        rel: format!("{dir}/"),
                        name: String::new(),
                        depth,
                        kind: match other {
                            Dir::Loading => RowKind::Loading,
                            Dir::Failed => RowKind::Failed,
                            _ => RowKind::Outside,
                        },
                    });
                }
                continue;
            }
        };
        if entries.is_empty() && !dir.is_empty() && from == 0 {
            out.push(TreeRow {
                rel: format!("{dir}/"),
                name: String::new(),
                depth,
                kind: RowKind::Empty,
            });
            continue;
        }
        for (i, entry) in entries.iter().enumerate().skip(from) {
            let rel = join_rel(&dir, &entry.name);
            let open = entry.kind.is_dir() && expanded.contains(&rel);
            out.push(TreeRow {
                rel: rel.clone(),
                name: entry.name.clone(),
                depth,
                kind: RowKind::Entry {
                    kind: entry.kind,
                    ignored: entry.ignored,
                    expanded: open,
                },
            });
            if open {
                // This folder's remaining entries after the subtree.
                stack.push((dir.clone(), depth, i + 1));
                stack.push((rel, depth + 1, 0));
                break;
            }
        }
    }
    out
}

/// The catalogue key of a git mark's word (5.R.3, Git mark).
pub fn mark_key(mark: Mark) -> Key {
    match mark {
        Mark::Modified => Key::FilesStatusModified,
        Mark::Added => Key::FilesStatusAdded,
        Mark::Deleted => Key::FilesStatusDeleted,
        Mark::Renamed => Key::FilesStatusRenamed,
        Mark::Untracked => Key::FilesStatusUntracked,
        Mark::Conflict => Key::FilesStatusConflict,
    }
}

/// The language a file is highlighted in: its extension, or a few names
/// known without one. `None`: plain text.
pub fn language_of(rel: &str) -> Option<String> {
    let name = rel.rsplit('/').next().unwrap_or(rel);
    match name {
        "Dockerfile" => return Some("dockerfile".into()),
        "Makefile" | "makefile" => return Some("makefile".into()),
        "CMakeLists.txt" => return Some("cmake".into()),
        _ => {}
    }
    let (_, ext) = name.rsplit_once('.')?;
    let ext = ext.to_ascii_lowercase();
    match ext.as_str() {
        "" | "txt" | "log" => None,
        _ => Some(ext),
    }
}

/// Whether a file is Markdown, rendered by default (5.R.4).
pub fn is_markdown(rel: &str) -> bool {
    let lower = rel.to_ascii_lowercase();
    lower.ends_with(".md") || lower.ends_with(".markdown")
}

/// The part of a path after the folder, `/`-separated, when `path` is
/// inside `folder`.
pub fn relative_to(folder: &Path, path: &Path) -> Option<String> {
    let rel = path.strip_prefix(folder).ok()?;
    let parts: Vec<String> = rel
        .components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect();
    (!parts.is_empty()).then(|| parts.join("/"))
}

/// A path named in a timeline entry (`src/main.rs`, `./docs/plan.md`,
/// `docs/plan.md#L10`) as a path relative to the folder: `None` for an
/// absolute path outside it, a URL or a parent escape.
pub fn named_path(folder: &Path, dest: &str) -> Option<String> {
    let dest = dest.trim();
    let dest = dest.split(['#', '?']).next().unwrap_or(dest);
    let dest = dest.strip_prefix("./").unwrap_or(dest);
    if dest.is_empty() || dest.contains("://") {
        return None;
    }
    let path = Path::new(dest);
    if path.is_absolute() {
        return relative_to(folder, path);
    }
    let parts: Vec<&str> = dest.split(['/', '\\']).filter(|p| !p.is_empty()).collect();
    if parts.iter().any(|p| *p == ".." || *p == ".") || parts.is_empty() {
        return None;
    }
    Some(parts.join("/"))
}

/// VS Code on this computer, looked for once per session (PLAN, Open a
/// folder in VS Code); `None` until the first look ends.
static VSCODE: OnceLock<Option<VsCode>> = OnceLock::new();

/// Starts the look for VS Code off the UI thread.
pub fn detect_vscode() {
    if VSCODE.get().is_some() {
        return;
    }
    std::thread::Builder::new()
        .name("acta-vscode".into())
        .spawn(|| {
            let _ = VSCODE.set(acta_core::vscode::detect());
        })
        .ok();
}

/// VS Code when it was found; "Open in VS Code" is hidden otherwise.
pub fn vscode() -> Option<&'static VsCode> {
    VSCODE.get().and_then(Option::as_ref)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(name: &str, kind: EntryKind) -> Entry {
        Entry {
            name: name.into(),
            kind,
            ignored: false,
        }
    }

    #[test]
    fn rows_follow_the_expanded_folders_depth_first() {
        let mut dirs = HashMap::new();
        dirs.insert(
            String::new(),
            Dir::Loaded(vec![
                entry("src", EntryKind::Dir),
                entry("tests", EntryKind::Dir),
                entry("Cargo.toml", EntryKind::File),
            ]),
        );
        dirs.insert(
            "src".into(),
            Dir::Loaded(vec![
                entry("pty", EntryKind::Dir),
                entry("lib.rs", EntryKind::File),
            ]),
        );
        dirs.insert("src/pty".into(), Dir::Loading);
        dirs.insert("tests".into(), Dir::Loaded(Vec::new()));
        let expanded: BTreeSet<String> = ["src", "src/pty", "tests"].map(String::from).into();
        let rows = visible_rows(&dirs, &expanded);
        let shown: Vec<(String, usize, &RowKind)> = rows
            .iter()
            .map(|r| (r.rel.clone(), r.depth, &r.kind))
            .collect();
        let names: Vec<(&str, usize)> = shown.iter().map(|(r, d, _)| (r.as_str(), *d)).collect();
        assert_eq!(
            names,
            [
                ("src", 0),
                ("src/pty", 1),
                ("src/pty/", 2),
                ("src/lib.rs", 1),
                ("tests", 0),
                ("tests/", 1),
                ("Cargo.toml", 0)
            ]
        );
        assert_eq!(*shown[2].2, RowKind::Loading);
        assert_eq!(*shown[5].2, RowKind::Empty);
    }

    #[test]
    fn a_closed_folder_hides_what_was_read_under_it() {
        let mut dirs = HashMap::new();
        dirs.insert(String::new(), Dir::Loaded(vec![entry("a", EntryKind::Dir)]));
        dirs.insert(
            "a".into(),
            Dir::Loaded(vec![entry("b.rs", EntryKind::File)]),
        );
        assert_eq!(visible_rows(&dirs, &BTreeSet::new()).len(), 1);
        dirs.insert("a".into(), Dir::Outside);
        let open: BTreeSet<String> = ["a".to_string()].into();
        let rows = visible_rows(&dirs, &open);
        assert_eq!(rows[1].kind, RowKind::Outside);
    }

    #[test]
    fn a_deep_tree_is_listed_without_recursion() {
        let mut dirs = HashMap::new();
        let mut expanded = BTreeSet::new();
        let mut parent = String::new();
        for _ in 0..5_000 {
            let rel = join_rel(&parent, "d");
            dirs.insert(
                parent.clone(),
                Dir::Loaded(vec![entry("d", EntryKind::Dir)]),
            );
            expanded.insert(rel.clone());
            parent = rel;
        }
        dirs.insert(parent, Dir::Loaded(Vec::new()));
        std::thread::Builder::new()
            .stack_size(256 * 1024)
            .spawn(move || assert_eq!(visible_rows(&dirs, &expanded).len(), 5_001))
            .expect("a thread")
            .join()
            .expect("no overflow");
    }

    #[test]
    fn the_folder_shown_is_the_choice_else_the_active_one() {
        let f = |id: i64, active: bool, missing: bool| FolderChoice {
            id: FolderId(id),
            name: format!("f{id}"),
            path: PathBuf::from(format!("/w/f{id}")),
            active,
            missing,
        };
        let page = PageFolders {
            owner: Owner::Topic(acta_core::model::TopicId(1)),
            name: "Embed".into(),
            folders: vec![f(1, true, false), f(2, false, false), f(3, false, true)],
        };
        assert_eq!(shown(None, None), Shown::NoPage);
        assert!(matches!(shown(Some(&page), None), Shown::Folder(c) if c.id == FolderId(1)));
        assert!(
            matches!(shown(Some(&page), Some(FolderId(2))), Shown::Folder(c) if c.id == FolderId(2))
        );
        // A choice the page no longer sees, or one not found: the active one.
        assert!(
            matches!(shown(Some(&page), Some(FolderId(9))), Shown::Folder(c) if c.id == FolderId(1))
        );
        assert!(
            matches!(shown(Some(&page), Some(FolderId(3))), Shown::Folder(c) if c.id == FolderId(1))
        );
        let lost = PageFolders {
            folders: vec![f(1, true, true)],
            ..page.clone()
        };
        assert!(matches!(shown(Some(&lost), None), Shown::NotFound(_)));
        let none = PageFolders {
            folders: Vec::new(),
            ..page
        };
        assert_eq!(shown(Some(&none), None), Shown::NoFolder);
    }

    #[test]
    fn languages_come_from_the_extension() {
        assert_eq!(language_of("src/main.rs").as_deref(), Some("rs"));
        assert_eq!(language_of("a/Dockerfile").as_deref(), Some("dockerfile"));
        assert_eq!(language_of("notes.txt"), None);
        assert_eq!(language_of("LICENSE"), None);
        assert!(is_markdown("docs/Plan.MD"));
    }

    #[test]
    fn paths_named_in_an_entry_stay_inside_the_folder() {
        let folder = Path::new(if cfg!(windows) {
            "C:\\w\\acta"
        } else {
            "/w/acta"
        });
        assert_eq!(
            named_path(folder, "docs/plan.md").as_deref(),
            Some("docs/plan.md")
        );
        assert_eq!(
            named_path(folder, "./src/main.rs#L10").as_deref(),
            Some("src/main.rs")
        );
        assert_eq!(named_path(folder, "../other/x.md"), None);
        assert_eq!(named_path(folder, "https://example.com/a"), None);
        let inside = folder.join("src").join("lib.rs");
        assert_eq!(
            named_path(folder, &inside.to_string_lossy()).as_deref(),
            Some("src/lib.rs")
        );
        let outside = if cfg!(windows) {
            "C:\\elsewhere\\x.md"
        } else {
            "/elsewhere/x.md"
        };
        assert_eq!(named_path(folder, outside), None);
    }
}
