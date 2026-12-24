//! The Files view (docs/design/components-repo.md 5.R.3): the folder the
//! followed page shows, as a lazy tree with git's marks, ignored files
//! hidden unless asked for, a filter by name, and the row menu. Read-only:
//! nothing here writes to the folder. Every read runs off the UI thread.

use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use acta_core::model::{FolderId, Owner};
use acta_core::repo::fs::{EntryKind, Ranked, Search};
use acta_core::repo::{Mark, Repo};
use acta_ui::component::input::{Input, InputEvent, InputState};
use gpui::prelude::FluentBuilder as _;
use gpui::{
    AnyElement, App, AppContext as _, ClipboardItem, Context, Entity, EventEmitter, FocusHandle,
    Focusable, InteractiveElement, IntoElement, KeyDownEvent, MouseButton, MouseDownEvent,
    ParentElement, Pixels, Point, Render, ScrollStrategy, StatefulInteractiveElement, Styled, Task,
    UniformListScrollHandle, Window, anchored, deferred, div, uniform_list,
};

use crate::i18n::{Arg, Key, text, tr};
use crate::icons::{Icon, icon};
use crate::repo_ui::{self, Dir, FolderChoice, PageFolders, RowKind, Shown, TreeRow};
use crate::settings;
use crate::theme::{RADIUS_SM, Tokens};
use crate::type_scale;
use crate::ui;
use crate::zoom::px;

/// A file of a folder, as the viewer opens it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FileRef {
    pub folder: PathBuf,
    pub folder_name: String,
    pub rel: String,
    pub mark: Option<Mark>,
}

pub enum FilesEvent {
    /// Open the file in the viewer (5.R.4).
    Open(FileRef),
    /// "Show changes": its diff against HEAD (5.R.7).
    ShowChanges(FileRef),
    /// "Show file history" / "Show folder history": Commits with a path.
    History { folder: PathBuf, rel: String },
}

const ROW: f32 = 28.;
/// How often the expanded folders are read again while the view is drawn.
const REREAD: Duration = Duration::from_secs(2);
/// The git marks at most this often.
const MARKS: Duration = Duration::from_secs(5);
/// A folder still loading shows "Loading..." only after this long.
const LOADING_SHOWN: Duration = Duration::from_millis(400);

pub struct FilesView {
    page: Option<PageFolders>,
    /// The folder chosen per page (5.R.2): for the session only.
    choices: HashMap<Owner, FolderId>,
    shown: Shown,
    /// The folder the tree was read for.
    root: Option<PathBuf>,
    dirs: HashMap<String, Dir>,
    expanded: BTreeSet<String>,
    marks: HashMap<String, Mark>,
    repo: bool,
    show_ignored: bool,
    /// The row under the cursor, by path.
    cursor: Option<String>,
    rows: Vec<TreeRow>,
    filter: Entity<InputState>,
    filter_open: bool,
    search: Option<Arc<Search>>,
    searching: bool,
    /// When the walk for search started: its loading line shows after
    /// 400 ms.
    search_since: Instant,
    results: Vec<Ranked>,
    matches: usize,
    scroll: UniformListScrollHandle,
    focus: FocusHandle,
    chooser: Option<Point<Pixels>>,
    /// The menus that fade out.
    fades: crate::fade::Fades,
    /// The row menu: its row, where, whether a folder, and whether the
    /// file is a program (read off the UI thread; disabled until known).
    menu: Option<(String, Point<Pixels>)>,
    menu_dir: bool,
    menu_program: Option<bool>,
    /// The folder shown, counted: a read for an earlier one is dropped.
    epoch: u64,
    /// When each folder started loading: its "Loading..." row shows only
    /// after [`LOADING_SHOWN`].
    loading_since: HashMap<String, Instant>,
    drawn_at: Option<Instant>,
    marks_at: Option<Instant>,
    _ticker: Task<()>,
}

impl EventEmitter<FilesEvent> for FilesView {}

impl Focusable for FilesView {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

impl FilesView {
    pub fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let locale = settings::locale(cx);
        let filter = cx.new(|cx| {
            InputState::new(window, cx).placeholder(text(locale, Key::FilesFilterPlaceholder))
        });
        cx.subscribe_in(&filter, window, |view, _, event: &InputEvent, _, cx| {
            if matches!(event, InputEvent::Change) {
                view.rank(cx);
            }
        })
        .detach();
        let ticker = cx.spawn(async move |this, cx| {
            loop {
                cx.background_executor().timer(REREAD).await;
                if this.update(cx, |view, cx| view.tick(cx)).is_err() {
                    break;
                }
            }
        });
        Self {
            page: None,
            choices: HashMap::new(),
            shown: Shown::NoPage,
            root: None,
            dirs: HashMap::new(),
            expanded: BTreeSet::new(),
            marks: HashMap::new(),
            repo: false,
            show_ignored: settings::current(cx).files_show_ignored,
            cursor: None,
            rows: Vec::new(),
            filter,
            filter_open: false,
            search: None,
            searching: false,
            search_since: Instant::now(),
            results: Vec::new(),
            matches: 0,
            scroll: UniformListScrollHandle::new(),
            focus: cx.focus_handle(),
            chooser: None,
            fades: Default::default(),
            menu: None,
            menu_dir: false,
            menu_program: None,
            epoch: 0,
            loading_since: HashMap::new(),
            drawn_at: None,
            marks_at: None,
            _ticker: ticker,
        }
    }

    /// The followed page changed, or its folders did.
    pub fn set_page(&mut self, page: Option<PageFolders>, cx: &mut Context<Self>) {
        if self.page == page {
            return;
        }
        self.page = page;
        self.update_shown(cx);
    }

