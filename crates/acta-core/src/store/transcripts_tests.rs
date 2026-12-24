//! Meeting transcripts in the store (ADR 0016).

use super::test_support::{TestStore, open};
use super::*;
use crate::date::Date;
use crate::model::*;

const H: Author = Author::Human;
const C: Author = Author::Claude;

const TEXT: &str = "[00:00:03] Alexandre Martin: We ship the export on the 15th.\n\
[00:00:09] Marie Dubois: Legal must confirm the licence wording.\n\
[00:01:02] Alexandre Martin: Marie, can you ask them by Friday?";

struct Fixture {
    t: TestStore,
    project: ProjectId,
    epic: EpicId,
    topic: TopicId,
    alexandre: ContactId,
    marie: ContactId,
}

fn fixture() -> Fixture {
    let mut t = open();
    let s = &mut t.store;
    let project = s.create_project("Alexandre's app", "", H).unwrap();
    let epic = s.create_epic(project, "Release", "", H).unwrap();
    let topic = s
        .create_topic(
            NewTopic {
                project,
                epic: Some(epic),
                title: "Export format".into(),
                description: String::new(),
                status: Status::Active,
            },
            H,
        )
        .unwrap();
    let alexandre = s
        .create_contact("Alexandre Martin", ContactLevel::Project(project), H)
        .unwrap();
    let marie = s
        .create_contact("Marie Dubois", ContactLevel::Epic(project, epic), H)
        .unwrap();
    Fixture {
        t,
        project,
        epic,
        topic,
        alexandre,
        marie,
    }
}

/// A transcript on the topic, or with `on_epic` on the epic.
fn add(f: &mut Fixture, on_epic: bool, title: &str) -> TranscriptId {
    let owner = if on_epic {
        Owner::Epic(f.epic)
    } else {
        Owner::Topic(f.topic)
    };
    f.t.store
        .add_transcript(
            NewTranscript {
                owner,
                title: title.into(),
                met_on: Date::parse_iso("2026-11-28"),
                participants: vec![f.alexandre, f.marie],
                source: "Weekly sync.vtt".into(),
                text: format!("{TEXT}\n\n"),
            },
            H,
        )
        .unwrap()
}

/// A contact's transcripts: the newest meeting first, the undated ones
/// last, without what is in the trash, alone or with its owner.
#[test]
fn a_contacts_transcripts_are_the_live_ones_newest_meeting_first() {
    let mut f = fixture();
    let undated = add(&mut f, false, "No date");
    let old = add(&mut f, false, "Kick-off");
    let new = add(&mut f, true, "Review");
    let trashed = add(&mut f, true, "Trashed");
    for (id, day) in [
        (undated, None),
        (old, Date::parse_iso("2026-10-02")),
        (new, Date::parse_iso("2026-12-01")),
    ] {
        let patch = TranscriptPatch {
            met_on: Some(day),
            ..TranscriptPatch::default()
        };
        f.t.store.edit_transcript(id, patch, H).unwrap();
    }
    let with = |f: &Fixture| -> Vec<TranscriptId> {
        let all = f.t.store.transcripts_with(f.marie).unwrap();
        all.into_iter().map(|t| t.id).collect()
    };
    assert_eq!(with(&f), [new, trashed, old, undated]);
    f.t.store.delete(Record::Transcript(trashed), H).unwrap();
    assert_eq!(with(&f), [new, old, undated]);
    f.t.store.delete(Record::Topic(f.topic), H).unwrap();
    assert_eq!(with(&f), [new]);
    f.t.store.restore(Record::Topic(f.topic), H).unwrap();
    assert_eq!(with(&f), [new, old, undated]);
}

