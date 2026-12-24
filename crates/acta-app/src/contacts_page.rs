//! The Contacts page (docs/design/components-contacts.md 5; screens.md
//! 8.28): the address book, grouped by level in tree order, with search,
//! "This project" / "All", inline creation, and on each row rename, move,
//! merge and delete. The actions shared with the contact page (moving,
//! merging, deleting, renaming) are here too.

use std::cell::RefCell;
use std::collections::HashSet;
use std::rc::Rc;

use crate::command_keys::place;
use crate::commands::{Command, ContactCommand};
use crate::zoom::px;
use acta_core::model::{Author, Contact, ContactId, ContactLevel, Record};
use acta_core::store::{ContactPatch, ContactSummary};
use acta_ui::component::input::{Input, InputEvent, InputState};
use gpui::prelude::FluentBuilder as _;
use gpui::{
    AnyElement, App, AppContext, Context, Entity, EventEmitter, FocusHandle, Focusable,
    InteractiveElement, IntoElement, KeyDownEvent, ListAlignment, ListState, ParentElement, Render,
    StatefulInteractiveElement, Styled, Subscription, Task, Window, div,
};

use crate::contact_page::ContactPage;
use crate::contacts_model::{self as cm, PageFilter};
use crate::i18n::{Arg, Key, Locale, number, text, tr};
use crate::icons::{Icon, icon};
use crate::menu::{Align, AnchorBounds};
use crate::page_state::{self, Body, PageLoad};
use crate::palette::{Choice, Lead, OnPick, Picker};
use crate::record_page::PageEvent;
use crate::route::Route;
use crate::settings;
use crate::theme::{RADIUS_SM, Tokens};
use crate::type_scale;
use crate::ui::fitted::{Column, FitState, Item, Region, Shape};
use crate::ui::page_grid::GridPage;
use crate::ui::{self, Variant};
use crate::workspace::{Undo, Workspace, contact_fields};

// ---- actions shared with the contact page ----

/// "Move to...": the palette lists the levels; a narrower one where the
/// contact is named outside reads "Used outside" and refuses with the
/// places (components-contacts.md 5, Moving a contact).
pub fn pick_level<P: EventEmitter<PageEvent>>(
    ws: &Entity<Workspace>,
    id: ContactId,
    cx: &mut Context<P>,
) {
    let task = ws.read(cx).db.run(cx, move |store| {
        Ok((store.contact(id)?, store.contact_uses(id)?))
    });
    let ws = ws.clone();
    cx.spawn(async move |page, cx| {
        let Ok((contact, uses)) = task.await else {
            return;
        };
        let _ = page.update(cx, |_, cx| {
            let locale = settings::locale(cx);
            let projects = ws.read(cx).projects.clone();
            let choices = cm::move_choices(locale, &contact, &uses, &projects);
            let rows = choices
                .iter()
                .map(|c| {
                    let name = cm::level_name(locale, c.level, &projects);
                    Choice {
                        title: c.title.clone(),
                        detail: String::new(),
                        lead: Lead::Icon(match c.level {
                            ContactLevel::All => Icon::Users,
                            ContactLevel::Project(_) => Icon::Folder,
                            ContactLevel::Epic(..) => Icon::Layers,
                        }),
                        trailing: if c.current {
                            text(locale, Key::ContactLevelCurrent)
                        } else if !c.outside.is_empty() {
                            text(locale, Key::ContactMoveBlocked)
                        } else {
                            String::new()
                        },
                        refusal: (!c.outside.is_empty())
                            .then(|| cm::refusal(locale, &name, &c.outside)),
                    }
                })
                .collect();
            let levels: Vec<ContactLevel> = choices.iter().map(|c| c.level).collect();
            let ws = ws.clone();
            let on_pick = OnPick::new(move |i, _, cx| {
                if let Some(level) = levels.get(i).copied() {
                    move_contact(&ws, id, level, cx);
                }
            });
            cx.emit(PageEvent::Pick(
                Picker {
                    label: text(locale, Key::CmdContactMove),
                    choices: rows,
                },
                on_pick,
            ));
        });
    })
    .detach();
}

/// Move a contact: one undo step, no toast (the page shows the level).
pub fn move_contact(ws: &Entity<Workspace>, id: ContactId, level: ContactLevel, cx: &mut App) {
    ws.update(cx, |ws, cx| {
        ws.undoable(cx, None, None, move |store| {
            let back = store.contact(id)?.level;
            store.move_contact(id, level, Author::Human)?;
            Ok((
                Undo::ContactLevel {
                    id,
                    back,
                    expect: level,
                },
                (),
            ))
        });
    });
}

/// "Merge into...": the palette lists the other contacts visible to or
/// from this one; `Enter` merges this one into the chosen one.
pub fn pick_merge<P: EventEmitter<PageEvent>>(
    ws: &Entity<Workspace>,
    id: ContactId,
    cx: &mut Context<P>,
) {
    let task = ws.read(cx).db.run(cx, move |store| {
        Ok((store.contact(id)?, store.contacts_all()?))
    });
    let ws = ws.clone();
    cx.spawn(async move |page, cx| {
        let Ok((contact, all)) = task.await else {
            return;
        };
        let _ = page.update(cx, |_, cx| {
            let locale = settings::locale(cx);
            let projects = ws.read(cx).projects.clone();
            let others: Vec<Contact> = all
                .into_iter()
                .map(|c| c.contact)
                .filter(|c| c.id != id && cm::overlaps(c.level, contact.level))
                .collect();
            open_merge_picker(&ws, id, others, locale, &projects, cx);
        });
    })
    .detach();
}

/// The merge picker over `others`.
pub fn open_merge_picker<P: EventEmitter<PageEvent>>(
    ws: &Entity<Workspace>,
    id: ContactId,
    others: Vec<Contact>,
    locale: Locale,
    projects: &[acta_core::model::ProjectTree],
    cx: &mut Context<P>,
) {
    let rows = others
        .iter()
        .map(|c| Choice {
            title: c.name.clone(),
            detail: [cm::details(c), cm::level_name(locale, c.level, projects)]
                .into_iter()
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
                .join(" \u{b7} "),
            lead: Lead::Icon(Icon::User),
            trailing: String::new(),
            refusal: None,
        })
        .collect();
    let targets: Vec<(ContactId, String)> = others.iter().map(|c| (c.id, c.name.clone())).collect();
    let ws = ws.clone();
    let on_pick = OnPick::new(move |i, _, cx| {
        if let Some((into, name)) = targets.get(i).cloned() {
            merge(&ws, id, into, &name, cx);
        }
    });
    cx.emit(PageEvent::Pick(
        Picker {
            label: text(locale, Key::CmdContactMerge),
            choices: rows,
        },
        on_pick,
    ));
}

/// Merge `from` into `into`: one step, with "Merged into Marie Dubois."
/// and Undo, since references moved on pages not on screen.
pub fn merge(ws: &Entity<Workspace>, from: ContactId, into: ContactId, name: &str, cx: &mut App) {
    let locale = settings::locale(cx);
    let message = tr(locale, Key::ContactMerged, &[("name", Arg::Text(name))]);
    ws.update(cx, |ws, cx| {
        ws.undoable(cx, None, Some(message), move |store| {
            let before = store.contact(into)?;
            let uses: Vec<Record> = store
                .contact_uses(from)?
                .into_iter()
                .map(|u| u.record)
                .collect();
            let trace = store.merge_contacts(from, into, Author::Human)?;
            Ok((
                Undo::Unmerge {
                    from,
                    before: Box::new(before),
                    after: Box::new(store.contact(into)?),
                    uses,
                    trace,
                },
                (),
            ))
        });
    });
}