    /// Show `folder` of the followed page ("Browse files", the chooser).
    pub fn choose(&mut self, folder: FolderId, cx: &mut Context<Self>) {
        if let Some(page) = &self.page {
            self.choices.insert(page.owner, folder);
        }
        self.chooser = None;
        self.update_shown(cx);
    }

    fn update_shown(&mut self, cx: &mut Context<Self>) {
        let choice = self
            .page
            .as_ref()
            .and_then(|p| self.choices.get(&p.owner).copied());
        let shown = repo_ui::shown(self.page.as_ref(), choice);
        if shown == self.shown {
            return;
        }
        self.shown = shown;
        let root = match &self.shown {
            Shown::Folder(f) => Some(f.path.clone()),
            _ => None,
        };
        if root != self.root {
            self.root = root;
            self.reset(cx);
        }
        cx.notify();
    }

    /// The folder shown, when there is one.
    pub fn folder(&self) -> Option<&FolderChoice> {
        match &self.shown {
            Shown::Folder(f) => Some(f),
            _ => None,
        }
    }

    pub fn show_ignored(&self) -> bool {
        self.show_ignored
    }

    pub fn is_repo(&self) -> bool {
        self.repo
    }

    /// "Show ignored files" / "Hide ignored files" (saved, 4.7).
    pub fn toggle_ignored(&mut self, cx: &mut Context<Self>) {
        self.show_ignored = !self.show_ignored;
        let on = self.show_ignored;
        settings::change(cx, |prefs| prefs.files_show_ignored = on);
        self.search = None;
        self.reread(cx);
    }

    /// "Collapse all folders".
    pub fn collapse_all(&mut self, cx: &mut Context<Self>) {
        self.expanded.clear();
        self.relayout();
        cx.notify();
    }

    /// "Refresh" (`F5`): the tree and the marks at once.
    pub fn refresh(&mut self, cx: &mut Context<Self>) {
        self.search = None;
        self.reread(cx);
        self.read_marks(cx);
    }

    fn reset(&mut self, cx: &mut Context<Self>) {
        self.dirs.clear();
        self.expanded.clear();
        self.marks.clear();
        self.cursor = None;
        self.rows.clear();
        self.search = None;
        self.results.clear();
        self.epoch += 1;
        self.repo = false;
        if let Some(root) = self.root.clone() {
            self.load(String::new(), cx);
            // Whether it is a repository, off the UI thread; the marks
            // follow.
            let epoch = self.epoch;
            let task = cx
                .background_executor()
                .spawn(async move { Repo::open(&root).is_ok() });
            cx.spawn(async move |this, cx| {
                let repo = task.await;
                let _ = this.update(cx, |view, cx| {
                    if view.epoch == epoch && repo {
                        view.repo = true;
                        view.read_marks(cx);
                        cx.notify();
                    }
                });
            })
            .detach();
        }
    }

    fn relayout(&mut self) {
        self.rows = repo_ui::visible_rows(&self.dirs, &self.expanded);
    }

    /// Reads one folder of the tree (5.R.3, Lazy loading).
    fn load(&mut self, rel: String, cx: &mut Context<Self>) {
        let Some(root) = self.root.clone() else {
            return;
        };
        self.dirs.entry(rel.clone()).or_insert(Dir::Loading);
        self.loading_since.insert(rel.clone(), Instant::now());
        self.relayout();
        // A redraw when a slow folder's "Loading..." is due.
        cx.spawn(async move |this, cx| {
            cx.background_executor().timer(LOADING_SHOWN).await;
            let _ = this.update(cx, |_, cx| cx.notify());
        })
        .detach();
        let show_ignored = self.show_ignored;
        let task = cx.background_executor().spawn({
            let rel = rel.clone();
            async move { read_dir(&root, &rel, show_ignored) }
        });
        let epoch = self.epoch;
        cx.spawn(async move |this, cx| {
            let dir = task.await;
            let _ = this.update(cx, |view, cx| {
                if view.epoch != epoch {
                    return;
                }
                view.dirs.insert(rel, dir);
                view.relayout();
                cx.notify();
            });
        })
        .detach();
    }

    /// Try again on a folder that could not be read (components.md 5, Page
    /// states).
    fn retry_dir(&mut self, rel: String, cx: &mut Context<Self>) {
        self.dirs.insert(rel.clone(), Dir::Loading);
        self.load(rel, cx);
        cx.notify();
    }

    /// The ghost "Try again" after a folder's failure line.
    fn try_again(
        &self,
        id: impl Into<gpui::ElementId>,
        rel: String,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let locale = settings::locale(cx);
        div()
            .ml(px(8.))
            .child(
                ui::button(
                    id,
                    text(locale, Key::CommonTryAgain),
                    ui::Variant::Ghost,
                    false,
                    t,
                )
                .on_click(cx.listener(move |view, _, _, cx| {
                    view.retry_dir(rel.clone(), cx);
                })),
            )
            .into_any_element()
    }

    /// Reads every folder on screen again; a change appears in place.
    fn reread(&mut self, cx: &mut Context<Self>) {
        let Some(root) = self.root.clone() else {
            return;
        };
        let mut wanted: Vec<String> = vec![String::new()];
        wanted.extend(self.expanded.iter().cloned());
        let show_ignored = self.show_ignored;
        let task = cx.background_executor().spawn(async move {
            wanted
                .into_iter()
                .map(|rel| {
                    let dir = read_dir(&root, &rel, show_ignored);
                    (rel, dir)
                })
                .collect::<Vec<_>>()
        });
        let epoch = self.epoch;
        cx.spawn(async move |this, cx| {
            let read = task.await;
            let _ = this.update(cx, |view, cx| {
                if view.epoch != epoch {
                    return;
                }
                let mut changed = false;
                for (rel, dir) in read {
                    if view.dirs.get(&rel) != Some(&dir) {
                        view.dirs.insert(rel, dir);
                        changed = true;
                    }
                }
                if changed {
                    view.search = None;
                    view.relayout();
                    view.keep_cursor_on_screen();
                    cx.notify();
                }
            });
        })
        .detach();
    }

