//! The vault's side of the pipe (ADR 0018, 4 to 7): what the app supplies
//! ([`VaultBroker`]), the one-line answers the agent reads, and
//! `vault_list`. The app holds the vault key and implements the broker
//! (policy, approval bar, decryption, audit); this crate never holds an
//! unlocked vault, only a value the broker hands to one fill.

use acta_core::model::VaultEntryId;
use acta_core::vault::{SecretField, SecretValue, VaultEntry, VaultKind, VaultUse, site_label};
use std::sync::Arc;
use std::time::Duration;

use crate::args::{FillField, Outcome, Reply, VaultListArgs};
use crate::policy::clip;
use crate::render::one_line;

/// How long the agent waits for the person's answer (ADR 0018, 5). The
/// broker enforces it; the line below says it.
pub const APPROVAL_WAIT_SECS: u64 = 120;

/// Whether the client of a connection is still there, asked while a
/// request of it waits for the person: a session that ended must not leave
/// a question nobody reads the answer of.
#[derive(Clone, Default)]
pub struct Line(Option<Arc<dyn Fn() -> bool + Send + Sync>>);

impl Line {
    /// `there` answers without blocking.
    pub fn new(there: impl Fn() -> bool + Send + Sync + 'static) -> Line {
        Line(Some(Arc::new(there)))
    }

    /// The client went away. `false` when that cannot be told.
    pub fn gone(&self) -> bool {
        self.0.as_ref().is_some_and(|there| !there())
    }
}

impl std::fmt::Debug for Line {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Line(..)")
    }
}

/// Which line a caller is on says nothing about who it is.
impl PartialEq for Line {
    fn eq(&self, _: &Line) -> bool {
        true
    }
}

impl Eq for Line {}

/// The Claude Code session behind a request, as the pipe's handshake and
/// the server know it.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Caller {
    /// The session's focus as the header shows it (`T-42`).
    pub session: Option<String>,
    /// The page it belongs to, as the server resolved it (a launch token
    /// wins over what the client names): `T-42`, `E-3`, `P-1`.
    pub page: Option<String>,
    /// Claude Code's session id: what "Allow for this session" is bound
    /// to. `None` when the client did not send one (an older plugin, a
    /// session not started by Claude Code): the broker must then never
    /// offer or apply "Allow for this session", only one-time answers, so
    /// no answer outlives the request it was given for.
    pub claude_session: Option<String>,
    /// `ACTA_LAUNCH`: the Acta terminal that started it ("Claude 2").
    pub launch: Option<String>,
    /// Its connection.
    pub line: Line,
}

/// What an allowed fill gets.
pub struct Given {
    pub value: SecretValue,
    pub outcome: Outcome,
    /// How long a one-time code is still valid; `None` for a value that
    /// does not expire.
    pub valid: Option<Duration>,
}

/// One fill the broker is asked to allow, everything the approval bar and
/// the audit line need. Never a value. "Allow for this session" binds to
/// `caller.claude_session` only: with `None` there, the broker answers
/// this request alone (see [`Caller::claude_session`]).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FillRequest {
    pub caller: Caller,
    pub entry: VaultEntryId,
    pub field: FillField,
    /// The browser on the caller's page ("In Browser for Claude 1").
    pub browser: u8,
    /// The top-level page's origin, checked against the entry's sites.
    /// Empty in an audit of a refusal made before the page was read.
    pub origin: String,
    /// The document filled (the main frame's loader id): one sign-in is
    /// the fills of one entry by one session into one document within 2
    /// minutes (ADR 0018, 5). Empty like `origin`.
    pub document: String,
    /// Where the value goes, for the approval bar: the field's accessible
    /// name as the page gives it ("Password"), at most 60 chars. Page
    /// text: shown as data, never trusted. Empty when it has none.
    pub field_name: String,
    /// The field's `type` (`password`, `text`, `email`...), lowercased.
    pub input_type: String,
}

/// What the app does for the vault's operations. It holds the vault key;
/// the operations here never do.
pub trait VaultBroker: Send + Sync {
    /// The live entries the caller's session sees (its page's levels,
    /// `Store::vault_entries_seen_from`). The operations keep only those
    /// [`VaultEntry::shared_with_claude_code`]; `Err` is one line.
    fn entries(&self, caller: &Caller) -> Result<Vec<VaultEntry>, String>;

