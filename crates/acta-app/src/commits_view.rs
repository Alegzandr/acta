//! The Commits view (docs/design/components-repo.md 5.R.5 and 5.R.6): the
//! history of the folder the followed page shows, with its graph, ref
//! chips, the Uncommitted changes row, the branch, text and path filters,
//! paging, and the details of the commit under the cursor. Read-only.

use std::cell::Cell;
use std::collections::HashMap;
use std::ops::Range;
use std::path::PathBuf;
use std::rc::Rc;
use std::time::{Duration, Instant};

use acta_core::model::{FolderId, Owner};
use acta_core::repo::{
    ChangedFile, Commit, CommitDetails, GitError, LaneBuilder, Line, LogQuery, Ref, RefKind,
    RefsSnapshot, Repo, Row, Selection,
};
use acta_ui::component::input::{Input, InputEvent, InputState};
use gpui::prelude::FluentBuilder as _;
use gpui::{
    AnyElement, App, AppContext as _, BorderStyle, Bounds, ClipboardItem, Context, Entity,
    EventEmitter, FocusHandle, Focusable, Hsla, InteractiveElement, IntoElement, KeyDownEvent,
    MouseButton, ParentElement, PathBuilder, Pixels, Point, Render, ScrollStrategy, SharedString,
    StatefulInteractiveElement, Styled, Task, UniformListScrollHandle, Window, anchored, canvas,
    deferred, div, point, quad, size, uniform_list,
};

use crate::file_menu::Mention;
use crate::file_viewer::DiffRef;
use crate::files_view::{chooser_button, chooser_panel, empty_line, nothing_to_show};
use crate::i18n::{Arg, Key, text, tr};
use crate::icons::{Icon, icon};
use crate::repo_ui::{self, PageFolders, Shown};
use crate::settings;
use crate::theme::{RADIUS_SM, RADIUS_XS, Tokens};
use crate::type_scale;
use crate::ui;
use crate::zoom::px;

pub enum CommitsEvent {
    /// A changed file of a commit (or of the working tree): its diff.
    OpenDiff(DiffRef),
    /// "Mention in Claude Code" (5.R.8).
    Mention(Mention),
}

/// The details pane's handle being dragged.
struct DetailsDrag;

/// The details pane's width in a view `view` wide: 40%, or the width the
/// user gave it, within its limits (5.R.5, Layout).
fn details_width(view: f32, saved: Option<u16>) -> f32 {
    saved
        .map_or(view * 0.4, f32::from)
        .clamp(DETAILS_MIN, DETAILS_MAX)
}

const DETAILS_MIN: f32 = 300.;
const DETAILS_MAX: f32 = 520.;

/// What the row menu does (5.R.5, The cursor).
#[derive(Clone, PartialEq, Eq)]
enum RowAct {
    CopyHash,
    CopySubject,
    Mention,
    OnlyBranch(String),
}

/// The row menu: its commit, where, and the item under the keyboard.
struct RowMenu {
    id: String,
    subject: String,
    /// The first branch on the commit, to show alone.
    branch: Option<String>,
    place: Point<Pixels>,
    at: Option<usize>,
}

impl RowMenu {
    fn acts(&self) -> Vec<(RowAct, Key)> {
        let mut acts = vec![
            (RowAct::CopyHash, Key::CommitsCopyHash),
            (RowAct::CopySubject, Key::CommitsCopySubject),
            (RowAct::Mention, Key::FilesMention),
        ];
        if let Some(branch) = &self.branch {
            acts.push((RowAct::OnlyBranch(branch.clone()), Key::CommitsOnlyBranch));
        }
        acts
    }
}

const ROW: f32 = 28.;
/// Lanes are 12 apart, the first centred 10 from the left; at most 12.
const LANE: f32 = 12.;
const MAX_LANES: u16 = 12;
/// How often the refs are compared while the view is drawn.
const REFS: Duration = Duration::from_secs(5);
/// Wide layout from this width (5.R.5, Layout).
const WIDE: f32 = 720.;

enum Load<T> {
    Loading,
    Ready(T),
    Failed(String),
}

/// The details pane's subject: a commit, or the working tree's changes.
#[derive(Clone, Debug, PartialEq, Eq)]
enum Pick {
    Uncommitted,
    Commit(String),
}

enum ListState {
    Idle,
    NotRepo,
    Failed(GitError),
}

pub struct CommitsView {
    page: Option<PageFolders>,
    choices: HashMap<Owner, FolderId>,
    shown: Shown,
    root: Option<PathBuf>,
    repo: Option<Repo>,
    query: LogQuery,
    commits: Vec<Commit>,
    rows: Vec<Row>,
    builder: LaneBuilder,
    more: bool,
    capped: bool,
    loading: bool,
    /// When the list started loading from the top: its loading line shows
    /// after 400 ms (interaction.md 6.3).
    loading_since: Instant,
    /// The last "load more" failed: its line and Try again end the list.
    more_failed: bool,
    state: ListState,
    refs: Option<RefsSnapshot>,
    uncommitted: usize,
    cursor: Option<Pick>,
    /// Details by (repository folder, commit id): a read for a folder
    /// left meanwhile never shows under another.
    details: HashMap<(PathBuf, String), Load<CommitDetails>>,
    changes: Load<Vec<ChangedFile>>,
    /// Narrow layout: the details replace the list.
    narrow_details: bool,
    search: Entity<InputState>,
    branch_menu: Option<Point<Pixels>>,
    row_menu: Option<RowMenu>,
    chooser: Option<Point<Pixels>>,
    width: Rc<Cell<f32>>,
    scroll: UniformListScrollHandle,
    focus: FocusHandle,
    drawn_at: Option<Instant>,
    /// Bumped by each new read: a late page of an old read is dropped.
    generation: u64,
    _search_wait: Task<()>,
    _ticker: Task<()>,
}

impl EventEmitter<CommitsEvent> for CommitsView {}

impl Focusable for CommitsView {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

impl CommitsView {
    pub fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let locale = settings::locale(cx);
        let search = cx.new(|cx| {
            InputState::new(window, cx).placeholder(text(locale, Key::CommitsFilterPlaceholder))
        });
        cx.subscribe_in(&search, window, |view, _, event: &InputEvent, _, cx| {
            if matches!(event, InputEvent::Change) {
                // After 250 ms of quiet (5.R.5, Search field).
                view._search_wait = cx.spawn(async move |this, cx| {
                    cx.background_executor()
                        .timer(Duration::from_millis(250))
                        .await;
                    let _ = this.update(cx, |view, cx| view.text_changed(cx));
                });
            }
        })
        .detach();
        let ticker = cx.spawn(async move |this, cx| {
            loop {
                cx.background_executor().timer(REFS).await;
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
            repo: None,
            query: LogQuery::default(),
            commits: Vec::new(),
            rows: Vec::new(),
            builder: LaneBuilder::default(),
            more: false,
            capped: false,
            loading: false,
            loading_since: Instant::now(),
            more_failed: false,
            state: ListState::Idle,
            refs: None,
            uncommitted: 0,
            cursor: None,
            details: HashMap::new(),
            changes: Load::Loading,
            narrow_details: false,
            search,
            branch_menu: None,
            row_menu: None,
            chooser: None,
            width: Rc::new(Cell::new(0.)),
            scroll: UniformListScrollHandle::new(),
            focus: cx.focus_handle(),
            drawn_at: None,
            generation: 0,
            _search_wait: Task::ready(()),
            _ticker: ticker,
        }
    }

    pub fn set_page(&mut self, page: Option<PageFolders>, cx: &mut Context<Self>) {
        if self.page == page {
            return;
        }
        self.page = page;
        self.update_shown(cx);
    }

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
            self.open_repo(cx);
        }
        cx.notify();
    }

