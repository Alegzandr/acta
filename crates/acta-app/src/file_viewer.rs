//! The file viewer tab (docs/design/components-repo.md 5.R.4 and 5.R.7):
//! a file of a folder (text with line numbers and Monokai highlighting,
//! Markdown rendered, an image) or one file's diff, in one reused
//! page-area tab. Read-only; every read off the UI thread. Text of any
//! size is drawn a screen at a time ([`crate::viewer_text`]), images are
//! decoded at the size they are drawn ([`crate::viewer_image`]).

mod find;
mod history;
mod images;
mod select;
mod strip;

use std::cell::{Cell, RefCell};
use std::ops::Range;
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime};

use acta_core::repo::fs::FileContent;
use acta_core::repo::picture::Picture;
use acta_core::repo::{ChangedFile, Diff, GitError, LineKind, Repo};
use acta_ui::component::input::{InputEvent, InputState};
use gpui::prelude::FluentBuilder as _;
use gpui::{
    AnyElement, App, AppContext as _, ClipboardItem, Context, Entity, EventEmitter, FocusHandle,
    Focusable, FontWeight, HighlightStyle, Image, ImageFormat, ImageSource, InteractiveElement,
    IntoElement, KeyDownEvent, ListHorizontalSizingBehavior, ObjectFit, ParentElement, Render,
    RenderImage, ScrollHandle, ScrollStrategy, SharedString, StatefulInteractiveElement, Styled,
    StyledImage, StyledText, Task, UniformListScrollHandle, Window, canvas, div, img, uniform_list,
};

use crate::viewer_image::{self, Area, Decoded};
use crate::viewer_text::Doc;

use crate::file_menu::{FileMenu, Mention};
use crate::files_view::FileRef;
use crate::i18n::{Arg, Key, text, tr};
use crate::icons::{Icon, icon};
use crate::repo_ui;
use crate::settings;
use crate::theme::{FONT_MONO, Tokens};
use crate::type_scale;
use crate::ui;
use crate::zoom::px;
use find::Find;
use history::{Entry, History};
use images::Sides;
use select::{Drag, Painted, Selection};

/// One file's change, as the viewer shows it (5.R.7).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DiffRef {
    /// A folder of the repository (where it was opened from).
    pub folder: PathBuf,
    pub folder_name: String,
    /// The commit, or `None` for the working tree against HEAD.
    pub commit: Option<String>,
    /// The file, its path relative to the repository's root.
    pub file: ChangedFile,
}

pub enum ViewerEvent {
    /// "Show changes" on a changed file.
    ShowChanges(FileRef),
    /// "Show file history".
    History { folder: PathBuf, rel: String },
    /// "Reveal in Files".
    Reveal(FileRef),
    /// "Mention in Claude Code" (5.R.8).
    Mention(Mention),
    /// This file is shown now (Resume keeps it).
    Shown(FileRef),
    /// The title changed (the tab bar redraws).
    Retitled,
    /// Something to say in a toast (copying a file too large to copy).
    Toast(String),
}

enum Load<T> {
    Loading,
    Ready(T),
    Failed(String),
}

enum Body {
    Text(Arc<Doc>),
    Markdown(SharedString),
    Picture(Box<PictureState>),
    /// A GIF small enough for GPUI to decode whole: it stays animated.
    Gif {
        image: Arc<Image>,
        width: u32,
        height: u32,
    },
    /// Binary, not UTF-8, too large, a link leading out, not a file:
    /// why, and the file "Open in default app" may hand on (with whether
    /// it is a program), never for a link leading out or a non-file.
    Empty(String, Option<(PathBuf, bool)>),
}

/// An image, decoded at the size it is drawn.
struct PictureState {
    path: PathBuf,
    stamp: Option<(u64, SystemTime)>,
    picture: Picture,
    /// 100% rather than fitted.
    actual: bool,
    fit: Option<Decoded>,
    /// At 100%: the whole picture, or the region on screen of a large one.
    region: Option<Decoded>,
    /// What is being decoded now.
    decoding: Option<Area>,
    failed: bool,
    /// The file would run as a program: a broken one offers no opener.
    program: bool,
}

struct FileState {
    file: FileRef,
    body: Load<Body>,
    size: u64,
    /// Markdown shown as its source.
    source: bool,
    /// Markdown shown as source because it is large.
    large: bool,
    /// The text read again after a change, shown once it has indexed past
    /// the screen (the old one stays meanwhile, so the scroll holds).
    next: Option<Arc<Doc>>,
    /// "Show rendered" was chosen on a large Markdown file.
    render_large: bool,
    stamp: Option<(u64, SystemTime)>,
    gone: bool,
}

/// One row of a diff's body.
#[derive(Clone)]
enum DiffRow {
    Hunk(String),
    Line {
        kind: LineKind,
        old: Option<u32>,
        new: Option<u32>,
        text: String,
    },
}

struct DiffState {
    r: DiffRef,
    diff: Load<(Diff, Arc<Vec<DiffRow>>)>,
    /// The file as the folder names it, and whether it is on disk.
    target: Option<FileRef>,
    exists: bool,
    /// Both sides of a binary change.
    sides: Option<Sides>,
    /// The change `F7` went to last, until the view is scrolled.
    hunk: Option<usize>,
}

/// The changed files a diff is one of, for the previous and the next one.
struct Siblings {
    folder: PathBuf,
    commit: Option<String>,
    files: Arc<Vec<ChangedFile>>,
}

enum Showing {
    Nothing,
    File(FileState),
    Diff(Box<DiffState>),
}

pub struct FileViewer {
    showing: Showing,
    /// When the shown file or diff started loading: its loading line
    /// shows after 400 ms.
    loading_since: Instant,
    scroll: UniformListScrollHandle,
    focus: FocusHandle,
    drawn_at: Option<Instant>,
    /// Resume (interaction.md 6.6): the text's scroll across launches.
    keep: crate::page_keep::Keep,
    /// The kept scroll (Resume, back and forward), put back once what is
    /// shown is long enough.
    restore: Option<crate::resume::PageState>,
    /// Since when it is being put back.
    restoring: Option<Instant>,
    /// The body's size in window pixels, measured as it is drawn.
    view: Rc<Cell<(f32, f32)>>,
    /// The scroll of an image at 100%.
    picture_scroll: ScrollHandle,
    /// "Go to line" (`Mod+G`).
    go_to: Entity<InputState>,
    go_to_open: bool,
    /// `Mod+A`: the whole file is selected (for `Mod+C`).
    all: bool,
    /// Part of the text, by the pointer or the keys.
    selection: Option<Selection>,
    /// The caret is where the selection's head is; false after a scroll
    /// by keys, when it starts again at the first visible line.
    caret: bool,
    drag: Option<Drag>,
    find: Find,
    /// The rendered Markdown's state, for find; empty until it is drawn.
    md_state: crate::markdown_view::StateSlot,
    history: History,
    siblings: Option<Siblings>,
    /// The folder last shown, and whether it is in a repository.
    repo: Option<(PathBuf, bool)>,
    /// The strip's `ellipsis`.
    menu: Option<FileMenu>,
    menu_anchor: crate::menu::AnchorBounds,
    /// Redraws as the text's index and blocks land, while drawn.
    _poll: Task<()>,
    polling: bool,
    /// What is shown, counted: a read or decode for an earlier one is
    /// dropped when it lands.
    seq: u64,
    /// The one image decode in flight; replaced, it is dropped.
    _decode: Task<()>,
    /// Set when that decode is no longer wanted: a whole decode waiting
    /// for its turn gives up.
    decode_cancel: Arc<std::sync::atomic::AtomicBool>,
    /// Images replaced: freed from the GPU on the next frame.
    dropped: Vec<Arc<RenderImage>>,
    _ticker: Task<()>,
}

impl EventEmitter<ViewerEvent> for FileViewer {}

impl Focusable for FileViewer {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

/// How often the file shown is checked for a change while drawn.
const CHECK: Duration = Duration::from_secs(2);
const LINE: f32 = 20.;
/// Where a diff's text starts: two gutters and the sign.
const DIFF_TEXT: f32 = 48. + 48. + 16.;
/// The kept scroll waits this long for its content to be laid out.
const RESTORE: Duration = Duration::from_secs(1);
/// Markdown is rendered up to this size; above, its source is shown with
/// "Show rendered", which renders up to [`MD_RENDER_MAX`].
const MD_RENDER: u64 = 2 * 1024 * 1024;
const MD_RENDER_MAX: u64 = 32 * 1024 * 1024;
/// `Mod+A`, `Mod+C` copies a file up to this size.
const COPY_MAX: u64 = 16 * 1024 * 1024;
/// A GIF up to this size is decoded whole by GPUI (animated).
const GIF_MAX: u64 = 50 * 1024 * 1024;

impl FileViewer {
    pub fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let ticker = cx.spawn(async move |this, cx| {
            loop {
                cx.background_executor().timer(CHECK).await;
                if this.update(cx, |v, cx| v.tick(cx)).is_err() {
                    break;
                }
            }
        });
        let scroll = UniformListScrollHandle::new();
        let base = scroll.0.borrow().base_handle.clone();
        let go_to = cx.new(|cx| {
            InputState::new(window, cx).placeholder(text(settings::locale(cx), Key::ViewerGoToLine))
        });
        cx.subscribe_in(
            &go_to,
            window,
            |v, _, event: &InputEvent, window, cx| match event {
                InputEvent::PressEnter { .. } => v.go_to_line(window, cx),
                InputEvent::Blur => {
                    v.go_to_open = false;
                    cx.notify();
                }
                _ => {}
            },
        )
        .detach();
        let mut keep =
            crate::page_keep::Keep::with_scroll(crate::route::Route::Viewer.key(), base, cx);
        let restore = keep.take();
        let find = Find::new(window, cx);
        Self {
            showing: Showing::Nothing,
            scroll,
            focus: cx.focus_handle(),
            drawn_at: None,
            keep,
            restore,
            restoring: None,
            view: Rc::new(Cell::new((0., 0.))),
            picture_scroll: ScrollHandle::new(),
            go_to,
            go_to_open: false,
            all: false,
            selection: None,
            caret: false,
            drag: None,
            find,
            md_state: Rc::new(RefCell::new(None)),
            history: History::default(),
            siblings: None,
            repo: None,
            menu: None,
            menu_anchor: crate::menu::AnchorBounds::default(),
            _poll: Task::ready(()),
            polling: false,
            seq: 0,
            loading_since: Instant::now(),
            _decode: Task::ready(()),
            decode_cancel: Arc::default(),
            dropped: Vec::new(),
            _ticker: ticker,
        }
    }

