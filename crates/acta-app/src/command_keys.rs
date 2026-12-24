//! The registry's link to GPUI (docs/design/menus.md 4.10.3): the action
//! each command dispatches, its shortcut hint read from the keymap, and the
//! macOS menu bar built from the same menus Windows and Linux draw.
//!
//! A hint is never written by hand: it is the first binding of the
//! command's action valid where the command will run (the focus captured
//! when the menu or the palette opened), formatted by the kbd rules
//! (components.md 5). A command with no binding there shows none.

use gpui::{Action, FocusHandle, KeyBinding, KeybindingKeystroke, Window};

use crate::commands::{Command, FocusArea};
use crate::i18n::{KeyName, Locale};
use crate::layout::ViewId;
use crate::menu_bar::{BarMenu, Entry, Mark};
use crate::shell;

/// A menu item that runs a registry command (menus.md 4.10.5): the action
/// of every item with no binding of its own, and on macOS of every item
/// whose keys are all scoped to a context (those must not become native
/// key equivalents). It is bound to no key.
#[derive(Clone, PartialEq, gpui::Action)]
#[action(namespace = acta, no_json)]
pub struct RunCommand(pub Command);

/// A macOS menu item that does not apply now: no view listens to it, so
/// the system's validation (GPUI asks whether the action is available)
/// shows it disabled.
#[derive(Clone, PartialEq, gpui::Action)]
#[action(namespace = acta, no_json)]
pub struct MenuOff(pub Command);

