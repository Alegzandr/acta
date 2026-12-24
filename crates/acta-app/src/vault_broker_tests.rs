//! The broker as the pipe's threads and the app use it, over a real vault
//! in a temporary store.

use std::sync::atomic::{AtomicBool, Ordering};

use acta_browser::vault::Line as Conn;
use acta_core::model::{ContactLevel, PageReq, Status};
use acta_core::vault::{MasterPassword, VaultAccess, VaultActivity, VaultEntryPatch, VaultKind};

use super::*;

const SITE: &str = "https://github.com";
const PASSWORD: &str = "alexandre-login-password";

struct Bench {
    broker: Arc<Broker>,
    vault: Option<Arc<UnlockedVault>>,
    db: Db,
    entry: VaultEntryId,
    topic: TopicId,
    _bell: async_channel::Receiver<()>,
    _dir: tempfile::TempDir,
}

/// A login of the project, shared for sign-in, and the vault unlocked.
fn bench(wait: Duration) -> Bench {
    let (db, dir) = crate::page_state::test_support::temp_db();
    let me = Author::Human;
    let (vault, entry, topic) = {
        let mut store = db.lock();
        let vault = UnlockedVault::create(
            &mut store,
            &MasterPassword::new("alexandre-test-password".into()),
        )
        .unwrap();
        let project = store.create_project("Acta", "", me).unwrap();
        let topic = store
            .create_topic(
                acta_core::store::NewTopic {
                    project,
                    epic: None,
                    title: "Terminal".into(),
                    description: String::new(),
                    status: Status::Active,
                },
                me,
            )
            .unwrap();
        let entry = store
            .create_vault_entry(
                "GitHub",
                VaultKind::Login,
                ContactLevel::Project(project),
                me,
            )
            .unwrap();
        store
            .update_vault_entry(
                entry,
                VaultEntryPatch {
                    username: Some(Some("alexandre".into())),
                    sites: Some(vec![SITE.into()]),
                    ..Default::default()
                },
                me,
            )
            .unwrap();
        vault
            .set_secret(
                &mut store,
                entry,
                &SecretField::Password,
                Some(&SecretValue::new(PASSWORD.into())),
                me,
            )
            .unwrap();
        store
            .set_vault_access(
                entry,
                &VaultAccess {
                    on: true,
                    sign_in: true,
                    ..Default::default()
                },
            )
            .unwrap();
        (vault, entry, topic)
    };
    let (broker, bell) = Broker::with_wait(db.clone(), LaunchPages::default(), wait);
    let vault = Arc::new(vault);
    broker.unlocked(&vault);
    Bench {
        broker,
        vault: Some(vault),
        db,
        entry,
        topic,
        _bell: bell,
        _dir: dir,
    }
}

impl Bench {
    fn caller(&self, session: Option<&str>) -> Caller {
        Caller {
            session: None,
            page: Some(self.topic.to_string()),
            claude_session: session.map(str::to_owned),
            launch: None,
            line: Conn::default(),
        }
    }

    fn fill(&self, session: Option<&str>, field: FillField, document: &str) -> FillRequest {
        FillRequest {
            caller: self.caller(session),
            entry: self.entry,
            field,
            browser: 1,
            origin: SITE.into(),
            document: document.into(),
            field_name: "Password".into(),
            input_type: "password".into(),
        }
    }

    /// Asks from another thread, as the pipe does; `act` is the person,
    /// once the request is on the bar.
    fn asked(&self, req: &FillRequest, act: impl FnOnce(&Broker, Ask)) -> Result<Given, Outcome> {
        std::thread::scope(|scope| {
            let asked = scope.spawn(|| self.broker.value(req));
            let ask = loop {
                if let Some(ask) = self.broker.asks().into_iter().find(|a| !a.timed_out) {
                    break ask;
                }
                assert!(!asked.is_finished(), "answered without asking");
                std::thread::sleep(Duration::from_millis(2));
            };
            act(&self.broker, ask);
            asked.join().unwrap()
        })
    }

    fn access(&self, change: impl FnOnce(&mut VaultAccess)) {
        let mut store = self.db.lock();
        let mut access = store.vault_entry(self.entry).unwrap().access;
        change(&mut access);
        store.set_vault_access(self.entry, &access).unwrap();
    }

    /// Claude Code's lines, newest first.
    fn lines(&self) -> Vec<VaultActivity> {
        self.db
            .lock()
            .vault_activity(self.entry, PageReq::first(50))
            .unwrap()
            .items
            .into_iter()
            .filter(|a| a.actor == Author::Claude)
            .collect()
    }

    fn outcomes(&self) -> Vec<VaultOutcome> {
        self.lines().into_iter().filter_map(|a| a.outcome).collect()
    }
}

fn allow(broker: &Broker, ask: Ask) {
    assert!(broker.answer(ask.id, Answer::Allow));
}

const LONG: Duration = Duration::from_secs(20);

