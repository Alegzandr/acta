//! A meeting transcript's page (docs/design/components-transcripts.md 5;
//! ADR 0016): the title (click to rename), its day and people, a meta
//! line, the processed state with what came out of it, and the text, one
//! row per line with the speaker shown when it changes. The text is
//! read-only and drawn lazily (a list of up to 20,000 rows). Keyed by the
//! transcript's id, so it comes back after a restart.

use std::cell::{Cell, RefCell};
use std::rc::Rc;
use std::sync::Arc;

use acta_core::model::{
    Author, ContactId, Owner, Place, ProjectId, Record, Transcript, TranscriptId,
};
use acta_core::store::TranscriptPatch;
use acta_ui::component::input::{Input, InputEvent, InputState};
use gpui::prelude::FluentBuilder as _;
use gpui::{
    AnyElement, App, AppContext, ClipboardItem, Context, Entity, EventEmitter, FocusHandle,
    Focusable, InteractiveElement, IntoElement, KeyDownEvent, ListAlignment, ListOffset, ListState,
    MouseButton, MouseDownEvent, ParentElement, Pixels, Point, Render, SharedString,
    StatefulInteractiveElement, Styled, StyledText, Subscription, Task, Window, div, list,
};

use crate::contact_picker::{ContactPicker, Mode, PickerEvent, Value};
use crate::due::Outcome;
use crate::due_picker::{DuePicker, DuePickerEvent};
use crate::file_viewer::select::{Painted, Selection};
use crate::i18n::{Arg, Key, Locale, text, tr};
use crate::icons::{Icon, icon};
use crate::menu::{Align, AnchorBounds};
use crate::page_state::{self, Body, PageLoad};
use crate::record_page::PageEvent;
use crate::route::Route;
use crate::settings;
use crate::theme::{RADIUS_SM, Tokens};
use crate::transcripts_model::{self as model, Row};
use crate::type_scale;
use crate::ui::fitted::{Column, FitState, Item, REGION_SIDE, Region, Shape};
use crate::ui::page_grid::GridPage;
use crate::ui::{self, Variant};
use crate::when;
use crate::workspace::{ToastKind, Workspace};
use crate::zoom::px;
use select::{Drag, Drawn, DrawnRow};

mod find;
mod select;

/// Where an output opens.
#[derive(Clone, Debug, PartialEq)]
enum Target {
    Route(Route),
    Entry(acta_core::model::TopicId, acta_core::model::EntryId),
}

/// The glyph that says what kind of record an output is.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Glyph {
    Icon(Icon),
    /// A topic: its status.
    Status(acta_core::model::Status),
}

/// One record that came out of the transcript, as its row reads.
#[derive(Clone, Debug, PartialEq)]
struct Output {
    glyph: Glyph,
    /// The record's title or first line; empty once it is deleted.
    title: String,
    /// "T-5#3", "Q-12".
    id: String,
    /// `None`: deleted since.
    open: Option<Target>,
}

#[derive(Clone, Debug)]
struct Loaded {
    transcript: Transcript,
    outputs: Vec<Output>,
    place: Place,
}

/// The time column, the speaker column (components-transcripts.md 5).
const TIME_W: f32 = 64.;
const SPEAKER_W: f32 = 160.;
/// The space between the columns of a line.
const ROW_GAP: f32 = 8.;
/// The space under the stacked page's header, above the text.
const HEADER_BOTTOM: f32 = 16.;

/// The page's menu.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum MenuItem {
    MarkNotProcessed,
    Delete,
}

fn load(store: &acta_core::Store, id: TranscriptId) -> acta_core::Result<Loaded> {
    let transcript = store.transcript(id)?;
    let place = match transcript.owner {
        Owner::Topic(t) => Place {
            project: transcript.project,
            epic: store.topic(t)?.epic,
        },
        Owner::Epic(e) => Place {
            project: transcript.project,
            epic: Some(e),
        },
        Owner::Project(p) => Place {
            project: p,
            epic: None,
        },
    };
    let outputs = transcript
        .outputs
        .iter()
        .map(|o| output(store, o.record))
        .collect();
    Ok(Loaded {
        transcript,
        outputs,
        place,
    })
}

/// The page's load.
fn query(db: &crate::db::Db, id: TranscriptId, cx: &App) -> Task<acta_core::Result<Loaded>> {
    db.load(cx, move |store| load(store, id))
}

/// An output's row: what it is, its title, its id, and where it opens
/// while it lives.
fn output(store: &acta_core::Store, record: Option<Record>) -> Output {
    let line = |s: &str| s.lines().next().unwrap_or_default().to_owned();
    let gone = |glyph: Icon, id: String| Output {
        glyph: Glyph::Icon(glyph),
        title: String::new(),
        id,
        open: None,
    };
    let Some(record) = record else {
        return gone(Icon::File, String::new());
    };
    let kind = match record {
        Record::Topic(_) => Icon::Circle,
        Record::Epic(_) => Icon::Layers,
        Record::Entry(_) => Icon::MessageSquare,
        Record::Question(_) => Icon::CircleQuestionMark,
        Record::Contact(_) => Icon::User,
        _ => Icon::File,
    };
    let live = |glyph: Glyph, title: String, route: Route| {
        Some(Output {
            glyph,
            title,
            id: record.to_string(),
            open: Some(Target::Route(route)),
        })
    };
    let found = match record {
        Record::Topic(t) => store
            .topic(t)
            .ok()
            .and_then(|topic| live(Glyph::Status(topic.status), topic.title, Route::Topic(t))),
        Record::Epic(e) => store
            .epic(e)
            .ok()
            .and_then(|epic| live(Glyph::Icon(kind), epic.title, Route::Epic(e))),
        Record::Entry(e) => store.entry(e).ok().map(|entry| {
            use acta_core::model::EntryKind;
            let glyph = match entry.kind {
                EntryKind::Decision => Icon::Signpost,
                EntryKind::Discussion => Icon::MessageSquare,
                EntryKind::Progress | EntryKind::System => Icon::GitCommitHorizontal,
            };
            let id = match entry.seq {
                Some(n) => format!("{}#{n}", entry.topic),
                None => entry.topic.to_string(),
            };
            if entry.stamp.deleted_at.is_some() {
                return gone(glyph, id);
            }
            Output {
                glyph: Glyph::Icon(glyph),
                title: line(&entry.text),
                id,
                open: Some(Target::Entry(entry.topic, e)),
            }
        }),
        Record::Question(q) => store.question(q).ok().and_then(|question| {
            live(
                Glyph::Icon(kind),
                line(&question.text),
                Route::Questions(question.owner),
            )
        }),
        Record::Contact(c) => store
            .contact(c)
            .ok()
            .and_then(|contact| live(Glyph::Icon(kind), contact.name, Route::Contact(c))),
        Record::Kb(k) => store.kb_entry(k).ok().and_then(|entry| {
            let glyph = match entry.kind {
                acta_core::model::KbKind::Document => Icon::FileText,
                acta_core::model::KbKind::Memory => Icon::Pin,
            };
            live(Glyph::Icon(glyph), entry.title, Route::Kb(k))
        }),
        _ => None,
    };
    found.unwrap_or_else(|| gone(kind, record.to_string()))
}

