//! Markdown at rest (docs/design/components-editor.md 5, Rendering
//! contract; the settings of typography.md 3.3), drawn by acta-ui's text
//! view with Acta's extensions (`parse.rs`) and policy (`policy.rs`):
//! short surfaces (current state, description, entries, notes, answers) in
//! `type.reading` with compact headings, documents in `type.document` with
//! real heading sizes. Every length goes through `zoom::px` or rems, so the
//! text follows the window's zoom.
//!
//! Nothing in the text reaches outside Acta by itself: no image is fetched,
//! no HTML is rendered (`<br>` is a line break), only web and e-mail links
//! open, on a left click or `Enter`, and a link whose text shows another
//! host asks first. Every text view and nested list of a view is built by
//! [`text_view`] and [`render_context`], which route every activation
//! through [`activate`]. The per-text facts ([`Prepared`]) are read off
//! the UI thread; until they land, no web link opens.

pub(crate) mod highlight;
mod menu;
mod parse;
mod policy;

#[cfg(test)]
mod conformance;

use std::cell::RefCell;
use std::collections::HashMap;
use std::hash::{Hash, Hasher};
use std::ops::Range;
use std::rc::Rc;
use std::sync::Arc;
use std::time::Duration;

use acta_core::model::{Attachment, AttachmentId, FileKind, ProjectId};
use acta_ui::base::text::editor_host::{self, BlockNode, FlowPosition, RenderContext};
use acta_ui::base::text::{
    BlockRhythm, HeadingBounds, InlineElement, InlineRenderContext, LinkLook, MarkdownExtensions,
    MarkdownNode, SelectionFormat, TaskBoxStyle, TaskToggleEvent, TextView, TextViewStyle,
    quote_rule,
};
use acta_ui::base::{ScrollableMask, Scrollbar, ScrollbarMode, TextSelection};
use gpui::prelude::FluentBuilder as _;
use gpui::{
    AnyElement, AnyView, App, AppContext as _, Axis, Bounds, ClickEvent, ClipboardItem, Context,
    Div, ElementId, Entity, FocusHandle, FontStyle, FontWeight, HighlightStyle,
    InteractiveElement as _, IntoElement, KeyDownEvent, MouseButton, ParentElement, Pixels, Point,
    Render, RenderOnce, ScrollHandle, SharedString, Stateful, StatefulInteractiveElement as _,
    StyleRefinement, Styled, StyledText, WeakEntity, Window, anchored, deferred, div, rems,
};

use crate::i18n::{Arg, Key, text, tr};
use crate::icons::{Icon, icon};
use crate::md_images;
use crate::settings;
use crate::theme::{FONT_MONO, RADIUS_MD, RADIUS_SM, RADIUS_XS, Tokens};
use crate::type_scale::{self, TextSize, TypeRole};
use crate::ui;
use crate::zoom::px;

use highlight::Role;
use menu::{TextMenu, open_menu, text_menu};
use parse::{CodeData, FnRefData, ImageData, ListData, PlainLinkData};
use policy::{ImageSource, LinkTarget, Prepared};

/// A short surface: `type.reading` at the Text size setting, paragraph gap
/// 12; headings stay close to the body (h1/h2 two px larger, h3 to h6 the
/// body size), so an entry never out-shouts the page title.
pub fn short(
    id: impl Into<ElementId>,
    text: impl Into<SharedString>,
    tokens: &Tokens,
) -> MarkdownView {
    MarkdownView {
        id: id.into(),
        text: text.into(),
        tokens: tokens.clone(),
        document: false,
        part: false,
        base: None,
        project: None,
        anchors: None,
        tasks: None,
    }
}

/// A document body: `type.document` at the Text size setting, paragraph gap
/// 16; h1 six px over the body (at most 23, under the page title's 24), h2
/// three and h3 one, so the steps hold at every Text size. Its prose wraps
/// at the document measure, left in a wider region; a code block or a table
/// wider than that takes the region's width before it scrolls.
pub fn document(
    id: impl Into<ElementId>,
    text: impl Into<SharedString>,
    tokens: &Tokens,
) -> MarkdownView {
    MarkdownView {
        id: id.into(),
        text: text.into(),
        tokens: tokens.clone(),
        document: true,
        part: false,
        base: None,
        project: None,
        anchors: None,
        tasks: None,
    }
}

/// A Markdown text, drawn by [`short`] or [`document`].
#[derive(IntoElement)]
pub struct MarkdownView {
    id: ElementId,
    text: SharedString,
    tokens: Tokens,
    document: bool,
    /// A part of a longer text, which the caller places.
    part: bool,
    /// The text's own directory in its folder (a file in the viewer):
    /// relative links start there. `None` for a timeline text.
    base: Option<SharedString>,
    /// The project whose attached files its images may show.
    project: Option<ProjectId>,
    /// Where its `#slug` links go, and where this text's own headings are
    /// kept.
    anchors: Option<(Rc<Anchors>, HeadingBounds)>,
    /// What a click on a task does; `None` where the text is read-only.
    tasks: Option<OnTask>,
}

/// A click on the box of a task list item.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct TaskClick {
    /// Its line in the text shown, from 0, and that line as shown.
    pub line: usize,
    pub was: String,
    /// What the task becomes.
    pub checked: bool,
}

pub(crate) type OnTask = Rc<dyn Fn(&TaskClick, &mut Window, &mut App)>;

/// The headings a page's `#slug` links reach (components-editor.md 5,
/// Heading anchors): those of `text`, drawn whole or in parts.
pub(crate) struct Anchors {
    text: SharedString,
    parts: Vec<AnchorPart>,
    scroll: ScrollHandle,
}

struct AnchorPart {
    /// The line of the page's text it starts at.
    line: usize,
    text: SharedString,
    headings: HeadingBounds,
}

impl Anchors {
    /// The headings of `text` on a page that scrolls with `scroll`; the
    /// caller adds the [`Self::part`]s it draws.
    pub fn new(text: impl Into<SharedString>, scroll: &ScrollHandle) -> Self {
        Anchors {
            text: text.into(),
            parts: Vec::new(),
            scroll: scroll.clone(),
        }
    }

    /// Adds the part of the text starting at `line`; the next ones are
    /// further down. For [`MarkdownView::anchors`].
    pub fn part(&mut self, line: usize, text: impl Into<SharedString>) -> HeadingBounds {
        let headings = HeadingBounds::default();
        self.parts.push(AnchorPart {
            line,
            text: text.into(),
            headings: headings.clone(),
        });
        headings
    }

    /// Where the heading `slug` starts in the text. Read when a link is
    /// pointed at or opened, not at every frame.
    fn start(&self, slug: &str) -> Option<usize> {
        HEADINGS.with(|kept| {
            let mut kept = kept.borrow_mut();
            let key = policy::text_key(&self.text);
            if kept.as_ref().is_none_or(|(k, _)| *k != key) {
                *kept = Some((key, policy::headings(&self.text)));
            }
            let (_, headings) = kept.as_ref()?;
            headings
                .iter()
                .find(|(_, s)| policy::slug_matches(s, slug))
                .map(|(start, _)| *start)
        })
    }

    /// The box of the heading starting at `start`, as last laid out.
    fn bounds(&self, start: usize) -> Option<Bounds<Pixels>> {
        let before = self.text.get(..start)?;
        let line = before.matches('\n').count();
        let column = start - before.rfind('\n').map_or(0, |i| i + 1);
        let part = self.parts.iter().rev().find(|part| part.line <= line)?;
        let above: usize = part
            .text
            .split_inclusive('\n')
            .take(line - part.line)
            .map(str::len)
            .sum();
        part.headings.get(above + column)
    }

    /// Scrolls to the heading `slug`, as "Go to heading" does.
    fn go(&self, slug: &str, window: &mut Window) {
        if let Some(bounds) = self.start(slug).and_then(|start| self.bounds(start)) {
            ui::scroll_into_view(&self.scroll, bounds, ui::Reveal::Top);
            window.refresh();
        }
    }
}

impl MarkdownView {
    /// A part of a longer text, cut at a heading: the space above its
    /// heading is the caller's ([`heading_gap_at`]).
    pub fn part(mut self) -> Self {
        self.part = true;
        self
    }

    /// Relative links of this text start from `dir` (a file of a folder,
    /// shown in the viewer).
    pub fn base(mut self, dir: impl Into<SharedString>) -> Self {
        self.base = Some(dir.into());
        self
    }

    /// Images of the files attached in `project` are shown
    /// (components-editor.md 5, Images).
    pub fn project(mut self, project: impl Into<Option<ProjectId>>) -> Self {
        self.project = project.into();
        self
    }

    /// `#slug` links go to this text's own headings, on a page that scrolls
    /// with `scroll`.
    pub fn scroll(self, scroll: &ScrollHandle) -> Self {
        let mut anchors = Anchors::new(self.text.clone(), scroll);
        let headings = anchors.part(0, self.text.clone());
        self.anchors(&Rc::new(anchors), headings)
    }