    /// Nothing shown yet (a tab that came back with Resume, before its
    /// file is read again).
    pub fn is_empty(&self) -> bool {
        matches!(self.showing, Showing::Nothing)
    }

    /// What Resume keeps of the tab: its route; the scroll is kept as it
    /// moves.
    pub fn kept_state(&self) -> Option<(String, Option<String>)> {
        Some((self.keep.route().to_owned(), None))
    }

    /// The tab's icon and title (5.R.4, Tab).
    pub fn title(&self, cx: &App) -> (Icon, String) {
        let locale = settings::locale(cx);
        match &self.showing {
            Showing::Nothing => (Icon::File, String::new()),
            Showing::File(f) => (Icon::File, file_name(&f.file.rel).to_string()),
            Showing::Diff(d) => {
                let name = file_name(&d.r.file.path).to_string();
                let title = match &d.r.commit {
                    Some(id) => format!("{name} \u{b7} {}", &id[..id.len().min(7)]),
                    None => tr(
                        locale,
                        Key::DiffTabUncommitted,
                        &[("name", Arg::Text(&name))],
                    ),
                };
                (Icon::FileDiff, title)
            }
        }
    }

    /// The file shown, when it is one.
    pub fn file(&self) -> Option<&FileRef> {
        match &self.showing {
            Showing::File(f) => Some(&f.file),
            _ => None,
        }
    }

    pub fn show_file(&mut self, file: FileRef, cx: &mut Context<Self>) {
        let scroll = self.scrolled();
        self.history.push(Entry::File(file.clone()), scroll);
        self.open_file(file, cx);
    }

    fn open_file(&mut self, file: FileRef, cx: &mut Context<Self>) {
        let markdown = repo_ui::is_markdown(&file.rel);
        self.leave(cx);
        self.seq += 1;
        self.look_for_repo(&file.folder, cx);
        cx.emit(ViewerEvent::Shown(file.clone()));
        self.showing = Showing::File(FileState {
            file,
            body: Load::Loading,
            size: 0,
            source: !markdown,
            large: false,
            next: None,
            render_large: false,
            stamp: None,
            gone: false,
        });
        self.loading_since = Instant::now();
        self.wake_when_slow(cx);
        self.read_file(cx);
        cx.emit(ViewerEvent::Retitled);
        cx.notify();
    }

    pub fn show_diff(&mut self, r: DiffRef, cx: &mut Context<Self>) {
        let scroll = self.scrolled();
        self.history.push(Entry::Diff(r.clone()), scroll);
        self.open_diff(r, cx);
    }

    fn open_diff(&mut self, r: DiffRef, cx: &mut Context<Self>) {
        self.leave(cx);
        self.seq += 1;
        let seq = self.seq;
        self.showing = Showing::Diff(Box::new(DiffState {
            r: r.clone(),
            diff: Load::Loading,
            target: None,
            exists: false,
            sides: None,
            hunk: None,
        }));
        // A commit's files never change; the working tree's are read again.
        let known = self
            .siblings
            .as_ref()
            .is_some_and(|s| s.commit.is_some() && s.commit == r.commit && s.folder == r.folder);
        if !known
            && self
                .siblings
                .as_ref()
                .is_some_and(|s| s.commit != r.commit || s.folder != r.folder)
        {
            self.siblings = None;
        }
        self.loading_since = Instant::now();
        self.wake_when_slow(cx);
        let task = cx.background_executor().spawn({
            let r = r.clone();
            async move { read_diff(&r) }
        });
        cx.spawn(async move |this, cx| {
            let read = task.await;
            let _ = this.update(cx, |v, cx| {
                let locale = settings::locale(cx);
                if v.seq == seq
                    && let Showing::Diff(d) = &mut v.showing
                {
                    d.target = read.target;
                    d.exists = read.exists;
                    d.sides = read.sides;
                    d.diff = match read.diff {
                        Ok(diff) => {
                            let rows = Arc::new(diff_rows(&diff));
                            Load::Ready((diff, rows))
                        }
                        Err(GitError::NotDownloaded) => {
                            Load::Failed(text(locale, Key::DiffNotDownloaded))
                        }
                        Err(e) => Load::Failed(e.to_string()),
                    };
                    v.find_again(cx);
                }
                cx.notify();
            });
        })
        .detach();
        if !known {
            let task = cx.background_executor().spawn(async move {
                let repo = Repo::open(&r.folder).ok()?;
                let files = match &r.commit {
                    Some(id) => repo.commit_details(id).ok()?.files,
                    None => repo.uncommitted_files().ok()?,
                };
                // A whole untracked folder has no diff.
                let files = files.into_iter().filter(|f| !f.is_dir).collect();
                Some(Siblings {
                    folder: r.folder,
                    commit: r.commit,
                    files: Arc::new(files),
                })
            });
            cx.spawn(async move |this, cx| {
                let siblings = task.await;
                let _ = this.update(cx, |v, cx| {
                    if v.seq == seq && siblings.is_some() {
                        v.siblings = siblings;
                        cx.notify();
                    }
                });
            })
            .detach();
        }
        cx.emit(ViewerEvent::Retitled);
        cx.notify();
    }

    /// Whether `folder` is in a repository ("Show file history"), read
    /// once per folder, off the UI thread.
    fn look_for_repo(&mut self, folder: &Path, cx: &mut Context<Self>) {
        if self.repo.as_ref().is_some_and(|(f, _)| f == folder) {
            return;
        }
        self.repo = None;
        let folder = folder.to_path_buf();
        let task = cx.background_executor().spawn(async move {
            let repo = Repo::open(&folder).is_ok();
            (folder, repo)
        });
        cx.spawn(async move |this, cx| {
            let found = task.await;
            let _ = this.update(cx, |v, cx| {
                v.repo = Some(found);
                cx.notify();
            });
        })
        .detach();
    }

    pub fn in_repo(&self, folder: &Path) -> bool {
        self.repo
            .as_ref()
            .is_some_and(|(f, yes)| *yes && f == folder)
    }

    // ---- back and forward (5.R.4) ----

    pub fn can_go(&self, back: bool) -> bool {
        self.history.can(back)
    }

    /// The file or the diff before or after this one, where it was
    /// scrolled.
    pub fn go(&mut self, back: bool, cx: &mut Context<Self>) {
        let Some((entry, scroll)) = self.history.step(back, self.scrolled()) else {
            return;
        };
        match entry {
            Entry::File(file) => self.open_file(file, cx),
            Entry::Diff(r) => self.open_diff(r, cx),
        }
        self.restore = Some(crate::resume::PageState {
            scroll,
            focus: None,
        });
    }

    /// The tab was closed: what it showed goes, and its history with it.
    pub fn close(&mut self, cx: &mut Context<Self>) {
        self.leave(cx);
        self.seq += 1;
        self.showing = Showing::Nothing;
        self.history = History::default();
        self.siblings = None;
        cx.notify();
    }

    /// One handle for whatever scrolls: text, a diff, rendered Markdown.
    fn base_scroll(&self) -> ScrollHandle {
        self.scroll.0.borrow().base_handle.clone()
    }

    /// The scroll now, in effective pixels, as Resume keeps it.
    fn scrolled(&self) -> u32 {
        crate::zoom::eff(-self.base_scroll().offset().y)
            .max(0.)
            .round() as u32
    }

    /// Each frame with a scroll to put back: set until what is shown is
    /// long enough for it, or has been laid out for a while.
    fn settle_scroll(&mut self, window: &mut Window) {
        let Some(kept) = &self.restore else { return };
        let ready = match &self.showing {
            Showing::Nothing => return,
            Showing::File(f) => match &f.body {
                Load::Loading => false,
                Load::Ready(Body::Text(doc)) => doc.progress().1,
                _ => true,
            },
            Showing::Diff(d) => !matches!(d.diff, Load::Loading),
        };
        if !ready {
            return;
        }
        let since = *self.restoring.get_or_insert_with(Instant::now);
        let handle = self.base_scroll();
        let there = handle.max_offset().y >= px(kept.scroll as f32);
        self.keep.apply_scroll(kept);
        if there || since.elapsed() > RESTORE {
            self.restore = None;
            self.restoring = None;
        } else {
            window.request_animation_frame();
        }
    }

