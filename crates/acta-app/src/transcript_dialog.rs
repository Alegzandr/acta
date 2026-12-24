//! The "Add a transcript" dialog (docs/design/components-transcripts.md 5;
//! ADR 0016, 2): paste (`Mod+V`), drop a file on it, or "Choose a
//! file..."; the text is read off the UI thread and previewed, then a
//! title, the meeting's day and its people (the speakers found offered
//! first, matched to contacts by name). The human's only: Add writes it
//! to the topic or epic, one undo step, and the transcript page opens.
//! Its fields are kept as a draft of the topic or epic until Add or
//! Cancel; the text never is.

use std::path::PathBuf;

use acta_core::date::Date;
use acta_core::model::{ContactId, Owner, Place, Record, TranscriptId};
use acta_core::store::{ContactSummary, NewTranscript};
use acta_core::transcript::{self, Parsed};
use acta_ui::component::input::{Input, InputEvent, InputState};
use gpui::prelude::FluentBuilder as _;
use gpui::{
    AnyElement, App, AppContext, ClipboardEntry, Context, Entity, EventEmitter, ExternalPaths,
    FocusHandle, Focusable, InteractiveElement, IntoElement, KeyDownEvent, ParentElement,
    PathPromptOptions, Render, StatefulInteractiveElement, Styled, Subscription, Task, Window, div,
};

use crate::contact_picker::{ContactPicker, Mode, PickerEvent, Value};
use crate::due::Outcome;
use crate::due_picker::{DuePicker, DuePickerEvent};
use crate::i18n::{Arg, Key, text, tr};
use crate::icons::{Icon, icon};
use crate::menu::{Align, AnchorBounds};
use crate::resume::{DraftField, draft_key};
use crate::settings;
use crate::theme::{RADIUS_MD, RADIUS_SM, RADIUS_XL, Tokens};
use crate::transcripts_model::{self as model, Refusal};
use crate::type_scale;
use crate::ui::{self, Variant};
use crate::workspace::{Undo, Workspace};
use crate::zoom::px;

pub enum TranscriptDialogEvent {
    Close,
    /// Added: its page opens.
    Added(TranscriptId),
}

/// What the zone holds.
struct Read {
    parsed: Parsed,
    /// The file's name; `None` when pasted.
    file: Option<String>,
}

/// The dialog's fields as kept (interaction.md, Drafts): what the human
/// typed or chose, and the title a file gave.
#[derive(Clone, Debug, Default, PartialEq, serde::Serialize, serde::Deserialize)]
struct Draft {
    title: String,
    /// The day chosen: `None` while it is today's by default, empty when
    /// the human chose none.
    date: Option<String>,
    people: Vec<(Option<ContactId>, String)>,
}

pub struct TranscriptDialog {
    ws: Entity<Workspace>,
    owner: Owner,
    place: Place,
    focus: FocusHandle,
    read: Option<Read>,
    error: Option<Refusal>,
    title: Entity<InputState>,
    /// The human typed a title: a new text does not replace it.
    title_typed: bool,
    setting_title: bool,
    /// The title is a file's name, which a draft keeps as if typed.
    title_from_file: bool,
    date: Option<Date>,
    /// The human chose the day, or that there is none.
    date_chosen: bool,
    date_picker: Option<Entity<DuePicker>>,
    date_anchor: AnchorBounds,
    date_focus: FocusHandle,
    /// The people chosen: a contact, or `None` for a new contact the
    /// picker's "New contact" named, created when Add writes.
    people: Vec<(Option<ContactId>, String)>,
    /// The people the speakers proposed: "Replace" takes them back.
    offered: Vec<ContactId>,
    picker: Entity<ContactPicker>,
    visible: Vec<ContactSummary>,
    adding: bool,
    _parse: Task<()>,
    _load: Task<()>,
    _date_sub: Option<Subscription>,
    _subs: Vec<Subscription>,
}

impl EventEmitter<TranscriptDialogEvent> for TranscriptDialog {}

