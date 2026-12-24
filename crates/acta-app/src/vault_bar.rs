//! What the approval bar says and when it takes an answer
//! (components-vault.md 5, Approval bar): the words of a request, and the
//! guard that keeps a click meant for one request from allowing another.
//! The bar itself is drawn by the workbench (shell_vault_bar.rs).

use std::time::{Duration, Instant};

use acta_browser::args::FillField;
use acta_core::model::Owner;

use crate::i18n::{Arg, Key, Locale, text, tr};
use crate::route::Route;
use crate::vault_broker::{Ask, What};

/// How long the Allow buttons ignore the person after the bar appears,
/// shows another request or leaves its locked form.
pub const GUARD: Duration = Duration::from_millis(600);

/// The bars on screen, one per page group.
#[derive(Default)]
pub struct Bars {
    groups: [Option<Shown>; 3],
    /// The measured height of a request's bar, by the request.
    heights: Vec<(u64, f32)>,
}

/// A request a page group shows.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Shown {
    id: u64,
    /// It can be allowed: it waits, and the vault is unlocked.
    open: bool,
    /// Since when the group shows it so.
    since: Instant,
}

impl Bars {
    /// The bar `group` draws in this frame, `None` for none. Whether it
    /// changed, which starts the guard again.
    pub fn draw(&mut self, group: usize, bar: Option<(u64, bool)>, now: Instant) -> bool {
        let Some(slot) = self.groups.get_mut(group) else {
            return false;
        };
        if slot.map(|s| (s.id, s.open)) == bar {
            return false;
        }
        *slot = bar.map(|(id, open)| Shown {
            id,
            open,
            since: now,
        });
        true
    }

    /// Whether `group` shows the request `id` for long enough to allow it.
    pub fn ready(&self, group: usize, id: u64, now: Instant) -> bool {
        self.groups
            .get(group)
            .copied()
            .flatten()
            .is_some_and(|s| s.id == id && s.open && now.duration_since(s.since) >= GUARD)
    }

    /// The request `group` shows.
    pub fn shown(&self, group: usize) -> Option<u64> {
        self.groups.get(group).copied().flatten().map(|s| s.id)
    }

    /// The height of the request's bar, once drawn.
    pub fn height(&self, id: u64) -> Option<f32> {
        self.heights
            .iter()
            .find(|(at, _)| *at == id)
            .map(|(_, h)| *h)
    }

    /// Whether it changed: the page above is laid out again.
    pub fn measured(&mut self, id: u64, height: f32) -> bool {
        if self
            .height(id)
            .is_some_and(|h| (h - height).abs() < f32::EPSILON)
        {
            return false;
        }
        self.heights.retain(|(at, _)| *at != id);
        self.heights.push((id, height));
        // Requests come one at a time and end within minutes.
        if self.heights.len() > 8 {
            self.heights.remove(0);
        }
        true
    }
}

/// The page whose group shows the request; the all-projects Vault page for
/// a session Acta cannot place.
pub fn page_of(ask: &Ask) -> Route {
    match ask.owner {
        Some(Owner::Project(p)) => Route::Project(p),
        Some(Owner::Epic(e)) => Route::Epic(e),
        Some(Owner::Topic(t)) => Route::Topic(t),
        None => Route::Vault(None),
    }
}

/// "Claude 2" when its page has several sessions, else "Claude Code".
pub fn session_name(locale: Locale, instance: Option<u8>, several: bool) -> String {
    match instance.filter(|_| several) {
        Some(n) => tr(locale, Key::ToolClaudeN, &[("n", Arg::Count(u64::from(n)))]),
        None => "Claude Code".into(),
    }
}

/// The session's page: "T-42", or "Project Acta" (`project`: its name).
pub fn record_name(locale: Locale, owner: Option<Owner>, project: Option<&str>) -> String {
    match owner {
        Some(Owner::Topic(t)) => t.to_string(),
        Some(Owner::Epic(e)) => e.to_string(),
        Some(Owner::Project(p)) => match project {
            Some(name) => tr(locale, Key::LevelProject, &[("name", Arg::Text(name))]),
            None => p.to_string(),
        },
        None => text(locale, Key::ContactLevelAll),
    }
}

/// Who asks, as every sentence names them.
pub struct Who {
    pub session: String,
    pub record: String,
}

/// What it wants, inside a sentence: "sign in to github.com".
pub fn use_phrase(locale: Locale, what: &What) -> String {
    match what {
        What::SignIn { site, .. } => tr(
            locale,
            Key::VaultUsePhraseSignin,
            &[("site", Arg::Text(site))],
        ),
    }
}