    /// What was shown stops: its text's indexer and queued reads, its
    /// selection, find's matches and its menu.
    fn leave(&mut self, cx: &mut Context<Self>) {
        self.find.open = false;
        self.clear_find(cx);
        match &mut self.showing {
            Showing::File(f) => {
                if let Load::Ready(Body::Text(doc)) = &f.body {
                    doc.close();
                }
                if let Some(next) = &f.next {
                    next.close();
                }
            }
            Showing::Diff(d) => {
                for side in d.sides.iter_mut().flatten().flatten() {
                    self.dropped.extend(side.take_image());
                }
            }
            Showing::Nothing => {}
        }
        // Resume's scroll is for the first file shown.
        if !self.is_empty() {
            self.restore = None;
        }
        self.restoring = None;
        self.decode_cancel
            .store(true, std::sync::atomic::Ordering::Relaxed);
        self._decode = Task::ready(());
        self.decode_cancel = Arc::default();
        self.scroll.0.borrow_mut().deferred_scroll_to_item = None;
        self.base_scroll().set_offset(gpui::Point::default());
        self.picture_scroll = ScrollHandle::new();
        *self.md_state.borrow_mut() = None;
        self.all = false;
        self.selection = None;
        self.caret = false;
        self.drag = None;
        self.menu = None;
        self.go_to_open = false;
    }

    /// Try again after a file or a diff could not be read.
    fn retry(&mut self, cx: &mut Context<Self>) {
        match &mut self.showing {
            Showing::File(f) => {
                f.body = Load::Loading;
                self.loading_since = Instant::now();
                self.wake_when_slow(cx);
                self.read_file(cx);
            }
            Showing::Diff(d) => {
                let r = d.r.clone();
                self.open_diff(r, cx);
            }
            _ => {}
        }
        cx.notify();
    }

    /// A redraw when a slow read's loading line is due (interaction.md
    /// 6.3).
    fn wake_when_slow(&mut self, cx: &mut Context<Self>) {
        cx.spawn(async move |this, cx| {
            cx.background_executor()
                .timer(crate::page_state::OPENING_DELAY)
                .await;
            let _ = this.update(cx, |_, cx| cx.notify());
        })
        .detach();
    }

    fn read_file(&mut self, cx: &mut Context<Self>) {
        let Showing::File(f) = &self.showing else {
            return;
        };
        let (folder, rel) = (f.file.folder.clone(), f.file.rel.clone());
        let rendered = repo_ui::is_markdown(&rel) && !f.source;
        let md_max = if f.render_large {
            MD_RENDER_MAX
        } else {
            MD_RENDER
        };
        // Every read counts (a change, Source, Show rendered): an earlier
        // one landing late is dropped.
        self.seq += 1;
        let seq = self.seq;
        let shown = self.doc().cloned();
        let task = cx.background_executor().spawn(async move {
            let stamp = acta_core::repo::fs::stamp(&folder.join(&rel));
            let program = acta_core::repo::fs::is_program(&folder.join(&rel));
            let read = acta_core::repo::fs::read_file(&folder, &rel);
            let extra = match &read {
                Ok(FileContent::Text { path, size, .. }) if rendered && *size <= md_max => {
                    acta_core::repo::text::read_text(path, md_max)
                        .ok()
                        .flatten()
                        .map(Extra::Markdown)
                }
                Ok(FileContent::Image {
                    path,
                    size,
                    picture,
                }) if picture.format == image::ImageFormat::Gif && *size <= GIF_MAX => {
                    // Animated only while every frame fits (GPUI decodes
                    // them all); else its first frame, as any image.
                    std::fs::read(path)
                        .ok()
                        .filter(|bytes| acta_core::repo::picture::gif_animates(bytes))
                        .map(Extra::Gif)
                }
                _ => None,
            };
            // The text shown, only appended to (checked here, off the UI
            // thread): it is kept and indexes on.
            let appended = match (&read, &shown) {
                (Ok(FileContent::Text { path, size, .. }), Some(doc)) if *path == doc.path() => {
                    doc.appended(*size)
                }
                _ => false,
            };
            (read, stamp, extra, Facts { program, appended })
        });
        cx.spawn(async move |this, cx| {
            let (read, stamp, extra, facts) = task.await;
            let _ = this.update(cx, |v, cx| {
                // A read for a file no longer shown is dropped.
                if v.seq == seq {
                    v.file_read(read, stamp, extra, facts, cx)
                }
            });
        })
        .detach();
    }

    fn file_read(
        &mut self,
        read: std::io::Result<FileContent>,
        stamp: Option<(u64, SystemTime)>,
        extra: Option<Extra>,
        facts: Facts,
        cx: &mut Context<Self>,
    ) {
        let Facts { program, appended } = facts;
        let locale = settings::locale(cx);
        let Showing::File(f) = &mut self.showing else {
            return;
        };
        f.stamp = stamp;
        let size_label = |size: u64| crate::attach::size_label(locale, size);
        let open = read
            .as_ref()
            .ok()
            .and_then(|content| opener_of(content, &f.file.folder.join(&f.file.rel), program));
        // A text read again after a change (5.R.4, Staying current): one
        // that only grew keeps its document, which indexes on; another
        // one is read anew and replaces it once past the screen.
        if let (Ok(FileContent::Text { path, size, bom }), Load::Ready(Body::Text(old)), None) =
            (&read, &f.body, &extra)
            && *path == old.path()
        {
            f.size = *size;
            f.gone = false;
            let grown = appended && old.grow(*size);
            if !grown {
                if let Some(next) = f.next.take() {
                    next.close();
                }
                f.next = Some(Doc::open(
                    path.clone(),
                    *size,
                    *bom,
                    repo_ui::language_of(&f.file.rel),
                ));
            } else {
                self.find_again(cx);
            }
            cx.notify();
            return;
        }
        if let (Ok(_), Load::Ready(Body::Text(old))) = (&read, &f.body) {
            old.close();
        }
        let rendered = |body: &Load<Body>| match body {
            Load::Ready(body) => Some(matches!(body, Body::Markdown(_))),
            _ => None,
        };
        let before = rendered(&f.body);
        f.body = match read {
            Ok(FileContent::Text { path, size, bom }) => {
                f.size = size;
                match extra {
                    Some(Extra::Markdown(md)) => Load::Ready(Body::Markdown(md.into())),
                    _ => {
                        if repo_ui::is_markdown(&f.file.rel) && !f.source {
                            // Too large to render by default (5.R.4).
                            f.source = true;
                            f.large = true;
                        }
                        Load::Ready(Body::Text(Doc::open(
                            path,
                            size,
                            bom,
                            repo_ui::language_of(&f.file.rel),
                        )))
                    }
                }
            }
            Ok(FileContent::Image {
                path,
                size,
                picture,
            }) => {
                f.size = size;
                match extra {
                    Some(Extra::Gif(bytes)) => Load::Ready(Body::Gif {
                        image: Arc::new(Image::from_bytes(ImageFormat::Gif, bytes)),
                        width: picture.width,
                        height: picture.height,
                    }),
                    _ => {
                        // Kept at the same zoom when read again.
                        let actual = matches!(
                            &f.body,
                            Load::Ready(Body::Picture(p)) if p.actual
                        );
                        Load::Ready(Body::Picture(Box::new(PictureState {
                            path,
                            stamp,
                            picture,
                            actual,
                            fit: None,
                            region: None,
                            decoding: None,
                            failed: false,
                            program,
                        })))
                    }
                }
            }
            Ok(FileContent::Binary { size }) => {
                f.size = size;
                Load::Ready(Body::Empty(text(locale, Key::ViewerBinary), open))
            }
            Ok(FileContent::NotUtf8 { size }) => {
                f.size = size;
                Load::Ready(Body::Empty(text(locale, Key::ViewerNotUtf8), open))
            }
            Ok(FileContent::TooLarge { size }) => {
                f.size = size;
                Load::Ready(Body::Empty(
                    tr(
                        locale,
                        Key::ViewerTooLarge,
                        &[("size", Arg::Text(&size_label(size)))],
                    ),
                    open,
                ))
            }
            // Nothing is handed to the system for these (5.R.4).
            Ok(FileContent::LinkOutside) => {
                Load::Ready(Body::Empty(text(locale, Key::FilesLinkOutside), open))
            }
            Ok(FileContent::NotAFile) => {
                Load::Ready(Body::Empty(text(locale, Key::ViewerBinary), open))
            }
            Err(e)
                if e.kind() == std::io::ErrorKind::NotFound && matches!(f.body, Load::Ready(_)) =>
            {
                // Kept under a notice (5.R.4, Staying current).
                f.gone = true;
                cx.notify();
                return;
            }
            Err(e) => Load::Failed(tr(
                locale,
                Key::ViewerReadFailed,
                &[
                    ("name", Arg::Text(file_name(&f.file.rel))),
                    ("reason", Arg::Text(&e.to_string())),
                ],
            )),
        };
        f.gone = false;
        // Source and Rendered count their matches each in its own way.
        let turned = before.is_some() && before != rendered(&f.body);
        // Another body (Source, Rendered, a change): what was selected in
        // the one before is not in it.
        self.selection = None;
        self.drop_decode();
        if turned {
            self.find_changed(cx);
        } else {
            self.find_again(cx);
        }
        cx.notify();
    }

    /// The text shown, when it is one.
    fn doc(&self) -> Option<&Arc<Doc>> {
        match &self.showing {
            Showing::File(FileState {
                body: Load::Ready(Body::Text(doc)),
                ..
            }) => Some(doc),
            _ => None,
        }
    }

    /// The first line on screen and how many fit.
    fn visible_lines(&self) -> Range<usize> {
        let offset = self.base_scroll().offset();
        let line = px(LINE);
        let first = (-f32::from(offset.y) / f32::from(line)).max(0.) as usize;
        let rows = (self.view.get().1 / f32::from(line)).ceil() as usize + 1;
        first..first + rows
    }

