//! The menu bar drawn in the titlebar on Windows and Linux
//! (docs/design/menus.md 4.10.4, 4.10.5, 4.10.7): the seven titles after
//! the app icon, folded into one menu button when the breadcrumb would
//! have less than 240; their menus; menu bar mode (`Alt` alone, `F10`) and
//! the keyboard model. macOS has the system menu bar instead.
//!
//! The menus are a snapshot taken when a menu opens (remote writes never
//! rebuild a menu under the pointer, 4.10.9). Focus never moves into the
//! menu bar: its keys are taken at the window's root while it is active,
//! so closing it leaves focus exactly where it was, and an item acts on
//! that element (4.10.7).

use std::cell::{Cell, RefCell};
use std::rc::Rc;

use gpui::prelude::FluentBuilder as _;
use gpui::{
    AnyElement, Bounds, Context, InteractiveElement, IntoElement, Keystroke, ModifiersChangedEvent,
    MouseButton, MouseDownEvent, ParentElement, Pixels, StatefulInteractiveElement, Styled,
    Subscription, Window, anchored, deferred, div, point,
};

use super::leaving;
use super::{Content, Shell};
use crate::commands::{Command, MenuId};
use crate::i18n::{Key, Locale, text};
use crate::icons::{Icon, icon};
use crate::menu;
use crate::menu_bar::{BarMenu, Entry, Mark};
use crate::settings;
use crate::theme::{RADIUS_SM, Tokens};
use crate::type_scale;
use crate::ui;
use crate::zoom::{self, px};

/// 4.10.4: the titles fold when the breadcrumb would have less than this.
pub const CRUMB_MIN: f32 = 240.;
/// The menu button's place among the anchors (the titles are 0 to 6).
const BUTTON: usize = 7;

gpui::actions!(
    acta_menu_bar,
    [
        /// `Alt` pressed and released alone: menu bar mode.
        MenuBarMode,
        /// `F10`: menu bar mode.
        MenuBarF10,
    ]
);

/// The keys that enter the menu bar (4.10.7). `Alt` alone is GPUI's
/// modifier tap: it fires only when no other key or modifier came between
/// press and release, so `AltGr` (`Ctrl+Alt`) never does. `F10` is the
/// shell's in a terminal.
pub fn bindings() -> Vec<gpui::KeyBinding> {
    vec![
        gpui::KeyBinding::new("alt", MenuBarMode, None),
        gpui::KeyBinding::new("f10", MenuBarF10, Some("!Terminal")),
    ]
}

/// A submenu open beside its parent item.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Sub {
    /// The parent item's index.
    pub at: usize,
    /// The highlighted item, while the keyboard is in the submenu.
    pub hl: Option<usize>,
}

/// The menu open under a title (or the menu button).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Open {
    /// The title's index, or [`BUTTON`] for the folded menu.
    pub menu: usize,
    pub hl: Option<usize>,
    pub sub: Option<Sub>,
}

/// The state of a window's drawn menu bar.
#[derive(Clone, Default)]
pub struct MenuBarState {
    /// The menus as they were when one opened.
    pub menus: Vec<BarMenu>,
    pub open: Option<Open>,
    /// Menu bar mode with nothing open: the title with the focus ring.
    pub mode: Option<usize>,
    /// `Alt` is held (the access keys are underlined).
    pub alt_held: bool,
    /// The open menu came from the keyboard (an `Alt` tap, `F10`,
    /// `Alt+letter`); one opened or switched to with the pointer shows no
    /// underlines (4.10.4).
    pub keyboard: bool,
    /// The titles folded into the menu button (4.10.4).
    pub folded: bool,
    /// The width the titles took when last shown unfolded.
    pub titles_width: Rc<Cell<f32>>,
    /// The width the breadcrumb and drag region had in the last frame.
    pub room: Rc<Cell<f32>>,
    /// Where each title (and the button, last) was laid out.
    pub titles: Rc<RefCell<Vec<Bounds<Pixels>>>>,
    /// Where the open menu's items and panel were laid out.
    pub items: Rc<RefCell<Vec<Bounds<Pixels>>>>,
    pub panel: Rc<Cell<Option<Bounds<Pixels>>>>,
    pub sub_panel: Rc<Cell<Option<Bounds<Pixels>>>>,
    /// An `Alt` press nothing spoiled yet (a click, a wheel, activation).
    pub tap_clean: bool,
    /// The interceptor took the key: the first key listener (the root's
    /// guard) stops it, so no other listener sees it (GPUI runs one).
    pub swallowed: bool,
    /// The Page menu has something to do on the open page (its closed
    /// title, drawn from now rather than from the last snapshot).
    pub page_on: bool,
}

impl MenuBarState {
    /// A press at `at` lands on the menu bar or one of its panels.
    fn owns(&self, at: gpui::Point<Pixels>) -> bool {
        self.titles.borrow().iter().any(|b| b.contains(&at))
            || self.panel.get().is_some_and(|b| b.contains(&at))
            || self.sub_panel.get().is_some_and(|b| b.contains(&at))
    }

    pub fn active(&self) -> bool {
        self.open.is_some() || self.mode.is_some()
    }

    /// The access keys are underlined: only while `Alt` is held or the
    /// keyboard drives the menu bar, never at rest nor in a menu opened
    /// with the pointer (4.10.4).
    pub fn underlined(&self) -> bool {
        self.alt_held || self.mode.is_some() || (self.open.is_some() && self.keyboard)
    }

    /// `Alt` alone or `F10`: menu bar mode on the title `at`.
    pub fn enter_mode(&mut self, at: usize) {
        self.open = None;
        self.mode = Some(at);
        self.keyboard = true;
    }

    /// Fold or unfold from the room the breadcrumb had in the last frame
    /// (4.10.4; measured as the view tabs are, 4.8.4). Unfolding needs the
    /// room the titles would take back.
    pub fn update_fold(&mut self, button_width: f32) -> bool {
        let room = self.room.get();
        if room <= 0. {
            return false;
        }
        let was = self.folded;
        if self.folded {
            let back = self.titles_width.get() - button_width;
            if room - back >= CRUMB_MIN {
                self.folded = false;
            }
        } else if room < CRUMB_MIN {
            self.folded = true;
        }
        was != self.folded
    }
}

/// The items of the open level: the folded menu lists the seven menus as
/// submenus (4.10.4).
fn panel_items(state: &MenuBarState, menu: usize) -> Vec<Entry> {
    if menu == BUTTON {
        state
            .menus
            .iter()
            .map(|m| Entry::Submenu {
                label: m.title.clone(),
                items: m.items.clone(),
                enabled: m.enabled,
                hint: None,
            })
            .collect()
    } else {
        state
            .menus
            .get(menu)
            .map(|m| m.items.clone())
            .unwrap_or_default()
    }
}

/// The next item that takes the keyboard from `from` by `step` (wrapping;
/// separators and the header are skipped, disabled items are stops).
pub fn step(items: &[Entry], from: Option<usize>, step: isize) -> Option<usize> {
    let stops: Vec<usize> = (0..items.len()).filter(|i| items[*i].is_stop()).collect();
    if stops.is_empty() {
        return None;
    }
    let Some(from) = from else {
        return Some(if step >= 0 {
            stops[0]
        } else {
            stops[stops.len() - 1]
        });
    };
    let at = stops.iter().position(|i| *i == from).unwrap_or(0) as isize;
    let n = stops.len() as isize;
    Some(stops[((at + step) % n + n) as usize % n as usize])
}