pub struct TranscriptPage {
    ws: Entity<Workspace>,
    pub id: TranscriptId,
    data: Option<Loaded>,
    rows: Arc<Vec<Row>>,
    timed: bool,
    gone: bool,
    load: PageLoad,
    list: ListState,
    /// Fitted (layout.md 4.2.2): the text beside its properties; the list
    /// then holds the text alone.
    fit: Rc<RefCell<FitState>>,
    fitted: bool,
    /// The stacked page's header, as last drawn.
    header_h: Rc<Cell<Pixels>>,
    find: Option<find::Find>,
    selection: Option<Selection>,
    drag: Option<Drag>,
    drawn: Drawn,
    /// The text's context menu, where it was asked for.
    text_menu: Option<Point<Pixels>>,
    focus: FocusHandle,
    /// The outputs' rows, in order.
    output_focus: Vec<FocusHandle>,
    title_edit: Option<Entity<InputState>>,
    date_picker: Option<Entity<DuePicker>>,
    date_anchor: AnchorBounds,
    date_focus: FocusHandle,
    people: Option<Entity<ContactPicker>>,
    menu: Option<usize>,
    menu_anchor: AnchorBounds,
    /// Scroll (the first row shown) and focus across launches.
    keep: Option<crate::page_keep::Keep>,
    keep_write: Task<()>,
    seen_revision: u64,
    _load: Task<()>,
    _text: Task<()>,
    _title_sub: Option<Subscription>,
    _date_sub: Option<Subscription>,
    _people_sub: Option<Subscription>,
    _subs: Vec<Subscription>,
}

impl EventEmitter<PageEvent> for TranscriptPage {}

impl Focusable for TranscriptPage {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

impl TranscriptPage {
    pub fn new(ws: Entity<Workspace>, id: TranscriptId, cx: &mut Context<Self>) -> Self {
        let subs = vec![cx.observe(&ws, |page, ws, cx| {
            let revision = ws.read(cx).revision;
            if revision != page.seen_revision {
                page.seen_revision = revision;
                page.reload(cx);
            }
        })];
        let list = ListState::new(1, ListAlignment::Top, gpui::px(400.));
        let mut page = Self {
            ws,
            id,
            data: None,
            rows: Arc::default(),
            timed: false,
            gone: false,
            load: PageLoad::new(),
            list,
            fit: Default::default(),
            fitted: false,
            header_h: Rc::default(),
            find: None,
            selection: None,
            drag: None,
            drawn: Drawn::default(),
            text_menu: None,
            focus: cx.focus_handle(),
            output_focus: Vec::new(),
            title_edit: None,
            date_picker: None,
            date_anchor: AnchorBounds::default(),
            date_focus: cx.focus_handle(),
            people: None,
            menu: None,
            menu_anchor: AnchorBounds::default(),
            keep: Some(crate::page_keep::Keep::new(Route::Transcript(id).key(), cx)),
            keep_write: Task::ready(()),
            seen_revision: 0,
            _load: Task::ready(()),
            _text: Task::ready(()),
            _title_sub: None,
            _date_sub: None,
            _people_sub: None,
            _subs: subs,
        };
        let scroll_page = cx.entity().downgrade();
        page.list.set_scroll_handler(move |event, _, cx| {
            let first = event.visible_range.start;
            let _ = scroll_page.update(cx, |page, cx| page.scrolled(first, cx));
        });
        page.reload(cx);
        page.load_text(cx);
        page
    }

    /// What Resume keeps of this page (interaction.md 6.6): its route key;
    /// the scroll is kept as the first row shown.
    pub fn kept_state(&self, _: &Window, _: &App) -> Option<(String, Option<String>)> {
        Some((self.keep.as_ref()?.route().to_owned(), None))
    }

    /// The first row shown is kept 500 ms after the scroll stops.
    fn scrolled(&mut self, first: usize, cx: &mut Context<Self>) {
        let Some(route) = self.keep.as_ref().map(|k| k.route().to_owned()) else {
            return;
        };
        let timer = cx
            .background_executor()
            .timer(std::time::Duration::from_millis(500));
        self.keep_write = cx.spawn(async move |_, cx| {
            timer.await;
            cx.update(|cx| {
                if settings::current(cx).pages.get(&route).map(|s| s.scroll) != Some(first as u32) {
                    settings::change(cx, |p| {
                        crate::resume::set_scroll(&mut p.pages, &route, first as f32);
                    });
                }
            });
        });
    }

    /// The transcript's owner, once loaded (the breadcrumb, the tools).
    pub fn owner(&self) -> Option<Owner> {
        self.data.as_ref().map(|d| d.transcript.owner)
    }

    /// The title, for the tab and the breadcrumb.
    pub fn title(&self) -> Option<String> {
        self.data.as_ref().map(|d| d.transcript.title.clone())
    }

    fn project(&self) -> Option<ProjectId> {
        self.data.as_ref().map(|d| d.transcript.project)
    }

    fn reload(&mut self, cx: &mut Context<Self>) {
        self.load.begin(cx);
        let task = query(&self.ws.read(cx).db, self.id, cx);
        self._load = cx.spawn(async move |page, cx| {
            let loaded = task.await;
            let _ = page.update(cx, |page, cx| {
                match loaded {
                    // Deleted (or purged): the deleted notice. Any other
                    // failure is the load error, never "deleted".
                    Err(acta_core::Error::NotFound(_)) => {
                        page.load.answer("transcript", Ok(()));
                        page.gone = true;
                    }
                    loaded => {
                        if let Some(data) = page.load.answer("transcript", loaded) {
                            let first = page.data.is_none();
                            let project = data.transcript.project;
                            let outputs = data.outputs.len();
                            page.output_focus.resize_with(outputs, || {
                                cx.focus_handle().tab_index(0).tab_stop(true)
                            });
                            page.data = Some(data);
                            page.gone = false;
                            if first {
                                cx.emit(PageEvent::Located(project));
                            }
                        }
                    }
                }
                cx.notify();
            });
        });
    }

    /// The text, read and split into rows off the UI thread, once: it
    /// never changes.
    fn load_text(&mut self, cx: &mut Context<Self>) {
        let id = self.id;
        let task = self.ws.read(cx).db.run(cx, move |store| {
            Ok(model::rows(&store.transcript_text(id)?))
        });
        self._text = cx.spawn(async move |page, cx| {
            let Ok((rows, timed)) = task.await else {
                return;
            };
            let _ = page.update(cx, |page, cx| {
                page.list.reset(rows.len() + 1);
                page.rows = Arc::new(rows);
                page.timed = timed;
                page.search(cx);
                if let Some(kept) = page.keep.as_mut().and_then(crate::page_keep::Keep::take)
                    && kept.scroll > 0
                {
                    page.list.scroll_to(ListOffset {
                        item_ix: kept.scroll as usize,
                        offset_in_item: gpui::px(0.),
                    });
                }
                cx.notify();
            });
        });
    }

