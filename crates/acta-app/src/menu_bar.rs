//! The menus of the menu bar (docs/design/menus.md 4.10.5), built from the
//! command registry (`commands.rs`) and the page's context. One builder
//! serves the three platforms: macOS turns the result into GPUI menus
//! (`command_keys::gpui_menus`), Windows and Linux draw it in the titlebar
//! (`menu_bar_ui.rs`).
//!
//! An item that does not apply now is disabled, never hidden, so the menu
//! always shows where things are (4.10.3); hidden only is what this
//! platform does not have.

use crate::commands::{Command, Context, FocusArea, MenuId, PageKind, SHOW};
use crate::i18n::{Key, Locale, text};
use crate::layout::ViewId;
use crate::theme::ThemeSetting;

/// The mark in an item's leading slot (4.10.5).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mark {
    None,
    /// A toggle that is on.
    Check,
    /// The current choice among several (Theme, Zoom, Set status).
    Dot,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Entry {
    Item {
        command: Command,
        label: String,
        enabled: bool,
        mark: Mark,
    },
    /// One level, never deeper (4.10.5). `command` is the command whose
    /// key the parent shows (Set status shows `S`), if any.
    Submenu {
        label: String,
        items: Vec<Entry>,
        enabled: bool,
        hint: Option<Command>,
    },
    /// The Page menu's first line: what it acts on. Not an item.
    Header(String),
    Separator,
}

impl Entry {
    /// An item that can take the keyboard (disabled items are stops too,
    /// 4.10.7); separators and the header are skipped.
    pub fn is_stop(&self) -> bool {
        matches!(self, Entry::Item { .. } | Entry::Submenu { .. })
    }

    pub fn enabled(&self) -> bool {
        match self {
            Entry::Item { enabled, .. } | Entry::Submenu { enabled, .. } => *enabled,
            _ => false,
        }
    }

    pub fn label(&self) -> &str {
        match self {
            Entry::Item { label, .. } | Entry::Submenu { label, .. } => label,
            Entry::Header(text) => text,
            Entry::Separator => "",
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct BarMenu {
    pub id: MenuId,
    pub title: String,
    /// The Page menu on a page with nothing of its own (4.10.4).
    pub enabled: bool,
    pub items: Vec<Entry>,
}

/// The platform the menus are built for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Platform {
    pub macos: bool,
    pub windows: bool,
}

impl Platform {
    pub fn current() -> Self {
        Platform {
            macos: cfg!(target_os = "macos"),
            windows: cfg!(windows),
        }
    }
}

/// Builds one menu's items, the availability read from `available`.
struct Builder<'a> {
    available: &'a [Command],
    locale: Locale,
    items: Vec<Entry>,
}

impl Builder<'_> {
    fn on(&self, command: Command) -> bool {
        self.available.contains(&command)
    }

    fn item(&mut self, command: Command) -> &mut Self {
        let enabled = self.on(command);
        self.push(command, enabled, Mark::None)
    }

    fn push(&mut self, command: Command, enabled: bool, mark: Mark) -> &mut Self {
        self.items.push(Entry::Item {
            command,
            label: command.menu_label(self.locale),
            enabled,
            mark,
        });
        self
    }

    fn sep(&mut self) -> &mut Self {
        if !matches!(self.items.last(), None | Some(Entry::Separator)) {
            self.items.push(Entry::Separator);
        }
        self
    }

    fn sub(&mut self, key: Key, hint: Option<Command>, items: Vec<Entry>) -> &mut Self {
        let enabled = items.iter().any(Entry::enabled);
        self.items.push(Entry::Submenu {
            label: text(self.locale, key),
            items,
            enabled,
            hint,
        });
        self
    }

    fn child(&self) -> Builder<'_> {
        Builder {
            available: self.available,
            locale: self.locale,
            items: Vec::new(),
        }
    }

    fn done(mut self) -> Vec<Entry> {
        if matches!(self.items.last(), Some(Entry::Separator)) {
            self.items.pop();
        }
        self.items
    }
}

