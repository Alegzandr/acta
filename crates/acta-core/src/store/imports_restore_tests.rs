//! An undone import in the trash: one row, restored and purged as a whole
//! (ADR 0020, 5; data.md 11, request 30, tests 6, 7, 10 and 11).

use super::*;
use crate::link_index::LinkIndex;
use crate::paths::Os;
use crate::store::trash_dates::leaves;
use crate::time::{MS_PER_DAY as DAY, now_ms};
use crate::{claude_settings, folder_path};

/// The same in random order.
#[path = "imports_order_tests.rs"]
mod order;
#[path = "imports_order_people_tests.rs"]
mod order_people;
#[path = "imports_people_tests.rs"]
mod people;

impl World {
    fn trash(&mut self) -> Vec<TrashItem> {
        self.s()
            .trash(PageReq::first(PageReq::MAX_LIMIT))
            .unwrap()
            .items
    }

    fn trash_rows(&mut self) -> Vec<TrashRow> {
        self.trash().into_iter().map(|i| i.record).collect()
    }

    fn item(&mut self, row: impl Into<TrashRow>) -> TrashItem {
        let row = row.into();
        let all = self.trash();
        all.into_iter().find(|i| i.record == row).unwrap()
    }

    fn restore(&mut self, id: ImportId) -> RestoredImport {
        assert_eq!(self.item(id).blocked(), None);
        let mut done = self.s().restore_many(&[id], H).unwrap();
        assert_eq!(done.restored, [row(id)]);
        assert!(done.refused.is_empty());
        self.whole();
        done.imports.pop().unwrap()
    }

    /// The reason the row gives before a click is the one of the click.
    fn refused(&mut self, id: ImportId) -> (Option<RestoreBlocked>, Refused) {
        let shown = self.item(id).blocked();
        let done = self.s().restore_many(&[id], H).unwrap();
        assert!(done.restored.is_empty() && done.imports.is_empty());
        assert!(self.s().import_record(id).unwrap().undone_at.is_some());
        (shown, done.refused[0].1)
    }

    fn whole(&mut self) {
        let broken = self.rows("SELECT count(*) FROM pragma_foreign_key_check");
        assert_eq!(broken, 0);
    }

    fn delete(&mut self, r: Record) {
        self.s().delete(r, H).unwrap();
    }

    fn leaves(&mut self, row: impl Into<TrashRow>, now: i64) -> Leaves {
        leaves(&self.s().conn, row, now).unwrap()
    }

    /// The maintenance of `now`, with one the day before.
    fn daily(&mut self, now: i64) -> TrashMaintenance {
        let last = (now - DAY).to_string();
        self.s()
            .conn
            .execute(
                "INSERT INTO meta (key, value) VALUES ('trash_maintenance_at', ?1)
                 ON CONFLICT (key) DO UPDATE SET value = excluded.value",
                [last],
            )
            .unwrap();
        let done = self.s().trash_maintenance(now).unwrap();
        assert!(done.failed.is_empty(), "{:?}", done.failed);
        self.whole();
        done
    }

    fn undone_at(&mut self, id: ImportId) -> i64 {
        self.s().import_record(id).unwrap().undone_at.unwrap()
    }
}

fn row(of: impl Into<TrashRow>) -> TrashRow {
    of.into()
}

fn topic(t: i64) -> Record {
    Record::Topic(TopicId(t))
}

fn epic(e: i64) -> Record {
    Record::Epic(EpicId(e))
}

// ---- the row ----

#[test]
fn an_undone_import_is_one_row() {
    let (mut w, id) = first();
    let u = w.undo(id);
    let at = w.undone_at(id);
    let all = w.trash();
    assert_eq!(all.len(), 1);
    let i = &all[0];
    assert_eq!(i.record, row(id));
    assert_eq!((i.project, i.deleted_at), (ProjectId(1), at));
    assert_eq!((i.deleted_by, i.named), (H, 0));
    assert_eq!(i.label, "csv, notes, repository");
    assert_eq!(i.leaves, Leaves::On(at + TRASH_RETENTION_MS));
    assert_eq!((&i.above, i.blocked()), (&vec![], None));
    let import = i.import.as_ref().unwrap();
    assert_eq!(import.project_title, "Harbour");
    // What the undo said, without the folder and Acta's own events.
    assert_eq!(import.records, u.records as u64);
    assert_eq!(
        import.counts,
        [
            ("project", 1),
            ("epic", 1),
            ("topic", 2),
            ("entry", 1),
            ("note", 1),
            ("memory", 1),
            ("question", 1),
            ("contact", 1)
        ]
    );
    assert!(import.separate.is_empty() && import.rebound.is_none());
    assert_eq!(w.s().import_in_trash(id).unwrap(), ImportTrash::Waiting);
}

// ---- restore ----

#[test]
fn an_import_comes_back_with_its_keys_and_its_link() {
    let (mut w, id) = first();
    let (keys, settings) = (w.keys(), std::fs::read_to_string(w.settings()).unwrap());
    let before = w.preview(id);
    for _ in 0..2 {
        w.undo(id);
        assert!(!w.settings().exists());
        let back = w.restore(id);
        assert_eq!(
            back,
            RestoredImport {
                import: id,
                records: 9,
                unlinked: None,
                values: 0,
                settings_left: false,
            }
        );
        for (table, _) in crate::store::purge::KINDS {
            let gone = format!("SELECT count(*) FROM {table} WHERE deleted_at IS NOT NULL");
            assert_eq!(w.rows(&gone), 0, "{table}");
        }
        assert_eq!(w.keys(), keys);
        assert_eq!(std::fs::read_to_string(w.settings()).unwrap(), settings);
        let repo = w.repo();
        let project = w.s().resolve_folder(&repo).unwrap().unwrap().project;
        assert_eq!(project, ProjectId(1));
        let index = LinkIndex::read(w.s().data_dir()).unwrap();
        assert!(index.matches(Os::CURRENT, &[folder_path::canonical(&repo).unwrap()]));
        let i = w.s().import_record(id).unwrap();
        assert_eq!((i.undone_at, i.undone_by), (None, None));
        assert_eq!(i.settings, ["autoMemoryEnabled"]);
        assert!(w.trash().is_empty());
        assert_eq!(w.s().import_in_trash(id).unwrap(), ImportTrash::Nothing);
        // It can be undone again, with the same numbers.
        assert_eq!(w.preview(id), before);
    }
    // Each topic says so in its timeline.
    for t in [1, 2] {
        let n = w.rows(&format!(
            "SELECT count(*) FROM entries WHERE topic_id = {t} AND event = 'restored'"
        ));
        assert_eq!(n, 2);
    }
    // The outline finds everything again.
    let source = FIRST.split_once('\n').unwrap().1;
    let dry = w.dry(source);
    assert!(dry.contains("nothing to write"), "{dry}");
}

