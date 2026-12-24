//! The project, epic and topic pages (docs/design/layout.md 4.2; screens.md
//! 8.1, 8.6, 8.14, 8.20): title, the properties block, then the sections in
//! their fixed order. A topic: current state, description, knowledge,
//! timeline. An epic: "Needs attention" when something does, description,
//! knowledge, topic table. A project: the Overview, description, knowledge,
//! the topic table grouped by epic.
//!
//! Writes are sent to the workspace and the page reloads when its revision
//! moves, whoever wrote; an editor being used is never overwritten by a
//! reload (interaction.md 6.5 rule 4: the human's text stays).

use std::path::PathBuf;

use crate::zoom::{self, px};
use acta_core::date::{Date, DueState, due_state};
use acta_core::model::{
    AttachOwner, Author, Entry, EntryId, EntryKind, KbId, KbKind, KbSummary, Owner, Record, Status,
    TopicId, TopicSummary,
};
use acta_core::store::{EpicPatch, OverviewFilter, ProjectPatch, TopicPatch};
use acta_ui::component::input::{Escape, Input, InputEvent, InputState};

use crate::md_editor::MdEditor;
use gpui::prelude::FluentBuilder as _;
use gpui::{
    AnyElement, App, AppContext, ClipboardItem, Context, Entity, EventEmitter, FocusHandle,
    Focusable, InteractiveElement, IntoElement, KeyDownEvent, ParentElement, PathPromptOptions,
    Render, SharedString, StatefulInteractiveElement, Styled, Subscription, Task, Window, div,
};

use crate::drafts;
use crate::due::{self, Outcome};
use crate::due_picker::{AnchorBounds, DuePicker, DuePickerEvent};
use crate::fold;
use crate::fold_ui;
use crate::i18n::{Arg, Key, KeyName, Locale, number, text, tr};
use crate::icons::{Icon, icon};
use crate::kb_page::{RowActs, RowMenu, Unfolded, Unfolds, put_back};
use crate::kb_model;
use crate::markdown_view;
use crate::menu;
use crate::page_state::{self, Body, PageLoad};
use crate::paths_view;
use crate::record::{self, EntryFilterKind, Loaded};
use crate::resume;
use crate::route::Route;
use crate::settings;
use crate::table::{self, Column};
use crate::theme::{RADIUS_LG, RADIUS_SM, RADIUS_XS, Tokens};
use crate::type_scale;
use crate::ui::{self, Variant};
use crate::when;
use crate::workspace::{FolderRef, Undo, Workspace};

pub mod arrangement;
mod folders;
pub mod questions;

/// What a page asks the window to do.
#[derive(Clone, Debug, PartialEq)]
pub enum PageEvent {
    Open(Route),
    /// "Mark answered" (components-records.md 5, Who writes what): quick
    /// capture opens with the chip "Answer to Q-12".
    Answered(acta_core::model::QuestionId, acta_core::model::ProjectId),
    /// The page learned which project it belongs to (a document opened by
    /// id): the active project follows it.
    Located(acta_core::model::ProjectId),
    /// "Show terminal" on the Claude Code line: the page's own session
    /// (layout.md 4.5.1).
    ShowTerminal(Owner),
    /// Show the palette as a picker of these rows; the chosen one is
    /// handed to the page's callback.
    Pick(crate::palette::Picker, crate::palette::OnPick),
    /// Ask first (interaction.md 6.4): a git action in a folder where a
    /// Claude Code session is working.
    Confirm(crate::dialogs::Confirm),
    /// "File with Claude Code" (screens.md 8.2): run the triage command in
    /// the project's terminal.
    Triage(acta_core::model::ProjectId),
    /// The knowledge page with a chip: the Overview's memory line ("To
    /// check", Kind: Memories), or the palette.
    KbChip(
        acta_core::model::ProjectId,
        crate::kb_model::Chip,
        Option<KbKind>,
    ),
    /// A merge's survivor opens in its editor (components-knowledge.md 5,
    /// Merge).
    EditKb(KbId),
    /// An entry's history, in its reading view (components-knowledge.md 5,
    /// History): `H` on its row or under an unfolded memory.
    HistoryKb(KbId),
    /// The Overview's late answers: the Questions page of this scope with
    /// Overdue selected.
    LateAnswers(Owner),
    /// "Logged as a decision": the topic opens with that entry focused
    /// (components-questions.md 5, Meta line).
    OpenEntry(TopicId, EntryId),
    /// "Browse files" (false) or "Show commits" (true) on a folder row
    /// (components-folders.md 5): that view shows the folder.
    Browse(acta_core::model::FolderId, bool),
    /// "Open in VS Code" on a folder row.
    OpenInVsCode(String),
    /// "Add a transcript" on a topic or an epic, with a file dropped on
    /// the page (components-transcripts.md 5).
    AddTranscript(Owner, Option<std::path::PathBuf>),
    /// A command of the registry, run by the shell (the vault's Unlock,
    /// Lock and Create from its pages).
    Run(crate::commands::Command),
}

gpui::actions!(
    acta_page,
    [
        /// `S`: the status menu of the page's topic.
        OpenStatusMenu,
        /// `E` / `F2`: rename the page's record.
        EditTitle,
        /// `D`: the due date picker of the page's record.
        OpenDuePicker,
    ]
);

pub struct RecordPage {
    ws: Entity<Workspace>,
    pub owner: Owner,
    data: Option<Loaded>,
    /// The record went to the trash while open (interaction.md 6.5 rule 6).
    gone: bool,
    filter: EntryFilterKind,
    focus: FocusHandle,
    title_edit: Option<Entity<InputState>>,
    saving_title: bool,
    state_edit: Option<Entity<MdEditor>>,
    description_edit: Option<Entity<MdEditor>>,
    /// The files the description editor is adding (topics and epics).
    description_tray: Option<Entity<crate::attach_ui::Tray>>,
    /// The files the entry editor is adding.
    entry_tray: Option<Entity<crate::attach_ui::Tray>>,
    /// The status menu, with its highlighted row.
    status_menu: Option<usize>,
    /// The entry menu (components-records.md 5, Timeline entry).
    entry_menu: Option<EntryMenu>,
    /// An entry being edited in place, with its editor.
    entry_edit: Option<(EntryId, Entity<MdEditor>)>,
    /// The page's scroll, and a newly opened entry editor to bring into
    /// view once it is laid out (it may open near the bottom).
    scroll: gpui::ScrollHandle,
    /// The fitted layout of the page (layout.md 4.2.2), and the scroll of
    /// the region being drawn, which its blocks reveal themselves in.
    fit: std::rc::Rc<std::cell::RefCell<ui::fitted::FitState>>,
    region_scroll: std::cell::RefCell<Option<gpui::ScrollHandle>>,
    /// The region whose rows the person changed with its own controls,
    /// once the write succeeded, and the first load that brings it: a
    /// layout act of its column when that load is drawn (4.2.2). Loads
    /// are counted in `loads`.
    own_rows: Option<(ui::fitted::RegionKey, u64)>,
    loads: u64,
    /// The table's `+` opened the palette to add a topic: the topic it
    /// creates is a row of the table's own (4.2.2).
    adding_topic: bool,
    /// The questions deleted from this page, whose undo is its act.
    deleted_questions: std::collections::HashSet<acta_core::model::QuestionId>,
    reveal_editor: std::rc::Rc<std::cell::Cell<bool>>,
    /// Where the status and entry menus hang.
    status_anchor: AnchorBounds,
    entry_anchor: AnchorBounds,
    /// The working folders (components-folders.md 5).
    folder_ui: folders::FolderUi,
    table_filter: table::Filter,
    table_sort: Option<table::Sort>,
    /// The memory unfolded under its row, and a knowledge row's menu.
    kb_unfolded: Unfolded,
    kb_menu: RowMenu,
    kb_inherited_open: bool,
    /// Memory quality of the section's rows (ADR 0015): the store's flags
    /// with the page, git's later; one focus handle and entry per row
    /// drawn (`V`, the palette's target).
    kb_flags: crate::kbq_model::FlagSet,
    kb_row_focus: std::cell::RefCell<Vec<FocusHandle>>,
    kb_rows: std::cell::RefCell<Vec<KbSummary>>,
    _kb_git: Task<()>,
    id_copied: bool,
    /// The pointer is over the properties block: its add chips show.
    props_hover: bool,
    /// The topic table's body height last laid out, and the least it keeps
    /// after a segment changed.
    table_height: std::rc::Rc<std::cell::Cell<f32>>,
    table_floor: f32,
    seen_revision: u64,
    /// The due date picker, open on the Due row (components-records.md 5).
    due_picker: Option<Entity<DuePicker>>,
    _due_sub: Option<Subscription>,
    due_anchor: AnchorBounds,
    due_focus: FocusHandle,
    /// Scroll the Due row into view once laid out (opened from the
    /// palette).
    reveal_due: std::rc::Rc<std::cell::Cell<bool>>,
    /// The table's filter chip, set from the Overview or the palette.
    chip: Option<OverviewFilter>,
    /// Scroll the table into view and focus its first row once the list
    /// is loaded (a figure of the Overview was opened).
    reveal_table: std::rc::Rc<std::cell::Cell<bool>>,
    focus_first_row: bool,
    table_focus: FocusHandle,
    /// One focus handle per table row, in the order drawn, and the topic
    /// each row showed in the last frame: `D` on a focused row dates it.
    row_focus: Vec<FocusHandle>,
    row_ids: std::cell::RefCell<Vec<TopicId>>,
    /// The due date picker on a table row, anchored to its title.
    table_due: Option<TableDue>,
    /// The Questions section and the Report to row.
    q: questions::QuestionUi,
    /// The columns the page was last drawn in (0: stacked), which set its
    /// reading order (layout.md 4.2.2, Order).
    drawn_columns: usize,
    /// The blocks `Up` / `Down` step through (interaction.md 6.1), in the
    /// order last drawn, and their focus handles.
    block_order: Vec<record::Block>,
    block_focus: std::collections::HashMap<record::Block, FocusHandle>,
    /// A block to bring into view once laid out (stepped to, or the entry
    /// "Logged as a decision" opened).
    reveal_block: std::rc::Rc<std::cell::Cell<Option<record::Block>>>,
    /// An entry to focus once the timeline is loaded.
    pending_entry: Option<EntryId>,
    /// Section folds (components-records.md 5): the folded sections
    /// another process wrote in, what each section held at the last load,
    /// and the headers' places for anchoring a fold change.
    fold_unread: std::collections::HashSet<fold::Section>,
    fold_stamps: std::collections::HashMap<fold::Section, fold::Stamps>,
    fold_anchor: fold_ui::Anchor,
    /// The fold toggle with the keyboard, as of this frame.
    fold_focused: Option<fold::Section>,
    /// The kept drafts (interaction.md 6.6): whether they were asked for
    /// and read, and those read back, opened at the next frame (an editor
    /// needs the window).
    drafts_read: bool,
    drafts_asked: bool,
    pending_drafts: Vec<(resume::DraftField, String)>,
    /// The kept scroll and focus to restore once the page is first drawn,
    /// and the pending write of the scroll (interaction.md 6.6).
    restore: Option<resume::PageState>,
    scroll_write: Task<()>,
    _load: Task<()>,
    load: PageLoad,
    _subs: Vec<Subscription>,
}

/// An open editor and its text, compared to know that nothing was typed.
#[derive(PartialEq)]
struct OpenText {
    editor: gpui::EntityId,
    item: Option<i64>,
    stored: String,
    shown: String,
}

/// The due date picker opened on a row of the topic table (`D`).
struct TableDue {
    row: usize,
    topic: TopicId,
    picker: Entity<DuePicker>,
    anchor: AnchorBounds,
    _sub: Subscription,
}

/// The entry menu: Edit, Copy as Markdown, Change type, Delete; "Change
/// type" turns it into the three types.
#[derive(Clone, Debug)]
struct EntryMenu {
    entry: Entry,
    kinds: bool,
    highlight: usize,
}

/// The types an entry can be changed to, in menu order.
const ENTRY_KINDS: [EntryKind; 3] = [
    EntryKind::Progress,
    EntryKind::Decision,
    EntryKind::Discussion,
];

impl EventEmitter<PageEvent> for RecordPage {}

impl Focusable for RecordPage {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

/// The record a page is about, as a trash record.
fn record_of(owner: Owner) -> Record {
    match owner {
        Owner::Project(id) => Record::Project(id),
        Owner::Epic(id) => Record::Epic(id),
        Owner::Topic(id) => Record::Topic(id),
    }
}

impl RecordPage {
    #[cfg(windows)]
    /// The status menu is open (the chat's web view hides under it).
    pub fn menu_open(&self) -> bool {
        self.status_menu.is_some()
            || self.entry_menu.is_some()
            || self.due_picker.is_some()
            || self.table_due.is_some()
            || self.questions_menu_open()
            || self.folder_menu_open()
    }

    pub fn new(
        ws: Entity<Workspace>,
        owner: Owner,
        _window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let writer = cx.entity_id().as_u64();
        let subs = vec![
            cx.observe(&ws, |page, _, cx| page.reload_if_moved(cx)),
            // The next page of the record owns the drafts this one leaves.
            cx.on_release(move |page, _| {
                use resume::DraftField::{Description, Entry, Question, State};
                for field in [State, Description, Entry, Question] {
                    drafts::release(&resume::draft_key(page.owner, field), writer);
                }
            }),
            // The Overview counts in local days: a new day recounts.
            cx.observe_global::<due::Today>(|page, cx| page.reload(cx)),
        ];
        let mut page = Self {
            ws,
            owner,
            data: None,
            gone: false,
            filter: EntryFilterKind::All,
            focus: cx.focus_handle(),
            title_edit: None,
            saving_title: false,
            state_edit: None,
            description_edit: None,
            description_tray: None,
            entry_tray: None,
            status_menu: None,
            entry_menu: None,
            entry_edit: None,
            scroll: gpui::ScrollHandle::new(),
            fit: Default::default(),
            region_scroll: Default::default(),
            own_rows: None,
            loads: 0,
            deleted_questions: Default::default(),
            adding_topic: false,
            reveal_editor: Default::default(),
            status_anchor: AnchorBounds::default(),
            entry_anchor: AnchorBounds::default(),
            folder_ui: folders::FolderUi::default(),
            table_filter: table::Filter::Open,
            table_sort: None,
            kb_unfolded: Default::default(),
            kb_menu: Default::default(),
            kb_inherited_open: false,
            kb_flags: Default::default(),
            kb_row_focus: Default::default(),
            kb_rows: Default::default(),
            _kb_git: Task::ready(()),
            id_copied: false,
            props_hover: false,
            table_height: Default::default(),
            table_floor: 0.,
            seen_revision: 0,
            due_picker: None,
            _due_sub: None,
            due_anchor: AnchorBounds::default(),
            due_focus: cx.focus_handle(),
            reveal_due: Default::default(),
            chip: None,
            reveal_table: Default::default(),
            focus_first_row: false,
            table_focus: cx.focus_handle(),
            row_focus: Vec::new(),
            row_ids: Default::default(),
            table_due: None,
            q: questions::QuestionUi::default(),
            drawn_columns: 0,
            block_order: Vec::new(),
            block_focus: Default::default(),
            reveal_block: Default::default(),
            pending_entry: None,
            fold_unread: Default::default(),
            fold_stamps: Default::default(),
            fold_anchor: Default::default(),
            fold_focused: None,
            drafts_read: false,
            drafts_asked: false,
            pending_drafts: Vec::new(),
            restore: settings::current(cx).pages.get(&owner.to_string()).cloned(),
            scroll_write: Task::ready(()),
            _load: Task::ready(()),
            load: PageLoad::new(),
            _subs: subs,
        };
        page.reload(cx);
        page
    }

    pub fn topic(&self) -> Option<TopicId> {
        match self.owner {
            Owner::Topic(id) => Some(id),
            _ => None,
        }
    }

    fn reload_if_moved(&mut self, cx: &mut Context<Self>) {
        let ws = self.ws.read(cx);
        let (revision, epoch) = (ws.revision, ws.git_epoch);
        if revision != self.seen_revision {
            self.seen_revision = revision;
            self.reload(cx);
        } else if self.folder_ui_epoch_moved(epoch) {
            // The window regained focus: the git state is read again.
            self.read_git(cx);
        }
    }

    pub fn reload(&mut self, cx: &mut Context<Self>) {
        let owner = self.owner;
        let filter = self.filter;
        let today = due::today(cx);
        let chip = self.chip;
        let task = query(&self.ws.read(cx).db, (owner, filter, today, chip), cx);
        self.load.begin(cx);
        self.loads += 1;
        let load = self.loads;
        self._load = cx.spawn(async move |page, cx| {
            let loaded = task.await;
            let paths = loaded.as_ref().ok().map(|d| d.folders.paths());
            let _ = page.update(cx, |page, cx| {
                match loaded {
                    Ok(mut data) => {
                        page.load.answer("page", Ok(()));
                        // Until the check answers, folders render as before
                        // (found when new), so nothing flickers.
                        if let Some(old) = &page.data {
                            data.folders.missing = old.folders.missing.clone();
                        }
                        page.note_fold_writes(&data, cx);
                        let first = page.data.is_none();
                        let ids: Vec<KbId> = data.kb_flags.iter().map(|(id, _)| *id).collect();
                        page.kb_flags.set_store(data.kb_flags.clone());
                        page.keep_unfolded(&mut data, cx);
                        page.data = Some(data);
                        page.gone = false;
                        // The load that follows the person's own write
                        // brings its rows: their column is laid out again.
                        if let Some((key, after)) = page.own_rows
                            && load >= after
                        {
                            page.own_rows = None;
                            page.fit.borrow_mut().rows_changed(key);
                        }
                        page.read_kb_git(ids, cx);
                        if first {
                            page.read_drafts(cx);
                        }
                    }
                    // Deleted (here or by another process): stay readable
                    // with the notice, keep the last data.
                    Err(acta_core::Error::NotFound(_)) => {
                        page.load.answer("page", Ok(()));
                        page.gone = true;
                    }
                    // Any other failure is the load error (components.md
                    // 5, Page states); a reload keeps the last data under
                    // it, with its editors and drafts.
                    Err(err) => {
                        page.load.answer::<()>("page", Err(err));
                    }
                }
                cx.notify();
            });
            // Existence on this computer, checked off the store.
            if let Some(paths) = paths {
                let missing = cx
                    .background_executor()
                    .spawn(async move { crate::workspace::missing_paths(paths) })
                    .await;
                let _ = page.update(cx, |page, cx| {
                    if let Some(data) = page.data.as_mut() {
                        data.folders.missing = missing;
                    }
                    page.read_git(cx);
                    cx.notify();
                });
            }
        });
    }

    // ---- writes ----

    fn project_id(&self) -> Option<acta_core::model::ProjectId> {
        self.data.as_ref().map(|d| d.project.0)
    }

    fn set_status(&mut self, status: Status, cx: &mut Context<Self>) {
        let Some(id) = self.topic() else { return };
        let Some(old) = self
            .data
            .as_ref()
            .and_then(|d| d.topic.as_ref())
            .map(|t| t.status)
        else {
            return;
        };
        self.status_menu = None;
        if old == status {
            cx.notify();
            return;
        }
        // Optimistic: the page shows it in this frame; the reload after the
        // write shows what was stored.
        if let Some(topic) = self.data.as_mut().and_then(|d| d.topic.as_mut()) {
            topic.status = status;
        }
        cx.notify();
        self.ws.update(cx, |ws, cx| ws.set_status(id, status, cx));
    }

    /// Open the due date picker on the Due row (`D`, `Enter` or a click on
    /// the row, "Set due date..."). `reveal`: scroll the row into view by
    /// the least amount (from the palette, the human asked).
    pub fn open_due_picker(&mut self, reveal: bool, window: &mut Window, cx: &mut Context<Self>) {
        let Some(data) = &self.data else { return };
        let current = data.due_on;
        let today = due::today(cx);
        let picker = cx.new(|cx| DuePicker::new(today, current, window, cx));
        let sub = cx.subscribe_in(
            &picker,
            window,
            |page, _, event: &DuePickerEvent, window, cx| {
                let DuePickerEvent::Done(outcome) = *event;
                page.close_due_picker(outcome, window, cx);
            },
        );
        self.status_menu = None;
        self.due_picker = Some(picker);
        self._due_sub = Some(sub);
        self.reveal_due.set(reveal);
        cx.notify();
    }

    #[cfg(debug_assertions)]
    /// Debug builds' captures: type into the open picker, and press Enter.
    pub fn dev_type_due(
        &mut self,
        input: &str,
        enter: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if let Some(picker) = &self.due_picker {
            picker.update(cx, |p, cx| p.dev_type(input, enter, window, cx));
        }
    }

    /// `D`: on a focused row of the topic table, the picker of that topic,
    /// anchored to the row's title; anywhere else on the page, the page's
    /// own Due row (the focused element wins, components-records.md 5).
    pub fn open_due_here(&mut self, reveal: bool, window: &mut Window, cx: &mut Context<Self>) {
        let Some((row, topic)) = self.focused_row(window) else {
            self.open_due_picker(reveal, window, cx);
            return;
        };
        let current = self
            .data
            .as_ref()
            .and_then(|d| d.all_topics().into_iter().find(|t| t.id == topic))
            .and_then(|t| t.due_on);
        let today = due::today(cx);
        let picker = cx.new(|cx| DuePicker::new(today, current, window, cx));
        let sub = cx.subscribe_in(
            &picker,
            window,
            |page, _, event: &DuePickerEvent, window, cx| {
                let DuePickerEvent::Done(outcome) = *event;
                let Some(due) = page.table_due.take() else {
                    return;
                };
                if let Outcome::Set(date) = outcome {
                    page.ws
                        .update(cx, |ws, cx| ws.set_due(Owner::Topic(due.topic), date, cx));
                }
                if let Some(handle) = page.row_focus.get(due.row) {
                    window.focus(handle, cx);
                }
                cx.notify();
            },
        );
        self.table_due = Some(TableDue {
            row,
            topic,
            picker,
            anchor: AnchorBounds::default(),
            _sub: sub,
        });
        cx.notify();
    }

    #[cfg(debug_assertions)]
    /// Debug builds' captures: `D` on the table's first row.
    pub fn dev_due_on_first_row(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(first) = self.row_focus.first() {
            window.focus(first, cx);
        }
        self.open_due_here(false, window, cx);
    }

    /// The table row with keyboard focus, and its topic.
    fn focused_row(&self, window: &Window) -> Option<(usize, TopicId)> {
        let row = self.row_focus.iter().position(|h| h.is_focused(window))?;
        let topic = *self.row_ids.borrow().get(row)?;
        Some((row, topic))
    }

    /// What "Set due date..." and "Clear due date" act on from this page:
    /// a focused table row's topic, else the page's record; with its date.
    pub fn due_target(&self, window: &Window) -> Option<(Owner, Option<Date>)> {
        let data = self.data.as_ref()?;
        Some(match self.focused_row(window) {
            Some((_, topic)) => {
                let due = data
                    .all_topics()
                    .into_iter()
                    .find(|t| t.id == topic)
                    .and_then(|t| t.due_on);
                (Owner::Topic(topic), due)
            }
            None => (self.owner, data.due_on),
        })
    }

    /// Close the picker, write what it set, and put focus back on the row.
    fn close_due_picker(&mut self, outcome: Outcome, window: &mut Window, cx: &mut Context<Self>) {
        self.due_picker = None;
        self._due_sub = None;
        if let Outcome::Set(due) = outcome {
            self.set_due(due, cx);
        }
        window.focus(&self.due_focus, cx);
        cx.notify();
    }

    /// Set or clear the date: optimistic, one undo step, no toast.
    pub fn set_due(&mut self, due: Option<Date>, cx: &mut Context<Self>) {
        let Some(data) = self.data.as_mut() else {
            return;
        };
        if data.due_on == due {
            return;
        }
        data.due_on = due;
        if let Some(topic) = data.topic.as_mut() {
            topic.due_on = due;
        }
        let owner = self.owner;
        self.ws.update(cx, |ws, cx| ws.set_due(owner, due, cx));
        cx.notify();
    }

