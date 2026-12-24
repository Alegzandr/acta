//! Settings > Vault (components-vault.md 5): "Lock after", how the vault
//! opens on this computer, and changing its keys. Its buttons run the
//! registry's commands, which the workbench does as from the palette.

use acta_core::vault::VaultInfo;
use gpui::prelude::FluentBuilder as _;
use gpui::{
    AnyElement, Context, Entity, FocusHandle, InteractiveElement, IntoElement, KeyDownEvent,
    ParentElement, Render, StatefulInteractiveElement, Styled, Subscription, Window, div,
};

use crate::command_keys::RunCommand;
use crate::commands::Command;
use crate::i18n::{Arg, Key, Locale, text, tr};
use crate::icons::{Icon, icon};
use crate::settings;
use crate::settings_page::{MenuKey, menu_key, setting_row};
use crate::theme::{RADIUS_SM, Tokens};
use crate::type_scale;
use crate::ui::{self, Variant};
use crate::vault_lock::LockAfter;
use crate::workspace::Workspace;
use crate::zoom::px;

pub struct VaultSettings {
    ws: Entity<Workspace>,
    focus: FocusHandle,
    open: bool,
    /// The menus that fade out.
    fades: crate::fade::Fades,
    highlighted: usize,
    anchor: crate::menu::AnchorBounds,
    _sub: Subscription,
}

/// A row of the section: its label, its description, its buttons.
struct Row {
    label: Key,
    hint: String,
    buttons: Vec<(Key, Command, Variant)>,
}

/// The rows about the vault's keys, as `info` and the lock have it.
fn key_rows(info: &VaultInfo, unlocked: bool, windows: bool, locale: Locale) -> Vec<Row> {
    let mut rows = Vec::new();
    if windows {
        rows.push(Row {
            label: Key::SettingsVaultHello,
            hint: text(
                locale,
                if info.hello {
                    Key::SettingsVaultHelloOn
                } else {
                    Key::SettingsVaultHelloOff
                },
            ),
            buttons: if info.hello {
                Vec::new()
            } else {
                vec![(
                    Key::VaultHelloSetupConfirm,
                    Command::VaultHelloSetup,
                    Variant::Secondary,
                )]
            },
        });
        rows.push(match info.recovery_made_at {
            Some(at) => {
                let mut buttons = Vec::new();
                if !unlocked {
                    buttons.push((
                        Key::VaultUnlockRecoveryEllipsis,
                        Command::VaultUnlockRecovery,
                        Variant::Ghost,
                    ));
                }
                buttons.push((
                    Key::VaultReplaceRecoveryEllipsis,
                    Command::VaultReplaceRecovery,
                    Variant::Secondary,
                ));
                Row {
                    label: Key::SettingsVaultRecovery,
                    hint: tr(
                        locale,
                        Key::SettingsVaultRecoveryHint,
                        &[("date", Arg::Text(&crate::when::date(locale, at)))],
                    ),
                    buttons,
                }
            }
            None => Row {
                label: Key::SettingsVaultRecovery,
                hint: text(locale, Key::SettingsVaultRecoveryNone),
                buttons: vec![(
                    Key::VaultMakeRecoveryEllipsis,
                    Command::VaultMakeRecovery,
                    Variant::Secondary,
                )],
            },
        });
    } else if let Some(at) = info.password_changed_at {
        rows.push(Row {
            label: Key::SettingsVaultMaster,
            hint: tr(
                locale,
                Key::SettingsVaultMasterChanged,
                &[("when", Arg::Text(&crate::when::long(locale, at)))],
            ),
            buttons: vec![(
                Key::VaultChangeMasterEllipsis,
                Command::VaultChangeMaster,
                Variant::Secondary,
            )],
        });
    }
    rows
}

impl VaultSettings {
    pub fn new(ws: Entity<Workspace>, cx: &mut Context<Self>) -> Self {
        Self {
            _sub: cx.observe(&ws, |_, _, cx| cx.notify()),
            ws,
            focus: cx.focus_handle(),
            open: false,
            fades: Default::default(),
            highlighted: 0,
            anchor: Default::default(),
        }
    }

    fn choose(&mut self, i: usize, cx: &mut Context<Self>) {
        self.open = false;
        if let Some(after) = LockAfter::ALL.get(i).copied() {
            settings::change(cx, |p| p.vault_lock = after);
            self.ws.update(cx, |ws, cx| {
                ws.vault.lock.lock_after = after.duration();
                // The choice is made now: the time counts from it.
                ws.vault_used();
                cx.notify();
            });
        }
        cx.notify();
    }