    /// The text read again after a change takes over once it has indexed
    /// past the screen (or is done).
    fn swap_next(&mut self) -> bool {
        let end = self.visible_lines().end;
        let Showing::File(f) = &mut self.showing else {
            return false;
        };
        let ready = f.next.as_ref().is_some_and(|n| {
            let (lines, done, _) = n.progress();
            done || lines >= end
        });
        if !ready {
            return false;
        }
        if let (Some(next), Load::Ready(Body::Text(old))) = (f.next.take(), &f.body) {
            old.close();
            f.body = Load::Ready(Body::Text(next));
        }
        self.selection = None;
        self.drag = None;
        true
    }

    /// Whether the text shown has work in the background worth a redraw.
    fn text_busy(&self) -> bool {
        let Showing::File(f) = &self.showing else {
            return false;
        };
        f.next.is_some() || matches!(&f.body, Load::Ready(Body::Text(doc)) if doc.busy())
    }

    /// While a text is drawn and busy: a redraw whenever more of it can be
    /// drawn, the text read again swapped in. It stops when the text is idle or not drawn
    /// and starts again from the next frame that needs it.
    fn poll(&mut self, cx: &mut Context<Self>) {
        if self.polling {
            return;
        }
        self.polling = true;
        self._poll = cx.spawn(async move |this, cx| {
            let mut seen = u64::MAX;
            loop {
                cx.background_executor()
                    .timer(Duration::from_millis(50))
                    .await;
                let go_on = this
                    .update(cx, |v, cx| {
                        let drawn = v
                            .drawn_at
                            .is_some_and(|at| at.elapsed() < Duration::from_millis(500));
                        if !drawn || !v.text_busy() {
                            v.polling = false;
                            // One last frame for what landed.
                            cx.notify();
                            return false;
                        }
                        if v.swap_next() {
                            v.find_again(cx);
                            cx.notify();
                        }
                        let Some(doc) = v.doc() else {
                            v.polling = false;
                            return false;
                        };
                        let generation = doc.generation();
                        if generation != seen {
                            seen = generation;
                            cx.notify();
                        }
                        true
                    })
                    .unwrap_or(false);
                if !go_on {
                    break;
                }
            }
        });
    }

    /// `Mod+G`: the line typed, scrolled to.
    fn go_to_line(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let typed = self.go_to.read(cx).value().trim().to_string();
        let count = self.doc().map_or(0, |d| d.progress().0);
        if let Ok(n) = typed.parse::<usize>()
            && count > 0
        {
            self.scroll
                .scroll_to_item(n.clamp(1, count) - 1, ScrollStrategy::Top);
        }
        self.go_to_open = false;
        window.focus(&self.focus, cx);
        cx.notify();
    }

    fn on_key(&mut self, event: &KeyDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        let ks = &event.keystroke;
        let m = &ks.modifiers;
        let key = ks.key.as_str();
        if self.menu_key(key, cx) {
            cx.stop_propagation();
            return;
        }
        let typing = self.find.typed(window, cx)
            || (self.go_to_open && self.go_to.read(cx).focus_handle(cx).is_focused(window));
        let mod_only = primary(m) && !m.alt && !m.shift;
        let plain = !m.modified();
        let diff = matches!(self.showing, Showing::Diff(_));
        let taken = match key {
            "f" if mod_only && self.can_find() => {
                self.open_find(window, cx);
                true
            }
            "g" if mod_only && self.doc().is_some() => {
                // One field at a time, as find closes this one.
                if self.find.open {
                    self.close_find(window, cx);
                }
                self.go_to_open = true;
                self.go_to.update(cx, |input, cx| {
                    input.set_value("", window, cx);
                    input.focus(window, cx);
                });
                true
            }
            "f7" if diff && !primary(m) && !m.alt => {
                self.step_change(!m.shift, cx);
                true
            }
            "up" | "down" if diff && m.alt && !primary(m) && !m.shift => {
                self.step_file(key == "down", cx);
                true
            }
            "f10" if m.shift && !primary(m) && !m.alt => {
                self.open_menu(cx);
                true
            }
            // The rest is the text's, not a field's.
            _ if typing => false,
            "enter" if m.shift && !primary(m) && !m.alt => {
                if let Some((file, _)) = self.target() {
                    cx.emit(ViewerEvent::Mention(Mention::Path(file.path())));
                }
                true
            }
            "a" if mod_only && self.doc().is_some() => {
                self.all = true;
                self.selection = None;
                true
            }
            "c" if mod_only && self.all => {
                self.copy_all(cx);
                true
            }
            "c" if mod_only => self.copy_selection(cx),
            // Fit / Actual size (5.R.4, Image).
            "0" if plain && self.picture_zoom().is_some() => {
                let actual = self.picture_zoom().unwrap_or(false);
                self.set_actual(!actual, cx);
                true
            }
            "escape" if self.all || self.selection.is_some_and(|s| !s.is_empty()) => {
                self.all = false;
                self.selection = None;
                true
            }
            _ if m.shift => self.extend_key(event, cx),
            _ => self.scroll_key(key, m, cx),
        };
        if taken {
            cx.stop_propagation();
            cx.notify();
        }
    }

    /// The keys that scroll (5.R.4, Keys); the caret then starts again at
    /// the first visible line.
    fn scroll_key(&mut self, key: &str, m: &gpui::Modifiers, cx: &mut Context<Self>) -> bool {
        let ends = matches!(key, "home" | "end");
        if m.alt || m.function || (primary(m) && !ends) || self.picture_zoom().is_some() {
            return false;
        }
        let handle = self.base_scroll();
        let page = (handle.bounds().size.height - px(LINE)).max(px(LINE));
        let far = gpui::px(1e9);
        let none = gpui::px(0.);
        let step = match key {
            "up" => gpui::point(none, px(LINE)),
            "down" => gpui::point(none, -px(LINE)),
            "pageup" => gpui::point(none, page),
            "pagedown" => gpui::point(none, -page),
            "home" if primary(m) => gpui::point(far, far),
            "end" if primary(m) => gpui::point(none, -far),
            // Sideways, on lines wider than the view.
            "home" => gpui::point(far, none),
            "end" => gpui::point(-far, none),
            _ => return false,
        };
        self.scroll_by(step);
        self.caret = false;
        self.scrolled_by_hand();
        self.keep.scrolled(cx);
        true
    }

    /// The view was scrolled: `F7` starts from what is on screen again.
    fn scrolled_by_hand(&mut self) {
        if let Showing::Diff(d) = &mut self.showing {
            d.hunk = None;
        }
    }

    // ---- a diff's changes and files (5.R.7) ----

    /// The row of the next or the previous change, with its place among
    /// them.
    fn change_at(&self, next: bool) -> Option<(usize, usize)> {
        let Showing::Diff(d) = &self.showing else {
            return None;
        };
        let Load::Ready((_, rows)) = &d.diff else {
            return None;
        };
        next_hunk(rows, d.hunk, self.visible_lines().start, next)
    }

    /// `F7` / `Shift+F7`: the change scrolled to the top.
    pub fn step_change(&mut self, next: bool, cx: &mut Context<Self>) {
        let Some((n, row)) = self.change_at(next) else {
            return;
        };
        self.scroll.scroll_to_item_strict(row, ScrollStrategy::Top);
        if let Showing::Diff(d) = &mut self.showing {
            d.hunk = Some(n);
        }
        cx.notify();
    }

    /// The changed file after or before this one, in the commit's order.
    fn next_file(&self, next: bool) -> Option<&ChangedFile> {
        let Showing::Diff(d) = &self.showing else {
            return None;
        };
        let siblings = self
            .siblings
            .as_ref()
            .filter(|s| s.commit == d.r.commit && s.folder == d.r.folder)?;
        let at = siblings
            .files
            .iter()
            .position(|f| f.path == d.r.file.path)?;
        let to = if next { at + 1 } else { at.checked_sub(1)? };
        siblings.files.get(to)
    }

    /// `Alt+Down` / `Alt+Up`.
    pub fn step_file(&mut self, next: bool, cx: &mut Context<Self>) {
        let Some(file) = self.next_file(next).cloned() else {
            return;
        };
        if let Showing::Diff(d) = &self.showing {
            let r = DiffRef {
                file,
                ..d.r.clone()
            };
            self.show_diff(r, cx);
        }
    }

    /// Whether a diff is shown ("Next change" and the like).
    pub fn in_diff(&self) -> bool {
        matches!(self.showing, Showing::Diff(_))
    }

    /// `Mod+C` with everything selected: the file, unless too large.
    fn copy_all(&mut self, cx: &mut Context<Self>) {
        let Some(doc) = self.doc().cloned() else {
            return;
        };
        if doc.size() > COPY_MAX {
            let locale = settings::locale(cx);
            let size = crate::attach::size_label(locale, doc.size());
            cx.emit(ViewerEvent::Toast(tr(
                locale,
                Key::ViewerCopyTooLarge,
                &[("size", Arg::Text(&size))],
            )));
            return;
        }
        let task = cx
            .background_executor()
            .spawn(async move { doc.whole(COPY_MAX) });
        cx.spawn(async move |_, cx| {
            if let Some(text) = task.await {
                cx.update(|cx| cx.write_to_clipboard(ClipboardItem::new_string(text)));
            }
        })
        .detach();
    }

    /// "Show rendered" on a large Markdown file (it may be slow).
    fn render_large(&mut self, cx: &mut Context<Self>) {
        if let Showing::File(f) = &mut self.showing {
            f.render_large = true;
            f.large = false;
            f.source = false;
        }
        self.read_file(cx);
    }

