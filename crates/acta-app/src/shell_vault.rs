//! The workbench's side of the vault (components-vault.md 5): creating
//! and unlocking it through its dialog or Windows Hello, locking it, and
//! the status bar item with its menu.

use acta_core::vault::BackupKey;
use gpui::{
    AnyElement, AppContext as _, Context, Entity, EventEmitter, FocusHandle, Focusable,
    InteractiveElement, IntoElement, KeyDownEvent, ParentElement, Pixels, Point, Render,
    StatefulInteractiveElement, Styled, Window,
};

use super::{Overlay, Shell};
use crate::commands::VaultState;
use crate::i18n::{Arg, Key, Locale, text, tr};
use crate::icons::{Icon, icon};
use crate::settings;
use crate::theme::Tokens;
use crate::type_scale;
use crate::ui;
use crate::vault_dialog::{self, HelloUnlock, Step, VaultDialog, VaultDialogEvent, Words};
use crate::vault_lock::Imported;
use crate::zoom::px;

/// The status item's menu (above the item): Lock vault, Go to vault.
pub struct VaultMenu {
    at: Point<Pixels>,
    highlight: usize,
    focus: FocusHandle,
}

pub enum VaultMenuEvent {
    Close,
    Lock,
    Go,
}

impl EventEmitter<VaultMenuEvent> for VaultMenu {}

impl Focusable for VaultMenu {
    fn focus_handle(&self, _: &gpui::App) -> FocusHandle {
        self.focus.clone()
    }
}

impl VaultMenu {
    fn new(at: Point<Pixels>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let focus = cx.focus_handle();
        window.focus(&focus, cx);
        Self {
            at,
            highlight: 0,
            focus,
        }
    }

    fn choose(&self, i: usize, cx: &mut Context<Self>) {
        cx.emit(if i == 0 {
            VaultMenuEvent::Lock
        } else {
            VaultMenuEvent::Go
        });
    }
}

impl Render for VaultMenu {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let t = cx.global::<Tokens>().clone();
        let locale = settings::locale(cx);
        let labels = [
            text(locale, Key::CmdVaultLock),
            text(locale, Key::CmdVaultGo),
        ];
        let mut panel = crate::menu::panel("vault-menu", &t)
            .track_focus(&self.focus)
            .on_mouse_down_out(cx.listener(|_, _, _, cx| cx.emit(VaultMenuEvent::Close)))
            .on_key_down(cx.listener(|menu, event: &KeyDownEvent, _, cx| {
                match event.keystroke.key.as_str() {
                    "escape" => cx.emit(VaultMenuEvent::Close),
                    "down" | "up" => menu.highlight = 1 - menu.highlight,
                    "enter" | "space" => menu.choose(menu.highlight, cx),
                    _ => return,
                }
                cx.stop_propagation();
                cx.notify();
            }));
        for (i, label) in labels.into_iter().enumerate() {
            panel = panel.child(
                crate::menu::item(
                    ("vault-menu-item", i),
                    None,
                    label,
                    None,
                    self.highlight == i,
                    &t,
                )
                .on_click(cx.listener(move |menu, _, _, cx| menu.choose(i, cx))),
            );
        }
        gpui::anchored()
            .anchor(gpui::Anchor::BottomLeft)
            .position(self.at)
            .snap_to_window_with_margin(px(8.))
            .child(panel)
    }
}

impl Shell {
    /// What the commands know of the vault.
    pub(super) fn vault_state(&self, cx: &gpui::App) -> Option<VaultState> {
        let super::Content::Workbench(bench) = &self.content else {
            return None;
        };
        let ws = bench.ws.read(cx);
        let info = ws.vault.info.as_ref()?;
        Some(VaultState {
            unlocked: ws.vault.lock.is_unlocked(),
            recovery: info.recovery_made_at.is_some(),
            windows: vault_dialog::windows(),
            master: info.password_changed_at.is_some(),
        })
    }