#[test]
fn one_answer_covers_one_sign_in_and_every_fill_is_a_line() {
    let b = bench(LONG);
    let user = b.fill(Some("s1"), FillField::Username, "doc-1");
    let given = b
        .asked(&user, |broker, ask| {
            assert_eq!(ask.title, "GitHub");
            assert_eq!(ask.owner, Some(Owner::Topic(b.topic)));
            assert!(ask.session_ok);
            let What::SignIn { site, fields, .. } = &ask.what;
            assert_eq!(site, "github.com");
            assert_eq!(*fields, [FillField::Username, FillField::Password]);
            allow(broker, ask);
        })
        .unwrap();
    assert_eq!(given.outcome, Outcome::Allowed);
    assert_eq!(given.value.expose(), "alexandre");
    // The password of the same sign-in: no second question.
    let given = b
        .broker
        .value(&b.fill(Some("s1"), FillField::Password, "doc-1"))
        .unwrap();
    assert_eq!(given.outcome, Outcome::AllowedEarlier);
    assert_eq!(given.value.expose(), PASSWORD);
    // Another document, browser or session is another sign-in.
    let mut elsewhere = b.fill(Some("s1"), FillField::Password, "doc-2");
    b.asked(&elsewhere, |br, ask| {
        assert!(br.answer(ask.id, Answer::Deny))
    })
    .err()
    .unwrap();
    elsewhere.document = "doc-1".into();
    elsewhere.browser = 2;
    b.asked(&elsewhere, |br, ask| {
        assert!(br.answer(ask.id, Answer::Deny))
    })
    .err()
    .unwrap();
    let other = b.fill(Some("s2"), FillField::Password, "doc-1");
    b.asked(&other, |br, ask| assert!(br.answer(ask.id, Answer::Deny)))
        .err()
        .unwrap();
    assert_eq!(
        b.outcomes(),
        [
            VaultOutcome::Denied,
            VaultOutcome::Denied,
            VaultOutcome::Denied,
            VaultOutcome::AllowedEarlier,
            VaultOutcome::Allowed,
        ]
    );
    let line = b.lines().pop().unwrap();
    assert_eq!(line.target.as_deref(), Some("github.com"));
    assert_eq!(line.session.as_deref(), Some("s1"));
    assert!(line.page.is_some());
    assert!(!format!("{:?}", b.lines()).contains(PASSWORD));
}

#[test]
fn allow_for_this_session_ends_with_its_last_connection_a_lock_or_a_change() {
    let b = bench(LONG);
    let caller = b.caller(Some("s1"));
    let req = |doc: &str| b.fill(Some("s1"), FillField::Password, doc);
    let for_session = |doc: &str| {
        let given = b
            .asked(&req(doc), |br, ask| {
                assert!(br.answer(ask.id, Answer::AllowSession))
            })
            .unwrap();
        assert_eq!(given.outcome, Outcome::AllowedSession);
        assert_eq!(b.broker.allowances(b.entry).len(), 1);
        let again = b.broker.value(&req("another page")).unwrap();
        assert_eq!(again.outcome, Outcome::AllowedEarlier);
    };
    b.broker.opened(&caller);
    b.broker.opened(&caller);
    for_session("a");
    b.broker.closed(&caller);
    assert_eq!(b.broker.allowances(b.entry).len(), 1, "one is still open");
    b.broker.closed(&caller);
    assert!(b.broker.allowances(b.entry).is_empty());

    for_session("b");
    b.broker.locked();
    assert!(b.broker.allowances(b.entry).is_empty());
    b.broker.unlocked(b.vault.as_ref().unwrap());

    for_session("c");
    b.broker.access_changed(b.entry);
    assert!(b.broker.allowances(b.entry).is_empty());

    for_session("d");
    let a = b.broker.allowances(b.entry).remove(0);
    b.broker.revoke(&a);
    b.asked(&req("another page"), |br, ask| {
        assert!(br.answer(ask.id, Answer::Deny))
    })
    .err()
    .unwrap();
}

#[test]
fn each_time_and_a_session_without_id_get_one_time_answers_only() {
    let b = bench(LONG);
    let nameless = b.fill(None, FillField::Username, "doc");
    let one = |req: &FillRequest, fields: usize| {
        b.asked(req, |br, ask| {
            assert!(!ask.session_ok);
            let What::SignIn { fields: f, .. } = &ask.what;
            assert_eq!(f.len(), fields);
            assert!(!br.answer(ask.id, Answer::AllowSession), "not offered");
            allow(br, ask);
        })
        .unwrap();
    };
    // Nothing tells it from another: the answer is for this fill alone.
    one(&nameless, 1);
    one(&nameless, 1);
    b.access(|a| a.ask = VaultAsk::EachTime);
    one(&b.fill(Some("s1"), FillField::Username, "doc"), 2);
    // "Each time" still covers the sign-in it answered, no other.
    assert!(
        b.broker
            .value(&b.fill(Some("s1"), FillField::Password, "doc"))
            .is_ok()
    );
    one(&b.fill(Some("s1"), FillField::Password, "other"), 2);
}

