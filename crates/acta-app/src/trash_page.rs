//! The trash (docs/design/components-app.md 5, Trash page): what was
//! deleted, grouped by day, restorable for 30 days. Rows are a list with
//! multi-selection; the toolbar restores the selection in one undo step,
//! or deletes it (or everything) permanently after a confirmation
//! (data.md 11, request 25; ADR 0006 amendment). The human's only: the
//! purge is never offered to Claude Code.

use std::cell::RefCell;
use std::rc::Rc;

use acta_core::model::{PageReq, ProjectId, Record};
use acta_core::store::{Leaves, PurgePreview, Refused, RestoredMany, TrashItem, TrashRow};
use gpui::prelude::FluentBuilder as _;
use gpui::{
    AnyElement, Context, Entity, EventEmitter, FocusHandle, InteractiveElement, IntoElement,
    KeyDownEvent, ListAlignment, ListState, ParentElement, Render, StatefulInteractiveElement,
    Styled, Subscription, Task, Window, div,
};

use crate::commands::{Command, TrashCommands};
use crate::dialogs::Confirm;
use crate::i18n::{Arg, Key, Locale, text, tr};
use crate::icons::{Icon, icon};
use crate::page_state::{self, Body, PageLoad};
use crate::palette::OnPick;
use crate::record_page::PageEvent;
use crate::settings;
use crate::theme::{RADIUS_SM, Tokens};
use crate::type_scale;
use crate::ui;
use crate::ui::fitted::{Column, FitState, Item, Region, Shape};
use crate::ui::page_grid::GridPage;
use crate::when;
use crate::workspace::Workspace;
use crate::zoom::px;

/// What a contact's trash row says instead of the days left
/// (components-contacts.md 5): merged into another.
#[derive(Clone, Debug, PartialEq, Eq)]
enum ContactNote {
    MergedInto(String),
    /// A removed file: the record it belonged to (its place).
    Owner(String),
}

/// The selection of the trash list (components-app.md 5, Trash page;
/// interaction.md 6.2): records, so a reload keeps it. `rows` is always
/// the selectable rows in display order (a contact still named is not).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Selection {
    pub selected: Vec<TrashRow>,
    /// Where `Shift`+click and `Shift+Up` / `Down` extend from.
    pub anchor: Option<TrashRow>,
    /// The keyboard's row.
    pub cursor: Option<TrashRow>,
}

impl Selection {
    pub fn contains(&self, r: TrashRow) -> bool {
        self.selected.contains(&r)
    }

    /// A click: that row alone.
    pub fn click(&mut self, r: TrashRow) {
        self.selected = vec![r];
        self.anchor = Some(r);
        self.cursor = Some(r);
    }

    /// `Mod`+click or `Space`: add or remove one row.
    pub fn toggle(&mut self, r: TrashRow) {
        if let Some(i) = self.selected.iter().position(|s| *s == r) {
            self.selected.remove(i);
        } else {
            self.selected.push(r);
        }
        self.anchor = Some(r);
        self.cursor = Some(r);
    }

    /// `Shift`+click: the range from the anchor (the last clicked row).
    pub fn extend_to(&mut self, rows: &[TrashRow], r: TrashRow) {
        let Some(to) = rows.iter().position(|x| *x == r) else {
            return;
        };
        let from = self
            .anchor
            .and_then(|a| rows.iter().position(|x| *x == a))
            .unwrap_or(to);
        let (a, b) = (from.min(to), from.max(to));
        self.selected = rows[a..=b].to_vec();
        self.anchor.get_or_insert(r);
        self.cursor = Some(r);
    }

    /// `Up` / `Down` move the cursor; with `Shift` the selection follows
    /// from the anchor.
    pub fn step(&mut self, rows: &[TrashRow], down: bool, extend: bool) {
        if rows.is_empty() {
            return;
        }
        let at = self.cursor.and_then(|c| rows.iter().position(|x| *x == c));
        let next = match (at, down) {
            (None, true) => 0,
            (None, false) => rows.len() - 1,
            (Some(i), true) => (i + 1).min(rows.len() - 1),
            (Some(i), false) => i.saturating_sub(1),
        };
        let r = rows[next];
        if extend {
            if self.anchor.is_none() {
                self.anchor = at.map(|i| rows[i]).or(Some(r));
            }
            self.extend_to(rows, r);
        } else {
            self.cursor = Some(r);
        }
    }

    /// `Mod+A`.
    pub fn all(&mut self, rows: &[TrashRow]) {
        self.selected = rows.to_vec();
    }

    /// `Esc`.
    pub fn clear(&mut self) {
        self.selected.clear();
        self.anchor = None;
    }

    /// After a reload: forget what is no longer listed.
    pub fn retain(&mut self, rows: &[TrashRow]) {
        self.selected.retain(|r| rows.contains(r));
        if self.anchor.is_some_and(|a| !rows.contains(&a)) {
            self.anchor = None;
        }
        if self.cursor.is_some_and(|c| !rows.contains(&c)) {
            self.cursor = None;
        }
    }
}

pub struct TrashPage {
    ws: Entity<Workspace>,
    items: Vec<TrashItem>,
    /// The trash holds more rows than the page lists.
    more: bool,
    contacts: std::collections::HashMap<TrashRow, ContactNote>,
    /// A project's trashed content, (topics, notes).
    content: std::collections::HashMap<TrashRow, (u64, u64)>,
    selection: Selection,
    focus: FocusHandle,
    load: PageLoad,
    fit: Rc<RefCell<FitState>>,
    /// Whether the last frame drew the fitted page.
    fitted: bool,
    /// The rows of this frame, the fitted page's lazy list of them, and
    /// what it was measured for.
    lines: Vec<Line>,
    list: ListState,
    measured: String,
    seen_revision: u64,
    _load: Task<()>,
    _ask: Task<()>,
    _purge: Task<()>,
    _sub: Subscription,
}

/// A row of the list, the same on the fitted and the stacked page.
#[derive(Clone, Debug, PartialEq)]
enum Line {
    /// A day's header, as a moment of that day.
    Day(i64),
    Item(Box<TrashItem>),
}

impl EventEmitter<PageEvent> for TrashPage {}

/// Group items by the local day they were deleted, newest day first.
pub fn by_day(items: &[TrashItem]) -> Vec<(i64, Vec<&TrashItem>)> {
    let mut groups: Vec<(i64, Vec<&TrashItem>)> = Vec::new();
    for item in items {
        let day = when::local(item.deleted_at).day_number();
        match groups.iter_mut().find(|(d, _)| *d == day) {
            Some((_, group)) => group.push(item),
            None => groups.push((day, vec![item])),
        }
    }
    groups.sort_by_key(|g| std::cmp::Reverse(g.0));
    groups
}

/// Whole days left until `on` (never below zero).
pub fn days_left(on: i64, now: i64) -> u64 {
    let ms = (on - now).max(0);
    (ms as u64).div_ceil(acta_core::time::MS_PER_DAY as u64)
}

/// "28 days left", or why a row stays (data.md 11, request 30).
fn leaves_text(locale: Locale, leaves: Leaves, now: i64) -> String {
    match leaves {
        Leaves::On(on) => tr(
            locale,
            Key::TrashDays,
            &[("n", Arg::Count(days_left(on, now)))],
        ),
        Leaves::HoldsLive => text(locale, Key::TrashKeptLive),
        Leaves::Named(n) => tr(locale, Key::TrashKeptNamed, &[("n", Arg::Count(n))]),
    }
}

fn kind_icon(row: TrashRow) -> Icon {
    let TrashRow::Record(record) = row else {
        // The `import` glyph arrives with the imports' views.
        return Icon::Inbox;
    };
    match record {
        Record::Project(_) => Icon::Folder,
        Record::Epic(_) => Icon::Layers,
        Record::Topic(_) => Icon::Circle,
        Record::Entry(_) => Icon::MessageSquare,
        Record::Note(_) => Icon::StickyNote,
        Record::Kb(_) => Icon::FileText,
        Record::Folder(_) => Icon::FolderOpen,
        Record::Question(_) => Icon::CircleQuestionMark,
        Record::Contact(_) => Icon::User,
        Record::Attachment(_) => Icon::Paperclip,
        Record::Transcript(_) => Icon::FileText,
        // The kind glyphs (log-in, key, file-lock) and `trash.kind_vault`
        // arrive with the vault's views (components-vault.md 5).
        Record::VaultEntry(_) => Icon::FileText,
    }
}

/// The title of the confirmation: the count, or "Empty the trash?".
pub fn confirm_title(locale: Locale, n: usize, all: bool) -> String {
    if all {
        text(locale, Key::TrashConfirmEmptyTitle)
    } else {
        tr(
            locale,
            Key::TrashConfirmTitle,
            &[("n", Arg::Count(n as u64))],
        )
    }
}