/// Delete: to the trash with "Contact deleted." and Undo; references keep
/// naming it (components-contacts.md 5, Deleting).
pub fn delete(ws: &Entity<Workspace>, id: ContactId, cx: &mut App) {
    ws.update(cx, |ws, cx| ws.delete(Record::Contact(id), None, cx));
}

/// Rename or change a detail: one undo step.
pub fn patch(ws: &Entity<Workspace>, id: ContactId, patch: ContactPatch, cx: &mut App) {
    ws.update(cx, |ws, cx| {
        ws.undoable(cx, None, None, move |store| {
            let back = contact_fields(store, id)?;
            store.update_contact(id, patch, Author::Human)?;
            Ok((
                Undo::ContactFields {
                    id,
                    back,
                    expect: contact_fields(store, id)?,
                },
                (),
            ))
        });
    });
}

/// "New contact" with the name only, at `level`: one undo step.
pub fn create(ws: &Entity<Workspace>, name: String, level: ContactLevel, cx: &mut App) {
    ws.update(cx, |ws, cx| {
        ws.undoable(cx, None, None, move |store| {
            let id = store.create_contact(&name, level, Author::Human)?;
            Ok((Undo::Delete(Record::Contact(id)), ()))
        });
    });
}

// ---- the page ----

/// The items of a row's menu.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum RowAct {
    Open,
    Rename,
    Move,
    Merge,
    Delete,
}

const ITEMS: [RowAct; 5] = [
    RowAct::Open,
    RowAct::Rename,
    RowAct::Move,
    RowAct::Merge,
    RowAct::Delete,
];

pub struct ContactsPage {
    ws: Entity<Workspace>,
    /// The active project: "This project" lists what it sees.
    active: Option<acta_core::model::ProjectId>,
    search: Entity<InputState>,
    filter: PageFilter,
    all: Vec<ContactSummary>,
    unread: HashSet<ContactId>,
    load: PageLoad,
    /// The row being added (`New contact`), with its level, or renamed.
    new_row: Option<(ContactLevel, Entity<InputState>)>,
    rename: Option<(ContactId, Entity<InputState>)>,
    menu: Option<(ContactId, usize)>,
    menu_anchor: AnchorBounds,
    /// The menus that fade out.
    fades: crate::fade::Fades,
    row_focus: Vec<FocusHandle>,
    /// The contact of each row drawn, in order.
    row_ids: Vec<ContactId>,
    /// Fitted (layout.md 4.2.2): the list beside its reader.
    fit: Rc<RefCell<FitState>>,
    fitted: bool,
    /// The list's rows as last drawn, its lazy list (fitted), and what the
    /// rows were measured at and answer.
    rows: Vec<ListRow>,
    list: ListState,
    rows_key: (String, String),
    /// The row being added comes into view.
    reveal_new: bool,
    /// The contact the reader shows, and where its row was.
    selected: Option<ContactId>,
    selected_at: usize,
    reader: Option<Entity<ContactPage>>,
    _reader: Vec<Subscription>,
    /// The page has the keyboard for the next row to come back.
    take_focus: bool,
    /// Scroll and focus across launches (interaction.md 6.6).
    keep: Option<crate::page_keep::Keep>,
    focus: FocusHandle,
    seen_revision: u64,
    _load: Task<()>,
    _subs: Vec<Subscription>,
}

impl EventEmitter<PageEvent> for ContactsPage {}

/// The page's load: every contact, and the unread ones.
fn query(
    db: &crate::db::Db,
    cx: &App,
) -> Task<acta_core::Result<(Vec<ContactSummary>, Vec<ContactId>)>> {
    db.load(cx, |store| {
        Ok((store.contacts_all()?, store.unread_contacts()?))
    })
}

impl Focusable for ContactsPage {
    fn focus_handle(&self, cx: &App) -> FocusHandle {
        self.search.read(cx).focus_handle(cx)
    }
}

