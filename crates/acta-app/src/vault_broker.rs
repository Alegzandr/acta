//! The app's side of Claude Code's use of the vault (ADR 0018, 4 and 5):
//! the policy, the person's answers, the activity and the decryption of
//! one value for one use. The pipe's threads ask here and wait; the
//! approval bar (vault_bar.rs) shows [`Broker::asks`] and answers with
//! [`Broker::answer`].
//!
//! - Nothing is decrypted before the person's answer, or an earlier one
//!   that covers the request, and never while the vault is locked: the
//!   broker holds the unlocked vault only through a [`Weak`], so locking
//!   takes it away whatever a thread here is doing.
//! - What was allowed is checked again after the wait against the entry as
//!   it is then: access turned off, a site removed or the entry moved
//!   meanwhile gives nothing.
//! - A value is handed over only once its line is in the entry's activity.
//! - "Allow for this session" is bound to a Claude Code session id, an
//!   entry and a use. It ends with the session's last connection, when the
//!   vault locks, and when the person changes the entry's access.

use std::collections::HashMap;
use std::sync::{Arc, Condvar, Mutex, MutexGuard, Weak};
use std::time::{Duration, Instant};

use acta_browser::args::{FillField, Outcome};
use acta_browser::vault::{APPROVAL_WAIT_SECS, Caller, FillRequest, Given, VaultBroker, has_value};
use acta_core::Store;
use acta_core::model::{Author, EpicId, Owner, ProjectId, Record, TopicId, VaultEntryId};
use acta_core::vault::{
    NewVaultActivity, SecretField, SecretValue, UnlockedVault, VaultAction, VaultAsk, VaultEntry,
    VaultOutcome, VaultUse, normalise_site, site_label, site_matches,
};

use crate::db::Db;
use crate::sessions_view::LaunchPages;

/// How long Claude Code waits for the answer.
pub const WAIT: Duration = Duration::from_secs(APPROVAL_WAIT_SECS);
/// One answer covers the fills of one sign-in this long (ADR 0018, 5).
pub const SIGN_IN_FOR: Duration = Duration::from_secs(120);
/// How often a waiting thread looks whether its session is still there.
const LOOK: Duration = Duration::from_millis(500);

/// What the bar shows of a request. Never a value.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum What {
    SignIn {
        /// `github.com`.
        site: String,
        /// The browser of the session's page.
        browser: u8,
        /// What one answer covers: the entry's fields that are set, or the
        /// one field asked for when the answer covers this fill alone.
        fields: Vec<FillField>,
    },
}

impl What {
    pub fn what(&self) -> VaultUse {
        match self {
            What::SignIn { .. } => VaultUse::SignIn,
        }
    }
}

/// The person's answer.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Answer {
    Allow,
    AllowSession,
    Deny,
}

/// A request as the bar, the status item and the palette see it.
#[derive(Clone, Debug, PartialEq)]
pub struct Ask {
    pub id: u64,
    pub caller: Caller,
    /// The session's page; `None` when Acta cannot place it.
    pub owner: Option<Owner>,
    /// Its number on that page ("Claude 2"), for a session of Acta's
    /// terminal.
    pub instance: Option<u8>,
    pub entry: VaultEntryId,
    pub title: String,
    pub what: What,
    /// "Allow for this session" is offered.
    pub session_ok: bool,
    pub since: Instant,
    /// Nobody answered in time: Claude Code was told no.
    pub timed_out: bool,
}

impl Ask {
    /// What is left of the wait.
    pub fn left(&self) -> Duration {
        WAIT.saturating_sub(self.since.elapsed())
    }
}

/// A session's standing permission, for "Allowed now".
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Allowance {
    pub session: String,
    pub entry: VaultEntryId,
    pub what: VaultUse,
    pub owner: Option<Owner>,
    pub instance: Option<u8>,
}

/// A sign-in the person allowed: the later fills of the same document.
#[derive(Clone, Debug)]
struct SignIn {
    session: String,
    entry: VaultEntryId,
    page: Option<String>,
    browser: u8,
    document: String,
    until: Instant,
}

