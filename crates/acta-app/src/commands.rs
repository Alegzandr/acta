//! The command registry (docs/design/menus.md 4.10.3): every command, with
//! its label from the catalogue, its home in the menu bar (or row-only),
//! what it acts on, and when it applies. The menu bar, the palette, the
//! context menus, the tooltips and the shortcuts page read it, so they
//! cannot drift. Shortcut hints are not written here: they are read from
//! the keymap (`command_keys.rs`).

use acta_core::model::{KbId, Owner, Status};
use acta_core::store::OverviewFilter;
use acta_core::vault::VaultKind;

use crate::i18n::{Arg, Key, Locale, text, tr};
use crate::layout::{Place, Side, ViewAction, ViewId};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Command {
    GoTopic,
    SwitchProject,
    NewTopic,
    NewEpic,
    NewProject,
    /// "Projects: Collapse all" (layout.md 4.2.1).
    TreeCollapseAll,
    Capture,
    GoInbox,
    GoKnowledge,
    /// "Open document or memory..." (`Mod+D`): the palette scoped to
    /// knowledge.
    OpenKnowledge,
    ReviewMemories,
    /// The open document's "Go to heading...", "Save as file...",
    /// "Move to..." (components-knowledge.md 5).
    GoHeading,
    SaveFile,
    KbMoveTo,
    SetStatus(Status),
    /// "Set due date..." and "Clear due date" (interaction.md 6.1): the
    /// focused tree row's record, else the open project, epic or topic.
    SetDue,
    ClearDue,
    /// The Overview's lists (components-records.md 5): "Show blocked
    /// topics" and the others, on the active page's project, or its epic.
    Show(OverviewFilter),
    /// "Overview: Show more" / "Overview: Show less".
    OverviewMore,
    OverviewLess,
    /// "Collapse all sections" / "Expand all sections" (components-records.md
    /// 5, Section fold).
    SectionsCollapse,
    SectionsExpand,
    /// Memory quality (interaction.md 6.1), on the focused knowledge row,
    /// else the open entry: "Mark as still true", "Mark as no longer
    /// true", "Make live again", "Merge into...", "Keep both K-4 and K-9",
    /// "Replace K-9 with this".
    KbVerify,
    KbRetire,
    KbMakeLive,
    KbMerge,
    KbKeepBoth(KbId, KbId),
    KbReplace(KbId),
    /// On the active project: "Show superseded and retired", "Find
    /// duplicate memories" ("Show knowledge to check" is a `Show`).
    ShowInactive,
    KbFindDuplicates,
    /// Questions and Report to (interaction.md 6.1).
    /// "Add a transcript" on a topic or epic page (components-transcripts.md 5).
    TranscriptAdd,
    QuestionsOpen,
    ShowQuestionsLate,
    ReportSet,
    ReportClear,
    Reported,
    Unreported,
    /// On the focused question row.
    Question(QuestionCommand),
    /// Contacts and the profile (interaction.md 6.1).
    ContactsOpen,
    ContactGo,
    ContactNew,
    /// On the open contact page.
    Contact(ContactCommand),
    /// The vault (components-vault.md 5, Keys and commands).
    VaultGo,
    /// "Go to vault entry..." (the palette lists them).
    VaultEntryGo,
    /// On the entry shown by the Vault page or its own page.
    VaultEntry(VaultCommand),
    /// Claude Code's requests to use the vault.
    VaultRequest(RequestCommand),
    /// "New vault entry": the Kind menu of the Vault page.
    VaultNew,
    VaultLock,
    VaultUnlock,
    VaultCreate,
    /// (W) The recovery key's commands.
    VaultUnlockRecovery,
    VaultReplaceRecovery,
    VaultMakeRecovery,
    /// "Set up Windows Hello" (Settings > Vault only).
    VaultHelloSetup,
    /// (M/L) "Change master password...", for a vault that has one.
    VaultChangeMaster,
    /// "Vault settings".
    VaultSettings,
    /// The open transcript (components-transcripts.md 5).
    Transcript(TranscriptCommand),
    ProfileName,
    ProfileJobTitle,
    Back,
    Forward,
    Undo,
    Redo,
    ToggleSidebar,
    ToggleRight,
    ToggleBottom,
    ToggleTerminal,
    /// The Files and Commits views (components-repo.md 5.R.11).
    ToggleFiles,
    ToggleCommits,
    /// "Go to file...": the Files view's filter.
    GoToFile,
    /// "Show ignored files" / "Hide ignored files": whether they are
    /// shown now.
    FilesIgnored(bool),
    FilesRefresh,
    FilesCollapse,
    /// "Open in VS Code" on the folder the Files view shows.
    OpenInVsCode,
    // The chat panel exists on Windows only (ADR 0009); elsewhere the one
    // chat command opens claude.ai in the browser.
    #[cfg(windows)]
    ToggleChat,
    ChatBrowser,
    /// "{view}: Show", "{view}: Move to left sidebar" and the rest
    /// (workbench.md 4.8.7).
    View(ViewAction, ViewId),
    SplitRight,
    SplitDown,
    TabNextGroup,
    TabPreviousGroup,
    JoinGroups,
    NextArea,
    PreviousArea,
    Zoom,
    GrowArea,
    ShrinkArea,
    LayoutUndo,
    LayoutReset,
    #[cfg(windows)]
    ChatSignOut,
    /// "Restart Claude Code": the session in view (layout.md 4.5.1).
    ClaudeRestart,
    /// "Start Claude Code here" (``Ctrl+Shift+` ``).
    ClaudeStart,
    /// "New Claude Code (no project)".
    FreeNew,
    /// "Agent browser: Open developer tools" (components-app.md 5).
    #[cfg(windows)]
    BrowserDevtools,
    TerminalLarger,
    TerminalSmaller,
    SetFolder,
    AddFolder,
    ShowFolders,
    /// "Switch active folder..." (interaction.md 6.1): the palette lists
    /// the folders the page sees.
    FolderSwitch,
    /// "Set commit mode..." for the page's active folder.
    CommitMode,
    /// "Folder settings..." of the page's active folder (its own).
    FolderSettings,
    /// The active folder's Pull, Fetch and branch selector (ADR 0011
    /// addendum).
    FolderPull,
    FolderFetch,
    FolderBranch,
    /// On the focused folder row of the list (interaction.md 6.1).
    Folder(FolderCommand),
    /// A Markdown editor's formatting commands (catalogue 10.4.21), on the
    /// editor that had the focus when the palette opened.
    Md(crate::md_editor::Format),
    /// "Show Markdown source" (false) / "Show formatted text" (true).
    MdSource(bool),
    /// "Attach files..." on the editor that has (or last had) the focus,
    /// "Save file as..." on the focused file (components-attachments.md 5).
    Attach,
    AttachmentSave,
    /// "Open file in another app" on the focused file.
    AttachmentOpen,
    Export,
    /// "Hand over topics..." of the open project.
    Handover,
    Import,
    Trash,
    Snapshot,
    Settings,
    Shortcuts,
    CloseTab,
    CloseOtherTabs,
    ReopenTab,
    Theme(crate::theme::ThemeSetting),
    TextSize(crate::type_scale::TextSize),
    /// Zoom (layout.md 4.9): in, out, back to 100%, or straight to a step.
    ZoomIn,
    ZoomOut,
    ZoomReset,
    ZoomTo(u16),
    /// The trash page's toolbar (components-app.md 5, Trash page).
    TrashRestore,
    TrashDelete,
    TrashEmpty,
    Language(Locale),
    /// The Claude Code settings (components-app.md 5): each one's value.
    Claude(ClaudeSetting, bool),
    /// Dictation (components-voice.md 5): "Dictate" on the editor that has
    /// (or last had) the focus, "Stop dictating", "Voice settings".
    Dictate,
    DictateStop,
    VoiceSettings,
    /// "Search..." (`Mod+K`): the palette itself (menus.md 4.10.5, Go).
    Search,
    /// "Quit Acta" (Windows and Linux; macOS has it in the app menu).
    Quit,
    /// "About Acta": Settings, at About.
    About,
    /// "Release notes": the release page, as Settings opens it.
    ReleaseNotes,
    /// "Set up Claude Code" (Settings at Claude Code).
    SetUpClaude,
    /// Edit menu: the clipboard and selection of the focused editor or
    /// field (menus.md 4.10.5).
    Cut,
    Copy,
    Paste,
    SelectAll,
    /// Edit menu: "Rename", "Move to...", "Delete" on the focused row, else
    /// on the open page (menus.md 4.10.5, Target).
    Rename,
    MoveTo,
    Delete,
    /// "Next tab", "Previous tab" (`Ctrl+Tab`, `Ctrl+Shift+Tab`).
    NextTab,
    PreviousTab,
    /// "Focus Projects" and the others (`Mod+1` to `Mod+4`).
    Focus(FocusArea),
    /// A view of the View menu, shown or hidden (a toggle, named by the
    /// view, checked while visible; the palette says "{view}: Show").
    ToggleView(ViewId),
}

/// The places `Mod+1` to `Mod+4` focus.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum FocusArea {
    Projects,
    Page,
    Terminal,
    Chat,
}

/// The seven menus of the menu bar, in order (menus.md 4.10.5).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum MenuId {
    File,
    Edit,
    View,
    Go,
    Page,
    Tools,
    Help,
}

impl MenuId {
    pub const ALL: [MenuId; 7] = [
        MenuId::File,
        MenuId::Edit,
        MenuId::View,
        MenuId::Go,
        MenuId::Page,
        MenuId::Tools,
        MenuId::Help,
    ];

    /// The title's catalogue key; macOS names View after the system
    /// ("Présentation" in French, 4.10.8 rule 6).
    pub fn title_key(self, macos: bool) -> Key {
        match self {
            MenuId::File => Key::MenuFile,
            MenuId::Edit => Key::MenuEdit,
            MenuId::View if macos => Key::MenuViewM,
            MenuId::View => Key::MenuView,
            MenuId::Go => Key::MenuGo,
            MenuId::Page => Key::MenuPage,
            MenuId::Tools => Key::MenuTools,
            MenuId::Help => Key::MenuHelp,
        }
    }