/// Type-ahead (components.md 5): the next item after `from` whose label
/// starts with `letter`.
pub fn type_ahead(items: &[Entry], from: Option<usize>, letter: &str) -> Option<usize> {
    let letter = letter.to_lowercase();
    let n = items.len();
    let start = from.map_or(0, |f| f + 1);
    (0..n)
        .map(|k| (start + k) % n)
        .find(|i| items[*i].is_stop() && items[*i].label().to_lowercase().starts_with(&letter))
}

/// What the window knows when a key reaches the menu bar.
#[derive(Clone, Copy, Debug)]
pub struct KeyEnv {
    pub locale: Locale,
    /// A terminal has focus: `Alt+letter` is the shell's (4.10.7).
    pub terminal: bool,
    /// A dialog, the palette or another menu is open (4.10.9).
    pub blocked: bool,
}

/// What the window does after the menu bar read a key.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Outcome {
    /// Not the menu bar's: the key goes on as if it were not there.
    Pass,
    /// Taken; the state changed (or not) and nothing else runs.
    Swallow,
    /// Open this title's menu (or the button's), read the menus first.
    Open { menu: usize, highlight: bool },
    /// Open the menu this access key names.
    Access(MenuId),
    /// Close everything, then run the command where focus is.
    Run(Command),
    /// Close everything.
    Close,
}

impl MenuBarState {
    /// Open `menu` from the menus already read; nothing if it is the Page
    /// menu with nothing to do.
    pub fn open_menu(&mut self, menu: usize, highlight: bool) {
        if self.open.is_none_or(|o| o.menu != menu) {
            self.panel.set(None);
            self.sub_panel.set(None);
        }
        if menu != BUTTON && !self.menus.get(menu).is_some_and(|m| m.enabled) {
            return;
        }
        let items = panel_items(self, menu);
        self.open = Some(Open {
            menu,
            hl: if highlight {
                step(&items, None, 1)
            } else {
                None
            },
            sub: None,
        });
        self.mode = None;
    }

    /// `Alt+F` and the others: the menu, or in the folded menu its
    /// submenu directly (4.10.4).
    pub fn open_access(&mut self, id: MenuId) {
        let at = MenuId::ALL.iter().position(|m| *m == id).unwrap_or(0);
        if !self.folded {
            self.open_menu(at, true);
            self.keyboard = true;
            return;
        }
        self.open_menu(BUTTON, false);
        self.keyboard = true;
        let items = panel_items(self, BUTTON);
        if let Some(open) = self.open.as_mut()
            && let Some(Entry::Submenu {
                items: sub,
                enabled: true,
                ..
            }) = items.get(at)
        {
            open.hl = Some(at);
            open.sub = Some(Sub {
                at,
                hl: step(sub, None, 1),
            });
        }
    }

    /// A click on a title (or the button), or the pointer moving to
    /// another title while a menu is open: no underlines, even from menu
    /// bar mode (4.10.4).
    pub fn open_pointer(&mut self, menu: usize) {
        self.open_menu(menu, false);
        self.keyboard = false;
    }

    pub fn close(&mut self) {
        self.open = None;
        self.mode = None;
        self.keyboard = false;
    }

    /// `Alt` went down or up. A press starts a tap that a click, a wheel
    /// or the window's activation spoils (GPUI's tap sees keys only).
    /// Returns whether the underlines change.
    pub fn alt_changed(&mut self, held: bool) -> bool {
        if held && !self.alt_held {
            self.tap_clean = true;
        }
        let changed = held != self.alt_held;
        self.alt_held = held;
        changed
    }

    /// A click, a wheel or an activation change: the `Alt` held now is no
    /// longer a tap.
    pub fn spoil_tap(&mut self) {
        self.tap_clean = false;
    }

    /// GPUI reported an `Alt` tap: `Alt` is up (GPUI stops the tap's key
    /// event at the action, so no modifiers-changed listener sees the
    /// release). Returns whether the tap counts (nothing spoiled it) and
    /// whether the underlines change.
    pub fn tap(&mut self) -> (bool, bool) {
        let underlines = self.alt_changed(false);
        (self.take_tap(), underlines)
    }

    /// The `Alt` tap GPUI reported is a real one (and is used up).
    pub fn take_tap(&mut self) -> bool {
        std::mem::replace(&mut self.tap_clean, false)
    }

    /// A press anywhere in the window: one the menu bar does not own
    /// closes it (the press then acts as usual). Returns whether it closed.
    pub fn mouse_down(&mut self, at: gpui::Point<Pixels>) -> bool {
        self.spoil_tap();
        if self.active() && !self.owns(at) {
            self.close();
            return true;
        }
        false
    }

    /// Read a key (4.10.7). Opening a menu is the caller's, since the
    /// menus are read then.
    pub fn key(&mut self, ks: &Keystroke, env: &KeyEnv) -> Outcome {
        // Modifier taps (`alt` alone) are the bindings' to handle.
        if matches!(
            ks.key.as_str(),
            "alt" | "shift" | "control" | "platform" | "function"
        ) {
            return Outcome::Pass;
        }
        let m = ks.modifiers;
        let key = ks.key.as_str();
        let letter = (key.chars().count() == 1)
            .then(|| key.chars().next())
            .flatten();
        let access = |c: Option<char>| c.and_then(|c| MenuId::for_access(c, env.locale));
        if !self.active() {
            // `AltGr` is `Ctrl+Alt`: never the menu bar's.
            if m.alt
                && !m.control
                && !m.platform
                && !m.shift
                && !env.terminal
                && !env.blocked
                && let Some(id) = access(letter)
            {
                return Outcome::Access(id);
            }
            return Outcome::Pass;
        }
        if m.alt && letter.is_some() {
            return access(letter).map_or(Outcome::Swallow, Outcome::Access);
        }
        if key == "f10" {
            return Outcome::Close;
        }
        let titles = if self.folded { 1 } else { MenuId::ALL.len() };
        let wrap = |i: usize, d: isize| ((i as isize + d).rem_euclid(titles as isize)) as usize;
        // Menu bar mode, nothing open.
        if let Some(at) = self.mode {
            return match key {
                "left" | "right" if !self.folded => {
                    self.mode = Some(wrap(at, if key == "left" { -1 } else { 1 }));
                    Outcome::Swallow
                }
                "down" | "enter" | "space" => Outcome::Open {
                    menu: at,
                    highlight: true,
                },
                "escape" => Outcome::Close,
                _ => access(letter).map_or(Outcome::Swallow, Outcome::Access),
            };
        }
        let Some(open) = self.open else {
            return Outcome::Swallow;
        };
        // The keyboard in a menu the pointer opened: from now on it is the
        // keyboard's, underlines included, as native menus do (4.10.4).
        self.keyboard = true;
        let items = panel_items(self, open.menu);
        let sub_items = open.sub.and_then(|s| match items.get(s.at) {
            Some(Entry::Submenu { items, .. }) => Some((s, items.clone())),
            _ => None,
        });
        let in_sub = sub_items.as_ref().filter(|(s, _)| s.hl.is_some());
        let mut next = open;
        match key {
            "up" | "down" | "home" | "end" => {
                let (d, from_none) = match key {
                    "up" => (-1, false),
                    "down" => (1, false),
                    "home" => (1, true),
                    _ => (-1, true),
                };
                if let Some((s, sub)) = in_sub {
                    let hl = step(sub, if from_none { None } else { s.hl }, d);
                    next.sub = Some(Sub { hl, ..*s });
                } else {
                    next.hl = step(&items, if from_none { None } else { open.hl }, d);
                    next.sub = None;
                }
            }
            "right" => {
                if in_sub.is_none()
                    && let Some(hl) = open.hl
                    && let Some(Entry::Submenu {
                        items: sub,
                        enabled: true,
                        ..
                    }) = items.get(hl)
                {
                    next.sub = Some(Sub {
                        at: hl,
                        hl: step(sub, None, 1),
                    });
                } else if open.menu != BUTTON {
                    return Outcome::Open {
                        menu: wrap(open.menu, 1),
                        highlight: true,
                    };
                }
            }
            "left" => {
                if in_sub.is_some() {
                    next.sub = None;
                } else if open.menu != BUTTON {
                    return Outcome::Open {
                        menu: wrap(open.menu, -1),
                        highlight: true,
                    };
                }
            }
            "enter" | "space" => {
                let chosen = match in_sub {
                    Some((s, sub)) => s.hl.and_then(|i| sub.get(i)),
                    None => open.hl.and_then(|i| items.get(i)),
                };
                match chosen {
                    Some(Entry::Item {
                        command,
                        enabled: true,
                        ..
                    }) => return Outcome::Run(*command),
                    Some(Entry::Submenu {
                        items: sub,
                        enabled: true,
                        ..
                    }) if in_sub.is_none() => {
                        next.sub = Some(Sub {
                            at: open.hl.unwrap_or(0),
                            hl: step(sub, None, 1),
                        });
                    }
                    // A disabled item does nothing; the menu stays.
                    _ => {}
                }
            }
            // One level: the submenu, the menu, then menu bar mode.
            "escape" => {
                if open.sub.is_some() {
                    next.sub = None;
                } else {
                    self.enter_mode(open.menu);
                    return Outcome::Swallow;
                }
            }
            _ if letter.is_some() && !m.control && !m.platform => {
                if let Some((s, sub)) = in_sub {
                    let hl = type_ahead(sub, s.hl, key).or(s.hl);
                    next.sub = Some(Sub { hl, ..*s });
                } else {
                    next.hl = type_ahead(&items, open.hl, key).or(open.hl);
                    next.sub = None;
                }
            }
            _ => {}
        }
        self.open = Some(next);
        Outcome::Swallow
    }
}

