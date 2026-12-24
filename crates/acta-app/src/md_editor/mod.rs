//! The Markdown editor (docs/design/components-editor.md 5, The editor):
//! live preview on the Markdown source. The text renders as in reading,
//! except the blocks the caret or the selection touches, which show their
//! source, styled. The source string is the only model (`acta_editor`'s
//! [`Draft`]): every key is an edit of one byte range, so what Claude Code
//! wrote stays byte for byte as it was outside the edits.
//!
//! - [`MdEditor`] is the entity a page keeps: the draft, the caret's goal
//!   column, the composition of an input method, the background parse,
//!   and the overlays (selection bubble, link popover, context menu). Its
//!   API follows the `TextareaState` it replaces (`value`, `insert`,
//!   `set_selected_range`, `focus`, `InputEvent`), so dictation, drafts and
//!   attachments work on it as they did.
//! - [`element`] draws it: only the blocks in view (and a screen either
//!   side) are laid out; it keeps the caret's line in place when blocks
//!   above it change height; it hands the platform's input methods the
//!   active block's text and caret bounds.
//! - [`blocks`] is what is drawn: the block list from the draft's chunks,
//!   each block rendered by `markdown_view`'s kit or shown as its source.
//! - [`overlays`] holds the bubble, the link popover and the context menu,
//!   [`slash`] the slash menu.
//!
//! A long text is never parsed whole on the UI thread: a key reparses the
//! chunk it falls in, within a budget, and the rest is parsed off the UI
//! thread 150 ms after the last key (`acta_editor::chunks`).

mod blocks;
#[cfg(windows)]
mod clipboard_html;
mod element;
mod input;
mod overlays;
mod slash;

use std::cell::RefCell;
use std::ops::Range;
use std::rc::Rc;
use std::time::{Duration, Instant};

use acta_core::model::ProjectId;
use acta_editor::chunks::Budget;
use acta_editor::{Clipboard, Command, Draft, EditKind, KeyResult, ListKind, Mark, Selection};
use acta_ui::component::input::{Escape, InputEvent, Redo, Undo};
use gpui::{
    AnyElement, App, ClipboardItem, Context, Entity, EventEmitter, FocusHandle, Focusable,
    InteractiveElement as _, IntoElement, KeyBinding, ParentElement as _, Pixels, Render,
    ScrollHandle, SharedString, StatefulInteractiveElement as _, Styled as _, Task, WeakEntity,
    Window, actions, div,
};

use crate::markdown_view::{self, ViewState};
use crate::settings;
use crate::theme::Tokens;

pub use element::MdEditorElement;
pub(crate) use overlays::label as format_label;
use slash::SlashKey;

actions!(
    md_editor,
    [
        MoveLeft,
        MoveRight,
        MoveUp,
        MoveDown,
        SelectLeft,
        SelectRight,
        SelectUp,
        SelectDown,
        WordLeft,
        WordRight,
        SelectWordLeft,
        SelectWordRight,
        LineStart,
        LineEnd,
        SelectLineStart,
        SelectLineEnd,
        TextStart,
        TextEnd,
        SelectTextStart,
        SelectTextEnd,
        PageUp,
        PageDown,
        SelectPageUp,
        SelectPageDown,
        Backspace,
        Delete,
        DeleteWordLeft,
        DeleteWordRight,
        NewParagraph,
        LineBreak,
        IndentItem,
        OutdentItem,
        SelectAll,
        Copy,
        Cut,
        Paste,
        PastePlain,
        Bold,
        Italic,
        InlineCode,
        Strike,
        Link,
        Heading1,
        Heading2,
        Heading3,
        TextBlock,
        Bullets,
        Numbers,
        Tasks,
        Quote,
        ToggleSource,
        ContextMenu,
        Save,
    ]
);

/// The key context of the editor: these keys win over the global map
/// while an editor has focus (components-editor.md 5, Keys inside the
/// editor; interaction.md 6.1).
pub const CONTEXT: &str = "MdEditor";

/// Binds the editor's keys.
pub fn init(cx: &mut App) {
    cx.bind_keys(bindings(cfg!(target_os = "macos")));
}

