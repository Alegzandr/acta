//! An entry's Claude Code access and its activity (components-vault.md 5,
//! Claude Code access region, Activity region): what the person lets
//! Claude Code do with it, and what it asked for. Only the person changes
//! anything here.

use acta_core::model::{Author, Owner, PageReq, VaultEntryId};
use acta_core::store::Store;
use acta_core::vault::{
    self as v, VaultAccess, VaultAction, VaultActivity, VaultAsk, VaultEntry, VaultKind,
    VaultOutcome, VaultUse, site_label,
};
use gpui::prelude::FluentBuilder as _;
use gpui::{
    AnyElement, Context, InteractiveElement as _, IntoElement as _, ParentElement as _,
    SharedString, StatefulInteractiveElement as _, Styled as _, Task, div,
};

use super::{Scope, Target, VaultPage};
use crate::contacts_model::level_name;
use crate::i18n::{Arg, Key, Locale, text, tr};
use crate::icons::{Icon, icon};
use crate::record_page::PageEvent;
use crate::route::Route;
use crate::theme::Tokens;
use crate::type_scale;
use crate::ui::{self, Variant};
use crate::vault_bar;
use crate::zoom::px;

/// Rows of the activity shown at first, and added by each "Show all".
const FIRST: usize = 10;
const MORE: usize = 50;
/// The names said under Allowed uses, at most; then "+4".
const NAMES: usize = 8;

/// The entry page's activity, as loaded.
pub(super) struct Activity {
    rows: Vec<Line>,
    total: usize,
    /// How many rows are wanted.
    wanted: usize,
    _load: Task<()>,
}

/// A line, and the page of the session it names, while it exists.
struct Line {
    asked: VaultActivity,
    page: Option<(Owner, String)>,
}

impl Default for Activity {
    fn default() -> Self {
        Activity {
            rows: Vec::new(),
            total: 0,
            wanted: FIRST,
            _load: Task::ready(()),
        }
    }
}

/// The newest `wanted` lines, and how many there are.
fn read_activity(
    store: &Store,
    id: VaultEntryId,
    wanted: usize,
) -> acta_core::Result<(Vec<Line>, usize)> {
    let mut rows: Vec<Line> = Vec::new();
    loop {
        let page = store.vault_activity(
            id,
            PageReq {
                offset: rows.len() as i64,
                limit: (wanted - rows.len()) as i64,
            },
        )?;
        let more = !page.items.is_empty();
        for asked in page.items {
            let page = match &asked.page {
                Some(uuid) => store.page_by_uuid(uuid)?,
                None => None,
            };
            rows.push(Line { asked, page });
        }
        if !more || rows.len() >= wanted || rows.len() as i64 >= page.total {
            return Ok((rows, page.total.max(0) as usize));
        }
    }
}

/// The uses of a kind that this build offers here.
fn offered(kind: VaultKind) -> Vec<VaultUse> {
    kind.uses()
        .iter()
        .copied()
        .filter(|what| match what {
            // Acta's browser, Windows only (ADR 0010).
            VaultUse::SignIn => cfg!(any(windows, debug_assertions)),
            VaultUse::Http | VaultUse::Run => false,
        })
        .collect()
}

/// What the entry misses for a use, as the disabled checkbox says it.
fn misses(e: &VaultEntry, what: VaultUse) -> Option<Key> {
    let secret = !e.secrets.is_empty();
    let hosts = match &e.access.http_hosts {
        Some(hosts) => !hosts.is_empty(),
        None => e.sites.iter().any(|s| s.starts_with("https://")),
    };
    match what {
        VaultUse::SignIn => (e.sites.is_empty() || !e.has(&v::SecretField::Password))
            .then_some(Key::VaultUseSigninNeeds),
        VaultUse::Http if e.kind == VaultKind::Certificate => {
            let key = e.has(&v::SecretField::PrivateKey)
                || e.file_type().is_some_and(|t| {
                    matches!(t, v::file::FileType::PemPair | v::file::FileType::Pkcs12)
                });
            (!hosts || !key).then_some(Key::VaultUseHttpCertNeeds)
        }
        VaultUse::Http => (!hosts || !secret).then_some(Key::VaultUseHttpNeeds),
        VaultUse::Run => None,
    }
}

