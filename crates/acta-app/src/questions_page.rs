//! The Questions page (docs/design/components-questions.md 5; screens.md
//! 8.22): every question of a project, an epic or a topic, grouped by
//! owner widest first, with the Open / Overdue / Closed / All segments.
//! `Enter` on a row opens its owner's page; `E` edits an open question in
//! place with the composer's three fields (components-questions.md 5).

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

use crate::zoom::px;
use acta_core::date::Date;
use acta_core::model::{
    Author, EpicId, Owner, Place, ProjectId, Question, QuestionId, Record, TopicId,
};
use acta_core::store::QuestionFilter;
use acta_ui::component::input::{InputEvent, Textarea, TextareaState};
use gpui::prelude::FluentBuilder as _;
use gpui::{
    AnyElement, AppContext, Context, Entity, EventEmitter, FocusHandle, Focusable,
    InteractiveElement, IntoElement, KeyDownEvent, ListAlignment, ListState, ParentElement, Render,
    StatefulInteractiveElement, Styled, Subscription, Task, Window, div,
};

use crate::contact_picker::{ContactPicker, Mode, PickerEvent, Value};
use crate::due_picker::{AnchorBounds, DuePicker, DuePickerEvent};
use crate::page_state::{self, Body, PageLoad};

use crate::due;
use crate::i18n::{Arg, Key, Locale, number, text, tr};
use crate::question_view::{self, RowLook};
use crate::questions_model::{self as qm, Filter};
use crate::record_page::PageEvent;
use crate::route::Route;
use crate::settings;
use crate::theme::{RADIUS_SM, Tokens};
use crate::type_scale;
use crate::ui;
use crate::ui::fitted::{Column, FitState, Item, Region, Shape};
use crate::ui::page_grid::GridPage;
use crate::workspace::{Undo, Workspace, WriteError};

/// What the page shows, read in one go.
#[derive(Clone, Debug)]
struct Loaded {
    project: (ProjectId, String),
    questions: Vec<Question>,
    order: HashMap<Owner, usize>,
    names: HashMap<Owner, String>,
    unread: HashSet<QuestionId>,
    /// Each topic's epic: where a question's contact picker looks from.
    epic_of: HashMap<TopicId, EpicId>,
}

pub struct QuestionsPage {
    ws: Entity<Workspace>,
    pub scope: Owner,
    filter: Filter,
    data: Option<Loaded>,
    load: PageLoad,
    focus: FocusHandle,
    row_focus: Vec<FocusHandle>,
    /// Scroll and focus across launches (interaction.md 6.6).
    keep: Option<crate::page_keep::Keep>,
    /// An open question edited in place (`E`).
    edit: Option<Edit>,
    /// The menus that fade out.
    fades: crate::fade::Fades,
    seen_revision: u64,
    fit: Rc<RefCell<FitState>>,
    /// Whether the last frame drew the fitted page.
    fitted: bool,
    /// The rows of this frame, the fitted page's lazy list of them, and
    /// what its measures and its place were for.
    rows: Vec<ListRow>,
    list: ListState,
    rows_key: (String, Filter),
    _load: Task<()>,
    _subs: Vec<Subscription>,
}

/// A row of the list, the same on the fitted and the stacked page.
#[derive(Clone, Debug, PartialEq)]
enum ListRow {
    /// An owner's header: the owner, its label, its count.
    Group(Owner, String, usize),
    /// A question, its place among the questions drawn, and whether it
    /// names its owner (the ungrouped Overdue list).
    Question(usize, Box<Question>, bool),
    /// "No open questions in Acta.".
    Empty(String),
}

impl ListRow {
    /// Whether both take the same place: the list need not be measured
    /// again.
    fn same_place(&self, other: &Self) -> bool {
        match (self, other) {
            (Self::Group(a, ..), Self::Group(b, ..)) => a == b,
            (Self::Question(a, x, _), Self::Question(b, y, _)) => a == b && x.id == y.id,
            (Self::Empty(_), Self::Empty(_)) => true,
            _ => false,
        }
    }
}

/// The in-place editor: the question, Asked, Answer by.
struct Edit {
    id: QuestionId,
    place: Place,
    text: Entity<TextareaState>,
    picker: Entity<ContactPicker>,
    date: Option<Date>,
    date_picker: Option<Entity<DuePicker>>,
    date_anchor: AnchorBounds,
    date_focus: FocusHandle,
    _subs: Vec<Subscription>,
}

/// Where a question's contact picker looks from: its owner's project and
/// epic.
fn place_of(q: &Question, epic_of: &HashMap<TopicId, EpicId>) -> Place {
    Place {
        project: q.project,
        epic: match q.owner {
            Owner::Project(_) => None,
            Owner::Epic(e) => Some(e),
            Owner::Topic(t) => epic_of.get(&t).copied(),
        },
    }
}

impl EventEmitter<PageEvent> for QuestionsPage {}

impl Focusable for QuestionsPage {
    fn focus_handle(&self, _: &gpui::App) -> FocusHandle {
        self.focus.clone()
    }
}

/// The page's load.
fn query(db: &crate::db::Db, scope: Owner, cx: &gpui::App) -> Task<acta_core::Result<Loaded>> {
    db.load(cx, move |store| load(store, scope))
}

