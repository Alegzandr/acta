//! A project's notes inbox (docs/design/screens.md 8.2): the capture editor
//! (focused when the inbox opens), the Open / Filed filter, and the notes,
//! newest first. Filing a note by hand is here: "Make topic" in one click,
//! or "File..." to choose where it goes (the answer to the question it
//! answers, a new topic or epic, a topic of an epic, an entry of a topic,
//! a question of the project, an epic or a topic); Claude Code files them
//! through the agent
//! tools (`create` with `from_notes`). Filed
//! notes link to where they went, say who filed them, and go back to the
//! inbox with one click.

use acta_core::Store;
use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

use crate::zoom::px;
use acta_core::model::{
    AttachOwner, Attachment, Author, EpicId, Note, NoteFate, NoteId, Owner, PageReq, ProjectId,
    ProjectTree, QuestionId, Record, Status, TopicId,
};
use acta_core::store::NewTopic;
use acta_ui::component::input::{Escape, Input, InputEvent, InputState, MoveDown, MoveUp};
use gpui::prelude::FluentBuilder as _;
use gpui::{
    AnyElement, AppContext, Context, Entity, EventEmitter, FocusHandle, Focusable,
    InteractiveElement, IntoElement, KeyDownEvent, ParentElement, Render, SharedString,
    StatefulInteractiveElement, Styled, Subscription, Task, Window, div,
};

use crate::attach_ui::{self, StripStyle, Tray};
use crate::command_keys::place;
use crate::commands::{Command, NoteCommand, note_commands};
use crate::fold;
use crate::i18n::{Arg, Key, KeyName, Locale, number, text, tr};
use crate::icons::Icon;
use crate::markdown_view;
use crate::page_state::{self, PageLoad};
use crate::palette::{Choice, Lead, OnPick, Picker};
use crate::record_page::PageEvent;
use crate::route::Route;
use crate::settings;
use crate::theme::{RADIUS_LG, RADIUS_SM, Tokens};
use crate::type_scale;
use crate::ui::{self, Variant};
use crate::when;
use crate::workspace::{Undo, Workspace};

/// The first line of a note with something on it, without Markdown heading
/// or list markers.
fn first_line(text: &str) -> &str {
    text.lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .unwrap_or_default()
        .trim_start_matches(['#', '-', '*', '>', ' '])
}

/// A note's title when it becomes a topic: its first line, at most 80
/// characters, without Markdown heading or list markers.
pub fn title_from_note(text: &str) -> String {
    let line = first_line(text);
    let mut title: String = line.chars().take(80).collect();
    if line.chars().count() > 80 {
        title.push('\u{2026}');
    }
    title
}

/// Where "File..." can send a note (the rows of its picker, in order).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Destination {
    /// The answer to the question the note answers (request 26): the
    /// note's words become the answer text.
    Answer(QuestionId),
    /// A Draft topic of the project, titled from the note.
    NewTopic,
    /// An epic of the project, titled from the note.
    NewEpic,
    /// A Draft topic in this epic.
    InEpic(EpicId),
    /// A Discussion entry of this topic, keeping the note's words.
    Entry(TopicId),
    /// An open question of this record, from the note's first 300
    /// characters (components-records.md 5, Question for).
    Question(Owner),
}

/// The picker of "File...": the answer when the note answers a question
/// (`answers`: its id and text), the two new records, then each epic, then
/// each topic (loose first, then by epic), then a question of the project,
/// of each epic and of each topic, with what choosing it does.
pub fn destinations(
    tree: &ProjectTree,
    answers: Option<(QuestionId, &str)>,
    locale: Locale,
) -> Vec<(Destination, Choice)> {
    let project = &tree.project.title;
    let mut out: Vec<(Destination, Choice)> = answers
        .map(|(id, question)| {
            (
                Destination::Answer(id),
                Choice {
                    title: question.to_owned(),
                    detail: tr(
                        locale,
                        Key::FileAsAnswer,
                        &[("id", Arg::Text(&id.to_string()))],
                    ),
                    lead: Lead::Icon(Icon::CircleQuestionMark),
                    trailing: String::new(),
                    refusal: None,
                },
            )
        })
        .into_iter()
        .collect();
    out.extend([
        (
            Destination::NewTopic,
            Choice {
                title: text(locale, Key::TopicNew),
                detail: project.clone(),
                lead: Lead::Icon(Icon::CornerDownRight),
                trailing: String::new(),
                refusal: None,
            },
        ),
        (
            Destination::NewEpic,
            Choice {
                title: text(locale, Key::InboxPickNewEpic),
                detail: project.clone(),
                lead: Lead::Icon(Icon::Layers),
                trailing: String::new(),
                refusal: None,
            },
        ),
    ]);
    for (epic, _) in &tree.epics {
        let path = format!("{project} / {}", epic.title);
        out.push((
            Destination::InEpic(epic.id),
            Choice {
                title: epic.title.clone(),
                detail: tr(locale, Key::InboxPickInEpic, &[("path", Arg::Text(&path))]),
                lead: Lead::Icon(Icon::Layers),
                trailing: String::new(),
                refusal: None,
            },
        ));
    }
    let loose = tree.loose_topics.iter().map(|t| (t, project.clone()));
    let in_epics = tree.epics.iter().flat_map(|(e, topics)| {
        topics
            .iter()
            .map(move |t| (t, format!("{project} / {}", e.title)))
    });
    let topics: Vec<_> = loose.chain(in_epics).collect();
    for (topic, path) in &topics {
        out.push((
            Destination::Entry(topic.id),
            Choice {
                title: topic.title.clone(),
                detail: tr(locale, Key::InboxPickAsEntry, &[("path", Arg::Text(path))]),
                lead: Lead::Status(topic.status),
                trailing: String::new(),
                refusal: None,
            },
        ));
    }
    // "Question for Acta / Terminal / Embed the terminal": the path names
    // the record itself.
    let question = |owner: Owner, title: &str, path: String| {
        (
            Destination::Question(owner),
            Choice {
                title: title.to_owned(),
                detail: tr(locale, Key::FileAsQuestion, &[("path", Arg::Text(&path))]),
                lead: Lead::Icon(Icon::CircleQuestionMark),
                trailing: String::new(),
                refusal: None,
            },
        )
    };
    out.push(question(
        Owner::Project(tree.project.id),
        project,
        project.clone(),
    ));
    for (epic, _) in &tree.epics {
        out.push(question(
            Owner::Epic(epic.id),
            &epic.title,
            format!("{project} / {}", epic.title),
        ));
    }
    for (topic, path) in &topics {
        out.push(question(
            Owner::Topic(topic.id),
            &topic.title,
            format!("{path} / {}", topic.title),
        ));
    }
    out
}

/// File `note` (of `project`) at `to`, in one transaction, as the human.
/// Returns the undo step (which puts the note back in the inbox and sends
/// what filing created to the trash, as one step) and the page to open.
pub fn file_note(
    store: &mut Store,
    project: ProjectId,
    note: NoteId,
    to: Destination,
) -> acta_core::Result<(Undo, Option<Route>)> {
    let me = Author::Human;
    store.atomically(|store| {
        let current = store.note(note)?;
        let (created, route) = match to {
            Destination::NewTopic | Destination::InEpic(_) => {
                let epic = match to {
                    Destination::InEpic(e) => Some(e),
                    _ => None,
                };
                let topic = store.note_to_topic(
                    note,
                    NewTopic {
                        project,
                        epic,
                        title: title_from_note(&current.text),
                        description: current.text.clone(),
                        status: Status::Draft,
                    },
                    me,
                )?;
                (Record::Topic(topic), Some(Route::Topic(topic)))
            }
            Destination::NewEpic => {
                let epic = store.create_epic(
                    project,
                    &title_from_note(&current.text),
                    &current.text,
                    me,
                )?;
                store.file_notes_in_epic(&[note], epic, me)?;
                (Record::Epic(epic), Some(Route::Epic(epic)))
            }
            Destination::Entry(topic) => {
                // As Claude Code's triage does: the note's words and author,
                // and its files move to the entry (ADR 0012, 5).
                let entry = store.note_to_entry(note, topic, me)?;
                (Record::Entry(entry.id), None)
            }
            Destination::Question(owner) => {
                let q = store.note_to_question(note, owner, me)?;
                (Record::Question(q), None)
            }
            Destination::Answer(q) => {
                // The question as it was (answered with no text after Mark
                // answered) comes back with the note.
                let back = store.question(q)?;
                store.note_to_answer(note, None, false, me)?;
                let undo = Undo::Many(vec![
                    Undo::Unfile(note),
                    Undo::Question {
                        back: Box::new(back),
                        expect: Box::new(store.question(q)?),
                    },
                ]);
                return Ok((undo, None));
            }
        };
        Ok((
            Undo::Many(vec![Undo::Unfile(note), Undo::Delete(created)]),
            route,
        ))
    })
}

/// Save a note with its Report to (components-questions.md 5, Notes): a
/// contact taken as "New contact" is created now, with its name only, at
/// the project's level.
pub fn add_note_with(
    store: &mut acta_core::Store,
    project: ProjectId,
    body: &str,
    report: crate::contact_picker::Value,
    answers: Option<QuestionId>,
) -> acta_core::Result<NoteId> {
    use crate::contact_picker::Value;
    store.atomically(|store| {
        let id = store.add_note(project, body, Author::Human)?;
        // A question gone or of another project meanwhile: the note is
        // saved without the link rather than lost.
        let answers = answers.filter(|q| store.question(*q).is_ok_and(|x| x.project == project));
        if answers.is_some() {
            store.set_note_answers(id, answers, Author::Human)?;
        }
        let contact = match report {
            Value::None => None,
            Value::Contact(c, _) => Some(c),
            Value::New(name) => Some(store.create_contact(
                &name,
                acta_core::model::ContactLevel::Project(project),
                Author::Human,
            )?),
        };
        if contact.is_some() {
            store.set_report_to(acta_core::model::Record::Note(id), contact, Author::Human)?;
        }
        Ok(id)
    })
}

/// The contacts the listed notes name, with how many each, for the inbox's
/// Report to filter (first seen first).
pub fn report_people(notes: &[&Note]) -> Vec<(acta_core::model::ContactId, String, usize)> {
    let mut out: Vec<(acta_core::model::ContactId, String, usize)> = Vec::new();
    for n in notes {
        if let Some(c) = &n.report_to {
            match out.iter_mut().find(|(id, _, _)| *id == c.id) {
                Some(entry) => entry.2 += 1,
                None => out.push((c.id, c.name.clone(), 1)),
            }
        }
    }
    out
}