    /// Show the history of `rel` (a path of the folder shown): "Show file
    /// history", "Show folder history".
    pub fn show_history(&mut self, folder: PathBuf, rel: String, cx: &mut Context<Self>) {
        if self.root.as_ref() != Some(&folder) {
            // The folder of another page or view: show it here.
            if let Some(page) = &self.page
                && let Some(f) = page.folders.iter().find(|f| f.path == folder)
            {
                let id = f.id;
                self.choose(id, cx);
            }
        }
        let prefix = self
            .repo
            .as_ref()
            .map(|r| r.prefix().trim_end_matches('/').to_string())
            .unwrap_or_default();
        let path = if prefix.is_empty() {
            rel
        } else {
            format!("{prefix}/{rel}")
        };
        self.query.path = Some(path);
        self.reload(cx);
    }

    fn open_repo(&mut self, cx: &mut Context<Self>) {
        self.repo = None;
        self.commits.clear();
        self.rows.clear();
        self.details.clear();
        self.cursor = None;
        self.query = LogQuery::default();
        self.state = ListState::Idle;
        let Some(root) = self.root.clone() else {
            return;
        };
        let task = cx.background_executor().spawn({
            let root = root.clone();
            async move { Repo::open(&root) }
        });
        cx.spawn(async move |this, cx| {
            let repo = task.await;
            let _ = this.update(cx, |view, cx| {
                // Another folder was chosen meanwhile: this one is dropped.
                if view.root.as_ref() != Some(&root) {
                    return;
                }
                match repo {
                    Ok(repo) => {
                        // A subfolder of its repository: its own history
                        // first (5.R.5, Path chip).
                        let prefix = repo.prefix().trim_end_matches('/').to_string();
                        if !prefix.is_empty() {
                            view.query.path = Some(prefix);
                        }
                        view.repo = Some(repo);
                        view.reload(cx);
                    }
                    Err(GitError::NoGit) => view.state = ListState::Failed(GitError::NoGit),
                    Err(_) => view.state = ListState::NotRepo,
                }
                cx.notify();
            });
        })
        .detach();
    }

    /// The list again from the top: the query changed, or the refs did.
    fn reload(&mut self, cx: &mut Context<Self>) {
        let Some(repo) = self.repo.clone() else {
            return;
        };
        self.generation += 1;
        let generation = self.generation;
        self.loading = true;
        self.loading_since = Instant::now();
        self.more_failed = false;
        self.state = ListState::Idle;
        // A redraw when a slow list's loading line is due.
        cx.spawn(async move |this, cx| {
            cx.background_executor()
                .timer(crate::page_state::OPENING_DELAY)
                .await;
            let _ = this.update(cx, |_, cx| cx.notify());
        })
        .detach();
        let query = self.query.clone();
        let task = cx.background_executor().spawn(async move {
            let refs = repo.refs().ok();
            let shallow = repo.shallow_boundary();
            let found = match query.text.as_deref() {
                Some(q) if (4..=40).contains(&q.len()) => repo.find_commit(q).ok().flatten(),
                _ => None,
            };
            let page = repo.log_page(&query, 0);
            let status = repo.status().ok();
            (refs, shallow, found, page, status)
        });
        cx.spawn(async move |this, cx| {
            let (refs, shallow, found, page, status) = task.await;
            let _ = this.update(cx, |view, cx| {
                if view.generation != generation {
                    return;
                }
                view.loading = false;
                let head = refs.as_ref().and_then(|r| r.head.clone());
                view.builder = LaneBuilder::new(head, shallow);
                view.refs = refs;
                view.uncommitted = status.map_or(0, |s| s.changed());
                view.commits.clear();
                view.rows.clear();
                match page {
                    Ok(page) => {
                        let mut commits = page.commits;
                        if let Some(found) = found {
                            commits.retain(|c| c.id != found.id);
                            commits.insert(0, found);
                        }
                        view.more = page.more;
                        view.capped = page.capped;
                        view.append(commits);
                    }
                    Err(e) => view.state = ListState::Failed(e),
                }
                view.keep_cursor();
                cx.notify();
            });
        })
        .detach();
    }

    fn append(&mut self, commits: Vec<Commit>) {
        for c in &commits {
            self.rows.push(self.builder.push(&c.id, &c.parents));
        }
        self.commits.extend(commits);
    }

    /// The next page, when the list comes within 200 rows of its end.
    fn load_more(&mut self, cx: &mut Context<Self>) {
        if self.loading || !self.more {
            return;
        }
        let Some(repo) = self.repo.clone() else {
            return;
        };
        self.loading = true;
        let generation = self.generation;
        let (query, skip) = (self.query.clone(), self.commits.len());
        let task = cx
            .background_executor()
            .spawn(async move { repo.log_page(&query, skip) });
        cx.spawn(async move |this, cx| {
            let page = task.await;
            let _ = this.update(cx, |view, cx| {
                if view.generation != generation {
                    return;
                }
                view.loading = false;
                match page {
                    Ok(page) => {
                        view.more = page.more;
                        view.capped = page.capped;
                        view.append(page.commits);
                    }
                    // Said at the end of the list, with Try again
                    // (components.md 5, Page states).
                    Err(_) => {
                        view.more = false;
                        view.more_failed = true;
                    }
                }
                cx.notify();
            });
        })
        .detach();
    }

    /// The cursor stays on its commit while it exists, else goes to HEAD's.
    fn keep_cursor(&mut self) {
        let exists = match &self.cursor {
            Some(Pick::Commit(id)) => self.commits.iter().any(|c| &c.id == id),
            Some(Pick::Uncommitted) => self.show_uncommitted(),
            None => false,
        };
        if !exists {
            self.cursor = self
                .commits
                .iter()
                .find(|c| c.head)
                .or_else(|| self.commits.first())
                .map(|c| Pick::Commit(c.id.clone()));
        }
    }

    /// Every 5 s while drawn: the refs; a change reads the list again.
    fn tick(&mut self, cx: &mut Context<Self>) {
        let drawn = self
            .drawn_at
            .is_some_and(|at| at.elapsed() < REFS + Duration::from_secs(1));
        let Some(repo) = self.repo.clone().filter(|_| drawn && !self.loading) else {
            return;
        };
        let known = self.refs.clone();
        let known_changes = self.uncommitted;
        let task = cx
            .background_executor()
            .spawn(async move { (repo.refs().ok(), repo.status().ok().map(|s| s.changed())) });
        cx.spawn(async move |this, cx| {
            let (refs, changed) = task.await;
            let _ = this.update(cx, |view, cx| {
                if refs.is_some() && refs != known {
                    view.details.clear();
                    view.reload(cx);
                } else if let Some(n) = changed
                    && n != known_changes
                {
                    view.uncommitted = n;
                    view.changes = Load::Loading;
                    cx.notify();
                }
            });
        })
        .detach();
    }

    fn text_changed(&mut self, cx: &mut Context<Self>) {
        let q = self.search.read(cx).value().trim().to_string();
        let text = (!q.is_empty()).then_some(q);
        if text != self.query.text {
            self.query.text = text;
            self.reload(cx);
        }
    }

    fn set_selection(&mut self, selection: Selection, cx: &mut Context<Self>) {
        self.branch_menu = None;
        if selection != self.query.selection {
            self.query.selection = selection;
            self.reload(cx);
        }
        cx.notify();
    }

    fn clear_path(&mut self, cx: &mut Context<Self>) {
        self.query.path = None;
        self.reload(cx);
    }

    fn clear_filters(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.query = LogQuery::default();
        self.search
            .update(cx, |s, cx| s.set_value(String::new(), window, cx));
        self.reload(cx);
    }