    /// Checks the policy, waits for the person's answer (up to 2 minutes,
    /// without taking focus; asking to unlock first when locked), and
    /// decrypts the value for one fill: the username, the password, or
    /// the current one-time code. Records the request in the entry's
    /// activity (allowed or not). `Err` is how it ended without a value.
    fn value(&self, req: &FillRequest) -> Result<Given, Outcome>;

    /// Records in the entry's activity how a request ended when
    /// [`VaultBroker::value`] did not decide it: every refusal once a
    /// shared entry is named (not for sign-in, no such value, the wrong
    /// field, the wrong site, the page changed, a browser failure, Stop),
    /// and a value typed that the field did not take
    /// ([`Outcome::Unconfirmed`]).
    fn audit(&self, req: &FillRequest, outcome: Outcome);

    /// A connection of `caller` opened. A session has one per server it
    /// uses (browser, vault).
    fn opened(&self, _: &Caller) {}

    /// It closed. "Allow for this session" ends with the session's last
    /// connection.
    fn closed(&self, _: &Caller) {}
}

/// The one line the agent reads when a vault request ends without a value.
pub fn refusal_line(outcome: Outcome, entry: &str, field: FillField) -> String {
    let entry = clip(entry, 12);
    match outcome {
        Outcome::Denied => format!(
            "denied: the user said no to filling the {} of {entry}; do not ask again unless they say so",
            field.name()
        ),
        Outcome::TimedOut => format!(
            "timed out: no answer in Acta within 2 min; ask the user to answer the request for {entry}, then call again"
        ),
        Outcome::Locked => format!(
            "locked: Acta's vault stayed locked; ask the user to unlock it in Acta, then call again for {entry}"
        ),
        Outcome::NotFound => format!(
            "not found: {entry}; call vault_list, or ask the user to give Claude Code access to {entry} in Acta"
        ),
        Outcome::NotAllowed => format!(
            "refused: {entry} does not allow signing in; ask the user to allow sign-in for {entry} in Acta"
        ),
        Outcome::WrongSite => format!(
            "refused: this page is not one of {entry}'s sites (vault_list shows them); open one, or call handoff"
        ),
        Outcome::Cancelled => "cancelled: the session ended while it waited".into(),
        Outcome::NoValue => format!(
            "{entry} has no {} to fill; ask the user to add it in Acta, or call handoff",
            match field {
                FillField::Username => "username",
                FillField::Password => "password",
                FillField::Totp => "one-time code",
            }
        ),
        Outcome::WrongField => format!(
            "refused: that field does not take the {} of {entry}; pick the {} field from a new snapshot",
            field.name(),
            field.name()
        ),
        Outcome::PageChanged => format!(
            "refused: the page changed while the user was asked for {entry}; take a new snapshot and call again (nothing was filled)"
        ),
        Outcome::Failed => format!(
            "failed: the browser did not fill the {} of {entry}; take a new snapshot and call again",
            field.name()
        ),
        Outcome::Unconfirmed => format!(
            "unconfirmed: the {} of {entry} may have been typed elsewhere; take a snapshot, then call handoff",
            field.name()
        ),
        Outcome::Allowed | Outcome::AllowedSession | Outcome::AllowedEarlier => {
            format!("allowed: {entry}")
        }
    }
}

/// The entry with this id, if Claude Code may know it exists.
pub fn shared(entries: Vec<VaultEntry>, id: VaultEntryId) -> Option<VaultEntry> {
    entries
        .into_iter()
        .find(|e| e.id == id && e.shared_with_claude_code())
}

/// Whether the entry has the value a fill of `field` needs.
pub fn has_value(e: &VaultEntry, field: FillField) -> bool {
    match field {
        FillField::Username => e.username.as_deref().is_some_and(|u| !u.is_empty()),
        FillField::Password => e.has(&SecretField::Password),
        FillField::Totp => e.has(&SecretField::Totp),
    }
}

/// `vault_list`'s budget: 400 tokens at 4 chars a token (ADR 0018, 11).
pub const LIST_BUDGET: usize = 1_600;

fn kind_name(k: VaultKind) -> &'static str {
    match k {
        VaultKind::Login => "login",
        VaultKind::ApiToken => "api token",
        VaultKind::Server => "server",
        VaultKind::Database => "database",
        VaultKind::EnvVars => "env",
        VaultKind::Certificate => "file",
        VaultKind::SecretNote => "note",
    }
}