/// The editor's keys on macOS (`mac`) or Windows and Linux.
pub fn bindings(mac: bool) -> Vec<KeyBinding> {
    let c = Some(CONTEXT);
    let m = |macos: &'static str, other: &'static str| if mac { macos } else { other };
    let mut out = vec![
        KeyBinding::new("left", MoveLeft, c),
        KeyBinding::new("right", MoveRight, c),
        KeyBinding::new("up", MoveUp, c),
        KeyBinding::new("down", MoveDown, c),
        KeyBinding::new("shift-left", SelectLeft, c),
        KeyBinding::new("shift-right", SelectRight, c),
        KeyBinding::new("shift-up", SelectUp, c),
        KeyBinding::new("shift-down", SelectDown, c),
        KeyBinding::new(m("alt-left", "ctrl-left"), WordLeft, c),
        KeyBinding::new(m("alt-right", "ctrl-right"), WordRight, c),
        KeyBinding::new(m("alt-shift-left", "ctrl-shift-left"), SelectWordLeft, c),
        KeyBinding::new(m("alt-shift-right", "ctrl-shift-right"), SelectWordRight, c),
        KeyBinding::new("home", LineStart, c),
        KeyBinding::new("end", LineEnd, c),
        KeyBinding::new("shift-home", SelectLineStart, c),
        KeyBinding::new("shift-end", SelectLineEnd, c),
        KeyBinding::new(m("cmd-up", "ctrl-home"), TextStart, c),
        KeyBinding::new(m("cmd-down", "ctrl-end"), TextEnd, c),
        KeyBinding::new(m("cmd-shift-up", "ctrl-shift-home"), SelectTextStart, c),
        KeyBinding::new(m("cmd-shift-down", "ctrl-shift-end"), SelectTextEnd, c),
        KeyBinding::new("pageup", PageUp, c),
        KeyBinding::new("pagedown", PageDown, c),
        KeyBinding::new("shift-pageup", SelectPageUp, c),
        KeyBinding::new("shift-pagedown", SelectPageDown, c),
        KeyBinding::new("backspace", Backspace, c),
        KeyBinding::new("shift-backspace", Backspace, c),
        KeyBinding::new("delete", Delete, c),
        KeyBinding::new(m("alt-backspace", "ctrl-backspace"), DeleteWordLeft, c),
        KeyBinding::new(m("alt-delete", "ctrl-delete"), DeleteWordRight, c),
        KeyBinding::new("enter", NewParagraph, c),
        KeyBinding::new("shift-enter", LineBreak, c),
        KeyBinding::new("tab", IndentItem, c),
        KeyBinding::new("shift-tab", OutdentItem, c),
        KeyBinding::new(m("cmd-enter", "ctrl-enter"), Save, c),
        KeyBinding::new(m("cmd-a", "ctrl-a"), SelectAll, c),
        KeyBinding::new(m("cmd-c", "ctrl-c"), Copy, c),
        KeyBinding::new(m("cmd-x", "ctrl-x"), Cut, c),
        KeyBinding::new(m("cmd-v", "ctrl-v"), Paste, c),
        KeyBinding::new(m("cmd-shift-v", "ctrl-shift-v"), PastePlain, c),
        KeyBinding::new(m("cmd-z", "ctrl-z"), Undo, c),
        KeyBinding::new(m("cmd-shift-z", "ctrl-shift-z"), Redo, c),
        KeyBinding::new(m("cmd-b", "ctrl-b"), Bold, c),
        KeyBinding::new(m("cmd-i", "ctrl-i"), Italic, c),
        KeyBinding::new(m("cmd-e", "ctrl-e"), InlineCode, c),
        KeyBinding::new(m("cmd-k", "ctrl-k"), Link, c),
        KeyBinding::new(m("cmd-shift-1", "ctrl-shift-1"), Heading1, c),
        KeyBinding::new(m("cmd-shift-2", "ctrl-shift-2"), Heading2, c),
        KeyBinding::new(m("cmd-shift-3", "ctrl-shift-3"), Heading3, c),
        KeyBinding::new(m("cmd-shift-7", "ctrl-shift-7"), Numbers, c),
        KeyBinding::new(m("cmd-shift-8", "ctrl-shift-8"), Bullets, c),
        KeyBinding::new(m("cmd-shift-9", "ctrl-shift-9"), Tasks, c),
        KeyBinding::new(m("cmd-shift-m", "ctrl-shift-m"), ToggleSource, c),
        KeyBinding::new("shift-f10", ContextMenu, c),
        KeyBinding::new("menu", ContextMenu, c),
        KeyBinding::new("escape", Escape, c),
    ];
    if mac {
        out.push(KeyBinding::new("cmd-left", LineStart, c));
        out.push(KeyBinding::new("cmd-right", LineEnd, c));
    } else {
        out.push(KeyBinding::new("ctrl-y", Redo, c));
    }
    out
}

/// One edit of the text, as dictation follows them (the `InputEditsEvent`
/// of acta-ui's input, which this editor replaces).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct EditInfo {
    pub start_byte: usize,
    pub old_end_byte: usize,
    pub new_end_byte: usize,
}

/// The edits of one change, in order.
#[derive(Clone, Debug)]
pub struct EditsEvent(Vec<EditInfo>);

impl EditsEvent {
    pub fn edits(&self) -> &[EditInfo] {
        &self.0
    }
}

/// An input method's text being composed: drawn inline at `at`, not in the
/// draft until the input method commits it (components-editor.md 5, Caret
/// and composition).
#[derive(Clone, Debug, Default)]
struct Composition {
    at: usize,
    text: String,
    /// The input method's selection inside `text`.
    selected: Option<Range<usize>>,
}

/// A selection being made with the pointer.
#[derive(Clone, Debug)]
struct Drag {
    /// Where it started, and by what (1 char, 2 words, 3 blocks).
    anchor: Range<usize>,
    unit: usize,
}

type PasteHook = Rc<dyn Fn(&ClipboardItem, &mut Window, &mut App) -> bool>;

/// The most frames a revealed caret is measured again for.
const REVEAL_AGAIN: u8 = 3;

/// The editor of one Markdown field.
pub struct MdEditor {
    focus: FocusHandle,
    draft: Draft,
    /// A document body (`type.document`, the page is the editor); else a
    /// short surface (`type.reading`, in its box).
    document: bool,
    placeholder: Option<SharedString>,
    /// The fewest lines the box shows (components.md 5: 3).
    min_lines: usize,
    view: Rc<RefCell<blocks::View>>,
    /// The caret's horizontal position kept across vertical moves.
    goal_x: Option<Pixels>,
    ime: Option<Composition>,
    /// The caret is drawn (it blinks); solid for 500 ms after each key.
    caret_on: bool,
    last_key: Instant,
    blink: Task<()>,
    parse: Task<()>,
    /// A parse off the UI thread is scheduled or running.
    parsing: bool,
    /// The scroll that shows the editor: its own (a box that grew to 60%
    /// of the window) or the page's (a document body).
    scroll: ScrollHandle,
    own_scroll: bool,
    /// The scroll of the region or page the field stands in.
    outer_scroll: Option<gpui::ScrollHandle>,
    /// The next frame scrolls to show the caret.
    reveal: bool,
    /// Frames left to measure a revealed caret again.
    reveal_again: u8,
    drag: Option<Drag>,
    /// The selection bubble is shown (a pointer selection released).
    bubble: bool,
    popover: Option<overlays::LinkPopover>,
    menu: Option<overlays::Menu>,
    slash: Option<slash::Slash>,
    paste_hook: Option<PasteHook>,
    /// Where its notices go (images left out of a paste).
    workspace: Option<WeakEntity<crate::workspace::Workspace>>,
    link_host: Entity<ViewState>,
    /// The project whose attached images its text may show.
    project: Option<ProjectId>,
    _subs: Vec<gpui::Subscription>,
}