impl Focusable for TranscriptDialog {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

impl TranscriptDialog {
    pub fn new(
        ws: Entity<Workspace>,
        owner: Owner,
        place: Place,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let title = cx.new(|cx| InputState::new(window, cx));
        let picker = cx.new(|cx| {
            ContactPicker::new(ws.clone(), place, Value::None, Mode::Popover, window, cx)
        });
        let subs = vec![
            cx.subscribe_in(
                &title,
                window,
                |d: &mut Self, input, event: &InputEvent, window, cx| match event {
                    InputEvent::Change => {
                        if !d.setting_title {
                            d.title_typed = true;
                        }
                        let v = input.read(cx).value().to_string();
                        let max = acta_core::store::TRANSCRIPT_TITLE_MAX;
                        if v.chars().count() > max {
                            let cut: String = v.chars().take(max).collect();
                            input.update(cx, |s, cx| s.set_value(cut, window, cx));
                        }
                        d.keep_draft(cx);
                        cx.notify();
                    }
                    InputEvent::PressEnter {
                        secondary: true, ..
                    } => d.add(cx),
                    _ => {}
                },
            ),
            cx.subscribe_in(
                &picker,
                window,
                |d: &mut Self, picker, event: &PickerEvent, window, cx| match event {
                    PickerEvent::Taken(Value::Contact(id, name), _) => {
                        d.take_person(Some(*id), name.clone());
                        d.keep_draft(cx);
                        picker.update(cx, |p, cx| p.set_value(Value::None, window, cx));
                        cx.notify();
                    }
                    PickerEvent::Taken(Value::New(name), _) => {
                        // Chosen by the human: created when Add writes, in
                        // the same undo step; a speaker never is.
                        d.take_person(None, name.clone());
                        d.keep_draft(cx);
                        picker.update(cx, |p, cx| p.set_value(Value::None, window, cx));
                        cx.notify();
                    }
                    PickerEvent::Submit => d.add(cx),
                    PickerEvent::Cancel => d.close(cx),
                    _ => {}
                },
            ),
        ];
        let writer = cx.entity_id().as_u64();
        let key = draft_key(owner, DraftField::Transcript);
        crate::drafts::claim(&key, writer);
        cx.on_release(move |d, _| {
            crate::drafts::release(&draft_key(d.owner, DraftField::Transcript), writer)
        })
        .detach();
        let task = ws.read(cx).db.run(cx, move |store| {
            Ok((store.contacts_visible(place)?, store.local_value(&key)?))
        });
        let load = cx.spawn_in(window, async move |d, cx| {
            if let Ok((visible, kept)) = task.await {
                let _ = d.update_in(cx, |d, window, cx| {
                    d.visible = visible;
                    if let Some(draft) = kept.and_then(|raw| serde_json::from_str(&raw).ok()) {
                        d.restore(draft, window, cx);
                    }
                    // The text was read before the contacts: offer now.
                    if let Some(read) = d.read.as_ref()
                    {
                        let parsed = read.parsed.clone();
                        d.offer_speakers(&parsed);
                    }
                    cx.notify();
                });
            }
        });
        let focus = cx.focus_handle();
        window.focus(&focus, cx);
        Self {
            ws,
            owner,
            place,
            focus,
            read: None,
            error: None,
            title,
            title_typed: false,
            setting_title: false,
            title_from_file: false,
            date: Some(crate::due::today(cx)),
            date_chosen: false,
            date_picker: None,
            date_anchor: AnchorBounds::default(),
            date_focus: cx.focus_handle(),
            people: Vec::new(),
            offered: Vec::new(),
            picker,
            visible: Vec::new(),
            adding: false,
            _parse: Task::ready(()),
            _load: load,
            _date_sub: None,
            _subs: subs,
        }
    }

    /// What the human typed or chose, for the draft; `None` when that is
    /// nothing.
    fn draft(&self, cx: &App) -> Option<Draft> {
        let title = if self.title_typed || self.title_from_file {
            self.title.read(cx).value().to_string()
        } else {
            String::new()
        };
        let draft = Draft {
            title,
            date: self
                .date_chosen
                .then(|| self.date.map(|d| d.to_string()).unwrap_or_default()),
            people: self
                .people
                .iter()
                .filter(|(id, _)| !id.is_some_and(|id| self.offered.contains(&id)))
                .cloned()
                .collect(),
        };
        (draft != Draft::default()).then_some(draft)
    }

