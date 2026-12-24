//! The vault's pages (components-vault.md 5): the Vault page, a table of
//! entries with a reader, of all projects or of one project; and an
//! entry's page, its properties and its secrets. One view draws both,
//! fitted to its page group (layout.md 4.2.2) or stacked.
//!
//! Sealed values come only through the workspace's vault side (Reveal,
//! Copy) or straight into the store from an input (Set..., Change...,
//! Paste .env); a typed secret is never kept as a draft.

mod access;
mod actions;
mod file;

use std::cell::RefCell;
use std::rc::Rc;

use acta_core::model::{Author, ContactLevel, ProjectId, Record, VaultEntryId};
use acta_core::vault::{
    self as v, PROP_ENGINE, PROP_HOST, PROP_PORT, PROP_PROTOCOL, SecretField, SecretValue,
    VaultEntry, VaultEntryPatch, VaultKind,
};
use acta_ui::component::input::{Input, InputEvent, InputState, Textarea, TextareaState};
use gpui::prelude::FluentBuilder as _;
use gpui::{
    AnyElement, App, AppContext as _, Context, Entity, EventEmitter, FocusHandle, Focusable,
    InteractiveElement, IntoElement, KeyDownEvent, ListAlignment, ListState, ParentElement, Render,
    SharedString, StatefulInteractiveElement, Styled, Subscription, Task, Window, div,
};

use crate::commands::Command;
use crate::contacts_model::level_name;
use crate::i18n::{Arg, Key, Locale, text, tr};
use crate::icons::{Icon, icon};
use crate::page_state::{self, PageLoad};
use crate::record_page::PageEvent;
use crate::route::Route;
use crate::settings;
use crate::theme::{RADIUS_SM, Tokens};
use crate::type_scale;
use crate::ui::{self, Variant};
use crate::vault_model::{self as vm, SecretRow};
use crate::vault_popover::{
    FieldEdit, FieldEditor, FieldEditorEvent, GeneratorEvent, GeneratorView,
};
use crate::workspace::Workspace;
use crate::zoom::px;

/// The table's last two columns; with the gap between them, the room of
/// "Clears in 28 s".
const ACCESS_COL: f32 = 88.;
const USED_COL: f32 = 72.;

/// What the page shows.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Scope {
    /// The Vault page: every entry (`None`) or a project's.
    List(Option<ProjectId>),
    Entry(VaultEntryId),
}

/// A row of a secret row's width: the wide form from 560.
const WIDE_FROM: f32 = 560.;
/// The masked value: always 12 bullets, whatever the length.
const BULLETS: &str = "\u{2022}\u{2022}\u{2022}\u{2022}\u{2022}\u{2022}\u{2022}\u{2022}\u{2022}\u{2022}\u{2022}\u{2022}";

/// What an open one-line editor changes.
#[derive(Clone, Debug, PartialEq, Eq)]
enum Target {
    Title,
    Username,
    /// A template's public row (`host`, `port`, `database`).
    Prop(&'static str),
    /// A public custom field's value, by uuid.
    Field(String),
    /// A new site.
    Site,
    /// A new host for HTTPS requests (Claude Code access).
    Host,
    /// A sealed value (Set..., Change...).
    Secret(SecretField),
}

/// What an editor types in.
#[derive(Clone)]
enum EditInput {
    Line(Entity<InputState>),
    /// A secret note: several lines, never masked.
    Note(Entity<TextareaState>),
}

impl EditInput {
    fn value(&self, cx: &App) -> String {
        match self {
            Self::Line(s) => s.read(cx).value().to_string(),
            Self::Note(s) => s.read(cx).value().to_string(),
        }
    }

    fn focus_handle(&self, cx: &App) -> FocusHandle {
        match self {
            Self::Line(s) => s.read(cx).focus_handle(cx),
            Self::Note(s) => s.read(cx).focus_handle(cx),
        }
    }
}

struct Edit {
    entry: VaultEntryId,
    target: Target,
    input: EditInput,
    error: Option<String>,
    /// "Generate...": the generator open under its button.
    generator: Option<(Entity<GeneratorView>, Subscription)>,
    _sub: Subscription,
}

/// What an unlock was asked for: done once the vault is open.
type Pending = Box<dyn FnOnce(&mut VaultPage, &mut Window, &mut Context<VaultPage>)>;

/// A row of the Vault page's table, top to bottom.
#[derive(Clone, Copy, Debug, PartialEq)]
enum TableRow {
    /// The help line above the table.
    Help,
    /// Nothing matches the search.
    NoMatch,
    /// The column labels.
    Columns,
    /// A level's header, with how many entries it lists.
    Group(ContactLevel, usize),
    Entry(VaultEntryId),
}

/// The columns the table draws at its width.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
struct TableCols {
    /// From 760 Username and Hosts are columns; under it they fold into
    /// the title cell.
    wide: bool,
    /// A column empty in every row is not drawn.
    user: bool,
    host: bool,
}

/// The rows of `groups` (the entries matching the search, by level); one
/// level alone has no header.
fn table_rows(groups: &[(ContactLevel, Vec<&VaultEntry>)]) -> Vec<TableRow> {
    let mut rows = vec![TableRow::Help];
    if groups.is_empty() {
        rows.push(TableRow::NoMatch);
        return rows;
    }
    rows.push(TableRow::Columns);
    for (level, entries) in groups {
        if groups.len() > 1 {
            rows.push(TableRow::Group(*level, entries.len()));
        }
        rows.extend(entries.iter().map(|e| TableRow::Entry(e.id)));
    }
    rows
}

/// The open menu.
#[derive(Clone, Debug, PartialEq, Eq)]
enum Menu {
    /// New entry: the kinds, for the page's level or a group's.
    New(Option<ContactLevel>),
    /// An entry's Kind row.
    Kind(VaultEntryId),
    /// A database's engine.
    Engine(VaultEntryId),
    /// A secret row's field menu.
    Field(VaultEntryId, SecretField),
    /// A public row's, by the field's uuid.
    Public(VaultEntryId, String),
    /// The Secrets header's `plus`.
    Plus(VaultEntryId),
    /// The entry menu (the title's or the reader's `ellipsis`).
    Entry(VaultEntryId),
}

/// The variables a paste read, waiting for "Add variables".
struct EnvPreview {
    entry: VaultEntryId,
    read: v::EnvRead,
    /// The file it was read from; none for a paste.
    source: Option<std::path::PathBuf>,
}

pub struct VaultPage {
    ws: Entity<Workspace>,
    pub scope: Scope,
    entries: Vec<VaultEntry>,
    load: PageLoad,
    /// The table's rows and columns as last drawn, and its list (fitted):
    /// only the rows in view are drawn.
    rows: Vec<TableRow>,
    cols: TableCols,
    list: ListState,
    /// The zoom, Text size and language the list's rows were measured at.
    list_key: String,
    /// The entry page's entry went to the trash.
    gone: bool,
    /// The entry just made, its title still open: `Esc` takes it back.
    fresh: Option<VaultEntryId>,
    /// The Vault page draws its reader beside the table.
    reader: bool,
    /// The reader's entry (the Vault page).
    selected: Option<VaultEntryId>,
    search: Entity<InputState>,
    fit: Rc<RefCell<ui::fitted::FitState>>,
    edit: Option<Edit>,
    menu: Option<Menu>,
    menu_anchor: crate::menu::AnchorBounds,
    preview: Option<EnvPreview>,
    /// The field editor, under what opened it.
    field_editor: Option<(Entity<FieldEditor>, Subscription)>,
    /// What waits for the unlock just asked, and the last unlock that was
    /// over as last seen.
    pending: Option<Pending>,
    seen_over: u64,
    /// A certificate's file, or a server's key, on its way in or out.
    file: file::FileSide,
    /// A line under the Secrets header (a paste that found nothing).
    notice: Option<String>,
    /// The entry page's activity (Activity region).
    activity: access::Activity,
    /// The help line's "Details" is unfolded.
    help_open: bool,
    /// The vault's lock epoch last seen: a lock or unlock drops an open
    /// sealed editor and a `.env` preview, which hold values.
    seen_epoch: u64,
    focus: FocusHandle,
    /// Around the dialog over the page, and which one was drawn last.
    modal: FocusHandle,
    modal_was: Option<Modal>,
    /// The input of an editor that closed under the keyboard: the next
    /// frame gives it back to the page.
    left: Option<FocusHandle>,
    seen_revision: u64,
    _load: Task<()>,
    _subs: Vec<Subscription>,
}

impl EventEmitter<PageEvent> for VaultPage {}

impl Focusable for VaultPage {
    fn focus_handle(&self, cx: &App) -> FocusHandle {
        match self.scope {
            Scope::List(_) if !self.entries.is_empty() => self.search.read(cx).focus_handle(cx),
            _ => self.focus.clone(),
        }
    }
}

impl VaultPage {
    pub fn new(
        ws: Entity<Workspace>,
        scope: Scope,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let locale = settings::locale(cx);
        let search =
            cx.new(|cx| InputState::new(window, cx).placeholder(text(locale, Key::VaultSearch)));
        let subs = vec![
            cx.observe_in(&ws, window, |page, ws, window, cx| {
                let revision = ws.read(cx).revision;
                if revision != page.seen_revision {
                    page.seen_revision = revision;
                    page.reload(cx);
                }
                let epoch = ws.read(cx).vault.lock.epoch;
                if epoch != page.seen_epoch {
                    page.seen_epoch = epoch;
                    page.vault_turned(cx);
                }
                let over = ws.read(cx).vault.unlock_over;
                if over != page.seen_over {
                    page.seen_over = over;
                    // Cancelled: what waited is dropped.
                    if let Some(then) = page.pending.take()
                        && page.unlocked(cx)
                        && ws.read(cx).vault.unlock_done
                    {
                        then(page, window, cx);
                    }
                }
                cx.notify();
            }),
            cx.subscribe_in(&search, window, |page, _, event: &InputEvent, _, cx| {
                if matches!(event, InputEvent::Change) {
                    // The selection goes to the first listed row once
                    // there is one again (Empty states, search).
                    let query = page.search.read(cx).value().to_string();
                    let first = page.listed(&query, cx).first().map(|e| e.id);
                    if page
                        .selected
                        .is_none_or(|s| !page.listed(&query, cx).iter().any(|e| e.id == s))
                        && let Some(first) = first
                    {
                        page.select(first, cx);
                    }
                    cx.notify();
                }
            }),
            // The days left before a certificate ends.
            cx.observe_global::<crate::due::Today>(|_, cx| cx.notify()),
            // A revealed value masks when Acta's window stops being the
            // active window (Reveal).
            cx.observe_window_activation(window, |page, window, cx| {
                if !window.is_window_active() {
                    page.ws.update(cx, |ws, cx| ws.vault_hide(cx));
                }
            }),
        ];
        let mut page = Self {
            ws: ws.clone(),
            scope,
            entries: Vec::new(),
            load: PageLoad::new(),
            rows: Vec::new(),
            cols: TableCols::default(),
            list: ListState::new(0, ListAlignment::Top, gpui::px(400.)),
            list_key: String::new(),
            gone: false,
            fresh: None,
            reader: false,
            selected: None,
            search,
            fit: Default::default(),
            edit: None,
            menu: None,
            menu_anchor: Default::default(),
            preview: None,
            field_editor: None,
            pending: None,
            seen_over: ws.read(cx).vault.unlock_over,
            file: Default::default(),
            notice: None,
            activity: Default::default(),
            help_open: false,
            seen_epoch: ws.read(cx).vault.lock.epoch,
            focus: cx.focus_handle(),
            modal: cx.focus_handle(),
            modal_was: None,
            left: None,
            seen_revision: 0,
            _load: Task::ready(()),
            _subs: subs,
        };
        page.reload(cx);
        page
    }

    /// The tab's and the breadcrumb's title: the entry's.
    pub fn title(&self) -> Option<(VaultKind, String)> {
        match self.scope {
            Scope::Entry(_) => self.entries.first().map(|e| (e.kind, e.title.clone())),
            Scope::List(_) => None,
        }
    }

    fn reload(&mut self, cx: &mut Context<Self>) {
        self.load.begin(cx);
        let scope = self.scope;
        let task = query(&self.ws.read(cx).db, scope, cx);
        self.reload_activity(cx);
        self._load = cx.spawn(async move |page, cx| {
            let loaded = task.await;
            let _ = page.update(cx, |page, cx| {
                match loaded {
                    Err(acta_core::Error::NotFound(_)) => {
                        page.load.answer("vault", Ok(()));
                        // What was typed or revealed goes with its entry.
                        if !std::mem::replace(&mut page.gone, true) {
                            page.close_editor(cx);
                            page.preview = None;
                            page.menu = None;
                            page.pending = None;
                            page.forget_file();
                            page.ws.update(cx, |ws, cx| ws.vault_hide(cx));
                        }
                    }
                    loaded => {
                        if let Some(entries) = page.load.answer("vault", loaded) {
                            page.entries = entries;
                            page.gone = false;
                        }
                    }
                }
                if matches!(page.scope, Scope::List(_))
                    && page
                        .selected
                        .is_none_or(|s| !page.entries.iter().any(|e| e.id == s))
                {
                    let query = page.search.read(cx).value().to_string();
                    let first = page.listed(&query, cx).first().map(|e| e.id);
                    page.show(first, cx);
                }
                cx.notify();
            });
        });
    }

    fn entry(&self, id: VaultEntryId) -> Option<&VaultEntry> {
        self.entries.iter().find(|e| e.id == id)
    }

    /// The listed rows, in the table's order.
    fn listed(&self, query: &str, cx: &App) -> Vec<&VaultEntry> {
        let Scope::List(project) = self.scope else {
            return Vec::new();
        };
        let projects = &self.ws.read(cx).projects;
        let matching: Vec<VaultEntry> = self
            .entries
            .iter()
            .filter(|e| vm::matches(e, query))
            .cloned()
            .collect();
        let order: Vec<VaultEntryId> = vm::groups(&matching, project, projects)
            .into_iter()
            .flat_map(|(_, rows)| rows.into_iter().map(|e| e.id))
            .collect();
        order.iter().filter_map(|id| self.entry(*id)).collect()
    }

    /// The reader's entry moves: a revealed value masks and an open
    /// editor closes without keeping its text (Switching entries).
    fn select(&mut self, id: VaultEntryId, cx: &mut Context<Self>) {
        if self.selected == Some(id) {
            return;
        }
        self.show(Some(id), cx);
        self.ws.update(cx, |ws, _| ws.vault_used());
    }

    /// The reader's entry becomes `id`, by the person or because the one it
    /// showed went: nothing of the previous entry stays, a value typed or
    /// revealed least of all.
    fn show(&mut self, id: Option<VaultEntryId>, cx: &mut Context<Self>) {
        let had = self.selected.is_some();
        self.selected = id;
        self.fit.borrow_mut().scroll_to_top("vault.reader");
        self.close_editor(cx);
        self.menu = None;
        self.preview = None;
        self.notice = None;
        // What waited for an unlock was asked of that entry.
        self.pending = None;
        self.forget_file();
        if had {
            self.ws.update(cx, |ws, cx| ws.vault_hide(cx));
        }
        cx.notify();
    }

    /// The open editor's focus, in the reader or on an entry's page.
    pub fn editor_focus(&self, cx: &App) -> Option<FocusHandle> {
        Some(self.edit.as_ref()?.input.focus_handle(cx))
    }

    /// "New vault entry" from the palette or the File menu: the Kind menu
    /// under the toolbar's New entry.
    pub fn open_new_menu(&mut self, cx: &mut Context<Self>) {
        self.menu = Some(Menu::New(None));
        cx.notify();
    }

    fn close_editor(&mut self, cx: &App) {
        // The input goes with its text: a sealed editor keeps no draft.
        if let Some(edit) = self.edit.take() {
            self.left = Some(match &edit.generator {
                Some((g, _)) => g.read(cx).focus_handle(cx),
                None => edit.input.focus_handle(cx),
            });
        }
        // The field editor holds a value too.
        if let Some((editor, _)) = self.field_editor.take() {
            self.left = Some(editor.read(cx).around.clone());
        }
    }

    fn unlocked(&self, cx: &App) -> bool {
        self.ws.read(cx).vault.lock.is_unlocked()
    }

    /// Does `then` with the vault unlocked: now, or after the unlock it
    /// asks for. A cancelled unlock drops it, with any value it holds.
    fn when_unlocked(
        &mut self,
        then: impl FnOnce(&mut Self, &mut Window, &mut Context<Self>) + 'static,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.menu = None;
        if self.unlocked(cx) {
            then(self, window, cx);
        } else {
            self.pending = Some(Box::new(then));
            self.run(Command::VaultUnlock, cx);
        }
        cx.notify();
    }

    fn run(&self, command: Command, cx: &mut Context<Self>) {
        cx.emit(PageEvent::Run(command));
    }

    // ---- writes ----

    /// "New entry": an entry of `kind` at `level`, else the page's, opened
    /// with its title to type.
    fn create(&mut self, kind: VaultKind, level: Option<ContactLevel>, cx: &mut Context<Self>) {
        self.menu = None;
        let level = level.unwrap_or(match self.scope {
            Scope::List(Some(p)) => ContactLevel::Project(p),
            _ => ContactLevel::All,
        });
        let title = text(settings::locale(cx), vm::kind_key(kind));
        let task = self.ws.update(cx, |ws, cx| {
            ws.write(cx, Key::ErrorSave, move |store| {
                store.create_vault_entry(&title, kind, level, Author::Human)
            })
        });
        cx.spawn(async move |page, cx| {
            if let Ok(id) = task.await {
                let _ = page.update(cx, |_, cx| {
                    crate::vault_page::NEW_ENTRY.with(|n| n.set(Some(id)));
                    cx.emit(PageEvent::Open(Route::VaultEntry(id)));
                });
            }
        })
        .detach();
    }

    fn patch(&mut self, id: VaultEntryId, patch: VaultEntryPatch, cx: &mut Context<Self>) {
        self.ws.update(cx, |ws, cx| {
            ws.write_vault_entry(id, cx, move |store| {
                store.update_vault_entry(id, patch, Author::Human)
            })
            .detach()
        });
    }