    // ---- editing ----

    pub fn edit_title(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(data) = &self.data else { return };
        let value = data.transcript.title.clone();
        let input = cx.new(|cx| InputState::new(window, cx).default_value(value));
        input.update(cx, |s, cx| {
            s.focus(window, cx);
            s.select_all(window, cx);
        });
        let sub = cx.subscribe_in(
            &input,
            window,
            |page, input, event: &InputEvent, window, cx| match event {
                InputEvent::PressEnter { .. } | InputEvent::Blur => {
                    let value = input.read(cx).value().trim().to_owned();
                    page.commit_title(value, window, cx);
                }
                InputEvent::Change => {
                    let v = input.read(cx).value().to_string();
                    let max = acta_core::store::TRANSCRIPT_TITLE_MAX;
                    if v.chars().count() > max {
                        let cut: String = v.chars().take(max).collect();
                        input.update(cx, |s, cx| s.set_value(cut, window, cx));
                    }
                }
                _ => {}
            },
        );
        self._title_sub = Some(sub);
        self.title_edit = Some(input);
        cx.notify();
    }

    fn commit_title(&mut self, value: String, window: &mut Window, cx: &mut Context<Self>) {
        if self.title_edit.take().is_none() {
            return;
        }
        let Some(data) = self.data.as_mut() else {
            return;
        };
        // An emptied title keeps the old one.
        if !value.is_empty() && value != data.transcript.title {
            data.transcript.title = value.clone();
            self.patch(
                TranscriptPatch {
                    title: Some(value),
                    ..TranscriptPatch::default()
                },
                cx,
            );
        }
        window.focus(&self.focus, cx);
        cx.notify();
    }

    fn patch(&mut self, patch: TranscriptPatch, cx: &mut Context<Self>) {
        let (id, project) = (self.id, self.project());
        self.ws
            .update(cx, |ws, cx| ws.edit_transcript(id, project, patch, cx));
    }

    pub fn open_date_picker(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(data) = &self.data else { return };
        let current = data.transcript.met_on;
        let today = crate::due::today(cx);
        let picker = cx.new(|cx| DuePicker::new(today, current, window, cx));
        let sub = cx.subscribe_in(
            &picker,
            window,
            |page, _, event: &DuePickerEvent, window, cx| {
                let DuePickerEvent::Done(outcome) = *event;
                page.date_picker = None;
                if let Outcome::Set(day) = outcome
                    && let Some(data) = page.data.as_mut()
                    && data.transcript.met_on != day
                {
                    data.transcript.met_on = day;
                    page.patch(
                        TranscriptPatch {
                            met_on: Some(day),
                            ..TranscriptPatch::default()
                        },
                        cx,
                    );
                }
                window.focus(&page.date_focus, cx);
                cx.notify();
            },
        );
        self._date_sub = Some(sub);
        self.date_picker = Some(picker);
        cx.notify();
    }

    fn set_people(&mut self, people: Vec<ContactId>, cx: &mut Context<Self>) {
        self.patch(
            TranscriptPatch {
                participants: Some(people),
                ..TranscriptPatch::default()
            },
            cx,
        );
    }

    fn remove_person(&mut self, id: ContactId, cx: &mut Context<Self>) {
        let Some(data) = self.data.as_mut() else {
            return;
        };
        data.transcript.participants.retain(|c| c.id != id);
        let people = data.transcript.participants.iter().map(|c| c.id).collect();
        self.set_people(people, cx);
        cx.notify();
    }

    fn open_people(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(data) = &self.data else { return };
        let place = data.place;
        let ws = self.ws.clone();
        let picker =
            cx.new(|cx| ContactPicker::new(ws, place, Value::None, Mode::Popover, window, cx));
        picker.update(cx, |p, cx| p.focus(window, cx));
        let sub = cx.subscribe_in(
            &picker,
            window,
            |page, _, event: &PickerEvent, window, cx| match event {
                PickerEvent::Taken(Value::Contact(id, name), _) => {
                    let (id, name) = (*id, name.clone());
                    page.people = None;
                    if let Some(data) = page.data.as_mut()
                        && !data.transcript.participants.iter().any(|c| c.id == id)
                    {
                        data.transcript
                            .participants
                            .push(acta_core::model::ContactRef {
                                id,
                                name,
                                in_trash: false,
                            });
                        let people = data.transcript.participants.iter().map(|c| c.id).collect();
                        page.set_people(people, cx);
                    }
                    window.focus(&page.focus, cx);
                    cx.notify();
                }
                PickerEvent::Taken(Value::New(name), _) => {
                    // A new contact is made where the transcript is, then
                    // named on it.
                    let name = name.clone();
                    page.people = None;
                    page.add_new_person(name, cx);
                    window.focus(&page.focus, cx);
                    cx.notify();
                }
                PickerEvent::Cancel | PickerEvent::Taken(Value::None, _) => {
                    page.people = None;
                    window.focus(&page.focus, cx);
                    cx.notify();
                }
                _ => {}
            },
        );
        self._people_sub = Some(sub);
        self.people = Some(picker);
        cx.notify();
    }

    fn add_new_person(&mut self, name: String, cx: &mut Context<Self>) {
        let Some(data) = &self.data else { return };
        let (id, place, project) = (self.id, data.place, data.transcript.project);
        let mut people: Vec<ContactId> =
            data.transcript.participants.iter().map(|c| c.id).collect();
        self.ws.update(cx, |ws, cx| {
            ws.undoable(cx, Some(project), None, move |store| {
                let back = crate::workspace::transcript_fields(store, id)?;
                let contact = store.create_contact(
                    &name,
                    crate::contacts_model::default_level(place.project),
                    Author::Human,
                )?;
                people.push(contact);
                store.edit_transcript(
                    id,
                    TranscriptPatch {
                        participants: Some(people),
                        ..TranscriptPatch::default()
                    },
                    Author::Human,
                )?;
                Ok((
                    // The transcript lets go of the contact first.
                    crate::workspace::Undo::Many(vec![
                        crate::workspace::Undo::TranscriptFields {
                            id,
                            back,
                            expect: crate::workspace::transcript_fields(store, id)?,
                        },
                        crate::workspace::Undo::Delete(Record::Contact(contact)),
                    ]),
                    (),
                ))
            })
        });
    }

    fn choose(&mut self, item: MenuItem, cx: &mut Context<Self>) {
        self.menu = None;
        match item {
            MenuItem::MarkNotProcessed => {
                let (id, project) = (self.id, self.project());
                self.ws
                    .update(cx, |ws, cx| ws.clear_transcript_mark(id, project, cx));
            }
            MenuItem::Delete => self.delete(cx),
        }
        cx.notify();
    }