pub struct InboxPage {
    ws: Entity<Workspace>,
    pub project: ProjectId,
    project_title: String,
    notes: Vec<Note>,
    /// Filed and dismissed notes, most recently filed first, with the title
    /// of the topic or epic each went to.
    filed: Vec<(Note, Option<String>)>,
    total_open: i64,
    /// The stacked page's Open / Filed control.
    show_filed: bool,
    /// The fitted page's regions (layout.md 4.2.2).
    fit: Rc<RefCell<ui::fitted::FitState>>,
    /// Whether the last frame drew them.
    fitted: bool,
    /// The filed note shown as its card in the Filed region.
    opened: Option<NoteId>,
    /// The keyboard's place on each note: a filed one keeps it from its row
    /// to its card, so opening and closing it leave it there.
    note_focus: HashMap<NoteId, FocusHandle>,
    /// The menu of a note (menus.md 4.10.6) and its highlighted item.
    menu: Option<(NoteId, usize)>,
    menu_anchor: crate::menu::AnchorBounds,
    /// The menus that fade out.
    fades: crate::fade::Fades,
    fold_focus: FocusHandle,
    /// Scroll across launches, as a page (interaction.md 6.6), once the
    /// notes are loaded.
    keep: Option<crate::page_keep::Keep>,
    load: PageLoad,
    capture: Entity<crate::md_editor::MdEditor>,
    /// The capture's files (components-attachments.md 5).
    capture_tray: Entity<Tray>,
    /// The files of the listed notes, and those filing moved away from
    /// filed notes ("Moved to T-51").
    files: HashMap<NoteId, Vec<Attachment>>,
    moved: HashMap<NoteId, Vec<Attachment>>,
    /// The text of each question an open note answers (request 26); a
    /// question gone is absent.
    answered: HashMap<QuestionId, String>,
    /// The drop target of each open note card at rest.
    card_trays: HashMap<NoteId, Entity<Tray>>,
    /// The capture's Report to (empty each time).
    report: Entity<crate::contact_picker::ContactPicker>,
    /// The Report to filter: `None` anyone; and its menu.
    report_filter: Option<acta_core::model::ContactId>,
    filter_menu: Option<usize>,
    /// Over 8 contacts, the menu's search input (components-contacts.md 5,
    /// Inbox filter).
    filter_search: Option<(Entity<InputState>, Subscription)>,
    /// The contacts the menu lists, as the last frame drew them.
    filter_rows: std::rc::Rc<std::cell::RefCell<Vec<Option<acta_core::model::ContactId>>>>,
    filter_anchor: crate::menu::AnchorBounds,
    /// A note being edited in place, with its editor and its files.
    editing: Option<(NoteId, Entity<crate::md_editor::MdEditor>, Entity<Tray>)>,
    /// Shown as the Inbox view (workbench.md 4.8.3): no title, no meta
    /// line, the narrow form, following the active project.
    as_view: bool,
    seen_revision: u64,
    _load: Task<()>,
    _subs: Vec<Subscription>,
}

impl EventEmitter<PageEvent> for InboxPage {}

impl InboxPage {
    /// What Resume keeps of this page (interaction.md 6.6): its route
    /// key and the focused row.
    pub fn kept_state(&self, window: &Window, _: &gpui::App) -> Option<(String, Option<String>)> {
        let keep = self.keep.as_ref()?;
        let _ = window;
        let focus = None;
        Some((keep.route().to_owned(), focus))
    }

    /// Once the content is there: the kept scroll, and the kept row when
    /// the page has the keyboard, on the next frame (after layout).
    fn restore_kept(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if !self.load.answered() {
            return;
        }
        let Some(kept) = self.keep.as_mut().and_then(crate::page_keep::Keep::take) else {
            return;
        };
        cx.on_next_frame(window, move |page, window, cx| {
            if let Some(keep) = &page.keep {
                keep.apply_scroll(&kept);
            }
            let _ = (window, cx);
        });
    }

    pub fn new(
        ws: Entity<Workspace>,
        project: ProjectId,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let page = Self::build(ws, project, false, window, cx);
        // The capture editor is focused when the inbox opens (8.2).
        page.capture.update(cx, |state, cx| state.focus(window, cx));
        page
    }

    /// The Inbox as a view of a side area or the bottom panel: it takes no
    /// focus on its own.
    pub fn new_view(
        ws: Entity<Workspace>,
        project: ProjectId,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        Self::build(ws, project, true, window, cx)
    }

    fn build(
        ws: Entity<Workspace>,
        project: ProjectId,
        as_view: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let locale = settings::locale(cx);
        let project_title = ws
            .read(cx)
            .projects
            .iter()
            .find(|t| t.project.id == project)
            .map(|t| t.project.title.clone())
            .unwrap_or_default();
        let placeholder = tr(
            locale,
            Key::InboxPlaceholder,
            &[("project", Arg::Text(&project_title))],
        );
        let capture = cx.new(|cx| {
            crate::md_editor::MdEditor::new(window, cx)
                .auto_grow(3, 16)
                .placeholder(placeholder)
        });
        crate::editors::track_md(&capture, crate::editors::Class::Note);
        crate::voice::attach(&capture, window, cx);
        let place = acta_core::model::Place {
            project,
            epic: None,
        };
        let report = cx.new(|cx| {
            crate::contact_picker::ContactPicker::new(
                ws.clone(),
                place,
                crate::contact_picker::Value::None,
                crate::contact_picker::Mode::Inline,
                window,
                cx,
            )
        });
        let capture_tray = {
            let ws = ws.clone();
            cx.new(|cx| Tray::new(ws, None, Vec::new(), cx))
        };
        let subs = vec![
            cx.observe(&capture_tray, |page, _, cx| page.capture_grew(cx)),
            cx.observe(&ws, |page, ws, cx| {
                let revision = ws.read(cx).revision;
                if revision != page.seen_revision {
                    page.seen_revision = revision;
                    page.reload(cx);
                }
            }),
            cx.subscribe_in(
                &capture,
                window,
                |page, _, event: &InputEvent, window, cx| {
                    if let InputEvent::PressEnter {
                        secondary: true, ..
                    } = event
                    {
                        page.add(window, cx);
                    }
                    page.capture_grew(cx);
                },
            ),
            cx.subscribe_in(
                &report,
                window,
                |page, _, event: &crate::contact_picker::PickerEvent, window, cx| {
                    use crate::contact_picker::PickerEvent;
                    match event {
                        PickerEvent::Submit => page.add(window, cx),
                        PickerEvent::Tab(true) | PickerEvent::Taken(_, Some(true)) => {
                            page.capture.update(cx, |s, cx| s.focus(window, cx))
                        }
                        _ => cx.notify(),
                    }
                },
            ),
        ];
        let mut page = Self {
            ws,
            project,
            project_title,
            notes: Vec::new(),
            filed: Vec::new(),
            total_open: 0,
            show_filed: false,
            fit: Default::default(),
            fitted: false,
            opened: None,
            note_focus: HashMap::new(),
            menu: None,
            menu_anchor: Default::default(),
            fades: Default::default(),
            fold_focus: cx.focus_handle(),
            capture,
            capture_tray,
            files: HashMap::new(),
            moved: HashMap::new(),
            answered: HashMap::new(),
            card_trays: HashMap::new(),
            report,
            report_filter: None,
            filter_menu: None,
            filter_search: None,
            filter_rows: Default::default(),
            filter_anchor: crate::menu::AnchorBounds::default(),
            editing: None,
            as_view,
            keep: (!as_view).then(|| {
                crate::page_keep::Keep::new(crate::route::Route::Inbox(project).key(), cx)
            }),
            load: PageLoad::new(),
            seen_revision: 0,
            _load: Task::ready(()),
            _subs: subs,
        };
        page.reload(cx);
        page
    }

    fn reload(&mut self, cx: &mut Context<Self>) {
        self.load.begin(cx);
        let task = query(&self.ws.read(cx).db, self.project, cx);
        self._load = cx.spawn(async move |page, cx| {
            let loaded = task.await;
            let _ = page.update(cx, |page, cx| {
                if let Some((open, filed, files, moved, answered)) =
                    page.load.answer("inbox", loaded)
                {
                    page.answered = answered;
                    page.total_open = open.total;
                    page.notes = open.items;
                    page.filed = filed;
                    let (open, filed) = (&page.notes, &page.filed);
                    let kept = |id: NoteId| {
                        open.iter()
                            .chain(filed.iter().map(|(n, _)| n))
                            .any(|n| n.id == id)
                    };
                    page.note_focus.retain(|id, _| kept(*id));
                    page.menu = page.menu.filter(|(id, _)| kept(*id));
                    page.files = files;
                    page.moved = moved;
                    let live: Vec<NoteId> = page.notes.iter().map(|n| n.id).collect();
                    page.card_trays.retain(|id, _| live.contains(id));
                    for (id, tray) in &page.card_trays {
                        let held = page.files.get(id).cloned().unwrap_or_default();
                        tray.update(cx, |tray, _| tray.set_held(held));
                    }
                }
                cx.notify();
            });
        });
    }

    /// The capture's own lines or files changed: its region takes their
    /// height, as for rows added with a region's own controls.
    fn capture_grew(&mut self, cx: &mut Context<Self>) {
        self.fit.borrow_mut().rows_changed("inbox.capture");
        cx.notify();
    }

    fn filed_folded(cx: &gpui::App) -> bool {
        fold::is_folded(
            &settings::current(cx).folds,
            fold::Kind::Inbox,
            fold::Section::Filed,
        )
    }

    /// Fold or unfold the Filed region.
    pub fn fold_filed(&mut self, folded: bool, _: &mut Window, cx: &mut Context<Self>) {
        settings::change(cx, |p| {
            fold::set(
                &mut p.folds,
                fold::Kind::Inbox,
                fold::Section::Filed,
                folded,
            );
        });
        cx.notify();
    }

    /// Whether "Collapse all sections" and "Expand all sections" have
    /// something to do: only a fitted inbox has a section to fold.
    pub fn fold_commands(&self, cx: &gpui::App) -> (bool, bool) {
        let folded = Self::filed_folded(cx);
        (self.fitted && !folded, self.fitted && folded)
    }

    /// The drop target of an open note card, made the first time it is
    /// drawn.
    fn card_tray(&mut self, note: NoteId, cx: &mut Context<Self>) -> Entity<Tray> {
        if let Some(tray) = self.card_trays.get(&note) {
            return tray.clone();
        }
        let held = self.files.get(&note).cloned().unwrap_or_default();
        let (ws, project) = (self.ws.clone(), self.project);
        let tray = cx.new(|cx| Tray::for_card(ws, AttachOwner::Note(note), project, held, cx));
        self._subs.push(cx.observe(&tray, |_, _, cx| cx.notify()));
        self.card_trays.insert(note, tray.clone());
        tray
    }

