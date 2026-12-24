//! What the palette, the entry menu and the page's keys do to the entry
//! shown (components-vault.md 5, Keys and commands), a group's "New entry
//! here", the note editor, and Import .env file.

use std::path::PathBuf;

use gpui::PathPromptOptions;
use zeroize::Zeroizing;

use super::file::{Unread, file_name, read_path, to_system_trash};
use super::*;
use crate::commands::{ShownEntry, VaultCommand};
use crate::palette::{Choice, Lead, OnPick, Picker};
use crate::workspace::WriteError;

/// The variables of a `.env` file were added: the file is still there.
pub(super) struct EnvDone {
    entry: VaultEntryId,
    count: u64,
    path: PathBuf,
    /// The system's trash is at work.
    busy: bool,
    error: Option<String>,
}

#[cfg(test)]
impl EnvDone {
    pub(super) fn set_busy(&mut self, busy: bool) {
        self.busy = busy;
    }
}

/// The text of a `.env` file, without its byte order mark.
fn env_text(bytes: &[u8]) -> Option<&str> {
    let text = std::str::from_utf8(bytes).ok()?;
    Some(text.strip_prefix('\u{feff}').unwrap_or(text))
}

impl VaultPage {
    /// The entry on the page, or the one selected on the Vault page.
    fn shown_id(&self) -> Option<VaultEntryId> {
        match self.scope {
            Scope::Entry(id) => (!self.gone).then_some(id),
            Scope::List(_) => self.selected,
        }
    }

    /// What the entry shown offers the palette and the Edit menu.
    pub fn shown_entry(&self) -> Option<ShownEntry> {
        let e = self.entry(self.shown_id()?)?;
        let opens =
            |field: SecretField| e.secrets.iter().any(|s| s.field == field && !s.from_backup);
        Some(ShownEntry {
            kind: e.kind,
            main: e.kind.main_secret().is_some_and(opens),
            username: e.username.as_deref().is_some_and(|u| !u.is_empty()),
            totp: opens(SecretField::Totp),
            rows: matches!(self.scope, Scope::Entry(_)) || self.reader,
            access: (!e.kind.uses().is_empty()).then_some(e.access.on),
        })
    }

    pub fn run_entry(
        &mut self,
        command: VaultCommand,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        use VaultCommand as V;
        let Some(id) = self.shown_id() else { return };
        let main = self.entry(id).and_then(|e| e.kind.main_secret());
        match command {
            V::CopyMain(_) => {
                if let Some(main) = main {
                    self.copy(id, main, window, cx);
                }
            }
            V::CopyUsername => self.copy_username(id, cx),
            V::CopyTotp => self.copy(id, SecretField::Totp, window, cx),
            V::Reveal(_) => {
                if let Some(main) = main {
                    self.reveal(id, main, window, cx);
                }
            }
            V::Generate => self.when_unlocked(
                move |page, window, cx| {
                    page.open_editor(id, Target::Secret(SecretField::Password), window, cx);
                    page.generate(window, cx);
                },
                window,
                cx,
            ),
            V::ChangeKind => self.pick_kind(id, cx),
            V::EnvPaste => self.paste_env(id, window, cx),
            V::EnvImport => self.import_env(id, window, cx),
            V::FileChoose => self.choose_file(id, SecretField::File, window, cx),
            V::Rename => {
                self.show_row(id);
                self.open_editor(id, Target::Title, window, cx)
            }
            V::Move => self.move_to(id, cx),
            V::Delete => self.delete(id, cx),
            V::Access(on) => self.set_access(id, cx, move |a| a.on = on),
        }
    }

