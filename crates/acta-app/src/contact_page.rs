//! The contact page (docs/design/components-contacts.md 5; screens.md
//! 8.23): the name, the details as properties shown only when set, the
//! duplicate notice, how to address them, and what is open with them over
//! the contact's scope: the questions asked of them and what is to be
//! reported to them. Keyed by the contact's id, so it comes back after a
//! restart.

use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

use crate::command_keys::place;
use crate::commands::{Command, ContactCommand};
use crate::zoom::px;
use acta_core::model::{
    Contact, ContactId, ContactLevel, Note, Owner, ProjectId, Question, Record, Status,
    TopicSummary, Transcript,
};
use acta_core::store::{ContactPatch, ContactSummary, QuestionFilter};
use acta_ui::component::input::{Input, InputEvent, InputState, Textarea, TextareaState};
use gpui::prelude::FluentBuilder as _;
use gpui::{
    AnyElement, App, AppContext, Context, Entity, EventEmitter, FocusHandle, Focusable,
    InteractiveElement, IntoElement, KeyDownEvent, ParentElement, Render,
    StatefulInteractiveElement, Styled, Subscription, Task, Window, div,
};

use crate::contacts_model as cm;
use crate::contacts_page;
use crate::due;
use crate::fold;
use crate::i18n::{Arg, Key, Locale, number, text, tr};
use crate::icons::{Icon, icon};
use crate::menu::{Align, AnchorBounds};
use crate::page_state::{self, Body, PageLoad};
use crate::question_view::{self, RowLook};
use crate::questions_page::{owner_label, owner_route};
use crate::record_page::PageEvent;
use crate::route::Route;
use crate::settings;
use crate::theme::{RADIUS_SM, Tokens};
use crate::type_scale;
use crate::ui::fitted::{Column, FitState, Item, REGION_SIDE, Region, Shape};
use crate::ui::page_grid::GridPage;
use crate::ui::{self, Variant};
use crate::when;
use crate::workspace::{Undo, Workspace, put_report, report_state};

/// One thing to report: a topic, an epic or a note.
#[derive(Clone, Debug)]
enum ReportItem {
    Topic(TopicSummary),
    Epic(acta_core::model::EpicSummary),
    Note(Note),
}

impl ReportItem {
    fn record(&self) -> Record {
        match self {
            Self::Topic(t) => Record::Topic(t.id),
            Self::Epic(e) => Record::Epic(e.id),
            Self::Note(n) => Record::Note(n.id),
        }
    }
}

#[derive(Clone, Debug, Default)]
struct Loaded {
    contact: Option<Contact>,
    all: Vec<ContactSummary>,
    distinct: Vec<(ContactId, ContactId)>,
    asked: Vec<Question>,
    names: HashMap<Owner, String>,
    /// Not yet reported, then reported.
    to_report: Vec<ReportItem>,
    reported: Vec<ReportItem>,
    /// The transcripts that name them, newest meeting first.
    transcripts: Vec<Transcript>,
    /// Projects with something open with them.
    projects_used: usize,
}

/// The page's load; the contact counts as seen (its unread dot goes on the
/// Contacts page).
fn query(db: &crate::db::Db, id: ContactId, cx: &App) -> Task<acta_core::Result<Loaded>> {
    db.load(cx, move |store| {
        let loaded = load(store, id)?;
        store.mark_seen(Record::Contact(id))?;
        Ok(loaded)
    })
}

fn load(store: &acta_core::Store, id: ContactId) -> acta_core::Result<Loaded> {
    let contact = store.contact_any(id)?;
    let all = store.contacts_all()?;
    let key = acta_core::person::person_key(&contact.name);
    let mut distinct = Vec::new();
    for c in &all {
        if c.contact.id != id
            && acta_core::person::person_key(&c.contact.name) == key
            && store.is_distinct(id, c.contact.id)?
        {
            distinct.push((id, c.contact.id));
        }
    }
    let projects: Vec<ProjectId> = match contact.level.project() {
        Some(p) => vec![p],
        None => store.projects()?.into_iter().map(|p| p.id).collect(),
    };
    let mut asked = Vec::new();
    let mut names = HashMap::new();
    let mut to_report = Vec::new();
    let mut reported = Vec::new();
    let mut used = std::collections::HashSet::new();
    for p in projects {
        let tree = store.tree(p)?;
        names.insert(Owner::Project(p), tree.project.title.clone());
        for t in &tree.loose_topics {
            names.insert(Owner::Topic(t.id), t.title.clone());
        }
        for (e, topics) in &tree.epics {
            names.insert(Owner::Epic(e.id), e.title.clone());
            for t in topics {
                names.insert(Owner::Topic(t.id), t.title.clone());
            }
        }
        let qs = store.find_questions(
            p,
            &QuestionFilter {
                contact: Some(id),
                ..QuestionFilter::default()
            },
        )?;
        if qs.iter().any(Question::is_open) {
            used.insert(p);
        }
        asked.extend(qs);
        let names_it =
            |c: &Option<acta_core::model::ContactRef>| c.as_ref().is_some_and(|c| c.id == id);
        for t in tree
            .loose_topics
            .iter()
            .chain(tree.epics.iter().flat_map(|(_, ts)| ts))
            .filter(|t| names_it(&t.report_to))
        {
            if t.reported {
                reported.push(ReportItem::Topic(t.clone()));
            } else if t.status != Status::Dropped {
                used.insert(p);
                to_report.push(ReportItem::Topic(t.clone()));
            }
        }
        for (e, _) in tree.epics.iter().filter(|(e, _)| names_it(&e.report_to)) {
            if e.reported {
                reported.push(ReportItem::Epic(e.clone()));
            } else {
                used.insert(p);
                to_report.push(ReportItem::Epic(e.clone()));
            }
        }
        for n in store.report_targets(p, id)?.notes {
            used.insert(p);
            to_report.push(ReportItem::Note(n));
        }
    }
    Ok(Loaded {
        contact: Some(contact),
        all,
        distinct,
        asked,
        names,
        to_report,
        reported,
        transcripts: store.transcripts_with(id)?,
        projects_used: used.len(),
    })
}

/// A detail being edited in place.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Field {
    Name,
    JobTitle,
    Company,
}

const FIELDS: [Field; 3] = [Field::Name, Field::JobTitle, Field::Company];

/// What `c` has in `field`.
fn stored(c: &Contact, field: Field) -> &str {
    match field {
        Field::Name => &c.name,
        Field::JobTitle => c.job_title.as_deref().unwrap_or_default(),
        Field::Company => c.company.as_deref().unwrap_or_default(),
    }
}

/// Where what is typed in `field` of `id` is kept (interaction.md 6.6).
fn field_key(id: ContactId, field: Field) -> String {
    let name = match field {
        Field::Name => "name",
        Field::JobTitle => "job_title",
        Field::Company => "company",
    };
    format!("draft.{id}.{name}")
}

/// The draft of a field: what was typed, and the value it was typed over.
struct FieldDraft {
    field: Field,
    typed: String,
    base: String,
}

/// The drafts kept of `fields`; one that says what the contact has is
/// dropped.
fn field_drafts(
    store: &mut acta_core::Store,
    id: ContactId,
    fields: &[Field],
) -> acta_core::Result<Vec<FieldDraft>> {
    let contact = store.contact_any(id)?;
    let mut kept = Vec::new();
    for &field in fields {
        let key = field_key(id, field);
        let Some(raw) = store.local_value(&key)? else {
            continue;
        };
        match serde_json::from_str::<(String, String)>(&raw) {
            Ok((typed, base)) if typed.trim() != stored(&contact, field) => {
                kept.push(FieldDraft { field, typed, base })
            }
            _ => store.set_local_value(&key, None)?,
        }
    }
    Ok(kept)
}

/// The open field.
struct FieldEdit {
    field: Field,
    input: Entity<InputState>,
    /// What the contact had when the text was first typed.
    base: String,
    /// It holds its draft, and nothing was typed since it came back.
    kept: bool,
}

pub struct ContactPage {
    ws: Entity<Workspace>,
    pub id: ContactId,
    data: Loaded,
    load: PageLoad,
    gone: bool,
    /// Gone for good: no draft of it is written again.
    purged: bool,
    edit: Option<FieldEdit>,
    address: Option<Entity<TextareaState>>,
    /// The page's menu (Rename, Move to..., Merge into..., Delete).
    menu: Option<usize>,
    menu_anchor: AnchorBounds,
    /// The menus that fade out.
    fades: crate::fade::Fades,
    asked_closed: bool,
    reported_open: bool,
    props_hover: bool,
    name_error: bool,
    focus: FocusHandle,
    row_focus: Vec<FocusHandle>,
    /// What each row drawn is about, in order.
    row_keys: Vec<Record>,
    /// Fitted (layout.md 4.2.2); `acts` counts the person's own changes
    /// to the rows and sections, `wrote` that one is being saved.
    fit: Rc<RefCell<FitState>>,
    acts: u64,
    wrote: bool,
    /// Drawn as the reader of the Contacts page.
    reader: bool,
    /// The fold toggles of the sections (components-records.md 5,
    /// Section fold).
    fold_focus: std::collections::HashMap<fold::Section, FocusHandle>,
    /// Scroll and focus across launches (interaction.md 6.6), and the
    /// drafts, read once.
    keep: Option<crate::page_keep::Keep>,
    drafts_read: bool,
    seen_revision: u64,
    _load: Task<()>,
    _subs: Vec<Subscription>,
}

impl EventEmitter<PageEvent> for ContactPage {}

