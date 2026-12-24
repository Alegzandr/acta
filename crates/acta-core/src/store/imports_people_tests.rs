//! People and ids over time (ADR 0020): a contact merged and then deleted
//! for good is still who it became, and an id SQLite gives again names
//! nobody the import knew. Memories that ended in one of an import too.

use super::*;

fn person(w: &mut World, p: ProjectId, name: &str) -> ContactId {
    let level = ContactLevel::Project(p);
    w.s().create_contact(name, level, H).unwrap()
}

fn merge(w: &mut World, from: ContactId, into: ContactId, purged: bool) {
    w.s().merge_contacts(from, into, H).unwrap();
    if purged {
        w.s().trash_purge(&[Record::Contact(from)]).unwrap();
        w.whole();
    }
}

fn reported(w: &mut World, t: i64) -> Option<ContactId> {
    w.topic(t).report.to.map(|c| c.id)
}

fn existing(dry: &str) -> &str {
    let (_, at) = dry.split_once("existing: ").unwrap_or_else(|| {
        panic!("no contact found again: {dry}");
    });
    at.split([')', ',']).next().unwrap()
}

#[test]
fn a_reused_contact_id_is_not_the_person_before() {
    let (mut w, p) = mine();
    w.fill("topic \"Lights\" [t:1]");
    let anna = person(&mut w, p, "Anna");
    let paul = person(&mut w, p, "Paul");
    w.fill("topic \"Lights\" · report Paul [t:1]");
    let id = w.fill("topic \"Lights\" · report Anna [t:1]");
    purge(&mut w, Record::Contact(paul));
    assert_eq!(person(&mut w, p, "Zoe"), paul);
    let u = w.undo(id);
    assert_eq!((u.values, u.values_kept), (0, 1));
    assert_eq!(reported(&mut w, 1), Some(anna));

    // The value an import wrote is not the next person with that id.
    let (mut w, p) = mine();
    person(&mut w, p, "Anna");
    let paul = person(&mut w, p, "Paul");
    w.fill("topic \"Lights\" · report Paul [t:1]");
    w.s().set_report_to(topic(1), None, H).unwrap();
    purge(&mut w, Record::Contact(paul));
    let zoe = person(&mut w, p, "Zoe");
    assert_eq!(zoe, paul);
    w.s().set_report_to(topic(1), Some(zoe), H).unwrap();
    let dry = w.dry("topic \"Lights\" · report Anna [t:1]");
    assert!(dry.contains("0 updated, 1 field kept"), "{dry}");
}

#[test]
fn the_person_from_before_is_who_they_became() {
    for purged in [false, true] {
        let (mut w, p) = mine();
        let paul = person(&mut w, p, "Paul");
        let line = person(&mut w, p, "Pauline");
        let last = person(&mut w, p, "P. Morel");
        person(&mut w, p, "Anna");
        w.fill("topic \"Lights\" · report Paul [t:1]");
        let id = w.fill("topic \"Lights\" · report Anna [t:1]\ntopic \"Gates\"");
        merge(&mut w, paul, line, purged);
        merge(&mut w, line, last, purged);
        let u = w.undo(id);
        assert_eq!((u.values, u.values_kept), (1, 0));
        assert_eq!(reported(&mut w, 1), Some(last));
        // Back already, under the new name.
        assert_eq!(w.restore(id).values, 1);
        assert_eq!(w.undo(id).values, 0);

        // Put back by hand under that name: nothing is left to do.
        let (mut w, p) = mine();
        let paul = person(&mut w, p, "Paul");
        let line = person(&mut w, p, "Pauline");
        person(&mut w, p, "Anna");
        w.fill("topic \"Lights\" · report Paul [t:1]");
        let id = w.fill("topic \"Lights\" · report Anna [t:1]");
        merge(&mut w, paul, line, purged);
        w.s().set_report_to(topic(1), Some(line), H).unwrap();
        let u = w.undo(id);
        assert_eq!((u.values, u.values_kept), (0, 0));
    }
}

#[test]
fn a_merge_alone_is_no_change_purged_or_not() {
    for purged in [false, true] {
        let (mut w, p) = mine();
        let id = w.fill("contact \"Paul\" [c:1]\ntopic \"Lights\" · report Paul [t:1]");
        let line = person(&mut w, p, "Pauline");
        merge(&mut w, ContactId(1), line, purged);
        assert_eq!(w.preview(id).edited, 0);
        // Shown as the person, by the id a click can open.
        let items = w.s().import_records(id).unwrap();
        let c = items.iter().find(|i| i.kind == ImportKind::Contact);
        let shown = if purged { line } else { ContactId(1) };
        assert_eq!(c.unwrap().record, Record::Contact(shown));
    }
}

/// The person's own contact went into the import's: it stays, whatever
/// became of what was merged on the way.
#[test]
fn a_contact_with_the_persons_own_in_it_stays_once_that_one_is_purged() {
    for purged in [false, true] {
        let (mut w, p) = mine();
        let theirs = person(&mut w, p, "M. Dubois");
        let id = w.fill("contact \"Marie\" [c:1]\ncontact \"Marie Dubois\" [c:2]\ntopic \"L\"");
        merge(&mut w, theirs, ContactId(2), purged);
        merge(&mut w, ContactId(2), ContactId(3), purged);
        let u = w.undo(id);
        assert_eq!((u.records, u.contacts_kept), (1, 1));
    }
}