struct Pending {
    ask: Ask,
    /// The document of a sign-in, for [`SignIn`].
    document: String,
    answer: Option<Answer>,
}

#[derive(Default)]
struct State {
    next: u64,
    /// The unlocked vault, held by [`crate::vault_lock::VaultLock`].
    vault: Weak<UnlockedVault>,
    pending: Vec<Pending>,
    allowed: Vec<Allowance>,
    sign_ins: Vec<SignIn>,
    /// Open connections by Claude Code session id.
    connections: HashMap<String, usize>,
    news: News,
}

/// What happened since the app last looked.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct News {
    /// A value was used: the auto-lock's time starts again.
    pub used: bool,
    /// A line was added to an entry's activity.
    pub activity: bool,
    /// A new request waits.
    pub asked: bool,
}

pub struct Broker {
    db: Db,
    /// The page and number of each session of Acta's terminals.
    launches: LaunchPages,
    state: Mutex<State>,
    turn: Condvar,
    bell: async_channel::Sender<()>,
    /// How long a request waits; shorter in tests.
    wait: Duration,
}

/// A page as the pipe names it (`T-42`, `E-3`, `P-1`).
pub fn parse_page(page: &str) -> Option<Owner> {
    TopicId::parse(page)
        .map(Owner::Topic)
        .or_else(|| EpicId::parse(page).map(Owner::Epic))
        .or_else(|| ProjectId::parse(page).map(Owner::Project))
}

fn record(owner: Owner) -> Record {
    match owner {
        Owner::Project(p) => Record::Project(p),
        Owner::Epic(e) => Record::Epic(e),
        Owner::Topic(t) => Record::Topic(t),
    }
}

fn page_uuid(store: &Store, owner: Owner) -> Option<String> {
    match owner {
        Owner::Project(p) => store.project(p).ok().map(|p| p.stamp.uuid),
        Owner::Epic(e) => store.epic(e).ok().map(|e| e.stamp.uuid),
        Owner::Topic(t) => store.topic(t).ok().map(|t| t.stamp.uuid),
    }
}

/// How a request's end is written in the activity.
fn stored(o: Outcome) -> VaultOutcome {
    match o {
        Outcome::Allowed => VaultOutcome::Allowed,
        Outcome::AllowedSession => VaultOutcome::AllowedSession,
        Outcome::AllowedEarlier => VaultOutcome::AllowedEarlier,
        Outcome::Denied => VaultOutcome::Denied,
        // The vault stayed locked: nobody answered.
        Outcome::TimedOut | Outcome::Locked => VaultOutcome::TimedOut,
        Outcome::Cancelled => VaultOutcome::Cancelled,
        Outcome::WrongSite => VaultOutcome::WrongSite,
        Outcome::Failed => VaultOutcome::Failed,
        Outcome::Unconfirmed => VaultOutcome::Unconfirmed,
        Outcome::NotFound
        | Outcome::NotAllowed
        | Outcome::NoValue
        | Outcome::WrongField
        | Outcome::PageChanged => VaultOutcome::Refused,
    }
}

/// A line of the activity, before its time.
struct Line {
    action: VaultAction,
    target: Option<String>,
}

impl Broker {
    /// The broker, and the bell the app listens to: it rings when a
    /// request comes, ends, or a line is written.
    pub fn new(db: Db, launches: LaunchPages) -> (Arc<Broker>, async_channel::Receiver<()>) {
        Self::with_wait(db, launches, WAIT)
    }