    /// A template's public row: set, changed or removed (empty).
    fn set_prop(
        &mut self,
        id: VaultEntryId,
        name: &'static str,
        value: String,
        cx: &mut Context<Self>,
    ) {
        let current = self
            .entry(id)
            .and_then(|e| e.prop(name))
            .map(|f| f.uuid.clone());
        self.ws.update(cx, |ws, cx| {
            ws.write_vault_entry(id, cx, move |store| {
                match (current, value.trim().is_empty()) {
                    (Some(uuid), true) => store.delete_vault_field(id, &uuid, Author::Human),
                    (Some(uuid), false) => {
                        store.update_vault_field(id, &uuid, None, Some(value.trim()), Author::Human)
                    }
                    (None, true) => Ok(()),
                    (None, false) => store
                        .add_vault_field(id, name, value.trim(), Author::Human)
                        .map(|_| ()),
                }
            })
            .detach()
        });
    }

    fn delete(&mut self, id: VaultEntryId, cx: &mut Context<Self>) {
        self.menu = None;
        self.ws
            .update(cx, |ws, cx| ws.delete(Record::VaultEntry(id), None, cx));
    }

    /// Reveal or hide, Copy: they unlock the vault first.
    pub fn reveal(
        &mut self,
        id: VaultEntryId,
        field: SecretField,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.when_unlocked(
            move |page, _, cx| {
                let owner = cx.entity_id();
                page.ws
                    .update(cx, |ws, cx| ws.vault_reveal(id, field, owner, cx));
            },
            window,
            cx,
        );
    }

    /// The vault locked or unlocked: an open sealed editor closes without
    /// its text and a `.env` preview goes with its values.
    fn vault_turned(&mut self, cx: &mut Context<Self>) {
        let unlocked = self.unlocked(cx);
        // A rename or a public field needs no key: it stays.
        let sealed_field = self
            .field_editor
            .as_ref()
            .is_some_and(|(f, _)| f.read(cx).holds_secret());
        if sealed_field
            || matches!(
                self.edit.as_ref().map(|e| &e.target),
                Some(Target::Secret(_))
            )
        {
            self.close_editor(cx);
        } else if let Some((editor, _)) = &self.field_editor {
            editor.update(cx, |f, cx| f.set_unlocked(unlocked, cx));
        }
        self.preview = None;
        if !unlocked {
            self.file_locked();
        }
    }

    fn copy(
        &mut self,
        id: VaultEntryId,
        field: SecretField,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.when_unlocked(
            // The row's "Clears in" line is on screen: no toast.
            move |page, _, cx| {
                page.ws
                    .update(cx, |ws, cx| ws.vault_copy(id, field, false, cx))
            },
            window,
            cx,
        );
    }

    /// A write that seals or opens a value, once unlocked: a step of `undo`,
    /// the entry. None for Make readable, which nothing takes back once the
    /// value could be read.
    fn write_sealed(
        &mut self,
        undo: Option<VaultEntryId>,
        write: impl FnOnce(&v::UnlockedVault, &mut acta_core::store::Store) -> acta_core::Result<()>
        + Send
        + 'static,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.when_unlocked(
            move |page, _, cx| {
                let Some(key) = page.ws.read(cx).vault.lock.key() else {
                    return;
                };
                page.ws.update(cx, |ws, cx| {
                    ws.vault_used();
                    match undo {
                        Some(id) => ws
                            .write_vault_entry(id, cx, move |store| write(&key, store))
                            .detach(),
                        None => {
                            ws.write_detached(cx, Key::ErrorSave, move |store| write(&key, store))
                        }
                    }
                });
            },
            window,
            cx,
        );
    }

    fn clear_value(
        &mut self,
        id: VaultEntryId,
        field: SecretField,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if field == SecretField::File {
            self.clear_file(id, cx);
            return;
        }
        self.write_sealed(
            Some(id),
            move |key, store| key.set_secret(store, id, &field, None, Author::Human),
            window,
            cx,
        );
    }

    // ---- custom fields ----

    /// The rows of a region change by the person's act: the page's grid
    /// gives them their height (layout.md 4.2.2).
    fn rows_changed(&mut self) {
        if matches!(self.scope, Scope::Entry(_)) {
            let mut fit = self.fit.borrow_mut();
            fit.rows_changed("vault_entry.properties");
            fit.rows_changed("vault_entry.secrets");
            fit.rows_changed("vault_entry.access");
        }
    }

    fn open_field_editor(
        &mut self,
        id: VaultEntryId,
        edit: FieldEdit,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.menu = None;
        self.edit = None;
        let Some(e) = self.entry(id).cloned() else {
            return;
        };
        let unlocked = self.unlocked(cx);
        let editor = cx.new(|cx| FieldEditor::new(&e, edit, unlocked, window, cx));
        let sub = cx.subscribe_in(
            &editor,
            window,
            |page, _, event: &FieldEditorEvent, window, cx| match event {
                FieldEditorEvent::Save => page.save_field(window, cx),
                FieldEditorEvent::Close => page.close_field_editor(window, cx),
                FieldEditorEvent::Used => page.ws.update(cx, |ws, _| ws.vault_used()),
            },
        );
        self.field_editor = Some((editor, sub));
        cx.notify();
    }

    fn modal(&self) -> Option<Modal> {
        if self.preview.is_some() {
            Some(Modal::Env)
        } else if self.file.ask.is_some() {
            Some(Modal::Password)
        } else {
            self.file.env.as_ref().map(|_| Modal::EnvDone)
        }
    }

    /// `Tab` over a dialog: its next control, never one of the page's.
    fn focus_in_modal(&mut self, next: bool, window: &mut Window, cx: &mut Context<Self>) {
        let from = window.focused(cx);
        // The page's own stops are passed over, then the order wraps.
        for _ in 0..1000 {
            if next {
                window.focus_next(cx);
            } else {
                window.focus_prev(cx);
            }
            if self.modal.contains_focused(window, cx) {
                return;
            }
        }
        window.focus(&from.unwrap_or_else(|| self.focus.clone()), cx);
    }

    fn close_field_editor(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if let Some((editor, _)) = self.field_editor.take() {
            // The press that closed it may have gone to a dialog's input:
            // what is typed next belongs there.
            if editor.read(cx).around.contains_focused(window, cx) {
                window.focus(&self.focus, cx);
            }
            cx.notify();
        }
    }

    fn save_field(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some((editor, _)) = self.field_editor.take() else {
            return;
        };
        window.focus(&self.focus, cx);
        let (id, edit, secret, name, value) = {
            let f = editor.read(cx);
            (f.entry, f.edit.clone(), f.secret, f.name(cx), f.value(cx))
        };
        match edit {
            FieldEdit::Rename(uuid) => self.ws.update(cx, |ws, cx| {
                ws.write_vault_entry(id, cx, move |store| {
                    store.update_vault_field(id, &uuid, Some(&name), None, Author::Human)
                })
                .detach()
            }),
            FieldEdit::Add { .. } if secret => self.write_sealed(
                Some(id),
                move |key, store| {
                    key.add_secret_field(store, id, &name, &value, Author::Human)
                        .map(|_| ())
                },
                window,
                cx,
            ),
            FieldEdit::Add { .. } => self.ws.update(cx, |ws, cx| {
                ws.write_vault_entry(id, cx, move |store| {
                    store
                        .add_vault_field(id, &name, value.expose().trim(), Author::Human)
                        .map(|_| ())
                })
                .detach()
            }),
        }
        self.rows_changed();
        cx.notify();
    }

    fn delete_field(&mut self, id: VaultEntryId, uuid: String, cx: &mut Context<Self>) {
        self.menu = None;
        self.ws.update(cx, |ws, cx| {
            ws.vault_hide(cx);
            ws.write_vault_entry(id, cx, move |store| {
                store.delete_vault_field(id, &uuid, Author::Human)
            })
            .detach()
        });
        self.rows_changed();
        cx.notify();
    }

    /// "Make secret": nothing to confirm, the value is only better kept.
    fn make_secret(
        &mut self,
        id: VaultEntryId,
        uuid: String,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.write_sealed(
            Some(id),
            move |key, store| key.make_secret(store, id, &uuid, Author::Human),
            window,
            cx,
        );
        self.rows_changed();
    }

    /// "Make readable...": confirmed, since nothing takes back a value that
    /// could be read.
    fn make_readable(&mut self, id: VaultEntryId, uuid: String, cx: &mut Context<Self>) {
        self.menu = None;
        let locale = settings::locale(cx);
        let Some(name) = self
            .entry(id)
            .and_then(|e| e.fields.iter().find(|f| f.uuid == uuid))
            .map(|f| f.name.clone())
        else {
            return;
        };
        let me = cx.entity().downgrade();
        cx.emit(PageEvent::Confirm(crate::dialogs::Confirm {
            title: tr(
                locale,
                Key::VaultUnsealTitle,
                &[("field", Arg::Text(&name))],
            ),
            body: text(locale, Key::VaultUnsealBody),
            confirm: text(locale, Key::VaultUnsealConfirm),
            on_confirm: crate::palette::OnPick::new(move |_, window, cx| {
                let uuid = uuid.clone();
                let _ = me.update(cx, |page, cx| {
                    page.write_sealed(
                        None,
                        move |key, store| key.make_readable(store, id, &uuid, Author::Human),
                        window,
                        cx,
                    );
                    page.rows_changed();
                });
            }),
        }));
        cx.notify();
    }

    // ---- editors ----

    fn open_editor(
        &mut self,
        id: VaultEntryId,
        target: Target,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.menu = None;
        self.field_editor = None;
        if let Target::Secret(_) = target
            && !self.unlocked(cx)
        {
            self.when_unlocked(
                move |page, window, cx| page.open_editor(id, target, window, cx),
                window,
                cx,
            );
            return;
        }
        let locale = settings::locale(cx);
        let e = self.entry(id);
        let (value, placeholder, masked) = match &target {
            Target::Title => (
                e.map(|e| e.title.clone()).unwrap_or_default(),
                e.map(|e| text(locale, vm::placeholder_key(e.kind))),
                false,
            ),
            Target::Username => (
                e.and_then(|e| e.username.clone()).unwrap_or_default(),
                None,
                false,
            ),
            Target::Prop(name) => (
                e.and_then(|e| e.prop(name))
                    .and_then(|f| f.value.clone())
                    .unwrap_or_default(),
                (*name == PROP_HOST).then(|| text(locale, Key::VaultHostPlaceholder)),
                false,
            ),
            Target::Field(uuid) => (
                e.and_then(|e| e.fields.iter().find(|f| &f.uuid == uuid))
                    .and_then(|f| f.value.clone())
                    .unwrap_or_default(),
                None,
                false,
            ),
            Target::Site => (
                String::new(),
                Some(text(locale, Key::VaultSitePlaceholder)),
                false,
            ),
            Target::Host => (
                String::new(),
                Some(text(locale, Key::VaultHostPlaceholder)),
                false,
            ),
            Target::Secret(field) => (
                String::new(),
                (*field == SecretField::Totp).then(|| text(locale, Key::VaultTotpPlaceholder)),
                true,
            ),
        };
        if target == Target::Secret(SecretField::Note) {
            self.open_note(id, window, cx);
            return;
        }
        let input = cx.new(|cx| {
            let mut s = InputState::new(window, cx).masked(masked);
            if let Some(p) = placeholder {
                s = s.placeholder(p);
            }
            s.default_value(value)
        });
        input.update(cx, |s, cx| {
            s.focus(window, cx);
            s.select_all(window, cx);
        });
        let sub = cx.subscribe_in(&input, window, |page, _, event: &InputEvent, window, cx| {
            match event {
                InputEvent::PressEnter { .. } => page.save_editor(window, cx),
                InputEvent::Change => {
                    if let Some(edit) = &mut page.edit {
                        edit.error = None;
                    }
                    // Typing a secret counts as vault use.
                    if matches!(
                        page.edit.as_ref().map(|e| &e.target),
                        Some(Target::Secret(_))
                    ) {
                        page.ws.update(cx, |ws, _| ws.vault_used());
                    }
                    cx.notify();
                }
                _ => {}
            }
        });
        self.edit = Some(Edit {
            entry: id,
            target,
            input: EditInput::Line(input),
            error: None,
            generator: None,
            _sub: sub,
        });
        cx.notify();
    }

    fn cancel_editor(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(edit) = self.edit.take() {
            window.focus(&self.focus, cx);
            if edit.target == Target::Title && self.fresh.take() == Some(edit.entry) {
                self.give_up(edit.entry, cx);
            }
            cx.notify();
        }
    }

    /// "Generate...": the generator under its button; "Use" puts the value
    /// into the open input, masked (the person still saves with `Enter`).
    pub fn generate(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(edit) = &mut self.edit else { return };
        let view = cx.new(|cx| GeneratorView::new(window, cx));
        let sub = cx.subscribe_in(
            &view,
            window,
            |page, view, event: &GeneratorEvent, window, cx| {
                page.ws.update(cx, |ws, _| ws.vault_used());
                // Closed by a press elsewhere, it leaves the keyboard there.
                let back = matches!(event, GeneratorEvent::Use)
                    || view.focus_handle(cx).contains_focused(window, cx);
                let value = match event {
                    GeneratorEvent::Used => return,
                    GeneratorEvent::Use => view.update(cx, |g, _| g.take()),
                    GeneratorEvent::Close => None,
                };
                let Some(edit) = &mut page.edit else { return };
                edit.generator = None;
                if let EditInput::Line(input) = edit.input.clone() {
                    input.update(cx, |s, cx| {
                        if let Some(value) = &value {
                            s.set_value(value.expose().to_owned(), window, cx);
                        }
                        if back {
                            s.focus(window, cx);
                        }
                    });
                }
                cx.notify();
            },
        );
        edit.generator = Some((view, sub));
        self.ws.update(cx, |ws, _| ws.vault_used());
        cx.notify();
    }

    fn save_editor(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(edit) = &self.edit else { return };
        let locale = settings::locale(cx);
        let id = edit.entry;
        let value = edit.input.value(cx);
        let error = |page: &mut Self, key: Key, cx: &mut Context<Self>| {
            if let Some(edit) = &mut page.edit {
                edit.error = Some(text(locale, key));
            }
            cx.notify();
        };
        match edit.target.clone() {
            Target::Title => {
                if value.trim().is_empty() {
                    return error(self, Key::VaultTitleRequired, cx);
                }
                self.patch(
                    id,
                    VaultEntryPatch {
                        title: Some(value),
                        ..Default::default()
                    },
                    cx,
                );
            }
            Target::Username => {
                let username = Some(value.trim().to_owned()).filter(|u| !u.is_empty());
                self.patch(
                    id,
                    VaultEntryPatch {
                        username: Some(username),
                        ..Default::default()
                    },
                    cx,
                );
            }
            Target::Prop(name) => {
                let trimmed = value.trim();
                if name == PROP_PORT
                    && !trimmed.is_empty()
                    && !trimmed.parse::<u16>().is_ok_and(|p| p > 0)
                {
                    return error(self, Key::VaultPortInvalid, cx);
                }
                if name == PROP_HOST && !trimmed.is_empty() && !valid_host(trimmed) {
                    return error(self, Key::VaultHostInvalid, cx);
                }
                self.set_prop(id, name, value, cx);
            }
            Target::Field(uuid) => {
                self.ws.update(cx, |ws, cx| {
                    ws.write_vault_entry(id, cx, move |store| {
                        store.update_vault_field(id, &uuid, None, Some(value.trim()), Author::Human)
                    })
                    .detach()
                });
            }
            Target::Site => {
                if value.trim().is_empty() {
                    return self.cancel_editor(window, cx);
                }
                let Ok(site) = v::normalise_site(&value) else {
                    return error(self, Key::VaultSiteInvalid, cx);
                };
                let mut sites = self.entry(id).map(|e| e.sites.clone()).unwrap_or_default();
                if !sites.contains(&site) {
                    sites.push(site);
                    self.patch(
                        id,
                        VaultEntryPatch {
                            sites: Some(sites),
                            ..Default::default()
                        },
                        cx,
                    );
                }
                // The input stays open for the next site.
                let input = self.edit.as_ref().map(|e| e.input.clone());
                if let Some(EditInput::Line(input)) = input {
                    input.update(cx, |s, cx| s.set_value(String::new(), window, cx));
                }
                return;
            }
            Target::Host => {
                if value.trim().is_empty() {
                    return self.cancel_editor(window, cx);
                }
                let host = match v::normalise_site(&value) {
                    Ok(host) if host.starts_with("https://") => host,
                    Ok(_) => return error(self, Key::VaultHostHttpsOnly, cx),
                    Err(_) => return error(self, Key::VaultSiteInvalid, cx),
                };
                self.add_http_host(id, host, cx);
                // The input stays open for the next host.
                let input = self.edit.as_ref().map(|e| e.input.clone());
                if let Some(EditInput::Line(input)) = input {
                    input.update(cx, |s, cx| s.set_value(String::new(), window, cx));
                }
                return;
            }
            Target::Secret(field) => {
                if field == SecretField::Totp
                    && !value.trim().is_empty()
                    && v::parse_totp(value.trim()).is_err()
                {
                    return error(self, Key::VaultTotpInvalid, cx);
                }
                let secret = SecretValue::new(value);
                self.write_sealed(
                    Some(id),
                    move |key, store| {
                        key.set_secret(store, id, &field, Some(&secret), Author::Human)
                    },
                    window,
                    cx,
                );
            }
        }
        self.edit = None;
        window.focus(&self.focus, cx);
        if self.fresh.take() == Some(id) {
            self.first_field(id, window, cx);
        }
        cx.notify();
    }

    /// Debug builds: what `ACTA_DEV_OVERLAY=vault-*` opens on the `vault`
    /// seed's V-1, for captures.
    #[cfg(debug_assertions)]
    pub fn dev_open(&mut self, which: &str, window: &mut Window, cx: &mut Context<Self>) {
        let id = VaultEntryId(1);
        match which {
            "vault-reveal" => self.reveal(id, SecretField::Password, window, cx),
            "vault-generator" => {
                self.open_editor(id, Target::Secret(SecretField::Password), window, cx);
                self.generate(window, cx);
            }
            "vault-field" => {
                self.open_field_editor(id, FieldEdit::Add { secret: true }, window, cx)
            }
            // The file `ACTA_DEV_FILE` names, on the entry shown.
            "vault-file" => {
                let id = match self.scope {
                    Scope::Entry(id) => id,
                    Scope::List(_) => id,
                };
                let env = self.entry(id).is_some_and(|e| e.kind == VaultKind::EnvVars);
                if let Some(path) = std::env::var_os("ACTA_DEV_FILE") {
                    if env {
                        return self.take_env(id, path.into(), window, cx);
                    }
                    self.take_file(id, SecretField::File, path.into(), window, cx);
                }
            }
            _ => {
                self.menu = Some(Menu::Plus(id));
                cx.notify();
            }
        }
    }

