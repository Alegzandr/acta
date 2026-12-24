//! The shell's side of the command registry and the menus (menus.md
//! 4.10): what the Edit menu acts on, the menus' context, the macOS menu
//! bar.

use super::*;

impl Shell {
    /// The tree row under the keyboard cursor while the tree has focus.
    pub(super) fn focused_tree_row(
        &mut self,
        window: &Window,
        cx: &mut Context<Self>,
    ) -> Option<Row> {
        let rows = self.rows(cx);
        let bench = self.bench()?;
        (bench.tree_focus.contains_focused(window, cx) && !rows.is_empty())
            .then(|| rows[bench.cursor.index(&rows)].clone())
    }

    /// What the Edit menu's commands act on now (menus.md 4.10.5): the
    /// focused row, else the open page.
    pub(super) fn edit_targets(
        &mut self,
        window: &Window,
        cx: &mut Context<Self>,
    ) -> commands::EditTargets {
        let mut out = commands::EditTargets::default();
        let text = window.focused(cx).is_some_and(|_| {
            crate::md_editor::MdEditor::last_focused(cx).is_some_and(|e| {
                use gpui::Focusable as _;
                e.read(cx).focus_handle(cx).contains_focused(window, cx)
            }) || window.context_stack().iter().any(|c| c.contains("Input"))
        });
        out.text = text;
        let terminal = self.terminal_focused(window, cx);
        out.selection = text || terminal;
        // Undo and Redo: a field's or an editor's own while it has focus,
        // none in a terminal, else Acta's when it has a step (6.4).
        if text {
            (out.undo, out.redo) = (true, true);
        } else if !terminal && let Some(bench) = self.bench() {
            let project = bench.active_project;
            let ws = bench.ws.read(cx);
            out.undo = ws.newest_undo(project).is_some() || bench.layout_undo.newest().is_some();
            out.redo =
                ws.newest_redo(project).is_some() || bench.layout_undo.newest_redo().is_some();
        }
        if let Some(row) = self.focused_tree_row(window, cx) {
            let record = matches!(
                row,
                Row::Project { .. } | Row::Epic { .. } | Row::Topic { .. }
            );
            out.rename = record;
            out.delete = record;
            out.move_to = matches!(row, Row::Topic { .. });
            return out;
        }
        let ctx = self.command_context(window, cx);
        if let Some(q) = ctx.question {
            out.move_to = q.open;
            out.delete = true;
            return out;
        }
        let Some(bench) = self.bench() else {
            return out;
        };
        match &bench.page {
            PageView::Contact(_) => (out.rename, out.move_to, out.delete) = (true, true, true),
            PageView::Vault(page) => {
                let on = page.read(cx).shown_entry().is_some();
                (out.rename, out.move_to, out.delete) = (on, on, on);
            }
            PageView::Transcript(_) => (out.rename, out.delete) = (true, true),
            PageView::Doc(_) => out.move_to = true,
            PageView::Knowledge(page) => out.move_to = page.read(cx).reader().is_some(),
            PageView::Record(_) => out.rename = true,
            _ => {}
        }
        out
    }

    /// Edit › Cut, Copy, Paste, Select all: the focused editor's, field's
    /// or terminal's (menus.md 4.10.5).
    pub(super) fn edit_clipboard(
        &mut self,
        command: Command,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        use acta_ui::component::input as edit;
        let terminal = self.terminal_focused(window, cx);
        let action: Option<Box<dyn gpui::Action>> = match (command, terminal) {
            (Command::Copy, true) => Some(Box::new(acta_terminal::view::Copy)),
            (Command::Paste, true) => Some(Box::new(acta_terminal::view::Paste)),
            (_, true) => None,
            (Command::Cut, _) => Some(Box::new(edit::Cut)),
            (Command::Copy, _) => Some(Box::new(edit::Copy)),
            (Command::Paste, _) => Some(Box::new(edit::Paste)),
            _ => Some(Box::new(edit::SelectAll)),
        };
        if let Some(action) = action {
            window.dispatch_action(action, cx);
        }
    }

