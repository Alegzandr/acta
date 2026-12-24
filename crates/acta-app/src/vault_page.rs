//! The vault's pages (components-vault.md 5): the Vault page, a table of
//! entries with a reader, of all projects or of one project; and an
//! entry's page, its properties and its secrets. One view draws both,
//! fitted to its page group (layout.md 4.2.2) or stacked.
//!
//! Sealed values come only through the workspace's vault side (Reveal,
//! Copy) or straight into the store from an input (Set..., Change...,
//! Paste .env); a typed secret is never kept as a draft.

use std::cell::RefCell;
use std::rc::Rc;

use acta_core::model::{Author, ContactLevel, ProjectId, Record, VaultEntryId};
use acta_core::vault::{
    self as v, Generator, PROP_ENGINE, PROP_HOST, PROP_PORT, PROP_PROTOCOL, SecretField,
    SecretValue, VaultEntry, VaultEntryPatch, VaultKind,
};
use acta_ui::component::input::{Input, InputEvent, InputState};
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
use crate::workspace::Workspace;
use crate::zoom::px;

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
    /// A sealed value (Set..., Change...).
    Secret(SecretField),
}

struct Edit {
    entry: VaultEntryId,
    target: Target,
    input: Entity<InputState>,
    error: Option<String>,
    _sub: Subscription,
}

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
    /// The Kind menu of New entry (`None`) or of an entry's Kind row.
    Kind(Option<VaultEntryId>),
    /// A database's engine.
    Engine(VaultEntryId),
    /// A secret row's field menu.
    Field(VaultEntryId, SecretField),
    /// The entry menu (the title's or the reader's `ellipsis`).
    Entry(VaultEntryId),
}