    /// The access key, underlined in the title while `Alt` is held or in
    /// menu bar mode (4.10.4): its index among the title's characters, and
    /// the letter `Alt` takes, lowercase.
    pub fn access(self, locale: Locale) -> (usize, char) {
        match (self, locale) {
            (MenuId::File, _) => (0, 'f'),
            (MenuId::Edit, Locale::En) => (0, 'e'),
            (MenuId::Edit, Locale::Fr) => (0, '\u{e9}'),
            (MenuId::View, Locale::En) => (0, 'v'),
            (MenuId::View, Locale::Fr) => (0, 'a'),
            (MenuId::Go, Locale::En) => (0, 'g'),
            (MenuId::Go, Locale::Fr) => (1, 'l'),
            (MenuId::Page, _) => (0, 'p'),
            (MenuId::Tools, Locale::En) => (0, 't'),
            (MenuId::Tools, Locale::Fr) => (0, 'o'),
            (MenuId::Help, Locale::En) => (0, 'h'),
            (MenuId::Help, Locale::Fr) => (1, 'i'),
        }
    }

    /// The menu whose access key `letter` is (lowercase): French `Alt+E`
    /// opens Édition too, the key that types `é` being absent from most
    /// keyboards' `Alt` layer.
    pub fn for_access(letter: char, locale: Locale) -> Option<MenuId> {
        let letter = letter.to_lowercase().next()?;
        MenuId::ALL.into_iter().find(|m| {
            let own = m.access(locale).1;
            own == letter || (own == '\u{e9}' && letter == 'e')
        })
    }
}

/// Where a command lives (menus.md 4.10.3).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Home {
    /// One place in the menu bar.
    Menu(MenuId),
    /// Its row's context menu and the palette (4.10.6 rule 3).
    RowOnly,
    /// Set once rather than toggled while working: Settings and the
    /// palette (4.10.5, after View).
    Settings,
}

/// What the Edit menu's Rename, Move to... and Delete can act on now.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct EditTargets {
    pub rename: bool,
    pub move_to: bool,
    pub delete: bool,
    /// The focused element takes text: Cut, Paste, Select all.
    pub text: bool,
    /// ... and it has a selection: Cut, Copy.
    pub selection: bool,
    /// There is something to undo, or to redo, where focus is.
    pub undo: bool,
    pub redo: bool,
}

/// The kind of page the Page menu acts on (menus.md 4.10.5, Page).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum PageKind {
    #[default]
    None,
    Topic,
    Epic,
    Project,
    Doc,
    Knowledge,
    Inbox,
    Questions,
    Contact,
    Contacts,
    Transcript,
    Trash,
    Settings,
    Shortcuts,
    Other,
}

/// What the palette does to the focused question.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum QuestionCommand {
    Answer,
    Edit,
    Date,
    ClearDate,
    Drop,
    Reopen,
    Move,
    Delete,
}

/// What the palette does to the focused folder of the list.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum FolderCommand {
    Active,
    Settings,
    Up,
    Down,
    Other,
    Locate,
    Copy,
    Show,
    /// "Remove folder from this topic" (or epic, or project).
    Remove(FolderLevel),
}

/// The level a page's own folders belong to.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub enum FolderLevel {
    #[default]
    Topic,
    Epic,
    Project,
}

/// The focused folder row: its own level's or inherited, active, not
/// found, and where it can move.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct FocusedFolder {
    pub own: bool,
    pub active: bool,
    pub missing: bool,
    pub up: bool,
    pub down: bool,
    pub level: FolderLevel,
}

/// What the palette does to the open contact.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum ContactCommand {
    Rename,
    JobTitle,
    Company,
    Address,
    Move,
    Merge,
    Delete,
}

/// What the palette does to the vault entry shown. Copy and Reveal are
/// named after the main secret of its kind.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum VaultCommand {
    CopyMain(VaultKind),
    CopyUsername,
    CopyTotp,
    Reveal(VaultKind),
    Generate,
    ChangeKind,
    EnvPaste,
    EnvImport,
    FileChoose,
    Rename,
    Move,
    Delete,
    /// Claude Code access: On, or Off.
    Access(bool),
}

/// What the palette does with Claude Code's requests to use the vault
/// (components-vault.md 5, Approval bar, Keyboard).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum RequestCommand {
    Show,
    Allow,
    AllowSession,
    Deny,
}

/// A request waits: whether the current page's bar shows it and can allow
/// it, and allow it for the session.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RequestState {
    pub allow: bool,
    pub session: bool,
}

/// The vault entry shown: what its commands can do.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ShownEntry {
    pub kind: VaultKind,
    /// Its main secret is set, and this vault's key opens it.
    pub main: bool,
    pub username: bool,
    pub totp: bool,
    /// Its rows are on screen (its page, or the reader): a value can be
    /// revealed, typed or read from a file there.
    pub rows: bool,
    /// Claude Code access, for a kind that can be shared.
    pub access: Option<bool>,
}

impl ShownEntry {
    /// The commands that apply, in the palette's order.
    fn commands(self) -> Vec<VaultCommand> {
        use VaultCommand as V;
        let mut out = Vec::new();
        if self.main {
            out.push(V::CopyMain(self.kind));
        }
        if self.username {
            out.push(V::CopyUsername);
        }
        if self.totp {
            out.push(V::CopyTotp);
        }
        if self.rows {
            if self.main {
                out.push(V::Reveal(self.kind));
            }
            if self.kind.generated() {
                out.push(V::Generate);
            }
            match self.kind {
                VaultKind::EnvVars => out.extend([V::EnvPaste, V::EnvImport]),
                VaultKind::Certificate => out.push(V::FileChoose),
                _ => {}
            }
        }
        out.extend([V::ChangeKind, V::Rename, V::Move, V::Delete]);
        out.extend(self.access.map(|on| V::Access(!on)));
        out
    }
}

/// What the palette does to the open transcript.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum TranscriptCommand {
    Rename,
    Date,
    AddPerson,
    CopyCommand,
    MarkNotProcessed,
    Delete,
}

/// The focused question row: open, and whether it has an answer date.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct FocusedQuestion {
    pub open: bool,
    pub dated: bool,
}

/// The Claude Code settings the palette can set.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum ClaudeSetting {
    /// Continue each page's last conversation.
    Resume,
    /// Flash the taskbar when a session waits (Windows).
    Flash,
    /// Plan usage in the status bar.
    Usage,
}

/// Where a view is, for its palette commands (4.8.7).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ViewState {
    /// Its area; Inbox and Knowledge while they are pages say the page
    /// area. `None` when hidden.
    pub place: Option<Place>,
    pub visible: bool,
    /// "Split from group" applies.
    pub can_split: bool,
}

/// What the palette needs to know about the page to offer page commands.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Context {
    pub has_project: bool,
    pub on_topic: bool,
    pub on_record: bool,
    /// A topic or an epic page is open: "Add a transcript".
    pub transcript_add: bool,
    /// A document or memory is open in its reading view.
    pub on_doc: bool,
    pub can_back: bool,
    pub can_forward: bool,
    /// More than one tab is open; a closed tab can be reopened.
    pub tabs: bool,
    pub closed_tab: bool,
    /// Each view of this build, by `ViewId as usize`.
    pub views: [Option<ViewState>; ViewId::ALL.len()],
    /// The view keyboard focus is in: its commands rank first.
    pub focused_view: Option<ViewId>,
    /// The page groups, and whether "Split right" / "Split down" apply.
    pub groups: usize,
    pub can_split_right: bool,
    pub can_split_down: bool,
    /// A layout change can be undone.
    pub layout_undo: bool,
    /// The due date commands' target exists, and whether it has a date.
    pub due: Option<bool>,
    /// The page shows an Overview (a project or an epic), and whether its
    /// "More" (or "Needs attention") is open.
    pub overview: Option<bool>,
    /// The page has a foldable section that is unfolded, and one that is
    /// folded: "Collapse all sections", "Expand all sections".
    pub folds: (bool, bool),
    /// The working-folder commands the open page offers.
    pub folders: FolderCommands,
    /// The open topic or epic: whether it has a person, and is reported.
    pub report: Option<(bool, bool)>,
    /// A question row has the keyboard.
    pub question: Option<FocusedQuestion>,
    /// A folder row of the list has the keyboard.
    pub folder: Option<FocusedFolder>,
    /// An editor that takes files has (or last had) the focus.
    pub attach: bool,
    /// A file of a strip has the keyboard.
    pub attachment: bool,
    /// ... and it is not a program: "Open file in another app".
    pub attachment_openable: bool,
    /// A contact page is open.
    pub on_contact: bool,
    /// A transcript page is open: whether it is processed.
    pub transcript: Option<bool>,
    /// An editor that offers dictation has, or last had, the focus.
    pub dictate: bool,
    /// A Markdown editor had the focus: its commands, and whether editors
    /// show their source.
    pub md_editor: Option<bool>,
    /// The page-bound tools (layout.md 4.5.1).
    pub tools: ToolCommands,
    /// A take is running.
    pub dictating: bool,
    /// The applied zoom and the largest step the work area holds
    /// (layout.md 4.9); 0 when unknown (read as 100 and 200).
    pub zoom: u16,
    pub zoom_max: u16,
    /// The trash page is open: what its toolbar can do.
    pub trash: Option<TrashCommands>,
    /// The knowledge entry the memory-quality commands act on.
    pub kb: Option<FocusedKb>,
    /// "Find duplicate memories" is running.
    pub kb_scanning: bool,
    /// The Files view shows a folder: (ignored files shown, a git
    /// repository).
    pub files: Option<(bool, bool)>,
    /// VS Code was found on this computer.
    pub vscode: bool,
    /// What the Edit menu acts on.
    pub edit: EditTargets,
    /// The kind of page in the focused group's active tab.
    pub page: PageKind,
    /// Each view's toggle is checked (4.8.5: visible, or Inbox and
    /// Knowledge shown by the active tab), by `ViewId as usize`.
    pub view_checked: [bool; ViewId::ALL.len()],
    /// The left sidebar, bottom panel and right sidebar are shown.
    pub areas: [bool; 3],
    /// The applied theme setting.
    pub theme: crate::theme::ThemeSetting,
    /// The open topic's status (the Set status submenu's dot).
    pub status: Option<Status>,
    /// The vault, once it exists.
    pub vault: Option<VaultState>,
    /// The vault entry shown, on its page or the Vault page.
    pub vault_entry: Option<ShownEntry>,
    /// A vault request waits.
    pub vault_request: Option<RequestState>,
}