    /// The fields changed: kept as the owner's draft.
    fn keep_draft(&self, cx: &mut Context<Self>) {
        let value = self
            .draft(cx)
            .and_then(|draft| serde_json::to_string(&draft).ok());
        let db = self.ws.read(cx).db.clone();
        let key = draft_key(self.owner, DraftField::Transcript);
        crate::drafts::changed(&db, key, cx.entity_id().as_u64(), value, cx);
    }

    fn drop_draft(&self, cx: &mut Context<Self>) {
        let db = self.ws.read(cx).db.clone();
        let key = draft_key(self.owner, DraftField::Transcript);
        crate::drafts::discard(&db, key, cx.entity_id().as_u64(), cx);
    }

    /// The fields as they were left; what was typed since the dialog
    /// opened stays.
    fn restore(&mut self, draft: Draft, window: &mut Window, cx: &mut Context<Self>) {
        crate::drafts::reopened(
            &draft_key(self.owner, DraftField::Transcript),
            cx.entity_id().as_u64(),
        );
        if !self.title_typed && !draft.title.is_empty() {
            self.title_typed = true;
            self.title
                .update(cx, |s, cx| s.set_value(draft.title, window, cx));
        }
        if !self.date_chosen
            && let Some(day) = draft.date
        {
            self.date_chosen = true;
            self.date = Date::parse_iso(&day);
        }
        for (id, name) in draft.people {
            // Deleted, or out of sight from here since.
            if id.is_none_or(|id| self.visible.iter().any(|c| c.contact.id == id)) {
                self.take_person(id, name);
            }
        }
    }

    /// Cancel, `Esc`: the draft goes too.
    fn close(&mut self, cx: &mut Context<Self>) {
        self.drop_draft(cx);
        cx.emit(TranscriptDialogEvent::Close);
    }

    fn take_person(&mut self, id: Option<ContactId>, name: String) {
        let known = match id {
            Some(id) => self.people.iter().any(|(p, _)| *p == Some(id)),
            None => self.people.iter().any(|(p, n)| p.is_none() && *n == name),
        };
        if !known && self.people.len() < acta_core::store::TRANSCRIPT_PEOPLE_MAX {
            self.people.push((id, name));
        }
    }

    /// Pasted text: parsed off the UI thread.
    pub fn paste_text(&mut self, text: String, window: &mut Window, cx: &mut Context<Self>) {
        let task = cx
            .background_executor()
            .spawn(async move { transcript::parse_pasted(&text).map_err(Refusal::Parse) });
        self.parsing(task, None, window, cx);
    }

    /// A dropped or chosen file: read and parsed off the UI thread.
    pub fn take_file(&mut self, path: PathBuf, window: &mut Window, cx: &mut Context<Self>) {
        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        let task = cx
            .background_executor()
            .spawn(async move { model::read_file(&path) });
        self.parsing(task, Some(name), window, cx);
    }

    fn parsing(
        &mut self,
        task: Task<Result<Parsed, Refusal>>,
        file: Option<String>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self._parse = cx.spawn_in(window, async move |d, cx| {
            let result = task.await;
            let _ = d.update_in(cx, |d, window, cx| {
                match result {
                    // The text already there is kept for a retry.
                    Err(err) => d.error = Some(err),
                    Ok(parsed) => {
                        d.error = None;
                        // A new text: the people the last one proposed go.
                        let offered = std::mem::take(&mut d.offered);
                        d.people
                            .retain(|(p, _)| !p.is_some_and(|p| offered.contains(&p)));
                        d.offer_speakers(&parsed);
                        if !d.title_typed {
                            let locale = settings::locale(cx);
                            let day = d.date.unwrap_or_else(|| crate::due::today(cx));
                            let title = model::default_title(locale, file.as_deref(), day);
                            d.setting_title = true;
                            d.title.update(cx, |s, cx| s.set_value(title, window, cx));
                            d.setting_title = false;
                            d.title_from_file = file.is_some();
                            d.keep_draft(cx);
                        }
                        d.read = Some(Read { parsed, file });
                    }
                }
                cx.notify();
            });
        });
    }