fn uses(e: &VaultEntry) -> String {
    let out: Vec<&str> = e
        .kind
        .uses()
        .iter()
        .filter(|u| e.allows(**u))
        .map(|u| match u {
            VaultUse::SignIn => "sign in",
            VaultUse::Http => "http",
            VaultUse::Run => "run",
        })
        .collect();
    if out.is_empty() {
        "no use allowed yet".into()
    } else {
        out.join(", ")
    }
}

/// `V-12 "GitHub" login · alexandre · github.com, *.github.com · sign in`.
fn line(e: &VaultEntry) -> String {
    let mut parts = vec![format!(
        "{} \"{}\" {}",
        e.id,
        one_line(&e.title, 60),
        kind_name(e.kind)
    )];
    if let Some(u) = e.username.as_deref().filter(|u| !u.is_empty()) {
        parts.push(one_line(u, 60));
    }
    if !e.sites.is_empty() {
        let shown: Vec<&str> = e.sites.iter().take(3).map(|s| site_label(s)).collect();
        let mut sites = one_line(&shown.join(", "), 120);
        if e.sites.len() > 3 {
            sites.push_str(&format!(" +{}", e.sites.len() - 3));
        }
        parts.push(sites);
    }
    parts.push(uses(e));
    parts.join(" · ")
}

/// `level` as the agent writes it: `all`, `P-n` or `E-n`.
fn at_level(e: &VaultEntry, level: &str) -> Result<bool, String> {
    use acta_core::model::{ContactLevel, EpicId, ProjectId};
    let level = level.trim();
    if level.eq_ignore_ascii_case("all") {
        return Ok(e.level == ContactLevel::All);
    }
    if let Some(p) = ProjectId::parse(level).filter(|_| level.contains('-')) {
        return Ok(e.level == ContactLevel::Project(p));
    }
    if let Some(ep) = EpicId::parse(level).filter(|_| level.contains('-')) {
        return Ok(e.level.epic() == Some(ep));
    }
    Err(format!(
        "bad level {}: use all, P-n or E-n",
        clip(level, 24)
    ))
}

fn matches_query(e: &VaultEntry, q: &str) -> bool {
    let q = q.to_lowercase();
    e.title.to_lowercase().contains(&q)
        || e.username
            .as_deref()
            .is_some_and(|u| u.to_lowercase().contains(&q))
        || e.sites.iter().any(|s| s.to_lowercase().contains(&q))
}

