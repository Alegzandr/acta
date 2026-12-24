//! The command palette, Acta's search everywhere (docs/design/components.md
//! 5; screens.md 8.3): 640 wide, 96 below the window top, no scrim. Topics,
//! knowledge, commands and projects in a fixed group order; `Tab` narrows
//! to the selected row's group; `Enter` runs; with nothing found, `Enter`
//! creates a topic with the typed title.

use crate::zoom::px;
use std::sync::Arc;

use acta_core::model::{KbKind, PageReq, ProjectTree, Record, Status, TopicId};
use acta_core::repo::fs;
use acta_core::store::SearchQuery;
use acta_ui::component::input::{
    Escape, IndentInline, Input, InputEvent, InputState, MoveDown, MoveUp,
};
use gpui::prelude::FluentBuilder as _;
use gpui::{
    AnyElement, AppContext, Context, Entity, EventEmitter, InteractiveElement, IntoElement,
    ParentElement, Render, StatefulInteractiveElement, Styled, Subscription, Task, Window, div,
};

use crate::commands::{self, Command};
use crate::db::Db;
use crate::i18n::{Arg, Key, KeyName, Locale, text, tr};
use crate::icons::{Icon, icon};
use crate::kb_model;
use crate::palette_model::{self, Found, Group, Item, Target};
use crate::settings;
use crate::theme::{RADIUS_SM, RADIUS_XL, Tokens};
use crate::type_scale;
use crate::ui;

/// docs/design/components.md 5: up to 10 rows.
const ROWS: usize = 10;

/// What Enter makes when nothing matches.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CreateKind {
    Topic,
    Epic,
    /// "New contact": the typed text is the name.
    Contact,
}

pub enum PaletteEvent {
    /// Open or run the target; `true`: in a new tab (`Mod+Enter`).
    Run(Target, bool),
    Create(CreateKind, String),
    /// A picker's row was chosen, by its index in the choices given.
    Picked(usize),
    Dismiss,
}

/// What leads a picker's row.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Lead {
    Icon(Icon),
    Status(Status),
}

/// A row of a picker: the palette narrowed to a list a page gives it (a
/// destination for a note, a heading, an owner), with the same matching,
/// keys and look as any palette row.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Choice {
    pub title: String,
    pub detail: String,
    pub lead: Lead,
    /// At the right of the row: "Current", "Used outside".
    pub trailing: String,
    /// `Enter` on the row does not pick it: this shows under the list
    /// instead (a contact moved down where it is named outside).
    pub refusal: Option<String>,
}

/// What a picker does with the row chosen, by its index. Compared by
/// identity, so page events that carry one stay comparable.
#[derive(Clone)]
pub struct OnPick(pub std::rc::Rc<PickFn>);

type PickFn = dyn Fn(usize, &mut Window, &mut gpui::App);

impl OnPick {
    pub fn new(f: impl Fn(usize, &mut Window, &mut gpui::App) + 'static) -> Self {
        Self(std::rc::Rc::new(f))
    }
}

impl std::fmt::Debug for OnPick {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("OnPick")
    }
}

impl PartialEq for OnPick {
    fn eq(&self, other: &Self) -> bool {
        std::rc::Rc::ptr_eq(&self.0, &other.0)
    }
}

/// What a page asks of the palette as a picker: the chip and placeholder
/// (`label`) and the rows.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Picker {
    pub label: String,
    pub choices: Vec<Choice>,
}

/// The files a palette searches (components-repo.md 5.R.11).
enum Files {
    /// Being read; whether that has lasted long enough to say so.
    Reading(bool),
    Ready(Arc<fs::Search>),
}