#[test]
fn add_read_list_and_edit() {
    let mut f = fixture();
    let id = add(&mut f, false, "  Weekly   sync ");
    let t = f.t.store.transcript(id).unwrap();
    assert_eq!(t.title, "Weekly sync");
    assert_eq!(t.owner, Owner::Topic(f.topic));
    assert_eq!(t.project, f.project);
    assert_eq!(t.lines, 3);
    assert_eq!(t.chars as usize, TEXT.chars().count());
    assert_eq!(t.source, "Weekly sync.vtt");
    assert!(!t.is_processed());
    assert_eq!(
        t.participants.iter().map(|c| c.id).collect::<Vec<_>>(),
        [f.alexandre, f.marie]
    );
    assert_eq!(f.t.store.transcript_text(id).unwrap(), TEXT);
    assert_eq!(id.to_string(), format!("R-{}", id.0));

    // An epic's own, and an epic sees its topics' too.
    let on_epic = add(&mut f, true, "Planning");
    let ids = |v: Vec<Transcript>| v.into_iter().map(|t| t.id).collect::<Vec<_>>();
    assert_eq!(
        ids(f.t.store.transcripts_of(Owner::Epic(f.epic)).unwrap()),
        [on_epic]
    );
    assert_eq!(
        ids(f.t.store.transcripts_of(Owner::Topic(f.topic)).unwrap()),
        [id]
    );
    let under = ids(f.t.store.transcripts_under(Owner::Epic(f.epic)).unwrap());
    assert_eq!(under.len(), 2);
    // Both name Marie; none names someone who was not there.
    assert_eq!(
        f.t.store.transcripts_with(f.marie).unwrap().len(),
        under.len()
    );
    let paul =
        f.t.store
            .create_contact("Paul", ContactLevel::All, H)
            .unwrap();
    assert!(f.t.store.transcripts_with(paul).unwrap().is_empty());

    // Edit: title, day, participants (reordered, one dropped).
    f.t.store
        .edit_transcript(
            id,
            TranscriptPatch {
                title: Some("Weekly sync, week 48".into()),
                met_on: Some(None),
                participants: Some(vec![f.marie]),
            },
            H,
        )
        .unwrap();
    let t = f.t.store.transcript(id).unwrap();
    assert_eq!(t.title, "Weekly sync, week 48");
    assert_eq!(t.met_on, None);
    assert_eq!(t.participants.len(), 1);
    assert_eq!(t.participants[0].name, "Marie Dubois");
    // Nothing changed writes nothing.
    let before = t.stamp.updated_at;
    f.t.store
        .edit_transcript(id, TranscriptPatch::default(), H)
        .unwrap();
    assert_eq!(f.t.store.transcript(id).unwrap().stamp.updated_at, before);
}

#[test]
fn only_the_human_adds_edits_and_deletes() {
    let mut f = fixture();
    let new = NewTranscript {
        owner: Owner::Topic(f.topic),
        title: "Sync".into(),
        met_on: None,
        participants: vec![],
        source: String::new(),
        text: TEXT.into(),
    };
    assert!(f.t.store.add_transcript(new.clone(), C).is_err());
    let id = f.t.store.add_transcript(new.clone(), H).unwrap();
    let patch = TranscriptPatch {
        title: Some("x".into()),
        ..TranscriptPatch::default()
    };
    assert!(f.t.store.edit_transcript(id, patch, C).is_err());
    assert!(f.t.store.delete(Record::Transcript(id), C).is_err());
    // Claude Code marks it processed.
    f.t.store.mark_transcript_processed(id, &[], C).unwrap();
    assert_eq!(f.t.store.transcript(id).unwrap().processed_by, Some(C));

    // Refusals: a project owner, empty text or title, a contact out of
    // scope.
    let refused = |s: &mut Store, n: NewTranscript| s.add_transcript(n, H).is_err();
    let p = &mut f.t.store;
    assert!(refused(
        p,
        NewTranscript {
            owner: Owner::Project(f.project),
            ..new.clone()
        }
    ));
    assert!(refused(
        p,
        NewTranscript {
            text: " \n ".into(),
            ..new.clone()
        }
    ));
    assert!(refused(
        p,
        NewTranscript {
            title: " ".into(),
            ..new.clone()
        }
    ));
    assert!(refused(
        p,
        NewTranscript {
            title: "t".repeat(121),
            ..new.clone()
        }
    ));
    let other_epic = p.create_epic(f.project, "Other", "", H).unwrap();
    // Marie lives in the first epic: not visible from the other one.
    assert!(refused(
        p,
        NewTranscript {
            owner: Owner::Epic(other_epic),
            participants: vec![f.marie],
            ..new.clone()
        }
    ));
}

