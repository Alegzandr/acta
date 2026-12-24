//! When things leave the trash (data.md 11, request 30). The numbers in the
//! section comments are those of its list of tests.

use super::test_support::{self, TestStore};
use super::trash_dates::leaves;
use super::*;
use crate::model::{
    AttachOwner, Attachment, ContactId, ContactLevel, EntryId, EntryKind, KbKind, NoteId, PageReq,
    QuestionId, Record, Status,
};
use crate::snapshots::SnapshotKind;
use crate::time::{MS_PER_DAY as DAY, now_ms};
use crate::vault::{MasterPassword, SecretField, SecretValue, UnlockedVault, VaultKind};

const H: Author = Author::Human;

fn setup() -> (TestStore, ProjectId) {
    let mut ts = test_support::open();
    let p = ts.store.create_project("Alexandre's site", "", H).unwrap();
    (ts, p)
}

fn topic(s: &mut Store, project: ProjectId, epic: Option<EpicId>, title: &str) -> TopicId {
    s.create_topic(
        NewTopic {
            project,
            epic,
            title: title.into(),
            description: String::new(),
            status: Status::Active,
        },
        H,
    )
    .unwrap()
}

fn entry(s: &mut Store, t: TopicId, text: &str) -> EntryId {
    s.log(
        t,
        NewEntry {
            kind: EntryKind::Progress,
            text: text.into(),
            state: None,
            status: None,
        },
        H,
    )
    .unwrap()
    .id
}

fn file(s: &mut Store, owner: AttachOwner) -> Attachment {
    let data = AttachSource::Bytes(b"plan".to_vec());
    s.attach(owner, "plan.txt", data, H, &mut |_, _| {})
        .unwrap()
}

fn question(s: &mut Store, owner: Owner, asked: Option<ContactId>) -> QuestionId {
    let q = s
        .ask(
            NewQuestion {
                owner,
                text: "Which region?".into(),
                asked_to: None,
                expected_on: None,
            },
            H,
        )
        .unwrap();
    s.conn
        .execute(
            "UPDATE questions SET asked_contact_id = ?2 WHERE id = ?1",
            rusqlite::params![q.0, asked.map(|c| c.0)],
        )
        .unwrap();
    q
}

/// A note in the trash since `at`.
fn trashed_note(s: &mut Store, p: ProjectId, at: i64) -> Record {
    let n = s.add_note(p, "Ask Alexandre", H).unwrap();
    s.delete(Record::Note(n), H).unwrap();
    deleted_at(s, "notes", n.0, at);
    Record::Note(n)
}

fn deleted_at(s: &Store, table: &str, id: i64, at: i64) {
    let n = s
        .conn
        .execute(
            &format!("UPDATE {table} SET deleted_at = ?2 WHERE id = ?1"),
            [id, at],
        )
        .unwrap();
    assert_eq!(n, 1);
}

fn run(s: &mut Store, now: i64) -> TrashMaintenance {
    let done = s.trash_maintenance(now).unwrap();
    assert!(done.failed.is_empty(), "{:?}", done.failed);
    let broken = count(s, "SELECT count(*) FROM pragma_foreign_key_check");
    assert_eq!(broken, 0, "a row names a purged one");
    done
}

/// A maintenance the day before `now`, so the one at `now` sees no gap.
fn daily(s: &Store, now: i64) {
    s.conn
        .execute(
            "INSERT INTO meta (key, value) VALUES ('trash_maintenance_at', ?1)
             ON CONFLICT (key) DO UPDATE SET value = excluded.value",
            [(now - DAY).to_string()],
        )
        .unwrap();
}

/// The maintenance of `now`, with one the day before.
fn run_daily(s: &mut Store, now: i64) -> TrashMaintenance {
    daily(s, now);
    run(s, now)
}

fn count(s: &Store, sql: &str) -> i64 {
    s.conn.query_row(sql, [], |r| r.get(0)).unwrap()
}