/// What the trash page's toolbar can do: restore or delete something of the
/// selection, and delete anything at all (components-app.md 5, Trash page).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct TrashCommands {
    pub restore: bool,
    pub delete: bool,
    pub empty: bool,
}

/// What the vault's commands need to know (components-vault.md 5).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct VaultState {
    pub unlocked: bool,
    /// It has a recovery key (W: "Replace" rather than "Make").
    pub recovery: bool,
    /// The Windows commands of the recovery key apply.
    pub windows: bool,
    /// It has a master password.
    pub master: bool,
}

/// The knowledge entry under the keyboard (a focused row), else the open
/// one: what memory-quality commands it offers (interaction.md 6.1).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct FocusedKb {
    pub id: KbId,
    /// The revision shown (Mark as no longer true is refused once it moved).
    pub rev: i64,
    pub owner: Owner,
    pub memory: bool,
    pub live: bool,
    /// Its open conflict and duplicate pairs, if any.
    pub conflict: Option<KbId>,
    pub duplicate: Option<KbId>,
}

/// The page-bound tool commands that apply now (layout.md 4.5.1).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct ToolCommands {
    /// The page owns tools and is below the session limit.
    pub claude_start: bool,
    /// A session of this page is in view.
    pub claude_restart: bool,
    /// Claude Code (no project) is below its limit.
    pub free_new: bool,
    /// The agent browser is shown with a page in it.
    pub browser_devtools: bool,
}

/// What the open page's folders allow (interaction.md 6.1).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct FolderCommands {
    /// The page sees a folder that exists: "Switch active folder...".
    pub switch: bool,
    /// Its active folder is its own and in git: "Set commit mode...".
    pub commit: bool,
    /// Its active folder is its own: "Folder settings...".
    pub settings: bool,
    /// Its active folder is in git: Pull, Fetch, Switch branch.
    pub git: bool,
}

/// The Overview's lists the palette opens, in the order of 6.1.
pub const SHOW: [OverviewFilter; 6] = [
    OverviewFilter::Blocked,
    OverviewFilter::Idle,
    OverviewFilter::Done,
    OverviewFilter::Decided,
    OverviewFilter::Created,
    OverviewFilter::StaleMemories,
];

/// The commands on a focused folder, in the order of interaction.md 6.1:
/// any folder can be made active (when found and not already), copied
/// and shown; an own folder also has its settings, moves, another folder
/// and removal; a folder not found has Locate.
pub fn folder_commands(f: FocusedFolder) -> Vec<FolderCommand> {
    use FolderCommand as F;
    let mut out = Vec::new();
    if !f.active && !f.missing {
        out.push(F::Active);
    }
    if f.own {
        out.push(F::Settings);
        if f.up {
            out.push(F::Up);
        }
        if f.down {
            out.push(F::Down);
        }
        out.push(F::Other);
    }
    if f.missing {
        out.push(F::Locate);
    }
    out.extend([F::Copy, F::Show]);
    if f.own {
        out.push(F::Remove(f.level));
    }
    out
}

/// The palette commands of one view, in the order of 4.8.7.
fn view_commands(view: ViewId, state: ViewState) -> Vec<Command> {
    let mut out = vec![Command::View(
        if state.visible {
            ViewAction::Hide
        } else {
            ViewAction::Show
        },
        view,
    )];
    for place in [
        Place::Side(Side::Left),
        Place::Side(Side::Right),
        Place::Side(Side::Bottom),
        Place::Page,
    ] {
        if state.place != Some(place) {
            out.push(Command::View(ViewAction::MoveTo(place), view));
        }
    }
    if state.can_split {
        out.push(Command::View(ViewAction::SplitOff, view));
    }
    out
}