/// "31 topics, 12 notes": a trashed project's content.
fn content_text(locale: Locale, topics: u64, notes: u64) -> String {
    let topics = tr(locale, Key::CountTopics, &[("n", Arg::Count(topics))]);
    let notes = tr(locale, Key::CountNotes, &[("n", Arg::Count(notes))]);
    tr(
        locale,
        Key::TrashProjectContent,
        &[("topics", Arg::Text(&topics)), ("notes", Arg::Text(&notes))],
    )
}

/// The row to restore before `item`: the outermost parent still in the
/// trash that is not selected with it (components-app.md 5, Trash page,
/// Restore). `None` when nothing holds it back.
fn first_above(item: &TrashItem, selected: &[TrashRow]) -> Option<TrashRow> {
    item.above
        .iter()
        .rev()
        .copied()
        .find(|r| !selected.contains(r))
}

/// The same as "E-5 Kitchen"; an import by its id alone.
fn restore_first(item: &TrashItem, items: &[TrashItem], selected: &[TrashRow]) -> Option<String> {
    let parent = first_above(item, selected)?;
    let label = if matches!(parent, TrashRow::Import(_)) {
        None
    } else if item.above.last() == Some(&parent) {
        item.parent_label.as_deref()
    } else {
        items
            .iter()
            .find(|i| i.record == parent)
            .map(|i| i.label.as_str())
    };
    let label = label.and_then(|l| l.lines().next()).unwrap_or_default();
    Some(format!("{parent} {label}").trim_end().to_owned())
}

/// The rows deleted on their own under an undone import that `selected`
/// does not take, itself or with a record over it: without them it is not
/// deleted for good by hand (data.md 11, request 30).
fn not_selected_under(
    item: &TrashItem,
    items: &[TrashItem],
    selected: &[TrashRow],
) -> Vec<TrashRow> {
    let taken = |row: &TrashRow| {
        selected.contains(row)
            || (row.record().is_some()
                && items.iter().find(|i| i.record == *row).is_some_and(|i| {
                    (i.above.iter()).any(|r| r.record().is_some() && selected.contains(r))
                }))
    };
    item.import
        .iter()
        .flat_map(|i| i.separate.iter().copied())
        .filter(|row| !taken(row))
        .collect()
}