fn use_label(kind: VaultKind, what: VaultUse) -> Key {
    match what {
        VaultUse::SignIn => Key::VaultUseSignin,
        VaultUse::Http if kind == VaultKind::Certificate => Key::VaultUseHttpCert,
        VaultUse::Http => Key::VaultUseHttp,
        VaultUse::Run => Key::VaultUseRun,
    }
}

/// "sign in", in a list of uses.
fn short_use(locale: Locale, what: VaultUse) -> String {
    text(
        locale,
        match what {
            VaultUse::SignIn => Key::VaultUseShortSignin,
            VaultUse::Http => Key::VaultUseShortHttp,
            VaultUse::Run => Key::VaultUseShortRun,
        },
    )
}

/// What a kind's "Run a command" says under it.
fn run_hint(kind: VaultKind) -> Key {
    match kind {
        VaultKind::Server => Key::VaultKindHintServer,
        VaultKind::Database => Key::VaultKindHintDatabase,
        VaultKind::EnvVars => Key::VaultKindHintEnv,
        _ => Key::VaultUseRunHint,
    }
}

fn set_use(access: &mut VaultAccess, what: VaultUse, on: bool) {
    match what {
        VaultUse::SignIn => access.sign_in = on,
        VaultUse::Http => access.http = on,
        VaultUse::Run => access.run = on,
    }
}

/// The table's Claude Code cell: On, with what is allowed in its tooltip,
/// Off, or From a backup.
pub(super) fn access_cell(
    e: &VaultEntry,
    meta: gpui::Hsla,
    locale: Locale,
    t: &Tokens,
) -> gpui::Stateful<gpui::Div> {
    let cell = type_scale::SMALL
        .el()
        .id(SharedString::from(format!("vault-access-{}", e.id.0)))
        .flex()
        .flex_row()
        .items_center()
        .gap(px(4.))
        .whitespace_nowrap();
    if e.from_backup() {
        return cell
            .text_color(meta)
            .child(icon(Icon::Lock, 14., t.text_tertiary))
            .child(
                div()
                    .min_w_0()
                    .truncate()
                    .child(text(locale, Key::VaultAccessForeign)),
            )
            .tooltip(ui::tip(text(locale, Key::VaultAccessForeign)));
    }
    if !e.shared_with_claude_code() {
        return cell
            .text_color(meta)
            .child(text(locale, Key::VaultAccessOff));
    }
    let uses = e
        .kind
        .uses()
        .iter()
        .filter(|what| e.allows(**what))
        .map(|what| short_use(locale, *what))
        .collect::<Vec<_>>();
    cell.text_color(t.text_secondary)
        .child(text(locale, Key::VaultAccessOn))
        .when(!uses.is_empty(), |cell| {
            cell.tooltip(ui::tip(tr(
                locale,
                Key::VaultAccessTip,
                &[("uses", Arg::Text(&uses.join(", ")))],
            )))
        })
}

pub(super) fn access_header(locale: Locale, t: &Tokens) -> AnyElement {
    div()
        .h(px(28.))
        .flex()
        .items_center()
        .child(ui::section_header(text(locale, Key::VaultSectionAccess), t))
        .into_any_element()
}

/// A description under a control: `type.small`, at most 420 wide.
fn hint(words: String, t: &Tokens) -> gpui::Div {
    type_scale::SMALL
        .el()
        .max_w(px(420.))
        .text_color(t.text_tertiary)
        .child(words)
}

/// A setting row: the label, its control at the right, what it does under.
fn setting(label: String, control: gpui::Div, words: Vec<String>, t: &Tokens) -> gpui::Div {
    div()
        .flex()
        .flex_col()
        .gap(px(4.))
        .child(
            div()
                .min_h(px(28.))
                .flex()
                .flex_row()
                .items_center()
                .justify_between()
                .gap(px(16.))
                .child(type_scale::UI.el().text_color(t.text_primary).child(label))
                .child(control),
        )
        .children(words.into_iter().map(|w| hint(w, t)))
}

/// What an activity line says it was, and its long form for the tooltip.
fn asked(a: &VaultActivity, locale: Locale) -> String {
    let target = a.target.as_deref().unwrap_or_default();
    match a.action {
        VaultAction::SignIn => tr(locale, Key::VaultActSignin, &[("site", Arg::Text(target))]),
        _ => target.to_owned(),
    }
}