/// The bar's message, waiting or locked.
pub fn message(locale: Locale, who: &Who, ask: &Ask) -> String {
    let id = ask.entry.to_string();
    match &ask.what {
        What::SignIn { site, .. } => tr(
            locale,
            Key::VaultReqSignin,
            &[
                ("session", Arg::Text(&who.session)),
                ("record", Arg::Text(&who.record)),
                ("site", Arg::Text(site)),
                ("title", Arg::Text(&ask.title)),
                ("id", Arg::Text(&id)),
            ],
        ),
    }
}

pub fn timed_out(locale: Locale, who: &Who, ask: &Ask) -> String {
    tr(
        locale,
        Key::VaultReqTimedOut,
        &[
            ("session", Arg::Text(&who.session)),
            ("record", Arg::Text(&who.record)),
            ("use_phrase", Arg::Text(&use_phrase(locale, &ask.what))),
        ],
    )
}

/// The sentence of the unlock dialog a request opened.
pub fn unlock_sentence(locale: Locale, who: &Who, ask: &Ask) -> String {
    tr(
        locale,
        Key::VaultUnlockForRequest,
        &[
            ("session", Arg::Text(&who.session)),
            ("record", Arg::Text(&who.record)),
            ("use_phrase", Arg::Text(&use_phrase(locale, &ask.what))),
            ("title", Arg::Text(&ask.title)),
            ("id", Arg::Text(&ask.entry.to_string())),
        ],
    )
}

/// Everything one answer covers.
pub fn detail(locale: Locale, ask: &Ask) -> String {
    match &ask.what {
        What::SignIn {
            browser, fields, ..
        } => {
            // As the browser's own tab names it.
            let browser = match ask.instance {
                Some(n) => tr(
                    locale,
                    Key::ToolBrowserFor,
                    &[("n", Arg::Count(u64::from(n)))],
                ),
                None => tr(
                    locale,
                    Key::ToolBrowserN,
                    &[("n", Arg::Count(u64::from(*browser)))],
                ),
            };
            let fields = fields
                .iter()
                .map(|f| {
                    text(
                        locale,
                        match f {
                            FillField::Username => Key::VaultReqFieldUsername,
                            FillField::Password => Key::VaultReqFieldPassword,
                            FillField::Totp => Key::VaultReqFieldTotp,
                        },
                    )
                })
                .collect::<Vec<_>>()
                .join(", ");
            tr(
                locale,
                Key::VaultReqSigninDetail,
                &[
                    ("browser", Arg::Text(&browser)),
                    ("fields", Arg::Text(&fields)),
                ],
            )
        }
    }
}

/// "1:42", rounded up so that it never reads 0:00 while it waits.
pub fn left(ask: &Ask) -> String {
    let left = ask.left();
    let secs = left.as_secs() + u64::from(left.subsec_nanos() > 0);
    format!("{}:{:02}", secs / 60, secs % 60)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allow_waits_for_the_guard_and_never_answers_another_request() {
        let mut bars = Bars::default();
        let t0 = Instant::now();
        let after = |ms| t0 + Duration::from_millis(ms);
        assert!(bars.draw(0, Some((7, true)), t0));
        assert!(!bars.ready(0, 7, after(599)));
        assert!(!bars.draw(0, Some((7, true)), after(300)), "still the same");
        assert!(bars.ready(0, 7, after(600)));
        assert!(!bars.ready(1, 7, after(600)), "not in the other group");
        assert!(!bars.ready(0, 8, after(600)));
        // The next request takes its place: a second click does nothing.
        assert!(bars.draw(0, Some((8, true)), after(700)));
        assert!(!bars.ready(0, 7, after(710)));
        assert!(!bars.ready(0, 8, after(710)));
        assert!(bars.ready(0, 8, after(1300)));
        // Locked, then unlocked: the guard runs again.
        bars.draw(0, Some((8, false)), after(1400));
        assert!(!bars.ready(0, 8, after(9000)));
        bars.draw(0, Some((8, true)), after(9000));
        assert!(!bars.ready(0, 8, after(9100)));
        // The page left and shown again.
        bars.draw(0, None, after(9900));
        assert_eq!(bars.shown(0), None);
        bars.draw(0, Some((8, true)), after(10_000));
        assert!(!bars.ready(0, 8, after(10_100)));
    }
}