    /// The keys of a row, or of the entry's page, while it has the
    /// keyboard. Whether `event` was one.
    pub(super) fn entry_key(
        &mut self,
        event: &KeyDownEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> bool {
        use VaultCommand as V;
        let k = &event.keystroke;
        let m = k.modifiers;
        let plain = !m.modified();
        let Some(shown) = self.shown_entry() else {
            return false;
        };
        let command = match k.key.as_str() {
            "c" if m.secondary(cx) && !m.alt && !m.shift && shown.main => V::CopyMain(shown.kind),
            "c" if m.secondary(cx) && !m.alt && m.shift && shown.username => V::CopyUsername,
            "f2" if plain => V::Rename,
            "e" if plain && matches!(self.scope, Scope::List(_)) => V::Rename,
            "m" if plain => V::Move,
            "delete" if plain => V::Delete,
            _ => return false,
        };
        // A key held down does it once: never one row after another.
        if !event.is_held {
            self.run_entry(command, window, cx);
        }
        true
    }

    /// Public: copied as text, nothing to clear.
    pub(super) fn copy_username(&mut self, id: VaultEntryId, cx: &mut Context<Self>) {
        self.menu = None;
        if let Some(user) = self.entry(id).and_then(|e| e.username.clone()) {
            cx.write_to_clipboard(gpui::ClipboardItem::new_string(user));
        }
        cx.notify();
    }

    /// `Esc` on the title of an entry just made: it goes without a trace
    /// if nothing was typed in it, and the page before comes back.
    pub(super) fn give_up(&mut self, id: VaultEntryId, cx: &mut Context<Self>) {
        let task = self.ws.update(cx, |ws, cx| {
            ws.write(cx, Key::ErrorSave, move |store| {
                store.discard_vault_entry(id)
            })
        });
        cx.spawn(async move |page, cx| {
            if let Ok(true) = task.await {
                let _ = page.update(cx, |page, cx| page.run(Command::Back, cx));
            }
        })
        .detach();
    }

    /// The first field of an entry just named, by its kind (components-vault.md
    /// 5, Creating an entry of each kind): a sealed one unlocks first.
    pub(super) fn first_field(
        &mut self,
        id: VaultEntryId,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let target = match self.entry(id).map(|e| e.kind) {
            Some(VaultKind::Login) => Target::Username,
            Some(VaultKind::Server | VaultKind::Database) => Target::Prop(PROP_HOST),
            Some(VaultKind::ApiToken) => Target::Secret(SecretField::Password),
            Some(VaultKind::SecretNote) => Target::Secret(SecretField::Note),
            // A button, not a field.
            Some(VaultKind::EnvVars | VaultKind::Certificate) | None => return,
        };
        self.open_editor(id, target, window, cx);
    }

    // ---- kind and level ----

    pub(super) fn set_kind(&mut self, id: VaultEntryId, kind: VaultKind, cx: &mut Context<Self>) {
        self.menu = None;
        self.patch(
            id,
            VaultEntryPatch {
                kind: Some(kind),
                ..Default::default()
            },
            cx,
        );
        self.rows_changed();
        cx.notify();
    }

    /// Opens the palette on `choices`, once the one that asked has closed.
    fn pick(&self, picker: Picker, on_pick: OnPick, cx: &mut Context<Self>) {
        cx.spawn(async move |page, cx| {
            let _ = page.update(cx, |_, cx| cx.emit(PageEvent::Pick(picker, on_pick)));
        })
        .detach();
    }

    /// "Change kind...": the Kind menu, as the palette lists it.
    fn pick_kind(&mut self, id: VaultEntryId, cx: &mut Context<Self>) {
        let Some(e) = self.entry(id) else { return };
        let locale = settings::locale(cx);
        let choices = VaultKind::ALL
            .into_iter()
            .map(|kind| Choice {
                title: text(locale, vm::kind_key(kind)),
                detail: String::new(),
                lead: Lead::Icon(vm::kind_icon(kind)),
                trailing: current(locale, kind == e.kind),
                refusal: None,
            })
            .collect();
        let me = cx.entity().downgrade();
        let on_pick = OnPick::new(move |i, _, cx| {
            if let Some(kind) = VaultKind::ALL.into_iter().nth(i) {
                let _ = me.update(cx, |page, cx| page.set_kind(id, kind, cx));
            }
        });
        let label = text(locale, Key::CmdVaultChangeKind);
        self.pick(Picker { label, choices }, on_pick, cx);
    }

    /// "Move to...": the palette lists the levels. Nothing names an entry,
    /// so no move is refused.
    pub(super) fn move_to(&mut self, id: VaultEntryId, cx: &mut Context<Self>) {
        use crate::contacts_model as cm;
        self.menu = None;
        cx.notify();
        let Some(at) = self.entry(id).map(|e| e.level) else {
            return;
        };
        let locale = settings::locale(cx);
        let levels = cm::levels(locale, &self.ws.read(cx).projects);
        let choices = levels
            .iter()
            .map(|(level, title)| Choice {
                title: title.clone(),
                detail: String::new(),
                lead: Lead::Icon(cm::level_icon(*level)),
                trailing: current(locale, *level == at),
                refusal: None,
            })
            .collect();
        let ws = self.ws.clone();
        let on_pick = OnPick::new(move |i, _, cx| {
            if let Some((level, _)) = levels.get(i).filter(|(l, _)| *l != at) {
                let level = *level;
                ws.update(cx, |ws, cx| {
                    ws.write_vault_entry(id, cx, move |store| {
                        store.move_vault_entry(id, level, Author::Human)
                    })
                    .detach()
                });
            }
        });
        let label = text(locale, Key::CmdVaultMove);
        self.pick(Picker { label, choices }, on_pick, cx);
    }

    /// A level's header: its name, a link to its page, "New entry here" on
    /// hover, and its count.
    pub(super) fn group_header(
        &self,
        level: ContactLevel,
        count: usize,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let link = match level {
            ContactLevel::All => None,
            ContactLevel::Project(p) => Some(Route::Project(p)),
            ContactLevel::Epic(_, e) => Some(Route::Epic(e)),
        };
        let name = level_name(locale, level, &self.ws.read(cx).projects);
        let group: SharedString = format!("vault-group-{level}").into();
        let (hover, pressed) = (t.fill_hover, t.fill_pressed);
        let open = self.menu == Some(Menu::New(Some(level)));
        div()
            .id(gpui::ElementId::Name(group.clone()))
            .group(group.clone())
            .h(px(36.))
            .pt(px(8.))
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .child(
                div()
                    .id(gpui::ElementId::Name(format!("{group}-name").into()))
                    .min_w_0()
                    .truncate()
                    .px(px(4.))
                    .mx(px(-4.))
                    .rounded(px(RADIUS_SM))
                    .when_some(link, |d, route| {
                        d.cursor_pointer()
                            .hover(move |s| s.bg(hover))
                            .active(move |s| s.bg(pressed))
                            .on_click(
                                cx.listener(move |_, _, _, cx| cx.emit(PageEvent::Open(route))),
                            )
                    })
                    .child(ui::section_header(name, t)),
            )
            .child(
                div()
                    .relative()
                    .flex_none()
                    .when(open, |d| d.child(self.menu_anchor.measure()))
                    .when(!open, |d| {
                        d.invisible().group_hover(group.clone(), |s| s.visible())
                    })
                    .child(
                        ui::ghost_icon_button(
                            format!("{group}-plus"),
                            Icon::Plus,
                            24.,
                            open,
                            false,
                            true,
                            t,
                        )
                        .when(!open, |b| {
                            b.tooltip(ui::tip(text(locale, Key::VaultNewHere)))
                        })
                        .on_click(cx.listener(move |page, _, _, cx| {
                            page.menu = Some(Menu::New(Some(level)));
                            cx.notify();
                        })),
                    ),
            )
            .child(div().flex_1())
            .child(
                type_scale::SMALL
                    .el()
                    .flex_none()
                    .text_color(t.text_tertiary)
                    .font_features(type_scale::tabular())
                    .child(count.to_string()),
            )
            .into_any_element()
    }

    // ---- a note ----

    /// The note's editor, on the note as it is: several lines, unmasked
    /// (it cannot be written blind), `Mod+Enter` saves.
    pub(super) fn open_note(
        &mut self,
        id: VaultEntryId,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(key) = self.ws.read(cx).vault.lock.key() else {
            return;
        };
        let db = self.ws.read(cx).db.clone();
        let read = db.run(cx, move |store| key.secret(store, id, &SecretField::Note));
        self.ws.update(cx, |ws, cx| {
            ws.vault_used();
            ws.vault_hide(cx);
        });
        let epoch = self.seen_epoch;
        self.file.task = Some(cx.spawn_in(window, async move |page, cx| {
            let Some(value) = editable(read.await) else {
                let _ = page.update(cx, |page, cx| {
                    page.ws
                        .update(cx, |ws, cx| ws.toast_error(Key::PageLoadFailed, cx))
                });
                return;
            };
            let _ = page.update_in(cx, |page, window, cx| {
                // Locked, or another entry, while it was read.
                if page.seen_epoch != epoch || !page.unlocked(cx) || !page.shows(id) {
                    return;
                }
                let input = cx.new(|cx| {
                    TextareaState::new(window, cx)
                        .auto_grow(4, 24)
                        .default_value(value)
                });
                input.update(cx, |s, cx| s.focus(window, cx));
                let sub =
                    cx.subscribe_in(&input, window, |page, _, event: &InputEvent, window, cx| {
                        match event {
                            InputEvent::PressEnter {
                                secondary: true, ..
                            } => page.save_editor(window, cx),
                            InputEvent::Change => {
                                page.ws.update(cx, |ws, _| ws.vault_used());
                                cx.notify();
                            }
                            _ => {}
                        }
                    });
                page.edit = Some(Edit {
                    entry: id,
                    target: Target::Secret(SecretField::Note),
                    input: EditInput::Note(input),
                    error: None,
                    generator: None,
                    _sub: sub,
                });
                page.rows_changed();
                cx.notify();
            });
        }));
    }

    pub(super) fn render_note(
        &self,
        edit: &Edit,
        state: &Entity<TextareaState>,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        div()
            .w_full()
            .flex()
            .flex_col()
            .gap(px(4.))
            .on_key_down(cx.listener(|page, event: &KeyDownEvent, window, cx| {
                if event.keystroke.key == "escape" {
                    page.cancel_editor(window, cx);
                    cx.stop_propagation();
                }
            }))
            .child(
                ui::typing_box(edit.input.focus_handle(cx), edit.error.is_some(), t)
                    .w_full()
                    .py(px(4.))
                    .font_family(crate::theme::FONT_MONO)
                    .child(
                        Textarea::new(state)
                            .appearance(false)
                            .text_size(px(type_scale::CODE.size()))
                            .line_height(px(type_scale::CODE.line())),
                    ),
            )
            .children(edit.error.as_ref().map(|e| error_line(e.clone(), t)))
            .into_any_element()
    }

    // ---- Import .env file ----

    pub(super) fn import_env_button(
        &self,
        id: VaultEntryId,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        ui::button(
            "vault-env-import",
            text(locale, Key::VaultEnvImport),
            Variant::Ghost,
            false,
            t,
        )
        .on_click(cx.listener(move |page, _, window, cx| page.import_env(id, window, cx)))
        .into_any_element()
    }

    /// "Import .env file...": the system's open dialog, once the vault is
    /// open.
    pub(super) fn import_env(
        &mut self,
        id: VaultEntryId,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.when_unlocked(
            move |page, window, cx| {
                let chosen = cx.prompt_for_paths(PathPromptOptions {
                    files: true,
                    directories: false,
                    multiple: false,
                    prompt: None,
                });
                page.file.dialog = Some(cx.spawn_in(window, async move |page, cx| {
                    let Ok(Ok(Some(paths))) = chosen.await else {
                        return;
                    };
                    let Some(path) = paths.into_iter().next() else {
                        return;
                    };
                    let _ =
                        page.update_in(cx, |page, window, cx| page.take_env(id, path, window, cx));
                }));
            },
            window,
            cx,
        );
    }

    /// Reads a `.env` file and shows what it holds.
    pub(super) fn take_env(
        &mut self,
        id: VaultEntryId,
        path: PathBuf,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        // Locked while the dialog was open: it unlocks again.
        self.when_unlocked(
            move |page, window, cx| {
                page.ws.update(cx, |ws, _| ws.vault_used());
                page.notice = None;
                let from = path.clone();
                let read = cx.background_executor().spawn(async move {
                    let bytes: Zeroizing<Vec<u8>> = read_path(&from)?;
                    Ok(env_text(&bytes).map(v::parse_env).unwrap_or_default())
                });
                page.file.task = Some(cx.spawn_in(window, async move |page, cx| {
                    let read = read.await;
                    let _ = page.update_in(cx, |page, window, cx| {
                        if !page.shows(id) {
                            return;
                        }
                        let locale = settings::locale(cx);
                        match read {
                            Ok(read) => page.preview_env(id, read, Some(path), window, cx),
                            Err(Unread::TooLarge) => {
                                page.notice = Some(text(locale, Key::VaultFileTooLarge))
                            }
                            Err(Unread::Failed) => {
                                page.notice = Some(tr(
                                    locale,
                                    Key::AttachReadFailed,
                                    &[("name", Arg::Text(&file_name(&path)))],
                                ))
                            }
                        }
                        cx.notify();
                    });
                }));
            },
            window,
            cx,
        );
    }

    /// Once a file's variables are kept, says that it still holds them.
    pub(super) fn env_added(
        &mut self,
        id: VaultEntryId,
        count: u64,
        source: Option<PathBuf>,
        written: Task<Result<(), WriteError>>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(path) = source else {
            written.detach();
            return;
        };
        cx.spawn_in(window, async move |page, cx| {
            if written.await.is_err() {
                return;
            }
            let _ = page.update_in(cx, |page, window, cx| {
                if page.shows(id) {
                    page.close_editor(cx);
                    page.file.env = Some(EnvDone {
                        entry: id,
                        count,
                        path,
                        busy: false,
                        error: None,
                    });
                    window.focus(&page.focus, cx);
                    cx.notify();
                }
            });
        })
        .detach();
    }

    /// `Enter` and `Esc` on the preview or on what follows it. Held down,
    /// `Enter` answers the first alone.
    pub(super) fn answer_env(
        &mut self,
        event: &KeyDownEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let k = &event.keystroke;
        if event.is_held || k.modifiers.modified() {
            return;
        }
        match (k.key.as_str(), self.preview.is_some()) {
            ("enter", true) => self.add_env(window, cx),
            ("escape", true) => self.preview = None,
            ("enter", false) => self.trash_env(window, cx),
            ("escape", false) => self.keep_env(cx),
            _ => {}
        }
        cx.notify();
    }

    /// "Keep the file", unless it is on its way to the trash: what became
    /// of it is said here.
    fn keep_env(&mut self, cx: &mut Context<Self>) {
        self.file.env.take_if(|done| !done.busy);
        cx.notify();
    }

    fn trash_env(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(done) = self.file.env.as_mut().filter(|d| !d.busy) else {
            return;
        };
        done.busy = true;
        // The button that was pressed turns off: it loses the keyboard.
        window.focus(&self.modal, cx);
        done.error = None;
        let (id, path) = (done.entry, done.path.clone());
        let from = path.clone();
        let gone = cx
            .background_executor()
            .spawn(async move { to_system_trash(&from) });
        cx.spawn(async move |page, cx| {
            let gone = gone.await;
            let _ = page.update(cx, |page, cx| {
                let words = tr(
                    settings::locale(cx),
                    Key::VaultImportTrashFailed,
                    &[("path", Arg::Text(&path.display().to_string()))],
                );
                if let Some(done) = page.file.env.as_mut().filter(|d| d.entry == id) {
                    if gone {
                        page.file.env = None;
                    } else {
                        done.busy = false;
                        done.error = Some(words);
                    }
                }
                cx.notify();
            });
        })
        .detach();
        cx.notify();
    }

    /// "Added 12 variables.": the file still holds them (dialog of 520).
    pub(super) fn render_env_done(
        &self,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        let done = self.file.env.as_ref()?;
        let mut buttons = vec![
            ui::button(
                "vault-env-keep",
                text(locale, Key::VaultImportKeep),
                Variant::Secondary,
                done.busy,
                t,
            )
            .on_click(cx.listener(|page, _, _, cx| page.keep_env(cx)))
            .into_any_element(),
            ui::button(
                "vault-env-trash",
                text(locale, Key::VaultImportTrash),
                Variant::Primary,
                done.busy,
                t,
            )
            .on_click(cx.listener(|page, _, window, cx| page.trash_env(window, cx)))
            .into_any_element(),
        ];
        if cfg!(windows) {
            buttons.reverse();
        }
        let body = div()
            .flex()
            .flex_col()
            .child(
                type_scale::HEADING
                    .el()
                    .text_color(t.text_primary)
                    .child(tr(
                        locale,
                        Key::VaultEnvDone,
                        &[("n", Arg::Count(done.count))],
                    )),
            )
            .child(
                div()
                    .mt(px(12.))
                    .flex()
                    .flex_row()
                    .gap(px(8.))
                    .child(icon(Icon::TriangleAlert, 16., t.warning))
                    .child(
                        type_scale::UI
                            .el()
                            .min_w_0()
                            .text_color(t.text_primary)
                            .child(text(locale, Key::VaultEnvPlainWarning)),
                    ),
            )
            .children(
                done.error
                    .as_ref()
                    .map(|e| div().mt(px(8.)).child(error_line(e.clone(), t))),
            )
            .child(button_row(buttons));
        Some(dialog("vault-env-done-scrim", 520., &self.modal, body, t))
    }
}

/// The text a note's editor opens on, from what was read of it. A damaged
/// one opens empty: what is typed replaces it. None when it could not be
/// read at all.
fn editable(read: acta_core::Result<Option<SecretValue>>) -> Option<String> {
    match read {
        Ok(value) => Some(value.map(|v| v.expose().to_owned()).unwrap_or_default()),
        Err(acta_core::Error::SecretDamaged(_)) => Some(String::new()),
        Err(_) => None,
    }
}

/// "Current", at the right of the choice in force.
fn current(locale: Locale, on: bool) -> String {
    if on {
        text(locale, Key::ContactLevelCurrent)
    } else {
        String::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_damaged_note_can_be_written_again() {
        use acta_core::Error;
        let note = SecretValue::new("Office".into());
        assert_eq!(editable(Ok(Some(note))).unwrap(), "Office");
        assert_eq!(editable(Ok(None)).unwrap(), "");
        let damaged = Err(Error::SecretDamaged("V-1".into()));
        assert_eq!(editable(damaged).unwrap(), "");
        assert!(editable(Err(Error::NotFound("V-1".into()))).is_none());
    }

    #[test]
    fn a_byte_order_mark_is_not_part_of_the_first_name() {
        let read = v::parse_env(env_text(b"\xef\xbb\xbfDB_USER=alexandre\n").unwrap());
        assert_eq!(read.vars[0].0, "DB_USER");
        assert!(env_text(&[0xff, 0xfe, b'A', 0]).is_none());
    }
}