#[test]
fn an_import_already_back_or_gone_is_told_apart() {
    let (mut w, _) = mine();
    let id = w.fill("topic \"Lights\"");
    let done = w.s().restore_many(&[id], H).unwrap();
    assert_eq!(done, RestoredMany::default());
    w.undo(id);
    w.s().trash_purge(&[id]).unwrap();
    for id in [id, ImportId(9)] {
        let done = w.s().restore_many(&[id], H).unwrap();
        assert_eq!(done.refused, [(row(id), Refused::Gone)]);
    }
}

#[test]
fn claude_code_restores_no_import() {
    let (mut w, _) = mine();
    let id = w.fill("topic \"Lights\"");
    w.undo(id);
    assert!(w.s().restore_many(&[id], Author::Claude).is_err());
    assert_eq!(w.trash_rows(), [row(id)]);
}

#[test]
fn the_values_the_undo_put_back_stay_and_are_counted() {
    let (mut w, _) = mine();
    w.fill("topic \"Lights\" · planned [n:1]\n  > From the list.");
    let next = "topic \"Dock lights\" · active [n:1]\n  > From the new list.\ntopic \"New\" [n:2]";
    let id = w.fill(next);
    w.patch(1, title("The lights of Alexandre"));
    let mut keys = w.keys();
    let u = w.undo(id);
    assert_eq!((u.values, u.values_kept), (2, 1));
    let first = w.keys();
    let back = w.restore(id);
    assert_eq!((back.records, back.values), (1, 2));
    let t = w.topic(1);
    assert_eq!(t.title, "The lights of Alexandre");
    assert_eq!(
        (t.status, t.description.as_str()),
        (Status::Planned, "From the list.")
    );
    // The key is this import's again, with the hashes of the values there.
    keys.get_mut("n:1").unwrap().2 = first["n:1"].2.clone();
    assert_eq!(w.keys(), keys);
    // So the same outline writes the two again and keeps the person's.
    let dry = w.dry(next);
    assert!(dry.contains("1 updated, 1 field kept"), "{dry}");
    // And the undo gives the key back to the first import once more.
    let u = w.undo(id);
    assert_eq!((u.records, u.values, u.values_kept), (1, 0, 1));
    assert_eq!(w.keys(), first);
}

#[test]
fn what_the_undo_made_live_stays_live_beside_the_import() {
    let (mut w, p) = mine();
    let id = ended_in_an_import(&mut w, p);
    w.undo(id);
    let back = w.restore(id);
    assert_eq!((back.records, back.values), (1, 2));
    for k in [1, 2, 3] {
        let k = w.s().kb_entry(KbId(k)).unwrap();
        assert_eq!((k.state, k.superseded_by), (KbState::Live, None));
    }
    // The text that is in two of them is a pair for the person to settle.
    let open: Vec<_> = w
        .s()
        .kb_pairs_of(KbId(1))
        .unwrap()
        .into_iter()
        .filter(|p| p.state == KbPairState::Open)
        .map(|p| (p.kind, p.other(KbId(1))))
        .collect();
    assert_eq!(open, [(KbPairKind::Duplicate, KbId(3))]);
    // Nothing of it is left to do twice.
    let u = w.undo(id);
    assert_eq!((u.records, u.edited, u.values), (1, 1, 0));
    assert_eq!(w.restore(id).values, 0);
}

#[test]
fn a_key_that_replaced_a_derived_one_is_back_in_its_place() {
    let (mut w, _) = mine();
    let old = "epic \"Storage\"\n  topic \"A\"";
    w.fill(old);
    let first = w.keys();
    let id = w.fill("epic = E-1 [notes:storage]\n  topic \"B\"");
    let keys = w.keys();
    w.undo(id);
    w.restore(id);
    assert_eq!(w.keys(), keys);
    // An outline that lacks the source key still finds the epic.
    assert!(w.dry(old).contains("nothing to write"));
    w.undo(id);
    assert_eq!(w.keys(), first);
    // Given and restored within one import too.
    let id = w.fill("epic \"Docks\"\n  topic \"C\"");
    w.part("epic = E-2 [notes:docks]", Some(id));
    let keys = w.keys();
    w.undo(id);
    w.restore(id);
    assert_eq!(w.keys(), keys);
    assert!(
        w.dry("epic \"Docks\"\n  topic \"C\"")
            .contains("nothing to write")
    );
}

/// Superseded by one part and updated by the next: its key is still the
/// first import's.
#[test]
fn a_key_met_by_a_later_part_goes_back_to_its_import() {
    let (mut w, _) = mine();
    let one = w.fill(RULE);
    let keys = w.keys();
    let two = w.fill(NEWER);
    w.s().kb_make_live(KbId(1), H).unwrap();
    w.part(&RULE.replace("any clippy", "every clippy"), Some(two));
    w.undo(two);
    assert_eq!(w.keys(), keys);
    w.undo(one);
    w.restore(one);
    w.restore(two);
}

#[test]
fn a_contact_out_of_scope_is_lifted() {
    let (mut w, p) = mine();
    let marie = w
        .s()
        .create_contact("Marie Dubois", ContactLevel::Project(p), H)
        .unwrap();
    let id = w.fill("epic \"Docks\"\n  topic \"Lights\" · report Marie Dubois");
    w.undo(id);
    let e = w.s().create_epic(p, "Mine", "", H).unwrap();
    w.s()
        .conn
        .execute(
            "UPDATE contacts SET epic_id = ?1 WHERE id = ?2",
            [e.0, marie.0],
        )
        .unwrap();
    w.restore(id);
    let level = w.s().contact(marie).unwrap().level;
    assert_eq!(level, ContactLevel::Project(p));
    assert_eq!(w.s().take_lifts().len(), 1);
}

// ---- the link ----

#[test]
fn a_folder_attached_elsewhere_stays_unlinked() {
    let (mut w, id) = first();
    let folder = w.s().import_record(id).unwrap().folder.unwrap();
    w.undo(id);
    let other = w.s().create_project("Other", "", H).unwrap();
    let repo = w.repo();
    let theirs = w.s().add_folder(Owner::Project(other), &repo, H).unwrap();
    let back = w.restore(id);
    assert_eq!((back.unlinked, back.records), (Some(other), 9));
    assert!(!back.settings_left && !w.settings().exists());
    assert_eq!(w.s().resolve_folder(&repo).unwrap().unwrap().project, other);
    // Its record is a row of its own now, though it keeps the batch.
    assert_eq!(w.batch("folders", folder.0), Some(w.uuid(id)));
    assert_eq!(w.trash_rows(), [row(Record::Folder(folder))]);
    // Undone again it is part of the import's row, and comes back once the
    // folder is free.
    let u = w.undo(id);
    assert_eq!((u.records, u.link), (9, None));
    assert_eq!(w.trash_rows(), [row(id)]);
    assert_eq!(w.item(id).import.unwrap().records, 9);
    w.delete(Record::Folder(theirs));
    assert_eq!(w.restore(id).unlinked, None);
    assert!(w.settings().exists());
    let project = w.s().resolve_folder(&repo).unwrap().unwrap().project;
    assert_eq!(project, ProjectId(1));
}

