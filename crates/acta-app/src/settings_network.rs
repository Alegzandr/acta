//! Settings > Network (components-app.md 5; ADR 0019): the proxy, the
//! manual proxy's fields, "Test connection", and what a Claude Code outside
//! Acta's terminal needs. Everything applies at once.

use std::cell::Cell;
use std::path::PathBuf;
use std::rc::Rc;
use std::time::{Duration, Instant};

use acta_core::net::check::{self, NetError, Target};
use acta_core::net::{self, Proxy, ProxyMode, ProxySettings, Route, Source};
use acta_ui::component::input::{Input, InputEvent, InputState};
use gpui::prelude::FluentBuilder as _;
use gpui::{
    AnyElement, App, AppContext as _, ClipboardItem, Context, Div, Entity, EventEmitter,
    FocusHandle, Focusable, InteractiveElement, IntoElement, ParentElement, Render,
    StatefulInteractiveElement, Styled, Subscription, Task, Window, div,
};

use crate::commands::Command;
use crate::i18n::{Arg, Key, Locale, text, tr};
use crate::icons::{Icon, icon};
use crate::record_page::PageEvent;
use crate::settings;
use crate::settings_page::{choice_control, setting_row};
use crate::theme::{RADIUS_SM, Tokens};
use crate::type_scale;
use crate::ui::{self, Variant};
use crate::workspace::Workspace;
use crate::zoom::px;

/// Before a running check says so (components-app.md 5).
const SAY_CHECKING: Duration = Duration::from_millis(400);
const COPIED_FOR: Duration = Duration::from_millis(1500);

pub fn mode_key(mode: ProxyMode) -> Key {
    match mode {
        ProxyMode::System => Key::SettingsProxySystem,
        ProxyMode::None => Key::SettingsProxyNone,
        ProxyMode::Manual => Key::SettingsProxyManual,
    }
}

/// Changes the stored setting; the reload that follows applies it.
pub fn change(
    ws: &Entity<Workspace>,
    f: impl FnOnce(&mut ProxySettings) + Send + 'static,
    cx: &mut App,
) {
    ws.update(cx, |ws, cx| {
        ws.write_detached(cx, Key::ErrorSave, move |store| {
            ProxySettings::change(store, f)
        })
    });
}

/// Stands for a link inside a formatted sentence.
const LINK: &str = "\u{1}";

/// Why a request failed, in a sentence. In Settings the Windows sign-in's
/// names the setting "above"; elsewhere it holds [`LINK`].
pub fn failure(locale: Locale, error: &NetError, in_settings: bool) -> String {
    let (key, args): (Key, Vec<(&str, String)>) = match error {
        NetError::ProxyRefused => (Key::NetErrProxyRefused, vec![]),
        NetError::ProxyAuth => (Key::NetErrProxyAuth, vec![]),
        NetError::WindowsSignIn if in_settings => (Key::NetErrNtlm, vec![]),
        NetError::WindowsSignIn => (Key::NetErrNtlmElsewhere, vec![("settings", LINK.into())]),
        NetError::Certificate(issuer) => (Key::NetErrCert, vec![("issuer", issuer.clone())]),
        NetError::HostNotFound(host) => (Key::NetErrDns, vec![("host", host.clone())]),
        NetError::Timeout(s) => (Key::NetErrTimeout, vec![("s", s.to_string())]),
        NetError::Status(n) => (Key::NetErrOther, vec![("reason", format!("HTTP {n}"))]),
        NetError::Other(reason) => (Key::NetErrOther, vec![("reason", reason.clone())]),
    };
    let args: Vec<_> = args.iter().map(|(n, v)| (*n, Arg::Text(v))).collect();
    tr(locale, key, &args)
}

/// A sentence wrapped word by word, with `link` where [`LINK`] stands, or
/// after it when it holds none.
pub fn sentence_with_link(sentence: &str, link: AnyElement) -> Div {
    let words = |part: &str| {
        part.split_inclusive(' ')
            .map(|w| div().child(w.to_owned()))
            .collect::<Vec<_>>()
    };
    let spaced = format!("{sentence} ");
    let (before, after) = sentence.split_once(LINK).unwrap_or((&spaced, ""));
    div()
        .flex()
        .flex_row()
        .flex_wrap()
        .children(words(before))
        .child(div().flex().flex_row().child(link).children(words(after)))
}