impl Shell {
    /// Windows and Linux: the menu bar applies (a workbench window).
    fn menu_bar_shown(&self) -> bool {
        !cfg!(target_os = "macos") && self.is_workbench() && !self.bare_titlebar()
    }

    /// A dialog, the palette, quick capture, a viewer or another menu is
    /// open: the menu bar neither opens nor stays open (4.10.9), so no
    /// command runs behind a confirmation.
    pub(super) fn menu_bar_blocked(&self) -> bool {
        let Content::Workbench(bench) = &self.content else {
            return true;
        };
        // One that fades out is closed.
        let open = |state: bool, place| state && !self.fades.is_leaving(place);
        bench.overlay.is_some()
            || open(bench.tree_menu.is_some(), leaving::TREE)
            || open(bench.tree_due.is_some(), leaving::TREE_DUE)
            || open(bench.tree_report.is_some(), leaving::TREE_REPORT)
            || open(bench.ui.menu.is_some(), leaving::LAYOUT)
    }

    fn open_items(&self) -> Option<(Open, Vec<Entry>)> {
        let open = self.menu_bar.open?;
        Some((open, panel_items(&self.menu_bar, open.menu)))
    }

    /// The menus are read when one opens from closed (4.10.9).
    fn menu_bar_read(&mut self, window: &Window, cx: &mut Context<Self>) {
        if self.menu_bar.open.is_none() {
            self.menu_bar.menus = self.bar_menus(window, cx);
        }
    }

    /// Open `menu` (a title's index, or the button), its menus read now.
    pub(super) fn menu_bar_open(
        &mut self,
        menu: usize,
        highlight: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if self.menu_bar_blocked() {
            return;
        }
        self.menu_bar_read(window, cx);
        self.menu_bar.open_menu(menu, highlight);
        cx.notify();
    }

    /// Open `menu` with the pointer: no underlines (4.10.4).
    pub(super) fn menu_bar_open_pointer(
        &mut self,
        menu: usize,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if self.menu_bar_blocked() {
            return;
        }
        self.menu_bar_read(window, cx);
        self.menu_bar.open_pointer(menu);
        cx.notify();
    }

    /// Close every menu and leave menu bar mode; focus never left.
    pub(super) fn menu_bar_close(&mut self, cx: &mut Context<Self>) {
        if self.menu_bar.active() {
            self.menu_bar.close();
            cx.notify();
        }
    }

    /// Run an item: the menus close first, then the command acts on the
    /// element that had focus when the menu opened (4.10.7).
    fn menu_bar_run(&mut self, command: Command, window: &mut Window, cx: &mut Context<Self>) {
        self.menu_bar_close(cx);
        self.run_command(command, window, cx);
    }

    /// `Alt` alone (`tap`, when no click, wheel or activation spoiled it)
    /// or `F10`: menu bar mode, or out of it.
    pub(super) fn menu_bar_mode(&mut self, tap: bool, window: &mut Window, cx: &mut Context<Self>) {
        if tap {
            let (counts, underlines) = self.menu_bar.tap();
            if underlines {
                cx.notify();
            }
            if !counts {
                return;
            }
        }
        if !self.menu_bar_shown() {
            return;
        }
        if self.menu_bar.active() {
            self.menu_bar_close(cx);
            return;
        }
        if self.menu_bar_blocked() {
            return;
        }
        self.menu_bar.menus = self.bar_menus(window, cx);
        let first = if self.menu_bar.folded { BUTTON } else { 0 };
        self.menu_bar.enter_mode(first);
        cx.notify();
    }

    /// `Alt` held shows the access keys.
    pub(super) fn menu_bar_modifiers(&mut self, e: &ModifiersChangedEvent, cx: &mut Context<Self>) {
        let held = e.modifiers.alt && !e.modifiers.control && !e.modifiers.platform;
        if self.menu_bar.alt_changed(held) && self.menu_bar_shown() {
            cx.notify();
        }
    }

