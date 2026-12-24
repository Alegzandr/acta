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

    /// A key of [`crate::command_keys::row_bindings`]: its command, on what
    /// has the keyboard. One that does not apply now stays a key: the row's
    /// own handler, type-ahead or the next binding has it.
    pub(super) fn key_command(
        &mut self,
        command: Command,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if command != Command::Rename
            && self.focused_tree_row(window, cx).is_some()
            && !self.tree_letters_act()
        {
            return cx.propagate();
        }
        if matches!(command, Command::Rename | Command::MoveTo) {
            return self.edit_target_command(command, window, cx);
        }
        let ctx = self.command_context(window, cx);
        // A focused folder answers for itself: `F2` on one from another
        // level opens "For this page", which no menu offers.
        let folder = matches!(command, Command::Folder(_)) && ctx.folder.is_some();
        if folder || Command::available(ctx).contains(&command) {
            self.run_command(command, window, cx);
        } else {
            cx.propagate();
        }
    }

    /// Whether a letter in the tree is a command: not while a title is
    /// being typed (type-ahead), nor with a row's menu or editor open.
    pub(super) fn tree_letters_act(&mut self) -> bool {
        self.bench().is_some_and(|bench| {
            let typing = bench.find.1.is_some_and(|t| t.elapsed() < TYPE_AHEAD_PAUSE);
            !typing && bench.tree_menu.is_none() && bench.rename.is_none()
        })
    }

    /// `S`, `E`, `D`, `R` on the focused tree row.
    pub(super) fn tree_letter(
        &mut self,
        command: Command,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if !self.tree_letters_act() {
            return cx.propagate();
        }
        let Some(row) = self.focused_tree_row(window, cx) else {
            return;
        };
        match command {
            Command::SetStatus(_) => {
                let rows = self.rows(cx);
                self.open_tree_menu(MenuKind::Status, &rows, cx)
            }
            Command::Rename => self.start_rename(&row, window, cx),
            Command::SetDue => self.open_tree_due(&row, window, cx),
            Command::ReportSet => self.open_tree_report(&row, None, window, cx),
            _ => {}
        }
    }

    /// Edit, Show history and Restore this version on the open document or
    /// memory, the knowledge base's reader included.
    pub(super) fn doc_command(
        &mut self,
        command: Command,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let page = match self.bench().map(|b| &b.page) {
            Some(PageView::Doc(page)) => page.clone(),
            Some(PageView::Knowledge(page)) => match page.read(cx).reader() {
                Some(reader) => reader.clone(),
                None => return,
            },
            _ => return,
        };
        page.update(cx, |page, cx| match command {
            Command::KbEdit => page.start_edit(window, cx),
            Command::KbHistory => page.toggle_history(cx),
            _ => page.restore_selected(cx),
        });
    }

    /// On the focused note of the inbox, or which list it shows.
    pub(super) fn inbox_command(
        &mut self,
        command: Command,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(PageView::Inbox(page)) = self.bench().map(|b| &b.page) else {
            return;
        };
        page.clone().update(cx, |page, cx| match command {
            Command::Note(note) => page.run_note(note, window, cx),
            Command::InboxShow(filed) => page.show(filed, window, cx),
            _ => {}
        });
    }

    /// The updater did not start: say so, Acta stays open.
    pub(super) fn update_failed(&mut self, cx: &mut Context<Self>) {
        let failed = text(settings::locale(cx), Key::UpdateFailed);
        if let Some(bench) = self.bench() {
            bench
                .ws
                .update(cx, |ws, cx| ws.toast(failed, ToastKind::Error, cx));
        }
    }

    /// `R` on an epic or topic row: the Report to popover of its page
    /// (components-questions.md 5), anchored to the row. `refused` is a
    /// contact that went out of sight meanwhile: it opens saying so.
    pub(super) fn open_tree_report(
        &mut self,
        row: &Row,
        refused: Option<String>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(bench) = self.bench() else { return };
        let ws = bench.ws.clone();
        let (record, place) = match row {
            Row::Epic { id, project, .. } => (
                Record::Epic(*id),
                acta_core::model::Place {
                    project: *project,
                    epic: Some(*id),
                },
            ),
            Row::Topic { id, .. } => {
                let at = tree::locate_topic(&ws.read(cx).projects, *id);
                let Some((at, project)) = at.and_then(|at| {
                    let project = at.project.as_ref()?.0;
                    Some((at, project))
                }) else {
                    return;
                };
                (
                    Record::Topic(*id),
                    acta_core::model::Place {
                        project,
                        epic: at.epic.map(|(e, _)| e),
                    },
                )
            }
            _ => return,
        };
        bench.tree_menu = None;
        let key = row.key();
        let task = ws.read(cx).db.run(cx, move |store| {
            let (current, _) = crate::workspace::report_state(store, record)?;
            // One in the trash shows as none, as on the page.
            Ok(current.and_then(|id| {
                let contact = store.contact(id).ok()?;
                Some((id, contact.name))
            }))
        });
        cx.spawn_in(window, async move |shell, cx| {
            let Ok(current) = task.await else { return };
            let _ = shell.update_in(cx, |shell, window, cx| {
                shell.show_tree_report(key, record, place, current, refused, window, cx)
            });
        })
        .detach();
        cx.notify();
    }

    #[allow(clippy::too_many_arguments)]
    fn show_tree_report(
        &mut self,
        row: RowKey,
        record: Record,
        place: acta_core::model::Place,
        current: Option<(acta_core::model::ContactId, String)>,
        refused: Option<String>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        use crate::contact_picker::{ContactPicker, Mode, PickerEvent, Value};
        let Some(ws) = self.bench().map(|b| b.ws.clone()) else {
            return;
        };
        let id = current.as_ref().map(|(id, _)| *id);
        let value = current
            .map(|(id, name)| Value::Contact(id, name))
            .unwrap_or_default();
        let picker = cx.new(|cx| ContactPicker::new(ws, place, value, Mode::Popover, window, cx));
        picker.update(cx, |p, cx| {
            p.focus(window, cx);
            if let Some(name) = &refused {
                p.refuse(name, place, window, cx);
            }
        });
        let sub = cx.subscribe_in(
            &picker,
            window,
            |shell, _, event: &PickerEvent, window, cx| match event {
                PickerEvent::Taken(value, _) => shell.close_tree_report(Some(value), window, cx),
                PickerEvent::Cancel => shell.close_tree_report(None, window, cx),
                _ => {}
            },
        );
        let Some(bench) = self.bench() else { return };
        bench.tree_report = Some(TreeReport {
            row,
            record,
            place,
            current: id,
            picker,
            anchor: AnchorBounds::default(),
            _sub: std::rc::Rc::new(sub),
        });
        cx.notify();
    }

    /// The tree's Report to popover closed: write what was taken, focus
    /// back on the tree.
    pub(super) fn close_tree_report(
        &mut self,
        taken: Option<&crate::contact_picker::Value>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(bench) = self.bench() else { return };
        let Some(open) = bench.tree_report.take() else {
            return;
        };
        let focus = bench.tree_focus.clone();
        window.focus(&focus, cx);
        cx.notify();
        let Some(value) = taken.cloned() else { return };
        let name = value.name().to_owned();
        let ws = bench.ws.clone();
        let written = crate::record_page::questions::write_report_to(
            &ws,
            open.record,
            open.place,
            open.current,
            value,
            cx,
        );
        let Some(task) = written else { return };
        cx.spawn_in(window, async move |shell, cx| {
            if let Err(crate::workspace::WriteError::OutOfScope) = task.await {
                let _ = shell.update_in(cx, |shell, window, cx| {
                    let rows = shell.rows(cx);
                    if let Some(row) = rows.iter().find(|r| r.key() == open.row).cloned() {
                        shell.open_tree_report(&row, Some(name), window, cx);
                    }
                });
            }
        })
        .detach();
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
        if ctx.contact_row {
            (out.rename, out.move_to, out.delete) = (true, true, true);
            return out;
        }
        if ctx.entry.is_some() || ctx.note.is_some() {
            out.delete = true;
            return out;
        }
        let Some(bench) = self.bench() else {
            return out;
        };
        match &bench.page {
            PageView::Contact(_) => (out.rename, out.move_to, out.delete) = (true, true, true),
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
            // Once this window is free again: it may have to ask.
            Command::Quit => cx.defer(request_quit),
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
        use commands::{ContactCommand as C, QuestionCommand as Q, TranscriptCommand as R};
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
        let ctx = self.command_context(window, cx);
        let Some(bench) = self.bench() else { return };
        let next = match (&bench.page, command) {
            (PageView::Contacts(_), Command::Rename) => Some(Command::Contact(C::Rename)),
            (PageView::Contacts(_), Command::MoveTo) => Some(Command::Contact(C::Move)),
            (PageView::Contacts(_), Command::Delete) => Some(Command::Contact(C::Delete)),
            (_, Command::Delete) if ctx.entry.is_some() => {
                Some(Command::Entry(commands::EntryCommand::Delete))
            }
            (_, Command::Delete) if ctx.note.is_some() => {
                Some(Command::Note(commands::NoteCommand::Delete))
            }
            (PageView::Contact(_), Command::Rename) => Some(Command::Contact(C::Rename)),
            (PageView::Contact(_), Command::MoveTo) => Some(Command::Contact(C::Move)),
            (PageView::Contact(_), Command::Delete) => Some(Command::Contact(C::Delete)),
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
        crate::update::is_waiting().hash(&mut h);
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