    /// `#slug` links go to `anchors`, the headings of the whole page;
    /// `headings` is this text's [`Anchors::part`].
    pub(crate) fn anchors(mut self, anchors: &Rc<Anchors>, headings: HeadingBounds) -> Self {
        self.anchors = Some((anchors.clone(), headings));
        self
    }

    /// Makes the boxes of task list items clickable.
    pub(crate) fn tasks(mut self, on_task: impl Into<Option<OnTask>>) -> Self {
        self.tasks = on_task.into();
        self
    }
}

/// A view's state, kept while the view is drawn in consecutive frames
/// and dropped with it: the facts of its text, and the deceptive-link
/// popover it shows, if any.
#[derive(Default)]
pub(crate) struct ViewState {
    prepared: Option<(u64, Arc<Prepared>)>,
    preparing: Option<u64>,
    /// The text whose parse is being checked in the background.
    checking: Option<(usize, u64)>,
    /// The parse verdict of the text drawn ([`policy::parse_check`]), with
    /// its key, as `prepared` keeps its facts.
    verdict: Option<((usize, u64), bool)>,
    warning: Option<Warning>,
    menu: Option<TextMenu>,
    /// The frame's own [`MarkdownView::anchors`] and
    /// [`MarkdownView::tasks`]: the handlers of a text view cannot hold
    /// them.
    anchors: Option<Rc<Anchors>>,
    tasks: Option<OnTask>,
}

/// Where activation of a view's links goes: its state (for the popover)
/// and the facts of its text, `ready` once they are read.
#[derive(Clone)]
struct Links {
    state: WeakEntity<ViewState>,
    prep: Arc<Prepared>,
    ready: bool,
    base: Option<SharedString>,
    /// In the editor a plain click places the caret: a link opens with
    /// `Mod` held only (components-editor.md 5, The editor).
    mod_only: bool,
    /// Where the text drawn starts in `whole`, and the text its tasks are
    /// lines of; `None` where they cannot be ticked.
    line: usize,
    whole: Option<SharedString>,
}

impl Links {
    /// Whether a click acts: in the editor only with `Mod`.
    fn opens(&self, event: &ClickEvent, cx: &App) -> bool {
        match event {
            ClickEvent::Mouse(click) if self.mod_only && !click.up.modifiers.secondary(cx) => false,
            ClickEvent::Mouse(click) => click.up.button == MouseButton::Left,
            ClickEvent::Keyboard(_) => true,
            ClickEvent::Touch(tap) => !tap.long_press,
        }
    }

    /// Whether `#slug` names no heading of the page.
    fn lost(&self, slug: &str, cx: &App) -> bool {
        self.state.upgrade().is_some_and(|state| {
            let anchors = state.read(cx).anchors.clone();
            anchors.is_some_and(|a| a.start(slug).is_none())
        })
    }

    /// The box of a task was clicked: its marker is at `marker` in `source`.
    fn ticked(&self, source: &str, event: &TaskToggleEvent, window: &mut Window, cx: &mut App) {
        let Some(whole) = &self.whole else {
            return;
        };
        let marker = event.marker_range().start.min(source.len());
        let line = self.line
            + source.as_bytes()[..marker]
                .iter()
                .filter(|b| **b == b'\n')
                .count();
        let Some(was) = whole.lines().nth(line) else {
            return;
        };
        let click = TaskClick {
            line,
            was: was.to_string(),
            checked: event.checked(),
        };
        let Some(on_task) = self
            .state
            .upgrade()
            .and_then(|state| state.read(cx).tasks.clone())
        else {
            return;
        };
        on_task(&click, window, cx);
    }
}

/// What the renderers need from the view.
struct Env {
    tokens: Tokens,
    style: TextViewStyle,
    document: bool,
    project: Option<ProjectId>,
    links: Links,
}

impl Env {
    /// The same look with other `links`.
    fn with_links(&self, links: Links) -> Arc<Env> {
        Arc::new(Env {
            tokens: self.tokens.clone(),
            style: self.style.clone(),
            document: self.document,
            project: self.project,
            links,
        })
    }

    fn role(&self) -> TypeRole {
        if self.document {
            type_scale::DOCUMENT
        } else {
            type_scale::READING
        }
    }

    fn dark(&self) -> bool {
        self.tokens.bg_base.l < 0.5
    }
}

/// `type.code` beside reading text: 12 / 13 / 14 for Small / Default /
/// Large (components-editor.md 5, element table).
fn inline_code_size() -> f32 {
    match type_scale::text_size() {
        TextSize::Small => 12.,
        TextSize::Default => 13.,
        TextSize::Large => 14.,
    }
}

/// The one height of an inline code span's fill, whatever is in it: 17 /
/// 18 / 19 for Small / Default / Large.
fn inline_code_height() -> f32 {
    inline_code_size() + 5.
}

/// The size and line of a heading (typography.md 3.2, derived roles): they
/// follow the body, and a document's h1 stays under its page's title.
fn heading_role(document: bool, level: u8, size: TextSize) -> (f32, f32) {
    let at = |small, default, large| match size {
        TextSize::Small => small,
        TextSize::Default => default,
        TextSize::Large => large,
    };
    match (document, level) {
        (false, 1 | 2) => at((16., 22.), (17., 22.), (19., 24.)),
        (false, _) => at((14., 20.), (15., 22.), (17., 24.)),
        (true, 1) => at((21., 28.), (22., 28.), (23., 30.)),
        (true, 2) => at((18., 24.), (19., 26.), (21., 28.)),
        (true, _) => at((16., 22.), (17., 24.), (19., 26.)),
    }
}

/// The space above and below a heading (typography.md 3.3).
pub(crate) fn heading_gaps(document: bool, level: u8) -> (f32, f32) {
    match (document, level) {
        (true, 1 | 2) => (32., 12.),
        _ => (24., 8.),
    }
}

/// The space above a heading that opens a text: it reads as the text's own
/// title under its section's label.
pub(crate) const FIRST_HEADING: f32 = 8.;

/// The space above a heading of `level`: the first block of its text, or
/// under the text before it.
pub(crate) fn heading_gap_at(first: bool, document: bool, level: u8) -> f32 {
    if first {
        FIRST_HEADING
    } else {
        heading_gaps(document, level).0
    }
}

/// The gap between paragraphs, the gap between list items and the marker
/// column of a list.
pub(crate) fn block_gaps(document: bool) -> (f32, f32, f32) {
    if document {
        (16., 6., 24.)
    } else {
        (12., 4., 20.)
    }
}

/// The lengths of typography.md 3.3 (Setting, Documents, Vertical rhythm).
fn rhythm(tokens: &Tokens, document: bool) -> BlockRhythm {
    let (_, item_gap, indent) = block_gaps(document);
    let gaps = |i: usize| heading_gaps(document, i as u8 + 1);
    BlockRhythm {
        heading_above: std::array::from_fn(|i| px(gaps(i).0)),
        heading_below: std::array::from_fn(|i| px(gaps(i).1)),
        first_heading: px(FIRST_HEADING),
        list_indent: px(indent),
        item_gap: px(item_gap),
        rule_gap: px(RULE_GAP),
        quote_rule: quote(tokens),
        column_max: px(320. + 2. * 12.),
        measure: document.then(|| px(ui::document_measure())),
        // Under the heading's size by 3, its box higher by 5, as the
        // body's code (components-editor.md 5, element table).
        heading_code: Some((px(3.), px(5.))),
        table_rules: true,
    }
}

/// The space above and below a thematic break.
pub(crate) const RULE_GAP: f32 = 16.;

/// The rule of a quote: neutral, 2 wide, never coloured.
fn quote(tokens: &Tokens) -> (gpui::Hsla, Pixels) {
    (tokens.border_default, px(2.))
}

/// The Markdown checkbox (components-editor.md 5, Task lists).
fn task_box(t: &Tokens) -> TaskBoxStyle {
    TaskBoxStyle {
        size: px(16.),
        radius: px(RADIUS_XS),
        border: t.border_strong,
        checked: t.text_tertiary,
        check_path: Icon::Check.path().into(),
        check_size: px(12.),
        check: t.bg_base,
        hover: t.fill_hover,
        pressed: t.fill_pressed,
        focus_ring: ui::ring_shadow(t, false),
        done_text: t.text_secondary,
    }
}