    /// The keys of the menu bar, taken before any binding sees them while
    /// it is active; `Alt+letter` opens a menu from anywhere but a
    /// terminal (its readline keys) and the web views (which keep them).
    /// Returns whether the key was taken.
    pub(super) fn menu_bar_key(
        &mut self,
        ks: &Keystroke,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> bool {
        // A guard flag left by a key no listener ran for is stale.
        self.menu_bar.swallowed = false;
        if !self.menu_bar_shown() {
            return false;
        }
        let env = KeyEnv {
            locale: settings::locale(cx),
            terminal: window
                .context_stack()
                .iter()
                .any(|c| c.contains(acta_terminal::view::KEY_CONTEXT)),
            blocked: self.menu_bar_blocked(),
        };
        match self.menu_bar.key(ks, &env) {
            Outcome::Pass => return false,
            Outcome::Swallow => {}
            Outcome::Open { menu, highlight } => self.menu_bar_open(menu, highlight, window, cx),
            Outcome::Access(id) => self.open_by_access(id, window, cx),
            Outcome::Run(command) => self.menu_bar_run(command, window, cx),
            Outcome::Close => self.menu_bar_close(cx),
        }
        self.menu_bar.swallowed = true;
        cx.stop_propagation();
        cx.notify();
        true
    }

    /// Before the titlebar is drawn: the fold (4.10.4), the Page title's
    /// state, and no menu over a dialog or another menu (4.10.9).
    pub(super) fn menu_bar_frame(&mut self) {
        self.menu_bar.update_fold(crate::titlebar::BUTTON);
        self.menu_bar.page_on = crate::menu_bar::page_menu_on(self.page_kind());
        if self.menu_bar.active() && self.menu_bar_blocked() {
            self.menu_bar.close();
        }
    }

    /// The window was activated or deactivated: an `Alt` held across it is
    /// not a tap (Windows reports `Alt` again on activation), and the
    /// menus close with the window's focus.
    pub(super) fn menu_bar_activation(&mut self, window: &Window, cx: &mut Context<Self>) {
        self.menu_bar.spoil_tap();
        if !window.is_window_active() {
            self.menu_bar_close(cx);
        }
    }

    /// The root's menu bar listeners. The guard must be the root's first
    /// key listener (no ancestor of the root may register one before it): GPUI still runs one key listener after an interceptor
    /// stopped a key, and the guard is that one.
    pub(super) fn menu_bar_listeners(
        &self,
        frame: gpui::Stateful<gpui::Div>,
        cx: &mut Context<Self>,
    ) -> gpui::Stateful<gpui::Div> {
        let shell = cx.entity();
        frame
            .capture_key_down(cx.listener(|s, _: &gpui::KeyDownEvent, _, cx| {
                if std::mem::take(&mut s.menu_bar.swallowed) {
                    cx.stop_propagation();
                }
            }))
            .on_modifiers_changed(cx.listener(|s, e, _, cx| s.menu_bar_modifiers(e, cx)))
            .on_action(cx.listener(|s, _: &MenuBarMode, w, cx| s.menu_bar_mode(true, w, cx)))
            .on_action(cx.listener(|s, _: &MenuBarF10, w, cx| s.menu_bar_mode(false, w, cx)))
            // The registry's actions with no older home (menus.md 4.10.3).
            .on_action(
                cx.listener(|s, a: &crate::command_keys::RunCommand, w, cx| {
                    s.run_command(a.0, w, cx)
                }),
            )
            .on_action(
                cx.listener(|s, a: &crate::command_keys::KeyCommand, w, cx| {
                    s.key_command(a.0, w, cx)
                }),
            )
            .on_action(cx.listener(|s, _: &super::ReopenTab, w, cx| {
                s.run_command(Command::ReopenTab, w, cx)
            }))
            .on_action(|_: &super::MinimizeWindow, w, _| w.minimize_window())
            .on_action(|_: &super::ZoomWindow, w, _| w.zoom_window())
            .on_action(cx.listener(|s, _: &super::OpenKnowledge, w, cx| {
                s.run_command(Command::OpenKnowledge, w, cx)
            }))
            // Any press: it spoils an `Alt` tap; outside the menu bar it
            // closes the menus, and acts on nothing else while one was open
            // (4.10.7). A wheel spoils the tap too.
            .child(
                gpui::canvas(
                    |_, _, _| {},
                    move |_, _, window, _| {
                        let on_press = shell.clone();
                        window.on_mouse_event(move |e: &MouseDownEvent, phase, _, cx| {
                            if phase != gpui::DispatchPhase::Capture {
                                return;
                            }
                            on_press.update(cx, |s, cx| {
                                let had_open = s.menu_bar.open.is_some();
                                if s.menu_bar.mouse_down(e.position) {
                                    cx.notify();
                                    if had_open {
                                        cx.stop_propagation();
                                    }
                                }
                            });
                        });
                        let on_wheel = shell.clone();
                        window.on_mouse_event(move |_: &gpui::ScrollEvent, phase, _, cx| {
                            if phase == gpui::DispatchPhase::Capture {
                                on_wheel.update(cx, |s, _| s.menu_bar.spoil_tap());
                            }
                        });
                    },
                )
                .absolute()
                .size_0(),
            )
    }

    fn open_by_access(&mut self, id: MenuId, window: &mut Window, cx: &mut Context<Self>) {
        if self.menu_bar_blocked() {
            return;
        }
        self.menu_bar_read(window, cx);
        self.menu_bar.open_access(id);
        cx.notify();
    }

    /// The titles, or the menu button, for the titlebar (4.10.4).
    pub(crate) fn menu_bar_titles(
        &self,
        window: &Window,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        if !self.menu_bar_shown() {
            return None;
        }
        let t = cx.global::<Tokens>().clone();
        let locale = settings::locale(cx);
        let state = &self.menu_bar;
        let active_window = window.is_window_active();
        let underline = state.underlined();
        let record = |at: usize| {
            let titles = state.titles.clone();
            ui::measure(move |bounds, _| {
                let mut titles = titles.borrow_mut();
                if titles.len() <= at {
                    titles.resize(at + 1, Bounds::default());
                }
                titles[at] = bounds;
            })
        };
        if state.folded {
            let open = state.open.is_some_and(|o| o.menu == BUTTON);
            let focused = state.mode == Some(BUTTON);
            let button = ui::ghost_icon_button(
                "menu-bar-button",
                Icon::Menu,
                28.,
                open,
                false,
                active_window,
                &t,
            )
            .relative()
            .child(record(BUTTON))
            .when(focused, |b| b.border(px(2.)).border_color(t.focus_ring))
            .when(!open, |b| {
                b.tooltip(ui::tip_keys(text(locale, Key::MenuButton), vec!["Alt"]))
            })
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|shell, _, window, cx| {
                    window.prevent_default();
                    cx.stop_propagation();
                    if shell.menu_bar.open.is_some_and(|o| o.menu == BUTTON) {
                        shell.menu_bar_close(cx);
                    } else {
                        shell.menu_bar_open_pointer(BUTTON, window, cx);
                    }
                }),
            );
            return Some(button.into_any_element());
        }
        let mut row = div().flex().flex_row().flex_shrink_0().items_center();
        let width = state.titles_width.clone();
        row = row.child(ui::measure(move |bounds, _| {
            width.set(zoom::eff(bounds.size.width));
        }));
        // Open: the snapshot the menu shows; closed: now (the language, the
        // page), never a stale snapshot (4.10.9).
        let titles: Vec<(String, bool)> =
            if state.active() && state.menus.len() == MenuId::ALL.len() {
                state
                    .menus
                    .iter()
                    .map(|m| (m.title.clone(), m.enabled))
                    .collect()
            } else {
                MenuId::ALL
                    .iter()
                    .map(|m| {
                        let on = *m != MenuId::Page || state.page_on;
                        (text(locale, m.title_key(false)), on)
                    })
                    .collect()
            };
        let any_open = state.open.is_some();
        for (at, (title, enabled)) in titles.into_iter().enumerate() {
            let id = MenuId::ALL[at];
            let open = state.open.is_some_and(|o| o.menu == at);
            let focused = state.mode == Some(at);
            let color = if !enabled {
                t.text_disabled
            } else if open || focused {
                t.text_primary
            } else if !active_window {
                t.text_tertiary
            } else {
                t.text_secondary
            };
            let (hover_bg, hover_fg) = (t.fill_hover, t.text_primary);
            let (letter_at, _) = id.access(locale);
            let label = title_text(&title, letter_at, underline);
            row = row.child(
                type_scale::MENU
                    .el()
                    .id(("menu-bar-title", at))
                    .relative()
                    .flex()
                    .items_center()
                    .h(px(28.))
                    .px(px(8.))
                    .rounded(px(RADIUS_SM))
                    .text_color(color)
                    .when(open, |d| d.bg(t.fill_selected))
                    .when(focused, |d| {
                        d.border(px(2.)).border_color(t.focus_ring).px(px(6.))
                    })
                    .when(enabled && !any_open, |d| {
                        d.hover(move |s| s.bg(hover_bg).text_color(hover_fg))
                    })
                    .child(record(at))
                    .children(label)
                    .on_mouse_down(
                        MouseButton::Left,
                        cx.listener(move |shell, _, window, cx| {
                            window.prevent_default();
                            cx.stop_propagation();
                            if shell.menu_bar.open.is_some_and(|o| o.menu == at) {
                                shell.menu_bar_close(cx);
                            } else {
                                shell.menu_bar_open_pointer(at, window, cx);
                            }
                        }),
                    )
                    // With a menu open, the pointer over another title
                    // opens that one, as every menu bar does.
                    .on_hover(cx.listener(move |shell, hovered: &bool, window, cx| {
                        if *hovered
                            && shell
                                .menu_bar
                                .open
                                .is_some_and(|o| o.menu != at && o.menu != BUTTON)
                        {
                            shell.menu_bar_open_pointer(at, window, cx);
                        }
                    })),
            );
        }
        Some(row.into_any_element())
    }

    /// The open menu and its submenu, over everything but dialogs, or
    /// those just closed, fading out.
    pub(crate) fn menu_bar_overlay(
        &mut self,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        let open = &mut self.menu_bar.open;
        self.fades
            .lend(leaving::BAR, open, None, cx, |s: &mut Self| &mut s.fades);
        let overlay = self.menu_bar_layers(window, cx);
        self.fades
            .take_back(leaving::BAR, &mut self.menu_bar.open, None);
        overlay
    }

    fn menu_bar_layers(&self, window: &mut Window, cx: &mut Context<Self>) -> Option<AnyElement> {
        let (open, items) = self.open_items()?;
        // A submenu hangs from the panel and item laid out last frame.
        if open.sub.is_some() && self.menu_bar.panel.get().is_none() {
            window.request_animation_frame();
        }
        let window = &*window;
        let t = cx.global::<Tokens>().clone();
        let locale = settings::locale(cx);
        let titles = self.menu_bar.titles.borrow();
        let title = *titles.get(open.menu)?;
        drop(titles);
        // components-app.md 5, Busy dot: a hidden view that waits.
        let mut busy: Vec<Command> = crate::layout::ViewId::ALL
            .into_iter()
            .filter(|v| self.view_busy_hidden(*v, window, cx))
            .map(Command::ToggleView)
            .collect();
        if busy.contains(&Command::ToggleView(crate::layout::ViewId::Terminal)) {
            busy.push(Command::ToggleTerminal);
        }
        let look = Look {
            busy: &busy,
            header: std::cell::RefCell::new(self.page_glyph(&t, cx)),
            slot: open.menu != BUTTON,
        };
        let focus = window.focused(cx);
        let hint = |command: Command| -> Vec<String> {
            crate::command_keys::hint(command, focus.as_ref(), window, locale)
        };
        // 4.10.5: the item text lines up under the title's text.
        let at = point(
            title.origin.x - px(4.),
            title.origin.y + title.size.height + px(2.),
        );
        let panel_cell = self.menu_bar.panel.clone();
        let item_cells = self.menu_bar.items.clone();
        item_cells
            .borrow_mut()
            .resize(items.len(), Bounds::default());
        let main = self
            .menu_panel(
                "menu-bar-panel",
                &items,
                open.hl,
                open.sub.map(|s| s.at),
                false,
                Some(item_cells),
                &hint,
                &look,
                &t,
                cx,
            )
            .child(ui::measure(move |bounds, _| panel_cell.set(Some(bounds))));
        let mut layers = vec![
            anchored()
                .position(at)
                .snap_to_window_with_margin(px(8.))
                .child(main)
                .into_any_element(),
        ];
        if let Some(s) = open.sub
            && let Some(Entry::Submenu { items: sub, .. }) = items.get(s.at)
            && let (Some(panel), Some(item)) = (
                self.menu_bar.panel.get(),
                self.menu_bar.items.borrow().get(s.at).copied(),
            )
        {
            // Beside its parent, its first item level with it.
            let at = point(
                panel.origin.x + panel.size.width - px(4.),
                item.origin.y - px(5.),
            );
            let sub_cell = self.menu_bar.sub_panel.clone();
            let panel = self
                .menu_panel(
                    "menu-bar-sub",
                    sub,
                    s.hl,
                    None,
                    true,
                    None,
                    &hint,
                    &Look { slot: true, ..look },
                    &t,
                    cx,
                )
                .child(ui::measure(move |bounds, _| sub_cell.set(Some(bounds))));
            layers.push(
                anchored()
                    .position(at)
                    .snap_to_window_with_margin(px(8.))
                    .child(panel)
                    .into_any_element(),
            );
        }
        Some(
            // One fade for as long as a menu is open: another title or a
            // submenu swaps inside it with none (4.10.7, Motion).
            deferred(crate::fade::fade_window(
                "menu-bar-fade",
                self.fades.is_leaving(leaving::BAR),
                div().children(layers),
            ))
            .with_priority(super::OVERLAY_PRIORITY - 1)
            .into_any_element(),
        )
    }

    /// One menu panel (components.md 5, Context menu, with 4.10.5's
    /// additions: width 220 to 360, a 16 leading slot for checks, hints
    /// read from the keymap, submenus with a chevron).
    #[allow(clippy::too_many_arguments)]
    fn menu_panel(
        &self,
        id: &'static str,
        items: &[Entry],
        hl: Option<usize>,
        open_sub: Option<usize>,
        is_sub: bool,
        record: Option<Rc<RefCell<Vec<Bounds<Pixels>>>>>,
        hint: &dyn Fn(Command) -> Vec<String>,
        look: &Look,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> gpui::Stateful<gpui::Div> {
        let mut panel = menu::panel(id, t)
            .relative()
            .min_w(px(220.))
            .max_w(px(360.));
        // The folded menu's list of menus has no checks: no slot.
        let slot = |mark: Mark| -> Option<AnyElement> {
            if !look.slot {
                return None;
            }
            let glyph = match mark {
                Mark::Check => Some(icon(Icon::Check, 16., t.text_secondary).into_any_element()),
                Mark::Dot => Some(
                    div()
                        .size(px(6.))
                        .rounded_full()
                        .bg(t.text_secondary)
                        .into_any_element(),
                ),
                Mark::None => None,
            };
            div()
                .flex_shrink_0()
                .size(px(16.))
                .flex()
                .items_center()
                .justify_center()
                .children(glyph)
                .into_any_element()
                .into()
        };
        for (i, entry) in items.iter().enumerate() {
            let highlighted = hl == Some(i) || open_sub == Some(i);
            let recorder = record.clone().map(|cells| {
                ui::measure(move |bounds, _| {
                    if let Some(cell) = cells.borrow_mut().get_mut(i) {
                        *cell = bounds;
                    }
                })
            });
            match entry {
                Entry::Separator => panel = panel.child(menu::separator(t)),
                // The page's tab glyph in the slot, then "Topic T-3 ...".
                Entry::Header(text) => {
                    let glyph = look.header.borrow_mut().take();
                    panel = panel.child(
                        type_scale::SMALL
                            .el()
                            .h(px(24.))
                            .px(px(8.))
                            .flex()
                            .items_center()
                            .gap(px(8.))
                            .max_w(px(320.))
                            .text_color(t.text_tertiary)
                            .child(
                                div()
                                    .flex_shrink_0()
                                    .size(px(16.))
                                    .flex()
                                    .items_center()
                                    .justify_center()
                                    .children(glyph),
                            )
                            .child(div().min_w_0().truncate().child(text.clone())),
                    )
                }
                Entry::Item {
                    command,
                    label,
                    enabled,
                    mark,
                } => {
                    let keys = hint(*command);
                    let keys: Vec<&str> = keys.iter().map(String::as_str).collect();
                    let trailing =
                        (!keys.is_empty()).then(|| ui::kbd_menu(&keys, t).into_any_element());
                    let command = *command;
                    let badge = look.busy.contains(&command).then(|| {
                        div()
                            .size(px(6.))
                            .rounded_full()
                            .bg(t.accent)
                            .into_any_element()
                    });
                    let row = if *enabled {
                        menu::item_with(
                            (id, i),
                            slot(*mark),
                            label.clone(),
                            badge,
                            trailing,
                            highlighted,
                            command.is_destructive(),
                            t,
                        )
                        .on_click(cx.listener(
                            move |shell, _, window, cx| shell.menu_bar_run(command, window, cx),
                        ))
                    } else {
                        menu::disabled_item_with((id, i), slot(*mark), label.clone(), trailing, t)
                            .when(highlighted, |d| d.bg(t.fill_selected))
                    };
                    panel = panel.child(row.relative().children(recorder).on_hover(cx.listener(
                        move |shell, on: &bool, _, cx| {
                            if *on {
                                shell.menu_bar_hover(i, is_sub, cx)
                            }
                        },
                    )));
                }
                Entry::Submenu {
                    label,
                    enabled,
                    hint: parent_hint,
                    ..
                } => {
                    let mut trailing = div().flex().flex_row().items_center().gap(px(8.));
                    if let Some(c) = parent_hint {
                        let keys = hint(*c);
                        let keys: Vec<&str> = keys.iter().map(String::as_str).collect();
                        if !keys.is_empty() {
                            trailing = trailing.child(ui::kbd_menu(&keys, t));
                        }
                    }
                    trailing = trailing.child(icon(Icon::ChevronRight, 14., t.text_tertiary));
                    let row = if *enabled {
                        menu::item(
                            (id, i),
                            slot(Mark::None),
                            label.clone(),
                            Some(trailing.into_any_element()),
                            highlighted,
                            t,
                        )
                        .on_click(
                            cx.listener(move |shell, _, _, cx| shell.menu_bar_hover(i, is_sub, cx)),
                        )
                    } else {
                        menu::disabled_item_with(
                            (id, i),
                            slot(Mark::None),
                            label.clone(),
                            Some(trailing.into_any_element()),
                            t,
                        )
                        .when(highlighted, |d| d.bg(t.fill_selected))
                    };
                    panel = panel.child(row.relative().children(recorder).on_hover(cx.listener(
                        move |shell, on: &bool, _, cx| {
                            if *on {
                                shell.menu_bar_hover(i, is_sub, cx)
                            }
                        },
                    )));
                }
            }
        }
        panel
    }

    /// The pointer over item `i`: it is highlighted; a submenu opens at
    /// once, and any other item of the menu closes the one open (4.10.5).
    fn menu_bar_hover(&mut self, i: usize, is_sub: bool, cx: &mut Context<Self>) {
        let Some((open, items)) = self.open_items() else {
            return;
        };
        let next = if is_sub {
            Open {
                sub: open.sub.map(|s| Sub { hl: Some(i), ..s }),
                ..open
            }
        } else {
            let sub = match items.get(i) {
                Some(Entry::Submenu { enabled: true, .. }) => Some(Sub { at: i, hl: None }),
                _ => None,
            };
            Open {
                hl: Some(i),
                sub,
                ..open
            }
        };
        if self.menu_bar.open != Some(next) {
            self.menu_bar.open = Some(next);
            cx.notify();
        }
    }
}