#[test]
fn processed_mark_names_records_by_uuid() {
    let mut f = fixture();
    let id = add(&mut f, false, "Weekly sync");
    let s = &mut f.t.store;
    let entry = s
        .log(
            f.topic,
            NewEntry {
                kind: EntryKind::Decision,
                text: "Ship the export on the 15th (from R-1).".into(),
                state: None,
                status: None,
            },
            C,
        )
        .unwrap();
    let q = s
        .ask(
            NewQuestion {
                owner: Owner::Topic(f.topic),
                text: "Does legal confirm the licence wording?".into(),
                asked_to: Some(f.marie),
                expected_on: Date::parse_iso("2026-12-04"),
            },
            C,
        )
        .unwrap();
    s.mark_transcript_processed(
        id,
        &[
            Record::Entry(entry.id),
            Record::Question(q),
            Record::Entry(entry.id),
        ],
        C,
    )
    .unwrap();
    let t = s.transcript(id).unwrap();
    assert!(t.is_processed());
    let recs: Vec<_> = t.outputs.iter().map(|o| o.record).collect();
    assert_eq!(
        recs,
        [Some(Record::Entry(entry.id)), Some(Record::Question(q))]
    );
    assert_eq!(t.outputs[0].kind, "entry");

    // A record of another project is refused, and so is a transcript.
    let other = s.create_project("Other", "", H).unwrap();
    let ot = s
        .create_topic(
            NewTopic {
                project: other,
                epic: None,
                title: "Elsewhere".into(),
                description: String::new(),
                status: Status::Active,
            },
            H,
        )
        .unwrap();
    assert!(
        s.mark_transcript_processed(id, &[Record::Topic(ot)], C)
            .is_err()
    );
    assert!(
        s.mark_transcript_processed(id, &[Record::Transcript(id)], C)
            .is_err()
    );

    // Cleared, the list stays until the next mark.
    s.clear_transcript_processed(id, H).unwrap();
    let t = s.transcript(id).unwrap();
    assert!(!t.is_processed());
    assert_eq!(t.outputs.len(), 2);
    assert_eq!(
        s.unprocessed_transcripts(f.project).unwrap(),
        [(Owner::Topic(f.topic), id)]
    );
}

