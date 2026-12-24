//! The Questions section and the Report to row of a record page
//! (docs/design/components-questions.md 5; screens.md 8.21): the rows, the
//! editor of an existing question with its contact picker and answer date,
//! Mark answered (quick capture with the question, components-records.md
//! 5, Who writes what), the editor of an answer already written, the row
//! menu and keys, the roll-up row; the Report to row, its popover and its
//! menu. Every change is one undo step with no toast but delete; a contact
//! made inline is created in the same step as the write that names it. No
//! question is created by hand: Claude Code asks, or a note is filed as one.

use std::collections::HashSet;

use acta_core::model::{Question, QuestionId, QuestionStatus};
use acta_ui::component::input::{Enter, Textarea, TextareaState};

use super::*;
use crate::command_keys::place;
use crate::commands::Command;
use crate::contact_picker::{ContactPicker, Mode, PickerEvent, Value};
use crate::question_view::{self, RowLook};
use crate::questions_model::{self as qm, Section};
use crate::resume::{self, DraftField};
use crate::workspace::{ReportState, WriteError, put_report, report_state, with_lifts};

gpui::actions!(
    acta_questions,
    [
        /// `R`: the Report to popover.
        OpenReportTo,
    ]
);

/// The keys of the section (bound in the shell with the page's own).
pub fn bindings() -> Vec<gpui::KeyBinding> {
    let page = Some("RecordPage && !Input");
    vec![gpui::KeyBinding::new("r", OpenReportTo, page)]
}

/// The editor of an existing question, in place (`E`): its text, Asked
/// and Answer by.
pub(super) struct Composer {
    editing: QuestionId,
    text: Entity<TextareaState>,
    picker: Entity<ContactPicker>,
    date: Option<Date>,
    pub(super) date_picker: Option<Entity<DuePicker>>,
    pub(super) date_anchor: AnchorBounds,
    date_focus: FocusHandle,
    _subs: Vec<Subscription>,
}

/// The editor of an answer already written, under its row (a
/// correction: an answer is otherwise a note, Who writes what).
pub(super) struct AnswerEdit {
    id: QuestionId,
    editor: Entity<crate::md_editor::MdEditor>,
    _sub: Subscription,
}

/// A row's answer date picker (`D`).
#[derive(Clone)]
pub(super) struct RowDate {
    id: QuestionId,
    row: usize,
    picker: Entity<DuePicker>,
    _sub: std::rc::Rc<Subscription>,
}

/// The items of a row's menu, in order.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum QItem {
    Answer,
    Edit,
    SetDate,
    ClearDate,
    Drop,
    Move,
    Reopen,
    EditAnswer,
    Delete,
}

fn menu_items(q: &Question) -> Vec<QItem> {
    if q.is_open() {
        let mut out = vec![QItem::Answer, QItem::Edit, QItem::SetDate];
        if q.expected_on.is_some() {
            out.push(QItem::ClearDate);
        }
        out.extend([QItem::Drop, QItem::Move, QItem::Delete]);
        out
    } else if answer_written(q) {
        vec![QItem::Reopen, QItem::EditAnswer, QItem::Delete]
    } else {
        vec![QItem::Reopen, QItem::Delete]
    }
}

/// An answered question whose answer has text: only that text has an
/// editor (a correction; Who writes what).
fn answer_written(q: &Question) -> bool {
    q.status == QuestionStatus::Answered
        && q.answer.as_deref().is_some_and(|a| !a.trim().is_empty())
}

/// The Report to row's menu items.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum RItem {
    Change,
    Mark,
    Go,
    Clear,
}

#[derive(Default)]
pub(super) struct QuestionUi {
    pub(super) composer: Option<Composer>,
    answer: Option<AnswerEdit>,
    /// A row's menu: the question and the highlighted item.
    pub(super) menu: Option<(QuestionId, usize, usize)>,
    pub(super) menu_anchor: AnchorBounds,
    pub(super) row_focus: Vec<FocusHandle>,
    row_ids: std::cell::RefCell<Vec<QuestionId>>,
    pub(super) date: Option<RowDate>,
    /// Unread dots stay for as long as the page is open.
    seen_unread: HashSet<QuestionId>,
    /// The Report to popover, its anchor, and the row's menu.
    pub(super) report: Option<(Entity<ContactPicker>, std::rc::Rc<Subscription>)>,
    pub(super) report_anchor: AnchorBounds,
    pub(super) report_menu: Option<usize>,
    report_focus: Option<FocusHandle>,
    /// The composer, just opened, is brought into view once laid out.
    reveal: std::rc::Rc<std::cell::Cell<bool>>,
    /// Captures: the section is scrolled to the top of the page.
    reveal_section: std::rc::Rc<std::cell::Cell<bool>>,
    /// Dragging an open question: the press, then the drag; where each
    /// open row and the section were last drawn (window coordinates).
    press: Option<(QuestionId, usize, f32, f32)>,
    drag: Option<QDrag>,
    open_bounds: std::rc::Rc<std::cell::RefCell<Vec<(f32, f32)>>>,
    section_bounds: std::rc::Rc<std::cell::Cell<Option<gpui::Bounds<gpui::Pixels>>>>,
}

/// An open question being dragged, the pointer in window coordinates.
#[derive(Clone, Copy, Debug)]
pub(super) struct QDrag {
    id: QuestionId,
    from: usize,
    x: f32,
    y: f32,
}

/// "Clear" under the picker of the Report to popover.
pub fn report_clear(locale: Locale, t: &Tokens) -> gpui::Stateful<gpui::Div> {
    ui::button(
        "report-clear",
        text(locale, Key::CommonClear),
        Variant::Ghost,
        false,
        t,
    )
    .ml(px(-12.))
}

/// The Report to popover (components-questions.md 5), on the page and in
/// the tree.
pub fn report_popover(
    picker: &Entity<ContactPicker>,
    clear: Option<gpui::Stateful<gpui::Div>>,
    t: &Tokens,
) -> gpui::Stateful<gpui::Div> {
    div()
        .id("report-popover")
        .occlude()
        .w(px(280.))
        .p(px(12.))
        .flex()
        .flex_col()
        .bg(t.bg_overlay)
        .border(px(1.))
        .border_color(t.border_default)
        .rounded(px(RADIUS_LG))
        .shadow(vec![t.shadow_overlay()])
        .child(picker.clone())
        .children(clear.map(|clear| div().mt(px(8.)).h(px(28.)).flex().flex_row().child(clear)))
}

/// The write behind [`RecordPage::set_report`], also the tree's: `None`
/// when `value` is what is there already.
pub fn write_report_to<V: 'static>(
    ws: &Entity<Workspace>,
    record: Record,
    place: acta_core::model::Place,
    current: Option<acta_core::model::ContactId>,
    value: Value,
    cx: &mut Context<V>,
) -> Option<Task<Result<(), WriteError>>> {
    if let Value::Contact(id, _) = &value
        && Some(*id) == current
    {
        return None;
    }
    if value == Value::None && current.is_none() {
        return None;
    }
    let project = Some(place.project);
    Some(ws.update(cx, |ws, cx| {
        ws.write_undoable_picked(cx, project, move |store| {
            let me = Author::Human;
            let back = report_state(store, record)?;
            let mut extra = Vec::new();
            let contact = match value {
                Value::None => None,
                Value::Contact(id, _) => Some(id),
                Value::New(name) => {
                    let id = store.create_contact(
                        &name,
                        crate::contacts_model::default_level(place.project),
                        me,
                    )?;
                    extra.push(Undo::Delete(Record::Contact(id)));
                    Some(id)
                }
            };
            store.set_report_to(record, contact, me)?;
            let mut steps = vec![Undo::ReportTo {
                record,
                back,
                expect: report_state(store, record)?,
            }];
            steps.extend(extra);
            let undo = if steps.len() == 1 {
                steps.remove(0)
            } else {
                Undo::Many(steps)
            };
            Ok((undo, ()))
        })
    }))
}

impl RecordPage {
    #[cfg(windows)]
    pub(super) fn questions_menu_open(&self) -> bool {
        self.q.menu.is_some()
            || self.q.date.is_some()
            || self.q.report.is_some()
            || self.q.report_menu.is_some()
            || self
                .q
                .composer
                .as_ref()
                .is_some_and(|c| c.date_picker.is_some())
    }

    fn q_project(&self) -> Option<acta_core::model::ProjectId> {
        self.project_id()
    }

    fn q_place(&self) -> Option<acta_core::model::Place> {
        self.data.as_ref().map(|d| d.place)
    }

    /// Every question the section draws (open shown, then closed when
    /// unfolded), as their rows are numbered.
    fn drawn_questions(&self, cx: &App) -> Vec<Question> {
        let Some(data) = &self.data else {
            return Vec::new();
        };
        let s = &data.questions.section;
        let mut out = s.open.clone();
        if self.closed_unfolded(cx) {
            out.extend(s.closed.iter().cloned());
        }
        out
    }

    fn question(&self, id: QuestionId, cx: &App) -> Option<Question> {
        let data = self.data.as_ref()?;
        let s = &data.questions.section;
        s.open
            .iter()
            .chain(s.closed.iter())
            .find(|q| q.id == id)
            .cloned()
            .or_else(|| self.drawn_questions(cx).into_iter().find(|q| q.id == id))
    }

    /// The question row with keyboard focus.
    pub(super) fn focused_question(&self, window: &Window) -> Option<(usize, QuestionId)> {
        let row = self.q.row_focus.iter().position(|h| h.is_focused(window))?;
        let id = *self.q.row_ids.borrow().get(row)?;
        Some((row, id))
    }

    fn closed_key(&self) -> String {
        format!("questions:{}", self.owner)
    }

    fn closed_unfolded(&self, cx: &App) -> bool {
        let key = self.closed_key();
        settings::current(cx).closed_shown.contains(&key)
    }

    fn toggle_closed(&mut self, cx: &mut Context<Self>) {
        let key = self.closed_key();
        let open = !self.closed_unfolded(cx);
        settings::change(cx, |p| {
            p.closed_shown.retain(|k| *k != key);
            if open {
                p.closed_shown.push(key);
            }
        });
        cx.notify();
    }