fn outcome(o: VaultOutcome) -> (Key, Icon, fn(&Tokens) -> gpui::Hsla) {
    match o {
        VaultOutcome::Allowed => (Key::VaultOutAllowed, Icon::Check, |t| t.success),
        VaultOutcome::AllowedSession => (Key::VaultOutSession, Icon::Check, |t| t.success),
        VaultOutcome::AllowedEarlier => (Key::VaultOutBySession, Icon::Check, |t| t.success),
        VaultOutcome::Denied => (Key::VaultOutDenied, Icon::X, |t| t.text_secondary),
        VaultOutcome::TimedOut => (Key::VaultOutTimedOut, Icon::Clock, |t| t.text_tertiary),
        VaultOutcome::Cancelled => (Key::VaultOutCancelled, Icon::Clock, |t| t.text_tertiary),
        VaultOutcome::WrongSite => (Key::VaultOutWrongSite, Icon::TriangleAlert, |t| t.warning),
        VaultOutcome::Refused => (Key::VaultOutRefused, Icon::X, |t| t.text_secondary),
        VaultOutcome::Unconfirmed => (Key::VaultOutUnconfirmed, Icon::TriangleAlert, |t| t.warning),
        // A newer build's outcome reads as the least it can be.
        VaultOutcome::Failed | VaultOutcome::Unknown => {
            (Key::VaultOutFailed, Icon::TriangleAlert, |t| t.warning)
        }
    }
}

/// The person's change of access an activity line records.
fn change_key(action: VaultAction) -> Option<Key> {
    match action {
        VaultAction::AccessOn => Some(Key::VaultActAccessOn),
        VaultAction::AccessOff => Some(Key::VaultActAccessOff),
        VaultAction::UsesChanged => Some(Key::VaultActUsesChanged),
        VaultAction::AskChanged => Some(Key::VaultActAskChanged),
        VaultAction::HostsChanged => Some(Key::VaultActHostsChanged),
        VaultAction::SignIn | VaultAction::Http | VaultAction::Run | VaultAction::Unknown => None,
    }
}

fn route(owner: Owner) -> Route {
    match owner {
        Owner::Project(p) => Route::Project(p),
        Owner::Epic(e) => Route::Epic(e),
        Owner::Topic(t) => Route::Topic(t),
    }
}

/// "T-42 Embed the terminal", "Project Acta".
fn record_words(locale: Locale, owner: Owner, title: &str) -> String {
    match owner {
        Owner::Project(_) => vault_bar::record_name(locale, Some(owner), Some(title)),
        Owner::Epic(_) | Owner::Topic(_) => {
            format!(
                "{} {title}",
                vault_bar::record_name(locale, Some(owner), None)
            )
        }
    }
}

impl VaultPage {
    /// The person changes what Claude Code may do: one `Mod+Z` step, and a
    /// layout act of the page.
    pub(super) fn set_access(
        &mut self,
        id: VaultEntryId,
        cx: &mut Context<Self>,
        change: impl FnOnce(&mut VaultAccess) + Send + 'static,
    ) {
        self.rows_changed();
        self.ws
            .update(cx, |ws, cx| ws.write_vault_access(id, cx, change).detach());
    }

    pub(super) fn add_http_host(&mut self, id: VaultEntryId, host: String, cx: &mut Context<Self>) {
        let Some(e) = self.entry(id) else { return };
        let sites = followed_hosts(e);
        self.set_access(id, cx, move |a| {
            let hosts = a.http_hosts.get_or_insert(sites);
            if !hosts.contains(&host) {
                hosts.push(host);
            }
        });
    }

    pub(super) fn reload_activity(&mut self, cx: &mut Context<Self>) {
        let Scope::Entry(id) = self.scope else { return };
        let wanted = self.activity.wanted;
        let task = self
            .ws
            .read(cx)
            .db
            .load(cx, move |store| read_activity(store, id, wanted));
        self.activity._load = cx.spawn(async move |page, cx| {
            // An entry gone, or a read that fails, keeps what is shown: the
            // page's own load says it.
            if let Ok((rows, total)) = task.await {
                let _ = page.update(cx, |page, cx| {
                    page.activity.rows = rows;
                    page.activity.total = total;
                    cx.notify();
                });
            }
        });
    }

