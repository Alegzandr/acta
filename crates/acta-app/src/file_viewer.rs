//! The file viewer tab (docs/design/components-repo.md 5.R.4 and 5.R.7):
//! a file of a folder (text with line numbers and Monokai highlighting,
//! Markdown rendered, an image) or one file's diff, in one reused
//! page-area tab. Read-only; every read off the UI thread.

use std::ops::Range;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime};

use acta_core::repo::fs::FileContent;
use acta_core::repo::{ChangeKind, ChangedFile, Diff, GitError, LineKind, Mark, Repo};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, App, Context, EventEmitter, FocusHandle, Focusable, FontWeight, HighlightStyle,
    Image, ImageFormat, ImageSource, InteractiveElement, IntoElement, ListHorizontalSizingBehavior,
    ObjectFit, ParentElement, Render, SharedString, StatefulInteractiveElement, Styled,
    StyledImage, StyledText, Task, UniformListScrollHandle, Window, div, img, uniform_list,
};

use crate::files_view::FileRef;
use crate::i18n::{Arg, Key, text, tr};
use crate::icons::{Icon, icon};
use crate::repo_ui;
use crate::settings;
use crate::theme::{FONT_MONO, Tokens};
use crate::type_scale;
use crate::ui;
use crate::zoom::px;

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
    /// The title changed (the tab bar redraws).
    Retitled,
}

enum Load<T> {
    Loading,
    Ready(T),
    Failed(String),
}

struct TextLines {
    text: String,
    /// Byte ranges of the lines, line endings left out.
    lines: Vec<Range<usize>>,
    /// The longest line, for the list's width.
    widest: usize,
    lang: Option<String>,
}

impl TextLines {
    fn new(text: String, lang: Option<String>) -> Self {
        let text = crate::markdown_view::expand_tabs(&text);
        let mut lines = Vec::new();
        let mut start = 0;
        for line in text.split_inclusive('\n') {
            let body = line.trim_end_matches(['\n', '\r']);
            lines.push(start..start + body.len());
            start += line.len();
        }
        if lines.is_empty() {
            lines.push(0..0);
        }
        let widest = lines
            .iter()
            .enumerate()
            .max_by_key(|(_, r)| r.len())
            .map_or(0, |(i, _)| i);
        Self {
            text,
            lines,
            widest,
            lang,
        }
    }
}

enum Body {
    Text(Arc<TextLines>),
    Markdown(SharedString),
    Image {
        image: Arc<Image>,
        width: u32,
        height: u32,
    },
    /// Binary, not UTF-8, too large, a link leading out, not a file.
    Empty(String),
}

struct FileState {
    file: FileRef,
    body: Load<Body>,
    size: u64,
    truncated: bool,
    /// Markdown shown as its source.
    source: bool,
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
}

enum Showing {
    Nothing,
    File(FileState),
    Diff(DiffState),
}

