//! Claude Code's vault requests on the workbench (components-vault.md 5,
//! Approval bar): the bar docked under the session's page, its answers,
//! and the ways to it (the status item, the palette). The bar never takes
//! focus by itself and nothing here allows a request the person cannot see.

use std::time::Instant;

use gpui::{
    AnyElement, Context, FocusHandle, InteractiveElement as _, IntoElement as _,
    ParentElement as _, StatefulInteractiveElement as _, Styled as _, Window, div,
    prelude::FluentBuilder as _,
};

use super::{Bench, Shell};
use crate::commands::{RequestCommand, RequestState};
use crate::i18n::{Arg, Key, Locale, text, tr};
use crate::icons::{Icon, icon};
use crate::layout::Tab;
use crate::route::Route;
use crate::settings;
use crate::theme::Tokens;
use crate::type_scale;
use crate::ui::{self, Variant};
use crate::vault_bar::{self as words, GUARD, Who};
use crate::vault_broker::{Answer, Ask};
use crate::zoom::{self, px};

/// Under this group width the buttons take a second row.
const NARROW: f32 = 560.;
/// A bar takes at most this share of its group's height.
const MAX_SHARE: f32 = 0.4;
/// A button's height, which the other forms keep room for.
const BUTTON: f32 = 28.;

/// The focus of the bar of each page group: the bar itself, and its safe
/// button (Deny, or Dismiss once it timed out).
pub(super) struct BarFocus {
    bar: [FocusHandle; 3],
    safe: [FocusHandle; 3],
}

impl BarFocus {
    pub(super) fn new(cx: &mut gpui::App) -> Self {
        BarFocus {
            bar: std::array::from_fn(|_| cx.focus_handle()),
            safe: std::array::from_fn(|_| cx.focus_handle()),
        }
    }
}

/// The bar under a page group's page: its height once measured, before
/// which it is drawn out of sight and takes no room.
pub(super) struct Docked {
    pub el: AnyElement,
    pub height: f32,
}

/// The three forms of a request, which share one height.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Form {
    Waiting,
    Locked,
    TimedOut,
}

/// The request a page shows: the oldest, and how many more wait there.
fn first_on(asks: Vec<Ask>, route: Route) -> Option<(Ask, usize)> {
    let mut here = asks.into_iter().filter(|a| words::page_of(a) == route);
    let first = here.next()?;
    let more = here.filter(|a| !a.timed_out).count();
    Some((first, more))
}

fn who(bench: &Bench, ask: &Ask, locale: Locale, cx: &gpui::App) -> Who {
    let several = ask.owner.is_some_and(|owner| {
        crate::sessions::live(cx)
            .iter()
            .filter(|s| crate::sessions::place(s) == owner)
            .count()
            > 1
    });
    let project = ask
        .owner
        .and_then(|o| crate::sessions_view::title_of(bench.ws.read(cx), o));
    Who {
        session: words::session_name(locale, ask.instance, several),
        record: words::record_name(locale, ask.owner, project.as_deref()),
    }
}