    /// The git marks (5.R.3, Git mark), from `git status`.
    fn read_marks(&mut self, cx: &mut Context<Self>) {
        let Some(root) = self.root.clone() else {
            return;
        };
        if !self.repo {
            return;
        }
        self.marks_at = Some(Instant::now());
        let task = cx.background_executor().spawn(async move {
            let repo = Repo::open(&root).ok()?;
            let status = repo.status().ok()?;
            Some(status.marks_under(repo.prefix()))
        });
        let epoch = self.epoch;
        cx.spawn(async move |this, cx| {
            let marks = task.await;
            let _ = this.update(cx, |view, cx| {
                if view.epoch == epoch
                    && let Some(marks) = marks
                    && marks != view.marks
                {
                    view.marks = marks;
                    cx.notify();
                }
            });
        })
        .detach();
    }

    /// Every 2 s while the view is drawn: the tree again, the marks every
    /// 5 s (5.R.3, Staying current).
    fn tick(&mut self, cx: &mut Context<Self>) {
        let drawn = self
            .drawn_at
            .is_some_and(|at| at.elapsed() < REREAD + Duration::from_secs(1));
        if !drawn || self.root.is_none() {
            return;
        }
        self.reread(cx);
        if self.marks_at.is_none_or(|at| at.elapsed() >= MARKS) {
            self.read_marks(cx);
        }
    }

    fn keep_cursor_on_screen(&mut self) {
        if let Some(cursor) = &self.cursor
            && let Some(at) = self.rows.iter().position(|r| &r.rel == cursor)
        {
            self.scroll.scroll_to_item(at, ScrollStrategy::Nearest);
        }
    }

    fn cursor_index(&self) -> Option<usize> {
        let cursor = self.cursor.as_ref()?;
        self.rows.iter().position(|r| &r.rel == cursor)
    }

    fn file_ref(&self, rel: &str) -> Option<FileRef> {
        let f = self.folder()?;
        Some(FileRef {
            folder: f.path.clone(),
            folder_name: f.name.clone(),
            rel: rel.to_string(),
            mark: self.marks.get(rel).copied(),
        })
    }

    /// A click or `Enter` on a row: a folder folds or unfolds, a file opens.
    fn activate(&mut self, rel: String, kind: EntryKind, cx: &mut Context<Self>) {
        self.cursor = Some(rel.clone());
        if kind.is_dir() {
            self.toggle(rel, cx);
        } else if let Some(file) = self.file_ref(&rel) {
            cx.emit(FilesEvent::Open(file));
        }
        cx.notify();
    }

    fn toggle(&mut self, rel: String, cx: &mut Context<Self>) {
        if !self.expanded.remove(&rel) {
            self.expanded.insert(rel.clone());
            if !self.dirs.contains_key(&rel) {
                self.load(rel, cx);
            }
        }
        self.relayout();
        cx.notify();
    }

    /// Reveals `rel` in the tree, its folders unfolded ("Reveal in Files",
    /// a path named in an entry).
    pub fn reveal(&mut self, rel: &str, cx: &mut Context<Self>) {
        let parts: Vec<&str> = rel.split('/').collect();
        let mut at = String::new();
        for part in &parts[..parts.len().saturating_sub(1)] {
            at = repo_ui::join_rel(&at, part);
            self.expanded.insert(at.clone());
            if !self.dirs.contains_key(&at) {
                self.load(at.clone(), cx);
            }
        }
        self.cursor = Some(rel.to_string());
        self.relayout();
        self.keep_cursor_on_screen();
        cx.notify();
    }

    // ---- the filter (5.R.3, Filter by name) ----

    /// "Go to file...": the filter, open and focused.
    pub fn start_filter(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.folder().is_some() {
            self.open_filter(None, window, cx);
            cx.notify();
        }
    }

    fn open_filter(&mut self, typed: Option<&str>, window: &mut Window, cx: &mut Context<Self>) {
        self.filter_open = true;
        if let Some(typed) = typed {
            self.filter
                .update(cx, |f, cx| f.set_value(typed.to_string(), window, cx));
        }
        self.filter.update(cx, |f, cx| f.focus(window, cx));
        self.walk(cx);
        cx.notify();
    }

    fn close_filter(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.filter_open = false;
        self.filter
            .update(cx, |f, cx| f.set_value(String::new(), window, cx));
        self.results.clear();
        window.focus(&self.focus, cx);
        self.keep_cursor_on_screen();
        cx.notify();
    }

    /// The whole folder's files, walked once per session (refreshed when a
    /// re-read finds a change).
    fn walk(&mut self, cx: &mut Context<Self>) {
        if self.search.is_some() || self.searching {
            self.rank(cx);
            return;
        }
        let Some(root) = self.root.clone() else {
            return;
        };
        self.searching = true;
        self.search_since = Instant::now();
        // A redraw when a slow search's "Loading..." is due.
        cx.spawn(async move |this, cx| {
            cx.background_executor().timer(LOADING_SHOWN).await;
            let _ = this.update(cx, |_, cx| cx.notify());
        })
        .detach();
        let show_ignored = self.show_ignored;
        let task = cx.background_executor().spawn(async move {
            acta_core::repo::fs::search_files(
                &root,
                show_ignored,
                acta_core::repo::fs::SEARCH_LIMIT,
            )
        });
        cx.spawn(async move |this, cx| {
            let search = task.await;
            let _ = this.update(cx, |view, cx| {
                view.searching = false;
                view.search = Some(Arc::new(search));
                view.rank(cx);
            });
        })
        .detach();
    }