    /// The help line over the table, and its "Details".
    pub(super) fn help(&self, locale: Locale, t: &Tokens, cx: &mut Context<Self>) -> AnyElement {
        let line = match self.scope {
            Scope::List(Some(_)) => Key::VaultHelpProject,
            _ => Key::VaultHelp,
        };
        div()
            .flex()
            .flex_col()
            .gap(px(4.))
            .child(
                div()
                    .flex()
                    .flex_row()
                    .flex_wrap()
                    .items_center()
                    .gap_x(px(4.))
                    .child(div().child(text(locale, line)))
                    .child(
                        ui::button(
                            "vault-help-details",
                            text(locale, Key::CommonDetails),
                            Variant::Ghost,
                            false,
                            t,
                        )
                        .on_click(cx.listener(|page, _, _, cx| {
                            page.help_open = !page.help_open;
                            // The row is measured again.
                            page.list_key.clear();
                            cx.notify();
                        })),
                    ),
            )
            .when(self.help_open, |d| {
                d.child(div().child(text(locale, Key::VaultHelpDetails)))
            })
            .into_any_element()
    }

    /// The Claude Code access region's rows.
    pub(super) fn access(
        &self,
        e: &VaultEntry,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let id = e.id;
        if e.kind.uses().is_empty() {
            return hint(text(locale, Key::VaultKindHintNote), t).into_any_element();
        }
        let access = &e.access;
        let uses = offered(e.kind);
        let any = uses.iter().any(|what| access.allows(*what));
        let words = if !access.on {
            text(locale, Key::VaultAccessOffHint)
        } else if !any {
            text(locale, Key::VaultUsesNoneHint)
        } else if e.level.project().is_none() {
            text(locale, Key::VaultAccessOnHintAll)
        } else {
            let level = level_name(locale, e.level, &self.ws.read(cx).projects);
            tr(
                locale,
                Key::VaultAccessOnHint,
                &[("level", Arg::Text(&level))],
            )
        };
        let mut control = ui::segmented(t);
        for (at, on, key) in [
            (0usize, false, Key::VaultAccessOff),
            (1, true, Key::VaultAccessOn),
        ] {
            control = control.child(
                ui::segment(("vault-access", at), text(locale, key), access.on == on, t).on_click(
                    cx.listener(move |page, _, _, cx| {
                        if page.entry(id).is_some_and(|e| e.access.on != on) {
                            page.set_access(id, cx, move |a| a.on = on);
                        }
                    }),
                ),
            );
        }
        let mut region = div().flex().flex_col().gap(px(16.)).child(setting(
            text(locale, Key::VaultAccessLabel),
            control,
            vec![words],
            t,
        ));
        if !access.on {
            return region.into_any_element();
        }
        let mut list = div().flex().flex_col().gap(px(8.)).child(
            type_scale::UI
                .el()
                .text_color(t.text_primary)
                .child(text(locale, Key::VaultUsesLabel)),
        );
        for what in uses {
            list = list.child(self.use_row(e, what, locale, t, cx));
        }
        let names = e.names();
        if !names.is_empty() {
            let mut refs = names
                .iter()
                .take(NAMES)
                .map(|(name, what)| format!("{id}.{}", e.shown_name(name, what)))
                .collect::<Vec<_>>()
                .join(", ");
            if names.len() > NAMES {
                refs.push_str(", ");
                refs.push_str(&tr(
                    locale,
                    Key::VaultSitesMore,
                    &[("n", Arg::Count((names.len() - NAMES) as u64))],
                ));
            }
            list = list.child(
                type_scale::SMALL
                    .el()
                    .text_color(t.text_tertiary)
                    .font_family(crate::theme::FONT_MONO)
                    .child(tr(locale, Key::VaultNames, &[("refs", Arg::Text(&refs))])),
            );
        }
        region = region.child(list);
        if access.sign_in || access.http {
            let mut control = ui::segmented(t);
            for (at, ask, key) in [
                (0usize, VaultAsk::EachTime, Key::VaultAskEach),
                (1, VaultAsk::Session, Key::VaultAskSession),
            ] {
                control = control.child(
                    ui::segment(("vault-ask", at), text(locale, key), access.ask == ask, t)
                        .on_click(cx.listener(move |page, _, _, cx| {
                            if page.entry(id).is_some_and(|e| e.access.ask != ask) {
                                page.set_access(id, cx, move |a| a.ask = ask);
                            }
                        })),
                );
            }
            let mut words = vec![text(locale, Key::VaultAskHint)];
            if access.run {
                words.push(text(locale, Key::VaultAskRunAlways));
            }
            region = region.child(setting(text(locale, Key::VaultAskLabel), control, words, t));
        }
        region
            .children(self.allowed_now(e, locale, t, cx))
            .into_any_element()
    }