/// The menus for `ctx`, in order. `header` is the Page menu's first line
/// ("Topic T-42 Embed the terminal"), when the page has one.
pub fn build(
    ctx: &Context,
    header: Option<String>,
    locale: Locale,
    platform: Platform,
) -> Vec<BarMenu> {
    let available = Command::available(*ctx);
    MenuId::ALL
        .into_iter()
        .map(|id| {
            let mut b = Builder {
                available: &available,
                locale,
                items: Vec::new(),
            };
            match id {
                MenuId::File => file(&mut b, ctx, platform),
                MenuId::Edit => edit(&mut b),
                MenuId::View => view(&mut b, ctx, platform),
                MenuId::Go => go(&mut b, ctx, platform),
                MenuId::Page => page(&mut b, ctx, header.clone()),
                MenuId::Tools => tools(&mut b, ctx, platform),
                MenuId::Help => help(&mut b, ctx, platform),
            }
            let items = b.done();
            let enabled = id != MenuId::Page || items.iter().any(Entry::is_stop);
            BarMenu {
                id,
                title: text(locale, id.title_key(platform.macos)),
                enabled,
                items,
            }
        })
        .collect()
}

fn file(b: &mut Builder, ctx: &Context, platform: Platform) {
    b.item(Command::NewTopic)
        .item(Command::NewEpic)
        .item(Command::NewProject)
        .item(Command::ContactNew)
        .item(Command::KbFromFile);
    // Hidden until the vault exists (menus.md 4.10.5).
    if ctx.vault.is_some() {
        b.item(Command::VaultNew);
    }
    b.sep()
        .item(Command::Capture)
        .item(Command::TranscriptAdd)
        .item(Command::Attach)
        .sep()
        .item(Command::Export)
        .item(Command::Import)
        .item(Command::Handover)
        .item(Command::Snapshot)
        .sep()
        .item(Command::CloseTab)
        .item(Command::CloseOtherTabs)
        .item(Command::ReopenTab);
    // macOS: Settings... and Quit are in the app menu.
    if !platform.macos {
        b.sep().item(Command::Settings).sep().item(Command::Quit);
    }
}

fn edit(b: &mut Builder) {
    b.item(Command::Undo)
        .item(Command::Redo)
        .sep()
        .item(Command::Cut)
        .item(Command::Copy)
        .item(Command::Paste)
        .item(Command::Md(crate::md_editor::Format::PastePlain))
        .item(Command::SelectAll)
        .sep()
        .item(Command::Rename)
        .item(Command::MoveTo)
        .item(Command::CopyMarkdown)
        .sep()
        .item(Command::Delete);
}

fn view(b: &mut Builder, ctx: &Context, platform: Platform) {
    let checked = |v: ViewId| ctx.view_checked[v as usize];
    let toggle = |b: &mut Builder, command: Command, on: bool| {
        b.push(command, true, if on { Mark::Check } else { Mark::None });
    };
    for view in [ViewId::Projects, ViewId::Inbox, ViewId::Knowledge] {
        toggle(b, Command::ToggleView(view), checked(view));
    }
    toggle(b, Command::ToggleTerminal, checked(ViewId::Terminal));
    #[cfg(windows)]
    toggle(b, Command::ToggleChat, checked(ViewId::Chat));
    if platform.windows {
        toggle(
            b,
            Command::ToggleView(ViewId::AgentBrowser),
            checked(ViewId::AgentBrowser),
        );
    }
    for view in [ViewId::FreeClaude, ViewId::Sessions] {
        toggle(b, Command::ToggleView(view), checked(view));
    }
    toggle(b, Command::ToggleFiles, checked(ViewId::Files));
    toggle(b, Command::ToggleCommits, checked(ViewId::Commits));
    b.sep();
    for (command, on) in [
        (Command::ToggleSidebar, ctx.areas[0]),
        (Command::ToggleBottom, ctx.areas[1]),
        (Command::ToggleRight, ctx.areas[2]),
    ] {
        toggle(b, command, on);
    }
    b.sep();
    let mut layout = b.child();
    layout
        .item(Command::SplitRight)
        .item(Command::SplitDown)
        .item(Command::JoinGroups)
        .sep()
        .item(Command::TabNextGroup)
        .item(Command::TabPreviousGroup)
        .sep()
        .item(Command::Zoom)
        .item(Command::GrowArea)
        .item(Command::ShrinkArea);
    let layout = layout.done();
    b.sub(Key::LayoutMenu, None, layout)
        .item(Command::LayoutUndo)
        .item(Command::LayoutReset)
        .sep();
    let mut theme = b.child();
    for setting in [
        ThemeSetting::System,
        ThemeSetting::Light,
        ThemeSetting::Dark,
    ] {
        let mark = if ctx.theme == setting {
            Mark::Dot
        } else {
            Mark::None
        };
        theme.push(Command::Theme(setting), true, mark);
    }
    let theme = theme.done();
    b.sub(Key::MenuTheme, None, theme);
    let mut zoom = b.child();
    zoom.item(Command::ZoomIn)
        .item(Command::ZoomOut)
        .item(Command::ZoomReset)
        .sep();
    let applied = if ctx.zoom == 0 {
        crate::zoom::DEFAULT
    } else {
        ctx.zoom
    };
    for command in crate::commands::zoom_commands(ctx.zoom, ctx.zoom_max) {
        if let Command::ZoomTo(step) = command {
            let mark = if step == applied {
                Mark::Dot
            } else {
                Mark::None
            };
            zoom.push(command, true, mark);
        }
    }
    zoom.sep()
        .push(Command::TerminalLarger, true, Mark::None)
        .push(Command::TerminalSmaller, true, Mark::None);
    let zoom = zoom.done();
    b.sub(Key::MenuZoom, None, zoom)
        .sep()
        .item(Command::SectionsCollapse)
        .item(Command::SectionsExpand);
    // One item for "Show Markdown source" / "Show formatted text",
    // checked while editors show their source.
    let source = ctx.md_editor;
    b.push(
        Command::MdSource(source.unwrap_or(false)),
        source.is_some(),
        if source == Some(true) {
            Mark::Check
        } else {
            Mark::None
        },
    );
}