    /// "Open current version", and "Open the file" on a cut diff: the file
    /// in this tab, so Back returns to the diff.
    fn open_current(&mut self, cx: &mut Context<Self>) {
        if let Showing::Diff(d) = &self.showing
            && d.exists
            && let Some(file) = d.target.clone()
        {
            self.show_file(file, cx);
        }
    }

    // ---- images ----

    /// The decodes the picture needs at the current size and scroll, one
    /// at a time, off the UI thread.
    fn want_pictures(&mut self, window: &Window, cx: &mut Context<Self>) {
        let (vw, vh) = self.view.get();
        if vw < 1. || vh < 1. {
            return;
        }
        let scale = window.scale_factor();
        let offset = self.picture_scroll.offset();
        let Showing::File(FileState {
            body: Load::Ready(Body::Picture(p)),
            ..
        }) = &mut self.showing
        else {
            return;
        };
        if p.decoding.is_some() || p.failed {
            return;
        }
        let (tw, th) = ((vw * scale).ceil() as u32, (vh * scale).ceil() as u32);
        let (pw, ph) = (p.picture.width, p.picture.height);
        let want = acta_core::repo::picture::fit(pw, ph, tw, th);
        let fit_ok = p.fit.as_ref().is_some_and(|d| {
            d.width as f32 >= want.0 as f32 * 0.9 || d.height as f32 >= want.1 as f32 * 0.9
        });
        let area = if !fit_ok {
            Some(Area::Fit(tw, th))
        } else if p.actual {
            let whole = pw <= viewer_image::WHOLE_SIDE
                && ph <= viewer_image::WHOLE_SIDE
                && p.picture.pixels() <= viewer_image::REGION_PIXELS
                && p.picture.pixels() * 4 <= acta_core::repo::picture::FULL_DECODE_BYTES;
            if whole {
                p.region.is_none().then_some(Area::Region(0, 0, pw, ph))
            } else {
                let (x, y) = (-f32::from(offset.x) * scale, -f32::from(offset.y) * scale);
                let (w, h) = (vw * scale, vh * scale);
                let covered = p.region.as_ref().is_some_and(|d| match d.area {
                    Area::Region(rx, ry, rw, rh) => {
                        x >= rx as f32
                            && y >= ry as f32
                            && (x + w).min(pw as f32) <= (rx + rw) as f32
                            && (y + h).min(ph as f32) <= (ry + rh) as f32
                    }
                    Area::Fit(..) => false,
                });
                (!covered).then(|| {
                    let (rx, ry, rw, rh) = viewer_image::region_around(pw, ph, x, y, w, h);
                    Area::Region(rx, ry, rw, rh)
                })
            }
        } else {
            None
        };
        let Some(area) = area else { return };
        p.decoding = Some(area.clone());
        let (path, stamp, picture) = (p.path.clone(), p.stamp, p.picture);
        let task = cx.background_executor().spawn({
            let path = path.clone();
            let cancel = self.new_decode();
            async move { viewer_image::decode(&path, stamp, &picture, area, &cancel) }
        });
        let seq = self.seq;
        self._decode = cx.spawn(async move |this, cx| {
            let decoded = task.await;
            let _ = this.update(cx, |v, cx| {
                let mut old = None;
                if v.seq == seq
                    && let Showing::File(FileState {
                        body: Load::Ready(Body::Picture(p)),
                        ..
                    }) = &mut v.showing
                    && p.path == path
                    && p.stamp == stamp
                {
                    p.decoding = None;
                    match decoded {
                        Ok(d) => {
                            old = match d.area {
                                Area::Fit(..) => p.fit.replace(d),
                                Area::Region(..) => p.region.replace(d),
                            };
                        }
                        Err(_) => p.failed = true,
                    }
                }
                v.dropped.extend(old.map(|d| d.image));
                cx.notify();
            });
        });
    }

    /// The decode in flight is no longer wanted.
    fn drop_decode(&mut self) {
        self.decode_cancel
            .store(true, std::sync::atomic::Ordering::Relaxed);
        self._decode = Task::ready(());
    }

    /// The flag of a new decode; the one before it is dropped.
    fn new_decode(&mut self) -> Arc<std::sync::atomic::AtomicBool> {
        self.drop_decode();
        self.decode_cancel = Arc::default();
        self.decode_cancel.clone()
    }

    /// Debug builds, for captures: the image at actual size.
    #[cfg(debug_assertions)]
    pub fn dev_actual(&mut self, cx: &mut Context<Self>) {
        self.set_actual(true, cx);
    }

    /// Whether the picture shown is at 100%, when one is.
    fn picture_zoom(&self) -> Option<bool> {
        match &self.showing {
            Showing::File(FileState {
                body: Load::Ready(Body::Picture(p)),
                ..
            }) => Some(p.actual),
            _ => None,
        }
    }

    fn set_actual(&mut self, actual: bool, cx: &mut Context<Self>) {
        if let Showing::File(FileState {
            body: Load::Ready(Body::Picture(p)),
            ..
        }) = &mut self.showing
        {
            p.actual = actual;
            if !actual && let Some(region) = p.region.take() {
                self.dropped.push(region.image);
            }
            self.picture_scroll = ScrollHandle::new();
        }
        cx.notify();
    }

    fn picture_body(&self, p: &PictureState, t: &Tokens, window: &Window) -> AnyElement {
        let scale = window.scale_factor();
        let (vw, vh) = self.view.get();
        let (pw, ph) = (p.picture.width, p.picture.height);
        let raw = gpui::px;
        if !p.actual {
            let (dw, dh) = acta_core::repo::picture::fit(
                pw,
                ph,
                ((vw - 32.).max(1.) * scale) as u32,
                ((vh - 32.).max(1.) * scale) as u32,
            );
            let (lw, lh) = (dw as f32 / scale, dh as f32 / scale);
            // While it decodes, a bg.base box of its final size on the
            // bg.sunken body (components-editor.md: no spinner).
            let shown = match &p.fit {
                Some(d) => img(ImageSource::Render(d.image.clone()))
                    .w(raw(lw))
                    .h(raw(lh))
                    .object_fit(ObjectFit::Fill)
                    .into_any_element(),
                None => div().w(raw(lw)).h(raw(lh)).bg(t.bg_base).into_any_element(),
            };
            return div()
                .size_full()
                .flex()
                .items_center()
                .justify_center()
                .child(shown)
                .into_any_element();
        }
        let (lw, lh) = (pw as f32 / scale, ph as f32 / scale);
        let mut canvas_el = div().relative().w(raw(lw)).h(raw(lh)).flex_none();
        // The fit, stretched, under the region until it lands.
        if let Some(d) = &p.fit {
            canvas_el = canvas_el.child(
                img(ImageSource::Render(d.image.clone()))
                    .absolute()
                    .top_0()
                    .left_0()
                    .w(raw(lw))
                    .h(raw(lh))
                    .object_fit(ObjectFit::Fill),
            );
        }
        if let Some(d) = &p.region
            && let Area::Region(x, y, w, h) = d.area
        {
            canvas_el = canvas_el.child(
                img(ImageSource::Render(d.image.clone()))
                    .absolute()
                    .left(raw(x as f32 / scale))
                    .top(raw(y as f32 / scale))
                    .w(raw(w as f32 / scale))
                    .h(raw(h as f32 / scale))
                    .object_fit(ObjectFit::Fill),
            );
        }
        div()
            .id("viewer-picture")
            .size_full()
            .overflow_scroll()
            .track_scroll(&self.picture_scroll)
            .child(canvas_el)
            .into_any_element()
    }

    /// Every 2 s while drawn: the file again when its size or time changed.
    fn tick(&mut self, cx: &mut Context<Self>) {
        let drawn = self
            .drawn_at
            .is_some_and(|at| at.elapsed() < CHECK + Duration::from_secs(1));
        let Showing::File(f) = &self.showing else {
            return;
        };
        if !drawn {
            return;
        }
        let path = f.file.folder.join(&f.file.rel);
        let known = f.stamp;
        let task = cx
            .background_executor()
            .spawn(async move { acta_core::repo::fs::stamp(&path) });
        cx.spawn(async move |this, cx| {
            let now = task.await;
            let _ = this.update(cx, |v, cx| {
                if now != known {
                    v.read_file(cx);
                }
            });
        })
        .detach();
    }

    /// Whether a Markdown file is shown as its source; `None` for another
    /// file.
    pub fn source(&self) -> Option<bool> {
        match &self.showing {
            Showing::File(f) if repo_ui::is_markdown(&f.file.rel) => Some(f.source),
            _ => None,
        }
    }

    /// "Show source" / "Show rendered" (Markdown).
    pub fn set_source(&mut self, source: bool, cx: &mut Context<Self>) {
        if self.source().is_none_or(|now| now == source) {
            return;
        }
        if let Showing::File(f) = &mut self.showing {
            if f.large && f.source {
                // A large file: rendering it is "Show rendered".
                self.render_large(cx);
                return;
            }
            f.source = source;
        }
        self.read_file(cx);
    }

    // ---- drawing ----