fn load(store: &acta_core::Store, scope: Owner) -> acta_core::Result<Loaded> {
    let project = match scope {
        Owner::Project(p) => p,
        Owner::Epic(e) => store.epic(e)?.project,
        Owner::Topic(t) => store.topic(t)?.project,
    };
    let title = store.project(project)?.title;
    let tree = store.tree(project)?;
    let order = qm::owner_order(&tree);
    let mut names = HashMap::new();
    names.insert(Owner::Project(project), title.clone());
    let mut epic_of: HashMap<TopicId, EpicId> = HashMap::new();
    for t in &tree.loose_topics {
        names.insert(Owner::Topic(t.id), t.title.clone());
    }
    for (e, topics) in &tree.epics {
        names.insert(Owner::Epic(e.id), e.title.clone());
        for t in topics {
            names.insert(Owner::Topic(t.id), t.title.clone());
            epic_of.insert(t.id, e.id);
        }
    }
    let questions = store
        .find_questions(project, &QuestionFilter::default())?
        .into_iter()
        .filter(|q| qm::in_scope(q, scope, &epic_of))
        .collect();
    let unread = store
        .unread_questions()?
        .into_iter()
        .map(|(q, _)| q)
        .collect();
    Ok(Loaded {
        project: (project, title),
        questions,
        order,
        names,
        unread,
        epic_of,
    })
}

/// "Project Acta", "Epic Terminal", "Topic Embed the terminal".
pub fn owner_label(locale: Locale, owner: Owner, name: &str) -> String {
    let key = match owner {
        Owner::Project(_) => Key::LevelProject,
        Owner::Epic(_) => Key::LevelEpic,
        Owner::Topic(_) => Key::LevelTopic,
    };
    tr(locale, key, &[("name", Arg::Text(name))])
}

pub fn owner_route(owner: Owner) -> Route {
    match owner {
        Owner::Project(p) => Route::Project(p),
        Owner::Epic(e) => Route::Epic(e),
        Owner::Topic(t) => Route::Topic(t),
    }
}

/// "Logged as a decision": the topic with that entry focused; without an
/// entry (or off a topic), the owner's page.
pub fn logged_event(owner: Owner, entry: Option<acta_core::model::EntryId>) -> PageEvent {
    match (owner, entry) {
        (Owner::Topic(t), Some(e)) => PageEvent::OpenEntry(t, e),
        _ => PageEvent::Open(owner_route(owner)),
    }
}