    // ---- .env ----

    /// "Paste .env": the clipboard read in the app, never put in an input;
    /// the preview follows.
    fn paste_env(&mut self, id: VaultEntryId, window: &mut Window, cx: &mut Context<Self>) {
        self.when_unlocked(
            move |page, window, cx| page.read_env(id, window, cx),
            window,
            cx,
        );
    }

    fn read_env(&mut self, id: VaultEntryId, window: &mut Window, cx: &mut Context<Self>) {
        let Some((text_read, mark)) = crate::vault_clipboard::take_text(cx) else {
            self.notice = Some(text(settings::locale(cx), Key::VaultEnvNone));
            cx.notify();
            return;
        };
        let read = v::parse_env(&text_read);
        // The text held every value: emptied if still there.
        let _ = crate::vault_clipboard::clear_if_ours(&mark, cx);
        self.preview_env(id, read, None, window, cx);
    }

    /// The preview of what a paste or a file (`source`) held.
    fn preview_env(
        &mut self,
        id: VaultEntryId,
        read: v::EnvRead,
        source: Option<std::path::PathBuf>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if read.vars.is_empty() && read.reserved.is_empty() {
            self.notice = Some(text(settings::locale(cx), Key::VaultEnvNone));
        } else {
            self.notice = None;
            self.preview = Some(EnvPreview {
                entry: id,
                read,
                source,
            });
            // Enter and Esc answer it: no editor keeps the keyboard.
            self.close_editor(cx);
            window.focus(&self.focus, cx);
        }
        cx.notify();
    }

    fn add_env(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(preview) = self.preview.take() else {
            return;
        };
        if preview.read.vars.is_empty() {
            cx.notify();
            return;
        }
        let Some(key) = self.ws.read(cx).vault.lock.key() else {
            self.run(Command::VaultUnlock, cx);
            return;
        };
        let id = preview.entry;
        let existing: Vec<(String, String)> = self
            .entry(id)
            .map(|e| {
                e.fields
                    .iter()
                    .filter(|f| f.secret)
                    .map(|f| (f.name.clone(), f.uuid.clone()))
                    .collect()
            })
            .unwrap_or_default();
        let room = v::ENV_MAX.saturating_sub(existing.len());
        let vars = preview.read.vars;
        let new = vars
            .iter()
            .filter(|(n, _)| !existing.iter().any(|(e, _)| e == n))
            .count();
        if new > room {
            self.ws
                .update(cx, |ws, cx| ws.toast_error(Key::VaultEnvLimit, cx));
            return;
        }
        let count = vars.len() as u64;
        let written = self.ws.update(cx, |ws, cx| {
            ws.vault_used();
            ws.write_vault_entry(id, cx, move |store| {
                for (name, value) in &vars {
                    match existing.iter().find(|(n, _)| n == name) {
                        Some((_, uuid)) => key.set_secret(
                            store,
                            id,
                            &SecretField::Custom(uuid.clone()),
                            Some(value),
                            Author::Human,
                        )?,
                        None => {
                            key.add_secret_field(store, id, name, value, Author::Human)?;
                        }
                    }
                }
                Ok(())
            })
        });
        self.env_added(id, count, preview.source, written, window, cx);
        self.fit.borrow_mut().rows_changed("vault_entry.secrets");
        cx.notify();
    }
}

thread_local! {
    /// The entry just made by New entry: its page opens with its title to
    /// type.
    pub static NEW_ENTRY: std::cell::Cell<Option<VaultEntryId>> = const { std::cell::Cell::new(None) };
    /// The entry the Vault page selects when it is next drawn.
    pub static SHOW_ENTRY: std::cell::Cell<Option<VaultEntryId>> = const { std::cell::Cell::new(None) };
}

/// A host name or an IP address, no scheme, no path.
fn valid_host(host: &str) -> bool {
    !host.contains("://")
        && !host.contains('/')
        && !host.contains(char::is_whitespace)
        && host.split('.').all(|l| {
            !l.is_empty()
                && l.chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == ':')
        })
}

// ---- drawing ----

impl VaultPage {
    fn label(&self, kind: VaultKind, row: &SecretRow, locale: Locale) -> String {
        match (&row.name, vm::field_key(kind, &row.field)) {
            (Some(name), _) => name.clone(),
            (None, Some(key)) => text(locale, key),
            (None, None) => String::new(),
        }
    }

    /// The open editor, if it edits `target` of `id`.
    fn editor_for(&self, id: VaultEntryId, target: &Target) -> Option<&Edit> {
        self.edit
            .as_ref()
            .filter(|e| e.entry == id && &e.target == target)
    }

    fn render_editor(
        &self,
        edit: &Edit,
        mono: bool,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let secret = matches!(edit.target, Target::Secret(_));
        let generate = match (&edit.target, self.entry(edit.entry)) {
            (Target::Secret(SecretField::Password), Some(e)) => e.kind.generated(),
            _ => false,
        };
        let input = match &edit.input {
            EditInput::Note(state) => return self.render_note(edit, state, t, cx),
            EditInput::Line(state) => {
                let input = Input::new(state)
                    .appearance(false)
                    .px(px(0.))
                    .text_size(px(if mono {
                        type_scale::CODE.size()
                    } else {
                        type_scale::UI.size()
                    }));
                if secret { input.mask_toggle() } else { input }
            }
        };
        div()
            .flex()
            .flex_col()
            .gap(px(4.))
            .w_full()
            .child(
                div()
                    .flex()
                    .flex_row()
                    .items_center()
                    .gap(px(8.))
                    .on_key_down(cx.listener(|page, event: &KeyDownEvent, window, cx| {
                        if event.keystroke.key == "escape" {
                            page.cancel_editor(window, cx);
                            cx.stop_propagation();
                        }
                    }))
                    .child(
                        ui::typing_box(edit.input.focus_handle(cx), edit.error.is_some(), t)
                            .flex_1()
                            .min_w_0()
                            .h(px(28.))
                            .flex()
                            .items_center()
                            .when(mono, |d| d.font_family(crate::theme::FONT_MONO))
                            .child(input),
                    )
                    .when(generate, |d| {
                        d.child(
                            div()
                                .relative()
                                .flex_shrink_0()
                                .when(edit.generator.is_some(), |d| {
                                    d.child(self.menu_anchor.measure())
                                })
                                .child(
                                    ui::button(
                                        "vault-generate",
                                        text(locale, Key::VaultGenerateEllipsis),
                                        Variant::Ghost,
                                        false,
                                        t,
                                    )
                                    .on_click(
                                        cx.listener(|page, _, window, cx| {
                                            page.generate(window, cx)
                                        }),
                                    ),
                                ),
                        )
                    }),
            )
            .children(edit.error.as_ref().map(|e| error_line(e.clone(), t)))
            .into_any_element()
    }

    /// The entry menu's trigger.
    fn entry_menu_button(
        &self,
        id: VaultEntryId,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let open = self.menu == Some(Menu::Entry(id));
        div()
            .relative()
            .flex_shrink_0()
            .when(open, |d| d.child(self.menu_anchor.measure()))
            .child(
                ui::ghost_icon_button(
                    SharedString::from(format!("vault-entry-menu-{}", id.0)),
                    Icon::Ellipsis,
                    24.,
                    open,
                    false,
                    true,
                    t,
                )
                .on_click(cx.listener(move |page, _, _, cx| {
                    page.menu = Some(Menu::Entry(id));
                    cx.notify();
                })),
            )
            .into_any_element()
    }

    /// A one-line public value, edited in place on a click.
    #[allow(clippy::too_many_arguments)]
    fn value_row(
        &self,
        id: VaultEntryId,
        target: Target,
        shown: Option<String>,
        placeholder: Option<String>,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        if let Some(edit) = self.editor_for(id, &target) {
            return self.render_editor(edit, false, locale, t, cx);
        }
        let el_id: SharedString = format!("vault-val-{}-{:?}", id.0, target).into();
        let (content, color) = match shown {
            Some(s) => (s, t.text_primary),
            None => (placeholder.unwrap_or_default(), t.text_tertiary),
        };
        ui::ghost_value(el_id, t)
            .w_full()
            .child(div().min_w_0().truncate().text_color(color).child(content))
            .on_click(cx.listener(move |page, _, window, cx| {
                page.open_editor(id, target.clone(), window, cx)
            }))
            .into_any_element()
    }