#[test]
fn nothing_is_given_while_locked_and_a_lock_voids_an_answer() {
    let mut b = bench(LONG);
    b.vault = None;
    assert!(
        b.broker.key().is_none(),
        "the broker keeps no key of its own"
    );
    let req = b.fill(Some("s1"), FillField::Password, "doc");
    b.asked(&req, |br, ask| {
        assert!(!br.answer(ask.id, Answer::Allow), "locked");
        assert!(br.answer(ask.id, Answer::Deny));
    })
    .err()
    .unwrap();
    // Nobody unlocks: the wait ends as locked, and the request stays.
    let b = bench(Duration::from_millis(60));
    b.broker.locked();
    let end = b
        .broker
        .value(&b.fill(Some("s1"), FillField::Password, "doc"));
    assert_eq!(end.err(), Some(Outcome::Locked));
    let left = b.broker.asks();
    assert!(left.len() == 1 && left[0].timed_out);
    assert!(!b.broker.answer(left[0].id, Answer::Allow));
    b.broker.dismiss(left[0].id);
    assert!(b.broker.asks().is_empty());
}

#[test]
fn what_changed_during_the_wait_decides() {
    let b = bench(LONG);
    let req = b.fill(Some("s1"), FillField::Password, "doc");
    let off = b.asked(&req, |br, ask| {
        b.access(|a| a.on = false);
        allow(br, ask);
    });
    assert_eq!(off.err(), Some(Outcome::NotFound));
    b.access(|a| a.on = true);
    let unchecked = b.asked(&b.fill(Some("s1"), FillField::Password, "2"), |br, ask| {
        b.access(|a| a.sign_in = false);
        allow(br, ask);
    });
    assert_eq!(unchecked.err(), Some(Outcome::NotAllowed));
    b.access(|a| a.sign_in = true);
    let moved = b.asked(&b.fill(Some("s1"), FillField::Password, "3"), |br, ask| {
        let patch = VaultEntryPatch {
            sites: Some(vec!["https://gitlab.com".into()]),
            ..Default::default()
        };
        b.db.lock()
            .update_vault_entry(b.entry, patch, Author::Human)
            .unwrap();
        allow(br, ask);
    });
    assert_eq!(moved.err(), Some(Outcome::WrongSite));
}

#[test]
fn an_entry_out_of_reach_or_not_shared_asks_nobody() {
    let b = bench(LONG);
    b.access(|a| a.sign_in = false);
    let req = b.fill(Some("s1"), FillField::Password, "doc");
    assert_eq!(b.broker.value(&req).err(), Some(Outcome::NotAllowed));
    b.access(|a| a.on = false);
    assert_eq!(b.broker.value(&req).err(), Some(Outcome::NotFound));
    // Another project's session does not see it.
    b.access(|a| (a.on, a.sign_in) = (true, true));
    let other =
        b.db.lock()
            .create_project("Other", "", Author::Human)
            .unwrap();
    let mut far = b.fill(Some("s1"), FillField::Password, "doc");
    far.caller.page = Some(other.to_string());
    assert_eq!(b.broker.value(&far).err(), Some(Outcome::NotFound));
    far.caller.page = None;
    assert_eq!(b.broker.value(&far).err(), Some(Outcome::NotFound));
    assert!(b.broker.asks().is_empty());
}

#[test]
fn a_session_that_goes_away_takes_its_request_with_it() {
    let b = bench(LONG);
    let there = Arc::new(AtomicBool::new(true));
    let mut req = b.fill(Some("s1"), FillField::Password, "doc");
    let seen = there.clone();
    req.caller.line = Conn::new(move || seen.load(Ordering::Relaxed));
    let end = b.asked(&req, |_, _| there.store(false, Ordering::Relaxed));
    assert_eq!(end.err(), Some(Outcome::Cancelled));
    assert!(b.broker.asks().is_empty());
    assert_eq!(b.outcomes(), [VaultOutcome::Cancelled]);
}

#[test]
fn no_line_no_value() {
    let b = bench(LONG);
    let req = b.fill(Some("s1"), FillField::Password, "doc");
    b.asked(&req, |br, ask| {
        assert!(br.answer(ask.id, Answer::AllowSession))
    })
    .unwrap();
    // The entry goes to the trash as its value is asked for: the line
    // cannot be written.
    b.db.lock()
        .delete(Record::VaultEntry(b.entry), Author::Human)
        .unwrap();
    assert!(b.broker.value(&req).is_err());
    let line = fill_line(&req);
    let mut store = b.db.lock();
    assert!(
        !b.broker
            .write(&mut store, b.entry, &req.caller, line, Outcome::Allowed)
    );
}

#[test]
fn news_say_what_happened_once() {
    let b = bench(LONG);
    let req = b.fill(Some("s1"), FillField::Password, "doc");
    b.asked(&req, |br, ask| {
        assert!(br.waits());
        allow(br, ask);
    })
    .unwrap();
    assert_eq!(
        b.broker.take_news(),
        News {
            used: true,
            activity: true,
            asked: true
        }
    );
    assert_eq!(b.broker.take_news(), News::default());
    let e = b.db.lock().vault_entry(b.entry).unwrap();
    assert_eq!(e.last_used_by, Some(Author::Claude));
}