    /// Opens the vault's dialog at `step`.
    pub(super) fn open_vault_dialog(
        &mut self,
        step: Step,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Option<Entity<VaultDialog>> {
        let return_focus = window.focused(cx);
        let ws = self.bench()?.ws.clone();
        let dialog = cx.new(|cx| VaultDialog::new(ws, step, window, cx));
        // Replaced by another overlay before it ended: what waited for its
        // unlock is dropped, as when it is cancelled.
        let ended = std::rc::Rc::new(std::cell::Cell::new(false));
        let gone = ended.clone();
        cx.observe_release_in(&dialog, window, move |shell, _, window, cx| {
            // Another step of the unlock may have taken its place.
            if !gone.get() && !shell.vault_dialog_open() {
                shell.vault_unlock_over(false, window, cx);
            }
        })
        .detach();
        let sub = cx.subscribe_in(
            &dialog,
            window,
            move |shell, _, event: &VaultDialogEvent, window, cx| {
                ended.set(true);
                shell.close_overlay(window, cx);
                if matches!(event, VaultDialogEvent::Snapshots) {
                    shell.open_snapshots(window, cx);
                }
                shell.vault_unlock_over(true, window, cx);
            },
        );
        let bench = self.bench()?;
        // A dialog that replaces another keeps the first focus to return to.
        if !matches!(bench.overlay, Some(Overlay::Vault(_))) {
            bench.return_focus = return_focus;
        }
        bench._subs.push(sub);
        bench.overlay = Some(Overlay::Vault(dialog.clone()));
        cx.notify();
        Some(dialog)
    }

    pub(super) fn vault_dialog_open(&mut self) -> bool {
        self.bench()
            .is_some_and(|b| matches!(b.overlay, Some(Overlay::Vault(_))))
    }

    /// An unlock ended, done or cancelled: what asked for it goes on, or
    /// is dropped (a page's own action too, by the count). `go_on` is false
    /// when something else took the dialog's place.
    fn vault_unlock_over(&mut self, go_on: bool, window: &mut Window, cx: &mut Context<Self>) {
        let Some(bench) = self.bench() else { return };
        let ws = bench.ws.clone();
        let (then, unlocked, for_request) = ws.update(cx, |ws, cx| {
            let unlocked = go_on && ws.vault.lock.is_unlocked();
            ws.vault.unlock_over += 1;
            let for_request = ws.vault.for_request.take().is_some();
            ws.vault.unlock_done = unlocked;
            cx.notify();
            (ws.vault.then.take(), unlocked, for_request)
        });
        if for_request && unlocked {
            self.focus_request(window, cx);
        }
        if let Some(command) = then.filter(|_| unlocked) {
            self.run_command(command, window, cx);
        }
    }

    /// Unlocks, then runs `command` again.
    fn vault_unlock_then(
        &mut self,
        command: crate::commands::Command,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(bench) = self.bench() else { return };
        let ws = bench.ws.clone();
        ws.update(cx, |ws, _| ws.vault.then = Some(command));
        self.vault_unlock(window, cx);
    }

    /// "Create the vault...": (W) asks Windows whether Windows Hello is
    /// set up, then opens the dialog on the answer.
    pub(super) fn vault_create(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.vault_state(cx).is_some() {
            return;
        }
        let step = vault_dialog::create_step(cx);
        cx.spawn_in(window, async move |shell, cx| {
            let step = step.await;
            let _ = shell.update_in(cx, |shell, window, cx| {
                shell.open_vault_dialog(step, window, cx);
            });
        })
        .detach();
    }

    /// "Unlock vault" (Unlocking): (W) Windows Hello's prompt with no
    /// dialog of Acta's; the dialog only when it fails or cannot open the
    /// vault, and for the master password.
    pub(super) fn vault_unlock(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.vault_unlock_with(None, window, cx);
    }

    /// `backup`: the key of the backup just imported, whose entries this
    /// unlock re-seals; wiped if the unlock is cancelled.
    fn vault_unlock_with(
        &mut self,
        backup: Option<BackupKey>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(bench) = self.bench() else { return };
        let ws = bench.ws.clone();
        let Some(info) = ws.read(cx).vault.info.clone() else {
            self.vault_unlock_over(false, window, cx);
            return;
        };
        if ws.read(cx).vault.lock.is_unlocked() {
            self.vault_unlock_over(true, window, cx);
            return;
        }
        if let Some(step) = vault_dialog::unlock_step(&info) {
            self.open_unlock(step, backup, window, cx);
            return;
        }
        let task = vault_dialog::hello_unlock(&ws, cx);
        cx.spawn_in(window, async move |shell, cx| {
            let done = task.await;
            let _ = shell.update_in(cx, |shell, window, cx| match done {
                HelloUnlock::Unlocked(vault) => {
                    ws.update(cx, |ws, cx| ws.vault_unlocked(vault, cx));
                    shell.vault_go_on(backup, false, window, cx);
                }
                // The person said no: nothing.
                HelloUnlock::Cancelled => shell.vault_unlock_over(true, window, cx),
                HelloUnlock::Ask(step) => {
                    let over = shell.bench().is_some_and(|b| b.overlay.is_some());
                    if backup.is_none() || !over {
                        shell.open_unlock(step, backup, window, cx);
                    } else {
                        shell.vault_unlock_over(true, window, cx);
                    }
                }
            });
        })
        .detach();
    }

    fn open_unlock(
        &mut self,
        step: Step,
        backup: Option<BackupKey>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if let (Some(d), Some(key)) = (self.open_vault_dialog(step, window, cx), backup) {
            d.update(cx, |d, _| d.hold_backup(key));
        }
    }

    /// The vault is unlocked with no dialog open: what this computer
    /// misses and the entries that wait for a backup's key have their
    /// steps now, unless something else opened meanwhile (they come back
    /// at the next unlock).
    fn vault_go_on(
        &mut self,
        backup: Option<BackupKey>,
        imported: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(bench) = self.bench() else { return };
        let ws = bench.ws.clone();
        let task = vault_dialog::after_unlock(&ws, backup, false, imported, cx);
        cx.spawn_in(window, async move |shell, cx| {
            let after = task.await;
            let _ = shell.update_in(cx, |shell, window, cx| {
                if !after.asks()
                    || shell.bench().is_none_or(|b| b.overlay.is_some())
                    || !ws.read(cx).vault.lock.is_unlocked()
                {
                    shell.vault_unlock_over(true, window, cx);
                    return;
                }
                if let Some(d) = shell.open_vault_dialog(Step::ReplaceIntro, window, cx) {
                    d.update(cx, |d, cx| d.go_on(after, window, cx));
                }
            });
        })
        .detach();
    }

    /// An import left something to do: the set-up step of the vault it
    /// brought, or the unlock that re-seals another vault's entries.
    pub(super) fn vault_after_import(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(bench) = self.bench() else { return };
        let ws = bench.ws.clone();
        match ws.update(cx, |ws, _| ws.vault.imported.take()) {
            Some(Imported::Adopted) => self.vault_go_on(None, true, window, cx),
            Some(Imported::Waiting(key)) => {
                // Unlocked while the import ran: no unlock to wait for.
                if ws.read(cx).vault.lock.is_unlocked() {
                    self.vault_go_on(Some(key), false, window, cx);
                } else if self.bench().is_some_and(|b| b.overlay.is_none()) {
                    // Over another dialog the entries wait instead: the
                    // next unlock asks for that backup's passphrase.
                    self.vault_unlock_with(Some(key), window, cx);
                }
            }
            None => {}
        }
    }

    pub(super) fn vault_lock(&mut self, cx: &mut Context<Self>) {
        if let Some(bench) = self.bench() {
            let ws = bench.ws.clone();
            ws.update(cx, |ws, cx| ws.lock_vault(cx));
        }
    }

    /// (W) "Unlock with recovery key...", "Replace recovery key...",
    /// "Make a recovery key...": the last two unlock first.
    pub(super) fn vault_recovery(
        &mut self,
        command: crate::commands::Command,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        use crate::commands::Command as C;
        let Some(state) = self.vault_state(cx) else {
            return;
        };
        match command {
            C::VaultUnlockRecovery if !state.unlocked => {
                self.open_vault_dialog(
                    Step::RecoveryUnlock(vault_dialog::RecoveryWhy::Plain),
                    window,
                    cx,
                );
            }
            C::VaultReplaceRecovery | C::VaultMakeRecovery | C::VaultHelloSetup
                if !state.unlocked =>
            {
                if waits_for_unlock(command) {
                    self.vault_unlock_then(command, window, cx)
                } else {
                    self.vault_unlock(window, cx)
                }
            }
            C::VaultHelloSetup => {
                self.open_vault_dialog(Step::HelloSetup { new: false }, window, cx);
            }
            C::VaultChangeMaster => {
                self.open_vault_dialog(Step::ChangeMaster, window, cx);
            }
            C::VaultReplaceRecovery => {
                self.open_vault_dialog(Step::ReplaceIntro, window, cx);
            }
            C::VaultMakeRecovery if !state.recovery => {
                if let Some(d) = self.open_vault_dialog(Step::ReplaceIntro, window, cx) {
                    d.update(cx, |d, cx| d.show_words(Words::Make, window, cx));
                }
            }
            _ => {}
        }
    }

    /// The status item (Status item): present once the vault exists.
    pub(super) fn vault_status_item(
        &mut self,
        t: &Tokens,
        locale: Locale,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        if let Some(item) = self.request_status_item(t, locale, cx) {
            return Some(item);
        }
        let bench = self.bench()?;
        let ws = bench.ws.read(cx);
        ws.vault.info.as_ref()?;
        let lock = &ws.vault.lock;
        if !lock.is_unlocked() {
            return Some(
                ui::bar_item("status-vault", t)
                    .child(icon(Icon::Lock, 14., t.text_tertiary))
                    .child(
                        type_scale::SMALL
                            .el()
                            .child(text(locale, Key::VaultStatusLocked)),
                    )
                    .on_click(cx.listener(|shell, _, window, cx| shell.vault_unlock(window, cx)))
                    .into_any_element(),
            );
        }
        let tip = match lock.locks_at() {
            Some(at) => {
                let ms = at
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_millis() as i64)
                    .unwrap_or(0);
                let time = crate::i18n::time::clock(crate::when::local(ms));
                tr(
                    locale,
                    Key::VaultStatusLocksAt,
                    &[("time", Arg::Text(&time))],
                )
            }
            None => text(locale, Key::VaultStatusLocksQuit),
        };
        Some(
            ui::bar_item("status-vault", t)
                .child(icon(Icon::LockOpen, 14., t.text_secondary))
                .child(
                    type_scale::SMALL
                        .el()
                        .text_color(t.text_secondary)
                        .child(text(locale, Key::VaultStatusUnlocked)),
                )
                .tooltip(ui::tip(tip))
                .on_click(cx.listener(|shell, event: &gpui::ClickEvent, window, cx| {
                    let at = gpui::point(
                        event.position().x,
                        window.viewport_size().height - px(super::STATUS_BAR_HEIGHT),
                    );
                    shell.open_vault_menu(at, window, cx);
                }))
                .into_any_element(),
        )
    }