    /// The registry's commands of the menu bar that have no older home
    /// (menus.md 4.10.5).
    pub(super) fn run_menu_command(
        &mut self,
        command: Command,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        match command {
            Command::Search => self.open_palette(None, None, window, cx),
            Command::Quit => request_quit(cx),
            Command::About => self.open_settings(window, cx),
            Command::ReleaseNotes => cx.open_url(crate::settings_page::RELEASES),
            Command::SetUpClaude => self.confirm_setup(window, cx),
            Command::Cut | Command::Copy | Command::Paste | Command::SelectAll => {
                self.edit_clipboard(command, window, cx)
            }
            Command::Rename | Command::MoveTo | Command::Delete => {
                self.edit_target_command(command, window, cx)
            }
            Command::NextTab | Command::PreviousTab => {
                let focus = !self.terminal_focused(window, cx);
                self.cycle_tab(command == Command::NextTab, focus, window, cx)
            }
            Command::Focus(area) => {
                let action: Box<dyn gpui::Action> = match area {
                    commands::FocusArea::Projects => Box::new(FocusSidebar),
                    commands::FocusArea::Page => Box::new(FocusPage),
                    commands::FocusArea::Terminal => Box::new(FocusTerminal),
                    commands::FocusArea::Chat => Box::new(FocusChat),
                };
                window.dispatch_action(action, cx);
            }
            Command::ToggleView(view) => match view {
                ViewId::Terminal => self.toggle_terminal(window, cx),
                #[cfg(windows)]
                ViewId::Chat => self.toggle_chat(window, cx),
                view => self.toggle_view(view, window, cx),
            },
            _ => {}
        }
    }

    /// Edit › Undo and Redo (menus.md 4.10.5): the focused field's or
    /// editor's own history, nothing in a terminal, else Acta's.
    pub(super) fn edit_undo(&mut self, redo: bool, window: &mut Window, cx: &mut Context<Self>) {
        use acta_ui::component::input as edit;
        let targets = self.edit_targets(window, cx);
        if targets.text {
            let action: Box<dyn gpui::Action> = if redo {
                Box::new(edit::Redo)
            } else {
                Box::new(edit::Undo)
            };
            window.dispatch_action(action, cx);
        } else if self.terminal_focused(window, cx) {
        } else if redo {
            self.redo(window, cx);
        } else {
            self.undo(window, cx);
        }
    }

    /// Edit › Rename, Move to..., Delete on the focused row, else the page.
    pub(super) fn edit_target_command(
        &mut self,
        command: Command,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        use commands::{
            ContactCommand as C, QuestionCommand as Q, TranscriptCommand as R, VaultCommand as V,
        };
        if let Some(row) = self.focused_tree_row(window, cx) {
            match command {
                Command::Rename => self.start_rename(&row, window, cx),
                Command::MoveTo if matches!(row, Row::Topic { .. }) => {
                    let rows = self.rows(cx);
                    self.open_tree_menu(MenuKind::Epics, &rows, cx)
                }
                Command::Delete => self.delete_row(&row, cx),
                _ => {}
            }
            return;
        }
        if self.command_context(window, cx).question.is_some() {
            match command {
                Command::MoveTo => self.run_command(Command::Question(Q::Move), window, cx),
                Command::Delete => self.run_command(Command::Question(Q::Delete), window, cx),
                _ => {}
            }
            return;
        }
        let Some(bench) = self.bench() else { return };
        let next = match (&bench.page, command) {
            (PageView::Contact(_), Command::Rename) => Some(Command::Contact(C::Rename)),
            (PageView::Contact(_), Command::MoveTo) => Some(Command::Contact(C::Move)),
            (PageView::Contact(_), Command::Delete) => Some(Command::Contact(C::Delete)),
            (PageView::Vault(_), Command::Rename) => Some(Command::VaultEntry(V::Rename)),
            (PageView::Vault(_), Command::MoveTo) => Some(Command::VaultEntry(V::Move)),
            (PageView::Vault(_), Command::Delete) => Some(Command::VaultEntry(V::Delete)),
            (PageView::Transcript(_), Command::Rename) => Some(Command::Transcript(R::Rename)),
            (PageView::Transcript(_), Command::Delete) => Some(Command::Transcript(R::Delete)),
            (PageView::Doc(_) | PageView::Knowledge(_), Command::MoveTo) => Some(Command::KbMoveTo),
            (PageView::Record(page), Command::Rename) => {
                let page = page.clone();
                page.update(cx, |page, cx| page.edit_title(window, cx));
                None
            }
            _ => None,
        };
        if let Some(next) = next {
            self.run_command(next, window, cx);
        }
    }