impl EventEmitter<InputEvent> for MdEditor {}
impl EventEmitter<EditsEvent> for MdEditor {}

impl Focusable for MdEditor {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

thread_local! {
    /// The editor that last had the keyboard: the palette's formatting
    /// commands act on it (catalogue 10.4.21).
    static LAST: RefCell<Option<WeakEntity<MdEditor>>> = const { RefCell::new(None) };
    /// The editor made last (debug hooks).
    static MADE: RefCell<Option<WeakEntity<MdEditor>>> = const { RefCell::new(None) };
}

impl MdEditor {
    pub fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let focus = cx.focus_handle();
        MADE.with(|m| *m.borrow_mut() = Some(cx.entity().downgrade()));
        let subs = vec![
            cx.on_focus(&focus, window, |this, _, cx| {
                LAST.with(|l| *l.borrow_mut() = Some(cx.entity().downgrade()));
                this.touch(cx);
                cx.emit(InputEvent::Focus);
                cx.notify();
            }),
            cx.on_focus_out(&focus, window, |this, _, _, cx| {
                this.bubble = false;
                this.slash = None;
                this.drag = None;
                // No caret drawn: no blinking either.
                this.blink = Task::ready(());
                cx.emit(InputEvent::Blur);
                cx.notify();
            }),
        ];
        Self {
            focus,
            draft: Draft::open(String::new()),
            document: false,
            placeholder: None,
            min_lines: 1,
            view: Rc::new(RefCell::new(blocks::View::default())),
            goal_x: None,
            ime: None,
            caret_on: true,
            last_key: Instant::now(),
            blink: Task::ready(()),
            parse: Task::ready(()),
            parsing: false,
            scroll: ScrollHandle::new(),
            own_scroll: true,
            outer_scroll: None,
            reveal: false,
            reveal_again: REVEAL_AGAIN,
            drag: None,
            bubble: false,
            popover: None,
            menu: None,
            slash: None,
            paste_hook: None,
            workspace: None,
            link_host: markdown_view::link_host(cx),
            project: None,
            _subs: subs,
        }
    }

    /// Opens `text` as is (nothing normalised; saving it unchanged writes
    /// nothing).
    pub fn default_value(mut self, text: impl Into<String>) -> Self {
        self.draft = Draft::open(text.into());
        self.view.borrow_mut().reset();
        self
    }

    pub fn placeholder(mut self, text: impl Into<SharedString>) -> Self {
        self.placeholder = Some(text.into());
        self
    }

    /// A document body: `type.document`, borderless, scrolled by the page
    /// (`scroll`), which keeps the caret's line in place.
    pub fn document(mut self, scroll: ScrollHandle) -> Self {
        self.document = true;
        self.scroll = scroll;
        self.own_scroll = false;
        self
    }

    /// The scroll of the region the field stands in, which follows the
    /// caret where the field's own scroll cannot.
    pub fn set_outer_scroll(&mut self, scroll: gpui::ScrollHandle) {
        self.outer_scroll = Some(scroll);
    }

    /// The fewest lines shown (the box's minimum height); the box grows
    /// with the text to 60% of the window, then scrolls.
    pub fn auto_grow(mut self, min_lines: usize, _max_lines: usize) -> Self {
        self.min_lines = min_lines.max(1);
        self
    }

    /// The workspace its notices go to (a toast).
    pub fn set_workspace(&mut self, ws: &Entity<crate::workspace::Workspace>) {
        self.workspace = Some(ws.downgrade());
    }

    /// The project of the page it is on: the files its images name.
    pub fn set_project(&mut self, project: impl Into<Option<ProjectId>>) {
        self.project = project.into();
    }

    /// The paste hook of an editor that takes files: true when it took the
    /// clipboard (files or an image and no text).
    pub fn on_paste(
        &mut self,
        hook: impl Fn(&ClipboardItem, &mut Window, &mut App) -> bool + 'static,
    ) {
        self.paste_hook = Some(Rc::new(hook));
    }

    // ---- what the pages and dictation read ----

    pub fn value(&self) -> &str {
        self.draft.text()
    }

    /// The caret (the selection's moving end).
    pub fn cursor(&self) -> usize {
        self.draft.selection().head
    }

    pub fn selected_range(&self) -> Range<usize> {
        self.draft.selection().range()
    }

    /// Replaces the whole text (Show theirs, a draft put back): a new
    /// draft, opened on it, with its own history.
    pub fn set_value(&mut self, text: impl Into<String>, _: &mut Window, cx: &mut Context<Self>) {
        self.show_text(text, cx);
        cx.emit(InputEvent::Change);
    }

    /// As [`Self::set_value`], not heard as typed: a draft another editor
    /// may still be typing stays that editor's (`drafts.rs`).
    pub fn show_text(&mut self, text: impl Into<String>, cx: &mut Context<Self>) {
        self.draft = Draft::open(text.into());
        self.ime = None;
        self.view.borrow_mut().reset();
        self.schedule_parse(Duration::ZERO, cx);
        cx.notify();
    }

    pub fn set_selected_range(&mut self, range: Range<usize>, cx: &mut Context<Self>) {
        self.draft
            .set_selection(Selection::new(range.start, range.end));
        self.goal_x = None;
        cx.notify();
    }

    /// Inserts `text` at the selection, one undo step of its own (a
    /// dictated phrase, an attachment's link).
    pub fn insert(&mut self, text: impl Into<String>, _: &mut Window, cx: &mut Context<Self>) {
        let text: String = text.into();
        let range = self.draft.selection().range();
        let change = acta_editor::Change {
            edit: acta_editor::Edit::new(range.clone(), text.clone()),
            selection: Selection::caret(range.start + text.len()),
        };
        self.draft.apply(change, EditKind::Command, now_ms());
        self.after_edit(cx);
    }

