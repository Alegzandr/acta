//! The workbench's side of Files, Commits and the file viewer
//! (docs/design/components-repo.md 5): the followed page and its folders,
//! opening files and diffs in the viewer tab, "Open in VS Code", and the
//! paths named in a text (PLAN, Deliverables in the folder).

use std::cell::OnceCell;
use std::path::PathBuf;
use std::rc::Rc;
use std::sync::Arc;

use acta_core::repo::{Mark, fs};
use gpui::{App, Context, Entity, Focusable as _, Window};

use super::{Content, Overlay, Shell};
use crate::commands::Command;
use crate::commits_view::{CommitsEvent, CommitsView};
use crate::file_menu::{Act, Mention, run_here};
use crate::file_viewer::{FileViewer, ViewerEvent};
use crate::files_view::{FileRef, FilesEvent, FilesView};
use crate::i18n::{Key, text};
use crate::icons::Icon;
use crate::layout::{Direction, Edge, Layout, Place, Tab, Target, ViewAction, ViewId};
use crate::palette::{Choice, Lead, OnPick, Picker};
use crate::repo_commands::{FocusedFile, RepoCommand, RepoContext};
use crate::repo_ui::{FolderChoice, PageFolders};
use crate::route::Route;
use crate::settings;
use crate::workspace::ToastKind;

/// Where the viewer keeps what it showed, for Resume (encrypted, local).
const VIEWER_KEY: &str = "viewer.file";