impl ContactsPage {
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
            let row = kept.focus.as_deref().and_then(crate::resume::row_of);
            if let Some(i) = row
                && Focusable::focus_handle(page, cx).contains_focused(window, cx)
                && let Some(h) = page.row_focus.get(i).cloned()
            {
                window.focus(&h, cx);
            }
        });
    }

    pub fn new(
        ws: Entity<Workspace>,
        active: Option<acta_core::model::ProjectId>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let locale = settings::locale(cx);
        let search = cx.new(|cx| {
            InputState::new(window, cx).placeholder(text(locale, Key::ContactPlaceholder))
        });
        // The search is focused when the page opens.
        search.update(cx, |s, cx| s.focus(window, cx));
        let subs = vec![
            cx.observe(&ws, |page, ws, cx| {
                let revision = ws.read(cx).revision;
                if revision != page.seen_revision {
                    page.seen_revision = revision;
                    page.reload(cx);
                }
            }),
            cx.subscribe_in(&search, window, |_, _, event: &InputEvent, _, cx| {
                if matches!(event, InputEvent::Change) {
                    cx.notify();
                }
            }),
        ];
        let mut page = Self {
            ws,
            active,
            search,
            filter: PageFilter::ThisProject,
            all: Vec::new(),
            unread: HashSet::new(),
            load: PageLoad::new(),
            new_row: None,
            rename: None,
            menu: None,
            menu_anchor: AnchorBounds::default(),
            fades: Default::default(),
            row_focus: Vec::new(),
            row_ids: Vec::new(),
            fit: Default::default(),
            fitted: false,
            rows: Vec::new(),
            list: ListState::new(0, ListAlignment::Top, px(600.)),
            rows_key: Default::default(),
            reveal_new: false,
            selected: None,
            selected_at: 0,
            reader: None,
            _reader: Vec::new(),
            take_focus: false,
            keep: Some(crate::page_keep::Keep::new("contacts".into(), cx)),
            focus: cx.focus_handle(),
            seen_revision: 0,
            _load: Task::ready(()),
            _subs: subs,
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
                if let Some((all, unread)) = page.load.answer("contacts", loaded) {
                    page.all = all;
                    // A contact shown here loses its dot next time.
                    let fresh: Vec<ContactId> = unread
                        .iter()
                        .copied()
                        .filter(|c| !page.unread.contains(c))
                        .collect();
                    page.unread.extend(unread);
                    if !fresh.is_empty() {
                        let task = page.ws.read(cx).db.run(cx, move |store| {
                            for c in fresh {
                                store.mark_seen(Record::Contact(c))?;
                            }
                            Ok(())
                        });
                        task.detach();
                    }
                }
                cx.notify();
            });
        });
    }

    fn retry(&mut self, cx: &mut Context<Self>) {
        self.load.retry(cx);
        self.reload(cx);
    }

    fn active_project(&self, cx: &App) -> Option<acta_core::model::ProjectId> {
        self.active
            .or_else(|| self.ws.read(cx).projects.first().map(|t| t.project.id))
    }

    /// "New contact": an editing row at the top of the target group.
    fn start_new(&mut self, level: ContactLevel, window: &mut Window, cx: &mut Context<Self>) {
        let locale = settings::locale(cx);
        let input = cx.new(|cx| {
            InputState::new(window, cx).placeholder(text(locale, Key::ContactNamePlaceholder))
        });
        input.update(cx, |s, cx| s.focus(window, cx));
        let sub = cx.subscribe_in(
            &input,
            window,
            move |page, input, event: &InputEvent, window, cx| {
                if let InputEvent::PressEnter { .. } = event {
                    let name = input.read(cx).value().trim().to_owned();
                    if !name.is_empty() {
                        let ws = page.ws.clone();
                        create(&ws, name.chars().take(cm::NAME_MAX).collect(), level, cx);
                    }
                    page.new_row = None;
                    window.focus(&page.focus, cx);
                    cx.notify();
                }
            },
        );
        self._subs.push(sub);
        self.new_row = Some((level, input));
        self.reveal_new = true;
        cx.notify();
    }

    fn start_rename(&mut self, id: ContactId, window: &mut Window, cx: &mut Context<Self>) {
        let Some(c) = self.all.iter().find(|c| c.contact.id == id) else {
            return;
        };
        let name = c.contact.name.clone();
        let input = cx.new(|cx| InputState::new(window, cx).default_value(name));
        input.update(cx, |s, cx| {
            s.focus(window, cx);
            s.select_all(window, cx);
        });
        let sub = cx.subscribe_in(
            &input,
            window,
            move |page, input, event: &InputEvent, window, cx| {
                if let InputEvent::PressEnter { .. } = event {
                    let name = input.read(cx).value().trim().to_owned();
                    if !name.is_empty() {
                        let ws = page.ws.clone();
                        patch(
                            &ws,
                            id,
                            ContactPatch {
                                name: Some(name),
                                ..ContactPatch::default()
                            },
                            cx,
                        );
                    }
                    page.rename = None;
                    window.focus(&page.focus, cx);
                    cx.notify();
                }
            },
        );
        self._subs.push(sub);
        self.rename = Some((id, input));
        cx.notify();
    }

    fn choose(&mut self, id: ContactId, item: RowAct, window: &mut Window, cx: &mut Context<Self>) {
        self.menu = None;
        let ws = self.ws.clone();
        match item {
            RowAct::Open => cx.emit(PageEvent::Open(Route::Contact(id))),
            RowAct::Rename => self.start_rename(id, window, cx),
            RowAct::Move => pick_level(&ws, id, cx),
            RowAct::Merge => pick_merge(&ws, id, cx),
            RowAct::Delete => delete(&ws, id, cx),
        }
        cx.notify();
    }

    /// The contact row with the keyboard.
    fn focused_row(&self, window: &Window) -> Option<ContactId> {
        let at = self.row_focus.iter().position(|h| h.is_focused(window))?;
        self.row_ids.get(at).copied()
    }

    /// What the registry's contact commands act on here: a row (`true`), or
    /// the contact in the reader (`false`).
    pub fn contact_target(&self, window: &Window, cx: &App) -> Option<bool> {
        if self.focused_row(window).is_some() {
            return Some(true);
        }
        let reader = self.reader.as_ref().filter(|_| self.fitted)?;
        reader.read(cx).has_keyboard(window, cx).then_some(false)
    }

    /// A command of the registry on [`Self::contact_target`].
    pub fn run(&mut self, command: ContactCommand, window: &mut Window, cx: &mut Context<Self>) {
        let Some(id) = self.focused_row(window) else {
            if let Some(reader) = self.reader.clone().filter(|_| self.fitted) {
                reader.update(cx, |page, cx| page.run(command, window, cx));
            }
            return;
        };
        let item = match command {
            ContactCommand::Rename => RowAct::Rename,
            ContactCommand::Move => RowAct::Move,
            ContactCommand::Merge => RowAct::Merge,
            ContactCommand::Delete => RowAct::Delete,
            // Fields of the contact's page: no row shows them.
            ContactCommand::JobTitle | ContactCommand::Company | ContactCommand::Address => return,
        };
        self.choose(id, item, window, cx);
    }

    fn on_row_key(
        &mut self,
        id: ContactId,
        index: usize,
        event: &KeyDownEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let k = &event.keystroke;
        if let Some((mid, hl)) = self.menu {
            match k.key.as_str() {
                "up" => self.menu = Some((mid, hl.saturating_sub(1))),
                "down" => self.menu = Some((mid, (hl + 1).min(ITEMS.len() - 1))),
                "enter" | "space" => self.choose(mid, ITEMS[hl], window, cx),
                "escape" => self.menu = None,
                _ => return,
            }
            cx.stop_propagation();
            cx.notify();
            return;
        }
        match k.key.as_str() {
            "enter" if !k.modifiers.modified() => cx.emit(PageEvent::Open(Route::Contact(id))),
            "f10" if k.modifiers.shift => self.menu = Some((id, 0)),
            "menu" => self.menu = Some((id, 0)),
            "up" | "down" if !k.modifiers.modified() => {
                let to = if k.key == "up" {
                    index.checked_sub(1)
                } else {
                    Some(index + 1)
                };
                match to.and_then(|i| self.row_ids.get(i)).copied() {
                    Some(id) => self.focus_contact(id, window, cx),
                    None if k.key == "up" => self.search.update(cx, |s, cx| s.focus(window, cx)),
                    None => {}
                }
            }
            _ => return,
        }
        cx.stop_propagation();
        cx.notify();
    }

    fn render_row(
        &self,
        c: &ContactSummary,
        index: usize,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let id = c.contact.id;
        if let Some((rid, input)) = &self.rename
            && *rid == id
        {
            return div()
                .h(px(32.))
                .flex()
                .items_center()
                .child(ui::boxed_input(input, t, cx).flex_1())
                .into_any_element();
        }
        let details = cm::details(&c.contact);
        let selected = self.fitted && self.selected == Some(id);
        // `text.tertiary` does not read on `fill.selected` (color.md 2.2).
        let quiet = if selected {
            t.text_secondary
        } else {
            t.text_tertiary
        };
        let (hover, pressed) = (t.fill_hover, t.fill_pressed);
        let mut row = ui::focusable(div().id(("contact-row", index)), t, false)
            .relative()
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
            .when(selected, |r| r.bg(t.fill_selected))
            // Fitted, a click shows the contact in the reader; `Enter`
            // opens its page.
            .on_click(
                cx.listener(move |page, event: &gpui::ClickEvent, window, cx| {
                    if page.fitted && !event.is_keyboard() {
                        page.focus_contact(id, window, cx);
                        cx.notify();
                    } else {
                        cx.emit(PageEvent::Open(Route::Contact(id)));
                    }
                }),
            )
            .on_mouse_down(
                gpui::MouseButton::Right,
                cx.listener(move |page, _, _, cx| {
                    page.menu = Some((id, 0));
                    cx.notify();
                }),
            )
            .when(self.menu.is_none() || self.fades.is_leaving(0), |row| {
                row.key_context(place::CONTACT_ROW)
            })
            .on_key_down(cx.listener(move |page, event: &KeyDownEvent, window, cx| {
                page.on_row_key(id, index, event, window, cx)
            }))
            .child(
                type_scale::UI
                    .el()
                    .flex_shrink_0()
                    .max_w(gpui::relative(0.6))
                    .truncate()
                    .text_color(t.text_primary)
                    .child(c.contact.name.clone()),
            )
            .child(
                type_scale::SMALL
                    .el()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .text_color(quiet)
                    .child(if details.is_empty() {
                        ui::empty_cell(t).text_color(quiet).into_any_element()
                    } else {
                        details.into_any_element()
                    }),
            )
            .when(c.open > 0, |this| {
                this.child(
                    type_scale::SMALL
                        .el()
                        .flex_shrink_0()
                        .font_features(type_scale::tabular())
                        .text_color(quiet)
                        .child(tr(
                            locale,
                            Key::ContactOpenCount,
                            &[("n", Arg::Count(c.open as u64))],
                        )),
                )
            })
            .when(self.unread.contains(&id), |this| {
                this.child(ui::unread_dot(t))
            })
            // Only the row whose menu is open measures (one anchor).
            .when(self.menu.is_some_and(|(m, _)| m == id), |this| {
                this.child(self.menu_anchor.measure_keyed(id.0 as u64))
            });
        if let Some(h) = self.row_focus.get(index) {
            row = row.track_focus(h);
        }
        let menu = self.menu.filter(|(m, _)| *m == id).map(|(_, hl)| {
            let mut panel = crate::menu::panel("contact-menu", t).on_mouse_down_out(cx.listener(
                |page, _, _, cx| {
                    page.menu = None;
                    cx.notify();
                },
            ));
            for (i, item) in ITEMS.iter().enumerate() {
                let (label, hint) = match item {
                    RowAct::Open => (text(locale, Key::CommonOpen), None),
                    RowAct::Rename => (
                        text(locale, Key::ContactRename),
                        Some(ContactCommand::Rename),
                    ),
                    RowAct::Move => (text(locale, Key::ContactMove), Some(ContactCommand::Move)),
                    RowAct::Merge => (text(locale, Key::ContactMerge), None),
                    RowAct::Delete => (
                        text(locale, Key::CommonDelete),
                        Some(ContactCommand::Delete),
                    ),
                };
                if *item == RowAct::Delete {
                    panel = panel.child(crate::menu::separator(t));
                }
                let item = *item;
                panel = panel.child(
                    crate::menu::item(
                        ("contact-item", i),
                        None,
                        label,
                        hint.and_then(|c| {
                            ui::row_hint(Command::Contact(c), place::CONTACT_ROW, t, cx)
                        }),
                        i == hl,
                        t,
                    )
                    .on_click(
                        cx.listener(move |page, _, window, cx| page.choose(id, item, window, cx)),
                    ),
                );
            }
            self.menu_anchor
                .below_keyed(id.0 as u64, panel, Align::End, 2)
                .unwrap_or_else(|| div().into_any_element())
        });
        div().child(row).children(menu).into_any_element()
    }
}

