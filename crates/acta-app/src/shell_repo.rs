//! The workbench's side of Files, Commits and the file viewer
//! (docs/design/components-repo.md 5): the followed page and its folders,
//! opening files and diffs in the viewer tab, "Open in VS Code", and the
//! paths named in a text (PLAN, Deliverables in the folder).

use std::path::PathBuf;

use gpui_kit::{Context, Entity, Window};

use super::Shell;
use crate::commits_view::{CommitsEvent, CommitsView};
use crate::file_viewer::{FileViewer, ViewerEvent};
use crate::files_view::{FileRef, FilesEvent, FilesView};
use crate::i18n::{Key, text};
use crate::layout::{ViewAction, ViewId};
use crate::repo_ui::{FolderChoice, PageFolders};
use crate::route::Route;
use crate::settings;
use crate::workspace::ToastKind;

/// Where the viewer keeps what it showed, for Resume (encrypted, local).
const VIEWER_KEY: &str = "viewer.file";

impl Shell {
    /// The page Files and Commits follow (5.R.2): the current page's
    /// record; a page that owns none leaves it as it was. `force` reads
    /// its folders again (the data changed).
    pub(super) fn sync_followed(&mut self, force: bool, cx: &mut Context<Self>) {
        let owner = self.origin(cx).map(|o| o.owner);
        let Some(bench) = self.bench() else { return };
        let owner = match owner {
            Some(owner) => owner,
            None if force => match bench.followed {
                Some(o) => o,
                None => return,
            },
            None => return,
        };
        if bench.followed == Some(owner) && !force {
            return;
        }
        bench.followed = Some(owner);
        let name = super::origin_of(&bench.ws.read(cx).projects, owner)
            .map(|o| o.name)
            .unwrap_or_default();
        let task = bench.ws.read(cx).db.run(cx, move |store| {
            let visible = store.visible_folders(owner)?;
            Ok(visible
                .folders
                .into_iter()
                .map(|v| {
                    let path = PathBuf::from(&v.folder.path);
                    FolderChoice {
                        id: v.folder.id,
                        name: v.folder.display_name().to_string(),
                        missing: !path.is_dir(),
                        path,
                        active: v.active,
                    }
                })
                .collect::<Vec<_>>())
        });
        bench._followed = cx.spawn(async move |shell, cx| {
            let Ok(folders) = task.await else { return };
            let page = PageFolders {
                owner,
                name,
                folders,
            };
            let _ = shell.update(cx, |shell, cx| {
                let Some(bench) = shell.bench() else { return };
                if bench.followed != Some(owner) {
                    return;
                }
                let (files, commits) = (bench.files_view.clone(), bench.commits_view.clone());
                files.update(cx, |v, cx| v.set_page(Some(page.clone()), cx));
                commits.update(cx, |v, cx| v.set_page(Some(page), cx));
            });
        });
    }

    pub(super) fn with_files(
        &mut self,
        cx: &mut Context<Self>,
        f: impl FnOnce(&mut FilesView, &mut Context<FilesView>),
    ) {
        if let Some(bench) = self.bench() {
            let files = bench.files_view.clone();
            files.update(cx, f);
        }
    }

    /// "Go to file...": the Files view shown, its filter open.
    pub(super) fn go_to_file(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.view_action(ViewId::Files, ViewAction::Show, window, cx);
        if let Some(bench) = self.bench() {
            let files = bench.files_view.clone();
            files.update(cx, |v, cx| v.start_filter(window, cx));
        }
    }

    /// Shows `f` in the viewer tab, created on first use and reused after
    /// (5.R.1, 3).
    fn in_viewer(
        &mut self,
        window: &mut Window,
        cx: &mut Context<Self>,
        f: impl FnOnce(&mut FileViewer, &mut Context<FileViewer>),
    ) {
        let Some(bench) = self.bench() else { return };
        let viewer = bench.viewer.clone();
        viewer.update(cx, f);
        self.open_in_tab(Route::Viewer, window, cx);
        cx.notify();
    }