    fn lock_control(&self, locale: Locale, t: &Tokens, cx: &mut Context<Self>) -> AnyElement {
        let current = settings::current(cx).vault_lock;
        let selected = LockAfter::ALL
            .iter()
            .position(|l| *l == current)
            .unwrap_or(0);
        let hover = t.fill_hover;
        let button = type_scale::UI
            .el()
            .id("vault-lock-after")
            .relative()
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .h(px(28.))
            .px(px(12.))
            .rounded(px(RADIUS_SM))
            .border(px(1.))
            .border_color(t.border_strong)
            .text_color(t.text_primary)
            .hover(move |s| s.bg(hover))
            .on_click(cx.listener(move |page, _, _, cx| {
                page.open = !page.open;
                page.highlighted = selected;
                cx.notify();
            }))
            .child(text(locale, current.label()))
            .child(icon(Icon::ChevronDown, 16., t.text_secondary))
            .child(self.anchor.measure());
        let control = ui::focus_ring("vault-lock-control", &self.focus, RADIUS_SM, t)
            .on_key_down(cx.listener(move |page, event: &KeyDownEvent, _, cx| {
                match menu_key(
                    page.open,
                    selected,
                    page.highlighted,
                    LockAfter::ALL.len(),
                    &event.keystroke.key,
                    event.keystroke.modifiers.modified(),
                ) {
                    MenuKey::Open(i) => {
                        page.open = true;
                        page.highlighted = i;
                    }
                    MenuKey::Highlight(i) => page.highlighted = i,
                    MenuKey::Choose(i) => page.choose(i, cx),
                    MenuKey::Close => page.open = false,
                    MenuKey::Ignore => return,
                }
                cx.stop_propagation();
                cx.notify();
            }))
            .child(button);
        let menu = self.open.then(|| {
            let mut panel = crate::menu::panel("vault-lock-menu", t).on_mouse_down_out(
                cx.listener(|page, _, _, cx| {
                    page.open = false;
                    cx.notify();
                }),
            );
            for (i, after) in LockAfter::ALL.into_iter().enumerate() {
                panel = panel.child(
                    crate::menu::item(
                        ("vault-lock-item", i),
                        None,
                        text(locale, after.label()),
                        (after == current).then(|| crate::menu::check(t)),
                        self.highlighted == i,
                        t,
                    )
                    .on_click(cx.listener(move |page, _, _, cx| page.choose(i, cx))),
                );
            }
            panel
        });
        let menu = menu.and_then(|m| self.anchor.below(m, crate::menu::Align::End));
        div().child(control).children(menu).into_any_element()
    }
}

impl Render for VaultSettings {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        crate::fade::with_menus(self, window, cx, Self::draw)
    }
}

crate::fading_menus!(VaultSettings { 0: open @ anchor });

impl VaultSettings {
    fn draw(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let t = cx.global::<Tokens>().clone();
        let locale = settings::locale(cx);
        // The menu belongs to its control: it closes when focus leaves it.
        if self.open && window.focused(cx).is_some_and(|f| f != self.focus) {
            self.open = false;
        }
        let side = &self.ws.read(cx).vault;
        let unlocked = side.lock.is_unlocked();
        let run = |(key, command, variant): (Key, Command, Variant)| {
            ui::button(
                gpui::SharedString::from(format!("settings-vault-{command:?}")),
                text(locale, key),
                variant,
                false,
                &t,
            )
            .on_click(move |_, window, cx| {
                window.dispatch_action(Box::new(RunCommand(command)), cx)
            })
        };
        let Some(info) = side.info.clone() else {
            return div().child(setting_row(
                text(locale, Key::SettingsVault),
                text(locale, Key::SettingsVaultNoneHint),
                run((
                    Key::VaultCreateEllipsis,
                    Command::VaultCreate,
                    Variant::Secondary,
                )),
                &t,
            ));
        };
        let lock = setting_row(
            text(locale, Key::SettingsVaultLockAfter),
            text(locale, Key::SettingsVaultLockHint),
            self.lock_control(locale, &t, cx),
            &t,
        );
        let rows = key_rows(&info, unlocked, crate::vault_dialog::windows(), locale);
        div()
            .flex()
            .flex_col()
            .child(lock)
            .children(rows.into_iter().map(|row| {
                let none = row.buttons.is_empty();
                setting_row(
                    text(locale, row.label),
                    row.hint,
                    div()
                        .when(!none, |d| {
                            d.flex().flex_row().flex_wrap().justify_end().gap(px(8.))
                        })
                        .children(row.buttons.into_iter().map(run)),
                    &t,
                )
            }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn info() -> VaultInfo {
        VaultInfo {
            uuid: "u1".into(),
            created_at: 0,
            password_changed_at: None,
            recovery_made_at: None,
            hello: false,
            entries: 0,
        }
    }

    fn commands(info: &VaultInfo, unlocked: bool, windows: bool) -> Vec<Command> {
        key_rows(info, unlocked, windows, Locale::En)
            .into_iter()
            .flat_map(|r| r.buttons)
            .map(|(_, c, _)| c)
            .collect()
    }

    #[test]
    fn windows_offers_what_the_vault_misses() {
        assert_eq!(
            commands(&info(), false, true),
            [Command::VaultHelloSetup, Command::VaultMakeRecovery]
        );
        let set = VaultInfo {
            hello: true,
            recovery_made_at: Some(0),
            ..info()
        };
        assert_eq!(
            commands(&set, false, true),
            [Command::VaultUnlockRecovery, Command::VaultReplaceRecovery]
        );
        assert_eq!(commands(&set, true, true), [Command::VaultReplaceRecovery]);
    }

    #[test]
    fn elsewhere_only_the_master_password_changes() {
        assert_eq!(commands(&info(), true, false), []);
        let set = VaultInfo {
            password_changed_at: Some(0),
            ..info()
        };
        assert_eq!(commands(&set, false, false), [Command::VaultChangeMaster]);
    }
}