    /// The speakers matched to contacts are proposed as people.
    fn offer_speakers(&mut self, parsed: &Parsed) {
        for (_, found) in model::match_speakers(&parsed.speakers, &self.visible) {
            if let Some((id, name)) = found
                && !self.people.iter().any(|(p, _)| *p == Some(id))
            {
                self.take_person(Some(id), name);
                self.offered.push(id);
            }
        }
    }

    fn choose_file(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let chosen = cx.prompt_for_paths(PathPromptOptions {
            files: true,
            directories: false,
            multiple: false,
            prompt: None,
        });
        cx.spawn_in(window, async move |d, cx| {
            if let Ok(Ok(Some(paths))) = chosen.await
                && let Some(path) = paths.into_iter().next()
            {
                let _ = d.update_in(cx, |d, window, cx| d.take_file(path, window, cx));
            }
        })
        .detach();
    }

    fn paste(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(item) = cx.read_from_clipboard() else {
            return;
        };
        let mut file = None;
        let mut text = String::new();
        for entry in item.entries() {
            match entry {
                ClipboardEntry::ExternalPaths(p) if file.is_none() => {
                    file = p.paths().first().cloned()
                }
                ClipboardEntry::String(s) => text.push_str(s.text()),
                _ => {}
            }
        }
        match file {
            Some(path) => self.take_file(path, window, cx),
            None if !text.trim().is_empty() => self.paste_text(text, window, cx),
            None => {}
        }
    }

    fn ready(&self, cx: &App) -> bool {
        !self.adding && model::can_add(self.read.is_some(), &self.title.read(cx).value())
    }

    fn add(&mut self, cx: &mut Context<Self>) {
        if !self.ready(cx) {
            return;
        }
        let Some(read) = &self.read else { return };
        self.adding = true;
        let mut new = NewTranscript {
            owner: self.owner,
            title: self.title.read(cx).value().trim().to_owned(),
            met_on: self.date,
            participants: Vec::new(),
            source: read.file.clone().unwrap_or_default(),
            text: read.parsed.text.clone(),
        };
        let people = self.people.clone();
        let project = Some(self.place.project);
        let level = crate::contacts_model::default_level(self.place.project);
        let task = self.ws.update(cx, |ws, cx| {
            ws.write_undoable(cx, project, None, move |store| {
                let me = acta_core::model::Author::Human;
                // "New contact" people first, then the transcript naming
                // them; the undo takes the transcript, then them, back.
                let mut made = Vec::new();
                for (id, name) in people {
                    let id = match id {
                        Some(id) => id,
                        None => {
                            let id = store.create_contact(&name, level, me)?;
                            made.push(id);
                            id
                        }
                    };
                    new.participants.push(id);
                }
                let id = store.add_transcript(new, me)?;
                let mut steps = vec![Undo::Delete(Record::Transcript(id))];
                steps.extend(made.into_iter().map(|c| Undo::Delete(Record::Contact(c))));
                let undo = if steps.len() == 1 {
                    steps.remove(0)
                } else {
                    Undo::Many(steps)
                };
                Ok((undo, id))
            })
        });
        cx.spawn(async move |d, cx| {
            let result = task.await;
            let _ = d.update(cx, |d, cx| match result {
                Ok(id) => {
                    d.drop_draft(cx);
                    cx.emit(TranscriptDialogEvent::Added(id))
                }
                Err(_) => {
                    d.adding = false;
                    cx.notify();
                }
            });
        })
        .detach();
    }

    fn open_date_picker(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let today = crate::due::today(cx);
        let picker = cx.new(|cx| DuePicker::new(today, self.date, window, cx));
        let sub = cx.subscribe_in(
            &picker,
            window,
            |d, _, event: &DuePickerEvent, window, cx| {
                let DuePickerEvent::Done(outcome) = *event;
                d.date_picker = None;
                if let Outcome::Set(day) = outcome {
                    d.date = day;
                    d.date_chosen = true;
                    d.keep_draft(cx);
                }
                window.focus(&d.date_focus, cx);
                cx.notify();
            },
        );
        self._date_sub = Some(sub);
        self.date_picker = Some(picker);
        cx.notify();
    }