    /// The Uncommitted changes row (5.R.5): changes, and no text filter or
    /// branch filter leaving HEAD out.
    fn show_uncommitted(&self) -> bool {
        self.uncommitted > 0
            && self.query.text.is_none()
            && !matches!(self.query.selection, Selection::Ref(_))
    }

    fn offset(&self) -> usize {
        usize::from(self.show_uncommitted())
    }

    fn count(&self) -> usize {
        self.offset() + self.commits.len() + usize::from(self.capped || self.more_failed)
    }

    /// Try again after "load more" failed.
    fn retry_more(&mut self, cx: &mut Context<Self>) {
        self.more_failed = false;
        self.more = true;
        self.load_more(cx);
        cx.notify();
    }

    fn pick_at(&self, i: usize) -> Option<Pick> {
        if self.show_uncommitted() && i == 0 {
            return Some(Pick::Uncommitted);
        }
        self.commits
            .get(i - self.offset())
            .map(|c| Pick::Commit(c.id.clone()))
    }

    fn cursor_index(&self) -> Option<usize> {
        match self.cursor.as_ref()? {
            Pick::Uncommitted => self.show_uncommitted().then_some(0),
            Pick::Commit(id) => self
                .commits
                .iter()
                .position(|c| &c.id == id)
                .map(|i| i + self.offset()),
        }
    }

    fn select(&mut self, i: usize, cx: &mut Context<Self>) {
        if let Some(pick) = self.pick_at(i) {
            self.cursor = Some(pick);
            self.scroll.scroll_to_item(i, ScrollStrategy::Nearest);
            cx.notify();
        }
    }

    /// Debug builds, for captures: the `i`th row selected, and with
    /// `diff` its first file's diff opened once the details are read.
    #[cfg(debug_assertions)]
    pub fn dev_select(&mut self, i: usize, diff: bool, cx: &mut Context<Self>) {
        self.select(i, cx);
        self.want_details(cx);
        if !diff {
            return;
        }
        cx.spawn(async move |this, cx| {
            for _ in 0..50 {
                cx.background_executor()
                    .timer(std::time::Duration::from_millis(100))
                    .await;
                let done = this
                    .update(cx, |view, cx| {
                        let Some(Pick::Commit(id)) = view.cursor.clone() else {
                            return true;
                        };
                        let Some(Load::Ready(d)) = view.details.get(&view.details_key(&id)) else {
                            return false;
                        };
                        if let Some(file) = d.files.iter().find(|f| !f.is_dir).cloned() {
                            view.open_diff(Some(id), file, cx);
                        }
                        true
                    })
                    .unwrap_or(true);
                if done {
                    break;
                }
            }
        })
        .detach();
    }

    /// The key of a commit's details in the folder shown.
    fn details_key(&self, id: &str) -> (PathBuf, String) {
        (self.root.clone().unwrap_or_default(), id.to_string())
    }

    /// The details of the commit under the cursor, read once.
    fn want_details(&mut self, cx: &mut Context<Self>) {
        let Some(repo) = self.repo.clone() else {
            return;
        };
        match self.cursor.clone() {
            Some(Pick::Commit(id)) if !self.details.contains_key(&self.details_key(&id)) => {
                let key = self.details_key(&id);
                self.details.insert(key.clone(), Load::Loading);
                let task = cx.background_executor().spawn({
                    let id = id.clone();
                    async move { repo.commit_details(&id) }
                });
                cx.spawn(async move |this, cx| {
                    let details = task.await;
                    let _ = this.update(cx, |view, cx| {
                        view.details.insert(
                            key,
                            match details {
                                Ok(d) => Load::Ready(d),
                                Err(e) => Load::Failed(e.to_string()),
                            },
                        );
                        cx.notify();
                    });
                })
                .detach();
            }
            Some(Pick::Uncommitted) if matches!(self.changes, Load::Loading) => {
                self.changes = Load::Failed(String::new());
                let root = self.root.clone();
                let task = cx
                    .background_executor()
                    .spawn(async move { repo.uncommitted_files() });
                cx.spawn(async move |this, cx| {
                    let files = task.await;
                    let _ = this.update(cx, |view, cx| {
                        if view.root != root {
                            return;
                        }
                        view.changes = match files {
                            Ok(f) => Load::Ready(f),
                            Err(e) => Load::Failed(e.to_string()),
                        };
                        cx.notify();
                    });
                })
                .detach();
            }
            _ => {}
        }
    }

    fn open_diff(&mut self, commit: Option<String>, file: ChangedFile, cx: &mut Context<Self>) {
        let Shown::Folder(f) = &self.shown else {
            return;
        };
        if file.is_dir {
            return;
        }
        cx.emit(CommitsEvent::OpenDiff(DiffRef {
            folder: f.path.clone(),
            folder_name: f.name.clone(),
            commit,
            file,
        }));
    }

    /// The folders of the page followed ("Show commits of folder...").
    pub fn page(&self) -> Option<&PageFolders> {
        self.page.as_ref()
    }

    /// The commit under the cursor.
    pub fn commit(&self) -> Option<&str> {
        match self.cursor.as_ref()? {
            Pick::Commit(id) => Some(id),
            Pick::Uncommitted => None,
        }
    }

    // ---- the row menu ----

    fn open_row_menu(&mut self, i: usize, place: Point<Pixels>, cx: &mut Context<Self>) {
        let Some(commit) = i
            .checked_sub(self.offset())
            .and_then(|i| self.commits.get(i))
        else {
            return;
        };
        self.row_menu = Some(RowMenu {
            id: commit.id.clone(),
            subject: commit.subject.clone(),
            branch: commit
                .refs
                .iter()
                .find(|r| matches!(r.kind, RefKind::Local | RefKind::Remote))
                .map(Ref::full),
            place,
            at: None,
        });
        cx.notify();
    }

    fn row_menu_key(&mut self, key: &str, cx: &mut Context<Self>) {
        let Some(menu) = &mut self.row_menu else {
            return;
        };
        let acts = menu.acts();
        let last = acts.len() - 1;
        match key {
            "down" => menu.at = Some(menu.at.map_or(0, |i| if i == last { 0 } else { i + 1 })),
            "up" => menu.at = Some(menu.at.map_or(last, |i| if i == 0 { last } else { i - 1 })),
            "enter" | "space" => {
                if let Some(i) = menu.at {
                    self.run_row_menu(acts[i].0.clone(), cx);
                }
            }
            "escape" => self.row_menu = None,
            _ => {}
        }
        cx.notify();
    }

    fn run_row_menu(&mut self, act: RowAct, cx: &mut Context<Self>) {
        let Some(menu) = self.row_menu.take() else {
            return;
        };
        match act {
            RowAct::CopyHash => cx.write_to_clipboard(ClipboardItem::new_string(menu.id)),
            RowAct::CopySubject => cx.write_to_clipboard(ClipboardItem::new_string(menu.subject)),
            RowAct::Mention => cx.emit(CommitsEvent::Mention(Mention::Commit(menu.id))),
            RowAct::OnlyBranch(full) => self.set_selection(Selection::Ref(full), cx),
        }
    }