/// "41 topics, 12 memories": what goes with an undone import. Folders have
/// no count of their own in the copy.
fn kinds_text(locale: Locale, counts: &[(&'static str, u64)]) -> String {
    let said: Vec<String> = counts
        .iter()
        .filter_map(|(kind, n)| {
            let key = match *kind {
                "project" => Key::CountProjects,
                "epic" => Key::CountEpics,
                "topic" => Key::CountTopics,
                "entry" => Key::SectionCountEntries,
                "note" => Key::CountNotes,
                "memory" => Key::CountMemories,
                "document" => Key::CountDocuments,
                "question" => Key::CountQuestions,
                "contact" => Key::CountContacts,
                "attachment" => Key::CountFiles,
                "transcript" => Key::CountTranscripts,
                "vault_entry" => Key::CountVaultEntries,
                _ => return None,
            };
            Some(tr(locale, key, &[("n", Arg::Count(*n))]))
        })
        .collect();
    said.join(", ")
}

/// Whether Delete permanently is offered for a row: not for a contact still
/// named, nor for a container of live records (data.md 11, request 30). What
/// really goes is the store's to say ([`PurgePreview`]).
fn deletable(item: &TrashItem) -> bool {
    !matches!(item.leaves, Leaves::HoldsLive | Leaves::Named(_))
}

/// The confirmation's body: the counts, what goes with them, and what a
/// permanent delete means.
fn confirm_body(locale: Locale, goes: &PurgePreview, all: bool) -> String {
    let mut counts = Vec::new();
    if all {
        counts.push(tr(
            locale,
            Key::CountItems,
            &[("n", Arg::Count(goes.chosen.len() as u64))],
        ));
    }
    if goes.projects > 0 {
        let content = content_text(locale, goes.topics, goes.notes);
        counts.push(tr(
            locale,
            Key::TrashConfirmProject,
            &[
                ("n", Arg::Count(goes.projects)),
                ("content", Arg::Text(&content)),
            ],
        ));
    }
    if goes.imports > 0 {
        let content = kinds_text(locale, &goes.import_counts);
        // It may hold nothing the copy counts: then the total alone says it.
        if !content.is_empty() {
            counts.push(tr(
                locale,
                Key::TrashConfirmImport,
                &[
                    ("n", Arg::Count(goes.imports)),
                    ("content", Arg::Text(&content)),
                ],
            ));
        }
    }
    let counts: Vec<String> = counts.into_iter().map(|c| format!("{c}.")).collect();
    let end = text(locale, Key::TrashConfirmBody);
    if goes.separate == 0 {
        return [counts, vec![end]].concat().join(" ");
    }
    // A line of its own, under the counts.
    let separate = tr(
        locale,
        Key::TrashConfirmSeparate,
        &[("n", Arg::Count(goes.separate))],
    );
    let mut lines = vec![counts.join(" "), separate, end];
    lines.retain(|l| !l.is_empty());
    lines.join("\n")
}

/// The toast of a restore: what came back, then what did not, with the
/// reason. `None` when there is nothing to say (the rows were restored or
/// deleted elsewhere meanwhile). An import that came back whole says
/// nothing: its row leaves, and Undo does not take it (components-app.md 5,
/// Undone imports in the trash). `projects`: their titles.
fn restored_text(
    locale: Locale,
    done: &RestoredMany,
    one: Option<Key>,
    projects: &[(ProjectId, String)],
) -> Option<String> {
    let mut said = Vec::new();
    let n = (done.restored.iter())
        .filter(|r| r.record().is_some())
        .count();
    match one {
        Some(key) if n == 1 => said.push(text(locale, key)),
        _ if n > 0 => said.push(tr(
            locale,
            Key::TrashRestoredN,
            &[("n", Arg::Count(n as u64))],
        )),
        _ => {}
    }
    for import in &done.imports {
        let mut left = Vec::new();
        if let Some(p) = import.unlinked {
            let title = projects
                .iter()
                .find(|(id, _)| *id == p)
                .map_or_else(|| p.to_string(), |(_, title)| title.clone());
            left.push(tr(
                locale,
                Key::ImportsRestoredUnlinked,
                &[("project", Arg::Text(&title))],
            ));
        }
        if import.values > 0 {
            left.push(tr(
                locale,
                Key::ImportsRestoredValues,
                &[("n", Arg::Count(import.values as u64))],
            ));
        }
        if !left.is_empty() {
            let id = import.import.to_string();
            said.push(tr(locale, Key::ImportsRestored, &[("id", Arg::Text(&id))]));
            said.append(&mut left);
        }
    }
    let held = done
        .refused
        .iter()
        .filter(|(_, why)| *why == Refused::ParentInTrash)
        .count();
    if held > 0 {
        said.push(tr(
            locale,
            Key::TrashNotRestored,
            &[("n", Arg::Count(held as u64))],
        ));
    }
    for (_, why) in &done.refused {
        if let Refused::Rebound(by) = why {
            let by = by.to_string();
            said.push(tr(
                locale,
                Key::TrashImportRebound,
                &[("id", Arg::Text(&by))],
            ));
        }
    }
    (!said.is_empty()).then(|| said.join(" "))
}

impl TrashPage {
    pub fn new(ws: Entity<Workspace>, cx: &mut Context<Self>) -> Self {
        let sub = cx.observe(&ws, |page, ws, cx| {
            let revision = ws.read(cx).revision;
            if revision != page.seen_revision {
                page.seen_revision = revision;
                page.reload(cx);
            }
        });
        let mut page = Self {
            ws,
            items: Vec::new(),
            more: false,
            contacts: std::collections::HashMap::new(),
            content: std::collections::HashMap::new(),
            selection: Selection::default(),
            focus: cx.focus_handle(),
            load: PageLoad::new(),
            fit: Rc::default(),
            fitted: false,
            lines: Vec::new(),
            list: ListState::new(0, ListAlignment::Top, px(200.)),
            measured: String::new(),
            seen_revision: 0,
            _load: Task::ready(()),
            _ask: Task::ready(()),
            _purge: Task::ready(()),
            _sub: sub,
        };
        page.reload(cx);
        page
    }

    fn reload(&mut self, cx: &mut Context<Self>) {
        self.load.begin(cx);
        let task = query(&self.ws.read(cx).db, cx);
        self._load = cx.spawn(async move |page, cx| {
            let loaded = task.await;
            let _ = page.update(cx, |page, cx| {
                if let Some((items, contacts, content)) = page.load.answer("trash", loaded) {
                    page.more = items.total > items.items.len() as i64;
                    page.items = items.items;
                    page.contacts = contacts;
                    page.content = content;
                    let rows = page.rows();
                    page.selection.retain(&rows);
                }
                cx.notify();
            });
        });
    }

    /// The selectable rows in display order: a contact still named is
    /// never deleted, so it is not selectable.
    fn rows(&self) -> Vec<TrashRow> {
        by_day(&self.items)
            .into_iter()
            .flat_map(|(_, group)| group.into_iter().map(|i| i.record))
            .filter(|r| self.selectable(*r))
            .collect()
    }

    fn selectable(&self, r: TrashRow) -> bool {
        self.items.iter().all(|i| i.record != r || i.named == 0)
    }

    /// What the toolbar and the palette can do now.
    pub fn command_state(&self) -> TrashCommands {
        TrashCommands {
            restore: self
                .selected_items()
                .any(|i| self.held_back(Locale::En, i).is_none()),
            delete: self
                .selected_items()
                .any(|i| deletable(i) && self.left_under(i).is_empty()),
            empty: self.more || self.items.iter().any(deletable),
        }
    }

    fn selected_items(&self) -> impl Iterator<Item = &TrashItem> {
        self.items
            .iter()
            .filter(|i| self.selection.contains(i.record))
    }

    /// What must be selected too for an undone import to be deleted for good.
    fn left_under(&self, item: &TrashItem) -> Vec<TrashRow> {
        not_selected_under(item, &self.items, &self.selection.selected)
    }

    /// Why Restore would not bring `item` back: merged into another
    /// contact, a row to restore first, or an import that has imported the
    /// same things since.
    fn held_back(&self, locale: Locale, item: &TrashItem) -> Option<String> {
        if let Some(ContactNote::MergedInto(name)) = self.contacts.get(&item.record) {
            return Some(tr(
                locale,
                Key::TrashMergedInto,
                &[("name", Arg::Text(name))],
            ));
        }
        if let Some(import) = &item.import {
            let (key, id) = match (first_above(item, &self.selection.selected), import.rebound) {
                (Some(TrashRow::Import(first)), _) => (Key::TrashImportFirst, Some(first)),
                (Some(TrashRow::Record(_)), _) => (Key::TrashParentFirst, None),
                (None, Some(by)) => (Key::TrashImportRebound, Some(by)),
                (None, None) => return None,
            };
            if let Some(id) = id {
                return Some(tr(locale, key, &[("id", Arg::Text(&id.to_string()))]));
            }
        }
        let what = restore_first(item, &self.items, &self.selection.selected)?;
        Some(tr(
            locale,
            Key::TrashParentFirst,
            &[("what", Arg::Text(&what))],
        ))
    }

    /// Why `item` would stay with Restore, then with Delete permanently for
    /// what an undone import holds.
    fn why_it_stays(&self, locale: Locale, item: &TrashItem) -> Option<String> {
        let held = self.held_back(locale, item);
        let left = self.left_under(item);
        if left.is_empty() || !deletable(item) {
            return held;
        }
        let also = tr(
            locale,
            Key::TrashImportHolds,
            &[("n", Arg::Count(left.len() as u64))],
        );
        Some(match held {
            Some(held) => format!("{}. {also}", held.trim_end_matches('.')),
            None => also,
        })
    }

    /// The same, with the ids of what an import holds: the tooltip.
    fn why_whole(&self, item: &TrashItem, said: &str) -> String {
        if !deletable(item) {
            return said.to_owned();
        }
        let left: Vec<String> = (self.left_under(item).iter())
            .map(TrashRow::to_string)
            .collect();
        if left.is_empty() {
            return said.to_owned();
        }
        format!("{said}\n{}", left.join(", "))
    }

    /// Beside "1 selected": why a button is disabled for that row. In a
    /// larger selection each row says its own.
    fn reason(&self, locale: Locale) -> Option<(String, String)> {
        let [record] = self.selection.selected[..] else {
            return None;
        };
        let item = self.items.iter().find(|i| i.record == record)?;
        let said = self.why_it_stays(locale, item).or_else(|| {
            (item.leaves == Leaves::HoldsLive).then(|| text(locale, Key::TrashKeptLiveTip))
        })?;
        let whole = self.why_whole(item, &said);
        Some((said, whole))
    }

    /// A palette command of the toolbar.
    pub fn command(&mut self, command: Command, _: &mut Window, cx: &mut Context<Self>) {
        match command {
            Command::TrashRestore => self.restore_selected(cx),
            Command::TrashDelete => self.confirm_purge(false, cx),
            Command::TrashEmpty => self.confirm_purge(true, cx),
            _ => {}
        }
    }

    /// Rows leave the list with the reload that follows, once their records
    /// are back; the others stay, selected, with their reason.
    fn restore_selected(&mut self, cx: &mut Context<Self>) {
        if !self.command_state().restore {
            return;
        }
        let records = self.selection.selected.clone();
        let Some(first) = records.first().copied() else {
            return;
        };
        let locale = settings::locale(cx);
        let one = (records.len() == 1).then_some(match first {
            TrashRow::Record(Record::Topic(_)) => Key::TopicRestored,
            TrashRow::Record(Record::Attachment(_)) => Key::AttachRestored,
            _ => Key::TrashRestoredItem,
        });
        let projects: Vec<(ProjectId, String)> = (self.ws.read(cx).projects.iter())
            .map(|t| (t.project.id, t.project.title.clone()))
            .collect();
        self.ws.update(cx, |ws, cx| {
            let message = move |done: &RestoredMany| restored_text(locale, done, one, &projects);
            ws.restore_many(records, message, cx).detach()
        });
    }

    /// "Delete permanently..." on the selection, or "Empty trash...":
    /// the dialog says what the store would take, the rows that stay left
    /// out; nothing happens until confirmed.
    fn confirm_purge(&mut self, all: bool, cx: &mut Context<Self>) {
        let can = self.command_state();
        if !(if all { can.empty } else { can.delete }) {
            return;
        }
        let selected = self.selection.selected.clone();
        let task = self.ws.read(cx).db.load(cx, move |store| {
            store.trash_purge_preview((!all).then_some(selected.as_slice()))
        });
        self._ask = cx.spawn(async move |page, cx| {
            let goes = task.await;
            let _ = page.update(cx, |page, cx| match goes {
                Ok(goes) if !goes.chosen.is_empty() => page.ask_purge(goes, all, cx),
                // Restored or deleted elsewhere meanwhile: the list is stale.
                Ok(_) => page.reload(cx),
                Err(err) => {
                    crate::log::line(&format!("trash: preview failed: {err}"));
                    page.ws
                        .update(cx, |ws, cx| ws.toast_error(Key::TrashDeleteFailed, cx));
                }
            });
        });
    }

    fn ask_purge(&mut self, goes: PurgePreview, all: bool, cx: &mut Context<Self>) {
        let locale = settings::locale(cx);
        let page = cx.entity().downgrade();
        cx.emit(PageEvent::Confirm(Confirm {
            title: confirm_title(locale, goes.chosen.len(), all),
            body: confirm_body(locale, &goes, all),
            confirm: text(locale, Key::TrashConfirmDelete),
            on_confirm: OnPick::new(move |_, _, cx| {
                let records = goes.chosen.clone();
                let _ = page.update(cx, |page, cx| page.purge(records, cx));
            }),
        }));
    }

    /// The purge itself, off the UI thread. No undo and no toast: the rows
    /// disappear; a failure keeps them and says so.
    fn purge(&mut self, records: Vec<TrashRow>, cx: &mut Context<Self>) {
        let task = self
            .ws
            .read(cx)
            .db
            .run(cx, move |store| store.trash_purge(&records));
        self._purge = cx.spawn(async move |page, cx| {
            let done = task.await;
            let _ = page.update(cx, |page, cx| {
                page.selection.clear();
                if let Ok(done) = &done {
                    // What could not go after all stays selected, so it says
                    // why once the page is read again.
                    let stays = done.skipped.iter().map(|(row, _)| *row);
                    page.selection.selected = stays.collect();
                }
                let ws = page.ws.clone();
                ws.update(cx, |ws, cx| {
                    if let Err(err) = &done {
                        // The blocking tables' names, never values.
                        crate::log::line(&format!("trash: purge failed: {err}"));
                        ws.toast_error(Key::TrashDeleteFailed, cx);
                    }
                    ws.reload(cx);
                });
                page.reload(cx);
            });
        });
    }

    fn on_key(&mut self, event: &KeyDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        let k = &event.keystroke;
        let m = &k.modifiers;
        let rows = self.rows();
        let plain = !m.control && !m.alt && !m.platform;
        let handled = match k.key.as_str() {
            "up" | "down" if plain => {
                self.selection.step(&rows, k.key == "down", m.shift);
                self.reveal_cursor(&rows);
                true
            }
            "space" if plain && !m.shift => {
                if let Some(c) = self.selection.cursor {
                    self.selection.toggle(c);
                }
                true
            }
            "a" if m.secondary(cx) && !m.shift && !m.alt => {
                self.selection.all(&rows);
                true
            }
            "escape" if !self.selection.selected.is_empty() => {
                self.selection.clear();
                true
            }
            "enter" | "r" if plain && !m.shift => {
                self.restore_selected(cx);
                true
            }
            "delete" if plain && !m.shift => {
                self.confirm_purge(false, cx);
                true
            }
            "backspace" if m.platform && cfg!(target_os = "macos") => {
                self.confirm_purge(false, cx);
                true
            }
            _ => false,
        };
        if handled {
            window.focus(&self.focus, cx);
            cx.stop_propagation();
            cx.notify();
        }
    }

    fn project_title(&self, id: ProjectId, cx: &Context<Self>) -> String {
        self.ws
            .read(cx)
            .projects
            .iter()
            .find(|t| t.project.id == id)
            .map(|t| t.project.title.clone())
            .unwrap_or_default()
    }

    #[allow(clippy::too_many_arguments)]
    fn row(
        &self,
        item: &TrashItem,
        index: usize,
        locale: Locale,
        now: i64,
        focused: bool,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let record = item.record;
        let selectable = self.selectable(record);
        let selected = self.selection.contains(record);
        let cursor = focused && self.selection.cursor == Some(record);
        let by = tr(
            locale,
            Key::TrashBy,
            &[("author", Arg::Text(&when::author(locale, item.deleted_by)))],
        );
        let note = self.contacts.get(&record);
        let merged = matches!(note, Some(ContactNote::MergedInto(_)));
        // In a larger selection, a row that would stay says why; alone, the
        // toolbar does.
        let held = (merged || (selected && self.selection.selected.len() > 1))
            .then(|| self.why_it_stays(locale, item))
            .flatten();
        // Only the days left are sure to fit their column.
        let long = held.is_some() || !matches!(item.leaves, Leaves::On(_));
        let left_whole = held.as_ref().map(|held| self.why_whole(item, held));
        let left = held.unwrap_or_else(|| leaves_text(locale, item.leaves, now));
        let left_whole = left_whole.unwrap_or_else(|| left.clone());
        let place = match (note, self.content.get(&record)) {
            // A project row counts its content (components-app.md 5).
            (_, Some((topics, notes))) => content_text(locale, *topics, *notes),
            (Some(ContactNote::Owner(owner)), _) => {
                format!("{} \u{b7} {owner}", self.project_title(item.project, cx))
            }
            // A transcript names its kind (components-transcripts.md 5).
            _ if matches!(record, TrashRow::Record(Record::Transcript(_))) => format!(
                "{} \u{b7} {}",
                text(locale, Key::TrashKindTranscript),
                self.project_title(item.project, cx)
            ),
            _ => self.project_title(item.project, cx),
        };
        // "Import I-3, 61 records", then its sources; its project may be in
        // the trash with it.
        let (label, sources, place) = match &item.import {
            Some(i) => {
                let n = tr(locale, Key::CountRecords, &[("n", Arg::Count(i.records))]);
                let title = tr(
                    locale,
                    Key::TrashImport,
                    &[
                        ("id", Arg::Text(&record.to_string())),
                        ("records", Arg::Text(&n)),
                    ],
                );
                (title, Some(item.label.clone()), i.project_title.clone())
            }
            None => (item.label.clone(), None, place),
        };
        // Selected rows switch their metadata to text.secondary (2.2).
        let meta = if selected {
            t.text_secondary
        } else {
            t.text_tertiary
        };
        let ring = ui::ring_shadow(t, false);
        let (hover, selected_bg) = (t.fill_hover, t.fill_selected);
        div()
            .id(("trash-row", index))
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .h(px(32.))
            .px(px(8.))
            .mx(px(-8.))
            .rounded(px(RADIUS_SM))
            .when(selected, |this| this.bg(selected_bg))
            .when(cursor, |this| this.shadow(ring))
            .when(!selected && selectable, |this| {
                this.hover(move |s| s.bg(hover))
            })
            .when(!selectable, |this| {
                this.tooltip(ui::tip(text(locale, Key::TrashKeptTip)))
            })
            .when(selectable, |this| {
                this.on_click(cx.listener(move |page, e: &gpui::ClickEvent, window, cx| {
                    let m = e.modifiers();
                    if m.shift {
                        let rows = page.rows();
                        page.selection.extend_to(&rows, record);
                    } else if m.secondary(cx) {
                        page.selection.toggle(record);
                    } else {
                        page.selection.click(record);
                    }
                    window.focus(&page.focus, cx);
                    cx.notify();
                }))
            })
            .child(icon(
                kind_icon(record),
                16.,
                if selectable {
                    t.text_secondary
                } else {
                    t.text_disabled
                },
            ))
            .map(|this| {
                let title = type_scale::UI
                    .el()
                    .truncate()
                    .text_color(t.text_primary)
                    .child(label.lines().next().unwrap_or_default().to_owned());
                let Some(sources) = sources else {
                    return this.child(title.flex_1().min_w_0());
                };
                // The sources give way first.
                this.child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .overflow_hidden()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(8.))
                        .child(title.flex_none())
                        .child(
                            type_scale::SMALL
                                .el()
                                .min_w_0()
                                .truncate()
                                .text_color(meta)
                                .child(sources),
                        ),
                )
            })
            .map(|this| {
                let small = || {
                    type_scale::SMALL
                        .el()
                        .font_features(type_scale::tabular())
                        .text_color(meta)
                };
                if !self.fitted {
                    // "Acta · by Claude Code · 28 days left"
                    // (components-app.md 5).
                    let whole = format!("{place} \u{b7} {by} \u{b7} {left_whole}");
                    let meta = format!("{place} \u{b7} {by} \u{b7} {left}");
                    return this.child(
                        small()
                            .id("trash-meta")
                            .debug_selector(|| "trash-left".into())
                            .max_w(gpui::relative(0.6))
                            .truncate()
                            .when(long, |el| el.tooltip(ui::tip(whole)))
                            .child(meta),
                    );
                }
                // The place 280, by 160, the days left 120, right-aligned
                // (layout.md 4.2.2), the gaps before them included. A
                // note, longer than the days, takes what "by" leaves of
                // its place, truncates there and has its tooltip.
                this.child(small().w(px(272.)).flex_none().truncate().child(place))
                    .child(
                        div()
                            .w(px(272.))
                            .flex_none()
                            .flex()
                            .flex_row()
                            .gap(px(8.))
                            .child(small().flex_grow(1.).flex_shrink_0().child(by))
                            .child(
                                small()
                                    .id("trash-left")
                                    .debug_selector(|| "trash-left".into())
                                    .min_w(px(112.))
                                    .truncate()
                                    .text_right()
                                    .when(long, |el| el.tooltip(ui::tip(left_whole)))
                                    .child(left),
                            ),
                    )
            })
            .into_any_element()
    }

    /// The toolbar (28, always there so selecting moves nothing):
    /// "{n} selected" with why a button is disabled, Restore and Delete
    /// permanently... at the left, Empty trash... at the right.
    fn toolbar(&self, locale: Locale, t: &Tokens, cx: &mut Context<Self>) -> gpui::Div {
        let n = self.selection.selected.len();
        let can = self.command_state();
        let delete = ui::button(
            "trash-delete",
            text(locale, Key::TrashDeleteSelected),
            ui::Variant::GhostDanger,
            !can.delete,
            t,
        )
        .when(can.delete, |this| {
            this.on_click(cx.listener(|page, _, _, cx| page.confirm_purge(false, cx)))
        });
        let restore = ui::button(
            "trash-restore",
            text(locale, Key::CommonRestore),
            ui::Variant::Secondary,
            !can.restore,
            t,
        )
        .when(can.restore, |this| {
            this.on_click(cx.listener(|page, _, _, cx| page.restore_selected(cx)))
        });
        let empty_all = ui::button(
            "trash-empty",
            text(locale, Key::TrashEmptyAll),
            ui::Variant::Ghost,
            !can.empty,
            t,
        )
        .debug_selector(|| "trash-empty".into())
        .when(can.empty, |this| {
            this.on_click(cx.listener(|page, _, _, cx| page.confirm_purge(true, cx)))
        });
        div()
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .h(px(28.))
            .when(n > 0, |this| {
                this.child(
                    type_scale::SMALL
                        .el()
                        .flex_none()
                        .font_features(type_scale::tabular())
                        .text_color(t.text_tertiary)
                        .child(tr(
                            locale,
                            Key::TrashSelected,
                            &[("n", Arg::Count(n as u64))],
                        )),
                )
            })
            .when_some(self.reason(locale), |this, (reason, whole)| {
                this.child(
                    type_scale::SMALL
                        .el()
                        .id("trash-reason")
                        .debug_selector(|| "trash-reason".into())
                        .min_w_0()
                        .truncate()
                        .text_color(t.text_secondary)
                        .tooltip(ui::tip(whole))
                        .child(reason),
                )
            })
            .child(restore)
            .child(delete)
            .child(div().flex_1())
            .child(empty_all)
    }
}