    pub fn focus(&self, window: &mut Window, cx: &mut App) {
        window.focus(&self.focus, cx);
    }

    /// The editor made last, if it still exists (debug hooks).
    #[cfg(debug_assertions)]
    pub fn last_made() -> Option<Entity<MdEditor>> {
        MADE.with(|l| l.borrow().as_ref().and_then(WeakEntity::upgrade))
    }

    /// The editor that last had the keyboard, if it still exists.
    pub fn last_focused(cx: &App) -> Option<Entity<MdEditor>> {
        let _ = cx;
        LAST.with(|l| l.borrow().as_ref().and_then(WeakEntity::upgrade))
    }

    // ---- editing ----

    /// After every change of the text: the events, the parse, the caret
    /// shown and solid, the bubble gone.
    fn after_edit(&mut self, cx: &mut Context<Self>) {
        let edits: Vec<EditInfo> = self
            .draft
            .take_changes()
            .into_iter()
            .map(|(range, len)| EditInfo {
                start_byte: range.start,
                old_end_byte: range.end,
                new_end_byte: range.start + len,
            })
            .collect();
        if edits.is_empty() {
            cx.notify();
            return;
        }
        let fresh = self.draft.refresh(Budget::UI);
        if !fresh {
            self.schedule_parse(Duration::from_millis(150), cx);
        }
        self.goal_x = None;
        self.bubble = false;
        self.slash_follow(true, cx);
        self.reveal = true;
        self.touch(cx);
        cx.emit(EditsEvent(edits));
        cx.emit(InputEvent::Change);
        cx.notify();
    }

    /// After a move of the caret.
    fn after_move(&mut self, keep_goal: bool, cx: &mut Context<Self>) {
        if !keep_goal {
            self.goal_x = None;
        }
        // The chunks around the caret are parsed if they were left stale;
        // the rest off the UI thread, unless a parse is on its way (a move
        // does not restart it: only an edit does).
        if !self.draft.refresh(Budget::UI) && !self.parsing {
            self.schedule_parse(Duration::from_millis(150), cx);
        }
        self.bubble = false;
        self.slash_follow(false, cx);
        self.reveal = true;
        self.touch(cx);
        cx.notify();
    }

    /// The whole text parsed off the UI thread, `delay` after the last key;
    /// it replaces the chunks only if the text did not change meanwhile
    /// (or with the edits made since rebased onto it).
    pub(crate) fn schedule_parse(&mut self, delay: Duration, cx: &mut Context<Self>) {
        self.parsing = true;
        self.parse = cx.spawn(async move |this, cx| {
            if !delay.is_zero() {
                cx.background_executor().timer(delay).await;
            }
            let job = this.update(cx, |e, _| {
                let job = e.draft.parse_job();
                e.parsing = job.is_some();
                job
            });
            let Ok(Some(job)) = job else {
                return;
            };
            let parsed = cx
                .background_executor()
                .spawn(async move { job.run() })
                .await;
            let _ = this.update(cx, |e, cx| {
                e.parsing = false;
                if e.draft.accept(parsed) {
                    e.draft.refresh(Budget::UI);
                    cx.notify();
                }
            });
        });
    }

    /// A text opened long, or left stale: its whole parse goes off the UI
    /// thread, unless one is on its way.
    pub(crate) fn parse_if_stale(&mut self, cx: &mut Context<Self>) {
        if !self.parsing && self.draft.chunks_now().is_some_and(|c| !c.is_fresh()) {
            self.schedule_parse(Duration::ZERO, cx);
        }
    }

    /// The long blocks the last frame drew as their source: each parsed
    /// for rendering off the UI thread, then drawn rendered.
    pub(crate) fn render_off_thread(&mut self, kit: &markdown_view::Kit, cx: &mut Context<Self>) {
        for job in self.view.borrow_mut().take_jobs() {
            let kit = kit.clone();
            cx.spawn(async move |this, cx| {
                let done = cx
                    .background_executor()
                    .spawn(async move { job.run(|src| kit.parse(src)) })
                    .await;
                let _ = this.update(cx, |e, cx| {
                    if e.view.borrow_mut().land(done) {
                        cx.notify();
                    }
                });
            })
            .detach();
        }
    }

    /// The caret solid for 500 ms, then blinking at the system's rate
    /// (solid where the system turns blinking off); it stops when the
    /// editor loses focus.
    fn touch(&mut self, cx: &mut Context<Self>) {
        self.last_key = Instant::now();
        self.caret_on = true;
        let Some(rate) = blink_rate() else {
            self.blink = Task::ready(());
            return;
        };
        self.blink = cx.spawn(async move |this, cx| {
            cx.background_executor()
                .timer(Duration::from_millis(500))
                .await;
            loop {
                cx.background_executor().timer(rate).await;
                let alive = this.update(cx, |e, cx| {
                    e.caret_on = !e.caret_on;
                    cx.notify();
                });
                if alive.is_err() {
                    break;
                }
            }
        });
    }

    fn command(&mut self, command: Command, cx: &mut Context<Self>) -> KeyResult {
        self.commit_composition(cx);
        let result = self.draft.command(command, now_ms());
        self.after_edit(cx);
        result
    }

    fn type_text(&mut self, text: &str, cx: &mut Context<Self>) {
        if self.draft.type_text(text, now_ms()) {
            self.after_edit(cx);
            self.slash_typed(text, cx);
        }
    }

    fn select(&mut self, selection: Selection, keep_goal: bool, cx: &mut Context<Self>) {
        self.commit_composition(cx);
        self.draft.set_selection(selection);
        self.after_move(keep_goal, cx);
    }

    /// Moves the caret to `at`, or extends the selection there.
    fn move_to(&mut self, at: usize, extend: bool, keep_goal: bool, cx: &mut Context<Self>) {
        let sel = self.draft.selection();
        let at = self.snap(at);
        let selection = if extend {
            Selection::new(sel.anchor, at)
        } else {
            Selection::caret(at)
        };
        self.select(selection, keep_goal, cx);
    }