    fn row_menu_element(&self, t: &Tokens, cx: &mut Context<Self>) -> Option<AnyElement> {
        let menu = self.row_menu.as_ref()?;
        let locale = settings::locale(cx);
        let mut panel = crate::menu::panel("commits-row-menu", t).on_mouse_down_out(cx.listener(
            |view, _, _, cx| {
                view.row_menu = None;
                cx.notify();
            },
        ));
        for (i, (act, key)) in menu.acts().into_iter().enumerate() {
            panel = panel.child(
                crate::menu::item(
                    ("commits-row-menu", i),
                    None,
                    text(locale, key),
                    None,
                    menu.at == Some(i),
                    t,
                )
                .on_click(cx.listener(move |view, _, _, cx| {
                    view.run_row_menu(act.clone(), cx);
                    cx.notify();
                })),
            );
        }
        Some(
            deferred(
                anchored()
                    .position(menu.place)
                    .snap_to_window_with_margin(px(8.))
                    .child(crate::fade::fade_in("commits-row-menu-fade", panel)),
            )
            .with_priority(1)
            .into_any_element(),
        )
    }

    // ---- the details pane's handle ----

    /// The handle dragged to `x` (window coordinates), live.
    fn resize_details(&mut self, right: Pixels, x: Pixels, cx: &mut Context<Self>) {
        let wanted = crate::zoom::eff(right - x)
            .clamp(DETAILS_MIN, DETAILS_MAX)
            .round() as u16;
        if settings::current(cx).commits_details != Some(wanted) {
            settings::change(cx, |prefs| prefs.commits_details = Some(wanted));
            cx.notify();
        }
    }

    /// The handle of components.md 5: a 1px line, its hit area over it and
    /// the list before it, `accent` under the pointer; a double click
    /// gives the pane its 40% back.
    fn details_handle(&self, t: &Tokens, cx: &mut Context<Self>) -> AnyElement {
        let accent = t.accent;
        let hit = crate::layout_frame::HANDLE_HIT;
        div()
            .relative()
            .flex_none()
            .w(px(1.))
            .h_full()
            .bg(t.border_subtle)
            .child(
                div()
                    .id("commits-details-handle")
                    .group("commits-details-handle")
                    .absolute()
                    .top_0()
                    .bottom_0()
                    .left(px(1. - hit))
                    .w(px(hit))
                    .cursor(gpui::CursorStyle::ResizeLeftRight)
                    .on_drag(DetailsDrag, |_, _, _, cx| cx.new(|_| gpui::EmptyView))
                    .on_click(cx.listener(|_, event: &gpui::ClickEvent, _, cx| {
                        if event.click_count() >= 2 {
                            settings::change(cx, |prefs| prefs.commits_details = None);
                            cx.notify();
                        }
                    }))
                    .child(
                        div()
                            .absolute()
                            .top_0()
                            .bottom_0()
                            .right_0()
                            .w(px(2.))
                            .when(cx.has_active_drag(), |this| this.bg(accent))
                            .group_hover("commits-details-handle", move |s| s.bg(accent)),
                    ),
            )
            .into_any_element()
    }

    fn on_key(&mut self, event: &KeyDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        let ks = &event.keystroke;
        let m = &ks.modifiers;
        if self.row_menu.is_some() {
            self.row_menu_key(&ks.key, cx);
            cx.stop_propagation();
            return;
        }
        let plain = !m.control && !m.alt && !m.platform && !m.shift;
        let count = self.offset() + self.commits.len();
        let at = self.cursor_index();
        let last = count.saturating_sub(1);
        match ks.key.as_str() {
            "down" | "j" if plain => self.select(at.map_or(0, |i| (i + 1).min(last)), cx),
            "up" | "k" if plain => self.select(at.map_or(0, |i| i.saturating_sub(1)), cx),
            "home" if plain => self.select(0, cx),
            "end" if plain => self.select(last, cx),
            "pagedown" if plain => self.select(at.map_or(0, |i| (i + 12).min(last)), cx),
            "pageup" if plain => self.select(at.map_or(0, |i| i.saturating_sub(12)), cx),
            "enter" if plain && self.width.get() < WIDE => {
                self.narrow_details = true;
                cx.notify();
            }
            "escape" | "backspace" if self.narrow_details => {
                self.narrow_details = false;
                cx.notify();
            }
            "enter" if m.shift && !m.control && !m.alt && !m.platform => {
                if let Some(id) = self.commit() {
                    let id = id.to_owned();
                    cx.emit(CommitsEvent::Mention(Mention::Commit(id)));
                }
            }
            "f10" | "menu" if (m.shift && ks.key == "f10") || (plain && ks.key == "menu") => {
                if let Some(i) = at {
                    let handle = self.scroll.0.borrow().base_handle.clone();
                    let (bounds, offset) = (handle.bounds(), handle.offset());
                    let place = gpui::point(
                        bounds.left() + px(24.),
                        bounds.top() + offset.y + px(ROW * (i + 1) as f32),
                    );
                    self.open_row_menu(i, place, cx);
                }
            }
            "/" | "f" if plain || (ks.key == "f" && (m.control || m.platform)) => {
                self.search.update(cx, |s, cx| s.focus(window, cx));
            }
            "c" if (m.control || m.platform) && !m.shift => {
                if let Some(Pick::Commit(id)) = &self.cursor {
                    cx.write_to_clipboard(ClipboardItem::new_string(id.clone()));
                }
            }
            _ => return,
        }
        cx.stop_propagation();
    }