impl Shell {
    /// Debug builds, `ACTA_DEV_OVERLAY=menu-bar-*`: once the page has
    /// loaded (3 s), `menu-bar-2` opens View as a click would,
    /// `menu-bar-4-1` Page with its second item highlighted as the pointer
    /// would, `menu-bar-key-2` View as `Alt+V` would, `menu-bar-mode` menu
    /// bar mode, `menu-bar-button` the folded menu.
    #[cfg(debug_assertions)]
    pub(super) fn dev_menu_bar_later(
        &mut self,
        which: &str,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let which = which.to_owned();
        cx.spawn_in(window, async move |shell, cx| {
            cx.background_executor()
                .timer(std::time::Duration::from_millis(3000))
                .await;
            let _ = shell.update_in(cx, |shell, window, cx| {
                shell.dev_menu_bar(&which, window, cx)
            });
        })
        .detach();
    }

    /// Debug builds: the menu bar's captures (`ACTA_DEV_OVERLAY`).
    #[cfg(debug_assertions)]
    pub(super) fn dev_menu_bar(
        &mut self,
        which: &str,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        match which {
            "menu-bar-mode" => self.menu_bar_mode(false, window, cx),
            "menu-bar-button" => self.menu_bar_open(BUTTON, true, window, cx),
            _ if which.starts_with("menu-bar-key-") => {
                let at = which.trim_start_matches("menu-bar-key-").parse::<usize>();
                if let Some(id) = at.ok().and_then(|at| MenuId::ALL.get(at)) {
                    self.open_by_access(*id, window, cx);
                }
            }
            _ => {
                let mut parts = which.trim_start_matches("menu-bar-").split('-');
                if let Some(at) = parts.next().and_then(|n| n.parse::<usize>().ok()) {
                    if self.menu_bar.folded {
                        if let Some(id) = MenuId::ALL.get(at) {
                            self.open_by_access(*id, window, cx);
                        }
                        return;
                    }
                    self.menu_bar_open_pointer(at, window, cx);
                    // `menu-bar-2-4`: the fifth item highlighted, its
                    // submenu open if it has one.
                    if let Some(i) = parts.next().and_then(|n| n.parse::<usize>().ok()) {
                        self.menu_bar_hover(i, false, cx);
                    }
                }
            }
        }
    }
}