    // ---- the composer ----

    /// `E`, `Enter` or Edit on an open question: its editor in place.
    fn open_composer(&mut self, editing: &Question, window: &mut Window, cx: &mut Context<Self>) {
        let Some(place) = self.q_place() else { return };
        // Reveal: a folded Questions section unfolds for its editor.
        self.reveal_section(crate::fold::Section::Questions, cx);
        let text = cx.new(|cx| {
            TextareaState::new(window, cx)
                .auto_grow(1, 4)
                .submit_on_enter(true)
                .default_value(editing.text.clone())
        });
        crate::editors::track(&text, crate::editors::Class::Correction);
        text.update(cx, |s, cx| s.focus(window, cx));
        crate::voice::attach(&text, window, cx);
        let value = editing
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
                    InputEvent::PressEnter { .. } => page.save_composer(window, cx),
                    InputEvent::Change => {
                        // One paragraph, at most 300 characters.
                        let value = editor.read(cx).value().to_string();
                        if value.chars().count() > qm::TEXT_MAX || value.contains('\n') {
                            let clean = qm::clean_text(&value);
                            editor.update(cx, |s, cx| s.set_value(clean, window, cx));
                        }
                        page.write_composer_draft(cx);
                        cx.notify();
                    }
                    InputEvent::Focus => page.claim_field(DraftField::Question, cx),
                    _ => {}
                },
            ),
            cx.subscribe_in(
                &picker,
                window,
                |page, _, event: &PickerEvent, window, cx| match event {
                    PickerEvent::Submit => page.save_composer(window, cx),
                    PickerEvent::Cancel => page.close_composer(window, cx),
                    PickerEvent::Taken(_, Some(false)) | PickerEvent::Tab(false) => {
                        if let Some(c) = &page.q.composer {
                            window.focus(&c.date_focus, cx);
                        }
                    }
                    PickerEvent::Tab(true) | PickerEvent::Taken(_, Some(true)) => {
                        if let Some(c) = &page.q.composer {
                            c.text.update(cx, |s, cx| s.focus(window, cx));
                        }
                    }
                    PickerEvent::Taken(_, None) => cx.notify(),
                },
            ),
        ];
        self.q.composer = Some(Composer {
            editing: editing.id,
            text,
            picker,
            date: editing.expected_on,
            date_picker: None,
            date_anchor: AnchorBounds::default(),
            date_focus: cx.focus_handle(),
            _subs: subs,
        });
        self.take_draft_left(DraftField::Question, window, cx);
        self.q.reveal.set(true);
        cx.notify();
    }

    /// The editor's text is kept as the page's draft (interaction.md 6.6)
    /// when it differs from the question's.
    fn write_composer_draft(&mut self, cx: &mut Context<Self>) {
        let Some(c) = &self.q.composer else { return };
        let typed = c.text.read(cx).value().to_string();
        let stored = self
            .question_by_id(c.editing)
            .map(|q| q.text)
            .unwrap_or_default();
        let id = c.editing.0;
        let value = resume::draft_value(&typed, &stored).map(|t| resume::encode_item(id, &t));
        self.write_field(DraftField::Question, value, cx);
    }

    fn question_by_id(&self, id: QuestionId) -> Option<Question> {
        let s = &self.data.as_ref()?.questions.section;
        s.open.iter().chain(&s.closed).find(|q| q.id == id).cloned()
    }

    /// A kept editor draft: the editor opens again on it, for the question
    /// it edited if that still exists (else the draft goes).
    pub(super) fn reopen_composer(
        &mut self,
        id: i64,
        text: String,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(editing) = self.question_by_id(QuestionId(id)) else {
            // The question is gone: what was typed becomes a note.
            let value = resume::encode_item(id, &text);
            self.draft_to_note(DraftField::Question, &value, cx);
            return;
        };
        self.open_composer(&editing, window, cx);
        self.show_composer_draft(text, window, cx);
    }

    pub(super) fn show_composer_draft(
        &mut self,
        text: String,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if let Some(c) = &self.q.composer {
            c.text.update(cx, |s, cx| s.set_value(text, window, cx));
        }
        cx.notify();
    }

    pub(super) fn composer_text(&self, cx: &App) -> Option<super::OpenText> {
        let c = self.q.composer.as_ref()?;
        Some(super::OpenText {
            editor: c.text.entity_id(),
            item: Some(c.editing.0),
            stored: self.question_by_id(c.editing)?.text,
            shown: c.text.read(cx).value().to_string(),
        })
    }

    fn close_composer(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.q.composer = None;
        self.discard_field(DraftField::Question, cx);
        window.focus(&self.focus, cx);
        cx.notify();
    }

    /// `Enter` or `Mod+Enter`: save and close. No text: close.
    fn save_composer(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(c) = &self.q.composer else { return };
        let text = qm::clean_text(&c.text.read(cx).value());
        if text.is_empty() {
            self.close_composer(window, cx);
            return;
        }
        let value = c.picker.read(cx).value().clone();
        let (date, editing) = (c.date, c.editing);
        let project = self.q_project();
        let Some(place) = self.q_place() else { return };
        let refused = (text.clone(), value.name().to_owned());
        let task = self.ws.update(cx, |ws, cx| {
            ws.write_undoable_picked(cx, project, move |store| {
                let me = Author::Human;
                let mut steps = Vec::new();
                let asked = match value {
                    Value::None => None,
                    Value::Contact(id, _) => Some(id),
                    Value::New(name) => {
                        let id = store.create_contact(
                            &name,
                            crate::contacts_model::default_level(place.project),
                            me,
                        )?;
                        steps.push(Undo::Delete(Record::Contact(id)));
                        Some(id)
                    }
                };
                let back = store.question(editing)?;
                store.edit_question(editing, Some(&text), Some(asked), me)?;
                store.set_expected(editing, date, me)?;
                let first = Undo::Question {
                    back: Box::new(back),
                    expect: Box::new(store.question(editing)?),
                };
                // The question goes back first, then the contact it named.
                steps.insert(0, first);
                let undo = if steps.len() == 1 {
                    steps.remove(0)
                } else {
                    Undo::Many(steps)
                };
                Ok((undo, ()))
            })
        });
        // A contact that moved out of sight meanwhile: the composer comes
        // back with the text and the date, the picker says so.
        cx.spawn_in(window, async move |page, cx| {
            if let Err(WriteError::OutOfScope) = task.await {
                let _ = page.update_in(cx, |page, window, cx| {
                    page.composer_refused(editing, refused, date, place, window, cx)
                });
            }
        })
        .detach();
        self.close_composer(window, cx);
    }

    /// The region key of this page's questions (layout.md 4.7).
    pub(super) fn questions_region(&self) -> crate::ui::fitted::RegionKey {
        match self.owner {
            Owner::Project(_) => "project.questions",
            Owner::Epic(_) => "epic.questions",
            Owner::Topic(_) => "topic.questions",
        }
    }

    /// The store refused the editor's contact (components-contacts.md 5,
    /// Errors): the editor is open again on the same question with the
    /// text and the date the human wrote, and the inline error under the
    /// picker.
    fn composer_refused(
        &mut self,
        editing: QuestionId,
        (text, name): (String, String),
        date: Option<Date>,
        place: acta_core::model::Place,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(question) = self.question(editing, cx) else {
            return;
        };
        self.open_composer(&question, window, cx);
        let Some(c) = &mut self.q.composer else {
            return;
        };
        c.text.update(cx, |s, cx| s.set_value(text, window, cx));
        c.date = date;
        c.picker
            .update(cx, |p, cx| p.refuse(&name, place, window, cx));
        c.picker.update(cx, |p, cx| p.focus(window, cx));
        cx.notify();
    }

    fn open_composer_date(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let today = due::today(cx);
        let Some(current) = self.q.composer.as_ref().map(|c| c.date) else {
            return;
        };
        let picker = cx.new(|cx| DuePicker::new(today, current, window, cx));
        let sub = cx.subscribe_in(
            &picker,
            window,
            |page, _, event: &DuePickerEvent, window, cx| {
                let DuePickerEvent::Done(outcome) = *event;
                if let Some(c) = &mut page.q.composer {
                    if let Outcome::Set(date) = outcome {
                        c.date = date;
                    }
                    c.date_picker = None;
                    window.focus(&c.date_focus, cx);
                }
                cx.notify();
            },
        );
        if let Some(c) = &mut self.q.composer {
            c.date_picker = Some(picker);
            c._subs.push(sub);
        }
        cx.notify();
    }

    // ---- answering ----

    /// "Mark answered" (`A`): the question is answered, one undo step, and
    /// quick capture opens with the chip "Answer to Q-12": what the person
    /// heard is a note, which Claude Code's triage turns into the answer
    /// (components-records.md 5, Who writes what; data.md 11, request 26).
    fn mark_answered(&mut self, id: QuestionId, window: &mut Window, cx: &mut Context<Self>) {
        let Some(q) = self.question(id, cx) else {
            return;
        };
        if !q.is_open() {
            return;
        }
        self.q.menu = None;
        let project = q.project;
        let task = self.ws.update(cx, |ws, cx| {
            ws.write_undoable(cx, Some(project), None, move |store| {
                mark_answered(store, id).map(|undo| (undo, ()))
            })
        });
        // The question leaves the open rows.
        self.own_rows_after(self.questions_region(), task, cx);
        self.focus_after(id, window, cx);
        cx.emit(PageEvent::Answered(id, project));
        cx.notify();
    }

    /// The keyboard goes to the open question after `id`, else the page.
    fn focus_after(&mut self, id: QuestionId, window: &mut Window, cx: &mut Context<Self>) {
        let next = self
            .data
            .as_ref()
            .map(|d| d.questions.section.open.clone())
            .unwrap_or_default()
            .into_iter()
            .skip_while(|q| q.id != id)
            .nth(1)
            .map(|q| q.id);
        let rows = self.q.row_ids.borrow().clone();
        let target = next.and_then(|n| rows.iter().position(|r| *r == n));
        match target.and_then(|i| self.q.row_focus.get(i)) {
            Some(h) => window.focus(h, cx),
            None => window.focus(&self.focus, cx),
        }
    }

    /// Edit answer (`E` on an answered question with text): the editor on
    /// the text written, a correction.
    fn start_answer(&mut self, id: QuestionId, window: &mut Window, cx: &mut Context<Self>) {
        let Some(q) = self.question(id, cx) else {
            return;
        };
        if !answer_written(&q) {
            return;
        }
        let editor = cx.new(|cx| {
            crate::md_editor::MdEditor::new(window, cx)
                .auto_grow(3, 12)
                .default_value(q.answer.clone().unwrap_or_default())
        });
        crate::editors::track_md(&editor, crate::editors::Class::Correction);
        editor.update(cx, |s, cx| s.focus(window, cx));
        crate::voice::attach(&editor, window, cx);
        let sub = cx.subscribe_in(
            &editor,
            window,
            |page, _, event: &InputEvent, window, cx| {
                if let InputEvent::PressEnter {
                    secondary: true, ..
                } = event
                {
                    page.save_answer(window, cx);
                }
            },
        );
        self.q.menu = None;
        self.q.answer = Some(AnswerEdit {
            id,
            editor,
            _sub: sub,
        });
        cx.notify();
    }

    fn save_answer(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(edit) = self.q.answer.take() else {
            return;
        };
        let answer = edit.editor.read(cx).value().trim().to_owned();
        let id = edit.id;
        let project = self.q_project();
        // Answering an open question moves it out of the open rows;
        // editing the answer of a closed one changes no row.
        let was_open = self.question(id, cx).is_some_and(|q| q.is_open());
        let task = self.ws.update(cx, |ws, cx| {
            ws.write_undoable(cx, project, None, move |store| {
                let back = store.question(id)?;
                let answer = (!answer.is_empty()).then_some(answer);
                store.answer(id, answer.as_deref(), false, Author::Human)?;
                let step = Undo::Question {
                    back: Box::new(back),
                    expect: Box::new(store.question(id)?),
                };
                Ok((step, ()))
            })
        });
        if was_open {
            self.own_rows_after(self.questions_region(), task, cx);
        } else {
            task.detach();
        }
        self.focus_after(id, window, cx);
        cx.notify();
    }

    fn cancel_answer(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.q.answer = None;
        window.focus(&self.focus, cx);
        cx.notify();
    }

    // ---- other writes ----

    /// Any change to one question, undoable as the question before.
    fn change_question(
        &mut self,
        id: QuestionId,
        cx: &mut Context<Self>,
        f: impl FnOnce(&mut acta_core::Store) -> acta_core::Result<()> + Send + 'static,
    ) -> gpui::Task<Result<(), WriteError>> {
        let project = self.q_project();
        self.ws.update(cx, |ws, cx| {
            ws.write_undoable(cx, project, None, move |store| {
                let back = store.question(id)?;
                f(store)?;
                Ok((
                    Undo::Question {
                        back: Box::new(back),
                        expect: Box::new(store.question(id)?),
                    },
                    (),
                ))
            })
        })
    }

    fn set_question_date(&mut self, id: QuestionId, date: Option<Date>, cx: &mut Context<Self>) {
        self.change_question(id, cx, move |store| {
            store.set_expected(id, date, Author::Human)
        })
        .detach();
    }

    fn reorder_question(
        &mut self,
        id: QuestionId,
        down: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(data) = &self.data else { return };
        let open: Vec<QuestionId> = data.questions.section.open.iter().map(|q| q.id).collect();
        let Some(at) = open.iter().position(|q| *q == id) else {
            return;
        };
        let Some(to) = qm::step(at, data.questions.section.open_total, down) else {
            return;
        };
        let project = self.q_project();
        self.ws.update(cx, |ws, cx| {
            ws.undoable(cx, project, None, move |store| {
                store.reorder_question(id, to, Author::Human)?;
                Ok((
                    Undo::QuestionOrder {
                        id,
                        back: at,
                        expect: to,
                    },
                    (),
                ))
            });
        });
        // The keyboard follows the row.
        if let Some(h) = self.q.row_focus.get(to) {
            window.focus(h, cx);
        }
    }

    fn delete_question(&mut self, id: QuestionId, window: &mut Window, cx: &mut Context<Self>) {
        let project = self.q_project();
        let task = self.ws.update(cx, |ws, cx| {
            ws.delete_task(Record::Question(id), project, cx)
        });
        // A row gone by the region's own control (layout.md 4.2.2); its
        // undo is this page's act too.
        self.deleted_questions.insert(id);
        self.own_rows_after(self.questions_region(), task, cx);
        self.q.menu = None;
        window.focus(&self.focus, cx);
    }

    /// `M`: the palette lists the topic, its epic and the project first,
    /// then any epic or topic of the project.
    fn pick_question_owner(&mut self, id: QuestionId, cx: &mut Context<Self>) {
        let Some(data) = &self.data else { return };
        let locale = settings::locale(cx);
        let project = data.project.0;
        let Some(tree) = self
            .ws
            .read(cx)
            .projects
            .iter()
            .find(|t| t.project.id == project)
            .cloned()
        else {
            return;
        };
        let mut owners: Vec<(Owner, String, crate::palette::Lead)> = Vec::new();
        let topic_lead =
            |t: &acta_core::model::TopicSummary| crate::palette::Lead::Status(t.status);
        let mut push = |o: Owner, title: String, lead| {
            if !owners.iter().any(|(x, _, _)| *x == o) {
                owners.push((o, title, lead));
            }
        };
        let page_first = [self.owner]
            .into_iter()
            .chain(data.epic.as_ref().map(|(e, _)| Owner::Epic(*e)))
            .chain([Owner::Project(project)]);
        let title_of = |o: Owner| -> Option<(String, crate::palette::Lead)> {
            match o {
                Owner::Project(_) => Some((
                    tree.project.title.clone(),
                    crate::palette::Lead::Icon(Icon::Folder),
                )),
                Owner::Epic(e) => tree.epics.iter().find(|(x, _)| x.id == e).map(|(x, _)| {
                    (
                        format!("{} / {}", tree.project.title, x.title),
                        crate::palette::Lead::Icon(Icon::Layers),
                    )
                }),
                Owner::Topic(t) => tree
                    .loose_topics
                    .iter()
                    .chain(tree.epics.iter().flat_map(|(_, ts)| ts))
                    .find(|x| x.id == t)
                    .map(|x| (x.title.clone(), topic_lead(x))),
            }
        };
        for o in page_first {
            if let Some((title, lead)) = title_of(o) {
                push(o, title, lead);
            }
        }
        for (e, topics) in &tree.epics {
            push(
                Owner::Epic(e.id),
                format!("{} / {}", tree.project.title, e.title),
                crate::palette::Lead::Icon(Icon::Layers),
            );
            for t in topics {
                push(Owner::Topic(t.id), t.title.clone(), topic_lead(t));
            }
        }
        for t in &tree.loose_topics {
            push(Owner::Topic(t.id), t.title.clone(), topic_lead(t));
        }
        let current = self.question(id, cx).map(|q| q.owner);
        let choices = owners
            .iter()
            .map(|(o, title, lead)| crate::palette::Choice {
                title: title.clone(),
                detail: String::new(),
                lead: *lead,
                trailing: if Some(*o) == current {
                    text(locale, Key::ContactLevelCurrent)
                } else {
                    String::new()
                },
                refusal: None,
            })
            .collect();
        let ids: Vec<Owner> = owners.iter().map(|(o, _, _)| *o).collect();
        let page = cx.entity().downgrade();
        let on_pick = crate::palette::OnPick::new(move |i, _, cx| {
            if let Some(to) = ids.get(i).copied() {
                let _ = page.update(cx, |page, cx| page.move_question(id, to, cx));
            }
        });
        cx.emit(PageEvent::Pick(
            crate::palette::Picker {
                label: text(locale, Key::CmdQuestionMove),
                choices,
            },
            on_pick,
        ));
    }

    fn move_question(&mut self, id: QuestionId, to: Owner, cx: &mut Context<Self>) {
        let project = self.q_project();
        let task = self.ws.update(cx, |ws, cx| {
            ws.write_undoable(cx, project, None, move |store| {
                let back = store.question(id)?;
                store.take_lifts();
                store.move_question(id, to, Author::Human)?;
                let moved = Undo::Question {
                    back: Box::new(back),
                    expect: Box::new(store.question(id)?),
                };
                with_lifts(store, moved)
            })
        });
        // The question leaves this page's rows (or joins them).
        let (ws, key) = (self.ws.clone(), self.questions_region());
        cx.spawn(async move |page, cx| {
            let result = task.await;
            let ok = result.is_ok();
            ws.update(cx, |ws, cx| ws.toast_lifts(gpui::Task::ready(result), cx));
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

    fn choose_q_item(
        &mut self,
        id: QuestionId,
        item: QItem,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.q.menu = None;
        match item {
            QItem::Answer => self.mark_answered(id, window, cx),
            QItem::EditAnswer => self.start_answer(id, window, cx),
            QItem::Edit => {
                if let Some(q) = self.question(id, cx) {
                    self.open_composer(&q, window, cx);
                }
            }
            QItem::SetDate => self.open_question_date(id, window, cx),
            QItem::ClearDate => self.set_question_date(id, None, cx),
            // Both move the question between the open and closed rows.
            QItem::Drop => {
                let task =
                    self.change_question(id, cx, move |s| s.drop_question(id, Author::Human));
                self.own_rows_after(self.questions_region(), task, cx);
            }
            QItem::Reopen => {
                let task =
                    self.change_question(id, cx, move |s| s.reopen_question(id, Author::Human));
                self.own_rows_after(self.questions_region(), task, cx);
            }
            QItem::Move => self.pick_question_owner(id, cx),
            QItem::Delete => self.delete_question(id, window, cx),
        }
        cx.notify();
    }

    /// `D` on a focused row: the due date picker for its answer date.
    pub(super) fn open_question_date(
        &mut self,
        id: QuestionId,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(q) = self.question(id, cx) else {
            return;
        };
        let row = self
            .q
            .row_ids
            .borrow()
            .iter()
            .position(|r| *r == id)
            .unwrap_or(0);
        let today = due::today(cx);
        let picker = cx.new(|cx| DuePicker::new(today, q.expected_on, window, cx));
        let sub = cx.subscribe_in(
            &picker,
            window,
            |page, _, event: &DuePickerEvent, window, cx| {
                let DuePickerEvent::Done(outcome) = *event;
                let Some(d) = page.q.date.take() else { return };
                if let Outcome::Set(date) = outcome {
                    page.set_question_date(d.id, date, cx);
                }
                if let Some(h) = page.q.row_focus.get(d.row) {
                    window.focus(h, cx);
                }
                cx.notify();
            },
        );
        self.q.menu = None;
        self.q.date = Some(RowDate {
            id,
            row,
            picker,
            _sub: std::rc::Rc::new(sub),
        });
        cx.notify();
    }

    /// `E` on a focused row: edit it (an answered one: its answer).
    pub(super) fn edit_focused_question(
        &mut self,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> bool {
        let Some((_, id)) = self.focused_question(window) else {
            return false;
        };
        let Some(q) = self.question(id, cx) else {
            return false;
        };
        if q.is_open() {
            self.open_composer(&q, window, cx);
        } else if answer_written(&q) {
            self.start_answer(id, window, cx);
        }
        true
    }

    fn on_question_key(
        &mut self,
        id: QuestionId,
        event: &KeyDownEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let k = &event.keystroke;
        let Some(q) = self.question(id, cx) else {
            return;
        };
        if let Some((qid, row, hl)) = self.q.menu {
            let items = self
                .question(qid, cx)
                .map(|q| menu_items(&q))
                .unwrap_or_default();
            match k.key.as_str() {
                "up" => self.q.menu = Some((qid, row, hl.saturating_sub(1))),
                "down" => {
                    self.q.menu = Some((qid, row, (hl + 1).min(items.len().saturating_sub(1))))
                }
                "enter" | "space" => {
                    if let Some(item) = items.get(hl).copied() {
                        self.choose_q_item(qid, item, window, cx);
                    }
                }
                "escape" => self.q.menu = None,
                _ => return,
            }
            cx.stop_propagation();
            cx.notify();
            return;
        }
        let alt = k.modifiers.alt;
        let plain = !k.modifiers.modified();
        match k.key.as_str() {
            "enter" if plain => {
                if q.is_open() {
                    self.open_composer(&q, window, cx);
                } else if answer_written(&q) {
                    self.start_answer(id, window, cx);
                }
            }
            "up" if alt && q.is_open() => self.reorder_question(id, false, window, cx),
            "down" if alt && q.is_open() => self.reorder_question(id, true, window, cx),
            "up" | "down" if plain => {
                let rows = self.q.row_ids.borrow().clone();
                let at = rows.iter().position(|r| *r == id).unwrap_or(0);
                let to = if k.key == "up" {
                    at.checked_sub(1)
                } else {
                    (at + 1 < rows.len()).then_some(at + 1)
                };
                match to.and_then(|i| self.q.row_focus.get(i)) {
                    Some(h) => window.focus(h, cx),
                    // Past the first row, the section's header; past the
                    // last, the page's next block.
                    None if k.key == "up" => self.focus_block(record::Block::Questions, window, cx),
                    None => {
                        let next = record::step_block(
                            &self.block_order,
                            Some(record::Block::Questions),
                            false,
                        );
                        if let Some(next) = next {
                            self.focus_block(next, window, cx);
                        }
                    }
                }
            }
            "f10" if k.modifiers.shift => {
                let row = self
                    .q
                    .row_ids
                    .borrow()
                    .iter()
                    .position(|r| *r == id)
                    .unwrap_or(0);
                self.q.menu = Some((id, row, 0));
            }
            "menu" => {
                let row = self
                    .q
                    .row_ids
                    .borrow()
                    .iter()
                    .position(|r| *r == id)
                    .unwrap_or(0);
                self.q.menu = Some((id, row, 0));
            }
            "escape" => self.focus_block(record::Block::Questions, window, cx),
            _ => return,
        }
        cx.stop_propagation();
        cx.notify();
    }

    // ---- dragging (components-questions.md 5: Alt+Up / Alt+Down, drag) ----

    /// The gap a drop would land in now; `None` outside the section.
    fn q_drop_gap(&self) -> Option<usize> {
        let drag = self.q.drag?;
        let section = self.q.section_bounds.get()?;
        if !section.contains(&gpui::point(px(drag.x), px(drag.y))) {
            return None;
        }
        Some(qm::drop_gap(&self.q.open_bounds.borrow(), drag.y))
    }

    fn q_pointer_moved(&mut self, e: &gpui::MouseMoveEvent, cx: &mut Context<Self>) {
        let (x, y) = (zoom::eff(e.position.x), zoom::eff(e.position.y));
        if let Some((id, from, px0, py0)) = self.q.press {
            if e.pressed_button != Some(gpui::MouseButton::Left) {
                self.q.press = None;
                return;
            }
            if (x - px0).hypot(y - py0) < 4. {
                return;
            }
            self.q.press = None;
            self.q.menu = None;
            self.q.drag = Some(QDrag { id, from, x, y });
        }
        if let Some(d) = self.q.drag.as_mut() {
            d.x = x;
            d.y = y;
            cx.notify();
        }
    }

    /// The release: one write, one undo step, no toast; outside the
    /// section or on the row's own place nothing changes.
    fn q_pointer_released(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.q.press = None;
        let gap = self.q_drop_gap();
        let Some(drag) = self.q.drag.take() else {
            return;
        };
        cx.notify();
        let Some(to) = gap.and_then(|g| qm::gap_target(drag.from, g)) else {
            return;
        };
        let (id, from) = (drag.id, drag.from);
        let project = self.q_project();
        self.ws.update(cx, |ws, cx| {
            ws.undoable(cx, project, None, move |store| {
                store.reorder_question(id, to, Author::Human)?;
                Ok((
                    Undo::QuestionOrder {
                        id,
                        back: from,
                        expect: to,
                    },
                    (),
                ))
            });
        });
        if let Some(h) = self.q.row_focus.get(to) {
            window.focus(h, cx);
        }
    }

    /// `Esc` during a drag: nothing changes. Whether one was on.
    pub(super) fn cancel_q_drag(&mut self, cx: &mut Context<Self>) -> bool {
        self.q.press = None;
        let was = self.q.drag.take().is_some();
        if was {
            cx.notify();
        }
        was
    }

    /// While a press or a drag is on, the pointer is followed everywhere.
    fn q_pointer_listener(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        if self.q.press.is_none() && self.q.drag.is_none() {
            return None;
        }
        let dragging = self.q.drag.is_some();
        let landing = self.q_drop_gap().is_some();
        let weak = cx.entity().downgrade();
        Some(
            gpui::canvas(
                |_, _, _| (),
                move |_, _, window, _| {
                    if dragging {
                        window.set_window_cursor_style(if landing {
                            gpui::CursorStyle::ClosedHand
                        } else {
                            gpui::CursorStyle::OperationNotAllowed
                        });
                    }
                    let moved = weak.clone();
                    window.on_mouse_event(move |e: &gpui::MouseMoveEvent, phase, _, cx| {
                        if phase == gpui::DispatchPhase::Capture {
                            let _ = moved.update(cx, |page, cx| page.q_pointer_moved(e, cx));
                        }
                    });
                    let released = weak.clone();
                    window.on_mouse_event(move |e: &gpui::MouseUpEvent, phase, window, cx| {
                        if phase == gpui::DispatchPhase::Capture
                            && e.button == gpui::MouseButton::Left
                        {
                            let _ =
                                released.update(cx, |page, cx| page.q_pointer_released(window, cx));
                        }
                    });
                },
            )
            .absolute()
            .size_0()
            .into_any_element(),
        )
    }

    /// The insertion line in a gap: 2 `accent`, `radius.xs` ends, taking
    /// no height.
    fn q_line(t: &Tokens) -> AnyElement {
        div()
            .relative()
            .h(px(0.))
            .child(
                div()
                    .absolute()
                    .top(px(-1.))
                    .left(px(-8.))
                    .right(px(-8.))
                    .h(px(2.))
                    .rounded(px(RADIUS_XS))
                    .bg(t.accent),
            )
            .into_any_element()
    }

    /// `Enter` on the section's header: the first row (none: nothing; a
    /// question is asked by Claude Code or filed from a note).
    pub(super) fn enter_questions(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let first = !self.q.row_ids.borrow().is_empty();
        if let Some(h) = self.q.row_focus.first().filter(|_| first) {
            window.focus(h, cx);
        }
    }

    /// The palette's question commands: the focused row's state.
    pub fn question_context(&self, window: &Window) -> Option<crate::commands::FocusedQuestion> {
        let (_, id) = self.focused_question(window)?;
        let data = self.data.as_ref()?;
        let s = &data.questions.section;
        let q = s.open.iter().chain(s.closed.iter()).find(|q| q.id == id)?;
        Some(crate::commands::FocusedQuestion {
            open: q.is_open(),
            dated: q.expected_on.is_some(),
        })
    }

    /// A palette command on the focused question.
    pub fn run_question(
        &mut self,
        command: crate::commands::QuestionCommand,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        use crate::commands::QuestionCommand as C;
        let Some((_, id)) = self.focused_question(window) else {
            return;
        };
        let open = self.question(id, cx).is_some_and(|q| q.is_open());
        if !open && matches!(command, C::Answer | C::Date) {
            return;
        }
        let item = match command {
            C::Answer => QItem::Answer,
            C::Edit => {
                self.edit_focused_question(window, cx);
                return;
            }
            C::Date => QItem::SetDate,
            C::ClearDate => QItem::ClearDate,
            C::Drop => QItem::Drop,
            C::Reopen => QItem::Reopen,
            C::Move => QItem::Move,
            C::Delete => QItem::Delete,
        };
        self.choose_q_item(id, item, window, cx);
    }

    /// The palette's Report to commands: `None` on a project page.
    pub fn report_context(&self) -> Option<(bool, bool)> {
        self.report_record()?;
        let data = self.data.as_ref()?;
        Some((data.report.to.is_some(), data.report.at.is_some()))
    }

    // ---- Report to ----

    /// `R`, the add chip, "Set Report to...": the popover with the picker.
    pub fn open_report_to(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if matches!(self.owner, Owner::Project(_)) {
            return;
        }
        let Some(data) = &self.data else { return };
        let place = data.place;
        let value = data
            .report
            .to
            .as_ref()
            .filter(|c| !c.in_trash)
            .map(|c| Value::Contact(c.id, c.name.clone()))
            .unwrap_or_default();
        let ws = self.ws.clone();
        let picker = cx.new(|cx| ContactPicker::new(ws, place, value, Mode::Popover, window, cx));
        picker.update(cx, |p, cx| p.focus(window, cx));
        let sub = cx.subscribe_in(
            &picker,
            window,
            |page, _, event: &PickerEvent, window, cx| match event {
                PickerEvent::Taken(value, _) => {
                    let value = value.clone();
                    let name = value.name().to_owned();
                    page.close_report(window, cx);
                    let Some(task) = page.write_report(value, cx) else {
                        return;
                    };
                    // A contact that moved out of sight meanwhile: the
                    // popover opens again with the inline error.
                    cx.spawn_in(window, async move |page, cx| {
                        if let Err(WriteError::OutOfScope) = task.await {
                            let _ = page.update_in(cx, |page, window, cx| {
                                page.open_report_to(window, cx);
                                let place = page.q_place();
                                if let (Some((picker, _)), Some(place)) = (&page.q.report, place) {
                                    picker.update(cx, |p, cx| p.refuse(&name, place, window, cx));
                                }
                            });
                        }
                    })
                    .detach();
                }
                PickerEvent::Cancel => page.close_report(window, cx),
                _ => {}
            },
        );
        self.q.report = Some((picker, std::rc::Rc::new(sub)));
        self.q.report_menu = None;
        if self.q.report_focus.is_none() {
            self.q.report_focus = Some(cx.focus_handle());
        }
        cx.notify();
    }

    fn close_report(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.q.report = None;
        match &self.q.report_focus {
            Some(h) => window.focus(h, cx),
            None => window.focus(&self.focus, cx),
        }
        cx.notify();
    }

    fn report_record(&self) -> Option<Record> {
        match self.owner {
            Owner::Topic(t) => Some(Record::Topic(t)),
            Owner::Epic(e) => Some(Record::Epic(e)),
            Owner::Project(_) => None,
        }
    }

    /// Set, change or clear the person: one undo step; a new contact is
    /// created in the same step.
    pub fn set_report(&mut self, value: Value, cx: &mut Context<Self>) {
        if let Some(task) = self.write_report(value, cx) {
            task.detach();
        }
    }

    /// [`Self::set_report`], with the write to wait for (`None`: nothing
    /// to write).
    fn write_report(
        &mut self,
        value: Value,
        cx: &mut Context<Self>,
    ) -> Option<Task<Result<(), WriteError>>> {
        let record = self.report_record()?;
        let place = self.q_place()?;
        let current = self
            .data
            .as_ref()
            .and_then(|d| d.report.to.as_ref())
            .map(|c| c.id);
        write_report_to(&self.ws, record, place, current, value, cx)
    }

    /// "Mark reported" / "Mark not reported".
    pub fn set_reported(&mut self, reported: bool, cx: &mut Context<Self>) {
        let Some(record) = self.report_record() else {
            return;
        };
        let project = self.q_project();
        if let Some(data) = self.data.as_mut() {
            if data.report.to.is_none() {
                return;
            }
            data.report.at = reported.then(acta_core::time::now_ms);
        }
        cx.notify();
        self.ws.update(cx, |ws, cx| {
            ws.undoable(cx, project, None, move |store| {
                let back: ReportState = report_state(store, record)?;
                put_report(store, record, (back.0, reported))?;
                Ok((
                    Undo::ReportTo {
                        record,
                        back,
                        expect: report_state(store, record)?,
                    },
                    (),
                ))
            });
        });
    }

    /// Whether the page's record has a person and is reported.
    pub fn report_target(&self) -> Option<bool> {
        let data = self.data.as_ref()?;
        self.report_record()?;
        data.report.to.as_ref().map(|_| data.report.at.is_some())
    }

    fn choose_r_item(&mut self, item: RItem, window: &mut Window, cx: &mut Context<Self>) {
        self.q.report_menu = None;
        match item {
            RItem::Change => self.open_report_to(window, cx),
            RItem::Mark => {
                let reported = self.report_target() == Some(true);
                self.set_reported(!reported, cx);
            }
            RItem::Go => {
                if let Some(c) = self.data.as_ref().and_then(|d| d.report.to.clone()) {
                    cx.emit(PageEvent::Open(Route::Contact(c.id)));
                }
            }
            RItem::Clear => self.set_report(Value::None, cx),
        }
        cx.notify();
    }

    #[cfg(debug_assertions)]
    /// Debug builds' captures (`ACTA_DEV_OVERLAY=q-*`, `report-popover`).
    pub fn dev_questions(
        &mut self,
        which: &str,
        query: &str,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let first = self
            .data
            .as_ref()
            .and_then(|d| d.questions.section.open.first().map(|q| q.id));
        self.q
            .reveal_section
            .set(which.starts_with("q-") && which != "q-composer");
        let first_q = first.and_then(|id| self.question(id, cx));
        match which {
            // The editor of the first open question (`E`).
            "q-composer" => {
                if let Some(q) = &first_q {
                    self.open_composer(q, window, cx);
                }
                if let Some(c) = &self.q.composer
                    && !query.is_empty()
                {
                    c.picker.update(cx, |p, cx| {
                        p.focus(window, cx);
                        p.dev_type(query, window, cx)
                    });
                }
            }
            // Mark answered on the first open question: quick capture
            // with its chip.
            "q-answer" | "q-answer-save" => {
                if let Some(id) = first {
                    self.mark_answered(id, window, cx);
                }
            }
            "q-closed" => {
                if !self.closed_unfolded(cx) {
                    self.toggle_closed(cx);
                }
            }
            "q-menu" => {
                if let Some(id) = first {
                    self.q.menu = Some((id, 0, 0));
                }
            }
            // The first open question held over the lower half of the
            // second, as if the pointer were there.
            "q-drag" => {
                let bounds = self.q.open_bounds.borrow().clone();
                if let (Some(id), Some((top, bottom))) = (first, bounds.get(1).copied()) {
                    let x = self
                        .q
                        .section_bounds
                        .get()
                        .map_or(200., |b| zoom::eff(b.left()) + 100.);
                    self.q.drag = Some(QDrag {
                        id,
                        from: 0,
                        x,
                        y: bottom - (bottom - top) / 4.,
                    });
                }
            }
            // The composer after the store refused its contact.
            "q-refused" => {
                if let Some(q) = &first_q {
                    self.open_composer(q, window, cx);
                }
                let place = self.q_place();
                if let (Some(c), Some(place)) = (&self.q.composer, place) {
                    c.picker
                        .update(cx, |p, cx| p.refuse("Marie Dubois", place, window, cx));
                }
            }
            // The keyboard on the page's second block (the folder row, or
            // the current state).
            "blocks" => {
                if let Some(second) = self.block_order.get(1).copied() {
                    self.focus_block(second, window, cx);
                }
            }
            "report-popover" => {
                self.open_report_to(window, cx);
                if !query.is_empty()
                    && let Some((picker, _)) = &self.q.report
                {
                    picker.update(cx, |p, cx| p.dev_type(query, window, cx));
                }
            }
            _ => {}
        }
        cx.notify();
    }

    // ---- rendering ----

    /// The Report to row (only while a person is set).
    pub(super) fn render_report(
        &self,
        data: &Loaded,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        let c = data.report.to.clone()?;
        let reported = data.report.at;
        let closed = match &data.topic {
            Some(topic) => match topic.status {
                Status::Done => Some(true),
                Status::Dropped => None,
                _ => Some(false),
            },
            None => {
                let (done, total) = data.progress();
                Some(total > 0 && done == total)
            }
        };
        let run = match (reported, closed) {
            (Some(at), _) => Some((
                tr(
                    locale,
                    Key::ReportDone,
                    &[("date", Arg::Text(&when::date(locale, at)))],
                ),
                t.text_tertiary,
            )),
            (None, Some(true)) => Some((text(locale, Key::ReportPending), t.text_secondary)),
            _ => None,
        };
        let id = c.id;
        let name = question_view::name_link("report-name", &c.name, c.in_trash, locale, t).when(
            !c.in_trash,
            |this| {
                this.on_click(
                    cx.listener(move |_, _, _, cx| cx.emit(PageEvent::Open(Route::Contact(id)))),
                )
            },
        );
        let (glyph, tip) = if reported.is_some() {
            (Icon::RotateCw, Key::ReportUnmark)
        } else {
            (Icon::Check, Key::ReportMark)
        };
        let mark = ui::ghost_icon_button("report-mark", glyph, 24., false, false, true, t)
            .tooltip(ui::tip(text(locale, tip)))
            .on_click(cx.listener(move |page, _, _, cx| {
                page.set_reported(reported.is_none(), cx);
            }));
        let focus = self.q.report_focus.clone();
        let menu = self
            .q
            .report_menu
            .map(|hl| self.render_report_menu(hl, reported.is_some(), &c.name, locale, t, cx));
        let popover = self.q.report.as_ref().and_then(|(picker, _)| {
            self.q.report_anchor.below_at(
                self.render_report_popover(picker, locale, t, cx),
                crate::menu::Align::Start,
                2,
            )
        });
        let mut row = div()
            .id("prop-report")
            .group("prop-report")
            .relative()
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .h(px(28.))
            .child(type_scale::UI.el().child(name))
            .children(run.map(|(words, color)| type_scale::UI.el().text_color(color).child(words)))
            .child(
                div()
                    .invisible()
                    .group_hover("prop-report", |s| s.visible())
                    .child(mark),
            )
            .child(self.q.report_anchor.measure())
            .on_key_down(cx.listener(|page, event: &KeyDownEvent, window, cx| {
                let k = &event.keystroke;
                if let Some(hl) = page.q.report_menu {
                    let items = page.report_items();
                    match k.key.as_str() {
                        "up" => page.q.report_menu = Some(hl.saturating_sub(1)),
                        "down" => page.q.report_menu = Some((hl + 1).min(items.len() - 1)),
                        "enter" | "space" => page.choose_r_item(items[hl], window, cx),
                        "escape" => page.q.report_menu = None,
                        _ => return,
                    }
                    cx.stop_propagation();
                    cx.notify();
                    return;
                }
                match k.key.as_str() {
                    "delete" if !k.modifiers.modified() => page.set_report(Value::None, cx),
                    "enter" if !k.modifiers.modified() => page.open_report_to(window, cx),
                    "f10" if k.modifiers.shift => page.q.report_menu = Some(0),
                    "menu" => page.q.report_menu = Some(0),
                    _ => return,
                }
                cx.stop_propagation();
                cx.notify();
            }))
            .on_mouse_down(
                gpui::MouseButton::Right,
                cx.listener(|page, _, _, cx| {
                    page.q.report_menu = Some(0);
                    cx.notify();
                }),
            )
            .children(menu)
            .children(popover);
        if let Some(h) = &focus {
            row = row.track_focus(h);
        }
        Some(ui::focusable(row, t, false).into_any_element())
    }

    fn report_items(&self) -> Vec<RItem> {
        vec![RItem::Change, RItem::Mark, RItem::Go, RItem::Clear]
    }

    fn render_report_menu(
        &self,
        hl: usize,
        reported: bool,
        name: &str,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let items = self.report_items();
        let mut panel = crate::menu::panel("report-menu", t).on_mouse_down_out(cx.listener(
            |page, _, _, cx| {
                page.q.report_menu = None;
                cx.notify();
            },
        ));
        for (i, item) in items.iter().enumerate() {
            let label = match item {
                RItem::Change => text(locale, Key::CmdReportSet),
                RItem::Mark if reported => text(locale, Key::ReportUnmark),
                RItem::Mark => text(locale, Key::ReportMark),
                RItem::Go => tr(locale, Key::ContactGo, &[("name", Arg::Text(name))]),
                RItem::Clear => text(locale, Key::CommonClear),
            };
            let hint = matches!(item, RItem::Change)
                .then(|| ui::row_hint(Command::ReportSet, "RecordPage", t, cx))
                .flatten();
            let item = *item;
            panel = panel.child(
                crate::menu::item(("report-item", i), None, label, hint, i == hl, t).on_click(
                    cx.listener(move |page, _, window, cx| page.choose_r_item(item, window, cx)),
                ),
            );
        }
        self.q
            .report_anchor
            .below_at(panel, crate::menu::Align::Start, 2)
            .unwrap_or_else(|| div().into_any_element())
    }

    fn render_report_popover(
        &self,
        picker: &Entity<ContactPicker>,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let set = self.data.as_ref().is_some_and(|d| d.report.to.is_some());
        let clear = set.then(|| {
            report_clear(locale, t).on_click(cx.listener(|page, _, window, cx| {
                page.close_report(window, cx);
                page.set_report(Value::None, cx);
            }))
        });
        report_popover(picker, clear, t)
            .on_mouse_down_out(cx.listener(|page, _, window, cx| page.close_report(window, cx)))
            .into_any_element()
    }

    /// The "Report to" add chip (beside "Due date").
    pub(super) fn render_report_chip(
        &self,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let hover = t.fill_hover;
        let popover = self.q.report.as_ref().and_then(|(picker, _)| {
            self.q.report_anchor.below_at(
                self.render_report_popover(picker, locale, t, cx),
                crate::menu::Align::Start,
                2,
            )
        });
        let mut chip = ui::focusable(type_scale::SMALL.el().id("prop-add-report"), t, false)
            .relative()
            .flex()
            .flex_row()
            .items_center()
            .gap(px(4.))
            .h(px(24.))
            .px(px(8.))
            .rounded(px(RADIUS_SM))
            .text_color(t.text_tertiary)
            .hover(move |s| s.bg(hover))
            .on_click(cx.listener(|page, _, window, cx| page.open_report_to(window, cx)))
            .child(icon(Icon::Plus, 14., t.text_tertiary))
            .child(text(locale, Key::PropAddReportTo))
            .child(self.q.report_anchor.measure());
        if let Some(h) = &self.q.report_focus {
            chip = chip.track_focus(h);
        }
        div().child(chip).children(popover).into_any_element()
    }

    pub(super) fn report_chip_wanted(&self, window: &Window) -> bool {
        self.q.report.is_some()
            || self
                .q
                .report_focus
                .as_ref()
                .is_some_and(|h| h.is_focused(window))
    }

    /// The Questions section (components-questions.md 5).
    pub(super) fn render_questions(
        &mut self,
        data: &Loaded,
        locale: Locale,
        t: &Tokens,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> super::Part {
        let today = due::today(cx);
        let s: &Section = &data.questions.section;
        self.q
            .seen_unread
            .extend(data.questions.unread.iter().copied());
        let toggle = self.fold_toggle(
            crate::fold::Section::Questions,
            Key::SectionQuestions,
            (s.open_total > 0).then(|| number(locale, s.open_total as u64)),
            locale,
            t,
            cx,
        );
        // Folded: the header alone (components-records.md 5, Section fold).
        if self.folded(crate::fold::Section::Questions, cx) {
            return super::Part::new(Some(toggle.into_any_element()), None, 32., 0.);
        }
        // The header is the section's stop among the page's blocks: `Enter`
        // goes inside, to the first row (interaction.md 6.1).
        let header = div()
            .id("q-header")
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .h(px(28.))
            .px(px(8.))
            .mx(px(-8.))
            .rounded(px(RADIUS_SM))
            .child(toggle);
        let header = self.block_el(record::Block::Questions, header, t);
        let reveal = std::rc::Rc::clone(&self.q.reveal_section);
        let scroll = self.reveal_scroll();
        let section_bounds = std::rc::Rc::clone(&self.q.section_bounds);
        // In a region the header row is pinned above the rows' scroll.
        let above = if self.in_region() { 0. } else { 28. };
        let pointer = self.q_pointer_listener(cx);
        // The rows under the header: what drags land in, and what a reveal
        // brings into view with the header row above it.
        let mut section = div()
            .id("questions")
            .relative()
            .flex()
            .flex_col()
            .children(pointer)
            .child(ui::measure(move |bounds, window| {
                section_bounds.set(Some(bounds));
                if reveal.replace(false) {
                    let mut with_header = bounds;
                    with_header.origin.y -= px(above);
                    ui::scroll_into_view(&scroll, with_header, ui::Reveal::Top);
                    window.refresh();
                }
            }));
        let unfolded = self.closed_unfolded(cx);
        let mut drawn: Vec<Question> = s.open.clone();
        if unfolded {
            drawn.extend(s.closed.iter().cloned());
        }
        while self.q.row_focus.len() < drawn.len() {
            self.q.row_focus.push(cx.focus_handle());
        }
        *self.q.row_ids.borrow_mut() = drawn.iter().map(|q| q.id).collect();
        if s.is_empty() && self.q.composer.is_none() {
            section = section.child(
                type_scale::UI
                    .el()
                    .mt(px(4.))
                    .text_color(t.text_tertiary)
                    .child(text(locale, Key::QuestionsEmpty)),
            );
        }
        let editing = self.q.composer.as_ref().map(|c| c.editing);
        // Dragging: where the line goes, and each open row's place.
        let gap = self.q_drop_gap().filter(|g| {
            self.q
                .drag
                .is_some_and(|d| qm::gap_target(d.from, *g).is_some())
        });
        let dragged = self.q.drag.map(|d| d.id);
        {
            let mut b = self.q.open_bounds.borrow_mut();
            b.resize(s.open.len(), (0., 0.));
        }
        for (i, q) in s.open.iter().enumerate() {
            if editing == Some(q.id) {
                section = section.child(self.render_composer(locale, t, window, cx));
                continue;
            }
            if gap == Some(i) {
                section = section.child(Self::q_line(t));
            }
            let bounds = std::rc::Rc::clone(&self.q.open_bounds);
            let id = q.id;
            section = section.child(
                div()
                    .relative()
                    .when(dragged == Some(id), |this| this.opacity(0.6))
                    // A press that moves 4 starts a drag (open rows only).
                    .on_mouse_down(
                        gpui::MouseButton::Left,
                        cx.listener(move |page, e: &gpui::MouseDownEvent, _, cx| {
                            page.q.press =
                                Some((id, i, zoom::eff(e.position.x), zoom::eff(e.position.y)));
                            cx.notify();
                        }),
                    )
                    .child(self.render_q_row(q, i, locale, t, today, cx))
                    .child(ui::measure(move |b, _| {
                        if let Some(slot) = bounds.borrow_mut().get_mut(i) {
                            *slot = (zoom::eff(b.top()), zoom::eff(b.bottom()));
                        }
                    })),
            );
        }
        if gap.is_some_and(|g| g >= s.open.len()) {
            section = section.child(Self::q_line(t));
        }
        if let Some(n) = s.more() {
            let scope = self.owner;
            section = section.child(
                div().ml(px(-12.)).child(
                    ui::button(
                        "q-show-all",
                        tr(locale, Key::CommonShowAllN, &[("n", Arg::Count(n as u64))]),
                        Variant::Ghost,
                        false,
                        t,
                    )
                    .on_click(cx.listener(move |_, _, _, cx| {
                        cx.emit(PageEvent::Open(Route::Questions(scope)))
                    })),
                ),
            );
        }
        if !s.closed.is_empty() {
            let (hover, pressed) = (t.fill_hover, t.fill_pressed);
            section = section.child(
                ui::focusable(div().id("q-closed"), t, false)
                    .flex()
                    .flex_row()
                    .items_center()
                    .gap(px(8.))
                    .h(px(28.))
                    .px(px(8.))
                    .mx(px(-8.))
                    .rounded(px(RADIUS_SM))
                    .hover(move |st| st.bg(hover))
                    .active(move |s| s.bg(pressed))
                    .on_click(cx.listener(|page, _, _, cx| page.toggle_closed(cx)))
                    .child(icon(
                        if unfolded {
                            Icon::ChevronDown
                        } else {
                            Icon::ChevronRight
                        },
                        14.,
                        t.text_tertiary,
                    ))
                    .child(type_scale::SMALL.el().text_color(t.text_tertiary).child(tr(
                        locale,
                        Key::QuestionsClosed,
                        &[("n", Arg::Count(s.closed.len() as u64))],
                    ))),
            );
            if unfolded {
                let base = s.open.len();
                for (i, q) in s.closed.iter().enumerate() {
                    section = section.child(self.render_q_row(q, base + i, locale, t, today, cx));
                }
            }
        }
        if data.questions.rollup.open > 0 {
            section = section.child(self.render_rollup(data, locale, t, cx));
        }
        super::Part::new(
            Some(header.into_any_element()),
            Some(section.into_any_element()),
            32.,
            0.,
        )
    }

    fn render_rollup(
        &self,
        data: &Loaded,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let r = data.questions.rollup;
        let epic = matches!(self.owner, Owner::Epic(_));
        let key = match (epic, r.overdue > 0) {
            (true, false) => Key::QuestionsMoreEpic,
            (true, true) => Key::QuestionsMoreEpicOverdue,
            (false, false) => Key::QuestionsMoreProject,
            (false, true) => Key::QuestionsMoreProjectOverdue,
        };
        let late = number(locale, r.overdue as u64);
        let line = tr(
            locale,
            key,
            &[("n", Arg::Count(r.open as u64)), ("late", Arg::Text(&late))],
        );
        let scope = self.owner;
        let (hover, pressed) = (t.fill_hover, t.fill_pressed);
        ui::focusable(div().id("q-rollup"), t, false)
            .flex()
            .flex_row()
            .items_center()
            .h(px(28.))
            .px(px(8.))
            .mx(px(-8.))
            .rounded(px(RADIUS_SM))
            .hover(move |st| st.bg(hover))
            .active(move |s| s.bg(pressed))
            .on_click(
                cx.listener(move |_, _, _, cx| cx.emit(PageEvent::Open(Route::Questions(scope)))),
            )
            .gap(px(4.))
            .when(r.overdue > 0, |this| {
                this.child(icon(Icon::ClockAlert, 14., t.warning))
            })
            .child(type_scale::UI.el().text_color(t.text_secondary).child(line))
            .into_any_element()
    }

    fn render_q_row(
        &self,
        q: &Question,
        index: usize,
        locale: Locale,
        t: &Tokens,
        today: Date,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let id = q.id;
        let look = RowLook {
            index,
            unread: self.q.seen_unread.contains(&id),
            owner: None,
            show_asked: true,
            columns: false,
            today,
        };
        let answer_btn = q.is_open().then(|| {
            ui::ghost_icon_button(
                format!("q-answer-{index}"),
                Icon::Check,
                24.,
                false,
                false,
                true,
                t,
            )
            .tooltip(ui::tip_keys(
                text(locale, Key::QuestionMarkAnswered),
                vec!["A"],
            ))
            .on_click(cx.listener(move |page, _, window, cx| page.start_answer(id, window, cx)))
        });
        let more = ui::ghost_icon_button(
            format!("q-more-{index}"),
            Icon::Ellipsis,
            24.,
            false,
            false,
            true,
            t,
        )
        .tooltip(ui::more_tip(cx))
        .on_click(cx.listener(move |page, _, _, cx| {
            page.q.menu = Some((id, index, 0));
            cx.notify();
        }));
        let actions = div()
            .flex()
            .flex_row()
            .gap(px(4.))
            .children(answer_btn)
            .child(div().relative().child(more))
            .into_any_element();
        let logged = q.decision_entry;
        let mut row = question_view::row(
            q,
            &look,
            Some(actions),
            {
                let page = cx.entity().downgrade();
                move |c, _, cx| {
                    let _ = page.update(cx, |_, cx| cx.emit(PageEvent::Open(Route::Contact(c))));
                }
            },
            // The decision entry is on this page's own timeline: it is
            // focused and brought into view.
            {
                let page = cx.entity().downgrade();
                move |_, window, cx| {
                    if let Some(entry) = logged {
                        let _ = page.update(cx, |page, cx| page.focus_entry(entry, window, cx));
                    }
                }
            },
            locale,
            t,
        )
        .relative()
        // The row's menu and its answer date picker hang from the row (the
        // hover buttons are hidden while it has only the keyboard); only
        // the row whose layer is open measures, so rows never take turns.
        .when(
            self.q.menu.is_some_and(|(m, _, _)| m == id)
                || self.q.date.as_ref().is_some_and(|d| d.id == id),
            |this| this.child(self.q.menu_anchor.measure_keyed(index as u64)),
        )
        .when(
            (self.q.menu.is_none() || self.fades.is_leaving(7))
                && (self.q.date.is_none() || self.fades.is_leaving(8)),
            |this| this.key_context(place::QUESTION),
        )
        .on_key_down(cx.listener(move |page, event: &KeyDownEvent, window, cx| {
            page.on_question_key(id, event, window, cx)
        }))
        .on_mouse_down(
            gpui::MouseButton::Right,
            cx.listener(move |page, _, _, cx| {
                page.q.menu = Some((id, index, 0));
                cx.notify();
            }),
        );
        if let Some(h) = self.q.row_focus.get(index) {
            row = row.track_focus(h);
        }
        let menu = self
            .q
            .menu
            .filter(|(m, _, _)| *m == id)
            .map(|(_, _, hl)| self.render_q_menu(q, index, hl, locale, t, cx));
        let date = self.q.date.as_ref().filter(|d| d.id == id).and_then(|d| {
            self.q.menu_anchor.below_keyed(
                index as u64,
                d.picker.clone(),
                crate::menu::Align::End,
                2,
            )
        });
        let answer = self
            .q
            .answer
            .as_ref()
            .filter(|a| a.id == id)
            .map(|a| self.render_answer(a, locale, t, cx));
        div()
            .flex()
            .flex_col()
            .child(row)
            .children(answer)
            .children(menu)
            .children(date)
            .into_any_element()
    }

    fn render_q_menu(
        &self,
        q: &Question,
        index: usize,
        hl: usize,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        use crate::commands::QuestionCommand as C;
        let id = q.id;
        let mut panel =
            crate::menu::panel("q-menu", t).on_mouse_down_out(cx.listener(|page, _, _, cx| {
                page.q.menu = None;
                cx.notify();
            }));
        for (i, item) in menu_items(q).into_iter().enumerate() {
            let (label, key) = match item {
                QItem::Answer => (text(locale, Key::QuestionMarkAnswered), Some(C::Answer)),
                QItem::Edit => (text(locale, Key::CommonEdit), Some(C::Edit)),
                QItem::SetDate => (text(locale, Key::QuestionSetDate), Some(C::Date)),
                QItem::ClearDate => (text(locale, Key::QuestionClearDate), None),
                QItem::Drop => (text(locale, Key::QuestionDrop), None),
                QItem::Move => (text(locale, Key::QuestionMove), Some(C::Move)),
                QItem::Reopen => (text(locale, Key::QuestionReopen), None),
                QItem::EditAnswer => (text(locale, Key::QuestionEditAnswer), Some(C::Edit)),
                QItem::Delete => (text(locale, Key::CommonDelete), Some(C::Delete)),
            };
            if item == QItem::Delete {
                panel = panel.child(crate::menu::separator(t));
            }
            panel = panel.child(
                crate::menu::item(
                    ("q-item", i),
                    None,
                    label,
                    key.and_then(|c| ui::row_hint(Command::Question(c), place::QUESTION, t, cx)),
                    i == hl,
                    t,
                )
                .on_click(
                    cx.listener(move |page, _, window, cx| {
                        page.choose_q_item(id, item, window, cx)
                    }),
                ),
            );
        }
        self.q
            .menu_anchor
            .below_keyed(index as u64, panel, crate::menu::Align::End, 2)
            .unwrap_or_else(|| div().into_any_element())
    }

    fn render_answer(
        &self,
        a: &AnswerEdit,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        div()
            .pl(px(24.))
            .mt(px(8.))
            .flex()
            .flex_col()
            .gap(px(8.))
            .child(editor_box(&a.editor, locale, t, cx))
            .child(
                div()
                    .flex()
                    .flex_row()
                    .items_center()
                    .gap(px(8.))
                    .child(div().flex_1())
                    .child(
                        ui::button(
                            "q-answer-cancel",
                            text(locale, Key::CommonCancel),
                            Variant::Ghost,
                            false,
                            t,
                        )
                        .on_click(
                            cx.listener(|page, _, window, cx| page.cancel_answer(window, cx)),
                        ),
                    )
                    .child(
                        ui::button(
                            "q-answer-save",
                            text(locale, Key::CommonSave),
                            Variant::Primary,
                            false,
                            t,
                        )
                        .on_click(cx.listener(|page, _, window, cx| page.save_answer(window, cx))),
                    ),
            )
            .into_any_element()
    }

    fn render_composer(
        &self,
        locale: Locale,
        t: &Tokens,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let Some(c) = &self.q.composer else {
            return div().into_any_element();
        };
        let value = c.text.read(cx).value().to_string();
        let counter = qm::counter(&value).map(|n| {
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
        let narrow = ui::column_width() < 400.;
        let date_label = match c.date {
            Some(d) => due::date(locale, d),
            None => text(locale, Key::DueNone),
        };
        let date_focused = c.date_focus.is_focused(window);
        let date_button = ui::ghost_value("q-date", t)
            .relative()
            .ml(px(0.))
            .track_focus(&c.date_focus)
            .when(c.date.is_none(), |this| this.text_color(t.text_tertiary))
            .when(date_focused, |this| this.shadow(ui::ring_shadow(t, false)))
            .on_click(cx.listener(|page, _, window, cx| page.open_composer_date(window, cx)))
            .on_key_down(cx.listener(|page, event: &KeyDownEvent, window, cx| {
                let k = &event.keystroke;
                match k.key.as_str() {
                    "enter" | "space" if !k.modifiers.modified() => {
                        page.open_composer_date(window, cx)
                    }
                    "enter" if k.modifiers.control || k.modifiers.platform => {
                        page.save_composer(window, cx)
                    }
                    "escape" => page.close_composer(window, cx),
                    "tab" if k.modifiers.shift => {
                        if let Some(c) = &page.q.composer {
                            c.picker.update(cx, |p, cx| p.focus(window, cx));
                        }
                    }
                    "tab" => {
                        if let Some(c) = &page.q.composer {
                            c.text.update(cx, |s, cx| s.focus(window, cx));
                        }
                    }
                    _ => return,
                }
                cx.stop_propagation();
            }))
            .child(date_label)
            .child(c.date_anchor.measure());
        let date_picker = c.date_picker.as_ref().and_then(|p| {
            c.date_anchor
                .below_at(p.clone(), crate::menu::Align::Start, 2)
        });
        let asked = div()
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .child(
                type_scale::SMALL
                    .el()
                    .flex_shrink_0()
                    .text_color(t.text_tertiary)
                    .child(text(locale, Key::QuestionFieldAsked)),
            )
            .child(
                div()
                    .when(narrow, |d| d.flex_1())
                    .when(!narrow, |d| d.w(px(240.)))
                    .child(c.picker.clone()),
            );
        let by = div()
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .child(
                type_scale::SMALL
                    .el()
                    .flex_shrink_0()
                    .text_color(t.text_tertiary)
                    .child(text(locale, Key::QuestionFieldBy)),
            )
            .child(div().relative().child(date_button).children(date_picker));
        let reveal = std::rc::Rc::clone(&self.q.reveal);
        let scroll = self.reveal_scroll();
        let picker_focus = c.picker.focus_handle(cx);
        div()
            .id("q-composer")
            .relative()
            .flex()
            .flex_row()
            .items_start()
            .gap(px(8.))
            .px(px(8.))
            .py(px(6.))
            .mx(px(-8.))
            .capture_action(cx.listener(|_, action: &Enter, _, cx| {
                // A question is one paragraph: Shift+Enter does nothing.
                if action.shift && !action.secondary {
                    cx.stop_propagation();
                }
            }))
            .capture_action(cx.listener(
                move |page, _: &acta_ui::component::input::Escape, window, cx| {
                    if !picker_focus.contains_focused(window, cx) {
                        page.close_composer(window, cx);
                        cx.stop_propagation();
                    }
                },
            ))
            .capture_action(cx.listener(
                |page, _: &acta_ui::component::input::IndentInline, window, cx| {
                    if let Some(c) = &page.q.composer
                        && c.text.read(cx).focus_handle(cx).is_focused(window)
                    {
                        c.picker.update(cx, |p, cx| p.focus(window, cx));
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
                    .child(question_view::glyph(QuestionStatus::Open, t)),
            )
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .flex()
                    .flex_col()
                    .gap(px(8.))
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
                                        c.text.read(cx).focus_handle(cx),
                                        RADIUS_SM,
                                        false,
                                        t,
                                    ))
                                    // Dictation: the microphone in the
                                    // field's trailing slot, compact
                                    // (components-voice.md 5).
                                    .flex()
                                    .flex_row()
                                    .items_start()
                                    .child(
                                        type_scale::UI.el().flex_1().min_w_0().child(
                                            Textarea::new(&c.text)
                                                .appearance(false)
                                                .text_size(px(type_scale::UI.size()))
                                                .line_height(px(type_scale::UI.line())),
                                        ),
                                    )
                                    .children(
                                        crate::voice::ui::mic_for(&c.text, cx)
                                            .map(|m| div().py(px(2.)).mr(px(-6.)).child(m)),
                                    ),
                            )
                            .children(counter),
                    )
                    .children(crate::voice::ui::line_for(&c.text, cx))
                    .child(
                        div()
                            .flex()
                            .flex_row()
                            .flex_wrap()
                            .items_center()
                            .gap_x(px(16.))
                            .gap_y(px(8.))
                            .child(asked)
                            .child(by),
                    ),
            )
            .child(ui::measure(move |bounds, window| {
                if reveal.replace(false) {
                    ui::scroll_into_view(&scroll, bounds, ui::Reveal::Whole);
                    window.refresh();
                }
            }))
            .into_any_element()
    }
}

/// "Mark answered" as one undo step: the question answered, keeping an
/// answer text it already has (a reopened question's), else with none (the
/// note quick capture saves is its own write, request 26).
pub(crate) fn mark_answered(
    store: &mut acta_core::Store,
    id: QuestionId,
) -> acta_core::Result<Undo> {
    let back = store.question(id)?;
    store.answer(id, back.answer.as_deref(), false, Author::Human)?;
    Ok(Undo::Question {
        back: Box::new(back),
        expect: Box::new(store.question(id)?),
    })
}

/// Whether undoing or redoing `step` adds or removes question rows of a
/// page: a question deleted or restored (`here`: one the page shows or
/// deleted), moved to or from the page's owner (`ours`), or moved between
/// open and closed on it. A text, a date or an answer edited changes no
/// row, and neither does a question of another record.
pub(crate) fn changes_rows(
    step: &Undo,
    ours: &dyn Fn(Owner) -> bool,
    here: &dyn Fn(QuestionId) -> bool,
) -> bool {
    match step {
        Undo::Restore(Record::Question(id)) | Undo::Delete(Record::Question(id)) => here(*id),
        Undo::Question { back, expect } => {
            (back.status != expect.status || back.owner != expect.owner)
                && (ours(back.owner) || ours(expect.owner))
        }
        Undo::Many(steps) => steps.iter().any(|s| changes_rows(s, ours, here)),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use acta_core::model::Status;
    use acta_core::store::NewTopic;

    #[test]
    fn only_steps_that_add_or_remove_question_rows_are_row_acts() {
        let mut temp = crate::db::test_support::temp_store();
        let s = &mut temp.store;
        let p = s.create_project("Acta", "", Author::Human).unwrap();
        let q = s
            .ask(
                acta_core::store::NewQuestion {
                    owner: Owner::Project(p),
                    text: "Does Alexandre sign the export?".into(),
                    asked_to: None,
                    expected_on: None,
                },
                Author::Human,
            )
            .unwrap();
        let open = s.question(q).unwrap();
        let step = |back: &Question, expect: &Question| Undo::Question {
            back: Box::new(back.clone()),
            expect: Box::new(expect.clone()),
        };
        let ours = |o: Owner| o == Owner::Project(p);
        let here = |id: QuestionId| id == q;
        let elsewhere = |_: Owner| false;
        let none = |_: QuestionId| false;
        // Its text edited: the same row.
        s.edit_question(q, Some("Does Alexandre sign it?"), None, Author::Human)
            .unwrap();
        let edited = s.question(q).unwrap();
        assert!(!changes_rows(&step(&open, &edited), &ours, &here));
        // Answered (or reopened): out of (or back into) the open rows, of
        // this page only.
        let answered = mark_answered(s, q).unwrap();
        assert!(changes_rows(&answered, &ours, &here));
        assert!(!changes_rows(&answered, &elsewhere, &none));
        assert!(changes_rows(
            &Undo::Many(vec![Undo::Restore(Record::Project(p)), answered]),
            &ours,
            &here
        ));
        // Deleted and restored, here or not.
        assert!(changes_rows(
            &Undo::Restore(Record::Question(q)),
            &ours,
            &here
        ));
        assert!(changes_rows(
            &Undo::Delete(Record::Question(q)),
            &ours,
            &here
        ));
        assert!(!changes_rows(
            &Undo::Delete(Record::Question(q)),
            &ours,
            &none
        ));
        assert!(!changes_rows(
            &Undo::Restore(Record::Project(p)),
            &ours,
            &here
        ));
    }

    #[test]
    fn mark_answered_is_one_undo_step_and_the_note_is_its_own() {
        let mut temp = crate::db::test_support::temp_store();
        let s = &mut temp.store;
        let p = s.create_project("Acta", "", Author::Human).unwrap();
        let t = s
            .create_topic(
                NewTopic {
                    project: p,
                    epic: None,
                    title: "Export format".into(),
                    description: String::new(),
                    status: Status::Active,
                },
                Author::Human,
            )
            .unwrap();
        let q = s
            .ask(
                acta_core::store::NewQuestion {
                    owner: Owner::Topic(t),
                    text: "Can the export leave the EU?".into(),
                    asked_to: None,
                    expected_on: None,
                },
                Author::Claude,
            )
            .unwrap();
        let undo = mark_answered(s, q).unwrap();
        let answered = s.question(q).unwrap();
        assert_eq!(answered.status, QuestionStatus::Answered);
        assert_eq!(answered.answer, None);
        // Quick capture's note, saved with its question.
        let n = crate::inbox_page::add_note_with(
            s,
            p,
            "Alexandre: legal says yes",
            Value::None,
            Some(q),
        )
        .unwrap();
        assert!(undo.apply(s).unwrap().is_some());
        let back = s.question(q).unwrap();
        assert!(back.is_open());
        assert_eq!(back.resolved_at, None);
        // The note stays: undoing the answer is not undoing what was heard.
        let note = s.note(n).unwrap();
        assert!(note.is_open());
        assert_eq!(note.answers, Some(q));
        // A question answered meanwhile by Claude Code is left as it is.
        let undo = mark_answered(s, q).unwrap();
        s.answer(q, Some("Yes"), false, Author::Claude).unwrap();
        assert!(undo.apply(s).unwrap().is_none());
        assert_eq!(s.question(q).unwrap().answer.as_deref(), Some("Yes"));
        // Reopened, then marked answered again: the text written stays.
        s.reopen_question(q, Author::Human).unwrap();
        let undo = mark_answered(s, q).unwrap();
        let again = s.question(q).unwrap();
        assert_eq!(
            (again.status, again.answer.as_deref()),
            (QuestionStatus::Answered, Some("Yes"))
        );
        assert!(undo.apply(s).unwrap().is_some());
        assert!(s.question(q).unwrap().is_open());
    }
}