#[test]
fn an_undo_releases_the_key_of_a_merged_contact_purged_since() {
    let (mut w, p) = mine();
    let a = w.fill("contact \"Bob\" [c:1]\ntopic \"One\" [t:1]");
    w.undo(a);
    let b = w.fill("contact \"Bob\" [c:1]\ntopic \"Other\" [t:9]");
    let robert = person(&mut w, p, "Robert");
    merge(&mut w, ContactId(2), robert, true);
    let shown = w.refused(a).0;
    assert_eq!(shown, Some(RestoreBlocked::Rebound(b)));
    w.undo(b);
    assert!(w.keys().is_empty());
    w.restore(a);
    w.undo(a);
    // The other comes back with its key, which still leads to the person.
    w.restore(b);
    assert_eq!(existing(&w.dry("contact \"Bob\" [c:1]")), "C-3");
}

#[test]
fn a_contact_holding_a_merged_ones_key_takes_its_own() {
    for (purged, key) in [(false, ""), (true, ""), (false, " [c:1]"), (true, " [c:1]")] {
        let (mut w, p) = mine();
        let one = w.fill(&format!("contact \"Cid\"{key}\ntopic \"One\""));
        let bob = person(&mut w, p, "Bob");
        merge(&mut w, ContactId(1), bob, purged);
        let two = w.fill("contact = C-2 [c:2]\ntopic \"Two\"");
        for o in [
            format!("contact \"Cid\"{key}"),
            "contact \"Bob\" [c:2]".into(),
        ] {
            assert_eq!(existing(&w.dry(&o)), "C-2");
        }
        w.undo(two);
        w.undo(one);
        // In any order, each on its own.
        w.restore(two);
        w.undo(two);
        w.restore(one);
        w.restore(two);
        assert_eq!(w.keys().len(), 4);
    }
}

#[test]
fn a_reused_record_id_has_no_key_of_the_one_before() {
    let (mut w, _) = mine();
    let p = w.session.project.unwrap();
    let t = w.s().create_topic(topic_of(p, None, "Old"), H).unwrap();
    w.fill("topic = T-1\n  question \"How many?\"");
    purge(&mut w, topic(t.0));
    let t = w.s().create_topic(topic_of(p, None, "New"), H).unwrap();
    assert_eq!(t, TopicId(1));
    let dry = w.dry("topic = T-1\n  question \"How many?\"");
    assert!(dry.contains("\ncode "), "{dry}");
}

#[test]
fn a_reused_memory_or_folder_id_is_not_the_one_before() {
    // K-1 is superseded by K-2 of the import, then by another K-2.
    let (mut w, p) = mine();
    w.fill(RULE);
    let id = w.fill(&format!("{NEWER}topic \"Lights\""));
    w.s().kb_make_live(KbId(1), H).unwrap();
    purge(&mut w, Record::Kb(KbId(2)));
    let two = written(&mut w, p, "Clippy", "Alexandre runs it by hand.");
    assert_eq!(two, KbId(2));
    w.s().kb_replace_with(two, &[KbId(1)], H).unwrap();
    let u = w.undo(id);
    assert_eq!((u.values, u.values_kept), (0, 1));
    assert_eq!(w.s().kb_entry(KbId(1)).unwrap().superseded_by, Some(two));

    // Nor does a history that says K-2 mean the one there now.
    let (mut w, p) = mine();
    written(&mut w, p, "Gates", "The gates open at seven.");
    let two = written(&mut w, p, "Clippy", "Alexandre runs it by hand.");
    w.s().kb_replace_with(two, &[KbId(1)], H).unwrap();
    purge(&mut w, Record::Kb(two));
    let id = w.fill(RULE);
    w.undo(id);
    w.s().kb_make_live(KbId(1), H).unwrap();
    assert_eq!(w.restore(id).values, 0);

    // A source's file is named by its folder, not by the folder's id.
    let (w, _) = first();
    let folder = Record::Folder(FolderId(1));
    let uuid = w.t.store.import_uuid(folder).unwrap();
    let v = w.t.store.file_value(1, &uuid, "RULES.md").unwrap();
    assert!(uuid.len() == 36 && v.contains(&uuid), "{v}");
}

