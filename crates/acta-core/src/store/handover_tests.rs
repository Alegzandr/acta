//! Handing two of four topics over: exactly what the payload holds and
//! what it leaves out (the vault above all), then the colleague's side:
//! an import into an empty store, into a store that already holds the
//! project, and a second handover that updates by UUID.

use super::*;
use crate::model::{AttachOwner, Author, ContactLevel, EntryKind, KbKind, Owner, Record, Status};
use crate::store::test_support::{self, TestStore};
use crate::store::{
    AttachSource, KbSource, KbWriteCtx, NewEntry, NewKb, NewQuestion, NewTopic, NewTranscript,
    Passphrase, TopicPatch,
};
use crate::vault::{MasterPassword, UnlockedVault, VaultKind};

const H: Author = Author::Human;

struct Sample {
    ts: TestStore,
    project: ProjectId,
    kitchen: EpicId,
    garden: EpicId,
    tiles: TopicId,
    sink: TopicId,
    hedge: TopicId,
    budget: TopicId,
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

fn progress(s: &mut Store, t: TopicId, text: &str) -> crate::model::Entry {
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
}

fn kb(s: &mut Store, owner: Owner, title: &str, ctx: KbWriteCtx) {
    s.kb_create_with(
        NewKb {
            owner,
            kind: KbKind::Memory,
            title: title.into(),
            summary: format!("{title}, in one line"),
            body: format!("{title}: what Alexandre found."),
            from_file: false,
        },
        &ctx,
        H,
    )
    .unwrap();
}

/// Alexandre's renovation: Kitchen (Tiles, Sink), Garden (Hedge) and a
/// loose Budget topic, each with records around it, a working folder, a
/// vault and some trash.
fn sample() -> Sample {
    let mut ts = test_support::open();
    UnlockedVault::create(
        &mut ts.store,
        &MasterPassword::new("violet anchor pebble trumpet".into()),
    )
    .unwrap();
    let folder = ts.dir.path().join("renovation");
    std::fs::create_dir_all(&folder).unwrap();
    let s = &mut ts.store;
    let project = s.create_project("Alexandre's renovation", "", H).unwrap();
    let kitchen = s.create_epic(project, "Kitchen", "", H).unwrap();
    let garden = s.create_epic(project, "Garden", "", H).unwrap();
    let tiles = topic(s, project, Some(kitchen), "Tiles");
    let sink = topic(s, project, Some(kitchen), "Sink");
    let hedge = topic(s, project, Some(garden), "Hedge");
    let budget = topic(s, project, None, "Budget");

    s.create_vault_entry(
        "Supplier portal",
        VaultKind::Login,
        ContactLevel::Project(project),
        H,
    )
    .unwrap();
    s.add_folder(Owner::Project(project), &folder, H).unwrap();
    s.add_folder(Owner::Topic(tiles), &folder, H).unwrap();

    let martin = s
        .create_contact("Alexandre Martin", ContactLevel::Project(project), H)
        .unwrap();
    let claire = s
        .create_contact("Claire Dubois", ContactLevel::Project(project), H)
        .unwrap();
    s.set_report_to(Record::Topic(budget), Some(martin), H)
        .unwrap();

    let laid = progress(s, tiles, "Laid the first row of tiles");
    s.attach(
        AttachOwner::Entry(laid.id),
        "tiles.jpg",
        AttachSource::Bytes(b"tiles photo".to_vec()),
        H,
        &mut |_, _| {},
    )
    .unwrap();
    let gone = progress(s, tiles, "A line Alexandre deleted");
    s.delete(Record::Entry(gone.id), H).unwrap();
    progress(s, budget, "Quote received");
    let sink_entry = progress(s, sink, "Ordered the sink");
    s.attach(
        AttachOwner::Entry(sink_entry.id),
        "sink.pdf",
        AttachSource::Bytes(b"sink invoice".to_vec()),
        H,
        &mut |_, _| {},
    )
    .unwrap();
    progress(s, hedge, "Trimmed the hedge");
    // The Kitchen epic's own file and note: only a whole Kitchen takes them.
    s.attach(
        AttachOwner::Epic(kitchen),
        "kitchen-plan.pdf",
        AttachSource::Bytes(b"kitchen plan".to_vec()),
        H,
        &mut |_, _| {},
    )
    .unwrap();
    let opening = s.add_note(project, "Kitchen opening hours", H).unwrap();
    s.file_notes_in_epic(&[opening], kitchen, H).unwrap();
    // A call about the tiles, turned into an entry here and one on Sink.
    let call = s
        .add_transcript(
            NewTranscript {
                owner: Owner::Topic(tiles),
                title: "Tiler call".into(),
                met_on: None,
                participants: Vec::new(),
                source: String::new(),
                text: "Alexandre: the first row goes in tomorrow.".into(),
            },
            H,
        )
        .unwrap();
    s.mark_transcript_processed(
        call,
        &[Record::Entry(laid.id), Record::Entry(sink_entry.id)],
        H,
    )
    .unwrap();

    let filed = s.add_note(project, "Grout colour: grey", H).unwrap();
    s.file_notes(&[filed], tiles, H).unwrap();
    let other = s.add_note(project, "Sink tap model", H).unwrap();
    s.file_notes(&[other], sink, H).unwrap();
    s.add_note(project, "Still in the inbox", H).unwrap();

    for (owner, text, asked) in [
        (Owner::Topic(budget), "Is the quote final?", Some(martin)),
        (Owner::Topic(sink), "Which tap?", Some(claire)),
        (Owner::Epic(kitchen), "Kitchen deadline?", None),
        (Owner::Project(project), "Overall budget?", None),
    ] {
        s.ask(
            NewQuestion {
                owner,
                text: text.into(),
                asked_to: asked,
                expected_on: None,
            },
            H,
        )
        .unwrap();
    }

    kb(
        s,
        Owner::Topic(tiles),
        "Tile adhesive",
        KbWriteCtx {
            branch: Some("alexandre/tiles".into()),
            ..Default::default()
        },
    );
    kb(s, Owner::Topic(sink), "Sink drain", KbWriteCtx::default());
    kb(
        s,
        Owner::Epic(kitchen),
        "Kitchen layout",
        KbWriteCtx::default(),
    );
    kb(
        s,
        Owner::Project(project),
        "Supplier hours",
        KbWriteCtx {
            topic: Some(budget),
            ..Default::default()
        },
    );
    kb(
        s,
        Owner::Project(project),
        "Grout ratio",
        KbWriteCtx {
            links: vec![KbSource::Record(Record::Topic(tiles))],
            ..Default::default()
        },
    );
    kb(s, Owner::Project(project), "Parking", KbWriteCtx::default());

    Sample {
        ts,
        project,
        kitchen,
        garden,
        tiles,
        sink,
        hedge,
        budget,
    }
}

fn titles<T>(items: &[T], title: impl Fn(&T) -> &str) -> Vec<String> {
    let mut out: Vec<String> = items.iter().map(|i| title(i).to_owned()).collect();
    out.sort();
    out
}

/// The timeline entries people wrote (not Acta's system events).
fn progress_of(f: &ExportFile) -> Vec<crate::store::XEntry> {
    f.entries
        .iter()
        .filter(|e| e.kind == EntryKind::Progress)
        .cloned()
        .collect()
}

fn handover(s: &Sample) -> Handover {
    Handover {
        project: s.project,
        epics: Vec::new(),
        topics: vec![s.tiles, s.budget],
    }
}

#[test]
fn a_handover_carries_the_ticked_topics_and_what_belongs_to_them_only() {
    let s = sample();
    let store = &s.ts.store;
    // The database has a vault, folders and other topics.
    assert!(store.export(Some(s.project)).unwrap().vault.is_some());
    let f = store.export_handover(&handover(&s), true).unwrap();

    assert_eq!(f.version, super::super::FORMAT_VERSION);
    assert_eq!(f.projects.len(), 1);
    assert_eq!(
        f.project.as_deref(),
        Some(f.projects[0].stamp.uuid.as_str())
    );
    assert_eq!(titles(&f.epics, |e| &e.title), ["Kitchen"]);
    assert_eq!(titles(&f.topics, |t| &t.title), ["Budget", "Tiles"]);
    assert_eq!(
        titles(&progress_of(&f), |e| &e.text),
        ["Laid the first row of tiles", "Quote received"]
    );
    assert!(f.entries.iter().all(|e| e.stamp.deleted_at.is_none()));
    assert_eq!(titles(&f.notes, |n| &n.text), ["Grout colour: grey"]);
    assert_eq!(titles(&f.questions, |q| &q.text), ["Is the quote final?"]);
    assert_eq!(
        titles(&f.knowledge, |k| &k.title),
        ["Grout ratio", "Supplier hours", "Tile adhesive"]
    );
    assert_eq!(titles(&f.contacts, |c| &c.name), ["Alexandre Martin"]);
    assert_eq!(titles(&f.attachments, |a| &a.name), ["tiles.jpg"]);
    assert_eq!(f.blobs.len(), 1);
    assert!(f.blobs[0].content.is_some());

    // Never: the vault, folders or a pointer to one, the profile, trash.
    assert!(f.vault.is_none());
    assert!(f.folders.is_empty());
    assert!(f.profile.is_none());
    assert!(f.projects.iter().all(|p| p.active_folder.is_none()));
    assert!(f.topics.iter().all(|t| t.active_folder.is_none()));
    assert!(f.knowledge.iter().all(|k| k.context_folder.is_none()));
    // Nor a branch of this computer's work.
    assert!(
        f.knowledge
            .iter()
            .flat_map(|k| &k.revisions)
            .all(|r| r.branch.is_none())
    );
    // The transcript keeps only what it became among the carried records.
    assert_eq!(titles(&f.transcripts, |x| &x.title), ["Tiler call"]);
    let laid = f
        .entries
        .iter()
        .find(|e| e.text == "Laid the first row of tiles")
        .unwrap();
    let outputs: Vec<&str> = f.transcripts[0]
        .outputs
        .iter()
        .map(|o| o.uuid.as_str())
        .collect();
    assert_eq!(outputs, [laid.stamp.uuid.as_str()]);
    let json = f.to_json().unwrap();
    assert!(!json.contains("\"vault\""));
    assert!(!json.contains("Supplier portal"));
    assert!(!json.contains("\"path\""));
    for left_out in [
        "Sink",
        "Hedge",
        "Garden",
        "Claire",
        "inbox",
        "A line",
        "Parking",
        "Overall",
        "Kitchen deadline",
        "Kitchen layout",
        "sink.pdf",
        "kitchen-plan",
        "Kitchen opening",
        "alexandre/tiles",
    ] {
        assert!(!json.contains(left_out), "{left_out} is in the handover");
    }
}

#[test]
fn a_whole_epic_brings_its_topics_and_its_own_records() {
    let s = sample();
    let sel = Handover {
        project: s.project,
        epics: vec![s.kitchen],
        topics: Vec::new(),
    };
    let f = s.ts.store.export_handover(&sel, false).unwrap();
    assert_eq!(titles(&f.topics, |t| &t.title), ["Sink", "Tiles"]);
    assert_eq!(
        titles(&f.questions, |q| &q.text),
        ["Kitchen deadline?", "Which tap?"]
    );
    assert!(f.knowledge.iter().any(|k| k.title == "Kitchen layout"));
    assert_eq!(titles(&f.contacts, |c| &c.name), ["Claire Dubois"]);
    assert!(f.attachments.iter().any(|a| a.name == "kitchen-plan.pdf"));
    assert!(f.notes.iter().any(|n| n.text == "Kitchen opening hours"));
    // Without files: the names stay, the content does not.
    assert!(f.blobs.iter().all(|b| b.content.is_none()));
    assert!(f.vault.is_none());
}

#[test]
fn nothing_selected_or_a_trashed_topic_is_refused() {
    let mut s = sample();
    let empty = Handover {
        project: s.project,
        epics: Vec::new(),
        topics: Vec::new(),
    };
    assert!(s.ts.store.export_handover(&empty, false).is_err());
    s.ts.store.delete(Record::Topic(s.hedge), H).unwrap();
    let trashed = Handover {
        project: s.project,
        epics: Vec::new(),
        topics: vec![s.hedge],
    };
    assert!(s.ts.store.export_handover(&trashed, false).is_err());
    // A topic of another project is not this project's to hand over.
    let other = s.ts.store.create_project("Other", "", H).unwrap();
    let elsewhere = Handover {
        project: other,
        epics: vec![s.garden],
        topics: vec![s.tiles],
    };
    assert!(s.ts.store.export_handover(&elsewhere, false).is_err());
}

#[test]
fn the_colleague_imports_merges_and_takes_later_changes_by_uuid() {
    let mut s = sample();
    let dir = tempfile::tempdir().unwrap();
    let pass = || Passphrase::new("correct horse battery staple".into());

    // An empty Acta: everything is created, through the backup container.
    let path = dir
        .path()
        .join("acta-handover-renovation-2026-12-16.acta-backup");
    let first = s.ts.store.export_handover(&handover(&s), true).unwrap();
    first.save_backup(&path, &pass()).unwrap();
    let read = ExportFile::read_backup(&path, &pass()).unwrap();
    assert_eq!(read, first);
    let mut colleague = test_support::open();
    let rep = colleague.store.import(&read, false).unwrap();
    assert_eq!(rep.projects.created, 1);
    assert_eq!(rep.epics.created, 1);
    assert_eq!(rep.topics.created, 2);
    assert_eq!(rep.entries.created, read.entries.len() as i64);
    assert_eq!(rep.attachments.created, 1);
    assert!(rep.files_not_in_export.is_empty());
    assert!(colleague.store.vault_info().unwrap().is_none());
    let mine = colleague.store.export(None).unwrap();
    assert_eq!(titles(&mine.topics, |t| &t.title), ["Budget", "Tiles"]);
    assert!(mine.folders.is_empty());

    // An Acta that already holds the project (an earlier handover of
    // Sink): the project and the epic merge, nothing is duplicated.
    let mut holder = test_support::open();
    let sink = Handover {
        project: s.project,
        epics: Vec::new(),
        topics: vec![s.sink],
    };
    holder
        .store
        .import(&s.ts.store.export_handover(&sink, true).unwrap(), false)
        .unwrap();
    let rep = holder.store.import(&first, false).unwrap();
    assert_eq!(rep.projects.created, 0);
    assert_eq!(rep.epics.created, 0);
    assert_eq!(rep.topics.created, 2);
    let held = holder.store.export(None).unwrap();
    assert_eq!(held.projects.len(), 1);
    assert_eq!(held.epics.len(), 1);
    assert_eq!(
        titles(&held.topics, |t| &t.title),
        ["Budget", "Sink", "Tiles"]
    );
    // Importing the same file again changes nothing.
    let again = holder.store.import(&first, false).unwrap();
    assert_eq!(again.total().created, 0);
    assert_eq!(again.total().updated, 0);

    // Alexandre keeps working, then hands over again: the colleague's
    // copy is updated in place.
    std::thread::sleep(std::time::Duration::from_millis(5));
    progress(&mut s.ts.store, s.tiles, "Second row done");
    s.ts.store
        .update_topic(
            s.budget,
            TopicPatch {
                title: Some("Budget 2027".into()),
                ..Default::default()
            },
            H,
        )
        .unwrap();
    let second = s.ts.store.export_handover(&handover(&s), true).unwrap();
    let rep = colleague.store.import(&second, false).unwrap();
    assert_eq!(rep.topics.created, 0);
    // Both changed: a new entry touches its topic too.
    assert_eq!(rep.topics.updated, 2);
    assert!(rep.entries.created >= 1);
    let mine = colleague.store.export(None).unwrap();
    assert_eq!(titles(&mine.topics, |t| &t.title), ["Budget 2027", "Tiles"]);
    assert_eq!(
        titles(&progress_of(&mine), |e| &e.text),
        [
            "Laid the first row of tiles",
            "Quote received",
            "Second row done"
        ]
    );
    let _ = (s.garden, s.hedge);
}

#[test]
fn a_whole_epic_arrives_with_its_own_records() {
    let s = sample();
    let sel = Handover {
        project: s.project,
        epics: vec![s.kitchen],
        topics: Vec::new(),
    };
    let file = s.ts.store.export_handover(&sel, true).unwrap();
    let mut colleague = test_support::open();
    colleague.store.import(&file, false).unwrap();
    let mine = colleague.store.export(None).unwrap();
    assert_eq!(titles(&mine.epics, |e| &e.title), ["Kitchen"]);
    assert_eq!(titles(&mine.topics, |t| &t.title), ["Sink", "Tiles"]);
    assert!(
        mine.questions
            .iter()
            .any(|q| q.text == "Kitchen deadline?" && q.topic.is_none() && q.epic.is_some())
    );
    assert!(
        mine.knowledge
            .iter()
            .any(|k| k.title == "Kitchen layout" && k.epic.is_some())
    );
    assert!(
        mine.notes
            .iter()
            .any(|n| n.text == "Kitchen opening hours" && n.filed_epic.is_some())
    );
    assert!(
        mine.attachments
            .iter()
            .any(|a| a.name == "kitchen-plan.pdf" && a.epic.is_some())
    );
    assert!(mine.blobs.iter().all(|b| b.content.is_some()));
}