    /// `at` off what an active block does not draw (a list item's own
    /// indentation, a CR).
    fn snap(&self, at: usize) -> usize {
        self.sync_view();
        self.view.borrow().snap(self.draft.text(), at)
    }

    /// The view's blocks for the text as it is now: an edit since the last
    /// frame moved them, and the input method or a key may ask before the
    /// next frame.
    pub(super) fn sync_view(&self) {
        let mut view = self.view.borrow_mut();
        match self.draft.chunks_now() {
            Some(chunks) => view.sync(self.draft.text(), chunks, self.draft.generation()),
            None => view.forget_list(),
        }
    }

    /// The last frame was laid out for the text as it is (its offsets
    /// hold): else moves go by source lines until the next frame.
    pub(super) fn frame_current(&self) -> bool {
        self.view.borrow().frame.generation == self.draft.generation()
    }

    /// An input method's composition becomes text (focus left, a key).
    fn commit_composition(&mut self, cx: &mut Context<Self>) {
        if let Some(c) = self.ime.take() {
            self.draft.compose_commit(c.at, &c.text, now_ms());
            self.after_edit(cx);
        }
    }

    fn paste(&mut self, plain_only: bool, window: &mut Window, cx: &mut Context<Self>) {
        let Some(item) = cx.read_from_clipboard() else {
            return;
        };
        let plain = item.text();
        // Files or an image and no text: attached, where the field takes
        // files (components-attachments.md 5).
        if !plain_only
            && let Some(hook) = self.paste_hook.clone()
            && hook(&item, window, cx)
        {
            return;
        }
        let html = if plain_only { None } else { read_html() };
        let outcome = self.draft.paste(
            Clipboard {
                plain: plain.as_deref(),
                html: html.as_deref(),
            },
            plain_only,
            now_ms(),
        );
        if outcome.images_dropped
            && let Some(ws) = self.workspace.as_ref().and_then(WeakEntity::upgrade)
        {
            let message =
                crate::i18n::text(settings::locale(cx), crate::i18n::Key::MdPasteImagesDropped);
            ws.update(cx, |_, cx| {
                cx.emit(crate::workspace::WorkspaceEvent::Toast(
                    crate::workspace::Toast {
                        message,
                        kind: crate::workspace::ToastKind::Done,
                        action: None,
                    },
                ))
            });
        }
        self.after_edit(cx);
    }

    fn copy(&mut self, cx: &mut Context<Self>) -> bool {
        let range = self.draft.selection().range();
        if range.is_empty() {
            return false;
        }
        cx.write_to_clipboard(ClipboardItem::new_string(
            self.draft.text()[range].to_string(),
        ));
        true
    }

    /// Show or hide the whole field's source, for every editor
    /// (`editor_source` in preferences.json).
    pub fn toggle_source(cx: &mut App) {
        settings::change(cx, |p| p.editor_source = !p.editor_source);
        cx.refresh_windows();
    }

    /// Whether editors show their whole source (Source view).
    pub fn source_view(cx: &App) -> bool {
        settings::current(cx).editor_source
    }

    /// Runs a formatting command of the palette, the bubble or the context
    /// menu.
    pub fn run(&mut self, action: Format, window: &mut Window, cx: &mut Context<Self>) {
        match action {
            Format::Mark(mark) => {
                self.command(Command::Mark(mark), cx);
            }
            Format::Heading(level) => {
                self.command(Command::Heading(level), cx);
            }
            Format::List(kind) => {
                self.command(Command::List(kind), cx);
            }
            Format::Quote => {
                self.command(Command::Quote, cx);
            }
            Format::Link => self.open_link_popover(window, cx),
            Format::PastePlain => self.paste(true, window, cx),
            Format::Cut => {
                if self.copy(cx) {
                    self.draft.backspace(now_ms());
                    self.after_edit(cx);
                }
            }
            Format::Copy => {
                self.copy(cx);
            }
            Format::Paste => self.paste(false, window, cx),
            Format::Source => Self::toggle_source(cx),
        }
        self.focus(window, cx);
    }

    fn open_link_popover(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.commit_composition(cx);
        self.bubble = false;
        let popover = overlays::LinkPopover::new(self, window, cx);
        self.popover = Some(popover);
        cx.notify();
    }

    /// Applies the link popover's `Enter`.
    fn link(
        &mut self,
        url: String,
        label: Option<String>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.popover = None;
        self.command(Command::Link { url, label }, cx);
        self.focus(window, cx);
    }

    fn remove_link(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.popover = None;
        self.command(Command::RemoveLink, cx);
        self.focus(window, cx);
    }

    fn close_overlays(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.popover = None;
        self.menu = None;
        self.slash = None;
        self.bubble = false;
        self.focus(window, cx);
        cx.notify();
    }
}