/// A row of the list, as drawn: lazily on a fitted page, all of them on a
/// stacked one.
#[derive(Clone, Debug, PartialEq)]
enum ListRow {
    /// A level's header, with how many contacts it lists.
    Group(ContactLevel, usize),
    /// The row being added.
    New,
    /// A contact and its place among the contacts drawn.
    Contact(usize, Box<ContactSummary>),
    /// "No contact matches ...", or a project with none, which offers
    /// every contact.
    None { text: String, show_all: bool },
}

impl ListRow {
    /// Whether both take the same place: the list need not be measured
    /// again.
    fn same_place(&self, other: &Self) -> bool {
        match (self, other) {
            (Self::Group(a, _), Self::Group(b, _)) => a == b,
            (Self::Contact(a, x), Self::Contact(b, y)) => a == b && x.contact.id == y.contact.id,
            (Self::New, Self::New) | (Self::None { .. }, Self::None { .. }) => true,
            _ => false,
        }
    }
}

impl ContactsPage {
    /// The level a new contact is added at from the toolbar.
    fn default_level(&self, cx: &App) -> ContactLevel {
        match self.filter {
            PageFilter::ThisProject => self
                .active_project(cx)
                .map_or(ContactLevel::All, ContactLevel::Project),
            PageFilter::All => ContactLevel::All,
        }
    }

    /// The list's rows under the search and the filter.
    fn list_rows(&self, locale: Locale, cx: &App) -> Vec<ListRow> {
        let projects = &self.ws.read(cx).projects;
        let active = self.active_project(cx);
        let query = self.search.read(cx).value().to_string();
        let mut groups = cm::page_groups(&self.all, projects, self.filter, active, &query);
        if groups.is_empty() && self.new_row.is_none() {
            let query = query.trim();
            let text = if query.is_empty() {
                let project = active
                    .map(|p| cm::project_title(projects, p))
                    .unwrap_or_default();
                tr(
                    locale,
                    Key::ContactsNoneHere,
                    &[("project", Arg::Text(&project))],
                )
            } else {
                tr(locale, Key::ContactsNoMatch, &[("query", Arg::Text(query))])
            };
            return vec![ListRow::None {
                text,
                show_all: query.is_empty() && self.filter == PageFilter::ThisProject,
            }];
        }
        let new_at = self.new_row.as_ref().map(|(level, _)| *level);
        let mut rows = Vec::new();
        // A new row whose group has no contact yet still shows its header.
        if let Some(level) = new_at
            && !groups.iter().any(|g| g.level == level)
        {
            rows.extend([ListRow::Group(level, 0), ListRow::New]);
        }
        let mut at = 0;
        for group in &mut groups {
            rows.push(ListRow::Group(group.level, group.contacts.len()));
            if new_at == Some(group.level) {
                rows.push(ListRow::New);
            }
            for contact in std::mem::take(&mut group.contacts) {
                rows.push(ListRow::Contact(at, Box::new(contact)));
                at += 1;
            }
        }
        rows
    }