impl TrashPage {
    /// Take the rows of this frame, by day; the lazy list is measured
    /// again when they moved.
    fn set_lines(&mut self) {
        let mut lines = Vec::new();
        for (_, group) in by_day(&self.items) {
            lines.push(Line::Day(group[0].deleted_at));
            lines.extend(group.into_iter().map(|i| Line::Item(Box::new(i.clone()))));
        }
        let measured = format!("{}|{:?}", crate::zoom::factor(), type_scale::text_size());
        if lines != self.lines || measured != self.measured {
            let top = self.list.logical_scroll_top();
            self.list.reset(lines.len());
            let _ = self.list.clone().with_uniform_item_height(px(32.));
            self.list.scroll_to(top);
        }
        self.measured = measured;
        self.lines = lines;
    }

    /// The keyboard's row stays in view on a fitted page.
    fn reveal_cursor(&self, rows: &[TrashRow]) {
        let Some(cursor) = self.selection.cursor.filter(|_| self.fitted) else {
            return;
        };
        let line = self
            .lines
            .iter()
            .position(|l| matches!(l, Line::Item(i) if i.record == cursor));
        if let Some(line) = line {
            ui::fitted::reveal_row(&self.list, line, rows.first() == Some(&cursor));
        }
    }

    fn line(
        &self,
        at: usize,
        focused: bool,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        match self.lines.get(at) {
            None => div().into_any_element(),
            // Fitted, the first day starts 16 under the toolbar: the
            // region's 8 and 8 more.
            Some(Line::Day(day)) => type_scale::SMALL
                .el()
                .pt(px(if self.fitted && at == 0 { 8. } else { 24. }))
                .pb(px(4.))
                .text_color(t.text_tertiary)
                .child(when::date(locale, *day))
                .into_any_element(),
            Some(Line::Item(item)) => {
                self.row(item, at, locale, acta_core::time::now_ms(), focused, t, cx)
            }
        }
    }