/// The actions a command's keys dispatch, the one whose keymap entry names
/// its hint first. Empty for a command with no key.
pub fn actions(command: Command) -> Vec<Box<dyn Action>> {
    use crate::md_editor as md;
    use acta_editor::{ListKind, Mark as M};
    use acta_ui::component::input as edit;
    let one = |a: Box<dyn Action>| vec![a];
    match command {
        Command::Search => one(Box::new(shell::OpenPalette)),
        Command::GoTopic => one(Box::new(shell::GoToTopic)),
        Command::SwitchProject => one(Box::new(shell::SwitchProject)),
        Command::NewTopic => one(Box::new(shell::NewTopic)),
        Command::Capture => one(Box::new(shell::CaptureNote)),
        Command::GoInbox => one(Box::new(shell::GoInbox)),
        Command::GoKnowledge => one(Box::new(shell::GoKnowledge)),
        Command::OpenKnowledge => one(Box::new(shell::OpenKnowledge)),
        Command::GoHeading => one(Box::new(shell::GoToHeading)),
        Command::Back => one(Box::new(shell::Back)),
        Command::Forward => one(Box::new(shell::Forward)),
        // Acta's undo, then a field's or an editor's (6.4).
        Command::Undo => vec![Box::new(shell::Undo), Box::new(edit::Undo)],
        Command::Redo => vec![Box::new(shell::Redo), Box::new(edit::Redo)],
        Command::ToggleSidebar => one(Box::new(shell::ToggleSidebar)),
        Command::ToggleRight => one(Box::new(shell::ToggleRight)),
        Command::ToggleBottom => one(Box::new(shell::ToggleBottom)),
        Command::ToggleTerminal => one(Box::new(shell::ToggleTerminal)),
        Command::ToggleFiles => one(Box::new(shell::ToggleFiles)),
        Command::ToggleCommits => one(Box::new(shell::ToggleCommits)),
        #[cfg(windows)]
        Command::ToggleChat => one(Box::new(shell::ToggleChat)),
        // macOS and Linux: Mod+Shift+H opens claude.ai in the browser.
        #[cfg(not(windows))]
        Command::ChatBrowser => one(Box::new(shell::ToggleChat)),
        Command::ToggleView(ViewId::FreeClaude) => one(Box::new(shell::ToggleFreeClaude)),
        Command::SplitRight => one(Box::new(shell::SplitRight)),
        Command::NextArea => one(Box::new(shell::NextArea)),
        Command::PreviousArea => one(Box::new(shell::PreviousArea)),
        Command::Zoom => one(Box::new(shell::ZoomArea)),
        Command::ClaudeStart => one(Box::new(shell::StartClaudeHere)),
        Command::Settings => one(Box::new(shell::OpenSettings)),
        Command::Shortcuts => one(Box::new(shell::OpenShortcuts)),
        Command::CloseTab => one(Box::new(shell::CloseTab)),
        Command::ReopenTab => one(Box::new(shell::ReopenTab)),
        Command::NextTab => one(Box::new(shell::NextTab)),
        Command::PreviousTab => one(Box::new(shell::PreviousTab)),
        Command::ZoomIn => one(Box::new(shell::ZoomIn)),
        Command::ZoomOut => one(Box::new(shell::ZoomOut)),
        Command::ZoomReset => one(Box::new(shell::ZoomReset)),
        Command::SectionsCollapse => one(Box::new(shell::CollapseSections)),
        Command::SectionsExpand => one(Box::new(shell::ExpandSections)),
        Command::TerminalLarger => one(Box::new(acta_terminal::view::IncreaseTextSize)),
        Command::TerminalSmaller => one(Box::new(acta_terminal::view::DecreaseTextSize)),
        Command::Focus(FocusArea::Projects) => one(Box::new(shell::FocusSidebar)),
        Command::Focus(FocusArea::Page) => one(Box::new(shell::FocusPage)),
        Command::Focus(FocusArea::Terminal) => one(Box::new(shell::FocusTerminal)),
        Command::Focus(FocusArea::Chat) => one(Box::new(shell::FocusChat)),
        Command::Quit => one(Box::new(shell::QuitActa)),
        Command::Trash => one(Box::new(shell::OpenTrash)),
        Command::Export => one(Box::new(shell::ExportData)),
        Command::Import => one(Box::new(shell::ImportData)),
        Command::Snapshot => one(Box::new(shell::RestoreSnapshot)),
        Command::SetUpClaude => one(Box::new(shell::SetUpClaude)),
        Command::SetStatus(_) => one(Box::new(crate::record_page::OpenStatusMenu)),
        Command::SetDue => one(Box::new(crate::record_page::OpenDuePicker)),
        Command::Rename => one(Box::new(crate::record_page::EditTitle)),
        Command::ReportSet => one(Box::new(crate::record_page::questions::OpenReportTo)),
        Command::Delete => one(Box::new(shell::TreeDelete)),
        Command::Cut => vec![Box::new(edit::Cut), Box::new(md::Cut)],
        Command::Copy => vec![Box::new(edit::Copy), Box::new(md::Copy)],
        Command::Paste => vec![Box::new(edit::Paste), Box::new(md::Paste)],
        Command::SelectAll => vec![Box::new(edit::SelectAll), Box::new(md::SelectAll)],
        Command::MdSource(_) => one(Box::new(md::ToggleSource)),
        Command::Md(f) => {
            use md::Format as F;
            let a: Box<dyn Action> = match f {
                F::Mark(M::Bold) => Box::new(md::Bold),
                F::Mark(M::Italic) => Box::new(md::Italic),
                F::Mark(M::Code) => Box::new(md::InlineCode),
                F::Mark(M::Strike) => Box::new(md::Strike),
                F::Link => Box::new(md::Link),
                F::Heading(1) => Box::new(md::Heading1),
                F::Heading(2) => Box::new(md::Heading2),
                F::Heading(3) => Box::new(md::Heading3),
                F::Heading(_) => Box::new(md::TextBlock),
                F::List(ListKind::Bulleted) => Box::new(md::Bullets),
                F::List(ListKind::Numbered) => Box::new(md::Numbers),
                F::List(ListKind::Task) => Box::new(md::Tasks),
                F::Quote => Box::new(md::Quote),
                F::PastePlain => Box::new(md::PastePlain),
                F::Cut => Box::new(md::Cut),
                F::Copy => Box::new(md::Copy),
                F::Paste => Box::new(md::Paste),
                F::Source => Box::new(md::ToggleSource),
            };
            vec![a]
        }
        _ => Vec::new(),
    }
}