pub struct FileViewer {
    showing: Showing,
    scroll: UniformListScrollHandle,
    focus: FocusHandle,
    drawn_at: Option<Instant>,
    /// Resume (interaction.md 6.6): the text's scroll across launches.
    keep: crate::page_keep::Keep,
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

impl FileViewer {
    pub fn new(cx: &mut Context<Self>) -> Self {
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
        Self {
            showing: Showing::Nothing,
            scroll,
            focus: cx.focus_handle(),
            drawn_at: None,
            keep: crate::page_keep::Keep::with_scroll(crate::route::Route::Viewer.key(), base, cx),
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

    pub fn show_file(&mut self, file: FileRef, cx: &mut Context<Self>) {
        let markdown = repo_ui::is_markdown(&file.rel);
        self.showing = Showing::File(FileState {
            file,
            body: Load::Loading,
            size: 0,
            truncated: false,
            source: !markdown,
            stamp: None,
            gone: false,
        });
        self.scroll = UniformListScrollHandle::new();
        self.read_file(cx);
        cx.emit(ViewerEvent::Retitled);
        cx.notify();
    }

    pub fn show_diff(&mut self, r: DiffRef, cx: &mut Context<Self>) {
        self.showing = Showing::Diff(DiffState {
            r: r.clone(),
            diff: Load::Loading,
        });
        self.scroll = UniformListScrollHandle::new();
        let task = cx.background_executor().spawn(async move {
            let repo = Repo::open(&r.folder)?;
            match &r.commit {
                Some(id) => repo.commit_diff(id, &r.file),
                None => repo.worktree_diff(&r.file),
            }
        });
        cx.spawn(async move |this, cx| {
            let diff = task.await;
            let _ = this.update(cx, |v, cx| {
                let locale = settings::locale(cx);
                if let Showing::Diff(d) = &mut v.showing {
                    d.diff = match diff {
                        Ok(diff) => {
                            let rows = Arc::new(diff_rows(&diff));
                            Load::Ready((diff, rows))
                        }
                        Err(GitError::NotDownloaded) => {
                            Load::Failed(text(locale, Key::DiffNotDownloaded))
                        }
                        Err(e) => Load::Failed(e.to_string()),
                    };
                }
                cx.notify();
            });
        })
        .detach();
        cx.emit(ViewerEvent::Retitled);
        cx.notify();
    }

    fn read_file(&mut self, cx: &mut Context<Self>) {
        let Showing::File(f) = &self.showing else {
            return;
        };
        let (folder, rel) = (f.file.folder.clone(), f.file.rel.clone());
        let task = cx.background_executor().spawn(async move {
            let stamp = acta_core::repo::fs::stamp(&folder.join(&rel));
            (acta_core::repo::fs::read_file(&folder, &rel), stamp)
        });
        cx.spawn(async move |this, cx| {
            let (read, stamp) = task.await;
            let _ = this.update(cx, |v, cx| v.file_read(read, stamp, cx));
        })
        .detach();
    }

    fn file_read(
        &mut self,
        read: std::io::Result<FileContent>,
        stamp: Option<(u64, SystemTime)>,
        cx: &mut Context<Self>,
    ) {
        let locale = settings::locale(cx);
        let Showing::File(f) = &mut self.showing else {
            return;
        };
        f.stamp = stamp;
        let size_label = |size: u64| crate::attach::size_label(locale, size);
        f.body = match read {
            Ok(FileContent::Text {
                text,
                size,
                truncated,
            }) => {
                f.size = size;
                f.truncated = truncated;
                if repo_ui::is_markdown(&f.file.rel) && !f.source {
                    Load::Ready(Body::Markdown(text.into()))
                } else {
                    let body = Load::Ready(Body::Text(Arc::new(TextLines::new(
                        text,
                        repo_ui::language_of(&f.file.rel),
                    ))));
                    // The first file of a launch: the kept scroll.
                    if let Some(kept) = self.keep.take() {
                        self.keep.apply_scroll(&kept);
                    }
                    body
                }
            }
            Ok(FileContent::Image {
                bytes,
                width,
                height,
            }) => {
                f.size = bytes.len() as u64;
                let media = acta_core::files::sniff(&bytes);
                let format = ImageFormat::from_mime_type(media).unwrap_or(ImageFormat::Png);
                Load::Ready(Body::Image {
                    image: Arc::new(Image::from_bytes(format, bytes)),
                    width,
                    height,
                })
            }
            Ok(FileContent::Binary { size }) => {
                f.size = size;
                Load::Ready(Body::Empty(text(locale, Key::ViewerBinary)))
            }
            Ok(FileContent::NotUtf8 { size }) => {
                f.size = size;
                Load::Ready(Body::Empty(text(locale, Key::ViewerNotUtf8)))
            }
            Ok(FileContent::TooLarge { size }) => {
                f.size = size;
                Load::Ready(Body::Empty(tr(
                    locale,
                    Key::ViewerTooLarge,
                    &[("size", Arg::Text(&size_label(size)))],
                )))
            }
            Ok(FileContent::LinkOutside) => {
                Load::Ready(Body::Empty(text(locale, Key::FilesLinkOutside)))
            }
            Ok(FileContent::NotAFile) => Load::Ready(Body::Empty(text(locale, Key::ViewerBinary))),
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
        cx.notify();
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

    fn toggle_source(&mut self, cx: &mut Context<Self>) {
        if let Showing::File(f) = &mut self.showing {
            f.source = !f.source;
        }
        self.read_file(cx);
    }

    // ---- drawing ----

    fn strip(&self, t: &Tokens, cx: &mut Context<Self>) -> AnyElement {
        let locale = settings::locale(cx);
        let base = div()
            .flex_none()
            .h(px(28.))
            .px(px(8.))
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .bg(t.bg_sunken)
            .border_b_1()
            .border_color(t.border_subtle);
        let code = type_scale::CODE_SMALL;
        let path_el = |folder: &str, rel: &str| {
            div()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(8.))
                .min_w_0()
                .child(
                    type_scale::SMALL
                        .el()
                        .flex_none()
                        .text_color(t.text_secondary)
                        .child(folder.to_string()),
                )
                .child(
                    div()
                        .min_w_0()
                        .truncate()
                        .font_family(code.family())
                        .text_size(px(code.size))
                        .line_height(px(code.line))
                        .text_color(t.text_tertiary)
                        .child(rel.to_string()),
                )
        };
        let facts = |s: String| {
            type_scale::SMALL
                .el()
                .flex_none()
                .font_features(type_scale::tabular())
                .text_color(t.text_tertiary)
                .child(s)
        };
        match &self.showing {
            Showing::Nothing => base.into_any_element(),
            Showing::File(f) => {
                let fact = match &f.body {
                    Load::Ready(Body::Text(lines)) => Some(format!(
                        "{} \u{b7} {}",
                        tr(
                            locale,
                            Key::ViewerLines,
                            &[("n", Arg::Count(lines.lines.len() as u64))]
                        ),
                        crate::attach::size_label(locale, f.size)
                    )),
                    Load::Ready(Body::Markdown(_)) => {
                        Some(crate::attach::size_label(locale, f.size))
                    }
                    Load::Ready(Body::Image { width, height, .. }) => Some(format!(
                        "{width} x {height} \u{b7} {}",
                        crate::attach::size_label(locale, f.size)
                    )),
                    _ => None,
                };
                let changes = f.file.mark.map(|m| {
                    let file = f.file.clone();
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(8.))
                        // A rename's word names the old path, which the
                        // status does not keep here: the diff shows it.
                        .children(
                            (m != Mark::Renamed).then(|| facts(text(locale, repo_ui::mark_key(m)))),
                        )
                        .child(
                            ui::button(
                                "viewer-changes",
                                text(locale, Key::FilesShowChanges),
                                ui::Variant::Ghost,
                                false,
                                t,
                            )
                            .h(px(24.))
                            .on_click(cx.listener(
                                move |_, _, _, cx| cx.emit(ViewerEvent::ShowChanges(file.clone())),
                            )),
                        )
                });
                let markdown = repo_ui::is_markdown(&f.file.rel);
                let source = f.source;
                let history_folder = f.file.folder.clone();
                let history_rel = f.file.rel.clone();
                base.child(path_el(&f.file.folder_name, &f.file.rel))
                    .children(fact.map(facts))
                    .children(changes)
                    .child(div().flex_1())
                    .when(markdown, |this| {
                        this.child(
                            ui::segmented(t)
                                .child(
                                    ui::segment(
                                        "viewer-rendered",
                                        text(locale, Key::ViewerRendered),
                                        !source,
                                        t,
                                    )
                                    .on_click(cx.listener(
                                        |v, _, _, cx| {
                                            if let Showing::File(f) = &v.showing
                                                && f.source
                                            {
                                                v.toggle_source(cx)
                                            }
                                        },
                                    )),
                                )
                                .child(
                                    ui::segment(
                                        "viewer-source",
                                        text(locale, Key::ViewerSource),
                                        source,
                                        t,
                                    )
                                    .on_click(cx.listener(
                                        |v, _, _, cx| {
                                            if let Showing::File(f) = &v.showing
                                                && !f.source
                                            {
                                                v.toggle_source(cx)
                                            }
                                        },
                                    )),
                                ),
                        )
                    })
                    .child(
                        ui::ghost_icon_button(
                            "viewer-history",
                            Icon::History,
                            24.,
                            false,
                            false,
                            true,
                            t,
                        )
                        .tooltip(ui::tip(text(locale, Key::FilesHistory)))
                        .on_click(cx.listener(move |_, _, _, cx| {
                            cx.emit(ViewerEvent::History {
                                folder: history_folder.clone(),
                                rel: history_rel.clone(),
                            })
                        })),
                    )
                    .into_any_element()
            }
            Showing::Diff(d) => {
                let kind = match d.r.file.kind {
                    ChangeKind::Modified => text(locale, Key::FilesStatusModified),
                    ChangeKind::Added => text(locale, Key::FilesStatusAdded),
                    ChangeKind::Deleted => text(locale, Key::FilesStatusDeleted),
                    ChangeKind::Renamed => tr(
                        locale,
                        Key::FilesStatusRenamed,
                        &[(
                            "path",
                            Arg::Text(d.r.file.from.as_deref().unwrap_or_default()),
                        )],
                    ),
                };
                let counts = match &d.diff {
                    Load::Ready((diff, _)) if !diff.binary => {
                        Some(format!("+{} \u{2212}{}", diff.added, diff.removed))
                    }
                    _ => None,
                };
                base.child(path_el(&d.r.folder_name, &d.r.file.path))
                    .child(facts(kind))
                    .children(counts.map(facts))
                    .into_any_element()
            }
        }
    }

    fn text_body(&self, lines: &Arc<TextLines>, t: &Tokens) -> AnyElement {
        let digits = lines.lines.len().to_string().len() as f32;
        // JetBrains Mono's advance is 0.6 em.
        let gutter = digits * type_scale::CODE.size * 0.6 + 28.;
        let runs = lines
            .lang
            .as_deref()
            .and_then(|lang| crate::markdown_view::highlight_runs(&lines.text, lang));
        let lines = lines.clone();
        let t = t.clone();
        let count = lines.lines.len();
        let widest = lines.widest;
        uniform_list("viewer-lines", count, move |range: Range<usize>, _, _| {
            range
                .map(|i| {
                    let span = lines.lines[i].clone();
                    let highlights: Vec<(Range<usize>, HighlightStyle)> = runs
                        .as_deref()
                        .map(|runs| {
                            runs.iter()
                                .filter(|(r, _)| r.start < span.end && r.end > span.start)
                                .map(|(r, role)| {
                                    let s = r.start.max(span.start) - span.start;
                                    let e = r.end.min(span.end) - span.start;
                                    (s..e, crate::markdown_view::code_role_style(*role, &t))
                                })
                                .collect()
                        })
                        .unwrap_or_default();
                    let body = lines.text[span].to_string();
                    div()
                        .h(px(LINE))
                        .flex()
                        .flex_row()
                        .whitespace_nowrap()
                        .child(
                            div()
                                .flex_none()
                                .w(px(gutter))
                                .pr(px(12.))
                                .text_right()
                                .font_features(type_scale::tabular())
                                .text_color(t.text_tertiary)
                                .child((i + 1).to_string()),
                        )
                        .child(
                            div()
                                .pl(px(4.))
                                .text_color(t.text_primary)
                                .child(StyledText::new(body).with_highlights(highlights)),
                        )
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
        uniform_list("viewer-diff", count, move |range: Range<usize>, _, _| {
            range
                .map(|i| match &rows[i] {
                    // One height for every row (a uniform list).
                    DiffRow::Hunk(header) => div()
                        .h(px(LINE))
                        .min_w_full()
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
                        div()
                            .h(px(LINE))
                            .min_w_full()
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
                                        div()
                                            .text_color(t.text_primary)
                                            .child(crate::markdown_view::expand_tabs(text)),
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
        path: Option<PathBuf>,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let locale = settings::locale(cx);
        let program = path.as_deref().is_some_and(acta_core::repo::fs::is_program);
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

    fn notice(icon_kind: Icon, color: gpui_kit::Hsla, label: String, t: &Tokens) -> AnyElement {
        div()
            .flex_none()
            .flex()
            .flex_row()
            .items_center()
            .gap(px(6.))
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
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        self.drawn_at = Some(Instant::now());
        crate::markdown_view::listen_for_highlights(cx);
        let t = cx.global::<Tokens>().clone();
        let locale = settings::locale(cx);
        let strip = self.strip(&t, cx);
        let root = div()
            .id("file-viewer")
            .track_focus(&self.focus)
            .on_scroll(cx.listener(|v, _, _, cx| v.keep.scrolled(cx)))
            .size_full()
            .flex()
            .flex_col()
            .bg(t.bg_base)
            .child(strip);
        let loading = |t: &Tokens| {
            crate::files_view::empty_line(text(locale, Key::FilesLoading), t).into_any_element()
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
                    Load::Failed(why) => self.empty_state(&name, why.clone(), None, &t, cx),
                    Load::Ready(Body::Empty(why)) => {
                        self.empty_state(&name, why.clone(), Some(path), &t, cx)
                    }
                    Load::Ready(Body::Text(lines)) => self.text_body(lines, &t),
                    Load::Ready(Body::Markdown(md)) => div()
                        .id("viewer-md")
                        .flex_1()
                        .min_h_0()
                        .w_full()
                        .overflow_y_scroll()
                        .flex()
                        .flex_col()
                        .items_center()
                        .px(px(32.))
                        .py(px(24.))
                        .child(ui::column().child(crate::markdown_view::document(
                            "viewer-md-body",
                            md.clone(),
                            &t,
                        )))
                        .into_any_element(),
                    Load::Ready(Body::Image { image, .. }) => div()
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
                };
                column = column.child(div().flex_1().min_h_0().flex().flex_col().child(inner));
                if f.truncated {
                    column = column.child(Self::notice(
                        Icon::Info,
                        t.text_tertiary,
                        text(locale, Key::ViewerTruncated),
                        &t,
                    ));
                }
                column.into_any_element()
            }
            Showing::Diff(d) => {
                let name = file_name(&d.r.file.path).to_string();
                match &d.diff {
                    Load::Loading => loading(&t),
                    Load::Failed(why) => self.empty_state(&name, why.clone(), None, &t, cx),
                    Load::Ready((diff, rows)) => {
                        let mut column = div().flex_1().min_h_0().flex().flex_col();
                        if diff.binary {
                            column = column.child(crate::files_view::empty_line(
                                text(locale, Key::DiffBinaryShort),
                                &t,
                            ));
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
                            column = column.child(Self::notice(
                                Icon::Info,
                                t.text_tertiary,
                                text(locale, Key::DiffTruncated),
                                &t,
                            ));
                        }
                        column.into_any_element()
                    }
                }
            }
        };
        root.child(div().flex_1().min_h_0().flex().flex_col().child(body))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lines_drop_their_endings_and_find_the_widest() {
        let l = TextLines::new("a\r\nlonger line\n\n".into(), None);
        let lines: Vec<&str> = l.lines.iter().map(|r| &l.text[r.clone()]).collect();
        assert_eq!(lines, ["a", "longer line", ""]);
        assert_eq!(l.widest, 1);
        assert_eq!(TextLines::new(String::new(), None).lines.len(), 1);
        // Tabs are four columns.
        let t = TextLines::new("\tx".into(), None);
        assert_eq!(&t.text[t.lines[0].clone()], "    x");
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