pub struct Palette {
    input: Entity<InputState>,
    scope: Option<Group>,
    /// Asked for by "New epic...": the typed text is the epic's title.
    create: Option<CreateKind>,
    /// A picker: only its rows, and `Enter` picks.
    picker: Option<Picker>,
    /// "Go to file...": the files of a folder, ranked as the Files view's
    /// filter ranks them, once they are read.
    files: Option<Files>,
    /// A picker row refused: why, under the list.
    refused: Option<String>,
    projects: Vec<ProjectTree>,
    recent: Vec<TopicId>,
    context: commands::Context,
    /// Each command's shortcut where it will run, read from the keymap
    /// when the palette opened (menus.md 4.10.3).
    hints: std::collections::HashMap<commands::Command, Vec<String>>,
    db: Db,
    items: Vec<Item>,
    knowledge: Vec<Item>,
    /// The last content search failed.
    search_failed: bool,
    /// The query the items were computed for.
    query_text: String,
    selected: usize,
    _search: Task<()>,
    _subs: Vec<Subscription>,
}

impl EventEmitter<PaletteEvent> for Palette {}

pub struct Setup {
    pub scope: Option<Group>,
    pub create: Option<CreateKind>,
    pub picker: Option<Picker>,
    pub projects: Vec<ProjectTree>,
    pub recent: Vec<TopicId>,
    pub context: commands::Context,
    pub hints: std::collections::HashMap<commands::Command, Vec<String>>,
    pub db: Db,
}

impl Palette {
    pub fn new(setup: Setup, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let locale = settings::locale(cx);
        let placeholder = match (&setup.picker, setup.create) {
            // The scope chip already names the picker (QA 2026-11-22:
            // "File..." twice side by side).
            (Some(_), _) => text(locale, Key::CommonSearch),
            (None, Some(CreateKind::Epic)) => Command::NewEpic.label(locale),
            (None, Some(CreateKind::Topic)) => text(locale, Key::TopicNew),
            (None, Some(CreateKind::Contact)) => text(locale, Key::ContactNamePlaceholder),
            (None, None) => text(locale, Key::CommonSearch),
        };
        let input = cx.new(|cx| InputState::new(window, cx).placeholder(placeholder));
        input.update(cx, |state, cx| state.focus(window, cx));
        let subs = vec![cx.subscribe_in(
            &input,
            window,
            |palette, _, event: &InputEvent, _, cx| match event {
                InputEvent::Change => palette.refresh(cx),
                InputEvent::PressEnter { secondary, .. } => palette.run(*secondary, cx),
                _ => {}
            },
        )];
        let mut palette = Self {
            input,
            scope: if setup.picker.is_some() {
                Some(Group::Choices)
            } else {
                setup.scope
            },
            create: setup.create,
            picker: setup.picker,
            files: None,
            refused: None,
            projects: setup.projects,
            recent: setup.recent,
            context: setup.context,
            hints: setup.hints,
            db: setup.db,
            items: Vec::new(),
            knowledge: Vec::new(),
            search_failed: false,
            query_text: String::new(),
            selected: 0,
            _search: Task::ready(()),
            _subs: subs,
        };
        palette.refresh(cx);
        palette
    }

    /// The picker searches files, not given yet.
    pub fn wait_for_files(&mut self, cx: &mut Context<Self>) {
        self.files = Some(Files::Reading(false));
        cx.spawn(async move |palette, cx| {
            cx.background_executor()
                .timer(std::time::Duration::from_millis(400))
                .await;
            let _ = palette.update(cx, |palette, cx| {
                if let Some(Files::Reading(shown)) = &mut palette.files {
                    *shown = true;
                    cx.notify();
                }
            });
        })
        .detach();
    }

    /// The files read: a row picked is its index among them.
    pub fn set_files(&mut self, search: Arc<fs::Search>, cx: &mut Context<Self>) {
        self.files = Some(Files::Ready(search));
        self.refresh(cx);
    }

    /// Debug builds: `text` typed into the input, for captures.
    #[cfg(debug_assertions)]
    pub fn dev_type(&mut self, text: &str, window: &mut Window, cx: &mut Context<Self>) {
        self.input
            .update(cx, |state, cx| state.set_value(text.to_owned(), window, cx));
        self.refresh(cx);
    }

