//! The knowledge base page of a project and the document reading view,
//! with its editor and history (docs/design/components-knowledge.md 5;
//! screens.md 8.7, 8.10).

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
    InteractiveElement, IntoElement, ParentElement, Render, StatefulInteractiveElement, Styled,
    Subscription, Task, Window, div,
};

use crate::diff::{self, Change};
use crate::i18n::{Arg, Key, KeyName, Locale, number, text, tr};
use crate::icons::{Icon, icon};
use crate::kb_model::{self, Chip, Filters};
use crate::kbq_model::by_kind;
use crate::markdown_view;
use crate::menu;
use crate::page_state::{self, Body, PageLoad};
use crate::record_page::PageEvent;
use crate::route::Route;
use crate::settings;
use crate::theme::{RADIUS_SM, Tokens};
use crate::type_scale;
use crate::ui::{self, Variant};
use crate::when;
use crate::workspace::{Undo, Workspace, WriteError};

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

/// What an unfolded memory shows under its row (components-knowledge.md
/// 5): its one notice, inset 32 like the body, then the body and Open.
/// `q` is the entry's quality facts once loaded.
#[allow(clippy::too_many_arguments)]
pub(crate) fn unfolded<T: EventEmitter<PageEvent> + 'static>(
    id: KbId,
    index: usize,
    q: Option<&crate::kbq_ui::EntryQuality>,
    reasons: &[crate::kbq_model::Reason],
    ws: &Entity<Workspace>,
    locale: Locale,
    t: &Tokens,
    cx: &mut Context<T>,
) -> AnyElement {
    let notice = q
        .filter(|q| q.entry.id == id)
        .and_then(|q| crate::kbq_ui::NoticeFacts::of(q, reasons))
        .map(|f| {
            let page = cx.entity().downgrade();
            let on_merged: crate::kbq_ui::OnMerged = std::rc::Rc::new(move |survivor, _, cx| {
                let _ = page.update(cx, |_, cx| cx.emit(PageEvent::EditKb(survivor)));
            });
            crate::kbq_ui::notice_el(&f, ws, on_merged, locale, t, cx)
        });
    let body = q
        .filter(|q| q.entry.id == id)
        .map(|q| q.entry.body.clone())
        .unwrap_or_default();
    div()
        .pl(px(32.))
        .pb(px(8.))
        .flex()
        .flex_col()
        .gap(px(4.))
        .children(notice.map(|n| div().pb(px(8.)).child(n)))
        .child(
            type_scale::READING
                .el()
                .text_color(t.text_primary)
                .child(body),
        )
        .child(
            div().ml(px(-12.)).child(
                ui::button(
                    ("kb-open", index),
                    text(locale, Key::CommonOpen),
                    Variant::Ghost,
                    false,
                    t,
                )
                .on_click(cx.listener(move |_, _, _, cx| cx.emit(PageEvent::Open(Route::Kb(id))))),
            ),
        )
        .into_any_element()
}