fn go(b: &mut Builder, ctx: &Context, platform: Platform) {
    b.item(Command::Search)
        .item(Command::GoTopic)
        .item(Command::SwitchProject)
        .item(Command::OpenKnowledge)
        .item(Command::ContactGo)
        .push(Command::GoToFile, ctx.files.is_some(), Mark::None)
        .push(Command::GoHeading, ctx.on_doc, Mark::None)
        .sep()
        .item(Command::GoInbox)
        .item(Command::GoKnowledge)
        .item(Command::QuestionsOpen)
        .item(Command::ContactsOpen);
    // Hidden until the vault exists (menus.md 4.10.5).
    if ctx.vault.is_some() {
        b.item(Command::VaultGo);
    }
    b.item(Command::Trash)
        .sep()
        .item(Command::Back)
        .item(Command::Forward)
        .sep()
        .item(Command::NextTab)
        .item(Command::PreviousTab)
        .sep()
        .item(Command::Focus(FocusArea::Projects))
        .item(Command::Focus(FocusArea::Page))
        .item(Command::Focus(FocusArea::Terminal));
    if platform.windows {
        b.item(Command::Focus(FocusArea::Chat));
    }
    b.item(Command::NextArea).item(Command::PreviousArea);
}

/// The Page menu: its header, then the page's own commands (4.10.5).
/// The Page menu has something to do on this kind of page (4.10.5);
/// its title is disabled otherwise.
pub fn page_menu_on(kind: PageKind) -> bool {
    !matches!(
        kind,
        PageKind::None
            | PageKind::Settings
            | PageKind::Shortcuts
            | PageKind::Contacts
            | PageKind::Other
    )
}