    #[cfg(debug_assertions)]
    /// Debug builds' captures: `text` typed, then `Enter`.
    pub fn dev_enter(&mut self, text: &str, window: &mut Window, cx: &mut Context<Self>) {
        self.dev_type(text, window, cx);
        self.run(false, cx);
    }

    fn query(&self, cx: &Context<Self>) -> String {
        self.input.read(cx).value().trim().to_owned()
    }

    /// Recompute the in-memory groups now, and start the knowledge search.
    fn refresh(&mut self, cx: &mut Context<Self>) {
        let locale = settings::locale(cx);
        let query = self.query(cx);
        self.items = self.local_items(&query, locale);
        self.query_text = query.clone();
        self.selected = 0;
        if self.create.is_none()
            && self.picker.is_none()
            && !query.is_empty()
            && self
                .scope
                .is_none_or(|s| s == Group::Knowledge || s == Group::Content)
        {
            let task = search(&self.db, query, cx);
            self._search = cx.spawn(async move |palette, cx| {
                let hits = task.await;
                let _ = palette.update(cx, |palette, cx| {
                    // A failed search says so (components.md 5, Page
                    // states), never "Nothing matches".
                    palette.search_failed = hits.is_err();
                    if let Err(err) = &hits {
                        crate::log::line(&format!(
                            "palette: search failed: {}",
                            crate::workspace::err_kind(err)
                        ));
                    }
                    palette.knowledge = hits.unwrap_or_default();
                    cx.notify();
                });
            });
        } else {
            self.knowledge.clear();
            self.search_failed = false;
        }
        cx.notify();
    }

    fn local_items(&self, query: &str, locale: Locale) -> Vec<Item> {
        if self.create.is_some() {
            return Vec::new();
        }
        if let Some(files) = &self.files {
            return match files {
                Files::Reading(_) => Vec::new(),
                Files::Ready(search) => palette_model::files(&search.files, query, ROWS),
            };
        }
        if let Some(picker) = &self.picker {
            let rows: Vec<(String, String)> = picker
                .choices
                .iter()
                .map(|c| (c.title.clone(), c.detail.clone()))
                .collect();
            return palette_model::choices(&rows, query);
        }
        let mut items = Vec::new();
        for tree in &self.projects {
            let project = &tree.project;
            if let Some((score, matched)) = palette_model::fuzzy(query, &project.title) {
                items.push(Item {
                    group: Group::Projects,
                    target: Target::Project(project.id),
                    title: project.title.clone(),
                    detail: String::new(),
                    matched,
                    score,
                });
            }
            // Epics are found by name like topics (QA 2026-11-22): typing
            // an epic's name opens it instead of creating a topic.
            if !query.is_empty() {
                for (epic, _) in &tree.epics {
                    if let Some((score, matched)) = palette_model::fuzzy(query, &epic.title) {
                        items.push(Item {
                            group: Group::Epics,
                            target: Target::Epic(epic.id),
                            title: epic.title.clone(),
                            detail: project.title.clone(),
                            matched,
                            score,
                        });
                    }
                }
            }
            let loose = tree.loose_topics.iter().map(|t| (t, project.title.clone()));
            let in_epics = tree.epics.iter().flat_map(|(e, topics)| {
                topics
                    .iter()
                    .map(move |t| (t, format!("{} / {}", project.title, e.title)))
            });
            for (topic, path) in loose.chain(in_epics) {
                if query.is_empty() {
                    let rank = self.recent.iter().position(|id| *id == topic.id);
                    if let Some((group, score)) =
                        palette_model::idle_topic(rank, self.scope, topic.updated_at)
                    {
                        items.push(Item {
                            group,
                            target: Target::Topic(topic.id, topic.status),
                            title: topic.title.clone(),
                            detail: path,
                            matched: vec![],
                            score,
                        });
                    }
                    continue;
                }
                if let Some((score, matched)) = palette_model::fuzzy(query, &topic.title) {
                    items.push(Item {
                        group: Group::Topics,
                        target: Target::Topic(topic.id, topic.status),
                        title: topic.title.clone(),
                        detail: path,
                        matched,
                        // Recency breaks ties: newer writes first.
                        score: score * 1_000_000 + (topic.updated_at / 1000) % 1_000_000,
                    });
                }
            }
        }
        for command in Command::available(self.context) {
            let label = command.palette_label(&self.context, locale);
            if let Some((score, matched)) = palette_model::fuzzy(query, &label) {
                items.push(Item {
                    group: Group::Commands,
                    target: Target::Command(command),
                    title: label,
                    detail: String::new(),
                    matched,
                    score,
                });
            }
        }
        items
    }