    fn add(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let body = self.capture.read(cx).value().trim().to_owned();
        if body.is_empty() {
            return;
        }
        self.capture
            .update(cx, |state, cx| state.set_value("", window, cx));
        let project = self.project;
        let restore = body.clone();
        // The field starts empty each time (components-questions.md 5).
        let person = self.report.read(cx).value().clone();
        let name = person.name().to_owned();
        self.report.update(cx, |p, cx| {
            p.set_value(crate::contact_picker::Value::None, window, cx)
        });
        let task = self.ws.update(cx, |ws, cx| {
            ws.write_picked(cx, move |store| {
                add_note_with(store, project, &body, person, None)
            })
        });
        let tray = self.capture_tray.clone();
        cx.spawn_in(window, async move |page, cx| match task.await {
            // The files get their rows once the note exists; saving does
            // not wait for them (components-attachments.md 5).
            Ok(note) => {
                tray.update(cx, |tray, cx| {
                    tray.commit(AttachOwner::Note(note), project, cx)
                });
            }
            Err(err) => {
                let _ = page.update_in(cx, |page, window, cx| {
                    page.capture
                        .update(cx, |state, cx| state.set_value(restore, window, cx));
                    // The contact moved out of sight meanwhile: the picker
                    // says so under the field (components-contacts.md 5).
                    if err == crate::workspace::WriteError::OutOfScope {
                        let place = acta_core::model::Place {
                            project,
                            epic: None,
                        };
                        page.report
                            .update(cx, |p, cx| p.refuse(&name, place, window, cx));
                    }
                });
            }
        })
        .detach();
    }

    /// "Report to: anyone": a compact dropdown of the listed notes'
    /// contacts with their counts.
    fn render_report_filter(
        &self,
        people: &[(acta_core::model::ContactId, String, usize)],
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let chosen = self
            .report_filter
            .and_then(|c| people.iter().find(|(id, _, _)| *id == c));
        let label = match chosen {
            Some((_, name, _)) => tr(locale, Key::ReportFilter, &[("name", Arg::Text(name))]),
            None => text(locale, Key::ReportFilterAll),
        };
        let page = cx.weak_entity();
        let button = ui::filter_dropdown(
            "inbox-report-filter",
            label,
            chosen.is_some(),
            text(locale, Key::FilterClear),
            move |_, cx| {
                let _ = page.update(cx, |page, cx| page.choose_filter(None, cx));
            },
            t,
        )
        .on_click({
            let search = people.len() > crate::contacts_model::FILTER_SEARCH_OVER;
            cx.listener(move |page, _, window, cx| page.open_filter_menu(search, window, cx))
        })
        .child(self.filter_anchor.measure());
        let menu = self.filter_menu.map(|hl| {
            let mut panel = crate::menu::panel("inbox-report-menu", t)
                .on_mouse_down_out(cx.listener(|page, _, _, cx| page.close_filter_menu(cx)))
                .capture_action(cx.listener(|page, _: &MoveDown, _, cx| {
                    page.step_filter_menu(false, cx);
                    cx.stop_propagation();
                }))
                .capture_action(cx.listener(|page, _: &MoveUp, _, cx| {
                    page.step_filter_menu(true, cx);
                    cx.stop_propagation();
                }))
                .capture_action(cx.listener(|page, _: &Escape, _, cx| {
                    page.close_filter_menu(cx);
                    cx.stop_propagation();
                }));
            // Over 8 contacts, a search input at the top filters them with
            // the picker's ranking; it never offers "New contact".
            let typed = self
                .filter_search
                .as_ref()
                .map(|(input, _)| input.read(cx).value().to_string())
                .unwrap_or_default();
            if let Some((input, _)) = &self.filter_search {
                panel = panel.child(
                    div()
                        .h(px(28.))
                        .mb(px(4.))
                        .px(px(8.))
                        .flex()
                        .items_center()
                        .rounded(px(RADIUS_SM))
                        .bg(t.bg_raised)
                        .border(px(1.))
                        .border_color(t.border_default)
                        .relative()
                        .child(ui::typing_ring(
                            input.read(cx).focus_handle(cx),
                            RADIUS_SM,
                            false,
                            t,
                        ))
                        .child(Input::new(input).appearance(false).w_full()),
                );
            }
            let names: Vec<&str> = people.iter().map(|(_, n, _)| n.as_str()).collect();
            let mut rows: Vec<Option<acta_core::model::ContactId>> = Vec::new();
            if typed.trim().is_empty() {
                rows.push(None);
                panel = panel.child(
                    crate::menu::item(
                        ("report-filter", 0usize),
                        None,
                        text(locale, Key::ReportFilterAnyone),
                        self.report_filter.is_none().then(|| crate::menu::check(t)),
                        hl == 0,
                        t,
                    )
                    .on_click(cx.listener(|page, _, _, cx| page.choose_filter(None, cx))),
                );
            }
            for i in crate::contacts_model::filter_rows(&names, &typed) {
                let (id, name, n) = &people[i];
                let id = *id;
                let at = rows.len();
                rows.push(Some(id));
                panel = panel.child(
                    crate::menu::item(
                        ("report-filter", i + 1),
                        None,
                        name.clone(),
                        Some(crate::menu::hint(number(locale, *n as u64), t)),
                        hl == at,
                        t,
                    )
                    .on_click(cx.listener(move |page, _, _, cx| page.choose_filter(Some(id), cx))),
                );
            }
            *self.filter_rows.borrow_mut() = rows;
            self.filter_anchor
                .below(panel, crate::menu::Align::Start)
                .unwrap_or_else(|| div().into_any_element())
        });
        div()
            .relative()
            .child(button)
            .children(menu)
            .into_any_element()
    }

    /// Open the Report to filter's menu; with more than 8 contacts its
    /// search input takes the keyboard.
    fn open_filter_menu(&mut self, search: bool, window: &mut Window, cx: &mut Context<Self>) {
        self.filter_menu = Some(0);
        self.filter_search = None;
        if search {
            let locale = settings::locale(cx);
            let input = cx.new(|cx| {
                InputState::new(window, cx).placeholder(text(locale, Key::ContactPlaceholder))
            });
            input.update(cx, |s, cx| s.focus(window, cx));
            let sub =
                cx.subscribe_in(
                    &input,
                    window,
                    |page, _, event: &InputEvent, _, cx| match event {
                        InputEvent::Change => {
                            page.filter_menu = Some(0);
                            cx.notify();
                        }
                        InputEvent::PressEnter { .. } => {
                            let at = page.filter_menu.unwrap_or(0);
                            let row = page.filter_rows.borrow().get(at).copied();
                            if let Some(row) = row {
                                page.choose_filter(row, cx);
                            }
                        }
                        _ => {}
                    },
                );
            self.filter_search = Some((input, sub));
        }
        cx.notify();
    }

    /// Debug builds' captures: the Report to filter's menu open, with its
    /// search typed into (`ACTA_DEV_QUERY`) when it has one.
    #[cfg(debug_assertions)]
    pub fn dev_open_filter(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let people = report_people(&self.notes.iter().collect::<Vec<_>>());
        self.open_filter_menu(
            people.len() > crate::contacts_model::FILTER_SEARCH_OVER,
            window,
            cx,
        );
        if let (Some((input, _)), Ok(query)) =
            (&self.filter_search, std::env::var("ACTA_DEV_QUERY"))
        {
            input.update(cx, |s, cx| s.set_value(query, window, cx));
        }
    }

    fn step_filter_menu(&mut self, up: bool, cx: &mut Context<Self>) {
        let len = self.filter_rows.borrow().len();
        if let Some(hl) = self.filter_menu.as_mut()
            && len > 0
        {
            *hl = if up {
                hl.saturating_sub(1)
            } else {
                (*hl + 1).min(len - 1)
            };
        }
        cx.notify();
    }

    fn choose_filter(&mut self, to: Option<acta_core::model::ContactId>, cx: &mut Context<Self>) {
        self.report_filter = to;
        self.close_filter_menu(cx);
    }

    fn close_filter_menu(&mut self, cx: &mut Context<Self>) {
        self.filter_menu = None;
        self.filter_search = None;
        cx.notify();
    }

    /// Edit (note card, 5): the body becomes the editor in place;
    /// `Mod+Enter` saves, `Esc` cancels.
    fn edit(&mut self, note: &Note, window: &mut Window, cx: &mut Context<Self>) {
        let id = note.id;
        let state = cx.new(|cx| {
            crate::md_editor::MdEditor::new(window, cx)
                .auto_grow(3, 16)
                .default_value(note.text.clone())
        });
        crate::editors::track_md(&state, crate::editors::Class::Note);
        state.update(cx, |state, cx| state.focus(window, cx));
        crate::voice::attach(&state, window, cx);
        let tray = {
            let ws = self.ws.clone();
            let held = self.files.get(&id).cloned().unwrap_or_default();
            cx.new(|cx| Tray::new(ws, Some(AttachOwner::Note(id)), held, cx))
        };
        self._subs.push(cx.observe(&tray, |_, _, cx| cx.notify()));
        let sub = cx.subscribe_in(
            &state,
            window,
            move |page, editor, event: &InputEvent, window, cx| {
                if let InputEvent::PressEnter {
                    secondary: true, ..
                } = event
                {
                    let text = editor.read(cx).value().trim().to_owned();
                    if text.is_empty() {
                        return;
                    }
                    page.focus_note(id, window, cx);
                    if let Some((_, _, tray)) = page.editing.take() {
                        let project = page.project;
                        tray.update(cx, |tray, cx| {
                            tray.commit(AttachOwner::Note(id), project, cx)
                        });
                    }
                    let project = Some(page.project);
                    // Undoable: the text before is put back (Undo::Note).
                    page.ws.update(cx, |ws, cx| {
                        ws.undoable(cx, project, None, move |store| {
                            let back = store.note(id)?.text;
                            store.update_note(id, &text, Author::Human)?;
                            let expect = store.note(id)?.text;
                            Ok((Undo::Note { id, back, expect }, ()))
                        });
                    });
                    cx.notify();
                }
            },
        );
        self._subs.push(sub);
        self.editing = Some((id, state, tray));
        cx.notify();
    }

    /// Debug builds: the first open note being edited, for captures.
    #[cfg(debug_assertions)]
    pub fn dev_edit_first(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let note = self
            .notes
            .iter()
            .find(|n| self.files.contains_key(&n.id))
            .or(self.notes.first())
            .cloned();
        if let Some(note) = note {
            self.edit(&note, window, cx);
        }
    }

    /// Debug builds: the Filed list, for captures.
    #[cfg(debug_assertions)]
    pub fn dev_show_filed(&mut self, cx: &mut Context<Self>) {
        self.show_filed = true;
        self.opened = self
            .filed
            .iter()
            .map(|(n, _)| n.id)
            .find(|id| self.moved.contains_key(id));
        cx.notify();
    }

    /// `Esc` in a note's editor: it closes, the files it added go.
    fn cancel_edit(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if let Some((id, _, tray)) = self.editing.take() {
            tray.update(cx, |tray, cx| tray.discard(cx));
            self.focus_note(id, window, cx);
        }
        cx.notify();
    }

    /// The keyboard goes to the note `id`, drawn as a row or a card.
    fn focus_note(&self, id: NoteId, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(handle) = self.note_focus.get(&id) {
            window.focus(handle, cx);
        }
    }