    fn with_wait(
        db: Db,
        launches: LaunchPages,
        wait: Duration,
    ) -> (Arc<Broker>, async_channel::Receiver<()>) {
        let (bell, rx) = async_channel::bounded(1);
        let broker = Broker {
            db,
            launches,
            state: Mutex::default(),
            turn: Condvar::new(),
            bell,
            wait,
        };
        (Arc::new(broker), rx)
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|p| p.into_inner())
    }

    fn ring(&self) {
        // Full: the app has not looked yet, and will see this too.
        let _ = self.bell.try_send(());
    }

    // ---- the app's side ----

    /// The vault was unlocked. Only a [`Weak`] is kept.
    pub fn unlocked(&self, vault: &Arc<UnlockedVault>) {
        self.lock().vault = Arc::downgrade(vault);
        self.ring();
    }

    /// The vault locked: every answer that outlived its request ends.
    pub fn locked(&self) {
        let mut s = self.lock();
        s.vault = Weak::new();
        s.allowed.clear();
        s.sign_ins.clear();
        // An answer its thread has not picked up yet is void: the person
        // is asked to unlock, then to answer.
        for p in &mut s.pending {
            if p.answer != Some(Answer::Deny) {
                p.answer = None;
            }
        }
        drop(s);
        self.ring();
    }

    pub fn take_news(&self) -> News {
        std::mem::take(&mut self.lock().news)
    }

    /// The requests, oldest first: those that wait, and those the person
    /// has not dismissed since they timed out.
    pub fn asks(&self) -> Vec<Ask> {
        self.lock()
            .pending
            .iter()
            .filter(|p| p.answer.is_none())
            .map(|p| p.ask.clone())
            .collect()
    }

    /// Whether a request waits for the person.
    pub fn waits(&self) -> bool {
        self.lock()
            .pending
            .iter()
            .any(|p| p.answer.is_none() && !p.ask.timed_out)
    }

    /// The person's answer to a request. `false` when it no longer waits,
    /// or cannot be allowed now (the vault locked, or "for this session"
    /// where it is not offered). The caller has checked that the person
    /// saw the request (the bar's 600 ms).
    pub fn answer(&self, id: u64, answer: Answer) -> bool {
        let mut s = self.lock();
        let unlocked = s.vault.strong_count() > 0;
        let Some(p) = s
            .pending
            .iter_mut()
            .find(|p| p.ask.id == id && !p.ask.timed_out && p.answer.is_none())
        else {
            return false;
        };
        match answer {
            Answer::Deny => {}
            _ if !unlocked => return false,
            Answer::AllowSession if !p.ask.session_ok => return false,
            Answer::Allow | Answer::AllowSession => {}
        }
        p.answer = Some(answer);
        drop(s);
        self.turn.notify_all();
        self.ring();
        true
    }

    /// Takes a timed-out request off the bar.
    pub fn dismiss(&self, id: u64) {
        self.lock()
            .pending
            .retain(|p| p.ask.id != id || !p.ask.timed_out);
        self.ring();
    }

    /// The sessions allowed to use `entry` now.
    pub fn allowances(&self, entry: VaultEntryId) -> Vec<Allowance> {
        self.lock()
            .allowed
            .iter()
            .filter(|a| a.entry == entry)
            .cloned()
            .collect()
    }

    /// "Revoke": that session asks again.
    pub fn revoke(&self, allowance: &Allowance) {
        let mut s = self.lock();
        s.allowed.retain(|a| a != allowance);
        s.sign_ins
            .retain(|c| c.entry != allowance.entry || c.session != allowance.session);
        drop(s);
        self.ring();
    }

    /// The person changed the entry's access, or put it in the trash:
    /// nothing allowed before holds.
    pub fn access_changed(&self, entry: VaultEntryId) {
        let mut s = self.lock();
        s.allowed.retain(|a| a.entry != entry);
        s.sign_ins.retain(|c| c.entry != entry);
        drop(s);
        self.ring();
    }

    // ---- the pipe threads' side ----

    fn key(&self) -> Option<Arc<UnlockedVault>> {
        self.lock().vault.upgrade()
    }

    fn placed(&self, caller: &Caller) -> (Option<Owner>, Option<u8>) {
        let owner = caller.page.as_deref().and_then(parse_page);
        let instance = caller.launch.as_deref().and_then(|token| {
            let map = self.launches.0.lock().unwrap_or_else(|p| p.into_inner());
            map.get(token).map(|(_, n)| *n)
        });
        (owner, instance)
    }

    /// The entry as it is now, if the caller's session sees it and Claude
    /// Code may ask for `what`.
    fn entry_for(
        &self,
        caller: &Caller,
        id: VaultEntryId,
        what: VaultUse,
    ) -> Result<VaultEntry, Outcome> {
        let entries = self.entries(caller).map_err(|_| Outcome::Failed)?;
        let entry = entries
            .into_iter()
            .find(|e| e.id == id && e.shared_with_claude_code())
            .ok_or(Outcome::NotFound)?;
        if entry.allows(what) {
            Ok(entry)
        } else {
            Err(Outcome::NotAllowed)
        }
    }

    /// Puts the request on the bar and waits for the answer.
    fn wait_for_answer(&self, ask: Ask, document: String) -> Result<Answer, Outcome> {
        let id = ask.id;
        let deadline = ask.since + self.wait;
        let line = ask.caller.line.clone();
        let page = ask.owner;
        let mut s = self.lock();
        // A new request takes the place of one that timed out there.
        s.pending
            .retain(|p| !(p.ask.timed_out && p.ask.owner == page));
        s.pending.push(Pending {
            ask,
            document,
            answer: None,
        });
        s.news.asked = true;
        self.ring();
        loop {
            let Some(at) = s.pending.iter().position(|p| p.ask.id == id) else {
                return Err(Outcome::Cancelled);
            };
            if let Some(answer) = s.pending[at].answer {
                let p = s.pending.remove(at);
                self.keep(&mut s, &p, answer);
                return Ok(answer);
            }
            if line.gone() {
                s.pending.remove(at);
                self.ring();
                return Err(Outcome::Cancelled);
            }
            let now = Instant::now();
            if now >= deadline {
                s.pending[at].ask.timed_out = true;
                let locked = s.vault.strong_count() == 0;
                self.ring();
                return Err(if locked {
                    Outcome::Locked
                } else {
                    Outcome::TimedOut
                });
            }
            let look = LOOK.min(deadline - now);
            s = self
                .turn
                .wait_timeout(s, look)
                .unwrap_or_else(|p| p.into_inner())
                .0;
        }
    }

    /// Keeps what the answer covers beyond this request. Only for a caller
    /// with a session id.
    fn keep(&self, s: &mut State, p: &Pending, answer: Answer) {
        let Some(session) = p.ask.caller.claude_session.clone() else {
            return;
        };
        match (answer, &p.ask.what) {
            (Answer::AllowSession, what) => {
                let allowance = Allowance {
                    session,
                    entry: p.ask.entry,
                    what: what.what(),
                    owner: p.ask.owner,
                    instance: p.ask.instance,
                };
                if !s.allowed.contains(&allowance) {
                    s.allowed.push(allowance);
                }
            }
            (Answer::Allow, What::SignIn { browser, .. }) if !p.document.is_empty() => {
                s.sign_ins.push(SignIn {
                    session,
                    entry: p.ask.entry,
                    page: p.ask.caller.page.clone(),
                    browser: *browser,
                    document: p.document.clone(),
                    until: Instant::now() + SIGN_IN_FOR,
                });
            }
            (Answer::Allow | Answer::Deny, _) => {}
        }
    }

    /// Whether an earlier answer covers this use: the session's, or, for a
    /// fill, the same sign-in's.
    fn covered(
        &self,
        caller: &Caller,
        entry: &VaultEntry,
        what: VaultUse,
        fill: Option<&FillRequest>,
    ) -> bool {
        let Some(session) = caller.claude_session.as_deref() else {
            return false;
        };
        let mut s = self.lock();
        if s.vault.strong_count() == 0 {
            return false;
        }
        let now = Instant::now();
        s.sign_ins.retain(|c| c.until > now);
        entry.access.ask == VaultAsk::Session
            && s.allowed
                .iter()
                .any(|a| a.session == session && a.entry == entry.id && a.what == what)
            || fill.is_some_and(|f| {
                s.sign_ins.iter().any(|c| {
                    c.session == session
                        && c.entry == entry.id
                        && c.page == caller.page
                        && c.browser == f.browser
                        && c.document == f.document
                })
            })
    }

    /// Writes a line in the entry's activity; `false` when it could not be.
    fn write(
        &self,
        store: &mut Store,
        entry: VaultEntryId,
        caller: &Caller,
        line: Line,
        outcome: Outcome,
    ) -> bool {
        let (owner, instance) = self.placed(caller);
        let page = owner.and_then(|o| page_uuid(store, o));
        let written = store.add_vault_activity(
            entry,
            &NewVaultActivity {
                at: acta_core::time::now_ms(),
                actor: Author::Claude,
                action: line.action,
                outcome: Some(stored(outcome)),
                session: caller.claude_session.clone(),
                page,
                instance: instance.map(i64::from),
                target: line.target,
            },
        );
        if let Err(e) = &written {
            crate::log::line(&format!(
                "vault: an activity line was not written: {}",
                crate::workspace::err_kind(e)
            ));
        }
        let mut s = self.lock();
        s.news.activity = true;
        drop(s);
        self.ring();
        written.is_ok()
    }

    fn ask(
        &self,
        caller: &Caller,
        entry: &VaultEntry,
        what: What,
        document: String,
    ) -> Result<Outcome, Outcome> {
        let (owner, instance) = self.placed(caller);
        let session_ok = caller.claude_session.is_some()
            && entry.access.ask == VaultAsk::Session
            && what.what() != VaultUse::Run;
        let id = {
            let mut s = self.lock();
            s.next += 1;
            s.next
        };
        let ask = Ask {
            id,
            caller: caller.clone(),
            owner,
            instance,
            entry: entry.id,
            title: entry.title.clone(),
            what,
            session_ok,
            since: Instant::now(),
            timed_out: false,
        };
        match self.wait_for_answer(ask, document)? {
            Answer::Allow => Ok(Outcome::Allowed),
            Answer::AllowSession => Ok(Outcome::AllowedSession),
            Answer::Deny => Err(Outcome::Denied),
        }
    }

    /// The policy, the person's answer, then the value: see
    /// [`VaultBroker::value`]. Every end but success is recorded by the
    /// caller.
    fn fill_value(&self, req: &FillRequest) -> Result<(Given, VaultEntry), Outcome> {
        let entry = self.entry_for(&req.caller, req.entry, VaultUse::SignIn)?;
        let outcome = if self.covered(&req.caller, &entry, VaultUse::SignIn, Some(req)) {
            Outcome::AllowedEarlier
        } else {
            // One answer covers the sign-in only for a session that can be
            // told from another; else this fill alone.
            let fields = if req.caller.claude_session.is_some() {
                [FillField::Username, FillField::Password, FillField::Totp]
                    .into_iter()
                    .filter(|f| has_value(&entry, *f))
                    .collect()
            } else {
                vec![req.field]
            };
            let what = What::SignIn {
                site: site_of(&req.origin),
                browser: req.browser,
                fields,
            };
            self.ask(&req.caller, &entry, what, req.document.clone())?
        };
        // The wait can take 2 minutes: the entry as it is now decides.
        let entry = self.entry_for(&req.caller, req.entry, VaultUse::SignIn)?;
        if !entry.sites.iter().any(|s| site_matches(s, &req.origin)) {
            return Err(Outcome::WrongSite);
        }
        if !has_value(&entry, req.field) {
            return Err(Outcome::NoValue);
        }
        let key = self.key().ok_or(Outcome::Locked)?;
        let (value, valid) = {
            let store = self.db.lock();
            match req.field {
                FillField::Username => (entry.username.clone().map(SecretValue::new), None),
                FillField::Password => (
                    key.secret(&store, req.entry, &SecretField::Password)
                        .map_err(|_| Outcome::Failed)?,
                    None,
                ),
                FillField::Totp => {
                    let now = std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .unwrap_or_default()
                        .as_secs();
                    match key
                        .totp(&store, req.entry, now)
                        .map_err(|_| Outcome::Failed)?
                    {
                        Some(code) => (Some(code.code), Some(Duration::from_secs(code.remaining))),
                        None => (None, None),
                    }
                }
            }
        };
        let value = value.filter(|v| !v.is_empty()).ok_or(Outcome::NoValue)?;
        Ok((
            Given {
                value,
                outcome,
                valid,
            },
            entry,
        ))
    }

    /// The value was used: "Last used", and the auto-lock's time.
    fn used(&self, store: &mut Store, entry: VaultEntryId) {
        let _ = store.record_vault_use(entry, Author::Claude);
        self.lock().news.used = true;
        self.ring();
    }
}