/// The keys of a command that a row's key handler reads instead of the
/// keymap (the rows of questions, folders, files and the trash, the
/// editors' attach and dictation keys): written once here until those
/// handlers become key bindings.
fn handler_keys(command: Command, locale: Locale, macos: bool) -> Vec<String> {
    use crate::commands::{
        FolderCommand as F, QuestionCommand as Q, TranscriptCommand as R, VaultCommand as V,
    };
    let m = KeyName::Mod.label(locale, macos);
    let shift = KeyName::Shift.label(locale, macos);
    let alt = KeyName::Alt.label(locale, macos);
    let delete = KeyName::Delete.label(locale, macos);
    let keys: Vec<&str> = match command {
        Command::Attach => vec![m, shift, "A"],
        Command::Dictate | Command::DictateStop => vec![m, shift, "Space"],
        Command::TrashRestore => vec!["R"],
        Command::TrashDelete => vec![delete],
        Command::KbVerify => vec!["V"],
        Command::MoveTo => vec!["M"],
        Command::Question(Q::Answer) => vec!["A"],
        Command::Question(Q::Edit) => vec!["E"],
        Command::Question(Q::Date) => vec!["D"],
        Command::Question(Q::Move) => vec!["M"],
        Command::Question(Q::Delete) => vec![delete],
        Command::Folder(F::Active) => vec!["Space"],
        Command::Folder(F::Settings) => vec!["F2"],
        Command::Folder(F::Up) => vec![alt, "\u{2191}"],
        Command::Folder(F::Down) => vec![alt, "\u{2193}"],
        Command::Folder(F::Other) => vec!["E"],
        Command::Folder(F::Copy) => vec![m, "C"],
        Command::Folder(F::Remove(_)) => vec![delete],
        Command::Contact(crate::commands::ContactCommand::Rename) => vec!["F2"],
        Command::Contact(crate::commands::ContactCommand::Move) => vec!["M"],
        Command::VaultEntry(V::CopyMain(_)) => vec![m, "C"],
        Command::VaultEntry(V::CopyUsername) => vec![m, shift, "C"],
        Command::VaultEntry(V::Rename) => vec!["F2"],
        Command::VaultEntry(V::Move) => vec!["M"],
        Command::VaultEntry(V::Delete) => vec![delete],
        Command::Transcript(R::Rename) => vec!["F2"],
        Command::Transcript(R::Date) => vec!["D"],
        Command::Transcript(R::AddPerson) => vec!["P"],
        Command::Transcript(R::CopyCommand) => vec!["C"],
        Command::Transcript(R::Delete) => vec![delete],
        _ => Vec::new(),
    };
    keys.into_iter().map(str::to_owned).collect()
}

/// One keystroke as kbd keys (components.md 5, kbd): the modifiers in the
/// platform's order, then the key.
pub fn keystroke_keys(ks: &KeybindingKeystroke, locale: Locale, macos: bool) -> Vec<String> {
    let mods = ks.modifiers();
    let mut out: Vec<String> = Vec::new();
    let name = |k: KeyName| k.label(locale, macos).to_owned();
    if mods.platform {
        out.push(name(KeyName::Mod));
    }
    if mods.control {
        out.push(name(KeyName::Ctrl));
    }
    if mods.alt {
        out.push(name(KeyName::Alt));
    }
    if mods.shift {
        out.push(name(KeyName::Shift));
    }
    out.push(key_name(ks.key(), locale, macos));
    out
}

fn key_name(key: &str, locale: Locale, macos: bool) -> String {
    let named = |k: KeyName| k.label(locale, macos).to_owned();
    match key {
        "left" => "\u{2190}".into(),
        "right" => "\u{2192}".into(),
        "up" => "\u{2191}".into(),
        "down" => "\u{2193}".into(),
        "enter" => named(KeyName::Enter),
        "escape" => named(KeyName::Esc),
        "delete" => named(KeyName::Delete),
        "backspace" if macos => "\u{232b}".into(),
        "backspace" => "Backspace".into(),
        "tab" => named(KeyName::Tab),
        "space" => "Space".into(),
        "home" => "Home".into(),
        "end" => "End".into(),
        "pageup" => "PgUp".into(),
        "pagedown" => "PgDn".into(),
        k if k.len() == 1 => k.to_uppercase(),
        // F1 to F12.
        k if k.starts_with('f') && k[1..].chars().all(|c| c.is_ascii_digit()) => k.to_uppercase(),
        k => k.to_owned(),
    }
}

/// The hint of `command` where it will run: the first binding of its
/// actions valid for `focus` (else the window's focus), formatted.
pub fn hint(
    command: Command,
    focus: Option<&FocusHandle>,
    window: &Window,
    locale: Locale,
) -> Vec<String> {
    let macos = cfg!(target_os = "macos");
    for action in actions(command) {
        let bindings = match focus {
            Some(focus) => window.bindings_for_action_in(action.as_ref(), focus),
            None => window.bindings_for_action(action.as_ref()),
        };
        if let Some(binding) = bindings.first()
            && let [ks] = binding.keystrokes()
        {
            return keystroke_keys(ks, locale, macos);
        }
    }
    handler_keys(command, locale, macos)
}