    fn note(&self, id: NoteId) -> Option<&Note> {
        self.notes
            .iter()
            .chain(self.filed.iter().map(|(n, _)| n))
            .find(|n| n.id == id)
    }

    fn focused_note(&self, window: &Window) -> Option<&Note> {
        let (id, _) = self.note_focus.iter().find(|(_, h)| h.is_focused(window))?;
        self.note(*id)
    }

    /// Whether the note with the keyboard is filed, for the registry.
    pub fn note_context(&self, window: &Window) -> Option<bool> {
        self.focused_note(window)
            .map(|n| n.fate() != NoteFate::Open)
    }

    /// The list the stacked page's control shows, `None` on a fitted page,
    /// which shows both.
    pub fn shown(&self) -> Option<bool> {
        (!self.fitted).then_some(self.show_filed)
    }

    /// "Show open notes" and "Show filed notes": the stacked page's control,
    /// or the keyboard to that region of a fitted one.
    pub fn show(&mut self, filed: bool, window: &mut Window, cx: &mut Context<Self>) {
        cx.notify();
        if !self.fitted {
            self.show_filed = filed;
            return;
        }
        if filed && Self::filed_folded(cx) {
            self.fold_filed(false, window, cx);
        }
        let first = if filed {
            self.filed.first().map(|(n, _)| n.id)
        } else {
            self.notes.first().map(|n| n.id)
        };
        match first {
            Some(id) => {
                let handle = self.handle_of(id, cx);
                window.focus(&handle, cx);
            }
            None if filed => window.focus(&self.fold_focus.clone(), cx),
            None => self.capture.update(cx, |s, cx| s.focus(window, cx)),
        }
    }

    fn handle_of(&mut self, id: NoteId, cx: &mut Context<Self>) -> FocusHandle {
        self.note_focus
            .entry(id)
            .or_insert_with(|| cx.focus_handle())
            .clone()
    }

    /// A command of the registry on the note with the keyboard.
    pub fn run_note(&mut self, command: NoteCommand, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(note) = self.focused_note(window).cloned() {
            self.act(&note, command, window, cx);
        }
    }

    fn act(
        &mut self,
        note: &Note,
        command: NoteCommand,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.menu = None;
        match command {
            NoteCommand::MakeTopic => self.make_topic(note, cx),
            NoteCommand::File => self.pick_destination(note.id, cx),
            NoteCommand::Unfile => self.unfile(note.id, cx),
            NoteCommand::Edit => self.edit(note, window, cx),
            NoteCommand::Delete => self.delete(note.id, cx),
        }
        cx.notify();
    }

    fn open_menu(&mut self, id: NoteId, window: &mut Window, cx: &mut Context<Self>) {
        self.focus_note(id, window, cx);
        self.menu = Some((id, 0));
        cx.notify();
    }

    /// `Shift+F10` or the menu key on a note, then the keys of its menu.
    fn note_key(
        &mut self,
        id: NoteId,
        event: &KeyDownEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let k = &event.keystroke;
        // A control inside the card has its own keys.
        if !self
            .note_focus
            .get(&id)
            .is_some_and(|h| h.is_focused(window))
        {
            return;
        }
        let Some((_, at)) = self.menu.filter(|(open, _)| *open == id) else {
            if (k.key == "f10" && k.modifiers.shift) || k.key == "menu" {
                self.open_menu(id, window, cx);
                cx.stop_propagation();
            }
            return;
        };
        let Some(note) = self.note(id).cloned() else {
            return;
        };
        let items = note_commands(note.fate() != NoteFate::Open);
        match k.key.as_str() {
            "up" => self.menu = Some((id, at.saturating_sub(1))),
            "down" => self.menu = Some((id, (at + 1).min(items.len() - 1))),
            "enter" | "space" => self.act(&note, items[at.min(items.len() - 1)], window, cx),
            "escape" => self.menu = None,
            _ => return,
        }
        cx.stop_propagation();
        cx.notify();
    }

    /// A note's place for the keyboard and its menu, on its card or its row.
    fn note_menu_on(
        &mut self,
        el: gpui::Stateful<gpui::Div>,
        note: &Note,
        place: &'static str,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> gpui::Stateful<gpui::Div> {
        let id = note.id;
        let handle = self.handle_of(id, cx);
        let open = self.menu.filter(|(m, _)| *m == id).map(|(_, at)| at);
        let editing = self.editing.as_ref().is_some_and(|(e, _, _)| *e == id);
        el.track_focus(&handle)
            .when(open.is_none() && !editing, |el| {
                el.key_context(place).on_mouse_down(
                    gpui::MouseButton::Right,
                    cx.listener(move |page, _, window, cx| page.open_menu(id, window, cx)),
                )
            })
            .on_key_down(cx.listener(move |page, event: &KeyDownEvent, window, cx| {
                page.note_key(id, event, window, cx)
            }))
            .when_some(open, |el, at| {
                el.child(self.menu_anchor.measure_keyed(id.0 as u64))
                    .children(self.render_menu(note, at, locale, t, cx))
            })
    }

    fn render_menu(
        &self,
        note: &Note,
        at: usize,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        let mut panel =
            crate::menu::panel("note-menu", t).on_mouse_down_out(cx.listener(|page, _, _, cx| {
                page.menu = None;
                cx.notify();
            }));
        for (i, command) in note_commands(note.fate() != NoteFate::Open)
            .into_iter()
            .enumerate()
        {
            let danger = command == NoteCommand::Delete;
            if danger {
                panel = panel.child(crate::menu::separator(t));
            }
            let note = note.clone();
            panel = panel.child(
                crate::menu::item_with(
                    ("note-item", i),
                    None,
                    text(locale, note_label(command)),
                    None,
                    ui::row_hint(Command::Note(command), place::NOTE, t, cx),
                    i == at,
                    danger,
                    t,
                )
                .on_click(cx.listener(move |page, _, window, cx| {
                    cx.stop_propagation();
                    page.act(&note, command, window, cx)
                })),
            );
        }
        self.menu_anchor
            .below_keyed(note.id.0 as u64, panel, crate::menu::Align::Start, 2)
    }

    fn delete(&mut self, id: NoteId, cx: &mut Context<Self>) {
        let record = Record::Note(id);
        let project = Some(self.project);
        self.notes.retain(|n| n.id != id);
        self.filed.retain(|(n, _)| n.id != id);
        cx.notify();
        self.ws.update(cx, |ws, cx| ws.delete(record, project, cx));
    }

    /// Back to the inbox. What filing created (topic, epic, entries) stays:
    /// it may already hold the human's refinements.
    /// Undo files it again exactly as it was, if it is still open then.
    fn unfile(&mut self, id: NoteId, cx: &mut Context<Self>) {
        let project = self.project;
        self.ws.update(cx, |ws, cx| {
            ws.write_undoable(cx, Some(project), None, move |store| {
                let before = store.note(id)?;
                store.unfile_note(id, Author::Human)?;
                Ok((Undo::Refile(Box::new(before)), ()))
            })
            .detach();
        });
    }

    /// "Make topic": a Draft topic titled from the note's first line, with
    /// the note filed into it.
    fn make_topic(&mut self, note: &Note, cx: &mut Context<Self>) {
        self.file(note.id, Destination::NewTopic, cx);
    }

    /// File a note at `to`, undoably as one step; the topic or epic it
    /// creates opens.
    fn file(&mut self, id: NoteId, to: Destination, cx: &mut Context<Self>) {
        let project = self.project;
        let task = self.ws.update(cx, |ws, cx| {
            ws.write_undoable(cx, Some(project), None, move |store| {
                file_note(store, project, id, to)
            })
        });
        cx.spawn(async move |page, cx| {
            if let Ok(Some(route)) = task.await {
                let _ = page.update(cx, |_, cx| cx.emit(PageEvent::Open(route)));
            }
        })
        .detach();
    }

    /// "File...": the palette as a picker of where the note can go.
    fn pick_destination(&mut self, id: NoteId, cx: &mut Context<Self>) {
        let locale = settings::locale(cx);
        let Some(tree) = self
            .ws
            .read(cx)
            .projects
            .iter()
            .find(|t| t.project.id == self.project)
        else {
            return;
        };
        let answers = self
            .notes
            .iter()
            .find(|n| n.id == id)
            .and_then(|n| n.answers)
            .and_then(|q| self.answered.get(&q).map(|text| (q, text.as_str())));
        let (dests, choices): (Vec<Destination>, Vec<Choice>) =
            destinations(tree, answers, locale).into_iter().unzip();
        let page = cx.entity().downgrade();
        let on_pick = OnPick::new(move |i, _, cx| {
            if let Some(to) = dests.get(i).copied() {
                let _ = page.update(cx, |page, cx| page.file(id, to, cx));
            }
        });
        let picker = Picker {
            label: text(locale, Key::InboxFileTo),
            choices,
        };
        cx.emit(PageEvent::Pick(picker, on_pick));
    }