fn text_style(tokens: &Tokens, document: bool) -> TextViewStyle {
    let secondary = tokens.text_secondary;
    let heading = move |level: u8| {
        let (size, line) = heading_role(document, level, type_scale::text_size());
        let refinement = StyleRefinement::default()
            .text_size(px(size))
            .line_height(px(line));
        if level >= 4 {
            refinement.text_color(secondary)
        } else {
            refinement
        }
    };
    // typography.md 3.3: no frame and no fill, a hairline under each row;
    // a table wider than the column scrolls inside its own block.
    let mut table = StyleRefinement::default()
        .border_0()
        .bg(tokens.bg_base.opacity(0.));
    table.overflow.x = Some(gpui::Overflow::Scroll);
    TextViewStyle::default()
        .with_foreground(tokens.text_primary)
        .with_muted_foreground(tokens.text_secondary)
        .with_link(tokens.accent)
        .with_selection(tokens.selection)
        .with_code_background(tokens.bg_sunken)
        .with_border(tokens.border_subtle)
        .with_paragraph_gap(rems(block_gaps(document).0 / 16.))
        .with_rhythm(rhythm(tokens, document))
        .with_task_box(task_box(tokens))
        .with_heading(heading)
        .with_inline_code_style(
            StyleRefinement::default()
                .font_family(FONT_MONO)
                .text_size(px(inline_code_size()))
                .bg(tokens.fill_selected)
                .h(px(inline_code_height()))
                .px(px(4.))
                .rounded(px(RADIUS_XS)),
        )
        .with_list_style(StyleRefinement::default().text_color(tokens.text_tertiary))
        .with_blockquote_style(
            StyleRefinement::default()
                .border_0()
                .pl(px(16.))
                .text_color(tokens.text_secondary),
        )
        .with_table(table)
        .with_table_head(
            StyleRefinement::default()
                .bg(tokens.bg_base.opacity(0.))
                .text_color(tokens.text_primary)
                .font_weight(FontWeight::SEMIBOLD),
        )
        .with_table_cell(StyleRefinement::default().px(px(12.)).py(px(6.)))
        .with_dark(tokens.bg_base.l < 0.5)
}

fn text_hash(text: &str) -> u64 {
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    text.hash(&mut hasher);
    hasher.finish()
}

thread_local! {
    /// [`Prepared`] of texts read recently, so a text drawn again (a page
    /// opened again, its notes) does not wait for the background read.
    static PREPARED: RefCell<HashMap<u64, Arc<Prepared>>> = RefCell::new(HashMap::new());
    /// Whether the window is told when a code block's colours land.
    static LISTENING: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    /// The headings of the text whose `#slug` link was last looked up.
    static HEADINGS: RefCell<Option<KeptHeadings>> = const { RefCell::new(None) };
}

/// A text's key and [`policy::headings`].
type KeptHeadings = ((usize, u64), Vec<(usize, String)>);

fn remember(key: u64, prep: Arc<Prepared>) {
    PREPARED.with(|cache| {
        let mut cache = cache.borrow_mut();
        if cache.len() > 256 {
            cache.clear();
        }
        cache.insert(key, prep);
    });
}

/// The highlighting worker refreshes the windows when a block's colours
/// land, instead of the view polling for them.
pub(crate) fn listen_for_highlights(cx: &mut App) {
    // The worker is one thread for the process: GPUI's test scheduler
    // refuses a wake from it, so a page drawn in a test does not listen.
    if cfg!(test) || LISTENING.with(|l| l.replace(true)) {
        return;
    }
    let (landed, landings) = async_channel::unbounded::<()>();
    highlight::set_notifier(move || {
        let _ = landed.try_send(());
    });
    cx.spawn(async move |cx| {
        while landings.recv().await.is_ok() {
            while landings.try_recv().is_ok() {}
            cx.update(|cx| cx.refresh_windows());
        }
    })
    .detach();
}

/// The facts of `text` for the view whose state is `state`: from the state
/// or the recent cache when already read, else read in the background
/// (a text with no `[` has none to read). `ready` is false until they are.
fn facts(text: &SharedString, state: &Entity<ViewState>, cx: &mut App) -> (Arc<Prepared>, bool) {
    let key = text_hash(text);
    if let Some((k, prep)) = &state.read(cx).prepared
        && *k == key
    {
        return (prep.clone(), true);
    }
    if !text.contains('[') {
        return (Arc::default(), true);
    }
    if let Some(prep) = PREPARED.with(|c| c.borrow().get(&key).cloned()) {
        state.update(cx, |s, _| s.prepared = Some((key, prep.clone())));
        return (prep, true);
    }
    if state.read(cx).preparing != Some(key) {
        state.update(cx, |s, _| s.preparing = Some(key));
        let owned = text.to_string();
        let task = cx
            .background_executor()
            .spawn(async move { policy::prepare(&owned) });
        let weak = state.downgrade();
        cx.spawn(async move |cx| {
            let prep = Arc::new(task.await);
            // Kept even when the view is gone: drawn again, it is ready.
            remember(key, prep.clone());
            let _ = weak.update(cx, |s, cx| {
                if s.preparing == Some(key) {
                    s.prepared = Some((key, prep));
                    s.preparing = None;
                    cx.notify();
                }
            });
        })
        .detach();
    }
    (Arc::default(), false)
}

/// Whether `text` may be handed to `TextView` now ([`policy::parse_check`]):
/// the view's own verdict, else the shared cache, else checked here when
/// short (up to [`policy::SYNC_CHECK_BYTES`]); a long text is checked in the
/// background and draws as plain text until the answer lands.
fn parse_guard(text: &SharedString, state: &Entity<ViewState>, cx: &mut App) -> bool {
    let key = policy::text_key(text);
    if let Some((k, ok)) = state.read(cx).verdict
        && k == key
    {
        return ok;
    }
    let now = policy::parse_known(text)
        .or_else(|| (text.len() <= policy::SYNC_CHECK_BYTES).then(|| policy::parse_check(text)));
    if let Some(ok) = now {
        state.update(cx, |s, _| s.verdict = Some((key, ok)));
        return ok;
    }
    if state.read(cx).checking != Some(key) {
        state.update(cx, |s, _| s.checking = Some(key));
        let owned = text.to_string();
        let task = cx
            .background_executor()
            .spawn(async move { policy::parse_check(&owned) });
        let weak = state.downgrade();
        cx.spawn(async move |cx| {
            let ok = task.await;
            let _ = weak.update(cx, |s, cx| {
                if s.checking == Some(key) {
                    s.checking = None;
                    s.verdict = Some((key, ok));
                    cx.notify();
                }
            });
        })
        .detach();
    }
    false
}

/// A link that does not go where its text says (components-editor.md 5,
/// Deceptive links), waiting for the person's choice.
struct Warning {
    at: Point<Pixels>,
    url: String,
    message: String,
    open: String,
    cancel: String,
    focus: FocusHandle,
}

/// What activating a link does.
#[derive(Clone, Debug, PartialEq, Eq)]
enum Action {
    /// Open this address in the system browser or mail client.
    Open(String),
    /// Ask first: the link's text shows another host than `host`.
    Warn {
        url: String,
        host: String,
    },
    /// A path of the folder (a relative link): the file viewer.
    Path(String),
    /// A heading of the page.
    Heading(String),
    Nothing,
}

/// The decision behind [`activate`]: only a left click or `Enter`; web
/// and e-mail open, a disguised web link asks first, a web link whose
/// check has not run yet does nothing, the rest does nothing.
fn decide(url: &str, left_or_key: bool, prep: &Prepared, ready: bool) -> Action {
    if !left_or_key {
        return Action::Nothing;
    }
    match policy::classify_link(url) {
        LinkTarget::Web { .. } if !ready => Action::Nothing,
        LinkTarget::Web { url: target, host } => {
            // A user name in front of the host is caught from the address
            // alone, whatever the text knows.
            let disguised =
                prep.deceptive.contains_key(url) || policy::deceptive_host("", url).is_some();
            if disguised {
                Action::Warn { url: target, host }
            } else {
                Action::Open(target)
            }
        }
        LinkTarget::Mail(mail) => Action::Open(mail),
        // A relative path opens from the page's folder, read-only.
        LinkTarget::Inert => Action::Path(url.to_string()),
        LinkTarget::Anchor(slug) => Action::Heading(slug),
        LinkTarget::Blocked => Action::Nothing,
    }
}

/// Activating a link of a view, from any of its text views, nested lists
/// or image lines.
fn activate(links: &Links, url: &str, event: &ClickEvent, window: &mut Window, cx: &mut App) {
    let act = links.opens(event, cx);
    open_link(links, url, act, event.position(), window, cx);
}

/// Opens the link at `at` as the Links rules say.
fn open_link(
    links: &Links,
    url: &str,
    act: bool,
    at: Point<Pixels>,
    window: &mut Window,
    cx: &mut App,
) {
    match decide(url, act, &links.prep, links.ready) {
        Action::Open(target) => cx.open_url(&target),
        Action::Heading(slug) => {
            let anchors = links
                .state
                .upgrade()
                .and_then(|state| state.read(cx).anchors.clone());
            if let Some(anchors) = anchors {
                anchors.go(&slug, window);
            }
        }
        Action::Warn { url, host } => {
            let locale = settings::locale(cx);
            let focus = cx.focus_handle();
            window.focus(&focus, cx);
            let warning = Warning {
                at,
                url,
                message: tr(locale, Key::MdLinkMismatch, &[("host", Arg::Text(&host))]),
                open: tr(locale, Key::MdLinkOpenHost, &[("host", Arg::Text(&host))]),
                cancel: text(locale, Key::CommonCancel),
                focus,
            };
            let _ = links.state.update(cx, |s, cx| {
                s.warning = Some(warning);
                cx.notify();
            });
        }
        Action::Path(path) => open_path(&path, links.base.as_deref(), window, cx),
        Action::Nothing => {}
    }
}