    pub fn header_context(&self, entity: Entity<Self>, cx: &App) -> Option<AnyElement> {
        chooser_button(
            "commits-chooser",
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

    fn filter_row(&self, t: &Tokens, cx: &mut Context<Self>) -> AnyElement {
        let locale = settings::locale(cx);
        let branch_label = match &self.query.selection {
            Selection::All => text(locale, Key::CommitsAllBranches),
            Selection::Head => match self.refs.as_ref().and_then(|r| r.branch.clone()) {
                Some(b) => tr(
                    locale,
                    Key::CommitsCurrentBranch,
                    &[("branch", Arg::Text(&b))],
                ),
                None => text(locale, Key::CommitsCurrentCommit),
            },
            Selection::Ref(full) => full
                .strip_prefix("refs/heads/")
                .or_else(|| full.strip_prefix("refs/remotes/"))
                .or_else(|| full.strip_prefix("refs/tags/"))
                .unwrap_or(full)
                .to_string(),
        };
        let hover = t.fill_hover;
        let chooser = div()
            .id("commits-branch")
            .flex()
            .flex_row()
            .items_center()
            .gap(px(4.))
            .h(px(24.))
            .px(px(4.))
            .flex_none()
            .rounded(px(RADIUS_SM))
            .hover(move |s| s.bg(hover))
            .child(icon(Icon::GitBranch, 14., t.text_secondary))
            .child(
                type_scale::UI
                    .el()
                    .text_color(t.text_primary)
                    .child(branch_label),
            )
            .child(icon(Icon::ChevronDown, 12., t.text_tertiary))
            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .on_click(cx.listener(|view, event: &gpui::ClickEvent, _, cx| {
                view.branch_menu = Some(event.position());
                cx.notify();
            }));
        let search = div()
            .flex_1()
            .min_w(px(160.))
            .h(px(24.))
            .px(px(8.))
            .flex()
            .items_center()
            .rounded(px(RADIUS_SM))
            .bg(t.bg_raised)
            .border(px(1.))
            .border_color(t.border_strong)
            .relative()
            .child(ui::typing_ring(
                self.search.read(cx).focus_handle(cx),
                RADIUS_SM,
                false,
                t,
            ))
            .on_key_down(cx.listener(|view, event: &KeyDownEvent, window, cx| {
                if event.keystroke.key == "escape" {
                    if view.search.read(cx).value().is_empty() {
                        window.focus(&view.focus, cx);
                    } else {
                        view.search
                            .update(cx, |s, cx| s.set_value(String::new(), window, cx));
                    }
                    cx.stop_propagation();
                }
            }))
            .child(
                Input::new(&self.search)
                    .appearance(false)
                    .px(px(0.))
                    .text_size(px(type_scale::UI.size())),
            );
        let chip = self.query.path.clone().map(|path| {
            let code = type_scale::CODE_SMALL;
            div()
                .id("commits-path")
                .flex()
                .flex_row()
                .items_center()
                .gap(px(4.))
                .h(px(24.))
                .pl(px(8.))
                .pr(px(4.))
                .flex_none()
                .max_w(px(280.))
                .rounded(px(RADIUS_SM))
                .border(px(1.))
                .border_color(t.border_default)
                .child(icon(Icon::File, 14., t.text_tertiary))
                .child(
                    div()
                        .min_w_0()
                        .truncate()
                        .font_family(code.family())
                        .text_size(px(code.size))
                        .text_color(t.text_secondary)
                        .child(path.clone()),
                )
                .child(
                    ui::ghost_icon_button(
                        "commits-clear-path",
                        Icon::X,
                        20.,
                        false,
                        false,
                        true,
                        t,
                    )
                    .tooltip(ui::tip(text(locale, Key::CommitsClearPath)))
                    .on_click(cx.listener(|view, _, _, cx| view.clear_path(cx))),
                )
                .tooltip(ui::tip(tr(
                    locale,
                    Key::CommitsPathTip,
                    &[("path", Arg::Text(&path))],
                )))
        });
        div()
            .flex_none()
            .h(px(32.))
            .px(px(8.))
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .border_b_1()
            .border_color(t.border_subtle)
            .child(chooser)
            .child(search)
            .children(chip)
            .into_any_element()
    }

    fn row_element(
        &self,
        i: usize,
        graph_lanes: u16,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let locale = settings::locale(cx);
        let offset = self.offset();
        let selected = self.pick_at(i).is_some() && self.pick_at(i) == self.cursor;
        let (sel, hover) = (t.fill_selected, t.fill_hover);
        let width = self.width.get();
        let base = div()
            .id(("commit-row", i))
            .w_full()
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .h(px(ROW))
            .pr(px(8.))
            .rounded(px(RADIUS_SM))
            .when(selected, |this| this.bg(sel))
            .hover(move |s| s.bg(hover))
            .on_click(cx.listener(move |view, _, window, cx| {
                window.focus(&view.focus, cx);
                view.select(i, cx);
                if view.width.get() < WIDE {
                    view.narrow_details = true;
                }
            }))
            .on_mouse_down(
                gpui::MouseButton::Right,
                cx.listener(move |view, event: &gpui::MouseDownEvent, window, cx| {
                    window.focus(&view.focus, cx);
                    view.select(i, cx);
                    view.open_row_menu(i, event.position, cx);
                }),
            );
        let graph_w = 8. + LANE * f32::from(graph_lanes.min(MAX_LANES));
        let text_filter = self.query.text.is_some();
        let tertiary = if selected {
            t.text_secondary
        } else {
            t.text_tertiary
        };
        if self.show_uncommitted() && i == 0 {
            return base
                .when(!text_filter, |this| {
                    this.child(div().flex_none().w(px(graph_w)).h_full().relative().child(
                        div().absolute().left(px(10. - 6.)).top(px(8.)).child(icon(
                            Icon::CircleDashed,
                            12.,
                            t.text_tertiary,
                        )),
                    ))
                })
                .child(
                    type_scale::UI
                        .el()
                        .flex_1()
                        .min_w_0()
                        .truncate()
                        .text_color(t.text_secondary)
                        .child(text(locale, Key::CommitsUncommitted)),
                )
                .child(
                    type_scale::SMALL
                        .el()
                        .flex_none()
                        .font_features(type_scale::tabular())
                        .text_color(tertiary)
                        .child(self.uncommitted.to_string()),
                )
                .into_any_element();
        }
        let Some(commit) = self.commits.get(i - offset) else {
            if self.more_failed {
                return div()
                    .flex()
                    .flex_row()
                    .items_center()
                    .child(empty_line(text(locale, Key::CommitsMoreFailed), t))
                    .child(
                        ui::button(
                            "commits-more-retry",
                            text(locale, Key::CommonTryAgain),
                            ui::Variant::Ghost,
                            false,
                            t,
                        )
                        .on_click(cx.listener(|view, _, _, cx| view.retry_more(cx))),
                    )
                    .into_any_element();
            }
            // The capped row (5.R.5, Loading and paging).
            return empty_line(text(locale, Key::CommitsCapped), t).into_any_element();
        };
        let row = self.rows.get(i - offset).cloned().unwrap_or_default();
        let refs = self.ref_chips(commit, t);
        let date = crate::when::compact(locale, commit.time * 1000);
        let full_date = crate::when::datetime(locale, commit.time * 1000);
        let code = type_scale::CODE_SMALL;
        base.when(!text_filter, |this| {
            this.child(graph_cell(&row, graph_w, t))
        })
        .when(text_filter, |this| this.pl(px(8.)))
        .children(refs)
        .child(
            type_scale::UI
                .el()
                .flex_1()
                .min_w(px(80.))
                .truncate()
                .text_color(t.text_primary)
                .child(commit.subject.clone()),
        )
        .when(width >= 520., |this| {
            this.child(
                type_scale::SMALL
                    .el()
                    .flex_none()
                    .w(px(128.))
                    .truncate()
                    .text_color(tertiary)
                    .child(commit.author.clone()),
            )
        })
        .child(
            div()
                .id(("commit-date", i))
                .flex_none()
                .w(px(96.))
                .child(
                    type_scale::SMALL
                        .el()
                        .truncate()
                        .font_features(type_scale::tabular())
                        .text_color(tertiary)
                        .child(date),
                )
                .tooltip(ui::tip(full_date)),
        )
        .when(width >= 640., |this| {
            this.child(
                div()
                    .flex_none()
                    .w(px(64.))
                    .font_family(code.family())
                    .text_size(px(code.size))
                    .line_height(px(code.line))
                    .font_features(type_scale::tabular())
                    .text_color(tertiary)
                    .child(commit.short().to_string()),
            )
        })
        .into_any_element()
    }

    /// The ref chips of a commit (5.R.5, Refs): HEAD's branch first on
    /// `fill.selected`, a branch and its upstream at one commit as one chip.
    fn ref_chips(&self, commit: &Commit, t: &Tokens) -> Vec<AnyElement> {
        let refs = &commit.refs;
        if refs.is_empty() {
            return Vec::new();
        }
        let head_branch = self.refs.as_ref().and_then(|r| r.branch.clone());
        let upstream_of = |r: &Ref| -> Option<String> {
            let snapshot = self.refs.as_ref()?;
            let up = snapshot.upstream(&r.name)?.to_string();
            refs.iter()
                .any(|o| o.kind == RefKind::Remote && o.name == up)
                .then_some(up)
        };
        let mut folded: Vec<String> = Vec::new();
        let mut chips: Vec<(Ref, bool, bool)> = Vec::new();
        for r in refs {
            if r.kind == RefKind::Remote && folded.contains(&r.name) {
                continue;
            }
            let up = if r.kind == RefKind::Local {
                upstream_of(r)
            } else {
                None
            };
            if let Some(up) = &up {
                folded.push(up.clone());
            }
            let head =
                commit.head && r.kind == RefKind::Local && Some(&r.name) == head_branch.as_ref();
            chips.push((r.clone(), up.is_some(), head));
        }
        chips.retain(|(r, _, _)| !(r.kind == RefKind::Remote && folded.contains(&r.name)));
        chips.sort_by_key(|(_, _, head)| !head);
        let shown = chips.len().min(3);
        let mut out: Vec<AnyElement> = chips[..shown]
            .iter()
            .map(|(r, up, head)| {
                let glyph = match r.kind {
                    RefKind::Local => Icon::GitBranch,
                    RefKind::Remote => Icon::Cloud,
                    RefKind::Tag => Icon::Tag,
                };
                div()
                    .flex_none()
                    .flex()
                    .flex_row()
                    .items_center()
                    .gap(px(4.))
                    .h(px(20.))
                    .px(px(4.))
                    .max_w(px(160.))
                    .rounded(px(RADIUS_XS))
                    .border(px(1.))
                    .border_color(t.border_default)
                    .when(*head, |this| this.bg(t.fill_selected))
                    .child(icon(glyph, 12., t.text_tertiary))
                    .child(
                        type_scale::SMALL
                            .el()
                            .min_w_0()
                            .truncate()
                            .text_color(if *head {
                                t.text_primary
                            } else {
                                t.text_secondary
                            })
                            .child(r.name.clone()),
                    )
                    .when(*up, |this| {
                        this.child(icon(Icon::Cloud, 12., t.text_tertiary))
                    })
                    .into_any_element()
            })
            .collect();
        if chips.len() > shown {
            out.push(
                type_scale::SMALL
                    .el()
                    .flex_none()
                    .px(px(4.))
                    .text_color(t.text_tertiary)
                    .child(format!("+{}", chips.len() - shown))
                    .into_any_element(),
            );
        }
        out
    }

    fn details_pane(&mut self, t: &Tokens, cx: &mut Context<Self>) -> AnyElement {
        self.want_details(cx);
        let locale = settings::locale(cx);
        let pane = div()
            .id("commit-details")
            .size_full()
            .overflow_y_scroll()
            .p(px(12.))
            .flex()
            .flex_col();
        let loading = || empty_line(text(locale, Key::FilesLoading), t).into_any_element();
        let failed = |why: &str| {
            div()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(8.))
                .child(icon(Icon::TriangleAlert, 14., t.danger))
                .child(
                    type_scale::SMALL
                        .el()
                        .text_color(t.text_secondary)
                        .child(why.to_string()),
                )
                .into_any_element()
        };
        match self.cursor.clone() {
            None => pane.into_any_element(),
            Some(Pick::Uncommitted) => {
                let body = match &self.changes {
                    Load::Ready(files) => {
                        let files = files.clone();
                        let mut col = div().flex().flex_col().child(
                            type_scale::UI_STRONG
                                .el()
                                .text_color(t.text_primary)
                                .child(text(locale, Key::CommitsUncommitted)),
                        );
                        col = col.child(self.files_header(&files, None, t, cx));
                        for (i, f) in files.into_iter().enumerate() {
                            col = col.child(self.file_row(i, None, f, t, cx));
                        }
                        col.into_any_element()
                    }
                    Load::Failed(why) if !why.is_empty() => failed(why),
                    _ => loading(),
                };
                pane.child(body).into_any_element()
            }
            Some(Pick::Commit(id)) => {
                let body = match self.details.get(&self.details_key(&id)) {
                    Some(Load::Ready(d)) => {
                        let d = d.clone();
                        self.commit_body(d, t, cx)
                    }
                    Some(Load::Failed(why)) => failed(why),
                    _ => loading(),
                };
                pane.child(body).into_any_element()
            }
        }
    }

    fn commit_body(&self, d: CommitDetails, t: &Tokens, cx: &mut Context<Self>) -> AnyElement {
        let locale = settings::locale(cx);
        let code = type_scale::CODE_SMALL;
        let mut col = div().flex().flex_col().child(
            type_scale::UI_STRONG
                .el()
                .text_color(t.text_primary)
                .child(d.subject().to_string()),
        );
        if let Some(body) = d.body() {
            col = col.child(
                type_scale::UI
                    .el()
                    .mt(px(8.))
                    .text_color(t.text_primary)
                    .children(body.lines().map(|l| div().child(l.to_string()))),
            );
        }
        let date = crate::when::datetime(locale, d.time * 1000);
        col = col.child(
            div()
                .mt(px(12.))
                .flex()
                .flex_row()
                .child(
                    type_scale::SMALL
                        .el()
                        .text_color(t.text_secondary)
                        .child(d.author.clone()),
                )
                .child(
                    type_scale::SMALL
                        .el()
                        .text_color(t.text_tertiary)
                        .child(format!(" \u{b7} {date}")),
                ),
        );
        if d.committer != d.author {
            col = col.child(type_scale::SMALL.el().text_color(t.text_tertiary).child(tr(
                locale,
                Key::CommitsCommittedBy,
                &[("name", Arg::Text(&d.committer))],
            )));
        }
        let hash = d.id.clone();
        col = col.child(
            div()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(4.))
                .child(
                    div()
                        .font_family(code.family())
                        .text_size(px(code.size))
                        .line_height(px(code.line))
                        .text_color(t.text_tertiary)
                        .child(d.id.clone()),
                )
                .child(
                    ui::ghost_icon_button("commit-copy", Icon::Copy, 24., false, false, true, t)
                        .tooltip(ui::tip(text(locale, Key::CommitsCopyHash)))
                        .on_click(move |_, _, cx| {
                            cx.write_to_clipboard(ClipboardItem::new_string(hash.clone()))
                        }),
                ),
        );
        if !d.parents.is_empty() {
            let mut parents = div().flex().flex_row().gap(px(8.)).child(
                type_scale::SMALL
                    .el()
                    .text_color(t.text_tertiary)
                    .child(text(locale, Key::CommitsParents)),
            );
            for (i, p) in d.parents.iter().enumerate() {
                let target = p.clone();
                parents = parents.child(
                    div()
                        .id(("commit-parent", i))
                        .font_family(code.family())
                        .text_size(px(code.size))
                        .text_color(t.accent)
                        .cursor_pointer()
                        .child(p[..p.len().min(7)].to_string())
                        .on_click(cx.listener(move |view, _, _, cx| {
                            if let Some(at) = view.commits.iter().position(|c| c.id == target) {
                                let i = at + view.offset();
                                view.select(i, cx);
                            }
                        })),
                );
            }
            col = col.child(parents);
        }
        let commit = Some(d.id.clone());
        col = col.child(self.files_header(
            &d.files,
            (d.parents.len() > 1).then(|| d.parents[0].clone()),
            t,
            cx,
        ));
        for (i, f) in d.files.iter().cloned().enumerate() {
            col = col.child(self.file_row(i, commit.clone(), f, t, cx));
        }
        col.into_any_element()
    }