#[cfg(test)]
impl Broker {
    /// As if the person had chosen "Allow for this session".
    pub fn allow_for_test(&self, session: &str, entry: VaultEntryId) {
        self.lock().allowed.push(Allowance {
            session: session.into(),
            entry,
            what: VaultUse::SignIn,
            owner: None,
            instance: None,
        });
    }
}

#[cfg(debug_assertions)]
impl Broker {
    /// Two sign-ins asked of the `vault` seed's V-1 from T-1, for captures
    /// (`ACTA_DEV_OVERLAY=vault-request`). Their values go nowhere.
    pub fn dev_ask(self: Arc<Self>) {
        for field in [FillField::Username, FillField::Password] {
            let broker = self.clone();
            std::thread::spawn(move || {
                let _ = broker.value(&FillRequest {
                    caller: Caller {
                        session: Some("T-1".into()),
                        page: Some("T-1".into()),
                        claude_session: Some(format!("dev-{field:?}")),
                        launch: None,
                        line: Default::default(),
                    },
                    entry: VaultEntryId(1),
                    field,
                    browser: 1,
                    origin: "https://github.com".into(),
                    document: "dev".into(),
                    field_name: String::new(),
                    input_type: String::new(),
                });
            });
        }
    }
}

/// A page's origin as the bar and the activity show it.
fn site_of(origin: &str) -> String {
    normalise_site(origin)
        .map(|s| site_label(&s).to_string())
        .unwrap_or_default()
}