#[test]
fn a_folder_left_behind_gets_time_to_be_seen() {
    let (mut w, id) = first();
    let folder = Record::Folder(w.s().import_record(id).unwrap().folder.unwrap());
    w.undo(id);
    let at = w.undone_at(id);
    w.daily(at);
    // Three days before the end.
    let sql = "UPDATE trash_dates SET purge_on = purge_on - 27 * 86400000";
    w.s().conn.execute(sql, []).unwrap();
    let other = w.s().create_project("Other", "", H).unwrap();
    let repo = w.repo();
    w.s().add_folder(Owner::Project(other), &repo, H).unwrap();
    w.restore(id);
    let now = now_ms();
    let Leaves::On(on) = w.leaves(folder, now) else {
        panic!("no date");
    };
    assert!(on >= now + TRASH_NOTICE_MS);
}

#[test]
fn a_folder_the_person_unlinked_stays_so() {
    let (mut w, id) = first();
    let folder = Record::Folder(w.s().import_record(id).unwrap().folder.unwrap());
    w.delete(folder);
    let repo = w.repo();
    claude_settings::remove(w.s(), &repo).unwrap();
    w.undo(id);
    let back = w.restore(id);
    assert_eq!((back.unlinked, back.settings_left), (None, false));
    assert!(!w.settings().exists());
    assert_eq!(w.trash_rows(), [row(folder)]);
}

#[test]
fn settings_that_cannot_be_written_are_said() {
    let (mut w, id) = first();
    w.undo(id);
    let (repo, away) = (w.repo(), w.dir.path().join("away"));
    std::fs::rename(&repo, &away).unwrap();
    assert!(w.restore(id).settings_left);
    let i = w.s().import_record(id).unwrap();
    assert!(i.undone_at.is_none() && i.settings.is_empty());
    std::fs::rename(&away, &repo).unwrap();
    // A renamed folder is followed to where its record says.
    w.undo(id);
    let moved = w.dir.path().join("home/moved");
    std::fs::rename(&repo, &moved).unwrap();
    let to = folder_path::canonical(&moved).unwrap();
    w.s()
        .conn
        .execute("UPDATE folders SET path = ?1", [&to])
        .unwrap();
    assert!(!w.restore(id).settings_left);
    assert!(moved.join(LOCAL_SETTINGS).exists());
}

#[test]
fn a_kept_auto_memory_stays_on() {
    let mut w = world();
    let id = w.fill(&FIRST.replace("· link", "· link keep-memory"));
    assert!(w.s().import_record(id).unwrap().keep_memory);
    w.undo(id);
    assert!(!w.restore(id).settings_left);
    assert!(!w.settings().exists());
}

#[test]
fn a_restore_that_fails_restores_nothing() {
    let (mut w, id) = first();
    w.undo(id);
    let r: Result<()> = w.s().atomically(|s| {
        let done = s.restore_many(&[id], H)?;
        // Not committed yet: the file waits.
        assert!(done.imports[0].settings_left);
        Err(Error::Invalid("stop".into()))
    });
    assert!(r.is_err() && !w.settings().exists());
    assert_eq!(w.trash_rows(), [row(id)]);
    assert!(w.keys().is_empty());
}

// ---- refused ----

#[test]
fn an_import_waits_for_the_one_it_adds_to() {
    let (mut w, _) = mine();
    let a = w.fill("epic \"Docks\" [e]");
    let b = w.fill("epic = [e]\n  topic \"Lights\"");
    w.undo(b);
    w.undo(a);
    let first = RestoreBlocked::First(row(a));
    assert_eq!(w.refused(b), (Some(first), Refused::ParentInTrash));
    assert_eq!(w.item(b).parent_label, None);
    let e: Error = first.into();
    assert_eq!(e.to_string(), "I-1 is in the trash; restore it first");
    // Both chosen: in the right order, whatever the order given.
    let done = w.s().restore_many(&[b, a], H).unwrap();
    assert_eq!(done.restored, [row(a), row(b)]);
    assert!(done.refused.is_empty() && w.trash().is_empty());
}

#[test]
fn an_import_waits_for_the_one_whose_values_it_changed() {
    let (mut w, _) = mine();
    let a = w.fill("topic \"Lights\" [n:1]");
    let b = w.fill("topic \"Dock lights\" [n:1]\ntopic \"Gates\" [n:2]");
    let keys = w.keys();
    w.undo(b);
    w.undo(a);
    let first = Some(RestoreBlocked::First(row(a)));
    assert_eq!(w.refused(b), (first, Refused::ParentInTrash));
    let done = w.s().restore_many(&[b, a], H).unwrap();
    assert_eq!(done.restored, [row(a), row(b)]);
    let now = w.keys();
    assert_eq!((now["n:1"].1, now["n:2"].1), (keys["n:1"].1, keys["n:2"].1));
}

#[test]
fn an_undone_import_that_left_no_row_holds_nothing_back() {
    let (mut w, _) = mine();
    // The first import's one topic is live again from a backup, so that
    // import has nothing left in the trash.
    let a = w.fill("topic \"Lights\" [n:1]");
    let next = "topic \"Dock lights\" [n:1]";
    let b = w.fill(&format!("{next}\ntopic \"New\" [n:2]"));
    w.undo(b);
    w.undo(a);
    for table in ["topics", "entries"] {
        let sql = format!(
            "UPDATE {table} SET deleted_at = NULL, deleted_batch = NULL
             WHERE deleted_batch = (SELECT uuid FROM imports WHERE id = 1)"
        );
        w.s().conn.execute(&sql, []).unwrap();
    }
    assert_eq!(w.trash_rows(), [row(b)]);
    w.restore(b);
    assert_eq!(w.keys()["n:1"].1, b.0);
    // The value is the one from before, and so is what the key knows of it.
    let dry = w.dry(next);
    assert!(dry.contains("1 updated") && !dry.contains("kept"), "{dry}");
    w.undo(b);
    assert!(w.keys().is_empty());

    // Between two others: the key goes to the one that holds it now.
    let (mut w, _) = mine();
    w.fill("topic \"Lights\" [n:1]");
    let middle = w.fill("topic \"Second name\" [n:1]");
    let last = w.fill("topic \"Third name\" [n:1]\ntopic \"Newer\" [n:3]");
    w.undo(last);
    w.undo(middle);
    let keys = w.keys();
    w.restore(last);
    assert_eq!(w.keys()["n:1"].1, last.0);
    w.undo(last);
    assert_eq!(w.keys(), keys);
}

