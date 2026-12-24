//! Handing two of four topics over: exactly what the payload holds and
//! what it leaves out (the vault above all), then the colleague's side:
//! an import into an empty store, into a store that already holds the
//! project, and a second handover that updates by UUID.

use super::*;
use crate::model::{AttachOwner, Author, ContactLevel, EntryKind, KbKind, Owner, Record, Status};
use crate::store::test_support::{self, TestStore};
use crate::store::{
    AttachSource, Gains, ImportInto, KbSource, KbWriteCtx, NewEntry, NewKb, NewQuestion, NewTopic,
    NewTranscript, Passphrase, TopicPatch,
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
        topics: vec![s.tiles, s.sink],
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
        topics: vec![s.tiles, s.sink],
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

/// Lets the clock move on, so that what is written next is newer.
fn later() {
    std::thread::sleep(std::time::Duration::from_millis(5));
}

#[test]
fn a_topic_created_after_the_dialog_opened_stays_out_of_a_whole_epic() {
    let mut s = sample();
    let sel = Handover {
        project: s.project,
        epics: vec![s.kitchen],
        topics: vec![s.tiles, s.sink],
    };
    let late = topic(&mut s.ts.store, s.project, Some(s.kitchen), "Splashback");
    progress(&mut s.ts.store, late, "Claude Code started it meanwhile");
    let f = s.ts.store.export_handover(&sel, true).unwrap();
    assert_eq!(titles(&f.topics, |t| &t.title), ["Sink", "Tiles"]);
    assert!(f.questions.iter().any(|q| q.text == "Kitchen deadline?"));
    assert!(!f.to_json().unwrap().contains("Splashback"));
    // An epic shown empty brings its own record, not a topic it got since.
    let empty = Handover {
        project: s.project,
        epics: vec![s.kitchen],
        topics: Vec::new(),
    };
    let f = s.ts.store.export_handover(&empty, false).unwrap();
    assert!(f.topics.is_empty());
    assert_eq!(titles(&f.epics, |e| &e.title), ["Kitchen"]);
}

/// The colleague's own project, with an epic and a topic.
fn colleague() -> (TestStore, ProjectId, EpicId) {
    let mut c = test_support::open();
    let mine = c.store.create_project("Building site", "", H).unwrap();
    let works = c.store.create_epic(mine, "Works", "", H).unwrap();
    topic(&mut c.store, mine, None, "Permits");
    (c, mine, works)
}

fn whole_kitchen(s: &Sample) -> Handover {
    Handover {
        project: s.project,
        epics: vec![s.kitchen],
        topics: vec![s.tiles, s.sink, s.budget],
    }
}

fn find_topic(s: &Store, project: ProjectId, title: &str) -> TopicId {
    let tree = s.tree(project).unwrap();
    tree.loose_topics
        .iter()
        .chain(tree.epics.iter().flat_map(|(_, t)| t))
        .find(|t| t.title == title)
        .unwrap_or_else(|| panic!("{title} is not in {project}"))
        .id
}

/// Every record with a project and a topic or epic is in that one's project.
fn assert_consistent(s: &Store) {
    for (table, topic, epic) in [
        ("topics", "NULL", "epic_id"),
        ("questions", "topic_id", "epic_id"),
        ("kb_entries", "topic_id", "epic_id"),
        ("transcripts", "topic_id", "epic_id"),
        ("folders", "topic_id", "epic_id"),
        ("notes", "filed_topic_id", "filed_epic_id"),
        ("attachments", "topic_id", "epic_id"),
        ("contacts", "NULL", "epic_id"),
        ("vault_entries", "NULL", "epic_id"),
    ] {
        let astray: i64 = s
            .conn
            .query_row(
                &format!(
                    "SELECT count(*) FROM {table} x
                     LEFT JOIN topics t ON t.id = x.{topic} LEFT JOIN epics e ON e.id = x.{epic}
                     WHERE coalesce(t.project_id, e.project_id, x.project_id) <> x.project_id"
                )
                .replace("x.NULL", "NULL"),
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(astray, 0, "{table}");
    }
    let astray: i64 = s
        .conn
        .query_row(
            "SELECT count(*) FROM attachments a LEFT JOIN notes n ON n.id = a.note_id
             LEFT JOIN entries e ON e.id = a.entry_id LEFT JOIN topics t ON t.id = e.topic_id
             WHERE coalesce(n.project_id, t.project_id, a.project_id) <> a.project_id",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(astray, 0, "attachments of notes and entries");
    let astray: i64 = s
        .conn
        .query_row(
            "SELECT count(*) FROM notes n JOIN questions q ON q.id IN (n.answers, n.filed_question_id)
             WHERE q.project_id <> n.project_id",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(astray, 0, "questions of notes");
}

#[test]
fn into_a_chosen_project_creates_everything_there_and_leaves_the_files_project_out() {
    let s = sample();
    let file =
        s.ts.store
            .export_handover(&whole_kitchen(&s), true)
            .unwrap();
    let (mut c, mine, _) = colleague();
    let places = c.store.import_places(&file).unwrap().unwrap();
    assert_eq!(places.own_title, "Alexandre's renovation");
    assert_eq!(places.own_here, None);
    assert_eq!(places.others, [(mine, "Building site".to_owned())]);
    assert_eq!(places.default, ImportInto::OwnProject);

    let into = ImportInto::Project(mine);
    let preview = c.store.preview_import(&file, Some(into)).unwrap();
    assert_eq!(preview.report.projects.skipped, 1);
    assert_eq!(preview.report.projects.created, 0);
    assert_eq!(preview.report.epics.created, 1);
    assert_eq!(preview.report.topics.created, 3);
    assert_eq!(
        c.store.projects().unwrap().len(),
        1,
        "a preview keeps nothing"
    );

    let done = c.store.import_into(&file, into).unwrap();
    assert_eq!(done, preview.report);
    let projects = c.store.projects().unwrap();
    assert_eq!(projects.len(), 1);
    let tree = c.store.tree(mine).unwrap();
    // After what the project already held.
    let epics: Vec<&str> = tree.epics.iter().map(|(e, _)| e.title.as_str()).collect();
    assert_eq!(epics, ["Works", "Kitchen"]);
    let loose: Vec<&str> = tree.loose_topics.iter().map(|t| t.title.as_str()).collect();
    assert_eq!(loose, ["Permits", "Budget"]);
    assert_consistent(&c.store);
    let held = c.store.export(Some(mine)).unwrap();
    assert!(held.knowledge.iter().any(|k| k.title == "Supplier hours"));
    assert!(held.contacts.iter().any(|x| x.name == "Alexandre Martin"));
    assert_eq!(held.attachments.len(), file.attachments.len());

    // The next one goes there again, and the same file changes nothing.
    let places = c.store.import_places(&file).unwrap().unwrap();
    assert_eq!(places.default, into);
    let again = c.store.preview_import(&file, Some(into)).unwrap();
    assert_eq!(
        (again.report.total().created, again.report.total().updated),
        (0, 0)
    );
    assert!(again.changes.is_empty());
}

#[test]
fn into_never_moves_what_is_already_here() {
    let mut s = sample();
    let file =
        s.ts.store
            .export_handover(&whole_kitchen(&s), true)
            .unwrap();
    let (mut c, mine, works) = colleague();
    c.store
        .import_into(&file, ImportInto::Project(mine))
        .unwrap();
    // The colleague puts Tiles under an epic of their own.
    let tiles = find_topic(&c.store, mine, "Tiles");
    c.store
        .update_topic(
            tiles,
            TopicPatch {
                epic: Some(Some(works)),
                ..Default::default()
            },
            H,
        )
        .unwrap();
    let kitchen = c.store.tree(mine).unwrap().epics[1].0.id;

    later();
    // At Alexandre's: both change, and Kitchen gets a new topic.
    progress(&mut s.ts.store, s.tiles, "Second row done");
    s.ts.store
        .ask(
            NewQuestion {
                owner: Owner::Topic(s.tiles),
                text: "Which joints?".into(),
                asked_to: None,
                expected_on: None,
            },
            H,
        )
        .unwrap();
    let title = |title: &str| TopicPatch {
        title: Some(title.into()),
        ..Default::default()
    };
    s.ts.store
        .update_topic(s.tiles, title("Floor tiles"), H)
        .unwrap();
    let hood = topic(&mut s.ts.store, s.project, Some(s.kitchen), "Hood");
    let mut sel = whole_kitchen(&s);
    sel.topics.push(hood);
    let second = s.ts.store.export_handover(&sel, true).unwrap();

    // Under the file's own project: only what is new and has no epic here
    // could go there, and nothing is, so what is here stays put.
    let preview = c
        .store
        .preview_import(&second, Some(ImportInto::OwnProject))
        .unwrap();
    let row = |title: &str| {
        preview
            .changes
            .rows
            .iter()
            .find(|r| r.title == title)
            .unwrap_or_else(|| panic!("{title} is not listed"))
    };
    assert!(row("Hood").new);
    let floor = row("Floor tiles");
    assert_eq!(floor.record, Record::Topic(tiles));
    assert_eq!(floor.renamed_from.as_deref(), Some("Tiles"));
    assert_eq!((floor.gains.entries, floor.gains.questions), (1, 1));
    assert!(!floor.status_changed && !floor.description && !floor.new);
    assert_eq!(preview.changes.rows[0].title, "Hood", "new ones first");

    c.store
        .import_into(&second, ImportInto::OwnProject)
        .unwrap();
    let t = c.store.topic(tiles).unwrap();
    assert_eq!((t.project, t.epic), (mine, Some(works)));
    assert_eq!(t.title, "Floor tiles");
    // The new topic goes into the epic it belongs to, where that epic is.
    let hood = c.store.topic(find_topic(&c.store, mine, "Hood")).unwrap();
    assert_eq!((hood.project, hood.epic), (mine, Some(kitchen)));
    assert_ne!(hood.epic, Some(works));
    assert_consistent(&c.store);

    // A plain import still moves records to where the file puts them.
    later();
    progress(&mut s.ts.store, s.tiles, "Third row done");
    let third = s.ts.store.export_handover(&sel, true).unwrap();
    c.store.import(&third, false).unwrap();
    assert_ne!(c.store.topic(tiles).unwrap().project, mine);
}

#[test]
fn a_backup_of_one_project_goes_into_another_with_its_folders_and_vault() {
    let s = sample();
    let file = s.ts.store.export(Some(s.project)).unwrap();
    assert!(file.vault.is_some() && !file.folders.is_empty());
    let (mut c, mine, _) = colleague();
    c.store
        .import_into(&file, ImportInto::Project(mine))
        .unwrap();
    assert_eq!(c.store.projects().unwrap().len(), 1);
    assert_consistent(&c.store);
    let level: i64 = c
        .store
        .conn
        .query_row("SELECT project_id FROM vault_entries", [], |r| r.get(0))
        .unwrap();
    assert_eq!(level, mine.0);
    // A backup of everything has no place to choose, even with one project.
    let all = s.ts.store.export(None).unwrap();
    assert_eq!(all.projects.len(), 1);
    assert!(c.store.import_places(&all).unwrap().is_none());
    assert!(c.store.import_into(&all, ImportInto::OwnProject).is_err());
    // Nor does a project in the trash take one.
    c.store.delete(Record::Project(mine), H).unwrap();
    assert!(
        c.store
            .import_into(&file, ImportInto::Project(mine))
            .is_err()
    );
}

#[test]
fn an_import_keeps_the_receivers_local_pointers() {
    let s = sample();
    let sel = whole_kitchen(&s);
    let first = s.ts.store.export_handover(&sel, true).unwrap();
    let mut c = test_support::open();
    c.store.import(&first, false).unwrap();
    let project = c.store.projects().unwrap()[0].id;
    let tiles = find_topic(&c.store, project, "Tiles");
    let budget = find_topic(&c.store, project, "Budget");
    let kitchen = c.store.tree(project).unwrap().epics[0].0.id;
    // The colleague's own folder, context, successor and contact level.
    let dir = c.dir.path().join("site");
    std::fs::create_dir_all(&dir).unwrap();
    let folder = c.store.add_folder(Owner::Topic(tiles), &dir, H).unwrap();
    c.store
        .set_active_folder(Owner::Topic(tiles), Some(folder), H)
        .unwrap();
    let id = |s: &Store, table: &str, col: &str, name: &str| -> i64 {
        s.conn
            .query_row(
                &format!("SELECT id FROM {table} WHERE {col} = ?1"),
                [name],
                |r| r.get(0),
            )
            .unwrap()
    };
    let adhesive = id(&c.store, "kb_entries", "title", "Tile adhesive");
    let ratio = id(&c.store, "kb_entries", "title", "Grout ratio");
    c.store
        .conn
        .execute(
            "UPDATE kb_entries SET context_folder_id = ?2, context_branch = 'site', created_topic_id = ?3
             WHERE id = ?1",
            [adhesive, folder.0, budget.0],
        )
        .unwrap();
    c.store
        .conn
        .execute(
            "UPDATE kb_entries SET state = 'superseded', superseded_by = ?2 WHERE id = ?1",
            [ratio, adhesive],
        )
        .unwrap();
    let martin = id(&c.store, "contacts", "name", "Alexandre Martin");
    c.store
        .conn
        .execute(
            "UPDATE contacts SET epic_id = ?2 WHERE id = ?1",
            [martin, kitchen.0],
        )
        .unwrap();

    // Newer copies of all of them, without the pointers.
    later();
    let mut second = first.clone();
    let now = crate::time::now_ms();
    for t in &mut second.topics {
        t.stamp.updated_at = now;
        t.report.report_to = None;
    }
    for k in &mut second.knowledge {
        k.stamp.updated_at = now;
        k.created_topic = None;
        k.superseded_by = None;
        if k.title == "Grout ratio" {
            k.state = crate::model::KbState::Superseded;
        }
    }
    second.questions.clear();
    second
        .contacts
        .iter_mut()
        .for_each(|x| x.stamp.updated_at = now);
    let rep = c.store.import(&second, false).unwrap();
    assert_eq!(rep.topics.updated, 3);
    // Budget's question names the contact from outside Kitchen: put it
    // out of the way of the scope rule by checking the pointers alone.
    assert_eq!(c.store.topic(tiles).unwrap().active_folder, Some(folder));
    type Pointers = (Option<i64>, Option<String>, Option<i64>, Option<i64>);
    let kb = |s: &Store, id: i64| -> Pointers {
        s.conn
            .query_row(
                "SELECT context_folder_id, context_branch, created_topic_id, superseded_by
                 FROM kb_entries WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .unwrap()
    };
    assert_eq!(
        kb(&c.store, adhesive),
        (Some(folder.0), Some("site".into()), Some(budget.0), None)
    );
    assert_eq!(kb(&c.store, ratio).3, Some(adhesive));

    // A value the file carries, and that is here, replaces the local one;
    // an entry the file says is live again has no successor.
    let mut third = second.clone();
    let tiles_uuid = third
        .topics
        .iter()
        .find(|t| t.title == "Tiles")
        .unwrap()
        .stamp
        .uuid
        .clone();
    for k in &mut third.knowledge {
        k.stamp.updated_at = now + 1;
        k.created_topic = Some(tiles_uuid.clone());
        k.state = crate::model::KbState::Live;
    }
    c.store.import(&third, false).unwrap();
    assert_eq!(kb(&c.store, adhesive).2, Some(tiles.0));
    assert_eq!(kb(&c.store, ratio).3, None);
}

#[test]
fn a_contacts_epic_stays_when_the_file_gives_none() {
    let mut s = sample();
    let claire =
        s.ts.store
            .create_contact("Paul Alexandre", ContactLevel::Project(s.project), H)
            .unwrap();
    s.ts.store
        .set_report_to(Record::Topic(s.tiles), Some(claire), H)
        .unwrap();
    let mut file =
        s.ts.store
            .export_handover(&whole_kitchen(&s), true)
            .unwrap();
    let mut c = test_support::open();
    c.store.import(&file, false).unwrap();
    c.store
        .conn
        .execute(
            "UPDATE contacts SET epic_id = (SELECT id FROM epics WHERE title = 'Kitchen')
             WHERE name = 'Paul Alexandre'",
            [],
        )
        .unwrap();
    for x in &mut file.contacts {
        x.stamp.updated_at += 60_000;
        x.job_title = Some("Tiler".into());
    }
    c.store.import(&file, false).unwrap();
    let (epic, job): (Option<i64>, String) = c
        .store
        .conn
        .query_row(
            "SELECT epic_id, job_title FROM contacts WHERE name = 'Paul Alexandre'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert!(epic.is_some());
    assert_eq!(job, "Tiler");
}

#[test]
fn the_list_of_changes_is_what_the_import_writes() {
    let mut s = sample();
    let file =
        s.ts.store
            .export_handover(&whole_kitchen(&s), true)
            .unwrap();
    let mut c = test_support::open();
    let first = c
        .store
        .preview_import(&file, Some(ImportInto::OwnProject))
        .unwrap()
        .changes;
    let listed: Vec<(&str, bool)> = first
        .rows
        .iter()
        .map(|r| (r.title.as_str(), r.new))
        .collect();
    assert_eq!(
        listed,
        [
            ("Budget", true),
            ("Kitchen", true),
            ("Tiles", true),
            ("Sink", true)
        ]
    );
    // Acta's own events (created, attached) are not entries here.
    let tiles = &first.rows[2];
    assert_eq!(
        tiles.gains,
        Gains {
            entries: 1,
            notes: 1,
            knowledge: 1,
            files: 1,
            transcripts: 1,
            ..Default::default()
        }
    );
    assert_eq!(first.elsewhere.contacts, 2);
    assert_eq!(first.elsewhere.knowledge, 2);
    c.store.import_into(&file, ImportInto::OwnProject).unwrap();

    later();
    s.ts.store
        .update_topic(
            s.budget,
            TopicPatch {
                status: Some(Status::Blocked),
                state: Some("Waiting for the bank".into()),
                description: Some("Alexandre's budget".into()),
                ..Default::default()
            },
            H,
        )
        .unwrap();
    // A newer time alone is not a change.
    s.ts.store
        .conn
        .execute(
            "UPDATE topics SET updated_at = updated_at + 1000 WHERE id = ?1",
            [s.sink.0],
        )
        .unwrap();
    let second =
        s.ts.store
            .export_handover(&whole_kitchen(&s), true)
            .unwrap();
    let p = c
        .store
        .preview_import(&second, Some(ImportInto::OwnProject))
        .unwrap();
    assert!(p.report.topics.updated >= 2);
    let listed: Vec<&str> = p.changes.rows.iter().map(|r| r.title.as_str()).collect();
    assert_eq!(listed, ["Budget"]);
    let b = &p.changes.rows[0];
    assert_eq!(b.status, Some(Status::Blocked));
    assert!(b.status_changed && b.state && b.description);
    assert!(!b.due && !b.report && b.renamed_from.is_none());
}

/// Two installs holding the same project, with three notes in its inbox.
fn shared_inbox() -> (Sample, TestStore, ProjectId, Vec<crate::model::NoteId>) {
    let mut s = sample();
    let ids = ["First", "Second", "Third"]
        .map(|text| s.ts.store.add_note(s.project, text, H).unwrap())
        .to_vec();
    let mut c = test_support::open();
    c.store
        .import(&s.ts.store.export(Some(s.project)).unwrap(), false)
        .unwrap();
    let own = c.store.projects().unwrap()[0].id;
    later();
    (s, c, own, ids)
}

fn note_here(s: &Store, text: &str) -> crate::model::NoteId {
    let id = s
        .conn
        .query_row("SELECT id FROM notes WHERE text = ?1", [text], |r| r.get(0))
        .unwrap();
    crate::model::NoteId(id)
}

#[test]
fn a_note_the_file_filed_takes_its_own_files_to_its_project() {
    let (mut s, mut c, own, ids) = shared_inbox();
    let here = note_here(&c.store, "First");
    for name in ["local.pdf", "trashed.pdf"] {
        c.store
            .attach(
                AttachOwner::Note(here),
                name,
                AttachSource::Bytes(name.as_bytes().to_vec()),
                H,
                &mut |_, _| {},
            )
            .unwrap();
    }
    c.store
        .conn
        .execute(
            "UPDATE attachments SET deleted_at = 1, deleted_by = 'human' WHERE name = 'trashed.pdf'",
            [],
        )
        .unwrap();
    let other = c.store.create_project("Other", "", H).unwrap();
    let new = topic(&mut s.ts.store, s.project, None, "New here");
    s.ts.store.file_notes(&[ids[0]], new, H).unwrap();
    let file = s.ts.store.export(Some(s.project)).unwrap();
    c.store
        .import_into(&file, ImportInto::Project(other))
        .unwrap();
    assert_consistent(&c.store);
    let at: i64 = c
        .store
        .conn
        .query_row(
            "SELECT project_id FROM notes WHERE id = ?1",
            [here.0],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(at, other.0);
    // Each project's backup still restores on its own.
    for project in [own, other] {
        let backup = c.store.export(Some(project)).unwrap();
        test_support::open().store.import(&backup, false).unwrap();
    }
}

#[test]
fn a_note_dismissed_or_filed_elsewhere_here_stays_so() {
    let (mut s, mut c, own, ids) = shared_inbox();
    let dismissed = note_here(&c.store, "Second");
    let filed = note_here(&c.store, "Third");
    c.store
        .conn
        .execute(
            "UPDATE notes SET filed_at = 5, filed_by = 'human' WHERE id = ?1",
            [dismissed.0],
        )
        .unwrap();
    let sink = find_topic(&c.store, own, "Sink");
    c.store.file_notes(&[filed], sink, H).unwrap();
    later();
    // At the source: the texts change, and Third became a question on Tiles.
    s.ts.store
        .conn
        .execute(
            "UPDATE notes SET updated_at = ?3, text = text || '!',
                    filed_topic_id = CASE id WHEN ?2 THEN ?4 END,
                    filed_at = CASE id WHEN ?2 THEN ?3 END
             WHERE id IN (?1, ?2)",
            [ids[1].0, ids[2].0, crate::time::now_ms(), s.tiles.0],
        )
        .unwrap();
    s.ts.store
        .ask(
            NewQuestion {
                owner: Owner::Topic(s.tiles),
                text: "Third?".into(),
                asked_to: None,
                expected_on: None,
            },
            H,
        )
        .unwrap();
    s.ts.store
        .conn
        .execute(
            "UPDATE notes SET filed_question_id = (SELECT id FROM questions WHERE text = 'Third?')
             WHERE id = ?1",
            [ids[2].0],
        )
        .unwrap();
    let file = s.ts.store.export(Some(s.project)).unwrap();
    c.store.import_into(&file, ImportInto::OwnProject).unwrap();
    let read = |id: crate::model::NoteId| -> (String, Option<i64>, Option<i64>, Option<i64>) {
        c.store
            .conn
            .query_row(
                "SELECT text, filed_at, filed_topic_id, filed_question_id FROM notes WHERE id = ?1",
                [id.0],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .unwrap()
    };
    assert_eq!(read(dismissed), ("Second!".into(), Some(5), None, None));
    let third = read(filed);
    assert_eq!(
        (third.0.as_str(), third.2, third.3),
        ("Third!", Some(sink.0), None)
    );
}

#[test]
fn a_note_that_became_a_question_goes_with_it_unless_it_was_settled_here() {
    let (mut s, mut c, own, ids) = shared_inbox();
    let dismissed = note_here(&c.store, "First");
    c.store
        .conn
        .execute(
            "UPDATE notes SET filed_at = 5, filed_by = 'human' WHERE id = ?1",
            [dismissed.0],
        )
        .unwrap();
    // Second is open here and answers a question of the project.
    let open = note_here(&c.store, "Second");
    c.store
        .conn
        .execute(
            "UPDATE notes SET answers = (SELECT id FROM questions WHERE text = 'Overall budget?')
             WHERE id = ?1",
            [open.0],
        )
        .unwrap();
    // The project here has its own place in the sidebar.
    c.store
        .conn
        .execute("UPDATE projects SET position = 7 WHERE id = ?1", [own.0])
        .unwrap();
    let other = c.store.create_project("Other", "", H).unwrap();
    for id in &ids[..2] {
        s.ts.store
            .note_to_question(*id, Owner::Project(s.project), H)
            .unwrap();
    }
    s.ts.store
        .conn
        .execute(
            "UPDATE projects SET updated_at = ?1",
            [crate::time::now_ms()],
        )
        .unwrap();
    let file = s.ts.store.export(Some(s.project)).unwrap();
    c.store
        .import_into(&file, ImportInto::Project(other))
        .unwrap();
    c.store.import_into(&file, ImportInto::OwnProject).unwrap();
    assert_consistent(&c.store);
    let read = |id: crate::model::NoteId| -> (i64, Option<i64>, Option<i64>) {
        c.store
            .conn
            .query_row(
                "SELECT project_id, filed_question_id, answers FROM notes WHERE id = ?1",
                [id.0],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap()
    };
    assert_eq!(read(dismissed), (own.0, None, None), "still dismissed");
    let (project, became, answers) = read(open);
    assert_eq!(project, other.0);
    assert!(became.is_some(), "it says which question it became");
    assert_eq!(answers, None);
    let position: i64 = c
        .store
        .conn
        .query_row(
            "SELECT position FROM projects WHERE id = ?1",
            [own.0],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(position, 7);
}