#[test]
fn trash_restore_cascade_and_purge() {
    let mut f = fixture();
    let id = add(&mut f, false, "Weekly sync");
    let on_epic = add(&mut f, true, "Planning");
    let s = &mut f.t.store;

    s.delete(Record::Transcript(id), H).unwrap();
    assert!(s.transcript(id).is_err());
    let trash = s.trash(PageReq::first(20)).unwrap();
    assert_eq!(trash.items[0].record, Record::Transcript(id));
    assert_eq!(trash.items[0].label, "Weekly sync");
    s.restore(Record::Transcript(id), H).unwrap();
    assert!(s.transcript(id).is_ok());

    // Trashing the epic takes its transcripts and its topics' with it; the
    // trash lists the epic only.
    s.delete(Record::Epic(f.epic), H).unwrap();
    assert!(s.transcript(id).is_err() && s.transcript(on_epic).is_err());
    let trash = s.trash(PageReq::first(20)).unwrap();
    assert_eq!(trash.total, 1);
    s.restore(Record::Epic(f.epic), H).unwrap();
    assert!(s.transcript(id).is_ok() && s.transcript(on_epic).is_ok());

    // Purged for good: rows and participants go; contacts named by a
    // remaining transcript stay.
    s.delete(Record::Transcript(id), H).unwrap();
    let report = s.trash_purge(&[Record::Transcript(id)]).unwrap();
    assert_eq!(report.counts, [("transcript", 1)]);
    let left: i64 = s
        .conn
        .query_row(
            "SELECT count(*) FROM transcript_people WHERE transcript_id = ?1",
            [id.0],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(left, 0);
    s.delete(Record::Contact(f.marie), H).unwrap();
    let report = s.trash_purge(&[Record::Contact(f.marie)]).unwrap();
    assert_eq!(
        report.skipped,
        [(Record::Contact(f.marie).into(), Skipped::Named)]
    );
}

#[test]
fn search_finds_transcript_text() {
    let mut f = fixture();
    let id = add(&mut f, false, "Weekly sync");
    let hits =
        f.t.store
            .search(
                &SearchQuery {
                    text: "licence wording".into(),
                    ..SearchQuery::default()
                },
                PageReq::first(10),
            )
            .unwrap();
    assert_eq!(hits.items.len(), 1);
    assert_eq!(hits.items[0].record, Record::Transcript(id));
    assert_eq!(hits.items[0].topic, Some(f.topic));
    assert!(hits.items[0].snippet.contains(SNIPPET_OPEN));
    f.t.store.delete(Record::Transcript(id), H).unwrap();
    let hits =
        f.t.store
            .search(
                &SearchQuery {
                    text: "licence".into(),
                    ..SearchQuery::default()
                },
                PageReq::first(10),
            )
            .unwrap();
    assert!(hits.items.is_empty());
}

#[test]
fn merging_contacts_moves_participants_and_undo_gives_them_back() {
    let mut f = fixture();
    let id = add(&mut f, false, "Weekly sync");
    let s = &mut f.t.store;
    let dup = s
        .create_contact("Alexandre M.", ContactLevel::Project(f.project), H)
        .unwrap();
    let only = s
        .add_transcript(
            NewTranscript {
                owner: Owner::Topic(f.topic),
                title: "One to one".into(),
                met_on: None,
                participants: vec![dup],
                source: String::new(),
                text: TEXT.into(),
            },
            H,
        )
        .unwrap();
    // `id` names Alexandre; give it the duplicate too.
    s.edit_transcript(
        id,
        TranscriptPatch {
            participants: Some(vec![f.alexandre, f.marie, dup]),
            ..TranscriptPatch::default()
        },
        H,
    )
    .unwrap();
    let uses: Vec<Record> = s
        .contact_uses(dup)
        .unwrap()
        .into_iter()
        .map(|u| u.record)
        .collect();
    assert!(uses.contains(&Record::Transcript(id)) && uses.contains(&Record::Transcript(only)));
    let before = s.contact(f.alexandre).unwrap();
    let trace = s.merge_contacts(dup, f.alexandre, H).unwrap();
    let names = |s: &Store, t| -> Vec<ContactId> {
        s.transcript(t)
            .unwrap()
            .participants
            .iter()
            .map(|c| c.id)
            .collect()
    };
    assert_eq!(names(s, id), [f.alexandre, f.marie]);
    assert_eq!(names(s, only), [f.alexandre]);
    s.unmerge_contacts(dup, &before, &uses, &trace, H).unwrap();
    assert_eq!(names(s, id), [f.alexandre, f.marie, dup]);
    assert_eq!(names(s, only), [dup]);
}

#[test]
fn moving_a_topic_lifts_a_participant_it_no_longer_sees() {
    let mut f = fixture();
    let _ = add(&mut f, false, "Weekly sync");
    let s = &mut f.t.store;
    let other = s.create_epic(f.project, "Later", "", H).unwrap();
    s.update_topic(
        f.topic,
        TopicPatch {
            epic: Some(Some(other)),
            ..TopicPatch::default()
        },
        H,
    )
    .unwrap();
    // Marie lived in the first epic; the move lifted her to the project.
    assert_eq!(
        s.contact(f.marie).unwrap().level,
        ContactLevel::Project(f.project)
    );
}

#[test]
fn backup_payload_round_trip() {
    let mut a = fixture();
    let id = add(&mut a, false, "Weekly sync");
    let q =
        a.t.store
            .ask(
                NewQuestion {
                    owner: Owner::Topic(a.topic),
                    text: "Does legal confirm?".into(),
                    asked_to: Some(a.marie),
                    expected_on: None,
                },
                C,
            )
            .unwrap();
    a.t.store
        .mark_transcript_processed(id, &[Record::Question(q)], C)
        .unwrap();
    let file = a.t.store.export(Some(a.project)).unwrap();
    assert_eq!(file.version, FORMAT_VERSION);
    assert_eq!(file.transcripts.len(), 1);
    let x = &file.transcripts[0];
    assert_eq!(x.participants.len(), 2);
    assert_eq!(x.outputs.len(), 1);
    let text = file.to_json().unwrap();

    let mut b = open();
    let parsed = ExportFile::from_json(&text).unwrap();
    let report = b.store.import(&parsed, false).unwrap();
    assert_eq!(report.transcripts.created, 1);
    let mine = b
        .store
        .conn
        .query_row("SELECT id FROM transcripts", [], |r| r.get::<_, i64>(0))
        .unwrap();
    let t = b.store.transcript(TranscriptId(mine)).unwrap();
    assert_eq!(t.title, "Weekly sync");
    assert_eq!(t.lines, 3);
    assert_eq!(b.store.transcript_text(t.id).unwrap(), TEXT);
    assert_eq!(
        t.participants
            .iter()
            .map(|c| c.name.as_str())
            .collect::<Vec<_>>(),
        ["Alexandre Martin", "Marie Dubois"]
    );
    assert!(t.is_processed());
    assert!(matches!(t.outputs[0].record, Some(Record::Question(_))));
    // The same file again changes nothing.
    let again = b.store.import(&parsed, false).unwrap();
    assert_eq!(again.transcripts.created + again.transcripts.updated, 0);

    // A version 5 payload (no transcripts array) still reads.
    let mut v5: serde_json::Value = serde_json::from_str(&text).unwrap();
    v5["version"] = 5.into();
    v5.as_object_mut().unwrap().remove("transcripts");
    let old = ExportFile::from_json(&v5.to_string()).unwrap();
    assert!(old.transcripts.is_empty());
}

#[test]
fn kb_sources_may_name_a_transcript() {
    let mut f = fixture();
    let id = add(&mut f, false, "Weekly sync");
    let s = &mut f.t.store;
    let k = s
        .kb_create(
            NewKb {
                owner: Owner::Topic(f.topic),
                kind: KbKind::Memory,
                title: "Export ships on the 15th".into(),
                summary: "Release date agreed in the weekly sync".into(),
                body: "Agreed with Marie on 2026-11-28.".into(),
                from_file: false,
            },
            C,
        )
        .unwrap();
    s.kb_add_links(k, &[KbSource::Record(Record::Transcript(id))], C)
        .unwrap();
    let links = s.kb_links(k).unwrap();
    assert_eq!(links[0].kind, KbLinkKind::Transcript);
    assert_eq!(
        links[0].target,
        KbLinkTarget::Record(Record::Transcript(id))
    );
}

#[test]
fn migration_to_schema_9_keeps_sources_and_snapshots() {
    let dir = tempfile::tempdir().unwrap();
    let keys = crate::keys::MemoryKeyStore::new();
    let config = StoreConfig {
        data_dir: dir.path().to_path_buf(),
        keys: keys.stores(),
    };
    let k = {
        let mut old = Store::open_with(&config, &crate::schema::MIGRATIONS[..8]).unwrap();
        let p = old.create_project("Alexandre's app", "", H).unwrap();
        let k = old
            .kb_create(
                NewKb {
                    owner: Owner::Project(p),
                    kind: KbKind::Memory,
                    title: "Keychain entry name".into(),
                    summary: "Where the key lives".into(),
                    body: "acta.db-key".into(),
                    from_file: false,
                },
                H,
            )
            .unwrap();
        old.kb_add_links(k, &[KbSource::Commit("abcdef1".into())], H)
            .unwrap();
        k
    };
    let s = Store::open(&config).unwrap();
    let v: i64 = s
        .conn
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .unwrap();
    assert_eq!(v, crate::schema::SCHEMA_VERSION);
    let links = s.kb_links(k).unwrap();
    assert_eq!(links.len(), 1);
    assert_eq!(links[0].target, KbLinkTarget::Text("abcdef1".into()));
    assert!(
        s.snapshots()
            .unwrap()
            .iter()
            .any(|x| x.kind == crate::snapshots::SnapshotKind::Migration)
    );
    // A schema 8 build opens it read-only: the minimum is raised to 9.
    let min: Option<String> = s
        .conn
        .query_row(
            "SELECT value FROM meta WHERE key = 'min_compatible_version'",
            [],
            |r| r.get(0),
        )
        .ok();
    assert_eq!(min.as_deref(), Some("10"));
}

#[test]
fn a_contact_cannot_move_out_of_sight_of_a_transcript_it_took_part_in() {
    let mut f = fixture();
    let id = add(&mut f, false, "Weekly sync");
    let s = &mut f.t.store;
    let later = s.create_epic(f.project, "Later", "", H).unwrap();
    // Alexandre (project level) took part in a transcript of the first
    // epic's topic: he cannot move down into another epic.
    match s.move_contact(f.alexandre, ContactLevel::Epic(f.project, later), H) {
        Err(crate::error::Error::ContactInUse { places, .. }) => {
            assert_eq!(places, [(id.to_string(), "participant")]);
        }
        other => panic!("{other:?}"),
    }
    // Into the transcript's own epic is fine.
    s.move_contact(f.alexandre, ContactLevel::Epic(f.project, f.epic), H)
        .unwrap();
}

#[test]
fn lists_read_no_text_and_the_briefing_ids_come_from_one_query() {
    let mut f = fixture();
    let a = add(&mut f, false, "One");
    let b = add(&mut f, true, "Two");
    let s = &mut f.t.store;
    s.mark_transcript_processed(a, &[], C).unwrap();
    let (items, total, open) = s.transcripts_page(Owner::Epic(f.epic), 1).unwrap();
    assert_eq!((total, open), (2, 1));
    assert_eq!(items.len(), 1);
    assert_eq!(items[0].id, b);
    assert_eq!(items[0].chars as usize, TEXT.chars().count());
    assert_eq!(
        s.unprocessed_transcript_ids(Owner::Epic(f.epic)).unwrap(),
        [b]
    );
    assert!(
        s.unprocessed_transcript_ids(Owner::Topic(f.topic))
            .unwrap()
            .is_empty()
    );
}

#[test]
fn a_source_kind_from_a_newer_build_reads_as_unknown() {
    let mut f = fixture();
    let s = &mut f.t.store;
    let k = s
        .kb_create(
            NewKb {
                owner: Owner::Topic(f.topic),
                kind: KbKind::Memory,
                title: "Export ships on the 15th".into(),
                summary: "Release date".into(),
                body: "Agreed.".into(),
                from_file: false,
            },
            C,
        )
        .unwrap();
    s.kb_add_links(k, &[KbSource::Commit("abcdef1".into())], C)
        .unwrap();
    // As a newer build might write it (the check bypassed for the test).
    s.conn
        .execute_batch("PRAGMA ignore_check_constraints = ON; UPDATE kb_links SET kind = 'video'; PRAGMA ignore_check_constraints = OFF;")
        .unwrap();
    let links = s.kb_links(k).unwrap();
    assert_eq!(links[0].kind, KbLinkKind::Unknown);
    // The backup still round-trips; the unknown source is left out.
    let file = s.export(Some(f.project)).unwrap();
    let mut b = open();
    b.store.import(&file, false).unwrap();
}

#[test]
fn a_mark_taken_away_is_restored_as_it_was() {
    let mut f = fixture();
    let id = add(&mut f, false, "Weekly sync");
    let s = &mut f.t.store;
    s.mark_transcript_processed(id, &[Record::Topic(f.topic)], C)
        .unwrap();
    let before = s.transcript(id).unwrap();
    s.clear_transcript_processed(id, H).unwrap();
    assert!(!s.transcript(id).unwrap().is_processed());
    // Claude Code never restores; the human does, as it was.
    assert!(
        s.restore_transcript_processed(id, 1, C, &before.outputs, C)
            .is_err()
    );
    s.restore_transcript_processed(
        id,
        before.processed_at.unwrap(),
        before.processed_by.unwrap(),
        &before.outputs,
        H,
    )
    .unwrap();
    let after = s.transcript(id).unwrap();
    assert_eq!(after.processed_at, before.processed_at);
    assert_eq!(after.processed_by, Some(C));
    assert_eq!(after.outputs, before.outputs);
}

#[test]
fn a_participant_in_the_trash_stays_named_while_others_are_added() {
    let mut f = fixture();
    let id = add(&mut f, false, "Weekly sync");
    let other = add(&mut f, true, "Planning");
    let s = &mut f.t.store;
    let lea = s
        .create_contact("Alexandre Lefevre", ContactLevel::Project(f.project), H)
        .unwrap();
    // Marie goes to the trash while named (the purge keeps her).
    s.delete(Record::Contact(f.marie), H).unwrap();
    s.edit_transcript(
        id,
        TranscriptPatch {
            participants: Some(vec![f.alexandre, f.marie, lea]),
            ..TranscriptPatch::default()
        },
        H,
    )
    .unwrap();
    let people: Vec<ContactId> = s
        .transcript(id)
        .unwrap()
        .participants
        .iter()
        .map(|c| c.id)
        .collect();
    assert_eq!(people, [f.alexandre, f.marie, lea]);
    // A contact in the trash is never newly named.
    s.edit_transcript(
        other,
        TranscriptPatch {
            participants: Some(vec![f.alexandre]),
            ..TranscriptPatch::default()
        },
        H,
    )
    .unwrap();
    assert!(
        s.edit_transcript(
            other,
            TranscriptPatch {
                participants: Some(vec![f.alexandre, f.marie]),
                ..TranscriptPatch::default()
            },
            H,
        )
        .is_err()
    );
}

/// Undoing a merge leaves out what was deleted for good since.
#[test]
fn an_unmerge_does_without_a_purged_transcript_and_contact() {
    let mut f = fixture();
    let (from, into) = (f.marie, f.alexandre);
    let (gone, kept) = (add(&mut f, false, "Weekly"), add(&mut f, false, "Monthly"));
    let s = &mut f.t.store;
    let other = s
        .create_contact("Marie Dubois", ContactLevel::All, H)
        .unwrap();
    s.mark_distinct(from, other).unwrap();
    let before = s.contact(into).unwrap();
    let uses = [Record::Transcript(gone), Record::Transcript(kept)];
    let trace = s.merge_contacts(from, into, H).unwrap();
    assert_eq!(trace.both_participants.len(), 2);
    let purged = [Record::Transcript(gone), Record::Contact(other)];
    for r in purged {
        s.delete(r, H).unwrap();
    }
    s.trash_purge(&purged).unwrap();
    s.unmerge_contacts(from, &before, &uses, &trace, H).unwrap();
    assert!(s.contact(from).is_ok());
    let uses: Vec<Record> = s
        .contact_uses(from)
        .unwrap()
        .into_iter()
        .map(|u| u.record)
        .collect();
    assert_eq!(uses, [Record::Transcript(kept)]);
}