    fn rank(&mut self, cx: &mut Context<Self>) {
        let query = self.filter.read(cx).value().to_string();
        match (&self.search, query.trim().is_empty()) {
            (Some(search), false) => {
                let (results, total) = acta_core::repo::fs::rank(
                    &search.files,
                    query.trim(),
                    acta_core::repo::fs::MATCHES_SHOWN,
                );
                self.results = results;
                self.matches = total;
            }
            _ => {
                self.results.clear();
                self.matches = 0;
            }
        }
        cx.notify();
    }

    // ---- keys (5.R.3, Keys in the tree) ----

    fn on_key(&mut self, event: &KeyDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        let ks = &event.keystroke;
        let m = &ks.modifiers;
        let plain = !m.control && !m.alt && !m.platform;
        let index = self.cursor_index();
        let last = self.rows.len().saturating_sub(1);
        let step = |to: usize, view: &mut Self| {
            if let Some(row) = view.rows.get(to) {
                view.cursor = Some(row.rel.clone());
                view.scroll.scroll_to_item(to, ScrollStrategy::Nearest);
            }
        };
        match ks.key.as_str() {
            "down" if plain => step(index.map_or(0, |i| (i + 1).min(last)), self),
            "up" if plain => step(index.map_or(0, |i| i.saturating_sub(1)), self),
            "home" if plain => step(0, self),
            "end" if plain => step(last, self),
            "pagedown" if plain => step(index.map_or(0, |i| (i + 12).min(last)), self),
            "pageup" if plain => step(index.map_or(0, |i| i.saturating_sub(12)), self),
            "right" | "left" | "enter" if plain => {
                let Some(row) = index.and_then(|i| self.rows.get(i)).cloned() else {
                    return;
                };
                let RowKind::Entry { kind, expanded, .. } = row.kind else {
                    return;
                };
                match ks.key.as_str() {
                    "enter" => self.activate(row.rel, kind, cx),
                    "right" if kind.is_dir() && !expanded => self.toggle(row.rel, cx),
                    "right" if expanded => step(index.unwrap_or(0) + 1, self),
                    "left" if kind.is_dir() && expanded => self.toggle(row.rel, cx),
                    "left" => {
                        if let Some((parent, _)) = row.rel.rsplit_once('/')
                            && let Some(at) = self.rows.iter().position(|r| r.rel == parent)
                        {
                            step(at, self);
                        }
                    }
                    _ => {}
                }
            }
            "f5" if plain => self.refresh(cx),
            "f" if m.control || m.platform => self.open_filter(None, window, cx),
            "c" if (m.control || m.platform) && !m.alt => {
                if let Some(rel) = &self.cursor
                    && let Some(f) = self.folder()
                {
                    let text = if m.shift {
                        rel.clone()
                    } else {
                        f.path.join(rel).to_string_lossy().into_owned()
                    };
                    cx.write_to_clipboard(ClipboardItem::new_string(text));
                }
            }
            _ => {
                // A printable character opens the filter with it (5.R.3).
                if plain
                    && let Some(typed) = ks.key_char.as_deref()
                    && typed.chars().all(|c| !c.is_control())
                    && !typed.trim().is_empty()
                {
                    self.open_filter(Some(typed), window, cx);
                } else {
                    return;
                }
            }
        }
        cx.stop_propagation();
        cx.notify();
    }

    fn on_filter_key(&mut self, event: &KeyDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        match event.keystroke.key.as_str() {
            "escape" => self.close_filter(window, cx),
            "enter" => {
                let first = self.results.first().map(|r| r.index);
                if let (Some(i), Some(search)) = (first, self.search.clone())
                    && let Some(rel) = search.files.get(i)
                {
                    let rel = rel.clone();
                    self.open_result(rel, window, cx);
                }
            }
            _ => return,
        }
        cx.stop_propagation();
    }

    fn open_result(&mut self, rel: String, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(file) = self.file_ref(&rel) {
            cx.emit(FilesEvent::Open(file));
        }
        self.close_filter(window, cx);
        self.reveal(&rel, cx);
    }

    // ---- the header's chooser (5.R.2) ----

    /// The chooser in the header: the folder's name and a chevron.
    pub fn header_context(&self, entity: Entity<Self>, cx: &App) -> Option<AnyElement> {
        chooser_button(
            "files-chooser",
            self.page.as_ref(),
            &self.shown,
            cx,
            move |at, cx| {
                entity.update(cx, |view, cx| {
                    view.chooser = Some(at);
                    cx.notify();
                })
            },
        )
    }

    // ---- drawing ----