    fn open_vault_menu(&mut self, at: Point<Pixels>, window: &mut Window, cx: &mut Context<Self>) {
        let return_focus = window.focused(cx);
        let menu = cx.new(|cx| VaultMenu::new(at, window, cx));
        let sub = cx.subscribe_in(
            &menu,
            window,
            |shell, _, event: &VaultMenuEvent, window, cx| {
                shell.close_overlay(window, cx);
                match event {
                    VaultMenuEvent::Close => {}
                    VaultMenuEvent::Lock => shell.vault_lock(cx),
                    VaultMenuEvent::Go => {
                        shell.run_command(crate::commands::Command::VaultGo, window, cx)
                    }
                }
            },
        );
        let Some(bench) = self.bench() else { return };
        bench.return_focus = return_focus;
        bench._subs.push(sub);
        bench.overlay = Some(Overlay::VaultMenu(menu));
        cx.notify();
    }

    /// Debug builds, `ACTA_DEV_OVERLAY=vault-*`: a step of the dialog, for
    /// captures (`vault-create`, `vault-pin`, `vault-words`, `vault-master`,
    /// `vault-write`, `vault-unlock`, `vault-recovery`, `vault-hello-failed`,
    /// `vault-hello-setup`, `vault-change`, `vault-master-setup`, `vault-foreign`,
    /// `vault-foreign-recovery`, `vault-damaged`, `vault-menu`), and
    /// `vault-unlocked`, the vault unlocked with the dev Windows Hello;
    /// `vault-request` and `vault-request-locked`, a session of T-1 asking
    /// to sign in with GitHub (the `vault` seed's V-1).
    #[cfg(debug_assertions)]
    pub(super) fn dev_vault(&mut self, which: &str, window: &mut Window, cx: &mut Context<Self>) {
        use vault_dialog::RecoveryWhy;
        let step = match which {
            "vault-create" => Step::CreateIntro,
            "vault-pin" => Step::PinFirst,
            "vault-master" => Step::MasterCreate,
            "vault-unlock" => Step::MasterUnlock,
            "vault-change" => Step::ChangeMaster,
            "vault-recovery" => Step::RecoveryUnlock(RecoveryWhy::Reset),
            "vault-hello-failed" => Step::HelloFailed,
            "vault-hello-setup" => Step::HelloSetup { new: false },
            "vault-damaged" => Step::Damaged,
            "vault-master-setup" => Step::MasterSetup,
            "vault-foreign" | "vault-foreign-recovery" => {
                let with = if which == "vault-foreign" {
                    vault_dialog::ForeignWith::Passphrase
                } else {
                    vault_dialog::ForeignWith::Recovery
                };
                if let Some(d) = self.open_vault_dialog(Step::ReplaceIntro, window, cx) {
                    d.update(cx, |d, cx| d.dev_foreign(with, window, cx));
                }
                return;
            }
            "vault-words" => {
                if let Some(d) = self.open_vault_dialog(Step::CreateIntro, window, cx) {
                    d.update(cx, |d, cx| d.show_words(Words::Create, window, cx));
                }
                return;
            }
            "vault-write" => {
                if let Some(d) = self.open_vault_dialog(Step::MasterCreate, window, cx) {
                    d.update(cx, |d, cx| d.dev_write(window, cx));
                }
                return;
            }
            "vault-unlocked" | "vault-menu" => {
                self.vault_unlock(window, cx);
                if which == "vault-menu" {
                    cx.spawn_in(window, async move |shell, cx| {
                        cx.background_executor()
                            .timer(std::time::Duration::from_millis(1500))
                            .await;
                        let _ = shell.update_in(cx, |shell, window, cx| {
                            let at = gpui::point(
                                px(420.),
                                window.viewport_size().height - px(super::STATUS_BAR_HEIGHT),
                            );
                            shell.open_vault_menu(at, window, cx);
                        });
                    })
                    .detach();
                }
                return;
            }
            // The vault unlocked, then GitHub's password revealed (the
            // `vault` seed's V-1) or the Kind menu of New entry open.
            "vault-reveal" | "vault-kind" | "vault-generator" | "vault-field" | "vault-plus"
            | "vault-file" => {
                self.vault_unlock(window, cx);
                let which = which.to_owned();
                cx.spawn_in(window, async move |shell, cx| {
                    cx.background_executor()
                        .timer(std::time::Duration::from_millis(2500))
                        .await;
                    let _ = shell.update_in(cx, |shell, window, cx| {
                        if which != "vault-kind" {
                            if let Some(bench) = shell.bench()
                                && let super::PageView::Vault(page) = &bench.page
                            {
                                page.clone()
                                    .update(cx, |page, cx| page.dev_open(&which, window, cx));
                            }
                        } else {
                            shell.run_command(crate::commands::Command::VaultNew, window, cx);
                        }
                    });
                })
                .detach();
                return;
            }
            "vault-request" | "vault-request-locked" => {
                if which == "vault-request" {
                    self.vault_unlock(window, cx);
                }
                if let Some(bench) = self.bench() {
                    let broker = bench.ws.read(cx).vault_broker.clone();
                    std::thread::spawn(move || broker.dev_ask());
                }
                return;
            }
            _ => return,
        };
        self.open_vault_dialog(step, window, cx);
    }
}

/// Whether a command that unlocks first runs again after the unlock. Not
/// what the unlock's own set-up step does already: a second recovery key
/// would replace the one just written down.
fn waits_for_unlock(command: crate::commands::Command) -> bool {
    matches!(command, crate::commands::Command::VaultReplaceRecovery)
}

/// Whether `which` names a vault capture of [`Shell::dev_vault`].
#[cfg(debug_assertions)]
pub(super) fn is_dev_vault(which: &str) -> bool {
    which.starts_with("vault-")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::Command;

    #[test]
    fn the_set_up_of_an_unlock_is_not_done_twice() {
        assert!(waits_for_unlock(Command::VaultReplaceRecovery));
        assert!(!waits_for_unlock(Command::VaultMakeRecovery));
        assert!(!waits_for_unlock(Command::VaultHelloSetup));
    }
}