    fn files_header(
        &self,
        files: &[ChangedFile],
        merge_parent: Option<String>,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let locale = settings::locale(cx);
        let (added, removed) = files
            .iter()
            .filter_map(|f| f.stats)
            .fold((0, 0), |(a, r), (x, y)| (a + x, r + y));
        div()
            .mt(px(16.))
            .mb(px(4.))
            .flex()
            .flex_col()
            .child(
                div()
                    .flex()
                    .flex_row()
                    .items_center()
                    .gap(px(8.))
                    .child(
                        type_scale::LABEL
                            .el()
                            .text_color(t.text_secondary)
                            .child(tr(
                                locale,
                                Key::CommitsFilesChanged,
                                &[("n", Arg::Count(files.len() as u64))],
                            )),
                    )
                    .child(
                        type_scale::SMALL
                            .el()
                            .font_features(type_scale::tabular())
                            .text_color(t.text_tertiary)
                            .child(format!("+{added} \u{2212}{removed}")),
                    ),
            )
            .children(merge_parent.map(|p| {
                type_scale::SMALL.el().text_color(t.text_tertiary).child(tr(
                    locale,
                    Key::DiffFirstParent,
                    &[("hash", Arg::Text(&p[..p.len().min(7)]))],
                ))
            }))
            .into_any_element()
    }