fn page(b: &mut Builder, ctx: &Context, header: Option<String>) {
    let kind = ctx.page;
    if !page_menu_on(kind) {
        return;
    }
    if let Some(header) = header {
        b.items.push(Entry::Header(header));
        b.items.push(Entry::Separator);
    }
    let report = |b: &mut Builder| {
        let reported = ctx.report.is_some_and(|r| r.1);
        b.item(Command::ReportSet).item(Command::ReportClear).push(
            if reported {
                Command::Unreported
            } else {
                Command::Reported
            },
            ctx.report.is_some_and(|r| r.0),
            Mark::None,
        );
    };
    let due = |b: &mut Builder| {
        b.push(Command::SetDue, ctx.due.is_some(), Mark::None).push(
            Command::ClearDue,
            ctx.due == Some(true),
            Mark::None,
        );
    };
    let overview = |b: &mut Builder, project: bool| {
        let mut o = b.child();
        for filter in SHOW {
            if filter != acta_core::store::OverviewFilter::StaleMemories || project {
                o.item(Command::Show(filter));
            }
        }
        o.item(Command::ShowQuestionsLate).sep();
        match ctx.overview {
            Some(true) => o.item(Command::OverviewLess),
            _ => o.item(Command::OverviewMore),
        };
        let items = o.done();
        b.sub(Key::OverviewTitle, None, items);
    };
    let folders = |b: &mut Builder| {
        let mut f = b.child();
        f.item(Command::FolderSwitch)
            .item(Command::SetFolder)
            .item(Command::AddFolder)
            .item(Command::ShowFolders)
            .sep()
            .item(Command::CommitMode)
            .item(Command::FolderSettings)
            .sep()
            .item(Command::FolderPull)
            .item(Command::FolderFetch)
            .item(Command::FolderBranch)
            .item(Command::FolderNewBranch);
        let items = f.done();
        b.sub(Key::FoldersTitle, None, items);
    };
    match kind {
        PageKind::Topic => {
            let mut status = b.child();
            for s in acta_core::model::Status::ALL {
                let mark = if ctx.status == Some(s) {
                    Mark::Dot
                } else {
                    Mark::None
                };
                status.push(Command::SetStatus(s), true, mark);
            }
            let items = status.done();
            b.sub(
                Key::MenuSetStatus,
                Some(Command::SetStatus(acta_core::model::Status::ALL[0])),
                items,
            );
            due(b);
            report(b);
            b.sep();
            folders(b);
            b.sep().item(Command::CopyId);
        }
        PageKind::Epic => {
            due(b);
            report(b);
            b.sep();
            overview(b, false);
            b.sep();
            folders(b);
            b.sep().item(Command::CopyId);
        }
        PageKind::Project => {
            due(b);
            b.sep();
            overview(b, true);
            b.sep();
            folders(b);
            b.sep().item(Command::CopyId);
        }
        PageKind::Doc => {
            b.item(Command::KbEdit).item(Command::KbHistory);
            // Only while a past revision is shown (4.10.13).
            if ctx.doc.restore {
                b.item(Command::KbRestore);
            }
            b.item(Command::SaveFile)
                .sep()
                .item(Command::KbVerify)
                .item(Command::KbRetire)
                .item(Command::KbMakeLive)
                .item(Command::KbMerge);
            if let Some(k) = ctx.kb {
                if let Some(other) = k.conflict {
                    b.item(Command::KbKeepBoth(k.id, other))
                        .item(Command::KbReplace(other));
                } else if let Some(other) = k.duplicate {
                    b.item(Command::KbKeepBoth(k.id, other));
                }
            }
        }
        PageKind::Knowledge => {
            b.item(Command::ReviewMemories)
                .item(Command::Show(
                    acta_core::store::OverviewFilter::StaleMemories,
                ))
                .item(Command::ShowInactive)
                .item(Command::KbFindDuplicates);
        }
        PageKind::Inbox => {
            for filed in [false, true] {
                let current = ctx.inbox == Some(Some(filed));
                let mark = if current { Mark::Dot } else { Mark::None };
                b.push(Command::InboxShow(filed), ctx.inbox.is_some(), mark);
            }
        }
        PageKind::Questions => {
            b.item(Command::ShowQuestionsLate);
        }
        PageKind::Contact => {
            use crate::commands::ContactCommand as C;
            for c in [C::JobTitle, C::Company, C::Address, C::Merge] {
                b.item(Command::Contact(c));
            }
        }
        PageKind::Transcript => {
            use crate::commands::TranscriptCommand as R;
            b.item(Command::Transcript(R::Date))
                .item(Command::Transcript(R::AddPerson))
                .push(
                    Command::Transcript(R::CopyCommand),
                    ctx.transcript == Some(false),
                    Mark::None,
                )
                .item(Command::Transcript(R::MarkNotProcessed));
        }
        PageKind::Trash => {
            b.item(Command::TrashRestore)
                .item(Command::TrashDelete)
                .sep()
                .item(Command::TrashEmpty);
        }
        _ => {}
    }
}

fn tools(b: &mut Builder, ctx: &Context, platform: Platform) {
    b.item(Command::ClaudeStart)
        .item(Command::ClaudeRestart)
        .item(Command::FreeNew)
        .sep();
    #[cfg(windows)]
    b.item(Command::ChatNew);
    b.item(Command::ChatBrowser);
    #[cfg(windows)]
    b.item(Command::ChatSignOut);
    b.sep();
    #[cfg(windows)]
    b.item(Command::BrowserNew)
        .item(Command::BrowserDevtools)
        .item(Command::BrowserClear)
        .sep();
    let _ = platform;
    // One item, its label by state.
    if b.on(Command::DictateStop) {
        b.item(Command::DictateStop);
    } else {
        b.item(Command::Dictate);
    }
    b.sep().item(Command::OpenInVsCode).sep();
    // One item by state; "Create the vault..." before it exists.
    match ctx.vault {
        None => b.item(Command::VaultCreate),
        Some(v) if v.unlocked => b.item(Command::VaultLock),
        Some(_) => b.item(Command::VaultUnlock),
    };
    b.sep()
        .item(Command::SetUpClaude)
        .item(Command::VoiceSettings);
}