    fn show_file(&mut self, file: FileRef, window: &mut Window, cx: &mut Context<Self>) {
        // Resume: what the viewer shows, in the encrypted database.
        if let Some(bench) = self.bench() {
            let value = format!("{}\n{}", file.folder.display(), file.rel);
            bench
                .ws
                .read(cx)
                .db
                .run(cx, move |store| {
                    store.set_local_value(VIEWER_KEY, Some(&value))
                })
                .detach();
        }
        self.in_viewer(window, cx, move |v, cx| v.show_file(file, cx));
    }

    /// The viewer tab came back with Resume: what it showed, read again.
    pub(super) fn restore_viewer(&mut self, cx: &mut Context<Self>) {
        let Some(bench) = self.bench() else { return };
        let task = bench
            .ws
            .read(cx)
            .db
            .run(cx, |store| store.local_value(VIEWER_KEY));
        let viewer = bench.viewer.clone();
        cx.spawn(async move |_, cx| {
            let Ok(Some(raw)) = task.await else { return };
            let Some((folder, rel)) = raw.split_once('\n') else {
                return;
            };
            let folder = PathBuf::from(folder);
            let file = FileRef {
                folder_name: folder
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_default(),
                folder,
                rel: rel.to_string(),
                mark: None,
            };
            viewer.update(cx, |v, cx| {
                if v.is_empty() {
                    v.show_file(file, cx)
                }
            });
        })
        .detach();
    }

    fn show_changes(&mut self, file: FileRef, window: &mut Window, cx: &mut Context<Self>) {
        let task = cx
            .background_executor()
            .spawn(async move { crate::file_viewer::worktree_change(&file) });
        cx.spawn_in(window, async move |shell, cx| {
            let Some(change) = task.await else { return };
            let _ = shell.update_in(cx, |shell, window, cx| {
                shell.in_viewer(window, cx, move |v, cx| v.show_diff(change, cx))
            });
        })
        .detach();
    }

    fn show_history(
        &mut self,
        folder: PathBuf,
        rel: String,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.view_action(ViewId::Commits, ViewAction::Show, window, cx);
        if let Some(bench) = self.bench() {
            let commits = bench.commits_view.clone();
            commits.update(cx, |v, cx| v.show_history(folder, rel, cx));
        }
    }

    pub(super) fn on_files_view(
        &mut self,
        _: &Entity<FilesView>,
        event: &FilesEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        match event {
            FilesEvent::Open(file) => self.show_file(file.clone(), window, cx),
            FilesEvent::ShowChanges(file) => self.show_changes(file.clone(), window, cx),
            FilesEvent::History { folder, rel } => {
                self.show_history(folder.clone(), rel.clone(), window, cx)
            }
        }
    }

    pub(super) fn on_commits_view(
        &mut self,
        _: &Entity<CommitsView>,
        event: &CommitsEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        match event {
            CommitsEvent::OpenDiff(diff) => {
                let diff = diff.clone();
                self.in_viewer(window, cx, move |v, cx| v.show_diff(diff, cx))
            }
        }
    }

    pub(super) fn on_viewer(
        &mut self,
        _: &Entity<FileViewer>,
        event: &ViewerEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        match event {
            ViewerEvent::ShowChanges(file) => self.show_changes(file.clone(), window, cx),
            ViewerEvent::History { folder, rel } => {
                self.show_history(folder.clone(), rel.clone(), window, cx)
            }
            ViewerEvent::Retitled => cx.notify(),
            ViewerEvent::Toast(message) => {
                if let Some(bench) = self.bench() {
                    let message = message.clone();
                    bench
                        .ws
                        .update(cx, |ws, cx| ws.toast(message, ToastKind::Error, cx));
                }
            }
        }
    }