    pub fn delete(&mut self, cx: &mut Context<Self>) {
        let (record, project) = (Record::Transcript(self.id), self.project());
        self.ws.update(cx, |ws, cx| ws.delete(record, project, cx));
    }

    fn restore(&mut self, cx: &mut Context<Self>) {
        let (record, project) = (Record::Transcript(self.id), self.project());
        self.ws
            .update(cx, |ws, cx| ws.restore(record, project, None, cx).detach());
    }

    fn menu_items(&self) -> Vec<MenuItem> {
        let processed = self
            .data
            .as_ref()
            .is_some_and(|d| d.transcript.is_processed());
        let mut items = Vec::new();
        if processed {
            items.push(MenuItem::MarkNotProcessed);
        }
        items.push(MenuItem::Delete);
        items
    }

    fn copy_command(&mut self, cx: &mut Context<Self>) {
        cx.write_to_clipboard(ClipboardItem::new_string(model::ask_command(self.id)));
        let locale = settings::locale(cx);
        self.ws.update(cx, |ws, cx| {
            ws.toast(text(locale, Key::CommonCopied), ToastKind::Done, cx)
        });
    }

    /// The palette's commands on this page (interaction.md 6.1).
    pub fn run(
        &mut self,
        command: crate::commands::TranscriptCommand,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        use crate::commands::TranscriptCommand as R;
        match command {
            R::Rename => self.edit_title(window, cx),
            R::Date => self.open_date_picker(window, cx),
            R::AddPerson => self.open_people(window, cx),
            R::CopyCommand => self.copy_command(cx),
            R::MarkNotProcessed => self.choose(MenuItem::MarkNotProcessed, cx),
            R::Find => self.open_find(window, cx),
            R::Delete => self.delete(cx),
        }
    }

    /// Whether the open transcript is processed (`None` until loaded).
    pub fn processed(&self) -> Option<bool> {
        self.data.as_ref().map(|d| d.transcript.is_processed())
    }

    /// The text scrolls from the keyboard: a line, a page, the ends.
    fn scroll_key(&mut self, key: &str) {
        let line = px(type_scale::READING.line());
        let page = (self.list.viewport_bounds().size.height - line * 2.).max(line);
        match key {
            "up" => self.list.scroll_by(-line),
            "down" => self.list.scroll_by(line),
            "pageup" => self.list.scroll_by(-page),
            "pagedown" => self.list.scroll_by(page),
            "home" => self.list.scroll_to(ListOffset::default()),
            _ => self
                .list
                .scroll_to_reveal_item(self.list.item_count().saturating_sub(1)),
        }
    }

    // ---- rendering ----

    fn render_item(
        &mut self,
        ix: usize,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let t = cx.global::<Tokens>().clone();
        if self.fitted {
            // What the header holds has its own region; the region pads.
            return match ix.checked_sub(1).and_then(|at| self.rows.get(at)) {
                Some(row) => self.render_row(ix, row, &t, cx),
                None => div().into_any_element(),
            };
        }
        let inner = if ix == 0 {
            self.render_header(window, &t, cx)
        } else {
            match self.rows.get(ix - 1) {
                Some(row) => self.render_row(ix, row, &t, cx),
                None => div().into_any_element(),
            }
        };
        stacked_column(inner).into_any_element()
    }

    fn render_header(
        &mut self,
        window: &mut Window,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let locale = settings::locale(cx);
        let height = self.header_h.clone();
        let mut column = div()
            .relative()
            .w_full()
            .pt(px(32.))
            .pb(px(HEADER_BOTTOM))
            .flex()
            .flex_col()
            .child(ui::measure(move |bounds, _| height.set(bounds.size.height)));
        if let Some(state) = self.stand_in(locale, t, cx) {
            column = column.child(state);
            if self.load.failed() {
                return column.into_any_element();
            }
        }
        column = column.children(self.gone_el(locale, t, cx).map(|n| n.mb(px(16.))));
        let Some(data) = self.data.clone() else {
            return column.into_any_element();
        };
        let tr_ = &data.transcript;
        column = column.child(self.render_title(tr_, locale, t, cx));
        column = column
            .child(
                div()
                    .mt(px(12.))
                    .child(self.render_properties(&data, locale, window, t, cx)),
            )
            .child(meta_line(tr_, locale, t))
            .child(self.render_processed(&data, locale, t, cx))
            .child(div().mt(px(24.)).h(px(1.)).bg(t.border_subtle))
            .children(self.find_in_header(t, cx));
        column.into_any_element()
    }

    /// The load's failure, or "Opening...".
    fn stand_in(&self, locale: Locale, t: &Tokens, cx: &mut Context<Self>) -> Option<gpui::Div> {
        match self.load.body(self.data.is_none()) {
            Body::Failed => {
                let me = cx.entity().downgrade();
                Some(page_state::load_failed(
                    "transcript",
                    locale,
                    t,
                    move |_, cx| {
                        let _ = me.update(cx, |page, cx| {
                            page.load.retry(cx);
                            page.reload(cx);
                        });
                    },
                ))
            }
            Body::Opening => Some(page_state::opening(locale, t)),
            _ => None,
        }
    }

    /// The deleted notice, with Restore while its title is known.
    fn gone_el(&self, locale: Locale, t: &Tokens, cx: &mut Context<Self>) -> Option<gpui::Div> {
        self.gone.then(|| {
            ui::notice(
                Some((Icon::Info, t.text_secondary)),
                text(locale, Key::DeletedNotice),
                t,
            )
            .when(self.data.is_some(), |n| {
                n.child(
                    ui::button(
                        "transcript-restore",
                        text(locale, Key::DeletedRestore),
                        Variant::Ghost,
                        false,
                        t,
                    )
                    .on_click(cx.listener(|page, _, _, cx| page.restore(cx))),
                )
            })
        })
    }

    /// The text beside the properties and what came out of it (layout.md
    /// 4.2.2); `None` when the page is stacked.
    fn render_fitted(&mut self, window: &mut Window, cx: &mut Context<Self>) -> Option<AnyElement> {
        let widths = ui::fitted::columns(GridPage::Transcript)?;
        let t = &cx.global::<Tokens>().clone();
        let locale = settings::locale(cx);
        let state = self.stand_in(locale, t, cx);
        let gone = self.gone_el(locale, t, cx);
        let Some(data) = self.data.clone().filter(|_| state.is_none()) else {
            let head = ui::fitted::list_head(String::new(), None, t);
            return Some(ui::fitted::whole(
                head,
                div().children(state).children(gone),
            ));
        };
        self.fitted = true;
        let head = ui::fitted::head(self.render_title(&data.transcript, locale, t, cx), None, t);
        let text = ui::fitted::lazy_list(
            &self.list,
            cx.processor(|page, ix: usize, window, cx| page.render_item(ix, window, cx)),
        );
        let about = {
            let _scope = ui::column_scope(widths[1] - 2. * REGION_SIDE, REGION_SIDE);
            div()
                .flex()
                .flex_col()
                .child(self.render_properties(&data, locale, window, t, cx))
                .child(meta_line(&data.transcript, locale, t))
                .child(self.render_processed(&data, locale, t, cx))
        };
        let find = self.find_bar(t, cx).map(IntoElement::into_any_element);
        let column = |width, key, header, body, shape| Column {
            width,
            items: vec![Item::Region(Region {
                key,
                header,
                body: Some(body),
                shape,
            })],
        };
        let columns = vec![
            column(
                widths[0],
                "transcript.text",
                find,
                text,
                Shape::FLEX.lazy(),
            ),
            column(
                widths[1],
                "transcript.properties",
                None,
                about.into_any_element(),
                Shape::FLEX,
            ),
        ];
        let bar = gone.map(|notice| {
            div()
                .px(px(REGION_SIDE))
                .py(px(8.))
                .child(notice)
                .into_any_element()
        });
        let page = ui::fitted::page(&self.fit, cx.entity_id(), "", head, columns, bar, t);
        self.fitted = page.is_some();
        page
    }