impl Focusable for ContactPage {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum MenuItem {
    Rename,
    Move,
    Merge,
    Delete,
}

const MENU: [MenuItem; 4] = [
    MenuItem::Rename,
    MenuItem::Move,
    MenuItem::Merge,
    MenuItem::Delete,
];

impl ContactPage {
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
        if !(self.data.contact.is_some()) {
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

    pub fn new(ws: Entity<Workspace>, id: ContactId, cx: &mut Context<Self>) -> Self {
        let writer = cx.entity_id().as_u64();
        let subs = vec![
            cx.observe(&ws, |page, ws, cx| {
                let revision = ws.read(cx).revision;
                if revision != page.seen_revision {
                    page.seen_revision = revision;
                    page.reload(cx);
                }
            }),
            // Another contact in the reader, or another page: the open
            // field is saved, as when it loses the keyboard, which it never
            // hears of once the page is gone. In the trash, or when it waits
            // for the person (`leave`), it stays a draft.
            cx.on_release(move |page, cx| {
                // The next page of the contact owns the drafts this one leaves.
                for key in page.draft_keys() {
                    crate::drafts::release(&key, writer);
                }
                let Some(edit) = page.edit.take().filter(|_| !page.gone) else {
                    return;
                };
                let value = edit.input.read(cx).value().trim().to_owned();
                let Some(patch) = page.leave(&edit, value) else {
                    return;
                };
                if let Ok(Some(patch)) = patch {
                    contacts_page::patch(&page.ws, page.id, patch, cx);
                }
                let db = page.ws.read(cx).db.clone();
                crate::drafts::discard(&db, field_key(page.id, edit.field), writer, cx);
            }),
        ];
        let mut page = Self {
            ws,
            id,
            data: Loaded::default(),
            load: PageLoad::new(),
            gone: false,
            purged: false,
            edit: None,
            address: None,
            menu: None,
            menu_anchor: AnchorBounds::default(),
            fades: Default::default(),
            asked_closed: false,
            reported_open: false,
            props_hover: false,
            name_error: false,
            focus: cx.focus_handle(),
            row_focus: Vec::new(),
            row_keys: Vec::new(),
            fit: Default::default(),
            acts: 0,
            wrote: false,
            reader: false,
            fold_focus: fold::Kind::Contact
                .sections()
                .iter()
                .map(|s| (*s, cx.focus_handle()))
                .collect(),
            keep: Some(crate::page_keep::Keep::new(
                crate::route::Route::Contact(id).key(),
                cx,
            )),
            drafts_read: false,
            seen_revision: 0,
            _load: Task::ready(()),
            _subs: subs,
        };
        page.reload(cx);
        page
    }

    fn folded(section: fold::Section, cx: &App) -> bool {
        fold::is_folded(&settings::current(cx).folds, fold::Kind::Contact, section)
    }

    /// The sections drawn now, with whether each is folded.
    fn drawn_sections(&self, cx: &App) -> Vec<(fold::Section, bool)> {
        let Some(c) = &self.data.contact else {
            return Vec::new();
        };
        let mut out = Vec::new();
        if self.address.is_some() || c.address_note.is_some() {
            out.push(fold::Section::Address);
        }
        if !self.data.asked.is_empty() {
            out.push(fold::Section::Asked);
        }
        if !self.data.to_report.is_empty() || !self.data.reported.is_empty() {
            out.push(fold::Section::Report);
        }
        if !self.data.transcripts.is_empty() {
            out.push(fold::Section::Transcripts);
        }
        out.into_iter().map(|s| (s, Self::folded(s, cx))).collect()
    }

    fn set_fold(
        &mut self,
        section: fold::Section,
        folded: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        // A section that holds the keyboard gives it to its toggle; the
        // address draft is kept and comes back on unfold (6.4).
        if folded
            && !self.focus.is_focused(window)
            && self.holds_focus(window, cx)
            && let Some(handle) = self.fold_focus.get(&section)
        {
            window.focus(handle, cx);
        }
        settings::change(cx, |p| {
            fold::set(&mut p.folds, fold::Kind::Contact, section, folded);
        });
        cx.notify();
    }

    /// "Collapse all sections" / "Expand all sections".
    pub fn set_all_folds(&mut self, folded: bool, window: &mut Window, cx: &mut Context<Self>) {
        if folded && !self.focus.is_focused(window) && self.focus.contains_focused(window, cx) {
            window.focus(&self.focus, cx);
        }
        settings::change(cx, |p| {
            if folded {
                fold::collapse_all(&mut p.folds, fold::Kind::Contact);
            } else {
                fold::expand_all(&mut p.folds, fold::Kind::Contact);
            }
        });
        cx.notify();
    }

    /// Whether "Collapse all sections" and "Expand all sections" apply.
    pub fn fold_commands(&self, cx: &App) -> (bool, bool) {
        let drawn = self.drawn_sections(cx);
        (drawn.iter().any(|(_, f)| !f), drawn.iter().any(|(_, f)| *f))
    }

    /// A section header with its fold toggle (`Enter` or `Space` toggles,
    /// `Left` folds, `Right` unfolds).
    #[allow(clippy::too_many_arguments)]
    fn fold_header(
        &self,
        section: fold::Section,
        label: Key,
        count: Option<String>,
        locale: Locale,
        window: &Window,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> gpui::Div {
        let folded = Self::folded(section, cx);
        let page = cx.entity().downgrade();
        let toggle = ui::section_fold(
            format!("contact-fold-{section:?}"),
            &self.fold_focus[&section],
            text(locale, label),
            count,
            folded,
            locale,
            t,
            window,
            move |folded, window, cx| {
                let _ = page.update(cx, |page, cx| page.set_fold(section, folded, window, cx));
            },
        );
        div().h(px(28.)).flex().items_center().child(toggle)
    }

    /// The name, for the tab.
    pub fn title(&self) -> Option<String> {
        self.data.contact.as_ref().map(|c| c.name.clone())
    }

    fn reload(&mut self, cx: &mut Context<Self>) {
        self.load.begin(cx);
        let task = query(&self.ws.read(cx).db, self.id, cx);
        self._load = cx.spawn(async move |page, cx| {
            let loaded = task.await;
            let _ = page.update(cx, |page, cx| {
                match loaded {
                    // Purged: nothing left to show.
                    Err(acta_core::Error::NotFound(_)) => {
                        page.load.answer("contact", Ok(()));
                        page.gone = true;
                        if !std::mem::replace(&mut page.purged, true) {
                            let db = page.ws.read(cx).db.clone();
                            for key in page.draft_keys() {
                                crate::drafts::clear(&db, key, cx).detach();
                            }
                        }
                    }
                    loaded => {
                        if let Some(data) = page.load.answer("contact", loaded) {
                            page.gone = data
                                .contact
                                .as_ref()
                                .is_some_and(|c| c.stamp.deleted_at.is_some());
                            page.data = data;
                            // What the person changed here is in: its rows
                            // and sections are laid out again.
                            if std::mem::take(&mut page.wrote) {
                                page.acts += 1;
                            }
                        }
                    }
                }
                cx.notify();
            });
        });
    }

    fn contact(&self) -> Option<&Contact> {
        self.data.contact.as_ref()
    }

    fn start_edit(&mut self, field: Field, window: &mut Window, cx: &mut Context<Self>) {
        let Some(c) = self.contact() else { return };
        // Already open, perhaps with its draft.
        if self.edit.as_ref().is_none_or(|e| e.field != field) {
            let value = stored(c, field).to_owned();
            self.open_field(field, value.clone(), value, window, cx);
            self.read_field_draft(field, window, cx);
        }
        if let Some(edit) = &self.edit {
            edit.input.clone().update(cx, |s, cx| s.focus(window, cx));
        }
    }

    /// The field just opened takes its draft, when it has one and nothing
    /// was typed meanwhile.
    fn read_field_draft(&mut self, field: Field, window: &mut Window, cx: &mut Context<Self>) {
        let id = self.id;
        let task = self
            .ws
            .read(cx)
            .db
            .run(cx, move |store| field_drafts(store, id, &[field]));
        cx.spawn_in(window, async move |page, cx| {
            let Some(draft) = task.await.ok().and_then(|mut d| d.pop()) else {
                return;
            };
            let _ = page.update_in(cx, |page, window, cx| {
                let Some(edit) = page.edit.as_mut().filter(|e| e.field == field) else {
                    return;
                };
                if edit.kept || edit.input.read(cx).value().as_ref() as &str != edit.base {
                    return;
                }
                edit.base = draft.base;
                edit.kept = true;
                // Not heard as typed: `set_value` emits no `Change`.
                edit.input
                    .update(cx, |s, cx| s.set_value(draft.typed, window, cx));
                crate::drafts::reopened(&field_key(page.id, field), cx.entity_id().as_u64());
                cx.notify();
            });
        })
        .detach();
    }

    /// `field` open with `value`, typed over `base`, the keyboard staying
    /// where it is.
    fn open_field(
        &mut self,
        field: Field,
        value: String,
        base: String,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let input = cx.new(|cx| InputState::new(window, cx).default_value(value));
        let sub = cx.subscribe_in(
            &input,
            window,
            move |page, input, event: &InputEvent, window, cx| match event {
                InputEvent::PressEnter { .. } | InputEvent::Blur => {
                    let asked = !matches!(event, InputEvent::Blur);
                    let value = input.read(cx).value().trim().to_owned();
                    // Left for another place, the keyboard stays there. It
                    // is still here when the window lost it, not the field.
                    let here = input.read(cx).focus_handle(cx).is_focused(window);
                    page.commit_edit(field, value, asked, here, window, cx);
                }
                InputEvent::Change => {
                    let value = input.read(cx).value().to_string();
                    page.write_field_draft(field, value, cx);
                }
                InputEvent::Focus => {
                    crate::drafts::claim(&field_key(page.id, field), cx.entity_id().as_u64());
                }
            },
        );
        self._subs.push(sub);
        self.edit = Some(FieldEdit {
            field,
            input,
            base,
            kept: false,
        });
        self.acts += 1;
        self.name_error = false;
        cx.notify();
    }

    /// What saving `value` in `field` changes: nothing when it is what the
    /// contact has. `Err`: "A contact needs a name.".
    fn field_patch(&self, field: Field, value: String) -> Result<Option<ContactPatch>, ()> {
        let Some(c) = self.contact() else {
            return Ok(None);
        };
        Ok(match field {
            Field::Name => {
                if value.is_empty() {
                    return Err(());
                }
                (value != c.name).then(|| ContactPatch {
                    name: Some(value.chars().take(cm::NAME_MAX).collect()),
                    ..ContactPatch::default()
                })
            }
            Field::JobTitle => (Some(value.as_str()) != c.job_title.as_deref().or(Some(""))
                || value.is_empty() != c.job_title.is_none())
            .then(|| ContactPatch {
                job_title: Some((!value.is_empty()).then(|| value.clone())),
                ..ContactPatch::default()
            }),
            Field::Company => (Some(value.as_str()) != c.company.as_deref().or(Some(""))
                || value.is_empty() != c.company.is_none())
            .then(|| ContactPatch {
                company: Some((!value.is_empty()).then(|| value.clone())),
                ..ContactPatch::default()
            }),
        })
    }

    /// What leaving `edit` with `value` saves, without the person's Enter:
    /// what they typed, over the value they saw. `None`: it waits for Enter
    /// or Esc, being a draft nobody typed in since it came back, or typed
    /// over a value that changed since.
    fn leave(&self, edit: &FieldEdit, value: String) -> Option<Result<Option<ContactPatch>, ()>> {
        if edit.kept {
            return None;
        }
        if value == edit.base {
            return Some(Ok(None));
        }
        let now = self.contact().map(|c| stored(c, edit.field));
        let seen = now.is_some_and(|now| now == edit.base || now == value);
        seen.then(|| self.field_patch(edit.field, value))
    }

    /// The open field is saved and closes, when the person `asked` or leaving
    /// it saves; `keyboard`: it had the keyboard, which goes back to the page.
    fn commit_edit(
        &mut self,
        field: Field,
        value: String,
        asked: bool,
        keyboard: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        // In the trash, the contact takes no change: the field stays open with
        // what was typed, under the notice and its Restore.
        let Some(edit) = self.edit.as_ref().filter(|e| e.field == field) else {
            return;
        };
        if self.gone {
            return;
        }
        let patch = if asked {
            self.field_patch(field, value)
        } else if let Some(patch) = self.leave(edit, value) {
            patch
        } else {
            return;
        };
        match patch {
            // "A contact needs a name.": the old name is kept.
            Err(()) => self.name_error = true,
            Ok(Some(patch)) => {
                self.wrote = true;
                let ws = self.ws.clone();
                contacts_page::patch(&ws, self.id, patch, cx);
            }
            Ok(None) => {}
        }
        self.edit = None;
        self.discard_draft(field_key(self.id, field), cx);
        self.acts += 1;
        if keyboard {
            window.focus(&self.focus, cx);
        }
        cx.notify();
    }

    fn start_address(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        // Already open, perhaps with its draft.
        if let Some(editor) = &self.address {
            editor.clone().update(cx, |s, cx| s.focus(window, cx));
            return;
        }
        let Some(c) = self.contact() else { return };
        let locale = settings::locale(cx);
        let value = c.address_note.clone().unwrap_or_default();
        let editor = cx.new(|cx| {
            TextareaState::new(window, cx)
                .auto_grow(3, 12)
                .placeholder(text(locale, Key::ContactAddressPlaceholder))
                .default_value(value.clone())
        });
        crate::editors::track(&editor, crate::editors::Class::Setting);
        editor.update(cx, |s, cx| s.focus(window, cx));
        self.open_address_editor(editor.clone(), window, cx);
        self.read_address_draft(editor, value, window, cx);
    }

    /// The address `editor` just opened on `value` takes the draft, as a
    /// field does (`read_field_draft`).
    fn read_address_draft(
        &mut self,
        editor: Entity<TextareaState>,
        value: String,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let key = self.address_key();
        let task = self
            .ws
            .read(cx)
            .db
            .run(cx, move |store| store.local_value(&key));
        cx.spawn_in(window, async move |page, cx| {
            let Ok(Some(draft)) = task.await else { return };
            let _ = page.update_in(cx, |page, window, cx| {
                if page.address.as_ref() != Some(&editor)
                    || editor.read(cx).value().as_ref() as &str != value
                    || crate::resume::draft_value(&draft, &value).is_none()
                {
                    return;
                }
                // Not heard as typed: `set_value` emits no `Change`.
                editor.update(cx, |s, cx| s.set_value(draft, window, cx));
                crate::drafts::reopened(&page.address_key(), cx.entity_id().as_u64());
                cx.notify();
            });
        })
        .detach();
    }

    /// The address editor's events: save, the length cap, the draft.
    fn open_address_editor(
        &mut self,
        editor: Entity<TextareaState>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let sub = cx.subscribe_in(
            &editor,
            window,
            |page, editor, event: &InputEvent, window, cx| match event {
                InputEvent::PressEnter {
                    secondary: true, ..
                } => {
                    let note = editor.read(cx).value().trim().to_owned();
                    page.save_address(note, window, cx);
                }
                InputEvent::Change => {
                    let v = editor.read(cx).value().to_string();
                    if v.chars().count() > cm::ADDRESS_MAX {
                        let cut: String = v.chars().take(cm::ADDRESS_MAX).collect();
                        editor.update(cx, |s, cx| s.set_value(cut, window, cx));
                    }
                    page.write_address_draft(&v, cx);
                    cx.notify();
                }
                InputEvent::Focus => page.claim_address_draft(cx),
                _ => {}
            },
        );
        self._subs.push(sub);
        self.address = Some(editor);
        self.acts += 1;
        cx.notify();
    }

    /// The keys of every draft this page may own.
    fn draft_keys(&self) -> Vec<String> {
        let fields = FIELDS.iter().map(|f| field_key(self.id, *f));
        fields.chain([self.address_key()]).collect()
    }

    fn write_field_draft(&mut self, field: Field, value: String, cx: &mut Context<Self>) {
        // A field closed by Enter still hears of that key.
        let Some(edit) = self.edit.as_mut().filter(|e| e.field == field) else {
            return;
        };
        edit.kept = false;
        let base = edit.base.clone();
        if self.purged {
            return;
        }
        // Nothing to save, or a name that cannot be: no draft.
        let changes = self.field_patch(field, value.trim().to_owned());
        let value = matches!(changes, Ok(Some(_)))
            .then(|| serde_json::to_string(&(value, base)).unwrap_or_default());
        let db = self.ws.read(cx).db.clone();
        let key = field_key(self.id, field);
        crate::drafts::changed(&db, key, cx.entity_id().as_u64(), value, cx);
    }

    /// Where this contact's address draft is kept.
    fn address_key(&self) -> String {
        crate::resume::draft_key_of(&self.id.to_string(), crate::resume::DraftField::Address)
    }

    fn write_address_draft(&self, typed: &str, cx: &mut Context<Self>) {
        if self.purged {
            return;
        }
        let stored = self
            .contact()
            .and_then(|c| c.address_note.clone())
            .unwrap_or_default();
        let value = crate::resume::draft_value(typed, &stored);
        let db = self.ws.read(cx).db.clone();
        crate::drafts::changed(&db, self.address_key(), cx.entity_id().as_u64(), value, cx);
    }

    fn claim_address_draft(&self, cx: &mut Context<Self>) {
        crate::drafts::claim(&self.address_key(), cx.entity_id().as_u64());
    }

    /// The person saved or cancelled the editor of `key`: its draft goes,
    /// unless the contact's page in another group typed it.
    fn discard_draft(&self, key: String, cx: &mut Context<Self>) {
        let db = self.ws.read(cx).db.clone();
        crate::drafts::discard(&db, key, cx.entity_id().as_u64(), cx);
    }

    /// Once the contact is shown: a kept draft reopens its editor. One field
    /// is open at a time; another opens with its draft when it is asked for.
    fn read_drafts(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.drafts_read || self.purged || self.data.contact.is_none() {
            return;
        }
        self.drafts_read = true;
        let (id, address) = (self.id, self.address_key());
        let task = self.ws.read(cx).db.run(cx, move |store| {
            Ok((
                field_drafts(store, id, &FIELDS)?,
                store.local_value(&address)?,
            ))
        });
        cx.spawn_in(window, async move |page, cx| {
            let Ok((fields, address)) = task.await else {
                return;
            };
            let _ = page.update_in(cx, |page, window, cx| {
                let writer = cx.entity_id().as_u64();
                let draft = fields.into_iter().next().filter(|_| page.edit.is_none());
                if let Some(FieldDraft { field, typed, base }) = draft {
                    crate::drafts::reopened(&field_key(page.id, field), writer);
                    page.open_field(field, typed, base, window, cx);
                    if let Some(edit) = &mut page.edit {
                        edit.kept = true;
                    }
                }
                let Some(draft) = address else { return };
                let stored = page
                    .contact()
                    .and_then(|c| c.address_note.clone())
                    .unwrap_or_default();
                if page.address.is_some() || crate::resume::draft_value(&draft, &stored).is_none() {
                    return;
                }
                crate::drafts::reopened(&page.address_key(), writer);
                let locale = settings::locale(cx);
                let editor = cx.new(|cx| {
                    TextareaState::new(window, cx)
                        .auto_grow(3, 12)
                        .placeholder(text(locale, Key::ContactAddressPlaceholder))
                        .default_value(draft)
                });
                crate::editors::track(&editor, crate::editors::Class::Setting);
                page.open_address_editor(editor, window, cx);
            });
        })
        .detach();
    }

    fn save_address(&mut self, note: String, window: &mut Window, cx: &mut Context<Self>) {
        // As a field's (`commit_edit`): kept while the contact is in the trash.
        if self.gone {
            return;
        }
        self.address = None;
        self.discard_draft(self.address_key(), cx);
        let Some(c) = self.contact().cloned() else {
            return;
        };
        self.acts += 1;
        if c.address_note.as_deref().unwrap_or("") != note {
            self.wrote = true;
            let ws = self.ws.clone();
            contacts_page::patch(
                &ws,
                c.id,
                ContactPatch {
                    address_note: Some((!note.is_empty()).then_some(note)),
                    ..ContactPatch::default()
                },
                cx,
            );
        }
        window.focus(&self.focus, cx);
        cx.notify();
    }

    fn choose(&mut self, item: MenuItem, window: &mut Window, cx: &mut Context<Self>) {
        self.menu = None;
        let ws = self.ws.clone();
        match item {
            MenuItem::Rename => self.start_edit(Field::Name, window, cx),
            MenuItem::Move => contacts_page::pick_level(&ws, self.id, cx),
            MenuItem::Merge => contacts_page::pick_merge(&ws, self.id, cx),
            MenuItem::Delete => contacts_page::delete(&ws, self.id, cx),
        }
        cx.notify();
    }

    /// `Space` on a To report row: mark it reported (or not), one step.
    fn toggle_reported(&mut self, record: Record, reported: bool, cx: &mut Context<Self>) {
        self.ws.update(cx, |ws, cx| {
            ws.undoable(cx, None, None, move |store| {
                let back = report_state(store, record)?;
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

    // ---- rendering ----

    fn render_title(
        &self,
        c: &Contact,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        if let Some(FieldEdit {
            field: Field::Name,
            input,
            ..
        }) = &self.edit
        {
            return type_scale::TITLE
                .el()
                .border_b(px(1.))
                .border_color(t.border_strong)
                .child(ui::role_input(Input::new(input), type_scale::TITLE))
                .into_any_element();
        }
        let menu = self.menu.map(|hl| {
            let mut panel = crate::menu::panel("contact-page-menu", t).on_mouse_down_out(
                cx.listener(|page, _, _, cx| {
                    page.menu = None;
                    cx.notify();
                }),
            );
            for (i, item) in MENU.iter().enumerate() {
                let (label, hint) = match item {
                    MenuItem::Rename => (
                        text(locale, Key::ContactRename),
                        Some(ContactCommand::Rename),
                    ),
                    MenuItem::Move => (text(locale, Key::ContactMove), Some(ContactCommand::Move)),
                    MenuItem::Merge => (text(locale, Key::ContactMerge), None),
                    MenuItem::Delete => (text(locale, Key::ContactDelete), None),
                };
                if *item == MenuItem::Delete {
                    panel = panel.child(crate::menu::separator(t));
                }
                let item = *item;
                panel = panel.child(
                    crate::menu::item(
                        ("contact-page-item", i),
                        None,
                        label,
                        hint.and_then(|c| ui::row_hint(Command::Contact(c), place::CONTACT, t, cx)),
                        i == hl,
                        t,
                    )
                    .on_click(
                        cx.listener(move |page, _, window, cx| page.choose(item, window, cx)),
                    ),
                );
            }
            self.menu_anchor
                .below(panel, Align::End)
                .unwrap_or_else(|| div().into_any_element())
        });
        div()
            .id("contact-title-row")
            .relative()
            .group("contact-title")
            .flex()
            .flex_row()
            .items_start()
            .gap(px(8.))
            .child(
                type_scale::TITLE
                    .el()
                    .id("contact-title")
                    .flex_1()
                    .min_w_0()
                    .text_color(t.text_primary)
                    .cursor_text()
                    .on_click(
                        cx.listener(|page, _, window, cx| page.start_edit(Field::Name, window, cx)),
                    )
                    // In a fitted page's head the name keeps one line.
                    .when(
                        !self.reader && ui::fitted::columns(GridPage::Contact).is_some(),
                        |el| el.truncate().tooltip(ui::tip(c.name.clone())),
                    )
                    .child(c.name.clone()),
            )
            .child(
                div()
                    .relative()
                    .invisible()
                    .group_hover("contact-title", |s| s.visible())
                    .when(self.menu.is_some(), |d| d.visible())
                    .child(
                        ui::ghost_icon_button(
                            "contact-menu-button",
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

    fn render_properties(
        &self,
        c: &Contact,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let projects = self.ws.read(cx).projects.clone();
        let mut rows: Vec<(String, AnyElement)> = Vec::new();
        let field_value = |page: &Self,
                           field: Field,
                           value: &str,
                           id: &'static str,
                           cx: &mut Context<Self>|
         -> AnyElement {
            if let Some(edit) = page.edit.as_ref().filter(|e| e.field == field) {
                return ui::boxed_input(&edit.input, t, cx)
                    .flex_1()
                    .into_any_element();
            }
            ui::ghost_value(id, t)
                .on_click(
                    cx.listener(move |page, _, window, cx| page.start_edit(field, window, cx)),
                )
                .child(value.to_owned())
                .into_any_element()
        };
        let editing = |f: Field| self.edit.as_ref().is_some_and(|e| e.field == f);
        if c.job_title.is_some() || editing(Field::JobTitle) {
            rows.push((
                text(locale, Key::ContactPropJobTitle),
                field_value(
                    self,
                    Field::JobTitle,
                    c.job_title.as_deref().unwrap_or(""),
                    "contact-job",
                    cx,
                ),
            ));
        }
        if c.company.is_some() || editing(Field::Company) {
            rows.push((
                text(locale, Key::ContactPropCompany),
                field_value(
                    self,
                    Field::Company,
                    c.company.as_deref().unwrap_or(""),
                    "contact-company",
                    cx,
                ),
            ));
        }
        let level_name = cm::level_name(locale, c.level, &projects);
        let level: AnyElement = match c.level {
            ContactLevel::All => div().child(level_name).into_any_element(),
            ContactLevel::Project(p) => {
                question_view::name_link("contact-level", &level_name, false, locale, t)
                    .on_click(
                        cx.listener(move |_, _, _, cx| cx.emit(PageEvent::Open(Route::Project(p)))),
                    )
                    .into_any_element()
            }
            ContactLevel::Epic(_, e) => {
                question_view::name_link("contact-level", &level_name, false, locale, t)
                    .on_click(
                        cx.listener(move |_, _, _, cx| cx.emit(PageEvent::Open(Route::Epic(e)))),
                    )
                    .into_any_element()
            }
        };
        rows.push((text(locale, Key::ContactPropLevel), level));
        let labels: Vec<&str> = rows.iter().map(|(l, _)| l.as_str()).collect();
        let width = ui::label_width(&labels, cx);
        let chips: Vec<(Key, &'static str, u8)> = [
            (
                c.job_title.is_none() && !editing(Field::JobTitle),
                Key::ContactAddJobTitle,
                "chip-job",
                0u8,
            ),
            (
                c.company.is_none() && !editing(Field::Company),
                Key::ContactAddCompany,
                "chip-company",
                1,
            ),
            (
                c.address_note.is_none() && self.address.is_none(),
                Key::ContactAddAddress,
                "chip-address",
                2,
            ),
        ]
        .into_iter()
        .filter(|(on, ..)| *on)
        .map(|(_, k, id, n)| (k, id, n))
        .collect();
        let hover = t.fill_hover;
        let chips = (self.props_hover && !chips.is_empty()).then(|| {
            div()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(8.))
                .h(px(24.))
                .children(chips.into_iter().map(|(key, id, n)| {
                    ui::focusable(type_scale::SMALL.el().id(id), t, false)
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(4.))
                        .h(px(24.))
                        .px(px(8.))
                        .rounded(px(RADIUS_SM))
                        .text_color(t.text_tertiary)
                        .hover(move |s| s.bg(hover))
                        .on_click(cx.listener(move |page, _, window, cx| match n {
                            0 => page.start_edit(Field::JobTitle, window, cx),
                            1 => page.start_edit(Field::Company, window, cx),
                            _ => page.start_address(window, cx),
                        }))
                        .child(icon(Icon::Plus, 14., t.text_tertiary))
                        .child(text(locale, key))
                }))
        });
        let added = when::date(locale, c.stamp.created_at);
        let author = when::author(locale, c.created_by);
        let meta = if c.stamp.updated_at > c.stamp.created_at + 60_000 {
            tr(
                locale,
                Key::ContactMetaUpdated,
                &[
                    ("id", Arg::Text(&c.id.to_string())),
                    ("date", Arg::Text(&added)),
                    ("author", Arg::Text(&author)),
                    ("when", Arg::Text(&when::long(locale, c.stamp.updated_at))),
                ],
            )
        } else {
            tr(
                locale,
                Key::ContactMeta,
                &[
                    ("id", Arg::Text(&c.id.to_string())),
                    ("date", Arg::Text(&added)),
                    ("author", Arg::Text(&author)),
                ],
            )
        };
        div()
            .id("contact-properties")
            .flex()
            .flex_col()
            .on_hover(cx.listener(|page, hovered: &bool, _, cx| {
                if page.props_hover != *hovered {
                    page.props_hover = *hovered;
                    cx.notify();
                }
            }))
            .children(rows.into_iter().map(|(l, v)| ui::property(l, width, v, t)))
            .child(
                type_scale::SMALL
                    .el()
                    .mt(px(4.))
                    .min_h(px(20.))
                    .text_color(t.text_tertiary)
                    .font_features(type_scale::tabular())
                    .child(meta),
            )
            // Drawn in the band under the meta line: nothing moves
            // (components-records.md 5).
            .child(crate::record_page::add_band(
                chips.map(|c| c.into_any_element()),
                width,
            ))
            .into_any_element()
    }

    fn render_report_row(
        &self,
        item: &ReportItem,
        index: usize,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let (glyph, title, right, record, route, reported): (
            AnyElement,
            String,
            String,
            Option<Record>,
            Option<Route>,
            bool,
        ) = match item {
            ReportItem::Topic(topic) => (
                ui::status_glyph(topic.status, 14., t).into_any_element(),
                topic.title.clone(),
                if topic.reported {
                    String::new()
                } else if topic.status == Status::Done {
                    text(locale, Key::ReportPending)
                } else {
                    String::new()
                },
                Some(Record::Topic(topic.id)),
                Some(Route::Topic(topic.id)),
                topic.reported,
            ),
            ReportItem::Epic(epic) => (
                icon(Icon::Layers, 14., t.text_secondary).into_any_element(),
                epic.title.clone(),
                tr(
                    locale,
                    Key::TableGroupProgress,
                    &[
                        ("done", Arg::Count(epic.progress.done as u64)),
                        ("total", Arg::Count(epic.progress.total as u64)),
                    ],
                ),
                Some(Record::Epic(epic.id)),
                Some(Route::Epic(epic.id)),
                epic.reported,
            ),
            ReportItem::Note(note) => (
                icon(Icon::StickyNote, 14., t.text_secondary).into_any_element(),
                note.text.lines().next().unwrap_or("").to_owned(),
                when::compact(locale, note.stamp.created_at),
                None,
                Some(Route::Inbox(note.project)),
                false,
            ),
        };
        let (hover, pressed) = (t.fill_hover, t.fill_pressed);
        let mut row = ui::focusable(div().id(("contact-report", index)), t, false)
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .h(px(32.))
            .px(px(8.))
            .mx(px(-8.))
            .rounded(px(RADIUS_SM))
            .hover(move |s| s.bg(hover))
            .active(move |s| s.bg(pressed))
            .when_some(route, |this, route| {
                this.on_click(cx.listener(move |_, _, _, cx| cx.emit(PageEvent::Open(route))))
            })
            .on_key_down(cx.listener(move |page, event: &KeyDownEvent, _, cx| {
                let k = &event.keystroke;
                match k.key.as_str() {
                    "enter" if !k.modifiers.modified() => {
                        if let Some(route) = route {
                            cx.emit(PageEvent::Open(route));
                        }
                    }
                    "space" if !k.modifiers.modified() => {
                        if let Some(record) = record {
                            page.toggle_reported(record, !reported, cx);
                        }
                    }
                    _ => return,
                }
                cx.stop_propagation();
            }))
            .child(div().w(px(16.)).flex().justify_center().child(glyph))
            .child(
                type_scale::UI
                    .el()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .text_color(if reported {
                        t.text_secondary
                    } else {
                        t.text_primary
                    })
                    .child(title),
            )
            .child(
                type_scale::SMALL
                    .el()
                    .flex_shrink_0()
                    .text_color(t.text_secondary)
                    .font_features(type_scale::tabular())
                    .child(right),
            );
        if let Some(h) = self.row_focus.get(index) {
            row = row.track_focus(h);
        }
        row.into_any_element()
    }

    fn folded_row(
        id: &'static str,
        label: String,
        open: bool,
        t: &Tokens,
    ) -> gpui::Stateful<gpui::Div> {
        let (hover, pressed) = (t.fill_hover, t.fill_pressed);
        ui::focusable(div().id(id), t, false)
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .h(px(28.))
            .px(px(8.))
            .mx(px(-8.))
            .rounded(px(RADIUS_SM))
            .hover(move |s| s.bg(hover))
            .active(move |s| s.bg(pressed))
            .child(icon(
                if open {
                    Icon::ChevronDown
                } else {
                    Icon::ChevronRight
                },
                14.,
                t.text_tertiary,
            ))
            .child(
                type_scale::SMALL
                    .el()
                    .text_color(t.text_tertiary)
                    .child(label),
            )
    }
}

/// The fitted regions of a contact (layout.md 4.2.2, Contact): who they
/// are, then what is open with them.
pub(crate) struct Regions {
    pub about: Vec<Region>,
    pub open: Vec<Region>,
}

/// One of the page's sections: its header row, and its content unless it
/// is folded.
struct Part {
    header: gpui::Div,
    body: Option<AnyElement>,
}

impl ContactPage {
    /// The reader of the Contacts page: `contact` as its list knows it is
    /// drawn at once, the rest once loaded. No place kept of its own.
    pub(crate) fn reader(ws: Entity<Workspace>, contact: Contact, cx: &mut Context<Self>) -> Self {
        let mut page = Self::new(ws, contact.id, cx);
        page.keep = None;
        page.reader = true;
        page.data.contact = Some(contact);
        page
    }

    /// An editor of the page is open.
    pub(crate) fn editing(&self) -> bool {
        self.edit.is_some() || self.address.is_some()
    }

    /// Tests: `value` typed in the open field.
    #[cfg(test)]
    pub(crate) fn type_in_field(
        &mut self,
        value: &str,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let edit = self.edit.as_ref().expect("an open field");
        let (field, input) = (edit.field, edit.input.clone());
        crate::drafts::claim(&field_key(self.id, field), cx.entity_id().as_u64());
        input.update(cx, |s, cx| s.set_value(value.to_owned(), window, cx));
        self.write_field_draft(field, value.to_owned(), cx);
    }

    /// Tests: what the open field holds.
    #[cfg(test)]
    pub(crate) fn typed_field(&self, cx: &App) -> Option<String> {
        Some(self.edit.as_ref()?.input.read(cx).value().to_string())
    }

    /// Tests: `value` typed in the address editor, which owns its draft.
    #[cfg(test)]
    pub(crate) fn type_address(&self, value: &str, window: &mut Window, cx: &mut Context<Self>) {
        self.claim_address_draft(cx);
        let address = self.address.as_ref().expect("an open address");
        address.update(cx, |s, cx| s.set_value(value.to_owned(), window, cx));
        self.write_address_draft(value, cx);
    }

    /// Its open editor's focus.
    pub(crate) fn editor_focus(&self, cx: &App) -> Option<FocusHandle> {
        match (&self.edit, &self.address) {
            (Some(edit), _) => Some(edit.input.read(cx).focus_handle(cx)),
            (None, Some(address)) => Some(address.read(cx).focus_handle(cx)),
            (None, None) => None,
        }
    }

    /// What of this page is an act of its layout (layout.md 4.2.2): its
    /// load, and the person's own changes to its rows and sections.
    pub(crate) fn act(&self) -> String {
        format!("{}|{}|{}", self.id, self.load.answered(), self.acts)
    }

    /// The keyboard is somewhere on the page.
    pub(crate) fn holds_focus(&self, window: &Window, cx: &App) -> bool {
        self.focus.contains_focused(window, cx)
            || self.row_focus.iter().any(|h| h.is_focused(window))
            || self.fold_focus.values().any(|h| h.is_focused(window))
            || self
                .address
                .as_ref()
                .is_some_and(|a| a.read(cx).focus_handle(cx).contains_focused(window, cx))
    }

    /// The scope line under the name: what is open with them, and where.
    fn scope_line(&self, c: &Contact, locale: Locale) -> String {
        let asked = tr(
            locale,
            Key::CountPersonAsked,
            &[(
                "n",
                Arg::Count(self.data.asked.iter().filter(|q| q.is_open()).count() as u64),
            )],
        );
        let report = tr(
            locale,
            Key::CountPersonReport,
            &[("n", Arg::Count(self.data.to_report.len() as u64))],
        );
        if c.level == ContactLevel::All && self.data.projects_used > 1 {
            tr(
                locale,
                Key::ContactScopeProjects,
                &[
                    ("asked", Arg::Text(&asked)),
                    ("report", Arg::Text(&report)),
                    ("n", Arg::Count(self.data.projects_used as u64)),
                ],
            )
        } else {
            tr(
                locale,
                Key::ContactScope,
                &[("asked", Arg::Text(&asked)), ("report", Arg::Text(&report))],
            )
        }
    }

    fn scope_el(&self, c: &Contact, locale: Locale, t: &Tokens) -> gpui::Div {
        type_scale::SMALL
            .el()
            .text_color(t.text_tertiary)
            .font_features(type_scale::tabular())
            // Never "0 questions" before the load has answered.
            .when(self.load.answered(), |el| {
                el.child(self.scope_line(c, locale))
            })
    }

    /// "A contact needs a name.", after an emptied name.
    fn name_error_el(&self, locale: Locale, t: &Tokens) -> Option<gpui::Div> {
        self.name_error.then(|| {
            type_scale::SMALL
                .el()
                .flex()
                .flex_row()
                .gap(px(4.))
                .text_color(t.danger)
                .child(icon(Icon::TriangleAlert, 14., t.danger))
                .child(text(locale, Key::ContactNameRequired))
        })
    }

    /// Put the contact back from the trash (the notice's Restore). The
    /// keyboard goes back to the open editor: the notice goes with its button.
    fn restore_contact(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let id = self.id;
        window.focus(&self.editor_focus(cx).unwrap_or(self.focus.clone()), cx);
        self.ws.update(cx, |ws, cx| {
            ws.restore(Record::Contact(id), None, None, cx).detach()
        });
    }

    /// "In the trash" with Restore, on the page of a contact deleted while
    /// open: what is typed in it stays, and can be saved once it is back.
    fn gone_el(&self, locale: Locale, t: &Tokens, cx: &mut Context<Self>) -> Option<gpui::Div> {
        self.gone.then(|| {
            ui::notice(
                Some((Icon::Info, t.text_secondary)),
                text(locale, Key::ContactInTrash),
                t,
            )
            .child(
                ui::button(
                    "contact-restore",
                    text(locale, Key::DeletedRestore),
                    Variant::Ghost,
                    false,
                    t,
                )
                .on_click(cx.listener(|page, _, window, cx| page.restore_contact(window, cx))),
            )
        })
    }

    /// The same, docked at the bottom of a fitted page.
    pub(crate) fn gone_bar(
        &self,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        self.gone_el(locale, t, cx).map(|notice| {
            div()
                .px(px(REGION_SIDE))
                .py(px(8.))
                .child(notice)
                .into_any_element()
        })
    }

    /// The duplicate notice, with its two answers.
    fn duplicate_el(
        &self,
        c: &Contact,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Option<gpui::Div> {
        if self.gone {
            return None;
        }
        let other = cm::duplicates(c, &self.data.all, &self.data.distinct)
            .into_iter()
            .next()
            .cloned()?;
        let level = cm::level_name(locale, other.level, &self.ws.read(cx).projects);
        let other_id = other.id;
        let me = c.id;
        let message = tr(
            locale,
            Key::ContactDuplicate,
            &[
                ("name", Arg::Text(&other.name)),
                ("level", Arg::Text(&level)),
            ],
        );
        let merge = ui::button(
            "dup-merge",
            text(locale, Key::ContactMergeIntoIt),
            Variant::Ghost,
            false,
            t,
        )
        .on_click(cx.listener(move |page, _, _, cx| {
            let ws = page.ws.clone();
            let projects = ws.read(cx).projects.clone();
            let others = vec![other.clone()];
            contacts_page::open_merge_picker(&ws, me, others, locale, &projects, cx);
        }));
        let keep = ui::button(
            "dup-keep",
            text(locale, Key::ContactKeepBoth),
            Variant::Ghost,
            false,
            t,
        )
        .on_click(cx.listener(move |page, _, _, cx| {
            page.ws.update(cx, |ws, cx| {
                ws.write_detached(cx, Key::ErrorSave, move |store| {
                    store.mark_distinct(me, other_id)
                })
            });
        }));
        let glyph = Some((Icon::Info, t.text_secondary));
        if !ui::two_line_rows() {
            return Some(ui::notice(glyph, message, t).child(merge).child(keep));
        }
        // A narrow region has the answers under the sentence.
        Some(
            ui::notice_frame(glyph, t).child(
                div()
                    .flex_1()
                    .min_w_0()
                    .flex()
                    .flex_col()
                    .child(
                        type_scale::UI
                            .el()
                            .py(px(4.))
                            .text_color(t.text_primary)
                            .child(message),
                    )
                    .child(
                        div()
                            .ml(px(-12.))
                            .flex()
                            .flex_row()
                            .flex_wrap()
                            .gap(px(4.))
                            .child(merge)
                            .child(keep),
                    ),
            ),
        )
    }

    /// How to address them: the editor while it is open, else the note.
    fn address_part(
        &self,
        c: &Contact,
        locale: Locale,
        window: &Window,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Option<Part> {
        if self.address.is_none() && c.address_note.is_none() {
            return None;
        }
        let section = fold::Section::Address;
        let header = self.fold_header(
            section,
            Key::ContactSectionAddress,
            None,
            locale,
            window,
            t,
            cx,
        );
        if Self::folded(section, cx) {
            return Some(Part { header, body: None });
        }
        let body = if let Some(editor) = &self.address {
            let n = editor.read(cx).value().chars().count();
            div()
                .flex()
                .flex_col()
                .child(
                    div()
                        .px(px(8.))
                        .rounded(px(RADIUS_SM))
                        .bg(t.bg_raised)
                        .border(px(1.))
                        .border_color(t.border_default)
                        .relative()
                        .child(ui::typing_ring(
                            editor.read(cx).focus_handle(cx),
                            RADIUS_SM,
                            false,
                            t,
                        ))
                        .child(
                            type_scale::READING.el().child(
                                Textarea::new(editor)
                                    .appearance(false)
                                    .text_size(px(type_scale::READING.size()))
                                    .line_height(px(type_scale::READING.line())),
                            ),
                        ),
                )
                .when(n > cm::ADDRESS_COUNTER, |col| {
                    col.child(
                        type_scale::SMALL
                            .el()
                            .mt(px(4.))
                            .text_color(t.text_tertiary)
                            .font_features(type_scale::tabular())
                            .child(tr(
                                locale,
                                Key::ContactAddressCounter,
                                &[("n", Arg::Count(n as u64))],
                            )),
                    )
                })
                .into_any_element()
        } else {
            let note = c.address_note.clone().unwrap_or_default();
            type_scale::READING
                .el()
                .id("contact-address")
                .max_w(px(ui::prose_measure()))
                .whitespace_normal()
                .text_color(t.text_primary)
                .cursor_text()
                .on_click(cx.listener(|page, _, window, cx| page.start_address(window, cx)))
                .children(note.lines().map(|l| div().child(l.to_owned())))
                .into_any_element()
        };
        Some(Part {
            header,
            body: Some(body),
        })
    }

    /// The questions asked of them, the closed ones folded under them.
    /// `index`: the page's next row.
    fn asked_part(
        &self,
        c: &Contact,
        index: &mut usize,
        locale: Locale,
        window: &Window,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Option<Part> {
        if self.data.asked.is_empty() {
            return None;
        }
        let section = fold::Section::Asked;
        let header = self.fold_header(
            section,
            Key::PersonSectionAsked,
            None,
            locale,
            window,
            t,
            cx,
        );
        if Self::folded(section, cx) {
            return Some(Part { header, body: None });
        }
        let (open_q, closed_q): (Vec<&Question>, Vec<&Question>) =
            self.data.asked.iter().partition(|q| q.is_open());
        let several = c.level == ContactLevel::All && self.data.projects_used > 1;
        let mut body = div().flex().flex_col();
        for q in open_q {
            body = body.child(self.asked_row(q, *index, several, locale, t, cx));
            *index += 1;
        }
        if !closed_q.is_empty() {
            let open = self.asked_closed;
            body = body.child(
                Self::folded_row(
                    "asked-closed",
                    tr(
                        locale,
                        Key::QuestionsClosed,
                        &[("n", Arg::Count(closed_q.len() as u64))],
                    ),
                    open,
                    t,
                )
                .on_click(cx.listener(|page, _, _, cx| {
                    page.asked_closed = !page.asked_closed;
                    cx.notify();
                })),
            );
            if open {
                for q in closed_q {
                    body = body.child(self.asked_row(q, *index, several, locale, t, cx));
                    *index += 1;
                }
            }
        }
        Some(Part {
            header,
            body: Some(body.into_any_element()),
        })
    }

    fn asked_row(
        &self,
        q: &Question,
        index: usize,
        several: bool,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let owner = q.owner;
        let mut owner_line = tr(
            locale,
            Key::QuestionIn,
            &[("level", Arg::Text(&self.owner_name(owner, locale)))],
        );
        if several {
            let project = self.owner_name(Owner::Project(q.project), locale);
            owner_line = format!(
                "{owner_line} \u{b7} {}",
                tr(locale, Key::QuestionIn, &[("level", Arg::Text(&project))])
            );
        }
        let look = RowLook {
            index,
            unread: false,
            owner: Some(owner_line),
            show_asked: false,
            columns: false,
            today: due::today(cx),
        };
        let page = cx.entity().downgrade();
        let logged = q.decision_entry;
        let row = question_view::row(
            q,
            &look,
            None,
            |_, _, _| {},
            move |_, _, cx| {
                let _ = page.update(cx, |_, cx| {
                    cx.emit(crate::questions_page::logged_event(owner, logged))
                });
            },
            locale,
            t,
        )
        .on_click(cx.listener(move |_, _, _, cx| cx.emit(PageEvent::Open(owner_route(owner)))))
        .on_key_down(cx.listener(move |_, event: &KeyDownEvent, _, cx| {
            if event.keystroke.key == "enter" && !event.keystroke.modifiers.modified() {
                cx.emit(PageEvent::Open(owner_route(owner)));
                cx.stop_propagation();
            }
        }));
        match self.row_focus.get(index) {
            Some(h) => row.track_focus(h).into_any_element(),
            None => row.into_any_element(),
        }
    }

    /// "Topic Embed the terminal": an owner by its level and title.
    fn owner_name(&self, owner: Owner, locale: Locale) -> String {
        let name = self.data.names.get(&owner).cloned().unwrap_or_default();
        owner_label(locale, owner, &name)
    }

    /// What is to be reported to them, the reported ones folded under it.
    fn report_part(
        &self,
        index: &mut usize,
        locale: Locale,
        window: &Window,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Option<Part> {
        if self.data.to_report.is_empty() && self.data.reported.is_empty() {
            return None;
        }
        let section = fold::Section::Report;
        let header = self.fold_header(
            section,
            Key::PersonSectionReport,
            None,
            locale,
            window,
            t,
            cx,
        );
        if Self::folded(section, cx) {
            return Some(Part { header, body: None });
        }
        let mut body = div().flex().flex_col();
        for item in &self.data.to_report {
            body = body.child(self.render_report_row(item, *index, locale, t, cx));
            *index += 1;
        }
        if !self.data.reported.is_empty() {
            let open = self.reported_open;
            body = body.child(
                Self::folded_row(
                    "reported-fold",
                    tr(
                        locale,
                        Key::ReportReportedCount,
                        &[("n", Arg::Count(self.data.reported.len() as u64))],
                    ),
                    open,
                    t,
                )
                .on_click(cx.listener(|page, _, _, cx| {
                    page.reported_open = !page.reported_open;
                    cx.notify();
                })),
            );
            if open {
                for item in &self.data.reported {
                    body = body.child(self.render_report_row(item, *index, locale, t, cx));
                    *index += 1;
                }
            }
        }
        Some(Part {
            header,
            body: Some(body.into_any_element()),
        })
    }

    /// The transcripts that name them, each followed by its owner.
    fn transcripts_part(
        &self,
        index: &mut usize,
        locale: Locale,
        window: &Window,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Option<Part> {
        if self.data.transcripts.is_empty() {
            return None;
        }
        let section = fold::Section::Transcripts;
        let count = number(locale, self.data.transcripts.len() as u64);
        let header = self.fold_header(
            section,
            Key::ContactSectionTranscripts,
            Some(count),
            locale,
            window,
            t,
            cx,
        );
        if Self::folded(section, cx) {
            return Some(Part { header, body: None });
        }
        let mut body = div().flex().flex_col();
        for (i, transcript) in self.data.transcripts.iter().enumerate() {
            let id = transcript.id;
            let owner = self.owner_name(transcript.owner, locale);
            let mut row =
                crate::record_page::transcript_row(transcript, Some(&owner), i, locale, t)
                    .on_click(cx.listener(move |_, _, _, cx| {
                        cx.emit(PageEvent::Open(Route::Transcript(id)))
                    }))
                    .on_key_down(cx.listener(move |_, event: &KeyDownEvent, _, cx| {
                        if event.keystroke.key == "enter" && !event.keystroke.modifiers.modified() {
                            cx.emit(PageEvent::Open(Route::Transcript(id)));
                            cx.stop_propagation();
                        }
                    }));
            if let Some(h) = self.row_focus.get(*index) {
                row = row.track_focus(h);
            }
            body = body.child(row);
            *index += 1;
        }
        Some(Part {
            header,
            body: Some(body.into_any_element()),
        })
    }

    /// "Nothing open with Marie.", once the load has answered so.
    fn nothing_open(&self, c: &Contact, locale: Locale, t: &Tokens) -> Option<gpui::Div> {
        (self.load.answered()
            && self.data.asked.is_empty()
            && self.data.to_report.is_empty()
            && self.data.reported.is_empty())
        .then(|| {
            type_scale::READING
                .el()
                .text_color(t.text_secondary)
                .child(tr(
                    locale,
                    Key::PersonEmpty,
                    &[("name", Arg::Text(&c.name))],
                ))
        })
    }

    /// A focus handle per row drawn, the keyboard staying on its record, and
    /// what a frame owes the launches before it.
    fn prepare(&mut self, transcripts_first: bool, window: &mut Window, cx: &mut Context<Self>) {
        let keys = self.rows_drawn(transcripts_first, cx);
        while self.row_focus.len() < keys.len() {
            self.row_focus.push(cx.focus_handle());
        }
        let focused = self.row_focus.iter().position(|h| h.is_focused(window));
        if let Some(to) = focused.and_then(|at| ui::row_after(&self.row_keys, &keys, at)) {
            window.focus(&self.row_focus[to], cx);
        }
        self.row_keys = keys;
        self.restore_kept(window, cx);
        if self.load.answered() {
            self.read_drafts(window, cx);
        }
    }

    /// What stands in for the contact: its failed load, or "Opening...";
    /// never for an open editor, which holds typed text.
    fn stand_in(&self, locale: Locale, t: &Tokens, cx: &mut Context<Self>) -> Option<gpui::Div> {
        if self.editing() && self.data.contact.is_some() {
            return None;
        }
        match self.load.body(self.data.contact.is_none()) {
            Body::Failed => {
                let me = cx.entity().downgrade();
                Some(page_state::load_failed(
                    "contact",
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
            _ if self.data.contact.is_none() => Some(div()),
            _ => None,
        }
    }

    /// The page as one column: stacked, or the reader of the Contacts page
    /// in two columns.
    fn stacked(&self, column: gpui::Div, window: &Window, cx: &mut Context<Self>) -> gpui::Div {
        let t = &cx.global::<Tokens>().clone();
        let locale = settings::locale(cx);
        if let Some(state) = self.stand_in(locale, t, cx) {
            return column.child(state);
        }
        let Some(c) = self.data.contact.clone() else {
            return column;
        };
        let mut index = 0;
        let parts = [
            self.address_part(&c, locale, window, t, cx),
            self.asked_part(&c, &mut index, locale, window, t, cx),
            self.report_part(&mut index, locale, window, t, cx),
            self.transcripts_part(&mut index, locale, window, t, cx),
        ];
        column
            // The reader's page docks it (layout.md 4.2.2, Notices).
            .children(
                self.gone_el(locale, t, cx)
                    .filter(|_| !self.reader)
                    .map(|n| n.mb(px(16.))),
            )
            .child(self.render_title(&c, locale, t, cx))
            .children(self.name_error_el(locale, t).map(|e| e.mt(px(4.))))
            .child(
                div()
                    .mt(px(12.))
                    .child(self.render_properties(&c, locale, t, cx)),
            )
            .child(self.scope_el(&c, locale, t).mt(px(8.)))
            .children(
                self.duplicate_el(&c, locale, t, cx)
                    .map(|n| div().mt(px(24.)).child(n)),
            )
            .children(self.nothing_open(&c, locale, t).map(|e| e.mt(px(32.))))
            .children(
                parts
                    .into_iter()
                    .flatten()
                    .map(|part| div().mt(px(32.)).child(part.header).children(part.body)),
            )
    }

    /// The contact as regions (layout.md 4.2.2), `about` and `open` the
    /// widths of their columns. A page of its own has the name and the
    /// scope line in its head; the reader has them in its first region.
    pub(crate) fn regions(
        &mut self,
        about: f32,
        open: f32,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Regions {
        let t = &cx.global::<Tokens>().clone();
        let locale = settings::locale(cx);
        self.prepare(true, window, cx);
        let stand_in = self.stand_in(locale, t, cx);
        let Some(c) = self.data.contact.clone().filter(|_| stand_in.is_none()) else {
            return Regions {
                about: vec![Region {
                    key: "contact.properties",
                    header: None,
                    body: Some(stand_in.unwrap_or_else(div).into_any_element()),
                    shape: Shape::CONTENT,
                }],
                open: vec![Region {
                    key: "contact.asked",
                    header: None,
                    body: Some(div().into_any_element()),
                    shape: Shape::FLEX,
                }],
            };
        };
        let mut index = 0;
        let (properties, address, transcripts) = {
            let _scope = ui::column_scope(about - 2. * REGION_SIDE, REGION_SIDE);
            let reader = self.reader;
            let properties = div()
                .flex()
                .flex_col()
                .when(reader, |col| {
                    col.child(self.render_title(&c, locale, t, cx))
                })
                .children(
                    self.name_error_el(locale, t)
                        .map(|e| if reader { e.mt(px(4.)) } else { e.mb(px(8.)) }),
                )
                .child(
                    div()
                        .when(reader, |el| el.mt(px(12.)))
                        .child(self.render_properties(&c, locale, t, cx)),
                )
                .when(reader, |col| {
                    col.child(self.scope_el(&c, locale, t).mt(px(8.)))
                })
                .children(
                    self.duplicate_el(&c, locale, t, cx)
                        .map(|n| div().mt(px(16.)).child(n)),
                );
            // A page of its own has its focus and keys around all of it.
            let properties = if reader {
                self.with_keys(properties, window, cx)
            } else {
                properties
            };
            (
                properties,
                self.address_part(&c, locale, window, t, cx),
                self.transcripts_part(&mut index, locale, window, t, cx),
            )
        };
        let _scope = ui::column_scope(open - 2. * REGION_SIDE, REGION_SIDE);
        let asked = self.asked_part(&c, &mut index, locale, window, t, cx);
        let report = self.report_part(&mut index, locale, window, t, cx);
        // Each region hears the page's keys: in the Contacts page they are
        // not drawn inside one element of this one.
        let region = |part: Part, key, shape, cx: &mut Context<Self>| Region {
            key,
            header: Some(part.header.into_any_element()),
            body: part.body.map(|body| {
                div()
                    .on_key_down(cx.listener(Self::on_key))
                    .child(body)
                    .into_any_element()
            }),
            shape,
        };
        let mut left = vec![Region {
            key: "contact.properties",
            header: None,
            body: Some(properties.into_any_element()),
            shape: Shape::CONTENT,
        }];
        left.extend(address.map(|p| region(p, "contact.address", Shape::capped(0.4).prose(), cx)));
        left.extend(transcripts.map(|p| region(p, "contact.transcripts", Shape::FLEX, cx)));
        let mut right = Vec::new();
        right.extend(asked.map(|p| region(p, "contact.asked", Shape::capped(0.55), cx)));
        right.extend(report.map(|p| region(p, "contact.report", Shape::FLEX, cx)));
        if right.is_empty() {
            // An empty list is one region holding its empty state.
            right.push(Region {
                key: "contact.asked",
                header: None,
                body: Some(
                    self.nothing_open(&c, locale, t)
                        .unwrap_or_else(div)
                        .into_any_element(),
                ),
                shape: Shape::FLEX,
            });
        }
        Regions {
            about: left,
            open: right,
        }
    }

    /// The fitted page: `None` when it is stacked.
    fn render_fitted(&mut self, window: &mut Window, cx: &mut Context<Self>) -> Option<AnyElement> {
        let widths = ui::fitted::columns(GridPage::Contact)?;
        let t = &cx.global::<Tokens>().clone();
        let locale = settings::locale(cx);
        if let Some(state) = self.stand_in(locale, t, cx) {
            let head = ui::fitted::list_head(String::new(), None, t);
            return Some(ui::fitted::whole(head, state));
        }
        let c = self.data.contact.clone()?;
        let p: f32 = widths.iter().sum();
        let two = ui::page_grid::two_columns(GridPage::Contact, p);
        // Three columns need the questions and the things to report, as
        // they were at the last act: a question that arrives waits.
        let both = !self.data.asked.is_empty()
            && !(self.data.to_report.is_empty() && self.data.reported.is_empty());
        let both = ui::fitted::keep_choice(&self.fit, &self.act(), both);
        let three = widths.len() == 3 && both;
        let widths = if three { widths } else { two };
        let mut regions = self.regions(widths[0], widths[1], window, cx);
        let column = |width, regions: Vec<Region>| Column {
            width,
            items: regions.into_iter().map(Item::Region).collect(),
        };
        let mut columns = vec![column(widths[0], regions.about)];
        if three {
            // One of them may have gone since: its column waits, empty.
            let (report, mut asked): (Vec<_>, Vec<_>) = regions
                .open
                .into_iter()
                .partition(|region| region.key == "contact.report");
            for region in &mut asked {
                region.shape = Shape::FLEX;
            }
            regions.open = asked;
            columns.push(column(widths[1], regions.open));
            columns.push(column(widths[2], report));
        } else {
            columns.push(column(widths[1], regions.open));
        }
        let head = ui::fitted::head(
            self.render_title(&c, locale, t, cx),
            Some(self.scope_el(&c, locale, t).truncate().into_any_element()),
            t,
        );
        let bar = self.gone_bar(locale, t, cx);
        ui::fitted::page(
            &self.fit,
            cx.entity_id(),
            &self.act(),
            head,
            columns,
            bar,
            t,
        )
    }

    pub fn has_keyboard(&self, window: &Window, cx: &App) -> bool {
        self.focus.contains_focused(window, cx)
    }

    /// The page's own focus and its keys, on `el`: not from a control in
    /// it, nor with an editor or the menu open.
    fn with_keys(&self, el: gpui::Div, window: &Window, cx: &mut Context<Self>) -> gpui::Div {
        let menu = self.menu.is_some() && !self.fades.is_leaving(0);
        let rest = self.edit.is_none() && self.address.is_none() && !menu;
        el.track_focus(&self.focus)
            .when(rest && self.focus.is_focused(window), |el| {
                el.key_context(place::CONTACT)
            })
            .on_key_down(cx.listener(Self::on_key))
    }

    /// `Up` / `Down` from a row to the next; `None` when no row has the
    /// keyboard.
    fn step_row(&mut self, down: bool, window: &mut Window, cx: &mut Context<Self>) -> Option<()> {
        let at = self.row_focus.iter().position(|h| h.is_focused(window))?;
        let to = if down { at + 1 } else { at.checked_sub(1)? };
        let handle = self
            .row_focus
            .get(to)
            .filter(|_| to < self.row_keys.len())?;
        window.focus(handle, cx);
        Some(())
    }

    /// The rows drawn now, in the order their focus handles are given: the
    /// regions' or the stacked page's.
    fn rows_drawn(&self, transcripts_first: bool, cx: &App) -> Vec<Record> {
        let mut rows = Vec::new();
        if !Self::folded(fold::Section::Asked, cx) {
            let (open, closed): (Vec<_>, Vec<_>) =
                self.data.asked.iter().partition(|q| q.is_open());
            rows.extend(open.iter().map(|q| Record::Question(q.id)));
            if self.asked_closed {
                rows.extend(closed.iter().map(|q| Record::Question(q.id)));
            }
        }
        if !Self::folded(fold::Section::Report, cx) {
            rows.extend(self.data.to_report.iter().map(ReportItem::record));
            if self.reported_open {
                rows.extend(self.data.reported.iter().map(ReportItem::record));
            }
        }
        if !Self::folded(fold::Section::Transcripts, cx) {
            let transcripts = self.data.transcripts.iter();
            let at = if transcripts_first { 0 } else { rows.len() };
            rows.splice(at..at, transcripts.map(|t| Record::Transcript(t.id)));
        }
        rows
    }

    fn on_key(&mut self, event: &KeyDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        let k = &event.keystroke;
        if self.edit.is_some() || self.address.is_some() {
            if k.key == "escape" {
                // Both may be open: the one with the keyboard, else the field.
                let in_address = self
                    .address
                    .as_ref()
                    .is_some_and(|a| a.read(cx).focus_handle(cx).is_focused(window));
                if let Some(edit) = self.edit.take_if(|_| !in_address) {
                    self.discard_draft(field_key(self.id, edit.field), cx);
                } else if self.address.take().is_some() {
                    self.discard_draft(self.address_key(), cx);
                }
                self.acts += 1;
                window.focus(&self.focus, cx);
                cx.stop_propagation();
                cx.notify();
            }
            return;
        }
        if let Some(hl) = self.menu {
            match k.key.as_str() {
                "up" => self.menu = Some(hl.saturating_sub(1)),
                "down" => self.menu = Some((hl + 1).min(MENU.len() - 1)),
                "enter" | "space" => self.choose(MENU[hl], window, cx),
                "escape" => self.menu = None,
                _ => return,
            }
            cx.stop_propagation();
            cx.notify();
            return;
        }
        if matches!(k.key.as_str(), "up" | "down") && !k.modifiers.modified() {
            if self.step_row(k.key == "down", window, cx).is_some() {
                cx.stop_propagation();
            }
            return;
        }
        if !self.focus.is_focused(window) {
            return;
        }
        match k.key.as_str() {
            "f10" if k.modifiers.shift => self.menu = Some(0),
            "menu" => self.menu = Some(0),
            _ => return,
        }
        cx.stop_propagation();
        cx.notify();
    }
}

impl Render for ContactPage {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        crate::fade::with_menus(self, window, cx, Self::draw)
    }
}

crate::fading_menus!(ContactPage { 0: menu @ menu_anchor });

impl ContactPage {
    fn draw(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        if self.reader {
            self.prepare(false, window, cx);
            let column = self.stacked(div().flex().flex_col(), window, cx);
            return self.with_keys(column, window, cx).into_any_element();
        }
        if let Some(page) = self.render_fitted(window, cx) {
            return self
                .with_keys(div().size_full(), window, cx)
                .child(page)
                .into_any_element();
        }
        self.fit.borrow_mut().forget_choice();
        self.prepare(false, window, cx);
        let column = self.stacked(ui::column(), window, cx);
        self.with_keys(div().size_full(), window, cx)
            .child(
                ui::page_scroll("contact-page")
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
                    .child(column),
            )
            .into_any_element()
    }
}

/// The palette's contact commands on this page.
impl ContactPage {
    pub fn run(
        &mut self,
        command: crate::commands::ContactCommand,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        use crate::commands::ContactCommand as C;
        let ws = self.ws.clone();
        match command {
            C::Rename => self.start_edit(Field::Name, window, cx),
            C::JobTitle => self.start_edit(Field::JobTitle, window, cx),
            C::Company => self.start_edit(Field::Company, window, cx),
            C::Address => self.start_address(window, cx),
            C::Move => contacts_page::pick_level(&ws, self.id, cx),
            C::Merge => contacts_page::pick_merge(&ws, self.id, cx),
            C::Delete => contacts_page::delete(&ws, self.id, cx),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::page_state::test_support::{check_failing_load, temp_db};
    use acta_core::model::Author;

    /// A failed load shows the load error, never a blank page or the
    /// trash notice (components.md 5, Page states).
    #[gpui::test]
    async fn a_failed_load_is_the_load_error_not_blank(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = temp_db();
        let id = db
            .lock()
            .create_contact("Alexandre", ContactLevel::All, Author::Human)
            .unwrap();
        let loaded = check_failing_load(cx, &db, |cx| query(&db, id, cx)).await;
        assert_eq!(loaded.contact.map(|c| c.name).as_deref(), Some("Alexandre"));
    }

    /// A contact asked one question, named by one transcript of a topic to
    /// report to them.
    fn seeded(db: &crate::db::Db) -> ContactId {
        let mut store = db.lock();
        let me = Author::Human;
        let p = store.create_project("Acta", "", me).unwrap();
        let id = store
            .create_contact("Marie", ContactLevel::All, me)
            .unwrap();
        let topic = store
            .create_topic(
                acta_core::store::NewTopic {
                    project: p,
                    epic: None,
                    title: "Terminal".into(),
                    description: String::new(),
                    status: Status::Active,
                },
                me,
            )
            .unwrap();
        store
            .set_report_to(Record::Topic(topic), Some(id), me)
            .unwrap();
        store
            .add_transcript(
                acta_core::store::NewTranscript {
                    owner: Owner::Topic(topic),
                    title: "Weekly sync".into(),
                    met_on: None,
                    participants: vec![id],
                    source: String::new(),
                    text: "Marie: Yes.".into(),
                },
                me,
            )
            .unwrap();
        id
    }

    fn draw<'a>(
        cx: &'a mut gpui::TestAppContext,
        db: &crate::db::Db,
        id: ContactId,
        size: (f32, f32),
    ) -> ui::fitted::test_support::Drawn<'a, ContactPage> {
        ui::fitted::test_support::draw(cx, size, |_, cx| {
            let ws = cx.new(|cx| Workspace::new(db.clone(), cx));
            ContactPage::new(ws, id, cx)
        })
    }

    /// Two columns while the questions are missing, whatever the width;
    /// adding the address gives it its region at once.
    #[gpui::test]
    fn a_contact_takes_its_regions(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = temp_db();
        let id = seeded(&db);
        for size in [(1180., 840.), (1660., 1020.)] {
            let drawn = draw(cx, &db, id, size);
            let page = drawn.page.clone();
            let cx = drawn.cx;
            page.read_with(cx, |page, _| {
                assert_eq!(
                    page.fit.borrow().shown(),
                    [
                        vec!["contact.properties", "contact.transcripts"],
                        vec!["contact.report"],
                    ]
                );
            });
            page.update_in(cx, |page, window, cx| page.start_address(window, cx));
            cx.run_until_parked();
            page.read_with(cx, |page, _| {
                assert_eq!(
                    page.fit.borrow().shown()[0],
                    [
                        "contact.properties",
                        "contact.address",
                        "contact.transcripts"
                    ]
                );
            });
        }
    }

    /// `text` asked of `id` in their first project.
    fn ask(db: &crate::db::Db, id: ContactId, text: &str) -> Record {
        let mut store = db.lock();
        let p = store.projects().unwrap()[0].id;
        let q = store.ask(
            acta_core::store::NewQuestion {
                owner: Owner::Project(p),
                text: text.into(),
                asked_to: Some(id),
                expected_on: None,
            },
            Author::Claude,
        );
        Record::Question(q.unwrap())
    }

    /// A first question arriving moves no column until the next act; one
    /// that goes leaves the three there were.
    #[gpui::test]
    fn a_question_arriving_waits_for_an_act_to_take_its_column(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = temp_db();
        let id = seeded(&db);
        let mut drawn = draw(cx, &db, id, (1660., 1020.));
        let page = drawn.page.clone();
        let columns = |cx: &mut gpui::VisualTestContext| {
            page.read_with(cx, |page, _| page.fit.borrow().shown().len())
        };
        let reload = |cx: &mut gpui::VisualTestContext| {
            page.update(cx, |page, cx| page.reload(cx));
            cx.run_until_parked();
        };
        assert_eq!(columns(drawn.cx), 2);
        let asked = ask(&db, id, "Is it late?");
        reload(drawn.cx);
        page.read_with(drawn.cx, |page, _| assert_eq!(page.data.asked.len(), 1));
        assert_eq!(columns(drawn.cx), 2);
        drawn.resize(1700., 1020.);
        assert_eq!(columns(drawn.cx), 3);
        db.lock().delete(asked, Author::Claude).unwrap();
        reload(drawn.cx);
        page.read_with(drawn.cx, |page, _| assert!(page.data.asked.is_empty()));
        assert_eq!(columns(drawn.cx), 3);
    }

    /// Two columns or none for a while are acts too.
    #[gpui::test]
    fn the_columns_are_chosen_again_after_a_narrower_page(cx: &mut gpui::TestAppContext) {
        for away in [1180., 700.] {
            let (db, _dir) = temp_db();
            let id = seeded(&db);
            let mut drawn = draw(cx, &db, id, (1660., 1020.));
            let page = drawn.page.clone();
            drawn.resize(away, 1020.);
            ask(&db, id, "Is it late?");
            page.update(drawn.cx, |page, cx| page.reload(cx));
            drawn.cx.run_until_parked();
            drawn.resize(1660., 1020.);
            page.read_with(drawn.cx, |page, _| {
                assert_eq!(page.fit.borrow().shown().len(), 3, "from {away}")
            });
        }
    }

    /// What is typed about a contact that goes to the trash meanwhile stays
    /// open, whatever the keys; Restore gives the keyboard back to it, and it
    /// is saved.
    #[gpui::test]
    fn what_was_typed_waits_for_a_contact_in_the_trash(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = temp_db();
        let id = seeded(&db);
        let drawn = draw(cx, &db, id, (1180., 840.));
        let page = drawn.page.clone();
        let cx = drawn.cx;
        page.update_in(cx, |page, window, cx| {
            window.activate_window();
            page.start_edit(Field::Company, window, cx);
            page.type_in_field("Acta", window, cx);
            contacts_page::delete(&page.ws, id, cx);
        });
        cx.run_until_parked();
        cx.simulate_keystrokes("enter");
        // Then the click on Restore takes the keyboard from the field.
        page.update_in(cx, |page, window, cx| {
            assert!(page.gone && page.edit.is_some());
            window.focus(&page.focus, cx);
        });
        cx.run_until_parked();
        page.update_in(cx, |page, window, cx| {
            assert_eq!(page.edit.as_ref().unwrap().input.read(cx).value(), "Acta");
            page.restore_contact(window, cx);
            assert!(page.editor_focus(cx).unwrap().is_focused(window));
        });
        cx.run_until_parked();
        cx.simulate_keystrokes("enter");
        cx.run_until_parked();
        page.read_with(cx, |page, _| assert!(!page.gone && page.edit.is_none()));
        let stored = db.lock().contact_any(id).unwrap();
        assert_eq!(stored.company.as_deref(), Some("Acta"));

        // The address note too.
        page.update_in(cx, |page, window, cx| {
            page.start_address(window, cx);
            contacts_page::delete(&page.ws, id, cx);
        });
        cx.run_until_parked();
        page.update_in(cx, |page, window, cx| {
            page.save_address("Formal.".into(), window, cx);
            assert!(page.address.is_some());
        });
    }

    /// The contact is open in two groups: Esc or saving the address note in
    /// one keeps what was typed in the other.
    #[gpui::test]
    fn the_other_page_keeps_the_address_it_typed(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = temp_db();
        // Ids of their own: the drafts know their editors by record across
        // the process.
        let ids: Vec<_> = (0..82)
            .map(|n| {
                let mut store = db.lock();
                let name = format!("Alexandre {n}");
                store
                    .create_contact(&name, ContactLevel::All, Author::Human)
                    .unwrap()
            })
            .collect();
        for (save, id) in [(false, ids[80]), (true, ids[81])] {
            let drawn = draw(cx, &db, id, (1180., 840.));
            let page = drawn.page.clone();
            let cx = drawn.cx;
            page.update_in(cx, |page, window, cx| page.start_address(window, cx));
            let ws = page.read_with(cx, |page, _| page.ws.clone());
            let other = cx.update(|_, cx| cx.new(|cx| ContactPage::new(ws, id, cx)));
            cx.run_until_parked();
            other.update_in(cx, |other, window, cx| {
                other.start_address(window, cx);
                other.type_address("Formal.", window, cx);
            });
            page.update_in(cx, |page, window, cx| {
                page.claim_address_draft(cx);
                if save {
                    page.save_address("Short.".into(), window, cx);
                } else {
                    window.focus(&page.focus, cx);
                }
            });
            if !save {
                cx.simulate_keystrokes("escape");
            }
            cx.executor()
                .advance_clock(crate::drafts::DELAY + std::time::Duration::from_millis(1));
            cx.run_until_parked();
            let key = page.read_with(cx, |page, _| {
                assert!(page.address.is_none());
                page.address_key()
            });
            let kept = db.lock().local_value(&key).unwrap();
            assert_eq!(kept.as_deref(), Some("Formal."), "save: {save}");
        }
    }

    /// The `n`th contact, with an id no other test types about: the drafts
    /// know their editors by record across the process.
    fn nth(db: &crate::db::Db, n: usize) -> ContactId {
        let mut store = db.lock();
        let ids = (0..n).map(|i| {
            let name = format!("Alexandre {i}");
            store.create_contact(&name, ContactLevel::All, Author::Human)
        });
        ids.last().unwrap().unwrap()
    }

    fn set_company(db: &crate::db::Db, id: ContactId, company: &str) {
        let patch = ContactPatch {
            company: Some(Some(company.into())),
            ..ContactPatch::default()
        };
        db.lock().update_contact(id, patch, Author::Claude).unwrap();
    }

    fn company(db: &crate::db::Db, id: ContactId) -> Option<String> {
        db.lock().contact_any(id).unwrap().company
    }

    /// `typed` kept as the draft of `field`, over an empty value.
    fn keep_field(db: &crate::db::Db, id: ContactId, field: Field, typed: &str) {
        let draft = serde_json::to_string(&(typed, "")).unwrap();
        let key = field_key(id, field);
        db.lock().set_local_value(&key, Some(&draft)).unwrap();
    }

    fn drafts_of(db: &crate::db::Db, id: ContactId) -> Vec<(String, String)> {
        let prefix = format!("draft.{id}.");
        db.lock().local_values(&prefix).unwrap()
    }

    fn wait_for_drafts(cx: &mut gpui::VisualTestContext) {
        cx.executor()
            .advance_clock(crate::drafts::DELAY + std::time::Duration::from_millis(1));
        cx.run_until_parked();
    }

    /// The keyboard in the open field, then on the page.
    fn pass_through(page: &Entity<ContactPage>, cx: &mut gpui::VisualTestContext) {
        page.update_in(cx, |page, window, cx| {
            window.activate_window();
            window.focus(&page.editor_focus(cx).unwrap(), cx);
        });
        cx.run_until_parked();
        page.update_in(cx, |page, window, cx| {
            assert!(page.editor_focus(cx).unwrap().is_focused(window));
            window.focus(&page.focus, cx);
        });
        cx.run_until_parked();
    }

    /// A field reopened with its draft, its value changed since: leaving it
    /// saves nothing, touched or not. Enter saves it, Esc drops it.
    #[gpui::test]
    fn a_kept_field_left_never_overwrites_a_newer_value(cx: &mut gpui::TestAppContext) {
        for (n, key, saved) in [(91, "enter", "Acta SAS"), (92, "escape", "Beta")] {
            let (db, _dir) = temp_db();
            let id = nth(&db, n);
            keep_field(&db, id, Field::Company, "Acta");
            set_company(&db, id, "Beta");
            let drawn = draw(cx, &db, id, (1180., 840.));
            let page = drawn.page.clone();
            let cx = drawn.cx;
            pass_through(&page, cx);
            page.read_with(cx, |page, cx| {
                assert_eq!(page.typed_field(cx).as_deref(), Some("Acta"));
            });
            assert_eq!(company(&db, id).as_deref(), Some("Beta"));
            page.update_in(cx, |page, window, cx| {
                page.type_in_field("Acta SAS", window, cx)
            });
            pass_through(&page, cx);
            page.read_with(cx, |page, cx| {
                assert_eq!(page.typed_field(cx).as_deref(), Some("Acta SAS"));
            });
            assert_eq!(company(&db, id).as_deref(), Some("Beta"));
            page.update_in(cx, |page, window, cx| {
                window.focus(&page.editor_focus(cx).unwrap(), cx);
            });
            cx.run_until_parked();
            cx.simulate_keystrokes(key);
            wait_for_drafts(cx);
            page.read_with(cx, |page, _| assert!(page.edit.is_none()));
            assert_eq!(company(&db, id).as_deref(), Some(saved));
            assert_eq!(drafts_of(&db, id), []);
        }
    }

    /// A field opened and left with nothing typed, its value changed
    /// meanwhile, closes and saves nothing.
    #[gpui::test]
    fn a_field_only_looked_at_saves_nothing(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = temp_db();
        let id = nth(&db, 93);
        let drawn = draw(cx, &db, id, (1180., 840.));
        let page = drawn.page.clone();
        let cx = drawn.cx;
        page.update_in(cx, |page, window, cx| {
            page.start_edit(Field::Company, window, cx)
        });
        set_company(&db, id, "Beta");
        page.update(cx, |page, cx| page.reload(cx));
        cx.run_until_parked();
        pass_through(&page, cx);
        page.read_with(cx, |page, _| assert!(page.edit.is_none()));
        assert_eq!(company(&db, id).as_deref(), Some("Beta"));
    }

    /// Two fields have a draft: the second opens with its own, and what
    /// closes one leaves the other's.
    #[gpui::test]
    fn each_field_opens_with_its_own_draft(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = temp_db();
        let id = nth(&db, 94);
        keep_field(&db, id, Field::JobTitle, "Engineer");
        keep_field(&db, id, Field::Company, "Acta");
        let drawn = draw(cx, &db, id, (1180., 840.));
        let page = drawn.page.clone();
        let cx = drawn.cx;
        let typed = |cx: &mut gpui::VisualTestContext| {
            page.read_with(cx, |page, cx| page.typed_field(cx).unwrap())
        };
        assert_eq!(typed(cx), "Engineer");
        page.update_in(cx, |page, window, cx| {
            page.start_edit(Field::Company, window, cx)
        });
        cx.run_until_parked();
        assert_eq!(typed(cx), "Acta");
        assert_eq!(drafts_of(&db, id).len(), 2);
        cx.simulate_keystrokes("escape");
        wait_for_drafts(cx);
        let kept = drafts_of(&db, id);
        assert_eq!(kept.len(), 1);
        assert_eq!(kept[0].0, field_key(id, Field::JobTitle));
        page.update_in(cx, |page, window, cx| {
            page.start_edit(Field::JobTitle, window, cx)
        });
        cx.run_until_parked();
        assert_eq!(typed(cx), "Engineer");
    }

    /// The address asked for again while it is open keeps what it holds.
    #[gpui::test]
    fn an_open_address_is_not_opened_again(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = temp_db();
        let id = nth(&db, 95);
        let drawn = draw(cx, &db, id, (1180., 840.));
        let page = drawn.page.clone();
        page.update_in(drawn.cx, |page, window, cx| {
            page.start_address(window, cx);
            page.type_address("Formal.", window, cx);
            page.start_address(window, cx);
            let address = page.address.as_ref().unwrap();
            assert_eq!(address.read(cx).value(), "Formal.");
        });
    }

    /// A field and the address both reopened with their drafts: Esc closes
    /// the one with the keyboard, else the field, and keeps the other's.
    #[gpui::test]
    fn esc_closes_the_editor_with_the_keyboard(cx: &mut gpui::TestAppContext) {
        for (n, on_address, on_field) in [(96, true, false), (97, false, true), (98, false, false)]
        {
            let (db, _dir) = temp_db();
            let id = nth(&db, n);
            keep_field(&db, id, Field::Company, "Acta");
            let address_key = format!("draft.{id}.address");
            db.lock()
                .set_local_value(&address_key, Some("Formal."))
                .unwrap();
            let drawn = draw(cx, &db, id, (1180., 840.));
            let page = drawn.page.clone();
            let cx = drawn.cx;
            page.update_in(cx, |page, window, cx| {
                window.activate_window();
                assert_eq!(page.address_key(), address_key);
                let edit = page.edit.as_ref().unwrap().input.read(cx).focus_handle(cx);
                let address = page.address.as_ref().unwrap().read(cx).focus_handle(cx);
                let at = match (on_address, on_field) {
                    (true, _) => address,
                    (_, true) => edit,
                    _ => page.focus.clone(),
                };
                window.focus(&at, cx);
            });
            cx.run_until_parked();
            cx.simulate_keystrokes("escape");
            wait_for_drafts(cx);
            page.update_in(cx, |page, window, _| {
                assert_eq!(page.edit.is_some(), on_address);
                assert_eq!(page.address.is_some(), !on_address);
                assert!(page.focus.is_focused(window));
            });
            let kept: Vec<_> = drafts_of(&db, id).into_iter().map(|d| d.0).collect();
            let other = match on_address {
                true => field_key(id, Field::Company),
                false => address_key,
            };
            assert_eq!(kept, [other]);
            cx.simulate_keystrokes("escape");
            wait_for_drafts(cx);
            page.read_with(cx, |page, _| assert!(!page.editing()));
            assert_eq!(drafts_of(&db, id), []);
        }
    }

    /// An address draft another page left since this one loaded is shown
    /// when the address opens, and Esc drops it.
    #[gpui::test]
    fn the_address_opens_with_a_draft_left_since(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = temp_db();
        let id = nth(&db, 99);
        let drawn = draw(cx, &db, id, (1180., 840.));
        let page = drawn.page.clone();
        let cx = drawn.cx;
        let ws = page.read_with(cx, |page, _| page.ws.clone());
        let other = cx.update(|_, cx| cx.new(|cx| ContactPage::new(ws, id, cx)));
        cx.run_until_parked();
        other.update_in(cx, |other, window, cx| {
            other.start_address(window, cx);
            other.type_address("Formal.", window, cx);
        });
        wait_for_drafts(cx);
        drop(other);
        page.update_in(cx, |page, window, cx| page.start_address(window, cx));
        cx.run_until_parked();
        page.read_with(cx, |page, cx| {
            let address = page.address.as_ref().unwrap();
            assert_eq!(address.read(cx).value(), "Formal.");
        });
        cx.simulate_keystrokes("escape");
        wait_for_drafts(cx);
        assert_eq!(drafts_of(&db, id), []);
    }

    /// A page still open on a contact gone for good leaves no draft of it,
    /// neither one being written nor one typed after.
    #[gpui::test]
    fn a_contact_gone_for_good_leaves_no_draft(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = temp_db();
        let id = nth(&db, 96);
        let drawn = draw(cx, &db, id, (1180., 840.));
        let page = drawn.page.clone();
        let cx = drawn.cx;
        let type_both = |cx: &mut gpui::VisualTestContext, typed: &str| {
            page.update_in(cx, |page, window, cx| {
                page.type_in_field(typed, window, cx);
                page.type_address(typed, window, cx);
            });
        };
        page.update_in(cx, |page, window, cx| {
            page.start_edit(Field::Company, window, cx);
            page.start_address(window, cx);
        });
        cx.run_until_parked();
        page.update(cx, |page, cx| contacts_page::delete(&page.ws, id, cx));
        cx.run_until_parked();
        type_both(cx, "Kept");
        wait_for_drafts(cx);
        assert_eq!(drafts_of(&db, id).len(), 2, "in the trash");
        db.lock().trash_purge(&[Record::Contact(id)]).unwrap();
        // Before the page knows, then after.
        type_both(cx, "Being written");
        page.update(cx, |page, cx| page.reload(cx));
        wait_for_drafts(cx);
        page.read_with(cx, |page, _| assert!(page.purged && page.edit.is_some()));
        assert_eq!(drafts_of(&db, id), []);
        type_both(cx, "Typed after");
        wait_for_drafts(cx);
        assert_eq!(drafts_of(&db, id), []);
    }

    /// The keyboard stays on its row's record when others come before it, in
    /// the order the regions and the stacked page give the rows.
    #[gpui::test]
    fn the_keyboard_stays_on_its_record(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = temp_db();
        let id = seeded(&db);
        for size in [(1180., 840.), (700., 840.)] {
            let drawn = draw(cx, &db, id, size);
            let page = drawn.page.clone();
            let cx = drawn.cx;
            let on = |cx: &mut gpui::VisualTestContext| {
                page.update_in(cx, |page, window, _| {
                    let at = page.row_focus.iter().position(|h| h.is_focused(window));
                    page.row_keys[at.unwrap()]
                })
            };
            let topic = page.update_in(cx, |page, window, cx| {
                let is_topic = |r: &Record| matches!(r, Record::Topic(_));
                let at = page.row_keys.iter().position(is_topic).unwrap();
                window.focus(&page.row_focus[at], cx);
                page.row_keys[at]
            });
            ask(&db, id, "Is it late?");
            page.update(cx, |page, cx| page.reload(cx));
            cx.run_until_parked();
            assert_eq!(on(cx), topic, "{size:?}");
        }
    }
}