    /// Take the rows of this frame: a focus handle each, the focus staying
    /// on its contact, and the lazy list measured again when they moved.
    fn set_rows(&mut self, rows: Vec<ListRow>, window: &mut Window, cx: &mut Context<Self>) {
        let ids: Vec<ContactId> = rows
            .iter()
            .filter_map(|r| match r {
                ListRow::Contact(_, c) => Some(c.contact.id),
                _ => None,
            })
            .collect();
        while self.row_focus.len() < ids.len() {
            self.row_focus.push(cx.focus_handle());
        }
        let focused = self.row_focus.iter().position(|h| h.is_focused(window));
        if let Some(to) = focused.and_then(|at| ui::row_after(&self.row_ids, &ids, at)) {
            window.focus(&self.row_focus[to], cx);
        }
        self.row_ids = ids;
        let measured = format!("{}|{:?}", crate::zoom::factor(), type_scale::text_size());
        let answers = format!("{}|{:?}", self.search.read(cx).value(), self.filter);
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
                    ListRow::Contact(at, _) => self.row_focus.get(*at).cloned(),
                    _ => None,
                }),
            );
            let _ = self.list.clone().with_uniform_item_height(px(32.));
            self.list.scroll_to(top);
        }
        if self.rows_key.1 != answers {
            self.list.scroll_to(gpui::ListOffset::default());
        }
        if std::mem::take(&mut self.reveal_new)
            && let Some(at) = rows.iter().position(|r| *r == ListRow::New)
        {
            ui::fitted::reveal_row(&self.list, at, at == 1);
        }
        self.rows_key = (measured, answers);
        self.rows = rows;
    }

    fn list_row(
        &self,
        row: usize,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        // Fitted, the first row starts 16 under the toolbar: the region's
        // 8 and 8 more.
        let top = px(if self.fitted && row == 0 { 8. } else { 16. });
        match self.rows.get(row) {
            None => div().into_any_element(),
            Some(ListRow::Group(level, count)) => div()
                .pt(top)
                .child(self.group_header(*level, *count, locale, t, cx))
                .into_any_element(),
            Some(ListRow::New) => div()
                .h(px(32.))
                .flex()
                .flex_row()
                .items_center()
                .gap(px(8.))
                .child(icon(Icon::User, 16., t.text_secondary))
                .children(
                    self.new_row
                        .as_ref()
                        .map(|(_, input)| ui::boxed_input(input, t, cx).flex_1()),
                )
                .into_any_element(),
            Some(ListRow::Contact(at, contact)) => self.render_row(contact, *at, locale, t, cx),
            Some(ListRow::None {
                text: empty,
                show_all,
            }) => div()
                .pt(top)
                .flex()
                .flex_row()
                .flex_wrap()
                .items_center()
                .gap(px(8.))
                .child(
                    type_scale::UI
                        .el()
                        .text_color(t.text_tertiary)
                        .child(empty.clone()),
                )
                .when(*show_all, |this| {
                    this.child(
                        ui::button(
                            "contacts-show-all",
                            text(locale, Key::ContactsFilterAll),
                            Variant::Ghost,
                            false,
                            t,
                        )
                        .on_click(cx.listener(|page, _, _, cx| {
                            page.filter = PageFilter::All;
                            cx.notify();
                        })),
                    )
                })
                .into_any_element(),
        }
    }

    /// A level's header: its name, a link to its page, "New contact here"
    /// on hover, and its count.
    fn group_header(
        &self,
        level: ContactLevel,
        count: usize,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let link = match level {
            ContactLevel::All => None,
            ContactLevel::Project(p) => Some(Route::Project(p)),
            ContactLevel::Epic(_, e) => Some(Route::Epic(e)),
        };
        let name = cm::level_name(locale, level, &self.ws.read(cx).projects);
        let group_id: gpui::SharedString = format!("contacts-group-{level}").into();
        let hover = t.fill_hover;
        div()
            .id(gpui::ElementId::Name(group_id.clone()))
            .group(group_id.clone())
            .h(px(28.))
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .child(
                div()
                    .id(gpui::ElementId::Name(format!("{group_id}-name").into()))
                    .min_w_0()
                    .truncate()
                    .px(px(4.))
                    .mx(px(-4.))
                    .rounded(px(RADIUS_SM))
                    .when(link.is_some(), |this| {
                        this.cursor_pointer().hover(move |s| s.bg(hover))
                    })
                    .when_some(link, |this, route| {
                        this.on_click(
                            cx.listener(move |_, _, _, cx| cx.emit(PageEvent::Open(route))),
                        )
                    })
                    .child(
                        type_scale::LABEL
                            .el()
                            .truncate()
                            .text_color(t.text_secondary)
                            .child(name),
                    ),
            )
            .child(
                div()
                    .invisible()
                    .group_hover(group_id.clone(), |s| s.visible())
                    .child(
                        ui::ghost_icon_button(
                            format!("{group_id}-plus"),
                            Icon::Plus,
                            24.,
                            false,
                            false,
                            true,
                            t,
                        )
                        .tooltip(ui::tip(text(locale, Key::ContactsNewHere)))
                        .on_click(
                            cx.listener(move |page, _, window, cx| {
                                page.start_new(level, window, cx)
                            }),
                        ),
                    ),
            )
            .child(div().flex_1())
            .child(
                type_scale::SMALL
                    .el()
                    .flex_none()
                    .text_color(t.text_tertiary)
                    .font_features(type_scale::tabular())
                    .child(number(locale, count as u64)),
            )
    }

    /// The search input, "This project" / "All" and "New contact".
    fn toolbar(
        &self,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> (gpui::Div, gpui::Div, gpui::Stateful<gpui::Div>) {
        let mut seg = ui::segmented(t);
        for (f, key) in [
            (PageFilter::ThisProject, Key::ContactsFilterProject),
            (PageFilter::All, Key::ContactsFilterAll),
        ] {
            seg = seg.child(
                ui::segment(
                    ("contacts-seg", f as usize),
                    text(locale, key),
                    self.filter == f,
                    t,
                )
                .on_click(cx.listener(move |page, _, _, cx| {
                    page.filter = f;
                    cx.notify();
                })),
            );
        }
        let search = div()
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
                self.search.read(cx).focus_handle(cx),
                RADIUS_SM,
                false,
                t,
            ))
            .child(
                Input::new(&self.search)
                    .appearance(false)
                    .px(px(0.))
                    .text_size(px(type_scale::UI.size())),
            );
        (search, seg, self.new_button(locale, t, cx))
    }

    fn new_button(
        &self,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> gpui::Stateful<gpui::Div> {
        let level = self.default_level(cx);
        ui::button(
            "contacts-new",
            text(locale, Key::ContactsNew),
            Variant::Secondary,
            false,
            t,
        )
        .on_click(cx.listener(move |page, _, window, cx| page.start_new(level, window, cx)))
    }

    /// The open editor's focus of the contact in the reader.
    pub fn editor_focus(&self, cx: &App) -> Option<FocusHandle> {
        let reader = self.reader.as_ref().filter(|_| self.fitted)?;
        reader.read(cx).editor_focus(cx)
    }

    /// An editor is open in the reader: it outlives a failed reload and its
    /// contact's row.
    fn held(&self, cx: &App) -> bool {
        self.reader.as_ref().is_some_and(|r| r.read(cx).editing())
    }

    /// The load's failure, or "Opening...".
    fn stand_in(&self, locale: Locale, t: &Tokens, cx: &mut Context<Self>) -> Option<gpui::Div> {
        match self.load.body(self.all.is_empty()) {
            Body::Failed => {
                let me = cx.entity().downgrade();
                Some(page_state::load_failed(
                    "contacts",
                    locale,
                    t,
                    move |_, cx| {
                        let _ = me.update(cx, |page, cx| page.retry(cx));
                    },
                ))
            }
            Body::Opening => Some(page_state::opening(locale, t)),
            _ => (!self.load.answered()).then(div),
        }
    }

    /// The count line, once the load has answered: never "0 contacts"
    /// before it, or after a failure.
    fn count_line(&self, locale: Locale) -> Option<String> {
        self.load.answered().then(|| {
            tr(
                locale,
                Key::ContactsCount,
                &[("n", Arg::Count(self.all.len() as u64))],
            )
        })
    }

    /// The row of `id` takes the keyboard, scrolled into view.
    fn focus_contact(&self, id: ContactId, window: &mut Window, cx: &mut Context<Self>) {
        let Some(at) = self.row_ids.iter().position(|x| *x == id) else {
            return;
        };
        if let Some(handle) = self.row_focus.get(at) {
            window.focus(handle, cx);
        }
        let row = self
            .rows
            .iter()
            .position(|r| matches!(r, ListRow::Contact(_, c) if c.contact.id == id));
        if let Some(row) = row.filter(|_| self.fitted) {
            ui::fitted::reveal_row(&self.list, row, at == 0);
        }
    }

    /// Show `id` in the reader, at its top: a new reader, so nothing of
    /// the previous contact stays.
    fn select(&mut self, id: ContactId, cx: &mut Context<Self>) {
        let Some(contact) = self
            .all
            .iter()
            .find(|c| c.contact.id == id)
            .map(|c| c.contact.clone())
        else {
            return;
        };
        self.selected = Some(id);
        for key in [
            "contacts.reader",
            "contact.properties",
            "contact.address",
            "contact.transcripts",
            "contact.asked",
            "contact.report",
        ] {
            self.fit.borrow_mut().scroll_to_top(key);
        }
        let ws = self.ws.clone();
        let reader = cx.new(|cx| ContactPage::reader(ws, contact, cx));
        self._reader = vec![
            cx.observe(&reader, |_, _, cx| cx.notify()),
            cx.subscribe(&reader, |_, _, event: &PageEvent, cx| {
                cx.emit(event.clone())
            }),
        ];
        self.reader = Some(reader);
    }

    /// The keyboard is in the reader, which may be about to go (Delete chosen
    /// in it, Esc in a field of a deleted contact), or on a row when none is
    /// left.
    fn leaves_keyboard(&self, window: &Window, cx: &App) -> bool {
        self.reader
            .as_ref()
            .is_some_and(|r| r.read(cx).holds_focus(window, cx))
            || self.row_ids.is_empty() && self.row_focus.iter().any(|h| h.is_focused(window))
    }

    /// Nothing to show: no reader. The keyboard, when it was there (`left`),
    /// waits on the page for a row to come back, and `Mod+Z` reaches the
    /// window.
    fn close_reader(&mut self, left: bool, window: &mut Window, cx: &mut Context<Self>) {
        self.selected = None;
        self.reader = None;
        if left {
            window.focus(&self.focus, cx);
            self.take_focus = true;
        }
    }

    /// The contact the reader shows follows the focused row.
    fn follow(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(first) = self.row_ids.first().copied()
            && std::mem::take(&mut self.take_focus)
            && self.focus.is_focused(window)
        {
            self.focus_contact(first, window, cx);
        }
        let left = self.leaves_keyboard(window, cx);
        let focused = self
            .row_focus
            .iter()
            .position(|h| h.is_focused(window))
            .and_then(|i| self.row_ids.get(i).copied());
        let known = self
            .selected
            .is_some_and(|id| self.all.iter().any(|c| c.contact.id == id));
        let editing = self.held(cx);
        let next = crate::kb_page::reader_item(
            &self.row_ids,
            focused,
            self.selected,
            known,
            editing,
            self.selected_at,
        );
        match next {
            Some(id) if self.selected != Some(id) => {
                self.select(id, cx);
                if left {
                    self.focus_contact(id, window, cx);
                }
            }
            Some(_) => {}
            None => self.close_reader(left, window, cx),
        }
        if let Some(at) = self
            .selected
            .and_then(|id| self.row_ids.iter().position(|x| *x == id))
        {
            self.selected_at = at;
        }
    }

    /// The list beside its reader (layout.md 4.2.2, 8.37); `None` when the
    /// page is stacked.
    fn render_fitted(
        &mut self,
        locale: Locale,
        t: &Tokens,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        let widths = ui::fitted::columns(GridPage::Contacts)?;
        self.fitted = true;
        let head = ui::fitted::list_head(
            text(locale, Key::ContactsTitle),
            Some(self.count_line(locale).unwrap_or_default()),
            t,
        );
        let held = self.held(cx);
        if let Some(state) = self.stand_in(locale, t, cx).filter(|_| !held) {
            return Some(ui::fitted::whole(head, state));
        }
        if self.all.is_empty() && self.new_row.is_none() && !held {
            // Nothing to search or read: the empty state stands alone.
            let left = self.leaves_keyboard(window, cx);
            self.close_reader(left, window, cx);
            let body = div()
                .flex()
                .flex_col()
                .items_start()
                .gap(px(16.))
                .child(
                    ui::prose().child(
                        type_scale::READING
                            .el()
                            .text_color(t.text_secondary)
                            .child(text(locale, Key::ContactsEmpty)),
                    ),
                )
                .child(self.new_button(locale, t, cx));
            return Some(ui::fitted::whole(head, body));
        }
        self.follow(window, cx);

        let (search, seg, new) = self.toolbar(locale, t, cx);
        let toolbar = div().flex().flex_col().gap(px(12.)).child(search).child(
            div()
                .flex()
                .flex_row()
                .flex_wrap()
                .items_center()
                .justify_between()
                .gap(px(8.))
                .child(seg)
                .child(new),
        );
        let list = ui::fitted::lazy_list(
            &self.list,
            cx.processor(|page, row: usize, window, cx| {
                let t = cx.global::<Tokens>().clone();
                crate::fade::with_menus(page, window, cx, |page, _, cx| {
                    page.list_row(row, settings::locale(cx), &t, cx)
                })
            }),
        );
        let column = |width, regions: Vec<Region>| Column {
            width,
            items: regions.into_iter().map(Item::Region).collect(),
        };
        let p: f32 = widths.iter().sum();
        let a = if self.reader.is_some() { widths[0] } else { p };
        let mut columns = vec![column(
            a,
            vec![Region {
                key: "contacts.list",
                header: Some(toolbar.into_any_element()),
                body: Some(list),
                shape: Shape::FLEX.lazy(),
            }],
        )];
        // What the reader's own changes ask of the layout.
        let mut act = String::new();
        let mut bar = None;
        if let Some(reader) = self.reader.clone() {
            act = reader.read(cx).act();
            if held {
                bar = reader.update(cx, |reader, cx| reader.gone_bar(locale, t, cx));
            }
            if let [_, about, open] = widths[..] {
                let regions =
                    reader.update(cx, |reader, cx| reader.regions(about, open, window, cx));
                columns.push(column(about, regions.about));
                columns.push(column(open, regions.open));
            } else {
                columns.push(column(
                    widths[1],
                    vec![Region {
                        key: "contacts.reader",
                        header: None,
                        body: Some(reader.into_any_element()),
                        shape: Shape::FLEX,
                    }],
                ));
            }
        }
        let page = ui::fitted::page(&self.fit, cx.entity_id(), &act, head, columns, bar, t);
        self.fitted = page.is_some();
        page
    }

    /// `Down` from the search goes to the list (the reader's contact on a
    /// fitted page); `Esc` cancels a new or renamed row.
    fn on_key(&mut self, event: &KeyDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        let k = &event.keystroke;
        if k.key == "escape" && (self.new_row.is_some() || self.rename.is_some()) {
            self.new_row = None;
            self.rename = None;
            window.focus(&self.focus, cx);
            cx.stop_propagation();
            cx.notify();
        } else if k.key == "down" && self.search.read(cx).focus_handle(cx).is_focused(window) {
            let shown = self
                .selected
                .filter(|id| self.fitted && self.row_ids.contains(id));
            if let Some(id) = shown.or(self.row_ids.first().copied()) {
                self.focus_contact(id, window, cx);
                cx.stop_propagation();
            }
        }
    }
}