/// `vault_list`: the entries shared with Claude Code at the session's
/// levels, public fields only (ADR 0018, 4), nearest level first, within
/// [`LIST_BUDGET`]. Entries with access Off are left out without a trace.
pub fn list(entries: Vec<VaultEntry>, a: &VaultListArgs) -> Reply {
    let mut kept = Vec::new();
    for e in entries
        .into_iter()
        .filter(VaultEntry::shared_with_claude_code)
    {
        if let Some(level) = a.level.as_deref() {
            match at_level(&e, level) {
                Ok(true) => {}
                Ok(false) => continue,
                Err(why) => return Reply::err(why),
            }
        }
        if let Some(q) = a.query.as_deref().map(str::trim).filter(|q| !q.is_empty())
            && !matches_query(&e, q)
        {
            continue;
        }
        kept.push(e);
    }
    kept.sort_by_key(|e| (e.level.width(), e.title.to_lowercase(), e.id));
    if kept.is_empty() {
        let narrowed =
            a.level.is_some() || a.query.as_deref().is_some_and(|q| !q.trim().is_empty());
        return Reply::ok(if narrowed {
            "vault · none match".to_string()
        } else {
            "vault · no entry is shared with Claude Code here; the user turns access on per entry in Acta"
                .to_string()
        });
    }
    let head = format!(
        "vault · {} shared with Claude Code · fill_credential signs in; values are never shown",
        kept.len()
    );
    let tail_max = "\n+9999 more; narrow with query or level".len();
    let mut text = head;
    let mut shown = 0;
    for e in &kept {
        let l = line(e);
        if text.len() + 1 + l.len() + tail_max > LIST_BUDGET {
            break;
        }
        text.push('\n');
        text.push_str(&l);
        shown += 1;
    }
    if shown < kept.len() {
        text.push_str(&format!(
            "\n+{} more; narrow with query or level",
            kept.len() - shown
        ));
    }
    Reply::ok(text)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use acta_core::model::{Author, ContactLevel, EpicId, ProjectId, Stamp};
    use acta_core::vault::{SecretState, VaultAccess};

    pub fn entry(id: i64, title: &str, level: ContactLevel, on: bool) -> VaultEntry {
        VaultEntry {
            id: VaultEntryId(id),
            stamp: Stamp {
                uuid: format!("uuid-{id}"),
                created_at: 0,
                updated_at: 0,
                updated_by: Author::Human,
                deleted_at: None,
                deleted_by: None,
            },
            level,
            title: title.into(),
            kind: VaultKind::Login,
            username: Some("alexandre".into()),
            sites: vec!["https://github.com".into(), "https://*.github.com".into()],
            access: VaultAccess {
                on,
                sign_in: true,
                ..Default::default()
            },
            last_used_at: None,
            last_used_by: None,
            created_by: Author::Human,
            fields: Vec::new(),
            secrets: vec![SecretState {
                field: SecretField::Password,
                from_backup: false,
            }],
        }
    }

    #[test]
    fn the_list_names_shared_entries_only_nearest_first() {
        let p = ProjectId(1);
        let e = EpicId(3);
        let mut waiting = entry(5, "From a backup", ContactLevel::All, true);
        waiting.secrets[0].from_backup = true;
        let entries = vec![
            entry(1, "GitHub", ContactLevel::All, true),
            entry(2, "Hidden bank", ContactLevel::All, false),
            entry(3, "npm", ContactLevel::Epic(p, e), true),
            entry(4, "CI", ContactLevel::Project(p), true),
            waiting,
        ];
        let r = list(entries.clone(), &VaultListArgs::default());
        assert!(r.ok);
        let lines: Vec<&str> = r.text.lines().collect();
        assert!(lines[0].starts_with("vault · 3 shared"), "{}", r.text);
        assert_eq!(
            lines[1],
            "V-3 \"npm\" login · alexandre · github.com, *.github.com · sign in"
        );
        assert!(lines[2].starts_with("V-4 \"CI\""));
        assert!(lines[3].starts_with("V-1 \"GitHub\""));
        assert!(!r.text.contains("Hidden bank") && !r.text.contains("V-2"));
        assert!(!r.text.contains("From a backup"));
        let r = list(
            entries.clone(),
            &VaultListArgs {
                level: Some("E-3".into()),
                query: None,
            },
        );
        assert_eq!(r.text.lines().count(), 2, "{}", r.text);
        let r = list(
            entries.clone(),
            &VaultListArgs {
                level: None,
                query: Some("GIT".into()),
            },
        );
        assert!(r.text.contains("V-1") && r.text.lines().count() == 4);
        let r = list(
            entries.clone(),
            &VaultListArgs {
                level: Some("T-4".into()),
                query: None,
            },
        );
        assert!(!r.ok && r.text.starts_with("bad level"));
        let r = list(
            vec![entry(2, "Hidden", ContactLevel::All, false)],
            &VaultListArgs::default(),
        );
        assert!(r.ok && r.text.contains("no entry is shared"));
    }

    #[test]
    fn the_list_stays_within_400_tokens() {
        let entries: Vec<VaultEntry> = (1..=200)
            .map(|i| {
                let mut e = entry(
                    i,
                    &"Alexandre's long title ".repeat(10),
                    ContactLevel::All,
                    true,
                );
                e.sites = (0..20)
                    .map(|n| format!("https://site{n}.example.com"))
                    .collect();
                e.access.http = true;
                e.access.run = true;
                e
            })
            .collect();
        let r = list(entries, &VaultListArgs::default());
        assert!(r.text.len() <= LIST_BUDGET, "{}", r.text.len());
        assert!(
            r.text.ends_with("more; narrow with query or level"),
            "{}",
            r.text
        );
    }

    #[test]
    fn every_refusal_is_one_line_with_what_to_do() {
        for o in Outcome::ALL {
            for f in [FillField::Username, FillField::Password, FillField::Totp] {
                let l = refusal_line(o, "V-12", f);
                assert!(!l.contains('\n') && l.len() <= 240, "{l}");
                assert!(l.contains("V-12") || o == Outcome::Cancelled, "{l}");
            }
        }
        assert!(
            refusal_line(Outcome::NotFound, "V-12", FillField::Password)
                .contains("give Claude Code access to V-12 in Acta")
        );
    }
}