    /// The registry's context with what the menu bar also needs (menus.md
    /// 4.10.5): the due date target, the Edit menu's targets, the page,
    /// the toggles' checks.
    pub(crate) fn menu_context(
        &mut self,
        window: &Window,
        cx: &mut Context<Self>,
    ) -> commands::Context {
        let mut ctx = self.command_context(window, cx);
        ctx.due = self.due_target(window, cx).map(|(_, _, due)| due.is_some());
        ctx.edit = self.edit_targets(window, cx);
        for view in views() {
            ctx.view_checked[view as usize] = self.view_selected(view, window);
        }
        ctx.areas = [
            self.area_shown(Side::Left, window),
            self.area_shown(Side::Bottom, window),
            self.area_shown(Side::Right, window),
        ];
        ctx.theme = settings::current(cx).theme;
        ctx.page = self.page_kind();
        let route = self.bench().and_then(|b| b.history.current());
        if let Some(route @ Route::Topic(_)) = route {
            ctx.status = self.tab_label(route, settings::locale(cx), cx).1;
        }
        ctx
    }

    /// The menus of this window, for its current page and focus.
    pub(crate) fn bar_menus(
        &mut self,
        window: &Window,
        cx: &mut Context<Self>,
    ) -> Vec<crate::menu_bar::BarMenu> {
        let ctx = self.menu_context(window, cx);
        let header = self.page_header(cx);
        crate::menu_bar::build(
            &ctx,
            header,
            settings::locale(cx),
            crate::menu_bar::Platform::current(),
        )
    }

    /// macOS: the system menu bar follows the key window's page; only a
    /// change is given to the system (menus.md 4.10.5).
    pub(super) fn sync_app_menus(&mut self, window: &Window, cx: &mut Context<Self>) {
        if !self.is_workbench() {
            return;
        }
        // Rebuilt only when what the menus read changed: the focus, the
        // page, the language, the data, the layout (4.10.5).
        let key = self.app_menus_key(window, cx);
        if self.app_menus_key == Some(key) {
            return;
        }
        self.app_menus_key = Some(key);
        let menus = self.bar_menus(window, cx);
        if menus != self.app_menus {
            let bindings: Vec<KeyBinding> =
                cx.key_bindings().borrow().bindings().cloned().collect();
            cx.set_menus(crate::command_keys::gpui_menus(
                &menus,
                &bindings,
                settings::locale(cx),
            ));
            self.app_menus = menus;
        }
    }

    /// What the macOS menus depend on, cheap to read every frame.
    fn app_menus_key(&mut self, window: &Window, cx: &mut Context<Self>) -> u64 {
        use std::hash::{Hash, Hasher};
        let mut h = std::collections::hash_map::DefaultHasher::new();
        format!("{:?}", window.focused(cx)).hash(&mut h);
        settings::locale(cx).hash(&mut h);
        settings::current(cx).theme.hash(&mut h);
        if let Some(bench) = self.bench() {
            bench.history.current().map(|r| r.key()).hash(&mut h);
            bench.ws.read(cx).revision.hash(&mut h);
            bench.layout_undo.newest().is_some().hash(&mut h);
            bench.layout_undo.newest_redo().is_some().hash(&mut h);
        }
        for view in views() {
            self.view_selected(view, window).hash(&mut h);
        }
        for side in [Side::Left, Side::Bottom, Side::Right] {
            self.area_shown(side, window).hash(&mut h);
        }
        h.finish()
    }