impl Command {
    /// The commands available now, in the order they are listed.
    pub fn available(ctx: Context) -> Vec<Command> {
        use crate::theme::ThemeSetting;
        let mut out = vec![Command::Search, Command::GoTopic, Command::SwitchProject];
        if ctx.has_project {
            out.extend([
                Command::NewTopic,
                Command::NewEpic,
                Command::Capture,
                Command::GoInbox,
                Command::GoKnowledge,
                Command::OpenKnowledge,
                Command::ReviewMemories,
            ]);
        }
        if ctx.on_topic {
            out.extend(Status::ALL.into_iter().map(Command::SetStatus));
        }
        if let Some(dated) = ctx.due {
            out.push(Command::SetDue);
            if dated {
                out.push(Command::ClearDue);
            }
        }
        if ctx.has_project {
            out.extend(SHOW.map(Command::Show));
            out.push(Command::ShowQuestionsLate);
            out.push(Command::ShowInactive);
            if !ctx.kb_scanning {
                out.push(Command::KbFindDuplicates);
            }
        }
        if let Some(k) = ctx.kb {
            if k.live {
                out.extend([Command::KbVerify, Command::KbRetire]);
                if k.memory {
                    out.push(Command::KbMerge);
                }
                if let Some(other) = k.conflict {
                    out.extend([Command::KbKeepBoth(k.id, other), Command::KbReplace(other)]);
                }
                if let Some(other) = k.duplicate {
                    out.push(Command::KbKeepBoth(k.id, other));
                }
            } else {
                out.push(Command::KbMakeLive);
            }
        }
        if ctx.transcript_add {
            out.push(Command::TranscriptAdd);
        }
        if ctx.has_project {
            out.push(Command::QuestionsOpen);
        }
        if let Some((person, reported)) = ctx.report {
            out.push(Command::ReportSet);
            if person {
                out.push(Command::ReportClear);
                out.push(if reported {
                    Command::Unreported
                } else {
                    Command::Reported
                });
            }
        }
        if let Some(q) = ctx.question {
            use QuestionCommand as Q;
            if q.open {
                out.extend([Q::Answer, Q::Edit, Q::Date].map(Command::Question));
                if q.dated {
                    out.push(Command::Question(Q::ClearDate));
                }
                out.extend([Q::Drop, Q::Move].map(Command::Question));
            } else {
                out.push(Command::Question(Q::Reopen));
            }
            out.push(Command::Question(Q::Delete));
        }
        out.extend([
            Command::ContactsOpen,
            Command::ContactGo,
            Command::ContactNew,
        ]);
        match ctx.vault {
            None => out.push(Command::VaultCreate),
            Some(v) => {
                out.extend([Command::VaultGo, Command::VaultEntryGo, Command::VaultNew]);
                out.push(if v.unlocked {
                    Command::VaultLock
                } else {
                    Command::VaultUnlock
                });
                if v.windows {
                    if !v.unlocked {
                        out.push(Command::VaultUnlockRecovery);
                    }
                    out.push(if v.recovery {
                        Command::VaultReplaceRecovery
                    } else {
                        Command::VaultMakeRecovery
                    });
                } else if v.master {
                    out.push(Command::VaultChangeMaster);
                }
            }
        }
        if let Some(request) = ctx.vault_request {
            use RequestCommand as R;
            out.push(Command::VaultRequest(R::Show));
            if request.allow {
                out.push(Command::VaultRequest(R::Allow));
            }
            if request.session {
                out.push(Command::VaultRequest(R::AllowSession));
            }
            out.push(Command::VaultRequest(R::Deny));
        }
        if let Some(entry) = ctx.vault_entry {
            out.extend(entry.commands().into_iter().map(Command::VaultEntry));
        }
        if ctx.on_contact {
            use ContactCommand as C;
            out.extend(
                [
                    C::Rename,
                    C::JobTitle,
                    C::Company,
                    C::Address,
                    C::Move,
                    C::Merge,
                    C::Delete,
                ]
                .map(Command::Contact),
            );
        }
        if let Some(processed) = ctx.transcript {
            use TranscriptCommand as R;
            out.extend([R::Rename, R::Date, R::AddPerson].map(Command::Transcript));
            if processed {
                out.push(Command::Transcript(R::MarkNotProcessed));
            } else {
                out.push(Command::Transcript(R::CopyCommand));
            }
            out.push(Command::Transcript(R::Delete));
        }
        out.extend([Command::ProfileName, Command::ProfileJobTitle]);
        if ctx.dictate {
            out.push(Command::Dictate);
        }
        if let Some(source) = ctx.md_editor {
            use crate::md_editor::Format as F;
            use acta_editor::{ListKind, Mark};
            out.extend(
                [
                    F::Mark(Mark::Bold),
                    F::Mark(Mark::Italic),
                    F::Mark(Mark::Code),
                    F::Mark(Mark::Strike),
                    F::Link,
                    F::Heading(1),
                    F::Heading(2),
                    F::Heading(3),
                    F::Heading(0),
                    F::List(ListKind::Bulleted),
                    F::List(ListKind::Numbered),
                    F::List(ListKind::Task),
                    F::Quote,
                    F::PastePlain,
                ]
                .map(Command::Md),
            );
            out.push(Command::MdSource(source));
        }
        if ctx.dictating {
            out.push(Command::DictateStop);
        }
        match ctx.overview {
            Some(false) => out.push(Command::OverviewMore),
            Some(true) => out.push(Command::OverviewLess),
            None => {}
        }
        if ctx.folds.0 {
            out.push(Command::SectionsCollapse);
        }
        if ctx.folds.1 {
            out.push(Command::SectionsExpand);
        }
        if ctx.on_record {
            out.extend([Command::ShowFolders, Command::AddFolder]);
            let f = ctx.folders;
            out.extend(
                [
                    (f.switch, Command::FolderSwitch),
                    (f.settings, Command::FolderSettings),
                    (f.commit, Command::CommitMode),
                    (f.git, Command::FolderPull),
                    (f.git, Command::FolderFetch),
                    (f.git, Command::FolderBranch),
                ]
                .into_iter()
                .filter_map(|(on, c)| on.then_some(c)),
            );
        }
        if let Some(f) = ctx.folder {
            out.extend(folder_commands(f).into_iter().map(Command::Folder));
        }
        if ctx.attach {
            out.push(Command::Attach);
        }
        if ctx.attachment {
            out.push(Command::AttachmentSave);
        }
        if ctx.attachment_openable {
            out.push(Command::AttachmentOpen);
        }
        if ctx.has_project {
            out.extend([
                Command::SetFolder,
                Command::ToggleTerminal,
                Command::TerminalLarger,
                Command::TerminalSmaller,
            ]);
        }
        // layout.md 4.5.1: a page that owns tools starts Claude Code here;
        // the "New" commands leave the list at the limit.
        let tools = ctx.tools;
        out.extend(
            [
                (tools.claude_start, Command::ClaudeStart),
                (tools.claude_restart, Command::ClaudeRestart),
                (tools.free_new, Command::FreeNew),
            ]
            .into_iter()
            .filter_map(|(on, c)| on.then_some(c)),
        );
        #[cfg(windows)]
        if tools.browser_devtools {
            out.push(Command::BrowserDevtools);
        }
        // components-app.md 5: on macOS and Linux there is no panel, only
        // the link.
        #[cfg(windows)]
        out.push(Command::ToggleChat);
        out.push(Command::ChatBrowser);
        #[cfg(windows)]
        out.push(Command::ChatSignOut);
        if ctx.on_doc {
            out.extend([Command::GoHeading, Command::SaveFile, Command::KbMoveTo]);
        }
        out.push(Command::NewProject);
        if ctx.has_project {
            out.push(Command::TreeCollapseAll);
        }
        if ctx.can_back {
            out.push(Command::Back);
        }
        if ctx.can_forward {
            out.push(Command::Forward);
        }
        if ctx.tabs {
            out.extend([Command::CloseTab, Command::CloseOtherTabs]);
        }
        if ctx.closed_tab {
            out.push(Command::ReopenTab);
        }
        if ctx.tabs {
            out.extend([Command::NextTab, Command::PreviousTab]);
        }
        let e = ctx.edit;
        if e.undo {
            out.push(Command::Undo);
        }
        if e.redo {
            out.push(Command::Redo);
        }
        out.extend(
            [
                (e.text && e.selection, Command::Cut),
                (e.selection, Command::Copy),
                (e.text, Command::Paste),
                (e.text, Command::SelectAll),
                (e.rename, Command::Rename),
                (e.move_to, Command::MoveTo),
                (e.delete, Command::Delete),
            ]
            .into_iter()
            .filter_map(|(on, c)| on.then_some(c)),
        );
        out.extend([
            Command::Focus(FocusArea::Projects),
            Command::Focus(FocusArea::Page),
            Command::Focus(FocusArea::Terminal),
        ]);
        if cfg!(windows) {
            out.push(Command::Focus(FocusArea::Chat));
        }
        // The workbench layout (4.8): the focused view's commands first,
        // then the areas, every other view, the page groups, recovery.
        if let Some(focused) = ctx.focused_view
            && let Some(state) = ctx.views[focused as usize]
        {
            out.extend(view_commands(focused, state));
        }
        out.extend([
            Command::ToggleSidebar,
            Command::ToggleRight,
            Command::ToggleBottom,
            Command::ToggleFiles,
            Command::ToggleCommits,
        ]);
        if let Some((_, repo)) = ctx.files {
            out.extend([
                Command::GoToFile,
                Command::FilesRefresh,
                Command::FilesCollapse,
            ]);
            if repo {
                out.push(Command::FilesIgnored(ctx.files.is_some_and(|f| f.0)));
            }
            if ctx.vscode {
                out.push(Command::OpenInVsCode);
            }
        }
        for view in ViewId::ALL {
            if Some(view) != ctx.focused_view
                && let Some(state) = ctx.views[view as usize]
            {
                out.extend(view_commands(view, state));
            }
        }
        if ctx.can_split_right {
            out.push(Command::SplitRight);
        }
        if ctx.can_split_down {
            out.push(Command::SplitDown);
        }
        if ctx.groups > 1 {
            out.extend([
                Command::TabNextGroup,
                Command::TabPreviousGroup,
                Command::JoinGroups,
            ]);
        }
        out.extend([
            Command::NextArea,
            Command::PreviousArea,
            Command::Zoom,
            Command::GrowArea,
            Command::ShrinkArea,
        ]);
        if ctx.layout_undo {
            out.push(Command::LayoutUndo);
        }
        out.push(Command::LayoutReset);
        out.push(Command::Export);
        if ctx.has_project {
            out.push(Command::Handover);
        }
        out.extend([Command::Import, Command::Trash]);
        if let Some(can) = ctx.trash {
            if can.restore {
                out.push(Command::TrashRestore);
            }
            if can.delete {
                out.push(Command::TrashDelete);
            }
            if can.empty {
                out.push(Command::TrashEmpty);
            }
        }
        out.extend([
            Command::Snapshot,
            Command::Settings,
            Command::SetUpClaude,
            Command::VoiceSettings,
            Command::VaultSettings,
            Command::Shortcuts,
            Command::ReleaseNotes,
            Command::About,
            Command::Theme(ThemeSetting::System),
            Command::Theme(ThemeSetting::Light),
            Command::Theme(ThemeSetting::Dark),
        ]);
        out.extend(crate::type_scale::TextSize::ALL.map(Command::TextSize));
        out.extend(zoom_commands(ctx.zoom, ctx.zoom_max));
        out.extend([Command::Language(Locale::En), Command::Language(Locale::Fr)]);
        for setting in [ClaudeSetting::Resume, ClaudeSetting::Usage] {
            out.extend([
                Command::Claude(setting, true),
                Command::Claude(setting, false),
            ]);
        }
        if cfg!(windows) {
            out.extend([
                Command::Claude(ClaudeSetting::Flash, true),
                Command::Claude(ClaudeSetting::Flash, false),
            ]);
        }
        // macOS quits from the app menu (Cmd+Q), outside the registry.
        if !cfg!(target_os = "macos") {
            out.push(Command::Quit);
        }
        out
    }

    /// Its home in the menu bar (menus.md 4.10.5), or row-only, or
    /// Settings and the palette.
    pub fn home(self) -> Home {
        use MenuId as M;
        let menu = match self {
            Command::NewTopic
            | Command::NewEpic
            | Command::NewProject
            | Command::ContactNew
            | Command::VaultNew
            | Command::Capture
            | Command::TranscriptAdd
            | Command::Attach
            | Command::Export
            | Command::Import
            | Command::Handover
            | Command::Snapshot
            | Command::CloseTab
            | Command::CloseOtherTabs
            | Command::ReopenTab
            | Command::Settings
            | Command::Quit => M::File,
            Command::Undo
            | Command::Redo
            | Command::Cut
            | Command::Copy
            | Command::Paste
            | Command::SelectAll
            | Command::Md(crate::md_editor::Format::PastePlain)
            | Command::Rename
            | Command::MoveTo
            | Command::Delete => M::Edit,
            Command::ToggleView(_)
            | Command::ToggleTerminal
            | Command::ToggleFiles
            | Command::ToggleCommits
            | Command::ToggleSidebar
            | Command::ToggleBottom
            | Command::ToggleRight
            | Command::SplitRight
            | Command::SplitDown
            | Command::JoinGroups
            | Command::TabNextGroup
            | Command::TabPreviousGroup
            | Command::Zoom
            | Command::GrowArea
            | Command::ShrinkArea
            | Command::LayoutUndo
            | Command::LayoutReset
            | Command::Theme(_)
            | Command::ZoomIn
            | Command::ZoomOut
            | Command::ZoomReset
            | Command::ZoomTo(_)
            | Command::TerminalLarger
            | Command::TerminalSmaller
            | Command::SectionsCollapse
            | Command::SectionsExpand
            | Command::MdSource(_) => M::View,
            #[cfg(windows)]
            Command::ToggleChat => M::View,
            Command::Search
            | Command::GoTopic
            | Command::SwitchProject
            | Command::OpenKnowledge
            | Command::ContactGo
            | Command::GoToFile
            | Command::GoHeading
            | Command::GoInbox
            | Command::GoKnowledge
            | Command::QuestionsOpen
            | Command::ContactsOpen
            | Command::VaultGo
            | Command::VaultEntryGo
            | Command::Trash
            | Command::Back
            | Command::Forward
            | Command::NextTab
            | Command::PreviousTab
            | Command::Focus(_)
            | Command::NextArea
            | Command::PreviousArea => M::Go,
            Command::SetStatus(_)
            | Command::SetDue
            | Command::ClearDue
            | Command::ReportSet
            | Command::ReportClear
            | Command::Reported
            | Command::Unreported
            | Command::Show(_)
            | Command::OverviewMore
            | Command::OverviewLess
            | Command::FolderSwitch
            | Command::SetFolder
            | Command::AddFolder
            | Command::ShowFolders
            | Command::CommitMode
            | Command::FolderSettings
            | Command::FolderPull
            | Command::FolderFetch
            | Command::FolderBranch
            | Command::SaveFile
            | Command::KbVerify
            | Command::KbRetire
            | Command::KbMakeLive
            | Command::KbMerge
            | Command::KbKeepBoth(..)
            | Command::KbReplace(_)
            | Command::ReviewMemories
            | Command::ShowInactive
            | Command::KbFindDuplicates
            | Command::ShowQuestionsLate
            | Command::Contact(
                ContactCommand::JobTitle
                | ContactCommand::Company
                | ContactCommand::Address
                | ContactCommand::Merge,
            )
            | Command::Transcript(
                TranscriptCommand::Date
                | TranscriptCommand::AddPerson
                | TranscriptCommand::CopyCommand
                | TranscriptCommand::MarkNotProcessed,
            )
            | Command::TrashRestore
            | Command::TrashDelete
            | Command::TrashEmpty => M::Page,
            Command::ClaudeStart
            | Command::ClaudeRestart
            | Command::FreeNew
            | Command::ChatBrowser
            | Command::Dictate
            | Command::DictateStop
            | Command::OpenInVsCode
            | Command::VaultLock
            | Command::VaultUnlock
            | Command::VaultCreate
            | Command::SetUpClaude
            | Command::VoiceSettings => M::Tools,
            #[cfg(windows)]
            Command::ChatSignOut | Command::BrowserDevtools => M::Tools,
            Command::Shortcuts | Command::ReleaseNotes | Command::About => M::Help,
            Command::TextSize(_)
            | Command::Language(_)
            | Command::Claude(..)
            | Command::ProfileName
            | Command::ProfileJobTitle => return Home::Settings,
            // Palette only (components-vault.md 5).
            Command::VaultUnlockRecovery
            | Command::VaultReplaceRecovery
            | Command::VaultMakeRecovery
            | Command::VaultHelloSetup
            | Command::VaultChangeMaster
            | Command::VaultSettings => return Home::Settings,
            // The rows' own commands, and the views' own menus.
            Command::TreeCollapseAll
            | Command::KbMoveTo
            | Command::Question(_)
            | Command::Contact(_)
            | Command::VaultEntry(_)
            | Command::VaultRequest(_)
            | Command::Transcript(_)
            | Command::Folder(_)
            | Command::Md(_)
            | Command::AttachmentSave
            | Command::AttachmentOpen
            | Command::FilesIgnored(_)
            | Command::FilesRefresh
            | Command::FilesCollapse
            | Command::View(..) => return Home::RowOnly,
        };
        Home::Menu(menu)
    }