    fn render_title(
        &self,
        tr_: &Transcript,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        if let Some(input) = &self.title_edit {
            return type_scale::TITLE
                .el()
                .border_b(px(1.))
                .border_color(t.border_strong)
                .child(ui::role_input(Input::new(input), type_scale::TITLE))
                .into_any_element();
        }
        let items = self.menu_items();
        let menu = self.menu.map(|hl| {
            let mut panel = crate::menu::panel("transcript-page-menu", t).on_mouse_down_out(
                cx.listener(|page, _, _, cx| {
                    page.menu = None;
                    cx.notify();
                }),
            );
            for (i, item) in items.iter().enumerate() {
                let label = match item {
                    MenuItem::MarkNotProcessed => text(locale, Key::TranscriptMarkNotProcessed),
                    MenuItem::Delete => text(locale, Key::TranscriptDelete),
                };
                if *item == MenuItem::Delete && i > 0 {
                    panel = panel.child(crate::menu::separator(t));
                }
                let item = *item;
                panel = panel.child(
                    crate::menu::item(("transcript-page-item", i), None, label, None, i == hl, t)
                        .on_click(cx.listener(move |page, _, _, cx| page.choose(item, cx))),
                );
            }
            self.menu_anchor
                .below(panel, Align::End)
                .unwrap_or_else(|| div().into_any_element())
        });
        div()
            .id("transcript-title-row")
            .relative()
            .group("transcript-title")
            .flex()
            .flex_row()
            .items_start()
            .gap(px(8.))
            .child(
                type_scale::TITLE
                    .el()
                    .id("transcript-title")
                    .flex_1()
                    .min_w_0()
                    .text_color(t.text_primary)
                    .cursor_text()
                    .on_click(cx.listener(|page, _, window, cx| page.edit_title(window, cx)))
                    // In a fitted page's head the title keeps one line.
                    .when(self.fitted, |el| {
                        el.truncate().tooltip(ui::tip(tr_.title.clone()))
                    })
                    .child(tr_.title.clone()),
            )
            .child(
                div()
                    .relative()
                    .invisible()
                    .group_hover("transcript-title", |s| s.visible())
                    .when(self.menu.is_some(), |d| d.visible())
                    .child(
                        ui::ghost_icon_button(
                            "transcript-menu-button",
                            Icon::Ellipsis,
                            28.,
                            false,
                            false,
                            true,
                            t,
                        )
                        .when(self.menu.is_none(), |b| b.tooltip(ui::more_tip(cx)))
                        .on_click(cx.listener(|page, _, _, cx| {
                            page.menu = Some(0);
                            cx.notify();
                        })),
                    ),
            )
            .child(self.menu_anchor.measure())
            .children(menu)
            .into_any_element()
    }

    /// Date and People, as the properties block of a record page.
    fn render_properties(
        &self,
        data: &Loaded,
        locale: Locale,
        window: &Window,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let date_label = text(locale, Key::TranscriptDate);
        let people_label = text(locale, Key::TranscriptPeople);
        let width = ui::label_width(&[&date_label, &people_label], cx);
        let tr_ = &data.transcript;
        let day = match tr_.met_on {
            Some(day) => div()
                .text_color(t.text_primary)
                .child(crate::due::date(locale, day)),
            None => div()
                .text_color(t.text_tertiary)
                .child(text(locale, Key::CommonNone)),
        };
        let date = ui::ghost_value("transcript-date", t)
            .track_focus(&self.date_focus)
            .on_click(cx.listener(|page, _, window, cx| page.open_date_picker(window, cx)))
            .on_key_down(cx.listener(|page, event: &KeyDownEvent, window, cx| {
                if matches!(event.keystroke.key.as_str(), "enter" | "space")
                    && !event.keystroke.modifiers.modified()
                {
                    page.open_date_picker(window, cx);
                    cx.stop_propagation();
                }
            }))
            .child(day)
            .child(self.date_anchor.measure());
        let picker = self
            .date_picker
            .as_ref()
            .and_then(|p| self.date_anchor.below_at(p.clone(), Align::Start, 2));
        let mut chips = div()
            .flex()
            .flex_row()
            .flex_wrap()
            .items_center()
            .gap(px(4.));
        for (i, person) in tr_.participants.iter().enumerate() {
            let id = person.id;
            chips = chips.child(person_chip(
                ("transcript-person", i),
                &person.name,
                person.in_trash,
                t,
                cx.listener(move |_, _, _, cx| cx.emit(PageEvent::Open(Route::Contact(id)))),
                Some(cx.listener(move |page, _, _, cx| {
                    cx.stop_propagation();
                    page.remove_person(id, cx)
                })),
            ));
        }
        if self.people.is_none() {
            chips = chips.child(
                ui::ghost_icon_button(
                    "transcript-add-person",
                    Icon::Plus,
                    24.,
                    false,
                    false,
                    true,
                    t,
                )
                .tooltip(ui::tip(text(locale, Key::TranscriptAddPerson)))
                .on_click(cx.listener(|page, _, window, cx| page.open_people(window, cx))),
            );
        }
        let _ = window;
        div()
            .flex()
            .flex_col()
            .child(ui::property(
                date_label,
                width,
                div().child(date).children(picker),
                t,
            ))
            .child(ui::property(
                people_label,
                width,
                div()
                    .w_full()
                    .flex()
                    .flex_col()
                    .gap(px(4.))
                    .py(px(2.))
                    .child(chips)
                    .children(self.people.clone().map(|p| div().w(px(280.)).child(p))),
                t,
            ))
            .into_any_element()
    }