/// "Acta goes through proxy.example.com:8080, set here."
fn applies(locale: Locale, settings: &ProxySettings, route: &Route) -> String {
    if settings.mode == ProxyMode::Manual && settings.proxy().is_none() {
        return text(locale, Key::SettingsProxyNoAddress);
    }
    let Some(proxy) = &route.proxy else {
        return text(locale, Key::SettingsProxyDirect);
    };
    let source = match route.source {
        Source::Here => text(locale, Key::SettingsProxyFromHere),
        Source::Env(name) => tr(
            locale,
            Key::SettingsProxyFromEnv,
            &[("variable", Arg::Text(name))],
        ),
        Source::Pac => text(locale, Key::SettingsProxyFromPac),
        Source::System => text(locale, Key::SettingsProxyFromSystem),
    };
    tr(
        locale,
        Key::SettingsProxyThrough,
        &[
            ("proxy", Arg::Text(&proxy.label())),
            ("source", Arg::Text(&source)),
        ],
    )
}

/// The lines for a Claude Code started elsewhere: the proxy and the
/// certificates, not what follows from them.
fn outside_lines(env: Vec<(String, String)>) -> Vec<String> {
    env.into_iter()
        .filter(|(name, _)| matches!(name.as_str(), "HTTPS_PROXY" | "NODE_EXTRA_CA_CERTS"))
        .map(|(name, value)| format!("{name}={value}"))
        .collect()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Field {
    Address,
    Bypass,
    Username,
}

/// The stored value of a field, as it is typed.
fn shown(settings: &ProxySettings, field: Field) -> String {
    match field {
        Field::Address => settings.address.clone().unwrap_or_default(),
        Field::Bypass => settings.bypass.join(", "),
        Field::Username => settings.username.clone().unwrap_or_default(),
    }
}

/// `settings` with `typed` in `field`; `None` for what is not an address.
fn with_typed(settings: &ProxySettings, field: Field, typed: &str) -> Option<ProxySettings> {
    let typed = typed.trim();
    let filled = (!typed.is_empty()).then(|| typed.to_owned());
    let mut now = settings.clone();
    match field {
        Field::Address => {
            now.address = match filled {
                Some(typed) => Some(Proxy::parse_typed(&typed)?.label()),
                None => None,
            }
        }
        Field::Bypass => now.bypass = net::proxy::split_list(typed),
        Field::Username => now.username = filled,
    }
    Some(now)
}

/// The fields whose stored value differs.
fn changed_fields(before: &ProxySettings, now: &ProxySettings) -> Vec<Field> {
    [Field::Address, Field::Bypass, Field::Username]
        .into_iter()
        .filter(|f| shown(before, *f) != shown(now, *f))
        .collect()
}

enum Check {
    Running(Instant),
    Done(Result<(), NetError>),
}

pub struct NetworkSettings {
    ws: Entity<Workspace>,
    mode_focus: FocusHandle,
    inputs: [(Field, Entity<InputState>); 3],
    address_invalid: bool,
    /// The settings the fields, the route and the lines were made from.
    seen: ProxySettings,
    /// These fields take `seen`'s values at the next frame.
    fresh: Vec<Field>,
    route: Option<Route>,
    outside: Vec<String>,
    /// One line per place, once tested.
    checks: Vec<(Target, Check)>,
    /// What scrolls the section, and for how many frames more a test just
    /// asked for brings its lines into view.
    scroll: gpui::ScrollHandle,
    show_checks: Rc<Cell<u8>>,
    copied: Option<usize>,
    /// The unlocks that were over when "Set password..." asked for one.
    unlocking: Option<u64>,
    _resolve: Task<()>,
    _checks: Vec<Task<()>>,
    _copied: Task<()>,
    _subs: Vec<Subscription>,
}

impl EventEmitter<PageEvent> for NetworkSettings {}

impl NetworkSettings {
    pub fn new(ws: Entity<Workspace>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let inputs = [
            (Field::Address, "proxy.example.com:8080"),
            (Field::Bypass, "localhost, *.example.com"),
            (Field::Username, ""),
        ]
        .map(|(field, placeholder)| {
            (
                field,
                cx.new(|cx| InputState::new(window, cx).placeholder(placeholder)),
            )
        });
        let mut subs: Vec<_> = inputs
            .iter()
            .map(|(field, input)| {
                let field = *field;
                cx.subscribe(input, move |s: &mut Self, _, event: &InputEvent, cx| {
                    if matches!(event, InputEvent::PressEnter { .. } | InputEvent::Blur) {
                        s.save(field, cx);
                    }
                })
            })
            .collect();
        subs.push(cx.observe(&ws, |s, _, cx| s.follow(cx)));
        let seen = ws.read(cx).network.settings.clone();
        let mut this = NetworkSettings {
            ws,
            mode_focus: cx.focus_handle(),
            inputs,
            address_invalid: false,
            seen,
            fresh: vec![Field::Address, Field::Bypass, Field::Username],
            route: None,
            outside: Vec::new(),
            checks: Vec::new(),
            scroll: Default::default(),
            show_checks: Default::default(),
            copied: None,
            unlocking: None,
            _resolve: Task::ready(()),
            _checks: Vec::new(),
            _copied: Task::ready(()),
            _subs: subs,
        };
        this.resolve(cx);
        this
    }

    /// Settings opens: what applies now, and no result of an earlier visit.
    pub fn opened(&mut self, cx: &mut Context<Self>) {
        self.forget_checks();
        self.resolve(cx);
    }

    /// The page was left: "Set password..." no longer waits for the vault.
    pub fn stop_waiting(&mut self) {
        self.unlocking = None;
    }

    fn forget_checks(&mut self) {
        self.checks.clear();
        self._checks.clear();
    }

    /// The workspace changed: the setting, or the vault.
    fn follow(&mut self, cx: &mut Context<Self>) {
        let ws = self.ws.read(cx);
        let changed = ws.network.settings != self.seen;
        let (over, unlocked) = (ws.vault.unlock_over, ws.vault.unlock_done);
        if changed {
            // The entry's id alone changes nothing that was resolved.
            let same_route = ProxySettings {
                entry: ws.network.settings.entry.clone(),
                password_kept: ws.network.settings.password_kept,
                ..self.seen.clone()
            } == ws.network.settings;
            let now = ws.network.settings.clone();
            // What was typed elsewhere, a refused address above all, stays.
            let fields = changed_fields(&self.seen, &now);
            if fields.contains(&Field::Address) {
                self.address_invalid = false;
            }
            self.fresh.extend(fields);
            self.seen = now;
            if !same_route {
                self.opened(cx);
            }
        }
        if self.unlocking.is_some_and(|asked| asked != over) {
            self.unlocking = None;
            if unlocked && self.ws.read(cx).vault.lock.is_unlocked() {
                self.set_password(cx);
            }
        }
        cx.notify();
    }

    /// What applies now, asked of the system off the UI thread.
    fn resolve(&mut self, cx: &mut Context<Self>) {
        self.route = None;
        let asked = cx.background_executor().spawn(async {
            let certs: Option<PathBuf> = net::certs::exported();
            (
                net::route_for(&Target::Updates.url()),
                outside_lines(net::terminal_env(certs.as_deref())),
            )
        });
        self._resolve = cx.spawn(async move |this, cx| {
            let (route, outside) = asked.await;
            let _ = this.update(cx, |s, cx| {
                s.route = Some(route);
                s.outside = outside;
                s.copied = None;
                cx.notify();
            });
        });
        cx.notify();
    }

    fn save(&mut self, field: Field, cx: &mut Context<Self>) {
        let typed = self.input(field).read(cx).value().to_string();
        let now = with_typed(&self.seen, field, &typed);
        if field == Field::Address {
            self.address_invalid = now.is_none();
            cx.notify();
        }
        let Some(now) = now else { return };
        if now == self.seen {
            // Typed another way: shown as it is kept.
            self.fresh.push(field);
            cx.notify();
            return;
        }
        let (address, bypass, username) = (now.address, now.bypass, now.username);
        // Only the field that was typed: another may be on its way.
        change(
            &self.ws,
            move |s| match field {
                Field::Address => s.address = address,
                Field::Bypass => s.bypass = bypass,
                Field::Username => s.username = username,
            },
            cx,
        );
    }

    fn input(&self, field: Field) -> &Entity<InputState> {
        let at = self.inputs.iter().position(|(f, _)| *f == field);
        &self.inputs[at.unwrap_or(0)].1
    }

    /// The stored values in `fields`, but for one being typed in; in every
    /// field with `all`, which is `Esc`.
    fn fill(&mut self, fields: &[Field], all: bool, window: &mut Window, cx: &mut Context<Self>) {
        for (field, input) in &self.inputs {
            if !all && !fields.contains(field) {
                continue;
            }
            if all || !input.read(cx).focus_handle(cx).is_focused(window) {
                let value = shown(&self.seen, *field);
                input.update(cx, |s, cx| s.set_value(value, window, cx));
            }
        }
        if all {
            self.address_invalid = false;
        }
    }

    /// "Test connection": the three places.
    pub fn test(&mut self, cx: &mut Context<Self>) {
        self.show_checks.set(crate::settings_page::REVEAL_FRAMES);
        cx.notify();
        if self.testing() {
            return;
        }
        self.checks = Target::ALL
            .map(|target| (target, Check::Running(Instant::now())))
            .into();
        let (tell, answers) = async_channel::unbounded();
        // A thread of its own: it waits up to 10 s for each place.
        let spawned = std::thread::Builder::new()
            .name("acta-net-test".into())
            .spawn(move || {
                // Lines gone, nobody listening: no further place is tried.
                check::check_all(|target, answer| tell.send_blocking((target, answer)).is_ok())
            });
        if let Err(e) = spawned {
            for (_, check) in &mut self.checks {
                *check = Check::Done(Err(NetError::Other(e.to_string())));
            }
        }
        let first = cx.spawn(async move |this, cx| {
            while let Ok((target, answer)) = answers.recv().await {
                let _ = this.update(cx, |s, cx| {
                    s.answered(target, answer);
                    cx.notify();
                });
            }
        });
        let say = cx.spawn(async move |this, cx| {
            cx.background_executor().timer(SAY_CHECKING).await;
            let _ = this.update(cx, |_, cx| cx.notify());
        });
        self._checks = vec![first, say];
        cx.notify();
    }

    fn answered(&mut self, target: Target, answer: Result<(), NetError>) {
        if let Some((_, check)) = self.checks.iter_mut().find(|(t, _)| *t == target) {
            *check = Check::Done(answer);
        }
    }

    fn testing(&self) -> bool {
        self.checks
            .iter()
            .any(|(_, check)| matches!(check, Check::Running(_)))
    }

    /// "Set password...", "Change password...": the proxy's entry in the
    /// vault, made if there is none, with its password to type; the vault
    /// is unlocked first.
    fn set_password(&mut self, cx: &mut Context<Self>) {
        if !self.ws.read(cx).vault.lock.is_unlocked() {
            self.unlocking = Some(self.ws.read(cx).vault.unlock_over);
            cx.emit(PageEvent::Run(Command::VaultUnlock));
            return;
        }
        let title = text(settings::locale(cx), Key::SettingsProxyEntryTitle);
        let made = self.ws.update(cx, |ws, cx| {
            ws.write(cx, Key::ErrorSave, move |store| {
                ProxySettings::make_entry(store, &title)
            })
        });
        cx.spawn(async move |this, cx| {
            if let Ok(Some(id)) = made.await {
                let _ = this.update(cx, |_, cx| {
                    crate::vault_page::TYPE_PASSWORD.with(|n| n.set(Some(id)));
                    cx.emit(PageEvent::Open(crate::route::Route::VaultEntry(id)));
                });
            }
        })
        .detach();
    }

    fn copy(&mut self, line: usize, cx: &mut Context<Self>) {
        let Some(value) = self.outside.get(line) else {
            return;
        };
        cx.write_to_clipboard(ClipboardItem::new_string(value.clone()));
        self.copied = Some(line);
        self._copied = cx.spawn(async move |this, cx| {
            cx.background_executor().timer(COPIED_FOR).await;
            let _ = this.update(cx, |s, cx| {
                s.copied = None;
                cx.notify();
            });
        });
        cx.notify();
    }

    /// The page says what scrolls the section, at each frame.
    pub fn scrolls_in(&mut self, scroll: gpui::ScrollHandle) {
        self.scroll = scroll;
    }

    /// Keeps the lines of a new test in view while the page settles around
    /// them.
    fn show_checks(&self) -> impl IntoElement + use<> {
        let (left, scroll) = (self.show_checks.clone(), self.scroll.clone());
        ui::measure(move |bounds, window| {
            if let Some(next) = left.get().checked_sub(1) {
                ui::scroll_into_view(&scroll, bounds, ui::Reveal::Whole);
                left.set(next);
                // A refresh asked for while drawing is dropped.
                window.on_next_frame(|window, _| window.refresh());
            }
        })
    }

    /// What adds and removes rows here, for the page's layout. The test's
    /// answers are not in it: a long one scrolls.
    pub fn act(&self) -> impl std::fmt::Debug + use<> {
        (
            self.seen.mode,
            self.route.is_some(),
            self.address_invalid,
            self.checks.is_empty(),
            self.outside.len(),
        )
    }

    fn manual(&self, locale: Locale, t: &Tokens, cx: &mut Context<Self>) -> Div {
        let field = |field: Field, width: f32, code: bool| {
            let invalid = field == Field::Address && self.address_invalid;
            let role = if code {
                type_scale::CODE
            } else {
                type_scale::UI
            };
            div()
                .w(px(width))
                .max_w_full()
                .h(px(28.))
                .px(px(8.))
                .flex()
                .items_center()
                .rounded(px(RADIUS_SM))
                .bg(t.bg_raised)
                .border(px(1.))
                .border_color(if invalid { t.danger } else { t.border_default })
                .when(code, |this| this.font_family(type_scale::CODE.family()))
                .child(
                    Input::new(self.input(field))
                        .appearance(false)
                        .px(px(0.))
                        .text_size(px(role.size())),
                )
        };
        let line = |key: Key, control: AnyElement| {
            div()
                .flex()
                .flex_row()
                .items_start()
                .justify_between()
                .gap(px(24.))
                .child(
                    type_scale::UI
                        .el()
                        .h(px(28.))
                        .flex()
                        .flex_shrink_0()
                        .items_center()
                        .text_color(t.text_primary)
                        .child(text(locale, key)),
                )
                .child(control)
        };
        let error = self.address_invalid.then(|| {
            type_scale::SMALL
                .el()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(4.))
                .text_color(t.danger)
                .child(icon(Icon::TriangleAlert, 14., t.danger))
                .child(text(locale, Key::SettingsProxyAddressInvalid))
        });
        let address = div()
            .flex()
            .flex_col()
            .gap(px(4.))
            .min_w_0()
            .child(field(Field::Address, 320., true))
            .children(error);
        div()
            .flex()
            .flex_col()
            .gap(px(8.))
            .pb(px(8.))
            .capture_action(
                cx.listener(|s, _: &acta_ui::component::input::Escape, window, cx| {
                    s.fill(&[], true, window, cx);
                    cx.notify();
                }),
            )
            .child(line(Key::SettingsProxyAddress, address.into_any_element()))
            .child(line(
                Key::SettingsProxyBypass,
                field(Field::Bypass, 320., true).into_any_element(),
            ))
            .child(line(
                Key::SettingsProxyUsername,
                field(Field::Username, 240., false).into_any_element(),
            ))
            .child(line(
                Key::SettingsProxyPassword,
                self.password(locale, t, cx),
            ))
    }

    /// The Password line's state and its one action.
    fn password(&self, locale: Locale, t: &Tokens, cx: &mut Context<Self>) -> AnyElement {
        let ws = self.ws.read(cx);
        let stored = ws.network.entry.as_ref().filter(|e| e.has_password);
        let words = |words: String| {
            type_scale::SMALL
                .el()
                .min_w_0()
                .text_color(t.text_secondary)
                .child(words)
                .into_any_element()
        };
        let set = cx.listener(|s, _, _, cx| s.set_password(cx));
        let run = |command| {
            cx.listener(move |_, _: &gpui::ClickEvent, _, cx: &mut Context<Self>| {
                cx.emit(PageEvent::Run(command))
            })
        };
        let button = |key: Key| {
            ui::button(
                "proxy-password",
                text(locale, key),
                Variant::Ghost,
                false,
                t,
            )
        };
        let (state, action) = if ws.vault.info.is_none() {
            (
                Some(words(text(locale, Key::SettingsProxyNeedsVault))),
                button(Key::CmdVaultCreate).on_click(run(Command::VaultCreate)),
            )
        } else if let Some(entry) = stored {
            if ws.vault.lock.is_unlocked() {
                let id = entry.id;
                let link = ui::focusable(div().id("proxy-entry"), t, false)
                    .cursor_pointer()
                    .text_color(t.accent)
                    .hover(|s| s.underline())
                    .on_click(cx.listener(move |_, _, _, cx| {
                        cx.emit(PageEvent::Open(crate::route::Route::VaultEntry(id)))
                    }))
                    .child(format!("{id} {}", entry.title));
                let sentence = tr(
                    locale,
                    Key::SettingsProxyInVault,
                    &[("entry", Arg::Text(LINK))],
                );
                (
                    Some(
                        type_scale::SMALL
                            .el()
                            .min_w_0()
                            .text_color(t.text_secondary)
                            .child(sentence_with_link(&sentence, link.into_any_element()))
                            .into_any_element(),
                    ),
                    button(Key::SettingsProxyChangePassword).on_click(set),
                )
            } else {
                (
                    Some(words(text(locale, Key::SettingsProxyVaultLocked))),
                    button(Key::CmdVaultUnlock).on_click(run(Command::VaultUnlock)),
                )
            }
        } else {
            // Its entry names the proxy: no address, nothing to keep yet.
            let no_address = self.seen.proxy().is_none();
            let button = ui::button(
                "proxy-password",
                text(locale, Key::SettingsProxySetPassword),
                Variant::Ghost,
                no_address,
                t,
            );
            (None, button.when(!no_address, |b| b.on_click(set)))
        };
        div()
            .flex()
            .flex_row()
            .flex_wrap()
            .justify_end()
            .items_center()
            .gap(px(8.))
            .min_w_0()
            // On the label's line, whether or not the button wraps below.
            .children(state.map(|s| {
                div()
                    .min_w_0()
                    .min_h(px(28.))
                    .flex()
                    .items_center()
                    .child(s)
            }))
            .child(action.flex_shrink_0())
            .into_any_element()
    }

    fn check_line(&self, target: Target, check: &Check, locale: Locale, t: &Tokens) -> Div {
        let name = match target {
            Target::Updates => Key::NetTargetUpdates,
            Target::Models => Key::NetTargetModels,
            Target::Claude => Key::NetTargetClaude,
        };
        let (glyph, result) = match check {
            Check::Running(since) => (
                None,
                (since.elapsed() >= SAY_CHECKING)
                    .then(|| (text(locale, Key::CommonChecking), t.text_tertiary)),
            ),
            Check::Done(Ok(())) => (
                Some(icon(Icon::Check, 14., t.success)),
                Some((text(locale, Key::NetOk), t.text_secondary)),
            ),
            Check::Done(Err(e)) => (
                Some(icon(Icon::TriangleAlert, 14., t.warning)),
                Some((failure(locale, e, true), t.text_secondary)),
            ),
        };
        type_scale::SMALL
            .el()
            .flex()
            .flex_row()
            .items_start()
            .gap(px(8.))
            .child(
                div()
                    .flex_shrink_0()
                    .w(px(14.))
                    .h(px(type_scale::SMALL.line()))
                    .flex()
                    .items_center()
                    .children(glyph),
            )
            // The answer goes under the place in a narrow region.
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .flex()
                    .flex_row()
                    .flex_wrap()
                    .gap_x(px(8.))
                    .child(
                        div()
                            .w(px(96.))
                            .flex_shrink_0()
                            .text_color(t.text_primary)
                            .child(text(locale, name)),
                    )
                    .child(
                        type_scale::CODE_SMALL
                            .el()
                            .w(px(136.))
                            .flex_shrink_0()
                            .text_color(t.text_tertiary)
                            .child(target.host()),
                    )
                    .children(result.map(|(words, color)| {
                        div()
                            .flex_grow(1.)
                            .flex_basis(px(200.))
                            .min_w_0()
                            .text_color(color)
                            .child(words)
                    })),
            )
    }

    fn outside(
        &self,
        locale: Locale,
        t: &Tokens,
        window: &Window,
        cx: &mut Context<Self>,
    ) -> Option<Div> {
        if self.outside.is_empty() {
            return None;
        }
        let lines = self.outside.iter().enumerate().map(|(i, line)| {
            let copy = if self.copied == Some(i) {
                type_scale::SMALL
                    .el()
                    .h(px(24.))
                    .flex()
                    .items_center()
                    .text_color(t.text_secondary)
                    .child(text(locale, Key::CommonCopied))
                    .into_any_element()
            } else {
                ui::ghost_icon_button(
                    format!("network-copy-{i}"),
                    Icon::Copy,
                    24.,
                    false,
                    false,
                    window.is_window_active(),
                    t,
                )
                .tooltip(ui::tip(text(locale, Key::MdCopy)))
                .on_click(cx.listener(move |s, _, _, cx| s.copy(i, cx)))
                .into_any_element()
            };
            div()
                .flex()
                .flex_row()
                .items_start()
                .gap(px(8.))
                .child(
                    type_scale::CODE_SMALL
                        .el()
                        .flex_1()
                        .min_w_0()
                        .py(px(4.))
                        .text_color(t.text_primary)
                        .child(line.clone()),
                )
                .child(div().flex_shrink_0().child(copy))
        });
        Some(
            div()
                .child(setting_row(
                    text(locale, Key::SettingsNetworkOutside),
                    text(locale, Key::SettingsNetworkOutsideHint),
                    div(),
                    t,
                ))
                .child(div().flex().flex_col().gap(px(4.)).children(lines)),
        )
    }
}