    /// Its label in a menu (4.10.8 rule 2): a toggle is named by what it
    /// shows, a choice by its value under its submenu; everything else
    /// reads as in the palette.
    pub fn menu_label(self, locale: Locale) -> String {
        use crate::theme::ThemeSetting;
        let key = match self {
            Command::ToggleView(view) => crate::shell::view_name(view),
            Command::ToggleTerminal => crate::shell::view_name(ViewId::Terminal),
            Command::ToggleFiles => crate::shell::view_name(ViewId::Files),
            Command::ToggleCommits => crate::shell::view_name(ViewId::Commits),
            #[cfg(windows)]
            Command::ToggleChat => crate::shell::view_name(ViewId::Chat),
            Command::ToggleSidebar => Key::AreaLeft,
            Command::ToggleBottom => Key::AreaBottom,
            Command::ToggleRight => Key::AreaRight,
            Command::Theme(ThemeSetting::System) => Key::SettingsThemeSystem,
            Command::Theme(ThemeSetting::Light) => Key::SettingsThemeLight,
            Command::Theme(ThemeSetting::Dark) => Key::SettingsThemeDark,
            Command::SetStatus(status) => crate::ui::status_key(status),
            Command::ZoomTo(step) => return crate::i18n::percent(locale, u64::from(step)),
            // One item for the two palette labels (4.10.5, View).
            Command::MdSource(_) => {
                return crate::md_editor::format_label(
                    crate::md_editor::Format::Source,
                    locale,
                    false,
                );
            }
            _ => return self.label(locale),
        };
        text(locale, key)
    }

    /// A destructive command: `danger` in a menu (components.md 5).
    pub fn is_destructive(self) -> bool {
        matches!(
            self,
            Command::Delete
                | Command::TrashDelete
                | Command::TrashEmpty
                | Command::Question(QuestionCommand::Delete)
                | Command::Contact(ContactCommand::Delete)
                | Command::VaultEntry(VaultCommand::Delete)
                | Command::Transcript(TranscriptCommand::Delete)
        )
    }

    /// Its label in the palette (4.10.8 rule 3): a toggle is "{object}:
    /// Show" or "{object}: Hide" by its state in `ctx`; anything else is
    /// [`Self::label`].
    pub fn palette_label(self, ctx: &Context, locale: Locale) -> String {
        let shown = match self {
            Command::ToggleSidebar => ctx.areas[0],
            Command::ToggleBottom => ctx.areas[1],
            Command::ToggleRight => ctx.areas[2],
            Command::ToggleTerminal => ctx.view_checked[ViewId::Terminal as usize],
            Command::ToggleFiles => ctx.view_checked[ViewId::Files as usize],
            Command::ToggleCommits => ctx.view_checked[ViewId::Commits as usize],
            #[cfg(windows)]
            Command::ToggleChat => ctx.view_checked[ViewId::Chat as usize],
            Command::ToggleView(view) => ctx.view_checked[view as usize],
            _ => return self.label(locale),
        };
        let key = if shown {
            Key::CmdViewHide
        } else {
            Key::CmdViewShow
        };
        let name = self.menu_label(locale);
        tr(locale, key, &[("view", Arg::Text(&name))])
    }