    fn shown(&self) -> Vec<Item> {
        let mut all = self.items.clone();
        // A record the title groups show is not repeated under "In content".
        all.extend(
            self.knowledge
                .iter()
                .filter(|k| match &k.target {
                    Target::Found(route, _) => !self
                        .items
                        .iter()
                        .any(|i| palette_model::Found::same_as(*route, &i.target)),
                    _ => true,
                })
                .cloned(),
        );
        let limit = if self.scope.is_some() { ROWS } else { 5 };
        let query = self.query_text.clone();
        let mut out = palette_model::arrange(all, self.scope, limit, &query);
        out.truncate(ROWS);
        out
    }

    fn run(&mut self, new_tab: bool, cx: &mut Context<Self>) {
        let query = self.query(cx);
        if let Some(kind) = self.create {
            if !query.is_empty() {
                cx.emit(PaletteEvent::Create(kind, query));
            }
            return;
        }
        let shown = self.shown();
        if let Some(picker) = &self.picker {
            if let Some(Target::Choice(i)) = shown.get(self.selected).map(|i| &i.target) {
                match picker.choices.get(*i).and_then(|c| c.refusal.clone()) {
                    Some(why) => {
                        self.refused = Some(why);
                        cx.notify();
                    }
                    None => cx.emit(PaletteEvent::Picked(*i)),
                }
            }
            return;
        }
        match shown.get(self.selected) {
            Some(item) => cx.emit(PaletteEvent::Run(item.target.clone(), new_tab)),
            None if !query.is_empty() => cx.emit(PaletteEvent::Create(CreateKind::Topic, query)),
            None => {}
        }
    }

    fn step(&mut self, down: bool, cx: &mut Context<Self>) {
        let len = self.shown().len();
        self.selected = palette_model::step(self.selected, len, down);
        self.refused = None;
        cx.notify();
    }

    /// `Tab` narrows to the selected row's group.
    fn narrow(&mut self, cx: &mut Context<Self>) {
        if let Some(item) = self.shown().get(self.selected) {
            self.scope = Some(match item.group {
                Group::Recent => Group::Topics,
                other => other,
            });
            self.refresh(cx);
        }
    }