impl Render for NetworkSettings {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let fresh = std::mem::take(&mut self.fresh);
        self.fill(&fresh, false, window, cx);
        let t = cx.global::<Tokens>().clone();
        let locale = settings::locale(cx);
        let mode = self.seen.mode;
        let ws = self.ws.clone();
        let segments = ProxyMode::ALL
            .into_iter()
            .zip(["proxy-system", "proxy-none", "proxy-manual"])
            .map(|(mode, id)| (mode, id, text(locale, mode_key(mode))))
            .collect();
        let control = choice_control(
            "proxy-control",
            &self.mode_focus,
            segments,
            mode,
            move |mode, cx| change(&ws, move |s| s.mode = mode, cx),
            &t,
        );
        let now = self
            .route
            .as_ref()
            .map(|route| applies(locale, &self.seen, route))
            .unwrap_or_default();
        let testing = self.testing();
        let test = ui::button(
            "network-test",
            text(locale, Key::SettingsNetworkTest),
            Variant::Secondary,
            testing,
            &t,
        )
        .when(!testing, |b| {
            b.on_click(cx.listener(|s, _, _, cx| s.test(cx)))
        });
        let lines: Vec<Div> = self
            .checks
            .iter()
            .map(|(target, check)| self.check_line(*target, check, locale, &t))
            .collect();
        let manual = (mode == ProxyMode::Manual).then(|| self.manual(locale, &t, cx));
        let outside = self.outside(locale, &t, window, cx);
        div()
            .child(setting_row(
                text(locale, Key::SettingsProxy),
                now,
                control,
                &t,
            ))
            .children(manual)
            .child(setting_row(
                text(locale, Key::SettingsNetworkTestLabel),
                text(locale, Key::SettingsNetworkTestHint),
                test,
                &t,
            ))
            .when(!lines.is_empty(), |this| {
                this.child(
                    div()
                        .relative()
                        .flex()
                        .flex_col()
                        .gap(px(4.))
                        .pb(px(8.))
                        .children(lines)
                        .child(self.show_checks()),
                )
            })
            .children(outside)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn route(proxy: Option<&str>, source: Source) -> Route {
        Route {
            proxy: proxy.and_then(Proxy::parse),
            source,
            no_proxy: Vec::new(),
        }
    }