    /// Kind, the template's rows, Level and the meta line.
    fn properties(
        &self,
        e: &VaultEntry,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let projects = self.ws.read(cx).projects.clone();
        let id = e.id;
        let mut labels: Vec<String> = vec![
            text(locale, Key::VaultPropKind),
            text(locale, Key::VaultPropLevel),
        ];
        let mut rows: Vec<(String, Option<String>, AnyElement)> = Vec::new();
        // Kind: the glyph and the word, opening the Kind menu.
        let kind_open = self.menu == Some(Menu::Kind(id));
        let kind = ui::ghost_value(format!("vault-kind-{}", id.0), t)
            .relative()
            .child(icon(vm::kind_icon(e.kind), 16., t.text_secondary))
            .child(text(locale, vm::kind_key(e.kind)))
            .when(kind_open, |d| d.child(self.menu_anchor.measure()))
            .on_click(cx.listener(move |page, _, _, cx| {
                page.menu = Some(Menu::Kind(id));
                cx.notify();
            }));
        rows.push((
            text(locale, Key::VaultPropKind),
            None,
            kind.into_any_element(),
        ));
        for (label, value) in self.file_props(e, locale, t) {
            labels.push(label.clone());
            rows.push((label, None, value));
        }
        if e.kind.has_username() || e.username.is_some() {
            let label = text(locale, Key::VaultPropUsername);
            labels.push(label.clone());
            let value = self.value_row(
                id,
                Target::Username,
                e.username.clone(),
                Some(text(locale, Key::VaultNotSet)),
                locale,
                t,
                cx,
            );
            rows.push((label, Some("username".into()), value));
        }
        let adding_site = self.editor_for(id, &Target::Site).is_some();
        let hosts_chip = e.kind == VaultKind::Certificate && e.sites.is_empty() && !adding_site;
        if (e.kind.has_sites() && !hosts_chip) || !e.sites.is_empty() {
            let label = text(
                locale,
                if e.kind == VaultKind::Login {
                    Key::VaultPropSites
                } else {
                    Key::VaultPropHosts
                },
            );
            labels.push(label.clone());
            let mut list = div().flex().flex_col().w_full();
            for (i, site) in e.sites.iter().enumerate() {
                let shown = site.strip_prefix("https://").unwrap_or(site).to_owned();
                let remove = site.clone();
                list = list.child(
                    div()
                        .id(SharedString::from(format!("vault-site-{}-{i}", id.0)))
                        .group("vault-site")
                        .h(px(28.))
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(8.))
                        .child(
                            type_scale::UI
                                .el()
                                .flex_1()
                                .min_w_0()
                                .truncate()
                                .text_color(t.text_primary)
                                .child(shown),
                        )
                        .child(
                            div()
                                .invisible()
                                .group_hover("vault-site", |s| s.visible())
                                .child(
                                    ui::ghost_icon_button(
                                        SharedString::from(format!("vault-site-x-{}-{i}", id.0)),
                                        Icon::X,
                                        24.,
                                        false,
                                        false,
                                        true,
                                        t,
                                    )
                                    .tooltip(ui::tip(text(locale, Key::VaultRemoveSite)))
                                    .on_click(cx.listener(
                                        move |page, _, _, cx| {
                                            let sites: Vec<String> = page
                                                .entry(id)
                                                .map(|e| {
                                                    e.sites
                                                        .iter()
                                                        .filter(|s| **s != remove)
                                                        .cloned()
                                                        .collect()
                                                })
                                                .unwrap_or_default();
                                            page.patch(
                                                id,
                                                VaultEntryPatch {
                                                    sites: Some(sites),
                                                    ..Default::default()
                                                },
                                                cx,
                                            );
                                        },
                                    )),
                                ),
                        ),
                );
            }
            list = list.child(if let Some(edit) = self.editor_for(id, &Target::Site) {
                self.render_editor(edit, false, locale, t, cx)
            } else {
                div()
                    .child(
                        ui::button(
                            SharedString::from(format!("vault-add-site-{}", id.0)),
                            text(locale, Key::VaultAddSite),
                            Variant::Ghost,
                            false,
                            t,
                        )
                        .ml(px(-8.))
                        .on_click(cx.listener(
                            move |page, _, window, cx| {
                                page.open_editor(id, Target::Site, window, cx)
                            },
                        )),
                    )
                    .into_any_element()
            });
            rows.push((label, Some("sites".into()), list.into_any_element()));
        }
        // The kind's listed rows, then its optional ones once set, then
        // those an earlier kind left.
        let listed = e.kind.listed_props();
        let mut names: Vec<&str> = listed.to_vec();
        for name in e.kind.optional_props() {
            if e.prop(name).is_some() || self.editor_for(id, &Target::Prop(name)).is_some() {
                names.push(name);
            }
        }
        for name in v::BUILTIN_NAMES {
            if e.prop(name).is_some() && !names.contains(&name) {
                names.push(name);
            }
        }
        for name in names {
            let Some(key) = vm::prop_key(name) else {
                continue;
            };
            let label = text(locale, key);
            labels.push(label.clone());
            let current = e.prop(name).and_then(|f| f.value.clone());
            let value = match name {
                PROP_PROTOCOL if listed.contains(&name) => {
                    self.protocol_control(e, current.as_deref(), locale, t, cx)
                }
                PROP_ENGINE if listed.contains(&name) => {
                    self.engine_control(e, current.as_deref(), t, cx)
                }
                PROP_PORT => {
                    let protocol = e
                        .prop(PROP_PROTOCOL)
                        .or_else(|| e.prop(PROP_ENGINE))
                        .and_then(|f| f.value.clone());
                    let default =
                        v::default_port(e.kind, protocol.as_deref()).map(|p| p.to_string());
                    self.value_row(id, Target::Prop(name), current, default, locale, t, cx)
                }
                _ => self.value_row(
                    id,
                    Target::Prop(name),
                    current,
                    Some(text(locale, Key::VaultNotSet)),
                    locale,
                    t,
                    cx,
                ),
            };
            let value = match e.prop(name) {
                Some(f) if !listed.contains(&name) => {
                    self.with_public_menu(id, f.uuid.clone(), value, t, cx)
                }
                _ => value,
            };
            rows.push((label, Some(name.to_owned()), value));
        }
        for f in e.custom_fields().filter(|f| !f.secret) {
            labels.push(f.name.clone());
            let value = self.value_row(
                id,
                Target::Field(f.uuid.clone()),
                f.value.clone().filter(|v| !v.is_empty()),
                Some(text(locale, Key::VaultNotSet)),
                locale,
                t,
                cx,
            );
            let value = self.with_public_menu(id, f.uuid.clone(), value, t, cx);
            rows.push((f.name.clone(), Some(v::ref_name(&f.name)), value));
        }
        rows.push((
            text(locale, Key::VaultPropLevel),
            None,
            type_scale::UI
                .el()
                .text_color(t.text_primary)
                .child(level_name(locale, e.level, &projects))
                .into_any_element(),
        ));
        let label_refs: Vec<&str> = labels.iter().map(String::as_str).collect();
        let width = ui::label_width(&label_refs, cx);
        let meta = {
            let id = e.id.to_string();
            let date = crate::when::date(locale, e.stamp.created_at);
            let when = e.last_used_at.map(|at| crate::when::long(locale, at));
            let key = match (&when, e.last_used_by) {
                (None, _) => Key::VaultMeta,
                (Some(_), Some(Author::Claude)) => Key::VaultMetaUsedClaude,
                (Some(_), _) => Key::VaultMetaUsed,
            };
            let mut args = vec![("id", Arg::Text(&id)), ("date", Arg::Text(&date))];
            if let Some(when) = &when {
                args.push(("when", Arg::Text(when)));
            }
            tr(locale, key, &args)
        };
        div()
            .flex()
            .flex_col()
            .children(
                rows.into_iter()
                    .enumerate()
                    .map(|(i, (label, name, value))| {
                        let tip = name.map(|n| ref_tip(locale, id, &n));
                        ui::property_tipped(("vault-prop", i), label, tip, width, value, t)
                    }),
            )
            .child(self.add_chips(e, hosts_chip, locale, t, cx))
            .child(
                type_scale::SMALL
                    .el()
                    .mt(px(8.))
                    .text_color(t.text_tertiary)
                    .child(meta),
            )
            .into_any_element()
    }

    /// A public row's value with its menu at the right, on hover.
    fn with_public_menu(
        &self,
        id: VaultEntryId,
        uuid: String,
        value: AnyElement,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let group = SharedString::from(format!("vault-public-{}-{uuid}", id.0));
        let open = self.menu == Some(Menu::Public(id, uuid.clone()))
            || self.editing_field(id, &FieldEdit::Rename(uuid.clone()), cx);
        div()
            .group(group.clone())
            .w_full()
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .child(div().flex_1().min_w_0().child(value))
            .child(
                div()
                    .relative()
                    .flex_shrink_0()
                    .when(open, |d| d.child(self.menu_anchor.measure()))
                    .child(
                        ui::ghost_icon_button(
                            SharedString::from(format!("vault-public-menu-{}-{uuid}", id.0)),
                            Icon::Ellipsis,
                            24.,
                            open,
                            false,
                            true,
                            t,
                        )
                        .when(!open, |b| {
                            b.opacity(0.)
                                .group_hover(group, |s| s.opacity(1.))
                                .focus_visible(|s| s.opacity(1.))
                        })
                        .on_click(cx.listener(move |page, _, _, cx| {
                            page.menu = Some(Menu::Public(id, uuid.clone()));
                            cx.notify();
                        })),
                    ),
            )
            .into_any_element()
    }

    /// The chips that add an optional public row (the 24 band under the
    /// block).
    fn add_chips(
        &self,
        e: &VaultEntry,
        hosts: bool,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let id = e.id;
        let mut band = div()
            .mt(px(4.))
            .ml(px(-8.))
            .flex()
            .flex_row()
            .flex_wrap()
            .items_center()
            .gap(px(8.));
        for name in vm::missing_props(e) {
            if self.editor_for(id, &Target::Prop(name)).is_some() {
                continue;
            }
            band = band.child(
                add_chip(name, text(locale, vm::add_prop_key(name)), false, t).on_click(
                    cx.listener(move |page, _, window, cx| {
                        page.rows_changed();
                        page.open_editor(id, Target::Prop(name), window, cx)
                    }),
                ),
            );
        }
        if hosts {
            band = band.child(
                add_chip("hosts", text(locale, Key::VaultAddHosts), false, t).on_click(
                    cx.listener(move |page, _, window, cx| {
                        page.rows_changed();
                        page.open_editor(id, Target::Site, window, cx)
                    }),
                ),
            );
        }
        let room = e.field_room();
        let edit = FieldEdit::Add { secret: false };
        let open = self.editing_field(id, &edit, cx);
        band.child(
            add_chip("field", text(locale, Key::VaultAddField), !room, t)
                .relative()
                .when(open, |d| d.child(self.menu_anchor.measure()))
                .when(!room, |d| d.tooltip(ui::tip(limit_text(e.kind, locale))))
                .when(room, |d| {
                    d.on_click(cx.listener(move |page, _, window, cx| {
                        page.open_field_editor(id, edit.clone(), window, cx)
                    }))
                }),
        )
        .into_any_element()
    }

    fn protocol_control(
        &self,
        e: &VaultEntry,
        current: Option<&str>,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let id = e.id;
        let current = current.unwrap_or("ssh");
        let mut seg = ui::segmented(t);
        for (value, label) in [
            ("ssh", "SSH".to_owned()),
            ("rdp", "RDP".to_owned()),
            ("other", text(locale, Key::VaultProtocolOther)),
        ] {
            seg = seg.child(
                ui::segment(
                    SharedString::from(format!("vault-proto-{}-{value}", id.0)),
                    label,
                    current == value,
                    t,
                )
                .on_click(cx.listener(move |page, _, _, cx| {
                    page.set_prop(id, PROP_PROTOCOL, value.to_owned(), cx)
                })),
            );
        }
        seg.into_any_element()
    }

    fn engine_control(
        &self,
        e: &VaultEntry,
        current: Option<&str>,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let id = e.id;
        let name = ENGINES
            .iter()
            .find(|(v, _)| Some(*v) == current)
            .unwrap_or(&ENGINES[0])
            .1;
        let open = self.menu == Some(Menu::Engine(id));
        ui::ghost_value(format!("vault-engine-{}", id.0), t)
            .relative()
            .child(name)
            .child(icon(Icon::ChevronDown, 14., t.text_tertiary))
            .when(open, |d| d.child(self.menu_anchor.measure()))
            .on_click(cx.listener(move |page, _, _, cx| {
                page.menu = Some(Menu::Engine(id));
                cx.notify();
            }))
            .into_any_element()
    }

    /// The Secrets (or Variables) block: its rows, `width` wide.
    fn secrets(
        &self,
        e: &VaultEntry,
        width: f32,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let mut rows = vm::secret_rows(e);
        // An optional row being typed is not on the entry yet.
        if let Some(Edit {
            entry,
            target: Target::Secret(field),
            ..
        }) = &self.edit
            && *entry == e.id
            && !rows.iter().any(|r| &r.field == field)
        {
            rows.push(SecretRow {
                field: field.clone(),
                name: None,
                set: false,
            });
        }
        let unlocked = self.unlocked(cx);
        let wide = width >= WIDE_FROM;
        let labels: Vec<String> = rows.iter().map(|r| self.label(e.kind, r, locale)).collect();
        let label_refs: Vec<&str> = labels.iter().map(String::as_str).collect();
        // Variable names are code: measured in the code face.
        let label_w = if e.kind == VaultKind::EnvVars {
            label_refs
                .iter()
                .map(|l| ui::text_width(type_scale::CODE, l, cx))
                .fold(0., f32::max)
                .ceil()
        } else {
            ui::label_width(&label_refs, cx)
        };
        let mut col = div().flex().flex_col().gap(px(4.));
        col = col.children(self.source_notice(e.id, locale, t, cx));
        if let Some(n) = &self.notice {
            col = col.child(
                type_scale::SMALL
                    .el()
                    .text_color(t.text_secondary)
                    .child(n.clone()),
            );
        }
        if e.kind == VaultKind::EnvVars && rows.is_empty() {
            let id = e.id;
            col = col.child(
                div()
                    .flex()
                    .flex_col()
                    .gap(px(8.))
                    .child(
                        type_scale::SMALL
                            .el()
                            .text_color(t.text_secondary)
                            .child(text(locale, Key::VaultEnvEmpty)),
                    )
                    .child(
                        div()
                            .flex()
                            .flex_row()
                            .flex_wrap()
                            .gap(px(8.))
                            .child(
                                ui::button(
                                    "vault-env-paste",
                                    text(locale, Key::VaultEnvPaste),
                                    Variant::Secondary,
                                    false,
                                    t,
                                )
                                .on_click(cx.listener(
                                    move |page, _, window, cx| page.paste_env(id, window, cx),
                                )),
                            )
                            .child(self.import_env_button(id, locale, t, cx)),
                    ),
            );
        }
        for (row, label) in rows.iter().zip(labels) {
            col = col.child(self.secret_row(e, row, label, label_w, wide, unlocked, locale, t, cx));
        }
        col.into_any_element()
    }

    #[allow(clippy::too_many_arguments)]
    fn secret_row(
        &self,
        e: &VaultEntry,
        row: &SecretRow,
        label: String,
        label_w: f32,
        wide: bool,
        unlocked: bool,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let id = e.id;
        let field = row.field.clone();
        let is_file = field == SecretField::File;
        let is_key = field == SecretField::PrivateKey;
        // A certificate alone is a file with nothing sealed.
        let set = if is_file {
            e.file_type().is_some()
        } else {
            row.set
        };
        // Read out of the workspace before drawing: the revealed text and
        // the two counts.
        let side = &self.ws.read(cx).vault;
        // Only the page that asked draws it: another group showing the
        // same entry keeps it masked (one value on screen at a time).
        let owner = cx.entity_id();
        let revealed: Option<(u64, String, Option<u64>)> = side
            .revealed
            .as_ref()
            .filter(|r| r.shown_by(owner, id, &field))
            .map(|r| {
                let shown = if field == SecretField::Totp {
                    vm::code_groups(r.value.expose())
                } else {
                    r.value.expose().to_owned()
                };
                (r.seconds_left(), shown, r.code_left())
            });
        let copied: Option<u64> = side
            .copied
            .as_ref()
            .filter(|c| c.entry == id && c.field == field)
            .map(|c| c.seconds_left());
        let from_backup = e.secrets.iter().any(|s| s.field == field && s.from_backup);
        let mono_label = e.kind == VaultKind::EnvVars;
        // The countdown slot: the copy's count wins.
        let slot = match (copied, &revealed) {
            (Some(n), _) => Some(tr(locale, Key::VaultClearsIn, &[("n", Arg::Count(n))])),
            (None, Some((n, _, _))) => {
                Some(tr(locale, Key::VaultSecondsLeft, &[("n", Arg::Count(*n))]))
            }
            _ => None,
        };
        let editing = self.editor_for(id, &Target::Secret(field.clone()));
        let name = if mono_label {
            label.clone()
        } else {
            vm::secret_ref(e.kind, row)
        };
        let label_el = if mono_label {
            type_scale::CODE
        } else {
            type_scale::UI
        }
        .el()
        .id(SharedString::from(format!(
            "vault-label-{}-{field:?}",
            id.0
        )))
        .tooltip(ui::tip(ref_tip(locale, id, &name)))
        .flex_shrink_0()
        .truncate()
        .text_color(if mono_label {
            t.text_primary
        } else {
            t.text_tertiary
        })
        .child(label);
        // The value at rest.
        let value: AnyElement = if let Some(edit) = editing {
            self.render_editor(edit, true, locale, t, cx)
        } else if from_backup {
            locked_line(text(locale, Key::VaultLockedForeign), t)
        } else if is_file && revealed.is_none() {
            self.file_value(e, unlocked, locale, t)
        } else if !set {
            type_scale::UI
                .el()
                .text_color(t.text_tertiary)
                .child(text(locale, Key::VaultNotSet))
                .into_any_element()
        } else if !unlocked {
            locked_line(text(locale, Key::VaultLocked), t)
        } else if revealed.is_some() {
            // Drawn under the row, across its width.
            div().into_any_element()
        } else {
            type_scale::CODE
                .el()
                .text_color(t.text_secondary)
                .child(BULLETS)
                .into_any_element()
        };
        let renaming = matches!(&field, SecretField::Custom(uuid)
            if self.editing_field(id, &FieldEdit::Rename(uuid.clone()), cx));
        let menu_open = self.menu == Some(Menu::Field(id, field.clone())) || renaming;
        // A file is chosen, replaced or cleared from a locked vault too:
        // what seals or opens it unlocks first.
        let blocked = from_backup || (is_file && e.secrets.iter().any(|s| s.from_backup));
        let shown = unlocked && (!is_file || Self::file_readable(e));
        let actions = ((unlocked || is_file) && !blocked && editing.is_none()).then(|| {
            let mut a = div()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(4.))
                .flex_shrink_0();
            if set && shown {
                let f1 = field.clone();
                let f2 = field.clone();
                a = a
                    .child(
                        ui::button(
                            SharedString::from(format!("vault-reveal-{}-{:?}", id.0, field)),
                            text(
                                locale,
                                if revealed.is_some() {
                                    Key::VaultHide
                                } else {
                                    Key::VaultReveal
                                },
                            ),
                            Variant::Ghost,
                            false,
                            t,
                        )
                        .on_click(cx.listener(
                            move |page, _, window, cx| page.reveal(id, f1.clone(), window, cx),
                        )),
                    )
                    .child(
                        ui::button(
                            SharedString::from(format!("vault-copy-{}-{:?}", id.0, field)),
                            text(locale, Key::VaultCopy),
                            Variant::Ghost,
                            false,
                            t,
                        )
                        .on_click(cx.listener(
                            move |page, _, window, cx| page.copy(id, f2.clone(), window, cx),
                        )),
                    );
            }
            if set {
                let f3 = field.clone();
                a = a.child(
                    div()
                        .relative()
                        .when(menu_open, |d| d.child(self.menu_anchor.measure()))
                        .child(
                            ui::ghost_icon_button(
                                SharedString::from(format!(
                                    "vault-field-menu-{}-{:?}",
                                    id.0, field
                                )),
                                Icon::Ellipsis,
                                24.,
                                menu_open,
                                false,
                                true,
                                t,
                            )
                            .on_click(cx.listener(
                                move |page, _, _, cx| {
                                    page.menu = Some(Menu::Field(id, f3.clone()));
                                    cx.notify();
                                },
                            )),
                        ),
                );
            } else if is_file || is_key {
                if is_key {
                    a = a.child(
                        ui::button(
                            SharedString::from(format!("vault-key-paste-{}", id.0)),
                            text(locale, Key::VaultKeyPaste),
                            Variant::Ghost,
                            false,
                            t,
                        )
                        .on_click(
                            cx.listener(move |page, _, window, cx| page.paste_key(id, window, cx)),
                        ),
                    );
                }
                let f4 = field.clone();
                a = a.child(
                    ui::button(
                        SharedString::from(format!("vault-choose-{}-{:?}", id.0, field)),
                        text(locale, Key::VaultFileChoose),
                        Variant::Ghost,
                        false,
                        t,
                    )
                    .on_click(cx.listener(move |page, _, window, cx| {
                        page.choose_file(id, f4.clone(), window, cx)
                    })),
                );
            } else {
                let f4 = field.clone();
                a = a.child(
                    ui::button(
                        SharedString::from(format!("vault-set-{}-{:?}", id.0, field)),
                        text(locale, Key::VaultSetEllipsis),
                        Variant::Ghost,
                        false,
                        t,
                    )
                    .on_click(cx.listener(move |page, _, window, cx| {
                        page.open_editor(id, Target::Secret(f4.clone()), window, cx)
                    })),
                );
            }
            a
        });
        let slot_el = type_scale::SMALL
            .el()
            .flex_shrink_0()
            .min_w(px(96.))
            .flex()
            .justify_end()
            .text_color(t.text_tertiary)
            .font_features(type_scale::tabular())
            .children(slot);
        let revealed_value = revealed.as_ref().map(|(_, shown, code_left)| {
            let shown = shown.clone();
            div()
                .w_full()
                .flex()
                .flex_row()
                .items_baseline()
                .gap(px(8.))
                .child(
                    type_scale::CODE
                        .el()
                        .min_w_0()
                        .text_color(t.text_primary)
                        .whitespace_normal()
                        .child(shown),
                )
                .children(code_left.map(|n| {
                    type_scale::SMALL
                        .el()
                        .flex_shrink_0()
                        .text_color(t.text_tertiary)
                        .font_features(type_scale::tabular())
                        .child(tr(locale, Key::VaultTotpLeft, &[("n", Arg::Count(n))]))
                }))
        });
        let line = |children: Vec<AnyElement>| {
            div()
                .w_full()
                .min_h(px(32.))
                .flex()
                .flex_row()
                .items_center()
                .gap(px(16.))
                .children(children)
        };
        let narrow = !wide || revealed.is_some() || editing.is_some();
        let body = if narrow {
            div()
                .w_full()
                .flex()
                .flex_col()
                .child(line(vec![
                    label_el.flex_1().min_w_0().into_any_element(),
                    slot_el.into_any_element(),
                    actions
                        .map(|a| a.into_any_element())
                        .unwrap_or_else(|| div().into_any_element()),
                ]))
                .when(revealed.is_none(), |d| {
                    d.child(div().min_h(px(32.)).flex().items_center().child(value))
                })
                .children(revealed_value)
        } else {
            div().child(line(vec![
                label_el
                    .w(px(label_w))
                    .max_w(gpui::relative(0.4))
                    .into_any_element(),
                div().flex_1().min_w_0().child(value).into_any_element(),
                slot_el.into_any_element(),
                actions
                    .map(|a| a.into_any_element())
                    .unwrap_or_else(|| div().into_any_element()),
            ]))
        };
        body.flex()
            .flex_col()
            .children(self.file_line(id, &row.field, locale, t))
            .into_any_element()
    }

    /// The Secrets header: "Secrets" (or "Variables") and its state slot.
    fn secrets_header(
        &self,
        e: &VaultEntry,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let unlocked = self.unlocked(cx);
        let id = e.id;
        let title = if e.kind == VaultKind::EnvVars {
            Key::VaultSectionVariables
        } else {
            Key::VaultSectionSecrets
        };
        let mut slot = div().min_w_0().flex().flex_row().items_center().gap(px(8.));
        if !unlocked {
            slot = slot
                .child(locked_line(text(locale, Key::VaultLocked), t))
                .child(
                    ui::button(
                        "vault-header-unlock",
                        text(locale, Key::VaultUnlockEllipsis),
                        Variant::Ghost,
                        false,
                        t,
                    )
                    .on_click(cx.listener(|page, _, _, cx| page.run(Command::VaultUnlock, cx))),
                );
            if crate::vault_dialog::windows() {
                slot = slot.child(
                    ui::button(
                        "vault-header-recovery",
                        text(locale, Key::VaultUnlockRecoveryEllipsis),
                        Variant::Ghost,
                        false,
                        t,
                    )
                    // The longest label gives way first (French, in a
                    // reader at its least width).
                    .flex_shrink(1.)
                    .min_w_0()
                    .truncate()
                    .tooltip(ui::tip(text(locale, Key::VaultUnlockRecoveryEllipsis)))
                    .on_click(
                        cx.listener(|page, _, _, cx| page.run(Command::VaultUnlockRecovery, cx)),
                    ),
                );
            }
        } else if e.kind == VaultKind::EnvVars && !e.fields.is_empty() {
            slot = slot
                .child(
                    ui::button(
                        "vault-header-paste",
                        text(locale, Key::VaultEnvPaste),
                        Variant::Ghost,
                        false,
                        t,
                    )
                    .on_click(
                        cx.listener(move |page, _, window, cx| page.paste_env(id, window, cx)),
                    ),
                )
                .child(self.import_env_button(id, locale, t, cx));
        }
        slot = slot.child(self.plus_button(e, locale, t, cx));
        div()
            .h(px(28.))
            .flex()
            .flex_row()
            .items_center()
            .justify_between()
            .gap(px(8.))
            .child(
                div()
                    .flex_none()
                    .child(ui::section_header(text(locale, title), t)),
            )
            .child(slot)
            .into_any_element()
    }

    /// The header's `plus`: a menu of the optional rows and "Custom
    /// field...", or the field editor when nothing else is left to add.
    fn plus_button(
        &self,
        e: &VaultEntry,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let id = e.id;
        let optional = !vm::missing_secrets(e).is_empty();
        let room = e.field_room();
        let off = !optional && !room;
        let edit = FieldEdit::Add { secret: true };
        let open = self.menu == Some(Menu::Plus(id)) || self.editing_field(id, &edit, cx);
        let tip = if off {
            limit_text(e.kind, locale)
        } else if e.kind == VaultKind::EnvVars {
            text(locale, Key::VaultEnvAdd)
        } else {
            text(locale, Key::VaultAddSecretField)
        };
        div()
            .relative()
            .flex_shrink_0()
            .when(open, |d| d.child(self.menu_anchor.measure()))
            .child(
                ui::ghost_icon_button(
                    SharedString::from(format!("vault-plus-{}", id.0)),
                    Icon::Plus,
                    24.,
                    open,
                    off,
                    true,
                    t,
                )
                .when(!open, |b| b.tooltip(ui::tip(tip)))
                .when(!off, |b| {
                    b.on_click(cx.listener(move |page, _, window, cx| {
                        if optional {
                            page.menu = Some(Menu::Plus(id));
                            cx.notify();
                        } else {
                            page.open_field_editor(id, edit.clone(), window, cx);
                        }
                    }))
                }),
            )
            .into_any_element()
    }

    /// The open menu, under its trigger.
    fn render_menu(
        &self,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        let menu = self.menu.clone()?;
        let close = cx.listener(|page, _, _, cx| {
            page.menu = None;
            cx.notify();
        });
        let mut panel = crate::menu::panel("vault-menu-panel", t)
            .on_mouse_down_out(close)
            .on_key_down(cx.listener(|page, event: &KeyDownEvent, _, cx| {
                if event.keystroke.key == "escape" {
                    page.menu = None;
                    cx.stop_propagation();
                    cx.notify();
                }
            }));
        match menu {
            Menu::New(_) | Menu::Kind(_) => {
                let target = match menu {
                    Menu::Kind(id) => Some(id),
                    _ => None,
                };
                let level = match menu {
                    Menu::New(level) => level,
                    _ => None,
                };
                let current = target.and_then(|id| self.entry(id)).map(|e| e.kind);
                for (i, kind) in VaultKind::ALL.into_iter().enumerate() {
                    panel = panel.child(
                        crate::menu::item(
                            ("vault-kind-item", i),
                            Some(
                                icon(vm::kind_icon(kind), 14., t.text_secondary).into_any_element(),
                            ),
                            text(locale, vm::kind_key(kind)),
                            (current == Some(kind)).then(|| crate::menu::check(t)),
                            false,
                            t,
                        )
                        .on_click(cx.listener(move |page, _, _, cx| {
                            match target {
                                None => page.create(kind, level, cx),
                                Some(id) => page.set_kind(id, kind, cx),
                            }
                        })),
                    );
                }
            }
            Menu::Entry(id) => {
                let e = self.entry(id)?;
                let mut any = false;
                if let (Some(key), Some(main)) = (vm::copy_main_key(e.kind), e.kind.main_secret())
                    && e.has(&main)
                {
                    any = true;
                    // It unlocks, then copies.
                    let key = match key {
                        Key::VaultCopyMainLogin if !self.unlocked(cx) => Key::VaultUnlockAndCopy,
                        key => key,
                    };
                    panel = panel.child(
                        crate::menu::item(
                            "vault-entry-copy",
                            None,
                            text(locale, key),
                            None,
                            false,
                            t,
                        )
                        .on_click(cx.listener(
                            move |page, _, window, cx| {
                                page.menu = None;
                                page.copy(id, main.clone(), window, cx);
                            },
                        )),
                    );
                }
                if let Some(user) = e.username.clone().filter(|u| !u.is_empty()) {
                    any = true;
                    panel = panel.child(
                        crate::menu::item(
                            "vault-entry-copy-user",
                            None,
                            text(locale, Key::VaultCopyUsername),
                            None,
                            false,
                            t,
                        )
                        .on_click(cx.listener(move |page, _, _, cx| {
                            // Public: copied as text, nothing to clear.
                            page.menu = None;
                            cx.write_to_clipboard(gpui::ClipboardItem::new_string(user.clone()));
                        })),
                    );
                }
                if e.has(&SecretField::Totp) {
                    any = true;
                    panel = panel.child(
                        crate::menu::item(
                            "vault-entry-copy-totp",
                            None,
                            text(locale, Key::VaultCopyTotp),
                            None,
                            false,
                            t,
                        )
                        .on_click(cx.listener(
                            move |page, _, window, cx| page.copy(id, SecretField::Totp, window, cx),
                        )),
                    );
                }
                if any {
                    panel = panel.child(crate::menu::separator(t));
                }
                panel = panel
                    .child(
                        crate::menu::item(
                            "vault-entry-rename",
                            None,
                            text(locale, Key::CmdVaultRename),
                            None,
                            false,
                            t,
                        )
                        .on_click(cx.listener(
                            move |page, _, window, cx| {
                                page.open_editor(id, Target::Title, window, cx)
                            },
                        )),
                    )
                    .child(
                        crate::menu::item(
                            "vault-entry-move",
                            None,
                            text(locale, Key::ContactMove),
                            None,
                            false,
                            t,
                        )
                        .on_click(cx.listener(move |page, _, _, cx| page.move_to(id, cx))),
                    )
                    .child(crate::menu::separator(t));
                panel = panel.child(
                    crate::menu::item_with(
                        "vault-entry-delete",
                        None,
                        text(locale, Key::VaultDelete),
                        None,
                        None,
                        false,
                        true,
                        t,
                    )
                    .on_click(cx.listener(move |page, _, _, cx| page.delete(id, cx))),
                );
            }
            Menu::Engine(id) => {
                for (i, (value, name)) in ENGINES.iter().enumerate() {
                    let value: &'static str = value;
                    panel = panel.child(
                        crate::menu::item(("vault-engine-item", i), None, *name, None, false, t)
                            .on_click(cx.listener(move |page, _, _, cx| {
                                page.menu = None;
                                page.set_prop(id, PROP_ENGINE, value.to_owned(), cx);
                            })),
                    );
                }
            }
            Menu::Plus(id) => {
                let e = self.entry(id)?;
                for (i, field) in vm::missing_secrets(e).into_iter().enumerate() {
                    let label = vm::field_key(e.kind, &field)
                        .map(|k| text(locale, k))
                        .unwrap_or_default();
                    panel = panel.child(
                        crate::menu::item(("vault-plus-row", i), None, label, None, false, t)
                            .on_click(cx.listener(move |page, _, window, cx| {
                                page.rows_changed();
                                page.open_editor(id, Target::Secret(field.clone()), window, cx)
                            })),
                    );
                }
                let custom = text(locale, Key::VaultAddCustomField);
                panel = panel
                    .child(crate::menu::separator(t))
                    .child(if e.field_room() {
                        crate::menu::item("vault-plus-custom", None, custom, None, false, t)
                            .on_click(cx.listener(move |page, _, window, cx| {
                                page.open_field_editor(
                                    id,
                                    FieldEdit::Add { secret: true },
                                    window,
                                    cx,
                                )
                            }))
                    } else {
                        crate::menu::disabled_item("vault-plus-custom", custom, None, t)
                            .tooltip(ui::tip(limit_text(e.kind, locale)))
                    });
            }
            Menu::Public(id, uuid) => {
                let e = self.entry(id)?;
                let f = e.fields.iter().find(|f| f.uuid == uuid)?;
                // A row an earlier kind left has a name of Acta's.
                if !v::is_builtin_name(&f.name) {
                    let (u1, u2) = (uuid.clone(), uuid.clone());
                    panel = panel
                        .child(
                            crate::menu::item(
                                "vault-public-rename",
                                None,
                                text(locale, Key::VaultRenameField),
                                None,
                                false,
                                t,
                            )
                            .on_click(cx.listener(
                                move |page, _, window, cx| {
                                    page.open_field_editor(
                                        id,
                                        FieldEdit::Rename(u1.clone()),
                                        window,
                                        cx,
                                    )
                                },
                            )),
                        )
                        .child(
                            crate::menu::item(
                                "vault-public-secret",
                                None,
                                text(locale, Key::VaultMakeSecret),
                                None,
                                false,
                                t,
                            )
                            .on_click(cx.listener(
                                move |page, _, window, cx| {
                                    page.make_secret(id, u2.clone(), window, cx)
                                },
                            )),
                        )
                        .child(crate::menu::separator(t));
                }
                panel = panel.child(
                    crate::menu::item_with(
                        "vault-public-delete",
                        None,
                        text(locale, Key::VaultDeleteField),
                        None,
                        None,
                        false,
                        true,
                        t,
                    )
                    .on_click(
                        cx.listener(move |page, _, _, cx| page.delete_field(id, uuid.clone(), cx)),
                    ),
                );
            }
            Menu::Field(id, field) => {
                let env = self.entry(id).is_some_and(|e| e.kind == VaultKind::EnvVars);
                let custom = match &field {
                    SecretField::Custom(uuid) => Some(uuid.clone()),
                    _ => None,
                };
                let generated = field == SecretField::Password
                    && self.entry(id).is_some_and(|e| e.kind.generated());
                let is_file = field == SecretField::File;
                let is_key = field == SecretField::PrivateKey;
                let certificate = self
                    .entry(id)
                    .is_some_and(|e| e.kind == VaultKind::Certificate);
                // A file and a key are never typed; a certificate's key
                // comes with its file.
                if is_key && !certificate {
                    panel = panel.child(
                        crate::menu::item(
                            "vault-field-paste",
                            None,
                            text(locale, Key::VaultKeyPaste),
                            None,
                            false,
                            t,
                        )
                        .on_click(
                            cx.listener(move |page, _, window, cx| page.paste_key(id, window, cx)),
                        ),
                    );
                }
                if is_file || (is_key && !certificate) {
                    let words = if is_file {
                        Key::VaultFileReplace
                    } else {
                        Key::VaultFileChoose
                    };
                    let f1 = field.clone();
                    panel = panel.child(
                        crate::menu::item(
                            "vault-field-choose",
                            None,
                            text(locale, words),
                            None,
                            false,
                            t,
                        )
                        .on_click(cx.listener(
                            move |page, _, window, cx| page.choose_file(id, f1.clone(), window, cx),
                        )),
                    );
                }
                if is_file {
                    panel =
                        panel.child(
                            crate::menu::item(
                                "vault-field-save",
                                None,
                                text(locale, Key::VaultFileSaveAs),
                                None,
                                false,
                                t,
                            )
                            .on_click(cx.listener(
                                move |page, _, window, cx| page.save_file_as(id, window, cx),
                            )),
                        );
                }
                let f1 = field.clone();
                panel = panel.when(!is_file && !is_key, |p| {
                    p.child(
                        crate::menu::item(
                            "vault-field-change",
                            None,
                            text(locale, Key::VaultChangeEllipsis),
                            None,
                            false,
                            t,
                        )
                        .on_click(cx.listener(
                            move |page, _, window, cx| {
                                page.open_editor(id, Target::Secret(f1.clone()), window, cx)
                            },
                        )),
                    )
                });
                if generated {
                    let f2 = field.clone();
                    panel = panel.child(
                        crate::menu::item(
                            "vault-field-generate",
                            None,
                            text(locale, Key::VaultGenerateEllipsis),
                            None,
                            false,
                            t,
                        )
                        .on_click(cx.listener(
                            move |page, _, window, cx| {
                                page.open_editor(id, Target::Secret(f2.clone()), window, cx);
                                page.generate(window, cx);
                            },
                        )),
                    );
                }
                if let Some(uuid) = custom.clone() {
                    let rename = if env {
                        Key::VaultRenameVariable
                    } else {
                        Key::VaultRenameField
                    };
                    let u1 = uuid.clone();
                    panel = panel.child(
                        crate::menu::item(
                            "vault-field-rename",
                            None,
                            text(locale, rename),
                            None,
                            false,
                            t,
                        )
                        .on_click(cx.listener(
                            move |page, _, window, cx| {
                                page.open_field_editor(
                                    id,
                                    FieldEdit::Rename(u1.clone()),
                                    window,
                                    cx,
                                )
                            },
                        )),
                    );
                    if !env {
                        panel = panel.child(
                            crate::menu::item(
                                "vault-field-readable",
                                None,
                                text(locale, Key::VaultMakeReadable),
                                None,
                                false,
                                t,
                            )
                            .on_click(cx.listener(
                                move |page, _, _, cx| page.make_readable(id, uuid.clone(), cx),
                            )),
                        );
                    }
                }
                panel = panel
                    .when(!is_key || !certificate, |p| {
                        p.child(crate::menu::separator(t))
                    })
                    .child(
                        crate::menu::item_with(
                            "vault-field-clear",
                            None,
                            text(locale, Key::VaultClearValue),
                            None,
                            None,
                            false,
                            true,
                            t,
                        )
                        .on_click(cx.listener(
                            move |page, _, window, cx| {
                                page.clear_value(id, field.clone(), window, cx)
                            },
                        )),
                    );
                if let Some(uuid) = custom {
                    let delete = if env {
                        Key::VaultDeleteVariable
                    } else {
                        Key::VaultDeleteField
                    };
                    panel = panel.child(
                        crate::menu::item_with(
                            "vault-field-delete",
                            None,
                            text(locale, delete),
                            None,
                            None,
                            false,
                            true,
                            t,
                        )
                        .on_click(cx.listener(move |page, _, _, cx| {
                            page.delete_field(id, uuid.clone(), cx)
                        })),
                    );
                }
            }
        }
        self.menu_anchor.below(panel, crate::menu::Align::Start)
    }

    /// The generator or the field editor, under what opened it.
    fn render_popover(&self) -> Option<AnyElement> {
        use crate::menu::Align;
        if let Some((editor, _)) = &self.field_editor {
            return self.menu_anchor.below(editor.clone(), Align::Start);
        }
        let (generator, _) = self.edit.as_ref()?.generator.as_ref()?;
        self.menu_anchor.below(generator.clone(), Align::End)
    }

    /// Whether the field editor hangs from the trigger `edit` names.
    fn editing_field(&self, id: VaultEntryId, edit: &FieldEdit, cx: &App) -> bool {
        self.field_editor.as_ref().is_some_and(|(f, _)| {
            let f = f.read(cx);
            f.entry == id && &f.edit == edit
        })
    }

    /// The `.env` preview (dialog of 520): the names and the lengths,
    /// never a value.
    fn render_preview(
        &self,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        let preview = self.preview.as_ref()?;
        let e = self.entry(preview.entry)?;
        let n = preview.read.vars.len() as u64;
        let rows = preview.read.vars.iter().map(|(name, value)| {
            let len = value.expose().chars().count() as u64;
            let mut right = if len == 0 {
                text(locale, Key::VaultEnvEmptyValue)
            } else {
                tr(locale, Key::VaultEnvLength, &[("n", Arg::Count(len))])
            };
            if e.fields.iter().any(|f| f.secret && &f.name == name) {
                right.push_str(" \u{b7} ");
                right.push_str(&text(locale, Key::VaultEnvReplaces));
            }
            div()
                .h(px(24.))
                .flex()
                .flex_row()
                .items_center()
                .justify_between()
                .gap(px(16.))
                .child(
                    type_scale::CODE
                        .el()
                        .truncate()
                        .text_color(t.text_primary)
                        .child(name.clone()),
                )
                .child(
                    type_scale::SMALL
                        .el()
                        .flex_shrink_0()
                        .text_color(t.text_tertiary)
                        .font_features(type_scale::tabular())
                        .child(right),
                )
        });
        let skipped = (!preview.read.skipped.is_empty()).then(|| {
            let lines = preview
                .read
                .skipped
                .iter()
                .map(|n| n.to_string())
                .collect::<Vec<_>>()
                .join(", ");
            type_scale::SMALL
                .el()
                .mt(px(8.))
                .text_color(t.text_secondary)
                .child(tr(
                    locale,
                    Key::VaultEnvSkipped,
                    &[
                        ("n", Arg::Count(preview.read.skipped.len() as u64)),
                        ("lines", Arg::Text(&lines)),
                    ],
                ))
        });
        let reserved = (!preview.read.reserved.is_empty()).then(|| {
            type_scale::SMALL
                .el()
                .mt(px(8.))
                .text_color(t.text_secondary)
                .child(tr(
                    locale,
                    Key::VaultEnvReserved,
                    &[
                        ("n", Arg::Count(preview.read.reserved.len() as u64)),
                        ("names", Arg::Text(&preview.read.reserved.join(", "))),
                    ],
                ))
        });
        // Only built-in names read: nothing to add, Close only (as
        // `vault.env.none`).
        let dismiss = if n == 0 {
            Key::CommonClose
        } else {
            Key::CommonCancel
        };
        let mut buttons = vec![
            ui::button(
                "vault-env-cancel",
                text(locale, dismiss),
                Variant::Secondary,
                false,
                t,
            )
            .on_click(cx.listener(|page, _, _, cx| {
                page.preview = None;
                cx.notify();
            }))
            .into_any_element(),
        ];
        if n > 0 {
            buttons.push(
                ui::button(
                    "vault-env-add",
                    text(locale, Key::VaultEnvConfirm),
                    Variant::Primary,
                    false,
                    t,
                )
                .on_click(cx.listener(|page, _, window, cx| page.add_env(window, cx)))
                .into_any_element(),
            );
        }
        if cfg!(windows) {
            buttons.reverse();
        }
        let body = div()
            .flex()
            .flex_col()
            .min_h_0()
            .child(
                type_scale::HEADING
                    .el()
                    .text_color(t.text_primary)
                    .child(tr(
                        locale,
                        Key::VaultEnvPreviewTitle,
                        &[("n", Arg::Count(n))],
                    )),
            )
            .child(
                div()
                    .id("vault-env-list")
                    .mt(px(12.))
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .flex()
                    .flex_col()
                    .children(rows),
            )
            .children(skipped)
            .children(reserved)
            .child(button_row(buttons));
        Some(dialog("vault-env-scrim", 520., &self.modal, body, t))
    }

    // ---- the Vault page ----

    fn scope_line(&self, locale: Locale, t: &Tokens, cx: &App) -> AnyElement {
        let count = tr(
            locale,
            Key::VaultCount,
            &[("n", Arg::Count(self.entries.len() as u64))],
        );
        let projects = &self.ws.read(cx).projects;
        let mut line = match self.scope {
            Scope::List(Some(p)) => tr(
                locale,
                Key::VaultScopeProject,
                &[
                    (
                        "level",
                        Arg::Text(&level_name(locale, ContactLevel::Project(p), projects)),
                    ),
                    ("entries", Arg::Text(&count)),
                ],
            ),
            _ => tr(
                locale,
                Key::VaultScopeAll,
                &[("entries", Arg::Text(&count))],
            ),
        };
        let locked = !self.unlocked(cx);
        if locked {
            line.push_str(" \u{b7} ");
        }
        type_scale::SMALL
            .el()
            .flex()
            .flex_row()
            .items_center()
            .gap(px(4.))
            .text_color(t.text_tertiary)
            .child(line)
            .when(locked, |d| {
                d.child(icon(Icon::Lock, 14., t.text_tertiary))
                    .child(text(locale, Key::VaultScopeLocked))
            })
            .into_any_element()
    }

    fn toolbar(&self, locale: Locale, t: &Tokens, cx: &mut Context<Self>) -> AnyElement {
        let unlocked = self.unlocked(cx);
        let lock_label = text(locale, Key::VaultLock);
        let unlock_label = text(locale, Key::VaultUnlockEllipsis);
        // Measured to the wider of the two labels, so the swap moves nothing.
        let lock_w = ui::text_width(type_scale::UI, &lock_label, cx).max(ui::text_width(
            type_scale::UI,
            &unlock_label,
            cx,
        )) + 16.
            + 22.;
        let new_open = self.menu == Some(Menu::New(None));
        div()
            .h(px(28.))
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .child(
                ui::typing_box(self.search.read(cx).focus_handle(cx), false, t)
                    .flex_1()
                    .min_w(px(160.))
                    .h(px(28.))
                    .flex()
                    .items_center()
                    .gap(px(8.))
                    .child(icon(Icon::Search, 14., t.text_tertiary))
                    .child(
                        div()
                            .flex_1()
                            .child(Input::new(&self.search).appearance(false).px(px(0.))),
                    ),
            )
            .child(
                ui::button_icon(
                    "vault-lock-toggle",
                    if unlocked { Icon::Lock } else { Icon::LockOpen },
                    if unlocked { lock_label } else { unlock_label },
                    Variant::Secondary,
                    false,
                    t,
                )
                .w(px(lock_w))
                .justify_center()
                .on_click(cx.listener(move |page, _, _, cx| {
                    page.run(
                        if unlocked {
                            Command::VaultLock
                        } else {
                            Command::VaultUnlock
                        },
                        cx,
                    )
                })),
            )
            .child(
                div()
                    .relative()
                    .when(new_open, |d| d.child(self.menu_anchor.measure()))
                    .child(
                        ui::button_icon(
                            "vault-new",
                            Icon::Plus,
                            text(locale, Key::VaultNew),
                            Variant::Secondary,
                            false,
                            t,
                        )
                        .on_click(cx.listener(|page, _, _, cx| {
                            page.menu = Some(Menu::New(None));
                            cx.notify();
                        })),
                    ),
            )
            .into_any_element()
    }

    /// The table's rows and columns for the search, at `width`.
    fn set_table(&mut self, query: &str, width: f32, locale: Locale, cx: &App) {
        let Scope::List(project) = self.scope else {
            return;
        };
        let matching: Vec<VaultEntry> = self
            .entries
            .iter()
            .filter(|e| vm::matches(e, query))
            .cloned()
            .collect();
        let rows = table_rows(&vm::groups(&matching, project, &self.ws.read(cx).projects));
        self.cols = TableCols {
            wide: width >= 760.,
            user: matching
                .iter()
                .any(|e| e.username.as_deref().is_some_and(|u| !u.is_empty())),
            host: matching.iter().any(|e| !vm::hosts(e).is_empty()),
        };
        let key = format!(
            "{}|{:?}|{locale:?}",
            crate::zoom::factor(),
            type_scale::text_size()
        );
        if rows != self.rows || key != self.list_key {
            // The rows are measured again where the list stands: a write
            // never scrolls it.
            let top = self.list.logical_scroll_top();
            self.list.reset_with_uniform_height(rows.len(), px(32.));
            self.list.scroll_to(top);
            self.rows = rows;
            self.list_key = key;
        }
    }

    /// Scroll the table so that the entry `id` shows.
    fn show_row(&self, id: VaultEntryId) {
        if let Some(at) = self.rows.iter().position(|r| *r == TableRow::Entry(id)) {
            self.list.scroll_to_reveal_item(at);
        }
    }

    /// Every row of the table, for the stacked page.
    fn table(&self, locale: Locale, t: &Tokens, cx: &mut Context<Self>) -> AnyElement {
        let mut col = div().flex().flex_col();
        for at in 0..self.rows.len() {
            col = col.child(self.table_row(at, locale, t, cx));
        }
        col.into_any_element()
    }

    fn table_row(
        &self,
        at: usize,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let cols = self.cols;
        match self.rows.get(at) {
            None => div().into_any_element(),
            Some(TableRow::Help) => type_scale::SMALL
                .el()
                .pb(px(12.))
                .text_color(t.text_tertiary)
                .child(self.help(locale, t, cx))
                .into_any_element(),
            Some(TableRow::NoMatch) => {
                let query = self.search.read(cx).value().to_string();
                type_scale::READING
                    .el()
                    .text_color(t.text_secondary)
                    .child(tr(
                        locale,
                        Key::VaultNoMatch,
                        &[("query", Arg::Text(&query))],
                    ))
                    .into_any_element()
            }
            Some(TableRow::Columns) => div()
                .h(px(28.))
                .flex()
                .flex_row()
                .items_center()
                .gap(px(8.))
                .px(px(8.))
                .mx(px(-8.))
                .border_b(px(1.))
                .border_color(t.border_subtle)
                .text_color(t.text_tertiary)
                .child(div().w(px(16.)))
                .child(
                    type_scale::SMALL
                        .el()
                        .flex_1()
                        .child(text(locale, Key::VaultColTitle)),
                )
                .when(cols.wide && cols.user, |d| {
                    d.child(
                        type_scale::SMALL
                            .el()
                            .w(px(160.))
                            .child(text(locale, Key::VaultColUsername)),
                    )
                })
                .when(cols.wide && cols.host, |d| {
                    d.child(
                        type_scale::SMALL
                            .el()
                            .w(px(160.))
                            .child(text(locale, Key::VaultColHosts)),
                    )
                })
                .child(
                    type_scale::SMALL
                        .el()
                        .w(px(ACCESS_COL))
                        .child(text(locale, Key::VaultColAccess)),
                )
                .child(
                    type_scale::SMALL
                        .el()
                        .w(px(USED_COL))
                        .flex()
                        .justify_end()
                        .child(text(locale, Key::VaultColUsed)),
                )
                .into_any_element(),
            Some(TableRow::Group(level, count)) => self.group_header(*level, *count, locale, t, cx),
            Some(TableRow::Entry(id)) => match self.entry(*id) {
                Some(e) => self.entry_row(e, locale, t, cx),
                None => div().into_any_element(),
            },
        }
    }

    fn entry_row(
        &self,
        e: &VaultEntry,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let cols = self.cols;
        let copied = self
            .ws
            .read(cx)
            .vault
            .copied
            .as_ref()
            .filter(|c| c.entry == e.id)
            .map(|c| c.seconds_left());
        let id = e.id;
        let selected = self.selected == Some(id);
        let meta = if selected {
            t.text_secondary
        } else {
            t.text_tertiary
        };
        let hosts = vm::hosts(e);
        let first_host = hosts.first().cloned().map(|h| {
            if hosts.len() > 1 {
                format!(
                    "{h} {}",
                    tr(
                        locale,
                        Key::VaultSitesMore,
                        &[("n", Arg::Count(hosts.len() as u64 - 1))]
                    )
                )
            } else {
                h
            }
        });
        let folded = (!cols.wide)
            .then(|| vm::details(e))
            .filter(|s| !s.is_empty());
        let (hover, pressed) = (t.fill_hover, t.fill_pressed);
        let dash = || ui::empty_cell(t).text_color(meta).into_any_element();
        // Renamed in place, over the whole row.
        if let Some(edit) = self.editor_for(id, &Target::Title) {
            return div()
                .min_h(px(32.))
                .py(px(2.))
                .flex()
                .flex_row()
                .gap(px(8.))
                .child(div().h(px(28.)).flex().items_center().child(icon(
                    vm::kind_icon(e.kind),
                    14.,
                    t.text_secondary,
                )))
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .child(self.render_editor(edit, false, locale, t, cx)),
                )
                .into_any_element();
        }
        div()
            .id(SharedString::from(format!("vault-row-{}", id.0)))
            .h(px(32.))
            .px(px(8.))
            .mx(px(-8.))
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .rounded(px(RADIUS_SM))
            .when(selected, |d| d.bg(t.fill_selected))
            .when(!selected, |d| d.hover(move |s| s.bg(hover)))
            .active(move |s| s.bg(pressed))
            .child(icon(vm::kind_icon(e.kind), 14., t.text_secondary))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .flex()
                    .flex_row()
                    .items_baseline()
                    .gap(px(8.))
                    .child(
                        type_scale::UI
                            .el()
                            .truncate()
                            .text_color(t.text_primary)
                            .child(e.title.clone()),
                    )
                    .children(vm::cert_days(e).zip(e.cert_ends()).map(|(days, ends)| {
                        let date = crate::when::date(locale, ends);
                        type_scale::SMALL
                            .el()
                            .id(SharedString::from(format!("vault-cert-{}", id.0)))
                            .flex_shrink_0()
                            // The glyph out of the flow: the words keep the
                            // title's baseline.
                            .relative()
                            .pl(px(18.))
                            .text_color(t.text_secondary)
                            .tooltip(ui::tip(format!("{date}, {}", vm::cert_words(locale, days))))
                            .child(div().absolute().left_0().top(px(1.)).child(icon(
                                Icon::ClockAlert,
                                14.,
                                t.warning,
                            )))
                            .child(if days < 0 {
                                text(locale, Key::VaultCertExpired)
                            } else {
                                let short = crate::when::day_month(locale, ends);
                                tr(
                                    locale,
                                    Key::VaultCertExpiresShort,
                                    &[("date", Arg::Text(&short))],
                                )
                            })
                    }))
                    .children(folded.map(|f| {
                        type_scale::SMALL
                            .el()
                            .min_w_0()
                            .truncate()
                            .text_color(meta)
                            .child(f)
                    })),
            )
            .when(cols.wide && cols.user, |d| {
                d.child(
                    type_scale::SMALL
                        .el()
                        .w(px(160.))
                        .truncate()
                        .text_color(t.text_secondary)
                        .child(match e.username.clone().filter(|u| !u.is_empty()) {
                            Some(user) => user.into_any_element(),
                            None => dash(),
                        }),
                )
            })
            .when(cols.wide && cols.host, |d| {
                d.child(
                    type_scale::SMALL
                        .el()
                        .w(px(160.))
                        .truncate()
                        .text_color(t.text_secondary)
                        .child(match first_host.clone() {
                            Some(host) => host.into_any_element(),
                            None => dash(),
                        }),
                )
            })
            // While its value is on the clipboard, the countdown takes the
            // place of both cells.
            .map(|d| match copied {
                Some(n) => d.child(
                    type_scale::SMALL
                        .el()
                        .w(px(ACCESS_COL + USED_COL + 8.))
                        .text_color(meta)
                        .font_features(type_scale::tabular())
                        .child(tr(locale, Key::VaultClearsIn, &[("n", Arg::Count(n))])),
                ),
                None => d
                    .child(access::access_cell(e, meta, locale, t).w(px(ACCESS_COL)))
                    .child(
                        type_scale::SMALL
                            .el()
                            .w(px(USED_COL))
                            .flex()
                            .justify_end()
                            .text_color(meta)
                            .font_features(type_scale::tabular())
                            .child(match e.last_used_at {
                                Some(at) => crate::when::compact(locale, at).into_any_element(),
                                None => dash(),
                            }),
                    ),
            })
            .on_click(cx.listener(move |page, event: &gpui::ClickEvent, _, cx| {
                if event.click_count() >= 2 {
                    cx.emit(PageEvent::Open(Route::VaultEntry(id)));
                } else {
                    page.select(id, cx);
                }
            }))
            .into_any_element()
    }

    fn reader_top(
        &self,
        e: &VaultEntry,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let id = e.id;
        div()
            .h(px(28.))
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .child(icon(vm::kind_icon(e.kind), 16., t.text_secondary))
            .child(
                type_scale::UI_STRONG
                    .el()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .text_color(t.text_primary)
                    .child(e.title.clone()),
            )
            .child(
                ui::button(
                    "vault-reader-open",
                    text(locale, Key::VaultOpen),
                    Variant::Ghost,
                    false,
                    t,
                )
                .on_click(
                    cx.listener(move |_, _, _, cx| cx.emit(PageEvent::Open(Route::VaultEntry(id)))),
                ),
            )
            .child(self.entry_menu_button(id, t, cx))
            .into_any_element()
    }

    /// The page before its first load has answered, or when it failed.
    fn stand_in(&self, locale: Locale, t: &Tokens, cx: &Context<Self>) -> Option<gpui::Div> {
        page_state::stand_in(&self.load, "vault", locale, t, cx, |page, cx| {
            page.load.retry(cx);
            page.reload(cx);
        })
    }

    /// The entry's title, or its editor.
    fn entry_title(
        &self,
        e: &VaultEntry,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let id = e.id;
        if let Some(edit) = self.editor_for(id, &Target::Title) {
            div()
                .w_full()
                .child(self.render_editor(edit, false, locale, t, cx))
                .into_any_element()
        } else {
            type_scale::TITLE
                .el()
                .id("vault-entry-title")
                .truncate()
                .text_color(t.text_primary)
                .cursor_text()
                .child(e.title.clone())
                .tooltip(ui::tip(e.title.clone()))
                .on_click(cx.listener(move |page, _, window, cx| {
                    page.open_editor(id, Target::Title, window, cx)
                }))
                .into_any_element()
        }
    }

    /// The entry went to the trash while its page was open.
    fn gone_notice(&self, locale: Locale, t: &Tokens) -> Option<AnyElement> {
        self.gone.then(|| {
            ui::notice(
                Some((Icon::Info, t.text_secondary)),
                text(locale, Key::DeletedNotice),
                t,
            )
            .into_any_element()
        })
    }

    /// The entry page's title line: the title, then the entry menu.
    fn entry_head(
        &self,
        title: AnyElement,
        id: VaultEntryId,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        div()
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .child(div().flex_1().min_w_0().child(title))
            .child(self.entry_menu_button(id, t, cx))
            .into_any_element()
    }

    fn empty_state(
        &self,
        title: Key,
        body: String,
        button: (Key, Command),
        t: &Tokens,
        locale: Locale,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let (label, command) = button;
        div()
            .flex()
            .flex_col()
            .items_start()
            .gap(px(8.))
            .max_w(px(ui::prose_measure()))
            .child(
                type_scale::HEADING
                    .el()
                    .text_color(t.text_primary)
                    .child(text(locale, title)),
            )
            .child(
                type_scale::READING
                    .el()
                    .text_color(t.text_secondary)
                    .child(body),
            )
            .child(
                div()
                    .mt(px(8.))
                    .relative()
                    .when(
                        command == Command::VaultNew && self.menu == Some(Menu::New(None)),
                        |d| d.child(self.menu_anchor.measure()),
                    )
                    .child(
                        ui::button(
                            "vault-empty-action",
                            text(locale, label),
                            Variant::Primary,
                            false,
                            t,
                        )
                        .on_click(cx.listener(move |page, _, _, cx| {
                            if command == Command::VaultNew {
                                page.menu = Some(Menu::New(None));
                                cx.notify();
                            } else {
                                page.run(command, cx);
                            }
                        })),
                    ),
            )
            .into_any_element()
    }

    fn render_list(
        &mut self,
        window: &mut Window,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        use ui::fitted::{Column, Item, Region, Shape};
        let title = page_title(locale, t);
        let exists = self.ws.read(cx).vault.info.is_some();
        if !exists {
            let head = ui::fitted::head(title, None, t);
            let body = self.empty_state(
                Key::VaultNoneTitle,
                text(locale, Key::VaultNoneBody),
                (Key::VaultCreateEllipsis, Command::VaultCreate),
                t,
                locale,
                cx,
            );
            return ui::fitted::whole(head, body);
        }
        if let Some(state) = self.stand_in(locale, t, cx) {
            return ui::fitted::whole(ui::fitted::head(title, None, t), state);
        }
        if self.entries.is_empty() {
            let line = self.scope_line(locale, t, cx);
            let head = ui::fitted::head(title, Some(line), t);
            let body = match self.scope {
                Scope::List(Some(_)) => text(locale, Key::VaultEmptyBodyProject),
                _ => text(locale, Key::VaultEmptyBody),
            };
            let body = self.empty_state(
                Key::VaultEmptyTitle,
                body,
                (Key::VaultNew, Command::VaultNew),
                t,
                locale,
                cx,
            );
            return ui::fitted::whole(head, body);
        }
        let query = self.search.read(cx).value().to_string();
        let columns = ui::fitted::columns(ui::page_grid::GridPage::Vault);
        self.reader = columns.is_some();
        let selected = self.selected.and_then(|id| self.entry(id).cloned());
        if let Some(widths) = columns {
            let line = self.scope_line(locale, t, cx);
            let a = widths[0];
            let b = widths[1];
            let table_w = a - 2. * ui::fitted::REGION_SIDE;
            self.set_table(&query, table_w, locale, cx);
            let table = Region {
                key: "vault.list",
                header: Some(self.toolbar(locale, t, cx)),
                body: Some(ui::fitted::lazy_list(
                    &self.list,
                    cx.processor(|page, at: usize, _, cx| {
                        let t = cx.global::<Tokens>().clone();
                        page.table_row(at, settings::locale(cx), &t, cx)
                    }),
                )),
                shape: Shape::FLEX.lazy(),
            };
            let reader_body = selected.as_ref().map(|e| {
                let body = div()
                    .flex()
                    .flex_col()
                    .child(self.properties(e, locale, t, cx))
                    .child(
                        div()
                            .mt(px(24.))
                            .child(self.secrets_header(e, locale, t, cx)),
                    )
                    .child(div().mt(px(8.)).child(self.secrets(
                        e,
                        b - 2. * ui::fitted::REGION_SIDE,
                        locale,
                        t,
                        cx,
                    )))
                    .into_any_element();
                self.drop_zone(e, body, t, cx)
            });
            let reader = Region {
                key: "vault.reader",
                header: selected.as_ref().map(|e| self.reader_top(e, locale, t, cx)),
                body: reader_body,
                shape: Shape::FLEX,
            };
            let head = ui::fitted::head(page_title(locale, t), Some(line), t);
            let extra = format!("{:?}", self.scope);
            if let Some(page) = ui::fitted::page(
                &self.fit,
                cx.entity_id(),
                &extra,
                head,
                vec![
                    Column {
                        width: a,
                        items: vec![Item::Region(table)],
                    },
                    Column {
                        width: b,
                        items: vec![Item::Region(reader)],
                    },
                ],
                None,
                t,
            ) {
                return page;
            }
        }
        // Stacked: the head, then the table alone; Enter opens the entry.
        let _ = window;
        let width = ui::page_group().map_or(600., |g| g.width) - 64.;
        self.set_table(&query, width, locale, cx);
        ui::page_scroll("vault-page")
            .child(
                ui::column()
                    .child(title)
                    .child(self.scope_line(locale, t, cx))
                    .child(div().mt(px(16.)).child(self.toolbar(locale, t, cx)))
                    .child(div().mt(px(12.)).child(self.table(locale, t, cx))),
            )
            .into_any_element()
    }

    // ---- an entry's page ----

    fn render_entry(&mut self, locale: Locale, t: &Tokens, cx: &mut Context<Self>) -> AnyElement {
        use ui::fitted::{Column, Item, Region, Shape};
        let Some(e) = self.entries.first().cloned() else {
            let head = ui::fitted::head(page_title(locale, t), None, t);
            // In the trash before the page opened: the deleted notice.
            return match self.stand_in(locale, t, cx) {
                Some(state) => ui::fitted::whole(head, state),
                None => ui::fitted::whole(head, div().children(self.gone_notice(locale, t))),
            };
        };
        let id = e.id;
        let columns = ui::fitted::columns(ui::page_grid::GridPage::VaultEntry);
        if let Some(widths) = columns {
            let (a, b) = (widths[0], widths[1]);
            let properties = Region {
                key: "vault_entry.properties",
                header: None,
                body: Some(self.properties(&e, locale, t, cx)),
                shape: Shape::CONTENT,
            };
            let secrets = Region {
                key: "vault_entry.secrets",
                header: Some(self.secrets_header(&e, locale, t, cx)),
                body: Some(self.secrets(&e, a - 2. * ui::fitted::REGION_SIDE, locale, t, cx)),
                shape: Shape::FLEX,
            };
            let access = Region {
                key: "vault_entry.access",
                header: Some(access::access_header(locale, t)),
                body: Some(self.access(&e, locale, t, cx)),
                shape: Shape::capped(0.45),
            };
            let activity = Region {
                key: "vault_entry.activity",
                header: Some(self.activity_header(locale, t)),
                body: Some(self.activity(&e, locale, t, cx)),
                shape: Shape::FLEX,
            };
            let head = {
                let title = self.entry_title(&e, locale, t, cx);
                ui::fitted::head(self.entry_head(title, id, t, cx), None, t)
            };
            if let Some(page) = ui::fitted::page(
                &self.fit,
                cx.entity_id(),
                &format!("{:?}", self.scope),
                head,
                vec![
                    Column {
                        width: a,
                        items: vec![Item::Region(properties), Item::Region(secrets)],
                    },
                    Column {
                        width: b,
                        items: vec![Item::Region(access), Item::Region(activity)],
                    },
                ],
                self.gone_notice(locale, t),
                t,
            ) {
                return page;
            }
        }
        let width = ui::page_group().map_or(600., |g| g.width) - 64.;
        let title = self.entry_title(&e, locale, t, cx);
        ui::page_scroll("vault-entry-page")
            .child(
                ui::column()
                    .children(self.gone_notice(locale, t))
                    .child(
                        div()
                            .h(px(type_scale::TITLE.line))
                            .child(self.entry_head(title, id, t, cx)),
                    )
                    .child(div().mt(px(16.)).child(self.properties(&e, locale, t, cx)))
                    .child(
                        div()
                            .mt(px(32.))
                            .child(self.secrets_header(&e, locale, t, cx)),
                    )
                    .child(
                        div()
                            .mt(px(8.))
                            .child(self.secrets(&e, width, locale, t, cx)),
                    )
                    .child(div().mt(px(32.)).child(access::access_header(locale, t)))
                    .child(div().mt(px(8.)).child(self.access(&e, locale, t, cx)))
                    .child(div().mt(px(32.)).child(self.activity_header(locale, t)))
                    .child(div().mt(px(8.)).child(self.activity(&e, locale, t, cx))),
            )
            .into_any_element()
    }
}