/// What the palette offers on a knowledge entry (interaction.md 6.1).
pub(crate) fn focused_kb(
    entry: &KbSummary,
    reasons: &[crate::kbq_model::Reason],
) -> crate::commands::FocusedKb {
    use crate::kbq_model::Reason;
    crate::commands::FocusedKb {
        id: entry.id,
        rev: entry.rev,
        owner: entry.owner,
        memory: entry.kind == KbKind::Memory,
        live: entry.state == acta_core::model::KbState::Live,
        conflict: reasons.iter().find_map(|r| match r {
            Reason::Conflict(id) => Some(*id),
            _ => None,
        }),
        duplicate: reasons.iter().find_map(|r| match r {
            Reason::Duplicate(id) => Some(*id),
            _ => None,
        }),
    }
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
    open_memory: Option<KbId>,
    /// The unfolded memory's notice facts and body, once loaded.
    open_q: Option<crate::kbq_ui::EntryQuality>,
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
    /// Scroll and focus across launches, as a page (interaction.md 6.6).
    keep: Option<crate::page_keep::Keep>,
    focus_first_row: bool,
    seen_revision: u64,
    _load: Task<()>,
    _git: Task<()>,
    _open: Task<()>,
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
            open_memory: None,
            open_q: None,
            as_view,
            chip: None,
            listed: Vec::new(),
            listed_ready: false,
            load: PageLoad::new(),
            flags: Default::default(),
            row_focus: Vec::new(),
            row_ids: Vec::new(),
            keep: (!as_view).then(|| {
                crate::page_keep::Keep::new(crate::route::Route::Knowledge(project).key(), cx)
            }),
            focus_first_row: false,
            seen_revision: 0,
            _load: Task::ready(()),
            _git: Task::ready(()),
            _open: Task::ready(()),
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
                if let Some((entries, inactive, flags)) = page.load.answer("knowledge", loaded) {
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
        if let Some(id) = self.open_memory {
            self.load_open(id, cx);
        }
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

    /// The unfolded memory's notice and body.
    fn load_open(&mut self, id: KbId, cx: &mut Context<Self>) {
        let task = crate::kbq_ui::load_entry(&self.ws.read(cx).db, id, cx);
        self._open = cx.spawn(async move |page, cx| {
            if let Ok(q) = task.await {
                let _ = page.update(cx, |page, cx| {
                    if page.open_memory == Some(q.entry.id) {
                        page.open_q = Some(q);
                    }
                    cx.notify();
                });
            }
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
    pub fn kb_context(&self, window: &Window) -> Option<crate::commands::FocusedKb> {
        let i = self.row_focus.iter().position(|h| h.is_focused(window))?;
        let id = *self.row_ids.get(i)?;
        let entry = self.summary_of(id)?;
        Some(focused_kb(entry, &self.flags.reasons(id)))
    }

    #[cfg(debug_assertions)]
    /// Captures: unfold the first memory row.
    pub fn dev_unfold_first(&mut self, cx: &mut Context<Self>) {
        let first = self.row_ids.iter().copied().find(|id| {
            self.summary_of(*id)
                .is_some_and(|e| e.kind == KbKind::Memory)
        });
        if let Some(id) = first {
            self.open_memory = Some(id);
            self.load_open(id, cx);
            cx.notify();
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
        if let Some(handle) = to.and_then(|i| self.row_focus.get(i)) {
            window.focus(handle, cx);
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
        let button = ui::button(
            match which {
                FilterMenu::Level => "kb-filter-level",
                FilterMenu::Kind => "kb-filter-kind",
                FilterMenu::Author => "kb-filter-author",
            },
            label,
            Variant::Secondary,
            false,
            t,
        )
        .when(set, |this| this.font_weight(gpui::FontWeight::SEMIBOLD))
        .child(icon(Icon::ChevronDown, 12., t.text_tertiary))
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
            let items = choices.into_iter().enumerate().map(|(i, (label, apply))| {
                menu::item(("kb-filter-item", i), None, label, None, false, t).on_click(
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

impl Render for KnowledgePage {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let t = cx.global::<Tokens>().clone();
        let locale = settings::locale(cx);
        let ws = self.ws.read(cx);
        let project_title = owner_name(ws, Owner::Project(self.project));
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
        let scope = if !self.load.answered() {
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
        };
        let names: Vec<(Owner, String)> = {
            let ws = self.ws.read(cx);
            shown
                .iter()
                .map(|(e, _)| (e.owner, owner_name(ws, e.owner)))
                .collect()
        };
        let as_view = self.as_view;
        let mut column = if as_view {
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
                .mt(px(if as_view { 0. } else { 24. }))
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
                .child(self.filter_button(FilterMenu::Level, locale, &t, cx))
                .child(self.filter_button(FilterMenu::Kind, locale, &t, cx))
                .child(self.filter_button(FilterMenu::Author, locale, &t, cx))
                .children(self.chip.map(|chip| self.render_chip(chip, locale, &t, cx)))
                .when(!self.filters.is_default() || self.chip.is_some(), |this| {
                    this.child(
                        ui::button(
                            "kb-clear",
                            text(locale, Key::CommonClear),
                            Variant::Ghost,
                            false,
                            &t,
                        )
                        .on_click(cx.listener(|page, _, _, cx| {
                            page.filters = Filters::default();
                            page.set_chip(None, cx);
                        })),
                    )
                }),
        );
        let unfiltered = !searching && self.chip.is_none() && self.filters.is_default();
        let body = self.load.body(unfiltered && self.entries.is_empty());
        if body == Body::Failed {
            let me = cx.entity().downgrade();
            column = column.child(
                page_state::load_failed("kb", locale, &t, move |_, cx| {
                    let _ = me.update(cx, |page, cx| {
                        page.load.retry(cx);
                        page.reload(cx);
                    });
                })
                .mt(px(24.)),
            );
        } else if body == Body::Opening {
            column = column.child(page_state::opening(locale, &t).mt(px(24.)));
        } else if body == Body::Empty {
            // Unfiltered and empty: the list's one line (components.md 5,
            // Page states).
            column = column.child(
                type_scale::UI
                    .el()
                    .mt(px(24.))
                    .text_color(t.text_tertiary)
                    .child(text(locale, Key::KbEmpty)),
            );
        } else if searching {
            let line = if shown.is_empty() {
                tr(
                    locale,
                    Key::KbNoResults,
                    &[("query", Arg::Text(query.trim()))],
                )
            } else {
                tr(
                    locale,
                    Key::KbResults,
                    &[
                        ("n", Arg::Count(shown.len() as u64)),
                        ("query", Arg::Text(query.trim())),
                    ],
                )
            };
            column = column.child(
                type_scale::SMALL
                    .el()
                    .mt(px(24.))
                    .text_color(t.text_tertiary)
                    .child(line),
            );
        } else if let Some(chip) = self.chip
            && self.listed_ready
            && self.load.answered()
            && shown.is_empty()
        {
            let empty = match chip {
                Chip::ToCheck => Key::KbToCheckEmpty,
                Chip::Inactive => Key::KbInactiveEmpty,
            };
            column = column.child(
                type_scale::UI
                    .el()
                    .mt(px(24.))
                    .text_color(t.text_tertiary)
                    .child(text(locale, empty)),
            );
        }
        let shown = if body == Body::Failed {
            Vec::new()
        } else {
            shown
        };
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
        let rows = groups.iter().map(|(_, e)| e.len()).sum::<usize>();
        while self.row_focus.len() < rows {
            self.row_focus.push(cx.focus_handle());
        }
        self.row_ids = groups
            .iter()
            .flat_map(|(_, e)| e.iter().map(|(x, _)| x.id))
            .collect();
        // The Overview's figure was opened: the first row takes the focus
        // once the chip's list has arrived.
        if self.focus_first_row && self.listed_ready && rows > 0 {
            self.focus_first_row = false;
            window.focus(&self.row_focus[0], cx);
        }
        let ws_entity = self.ws.clone();
        let mut index = 0;
        for (owner, entries) in groups {
            if let Some(owner) = owner {
                let name = names
                    .iter()
                    .find(|(o, _)| *o == owner)
                    .map(|(_, n)| n.clone())
                    .unwrap_or_default();
                let route = owner_route(owner);
                column = column.child(
                    div()
                        .id(("kb-group", index))
                        .mt(px(16.))
                        .flex()
                        .flex_row()
                        .items_center()
                        .justify_between()
                        .h(px(28.))
                        .px(px(8.))
                        .mx(px(-8.))
                        .child(
                            type_scale::SMALL
                                .el()
                                .id(("kb-group-link", index))
                                .text_color(t.text_tertiary)
                                .cursor_pointer()
                                .hover(|s| s.underline())
                                .on_click(
                                    cx.listener(move |_, _, _, cx| cx.emit(PageEvent::Open(route))),
                                )
                                .child(level_label(locale, owner, &name)),
                        )
                        .child(
                            type_scale::SMALL
                                .el()
                                .font_features(type_scale::tabular())
                                .text_color(t.text_tertiary)
                                .child(number(locale, entries.len() as u64)),
                        ),
                );
            } else {
                column = column.child(div().h(px(16.)));
            }
            for (entry, excerpt) in entries {
                let id = entry.id;
                let kind = entry.kind;
                let open = self.open_memory == Some(id);
                let live = entry.state == acta_core::model::KbState::Live;
                let unread = self.ws.read(cx).is_unread(acta_core::model::Record::Kb(id));
                let reasons = if live {
                    self.flags.reasons(id)
                } else {
                    Vec::new()
                };
                let signal = Signal::of(unread, &reasons, locale);
                let handle = self.row_focus[index].clone();
                column = column.child(
                    kb_row(&entry, excerpt.as_deref(), signal, !live, index, locale, &t)
                        .track_focus(&handle)
                        .on_key_down(cx.listener(
                            move |page, event: &gpui::KeyDownEvent, window, cx| {
                                page.row_key(index, rows, event, window, cx)
                            },
                        ))
                        .on_click(cx.listener(move |page, _, _, cx| match kind {
                            KbKind::Document => cx.emit(PageEvent::Open(Route::Kb(id))),
                            KbKind::Memory => {
                                page.open_memory = if page.open_memory == Some(id) {
                                    page.open_q = None;
                                    None
                                } else {
                                    // Unfolded is shown: the dot goes.
                                    page.ws.update(cx, |ws, cx| {
                                        ws.mark_seen(acta_core::model::Record::Kb(id), cx)
                                    });
                                    page.load_open(id, cx);
                                    Some(id)
                                };
                                cx.notify();
                            }
                        })),
                );
                if open {
                    column = column.child(unfolded(
                        id,
                        index,
                        self.open_q.as_ref(),
                        &reasons,
                        &ws_entity,
                        locale,
                        &t,
                        cx,
                    ));
                }
                index += 1;
            }
        }
        // The list ends with the superseded and retired, one ghost row
        // that sets their chip (the pattern of the tree's "N closed").
        if self.chip.is_none() && !searching && !self.inactive.is_empty() {
            let n = self.inactive.len() as u64;
            column = column.child(
                div().mt(px(8.)).child(
                    ui::focusable(div().id("kb-inactive-row"), &t, false)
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
                            &[("n", Arg::Count(n))],
                        ))),
                ),
            );
        }
        if as_view {
            ui::view_scroll("knowledge-view")
                .child(column)
                .into_any_element()
        } else {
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
}

// ---- document reading view, editor and history ----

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
    /// The `ellipsis` menu of the reading view is open.
    doc_menu: bool,
    doc_menu_anchor: menu::AnchorBounds,
    /// The page's scroll, and where each heading of the body was laid out
    /// (by its index in the outline), for "Go to heading".
    scroll: gpui::ScrollHandle,
    headings: std::rc::Rc<std::cell::RefCell<Vec<Option<gpui::Bounds<gpui::Pixels>>>>>,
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
    /// Scroll and focus across launches (interaction.md 6.6), and the
    /// editor's kept draft: read once, opened at the next frame.
    keep: Option<crate::page_keep::Keep>,
    doc_draft_read: bool,
    pending_doc_draft: Option<(String, String, String)>,
    loading: bool,
    load: PageLoad,
    seen_revision: u64,
    _load: Task<()>,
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

    fn blank(ws: Entity<Workspace>, id: Option<KbId>, cx: &mut Context<Self>) -> Self {
        let scroll = gpui::ScrollHandle::new();
        let sub = cx.observe(&ws, |page, ws, cx| {
            let revision = ws.read(cx).revision;
            if revision != page.seen_revision {
                page.seen_revision = revision;
                // Never under an open editor (interaction.md 6.5 rule 4).
                if page.mode != Mode::Edit {
                    page.reload(cx);
                }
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
            doc_menu: false,
            doc_menu_anchor: Default::default(),
            scroll: scroll.clone(),
            headings: Default::default(),
            focus: cx.focus_handle(),
            show_theirs: false,
            quality: None,
            flags: Default::default(),
            defaults: Vec::new(),
            copied: None,
            pending_edit: false,
            keep: id.map(|id| {
                crate::page_keep::Keep::with_scroll(crate::route::Route::Kb(id).key(), scroll, cx)
            }),
            doc_draft_read: false,
            pending_doc_draft: None,
            loading: false,
            load: PageLoad::new(),
            seen_revision: 0,
            _load: Task::ready(()),
            _git: Task::ready(()),
            _copied: Task::ready(()),
            _subs: vec![sub],
        }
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
                    // Gone: nothing to read, as before.
                    Err(acta_core::Error::NotFound(_)) => {
                        page.load.answer("document", Ok(()));
                        None
                    }
                    loaded => page.load.answer("document", loaded),
                };
                if let Some(q) = loaded {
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
        let summary = KbSummary {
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
        };
        Some(focused_kb(&summary, &self.reasons()))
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
        self.mode = Mode::History;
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

    /// The editor changed: its three fields are kept 400 ms after the last
    /// change, when they differ from the entry.
    fn write_doc_draft(&self, cx: &mut Context<Self>) {
        let (Some(key), Some(entry)) = (self.doc_draft_key(), &self.entry) else {
            return;
        };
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
        let same = title.trim() == entry.title.trim()
            && summary.trim() == entry.summary.trim()
            && body.trim_end() == entry.body.trim_end();
        let value = (!same).then(|| crate::resume::encode_doc(&title, &summary, &body));
        let db = self.ws.read(cx).db.clone();
        crate::drafts::changed(&db, key, cx.entity_id().as_u64(), value, cx);
    }

    fn discard_doc_draft(&self, cx: &mut Context<Self>) {
        let Some(key) = self.doc_draft_key() else {
            return;
        };
        let db = self.ws.read(cx).db.clone();
        crate::drafts::discard(&db, key, cx.entity_id().as_u64(), cx);
    }

    /// Once the entry is loaded: a kept draft reopens the editor with it,
    /// and the kept scroll and focus come back.
    fn read_doc_draft(&mut self, cx: &mut Context<Self>) {
        if std::mem::replace(&mut self.doc_draft_read, true) {
            return;
        }
        let Some(key) = self.doc_draft_key() else {
            return;
        };
        let task = self
            .ws
            .read(cx)
            .db
            .run(cx, move |store| store.local_value(&key));
        cx.spawn(async move |page, cx| {
            let Ok(Some(raw)) = task.await else { return };
            let _ = page.update(cx, |page, cx| {
                if page.mode != Mode::Edit {
                    page.pending_doc_draft = crate::resume::decode_doc(&raw);
                    cx.notify();
                }
            });
        })
        .detach();
    }

    /// In render: the kept draft's editor, then the kept scroll and focus.
    fn restore_kept(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if let Some((title, summary, body)) = self.pending_doc_draft.take() {
            self.start_edit(window, cx);
            for (state, value) in [(&self.title, title), (&self.summary, summary)] {
                if let Some(state) = state {
                    state.update(cx, |s, cx| s.set_value(value, window, cx));
                }
            }
            if let Some(b) = &self.body {
                b.update(cx, |s, cx| s.set_value(body, window, cx));
            }
            window.focus(&self.focus, cx);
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
        let locale = settings::locale(cx);
        let Some(entry) = &self.entry else { return };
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
        let scroll = self.scroll.clone();
        let body_state = cx.new(|cx| {
            MdEditor::new(window, cx)
                .document(scroll)
                .auto_grow(12, 400)
                .default_value(body)
        });
        crate::editors::track_md(&body_state, crate::editors::Class::Correction);
        let ws = self.ws.clone();
        body_state.update(cx, |e, _| e.set_workspace(&ws));
        crate::voice::attach(&body_state, window, cx);
        // Editing an entry starts in its body; a new one needs a title first.
        if self.entry.is_some() {
            body_state.update(cx, |s, cx| s.focus(window, cx));
        } else {
            title_state.update(cx, |s, cx| s.focus(window, cx));
        }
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
        self.save_blocked(cx).is_none()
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
                .or(self.entry.as_ref().map(|e| e.rev));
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
        let base = self
            .entry
            .as_ref()
            .map(|e| (e.title.clone(), e.summary.clone(), e.body.clone()));
        let task = self.ws.read(cx).db.run(cx, move |store| store.kb_entry(id));
        cx.spawn_in(window, async move |page, cx| {
            let Ok(theirs) = task.await else {
                return;
            };
            let _ = page.update_in(cx, |page, window, cx| {
                let merged = base.as_ref().and_then(|b| {
                    crate::kbq_model::merge_over(
                        (&b.0, &b.1, &b.2),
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
        self.mode = Mode::Read;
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
            cx.notify();
        }
    }

    /// "Save as file...": the platform's save dialog, then the Markdown is
    /// written off the UI thread; the toast says the file is not encrypted.
    pub fn save_as_file(&mut self, cx: &mut Context<Self>) {
        let Some(entry) = &self.entry else { return };
        let name = kb_model::file_name(&entry.title);
        let content = kb_model::file_text(&entry.title, &entry.body);
        let start = crate::paths_view::home()
            .map(std::path::PathBuf::from)
            .unwrap_or_default();
        let chosen = cx.prompt_for_new_path(&start, Some(&name));
        let ws = self.ws.clone();
        cx.spawn(async move |_, cx| {
            let Ok(Ok(Some(path))) = chosen.await else {
                return;
            };
            let target = path.clone();
            let written = cx
                .background_executor()
                .spawn(async move {
                    acta_core::fsutil::write_private_atomic(&target, content.as_bytes())
                })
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

    /// "Move to...": the palette as a picker of the other levels of the
    /// project; the move is one undo step, toasted with Undo.
    pub fn move_to(&mut self, cx: &mut Context<Self>) {
        let (Some(id), Some(entry)) = (self.id, &self.entry) else {
            return;
        };
        let locale = settings::locale(cx);
        let kind = entry.kind;
        let Some(tree) = self
            .ws
            .read(cx)
            .projects
            .iter()
            .find(|t| t.project.id == entry.project)
            .cloned()
        else {
            return;
        };
        let targets = kb_model::move_targets(&tree, entry.owner);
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
        let ws = self.ws.clone();
        let project = self.project;
        let on_pick = crate::palette::OnPick::new(move |i, _, cx| {
            let Some((owner, name, _)) = targets.get(i).cloned() else {
                return;
            };
            let key = match (owner, kind) {
                (Owner::Project(_), KbKind::Document) => Key::KbMovedProjectDocument,
                (Owner::Project(_), KbKind::Memory) => Key::KbMovedProjectMemory,
                (Owner::Epic(_), KbKind::Document) => Key::KbMovedEpicDocument,
                (Owner::Epic(_), KbKind::Memory) => Key::KbMovedEpicMemory,
                (Owner::Topic(_), KbKind::Document) => Key::KbMovedTopicDocument,
                (Owner::Topic(_), KbKind::Memory) => Key::KbMovedTopicMemory,
            };
            let message = tr(locale, key, &[("name", Arg::Text(&name))]);
            ws.update(cx, |ws, cx| {
                ws.undoable(cx, project, Some(message), move |store| {
                    let back = store.kb_entry(id)?.owner;
                    store.kb_move(id, owner, Author::Human)?;
                    store.kb_recheck(id, Author::Human)?;
                    Ok((
                        Undo::KbOwner {
                            id,
                            back,
                            expect: owner,
                        },
                        (),
                    ))
                });
            });
        });
        cx.emit(PageEvent::Pick(
            crate::palette::Picker {
                label: text(locale, Key::KbMoveTo),
                choices,
            },
            on_pick,
        ));
    }

    fn delete(&mut self, cx: &mut Context<Self>) {
        let (Some(id), Some(entry)) = (self.id, &self.entry) else {
            return;
        };
        let owner = entry.owner;
        let project = self.project;
        self.ws
            .update(cx, |ws, cx| ws.delete(Record::Kb(id), project, cx));
        cx.emit(PageEvent::Open(owner_route(owner)));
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
            _ => text(
                locale,
                match kind {
                    KbKind::Document => Key::HistoryEditedDocument,
                    KbKind::Memory => Key::HistoryEditedMemory,
                },
            ),
        }
    }

    fn render_history(
        &self,
        entry: &KbEntry,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let human = when::initial(&when::human_name(locale));
        let sessions = self
            .quality
            .as_ref()
            .map(|q| q.sessions.clone())
            .unwrap_or_default();
        let defaults = self.defaults.clone();
        let rows = self.history.iter().enumerate().map(|(i, h)| {
            let rev = h.rev;
            let selected = self.selected.as_ref().is_some_and(|s| s.0 == rev);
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
                .on_click(cx.listener(move |page, _, _, cx| page.select_revision(rev, cx)))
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
        let mut out = div().flex().flex_col().child(
            div()
                .id("history-list")
                .max_h(px(6. * 32.))
                .overflow_y_scroll()
                .children(rows),
        );
        if let Some((rev, body, before)) = &self.selected {
            let meta = self.history.iter().find(|h| h.rev == *rev);
            // A revision that changed no text is not offered for restore.
            let restorable = meta.is_none_or(|h| {
                !matches!(
                    h.change,
                    ChangeKind::Verified
                        | ChangeKind::Superseded
                        | ChangeKind::Retired
                        | ChangeKind::MadeLive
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
                out.child(div().mt(px(24.)).child(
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
                ui::document_prose()
                    .child(markdown_view::document("history-body", body.clone(), t))
                    .into_any_element()
            };
            out = out.child(div().mt(px(16.)).child(shown));
        }
        out.into_any_element()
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
    /// for "Go to heading"; 16 between parts, as between paragraphs.
    fn render_body(&self, body: &str, t: &Tokens) -> AnyElement {
        let parts = kb_model::body_parts(body);
        let headings = std::rc::Rc::clone(&self.headings);
        let count = parts.iter().filter(|(h, _)| h.is_some()).count();
        headings.borrow_mut().resize(count, None);
        div()
            .flex()
            .flex_col()
            .gap(px(16.))
            .children(parts.into_iter().enumerate().map(|(i, (heading, text))| {
                let headings = std::rc::Rc::clone(&headings);
                div()
                    .relative()
                    .children(heading.map(|h| {
                        ui::measure(move |bounds, _| {
                            if let Some(slot) = headings.borrow_mut().get_mut(h) {
                                *slot = Some(bounds);
                            }
                        })
                    }))
                    .child(ui::document_prose().child(markdown_view::document(
                        ("doc-body", i),
                        text,
                        t,
                    )))
            }))
            .into_any_element()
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
        let t = cx.global::<Tokens>().clone();
        let locale = settings::locale(cx);
        let entry = self.entry.clone();
        let mut column = ui::column();
        let editing = self.mode == Mode::Edit;
        if editing {
            let count = self
                .summary
                .as_ref()
                .map(|s| s.read(cx).value().trim().chars().count())
                .unwrap_or(0);
            if let Some(theirs) = &self.conflict {
                let theirs_body = theirs.body.clone();
                column = column.child(
                    div().mb(px(16.)).child(
                        ui::notice(
                            Some((Icon::TriangleAlert, t.warning)),
                            text(locale, Key::ConflictNotice),
                            &t,
                        )
                        .child(
                            ui::button(
                                "conflict-theirs",
                                text(locale, Key::ConflictTheirs),
                                Variant::Ghost,
                                false,
                                &t,
                            )
                            .on_click(cx.listener(|page, _, _, cx| {
                                page.show_theirs = !page.show_theirs;
                                cx.notify();
                            })),
                        )
                        .child(
                            ui::button(
                                "conflict-mine",
                                text(locale, Key::ConflictMine),
                                Variant::Ghost,
                                false,
                                &t,
                            )
                            .on_click(cx.listener(|page, _, window, cx| page.save(window, cx))),
                        ),
                    ),
                );
                if self.show_theirs {
                    column = column.child(
                        div()
                            .mb(px(16.))
                            .p(px(12.))
                            .rounded(px(crate::theme::RADIUS_LG))
                            .border(px(1.))
                            .border_color(t.border_subtle)
                            .child(ui::document_prose().child(markdown_view::document(
                                "conflict-theirs-body",
                                theirs_body,
                                &t,
                            ))),
                    );
                }
            }
            if let (Some(title), Some(summary), Some(body)) =
                (&self.title, &self.summary, &self.body)
            {
                column =
                    column
                        .child(
                            type_scale::TITLE
                                .el()
                                .border_b(px(1.))
                                .border_color(t.border_strong)
                                .child(ui::role_input(Input::new(title), type_scale::TITLE)),
                        )
                        .child(
                            div()
                                .mt(px(8.))
                                .flex()
                                .flex_row()
                                .items_center()
                                .gap(px(8.))
                                .child(type_scale::READING.el().flex_1().child(ui::role_input(
                                    Input::new(summary),
                                    type_scale::READING,
                                )))
                                .child(
                                    type_scale::SMALL
                                        .el()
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
                                        )),
                                ),
                        )
                        .child(div().mt(px(24.)).h(px(1.)).bg(t.border_subtle))
                        .child(
                            // The page is the editor: the text sits where the
                            // reading view puts it.
                            type_scale::DOCUMENT
                                .el()
                                .mt(px(16.))
                                .max_w(px(ui::document_measure()))
                                .child(body.clone()),
                        );
            }
        } else if self.load.failed() {
            let me = cx.entity().downgrade();
            column = column.child(page_state::load_failed(
                "kb-doc",
                locale,
                &t,
                move |_, cx| {
                    let _ = me.update(cx, |page, cx| {
                        page.load.retry(cx);
                        page.reload(cx);
                    });
                },
            ));
        } else if entry.is_none() && self.load.body(true) == Body::Opening {
            column = column.child(page_state::opening(locale, &t));
        } else if let Some(entry) = &entry {
            let owner_name = owner_name(self.ws.read(cx), entry.owner);
            let level = level_label(locale, entry.owner, &owner_name);
            let route = owner_route(entry.owner);
            let kind = text(
                locale,
                match entry.kind {
                    KbKind::Document => Key::KindDocument,
                    KbKind::Memory => Key::KindMemory,
                },
            );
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
                    ui::focusable(type_scale::CODE_SMALL.el().id("doc-meta-id"), &t, false)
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
                .and_then(|q| crate::kbq_ui::branch_value(q, &reasons, locale, &t));
            let file_states = self.file_states();
            let page = cx.entity().downgrade();
            let on_copied: crate::kbq_ui::OnCopied = std::rc::Rc::new(move |i, cx| {
                let _ = page.update(cx, |page, cx| page.show_copied(i, cx));
            });
            let sources = q.as_ref().and_then(|q| {
                crate::kbq_ui::sources_el(q, &file_states, self.copied, on_copied, locale, &t, cx)
            });
            let provenance = q
                .as_ref()
                .and_then(|q| crate::kbq_ui::provenance_el(q, &self.defaults, locale, &t, cx));
            let also_open = q
                .as_ref()
                .and_then(|q| crate::kbq_ui::also_open_el(q, locale, &t));
            let notice = q
                .as_ref()
                .and_then(|q| crate::kbq_ui::NoticeFacts::of(q, &reasons))
                .map(|f| {
                    let weak = cx.entity().downgrade();
                    let on_merged: crate::kbq_ui::OnMerged =
                        std::rc::Rc::new(move |survivor, _, cx| {
                            let _ = weak.update(cx, |_, cx| cx.emit(PageEvent::EditKb(survivor)));
                        });
                    crate::kbq_ui::notice_el(&f, &self.ws, on_merged, locale, &t, cx)
                });
            let mut labels = vec![text(locale, Key::PropKind), text(locale, Key::PropLevel)];
            if branch.is_some() {
                labels.push(text(locale, Key::KbPropBranch));
            }
            if sources.is_some() {
                labels.push(text(locale, Key::KbPropSources));
            }
            let width = ui::label_width(&labels.iter().map(String::as_str).collect::<Vec<_>>(), cx);
            column = column
                .child(
                    type_scale::TITLE
                        .el()
                        .text_color(t.text_primary)
                        .child(entry.title.clone()),
                )
                .child(
                    type_scale::READING
                        .el()
                        .mt(px(8.))
                        .text_color(t.text_secondary)
                        .child(entry.summary.clone()),
                )
                .child(
                    div()
                        .mt(px(12.))
                        .flex()
                        .flex_col()
                        .child(ui::property(
                            labels[0].clone(),
                            width,
                            div().child(kind),
                            &t,
                        ))
                        .child(ui::property(
                            labels[1].clone(),
                            width,
                            div()
                                .id("doc-level")
                                .cursor_pointer()
                                .text_color(t.accent)
                                .hover(|s| s.underline())
                                .on_click(
                                    cx.listener(move |_, _, _, cx| cx.emit(PageEvent::Open(route))),
                                )
                                .child(level),
                            &t,
                        ))
                        .children(
                            branch.map(|b| {
                                ui::property(text(locale, Key::KbPropBranch), width, b, &t)
                            }),
                        )
                        .children(
                            sources.map(|s| {
                                ui::property(text(locale, Key::KbPropSources), width, s, &t)
                            }),
                        )
                        .child(meta)
                        .children(provenance)
                        .children(also_open),
                )
                .children(notice.map(|n| div().mt(px(16.)).child(n)))
                .child(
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
                                false,
                                &t,
                            )
                            .on_click(
                                cx.listener(|page, _, window, cx| page.start_edit(window, cx)),
                            ),
                        )
                        .child(
                            ui::button(
                                "doc-history",
                                text(locale, Key::CommonHistory),
                                Variant::Ghost,
                                self.history.is_empty(),
                                &t,
                            )
                            .on_click(cx.listener(|page, _, _, cx| {
                                page.mode = if page.mode == Mode::History {
                                    Mode::Read
                                } else {
                                    Mode::History
                                };
                                if page.selected.is_none()
                                    && let Some(rev) = page.history.first().map(|h| h.rev)
                                {
                                    page.select_revision(rev, cx);
                                }
                                cx.notify();
                            })),
                        )
                        .child(
                            // components-knowledge.md 5: Go to heading, Save
                            // as file, Move, then Delete, last and in danger.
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
                                        &t,
                                    )
                                    .when(!self.doc_menu, |b| b.tooltip(ui::more_tip(cx)))
                                    .on_click(cx.listener(
                                        |page, _, _, cx| {
                                            page.doc_menu = !page.doc_menu;
                                            cx.notify();
                                        },
                                    )),
                                )
                                .child(self.doc_menu_anchor.measure())
                                .when(self.doc_menu, |this| {
                                    this.children(
                                        self.doc_menu_anchor.below(
                                            menu::panel("doc-menu", &t)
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
                                                                    KeyName::Mod.label(
                                                                        locale,
                                                                        cfg!(target_os = "macos"),
                                                                    ),
                                                                    KeyName::Shift.label(
                                                                        locale,
                                                                        cfg!(target_os = "macos"),
                                                                    ),
                                                                    "O",
                                                                ],
                                                                &t,
                                                            )
                                                            .into_any_element(),
                                                        ),
                                                        false,
                                                        &t,
                                                    )
                                                    .on_click(cx.listener(|page, _, _, cx| {
                                                        page.doc_menu = false;
                                                        page.go_to_heading(cx)
                                                    })),
                                                )
                                                .child(
                                                    menu::item(
                                                        "doc-save-file",
                                                        None,
                                                        text(locale, Key::KbSaveFile),
                                                        None,
                                                        false,
                                                        &t,
                                                    )
                                                    .on_click(cx.listener(|page, _, _, cx| {
                                                        page.doc_menu = false;
                                                        page.save_as_file(cx)
                                                    })),
                                                )
                                                .child(
                                                    menu::item(
                                                        "doc-move",
                                                        None,
                                                        text(locale, Key::KbMoveTo),
                                                        None,
                                                        false,
                                                        &t,
                                                    )
                                                    .on_click(cx.listener(|page, _, _, cx| {
                                                        page.doc_menu = false;
                                                        page.move_to(cx)
                                                    })),
                                                )
                                                .child(menu::separator(&t))
                                                .child(
                                                    menu::item(
                                                        "doc-delete",
                                                        None,
                                                        text(locale, Key::CommonDelete),
                                                        None,
                                                        false,
                                                        &t,
                                                    )
                                                    .text_color(t.danger)
                                                    .on_click(cx.listener(|page, _, _, cx| {
                                                        page.doc_menu = false;
                                                        page.delete(cx)
                                                    })),
                                                ),
                                            menu::Align::End,
                                        ),
                                    )
                                }),
                        ),
                )
                .child(div().mt(px(24.)).h(px(1.)).bg(t.border_subtle))
                .child(div().mt(px(24.)).child(if self.mode == Mode::History {
                    self.render_history(entry, locale, &t, cx)
                } else {
                    self.render_body(&entry.body, &t)
                }));
        }
        let save_bar = editing.then(|| {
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
                .border_t(px(1.))
                .border_color(t.border_subtle)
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
                        &t,
                    )
                    .on_click(cx.listener(|page, _, window, cx| page.cancel(window, cx))),
                )
                .child(
                    ui::button(
                        "doc-save",
                        text(locale, Key::CommonSave),
                        Variant::Primary,
                        !can_save,
                        &t,
                    )
                    .child(type_scale::SMALL.el().child(keys))
                    .on_click(cx.listener(|page, _, window, cx| page.save(window, cx))),
                )
        });
        div()
            .size_full()
            .flex()
            .flex_col()
            .track_focus(&self.focus)
            .on_key_down(cx.listener(|page, event: &gpui::KeyDownEvent, _, cx| {
                // `V`: Mark as still true, in the reading view only (in the
                // editor it types).
                if page.mode == Mode::Read
                    && !event.keystroke.modifiers.modified()
                    && event.keystroke.key == "v"
                {
                    page.verify(cx);
                    cx.stop_propagation();
                }
            }))
            .on_action(cx.listener(|page, _: &Escape, window, cx| {
                if page.mode == Mode::History {
                    page.mode = Mode::Read;
                    cx.notify();
                } else {
                    page.cancel(window, cx);
                }
            }))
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
            .children(save_bar)
    }
}

/// The summary's limit, the one Claude Code writes under
/// (components-knowledge.md 5, Document editor).
const SUMMARY_MAX: usize = acta_core::agent::render::limit::SUMMARY;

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