    /// "Set password..." waits for the unlock it asks and the steps that
    /// follow it: the entry opens once, or not at all when the unlock is
    /// given up or the page left.
    #[gpui::test]
    fn setting_the_password_waits_for_its_unlock(cx: &mut gpui::TestAppContext) {
        use acta_core::vault::{MasterPassword, UnlockedVault};
        let (db, _dir) = crate::page_state::test_support::temp_db();
        let password = MasterPassword::new("alexandre-test-password".into());
        {
            let mut store = db.lock();
            UnlockedVault::create(&mut store, &password).unwrap();
            ProxySettings::change(&mut store, |s| {
                s.mode = ProxyMode::Manual;
                s.address = Some("proxy.example.com:8080".into());
            })
            .unwrap();
        }
        let drawn = ui::fitted::test_support::draw(cx, (1180., 840.), |window, cx| {
            let ws = cx.new(|cx| Workspace::new(db.clone(), cx));
            ws.update(cx, |ws, cx| ws.reload(cx));
            NetworkSettings::new(ws, window, cx)
        });
        let (page, cx) = (drawn.page.clone(), drawn.cx);
        let opened = Rc::new(Cell::new(0));
        let count = opened.clone();
        cx.update(|_, cx| {
            cx.subscribe(&page, move |_, event: &PageEvent, _| {
                if matches!(event, PageEvent::Open(crate::route::Route::VaultEntry(_))) {
                    count.set(count.get() + 1);
                }
            })
            .detach();
        });
        let ask = |cx: &mut gpui::VisualTestContext| {
            page.update(cx, |page, cx| {
                page.set_password(cx);
                assert!(page.unlocking.is_some());
            })
        };
        let over = |done: bool, cx: &mut gpui::VisualTestContext| {
            page.update(cx, |page, cx| {
                page.ws.update(cx, |ws, cx| {
                    ws.vault.unlock_over += 1;
                    ws.vault.unlock_done = done;
                    cx.notify();
                })
            });
            cx.run_until_parked();
        };
        let waits = |cx: &mut gpui::VisualTestContext| {
            page.read_with(cx, |page, _| page.unlocking.is_some())
        };
        // Given up.
        ask(cx);
        over(false, cx);
        assert!(!waits(cx) && opened.get() == 0);
        // The page left, then unlocked.
        ask(cx);
        page.update(cx, |page, _| page.stop_waiting());
        let unlock = |cx: &mut gpui::VisualTestContext| {
            let key = UnlockedVault::unlock(&db.lock(), &password).unwrap();
            page.update(cx, |page, cx| {
                page.ws.update(cx, |ws, cx| ws.vault_unlocked(key, cx))
            });
            cx.run_until_parked();
        };
        unlock(cx);
        over(true, cx);
        assert_eq!(opened.get(), 0);
        page.update(cx, |page, cx| {
            page.ws.update(cx, |ws, cx| ws.lock_vault(cx));
        });
        // Unlocked, then its steps over.
        ask(cx);
        unlock(cx);
        assert!(waits(cx) && opened.get() == 0);
        over(true, cx);
        over(true, cx);
        assert!(!waits(cx) && opened.get() == 1);
    }