    fn row(&self, item: &Item, index: usize, t: &Tokens, cx: &mut Context<Self>) -> AnyElement {
        let selected = index == self.selected;
        let leading: AnyElement = match &item.target {
            Target::Topic(_, status) => ui::status_glyph(*status, 16., t).into_any_element(),
            Target::Project(_) => icon(Icon::Folder, 16., t.text_secondary).into_any_element(),
            Target::Epic(_) => icon(Icon::Layers, 16., t.text_secondary).into_any_element(),
            Target::Kb(_, KbKind::Memory) => {
                icon(Icon::Pin, 16., t.text_secondary).into_any_element()
            }
            Target::Kb(..) => icon(Icon::FileText, 16., t.text_secondary).into_any_element(),
            Target::Found(_, Found::Topic(status)) => {
                ui::status_glyph(*status, 16., t).into_any_element()
            }
            Target::Found(_, found) => icon(
                match found {
                    Found::Entry => Icon::MessageSquare,
                    Found::Note => Icon::StickyNote,
                    Found::Project => Icon::Folder,
                    Found::Epic => Icon::Layers,
                    Found::Question => Icon::CircleQuestionMark,
                    Found::Contact => Icon::User,
                    Found::Transcript => Icon::FileText,
                    Found::File | Found::Topic(_) => Icon::Paperclip,
                },
                16.,
                t.text_secondary,
            )
            .into_any_element(),
            // No glyph for commands: chevron-right is Claude Code's author
            // mark, and commands have no kind to show; the slot keeps the
            // titles aligned.
            Target::Command(_) => div().size(px(16.)).flex_shrink_0().into_any_element(),
            Target::Choice(_) if self.files.is_some() => {
                icon(Icon::File, 16., t.text_secondary).into_any_element()
            }
            Target::Choice(i) => match self.picker.as_ref().and_then(|p| p.choices.get(*i)) {
                Some(Choice {
                    lead: Lead::Icon(glyph),
                    ..
                }) => icon(*glyph, 16., t.text_secondary).into_any_element(),
                Some(Choice {
                    lead: Lead::Status(status),
                    ..
                }) => ui::status_glyph(*status, 16., t).into_any_element(),
                _ => div().size(px(16.)).flex_shrink_0().into_any_element(),
            },
        };
        // One text run per matched stretch, so the title truncates with an
        // ellipsis like any other text (components.md 5, Command palette):
        // matched characters in text.primary at 600 on a text.secondary
        // title.
        let rest = if item.matched.is_empty() {
            t.text_primary
        } else {
            t.text_secondary
        };
        let strong = gpui::HighlightStyle {
            color: Some(t.text_primary),
            font_weight: Some(gpui::FontWeight::SEMIBOLD),
            ..Default::default()
        };
        let highlights: Vec<(std::ops::Range<usize>, gpui::HighlightStyle)> = item
            .title
            .char_indices()
            .enumerate()
            .filter(|(i, _)| item.matched.contains(i))
            .map(|(_, (at, c))| (at..at + c.len_utf8(), strong))
            .collect();
        let title = type_scale::UI
            .el()
            .flex_shrink(1.)
            .min_w_0()
            .truncate()
            .text_color(rest)
            .child(gpui::StyledText::new(item.title.clone()).with_highlights(highlights));
        let shortcut: Vec<&str> = match &item.target {
            Target::Command(command) => self
                .hints
                .get(command)
                .map(|keys| keys.iter().map(String::as_str).collect())
                .unwrap_or_default(),
            _ => vec![],
        };
        let trailing = match &item.target {
            Target::Choice(i) => self
                .picker
                .as_ref()
                .and_then(|p| p.choices.get(*i))
                .filter(|c| !c.trailing.is_empty())
                .map(|c| {
                    type_scale::SMALL
                        .el()
                        .flex_shrink_0()
                        .text_color(if c.refusal.is_some() || selected {
                            t.text_secondary
                        } else {
                            t.text_tertiary
                        })
                        .child(c.trailing.clone())
                }),
            _ => None,
        };
        let hover = t.fill_hover;
        div()
            .id(("palette-row", index))
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .h(px(32.))
            .px(px(12.))
            .rounded(px(RADIUS_SM))
            .when(selected, |this| this.bg(t.fill_selected))
            .when(!selected, |this| this.hover(move |s| s.bg(hover)))
            .on_click(
                cx.listener(move |palette, event: &gpui::ClickEvent, _, cx| {
                    palette.selected = index;
                    let new_tab = event.modifiers().secondary(cx);
                    palette.run(new_tab, cx);
                }),
            )
            .child(leading)
            .child(title)
            .child(
                type_scale::SMALL
                    .el()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    // On the selected overlay row tertiary is too faint
                    // (2.2): the path goes up to text.secondary.
                    .text_color(if selected {
                        t.text_secondary
                    } else {
                        t.text_tertiary
                    })
                    .child(item.detail.clone()),
            )
            .when(!shortcut.is_empty(), |this| {
                this.child(ui::kbd_on(&shortcut, selected, t))
            })
            .children(trailing)
            .into_any_element()
    }
}