    /// The load's failure, "Opening...", or "Trash is empty.".
    fn stand_in(&self, locale: Locale, t: &Tokens, cx: &mut Context<Self>) -> Option<AnyElement> {
        match self.load.body(self.items.is_empty()) {
            Body::Failed => {
                let me = cx.entity().downgrade();
                let failed = page_state::load_failed("trash", locale, t, move |_, cx| {
                    let _ = me.update(cx, |page, cx| {
                        page.load.retry(cx);
                        page.reload(cx);
                    });
                });
                Some(failed.into_any_element())
            }
            Body::Opening => Some(page_state::opening(locale, t).into_any_element()),
            // Empty states are never in the reading role (typography.md 3.2).
            Body::Empty => Some(
                type_scale::UI
                    .el()
                    .text_color(t.text_tertiary)
                    .child(text(locale, Key::TrashEmpty))
                    .into_any_element(),
            ),
            _ => None,
        }
    }

    /// One region, the list under its toolbar (layout.md 4.2.2); `None`
    /// when the page is stacked.
    fn render_fitted(
        &mut self,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        let widths = ui::fitted::columns(GridPage::List)?;
        let head = ui::fitted::list_head(
            text(locale, Key::TreeTrash),
            Some(text(locale, Key::TrashHint)),
            t,
        );
        if let Some(state) = self.stand_in(locale, t, cx) {
            return Some(ui::fitted::whole(head, state));
        }
        let list = ui::fitted::lazy_list(
            &self.list,
            cx.processor(|page, at: usize, window, cx| {
                let t = cx.global::<Tokens>().clone();
                let focused = page.focus.is_focused(window);
                page.line(at, focused, settings::locale(cx), &t, cx)
            }),
        );
        let columns = vec![Column {
            width: widths[0],
            items: vec![Item::Region(Region {
                key: "trash.list",
                header: Some(self.toolbar(locale, t, cx).into_any_element()),
                body: Some(list),
                shape: Shape::FLEX.lazy(),
            })],
        }];
        ui::fitted::page(&self.fit, cx.entity_id(), "", head, columns, None, t)
    }
}

impl Render for TrashPage {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let t = cx.global::<Tokens>().clone();
        let locale = settings::locale(cx);
        self.set_lines();
        let page = self.render_fitted(locale, &t, cx);
        self.fitted = page.is_some();
        let page = page.unwrap_or_else(|| {
            let mut column = ui::column()
                .child(
                    type_scale::TITLE
                        .el()
                        .text_color(t.text_primary)
                        .child(text(locale, Key::TreeTrash)),
                )
                .child(
                    type_scale::SMALL
                        .el()
                        .mt(px(8.))
                        .text_color(t.text_tertiary)
                        .child(text(locale, Key::TrashHint)),
                )
                .child(self.toolbar(locale, &t, cx).mt(px(24.)));
            if let Some(state) = self.stand_in(locale, &t, cx) {
                column = column.child(div().mt(px(24.)).child(state));
            } else {
                let focused = self.focus.is_focused(window);
                for at in 0..self.lines.len() {
                    column = column.child(self.line(at, focused, locale, &t, cx));
                }
            }
            ui::page_scroll("trash-page")
                .child(column)
                .into_any_element()
        });
        div()
            .id("trash")
            .size_full()
            .flex()
            .flex_col()
            .track_focus(&self.focus)
            .key_context("Trash")
            .on_key_down(cx.listener(Self::on_key))
            .child(page)
    }
}

type Loaded = (
    acta_core::model::Page<TrashItem>,
    std::collections::HashMap<TrashRow, ContactNote>,
    std::collections::HashMap<TrashRow, (u64, u64)>,
);

