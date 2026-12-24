//! The knowledge base page of a project and the document reading view,
//! with its editor and history (docs/design/components-knowledge.md 5;
//! screens.md 8.7, 8.10).

use std::cell::{Cell, RefCell};
use std::rc::Rc;

use crate::zoom::px;
use acta_core::model::{
    Author, ChangeKind, KbEntry, KbId, KbKind, KbSummary, Level, Owner, PageReq, ProjectId, Record,
};
use acta_core::store::{
    KbEdit, KbFilter, KbRevisionSummary, KbStates, KbUpdate, SearchKind, SearchQuery,
};
use acta_ui::component::input::{Escape, Input, InputEvent, InputState};

use crate::md_editor::MdEditor;
use gpui::prelude::FluentBuilder as _;
use gpui::{
    AnyElement, App, AppContext, Context, Entity, EventEmitter, FocusHandle, Focusable,
    InteractiveElement, IntoElement, ListAlignment, ListState, ParentElement, Render,
    StatefulInteractiveElement, Styled, Subscription, Task, Window, div,
};

use crate::diff::{self, Change};
use crate::i18n::{Arg, Key, KeyName, Locale, number, text, tr};
use crate::icons::{Icon, icon};
use crate::kb_model::{self, Chip, Filters};
use crate::kbq_model::by_kind;
use crate::markdown_view;
use crate::menu;
use crate::page_state::{self, PageLoad};
use crate::record_page::PageEvent;
use crate::route::Route;
use crate::settings;
use crate::theme::{RADIUS_SM, Tokens};
use crate::type_scale;
use crate::ui::fitted::FitState;
use crate::ui::{self, Variant};
use crate::when;
use crate::workspace::{Undo, Workspace, WriteError};

mod row_menu;
mod unfolded;

pub(crate) use row_menu::{RowActs, RowMenu};
pub(crate) use unfolded::{Unfolded, Unfolds, put_back};

/// The name of an owner, from the loaded tree.
fn owner_name(ws: &Workspace, owner: Owner) -> String {
    for tree in &ws.projects {
        match owner {
            Owner::Project(id) if tree.project.id == id => return tree.project.title.clone(),
            Owner::Epic(id) => {
                if let Some((e, _)) = tree.epics.iter().find(|(e, _)| e.id == id) {
                    return e.title.clone();
                }
            }
            Owner::Topic(id) => {
                let all = tree
                    .loose_topics
                    .iter()
                    .chain(tree.epics.iter().flat_map(|(_, t)| t.iter()));
                if let Some(t) = all.into_iter().find(|t| t.id == id) {
                    return t.title.clone();
                }
            }
            _ => {}
        }
    }
    String::new()
}

fn level_label(locale: Locale, owner: Owner, name: &str) -> String {
    let key = match owner {
        Owner::Project(_) => Key::LevelProject,
        Owner::Epic(_) => Key::LevelEpic,
        Owner::Topic(_) => Key::LevelTopic,
    };
    tr(locale, key, &[("name", Arg::Text(name))])
}

fn owner_route(owner: Owner) -> Route {
    match owner {
        Owner::Project(id) => Route::Project(id),
        Owner::Epic(id) => Route::Epic(id),
        Owner::Topic(id) => Route::Topic(id),
    }
}

/// What a knowledge row's signal slot holds (components-knowledge.md 5):
/// at most one mark, the unread dot winning while it is there.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Signal {
    None,
    Unread,
    /// The to-check mark, its tooltip the reasons, one per line.
    Flag(Vec<String>),
}

impl Signal {
    /// The slot of a row: the dot while unread, else the mark of its
    /// reasons.
    pub(crate) fn of(unread: bool, reasons: &[crate::kbq_model::Reason], locale: Locale) -> Self {
        if unread {
            Signal::Unread
        } else if reasons.is_empty() {
            Signal::None
        } else {
            Signal::Flag(crate::kbq_ui::reason_lines(reasons, locale))
        }
    }
}

/// A knowledge row: kind icon, title, summary (or excerpt), the signal
/// slot, compact time (docs/design/components-knowledge.md 5). Under a
/// column of 520 the summary takes a second line and the row is 52. A
/// superseded or retired entry's title is `text.secondary` (`dimmed`).
pub(crate) fn kb_row(
    entry: &KbSummary,
    excerpt: Option<&str>,
    signal: Signal,
    dimmed: bool,
    index: usize,
    locale: Locale,
    t: &Tokens,
) -> gpui::Stateful<gpui::Div> {
    let summary: AnyElement = match excerpt {
        Some(snippet) => {
            let runs = kb_model::excerpt_runs(snippet);
            div()
                .flex()
                .flex_row()
                .flex_1()
                .min_w_0()
                .overflow_hidden()
                .children(runs.into_iter().map(|(run, matched)| {
                    let el = type_scale::UI.el().flex_shrink_0();
                    if matched {
                        el.text_color(t.text_primary)
                            .font_weight(gpui::FontWeight::SEMIBOLD)
                            .child(run)
                    } else {
                        el.text_color(t.text_secondary).child(run)
                    }
                }))
                .into_any_element()
        }
        None => type_scale::UI
            .el()
            .flex_1()
            .min_w_0()
            .truncate()
            .text_color(t.text_secondary)
            .child(entry.summary.clone())
            .into_any_element(),
    };
    let two_line = ui::two_line_rows();
    let kind = icon(
        match entry.kind {
            KbKind::Document => Icon::FileText,
            KbKind::Memory => Icon::Pin,
        },
        16.,
        t.text_secondary,
    );
    let title = type_scale::UI
        .el()
        .truncate()
        .text_color(if dimmed {
            t.text_secondary
        } else {
            t.text_primary
        })
        .child(entry.title.clone());
    let title = if two_line {
        title.flex_1().min_w_0()
    } else {
        title.flex_shrink_0().max_w(gpui::relative(0.4))
    };
    // The signal slot, then the time; who wrote it last is the time's
    // tooltip (clarity review 2026-11-22: no author mark on rows).
    let tip = {
        let when = when::long(locale, entry.updated_at);
        let author = when::author(locale, entry.updated_by);
        tr(
            locale,
            Key::MetaUpdated,
            &[("when", Arg::Text(&when)), ("author", Arg::Text(&author))],
        )
    };
    let trailing = || -> Vec<AnyElement> {
        // Always reserved (16), so nothing moves when it fills.
        let slot = div()
            .id(("kb-row-signal", index))
            .w(px(16.))
            .h(px(16.))
            .flex_shrink_0()
            .flex()
            .items_center()
            .justify_center();
        let slot = match signal.clone() {
            Signal::None => slot,
            Signal::Unread => slot.child(ui::unread_dot(t)),
            Signal::Flag(lines) => slot.tooltip(ui::tip(lines.join("\n"))).child(icon(
                Icon::Flag,
                14.,
                t.text_secondary,
            )),
        };
        vec![
            slot.into_any_element(),
            type_scale::SMALL
                .el()
                .id(("kb-row-time", index))
                .w(px(72.))
                .flex_shrink_0()
                .text_right()
                .font_features(type_scale::tabular())
                .text_color(t.text_tertiary)
                .tooltip(ui::tip(tip.clone()))
                .child(when::compact(locale, entry.updated_at))
                .into_any_element(),
        ]
    };
    let row = ui::focusable(div().id(("kb-row", index)), t, false)
        .px(px(8.))
        .mx(px(-8.))
        .rounded(px(RADIUS_SM))
        .hover({
            let hover = t.fill_hover;
            move |s| s.bg(hover)
        });
    if two_line {
        // The summary under the title, aligned with it (16 + 8).
        row.flex()
            .flex_col()
            .justify_center()
            .h(px(52.))
            .child(
                div()
                    .flex()
                    .flex_row()
                    .items_center()
                    .gap(px(8.))
                    .h(px(24.))
                    .child(kind)
                    .child(title)
                    .children(trailing()),
            )
            .child(div().flex().h(px(20.)).pl(px(24.)).min_w_0().child(summary))
    } else {
        row.flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .h(px(32.))
            .child(kind)
            .child(title)
            // 12 between title and summary: the row's gap of 8 plus 4.
            .child(div().ml(px(4.)).flex_1().min_w_0().flex().child(summary))
            .children(trailing())
    }
}

/// What the palette offers on a knowledge entry (interaction.md 6.1).
pub(crate) fn focused_kb(
    entry: &KbSummary,
    reasons: &[crate::kbq_model::Reason],
) -> crate::commands::FocusedKb {
    use crate::kbq_model::Reason;
    let conflict = reasons.iter().find_map(|r| match r {
        Reason::Conflict(id) => Some(*id),
        _ => None,
    });
    let duplicate = reasons.iter().find_map(|r| match r {
        Reason::Duplicate(id) => Some(*id),
        _ => None,
    });
    crate::commands::FocusedKb {
        id: entry.id,
        rev: entry.rev,
        owner: entry.owner,
        memory: entry.kind == KbKind::Memory,
        live: entry.state == acta_core::model::KbState::Live,
        conflict,
        duplicate,
        convertible: match entry.kind {
            KbKind::Document => entry.fits_memory,
            KbKind::Memory => !entry.on_branch && conflict.or(duplicate).is_none(),
        },
    }
}

/// A loaded entry as a list knows it.
fn summary_of_entry(e: &KbEntry) -> KbSummary {
    KbSummary {
        id: e.id,
        kind: e.kind,
        owner: e.owner,
        title: e.title.clone(),
        summary: e.summary.clone(),
        rev: e.rev,
        size: 0,
        created_by: e.created_by,
        updated_at: e.stamp.updated_at,
        updated_by: e.stamp.updated_by,
        verified_at: e.verified_at,
        state: e.state,
        fits_memory: e.body.chars().count() <= acta_core::store::MEMORY_BODY_MAX,
        on_branch: e.context_branch.is_some(),
    }
}

/// "Save as file...": the platform's save dialog, then the Markdown is
/// written off the UI thread; the toast says the file is not encrypted.
fn save_file(ws: Entity<Workspace>, title: &str, body: &str, cx: &mut App) {
    let name = kb_model::file_name(title);
    let content = kb_model::file_text(title, body);
    let start = crate::paths_view::home()
        .map(std::path::PathBuf::from)
        .unwrap_or_default();
    let chosen = cx.prompt_for_new_path(&start, Some(&name));
    cx.spawn(async move |cx| {
        let Ok(Ok(Some(path))) = chosen.await else {
            return;
        };
        let target = path.clone();
        let written = cx
            .background_executor()
            .spawn(
                async move { acta_core::fsutil::write_private_atomic(&target, content.as_bytes()) },
            )
            .await;
        ws.update(cx, |ws, cx| {
            let locale = settings::locale(cx);
            match written {
                Ok(()) => {
                    let shown = path
                        .file_name()
                        .map(|n| n.to_string_lossy().into_owned())
                        .unwrap_or_default();
                    let message = tr(locale, Key::KbSavedFile, &[("name", Arg::Text(&shown))]);
                    ws.toast(message, crate::workspace::ToastKind::Done, cx);
                }
                Err(err) => {
                    crate::log::line(&format!("save as file failed: {:?}", err.kind()));
                    ws.toast_error(Key::ErrorSave, cx);
                }
            }
        });
    })
    .detach();
}

/// "Move to..." on `entry` (components-knowledge.md 5): its page asks the
/// shell for the picker of the project's other levels.
fn pick_level<T: EventEmitter<PageEvent>>(
    ws: Entity<Workspace>,
    entry: &KbSummary,
    cx: &mut Context<T>,
) {
    let (id, kind, from) = (entry.id, entry.kind, entry.owner);
    let locale = settings::locale(cx);
    let project = ws.read(cx).project_of(from);
    let tree = {
        let ws = ws.read(cx);
        ws.projects
            .iter()
            .find(|t| Some(t.project.id) == project)
            .cloned()
    };
    let Some(tree) = tree else { return };
    let targets = kb_model::move_targets(&tree, from);
    let choices = targets
        .iter()
        .map(|(owner, name, path)| crate::palette::Choice {
            title: name.clone(),
            detail: path.clone(),
            lead: match owner {
                Owner::Project(_) => crate::palette::Lead::Icon(Icon::Folder),
                Owner::Epic(_) => crate::palette::Lead::Icon(Icon::Layers),
                Owner::Topic(t) => crate::palette::Lead::Status(
                    tree.loose_topics
                        .iter()
                        .chain(tree.epics.iter().flat_map(|(_, ts)| ts))
                        .find(|x| x.id == *t)
                        .map_or(acta_core::model::Status::Draft, |x| x.status),
                ),
            },
            trailing: String::new(),
            refusal: None,
        })
        .collect();
    let on_pick = crate::palette::OnPick::new(move |i, _, cx| {
        if let Some((to, name, _)) = targets.get(i) {
            crate::kbq_ui::move_entry(&ws, id, kind, *to, name, cx);
        }
    });
    cx.emit(PageEvent::Pick(
        crate::palette::Picker {
            label: text(locale, Key::KbMoveTo),
            choices,
        },
        on_pick,
    ));
}

// ---- knowledge base page ----

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum FilterMenu {
    Level,
    Kind,
    Author,
}

pub struct KnowledgePage {
    ws: Entity<Workspace>,
    pub project: ProjectId,
    entries: Vec<KbSummary>,
    /// Superseded and retired entries, the most recent state change first.
    inactive: Vec<KbSummary>,
    /// Search hits: entry id and its excerpt; `None` when not searching.
    hits: Option<Vec<(KbId, String)>>,
    search: Entity<InputState>,
    filters: Filters,
    menu: Option<FilterMenu>,
    /// Where the open filter menu hangs.
    menu_anchor: menu::AnchorBounds,
    /// The memory unfolded under its row (stacked), and a row's menu.
    unfolded: Unfolded,
    row_menu: RowMenu,
    /// The entry whose kind was just changed here, and the one whose row
    /// scrolls into view once the list has it in its new place.
    follow: Option<KbId>,
    /// Shown as the Knowledge view (workbench.md 4.8.3): no title, no
    /// meta line, following the active project.
    as_view: bool,
    /// The chip "To check" or "Superseded and retired" (components-
    /// knowledge.md 5), and the rows it lists: a row never leaves under
    /// the reader until the chip changes.
    chip: Option<Chip>,
    listed: Vec<KbId>,
    /// The chip's list arrived (its empty line may show).
    listed_ready: bool,
    load: PageLoad,
    flags: crate::kbq_model::FlagSet,
    /// One focus handle per row in the order drawn: `Up` / `Down` move
    /// between them; opened from the Overview, the first takes the focus
    /// once the list is loaded (as the topic table does).
    row_focus: Vec<FocusHandle>,
    /// The entry of each row drawn, in order (the palette's target).
    row_ids: Vec<KbId>,
    /// Fitted (layout.md 4.2.2): the list beside its reader.
    fit: Rc<RefCell<FitState>>,
    fitted: bool,
    /// The list's rows as last drawn, and its lazy list (fitted).
    rows: Vec<ListRow>,
    list: ListState,
    /// What the rows were measured at (zoom, Text size, language), and
    /// what they answer (search, chip, filters).
    rows_key: (String, String),
    /// The entry the reader shows, and where its row was.
    selected: Option<KbId>,
    selected_at: usize,
    reader: Option<Entity<DocPage>>,
    _reader: Vec<Subscription>,
    /// The page's own focus: where the keyboard goes when nothing is listed
    /// any more, so `Mod+Z` reaches the window.
    focus: FocusHandle,
    /// The page was given the keyboard through this handle: its row takes
    /// it once the list is there.
    take_focus: Option<FocusHandle>,
    /// Scroll and focus across launches, as a page (interaction.md 6.6).
    keep: Option<crate::page_keep::Keep>,
    focus_first_row: bool,
    seen_revision: u64,
    _load: Task<()>,
    _git: Task<()>,
    _search: Task<()>,
    _subs: Vec<Subscription>,
}

impl EventEmitter<PageEvent> for KnowledgePage {}

impl KnowledgePage {
    /// What Resume keeps of this page (interaction.md 6.6): its route
    /// key and the focused row.
    pub fn kept_state(&self, window: &Window, _: &gpui::App) -> Option<(String, Option<String>)> {
        let keep = self.keep.as_ref()?;
        let focus = self
            .row_focus
            .iter()
            .position(|h| h.is_focused(window))
            .map(crate::resume::row_key);
        Some((keep.route().to_owned(), focus))
    }

    /// Once the content is there: the kept scroll, and the kept row when
    /// the page has the keyboard, on the next frame (after layout).
    fn restore_kept(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if !(self.listed_ready && self.load.answered()) {
            return;
        }
        let Some(kept) = self.keep.as_mut().and_then(crate::page_keep::Keep::take) else {
            return;
        };
        cx.on_next_frame(window, move |page, window, cx| {
            if let Some(keep) = &page.keep {
                keep.apply_scroll(&kept);
            }
            let row = kept.focus.as_deref().and_then(crate::resume::row_of);
            let on_a_row = page.row_focus.iter().any(|h| h.is_focused(window));
            if page.fitted && on_a_row {
                if let Some(id) = row.and_then(|i| page.row_ids.get(i)).copied() {
                    page.focus_entry(id, window, cx);
                }
                return;
            }
            if let Some(i) = row
                && page
                    .search
                    .read(cx)
                    .focus_handle(cx)
                    .contains_focused(window, cx)
                && let Some(h) = page.row_focus.get(i).cloned()
            {
                window.focus(&h, cx);
            }
        });
    }

    #[cfg(windows)]
    /// A filter menu is open (the chat's web view hides under it).
    pub fn menu_open(&self) -> bool {
        self.menu.is_some()
    }

    pub fn new(
        ws: Entity<Workspace>,
        project: ProjectId,
        filters: Filters,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        Self::build(ws, project, filters, false, window, cx)
    }

    /// The page with a chip set: "To check" from the Overview (Kind:
    /// Memories) or the palette (every kind), "Superseded and retired"
    /// from the palette. The chip is not saved (4.7).
    pub fn new_chip(
        ws: Entity<Workspace>,
        project: ProjectId,
        chip: Chip,
        kind: Option<KbKind>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let filters = Filters {
            kind,
            ..Filters::default()
        };
        let mut page = Self::build(ws, project, filters, false, window, cx);
        page.chip = Some(chip);
        page.focus_first_row = true;
        page
    }

    /// Knowledge as a view of a side area or the bottom panel.
    pub fn new_view(
        ws: Entity<Workspace>,
        project: ProjectId,
        filters: Filters,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        Self::build(ws, project, filters, true, window, cx)
    }

    fn build(
        ws: Entity<Workspace>,
        project: ProjectId,
        filters: Filters,
        as_view: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let locale = settings::locale(cx);
        let search =
            cx.new(|cx| InputState::new(window, cx).placeholder(text(locale, Key::KbSearch)));
        let subs = vec![
            cx.observe(&ws, |page, ws, cx| {
                let revision = ws.read(cx).revision;
                if revision != page.seen_revision {
                    page.seen_revision = revision;
                    page.reload(cx);
                }
            }),
            cx.subscribe_in(&search, window, |page, _, event: &InputEvent, _, cx| {
                if let InputEvent::Change = event {
                    page.run_search(cx);
                }
            }),
        ];
        let mut page = Self {
            ws,
            project,
            entries: Vec::new(),
            inactive: Vec::new(),
            hits: None,
            search,
            filters,
            menu: None,
            menu_anchor: Default::default(),
            unfolded: Default::default(),
            row_menu: Default::default(),
            follow: None,
            as_view,
            chip: None,
            listed: Vec::new(),
            listed_ready: false,
            load: PageLoad::new(),
            flags: Default::default(),
            row_focus: Vec::new(),
            row_ids: Vec::new(),
            fit: Default::default(),
            fitted: false,
            rows: Vec::new(),
            list: ListState::new(0, ListAlignment::Top, px(600.)),
            rows_key: Default::default(),
            selected: None,
            selected_at: 0,
            reader: None,
            _reader: Vec::new(),
            focus: cx.focus_handle(),
            take_focus: None,
            keep: (!as_view).then(|| {
                crate::page_keep::Keep::new(crate::route::Route::Knowledge(project).key(), cx)
            }),
            focus_first_row: false,
            seen_revision: 0,
            _load: Task::ready(()),
            _git: Task::ready(()),
            _search: Task::ready(()),
            _subs: subs,
        };
        page.reload(cx);
        page
    }

    fn reload(&mut self, cx: &mut Context<Self>) {
        self.load.begin(cx);
        let today = crate::due::today(cx);
        let task = query(&self.ws.read(cx).db, self.project, today, cx);
        self._load = cx.spawn(async move |page, cx| {
            let loaded = task.await;
            let _ = page.update(cx, |page, cx| {
                if let Some((mut entries, inactive, flags)) = page.load.answer("knowledge", loaded)
                {
                    // Documents before memories in each level, as in a
                    // page's own section.
                    kb_model::sort_own(&mut entries);
                    let listed = page.unfolded.id(cx).and_then(|id| {
                        entries.iter().find(|e| e.id == id).map(|e| e.kind)
                    });
                    if let Some(id) = page.unfolded.refresh(listed, cx) {
                        put_back(&page.entries, &mut entries, id);
                    }
                    let ids: Vec<KbId> = entries.iter().map(|e| e.id).collect();
                    page.entries = entries;
                    page.inactive = inactive;
                    page.flags.set_store(flags);
                    page.relist();
                    page.read_git(ids, cx);
                }
                cx.notify();
            });
        });
    }

    /// Git's flags of the listed entries arrive later, without moving
    /// anything (the signal slot is reserved).
    fn read_git(&mut self, ids: Vec<KbId>, cx: &mut Context<Self>) {
        let task = crate::kbq_ui::list_git(&self.ws, ids, cx);
        self._git = cx.spawn(async move |page, cx| {
            let flags = task.await;
            let _ = page.update(cx, |page, cx| {
                page.flags.set_git(flags);
                page.relist();
                cx.notify();
            });
        });
    }

    /// The chip's rows: the ones listed stay, new ones join in their
    /// place (components-knowledge.md 5).
    fn relist(&mut self) {
        let fresh: Vec<KbId> = match self.chip {
            None => {
                self.listed.clear();
                return;
            }
            Some(Chip::ToCheck) => {
                let mut flagged: Vec<(KbId, Vec<crate::kbq_model::Reason>, i64)> = self
                    .entries
                    .iter()
                    .filter_map(|e| {
                        let r = self.flags.reasons(e.id);
                        (!r.is_empty()).then_some((e.id, r, e.verified_at))
                    })
                    .collect();
                crate::kbq_model::to_check_order(&mut flagged);
                flagged.into_iter().map(|f| f.0).collect()
            }
            Some(Chip::Inactive) => self.inactive.iter().map(|e| e.id).collect(),
        };
        let known = |id: &KbId| {
            self.entries.iter().any(|e| e.id == *id) || self.inactive.iter().any(|e| e.id == *id)
        };
        let kept: Vec<KbId> = self.listed.iter().copied().filter(known).collect();
        self.listed = crate::kbq_model::keep_listed(&kept, &fresh);
        self.listed_ready = true;
    }

    fn set_chip(&mut self, chip: Option<Chip>, cx: &mut Context<Self>) {
        self.chip = chip;
        self.listed.clear();
        self.listed_ready = false;
        self.relist();
        cx.notify();
    }

    fn summary_of(&self, id: KbId) -> Option<&KbSummary> {
        self.entries
            .iter()
            .chain(self.inactive.iter())
            .find(|e| e.id == id)
    }