    pub fn label(self, locale: Locale) -> String {
        use crate::theme::ThemeSetting;
        let key = match self {
            Command::Md(f) => return crate::md_editor::format_label(f, locale, false),
            Command::MdSource(showing) => {
                return crate::md_editor::format_label(
                    crate::md_editor::Format::Source,
                    locale,
                    showing,
                );
            }
            Command::KbKeepBoth(a, b) => {
                let (a, b) = (a.min(b).to_string(), a.max(b).to_string());
                return tr(
                    locale,
                    Key::CmdKbKeepBoth,
                    &[("a", Arg::Text(&a)), ("b", Arg::Text(&b))],
                );
            }
            Command::KbReplace(id) => {
                return tr(
                    locale,
                    Key::CmdKbReplace,
                    &[("id", Arg::Text(&id.to_string()))],
                );
            }
            Command::KbVerify => Key::CmdKbVerify,
            Command::KbRetire => Key::CmdKbRetire,
            Command::KbMakeLive => Key::CmdKbMakeLive,
            Command::KbMerge => Key::CmdKbMerge,
            Command::ShowInactive => Key::CmdShowInactive,
            Command::KbFindDuplicates => Key::CmdKbFindDuplicates,
            Command::GoTopic => Key::CmdGoTopic,
            Command::SwitchProject => Key::CmdSwitchProject,
            Command::NewTopic => Key::CmdNewTopic,
            Command::NewEpic => Key::CmdNewEpic,
            Command::NewProject => Key::CmdNewProject,
            Command::TreeCollapseAll => Key::CmdTreeCollapseAll,
            Command::Capture => Key::CmdCapture,
            Command::GoInbox => Key::CmdGoInbox,
            Command::GoKnowledge => Key::CmdKbGo,
            Command::OpenKnowledge => Key::CmdKbOpen,
            Command::ReviewMemories => Key::CmdKbReview,
            Command::GoHeading => Key::CmdGoHeading,
            Command::SaveFile => Key::CmdSaveFile,
            Command::KbMoveTo => Key::KbMoveTo,
            Command::Back => Key::CmdBack,
            Command::Forward => Key::CmdForward,
            Command::Undo => Key::CmdUndo,
            Command::Redo => Key::CmdRedo,
            // Out of a context, a toggle reads as showing its object.
            Command::ToggleSidebar
            | Command::ToggleRight
            | Command::ToggleBottom
            | Command::ToggleTerminal
            | Command::ToggleFiles
            | Command::ToggleCommits => {
                let name = self.menu_label(locale);
                return tr(locale, Key::CmdViewShow, &[("view", Arg::Text(&name))]);
            }
            Command::GoToFile => Key::CmdGoToFile,
            Command::FilesIgnored(false) => Key::FilesShowIgnored,
            Command::FilesIgnored(true) => Key::CmdFilesIgnoredHide,
            Command::FilesRefresh => Key::CmdFilesRefresh,
            Command::FilesCollapse => Key::CmdFilesCollapse,
            Command::OpenInVsCode => Key::FoldersOpenVscode,
            #[cfg(windows)]
            Command::ToggleChat => {
                let name = self.menu_label(locale);
                return tr(locale, Key::CmdViewShow, &[("view", Arg::Text(&name))]);
            }
            Command::SplitRight => Key::CmdSplitRight,
            Command::SplitDown => Key::CmdSplitDown,
            Command::TabNextGroup => Key::CmdTabNextGroup,
            Command::TabPreviousGroup => Key::CmdTabPrevGroup,
            Command::JoinGroups => Key::CmdJoinGroups,
            Command::NextArea => Key::CmdNextArea,
            Command::PreviousArea => Key::CmdPrevArea,
            Command::Zoom => Key::CmdZoom,
            Command::GrowArea => Key::CmdGrowArea,
            Command::ShrinkArea => Key::CmdShrinkArea,
            Command::LayoutUndo => Key::CmdLayoutUndo,
            Command::LayoutReset => Key::CmdLayoutReset,
            Command::View(action, view) => {
                let key = match action {
                    ViewAction::Show => Key::CmdViewShow,
                    ViewAction::Hide => Key::CmdViewHide,
                    ViewAction::MoveTo(Place::Side(Side::Left)) => Key::CmdViewLeft,
                    ViewAction::MoveTo(Place::Side(Side::Right)) => Key::CmdViewRight,
                    ViewAction::MoveTo(Place::Side(Side::Bottom)) => Key::CmdViewBottom,
                    ViewAction::MoveTo(Place::Page) => Key::CmdViewPage,
                    ViewAction::SplitOff => Key::CmdViewSplitOff,
                };
                let name = text(locale, crate::shell::view_name(view));
                return tr(locale, key, &[("view", Arg::Text(&name))]);
            }
            Command::ChatBrowser => Key::ChatBrowser,
            #[cfg(windows)]
            Command::ChatSignOut => Key::ChatSignout,
            Command::ClaudeRestart => Key::CmdClaudeRestart,
            Command::ClaudeStart => Key::ToolClaudeStart,
            Command::FreeNew => Key::ToolFreeNew,
            #[cfg(windows)]
            Command::BrowserDevtools => Key::CmdBrowserDevtools,
            Command::TerminalLarger => Key::CmdTerminalLarger,
            Command::TerminalSmaller => Key::CmdTerminalSmaller,
            Command::SetFolder => Key::FoldersSet,
            Command::AddFolder => Key::CmdFoldersAdd,
            Command::ShowFolders => Key::CmdFoldersShow,
            Command::FolderSwitch => Key::CmdFolderSwitch,
            Command::CommitMode => Key::CmdCommitMode,
            Command::FolderSettings => Key::CmdFolderSettings,
            Command::FolderPull => Key::CmdFolderPull,
            Command::FolderFetch => Key::CmdFolderFetch,
            Command::FolderBranch => Key::CmdFolderBranch,
            Command::Folder(f) => match f {
                FolderCommand::Active => Key::CmdFolderActive,
                FolderCommand::Settings => Key::CmdFolderSettings,
                FolderCommand::Up => Key::CmdFolderUp,
                FolderCommand::Down => Key::CmdFolderDown,
                FolderCommand::Other => Key::FoldersChooseOther,
                FolderCommand::Locate => Key::CmdFolderLocate,
                FolderCommand::Copy => Key::CmdFolderCopy,
                FolderCommand::Show if cfg!(target_os = "macos") => Key::CmdFolderShowM,
                FolderCommand::Show if cfg!(windows) => Key::CmdFolderShowW,
                FolderCommand::Show => Key::CmdFolderShowL,
                FolderCommand::Remove(FolderLevel::Topic) => Key::CmdFolderRemoveTopic,
                FolderCommand::Remove(FolderLevel::Epic) => Key::CmdFolderRemoveEpic,
                FolderCommand::Remove(FolderLevel::Project) => Key::CmdFolderRemoveProject,
            },
            Command::Attach => Key::CmdAttach,
            Command::AttachmentSave => Key::CmdAttachmentSave,
            Command::AttachmentOpen => Key::CmdAttachmentOpen,
            Command::Export => Key::CmdExport,
            Command::Handover => Key::CmdHandover,
            Command::Import => Key::CmdImport,
            Command::Trash => Key::CmdGoTrash,
            Command::TrashRestore => Key::CmdTrashRestore,
            Command::TrashDelete => Key::CmdTrashDelete,
            Command::TrashEmpty => Key::CmdTrashEmpty,
            Command::ZoomIn => Key::CmdZoomIn,
            Command::ZoomOut => Key::CmdZoomOut,
            Command::ZoomReset => Key::CmdZoomReset,
            Command::Snapshot => Key::CmdSnapshot,
            Command::Settings => Key::CmdSettings,
            Command::Shortcuts => Key::CmdShortcuts,
            Command::Dictate => Key::CmdDictate,
            Command::DictateStop => Key::CmdDictateStop,
            Command::VoiceSettings => Key::CmdVoiceSettings,
            Command::Claude(ClaudeSetting::Resume, true) => Key::CmdResumeOn,
            Command::Claude(ClaudeSetting::Resume, false) => Key::CmdResumeOff,
            Command::Claude(ClaudeSetting::Flash, true) => Key::CmdFlashOn,
            Command::Claude(ClaudeSetting::Flash, false) => Key::CmdFlashOff,
            Command::Claude(ClaudeSetting::Usage, true) => Key::CmdUsageOn,
            Command::Claude(ClaudeSetting::Usage, false) => Key::CmdUsageOff,
            Command::CloseTab => Key::TabClose,
            Command::CloseOtherTabs => Key::TabCloseOthers,
            Command::ReopenTab => Key::TabReopen,
            Command::SetStatus(status) => {
                let name = text(locale, crate::ui::status_key(status));
                return tr(locale, Key::CmdSetStatus, &[("status", Arg::Text(&name))]);
            }
            Command::SetDue => Key::CmdDueSet,
            Command::ClearDue => Key::CmdDueClear,
            Command::Show(filter) => match filter {
                OverviewFilter::Blocked => Key::CmdShowBlocked,
                OverviewFilter::Idle => Key::CmdShowIdle,
                OverviewFilter::Done => Key::CmdShowDoneWeek,
                OverviewFilter::Decided => Key::CmdShowDecidedWeek,
                OverviewFilter::Created => Key::CmdShowCreatedWeek,
                OverviewFilter::StaleMemories => Key::CmdShowToCheck,
                // Overdue keeps the table's segment, the inbox "Go to
                // inbox": never listed (SHOW).
                OverviewFilter::Overdue | OverviewFilter::Inbox => Key::CmdGoInbox,
            },
            Command::OverviewMore => Key::CmdOverviewMore,
            Command::OverviewLess => Key::CmdOverviewLess,
            Command::SectionsCollapse => Key::CmdSectionsCollapse,
            Command::SectionsExpand => Key::CmdSectionsExpand,
            Command::TranscriptAdd => Key::CmdTranscriptAdd,
            Command::QuestionsOpen => Key::CmdQuestionsOpen,
            Command::ShowQuestionsLate => Key::CmdShowQuestionsLate,
            Command::ReportSet => Key::CmdReportSet,
            Command::ReportClear => Key::CmdReportClear,
            Command::Reported => Key::CmdReported,
            Command::Unreported => Key::CmdUnreported,
            Command::Question(q) => match q {
                QuestionCommand::Answer => Key::CmdQuestionAnswer,
                QuestionCommand::Edit => Key::CmdQuestionEdit,
                QuestionCommand::Date => Key::CmdQuestionDate,
                QuestionCommand::ClearDate => Key::CmdQuestionDateClear,
                QuestionCommand::Drop => Key::CmdQuestionDrop,
                QuestionCommand::Reopen => Key::CmdQuestionReopen,
                QuestionCommand::Move => Key::CmdQuestionMove,
                QuestionCommand::Delete => Key::CmdQuestionDelete,
            },
            Command::ContactsOpen => Key::CmdContactsOpen,
            Command::VaultGo => Key::CmdVaultGo,
            Command::VaultNew => Key::CmdVaultNew,
            Command::VaultEntryGo => Key::CmdVaultEntryGo,
            Command::VaultEntry(v) => match v {
                VaultCommand::CopyMain(kind) => {
                    crate::vault_model::copy_main_key(kind).unwrap_or(Key::VaultCopy)
                }
                VaultCommand::CopyUsername => Key::VaultCopyUsername,
                VaultCommand::CopyTotp => Key::VaultCopyTotp,
                VaultCommand::Reveal(VaultKind::ApiToken) => Key::CmdVaultRevealSecret,
                VaultCommand::Reveal(VaultKind::SecretNote) => Key::CmdVaultRevealNote,
                VaultCommand::Reveal(_) => Key::CmdVaultReveal,
                VaultCommand::Generate => Key::CmdVaultGenerate,
                VaultCommand::ChangeKind => Key::CmdVaultChangeKind,
                VaultCommand::EnvPaste => Key::CmdVaultEnvPaste,
                VaultCommand::EnvImport => Key::CmdVaultEnvImport,
                VaultCommand::FileChoose => Key::CmdVaultFileChoose,
                VaultCommand::Rename => Key::CmdVaultRename,
                VaultCommand::Move => Key::CmdVaultMove,
                VaultCommand::Delete => Key::CmdVaultDelete,
                VaultCommand::Access(true) => Key::CmdVaultAccessOn,
                VaultCommand::Access(false) => Key::CmdVaultAccessOff,
            },
            Command::VaultRequest(r) => match r {
                RequestCommand::Show => Key::CmdVaultRequestShow,
                RequestCommand::Allow => Key::CmdVaultRequestAllow,
                RequestCommand::AllowSession => Key::CmdVaultRequestAllowSession,
                RequestCommand::Deny => Key::CmdVaultRequestDeny,
            },
            Command::VaultLock => Key::CmdVaultLock,
            Command::VaultUnlock => Key::CmdVaultUnlock,
            Command::VaultCreate => Key::CmdVaultCreate,
            Command::VaultUnlockRecovery => Key::CmdVaultUnlockRecovery,
            Command::VaultReplaceRecovery => Key::CmdVaultReplaceRecovery,
            Command::VaultMakeRecovery => Key::CmdVaultMakeRecovery,
            Command::VaultHelloSetup => Key::VaultHelloSetupConfirm,
            Command::VaultChangeMaster => Key::CmdVaultChangeMaster,
            Command::VaultSettings => Key::CmdVaultSettings,
            Command::ContactGo => Key::CmdContactGo,
            Command::ContactNew => Key::CmdContactNew,
            Command::Contact(c) => match c {
                ContactCommand::Rename => Key::CmdContactRename,
                ContactCommand::JobTitle => Key::CmdContactJobTitle,
                ContactCommand::Company => Key::CmdContactCompany,
                ContactCommand::Address => Key::CmdContactAddress,
                ContactCommand::Move => Key::CmdContactMove,
                ContactCommand::Merge => Key::CmdContactMerge,
                ContactCommand::Delete => Key::CmdContactDelete,
            },
            Command::Transcript(r) => match r {
                TranscriptCommand::Rename => Key::CmdTranscriptRename,
                TranscriptCommand::Date => Key::CmdTranscriptDate,
                TranscriptCommand::AddPerson => Key::CmdTranscriptPerson,
                TranscriptCommand::CopyCommand => Key::ReadyCopyCommand,
                TranscriptCommand::MarkNotProcessed => Key::TranscriptMarkNotProcessed,
                TranscriptCommand::Delete => Key::TranscriptDelete,
            },
            Command::ProfileName => Key::CmdProfileName,
            Command::ProfileJobTitle => Key::CmdProfileJobTitle,
            Command::Theme(setting) => {
                let value = text(
                    locale,
                    match setting {
                        ThemeSetting::System => Key::SettingsThemeSystem,
                        ThemeSetting::Light => Key::SettingsThemeLight,
                        ThemeSetting::Dark => Key::SettingsThemeDark,
                    },
                );
                return tr(locale, Key::CmdTheme, &[("value", Arg::Text(&value))]);
            }
            Command::TextSize(size) => {
                let value = text(locale, text_size_key(size));
                return tr(locale, Key::CmdTextSize, &[("value", Arg::Text(&value))]);
            }
            Command::ZoomTo(step) => {
                let value = crate::i18n::percent(locale, u64::from(step));
                return tr(locale, Key::CmdZoomTo, &[("value", Arg::Text(&value))]);
            }
            Command::Search => Key::CmdSearch,
            Command::Quit => Key::CmdQuit,
            Command::About => Key::CmdAbout,
            Command::ReleaseNotes => Key::SettingsReleaseNotes,
            Command::SetUpClaude => Key::CmdSetup,
            Command::Cut => Key::MdCut,
            Command::Copy => Key::MdCopy,
            Command::Paste => Key::MdPaste,
            Command::SelectAll => Key::CmdSelectAll,
            Command::Rename => Key::TreeRename,
            Command::MoveTo => Key::CmdMoveTo,
            Command::Delete => Key::CommonDelete,
            Command::NextTab => Key::ShortcutsNextTab,
            Command::PreviousTab => Key::ShortcutsPreviousTab,
            Command::Focus(FocusArea::Projects) => Key::ShortcutsFocusProjects,
            Command::Focus(FocusArea::Page) => Key::ShortcutsFocusPage,
            Command::Focus(FocusArea::Terminal) => Key::ShortcutsFocusTerminal,
            Command::Focus(FocusArea::Chat) => Key::ShortcutsFocusChat,
            Command::ToggleView(view) => {
                let name = text(locale, crate::shell::view_name(view));
                return tr(locale, Key::CmdViewShow, &[("view", Arg::Text(&name))]);
            }
            Command::Language(target) => {
                return tr(
                    locale,
                    Key::CmdLanguage,
                    &[("value", Arg::Text(target.native_name()))],
                );
            }
        };
        text(locale, key)
    }
}