    fn row_element(
        &self,
        i: usize,
        row: &TreeRow,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let locale = settings::locale(cx);
        let selected = self.cursor.as_deref() == Some(row.rel.as_str());
        let indent = 16. * row.depth as f32;
        let guides = (0..row.depth).map(|level| {
            div()
                .absolute()
                .top_0()
                .bottom_0()
                .left(px(8. + 16. * level as f32 + 8.))
                .w(px(1.))
                .bg(t.border_subtle)
        });
        let base = div()
            .id(("files-row", i))
            .relative()
            .flex()
            .flex_row()
            .items_center()
            .h(px(ROW))
            .pl(px(8. + indent))
            .pr(px(8.))
            .children(guides);
        let note = |key: Key, color| base_note(text(locale, key), color);
        let (kind, ignored, expanded) = match &row.kind {
            RowKind::Entry {
                kind,
                ignored,
                expanded,
            } => (*kind, *ignored, *expanded),
            // "Loading..." only past 400 ms (checklist: loading states).
            RowKind::Loading => {
                let dir = row.rel.trim_end_matches('/');
                let slow = self
                    .loading_since
                    .get(dir)
                    .is_some_and(|at| at.elapsed() >= LOADING_SHOWN);
                return base
                    .when(slow, |this| {
                        this.child(note(Key::FilesLoading, t.text_tertiary))
                    })
                    .into_any_element();
            }
            RowKind::Empty => {
                return base
                    .child(note(Key::FilesEmptyFolder, t.text_tertiary))
                    .into_any_element();
            }
            RowKind::Outside => {
                return base
                    .child(note(Key::FilesLinkOutside, t.text_tertiary))
                    .into_any_element();
            }
            RowKind::Failed => {
                let dir = row.rel.trim_end_matches('/').to_owned();
                return base
                    .child(icon(Icon::TriangleAlert, 14., t.danger))
                    .child(
                        div()
                            .ml(px(4.))
                            .child(note(Key::FilesReadFailed, t.text_tertiary)),
                    )
                    .child(self.try_again(("files-retry", i), dir, t, cx))
                    .into_any_element();
            }
        };
        let glyph = match kind {
            EntryKind::Dir if expanded => Icon::FolderOpen,
            EntryKind::Dir => Icon::Folder,
            EntryKind::LinkDir => Icon::FolderSymlink,
            EntryKind::LinkFile => Icon::FileSymlink,
            EntryKind::File => Icon::File,
        };
        let chevron = kind.is_dir().then(|| {
            icon(
                if expanded {
                    Icon::ChevronDown
                } else {
                    Icon::ChevronRight
                },
                16.,
                t.text_tertiary,
            )
        });
        let mark = self.marks.get(&row.rel).copied();
        let name_color = if ignored {
            t.text_tertiary
        } else if selected {
            t.text_primary
        } else {
            t.text_secondary
        };
        let rel = row.rel.clone();
        let menu_rel = row.rel.clone();
        let tip = match mark {
            Some(Mark::Renamed) => row.rel.clone(),
            Some(m) => format!("{}\n{}", row.rel, text(locale, repo_ui::mark_key(m))),
            None => row.rel.clone(),
        };
        let (hover, sel) = (t.fill_hover, t.fill_selected);
        let primary = t.text_primary;
        base.rounded(px(RADIUS_SM))
            .group("files-row")
            .when(selected, |this| this.bg(sel))
            .hover(move |s| s.bg(hover))
            .child(div().flex_none().w(px(16.)).children(chevron))
            .child(div().w(px(4.)))
            .child(icon(glyph, 16., t.text_secondary))
            .child(div().w(px(8.)))
            .child(
                type_scale::UI
                    .el()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .text_color(name_color)
                    // `text.primary` on hover (5.R.3, Tree row), an
                    // ignored file staying tertiary.
                    .when(!ignored, |this| {
                        this.group_hover("files-row", move |s| s.text_color(primary))
                    })
                    .child(row.name.clone()),
            )
            .children(
                mark.filter(|_| !ignored)
                    .map(|m| mark_letter(m, selected, t)),
            )
            .tooltip(ui::tip(tip))
            .on_click(cx.listener(move |view, _, window, cx| {
                window.focus(&view.focus, cx);
                view.activate(rel.clone(), kind, cx);
            }))
            .on_mouse_down(
                MouseButton::Right,
                cx.listener(move |view, event: &MouseDownEvent, _, cx| {
                    view.cursor = Some(menu_rel.clone());
                    view.open_menu(menu_rel.clone(), kind.is_dir(), event.position, cx);
                }),
            )
            .into_any_element()
    }

    fn result_element(
        &self,
        i: usize,
        result: &Ranked,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let Some(search) = &self.search else {
            return div().into_any_element();
        };
        let Some(rel) = search.files.get(result.index).cloned() else {
            return div().into_any_element();
        };
        let (parent, name) = rel.rsplit_once('/').unwrap_or(("", rel.as_str()));
        let name_start = rel.len() - name.len();
        let mut runs: Vec<AnyElement> = Vec::new();
        for (at, c) in name.char_indices() {
            let strong = result.positions.contains(&(name_start + at));
            let role = if strong {
                type_scale::UI_STRONG
            } else {
                type_scale::UI
            };
            runs.push(
                role.el()
                    .text_color(t.text_primary)
                    .child(c.to_string())
                    .into_any_element(),
            );
        }
        let mark = self.marks.get(&rel).copied();
        let hover = t.fill_hover;
        let open = rel.clone();
        div()
            .id(("files-result", i))
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .h(px(ROW))
            .px(px(8.))
            .rounded(px(RADIUS_SM))
            .hover(move |s| s.bg(hover))
            .child(icon(Icon::File, 16., t.text_secondary))
            .child(div().flex().flex_row().flex_none().children(runs))
            .child(
                type_scale::SMALL
                    .el()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .text_color(t.text_tertiary)
                    .child(parent.to_string()),
            )
            .children(mark.map(|m| mark_letter(m, false, t)))
            .on_click(
                cx.listener(move |view, _, window, cx| view.open_result(open.clone(), window, cx)),
            )
            .into_any_element()
    }