    fn file_row(
        &self,
        i: usize,
        commit: Option<String>,
        f: ChangedFile,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let locale = settings::locale(cx);
        let (folder, name) = f.path.rsplit_once('/').unwrap_or(("", f.path.as_str()));
        let stats = match f.stats {
            Some((a, r)) => format!("+{a} \u{2212}{r}"),
            None if f.kind != acta_core::repo::ChangeKind::Added => {
                text(locale, Key::DiffBinaryShort)
            }
            None => String::new(),
        };
        let tip = match &f.from {
            Some(from) => tr(
                locale,
                Key::FilesStatusRenamed,
                &[("path", Arg::Text(from))],
            ),
            None => f.path.clone(),
        };
        let hover = t.fill_hover;
        let (name, folder) = (name.to_string(), folder.to_string());
        let letter = f.kind.letter().to_string();
        div()
            .id(("commit-file", i))
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .h(px(28.))
            .px(px(4.))
            .rounded(px(RADIUS_SM))
            .hover(move |s| s.bg(hover))
            .child(
                type_scale::SMALL
                    .el()
                    .flex_none()
                    .w(px(12.))
                    .text_color(t.text_tertiary)
                    .child(letter),
            )
            .child(
                type_scale::UI
                    .el()
                    .flex_none()
                    .max_w(px(220.))
                    .truncate()
                    .text_color(t.text_primary)
                    .child(name),
            )
            .child(
                type_scale::SMALL
                    .el()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .text_color(t.text_tertiary)
                    .child(folder),
            )
            .child(
                type_scale::SMALL
                    .el()
                    .flex_none()
                    .font_features(type_scale::tabular())
                    .text_color(t.text_tertiary)
                    .child(stats),
            )
            .tooltip(ui::tip(tip))
            .on_click(
                cx.listener(move |view, _, _, cx| view.open_diff(commit.clone(), f.clone(), cx)),
            )
            .into_any_element()
    }

    fn branch_menu_element(&self, t: &Tokens, cx: &mut Context<Self>) -> Option<AnyElement> {
        let at = self.branch_menu?;
        let locale = settings::locale(cx);
        let current = self.query.selection.clone();
        let check = |on: bool| on.then(|| crate::menu::check(t));
        let head = match self.refs.as_ref().and_then(|r| r.branch.clone()) {
            Some(b) => tr(
                locale,
                Key::CommitsCurrentBranch,
                &[("branch", Arg::Text(&b))],
            ),
            None => text(locale, Key::CommitsCurrentCommit),
        };
        let mut panel = crate::menu::panel("commits-branch-menu", t)
            .max_h(px(420.))
            .overflow_y_scroll()
            .on_mouse_down_out(cx.listener(|view, _, _, cx| {
                view.branch_menu = None;
                cx.notify();
            }))
            .child(
                crate::menu::item(
                    "cb-all",
                    None,
                    text(locale, Key::CommitsAllBranches),
                    check(current == Selection::All),
                    false,
                    t,
                )
                .on_click(cx.listener(|view, _, _, cx| view.set_selection(Selection::All, cx))),
            )
            .child(
                crate::menu::item(
                    "cb-head",
                    None,
                    head,
                    check(current == Selection::Head),
                    false,
                    t,
                )
                .on_click(cx.listener(|view, _, _, cx| view.set_selection(Selection::Head, cx))),
            );
        if let Some(refs) = &self.refs {
            for (kind, key) in [
                (RefKind::Local, Key::FoldersGitLocal),
                (RefKind::Remote, Key::FoldersGitRemote),
            ] {
                let branches: Vec<Ref> = refs.branches(kind).cloned().collect();
                if branches.is_empty() {
                    continue;
                }
                panel = panel.child(crate::menu::separator(t)).child(
                    type_scale::LABEL
                        .el()
                        .px(px(8.))
                        .py(px(4.))
                        .text_color(t.text_tertiary)
                        .child(text(locale, key)),
                );
                for (i, r) in branches.into_iter().enumerate() {
                    let full = r.full();
                    let on = current == Selection::Ref(full.clone());
                    let id = SharedString::from(format!("cb-{}-{i}", r.kind as u8));
                    panel = panel.child(
                        crate::menu::item(id, None, r.name.clone(), check(on), false, t).on_click(
                            cx.listener(move |view, _, _, cx| {
                                view.set_selection(Selection::Ref(full.clone()), cx)
                            }),
                        ),
                    );
                }
            }
        }
        Some(
            deferred(
                anchored()
                    .position(at)
                    .snap_to_window_with_margin(px(8.))
                    .child(crate::fade::fade_in("commits-menu-fade", panel)),
            )
            .with_priority(1)
            .into_any_element(),
        )
    }

    fn chooser_element(&self, t: &Tokens, cx: &mut Context<Self>) -> Option<AnyElement> {
        let at = self.chooser?;
        let page = self.page.as_ref()?;
        let shown = match &self.shown {
            Shown::Folder(f) => Some(f.id),
            _ => None,
        };
        let panel = chooser_panel(
            "commits-chooser-menu",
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
                    .child(crate::fade::fade_in("commits-chooser-fade", panel)),
            )
            .with_priority(1)
            .into_any_element(),
        )
    }

    fn state_line(&self, t: &Tokens, cx: &mut Context<Self>) -> Option<AnyElement> {
        let locale = settings::locale(cx);
        let folder = match &self.shown {
            Shown::Folder(f) => f.name.clone(),
            _ => String::new(),
        };
        let line = |s: String| empty_line(s, t).into_any_element();
        // A failure that can pass: its line, then Try again.
        let retry = |s: String, cx: &mut Context<Self>| {
            div()
                .flex()
                .flex_row()
                .items_center()
                .child(empty_line(s, t))
                .child(
                    ui::button(
                        "commits-retry",
                        text(locale, Key::CommonTryAgain),
                        ui::Variant::Ghost,
                        false,
                        t,
                    )
                    .on_click(cx.listener(|view, _, _, cx| view.reload(cx))),
                )
                .into_any_element()
        };
        match &self.state {
            ListState::NotRepo => Some(line(tr(
                locale,
                Key::CommitsNotRepo,
                &[("folder", Arg::Text(&folder))],
            ))),
            ListState::Failed(GitError::NoGit) => Some(line(text(locale, Key::FoldersGitErrNoGit))),
            ListState::Failed(GitError::TimedOut) => Some(retry(
                tr(
                    locale,
                    Key::CommitsTimedOut,
                    &[("seconds", Arg::Count(acta_core::repo::PAGE_LIMIT.as_secs()))],
                ),
                cx,
            )),
            ListState::Failed(e) => Some(retry(
                tr(
                    locale,
                    Key::CommitsFailed,
                    &[("message", Arg::Text(&e.to_string()))],
                ),
                cx,
            )),
            // "Loading..." only past 400 ms (interaction.md 6.3).
            ListState::Idle if self.loading && self.commits.is_empty() => {
                (self.loading_since.elapsed() >= crate::page_state::OPENING_DELAY)
                    .then(|| line(text(locale, Key::CommitsLoading)))
            }
            ListState::Idle
                if !self.loading && self.commits.is_empty() && !self.show_uncommitted() =>
            {
                let filtered = self.query != LogQuery::default();
                Some(if filtered {
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(8.))
                        .child(line(text(locale, Key::CommitsNoMatch)))
                        .child(
                            ui::button(
                                "commits-clear",
                                text(locale, Key::CommitsClearFilters),
                                ui::Variant::Ghost,
                                false,
                                t,
                            )
                            .on_click(
                                cx.listener(|view, _, window, cx| view.clear_filters(window, cx)),
                            ),
                        )
                        .into_any_element()
                } else {
                    line(text(locale, Key::CommitsEmpty))
                })
            }
            ListState::Idle => None,
        }
    }
}