/// The zoom commands of layout.md 4.9: "Zoom out" not at the floor,
/// "Zoom in" not at the largest step that fits, "Reset zoom" not at 100%,
/// and "Zoom: 150%" for each step that fits.
pub fn zoom_commands(applied: u16, max: u16) -> Vec<Command> {
    use crate::zoom::{DEFAULT, STEPS};
    let applied = if applied == 0 { DEFAULT } else { applied };
    let max = if max == 0 {
        STEPS[STEPS.len() - 1]
    } else {
        max
    };
    let mut out = Vec::new();
    if applied < max {
        out.push(Command::ZoomIn);
    }
    if applied > STEPS[0] {
        out.push(Command::ZoomOut);
    }
    if applied != DEFAULT {
        out.push(Command::ZoomReset);
    }
    out.extend(
        STEPS
            .iter()
            .filter(|s| **s <= max)
            .map(|s| Command::ZoomTo(*s)),
    );
    out
}

/// The name of a Text size value, in Settings and in the palette.
pub fn text_size_key(size: crate::type_scale::TextSize) -> Key {
    use crate::type_scale::TextSize;
    match size {
        TextSize::Small => Key::SettingsTextSizeSmall,
        TextSize::Default => Key::SettingsTextSizeDefault,
        TextSize::Large => Key::SettingsTextSizeLarge,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dictation_commands_follow_the_editor_and_the_take() {
        let none = Command::available(Context::default());
        assert!(!none.contains(&Command::Dictate));
        assert!(!none.contains(&Command::DictateStop));
        assert!(none.contains(&Command::VoiceSettings));
        let editor = Command::available(Context {
            dictate: true,
            ..Context::default()
        });
        assert!(editor.contains(&Command::Dictate));
        let take = Command::available(Context {
            dictate: true,
            dictating: true,
            ..Context::default()
        });
        assert!(take.contains(&Command::DictateStop));
        assert_eq!(Command::Dictate.label(Locale::Fr), "Dicter");
        assert_eq!(
            crate::command_keys::first_keys(Command::Dictate, Locale::En, false),
            ["Ctrl", "Shift", "Space"]
        );
        assert_eq!(Command::VoiceSettings.label(Locale::En), "Voice settings");
    }

    #[test]
    fn a_focused_folder_offers_what_its_keys_do() {
        let inherited = FocusedFolder {
            own: false,
            ..FocusedFolder::default()
        };
        assert_eq!(
            folder_commands(inherited),
            [
                FolderCommand::Active,
                FolderCommand::Copy,
                FolderCommand::Show
            ]
        );
        let own = FocusedFolder {
            own: true,
            active: true,
            up: true,
            level: FolderLevel::Epic,
            ..FocusedFolder::default()
        };
        assert_eq!(
            folder_commands(own),
            [
                FolderCommand::Settings,
                FolderCommand::Up,
                FolderCommand::Other,
                FolderCommand::Copy,
                FolderCommand::Show,
                FolderCommand::Remove(FolderLevel::Epic),
            ]
        );
        let missing = FocusedFolder {
            missing: true,
            ..FocusedFolder::default()
        };
        assert!(folder_commands(missing).contains(&FolderCommand::Locate));
        assert!(!folder_commands(missing).contains(&FolderCommand::Active));
        let listed = Command::available(Context {
            on_record: true,
            folder: Some(own),
            ..Context::default()
        });
        assert!(listed.contains(&Command::Folder(FolderCommand::Remove(FolderLevel::Epic))));
        assert_eq!(
            Command::Folder(FolderCommand::Remove(FolderLevel::Epic)).label(Locale::En),
            "Remove folder from this epic"
        );
        assert!(
            !Command::available(Context::default())
                .iter()
                .any(|c| matches!(c, Command::Folder(_)))
        );
    }

    #[test]
    fn attachment_commands_follow_the_editor_and_the_file() {
        let none = Command::available(Context::default());
        assert!(!none.contains(&Command::Attach));
        assert!(!none.contains(&Command::AttachmentSave));
        let both = Command::available(Context {
            attach: true,
            attachment: true,
            attachment_openable: true,
            ..Context::default()
        });
        let program = Command::available(Context {
            attachment: true,
            ..Context::default()
        });
        assert!(!program.contains(&Command::AttachmentOpen));
        assert!(both.contains(&Command::Attach));
        assert!(both.contains(&Command::AttachmentSave));
        assert!(both.contains(&Command::AttachmentOpen));
        assert!(!none.contains(&Command::AttachmentOpen));
        assert_eq!(Command::Attach.label(Locale::En), "Attach files\u{2026}");
        assert_eq!(
            Command::AttachmentSave.label(Locale::En),
            "Save file as\u{2026}"
        );
        assert_eq!(
            crate::command_keys::first_keys(Command::Attach, Locale::En, false),
            ["Ctrl", "Shift", "A"]
        );
    }

    #[test]
    fn page_commands_appear_only_where_they_act() {
        let none = Command::available(Context::default());
        assert!(!none.contains(&Command::NewTopic));
        assert!(none.contains(&Command::NewProject));
        assert!(!none.contains(&Command::Back));
        let topic = Command::available(Context {
            has_project: true,
            on_topic: true,
            on_record: true,
            can_back: true,
            can_forward: false,
            ..Context::default()
        });
        assert!(topic.contains(&Command::SetStatus(Status::Blocked)));
        assert!(topic.contains(&Command::Back));
        assert!(topic.contains(&Command::TreeCollapseAll));
        assert!(
            !none.contains(&Command::TreeCollapseAll),
            "no project, no tree"
        );
        assert_eq!(
            Command::TreeCollapseAll.label(Locale::En),
            "Projects: Collapse all"
        );
        assert!(!topic.contains(&Command::Forward));
    }

    #[test]
    fn collapse_and_expand_all_are_offered_only_when_they_change_something() {
        let page = |folds| {
            Command::available(Context {
                has_project: true,
                on_record: true,
                folds,
                ..Context::default()
            })
        };
        let none = page((false, false));
        assert!(!none.contains(&Command::SectionsCollapse));
        assert!(!none.contains(&Command::SectionsExpand));
        let open = page((true, false));
        assert!(open.contains(&Command::SectionsCollapse));
        assert!(!open.contains(&Command::SectionsExpand));
        let both = page((true, true));
        assert!(both.contains(&Command::SectionsExpand));
    }

    #[test]
    fn due_and_overview_commands_appear_only_with_their_target() {
        let page = |due, overview| {
            Command::available(Context {
                has_project: true,
                on_record: true,
                due,
                overview,
                ..Context::default()
            })
        };
        let undated = page(Some(false), None);
        assert!(undated.contains(&Command::SetDue));
        assert!(!undated.contains(&Command::ClearDue), "nothing to clear");
        assert!(page(Some(true), None).contains(&Command::ClearDue));
        let none = Command::available(Context::default());
        assert!(!none.contains(&Command::SetDue));
        assert!(!none.contains(&Command::Show(OverviewFilter::Blocked)));
        let project = page(Some(false), Some(false));
        assert!(project.contains(&Command::Show(OverviewFilter::StaleMemories)));
        assert!(project.contains(&Command::OverviewMore));
        assert!(!project.contains(&Command::OverviewLess));
        assert!(page(None, Some(true)).contains(&Command::OverviewLess));
        assert_eq!(Command::SetDue.label(Locale::En), "Set due date\u{2026}");
        assert_eq!(
            Command::ClearDue.label(Locale::Fr),
            "Effacer l\u{2019}\u{e9}ch\u{e9}ance"
        );
        assert_eq!(
            Command::Show(OverviewFilter::Idle).label(Locale::En),
            "Show topics with no activity"
        );
        assert_eq!(
            Command::OverviewMore.label(Locale::Fr),
            "Vue d\u{2019}ensemble\u{a0}: afficher plus"
        );
        assert_eq!(
            crate::command_keys::first_keys(Command::SetDue, Locale::En, false),
            ["D"]
        );
    }

    #[test]
    fn labels_come_from_the_catalogue_in_both_languages() {
        assert_eq!(
            Command::SetStatus(Status::Blocked).label(Locale::En),
            "Set status: Blocked"
        );
        assert_eq!(
            Command::Theme(crate::theme::ThemeSetting::Dark).label(Locale::En),
            "Theme: Dark"
        );
        for command in Command::available(Context {
            has_project: true,
            on_topic: true,
            on_record: true,
            can_back: true,
            can_forward: true,
            due: Some(true),
            overview: Some(false),
            ..Context::default()
        }) {
            for locale in Locale::ALL {
                let label = command.label(locale);
                assert!(!label.is_empty() && !label.contains('{'), "{command:?}");
            }
        }
    }

    #[test]
    fn add_a_transcript_is_offered_on_a_topic_or_an_epic_only() {
        let on = |transcript_add| {
            Command::available(Context {
                has_project: true,
                on_record: true,
                transcript_add,
                ..Context::default()
            })
        };
        assert!(on(true).contains(&Command::TranscriptAdd));
        assert!(!on(false).contains(&Command::TranscriptAdd));
        assert_eq!(Command::TranscriptAdd.label(Locale::En), "Add a transcript");
    }

    #[test]
    fn a_transcript_page_offers_its_commands_with_their_keys() {
        use TranscriptCommand as R;
        let on = |processed| {
            Command::available(Context {
                has_project: true,
                transcript: Some(processed),
                ..Context::default()
            })
        };
        let open = on(false);
        for r in [R::Rename, R::Date, R::AddPerson, R::CopyCommand, R::Delete] {
            assert!(open.contains(&Command::Transcript(r)), "{r:?}");
        }
        assert!(!open.contains(&Command::Transcript(R::MarkNotProcessed)));
        assert!(on(true).contains(&Command::Transcript(R::MarkNotProcessed)));
        assert!(!Command::available(Context::default()).contains(&Command::Transcript(R::Rename)));
        for r in [R::Rename, R::Date, R::AddPerson, R::CopyCommand, R::Delete] {
            assert!(
                !crate::command_keys::first_keys(Command::Transcript(r), Locale::En, false)
                    .is_empty(),
                "{r:?}"
            );
        }
    }

    #[test]
    fn a_vault_entrys_commands_follow_its_kind_and_what_it_holds() {
        use VaultCommand as V;
        let on = |entry| {
            Command::available(Context {
                vault: Some(VaultState::default()),
                vault_entry: entry,
                ..Context::default()
            })
        };
        let has = |list: &[Command], v| list.contains(&Command::VaultEntry(v));
        assert!(on(None).contains(&Command::VaultEntryGo));
        assert!(!has(&on(None), V::Rename));
        let entry = |kind, main| ShownEntry {
            kind,
            main,
            username: false,
            totp: false,
            rows: true,
            access: Some(false),
        };
        let login = on(Some(entry(VaultKind::Login, true)));
        assert!(has(&login, V::CopyMain(VaultKind::Login)) && has(&login, V::Generate));
        assert!(!has(&login, V::CopyUsername) && !has(&login, V::EnvImport));
        assert!(has(&login, V::Access(true)) && !has(&login, V::Access(false)));
        let empty = on(Some(entry(VaultKind::Login, false)));
        assert!(!has(&empty, V::CopyMain(VaultKind::Login)));
        let env = on(Some(entry(VaultKind::EnvVars, false)));
        assert!(has(&env, V::EnvPaste) && has(&env, V::EnvImport) && !has(&env, V::Generate));
        assert!(has(
            &on(Some(entry(VaultKind::Certificate, false))),
            V::FileChoose
        ));
        // Stacked, the table alone: nothing that needs the entry's rows.
        let table = on(Some(ShownEntry {
            rows: false,
            ..entry(VaultKind::Login, true)
        }));
        assert!(has(&table, V::CopyMain(VaultKind::Login)) && has(&table, V::Move));
        assert!(!has(&table, V::Reveal(VaultKind::Login)) && !has(&table, V::Generate));
        let label = |v| Command::VaultEntry(v).label(Locale::En);
        assert_eq!(label(V::CopyMain(VaultKind::ApiToken)), "Copy secret");
        assert_eq!(label(V::Reveal(VaultKind::SecretNote)), "Reveal note");
        assert_eq!(label(V::Reveal(VaultKind::Server)), "Reveal password");
    }

    #[test]
    fn question_report_and_contact_commands_follow_their_target() {
        let page = |report, question, on_contact| {
            Command::available(Context {
                has_project: true,
                on_record: true,
                report,
                question,
                on_contact,
                ..Context::default()
            })
        };
        let plain = page(None, None, false);
        // Who writes what: no hand-made question.
        assert!(!plain.iter().any(|c| c.label(Locale::En) == "New question"));
        assert!(plain.contains(&Command::ContactGo));
        assert!(
            !plain.contains(&Command::ReportSet),
            "a project has no Report to"
        );
        let unset = page(Some((false, false)), None, false);
        assert!(unset.contains(&Command::ReportSet));
        assert!(!unset.contains(&Command::ReportClear));
        let set = page(Some((true, false)), None, false);
        assert!(set.contains(&Command::Reported) && !set.contains(&Command::Unreported));
        let open = page(
            None,
            Some(FocusedQuestion {
                open: true,
                dated: false,
            }),
            false,
        );
        assert!(open.contains(&Command::Question(QuestionCommand::Answer)));
        assert!(!open.contains(&Command::Question(QuestionCommand::ClearDate)));
        assert!(!open.contains(&Command::Question(QuestionCommand::Reopen)));
        let closed = page(None, Some(FocusedQuestion::default()), false);
        assert!(closed.contains(&Command::Question(QuestionCommand::Reopen)));
        assert!(!closed.contains(&Command::Question(QuestionCommand::Answer)));
        assert!(page(None, None, true).contains(&Command::Contact(ContactCommand::Merge)));
        assert!(!plain.contains(&Command::Contact(ContactCommand::Merge)));
        assert_eq!(
            Command::ContactGo.label(Locale::En),
            "Go to contact\u{2026}"
        );
        assert_eq!(
            crate::command_keys::first_keys(
                Command::Question(QuestionCommand::Answer),
                Locale::En,
                false
            ),
            ["A"]
        );
    }

    #[test]
    fn shortcuts_name_the_platform_keys() {
        assert_eq!(
            crate::command_keys::first_keys(Command::NewTopic, Locale::En, false),
            ["Ctrl", "T"]
        );
        assert_eq!(
            crate::command_keys::first_keys(Command::Capture, Locale::Fr, false),
            ["Ctrl", "N"]
        );
        assert_eq!(
            crate::command_keys::first_keys(Command::Back, Locale::En, true),
            ["\u{2318}", "["]
        );
    }

    #[test]
    fn every_platform_has_the_browser_link() {
        let commands = Command::available(Context::default());
        assert!(commands.contains(&Command::ChatBrowser));
        assert_eq!(
            Command::ChatBrowser.label(Locale::En),
            "Open claude.ai in your browser"
        );
    }

    #[test]
    fn view_commands_follow_where_each_view_is() {
        let mut views = [None; ViewId::ALL.len()];
        views[ViewId::Terminal as usize] = Some(ViewState {
            place: Some(Place::Side(Side::Right)),
            visible: true,
            can_split: true,
        });
        views[ViewId::Projects as usize] = Some(ViewState {
            place: None,
            visible: false,
            can_split: false,
        });
        let commands = Command::available(Context {
            views,
            focused_view: Some(ViewId::Terminal),
            ..Context::default()
        });
        let terminal = |a| Command::View(a, ViewId::Terminal);
        assert!(commands.contains(&terminal(ViewAction::Hide)));
        assert!(!commands.contains(&terminal(ViewAction::Show)));
        assert!(!commands.contains(&terminal(ViewAction::MoveTo(Place::Side(Side::Right)))));
        assert!(commands.contains(&terminal(ViewAction::MoveTo(Place::Side(Side::Bottom)))));
        assert!(commands.contains(&terminal(ViewAction::SplitOff)));
        assert!(commands.contains(&Command::View(ViewAction::Show, ViewId::Projects)));
        // The focused view's commands rank before the others.
        let first_terminal = commands
            .iter()
            .position(|c| matches!(c, Command::View(_, ViewId::Terminal)));
        let first_projects = commands
            .iter()
            .position(|c| matches!(c, Command::View(_, ViewId::Projects)));
        assert!(first_terminal < first_projects);
        assert!(commands.contains(&Command::LayoutReset));
        assert!(!commands.contains(&Command::JoinGroups), "one group");
        assert_eq!(
            terminal(ViewAction::MoveTo(Place::Side(Side::Bottom))).label(Locale::Fr),
            "Terminal\u{a0}: déplacer dans le panneau du bas"
        );
        assert_eq!(
            Command::View(ViewAction::Show, ViewId::Projects).label(Locale::En),
            "Projects: Show"
        );
        assert_eq!(
            crate::command_keys::first_keys(Command::ToggleRight, Locale::En, false),
            ["Ctrl", "Shift", "B"]
        );
        assert_eq!(
            crate::command_keys::first_keys(Command::SplitRight, Locale::En, true),
            ["\u{2318}", "\\"]
        );
    }

    #[cfg(windows)]
    #[test]
    fn the_chat_commands_exist_on_windows() {
        let right = Command::available(Context::default());
        assert!(right.contains(&Command::ToggleChat));
        assert!(right.contains(&Command::ChatSignOut));
        // 4.10.8 rule 3: a toggle reads by its state in the palette.
        let mut ctx = Context::default();
        assert_eq!(
            Command::ToggleChat.palette_label(&ctx, Locale::Fr),
            "Chat\u{a0}: afficher"
        );
        ctx.view_checked[ViewId::Chat as usize] = true;
        assert_eq!(
            Command::ToggleChat.palette_label(&ctx, Locale::En),
            "Chat: Hide"
        );
        ctx.areas[0] = true;
        assert_eq!(
            Command::ToggleSidebar.palette_label(&ctx, Locale::En),
            "Left sidebar: Hide"
        );
        assert_eq!(
            crate::command_keys::first_keys(Command::ToggleChat, Locale::En, false),
            ["Ctrl", "Shift", "H"]
        );
    }

    #[test]
    fn zoom_commands_hide_what_does_nothing() {
        let c = zoom_commands(100, 150);
        assert!(c.contains(&Command::ZoomIn));
        assert!(c.contains(&Command::ZoomOut));
        assert!(!c.contains(&Command::ZoomReset));
        assert!(!c.contains(&Command::ZoomTo(175)));
        assert!(c.contains(&Command::ZoomTo(150)));
        let c = zoom_commands(150, 150);
        assert!(!c.contains(&Command::ZoomIn));
        assert!(c.contains(&Command::ZoomReset));
        let c = zoom_commands(90, 200);
        assert!(!c.contains(&Command::ZoomOut));
        assert_eq!(
            Command::ZoomTo(150).label(Locale::Fr),
            "Zoom\u{a0}: 150\u{202f}%"
        );
    }
}