/// The dialog over the page.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Modal {
    /// The preview of a .env, and what becomes of its file.
    Env,
    EnvDone,
    /// The password of a file.
    Password,
}

/// A dialog over the page, `width` wide, with the keyboard in `focus`.
fn dialog(
    id: &'static str,
    width: f32,
    focus: &FocusHandle,
    body: gpui::Div,
    t: &Tokens,
) -> AnyElement {
    gpui::deferred(
        div()
            .id(id)
            .track_focus(focus)
            .absolute()
            .inset_0()
            .flex()
            .items_center()
            .justify_center()
            .bg(t.scrim)
            .occlude()
            .child(
                div()
                    .w(px(width))
                    .max_h(gpui::relative(0.8))
                    .flex()
                    .flex_col()
                    .p(px(24.))
                    .bg(t.bg_overlay)
                    .border(px(1.))
                    .border_color(t.border_default)
                    .rounded(px(crate::theme::RADIUS_XL))
                    .shadow(vec![t.shadow_overlay()])
                    .child(body),
            ),
    )
    .with_priority(2)
    .into_any_element()
}

/// A dialog's buttons, at its right.
fn button_row(buttons: Vec<AnyElement>) -> gpui::Div {
    div()
        .mt(px(24.))
        .flex()
        .flex_row()
        .justify_end()
        .gap(px(8.))
        .children(buttons)
}