    fn card(
        &mut self,
        note: &Note,
        target_title: Option<&str>,
        index: usize,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let fate = note.fate();
        let filed = fate != NoteFate::Open;
        let group = SharedString::from(format!("note-{index}"));
        let id = note.id;
        let for_topic = note.clone();
        let for_edit = note.clone();
        let mut meta = div()
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .h(px(24.))
            .child(
                type_scale::SMALL
                    .el()
                    .font_features(type_scale::tabular())
                    .text_color(t.text_tertiary)
                    .child(when::long_alone(locale, note.stamp.created_at)),
            )
            // "answers Q-12" (request 26): Mark answered wrote this note.
            .children(note.answers.map(|q| {
                type_scale::SMALL
                    .el()
                    .flex_none()
                    .text_color(t.text_tertiary)
                    .child(tr(
                        locale,
                        Key::InboxAnswers,
                        &[("id", Arg::Text(&q.to_string()))],
                    ))
            }));
        let target = match fate {
            NoteFate::Topic(t) => Some((t.to_string(), Route::Topic(t))),
            NoteFate::Epic(e) => Some((e.to_string(), Route::Epic(e))),
            NoteFate::Open | NoteFate::Dismissed | NoteFate::Answered(_) | NoteFate::Asked(_) => {
                None
            }
        };
        if let Some((label, route)) = target {
            let label = match target_title {
                Some(title) => format!("{label} {title}"),
                None => label,
            };
            meta = meta
                .child(
                    type_scale::SMALL
                        .el()
                        .flex_none()
                        .text_color(t.text_tertiary)
                        .child(text(locale, Key::InboxFiledAs)),
                )
                .child(
                    type_scale::SMALL
                        .el()
                        .id(("note-target", index))
                        .min_w_0()
                        .overflow_hidden()
                        .text_ellipsis()
                        .whitespace_nowrap()
                        .text_color(t.accent)
                        .cursor_pointer()
                        .on_click(cx.listener(move |_, _, _, cx| cx.emit(PageEvent::Open(route))))
                        .child(label),
                );
        } else if fate != NoteFate::Open {
            // A project's question has no page of its own to link to.
            let line = match fate {
                NoteFate::Answered(q) => tr(
                    locale,
                    Key::InboxAnswered,
                    &[("id", Arg::Text(&q.to_string()))],
                ),
                NoteFate::Asked(q) => tr(
                    locale,
                    Key::InboxAsked,
                    &[("id", Arg::Text(&q.to_string()))],
                ),
                _ => text(locale, Key::InboxDismissed),
            };
            meta = meta.child(
                type_scale::SMALL
                    .el()
                    .text_color(t.text_tertiary)
                    .child(line),
            );
        }
        if let Some(c) = &note.report_to {
            let (before, after) = crate::question_view::around_name(locale, Key::ReportTo, &c.name);
            let id = c.id;
            let mut name = crate::question_view::name_link(
                ("note-report", index),
                &c.name,
                c.in_trash,
                locale,
                t,
            );
            if !c.in_trash {
                name = name.on_click(
                    cx.listener(move |_, _, _, cx| cx.emit(PageEvent::Open(Route::Contact(id)))),
                );
            }
            meta = meta.child(
                type_scale::SMALL
                    .el()
                    .flex()
                    .flex_row()
                    .min_w_0()
                    .text_color(t.text_tertiary)
                    .child(before)
                    .child(name)
                    .child(after),
            );
        }
        if filed && note.filed_by == Some(Author::Claude) {
            meta = meta.child(
                type_scale::SMALL
                    .el()
                    .flex_none()
                    .text_color(t.text_tertiary)
                    .child(text(locale, Key::InboxByClaude)),
            );
        }
        let actions = div()
            .flex()
            .flex_row()
            .gap(px(4.))
            .invisible()
            .group_hover(group.clone(), |s| s.visible())
            .when(!filed, |this| {
                this.child(
                    ui::ghost_icon_button(
                        format!("note-make-{index}"),
                        Icon::CornerDownRight,
                        24.,
                        false,
                        false,
                        true,
                        t,
                    )
                    .tooltip(ui::tip(text(locale, note_label(NoteCommand::MakeTopic))))
                    .on_click(cx.listener(move |page, _, _, cx| page.make_topic(&for_topic, cx))),
                )
                .child(
                    ui::ghost_icon_button(
                        format!("note-file-{index}"),
                        Icon::ArrowRight,
                        24.,
                        false,
                        false,
                        true,
                        t,
                    )
                    .tooltip(ui::tip(text(locale, note_label(NoteCommand::File))))
                    .on_click(cx.listener(move |page, _, _, cx| page.pick_destination(id, cx))),
                )
            })
            .when(filed, |this| {
                this.child(
                    ui::ghost_icon_button(
                        format!("note-unfile-{index}"),
                        Icon::Inbox,
                        24.,
                        false,
                        false,
                        true,
                        t,
                    )
                    .tooltip(ui::tip(text(locale, note_label(NoteCommand::Unfile))))
                    .on_click(cx.listener(move |page, _, _, cx| page.unfile(id, cx))),
                )
            })
            .child(
                ui::ghost_icon_button(
                    format!("note-edit-{index}"),
                    Icon::Pencil,
                    24.,
                    false,
                    false,
                    true,
                    t,
                )
                .tooltip(ui::tip_keys(
                    text(locale, note_label(NoteCommand::Edit)),
                    crate::command_keys::row_hint(
                        Command::Note(NoteCommand::Edit),
                        place::NOTE,
                        cx,
                    ),
                ))
                .on_click(cx.listener(move |page, _, window, cx| page.edit(&for_edit, window, cx))),
            )
            .child(
                ui::ghost_icon_button(
                    format!("note-delete-{index}"),
                    Icon::Trash2,
                    24.,
                    false,
                    false,
                    true,
                    t,
                )
                .tooltip(ui::tip(text(locale, note_label(NoteCommand::Delete))))
                .on_click(cx.listener(move |page, _, _, cx| page.delete(id, cx))),
            );
        let macos = cfg!(target_os = "macos");
        let keys = format!(
            "{}+{}",
            KeyName::Mod.label(locale, macos),
            KeyName::Enter.label(locale, macos)
        );
        let editing = self
            .editing
            .as_ref()
            .filter(|(e, _, _)| *e == id)
            .map(|(_, editor, tray)| (editor.clone(), tray.clone()));
        let own = self.files.get(&id).cloned().unwrap_or_default();
        let prefix = format!("note-{}", id.0);
        // The strip under the body; a filed note lists what filing moved,
        // under "Moved to T-51" (components-attachments.md 5).
        let strip = if editing.is_some() {
            None
        } else {
            attach_ui::strip(&prefix, &own, StripStyle::Full, t, cx)
        };
        let moved = self.moved.get(&id).cloned().unwrap_or_default();
        let moved_el = (!moved.is_empty())
            .then(|| self.moved_to(note, &moved, index, locale, t, cx))
            .flatten();
        // While the note is edited its card is the editor's box.
        let typing = editing
            .as_ref()
            .map(|(editor, _)| editor.read(cx).focus_handle(cx));
        let mut body: Vec<AnyElement> = Vec::new();
        match editing {
            Some((editor, tray)) => {
                let strip = tray.update(cx, |tray, cx| tray.render_strip(cx));
                let hook = attach_ui::on_paste(&tray);
                editor.update(cx, |e, _| e.on_paste(hook));
                let editor_el = type_scale::READING
                    .el()
                    .on_action(
                        cx.listener(|page, _: &Escape, window, cx| page.cancel_edit(window, cx)),
                    )
                    .child(editor.clone());
                let zone = attach_ui::drop_zone(
                    &format!("note-edit-{}", id.0),
                    &tray,
                    RADIUS_LG,
                    div()
                        .flex()
                        .flex_col()
                        .gap(px(8.))
                        .child(editor_el)
                        .children(strip)
                        .child(
                            div()
                                .flex()
                                .flex_row()
                                .items_center()
                                .justify_end()
                                .gap(px(8.))
                                .h(px(28.))
                                .child(attach_ui::attach_button(
                                    &format!("note-edit-{}", id.0),
                                    &tray,
                                    cx,
                                ))
                                // Dictation: the microphone after the
                                // paperclip (components-voice.md 5).
                                .children(crate::voice::ui::mic_for(&editor, cx))
                                .when(!crate::voice::ui::listening_for(&editor, cx), |this| {
                                    this.child(
                                        type_scale::SMALL.el().text_color(t.text_tertiary).child(
                                            tr(
                                                locale,
                                                Key::ComposerHint,
                                                &[("keys", Arg::Text(&keys))],
                                            ),
                                        ),
                                    )
                                }),
                        ),
                    cx,
                );
                body.push(zone.into_any_element());
                if let Some(line) = crate::voice::ui::line_for(&editor, cx) {
                    body.push(line);
                }
            }
            None => {
                body.push(
                    div()
                        .max_h(px(type_scale::READING.line() * 6.))
                        .overflow_hidden()
                        .text_color(if filed {
                            t.text_secondary
                        } else {
                            t.text_primary
                        })
                        .child(ui::prose().child(markdown_view::short(
                            ("note-body", index),
                            note.text.clone(),
                            t,
                        )))
                        .into_any_element(),
                );
                if let Some(strip) = strip {
                    body.push(div().mt(px(4.)).child(strip).into_any_element());
                }
                if let Some(moved) = moved_el {
                    body.push(moved);
                }
            }
        }
        let card = div()
            .flex()
            .flex_col()
            .gap(px(4.))
            .px(px(16.))
            .py(px(12.))
            .rounded(px(RADIUS_LG))
            .bg(t.bg_raised)
            .border(px(1.))
            .border_color(t.border_subtle)
            .relative()
            .children(typing.map(|focus| ui::typing_ring(focus, RADIUS_LG, false, t)))
            .children(body);
        // An open note card at rest takes dropped files.
        let card = if !filed && !self.editing.as_ref().is_some_and(|(e, _, _)| *e == id) {
            let tray = self.card_tray(id, cx);
            let refusals = tray.read(cx).render_refusals(cx);
            attach_ui::drop_zone(
                &format!("note-card-{}", id.0),
                &tray,
                RADIUS_LG,
                card.children(refusals),
                cx,
            )
        } else {
            card.id(("note", index))
        };
        // An open card takes files with the editors' key too.
        let place = if filed { place::NOTE } else { NOTE_WITH_FILES };
        let card = ui::focusable(card, t, false);
        self.note_menu_on(card, note, place, locale, t, cx)
            .group(group)
            .child(meta.child(div().flex_1()).child(actions))
            .into_any_element()
    }

    /// "Moved to T-51" and the chips of the files filing moved, in
    /// `text.secondary`, without thumbnails.
    fn moved_to(
        &self,
        note: &Note,
        moved: &[Attachment],
        index: usize,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        let (label, route) = match note.fate() {
            NoteFate::Topic(t) => (t.to_string(), Route::Topic(t)),
            NoteFate::Epic(e) => (e.to_string(), Route::Epic(e)),
            NoteFate::Open | NoteFate::Dismissed | NoteFate::Answered(_) | NoteFate::Asked(_) => {
                return None;
            }
        };
        let text = tr(locale, Key::AttachMovedTo, &[("id", Arg::Text(&label))]);
        let (before, _) = text.split_once(&label).unwrap_or((&text, ""));
        let chips = attach_ui::strip(
            &format!("moved-{}", note.id.0),
            moved,
            StripStyle::Filed,
            t,
            cx,
        );
        Some(
            div()
                .mt(px(4.))
                .flex()
                .flex_col()
                .gap(px(8.))
                .child(
                    type_scale::SMALL
                        .el()
                        .flex()
                        .flex_row()
                        .text_color(t.text_tertiary)
                        .child(before.to_owned())
                        .child(
                            div()
                                .id(("moved-to", index))
                                .text_color(t.accent)
                                .cursor_pointer()
                                .on_click(
                                    cx.listener(move |_, _, _, cx| cx.emit(PageEvent::Open(route))),
                                )
                                .child(label),
                        ),
                )
                .children(chips)
                .into_any_element(),
        )
    }
}