    /// The focused row's entry, for the palette (interaction.md 6.1).
    pub fn kb_context(&self, window: &Window, cx: &App) -> Option<crate::commands::FocusedKb> {
        if let Some(reader) = self.reader()
            && reader.read(cx).focus.contains_focused(window, cx)
        {
            return reader.read(cx).kb_context();
        }
        if let Some(page) = self.unfolded.page()
            && page.read(cx).focus.contains_focused(window, cx)
        {
            return page.read(cx).kb_context();
        }
        let i = self.row_focus.iter().position(|h| h.is_focused(window))?;
        let id = *self.row_ids.get(i)?;
        let entry = self.summary_of(id)?;
        Some(focused_kb(entry, &self.flags.reasons(id)))
    }

    #[cfg(debug_assertions)]
    /// Captures: unfold the first memory row.
    pub fn dev_unfold_first(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let first = self.row_ids.iter().copied().find(|id| {
            self.summary_of(*id)
                .is_some_and(|e| e.kind == KbKind::Memory)
        });
        if let Some(id) = first {
            if self.fitted {
                self.select(id, cx);
                return;
            }
            self.toggle_unfolded(id, window, cx);
        }
    }

    #[cfg(debug_assertions)]
    /// Captures: `V` on the first row (its mark goes, the row stays).
    pub fn dev_verify_first(&mut self, cx: &mut Context<Self>) {
        if let Some(id) = self.row_ids.first().copied() {
            self.verify_row(id, cx);
        }
    }

    /// "Mark as still true" on a row: its mark goes at once.
    pub fn verify_row(&mut self, id: KbId, cx: &mut Context<Self>) {
        let Some(entry) = self.summary_of(id) else {
            return;
        };
        if entry.state != acta_core::model::KbState::Live {
            return;
        }
        let owner = entry.owner;
        self.flags.mark_verified(id);
        crate::kbq_ui::verify(&self.ws, id, Some(owner), cx);
        cx.notify();
    }

    /// "Change kind" on a row or in the reader: the row moves to its kind's
    /// place in its group, and stays in view.
    pub fn set_kind(&mut self, id: KbId, to: KbKind, cx: &mut Context<Self>) {
        let owner = self.summary_of(id).map(|e| e.owner);
        self.follow = Some(id);
        crate::kbq_ui::set_kind(&self.ws, id, to, owner, cx);
    }

    /// The filter chip (components-records.md 5, Filter chip): after the
    /// dropdowns; its `x` or `Backspace` clears it.
    fn render_chip(
        &self,
        chip: Chip,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let label = match chip {
            Chip::ToCheck => Key::FilterToCheck,
            Chip::Inactive => Key::FilterInactive,
        };
        ui::focusable(div().id("kb-chip"), t, false)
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
            .on_key_down(cx.listener(|page, event: &gpui::KeyDownEvent, _, cx| {
                if event.keystroke.key == "backspace" {
                    page.set_chip(None, cx);
                    cx.stop_propagation();
                }
            }))
            .child(
                type_scale::UI
                    .el()
                    .text_color(t.text_primary)
                    .child(text(locale, label)),
            )
            .child(
                ui::ghost_icon_button("kb-chip-clear", Icon::X, 16., false, false, true, t)
                    .tooltip(ui::tip(text(locale, Key::FilterClear)))
                    .on_click(cx.listener(|page, _, _, cx| page.set_chip(None, cx))),
            )
            .into_any_element()
    }

    /// Keys on a row: `Up` / `Down` (and `J` / `K`) move between rows,
    /// `V` marks the entry as still true, `Esc` clears the chip.
    fn row_key(
        &mut self,
        index: usize,
        rows: usize,
        event: &gpui::KeyDownEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let id = self.row_ids.get(index).copied();
        if let Some(id) = id
            && (self.row_menu_key(id, event, window, cx) || self.row_act_key(id, event, window, cx))
        {
            cx.stop_propagation();
            return;
        }
        if event.keystroke.modifiers.modified() {
            return;
        }
        let to = match event.keystroke.key.as_str() {
            "down" | "j" => (index + 1 < rows).then_some(index + 1),
            "up" | "k" => index.checked_sub(1),
            "v" => {
                if let Some(id) = self.row_ids.get(index).copied() {
                    self.verify_row(id, cx);
                }
                cx.stop_propagation();
                return;
            }
            "escape" if self.chip.is_some() => {
                self.set_chip(None, cx);
                cx.stop_propagation();
                return;
            }
            _ => return,
        };
        if let Some(id) = to.and_then(|i| self.row_ids.get(i)).copied() {
            self.focus_entry(id, window, cx);
        }
        cx.stop_propagation();
    }

    fn run_search(&mut self, cx: &mut Context<Self>) {
        let query = self.search.read(cx).value().trim().to_owned();
        if query.is_empty() {
            self.hits = None;
            cx.notify();
            return;
        }
        let project = self.project;
        let task = self.ws.read(cx).db.run(cx, move |store| {
            store.search(
                &SearchQuery {
                    text: query,
                    project: Some(project),
                    kinds: vec![SearchKind::Kb],
                    ..SearchQuery::default()
                },
                PageReq::first(PageReq::MAX_LIMIT),
            )
        });
        self._search = cx.spawn(async move |page, cx| {
            let hits = task.await;
            let _ = page.update(cx, |page, cx| {
                if let Ok(hits) = hits {
                    page.hits = Some(
                        hits.items
                            .into_iter()
                            .filter_map(|h| match h.record {
                                Record::Kb(id) => Some((id, h.snippet)),
                                _ => None,
                            })
                            .collect(),
                    );
                }
                cx.notify();
            });
        });
    }

    fn filter_button(
        &self,
        which: FilterMenu,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let (key, value, set) = match which {
            FilterMenu::Level => (
                Key::KbFilterLevel,
                match self.filters.level {
                    None => text(locale, Key::KbValueAll),
                    Some(Level::Project) => text(locale, Key::KbValueProject),
                    Some(Level::Epic) => text(locale, Key::KbValueEpics),
                    Some(Level::Topic) => text(locale, Key::KbValueTopics),
                },
                self.filters.level.is_some(),
            ),
            FilterMenu::Kind => (
                Key::KbFilterKind,
                match self.filters.kind {
                    None => text(locale, Key::KbValueAllKind),
                    Some(KbKind::Document) => text(locale, Key::KbValueDocuments),
                    Some(KbKind::Memory) => text(locale, Key::KbValueMemories),
                },
                self.filters.kind.is_some(),
            ),
            FilterMenu::Author => (
                Key::KbFilterAuthor,
                match self.filters.author {
                    None => text(locale, Key::KbValueAll),
                    Some(author) => when::author(locale, author),
                },
                self.filters.author.is_some(),
            ),
        };
        let label = tr(locale, key, &[("value", Arg::Text(&value))]);
        let page = cx.weak_entity();
        let button = ui::filter_dropdown(
            match which {
                FilterMenu::Level => "kb-filter-level",
                FilterMenu::Kind => "kb-filter-kind",
                FilterMenu::Author => "kb-filter-author",
            },
            label,
            set,
            text(locale, Key::FilterClear),
            move |_, cx| {
                let _ = page.update(cx, |page, cx| {
                    match which {
                        FilterMenu::Level => page.filters.level = None,
                        FilterMenu::Kind => page.filters.kind = None,
                        FilterMenu::Author => page.filters.author = None,
                    }
                    page.menu = None;
                    cx.notify();
                });
            },
            t,
        )
        .on_click(cx.listener(move |page, _, _, cx| {
            page.menu = if page.menu == Some(which) {
                None
            } else {
                Some(which)
            };
            cx.notify();
        }));
        let menu = (self.menu == Some(which)).then(|| {
            type Choice = (String, Box<dyn Fn(&mut Filters)>);
            let choices: Vec<Choice> = match which {
                FilterMenu::Level => vec![
                    (
                        text(locale, Key::KbValueAll),
                        Box::new(|f: &mut Filters| f.level = None),
                    ),
                    (
                        text(locale, Key::KbValueProject),
                        Box::new(|f: &mut Filters| f.level = Some(Level::Project)),
                    ),
                    (
                        text(locale, Key::KbValueEpics),
                        Box::new(|f: &mut Filters| f.level = Some(Level::Epic)),
                    ),
                    (
                        text(locale, Key::KbValueTopics),
                        Box::new(|f: &mut Filters| f.level = Some(Level::Topic)),
                    ),
                ],
                FilterMenu::Kind => vec![
                    (
                        text(locale, Key::KbValueAllKind),
                        Box::new(|f: &mut Filters| f.kind = None),
                    ),
                    (
                        text(locale, Key::KbValueDocuments),
                        Box::new(|f: &mut Filters| f.kind = Some(KbKind::Document)),
                    ),
                    (
                        text(locale, Key::KbValueMemories),
                        Box::new(|f: &mut Filters| f.kind = Some(KbKind::Memory)),
                    ),
                ],
                FilterMenu::Author => vec![
                    (
                        text(locale, Key::KbValueAll),
                        Box::new(|f: &mut Filters| f.author = None),
                    ),
                    (
                        when::human_name(locale),
                        Box::new(|f: &mut Filters| f.author = Some(Author::Human)),
                    ),
                    (
                        when::author(locale, Author::Claude),
                        Box::new(|f: &mut Filters| f.author = Some(Author::Claude)),
                    ),
                ],
            };
            let current = match which {
                FilterMenu::Level => match self.filters.level {
                    None => 0,
                    Some(Level::Project) => 1,
                    Some(Level::Epic) => 2,
                    Some(Level::Topic) => 3,
                },
                FilterMenu::Kind => match self.filters.kind {
                    None => 0,
                    Some(KbKind::Document) => 1,
                    Some(KbKind::Memory) => 2,
                },
                FilterMenu::Author => match self.filters.author {
                    None => 0,
                    Some(Author::Human) => 1,
                    Some(Author::Claude) => 2,
                },
            };
            let items = choices.into_iter().enumerate().map(|(i, (label, apply))| {
                let check = (i == current).then(|| menu::check(t));
                menu::item(("kb-filter-item", i), None, label, check, false, t).on_click(
                    cx.listener(move |page, _, _, cx| {
                        apply(&mut page.filters);
                        page.menu = None;
                        cx.notify();
                    }),
                )
            });
            self.menu_anchor.below_keyed(
                which as u64,
                menu::panel("kb-filter-menu", t)
                    .on_mouse_down_out(cx.listener(|page, _, _, cx| {
                        page.menu = None;
                        cx.notify();
                    }))
                    .children(items),
                menu::Align::Start,
                1,
            )
        });
        div()
            .relative()
            .child(button)
            .children(
                (self.menu == Some(which)).then(|| self.menu_anchor.measure_keyed(which as u64)),
            )
            .children(menu.flatten())
            .into_any_element()
    }
}

/// A row of the knowledge base's list, top to bottom.
#[derive(Clone)]
enum ListRow {
    /// The search's count, or a filter that found nothing.
    Line { text: String, small: bool },
    /// The space above an ungrouped list.
    Gap,
    /// A level's header: its name and how many entries it lists.
    Group(Owner, String, usize),
    /// An entry, its place among the entries, its excerpt when searching.
    Entry {
        at: usize,
        entry: Box<KbSummary>,
        excerpt: Option<String>,
    },
    /// "4 superseded or retired".
    Inactive(usize),
}

impl ListRow {
    fn is_entry(&self, id: KbId) -> bool {
        matches!(self, ListRow::Entry { entry, .. } if entry.id == id)
    }

    /// Whether `other` is the same row, its content aside: the list keeps
    /// what it measured.
    fn same_place(&self, other: &ListRow) -> bool {
        match (self, other) {
            (ListRow::Line { .. }, ListRow::Line { .. })
            | (ListRow::Gap, ListRow::Gap)
            | (ListRow::Inactive(_), ListRow::Inactive(_)) => true,
            (ListRow::Group(a, ..), ListRow::Group(b, ..)) => a == b,
            (ListRow::Entry { entry: a, .. }, ListRow::Entry { entry: b, .. }) => a.id == b.id,
            _ => false,
        }
    }
}

/// The item a list's reader shows (components-knowledge.md 5, List and
/// reader; the contacts' too): the focused row's; else the one it shows while it is still
/// listed, or `held` (its editor is open, or nothing is listed); else the
/// first row, or when its entry is gone (`known` false), the row that took
/// its place at `was`. An open editor is held even then: what is typed in
/// it never goes without a word.
pub(crate) fn reader_item<T: Copy + PartialEq>(
    listed: &[T],
    focused: Option<T>,
    selected: Option<T>,
    known: bool,
    held: bool,
    was: usize,
) -> Option<T> {
    if focused.is_some() {
        return focused;
    }
    let Some(id) = selected else {
        return listed.first().copied();
    };
    if held || known && (listed.is_empty() || listed.contains(&id)) {
        return Some(id);
    }
    let at = if known { 0 } else { was };
    listed.get(at).or(listed.last()).copied()
}

impl KnowledgePage {
    /// The reader, while the page is fitted: what the entry's commands act
    /// on (Move).
    pub fn reader(&self) -> Option<&Entity<DocPage>> {
        self.reader.as_ref().filter(|_| self.fitted)
    }

    /// The page is given the keyboard, the focus returned: the reader's
    /// open editor, else `group`, from which its row takes it once the list
    /// is there (the page opens with the first row focused). On a row with
    /// an editor open, keys would act on the list.
    pub fn take_keyboard(
        &mut self,
        group: FocusHandle,
        window: &Window,
        cx: &mut Context<Self>,
    ) -> FocusHandle {
        let reader = self.reader().map(|r| r.read(cx));
        if let Some(editor) = reader.and_then(|r| r.editor_focus(window, cx)) {
            return editor;
        }
        self.take_focus = Some(group.clone());
        cx.notify();
        group
    }

    /// The row of `id` takes the keyboard, scrolled into view.
    fn focus_entry(&self, id: KbId, window: &mut Window, cx: &mut Context<Self>) {
        let Some(at) = self.row_ids.iter().position(|x| *x == id) else {
            return;
        };
        if let Some(handle) = self.row_focus.get(at) {
            window.focus(handle, cx);
        }
        let row = self
            .rows
            .iter()
            .position(|r| matches!(r, ListRow::Entry { entry, .. } if entry.id == id));
        if let Some(row) = row.filter(|_| self.fitted) {
            ui::fitted::reveal_row(&self.list, row, at == 0);
        }
    }

    /// Show `id` in the reader, at its top: a new reader, so nothing of
    /// the previous entry stays.
    fn select(&mut self, id: KbId, cx: &mut Context<Self>) {
        let Some(entry) = self.summary_of(id).cloned() else {
            return;
        };
        self.selected = Some(id);
        let scroll = {
            let mut fit = self.fit.borrow_mut();
            fit.scroll_to_top("knowledge.reader");
            fit.scroll("knowledge.reader")
        };
        let ws = self.ws.clone();
        let reader = cx.new(|cx| DocPage::reader(ws, entry, scroll, cx));
        self._reader = vec![
            cx.observe(&reader, |_, _, cx| cx.notify()),
            cx.subscribe(&reader, |_, _, event: &PageEvent, cx| {
                // The page's project is this one already.
                if !matches!(event, PageEvent::Located(_)) {
                    cx.emit(event.clone());
                }
            }),
        ];
        self.reader = Some(reader);
        cx.notify();
    }

    /// Nothing to show: no reader. The keyboard, when it was in it (`left`),
    /// waits on the page for a row to come back.
    fn close_reader(&mut self, left: bool, window: &mut Window, cx: &mut Context<Self>) {
        self.selected = None;
        self.reader = None;
        if left {
            window.focus(&self.focus, cx);
            self.take_focus = Some(self.focus.clone());
        }
    }

    /// The entries listed under the search, the chip and the filters, with
    /// their excerpt when searching.
    fn listing(&self, cx: &App) -> Vec<(KbSummary, Option<String>)> {
        let query = self.search.read(cx).value().to_string();
        let searching = self.hits.is_some();
        let excerpt_of = |id: KbId| -> Option<String> {
            self.hits
                .as_ref()
                .and_then(|h| h.iter().find(|(x, _)| *x == id).map(|(_, s)| s.clone()))
        };
        // Under a chip: its rows, ungrouped, in its order; search and the
        // dropdowns still narrow them (an inactive entry is not in the
        // index, so it matches on its title and summary).
        let needle = query.trim().to_lowercase();
        let shown: Vec<(KbSummary, Option<String>)> = match self.chip {
            Some(_) => self
                .listed
                .iter()
                .filter_map(|id| self.summary_of(*id))
                .filter(|e| self.filters.keeps(e))
                .filter_map(|e| {
                    if !searching {
                        return Some((e.clone(), None));
                    }
                    match excerpt_of(e.id) {
                        Some(x) => Some((e.clone(), Some(x))),
                        None if e.state != acta_core::model::KbState::Live
                            && (e.title.to_lowercase().contains(&needle)
                                || e.summary.to_lowercase().contains(&needle)) =>
                        {
                            Some((e.clone(), None))
                        }
                        None => None,
                    }
                })
                .collect(),
            None => match &self.hits {
                Some(hits) => hits
                    .iter()
                    .filter_map(|(id, snippet)| {
                        self.entries
                            .iter()
                            .find(|e| e.id == *id)
                            .map(|e| (e.clone(), Some(snippet.clone())))
                    })
                    .filter(|(e, _)| self.filters.keeps(e))
                    .collect(),
                None => self
                    .entries
                    .iter()
                    .filter(|e| self.filters.keeps(e))
                    .map(|e| (e.clone(), None))
                    .collect(),
            },
        };
        shown
    }

    /// The line under the title: the project and what the page holds.
    fn scope_line(
        &self,
        shown: &[(KbSummary, Option<String>)],
        locale: Locale,
        cx: &App,
    ) -> String {
        let project_title = owner_name(self.ws.read(cx), Owner::Project(self.project));
        // The scope line counts what the page holds, or under a chip, what
        // it lists.
        let counted: Vec<&KbSummary> = match self.chip {
            Some(_) => shown.iter().map(|(e, _)| e).collect(),
            None => self.entries.iter().collect(),
        };
        let documents = counted
            .iter()
            .filter(|e| e.kind == KbKind::Document)
            .count();
        let memories = counted.len() - documents;
        // The counts once the load has answered (components.md 5, Page
        // states): the project's name alone before.
        if !self.load.answered() {
            project_title.clone()
        } else {
            tr(
                locale,
                Key::KbScope,
                &[
                    ("project", Arg::Text(&project_title)),
                    (
                        "documents",
                        Arg::Text(&tr(
                            locale,
                            Key::CountDocuments,
                            &[("n", Arg::Count(documents as u64))],
                        )),
                    ),
                    (
                        "memories",
                        Arg::Text(&tr(
                            locale,
                            Key::CountMemories,
                            &[("n", Arg::Count(memories as u64))],
                        )),
                    ),
                ],
            )
        }
    }

    /// The rows of the list (components-knowledge.md 5, Knowledge base
    /// page): grouped by level, or under a chip in its order.
    fn list_rows(
        &self,
        shown: Vec<(KbSummary, Option<String>)>,
        locale: Locale,
        cx: &App,
    ) -> Vec<ListRow> {
        let mut rows = Vec::new();
        let searching = self.hits.is_some();
        let unfiltered = !searching && self.chip.is_none() && self.filters.is_default();
        if unfiltered && self.entries.is_empty() {
            rows.push(ListRow::Line {
                text: text(locale, Key::KbEmpty),
                small: false,
            });
        } else if searching {
            let query = self.search.read(cx).value().to_string();
            let query = ("query", Arg::Text(query.trim()));
            let text = if shown.is_empty() {
                tr(locale, Key::KbNoResults, &[query])
            } else {
                tr(
                    locale,
                    Key::KbResults,
                    &[("n", Arg::Count(shown.len() as u64)), query],
                )
            };
            rows.push(ListRow::Line { text, small: true });
        } else if let Some(chip) = self.chip
            && self.listed_ready
            && shown.is_empty()
        {
            let empty = match chip {
                Chip::ToCheck => Key::KbToCheckEmpty,
                Chip::Inactive => Key::KbInactiveEmpty,
            };
            rows.push(ListRow::Line {
                text: text(locale, empty),
                small: false,
            });
        }
        type Group = (Option<Owner>, Vec<(KbSummary, Option<String>)>);
        let mut groups: Vec<Group> = Vec::new();
        if self.chip.is_some() {
            // Ungrouped, in the chip's order.
            groups.push((None, shown));
        } else {
            for item in shown {
                match groups.iter_mut().find(|(o, _)| *o == Some(item.0.owner)) {
                    Some((_, g)) => g.push(item),
                    None => groups.push((Some(item.0.owner), vec![item])),
                }
            }
            groups.sort_by_key(|(o, _)| match o.map(|o| o.level()) {
                Some(Level::Project) => 0,
                Some(Level::Epic) => 1,
                _ => 2,
            });
        }
        let mut at = 0;
        for (owner, entries) in groups {
            rows.push(match owner {
                Some(owner) => {
                    let name = owner_name(self.ws.read(cx), owner);
                    ListRow::Group(owner, level_label(locale, owner, &name), entries.len())
                }
                None => ListRow::Gap,
            });
            for (entry, excerpt) in entries {
                rows.push(ListRow::Entry {
                    at,
                    entry: Box::new(entry),
                    excerpt,
                });
                at += 1;
            }
        }
        // The list ends with the superseded and retired, one ghost row
        // that sets their chip (the pattern of the tree's "N closed").
        if self.chip.is_none() && !searching && !self.inactive.is_empty() {
            rows.push(ListRow::Inactive(self.inactive.len()));
        }
        rows
    }

    /// The rows drawn from now on. The keyboard stays on its entry when
    /// its row moved, and goes to the last row when its row is gone.
    fn set_rows(
        &mut self,
        rows: Vec<ListRow>,
        locale: Locale,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let ids: Vec<KbId> = rows
            .iter()
            .filter_map(|r| match r {
                ListRow::Entry { entry, .. } => Some(entry.id),
                _ => None,
            })
            .collect();
        while self.row_focus.len() < ids.len() {
            self.row_focus.push(cx.focus_handle());
        }
        let focused = self.row_focus.iter().position(|h| h.is_focused(window));
        if let Some(to) = focused.and_then(|at| ui::row_after(&self.row_ids, &ids, at)) {
            window.focus(&self.row_focus[to], cx);
        }
        self.row_ids = ids;
        let measured = format!(
            "{}|{:?}|{locale:?}",
            crate::zoom::factor(),
            type_scale::text_size()
        );
        let answers = format!(
            "{:?}|{:?}|{:?}",
            self.hits.as_ref().map(|_| self.search.read(cx).value()),
            self.chip,
            self.filters
        );
        let same = rows.len() == self.rows.len()
            && rows.iter().zip(&self.rows).all(|(a, b)| a.same_place(b));
        if !same || self.rows_key.0 != measured {
            // The rows are measured again where the list stands: a write
            // never scrolls it. A row holding the keyboard is drawn out of
            // view too, so its keys go on.
            let top = self.list.logical_scroll_top();
            self.list.reset(0);
            self.list.splice_focusable(
                0..0,
                rows.iter().map(|r| match r {
                    ListRow::Entry { at, .. } => self.row_focus.get(*at).cloned(),
                    _ => None,
                }),
            );
            let _ = self.list.clone().with_uniform_item_height(px(32.));
            self.list.scroll_to(top);
        }
        if self.rows_key.1 != answers {
            self.list.scroll_to(gpui::ListOffset::default());
        }
        self.rows_key = (measured, answers);
        let moved = self.follow.take_if(|id| {
            let place = |rows: &[ListRow]| rows.iter().position(|r| r.is_entry(*id));
            place(&rows) != place(&self.rows)
        });
        self.rows = rows;
        if let Some(row) = moved
            .filter(|_| self.reader.is_some())
            .and_then(|id| self.rows.iter().position(|r| r.is_entry(id)))
        {
            ui::fitted::reveal_row(&self.list, row, false);
        }
    }