    /// "Browse files" / "Show commits" on a folder row (components-folders
    /// .md 5): that view shows the folder for this page.
    pub(super) fn browse_folder(
        &mut self,
        folder: acta_core::model::FolderId,
        commits: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let view = if commits {
            ViewId::Commits
        } else {
            ViewId::Files
        };
        self.view_action(view, ViewAction::Show, window, cx);
        let Some(bench) = self.bench() else { return };
        if commits {
            let v = bench.commits_view.clone();
            v.update(cx, |v, cx| v.choose(folder, cx));
        } else {
            let v = bench.files_view.clone();
            v.update(cx, |v, cx| v.choose(folder, cx));
        }
    }

    /// "Open in VS Code" (PLAN, Open a folder in VS Code): `folder`, else
    /// the one the Files view shows. Detached, no shell; a failure is a
    /// toast.
    pub(crate) fn open_in_vscode(&mut self, folder: Option<PathBuf>, cx: &mut Context<Self>) {
        let Some(code) = crate::repo_ui::vscode() else {
            return;
        };
        let Some(bench) = self.bench() else { return };
        let folder = folder.or_else(|| bench.files_view.read(cx).folder().map(|f| f.path.clone()));
        let Some(folder) = folder else { return };
        // Started off the UI thread; a failure comes back as a toast.
        let launch = cx
            .background_executor()
            .spawn(async move { code.launch(&folder).is_ok() });
        cx.spawn(async move |shell, cx| {
            if launch.await {
                return;
            }
            let _ = shell.update(cx, |shell, cx| {
                let message = text(settings::locale(cx), Key::FoldersVscodeFailed);
                if let Some(bench) = shell.bench() {
                    bench
                        .ws
                        .update(cx, |ws, cx| ws.toast(message, ToastKind::Error, cx));
                }
            });
        })
        .detach();
    }

    /// A path named in a text (a relative link, `` `src/main.rs` ``): the
    /// file opens in the viewer and is revealed in Files (PLAN,
    /// Deliverables in the folder). From a timeline, it is a file of the
    /// folder Files shows; from a file in the viewer (`base`, its
    /// directory), a file of that file's folder. It must be a file inside
    /// the folder once links are resolved, checked off the UI thread.
    pub(crate) fn open_named_path(
        &mut self,
        dest: &str,
        base: Option<&str>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(bench) = self.bench() else { return };
        let shown = bench
            .files_view
            .read(cx)
            .folder()
            .map(|f| (f.path.clone(), f.name.clone()));
        let folder = match base {
            Some(_) => bench
                .viewer
                .read(cx)
                .file()
                .map(|f| (f.folder.clone(), f.folder_name.clone())),
            None => shown.clone(),
        };
        let Some((folder, name)) = folder else {
            return;
        };
        let Some(rel) = crate::repo_ui::named_path(&folder, base.unwrap_or(""), dest) else {
            return;
        };
        let check = cx.background_executor().spawn({
            let (folder, rel) = (folder.clone(), rel.clone());
            async move { crate::repo_ui::file_inside(&folder, &rel) }
        });
        cx.spawn_in(window, async move |shell, cx| {
            if !check.await {
                return;
            }
            let _ = shell.update_in(cx, |shell, window, cx| {
                if let Some(bench) = shell.bench()
                    && shown.as_ref().is_some_and(|(p, _)| *p == folder)
                {
                    let files = bench.files_view.clone();
                    files.update(cx, |v, cx| v.reveal(&rel, cx));
                }
                shell.show_file(
                    FileRef {
                        folder,
                        folder_name: name,
                        rel,
                        mark: None,
                    },
                    window,
                    cx,
                );
            });
        })
        .detach();
    }
}