#[test]
fn a_parent_deleted_since_comes_back_first() {
    let (mut w, p) = mine();
    w.s().create_epic(p, "Mine", "", H).unwrap();
    let id = w.fill("epic = E-1\n  topic \"Lights\"\ntopic \"Gates\"");
    w.undo(id);
    w.delete(epic(1));
    let first = Some(RestoreBlocked::First(row(epic(1))));
    assert_eq!(w.refused(id), (first, Refused::ParentInTrash));
    assert_eq!(w.item(id).parent_label.as_deref(), Some("Mine"));
    // The outermost one, when its project went too.
    w.delete(Record::Project(p));
    let first = Some(RestoreBlocked::First(row(Record::Project(p))));
    assert_eq!(w.refused(id).0, first);
    let all = [row(id), row(epic(1)), row(Record::Project(p))];
    let done = w.s().restore_many::<TrashRow>(&all, H).unwrap();
    assert_eq!(done.restored, [all[2], all[1], all[0]]);
    assert!(w.trash().is_empty());
}

#[test]
fn an_import_whose_keys_were_bound_since_is_refused_by_name() {
    let (mut w, _) = mine();
    let a = w.fill("topic \"Lights\" [n:1]");
    w.undo(a);
    let b = w.fill("topic \"Lights again\" [n:1]");
    let why = RestoreBlocked::Rebound(b);
    assert_eq!(w.refused(a), (Some(why), Refused::Rebound(b)));
    let e: Error = why.into();
    assert!(e.to_string().starts_with("I-2 has imported the same"));
    // Undone, it is out of the way; then it is the other's turn to wait.
    w.undo(b);
    w.restore(a);
    assert_eq!(w.refused(b).0, Some(RestoreBlocked::Rebound(a)));
    // A record of its own under another key is the same.
    let (mut w, p) = mine();
    w.s().create_topic(topic_of(p, None, "Mine"), H).unwrap();
    let a = w.fill("topic = T-1 [gh#1]\ntopic \"New\"");
    w.undo(a);
    let b = w.fill("topic = T-1 [gh#2]");
    assert_eq!(w.refused(a).1, Refused::Rebound(b));
}

#[test]
fn one_refused_leaves_the_others_to_come_back() {
    let (mut w, p) = mine();
    let a = w.fill("topic \"Lights\" [n:1]");
    w.undo(a);
    w.fill("topic \"Lights again\" [n:1]");
    let n = Record::Note(w.s().add_note(p, "Ask Alexandre", H).unwrap());
    w.delete(n);
    let done = w.s().restore_many(&[row(a), TrashRow::from(n)], H).unwrap();
    assert_eq!(done.restored, [row(n)]);
    assert_eq!(done.refused, [(row(a), Refused::Rebound(ImportId(2)))]);
}

/// The part's refusal, as the dry run says it.
fn no_part(w: &mut World, outline: &str, id: ImportId) {
    let dry = w.call(FillArgs {
        outline: Some(outline.into()),
        batch: Some(id.to_string()),
        ..FillArgs::default()
    });
    let why = dry.reply.unwrap_err();
    assert!(
        why.contains("I-2 is newer, and undone but still in the trash; start a new import"),
        "{why}"
    );
}

/// A part of the older import would hold what the newer one needs back, and
/// each would refuse the other's restore for good.
#[test]
fn an_import_takes_no_part_while_a_newer_one_is_in_the_trash() {
    let (mut w, _) = mine();
    let under = "epic = [e]\n  topic \"Lights\"";
    let a = w.fill("epic \"Docks\" [e]");
    let b = w.fill(under);
    w.undo(b);
    no_part(&mut w, under, a);
    // As a new import it is the usual case: undone, it is out of the way.
    let c = w.fill(under);
    assert_eq!(w.refused(b).1, Refused::Rebound(c));
    w.undo(c);
    w.restore(b);
    // Back or gone, it holds nothing back.
    w.undo(b);
    w.s().trash_purge(&[b, c]).unwrap();
    w.part(under, Some(a));

    let (mut w, _) = mine();
    let a = w.fill("topic \"Lights\"");
    let b = w.fill("topic \"Lights\" · active\ntopic \"Gates\"");
    w.undo(b);
    no_part(&mut w, "topic = T-1 [gh#1]", a);
    w.restore(b);
}

#[test]
fn an_import_that_only_updated_does_not_stop_a_part() {
    let (mut w, _) = mine();
    let a = w.fill("topic \"Lights\"");
    let b = w.fill("topic \"Lights\" · active");
    w.undo(b);
    w.part("topic = T-1 [gh#1]", Some(a));
}

/// An import given a source key stands for the derived one too: another
/// record that took it since is found by the same line.
#[test]
fn a_derived_key_never_stands_for_two_records() {
    let (mut w, _) = mine();
    let old = "topic \"Lights\"";
    let a = w.fill(old);
    w.part("topic = T-1 [gh#1]", Some(a));
    w.undo(a);
    let b = w.fill(old);
    assert_eq!(w.refused(a).1, Refused::Rebound(b));
    // The other way round, by the key that stands for it there.
    w.undo(b);
    w.restore(a);
    assert_eq!(w.refused(b).1, Refused::Rebound(a));
    w.undo(a);
    w.restore(b);
    // And where both have a source key.
    w.part("topic = T-2 [gh#2]", Some(b));
    assert_eq!(w.refused(a).1, Refused::Rebound(b));
}

// ---- the person's values ----

/// The undo gave the value back: from then on it is the person's, also
/// when it is the one the import had written.
#[test]
fn a_value_set_again_by_hand_is_not_undone_twice() {
    let status = |s| TopicPatch {
        status: Some(s),
        ..TopicPatch::default()
    };
    // Set after the restore, or while the import was undone.
    for before in [false, true] {
        let (mut w, _) = mine();
        w.fill("topic \"Lights\" [n:1]");
        let next = "topic \"Lights\" · active [n:1]\ntopic \"Gates\"";
        let id = w.fill(next);
        w.undo(id);
        if before {
            w.patch(1, status(Status::Active));
        }
        w.restore(id);
        w.patch(1, status(Status::Active));
        let u = w.undo(id);
        assert_eq!((u.values, u.values_kept), (0, 1));
        assert_eq!(w.topic(1).status, Status::Active);
    }
    // A part that writes it again is undone again, to what was there.
    let (mut w, _) = mine();
    w.fill("topic \"Lights\" [n:1]");
    let id = w.fill("topic \"Lights\" · active [n:1]\ntopic \"Gates\"");
    w.undo(id);
    w.restore(id);
    w.part("topic \"Lights\" · blocked [n:1]", Some(id));
    let u = w.undo(id);
    assert_eq!((u.values, u.values_kept), (1, 0));
    assert_eq!(w.topic(1).status, Status::Planned);
    // The same for one the person wrote while it stood.
    let (mut w, _) = mine();
    w.fill("topic \"Lights\" [n:1]");
    let id = w.fill("topic \"Lights\" · active [n:1]\ntopic \"Gates\"");
    w.patch(1, status(Status::Done));
    w.undo(id);
    w.restore(id);
    w.patch(1, status(Status::Active));
    w.undo(id);
    assert_eq!(w.topic(1).status, Status::Active);
}