/// Debug builds (`ACTA_DEV_OVERLAY=md-edit|md-doc`): the text of
/// `ACTA_DEV_MD_FILE`, the caret before the first `ACTA_DEV_MD_CARET`, a
/// pointer selection of the first `ACTA_DEV_MD_SELECT` (the bubble shown),
/// Source view with `ACTA_DEV_MD_SOURCE=1`, and `ACTA_DEV_MD_OPEN=menu` or
/// `link` opened, for captures.
#[cfg(debug_assertions)]
impl MdEditor {
    pub fn dev_setup(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if let Ok(path) = std::env::var("ACTA_DEV_MD_FILE")
            && let Ok(text) = std::fs::read_to_string(path)
        {
            self.set_value(text, window, cx);
        }
        let find = |text: &str, key: &str| {
            let needle = std::env::var(key).ok()?;
            text.find(&needle).map(|at| (at, needle.len()))
        };
        if let Some((at, _)) = find(self.draft.text(), "ACTA_DEV_MD_CARET") {
            self.draft.set_selection(Selection::caret(at));
        }
        if let Some((at, len)) = find(self.draft.text(), "ACTA_DEV_MD_SELECT") {
            self.draft.set_selection(Selection::new(at, at + len));
            self.bubble = true;
        }
        if std::env::var("ACTA_DEV_MD_SOURCE").as_deref() == Ok("1") {
            settings::change(cx, |p| p.editor_source = true);
        }
        self.reveal = true;
        // `ACTA_DEV_MD_SAVE=1`: saved as if `Mod+Enter` (data for timing
        // runs of a release build).
        if std::env::var("ACTA_DEV_MD_SAVE").as_deref() == Ok("1") {
            cx.emit(InputEvent::PressEnter {
                secondary: true,
                shift: false,
            });
        }
        let open = std::env::var("ACTA_DEV_MD_OPEN").unwrap_or_default();
        cx.spawn_in(window, async move |this, cx| {
            cx.background_executor()
                .timer(Duration::from_millis(400))
                .await;
            let _ = this.update_in(cx, |e, window, cx| match open.as_str() {
                "menu" => {
                    let at = element::caret_point(e, window);
                    e.menu = Some(overlays::Menu::new(at, window, cx));
                    cx.notify();
                }
                "link" => e.open_link_popover(window, cx),
                _ => {}
            });
        })
        .detach();
        cx.notify();
    }
}

/// A formatting command, from the palette, the bubble or the context menu.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Format {
    Mark(Mark),
    /// 0 is "Text".
    Heading(u8),
    List(ListKind),
    Quote,
    Link,
    PastePlain,
    Cut,
    Copy,
    Paste,
    Source,
}

/// `ACTA_EDITOR_TIMING=<file>`: the editor appends how long its own work
/// takes per key and per frame to that file (durations and counts only,
/// never text), to measure the budgets of components-editor.md 5, Large
/// texts, in a release build (which has no console).
pub(crate) fn timing() -> bool {
    timing_file().is_some()
}

fn timing_file() -> Option<&'static std::path::Path> {
    static FILE: std::sync::OnceLock<Option<std::path::PathBuf>> = std::sync::OnceLock::new();
    FILE.get_or_init(|| std::env::var_os("ACTA_EDITOR_TIMING").map(std::path::PathBuf::from))
        .as_deref()
}

/// One line of timing (see [`timing`]).
pub(crate) fn timing_line(line: std::fmt::Arguments) {
    use std::io::Write as _;
    if let Some(path) = timing_file()
        && let Ok(mut f) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)
    {
        let _ = writeln!(f, "{line}");
    }
}

fn now_ms() -> u64 {
    thread_local! {
        static START: Instant = Instant::now();
    }
    START.with(|s| s.elapsed().as_millis() as u64)
}

/// The operating system's caret blink rate (Windows: the control panel's),
/// 530 ms elsewhere; `None` when the system turns blinking off.
fn blink_rate() -> Option<Duration> {
    // SAFETY: GetCaretBlinkTime has no preconditions.
    #[cfg(windows)]
    let ms = unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetCaretBlinkTime() };
    #[cfg(not(windows))]
    let ms = 0;
    blink_from_system(ms)
}

/// A blink time as Windows gives it: `INFINITE` (u32::MAX) is a caret that
/// never blinks; 0 is a failed call, or no system rate (the default).
fn blink_from_system(ms: u32) -> Option<Duration> {
    match ms {
        u32::MAX => None,
        0 => Some(Duration::from_millis(530)),
        ms => Some(Duration::from_millis(u64::from(ms))),
    }
}

/// The clipboard's HTML, where the platform gives it (Windows' "HTML
/// Format"); `None` elsewhere for now: the plain text is pasted.
fn read_html() -> Option<String> {
    #[cfg(windows)]
    {
        clipboard_html::read()
    }
    #[cfg(not(windows))]
    {
        None
    }
}

// ---- key handlers ----

impl MdEditor {
    fn on_move(
        &mut self,
        dir: element::Dir,
        extend: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let sel = self.draft.selection();
        let text = self.draft.text();
        let head = sel.head;
        // A selection collapses to its side on Left / Right.
        if !extend && !sel.is_empty() {
            match dir {
                element::Dir::Left => return self.move_to(sel.range().start, false, false, cx),
                element::Dir::Right => return self.move_to(sel.range().end, false, false, cx),
                _ => {}
            }
        }
        let target = match dir {
            element::Dir::Left => acta_editor::view::prev_char(text, head),
            element::Dir::Right => acta_editor::view::next_char(text, head),
            element::Dir::WordLeft => acta_editor::view::prev_word(text, head),
            element::Dir::WordRight => acta_editor::view::next_word(text, head),
            element::Dir::TextStart => 0,
            element::Dir::TextEnd => text.len(),
            element::Dir::Up
            | element::Dir::Down
            | element::Dir::PageUp
            | element::Dir::PageDown => {
                let (at, goal) = element::vertical(self, dir, window);
                self.goal_x = Some(goal);
                return self.move_to(at, extend, true, cx);
            }
            element::Dir::LineStart | element::Dir::LineEnd => {
                element::line_edge(self, dir, window)
            }
        };
        // Left from a hidden indentation goes to the line before it.
        let target = if matches!(dir, element::Dir::Left | element::Dir::WordLeft) {
            self.sync_view();
            self.view.borrow().snap_back(text, target)
        } else {
            target
        };
        self.move_to(target, extend, false, cx);
    }