fn close_warning(state: &WeakEntity<ViewState>, cx: &mut App) {
    let _ = state.update(cx, |s, cx| {
        s.warning = None;
        cx.notify();
    });
}

fn warning_popover(state: &Entity<ViewState>, tokens: &Tokens, cx: &App) -> Option<AnyElement> {
    let w = state.read(cx).warning.as_ref()?;
    let url = w.url.clone();
    let (out, esc, cancel, open) = (
        state.downgrade(),
        state.downgrade(),
        state.downgrade(),
        state.downgrade(),
    );
    let panel = crate::menu::panel("md-link-warning", tokens)
        .w(px(320.))
        .p(px(12.))
        .gap(px(12.))
        .track_focus(&w.focus)
        .on_mouse_down_out(move |_, _, cx| close_warning(&out, cx))
        .on_key_down(move |event: &KeyDownEvent, _, cx| {
            if event.keystroke.key == "escape" {
                cx.stop_propagation();
                close_warning(&esc, cx);
            }
        })
        .child(
            type_scale::UI
                .el()
                .text_color(tokens.text_primary)
                .child(w.message.clone()),
        )
        .child(
            div()
                .flex()
                .flex_row()
                .justify_end()
                .gap(px(8.))
                .child(
                    ui::button(
                        "md-link-cancel",
                        w.cancel.clone(),
                        ui::Variant::Ghost,
                        false,
                        tokens,
                    )
                    .on_click(move |_, _, cx| close_warning(&cancel, cx)),
                )
                .child(
                    ui::button(
                        "md-link-open",
                        w.open.clone(),
                        ui::Variant::Secondary,
                        false,
                        tokens,
                    )
                    .on_click(move |_, _, cx| {
                        cx.open_url(&url);
                        close_warning(&open, cx);
                    }),
                ),
        );
    Some(
        deferred(
            anchored()
                .position(w.at)
                .snap_to_window_with_margin(px(8.))
                .child(crate::fade::fade_in("link-warning-fade", panel)),
        )
        .with_priority(1)
        .into_any_element(),
    )
}

/// The widest a tooltip's destination line may be before it is cut in
/// the middle (components-editor.md 5, Links).
const TIP_WIDTH: f32 = 480.;

/// `text` cut in the middle until it fits [`TIP_WIDTH`] in `type.code` at
/// 12.
fn fit_tip(text: &str, cx: &App) -> String {
    let fits = |s: &str| ui::text_width(type_scale::CODE_SMALL, s, cx) <= TIP_WIDTH;
    if fits(text) {
        return text.to_string();
    }
    let (mut lo, mut hi) = (3, text.chars().count());
    while lo < hi {
        let mid = (lo + hi).div_ceil(2);
        if fits(&policy::middle_truncate(text, mid)) {
            lo = mid;
        } else {
            hi = mid - 1;
        }
    }
    policy::middle_truncate(text, lo)
}

/// A tooltip with an optional message over a destination in `type.code`
/// at 12 (components-editor.md 5, Links and Images).
struct DestinationTip {
    message: Option<SharedString>,
    destination: SharedString,
}

impl Render for DestinationTip {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let t = cx.global::<Tokens>();
        let code = type_scale::CODE_SMALL;
        let tip = type_scale::SMALL
            .el()
            .flex()
            .flex_col()
            .gap(px(2.))
            .px(px(8.))
            .py(px(4.))
            .bg(t.bg_overlay)
            .border_1()
            .border_color(t.border_default)
            .rounded(px(RADIUS_MD))
            .shadow(vec![t.shadow_overlay()])
            .text_color(t.text_primary)
            .children(self.message.clone())
            .child(
                div()
                    .font_family(code.family())
                    .text_size(px(code.size))
                    .line_height(px(code.line))
                    .whitespace_nowrap()
                    .child(self.destination.clone()),
            );
        crate::fade::fade_in("tip-fade", tip)
    }
}

fn destination_tip(message: Option<String>, destination: &str, cx: &mut App) -> AnyView {
    let destination = fit_tip(destination, cx).into();
    let message = message.map(SharedString::from);
    cx.new(|_| DestinationTip {
        message,
        destination,
    })
    .into()
}

/// Every text view of a Markdown view: its text, Acta's extensions, and
/// the link hook, handler and tooltip that route through [`activate`].
fn text_view(
    id: ElementId,
    text: SharedString,
    headings: Option<HeadingBounds>,
    prep: &Arc<Prepared>,
    env: &Arc<Env>,
) -> TextView {
    let revision = text_hash(&text) ^ u64::from(env.links.ready);
    let (links, tips, menus) = (env.links.clone(), env.links.clone(), env.links.clone());
    let source = text.clone();
    let view = TextView::markdown(id, text)
        .style(env.style.clone())
        .markdown_extensions(extensions(prep, env, false).parser_revision(revision))
        // Web, mail, anchors, and paths of the folder (they open in the file
        // viewer); a link of another scheme reads as plain text and its
        // tooltip says why.
        .link(|link, _| {
            Some(match policy::classify_link(&link.url) {
                LinkTarget::Blocked => link.clone().look(LinkLook::Inert),
                _ => link.clone(),
            })
        })
        .on_link_click(move |url, event, window, cx| activate(&links, url, event, window, cx))
        .link_tooltip(move |url, _, cx| link_tip(&tips, url, cx))
        .selection_format(SelectionFormat::Source)
        .when_some(headings, TextView::heading_bounds)
        .on_link_menu(move |url, at, window, cx| {
            open_menu(&menus, Some(url.clone()), at, window, cx)
        });
    let ticks = env.links.clone();
    if ticks.whole.is_none() {
        return view;
    }
    view.on_task_toggle(move |event, window, cx| ticks.ticked(&source, event, window, cx))
}

/// The tooltip of a link: its destination, and why it does not open if it
/// does not.
fn link_tip(links: &Links, url: &str, cx: &mut App) -> AnyView {
    let locale = settings::locale(cx);
    let message = match policy::classify_link(url) {
        LinkTarget::Blocked => Some(text(locale, Key::MdLinkBlocked)),
        LinkTarget::Anchor(slug) if links.lost(&slug, cx) => Some(tr(
            locale,
            Key::MdAnchorMissing,
            &[("slug", Arg::Text(&slug))],
        )),
        _ => None,
    };
    destination_tip(message, &link_destination(url), cx)
}

/// Every nested list's rendering context: the same extensions and the
/// same [`activate`]. Links that do not open were claimed as plain text
/// when the list was parsed, since a context has no link hook.
fn render_context(
    prep: &Arc<Prepared>,
    source: impl Into<SharedString>,
    env: &Arc<Env>,
) -> RenderContext {
    let links = env.links.clone();
    let context = RenderContext::new(env.style.clone())
        .with_markdown_extensions(Arc::new(extensions(prep, env, true)))
        .with_body_font_size(px(env.role().size()))
        .on_link_click(move |url, event, window, cx| activate(&links, url, event, window, cx));
    let ticks = env.links.clone();
    if ticks.whole.is_none() {
        return context;
    }
    let source = source.into();
    context.on_task_toggle(move |event, window, cx| ticks.ticked(&source, event, window, cx))
}

/// The destination a link's tooltip shows: a web address normalised, its
/// host in ASCII.
fn link_destination(url: &str) -> String {
    match policy::classify_link(url) {
        LinkTarget::Web { url, .. } => url,
        _ => url.to_string(),
    }
}