fn help(b: &mut Builder, ctx: &Context, platform: Platform) {
    b.item(Command::Shortcuts).item(Command::ReleaseNotes);
    // Hidden until a version waits (4.10.13).
    if ctx.update_ready {
        b.item(Command::RestartUpdate);
    }
    if !platform.macos {
        b.sep().item(Command::About);
    }
}

/// Every command a menu lists, depth first.
pub fn commands(menus: &[BarMenu]) -> Vec<Command> {
    fn walk(items: &[Entry], out: &mut Vec<Command>) {
        for item in items {
            match item {
                Entry::Item { command, .. } => out.push(*command),
                Entry::Submenu { items, .. } => walk(items, out),
                _ => {}
            }
        }
    }
    let mut out = Vec::new();
    for menu in menus {
        walk(&menu.items, &mut out);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::{Home, PageKind};

    fn win() -> Platform {
        Platform {
            macos: false,
            windows: true,
        }
    }

    fn mac() -> Platform {
        Platform {
            macos: true,
            windows: false,
        }
    }

    /// Every page kind: a Page menu with its commands, or a disabled
    /// title with nothing in it (4.10.5).
    #[test]
    fn every_page_kind_has_its_page_menu_or_none() {
        for kind in [
            PageKind::Inbox,
            PageKind::Topic,
            PageKind::Epic,
            PageKind::Project,
            PageKind::Doc,
            PageKind::Knowledge,
            PageKind::Questions,
            PageKind::Contact,
            PageKind::Transcript,
            PageKind::Trash,
        ] {
            let ctx = Context {
                has_project: true,
                page: kind,
                ..Context::default()
            };
            let page = &build(&ctx, Some("Topic T-3 Naming".into()), Locale::En, win())[4];
            assert!(page.enabled, "{kind:?}");
            assert!(matches!(page.items[0], Entry::Header(_)), "{kind:?}");
            assert!(
                page.items
                    .iter()
                    .any(|e| matches!(e, Entry::Item { .. } | Entry::Submenu { .. })),
                "{kind:?} has no command"
            );
        }
        for kind in [
            PageKind::None,
            PageKind::Settings,
            PageKind::Shortcuts,
            PageKind::Contacts,
            PageKind::Other,
        ] {
            let ctx = Context {
                page: kind,
                ..Context::default()
            };
            let page = &build(&ctx, None, Locale::En, win())[4];
            assert!(!page.enabled && page.items.is_empty(), "{kind:?}");
            assert!(!page_menu_on(kind));
        }
        let trash = Context {
            page: PageKind::Trash,
            ..Context::default()
        };
        assert!(commands(&build(&trash, None, Locale::En, win())).contains(&Command::TrashEmpty));
    }

    #[test]
    fn seven_menus_in_order_with_their_titles() {
        let menus = build(&Context::default(), None, Locale::En, win());
        let titles: Vec<&str> = menus.iter().map(|m| m.title.as_str()).collect();
        assert_eq!(
            titles,
            ["File", "Edit", "View", "Go", "Page", "Tools", "Help"]
        );
        let fr = build(&Context::default(), None, Locale::Fr, win());
        assert_eq!(fr[2].title, "Affichage");
        let mac_fr = build(&Context::default(), None, Locale::Fr, mac());
        assert_eq!(mac_fr[2].title, "Pr\u{e9}sentation");
    }

    #[test]
    fn every_menu_item_is_a_command_whose_home_is_that_menu() {
        let ctx = Context {
            has_project: true,
            on_topic: true,
            on_record: true,
            page: PageKind::Topic,
            ..Context::default()
        };
        for platform in [win(), mac()] {
            for menu in build(&ctx, Some("Topic".into()), Locale::En, platform) {
                for command in commands(std::slice::from_ref(&menu)) {
                    assert_eq!(
                        command.home(),
                        Home::Menu(menu.id),
                        "{command:?} in {:?}",
                        menu.id
                    );
                }
            }
        }
    }

    #[test]
    fn items_that_do_not_apply_are_disabled_not_hidden() {
        let menus = build(&Context::default(), None, Locale::En, win());
        let file = &menus[0];
        let new_topic = file
            .items
            .iter()
            .find(|e| {
                matches!(
                    e,
                    Entry::Item {
                        command: Command::NewTopic,
                        ..
                    }
                )
            })
            .expect("New topic is listed with no project");
        assert!(!new_topic.enabled());
        assert!(file.items.iter().any(|e| e.label() == "Quit Acta"));
        // macOS: Settings and Quit live in the app menu.
        let mac = build(&Context::default(), None, Locale::En, mac());
        assert!(!mac[0].items.iter().any(|e| e.label() == "Quit Acta"));
        assert!(!mac[6].items.iter().any(|e| e.label() == "About Acta"));
    }

    #[test]
    fn the_page_menu_names_its_target_and_is_off_where_there_is_nothing() {
        let settings = Context {
            page: PageKind::Settings,
            ..Context::default()
        };
        let menus = build(&settings, None, Locale::En, win());
        assert!(!menus[4].enabled);
        let topic = Context {
            has_project: true,
            on_topic: true,
            on_record: true,
            page: PageKind::Topic,
            due: Some(false),
            ..Context::default()
        };
        let menus = build(&topic, Some("Topic T-42".into()), Locale::En, win());
        let page = &menus[4];
        assert!(page.enabled);
        assert_eq!(page.items[0], Entry::Header("Topic T-42".into()));
        assert!(matches!(page.items[1], Entry::Separator));
        assert!(matches!(&page.items[2], Entry::Submenu { label, .. } if label == "Set status"));
    }

    #[test]
    fn checks_and_dots_follow_the_state() {
        let mut ctx = Context {
            theme: ThemeSetting::Dark,
            areas: [true, false, false],
            zoom: 100,
            zoom_max: 200,
            ..Context::default()
        };
        ctx.view_checked[ViewId::Terminal as usize] = true;
        let menus = build(&ctx, None, Locale::En, win());
        let view = &menus[2].items;
        let mark = |label: &str| {
            fn find<'a>(items: &'a [Entry], label: &str) -> Option<&'a Entry> {
                items.iter().find_map(|e| match e {
                    Entry::Submenu { items, .. } => find(items, label),
                    e if e.label() == label => Some(e),
                    _ => None,
                })
            }
            match find(view, label) {
                Some(Entry::Item { mark, .. }) => *mark,
                other => panic!("{label}: {other:?}"),
            }
        };
        assert_eq!(mark("Terminal"), Mark::Check);
        assert_eq!(mark("Projects"), Mark::None);
        assert_eq!(mark("Left sidebar"), Mark::Check);
        assert_eq!(mark("Dark"), Mark::Dot);
        assert_eq!(mark("Light"), Mark::None);
        assert_eq!(mark(&crate::i18n::percent(Locale::En, 100)), Mark::Dot);
    }

    #[test]
    fn no_separator_leads_trails_or_doubles() {
        for platform in [win(), mac()] {
            for menu in build(&Context::default(), None, Locale::En, platform) {
                let items = &menu.items;
                assert!(
                    !matches!(items.first(), Some(Entry::Separator)),
                    "{:?}",
                    menu.id
                );
                assert!(
                    !matches!(items.last(), Some(Entry::Separator)),
                    "{:?}",
                    menu.id
                );
                for pair in items.windows(2) {
                    assert!(
                        !(matches!(pair[0], Entry::Separator)
                            && matches!(pair[1], Entry::Separator)),
                        "{:?}",
                        menu.id
                    );
                }
            }
        }
    }

    #[test]
    fn access_keys_open_their_menu_in_both_languages() {
        assert_eq!(MenuId::for_access('f', Locale::En), Some(MenuId::File));
        assert_eq!(MenuId::for_access('V', Locale::En), Some(MenuId::View));
        assert_eq!(MenuId::for_access('e', Locale::Fr), Some(MenuId::Edit));
        assert_eq!(MenuId::for_access('a', Locale::Fr), Some(MenuId::View));
        assert_eq!(MenuId::for_access('l', Locale::Fr), Some(MenuId::Go));
        assert_eq!(MenuId::for_access('i', Locale::Fr), Some(MenuId::Help));
        assert_eq!(MenuId::for_access('x', Locale::En), None);
        // The index names the letter of the title.
        for locale in Locale::ALL {
            for id in MenuId::ALL {
                let title = text(locale, id.title_key(false));
                let (at, letter) = id.access(locale);
                let c = title.chars().nth(at).expect("a letter");
                assert_eq!(c.to_lowercase().next(), Some(letter), "{id:?} {locale:?}");
            }
        }
    }
}