/// Through a chain of undos and restores, the key knows the value that is
/// there: the next run writes it.
#[test]
fn a_value_claude_code_left_is_still_its_own() {
    let (mut w, _) = mine();
    w.fill("topic \"Lights\" [n:1]");
    let next = |s: &str, t: &str| format!("topic \"Lights\" · {s} [n:1]\ntopic \"{t}\"");
    let b = w.fill(&next("active", "B"));
    let c = w.fill(&next("blocked", "C"));
    w.undo(c);
    w.undo(b);
    w.restore(b);
    w.restore(c);
    w.undo(c);
    let dry = w.dry("topic \"Lights\" · done [n:1]");
    assert!(dry.contains("1 updated") && !dry.contains("kept"), "{dry}");

    // One that was in the trash at the undo keeps the import's value, so
    // the restored import knows it.
    let (mut w, _) = mine();
    w.fill("topic \"Lights\" [n:1]");
    let b = w.fill(&next("active", "B"));
    w.delete(topic(1));
    w.undo(b);
    w.s().restore(topic(1), H).unwrap();
    w.restore(b);
    let dry = w.dry("topic \"Lights\" · done [n:1]");
    assert!(dry.contains("1 updated") && !dry.contains("kept"), "{dry}");
    assert_eq!(w.undo(b).values, 1);
    assert_eq!(w.topic(1).status, Status::Planned);
}

// ---- a record deleted before the undo ----

/// An epic and two topics, one of them deleted before the undo.
fn one_deleted_before() -> (World, ImportId) {
    let (mut w, _) = mine();
    let id =
        w.fill("epic \"Docks\"\n  topic \"Lights\"\n    question \"How many?\"\n  topic \"Gates\"");
    w.delete(topic(1));
    w.undo(id);
    (w, id)
}

#[test]
fn a_record_deleted_before_waits_for_the_import() {
    let (mut w, id) = one_deleted_before();
    let i = w.item(topic(1));
    assert_eq!(i.above, [row(id)]);
    assert_eq!(i.blocked(), Some(RestoreBlocked::First(row(id))));
    assert_eq!(i.parent_label, None);
    let import = w.item(id).import.unwrap();
    assert_eq!((import.records, import.separate), (2, vec![row(topic(1))]));
    let e = w.s().restore(topic(1), H).unwrap_err();
    assert!(matches!(e, Error::ParentDeleted(p) if p == "I-1"));
    // The import alone leaves it in the trash.
    w.restore(id);
    assert_eq!(w.trash_rows(), [row(topic(1))]);
    assert_eq!(w.item(topic(1)).blocked(), None);
    // Its key is bound again: the import does not write it anew.
    assert_eq!(w.keys().values().filter(|k| k.0 == 1).count(), 3);

    let (mut w, id) = one_deleted_before();
    let both = [row(topic(1)), TrashRow::from(id)];
    let done = w.s().restore_many(&both, H).unwrap();
    assert_eq!(done.restored, [row(id), row(topic(1))]);
    assert!(w.trash().is_empty());
}

// ---- purge ----

/// Request 30, test 10.
#[test]
fn by_hand_an_import_goes_with_what_was_deleted_before() {
    let (mut w, id) = one_deleted_before();
    let report = w.s().trash_purge(&[id]).unwrap();
    assert_eq!(report.skipped, [(row(id), Skipped::HoldsSeparate)]);
    assert_eq!((report.total(), w.trash().len()), (0, 2));
    let both = [row(id), TrashRow::from(topic(1))];
    let report = w.s().trash_purge(&both).unwrap();
    assert!(report.skipped.is_empty());
    assert!(w.trash().is_empty());
    assert_eq!(w.s().import_in_trash(id).unwrap(), ImportTrash::Purged);
    assert_eq!(w.rows("SELECT count(*) FROM epics"), 0);
    assert_eq!(w.rows("SELECT count(*) FROM topics"), 0);
    assert_eq!(w.rows("SELECT count(*) FROM import_items"), 0);
    // The import itself stays listed, undone.
    assert!(w.s().import_record(id).unwrap().undone_at.is_some());
    w.whole();

    // That record alone may go; then the import can.
    let (mut w, id) = one_deleted_before();
    w.s().trash_purge(&[topic(1)]).unwrap();
    assert!(w.item(id).import.unwrap().separate.is_empty());
    assert!(w.s().trash_purge(&[id]).unwrap().skipped.is_empty());
    let (mut w, _) = one_deleted_before();
    assert!(w.s().trash_purge_all().unwrap().skipped.is_empty());
    assert!(w.trash().is_empty());
}

#[test]
fn by_hand_an_import_under_another_goes_with_it() {
    let (mut w, _) = mine();
    let a = w.fill("epic \"Docks\" [e]");
    let b = w.fill("epic = [e]\n  topic \"Lights\"\n  topic \"Gates\"");
    w.delete(topic(2));
    w.undo(b);
    w.undo(a);
    let mut under = w.item(a).import.unwrap().separate;
    under.sort_by_key(|r| r.record().is_some());
    assert_eq!(under, [row(b), row(topic(2))]);
    // The topic is under the first one's epic, not under what the second
    // import wrote: the first waits for both.
    let report = w.s().trash_purge(&[a, b]).unwrap();
    assert_eq!(report.skipped, [(row(a), Skipped::HoldsSeparate)]);
    assert_eq!(w.trash_rows().len(), 2);
    let both = [row(a), TrashRow::from(topic(2))];
    assert!(w.s().trash_purge(&both).unwrap().skipped.is_empty());
    assert!(w.trash().is_empty());
}

/// An import skipped takes nothing with it, so what counted on it waits.
#[test]
fn an_import_that_stays_completes_no_other() {
    let (mut w, _) = mine();
    let a = w.fill("epic \"Docks\" [e]");
    let b = w.fill("epic = [e]\n  topic \"Lights\"\n    question \"How many?\"");
    w.delete(Record::Question(QuestionId(1)));
    w.undo(b);
    w.undo(a);
    let report = w.s().trash_purge(&[a, b]).unwrap();
    assert_eq!(
        report.skipped,
        [
            (row(a), Skipped::HoldsSeparate),
            (row(b), Skipped::HoldsSeparate)
        ]
    );
    assert_eq!(report.total(), 0);
    let all = [row(a), row(b), row(Record::Question(QuestionId(1)))];
    assert!(w.s().trash_purge(&all).unwrap().skipped.is_empty());
    assert!(w.trash().is_empty());
}