    #[cfg(debug_assertions)]
    /// Debug builds' captures: a sample Teams-shaped transcript pasted.
    pub fn dev_paste(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.paste_text(crate::dev_seed::SAMPLE_TRANSCRIPT.to_owned(), window, cx);
    }

    // ---- rendering ----

    fn render_zone(&self, t: &Tokens, cx: &mut Context<Self>) -> AnyElement {
        let locale = settings::locale(cx);
        let zone = div()
            .id("transcript-zone")
            .w_full()
            .rounded(px(RADIUS_MD))
            .bg(t.bg_sunken)
            .border(px(1.))
            .border_dashed()
            .border_color(t.border_default)
            .drag_over::<ExternalPaths>({
                let hover = t.accent_subtle;
                move |s, _, _, _| s.bg(hover)
            })
            .on_drop(cx.listener(|d, paths: &ExternalPaths, window, cx| {
                if let Some(path) = paths.paths().first().cloned() {
                    d.take_file(path, window, cx);
                }
            }));
        let Some(read) = &self.read else {
            return zone
                .h(px(160.))
                .flex()
                .flex_col()
                .items_center()
                .justify_center()
                .gap(px(12.))
                .child(
                    type_scale::UI
                        .el()
                        .text_color(t.text_secondary)
                        .child(text(locale, Key::TranscriptDropHint)),
                )
                .child(
                    ui::button(
                        "transcript-choose",
                        text(locale, Key::TranscriptChooseFile),
                        Variant::Secondary,
                        false,
                        t,
                    )
                    .on_click(cx.listener(|d, _, window, cx| d.choose_file(window, cx))),
                )
                .into_any_element();
        };
        let preview: Vec<String> = read
            .parsed
            .text
            .lines()
            .take(model::PREVIEW_LINES)
            .map(str::to_owned)
            .collect();
        zone.p(px(12.))
            .flex()
            .flex_col()
            .gap(px(4.))
            .children(read.file.clone().map(|name| {
                type_scale::UI_STRONG
                    .el()
                    .truncate()
                    .text_color(t.text_primary)
                    .child(name)
            }))
            .child(
                type_scale::CODE
                    .el()
                    .text_color(t.text_secondary)
                    .overflow_hidden()
                    .children(preview.into_iter().map(|l| div().truncate().child(l))),
            )
            .child(
                div()
                    .flex()
                    .flex_row()
                    .items_center()
                    .child(
                        type_scale::SMALL
                            .el()
                            .flex_1()
                            .text_color(t.text_tertiary)
                            .font_features(type_scale::tabular())
                            .child(tr(
                                locale,
                                Key::TranscriptLines,
                                &[("n", Arg::Count(read.parsed.lines as u64))],
                            )),
                    )
                    .child(
                        ui::button(
                            "transcript-replace",
                            text(locale, Key::TranscriptReplace),
                            Variant::Ghost,
                            false,
                            t,
                        )
                        .on_click(cx.listener(|d, _, window, cx| d.choose_file(window, cx))),
                    ),
            )
            .into_any_element()
    }