/// The action a macOS menu item dispatches (menus.md 4.10.5): the
/// command's own when every one of its bindings has no context (so the
/// system shows its key and the key cannot fire the item from a place it
/// was not meant for), else [`RunCommand`].
pub fn menu_action(command: Command, bindings: &[KeyBinding]) -> Box<dyn Action> {
    if let Some(action) = actions(command).into_iter().next() {
        let own: Vec<&KeyBinding> = bindings
            .iter()
            .filter(|b| b.action().partial_eq(action.as_ref()))
            .collect();
        if !own.is_empty() && own.iter().all(|b| b.predicate().is_none()) {
            return action;
        }
    }
    Box::new(RunCommand(command))
}

/// The macOS menu bar from `menus` (menus.md 4.10.5): the app menu first,
/// Edit's clipboard items as the system's actions (they reach the first
/// responder, which the web views need), and Window before Help.
pub fn gpui_menus(menus: &[BarMenu], bindings: &[KeyBinding], locale: Locale) -> Vec<gpui::Menu> {
    use crate::i18n::{Key, text};
    use gpui::{Menu, MenuItem, OsAction, SystemMenuType};
    let item = |command: Command, label: &str, enabled: bool, mark: Mark| -> MenuItem {
        let os = match command {
            // Undo and Redo are not the system's: GPUI sends those to its
            // own handler, never the first responder, so they would only
            // turn a scoped `Cmd+Z` into a menu key. They run Acta's.
            Command::Cut => Some(OsAction::Cut),
            Command::Copy => Some(OsAction::Copy),
            Command::Paste => Some(OsAction::Paste),
            Command::SelectAll => Some(OsAction::SelectAll),
            _ => None,
        };
        // The system's Edit items stay on whatever Acta thinks: the first
        // responder (a web view, a field) validates them itself.
        if !enabled && os.is_none() {
            return MenuItem::action(label.to_owned(), MenuOff(command));
        }
        let action = match (os, actions(command).into_iter().next()) {
            // The system's items keep their key (Cmd+C reaches the web
            // view through the menu); their actions are the fields'.
            (Some(_), Some(action)) => action,
            _ => menu_action(command, bindings),
        };
        MenuItem::Action {
            name: label.to_owned().into(),
            action,
            os_action: os,
            checked: mark != Mark::None,
            disabled: false,
        }
    };
    fn items(
        entries: &[Entry],
        item: &dyn Fn(Command, &str, bool, Mark) -> MenuItem,
    ) -> Vec<MenuItem> {
        entries
            .iter()
            .map(|e| match e {
                Entry::Item {
                    command,
                    label,
                    enabled,
                    mark,
                } => item(*command, label, *enabled, *mark),
                Entry::Submenu {
                    label,
                    items: sub,
                    enabled,
                    ..
                } => MenuItem::submenu(
                    Menu::new(label.clone())
                        .items(items(sub, item))
                        .disabled(!enabled),
                ),
                // The header is a disabled line naming the target.
                Entry::Header(text) => MenuItem::action(text.clone(), MenuOff(Command::Search)),
                Entry::Separator => MenuItem::separator(),
            })
            .collect()
    }
    let t = |k: Key| text(locale, k);
    let app = Menu::new(acta_core::APP_NAME).items([
        MenuItem::action(t(Key::CmdAbout), RunCommand(Command::About)),
        MenuItem::separator(),
        MenuItem::action(t(Key::MenuAppSettings), shell::OpenSettings),
        MenuItem::separator(),
        MenuItem::os_submenu(t(Key::MenuAppServices), SystemMenuType::Services),
        MenuItem::separator(),
        MenuItem::action(t(Key::MenuAppHide), shell::HideActa),
        MenuItem::action(t(Key::MenuAppHideOthers), shell::HideOthers),
        MenuItem::action(t(Key::MenuAppShowAll), shell::ShowAll),
        MenuItem::separator(),
        MenuItem::action(t(Key::CmdQuit), shell::QuitActa),
    ]);
    let window = Menu::new(t(Key::MenuWindow)).items([
        MenuItem::action(t(Key::MenuWindowMinimize), shell::MinimizeWindow),
        MenuItem::action(t(Key::MenuWindowZoom), shell::ZoomWindow),
    ]);
    let mut out = vec![app];
    for menu in menus {
        if menu.id == crate::commands::MenuId::Help {
            out.push(window.clone_menu());
        }
        out.push(
            Menu::new(menu.title.clone())
                .items(items(&menu.items, &item))
                .disabled(!menu.enabled),
        );
    }
    out
}