    fn list_row(
        &self,
        row: usize,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        // Fitted, the first row starts 16 under the filters: the region's
        // 8 and 8 more.
        let top = |stacked: f32| px(if self.fitted && row == 0 { 8. } else { stacked });
        match self.rows.get(row).cloned() {
            None => div().into_any_element(),
            Some(ListRow::Line { text, small }) => if small {
                type_scale::SMALL
            } else {
                type_scale::UI
            }
            .el()
            .pt(top(24.))
            .text_color(t.text_tertiary)
            .child(text)
            .into_any_element(),
            Some(ListRow::Gap) => div()
                .h(px(if self.fitted { 8. } else { 16. }))
                .into_any_element(),
            Some(ListRow::Group(owner, label, count)) => {
                let route = owner_route(owner);
                div()
                    .pt(top(16.))
                    .child(
                        div()
                            .flex()
                            .flex_row()
                            .items_center()
                            .justify_between()
                            .h(px(28.))
                            .child(
                                type_scale::SMALL
                                    .el()
                                    .id(("kb-group-link", row))
                                    .text_color(t.text_tertiary)
                                    .cursor_pointer()
                                    .hover(|s| s.underline())
                                    .on_click(cx.listener(move |_, _, _, cx| {
                                        cx.emit(PageEvent::Open(route))
                                    }))
                                    .child(label),
                            )
                            .child(
                                type_scale::SMALL
                                    .el()
                                    .font_features(type_scale::tabular())
                                    .text_color(t.text_tertiary)
                                    .child(number(locale, count as u64)),
                            ),
                    )
                    .into_any_element()
            }
            Some(ListRow::Entry { at, entry, excerpt }) => {
                self.entry_row(at, &entry, excerpt.as_deref(), locale, t, cx)
            }
            Some(ListRow::Inactive(n)) => div()
                .pt(px(8.))
                .child(
                    ui::focusable(div().id("kb-inactive-row"), t, false)
                        .flex()
                        .items_center()
                        .h(px(28.))
                        .px(px(8.))
                        .mx(px(-8.))
                        .rounded(px(RADIUS_SM))
                        .cursor_pointer()
                        .hover({
                            let hover = t.fill_hover;
                            move |s| s.bg(hover)
                        })
                        .on_click(
                            cx.listener(|page, _, _, cx| page.set_chip(Some(Chip::Inactive), cx)),
                        )
                        .child(type_scale::SMALL.el().text_color(t.text_tertiary).child(tr(
                            locale,
                            Key::KbInactiveRow,
                            &[("n", Arg::Count(n as u64))],
                        ))),
                )
                .into_any_element(),
        }
    }

    /// An entry's row. Fitted, focus shows it in the reader and `Enter`
    /// opens it as a page; stacked, a document opens and a memory unfolds
    /// under its row.
    fn entry_row(
        &self,
        index: usize,
        entry: &KbSummary,
        excerpt: Option<&str>,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let id = entry.id;
        let kind = entry.kind;
        let live = entry.state == acta_core::model::KbState::Live;
        let unread = self.ws.read(cx).is_unread(Record::Kb(id));
        let reasons = if live {
            self.flags.reasons(id)
        } else {
            Vec::new()
        };
        let signal = Signal::of(unread, &reasons, locale);
        let rows = self.row_ids.len();
        let fitted = self.fitted;
        let row = kb_row(entry, excerpt, signal, !live, index, locale, t)
            .when(fitted && self.selected == Some(id), |r| {
                r.bg(t.fill_selected)
            })
            .when_some(self.row_focus.get(index), |r, handle| r.track_focus(handle))
            .on_key_down(
                cx.listener(move |page, event: &gpui::KeyDownEvent, window, cx| {
                    page.row_key(index, rows, event, window, cx)
                }),
            )
            .on_click(
                cx.listener(move |page, event: &gpui::ClickEvent, window, cx| {
                    if fitted {
                        if event.is_keyboard() {
                            cx.emit(PageEvent::Open(Route::Kb(id)));
                        } else {
                            page.focus_entry(id, window, cx);
                        }
                        return;
                    }
                    match kind {
                        KbKind::Document => cx.emit(PageEvent::Open(Route::Kb(id))),
                        KbKind::Memory => page.toggle_unfolded(id, window, cx),
                    }
                }),
            );
        let row = self.row_with_menu(row, id, locale, t, cx);
        let open = (!fitted && self.unfolded.id(cx) == Some(id))
            .then(|| self.unfolded.el(self.keep.as_ref().map(|k| k.scroll().clone())))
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
                    // Out of the text, the keys are the list's.
                    .on_key_down(
                        cx.listener(move |page, event: &gpui::KeyDownEvent, window, cx| {
                            if page.unfolded.editing(cx).is_none() {
                                page.row_key(index, rows, event, window, cx)
                            }
                        }),
                    )
                    .child(open),
            )
            .into_any_element()
    }

    /// The search, and under it the filters.
    fn toolbar(&self, locale: Locale, t: &Tokens, cx: &mut Context<Self>) -> gpui::Div {
        div()
            .flex()
            .flex_col()
            .child(
                div()
                    .flex()
                    .flex_row()
                    .items_center()
                    .gap(px(8.))
                    .h(px(28.))
                    .px(px(8.))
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
                    .child(icon(Icon::Search, 16., t.text_tertiary))
                    .child(
                        div().flex_1().child(
                            Input::new(&self.search)
                                .appearance(false)
                                .px(px(0.))
                                .text_size(px(type_scale::UI.size)),
                        ),
                    ),
            )
            .child(
                div()
                    .mt(px(12.))
                    .flex()
                    .flex_row()
                    // The chip wraps under the dropdowns in a narrow column.
                    .flex_wrap()
                    .items_center()
                    .gap(px(8.))
                    .child(self.filter_button(FilterMenu::Level, locale, t, cx))
                    .child(self.filter_button(FilterMenu::Kind, locale, t, cx))
                    .child(self.filter_button(FilterMenu::Author, locale, t, cx))
                    .children(self.chip.map(|chip| self.render_chip(chip, locale, t, cx)))
                    // One filter clears with its own `x`.
                    .when(
                        self.filters.count() + usize::from(self.chip.is_some()) >= 2,
                        |this| {
                            this.child(
                                ui::button(
                                    "kb-clear",
                                    text(locale, Key::CommonClear),
                                    Variant::Ghost,
                                    false,
                                    t,
                                )
                                .on_click(cx.listener(
                                    |page, _, _, cx| {
                                        page.filters = Filters::default();
                                        page.set_chip(None, cx);
                                    },
                                )),
                            )
                        },
                    ),
            )
    }

    /// The load's state while it has not answered.
    fn stand_in(&self, locale: Locale, t: &Tokens, cx: &mut Context<Self>) -> Option<gpui::Div> {
        page_state::stand_in(&self.load, "kb", locale, t, cx, |page: &mut Self, cx| {
            page.load.retry(cx);
            page.reload(cx);
        })
    }

    /// The list beside its reader (layout.md 4.2.2, 8.37); `None` when the
    /// page is stacked.
    fn render_fitted(
        &mut self,
        scope: String,
        locale: Locale,
        t: &Tokens,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        use ui::fitted::{Column, Item, REGION_SIDE, Region, Shape};
        if self.as_view {
            return None;
        }
        let widths = ui::fitted::columns(ui::page_grid::GridPage::Knowledge)?;
        self.fitted = true;
        let head = ui::fitted::list_head(text(locale, Key::TreeKnowledge), Some(scope), t);
        // An open editor outlives a failed reload and the last entry.
        let editing = self.reader.as_ref().is_some_and(|r| r.read(cx).editing());
        if let Some(state) = self.stand_in(locale, t, cx).filter(|_| !editing) {
            return Some(ui::fitted::whole(head, state));
        }
        // The reader about to go may hold the keyboard (Delete clicked in it,
        // Cancel on an entry deleted under its editor), or a row when none is
        // left.
        let left = self
            .reader
            .as_ref()
            .is_some_and(|r| r.read(cx).focus.contains_focused(window, cx))
            || self.row_ids.is_empty() && self.row_focus.iter().any(|h| h.is_focused(window));
        let unfiltered = self.hits.is_none() && self.chip.is_none() && self.filters.is_default();
        if unfiltered && self.entries.is_empty() && !editing {
            // Nothing to search or read: the empty state stands alone.
            self.close_reader(left, window, cx);
            let rows = (0..self.rows.len()).map(|row| self.list_row(row, locale, t, cx));
            let body = div().flex().flex_col().children(rows.collect::<Vec<_>>());
            return Some(ui::fitted::whole(head, body));
        }

        // The Overview's figure was opened, or the page was given the
        // keyboard: a row takes it once the list is there.
        let taken = self
            .take_focus
            .take_if(|_| !self.row_ids.is_empty())
            .is_some_and(|h| h.is_focused(window));
        if taken {
            let shown = self.selected.filter(|id| self.row_ids.contains(id));
            if let Some(id) = shown.or(self.row_ids.first().copied()) {
                self.focus_entry(id, window, cx);
            }
        }
        let mut focused = self
            .row_focus
            .iter()
            .position(|h| h.is_focused(window))
            .and_then(|i| self.row_ids.get(i).copied());
        let next = reader_item(
            &self.row_ids,
            focused,
            self.selected,
            self.selected
                .is_some_and(|id| self.summary_of(id).is_some()),
            editing,
            self.selected_at,
        );
        match next {
            Some(id) if self.selected != Some(id) => {
                self.select(id, cx);
                if left {
                    self.focus_entry(id, window, cx);
                    focused = Some(id);
                }
            }
            Some(_) => {}
            None => self.close_reader(left, window, cx),
        }
        // Shown before its row had the keyboard, or written since: seen now.
        if let Some(id) = focused.filter(|id| self.selected == Some(*id))
            && self.ws.read(cx).is_unread(Record::Kb(id))
        {
            self.ws
                .update(cx, |ws, cx| ws.mark_seen(Record::Kb(id), cx));
        }
        if let Some(at) = self
            .selected
            .and_then(|id| self.row_ids.iter().position(|x| *x == id))
        {
            self.selected_at = at;
        }

        let p: f32 = widths.iter().sum();
        let a = if self.reader.is_some() { widths[0] } else { p };
        let toolbar = {
            let _scope = ui::column_scope(a - 2. * REGION_SIDE, REGION_SIDE);
            self.toolbar(locale, t, cx).into_any_element()
        };
        let list = ui::fitted::lazy_list(
            &self.list,
            cx.processor(|page, row: usize, _, cx| {
                let t = cx.global::<Tokens>().clone();
                page.list_row(row, settings::locale(cx), &t, cx)
            }),
        );
        let mut columns = vec![Column {
            width: a,
            items: vec![Item::Region(Region {
                key: "knowledge.list",
                header: Some(toolbar),
                body: Some(list),
                shape: Shape::FLEX.lazy(),
            })],
        }];
        let mut bar = None;
        if let Some(reader) = self.reader.clone() {
            columns.push(Column {
                width: widths[1],
                items: vec![Item::Region(Region {
                    key: "knowledge.reader",
                    header: None,
                    body: Some(reader.clone().into_any_element()),
                    shape: Shape::FLEX,
                })],
            });
            bar = reader.update(cx, |reader, cx| reader.docked_bar(locale, t, cx));
        }
        let page = ui::fitted::page(&self.fit, cx.entity_id(), "", head, columns, bar, t);
        self.fitted = page.is_some();
        page
    }
}

impl Render for KnowledgePage {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let t = cx.global::<Tokens>().clone();
        let locale = settings::locale(cx);
        let shown = self.listing(cx);
        let scope = self.scope_line(&shown, locale, cx);
        if self.load.answered() {
            let rows = self.list_rows(shown, locale, cx);
            self.set_rows(rows, locale, window, cx);
        }
        // The Overview's figure was opened: the first row takes the focus
        // once the chip's list has arrived.
        if self.focus_first_row
            && self.listed_ready
            && let Some(first) = self.row_focus.first().filter(|_| !self.row_ids.is_empty())
        {
            self.focus_first_row = false;
            window.focus(first, cx);
        }
        self.fitted = false;
        if let Some(page) = self.render_fitted(scope.clone(), locale, &t, window, cx) {
            self.restore_kept(window, cx);
            return div()
                .size_full()
                .track_focus(&self.focus)
                .child(page)
                .into_any_element();
        }

        let mut column = if self.as_view {
            ui::view_column()
        } else {
            ui::column()
                .child(
                    type_scale::TITLE
                        .el()
                        .text_color(t.text_primary)
                        .child(text(locale, Key::TreeKnowledge)),
                )
                .child(
                    type_scale::SMALL
                        .el()
                        .mt(px(8.))
                        .text_color(t.text_tertiary)
                        .child(scope),
                )
        }
        .child(
            div()
                .mt(px(if self.as_view { 0. } else { 24. }))
                .child(self.toolbar(locale, &t, cx)),
        );
        match self.stand_in(locale, &t, cx) {
            Some(state) => column = column.child(state.mt(px(24.))),
            None => {
                for row in 0..self.rows.len() {
                    column = column.child(self.list_row(row, locale, &t, cx));
                }
            }
        }
        if self.as_view {
            return ui::view_scroll("knowledge-view")
                .child(column)
                .into_any_element();
        }
        self.restore_kept(window, cx);
        ui::page_scroll("knowledge-page")
            .when_some(
                self.keep.as_ref().map(|k| k.scroll().clone()),
                |el, scroll| {
                    el.track_scroll(&scroll)
                        .on_scroll(cx.listener(|page, _, _, cx| {
                            if let Some(keep) = page.keep.as_mut() {
                                keep.scrolled(cx);
                            }
                        }))
                },
            )
            .child(column)
            .into_any_element()
    }
}

impl Unfolds for KnowledgePage {
    fn unfolded(&self) -> &Unfolded {
        &self.unfolded
    }

    fn unfolded_mut(&mut self) -> &mut Unfolded {
        &mut self.unfolded
    }

    fn workspace(&self) -> &Entity<Workspace> {
        &self.ws
    }

    fn listed(&self, id: KbId) -> Option<KbSummary> {
        let drawn = self.row_ids.contains(&id);
        self.summary_of(id).filter(|_| drawn).cloned()
    }

    fn focus_row(&mut self, id: KbId, window: &mut Window, cx: &mut Context<Self>) {
        self.focus_entry(id, window, cx);
    }

    fn read_again(&mut self, cx: &mut Context<Self>) {
        self.reload(cx);
    }

    /// Beside its reader, an entry of either kind is edited in it.
    fn edit_here(&mut self, id: KbId, window: &mut Window, cx: &mut Context<Self>) -> bool {
        let Some(entry) = self.listed(id) else {
            return false;
        };
        if self.fitted {
            self.focus_entry(id, window, cx);
            if self.selected != Some(id) {
                self.select(id, cx);
            }
            if let Some(reader) = &self.reader {
                reader.update(cx, |reader, cx| reader.edit_when_loaded(cx));
            }
            return true;
        }
        if entry.kind == KbKind::Document {
            return false;
        }
        self.edit_in_place(entry, window, cx);
        true
    }
}

impl RowActs for KnowledgePage {
    fn row_menu(&self) -> &RowMenu {
        &self.row_menu
    }

    fn row_menu_mut(&mut self) -> &mut RowMenu {
        &mut self.row_menu
    }

    fn facts(&self, id: KbId) -> Option<crate::commands::FocusedKb> {
        Some(focused_kb(self.summary_of(id)?, &self.flags.reasons(id)))
    }

    fn verify_entry(&mut self, id: KbId, cx: &mut Context<Self>) {
        self.verify_row(id, cx);
    }

    fn convert(&mut self, id: KbId, to: KbKind, cx: &mut Context<Self>) {
        self.set_kind(id, to, cx);
    }
}

// ---- document reading view, editor and history ----

/// The Kind menu's items.
const KINDS: [KbKind; 2] = [KbKind::Document, KbKind::Memory];

/// What the document page is showing.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Mode {
    Read,
    Edit,
    History,
}

pub struct DocPage {
    ws: Entity<Workspace>,
    pub id: Option<KbId>,
    entry: Option<KbEntry>,
    mode: Mode,
    title: Option<Entity<InputState>>,
    summary: Option<Entity<InputState>>,
    body: Option<Entity<MdEditor>>,
    history: Vec<KbRevisionSummary>,
    /// The selected revision, with its text and the text before it.
    selected: Option<(i64, String, String)>,
    show_changes: bool,
    /// The project of the entry (for its undo stack), once known.
    project: Option<acta_core::model::ProjectId>,
    saving: bool,
    /// Someone else's revision that a save ran into, and whether it is
    /// shown beside the editor.
    conflict: Option<KbEntry>,
    show_theirs: bool,
    /// The revision the open editor's text was typed over: what Save
    /// expects, whatever was loaded or written since.
    edit_base: Option<i64>,
    /// The entry went to the trash while it was open.
    gone: bool,
    /// The page is the reader of the knowledge base's list: what the list
    /// knows of the entry, shown until it has loaded. No scroll, tab or
    /// place kept of its own.
    reader: Option<KbSummary>,
    /// The reader is a memory unfolded under its row (unfolded.rs), and
    /// whether its body is longer than what shows of it.
    inline: bool,
    clamped: Rc<Cell<bool>>,
    /// The Kind property's menu, the highlighted item.
    kind_menu: Option<usize>,
    kind_anchor: menu::AnchorBounds,
    /// The `ellipsis` menu of the reading view is open.
    doc_menu: bool,
    doc_menu_anchor: menu::AnchorBounds,
    /// The page's scroll, and where each heading of the body was laid out
    /// (by its index in the outline), for "Go to heading".
    scroll: gpui::ScrollHandle,
    headings: std::rc::Rc<std::cell::RefCell<Vec<Option<gpui::Bounds<gpui::Pixels>>>>>,
    /// Fitted (layout.md 4.2.2): the body scrolls with `scroll`.
    fit: Rc<RefCell<FitState>>,
    /// The scroll the headings were laid out at, and the one last drawn.
    laid_at: Rc<Cell<gpui::Point<gpui::Pixels>>>,
    drawn_at: gpui::Point<gpui::Pixels>,
    /// The Contents rows' focus, and the heading picked there with the
    /// scroll it led to: it stays selected until the body scrolls away.
    contents_focus: Vec<FocusHandle>,
    picked: Option<(usize, gpui::Pixels)>,
    /// The heading to show once the reading body is laid out.
    pending_heading: Option<usize>,
    /// Whether the last frame drew the fitted page, and where its text was
    /// being read when a revision took its place.
    fitted: bool,
    read_at: Option<gpui::Point<gpui::Pixels>>,
    /// The reading view's focus: where the keyboard goes when the editor
    /// closes, so `Mod+Z` reaches the window (interaction.md 6.4).
    focus: FocusHandle,
    /// Memory quality (ADR 0015): the entry's flags, sources, provenance
    /// and presence, and git's flags and default branches read later.
    quality: Option<crate::kbq_ui::EntryQuality>,
    flags: crate::kbq_model::FlagSet,
    defaults: Vec<String>,
    /// A source whose id or path was just copied ("Copied" for 1.5 s).
    copied: Option<usize>,
    /// Open the editor once the entry is loaded (a merge's survivor).
    pending_edit: bool,
    /// Show the history once the entry is loaded (`H` on a row).
    pending_history: bool,
    /// Scroll and focus across launches (interaction.md 6.6), and the
    /// editor's kept draft: read once, opened at the next frame.
    keep: Option<crate::page_keep::Keep>,
    doc_draft_read: bool,
    pending_doc_draft: Option<crate::resume::DocDraft>,
    loading: bool,
    load: PageLoad,
    seen_revision: u64,
    _load: Task<()>,
    _gone: Task<()>,
    _git: Task<()>,
    _copied: Task<()>,
    _subs: Vec<Subscription>,
}

impl EventEmitter<PageEvent> for DocPage {}

impl Focusable for DocPage {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

impl DocPage {
    #[cfg(windows)]
    /// The ellipsis menu is open (the chat's web view hides under it).
    pub fn menu_open(&self) -> bool {
        self.doc_menu
    }

    /// The editor is open.
    pub fn editing(&self) -> bool {
        self.mode == Mode::Edit
    }

    /// The entry's owner and title, once loaded (the breadcrumb, and the
    /// tree row it selects).
    /// Document or memory, once the entry has loaded.
    pub fn kind(&self) -> Option<KbKind> {
        self.entry.as_ref().map(|entry| entry.kind)
    }

    pub fn located(&self) -> Option<(Owner, Option<String>)> {
        self.entry
            .as_ref()
            .map(|entry| (entry.owner, Some(entry.title.clone())))
    }

    pub fn open(ws: Entity<Workspace>, id: KbId, cx: &mut Context<Self>) -> Self {
        let mut page = Self::blank(ws, Some(id), cx);
        page.reload(cx);
        page
    }

    /// The reader of the knowledge base's list (components-knowledge.md 5,
    /// List and reader): `entry` read and edited in the region `scroll`
    /// scrolls.
    fn reader(
        ws: Entity<Workspace>,
        entry: KbSummary,
        scroll: gpui::ScrollHandle,
        cx: &mut Context<Self>,
    ) -> Self {
        let mut page = Self::blank(ws, Some(entry.id), cx);
        page.scroll = scroll;
        page.keep = None;
        page.reader = Some(entry);
        page.reload(cx);
        page
    }

    fn blank(ws: Entity<Workspace>, id: Option<KbId>, cx: &mut Context<Self>) -> Self {
        let scroll = gpui::ScrollHandle::new();
        let sub = cx.observe(&ws, |page, ws, cx| {
            let revision = ws.read(cx).revision;
            if revision != page.seen_revision {
                page.seen_revision = revision;
                // Never under an open editor (interaction.md 6.5 rule 4).
                if page.mode != Mode::Edit {
                    page.reload(cx);
                } else {
                    page.check_gone(cx);
                }
            }
        });
        // The next page of the entry owns the draft this one leaves.
        let writer = cx.entity_id().as_u64();
        let release = cx.on_release(move |page, _| {
            if let Some(key) = page.doc_draft_key() {
                crate::drafts::release(&key, writer);
            }
        });
        Self {
            ws,
            id,
            entry: None,
            mode: Mode::Read,
            title: None,
            summary: None,
            body: None,
            history: Vec::new(),
            selected: None,
            show_changes: false,
            project: None,
            saving: false,
            conflict: None,
            reader: None,
            inline: false,
            clamped: Default::default(),
            kind_menu: None,
            kind_anchor: Default::default(),
            doc_menu: false,
            doc_menu_anchor: Default::default(),
            scroll: scroll.clone(),
            headings: Default::default(),
            fit: Default::default(),
            laid_at: Default::default(),
            drawn_at: Default::default(),
            contents_focus: Vec::new(),
            picked: None,
            pending_heading: None,
            fitted: false,
            read_at: None,
            focus: cx.focus_handle(),
            show_theirs: false,
            edit_base: None,
            gone: false,
            quality: None,
            flags: Default::default(),
            defaults: Vec::new(),
            copied: None,
            pending_edit: false,
            pending_history: false,
            keep: id.map(|id| {
                crate::page_keep::Keep::with_scroll(crate::route::Route::Kb(id).key(), scroll, cx)
            }),
            doc_draft_read: false,
            pending_doc_draft: None,
            loading: false,
            load: PageLoad::new(),
            seen_revision: 0,
            _load: Task::ready(()),
            _gone: Task::ready(()),
            _git: Task::ready(()),
            _copied: Task::ready(()),
            _subs: vec![sub, release],
        }
    }