impl RenderOnce for MarkdownView {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        listen_for_highlights(cx);
        let tokens = &self.tokens;
        let role = if self.document {
            type_scale::DOCUMENT
        } else {
            type_scale::READING
        };
        let root = div()
            .w_full()
            .font_family(role.family())
            .text_size(px(role.size()))
            .line_height(px(role.line()))
            .text_color(tokens.text_primary);
        let key = ElementId::NamedInteger("md-view".into(), text_hash(&format!("{:?}", self.id)));
        let state = window.use_keyed_state(key, cx, |_, _| ViewState::default());
        // Too deeply nested to parse safely, or a text markdown-rs panics
        // on (or not checked yet): the text as it is. The check runs
        // before `TextView` parses anything.
        if policy::too_deep(&self.text) || !parse_guard(&self.text, &state, cx) {
            return root
                .when(self.document, |d| d.max_w(px(ui::document_measure())))
                .flex()
                .flex_col()
                .children(self.text.lines().map(|line| div().child(line.to_string())));
        }
        let (prep, ready) = facts(&self.text, &state, cx);
        let (anchors, headings) = self.anchors.unzip();
        let tasks = self.tasks.is_some();
        state.update(cx, |s, _| {
            s.anchors = anchors;
            s.tasks = self.tasks;
        });
        let mut style = text_style(tokens, self.document);
        if self.part {
            style = style.with_rhythm(BlockRhythm {
                first_heading: Pixels::ZERO,
                ..rhythm(tokens, self.document)
            });
        }
        let env = Arc::new(Env {
            tokens: tokens.clone(),
            style,
            document: self.document,
            project: self.project,
            links: Links {
                state: state.downgrade(),
                prep: prep.clone(),
                ready,
                base: self.base.clone(),
                mod_only: false,
                line: 0,
                whole: tasks.then(|| self.text.clone()),
            },
        });
        let notes = notes(&self.id, &prep, &env);
        let popover = warning_popover(&state, tokens, cx);
        let menu = text_menu(&state, tokens, cx);
        let links = env.links.clone();
        root.child(text_view(self.id, self.text, headings, &prep, &env))
            .children(notes)
            .children(popover)
            .children(menu)
            // Over a selection; elsewhere the page has its own menu, or
            // none.
            .on_mouse_down(MouseButton::Right, move |event, window, cx| {
                if TextSelection::has_selection(window, cx) {
                    cx.stop_propagation();
                    open_menu(&links, None, event.position, window, cx);
                }
            })
    }
}

/// What the editor draws its rendered blocks with (md_editor): the style,
/// extensions and link policy of reading, block by block, with links that
/// open only with `Mod` held. Each block is parsed on its own (with the
/// text's definitions after it), so a long text never goes through one
/// parse on the UI thread.
#[derive(Clone)]
pub(crate) struct Kit {
    env: Arc<Env>,
}

/// The state the editor's links share (the deceptive-link popover).
pub(crate) fn link_host(cx: &mut App) -> Entity<ViewState> {
    cx.new(|_| ViewState::default())
}

/// The deceptive-link popover of an editor's links, when open.
pub(crate) fn link_warning(
    host: &Entity<ViewState>,
    tokens: &Tokens,
    cx: &App,
) -> Option<AnyElement> {
    warning_popover(host, tokens, cx)
}

impl Kit {
    pub(crate) fn new(
        tokens: &Tokens,
        document: bool,
        project: Option<ProjectId>,
        host: &Entity<ViewState>,
    ) -> Self {
        Kit {
            env: Arc::new(Env {
                tokens: tokens.clone(),
                style: text_style(tokens, document),
                document,
                project,
                links: Links {
                    state: host.downgrade(),
                    prep: Arc::default(),
                    ready: true,
                    base: None,
                    mod_only: true,
                    line: 0,
                    whole: None,
                },
            }),
        }
    }

    /// The type role of the text (`type.reading` or `type.document`).
    pub(crate) fn role(&self) -> type_scale::TypeRole {
        self.env.role()
    }

    /// The block tree of `source` with Acta's extensions, or `None` for a
    /// text the parse guard refuses (drawn as plain text).
    pub(crate) fn parse(&self, source: &str) -> Option<(Vec<BlockNode>, Facts)> {
        if policy::too_deep(source) || !policy::parse_check(source) {
            return None;
        }
        let prep = Arc::new(policy::prepare(source));
        let ext = extensions(&prep, &self.with_prep(&prep), true);
        let blocks = editor_host::parse_markdown(source, Arc::new(ext)).ok()?;
        Some((blocks, Facts(prep)))
    }

    fn with_prep(&self, prep: &Arc<Prepared>) -> Arc<Env> {
        self.env.with_links(Links {
            prep: prep.clone(),
            ..self.env.links.clone()
        })
    }

    /// The context a parsed block renders with. The editor ticks its tasks
    /// itself.
    pub(crate) fn context(&self, facts: &Facts) -> RenderContext {
        render_context(&facts.0, "", &self.with_prep(&facts.0))
    }
}

/// The facts of a block's text (links, footnotes) its rendering needs.
#[derive(Clone, Default)]
pub(crate) struct Facts(Arc<Prepared>);

/// The extensions with Acta's renderers (`nested`: see
/// [`parse::extensions`]).
fn extensions(prep: &Arc<Prepared>, env: &Arc<Env>, nested: bool) -> MarkdownExtensions {
    let image_env = env.clone();
    let fnref_env = env.clone();
    let fnref_prep = prep.clone();
    let mut ext = parse::extensions(
        prep,
        parse::Renderers {
            image: Some(Arc::new(move |node, context, window, cx| {
                render_image(node, context, &image_env, window, cx)
            })),
            fnref: Some(Arc::new(move |node, context, window, cx| {
                render_fnref(node, context, &fnref_prep, &fnref_env, window, cx)
            })),
            plain_link: Some(Arc::new(|node, _, _, _| render_plain_link(node))),
        },
        nested,
    );
    let code_env = env.clone();
    let figure_env = env.clone();
    let list_env = env.clone();
    let list_prep = prep.clone();
    ext = ext
        .block_renderer(parse::CODE, move |node, window, cx| {
            render_code(node, &code_env, window, cx)
        })
        .block_renderer(parse::FIGURE, move |node, window, cx| {
            render_figure(node, &figure_env, window, cx)
        })
        .block_renderer(parse::HIDDEN, |_, _, _| div())
        .block_renderer(parse::LIST, move |node, window, cx| {
            render_list(node, &list_prep, &list_env, window, cx)
        });
    let t = &env.tokens;
    for (name, (key, glyph, color)) in parse::ALERTS.into_iter().zip([
        (Key::MdAlertNote, Icon::Info, t.text_secondary),
        (Key::MdAlertTip, Icon::Lightbulb, t.text_secondary),
        (
            Key::MdAlertImportant,
            Icon::MessageSquareWarning,
            t.text_secondary,
        ),
        (Key::MdAlertWarning, Icon::TriangleAlert, t.warning),
        (Key::MdAlertCaution, Icon::OctagonAlert, t.danger),
    ]) {
        let tokens = env.tokens.clone();
        ext = ext.block_surface(name, move |_, cx| {
            let word = text(settings::locale(cx), key);
            div()
                .relative()
                .flex()
                .flex_col()
                .pl(px(16.))
                .text_color(tokens.text_secondary)
                .child(quote_rule(quote(&tokens)))
                .child(
                    type_scale::UI_STRONG
                        .el()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(8.))
                        .pb(px(4.))
                        .text_color(tokens.text_secondary)
                        .child(icon(glyph, 14., color))
                        .child(word),
                )
        });
    }
    ext
}

/// The colours of a code block's chrome (label, Copy, scrollbar): Monokai's
/// own on its dark block, the theme's in light.
struct Chrome {
    label: gpui::Hsla,
    icon: gpui::Hsla,
    icon_hover: gpui::Hsla,
    hover: gpui::Hsla,
    pressed: gpui::Hsla,
    thumb: Option<gpui::Hsla>,
}

impl Chrome {
    fn of(env: &Env) -> Self {
        let t = &env.tokens;
        if env.dark() {
            let fg = t.syntax_monokai_fg;
            Chrome {
                label: t.syntax_monokai_line_number,
                icon: t.syntax_monokai_line_number,
                icon_hover: fg,
                hover: fg.opacity(0.10),
                pressed: fg.opacity(0.16),
                thumb: Some(fg),
            }
        } else {
            Chrome {
                label: t.text_tertiary,
                icon: t.text_secondary,
                icon_hover: t.text_primary,
                hover: t.fill_hover,
                pressed: t.fill_pressed,
                thumb: None,
            }
        }
    }
}

/// How far `Left` and `Right` scroll a code block.
const CODE_STEP: f32 = 48.;