/// `gpui::Menu` is not `Clone`; the Window menu is built once.
trait CloneMenu {
    fn clone_menu(&self) -> gpui::Menu;
}

impl CloneMenu for gpui::Menu {
    fn clone_menu(&self) -> gpui::Menu {
        let items = self
            .items
            .iter()
            .map(|i| match i {
                gpui::MenuItem::Action {
                    name,
                    action,
                    os_action,
                    checked,
                    disabled,
                } => gpui::MenuItem::Action {
                    name: name.clone(),
                    action: action.boxed_clone(),
                    os_action: *os_action,
                    checked: *checked,
                    disabled: *disabled,
                },
                _ => gpui::MenuItem::separator(),
            })
            .collect::<Vec<_>>();
        gpui::Menu::new(self.name.clone()).items(items)
    }
}

/// Every command of the registry, as far as a full context lists it, in
/// the palette's order then the menus', without repeats.
pub fn every() -> Vec<Command> {
    use crate::commands::{Context, PageKind};
    use crate::menu_bar::{self, Platform};
    let mut views = [None; ViewId::ALL.len()];
    for v in ViewId::ALL {
        views[v as usize] = Some(crate::commands::ViewState {
            place: None,
            visible: false,
            can_split: true,
        });
    }
    let ctx = Context {
        has_project: true,
        on_topic: true,
        on_record: true,
        transcript_add: true,
        on_doc: true,
        can_back: true,
        can_forward: true,
        tabs: true,
        closed_tab: true,
        views,
        groups: 2,
        can_split_right: true,
        can_split_down: true,
        layout_undo: true,
        due: Some(true),
        overview: Some(false),
        folds: (true, true),
        report: Some((true, false)),
        attach: true,
        dictate: true,
        md_editor: Some(false),
        tools: crate::commands::ToolCommands {
            claude_start: true,
            claude_restart: true,
            free_new: true,
            browser_devtools: true,
        },
        dictating: true,
        trash: Some(crate::commands::TrashCommands {
            restore: true,
            delete: true,
            empty: true,
        }),
        files: Some((false, true)),
        repo: crate::repo_commands::RepoContext {
            folders: true,
            changed_only: Some(false),
            file: Some(crate::repo_commands::FocusedFile {
                changed: true,
                exists: true,
                repo: true,
                viewer: true,
                ..Default::default()
            }),
            find: true,
            source: Some(false),
            ..Default::default()
        },
        vscode: true,
        edit: crate::commands::EditTargets {
            rename: true,
            move_to: true,
            delete: true,
            text: true,
            selection: true,
            undo: true,
            redo: true,
        },
        page: PageKind::Topic,
        ..Context::default()
    };
    let mut all = Command::available(ctx);
    for platform in [
        Platform {
            macos: false,
            windows: true,
        },
        Platform {
            macos: true,
            windows: false,
        },
    ] {
        all.extend(menu_bar::commands(&menu_bar::build(
            &ctx,
            None,
            Locale::En,
            platform,
        )));
    }
    let mut seen = Vec::new();
    for c in all {
        if !seen.contains(&c) {
            seen.push(c);
        }
    }
    seen
}

/// Every key of `command` in `bindings` (the shortcuts page shows the
/// alternatives too), in the keymap's order, as kbd keys.
pub fn all_keys(
    command: Command,
    bindings: &[KeyBinding],
    locale: Locale,
    macos: bool,
) -> Vec<Vec<String>> {
    let mut out: Vec<Vec<String>> = Vec::new();
    for action in actions(command) {
        for b in bindings {
            if b.action().partial_eq(action.as_ref())
                && let [ks] = b.keystrokes()
            {
                let keys = keystroke_keys(ks, locale, macos);
                if !out.contains(&keys) {
                    out.push(keys);
                }
            }
        }
    }
    if out.is_empty() {
        let keys = handler_keys(command, locale, macos);
        if !keys.is_empty() {
            out.push(keys);
        }
    }
    out
}