/// The inline error under a field (components.md 5).
fn error_line(words: String, t: &Tokens) -> AnyElement {
    type_scale::SMALL
        .el()
        .flex()
        .flex_row()
        .gap(px(4.))
        .text_color(t.danger)
        .child(icon(Icon::TriangleAlert, 14., t.danger))
        .child(div().min_w_0().child(words))
        .into_any_element()
}

/// "Name for Claude Code: V-12.password", a row label's tooltip.
fn ref_tip(locale: Locale, id: VaultEntryId, name: &str) -> String {
    tr(
        locale,
        Key::VaultFieldRefTip,
        &[("ref", Arg::Text(&format!("{id}.{name}")))],
    )
}

/// Why no field can be added any more.
fn limit_text(kind: VaultKind, locale: Locale) -> String {
    text(
        locale,
        if kind == VaultKind::EnvVars {
            Key::VaultEnvLimit
        } else {
            Key::VaultFieldLimit
        },
    )
}

/// An add chip of the properties block: `plus` 14 and the row's name.
fn add_chip(
    id: &'static str,
    label: String,
    disabled: bool,
    t: &Tokens,
) -> gpui::Stateful<gpui::Div> {
    let (hover, pressed) = (t.fill_hover, t.fill_pressed);
    let color = if disabled {
        t.text_disabled
    } else {
        t.text_tertiary
    };
    ui::focusable(
        type_scale::SMALL
            .el()
            .id(SharedString::from(format!("vault-add-{id}"))),
        t,
        false,
    )
    .flex()
    .flex_row()
    .items_center()
    .gap(px(4.))
    .h(px(24.))
    .px(px(8.))
    .rounded(px(RADIUS_SM))
    .text_color(color)
    .when(!disabled, |d| {
        d.hover(move |s| s.bg(hover)).active(move |s| s.bg(pressed))
    })
    .child(icon(Icon::Plus, 14., color))
    .child(label)
}