    /// Whether the entry under the open editor is still there: nothing else
    /// of it is loaded then.
    fn check_gone(&mut self, cx: &mut Context<Self>) {
        let Some(id) = self.id else { return };
        let task = self
            .ws
            .read(cx)
            .db
            .run(cx, move |store| store.kb_entry(id).map(|_| ()));
        self._gone = cx.spawn(async move |page, cx| {
            let gone = match task.await {
                Ok(()) => false,
                Err(acta_core::Error::NotFound(_)) => true,
                Err(_) => return,
            };
            let _ = page.update(cx, |page, cx| {
                if page.gone != gone {
                    page.gone = gone;
                    cx.notify();
                }
            });
        });
    }

    /// Put the entry back from the trash (the deleted notice's Restore).
    /// The keyboard goes back to the editor: the notice goes with its button.
    fn restore_entry(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(id) = self.id else { return };
        let editor = self.editor_focus(window, cx);
        window.focus(&editor.unwrap_or(self.focus.clone()), cx);
        let project = self.project;
        self.ws.update(cx, |ws, cx| {
            ws.restore(Record::Kb(id), project, None, cx).detach()
        });
    }

    fn reload(&mut self, cx: &mut Context<Self>) {
        let Some(id) = self.id else { return };
        let task = crate::kbq_ui::load_entry(&self.ws.read(cx).db, id, cx);
        self.loading = true;
        self.load.begin(cx);
        self._load = cx.spawn(async move |page, cx| {
            let loaded = task.await;
            let _ = page.update(cx, |page, cx| {
                page.loading = false;
                let loaded = match loaded {
                    // Gone: what was read stays, under the deleted notice.
                    Err(acta_core::Error::NotFound(_)) => {
                        page.load.answer("document", Ok(()));
                        page.gone = true;
                        None
                    }
                    loaded => page.load.answer("document", loaded),
                };
                if let Some(q) = loaded {
                    page.gone = false;
                    page.read_doc_draft(cx);
                    cx.emit(PageEvent::Located(q.entry.project));
                    page.project = Some(q.entry.project);
                    page.entry = Some(q.entry.clone());
                    page.history = q.history.clone();
                    page.flags.set_store(q.store_flags.clone());
                    let (facts, dirs) = (q.facts.clone(), q.dirs.clone());
                    page.quality = Some(q);
                    let task =
                        crate::kbq_ui::read_git(&page.ws, facts.into_iter().collect(), dirs, cx);
                    page._git = cx.spawn(async move |page, cx| {
                        let (flags, defaults) = task.await;
                        let _ = page.update(cx, |page, cx| {
                            page.flags.set_git(flags);
                            page.defaults = defaults;
                            cx.notify();
                        });
                    });
                }
                cx.notify();
            });
        });
    }

    /// The entry's reasons to check (none once superseded or retired).
    fn reasons(&self) -> Vec<crate::kbq_model::Reason> {
        match (&self.entry, self.id) {
            (Some(e), Some(id)) if e.state == acta_core::model::KbState::Live => {
                self.flags.reasons(id)
            }
            _ => Vec::new(),
        }
    }

    /// The open entry, for the palette (interaction.md 6.1).
    pub fn kb_context(&self) -> Option<crate::commands::FocusedKb> {
        let e = self.entry.as_ref()?;
        if self.mode == Mode::Edit {
            return None;
        }
        Some(focused_kb(&summary_of_entry(e), &self.reasons()))
    }

    /// "Mark as still true" (`V`): the reasons it clears go at once.
    pub fn verify(&mut self, cx: &mut Context<Self>) {
        let (Some(id), Some(e)) = (self.id, &self.entry) else {
            return;
        };
        if e.state != acta_core::model::KbState::Live || self.mode == Mode::Edit {
            return;
        }
        let owner = e.owner;
        self.flags.mark_verified(id);
        crate::kbq_ui::verify(&self.ws, id, Some(owner), cx);
        cx.notify();
    }

    #[cfg(debug_assertions)]
    /// Captures: `Esc` in the editor.
    pub fn dev_cancel(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.cancel(window, cx);
    }

    #[cfg(debug_assertions)]
    /// Captures: the history, its newest revision selected.
    pub fn dev_history(&mut self, cx: &mut Context<Self>) {
        self.open_history();
        if let Some(rev) = self.history.first().map(|h| h.rev) {
            self.select_revision(rev, cx);
        }
        cx.notify();
    }

    #[cfg(debug_assertions)]
    /// Captures: the duplicate notice's merge, as a click would run it.
    pub fn dev_merge(&mut self, cx: &mut Context<Self>) {
        let (Some(id), Some(e)) = (self.id, &self.entry) else {
            return;
        };
        let Some(other) = self.reasons().iter().find_map(|r| match r {
            crate::kbq_model::Reason::Duplicate(o) => Some(*o),
            _ => None,
        }) else {
            return;
        };
        let (survivor, merged) = crate::kbq_model::merge_direction(id, other);
        let task = crate::kbq_ui::merge(&self.ws, survivor, merged, Some(e.owner), cx);
        cx.spawn(async move |page, cx| {
            if task.await.is_ok() {
                let _ = page.update(cx, |_, cx| cx.emit(PageEvent::EditKb(survivor)));
            }
        })
        .detach();
    }

    /// Open the editor once the entry is (re)loaded: a merge's survivor,
    /// so the person can tidy the joined text.
    pub fn edit_when_loaded(&mut self, cx: &mut Context<Self>) {
        self.pending_edit = true;
        self.reload(cx);
        cx.notify();
    }

    // ---- resume (interaction.md 6.6) ----

    /// What Resume keeps of this page: its route key, and the editor when
    /// it has the keyboard.
    pub fn kept_state(&self, window: &Window, cx: &App) -> Option<(String, Option<String>)> {
        let keep = self.keep.as_ref()?;
        let in_editor = self
            .body
            .as_ref()
            .is_some_and(|b| b.read(cx).focus_handle(cx).contains_focused(window, cx))
            || self
                .title
                .as_ref()
                .is_some_and(|t| t.read(cx).focus_handle(cx).contains_focused(window, cx))
            || self
                .summary
                .as_ref()
                .is_some_and(|s| s.read(cx).focus_handle(cx).contains_focused(window, cx));
        let focus = in_editor.then(|| crate::resume::FOCUS_EDITOR.to_owned());
        Some((keep.route().to_owned(), focus))
    }

    fn doc_draft_key(&self) -> Option<String> {
        Some(crate::resume::draft_key_of(
            &self.id?.to_string(),
            crate::resume::DraftField::Doc,
        ))
    }

    /// What the open editor holds, over the revision it started from.
    fn typed_doc(&self, cx: &App) -> crate::resume::DocDraft {
        let read = |s: &Option<Entity<InputState>>| {
            s.as_ref()
                .map(|s| s.read(cx).value().to_string())
                .unwrap_or_default()
        };
        let (title, summary) = (read(&self.title), read(&self.summary));
        let body = self
            .body
            .as_ref()
            .map(|b| b.read(cx).value().to_string())
            .unwrap_or_default();
        crate::resume::DocDraft {
            title,
            summary,
            body,
            base: self.edit_base,
        }
    }

    /// The editor changed: its three fields are kept 400 ms after the last
    /// change, when they differ from the entry.
    fn write_doc_draft(&self, cx: &mut Context<Self>) {
        let (Some(key), Some(entry)) = (self.doc_draft_key(), &self.entry) else {
            return;
        };
        let draft = self.typed_doc(cx);
        let value = (!same_text(&draft, entry)).then(|| crate::resume::encode_doc(&draft));
        let db = self.ws.read(cx).db.clone();
        crate::drafts::changed(&db, key, cx.entity_id().as_u64(), value, cx);
    }

    /// The draft goes, unless the entry's editor in another group typed it.
    fn discard_doc_draft(&self, cx: &mut Context<Self>) {
        let Some(key) = self.doc_draft_key() else {
            return;
        };
        let db = self.ws.read(cx).db.clone();
        crate::drafts::discard(&db, key, cx.entity_id().as_u64(), cx);
    }

    /// Once the entry is loaded: a kept draft reopens the editor with it,
    /// and the kept scroll and focus come back. One that says what the entry
    /// says is dropped.
    fn read_doc_draft(&mut self, cx: &mut Context<Self>) {
        if std::mem::replace(&mut self.doc_draft_read, true) {
            return;
        }
        let (Some(id), Some(key)) = (self.id, self.doc_draft_key()) else {
            return;
        };
        let task = self.ws.read(cx).db.run(cx, move |store| {
            let raw = store.local_value(&key)?;
            let draft = raw.and_then(|raw| crate::resume::decode_doc(&raw));
            if let Some(draft) = &draft
                && same_text(draft, &store.kb_entry(id)?)
            {
                store.set_local_value(&key, None)?;
                return Ok(None);
            }
            Ok(draft)
        });
        cx.spawn(async move |page, cx| {
            let Ok(Some(draft)) = task.await else { return };
            let _ = page.update(cx, |page, cx| {
                if page.mode != Mode::Edit {
                    if let Some(key) = page.doc_draft_key() {
                        crate::drafts::reopened(&key, cx.entity_id().as_u64());
                    }
                    page.pending_doc_draft = Some(draft);
                    cx.notify();
                }
            });
        })
        .detach();
    }

    /// The open editor shows `draft`, over the revision it was typed on.
    fn show_doc_draft(
        &mut self,
        draft: crate::resume::DocDraft,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if draft.base.is_some() {
            self.edit_base = draft.base;
        }
        for (state, value) in [(&self.title, draft.title), (&self.summary, draft.summary)] {
            if let Some(state) = state {
                state.update(cx, |s, cx| s.set_value(value, window, cx));
            }
        }
        if let Some(b) = &self.body {
            b.update(cx, |s, cx| s.show_text(draft.body, cx));
        }
    }

    /// In render: the kept draft's editor, then the kept scroll and focus.
    fn restore_kept(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(draft) = self.pending_doc_draft.take() {
            self.open_editor(window, cx);
            self.show_doc_draft(draft, window, cx);
            // A reader opens under the list or the search, which keep the
            // keyboard.
            if self.reader.is_none() {
                window.focus(&self.focus, cx);
            }
        }
        if self.entry.is_none() || !self.doc_draft_read {
            return;
        }
        let Some(kept) = self.keep.as_mut().and_then(crate::page_keep::Keep::take) else {
            return;
        };
        cx.on_next_frame(window, move |page, window, cx| {
            if let Some(keep) = &page.keep {
                keep.apply_scroll(&kept);
            }
            if kept.focus.as_deref() == Some(crate::resume::FOCUS_EDITOR)
                && page.focus.contains_focused(window, cx)
                && let Some(b) = page.body.clone()
            {
                b.update(cx, |s, cx| s.focus(window, cx));
            }
        });
    }

    /// The editor on the loaded entry (components-records.md 5, Who writes
    /// what: only existing text is edited; no blank document or memory).
    pub fn start_edit(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        // Already open (a fitted page keeps its properties beside it).
        if self.mode == Mode::Edit {
            return;
        }
        self.open_editor(window, cx);
        if let Some(body) = self.body.clone() {
            body.update(cx, |s, cx| s.focus(window, cx));
        }
        self.take_draft_left(window, cx);
    }

    /// The editor just opened on the loaded entry: a draft left for it since
    /// the load (by the entry open elsewhere) takes its place, unless something
    /// was typed meanwhile. It stays the draft of the editor that typed it.
    fn take_draft_left(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let (Some(key), Some(opened)) = (self.doc_draft_key(), self.body.clone()) else {
            return;
        };
        let task = self
            .ws
            .read(cx)
            .db
            .run(cx, move |store| store.local_value(&key));
        cx.spawn_in(window, async move |page, cx| {
            let Ok(Some(raw)) = task.await else { return };
            let Some(draft) = crate::resume::decode_doc(&raw) else {
                return;
            };
            let _ = page.update_in(cx, |page, window, cx| {
                let untouched = page.body.as_ref() == Some(&opened)
                    && page.entry.as_ref().is_some_and(|entry| {
                        same_text(&page.typed_doc(cx), entry) && !same_text(&draft, entry)
                    });
                if !untouched {
                    return;
                }
                if let Some(key) = page.doc_draft_key() {
                    crate::drafts::reopened(&key, cx.entity_id().as_u64());
                }
                page.show_doc_draft(draft, window, cx);
                cx.notify();
            });
        })
        .detach();
    }

    /// The field of the open editor that has the keyboard, else its body.
    pub fn editor_focus(&self, window: &Window, cx: &App) -> Option<FocusHandle> {
        let fields = [&self.title, &self.summary];
        let body = self.body.as_ref()?.read(cx).focus_handle(cx);
        let field = fields
            .into_iter()
            .flatten()
            .map(|f| f.read(cx).focus_handle(cx))
            .find(|h| h.contains_focused(window, cx));
        Some(field.unwrap_or(body))
    }

    /// The editor, the keyboard staying where it is.
    fn open_editor(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let locale = settings::locale(cx);
        if self.mode == Mode::Edit {
            return;
        }
        self.leave_history();
        let Some(entry) = &self.entry else { return };
        self.edit_base = Some(entry.rev);
        let (title, summary, body) = (
            entry.title.clone(),
            entry.summary.clone(),
            entry.body.clone(),
        );
        let summary_placeholder = match entry.kind {
            KbKind::Memory => Key::KbSummaryMemory,
            KbKind::Document => Key::KbSummaryDocument,
        };
        let title_state = cx.new(|cx| InputState::new(window, cx).default_value(title));
        let summary_state = cx.new(|cx| {
            InputState::new(window, cx)
                .placeholder(text(locale, summary_placeholder))
                .default_value(summary)
        });
        let body_state = cx.new(|cx| self.body_editor(body, window, cx));
        crate::editors::track_md(&body_state, crate::editors::Class::Correction);
        let ws = self.ws.clone();
        body_state.update(cx, |e, _| e.set_workspace(&ws));
        crate::voice::attach(&body_state, window, cx);
        for state in [&title_state, &summary_state] {
            self._subs.push(cx.subscribe_in(
                state,
                window,
                |page, _, event: &InputEvent, window, cx| match event {
                    InputEvent::PressEnter {
                        secondary: true, ..
                    } => page.save(window, cx),
                    InputEvent::Change => {
                        page.write_doc_draft(cx);
                        cx.notify()
                    }
                    InputEvent::Focus => page.claim_doc_draft(cx),
                    _ => {}
                },
            ));
        }
        self._subs.push(cx.subscribe_in(
            &body_state,
            window,
            |page, _, event: &InputEvent, window, cx| match event {
                InputEvent::PressEnter {
                    secondary: true, ..
                } => page.save(window, cx),
                InputEvent::Change => page.write_doc_draft(cx),
                InputEvent::Focus => page.claim_doc_draft(cx),
                _ => {}
            },
        ));
        self.title = Some(title_state);
        self.summary = Some(summary_state);
        self.body = Some(body_state);
        self.mode = Mode::Edit;
        cx.notify();
    }

    fn can_save(&self, cx: &Context<Self>) -> bool {
        !self.gone && self.save_blocked(cx).is_none()
    }

    /// Why Save is disabled, as its hint.
    fn save_blocked(&self, cx: &Context<Self>) -> Option<Key> {
        let value = |s: &Option<Entity<InputState>>| {
            s.as_ref()
                .map(|s| s.read(cx).value().to_string())
                .unwrap_or_default()
        };
        save_blocked(&value(&self.title), &value(&self.summary))
    }

    fn claim_doc_draft(&self, cx: &mut Context<Self>) {
        if let Some(key) = self.doc_draft_key() {
            crate::drafts::claim(&key, cx.entity_id().as_u64());
        }
    }

    fn cancel(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.mode == Mode::Edit {
            self.discard_doc_draft(cx);
        }
        self.mode = Mode::Read;
        self.title = None;
        self.summary = None;
        self.body = None;
        // The next edit starts over, not from this one's conflict.
        self.conflict = None;
        self.show_theirs = false;
        // Changes made while the editor was open (an undo, Claude Code)
        // were not loaded under it (interaction.md 6.5 rule 4).
        self.reload(cx);
        window.focus(&self.focus, cx);
        cx.notify();
    }

    /// Save the editor. It stays open with the typed text until the write
    /// succeeds. A revision written meanwhile by someone else (Claude Code)
    /// stops the save and shows the conflict notice (interaction.md 6.5
    /// rule 4): the human's text stays in the editor, theirs can be shown,
    /// and saving again ("Keep mine") writes over it as a new revision, so
    /// both stay in the history.
    fn save(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if !self.can_save(cx) || self.saving {
            return;
        }
        let read = |s: &Option<Entity<InputState>>, cx: &Context<Self>| {
            s.as_ref()
                .map(|s| s.read(cx).value().trim().to_owned())
                .unwrap_or_default()
        };
        let title = read(&self.title, cx);
        let summary = read(&self.summary, cx);
        let body = self
            .body
            .as_ref()
            .map(|b| b.read(cx).value().to_string())
            .unwrap_or_default();
        self.saving = true;
        cx.notify();
        let project = self.project;
        if let Some(id) = self.id {
            let rev = self
                .conflict
                .as_ref()
                .map(|theirs| theirs.rev)
                .or(self.edit_base);
            let task = self.ws.update(cx, |ws, cx| {
                ws.write_undoable(cx, project, None, move |store| {
                    let back = store.kb_entry(id)?.rev;
                    let expect = store.kb_update(
                        id,
                        KbUpdate {
                            expected_rev: rev,
                            title: Some(title),
                            summary: Some(summary),
                            edit: KbEdit::Body(body),
                        },
                        Author::Human,
                    )?;
                    // Checked as Claude Code's writes are, never refused
                    // (components-knowledge.md 5).
                    store.kb_recheck(id, Author::Human)?;
                    Ok((Undo::KbRevision { id, back, expect }, ()))
                })
            });
            let draft = (self.ws.read(cx).db.clone(), self.doc_draft_key());
            let writer = cx.entity_id().as_u64();
            cx.spawn_in(window, async move |page, cx| {
                let result = task.await;
                let saved = result.is_ok();
                let shown = page.update_in(cx, |page, window, cx| {
                    page.saving = false;
                    match result {
                        Ok(()) => {
                            page.close_editor(cx);
                            window.focus(&page.focus, cx);
                        }
                        Err(WriteError::Stale) => page.load_conflict(window, cx),
                        Err(WriteError::Failed | WriteError::OutOfScope) => {}
                    }
                    cx.notify();
                });
                // Another entry took the reader while it was saving: the
                // draft is still not to come back.
                if let (Err(_), true, (db, Some(key))) = (shown, saved, draft) {
                    let _ = cx.update(|_, cx| crate::drafts::discard(&db, key, writer, cx));
                }
            })
            .detach();
        }
    }

    fn close_editor(&mut self, cx: &mut Context<Self>) {
        self.discard_doc_draft(cx);
        self.mode = Mode::Read;
        self.title = None;
        self.summary = None;
        self.body = None;
        self.conflict = None;
        self.show_theirs = false;
        self.reload(cx);
    }

    /// Someone else saved first (components-knowledge.md 5, Saving over a
    /// newer revision): when the two changes touch different sections,
    /// the save is merged over theirs and toasted; otherwise the editor
    /// keeps the human's text and shows the edit-conflict notice.
    fn load_conflict(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(id) = self.id else { return };
        let read = |s: &Option<Entity<InputState>>, cx: &Context<Self>| {
            s.as_ref()
                .map(|s| s.read(cx).value().trim().to_owned())
                .unwrap_or_default()
        };
        let mine = (
            read(&self.title, cx),
            read(&self.summary, cx),
            self.body
                .as_ref()
                .map(|b| b.read(cx).value().to_string())
                .unwrap_or_default(),
        );
        let base = self.edit_base;
        let task = self.ws.read(cx).db.run(cx, move |store| {
            let base = base.and_then(|rev| store.kb_revision(id, rev).ok());
            Ok((store.kb_entry(id)?, base))
        });
        cx.spawn_in(window, async move |page, cx| {
            let Ok((theirs, base)) = task.await else {
                return;
            };
            let _ = page.update_in(cx, |page, window, cx| {
                let merged = base.as_ref().and_then(|b| {
                    crate::kbq_model::merge_over(
                        (&b.title, &b.summary, &b.body),
                        (&mine.0, &mine.1, &mine.2),
                        (&theirs.title, &theirs.summary, &theirs.body),
                    )
                });
                match merged {
                    Some(body) => page.save_merged(theirs.rev, mine.0, mine.1, body, window, cx),
                    None => page.conflict = Some(theirs),
                }
                cx.notify();
            });
        })
        .detach();
    }

    /// The merged text saved over the newer revision, one undo step.
    fn save_merged(
        &mut self,
        rev: i64,
        title: String,
        summary: String,
        body: String,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(id) = self.id else { return };
        let locale = settings::locale(cx);
        let project = self.project;
        self.saving = true;
        let task = self.ws.update(cx, |ws, cx| {
            ws.write_undoable(
                cx,
                project,
                Some(text(locale, Key::KbSaveMerged)),
                move |store| {
                    let back = store.kb_entry(id)?.rev;
                    let expect = store.kb_update(
                        id,
                        KbUpdate {
                            expected_rev: Some(rev),
                            title: Some(title),
                            summary: Some(summary),
                            edit: KbEdit::Body(body),
                        },
                        Author::Human,
                    )?;
                    store.kb_recheck(id, Author::Human)?;
                    Ok((Undo::KbRevision { id, back, expect }, ()))
                },
            )
        });
        cx.spawn_in(window, async move |page, cx| {
            let result = task.await;
            let _ = page.update_in(cx, |page, window, cx| {
                page.saving = false;
                match result {
                    Ok(()) => {
                        page.close_editor(cx);
                        window.focus(&page.focus, cx);
                    }
                    Err(WriteError::Stale) => page.load_conflict(window, cx),
                    Err(WriteError::Failed | WriteError::OutOfScope) => {}
                }
                cx.notify();
            });
        })
        .detach();
    }

    /// A revision takes the body's place, from its top, where its notice and
    /// Restore are. Where the text was being read comes back with it
    /// ([`Self::leave_history`]). Only on a fitted page: elsewhere the
    /// history is under the actions, in the page's one scroll.
    fn open_history(&mut self) {
        if self.fitted {
            if self.mode == Mode::Read {
                self.read_at = Some(self.scroll.offset());
            }
            self.scroll.set_offset(Default::default());
        }
        self.mode = Mode::History;
    }

    fn leave_history(&mut self) {
        if self.mode != Mode::History {
            return;
        }
        self.mode = Mode::Read;
        if let Some(at) = self.read_at.take().filter(|_| self.fitted) {
            self.scroll.set_offset(at);
        }
    }

    fn select_revision(&mut self, rev: i64, cx: &mut Context<Self>) {
        let Some(id) = self.id else { return };
        let task = self.ws.read(cx).db.run(cx, move |store| {
            let this = store.kb_revision(id, rev)?.body;
            let before = if rev > 1 {
                store
                    .kb_revision(id, rev - 1)
                    .map(|r| r.body)
                    .unwrap_or_default()
            } else {
                String::new()
            };
            Ok((this, before))
        });
        cx.spawn(async move |page, cx| {
            if let Ok((this, before)) = task.await {
                let _ = page.update(cx, |page, cx| {
                    page.selected = Some((rev, this, before));
                    cx.notify();
                });
            }
        })
        .detach();
    }

    fn restore_selected(&mut self, cx: &mut Context<Self>) {
        let (Some(id), Some((rev, _, _))) = (self.id, &self.selected) else {
            return;
        };
        let rev = *rev;
        let locale = settings::locale(cx);
        let at = self
            .history
            .iter()
            .find(|h| h.rev == rev)
            .map(|h| h.created_at)
            .unwrap_or(0);
        let message = tr(
            locale,
            Key::HistoryRestored,
            &[("datetime", Arg::Text(&when::datetime(locale, at)))],
        );
        self.leave_history();
        let project = self.project;
        self.ws.update(cx, |ws, cx| {
            ws.undoable(cx, project, Some(message), move |store| {
                let back = store.kb_entry(id)?.rev;
                let expect = store.kb_restore_revision(id, rev, Author::Human)?;
                Ok((Undo::KbRevision { id, back, expect }, ()))
            });
        });
        cx.notify();
    }