/// The page's load: the trash, a note for its contacts and files, and what
/// each project held.
fn query(db: &crate::db::Db, cx: &gpui::App) -> Task<acta_core::Result<Loaded>> {
    db.load(cx, |store| {
        let page = store.trash(PageReq::first(PageReq::MAX_LIMIT))?;
        let mut notes = std::collections::HashMap::new();
        let mut content = std::collections::HashMap::new();
        for item in &page.items {
            if let TrashRow::Record(Record::Project(id)) = item.record {
                content.insert(item.record, store.trash_project_content(id)?);
            }
            // A removed file's place is its owner (components-attachments.md 5).
            if let TrashRow::Record(Record::Attachment(id)) = item.record {
                let owner = store.attachment_owner(id)?;
                notes.insert(item.record, ContactNote::Owner(owner.to_string()));
            }
            if let TrashRow::Record(Record::Contact(id)) = item.record {
                let c = store.contact_any(id)?;
                let note = c
                    .merged_into
                    .and_then(|into| store.contact_any(into).ok())
                    .map(|i| ContactNote::MergedInto(i.name));
                if let Some(note) = note {
                    notes.insert(item.record, note);
                }
            }
        }
        Ok((page, notes, content))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::page_state::test_support::{check_failing_load, import, temp_db, undo_import};
    use crate::workspace::{ToastKind, WorkspaceEvent};
    use acta_core::model::{Author, ImportId, TopicId};
    use gpui::AppContext as _;

    /// A failed load shows the load error, never "Trash is empty."
    /// (components.md 5, Page states).
    #[gpui::test]
    async fn a_failed_load_is_the_load_error_not_empty(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = temp_db();
        let (page, _, _) = check_failing_load(cx, &db, |cx| query(&db, cx)).await;
        assert!(page.items.is_empty());
    }

    fn item(id: i64, deleted_at: i64) -> TrashItem {
        TrashItem {
            record: Record::Topic(TopicId(id)).into(),
            project: ProjectId(1),
            label: format!("T{id}"),
            deleted_at,
            deleted_by: Author::Human,
            leaves: Leaves::On(deleted_at + acta_core::store::TRASH_RETENTION_MS),
            named: 0,
            above: Vec::new(),
            parent_label: None,
            import: None,
        }
    }

    /// One region with the days and their rows; the keyboard's row is
    /// drawn, and the same list is stacked in a narrow group.
    #[gpui::test]
    fn the_list_takes_the_page(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = temp_db();
        {
            let mut store = db.lock();
            let p = store.create_project("Acta", "", Author::Human).unwrap();
            for i in 0..60 {
                let t = store
                    .create_topic(
                        acta_core::store::NewTopic {
                            project: p,
                            title: format!("Topic {i}"),
                            epic: None,
                            description: String::new(),
                            status: acta_core::model::Status::Active,
                        },
                        Author::Human,
                    )
                    .unwrap();
                store.delete(Record::Topic(t), Author::Human).unwrap();
            }
        }
        for (size, fitted) in [
            ((1180., 840.), true),
            ((1660., 1020.), true),
            ((900., 840.), false),
        ] {
            let drawn = ui::fitted::test_support::draw(cx, size, |_, cx| {
                let ws = cx.new(|cx| Workspace::new(db.clone(), cx));
                TrashPage::new(ws, cx)
            });
            let page = drawn.page.clone();
            let cx = drawn.cx;
            page.update_in(cx, |page, window, cx| {
                assert_eq!(page.fitted, fitted);
                assert_eq!(page.lines.len(), 61);
                if fitted {
                    assert_eq!(page.fit.borrow().shown(), [vec!["trash.list"]]);
                }
                window.focus(&page.focus, cx);
            });
            // `Up` from nowhere is the last row.
            cx.simulate_keystrokes("up");
            page.read_with(cx, |page, _| {
                assert_eq!(page.selection.cursor, page.rows().last().copied());
                if fitted {
                    assert!(page.list.logical_scroll_top().item_ix > 0);
                }
            });
        }
    }

    /// A merged contact's note holds a name of any length: it stays in its
    /// row.
    #[gpui::test]
    fn a_long_merged_name_stays_in_its_row(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = temp_db();
        {
            let mut store = db.lock();
            let level = acta_core::model::ContactLevel::All;
            let from = store.create_contact("Marie", level, Author::Human).unwrap();
            let name = "Alexandre ".repeat(7);
            let into = store
                .create_contact(name.trim(), level, Author::Human)
                .unwrap();
            store.merge_contacts(from, into, Author::Human).unwrap();
        }
        for width in [1180., 700.] {
            let drawn = ui::fitted::test_support::draw(cx, (width, 840.), |_, cx| {
                let ws = cx.new(|cx| Workspace::new(db.clone(), cx));
                TrashPage::new(ws, cx)
            });
            let note = drawn.cx.debug_bounds("trash-left").expect("the note");
            let right = crate::zoom::eff(note.right());
            assert!(right <= width - 24., "{width}: {right}");
            assert!(crate::zoom::eff(note.size.width) >= 100., "{width}");
        }
    }

    fn new_topic(
        store: &mut acta_core::Store,
        project: ProjectId,
        epic: Option<acta_core::model::EpicId>,
        title: &str,
    ) -> Record {
        let new = acta_core::store::NewTopic {
            project,
            title: title.into(),
            epic,
            description: String::new(),
            status: acta_core::model::Status::Active,
        };
        Record::Topic(store.create_topic(new, Author::Human).unwrap())
    }

    /// The page over an epic in the trash, a topic of it deleted before it
    /// and a free topic, with the toasts it causes.
    struct Held<'a> {
        drawn: ui::fitted::test_support::Drawn<'a, TrashPage>,
        ws: Entity<Workspace>,
        toasts: Toasts,
        epic: TrashRow,
        inside: TrashRow,
        free: TrashRow,
    }

    fn held<'a>(
        cx: &'a mut gpui::TestAppContext,
        db: &crate::db::Db,
        size: (f32, f32),
    ) -> Held<'a> {
        let (epic, inside, free) = {
            let mut store = db.lock();
            let p = store.create_project("Acta", "", Author::Human).unwrap();
            let e = store.create_epic(p, "Kitchen", "", Author::Human).unwrap();
            let inside = new_topic(&mut store, p, Some(e), "Choose the tiles");
            let free = new_topic(&mut store, p, None, "Call the plumber");
            for r in [inside, free, Record::Epic(e)] {
                store.delete(r, Author::Human).unwrap();
            }
            (Record::Epic(e).into(), inside.into(), free.into())
        };
        let (drawn, ws, toasts) = shown(cx, db, size);
        Held {
            drawn,
            ws,
            toasts,
            epic,
            inside,
            free,
        }
    }

    type Toasts = Rc<RefCell<Vec<(String, ToastKind)>>>;

    /// The page over what `db` holds, with the toasts it causes.
    fn shown<'a>(
        cx: &'a mut gpui::TestAppContext,
        db: &crate::db::Db,
        size: (f32, f32),
    ) -> (
        ui::fitted::test_support::Drawn<'a, TrashPage>,
        Entity<Workspace>,
        Toasts,
    ) {
        let toasts = Rc::new(RefCell::new(Vec::new()));
        let seen = toasts.clone();
        let mut made = None;
        let drawn = ui::fitted::test_support::draw(cx, size, |_, cx| {
            let ws = cx.new(|cx| Workspace::new(db.clone(), cx));
            cx.subscribe(&ws, move |_, _, event: &WorkspaceEvent, _| {
                if let WorkspaceEvent::Toast(t) = event {
                    seen.borrow_mut().push((t.message.clone(), t.kind));
                }
            })
            .detach();
            made = Some(ws.clone());
            TrashPage::new(ws, cx)
        });
        (drawn, made.unwrap(), toasts)
    }

    impl Held<'_> {
        fn select(&mut self, records: &[TrashRow]) {
            let page = self.drawn.page.clone();
            page.update(self.drawn.cx, |page, cx| {
                page.selection.selected = records.to_vec();
                cx.notify();
            });
            self.drawn.cx.run_until_parked();
        }

        fn restore(&mut self) {
            let page = self.drawn.page.clone();
            page.update(self.drawn.cx, |page, cx| page.restore_selected(cx));
            self.drawn.cx.run_until_parked();
        }

        fn look(&mut self) -> (Vec<TrashRow>, Vec<TrashRow>, TrashCommands, Option<String>) {
            self.drawn.page.read_with(self.drawn.cx, |page, _| {
                (
                    page.items.iter().map(|i| i.record).collect(),
                    page.selection.selected.clone(),
                    page.command_state(),
                    page.reason(Locale::En).map(|(said, _)| said),
                )
            })
        }
    }

    /// A topic whose epic is in the trash: said before the click, alone;
    /// in a larger selection it stays, selected, and the toast says so
    /// (components-app.md 5, Trash page, Restore).
    #[gpui::test]
    fn a_row_under_a_trashed_parent_is_never_dropped(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = temp_db();
        let mut h = held(cx, &db, (1180., 840.));
        let (epic, inside, free) = (h.epic, h.inside, h.free);
        h.select(&[inside]);
        let (_, _, can, reason) = h.look();
        assert!(!can.restore && can.delete);
        assert_eq!(reason, Some(format!("Restore {epic} Kitchen first")));
        h.restore();
        assert_eq!(h.look().0.len(), 3, "nothing moved");
        assert!(h.toasts.borrow().is_empty());

        h.select(&[inside, free]);
        assert!(h.look().2.restore);
        assert_eq!(h.look().3, None, "the row says it");
        h.restore();
        let (rows, selected, ..) = h.look();
        assert!(rows.contains(&inside) && !rows.contains(&free));
        assert_eq!(selected, [inside]);
        let said = "1 item restored. 1 item not restored: what holds it is still in the trash.";
        assert_eq!(*h.toasts.borrow(), [(said.to_owned(), ToastKind::Undo)]);

        // With its epic, both come back.
        h.select(&[inside, epic]);
        h.restore();
        assert!(h.look().0.is_empty());
        let last = h.toasts.borrow().last().cloned();
        assert_eq!(last, Some(("2 items restored.".into(), ToastKind::Undo)));

        // Undo takes that restore whatever project the last page was of,
        // then the one before it.
        for back in [vec![inside, epic], vec![inside, epic, free]] {
            h.ws.update(h.drawn.cx, |ws, cx| {
                ws.undo_active(Some(ProjectId(9)), cx).detach()
            });
            h.drawn.cx.run_until_parked();
            let listed = h.look().0;
            assert_eq!(listed.len(), back.len());
            assert!(back.iter().all(|r| listed.contains(r)));
        }
    }

    /// The parent went to the trash after the row was selected: the row
    /// stays selected, the toast says it, and there is nothing to undo.
    #[gpui::test]
    fn a_refusal_after_the_click_is_said(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = temp_db();
        let mut h = held(cx, &db, (1180., 840.));
        let inside = h.inside;
        // The page has not seen the epic deleted.
        h.drawn.page.clone().update(h.drawn.cx, |page, _| {
            for i in &mut page.items {
                i.above.clear();
            }
        });
        h.select(&[inside]);
        h.restore();
        let said = "1 item not restored: what holds it is still in the trash.";
        assert_eq!(*h.toasts.borrow(), [(said.to_owned(), ToastKind::Error)]);
        let (rows, selected, ..) = h.look();
        assert!(rows.contains(&inside));
        assert_eq!(selected, [inside]);
        let undo =
            h.ws.read_with(h.drawn.cx, |ws, _| ws.newest_undo(Some(ProjectId(1))));
        assert_eq!(undo, None);
        // Read again, the page says why.
        let page = h.drawn.page.clone();
        page.update(h.drawn.cx, |page, cx| page.reload(cx));
        h.drawn.cx.run_until_parked();
        let first = format!("Restore {} Kitchen first", h.epic);
        assert_eq!(h.look().3, Some(first));
    }

    /// A contact merged into another does not come back: Restore is
    /// disabled for it alone, with the reason.
    #[gpui::test]
    fn a_merged_contact_is_not_restored(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = temp_db();
        let from = {
            let mut store = db.lock();
            let level = acta_core::model::ContactLevel::All;
            let from = store.create_contact("Alex", level, Author::Human).unwrap();
            let into = store
                .create_contact("Alexandre", level, Author::Human)
                .unwrap();
            store.merge_contacts(from, into, Author::Human).unwrap();
            TrashRow::from(Record::Contact(from))
        };
        let mut h = held(cx, &db, (1180., 840.));
        let free = h.free;
        h.select(&[from]);
        let (_, _, can, reason) = h.look();
        assert!(!can.restore && can.delete);
        assert_eq!(reason, Some("Merged into Alexandre".into()));
        h.select(&[from, free]);
        h.restore();
        let (rows, selected, ..) = h.look();
        assert!(rows.contains(&from) && !rows.contains(&free));
        assert_eq!(selected, [from]);
        let said = ("1 item restored.".to_owned(), ToastKind::Undo);
        assert_eq!(*h.toasts.borrow(), [said]);
    }

    /// The reason gives way to the toolbar's buttons, in French and stacked
    /// too.
    #[gpui::test]
    fn a_long_reason_leaves_room_for_the_buttons(cx: &mut gpui::TestAppContext) {
        for size in [(1180., 840.), (780., 840.)] {
            let (db, _dir) = temp_db();
            let mut h = held(cx, &db, size);
            let inside = h.inside;
            h.drawn
                .cx
                .update(|_, cx| settings::set_language(Locale::Fr, cx));
            h.drawn.page.clone().update(h.drawn.cx, |page, _| {
                for i in &mut page.items {
                    i.parent_label = Some("Alexandre ".repeat(20));
                }
            });
            h.select(&[inside]);
            let reason = h.drawn.cx.debug_bounds("trash-reason").expect("a reason");
            let empty = h.drawn.cx.debug_bounds("trash-empty").expect("the button");
            assert!(reason.right() < empty.left());
            let right = crate::zoom::eff(empty.right());
            assert!(right <= size.0 - 24., "{size:?}: {right}");
        }
    }

    #[test]
    fn the_parent_to_restore_first_is_the_outermost_not_selected() {
        let (project, epic) = (
            TrashRow::from(Record::Project(ProjectId(2))),
            TrashRow::from(Record::Epic(acta_core::model::EpicId(5))),
        );
        let mut e = item(5, 0);
        e.record = epic;
        e.label = "Kitchen\nmore".into();
        e.above = vec![project];
        e.parent_label = Some("House".into());
        let mut topic = item(1, 0);
        topic.above = vec![epic, project];
        topic.parent_label = Some("House".into());
        let items = [topic.clone(), e];
        let first = |selected: &[TrashRow]| restore_first(&topic, &items, selected);
        assert_eq!(first(&[t(1)]), Some(format!("{project} House")));
        assert_eq!(first(&[t(1), project]), Some(format!("{epic} Kitchen")));
        assert_eq!(first(&[t(1), project, epic]), None);
        assert_eq!(restore_first(&item(9, 0), &items, &[t(9)]), None);
    }

    /// An epic with two topics and a note from Claude Code, one topic deleted
    /// by hand, then the import undone: its row and that topic's.
    fn undone(store: &mut acta_core::Store) -> (ProjectId, TrashRow, TrashRow) {
        let p = store.create_project("Acta", "", Author::Human).unwrap();
        let id = import(
            store,
            p,
            "epic \"Docks\" [e]\n  topic \"Lights\"\n  topic \"Gates\"\nnote \"Ask Alexandre\"",
        );
        let lights = Record::Topic(TopicId(1));
        store.delete(lights, Author::Human).unwrap();
        undo_import(store, id);
        (p, id.into(), lights.into())
    }

    fn over<'a>(
        cx: &'a mut gpui::TestAppContext,
        db: &crate::db::Db,
        rows: [TrashRow; 3],
    ) -> Held<'a> {
        let (drawn, ws, toasts) = shown(cx, db, (1180., 840.));
        let [epic, inside, free] = rows;
        Held {
            drawn,
            ws,
            toasts,
            epic,
            inside,
            free,
        }
    }

    /// An undone import that holds a topic deleted before the undo: each row
    /// says what else to select, and both selected can go or come back.
    #[gpui::test]
    fn an_import_and_what_was_deleted_before_say_each_other(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = temp_db();
        let (_, id, topic) = undone(&mut db.lock());
        let mut h = over(cx, &db, [id, topic, topic]);
        h.select(&[topic]);
        let (rows, _, can, reason) = h.look();
        assert_eq!(rows.len(), 2);
        assert!(!can.restore && can.delete);
        assert_eq!(reason, Some(format!("Restore {id} first")));

        h.select(&[id]);
        let (_, _, can, reason) = h.look();
        assert!(can.restore && !can.delete && can.empty);
        let also = "To delete it permanently, also select the 1 record deleted before the undo.";
        assert_eq!(reason, Some(also.into()));
        let whole = h
            .drawn
            .page
            .read_with(h.drawn.cx, |page, _| page.reason(Locale::En).unwrap().1);
        assert_eq!(whole, format!("{also}\n{topic}"));

        h.select(&[id, topic]);
        let (_, _, can, _) = h.look();
        assert!(can.restore && can.delete);
        h.restore();
        assert!(h.look().0.is_empty());
        // Undo takes the topic alone, so the toast counts it alone.
        let said = ("1 item restored.".to_owned(), ToastKind::Undo);
        assert_eq!(*h.toasts.borrow(), [said]);
        h.ws.update(h.drawn.cx, |ws, cx| {
            ws.undo_active(Some(ProjectId(1)), cx).detach()
        });
        h.drawn.cx.run_until_parked();
        assert_eq!(h.look().0, [topic]);
    }

    /// An import that comes back whole says nothing: its row leaves.
    #[gpui::test]
    fn an_import_restored_whole_shows_no_toast(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = temp_db();
        let (_, id, topic) = undone(&mut db.lock());
        let mut h = over(cx, &db, [id, topic, topic]);
        h.select(&[id]);
        h.restore();
        assert_eq!(h.look().0, [topic]);
        assert!(h.toasts.borrow().is_empty());
        let undo =
            h.ws.read_with(h.drawn.cx, |ws, _| ws.newest_undo(Some(ProjectId(1))));
        assert_eq!(undo, None);
    }

    /// Refused restores of an import are said before the click, and in the
    /// toast of a larger selection.
    #[gpui::test]
    fn an_import_that_cannot_come_back_says_why(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = temp_db();
        let outline = "epic = [e]\n  topic \"Buoys\" [b]";
        let (first, second, free) = {
            let mut store = db.lock();
            let p = store.create_project("Acta", "", Author::Human).unwrap();
            let first = import(&mut store, p, "epic \"Docks\" [e]");
            let second = import(&mut store, p, outline);
            undo_import(&mut store, second);
            undo_import(&mut store, first);
            let free = new_topic(&mut store, p, None, "Call the plumber");
            store.delete(free, Author::Human).unwrap();
            (TrashRow::from(first), TrashRow::from(second), free.into())
        };
        let mut h = over(cx, &db, [first, second, free]);
        h.select(&[second]);
        let (_, _, can, reason) = h.look();
        assert!(!can.restore && can.delete);
        let why = format!("Restore {first} first: this import adds to it.");
        assert_eq!(reason, Some(why));

        // The first one back, the same topic imported again.
        let third = {
            let mut store = db.lock();
            store.restore_many(&[first], Author::Human).unwrap();
            import(&mut store, ProjectId(1), outline)
        };
        let page = h.drawn.page.clone();
        page.update(h.drawn.cx, |page, cx| page.reload(cx));
        h.drawn.cx.run_until_parked();
        h.select(&[second]);
        let why = format!("{third} has imported the same things since. Undo it first.");
        assert_eq!(h.look().3, Some(why.clone()));
        assert!(!h.look().2.restore);
        h.select(&[second, free]);
        h.restore();
        let (rows, selected, ..) = h.look();
        assert_eq!((rows, selected), (vec![second], vec![second]));
        let said = (format!("1 item restored. {why}"), ToastKind::Undo);
        assert_eq!(*h.toasts.borrow(), [said]);
    }

    /// Deleted for good with its records; one that could not go after the
    /// question stays selected with its reason.
    #[gpui::test]
    fn an_import_is_deleted_whole_or_says_why(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = temp_db();
        let (_, id, topic) = undone(&mut db.lock());
        let mut h = over(cx, &db, [id, topic, topic]);
        let page = h.drawn.page.clone();
        page.update(h.drawn.cx, |page, cx| page.purge(vec![id], cx));
        h.drawn.cx.run_until_parked();
        let (rows, selected, _, reason) = h.look();
        assert_eq!((rows.len(), selected), (2, vec![id]));
        assert!(reason.unwrap().starts_with("To delete it permanently"));
        page.update(h.drawn.cx, |page, cx| page.purge(vec![id, topic], cx));
        h.drawn.cx.run_until_parked();
        assert!(h.look().0.is_empty());
    }

    /// The row's title keeps its place; the sources give way.
    #[gpui::test]
    fn the_row_of_an_import_is_drawn_at_every_width(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = temp_db();
        undone(&mut db.lock());
        for width in [1180., 700.] {
            let (drawn, ..) = shown(cx, &db, (width, 840.));
            let left = drawn.cx.debug_bounds("trash-left").expect("the days");
            assert!(crate::zoom::eff(left.right()) <= width - 24., "{width}");
        }
    }

    #[test]
    fn a_restored_import_says_what_did_not_come_back() {
        let back = acta_core::store::RestoredImport {
            import: ImportId(3),
            records: 61,
            unlinked: Some(ProjectId(6)),
            values: 2,
            settings_left: false,
        };
        let done = RestoredMany {
            restored: vec![ImportId(3).into()],
            imports: vec![back],
            refused: Vec::new(),
        };
        let said = |projects: &[(ProjectId, String)]| {
            restored_text(Locale::En, &done, Some(Key::TrashRestoredItem), projects).unwrap()
        };
        assert_eq!(
            said(&[(ProjectId(6), "Harbour".into())]),
            "Import I-3 restored. The folder stays unlinked: it now belongs to Harbour. \
             The 2 values the undo put back stay as they are."
        );
        assert!(said(&[]).contains("belongs to P-6."));
    }

    #[test]
    fn the_confirmation_counts_what_an_import_takes() {
        let goes = PurgePreview {
            chosen: vec![ImportId(3).into()],
            imports: 1,
            import_counts: vec![("topic", 41), ("memory", 12), ("folder", 1)],
            ..PurgePreview::default()
        };
        let end = text(Locale::En, Key::TrashConfirmBody);
        assert_eq!(
            confirm_body(Locale::En, &goes, false),
            format!("1 import with 41 topics, 12 memories. {end}")
        );
    }

    #[test]
    fn the_confirmation_counts_what_goes_on_its_own_line() {
        let end = text(Locale::En, Key::TrashConfirmBody);
        let mut goes = PurgePreview {
            chosen: vec![t(1), t(2)],
            ..PurgePreview::default()
        };
        assert_eq!(confirm_body(Locale::En, &goes, false), end);
        assert_eq!(
            confirm_body(Locale::En, &goes, true),
            format!("2 items. {end}")
        );
        (goes.projects, goes.topics, goes.notes) = (1, 31, 12);
        goes.separate = 3;
        assert_eq!(
            confirm_body(Locale::En, &goes, true),
            format!(
                "2 items. 1 project with 31 topics, 12 notes.\n\
                 This includes 3 records deleted separately.\n{end}"
            )
        );
    }

    /// A container of live records can be restored, not deleted, and says
    /// why; the dialog's lines leave it out.
    #[gpui::test]
    fn a_container_of_live_records_is_restored_not_deleted(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = temp_db();
        let mut h = held(cx, &db, (1180., 840.));
        let (epic, free) = (h.epic, h.free);
        let bodies = Rc::new(RefCell::new(Vec::new()));
        let seen = bodies.clone();
        let page = h.drawn.page.clone();
        h.drawn.cx.update(|_, cx| {
            cx.subscribe(&page, move |_, event: &PageEvent, _| {
                if let PageEvent::Confirm(c) = event {
                    seen.borrow_mut().push(c.clone());
                }
            })
            .detach();
        });
        h.select(&[epic]);
        page.update(h.drawn.cx, |page, cx| page.confirm_purge(false, cx));
        h.drawn.cx.run_until_parked();
        let end = text(Locale::En, Key::TrashConfirmBody);
        let asked: Confirm = bodies.borrow_mut().pop().unwrap();
        assert_eq!(asked.title, "Delete 1 item permanently?");
        let separate = "This includes 1 record deleted separately.";
        assert_eq!(asked.body, format!("{separate}\n{end}"));
        page.update(h.drawn.cx, |page, _| {
            for i in &mut page.items {
                if i.record == epic {
                    i.leaves = Leaves::HoldsLive;
                }
            }
        });
        h.select(&[epic]);
        let (_, _, can, reason) = h.look();
        assert!(can.restore && !can.delete);
        assert_eq!(reason, Some(text(Locale::En, Key::TrashKeptLiveTip)));
        page.update(h.drawn.cx, |page, cx| page.confirm_purge(false, cx));
        h.drawn.cx.run_until_parked();
        assert!(bodies.borrow().is_empty(), "nothing is asked");
        h.select(&[epic, free]);
        assert!(h.look().2.delete, "the other one goes");
        // Confirming takes what was asked, and only that.
        h.drawn
            .cx
            .update(|window, cx| (asked.on_confirm.0)(0, window, cx));
        h.drawn.cx.run_until_parked();
        assert_eq!(h.look().0, [free]);
    }

    #[test]
    fn items_group_by_day_newest_first() {
        let day = acta_core::time::MS_PER_DAY;
        let base = 1_763_600_000_000;
        let items = vec![
            item(1, base),
            item(2, base + 3 * day),
            item(3, base + 60_000),
        ];
        let groups = by_day(&items);
        assert_eq!(groups.len(), 2);
        assert_eq!(groups[0].1[0].record, Record::Topic(TopicId(2)));
        assert_eq!(groups[1].1.len(), 2);
    }

    #[test]
    fn days_left_round_up_and_stop_at_zero() {
        let day = acta_core::time::MS_PER_DAY;
        let on = 30 * day;
        assert_eq!(days_left(on, 0), 30);
        assert_eq!(days_left(on, 2 * day + 1), 28);
        assert_eq!(days_left(on, 40 * day), 0);
    }

    fn rows() -> Vec<TrashRow> {
        (1..=5).map(t).collect()
    }

    fn t(i: i64) -> TrashRow {
        Record::Topic(TopicId(i)).into()
    }

    #[test]
    fn a_click_selects_one_and_mod_click_adds_or_removes() {
        let mut s = Selection::default();
        s.click(t(2));
        assert_eq!(s.selected, [t(2)]);
        s.toggle(t(4));
        assert_eq!(s.selected, [t(2), t(4)]);
        s.toggle(t(2));
        assert_eq!(s.selected, [t(4)]);
        s.click(t(1));
        assert_eq!(s.selected, [t(1)]);
    }

    #[test]
    fn shift_click_selects_the_range_from_the_last_clicked_row() {
        let rows = rows();
        let mut s = Selection::default();
        s.click(t(2));
        s.extend_to(&rows, t(4));
        assert_eq!(s.selected, [t(2), t(3), t(4)]);
        // The anchor stays: a second Shift+click re-ranges from it.
        s.extend_to(&rows, t(1));
        assert_eq!(s.selected, [t(1), t(2)]);
    }

    #[test]
    fn keys_move_the_cursor_toggle_extend_select_all_and_clear() {
        let rows = rows();
        let mut s = Selection::default();
        s.step(&rows, true, false);
        assert_eq!(s.cursor, Some(t(1)));
        assert!(s.selected.is_empty(), "moving selects nothing");
        s.step(&rows, true, false);
        s.toggle(s.cursor.unwrap());
        assert_eq!(s.selected, [t(2)]);
        s.step(&rows, true, true);
        s.step(&rows, true, true);
        assert_eq!(s.selected, [t(2), t(3), t(4)]);
        s.step(&rows, false, false);
        assert_eq!(s.cursor, Some(t(3)));
        // The cursor stops at the ends.
        for _ in 0..10 {
            s.step(&rows, true, false);
        }
        assert_eq!(s.cursor, Some(t(5)));
        s.all(&rows);
        assert_eq!(s.selected.len(), 5);
        s.clear();
        assert!(s.selected.is_empty());
    }

    #[test]
    fn a_reload_forgets_rows_no_longer_listed() {
        let mut s = Selection::default();
        s.click(t(3));
        s.toggle(t(4));
        s.retain(&[t(1), t(4)]);
        assert_eq!(s.selected, [t(4)]);
        assert_eq!(s.cursor, Some(t(4)));
        s.retain(&[t(1)]);
        assert!(s.selected.is_empty());
        assert_eq!(s.cursor, None);
    }

    #[test]
    fn the_confirmation_names_the_count() {
        assert_eq!(
            confirm_title(Locale::En, 3, false),
            "Delete 3 items permanently?"
        );
        assert_eq!(
            confirm_title(Locale::En, 1, false),
            "Delete 1 item permanently?"
        );
        assert_eq!(confirm_title(Locale::En, 9, true), "Empty the trash?");
        assert_eq!(
            confirm_title(Locale::Fr, 2, false),
            "Supprimer définitivement 2 éléments\u{202f}?"
        );
        assert_eq!(content_text(Locale::En, 31, 12), "31 topics, 12 notes");
    }
}