/// The confirmation counts what the purge takes.
#[test]
fn a_purge_preview_knows_undone_imports() {
    let (mut w, id) = one_deleted_before();
    let only = w.s().trash_purge_preview(Some(&[row(id)])).unwrap();
    assert_eq!(only, PurgePreview::default());
    // The epic, a topic and nothing of the topic deleted on its own but
    // itself: its question went with it.
    let all = w.s().trash_purge_preview(None).unwrap();
    assert_eq!(all.chosen.len(), 2);
    assert_eq!((all.imports, all.separate), (1, 0));
    assert_eq!(all.import_counts, [("epic", 1), ("topic", 1)]);
    assert_eq!(w.trash().len(), 2, "a preview changes nothing");
    let done = w.s().trash_purge(&all.chosen).unwrap();
    assert!(done.skipped.is_empty() && w.trash().is_empty());

    // Under a project chosen alone, an undone import counts as its records.
    let (mut w, _) = one_deleted_before();
    let project = Record::Project(ProjectId(1));
    w.delete(project);
    let goes = w.s().trash_purge_preview(Some(&[row(project)])).unwrap();
    assert_eq!((goes.chosen, goes.imports), (vec![row(project)], 0));
    assert_eq!((goes.projects, goes.topics), (1, 2));
    assert_eq!(goes.separate, 3);
}

/// A row is under rows only, also one that went with an import's project.
#[test]
fn above_an_import_are_rows_only() {
    let (mut w, p) = mine();
    let e = w.s().create_epic(p, "Docks", "", H).unwrap();
    let id = w.fill(&format!("epic = {e}\n  topic \"Lights\""));
    w.undo(id);
    // The epic goes with the project: it is no row.
    w.delete(Record::Project(p));
    let project = row(Record::Project(p));
    assert_eq!(w.item(id).above, [project]);
    let done = w.s().restore_many(&[row(id), project], H).unwrap();
    assert_eq!(done.refused, []);
    assert!(w.trash().is_empty());
}

/// Undoing a merge never leaves a live contact under what went with an
/// import.
#[test]
fn a_merge_is_not_undone_under_an_undone_import() {
    let (mut w, p) = mine();
    let id = w.fill("epic \"Docks\"");
    let level = ContactLevel::Epic(p, EpicId(1));
    let from = w.s().create_contact("Alex", level, H).unwrap();
    let into = w
        .s()
        .create_contact("Alexandre", ContactLevel::All, H)
        .unwrap();
    let before = w.s().contact(into).unwrap();
    let trace = w.s().merge_contacts(from, into, H).unwrap();
    w.undo(id);
    let refused = w.s().unmerge_contacts(from, &before, &[], &trace, H);
    assert!(matches!(refused, Err(Error::NotFound(_))));
    assert_eq!(w.s().contact_any(from).unwrap().merged_into, Some(into));
    w.restore(id);
    w.s()
        .unmerge_contacts(from, &before, &[], &trace, H)
        .unwrap();
    assert!(w.s().contact(from).is_ok());
}

/// Tests 7 and 10, by date.
#[test]
fn by_date_an_import_waits_for_what_was_deleted_before() {
    let (mut w, id) = one_deleted_before();
    let at = w.undone_at(id);
    w.daily(at);
    let month = TRASH_RETENTION_MS;
    assert_eq!(w.leaves(id, at), Leaves::On(at + month));
    // The topic's date is later than the import's own.
    w.s()
        .conn
        .execute(
            "UPDATE trash_dates SET purge_on = ?1 WHERE kind = 'topic' AND record_id = 1",
            [at + month - DAY],
        )
        .unwrap();
    w.s()
        .conn
        .execute(
            "UPDATE trash_dates SET purge_on = ?1 WHERE kind <> 'topic' OR record_id <> 1",
            [at + month - 3 * DAY],
        )
        .unwrap();
    assert_eq!(w.leaves(id, at), Leaves::On(at + month - DAY));
    let now = at + month - 2 * DAY;
    let done = w.daily(now);
    assert!(done.counts.is_empty(), "{:?}", done.counts);
    assert_eq!(w.trash_rows().len(), 2);
    w.daily(at + month - DAY);
    assert!(w.trash().is_empty());
    assert_eq!(w.rows("SELECT count(*) FROM epics"), 0);
    assert_eq!(
        w.rows("SELECT count(*) FROM trash_dates WHERE kind = 'import'"),
        0
    );
}

#[test]
fn an_import_keeps_the_date_it_showed() {
    let (mut w, id) = one_deleted_before();
    let at = w.undone_at(id);
    w.daily(at);
    let shorter = at + TRASH_RETENTION_MS - 5 * DAY;
    w.s()
        .conn
        .execute(
            "UPDATE trash_dates SET purge_on = ?1 WHERE kind IN ('epic', 'import')",
            [shorter],
        )
        .unwrap();
    let shown = w.leaves(id, at);
    w.daily(at + DAY);
    // What gave it that date is deleted by hand: it goes no sooner.
    w.s().trash_purge(&[topic(1)]).unwrap();
    assert_eq!(w.leaves(id, at + DAY), shown);
}

#[test]
fn after_a_gap_an_import_leaves_a_week() {
    let (mut w, _) = mine();
    let id = w.fill("contact \"Marie Dubois\"");
    w.undo(id);
    // It holds a contact alone, which has no date of its own.
    let at = w.undone_at(id);
    w.daily(at);
    assert_eq!(w.leaves(id, at), Leaves::On(at + TRASH_RETENTION_MS));
    let now = at + 40 * DAY;
    w.s().trash_maintenance(now).unwrap();
    assert_eq!(w.leaves(id, now), Leaves::On(now + TRASH_NOTICE_MS));
    w.daily(now + TRASH_NOTICE_MS);
    assert!(w.trash().is_empty());
    assert_eq!(w.rows("SELECT count(*) FROM contacts"), 0);
}

#[test]
fn a_restored_then_undone_import_is_dated_anew() {
    let (mut w, _) = mine();
    let id = w.fill("topic \"Lights\"");
    w.undo(id);
    let at = w.undone_at(id);
    w.daily(at);
    w.restore(id);
    assert_eq!(w.rows("SELECT count(*) FROM trash_dates"), 0);
    w.undo(id);
    let again = w.undone_at(id);
    assert!(again >= at);
    assert_eq!(w.leaves(id, again), Leaves::On(again + TRASH_RETENTION_MS));
}