    /// The row menu of `rel`; whether the file is a program is read off
    /// the UI thread ("Open in default app" waits for it, disabled).
    fn open_menu(&mut self, rel: String, dir: bool, at: Point<Pixels>, cx: &mut Context<Self>) {
        self.menu = Some((rel.clone(), at));
        self.menu_dir = dir;
        self.menu_program = None;
        if let Some(f) = self.folder() {
            let path = f.path.join(&rel);
            let task = cx
                .background_executor()
                .spawn(async move { acta_core::repo::fs::is_program(&path) });
            cx.spawn(async move |this, cx| {
                let program = task.await;
                let _ = this.update(cx, |view, cx| {
                    if view.menu.as_ref().is_some_and(|(r, _)| *r == rel) {
                        view.menu_program = Some(program);
                        cx.notify();
                    }
                });
            })
            .detach();
        }
        cx.notify();
    }

    fn menu_element(&self, t: &Tokens, cx: &mut Context<Self>) -> Option<AnyElement> {
        let (rel, at) = self.menu.clone()?;
        let f = self.folder()?.clone();
        let locale = settings::locale(cx);
        let path = f.path.join(&rel);
        let is_dir = self.menu_dir;
        let mark = self.marks.get(&rel).copied();
        let program = self.menu_program.unwrap_or(true);
        let item = |id: &'static str, key: Key| menu_item(id, text(locale, key), t);
        let mut panel = crate::menu::panel("files-row-menu", t).on_mouse_down_out(cx.listener(
            |view, _, _, cx| {
                view.menu = None;
                cx.notify();
            },
        ));
        if !is_dir {
            let r = rel.clone();
            panel = panel.child(item("fm-open", Key::CommonOpen).on_click(cx.listener(
                move |view, _, _, cx| {
                    view.menu = None;
                    if let Some(file) = view.file_ref(&r) {
                        cx.emit(FilesEvent::Open(file));
                    }
                },
            )));
            if program {
                panel = panel.child(
                    crate::menu::disabled_item(
                        "fm-default",
                        text(locale, Key::FilesOpenDefault),
                        None,
                        t,
                    )
                    .tooltip(ui::tip(text(locale, Key::FilesNoRun))),
                );
            } else {
                let p = path.clone();
                panel = panel.child(item("fm-default", Key::FilesOpenDefault).on_click(
                    cx.listener(move |view, _, _, cx| {
                        view.menu = None;
                        cx.open_with_system(&p);
                    }),
                ));
            }
        }
        let reveal = path.clone();
        panel = panel.child(item("fm-show", show_key()).on_click(cx.listener(
            move |view, _, _, cx| {
                view.menu = None;
                cx.reveal_path(&reveal);
            },
        )));
        if mark.is_some() && !is_dir {
            let r = rel.clone();
            panel = panel.child(
                item("fm-changes", Key::FilesShowChanges).on_click(cx.listener(
                    move |view, _, _, cx| {
                        view.menu = None;
                        if let Some(file) = view.file_ref(&r) {
                            cx.emit(FilesEvent::ShowChanges(file));
                        }
                    },
                )),
            );
        }
        if self.repo {
            let r = rel.clone();
            let folder = f.path.clone();
            let key = if is_dir {
                Key::FilesFolderHistory
            } else {
                Key::FilesHistory
            };
            panel = panel.child(item("fm-history", key).on_click(cx.listener(
                move |view, _, _, cx| {
                    view.menu = None;
                    cx.emit(FilesEvent::History {
                        folder: folder.clone(),
                        rel: r.clone(),
                    });
                },
            )));
        }
        let full = path.to_string_lossy().into_owned();
        let relative = rel.clone();
        panel = panel
            .child(crate::menu::separator(t))
            .child(item("fm-copy", Key::FoldersCopyPath).on_click(cx.listener(
                move |view, _, _, cx| {
                    view.menu = None;
                    cx.write_to_clipboard(ClipboardItem::new_string(full.clone()));
                },
            )))
            .child(
                item("fm-copy-rel", Key::FilesCopyRelative).on_click(cx.listener(
                    move |view, _, _, cx| {
                        view.menu = None;
                        cx.write_to_clipboard(ClipboardItem::new_string(relative.clone()));
                    },
                )),
            );
        Some(
            deferred(
                anchored()
                    .position(at)
                    .snap_to_window_with_margin(px(8.))
                    .child(crate::fade::fade(
                        "files-menu-fade",
                        self.fades.is_leaving(0),
                        panel,
                    )),
            )
            .with_priority(1)
            .into_any_element(),
        )
    }

    fn chooser_element(&self, t: &Tokens, cx: &mut Context<Self>) -> Option<AnyElement> {
        let at = self.chooser?;
        let page = self.page.as_ref()?;
        let shown = self.folder().map(|f| f.id);
        let panel = chooser_panel(
            "files-chooser-menu",
            page,
            shown,
            t,
            cx,
            |view: &mut Self, id, cx| view.choose(id, cx),
        )
        .on_mouse_down_out(cx.listener(|view, _, _, cx| {
            view.chooser = None;
            cx.notify();
        }));
        Some(
            deferred(
                anchored()
                    .position(at)
                    .snap_to_window_with_margin(px(8.))
                    .child(crate::fade::fade(
                        "files-chooser-fade",
                        self.fades.is_leaving(1),
                        panel,
                    )),
            )
            .with_priority(1)
            .into_any_element(),
        )
    }
}

/// What a folder read gives the tree.
fn read_dir(root: &Path, rel: &str, show_ignored: bool) -> Dir {
    match acta_core::repo::fs::list_dir(root, rel, show_ignored) {
        Ok(entries) => Dir::Loaded(entries),
        Err(e)
            if e.kind() == std::io::ErrorKind::PermissionDenied
                && e.to_string() == acta_core::repo::fs::outside_error().to_string() =>
        {
            Dir::Outside
        }
        Err(_) => Dir::Failed,
    }
}