    /// The Page menu's first line (menus.md 4.10.5): the level or kind,
    /// the page's id and its title, "Topic T-42 Embed the terminal".
    pub(crate) fn page_header(&self, cx: &App) -> Option<String> {
        let Content::Workbench(bench) = &self.content else {
            return None;
        };
        let route = bench.history.current()?;
        let locale = settings::locale(cx);
        let title = self.tab_label(route, locale, cx).2;
        let word = match (route, &bench.page) {
            (Route::Project(_), _) => Some(Key::LevelProject),
            (Route::Epic(_), _) => Some(Key::LevelEpic),
            (Route::Topic(_), _) => Some(Key::LevelTopic),
            (Route::Kb(_), PageView::Doc(page)) => match page.read(cx).kind() {
                Some(acta_core::model::KbKind::Memory) => Some(Key::KindMemory),
                _ => Some(Key::KindDocument),
            },
            _ => None,
        };
        let named = format!("{} {title}", route.key());
        Some(match word {
            // `level.*` name their record: "Topic {name}".
            Some(word @ (Key::LevelProject | Key::LevelEpic | Key::LevelTopic)) => {
                crate::i18n::tr(locale, word, &[("name", crate::i18n::Arg::Text(&named))])
            }
            Some(word) => format!("{} {named}", text(locale, word)),
            None => title,
        })
    }

    /// The glyph of the page's tab, for the Page menu's first line.
    pub(crate) fn page_glyph(&self, t: &Tokens, cx: &App) -> Option<AnyElement> {
        let Content::Workbench(bench) = &self.content else {
            return None;
        };
        let route = bench.history.current()?;
        let (glyph, status, _) = self.tab_label(route, settings::locale(cx), cx);
        let glyph = match (&bench.page, status) {
            (_, Some(status)) => return Some(ui::status_glyph(status, 14., t).into_any_element()),
            (PageView::Doc(page), _)
                if page.read(cx).kind() == Some(acta_core::model::KbKind::Memory) =>
            {
                Icon::Pin
            }
            _ => glyph,
        };
        Some(icon(glyph, 14., t.text_secondary).into_any_element())
    }

    /// The kind of page the Page menu acts on.
    pub(crate) fn page_kind(&self) -> commands::PageKind {
        let Content::Workbench(bench) = &self.content else {
            return commands::PageKind::None;
        };
        let route = bench.history.current();
        match (route, &bench.page) {
            (Some(Route::Topic(_)), PageView::Record(_)) => commands::PageKind::Topic,
            (Some(Route::Epic(_)), PageView::Record(_)) => commands::PageKind::Epic,
            (Some(Route::Project(_)), PageView::Record(_)) => commands::PageKind::Project,
            (_, PageView::Doc(_)) => commands::PageKind::Doc,
            (_, PageView::Knowledge(_)) => commands::PageKind::Knowledge,
            (_, PageView::Inbox(_)) => commands::PageKind::Inbox,
            (_, PageView::Questions(_)) => commands::PageKind::Questions,
            (_, PageView::Contact(_)) => commands::PageKind::Contact,
            (_, PageView::Contacts(_)) => commands::PageKind::Contacts,
            (_, PageView::Transcript(_)) => commands::PageKind::Transcript,
            (_, PageView::Trash(_)) => commands::PageKind::Trash,
            (_, PageView::Settings(_)) => commands::PageKind::Settings,
            (_, PageView::Shortcuts(_)) => commands::PageKind::Shortcuts,
            (None, _) => commands::PageKind::None,
            _ => commands::PageKind::Other,
        }
    }
}