impl InboxPage {
    /// The capture editor, its files and its footer.
    fn render_capture(&mut self, locale: Locale, t: &Tokens, cx: &mut Context<Self>) -> gpui::Div {
        let macos = cfg!(target_os = "macos");
        let keys = format!(
            "{}+{}",
            KeyName::Mod.label(locale, macos),
            KeyName::Enter.label(locale, macos)
        );
        let capture_strip = self
            .capture_tray
            .update(cx, |tray, cx| tray.render_strip(cx));
        let capture = div()
            .flex()
            .flex_col()
            .rounded(px(RADIUS_LG))
            .bg(t.bg_raised)
            .border(px(1.))
            .border_color(t.border_strong)
            .relative()
            .child(ui::typing_ring(
                self.capture.read(cx).focus_handle(cx),
                RADIUS_LG,
                false,
                t,
            ))
            .px(px(16.))
            .py(px(12.))
            .capture_action(
                cx.listener(|page, _: &crate::md_editor::IndentItem, window, cx| {
                    // In capture, Tab moves to Report to (it does not indent).
                    if page.capture.read(cx).focus_handle(cx).is_focused(window) {
                        page.report.update(cx, |p, cx| p.focus(window, cx));
                        cx.stop_propagation();
                    }
                }),
            )
            .child({
                let hook = attach_ui::on_paste(&self.capture_tray);
                self.capture.update(cx, |e, _| e.on_paste(hook));
                type_scale::READING
                    .el()
                    .max_w(px(ui::prose_measure()))
                    .child(self.capture.clone())
            })
            .children(capture_strip.map(|s| div().mt(px(16.)).child(s)))
            .child(
                div()
                    .flex()
                    .flex_row()
                    .flex_wrap()
                    .items_center()
                    .justify_end()
                    .gap(px(8.))
                    .min_h(px(28.))
                    .mt(px(8.))
                    .child(
                        div()
                            .flex()
                            .flex_row()
                            .items_center()
                            .gap(px(8.))
                            .flex_1()
                            .child(
                                type_scale::SMALL
                                    .el()
                                    .flex_shrink_0()
                                    .text_color(t.text_tertiary)
                                    .child(text(locale, Key::PropReportTo)),
                            )
                            // Narrower down to 140 before the footer wraps
                            // (the French labels are longer).
                            .child(
                                div()
                                    .flex_1()
                                    .min_w(px(140.))
                                    .max_w(px(240.))
                                    .child(self.report.clone()),
                            ),
                    )
                    .child(attach_ui::attach_button("inbox", &self.capture_tray, cx))
                    // Dictation (components-voice.md 5): the microphone after
                    // the paperclip, left of the save hint, which yields
                    // while a take shows its status.
                    .children(crate::voice::ui::mic_for(&self.capture, cx))
                    .when(
                        !crate::voice::ui::listening_for(&self.capture, cx),
                        |this| {
                            this.child(type_scale::SMALL.el().text_color(t.text_tertiary).child(
                                tr(locale, Key::ComposerHint, &[("keys", Arg::Text(&keys))]),
                            ))
                        },
                    )
                    .child(
                        ui::button(
                            "inbox-add",
                            text(locale, Key::InboxAdd),
                            Variant::Primary,
                            false,
                            t,
                        )
                        .on_click(cx.listener(|page, _, window, cx| page.add(window, cx))),
                    ),
            );
        let capture = attach_ui::drop_zone("inbox", &self.capture_tray, RADIUS_LG, capture, cx);
        // The dictation line sits under the editor's box (screens.md 8.27).
        div()
            .flex()
            .flex_col()
            .child(capture)
            .children(crate::voice::ui::line_for(&self.capture, cx))
    }