/// The first key of `command` in the keymap of macOS (`macos`) or
/// Windows and Linux: what the registry's tests compare.
#[cfg(test)]
pub fn first_keys(command: Command, locale: Locale, macos: bool) -> Vec<String> {
    let mut bindings = shell::key_bindings_for(macos);
    bindings.extend(crate::md_editor::bindings(macos));
    all_keys(command, &bindings, locale, macos)
        .into_iter()
        .next()
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::{Context, PageKind};
    use crate::menu_bar::{self, Platform};

    /// The actions bound to keys that are navigation inside a list, a
    /// field, a picker or a drag (4.10.3: arrows, Home, End, Esc, Tab,
    /// type-ahead), or keys of the editor's own caret: no menu names them.
    const NAVIGATION: &[&str] = &[
        "acta::TreeUp",
        "acta::TreeDown",
        "acta::TreeLeft",
        "acta::TreeRight",
        "acta::TreeOpen",
        "acta::TreeOpenTab",
        "acta::TreeMoveUp",
        "acta::TreeMoveDown",
        "acta::TreeHome",
        "acta::TreeEnd",
        "acta::DismissSidebar",
        "acta::CancelDrag",
        "acta::FocusNext",
        "acta::FocusPrevious",
        "acta::NextInstance",
        "acta::PreviousInstance",
        "acta_dialog::CancelDialog",
        "acta_menu_bar::MenuBarMode",
        "acta_menu_bar::MenuBarF10",
        "input::Escape",
        // The macOS app and Window menus, outside the seven.
        "acta::HideActa",
        "acta::HideOthers",
        "acta::MinimizeWindow",
    ];

    /// The editor's caret and editing keys: typing, not commands. Every
    /// other editor key (formats, clipboard, source, save) must reach the
    /// registry.
    const CARET: &[&str] = &[
        "MoveLeft",
        "MoveRight",
        "MoveUp",
        "MoveDown",
        "SelectLeft",
        "SelectRight",
        "SelectUp",
        "SelectDown",
        "WordLeft",
        "WordRight",
        "SelectWordLeft",
        "SelectWordRight",
        "LineStart",
        "LineEnd",
        "SelectLineStart",
        "SelectLineEnd",
        "TextStart",
        "TextEnd",
        "SelectTextStart",
        "SelectTextEnd",
        "PageUp",
        "PageDown",
        "SelectPageUp",
        "SelectPageDown",
        "Backspace",
        "Delete",
        "DeleteWordLeft",
        "DeleteWordRight",
        "NewParagraph",
        "LineBreak",
        "IndentItem",
        "OutdentItem",
        // The editor's own keys of 4.10.6 rule 3, listed under Editors
        // on the shortcuts page: commit (`Mod+Enter`) and its menu.
        "Save",
        "ContextMenu",
    ];

    fn reachable(binding: &KeyBinding, commands: &[Command]) -> bool {
        let action = binding.action();
        let name = action.name();
        name.starts_with("acta_due::")
            || name
                .strip_prefix("md_editor::")
                .is_some_and(|n| CARET.contains(&n))
            || NAVIGATION.contains(&name)
            || commands
                .iter()
                .any(|c| actions(*c).iter().any(|a| a.partial_eq(action)))
    }

    #[test]
    fn every_key_binding_reaches_a_registry_entry() {
        let commands = every();
        for mac in [false, true] {
            for binding in shell::key_bindings_for(mac) {
                assert!(
                    reachable(&binding, &commands),
                    "{} (mac: {mac}) has no registry entry",
                    binding.action().name()
                );
            }
        }
        for mac in [false, true] {
            for binding in crate::md_editor::bindings(mac) {
                assert!(
                    reachable(&binding, &commands),
                    "{} (mac: {mac}) has no registry entry",
                    binding.action().name()
                );
            }
        }
    }

    #[test]
    fn every_menu_item_is_a_registry_command_with_a_label_in_both_languages() {
        for command in every() {
            if !matches!(command.home(), crate::commands::Home::Settings) {
                for locale in Locale::ALL {
                    let label = command.menu_label(locale);
                    assert!(!label.is_empty() && !label.contains('{'), "{command:?}");
                }
            }
        }
    }

    /// 4.10.5: on macOS only bindings with no context become native key
    /// equivalents. An item whose action carries a context-scoped binding
    /// would fire from anywhere a view does not take the key.
    #[test]
    fn no_macos_menu_item_dispatches_a_context_scoped_binding() {
        // Acta's whole macOS keymap, read on any machine (no `cfg!` of
        // the host leaks into it). acta-ui's own field keys are bound by
        // `cfg!` and scoped to their fields; no menu item dispatches them
        // but the system's clipboard items.
        let mut bindings = shell::key_bindings_for(true);
        bindings.extend(crate::md_editor::bindings(true));
        assert!(
            !bindings
                .iter()
                .any(|b| b.action().name() == "acta::FocusChat"),
            "no chat on macOS"
        );
        let platform = Platform {
            macos: true,
            windows: false,
        };
        let ctx = Context {
            has_project: true,
            on_topic: true,
            on_record: true,
            page: PageKind::Topic,
            ..Context::default()
        };
        for command in menu_bar::commands(&menu_bar::build(&ctx, None, Locale::En, platform)) {
            // The system's Edit items reach the first responder (a web
            // view, a field): their key is the point.
            if matches!(
                command,
                Command::Cut | Command::Copy | Command::Paste | Command::SelectAll
            ) {
                continue;
            }
            let action = menu_action(command, &bindings);
            for b in &bindings {
                if b.action().partial_eq(action.as_ref()) {
                    assert!(
                        b.predicate().is_none(),
                        "{command:?}: {} is scoped",
                        action.name()
                    );
                }
            }
        }
        // Delete is bound only in the tree and fields: menu-only there.
        let delete = menu_action(Command::Delete, &bindings);
        assert!(delete.partial_eq(&RunCommand(Command::Delete)));
        // New topic has Cmd+T everywhere on macOS: the system shows it.
        let new_topic = menu_action(Command::NewTopic, &bindings);
        assert!(new_topic.partial_eq(&shell::NewTopic));
    }

    #[test]
    fn keystrokes_read_as_kbd_keys() {
        let ks = |s: &'static str| {
            KeybindingKeystroke::from_keystroke(gpui::Keystroke::parse(s).unwrap())
        };
        assert_eq!(
            keystroke_keys(&ks("ctrl-shift-b"), Locale::En, false),
            ["Ctrl", "Shift", "B"]
        );
        assert_eq!(
            keystroke_keys(&ks("ctrl-shift-b"), Locale::Fr, false),
            ["Ctrl", "Maj", "B"]
        );
        assert_eq!(
            keystroke_keys(&ks("alt-left"), Locale::En, false),
            ["Alt", "\u{2190}"]
        );
        assert_eq!(
            keystroke_keys(&ks("cmd-["), Locale::En, true),
            ["\u{2318}", "["]
        );
        assert_eq!(keystroke_keys(&ks("f6"), Locale::En, false), ["F6"]);
        assert_eq!(
            keystroke_keys(&ks("ctrl-`"), Locale::En, false),
            ["Ctrl", "`"]
        );
    }

    #[test]
    fn the_macos_menu_bar_has_the_app_edit_and_window_menus() {
        let mut ctx = Context::default();
        ctx.edit.undo = true;
        let menus = menu_bar::build(
            &ctx,
            None,
            Locale::En,
            Platform {
                macos: true,
                windows: false,
            },
        );
        let gpui = gpui_menus(&menus, &shell::key_bindings_for(true), Locale::En);
        let names: Vec<&str> = gpui.iter().map(|m| m.name.as_ref()).collect();
        assert_eq!(
            names,
            [
                "Acta", "File", "Edit", "View", "Go", "Page", "Tools", "Window", "Help"
            ]
        );
        let edit = &gpui[2];
        let os: Vec<gpui::OsAction> = edit
            .items
            .iter()
            .filter_map(|i| match i {
                gpui::MenuItem::Action { os_action, .. } => *os_action,
                _ => None,
            })
            .collect();
        assert!(
            os == [
                gpui::OsAction::Cut,
                gpui::OsAction::Copy,
                gpui::OsAction::Paste,
                gpui::OsAction::SelectAll,
            ]
        );
        let action_of = |name: &str| {
            edit.items.iter().find_map(|i| match i {
                gpui::MenuItem::Action {
                    name: n, action, ..
                } if n.as_ref() == name => Some(action.boxed_clone()),
                _ => None,
            })
        };
        // Undo runs Acta's (enabled here); Redo has nothing to redo: an
        // action no view handles, so GPUI's validation disables it.
        let undo = action_of("Undo").expect("Undo");
        assert!(undo.as_any().downcast_ref::<RunCommand>() == Some(&RunCommand(Command::Undo)));
        let redo = action_of("Redo").expect("Redo");
        assert!(redo.as_any().downcast_ref::<MenuOff>() == Some(&MenuOff(Command::Redo)));
    }
}