    #[test]
    fn the_description_says_what_applies() {
        let en = Locale::En;
        let mut s = ProxySettings::default();
        let at = Some("http://alexandre:s3cret@proxy.example.com:8080");
        assert_eq!(
            applies(en, &s, &route(None, Source::System)),
            "Acta connects directly."
        );
        assert_eq!(
            applies(en, &s, &route(at, Source::Pac)),
            "Acta goes through proxy.example.com:8080, from a PAC file."
        );
        assert_eq!(
            applies(en, &s, &route(at, Source::Env("HTTPS_PROXY"))),
            "Acta goes through proxy.example.com:8080, from HTTPS_PROXY."
        );
        s.mode = ProxyMode::Manual;
        assert_eq!(
            applies(en, &s, &route(None, Source::Here)),
            "No address yet: Acta connects directly."
        );
    }

    #[test]
    fn a_field_takes_what_is_an_address_and_keeps_the_rest() {
        let s = ProxySettings::default();
        let address = |typed| with_typed(&s, Field::Address, typed).map(|s| s.address);
        assert_eq!(
            address(" http://proxy.example.com:8080 "),
            Some(Some("proxy.example.com:8080".into()))
        );
        assert_eq!(address("proxy.example.com"), None);
        assert_eq!(address("alexandre:s3cret@proxy.example.com:80"), None);
        assert_eq!(address(""), Some(None), "emptied");
        let s = with_typed(&s, Field::Bypass, "localhost, *.example.com").unwrap();
        assert_eq!(shown(&s, Field::Bypass), "localhost, *.example.com");
        let s = with_typed(&s, Field::Username, " alexandre ").unwrap();
        assert_eq!(shown(&s, Field::Username), "alexandre");
    }