    /// Whether "More" (a project) or "Needs attention" (an epic) is open,
    /// as remembered (layout.md 4.7, record ids only).
    fn overview_open(&self, cx: &App) -> bool {
        let key = self.owner.to_string();
        settings::current(cx).overview_open.contains(&key)
    }

    /// "More" / "Less", or the epic's "Needs attention" folded or not.
    pub fn set_overview_open(&mut self, open: bool, cx: &mut Context<Self>) {
        let key = self.owner.to_string();
        settings::change(cx, |p| {
            p.overview_open.retain(|k| *k != key);
            if open {
                p.overview_open.push(key);
            }
        });
        cx.notify();
    }

    // ---- section folds (components-records.md 5, Section fold) ----

    pub fn fold_kind(&self) -> fold::Kind {
        match self.owner {
            Owner::Topic(_) => fold::Kind::Topic,
            Owner::Epic(_) => fold::Kind::Epic,
            Owner::Project(_) => fold::Kind::Project,
        }
    }

    fn folded(&self, section: fold::Section, cx: &App) -> bool {
        fold::is_folded(&settings::current(cx).folds, self.fold_kind(), section)
    }

    /// The foldable sections drawn now, in reading order, with whether
    /// each is folded.
    fn drawn_sections(&self, cx: &App) -> Vec<(fold::Section, bool)> {
        let Some(data) = &self.data else {
            return Vec::new();
        };
        let has_topics = !data.all_topics().is_empty();
        self.fold_kind()
            .sections()
            .iter()
            .copied()
            .filter(|s| match s {
                fold::Section::Overview => data.overview.is_some() && has_topics,
                fold::Section::Topics => has_topics,
                // Drawn only with text, like an unset property (Who writes
                // what); an editor correcting it keeps it while open.
                fold::Section::Description => {
                    self.description_edit.is_some() || editable(&data.description)
                }
                _ => true,
            })
            .map(|s| (s, self.folded(s, cx)))
            .collect()
    }

    /// Fold or unfold one section from its toggle; the toggle keeps its
    /// place on screen.
    pub fn set_fold(
        &mut self,
        section: fold::Section,
        folded: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let kind = self.fold_kind();
        let order: Vec<fold::Section> = self.drawn_sections(cx).iter().map(|s| s.0).collect();
        self.fold_anchor.hold(Some(section), &order, &self.scroll);
        if folded {
            self.focus_toggle_if_inside(&[section], window, cx);
        } else {
            self.fold_unread.remove(&section);
        }
        settings::change(cx, |p| {
            fold::set(&mut p.folds, kind, section, folded);
        });
        cx.notify();
    }

    /// "Collapse all sections" / "Expand all sections" (`Mod+Shift+[` /
    /// `]`): the section holding the top of the viewport keeps its header
    /// where it is. The epic's Needs attention, remembered per epic, goes
    /// with them.
    pub fn set_all_folds(&mut self, folded: bool, window: &mut Window, cx: &mut Context<Self>) {
        let kind = self.fold_kind();
        let order: Vec<fold::Section> = self.drawn_sections(cx).iter().map(|s| s.0).collect();
        self.fold_anchor.hold(None, &order, &self.scroll);
        if folded {
            self.focus_toggle_if_inside(&order, window, cx);
        } else {
            self.fold_unread.clear();
        }
        settings::change(cx, |p| {
            if folded {
                fold::collapse_all(&mut p.folds, kind);
            } else {
                fold::expand_all(&mut p.folds, kind);
            }
        });
        if matches!(self.owner, Owner::Epic(_))
            && self
                .data
                .as_ref()
                .and_then(|d| d.overview.as_ref())
                .is_some()
        {
            self.set_overview_open(!folded, cx);
        }
        cx.notify();
    }

    /// Whether the palette offers "Collapse all sections" (a section is
    /// unfolded) and "Expand all sections" (one is folded).
    pub fn fold_commands(&self, cx: &App) -> (bool, bool) {
        let drawn = self.drawn_sections(cx);
        (drawn.iter().any(|(_, f)| !f), drawn.iter().any(|(_, f)| *f))
    }

    /// Reveal: the reader is taken inside `section`, which unfolds and
    /// stays unfolded as if the human had unfolded it.
    pub fn reveal_section(&mut self, section: fold::Section, cx: &mut Context<Self>) {
        if !self.folded(section, cx) {
            return;
        }
        let kind = self.fold_kind();
        self.fold_unread.remove(&section);
        settings::change(cx, |p| {
            fold::reveal(&mut p.folds, kind, section);
        });
        cx.notify();
    }

    /// The foldable section that holds the keyboard, if any.
    fn focused_section(&self, window: &Window, cx: &App) -> Option<fold::Section> {
        match self.focused_block(window) {
            Some(record::Block::Description) => return Some(fold::Section::Description),
            Some(record::Block::Questions) => return Some(fold::Section::Questions),
            Some(record::Block::Entry(_)) => return Some(fold::Section::Timeline),
            _ => {}
        }
        if self.q.row_focus.iter().any(|h| h.is_focused(window)) {
            return Some(fold::Section::Questions);
        }
        if self
            .kb_row_focus
            .borrow()
            .iter()
            .any(|h| h.is_focused(window))
            || self
                .kb_unfolded
                .page()
                .is_some_and(|p| p.focus_handle(cx).contains_focused(window, cx))
        {
            return Some(fold::Section::Knowledge);
        }
        if self.table_focus.contains_focused(window, cx) {
            return Some(fold::Section::Topics);
        }
        None
    }

    /// A section that holds the keyboard when it folds gives it to its
    /// toggle.
    fn focus_toggle_if_inside(
        &mut self,
        sections: &[fold::Section],
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if let Some(section) = self.focused_section(window, cx)
            && sections.contains(&section)
        {
            let handle = self.block_handle(record::Block::Fold(section), cx);
            window.focus(&handle, cx);
        }
    }

    /// Another process wrote inside a folded section: its unread dot,
    /// until it is unfolded or the page is left.
    fn note_fold_writes(&mut self, data: &Loaded, cx: &App) {
        for section in self.fold_kind().sections() {
            let stamps = data.fold_stamps(*section);
            // The description has one stamp, the text: a change marks only
            // when Claude Code made the page's last write.
            let by_claude = data.updated_by == Author::Claude;
            if self.folded(*section, cx)
                && fold::wrote_in(*section, self.fold_stamps.get(section), &stamps, by_claude)
            {
                self.fold_unread.insert(*section);
            }
            self.fold_stamps.insert(*section, stamps);
        }
    }