/// The (date, noticed) of a record, if it has one.
fn line(s: &Store, record: Record) -> Option<(i64, bool)> {
    let (kind, id) = match record {
        Record::Note(n) => ("note", n.0),
        Record::Contact(c) => ("contact", c.0),
        Record::Topic(t) => ("topic", t.0),
        other => panic!("{other}"),
    };
    s.conn
        .query_row(
            "SELECT purge_on, noticed FROM trash_dates WHERE kind = ?1 AND record_id = ?2",
            rusqlite::params![kind, id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .unwrap()
}

fn set_line(s: &Store, record: Record, on: i64) {
    let Record::Note(n) = record else { panic!() };
    s.conn
        .execute(
            "UPDATE trash_dates SET purge_on = ?2 WHERE kind = 'note' AND record_id = ?1",
            [n.0, on],
        )
        .unwrap();
}

fn at(s: &Store, record: Record, now: i64) -> Leaves {
    leaves(&s.conn, record, now).unwrap()
}

fn gone(s: &Store, record: Record) -> bool {
    let (table, id) = super::trash::table_of(record);
    count(s, &format!("SELECT count(*) FROM {table} WHERE id = {id}")) == 0
}

fn rows(s: &Store) -> Vec<Record> {
    let page = s.trash(PageReq::first(PageReq::MAX_LIMIT)).unwrap();
    page.items
        .into_iter()
        .filter_map(|i| i.record.record())
        .collect()
}

// ---- 1 and 2: the dates ----

#[test]
fn a_record_with_no_date_gets_one_the_user_can_still_act_on() {
    let (mut ts, p) = setup();
    let s = &mut ts.store;
    let now = now_ms();
    let cases = [(10, 20), (40, 30), (28, 7), (-400, 30), (0, 30)];
    let notes: Vec<(Record, i64)> = cases
        .iter()
        .map(|(ago, left)| (trashed_note(s, p, now - ago * DAY), now + left * DAY))
        .collect();
    // Before any maintenance the trash shows what it would give.
    for (r, on) in &notes {
        assert_eq!(at(s, *r, now), Leaves::On(*on));
    }
    assert_eq!(run(s, now).counts, []);
    for (r, on) in &notes {
        assert_eq!(line(s, *r), Some((*on, false)));
        assert_eq!(at(s, *r, now), Leaves::On(*on));
    }
}

#[test]
fn a_new_delete_gets_a_new_date_and_a_restore_drops_it() {
    let (mut ts, p) = setup();
    let s = &mut ts.store;
    let now = now_ms();
    let r = trashed_note(s, p, now - 10 * DAY);
    run(s, now);
    s.conn
        .execute("UPDATE trash_dates SET noticed = 1", [])
        .unwrap();
    let Record::Note(n) = r else { panic!() };
    deleted_at(s, "notes", n.0, now - DAY);
    assert_eq!(at(s, r, now), Leaves::On(now + 29 * DAY));
    run(s, now);
    assert_eq!(line(s, r), Some((now + 29 * DAY, false)));
    // A date past 30 days from now comes back to it.
    set_line(s, r, now + 300 * DAY);
    assert_eq!(at(s, r, now), Leaves::On(now + 30 * DAY));
    run(s, now);
    assert_eq!(line(s, r), Some((now + 30 * DAY, false)));
    s.restore(r, H).unwrap();
    assert_eq!(line(s, r), None);
}

// ---- 3: the notice ----

#[test]
fn after_a_gap_what_was_due_waits_a_week_once() {
    let (mut ts, p) = setup();
    let s = &mut ts.store;
    let t0 = now_ms();
    let r = trashed_note(s, p, t0);
    run(s, t0);
    let later = t0 + 40 * DAY;
    assert_eq!(run(s, later).counts, []);
    assert_eq!(line(s, r), Some((later + 7 * DAY, true)));
    // Away again past that date: it goes, it was announced once.
    assert_eq!(run(s, later + 10 * DAY).counts, [("note", 1)]);
    assert!(gone(s, r));
    assert_eq!(count(s, "SELECT count(*) FROM trash_dates"), 0);
}

#[test]
fn with_a_maintenance_yesterday_what_is_due_goes_at_once() {
    let (mut ts, p) = setup();
    let s = &mut ts.store;
    let t0 = now_ms();
    let r = trashed_note(s, p, t0);
    run(s, t0);
    assert_eq!(run_daily(s, t0 + 30 * DAY - 1).counts, []);
    assert_eq!(run_daily(s, t0 + 30 * DAY).counts, [("note", 1)]);
    assert!(gone(s, r));
}

#[test]
fn a_gap_also_covers_what_is_due_within_the_week() {
    let (mut ts, p) = setup();
    let s = &mut ts.store;
    let t0 = now_ms();
    let soon = trashed_note(s, p, t0 - 25 * DAY);
    let far = trashed_note(s, p, t0);
    // Dated five days before its natural date would allow a notice.
    run(s, t0);
    let now = t0 + 4 * DAY;
    run(s, now);
    assert_eq!(line(s, soon), Some((now + 7 * DAY, true)));
    assert_eq!(line(s, far), Some((t0 + 30 * DAY, false)));
}

#[test]
fn a_clock_set_back_then_corrected_costs_no_time() {
    let (mut ts, p) = setup();
    let s = &mut ts.store;
    let t0 = now_ms();
    let r = trashed_note(s, p, t0 - 5 * DAY);
    run(s, t0);
    assert_eq!(line(s, r), Some((t0 + 25 * DAY, false)));
    // A year back: no date is later than 30 days from that clock's now.
    let back = t0 - 365 * DAY;
    assert_eq!(run(s, back).counts, []);
    assert_eq!(line(s, r), Some((back + 30 * DAY, false)));
    // Corrected: 30 days from the delete again.
    assert_eq!(run(s, t0 + DAY).counts, []);
    assert_eq!(line(s, r), Some((t0 + 25 * DAY, false)));
    // Set back by an hour only: still a gap, a due record is not purged.
    let due = t0 + 26 * DAY;
    run_daily(s, due - 2 * DAY);
    s.conn
        .execute(
            "UPDATE meta SET value = ?1 WHERE key = 'trash_maintenance_at'",
            [(due + 3_600_000).to_string()],
        )
        .unwrap();
    assert_eq!(run(s, due).counts, []);
    assert_eq!(line(s, r), Some((due + 7 * DAY, true)));
}

#[test]
fn a_restored_snapshot_leaves_a_week_whatever_it_had_announced() {
    let (mut ts, p) = setup();
    let s = &mut ts.store;
    let now = now_ms();
    let month = now - 31 * DAY;
    let old = trashed_note(s, p, month - 10 * DAY);
    let tomorrow = trashed_note(s, p, now - 29 * DAY);
    let announced = trashed_note(s, p, month - 20 * DAY);
    run(s, month);
    set_line(s, tomorrow, now + DAY);
    set_line(s, announced, now - DAY);
    s.conn
        .execute(
            "UPDATE trash_dates SET noticed = 1 WHERE record_id = ?1",
            [super::trash::table_of(announced).1],
        )
        .unwrap();
    // Its own last maintenance was yesterday: only the restore tells.
    daily(s, now);
    let snap = s.snapshot(SnapshotKind::Daily).unwrap();
    s.trash_purge_all().unwrap();
    s.restore_snapshot(&snap.path).unwrap();
    let now = now_ms();
    assert_eq!(run(s, now).counts, []);
    for r in [old, tomorrow, announced] {
        assert_eq!(line(s, r), Some((now + 7 * DAY, true)), "{r}");
    }
    // Told once: the next day is an ordinary one.
    run(s, now + DAY);
    assert_eq!(line(s, old), Some((now + 7 * DAY, true)));
    assert_eq!(run_daily(s, now + 7 * DAY).counts, [("note", 3)]);
}

#[test]
fn a_date_already_announced_survives_a_clock_set_back() {
    let (mut ts, p) = setup();
    let s = &mut ts.store;
    let t0 = now_ms();
    let r = trashed_note(s, p, t0);
    run(s, t0);
    let away = t0 + 40 * DAY;
    run(s, away);
    assert_eq!(line(s, r), Some((away + 7 * DAY, true)));
    run(s, t0 - 3000 * DAY);
    let right = away + DAY;
    assert_eq!(run(s, right).counts, []);
    assert_eq!(line(s, r), Some((right + 7 * DAY, true)));
}

#[test]
fn a_delete_in_the_future_goes_even_when_acta_is_opened_every_third_day() {
    let (mut ts, p) = setup();
    let s = &mut ts.store;
    let t0 = now_ms();
    let far = trashed_note(s, p, t0 + 1000 * DAY);
    let absurd = trashed_note(s, p, i64::MAX - 1);
    for day in (0..45).step_by(3) {
        run(s, t0 + day * DAY);
    }
    assert!(gone(s, far) && gone(s, absurd));
}

#[test]
fn a_container_that_held_something_live_gets_a_date_before_it_goes() {
    let (mut ts, p) = setup();
    let s = &mut ts.store;
    let e = s.create_epic(p, "Launch", "", H).unwrap();
    let c = s
        .create_contact("Alexandre", ContactLevel::Epic(p, e), H)
        .unwrap();
    s.delete(Record::Epic(e), H).unwrap();
    s.conn
        .execute(
            "UPDATE contacts SET deleted_at = NULL, deleted_batch = NULL WHERE id = ?1",
            [c.0],
        )
        .unwrap();
    let t0 = now_ms();
    run(s, t0);
    let day = t0 + 60 * DAY;
    run_daily(s, day);
    assert_eq!(at(s, Record::Epic(e), day), Leaves::HoldsLive);
    s.move_contact(c, ContactLevel::All, H).unwrap();
    assert_eq!(at(s, Record::Epic(e), day), Leaves::On(day + 30 * DAY));
    assert_eq!(run_daily(s, day + DAY).counts, []);
    assert!(!gone(s, Record::Epic(e)));
    run_daily(s, day + 31 * DAY);
    assert!(gone(s, Record::Epic(e)));
}

// ---- 4: only after the daily snapshot ----

#[test]
fn no_daily_snapshot_no_purge() {
    let (mut ts, p) = setup();
    let config = ts.config();
    let r = trashed_note(&mut ts.store, p, now_ms() - 40 * DAY);
    let due = |s: &mut Store| {
        run(s, now_ms());
        daily(s, now_ms());
        set_line(s, r, now_ms() - 1);
    };
    due(&mut ts.store);
    // A file where the snapshots go: none can be taken.
    let dir = ts.dir.path().join("snapshots");
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::write(&dir, b"").unwrap();
    assert!(ts.store.snapshot_if_due().is_err());
    assert!(!gone(&ts.store, r));
    std::fs::remove_file(&dir).unwrap();
    // Opening and writing, as a hook, the CLI and the MCP server do.
    let mut other = Store::open(&config).unwrap();
    other.add_note(p, "From a hook", H).unwrap();
    assert!(!gone(&other, r));
    let done = ts.store.snapshot_if_due().unwrap().unwrap();
    assert_eq!(done.trash.counts, [("note", 1)]);
    assert!(gone(&ts.store, r));
    // One a day.
    let again = trashed_note(&mut ts.store, p, now_ms());
    due(&mut ts.store);
    set_line(&ts.store, again, now_ms() - 1);
    assert!(ts.store.snapshot_if_due().unwrap().is_none());
    assert!(!gone(&ts.store, again));
    // The snapshot taken first still holds what went.
    ts.store.restore_snapshot(&done.snapshot.path).unwrap();
    assert!(!gone(&ts.store, r));
}

#[test]
fn a_failed_maintenance_still_cleans_up_file_contents() {
    let (mut ts, p) = setup();
    let s = &mut ts.store;
    let n = s.add_note(p, "Ask Alexandre", H).unwrap();
    let a = file(s, AttachOwner::Note(n));
    s.delete(Record::Attachment(a.id), H).unwrap();
    s.conn
        .execute_batch(
            "DELETE FROM attachments;
             UPDATE attachment_blobs SET created_at = 0;
             ALTER TABLE trash_dates RENAME TO away;",
        )
        .unwrap();
    assert!(s.snapshot_if_due().is_err());
    assert_eq!(count(s, "SELECT count(*) FROM attachment_blobs"), 0);
}

/// Only the app's daily task calls it: nothing the agent or the command
/// line reaches does.
#[test]
fn nothing_the_agent_reaches_runs_the_maintenance() {
    let crates = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    let mut stack = vec![
        crates.join("acta-core").join("src").join("agent"),
        crates.join("acta-cli").join("src"),
    ];
    let mut checked = 0;
    while let Some(dir) = stack.pop() {
        for item in std::fs::read_dir(&dir).unwrap() {
            let path = item.unwrap().path();
            if path.is_dir() {
                stack.push(path);
            } else if path.extension().is_some_and(|e| e == "rs") {
                let text = std::fs::read_to_string(&path).unwrap();
                for call in ["snapshot_if_due", "trash_maintenance", "trash_purge"] {
                    assert!(!text.contains(call), "{} {call}", path.display());
                }
                checked += 1;
            }
        }
    }
    assert!(checked > 5);
}

// ---- 5: one that cannot go ----

#[test]
fn one_that_cannot_go_holds_no_other_and_goes_the_next_day() {
    // Refused as it is deleted, then only by the reference it would leave.
    for block in [
        "CREATE TRIGGER block BEFORE DELETE ON topics BEGIN SELECT RAISE(ABORT, 'held'); END;",
        "CREATE TABLE block (t INTEGER REFERENCES topics(id));
         INSERT INTO block SELECT max(id) FROM topics;",
    ] {
        let (mut ts, p) = setup();
        let s = &mut ts.store;
        let t0 = now_ms();
        let first = trashed_note(s, p, t0);
        let t = topic(s, p, None, "Hosting");
        let e = entry(s, t, "Compared three hosts.");
        s.delete(Record::Topic(t), H).unwrap();
        let last = trashed_note(s, p, t0);
        run(s, now_ms());
        s.conn.execute_batch(block).unwrap();
        let due = t0 + 31 * DAY;
        daily(s, due);
        let done = s.trash_maintenance(due).unwrap();
        assert_eq!(done.counts, [("note", 2)]);
        assert_eq!(done.failed.len(), 1);
        assert_eq!(done.failed[0].0, Record::Topic(t));
        assert!(!done.failed[0].1.contains("Hosting"));
        assert!(gone(s, first) && gone(s, last));
        // Rolled back whole.
        assert!(!gone(s, Record::Topic(t)) && !gone(s, Record::Entry(e)));
        let drop = if block.contains("TRIGGER") {
            "DROP TRIGGER block"
        } else {
            "DROP TABLE block"
        };
        s.conn.execute_batch(drop).unwrap();
        run(s, due + DAY);
        assert!(gone(s, Record::Topic(t)) && gone(s, Record::Entry(e)));
    }
}

#[test]
fn a_reference_broken_before_stops_no_purge_but_a_new_one_does() {
    let (mut ts, p) = setup();
    let s = &mut ts.store;
    let t0 = now_ms();
    s.conn
        .execute_batch(
            "PRAGMA foreign_keys = OFF;
             CREATE TABLE block (t INTEGER REFERENCES topics(id));
             INSERT INTO block VALUES (9999);
             PRAGMA foreign_keys = ON;",
        )
        .unwrap();
    let note = trashed_note(s, p, t0);
    let by_hand = trashed_note(s, p, t0);
    let held = topic(s, p, None, "Hosting");
    s.conn
        .execute("INSERT INTO block VALUES (?1)", [held.0])
        .unwrap();
    s.delete(Record::Topic(held), H).unwrap();
    assert_eq!(s.trash_purge(&[by_hand]).unwrap().total(), 1);
    assert!(s.trash_purge(&[Record::Topic(held)]).is_err());
    s.trash_maintenance(now_ms()).unwrap();
    let due = t0 + 31 * DAY;
    daily(s, due);
    let done = s.trash_maintenance(due).unwrap();
    assert!(gone(s, note) && !gone(s, Record::Topic(held)));
    assert_eq!(done.failed.len(), 1);
}

// ---- 6 and 7: containers ----

/// A project holding an epic, a topic, an entry and its file.
fn nested(s: &mut Store, p: ProjectId) -> (EpicId, TopicId, EntryId, Attachment) {
    let e = s.create_epic(p, "Launch", "", H).unwrap();
    let t = topic(s, p, Some(e), "Hosting");
    let en = entry(s, t, "Compared three hosts.");
    let a = file(s, AttachOwner::Entry(en));
    (e, t, en, a)
}

#[test]
fn a_container_stays_while_something_live_is_under_it() {
    let (mut ts, p) = setup();
    let s = &mut ts.store;
    let (e, t, en, a) = nested(s, p);
    s.delete(Record::Project(p), H).unwrap();
    s.conn
        .execute(
            "UPDATE attachments SET deleted_at = NULL, deleted_batch = NULL WHERE id = ?1",
            [a.id.0],
        )
        .unwrap();
    let t0 = now_ms();
    run(s, t0);
    let due = t0 + 31 * DAY;
    let all = [
        Record::Project(p),
        Record::Epic(e),
        Record::Topic(t),
        Record::Entry(en),
    ];
    for r in all {
        assert_eq!(at(s, r, due), Leaves::HoldsLive, "{r}");
    }
    assert_eq!(run_daily(s, due).counts, []);
    // By hand too, and it says why.
    let report = s.trash_purge_all().unwrap();
    assert_eq!(
        report.skipped,
        [(Record::Project(p).into(), Skipped::HoldsLive)]
    );
    // Restore is the way out.
    s.restore(Record::Project(p), H).unwrap();
    assert!(all.iter().all(|r| !gone(s, *r)));
    assert!(rows(s).is_empty());
}

#[test]
fn a_container_waits_for_the_latest_date_under_it_and_takes_what_is_due() {
    for which in 0..3 {
        let (mut ts, p) = setup();
        let s = &mut ts.store;
        let (e, t, en, a) = nested(s, p);
        let early = entry(s, t, "Deleted first.");
        s.delete(Record::Entry(early), H).unwrap();
        s.delete(Record::Attachment(a.id), H).unwrap();
        let container = [Record::Project(p), Record::Epic(e), Record::Topic(t)][which];
        s.delete(container, H).unwrap();
        let t0 = now_ms();
        run(s, t0);
        let dated = |s: &Store, kind: &str, id: i64, on: i64| {
            s.conn
                .execute(
                    "UPDATE trash_dates SET purge_on = ?3 WHERE kind = ?1 AND record_id = ?2",
                    rusqlite::params![kind, id, on],
                )
                .unwrap();
        };
        dated(s, "entry", early.0, t0 + 5 * DAY);
        dated(s, "attachment", a.id.0, t0 + 20 * DAY);
        s.conn
            .execute(
                "UPDATE trash_dates SET purge_on = ?1 WHERE purge_on > ?2",
                [t0 + 10 * DAY, t0 + 21 * DAY],
            )
            .unwrap();
        assert_eq!(at(s, container, t0), Leaves::On(t0 + 20 * DAY));
        // Due earlier: on its own, first.
        assert_eq!(run_daily(s, t0 + 5 * DAY).counts, [("entry", 1)]);
        assert_eq!(run_daily(s, t0 + 15 * DAY).counts, []);
        assert!(!gone(s, container));
        run_daily(s, t0 + 20 * DAY);
        assert!(gone(s, container) && gone(s, Record::Entry(en)));
        assert!(gone(s, Record::Attachment(a.id)));
    }
}

#[test]
fn a_container_keeps_the_date_it_showed_when_what_gave_it_leaves() {
    let (mut ts, p) = setup();
    let s = &mut ts.store;
    let t = topic(s, p, None, "Hosting");
    let y = entry(s, t, "Compared three hosts.");
    s.delete(Record::Entry(y), H).unwrap();
    s.delete(Record::Topic(t), H).unwrap();
    let t0 = now_ms();
    deleted_at(s, "entries", y.0, t0 - 40 * DAY);
    for table in ["topics", "entries"] {
        s.conn
            .execute(
                &format!("UPDATE {table} SET deleted_at = ?1 WHERE deleted_at > ?1"),
                [t0 - 20 * DAY],
            )
            .unwrap();
    }
    for day in 0..=12 {
        run(s, t0 + day * DAY);
    }
    let shown = Leaves::On(t0 + 30 * DAY);
    assert_eq!(at(s, Record::Topic(t), t0 + 12 * DAY), shown);
    s.trash_purge(&[Record::Entry(y)]).unwrap();
    assert_eq!(run(s, t0 + 13 * DAY).counts, []);
    assert_eq!(at(s, Record::Topic(t), t0 + 13 * DAY), shown);
}

#[test]
fn a_file_that_deletes_a_container_anew_gives_its_contents_time() {
    let (mut ts, p) = setup();
    let s = &mut ts.store;
    let mut other = copy_of(s);
    let e = s.create_epic(p, "Launch", "", H).unwrap();
    let file = s.export(None).unwrap();
    other.store.import(&file, false).unwrap();
    let t = topic(s, p, Some(e), "Only here");
    s.delete(Record::Epic(e), H).unwrap();
    let now = now_ms();
    run(s, now);
    s.conn
        .execute("UPDATE trash_dates SET purge_on = ?1", [now - DAY])
        .unwrap();
    std::thread::sleep(std::time::Duration::from_millis(5));
    let b = &mut other.store;
    let patch = EpicPatch {
        title: Some("Launch day".into()),
        ..Default::default()
    };
    b.update_epic(EpicId(1), patch, H).unwrap();
    b.delete(Record::Epic(EpicId(1)), H).unwrap();
    s.import(&b.export(None).unwrap(), false).unwrap();
    assert!(rows(s).contains(&Record::Topic(t)));
    run_daily(s, now + DAY);
    assert!(!gone(s, Record::Topic(t)));
}

// ---- 8: files ----

#[test]
fn a_file_comes_back_with_its_note_on_the_last_day() {
    let (mut ts, p) = setup();
    let s = &mut ts.store;
    let n = s.add_note(p, "Ask Alexandre", H).unwrap();
    let kept = file(s, AttachOwner::Note(n));
    let m = s.add_note(p, "Stays", H).unwrap();
    let alone = file(s, AttachOwner::Note(m));
    s.delete(Record::Attachment(alone.id), H).unwrap();
    s.delete(Record::Note(n), H).unwrap();
    let t0 = now_ms();
    run(s, t0);
    s.purge_attachments(t0 + 29 * DAY).unwrap();
    // The day before both dates: nothing went, contents included.
    assert!(!gone(s, Record::Attachment(kept.id)));
    s.restore(Record::Note(n), H).unwrap();
    let due = t0 + 30 * DAY;
    assert_eq!(run_daily(s, due).counts, [("attachment", 1)]);
    s.purge_attachments(due).unwrap();
    assert!(gone(s, Record::Attachment(alone.id)));
    let mut out = Vec::new();
    std::io::Read::read_to_end(&mut s.read_attachment(kept.id).unwrap(), &mut out).unwrap();
    assert_eq!(out, b"plan");
}

// ---- 9: contacts ----

#[test]
fn a_contact_deleted_alone_waits_until_nothing_names_it() {
    let (mut ts, p) = setup();
    let s = &mut ts.store;
    let c = s.create_contact("Alexandre", ContactLevel::All, H).unwrap();
    let r = Record::Contact(c);
    let q = question(s, Owner::Project(p), Some(c));
    s.delete(r, H).unwrap();
    let t0 = now_ms();
    run(s, t0);
    assert_eq!((at(s, r, t0), line(s, r)), (Leaves::Named(1), None));
    // A trashed record counts as a live one.
    s.delete(Record::Question(q), H).unwrap();
    run_daily(s, t0 + 29 * DAY);
    assert_eq!(at(s, r, t0), Leaves::Named(1));
    let t1 = t0 + 36 * DAY;
    assert_eq!(run_daily(s, t1).counts, [("question", 1)]);
    assert_eq!(line(s, r), None);
    // Its 30 days start when a maintenance first sees it unnamed.
    let t2 = t1 + DAY;
    run_daily(s, t2);
    assert_eq!(line(s, r), Some((t2 + 30 * DAY, false)));
    // Named again: no date.
    let again = question(s, Owner::Project(p), Some(c));
    run_daily(s, t2 + DAY);
    assert_eq!(line(s, r), None);
    s.conn
        .execute("DELETE FROM questions WHERE id = ?1", [again.0])
        .unwrap();
    let t3 = t2 + 2 * DAY;
    run_daily(s, t3);
    assert_eq!(run_daily(s, t3 + 30 * DAY).counts, [("contact", 1)]);
}

#[test]
fn a_contact_under_a_purged_project_stays_only_for_an_outside_record() {
    for trashed_outside in [false, true] {
        let (mut ts, other) = setup();
        let s = &mut ts.store;
        let p = s.create_project("Gone", "", H).unwrap();
        let inside = s
            .create_contact("Inside", ContactLevel::Project(p), H)
            .unwrap();
        let named = s
            .create_contact("Alexandre", ContactLevel::Project(p), H)
            .unwrap();
        // Deleted on its own, named only by what goes with the project.
        let alone = s
            .create_contact("Alone", ContactLevel::Project(p), H)
            .unwrap();
        question(s, Owner::Project(p), Some(inside));
        question(s, Owner::Project(p), Some(alone));
        let out = question(s, Owner::Project(other), Some(named));
        s.delete(Record::Contact(alone), H).unwrap();
        s.delete(Record::Project(p), H).unwrap();
        let t0 = now_ms();
        run(s, t0);
        let on = at(s, Record::Project(p), t0);
        assert!(matches!(on, Leaves::On(_)));
        assert_eq!(at(s, Record::Contact(alone), t0), on);
        let due = t0 + 30 * DAY;
        if trashed_outside {
            // Later than the project: it still names the contact then.
            s.delete(Record::Question(out), H).unwrap();
            deleted_at(s, "questions", out.0, t0 + 10 * DAY);
        }
        run_daily(s, due);
        assert!(gone(s, Record::Project(p)));
        assert!(gone(s, Record::Contact(inside)) && gone(s, Record::Contact(alone)));
        let kept = s.contact_any(named).unwrap();
        assert_eq!(kept.level, ContactLevel::All);
        assert!(kept.stamp.deleted_at.is_some());
        assert!(rows(s).contains(&Record::Contact(named)));
        assert_eq!(at(s, Record::Contact(named), due), Leaves::Named(1));
    }
}

// ---- 11: by hand ----

#[test]
fn by_hand_what_changed_since_the_dialog_is_skipped_with_its_reason() {
    let (mut ts, p) = setup();
    let s = &mut ts.store;
    let (e, t, ..) = nested(s, p);
    let separate = topic(s, p, Some(e), "Domain");
    s.delete(Record::Topic(separate), H).unwrap();
    s.delete(Record::Epic(e), H).unwrap();
    let lone = topic(s, p, None, "Alone");
    s.delete(Record::Topic(lone), H).unwrap();
    let back = trashed_note(s, p, now_ms());
    s.restore(back, H).unwrap();
    // The epic was given a live child meanwhile.
    s.conn
        .execute(
            "UPDATE topics SET deleted_at = NULL, deleted_batch = NULL WHERE id = ?1",
            [t.0],
        )
        .unwrap();
    let report = s
        .trash_purge(&[Record::Epic(e), Record::Topic(lone), back])
        .unwrap();
    assert_eq!(
        report.skipped,
        [
            (Record::Epic(e).into(), Skipped::HoldsLive),
            (back.into(), Skipped::NotInTrash)
        ]
    );
    assert!(gone(s, Record::Topic(lone)));
    // Without it, what was deleted separately goes too.
    s.delete(Record::Topic(t), H).unwrap();
    let report = s.trash_purge(&[Record::Epic(e)]).unwrap();
    assert_eq!(report.skipped, []);
    assert!(gone(s, Record::Topic(separate)) && gone(s, Record::Topic(t)));
}

#[test]
fn emptying_the_trash_leaves_a_container_of_live_records_and_takes_the_rest() {
    let (mut ts, p) = setup();
    let s = &mut ts.store;
    let (e, t, ..) = nested(s, p);
    s.delete(Record::Epic(e), H).unwrap();
    s.conn
        .execute(
            "UPDATE topics SET deleted_at = NULL, deleted_batch = NULL WHERE id = ?1",
            [t.0],
        )
        .unwrap();
    let note = trashed_note(s, p, now_ms());
    let report = s.trash_purge_all().unwrap();
    assert!(
        report
            .skipped
            .contains(&(Record::Epic(e).into(), Skipped::HoldsLive))
    );
    assert!(gone(s, note) && !gone(s, Record::Epic(e)) && !gone(s, Record::Topic(t)));
}

// ---- 12: imports ----

/// A second computer with everything of the first.
fn copy_of(s: &Store) -> TestStore {
    let mut b = test_support::open();
    b.store.import(&s.export(None).unwrap(), false).unwrap();
    b
}

#[test]
fn an_import_brings_back_the_parents_of_what_it_leaves_live() {
    let (mut ts, p) = setup();
    let s = &mut ts.store;
    let (e, t, ..) = nested(s, p);
    let mut other = copy_of(s);
    let b = &mut other.store;
    let (bp, be) = (b.projects().unwrap()[0].id, EpicId(1));
    assert_eq!(b.epic(be).unwrap().title, "Launch");
    let new = topic(b, bp, Some(be), "Written elsewhere");
    let title = b.topic(new).unwrap().title;

    s.delete(Record::Project(p), H).unwrap();
    let file = b.export(None).unwrap();
    let dry = s.import(&file, true).unwrap();
    assert_eq!(dry.revived, 2);
    assert_eq!(rows(s), [Record::Project(p)], "a dry run keeps nothing");
    assert_eq!(s.import(&file, false).unwrap().revived, 2);
    assert_eq!(s.project(p).unwrap().id, p);
    assert!(s.epic(e).is_ok());
    let live = count(
        s,
        &format!("SELECT count(*) FROM topics WHERE deleted_at IS NULL AND title = '{title}'"),
    );
    assert_eq!(live, 1);
    // The rest of the epic is still in the trash, and can come back.
    assert!(s.topic(t).is_err());
    assert_eq!(rows(s), [Record::Topic(t)]);
    // The same file again changes nothing.
    let again = s.import(&file, false).unwrap();
    assert_eq!((again.revived, again.lifted), (0, 0));
    assert_eq!(again.total().created + again.total().updated, 0);
    assert_eq!(rows(s), [Record::Topic(t)]);
    s.restore(Record::Topic(t), H).unwrap();
}

#[test]
fn an_entry_added_elsewhere_brings_back_its_topic_alone() {
    let (mut ts, p) = setup();
    let s = &mut ts.store;
    let t = topic(s, p, None, "Hosting");
    let old = entry(s, t, "Compared three hosts.");
    let mut other = copy_of(s);
    entry(&mut other.store, TopicId(1), "Written elsewhere.");
    s.delete(Record::Topic(t), H).unwrap();
    let file = other.store.export(None).unwrap();
    assert_eq!(s.import(&file, true).unwrap().revived, 1);
    s.import(&file, false).unwrap();
    assert!(s.topic(t).is_ok());
    assert!(rows(s).contains(&Record::Entry(old)));
    s.restore(Record::Entry(old), H).unwrap();
}

#[test]
fn a_parent_an_import_brings_back_sees_its_contact() {
    let (mut ts, p) = setup();
    let s = &mut ts.store;
    let elsewhere = s.create_project("Elsewhere", "", H).unwrap();
    let t = topic(s, p, None, "Hosting");
    let c = s
        .create_contact("Alexandre", ContactLevel::Project(p), H)
        .unwrap();
    s.set_report_to(Record::Topic(t), Some(c), H).unwrap();
    let mut other = copy_of(s);
    entry(&mut other.store, TopicId(1), "Written elsewhere.");
    s.delete(Record::Topic(t), H).unwrap();
    // Nothing live names the contact now: it may go to another project.
    s.move_contact(c, ContactLevel::Project(elsewhere), H)
        .unwrap();
    let rep = s.import(&other.store.export(None).unwrap(), false).unwrap();
    assert_eq!((rep.revived, rep.lifted), (1, 1));
    assert_eq!(s.contact(c).unwrap().level, ContactLevel::All);
}

#[test]
fn every_kind_the_file_adds_brings_back_what_holds_it() {
    let (mut ts, p) = setup();
    let s = &mut ts.store;
    let (e, t, en, _) = nested(s, p);
    let n = s.add_note(p, "Ask Alexandre", H).unwrap();
    // Each adds one record on the other computer: ids are the same there.
    type Add = fn(&mut Store, ProjectId, EpicId, EntryId, NoteId);
    let adds: [(Add, i64); 5] = [
        (|s, _, _, _, n| drop(file(s, AttachOwner::Note(n))), 2),
        (|s, _, _, en, _| drop(file(s, AttachOwner::Entry(en))), 4),
        (
            |s, p, e, _, _| {
                s.create_contact("Marie", ContactLevel::Epic(p, e), H)
                    .unwrap();
            },
            2,
        ),
        (
            |s, _, e, _, _| {
                s.add_transcript(
                    NewTranscript {
                        owner: Owner::Epic(e),
                        title: "Kick-off".into(),
                        met_on: None,
                        source: String::new(),
                        text: "Alexandre: hello".into(),
                        participants: vec![],
                    },
                    H,
                )
                .unwrap();
            },
            2,
        ),
        (
            |s, p, e, _, _| {
                let master = MasterPassword::new("correct horse Alexandre battery".to_owned());
                UnlockedVault::create(s, &master).unwrap();
                s.create_vault_entry("npm", VaultKind::ApiToken, ContactLevel::Epic(p, e), H)
                    .unwrap();
            },
            2,
        ),
    ];
    for (i, (add, revived)) in adds.into_iter().enumerate() {
        let mut other = copy_of(s);
        let ids = |s: &Store| {
            [
                "SELECT max(id) FROM epics",
                "SELECT id FROM entries WHERE kind = 'progress' LIMIT 1",
                "SELECT max(id) FROM notes",
            ]
            .map(|sql| count(s, sql))
        };
        let b = &mut other.store;
        let [be, ben, bn] = ids(b);
        let bp = b.projects().unwrap()[0].id;
        add(b, bp, EpicId(be), EntryId(ben), NoteId(bn));
        let file = b.export(None).unwrap();
        s.delete(Record::Project(p), H).unwrap();
        assert_eq!(s.import(&file, false).unwrap().revived, revived, "{i}");
        assert!(s.project(p).is_ok());
        for r in [
            Record::Epic(e),
            Record::Topic(t),
            Record::Entry(en),
            Record::Note(n),
        ] {
            if rows(s).contains(&r) {
                s.restore(r, H).unwrap();
            }
        }
        assert!(s.epic(e).is_ok() && s.topic(t).is_ok() && s.note(n).is_ok());
    }
}

#[test]
fn what_an_import_leaves_in_the_trash_gets_time_to_be_seen() {
    let (mut ts, p) = setup();
    let s = &mut ts.store;
    let (e, t, ..) = nested(s, p);
    let mut other = copy_of(s);
    let bp = other.store.projects().unwrap()[0].id;
    topic(&mut other.store, bp, Some(EpicId(1)), "Written elsewhere");
    s.delete(Record::Epic(e), H).unwrap();
    let now = now_ms();
    run(s, now);
    // Its epic waited for something else while its own date passed.
    s.conn
        .execute("UPDATE trash_dates SET purge_on = ?1", [now - DAY])
        .unwrap();
    s.import(&other.store.export(None).unwrap(), false).unwrap();
    assert_eq!(rows(s), [Record::Topic(t)]);
    assert_eq!(run_daily(s, now + DAY).counts, []);
    assert!(!gone(s, Record::Topic(t)));
}

// ---- 13: the vault ----

#[test]
fn a_vault_entry_goes_with_its_sealed_values_while_locked() {
    let mut ts = test_support::open();
    let s = &mut ts.store;
    let master = MasterPassword::new("correct horse Alexandre battery".to_owned());
    let vault = UnlockedVault::create(s, &master).unwrap();
    let a = s
        .create_vault_entry("npm token", VaultKind::ApiToken, ContactLevel::All, H)
        .unwrap();
    vault
        .set_secret(
            s,
            a,
            &SecretField::Password,
            Some(&SecretValue::new("npm_Alexandre".to_owned())),
            H,
        )
        .unwrap();
    drop(vault);
    assert_eq!(count(s, "SELECT count(*) FROM vault_secrets"), 1);
    s.delete(Record::VaultEntry(a), H).unwrap();
    let t0 = now_ms();
    run(s, t0);
    assert_eq!(run_daily(s, t0 + 30 * DAY).counts, [("vault_entry", 1)]);
    for table in ["vault_entries", "vault_secrets", "vault_activity"] {
        assert_eq!(count(s, &format!("SELECT count(*) FROM {table}")), 0);
    }
}

// ---- restoring several ----

#[test]
fn several_come_back_parents_first_and_the_refused_say_why() {
    let (mut ts, p) = setup();
    let s = &mut ts.store;
    let (e, t, ..) = nested(s, p);
    s.delete(Record::Topic(t), H).unwrap();
    s.delete(Record::Epic(e), H).unwrap();
    let other = s.create_epic(p, "Kitchen", "", H).unwrap();
    let held = topic(s, p, Some(other), "Held");
    s.delete(Record::Topic(held), H).unwrap();
    s.delete(Record::Epic(other), H).unwrap();
    let from = s.create_contact("Alex", ContactLevel::All, H).unwrap();
    let into = s.create_contact("Alexandre", ContactLevel::All, H).unwrap();
    s.merge_contacts(from, into, H).unwrap();
    let live = Record::Project(p);
    let missing = Record::Note(NoteId(999));

    let row = s.trash(PageReq::first(PageReq::MAX_LIMIT)).unwrap();
    let row = row
        .items
        .iter()
        .find(|i| i.record == Record::Topic(held))
        .unwrap();
    assert_eq!(row.above, [Record::Epic(other)]);
    assert_eq!(row.parent_label.as_deref(), Some("Kitchen"));

    let done = s
        .restore_many(
            &[
                Record::Topic(t),
                Record::Topic(held),
                Record::Epic(e),
                Record::Contact(from),
                live,
                missing,
            ],
            H,
        )
        .unwrap();
    assert_eq!(done.restored, [Record::Epic(e), Record::Topic(t)]);
    assert_eq!(
        done.refused,
        [
            (Record::Topic(held).into(), Refused::ParentInTrash),
            (Record::Contact(from).into(), Refused::Merged),
            (missing.into(), Refused::Gone)
        ]
    );
    assert!(rows(s).contains(&Record::Topic(held)));
}

#[test]
fn a_restore_names_the_outermost_parent_in_the_trash() {
    let (mut ts, p) = setup();
    let s = &mut ts.store;
    let (e, t, en, _) = nested(s, p);
    s.delete(Record::Entry(en), H).unwrap();
    s.delete(Record::Topic(t), H).unwrap();
    s.delete(Record::Epic(e), H).unwrap();
    match s.restore(Record::Entry(en), H) {
        Err(Error::ParentDeleted(what)) => assert_eq!(what, e.to_string()),
        other => panic!("{other:?}"),
    }
    let k = s
        .kb_create(
            NewKb {
                owner: Owner::Project(p),
                kind: KbKind::Memory,
                title: "Host".into(),
                summary: "One line.".into(),
                body: "Body.".into(),
                from_file: false,
            },
            H,
        )
        .unwrap();
    s.delete(Record::Kb(k), H).unwrap();
    s.restore(Record::Kb(k), H).unwrap();
}

/// What the confirmation counts is what the purge takes, contacts included.
#[test]
fn a_purge_preview_says_what_the_purge_takes() {
    let (mut ts, p) = setup();
    let s = &mut ts.store;
    let level = ContactLevel::Project(p);
    let inner = s.create_contact("Alexandre", level, H).unwrap();
    let outer = s.create_contact("Alexandre Martin", level, H).unwrap();
    let a = topic(s, p, None, "A");
    let b = topic(s, p, None, "B");
    s.set_report_to(Record::Topic(a), Some(inner), H).unwrap();
    s.set_report_to(Record::Topic(b), Some(outer), H).unwrap();
    let (inner, outer) = (Record::Contact(inner), Record::Contact(outer));
    for r in [inner, outer, Record::Topic(a)] {
        s.delete(r, H).unwrap();
    }
    // Emptying takes the topic, and the contact only it names. The other
    // one is named by a live topic.
    let all = s.trash_purge_preview(None).unwrap();
    assert_eq!(all.chosen.len(), 2);
    assert!(all.chosen.contains(&Record::Topic(a).into()) && all.chosen.contains(&inner.into()));
    assert_eq!(all.separate, 0);
    // Alone, a named contact stays.
    let alone = s.trash_purge_preview(Some(&[inner.into()])).unwrap();
    assert_eq!(alone, PurgePreview::default());

    s.delete(Record::Project(p), H).unwrap();
    let project = [TrashRow::Record(Record::Project(p))];
    let goes = s.trash_purge_preview(Some(&project)).unwrap();
    assert_eq!(goes.chosen, project);
    assert_eq!((goes.projects, goes.topics, goes.notes), (1, 2, 0));
    // Topic A and both contacts; B went with the project.
    assert_eq!(goes.separate, 3);
    let left = |s: &Store| s.trash(PageReq::first(50)).unwrap().total;
    assert_eq!(left(s), 4, "a preview changes nothing");
    s.trash_purge(&project).unwrap();
    assert_eq!(left(s), 0);
}

/// A parent that went with its own parent has no row: it is not what to
/// restore first, nor missing from a selection.
#[test]
fn a_row_is_under_rows_only() {
    let (mut ts, p) = setup();
    let s = &mut ts.store;
    let (e, t, ..) = nested(s, p);
    s.delete(Record::Topic(t), H).unwrap();
    s.delete(Record::Project(p), H).unwrap();
    let page = s.trash(PageReq::first(50)).unwrap();
    let row = page.items.iter().find(|i| i.record == Record::Topic(t));
    assert_eq!(row.unwrap().above, [Record::Project(p)]);
    let both = [Record::Topic(t), Record::Project(p)];
    assert_eq!(s.restore_many(&both, H).unwrap().refused, []);
    assert!(s.epic(e).is_ok() && s.topic(t).is_ok());
}