    fn render_processed(
        &self,
        data: &Loaded,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let tr_ = &data.transcript;
        let mut block = div().mt(px(16.)).flex().flex_col().gap(px(4.));
        let Some(at) = tr_.processed_at else {
            let command = model::ask_command(self.id);
            return block
                .child(
                    type_scale::UI
                        .el()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(8.))
                        .text_color(t.text_secondary)
                        .child(ui::glyph_column(icon(Icon::Circle, 14., t.text_tertiary)))
                        .child(text(locale, Key::TranscriptNotProcessed)),
                )
                .child(
                    div()
                        .pl(px(24.))
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(4.))
                        .child(type_scale::SMALL.el().text_color(t.text_tertiary).child(tr(
                            locale,
                            Key::TranscriptAskClaude,
                            &[("command", Arg::Text(&command))],
                        )))
                        .child(
                            ui::ghost_icon_button(
                                "transcript-copy-command",
                                Icon::Copy,
                                24.,
                                false,
                                false,
                                true,
                                t,
                            )
                            .tooltip(ui::tip(text(locale, Key::ReadyCopyCommand)))
                            .on_click(cx.listener(|page, _, _, cx| page.copy_command(cx))),
                        ),
                )
                .into_any_element();
        };
        let key = if tr_.processed_by == Some(Author::Human) {
            Key::TranscriptProcessedByYou
        } else {
            Key::TranscriptProcessed
        };
        block = block.child(
            type_scale::UI
                .el()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(8.))
                .text_color(t.text_secondary)
                .child(ui::glyph_column(icon(Icon::Check, 14., t.success)))
                .child(tr(
                    locale,
                    key,
                    &[("when", Arg::Text(&when::long(locale, at)))],
                )),
        );
        if data.outputs.is_empty() {
            return block
                .child(
                    type_scale::SMALL
                        .el()
                        .pl(px(24.))
                        .text_color(t.text_tertiary)
                        .child(text(locale, Key::TranscriptNothingFiled)),
                )
                .into_any_element();
        }
        let rows = data
            .outputs
            .iter()
            .enumerate()
            .map(|(i, out)| self.output_row(i, out, locale, t, cx))
            .collect::<Vec<_>>();
        // 8 under the line above, with the block's own gap of 4.
        block = block.child(div().mt(px(4.)).flex().flex_col().children(rows));
        block.into_any_element()
    }

    /// A record that came out of the transcript (components-transcripts.md
    /// 5, Outputs): its kind's glyph, its title, then its id apart.
    fn output_row(
        &self,
        i: usize,
        out: &Output,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let live = out.open.is_some();
        let glyph = match out.glyph {
            Glyph::Status(status) => ui::status_glyph(status, 14., t),
            Glyph::Icon(glyph) if live => icon(glyph, 14., t.text_secondary),
            Glyph::Icon(glyph) => icon(glyph, 14., t.text_tertiary),
        };
        let group: SharedString = format!("transcript-output-{i}").into();
        let id_hover = t.text_secondary;
        let title = if live {
            out.title.clone()
        } else {
            text(locale, Key::TranscriptOutputDeleted)
        };
        let row = div()
            .id(("transcript-output", i))
            .group(group.clone())
            .debug_selector(move || format!("transcript-output-{i}"))
            .mx(px(-8.))
            .min_h(px(28.))
            .px(px(8.))
            .py(px(4.))
            .flex()
            .flex_row()
            .items_start()
            .gap(px(8.))
            .rounded(px(RADIUS_SM))
            .child(
                div()
                    .h(px(type_scale::UI.line))
                    .flex_none()
                    .flex()
                    .items_center()
                    .child(ui::glyph_column(glyph)),
            )
            .child(
                type_scale::UI
                    .el()
                    .min_w_0()
                    .max_w(px(ui::ui_measure()))
                    .whitespace_normal()
                    .text_color(if live {
                        t.text_primary
                    } else {
                        t.text_tertiary
                    })
                    .child(title),
            )
            .child(
                type_scale::CODE_SMALL
                    .el()
                    .flex_none()
                    .pt(px(2.))
                    .text_color(t.text_tertiary)
                    .font_features(type_scale::tabular())
                    .when(live, |d| {
                        d.group_hover(group, move |s| s.text_color(id_hover))
                    })
                    .child(out.id.clone()),
            );
        let Some(target) = out.open.clone() else {
            return row.into_any_element();
        };
        let (hover, pressed) = (t.fill_hover, t.fill_pressed);
        ui::focusable(row, t, false)
            .when_some(self.output_focus.get(i), |row, focus| {
                row.track_focus(focus)
            })
            .cursor_pointer()
            .hover(move |s| s.bg(hover))
            .active(move |s| s.bg(pressed))
            .on_key_down(cx.listener(move |page, event: &KeyDownEvent, window, cx| {
                let k = &event.keystroke;
                if k.modifiers.modified() || !matches!(k.key.as_str(), "up" | "down") {
                    return;
                }
                page.focus_output(i, k.key == "down", window, cx);
                cx.stop_propagation();
            }))
            .on_click(cx.listener(move |_, _, _, cx| match target {
                Target::Route(route) => cx.emit(PageEvent::Open(route)),
                Target::Entry(topic, entry) => cx.emit(PageEvent::OpenEntry(topic, entry)),
            }))
            .into_any_element()
    }

    /// The keyboard goes from output `from` to the next one that opens,
    /// down or up; at an end it stays.
    fn focus_output(
        &mut self,
        from: usize,
        down: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(data) = &self.data else { return };
        let opens = |i: &usize| data.outputs[*i].open.is_some();
        let next = if down {
            (from + 1..data.outputs.len()).find(opens)
        } else {
            (0..from.min(data.outputs.len())).rev().find(opens)
        };
        if let Some(focus) = next.and_then(|i| self.output_focus.get(i)) {
            window.focus(focus, cx);
        }
    }
}

/// A person named on the transcript: a chip that opens the contact, with
/// an `x` that takes them off.
pub fn person_chip(
    id: impl Into<gpui::ElementId>,
    name: &str,
    in_trash: bool,
    t: &Tokens,
    open: impl Fn(&gpui::ClickEvent, &mut Window, &mut App) + 'static,
    remove: Option<impl Fn(&gpui::ClickEvent, &mut Window, &mut App) + 'static>,
) -> AnyElement {
    let id: gpui::ElementId = id.into();
    let hover = t.fill_selected;
    let mut chip = type_scale::SMALL
        .el()
        .id(id.clone())
        .h(px(24.))
        .pl(px(8.))
        .pr(px(if remove.is_some() { 2. } else { 8. }))
        .flex()
        .flex_row()
        .items_center()
        .gap(px(2.))
        .rounded(px(RADIUS_SM))
        .bg(t.fill_hover)
        .text_color(if in_trash {
            t.text_tertiary
        } else {
            t.text_primary
        })
        .cursor_pointer()
        .hover(move |s| s.bg(hover))
        .on_click(open)
        .child(name.to_owned());
    if let Some(remove) = remove {
        chip = chip.child(
            div()
                .id(SharedString::from(format!("{id:?}-x")))
                .size(px(20.))
                .flex()
                .items_center()
                .justify_center()
                .rounded(px(RADIUS_SM))
                .on_click(remove)
                .child(icon(Icon::X, 12., t.text_tertiary)),
        );
    }
    chip.into_any_element()
}