/// The graph cell of a row (5.R.6): lines through, in and out, the node.
fn graph_cell(row: &Row, width: f32, t: &Tokens) -> AnyElement {
    let row = row.clone();
    let (lane_color, accent, surface) = (t.text_tertiary, t.accent, t.bg_base);
    canvas(
        |_, _, _| (),
        move |bounds: Bounds<Pixels>, _, window, _| {
            paint_row(&row, bounds, lane_color, accent, surface, window);
        },
    )
    .flex_none()
    .w(px(width))
    .h(px(ROW))
    .into_any_element()
}

fn lane_x(lane: u16) -> f32 {
    10. + LANE * f32::from(lane.min(MAX_LANES - 1))
}

fn paint_row(
    row: &Row,
    b: Bounds<Pixels>,
    lane: Hsla,
    accent: Hsla,
    surface: Hsla,
    window: &mut Window,
) {
    let factor = crate::zoom::factor();
    let at = |x: f32, y: f32| {
        point(
            b.origin.x + gpui::px(x * factor),
            b.origin.y + gpui::px(y * factor),
        )
    };
    let node = lane_x(row.lane);
    let mid = ROW / 2.;
    for seg in &row.lines {
        let mut path = PathBuilder::stroke(gpui::px(1.5 * factor));
        match seg.line {
            Line::Through(l) => {
                path.move_to(at(lane_x(l), 0.));
                path.line_to(at(lane_x(l), ROW));
            }
            Line::In(l) => {
                path.move_to(at(lane_x(l), 0.));
                path.line_to(at(node, mid));
            }
            Line::Out(l) => {
                path.move_to(at(node, mid));
                path.line_to(at(lane_x(l), ROW));
            }
        }
        if let Ok(path) = path.build() {
            window.paint_path(path, if seg.accent { accent } else { lane });
        }
    }
    if row.stub {
        let mut path = PathBuilder::stroke(gpui::px(1.5 * factor));
        path.move_to(at(node, mid));
        path.line_to(at(node, mid + 4.));
        if let Ok(path) = path.build() {
            window.paint_path(path, lane);
        }
    }
    let color = if row.head_chain { accent } else { lane };
    let circle = |d: f32| {
        Bounds::new(
            at(node - d / 2., mid - d / 2.),
            size(gpui::px(d * factor), gpui::px(d * factor)),
        )
    };
    if row.head {
        window.paint_quad(quad(
            circle(10.),
            gpui::px(5. * factor),
            surface,
            gpui::px(1.5 * factor),
            accent,
            BorderStyle::Solid,
        ));
        window.paint_quad(quad(
            circle(4.),
            gpui::px(2. * factor),
            accent,
            gpui::px(0.),
            accent,
            BorderStyle::Solid,
        ));
    } else if row.merge {
        window.paint_quad(quad(
            circle(8.),
            gpui::px(4. * factor),
            surface,
            gpui::px(1.5 * factor),
            color,
            BorderStyle::Solid,
        ));
    } else {
        window.paint_quad(quad(
            circle(8.),
            gpui::px(4. * factor),
            color,
            gpui::px(0.),
            color,
            BorderStyle::Solid,
        ));
    }
}

impl Render for CommitsView {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        self.drawn_at = Some(Instant::now());
        let t = cx.global::<Tokens>().clone();
        let width_cell = self.width.clone();
        let root = div()
            .id("commits-view")
            .key_context("CommitsView")
            .track_focus(&self.focus)
            .size_full()
            .relative()
            .flex()
            .flex_col()
            .on_key_down(cx.listener(Self::on_key))
            .child(
                canvas(
                    move |bounds, _, _| {
                        width_cell.set(f32::from(bounds.size.width) / crate::zoom::factor())
                    },
                    |_, _, _, _| {},
                )
                .absolute()
                .size_full(),
            );
        if let Some(line) = nothing_to_show(&self.shown, Key::CommitsNoPage, cx) {
            return root.child(line).into_any_element();
        }
        let wide = self.width.get() >= WIDE;
        if !wide && self.narrow_details {
            let locale = settings::locale(cx);
            let back = div()
                .flex_none()
                .h(px(28.))
                .px(px(4.))
                .flex()
                .items_center()
                .border_b_1()
                .border_color(t.border_subtle)
                .child(
                    ui::button(
                        "commits-back",
                        text(locale, Key::ViewCommits),
                        ui::Variant::Ghost,
                        false,
                        &t,
                    )
                    .h(px(24.))
                    .child(icon(Icon::ChevronLeft, 14., t.text_secondary))
                    .on_click(cx.listener(|view, _, _, cx| {
                        view.narrow_details = false;
                        cx.notify();
                    })),
                );
            let details = self.details_pane(&t, cx);
            return root
                .child(back)
                .child(div().flex_1().min_h_0().child(details))
                .children(self.chooser_element(&t, cx))
                .into_any_element();
        }
        let filter = self.filter_row(&t, cx);
        let state = self.state_line(&t, cx);
        let lanes = self.rows.iter().map(Row::width).max().unwrap_or(1).max(1);
        let count = self.count();
        let list: AnyElement = match state {
            Some(line) => div().flex_1().child(line).into_any_element(),
            None => uniform_list(
                "commits-list",
                count,
                cx.processor(move |view, range: Range<usize>, _, cx| {
                    let t = cx.global::<Tokens>().clone();
                    if range.end + 200 >= view.offset() + view.commits.len() {
                        view.load_more(cx);
                    }
                    range
                        .map(|i| view.row_element(i, lanes, &t, cx))
                        .collect::<Vec<_>>()
                }),
            )
            .track_scroll(&self.scroll)
            .flex_1()
            .min_h_0()
            .px(px(8.))
            .into_any_element(),
        };
        let body = if wide {
            let details_w = details_width(self.width.get(), settings::current(cx).commits_details);
            let details = self.details_pane(&t, cx);
            div()
                .on_drag_move(
                    cx.listener(|view, e: &gpui::DragMoveEvent<DetailsDrag>, _, cx| {
                        view.resize_details(e.bounds.right(), e.event.position.x, cx)
                    }),
                )
                .flex_1()
                .min_h_0()
                .flex()
                .flex_row()
                .child(div().flex_1().min_w_0().flex().flex_col().child(list))
                .child(self.details_handle(&t, cx))
                .child(div().flex_none().w(px(details_w)).child(details))
                .into_any_element()
        } else {
            div()
                .flex_1()
                .min_h_0()
                .flex()
                .flex_col()
                .child(list)
                .into_any_element()
        };
        root.child(filter)
            .child(body)
            .children(self.branch_menu_element(&t, cx))
            .children(self.row_menu_element(&t, cx))
            .children(self.chooser_element(&t, cx))
            .into_any_element()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_details_take_40_percent_until_they_are_resized() {
        assert_eq!(details_width(1000., None), 400.);
        assert_eq!(details_width(720., None), DETAILS_MIN);
        assert_eq!(details_width(3000., None), DETAILS_MAX);
        // Wider or narrower than 40%, as it was left.
        assert_eq!(details_width(1000., Some(500)), 500.);
        assert_eq!(details_width(1200., Some(320)), 320.);
    }

    #[test]
    fn lanes_sit_12_apart_from_10_and_stop_at_the_twelfth() {
        assert_eq!(lane_x(0), 10.);
        assert_eq!(lane_x(1), 22.);
        assert_eq!(lane_x(11), 142.);
        // A node on a clipped lane is drawn on the twelfth.
        assert_eq!(lane_x(30), 142.);
    }
}
