//! A knowledge row's menu (docs/design/components-knowledge.md 5, Row
//! menu): right click, `Shift+F10` or the menu key, on the knowledge base
//! page and in the Knowledge section of a record page.

use super::*;
use crate::commands::Command;

/// The open menu: its row's entry and the highlighted item.
#[derive(Default)]
pub(crate) struct RowMenu {
    open: Option<(KbId, usize)>,
    anchor: menu::AnchorBounds,
}

impl RowMenu {
    pub fn is_open(&self) -> bool {
        self.open.is_some()
    }

    pub fn is_open_on(&self, id: KbId) -> bool {
        self.open.is_some_and(|(x, _)| x == id)
    }
}

#[derive(Clone, Debug, PartialEq)]
enum Act {
    Open,
    Edit,
    Verify,
    History,
    /// A nearer level, by name.
    MoveUp(Owner, String),
    Move,
    Merge,
    Kind(KbKind),
    SaveFile,
    Retire,
    MakeLive,
    Delete,
}

/// The items, top to bottom; a superseded or retired entry has the short
/// menu.
fn acts(k: &crate::commands::FocusedKb, above: Vec<(Owner, String)>) -> Vec<Act> {
    if !k.live {
        return vec![
            Act::Open,
            Act::MakeLive,
            Act::History,
            Act::SaveFile,
            Act::Delete,
        ];
    }
    let mut out = vec![Act::Open, Act::Edit, Act::Verify, Act::History];
    out.extend(above.into_iter().map(|(o, name)| Act::MoveUp(o, name)));
    out.push(Act::Move);
    if k.memory {
        out.push(Act::Merge);
    }
    if k.convertible {
        out.push(Act::Kind(if k.memory {
            KbKind::Document
        } else {
            KbKind::Memory
        }));
    }
    out.extend([Act::SaveFile, Act::Retire, Act::Delete]);
    out
}

/// The levels above `owner`, nearest first, with their names.
fn levels_above(ws: &Workspace, owner: Owner) -> Vec<(Owner, String)> {
    let mut out = Vec::new();
    for tree in &ws.projects {
        let epic = match owner {
            Owner::Project(_) => return out,
            Owner::Epic(id) => {
                if !tree.epics.iter().any(|(e, _)| e.id == id) {
                    continue;
                }
                None
            }
            Owner::Topic(id) => {
                let epic = tree
                    .epics
                    .iter()
                    .find(|(_, topics)| topics.iter().any(|t| t.id == id));
                if epic.is_none() && !tree.loose_topics.iter().any(|t| t.id == id) {
                    continue;
                }
                epic
            }
        };
        if let Some((e, _)) = epic {
            out.push((Owner::Epic(e.id), e.title.clone()));
        }
        out.push((Owner::Project(tree.project.id), tree.project.title.clone()));
        return out;
    }
    out
}

/// "Save as file" on a row: its text is read, then the save dialog.
fn save_row(ws: Entity<Workspace>, id: KbId, cx: &mut App) {
    let task = ws.read(cx).db.run(cx, move |store| store.kb_entry(id));
    cx.spawn(async move |cx| {
        if let Ok(entry) = task.await {
            cx.update(|cx| save_file(ws, &entry.title, &entry.body, cx));
        }
    })
    .detach();
}

/// The menu on a list's rows.
pub(crate) trait RowActs: Unfolds {
    fn row_menu(&self) -> &RowMenu;
    fn row_menu_mut(&mut self) -> &mut RowMenu;
    /// What the commands know of the row's entry.
    fn facts(&self, id: KbId) -> Option<crate::commands::FocusedKb>;
    /// "Mark as still true": the list drops the mark at once.
    fn verify_entry(&mut self, id: KbId, cx: &mut Context<Self>);
    /// "Change kind" from this list.
    fn convert(&mut self, id: KbId, to: KbKind, cx: &mut Context<Self>);

    fn open_row_menu(&mut self, id: KbId, window: &mut Window, cx: &mut Context<Self>) {
        self.focus_row(id, window, cx);
        self.row_menu_mut().open = Some((id, 0));
        cx.notify();
    }

    fn close_row_menu(&mut self, cx: &mut Context<Self>) {
        self.row_menu_mut().open = None;
        cx.notify();
    }

    fn row_acts(&self, id: KbId, cx: &App) -> Vec<Act> {
        let Some(k) = self.facts(id) else {
            return Vec::new();
        };
        acts(&k, levels_above(self.workspace().read(cx), k.owner))
    }