/// Code blocks: `type.code` 13 / 20 in Monokai (classic on its dark block
/// in the dark theme, darkened on `bg.sunken` in light), padding 12 x 16,
/// radius 8; never wraps, scrolls sideways inside the block; the label and
/// Copy show on hover or keyboard focus (components-editor.md 5, Code).
fn render_code(node: &MarkdownNode, env: &Env, window: &mut Window, cx: &mut App) -> AnyElement {
    let Some(data) = node.data::<CodeData>() else {
        return div().into_any_element();
    };
    let t = &env.tokens;
    let start = node.source_range().map_or(0, |r| r.start);
    let scroll = window
        .use_keyed_state(("md-code-scroll", start), cx, |_, _| ScrollHandle::new())
        .read(cx)
        .clone();
    let copied = window.use_keyed_state(("md-code-copied", start), cx, |_, _| false);
    let focus = window
        .use_keyed_state(("md-code-focus", start), cx, |_, cx| cx.focus_handle())
        .read(cx)
        .clone();
    let is_copied = *copied.read(cx);
    let shown = is_copied || focus.is_focused(window);
    // Highlighting runs on the worker: plain text until its runs land,
    // then the worker's notice redraws the window.
    let highlights: Vec<(Range<usize>, HighlightStyle)> = data
        .lang
        .as_deref()
        .and_then(|lang| highlight::runs(&data.code, lang))
        .unwrap_or_default()
        .iter()
        .map(|(range, role)| (range.clone(), role_style(*role, t)))
        .collect();
    let group: SharedString = format!("md-code-{start}").into();
    let locale = settings::locale(cx);
    let code = data.code.clone();
    let chrome_colors = Chrome::of(env);
    let (icon_hover, hover, pressed) = (
        chrome_colors.icon_hover,
        chrome_colors.hover,
        chrome_colors.pressed,
    );
    let copy_group: SharedString = format!("md-code-copy-{start}").into();
    let copy = ui::focusable(
        div()
            .id(copy_group.clone())
            .group(copy_group.clone())
            .track_focus(&focus)
            .flex()
            .items_center()
            .justify_center()
            .size(px(24.))
            .rounded(px(RADIUS_SM))
            .hover(move |s| s.bg(hover))
            .active(move |s| s.bg(pressed))
            .child(
                icon(
                    if is_copied { Icon::Check } else { Icon::Copy },
                    14.,
                    chrome_colors.icon,
                )
                .group_hover(copy_group, move |s| s.text_color(icon_hover)),
            ),
        t,
        false,
    )
    .tooltip(ui::tip(text(
        locale,
        if is_copied {
            Key::CommonCopied
        } else {
            Key::MdCopyCode
        },
    )))
    // With the focus here, an overflowing block scrolls by keyboard
    // (components-editor.md 5, Long content).
    .on_key_down({
        let scroll = scroll.clone();
        move |event: &KeyDownEvent, window, cx| {
            let step = match event.keystroke.key.as_str() {
                "left" => CODE_STEP,
                "right" => -CODE_STEP,
                _ => return,
            };
            let hidden = scroll.max_offset().x;
            if event.keystroke.modifiers.modified() || hidden <= Pixels::ZERO {
                return;
            }
            cx.stop_propagation();
            let at = scroll.offset();
            let x = (at.x + px(step)).clamp(-hidden, Pixels::ZERO);
            scroll.set_offset(gpui::point(x, at.y));
            window.refresh();
        }
    })
    .on_click(move |_, _, cx| {
        cx.write_to_clipboard(ClipboardItem::new_string(code.clone()));
        let copied = copied.clone();
        copied.update(cx, |c, cx| {
            *c = true;
            cx.notify();
        });
        cx.spawn(async move |cx| {
            cx.background_executor()
                .timer(Duration::from_millis(1500))
                .await;
            copied.update(cx, |c, cx| {
                *c = false;
                cx.notify();
            });
        })
        .detach();
    });
    let chrome = div()
        .absolute()
        .top(px(4.))
        .right(px(4.))
        .flex()
        .flex_row()
        .items_center()
        .gap(px(4.))
        .p(px(4.))
        .rounded(px(RADIUS_MD))
        .bg(t.syntax_monokai_bg)
        .when(!shown, |c| {
            c.invisible().group_hover(group.clone(), |s| s.visible())
        })
        .children(data.label.clone().map(|label| {
            type_scale::SMALL
                .el()
                .max_w(px(160.))
                .overflow_hidden()
                .text_ellipsis()
                .whitespace_nowrap()
                .text_color(chrome_colors.label)
                .child(label)
        }))
        .child(copy);
    let thumb = chrome_colors.thumb;
    let block = div()
        .id(("md-code", start))
        .group(group)
        .relative()
        .w_full()
        .rounded(px(RADIUS_MD))
        .bg(t.syntax_monokai_bg)
        .child(
            div()
                .id(("md-code-x", start))
                .w_full()
                .flex()
                .flex_row()
                .overflow_hidden()
                .track_scroll(&scroll)
                .child(
                    div()
                        .flex_none()
                        .px(px(16.))
                        .py(px(12.))
                        .font_family(FONT_MONO)
                        .text_size(px(type_scale::CODE.size))
                        .line_height(px(type_scale::CODE.line))
                        .font_weight(FontWeight::NORMAL)
                        .text_color(t.syntax_monokai_fg)
                        .whitespace_nowrap()
                        .child(StyledText::new(data.code.clone()).with_highlights(highlights)),
                ),
        )
        .child(ScrollableMask::new(Axis::Horizontal, &scroll).id(("md-code-mask", start)))
        .child(
            div().absolute().inset_0().child(
                Scrollbar::horizontal(&scroll)
                    .id(("md-code-bar", start))
                    .mode(ScrollbarMode::Always)
                    .when_some(thumb, |bar, fg| {
                        bar.styles(|s| {
                            s.thumb(|th| th.bg(fg.opacity(0.30)))
                                .thumb_hover(|th| th.bg(fg.opacity(0.45)))
                        })
                    }),
            ),
        )
        .child(chrome);
    if !env.document {
        return block.into_any_element();
    }
    // At the measure, or as wide as its longest line up to its region's
    // width: the column is as wide as the wider of the two.
    div()
        .w_full()
        .flex()
        .flex_row()
        .child(
            div()
                .flex()
                .flex_col()
                .min_w_0()
                .max_w_full()
                .child(div().w(px(ui::document_measure())).max_w_full())
                .child(block),
        )
        .into_any_element()
}

/// [`role_style`] for the file viewer.
pub(crate) fn code_role_style(role: Role, t: &Tokens) -> HighlightStyle {
    role_style(role, t)
}

/// Tabs to spaces at 4-column stops.
pub(crate) fn expand_tabs(code: &str) -> String {
    highlight::expand_tabs(code)
}

/// Opens a path named in a text (a relative link, `` `src/main.rs` ``)
/// from the folder of the followed page, or from the directory of the file
/// it is in (`Some(base)`, a file in the viewer): the file viewer and the
/// Files view (PLAN, Deliverables in the folder). Set by the workbench.
pub(crate) type OpenPath = dyn Fn(&str, Option<&str>, &mut Window, &mut App);

pub(crate) struct PathOpener(pub Arc<OpenPath>);

impl gpui::Global for PathOpener {}

fn open_path(path: &str, base: Option<&str>, window: &mut Window, cx: &mut App) {
    if let Some(opener) = cx.try_global::<PathOpener>() {
        let opener = opener.0.clone();
        opener(path, base, window, cx);
    }
}

/// The Monokai colour of a role; storage and support types and
/// parameters in the bundled JetBrains Mono NL Italic, as classic Monokai
/// sets them; never bold (components-editor.md 5, Code).
fn role_style(role: Role, t: &Tokens) -> HighlightStyle {
    let color = match role {
        Role::Keyword | Role::Removed => t.syntax_monokai_keyword,
        Role::String => t.syntax_monokai_string,
        Role::Constant => t.syntax_monokai_constant,
        Role::Function | Role::Added => t.syntax_monokai_function,
        Role::Type => t.syntax_monokai_type,
        Role::Parameter => t.syntax_monokai_parameter,
        Role::Comment | Role::Hunk => t.syntax_monokai_comment,
    };
    HighlightStyle {
        color: Some(color),
        font_style: role.italic().then_some(FontStyle::Italic),
        ..HighlightStyle::default()
    }
}

/// A nested ordered list, drawn as a list of its own so it counts in
/// numbers at every depth.
fn render_list(
    node: &MarkdownNode,
    prep: &Arc<Prepared>,
    env: &Arc<Env>,
    window: &mut Window,
    cx: &mut App,
) -> AnyElement {
    let Some(data) = node.data::<ListData>() else {
        return div().into_any_element();
    };
    let env = env.with_links(Links {
        line: env.links.line + data.line,
        ..env.links.clone()
    });
    let context = render_context(prep, data.source.clone(), &env);
    let blocks = [&data.block];
    let list = data
        .block
        .render(0, FlowPosition::at(&blocks, 0, true), &context, window, cx);
    // Its boxes and links are counted from its own start: an id of its own
    // keeps them from those of the list around it.
    let start = node.source_range().map_or(0, |r| r.start);
    div()
        .id(("md-list", start))
        .w_full()
        .child(list)
        .into_any_element()
}

/// A link of a nested list that does not open: its text, with its
/// destination (and why it does not open) as tooltip.
fn render_plain_link(node: &MarkdownNode) -> Option<InlineElement> {
    let data = node.data::<PlainLinkData>()?;
    let start = node.source_range().map_or(0, |r| r.start);
    let blocked = matches!(policy::classify_link(&data.dest), LinkTarget::Blocked);
    let dest = data.dest.clone();
    Some(InlineElement::new(
        div()
            .id(("md-plain-link", start))
            .child(node.as_text().to_string())
            .tooltip(move |_, cx| {
                let message = blocked.then(|| text(settings::locale(cx), Key::MdLinkBlocked));
                destination_tip(message, &dest, cx)
            }),
    ))
}