/// The variables a paste read, waiting for "Add variables".
struct EnvPreview {
    entry: VaultEntryId,
    read: v::EnvRead,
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
    /// The reader's entry (the Vault page).
    selected: Option<VaultEntryId>,
    search: Entity<InputState>,
    fit: Rc<RefCell<ui::fitted::FitState>>,
    edit: Option<Edit>,
    menu: Option<Menu>,
    menu_anchor: crate::menu::AnchorBounds,
    preview: Option<EnvPreview>,
    /// A line under the Secrets header (a paste that found nothing).
    notice: Option<String>,
    /// The vault's lock epoch last seen: a lock or unlock drops an open
    /// sealed editor and a `.env` preview, which hold values.
    seen_epoch: u64,
    focus: FocusHandle,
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
            cx.observe(&ws, |page, ws, cx| {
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
            selected: None,
            search,
            fit: Default::default(),
            edit: None,
            menu: None,
            menu_anchor: Default::default(),
            preview: None,
            notice: None,
            seen_epoch: ws.read(cx).vault.lock.epoch,
            focus: cx.focus_handle(),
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
        if had {
            self.ws.update(cx, |ws, cx| ws.vault_hide(cx));
        }
        cx.notify();
    }

    /// The open editor's focus, in the reader or on an entry's page.
    pub fn editor_focus(&self, cx: &App) -> Option<FocusHandle> {
        Some(self.edit.as_ref()?.input.read(cx).focus_handle(cx))
    }

    /// "New vault entry" from the palette or the File menu: the Kind menu
    /// under the toolbar's New entry.
    pub fn open_new_menu(&mut self, cx: &mut Context<Self>) {
        self.menu = Some(Menu::Kind(None));
        cx.notify();
    }

    fn close_editor(&mut self, cx: &App) {
        // The input goes with its text: a sealed editor keeps no draft.
        if let Some(edit) = self.edit.take() {
            self.left = Some(edit.input.read(cx).focus_handle(cx));
        }
    }

    fn unlocked(&self, cx: &App) -> bool {
        self.ws.read(cx).vault.lock.is_unlocked()
    }

    fn run(&self, command: Command, cx: &mut Context<Self>) {
        cx.emit(PageEvent::Run(command));
    }

    // ---- writes ----

    /// "New entry": an entry of `kind` at the page's level, opened with
    /// its title to type.
    fn create(&mut self, kind: VaultKind, cx: &mut Context<Self>) {
        self.menu = None;
        let level = match self.scope {
            Scope::List(Some(p)) => ContactLevel::Project(p),
            _ => ContactLevel::All,
        };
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
            ws.write_detached(cx, Key::ErrorSave, move |store| {
                store.update_vault_entry(id, patch, Author::Human)
            })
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
            ws.write_detached(cx, Key::ErrorSave, move |store| {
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
        });
    }

    fn delete(&mut self, id: VaultEntryId, cx: &mut Context<Self>) {
        self.menu = None;
        self.ws
            .update(cx, |ws, cx| ws.delete(Record::VaultEntry(id), None, cx));
    }

    /// Reveal or hide, Copy: they need the vault unlocked, which unlocks
    /// first (the action itself is taken again by the person after).
    pub fn reveal(&mut self, id: VaultEntryId, field: SecretField, cx: &mut Context<Self>) {
        if !self.unlocked(cx) {
            self.run(Command::VaultUnlock, cx);
            return;
        }
        let owner = cx.entity_id();
        self.ws
            .update(cx, |ws, cx| ws.vault_reveal(id, field, owner, cx));
    }

    /// The vault locked or unlocked: an open sealed editor closes without
    /// its text and a `.env` preview goes with its values.
    fn vault_turned(&mut self, cx: &App) {
        if matches!(
            self.edit.as_ref().map(|e| &e.target),
            Some(Target::Secret(_))
        ) {
            self.close_editor(cx);
        }
        self.preview = None;
    }

    fn copy(&mut self, id: VaultEntryId, field: SecretField, cx: &mut Context<Self>) {
        if !self.unlocked(cx) {
            self.run(Command::VaultUnlock, cx);
            return;
        }
        // The row's "Clears in" line is on screen: no toast.
        self.ws
            .update(cx, |ws, cx| ws.vault_copy(id, field, false, cx));
    }

    fn clear_value(&mut self, id: VaultEntryId, field: SecretField, cx: &mut Context<Self>) {
        self.menu = None;
        let Some(key) = self.ws.read(cx).vault.lock.key() else {
            self.run(Command::VaultUnlock, cx);
            return;
        };
        self.ws.update(cx, |ws, cx| {
            ws.vault_used();
            ws.write_detached(cx, Key::ErrorSave, move |store| {
                key.set_secret(store, id, &field, None, Author::Human)
            })
        });
    }

    // ---- editors ----

    fn open_editor(
        &mut self,
        id: VaultEntryId,
        target: Target,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if let Target::Secret(_) = target
            && !self.unlocked(cx)
        {
            self.run(Command::VaultUnlock, cx);
            return;
        }
        self.menu = None;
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
            Target::Secret(field) => (
                String::new(),
                (*field == SecretField::Totp).then(|| text(locale, Key::VaultTotpPlaceholder)),
                true,
            ),
        };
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
            input,
            error: None,
            _sub: sub,
        });
        cx.notify();
    }

    fn cancel_editor(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.edit.take().is_some() {
            window.focus(&self.focus, cx);
            cx.notify();
        }
    }

    /// Generate...: a value from the generator's defaults into the open
    /// input, masked (the person still saves with `Enter`).
    fn generate(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(edit) = &self.edit else { return };
        let Ok(value) = Generator::default().generate() else {
            return;
        };
        let input = edit.input.clone();
        input.update(cx, |s, cx| {
            s.set_value(value.expose().to_owned(), window, cx)
        });
    }

    fn save_editor(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(edit) = &self.edit else { return };
        let locale = settings::locale(cx);
        let id = edit.entry;
        let value = edit.input.read(cx).value().to_string();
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
                    ws.write_detached(cx, Key::ErrorSave, move |store| {
                        store.update_vault_field(id, &uuid, None, Some(value.trim()), Author::Human)
                    })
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
                if let Some(input) = input {
                    input.update(cx, |s, cx| s.set_value(String::new(), window, cx));
                }
                return;
            }
            Target::Secret(field) => {
                let Some(key) = self.ws.read(cx).vault.lock.key() else {
                    self.run(Command::VaultUnlock, cx);
                    return;
                };
                if field == SecretField::Totp
                    && !value.trim().is_empty()
                    && v::parse_totp(value.trim()).is_err()
                {
                    return error(self, Key::VaultTotpInvalid, cx);
                }
                let secret = SecretValue::new(value);
                self.ws.update(cx, |ws, cx| {
                    ws.vault_used();
                    ws.write_detached(cx, Key::ErrorSave, move |store| {
                        key.set_secret(store, id, &field, Some(&secret), Author::Human)
                    })
                });
            }
        }
        self.edit = None;
        window.focus(&self.focus, cx);
        cx.notify();
    }

    // ---- .env ----

    /// "Paste .env": the clipboard read in the app, never put in an input;
    /// the preview follows.
    fn paste_env(&mut self, id: VaultEntryId, cx: &mut Context<Self>) {
        if !self.unlocked(cx) {
            self.run(Command::VaultUnlock, cx);
            return;
        }
        let Some((text_read, mark)) = crate::vault_clipboard::take_text(cx) else {
            self.notice = Some(text(settings::locale(cx), Key::VaultEnvNone));
            cx.notify();
            return;
        };
        let read = v::parse_env(&text_read);
        // The text held every value: emptied if still there.
        let _ = crate::vault_clipboard::clear_if_ours(&mark, cx);
        if read.vars.is_empty() && read.reserved.is_empty() {
            self.notice = Some(text(settings::locale(cx), Key::VaultEnvNone));
        } else {
            self.notice = None;
            self.preview = Some(EnvPreview { entry: id, read });
        }
        cx.notify();
    }

    fn add_env(&mut self, cx: &mut Context<Self>) {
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
        self.ws.update(cx, |ws, cx| {
            ws.vault_used();
            ws.write_detached(cx, Key::ErrorSave, move |store| {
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
        self.fit.borrow_mut().rows_changed("vault_entry.secrets");
        cx.notify();
    }
}

thread_local! {
    /// The entry just made by New entry: its page opens with its title to
    /// type.
    pub static NEW_ENTRY: std::cell::Cell<Option<VaultEntryId>> = const { std::cell::Cell::new(None) };
    /// Settings > Network's "Set password...": the entry's page opens with
    /// its password to type.
    pub static TYPE_PASSWORD: std::cell::Cell<Option<VaultEntryId>> = const { std::cell::Cell::new(None) };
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
        let mut input = Input::new(&edit.input)
            .appearance(false)
            .px(px(0.))
            .text_size(px(if mono {
                type_scale::CODE.size()
            } else {
                type_scale::UI.size()
            }));
        if secret {
            input = input.mask_toggle();
        }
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
                        div()
                            .flex_1()
                            .min_w_0()
                            .h(px(28.))
                            .px(px(7.))
                            .flex()
                            .items_center()
                            .rounded(px(RADIUS_SM))
                            .bg(t.bg_raised)
                            .border_2()
                            .border_color(if edit.error.is_some() {
                                t.danger
                            } else {
                                t.focus_ring
                            })
                            .when(mono, |d| d.font_family(crate::theme::FONT_MONO))
                            .child(input),
                    )
                    .when(generate, |d| {
                        d.child(
                            ui::button(
                                "vault-generate",
                                text(locale, Key::VaultGenerateEllipsis),
                                Variant::Ghost,
                                false,
                                t,
                            )
                            .on_click(cx.listener(|page, _, window, cx| page.generate(window, cx))),
                        )
                    }),
            )
            .children(edit.error.as_ref().map(|e| {
                type_scale::SMALL
                    .el()
                    .flex()
                    .flex_row()
                    .gap(px(4.))
                    .text_color(t.danger)
                    .child(icon(Icon::TriangleAlert, 14., t.danger))
                    .child(e.clone())
            }))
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
        let mut rows: Vec<(String, AnyElement)> = Vec::new();
        // Kind: the glyph and the word, opening the Kind menu.
        let kind_open = self.menu == Some(Menu::Kind(Some(id)));
        let kind = ui::ghost_value(format!("vault-kind-{}", id.0), t)
            .relative()
            .child(icon(vm::kind_icon(e.kind), 16., t.text_secondary))
            .child(text(locale, vm::kind_key(e.kind)))
            .when(kind_open, |d| d.child(self.menu_anchor.measure()))
            .on_click(cx.listener(move |page, _, _, cx| {
                page.menu = Some(Menu::Kind(Some(id)));
                cx.notify();
            }));
        rows.push((text(locale, Key::VaultPropKind), kind.into_any_element()));
        if e.kind.has_username() {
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
            rows.push((label, value));
        }
        if e.kind.has_sites() {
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
            rows.push((label, list.into_any_element()));
        }
        for name in e.kind.listed_props() {
            let name: &'static str = name;
            let key = match name {
                PROP_PROTOCOL => Key::VaultPropProtocol,
                PROP_HOST => Key::VaultPropHost,
                PROP_PORT => Key::VaultPropPort,
                PROP_ENGINE => Key::VaultPropEngine,
                _ => Key::VaultPropDatabase,
            };
            let label = text(locale, key);
            labels.push(label.clone());
            let current = e.prop(name).and_then(|f| f.value.clone());
            let value = match name {
                PROP_PROTOCOL => self.protocol_control(e, current.as_deref(), locale, t, cx),
                PROP_ENGINE => self.engine_control(e, current.as_deref(), t, cx),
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
            rows.push((label, value));
        }
        for f in e.custom_fields().filter(|f| !f.secret) {
            labels.push(f.name.clone());
            let value = self.value_row(
                id,
                Target::Field(f.uuid.clone()),
                f.value.clone(),
                None,
                locale,
                t,
                cx,
            );
            rows.push((f.name.clone(), value));
        }
        rows.push((
            text(locale, Key::VaultPropLevel),
            type_scale::UI
                .el()
                .text_color(t.text_primary)
                .child(level_name(locale, e.level, &projects))
                .into_any_element(),
        ));
        let label_refs: Vec<&str> = labels.iter().map(String::as_str).collect();
        let width = ui::label_width(&label_refs, cx);
        let meta = tr(
            locale,
            Key::VaultMeta,
            &[
                ("id", Arg::Text(&e.id.to_string())),
                (
                    "date",
                    Arg::Text(&crate::when::date(locale, e.stamp.created_at)),
                ),
            ],
        );
        div()
            .flex()
            .flex_col()
            .children(
                rows.into_iter()
                    .map(|(label, value)| ui::property(label, width, value, t)),
            )
            .child(
                type_scale::SMALL
                    .el()
                    .mt(px(8.))
                    .text_color(t.text_tertiary)
                    .child(meta),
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
        let rows = vm::secret_rows(e);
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
                        div().child(
                            ui::button(
                                "vault-env-paste",
                                text(locale, Key::VaultEnvPaste),
                                Variant::Secondary,
                                false,
                                t,
                            )
                            .on_click(cx.listener(move |page, _, _, cx| page.paste_env(id, cx))),
                        ),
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
        let label_el = if mono_label {
            type_scale::CODE
        } else {
            type_scale::UI
        }
        .el()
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
        } else if !row.set {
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
        let menu_open = self.menu == Some(Menu::Field(id, field.clone()));
        let actions = (unlocked && !from_backup && editing.is_none()).then(|| {
            let mut a = div()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(4.))
                .flex_shrink_0();
            if row.set {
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
                        .on_click(
                            cx.listener(move |page, _, _, cx| page.reveal(id, f1.clone(), cx)),
                        ),
                    )
                    .child(
                        ui::button(
                            SharedString::from(format!("vault-copy-{}-{:?}", id.0, field)),
                            text(locale, Key::VaultCopy),
                            Variant::Ghost,
                            false,
                            t,
                        )
                        .on_click(cx.listener(move |page, _, _, cx| page.copy(id, f2.clone(), cx))),
                    );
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
        body.into_any_element()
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
            slot = slot.child(
                ui::button(
                    "vault-header-paste",
                    text(locale, Key::VaultEnvPaste),
                    Variant::Ghost,
                    false,
                    t,
                )
                .on_click(cx.listener(move |page, _, _, cx| page.paste_env(id, cx))),
            );
        }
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
            Menu::Kind(target) => {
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
                                None => page.create(kind, cx),
                                Some(id) => {
                                    page.menu = None;
                                    page.patch(
                                        id,
                                        VaultEntryPatch {
                                            kind: Some(kind),
                                            ..Default::default()
                                        },
                                        cx,
                                    );
                                }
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
                    panel = panel.child(
                        crate::menu::item(
                            "vault-entry-copy",
                            None,
                            text(locale, key),
                            None,
                            false,
                            t,
                        )
                        .on_click(cx.listener(move |page, _, _, cx| {
                            page.menu = None;
                            page.copy(id, main.clone(), cx);
                        })),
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
                if matches!(self.scope, Scope::Entry(_)) {
                    if any {
                        panel = panel.child(crate::menu::separator(t));
                    }
                    any = true;
                    panel = panel.child(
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
                    );
                }
                if any {
                    panel = panel.child(crate::menu::separator(t));
                }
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
            Menu::Field(id, field) => {
                let generated = field == SecretField::Password
                    && self.entry(id).is_some_and(|e| e.kind.generated());
                let f1 = field.clone();
                panel = panel.child(
                    crate::menu::item(
                        "vault-field-change",
                        None,
                        text(locale, Key::VaultChangeEllipsis),
                        None,
                        false,
                        t,
                    )
                    .on_click(cx.listener(move |page, _, window, cx| {
                        page.open_editor(id, Target::Secret(f1.clone()), window, cx)
                    })),
                );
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
                panel = panel.child(crate::menu::separator(t)).child(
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
                    .on_click(
                        cx.listener(move |page, _, _, cx| page.clear_value(id, field.clone(), cx)),
                    ),
                );
            }
        }
        self.menu_anchor.below(panel, crate::menu::Align::Start)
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
                .on_click(cx.listener(|page, _, _, cx| page.add_env(cx)))
                .into_any_element(),
            );
        }
        if cfg!(windows) {
            buttons.reverse();
        }
        Some(
            gpui::deferred(
                div()
                    .id("vault-env-scrim")
                    .absolute()
                    .inset_0()
                    .flex()
                    .items_center()
                    .justify_center()
                    .bg(t.scrim)
                    .occlude()
                    .child(
                        div()
                            .w(px(520.))
                            .max_h(gpui::relative(0.8))
                            .flex()
                            .flex_col()
                            .p(px(24.))
                            .bg(t.bg_overlay)
                            .border(px(1.))
                            .border_color(t.border_default)
                            .rounded(px(crate::theme::RADIUS_XL))
                            .shadow(vec![t.shadow_overlay()])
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
                            .child(
                                div()
                                    .mt(px(24.))
                                    .flex()
                                    .flex_row()
                                    .justify_end()
                                    .gap(px(8.))
                                    .children(buttons),
                            ),
                    ),
            )
            .with_priority(2)
            .into_any_element(),
        )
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
        let new_open = self.menu == Some(Menu::Kind(None));
        div()
            .h(px(28.))
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .child(
                div()
                    .flex_1()
                    .min_w(px(160.))
                    .h(px(28.))
                    .px(px(8.))
                    .flex()
                    .items_center()
                    .gap(px(8.))
                    .rounded(px(RADIUS_SM))
                    .bg(t.bg_raised)
                    .border_1()
                    .border_color(t.border_strong)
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
                            page.menu = Some(Menu::Kind(None));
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
                .child(text(locale, Key::VaultHelpStage1))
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
                        .w(px(168.))
                        .flex()
                        .justify_end()
                        .child(text(locale, Key::VaultColUsed)),
                )
                .into_any_element(),
            Some(TableRow::Group(level, count)) => div()
                .h(px(36.))
                .pt(px(8.))
                .flex()
                .flex_row()
                .items_center()
                .justify_between()
                .child(ui::section_header(
                    level_name(locale, *level, &self.ws.read(cx).projects),
                    t,
                ))
                .child(
                    type_scale::SMALL
                        .el()
                        .text_color(t.text_tertiary)
                        .font_features(type_scale::tabular())
                        .child(count.to_string()),
                )
                .into_any_element(),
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
            .then(|| {
                [e.username.clone(), hosts.first().cloned()]
                    .into_iter()
                    .flatten()
                    .filter(|s| !s.is_empty())
                    .collect::<Vec<_>>()
                    .join(" \u{b7} ")
            })
            .filter(|s| !s.is_empty());
        let right = match copied {
            Some(n) => tr(locale, Key::VaultClearsIn, &[("n", Arg::Count(n))]),
            None => e
                .last_used_at
                .map(|at| crate::when::compact(locale, at))
                .unwrap_or_default(),
        };
        let hover = t.fill_hover;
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
                        .child(e.username.clone().unwrap_or_default()),
                )
            })
            .when(cols.wide && cols.host, |d| {
                d.child(
                    type_scale::SMALL
                        .el()
                        .w(px(160.))
                        .truncate()
                        .text_color(t.text_secondary)
                        .child(first_host.clone().unwrap_or_default()),
                )
            })
            .child(
                type_scale::SMALL
                    .el()
                    .w(px(168.))
                    .flex()
                    .when(copied.is_none(), |d| d.justify_end())
                    .text_color(meta)
                    .font_features(type_scale::tabular())
                    .child(right),
            )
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
                        command == Command::VaultNew && self.menu == Some(Menu::Kind(None)),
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
                                page.menu = Some(Menu::Kind(None));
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
                text(locale, Key::VaultNoneBodyStage1),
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
                div()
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
                    .into_any_element()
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
                shape: Shape::FLEX,
            };
            let secrets = Region {
                key: "vault_entry.secrets",
                header: Some(self.secrets_header(&e, locale, t, cx)),
                body: Some(self.secrets(&e, b - 2. * ui::fitted::REGION_SIDE, locale, t, cx)),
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
                        items: vec![Item::Region(properties)],
                    },
                    Column {
                        width: b,
                        items: vec![Item::Region(secrets)],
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
                    ),
            )
            .into_any_element()
    }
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
            self.open_editor(id, Target::Title, window, cx);
        }
        if let Scope::Entry(id) = self.scope
            && self.load.answered()
            && TYPE_PASSWORD.with(|n| n.get()) == Some(id)
        {
            TYPE_PASSWORD.with(|n| n.set(None));
            self.open_editor(id, Target::Secret(SecretField::Password), window, cx);
        }
        if let Some(left) = self.left.take().filter(|h| h.is_focused(window)) {
            drop(left);
            window.focus(&self.focus, cx);
        }
        let body = match self.scope {
            Scope::List(_) => self.render_list(window, locale, &t, cx),
            Scope::Entry(_) => self.render_entry(locale, &t, cx),
        };
        let keys = cx.listener(|page, event: &KeyDownEvent, _, cx| {
            let k = &event.keystroke;
            if !matches!(page.scope, Scope::List(_)) || page.edit.is_some() {
                return;
            }
            let query = page.search.read(cx).value().to_string();
            let ids: Vec<VaultEntryId> = page.listed(&query, cx).iter().map(|e| e.id).collect();
            let at = page.selected.and_then(|s| ids.iter().position(|i| *i == s));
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
            .child(body)
            .children(self.render_menu(locale, &t, cx))
            .children(self.render_preview(locale, &t, cx))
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
            page.reveal(id, SecretField::Password, cx);
        });
        cx.run_until_parked();
        page.update_in(cx, |page, window, cx| {
            assert!(page.ws.read(cx).vault.revealed.is_some());
            page.open_editor(id, Target::Secret(SecretField::Password), window, cx);
            let read = v::parse_env("TOKEN=hunter2");
            page.preview = Some(EnvPreview { entry: id, read });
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