/// Tests 6 and 11.
#[test]
fn an_import_stays_while_something_live_is_under_it() {
    let (mut w, _) = mine();
    let id = w.fill(
        "epic \"Docks\"\n  topic \"Lights\"\n    entry progress 2026-10-02: Counted by Alexandre",
    );
    w.undo(id);
    let at = w.undone_at(id);
    w.daily(at);
    // As one an older Acta left: a live record at the deepest level.
    w.s()
        .conn
        .execute(
            "UPDATE entries SET deleted_at = NULL, deleted_batch = NULL WHERE kind <> 'system'",
            [],
        )
        .unwrap();
    assert_eq!(w.item(id).leaves, Leaves::HoldsLive);
    w.daily(at + 31 * DAY);
    assert_eq!(w.trash_rows(), [row(id)]);
    let report = w.s().trash_purge(&[id]).unwrap();
    assert_eq!(report.skipped, [(row(id), Skipped::HoldsLive)]);
    assert!(w.s().trash_purge_all().unwrap().total() == 0);
    w.restore(id);
    assert!(w.s().topic(TopicId(1)).is_ok());
}

/// Between the dialog and the confirmation (test 11).
#[test]
fn by_hand_an_import_restored_meanwhile_is_skipped() {
    let (mut w, _) = mine();
    let id = w.fill("topic \"Lights\"");
    w.undo(id);
    w.restore(id);
    let report = w.s().trash_purge(&[id]).unwrap();
    assert_eq!(report.skipped, [(row(id), Skipped::NotInTrash)]);
    assert!(w.s().topic(TopicId(1)).is_ok());
}

#[test]
fn a_contact_named_by_what_stays_takes_a_delete_of_its_own() {
    let (mut w, p) = mine();
    let id = w.fill("contact \"Marie Dubois\" [c]\ntopic \"Lights\"");
    let named = w.s().create_topic(topic_of(p, None, "Mine"), H).unwrap();
    let marie = Record::Contact(ContactId(1));
    w.s()
        .set_report_to(Record::Topic(named), Some(ContactId(1)), H)
        .unwrap();
    w.delete(Record::Topic(named));
    w.undo(id);
    assert_eq!(w.item(id).import.unwrap().records, 2);
    // It does not hold the import back.
    let report = w.s().trash_purge(&[id]).unwrap();
    assert!(report.skipped.is_empty());
    assert_eq!(report.counts, [("topic", 1), ("entry", 1)]);
    let rows = w.trash_rows();
    assert_eq!(rows.len(), 2);
    assert!(rows.contains(&row(marie)));
    assert_eq!(w.item(marie).leaves, Leaves::Named(1));
    assert_eq!(w.s().import_in_trash(id).unwrap(), ImportTrash::Purged);
    let level: i64 = w.rows("SELECT project_id FROM contacts");
    assert_eq!(level, p.0);
    w.s().restore(marie, H).unwrap();
}

/// One the person deleted before the undo, still named by the import's
/// topic: it cannot be chosen, so it does not hold the import back.
#[test]
fn a_named_contact_deleted_before_holds_nothing_back() {
    let mut w = world();
    let id = w.fill(FIRST);
    w.delete(Record::Contact(ContactId(1)));
    w.undo(id);
    let import = w.item(id).import.unwrap();
    assert!(import.separate.is_empty());
    assert_eq!(w.item(Record::Contact(ContactId(1))).named, 2);
    assert!(w.s().trash_purge(&[id]).unwrap().skipped.is_empty());
    assert!(w.trash().is_empty());
    assert_eq!(w.rows("SELECT count(*) FROM imports"), 0);
}

#[test]
fn a_container_takes_part_of_an_import_and_the_rest_comes_back() {
    let (mut w, p) = mine();
    w.s().create_epic(p, "Mine", "", H).unwrap();
    let id = w.fill("epic = E-1\n  topic \"Lights\" [n:1]\ntopic \"Gates\" [n:2]");
    let keys = w.keys();
    w.undo(id);
    w.delete(epic(1));
    let report = w.s().trash_purge(&[epic(1)]).unwrap();
    assert!(report.skipped.is_empty());
    assert_eq!(w.trash_rows(), [row(id)]);
    assert_eq!(w.item(id).import.unwrap().records, 1);
    assert_eq!(w.restore(id).records, 1);
    assert_eq!(w.keys().keys().collect::<Vec<_>>(), ["n:2"]);
    assert_eq!(w.keys()["n:2"], keys["n:2"]);
    // The import is back, and what went with the epic was its own.
    let dry = w.dry("topic \"Lights\" [n:1]");
    assert!(
        dry.contains("1 deleted for good in Acta: left out"),
        "{dry}"
    );
}

#[test]
fn a_purged_folder_is_not_linked_again() {
    let (mut w, id) = first();
    let folder = Record::Folder(w.s().import_record(id).unwrap().folder.unwrap());
    w.undo(id);
    w.s().trash_purge(&[folder]).unwrap();
    assert_eq!(w.s().import_record(id).unwrap().folder, None);
    let back = w.restore(id);
    assert_eq!(
        (back.records, back.unlinked, back.settings_left),
        (9, None, false)
    );
    assert!(!w.settings().exists());
}

/// What only updated has no row; what was purged had one.
#[test]
fn an_import_that_left_nothing_in_the_trash_was_not_deleted() {
    let (mut w, _) = mine();
    w.fill("topic \"Lights\" [n:1]");
    let id = w.fill("topic \"Dock lights\" [n:1]");
    w.undo(id);
    assert_eq!(w.s().import_in_trash(id).unwrap(), ImportTrash::Nothing);
    let id = w.fill("topic \"Gates\" [n:2]\ntopic \"Locks\" [n:3]");
    w.undo(id);
    let at = w.undone_at(id);
    w.daily(at);
    w.daily(at + TRASH_RETENTION_MS);
    assert_eq!(w.s().import_in_trash(id).unwrap(), ImportTrash::Purged);
}

/// Deleted before the undo and purged after it, it was the import's own:
/// once that one is back, a run does not write it again.
#[test]
fn what_was_purged_while_undone_is_marked_by_the_restore() {
    let (mut w, _) = mine();
    let o = "epic \"Docks\"\n  topic \"Lights\" [n:1]\n  topic \"Gates\"";
    let id = w.fill(o);
    w.part("topic = T-2 [n:2]", Some(id));
    w.delete(topic(1));
    w.delete(topic(2));
    w.undo(id);
    w.s().trash_purge(&[topic(1), topic(2)]).unwrap();
    // Undone, its keys are free.
    let new = "topic \"Lights\" [n:1]";
    assert!(w.dry(new).contains("\ncode "));
    assert!(w.s().import_purged(ProjectId(1)).unwrap().is_empty());
    w.restore(id);
    let dry = w.dry(o);
    assert!(
        dry.contains("2 deleted for good in Acta: left out"),
        "{dry}"
    );
    let hashes: Vec<String> = {
        let mut s = w
            .s()
            .conn
            .prepare("SELECT key_hash FROM import_purged")
            .unwrap();
        s.query_map([], |r| r.get(0))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap()
    };
    // Two keys, and the derived one that the second had replaced.
    assert_eq!(hashes.len(), 3);
    assert!(hashes.contains(&field_hash("n:1")));
    // Deleted before this undo: the mark stays.
    w.undo(id);
    assert!(w.dry(new).contains("deleted for good"));
}