#[test]
fn a_memory_line_that_ended_replaces_nothing() {
    let (mut w, _) = mine();
    w.fill(RULE);
    w.fill(NEWER);
    let o = "memory project \"Clippy runs with -D warnings everywhere\" · supersedes K-2 [m:1]\n  summary: CI fails on any clippy warning.\n  > The CI job runs cargo clippy with -D warnings.\n";
    let dry = w.dry(o);
    assert!(
        dry.contains("line 1: K-1 was superseded by K-2 in Acta, so it cannot supersede K-2; drop \"· supersedes\"")
            && dry.contains("no code: settle line 1"),
        "{dry}"
    );
    // The same outline run again: what it superseded is settled.
    assert!(w.dry(NEWER).ends_with("Acta already has all of it"));
    w.s()
        .kb_retire(KbId(2), None, "", &KbWriteCtx::default(), H)
        .unwrap();
    let three = "memory project \"Tides\" [m:3]\n  summary: Six hours.\n  > Read the table.\n";
    w.fill(three);
    let dry = w.dry(&NEWER.replace("K-1", "K-3"));
    assert!(dry.contains("line 1: K-2 is retired in Acta"), "{dry}");
}

/// K-1 of the person's ended in K-3 of the import, and was in the trash when
/// the import was undone.
#[test]
fn a_memory_back_alone_is_live_when_what_replaced_it_is_not() {
    let state = |w: &mut World, k| {
        let k = w.s().kb_entry(KbId(k)).unwrap();
        (k.state, k.superseded_by)
    };
    let back = |w: &mut World| w.s().restore_many(&[Record::Kb(KbId(1))], H).unwrap();
    let (mut w, p) = mine();
    let id = ended_in_an_import(&mut w, p);
    w.delete(Record::Kb(KbId(1)));
    assert_eq!(w.undo(id).values, 1);
    back(&mut w);
    assert_eq!(state(&mut w, 1), (KbState::Live, None));
    // Beside the import, as those the undo made live.
    w.restore(id);
    assert_eq!(state(&mut w, 1), (KbState::Live, None));

    // The import first: what replaced it is there.
    let (mut w, p) = mine();
    let id = ended_in_an_import(&mut w, p);
    w.delete(Record::Kb(KbId(1)));
    w.undo(id);
    w.restore(id);
    back(&mut w);
    let ended = (KbState::Superseded, Some(KbId(3)));
    assert_eq!(state(&mut w, 1), ended);

    // The import gone for good: nothing will be.
    let (mut w, p) = mine();
    let id = ended_in_an_import(&mut w, p);
    w.delete(Record::Kb(KbId(1)));
    w.undo(id);
    w.s().trash_purge(&[id]).unwrap();
    back(&mut w);
    assert_eq!(state(&mut w, 1), (KbState::Live, None));

    // One the person deleted is no reason.
    let (mut w, p) = mine();
    ended_in_an_import(&mut w, p);
    w.delete(Record::Kb(KbId(1)));
    w.delete(Record::Kb(KbId(3)));
    back(&mut w);
    assert_eq!(state(&mut w, 1), ended);
}

/// K-1 ended in one of the second import, and that in one of the first: it
/// is live nowhere once both are undone.
#[test]
fn a_memory_that_ended_through_two_imports_is_live_again() {
    let line = |t: &str, k| {
        format!("memory project \"{t}\" [{k}]\n  summary: {t}.\n  > {t}, says Alexandre.\n")
    };
    let two_imports = |w: &mut World, p| {
        written(w, p, "Large boats wait", "At the outer wall.");
        let one = w.fill(&line("Radio channel sixteen", "m:1"));
        let two = w.fill(&line("Fuel barge on Monday", "m:2"));
        w.s().kb_replace_with(KbId(3), &[KbId(1)], H).unwrap();
        w.s().kb_replace_with(KbId(2), &[KbId(3)], H).unwrap();
        assert_eq!(w.undo(two).values, 0);
        (one, two)
    };
    let (mut w, p) = mine();
    let (one, two) = two_imports(&mut w, p);
    assert_eq!(w.undo(one).values, 1);
    assert_eq!(w.s().kb_entry(KbId(1)).unwrap().state, KbState::Live);
    // Back alone, the one between is not replaced by what is in the trash.
    w.restore(two);
    assert_eq!(w.s().kb_entry(KbId(3)).unwrap().state, KbState::Live);

    // The one between deleted for good meanwhile.
    let (mut w, p) = mine();
    let (one, two) = two_imports(&mut w, p);
    w.s().trash_purge(&[two]).unwrap();
    assert_eq!(w.undo(one).values, 1);
    assert_eq!(w.s().kb_entry(KbId(1)).unwrap().state, KbState::Live);
}

#[test]
fn a_restore_does_not_fail_on_an_open_pair_with_the_trash() {
    let (mut w, p) = mine();
    let gates = "The harbour gates open at seven every single day of the week.";
    let one = written(&mut w, p, "The harbour gates open at seven", gates);
    let two = written(&mut w, p, "The harbour gates open at seven daily", gates);
    w.s().kb_recheck(two, H).unwrap();
    w.delete(Record::Kb(two));
    let id = w.fill(NEWER);
    w.undo(id);
    assert_eq!(w.restore(id).values, 1);
    // Not looked at, so not settled: it shows again with the other.
    let open = |w: &mut World| w.s().kb_pairs_of(one).unwrap()[0].state;
    assert_eq!(open(&mut w), KbPairState::Open);
    // Neither does the check of an edit by hand.
    w.s().kb_recheck(one, H).unwrap();
    assert_eq!(open(&mut w), KbPairState::Open);
}