    fn render_box(&mut self, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let entity = cx.entity();
        let element = MdEditorElement::new(entity.clone());
        let mut root = div()
            .id(("md-editor", entity.entity_id()))
            .key_context(CONTEXT)
            .track_focus(&self.focus)
            .w_full()
            .cursor_text()
            .on_action(
                cx.listener(|e, _: &MoveLeft, w, cx| e.on_move(element::Dir::Left, false, w, cx)),
            )
            .on_action(
                cx.listener(|e, _: &MoveRight, w, cx| e.on_move(element::Dir::Right, false, w, cx)),
            )
            .on_action(cx.listener(|e, _: &MoveUp, w, cx| {
                if !e.slash_key(SlashKey::Up, cx) {
                    e.on_move(element::Dir::Up, false, w, cx)
                }
            }))
            .on_action(cx.listener(|e, _: &MoveDown, w, cx| {
                if !e.slash_key(SlashKey::Down, cx) {
                    e.on_move(element::Dir::Down, false, w, cx)
                }
            }))
            .on_action(
                cx.listener(|e, _: &SelectLeft, w, cx| e.on_move(element::Dir::Left, true, w, cx)),
            )
            .on_action(
                cx.listener(|e, _: &SelectRight, w, cx| {
                    e.on_move(element::Dir::Right, true, w, cx)
                }),
            )
            .on_action(
                cx.listener(|e, _: &SelectUp, w, cx| e.on_move(element::Dir::Up, true, w, cx)),
            )
            .on_action(
                cx.listener(|e, _: &SelectDown, w, cx| e.on_move(element::Dir::Down, true, w, cx)),
            )
            .on_action(
                cx.listener(|e, _: &WordLeft, w, cx| {
                    e.on_move(element::Dir::WordLeft, false, w, cx)
                }),
            )
            .on_action(cx.listener(|e, _: &WordRight, w, cx| {
                e.on_move(element::Dir::WordRight, false, w, cx)
            }))
            .on_action(cx.listener(|e, _: &SelectWordLeft, w, cx| {
                e.on_move(element::Dir::WordLeft, true, w, cx)
            }))
            .on_action(cx.listener(|e, _: &SelectWordRight, w, cx| {
                e.on_move(element::Dir::WordRight, true, w, cx)
            }))
            .on_action(cx.listener(|e, _: &LineStart, w, cx| {
                if !e.slash_key(SlashKey::First, cx) {
                    e.on_move(element::Dir::LineStart, false, w, cx)
                }
            }))
            .on_action(cx.listener(|e, _: &LineEnd, w, cx| {
                if !e.slash_key(SlashKey::Last, cx) {
                    e.on_move(element::Dir::LineEnd, false, w, cx)
                }
            }))
            .on_action(cx.listener(|e, _: &SelectLineStart, w, cx| {
                e.on_move(element::Dir::LineStart, true, w, cx)
            }))
            .on_action(cx.listener(|e, _: &SelectLineEnd, w, cx| {
                e.on_move(element::Dir::LineEnd, true, w, cx)
            }))
            .on_action(cx.listener(|e, _: &TextStart, w, cx| {
                e.on_move(element::Dir::TextStart, false, w, cx)
            }))
            .on_action(
                cx.listener(|e, _: &TextEnd, w, cx| e.on_move(element::Dir::TextEnd, false, w, cx)),
            )
            .on_action(cx.listener(|e, _: &SelectTextStart, w, cx| {
                e.on_move(element::Dir::TextStart, true, w, cx)
            }))
            .on_action(cx.listener(|e, _: &SelectTextEnd, w, cx| {
                e.on_move(element::Dir::TextEnd, true, w, cx)
            }))
            .on_action(
                cx.listener(|e, _: &PageUp, w, cx| e.on_move(element::Dir::PageUp, false, w, cx)),
            )
            .on_action(
                cx.listener(|e, _: &PageDown, w, cx| {
                    e.on_move(element::Dir::PageDown, false, w, cx)
                }),
            )
            .on_action(cx.listener(|e, _: &SelectPageUp, w, cx| {
                e.on_move(element::Dir::PageUp, true, w, cx)
            }))
            .on_action(cx.listener(|e, _: &SelectPageDown, w, cx| {
                e.on_move(element::Dir::PageDown, true, w, cx)
            }))
            .on_action(cx.listener(|e, _: &Backspace, _, cx| {
                e.commit_composition(cx);
                if e.draft.backspace(now_ms()) {
                    e.after_edit(cx);
                }
            }))
            .on_action(cx.listener(|e, _: &Delete, _, cx| {
                e.commit_composition(cx);
                if e.draft.delete_forward(now_ms()) {
                    e.after_edit(cx);
                }
            }))
            .on_action(cx.listener(|e, _: &DeleteWordLeft, _, cx| {
                e.commit_composition(cx);
                let sel = e.draft.selection();
                if sel.is_empty() {
                    let to = acta_editor::view::prev_word(e.draft.text(), sel.head);
                    e.draft.set_selection(Selection::new(sel.head, to));
                }
                if e.draft.backspace(now_ms()) {
                    e.after_edit(cx);
                }
            }))
            .on_action(cx.listener(|e, _: &DeleteWordRight, _, cx| {
                e.commit_composition(cx);
                let sel = e.draft.selection();
                if sel.is_empty() {
                    let to = acta_editor::view::next_word(e.draft.text(), sel.head);
                    e.draft.set_selection(Selection::new(sel.head, to));
                }
                if e.draft.delete_forward(now_ms()) {
                    e.after_edit(cx);
                }
            }))
            .on_action(cx.listener(|e, _: &NewParagraph, _, cx| {
                if !e.slash_key(SlashKey::Choose, cx) {
                    e.command(Command::Enter, cx);
                }
            }))
            .on_action(cx.listener(|e, _: &LineBreak, _, cx| {
                e.command(Command::ShiftEnter, cx);
            }))
            .on_action(cx.listener(|e, _: &IndentItem, window, cx| {
                if e.slash_key(SlashKey::Choose, cx) {
                    return;
                }
                if e.command(Command::Indent, cx) == KeyResult::Pass {
                    window.focus_next(cx);
                }
            }))
            .on_action(cx.listener(|e, _: &OutdentItem, window, cx| {
                if e.command(Command::Outdent, cx) == KeyResult::Pass {
                    window.focus_prev(cx);
                }
            }))
            .on_action(cx.listener(|e, _: &Save, _, cx| {
                e.commit_composition(cx);
                cx.emit(InputEvent::PressEnter {
                    secondary: true,
                    shift: false,
                });
            }))
            .on_action(cx.listener(|e, _: &SelectAll, _, cx| {
                let len = e.draft.text().len();
                e.select(Selection::new(0, len), false, cx);
            }))
            .on_action(cx.listener(|e, _: &Copy, _, cx| {
                e.copy(cx);
            }))
            .on_action(cx.listener(|e, _: &Cut, w, cx| e.run(Format::Cut, w, cx)))
            .on_action(cx.listener(|e, _: &Paste, w, cx| e.paste(false, w, cx)))
            .on_action(cx.listener(|e, _: &PastePlain, w, cx| e.paste(true, w, cx)))
            // The Edit menu's items (menus.md 4.10.5) dispatch the input's
            // actions, one set for every text field: the editor takes them
            // as its own.
            .on_action(
                cx.listener(|e, _: &acta_ui::component::input::SelectAll, _, cx| {
                    let len = e.draft.text().len();
                    e.select(Selection::new(0, len), false, cx);
                }),
            )
            .on_action(
                cx.listener(|e, _: &acta_ui::component::input::Copy, _, cx| {
                    e.copy(cx);
                }),
            )
            .on_action(
                cx.listener(|e, _: &acta_ui::component::input::Cut, w, cx| {
                    e.run(Format::Cut, w, cx)
                }),
            )
            .on_action(
                cx.listener(|e, _: &acta_ui::component::input::Paste, w, cx| e.paste(false, w, cx)),
            )
            .on_action(cx.listener(|e, _: &Undo, _, cx| {
                e.commit_composition(cx);
                if e.draft.undo() {
                    e.after_edit(cx);
                }
            }))
            .on_action(cx.listener(|e, _: &Redo, _, cx| {
                e.commit_composition(cx);
                if e.draft.redo() {
                    e.after_edit(cx);
                }
            }))
            .on_action(cx.listener(|e, _: &Bold, w, cx| e.run(Format::Mark(Mark::Bold), w, cx)))
            .on_action(cx.listener(|e, _: &Italic, w, cx| e.run(Format::Mark(Mark::Italic), w, cx)))
            .on_action(
                cx.listener(|e, _: &InlineCode, w, cx| e.run(Format::Mark(Mark::Code), w, cx)),
            )
            .on_action(cx.listener(|e, _: &Strike, w, cx| e.run(Format::Mark(Mark::Strike), w, cx)))
            .on_action(cx.listener(|e, _: &Link, w, cx| e.run(Format::Link, w, cx)))
            .on_action(cx.listener(|e, _: &Heading1, w, cx| e.run(Format::Heading(1), w, cx)))
            .on_action(cx.listener(|e, _: &Heading2, w, cx| e.run(Format::Heading(2), w, cx)))
            .on_action(cx.listener(|e, _: &Heading3, w, cx| e.run(Format::Heading(3), w, cx)))
            .on_action(cx.listener(|e, _: &TextBlock, w, cx| e.run(Format::Heading(0), w, cx)))
            .on_action(
                cx.listener(|e, _: &Numbers, w, cx| e.run(Format::List(ListKind::Numbered), w, cx)),
            )
            .on_action(
                cx.listener(|e, _: &Bullets, w, cx| e.run(Format::List(ListKind::Bulleted), w, cx)),
            )
            .on_action(
                cx.listener(|e, _: &Tasks, w, cx| e.run(Format::List(ListKind::Task), w, cx)),
            )
            .on_action(cx.listener(|e, _: &Quote, w, cx| e.run(Format::Quote, w, cx)))
            .on_action(cx.listener(|_, _: &ToggleSource, _, cx| Self::toggle_source(cx)))
            .on_action(cx.listener(|e, _: &ContextMenu, w, cx| {
                let at = element::caret_point(e, w);
                e.menu = Some(overlays::Menu::new(at, w, cx));
                e.bubble = false;
                cx.notify();
            }))
            // `Esc` closes the bubble only; otherwise it goes on to the
            // page (cancel, the draft kept).
            .on_action(cx.listener(|e, _: &Escape, w, cx| {
                if e.slash_key(SlashKey::Close, cx) {
                    return;
                }
                if e.bubble || e.popover.is_some() || e.menu.is_some() {
                    e.close_overlays(w, cx);
                } else {
                    cx.propagate();
                }
            }))
            .on_mouse_down(
                gpui::MouseButton::Right,
                cx.listener(|e, ev: &gpui::MouseDownEvent, w, cx| {
                    e.focus(w, cx);
                    e.menu = Some(overlays::Menu::new(ev.position, w, cx));
                    e.bubble = false;
                    cx.notify();
                }),
            )
            .child(element);
        // A short field grows with its text to 60% of the window, then
        // scrolls inside its box.
        if self.own_scroll {
            let max = window.viewport_size().height * 0.6;
            root = root
                .max_h(max)
                .overflow_y_scroll()
                .track_scroll(&self.scroll);
        }
        root.into_any_element()
    }
}

impl Render for MdEditor {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        markdown_view::listen_for_highlights(cx);
        let t = cx.global::<Tokens>().clone();
        let body = self.render_box(window, cx);
        let bubble = self
            .bubble
            .then(|| overlays::bubble(self, &t, window, cx))
            .flatten();
        let popover = self.popover.as_ref().map(|p| p.render(&t, cx));
        let menu = self.menu.as_ref().map(|m| m.render(self, &t, cx));
        let slash = self.slash_menu(&t, window, cx);
        let warning = markdown_view::link_warning(&self.link_host, &t, cx);
        div()
            .w_full()
            .child(body)
            .children(bubble)
            .children(popover)
            .children(menu)
            .children(slash)
            .children(warning)
    }
}