    /// "Go to heading..." (`Mod+Shift+O`): the palette as a picker of the
    /// body's headings, each with its size; the chosen one scrolls to the
    /// top of the page.
    pub fn go_to_heading(&mut self, cx: &mut Context<Self>) {
        let Some(entry) = &self.entry else { return };
        if self.mode != Mode::Read {
            return;
        }
        let locale = settings::locale(cx);
        let sections = acta_core::markdown::outline(&entry.body);
        if sections.is_empty() {
            return;
        }
        let choices = sections
            .iter()
            .map(|s| crate::palette::Choice {
                title: format!("{}{}", "  ".repeat(s.level.saturating_sub(1)), s.title),
                detail: format!(
                    "{} \u{b7} {}",
                    s.number,
                    tr(
                        locale,
                        Key::DocSectionLines,
                        &[("n", Arg::Count((s.end - s.start) as u64))],
                    )
                ),
                lead: crate::palette::Lead::Icon(Icon::FileText),
                trailing: String::new(),
                refusal: None,
            })
            .collect();
        let page = cx.entity().downgrade();
        let on_pick = crate::palette::OnPick::new(move |i, _, cx| {
            let _ = page.update(cx, |page, cx| page.scroll_to_heading(i, cx));
        });
        cx.emit(PageEvent::Pick(
            crate::palette::Picker {
                label: text(locale, Key::DocGoHeading),
                choices,
            },
            on_pick,
        ));
    }

    fn scroll_to_heading(&mut self, index: usize, cx: &mut Context<Self>) {
        let bounds = self.headings.borrow().get(index).copied().flatten();
        if let Some(bounds) = bounds {
            ui::scroll_into_view(&self.scroll, bounds, ui::Reveal::Top);
            self.picked = Some((index, self.scroll.offset().y));
            cx.notify();
        }
    }

    /// "Save as file..." (components-knowledge.md 5).
    pub fn save_as_file(&mut self, cx: &mut Context<Self>) {
        if let Some(entry) = &self.entry {
            save_file(self.ws.clone(), &entry.title, &entry.body, cx);
        }
    }

    /// "Move to...": the palette as a picker of the other levels of the
    /// project; the move is one undo step, toasted with Undo.
    pub fn move_to(&mut self, cx: &mut Context<Self>) {
        if let Some(entry) = &self.entry {
            let summary = summary_of_entry(entry);
            pick_level(self.ws.clone(), &summary, cx);
        }
    }

    fn delete(&mut self, cx: &mut Context<Self>) {
        let (Some(id), Some(entry)) = (self.id, &self.entry) else {
            return;
        };
        let owner = entry.owner;
        let project = self.project;
        self.ws
            .update(cx, |ws, cx| ws.delete(Record::Kb(id), project, cx));
        // The reader stays where it is: the list shows its next entry.
        if self.reader.is_none() {
            cx.emit(PageEvent::Open(owner_route(owner)));
        }
    }

    fn change_label(
        locale: Locale,
        change: ChangeKind,
        section: Option<&str>,
        kind: KbKind,
    ) -> String {
        match change {
            ChangeKind::ReplacedSection | ChangeKind::AppendedSection => tr(
                locale,
                Key::HistoryReplaced,
                &[("name", Arg::Text(section.unwrap_or_default()))],
            ),
            ChangeKind::Created => text(
                locale,
                match kind {
                    KbKind::Document => Key::HistoryCreatedDocument,
                    KbKind::Memory => Key::HistoryCreatedMemory,
                },
            ),
            ChangeKind::CreatedFromFile => text(
                locale,
                match kind {
                    KbKind::Document => Key::HistoryFromFileDocument,
                    KbKind::Memory => Key::HistoryFromFileMemory,
                },
            ),
            // The state changes of memory quality (components-knowledge.md
            // 5, History labels).
            ChangeKind::Verified => text(
                locale,
                by_kind(
                    kind,
                    Key::HistoryVerifiedDocument,
                    Key::HistoryVerifiedMemory,
                ),
            ),
            ChangeKind::Superseded => tr(
                locale,
                by_kind(
                    kind,
                    Key::HistorySupersededDocument,
                    Key::HistorySupersededMemory,
                ),
                &[("id", Arg::Text(section.unwrap_or_default()))],
            ),
            ChangeKind::Retired => match section.filter(|s| !s.is_empty()) {
                Some(reason) => tr(
                    locale,
                    by_kind(
                        kind,
                        Key::HistoryRetiredReasonDocument,
                        Key::HistoryRetiredReasonMemory,
                    ),
                    &[("reason", Arg::Text(reason))],
                ),
                None => text(
                    locale,
                    by_kind(kind, Key::HistoryRetiredDocument, Key::HistoryRetiredMemory),
                ),
            },
            ChangeKind::MadeLive => text(
                locale,
                by_kind(
                    kind,
                    Key::HistoryMadeLiveDocument,
                    Key::HistoryMadeLiveMemory,
                ),
            ),
            ChangeKind::Merged => tr(
                locale,
                Key::HistoryMerged,
                &[("id", Arg::Text(section.unwrap_or_default()))],
            ),
            ChangeKind::ToMemory => text(locale, Key::HistoryToMemory),
            ChangeKind::ToDocument => text(locale, Key::HistoryToDocument),
            _ => text(
                locale,
                match kind {
                    KbKind::Document => Key::HistoryEditedDocument,
                    KbKind::Memory => Key::HistoryEditedMemory,
                },
            ),
        }
    }

    /// The history as the page's body: the revisions, at most 6 in view,
    /// then the selected one.
    fn render_history(
        &self,
        entry: &KbEntry,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        div()
            .flex()
            .flex_col()
            .child(
                div()
                    .id("history-list")
                    .max_h(px(6. * 32.))
                    .overflow_y_scroll()
                    .child(self.history_rows(entry, locale, t, cx)),
            )
            .children(self.render_revision(locale, t, cx).map(|r| r.mt(px(24.))))
            .into_any_element()
    }

