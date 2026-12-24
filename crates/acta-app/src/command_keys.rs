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
/// its hint first.
pub fn actions(command: Command) -> Vec<Box<dyn Action>> {
    let key: Box<dyn Action> = Box::new(KeyCommand(match command {
        // One key starts and stops.
        Command::DictateStop => Command::Dictate,
        command => command,
    }));
    let mut out = own_actions(command);
    match command {
        // The row's `F2` is the hint, `E` works too.
        Command::Rename => out.insert(0, key),
        _ => out.push(key),
    }
    out
}

/// The commands with an action of their own; the keys of the others are
/// bound to [`KeyCommand`].
fn own_actions(command: Command) -> Vec<Box<dyn Action>> {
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
        Command::Copy => vec![
            Box::new(edit::Copy),
            Box::new(md::Copy),
            Box::new(acta_terminal::view::Copy),
        ],
        Command::Paste => vec![
            Box::new(edit::Paste),
            Box::new(md::Paste),
            Box::new(acta_terminal::view::Paste),
        ],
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

/// A key that runs a registry command where the keyboard is: on a row, a
/// card, a file, an editor. One action for all of them, so that a key of a
/// row is one line of [`row_bindings`]. Never [`RunCommand`], which the
/// macOS menus dispatch: a menu item bound to a row's key would fire from
/// anywhere (4.10.5).
#[derive(Clone, PartialEq, gpui::Action)]
#[action(namespace = acta, no_json)]
pub struct KeyCommand(pub Command);

/// Where a row's keys work: the key context of the element that has them.
/// It is not set while the row's own menu or editor is open.
pub mod place {
    pub const QUESTION: &str = "QuestionRow";
    pub const FOLDER: &str = "FolderRow";
    pub const ENTRY: &str = "EntryRow";
    pub const NOTE: &str = "NoteCard";
    pub const KB: &str = "KbRow";
    pub const DOC: &str = "DocPage";
    pub const CONTACT_ROW: &str = "ContactRow";
    pub const CONTACT: &str = "ContactPage";
    pub const TRANSCRIPT: &str = "TranscriptPage";
    pub const TRASH: &str = "Trash";
    pub const FILE: &str = "FileChip";
    /// An editor that takes files.
    pub const ATTACH: &str = "AttachZone";
    pub const TREE: &str = "Tree";
}

/// The keys of rows and pages (interaction.md 6.1), in the order the
/// shortcuts page lists the alternatives of a command.
pub fn row_bindings(mac: bool) -> Vec<KeyBinding> {
    use crate::commands::{
        ContactCommand as C, EntryCommand as E, FolderCommand as F, FolderLevel as L,
        NoteCommand as N, QuestionCommand as Q, TranscriptCommand as R,
    };
    let m = |apple: &'static str, other: &'static str| if mac { apple } else { other };
    let remove = [L::Topic, L::Epic, L::Project].map(|l| Command::Folder(F::Remove(l)));
    let mut keys: Vec<(&str, &str, Command)> = vec![
        (place::QUESTION, "a", Command::Question(Q::Answer)),
        (place::QUESTION, "e", Command::Question(Q::Edit)),
        (place::QUESTION, "d", Command::Question(Q::Date)),
        (place::QUESTION, "m", Command::Question(Q::Move)),
        (place::QUESTION, "delete", Command::Question(Q::Delete)),
        (place::FOLDER, "space", Command::Folder(F::Active)),
        (place::FOLDER, "f2", Command::Folder(F::Settings)),
        (place::FOLDER, "alt-up", Command::Folder(F::Up)),
        (place::FOLDER, "alt-down", Command::Folder(F::Down)),
        (place::FOLDER, "e", Command::Folder(F::Other)),
        (
            place::FOLDER,
            m("cmd-c", "ctrl-c"),
            Command::Folder(F::Copy),
        ),
        (place::ENTRY, "e", Command::Entry(E::Edit)),
        (place::NOTE, "e", Command::Note(N::Edit)),
        (place::KB, "v", Command::KbVerify),
        (place::DOC, "v", Command::KbVerify),
        (place::DOC, "e", Command::KbEdit),
        (place::DOC, "h", Command::KbHistory),
        (place::CONTACT_ROW, "f2", Command::Contact(C::Rename)),
        (place::CONTACT_ROW, "m", Command::Contact(C::Move)),
        (place::CONTACT_ROW, "delete", Command::Contact(C::Delete)),
        (place::CONTACT, "f2", Command::Contact(C::Rename)),
        (place::CONTACT, "m", Command::Contact(C::Move)),
        (place::CONTACT, "e", Command::Contact(C::Address)),
        (place::TRANSCRIPT, "f2", Command::Transcript(R::Rename)),
        (place::TRANSCRIPT, "e", Command::Transcript(R::Rename)),
        (place::TRANSCRIPT, "d", Command::Transcript(R::Date)),
        (place::TRANSCRIPT, "p", Command::Transcript(R::AddPerson)),
        (place::TRANSCRIPT, "c", Command::Transcript(R::CopyCommand)),
        (place::TRANSCRIPT, "delete", Command::Transcript(R::Delete)),
        (place::TRASH, "r", Command::TrashRestore),
        (place::TRASH, "delete", Command::TrashDelete),
        (place::FILE, m("cmd-s", "ctrl-s"), Command::AttachmentSave),
        (place::TREE, "f2", Command::Rename),
        (place::TREE, "m", Command::MoveTo),
    ];
    // One key, the name of the level it removes from being the command's.
    keys.extend(remove.map(|c| (place::FOLDER, "delete", c)));
    if mac {
        keys.extend([
            (
                place::QUESTION,
                "cmd-backspace",
                Command::Question(Q::Delete),
            ),
            (place::TRASH, "cmd-backspace", Command::TrashDelete),
        ]);
        keys.extend(remove.map(|c| (place::FOLDER, "cmd-backspace", c)));
    }
    let mut out: Vec<KeyBinding> = keys
        .into_iter()
        .map(|(place, keys, command)| {
            let mut context = format!("{place} && !Input");
            if let Command::Folder(F::Remove(level)) = command {
                context = format!("{context} && level == {}", folder_level(level));
            }
            KeyBinding::new(keys, KeyCommand(command), Some(&context))
        })
        .collect();
    // In an editor: files, and dictation, whose key `voice` also reads
    // here (it needs its release).
    out.push(KeyBinding::new(
        m("cmd-shift-a", "ctrl-shift-a"),
        KeyCommand(Command::Attach),
        Some(place::ATTACH),
    ));
    for context in ["Input", crate::md_editor::CONTEXT] {
        out.push(KeyBinding::new(
            m("cmd-shift-space", "ctrl-shift-space"),
            KeyCommand(Command::Dictate),
            Some(context),
        ));
    }
    // The letters the tree and the record page share an action for.
    let tree = Some("Tree && !Input");
    out.extend([
        KeyBinding::new("s", crate::record_page::OpenStatusMenu, tree),
        KeyBinding::new("e", crate::record_page::EditTitle, tree),
        KeyBinding::new("d", crate::record_page::OpenDuePicker, tree),
        KeyBinding::new("r", crate::record_page::questions::OpenReportTo, tree),
        KeyBinding::new(
            m("cmd-c", "ctrl-shift-c"),
            acta_terminal::view::Copy,
            Some("Terminal"),
        ),
        KeyBinding::new(
            m("cmd-v", "ctrl-shift-v"),
            acta_terminal::view::Paste,
            Some("Terminal"),
        ),
    ]);
    out
}

/// The `level` of a folder row's key context: what "Remove folder" names.
pub fn folder_level(level: crate::commands::FolderLevel) -> &'static str {
    match level {
        crate::commands::FolderLevel::Topic => "topic",
        crate::commands::FolderLevel::Epic => "epic",
        crate::commands::FolderLevel::Project => "project",
    }
}