    #[test]
    fn only_a_field_stored_anew_is_filled_again() {
        let before = ProxySettings::default();
        let mut now = before.clone();
        now.username = Some("alexandre".into());
        now.mode = ProxyMode::Manual;
        // An address typed wrong meanwhile keeps its text and its error.
        assert_eq!(changed_fields(&before, &now), [Field::Username]);
    }

    #[test]
    fn a_failure_is_one_sentence() {
        let en = Locale::En;
        assert_eq!(
            failure(
                en,
                &NetError::Certificate("Example Corp Root CA".into()),
                true
            ),
            "The certificate is not trusted (issued by Example Corp Root CA)."
        );
        assert_eq!(
            failure(en, &NetError::Timeout(10), true),
            "No answer after 10 s."
        );
        let elsewhere = failure(en, &NetError::WindowsSignIn, false);
        assert!(elsewhere.contains(LINK) && !elsewhere.contains("above"));
        assert!(!failure(en, &NetError::WindowsSignIn, true).contains(LINK));
    }

    #[test]
    fn other_terminals_get_the_two_lines_only() {
        let env = [
            ("HTTPS_PROXY", "http://p:1"),
            ("HTTP_PROXY", "http://p:1"),
            ("NO_PROXY", "localhost"),
            ("NODE_EXTRA_CA_CERTS", "/c.pem"),
        ]
        .map(|(k, v)| (k.to_owned(), v.to_owned()));
        assert_eq!(
            outside_lines(env.into()),
            ["HTTPS_PROXY=http://p:1", "NODE_EXTRA_CA_CERTS=/c.pem"]
        );
    }
}