/// The viewer tab, in the group of the `view` that asked for it and over
/// it, goes beside it (5.R.4, Where it opens): to the next group; with one
/// group, to a split at its right when both keep their width (`fits`).
/// False when it stays with the view.
fn put_beside(layout: &mut Layout, viewer: Tab, view: ViewId, fits: bool) -> bool {
    let Some(asked) = layout.locate(Tab::View(view)) else {
        return false;
    };
    let groups = &layout.page.groups;
    let target = if groups.len() > 1 {
        let next = (asked.group + 1) % groups.len();
        Target::Into {
            place: Place::Page,
            group: next,
            index: Some(groups[next].active + 1),
        }
    } else if fits {
        Target::Split {
            place: Place::Page,
            group: asked.group,
            edge: Edge::Right,
        }
    } else {
        return false;
    };
    let moved = layout.move_tab(viewer, target).is_ok();
    // The view is in front again, whatever tab stood beside the viewer.
    if moved && let Some(at) = layout.locate(Tab::View(view)) {
        layout.page.groups[at.group].active = at.index;
    }
    moved
}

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

    /// "Go to file...": the palette over the files of the folder Files
    /// shows, the view shown or not (5.R.11).
    pub(super) fn go_to_file(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(bench) = self.bench() else { return };
        let files = bench.files_view.read(cx);
        let Some(folder) = files.folder().cloned() else {
            return;
        };
        let ignored = files.show_ignored();
        let found: Rc<OnceCell<Arc<fs::Search>>> = Rc::default();
        let picker = Picker {
            label: Command::GoToFile.label(settings::locale(cx)),
            choices: Vec::new(),
        };
        let shell = cx.weak_entity();
        let on_pick = OnPick::new({
            let (found, folder) = (found.clone(), folder.clone());
            move |i, window, cx| {
                let Some(rel) = found.get().and_then(|s| s.files.get(i)).cloned() else {
                    return;
                };
                // The shell runs this itself: once it is done.
                let (shell, folder) = (shell.clone(), folder.clone());
                window.defer(cx, move |window, cx| {
                    let _ = shell.update(cx, |shell, cx| {
                        let Some(bench) = shell.bench() else { return };
                        let file = FileRef {
                            folder: folder.path,
                            folder_name: folder.name,
                            mark: bench.files_view.read(cx).mark(&rel),
                            rel,
                        };
                        shell.show_file(file, None, window, cx);
                    });
                });
            }
        });
        self.open_picker(picker, on_pick, window, cx);
        let Some(Overlay::Palette(palette)) = self.bench().and_then(|b| b.overlay.as_ref()) else {
            return;
        };
        let palette = palette.clone();
        palette.update(cx, |p, cx| p.wait_for_files(cx));
        let walk = cx
            .background_executor()
            .spawn(async move { fs::search_files(&folder.path, ignored, fs::SEARCH_LIMIT) });
        let palette = palette.downgrade();
        cx.spawn(async move |_, cx| {
            let search = Arc::new(walk.await);
            let _ = found.set(search.clone());
            let _ = palette.update(cx, |p, cx| p.set_files(search, cx));
        })
        .detach();
    }

    /// "Show files of folder...", "Show commits of folder...": the
    /// chooser's folders in the palette.
    fn pick_folder(&mut self, commits: bool, window: &mut Window, cx: &mut Context<Self>) {
        let locale = settings::locale(cx);
        let Some(bench) = self.bench() else { return };
        let page = if commits {
            bench.commits_view.read(cx).page()
        } else {
            bench.files_view.read(cx).page()
        };
        let Some(page) = page else { return };
        let ids: Vec<_> = page.folders.iter().map(|f| f.id).collect();
        let choices = page
            .folders
            .iter()
            .map(|f| Choice {
                title: f.name.clone(),
                detail: f.path.to_string_lossy().into_owned(),
                lead: Lead::Icon(Icon::Folder),
                trailing: match (f.missing, f.active) {
                    (true, _) => text(locale, Key::FoldersNotFoundShort),
                    (_, true) => text(locale, Key::FoldersActive),
                    _ => String::new(),
                },
                refusal: f.missing.then(|| text(locale, Key::FoldersNotFoundShort)),
            })
            .collect();
        let command = if commits {
            RepoCommand::CommitsOf
        } else {
            RepoCommand::FilesOf
        };
        let shell = cx.weak_entity();
        let on_pick = OnPick::new(move |i, window, cx| {
            let Some(id) = ids.get(i).copied() else {
                return;
            };
            let shell = shell.clone();
            window.defer(cx, move |window, cx| {
                let _ = shell.update(cx, |shell, cx| {
                    shell.browse_folder(id, commits, window, cx);
                });
            });
        });
        let picker = Picker {
            label: command.label(locale),
            choices,
        };
        self.open_picker(picker, on_pick, window, cx);
    }

    /// Shows a file or a diff in the viewer tab, created on first use and
    /// reused after (5.R.1, 3). It never covers `from`, the view that
    /// asked: [`put_beside`].
    fn in_viewer(
        &mut self,
        from: Option<ViewId>,
        window: &mut Window,
        cx: &mut Context<Self>,
        f: impl FnOnce(&mut FileViewer, &mut Context<FileViewer>),
    ) {
        let Some(bench) = self.bench() else { return };
        let viewer = bench.viewer.clone();
        let tab = bench.find_tab(Route::Viewer);
        viewer.update(cx, |v, cx| {
            if tab.is_none() {
                // A closed tab took its back and forward with it.
                v.close(cx);
            }
            f(v, cx)
        });
        let group = bench.layout.focused;
        let asked = bench.layout.focused_tab();
        let home = tab.and_then(|id| bench.layout.locate(Tab::Page(id)));
        let covered = from.filter(|v| {
            asked == Some(Tab::View(*v)) && home.is_none_or(|spot| spot.group == group)
        });
        self.open_in_tab(Route::Viewer, window, cx);
        if let Some(view) = covered {
            let fits = self.can_split_page(Direction::Row, window);
            if let Some(bench) = self.bench()
                && let Some(id) = bench.find_tab(Route::Viewer)
                && put_beside(&mut bench.layout, Tab::Page(id), view, fits)
            {
                self.after_layout(window, cx);
                self.focus_page(window, cx);
            }
        }
        cx.notify();
    }

    fn show_file(
        &mut self,
        file: FileRef,
        from: Option<ViewId>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.in_viewer(from, window, cx, move |v, cx| v.show_file(file, cx));
    }

    /// Resume: the file the viewer shows, in the encrypted database.
    fn keep_viewer_file(&mut self, file: &FileRef, cx: &mut Context<Self>) {
        let Some(bench) = self.bench() else { return };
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

    /// The viewer, while its tab is the current page.
    fn current_viewer(&self) -> Option<&Entity<FileViewer>> {
        let Content::Workbench(bench) = &self.content else {
            return None;
        };
        (bench.history.current() == Some(Route::Viewer)).then_some(&bench.viewer)
    }

    pub(super) fn viewer_can_go(&self, back: bool, cx: &App) -> bool {
        self.current_viewer()
            .is_some_and(|v| v.read(cx).can_go(back))
    }

    /// Back or forward among what the viewer showed, before the tab's own
    /// pages; false when there is nowhere to go.
    pub(super) fn viewer_go(&mut self, back: bool, cx: &mut Context<Self>) -> bool {
        if !self.viewer_can_go(back, cx) {
            return false;
        }
        if let Some(viewer) = self.current_viewer().cloned() {
            viewer.update(cx, |v, cx| v.go(back, cx));
        }
        cx.notify();
        true
    }

    /// "Mention in Claude Code" (5.R.8): the followed page's session, shown
    /// and focused. On a page that owns nothing the terminal shows no
    /// session, so the followed page opens first.
    fn mention(&mut self, mention: &Mention, window: &mut Window, cx: &mut Context<Self>) {
        let Some(owner) = self.bench().and_then(|b| b.followed) else {
            return;
        };
        if self.origin(cx).map(|o| o.owner) != Some(owner) {
            self.navigate(super::owner_route(owner), true, window, cx);
        }
        self.sync_tool_owner(window, cx);
        self.view_action(ViewId::Terminal, ViewAction::Show, window, cx);
        let Some(bench) = self.bench() else { return };
        let dock = bench.dock.clone();
        dock.update(cx, |dock, cx| dock.mention(mention.clone(), window, cx));
        let focus = dock.read(cx).focus_handle(cx);
        window.focus(&focus, cx);
        cx.notify();
    }

    /// "Reveal in Files": the view shown on the file's folder, its row
    /// under the cursor.
    fn reveal_in_files(&mut self, file: &FileRef, window: &mut Window, cx: &mut Context<Self>) {
        self.view_action(ViewId::Files, ViewAction::Show, window, cx);
        self.with_files(cx, |v, cx| {
            if v.folder().is_none_or(|f| f.path != file.folder) {
                let id = v.page().and_then(|p| {
                    let of = p.folders.iter().find(|f| f.path == file.folder);
                    of.map(|f| f.id)
                });
                let Some(id) = id else { return };
                v.choose(id, cx);
            }
            v.reveal(&file.rel, cx);
        });
    }

    /// What the file commands act on: the row under the keyboard in Files,
    /// else the viewer's file while it is the page.
    fn target_file(&self, window: &Window, cx: &App) -> Option<(FileRef, FocusedFile)> {
        let Content::Workbench(bench) = &self.content else {
            return None;
        };
        let files = bench.files_view.read(cx);
        if self.view_has_focus(ViewId::Files, window, cx) {
            let (file, dir) = files.focused()?;
            let facts = FocusedFile {
                dir,
                changed: file.mark.is_some(),
                exists: file.mark != Some(Mark::Deleted),
                repo: files.is_repo(),
                viewer: false,
            };
            return Some((file, facts));
        }
        if self.view_has_focus(ViewId::Commits, window, cx) {
            return None;
        }
        let viewer = self.current_viewer()?.read(cx);
        let (file, exists) = viewer.target()?;
        let facts = FocusedFile {
            dir: false,
            changed: file.mark.is_some(),
            exists,
            repo: viewer.in_diff() || viewer.in_repo(&file.folder),
            viewer: true,
        };
        Some((file, facts))
    }

    /// The commit under the keyboard in Commits.
    fn target_commit(&self, window: &Window, cx: &App) -> Option<String> {
        let Content::Workbench(bench) = &self.content else {
            return None;
        };
        if !self.view_has_focus(ViewId::Commits, window, cx) {
            return None;
        }
        bench.commits_view.read(cx).commit().map(str::to_owned)
    }

    pub(super) fn repo_context(&self, window: &Window, cx: &App) -> RepoContext {
        let Content::Workbench(bench) = &self.content else {
            return RepoContext::default();
        };
        let files = bench.files_view.read(cx);
        let viewer = self.current_viewer().map(|v| v.read(cx));
        RepoContext {
            folders: files.page().is_some_and(|p| !p.folders.is_empty()),
            changed_only: files.is_repo().then(|| files.changed_only()),
            file: self.target_file(window, cx).map(|(_, facts)| facts),
            commit: self.target_commit(window, cx).is_some(),
            find: viewer.is_some_and(|v| v.can_find()),
            source: viewer.and_then(|v| v.source()),
            diff: viewer.is_some_and(|v| v.in_diff()),
        }
    }

    pub(super) fn run_repo(
        &mut self,
        command: RepoCommand,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        use RepoCommand as C;
        match command {
            C::FilesOf | C::CommitsOf => {
                return self.pick_folder(command == C::CommitsOf, window, cx);
            }
            C::ChangedOnly(_) => {
                self.view_action(ViewId::Files, ViewAction::Show, window, cx);
                return self.with_files(cx, |v, cx| v.toggle_changed(cx));
            }
            C::File(act) => return self.run_on_file(act, window, cx),
            C::FolderHistory => return self.run_on_file(Act::History, window, cx),
            _ => {}
        }
        let Some(viewer) = self.current_viewer().cloned() else {
            return;
        };
        viewer.update(cx, |v, cx| match command {
            C::Find => v.open_find(window, cx),
            C::Source(shown) => v.set_source(!shown, cx),
            C::NextChange => v.step_change(true, cx),
            C::PreviousChange => v.step_change(false, cx),
            C::NextFile => v.step_file(true, cx),
            C::PreviousFile => v.step_file(false, cx),
            _ => {}
        });
    }

    fn run_on_file(&mut self, act: Act, window: &mut Window, cx: &mut Context<Self>) {
        let Some((file, _)) = self.target_file(window, cx) else {
            if act == Act::Mention
                && let Some(id) = self.target_commit(window, cx)
            {
                self.mention(&Mention::Commit(id), window, cx);
            }
            return;
        };
        match act {
            Act::Mention => self.mention(&Mention::Path(file.path()), window, cx),
            Act::Changes => self.show_changes(file, None, window, cx),
            Act::History => self.show_history(file.folder, file.rel, window, cx),
            Act::Reveal => self.reveal_in_files(&file, window, cx),
            Act::OpenDefault => {
                // A program is never run, nor a link out followed: looked
                // at first, off the UI thread.
                let asked = file.clone();
                let look = cx
                    .background_executor()
                    .spawn(async move { fs::opening(&asked.folder, &asked.rel) });
                cx.spawn(async move |shell, cx| {
                    let opening = look.await;
                    let _ = shell.update(cx, |shell, cx| {
                        let refusal = match opening {
                            fs::Opening::Yes => {
                                run_here(act, &file, cx);
                                return;
                            }
                            fs::Opening::Program => Key::FilesNoRun,
                            fs::Opening::Never => Key::FilesLinkOutside,
                        };
                        if let Some(bench) = shell.bench() {
                            let message = text(settings::locale(cx), refusal);
                            bench
                                .ws
                                .update(cx, |ws, cx| ws.toast(message, ToastKind::Error, cx));
                        }
                    });
                })
                .detach();
            }
            _ => {
                run_here(act, &file, cx);
            }
        }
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

    fn show_changes(
        &mut self,
        file: FileRef,
        from: Option<ViewId>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let task = cx
            .background_executor()
            .spawn(async move { crate::file_viewer::worktree_change(&file) });
        cx.spawn_in(window, async move |shell, cx| {
            let Some(change) = task.await else { return };
            let _ = shell.update_in(cx, |shell, window, cx| {
                shell.in_viewer(from, window, cx, move |v, cx| v.show_diff(change, cx))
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
            FilesEvent::Open(file) => self.show_file(file.clone(), Some(ViewId::Files), window, cx),
            FilesEvent::ShowChanges(file) => {
                self.show_changes(file.clone(), Some(ViewId::Files), window, cx)
            }
            FilesEvent::Mention(mention) => self.mention(mention, window, cx),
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
                self.in_viewer(Some(ViewId::Commits), window, cx, move |v, cx| {
                    v.show_diff(diff, cx)
                })
            }
            CommitsEvent::Mention(mention) => self.mention(mention, window, cx),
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
            ViewerEvent::ShowChanges(file) => self.show_changes(file.clone(), None, window, cx),
            ViewerEvent::Reveal(file) => self.reveal_in_files(file, window, cx),
            ViewerEvent::Mention(mention) => self.mention(mention, window, cx),
            ViewerEvent::Shown(file) => self.keep_viewer_file(file, cx),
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
                    None,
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
        mut panel: gpui::Stateful<gpui::Div>,
        view: ViewId,
        t: &crate::theme::Tokens,
        cx: &mut Context<Self>,
    ) -> gpui::Stateful<gpui::Div> {
        use super::layout_ui::menu_row;
        use gpui::{ParentElement as _, StatefulInteractiveElement as _};
        let locale = settings::locale(cx);
        let Some(bench) = self.bench() else {
            return panel;
        };
        let (shown, ignored, changed, repo) = {
            let files = bench.files_view.read(cx);
            (
                files.folder().is_some(),
                files.show_ignored(),
                files.changed_only(),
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
                panel = panel.child(
                    menu_row(
                        "vm-files-changed",
                        text(locale, Key::FilesChangedOnly),
                        changed,
                        None,
                        true,
                        t,
                    )
                    .on_click(cx.listener(|shell, _, _, cx| {
                        shell.close_menu(cx);
                        shell.with_files(cx, |v, cx| v.toggle_changed(cx));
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::layout::TabId;

    /// Two pages and Files as a page tab, Files in front.
    fn files_as_a_page() -> Layout {
        let mut layout = Layout::defaults(vec![TabId(1)], false);
        layout
            .move_tab(
                Tab::View(ViewId::Files),
                Target::Into {
                    place: Place::Page,
                    group: 0,
                    index: None,
                },
            )
            .unwrap();
        layout
    }

    #[test]
    fn the_viewer_opens_beside_the_view_that_asked() {
        let viewer = Tab::Page(TabId(9));
        let files = Tab::View(ViewId::Files);
        // One group, room for two: it splits at the right, and Files is in
        // front again though a page stood after it.
        let mut layout = files_as_a_page();
        layout.add_page(TabId(2));
        layout.activate(layout.locate(files).unwrap());
        layout.add_page(TabId(9));
        assert!(put_beside(&mut layout, viewer, ViewId::Files, true));
        assert_eq!(layout.page.groups.len(), 2);
        assert_eq!(layout.page.groups[0].active_tab(), Some(files));
        assert_eq!(layout.focused_tab(), Some(viewer));

        // Two groups, the view in the last one: the next is the first.
        let mut layout = files_as_a_page();
        layout.add_page(TabId(2));
        layout
            .move_tab(
                files,
                Target::Split {
                    place: Place::Page,
                    group: 0,
                    edge: Edge::Right,
                },
            )
            .unwrap();
        layout.add_page(TabId(9));
        assert!(put_beside(&mut layout, viewer, ViewId::Files, true));
        assert_eq!(layout.locate(viewer).unwrap().group, 0);
        assert_eq!(layout.page.groups[1].active_tab(), Some(files));

        // No room: it stays after the view.
        let mut layout = files_as_a_page();
        let spot = layout.add_page(TabId(9));
        assert!(!put_beside(&mut layout, viewer, ViewId::Files, false));
        let at = layout.locate(files).unwrap();
        assert_eq!((spot.group, spot.index), (at.group, at.index + 1));
    }
}