/// The database engines, product names never translated.
const ENGINES: [(&str, &str); 5] = [
    ("postgresql", "PostgreSQL"),
    ("mysql", "MySQL"),
    ("sqlserver", "SQL Server"),
    ("oracle", "Oracle"),
    ("mongodb", "MongoDB"),
];

/// The page's load: the entries listed, or the page's entry alone.
fn query(db: &crate::db::Db, scope: Scope, cx: &App) -> Task<acta_core::Result<Vec<VaultEntry>>> {
    db.load(cx, move |store| match scope {
        Scope::List(project) => store.vault_entries(project),
        Scope::Entry(id) => store.vault_entry(id).map(|e| vec![e]),
    })
}

fn locked_line(words: String, t: &Tokens) -> AnyElement {
    type_scale::SMALL
        .el()
        .flex()
        .flex_row()
        .items_center()
        .gap(px(4.))
        .text_color(t.text_tertiary)
        .child(icon(Icon::Lock, 14., t.text_tertiary))
        .child(words)
        .into_any_element()
}

fn page_title(locale: Locale, t: &Tokens) -> AnyElement {
    type_scale::TITLE
        .el()
        .text_color(t.text_primary)
        .child(text(locale, Key::VaultTitle))
        .into_any_element()
}

impl Render for VaultPage {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let t = cx.global::<Tokens>().clone();
        let locale = settings::locale(cx);
        // A new entry opens with its title to type.
        if let Scope::Entry(id) = self.scope
            && self.load.answered()
            && NEW_ENTRY.with(|n| n.get()) == Some(id)
        {
            NEW_ENTRY.with(|n| n.set(None));
            self.fresh = Some(id);
            self.open_editor(id, Target::Title, window, cx);
        }
        if let Some(left) = self.left.take().filter(|h| h.contains_focused(window, cx)) {
            drop(left);
            window.focus(&self.focus, cx);
        }
        // A dialog that goes, or gives way to the next, takes its focused
        // button with it: the page has the keyboard again.
        let modal = self.modal();
        if self.modal_was != modal && self.modal.contains_focused(window, cx) {
            window.focus(&self.focus, cx);
        }
        self.modal_was = modal;
        // The Overview's certificate line opens the page on an entry.
        if let Scope::List(_) = self.scope
            && self.load.answered()
            && let Some(id) = SHOW_ENTRY.with(|n| n.take())
            && self.entry(id).is_some()
        {
            self.search
                .update(cx, |s, cx| s.set_value(String::new(), window, cx));
            self.select(id, cx);
            self.show_row(id);
        }
        let body = match self.scope {
            Scope::List(_) => self.render_list(window, locale, &t, cx),
            Scope::Entry(_) => {
                let page = self.render_entry(locale, &t, cx);
                match self.entries.first() {
                    Some(e) if !self.gone => self.drop_zone(e, page, &t, cx),
                    _ => page,
                }
            }
        };
        let keys = cx.listener(|page, event: &KeyDownEvent, window, cx| {
            let k = &event.keystroke;
            // A dialog over the page takes every key: Enter and Esc answer
            // it, unless one of its buttons has the keyboard. What is typed
            // for a file's password goes on to its input: a stopped key
            // types nothing.
            if let Some(modal) = page.modal() {
                let here = page.focus.is_focused(window) || page.modal.is_focused(window);
                match modal {
                    Modal::Password if k.key == "escape" => page.close_password(window, cx),
                    Modal::Password => return,
                    _ if here || k.key == "escape" => page.answer_env(event, window, cx),
                    _ => {}
                }
                cx.stop_propagation();
                return;
            }
            // An unlock is asked: a key that lands here was meant for it.
            if page.pending.is_some() {
                return;
            }
            if page.edit.is_some() || page.field_editor.is_some() {
                return;
            }
            if page.focus.is_focused(window) && page.entry_key(event, window, cx) {
                cx.stop_propagation();
                return;
            }
            if !matches!(page.scope, Scope::List(_)) {
                return;
            }
            let query = page.search.read(cx).value().to_string();
            let ids: Vec<VaultEntryId> = page.listed(&query, cx).iter().map(|e| e.id).collect();
            let at = page.selected.and_then(|s| ids.iter().position(|i| *i == s));
            // From the search input, to the row the reader shows.
            if k.key == "down" && !page.focus.is_focused(window) {
                window.focus(&page.focus, cx);
                if let Some(i) = at {
                    page.show_row(ids[i]);
                    cx.notify();
                    cx.stop_propagation();
                    return;
                }
            }
            let next = match k.key.as_str() {
                "down" => at.map_or(0, |i| (i + 1).min(ids.len().saturating_sub(1))),
                "up" => at.map_or(0, |i| i.saturating_sub(1)),
                "home" => 0,
                "end" => ids.len().saturating_sub(1),
                "enter" => {
                    if let Some(id) = page.selected {
                        cx.emit(PageEvent::Open(Route::VaultEntry(id)));
                        cx.stop_propagation();
                    }
                    return;
                }
                _ => return,
            };
            if let Some(id) = ids.get(next) {
                page.select(*id, cx);
                page.show_row(*id);
                cx.stop_propagation();
            }
        });
        div()
            .size_full()
            .relative()
            .track_focus(&self.focus)
            .key_context("VaultPage")
            .on_key_down(keys)
            .when(modal.is_some(), |d| {
                d.on_action(
                    cx.listener(|page, _: &crate::shell::FocusNext, window, cx| {
                        page.focus_in_modal(true, window, cx)
                    }),
                )
                .on_action(cx.listener(
                    |page, _: &crate::shell::FocusPrevious, window, cx| {
                        page.focus_in_modal(false, window, cx)
                    },
                ))
            })
            .child(body)
            .children(self.render_menu(locale, &t, cx))
            .children(self.render_popover())
            .children(self.render_preview(locale, &t, cx))
            .children(self.render_password(locale, &t, cx))
            .when(modal == Some(Modal::EnvDone), |d| {
                d.children(self.render_env_done(locale, &t, cx))
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A vault of `n` logins at All, and one in the project.
    fn vault(n: usize) -> (crate::db::Db, tempfile::TempDir) {
        use acta_core::vault::{MasterPassword, UnlockedVault};
        let (db, dir) = crate::page_state::test_support::temp_db();
        let mut store = db.lock();
        UnlockedVault::create(
            &mut store,
            &MasterPassword::new("alexandre-test-password".into()),
        )
        .unwrap();
        let project = store.create_project("Acta", "", Author::Human).unwrap();
        for i in 0..n {
            store
                .create_vault_entry(
                    &format!("Login {i:03} of Alexandre"),
                    VaultKind::Login,
                    ContactLevel::All,
                    Author::Human,
                )
                .unwrap();
        }
        store
            .create_vault_entry(
                "Staging",
                VaultKind::Login,
                ContactLevel::Project(project),
                Author::Human,
            )
            .unwrap();
        drop(store);
        (db, dir)
    }

    fn draw(
        cx: &mut gpui::TestAppContext,
        db: &crate::db::Db,
        size: (f32, f32),
        check: impl FnOnce(&VaultPage),
    ) {
        let drawn = ui::fitted::test_support::draw(cx, size, |window, cx| {
            let ws = cx.new(|cx| Workspace::new(db.clone(), cx));
            ws.update(cx, |ws, cx| ws.reload(cx));
            VaultPage::new(ws, Scope::List(None), window, cx)
        });
        drawn.page.read_with(drawn.cx, |page, _| check(page));
    }

    #[test]
    fn a_table_with_no_match_keeps_its_help_line() {
        assert_eq!(table_rows(&[]), [TableRow::Help, TableRow::NoMatch]);
    }

    /// The table and the reader, side by side at every fitted width; the
    /// table is a list that knows all its rows.
    #[gpui::test]
    fn the_vault_is_a_table_beside_its_reader(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = vault(200);
        draw(cx, &db, (1180., 840.), |page| {
            assert_eq!(
                page.fit.borrow().shown(),
                [vec!["vault.list"], vec!["vault.reader"]]
            );
            // Help, column labels, two level headers and 201 entries.
            assert_eq!(page.rows.len(), 205);
            assert_eq!(page.list.item_count(), 205);
            assert_eq!(page.rows[2], TableRow::Group(ContactLevel::All, 200));
        });
    }

    /// The entry in the reader goes while a value is typed over it: the
    /// input goes with the value, and the table's keys work at once.
    #[gpui::test]
    fn an_entry_that_goes_takes_what_was_typed_with_it(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = vault(3);
        let drawn = ui::fitted::test_support::draw(cx, (1180., 840.), |window, cx| {
            let ws = cx.new(|cx| Workspace::new(db.clone(), cx));
            ws.update(cx, |ws, cx| ws.reload(cx));
            VaultPage::new(ws, Scope::List(None), window, cx)
        });
        let page = drawn.page.clone();
        let cx = drawn.cx;
        let gone = page.update_in(cx, |page, window, cx| {
            let id = page.selected.unwrap();
            // The vault is locked here: the title stands for any value.
            page.open_editor(id, Target::Title, window, cx);
            assert!(page.editor_focus(cx).unwrap().is_focused(window));
            id
        });
        cx.run_until_parked();
        db.lock()
            .delete(Record::VaultEntry(gone), Author::Human)
            .unwrap();
        page.update(cx, |page, cx| page.reload(cx));
        cx.run_until_parked();
        let next = page.update_in(cx, |page, window, _| {
            assert!(page.edit.is_none());
            assert!(page.focus.is_focused(window));
            assert_ne!(page.selected, Some(gone));
            page.selected.unwrap()
        });
        cx.simulate_keystrokes("down");
        page.read_with(cx, |page, _| {
            assert!(page.selected.is_some_and(|id| id != next));
        });
    }

    /// On the entry's own page too: the input, a revealed value and a `.env`
    /// preview go with the entry.
    #[gpui::test]
    fn an_entry_page_forgets_what_it_showed_of_an_entry_gone(cx: &mut gpui::TestAppContext) {
        use acta_core::vault::{MasterPassword, SecretValue, UnlockedVault};
        let (db, _dir) = vault(1);
        let (key, id) = {
            let mut store = db.lock();
            let password = MasterPassword::new("alexandre-test-password".into());
            let key = UnlockedVault::unlock(&store, &password).unwrap();
            let id = store.vault_entries(None).unwrap()[0].id;
            let secret = SecretValue::new("hunter2-Alexandre".into());
            key.set_secret(
                &mut store,
                id,
                &SecretField::Password,
                Some(&secret),
                Author::Human,
            )
            .unwrap();
            (key, id)
        };
        let drawn = ui::fitted::test_support::draw(cx, (1180., 840.), |window, cx| {
            let ws = cx.new(|cx| Workspace::new(db.clone(), cx));
            ws.update(cx, |ws, cx| {
                ws.reload(cx);
                ws.vault_unlocked(key, cx);
            });
            VaultPage::new(ws, Scope::Entry(id), window, cx)
        });
        let page = drawn.page.clone();
        let cx = drawn.cx;
        page.update_in(cx, |page, window, cx| {
            window.activate_window();
            page.reveal(id, SecretField::Password, window, cx);
        });
        cx.run_until_parked();
        page.update_in(cx, |page, window, cx| {
            assert!(page.ws.read(cx).vault.revealed.is_some());
            page.open_editor(id, Target::Secret(SecretField::Password), window, cx);
            let read = v::parse_env("TOKEN=hunter2");
            page.preview = Some(EnvPreview {
                entry: id,
                read,
                source: None,
            });
        });
        db.lock()
            .delete(Record::VaultEntry(id), Author::Human)
            .unwrap();
        page.update(cx, |page, cx| page.reload(cx));
        cx.run_until_parked();
        page.update_in(cx, |page, window, cx| {
            assert!(page.gone && page.edit.is_none() && page.preview.is_none());
            assert!(page.ws.read(cx).vault.revealed.is_none());
            assert!(page.focus.is_focused(window));
        });
    }

    /// The person turns access on: the entry holds it, the activity region
    /// is there, and an undo takes the access back without bringing back
    /// what a session had been allowed.
    #[gpui::test]
    async fn access_is_one_undo_step_and_never_gives_back_a_permission(
        cx: &mut gpui::TestAppContext,
    ) {
        use acta_core::vault::{VaultEntryPatch, VaultUse};
        let (db, _dir) = vault(1);
        let id = db.lock().vault_entries(None).unwrap()[0].id;
        let drawn = ui::fitted::test_support::draw(cx, (1180., 840.), |window, cx| {
            let ws = cx.new(|cx| Workspace::new(db.clone(), cx));
            ws.update(cx, |ws, cx| ws.reload(cx));
            VaultPage::new(ws, Scope::Entry(id), window, cx)
        });
        let ws = drawn.page.read_with(drawn.cx, |page, _| page.ws.clone());
        let cx = drawn.cx;
        let access = || db.lock().vault_entry(id).unwrap().access;
        let write = ws.update(cx, |ws, cx| {
            ws.write_vault_access(id, cx, |a| (a.on, a.sign_in) = (true, true))
        });
        assert!(write.await.is_ok());
        cx.run_until_parked();
        assert!(access().allows(VaultUse::SignIn));
        let broker = ws.read_with(cx, |ws, _| ws.vault_broker.clone());
        broker.allow_for_test("s1", id);
        // Off, then back on by an undo.
        let write = ws.update(cx, |ws, cx| ws.write_vault_access(id, cx, |a| a.on = false));
        assert!(write.await.is_ok());
        assert!(broker.allowances(id).is_empty());
        broker.allow_for_test("s1", id);
        let undone = ws.update(cx, |ws, cx| ws.undo_active(None, cx)).await;
        assert!(undone.is_some() && access().on);
        cx.run_until_parked();
        assert!(broker.allowances(id).is_empty());

        // A kind that offers no use shares nothing; one undo puts back both.
        broker.allow_for_test("s1", id);
        let write = ws.update(cx, |ws, cx| {
            ws.write_vault_entry(id, cx, move |store| {
                let patch = VaultEntryPatch {
                    kind: Some(VaultKind::SecretNote),
                    ..Default::default()
                };
                store.update_vault_entry(id, patch, Author::Human)
            })
        });
        assert!(write.await.is_ok());
        assert!(!access().on && !access().sign_in);
        assert!(broker.allowances(id).is_empty());
        let undone = ws.update(cx, |ws, cx| ws.undo_active(None, cx)).await;
        assert!(undone.is_some());
        assert_eq!(db.lock().vault_entry(id).unwrap().kind, VaultKind::Login);
        assert!(access().on && access().sign_in);
    }

    /// What needs the vault unlocked waits for the unlock it asks: done
    /// after it, dropped when it is cancelled.
    #[gpui::test]
    fn an_action_waits_for_its_unlock(cx: &mut gpui::TestAppContext) {
        use acta_core::vault::{MasterPassword, UnlockedVault};
        let (db, _dir) = vault(1);
        let id = db.lock().vault_entries(None).unwrap()[0].id;
        let drawn = ui::fitted::test_support::draw(cx, (1180., 840.), |window, cx| {
            let ws = cx.new(|cx| Workspace::new(db.clone(), cx));
            ws.update(cx, |ws, cx| ws.reload(cx));
            VaultPage::new(ws, Scope::Entry(id), window, cx)
        });
        let page = drawn.page.clone();
        let cx = drawn.cx;
        let ask = |cx: &mut gpui::VisualTestContext| {
            page.update_in(cx, |page, window, cx| {
                page.open_editor(id, Target::Secret(SecretField::Password), window, cx);
                assert!(page.edit.is_none() && page.pending.is_some());
            })
        };
        let over = |cx: &mut gpui::VisualTestContext| {
            page.update(cx, |page, cx| {
                page.ws.update(cx, |ws, cx| {
                    ws.vault.unlock_over += 1;
                    ws.vault.unlock_done = ws.vault.lock.is_unlocked();
                    cx.notify();
                })
            });
            cx.run_until_parked();
        };
        ask(cx);
        over(cx);
        page.read_with(cx, |page, _| {
            assert!(page.edit.is_none() && page.pending.is_none());
        });
        ask(cx);
        let password = MasterPassword::new("alexandre-test-password".into());
        let key = UnlockedVault::unlock(&db.lock(), &password).unwrap();
        page.update(cx, |page, cx| {
            page.ws.update(cx, |ws, cx| ws.vault_unlocked(key, cx))
        });
        over(cx);
        // The generator's value lands in the input, and is not saved.
        page.update_in(cx, |page, window, cx| {
            assert!(page.edit.is_some());
            page.generate(window, cx);
            let view = page
                .edit
                .as_ref()
                .unwrap()
                .generator
                .as_ref()
                .unwrap()
                .0
                .clone();
            view.update(cx, |_, cx| cx.emit(GeneratorEvent::Use));
        });
        cx.run_until_parked();
        page.read_with(cx, |page, cx| {
            let edit = page.edit.as_ref().unwrap();
            assert!(edit.generator.is_none());
            assert!(!edit.input.value(cx).is_empty());
            assert!(!page.entries[0].has(&SecretField::Password));
        });
        // An unlock whose dialog was replaced opens nothing, and neither
        // does one asked for an entry the page left.
        for replaced in [true, false] {
            page.update(cx, |page, cx| {
                page.pending = Some(Box::new(|page, _, _| page.gone = true));
                if replaced {
                    page.ws.update(cx, |ws, cx| {
                        ws.vault.unlock_over += 1;
                        ws.vault.unlock_done = false;
                        cx.notify();
                    });
                } else {
                    page.show(None, cx);
                }
            });
            cx.run_until_parked();
            page.read_with(cx, |page, _| assert!(page.pending.is_none() && !page.gone));
        }
        page.update_in(cx, |page, window, cx| {
            page.open_editor(id, Target::Secret(SecretField::Password), window, cx)
        });
        // A lock takes the typed value with it.
        page.update(cx, |page, cx| {
            page.ws.update(cx, |ws, cx| ws.lock_vault(cx))
        });
        cx.run_until_parked();
        page.read_with(cx, |page, _| assert!(page.edit.is_none()));
        // A public field needs no key: its editor outlives a lock.
        let relock = |secret: bool, cx: &mut gpui::VisualTestContext| {
            page.update_in(cx, |page, window, cx| {
                page.open_field_editor(id, FieldEdit::Add { secret }, window, cx);
                page.vault_turned(cx);
                page.field_editor.is_some()
            })
        };
        assert!(relock(false, cx));
        assert!(!relock(true, cx));
    }

    /// On an Environment variables entry the `plus` adds a sealed variable;
    /// the "Field" chip's public field says it is one.
    #[gpui::test]
    fn a_variable_is_always_sealed(cx: &mut gpui::TestAppContext) {
        use acta_core::vault::{MasterPassword, UnlockedVault};
        let (db, _dir) = vault(0);
        let (key, id) = {
            let mut store = db.lock();
            let password = MasterPassword::new("alexandre-test-password".into());
            let key = UnlockedVault::unlock(&store, &password).unwrap();
            let id = store
                .create_vault_entry(
                    "web .env",
                    VaultKind::EnvVars,
                    ContactLevel::All,
                    Author::Human,
                )
                .unwrap();
            (key, id)
        };
        let drawn = ui::fitted::test_support::draw(cx, (1180., 840.), |window, cx| {
            let ws = cx.new(|cx| Workspace::new(db.clone(), cx));
            ws.update(cx, |ws, cx| {
                ws.reload(cx);
                ws.vault_unlocked(key, cx);
            });
            VaultPage::new(ws, Scope::Entry(id), window, cx)
        });
        let page = drawn.page.clone();
        let cx = drawn.cx;
        for (secret, name) in [(true, "STRIPE_KEY"), (false, "Owner")] {
            page.update_in(cx, |page, window, cx| {
                page.open_field_editor(id, FieldEdit::Add { secret }, window, cx);
                let editor = page.field_editor.as_ref().unwrap().0.clone();
                editor.update(cx, |f, cx| {
                    assert_eq!(f.offers_secret(), !secret);
                    f.dev_type(name, "alexandre", window, cx);
                });
                page.save_field(window, cx);
                assert!(page.field_editor.is_none());
            });
            cx.run_until_parked();
        }
        let e = db.lock().vault_entry(id).unwrap();
        let fields: Vec<(&str, bool, Option<&str>)> = e
            .fields
            .iter()
            .map(|f| (f.name.as_str(), f.secret, f.value.as_deref()))
            .collect();
        assert_eq!(
            fields,
            [
                ("STRIPE_KEY", true, None),
                ("Owner", false, Some("alexandre"))
            ]
        );
    }

    /// An unlocked page on a new entry of `kind`.
    fn entry_page<'a>(
        cx: &'a mut gpui::TestAppContext,
        db: &crate::db::Db,
        kind: VaultKind,
    ) -> (
        Entity<VaultPage>,
        VaultEntryId,
        &'a mut gpui::VisualTestContext,
    ) {
        use acta_core::vault::{MasterPassword, UnlockedVault};
        let (key, id) = {
            let mut store = db.lock();
            let password = MasterPassword::new("alexandre-test-password".into());
            let key = UnlockedVault::unlock(&store, &password).unwrap();
            let id = store
                .create_vault_entry("Mine", kind, ContactLevel::All, Author::Human)
                .unwrap();
            (key, id)
        };
        let drawn = ui::fitted::test_support::draw(cx, (1180., 840.), |window, cx| {
            let ws = cx.new(|cx| Workspace::new(db.clone(), cx));
            ws.update(cx, |ws, cx| {
                ws.reload(cx);
                ws.vault_unlocked(key, cx);
            });
            VaultPage::new(ws, Scope::Entry(id), window, cx)
        });
        (drawn.page.clone(), id, drawn.cx)
    }

    /// `Esc` on the title of an entry just made takes it back; on one that
    /// holds something, or that is not new, it only closes the title.
    #[gpui::test]
    fn escape_takes_back_an_untouched_new_entry(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = vault(0);
        let (page, id, cx) = entry_page(cx, &db, VaultKind::Login);
        let escape = |fresh: bool, cx: &mut gpui::VisualTestContext| {
            page.update_in(cx, |page, window, cx| {
                page.fresh = fresh.then_some(id);
                page.open_editor(id, Target::Title, window, cx);
            });
            cx.run_until_parked();
            cx.simulate_keystrokes("escape");
            page.read_with(cx, |page, _| assert!(page.edit.is_none()));
            db.lock().vault_entry_any(id).is_ok()
        };
        assert!(escape(false, cx));
        assert!(!escape(true, cx));
    }

    /// An edit is one step: `Mod+Z` brings the value back sealed, without
    /// the vault's key.
    #[gpui::test]
    fn an_edit_of_a_sealed_value_is_undone_while_locked(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = vault(0);
        let (page, id, cx) = entry_page(cx, &db, VaultKind::Login);
        let key = page.read_with(cx, |page, cx| page.ws.read(cx).vault.lock.key().unwrap());
        for value in ["first", "second"] {
            page.update_in(cx, |page, window, cx| {
                let value = SecretValue::new(value.into());
                page.write_sealed(
                    Some(id),
                    move |key, store| {
                        let field = SecretField::Password;
                        key.set_secret(store, id, &field, Some(&value), Author::Human)
                    },
                    window,
                    cx,
                );
            });
            cx.run_until_parked();
        }
        let undone = page.update(cx, |page, cx| {
            page.ws.update(cx, |ws, cx| {
                ws.lock_vault(cx);
                ws.undo_active(None, cx)
            })
        });
        cx.run_until_parked();
        drop(undone);
        let value = key.secret(&db.lock(), id, &SecretField::Password).unwrap();
        assert_eq!(value.unwrap().expose(), "first");
    }

    /// The title of a new entry leads to its kind's first field.
    #[gpui::test]
    fn a_new_entrys_title_leads_to_its_first_field(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = vault(0);
        let (page, id, cx) = entry_page(cx, &db, VaultKind::Login);
        page.update_in(cx, |page, window, cx| {
            page.fresh = Some(id);
            page.open_editor(id, Target::Title, window, cx);
            page.save_editor(window, cx);
            assert!(page.edit.as_ref().unwrap().target == Target::Username);
            page.save_editor(window, cx);
            assert!(page.edit.is_none());
        });
    }

    /// The note editor opens on the note as it is, over several lines.
    #[gpui::test]
    fn a_note_is_edited_over_its_lines(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = vault(0);
        let (page, id, cx) = entry_page(cx, &db, VaultKind::SecretNote);
        let key = page.read_with(cx, |page, cx| page.ws.read(cx).vault.lock.key().unwrap());
        let note = SecretField::Note;
        let text = SecretValue::new("Office\nAlexandre".into());
        key.set_secret(&mut db.lock(), id, &note, Some(&text), Author::Human)
            .unwrap();
        page.update_in(cx, |page, window, cx| {
            page.open_editor(id, Target::Secret(SecretField::Note), window, cx)
        });
        cx.run_until_parked();
        page.update_in(cx, |page, window, cx| {
            let Some(EditInput::Note(state)) = page.edit.as_ref().map(|e| e.input.clone()) else {
                panic!("the note's editor")
            };
            assert_eq!(state.read(cx).value().as_ref() as &str, "Office\nAlexandre");
            state.update(cx, |s, cx| s.set_value("One\nTwo", window, cx));
            page.save_editor(window, cx);
        });
        cx.run_until_parked();
        let kept = key.secret(&db.lock(), id, &note).unwrap().unwrap();
        assert_eq!(kept.expose(), "One\nTwo");
    }

    /// Import .env file: the preview, `Enter` adds, then the file that
    /// still holds every value.
    #[gpui::test]
    fn an_imported_env_file_is_said_to_remain(cx: &mut gpui::TestAppContext) {
        let (db, dir) = vault(0);
        let path = dir.path().join("shop.env");
        std::fs::write(&path, "DB_USER=alexandre\nDB_NAME=shop\n").unwrap();
        let (page, id, cx) = entry_page(cx, &db, VaultKind::EnvVars);
        page.update_in(cx, |page, window, cx| {
            window.activate_window();
            // A new entry's title is open: the dialog takes the keyboard.
            page.open_editor(id, Target::Title, window, cx);
            page.take_env(id, path.clone(), window, cx)
        });
        cx.run_until_parked();
        page.read_with(cx, |page, _| {
            assert_eq!(page.preview.as_ref().unwrap().read.vars.len(), 2);
        });
        cx.simulate_keystrokes("enter");
        cx.run_until_parked();
        page.read_with(cx, |page, _| {
            assert!(page.preview.is_none() && page.file.env.is_some());
        });
        assert_eq!(db.lock().vault_entry(id).unwrap().fields.len(), 2);
        // While the file is on its way to the trash, the dialog waits for
        // what becomes of it; no other key reaches the page under it.
        page.update(cx, |page, _| page.file.env.as_mut().unwrap().set_busy(true));
        cx.simulate_keystrokes("escape down delete");
        page.update(cx, |page, _| {
            page.file.env.as_mut().unwrap().set_busy(false)
        });
        assert!(db.lock().vault_entry(id).is_ok());
        cx.simulate_keystrokes("escape");
        page.read_with(cx, |page, _| assert!(page.file.env.is_none()));
        assert!(path.exists());
    }

    /// `Tab` goes round the dialog, and the page has the keyboard back
    /// however it is answered.
    #[gpui::test]
    fn a_dialog_keeps_tab_and_gives_the_keyboard_back(cx: &mut gpui::TestAppContext) {
        let (db, dir) = vault(0);
        let path = dir.path().join("shop.env");
        std::fs::write(&path, "DB_USER=alexandre\n").unwrap();
        let (page, id, cx) = entry_page(cx, &db, VaultKind::EnvVars);
        page.update_in(cx, |page, window, cx| {
            window.activate_window();
            page.take_env(id, path, window, cx)
        });
        cx.run_until_parked();
        for next in [true, true, true, false] {
            page.update_in(cx, |page, window, cx| {
                page.focus_in_modal(next, window, cx);
                assert!(page.modal.contains_focused(window, cx));
            });
            cx.run_until_parked();
        }
        page.update(cx, |page, cx| {
            page.preview = None;
            cx.notify();
        });
        cx.run_until_parked();
        page.update_in(cx, |page, window, _| assert!(page.focus.is_focused(window)));
    }

    /// Closing the field editor gives the page the keyboard, from any of
    /// its controls; an input that took it meanwhile keeps it.
    #[gpui::test]
    fn the_field_editor_gives_the_keyboard_back(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = vault(1);
        let (page, id, cx) = entry_page(cx, &db, VaultKind::Login);
        let open = |cx: &mut gpui::VisualTestContext| {
            page.update_in(cx, |page, window, cx| {
                window.activate_window();
                page.open_field_editor(id, FieldEdit::Add { secret: true }, window, cx)
            });
            cx.run_until_parked();
        };
        open(cx);
        page.update_in(cx, |page, window, cx| {
            let editor = page.field_editor.as_ref().unwrap().0.clone();
            editor.update(cx, |f, cx| f.focus_value(window, cx));
        });
        cx.run_until_parked();
        cx.simulate_keystrokes("escape");
        page.update_in(cx, |page, window, _| {
            assert!(page.field_editor.is_none() && page.focus.is_focused(window));
        });
        open(cx);
        page.update_in(cx, |page, window, cx| {
            let elsewhere = cx.focus_handle();
            window.focus(&elsewhere, cx);
            page.close_field_editor(window, cx);
            assert!(elsewhere.is_focused(window));
        });
    }

    #[gpui::test]
    fn the_vault_is_stacked_in_a_narrow_group(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = vault(1);
        draw(cx, &db, (900., 840.), |page| {
            assert!(page.fit.borrow().shown().is_empty());
            assert_eq!(page.rows.len(), 6);
        });
    }

    /// A failed load is the load error, never "No entries yet"
    /// (components.md 5, Page states).
    #[gpui::test]
    async fn a_failed_load_is_the_load_error_not_empty(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = vault(1);
        let entries = crate::page_state::test_support::check_failing_load(cx, &db, |cx| {
            query(&db, Scope::List(None), cx)
        })
        .await;
        assert_eq!(entries.len(), 2);
    }

    #[test]
    fn a_host_is_a_name_or_an_address_without_scheme_or_path() {
        for ok in ["staging.example.test", "10.0.0.4", "db-1", "::1"] {
            assert!(valid_host(ok), "{ok}");
        }
        for bad in ["https://example.test", "example.test/x", "a b", "a..b", ""] {
            assert!(!valid_host(bad), "{bad}");
        }
    }
}