#[test]
fn nothing_is_kept_of_an_import_purged_whole() {
    let (mut w, _) = mine();
    let id = w.fill("topic \"Lights\" [n:1]\ntopic \"Gates\" [n:2]");
    w.delete(topic(1));
    w.undo(id);
    w.s().trash_purge(&[topic(1)]).unwrap();
    assert_eq!(w.rows("SELECT count(*) FROM import_purged"), 1);
    w.s().trash_purge(&[id]).unwrap();
    assert_eq!(w.rows("SELECT count(*) FROM import_purged"), 0);
}

/// A merged contact purged meanwhile is still the one it was merged into.
#[test]
fn a_contact_purged_while_undone_is_the_one_it_was_merged_into() {
    let (mut w, p) = mine();
    let o = "contact \"Marie Dubois\" [c:1]\ntopic \"Lights\"";
    let id = w.fill(o);
    let to = ContactLevel::Project(p);
    let to = w.s().create_contact("M. Dubois", to, H).unwrap();
    w.s().merge_contacts(ContactId(1), to, H).unwrap();
    w.undo(id);
    w.s().trash_purge(&[Record::Contact(ContactId(1))]).unwrap();
    w.restore(id);
    let dry = w.dry(o);
    assert!(dry.contains(&format!("1 existing: {to}")), "{dry}");
}

/// A container the person deleted holds a part of an undone import: it goes
/// no sooner than the import shows.
#[test]
fn a_container_waits_for_the_import_it_holds_a_part_of() {
    let (mut w, p) = mine();
    w.s().create_epic(p, "Mine", "", H).unwrap();
    let id = w.fill("epic = E-1\n  topic \"Lights\"\ntopic \"Gates\"\n  question \"How many?\"");
    w.delete(Record::Question(QuestionId(1)));
    w.undo(id);
    w.delete(epic(1));
    let at = w.undone_at(id);
    w.daily(at);
    let month = TRASH_RETENTION_MS;
    let sql = format!(
        "UPDATE trash_dates SET purge_on = CASE kind WHEN 'question' THEN {} ELSE {} END",
        at + month - DAY,
        at + month - 5 * DAY
    );
    w.s().conn.execute(&sql, []).unwrap();
    let shown = Leaves::On(at + month - DAY);
    assert_eq!(w.leaves(id, at), shown);
    assert_eq!(w.leaves(epic(1), at), shown);
    let done = w.daily(at + month - 3 * DAY);
    assert!(done.counts.is_empty(), "{:?}", done.counts);
    w.daily(at + month - DAY);
    assert!(w.trash().is_empty());
}

/// Each holds a part of the other: one date, and no endless walk.
#[test]
fn two_imports_that_hold_each_other_show_one_date() {
    let (mut w, _) = mine();
    let a = w.fill("epic \"Docks\" [a]\ntopic \"Lights\"");
    let b = w.fill("epic \"Locks\" [b]\nepic = [a]\n  topic \"Gates\"");
    // The first import's topic goes under the second one's epic.
    let to = TopicPatch {
        epic: Some(Some(EpicId(2))),
        ..TopicPatch::default()
    };
    w.patch(1, to);
    w.undo(b);
    w.undo(a);
    let sql =
        "UPDATE topics SET deleted_batch = (SELECT uuid FROM imports WHERE id = 1) WHERE id = 1";
    w.s().conn.execute(sql, []).unwrap();
    let at = w.undone_at(a);
    w.daily(at);
    let later = at + TRASH_RETENTION_MS - DAY;
    let sql = "UPDATE trash_dates SET purge_on = CASE WHEN kind = 'import' AND record_id = ?1 THEN ?2 ELSE ?2 - 1000 END";
    for id in [a, b] {
        w.s().conn.execute(sql, [id.0, later]).unwrap();
        assert_eq!(w.leaves(a, at), Leaves::On(later));
        assert_eq!(w.leaves(b, at), Leaves::On(later));
    }
}

// ---- backups ----

#[test]
fn in_another_acta_it_is_ordinary_records_and_here_it_stays_whole() {
    let (mut w, _) = mine();
    let id = w.fill("epic \"Docks\"\n  topic \"Lights\"\ntopic \"Gates\"");
    w.undo(id);
    let file = w.s().export(None).unwrap();
    let mut other = open();
    other.store.import(&file, false).unwrap();
    let rows = |s: &Store| -> Vec<TrashRow> {
        let page = s.trash(PageReq::first(PageReq::MAX_LIMIT)).unwrap();
        page.items.into_iter().map(|i| i.record).collect()
    };
    let there = rows(&other.store);
    assert_eq!(there.len(), 2);
    assert!(there.contains(&row(epic(1))));
    assert!(other.store.imports(None).unwrap().is_empty());
    // Root by root.
    other.store.restore(epic(1), H).unwrap();
    assert_eq!(rows(&other.store).len(), 1);

    // Back where it came from: nothing changed, the row is whole.
    w.s().import(&file, false).unwrap();
    assert_eq!(w.trash_rows(), [row(id)]);
    // What was restored there comes back alone; the rest stays one row.
    let file = other.store.export(None).unwrap();
    w.s().import(&file, false).unwrap();
    assert!(w.s().epic(EpicId(1)).is_ok());
    assert_eq!(w.trash_rows(), [row(id)]);
    assert_eq!(w.item(id).import.unwrap().records, 1);
    assert_eq!(w.restore(id).records, 1);
    assert_eq!(w.keys().len(), 3);
}

#[test]
fn undo_restore_then_a_new_run_is_an_ordinary_update() {
    let (mut w, _) = mine();
    let a = w.fill("topic \"Lights\" · planned [n:1]");
    w.undo(a);
    w.restore(a);
    let b = w.fill("topic \"Lights\" · active [n:1]\ntopic \"Gates\" [n:2]");
    assert_eq!(w.topic(1).status, Status::Active);
    assert_eq!(w.preview(a).blocked, Some(UndoBlocked::Newer(b)));
    let u = w.undo(b);
    assert_eq!((u.records, u.values), (1, 1));
    assert_eq!(w.keys()["n:1"].1, a.0);
    w.undo(a);
    assert!(w.keys().is_empty());
}