    /// "File with Claude Code", disabled with no open note.
    fn file_button(
        &self,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> gpui::Stateful<gpui::Div> {
        // 8.2: the single secondary button, disabled with the Open list
        // empty.
        let none = self.notes.is_empty();
        let project = self.project;
        ui::button(
            "inbox-file-claude",
            text(locale, Key::InboxFile),
            Variant::Secondary,
            none,
            t,
        )
        .when(!none, |this| {
            this.on_click(cx.listener(move |_, _, _, cx| cx.emit(PageEvent::Triage(project))))
        })
    }

    /// The Report to filter over `listed`, which exists while one of them
    /// names someone, and the notes it lets through.
    fn filtered(
        &mut self,
        listed: Vec<(Note, Option<String>)>,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> (Vec<(Note, Option<String>)>, Option<AnyElement>) {
        let people = report_people(&listed.iter().map(|(n, _)| n).collect::<Vec<_>>());
        if self
            .report_filter
            .is_some_and(|c| !people.iter().any(|(id, _, _)| *id == c))
        {
            self.report_filter = None;
        }
        let shown = match self.report_filter {
            Some(c) => listed
                .into_iter()
                .filter(|(n, _)| n.report_to.as_ref().is_some_and(|r| r.id == c))
                .collect(),
            None => listed,
        };
        let filter =
            (!people.is_empty()).then(|| self.render_report_filter(&people, locale, t, cx));
        (shown, filter)
    }

    fn stand_in(&self, locale: Locale, t: &Tokens, cx: &Context<Self>) -> Option<gpui::Div> {
        page_state::stand_in(&self.load, "inbox", locale, t, cx, |page, cx| {
            page.load.retry(cx);
            page.reload(cx);
        })
    }

    fn empty_line(key: Key, locale: Locale, t: &Tokens) -> gpui::Div {
        type_scale::UI
            .el()
            .max_w(px(480.))
            .text_color(t.text_tertiary)
            .child(text(locale, key))
    }

    /// "4 notes \u{b7} Acta" (screens.md 8.2); the project alone until the
    /// notes are read.
    fn scope_line(&self, locale: Locale, t: &Tokens) -> gpui::Div {
        let count = tr(
            locale,
            Key::InboxCount,
            &[("n", Arg::Count(self.total_open as u64))],
        );
        type_scale::SMALL
            .el()
            .text_color(t.text_tertiary)
            .child(if self.load.answered() {
                format!("{count} \u{b7} {}", self.project_title)
            } else {
                self.project_title.clone()
            })
    }

    /// The fitted inbox (layout.md 4.2.2): the capture editor over the open
    /// notes, beside the filed ones. `None` when it is stacked.
    fn render_fitted(
        &mut self,
        locale: Locale,
        t: &Tokens,
        window: &Window,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        use ui::fitted::{Column, Item, REGION_SIDE, Region, Shape};
        let widths = ui::fitted::columns(ui::page_grid::GridPage::Inbox)?;
        let (a, b) = (widths[0], widths[1]);
        let count = |n: usize| n.to_string();

        let scope = ui::column_scope(a - 2. * REGION_SIDE, REGION_SIDE);
        let capture = self.render_capture(locale, t, cx).into_any_element();
        let open: Vec<_> = self.notes.iter().map(|n| (n.clone(), None)).collect();
        let total = open.len();
        let (shown, filter) = self.filtered(open, locale, t, cx);
        let stand_in = self.stand_in(locale, t, cx);
        let answered = stand_in.is_none();
        let open_body = match stand_in {
            Some(state) => state,
            None if shown.is_empty() => Self::empty_line(Key::InboxEmpty, locale, t),
            None => {
                let mut list = div().flex().flex_col().gap(px(8.));
                for (i, (note, _)) in shown.iter().enumerate() {
                    list = list.child(self.card(note, None, i, locale, t, cx));
                }
                list
            }
        };
        let open_header = div()
            .h(px(28.))
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .child(ui::section_header(text(locale, Key::InboxFilterOpen), t))
            .when(answered && total > 0, |d| {
                d.child(
                    type_scale::SMALL
                        .el()
                        .text_color(t.text_tertiary)
                        .font_features(type_scale::tabular())
                        .child(count(self.total_open as usize)),
                )
            })
            .child(div().flex_1())
            .children(filter)
            .child(self.file_button(locale, t, cx));
        drop(scope);

        let _scope = ui::column_scope(b - 2. * REGION_SIDE, REGION_SIDE);
        let folded = Self::filed_folded(cx);
        let page = cx.entity().downgrade();
        let filed_header = div()
            .h(px(28.))
            .flex()
            .items_center()
            .child(ui::section_fold(
                "inbox-fold-filed",
                &self.fold_focus,
                text(locale, Key::InboxFilterFiled),
                (answered && !self.filed.is_empty()).then(|| count(self.filed.len())),
                folded,
                locale,
                t,
                window,
                move |folded, window, cx| {
                    let _ = page.update(cx, |page, cx| page.fold_filed(folded, window, cx));
                },
            ));
        let filed_body = (!folded).then(|| {
            if !answered {
                // The load's state shows once, with the open notes.
                div().into_any_element()
            } else if self.filed.is_empty() {
                Self::empty_line(Key::InboxFiledEmpty, locale, t).into_any_element()
            } else {
                self.render_filed(b >= FILED_WIDE_FROM, locale, t, cx)
            }
        });

        let head = ui::fitted::head(
            type_scale::TITLE
                .el()
                .text_color(t.text_primary)
                .child(text(locale, Key::TreeInbox))
                .into_any_element(),
            Some(self.scope_line(locale, t).into_any_element()),
            t,
        );
        let region = |key, header: Option<gpui::Div>, body, shape| {
            Item::Region(Region {
                key,
                header: header.map(IntoElement::into_any_element),
                body,
                shape,
            })
        };
        ui::fitted::page(
            &self.fit,
            cx.entity_id(),
            "",
            head,
            vec![
                Column {
                    width: a,
                    items: vec![
                        region("inbox.capture", None, Some(capture), Shape::capped(0.5)),
                        region(
                            "inbox.open",
                            Some(open_header),
                            Some(open_body.into_any_element()),
                            Shape::FLEX,
                        ),
                    ],
                },
                Column {
                    width: b,
                    items: vec![region(
                        "inbox.filed",
                        Some(filed_header),
                        filed_body,
                        Shape::FLEX,
                    )],
                },
            ],
            None,
            t,
        )
    }

    /// The Filed region's rows (components-records.md 5, Note card): the
    /// note's first line, its outcome and its time; the opened one is its
    /// card.
    fn render_filed(
        &mut self,
        wide: bool,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        // `Esc` closes the opened note, the keyboard staying on its row (in
        // an editor `Esc` is the editor's).
        let mut list = div().flex().flex_col().on_key_down(cx.listener(
            |page, event: &KeyDownEvent, window, cx| {
                if event.keystroke.key != "escape" || page.editing.is_some() {
                    return;
                }
                if let Some(id) = page.opened.take() {
                    page.focus_note(id, window, cx);
                    cx.stop_propagation();
                    cx.notify();
                }
            },
        ));
        for (i, (note, title)) in self.filed.clone().iter().enumerate() {
            let editing = self
                .editing
                .as_ref()
                .is_some_and(|(id, _, _)| *id == note.id);
            if self.opened == Some(note.id) || editing {
                let card = self.card(note, title.as_deref(), i, locale, t, cx);
                list = list.child(div().py(px(4.)).child(card));
                continue;
            }
            let id = note.id;
            let outcome = filed_outcome(note, title.as_deref(), locale);
            let time = when::compact(locale, note.filed_at.unwrap_or(note.stamp.updated_at));
            let hover = t.fill_hover;
            let small = || {
                type_scale::SMALL
                    .el()
                    .text_color(t.text_tertiary)
                    .font_features(type_scale::tabular())
            };
            let line = type_scale::UI
                .el()
                .min_w_0()
                .truncate()
                .text_color(t.text_secondary)
                .child(first_line(&note.text).to_owned());
            let row = ui::focusable(div().id(("note-filed", i)), t, false)
                .relative()
                .mx(px(-8.))
                .px(px(8.))
                .rounded(px(RADIUS_SM))
                .hover(move |s| s.bg(hover))
                .on_click(cx.listener(move |page, _, _, cx| {
                    page.opened = Some(id);
                    cx.notify();
                }));
            let row = self.note_menu_on(row, note, place::NOTE, locale, t, cx);
            list = list.child(if wide {
                row.h(px(32.))
                    .flex()
                    .flex_row()
                    .items_center()
                    .gap(px(16.))
                    .child(line.flex_1())
                    .child(small().w(px(200.)).flex_none().truncate().child(outcome))
                    .child(
                        small()
                            .w(px(96.))
                            .flex_none()
                            .flex()
                            .justify_end()
                            .child(time),
                    )
            } else {
                row.h(px(44.))
                    .flex()
                    .flex_col()
                    .justify_center()
                    .child(line)
                    .child(
                        small()
                            .flex()
                            .flex_row()
                            .child(div().min_w_0().truncate().child(outcome))
                            .child(div().flex_none().child(format!("\u{a0}\u{b7} {time}"))),
                    )
            });
        }
        list.into_any_element()
    }
}

/// From this region width a filed note is one line in columns, under it two
/// lines (components-records.md 5, Note card).
const FILED_WIDE_FROM: f32 = 720.;

/// An open note's card: the keys of a note, and those of an editor that
/// takes files.
const NOTE_WITH_FILES: &str = "NoteCard AttachZone";

/// A note command in its menu and on its button.
fn note_label(command: NoteCommand) -> Key {
    match command {
        NoteCommand::MakeTopic => Key::InboxMakeTopic,
        NoteCommand::File => Key::InboxFileTo,
        NoteCommand::Unfile => Key::CmdUnfile,
        NoteCommand::Edit => Key::CommonEdit,
        NoteCommand::Delete => Key::CommonDelete,
    }
}

/// What became of a filed note, in its row: "Filed as T-42 Embed the
/// terminal", "Asked Q-12", "Dismissed".
fn filed_outcome(note: &Note, title: Option<&str>, locale: Locale) -> String {
    let filed_as = |id: String| {
        let mut line = format!("{} {id}", text(locale, Key::InboxFiledAs));
        if let Some(title) = title {
            line.push(' ');
            line.push_str(title);
        }
        line
    };
    match note.fate() {
        NoteFate::Topic(id) => filed_as(id.to_string()),
        NoteFate::Epic(id) => filed_as(id.to_string()),
        NoteFate::Answered(q) => tr(
            locale,
            Key::InboxAnswered,
            &[("id", Arg::Text(&q.to_string()))],
        ),
        NoteFate::Asked(q) => tr(
            locale,
            Key::InboxAsked,
            &[("id", Arg::Text(&q.to_string()))],
        ),
        NoteFate::Dismissed => text(locale, Key::InboxDismissed),
        NoteFate::Open => String::new(),
    }
}

impl Render for InboxPage {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        crate::fade::with_menus(self, window, cx, Self::draw)
    }
}

crate::fading_menus!(InboxPage { 0: menu @ menu_anchor, 1: filter_menu @ filter_anchor });

impl InboxPage {
    fn draw(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        // The palette's "Attach files..." finds these editors' trays.
        attach_ui::pair(&self.capture, &self.capture_tray, cx);
        if let Some((_, editor, tray)) = &self.editing {
            attach_ui::pair(editor, tray, cx);
        }
        let t = cx.global::<Tokens>().clone();
        let locale = settings::locale(cx);
        if !self.as_view {
            let page = self.render_fitted(locale, &t, window, cx);
            self.fitted = page.is_some();
            if let Some(page) = page {
                return page;
            }
        }
        let filters = [false, true]
            .into_iter()
            .enumerate()
            .map(|(i, filed)| {
                let key = if filed {
                    Key::InboxFilterFiled
                } else {
                    Key::InboxFilterOpen
                };
                ui::segment(
                    ("inbox-filter", i),
                    text(locale, key),
                    self.show_filed == filed,
                    &t,
                )
                .on_click(cx.listener(move |page, _, _, cx| {
                    page.show_filed = filed;
                    cx.notify();
                }))
            })
            .collect::<Vec<_>>();
        let listed: Vec<(Note, Option<String>)> = if self.show_filed {
            self.filed.clone()
        } else {
            self.notes.iter().map(|n| (n.clone(), None)).collect()
        };
        let (shown, report_filter) = self.filtered(listed, locale, &t, cx);
        let mut list = div().flex().flex_col().gap(px(8.)).mt(px(12.));
        if let Some(state) = self.stand_in(locale, &t, cx) {
            list = list.child(state);
        } else if shown.is_empty() {
            list = list.child(Self::empty_line(
                if self.show_filed {
                    Key::InboxFiledEmpty
                } else {
                    Key::InboxEmpty
                },
                locale,
                &t,
            ));
        } else {
            for (i, (note, title)) in shown.iter().enumerate() {
                list = list.child(self.card(note, title.as_deref(), i, locale, &t, cx));
            }
        }
        // A box holding prose: its prose's measure plus its padding.
        let capture = self
            .render_capture(locale, &t, cx)
            .max_w(px(ui::prose_box()));
        let column = if self.as_view {
            ui::view_column().child(capture)
        } else {
            ui::column()
                .child(
                    type_scale::TITLE
                        .el()
                        .text_color(t.text_primary)
                        .child(text(locale, Key::TreeInbox)),
                )
                .child(self.scope_line(locale, &t).mt(px(8.)))
                .child(capture.mt(px(24.)))
        }
        .child(
            div()
                .mt(px(24.))
                .flex()
                .flex_wrap()
                .items_center()
                .justify_between()
                .gap(px(8.))
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(8.))
                        .child(ui::segmented(&t).children(filters))
                        .children(report_filter),
                )
                .child(self.file_button(locale, &t, cx)),
        )
        .child(list);
        if self.as_view {
            ui::view_scroll("inbox-view")
                .child(column)
                .into_any_element()
        } else {
            self.restore_kept(window, cx);
            ui::page_scroll("inbox-page")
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

type Loaded = (
    acta_core::model::Page<Note>,
    Vec<(Note, Option<String>)>,
    HashMap<NoteId, Vec<Attachment>>,
    HashMap<NoteId, Vec<Attachment>>,
    HashMap<QuestionId, String>,
);

/// The page's load: open and filed notes, their files, and the questions
/// the open ones answer.
fn query(
    db: &crate::db::Db,
    project: ProjectId,
    cx: &gpui::App,
) -> Task<acta_core::Result<Loaded>> {
    db.load(cx, move |store| {
        let open = store.inbox(project, PageReq::first(PageReq::MAX_LIMIT))?;
        let filed = store.filed_notes(project, PageReq::first(PageReq::MAX_LIMIT))?;
        // A target in the trash shows its id alone.
        let filed = filed
            .items
            .into_iter()
            .map(|n| {
                let title = match n.fate() {
                    NoteFate::Topic(t) => store.topic(t).ok().map(|t| t.title),
                    NoteFate::Epic(e) => store.epic(e).ok().map(|e| e.title),
                    NoteFate::Open
                    | NoteFate::Dismissed
                    | NoteFate::Answered(_)
                    | NoteFate::Asked(_) => None,
                };
                (n, title)
            })
            .collect::<Vec<_>>();
        // A note's own files (open and dismissed notes keep theirs),
        // and the files filing moved away from each filed note.
        let owners: Vec<AttachOwner> = open
            .items
            .iter()
            .chain(filed.iter().map(|(n, _)| n))
            .map(|n| AttachOwner::Note(n.id))
            .collect();
        let files: HashMap<NoteId, Vec<Attachment>> = store
            .attachments_of(&owners)?
            .into_iter()
            .filter_map(|(owner, list)| match owner {
                AttachOwner::Note(n) => Some((n, list)),
                _ => None,
            })
            .collect();
        let mut moved = HashMap::new();
        for (n, _) in &filed {
            let list = store.attachments_moved_from(n.id)?;
            if !list.is_empty() {
                moved.insert(n.id, list);
            }
        }
        let answered: HashMap<QuestionId, String> = open
            .items
            .iter()
            .filter_map(|n| n.answers)
            .filter_map(|q| store.question(q).ok())
            // Only a question of this project is ever offered.
            .filter(|x| x.project == project)
            .map(|x| (x.id, x.text))
            .collect();
        Ok((open, filed, files, moved, answered))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::test_support::temp_store;
    use acta_core::model::EntryKind;

    /// A failed load shows the load error, never "No notes" (components.md
    /// 5, Page states).
    #[gpui::test]
    async fn a_failed_load_is_the_load_error_not_empty(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = crate::page_state::test_support::temp_db();
        let p = db.lock().create_project("Acta", "", Author::Human).unwrap();
        let (open, ..) =
            crate::page_state::test_support::check_failing_load(cx, &db, |cx| query(&db, p, cx))
                .await;
        assert!(open.items.is_empty());
    }

    /// The regions the inbox draws in a page group of `size`, and whether
    /// its two lists hold what they should.
    fn regions(
        cx: &mut gpui::TestAppContext,
        size: (f32, f32),
        folded: bool,
    ) -> Vec<Vec<ui::fitted::RegionKey>> {
        let (db, _dir) = crate::page_state::test_support::temp_db();
        let project = {
            let mut store = db.lock();
            let p = store.create_project("Acta", "", Author::Human).unwrap();
            let n = store
                .add_note(p, "Alexandre: a weekly digest", Author::Human)
                .unwrap();
            file_note(&mut store, p, n, Destination::NewTopic).unwrap();
            store
                .add_note(p, "Alexandre: keep the width", Author::Human)
                .unwrap();
            p
        };
        let drawn = ui::fitted::test_support::draw(cx, size, |window, cx| {
            if folded {
                settings::change(cx, |p| p.folds = vec!["inbox.filed".into()]);
            }
            let ws = cx.new(|cx| Workspace::new(db.clone(), cx));
            InboxPage::new(ws, project, window, cx)
        });
        drawn.page.read_with(drawn.cx, |page, cx| {
            assert_eq!((page.notes.len(), page.filed.len()), (1, 1));
            assert_eq!(
                page.fold_commands(cx),
                (page.fitted && !folded, page.fitted && folded)
            );
            page.fit.borrow().shown()
        })
    }

    #[gpui::test]
    fn the_inbox_shows_open_and_filed_side_by_side(cx: &mut gpui::TestAppContext) {
        assert_eq!(
            regions(cx, (1180., 840.), false),
            [vec!["inbox.capture", "inbox.open"], vec!["inbox.filed"]]
        );
    }

    #[gpui::test]
    fn a_wide_inbox_keeps_two_columns_and_its_fold(cx: &mut gpui::TestAppContext) {
        assert_eq!(
            regions(cx, (1660., 1020.), true),
            [vec!["inbox.capture", "inbox.open"], vec!["inbox.filed"]]
        );
    }

    /// A filed note opened from the keyboard keeps it, and `Esc` closes it
    /// back to its row.
    #[gpui::test]
    fn a_filed_note_opens_and_closes_from_the_keyboard(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = crate::page_state::test_support::temp_db();
        let (project, note) = {
            let mut store = db.lock();
            let p = store.create_project("Acta", "", Author::Human).unwrap();
            let n = store
                .add_note(p, "Alexandre: a weekly digest", Author::Human)
                .unwrap();
            file_note(&mut store, p, n, Destination::NewTopic).unwrap();
            (p, n)
        };
        let drawn = ui::fitted::test_support::draw(cx, (1180., 840.), |window, cx| {
            let ws = cx.new(|cx| Workspace::new(db.clone(), cx));
            InboxPage::new(ws, project, window, cx)
        });
        let page = drawn.page.clone();
        let cx = drawn.cx;
        let state = |cx: &mut gpui::VisualTestContext| {
            cx.run_until_parked();
            page.update_in(cx, |page, window, _| {
                (page.opened, page.note_focus[&note].is_focused(window))
            })
        };
        // A keyboard click ends when the key goes up.
        let press_enter = |cx: &mut gpui::VisualTestContext| {
            let keystroke = gpui::Keystroke::parse("enter").unwrap();
            cx.simulate_keystrokes("enter");
            cx.simulate_event(gpui::KeyUpEvent { keystroke });
        };
        page.update_in(cx, |page, window, cx| page.focus_note(note, window, cx));
        cx.run_until_parked();
        for _ in 0..2 {
            press_enter(cx);
            assert_eq!(state(cx), (Some(note), true));
            cx.simulate_keystrokes("escape");
            assert_eq!(state(cx), (None, true));
        }
        // Its editor closes back to the card.
        press_enter(cx);
        page.update_in(cx, |page, window, cx| {
            let note = page.filed[0].0.clone();
            page.edit(&note, window, cx);
        });
        assert_eq!(state(cx), (Some(note), false));
        page.update_in(cx, |page, window, cx| page.cancel_edit(window, cx));
        assert_eq!(state(cx), (Some(note), true));
    }

    #[gpui::test]
    fn a_narrow_inbox_is_stacked(cx: &mut gpui::TestAppContext) {
        assert!(regions(cx, (620., 500.), false).is_empty());
    }

    #[test]
    fn a_filed_row_says_what_became_of_the_note() {
        let (mut temp, p, e, _, n) = inbox();
        let s = &mut temp.store;
        file_note(s, p, n, Destination::InEpic(e)).unwrap();
        let note = s.note(n).unwrap();
        let NoteFate::Topic(topic) = note.fate() else {
            panic!("filed in a topic")
        };
        assert_eq!(
            filed_outcome(&note, Some("Keep the width"), Locale::En),
            format!("Filed as {topic} Keep the width")
        );
        assert_eq!(
            filed_outcome(&note, None, Locale::Fr),
            format!("Classée dans {topic}")
        );
        assert_eq!(first_line("\n\n# Width\nmore"), "Width");
    }

    fn inbox() -> (
        crate::db::test_support::TempStore,
        ProjectId,
        EpicId,
        TopicId,
        NoteId,
    ) {
        let mut temp = temp_store();
        let s = &mut temp.store;
        let p = s.create_project("Acta", "", Author::Human).unwrap();
        let e = s.create_epic(p, "Terminal", "", Author::Human).unwrap();
        let t = s
            .create_topic(
                NewTopic {
                    project: p,
                    epic: Some(e),
                    title: "Scrollback".into(),
                    description: String::new(),
                    status: Status::Active,
                },
                Author::Human,
            )
            .unwrap();
        let n = s
            .add_note(p, "Alexandre: keep the width per project", Author::Human)
            .unwrap();
        (temp, p, e, t, n)
    }

    #[test]
    fn the_picker_lists_new_records_then_epics_then_topics_then_questions() {
        let (temp, p, e, t, _) = inbox();
        let tree = temp.store.tree(p).unwrap();
        let rows = destinations(&tree, None, Locale::En);
        let dests: Vec<_> = rows.iter().map(|(d, _)| *d).collect();
        assert_eq!(
            dests,
            [
                Destination::NewTopic,
                Destination::NewEpic,
                Destination::InEpic(e),
                Destination::Entry(t),
                Destination::Question(Owner::Project(p)),
                Destination::Question(Owner::Epic(e)),
                Destination::Question(Owner::Topic(t)),
            ]
        );
        assert_eq!(rows[2].1.detail, "New topic in Acta / Terminal");
        assert_eq!(rows[3].1.detail, "Entry in Acta / Terminal");
        assert_eq!(rows[4].1.detail, "Question for Acta");
        assert_eq!(rows[5].1.detail, "Question for Acta / Terminal");
        let last = &rows[6].1;
        assert_eq!(last.detail, "Question for Acta / Terminal / Scrollback");
        assert_eq!(last.title, "Scrollback");
        // A note that answers a question lists its answer first.
        let q = acta_core::model::QuestionId(12);
        let rows = destinations(&tree, Some((q, "Keep v1?")), Locale::En);
        assert_eq!(rows[0].0, Destination::Answer(q));
        assert_eq!(
            (rows[0].1.title.as_str(), rows[0].1.detail.as_str()),
            ("Keep v1?", "Answer to Q-12")
        );
        assert_eq!(rows.len(), 8);
    }

    #[test]
    fn a_note_whose_question_is_gone_or_elsewhere_is_saved_without_the_link() {
        let (mut temp, p, _, t, _) = inbox();
        let s = &mut temp.store;
        let ask = |s: &mut Store, owner| {
            s.ask(
                acta_core::store::NewQuestion {
                    owner,
                    text: "Per project?".into(),
                    asked_to: None,
                    expected_on: None,
                },
                Author::Claude,
            )
            .unwrap()
        };
        let other = s.create_project("Other", "", Author::Human).unwrap();
        let foreign = ask(s, Owner::Project(other));
        let gone = ask(s, Owner::Topic(t));
        s.delete(Record::Question(gone), Author::Human).unwrap();
        for q in [foreign, gone] {
            let n = add_note_with(
                s,
                p,
                "Alexandre: yes",
                crate::contact_picker::Value::None,
                Some(q),
            )
            .unwrap();
            let note = s.note(n).unwrap();
            assert_eq!((note.text.as_str(), note.answers), ("Alexandre: yes", None));
        }
    }

    #[test]
    fn filing_as_a_question_or_as_the_answer_undoes_as_one_step() {
        let (mut temp, p, _, t, n) = inbox();
        let s = &mut temp.store;
        let (undo, route) = file_note(s, p, n, Destination::Question(Owner::Topic(t))).unwrap();
        assert_eq!(route, None, "the inbox stays");
        let asked = s.questions_of(Owner::Topic(t)).unwrap();
        assert_eq!(asked.len(), 1);
        assert_eq!(asked[0].text, "Alexandre: keep the width per project");
        assert!(undo.apply(s).unwrap().is_some());
        assert!(s.note(n).unwrap().is_open());
        assert!(s.questions_of(Owner::Topic(t)).unwrap().is_empty());

        // Mark answered, then the note with its question filed by hand.
        let q = s
            .ask(
                acta_core::store::NewQuestion {
                    owner: Owner::Topic(t),
                    text: "Per project or per window?".into(),
                    asked_to: None,
                    expected_on: None,
                },
                Author::Claude,
            )
            .unwrap();
        s.answer(q, None, false, Author::Human).unwrap();
        s.set_note_answers(n, Some(q), Author::Human).unwrap();
        let (undo, route) = file_note(s, p, n, Destination::Answer(q)).unwrap();
        assert_eq!(route, None);
        assert_eq!(
            s.question(q).unwrap().answer.as_deref(),
            Some("Alexandre: keep the width per project")
        );
        assert_eq!(s.note(n).unwrap().fate(), NoteFate::Topic(t));
        assert!(undo.apply(s).unwrap().is_some());
        let back = s.question(q).unwrap();
        assert_eq!(
            (back.status, back.answer),
            (acta_core::model::QuestionStatus::Answered, None),
            "answered with no text, as Mark answered left it"
        );
        assert!(s.note(n).unwrap().is_open());
    }

    #[test]
    fn filing_as_an_entry_keeps_the_words_and_undoes_as_one_step() {
        let (mut temp, p, _, t, n) = inbox();
        let s = &mut temp.store;
        let file = s
            .attach(
                AttachOwner::Note(n),
                "notes.md",
                acta_core::store::AttachSource::Bytes(b"# Width\nAlexandre".to_vec()),
                Author::Human,
                &mut |_, _| {},
            )
            .unwrap();
        let (undo, route) = file_note(s, p, n, Destination::Entry(t)).unwrap();
        assert_eq!(route, None);
        assert_eq!(s.note(n).unwrap().fate(), NoteFate::Topic(t));
        let entries = s
            .entries(t, &Default::default(), PageReq::first(10))
            .unwrap();
        let entry = entries
            .items
            .iter()
            .find(|e| {
                e.kind == EntryKind::Discussion && e.text == "Alexandre: keep the width per project"
            })
            .expect("the entry");
        // The note's files land on the entry, not the topic's description.
        assert_eq!(
            s.attachment(file.id).unwrap().owner,
            AttachOwner::Entry(entry.id)
        );
        assert!(s.attachments(AttachOwner::Topic(t)).unwrap().is_empty());
        assert!(undo.apply(s).unwrap().is_some());
        assert!(s.note(n).unwrap().is_open());
        assert_eq!(s.attachment(file.id).unwrap().owner, AttachOwner::Note(n));
    }

    #[test]
    fn filing_into_an_epic_or_as_an_epic() {
        let (mut temp, p, e, _, n) = inbox();
        let s = &mut temp.store;
        let (_, route) = file_note(s, p, n, Destination::InEpic(e)).unwrap();
        let Some(Route::Topic(topic)) = route else {
            panic!("a topic opens")
        };
        let topic = s.topic(topic).unwrap();
        assert_eq!(topic.epic, Some(e));
        assert_eq!(topic.status, Status::Draft);
        assert_eq!(topic.title, "Alexandre: keep the width per project");

        let m = s.add_note(p, "Notes\nmore", Author::Human).unwrap();
        let (undo, route) = file_note(s, p, m, Destination::NewEpic).unwrap();
        let Some(Route::Epic(epic)) = route else {
            panic!("an epic opens")
        };
        assert_eq!(s.note(m).unwrap().fate(), NoteFate::Epic(epic));
        assert!(undo.apply(s).unwrap().is_some());
        assert!(s.epic(epic).is_err(), "in the trash");
        assert!(s.note(m).unwrap().is_open());
    }

    #[test]
    fn a_note_becomes_a_title_from_its_first_line() {
        assert_eq!(
            title_from_note("\n# Terminal should remember its width\nper project"),
            "Terminal should remember its width"
        );
        assert_eq!(title_from_note("- weekly digest"), "weekly digest");
        let long = "x".repeat(100);
        assert_eq!(title_from_note(&long).chars().count(), 81);
    }
}