/// Whether `pressed` is a key of `command` in the keymap, whatever the
/// context: for `voice`, which sees keys before they are dispatched.
pub fn is_key_of(command: Command, pressed: &gpui::Keystroke, cx: &gpui::App) -> bool {
    let keymap = cx.key_bindings();
    let keymap = keymap.borrow();
    keymap
        .bindings_for_action(&KeyCommand(command))
        .any(|b| matches!(b.keystrokes(), [ks] if pressed.should_match(ks)))
}

/// The hint of `command` on a row of `place`, whatever has the keyboard: a
/// row's menu shows the keys of its row (4.10.6 rule 4).
pub fn row_hint(command: Command, place: &str, cx: &gpui::App) -> Vec<String> {
    actions(command)
        .iter()
        .map(|action| action_hint(action.as_ref(), place, cx))
        .find(|keys| !keys.is_empty())
        .unwrap_or_default()
}

/// As [`row_hint`], for an action no command has ("Open in new tab").
pub fn action_hint(action: &dyn Action, place: &str, cx: &gpui::App) -> Vec<String> {
    let locale = crate::settings::locale(cx);
    let Ok(context) = gpui::KeyContext::parse(place) else {
        return Vec::new();
    };
    let keymap = cx.key_bindings();
    let keymap = keymap.borrow();
    for binding in keymap.bindings_for_action(action) {
        let here = binding
            .predicate()
            .is_none_or(|p| p.eval(std::slice::from_ref(&context)));
        if here && let [ks] = binding.keystrokes() {
            return keystroke_keys(ks, locale, cfg!(target_os = "macos"));
        }
    }
    Vec::new()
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
    Vec::new()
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
            chat_new: true,
            browser_new: true,
        },
        entry: Some(acta_core::model::EntryKind::System),
        inbox: Some(Some(false)),
        doc: crate::commands::DocCommands {
            edit: true,
            history: true,
            restore: true,
        },
        update_ready: true,
        on_contact: true,
        transcript: Some(false),
        attachment: true,
        dictating: true,
        trash: Some(crate::commands::TrashCommands {
            restore: true,
            delete: true,
            empty: true,
        }),
        files: Some((false, true)),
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

    /// The commands of the rows that can have the keyboard, one of each.
    fn on_rows() -> Vec<Command> {
        use crate::commands::{FocusedFolder, FocusedKb, FocusedQuestion, FolderLevel};
        use acta_core::model::{KbId, Owner, ProjectId};
        let at = Context {
            has_project: true,
            ..Context::default()
        };
        let mut rows = vec![
            Context {
                question: Some(FocusedQuestion {
                    open: true,
                    dated: true,
                }),
                ..at
            },
            Context {
                note: Some(false),
                ..at
            },
            Context {
                contact_row: true,
                ..at
            },
            Context {
                kb: Some(FocusedKb {
                    id: KbId(1),
                    rev: 1,
                    owner: Owner::Project(ProjectId(1)),
                    memory: true,
                    live: true,
                    conflict: None,
                    duplicate: None,
                }),
                ..at
            },
        ];
        for level in [FolderLevel::Topic, FolderLevel::Epic, FolderLevel::Project] {
            rows.push(Context {
                folder: Some(FocusedFolder {
                    own: true,
                    up: true,
                    down: true,
                    level,
                    ..Default::default()
                }),
                ..at
            });
        }
        rows.into_iter().flat_map(Command::available).collect()
    }

    #[test]
    fn every_key_binding_reaches_a_registry_entry() {
        let mut commands = every();
        commands.extend(on_rows());
        for mac in [false, true] {
            for binding in shell::key_bindings_for(mac) {
                assert!(
                    reachable(&binding, &commands),
                    "{} {:?} (mac: {mac}) has no registry entry",
                    binding.action().name(),
                    binding
                        .action()
                        .as_any()
                        .downcast_ref::<KeyCommand>()
                        .map(|k| k.0)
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

    fn row_commands(keys: &'static str, contexts: &[&str]) -> Vec<Command> {
        let keymap = gpui::Keymap::new(row_bindings(false));
        let contexts: Vec<gpui::KeyContext> = contexts
            .iter()
            .map(|c| gpui::KeyContext::parse(c).unwrap())
            .collect();
        let pressed = [gpui::Keystroke::parse(keys).unwrap()];
        let (bindings, _) = keymap.bindings_for_input(&pressed, &contexts);
        bindings
            .iter()
            .filter_map(|b| b.action().as_any().downcast_ref::<KeyCommand>())
            .map(|k| k.0)
            .collect()
    }

    #[test]
    fn a_rows_key_is_the_command_of_that_row() {
        use crate::commands::{EntryCommand, FolderCommand, FolderLevel, QuestionCommand};
        let on = |keys: &'static str, place: &str| row_commands(keys, &["Workspace", place]);
        assert_eq!(
            on("e", place::QUESTION),
            [Command::Question(QuestionCommand::Edit)]
        );
        assert_eq!(on("e", place::ENTRY), [Command::Entry(EntryCommand::Edit)]);
        assert_eq!(
            on("delete", "FolderRow level=epic"),
            [Command::Folder(FolderCommand::Remove(FolderLevel::Epic))]
        );
        assert_eq!(on("e", "Workspace"), []);
        // Typing in an editor inside the row types.
        for place in [place::QUESTION, place::ENTRY, place::NOTE, place::DOC] {
            assert_eq!(row_commands("e", &["Workspace", place, "Input"]), []);
        }
    }

    #[test]
    fn no_row_gives_one_key_to_two_commands() {
        for mac in [false, true] {
            let mut seen = std::collections::HashSet::new();
            for b in row_bindings(mac) {
                let at = (
                    format!("{:?}", b.keystrokes()),
                    b.predicate().map(|p| p.to_string()),
                );
                assert!(seen.insert(at.clone()), "{at:?} twice (mac: {mac})");
            }
        }
    }
}