    /// The revisions, newest first; a click shows one in the body.
    fn history_rows(
        &self,
        entry: &KbEntry,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> gpui::Div {
        let human = when::initial(&when::human_name(locale));
        let sessions = self
            .quality
            .as_ref()
            .map(|q| q.sessions.clone())
            .unwrap_or_default();
        let defaults = self.defaults.clone();
        let rows = self.history.iter().enumerate().map(|(i, h)| {
            let rev = h.rev;
            let selected =
                self.mode == Mode::History && self.selected.as_ref().is_some_and(|s| s.0 == rev);
            // On a Claude Code revision, the name's tooltip says which
            // session wrote it, one fact per line.
            let session_tip = (h.author == Author::Claude).then(|| {
                let topic = crate::kbq_model::session_topic(h.session.as_deref(), entry, &sessions);
                let mut lines = vec![crate::kbq_ui::session_line(topic, locale)];
                if let Some(b) = h.branch.as_ref().filter(|b| !defaults.contains(b)) {
                    lines.push(tr(
                        locale,
                        Key::KbSessionBranch,
                        &[("branch", Arg::Text(b))],
                    ));
                }
                lines.join("\n")
            });
            div()
                .id(("history-row", i))
                .flex()
                .flex_row()
                .items_center()
                .gap(px(8.))
                .h(px(32.))
                .px(px(8.))
                .mx(px(-8.))
                .rounded(px(RADIUS_SM))
                .when(selected, |this| this.bg(t.fill_selected))
                .hover({
                    let hover = t.fill_hover;
                    move |s| s.bg(hover)
                })
                .on_click(cx.listener(move |page, _, _, cx| {
                    // The open editor stands in the body's place.
                    if page.mode == Mode::Edit {
                        return;
                    }
                    page.open_history();
                    page.select_revision(rev, cx);
                }))
                .child(ui::author_mark(h.author, &human, t))
                .child(
                    type_scale::UI
                        .el()
                        .id(("history-author", i))
                        .text_color(t.text_primary)
                        .when_some(session_tip, |this, tip| this.tooltip(ui::tip(tip)))
                        .child(when::author(locale, h.author)),
                )
                .child(
                    type_scale::UI
                        .el()
                        .flex_1()
                        .min_w_0()
                        .truncate()
                        .text_color(t.text_secondary)
                        .child(Self::change_label(
                            locale,
                            h.change,
                            h.section.as_deref(),
                            entry.kind,
                        )),
                )
                .child(
                    type_scale::SMALL
                        .el()
                        .font_features(type_scale::tabular())
                        .text_color(t.text_tertiary)
                        .child(when::compact(locale, h.created_at)),
                )
        });
        div().flex().flex_col().children(rows)
    }

    /// The selected revision, read-only, under its notice.
    fn render_revision(
        &self,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Option<gpui::Div> {
        let (rev, body, before) = self.selected.as_ref()?;
        let mut out = div().flex().flex_col();
        {
            let meta = self.history.iter().find(|h| h.rev == *rev);
            // A revision that changed no text is not offered for restore.
            let restorable = meta.is_none_or(|h| {
                !matches!(
                    h.change,
                    ChangeKind::Verified
                        | ChangeKind::Superseded
                        | ChangeKind::Retired
                        | ChangeKind::MadeLive
                        | ChangeKind::ToMemory
                        | ChangeKind::ToDocument
                )
            });
            let version = meta
                .map(|h| {
                    tr(
                        locale,
                        Key::HistoryVersion,
                        &[
                            ("datetime", Arg::Text(&when::datetime(locale, h.created_at))),
                            ("author", Arg::Text(&when::author(locale, h.author))),
                        ],
                    )
                })
                .unwrap_or_default();
            let toggle = ui::segmented(t)
                .child(
                    ui::segment(
                        "history-text",
                        text(locale, Key::HistoryText),
                        !self.show_changes,
                        t,
                    )
                    .on_click(cx.listener(|page, _, _, cx| {
                        page.show_changes = false;
                        cx.notify();
                    })),
                )
                .child(
                    ui::segment(
                        "history-changes",
                        text(locale, Key::HistoryChanges),
                        self.show_changes,
                        t,
                    )
                    .on_click(cx.listener(|page, _, _, cx| {
                        page.show_changes = true;
                        cx.notify();
                    })),
                );
            out =
                out.child(div().child(
                    // Narrow windows wrap the controls under the version
                    // line instead of clipping it.
                    ui::notice(None, version, t).flex_wrap().child(toggle).when(
                        restorable,
                        |this| {
                            this.child(
                                ui::button(
                                    "history-restore",
                                    text(locale, Key::HistoryRestore),
                                    Variant::Secondary,
                                    false,
                                    t,
                                )
                                .on_click(cx.listener(|page, _, _, cx| page.restore_selected(cx))),
                            )
                        },
                    ),
                ));
            let shown: AnyElement = if self.show_changes {
                div()
                    .flex()
                    .flex_col()
                    .children(diff::lines(before, body).into_iter().map(|(change, line)| {
                        let (mark, mark_color, text_color) = match change {
                            Change::Same => (" ", t.text_tertiary, t.text_primary),
                            Change::Added => ("+", t.success, t.text_primary),
                            Change::Removed => ("-", t.danger, t.text_secondary),
                        };
                        type_scale::CODE
                            .el()
                            .flex()
                            .flex_row()
                            .child(
                                div()
                                    .w(px(16.))
                                    .flex_shrink_0()
                                    .text_color(mark_color)
                                    .child(mark),
                            )
                            .child(div().text_color(text_color).child(line.to_owned()))
                    }))
                    .into_any_element()
            } else {
                div()
                    .w_full()
                    .child(markdown_view::document("history-body", body.clone(), t))
                    .into_any_element()
            };
            out = out.child(div().mt(px(16.)).child(shown));
        }
        Some(out)
    }
}

impl DocPage {
    /// Git's file flags of the entry (for "changed since checked" beside a
    /// source's path).
    fn file_states(&self) -> Vec<acta_core::agent::kbq::Flag> {
        let Some(id) = self.id else {
            return Vec::new();
        };
        self.flags.git_of(id)
    }

    /// "Copied" on a source for 1.5 s.
    fn show_copied(&mut self, i: usize, cx: &mut Context<Self>) {
        self.copied = Some(i);
        cx.notify();
        self._copied = cx.spawn(async move |page, cx| {
            cx.background_executor()
                .timer(std::time::Duration::from_millis(1500))
                .await;
            let _ = page.update(cx, |page, cx| {
                page.copied = None;
                cx.notify();
            });
        });
    }

    /// The body in parts cut at its headings, each heading's place kept
    /// for "Go to heading"; each is as far from the part above as its
    /// heading is in one text (typography.md 3.3).
    fn render_body(&self, body: &str, t: &Tokens) -> AnyElement {
        let parts = kb_model::body_parts(body);
        let levels: Vec<u8> = acta_core::markdown::outline(body)
            .iter()
            .map(|section| section.level.clamp(1, 6) as u8)
            .collect();
        let headings = std::rc::Rc::clone(&self.headings);
        let (scroll, laid_at) = (self.scroll.clone(), Rc::clone(&self.laid_at));
        let count = parts.iter().filter(|(h, _)| h.is_some()).count();
        headings.borrow_mut().resize(count, None);
        div()
            .flex()
            .flex_col()
            .children(parts.into_iter().enumerate().map(|(i, (heading, text))| {
                let level = heading.and_then(|h| levels.get(h).copied());
                let above = level.map_or(0., |l| markdown_view::heading_gap_at(i == 0, true, l));
                let headings = std::rc::Rc::clone(&headings);
                let (scroll, laid_at) = (scroll.clone(), Rc::clone(&laid_at));
                div()
                    .w_full()
                    .mt(px(above))
                    .relative()
                    .children(heading.map(|h| {
                        ui::measure(move |bounds, _| {
                            laid_at.set(scroll.offset());
                            if let Some(slot) = headings.borrow_mut().get_mut(h) {
                                *slot = Some(bounds);
                            }
                        })
                    }))
                    .child(markdown_view::document(("doc-body", i), text, t).part())
            }))
            .into_any_element()
    }
}

impl DocPage {
    /// The edit-conflict notice of the open editor.
    fn conflict_notice(
        &self,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Option<gpui::Div> {
        self.conflict.as_ref()?;
        Some(
            ui::notice(
                Some((Icon::TriangleAlert, t.warning)),
                text(locale, Key::ConflictNotice),
                t,
            )
            .child(
                ui::button(
                    "conflict-theirs",
                    text(locale, Key::ConflictTheirs),
                    Variant::Ghost,
                    false,
                    t,
                )
                .on_click(cx.listener(|page, _, _, cx| {
                    page.show_theirs = !page.show_theirs;
                    page.scroll.set_offset(Default::default());
                    cx.notify();
                })),
            )
            .child(
                ui::button(
                    "conflict-mine",
                    text(locale, Key::ConflictMine),
                    Variant::Ghost,
                    false,
                    t,
                )
                .on_click(cx.listener(|page, _, window, cx| page.save(window, cx))),
            ),
        )
    }

    /// The text the save ran into, once shown.
    fn conflict_theirs(&self, t: &Tokens) -> Option<gpui::Div> {
        let theirs = self.conflict.as_ref().filter(|_| self.show_theirs)?;
        Some(
            div()
                .mb(px(16.))
                .p(px(12.))
                .rounded(px(crate::theme::RADIUS_LG))
                .border(px(1.))
                .border_color(t.border_subtle)
                .child(ui::document_prose().child(markdown_view::document(
                    "conflict-theirs-body",
                    theirs.body.clone(),
                    t,
                ))),
        )
    }

    /// What a fitted page docks at the bottom: the open editor's save bar,
    /// under the notices of the whole page, deleted and edit conflict (layout.md 4.2.2, Bars
    /// and Notices).
    fn docked_bar(&self, locale: Locale, t: &Tokens, cx: &mut Context<Self>) -> Option<AnyElement> {
        let bar = self.render_save_bar(locale, t, cx);
        // A reader with no editor open goes on to another entry.
        let gone = self
            .gone_notice(locale, t, cx)
            .filter(|_| self.reader.is_none() || bar.is_some());
        let notices: Vec<_> = gone
            .into_iter()
            .chain(self.conflict_notice(locale, t, cx))
            .collect();
        if bar.is_none() && notices.is_empty() {
            return None;
        }
        Some(
            div()
                .flex()
                .flex_col()
                .bg(t.bg_base)
                .when(bar.is_none(), |d| d.pb(px(12.)))
                .children(
                    notices
                        .into_iter()
                        .map(|n| div().px(px(16.)).pt(px(12.)).child(n)),
                )
                .children(bar)
                .into_any_element(),
        )
    }

    /// The entry went to the trash while it was open, with Restore: what is
    /// typed over it stays, and can be saved once it is back.
    fn gone_notice(&self, locale: Locale, t: &Tokens, cx: &mut Context<Self>) -> Option<gpui::Div> {
        self.gone.then(|| {
            ui::notice(
                Some((Icon::Info, t.text_secondary)),
                text(locale, Key::DeletedNotice),
                t,
            )
            .child(
                ui::button(
                    "doc-restore",
                    text(locale, Key::DeletedRestore),
                    Variant::Ghost,
                    false,
                    t,
                )
                .on_click(cx.listener(|page, _, window, cx| page.restore_entry(window, cx))),
            )
        })
    }

    /// The open editor's title.
    fn title_input(&self, t: &Tokens) -> Option<gpui::Div> {
        let title = self.title.as_ref()?;
        Some(
            type_scale::TITLE
                .el()
                .border_b(px(1.))
                .border_color(t.border_strong)
                .child(ui::role_input(Input::new(title), type_scale::TITLE)),
        )
    }

    /// The open editor's summary and its counter.
    fn summary_input(
        &self,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Option<gpui::Div> {
        let summary = self.summary.as_ref()?;
        Some(
            div()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(8.))
                .child(
                    type_scale::READING
                        .el()
                        .flex_1()
                        .child(ui::role_input(Input::new(summary), type_scale::READING)),
                )
                .child(self.summary_count(summary, locale, t, cx)),
        )
    }

    /// "64 / 120", `warning` once over.
    fn summary_count(
        &self,
        summary: &Entity<InputState>,
        locale: Locale,
        t: &Tokens,
        cx: &App,
    ) -> gpui::Div {
        let count = summary.read(cx).value().trim().chars().count();
        type_scale::SMALL
            .el()
            .flex_none()
            .font_features(type_scale::tabular())
            .text_color(if count > SUMMARY_MAX {
                t.warning
            } else {
                t.text_tertiary
            })
            .child(format!(
                "{} / {}",
                number(locale, count as u64),
                number(locale, SUMMARY_MAX as u64)
            ))
    }

    /// The open editor's text, where the reading view puts it.
    fn body_input(&self) -> Option<gpui::Div> {
        let body = self.body.as_ref()?;
        Some(
            type_scale::DOCUMENT
                .el()
                .max_w(px(ui::document_measure()))
                .child(body.clone()),
        )
    }

    /// The one notice of the entry's memory quality.
    fn notice(
        &self,
        entry: &KbEntry,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        let q = self.quality.as_ref().filter(|q| q.entry.id == entry.id)?;
        let facts = crate::kbq_ui::NoticeFacts::of(q, &self.reasons())?;
        let weak = cx.entity().downgrade();
        let on_merged: crate::kbq_ui::OnMerged = std::rc::Rc::new(move |survivor, _, cx| {
            let _ = weak.update(cx, |_, cx| cx.emit(PageEvent::EditKb(survivor)));
        });
        Some(crate::kbq_ui::notice_el(
            &facts, &self.ws, on_merged, locale, t, cx,
        ))
    }

    /// The properties block of `entry` with its meta line, provenance and
    /// presence, and the one notice of its memory quality.
    fn render_facts(
        &self,
        entry: &KbEntry,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> (gpui::Div, Option<AnyElement>) {
        let owner_name = owner_name(self.ws.read(cx), entry.owner);
        let level = level_label(locale, entry.owner, &owner_name);
        let route = owner_route(entry.owner);
        let kind = self.render_kind(entry, locale, t, cx);
        // The meta line (components-records.md 5): the id, then who
        // changed it last and when, the full date as its tooltip.
        let (before, after) = crate::record_page::meta_parts(
            locale,
            true,
            entry.stamp.updated_at,
            entry.stamp.updated_by,
        );
        let full = when::datetime(locale, entry.stamp.updated_at);
        let id = entry.id.to_string();
        let copy = id.clone();
        let hover = t.fill_hover;
        let meta = type_scale::SMALL
            .el()
            .flex()
            .flex_row()
            .items_center()
            .min_h(px(20.))
            .mt(px(4.))
            .text_color(t.text_tertiary)
            .font_features(type_scale::tabular())
            .when(!before.is_empty(), |this| this.child(before))
            .child(
                ui::focusable(type_scale::CODE_SMALL.el().id("doc-meta-id"), t, false)
                    .px(px(4.))
                    .mx(px(-4.))
                    .rounded(px(crate::theme::RADIUS_XS))
                    .hover(move |s| s.bg(hover))
                    .tooltip(ui::tip(text(locale, Key::MetaCopyId)))
                    .on_click(move |_, _, cx| {
                        cx.write_to_clipboard(gpui::ClipboardItem::new_string(copy.clone()))
                    })
                    .child(id),
            )
            .child(
                div()
                    .id("doc-meta-updated")
                    .min_w_0()
                    .truncate()
                    .tooltip(ui::tip(full))
                    .child(after),
            );
        // Memory quality (components-knowledge.md 5): the Branch and
        // Sources rows, the provenance and presence lines under the
        // meta line, then the one notice.
        let reasons = self.reasons();
        let q = self.quality.clone().filter(|q| q.entry.id == entry.id);
        let branch = q
            .as_ref()
            .and_then(|q| crate::kbq_ui::branch_value(q, &reasons, locale, t));
        let file_states = self.file_states();
        let page = cx.entity().downgrade();
        let on_copied: crate::kbq_ui::OnCopied = std::rc::Rc::new(move |i, cx| {
            let _ = page.update(cx, |page, cx| page.show_copied(i, cx));
        });
        let sources = q.as_ref().and_then(|q| {
            crate::kbq_ui::sources_el(q, &file_states, self.copied, on_copied, locale, t, cx)
        });
        let provenance = q
            .as_ref()
            .and_then(|q| crate::kbq_ui::provenance_el(q, &self.defaults, locale, t, cx));
        let also_open = q
            .as_ref()
            .and_then(|q| crate::kbq_ui::also_open_el(q, locale, t));
        let notice = self.notice(entry, locale, t, cx);
        let mut labels = vec![text(locale, Key::PropKind), text(locale, Key::PropLevel)];
        if branch.is_some() {
            labels.push(text(locale, Key::KbPropBranch));
        }
        if sources.is_some() {
            labels.push(text(locale, Key::KbPropSources));
        }
        let width = ui::label_width(&labels.iter().map(String::as_str).collect::<Vec<_>>(), cx);
        let facts = div()
            .flex()
            .flex_col()
            .child(ui::property(labels[0].clone(), width, kind, t))
            .child(ui::property(
                labels[1].clone(),
                width,
                div()
                    .id("doc-level")
                    .min_w_0()
                    .truncate()
                    .tooltip(ui::tip(level.clone()))
                    .cursor_pointer()
                    .text_color(t.accent)
                    .hover(|s| s.underline())
                    .on_click(cx.listener(move |_, _, _, cx| cx.emit(PageEvent::Open(route))))
                    .child(level),
                t,
            ))
            .children(branch.map(|b| ui::property(text(locale, Key::KbPropBranch), width, b, t)))
            .children(sources.map(|s| ui::property(text(locale, Key::KbPropSources), width, s, t)))
            .child(meta)
            .children(provenance)
            .children(also_open);
        (facts, notice)
    }

    /// The Kind property's value (Change kind): a dropdown on a live entry
    /// that is not being edited, a kind it cannot take off with its reason.
    fn render_kind(
        &self,
        entry: &KbEntry,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> gpui::Div {
        let name = |kind| {
            text(
                locale,
                match kind {
                    KbKind::Document => Key::KindDocument,
                    KbKind::Memory => Key::KindMemory,
                },
            )
        };
        if entry.state != acta_core::model::KbState::Live || self.mode == Mode::Edit {
            return div().child(name(entry.kind));
        }
        let page = cx.weak_entity();
        // Neither set nor cleared: the kind always has a value.
        let button = ui::filter_dropdown(
            "doc-kind",
            name(entry.kind),
            false,
            String::new(),
            |_, _| {},
            t,
        )
        .ml(px(-8.))
        .text_color(t.text_primary)
        .on_click(move |_, _, cx| {
            let _ = page.update(cx, |page, cx| {
                let now = page.entry.as_ref().map(|e| e.kind);
                page.kind_menu = match page.kind_menu {
                    Some(_) => None,
                    None => KINDS.iter().position(|k| Some(*k) == now),
                };
                cx.notify();
            });
        });
        let menu = self.kind_menu.and_then(|at| {
            let refusal = self.kind_refusal(entry, locale);
            let items = KINDS.into_iter().enumerate().map(|(i, kind)| {
                let check = (kind == entry.kind).then(|| menu::check(t));
                if kind != entry.kind && refusal.is_some() {
                    menu::disabled_item(("doc-kind-item", i), name(kind), check, t)
                } else {
                    menu::item(("doc-kind-item", i), None, name(kind), check, i == at, t)
                        .on_click(cx.listener(move |page, _, _, cx| page.choose_kind(kind, cx)))
                }
            });
            self.kind_anchor.below(
                menu::panel("doc-kind-menu", t)
                    .on_mouse_down_out(cx.listener(|page, _, _, cx| {
                        page.kind_menu = None;
                        cx.notify();
                    }))
                    .children(items.collect::<Vec<_>>())
                    .children(refusal.map(|why| {
                        type_scale::SMALL
                            .el()
                            .px(px(8.))
                            .py(px(4.))
                            .max_w(px(260.))
                            .font_features(type_scale::tabular())
                            .text_color(t.text_tertiary)
                            .child(why)
                    })),
                menu::Align::Start,
            )
        });
        div().flex().child(
            div()
                .relative()
                .child(button)
                .child(self.kind_anchor.measure())
                .children(menu),
        )
    }

    /// Why the entry cannot take the other kind now, as its menu says it
    /// (the store's rule, `kb_kind_refusal`, on what the page loaded).
    fn kind_refusal(&self, entry: &KbEntry, locale: Locale) -> Option<String> {
        use crate::kbq_model::Reason;
        let most = acta_core::store::MEMORY_BODY_MAX;
        match entry.kind {
            KbKind::Document => {
                let n = entry.body.chars().count();
                (n > most).then(|| {
                    tr(
                        locale,
                        Key::KbKindTooLong,
                        &[
                            ("max", Arg::Count(most as u64)),
                            ("n", Arg::Count(n as u64)),
                        ],
                    )
                })
            }
            KbKind::Memory if entry.context_branch.is_some() => {
                Some(text(locale, Key::KbKindBranch))
            }
            KbKind::Memory => self.reasons().iter().find_map(|r| match r {
                Reason::Conflict(id) | Reason::Duplicate(id) => Some(tr(
                    locale,
                    Key::KbKindPair,
                    &[("id", Arg::Text(&id.to_string()))],
                )),
                _ => None,
            }),
        }
    }

    fn choose_kind(&mut self, to: KbKind, cx: &mut Context<Self>) {
        let Some(entry) = &self.entry else { return };
        if entry.kind != to && self.kind_refusal(entry, settings::locale(cx)).is_some() {
            return;
        }
        self.kind_menu = None;
        if entry.kind != to {
            crate::kbq_ui::set_kind(&self.ws, entry.id, to, Some(entry.owner), cx);
        }
        cx.notify();
    }

    /// The row of ghost buttons.
    fn render_actions(&self, locale: Locale, t: &Tokens, cx: &mut Context<Self>) -> gpui::Div {
        div()
            .mt(px(12.))
            .ml(px(-12.))
            .flex()
            .flex_row()
            .gap(px(4.))
            .child(
                ui::button(
                    "doc-edit",
                    text(locale, Key::CommonEdit),
                    Variant::Ghost,
                    self.mode == Mode::Edit,
                    t,
                )
                .on_click(cx.listener(|page, _, window, cx| page.start_edit(window, cx))),
            )
            .child(
                ui::button(
                    "doc-history",
                    text(locale, Key::CommonHistory),
                    Variant::Ghost,
                    self.history.is_empty() || self.mode == Mode::Edit,
                    t,
                )
                .on_click(cx.listener(|page, _, _, cx| page.toggle_history(cx))),
            )
            .children(self.reader.is_some().then(|| {
                ui::button(
                    "doc-move",
                    text(locale, Key::CommonMove),
                    Variant::Ghost,
                    false,
                    t,
                )
                .on_click(cx.listener(|page, _, _, cx| page.move_to(cx)))
            }))
            .child(if self.reader.is_some() {
                ui::button(
                    "doc-delete",
                    text(locale, Key::CommonDelete),
                    Variant::Ghost,
                    false,
                    t,
                )
                .on_click(cx.listener(|page, _, _, cx| page.delete(cx)))
                .into_any_element()
            } else {
                self.render_more(locale, t, cx)
            })
    }

    /// The `ellipsis` of the actions row and its menu (components-
    /// knowledge.md 5): Go to heading, Save as file, Move, then Delete,
    /// last and in danger.
    fn render_more(&self, locale: Locale, t: &Tokens, cx: &mut Context<Self>) -> AnyElement {
        div()
            .relative()
            .child(
                ui::ghost_icon_button(
                    "doc-more",
                    Icon::Ellipsis,
                    28.,
                    self.doc_menu,
                    false,
                    true,
                    t,
                )
                .when(!self.doc_menu, |b| b.tooltip(ui::more_tip(cx)))
                .on_click(cx.listener(|page, _, _, cx| {
                    page.doc_menu = !page.doc_menu;
                    cx.notify();
                })),
            )
            .child(self.doc_menu_anchor.measure())
            .when(self.doc_menu, |this| {
                this.children(
                    self.doc_menu_anchor.below(
                        menu::panel("doc-menu", t)
                            .on_mouse_down_out(cx.listener(|page, _, _, cx| {
                                page.doc_menu = false;
                                cx.notify();
                            }))
                            .child(
                                menu::item(
                                    "doc-heading",
                                    None,
                                    text(locale, Key::DocGoHeading),
                                    Some(
                                        ui::kbd_menu(
                                            &[
                                                KeyName::Mod
                                                    .label(locale, cfg!(target_os = "macos")),
                                                KeyName::Shift
                                                    .label(locale, cfg!(target_os = "macos")),
                                                "O",
                                            ],
                                            t,
                                        )
                                        .into_any_element(),
                                    ),
                                    false,
                                    t,
                                )
                                .on_click(cx.listener(
                                    |page, _, _, cx| {
                                        page.doc_menu = false;
                                        page.go_to_heading(cx)
                                    },
                                )),
                            )
                            .child(
                                menu::item(
                                    "doc-save-file",
                                    None,
                                    text(locale, Key::KbSaveFile),
                                    None,
                                    false,
                                    t,
                                )
                                .on_click(cx.listener(
                                    |page, _, _, cx| {
                                        page.doc_menu = false;
                                        page.save_as_file(cx)
                                    },
                                )),
                            )
                            .child(
                                menu::item(
                                    "doc-move",
                                    None,
                                    text(locale, Key::KbMoveTo),
                                    None,
                                    false,
                                    t,
                                )
                                .on_click(cx.listener(
                                    |page, _, _, cx| {
                                        page.doc_menu = false;
                                        page.move_to(cx)
                                    },
                                )),
                            )
                            .child(menu::separator(t))
                            .child(
                                menu::item(
                                    "doc-delete",
                                    None,
                                    text(locale, Key::CommonDelete),
                                    None,
                                    false,
                                    t,
                                )
                                .text_color(t.danger)
                                .on_click(cx.listener(
                                    |page, _, _, cx| {
                                        page.doc_menu = false;
                                        page.delete(cx)
                                    },
                                )),
                            ),
                        menu::Align::End,
                    ),
                )
            })
            .into_any_element()
    }

    /// The entry as the knowledge base's reader shows it
    /// (components-knowledge.md 5, List and reader): title and summary at
    /// once, from the list, then a memory's text and what is known of it,
    /// or a document's properties and its body.
    fn render_reader(&self, listed: &KbSummary, t: &Tokens, cx: &mut Context<Self>) -> gpui::Div {
        let locale = settings::locale(cx);
        let column = div().flex().flex_col();
        if self.mode == Mode::Edit {
            return self.render_editor(column, locale, t, cx);
        }
        if self.load.failed() {
            return column.children(self.stand_in(locale, t, cx));
        }
        let (title, summary) = match &self.entry {
            Some(e) => (e.title.clone(), e.summary.clone()),
            None => (listed.title.clone(), listed.summary.clone()),
        };
        let column = column.child(self.render_heading(title, summary, t));
        let Some(entry) = &self.entry else {
            return column.children(self.stand_in(locale, t, cx).map(|s| s.mt(px(16.))));
        };
        let (facts, notice) = self.render_facts(entry, locale, t, cx);
        let actions = self.render_actions(locale, t, cx).mt(px(12.));
        let notice = notice.map(|n| div().mt(px(16.)).child(n));
        if self.mode == Mode::Read && entry.kind == KbKind::Memory {
            return column
                .children(notice)
                .child(ui::prose().mt(px(16.)).child(markdown_view::short(
                    "memory-body",
                    entry.body.clone(),
                    t,
                )))
                .child(facts.mt(px(16.)))
                .child(actions);
        }
        column
            .child(facts.mt(px(12.)))
            .children(notice)
            .child(actions)
            .child(div().mt(px(24.)).h(px(1.)).bg(t.border_subtle))
            .child(div().mt(px(24.)).child(if self.mode == Mode::History {
                self.render_history(entry, locale, t, cx)
            } else {
                self.render_body(&entry.body, t)
            }))
    }

    /// The title and the summary, as read.
    fn render_heading(&self, title: String, summary: String, t: &Tokens) -> gpui::Div {
        div()
            .flex()
            .flex_col()
            .child(
                type_scale::TITLE
                    .el()
                    .text_color(t.text_primary)
                    .child(title),
            )
            .child(
                ui::prose().mt(px(8.)).child(
                    type_scale::READING
                        .el()
                        .text_color(t.text_secondary)
                        .child(summary),
                ),
            )
    }

    /// The open editor in `column`, where the reading view stands.
    fn render_editor(
        &self,
        column: gpui::Div,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> gpui::Div {
        // Fitted, the notice is in the docked bar.
        let notice = self
            .conflict_notice(locale, t, cx)
            .filter(|_| self.reader.is_none());
        column
            .children(notice.map(|n| div().mb(px(16.)).child(n)))
            .children(self.conflict_theirs(t))
            .children(self.title_input(t))
            .children(self.summary_input(locale, t, cx).map(|s| s.mt(px(8.))))
            .child(div().mt(px(24.)).h(px(1.)).bg(t.border_subtle))
            .children(self.body_input().map(|b| b.mt(px(16.))))
    }

    /// A key pressed on the entry (never while it is edited, where it
    /// types): `V`, `E`, `H`, `M`, and those of the Kind menu when open;
    /// true when it was one.
    fn read_key(
        &mut self,
        event: &gpui::KeyDownEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> bool {
        let k = &event.keystroke;
        if self.mode == Mode::Edit || k.modifiers.modified() {
            return false;
        }
        if let Some(at) = self.kind_menu {
            match k.key.as_str() {
                "up" => self.kind_menu = Some(0),
                "down" => self.kind_menu = Some(1),
                "enter" | "space" => self.choose_kind(KINDS[at], cx),
                "escape" => self.kind_menu = None,
                _ => {}
            }
            cx.notify();
            return true;
        }
        let live = self
            .entry
            .as_ref()
            .is_some_and(|e| e.state == acta_core::model::KbState::Live);
        match k.key.as_str() {
            "v" if self.mode == Mode::Read => self.verify(cx),
            "e" if live => self.start_edit(window, cx),
            "h" => match self.id.filter(|_| self.inline) {
                Some(id) => cx.emit(PageEvent::HistoryKb(id)),
                None => self.toggle_history(cx),
            },
            "m" if live => self.move_to(cx),
            "left" | "escape" if self.inline => cx.emit(unfolded::Fold),
            _ => return false,
        }
        true
    }

    /// `H`: the history in the body's place, or the text back.
    fn toggle_history(&mut self, cx: &mut Context<Self>) {
        if self.mode == Mode::Edit || self.history.is_empty() {
            return;
        }
        if self.mode == Mode::History {
            self.leave_history();
        } else {
            self.open_history();
        }
        if self.selected.is_none()
            && let Some(rev) = self.history.first().map(|h| h.rev)
        {
            self.select_revision(rev, cx);
        }
        cx.notify();
    }

    /// The history once the entry is loaded: `H` on a row.
    pub fn history_when_loaded(&mut self, cx: &mut Context<Self>) {
        self.pending_history = true;
        cx.notify();
    }

    /// The page's focus and its keys around `el`: `V` marks as still true
    /// in the reading view (in the editor it types), `Esc` leaves the
    /// history or the editor.
    fn with_keys(&self, el: gpui::Div, cx: &mut Context<Self>) -> gpui::Div {
        el.track_focus(&self.focus)
            .on_key_down(cx.listener(|page, event: &gpui::KeyDownEvent, window, cx| {
                if page.read_key(event, window, cx) {
                    cx.stop_propagation();
                }
            }))
            .on_action(cx.listener(|page, _: &Escape, window, cx| {
                if page.mode == Mode::History {
                    page.leave_history();
                    cx.notify();
                } else {
                    page.cancel(window, cx);
                }
            }))
    }

    /// The bar docked under the open editor.
    fn render_save_bar(
        &self,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        if self.mode != Mode::Edit {
            return None;
        }
        Some(
            {
                let can_save = self.can_save(cx);
                let macos = cfg!(target_os = "macos");
                let keys = format!(
                    "{}+{}",
                    KeyName::Mod.label(locale, macos),
                    KeyName::Enter.label(locale, macos)
                );
                div()
                    .flex()
                    .flex_row()
                    .flex_shrink_0()
                    .items_center()
                    .gap(px(8.))
                    .h(px(44.))
                    .px(px(16.))
                    .bg(t.bg_base)
                    .child(
                        type_scale::SMALL
                            .el()
                            .text_color(t.text_tertiary)
                            .child(text(locale, Key::DocEditing)),
                    )
                    // Dictation (components-voice.md 5): after "Editing", with
                    // its line in the bar.
                    .children(
                        self.body
                            .as_ref()
                            .and_then(|b| crate::voice::ui::mic_for(b, cx)),
                    )
                    .children(
                        self.body
                            .as_ref()
                            .and_then(|b| crate::voice::ui::line_in_bar_for(b, cx)),
                    )
                    .child(div().flex_1())
                    .children(self.save_blocked(cx).map(|why| {
                        type_scale::SMALL
                            .el()
                            .text_color(t.text_tertiary)
                            .child(text(locale, why))
                    }))
                    .child(
                        ui::button(
                            "doc-cancel",
                            text(locale, Key::CommonCancel),
                            Variant::Ghost,
                            false,
                            t,
                        )
                        .on_click(cx.listener(|page, _, window, cx| page.cancel(window, cx))),
                    )
                    .child(
                        ui::button(
                            "doc-save",
                            text(locale, Key::CommonSave),
                            Variant::Primary,
                            !can_save,
                            t,
                        )
                        .child(type_scale::SMALL.el().child(keys))
                        .on_click(cx.listener(|page, _, window, cx| page.save(window, cx))),
                    )
            }
            .into_any_element(),
        )
    }

    /// What stands in for the entry: its failed load, or "Opening...";
    /// never for an open editor, which holds typed text.
    fn stand_in(&self, locale: Locale, t: &Tokens, cx: &mut Context<Self>) -> Option<gpui::Div> {
        if self.entry.is_some() && (self.mode == Mode::Edit || !self.load.failed()) {
            return None;
        }
        page_state::stand_in(
            &self.load,
            "kb-doc",
            locale,
            t,
            cx,
            |page: &mut Self, cx| {
                page.load.retry(cx);
                page.reload(cx);
            },
        )
    }
}

impl Render for DocPage {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        self.restore_kept(window, cx);
        // A merge's survivor: its editor opens once the merged text is in.
        if self.pending_edit && !self.loading && self.entry.is_some() && self.mode != Mode::Edit {
            self.pending_edit = false;
            self.start_edit(window, cx);
        }
        if self.pending_history && self.entry.is_some() {
            self.pending_history = false;
            if self.mode == Mode::Read {
                self.toggle_history(cx);
            }
        }
        let t = cx.global::<Tokens>().clone();
        if self.inline {
            let body = self.render_unfolded(settings::locale(cx), &t, cx);
            return self.with_keys(body, cx).into_any_element();
        }
        if let Some(listed) = self.reader.clone() {
            let body = self.render_reader(&listed, &t, cx);
            return self.with_keys(body, cx).into_any_element();
        }
        let locale = settings::locale(cx);
        let page = self.render_fitted(locale, &t, window, cx);
        self.fitted = page.is_some();
        if !self.fitted {
            self.fit.borrow_mut().forget_choice();
        }
        if self.mode == Mode::Read
            && let Some(heading) = self.pending_heading.take()
        {
            // After this frame's draw, which lays the text out: GPUI runs
            // its next-frame callbacks before the draw.
            cx.defer_in(window, move |page, _, cx| {
                page.scroll_to_heading(heading, cx)
            });
        }
        if let Some(page) = page {
            return self
                .with_keys(div().size_full().flex().flex_col(), cx)
                .child(page)
                .into_any_element();
        }
        let entry = self.entry.clone();
        let gone = self.gone_notice(locale, &t, cx);
        let mut column = ui::column().children(gone.map(|n| div().mb(px(16.)).child(n)));
        if self.mode == Mode::Edit {
            column = self.render_editor(column, locale, &t, cx);
        } else if let Some(state) = self.stand_in(locale, &t, cx) {
            column = column.child(state);
        } else if let Some(entry) = &entry {
            let (facts, notice) = self.render_facts(entry, locale, &t, cx);
            column = column
                .child(self.render_heading(entry.title.clone(), entry.summary.clone(), &t))
                .child(facts.mt(px(12.)))
                .children(notice.map(|n| div().mt(px(16.)).child(n)))
                .child(self.render_actions(locale, &t, cx).mt(px(12.)))
                .child(div().mt(px(24.)).h(px(1.)).bg(t.border_subtle))
                .child(div().mt(px(24.)).child(if self.mode == Mode::History {
                    self.render_history(entry, locale, &t, cx)
                } else {
                    self.render_body(&entry.body, &t)
                }));
        }
        let save_bar = self.render_save_bar(locale, &t, cx);
        self.with_keys(div().size_full().flex().flex_col(), cx)
            .child(
                div().flex_1().min_h_0().child(
                    ui::page_scroll("doc-page")
                        .track_scroll(&self.scroll)
                        .on_scroll(cx.listener(|page, _, _, cx| {
                            if let Some(keep) = page.keep.as_mut() {
                                keep.scrolled(cx);
                            }
                        }))
                        .child(column),
                ),
            )
            .children(save_bar.map(|bar| {
                div()
                    .border_t(px(1.))
                    .border_color(t.border_subtle)
                    .child(bar)
            }))
            .into_any_element()
    }
}

/// The heading whose section holds the body's first visible line: the last
/// one at or above `line`, where "Go to heading" puts a heading. `tops`:
/// where each heading is, in order.
fn heading_at(tops: &[Option<f32>], line: f32) -> Option<usize> {
    tops.iter()
        .rposition(|top| top.is_some_and(|top| top <= line))
}

impl DocPage {
    /// The selected row of Contents: the heading picked there while the
    /// body has not moved since (the last sections cannot reach the top),
    /// else the one being read.
    fn current_heading(&self) -> Option<usize> {
        let at = self.scroll.offset().y;
        if let Some((picked, then)) = self.picked
            && then == at
        {
            return Some(picked);
        }
        let moved = crate::zoom::eff(at - self.laid_at.get().y);
        let tops: Vec<Option<f32>> = self
            .headings
            .borrow()
            .iter()
            .map(|b| b.map(|b| crate::zoom::eff(b.top()) + moved))
            .collect();
        let top = crate::zoom::eff(self.scroll.bounds().top());
        heading_at(&tops, top + ui::REVEAL_MARGIN + 1.)
    }

    /// The Contents region's rows (components-knowledge.md 5, Document
    /// reading view): the headings of the text, or of the open editor's.
    fn render_contents(
        &mut self,
        sections: &[acta_core::markdown::Section],
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        while self.contents_focus.len() < sections.len() {
            self.contents_focus.push(cx.focus_handle());
        }
        let current = (self.mode == Mode::Read)
            .then(|| self.current_heading())
            .flatten();
        let count = sections.len();
        let rows = sections.iter().enumerate().map(|(i, section)| {
            let selected = current == Some(i);
            let start = section.start;
            let hover = t.fill_hover;
            ui::focusable(div().id(("doc-contents", i)), t, false)
                .track_focus(&self.contents_focus[i])
                .flex()
                .flex_row()
                .items_center()
                .gap(px(8.))
                .h(px(28.))
                .px(px(8.))
                .mx(px(-8.))
                .rounded(px(RADIUS_SM))
                .hover(move |s| s.bg(hover))
                .when(selected, |r| r.bg(t.fill_selected))
                .on_key_down(
                    cx.listener(move |page, event: &gpui::KeyDownEvent, window, cx| {
                        let to = match event.keystroke.key.as_str() {
                            _ if event.keystroke.modifiers.modified() => return,
                            "down" => (i + 1 < count).then_some(i + 1),
                            "up" => i.checked_sub(1),
                            _ => return,
                        };
                        if let Some(handle) = to.and_then(|i| page.contents_focus.get(i)) {
                            window.focus(handle, cx);
                        }
                        cx.stop_propagation();
                    }),
                )
                .on_click(
                    cx.listener(move |page, _, window, cx| page.show_heading(i, start, window, cx)),
                )
                .child(
                    type_scale::UI
                        .el()
                        .flex_1()
                        .min_w_0()
                        .truncate()
                        .pl(px(12. * section.level.saturating_sub(2) as f32))
                        .text_color(if selected {
                            t.text_primary
                        } else {
                            t.text_secondary
                        })
                        .child(section.title.clone()),
                )
                .child(
                    type_scale::SMALL
                        .el()
                        .flex_none()
                        .font_features(type_scale::tabular())
                        .text_color(t.text_tertiary)
                        .child(tr(
                            locale,
                            Key::DocSectionLines,
                            &[("n", Arg::Count((section.end - section.start) as u64))],
                        )),
                )
        });
        div()
            .flex()
            .flex_col()
            .children(rows.collect::<Vec<_>>())
            .into_any_element()
    }

    /// A Contents row was chosen: the body shows that heading at its top;
    /// in the editor, the caret goes to its line.
    fn show_heading(
        &mut self,
        index: usize,
        line: usize,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if let Some(body) = self.body.clone().filter(|_| self.mode == Mode::Edit) {
            body.update(cx, |body, cx| {
                let at = line_start(body.value(), line);
                body.set_selected_range(at..at, cx);
                body.focus(window, cx);
            });
            return;
        }
        if self.mode == Mode::History {
            // The headings are the text's, not the old revision's: back to
            // reading, there once it is laid out (Render).
            self.leave_history();
            self.pending_heading = Some(index);
            cx.notify();
            return;
        }
        self.scroll_to_heading(index, cx);
    }

    /// The fitted page (layout.md 4.2.2): the body, its contents, its
    /// properties and its history, each scrolling on its own. `None` when
    /// it is stacked.
    fn render_fitted(
        &mut self,
        locale: Locale,
        t: &Tokens,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        use ui::fitted::{Column, Item, REGION_SIDE, Region, Shape};
        use ui::page_grid::GridPage;
        let widths = ui::fitted::columns(GridPage::Document)?;
        if let Some(state) = self.stand_in(locale, t, cx) {
            let head = ui::fitted::list_head(String::new(), None, t);
            return Some(ui::fitted::whole(head, state));
        }
        let entry = self.entry.clone()?;
        // The body and the stacked page are one scroll: "Go to heading",
        // the editor's caret and the kept place work in both.
        self.fit
            .borrow_mut()
            .share_scroll("document.body", &self.scroll);
        if self.mode != Mode::History && self.scroll.offset() != self.drawn_at {
            self.drawn_at = self.scroll.offset();
            if let Some(keep) = self.keep.as_mut() {
                keep.scrolled(cx);
            }
        }

        let editing = self.mode == Mode::Edit;
        let sections = match self.body.as_ref().filter(|_| editing) {
            Some(body) => acta_core::markdown::outline(body.read(cx).value()),
            None => acta_core::markdown::outline(&entry.body),
        };
        // The three-column arrangement needs contents for its first column.
        let p: f32 = widths.iter().sum();
        let contents = ui::fitted::keep_choice(&self.fit, "", !sections.is_empty());
        let widths = if widths.len() == 3 && !contents {
            ui::page_grid::two_columns(GridPage::Document, p)
        } else {
            widths
        };
        let three = widths.len() == 3;
        let (body_w, side_w) = if three {
            (widths[1], widths[2])
        } else {
            (widths[0], widths[1])
        };

        let line = type_scale::READING.line();
        let head = if editing {
            // The input is taller than its line: centred on it, so the
            // summary stays where it is read.
            let summary = self.summary_input(locale, t, cx).map(|s| s.h(px(line)));
            ui::fitted::head(
                div().children(self.title_input(t)).into_any_element(),
                Some(div().h(px(line)).children(summary).into_any_element()),
                t,
            )
        } else {
            let (title, summary) = (entry.title.clone(), entry.summary.clone());
            ui::fitted::head(
                type_scale::TITLE
                    .el()
                    .id("doc-title")
                    .text_color(t.text_primary)
                    .truncate()
                    .tooltip(ui::tip(title.clone()))
                    .child(title)
                    .into_any_element(),
                Some(
                    type_scale::READING
                        .el()
                        .id("doc-summary")
                        .h(px(line))
                        .text_color(t.text_secondary)
                        .truncate()
                        .tooltip(ui::tip(summary.clone()))
                        .child(summary)
                        .into_any_element(),
                ),
                t,
            )
        };

        let (facts, notice) = {
            let _scope = ui::column_scope(side_w - 2. * REGION_SIDE, REGION_SIDE);
            self.render_facts(&entry, locale, t, cx)
        };
        let properties = facts.child(self.render_actions(locale, t, cx).mt(px(8.)));
        let body = {
            let _scope = ui::column_scope(body_w - 2. * REGION_SIDE, REGION_SIDE);
            let column = div().flex().flex_col();
            match self.mode {
                Mode::Edit => column
                    .children(self.conflict_theirs(t))
                    .children(self.body_input()),
                Mode::History => column.children(self.render_revision(locale, t, cx)),
                // The notice is about the text under it.
                Mode::Read => column
                    .children(notice.map(|n| div().mb(px(16.)).child(n)))
                    .child(self.render_body(&entry.body, t)),
            }
        };
        let history = self.history_rows(&entry, locale, t, cx);
        let contents =
            (!sections.is_empty()).then(|| self.render_contents(&sections, locale, t, cx));
        if contents.is_some() && !editing && self.headings.borrow().iter().all(Option::is_none) {
            // The first frame lays the headings out; the next selects the
            // one being read.
            cx.on_next_frame(window, |_, _, cx| cx.notify());
        }

        let region = |key, label: Option<Key>, body: AnyElement, shape| {
            Item::Region(Region {
                key,
                header: label.map(|label| {
                    div()
                        .h(px(28.))
                        .flex()
                        .items_center()
                        .child(ui::section_header(text(locale, label), t))
                        .into_any_element()
                }),
                body: Some(body),
                shape,
            })
        };
        let body = region("document.body", None, body.into_any_element(), Shape::FLEX);
        let properties = region(
            "document.properties",
            None,
            properties.into_any_element(),
            Shape::CONTENT,
        );
        let history = region(
            "document.history",
            Some(Key::CommonHistory),
            history.into_any_element(),
            Shape::FLEX,
        );
        let columns = if three {
            vec![
                Column {
                    width: widths[0],
                    items: contents
                        .map(|c| {
                            region("document.contents", Some(Key::DocContents), c, Shape::FLEX)
                        })
                        .into_iter()
                        .collect(),
                },
                Column {
                    width: body_w,
                    items: vec![body],
                },
                Column {
                    width: side_w,
                    items: vec![properties, history],
                },
            ]
        } else {
            let mut side = vec![properties];
            side.extend(contents.map(|c| {
                let shape = Shape::capped(0.4);
                region("document.contents", Some(Key::DocContents), c, shape)
            }));
            side.push(history);
            vec![
                Column {
                    width: body_w,
                    items: vec![body],
                },
                Column {
                    width: side_w,
                    items: side,
                },
            ]
        };
        let bar = self.docked_bar(locale, t, cx);
        ui::fitted::page(&self.fit, cx.entity_id(), "", head, columns, bar, t)
    }
}

/// Where the line `line` of `text` starts.
fn line_start(text: &str, line: usize) -> usize {
    text.split_inclusive('\n').take(line).map(str::len).sum()
}

/// The summary's limit, the one Claude Code writes under
/// (components-knowledge.md 5, Document editor).
const SUMMARY_MAX: usize = acta_core::agent::render::limit::SUMMARY;

/// Whether a draft says what its entry says: it is not a draft then.
fn same_text(draft: &crate::resume::DocDraft, entry: &KbEntry) -> bool {
    draft.title.trim() == entry.title.trim()
        && draft.summary.trim() == entry.summary.trim()
        && draft.body.trim_end() == entry.body.trim_end()
}

/// Why a document's editor cannot save, as Save's hint: a title and a
/// summary are needed, and the summary holds at most [`SUMMARY_MAX`]
/// characters (never cut).
fn save_blocked(title: &str, summary: &str) -> Option<Key> {
    if title.trim().is_empty() || summary.trim().is_empty() {
        Some(Key::DocNeeds)
    } else if summary.trim().chars().count() > SUMMARY_MAX {
        Some(Key::DocSummaryTooLong)
    } else {
        None
    }
}

type Listed = (
    Vec<KbSummary>,
    Vec<KbSummary>,
    Vec<(KbId, Vec<acta_core::agent::kbq::Flag>)>,
);

/// The list's load: live and inactive entries of the project, with the
/// store's reasons to check.
fn query(
    db: &crate::db::Db,
    project: ProjectId,
    today: acta_core::date::Date,
    cx: &App,
) -> Task<acta_core::Result<Listed>> {
    db.load(cx, move |store| {
        let entries = store
            .kb_rollup(
                Owner::Project(project),
                &KbFilter::default(),
                PageReq::first(PageReq::MAX_LIMIT),
            )?
            .items;
        let mut inactive = store
            .kb_rollup(
                Owner::Project(project),
                &KbFilter {
                    states: KbStates::Inactive,
                    ..KbFilter::default()
                },
                PageReq::first(PageReq::MAX_LIMIT),
            )?
            .items;
        // A state change is a revision: the newest one first.
        inactive.sort_by_key(|a| std::cmp::Reverse(a.updated_at));
        let ids: Vec<KbId> = entries.iter().map(|e| e.id).collect();
        let flags = crate::kbq_ui::store_flags_of(store, &ids, today)?;
        Ok((entries, inactive, flags))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_kb() -> (crate::db::Db, tempfile::TempDir, ProjectId, KbId) {
        let (db, dir) = crate::page_state::test_support::temp_db();
        let (p, id) = {
            let mut store = db.lock();
            let p = store
                .create_project("Acta", "", acta_core::model::Author::Human)
                .unwrap();
            let id = store
                .kb_create(
                    acta_core::store::NewKb {
                        owner: Owner::Project(p),
                        kind: KbKind::Document,
                        title: "Alexandre's notes".into(),
                        summary: "How the store is laid out.".into(),
                        body: "Text.".into(),
                        from_file: false,
                    },
                    acta_core::model::Author::Human,
                )
                .unwrap();
            (p, id)
        };
        (db, dir, p, id)
    }

    /// A failed load shows the load error, never "No documents or memories
    /// yet." (components.md 5, Page states).
    #[gpui::test]
    async fn a_failed_list_load_is_the_load_error_not_empty(cx: &mut gpui::TestAppContext) {
        let (db, _dir, p, _) = temp_kb();
        let today = acta_core::date::Date::from_ymd(2026, 12, 16).unwrap();
        let (entries, ..) = crate::page_state::test_support::check_failing_load(cx, &db, |cx| {
            query(&db, p, today, cx)
        })
        .await;
        assert_eq!(entries.len(), 1);
    }

    /// A document whose load fails shows the load error, not a blank page.
    #[gpui::test]
    async fn a_failed_document_load_is_the_load_error(cx: &mut gpui::TestAppContext) {
        let (db, _dir, _, id) = temp_kb();
        let q = crate::page_state::test_support::check_failing_load(cx, &db, |cx| {
            crate::kbq_ui::load_entry(&db, id, cx)
        })
        .await;
        assert_eq!(q.entry.title, "Alexandre's notes");
    }

    fn memory(db: &crate::db::Db, owner: Owner, title: &str) -> KbId {
        db.lock()
            .kb_create(
                acta_core::store::NewKb {
                    owner,
                    kind: KbKind::Memory,
                    title: title.into(),
                    summary: "One fact.".into(),
                    body: "Alexandre is the sample name.".into(),
                    from_file: false,
                },
                acta_core::model::Author::Claude,
            )
            .unwrap()
    }

    fn draw<'a>(
        cx: &'a mut gpui::TestAppContext,
        db: &crate::db::Db,
        project: ProjectId,
        size: (f32, f32),
    ) -> ui::fitted::test_support::Drawn<'a, KnowledgePage> {
        ui::fitted::test_support::draw(cx, size, |window, cx| {
            let ws = cx.new(|cx| Workspace::new(db.clone(), cx));
            KnowledgePage::new(ws, project, Filters::default(), window, cx)
        })
    }

    #[gpui::test]
    fn the_reader_follows_the_focused_row(cx: &mut gpui::TestAppContext) {
        let (db, _dir, p, first) = temp_kb();
        let second = memory(&db, Owner::Project(p), "Sample data");
        for size in [(1180., 840.), (1660., 1020.)] {
            let drawn = draw(cx, &db, p, size);
            let page = drawn.page.clone();
            let cx = drawn.cx;
            let (ids, shown) = page.read_with(cx, |page, _| {
                assert_eq!(
                    page.fit.borrow().shown(),
                    [vec!["knowledge.list"], vec!["knowledge.reader"]]
                );
                (page.row_ids.clone(), page.selected)
            });
            assert_eq!(ids.len(), 2);
            assert!(ids.contains(&first) && ids.contains(&second));
            // The first row shows without a click, then the focused one, in
            // a reader of its own.
            assert_eq!(shown, Some(ids[0]));
            page.update_in(cx, |page, window, cx| page.focus_entry(ids[1], window, cx));
            cx.run_until_parked();
            page.read_with(cx, |page, cx| {
                assert_eq!(page.selected, Some(ids[1]));
                let reader = page.reader().unwrap().read(cx);
                assert_eq!(reader.entry.as_ref().map(|e| e.id), Some(ids[1]));
                assert_eq!(page.open_memory, None);
            });
        }
    }

    #[gpui::test]
    fn a_deleted_entry_gives_its_place_in_the_reader_to_the_next(cx: &mut gpui::TestAppContext) {
        let (db, _dir, p, _) = temp_kb();
        memory(&db, Owner::Project(p), "Sample data");
        let drawn = draw(cx, &db, p, (1180., 840.));
        let page = drawn.page.clone();
        let cx = drawn.cx;
        for left in [1, 0] {
            let reader = page.read_with(cx, |page, _| page.reader().cloned().unwrap());
            reader.update(cx, |reader, cx| reader.delete(cx));
            cx.run_until_parked();
            page.read_with(cx, |page, _| {
                assert_eq!(page.row_ids.len(), left);
                // The empty state stands alone, without a reader.
                assert_eq!(page.selected, page.row_ids.first().copied());
            });
        }
    }

    /// A kept draft of `id`, typed over its revision `base`.
    fn keep_draft(db: &crate::db::Db, id: KbId, body: &str, base: Option<i64>) {
        let key = crate::resume::draft_key_of(&id.to_string(), crate::resume::DraftField::Doc);
        let draft = crate::resume::encode_doc(&crate::resume::DocDraft {
            title: "Alexandre's notes".into(),
            summary: "How the store is laid out.".into(),
            body: body.into(),
            base,
        });
        db.lock().set_local_value(&key, Some(&draft)).unwrap();
    }

    /// Another process saves `body` as the next revision of `id`.
    fn written_elsewhere(db: &crate::db::Db, id: KbId, body: &str) {
        db.lock()
            .kb_update(
                id,
                KbUpdate {
                    expected_rev: None,
                    title: None,
                    summary: None,
                    edit: KbEdit::Body(body.into()),
                },
                Author::Claude,
            )
            .unwrap();
    }

    /// A draft kept on the first match opens in the reader; the search goes
    /// on typing.
    #[gpui::test]
    fn a_kept_draft_in_the_reader_leaves_the_keyboard_alone(cx: &mut gpui::TestAppContext) {
        let (db, _dir, p, id) = temp_kb();
        keep_draft(&db, id, "Text, more of it.", Some(1));
        let drawn = ui::fitted::test_support::draw(cx, (1180., 840.), |window, cx| {
            let ws = cx.new(|cx| Workspace::new(db.clone(), cx));
            let page = KnowledgePage::new(ws, p, Filters::default(), window, cx);
            page.search.update(cx, |s, cx| s.focus(window, cx));
            page
        });
        let page = drawn.page.clone();
        page.update_in(drawn.cx, |page, window, cx| {
            let reader = page.reader().unwrap().clone();
            assert!(reader.read(cx).editing());
            assert!(page.search.read(cx).focus_handle(cx).is_focused(window));
            // The page given the keyboard gives it to the open editor.
            let group = cx.focus_handle();
            let editor = page.take_keyboard(group, window, cx);
            window.focus(&editor, cx);
            assert!(page.take_focus.is_none());
            assert!(reader.read(cx).focus.contains_focused(window, cx));
            let body = reader.read(cx).body.clone().unwrap();
            assert!(body.read(cx).focus_handle(cx).is_focused(window));
        });
    }

    /// An entry on show before its row had the keyboard keeps its dot, and
    /// loses it when the row gets it.
    #[gpui::test]
    fn the_unread_dot_goes_when_the_row_shown_gets_the_keyboard(cx: &mut gpui::TestAppContext) {
        let (db, _dir, p, _) = temp_kb();
        let drawn = ui::fitted::test_support::draw(cx, (1180., 840.), |window, cx| {
            let ws = cx.new(|cx| Workspace::new(db.clone(), cx));
            ws.update(cx, |ws, cx| ws.reload(cx));
            KnowledgePage::new(ws, p, Filters::default(), window, cx)
        });
        let page = drawn.page.clone();
        let cx = drawn.cx;
        let first = page.read_with(cx, |page, _| page.selected.unwrap());
        written_elsewhere(&db, first, "Written by Claude Code.");
        page.update(cx, |page, cx| page.ws.update(cx, |ws, cx| ws.reload(cx)));
        cx.run_until_parked();
        let unread = |page: &KnowledgePage, cx: &App| page.ws.read(cx).is_unread(Record::Kb(first));
        page.read_with(cx, |page, cx| assert!(unread(page, cx)));
        page.update_in(cx, |page, window, cx| page.focus_entry(first, window, cx));
        cx.run_until_parked();
        page.read_with(cx, |page, cx| {
            assert_eq!(page.selected, Some(first));
            assert!(!unread(page, cx));
        });
    }

    /// The entry under an open editor is deleted: the editor stays with its
    /// text and the deleted notice, the last entry's too; closing it goes
    /// on to the next.
    #[gpui::test]
    fn an_open_editor_outlives_its_entry(cx: &mut gpui::TestAppContext) {
        for others in [0, 1] {
            let (db, _dir, p, id) = temp_kb();
            for _ in 0..others {
                memory(&db, Owner::Project(p), "Sample data");
            }
            let drawn = draw(cx, &db, p, (1180., 840.));
            let page = drawn.page.clone();
            let cx = drawn.cx;
            page.update_in(cx, |page, window, cx| page.focus_entry(id, window, cx));
            cx.run_until_parked();
            let reader = page.read_with(cx, |page, _| page.reader().cloned().unwrap());
            reader.update_in(cx, |reader, window, cx| {
                reader.start_edit(window, cx);
                let body = reader.body.clone().unwrap();
                body.update(cx, |b, cx| b.set_value("Typed.", window, cx));
                let ws = reader.ws.clone();
                ws.update(cx, |ws, cx| ws.delete(Record::Kb(id), Some(p), cx));
            });
            cx.run_until_parked();
            page.read_with(cx, |page, cx| {
                assert_eq!(page.row_ids.len(), others);
                assert_eq!(page.selected, Some(id));
                assert_eq!(page.reader(), Some(&reader));
                assert_eq!(page.fit.borrow().shown().len(), 2);
                let reader = reader.read(cx);
                assert!(reader.editing() && reader.gone);
                assert_eq!(reader.body.as_ref().unwrap().read(cx).value(), "Typed.");
            });
            reader.update_in(cx, |reader, window, cx| {
                let t = cx.global::<Tokens>().clone();
                assert!(reader.gone_notice(Locale::En, &t, cx).is_some());
                assert!(!reader.can_save(cx));
                reader.restore_entry(window, cx);
            });
            cx.run_until_parked();
            reader.update_in(cx, |reader, window, cx| {
                assert!(!reader.gone && reader.can_save(cx));
                let ws = reader.ws.clone();
                ws.update(cx, |ws, cx| ws.delete(Record::Kb(id), Some(p), cx));
                reader.cancel(window, cx);
            });
            cx.run_until_parked();
            page.read_with(cx, |page, _| {
                assert_eq!(page.selected, page.row_ids.first().copied());
                assert_ne!(page.selected, Some(id));
            });
        }
    }

    /// Under 520 of list, a row is two lines and 52 high (its region's
    /// width, not the page's).
    #[gpui::test]
    fn a_narrow_list_region_takes_two_line_rows(cx: &mut gpui::TestAppContext) {
        let (db, _dir, p, _) = temp_kb();
        memory(&db, Owner::Project(p), "Sample data");
        for (size, height) in [((980., 840.), 52.), ((1180., 840.), 32.)] {
            let drawn = draw(cx, &db, p, size);
            drawn.page.read_with(drawn.cx, |page, _| {
                let row = page.list.bounds_for_item(1).unwrap();
                assert_eq!(crate::zoom::eff(row.size.height), height, "{size:?}");
                assert_eq!(page.list.logical_scroll_top().item_ix, 0);
            });
        }
    }

    #[gpui::test]
    fn a_narrow_knowledge_base_is_the_list_alone(cx: &mut gpui::TestAppContext) {
        let (db, _dir, p, _) = temp_kb();
        draw(cx, &db, p, (700., 840.))
            .page
            .read_with(cx, |page, _| assert!(page.reader().is_none()));
    }

    #[test]
    fn the_reader_keeps_its_entry_until_a_row_or_its_loss_says_otherwise() {
        let ids: Vec<KbId> = [1, 2, 3].map(KbId).to_vec();
        let gone = Some(KbId(9));
        // Nothing yet: the first row; a focused row wins.
        assert_eq!(reader_item(&ids, None, None, false, false, 0), Some(ids[0]));
        assert_eq!(
            reader_item(&ids, Some(ids[2]), Some(ids[1]), true, true, 0),
            Some(ids[2])
        );
        // Still listed, or its editor open, or nothing listed: it stays.
        assert_eq!(
            reader_item(&ids, None, Some(ids[1]), true, false, 0),
            Some(ids[1])
        );
        assert_eq!(reader_item(&ids, None, gone, true, true, 2), gone);
        assert_eq!(reader_item(&[], None, gone, true, false, 2), gone);
        // Filtered out: the first row. Deleted: the row in its place.
        assert_eq!(reader_item(&ids, None, gone, true, false, 2), Some(ids[0]));
        assert_eq!(reader_item(&ids, None, gone, false, false, 2), Some(ids[2]));
        assert_eq!(reader_item(&ids, None, gone, false, false, 7), Some(ids[2]));
        // Deleted under its open editor: it stays, with what was typed.
        assert_eq!(reader_item(&ids, None, gone, false, true, 2), gone);
        assert_eq!(reader_item(&[], None, gone, false, true, 0), gone);
        assert_eq!(reader_item(&[], None, gone, false, false, 0), None);
    }

    #[test]
    fn the_heading_being_read_is_the_last_one_above_the_line() {
        let tops = [Some(-300.), Some(-20.), Some(24.), None, Some(400.)];
        assert_eq!(heading_at(&tops, 25.), Some(2));
        assert_eq!(heading_at(&tops, 0.), Some(1));
        assert_eq!(heading_at(&[Some(80.)], 25.), None);
        assert_eq!(line_start("a\r\nb\nc", 2), 5);
        assert_eq!(line_start("a", 3), 1);
    }

    /// The regions of `id`'s page in a group of `size`.
    fn doc_regions(
        cx: &mut gpui::TestAppContext,
        db: &crate::db::Db,
        id: KbId,
        size: (f32, f32),
    ) -> Vec<Vec<ui::fitted::RegionKey>> {
        let drawn = ui::fitted::test_support::draw(cx, size, |_, cx| {
            let ws = cx.new(|cx| Workspace::new(db.clone(), cx));
            DocPage::open(ws, id, cx)
        });
        drawn
            .page
            .read_with(drawn.cx, |page, _| page.fit.borrow().shown())
    }

    #[gpui::test]
    fn a_document_shows_its_contents_and_history_beside_its_body(cx: &mut gpui::TestAppContext) {
        let (db, _dir, p, _) = temp_kb();
        let id = db
            .lock()
            .kb_create(
                acta_core::store::NewKb {
                    owner: Owner::Project(p),
                    kind: KbKind::Document,
                    title: "Architecture".into(),
                    summary: "Where things live.".into(),
                    body: "Intro.\n\n## Crates\n\nText.\n\n## Storage\n\nText.".into(),
                    from_file: false,
                },
                acta_core::model::Author::Human,
            )
            .unwrap();
        assert_eq!(
            doc_regions(cx, &db, id, (1180., 840.)),
            [
                vec!["document.body"],
                vec![
                    "document.properties",
                    "document.contents",
                    "document.history"
                ]
            ]
        );
        assert_eq!(
            doc_regions(cx, &db, id, (1660., 1020.)),
            [
                vec!["document.contents"],
                vec!["document.body"],
                vec!["document.properties", "document.history"]
            ]
        );
        assert!(doc_regions(cx, &db, id, (700., 840.)).is_empty());
    }

    /// The page of `id`, fitted in a group of `size`.
    fn draw_doc<'a>(
        cx: &'a mut gpui::TestAppContext,
        db: &crate::db::Db,
        id: KbId,
        size: (f32, f32),
    ) -> ui::fitted::test_support::Drawn<'a, DocPage> {
        ui::fitted::test_support::draw(cx, size, |_, cx| {
            let ws = cx.new(|cx| Workspace::new(db.clone(), cx));
            DocPage::open(ws, id, cx)
        })
    }

    /// A draft typed over revision 1, taken up again when revision 2 is
    /// there: Save meets the conflict and writes over nothing.
    #[gpui::test]
    fn a_kept_draft_never_overwrites_a_newer_revision(cx: &mut gpui::TestAppContext) {
        for (base, conflict) in [(Some(1), true), (None, false)] {
            let (db, _dir, _, id) = temp_kb();
            keep_draft(&db, id, "Typed by Alexandre.", base);
            written_elsewhere(&db, id, "Written by Claude Code.");
            let drawn = draw_doc(cx, &db, id, (1180., 840.));
            let page = drawn.page.clone();
            let cx = drawn.cx;
            page.update_in(cx, |page, window, cx| {
                assert!(page.editing());
                assert_eq!(page.edit_base, base.or(Some(2)));
                page.save(window, cx);
            });
            cx.run_until_parked();
            page.read_with(cx, |page, _| {
                assert_eq!(page.conflict.as_ref().map(|c| c.rev), conflict.then_some(2));
                assert_eq!(page.editing(), conflict);
            });
            let stored = db.lock().kb_entry(id).unwrap();
            // A draft that did not say saves as it did before.
            assert_eq!(stored.rev, if conflict { 2 } else { 3 });
        }
    }

    /// A draft reopened by a second reader of the entry, which never had the
    /// keyboard: Cancel and Save drop it for good.
    #[gpui::test]
    fn a_draft_left_in_one_reader_goes_from_the_next(cx: &mut gpui::TestAppContext) {
        let (db, _dir, p, other) = temp_kb();
        // Ids of their own, as in `the_draft_written_holds_its_base`.
        let ids: Vec<_> = (0..120)
            .map(|_| memory(&db, Owner::Project(p), "Sample data"))
            .collect();
        let drawn = draw(cx, &db, p, (1180., 840.));
        let page = drawn.page.clone();
        let cx = drawn.cx;
        // The last one leaves before its save has ended.
        for (n, save, wait) in [(117, false, true), (118, true, true), (119, true, false)] {
            let id = ids[n];
            let show = |cx: &mut gpui::VisualTestContext, id| {
                page.update_in(cx, |page, window, cx| page.focus_entry(id, window, cx));
                cx.executor()
                    .advance_clock(crate::drafts::DELAY + std::time::Duration::from_millis(1));
                cx.run_until_parked();
                page.read_with(cx, |page, _| page.reader().cloned().unwrap())
            };
            let first = show(cx, id);
            first.update_in(cx, |reader, window, cx| {
                reader.start_edit(window, cx);
                let body = reader.body.clone().unwrap();
                body.update(cx, |b, cx| b.set_value("Typed.", window, cx));
                // As the editor hearing that it has the keyboard, which only
                // an active window's does.
                reader.claim_doc_draft(cx);
                reader.write_doc_draft(cx);
            });
            drop(first);
            assert!(!show(cx, other).read_with(cx, |r, _| r.editing()));
            let second = show(cx, id);
            second.update_in(cx, |reader, window, cx| {
                assert_eq!(reader.body.as_ref().unwrap().read(cx).value(), "Typed.");
                if save {
                    reader.save(window, cx);
                } else {
                    reader.cancel(window, cx);
                }
            });
            drop(second);
            if wait {
                cx.run_until_parked();
            }
            show(cx, other);
            let third = show(cx, id);
            third.read_with(cx, |reader, _| {
                assert!(!reader.editing(), "save: {save}, wait: {wait}")
            });
            let body = db.lock().kb_entry(id).unwrap().body;
            assert_eq!(body == "Typed.", save);
        }
    }

    /// The entry is open in another group, whose editor had the keyboard
    /// last: Cancel here still drops the draft.
    #[gpui::test]
    fn cancel_drops_a_draft_another_open_page_owned(cx: &mut gpui::TestAppContext) {
        let (db, _dir, p, _) = temp_kb();
        let ids: Vec<_> = (0..125)
            .map(|_| memory(&db, Owner::Project(p), "Sample data"))
            .collect();
        let id = ids[124];
        keep_draft(&db, id, "Typed.", Some(1));
        let drawn = draw_doc(cx, &db, id, (1180., 840.));
        let page = drawn.page.clone();
        let cx = drawn.cx;
        let key = page.read_with(cx, |page, _| page.doc_draft_key().unwrap());
        crate::drafts::claim(&key, u64::MAX);
        page.update_in(cx, |page, window, cx| {
            assert!(page.editing());
            page.cancel(window, cx);
        });
        cx.run_until_parked();
        assert_eq!(db.lock().local_value(&key).unwrap(), None);
    }

    /// The entry was loaded before its draft was left elsewhere: Edit opens
    /// on the draft, over the revision it was typed on.
    #[gpui::test]
    fn edit_opens_on_the_draft_left_since_the_load(cx: &mut gpui::TestAppContext) {
        let (db, _dir, p, _) = temp_kb();
        let ids: Vec<_> = (0..150)
            .map(|_| memory(&db, Owner::Project(p), "Sample data"))
            .collect();
        let id = ids[149];
        let drawn = draw_doc(cx, &db, id, (1180., 840.));
        let page = drawn.page.clone();
        let cx = drawn.cx;
        keep_draft(&db, id, "Typed.", Some(1));
        page.update_in(cx, |page, window, cx| {
            assert!(!page.editing());
            page.start_edit(window, cx);
        });
        cx.run_until_parked();
        page.read_with(cx, |page, cx| {
            assert_eq!(page.typed_doc(cx).body, "Typed.");
            assert_eq!(page.edit_base, Some(1));
        });
    }

    /// The other editor still holds the draft Edit opened on: Cancel leaves
    /// it kept.
    #[gpui::test]
    fn cancel_leaves_the_draft_an_open_editor_typed_first(cx: &mut gpui::TestAppContext) {
        let (db, _dir, p, _) = temp_kb();
        let ids: Vec<_> = (0..152)
            .map(|_| memory(&db, Owner::Project(p), "Sample data"))
            .collect();
        let id = ids[151];
        let drawn = draw_doc(cx, &db, id, (1180., 840.));
        let page = drawn.page.clone();
        let cx = drawn.cx;
        let ws = page.read_with(cx, |page, _| page.ws.clone());
        let other = cx.update(|_, cx| cx.new(|cx| DocPage::open(ws, id, cx)));
        cx.run_until_parked();
        let settle = |cx: &mut gpui::VisualTestContext| {
            cx.executor()
                .advance_clock(crate::drafts::DELAY + std::time::Duration::from_millis(1));
            cx.run_until_parked();
        };
        other.update_in(cx, |other, window, cx| {
            other.start_edit(window, cx);
            other.claim_doc_draft(cx);
            let body = other.body.clone().unwrap();
            body.update(cx, |b, cx| b.set_value("Typed.", window, cx));
        });
        settle(cx);
        page.update_in(cx, |page, window, cx| {
            page.start_edit(window, cx);
            page.claim_doc_draft(cx);
        });
        settle(cx);
        page.update_in(cx, |page, window, cx| {
            assert_eq!(page.typed_doc(cx).body, "Typed.");
            page.cancel(window, cx);
        });
        settle(cx);
        let key = page.read_with(cx, |page, _| page.doc_draft_key().unwrap());
        assert!(db.lock().local_value(&key).unwrap().is_some());
        drop(other);
    }

    /// The entry is edited in two groups: Cancel or Save in one keeps what
    /// was typed in the other, closed or not.
    #[gpui::test]
    fn the_other_editor_keeps_the_draft_it_typed(cx: &mut gpui::TestAppContext) {
        let (db, _dir, p, _) = temp_kb();
        let ids: Vec<_> = (0..134)
            .map(|_| memory(&db, Owner::Project(p), "Sample data"))
            .collect();
        let cases = [(false, false), (false, true), (true, false), (true, true)];
        for ((save, closed), id) in cases.into_iter().zip(&ids[130..]) {
            let drawn = draw_doc(cx, &db, *id, (1180., 840.));
            let page = drawn.page.clone();
            let cx = drawn.cx;
            page.update_in(cx, |page, window, cx| page.start_edit(window, cx));
            let ws = page.read_with(cx, |page, _| page.ws.clone());
            let other = cx.update(|_, cx| cx.new(|cx| DocPage::open(ws, *id, cx)));
            cx.run_until_parked();
            other.update_in(cx, |other, window, cx| {
                other.start_edit(window, cx);
                other.claim_doc_draft(cx);
                let body = other.body.clone().unwrap();
                body.update(cx, |b, cx| b.set_value("Typed.", window, cx));
            });
            cx.run_until_parked();
            let key = page.read_with(cx, |page, _| page.doc_draft_key().unwrap());
            let other = (!closed).then_some(other);
            cx.run_until_parked();
            page.update_in(cx, |page, window, cx| {
                // Its editor had the keyboard last.
                page.claim_doc_draft(cx);
                if save {
                    page.save(window, cx);
                } else {
                    page.cancel(window, cx);
                }
            });
            cx.executor()
                .advance_clock(crate::drafts::DELAY + std::time::Duration::from_millis(1));
            cx.run_until_parked();
            page.read_with(cx, |page, _| assert!(!page.editing()));
            let kept = db.lock().local_value(&key).unwrap();
            let kept = kept.and_then(|raw| crate::resume::decode_doc(&raw));
            assert_eq!(
                kept.map(|d| d.body).as_deref(),
                Some("Typed."),
                "save: {save}, closed: {closed}"
            );
            drop(other);
        }
    }

    /// An entry typed in the reader and opened in its own tab, which shows
    /// the draft: once the reader has another entry, Cancel and Save in the
    /// tab drop it.
    #[gpui::test]
    fn a_draft_shown_while_its_editor_was_open_goes_after_it(cx: &mut gpui::TestAppContext) {
        let (db, _dir, p, elsewhere) = temp_kb();
        // Ids of their own, as in `the_draft_written_holds_its_base`.
        let ids: Vec<_> = (0..142)
            .map(|_| memory(&db, Owner::Project(p), "Sample data"))
            .collect();
        let drawn = draw(cx, &db, p, (1180., 840.));
        let page = drawn.page.clone();
        let cx = drawn.cx;
        let settle = |cx: &mut gpui::VisualTestContext| {
            cx.executor()
                .advance_clock(crate::drafts::DELAY + std::time::Duration::from_millis(1));
            cx.run_until_parked();
        };
        for (save, id) in [(false, ids[140]), (true, ids[141])] {
            page.update_in(cx, |page, window, cx| page.focus_entry(id, window, cx));
            cx.run_until_parked();
            let reader = page.read_with(cx, |page, _| page.reader().cloned().unwrap());
            reader.update_in(cx, |reader, window, cx| {
                reader.start_edit(window, cx);
                reader.claim_doc_draft(cx);
                let body = reader.body.clone().unwrap();
                body.update(cx, |b, cx| b.set_value("Typed.", window, cx));
            });
            drop(reader);
            settle(cx);
            let ws = page.read_with(cx, |page, _| page.ws.clone());
            let tab = cx.update(|_, cx| cx.new(|cx| DocPage::open(ws, id, cx)));
            cx.run_until_parked();
            // As its first frame does.
            tab.update_in(cx, |tab, window, cx| {
                tab.restore_kept(window, cx);
                assert_eq!(tab.body.as_ref().unwrap().read(cx).value(), "Typed.");
            });
            page.update_in(cx, |page, window, cx| {
                page.focus_entry(elsewhere, window, cx)
            });
            settle(cx);
            tab.update_in(cx, |tab, window, cx| {
                if save {
                    tab.save(window, cx);
                } else {
                    tab.cancel(window, cx);
                }
            });
            settle(cx);
            let key = tab.read_with(cx, |tab, _| {
                assert!(!tab.editing());
                tab.doc_draft_key().unwrap()
            });
            assert_eq!(db.lock().local_value(&key).unwrap(), None, "save: {save}");
        }
    }

    /// A draft that says what the entry now says is no draft.
    #[gpui::test]
    fn a_draft_identical_to_the_entry_is_dropped(cx: &mut gpui::TestAppContext) {
        let (db, _dir, _, id) = temp_kb();
        keep_draft(&db, id, "Typed by Alexandre.", Some(1));
        db.lock()
            .kb_update(
                id,
                KbUpdate {
                    expected_rev: None,
                    title: Some("Alexandre's notes".into()),
                    summary: Some("How the store is laid out.".into()),
                    edit: KbEdit::Body("Typed by Alexandre.".into()),
                },
                Author::Human,
            )
            .unwrap();
        let drawn = draw_doc(cx, &db, id, (1180., 840.));
        drawn.page.read_with(drawn.cx, |page, _| {
            assert!(!page.editing());
            let key = page.doc_draft_key().unwrap();
            assert_eq!(db.lock().local_value(&key).unwrap(), None);
        });
    }

    /// The reader goes with the keyboard in it: the row now shown takes it,
    /// or the page when nothing is listed, until a row comes back.
    #[gpui::test]
    fn the_keyboard_outlives_the_reader(cx: &mut gpui::TestAppContext) {
        let (db, _dir, p, _) = temp_kb();
        memory(&db, Owner::Project(p), "Sample data");
        let drawn = draw(cx, &db, p, (1180., 840.));
        let page = drawn.page.clone();
        let cx = drawn.cx;
        let on_row = |cx: &mut gpui::VisualTestContext| {
            page.update_in(cx, |page, window, _| {
                let at = page
                    .row_ids
                    .iter()
                    .position(|id| Some(*id) == page.selected);
                at.is_some_and(|at| page.row_focus[at].is_focused(window))
            })
        };
        let mut gone = None;
        for left in [1, 0] {
            let reader = page.read_with(cx, |page, _| page.reader().cloned().unwrap());
            reader.update_in(cx, |reader, window, cx| {
                window.focus(&reader.focus, cx);
                gone = reader.id;
                // The first under its open editor, then Cancel.
                if left == 1 {
                    reader.start_edit(window, cx);
                }
                reader.delete(cx);
            });
            cx.run_until_parked();
            if left == 1 {
                reader.update_in(cx, |reader, window, cx| reader.cancel(window, cx));
                cx.run_until_parked();
            }
            page.read_with(cx, |page, _| {
                assert_eq!(page.row_ids.len(), left);
                assert_ne!(page.selected, gone);
            });
            assert_eq!(on_row(cx), left == 1);
        }
        page.update_in(cx, |page, window, _| assert!(page.focus.is_focused(window)));
        page.update(cx, |page, cx| {
            page.ws.update(cx, |ws, cx| {
                ws.restore(Record::Kb(gone.unwrap()), Some(p), None, cx)
                    .detach()
            })
        });
        cx.run_until_parked();
        assert!(on_row(cx));
    }

    /// What the editor writes as its draft says what it was typed over.
    #[gpui::test]
    fn the_draft_written_holds_its_base(cx: &mut gpui::TestAppContext) {
        let (db, _dir, p, _) = temp_kb();
        // An id of its own: every test's store counts from 1, and the drafts
        // know their editors by record across the process.
        let ids: Vec<_> = (0..90)
            .map(|_| memory(&db, Owner::Project(p), "Sample data"))
            .collect();
        let id = ids[89];
        written_elsewhere(&db, id, "Second.");
        let drawn = draw_doc(cx, &db, id, (1180., 840.));
        let page = drawn.page.clone();
        let cx = drawn.cx;
        page.update_in(cx, |page, window, cx| {
            page.start_edit(window, cx);
            page.body
                .clone()
                .unwrap()
                .update(cx, |b, cx| b.set_value("Typed.", window, cx));
            page.write_doc_draft(cx);
        });
        cx.executor()
            .advance_clock(crate::drafts::DELAY + std::time::Duration::from_millis(1));
        cx.run_until_parked();
        let key = page.read_with(cx, |page, _| page.doc_draft_key().unwrap());
        let kept = db.lock().local_value(&key).unwrap().unwrap();
        let kept = crate::resume::decode_doc(&kept).unwrap();
        assert_eq!((kept.body.as_str(), kept.base), ("Typed.", Some(2)));
    }

    /// A first heading typed, or written elsewhere, moves nothing until the
    /// next act of the layout.
    #[gpui::test]
    fn a_first_heading_waits_for_an_act_to_take_its_column(cx: &mut gpui::TestAppContext) {
        let two = [
            vec!["document.body"],
            vec!["document.properties", "document.history"],
        ];
        let (db, _dir, _, id) = temp_kb();
        let mut drawn = draw_doc(cx, &db, id, (1660., 1020.));
        let page = drawn.page.clone();
        let shown = |cx: &mut gpui::VisualTestContext| {
            page.read_with(cx, |page, _| page.fit.borrow().shown())
        };
        page.update_in(drawn.cx, |page, window, cx| {
            page.start_edit(window, cx);
            let body = page.body.clone().unwrap();
            body.update(cx, |b, cx| b.set_value("## First\n\nText.", window, cx));
            cx.notify();
        });
        drawn.cx.run_until_parked();
        assert_eq!(shown(drawn.cx), two);
        page.update_in(drawn.cx, |page, window, cx| page.cancel(window, cx));
        written_elsewhere(&db, id, "## First\n\nText.");
        page.update(drawn.cx, |page, cx| {
            page.ws.update(cx, |ws, cx| ws.reload(cx))
        });
        drawn.cx.run_until_parked();
        assert_eq!(shown(drawn.cx), two);
        drawn.resize(1700., 1020.);
        assert_eq!(shown(drawn.cx)[0], ["document.contents"]);
        assert_eq!(shown(drawn.cx).len(), 3);
    }

    /// Two columns or none for a while are acts too: back at its size, the
    /// page takes the columns its content now calls for.
    #[gpui::test]
    fn the_columns_are_chosen_again_after_a_narrower_page(cx: &mut gpui::TestAppContext) {
        for away in [1180., 700.] {
            let (db, _dir, _, id) = temp_kb();
            let mut drawn = draw_doc(cx, &db, id, (1660., 1020.));
            let page = drawn.page.clone();
            let columns = |cx: &mut gpui::VisualTestContext| {
                page.read_with(cx, |page, _| page.fit.borrow().shown().len())
            };
            assert_eq!(columns(drawn.cx), 2);
            drawn.resize(away, 1020.);
            written_elsewhere(&db, id, "## First\n\nText.");
            page.update(drawn.cx, |page, cx| {
                page.ws.update(cx, |ws, cx| ws.reload(cx))
            });
            drawn.cx.run_until_parked();
            drawn.resize(1660., 1020.);
            assert_eq!(columns(drawn.cx), 3, "from {away}");
        }
    }

    /// A failed reload never takes the place of an open editor.
    #[gpui::test]
    fn a_failed_reload_leaves_an_open_editor(cx: &mut gpui::TestAppContext) {
        let (db, _dir, _, id) = temp_kb();
        let drawn = draw_doc(cx, &db, id, (1180., 840.));
        let page = drawn.page.clone();
        page.update_in(drawn.cx, |page, window, cx| {
            let t = cx.global::<Tokens>().clone();
            let failed: acta_core::Result<()> = Err(acta_core::Error::NotFound("test".into()));
            page.load.answer("document", failed);
            assert!(page.stand_in(Locale::En, &t, cx).is_some());
            page.start_edit(window, cx);
            assert!(page.stand_in(Locale::En, &t, cx).is_none());
        });
    }

    /// A revision opens at its top, with its notice and Restore; the text
    /// comes back where it was being read; a heading chosen meanwhile is
    /// reached in the text laid out again.
    #[gpui::test]
    fn a_revision_opens_at_its_top_and_the_text_keeps_its_place(cx: &mut gpui::TestAppContext) {
        let (db, _dir, _, id) = temp_kb();
        let section = |i: usize| format!("## Part {i}\n\n{}", "Line.\n\n".repeat(20));
        written_elsewhere(&db, id, &(0..8).map(section).collect::<String>());
        let drawn = draw_doc(cx, &db, id, (1180., 840.));
        let page = drawn.page.clone();
        let cx = drawn.cx;
        let read = gpui::point(px(0.), px(-900.));
        let offset =
            |cx: &mut gpui::VisualTestContext| page.read_with(cx, |page, _| page.scroll.offset().y);
        page.update(cx, |page, cx| {
            page.scroll.set_offset(read);
            cx.notify();
        });
        cx.run_until_parked();
        assert_eq!(offset(cx), read.y);
        // Again once revision 2 is there: loading it clamps the scroll too.
        for rev in [2, 2, 1] {
            page.update(cx, |page, cx| {
                page.scroll.set_offset(read);
                page.open_history();
                page.select_revision(rev, cx);
                cx.notify();
            });
            cx.run_until_parked();
            assert_eq!(offset(cx), px(0.), "revision {rev}");
        }
        page.update(cx, |page, cx| {
            page.leave_history();
            cx.notify();
        });
        cx.run_until_parked();
        assert_eq!(offset(cx), read.y);

        // From a short revision, whose layout says nothing of the text's.
        page.update(cx, |page, cx| {
            page.open_history();
            page.select_revision(1, cx);
            page.headings.borrow_mut().fill(None);
            cx.notify();
        });
        cx.run_until_parked();
        page.update_in(cx, |page, window, cx| page.show_heading(4, 0, window, cx));
        cx.run_until_parked();
        page.update(cx, |_, cx| cx.notify());
        cx.run_until_parked();
        page.read_with(cx, |page, _| {
            assert_eq!(page.mode, Mode::Read);
            let top = page.headings.borrow()[4].unwrap().top() - page.scroll.bounds().top();
            assert_eq!(crate::zoom::eff(top), ui::REVEAL_MARGIN);
            assert_eq!(page.current_heading(), Some(4));
        });
    }

    /// Nothing to list in Contents: no region, and two columns at any width.
    #[gpui::test]
    fn a_document_without_headings_has_no_contents(cx: &mut gpui::TestAppContext) {
        let (db, _dir, _, id) = temp_kb();
        assert_eq!(
            doc_regions(cx, &db, id, (1660., 1020.)),
            [
                vec!["document.body"],
                vec!["document.properties", "document.history"]
            ]
        );
    }

    #[test]
    fn a_summary_over_120_characters_blocks_save() {
        assert_eq!(SUMMARY_MAX, 120);
        let at = "é".repeat(120);
        assert_eq!(save_blocked("Alexandre's notes", &at), None);
        // Counted as Save stores it, trimmed.
        assert_eq!(
            save_blocked("Alexandre's notes", &format!("  {at} \n")),
            None
        );
        let over = format!("{at}x");
        assert_eq!(
            save_blocked("Alexandre's notes", &over),
            Some(Key::DocSummaryTooLong)
        );
        assert_eq!(save_blocked(" ", "Short"), Some(Key::DocNeeds));
        assert_eq!(save_blocked("Title", "  "), Some(Key::DocNeeds));
    }

    #[test]
    fn the_first_version_reads_created() {
        let label = |change, kind| DocPage::change_label(Locale::En, change, None, kind);
        assert_eq!(label(ChangeKind::Created, KbKind::Document), "Created");
        assert_eq!(
            DocPage::change_label(Locale::Fr, ChangeKind::Created, None, KbKind::Memory),
            "Créée"
        );
        assert_eq!(label(ChangeKind::Edited, KbKind::Document), "Edited");
        assert_eq!(
            label(ChangeKind::CreatedFromFile, KbKind::Memory),
            "Created from file"
        );
    }
}