/// What an image's destination shows.
enum Shown {
    /// An image attached in the project, its files, and its size in pixels.
    File(Rc<(Attachment, Vec<Attachment>)>, (f32, f32)),
    /// Not known yet.
    Reading,
    /// The quiet line, with the reason its tooltip gives.
    Not(Key, Option<AttachmentId>),
}

fn shown_image(data: &ImageData, project: Option<ProjectId>, cx: &mut App) -> Shown {
    let ImageSource::Attachment(id) = policy::classify_image(&data.dest) else {
        return Shown::Not(Key::MdImageBlocked, None);
    };
    let id = AttachmentId(id);
    let look = match project {
        Some(project) => md_images::file(project, id, cx),
        None => md_images::Look::Missing,
    };
    match look {
        md_images::Look::Reading => Shown::Reading,
        md_images::Look::Missing => Shown::Not(Key::MdImageMissing, Some(id)),
        md_images::Look::File(file) => match file.0.pixels {
            Some((w, h))
                if file.0.kind == FileKind::Image
                    && w > 0
                    && h > 0
                    && !md_images::failed(id, cx) =>
            {
                Shown::File(file, (w as f32, h as f32))
            }
            _ => Shown::Not(Key::MdImageUndecodable, Some(id)),
        },
    }
}

/// Opens the viewer on an attached image.
fn view_file(file: &(Attachment, Vec<Attachment>), at: Point<Pixels>, cx: &mut App) {
    if let Some(files) = crate::attach_ui::hub(cx) {
        files.update(cx, |files, cx| files.activate(&file.0, &file.1, at, cx));
    }
}

/// The widest box of an image of `size` pixels: its own size, at most 480
/// tall. The column narrows it further, its shape kept.
fn figure_width((w, h): (f32, f32)) -> f32 {
    w.min(FIGURE_HEIGHT * w / h)
}

const FIGURE_HEIGHT: f32 = 480.;

/// An attached image alone in its paragraph (components-editor.md 5,
/// Images). Its box has its final size at once; the picture is read when
/// the box comes near the view.
fn render_figure(node: &MarkdownNode, env: &Env, window: &mut Window, cx: &mut App) -> AnyElement {
    let Some(data) = node.data::<ImageData>() else {
        return div().into_any_element();
    };
    let start = node.source_range().map_or(0, |r| r.start);
    let (file, size) = match shown_image(data, env.project, cx) {
        Shown::File(file, size) => (file, size),
        Shown::Reading => return div().h(px(env.role().line())).into_any_element(),
        Shown::Not(why, id) => {
            let line = quiet_image(start, data, why, id, env, cx);
            return div().flex().child(line).into_any_element();
        }
    };
    let t = &env.tokens;
    let focus = window
        .use_keyed_state(("md-figure-focus", start), cx, |_, cx| cx.focus_handle())
        .read(cx)
        .clone();
    let (drawn, links) = (file.clone(), env.links.clone());
    let alt = data.alt.trim().to_string();
    let figure = ui::focusable(
        div()
            .id(("md-figure", start))
            .track_focus(&focus)
            .relative()
            .w(px(figure_width(size)))
            .max_w_full()
            .aspect_ratio(size.0 / size.1)
            .rounded(px(RADIUS_MD))
            .bg(t.bg_sunken)
            .cursor_pointer()
            .child(
                gpui::canvas(
                    move |bounds, window, cx| {
                        let near = window.viewport_size().height;
                        let view = window.content_mask().bounds;
                        let away = bounds.top() > view.bottom() + near
                            || bounds.bottom() < view.top() - near;
                        if away {
                            return None;
                        }
                        match md_images::picture(&drawn.0, cx) {
                            md_images::Picture::Ready(image) => Some(image),
                            _ => None,
                        }
                    },
                    |bounds, image, window, _| {
                        if let Some(image) = image {
                            let radii = gpui::Corners::all(px(RADIUS_MD));
                            let _ = window.paint_image(bounds, bounds, radii, image, 0, false);
                        }
                    },
                )
                .absolute()
                .size_full(),
            ),
        t,
        false,
    )
    .when(!alt.is_empty(), |el| el.tooltip(ui::tip(alt)))
    .on_click(move |event, _, cx| {
        if links.opens(event, cx) {
            cx.stop_propagation();
            view_file(&file, event.position(), cx);
        }
    });
    // Its width is its own, not the column's.
    div().w_full().flex().child(figure).into_any_element()
}

/// An image inside a line of text: the chip of an attached image, or the
/// quiet line. Nothing is ever fetched.
fn render_image(
    node: &MarkdownNode,
    _: &InlineRenderContext,
    env: &Env,
    _: &mut Window,
    cx: &mut App,
) -> Option<InlineElement> {
    let data = node.data::<ImageData>()?;
    let start = node.source_range().map_or(0, |r| r.start);
    let t = &env.tokens;
    let file = match shown_image(data, env.project, cx) {
        Shown::File(file, _) => Some(file),
        Shown::Reading => None,
        Shown::Not(why, id) => {
            // On the baseline of the text around it: Inter's ascent and
            // descent are 0.969 and 0.242 of its size.
            let small = type_scale::SMALL;
            let baseline = small.line / 2. + small.size * (0.969 - 0.242) / 2.;
            let line = quiet_image(start, data, why, id, env, cx);
            return Some(InlineElement::new(line).with_baseline(px(baseline)));
        }
    };
    let label = match (data.alt.trim(), &file) {
        ("", Some(file)) => file.0.name.clone(),
        (alt, _) => alt.to_string(),
    };
    let (hover, links) = (t.fill_hover, env.links.clone());
    let chip = type_scale::SMALL
        .el()
        .id(("md-image", start))
        .flex()
        .flex_row()
        .items_center()
        .gap(px(4.))
        .h(px(24.))
        .max_w(px(320.))
        .px(px(8.))
        .rounded(px(RADIUS_SM))
        .border_1()
        .border_color(t.border_default)
        .text_color(t.text_primary)
        .child(icon(Icon::Image, 14., t.text_secondary))
        .child(div().min_w_0().truncate().child(label))
        .when_some(file, |chip, file| {
            let name = file.0.name.clone();
            ui::focusable(chip, t, false)
                .cursor_pointer()
                .hover(move |s| s.bg(hover))
                .tooltip(ui::tip(name))
                .on_click(move |event, _, cx| {
                    if links.opens(event, cx) {
                        cx.stop_propagation();
                        view_file(&file, event.position(), cx);
                    }
                })
        });
    Some(InlineElement::new(chip))
}

/// The quiet line of components-editor.md 5 (Images) in place of an image
/// that is not shown: `image-off` and the alt text in `text.secondary`,
/// `type.small`; a web image's line is a link to its address, under the
/// Links rules.
fn quiet_image(
    start: usize,
    data: &ImageData,
    why: Key,
    id: Option<AttachmentId>,
    env: &Env,
    cx: &App,
) -> Stateful<Div> {
    let t = &env.tokens;
    let locale = settings::locale(cx);
    let alt = if data.alt.trim().is_empty() {
        text(locale, Key::MdImage)
    } else {
        data.alt.clone()
    };
    let web = match policy::classify_image(&data.dest) {
        ImageSource::Web(_) => Some(data.dest.clone()),
        ImageSource::Attachment(_) | ImageSource::Other => None,
    };
    let dest = data.dest.clone();
    let links = env.links.clone();
    type_scale::SMALL
        .el()
        .id(("md-image", start))
        .flex()
        .flex_row()
        .items_center()
        .gap(px(4.))
        .text_color(t.text_secondary)
        .child(icon(Icon::ImageOff, 14., t.text_secondary))
        .child(alt)
        .tooltip(move |_, cx| {
            let locale = settings::locale(cx);
            let message = match id {
                Some(id) => tr(locale, why, &[("id", Arg::Text(&id.to_string()))]),
                None => text(locale, why),
            };
            destination_tip(Some(message), &dest, cx)
        })
        .when_some(web, |line, url| {
            line.cursor_pointer()
                .on_click(move |event, window, cx| activate(&links, &url, event, window, cx))
        })
}

/// A footnote reference: its number in `type.small` `accent`, raised 4;
/// its note as the tooltip.
fn render_fnref(
    node: &MarkdownNode,
    _: &InlineRenderContext,
    prep: &Prepared,
    env: &Env,
    _: &mut Window,
    _: &mut App,
) -> Option<InlineElement> {
    let FnRefData { number } = *node.data::<FnRefData>()?;
    let note = prep
        .notes
        .iter()
        .find(|n| n.number == number)
        .map(|n| policy::middle_truncate(&n.markdown, 200))
        .unwrap_or_default();
    let start = node.source_range().map_or(0, |r| r.start);
    let small = type_scale::SMALL;
    let el = div()
        .id(("md-fnref", start))
        .px(px(1.))
        .pb(px(4.))
        .font_family(small.family())
        .text_size(px(small.size))
        .line_height(px(small.line))
        .font_features(type_scale::tabular())
        .text_color(env.tokens.accent)
        .child(number.to_string())
        .tooltip(ui::tip(note));
    // The box reaches 4 below the glyphs; claiming its baseline 4 lower
    // than theirs raises the number by 4 (a baseline past the box falls
    // back to plain text).
    Some(InlineElement::new(el).with_baseline(px(small.line * 0.78 + 4.)))
}