/// How an open panel is drawn beyond its items.
struct Look<'a> {
    /// The commands whose hidden view waits (the busy dot).
    busy: &'a [Command],
    /// The page's glyph for the header line, taken once.
    header: RefCell<Option<AnyElement>>,
    /// The 16 check slot (not in the folded menu's list of menus).
    slot: bool,
}

/// The Terminal titlebar toggle and its View item carry the busy dot of a
/// hidden agent browser or Claude Code (no project) (components-app.md 5).
pub(crate) fn busy_terminal(shell: &Shell, window: &Window, cx: &gpui::App) -> bool {
    use crate::layout::ViewId;
    [ViewId::Terminal, ViewId::AgentBrowser, ViewId::FreeClaude]
        .into_iter()
        .any(|v| shell.view_busy_hidden(v, window, cx))
}

/// A title's text, its access key underlined while the keyboard drives
/// the menu bar (4.10.4). One text run either way, so the title keeps its
/// width and kerning when the underline comes and goes.
fn title_text(title: &str, letter_at: usize, underline: bool) -> Vec<AnyElement> {
    let mut text = gpui::StyledText::new(title.to_owned());
    if underline && let Some(range) = access_range(title, letter_at) {
        text = text.with_highlights([(
            range,
            gpui::HighlightStyle {
                underline: Some(gpui::UnderlineStyle {
                    thickness: px(1.),
                    color: None,
                    wavy: false,
                }),
                ..Default::default()
            },
        )]);
    }
    vec![text.into_any_element()]
}