impl Palette {
    fn group_label(&self, locale: Locale, group: Group) -> String {
        text(
            locale,
            match group {
                Group::Recent => Key::PaletteRecent,
                Group::Topics => Key::PaletteTopics,
                Group::Epics => Key::PaletteEpics,
                Group::Knowledge => Key::SectionKnowledge,
                Group::Content => Key::PaletteContent,
                Group::Commands => Key::PaletteCommands,
                Group::Projects => Key::PaletteProjects,
                Group::Choices => {
                    return self
                        .picker
                        .as_ref()
                        .map(|p| p.label.clone())
                        .unwrap_or_default();
                }
            },
        )
    }
}

impl Render for Palette {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let t = cx.global::<Tokens>().clone();
        let locale = settings::locale(cx);
        let macos = cfg!(target_os = "macos");
        let width = (window.viewport_size().width - px(48.)).min(px(640.));
        let shown = self.shown();
        let query = self.query(cx);
        let mut results = div().flex().flex_col().p(px(4.));
        let mut last: Option<Group> = None;
        for (i, item) in shown.iter().enumerate() {
            if last != Some(item.group) {
                last = Some(item.group);
                results = results.child(
                    type_scale::LABEL
                        .el()
                        .h(px(28.))
                        .px(px(12.))
                        .flex()
                        .items_center()
                        .text_color(t.text_tertiary)
                        .child(self.group_label(locale, item.group)),
                );
            }
            results = results.child(self.row(item, i, &t, cx));
        }
        if self.search_failed && !query.is_empty() && self.picker.is_none() {
            results = results.child(
                type_scale::UI
                    .el()
                    .px(px(12.))
                    .py(px(8.))
                    .text_color(t.text_secondary)
                    .child(text(locale, Key::PaletteSearchFailed)),
            );
        } else if let Some(Files::Reading(said)) = &self.files {
            if *said {
                results = results.child(
                    type_scale::UI
                        .el()
                        .px(px(12.))
                        .py(px(8.))
                        .text_color(t.text_tertiary)
                        .child(text(locale, Key::FilesLoading)),
                );
            }
        } else if shown.is_empty() && !query.is_empty() && self.picker.is_some() {
            results = results.child(
                type_scale::UI
                    .el()
                    .px(px(12.))
                    .py(px(8.))
                    .text_color(t.text_secondary)
                    .child(tr(
                        locale,
                        Key::PaletteNoChoice,
                        &[("query", Arg::Text(&query))],
                    )),
            );
        } else if shown.is_empty() && !query.is_empty() && self.create.is_none() {
            let keys = KeyName::Enter.label(locale, macos);
            results = results.child(
                type_scale::UI
                    .el()
                    .px(px(12.))
                    .py(px(8.))
                    .text_color(t.text_secondary)
                    .child(tr(
                        locale,
                        Key::PaletteNone,
                        &[("query", Arg::Text(&query)), ("keys", Arg::Text(keys))],
                    )),
            );
        }
        if let Some(Files::Ready(search)) = &self.files
            && search.capped
            && !query.is_empty()
        {
            results = results.child(
                type_scale::SMALL
                    .el()
                    .px(px(12.))
                    .py(px(4.))
                    .text_color(t.text_tertiary)
                    .child(text(locale, Key::FilesSearchCapped)),
            );
        }
        let chip = self.scope.map(|scope| {
            type_scale::SMALL
                .el()
                .flex_shrink_0()
                .h(px(24.))
                .px(px(8.))
                .flex()
                .items_center()
                .rounded(px(RADIUS_SM))
                .bg(t.accent_subtle)
                .text_color(t.text_primary)
                .child(self.group_label(locale, scope))
        });
        let m = KeyName::Mod.label(locale, macos);
        let enter = KeyName::Enter.label(locale, macos);
        let esc = KeyName::Esc.label(locale, macos);
        let hint = |key: Key, keys: &[&str]| {
            div()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(4.))
                .child(ui::kbd(keys, &t))
                .child(
                    type_scale::SMALL.el().text_color(t.text_tertiary).child(
                        tr(locale, key, &[("keys", Arg::Text(""))])
                            .trim()
                            .to_owned(),
                    ),
                )
        };
        div()
            .id("palette")
            .key_context("Palette")
            .occlude()
            .w(width)
            .flex()
            .flex_col()
            .bg(t.bg_overlay)
            .border(px(1.))
            .border_color(t.border_default)
            .rounded(px(RADIUS_XL))
            .shadow(vec![t.shadow_overlay()])
            .capture_action(cx.listener(|palette, _: &MoveUp, _, cx| {
                palette.step(false, cx);
                cx.stop_propagation();
            }))
            .capture_action(cx.listener(|palette, _: &MoveDown, _, cx| {
                palette.step(true, cx);
                cx.stop_propagation();
            }))
            .capture_action(cx.listener(|palette, _: &IndentInline, _, cx| {
                palette.narrow(cx);
                cx.stop_propagation();
            }))
            .capture_action(cx.listener(|_, _: &Escape, _, cx| {
                cx.emit(PaletteEvent::Dismiss);
                cx.stop_propagation();
            }))
            .capture_key_down(cx.listener(|palette, event: &gpui::KeyDownEvent, _, cx| {
                // Backspace on an empty input removes the chip (8.3).
                if event.keystroke.key == "backspace"
                    && palette.picker.is_none()
                    && palette.scope.is_some()
                    && palette.query(cx).is_empty()
                {
                    palette.scope = None;
                    palette.refresh(cx);
                }
            }))
            .child(
                div()
                    .flex()
                    .flex_row()
                    .items_center()
                    .gap(px(8.))
                    .h(px(44.))
                    .px(px(12.))
                    .border_b(px(1.))
                    .border_color(t.border_default)
                    .child(icon(Icon::Search, 16., t.text_tertiary))
                    .children(chip)
                    .child(
                        type_scale::READING.el().flex_1().child(
                            Input::new(&self.input)
                                .appearance(false)
                                .px(px(0.))
                                .text_size(px(type_scale::READING.size()))
                                .line_height(px(type_scale::READING.line())),
                        ),
                    ),
            )
            .when(!shown.is_empty() || !query.is_empty(), |this| {
                this.child(results)
            })
            .children(self.refused.clone().map(|why| {
                type_scale::SMALL
                    .el()
                    .px(px(12.))
                    .py(px(8.))
                    .max_h(px(16. * 4. + 16.))
                    .overflow_hidden()
                    .border_t(px(1.))
                    .border_color(t.border_default)
                    .text_color(t.text_secondary)
                    .child(why)
            }))
            .child(
                div()
                    .flex()
                    .flex_row()
                    .items_center()
                    .gap(px(16.))
                    .h(px(28.))
                    .px(px(12.))
                    .border_t(px(1.))
                    .border_color(t.border_default)
                    // Naming a new topic or epic: Enter creates it, and
                    // there is nothing to open in a tab.
                    .map(|this| {
                        if self.picker.is_some() {
                            this.child(hint(Key::PaletteHintChoose, &[enter]))
                        } else if self.create.is_some() {
                            this.child(hint(Key::PaletteHintCreate, &[enter]))
                        } else {
                            this.child(hint(Key::PaletteHintOpen, &[enter]))
                                .child(hint(Key::PaletteHintTab, &[m, enter]))
                        }
                    })
                    .child(div().flex_1())
                    .child(hint(Key::PaletteHintClose, &[esc])),
            )
    }
}