impl Shell {
    /// The view menu's own items of Files and Commits (5.R.3, 5.R.5).
    pub(super) fn repo_view_items(
        &mut self,
        mut panel: gpui_kit::Stateful<gpui_kit::Div>,
        view: ViewId,
        t: &crate::theme::Tokens,
        cx: &mut Context<Self>,
    ) -> gpui_kit::Stateful<gpui_kit::Div> {
        use super::layout_ui::menu_row;
        use gpui_kit::{ParentElement as _, StatefulInteractiveElement as _};
        let locale = settings::locale(cx);
        let Some(bench) = self.bench() else {
            return panel;
        };
        let (shown, ignored, repo) = {
            let files = bench.files_view.read(cx);
            (
                files.folder().is_some(),
                files.show_ignored(),
                files.is_repo(),
            )
        };
        let vscode = shown && crate::repo_ui::vscode().is_some();
        if view == ViewId::Files {
            if repo {
                panel = panel.child(
                    menu_row(
                        "vm-files-ignored",
                        text(locale, Key::FilesShowIgnored),
                        ignored,
                        None,
                        true,
                        t,
                    )
                    .on_click(cx.listener(|shell, _, _, cx| {
                        shell.close_menu(cx);
                        shell.with_files(cx, |v, cx| v.toggle_ignored(cx));
                    })),
                );
            }
            panel = panel
                .child(
                    menu_row(
                        "vm-files-collapse",
                        text(locale, Key::FilesCollapseAll),
                        false,
                        None,
                        shown,
                        t,
                    )
                    .on_click(cx.listener(|shell, _, _, cx| {
                        shell.close_menu(cx);
                        shell.with_files(cx, |v, cx| v.collapse_all(cx));
                    })),
                )
                .child(
                    menu_row(
                        "vm-files-refresh",
                        text(locale, Key::FilesRefresh),
                        false,
                        Some(vec!["F5"]),
                        shown,
                        t,
                    )
                    .on_click(cx.listener(|shell, _, _, cx| {
                        shell.close_menu(cx);
                        shell.with_files(cx, |v, cx| v.refresh(cx));
                    })),
                );
        }
        if vscode {
            panel = panel.child(
                menu_row(
                    "vm-vscode",
                    text(locale, Key::FoldersOpenVscode),
                    false,
                    None,
                    true,
                    t,
                )
                .on_click(cx.listener(|shell, _, _, cx| {
                    shell.close_menu(cx);
                    shell.open_in_vscode(None, cx);
                })),
            );
        }
        if view == ViewId::Files || vscode {
            panel = panel.child(crate::menu::separator(t));
        }
        panel
    }
}

#[cfg(debug_assertions)]
impl Shell {
    /// `ACTA_DEV_OVERLAY=repo*` (see `dev_overlay`).
    pub(super) fn dev_repo(&mut self, which: &str, window: &mut Window, cx: &mut Context<Self>) {
        self.view_action(ViewId::Files, ViewAction::Show, window, cx);
        self.view_action(ViewId::Commits, ViewAction::Show, window, cx);
        match which {
            "repo-file" => {
                if let Ok(rel) = std::env::var("ACTA_DEV_REPO_FILE") {
                    self.open_named_path(&rel, None, window, cx);
                }
                // `ACTA_DEV_REPO_ACTUAL=1`: an image at actual size, once
                // it is read.
                if std::env::var_os("ACTA_DEV_REPO_ACTUAL").is_some()
                    && let Some(bench) = self.bench()
                {
                    let viewer = bench.viewer.clone();
                    cx.spawn(async move |_, cx| {
                        cx.background_executor()
                            .timer(std::time::Duration::from_millis(1500))
                            .await;
                        viewer.update(cx, |v, cx| v.dev_actual(cx));
                    })
                    .detach();
                }
            }
            "repo-details" | "repo-diff" => {
                if let Some(bench) = self.bench() {
                    let commits = bench.commits_view.clone();
                    commits.update(cx, |v, cx| v.dev_select(1, which == "repo-diff", cx));
                }
            }
            _ => {}
        }
    }
}