    fn text_body(&self, doc: &Arc<Doc>, t: &Tokens, cx: &App) -> AnyElement {
        let locale = settings::locale(cx);
        let (count, _, widest) = doc.progress();
        let advance = Self::advance();
        let gutter = Self::gutter(count);
        // Every row is as wide as the widest line, from its length in
        // bytes (cut where lines are), so no row is laid out to measure it
        // and the list's measure asks for nothing (5.R.4, Large files).
        let chars = widest.min(acta_core::repo::text::LINE_CUT as u64) as f32;
        let content = px(gutter + 4. + chars * advance + 96.);
        let wide = gpui::px(self.view.get().0).max(content);
        let doc = doc.clone();
        let t = t.clone();
        let all = self.all;
        let selection = self.selection;
        let matches = self.find.matches.clone();
        let current = self.current_match();
        let cut_label: SharedString = text(locale, Key::ViewerLineCut).into();
        uniform_list("viewer-lines", count, move |range: Range<usize>, _, _| {
            let rows = doc.peek(range.clone());
            range
                .zip(rows)
                .map(|(i, row)| {
                    let number = div()
                        .flex_none()
                        .w(px(gutter))
                        .pr(px(12.))
                        .text_right()
                        .font_features(type_scale::tabular())
                        .text_color(t.text_tertiary)
                        .child((i + 1).to_string());
                    let base = div()
                        .h(px(LINE))
                        .min_w(wide)
                        .flex()
                        .flex_row()
                        .whitespace_nowrap()
                        .child(number);
                    // Not read yet: the number alone, the line follows.
                    let Some((block, at)) = row else {
                        return base;
                    };
                    let line = &block[at];
                    let len = line.text.len();
                    let selected = if all {
                        Some((0..len, true))
                    } else {
                        selection.and_then(|s| s.on_line(i, &line.text))
                    };
                    let line_break = selected.as_ref().is_some_and(|(_, b)| *b);
                    let found: Vec<Range<usize>> = Find::on_line(&matches, i)
                        .iter()
                        .map(|m| m.range())
                        // The file may have changed since it was searched.
                        .filter(|r| line.text.get(r.clone()).is_some())
                        .collect();
                    let highlights: Vec<(Range<usize>, HighlightStyle)> = line
                        .runs
                        .iter()
                        .map(|(r, role)| {
                            (r.clone(), crate::markdown_view::code_role_style(*role, &t))
                        })
                        .collect();
                    let highlights = Painted {
                        matches: &found,
                        current: current
                            .filter(|m| m.line as usize == i)
                            .map(|m| m.range())
                            .filter(|r| line.text.get(r.clone()).is_some()),
                        selected: selected.map(|(r, _)| r).filter(|r| !r.is_empty()),
                        selection: t.selection,
                        accent: t.accent_subtle,
                        primary: t.text_primary,
                    }
                    .over(len, highlights);
                    base.child(
                        div()
                            .pl(px(4.))
                            .text_color(t.text_primary)
                            .child(StyledText::new(line.text.clone()).with_highlights(highlights)),
                    )
                    // The line's break, selected: one character wide.
                    .when(line_break, |this| {
                        this.child(div().w(px(advance)).h_full().bg(t.selection))
                    })
                    .when(line.cut, |this| {
                        this.child(
                            div()
                                .ml(px(8.))
                                .px(px(4.))
                                .rounded(px(crate::theme::RADIUS_XS))
                                .bg(t.bg_sunken)
                                .font_family(type_scale::SMALL.family())
                                .text_size(px(type_scale::SMALL.size))
                                .text_color(t.text_tertiary)
                                .child(cut_label.clone()),
                        )
                    })
                })
                .collect::<Vec<_>>()
        })
        .with_horizontal_sizing_behavior(ListHorizontalSizingBehavior::Unconstrained)
        .track_scroll(&self.scroll)
        .flex_1()
        .min_h_0()
        .w_full()
        .font_family(FONT_MONO)
        .text_size(px(type_scale::CODE.size))
        .line_height(px(LINE))
        .font_weight(FontWeight::NORMAL)
        .into_any_element()
    }

    fn diff_body(&self, rows: &Arc<Vec<DiffRow>>, t: &Tokens) -> AnyElement {
        let rows = rows.clone();
        let t = t.clone();
        let widest = rows
            .iter()
            .enumerate()
            .max_by_key(|(_, r)| match r {
                DiffRow::Hunk(h) => h.len(),
                DiffRow::Line { text, .. } => text.len(),
            })
            .map_or(0, |(i, _)| i);
        let count = rows.len();
        let wide = gpui::px(self.view.get().0);
        let matches = self.find.matches.clone();
        let current = self.current_match();
        uniform_list("viewer-diff", count, move |range: Range<usize>, _, _| {
            range
                .map(|i| match &rows[i] {
                    // One height for every row (a uniform list).
                    DiffRow::Hunk(header) => div()
                        .h(px(LINE))
                        .min_w(wide)
                        .flex()
                        .items_center()
                        .px(px(8.))
                        .whitespace_nowrap()
                        .bg(t.bg_sunken)
                        .text_color(t.text_tertiary)
                        .child(header.clone())
                        .into_any_element(),
                    DiffRow::Line {
                        kind,
                        old,
                        new,
                        text,
                    } => {
                        let (sign, sign_color, tint) = match kind {
                            LineKind::Added => ("+", t.success, Some(t.diff_added)),
                            LineKind::Removed => ("\u{2212}", t.danger, Some(t.diff_removed)),
                            LineKind::Context => (" ", t.text_tertiary, None),
                        };
                        let number = |n: Option<u32>| {
                            div()
                                .flex_none()
                                .w(px(48.))
                                .px(px(8.))
                                .text_right()
                                .font_features(type_scale::tabular())
                                .text_color(t.text_tertiary)
                                .child(n.map(|n| n.to_string()).unwrap_or_default())
                        };
                        let shown = crate::markdown_view::expand_tabs(text);
                        let found: Vec<Range<usize>> = Find::on_line(&matches, i)
                            .iter()
                            .map(|m| m.range())
                            .collect();
                        let highlights = Painted {
                            matches: &found,
                            current: current.filter(|m| m.line as usize == i).map(|m| m.range()),
                            selected: None,
                            selection: t.selection,
                            accent: t.accent_subtle,
                            primary: t.text_primary,
                        }
                        .over(shown.len(), Vec::new());
                        div()
                            .h(px(LINE))
                            .min_w(wide)
                            .flex()
                            .flex_row()
                            .whitespace_nowrap()
                            .child(number(*old))
                            .child(number(*new))
                            .child(
                                div()
                                    .flex()
                                    .flex_row()
                                    .flex_1()
                                    .when_some(tint, |this, tint| this.bg(tint))
                                    .child(
                                        div()
                                            .flex_none()
                                            .w(px(16.))
                                            .text_center()
                                            .text_color(sign_color)
                                            .child(sign),
                                    )
                                    .child(
                                        div().text_color(t.text_primary).child(
                                            StyledText::new(shown).with_highlights(highlights),
                                        ),
                                    ),
                            )
                            .into_any_element()
                    }
                })
                .collect::<Vec<_>>()
        })
        .with_horizontal_sizing_behavior(ListHorizontalSizingBehavior::Unconstrained)
        .with_width_from_item(Some(widest))
        .track_scroll(&self.scroll)
        .flex_1()
        .min_h_0()
        .w_full()
        .font_family(FONT_MONO)
        .text_size(px(type_scale::CODE.size))
        .line_height(px(LINE))
        .into_any_element()
    }

    fn empty_state(
        &self,
        name: &str,
        why: String,
        open: Option<(PathBuf, bool)>,
        retry: bool,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let locale = settings::locale(cx);
        // A failure that can pass: Try again (components.md 5, Page states).
        let retry = retry.then(|| {
            ui::button(
                "viewer-retry",
                text(locale, Key::CommonTryAgain),
                ui::Variant::Secondary,
                false,
                t,
            )
            .on_click(cx.listener(|v, _, _, cx| v.retry(cx)))
        });
        // Whether it is a program was read with the file, off the UI
        // thread.
        let program = open.as_ref().is_some_and(|(_, program)| *program);
        let path = open.map(|(path, _)| path);
        let open = path.clone();
        let reveal = path.clone();
        div()
            .flex_1()
            .min_h_0()
            .w_full()
            .flex()
            .flex_col()
            .items_center()
            .justify_center()
            .gap(px(8.))
            .p(px(24.))
            .child(icon(Icon::File, 16., t.text_tertiary))
            .child(
                type_scale::UI_STRONG
                    .el()
                    .text_color(t.text_primary)
                    .child(name.to_string()),
            )
            .child(
                type_scale::SMALL
                    .el()
                    .text_color(t.text_secondary)
                    .child(why),
            )
            .children(retry.map(|b| div().mt(px(8.)).child(b)))
            .when(path.is_some(), |this| {
                this.child(
                    div()
                        .flex()
                        .flex_row()
                        .gap(px(8.))
                        .mt(px(8.))
                        .child(
                            ui::button(
                                "viewer-open-default",
                                text(locale, Key::FilesOpenDefault),
                                ui::Variant::Secondary,
                                program,
                                t,
                            )
                            .when(program, |b| {
                                b.tooltip(ui::tip(text(locale, Key::FilesNoRun)))
                            })
                            .when(!program, |b| {
                                b.on_click(move |_, _, cx| {
                                    if let Some(p) = &open {
                                        cx.open_with_system(p)
                                    }
                                })
                            }),
                        )
                        .child(
                            ui::button(
                                "viewer-reveal",
                                text(locale, crate::files_view::show_key()),
                                ui::Variant::Ghost,
                                false,
                                t,
                            )
                            .on_click(move |_, _, cx| {
                                if let Some(p) = &reveal {
                                    cx.reveal_path(p)
                                }
                            }),
                        ),
                )
            })
            .into_any_element()
    }

    /// A notice with one action on its right.
    fn notice_with(
        icon_kind: Icon,
        label: String,
        action: gpui::Stateful<gpui::Div>,
        t: &Tokens,
    ) -> AnyElement {
        div()
            .flex_none()
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .px(px(12.))
            .py(px(4.))
            .bg(t.bg_sunken)
            .child(icon(icon_kind, 14., t.text_tertiary))
            .child(
                type_scale::SMALL
                    .el()
                    .flex_1()
                    .min_w_0()
                    .text_color(t.text_secondary)
                    .child(label),
            )
            .child(action.h(px(24.)))
            .into_any_element()
    }