impl Render for ContactsPage {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        crate::fade::with_menus(self, window, cx, Self::draw)
    }
}

crate::fading_menus!(ContactsPage { 0: menu @ menu_anchor });

impl ContactsPage {
    fn draw(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let t = cx.global::<Tokens>().clone();
        let locale = settings::locale(cx);
        let rows = if (self.load.answered() || self.held(cx))
            && !(self.all.is_empty() && self.new_row.is_none())
        {
            self.list_rows(locale, cx)
        } else {
            Vec::new()
        };
        self.set_rows(rows, window, cx);
        self.restore_kept(window, cx);
        self.fitted = false;
        if let Some(page) = self.render_fitted(locale, &t, window, cx) {
            return div()
                .size_full()
                .track_focus(&self.focus)
                .on_key_down(cx.listener(Self::on_key))
                .child(page)
                .into_any_element();
        }

        let (search, seg, new) = self.toolbar(locale, &t, cx);
        let mut column = ui::column()
            .child(
                type_scale::TITLE
                    .el()
                    .text_color(t.text_primary)
                    .child(text(locale, Key::ContactsTitle)),
            )
            .child(
                type_scale::SMALL
                    .el()
                    .mt(px(8.))
                    .text_color(t.text_tertiary)
                    .font_features(type_scale::tabular())
                    .children(self.count_line(locale)),
            )
            .child(
                div()
                    .mt(px(24.))
                    .flex()
                    .flex_row()
                    .flex_wrap()
                    .items_center()
                    .gap(px(8.))
                    .child(search.flex_1().min_w(px(160.)))
                    .child(seg)
                    .child(new),
            );
        if let Some(state) = self.stand_in(locale, &t, cx) {
            column = column.child(state.mt(px(24.)));
        } else if self.rows.is_empty() {
            column = column.child(
                type_scale::UI
                    .el()
                    .mt(px(16.))
                    .text_color(t.text_tertiary)
                    .child(text(locale, Key::ContactsEmpty)),
            );
        }
        for row in 0..self.rows.len() {
            column = column.child(self.list_row(row, locale, &t, cx));
        }
        ui::page_scroll("contacts-page")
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
            .on_key_down(cx.listener(Self::on_key))
            .child(column)
            .into_any_element()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::page_state::test_support::{check_failing_load, temp_db};

    /// A failed load shows the load error, never "No contacts yet"
    /// (components.md 5, Page states).
    #[gpui::test]
    async fn a_failed_load_is_the_load_error_not_empty(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = temp_db();
        let (all, unread) = check_failing_load(cx, &db, |cx| query(&db, cx)).await;
        assert!(all.is_empty() && unread.is_empty());
    }

    fn draw<'a>(
        cx: &'a mut gpui::TestAppContext,
        db: &crate::db::Db,
        size: (f32, f32),
    ) -> ui::fitted::test_support::Drawn<'a, ContactsPage> {
        ui::fitted::test_support::draw(cx, size, |window, cx| {
            let ws = cx.new(|cx| Workspace::new(db.clone(), cx));
            ContactsPage::new(ws, None, window, cx)
        })
    }

    /// The list, then its reader: one region at 1440, the contact page's
    /// own in two columns at 1920, and the list alone when stacked.
    #[gpui::test]
    fn the_reader_follows_the_focused_contact(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = temp_db();
        for name in ["Alexandre", "Marie"] {
            db.lock()
                .create_contact(name, ContactLevel::All, Author::Human)
                .unwrap();
        }
        let cases = [
            (
                (1180., 840.),
                vec![vec!["contacts.list"], vec!["contacts.reader"]],
            ),
            (
                (1660., 1020.),
                vec![
                    vec!["contacts.list"],
                    vec!["contact.properties"],
                    vec!["contact.asked"],
                ],
            ),
        ];
        for (size, regions) in cases {
            let drawn = draw(cx, &db, size);
            let page = drawn.page.clone();
            let cx = drawn.cx;
            page.update(cx, |page, cx| {
                page.filter = PageFilter::All;
                cx.notify();
            });
            cx.run_until_parked();
            let ids = page.read_with(cx, |page, _| {
                assert_eq!(page.fit.borrow().shown(), regions);
                assert_eq!(page.selected, page.row_ids.first().copied());
                page.row_ids.clone()
            });
            assert_eq!(ids.len(), 2);
            page.update_in(cx, |page, window, cx| {
                page.focus_contact(ids[1], window, cx)
            });
            cx.run_until_parked();
            page.read_with(cx, |page, cx| {
                assert_eq!(page.selected, Some(ids[1]));
                assert_eq!(page.reader.as_ref().unwrap().read(cx).id, ids[1]);
            });
        }
        let drawn = draw(cx, &db, (900., 840.));
        drawn.page.read_with(drawn.cx, |page, _| {
            assert!(!page.fitted && page.reader.is_none());
        });
    }

    /// The page with Alexandre and Marie, Alexandre in the reader with his
    /// company being edited to `typed`.
    fn editing_a_company<'a>(
        cx: &'a mut gpui::TestAppContext,
        db: &crate::db::Db,
        size: (f32, f32),
        typed: &str,
    ) -> (
        ui::fitted::test_support::Drawn<'a, ContactsPage>,
        ContactId,
        ContactId,
    ) {
        let mut store = db.lock();
        let ids = ["Alexandre", "Marie"].map(|name| {
            store
                .create_contact(name, ContactLevel::All, Author::Human)
                .unwrap()
        });
        drop(store);
        let drawn = draw(cx, db, size);
        let page = drawn.page.clone();
        page.update_in(drawn.cx, |page, window, cx| {
            // Only the active window's fields hear that they lost the
            // keyboard.
            window.activate_window();
            page.filter = PageFilter::All;
            cx.notify();
        });
        drawn.cx.run_until_parked();
        page.update_in(drawn.cx, |page, window, cx| {
            page.focus_contact(ids[0], window, cx)
        });
        drawn.cx.run_until_parked();
        let reader = page.read_with(drawn.cx, |page, _| page.reader.clone().unwrap());
        reader.update_in(drawn.cx, |reader, window, cx| {
            assert_eq!(reader.id, ids[0]);
            reader.run(crate::commands::ContactCommand::Company, window, cx);
            reader.type_in_field(typed, window, cx);
        });
        drawn.cx.run_until_parked();
        (drawn, ids[0], ids[1])
    }

    fn company(db: &crate::db::Db, id: ContactId) -> Option<String> {
        db.lock().contact_any(id).unwrap().company
    }

    /// Another contact takes the reader while a field is open: what was
    /// typed is saved, and the keyboard is on the contact chosen.
    #[gpui::test]
    fn choosing_another_contact_saves_the_open_field(cx: &mut gpui::TestAppContext) {
        for size in [(1180., 840.), (1660., 1020.)] {
            let (db, _dir) = temp_db();
            let (drawn, first, second) = editing_a_company(cx, &db, size, "Acta");
            let page = drawn.page.clone();
            let cx = drawn.cx;
            page.update_in(cx, |page, window, cx| {
                page.focus_contact(second, window, cx)
            });
            cx.run_until_parked();
            assert_eq!(company(&db, first).as_deref(), Some("Acta"));
            page.update_in(cx, |page, window, _| {
                assert_eq!(page.selected, Some(second));
                let at = page.row_ids.iter().position(|id| *id == second).unwrap();
                assert!(page.row_focus[at].is_focused(window));
            });
        }
    }

    /// A field left for the search is saved and leaves the keyboard there;
    /// the reader keeps its contact, deleted meanwhile, while a field is
    /// open, which is where the page's focus goes.
    #[gpui::test]
    fn a_field_left_for_the_search_leaves_it_the_keyboard(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = temp_db();
        let (drawn, first, _) = editing_a_company(cx, &db, (1180., 840.), "Acta");
        let page = drawn.page.clone();
        let cx = drawn.cx;
        page.update_in(cx, |page, window, cx| {
            assert!(page.editor_focus(cx).unwrap().is_focused(window));
            page.search.update(cx, |s, cx| s.focus(window, cx));
        });
        cx.run_until_parked();
        assert_eq!(company(&db, first).as_deref(), Some("Acta"));
        page.update_in(cx, |page, window, cx| {
            assert!(!page.held(cx));
            assert!(page.search.read(cx).focus_handle(cx).is_focused(window));
            let reader = page.reader.clone().unwrap();
            reader.update(cx, |reader, cx| {
                reader.run(crate::commands::ContactCommand::Company, window, cx)
            });
            delete(&page.ws, first, cx);
        });
        cx.run_until_parked();
        page.read_with(cx, |page, cx| {
            assert!(!page.row_ids.contains(&first));
            assert_eq!(page.selected, Some(first));
            assert!(page.editor_focus(cx).is_some());
        });
    }

    /// The reader goes with the keyboard in it: the row now shown takes it,
    /// or the page when nobody is listed, until a row comes back.
    #[gpui::test]
    fn the_keyboard_outlives_the_reader(cx: &mut gpui::TestAppContext) {
        for size in [(1180., 840.), (1660., 1020.)] {
            let (db, _dir) = temp_db();
            let (drawn, first, second) = editing_a_company(cx, &db, size, "Acta");
            let page = drawn.page.clone();
            let cx = drawn.cx;
            // Deleted under its open field, then Esc.
            page.update(cx, |page, cx| delete(&page.ws, first, cx));
            cx.run_until_parked();
            page.read_with(cx, |page, _| assert_eq!(page.selected, Some(first)));
            cx.simulate_keystrokes("escape");
            cx.run_until_parked();
            page.update_in(cx, |page, window, _| {
                assert_eq!(page.selected, Some(second));
                assert!(page.row_focus[0].is_focused(window), "{size:?}");
            });
            let reader = page.read_with(cx, |page, _| page.reader.clone().unwrap());
            reader.update_in(cx, |reader, window, cx| {
                window.focus(&reader.focus_handle(cx), cx);
                reader.run(crate::commands::ContactCommand::Delete, window, cx);
            });
            cx.run_until_parked();
            page.update_in(cx, |page, window, _| {
                assert!(page.row_ids.is_empty() && page.reader.is_none());
                assert!(page.focus.is_focused(window), "{size:?}");
            });
            page.update(cx, |page, cx| {
                page.ws.update(cx, |ws, cx| {
                    ws.restore(Record::Contact(second), None, None, cx).detach()
                })
            });
            cx.run_until_parked();
            page.update_in(cx, |page, window, _| {
                assert_eq!(page.selected, Some(second));
                assert!(page.row_focus[0].is_focused(window), "{size:?}");
            });
        }
    }

    /// What is typed in a field of a contact in the trash outlives its
    /// reader: once the contact is back its field is open again with it, not
    /// saved until the person says so.
    #[gpui::test]
    fn a_field_typed_in_the_trash_is_kept_for_the_next_reader(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = temp_db();
        // Ids of their own, as in the test below.
        for n in 0..70 {
            db.lock()
                .create_contact(&format!("Contact {n}"), ContactLevel::All, Author::Human)
                .unwrap();
        }
        let (drawn, first, second) = editing_a_company(cx, &db, (1180., 840.), "Ac");
        let page = drawn.page.clone();
        let cx = drawn.cx;
        page.update(cx, |page, cx| delete(&page.ws, first, cx));
        cx.run_until_parked();
        let choose = |cx: &mut gpui::VisualTestContext, id| {
            page.update_in(cx, |page, window, cx| page.focus_contact(id, window, cx));
            cx.executor()
                .advance_clock(crate::drafts::DELAY + std::time::Duration::from_millis(1));
            cx.run_until_parked();
            page.read_with(cx, |page, _| {
                assert_eq!(page.selected, Some(id));
                page.reader.clone().unwrap()
            })
        };
        page.update_in(cx, |page, window, cx| {
            let reader = page.reader.clone().unwrap();
            reader.update(cx, |reader, cx| reader.type_in_field("Acta", window, cx));
        });
        choose(cx, second);
        page.update(cx, |page, cx| {
            page.ws.update(cx, |ws, cx| {
                ws.restore(Record::Contact(first), None, None, cx).detach()
            })
        });
        cx.run_until_parked();
        // Shown in passing, it stays a draft.
        for _ in 0..2 {
            let reader = choose(cx, first);
            reader.read_with(cx, |reader, cx| {
                assert_eq!(reader.typed_field(cx).as_deref(), Some("Acta"));
            });
            drop(reader);
            choose(cx, second);
            assert_eq!(company(&db, first), None);
        }
        // Enter in it saves, and the draft goes.
        let reader = choose(cx, first);
        reader.update_in(cx, |reader, window, cx| {
            window.focus(&reader.editor_focus(cx).unwrap(), cx);
        });
        cx.run_until_parked();
        cx.simulate_keystrokes("enter");
        cx.run_until_parked();
        assert_eq!(company(&db, first).as_deref(), Some("Acta"));
        let prefix = format!("draft.{first}.");
        assert_eq!(db.lock().local_values(&prefix).unwrap(), []);
    }

    /// A field typed in the reader over a value that changed since: the
    /// reader going to another contact keeps the newer value and the draft.
    #[gpui::test]
    fn a_reader_left_never_overwrites_a_newer_value(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = temp_db();
        // Ids of their own, as in the test below.
        for n in 0..100 {
            db.lock()
                .create_contact(&format!("Contact {n}"), ContactLevel::All, Author::Human)
                .unwrap();
        }
        let (drawn, first, second) = editing_a_company(cx, &db, (1180., 840.), "Acta");
        let page = drawn.page.clone();
        let cx = drawn.cx;
        // Written by the app, so that the reader loads it.
        page.update(cx, |page, cx| {
            let newer = ContactPatch {
                company: Some(Some("Beta".into())),
                ..ContactPatch::default()
            };
            patch(&page.ws, first, newer, cx);
        });
        cx.run_until_parked();
        page.update_in(cx, |page, window, cx| {
            page.focus_contact(second, window, cx)
        });
        cx.executor()
            .advance_clock(crate::drafts::DELAY + std::time::Duration::from_millis(1));
        cx.run_until_parked();
        page.read_with(cx, |page, cx| {
            assert_eq!(page.reader.as_ref().unwrap().read(cx).id, second);
        });
        assert_eq!(company(&db, first).as_deref(), Some("Beta"));
        let kept = db.lock().local_values(&format!("draft.{first}.")).unwrap();
        assert_eq!(kept.len(), 1);
        assert!(kept[0].1.contains("Acta"));
    }

    /// An address draft reopened by a second reader, which never had the
    /// keyboard: Esc drops it for good.
    #[gpui::test]
    fn an_address_draft_left_in_one_reader_goes_from_the_next(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = temp_db();
        // An id of its own: the drafts know their editors by record across
        // the process.
        let ids: Vec<ContactId> = (0..60)
            .map(|n| {
                let name = format!("Alexandre {n:02}");
                let mut store = db.lock();
                store
                    .create_contact(&name, ContactLevel::All, Author::Human)
                    .unwrap()
            })
            .collect();
        let (other, id) = (ids[0], ids[59]);
        let drawn = draw(cx, &db, (1180., 840.));
        let page = drawn.page.clone();
        let cx = drawn.cx;
        page.update(cx, |page, cx| {
            page.filter = PageFilter::All;
            cx.notify();
        });
        cx.run_until_parked();
        let show = |cx: &mut gpui::VisualTestContext, id| {
            page.update_in(cx, |page, window, cx| page.focus_contact(id, window, cx));
            cx.executor()
                .advance_clock(crate::drafts::DELAY + std::time::Duration::from_millis(1));
            cx.run_until_parked();
            page.read_with(cx, |page, _| page.reader.clone().unwrap())
        };
        show(cx, id).update_in(cx, |reader, window, cx| {
            reader.run(crate::commands::ContactCommand::Address, window, cx);
            reader.type_address("Formal.", window, cx);
        });
        show(cx, other);
        let second = show(cx, id);
        second.update_in(cx, |reader, window, cx| {
            assert!(reader.editing());
            // Under the reader's own focus, not the editor's.
            window.focus(&reader.focus_handle(cx), cx);
        });
        drop(second);
        cx.run_until_parked();
        cx.simulate_keystrokes("escape");
        cx.run_until_parked();
        show(cx, other);
        assert!(!show(cx, id).read_with(cx, |reader, _| reader.editing()));
    }

    /// "New contact" on a page with none shows the row to type in.
    #[gpui::test]
    fn the_first_contact_is_typed_in_the_list(cx: &mut gpui::TestAppContext) {
        let (db, _dir) = temp_db();
        let drawn = draw(cx, &db, (1180., 840.));
        let page = drawn.page.clone();
        let cx = drawn.cx;
        page.read_with(cx, |page, _| assert!(page.rows.is_empty()));
        page.update_in(cx, |page, window, cx| {
            page.start_new(ContactLevel::All, window, cx)
        });
        cx.run_until_parked();
        page.read_with(cx, |page, _| {
            assert_eq!(page.fit.borrow().shown(), [vec!["contacts.list"]]);
            assert_eq!(
                page.rows,
                [ListRow::Group(ContactLevel::All, 0), ListRow::New]
            );
        });
    }
}