/// The meta line: lines, the source, who added it and when.
fn meta_line(tr_: &Transcript, locale: Locale, t: &Tokens) -> gpui::Div {
    let mut meta = vec![tr(
        locale,
        Key::TranscriptLines,
        &[("n", Arg::Count(tr_.lines.max(0) as u64))],
    )];
    meta.push(if tr_.source.is_empty() {
        text(locale, Key::TranscriptPasted)
    } else {
        tr(
            locale,
            Key::TranscriptFromFile,
            &[("name", Arg::Text(&tr_.source))],
        )
    });
    meta.push(tr(
        locale,
        Key::TranscriptAdded,
        &[("when", Arg::Text(&when::long(locale, tr_.stamp.created_at)))],
    ));
    type_scale::SMALL
        .el()
        .mt(px(8.))
        .text_color(t.text_tertiary)
        .font_features(type_scale::tabular())
        .child(meta.join(" \u{b7} "))
}

/// The stacked page's column, centred: the measure and the columns before
/// the words.
fn stacked_column(inner: impl IntoElement) -> gpui::Div {
    div()
        .w_full()
        .flex()
        .justify_center()
        .px(px(ui::page_padding()))
        .child(
            div()
                .w_full()
                .max_w(px(ui::prose_measure() + TIME_W + SPEAKER_W + 2. * ROW_GAP))
                .child(inner),
        )
}

impl TranscriptPage {
    /// One line of the text, item `ix` of the list: time, speaker when it
    /// changes, the words, with what is found and selected in them.
    fn render_row(&self, ix: usize, row: &Row, t: &Tokens, cx: &mut Context<Self>) -> AnyElement {
        let line = ix - 1;
        let find = self.find.as_ref().filter(|f| f.open);
        let found = find.map_or(&[][..], |f| {
            crate::file_viewer::find::Find::on_line(&f.matches, line)
        });
        let current = find
            .and_then(find::Find::current_match)
            .filter(|m| m.line as usize == line);
        let selected = self.selection.and_then(|s| s.on_line(line, &row.text()));
        let marked = |part: usize, words: &str, colour: gpui::Hsla| {
            let matches: Vec<_> = found
                .iter()
                .filter_map(|m| row.parts(&m.range())[part].clone())
                .collect();
            let runs = Painted {
                matches: &matches,
                current: current.and_then(|m| row.parts(&m.range())[part].clone()),
                selected: selected
                    .as_ref()
                    .and_then(|(range, _)| row.parts(range)[part].clone()),
                selection: t.selection,
                accent: t.accent_subtle,
                primary: t.text_primary,
            }
            .over(words.len(), Vec::new());
            let text = StyledText::new(words.to_owned()).with_highlights(runs);
            let layout = text.layout().clone();
            (div().text_color(colour).child(text), layout)
        };
        let speaker = row
            .shown_speaker()
            .map(|name| (name, marked(0, name, t.text_secondary)));
        let (words, words_layout) = marked(1, &row.words, t.text_primary);
        let speaker_layout = speaker.as_ref().map(|(_, (_, layout))| layout.clone());
        let drawn = self.drawn.clone();
        div()
            .relative()
            .flex()
            .flex_row()
            .items_start()
            .gap(px(ROW_GAP))
            .cursor_text()
            .on_mouse_down(MouseButton::Left, cx.listener(Self::press))
            .on_mouse_down(
                MouseButton::Right,
                cx.listener(|page, e: &MouseDownEvent, window, cx| {
                    page.open_text_menu(e.position, window, cx)
                }),
            )
            .when(speaker.is_some() && ix > 1, |d| d.pt(px(8.)))
            .when(self.timed, |d| {
                d.child(
                    type_scale::CODE_SMALL
                        .el()
                        .w(px(TIME_W))
                        .flex_shrink_0()
                        .pt(px(5.))
                        .text_right()
                        .text_color(t.text_tertiary)
                        .font_features(type_scale::tabular())
                        .child(row.time.clone().unwrap_or_default()),
                )
            })
            .child(
                type_scale::UI
                    .el()
                    .id(("transcript-speaker", ix))
                    .w(px(SPEAKER_W))
                    .flex_shrink_0()
                    .pt(px(2.))
                    .truncate()
                    .when_some(speaker, |d, (name, (el, _))| {
                        d.tooltip(ui::tip(name.to_owned())).child(el.truncate())
                    }),
            )
            .child(
                type_scale::READING
                    .el()
                    .flex_1()
                    .min_w_0()
                    .max_w(px(ui::prose_measure()))
                    .whitespace_normal()
                    .child(words),
            )
            // Last: the texts have their place by then.
            .child(ui::measure(move |bounds, _| {
                drawn.borrow_mut().insert(
                    line,
                    DrawnRow {
                        bounds,
                        speaker: speaker_layout.clone(),
                        words: words_layout.clone(),
                    },
                );
            }))
            .into_any_element()
    }
}