/// The footnotes, out of the flow at the end of the text: a rule, then a
/// numbered list one step under the body in `text.secondary`, each note
/// a text view of its own built by [`text_view`].
fn notes(owner: &ElementId, prep: &Arc<Prepared>, env: &Arc<Env>) -> Option<Div> {
    if prep.notes.is_empty() {
        return None;
    }
    let t = &env.tokens;
    let (size, line) = if env.document { (15., 24.) } else { (14., 20.) };
    let mut list = div()
        .flex()
        .flex_col()
        .gap(px(4.))
        .text_size(px(size))
        .line_height(px(line))
        .text_color(t.text_secondary);
    for note in &prep.notes {
        let note_prep = Arc::new((*note.prepared).clone());
        let note_env = env.with_links(Links {
            prep: note_prep.clone(),
            whole: None,
            ..env.links.clone()
        });
        let id = ElementId::NamedInteger(format!("{owner:?}/note").into(), u64::from(note.number));
        list = list.child(
            div()
                .flex()
                .flex_row()
                .child(
                    div()
                        .flex_none()
                        .min_w(px(24.))
                        .pr(px(6.))
                        .text_right()
                        .font_features(type_scale::tabular())
                        .text_color(t.text_tertiary)
                        .child(format!("{}.", note.number)),
                )
                .child(div().flex_1().min_w_0().map(|body| {
                    // A note markdown-rs cannot parse safely draws as text.
                    if note.parses {
                        body.child(text_view(
                            id,
                            note.markdown.clone().into(),
                            None,
                            &note_prep,
                            &note_env,
                        ))
                    } else {
                        body.flex()
                            .flex_col()
                            .children(note.markdown.lines().map(|l| div().child(l.to_string())))
                    }
                })),
        );
    }
    Some(
        div()
            .w_full()
            .when(env.document, |d| d.max_w(px(ui::document_measure())))
            .pt(px(16.))
            .child(div().h(px(1.)).bg(t.border_subtle))
            .child(div().pt(px(16.)).child(list)),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A mocked opener: what each activation would open.
    fn opened(url: &str, left: bool, prep: &Prepared, ready: bool) -> Vec<String> {
        let mut opener = Vec::new();
        if let Action::Open(target) = decide(url, left, prep, ready) {
            opener.push(target);
        }
        opener
    }

    #[test]
    fn only_web_and_mail_open_and_only_on_a_left_click_or_enter() {
        let prep = Prepared::default();
        assert_eq!(
            opened("https://example.com", true, &prep, true),
            ["https://example.com/"]
        );
        assert_eq!(
            opened("mailto:alexandre@example.com", true, &prep, true),
            ["mailto:alexandre@example.com"]
        );
        for url in [
            "file:///C:/Windows",
            "javascript:alert(1)",
            "ms-settings:privacy",
            "src/main.rs",
            "#storage",
        ] {
            assert!(opened(url, true, &prep, true).is_empty(), "{url}");
        }
        assert!(opened("https://example.com", false, &prep, true).is_empty());
        // Until the text's check has run, no web link opens.
        assert!(opened("https://example.com", true, &prep, false).is_empty());
    }

    #[test]
    fn a_user_name_in_the_address_asks_first_on_any_text() {
        let prep = Prepared::default();
        assert_eq!(
            decide("https://github.com@evil.example/x", true, &prep, true),
            Action::Warn {
                url: "https://github.com@evil.example/x".into(),
                host: "evil.example".into()
            }
        );
    }

    #[test]
    fn a_disguised_link_asks_first() {
        let prep = policy::prepare("[github.com](https://evil.example/x)\n");
        assert_eq!(
            decide("https://evil.example/x", true, &prep, true),
            Action::Warn {
                url: "https://evil.example/x".into(),
                host: "evil.example".into()
            }
        );
    }

    #[test]
    fn a_figure_is_its_own_size_up_to_480_tall() {
        assert_eq!(figure_width((320., 200.)), 320.);
        assert_eq!(figure_width((1000., 2000.)), 240.);
        assert_eq!(figure_width((3000., 960.)), 1500.);
    }

    /// A page of one Markdown text, 600 wide and 400 high.
    struct Page {
        text: SharedString,
        scroll: ScrollHandle,
        clicks: Rc<RefCell<Vec<TaskClick>>>,
    }

    impl Render for Page {
        fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
            let clicks = self.clicks.clone();
            let on_task: OnTask =
                Rc::new(move |click: &TaskClick, _, _| clicks.borrow_mut().push(click.clone()));
            div()
                .id("page")
                .w(px(600.))
                .h(px(400.))
                .overflow_y_scroll()
                .track_scroll(&self.scroll)
                .child(
                    short("text", self.text.clone(), cx.global::<Tokens>())
                        .scroll(&self.scroll)
                        .tasks(on_task),
                )
        }
    }

    fn page<'a>(
        text: &str,
        cx: &'a mut gpui::TestAppContext,
    ) -> (Entity<Page>, &'a mut gpui::VisualTestContext) {
        cx.update(|cx| {
            acta_ui::init(cx);
            settings::init_for_test(cx);
            crate::theme::apply(Default::default(), cx);
        });
        let (page, cx) = cx.add_window_view(|_, _| Page {
            text: text.to_string().into(),
            scroll: ScrollHandle::new(),
            clicks: Rc::default(),
        });
        draw(cx);
        draw(cx);
        (page, cx)
    }

    fn draw(cx: &mut gpui::VisualTestContext) {
        cx.run_until_parked();
        cx.update(|window, cx| window.draw(cx).clear(cx));
    }

    #[gpui::test]
    fn a_slug_link_brings_its_heading_to_the_top(cx: &mut gpui::TestAppContext) {
        let filler = "Line by Alexandre.\n\n".repeat(30);
        let text = format!("[the end](#part-1)\n\n## Part\n\n{filler}## Part\n\n{filler}");
        let (page, cx) = page(&text, cx);
        cx.simulate_click(gpui::point(px(10.), px(10.)), gpui::Modifiers::default());
        draw(cx);
        let y = page.read_with(cx, |page, _| page.scroll.offset().y);
        // Thirty paragraphs of 24 and their gaps of 12 are over it.
        assert!(y < px(-1000.) && y > px(-1300.), "{y:?}");
    }

    #[gpui::test]
    fn a_click_on_a_task_says_its_line_at_every_depth(cx: &mut gpui::TestAppContext) {
        let text = "- [ ] one\n- [x] two\n\n1. first\n   1. [ ] nested\n   2. [ ] last\n";
        let (page, cx) = page(text, cx);
        for y in 0..60 {
            for x in 0..15 {
                let at = gpui::point(px(4. * x as f32 + 2.), px(4. * y as f32 + 2.));
                cx.simulate_click(at, gpui::Modifiers::default());
            }
        }
        let clicks = page.read_with(cx, |page, _| page.clicks.borrow().clone());
        let mut seen: Vec<_> = clicks
            .into_iter()
            .map(|c| (c.line, c.was, c.checked))
            .collect();
        seen.dedup();
        let lines: std::collections::BTreeSet<_> = seen.into_iter().collect();
        assert_eq!(
            lines.into_iter().collect::<Vec<_>>(),
            [
                (0, "- [ ] one".to_string(), true),
                (1, "- [x] two".to_string(), false),
                (4, "   1. [ ] nested".to_string(), true),
                (5, "   2. [ ] last".to_string(), true),
            ]
        );
    }

    /// Every text view and nested-list context of this module is built by
    /// the two helpers that route activation through `activate`: the
    /// main view, the notes and the nested lists alike.
    #[test]
    fn every_view_routes_links_through_activate() {
        let source = include_str!("markdown_view.rs");
        let body = &source[..source.find("#[cfg(test)]\nmod tests").expect("tests")];
        let count = |needle: &str| body.matches(needle).count();
        assert_eq!(count("TextView::markdown("), 1, "only text_view builds one");
        assert_eq!(
            count("RenderContext::new("),
            1,
            "only render_context builds one"
        );
        assert_eq!(count(".on_link_click("), 2);
        assert_eq!(
            count("activate(&links"),
            3,
            "text_view, render_context, image lines"
        );
        assert_eq!(count("cx.open_url("), 2, "activate, and the popover's Open");
        for caller in ["text_view(", "render_context("] {
            assert!(count(caller) >= 2, "{caller} is used");
        }
    }
}