    /// The menu's keys, and the ones that open it; true when `event` was
    /// one. An open menu takes them all.
    fn row_menu_key(
        &mut self,
        id: KbId,
        event: &gpui::KeyDownEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> bool {
        let k = &event.keystroke;
        let Some((id, at)) = self.row_menu().open else {
            let opens = k.key == "menu" || k.key == "f10" && k.modifiers.shift;
            if opens {
                self.open_row_menu(id, window, cx);
            }
            return opens;
        };
        let items = self.row_acts(id, cx);
        match k.key.as_str() {
            "up" => self.row_menu_mut().open = Some((id, at.saturating_sub(1))),
            "down" => {
                self.row_menu_mut().open = Some((id, (at + 1).min(items.len().saturating_sub(1))))
            }
            "enter" | "space" => {
                if let Some(act) = items.get(at).cloned() {
                    self.run_row_act(id, act, window, cx);
                }
            }
            "escape" => self.row_menu_mut().open = None,
            _ => {}
        }
        cx.notify();
        true
    }

    fn run_row_act(&mut self, id: KbId, act: Act, window: &mut Window, cx: &mut Context<Self>) {
        self.close_row_menu(cx);
        self.focus_row(id, window, cx);
        let Some(k) = self.facts(id) else { return };
        let ws = self.workspace().clone();
        let kind = if k.memory {
            KbKind::Memory
        } else {
            KbKind::Document
        };
        match act {
            Act::Open => cx.emit(PageEvent::Open(Route::Kb(id))),
            Act::Edit => self.edit_row(id, window, cx),
            Act::Verify => self.verify_entry(id, cx),
            Act::History => cx.emit(PageEvent::HistoryKb(id)),
            Act::MoveUp(to, name) => crate::kbq_ui::move_entry(&ws, id, kind, to, &name, cx),
            Act::Move => {
                if let Some(entry) = self.listed(id) {
                    pick_level(ws, &entry, cx);
                }
            }
            // The shell shows the picker, for the focused row.
            Act::Merge => cx.emit(PageEvent::Run(Command::KbMerge)),
            Act::Kind(to) => self.convert(id, to, cx),
            Act::SaveFile => save_row(ws, id, cx),
            Act::Retire => {
                crate::kbq_ui::retire(&ws, id, Some(k.rev), kind, Some(k.owner), cx)
            }
            Act::MakeLive => crate::kbq_ui::make_live(&ws, id, Some(k.owner), cx),
            Act::Delete => {
                let project = ws.read(cx).project_of(k.owner);
                ws.update(cx, |ws, cx| ws.delete(Record::Kb(id), project, cx));
            }
        }
    }

    /// `row` with its menu: right click opens it.
    fn row_with_menu(
        &self,
        row: gpui::Stateful<gpui::Div>,
        id: KbId,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let row = row.on_mouse_down(
            gpui::MouseButton::Right,
            cx.listener(move |list, _, window, cx| list.open_row_menu(id, window, cx)),
        );
        match self.render_row_menu(id, locale, t, cx) {
            Some((measure, layer)) => div()
                .child(row.relative().child(measure))
                .child(layer)
                .into_any_element(),
            None => row.into_any_element(),
        }
    }

    /// What the row of `id` holds for its open menu: where it hangs, and
    /// the menu.
    fn render_row_menu(
        &self,
        id: KbId,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Option<(AnyElement, AnyElement)> {
        let (_, at) = self.row_menu().open.filter(|(x, _)| *x == id)?;
        let mut panel = menu::panel("kb-row-menu", t).on_mouse_down_out(cx.listener(
            |list, _, _, cx| {
                list.close_row_menu(cx);
            },
        ));
        for (i, act) in self.row_acts(id, cx).into_iter().enumerate() {
            let named = |key, name: &str| tr(locale, key, &[("name", Arg::Text(name))]);
            let (label, hint) = match &act {
                Act::Open => (text(locale, Key::CommonOpen), None),
                Act::Edit => (text(locale, Key::CommonEdit), Some("E")),
                Act::Verify => (text(locale, Key::KbVerify), Some("V")),
                Act::History => (text(locale, Key::KbShowHistory), Some("H")),
                Act::MoveUp(Owner::Project(_), name) => (named(Key::KbMoveProject, name), None),
                Act::MoveUp(_, name) => (named(Key::KbMoveEpic, name), None),
                Act::Move => (text(locale, Key::KbMoveTo), Some("M")),
                Act::Merge => (text(locale, Key::KbMergeInto), None),
                Act::Kind(KbKind::Memory) => (text(locale, Key::CmdKbToMemory), None),
                Act::Kind(KbKind::Document) => (text(locale, Key::CmdKbToDocument), None),
                Act::SaveFile => (text(locale, Key::KbSaveFile), None),
                Act::Retire => (text(locale, Key::KbRetire), None),
                Act::MakeLive => (text(locale, Key::KbMakeLive), None),
                Act::Delete => (text(locale, Key::CommonDelete), None),
            };
            let danger = act == Act::Delete;
            if danger {
                panel = panel.child(menu::separator(t));
            }
            panel = panel.child(
                menu::item_with(
                    ("kb-row-item", i),
                    None,
                    label,
                    None,
                    hint.map(|h| menu::hint(h, t)),
                    i == at,
                    danger,
                    t,
                )
                .on_click(cx.listener(move |list, _, window, cx| {
                    cx.stop_propagation();
                    list.run_row_act(id, act.clone(), window, cx)
                })),
            );
        }
        let anchor = &self.row_menu().anchor;
        let key = id.0 as u64;
        let layer = anchor.below_keyed(key, panel, menu::Align::End, 2);
        Some((
            anchor.measure_keyed(key),
            layer.unwrap_or_else(|| div().into_any_element()),
        ))
    }
}