    fn render_fields(&self, t: &Tokens, cx: &mut Context<Self>) -> AnyElement {
        let locale = settings::locale(cx);
        let label = |key: Key| {
            type_scale::UI
                .el()
                .mt(px(12.))
                .mb(px(4.))
                .text_color(t.text_secondary)
                .child(text(locale, key))
        };
        let title = div()
            .h(px(28.))
            .px(px(8.))
            .flex()
            .items_center()
            .rounded(px(RADIUS_SM))
            .bg(t.bg_raised)
            .border(px(1.))
            .border_color(t.border_default)
            .relative()
            .child(ui::typing_ring(
                self.title.read(cx).focus_handle(cx),
                RADIUS_SM,
                false,
                t,
            ))
            .child(
                div().flex_1().child(
                    Input::new(&self.title)
                        .appearance(false)
                        .px(px(0.))
                        .text_size(px(type_scale::UI.size())),
                ),
            );
        let day = match self.date {
            Some(day) => div()
                .text_color(t.text_primary)
                .child(crate::due::date(locale, day)),
            None => div()
                .text_color(t.text_tertiary)
                .child(text(locale, Key::CommonNone)),
        };
        let date = ui::ghost_value("transcript-dialog-date", t)
            .ml(px(0.))
            .track_focus(&self.date_focus)
            .on_click(cx.listener(|d, _, window, cx| d.open_date_picker(window, cx)))
            .on_key_down(cx.listener(|d, event: &KeyDownEvent, window, cx| {
                if matches!(event.keystroke.key.as_str(), "enter" | "space")
                    && !event.keystroke.modifiers.modified()
                {
                    d.open_date_picker(window, cx);
                    cx.stop_propagation();
                }
            }))
            .child(day)
            .child(self.date_anchor.measure());
        // Above the dialog's own layer.
        let picker = self
            .date_picker
            .as_ref()
            .and_then(|p| self.date_anchor.below_at(p.clone(), Align::Start, 12));
        // The speakers found, matched or "Not a contact yet".
        let matched = self
            .read
            .as_ref()
            .map(|r| model::match_speakers(&r.parsed.speakers, &self.visible))
            .unwrap_or_default();
        let found = (!matched.is_empty()).then(|| {
            // "In the transcript:" then each name as a chip.
            let lead = tr(
                locale,
                Key::TranscriptSpeakersFound,
                &[("names", Arg::Text(""))],
            );
            let mut line = div()
                .flex()
                .flex_row()
                .flex_wrap()
                .items_center()
                .gap(px(4.))
                .child(
                    type_scale::SMALL
                        .el()
                        .text_color(t.text_tertiary)
                        .child(lead.trim_end().to_owned()),
                );
            for (i, (speaker, contact)) in matched.iter().enumerate() {
                // "Alexandre Martin, Marie Dubois": a comma after each but
                // the last.
                let comma = if i + 1 < matched.len() { "," } else { "" };
                match contact {
                    // Taken: already a chip under People, named here
                    // plainly; taken off: a chip that names them again.
                    Some((id, name)) if self.people.iter().any(|(p, _)| *p == Some(*id)) => {
                        line = line.child(
                            type_scale::SMALL
                                .el()
                                .h(px(24.))
                                .flex()
                                .items_center()
                                .text_color(t.text_secondary)
                                .child(format!("{name}{comma}")),
                        );
                    }
                    Some((id, name)) => {
                        let (id, name2) = (*id, name.clone());
                        let hover = t.fill_selected;
                        line = line.child(
                            type_scale::SMALL
                                .el()
                                .id(("transcript-speaker", i))
                                .h(px(24.))
                                .px(px(8.))
                                .flex()
                                .items_center()
                                .rounded(px(RADIUS_SM))
                                .bg(t.fill_hover)
                                .hover(move |s| s.bg(hover))
                                .text_color(t.text_primary)
                                .cursor_pointer()
                                .on_click(cx.listener(move |d, _, _, cx| {
                                    d.take_person(Some(id), name2.clone());
                                    d.keep_draft(cx);
                                    cx.notify();
                                }))
                                .child(format!("{name}{comma}")),
                        );
                    }
                    None => {
                        line = line.child(
                            type_scale::SMALL
                                .el()
                                .id(("transcript-speaker", i))
                                .h(px(24.))
                                .flex()
                                .items_center()
                                .text_color(t.text_disabled)
                                .tooltip(ui::tip(text(locale, Key::TranscriptNotAContact)))
                                .child(format!(
                                    "{speaker} \u{b7} {}{comma}",
                                    text(locale, Key::TranscriptNotAContact)
                                )),
                        );
                    }
                }
            }
            line
        });
        let mut chips = div()
            .flex()
            .flex_row()
            .flex_wrap()
            .items_center()
            .gap(px(4.));
        for (i, (id, name)) in self.people.iter().enumerate() {
            let (id, name2) = (*id, name.clone());
            chips = chips.child(crate::transcript_page::person_chip(
                ("transcript-dialog-person", i),
                name,
                false,
                t,
                |_, _, _| {},
                Some(cx.listener(move |d, _, _, cx| {
                    d.people
                        .retain(|(p, n)| !(*p == id && (id.is_some() || *n == name2)));
                    d.keep_draft(cx);
                    cx.notify();
                })),
            ));
        }
        div()
            .flex()
            .flex_col()
            .child(label(Key::TranscriptTitle))
            .child(title)
            .child(label(Key::TranscriptDate))
            .child(div().child(date).children(picker))
            .child(label(Key::TranscriptPeople))
            .children(found.map(|f| div().mb(px(4.)).child(f)))
            .when(!self.people.is_empty(), |d| {
                d.child(div().mb(px(4.)).child(chips))
            })
            .child(self.picker.clone())
            .into_any_element()
    }
}

impl Render for TranscriptDialog {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let t = cx.global::<Tokens>().clone();
        let locale = settings::locale(cx);
        let ready = self.ready(cx);
        let refusal = self.error.as_ref().map(|err| {
            type_scale::SMALL
                .el()
                .mt(px(8.))
                .flex()
                .flex_row()
                .gap(px(4.))
                .text_color(t.danger)
                .child(icon(Icon::TriangleAlert, 14., t.danger))
                .child(div().flex_1().min_w_0().child(model::refusal(locale, err)))
        });
        let mut buttons = vec![
            ui::button(
                "transcript-cancel",
                text(locale, Key::CommonCancel),
                Variant::Secondary,
                false,
                &t,
            )
            .on_click(cx.listener(|d, _, _, cx| d.close(cx)))
            .into_any_element(),
            ui::button(
                "transcript-add",
                text(locale, Key::TranscriptAddButton),
                Variant::Primary,
                !ready,
                &t,
            )
            .when(ready, |b| b.on_click(cx.listener(|d, _, _, cx| d.add(cx))))
            .into_any_element(),
        ];
        // The confirming action is last, first on Windows (platform order).
        if cfg!(windows) {
            buttons.reverse();
        }
        div()
            .id("transcript-dialog-scrim")
            .absolute()
            .inset_0()
            .flex()
            .items_center()
            .justify_center()
            .bg(t.scrim)
            .occlude()
            .child(
                div()
                    .id("transcript-dialog")
                    .track_focus(&self.focus)
                    .key_context("Dialog")
                    .on_action(cx.listener(|d, _: &crate::dialogs::CancelDialog, _, cx| {
                        if d.date_picker.is_none() {
                            d.close(cx)
                        }
                    }))
                    .on_key_down(cx.listener(|d, event: &KeyDownEvent, window, cx| {
                        let k = &event.keystroke;
                        let secondary = k.modifiers.secondary(cx);
                        let in_field = d.title.read(cx).focus_handle(cx).is_focused(window)
                            || d.picker.focus_handle(cx).is_focused(window);
                        if k.key == "v" && secondary && !in_field {
                            d.paste(window, cx);
                            cx.stop_propagation();
                        } else if k.key == "enter" && secondary {
                            d.add(cx);
                            cx.stop_propagation();
                        }
                    }))
                    .w(px(520.))
                    .max_h(gpui::relative(0.9))
                    .overflow_y_scroll()
                    .flex()
                    .flex_col()
                    .p(px(24.))
                    .bg(t.bg_overlay)
                    .border(px(1.))
                    .border_color(t.border_default)
                    .rounded(px(RADIUS_XL))
                    .shadow(vec![t.shadow_overlay()])
                    .child(
                        type_scale::HEADING
                            .el()
                            .text_color(t.text_primary)
                            .child(text(locale, Key::TranscriptAdd)),
                    )
                    .child(div().mt(px(16.)).child(self.render_zone(&t, cx)))
                    .children(refusal)
                    .child(self.render_fields(&t, cx))
                    .child(
                        div()
                            .mt(px(24.))
                            .flex()
                            .flex_row()
                            .justify_end()
                            .gap(px(8.))
                            .children(buttons),
                    ),
            )
    }
}