    fn notice(icon_kind: Icon, color: gpui::Hsla, label: String, t: &Tokens) -> AnyElement {
        div()
            .flex_none()
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .px(px(12.))
            .py(px(6.))
            .bg(t.bg_sunken)
            .child(icon(icon_kind, 14., color))
            .child(
                type_scale::SMALL
                    .el()
                    .text_color(t.text_secondary)
                    .child(label),
            )
            .into_any_element()
    }
}

/// What "Open in default app" may hand on for a file read as `content`:
/// never a link leading out of the folder or something that is not a
/// file; a program is offered disabled.
fn opener_of(content: &FileContent, path: &Path, program: bool) -> Option<(PathBuf, bool)> {
    match content {
        FileContent::LinkOutside | FileContent::NotAFile => None,
        _ => Some((path.to_path_buf(), program)),
    }
}

/// What a read learns off the UI thread besides the content.
struct Facts {
    /// The file would run as a program ("Open in default app" disabled).
    program: bool,
    /// The text shown was only appended to.
    appended: bool,
}

/// What a read brings besides the file's kind.
enum Extra {
    /// The whole text of a Markdown file rendered.
    Markdown(String),
    /// The bytes of a small GIF.
    Gif(Vec<u8>),
}

fn file_name(rel: &str) -> &str {
    rel.rsplit('/').next().unwrap_or(rel)
}

/// A diff as rows: each hunk's header, then its lines.
fn diff_rows(diff: &Diff) -> Vec<DiffRow> {
    let mut rows = Vec::new();
    for hunk in &diff.hunks {
        rows.push(DiffRow::Hunk(hunk.header.clone()));
        for line in &hunk.lines {
            rows.push(DiffRow::Line {
                kind: line.kind,
                old: line.old,
                new: line.new,
                text: line.text.clone(),
            });
        }
    }
    rows
}

/// The next or the previous change of a diff: its place and its row. From
/// the one gone to last, else from the first row on screen.
fn next_hunk(
    rows: &[DiffRow],
    at: Option<usize>,
    top: usize,
    next: bool,
) -> Option<(usize, usize)> {
    let hunks: Vec<usize> = rows
        .iter()
        .enumerate()
        .filter(|(_, r)| matches!(r, DiffRow::Hunk(_)))
        .map(|(i, _)| i)
        .collect();
    let to = match (at, next) {
        (Some(at), true) => at + 1,
        (Some(at), false) => at.checked_sub(1)?,
        (None, true) => hunks.partition_point(|row| *row <= top),
        (None, false) => hunks.partition_point(|row| *row < top).checked_sub(1)?,
    };
    Some((to, *hunks.get(to)?))
}

/// What a diff is opened with, read off the UI thread.
struct DiffRead {
    diff: Result<Diff, GitError>,
    target: Option<FileRef>,
    exists: bool,
    sides: Option<Sides>,
}

fn read_diff(r: &DiffRef) -> DiffRead {
    let repo = match Repo::open(&r.folder) {
        Ok(repo) => repo,
        Err(e) => {
            return DiffRead {
                diff: Err(e),
                target: None,
                exists: false,
                sides: None,
            };
        }
    };
    let diff = match &r.commit {
        Some(id) => repo.commit_diff(id, &r.file),
        None => repo.worktree_diff(&r.file),
    };
    // The file as the folder names it; from the repository's root when it
    // is outside the folder.
    let path = repo.root().join(&r.file.path);
    let target = match repo_ui::relative_to(&r.folder, &path) {
        Some(rel) => FileRef {
            folder: r.folder.clone(),
            folder_name: r.folder_name.clone(),
            rel,
            mark: None,
        },
        None => FileRef {
            folder: repo.root().to_path_buf(),
            folder_name: repo
                .root()
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default(),
            rel: r.file.path.clone(),
            mark: None,
        },
    };
    let exists = repo_ui::file_inside(&target.folder, &target.rel);
    let sides = match &diff {
        Ok(d) if d.binary => match repo.binary_sides(r.commit.as_deref(), &r.file) {
            Ok((before, after)) => {
                Some([before.map(images::Side::new), after.map(images::Side::new)])
            }
            Err(GitError::NotDownloaded) => {
                return DiffRead {
                    diff: Err(GitError::NotDownloaded),
                    target: Some(target),
                    exists,
                    sides: None,
                };
            }
            // The one line without the sizes.
            Err(_) => None,
        },
        _ => None,
    };
    DiffRead {
        diff,
        target: Some(target),
        exists,
        sides,
    }
}

/// The platform's `Mod`.
fn primary(m: &gpui::Modifiers) -> bool {
    if cfg!(target_os = "macos") {
        m.platform
    } else {
        m.control
    }
}

/// The working tree's change of `file` (a [`FileRef`] of a folder) as the
/// repository names it: its path from the repository's root.
pub fn worktree_change(file: &FileRef) -> Option<DiffRef> {
    let repo = Repo::open(&file.folder).ok()?;
    let prefix = repo.prefix().trim_end_matches('/');
    let path = if prefix.is_empty() {
        file.rel.clone()
    } else {
        format!("{prefix}/{}", file.rel)
    };
    let files = repo.uncommitted_files().ok()?;
    let changed = files.into_iter().find(|f| f.path == path)?;
    Some(DiffRef {
        folder: file.folder.clone(),
        folder_name: file.folder_name.clone(),
        commit: None,
        file: changed,
    })
}