/// The bytes of the `letter_at`th character of `title`.
fn access_range(title: &str, letter_at: usize) -> Option<std::ops::Range<usize>> {
    let (start, c) = title.char_indices().nth(letter_at)?;
    Some(start..start + c.len_utf8())
}

/// The window's room for the breadcrumb, recorded by the titlebar.
pub fn record_room(room: Rc<Cell<f32>>) -> AnyElement {
    ui::measure(move |bounds, _| room.set(zoom::eff(bounds.size.width)))
}

/// Each window's shell sees the keystrokes of its window before any
/// binding does, so menu bar mode owns the keys while it is active.
pub fn intercept(window: &Window, cx: &mut Context<Shell>) -> Subscription {
    let shell = cx.entity().downgrade();
    let handle = window.window_handle();
    cx.intercept_keystrokes(move |e, window, cx| {
        if window.window_handle() != handle {
            return;
        }
        if let Some(shell) = shell.upgrade() {
            shell.update(cx, |shell, cx| {
                shell.menu_bar_key(&e.keystroke, window, cx);
            });
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::{Context as Ctx, PageKind};

    fn ks(s: &'static str) -> Keystroke {
        Keystroke::parse(s).unwrap()
    }

    fn env() -> KeyEnv {
        KeyEnv {
            locale: Locale::En,
            terminal: false,
            blocked: false,
        }
    }

    /// A menu bar with the menus of a topic page read.
    fn bar() -> MenuBarState {
        let ctx = Ctx {
            has_project: true,
            on_topic: true,
            on_record: true,
            page: PageKind::Topic,
            ..Ctx::default()
        };
        MenuBarState {
            menus: crate::menu_bar::build(
                &ctx,
                Some("Topic T-3 Naming".into()),
                Locale::En,
                crate::menu_bar::Platform {
                    macos: false,
                    windows: true,
                },
            ),
            ..MenuBarState::default()
        }
    }

    #[test]
    fn alt_letter_opens_a_menu_but_not_from_a_terminal_and_never_altgr() {
        let mut s = bar();
        assert_eq!(s.key(&ks("alt-f"), &env()), Outcome::Access(MenuId::File));
        assert_eq!(
            s.key(
                &ks("alt-f"),
                &KeyEnv {
                    terminal: true,
                    ..env()
                }
            ),
            Outcome::Pass
        );
        // AltGr arrives as Ctrl+Alt: a French `@` or `{`, never a menu.
        assert_eq!(s.key(&ks("ctrl-alt-e"), &env()), Outcome::Pass);
        assert_eq!(s.key(&ks("alt-shift-f"), &env()), Outcome::Pass);
        // A dialog or another menu is open: nothing opens.
        assert_eq!(
            s.key(
                &ks("alt-f"),
                &KeyEnv {
                    blocked: true,
                    ..env()
                }
            ),
            Outcome::Pass
        );
        // Closed, plain keys are the page's.
        assert_eq!(s.key(&ks("down"), &env()), Outcome::Pass);
        assert_eq!(s.key(&ks("alt"), &env()), Outcome::Pass);
    }

    #[test]
    fn menu_bar_mode_takes_every_key() {
        let mut s = bar();
        s.mode = Some(0);
        assert_eq!(s.key(&ks("x"), &env()), Outcome::Swallow);
        assert_eq!(s.key(&ks("ctrl-z"), &env()), Outcome::Swallow);
        assert_eq!(s.key(&ks("right"), &env()), Outcome::Swallow);
        assert_eq!(s.mode, Some(1));
        assert_eq!(s.key(&ks("left"), &env()), Outcome::Swallow);
        assert_eq!(s.key(&ks("left"), &env()), Outcome::Swallow);
        assert_eq!(s.mode, Some(6), "wraps");
        assert_eq!(s.key(&ks("v"), &env()), Outcome::Access(MenuId::View));
        assert_eq!(
            s.key(&ks("down"), &env()),
            Outcome::Open {
                menu: 6,
                highlight: true
            }
        );
        // The terminal's Alt+letter is the menu bar's while it is active.
        assert_eq!(
            s.key(
                &ks("alt-g"),
                &KeyEnv {
                    terminal: true,
                    ..env()
                }
            ),
            Outcome::Access(MenuId::Go)
        );
        assert_eq!(s.key(&ks("f10"), &env()), Outcome::Close);
        assert_eq!(s.key(&ks("escape"), &env()), Outcome::Close);
    }

    #[test]
    fn escape_closes_one_level_at_a_time() {
        let mut s = bar();
        s.open_menu(2, true);
        let items = panel_items(&s, 2);
        let theme = items
            .iter()
            .position(|e| matches!(e, Entry::Submenu { enabled: true, .. }))
            .expect("View has a submenu");
        s.open.as_mut().unwrap().hl = Some(theme);
        assert_eq!(s.key(&ks("right"), &env()), Outcome::Swallow);
        assert!(s.open.unwrap().sub.is_some_and(|sub| sub.hl.is_some()));
        assert_eq!(s.key(&ks("escape"), &env()), Outcome::Swallow);
        assert!(s.open.is_some_and(|o| o.sub.is_none()));
        assert_eq!(s.key(&ks("escape"), &env()), Outcome::Swallow);
        assert!(s.open.is_none());
        assert_eq!(s.mode, Some(2));
        assert_eq!(s.key(&ks("escape"), &env()), Outcome::Close);
    }

    #[test]
    fn enter_runs_an_enabled_item_and_nothing_on_a_disabled_one() {
        let mut s = bar();
        s.open_menu(0, true);
        let items = panel_items(&s, 0);
        let first = s.open.unwrap().hl.unwrap();
        match &items[first] {
            Entry::Item {
                command,
                enabled: true,
                ..
            } => assert_eq!(s.key(&ks("enter"), &env()), Outcome::Run(*command)),
            other => panic!("{other:?}"),
        }
        if let Some(off) = items.iter().position(|e| e.is_stop() && !e.enabled()) {
            s.open.as_mut().unwrap().hl = Some(off);
            assert_eq!(s.key(&ks("enter"), &env()), Outcome::Swallow);
            assert!(s.open.is_some(), "the menu stays");
        }
    }

    #[test]
    fn a_press_outside_closes_and_a_press_on_a_title_does_not() {
        let mut s = bar();
        let title = Bounds::new(point(px(40.), px(4.)), gpui::size(px(30.), px(28.)));
        s.titles.borrow_mut().push(title);
        s.open_menu(0, false);
        assert!(!s.mouse_down(point(px(50.), px(10.))));
        assert!(s.open.is_some());
        assert!(s.mouse_down(point(px(600.), px(400.))));
        assert!(!s.active());
        // Menu bar mode closes the same way.
        s.mode = Some(0);
        assert!(s.mouse_down(point(px(600.), px(400.))));
        assert!(!s.active());
    }

    #[test]
    fn the_access_key_is_one_character_of_the_title() {
        assert_eq!(access_range("File", 0), Some(0..1));
        assert_eq!(access_range("Édition", 0), Some(0..2));
        assert_eq!(access_range("Aller", 1), Some(1..2));
        assert_eq!(access_range("Aide", 9), None);
    }

    #[test]
    fn access_keys_are_underlined_only_from_the_keyboard() {
        let mut s = bar();
        assert!(!s.underlined(), "never at rest");
        // A menu opened with the pointer: no underline.
        s.open_pointer(2);
        assert!(!s.underlined());
        s.close();
        // `Alt` held: underlined, gone with its release.
        s.alt_changed(true);
        assert!(s.underlined());
        s.alt_changed(false);
        assert!(!s.underlined());
        // An `Alt` tap or `F10`: menu bar mode underlines, and so does the
        // menu it opens with `Down` (Alt is up by then).
        s.enter_mode(0);
        assert!(s.underlined());
        let Outcome::Open { menu, highlight } = s.key(&ks("down"), &env()) else {
            panic!("Down opens the focused title");
        };
        s.open_menu(menu, highlight);
        assert!(s.open.is_some() && s.underlined());
        // `Right` to the next menu stays a keyboard menu.
        let Outcome::Open { menu, highlight } = s.key(&ks("right"), &env()) else {
            panic!("Right moves to the next menu");
        };
        s.open_menu(menu, highlight);
        assert!(s.underlined());
        // A click on a title while the keyboard drives the bar opens that
        // menu as the pointer's: the underlines go (4.10.4).
        s.open_pointer(3);
        assert_eq!(s.open.map(|o| o.menu), Some(3));
        assert!(!s.underlined());
        // The keyboard then moving to the next menu turns them on, as
        // native menus do; the pointer opening one turns them off again.
        let Outcome::Open { menu, highlight } = s.key(&ks("right"), &env()) else {
            panic!("Right moves to the next menu");
        };
        s.open_menu(menu, highlight);
        assert_eq!(s.open.map(|o| o.menu), Some(4));
        assert!(s.underlined());
        s.open_pointer(3);
        assert!(!s.underlined());
        assert_eq!(s.key(&ks("down"), &env()), Outcome::Swallow);
        assert!(s.underlined(), "any key in the menu");
        s.open_pointer(3);
        // `Esc` from a pointer menu leaves it for menu bar mode: underlined.
        assert_eq!(s.key(&ks("escape"), &env()), Outcome::Swallow);
        assert_eq!(s.mode, Some(3));
        assert!(s.underlined());
        s.close();
        assert!(!s.underlined());
        // `Alt+letter`, once `Alt` is up, keeps them in the menu it opened.
        s.open_access(MenuId::Edit);
        assert!(s.underlined());
        // Folded: the same through the menu button.
        s.close();
        s.folded = true;
        s.open_access(MenuId::View);
        assert!(s.underlined());
        s.close();
        s.open_pointer(BUTTON);
        assert!(!s.underlined());
    }

    #[test]
    fn an_alt_tap_counts_only_when_nothing_came_between() {
        let mut s = MenuBarState::default();
        s.alt_changed(true);
        s.alt_changed(false);
        assert!(s.take_tap());
        assert!(!s.take_tap(), "used once");
        // Alt+click, Alt+wheel: no tap.
        s.alt_changed(true);
        s.mouse_down(point(px(1.), px(1.)));
        s.alt_changed(false);
        assert!(!s.take_tap());
        // Two taps in a row, with no release reported between them (GPUI
        // stops the tap's event at the action): `menu_bar_mode` reports
        // the release itself, and both count.
        s.alt_changed(true);
        assert_eq!(s.tap(), (true, true));
        assert!(!s.alt_held, "the tap releases Alt");
        s.alt_changed(true);
        assert_eq!(s.tap(), (true, true), "the second tap counts");
        // Spoiled (Alt+click), then a clean tap: Alt is not left stuck.
        s.alt_changed(true);
        s.spoil_tap();
        assert_eq!(s.tap(), (false, true));
        assert!(!s.alt_held);
        s.alt_changed(true);
        assert_eq!(s.tap(), (true, true));
        // Alt+Tab: the window's activation spoils it.
        s.alt_changed(true);
        s.spoil_tap();
        s.alt_changed(false);
        assert!(!s.take_tap());
    }

    fn item(label: &str, enabled: bool) -> Entry {
        Entry::Item {
            command: Command::Search,
            label: label.into(),
            enabled,
            mark: Mark::None,
        }
    }

    #[test]
    fn the_keyboard_stops_on_disabled_items_and_skips_separators() {
        let items = vec![
            Entry::Header("Topic".into()),
            Entry::Separator,
            item("Set due date", true),
            item("Clear due date", false),
            Entry::Separator,
            item("Copy id", true),
        ];
        assert_eq!(step(&items, None, 1), Some(2));
        assert_eq!(step(&items, Some(2), 1), Some(3), "disabled is a stop");
        assert_eq!(step(&items, Some(3), 1), Some(5), "separator skipped");
        assert_eq!(step(&items, Some(5), 1), Some(2), "wraps, header skipped");
        assert_eq!(step(&items, Some(2), -1), Some(5));
        assert_eq!(step(&items, None, -1), Some(5));
        assert_eq!(step(&[Entry::Separator], None, 1), None);
    }

    #[test]
    fn type_ahead_finds_the_next_item_by_its_first_letter() {
        let items = vec![item("Copy", true), item("Cut", true), item("Paste", true)];
        assert_eq!(type_ahead(&items, None, "c"), Some(0));
        assert_eq!(type_ahead(&items, Some(0), "c"), Some(1));
        assert_eq!(type_ahead(&items, Some(1), "C"), Some(0));
        assert_eq!(type_ahead(&items, None, "x"), None);
    }

    #[test]
    fn the_titles_fold_under_240_of_breadcrumb_and_come_back_with_room() {
        let mut s = MenuBarState::default();
        s.titles_width.set(284.);
        s.room.set(600.);
        assert!(!s.update_fold(28.));
        s.room.set(200.);
        assert!(s.update_fold(28.) && s.folded);
        // Folded, the titles' room came back but not enough for them.
        s.room.set(400.);
        assert!(!s.update_fold(28.) && s.folded);
        s.room.set(600.);
        assert!(s.update_fold(28.) && !s.folded);
    }

    #[test]
    fn alt_alone_and_f10_enter_the_menu_bar_but_f10_not_from_a_terminal() {
        let keymap = gpui::Keymap::new(bindings());
        let at = |key: &'static str, ctx: &[&str]| {
            let stack: Vec<gpui::KeyContext> = ctx
                .iter()
                .map(|c| gpui::KeyContext::parse(c).unwrap())
                .collect();
            let (b, _) = keymap.bindings_for_input(&[gpui::Keystroke::parse(key).unwrap()], &stack);
            !b.is_empty()
        };
        assert!(at("alt", &["Workbench"]));
        assert!(at("f10", &["Workbench"]));
        assert!(!at("f10", &["Workbench", "Terminal"]));
        assert!(at("alt", &["Workbench", "Terminal"]));
    }
}