    /// A section's fold toggle: a block of the page (`Up` / `Down`, `Tab`),
    /// `Enter` or `Space` toggles, `Left` folds, `Right` unfolds.
    fn fold_toggle(
        &self,
        section: fold::Section,
        label: Key,
        count: Option<String>,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> gpui::Stateful<gpui::Div> {
        let folded = self.folded(section, cx);
        let name = text(locale, label);
        let tip = tr(
            locale,
            if folded {
                Key::SectionUnfold
            } else {
                Key::SectionFold
            },
            &[("section", Arg::Text(&name))],
        );
        let look = ui::FoldLook {
            folded,
            focused: self.fold_focused == Some(section),
            unread: self.fold_unread.contains(&section),
        };
        let toggle = ui::fold_toggle(
            SharedString::from(format!("fold-{section:?}")),
            name,
            count,
            look,
            tip,
            t,
        )
        .on_click(cx.listener(move |page, _, window, cx| {
            cx.stop_propagation();
            page.set_fold(section, !folded, window, cx);
        }))
        .on_key_down(cx.listener(move |page, event: &KeyDownEvent, window, cx| {
            if event.keystroke.modifiers.modified() {
                return;
            }
            match event.keystroke.key.as_str() {
                "enter" | "space" => page.set_fold(section, !folded, window, cx),
                "left" => page.set_fold(section, true, window, cx),
                "right" => page.set_fold(section, false, window, cx),
                _ => return,
            }
            cx.stop_propagation();
        }))
        .child(self.fold_anchor.measure(section, &self.scroll));
        self.block_el(record::Block::Fold(section), toggle, t)
    }

    /// Whether the page shows an Overview whose "More" (or expansion) the
    /// palette can toggle, and whether it is open.
    pub fn overview_state(&self, cx: &App) -> Option<bool> {
        match self.owner {
            Owner::Project(_) | Owner::Epic(_) => Some(self.overview_open(cx)),
            Owner::Topic(_) => None,
        }
    }

    /// Open the list behind a figure of the Overview (components-records.md
    /// 5, Click-through): the table with its chip or its Overdue segment,
    /// scrolled to and with focus on its first row; the inbox; the
    /// knowledge page's stale memories.
    pub fn show_filter(&mut self, filter: OverviewFilter, cx: &mut Context<Self>) {
        let Some(project) = self.project_id() else {
            return;
        };
        match filter {
            OverviewFilter::Inbox => cx.emit(PageEvent::Open(Route::Inbox(project))),
            OverviewFilter::StaleMemories => cx.emit(PageEvent::KbChip(
                project,
                crate::kb_model::Chip::ToCheck,
                Some(KbKind::Memory),
            )),
            OverviewFilter::Overdue => {
                self.chip = None;
                self.table_filter = table::Filter::Overdue;
                self.table_sort = None;
                self.reveal_table_now(cx);
            }
            chip => {
                self.chip = Some(chip);
                self.table_sort = None;
                self.reveal_table_now(cx);
            }
        }
    }

    /// The Overview's late answers: the Questions page of this project or
    /// epic with Overdue selected.
    pub fn show_late_answers(&mut self, cx: &mut Context<Self>) {
        cx.emit(PageEvent::LateAnswers(self.owner));
    }

    /// Scroll to the table and focus its first row once the page reloaded
    /// (the human asked, so 6.5 rule 2 is not broken).
    fn reveal_table_now(&mut self, cx: &mut Context<Self>) {
        self.reveal_section(fold::Section::Topics, cx);
        self.reveal_table.set(true);
        self.focus_first_row = true;
        self.reload(cx);
        cx.notify();
    }

    /// The chip's `x`, `Backspace` on it or `Esc` in the list: back to the
    /// segmented control at Open.
    fn clear_chip(&mut self, cx: &mut Context<Self>) {
        if self.chip.take().is_some() {
            self.table_filter = table::Filter::Open;
            self.reload(cx);
            cx.notify();
        }
    }

    pub fn edit_title(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(data) = &self.data else { return };
        let title = data.title.clone();
        let state = cx.new(|cx| InputState::new(window, cx).default_value(title));
        state.update(cx, |state, cx| state.focus(window, cx));
        let sub =
            cx.subscribe_in(
                &state,
                window,
                |page, _, event: &InputEvent, window, cx| match event {
                    InputEvent::PressEnter { .. } => page.commit_title(window, cx),
                    InputEvent::Blur => page.commit_title(window, cx),
                    _ => {}
                },
            );
        self._subs.push(sub);
        self.title_edit = Some(state);
        cx.notify();
    }

    /// Save the title. The editor stays, with the typed text, until the
    /// write succeeds; a failure leaves it open (interaction.md 6.4).
    fn commit_title(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.saving_title {
            return;
        }
        let Some(state) = self.title_edit.clone() else {
            return;
        };
        let new = state.read(cx).value().trim().to_owned();
        let Some(data) = self.data.as_ref() else {
            return;
        };
        if new.is_empty() || new == data.title {
            self.title_edit = None;
            window.focus(&self.focus, cx);
            cx.notify();
            return;
        }
        self.saving_title = true;
        let owner = self.owner;
        let task = self.ws.update(cx, |ws, cx| ws.rename(owner, new, cx));
        cx.spawn_in(window, async move |page, cx| {
            let saved = task.await.is_ok();
            let _ = page.update_in(cx, |page, window, cx| {
                page.saving_title = false;
                if saved {
                    page.title_edit = None;
                    window.focus(&page.focus, cx);
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn cancel_title(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.title_edit = None;
        window.focus(&self.focus, cx);
        cx.notify();
    }

    fn open_editor(&mut self, description: bool, window: &mut Window, cx: &mut Context<Self>) {
        self.open_editor_with(description, None, true, window, cx);
        self.take_draft_left(Self::draft_field(description), window, cx);
    }

    /// Open the state or description editor on `draft` (a kept draft) or
    /// the stored text; `focus` gives it the keyboard.
    fn open_editor_with(
        &mut self,
        description: bool,
        draft: Option<String>,
        focus: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if self.data.is_none() {
            return;
        }
        // Correction only (components-records.md 5, Who writes what): an
        // empty state or description has no editor; Claude Code writes it.
        let value = self.stored_text(description);
        if !editable(&value) {
            return;
        }
        let state = cx.new(|cx| {
            MdEditor::new(window, cx)
                .auto_grow(3, 16)
                .default_value(draft.unwrap_or(value))
        });
        crate::editors::track_md(&state, crate::editors::Class::Correction);
        let ws = self.ws.clone();
        state.update(cx, |e, _| e.set_workspace(&ws));
        if focus {
            state.update(cx, |state, cx| state.focus(window, cx));
        }
        crate::voice::attach(&state, window, cx);
        let sub = cx.subscribe_in(
            &state,
            window,
            move |page, _, event: &InputEvent, window, cx| match event {
                InputEvent::PressEnter {
                    secondary: true, ..
                } => page.commit_editor(description, window, cx),
                InputEvent::Change => page.write_draft(description, cx),
                // The editor with the keyboard owns the record's draft.
                InputEvent::Focus => drafts::claim(
                    &resume::draft_key(page.owner, Self::draft_field(description)),
                    cx.entity_id().as_u64(),
                ),
                _ => {}
            },
        );
        self._subs.push(sub);
        if description {
            self.description_edit = Some(state);
            // A description takes files on topics and epics (ADR 0012, 1).
            let owner = match self.owner {
                Owner::Topic(id) => Some(AttachOwner::Topic(id)),
                Owner::Epic(id) => Some(AttachOwner::Epic(id)),
                Owner::Project(_) => None,
            };
            self.description_tray = owner.map(|owner| self.new_tray(owner, cx));
        } else {
            self.state_edit = Some(state);
        }
        cx.notify();
    }

    // ---- resume (interaction.md 6.6) ----

    /// The page scrolled: its position is kept 500 ms after it stops.
    fn keep_scroll(&mut self, cx: &mut Context<Self>) {
        let timer = cx
            .background_executor()
            .timer(std::time::Duration::from_millis(500));
        self.scroll_write = cx.spawn(async move |page, cx| {
            timer.await;
            let _ = page.update(cx, |page, cx| {
                let top = zoom::eff(-page.scroll.offset().y);
                let key = page.owner.to_string();
                if settings::current(cx).pages.get(&key).map(|s| s.scroll)
                    != Some(top.max(0.).round() as u32)
                {
                    settings::change(cx, |p| {
                        resume::set_scroll(&mut p.pages, &key, top);
                    });
                }
            });
        });
    }

    /// The element to give the keyboard back to on the next launch: an
    /// open editor, else the focused block.
    pub fn kept_focus(&self, window: &Window, cx: &App) -> Option<String> {
        self.kept_block(window, cx).map(resume::focus_key)
    }

    fn kept_block(&self, window: &Window, cx: &App) -> Option<record::Block> {
        let has = |editor: &Option<Entity<MdEditor>>| {
            editor
                .as_ref()
                .is_some_and(|e| e.read(cx).focus_handle(cx).contains_focused(window, cx))
        };
        if has(&self.state_edit) {
            return Some(record::Block::State);
        }
        if has(&self.description_edit) {
            return Some(record::Block::Description);
        }
        self.focused_block(window)
    }

    /// Scroll to the kept position (GPUI clamps it to the page) and, when
    /// the page has the keyboard, give it to the kept element if it still
    /// exists.
    fn apply_restore(
        &mut self,
        kept: resume::PageState,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if kept.scroll > 0 {
            let x = self.scroll.offset().x;
            self.scroll
                .set_offset(gpui::point(x, -px(kept.scroll as f32)));
        }
        let block = kept.focus.as_deref().and_then(resume::focus_block);
        if let Some(block) = block
            && self.focus.contains_focused(window, cx)
        {
            let editor = match block {
                record::Block::State => self.state_edit.clone(),
                record::Block::Description => self.description_edit.clone(),
                _ => None,
            };
            if let Some(editor) = editor {
                editor.update(cx, |e, cx| e.focus(window, cx));
            } else if self.block_order.contains(&block) {
                let handle = self.block_handle(block, cx);
                window.focus(&handle, cx);
            }
        }
        cx.notify();
    }

    // ---- drafts (data.md request 15, interaction.md 6.6) ----

    fn draft_field(description: bool) -> resume::DraftField {
        if description {
            resume::DraftField::Description
        } else {
            resume::DraftField::State
        }
    }

    /// The stored text an editor started from.
    fn stored_text(&self, description: bool) -> String {
        let Some(data) = &self.data else {
            return String::new();
        };
        if description {
            data.description.clone()
        } else {
            data.topic
                .as_ref()
                .map(|t| t.state.clone())
                .unwrap_or_default()
        }
    }

    /// The editor changed: its text goes to the encrypted database 400 ms
    /// after the last change, so a crash or a restart keeps it.
    fn write_draft(&mut self, description: bool, cx: &mut Context<Self>) {
        let editor = if description {
            &self.description_edit
        } else {
            &self.state_edit
        };
        let Some(editor) = editor else { return };
        let typed = editor.read(cx).value().to_string();
        let value = resume::draft_value(&typed, &self.stored_text(description));
        let key = resume::draft_key(self.owner, Self::draft_field(description));
        let db = self.ws.read(cx).db.clone();
        drafts::changed(&db, key, cx.entity_id().as_u64(), value, cx);
    }

    /// The editor saved or was cancelled: its draft goes.
    fn clear_draft(&mut self, description: bool, cx: &mut Context<Self>) {
        self.discard_field(Self::draft_field(description), cx);
    }

    /// Keep `value` as the page's draft of `field` (`None`: no draft).
    pub(super) fn write_field(
        &self,
        field: resume::DraftField,
        value: Option<String>,
        cx: &mut Context<Self>,
    ) {
        let key = resume::draft_key(self.owner, field);
        let db = self.ws.read(cx).db.clone();
        drafts::changed(&db, key, cx.entity_id().as_u64(), value, cx);
    }

    /// The editor of `field` saved or was cancelled: its draft goes.
    pub(super) fn discard_field(&self, field: resume::DraftField, cx: &mut Context<Self>) {
        let key = resume::draft_key(self.owner, field);
        let db = self.ws.read(cx).db.clone();
        drafts::discard(&db, key, cx.entity_id().as_u64(), cx);
    }

    /// The editor of `field` has the keyboard: it owns the draft.
    pub(super) fn claim_field(&self, field: resume::DraftField, cx: &mut Context<Self>) {
        drafts::claim(
            &resume::draft_key(self.owner, field),
            cx.entity_id().as_u64(),
        );
    }

    /// A kept draft's editor opens again with it (interaction.md 6.6).
    fn reopen_draft(
        &mut self,
        field: resume::DraftField,
        draft: String,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        drafts::reopened(
            &resume::draft_key(self.owner, field),
            cx.entity_id().as_u64(),
        );
        match field {
            resume::DraftField::State => {
                self.open_editor_with(false, Some(draft), false, window, cx)
            }
            resume::DraftField::Description => {
                self.open_editor_with(true, Some(draft), false, window, cx)
            }
            resume::DraftField::Entry => {
                let Some((id, text)) = resume::decode_item(&draft) else {
                    return;
                };
                let entry = self
                    .data
                    .as_ref()
                    .and_then(|d| d.entries.iter().find(|e| e.id.0 == id).cloned());
                match entry {
                    Some(entry) => self.start_entry_edit_with(entry, Some(text), false, window, cx),
                    // The entry is gone: so is its draft.
                    None => self.discard_field(field, cx),
                }
            }
            resume::DraftField::Question => {
                let Some((id, text)) = resume::decode_item(&draft) else {
                    return;
                };
                self.reopen_composer(id, text, window, cx);
            }
            _ => {}
        }
    }

    /// The open editor of `field`: itself, the entry or question it edits,
    /// what is stored and what it shows.
    fn open_text(&self, field: resume::DraftField, cx: &App) -> Option<OpenText> {
        use resume::DraftField as F;
        let of = |editor: &Entity<MdEditor>, item, stored| OpenText {
            editor: editor.entity_id(),
            item,
            stored,
            shown: editor.read(cx).value().to_string(),
        };
        match field {
            F::State => Some(of(self.state_edit.as_ref()?, None, self.stored_text(false))),
            F::Description => Some(of(
                self.description_edit.as_ref()?,
                None,
                self.stored_text(true),
            )),
            F::Entry => {
                let (id, editor) = self.entry_edit.as_ref()?;
                let entries = &self.data.as_ref()?.entries;
                let entry = entries.iter().find(|e| e.id == *id)?;
                Some(of(editor, Some(id.0), entry.text.clone()))
            }
            F::Question => self.composer_text(cx),
            _ => None,
        }
    }

    /// The editor of `field` just opened on the stored text: a draft left
    /// for it since the page loaded (by the record's page in another group)
    /// takes its place, unless something was typed meanwhile. It stays the
    /// draft of the editor that typed it.
    pub(super) fn take_draft_left(
        &mut self,
        field: resume::DraftField,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(open) = self.open_text(field, cx) else {
            return;
        };
        let key = resume::draft_key(self.owner, field);
        let task = self
            .ws
            .read(cx)
            .db
            .run(cx, move |store| store.local_value(&key));
        cx.spawn_in(window, async move |page, cx| {
            let Ok(Some(draft)) = task.await else { return };
            let _ = page.update_in(cx, |page, window, cx| {
                if page.open_text(field, cx).as_ref() != Some(&open) {
                    return;
                }
                let draft = match open.item {
                    None => draft,
                    Some(item) => match resume::decode_item(&draft) {
                        Some((id, text)) if id == item => text,
                        _ => return,
                    },
                };
                if resume::draft_value(&draft, &open.stored).is_none() {
                    return;
                }
                drafts::reopened(
                    &resume::draft_key(page.owner, field),
                    cx.entity_id().as_u64(),
                );
                let editor = match field {
                    resume::DraftField::State => page.state_edit.clone(),
                    resume::DraftField::Description => page.description_edit.clone(),
                    resume::DraftField::Entry => page.entry_edit.as_ref().map(|(_, e)| e.clone()),
                    _ => return page.show_composer_draft(draft, window, cx),
                };
                if let Some(editor) = editor {
                    editor.update(cx, |e, cx| e.show_text(draft, cx));
                }
                cx.notify();
            });
        })
        .detach();
    }

    /// Once the page first loaded: the editors that had a draft reopen
    /// with it, unfocused (the kept focus says where the keyboard goes).
    fn read_drafts(&mut self, cx: &mut Context<Self>) {
        if std::mem::replace(&mut self.drafts_asked, true) {
            return;
        }
        let owner = self.owner;
        let prefix = resume::draft_prefix(owner);
        let task = self.ws.read(cx).db.run(cx, move |store| {
            let exists = store.record_exists(owner)?;
            drafts::read_kept(store, &prefix, exists)
        });
        cx.spawn(async move |page, cx| {
            let kept = task.await.unwrap_or_default();
            let _ = page.update(cx, |page, cx| {
                page.drafts_read = true;
                for (key, value) in kept {
                    let Some(field) = resume::draft_field(owner, &key) else {
                        continue;
                    };
                    let keep = match field {
                        resume::DraftField::Description => {
                            page.description_edit.is_none()
                                && resume::draft_value(&value, &page.stored_text(true)).is_some()
                        }
                        resume::DraftField::State => {
                            page.topic().is_some()
                                && page.state_edit.is_none()
                                && resume::draft_value(&value, &page.stored_text(false)).is_some()
                        }
                        resume::DraftField::Entry => page.entry_edit.is_none(),
                        resume::DraftField::Question => page.q.composer.is_none(),
                        _ => false,
                    };
                    // A draft of an editor that no longer exists (a blank
                    // state or description, a new question, before Who
                    // writes what) goes.
                    let orphan = match field {
                        resume::DraftField::Description => !editable(&page.stored_text(true)),
                        resume::DraftField::State => !editable(&page.stored_text(false)),
                        resume::DraftField::Question => {
                            resume::decode_item(&value).is_none_or(|(id, _)| id <= 0)
                        }
                        _ => false,
                    };
                    if orphan {
                        page.draft_to_note(field, &value, cx);
                    } else if keep {
                        page.pending_drafts.push((field, value));
                    }
                }
                cx.notify();
            });
        })
        .detach();
    }

    /// A kept draft of an editor that no longer exists (written before Who
    /// writes what) becomes an inbox note with its text, as the human's,
    /// then goes: nothing typed is lost. A draft with no text just goes.
    pub(super) fn draft_to_note(
        &mut self,
        field: resume::DraftField,
        value: &str,
        cx: &mut Context<Self>,
    ) {
        let text = orphan_text(field, value);
        let (Some(text), Some(project)) = (text, self.project_id()) else {
            self.discard_field(field, cx);
            return;
        };
        let task = self.ws.update(cx, |ws, cx| {
            ws.write_picked(cx, move |store| {
                store.add_note(project, &text, Author::Human)
            })
        });
        cx.spawn(async move |page, cx| {
            if task.await.is_ok() {
                let _ = page.update(cx, |page, cx| page.discard_field(field, cx));
            }
        })
        .detach();
    }

    fn new_tray(
        &mut self,
        owner: AttachOwner,
        cx: &mut Context<Self>,
    ) -> Entity<crate::attach_ui::Tray> {
        let ws = self.ws.clone();
        let held = self
            .data
            .as_ref()
            .and_then(|d| d.files.get(&owner).cloned())
            .unwrap_or_default();
        let tray = cx.new(|cx| crate::attach_ui::Tray::new(ws, Some(owner), held, cx));
        self._subs.push(cx.observe(&tray, |_, _, cx| cx.notify()));
        tray
    }

    /// An editor was saved: the files it added get their rows on `owner`.
    fn commit_tray(
        &self,
        tray: Option<Entity<crate::attach_ui::Tray>>,
        owner: AttachOwner,
        cx: &mut Context<Self>,
    ) {
        if let (Some(tray), Some(project)) = (tray, self.project_id()) {
            tray.update(cx, |tray, cx| tray.commit(owner, project, cx));
        }
    }

    /// Save the description or current state. The editor stays open with
    /// the typed text until the write succeeds; a failure keeps it.
    fn commit_editor(&mut self, description: bool, window: &mut Window, cx: &mut Context<Self>) {
        let editor = if description {
            self.description_edit.clone()
        } else {
            self.state_edit.clone()
        };
        let Some(editor) = editor else { return };
        let value = editor.read(cx).value().trim_end().to_owned();
        let owner = self.owner;
        if description {
            let files_owner = match owner {
                Owner::Topic(id) => Some(AttachOwner::Topic(id)),
                Owner::Epic(id) => Some(AttachOwner::Epic(id)),
                Owner::Project(_) => None,
            };
            if let Some(files_owner) = files_owner {
                let tray = self.description_tray.clone();
                self.commit_tray(tray, files_owner, cx);
            }
        }
        let task = self.ws.update(cx, |ws, cx| {
            ws.write(cx, Key::ErrorSave, move |store| {
                let me = Author::Human;
                match (owner, description) {
                    (Owner::Topic(id), true) => store.update_topic(
                        id,
                        TopicPatch {
                            description: Some(value),
                            ..TopicPatch::default()
                        },
                        me,
                    ),
                    (Owner::Topic(id), false) => store.update_topic(
                        id,
                        TopicPatch {
                            state: Some(value),
                            ..TopicPatch::default()
                        },
                        me,
                    ),
                    (Owner::Epic(id), _) => store.update_epic(
                        id,
                        EpicPatch {
                            description: Some(value),
                            ..EpicPatch::default()
                        },
                        me,
                    ),
                    (Owner::Project(id), _) => store.update_project(
                        id,
                        ProjectPatch {
                            description: Some(value),
                            ..ProjectPatch::default()
                        },
                        me,
                    ),
                }
            })
        });
        cx.spawn_in(window, async move |page, cx| {
            if task.await.is_ok() {
                let _ = page.update_in(cx, |page, window, cx| {
                    let open = if description {
                        &mut page.description_edit
                    } else {
                        &mut page.state_edit
                    };
                    // Only the editor that was saved closes.
                    if open.as_ref() == Some(&editor) {
                        *open = None;
                        page.clear_draft(description, cx);
                        if description {
                            page.description_tray = None;
                        }
                        window.focus(&page.focus, cx);
                    }
                    cx.notify();
                });
            }
        })
        .detach();
    }

    /// `Esc` in an editor: close it; its text is dropped from the editor
    /// but the stored value was never changed (drafts are request 15).
    fn cancel_editors(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        // The files the editors added go with them (the record's stay).
        for tray in [self.description_tray.take(), self.entry_tray.take()]
            .into_iter()
            .flatten()
        {
            tray.update(cx, |tray, cx| tray.discard(cx));
        }
        if self.state_edit.is_some() {
            self.clear_draft(false, cx);
        }
        if self.entry_edit.is_some() {
            self.discard_field(resume::DraftField::Entry, cx);
        }
        if self.description_edit.is_some() {
            self.clear_draft(true, cx);
        }
        let had = self.state_edit.take().is_some()
            | self.description_edit.take().is_some()
            | self.status_menu.take().is_some()
            | self.entry_menu.take().is_some()
            | self.entry_edit.take().is_some();
        if had {
            window.focus(&self.focus, cx);
        }
        cx.notify();
    }

    /// Debug builds, the `focus-walk` hook: the blocks `Up` / `Down` step
    /// through, in order.
    #[cfg(debug_assertions)]
    pub fn dev_blocks(&self) -> Vec<record::Block> {
        self.block_order.clone()
    }

    /// Debug builds, the `focus-walk` hook: give `block` the keyboard, and
    /// say whether it has it.
    #[cfg(debug_assertions)]
    pub fn dev_focus_block(
        &mut self,
        block: record::Block,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> bool {
        self.focus_block(block, window, cx);
        self.focused_block(window) == Some(block)
    }

    /// Debug builds, the `focus-walk` hook: whether `block` has the
    /// keyboard.
    #[cfg(debug_assertions)]
    pub fn dev_has_focus(&self, block: record::Block, window: &Window) -> bool {
        self.focused_block(window) == Some(block)
    }

    /// Debug builds, the `focus-walk` hook: whether the current state has
    /// no text, and whether its editor is open.
    #[cfg(debug_assertions)]
    pub fn dev_state(&self) -> (bool, bool) {
        (
            !editable(&self.stored_text(false)),
            self.state_edit.is_some(),
        )
    }

    /// Debug builds: the description editor, or the editor of the newest
    /// entry with files, for captures.
    #[cfg(debug_assertions)]
    pub fn dev_files_editor(&mut self, entry: bool, window: &mut Window, cx: &mut Context<Self>) {
        if !entry {
            self.open_editor(true, window, cx);
            return;
        }
        let found = self.data.as_ref().and_then(|d| {
            d.entries
                .iter()
                .find(|e| d.files.contains_key(&AttachOwner::Entry(e.id)))
                .cloned()
        });
        if let Some(e) = found {
            self.start_entry_edit(e, window, cx);
        }
    }

    /// Debug builds: a menu open for captures (`status-menu`, or the
    /// `entry-menu` of the newest entry that is not a system event).
    #[cfg(debug_assertions)]
    pub fn dev_menu(&mut self, which: &str, window: &mut Window, cx: &mut Context<Self>) {
        match which {
            "status-menu" => self.status_menu = Some(0),
            "entry-menu" => {
                let entry = self.data.as_ref().and_then(|d| {
                    record::timeline_entries(&d.entries)
                        .into_iter()
                        .find(|e| e.kind != EntryKind::System)
                });
                if let Some(entry) = entry {
                    self.open_entry_menu(entry, window, cx);
                }
            }
            _ => {}
        }
        cx.notify();
    }

    // ---- the entry menu ----

    fn open_entry_menu(&mut self, entry: Entry, window: &mut Window, cx: &mut Context<Self>) {
        self.entry_menu = Some(EntryMenu {
            entry,
            kinds: false,
            highlight: 0,
        });
        window.focus(&self.focus, cx);
        cx.notify();
    }

    /// Choose row `index` of the open entry menu.
    fn choose_entry_item(&mut self, index: usize, window: &mut Window, cx: &mut Context<Self>) {
        let Some(menu) = self.entry_menu.take() else {
            return;
        };
        let entry = menu.entry;
        if menu.kinds {
            if let Some(kind) = ENTRY_KINDS.get(index) {
                self.write_entry(&entry, entry.text.clone(), *kind, cx);
            }
            cx.notify();
            return;
        }
        match index {
            0 => self.start_entry_edit(entry, window, cx),
            1 => cx.write_to_clipboard(ClipboardItem::new_string(entry.text.clone())),
            2 => {
                let at = ENTRY_KINDS
                    .iter()
                    .position(|k| *k == entry.kind)
                    .unwrap_or(0);
                self.entry_menu = Some(EntryMenu {
                    entry,
                    kinds: true,
                    highlight: at,
                });
            }
            _ => self.delete_entry(&entry, cx),
        }
        cx.notify();
    }

    /// Edit: the body becomes the multi-line editor in place.
    fn start_entry_edit(&mut self, entry: Entry, window: &mut Window, cx: &mut Context<Self>) {
        self.start_entry_edit_with(entry, None, true, window, cx);
        self.take_draft_left(resume::DraftField::Entry, window, cx);
    }

    /// The entry's editor, on `draft` (a kept draft) or its text.
    fn start_entry_edit_with(
        &mut self,
        entry: Entry,
        draft: Option<String>,
        focus: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let id = entry.id;
        let state = cx.new(|cx| {
            MdEditor::new(window, cx)
                .auto_grow(3, 16)
                .default_value(draft.unwrap_or_else(|| entry.text.clone()))
        });
        crate::editors::track_md(&state, crate::editors::Class::Correction);
        let ws = self.ws.clone();
        state.update(cx, |e, _| e.set_workspace(&ws));
        if focus {
            state.update(cx, |state, cx| state.focus(window, cx));
        }
        crate::voice::attach(&state, window, cx);
        let sub = cx.subscribe_in(
            &state,
            window,
            move |page, editor, event: &InputEvent, window, cx| match event {
                InputEvent::PressEnter {
                    secondary: true, ..
                } => {
                    let text = editor.read(cx).value().trim_end().to_owned();
                    if !text.trim().is_empty() {
                        page.write_entry(&entry, text, entry.kind, cx);
                        let tray = page.entry_tray.take();
                        page.commit_tray(tray, AttachOwner::Entry(entry.id), cx);
                        page.entry_edit = None;
                        page.discard_field(resume::DraftField::Entry, cx);
                        window.focus(&page.focus, cx);
                        cx.notify();
                    }
                }
                InputEvent::Change => {
                    let typed = editor.read(cx).value().to_string();
                    let value = resume::draft_value(&typed, &entry.text)
                        .map(|t| resume::encode_item(entry.id.0, &t));
                    page.write_field(resume::DraftField::Entry, value, cx);
                }
                InputEvent::Focus => page.claim_field(resume::DraftField::Entry, cx),
                _ => {}
            },
        );
        self._subs.push(sub);
        self.entry_edit = Some((id, state));
        self.entry_tray = Some(self.new_tray(AttachOwner::Entry(id), cx));
        self.reveal_editor.set(true);
        cx.notify();
    }

    /// Save an entry's text and type, undoably.
    fn write_entry(
        &mut self,
        entry: &Entry,
        text: String,
        kind: EntryKind,
        cx: &mut Context<Self>,
    ) {
        if text == entry.text && kind == entry.kind {
            return;
        }
        let id = entry.id;
        let back = (entry.text.clone(), entry.kind);
        let project = self.project_id();
        self.ws.update(cx, |ws, cx| {
            ws.undoable(cx, project, None, move |store| {
                store.update_entry(id, &text, kind, Author::Human)?;
                let now = store.entry(id)?;
                Ok((
                    Undo::Entry {
                        id,
                        back,
                        expect: (now.text, now.kind),
                    },
                    (),
                ))
            });
        });
    }

    fn delete_entry(&mut self, entry: &Entry, cx: &mut Context<Self>) {
        let record = Record::Entry(entry.id);
        let project = self.project_id();
        self.ws.update(cx, |ws, cx| ws.delete(record, project, cx));
    }

    fn restore_record(&mut self, cx: &mut Context<Self>) {
        let record = record_of(self.owner);
        let project = self.project_id();
        self.ws
            .update(cx, |ws, cx| ws.restore(record, project, None, cx).detach());
    }

    // ---- keys ----

    // ---- blocks (interaction.md 6.1) ----

    /// "Logged as a decision": the entry is focused and brought into view,
    /// now or once the timeline is loaded. An entry the timeline does not
    /// show (another filter) shows it with every type first.
    pub fn focus_entry(&mut self, entry: EntryId, window: &mut Window, cx: &mut Context<Self>) {
        // Reveal: a folded timeline unfolds first (Section fold).
        self.reveal_section(fold::Section::Timeline, cx);
        self.block_order = self.block_order_now(cx);
        let block = record::Block::Entry(entry);
        let loaded = self
            .data
            .as_ref()
            .is_some_and(|d| d.entries.iter().any(|e| e.id == entry));
        if loaded && self.block_order.contains(&block) {
            self.focus_block(block, window, cx);
            return;
        }
        if self.data.is_some() && self.filter != EntryFilterKind::All {
            self.filter = EntryFilterKind::All;
            self.reload(cx);
        }
        self.pending_entry = Some(entry);
        cx.notify();
    }

    /// The blocks as the next frame will draw them (after a fold change).
    fn block_order_now(&self, cx: &App) -> Vec<record::Block> {
        let Some(data) = &self.data else {
            return Vec::new();
        };
        let shown = record::timeline_entries(&data.entries);
        let folders = data.folders.active().is_some();
        record::blocks(
            &arrangement::reading_order(self.fold_kind(), self.drawn_columns),
            folders,
            &shown,
            &self.drawn_sections(cx),
        )
    }

    /// The handle of a block, made the first time it is drawn.
    fn block_handle(&mut self, block: record::Block, cx: &mut Context<Self>) -> FocusHandle {
        self.block_focus
            .entry(block)
            .or_insert_with(|| cx.focus_handle())
            .clone()
    }

    /// The block with the keyboard.
    fn focused_block(&self, window: &Window) -> Option<record::Block> {
        self.block_order.iter().copied().find(|b| {
            self.block_focus
                .get(b)
                .is_some_and(|h| h.is_focused(window))
        })
    }

    /// Focus a block and scroll it into view by the least amount.
    pub(super) fn focus_block(
        &mut self,
        block: record::Block,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let handle = self.block_handle(block, cx);
        window.focus(&handle, cx);
        self.reveal_block.set(Some(block));
        cx.notify();
    }

    /// The columns of this page when its group has room for them (layout.md
    /// 4.2.2); `None` when it is stacked.
    fn grid(&self) -> Option<Vec<f32>> {
        ui::fitted::columns(match self.owner {
            Owner::Topic(_) => ui::page_grid::GridPage::Topic,
            Owner::Epic(_) => ui::page_grid::GridPage::Epic,
            Owner::Project(_) => ui::page_grid::GridPage::Project,
        })
    }

    /// Draw the sections of the region `key`, `width` wide, at its width
    /// and revealing into its scroll, until the scope is dropped.
    fn region_scope(&self, key: ui::fitted::RegionKey, width: f32) -> ui::ColumnScope {
        *self.region_scroll.borrow_mut() = Some(self.fit.borrow_mut().scroll(key));
        ui::column_scope(
            width - 2. * ui::fitted::REGION_SIDE,
            ui::fitted::REGION_SIDE,
        )
    }

    /// The page fitted to its group, its sections as the regions of
    /// [`arrangement::groups`]. `None` when they cannot keep their floors at
    /// this size: the page is then stacked.
    #[allow(clippy::too_many_arguments)]
    fn render_fitted(
        &mut self,
        data: &Loaded,
        widths: Vec<f32>,
        due_focused: bool,
        window: &mut Window,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        use ui::fitted::{Column, Item, Region};
        let kind = self.fold_kind();
        let three = widths.len() == 3;
        // An epic or a project in three columns: B and C are one column of
        // two rows, two regions side by side above, the topics across both
        // below.
        let across = three && kind != fold::Kind::Topic;
        let mut group_widths = widths.clone();
        if across {
            group_widths.push(widths[1] + widths[2]);
        }
        let mut groups: Vec<Vec<Region>> = Vec::new();
        for (group, width) in arrangement::groups(kind, three)
            .into_iter()
            .zip(group_widths)
        {
            let mut regions = Vec::new();
            for (place, shape) in group {
                let key = arrangement::region_key(kind, place);
                let scope = self.region_scope(key, width);
                let part = self.render_place(place, data, due_focused, window, locale, t, cx);
                drop(scope);
                regions.extend(part.map(|part| part.region(key, shape)));
            }
            groups.push(regions);
        }
        *self.region_scroll.borrow_mut() = None;

        let stack = |width: f32, regions: Vec<Region>| Column {
            width,
            items: regions.into_iter().map(Item::Region).collect(),
        };
        let mut groups = groups.into_iter();
        let mut columns = Vec::new();
        if across {
            let mut next = || groups.next().unwrap_or_default();
            columns.push(stack(widths[0], next()));
            let above = Item::Row {
                key: match kind {
                    fold::Kind::Epic => "epic.above",
                    _ => "project.above",
                },
                cap: 0.38,
                flex: false,
                cells: vec![(widths[1], next()), (widths[2], next())],
            };
            let mut below = stack(widths[1] + widths[2], next());
            below.items.insert(0, above);
            columns.push(below);
        } else {
            columns.extend(widths.iter().zip(groups).map(|(w, g)| stack(*w, g)));
        }
        // A record deleted while open says so in a bar at the bottom, not
        // in the head (4.2.2, Notices).
        let bar = self.render_gone(locale, t, cx).map(|notice| {
            div()
                .px(px(ui::fitted::REGION_SIDE))
                .py(px(8.))
                .child(notice)
                .into_any_element()
        });
        let head = ui::fitted::head(self.render_title(data, true, t, cx), None, t);
        // The record shown is this page's own act input: another one is
        // laid out afresh.
        ui::fitted::page(
            &self.fit,
            cx.entity_id(),
            &format!("{:?}", self.owner),
            head,
            columns,
            bar,
            t,
        )
    }

    /// The part `place` of a fitted page, drawn at its region's width;
    /// `None` when its section does not exist.
    #[allow(clippy::too_many_arguments)]
    fn render_place(
        &mut self,
        place: arrangement::Place,
        data: &Loaded,
        due_focused: bool,
        window: &mut Window,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Option<Part> {
        use arrangement::Place;
        use fold::Section as S;
        match place {
            Place::Properties => {
                let body = div()
                    .flex()
                    .flex_col()
                    .child(self.render_properties(data, true, due_focused, window, locale, t, cx))
                    .children(self.render_claude_line(locale, t, cx))
                    .into_any_element();
                Some(Part::new(None, Some(body), 0., 0.))
            }
            Place::State => Some(self.render_state_region(data, locale, t, cx)),
            Place::Section(S::Overview) => self.render_overview(data, locale, t, cx),
            Place::Section(S::Description) => self.render_description(data, locale, t, cx),
            Place::Section(S::Questions) => {
                Some(self.render_questions(data, locale, t, window, cx))
            }
            Place::Section(S::Transcripts) => self.render_transcripts(data, locale, t, cx),
            Place::Section(S::Knowledge) => Some(self.render_knowledge(data, locale, t, cx)),
            Place::Section(S::Timeline) => Some(self.render_timeline(data, locale, t, cx)),
            Place::Section(S::Topics) => Some(self.render_table(data, locale, t, cx)),
            // Sections of the contact page and the inbox.
            Place::Section(S::Address | S::Asked | S::Report | S::Filed) => None,
        }
    }

    /// The notice of a record deleted while open, with Restore.
    fn render_gone(
        &self,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        if !self.gone {
            return None;
        }
        Some(
            ui::notice(
                Some((Icon::Info, t.text_secondary)),
                text(locale, Key::DeletedNotice),
                t,
            )
            .child(
                ui::button(
                    "deleted-restore",
                    text(locale, Key::DeletedRestore),
                    Variant::Ghost,
                    false,
                    t,
                )
                .on_click(cx.listener(|page, _, _, cx| page.restore_record(cx))),
            )
            .into_any_element(),
        )
    }

    /// Whether the sections being drawn are a fitted page's region.
    pub(super) fn in_region(&self) -> bool {
        self.region_scroll.borrow().is_some()
    }

    /// The scroll a block reveals itself in: its region's on a fitted
    /// page, else the page's.
    pub(super) fn reveal_scroll(&self) -> gpui::ScrollHandle {
        self.region_scroll
            .borrow()
            .clone()
            .unwrap_or_else(|| self.scroll.clone())
    }

    /// `task` writes rows of the region `key` with the region's own
    /// controls (4.2.2, Changes to a region's own rows): once it succeeds,
    /// the load started after it lays out the region's column again. A
    /// failed write is no act.
    pub(super) fn own_rows_after<R: 'static>(
        &mut self,
        key: ui::fitted::RegionKey,
        task: gpui::Task<Result<R, crate::workspace::WriteError>>,
        cx: &mut Context<Self>,
    ) {
        cx.spawn(async move |page, cx| {
            let ok = task.await.is_ok();
            let _ = page.update(cx, |page, cx| {
                if ok {
                    page.own_rows_written(key, cx);
                } else {
                    page.own_rows = None;
                }
            });
        })
        .detach();
    }

    /// The person's own write of rows of `key` is in the store: the next
    /// load brings it, and is the act.
    fn own_rows_written(&mut self, key: ui::fitted::RegionKey, cx: &mut Context<Self>) {
        self.reload(cx);
        self.own_rows = Some((key, self.loads));
    }

    /// A topic was created while this page was shown: when its table's
    /// `+` asked for it, the table's column is laid out again (an act of
    /// the table's own rows); a topic from elsewhere only adds a row.
    pub fn topic_created(&mut self, cx: &mut Context<Self>) {
        if !std::mem::take(&mut self.adding_topic) {
            return;
        }
        let key = match self.owner {
            Owner::Project(_) => "project.topics",
            Owner::Epic(_) => "epic.topics",
            Owner::Topic(_) => return,
        };
        self.own_rows_written(key, cx);
    }

    /// `Mod+Z` or `Mod+Shift+Z` in this page's group took `step` back:
    /// when it added or removed rows of one of its regions, that is the
    /// same act as the write it undid.
    pub fn step_taken_back(&mut self, step: &crate::workspace::Undo, cx: &mut Context<Self>) {
        let owner = self.owner;
        let shown: Vec<acta_core::model::QuestionId> = self
            .data
            .as_ref()
            .map(|d| {
                let s = &d.questions.section;
                s.open.iter().chain(&s.closed).map(|q| q.id).collect()
            })
            .unwrap_or_default();
        let ours = |o: Owner| o == owner;
        let here = |id: acta_core::model::QuestionId| {
            shown.contains(&id) || self.deleted_questions.contains(&id)
        };
        if questions::changes_rows(step, &ours, &here) {
            let key = self.questions_region();
            self.own_rows_written(key, cx);
        }
    }

    /// A block's element: its focus handle, the ring for the keyboard, and
    /// the measure that brings it into view once stepped to. The handles
    /// are made before drawing, in `render`.
    pub(super) fn block_el(
        &self,
        block: record::Block,
        el: gpui::Stateful<gpui::Div>,
        t: &Tokens,
    ) -> gpui::Stateful<gpui::Div> {
        let handle = self.block_focus.get(&block).cloned();
        let reveal = std::rc::Rc::clone(&self.reveal_block);
        let scroll = self.reveal_scroll();
        // A section's header row is pinned over its region's scroll on a
        // fitted page: always in view, and outside what that scroll moves.
        let pinned =
            self.in_region() && matches!(block, record::Block::Fold(_) | record::Block::Questions);
        ui::focusable(el, t, false)
            .when_some(handle, |this, h| this.track_focus(&h))
            .relative()
            .child(ui::measure(move |bounds, window| {
                if reveal.get() == Some(block) {
                    reveal.set(None);
                    if !pinned {
                        ui::scroll_into_view(&scroll, bounds, ui::Reveal::Whole);
                        window.refresh();
                    }
                }
            }))
    }

    /// `Up` / `Down` between blocks, `Enter` into the focused one. Whether
    /// the key was taken.
    fn block_keys(
        &mut self,
        event: &KeyDownEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> bool {
        let k = &event.keystroke;
        if k.modifiers.modified() {
            return false;
        }
        let at = self.focused_block(window);
        let on_page = self.focus.is_focused(window);
        match k.key.as_str() {
            "up" | "down" if at.is_some() || on_page => {
                if let Some(to) = record::step_block(&self.block_order, at, k.key == "up") {
                    self.focus_block(to, window, cx);
                }
            }
            "enter" => match at {
                Some(record::Block::Title) => self.edit_title(window, cx),
                Some(record::Block::State) => self.open_editor(false, window, cx),
                Some(record::Block::Description) => self.open_editor(true, window, cx),
                Some(record::Block::Questions) => self.enter_questions(window, cx),
                Some(record::Block::Folders) => self.enter_folders(window, cx),
                // The toggle's own keys took it.
                Some(record::Block::Fold(_)) => return false,
                Some(record::Block::Entry(id)) => {
                    let entry = self
                        .data
                        .as_ref()
                        .and_then(|d| d.entries.iter().find(|e| e.id == id).cloned());
                    match entry {
                        Some(entry) => self.start_entry_edit(entry, window, cx),
                        None => return false,
                    }
                }
                None => return false,
            },
            _ => return false,
        }
        cx.stop_propagation();
        cx.notify();
        true
    }

    fn on_key(&mut self, event: &KeyDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(menu) = self.entry_menu.as_mut() {
            if event.keystroke.modifiers.modified() {
                return;
            }
            let rows = if menu.kinds { ENTRY_KINDS.len() } else { 4 };
            match event.keystroke.key.as_str() {
                "up" => menu.highlight = menu.highlight.saturating_sub(1),
                "down" => menu.highlight = (menu.highlight + 1).min(rows - 1),
                "enter" | "space" => {
                    let at = menu.highlight;
                    self.choose_entry_item(at, window, cx);
                }
                "escape" => self.entry_menu = None,
                _ => return,
            }
            cx.stop_propagation();
            cx.notify();
            return;
        }
        if self.folder_keys(event, window, cx) {
            return;
        }
        if event.keystroke.key == "escape" && self.cancel_q_drag(cx) {
            cx.stop_propagation();
            return;
        }
        if self.status_menu.is_none()
            && self.focused_block(window) == Some(record::Block::Folders)
            && self.folder_row_keys(event, window, cx)
        {
            return;
        }
        if self.status_menu.is_none() && self.block_keys(event, window, cx) {
            return;
        }
        let Some(highlight) = self.status_menu else {
            if event.keystroke.key == "escape"
                && self.chip.is_some()
                && self.table_focus.contains_focused(window, cx)
            {
                self.clear_chip(cx);
                cx.stop_propagation();
            }
            return;
        };
        let key = event.keystroke.key.as_str();
        if event.keystroke.modifiers.modified() {
            return;
        }
        match key {
            "up" => self.status_menu = Some(highlight.saturating_sub(1)),
            "down" => self.status_menu = Some((highlight + 1).min(5)),
            "enter" | "space" => self.set_status(Status::ALL[highlight], cx),
            "escape" => self.status_menu = None,
            digit if digit.len() == 1 => {
                if let Some(n) = digit.chars().next().and_then(|c| c.to_digit(10))
                    && (1..=6).contains(&n)
                {
                    self.set_status(Status::ALL[n as usize - 1], cx);
                } else {
                    return;
                }
            }
            _ => return,
        }
        let _ = window;
        cx.stop_propagation();
        cx.notify();
    }
}

// ---- rendering ----

/// The meta line's text around the id (components-records.md 5): the
/// sentence of `meta.record` cut where the id goes, so the id can be its
/// own control in any language; without an id, all of `meta.updated`.
pub(crate) fn meta_parts(locale: Locale, with_id: bool, at: i64, by: Author) -> (String, String) {
    const MARK: &str = "\u{1}";
    let when = when::long(locale, at);
    let author = when::author(locale, by);
    let args = [
        ("id", Arg::Text(MARK)),
        ("when", Arg::Text(&when)),
        ("author", Arg::Text(&author)),
    ];
    if !with_id {
        return (String::new(), tr(locale, Key::MetaUpdated, &args[1..]));
    }
    let line = tr(locale, Key::MetaRecord, &args);
    match line.split_once(MARK) {
        Some((before, after)) => (before.to_owned(), after.to_owned()),
        None => (String::new(), line),
    }
}

fn entry_kind_meta(kind: EntryKind) -> (Icon, Key) {
    match kind {
        EntryKind::Progress | EntryKind::System => (Icon::GitCommitHorizontal, Key::EntryProgress),
        EntryKind::Decision => (Icon::Signpost, Key::EntryDecision),
        EntryKind::Discussion => (Icon::MessageSquare, Key::EntryDiscussion),
    }
}

impl RecordPage {
    fn render_title(
        &self,
        data: &Loaded,
        one_line: bool,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        if let Some(state) = &self.title_edit {
            // The editor keeps the title's own size (QA: it shrank to the
            // input's default while editing).
            return type_scale::TITLE
                .el()
                .border_b(px(1.))
                .border_color(t.border_strong)
                .on_action(
                    cx.listener(|page, _: &Escape, window, cx| page.cancel_title(window, cx)),
                )
                .child(ui::role_input(Input::new(state), type_scale::TITLE))
                .into_any_element();
        }
        let title = type_scale::TITLE
            .el()
            .id("page-title")
            .text_color(t.text_primary)
            .cursor_text()
            .rounded(px(RADIUS_SM))
            .on_click(cx.listener(|page, _, window, cx| page.edit_title(window, cx)))
            // A fitted page's head is one line: a longer title ends in an
            // ellipsis and shows whole in its tooltip (layout.md 4.2.2).
            .when(one_line, |this| {
                this.truncate().tooltip(ui::tip(data.title.clone()))
            })
            .child(data.title.clone());
        self.block_el(record::Block::Title, title, t)
            .into_any_element()
    }

    #[allow(clippy::too_many_arguments)]
    fn render_properties(
        &self,
        data: &Loaded,
        fitted: bool,
        due_focused: bool,
        window: &Window,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let mut rows: Vec<(String, AnyElement)> = Vec::new();
        // An unset optional value has no row (components-records.md 5).
        let due_row = data.due_on.is_some();
        match self.owner {
            Owner::Topic(_) => {
                let topic = data.topic.as_ref();
                let status = topic.map(|t| t.status).unwrap_or(Status::Planned);
                let status_button = ui::ghost_value("prop-status", t)
                    .relative()
                    .child(ui::status_glyph(status, 16., t))
                    .child(text(locale, ui::status_key(status)))
                    .child(self.status_anchor.measure())
                    .on_click(cx.listener(move |page, _, window, cx| {
                        page.status_menu =
                            Some(Status::ALL.iter().position(|s| *s == status).unwrap_or(0));
                        window.focus(&page.focus, cx);
                        cx.notify();
                    }));
                let menu = self
                    .status_menu
                    .map(|highlight| self.render_status_menu(status, highlight, t, cx));
                rows.push((
                    text(locale, Key::PropStatus),
                    div().child(status_button).children(menu).into_any_element(),
                ));
                if due_row {
                    rows.push((
                        text(locale, Key::PropDue),
                        self.render_due(data, locale, t, cx),
                    ));
                }
                if let Some(report) = self.render_report(data, locale, t, cx) {
                    rows.push((text(locale, Key::PropReportTo), report));
                }
                let epic = match &data.epic {
                    Some((epic, name)) => {
                        let epic = *epic;
                        link(("prop-epic", 0usize), name.clone(), t)
                            .on_click(cx.listener(move |_, _, _, cx| {
                                cx.emit(PageEvent::Open(Route::Epic(epic)))
                            }))
                            .into_any_element()
                    }
                    None => div()
                        .text_color(t.text_tertiary)
                        .child(text(locale, Key::CommonNone))
                        .into_any_element(),
                };
                rows.push((text(locale, Key::PropEpic), epic));
            }
            Owner::Epic(_) | Owner::Project(_) => {
                rows.push((text(locale, Key::PropProgress), progress(data, locale, t)));
                if due_row {
                    rows.push((
                        text(locale, Key::PropDue),
                        self.render_due(data, locale, t, cx),
                    ));
                }
                if matches!(self.owner, Owner::Epic(_))
                    && let Some(report) = self.render_report(data, locale, t, cx)
                {
                    rows.push((text(locale, Key::PropReportTo), report));
                }
            }
        }
        rows.push((
            text(locale, Key::PropFolders),
            self.render_folders(data, locale, t, cx),
        ));
        let labels: Vec<&str> = rows.iter().map(|(l, _)| l.as_str()).collect();
        let width = ui::label_width(&labels, cx);
        // The add chips (components-records.md 5): only while the pointer
        // is over the block (its band included) or the picker they open is
        // open, drawn in the 24 band under the meta line, which is empty at
        // rest: they never move the page (components.md 5, revealed
        // controls).
        let report_chip = !matches!(self.owner, Owner::Project(_)) && data.report.to.is_none();
        let wanted = self.props_hover
            || self.due_picker.is_some()
            || due_focused
            || self.report_chip_wanted(window);
        let chips = ((!due_row || report_chip) && wanted)
            .then(|| self.render_add_chips(!due_row, report_chip, locale, t, cx));
        div()
            .id("properties")
            .flex()
            .flex_col()
            .when(!fitted, |this| this.mt(px(12.)))
            .on_hover(cx.listener(|page, hovered: &bool, _, cx| {
                if page.props_hover != *hovered {
                    page.props_hover = *hovered;
                    cx.notify();
                }
            }))
            .children(
                rows.into_iter()
                    .map(|(label, value)| ui::property(label, width, value, t)),
            )
            .child(self.render_meta(data, locale, t, cx))
            // In a region the band is part of it: what would hang under
            // the region's edge would be cut.
            .child(add_band(chips, width).when(fitted, |band| band.mb(px(0.))))
            .into_any_element()
    }

    /// The add chip of an unset Due (components-records.md 5): a compact
    /// ghost button, `plus` 14 and "Due date" in `type.small` tertiary; the
    /// picker hangs from it.
    fn render_add_chips(
        &self,
        due: bool,
        report: bool,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let hover = t.fill_hover;
        let chip = ui::focusable(type_scale::SMALL.el().id("prop-add-due"), t, false)
            .relative()
            .track_focus(&self.due_focus)
            .flex()
            .flex_row()
            .items_center()
            .gap(px(4.))
            .h(px(24.))
            .px(px(8.))
            .ml(px(-8.))
            .rounded(px(RADIUS_SM))
            .text_color(t.text_tertiary)
            .hover(move |s| s.bg(hover))
            .on_click(cx.listener(|page, _, window, cx| page.open_due_picker(false, window, cx)))
            .child(icon(Icon::Plus, 14., t.text_tertiary))
            .child(text(locale, Key::PropAddDue))
            .child(self.due_anchor.measure());
        let picker = self.due_picker.as_ref().and_then(|p| {
            self.due_anchor
                .below_at(p.clone(), crate::menu::Align::Start, 2)
        });
        div()
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .h(px(24.))
            .when(due, |this| this.child(chip).children(picker))
            .when(report, |this| {
                this.child(self.render_report_chip(locale, t, cx))
            })
            .into_any_element()
    }

    /// The meta line under the block (components-records.md 5): "T-42 ·
    /// Updated 2 h ago by Claude Code", `type.small` tertiary; the id in
    /// mono at 12 is a ghost control that copies it; the time has the full
    /// date as its tooltip. A project shows no id.
    fn render_meta(
        &self,
        data: &Loaded,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let id = match self.owner {
            Owner::Topic(id) => Some(id.to_string()),
            Owner::Epic(id) => Some(id.to_string()),
            Owner::Project(_) => None,
        };
        let (before, after) = meta_parts(locale, id.is_some(), data.updated_at, data.updated_by);
        let full = when::datetime(locale, data.updated_at);
        let mut line = type_scale::SMALL
            .el()
            .flex()
            .flex_row()
            .items_center()
            .min_h(px(20.))
            .mt(px(4.))
            .text_color(t.text_tertiary)
            .font_features(type_scale::tabular());
        if !before.is_empty() {
            line = line.child(before);
        }
        if let Some(id) = id {
            let shown = if self.id_copied {
                text(locale, Key::CommonCopied)
            } else {
                id.clone()
            };
            let hover = t.fill_hover;
            let role = if self.id_copied {
                type_scale::SMALL
            } else {
                type_scale::CODE_SMALL
            };
            line = line.child(
                ui::focusable(role.el().id("meta-id"), t, false)
                    .px(px(4.))
                    .mx(px(-4.))
                    .rounded(px(RADIUS_XS))
                    .text_color(t.text_tertiary)
                    .hover(move |s| s.bg(hover))
                    .tooltip(ui::tip(text(locale, Key::MetaCopyId)))
                    .on_click(cx.listener(move |page, _, _, cx| {
                        cx.write_to_clipboard(ClipboardItem::new_string(id.clone()));
                        page.id_copied = true;
                        cx.notify();
                        cx.spawn(async move |page, cx| {
                            cx.background_executor()
                                .timer(std::time::Duration::from_millis(1500))
                                .await;
                            let _ = page.update(cx, |page, cx| {
                                page.id_copied = false;
                                cx.notify();
                            });
                        })
                        .detach();
                    }))
                    .child(shown),
            );
        }
        line.child(
            div()
                .id("meta-updated")
                .min_w_0()
                .truncate()
                .tooltip(ui::tip(full))
                .child(after),
        )
        .into_any_element()
    }

    /// The Due row (components-records.md 5), drawn only while a date is
    /// set: the date and its relative phrase in two runs; the picker hangs
    /// under it.
    fn render_due(
        &self,
        data: &Loaded,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let today = due::today(cx);
        let open = data.due_open();
        let state = due_state(data.due_on, today, open);
        let value = match data.due_on {
            None => div()
                .text_color(t.text_tertiary)
                .child(text(locale, Key::DueNone))
                .into_any_element(),
            Some(day) => {
                let phrase = due::phrase(locale, state)
                    .map(|(words, tone)| due::phrase_line(words, tone, 14., t));
                div()
                    .flex()
                    .flex_row()
                    .gap(px(8.))
                    .child(
                        div()
                            .text_color(if state == DueState::Closed {
                                t.text_secondary
                            } else {
                                t.text_primary
                            })
                            .child(due::date(locale, day)),
                    )
                    .children(phrase)
                    .into_any_element()
            }
        };
        let reveal = std::rc::Rc::clone(&self.reveal_due);
        let scroll = self.reveal_scroll();
        let button = ui::ghost_value("prop-due", t)
            .relative()
            .track_focus(&self.due_focus)
            .on_click(cx.listener(|page, _, window, cx| page.open_due_picker(false, window, cx)))
            .on_key_down(cx.listener(|page, event: &KeyDownEvent, _, cx| {
                if matches!(event.keystroke.key.as_str(), "delete" | "backspace")
                    && !event.keystroke.modifiers.modified()
                {
                    page.set_due(None, cx);
                    cx.stop_propagation();
                }
            }))
            .child(value)
            .child(self.due_anchor.measure())
            .child(ui::measure(move |bounds, window| {
                if reveal.replace(false) {
                    ui::scroll_into_view(&scroll, bounds, ui::Reveal::Whole);
                    window.refresh();
                }
            }));
        let picker = self.due_picker.as_ref().and_then(|p| {
            self.due_anchor
                .below_at(p.clone(), crate::menu::Align::Start, 2)
        });
        div().child(button).children(picker).into_any_element()
    }

    fn render_status_menu(
        &self,
        current: Status,
        highlight: usize,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let locale = settings::locale(cx);
        let items = Status::ALL.into_iter().enumerate().map(|(i, status)| {
            let trailing = if status == current {
                menu::check(t)
            } else {
                menu::hint((i + 1).to_string(), t)
            };
            menu::item(
                ("status-item", i),
                Some(ui::status_glyph(status, 16., t).into_any_element()),
                text(locale, ui::status_key(status)),
                Some(trailing),
                i == highlight,
                t,
            )
            .on_click(cx.listener(move |page, _, _, cx| page.set_status(status, cx)))
        });
        self.status_anchor
            .below(
                menu::panel("status-menu", t)
                    .on_mouse_down_out(cx.listener(|page, _, _, cx| {
                        page.status_menu = None;
                        cx.notify();
                    }))
                    .children(items),
                menu::Align::Start,
            )
            .unwrap_or_else(|| div().into_any_element())
    }

    /// The current state's label and its "Updated 2 h ago by Claude Code".
    fn state_header(&self, data: &Loaded, locale: Locale, t: &Tokens) -> gpui::Div {
        let meta = data
            .topic
            .as_ref()
            .and_then(|t| t.state_updated_at.zip(t.state_updated_by))
            .map(|(at, by)| {
                let when = when::long(locale, at);
                let author = when::author(locale, by);
                tr(
                    locale,
                    Key::StateUpdated,
                    &[("when", Arg::Text(&when)), ("author", Arg::Text(&author))],
                )
            });
        div()
            .flex()
            .flex_row()
            .items_center()
            .justify_between()
            .gap(px(8.))
            .child(ui::section_header(text(locale, Key::SectionState), t))
            .children(meta.map(|m| {
                type_scale::SMALL
                    .el()
                    .min_w_0()
                    .truncate()
                    .text_color(t.text_tertiary)
                    .child(m)
            }))
    }

    /// The current state's text, its editor, or the line that says who
    /// writes it.
    fn state_body(
        &self,
        data: &Loaded,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        if let Some(editor) = &self.state_edit {
            return editor_box(editor, locale, t, cx);
        }
        let state = data.topic.as_ref().map(|t| t.state.clone());
        let state = state.unwrap_or_default();
        if !editable(&state) {
            // Not an editor (Who writes what): Claude Code writes it.
            return type_scale::READING
                .el()
                .text_color(t.text_tertiary)
                .child(text(locale, Key::StateEmpty))
                .into_any_element();
        }
        markdown_view::short("state-body", state, t).into_any_element()
    }

    /// `el` holds the current state: a click edits it, and it is a block
    /// of the page, unless its editor is open.
    fn state_block(
        &self,
        el: gpui::Stateful<gpui::Div>,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        if self.state_edit.is_some() {
            return el.into_any_element();
        }
        let el = el.when(editable(&self.stored_text(false)), |this| {
            this.cursor_text()
                .on_click(cx.listener(|page, _, window, cx| page.open_editor(false, window, cx)))
        });
        self.block_el(record::Block::State, el, t)
            .into_any_element()
    }

    /// The current state as a region (components-records.md 5): no panel,
    /// its label row pinned over its text.
    fn render_state_region(
        &self,
        data: &Loaded,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Part {
        let body = self.state_body(data, locale, t, cx);
        let el = ui::prose().id("current-state").child(body);
        let header = self.state_header(data, locale, t).h(px(28.));
        Part::new(
            Some(header.into_any_element()),
            Some(self.state_block(el, t, cx)),
            0.,
            0.,
        )
    }

    /// The current state's panel on a stacked page.
    fn render_state(
        &self,
        data: &Loaded,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let body = self.state_body(data, locale, t, cx);
        // A box holding prose: as wide as its prose plus its padding, which
        // hangs into the side padding, and into the 32 above and below it,
        // so its text keeps the column's edge and rhythm (typography.md
        // 3.3, One text edge).
        let hang = ui::DECISION_HANG;
        let el = div()
            .id("current-state")
            .flex()
            .flex_col()
            .max_w(px(ui::prose_measure() + 2. * hang))
            .when(ui::decision_hangs(ui::side_space()), |this| {
                this.mx(px(-hang))
            })
            .gap(px(8.))
            .mt(px(32. - hang))
            .mb(px(-hang))
            .p(px(16.))
            .rounded(px(RADIUS_LG))
            .bg(t.bg_raised)
            .border(px(1.))
            .border_color(t.border_subtle)
            .child(self.state_header(data, locale, t))
            .child(body);
        self.state_block(el, t, cx)
    }

    fn render_description(
        &self,
        data: &Loaded,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Option<Part> {
        // Absent when empty, like an unset property (Who writes what).
        if self.description_edit.is_none() && !editable(&data.description) {
            return None;
        }
        let files_owner = match self.owner {
            Owner::Topic(id) => Some(AttachOwner::Topic(id)),
            Owner::Epic(id) => Some(AttachOwner::Epic(id)),
            Owner::Project(_) => None,
        };
        let strip = match (&self.description_edit, files_owner) {
            (None, Some(owner)) => data.files.get(&owner).and_then(|files| {
                crate::attach_ui::strip(
                    "description",
                    files,
                    crate::attach_ui::StripStyle::Full,
                    t,
                    cx,
                )
            }),
            _ => None,
        };
        let tray = self.description_tray.clone();
        let body: AnyElement = if let Some(editor) = &self.description_edit {
            editor_box_with(editor, tray.as_ref(), locale, t, cx)
        } else {
            markdown_view::short("description-body", data.description.clone(), t).into_any_element()
        };
        let header = self.fold_toggle(
            fold::Section::Description,
            Key::SectionDescription,
            None,
            locale,
            t,
            cx,
        );
        let header = Some(header.into_any_element());
        // Folded: its header alone; a draft in its editor is kept and
        // comes back on unfold (6.4).
        if self.folded(fold::Section::Description, cx) {
            return Some(Part::new(header, None, 32., 4.));
        }
        let el = div()
            .id("description")
            .flex()
            .flex_col()
            .max_w(px(ui::prose_measure()))
            .gap(px(4.))
            .when(self.description_edit.is_none(), |this| {
                this.cursor_text()
                    .on_click(cx.listener(|page, _, window, cx| page.open_editor(true, window, cx)))
            })
            .child(body)
            .children(strip.map(|s| div().mt(px(4.)).child(s)));
        if self.description_edit.is_some() {
            return Some(Part::new(header, Some(el.into_any_element()), 32., 4.));
        }
        Some(Part::new(
            header,
            Some(
                self.block_el(record::Block::Description, el, t)
                    .into_any_element(),
            ),
            32.,
            4.,
        ))
    }

    /// Git's flags of the section's entries, read off the UI thread.
    fn read_kb_git(&mut self, ids: Vec<KbId>, cx: &mut Context<Self>) {
        let task = crate::kbq_ui::list_git(&self.ws, ids, cx);
        self._kb_git = cx.spawn(async move |page, cx| {
            let flags = task.await;
            let _ = page.update(cx, |page, cx| {
                page.kb_flags.set_git(flags);
                cx.notify();
            });
        });
    }

    /// The section's rows as read again: the memory edited in place stays
    /// listed.
    fn keep_unfolded(&mut self, data: &mut Loaded, cx: &App) {
        let listed = self.kb_unfolded.id(cx).and_then(|id| {
            let kb = &data.kb;
            let mut all = kb.own.iter().chain(kb.inherited.iter().flat_map(|(_, g)| g));
            all.find(|e| e.id == id).map(|e| e.kind)
        });
        let (Some(id), Some(old)) = (self.kb_unfolded.refresh(listed, cx), &self.data) else {
            return;
        };
        if put_back(&old.kb.own, &mut data.kb.own, id) {
            return;
        }
        for (owner, group) in &old.kb.inherited {
            match data.kb.inherited.iter_mut().find(|(o, _)| o == owner) {
                Some((_, new)) if put_back(group, new, id) => {}
                None if group.iter().any(|e| e.id == id) => {
                    data.kb.inherited.push((*owner, group.clone()))
                }
                _ => {}
            }
        }
    }

    /// The knowledge rows about to be drawn. A row's focus follows its
    /// entry; the handle of one that left goes to the row in its place.
    fn set_kb_rows(&self, rows: Vec<KbSummary>, cx: &mut Context<Self>) {
        let old = self.kb_rows.replace(rows);
        let new = self.kb_rows.borrow();
        let mut focus = self.kb_row_focus.borrow_mut();
        let mut spare: Vec<Option<FocusHandle>> = focus.drain(..).map(Some).collect();
        let mut out: Vec<Option<FocusHandle>> = new
            .iter()
            .map(|e| {
                let at = old.iter().position(|o| o.id == e.id)?;
                spare.get_mut(at)?.take()
            })
            .collect();
        for (at, handle) in spare.into_iter().enumerate() {
            let Some(handle) = handle else { continue };
            let Some(free) = (0..=at.min(out.len().saturating_sub(1)))
                .rev()
                .chain(at + 1..out.len())
                .find(|i| out.get(*i).is_some_and(Option::is_none))
            else {
                continue;
            };
            out[free] = Some(handle);
        }
        *focus = out
            .into_iter()
            .map(|h| h.unwrap_or_else(|| cx.focus_handle()))
            .collect();
    }

    /// The focused knowledge row's entry, for the palette.
    pub fn kb_context(&self, window: &Window, cx: &App) -> Option<crate::commands::FocusedKb> {
        if let Some(page) = self.kb_unfolded.page()
            && page.focus_handle(cx).contains_focused(window, cx)
        {
            return page.read(cx).kb_context();
        }
        let i = self
            .kb_row_focus
            .borrow()
            .iter()
            .position(|h| h.is_focused(window))?;
        let entry = self.kb_rows.borrow().get(i)?.clone();
        Some(crate::kb_page::focused_kb(
            &entry,
            &self.kb_flags.reasons(entry.id),
        ))
    }

    /// Keys on a knowledge row and under it (not in its editor): the
    /// menu's, those of its acts, `V`, and `Up` / `Down` along the rows.
    fn kb_row_key(
        &mut self,
        id: KbId,
        event: &KeyDownEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if self.kb_unfolded.editing(cx) == Some(id)
            && self.kb_unfolded.page().is_some_and(|p| {
                p.focus_handle(cx).contains_focused(window, cx)
            })
        {
            return;
        }
        let key = event.keystroke.key.as_str();
        let plain = !event.keystroke.modifiers.modified();
        if self.row_menu_key(id, event, window, cx) || self.row_act_key(id, event, window, cx) {
        } else if plain && key == "v" {
            self.verify_kb(id, cx);
        } else if plain && matches!(key, "up" | "down") {
            let to = {
                let rows = self.kb_rows.borrow();
                let at = rows.iter().position(|e| e.id == id);
                at.and_then(|at| {
                    let to = if key == "up" { at.checked_sub(1)? } else { at + 1 };
                    rows.get(to).map(|e| e.id)
                })
            };
            let Some(to) = to else { return };
            self.focus_row(to, window, cx);
        } else {
            return;
        }
        cx.stop_propagation();
    }

    /// "Mark as still true" on a row: its mark goes at once.
    pub fn verify_kb(&mut self, id: KbId, cx: &mut Context<Self>) {
        let owner = self
            .kb_rows
            .borrow()
            .iter()
            .find(|e| e.id == id)
            .map(|e| e.owner);
        self.kb_flags.mark_verified(id);
        crate::kbq_ui::verify(&self.ws, id, owner, cx);
        cx.notify();
    }

    fn render_kb_row(
        &self,
        entry: &KbSummary,
        index: usize,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let id = entry.id;
        let kind = entry.kind;
        let unread = self.ws.read(cx).is_unread(acta_core::model::Record::Kb(id));
        let reasons = self.kb_flags.reasons(id);
        let signal = crate::kb_page::Signal::of(unread, &reasons, locale);
        let handle = self.kb_row_focus.borrow().get(index).cloned();
        let row = crate::kb_page::kb_row(entry, None, signal, false, index, locale, t)
            .when_some(handle, |row, handle| row.track_focus(&handle))
            // `E` renames the page's record elsewhere: here, the entry.
            .on_action(cx.listener(move |page, _: &EditTitle, window, cx| {
                page.edit_row(id, window, cx)
            }))
            .on_key_down(cx.listener(move |page, event: &KeyDownEvent, window, cx| {
                page.kb_row_key(id, event, window, cx)
            }))
            .on_click(cx.listener(move |page, _, window, cx| match kind {
                KbKind::Document => cx.emit(PageEvent::Open(Route::Kb(id))),
                KbKind::Memory => page.toggle_unfolded(id, window, cx),
            }));
        let row = self.row_with_menu(row, id, locale, t, cx);
        let open = (self.kb_unfolded.id(cx) == Some(id))
            .then(|| self.kb_unfolded.el(Some(self.reveal_scroll())))
            .flatten();
        let Some(open) = open else {
            return row;
        };
        div()
            .flex()
            .flex_col()
            .child(row)
            .child(
                div()
                    .on_action(cx.listener(move |page, _: &EditTitle, window, cx| {
                        page.edit_row(id, window, cx)
                    }))
                    .on_key_down(cx.listener(move |page, event: &KeyDownEvent, window, cx| {
                        page.kb_row_key(id, event, window, cx)
                    }))
                    .child(open),
            )
            .into_any_element()
    }

    /// "Add a transcript" on this topic or epic (components-transcripts.md
    /// 5): the shell opens the dialog.
    pub fn add_transcript(&mut self, file: Option<std::path::PathBuf>, cx: &mut Context<Self>) {
        if matches!(self.owner, Owner::Topic(_) | Owner::Epic(_)) {
            cx.emit(PageEvent::AddTranscript(self.owner, file));
        }
    }

    /// The Transcripts section of a topic or an epic (components-
    /// transcripts.md 5): its bar with the count and `plus`, then a row
    /// per transcript, an epic's own first.
    fn render_transcripts(
        &self,
        data: &Loaded,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Option<Part> {
        if matches!(self.owner, Owner::Project(_)) {
            return None;
        }
        let rows = &data.transcripts;
        let folded = self.folded(fold::Section::Transcripts, cx);
        let toggle = self.fold_toggle(
            fold::Section::Transcripts,
            Key::TranscriptSection,
            (!rows.is_empty()).then(|| number(locale, rows.len() as u64)),
            locale,
            t,
            cx,
        );
        let header = div()
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .h(px(28.))
            .child(toggle)
            .child(div().flex_1())
            .child(
                ui::ghost_icon_button("transcript-new", Icon::Plus, 24., false, false, true, t)
                    .tooltip(ui::tip(text(locale, Key::TranscriptAdd)))
                    .on_click(cx.listener(|page, _, _, cx| page.add_transcript(None, cx))),
            )
            .into_any_element();
        if folded {
            return Some(Part::new(Some(header), None, 32., 0.));
        }
        let mut section = div().flex().flex_col();
        for (i, (tr_, topic)) in rows.iter().enumerate() {
            let id = tr_.id;
            let row = transcript_row(tr_, topic.as_deref(), i, locale, t)
                .on_click(
                    cx.listener(move |_, _, _, cx| cx.emit(PageEvent::Open(Route::Transcript(id)))),
                )
                .on_key_down(cx.listener(move |_, event: &KeyDownEvent, _, cx| {
                    if event.keystroke.key == "enter" && !event.keystroke.modifiers.modified() {
                        cx.emit(PageEvent::Open(Route::Transcript(id)));
                        cx.stop_propagation();
                    }
                }));
            section = section.child(row);
        }
        Some(Part::new(
            Some(header),
            Some(section.into_any_element()),
            32.,
            0.,
        ))
    }

    fn render_knowledge(
        &self,
        data: &Loaded,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Part {
        let kb = &data.kb;
        let own_count = kb.own.len();
        let folded = self.folded(fold::Section::Knowledge, cx);
        let toggle = self.fold_toggle(
            fold::Section::Knowledge,
            Key::SectionKnowledge,
            Some(number(locale, own_count as u64)),
            locale,
            t,
            cx,
        );
        if folded {
            self.set_kb_rows(Vec::new(), cx);
            return Part::new(Some(toggle.into_any_element()), None, 32., 0.);
        }
        // The memory unfolded is shown wherever it went.
        let unfolded = self.kb_unfolded.id(cx);
        let is_open = |e: &KbSummary| Some(e.id) == unfolded;
        let limit = kb
            .own
            .iter()
            .position(is_open)
            .map_or(0, |at| at + 1)
            .max(kb_model::SECTION_LIMIT);
        let all_inherited =
            self.kb_inherited_open || kb.inherited.iter().any(|(_, g)| g.iter().any(is_open));
        let mut drawn: Vec<KbSummary> = kb.own.iter().take(limit).cloned().collect();
        if all_inherited {
            drawn.extend(kb.inherited.iter().flat_map(|(_, g)| g).cloned());
        }
        self.set_kb_rows(drawn, cx);
        let header = div()
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .h(px(28.))
            // Nothing at the right: a memory starts as a note
            // (components-knowledge.md 5, Who writes what).
            .child(toggle);
        let mut section = div().flex().flex_col();
        if kb.own.is_empty() {
            let empty = Key::KbEmpty;
            section = section.child(
                type_scale::UI
                    .el()
                    .mt(px(4.))
                    .text_color(t.text_tertiary)
                    .child(text(locale, empty)),
            );
        }
        let mut index = 0;
        for entry in kb.own.iter().take(limit) {
            section = section.child(self.render_kb_row(entry, index, locale, t, cx));
            index += 1;
        }
        if own_count > limit {
            let project = data.project.0;
            section = section.child(
                ui::button(
                    "kb-show-all",
                    tr(
                        locale,
                        Key::CommonShowAllN,
                        &[("n", Arg::Count(own_count as u64))],
                    ),
                    Variant::Ghost,
                    false,
                    t,
                )
                .on_click(cx.listener(move |_, _, _, cx| {
                    cx.emit(PageEvent::Open(Route::Knowledge(project)))
                })),
            );
        }
        let inherited = kb.inherited_count();
        if inherited > 0 {
            if all_inherited {
                for (owner, entries) in &kb.inherited {
                    let name = entries
                        .first()
                        .map(|_| owner_label(*owner, data))
                        .unwrap_or_default();
                    let key = match owner {
                        Owner::Project(_) => Key::KbFromProject,
                        _ => Key::KbFromEpic,
                    };
                    section = section.child(
                        type_scale::SMALL
                            .el()
                            .mt(px(8.))
                            .text_color(t.text_tertiary)
                            .child(tr(locale, key, &[("name", Arg::Text(&name))])),
                    );
                    for entry in entries {
                        section = section.child(self.render_kb_row(entry, index, locale, t, cx));
                        index += 1;
                    }
                }
            } else {
                // From the project alone (an epic, or a topic outside any
                // epic), the row names it.
                let only_project = kb
                    .inherited
                    .iter()
                    .all(|(owner, _)| matches!(owner, Owner::Project(_)));
                let label = if only_project {
                    tr(
                        locale,
                        Key::KbMoreInheritedProject,
                        &[
                            ("n", Arg::Count(inherited as u64)),
                            ("name", Arg::Text(&data.project.1)),
                        ],
                    )
                } else {
                    tr(
                        locale,
                        Key::KbMoreInherited,
                        &[("n", Arg::Count(inherited as u64))],
                    )
                };
                section = section.child(div().ml(px(-12.)).child(
                    ui::button("kb-inherited", label, Variant::Ghost, false, t).on_click(
                        cx.listener(|page, _, _, cx| {
                            page.kb_inherited_open = true;
                            cx.notify();
                        }),
                    ),
                ));
            }
        }
        if data.kb_below > 0 {
            let key = match self.owner {
                Owner::Epic(_) => Key::KbMoreEpic,
                _ => Key::KbMoreProject,
            };
            let project = data.project.0;
            section = section.child(
                div().ml(px(-12.)).child(
                    ui::button(
                        "kb-below",
                        tr(locale, key, &[("n", Arg::Count(data.kb_below as u64))]),
                        Variant::Ghost,
                        false,
                        t,
                    )
                    .on_click(cx.listener(move |_, _, _, cx| {
                        cx.emit(PageEvent::Open(Route::Knowledge(project)))
                    })),
                ),
            );
        }
        Part::new(
            Some(header.into_any_element()),
            Some(section.into_any_element()),
            32.,
            0.,
        )
    }

    fn render_timeline(
        &self,
        data: &Loaded,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Part {
        let filters = EntryFilterKind::ALL
            .into_iter()
            .enumerate()
            .map(|(i, filter)| {
                let key = match filter {
                    EntryFilterKind::All => Key::TimelineAll,
                    EntryFilterKind::Progress => Key::EntryProgress,
                    EntryFilterKind::Decisions => Key::EntryDecisions,
                    EntryFilterKind::Discussion => Key::EntryDiscussion,
                };
                ui::segment(
                    ("timeline-filter", i),
                    text(locale, key),
                    self.filter == filter,
                    t,
                )
                .on_click(cx.listener(move |page, _, _, cx| {
                    page.filter = filter;
                    page.reload(cx);
                }))
            })
            .collect::<Vec<_>>();
        let mut list = div().flex().flex_col();
        let human = when::initial(&when::human_name(locale));
        let shown: Vec<Entry> = record::timeline_entries(&data.entries);
        // The empty state is about what is shown under the filter: the
        // system events that have a line count (they show with All), the
        // hidden ones do not (`timeline_entries` drops them).
        if shown.is_empty() {
            list = list.child(
                type_scale::UI
                    .el()
                    .debug_selector(|| "timeline-empty".into())
                    .text_color(t.text_tertiary)
                    .child(text(locale, Key::TimelineEmpty)),
            );
        }
        for (i, entry) in shown.iter().enumerate() {
            let above = i
                .checked_sub(1)
                .map_or(0., |before| entry_gap(shown[before].kind, entry.kind));
            list = list.child(
                div()
                    .pt(px(above))
                    .child(self.render_entry(entry, i, &human, locale, t, cx)),
            );
        }
        let folded = self.folded(fold::Section::Timeline, cx);
        // Folded, the size of what is hidden follows the label.
        let count = folded.then(|| {
            tr(
                locale,
                Key::SectionCountEntries,
                &[("n", Arg::Count(shown_count(&shown)))],
            )
        });
        let toggle = self.fold_toggle(
            fold::Section::Timeline,
            Key::SectionTimeline,
            count,
            locale,
            t,
            cx,
        );
        let header = div()
            .flex()
            .flex_row()
            .items_center()
            .justify_between()
            .child(toggle)
            .when(!folded, |this| {
                this.child(ui::segmented(t).children(filters))
            });
        Part::new(
            Some(header.into_any_element()),
            (!folded).then(|| list.into_any_element()),
            32.,
            8.,
        )
    }

    fn render_entry(
        &self,
        entry: &Entry,
        index: usize,
        human: &str,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        if entry.kind == EntryKind::System {
            let names = self
                .data
                .as_ref()
                .map(|d| d.event_names.clone())
                .unwrap_or_default();
            let line = system_line(entry, &names, locale);
            // The gutter shows the glyph of the status it was set to.
            let glyph = event_status(entry)
                .map(|s| ui::status_glyph(s, 14., t))
                .unwrap_or_else(|| icon(Icon::CircleDot, 14., t.text_tertiary));
            return div()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(12.))
                .child(div().w(px(20.)).flex().justify_center().child(glyph))
                .child(
                    type_scale::SMALL
                        .el()
                        .text_color(t.text_tertiary)
                        .child(line),
                )
                .into_any_element();
        }
        let (glyph, key) = entry_kind_meta(entry.kind);
        let decision = entry.kind == EntryKind::Decision;
        let name = when::author(locale, entry.author);
        // The body is the entry's only `text.primary`: a name steps back.
        let name_el = match entry.author {
            Author::Claude => type_scale::CODE.el(),
            Author::Human => type_scale::UI.el(),
        }
        .text_color(t.text_secondary)
        .child(name);
        let entry_for_menu = entry.clone();
        let menu_open = self
            .entry_menu
            .as_ref()
            .is_some_and(|m| m.entry.id == entry.id);
        let menu = menu_open.then(|| self.render_entry_menu(locale, t, cx));
        let header = div()
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .h(px(20.))
            .child(name_el)
            .child(icon(glyph, 14., t.text_secondary))
            .child(
                type_scale::SMALL
                    .el()
                    .text_color(if decision {
                        t.text_primary
                    } else {
                        t.text_secondary
                    })
                    .when(decision, |this| {
                        this.font_weight(gpui::FontWeight::SEMIBOLD)
                    })
                    .child(text(locale, key)),
            )
            .child(
                type_scale::SMALL
                    .el()
                    .font_features(type_scale::tabular())
                    .text_color(t.text_tertiary)
                    .child(when::long_alone(locale, entry.stamp.created_at)),
            )
            // An entry edited after it was written says so; the previous
            // wording is kept in an `edited` event (ADR 0005, append-only).
            .when(entry.stamp.updated_at != entry.stamp.created_at, |this| {
                let mark = if entry.stamp.updated_by != entry.author {
                    let name = when::author(locale, entry.stamp.updated_by);
                    tr(locale, Key::EntryEditedBy, &[("name", Arg::Text(&name))])
                } else {
                    text(locale, Key::EntryEdited)
                };
                this.child(
                    type_scale::SMALL
                        .el()
                        .text_color(t.text_tertiary)
                        .child(mark),
                )
            })
            .child(div().flex_1())
            .child(
                div()
                    .when(!menu_open, |this| {
                        this.invisible()
                            .group_hover(SharedString::from(format!("entry-{index}")), |s| {
                                s.visible()
                            })
                    })
                    .relative()
                    .child(
                        ui::ghost_icon_button(
                            format!("entry-menu-{index}"),
                            Icon::Ellipsis,
                            24.,
                            menu_open,
                            false,
                            true,
                            t,
                        )
                        .when(!menu_open, |b| b.tooltip(ui::more_tip(cx)))
                        .on_click(cx.listener(
                            move |page, _, window, cx| {
                                page.open_entry_menu(entry_for_menu.clone(), window, cx)
                            },
                        )),
                    )
                    .children(menu_open.then(|| self.entry_anchor.measure_keyed(entry.id.0 as u64)))
                    .children(menu),
            );
        let editing = self
            .entry_edit
            .as_ref()
            .filter(|(id, _)| *id == entry.id)
            .map(|(_, editor)| editor.clone());
        let body: AnyElement = match editing {
            // Scrolled into view once laid out, by the least amount
            // (an entry near the bottom opens its editor below the fold).
            Some(editor) => {
                let reveal = std::rc::Rc::clone(&self.reveal_editor);
                let scroll = self.reveal_scroll();
                let tray = self.entry_tray.clone();
                div()
                    .relative()
                    .child(editor_box_with(&editor, tray.as_ref(), locale, t, cx))
                    .child(ui::measure(move |bounds, window| {
                        if reveal.replace(false) {
                            ui::scroll_into_view(&scroll, bounds, ui::Reveal::Whole);
                            window.refresh();
                        }
                    }))
                    .into_any_element()
            }
            None => {
                let strip = self
                    .data
                    .as_ref()
                    .and_then(|d| d.files.get(&AttachOwner::Entry(entry.id)))
                    .and_then(|files| {
                        crate::attach_ui::strip(
                            &format!("entry-{}", entry.id.0),
                            files,
                            crate::attach_ui::StripStyle::Full,
                            t,
                            cx,
                        )
                    });
                div()
                    .flex()
                    .flex_col()
                    .child(ui::prose().child(markdown_view::short(
                        ("entry", index),
                        entry.text.clone(),
                        t,
                    )))
                    .children(strip.map(|s| div().mt(px(8.)).child(s)))
                    .into_any_element()
            }
        };
        let content = div()
            .flex()
            .flex_col()
            .gap(px(4.))
            .flex_1()
            .min_w_0()
            .child(header)
            .child(body);
        let entry_for_keys = entry.clone();
        let block = record::Block::Entry(entry.id);
        let handle = self.block_focus.get(&block).cloned();
        let reveal = std::rc::Rc::clone(&self.reveal_block);
        let scroll = self.reveal_scroll();
        ui::focusable(div().id(("entry-row", index)), t, false)
            .when_some(handle, |this, h| this.track_focus(&h))
            .relative()
            .child(ui::measure(move |bounds, window| {
                if reveal.get() == Some(block) {
                    reveal.set(None);
                    ui::scroll_into_view(&scroll, bounds, ui::Reveal::Whole);
                    window.refresh();
                }
            }))
            .on_key_down(cx.listener(move |page, event: &KeyDownEvent, window, cx| {
                // Shift+F10 or the context-menu key: the entry menu.
                let k = &event.keystroke;
                if (k.key == "f10" && k.modifiers.shift) || k.key == "menu" {
                    page.open_entry_menu(entry_for_keys.clone(), window, cx);
                    cx.stop_propagation();
                }
            }))
            .rounded(px(RADIUS_LG))
            .group(SharedString::from(format!("entry-{index}")))
            .flex()
            .flex_row()
            .gap(px(12.))
            // The box hangs into the gutter by its padding and border, so
            // its author mark and text stay on the same lines as every
            // other entry's (in a narrow page group it sits inside the
            // column), and is as wide as its prose plus its padding
            // (components-records.md 5; layout.md 4.2.2).
            .when(decision, |this| {
                this.max_w(px(ui::decision_box()))
                    .when(ui::decision_hangs(ui::side_space()), |this| {
                        this.mx(px(-ui::DECISION_HANG))
                    })
                    .px(px(16.))
                    .py(px(12.))
                    .rounded(px(RADIUS_LG))
                    .border(px(1.))
                    .border_color(t.border_default)
            })
            .child(ui::author_mark(entry.author, human, t))
            .child(content)
            .into_any_element()
    }

    fn render_table(
        &self,
        data: &Loaded,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Part {
        let all: Vec<TopicSummary> = data.all_topics();
        if all.is_empty() {
            return Part::new(None, Some(self.render_no_topics(locale, t, cx)), 0., 0.);
        }
        let today = due::today(cx);
        // The Due column and its two segments exist only while a listed
        // topic has a date.
        let dated = table::has_dates(&all);
        let current = self.table_filter.effective(dated);
        // Questions and Report to exist only while a listed topic uses
        // them; Report to goes under 640 of column, Questions and Entries
        // under 520 (components-records.md 5, Topic table).
        let width = ui::column_width();
        let (q_col, r_col) = crate::questions_model::table_columns(&all, &data.questions.per_topic);
        let q_col = q_col && width >= 520.;
        let r_col = r_col && width >= 640.;
        let entries_col = width >= 520.;
        let filters = table::Filter::shown(dated)
            .iter()
            .enumerate()
            .map(|(i, &filter)| {
                let key = match filter {
                    table::Filter::Open => Key::TableFilterOpen,
                    table::Filter::Overdue => Key::TableFilterOverdue,
                    table::Filter::Week => Key::TableFilterWeek,
                    table::Filter::All => Key::TableFilterAll,
                    table::Filter::Closed => Key::TableFilterClosed,
                };
                ui::segment(("table-filter", i), text(locale, key), current == filter, t).on_click(
                    cx.listener(move |page, _, _, cx| {
                        // The table keeps at least the height it had, so a
                        // shorter list never pulls the page (and the
                        // segment under the pointer) up (QA 2026-11-22).
                        page.table_floor = page.table_floor.max(page.table_height.get());
                        page.table_filter = filter;
                        cx.notify();
                    }),
                )
            })
            .collect::<Vec<_>>();
        let chip = data.chip.as_ref().filter(|(f, _)| Some(*f) == self.chip);
        let count = match chip {
            Some((_, ids)) => table::chip_rows(&all, ids, None).len(),
            None => all.iter().filter(|t| current.keeps(t, today)).count(),
        };
        let control = match chip {
            Some((filter, _)) => self.render_chip(*filter, locale, t, cx),
            None => ui::segmented(t).children(filters).into_any_element(),
        };
        let count_text = tr(locale, Key::TableCount, &[("n", Arg::Count(count as u64))]);
        let folded = self.folded(fold::Section::Topics, cx);
        let toggle = self.fold_toggle(
            fold::Section::Topics,
            Key::SectionTopics,
            folded.then(|| count_text.clone()),
            locale,
            t,
            cx,
        );
        if folded {
            // The header alone: no segmented control, no `plus`.
            return Part::new(
                Some(
                    div()
                        .id("topic-table")
                        .track_focus(&self.table_focus)
                        .flex()
                        .flex_col()
                        .child(toggle)
                        .into_any_element(),
                ),
                None,
                32.,
                0.,
            );
        }
        let toolbar = div()
            .flex()
            .flex_row()
            .items_center()
            .gap(px(12.))
            .h(px(28.))
            .child(toggle)
            .child(control)
            .child(
                type_scale::SMALL
                    .el()
                    .text_color(t.text_tertiary)
                    .child(count_text),
            )
            .when(self.table_sort.is_some(), |this| {
                this.child(
                    ui::button(
                        "table-reset",
                        text(locale, Key::TableReset),
                        Variant::Ghost,
                        false,
                        t,
                    )
                    .on_click(cx.listener(|page, _, _, cx| {
                        page.table_sort = None;
                        cx.notify();
                    })),
                )
            })
            .child(div().flex_1())
            .child(
                ui::ghost_icon_button("table-new", Icon::Plus, 24., false, false, true, t)
                    .on_click(cx.listener(|page, _, window, cx| {
                        // A topic added with the table's own control.
                        page.adding_topic = true;
                        window.dispatch_action(Box::new(crate::shell::NewTopic), cx);
                    })),
            );
        let header_cell = |id: &'static str,
                           column: Column,
                           key: Option<Key>,
                           width: Option<f32>,
                           right: bool,
                           page: &Self,
                           cx: &mut Context<Self>| {
            let arrow = page.table_sort.filter(|s| s.column == column).map(|s| {
                icon(
                    if s.ascending {
                        Icon::ChevronUp
                    } else {
                        Icon::ChevronDown
                    },
                    12.,
                    t.text_tertiary,
                )
            });
            div()
                .id(id)
                .flex()
                .flex_row()
                .items_center()
                .gap(px(4.))
                .when(right, |this| this.justify_end())
                .map(|this| match width {
                    Some(w) => this.w(px(w)).flex_shrink_0(),
                    None => this.flex_1().min_w_0(),
                })
                .on_click(cx.listener(move |page, _, _, cx| {
                    page.table_sort = Some(table::next_sort(page.table_sort, column));
                    cx.notify();
                }))
                .children(key.map(|key| text(locale, key)))
                .children(arrow)
        };
        let header = type_scale::SMALL
            .el()
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .h(px(28.))
            .px(px(8.))
            .mx(px(-8.))
            .mt(px(8.))
            .text_color(t.text_tertiary)
            .border_b(px(1.))
            .border_color(t.border_subtle)
            .child(header_cell(
                "th-status",
                Column::Status,
                None,
                Some(24.),
                false,
                self,
                cx,
            ))
            .child(header_cell(
                "th-title",
                Column::Title,
                Some(Key::TableTitle),
                None,
                false,
                self,
                cx,
            ))
            .when(dated, |this| {
                this.child(header_cell(
                    "th-due",
                    Column::Due,
                    Some(Key::TableDue),
                    Some(88.),
                    true,
                    self,
                    cx,
                ))
            })
            .when(q_col, |this| {
                this.child(
                    div()
                        .w(px(64.))
                        .flex_shrink_0()
                        .text_right()
                        .child(text(locale, Key::TableQuestions)),
                )
            })
            .when(r_col, |this| {
                // 16 from the column before it, a right-aligned count or
                // date: the row gap and 8 more (components-questions.md 5).
                this.child(
                    div()
                        .w(px(120.))
                        .ml(px(8.))
                        .flex_shrink_0()
                        .child(text(locale, Key::TableReportTo)),
                )
            })
            .when(entries_col, |this| {
                this.child(header_cell(
                    "th-entries",
                    Column::Entries,
                    Some(Key::TableEntries),
                    Some(56.),
                    true,
                    self,
                    cx,
                ))
            })
            .child(header_cell(
                "th-updated",
                Column::Updated,
                Some(Key::TableUpdated),
                Some(72.),
                true,
                self,
                cx,
            ));
        let mut body = div().flex().flex_col();
        let mut row_index: usize = 0;
        self.row_ids.borrow_mut().clear();
        let mut row = |topic: &TopicSummary, cx: &mut Context<Self>| {
            let id = topic.id;
            self.row_ids.borrow_mut().push(id);
            let handle = self.row_focus.get(row_index).cloned();
            // The row's picker hangs under its title (status 24 + gap 8 +
            // padding 8 from the row's edge).
            let picker = self
                .table_due
                .as_ref()
                .filter(|d| d.row == row_index && d.topic == id)
                .map(|d| {
                    div()
                        .absolute()
                        .top_0()
                        .left(px(40.))
                        .w(px(1.))
                        .h(px(32.))
                        .child(d.anchor.measure())
                        .children(
                            d.anchor
                                .below_at(d.picker.clone(), crate::menu::Align::Start, 2),
                        )
                });
            let open = topic.status.is_open();
            let due_cell = dated.then(|| {
                let cell = due::cell(locale, topic.due_on, today, open);
                div()
                    .id(("table-due", row_index))
                    .w(px(88.))
                    .flex_shrink_0()
                    .flex()
                    .flex_row()
                    .items_center()
                    .justify_end()
                    .gap(px(4.))
                    .when(cell.is_none(), |this| this.child(ui::empty_cell(t)))
                    .when_some(cell, |this, cell| {
                        let color = due::words_color(cell.tone, t);
                        this.tooltip(ui::tip(cell.tip))
                            .when(cell.alert, |this| {
                                this.child(icon(Icon::ClockAlert, 12., t.warning))
                            })
                            .child(
                                type_scale::SMALL
                                    .el()
                                    .font_features(type_scale::tabular())
                                    .text_color(color)
                                    .child(cell.text),
                            )
                    })
            });
            let questions_cell = q_col.then(|| {
                let (n, late) = data.questions.per_topic.get(&id).copied().unwrap_or((0, 0));
                let tip = if late > 0 {
                    tr(
                        locale,
                        Key::TableQuestionsTipOverdue,
                        &[
                            ("n", Arg::Count(n as u64)),
                            ("late", Arg::Count(late as u64)),
                        ],
                    )
                } else {
                    tr(
                        locale,
                        Key::TableQuestionsTip,
                        &[("n", Arg::Count(n as u64))],
                    )
                };
                type_scale::SMALL
                    .el()
                    .id(("table-questions", row_index))
                    .w(px(64.))
                    .flex_shrink_0()
                    .text_right()
                    .font_features(type_scale::tabular())
                    .text_color(if late > 0 {
                        t.text_secondary
                    } else {
                        t.text_tertiary
                    })
                    .map(|this| {
                        if n > 0 {
                            this.tooltip(ui::tip(tip)).child(number(locale, n as u64))
                        } else {
                            this.child(ui::empty_cell(t))
                        }
                    })
            });
            let report_cell = r_col.then(|| {
                let name = topic.report_to.as_ref().map(|c| c.name.clone());
                type_scale::SMALL
                    .el()
                    .id(("table-report", row_index))
                    .w(px(120.))
                    .ml(px(8.))
                    .flex_shrink_0()
                    .truncate()
                    .text_color(if topic.reported {
                        t.text_tertiary
                    } else {
                        t.text_secondary
                    })
                    .map(|this| match name {
                        Some(name) => this.tooltip(ui::tip(name.clone())).child(name),
                        None => this.child(ui::empty_cell(t)),
                    })
            });
            let r = ui::focusable(div().id(("table-row", row_index)), t, false)
                .when_some(handle, |this, handle| this.track_focus(&handle))
                .relative()
                .children(picker)
                .flex()
                .flex_row()
                .items_center()
                .gap(px(8.))
                .h(px(32.))
                .px(px(8.))
                .mx(px(-8.))
                .rounded(px(RADIUS_SM))
                .hover({
                    let hover = t.fill_hover;
                    move |s| s.bg(hover)
                })
                .active({
                    let pressed = t.fill_pressed;
                    move |s| s.bg(pressed)
                })
                .on_click(
                    cx.listener(move |_, _, _, cx| cx.emit(PageEvent::Open(Route::Topic(id)))),
                )
                .child(div().w(px(24.)).flex_shrink_0().child(ui::status_glyph(
                    topic.status,
                    14.,
                    t,
                )))
                .child(
                    type_scale::UI
                        .el()
                        .flex_1()
                        .min_w_0()
                        .truncate()
                        .text_color(if open {
                            t.text_primary
                        } else {
                            t.text_tertiary
                        })
                        .child(topic.title.clone()),
                )
                .children(due_cell)
                .children(questions_cell)
                .children(report_cell)
                .when(entries_col, |this| {
                    this.child(
                        type_scale::SMALL
                            .el()
                            .w(px(56.))
                            .flex_shrink_0()
                            .text_right()
                            .font_features(type_scale::tabular())
                            .text_color(t.text_tertiary)
                            .child(number(locale, topic.entries.max(0) as u64)),
                    )
                })
                .child(
                    type_scale::SMALL
                        .el()
                        .w(px(72.))
                        .flex_shrink_0()
                        .text_right()
                        .font_features(type_scale::tabular())
                        .text_color(t.text_tertiary)
                        .child(when::compact(locale, topic.updated_at)),
                );
            row_index += 1;
            r
        };
        if let Some((_, ids)) = chip {
            // Under a chip the table is the chip's list, ungrouped.
            for topic in table::chip_rows(&all, ids, self.table_sort) {
                body = body.child(row(topic, cx));
            }
        } else if matches!(self.owner, Owner::Epic(_)) {
            for topic in table::rows(&data.topics, current, self.table_sort, today) {
                body = body.child(row(topic, cx));
            }
        } else if !table::grouped(current) {
            // Overdue and Next 7 days: one list by date across epics.
            for topic in table::rows(&all, current, self.table_sort, today) {
                body = body.child(row(topic, cx));
            }
        } else {
            for (epic, topics) in table::groups(&data.loose, &data.groups) {
                let shown = table::rows(topics, current, self.table_sort, today);
                // A group with nothing under the segment has no header.
                if shown.is_empty() {
                    continue;
                }
                let (done, total) = table::progress(topics);
                let name: SharedString = match epic {
                    Some((_, name)) => name.to_owned().into(),
                    None => text(locale, Key::TreeNoEpic).into(),
                };
                let group = div()
                    .flex()
                    .flex_row()
                    .items_center()
                    .justify_between()
                    .h(px(28.))
                    .px(px(8.))
                    .mx(px(-8.))
                    .mt(px(8.))
                    .child(ui::label(name, t))
                    .child(
                        type_scale::SMALL
                            .el()
                            .font_features(type_scale::tabular())
                            .text_color(t.text_tertiary)
                            .child(tr(
                                locale,
                                Key::TableGroupProgress,
                                &[
                                    ("done", Arg::Count(done as u64)),
                                    ("total", Arg::Count(total as u64)),
                                ],
                            )),
                    );
                body = body.child(group);
                for topic in shown {
                    body = body.child(row(topic, cx));
                }
            }
        }
        let reveal = std::rc::Rc::clone(&self.reveal_table);
        let scroll = self.reveal_scroll();
        // Pinned over the rows' scroll in a region: always in view.
        let pinned = self.in_region();
        let height = std::rc::Rc::clone(&self.table_height);
        let body = body
            .relative()
            .min_h(px(self.table_floor))
            .child(ui::measure(move |bounds, _| {
                height.set(zoom::eff(bounds.size.height));
            }));
        // The toolbar and the column header stay over the rows; the
        // table is the focus stop and what a reveal brings into view.
        let head = div()
            .id("topic-table")
            .relative()
            .track_focus(&self.table_focus)
            .flex()
            .flex_col()
            .child(toolbar)
            .child(header)
            .child(ui::measure(move |bounds, window| {
                if reveal.replace(false) && !pinned {
                    ui::scroll_into_view(&scroll, bounds, ui::Reveal::Top);
                    window.refresh();
                }
            }));
        Part::new(
            Some(head.into_any_element()),
            Some(body.into_any_element()),
            32.,
            0.,
        )
    }

    /// The Overview (components-records.md 5, screens.md 8.20): on a project
    /// page the header, the attention lines that apply and "More"; on an
    /// epic page the collapsed "Needs attention", only when something
    /// applies. `None` where there is nothing to show.
    fn render_overview(
        &self,
        data: &Loaded,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Option<Part> {
        let o = data.overview.as_ref()?;
        let open = self.overview_open(cx);
        let count = |n: usize| [("n", Arg::Count(n as u64))];
        // `None`: the late answers, which open the Questions page.
        let mut lines: Vec<(Icon, gpui::Hsla, String, Option<OverviewFilter>)> = Vec::new();
        if o.blocked > 0 {
            let words = tr(locale, Key::OverviewBlocked, &count(o.blocked));
            lines.push((
                Icon::CirclePause,
                t.warning,
                words,
                Some(OverviewFilter::Blocked),
            ));
        }
        if o.overdue > 0 {
            let words = tr(locale, Key::OverviewOverdue, &count(o.overdue));
            lines.push((
                Icon::ClockAlert,
                t.warning,
                words,
                Some(OverviewFilter::Overdue),
            ));
        }
        // The fifth line, late answers (components-records.md 5).
        if o.answers_late > 0 {
            let words = tr(locale, Key::OverviewQuestionsLate, &count(o.answers_late));
            lines.push((Icon::CircleQuestionMark, t.warning, words, None));
        }
        if o.idle > 0 {
            let words = tr(locale, Key::OverviewIdle, &count(o.idle));
            lines.push((
                Icon::CircleDot,
                t.text_secondary,
                words,
                Some(OverviewFilter::Idle),
            ));
        }
        // The inbox is project-wide: never on an epic page.
        if matches!(self.owner, Owner::Project(_)) && o.inbox_needs_attention() {
            let days = o.inbox_oldest_days.unwrap_or_default().max(0) as u64;
            let words = tr(
                locale,
                Key::OverviewInbox,
                &[
                    ("n", Arg::Count(o.inbox as u64)),
                    ("days", Arg::Count(days)),
                ],
            );
            lines.push((
                Icon::Inbox,
                t.text_secondary,
                words,
                Some(OverviewFilter::Inbox),
            ));
        }
        let line_els = lines
            .into_iter()
            .enumerate()
            .map(|(i, (glyph, color, words, filter))| {
                overview_control(("ov-line", i), 32., t)
                    .on_click(cx.listener(move |page, _, _, cx| match filter {
                        Some(filter) => page.show_filter(filter, cx),
                        None => page.show_late_answers(cx),
                    }))
                    .child(
                        div()
                            .size(px(16.))
                            .flex_shrink_0()
                            .flex()
                            .items_center()
                            .justify_center()
                            .child(icon(glyph, 14., color)),
                    )
                    .child(
                        type_scale::UI
                            .el()
                            .font_features(type_scale::tabular())
                            .text_color(t.text_primary)
                            .child(words),
                    )
                    .into_any_element()
            })
            .collect::<Vec<_>>();
        match self.owner {
            Owner::Topic(_) => None,
            Owner::Epic(_) => {
                // Present only when a line applies; collapsed by default.
                if line_els.is_empty() {
                    return None;
                }
                let n = line_els.len();
                // The fold toggle of Section fold, remembered per epic
                // (`chevron-down` after the count since 2026-11-22).
                let name = text(locale, Key::OverviewAttention);
                let tip = tr(
                    locale,
                    if open {
                        Key::SectionFold
                    } else {
                        Key::SectionUnfold
                    },
                    &[("section", Arg::Text(&name))],
                );
                let look = ui::FoldLook {
                    folded: !open,
                    focused: false,
                    unread: false,
                };
                let header = ui::focusable(
                    ui::fold_toggle(
                        "ov-attention",
                        name,
                        Some(number(locale, n as u64)),
                        look,
                        tip,
                        t,
                    ),
                    t,
                    false,
                )
                .on_click(cx.listener(move |page, _, _, cx| page.set_overview_open(!open, cx)))
                .on_key_down(cx.listener(
                    move |page, event: &KeyDownEvent, _, cx| {
                        if event.keystroke.modifiers.modified() {
                            return;
                        }
                        match event.keystroke.key.as_str() {
                            "enter" | "space" => page.set_overview_open(!open, cx),
                            "right" => page.set_overview_open(true, cx),
                            "left" => page.set_overview_open(false, cx),
                            _ => return,
                        }
                        cx.stop_propagation();
                    },
                ));
                Some(Part::new(
                    Some(header.into_any_element()),
                    open.then(|| {
                        div()
                            .flex()
                            .flex_col()
                            .mt(px(4.))
                            .children(line_els)
                            .into_any_element()
                    }),
                    24.,
                    0.,
                ))
            }
            Owner::Project(_) => {
                // Present while the project has a topic; its empty state
                // says what to do otherwise.
                if data.all_topics().is_empty() {
                    return None;
                }
                let calm = line_els.is_empty();
                let more = ui::focusable(div().id("ov-more"), t, false)
                    .flex()
                    .flex_row()
                    .flex_none()
                    .items_center()
                    .gap(px(4.))
                    .h(px(24.))
                    .px(px(8.))
                    .rounded(px(RADIUS_SM))
                    .text_color(t.text_secondary)
                    .hover({
                        let (hover, primary) = (t.fill_hover, t.text_primary);
                        move |s| s.bg(hover).text_color(primary)
                    })
                    .on_click(cx.listener(move |page, _, _, cx| page.set_overview_open(!open, cx)))
                    .child(type_scale::UI.el().child(text(
                        locale,
                        if open {
                            Key::OverviewLess
                        } else {
                            Key::OverviewMore
                        },
                    )))
                    .child(icon(
                        if open {
                            Icon::ChevronUp
                        } else {
                            Icon::ChevronDown
                        },
                        14.,
                        t.text_secondary,
                    ));
                let toggle = self.fold_toggle(
                    fold::Section::Overview,
                    Key::OverviewTitle,
                    None,
                    locale,
                    t,
                    cx,
                );
                if self.folded(fold::Section::Overview, cx) {
                    // The header alone; "More" is hidden with the rest.
                    return Some(Part::new(Some(toggle.into_any_element()), None, 24., 0.));
                }
                let header = div()
                    .flex()
                    .flex_row()
                    .items_center()
                    .gap(px(8.))
                    .h(px(28.))
                    .child(toggle)
                    .when(calm, |this| {
                        this.child(
                            type_scale::SMALL
                                .el()
                                .text_color(t.text_tertiary)
                                .child(text(locale, Key::OverviewClear)),
                        )
                    })
                    .child(div().flex_1())
                    .child(more);
                let mut section = div().flex().flex_col().when(!calm, |this| {
                    this.child(div().flex().flex_col().mt(px(4.)).children(line_els))
                });
                if open {
                    section = section.children(self.render_more(o, locale, t, cx));
                }
                Some(Part::new(
                    Some(header.into_any_element()),
                    Some(section.into_any_element()),
                    24.,
                    0.,
                ))
            }
        }
    }

    /// Behind "More": Last 7 days, Epics and the memory line, each only
    /// when it has something to say.
    fn render_more(
        &self,
        o: &acta_core::store::Overview,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Vec<AnyElement> {
        let block = |label: String, content: AnyElement| {
            div()
                .flex()
                .flex_col()
                .mt(px(16.))
                .child(
                    type_scale::SMALL
                        .el()
                        .h(px(16.))
                        .text_color(t.text_tertiary)
                        .child(label),
                )
                .child(div().mt(px(4.)).child(content))
                .into_any_element()
        };
        let mut blocks = Vec::new();
        // Last 7 days.
        let week: Vec<(Key, usize, OverviewFilter)> = [
            (Key::OverviewWeekDone, o.done, OverviewFilter::Done),
            (
                Key::OverviewWeekDecisions,
                o.decisions,
                OverviewFilter::Decided,
            ),
            (Key::OverviewWeekNew, o.created, OverviewFilter::Created),
        ]
        .into_iter()
        .filter(|(_, n, _)| *n > 0)
        .collect();
        if !week.is_empty() {
            let links = week.into_iter().enumerate().map(|(i, (key, n, filter))| {
                overview_control(("ov-week", i), 28., t)
                    .mx(px(0.))
                    .ml(if i == 0 { px(-8.) } else { px(0.) })
                    .on_click(cx.listener(move |page, _, _, cx| page.show_filter(filter, cx)))
                    .child(
                        type_scale::UI
                            .el()
                            .font_features(type_scale::tabular())
                            .text_color(t.text_primary)
                            .child(tr(locale, key, &[("n", Arg::Count(n as u64))])),
                    )
            });
            blocks.push(block(
                text(locale, Key::OverviewWeek),
                div()
                    .flex()
                    .flex_row()
                    .flex_wrap()
                    .gap(px(8.))
                    .children(links)
                    .into_any_element(),
            ));
        } else if let Some(at) = o.last_activity {
            let when = when::long(locale, at);
            blocks.push(block(
                text(locale, Key::OverviewWeek),
                type_scale::UI
                    .el()
                    .text_color(t.text_primary)
                    .child(tr(
                        locale,
                        Key::OverviewWeekNone,
                        &[("when", Arg::Text(&when))],
                    ))
                    .into_any_element(),
            ));
        }
        // Epics.
        if !o.epics.is_empty() || o.complete_epics > 0 {
            const SHOWN: usize = 8;
            let today = due::today(cx);
            let dated = o.epics.iter().any(|e| e.due_on.is_some());
            let mut rows = div().flex().flex_col();
            for (i, epic) in o.epics.iter().take(SHOWN).enumerate() {
                let (done, total) = (epic.progress.done, epic.progress.total);
                let fraction = if total > 0 {
                    done as f32 / total as f32
                } else {
                    0.
                };
                let name = match epic.epic {
                    Some(_) => epic.title.clone(),
                    None => text(locale, Key::TreeNoEpic),
                };
                let target = epic.epic;
                let cell = due::cell(locale, epic.due_on, today, epic.progress.is_open());
                rows = rows.child(
                    overview_control(("ov-epic", i), 28., t)
                        .on_click(cx.listener(move |page, _, _, cx| match target {
                            Some(id) => cx.emit(PageEvent::Open(Route::Epic(id))),
                            // "No epic": the table, at its "No epic" group
                            // (the first).
                            None => {
                                page.chip = None;
                                page.reveal_table_now(cx);
                            }
                        }))
                        .child(
                            type_scale::UI
                                .el()
                                .id(("ov-epic-name", i))
                                .flex_1()
                                .min_w_0()
                                .truncate()
                                .text_color(t.text_primary)
                                .tooltip(ui::tip(name.clone()))
                                .child(name),
                        )
                        .child(
                            div()
                                .w(px(120.))
                                .h(px(4.))
                                .flex_shrink_0()
                                .rounded(px(RADIUS_XS))
                                .bg(t.fill_selected)
                                .child(
                                    div()
                                        .h_full()
                                        .w(px(120. * fraction))
                                        .rounded(px(RADIUS_XS))
                                        .bg(t.text_secondary),
                                ),
                        )
                        .child(
                            type_scale::SMALL
                                .el()
                                .ml(px(4.))
                                .flex_shrink_0()
                                .whitespace_nowrap()
                                .font_features(type_scale::tabular())
                                .text_color(t.text_tertiary)
                                .child(tr(
                                    locale,
                                    Key::TableGroupProgress,
                                    &[
                                        ("done", Arg::Count(done as u64)),
                                        ("total", Arg::Count(total as u64)),
                                    ],
                                )),
                        )
                        .when(dated, |this| {
                            this.child(
                                div()
                                    .w(px(88.))
                                    .flex_shrink_0()
                                    .flex()
                                    .flex_row()
                                    .items_center()
                                    .justify_end()
                                    .gap(px(4.))
                                    .when_some(cell, |this, cell| {
                                        let color = due::words_color(cell.tone, t);
                                        this.when(cell.alert, |this| {
                                            this.child(icon(Icon::ClockAlert, 12., t.warning))
                                        })
                                        .child(
                                            type_scale::SMALL
                                                .el()
                                                .font_features(type_scale::tabular())
                                                .text_color(color)
                                                .child(cell.text),
                                        )
                                    }),
                            )
                        }),
                );
            }
            if o.epics.len() > SHOWN {
                let more = o.epics.len() - SHOWN;
                rows = rows.child(
                    overview_control("ov-epics-more", 28., t)
                        .on_click(cx.listener(|page, _, _, cx| {
                            page.chip = None;
                            page.reveal_table_now(cx);
                        }))
                        .child(type_scale::UI.el().text_color(t.text_primary).child(tr(
                            locale,
                            Key::OverviewEpicsMore,
                            &[("n", Arg::Count(more as u64))],
                        ))),
                );
            }
            if o.complete_epics > 0 {
                rows = rows.child(
                    type_scale::UI
                        .el()
                        .h(px(28.))
                        .flex()
                        .items_center()
                        .text_color(t.text_tertiary)
                        .child(tr(
                            locale,
                            Key::OverviewEpicsComplete,
                            &[("n", Arg::Count(o.complete_epics as u64))],
                        )),
                );
            }
            blocks.push(block(
                text(locale, Key::OverviewEpics),
                rows.into_any_element(),
            ));
        }
        // Knowledge.
        if o.stale_memories > 0 {
            let line =
                overview_control("ov-memories", 28., t)
                    .on_click(cx.listener(|page, _, _, cx| {
                        page.show_filter(OverviewFilter::StaleMemories, cx)
                    }))
                    .child(
                        type_scale::UI
                            .el()
                            .font_features(type_scale::tabular())
                            .text_color(t.text_primary)
                            .child(tr(
                                locale,
                                Key::OverviewToCheck,
                                &[("n", Arg::Count(o.stale_memories as u64))],
                            )),
                    );
            blocks.push(block(
                text(locale, Key::SectionKnowledge),
                line.into_any_element(),
            ));
        }
        blocks
    }

    /// The filter chip (components-records.md 5): in place of the segmented
    /// control while set; its `x`, or `Backspace` on it, clears it.
    fn render_chip(
        &self,
        filter: OverviewFilter,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let key = match filter {
            OverviewFilter::Blocked => Key::FilterBlocked,
            OverviewFilter::Idle => Key::FilterIdle,
            OverviewFilter::Done => Key::FilterDoneWeek,
            OverviewFilter::Decided => Key::FilterDecidedWeek,
            OverviewFilter::Created => Key::FilterCreatedWeek,
            // Not chips of the table: Overdue is its own segment, the
            // inbox and memories open their pages.
            _ => Key::FilterBlocked,
        };
        ui::focusable(div().id("table-chip"), t, false)
            .flex()
            .flex_row()
            .flex_none()
            .items_center()
            .gap(px(4.))
            .h(px(24.))
            .pl(px(8.))
            .pr(px(4.))
            .rounded(px(RADIUS_SM))
            .bg(t.fill_selected)
            .on_key_down(cx.listener(|page, event: &KeyDownEvent, _, cx| {
                if event.keystroke.key == "backspace" {
                    page.clear_chip(cx);
                    cx.stop_propagation();
                }
            }))
            .child(
                type_scale::UI
                    .el()
                    .text_color(t.text_primary)
                    .child(text(locale, key)),
            )
            .child(
                ui::ghost_icon_button("table-chip-clear", Icon::X, 16., false, false, true, t)
                    .tooltip(ui::tip(text(locale, Key::FilterClear)))
                    .on_click(cx.listener(|page, _, _, cx| page.clear_chip(cx))),
            )
            .into_any_element()
    }

    /// No topics at all (components.md 5, Empty state): the heading, one
    /// sentence, then New topic with its key.
    fn render_no_topics(&self, locale: Locale, t: &Tokens, cx: &mut Context<Self>) -> AnyElement {
        let macos = cfg!(target_os = "macos");
        div()
            .flex()
            .flex_col()
            .mt(px(32.))
            .child(
                type_scale::HEADING
                    .el()
                    .text_color(t.text_primary)
                    .child(text(locale, Key::TopicEmptyHeading)),
            )
            .child(
                type_scale::UI
                    .el()
                    .mt(px(8.))
                    .max_w(px(480.))
                    .text_color(t.text_tertiary)
                    .child(text(locale, Key::TopicEmptyProject)),
            )
            .child(
                div().mt(px(16.)).flex().child(
                    ui::button(
                        "table-empty-new",
                        text(locale, Key::TopicNew),
                        Variant::Primary,
                        false,
                        t,
                    )
                    .child(ui::kbd_on_accent(
                        &[KeyName::Mod.label(locale, macos), "T"],
                        t,
                    ))
                    .on_click(cx.listener(|page, _, window, cx| {
                        // A topic added with the table's own control.
                        page.adding_topic = true;
                        window.dispatch_action(Box::new(crate::shell::NewTopic), cx);
                    })),
                ),
            )
            .into_any_element()
    }

    /// The entry menu, under its `ellipsis` button.
    fn render_entry_menu(&self, locale: Locale, t: &Tokens, cx: &mut Context<Self>) -> AnyElement {
        let Some(menu) = &self.entry_menu else {
            return div().into_any_element();
        };
        let mut panel =
            menu::panel("entry-menu", t).on_mouse_down_out(cx.listener(|page, _, _, cx| {
                page.entry_menu = None;
                cx.notify();
            }));
        if menu.kinds {
            for (i, kind) in ENTRY_KINDS.into_iter().enumerate() {
                let (glyph, key) = entry_kind_meta(kind);
                panel =
                    panel.child(
                        menu::item(
                            ("entry-kind", i),
                            Some(icon(glyph, 16., t.text_secondary).into_any_element()),
                            text(locale, key),
                            (kind == menu.entry.kind).then(|| menu::check(t)),
                            i == menu.highlight,
                            t,
                        )
                        .on_click(cx.listener(
                            move |page, _, window, cx| page.choose_entry_item(i, window, cx),
                        )),
                    );
            }
        } else {
            let items = [
                Key::CommonEdit,
                Key::EntryCopyMarkdown,
                Key::EntryChangeType,
                Key::CommonDelete,
            ];
            for (i, key) in items.into_iter().enumerate() {
                let danger = i == 3;
                if danger {
                    panel = panel.child(menu::separator(t));
                }
                panel =
                    panel.child(
                        menu::item(
                            ("entry-item", i),
                            None,
                            text(locale, key),
                            None,
                            i == menu.highlight,
                            t,
                        )
                        .when(danger, |this| this.text_color(t.danger))
                        .on_click(cx.listener(
                            move |page, _, window, cx| page.choose_entry_item(i, window, cx),
                        )),
                    );
            }
        }
        self.entry_anchor
            .below_keyed(menu.entry.id.0 as u64, panel, menu::Align::End, 1)
            .unwrap_or_else(|| div().into_any_element())
    }
}

/// The status a system event set, if it is a status change.
impl RecordPage {
    /// components-app.md 5, Claude Code sessions, Page line: "Claude Code
    /// is working here · since 14:05 · last: WAL on", and "Show terminal"
    /// when the session runs in Acta's terminal.
    fn render_claude_line(
        &self,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        let live = crate::sessions::live(cx);
        let here = crate::sessions::here(live, self.owner)?;
        let on: Vec<_> = live
            .iter()
            .filter(|s| crate::sessions::place(s) == self.owner)
            .collect();
        let first = on.iter().min_by_key(|s| s.started_at)?;
        // Since and last activity are the line's tooltip, one per line
        // (clarity review 2026-11-22).
        let mut tip = vec![crate::sessions::since(locale, first.started_at)];
        if here.count == 1 {
            tip.extend(crate::sessions::last(locale, first));
        }
        let tip = tip.join("\n");
        let terminals = cx
            .try_global::<crate::sessions_view::TerminalTokens>()
            .map(|g| g.0.clone())
            .unwrap_or_default();
        let in_acta = on.iter().find_map(|s| {
            let token = s.launch.as_deref()?;
            terminals
                .iter()
                .find(|a| a.token == token)
                .map(|a| a.key.holder)
                .filter(|h| *h == crate::tools_model::Holder::Page(self.owner))
                .map(|_| self.owner)
        });
        Some(
            div()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(8.))
                // Under the add chips' band (components-records.md 5).
                .mt(px(ADD_BAND + 8.))
                .min_w_0()
                .child(icon(
                    Icon::Bot,
                    14.,
                    crate::sessions::state_color(here.state, t),
                ))
                .child(
                    type_scale::SMALL
                        .el()
                        .id("claude-line")
                        .min_w_0()
                        .truncate()
                        .text_color(t.text_secondary)
                        .tooltip(ui::tip(tip))
                        .child(crate::sessions::here_text(locale, here)),
                )
                .when_some(in_acta, |this, owner| {
                    this.child(
                        ui::button(
                            "claude-show-terminal",
                            text(locale, Key::SessionsShowTerminal),
                            Variant::Ghost,
                            false,
                            t,
                        )
                        .h(px(24.))
                        .on_click(
                            cx.listener(move |_, _, _, cx| cx.emit(PageEvent::ShowTerminal(owner))),
                        ),
                    )
                })
                .into_any_element(),
        )
    }
}

/// The space between an entry's box and the next one's, so that their texts
/// are 32 apart whatever is drawn around them: a decision's padding and
/// border are inside the 32 (typography.md 3.3, One text edge). Two
/// decisions keep 12 between their outlines.
fn entry_gap(before: EntryKind, after: EntryKind) -> f32 {
    let hang = |kind| {
        if kind == EntryKind::Decision {
            DECISION_HANG_Y
        } else {
            0.
        }
    };
    (32. - hang(before) - hang(after)).max(12.)
}

/// A decision box's padding and border, above and below.
const DECISION_HANG_Y: f32 = 12. + 1.;

/// The entries a timeline shows, system lines excluded (its folded count).
fn shown_count(shown: &[Entry]) -> u64 {
    shown.iter().filter(|e| e.kind != EntryKind::System).count() as u64
}

fn event_status(entry: &Entry) -> Option<Status> {
    entry
        .event
        .as_ref()
        .filter(|e| e.kind == acta_core::model::EventKind::Status)
        .and_then(|e| e.new.as_deref())
        .and_then(|s| {
            Status::ALL
                .into_iter()
                .find(|st| format!("{st:?}").eq_ignore_ascii_case(s))
        })
}

fn owner_label(owner: Owner, data: &Loaded) -> String {
    match owner {
        Owner::Project(_) => data.project.1.clone(),
        Owner::Epic(_) => data.epic.as_ref().map(|e| e.1.clone()).unwrap_or_default(),
        Owner::Topic(_) => data.title.clone(),
    }
}

fn system_line(
    entry: &Entry,
    names: &std::collections::HashMap<String, String>,
    locale: Locale,
) -> String {
    let author = when::author(locale, entry.author);
    let when = when::long(locale, entry.stamp.created_at);
    // Report to events (request 19): the contact drawn with its name now.
    if let Some(event) = entry.event.as_ref().filter(|e| {
        matches!(
            e.kind,
            acta_core::model::EventKind::Report | acta_core::model::EventKind::Reported
        )
    }) {
        let name = |uuid: &Option<String>| {
            uuid.as_ref()
                .and_then(|u| names.get(u))
                .cloned()
                .unwrap_or_default()
        };
        let what = match (event.kind, &event.new) {
            (acta_core::model::EventKind::Report, Some(_)) => tr(
                locale,
                Key::EventReportSet,
                &[
                    ("author", Arg::Text(&author)),
                    ("name", Arg::Text(&name(&event.new))),
                ],
            ),
            (acta_core::model::EventKind::Report, None) => tr(
                locale,
                Key::EventReportCleared,
                &[("author", Arg::Text(&author))],
            ),
            (_, Some(_)) => tr(
                locale,
                Key::EventReported,
                &[
                    ("author", Arg::Text(&author)),
                    ("name", Arg::Text(&name(&event.new))),
                ],
            ),
            (_, None) => tr(
                locale,
                Key::EventReportUnmarked,
                &[("author", Arg::Text(&author))],
            ),
        };
        return format!("{what} \u{b7} {when}");
    }
    let status = event_status(entry);
    let due = entry
        .event
        .as_ref()
        .filter(|e| e.kind == acta_core::model::EventKind::Due);
    let what = match (status, due) {
        (Some(status), _) => {
            let name = text(locale, ui::status_key(status));
            tr(
                locale,
                Key::EventStatus,
                &[("author", Arg::Text(&author)), ("status", Arg::Text(&name))],
            )
        }
        (None, Some(event)) => match event.new.as_deref().and_then(Date::parse_iso) {
            Some(day) => {
                let date = due::date(locale, day);
                tr(
                    locale,
                    Key::EventDueSet,
                    &[("author", Arg::Text(&author)), ("date", Arg::Text(&date))],
                )
            }
            None => tr(
                locale,
                Key::EventDueCleared,
                &[("author", Arg::Text(&author))],
            ),
        },
        (None, None) => entry.text.clone(),
    };
    format!("{what} \u{b7} {when}")
}

/// A ghost control of the Overview: a row `height` high, padding 0 x 8,
/// hanging 8 into the gutter as list rows do, hover and pressed fills,
/// the focus ring.
fn overview_control(
    id: impl Into<gpui::ElementId>,
    height: f32,
    t: &Tokens,
) -> gpui::Stateful<gpui::Div> {
    let (hover, pressed) = (t.fill_hover, t.fill_pressed);
    ui::focusable(div().id(id.into()), t, false)
        .flex()
        .flex_row()
        .items_center()
        .gap(px(8.))
        .h(px(height))
        .px(px(8.))
        .mx(px(-8.))
        .rounded(px(RADIUS_SM))
        .cursor_pointer()
        .hover(move |s| s.bg(hover))
        .active(move |s| s.bg(pressed))
}

fn progress(data: &Loaded, locale: Locale, t: &Tokens) -> AnyElement {
    let (done, total) = data.progress();
    if total == 0 {
        // No topic to count: the words alone, no empty bar.
        return div()
            .text_color(t.text_tertiary)
            .child(text(locale, Key::ProgressNone))
            .into_any_element();
    }
    let fraction = if total > 0 {
        done as f32 / total as f32
    } else {
        0.
    };
    div()
        .flex()
        .flex_row()
        .items_center()
        .gap(px(12.))
        .child(tr(
            locale,
            Key::PropProgressValue,
            &[
                ("done", Arg::Count(done as u64)),
                ("total", Arg::Count(total as u64)),
            ],
        ))
        .child(
            div()
                .w(px(120.))
                .h(px(4.))
                .rounded(px(RADIUS_XS))
                .bg(t.fill_selected)
                .child(
                    div()
                        .h_full()
                        .w(px(120. * fraction))
                        .rounded(px(RADIUS_XS))
                        .bg(t.text_secondary),
                ),
        )
        .into_any_element()
}

/// A link in the breadcrumb style: `text.primary`, underlined on hover.
fn link(id: impl Into<gpui::ElementId>, label: String, t: &Tokens) -> gpui::Stateful<gpui::Div> {
    div()
        .id(id.into())
        .cursor_pointer()
        .text_color(t.accent)
        .hover(|s| s.underline())
        .child(label)
}

/// A multi-line editor in its box (docs/design/components.md 5), with the
/// footer hint.
fn editor_box(
    editor: &Entity<MdEditor>,
    locale: Locale,
    t: &Tokens,
    cx: &mut Context<RecordPage>,
) -> AnyElement {
    editor_box_with(editor, None, locale, t, cx)
}

/// [`editor_box`] for an editor that takes files (a description, an
/// entry): the paste hook, the strip between the text and the footer, the
/// paperclip left of the save hint, and the drop target.
fn editor_box_with(
    editor: &Entity<MdEditor>,
    tray: Option<&Entity<crate::attach_ui::Tray>>,
    locale: Locale,
    t: &Tokens,
    cx: &mut Context<RecordPage>,
) -> AnyElement {
    let macos = cfg!(target_os = "macos");
    let keys = format!(
        "{}+{}",
        KeyName::Mod.label(locale, macos),
        KeyName::Enter.label(locale, macos)
    );
    if let Some(tray) = tray {
        let hook = crate::attach_ui::on_paste(tray);
        editor.update(cx, |e, _| e.on_paste(hook));
        // The palette's "Attach files..." finds this editor's tray.
        crate::attach_ui::pair(editor, tray, cx);
    }
    let strip = tray.and_then(|tray| tray.update(cx, |tray, cx| tray.render_strip(cx)));
    let button = tray.map(|tray| crate::attach_ui::attach_button("editor", tray, cx));
    let body = div()
        .flex()
        .flex_col()
        .rounded(px(RADIUS_LG))
        .bg(t.bg_raised)
        .border(px(1.))
        .border_color(t.border_strong)
        .relative()
        .child(ui::typing_ring(
            editor.read(cx).focus_handle(cx),
            RADIUS_LG,
            false,
            t,
        ))
        // A 1px border and 1 more of padding: 2 from the text to the edge,
        // the ring's width.
        .px(px(17.))
        .py(px(13.))
        .on_action(cx.listener(|page, _: &Escape, window, cx| page.cancel_editors(window, cx)))
        .child(type_scale::READING.el().child(editor.clone()))
        .children(strip.map(|s| div().mt(px(16.)).child(s)))
        .child(
            div()
                .flex()
                .flex_row()
                .justify_end()
                .gap(px(8.))
                .h(px(28.))
                .items_center()
                .children(button)
                // Dictation (components-voice.md 5): the microphone after
                // the paperclip, left of the save hint, which yields while
                // a take shows its status.
                .children(crate::voice::ui::mic_for(editor, cx))
                .when(!crate::voice::ui::listening_for(editor, cx), |this| {
                    this.child(type_scale::SMALL.el().text_color(t.text_tertiary).child(tr(
                        locale,
                        Key::ComposerHint,
                        &[("keys", Arg::Text(&keys))],
                    )))
                }),
        );
    let boxed = match tray {
        Some(tray) => {
            crate::attach_ui::drop_zone("editor", tray, RADIUS_LG, body, cx).into_any_element()
        }
        None => body.into_any_element(),
    };
    // The dictation line sits under the editor's box; the box holds
    // prose: its measure plus its padding.
    div()
        .flex()
        .flex_col()
        .max_w(px(ui::prose_box()))
        .child(boxed)
        .children(crate::voice::ui::line_for(editor, cx))
        .into_any_element()
}

impl Render for RecordPage {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let t = cx.global::<Tokens>().clone();
        let locale = settings::locale(cx);
        // The add chip stays while it has the keyboard (the picker closed
        // back onto it), as it does under the pointer.
        let due_focused = self.due_focus.is_focused(window);
        // A figure of the Overview was opened: focus the table's first row
        // once it is drawn.
        if self.focus_first_row && self.data.is_some() {
            self.focus_first_row = false;
            cx.on_next_frame(window, |page, window, cx| {
                if let Some(first) = page.row_focus.first() {
                    window.focus(first, cx);
                }
            });
        }
        // Kept drafts reopen their editors (interaction.md 6.6).
        for (field, draft) in std::mem::take(&mut self.pending_drafts) {
            self.reopen_draft(field, draft, window, cx);
        }
        // The kept scroll and focus, once the loaded page has been laid
        // out (the drafts' reads come first: an editor may be the focus).
        if self.data.is_some()
            && self.drafts_read
            && self.pending_drafts.is_empty()
            && let Some(kept) = self.restore.take()
        {
            cx.on_next_frame(window, move |page, window, cx| {
                page.apply_restore(kept, window, cx)
            });
        }
        // A focus handle for each table row (`D` on a row, focus after a
        // click-through).
        let rows = self.data.as_ref().map_or(0, |d| d.all_topics().len());
        while self.row_focus.len() < rows {
            self.row_focus.push(cx.focus_handle());
        }
        // Fitted when its group has room (layout.md 4.2.2).
        let grid = self.grid();
        self.drawn_columns = grid.as_ref().map_or(0, Vec::len);
        // The blocks `Up` / `Down` step through, in reading order, each
        // with its handle (made here: drawing takes `&self` in places).
        self.folder_handles(cx);
        if let Some(data) = &self.data {
            let shown = record::timeline_entries(&data.entries);
            let folders = data.folders.active().is_some();
            let sections = self.drawn_sections(cx);
            self.block_order = record::blocks(
                &arrangement::reading_order(self.fold_kind(), self.drawn_columns),
                folders,
                &shown,
                &sections,
            );
            for block in self.block_order.clone() {
                self.block_handle(block, cx);
            }
            self.fold_focused = sections.iter().map(|s| s.0).find(|s| {
                self.block_focus
                    .get(&record::Block::Fold(*s))
                    .is_some_and(|h| h.is_focused(window))
            });
            // "Logged as a decision" opened this page: its entry, once shown.
            if let Some(entry) = self.pending_entry
                && self.block_order.contains(&record::Block::Entry(entry))
            {
                self.pending_entry = None;
                cx.on_next_frame(window, move |page, window, cx| {
                    page.focus_block(record::Block::Entry(entry), window, cx)
                });
            }
        }
        let fitted = match (grid, self.data.clone()) {
            (Some(columns), Some(data)) if !self.load.failed() => {
                self.render_fitted(&data, columns, due_focused, window, locale, &t, cx)
            }
            _ => None,
        };
        if fitted.is_none() && self.drawn_columns > 0 {
            // Stacked after all (a failed load, or regions without room for
            // their floors): the walk takes the order drawn.
            self.drawn_columns = 0;
            self.block_order = self.block_order_now(cx);
        }
        let mut column = ui::column();
        if fitted.is_none() {
            match self.load.body(self.data.is_none()) {
                Body::Failed => {
                    let me = cx.entity().downgrade();
                    column = column.child(
                        page_state::load_failed("record", locale, &t, move |_, cx| {
                            let _ = me.update(cx, |page, cx| {
                                page.load.retry(cx);
                                page.reload(cx);
                            });
                        })
                        .when(self.data.is_some(), |el| el.mb(px(32.))),
                    );
                }
                Body::Opening => column = column.child(page_state::opening(locale, &t)),
                _ => {}
            }
            column = column.children(self.render_gone(locale, &t, cx));
            if let Some(data) = self.data.clone() {
                column = column
                    .child(self.render_title(&data, false, &t, cx))
                    .child(self.render_properties(
                        &data,
                        false,
                        due_focused,
                        window,
                        locale,
                        &t,
                        cx,
                    ))
                    .children(self.render_claude_line(locale, &t, cx));
                if self.topic().is_some() {
                    column = column.child(self.render_state(&data, locale, &t, cx));
                }
                column = column
                    .children(
                        self.render_overview(&data, locale, &t, cx)
                            .map(Part::stacked),
                    )
                    .children(
                        self.render_description(&data, locale, &t, cx)
                            .map(Part::stacked),
                    );
                let questions = self.render_questions(&data, locale, &t, window, cx);
                column = column
                    .child(questions.stacked())
                    .children(
                        self.render_transcripts(&data, locale, &t, cx)
                            .map(Part::stacked),
                    )
                    .child(self.render_knowledge(&data, locale, &t, cx).stacked());
                if self.topic().is_some() {
                    column = column.child(self.render_timeline(&data, locale, &t, cx).stacked());
                } else {
                    column = column.child(self.render_table(&data, locale, &t, cx).stacked());
                }
            }
        }
        let is_fitted = fitted.is_some();
        let root = if is_fitted {
            div().id("record-page").size_full().relative()
        } else {
            ui::page_scroll("record-page")
                .relative()
                .track_scroll(&self.scroll)
                // Scrolling away from a title being renamed saves it, as a
                // click elsewhere does (QA 2026-11-22).
                .on_scroll(cx.listener(|page, _, window, cx| {
                    if page.title_edit.is_some() {
                        page.commit_title(window, cx);
                    }
                    page.keep_scroll(cx);
                }))
        };
        root
            // A file dropped anywhere on a topic or an epic (outside an
            // editor, which attaches it): "Add a transcript" with it.
            .when(
                matches!(self.owner, Owner::Topic(_) | Owner::Epic(_)),
                |el| {
                    el.on_drop(cx.listener(|page, paths: &gpui::ExternalPaths, _, cx| {
                        if let Some(path) = paths.paths().first().cloned() {
                            page.add_transcript(Some(path), cx);
                        }
                    }))
                },
            )
            .track_focus(&self.focus)
            .key_context("RecordPage")
            .on_action(cx.listener(|page, _: &OpenStatusMenu, window, cx| {
                if let Some(status) = page
                    .data
                    .as_ref()
                    .and_then(|d| d.topic.as_ref())
                    .map(|t| t.status)
                {
                    page.status_menu =
                        Some(Status::ALL.iter().position(|s| *s == status).unwrap_or(0));
                    window.focus(&page.focus, cx);
                    cx.notify();
                }
            }))
            .on_action(cx.listener(|page, _: &EditTitle, window, cx| {
                // A focused question row edits itself (the focused element
                // wins, components-records.md 5).
                if !page.edit_focused_question(window, cx) {
                    page.edit_title(window, cx)
                }
            }))
            .on_action(cx.listener(|page, _: &OpenDuePicker, window, cx| {
                match page.focused_question(window) {
                    Some((_, id)) => page.open_question_date(id, window, cx),
                    None => page.open_due_here(false, window, cx),
                }
            }))
            .on_action(
                cx.listener(|page, _: &questions::OpenReportTo, window, cx| {
                    page.open_report_to(window, cx)
                }),
            )
            .on_action(cx.listener(|page, _: &Escape, window, cx| page.cancel_editors(window, cx)))
            .on_key_down(cx.listener(Self::on_key))
            .map(|root| match fitted {
                // Out of the flow: the columns' widths must never hold the
                // page group wider than the window allows.
                Some(fitted) => root.child(div().absolute().inset_0().child(fitted)),
                None => root.child(column),
            })
    }
}

impl Unfolds for RecordPage {
    fn unfolded(&self) -> &Unfolded {
        &self.kb_unfolded
    }

    fn unfolded_mut(&mut self) -> &mut Unfolded {
        &mut self.kb_unfolded
    }

    fn workspace(&self) -> &Entity<Workspace> {
        &self.ws
    }

    fn listed(&self, id: KbId) -> Option<KbSummary> {
        self.kb_rows.borrow().iter().find(|e| e.id == id).cloned()
    }

    fn focus_row(&mut self, id: KbId, window: &mut Window, cx: &mut Context<Self>) {
        let at = self.kb_rows.borrow().iter().position(|e| e.id == id);
        let handle = at.and_then(|at| self.kb_row_focus.borrow().get(at).cloned());
        window.focus(&handle.unwrap_or(self.focus.clone()), cx);
    }

    fn read_again(&mut self, cx: &mut Context<Self>) {
        self.reload(cx);
    }
}

impl RowActs for RecordPage {
    fn row_menu(&self) -> &RowMenu {
        &self.kb_menu
    }

    fn row_menu_mut(&mut self) -> &mut RowMenu {
        &mut self.kb_menu
    }

    fn facts(&self, id: KbId) -> Option<crate::commands::FocusedKb> {
        Some(crate::kb_page::focused_kb(
            &self.listed(id)?,
            &self.kb_flags.reasons(id),
        ))
    }

    fn verify_entry(&mut self, id: KbId, cx: &mut Context<Self>) {
        self.verify_kb(id, cx);
    }

    fn convert(&mut self, id: KbId, to: KbKind, cx: &mut Context<Self>) {
        let owner = self.listed(id).map(|e| e.owner);
        crate::kbq_ui::set_kind(&self.ws, id, to, owner, cx);
    }
}

/// The 24 band under a properties block (components-records.md 5): part
/// of the block for hover, empty at rest, and taken back from the space
/// above the next section (`mb -24`), so showing the add chips in it,
/// lined up with the values' column, moves nothing.
pub fn add_band(chips: Option<AnyElement>, label_width: f32) -> gpui::Div {
    div()
        .h(px(ADD_BAND))
        .mb(px(-ADD_BAND))
        .pl(px(label_width + 16.))
        .flex()
        .flex_row()
        .items_center()
        .children(chips)
}

/// A transcript's row (components-transcripts.md 5, Section): its title,
/// then `owner` in `text.tertiary` where the list holds several owners'
/// (an epic's, a contact's), the day and the state chip.
pub(crate) fn transcript_row(
    transcript: &acta_core::model::Transcript,
    owner: Option<&str>,
    index: usize,
    locale: Locale,
    t: &Tokens,
) -> gpui::Stateful<gpui::Div> {
    let processed = transcript.is_processed();
    let chip = type_scale::SMALL
        .el()
        .flex_shrink_0()
        .h(px(20.))
        .px(px(6.))
        .flex()
        .items_center()
        .rounded(px(crate::theme::RADIUS_SM))
        .when(!processed, |c| {
            c.bg(t.accent_subtle).text_color(t.text_primary)
        })
        .when(processed, |c| c.text_color(t.text_tertiary))
        .child(text(
            locale,
            if processed {
                Key::TranscriptChipProcessed
            } else {
                Key::TranscriptChipToProcess
            },
        ));
    let (hover, pressed) = (t.fill_hover, t.fill_pressed);
    ui::focusable(
        div()
            .id(("transcript-row", index))
            .h(px(32.))
            .px(px(8.))
            .mx(px(-8.))
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .rounded(px(crate::theme::RADIUS_SM))
            .cursor_pointer()
            .hover(move |s| s.bg(hover))
            .active(move |s| s.bg(pressed)),
        t,
        false,
    )
    .child(icon(Icon::FileText, 16., t.text_secondary))
    .child(
        type_scale::UI
            .el()
            .flex_1()
            .min_w_0()
            .flex()
            .flex_row()
            .gap(px(8.))
            .child(
                // The owner gives way first.
                div()
                    .map(|title| match owner {
                        Some(_) => title.flex_none().max_w(gpui::relative(0.7)),
                        None => title.min_w_0(),
                    })
                    .truncate()
                    .text_color(t.text_primary)
                    .child(transcript.title.clone()),
            )
            .children(owner.map(|name| {
                div()
                    .min_w_0()
                    .flex_shrink_1()
                    .truncate()
                    .text_color(t.text_tertiary)
                    .child(name.to_owned())
            })),
    )
    .children(transcript.met_on.map(|day| {
        type_scale::SMALL
            .el()
            .flex_shrink_0()
            .text_color(t.text_tertiary)
            .font_features(type_scale::tabular())
            .child(crate::due::date(locale, day))
    }))
    .child(chip)
}

/// The height of the add chips' band.
pub const ADD_BAND: f32 = 24.;

/// A section of the page as its header row and its content, so that a
/// fitted page pins the header over its region's scroll (layout.md 4.2.2)
/// and a stacked page draws one under the other, as before.
pub(crate) struct Part {
    header: Option<AnyElement>,
    /// `None` while folded.
    body: Option<AnyElement>,
    /// Stacked: the space above the section and between its two parts.
    top: f32,
    gap: f32,
}

impl Part {
    fn new(header: Option<AnyElement>, body: Option<AnyElement>, top: f32, gap: f32) -> Self {
        Self {
            header,
            body,
            top,
            gap,
        }
    }

    /// The section in the stacked column.
    fn stacked(self) -> AnyElement {
        div()
            .flex()
            .flex_col()
            .mt(px(self.top))
            .gap(px(self.gap))
            .children(self.header)
            .children(self.body)
            .into_any_element()
    }

    /// The section as the region `key` of a fitted page.
    fn region(self, key: ui::fitted::RegionKey, shape: ui::fitted::Shape) -> ui::fitted::Region {
        ui::fitted::Region {
            key,
            header: self.header,
            body: self.body,
            shape,
        }
    }
}

/// The text of a kept draft turned into a note: a question's is stored
/// with its id (`resume::encode_item`). `None` when it has no text.
fn orphan_text(field: resume::DraftField, value: &str) -> Option<String> {
    let text = match field {
        resume::DraftField::Question => resume::decode_item(value)?.1,
        _ => value.to_owned(),
    };
    editable(&text).then(|| text.trim().to_owned())
}

/// Whether a state or description has text to correct (components-records.md
/// 5, Who writes what): only then is it editable, and a description drawn.
fn editable(text: &str) -> bool {
    !text.trim().is_empty()
}

/// What a record page's load reads.
type Ask = (
    Owner,
    record::EntryFilterKind,
    acta_core::date::Date,
    Option<acta_core::store::OverviewFilter>,
);

/// The page's load: its record and everything shown under it.
fn query(
    db: &crate::db::Db,
    (owner, filter, today, chip): Ask,
    cx: &App,
) -> Task<acta_core::Result<record::Loaded>> {
    db.load(cx, move |store| {
        record::load(store, owner, filter, today, chip)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A failed load shows the load error: never silent, never the deleted
    /// notice (components.md 5, Page states).
    #[gpui::test]
    async fn a_failed_load_is_the_load_error(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = crate::page_state::test_support::temp_db();
        let p = db
            .lock()
            .create_project("Acta", "", acta_core::model::Author::Human)
            .unwrap();
        let ask = (
            Owner::Project(p),
            record::EntryFilterKind::All,
            acta_core::date::Date::from_ymd(2026, 12, 16).unwrap(),
            None,
        );
        let loaded =
            crate::page_state::test_support::check_failing_load(cx, &db, |cx| query(&db, ask, cx))
                .await;
        assert_eq!(loaded.title, "Acta");
    }

    /// A topic with a state, a description, an entry and a memory, in an
    /// epic of a project, and an epic page's data around it.
    fn sample(store: &mut acta_core::Store) -> (Owner, Owner, Owner) {
        use acta_core::store::{NewEntry, NewTopic};
        let me = Author::Human;
        let project = store.create_project("Acta", "A tracker.", me).unwrap();
        let epic = store
            .create_epic(project, "Terminal", "Runs Claude Code.", me)
            .unwrap();
        let topic = store
            .create_topic(
                NewTopic {
                    project,
                    epic: Some(epic),
                    title: "Embed the terminal".into(),
                    description: "Alexandre asked for one window.".into(),
                    status: Status::Active,
                },
                me,
            )
            .unwrap();
        store
            .log(
                topic,
                NewEntry {
                    kind: EntryKind::Progress,
                    text: "Resize reflows the grid.".into(),
                    state: Some("Input works.".into()),
                    status: None,
                },
                Author::Claude,
            )
            .unwrap();
        (
            Owner::Topic(topic),
            Owner::Epic(epic),
            Owner::Project(project),
        )
    }

    /// The regions `owner`'s page draws in a page group of `size`, column
    /// by column.
    fn regions(
        cx: &mut gpui::TestAppContext,
        pick: fn((Owner, Owner, Owner)) -> Owner,
        size: (f32, f32),
    ) -> Vec<Vec<ui::fitted::RegionKey>> {
        let (db, _dir) = crate::page_state::test_support::temp_db();
        let owner = pick(sample(&mut db.lock()));
        let drawn = ui::fitted::test_support::draw(cx, size, |window, cx| {
            let ws = cx.new(|cx| Workspace::new(db.clone(), cx));
            RecordPage::new(ws, owner, window, cx)
        });
        drawn
            .page
            .read_with(drawn.cx, |page, _| page.fit.borrow().shown())
    }

    /// The topic and the epic pages draw their regions in a page group with
    /// room, as the project does: they stayed one stacked column until
    /// 2026-12-24 because only the project asked for its grid.
    #[gpui::test]
    fn a_topic_is_fitted_in_two_columns_at_1440(cx: &mut gpui::TestAppContext) {
        assert_eq!(
            regions(cx, |o| o.0, (1180., 840.)),
            [
                vec!["topic.state", "topic.description", "topic.timeline"],
                vec![
                    "topic.properties",
                    "topic.questions",
                    "topic.transcripts",
                    "topic.knowledge"
                ],
            ]
        );
    }

    #[gpui::test]
    fn a_topic_is_fitted_in_three_columns_at_1920(cx: &mut gpui::TestAppContext) {
        assert_eq!(
            regions(cx, |o| o.0, (1660., 1020.)),
            [
                vec!["topic.state", "topic.description", "topic.questions"],
                vec!["topic.timeline"],
                vec!["topic.properties", "topic.transcripts", "topic.knowledge"],
            ]
        );
    }

    #[gpui::test]
    fn an_epic_is_fitted_with_its_topics_across_the_bottom(cx: &mut gpui::TestAppContext) {
        assert_eq!(
            regions(cx, |o| o.1, (1660., 1020.)),
            [
                vec!["epic.properties", "epic.description"],
                vec![
                    "epic.questions",
                    "epic.transcripts",
                    "epic.knowledge",
                    "epic.topics"
                ],
            ]
        );
    }

    /// "No entries yet." shows exactly when the timeline has no line under
    /// its filter (components-records.md 5): a system line counts with All,
    /// and a creation, which has no line, never does.
    #[gpui::test]
    fn the_timeline_says_empty_only_when_it_draws_no_line(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = crate::page_state::test_support::temp_db();
        let topic = {
            use acta_core::store::NewTopic;
            let mut store = db.lock();
            let me = Author::Human;
            let project = store.create_project("Acta", "", me).unwrap();
            store
                .create_topic(
                    NewTopic {
                        project,
                        epic: None,
                        title: "Sidebar tree".into(),
                        description: String::new(),
                        status: Status::Planned,
                    },
                    me,
                )
                .unwrap()
        };
        let mut drawn = ui::fitted::test_support::draw(cx, (1180., 840.), |window, cx| {
            let ws = cx.new(|cx| Workspace::new(db.clone(), cx));
            RecordPage::new(ws, Owner::Topic(topic), window, cx)
        });
        assert!(drawn.cx.debug_bounds("timeline-empty").is_some());
        let day = acta_core::date::Date::parse_iso("2026-12-15");
        db.lock()
            .set_due(Owner::Topic(topic), day, Author::Human)
            .unwrap();
        for (filter, empty) in [
            (EntryFilterKind::All, false),
            (EntryFilterKind::Progress, true),
        ] {
            drawn.page.update(drawn.cx, |page, cx| {
                page.filter = filter;
                page.reload(cx);
            });
            drawn.cx.run_until_parked();
            drawn.resize(1180., 840.);
            assert_eq!(
                drawn.cx.debug_bounds("timeline-empty").is_some(),
                empty,
                "{filter:?}"
            );
        }
    }

    #[gpui::test]
    fn a_record_page_without_room_is_stacked(cx: &mut gpui::TestAppContext) {
        assert!(regions(cx, |o| o.0, (900., 840.)).is_empty());
    }

    /// A draft typed in one page and shown by a second, the first closed
    /// since: Esc in the second, or saving it as it is, drops it.
    #[gpui::test]
    fn a_draft_shown_goes_once_its_typer_is_closed(cx: &mut gpui::TestAppContext) {
        use acta_core::store::NewTopic;
        let me = Author::Human;
        let cases = [(false, false), (false, true), (true, false), (true, true)];
        for (n, (description, save)) in cases.into_iter().enumerate() {
            let (db, _dir) = crate::page_state::test_support::temp_db();
            let mut store = db.lock();
            let project = store.create_project("Acta", "", me).unwrap();
            // An id of its own: the drafts know their editors by record
            // across the process.
            let ids = (0..=20 + n).map(|i| {
                let topic = NewTopic {
                    project,
                    epic: None,
                    title: format!("Topic {i}"),
                    description: "Alexandre asked.".into(),
                    status: Status::Active,
                };
                store.create_topic(topic, me).unwrap()
            });
            let id = ids.last().unwrap();
            let patch = TopicPatch {
                state: Some("Input works.".into()),
                ..TopicPatch::default()
            };
            store.update_topic(id, patch, me).unwrap();
            drop(store);

            let open = |owner| {
                let db = db.clone();
                move |window: &mut Window, cx: &mut Context<RecordPage>| {
                    let ws = cx.new(|cx| Workspace::new(db, cx));
                    RecordPage::new(ws, owner, window, cx)
                }
            };
            let size = (1180., 840.);
            // The first page, not drawn, so that the test can close it.
            let aside = ui::fitted::test_support::draw(cx, size, open(Owner::Project(project)));
            let cx = aside.cx;
            let first = open(Owner::Topic(id));
            let first = cx.update(|window, cx| cx.new(|cx| first(window, cx)));
            cx.run_until_parked();
            first.update_in(cx, |page, window, cx| {
                page.open_editor_with(description, None, true, window, cx);
                page.claim_field(RecordPage::draft_field(description), cx);
                let editor = match description {
                    true => page.description_edit.clone(),
                    false => page.state_edit.clone(),
                };
                editor.unwrap().update(cx, |e, cx| {
                    e.set_value("Alexandre's draft", window, cx);
                });
            });
            cx.executor()
                .advance_clock(drafts::DELAY + std::time::Duration::from_millis(1));
            cx.run_until_parked();
            let key = resume::draft_key(Owner::Topic(id), RecordPage::draft_field(description));
            assert!(db.lock().local_value(&key).unwrap().is_some());

            let second = ui::fitted::test_support::draw(cx, size, open(Owner::Topic(id)));
            let page = second.page.clone();
            let cx = second.cx;
            cx.update(|_, _| drop(first));
            cx.run_until_parked();
            page.update_in(cx, |page, window, cx| {
                let editor = match description {
                    true => &page.description_edit,
                    false => &page.state_edit,
                };
                let shown = editor.as_ref().unwrap().read(cx).value().to_string();
                assert_eq!(shown, "Alexandre's draft");
                if save {
                    page.commit_editor(description, window, cx);
                } else {
                    page.cancel_editors(window, cx);
                }
            });
            cx.run_until_parked();
            page.read_with(cx, |page, _| {
                assert!(page.state_edit.is_none() && page.description_edit.is_none());
            });
            let kept = db.lock().local_value(&key).unwrap();
            assert_eq!(kept, None, "description: {description}, save: {save}");
        }
    }

    /// The editor that typed the draft is still open: Esc in the one opened
    /// on it since leaves it kept.
    #[gpui::test]
    fn esc_leaves_the_draft_an_open_editor_typed_first(cx: &mut gpui::TestAppContext) {
        use acta_core::store::NewTopic;
        let (db, _dir) = crate::page_state::test_support::temp_db();
        // An id of its own, as in `a_draft_shown_goes_once_its_typer_is_closed`.
        let id = {
            let mut store = db.lock();
            let project = store.create_project("Acta", "", Author::Human).unwrap();
            let ids: Vec<_> = (0..40)
                .map(|i| {
                    let topic = NewTopic {
                        project,
                        epic: None,
                        title: format!("Topic {i}"),
                        description: "Alexandre asked.".into(),
                        status: Status::Active,
                    };
                    store.create_topic(topic, Author::Human).unwrap()
                })
                .collect();
            ids[39]
        };
        let drawn = ui::fitted::test_support::draw(cx, (1180., 840.), |window, cx| {
            let ws = cx.new(|cx| Workspace::new(db.clone(), cx));
            RecordPage::new(ws, Owner::Topic(id), window, cx)
        });
        let page = drawn.page.clone();
        let cx = drawn.cx;
        let key = resume::draft_key(Owner::Topic(id), resume::DraftField::Description);
        let settle = |cx: &mut gpui::VisualTestContext| {
            cx.executor()
                .advance_clock(drafts::DELAY + std::time::Duration::from_millis(1));
            cx.run_until_parked();
        };
        let typed = Some("Alexandre's draft".to_owned());
        cx.update(|_, cx| drafts::changed(&db, key.clone(), u64::MAX, typed.clone(), cx));
        settle(cx);
        page.update_in(cx, |page, window, cx| {
            page.open_editor(true, window, cx);
            page.claim_field(resume::DraftField::Description, cx);
        });
        settle(cx);
        page.update_in(cx, |page, window, cx| {
            let shown = page.description_edit.as_ref().unwrap().read(cx).value();
            assert_eq!(shown.to_string(), "Alexandre's draft");
            page.cancel_editors(window, cx);
        });
        settle(cx);
        assert_eq!(db.lock().local_value(&key).unwrap(), typed);
    }

    /// A page loaded before the draft was left shows it once its editor
    /// opens, and nothing when the draft is of another entry.
    #[gpui::test]
    fn an_editor_opens_on_the_draft_left_since_the_load(cx: &mut gpui::TestAppContext) {
        use resume::DraftField as F;
        let (db, _dir) = crate::page_state::test_support::temp_db();
        let topic = sample(&mut db.lock()).0;
        let drawn = ui::fitted::test_support::draw(cx, (1180., 840.), |window, cx| {
            let ws = cx.new(|cx| Workspace::new(db.clone(), cx));
            RecordPage::new(ws, topic, window, cx)
        });
        let page = drawn.page.clone();
        let cx = drawn.cx;
        let leave = |field, value: &str| {
            let key = resume::draft_key(topic, field);
            db.lock().set_local_value(&key, Some(value)).unwrap();
        };
        leave(F::Description, "Alexandre's draft");
        page.update_in(cx, |page, window, cx| page.open_editor(true, window, cx));
        cx.run_until_parked();
        page.read_with(cx, |page, cx| {
            let editor = page.description_edit.as_ref().unwrap().read(cx);
            assert_eq!(editor.value().to_string(), "Alexandre's draft");
        });

        // Typed before the read came back: the keys stay.
        leave(F::State, "Alexandre's draft");
        page.update_in(cx, |page, window, cx| {
            page.open_editor(false, window, cx);
            let editor = page.state_edit.clone().unwrap();
            editor.update(cx, |e, cx| e.set_value("Typed", window, cx));
        });
        cx.run_until_parked();
        page.read_with(cx, |page, cx| {
            let editor = page.state_edit.as_ref().unwrap().read(cx);
            assert_eq!(editor.value().to_string(), "Typed");
        });

        let entry = page.read_with(cx, |page, _| page.data.as_ref().unwrap().entries[0].clone());
        for (item, shown) in [(entry.id.0 + 1, entry.text.as_str()), (entry.id.0, "Draft")] {
            leave(F::Entry, &resume::encode_item(item, "Draft"));
            page.update_in(cx, |page, window, cx| {
                page.start_entry_edit(entry.clone(), window, cx)
            });
            cx.run_until_parked();
            page.read_with(cx, |page, cx| {
                let (_, editor) = page.entry_edit.as_ref().unwrap();
                assert_eq!(editor.read(cx).value().to_string(), shown);
            });
        }
    }

    #[test]
    fn a_draft_of_an_editor_gone_keeps_its_text_as_a_note() {
        use resume::DraftField as F;
        assert_eq!(
            orphan_text(
                F::State,
                " Waiting on Marie
"
            )
            .as_deref(),
            Some("Waiting on Marie")
        );
        assert_eq!(
            orphan_text(
                F::Description,
                "  
"
            ),
            None
        );
        let question = resume::encode_item(0, "Who signs the export policy?");
        assert_eq!(
            orphan_text(F::Question, &question).as_deref(),
            Some("Who signs the export policy?")
        );
        assert_eq!(orphan_text(F::Question, "not json"), None);
    }

    #[test]
    fn deleted_records_are_restored_as_the_same_record() {
        assert_eq!(
            record_of(Owner::Topic(TopicId(4))),
            Record::Topic(TopicId(4))
        );
        assert_eq!(
            record_of(Owner::Epic(acta_core::model::EpicId(2))),
            Record::Epic(acta_core::model::EpicId(2))
        );
    }

    #[test]
    fn decisions_are_the_outlined_kind_and_system_events_read_as_lines() {
        assert_eq!(entry_kind_meta(EntryKind::Decision).1, Key::EntryDecision);
        assert_eq!(
            entry_kind_meta(EntryKind::Progress).0,
            Icon::GitCommitHorizontal
        );
    }

    #[test]
    fn entries_are_32_apart_text_to_text_whatever_is_boxed() {
        use EntryKind::{Decision, Progress, System};
        // A decision's text is 13 inside its box.
        let texts = |before, after| {
            let hang = |k| if k == Decision { 13. } else { 0. };
            hang(before) + entry_gap(before, after) + hang(after)
        };
        assert_eq!(texts(Progress, System), 32.);
        assert_eq!(texts(Progress, Decision), 32.);
        assert_eq!(texts(Decision, System), 32.);
        // Two outlines in a row keep 12 between them.
        assert_eq!(entry_gap(Decision, Decision), 12.);
        assert_eq!(texts(Decision, Decision), 38.);
    }
}