impl Render for FileViewer {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        self.drawn_at = Some(Instant::now());
        crate::markdown_view::listen_for_highlights(cx);
        for image in self.dropped.drain(..) {
            let _ = window.drop_image(image);
        }
        self.want_pictures(window, cx);
        self.want_sides(window, cx);
        self.settle_scroll(window);
        self.find_rendered(cx);
        // The text's lines on screen are read; the poll runs while the
        // text is busy.
        if self.swap_next() {
            self.find_again(cx);
        }
        if let Some(doc) = self.doc().cloned() {
            doc.want(self.visible_lines());
        }
        if self.text_busy() {
            self.poll(cx);
        }
        let t = cx.global::<Tokens>().clone();
        let locale = settings::locale(cx);
        let strip = self.strip(&t, cx);
        let root = div()
            .id("file-viewer")
            .track_focus(&self.focus)
            .on_key_down(cx.listener(Self::on_key))
            .on_scroll(cx.listener(|v, _, _, cx| {
                v.keep.scrolled(cx);
                v.scrolled_by_hand();
                // At 100%, the region follows the scroll.
                cx.notify();
            }))
            .size_full()
            .flex()
            .flex_col()
            .bg(t.bg_base)
            .child(strip);
        // "Loading..." only past 400 ms (interaction.md 6.3).
        let slow = self.loading_since.elapsed() >= crate::page_state::OPENING_DELAY;
        let loading = |t: &Tokens| {
            if slow {
                crate::files_view::empty_line(text(locale, Key::FilesLoading), t).into_any_element()
            } else {
                div().into_any_element()
            }
        };
        let body: AnyElement = match &self.showing {
            Showing::Nothing => div().into_any_element(),
            Showing::File(f) => {
                let path = f.file.folder.join(&f.file.rel);
                let name = file_name(&f.file.rel).to_string();
                let mut column = div().flex_1().min_h_0().flex().flex_col();
                if f.gone {
                    column = column.child(Self::notice(
                        Icon::TriangleAlert,
                        t.warning,
                        text(locale, Key::ViewerGone),
                        &t,
                    ));
                }
                let inner = match &f.body {
                    Load::Loading => loading(&t),
                    Load::Failed(why) => self.empty_state(&name, why.clone(), None, true, &t, cx),
                    Load::Ready(Body::Empty(why, open)) => {
                        self.empty_state(&name, why.clone(), open.clone(), false, &t, cx)
                    }
                    Load::Ready(Body::Text(doc)) => div()
                        .id("viewer-text")
                        .flex_1()
                        .min_h_0()
                        .flex()
                        .flex_col()
                        .cursor_text()
                        .on_mouse_down(gpui::MouseButton::Left, cx.listener(Self::press))
                        .child(self.text_body(doc, &t, cx))
                        .children(self.drag_listener(cx))
                        .into_any_element(),
                    Load::Ready(Body::Markdown(md)) => div()
                        .id("viewer-md")
                        .flex_1()
                        .min_h_0()
                        .w_full()
                        .overflow_y_scroll()
                        .track_scroll(&self.base_scroll())
                        .flex()
                        .flex_col()
                        .items_center()
                        .px(px(32.))
                        .py(px(24.))
                        .child(
                            ui::column().child(
                                div().w_full().child(
                                    // Its relative links start from its own
                                    // directory (5.R.4, Markdown).
                                    crate::markdown_view::document(
                                        "viewer-md-body",
                                        md.clone(),
                                        &t,
                                    )
                                    .base(
                                        f.file
                                            .rel
                                            .rsplit_once('/')
                                            .map_or("", |(dir, _)| dir)
                                            .to_string(),
                                    )
                                    .find_in(
                                        self.md_state.clone(),
                                        {
                                            let weak = cx.entity().downgrade();
                                            move |line, _, cx| {
                                                let _ = weak.update(cx, |v, cx| {
                                                    v.reveal_rendered(line, cx)
                                                });
                                            }
                                        },
                                    ),
                                ),
                            ),
                        )
                        .into_any_element(),
                    Load::Ready(Body::Gif { image, .. }) => div()
                        .flex_1()
                        .min_h_0()
                        .w_full()
                        .flex()
                        .items_center()
                        .justify_center()
                        .bg(t.bg_sunken)
                        .p(px(16.))
                        .child(
                            img(ImageSource::Image(image.clone()))
                                .max_w_full()
                                .max_h_full()
                                .object_fit(ObjectFit::ScaleDown),
                        )
                        .into_any_element(),
                    Load::Ready(Body::Picture(p)) if p.failed => self.empty_state(
                        &name,
                        text(locale, Key::ViewerImageFailed),
                        Some((path, p.program)),
                        true,
                        &t,
                        cx,
                    ),
                    Load::Ready(Body::Picture(p)) => div()
                        .flex_1()
                        .min_h_0()
                        .w_full()
                        .bg(t.bg_sunken)
                        .child(self.picture_body(p, &t, window))
                        .into_any_element(),
                };
                if f.large && f.source {
                    let big = f.size <= MD_RENDER_MAX;
                    column = column.child(if big {
                        Self::notice_with(
                            Icon::Info,
                            text(locale, Key::ViewerLargeMarkdown),
                            ui::button(
                                "viewer-render-large",
                                text(locale, Key::ViewerShowRendered),
                                ui::Variant::Ghost,
                                false,
                                &t,
                            )
                            .on_click(cx.listener(|v, _, _, cx| v.render_large(cx))),
                            &t,
                        )
                    } else {
                        Self::notice(
                            Icon::Info,
                            t.text_tertiary,
                            text(locale, Key::ViewerLargeMarkdown),
                            &t,
                        )
                    });
                }
                column = column.child(div().flex_1().min_h_0().flex().flex_col().child(inner));
                // The quiet footer while a text is indexed (5.R.4).
                if let Load::Ready(Body::Text(doc)) = &f.body {
                    let (lines, done, _) = doc.progress();
                    if doc.failed() {
                        column = column.child(Self::notice(
                            Icon::TriangleAlert,
                            t.warning,
                            tr(
                                locale,
                                Key::ViewerReadFailed,
                                &[("name", Arg::Text(&name)), ("reason", Arg::Text(""))],
                            ),
                            &t,
                        ));
                    } else if !done {
                        column = column.child(
                            type_scale::SMALL
                                .el()
                                .flex_none()
                                .px(px(12.))
                                .py(px(4.))
                                .font_features(type_scale::tabular())
                                .text_color(t.text_tertiary)
                                .child(tr(
                                    locale,
                                    Key::ViewerIndexing,
                                    &[("n", Arg::Count(lines as u64))],
                                )),
                        );
                    }
                }
                column.into_any_element()
            }
            Showing::Diff(d) => {
                let name = file_name(&d.r.file.path).to_string();
                match &d.diff {
                    Load::Loading => loading(&t),
                    Load::Failed(why) => self.empty_state(&name, why.clone(), None, true, &t, cx),
                    Load::Ready((diff, rows)) => {
                        let mut column = div().flex_1().min_h_0().flex().flex_col();
                        if diff.binary {
                            column = column.child(match &d.sides {
                                Some(sides) if images::has_pictures(sides) => {
                                    self.sides_body(sides, &t, window, locale)
                                }
                                sides => crate::files_view::empty_line(
                                    sides.as_ref().map_or_else(
                                        || text(locale, Key::DiffBinaryShort),
                                        |s| images::sizes(s, locale),
                                    ),
                                    &t,
                                )
                                .into_any_element(),
                            });
                        } else if rows.is_empty() {
                            let modes = diff
                                .modes
                                .as_ref()
                                .map(|(a, b)| format!(" {a} \u{2192} {b}"))
                                .unwrap_or_default();
                            column = column.child(crate::files_view::empty_line(
                                format!("{}{modes}", text(locale, Key::DiffNoContent)),
                                &t,
                            ));
                        } else {
                            column = column.child(
                                div()
                                    .flex_1()
                                    .min_h_0()
                                    .flex()
                                    .flex_col()
                                    .child(self.diff_body(rows, &t)),
                            );
                        }
                        if diff.truncated {
                            // Too large to show whole: the file itself
                            // (5.R.7), unless it is gone from the tree.
                            column = column.child(if !d.exists {
                                Self::notice(
                                    Icon::Info,
                                    t.text_tertiary,
                                    text(locale, Key::DiffTruncated),
                                    &t,
                                )
                            } else {
                                Self::notice_with(
                                    Icon::Info,
                                    text(locale, Key::DiffTruncated),
                                    ui::button(
                                        "viewer-diff-open",
                                        text(locale, Key::DiffOpenFile),
                                        ui::Variant::Ghost,
                                        false,
                                        &t,
                                    )
                                    .on_click(cx.listener(|v, _, _, cx| v.open_current(cx))),
                                    &t,
                                )
                            });
                        }
                        column.into_any_element()
                    }
                }
            }
        };
        // The body's size: an image is decoded for it, and diff rows are
        // at least as wide (their tints reach the right edge).
        let view = self.view.clone();
        let measure = canvas(
            move |bounds, _, _| {
                view.set((f32::from(bounds.size.width), f32::from(bounds.size.height)))
            },
            |_, _, _, _| {},
        )
        .absolute()
        .size_full();
        root.child(
            div()
                .relative()
                .flex_1()
                .min_h_0()
                .flex()
                .flex_col()
                .child(measure)
                .child(body),
        )
        .children(self.menu_layer(&t, cx))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("acta-opener-{}-{name}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// `F7` goes through the changes from the first row on screen, then
    /// from the one it went to, even when the last cannot reach the top.
    #[test]
    fn changes_are_stepped_through_in_order() {
        let line = || DiffRow::Line {
            kind: LineKind::Context,
            old: Some(1),
            new: Some(1),
            text: "Alexandre".into(),
        };
        let hunk = || DiffRow::Hunk("@@ -1 +1 @@".into());
        let rows = [hunk(), line(), line(), hunk(), line(), hunk(), line()];
        assert_eq!(next_hunk(&rows, None, 0, true), Some((1, 3)));
        assert_eq!(next_hunk(&rows, None, 0, false), None);
        assert_eq!(next_hunk(&rows, Some(1), 2, true), Some((2, 5)));
        assert_eq!(next_hunk(&rows, Some(2), 2, true), None);
        assert_eq!(next_hunk(&rows, Some(2), 2, false), Some((1, 3)));
        // Scrolled by hand to the middle of the second change.
        assert_eq!(next_hunk(&rows, None, 4, false), Some((1, 3)));
        assert_eq!(next_hunk(&[], None, 0, true), None);
    }

    /// What `read_file` reads, then what the empty state may open: a link
    /// leading out of the folder and a folder get no opener at all.
    #[test]
    fn links_out_and_non_files_get_no_opener() {
        let dir = scratch("out");
        let folder = dir.join("acta");
        let away = dir.join("away");
        std::fs::create_dir_all(folder.join("sub")).unwrap();
        std::fs::create_dir_all(&away).unwrap();
        std::fs::write(away.join("secret.txt"), "Alexandre").unwrap();
        let link = folder.join("away");
        #[cfg(unix)]
        std::os::unix::fs::symlink(&away, &link).unwrap();
        #[cfg(windows)]
        {
            let out = std::process::Command::new("cmd")
                .arg("/c")
                .arg("mklink")
                .arg("/J")
                .arg(&link)
                .arg(&away)
                .output()
                .unwrap();
            assert!(out.status.success(), "mklink: {out:?}");
        }
        let open = |rel: &str| {
            let content = acta_core::repo::fs::read_file(&folder, rel).unwrap();
            let path = folder.join(rel);
            let program = acta_core::repo::fs::is_program(&path);
            (content.clone(), opener_of(&content, &path, program))
        };
        let (content, opener) = open("away/secret.txt");
        assert_eq!(content, FileContent::LinkOutside);
        assert_eq!(opener, None);
        let (content, opener) = open("sub");
        assert_eq!(content, FileContent::NotAFile);
        assert_eq!(opener, None);
        #[cfg(windows)]
        std::fs::remove_dir(&link).unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// A program that starts like a PNG and does not decode: offered only
    /// disabled, as any program.
    #[test]
    fn a_program_dressed_as_an_image_is_never_opened() {
        let dir = scratch("program");
        let name = if cfg!(windows) {
            "photo.hta"
        } else {
            "photo.png"
        };
        let path = dir.join(name);
        std::fs::write(&path, b"\x89PNG\r\n\x1a\n<script>Alexandre</script>").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let content = acta_core::repo::fs::read_file(&dir, name).unwrap();
        let program = acta_core::repo::fs::is_program(&path);
        assert!(program);
        assert_eq!(
            opener_of(&content, &path, program),
            Some((path.clone(), true))
        );
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_diff_reads_as_hunk_headers_then_lines() {
        let diff = Diff {
            hunks: vec![acta_core::repo::Hunk {
                header: "@@ -1 +1 @@".into(),
                lines: vec![
                    acta_core::repo::DiffLine {
                        kind: LineKind::Removed,
                        old: Some(1),
                        new: None,
                        text: "old".into(),
                    },
                    acta_core::repo::DiffLine {
                        kind: LineKind::Added,
                        old: None,
                        new: Some(1),
                        text: "new".into(),
                    },
                ],
            }],
            ..Diff::default()
        };
        let rows = diff_rows(&diff);
        assert_eq!(rows.len(), 3);
        assert!(matches!(&rows[0], DiffRow::Hunk(h) if h == "@@ -1 +1 @@"));
        assert!(matches!(
            &rows[2],
            DiffRow::Line {
                kind: LineKind::Added,
                new: Some(1),
                ..
            }
        ));
    }
}