fn base_note(label: String, color: gpui::Hsla) -> gpui::Div {
    type_scale::SMALL.el().text_color(color).child(label)
}

/// A git mark in its 12 slot (5.R.3): `text.tertiary`, `text.secondary`
/// on a selected row, the conflict's in `warning`.
pub fn mark_letter(mark: Mark, selected: bool, t: &Tokens) -> AnyElement {
    let color = match mark {
        Mark::Conflict => t.warning,
        _ if selected => t.text_secondary,
        _ => t.text_tertiary,
    };
    type_scale::SMALL
        .el()
        .flex_none()
        .w(px(12.))
        .ml(px(8.))
        .text_right()
        .font_features(type_scale::tabular())
        .text_color(color)
        .child(mark.letter().to_string())
        .into_any_element()
}

/// "Show in Explorer" per platform (`folders.show.*`).
pub fn show_key() -> Key {
    if cfg!(target_os = "macos") {
        Key::FoldersShowM
    } else if cfg!(windows) {
        Key::FoldersShowW
    } else {
        Key::FoldersShowL
    }
}

pub fn menu_item(id: &'static str, label: String, t: &Tokens) -> gpui::Stateful<gpui::Div> {
    crate::menu::item(id, None, label, None, false, t)
}

/// The chooser button of a view's header (5.R.2, Chooser).
pub fn chooser_button(
    id: &'static str,
    page: Option<&PageFolders>,
    shown: &Shown,
    cx: &App,
    open: impl Fn(Point<Pixels>, &mut App) + 'static,
) -> Option<AnyElement> {
    let page = page?;
    let folder = match shown {
        Shown::Folder(f) | Shown::NotFound(f) => f,
        _ => return None,
    };
    let t = cx.global::<Tokens>();
    let locale = settings::locale(cx);
    let of = match page.owner {
        Owner::Topic(_) => Key::FilesOfTopic,
        Owner::Epic(_) => Key::FilesOfEpic,
        Owner::Project(_) => Key::FilesOfProject,
    };
    let tip = format!(
        "{}\n{}",
        folder.path.display(),
        tr(locale, of, &[("name", Arg::Text(&page.name))])
    );
    let hover = t.fill_hover;
    Some(
        div()
            .id(id)
            .flex()
            .flex_row()
            .items_center()
            .gap(px(4.))
            .h(px(24.))
            .px(px(4.))
            .min_w_0()
            .rounded(px(RADIUS_SM))
            .hover(move |s| s.bg(hover))
            .child(icon(Icon::Folder, 14., t.text_secondary))
            .child(
                type_scale::SMALL
                    .el()
                    .min_w_0()
                    .truncate()
                    .text_color(t.text_secondary)
                    .child(folder.name.clone()),
            )
            .child(icon(Icon::ChevronDown, 12., t.text_tertiary))
            .tooltip(ui::tip(tip))
            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .on_click(move |event, _, cx| open(event.position(), cx))
            .into_any_element(),
    )
}

/// The chooser's menu: the page's folders, the shown one checked, the
/// active one marked, one not found disabled.
pub fn chooser_panel<V: 'static>(
    id: &'static str,
    page: &PageFolders,
    shown: Option<FolderId>,
    t: &Tokens,
    cx: &mut Context<V>,
    choose: impl Fn(&mut V, FolderId, &mut Context<V>) + Clone + 'static,
) -> gpui::Stateful<gpui::Div> {
    let locale = settings::locale(cx);
    let mut panel = crate::menu::panel(id, t);
    for (i, f) in page.folders.iter().enumerate() {
        let trailing = if shown == Some(f.id) {
            Some(crate::menu::check(t))
        } else if f.active {
            Some(crate::menu::hint(text(locale, Key::FoldersActive), t))
        } else {
            None
        };
        if f.missing {
            panel = panel.child(crate::menu::disabled_item(
                ("chooser-item", i),
                f.name.clone(),
                None,
                t,
            ));
            continue;
        }
        let id = f.id;
        let choose = choose.clone();
        panel = panel.child(
            crate::menu::item(
                ("chooser-item", i),
                Some(icon(Icon::Folder, 14., t.text_secondary).into_any_element()),
                f.name.clone(),
                trailing,
                false,
                t,
            )
            .on_click(cx.listener(move |view, _, _, cx| {
                choose(view, id, cx);
                cx.notify();
            })),
        );
    }
    panel
}

/// The one line of an empty view (5.R.2, Nothing to show).
pub fn empty_line(label: String, t: &Tokens) -> gpui::Div {
    type_scale::SMALL
        .el()
        .p(px(12.))
        .text_color(t.text_tertiary)
        .child(label)
}

/// The line for a view with nothing to show, when there is one.
pub fn nothing_to_show(shown: &Shown, no_page: Key, cx: &App) -> Option<AnyElement> {
    let t = cx.global::<Tokens>();
    let locale = settings::locale(cx);
    match shown {
        Shown::Folder(_) => None,
        Shown::NoPage => Some(empty_line(text(locale, no_page), t).into_any_element()),
        Shown::NoFolder => Some(empty_line(text(locale, Key::FilesNoFolder), t).into_any_element()),
        Shown::NotFound(f) => Some(
            div()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(8.))
                .p(px(12.))
                .child(icon(Icon::FolderX, 14., t.warning))
                .child(type_scale::SMALL.el().text_color(t.text_tertiary).child(tr(
                    locale,
                    Key::FilesNotFound,
                    &[("folder", Arg::Text(&f.name))],
                )))
                .into_any_element(),
        ),
    }
}