/// The content search: titles and content of every kind (the user's report
/// of 2026-11-22): knowledge rows keep their group, the rest form "In
/// content", each with its excerpt in place of the path.
fn search(db: &Db, query: String, cx: &gpui::App) -> Task<acta_core::Result<Vec<Item>>> {
    db.load(cx, move |store| {
        let page = store.search(
            &SearchQuery {
                text: query,
                ..SearchQuery::default()
            },
            PageReq::first(20),
        )?;
        Ok(page
            .items
            .into_iter()
            .filter_map(|hit| found_item(store, hit))
            .collect())
    })
}

/// A search hit as a palette row: knowledge under Knowledge (its title
/// and excerpt), every other kind under "In content", opening where the
/// record lives. Titled records show the excerpt in place of the path;
/// entries and notes show the excerpt as their title and where they are
/// as the path.
fn found_item(store: &acta_core::Store, hit: acta_core::store::SearchHit) -> Option<Item> {
    use crate::route::Route;
    use acta_core::model::{AttachOwner, Owner};
    let excerpt = kb_model::excerpt_plain(&hit.snippet);
    let excerpt = excerpt.split_whitespace().collect::<Vec<_>>().join(" ");
    let topic_title = |t| store.topic(t).map(|x| x.title).unwrap_or_default();
    let item = |target, title: String, detail: String| Item {
        group: Group::Content,
        target,
        title,
        detail,
        matched: vec![],
        score: 0,
    };
    Some(match hit.record {
        Record::Kb(id) => Item {
            group: Group::Knowledge,
            target: Target::Kb(id, KbKind::Document),
            title: hit.title,
            detail: excerpt,
            matched: vec![],
            score: 0,
        },
        Record::Topic(t) => {
            let status = store.topic(t).ok()?.status;
            item(
                Target::Found(Route::Topic(t), Found::Topic(status)),
                hit.title,
                excerpt,
            )
        }
        Record::Epic(e) => item(
            Target::Found(Route::Epic(e), Found::Epic),
            hit.title,
            excerpt,
        ),
        Record::Project(p) => item(
            Target::Found(Route::Project(p), Found::Project),
            hit.title,
            excerpt,
        ),
        Record::Entry(_) => {
            let t = hit.topic?;
            item(
                Target::Found(Route::Topic(t), Found::Entry),
                excerpt,
                topic_title(t),
            )
        }
        Record::Note(n) => {
            let note = store.note(n).ok()?;
            let (route, place) = match note.filed_topic {
                Some(t) => (Route::Topic(t), topic_title(t)),
                None => (Route::Inbox(note.project), String::new()),
            };
            item(Target::Found(route, Found::Note), excerpt, place)
        }
        Record::Question(q) => {
            let owner = store.question(q).ok()?.owner;
            item(
                Target::Found(Route::Questions(owner), Found::Question),
                hit.title,
                excerpt,
            )
        }
        Record::Contact(c) => item(
            Target::Found(Route::Contact(c), Found::Contact),
            hit.title,
            excerpt,
        ),
        Record::Transcript(r) => item(
            Target::Found(Route::Transcript(r), Found::Transcript),
            hit.title,
            excerpt,
        ),
        Record::Attachment(a) => {
            let route = match store.attachment(a).ok()?.owner {
                AttachOwner::Topic(t) => Route::Topic(t),
                AttachOwner::Epic(e) => Route::Epic(e),
                AttachOwner::Entry(_) => Route::Topic(hit.topic?),
                AttachOwner::Note(n) => match store.note(n).ok()?.filed_topic {
                    Some(t) => Route::Topic(t),
                    None => Route::Inbox(hit.project),
                },
            };
            let _ = Owner::Project(hit.project);
            item(Target::Found(route, Found::File), hit.title, excerpt)
        }
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A failed content search is an error the palette says, not an
    /// empty result (components.md 5, Page states).
    #[gpui::test]
    async fn a_failed_search_is_an_error_not_nothing_found(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = crate::page_state::test_support::temp_db();
        db.lock()
            .create_project("Alexandre's garden", "", acta_core::model::Author::Human)
            .unwrap();
        db.fail_loads(true);
        let failed = cx.update(|cx| search(&db, "garden".into(), cx)).await;
        assert!(failed.is_err());
        db.fail_loads(false);
        let hits = cx.update(|cx| search(&db, "garden".into(), cx)).await;
        assert_eq!(hits.map(|h| h.len()).ok(), Some(1));
    }
}