impl Shell {
    /// The approval bar of the page `route` shown by page group `group`.
    pub(super) fn vault_bar(
        &mut self,
        group: usize,
        route: Option<Route>,
        (width, height): (f32, f32),
        t: &Tokens,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Option<Docked> {
        let locale = settings::locale(cx);
        let bench = self.bench()?;
        let ws = bench.ws.clone();
        let (broker, unlocked) = {
            let ws = ws.read(cx);
            (ws.vault_broker.clone(), ws.vault.lock.is_unlocked())
        };
        let found = route.and_then(|route| first_on(broker.asks(), route));
        let form = |ask: &Ask| match (ask.timed_out, unlocked) {
            (true, _) => Form::TimedOut,
            (false, true) => Form::Waiting,
            (false, false) => Form::Locked,
        };
        let now = Instant::now();
        let shows = found
            .as_ref()
            .map(|(ask, _)| (ask.id, form(ask) == Form::Waiting));
        let was = ws.read(cx).vault_bar.shown(group);
        let changed = ws.update(cx, |ws, _| ws.vault_bar.draw(group, shows, now));
        let focus = bench.vault_focus.bar[group.min(2)].clone();
        let safe = bench.vault_focus.safe[group.min(2)].clone();
        if changed {
            if shows.is_some() {
                // The Allow buttons turn on when the guard ends.
                cx.spawn(async move |shell, cx| {
                    cx.background_executor().timer(GUARD).await;
                    let _ = shell.update(cx, |_, cx| cx.notify());
                })
                .detach();
            }
            // The buttons under the keyboard went: it goes to the safe
            // button of what is there now, or back to the page.
            if was.is_some() && focus.contains_focused(window, cx) {
                let (stays, safe) = (shows.is_some(), safe.clone());
                cx.on_next_frame(window, move |shell, window, cx| {
                    if stays {
                        window.focus(&safe, cx);
                    } else {
                        shell.focus_page(window, cx);
                    }
                });
            }
        }
        let (ask, more) = found?;
        let id = ask.id;
        let form = form(&ask);
        let bench = self.bench()?;
        let who = who(bench, &ask, locale, cx);
        let ready = ws.read(cx).vault_bar.ready(group, id, now);
        let narrow = width < NARROW;

        let mut forms: Vec<AnyElement> = Vec::new();
        for f in [form, Form::Waiting, Form::Locked, Form::TimedOut] {
            // The one shown first, then the others, for their height only.
            let live = forms.is_empty();
            if !live && f == form {
                continue;
            }
            let buttons = if live {
                self.bar_buttons(group, &ask, form, ready, &safe, t, locale, cx)
            } else {
                room(f, &ask, locale)
            };
            forms.push(
                bar_form(f, &who, &ask, more, narrow, buttons, t, locale)
                    .when(!live, |el| el.invisible())
                    .into_any_element(),
            );
        }
        let known = ws.read(cx).vault_bar.height(id);
        let measured = ws.downgrade();
        let el = div()
            .id(("vault-bar", group))
            .track_focus(&focus)
            .occlude()
            .relative()
            .flex_none()
            .w_full()
            .max_h(px(height * MAX_SHARE))
            .overflow_hidden()
            .flex()
            .flex_row()
            .items_start()
            .bg(t.bg_raised)
            .border_t(px(1.))
            .border_color(t.border_subtle)
            .children(forms)
            .child(ui::measure(move |bounds, window| {
                let h = zoom::eff(bounds.size.height);
                let measured = measured.clone();
                window.on_next_frame(move |_, cx| {
                    let _ = measured.update(cx, |ws, cx| {
                        if ws.vault_bar.measured(id, h) {
                            cx.notify();
                        }
                    });
                });
            }))
            // Until its height is known the page keeps all of its own.
            .when(known.is_none(), |el| {
                el.absolute().bottom_0().left_0().invisible()
            })
            .into_any_element();
        Some(Docked {
            el,
            height: known.unwrap_or(0.),
        })
    }

    #[allow(clippy::too_many_arguments)]
    fn bar_buttons(
        &self,
        group: usize,
        ask: &Ask,
        form: Form,
        ready: bool,
        safe: &FocusHandle,
        t: &Tokens,
        locale: Locale,
        cx: &mut Context<Self>,
    ) -> Vec<AnyElement> {
        let id = ask.id;
        let deny = |cx: &mut Context<Self>| {
            ui::button(
                "vault-bar-deny",
                text(locale, Key::VaultDeny),
                Variant::Ghost,
                false,
                t,
            )
            .track_focus(safe)
            .on_click(cx.listener(move |shell, _, _, cx| {
                shell.answer_request(group, id, Answer::Deny, cx);
            }))
            .into_any_element()
        };
        match form {
            Form::Waiting => {
                let mut out = Vec::new();
                for (el, key, variant, answer) in [
                    (
                        "vault-bar-allow",
                        Key::VaultAllow,
                        Variant::Primary,
                        Answer::Allow,
                    ),
                    (
                        "vault-bar-allow-session",
                        Key::VaultAllowSession,
                        Variant::Secondary,
                        Answer::AllowSession,
                    ),
                ] {
                    if answer == Answer::AllowSession && !ask.session_ok {
                        continue;
                    }
                    out.push(
                        ui::button(el, text(locale, key), variant, !ready, t)
                            .on_click(cx.listener(move |shell, _, _, cx| {
                                shell.answer_request(group, id, answer, cx);
                            }))
                            .into_any_element(),
                    );
                }
                out.push(deny(cx));
                out
            }
            Form::Locked => vec![
                ui::button(
                    "vault-bar-unlock",
                    text(locale, Key::VaultUnlockEllipsis),
                    Variant::Primary,
                    false,
                    t,
                )
                .on_click(cx.listener(move |shell, _, window, cx| {
                    shell.unlock_for_request(id, window, cx);
                }))
                .into_any_element(),
                deny(cx),
            ],
            Form::TimedOut => vec![
                ui::button(
                    "vault-bar-dismiss",
                    text(locale, Key::CommonDismiss),
                    Variant::Ghost,
                    false,
                    t,
                )
                .track_focus(safe)
                .on_click(cx.listener(move |shell, _, _, cx| {
                    if let Some(bench) = shell.bench() {
                        bench.ws.read(cx).vault_broker.dismiss(id);
                        cx.notify();
                    }
                }))
                .into_any_element(),
            ],
        }
    }

    /// The person's answer to the request `group` shows. An allow counts
    /// only once the bar has shown that very request for [`GUARD`].
    fn answer_request(&mut self, group: usize, id: u64, answer: Answer, cx: &mut Context<Self>) {
        let Some(bench) = self.bench() else { return };
        let ws = bench.ws.read(cx);
        if answer != Answer::Deny && !ws.vault_bar.ready(group, id, Instant::now()) {
            return;
        }
        ws.vault_broker.answer(id, answer);
        cx.notify();
    }

    /// "Unlock..." of the bar: the vault's own unlock, saying what waits.
    fn unlock_for_request(&mut self, id: u64, window: &mut Window, cx: &mut Context<Self>) {
        let locale = settings::locale(cx);
        let Some(bench) = self.bench() else { return };
        let ws = bench.ws.clone();
        let ask = ws
            .read(cx)
            .vault_broker
            .asks()
            .into_iter()
            .find(|a| a.id == id);
        let Some(ask) = ask else { return };
        let sentence = words::unlock_sentence(locale, &who(bench, &ask, locale, cx), &ask);
        ws.update(cx, |ws, _| ws.vault.for_request = Some(sentence));
        self.vault_unlock(window, cx);
    }

    /// The oldest request that waits.
    fn oldest_request(&self, cx: &gpui::App) -> Option<Ask> {
        let super::Content::Workbench(bench) = &self.content else {
            return None;
        };
        let asks = bench.ws.read(cx).vault_broker.asks();
        asks.into_iter().find(|a| !a.timed_out)
    }

    /// The bar of the focused page group, if it can be seen: its group,
    /// and the request it shows. Not under a dialog; the palette is where
    /// its commands are.
    fn visible_request(&self, cx: &gpui::App) -> Option<(usize, Ask)> {
        let super::Content::Workbench(bench) = &self.content else {
            return None;
        };
        if !matches!(bench.overlay, None | Some(super::Overlay::Palette(_))) {
            return None;
        }
        let group = bench.layout.focused.min(2);
        let ws = bench.ws.read(cx);
        let id = ws.vault_bar.shown(group)?;
        let ask = ws.vault_broker.asks().into_iter().find(|a| a.id == id)?;
        (!ask.timed_out).then_some((group, ask))
    }

    /// What the palette can do with the requests; `None` with none.
    pub(super) fn request_state(&self, cx: &gpui::App) -> Option<RequestState> {
        self.oldest_request(cx)?;
        let super::Content::Workbench(bench) = &self.content else {
            return None;
        };
        let unlocked = bench.ws.read(cx).vault.lock.is_unlocked();
        let seen = self.visible_request(cx).filter(|_| unlocked);
        Some(RequestState {
            allow: seen.is_some(),
            session: seen.is_some_and(|(_, ask)| ask.session_ok),
        })
    }

    pub(super) fn run_request(
        &mut self,
        command: RequestCommand,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        match command {
            RequestCommand::Show => self.show_request(window, cx),
            RequestCommand::Deny => {
                let seen = self.visible_request(cx).map(|(_, ask)| ask);
                if let Some(ask) = seen.or_else(|| self.oldest_request(cx)) {
                    self.answer_request(0, ask.id, Answer::Deny, cx);
                }
            }
            RequestCommand::Allow | RequestCommand::AllowSession => {
                if let Some((group, ask)) = self.visible_request(cx) {
                    let answer = if command == RequestCommand::Allow {
                        Answer::Allow
                    } else {
                        Answer::AllowSession
                    };
                    self.answer_request(group, ask.id, answer, cx);
                }
            }
        }
    }

    /// Opens the page of the oldest request and gives its bar's Deny the
    /// keyboard.
    pub(super) fn show_request(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(ask) = self.oldest_request(cx) else {
            return;
        };
        self.navigate(words::page_of(&ask), true, window, cx);
        self.focus_request(window, cx);
    }

    /// The safe button of the focused group's bar, once it is drawn: a bar
    /// just opened is measured in one frame and shown in the next.
    pub(super) fn focus_request(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        cx.on_next_frame(window, |_, window, cx| {
            cx.on_next_frame(window, |shell, window, cx| {
                let shown = shell.visible_request(cx).is_some();
                let Some(bench) = shell.bench() else { return };
                if shown {
                    let group = bench.layout.focused.min(2);
                    let safe = bench.vault_focus.safe[group].clone();
                    window.focus(&safe, cx);
                    cx.notify();
                }
            });
            cx.notify();
        });
        cx.notify();
    }

    /// `F6` stops on the bar after its page: whether it did.
    pub(super) fn step_to_request(
        &mut self,
        group: usize,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> bool {
        let Some(bench) = self.bench() else {
            return false;
        };
        let at = group.min(2);
        if bench.ws.read(cx).vault_bar.shown(at).is_none()
            || bench.vault_focus.bar[at].contains_focused(window, cx)
        {
            return false;
        }
        let safe = bench.vault_focus.safe[at].clone();
        window.focus(&safe, cx);
        cx.notify();
        true
    }

    /// Whether a request waits on the page of a background tab.
    pub(super) fn tab_asks(&self, tab: Tab, cx: &gpui::App) -> bool {
        let Tab::Page(id) = tab else { return false };
        let super::Content::Workbench(bench) = &self.content else {
            return false;
        };
        let Some(route) = self.route_of(id) else {
            return false;
        };
        let asks = bench.ws.read(cx).vault_broker.asks();
        asks.iter()
            .any(|a| !a.timed_out && words::page_of(a) == route)
    }

    /// A page closed takes its timed-out requests with it.
    pub(super) fn request_page_closed(&mut self, route: Option<Route>, cx: &mut Context<Self>) {
        let Some(bench) = self.bench() else { return };
        let broker = bench.ws.read(cx).vault_broker.clone();
        for ask in broker.asks() {
            if ask.timed_out && Some(words::page_of(&ask)) == route {
                broker.dismiss(ask.id);
            }
        }
    }

    /// The status item while a request waits: it wins over the lock state.
    pub(super) fn request_status_item(
        &mut self,
        t: &Tokens,
        locale: Locale,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        let oldest = self.oldest_request(cx)?;
        let bench = self.bench()?;
        let asks = bench.ws.read(cx).vault_broker.asks();
        let waiting = asks.iter().filter(|a| !a.timed_out).count();
        let tip = words::message(locale, &who(bench, &oldest, locale, cx), &oldest);
        let label = if waiting == 1 {
            text(locale, Key::VaultStatusAsking)
        } else {
            tr(
                locale,
                Key::VaultStatusRequests,
                &[("n", Arg::Count(waiting as u64))],
            )
        };
        Some(
            ui::bar_item("status-vault", t)
                .child(icon(Icon::KeyRound, 14., t.warning))
                .child(
                    type_scale::SMALL
                        .el()
                        .text_color(t.text_secondary)
                        .child(label),
                )
                .tooltip(ui::tip(tip))
                .on_click(cx.listener(|shell, _, window, cx| shell.show_request(window, cx)))
                .into_any_element(),
        )
    }
}

/// The room a form's buttons take, for the height of the forms not shown.
fn room(form: Form, ask: &Ask, locale: Locale) -> Vec<AnyElement> {
    let mut keys = match form {
        Form::Waiting => vec![Key::VaultAllow, Key::VaultAllowSession, Key::VaultDeny],
        Form::Locked => vec![Key::VaultUnlockEllipsis, Key::VaultDeny],
        Form::TimedOut => vec![Key::CommonDismiss],
    };
    keys.retain(|k| *k != Key::VaultAllowSession || ask.session_ok);
    keys.into_iter()
        .map(|key| {
            type_scale::UI
                .el()
                .h(px(BUTTON))
                .px(px(12.))
                .whitespace_nowrap()
                .child(text(locale, key))
                .into_any_element()
        })
        .collect()
}

/// One form of the bar, across the whole width.
#[allow(clippy::too_many_arguments)]
fn bar_form(
    form: Form,
    who: &Who,
    ask: &Ask,
    more: usize,
    narrow: bool,
    buttons: Vec<AnyElement>,
    t: &Tokens,
    locale: Locale,
) -> gpui::Div {
    let glyph = if form == Form::TimedOut {
        icon(Icon::Clock, 16., t.text_tertiary)
    } else {
        icon(Icon::KeyRound, 16., t.warning)
    };
    let message = if form == Form::TimedOut {
        words::timed_out(locale, who, ask)
    } else {
        words::message(locale, who, ask)
    };
    let detail = match form {
        Form::Waiting => Some(words::detail(locale, ask)),
        Form::Locked => Some(text(locale, Key::VaultReqUnlockFirst)),
        Form::TimedOut => None,
    };
    let body = div()
        .flex_1()
        .min_w_0()
        .flex()
        .flex_col()
        .py(px((BUTTON - type_scale::UI.line) / 2.))
        .child(
            type_scale::UI
                .el()
                .text_color(t.text_primary)
                .child(message),
        )
        .children(detail.map(|detail| {
            type_scale::SMALL
                .el()
                .text_color(t.text_secondary)
                .child(detail)
        }));
    let count = |n: usize| tr(locale, Key::VaultReqMore, &[("n", Arg::Count(n as u64))]);
    let small = || {
        type_scale::SMALL
            .el()
            .text_color(t.text_tertiary)
            .whitespace_nowrap()
    };
    // As wide as its widest count, so a request that comes changes nothing.
    let slot = div()
        .id("vault-bar-more")
        .relative()
        .flex_none()
        .child(small().invisible().child(count(99)))
        .when(more > 0, |slot| {
            slot.child(
                small()
                    .absolute()
                    .top_0()
                    .right_0()
                    .child(count(more.min(99))),
            )
            .tooltip(ui::tip(text(locale, Key::VaultReqMoreTip)))
        });
    let left = (form != Form::TimedOut).then(|| {
        div()
            .id("vault-bar-left")
            .flex_none()
            .child(small().child(tr(
                locale,
                Key::VaultReqLeft,
                &[("m_ss", Arg::Text(&words::left(ask)))],
            )))
            .tooltip(ui::tip(text(locale, Key::VaultReqLeftTip)))
    });
    let tail = div()
        .flex()
        .flex_row()
        .flex_none()
        .items_center()
        .justify_end()
        .gap(px(8.))
        .h(px(BUTTON))
        .child(slot)
        .children(left)
        .children(buttons);
    let line = div()
        .flex()
        .flex_row()
        .items_start()
        .gap(px(12.))
        .child(
            div()
                .flex_none()
                .flex()
                .items_center()
                .h(px(BUTTON))
                .child(glyph),
        )
        .child(body);
    let base = div()
        .w_full()
        .flex_shrink_0()
        .min_h(px(44.))
        .py(px(8.))
        .px(px(16.));
    if narrow {
        base.flex().flex_col().gap(px(8.)).child(line).child(tail)
    } else {
        base.child(line.child(tail))
    }
}