impl Render for TranscriptPage {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        // The header's height follows its editors and data.
        self.list.remeasure_items(0..1);
        self.fitted = false;
        self.drawn.borrow_mut().clear();
        let fitted = self.render_fitted(window, cx);
        let t = cx.global::<Tokens>().clone();
        let reveal = self.revealing().then(|| {
            let page = cx.entity().downgrade();
            ui::measure(move |_, window| {
                let page = page.clone();
                window.on_next_frame(move |_, cx| {
                    let _ = page.update(cx, |page, cx| page.reveal_step(cx));
                });
            })
        });
        div()
            .id("transcript-page")
            .relative()
            .size_full()
            .track_focus(&self.focus)
            .key_context("TranscriptPage")
            .on_key_down(cx.listener(|page, event: &KeyDownEvent, window, cx| {
                let k = &event.keystroke;
                if page.title_edit.is_some() {
                    if k.key == "escape" {
                        page.title_edit = None;
                        window.focus(&page.focus, cx);
                        cx.stop_propagation();
                        cx.notify();
                    }
                    return;
                }
                if let Some(hl) = page.menu {
                    let items = page.menu_items();
                    match k.key.as_str() {
                        "up" => page.menu = Some(hl.saturating_sub(1)),
                        "down" => page.menu = Some((hl + 1).min(items.len() - 1)),
                        "enter" | "space" => {
                            if let Some(item) = items.get(hl) {
                                page.choose(*item, cx)
                            }
                        }
                        "escape" => page.menu = None,
                        _ => return,
                    }
                    cx.stop_propagation();
                    cx.notify();
                    return;
                }
                if page.text_menu.is_some() {
                    page.text_menu_key(&k.key, cx);
                    cx.stop_propagation();
                    cx.notify();
                    return;
                }
                let mod_only = crate::file_viewer::primary(&k.modifiers)
                    && !k.modifiers.shift
                    && !k.modifiers.alt;
                if mod_only && k.key == "f" {
                    page.open_find(window, cx);
                    cx.stop_propagation();
                    return;
                }
                if !page.focus.is_focused(window) {
                    return;
                }
                match k.key.as_str() {
                    "f2" | "e" if !k.modifiers.modified() || k.key == "f2" => {
                        page.edit_title(window, cx)
                    }
                    "d" if !k.modifiers.modified() => page.open_date_picker(window, cx),
                    "p" if !k.modifiers.modified() => page.open_people(window, cx),
                    "c" if !k.modifiers.modified() => page.copy_command(cx),
                    "delete" if !k.modifiers.modified() => page.delete(cx),
                    key @ ("up" | "down" | "pageup" | "pagedown" | "home" | "end")
                        if !k.modifiers.modified() =>
                    {
                        page.scroll_key(key)
                    }
                    "a" if mod_only => page.select_all(cx),
                    "c" if mod_only && page.copy_selection(cx) => {}
                    "escape" if page.has_selection() => page.selection = None,
                    "escape" if page.find_open() => page.close_find(window, cx),
                    "f10" if k.modifiers.shift => page.menu = Some(0),
                    "menu" => page.menu = Some(0),
                    _ => return,
                }
                cx.stop_propagation();
                cx.notify();
            }))
            .child(match fitted {
                Some(page) => page,
                None => list(
                    self.list.clone(),
                    cx.processor(|page, ix: usize, window, cx| page.render_item(ix, window, cx)),
                )
                .size_full()
                .into_any_element(),
            })
            .children(self.pinned_find(&t, cx))
            .children(self.drag_listener(cx))
            .children(self.render_text_menu(&t, cx))
            .children(reveal)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A failed load shows the load error, never the deleted notice; a
    /// deleted transcript is NotFound, which keeps its notice
    /// (components.md 5, Page states).
    #[gpui::test]
    async fn a_failed_load_is_the_load_error_not_deleted(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = crate::page_state::test_support::temp_db();
        let id = {
            let mut store = db.lock();
            let p = store.create_project("Acta", "", Author::Human).unwrap();
            let e = store.create_epic(p, "Meetings", "", Author::Human).unwrap();
            store
                .add_transcript(
                    acta_core::store::NewTranscript {
                        owner: Owner::Epic(e),
                        title: "Weekly with Alexandre".into(),
                        met_on: None,
                        participants: Vec::new(),
                        source: String::new(),
                        text: "Alexandre: hello".into(),
                    },
                    Author::Human,
                )
                .unwrap()
        };
        let loaded =
            crate::page_state::test_support::check_failing_load(cx, &db, |cx| query(&db, id, cx))
                .await;
        assert_eq!(loaded.transcript.title, "Weekly with Alexandre");
        db.lock()
            .delete(Record::Transcript(id), Author::Human)
            .unwrap();
        let gone = cx.update(|cx| query(&db, id, cx)).await;
        assert!(matches!(gone, Err(acta_core::Error::NotFound(_))));
    }

    /// The text beside its properties when there is room, all of the page
    /// in one list when there is not.
    #[gpui::test]
    fn the_text_takes_its_region(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = crate::page_state::test_support::temp_db();
        let id = {
            let mut store = db.lock();
            let p = store.create_project("Acta", "", Author::Human).unwrap();
            let e = store.create_epic(p, "Meetings", "", Author::Human).unwrap();
            store
                .add_transcript(
                    acta_core::store::NewTranscript {
                        owner: Owner::Epic(e),
                        title: "Weekly with Alexandre".into(),
                        met_on: None,
                        participants: Vec::new(),
                        source: String::new(),
                        text: "Alexandre: hello\n".repeat(400),
                    },
                    Author::Human,
                )
                .unwrap()
        };
        let mut drawn = ui::fitted::test_support::draw(cx, (1660., 1020.), |_, cx| {
            let ws = cx.new(|cx| Workspace::new(db.clone(), cx));
            TranscriptPage::new(ws, id, cx)
        });
        let page = drawn.page.clone();
        for (size, fitted) in [
            ((1660., 1020.), true),
            ((900., 840.), false),
            ((1180., 840.), true),
        ] {
            drawn.resize(size.0, size.1);
            page.read_with(drawn.cx, |page, _| {
                assert_eq!(page.fitted, fitted, "{size:?}");
                assert_eq!(page.list.item_count(), 401);
                // Lazy: the last line is not drawn.
                assert!(page.list.bounds_for_item(400).is_none());
                if fitted {
                    assert_eq!(
                        page.fit.borrow().shown(),
                        [vec!["transcript.text"], vec!["transcript.properties"]]
                    );
                }
            });
        }
    }
    /// The outputs are reached with `Tab`, walked with the arrows past a
    /// deleted one, and stop at the ends.
    #[gpui::test]
    fn the_outputs_are_walked_with_the_keyboard(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = crate::page_state::test_support::temp_db();
        let id = {
            let mut store = db.lock();
            let p = store.create_project("Acta", "", Author::Human).unwrap();
            let e = store.create_epic(p, "Meetings", "", Author::Human).unwrap();
            let topics = ["One", "Two", "Three"].map(|title| {
                let new = acta_core::store::NewTopic {
                    project: p,
                    epic: Some(e),
                    title: title.into(),
                    description: String::new(),
                    status: acta_core::model::Status::Active,
                };
                store.create_topic(new, Author::Human).unwrap()
            });
            let id = store
                .add_transcript(
                    acta_core::store::NewTranscript {
                        owner: Owner::Epic(e),
                        title: "Weekly with Alexandre".into(),
                        met_on: None,
                        participants: Vec::new(),
                        source: String::new(),
                        text: "Alexandre: hello".into(),
                    },
                    Author::Human,
                )
                .unwrap();
            store
                .mark_transcript_processed(id, &topics.map(Record::Topic), Author::Claude)
                .unwrap();
            store
                .delete(Record::Topic(topics[1]), Author::Human)
                .unwrap();
            id
        };
        let drawn = ui::fitted::test_support::draw(cx, (1660., 1020.), |_, cx| {
            let ws = cx.new(|cx| Workspace::new(db.clone(), cx));
            TranscriptPage::new(ws, id, cx)
        });
        let page = drawn.page.clone();
        let focused = |cx: &mut gpui::VisualTestContext| {
            cx.update(|window, cx| {
                let page = page.read(cx);
                page.output_focus.iter().position(|f| f.is_focused(window))
            })
        };
        let cx = drawn.cx;
        let reached = (0..40).any(|_| {
            cx.update(|window, cx| window.focus_next(cx));
            cx.run_until_parked();
            focused(cx).is_some()
        });
        assert!(reached, "Tab reaches the outputs");
        assert_eq!(focused(cx), Some(0));
        for (key, at) in [("up", 0), ("down", 2), ("down", 2), ("up", 0)] {
            cx.simulate_keystrokes(key);
            assert_eq!(focused(cx), Some(at), "after {key}");
        }
    }
}