fn fill_line(req: &FillRequest) -> Line {
    Line {
        action: VaultAction::SignIn,
        target: Some(site_of(&req.origin)).filter(|s| !s.is_empty()),
    }
}

impl VaultBroker for Broker {
    fn entries(&self, caller: &Caller) -> Result<Vec<VaultEntry>, String> {
        let store = self.db.lock();
        let place = caller
            .page
            .as_deref()
            .and_then(parse_page)
            .and_then(|o| store.place(record(o)).ok());
        store
            .vault_entries_seen_from(place)
            .map_err(|_| "Acta's vault cannot be read now; call again, or ask the user".into())
    }

    fn value(&self, req: &FillRequest) -> Result<Given, Outcome> {
        match self.fill_value(req) {
            Ok((given, _)) => {
                let mut store = self.db.lock();
                // No line, no value.
                if !self.write(
                    &mut store,
                    req.entry,
                    &req.caller,
                    fill_line(req),
                    given.outcome,
                ) {
                    return Err(Outcome::Failed);
                }
                self.used(&mut store, req.entry);
                Ok(given)
            }
            Err(o) => {
                self.audit(req, o);
                Err(o)
            }
        }
    }

    fn audit(&self, req: &FillRequest, outcome: Outcome) {
        // An entry no longer shared leaves no line: its access is off.
        if outcome == Outcome::NotFound {
            return;
        }
        let mut store = self.db.lock();
        self.write(&mut store, req.entry, &req.caller, fill_line(req), outcome);
    }

    fn opened(&self, caller: &Caller) {
        if let Some(session) = &caller.claude_session {
            *self.lock().connections.entry(session.clone()).or_default() += 1;
        }
    }

    fn closed(&self, caller: &Caller) {
        let Some(session) = &caller.claude_session else {
            return;
        };
        let mut s = self.lock();
        let left = s.connections.get_mut(session).map_or(0, |n| {
            *n = n.saturating_sub(1);
            *n
        });
        if left == 0 {
            s.connections.remove(session);
            s.allowed.retain(|a| &a.session != session);
            s.sign_ins.retain(|c| &c.session != session);
        }
        drop(s);
        self.ring();
    }
}

#[cfg(test)]
#[path = "vault_broker_tests.rs"]
mod tests;