    /// A use's checkbox, and what it needs said under it.
    fn use_row(
        &self,
        e: &VaultEntry,
        what: VaultUse,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> gpui::Div {
        let id = e.id;
        let on = e.access.allows(what);
        // One already checked can always be unchecked.
        let needs = misses(e, what).filter(|_| !on);
        let label = text(locale, use_label(e.kind, what));
        let row = div()
            .id(SharedString::from(format!("vault-use-{what:?}")))
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .child(ui::checkbox(on, t));
        let row = match needs {
            Some(needs) => row
                .child(type_scale::UI.el().text_color(t.text_disabled).child(label))
                .tooltip(ui::tip(text(locale, needs))),
            None => ui::focusable(row, t, true)
                .rounded(px(crate::theme::RADIUS_XS))
                .child(type_scale::UI.el().text_color(t.text_primary).child(label))
                .on_click(cx.listener(move |page, _, _, cx| {
                    page.set_access(id, cx, move |a| set_use(a, what, !on));
                })),
        };
        div()
            .flex()
            .flex_col()
            .items_start()
            .gap(px(4.))
            .child(row)
            .when(what == VaultUse::Run, |d| {
                d.child(hint(text(locale, run_hint(e.kind)), t).ml(px(24.)))
            })
            .when(what == VaultUse::Http && on, |d| {
                d.child(self.hosts_row(e, locale, t, cx).ml(px(24.)))
            })
    }

    /// The hosts HTTPS requests go to: one line, or their list being edited.
    fn hosts_row(
        &self,
        e: &VaultEntry,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> gpui::Div {
        let id = e.id;
        let own = e.access.http_hosts.clone();
        let small = || type_scale::SMALL.el().text_color(t.text_secondary);
        let hosts = own.clone().unwrap_or_else(|| followed_hosts(e));
        let shown = hosts.iter().map(|h| site_label(h)).collect::<Vec<_>>();
        let reset = own.is_some().then(|| {
            ui::button(
                "vault-hosts-reset",
                text(locale, Key::VaultHostsReset),
                Variant::Ghost,
                false,
                t,
            )
            .on_click(cx.listener(move |page, _, window, cx| {
                page.cancel_editor(window, cx);
                page.set_access(id, cx, |a| a.http_hosts = None);
            }))
        });
        let Some(edit) = self.editor_for(id, &Target::Host) else {
            let line = tr(
                locale,
                Key::VaultHosts,
                &[("hosts", Arg::Text(&shown.join(", ")))],
            );
            return div()
                .flex()
                .flex_col()
                .when(!hosts.is_empty(), |d| d.child(small().child(line)))
                .when(own.is_none(), |d| {
                    d.child(small().child(text(locale, Key::VaultHostsSame)))
                })
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .gap(px(8.))
                        .ml(px(-12.))
                        .child(
                            ui::button(
                                "vault-hosts-change",
                                text(locale, Key::VaultChangeEllipsis),
                                Variant::Ghost,
                                false,
                                t,
                            )
                            .on_click(cx.listener(
                                move |page, _, window, cx| {
                                    page.rows_changed();
                                    page.open_editor(id, Target::Host, window, cx)
                                },
                            )),
                        )
                        .children(reset),
                );
        };
        let mut list = div().w_full().flex().flex_col();
        for (at, host) in hosts.iter().enumerate() {
            let (gone, all) = (host.clone(), hosts.clone());
            list = list.child(
                div()
                    .h(px(28.))
                    .flex()
                    .flex_row()
                    .items_center()
                    .gap(px(8.))
                    .child(
                        type_scale::UI
                            .el()
                            .flex_1()
                            .min_w_0()
                            .truncate()
                            .text_color(t.text_primary)
                            .child(site_label(host).to_owned()),
                    )
                    .child(
                        ui::ghost_icon_button(
                            SharedString::from(format!("vault-host-x-{at}")),
                            Icon::X,
                            24.,
                            false,
                            false,
                            true,
                            t,
                        )
                        .tooltip(ui::tip(text(locale, Key::VaultRemoveSite)))
                        .on_click(cx.listener(move |page, _, _, cx| {
                            let (gone, all) = (gone.clone(), all.clone());
                            page.set_access(id, cx, move |a| {
                                a.http_hosts =
                                    Some(all.into_iter().filter(|h| *h != gone).collect())
                            });
                        })),
                    ),
            );
        }
        list.child(self.render_editor(edit, false, locale, t, cx))
            .child(div().flex().ml(px(-12.)).children(reset))
    }

    /// The sessions that may use the entry without asking, each with
    /// "Revoke".
    fn allowed_now(
        &self,
        e: &VaultEntry,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Option<gpui::Div> {
        let ws = self.ws.read(cx);
        let allowed = ws.vault_broker.allowances(e.id);
        if allowed.is_empty() {
            return None;
        }
        let mut list = div().flex().flex_col();
        for (at, a) in allowed.into_iter().enumerate() {
            let record = match a.owner {
                Some(owner) => {
                    let title = crate::sessions_view::title_of(ws, owner).unwrap_or_default();
                    record_words(locale, owner, &title)
                }
                None => vault_bar::record_name(locale, None, None),
            };
            let words = tr(
                locale,
                Key::VaultAllowedNow,
                &[
                    (
                        "session",
                        Arg::Text(&vault_bar::session_name(locale, a.instance, true)),
                    ),
                    ("record", Arg::Text(&record)),
                    ("use", Arg::Text(&short_use(locale, a.what))),
                ],
            );
            list = list.child(
                div()
                    .min_h(px(28.))
                    .flex()
                    .flex_row()
                    .items_center()
                    .justify_between()
                    .gap(px(8.))
                    .child(
                        type_scale::SMALL
                            .el()
                            .min_w_0()
                            .text_color(t.text_secondary)
                            .child(words),
                    )
                    .child(
                        ui::button(
                            SharedString::from(format!("vault-revoke-{at}")),
                            text(locale, Key::VaultRevoke),
                            Variant::Ghost,
                            false,
                            t,
                        )
                        .on_click(cx.listener(move |page, _, _, cx| {
                            page.rows_changed();
                            page.ws.read(cx).vault_broker.revoke(&a);
                            cx.notify();
                        })),
                    ),
            );
        }
        Some(list)
    }

    // ---- activity ----

    pub(super) fn activity_header(&self, locale: Locale, t: &Tokens) -> AnyElement {
        div()
            .h(px(28.))
            .flex()
            .flex_row()
            .items_center()
            .justify_between()
            .child(ui::section_header(
                text(locale, Key::VaultSectionActivity),
                t,
            ))
            .when(self.activity.total > 0, |d| {
                d.child(
                    type_scale::SMALL
                        .el()
                        .text_color(t.text_tertiary)
                        .font_features(type_scale::tabular())
                        .child(self.activity.total.to_string()),
                )
            })
            .into_any_element()
    }

    pub(super) fn activity(
        &self,
        _: &VaultEntry,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let a = &self.activity;
        if a.rows.is_empty() {
            return type_scale::READING
                .el()
                .text_color(t.text_secondary)
                .child(text(locale, Key::VaultActEmpty))
                .into_any_element();
        }
        let rows: Vec<AnyElement> = a
            .rows
            .iter()
            .map(|row| self.activity_row(row, locale, t, cx))
            .collect();
        let hidden = a.total > a.rows.len();
        div()
            .flex()
            .flex_col()
            .mx(px(-8.))
            .children(rows)
            .when(hidden, |d| {
                d.child(
                    div().px(px(8.)).child(
                        ui::button(
                            "vault-activity-all",
                            tr(
                                locale,
                                Key::CommonShowAllN,
                                &[("n", Arg::Count(a.total as u64))],
                            ),
                            Variant::Ghost,
                            false,
                            t,
                        )
                        .ml(px(-12.))
                        .on_click(cx.listener(|page, _, _, cx| {
                            page.activity.wanted += MORE;
                            page.reload_activity(cx);
                        })),
                    ),
                )
            })
            .into_any_element()
    }

    fn activity_row(
        &self,
        line: &Line,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let a = &line.asked;
        let when = crate::when::long(locale, a.at);
        let base = |glyph: AnyElement| {
            div()
                .min_h(px(44.))
                .py(px(4.))
                .px(px(8.))
                .flex()
                .flex_row()
                .gap(px(8.))
                .child(
                    div()
                        .flex_none()
                        .h(px(type_scale::UI.line))
                        .flex()
                        .items_center()
                        .child(glyph),
                )
        };
        if a.actor == Author::Human
            && let Some(key) = change_key(a.action)
        {
            let author = crate::when::author(locale, a.actor);
            return base(icon(Icon::User, 14., t.text_secondary).into_any_element())
                .child(
                    type_scale::UI
                        .el()
                        .flex_1()
                        .min_w_0()
                        .text_color(t.text_primary)
                        .child(tr(
                            locale,
                            key,
                            &[("author", Arg::Text(&author)), ("when", Arg::Text(&when))],
                        )),
                )
                .into_any_element();
        }
        let (outcome, glyph, color) = outcome(a.outcome.unwrap_or(VaultOutcome::Unknown));
        // The record is a link inside the line: the words around it, from
        // the line's own template.
        const HERE: &str = "\u{1}";
        let instance = a.instance.and_then(|n| u8::try_from(n).ok());
        let words_line = tr(
            locale,
            Key::VaultActLine,
            &[
                ("outcome", Arg::Text(&text(locale, outcome))),
                (
                    "session",
                    Arg::Text(&vault_bar::session_name(locale, instance, true)),
                ),
                ("record", Arg::Text(HERE)),
                ("when", Arg::Text(&when)),
            ],
        );
        let (before, after) = words_line.split_once(HERE).unwrap_or((&words_line, ""));
        let link = match &line.page {
            Some((owner, title)) => {
                let owner = *owner;
                let color = t.text_primary;
                let words = record_words(locale, owner, title);
                ui::focusable(
                    div().id(SharedString::from(format!("vault-act-{}", a.uuid))),
                    t,
                    false,
                )
                .min_w_0()
                .truncate()
                .hover(move |s| s.text_color(color).underline())
                .child(words)
                .on_click(cx.listener(move |_, _, _, cx| {
                    cx.emit(PageEvent::Open(route(owner)));
                }))
                .into_any_element()
            }
            None => div()
                .child(vault_bar::record_name(locale, None, None))
                .into_any_element(),
        };
        let words = asked(a, locale);
        base(icon(glyph, 14., color(t)).into_any_element())
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .flex()
                    .flex_col()
                    .child(
                        type_scale::UI
                            .el()
                            .id(SharedString::from(format!("vault-asked-{}", a.uuid)))
                            .truncate()
                            .text_color(t.text_primary)
                            .tooltip(ui::tip(words.clone()))
                            .child(words),
                    )
                    .child(
                        type_scale::SMALL
                            .el()
                            .flex()
                            .flex_row()
                            .whitespace_nowrap()
                            .text_color(t.text_tertiary)
                            .child(div().flex_none().child(before.to_owned()))
                            .child(link)
                            .child(div().flex_none().child(after.to_owned())),
                    ),
            )
            .into_any_element()
    }
}

/// The hosts that follow the entry's sites: its `https` ones.
fn followed_hosts(e: &VaultEntry) -> Vec<String> {
    e.sites
        .iter()
        .filter(|s| s.starts_with("https://"))
        .cloned()
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_outcome_has_its_words_and_no_newer_one_reads_as_allowed() {
        assert_eq!(outcome(VaultOutcome::Unknown).0, Key::VaultOutFailed);
        assert_eq!(outcome(VaultOutcome::WrongSite).0, Key::VaultOutWrongSite);
        assert!(change_key(VaultAction::Unknown).is_none());
    }
}