impl Render for FilesView {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        crate::fade::with_menus(self, window, cx, Self::draw)
    }
}

crate::fading_menus!(FilesView {
    0: menu,
    1: chooser
});

impl FilesView {
    fn draw(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        self.drawn_at = Some(Instant::now());
        let t = cx.global::<Tokens>().clone();
        let locale = settings::locale(cx);
        let root = div()
            .id("files-view")
            .key_context("FilesView")
            .track_focus(&self.focus)
            .size_full()
            .flex()
            .flex_col()
            .on_key_down(cx.listener(Self::on_key));
        if let Some(line) = nothing_to_show(&self.shown, Key::FilesNoPage, cx) {
            return root.child(line).into_any_element();
        }
        let mut root = root;
        if self.filter_open {
            root = root.child(
                div()
                    .flex_none()
                    .px(px(8.))
                    .pb(px(4.))
                    .on_key_down(cx.listener(Self::on_filter_key))
                    .child(
                        div()
                            .h(px(28.))
                            .px(px(8.))
                            .flex()
                            .items_center()
                            .rounded(px(RADIUS_SM))
                            .bg(t.bg_raised)
                            .border(px(1.))
                            .border_color(t.border_strong)
                            .relative()
                            .child(ui::typing_ring(
                                self.filter.read(cx).focus_handle(cx),
                                RADIUS_SM,
                                false,
                                &t,
                            ))
                            .child(
                                Input::new(&self.filter)
                                    .appearance(false)
                                    .px(px(0.))
                                    .text_size(px(type_scale::UI.size())),
                            ),
                    ),
            );
        }
        let query = self.filter.read(cx).value().trim().to_string();
        let body: AnyElement = if self.filter_open && !query.is_empty() {
            let mut lines: Vec<AnyElement> = Vec::new();
            if self.search.is_none() {
                // "Loading..." only past 400 ms (interaction.md 6.3).
                if self.search_since.elapsed() >= LOADING_SHOWN {
                    lines.push(empty_line(text(locale, Key::FilesLoading), &t).into_any_element());
                }
            } else if self.results.is_empty() {
                lines.push(
                    empty_line(
                        tr(locale, Key::FilesNoMatch, &[("query", Arg::Text(&query))]),
                        &t,
                    )
                    .into_any_element(),
                );
            } else {
                let results = self.results.clone();
                for (i, r) in results.iter().enumerate() {
                    lines.push(self.result_element(i, r, &t, cx));
                }
                if self.matches > results.len() {
                    lines.push(
                        empty_line(
                            tr(
                                locale,
                                Key::FilesMatchesMore,
                                &[
                                    ("shown", Arg::Count(results.len() as u64)),
                                    ("n", Arg::Count(self.matches as u64)),
                                ],
                            ),
                            &t,
                        )
                        .into_any_element(),
                    );
                }
                if self.search.as_ref().is_some_and(|s| s.capped) {
                    lines.push(
                        empty_line(text(locale, Key::FilesSearchCapped), &t).into_any_element(),
                    );
                }
            }
            div()
                .id("files-results")
                .flex_1()
                .min_h_0()
                .overflow_y_scroll()
                .px(px(8.))
                .children(lines)
                .into_any_element()
        } else if matches!(self.dirs.get(""), Some(Dir::Failed)) {
            // The folder itself could not be read: its line and Try again.
            div()
                .p(px(12.))
                .flex()
                .flex_row()
                .items_center()
                .gap(px(4.))
                .child(icon(Icon::TriangleAlert, 14., t.danger))
                .child(base_note(
                    text(locale, Key::FilesReadFailed),
                    t.text_tertiary,
                ))
                .child(self.try_again("files-retry-root", String::new(), &t, cx))
                .into_any_element()
        } else if matches!(self.dirs.get(""), Some(Dir::Loading))
            && self
                .loading_since
                .get("")
                .is_some_and(|at| at.elapsed() >= LOADING_SHOWN)
        {
            empty_line(text(locale, Key::FilesLoading), &t).into_any_element()
        } else {
            let count = self.rows.len();
            uniform_list(
                "files-tree",
                count,
                cx.processor(|view, range: std::ops::Range<usize>, _, cx| {
                    let t = cx.global::<Tokens>().clone();
                    let rows: Vec<TreeRow> = view.rows[range.clone()].to_vec();
                    range
                        .zip(rows.iter())
                        .map(|(i, row)| view.row_element(i, row, &t, cx))
                        .collect::<Vec<_>>()
                }),
            )
            .track_scroll(&self.scroll)
            .flex_1()
            .min_h_0()
            .px(px(8.))
            .into_any_element()
        };
        root.child(body)
            .children(self.menu_element(&t, cx))
            .children(self.chooser_element(&t, cx))
            .into_any_element()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A folder that cannot be read is a failure row, which offers Try
    /// again, and never an empty folder (components.md 5, Page states).
    #[test]
    fn a_folder_that_cannot_be_read_fails_and_is_not_empty() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("src")).unwrap();
        assert!(matches!(read_dir(dir.path(), "gone", false), Dir::Failed));
        let mut dirs = HashMap::new();
        dirs.insert(String::new(), read_dir(dir.path(), "", false));
        dirs.insert("src".to_string(), Dir::Failed);
        let expanded = std::collections::BTreeSet::from(["src".to_string()]);
        let rows = repo_ui::visible_rows(&dirs, &expanded);
        assert_eq!(rows.last().map(|r| &r.kind), Some(&RowKind::Failed));
        assert_eq!(rows.last().map(|r| r.rel.as_str()), Some("src/"));
    }
}