impl QuestionsPage {
    pub fn new(
        ws: Entity<Workspace>,
        scope: Owner,
        filter: Filter,
        cx: &mut Context<Self>,
    ) -> Self {
        let subs = vec![
            cx.observe(&ws, |page, ws, cx| {
                let revision = ws.read(cx).revision;
                if revision != page.seen_revision {
                    page.seen_revision = revision;
                    page.reload(cx);
                }
            }),
            cx.observe_global::<due::Today>(|page, cx| page.reload(cx)),
        ];
        let mut page = Self {
            ws,
            scope,
            filter,
            data: None,
            load: PageLoad::new(),
            focus: cx.focus_handle(),
            row_focus: Vec::new(),
            keep: Some(crate::page_keep::Keep::new(
                crate::route::Route::Questions(scope).key(),
                cx,
            )),
            edit: None,
            fades: Default::default(),
            seen_revision: 0,
            fit: Rc::default(),
            fitted: false,
            rows: Vec::new(),
            list: ListState::new(0, ListAlignment::Top, px(200.)),
            rows_key: (String::new(), filter),
            _load: Task::ready(()),
            _subs: subs,
        };
        page.reload(cx);
        page
    }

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
        if self.data.is_none() {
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
                && Focusable::focus_handle(page, cx).contains_focused(window, cx)
                && let Some(h) = page.row_focus.get(i).cloned()
            {
                window.focus(&h, cx);
            }
        });
    }

    fn reload(&mut self, cx: &mut Context<Self>) {
        self.load.begin(cx);
        let task = query(&self.ws.read(cx).db, self.scope, cx);
        self._load = cx.spawn(async move |page, cx| {
            let loaded = task.await;
            let _ = page.update(cx, |page, cx| {
                if let Some(data) = page.load.answer("questions", loaded) {
                    page.data = Some(data);
                }
                cx.notify();
            });
        });
    }

    /// `E` on an open question: its row becomes the composer's three
    /// fields; `Enter` or `Mod+Enter` saves, `Esc` cancels.
    fn start_edit(&mut self, q: &Question, window: &mut Window, cx: &mut Context<Self>) {
        let Some(data) = &self.data else { return };
        let place = place_of(q, &data.epic_of);
        let text = cx.new(|cx| {
            TextareaState::new(window, cx)
                .auto_grow(1, 4)
                .submit_on_enter(true)
                .default_value(q.text.clone())
        });
        crate::editors::track(&text, crate::editors::Class::Correction);
        text.update(cx, |s, cx| s.focus(window, cx));
        crate::voice::attach(&text, window, cx);
        let value = q
            .asked_to
            .as_ref()
            .map(|c| Value::Contact(c.id, c.name.clone()))
            .unwrap_or_default();
        let ws = self.ws.clone();
        let picker = cx.new(|cx| ContactPicker::new(ws, place, value, Mode::Inline, window, cx));
        let subs = vec![
            cx.subscribe_in(
                &text,
                window,
                |page, editor, event: &InputEvent, window, cx| match event {
                    InputEvent::PressEnter { .. } => page.save_edit(window, cx),
                    InputEvent::Change => {
                        let value = editor.read(cx).value().to_string();
                        if value.chars().count() > qm::TEXT_MAX || value.contains('\n') {
                            let clean = qm::clean_text(&value);
                            editor.update(cx, |s, cx| s.set_value(clean, window, cx));
                        }
                        cx.notify();
                    }
                    _ => {}
                },
            ),
            cx.subscribe_in(
                &picker,
                window,
                |page, _, event: &PickerEvent, window, cx| match event {
                    PickerEvent::Submit => page.save_edit(window, cx),
                    PickerEvent::Cancel => page.close_edit(window, cx),
                    PickerEvent::Taken(_, Some(false)) | PickerEvent::Tab(false) => {
                        if let Some(e) = &page.edit {
                            window.focus(&e.date_focus, cx);
                        }
                    }
                    PickerEvent::Tab(true) | PickerEvent::Taken(_, Some(true)) => {
                        if let Some(e) = &page.edit {
                            e.text.update(cx, |s, cx| s.focus(window, cx));
                        }
                    }
                    PickerEvent::Taken(_, None) => cx.notify(),
                },
            ),
        ];
        self.edit = Some(Edit {
            id: q.id,
            place,
            text,
            picker,
            date: q.expected_on,
            date_picker: None,
            date_anchor: AnchorBounds::default(),
            date_focus: cx.focus_handle(),
            _subs: subs,
        });
        cx.notify();
    }

    fn close_edit(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let id = self.edit.take().map(|e| e.id);
        // The keyboard goes back to the row.
        let row = id.and_then(|id| {
            let data = self.data.as_ref()?;
            let groups = qm::page(&data.questions, self.filter, due::today(cx), &data.order);
            groups
                .iter()
                .flat_map(|g| g.questions.iter())
                .position(|q| q.id == id)
        });
        match row.and_then(|i| self.row_focus.get(i)) {
            Some(h) => window.focus(h, cx),
            None => window.focus(&self.focus, cx),
        }
        cx.notify();
    }

    /// Save the edit: one undo step (a contact made inline is created in
    /// it); a contact that moved out of sight meanwhile brings the editor
    /// back with the picker's inline error.
    fn save_edit(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(e) = &self.edit else { return };
        let text = qm::clean_text(&e.text.read(cx).value());
        if text.is_empty() {
            return;
        }
        let value = e.picker.read(cx).value().clone();
        let (id, date, place) = (e.id, e.date, e.place);
        let name = value.name().to_owned();
        let project = Some(place.project);
        let written = text.clone();
        let task = self.ws.update(cx, |ws, cx| {
            ws.write_undoable_picked(cx, project, move |store| {
                let me = Author::Human;
                let mut steps = Vec::new();
                let asked = match value {
                    Value::None => None,
                    Value::Contact(c, _) => Some(c),
                    Value::New(name) => {
                        let c = store.create_contact(
                            &name,
                            crate::contacts_model::default_level(place.project),
                            me,
                        )?;
                        steps.push(Undo::Delete(Record::Contact(c)));
                        Some(c)
                    }
                };
                let back = store.question(id)?;
                store.edit_question(id, Some(&written), Some(asked), me)?;
                store.set_expected(id, date, me)?;
                steps.insert(
                    0,
                    Undo::Question {
                        back: Box::new(back),
                        expect: Box::new(store.question(id)?),
                    },
                );
                let undo = if steps.len() == 1 {
                    steps.remove(0)
                } else {
                    Undo::Many(steps)
                };
                Ok((undo, ()))
            })
        });
        cx.spawn_in(window, async move |page, cx| {
            if let Err(WriteError::OutOfScope) = task.await {
                let _ = page.update_in(cx, |page, window, cx| {
                    let q = page
                        .data
                        .as_ref()
                        .and_then(|d| d.questions.iter().find(|q| q.id == id).cloned());
                    let Some(q) = q else { return };
                    page.start_edit(&q, window, cx);
                    if let Some(e) = &mut page.edit {
                        e.text.update(cx, |s, cx| s.set_value(text, window, cx));
                        e.date = date;
                        e.picker
                            .update(cx, |p, cx| p.refuse(&name, place, window, cx));
                    }
                });
            }
        })
        .detach();
        self.close_edit(window, cx);
    }

    fn open_edit_date(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let today = due::today(cx);
        let Some(current) = self.edit.as_ref().map(|e| e.date) else {
            return;
        };
        let picker = cx.new(|cx| DuePicker::new(today, current, window, cx));
        let sub = cx.subscribe_in(
            &picker,
            window,
            |page, _, event: &DuePickerEvent, window, cx| {
                let DuePickerEvent::Done(outcome) = *event;
                if let Some(e) = &mut page.edit {
                    if let crate::due::Outcome::Set(date) = outcome {
                        e.date = date;
                    }
                    e.date_picker = None;
                    window.focus(&e.date_focus, cx);
                }
                cx.notify();
            },
        );
        if let Some(e) = &mut self.edit {
            e.date_picker = Some(picker);
            e._subs.push(sub);
        }
        cx.notify();
    }

    /// The three fields in place of the row.
    fn render_edit(
        &self,
        index: usize,
        locale: Locale,
        t: &Tokens,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let Some(e) = &self.edit else {
            return div().into_any_element();
        };
        let date_label = match e.date {
            Some(d) => due::date(locale, d),
            None => text(locale, Key::DueNone),
        };
        let date_focused = e.date_focus.is_focused(window);
        let date_button = ui::ghost_value("qp-date", t)
            .relative()
            .track_focus(&e.date_focus)
            .when(e.date.is_none(), |this| this.text_color(t.text_tertiary))
            .when(date_focused, |this| this.shadow(ui::ring_shadow(t, false)))
            .on_click(cx.listener(|page, _, window, cx| page.open_edit_date(window, cx)))
            .on_key_down(cx.listener(|page, event: &KeyDownEvent, window, cx| {
                let k = &event.keystroke;
                match k.key.as_str() {
                    "enter" | "space" if !k.modifiers.modified() => page.open_edit_date(window, cx),
                    "enter" if k.modifiers.control || k.modifiers.platform => {
                        page.save_edit(window, cx)
                    }
                    "escape" => page.close_edit(window, cx),
                    "tab" if k.modifiers.shift => {
                        if let Some(e) = &page.edit {
                            e.picker.update(cx, |p, cx| p.focus(window, cx));
                        }
                    }
                    "tab" => {
                        if let Some(e) = &page.edit {
                            e.text.update(cx, |s, cx| s.focus(window, cx));
                        }
                    }
                    _ => return,
                }
                cx.stop_propagation();
            }))
            .child(date_label)
            .child(e.date_anchor.measure());
        let date_picker = e.date_picker.as_ref().and_then(|p| {
            e.date_anchor
                .below_at(p.clone(), crate::menu::Align::Start, 2)
        });
        let label = |key: Key| {
            type_scale::SMALL
                .el()
                .flex_shrink_0()
                .text_color(t.text_tertiary)
                .child(text(locale, key))
        };
        let narrow = ui::column_width() < 400.;
        let picker_focus = e.picker.focus_handle(cx);
        let counter = qm::counter(&e.text.read(cx).value()).map(|n| {
            type_scale::SMALL
                .el()
                .flex_shrink_0()
                .text_color(t.text_tertiary)
                .font_features(type_scale::tabular())
                .child(tr(
                    locale,
                    Key::QuestionCounter,
                    &[("n", Arg::Count(n as u64))],
                ))
        });
        div()
            .id("qp-edit")
            // The row's own handle, so the lazy list keeps drawing it while a
            // field of it has the keyboard.
            .when_some(self.row_focus.get(index), |el, h| el.track_focus(h))
            .flex()
            .flex_row()
            .items_start()
            .gap(px(8.))
            .px(px(8.))
            .py(px(6.))
            .mx(px(-8.))
            .capture_action(cx.listener(
                move |page, _: &acta_ui::component::input::Escape, window, cx| {
                    if !picker_focus.contains_focused(window, cx) {
                        page.close_edit(window, cx);
                        cx.stop_propagation();
                    }
                },
            ))
            .capture_action(cx.listener(
                |page, _: &acta_ui::component::input::IndentInline, window, cx| {
                    if let Some(e) = &page.edit
                        && e.text.read(cx).focus_handle(cx).is_focused(window)
                    {
                        e.picker.update(cx, |p, cx| p.focus(window, cx));
                        cx.stop_propagation();
                    }
                },
            ))
            .child(
                div()
                    .w(px(16.))
                    .h(px(28.))
                    .flex_shrink_0()
                    .flex()
                    .items_center()
                    .justify_center()
                    .child(question_view::glyph(
                        acta_core::model::QuestionStatus::Open,
                        t,
                    )),
            )
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .flex()
                    .flex_col()
                    .gap(px(8.))
                    // The composer's field (components-questions.md 5,
                    // Composer), with the dictation microphone and the
                    // counter over 240 characters.
                    .child(
                        div()
                            .flex()
                            .flex_row()
                            .items_start()
                            .gap(px(8.))
                            .child(
                                div()
                                    .flex_1()
                                    .min_w_0()
                                    .px(px(8.))
                                    .rounded(px(RADIUS_SM))
                                    .bg(t.bg_raised)
                                    .border(px(1.))
                                    .border_color(t.border_default)
                                    .relative()
                                    .child(ui::typing_ring(
                                        e.text.read(cx).focus_handle(cx),
                                        RADIUS_SM,
                                        false,
                                        t,
                                    ))
                                    .flex()
                                    .flex_row()
                                    .items_start()
                                    .child(
                                        type_scale::UI.el().flex_1().min_w_0().child(
                                            Textarea::new(&e.text)
                                                .appearance(false)
                                                .text_size(px(type_scale::UI.size()))
                                                .line_height(px(type_scale::UI.line())),
                                        ),
                                    )
                                    .children(
                                        crate::voice::ui::mic_for(&e.text, cx)
                                            .map(|m| div().py(px(2.)).mr(px(-6.)).child(m)),
                                    ),
                            )
                            .children(counter),
                    )
                    .children(crate::voice::ui::line_for(&e.text, cx))
                    .child(
                        div()
                            .flex()
                            .flex_row()
                            .flex_wrap()
                            .items_center()
                            .gap_x(px(16.))
                            .gap_y(px(8.))
                            .child(
                                div()
                                    .flex()
                                    .flex_row()
                                    .items_center()
                                    .gap(px(8.))
                                    .child(label(Key::QuestionFieldAsked))
                                    .child(
                                        div()
                                            .when(narrow, |d| d.flex_1())
                                            .when(!narrow, |d| d.w(px(240.)))
                                            .child(e.picker.clone()),
                                    ),
                            )
                            .child(
                                div()
                                    .flex()
                                    .flex_row()
                                    .items_center()
                                    .gap(px(8.))
                                    .child(label(Key::QuestionFieldBy))
                                    .child(
                                        div().relative().child(date_button).children(date_picker),
                                    ),
                            ),
                    ),
            )
            .into_any_element()
    }

    /// Debug builds' captures: the first open question edited in place.
    #[cfg(debug_assertions)]
    pub fn dev_edit_first(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let first = self
            .data
            .as_ref()
            .and_then(|d| d.questions.iter().find(|q| q.is_open()).cloned());
        if let Some(q) = first {
            self.start_edit(&q, window, cx);
        }
    }

    fn set_filter(&mut self, filter: Filter, cx: &mut Context<Self>) {
        self.filter = filter;
        cx.notify();
    }

    fn scope_name(&self, locale: Locale, data: &Loaded) -> String {
        match self.scope {
            Owner::Project(_) => data.project.1.clone(),
            owner => owner_label(
                locale,
                owner,
                data.names.get(&owner).map(String::as_str).unwrap_or(""),
            ),
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn row(
        &self,
        q: &Question,
        index: usize,
        owner_named: bool,
        data: &Loaded,
        today: Date,
        locale: Locale,
        t: &Tokens,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let owner = q.owner;
        let look = RowLook {
            index,
            unread: data.unread.contains(&q.id),
            owner: owner_named.then(|| {
                let label = owner_label(
                    locale,
                    owner,
                    data.names.get(&owner).map(String::as_str).unwrap_or(""),
                );
                tr(locale, Key::QuestionIn, &[("level", Arg::Text(&label))])
            }),
            show_asked: true,
            columns: self.fitted,
            today,
        };
        if self.edit.as_ref().is_some_and(|e| e.id == q.id) {
            return self.render_edit(index, locale, t, window, cx);
        }
        let page = cx.entity().downgrade();
        let page2 = page.clone();
        let logged = q.decision_entry;
        let edits = q.is_open().then(|| q.clone());
        let mut row = question_view::row(
            q,
            &look,
            None,
            move |c, _, cx| {
                let _ = page.update(cx, |_, cx| cx.emit(PageEvent::Open(Route::Contact(c))));
            },
            move |_, _, cx| {
                let _ = page2.update(cx, |_, cx| cx.emit(logged_event(owner, logged)));
            },
            locale,
            t,
        )
        .on_click(cx.listener(move |_, _, _, cx| cx.emit(PageEvent::Open(owner_route(owner)))))
        .on_key_down(cx.listener(move |page, event: &KeyDownEvent, window, cx| {
            let k = &event.keystroke;
            if k.modifiers.modified() {
                return;
            }
            match k.key.as_str() {
                // `E` edits an open question in place; a closed one (its
                // answer) is edited on its owner's page.
                "e" if edits.is_some() => {
                    if let Some(q) = &edits {
                        page.start_edit(q, window, cx);
                    }
                }
                "enter" | "e" => cx.emit(PageEvent::Open(owner_route(owner))),
                "up" | "down" => {
                    let to = if k.key == "up" {
                        index.checked_sub(1)
                    } else {
                        Some(index + 1)
                    };
                    if let Some(i) = to.filter(|i| page.is_row(*i)) {
                        page.focus_row(i, window, cx);
                    }
                }
                _ => return,
            }
            cx.stop_propagation();
        }));
        if let Some(h) = self.row_focus.get(index) {
            row = row.track_focus(h);
        }
        row.into_any_element()
    }
}

impl QuestionsPage {
    /// Whether a question is drawn at `index`.
    fn is_row(&self, index: usize) -> bool {
        self.rows
            .iter()
            .any(|r| matches!(r, ListRow::Question(at, ..) if *at == index))
    }

    /// The question at `index` takes the keyboard, scrolled into view.
    fn focus_row(&self, index: usize, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(h) = self.row_focus.get(index) {
            window.focus(h, cx);
        }
        let row = self
            .rows
            .iter()
            .position(|r| matches!(r, ListRow::Question(at, ..) if *at == index));
        if let Some(row) = row.filter(|_| self.fitted) {
            ui::fitted::reveal_row(&self.list, row, index == 0);
        }
    }

    /// The list's rows under the filter.
    fn list_rows(&self, data: &Loaded, today: Date, locale: Locale) -> Vec<ListRow> {
        let groups = qm::page(&data.questions, self.filter, today, &data.order);
        if groups.is_empty() {
            return vec![ListRow::Empty(match self.filter {
                Filter::Open | Filter::All => tr(
                    locale,
                    Key::QuestionsNoneOpen,
                    &[("name", Arg::Text(&self.scope_name(locale, data)))],
                ),
                Filter::Overdue => text(locale, Key::QuestionsNoneOverdue),
                Filter::Closed => text(locale, Key::QuestionsNoneClosed),
            })];
        }
        let mut rows = Vec::new();
        let mut at = 0;
        for group in groups {
            if let Some(owner) = group.owner {
                let name = data.names.get(&owner).map_or("", String::as_str);
                let label = owner_label(locale, owner, name);
                rows.push(ListRow::Group(owner, label, group.questions.len()));
            }
            for q in group.questions {
                rows.push(ListRow::Question(at, Box::new(q), group.owner.is_none()));
                at += 1;
            }
        }
        rows
    }

    /// Take the rows of this frame: a focus handle each, the keyboard
    /// staying on its question, and the lazy list measured again when they moved.
    fn set_rows(&mut self, rows: Vec<ListRow>, window: &mut Window, cx: &mut Context<Self>) {
        let ids = |rows: &[ListRow]| -> Vec<QuestionId> {
            rows.iter()
                .filter_map(|r| match r {
                    ListRow::Question(_, q, _) => Some(q.id),
                    _ => None,
                })
                .collect()
        };
        let (was, now) = (ids(&self.rows), ids(&rows));
        while self.row_focus.len() < now.len() {
            self.row_focus.push(cx.focus_handle());
        }
        let focused = self.row_focus.iter().position(|h| h.is_focused(window));
        if let Some(to) = focused.and_then(|at| ui::row_after(&was, &now, at)) {
            window.focus(&self.row_focus[to], cx);
        }
        let measured = format!("{}|{:?}", crate::zoom::factor(), type_scale::text_size());
        let same = rows.len() == self.rows.len()
            && rows.iter().zip(&self.rows).all(|(a, b)| a.same_place(b));
        if !same || self.rows_key.0 != measured {
            // A row holding the keyboard is drawn out of view too, so its
            // keys go on.
            let top = self.list.logical_scroll_top();
            self.list.reset(0);
            self.list.splice_focusable(
                0..0,
                rows.iter().map(|r| match r {
                    ListRow::Question(at, ..) => self.row_focus.get(*at).cloned(),
                    _ => None,
                }),
            );
            let _ = self.list.clone().with_uniform_item_height(px(32.));
            self.list.scroll_to(top);
        }
        if self.rows_key.1 != self.filter {
            self.list.scroll_to(gpui::ListOffset::default());
        }
        self.rows_key = (measured, self.filter);
        self.rows = rows;
    }

    fn list_row(
        &self,
        row: usize,
        locale: Locale,
        t: &Tokens,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let (Some(entry), Some(data)) = (self.rows.get(row), &self.data) else {
            return div().into_any_element();
        };
        // Fitted, the first row starts 16 under the toolbar: the region's
        // 8 and 8 more.
        let top = px(if self.fitted && row == 0 { 8. } else { 16. });
        match entry {
            ListRow::Empty(line) => type_scale::UI
                .el()
                .pt(top)
                .text_color(t.text_tertiary)
                .child(line.clone())
                .into_any_element(),
            ListRow::Group(owner, label, count) => {
                let (owner, hover) = (*owner, t.fill_hover);
                let link =
                    div()
                        .id(("q-group", row))
                        .px(px(4.))
                        .mx(px(-4.))
                        .rounded(px(RADIUS_SM))
                        .cursor_pointer()
                        .hover(move |s| s.bg(hover))
                        .on_click(cx.listener(move |_, _, _, cx| {
                            cx.emit(PageEvent::Open(owner_route(owner)))
                        }))
                        .child(
                            type_scale::LABEL
                                .el()
                                .text_color(t.text_secondary)
                                .child(label.clone()),
                        );
                let count = type_scale::SMALL
                    .el()
                    .text_color(t.text_tertiary)
                    .font_features(type_scale::tabular())
                    .child(number(locale, *count as u64));
                div()
                    .pt(top)
                    .child(
                        div()
                            .h(px(28.))
                            .flex()
                            .flex_row()
                            .items_center()
                            .child(link)
                            .child(div().flex_1())
                            .child(count),
                    )
                    .into_any_element()
            }
            ListRow::Question(at, q, named) => {
                let today = due::today(cx);
                div()
                    .when(row == 0, |this| this.pt(top))
                    .child(self.row(q, *at, *named, data, today, locale, t, window, cx))
                    .into_any_element()
            }
        }
    }

    /// The load's failure, or "Opening...".
    fn stand_in(&self, locale: Locale, t: &Tokens, cx: &mut Context<Self>) -> Option<gpui::Div> {
        if self.data.is_some() && !self.load.failed() {
            return None;
        }
        Some(match self.load.body(true) {
            Body::Failed => {
                let me = cx.entity().downgrade();
                page_state::load_failed("questions", locale, t, move |_, cx| {
                    let _ = me.update(cx, |page, cx| {
                        page.load.retry(cx);
                        page.reload(cx);
                    });
                })
            }
            Body::Opening => page_state::opening(locale, t),
            _ => div(),
        })
    }

    /// "Epic Terminal · 3 open, 5 closed", then "Whole project" when the
    /// scope is below it.
    fn scope_line(
        &self,
        data: &Loaded,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> gpui::Div {
        let (open, closed) = qm::counts(&data.questions);
        let count = |key, n: usize| tr(locale, key, &[("n", Arg::Count(n as u64))]);
        let counts = format!(
            "{}, {}",
            count(Key::CountQuestionsOpen, open),
            count(Key::CountQuestionsClosed, closed)
        );
        let scope_line = tr(
            locale,
            Key::QuestionsScope,
            &[
                ("scope", Arg::Text(&self.scope_name(locale, data))),
                ("counts", Arg::Text(&counts)),
            ],
        );
        let project = data.project.0;
        type_scale::SMALL
            .el()
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .text_color(t.text_tertiary)
            .font_features(type_scale::tabular())
            .child(div().min_w_0().truncate().child(scope_line))
            .when(!matches!(self.scope, Owner::Project(_)), |this| {
                this.child(
                    div()
                        .id("q-whole")
                        .flex_none()
                        .text_color(t.accent)
                        .cursor_pointer()
                        .hover(|s| s.underline())
                        .on_click(cx.listener(move |_, _, _, cx| {
                            cx.emit(PageEvent::Open(Route::Questions(Owner::Project(project))))
                        }))
                        .child(text(locale, Key::QuestionsWholeProject)),
                )
            })
    }

    /// Open / Overdue / Closed / All, Overdue only while a question is late.
    fn segments(
        &self,
        late: bool,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> gpui::Div {
        let mut seg = ui::segmented(t);
        for f in Filter::ALL {
            if f == Filter::Overdue && !late {
                continue;
            }
            let key = match f {
                Filter::Open => Key::TableFilterOpen,
                Filter::Overdue => Key::TableFilterOverdue,
                Filter::Closed => Key::TableFilterClosed,
                Filter::All => Key::TableFilterAll,
            };
            seg = seg.child(
                ui::segment(
                    ("q-seg", f as usize),
                    text(locale, key),
                    self.filter == f,
                    t,
                )
                .on_click(cx.listener(move |page, _, _, cx| page.set_filter(f, cx))),
            );
        }
        seg
    }

    /// One region, the list under its segments (layout.md 4.2.2); `None`
    /// when the page is stacked.
    fn render_fitted(
        &mut self,
        late: bool,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        let widths = ui::fitted::columns(GridPage::List)?;
        let title = text(locale, Key::SectionQuestions);
        if let Some(state) = self.stand_in(locale, t, cx) {
            let head = ui::fitted::list_head(title, Some(String::new()), t);
            return Some(ui::fitted::whole(head, state));
        }
        let data = self.data.clone()?;
        let title = type_scale::TITLE
            .el()
            .text_color(t.text_primary)
            .child(title);
        let scope = self.scope_line(&data, locale, t, cx);
        let head = ui::fitted::head(title.into_any_element(), Some(scope.into_any_element()), t);
        let list = ui::fitted::lazy_list(
            &self.list,
            cx.processor(|page, row: usize, window, cx| {
                let t = cx.global::<Tokens>().clone();
                crate::fade::with_menus(page, window, cx, |page, window, cx| {
                    page.list_row(row, settings::locale(cx), &t, window, cx)
                })
            }),
        );
        let columns = vec![Column {
            width: widths[0],
            items: vec![Item::Region(Region {
                key: "questions.list",
                header: Some(
                    div()
                        .flex()
                        .child(self.segments(late, locale, t, cx))
                        .into_any_element(),
                ),
                body: Some(list),
                shape: Shape::FLEX.lazy(),
            })],
        }];
        ui::fitted::page(&self.fit, cx.entity_id(), "", head, columns, None, t)
    }
}

impl Render for QuestionsPage {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        crate::fade::with_menus(self, window, cx, Self::draw)
    }
}

crate::fading_menus!(QuestionsPage { ; in edit { 0: date_picker @ date_anchor } });

impl QuestionsPage {
    fn draw(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let t = cx.global::<Tokens>().clone();
        let locale = settings::locale(cx);
        let today = due::today(cx);
        // Overdue only while an open question is late; the filter falls
        // back to Open when it goes.
        let late = self
            .data
            .as_ref()
            .is_some_and(|d| qm::has_overdue(&d.questions, today));
        if self.data.is_some() && self.filter == Filter::Overdue && !late {
            self.filter = Filter::Open;
        }
        let rows = match &self.data {
            Some(data) => self.list_rows(data, today, locale),
            None => Vec::new(),
        };
        self.set_rows(rows, window, cx);
        self.restore_kept(window, cx);
        let page = self.render_fitted(late, locale, &t, cx);
        self.fitted = page.is_some();
        if let Some(page) = page {
            return div()
                .size_full()
                .track_focus(&self.focus)
                .child(page)
                .into_any_element();
        }

        let mut column = ui::column().child(
            type_scale::TITLE
                .el()
                .text_color(t.text_primary)
                .child(text(locale, Key::SectionQuestions)),
        );
        if let Some(state) = self.stand_in(locale, &t, cx) {
            column = column.child(state.mt(px(32.)));
        } else if let Some(data) = self.data.clone() {
            column = column
                .child(self.scope_line(&data, locale, &t, cx).mt(px(8.)))
                .child(self.segments(late, locale, &t, cx).mt(px(24.)));
            for row in 0..self.rows.len() {
                column = column.child(self.list_row(row, locale, &t, window, cx));
            }
        }
        ui::page_scroll("questions-page")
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
            .track_focus(&self.focus)
            .child(column)
            .into_any_element()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use acta_core::model::{EntryId, EpicId, QuestionStatus, Stamp, TopicId};

    /// A failed load shows the load error, never "No open questions"
    /// (components.md 5, Page states).
    #[gpui::test]
    async fn a_failed_load_is_the_load_error_not_empty(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = crate::page_state::test_support::temp_db();
        let p = db
            .lock()
            .create_project("Acta", "", acta_core::model::Author::Human)
            .unwrap();
        let loaded = crate::page_state::test_support::check_failing_load(cx, &db, |cx| {
            query(&db, Owner::Project(p), cx)
        })
        .await;
        assert!(loaded.questions.is_empty());
    }

    fn sample() -> Question {
        Question {
            id: QuestionId(1),
            project: ProjectId(1),
            owner: Owner::Project(ProjectId(1)),
            text: "Can Alexandre keep the v1 export until March?".into(),
            asked_to: None,
            expected_on: None,
            status: QuestionStatus::Open,
            answer: None,
            resolved_at: None,
            resolved_by: None,
            decision_entry: None,
            position: 0,
            created_by: Author::Human,
            stamp: Stamp {
                uuid: String::new(),
                created_at: 0,
                updated_at: 0,
                updated_by: Author::Human,
                deleted_at: None,
                deleted_by: None,
            },
        }
    }

    /// One region with the list, drawn in columns, and `Down` past the last
    /// question stays on it; the list alone when stacked.
    #[gpui::test]
    fn the_list_takes_the_page(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = crate::page_state::test_support::temp_db();
        let p = {
            let mut store = db.lock();
            let p = store.create_project("Acta", "", Author::Human).unwrap();
            for i in 0..40 {
                store
                    .ask(
                        acta_core::store::NewQuestion {
                            owner: Owner::Project(p),
                            text: format!("Question {i}?"),
                            asked_to: None,
                            expected_on: None,
                        },
                        Author::Claude,
                    )
                    .unwrap();
            }
            p
        };
        for (size, fitted) in [
            ((1180., 840.), true),
            ((1660., 1020.), true),
            ((900., 840.), false),
        ] {
            let drawn = ui::fitted::test_support::draw(cx, size, |_, cx| {
                let ws = cx.new(|cx| Workspace::new(db.clone(), cx));
                QuestionsPage::new(ws, Owner::Project(p), Filter::Open, cx)
            });
            let page = drawn.page.clone();
            let cx = drawn.cx;
            page.read_with(cx, |page, _| {
                assert_eq!(page.fitted, fitted);
                // The project's header, then its questions.
                assert_eq!(page.rows.len(), 41);
                if fitted {
                    assert_eq!(page.fit.borrow().shown(), [vec!["questions.list"]]);
                }
            });
            page.update_in(cx, |page, window, cx| page.focus_row(39, window, cx));
            cx.run_until_parked();
            cx.simulate_keystrokes("down up");
            page.update_in(cx, |page, window, _| {
                assert!(page.row_focus[38].is_focused(window));
            });
            page.update(cx, |page, cx| page.set_filter(Filter::Closed, cx));
            cx.run_until_parked();
            page.read_with(cx, |page, _| {
                assert!(matches!(page.rows[..], [ListRow::Empty(_)]))
            });
        }
    }

    /// A question that comes before the row holding the keyboard does not
    /// take it.
    #[gpui::test]
    fn the_keyboard_stays_on_its_question(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = crate::page_state::test_support::temp_db();
        let (p, topic) = {
            let mut store = db.lock();
            let p = store.create_project("Acta", "", Author::Human).unwrap();
            let topic = store
                .create_topic(
                    acta_core::store::NewTopic {
                        project: p,
                        epic: None,
                        title: "Terminal".into(),
                        description: String::new(),
                        status: acta_core::model::Status::Active,
                    },
                    Author::Human,
                )
                .unwrap();
            (p, topic)
        };
        let ask = |owner, text: &str| {
            let question = acta_core::store::NewQuestion {
                owner,
                text: text.into(),
                asked_to: None,
                expected_on: None,
            };
            db.lock().ask(question, Author::Claude).unwrap()
        };
        let kept = ask(Owner::Topic(topic), "Keep the v1 export?");
        let drawn = ui::fitted::test_support::draw(cx, (1180., 840.), |_, cx| {
            let ws = cx.new(|cx| Workspace::new(db.clone(), cx));
            QuestionsPage::new(ws, Owner::Project(p), Filter::Open, cx)
        });
        let page = drawn.page.clone();
        let cx = drawn.cx;
        page.update_in(cx, |page, window, cx| page.focus_row(0, window, cx));
        ask(Owner::Project(p), "A date?");
        page.update(cx, |page, cx| page.reload(cx));
        cx.run_until_parked();
        page.update_in(cx, |page, window, _| {
            let at = page.row_focus.iter().position(|h| h.is_focused(window));
            let on = page.rows.iter().find_map(|r| match r {
                ListRow::Question(i, q, _) if Some(*i) == at => Some(q.id),
                _ => None,
            });
            assert_eq!((at, on), (Some(1), Some(kept)));
        });
    }

    #[test]
    fn a_question_is_edited_from_the_place_of_its_owner() {
        let mut epics = HashMap::new();
        epics.insert(TopicId(4), EpicId(2));
        let q = |owner| Question { owner, ..sample() };
        let project = sample().project;
        assert_eq!(
            place_of(&q(Owner::Topic(TopicId(4))), &epics),
            Place {
                project,
                epic: Some(EpicId(2))
            }
        );
        assert_eq!(
            place_of(&q(Owner::Topic(TopicId(5))), &epics),
            Place {
                project,
                epic: None
            }
        );
        assert_eq!(
            place_of(&q(Owner::Epic(EpicId(3))), &epics).epic,
            Some(EpicId(3))
        );
    }

    #[test]
    fn the_logged_link_focuses_the_entry_on_its_topic() {
        assert!(matches!(
            logged_event(Owner::Topic(TopicId(4)), Some(EntryId(9))),
            PageEvent::OpenEntry(TopicId(4), EntryId(9))
        ));
        assert!(matches!(
            logged_event(Owner::Topic(TopicId(4)), None),
            PageEvent::Open(Route::Topic(TopicId(4)))
        ));
        assert!(matches!(
            logged_event(Owner::Epic(EpicId(2)), Some(EntryId(9))),
            PageEvent::Open(Route::Epic(EpicId(2)))
        ));
    }
}
