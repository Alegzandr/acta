//! The undo of an import (ADR 0020, 5), on imports written by `fill`
//! itself: the outline is what the person agrees to, so the rules are read
//! from it.

use std::collections::BTreeMap;
use std::path::PathBuf;

use super::test_support::{TestStore, open};
use super::*;
use crate::agent::args::FillArgs;
use crate::agent::fill::Desk;
use crate::agent::{Agent, Session};
use crate::claude_settings::LOCAL_SETTINGS;
use crate::model::*;

/// Restoring one, on the same worlds.
#[path = "imports_restore_tests.rs"]
mod restore;

const H: Author = Author::Human;

struct World {
    t: TestStore,
    dir: tempfile::TempDir,
    desk: Desk,
    session: Session,
}

fn world() -> World {
    let dir = tempfile::tempdir().unwrap();
    for d in ["home/.claude", "home/repo/.git/refs"] {
        std::fs::create_dir_all(dir.path().join(d)).unwrap();
    }
    let head = dir.path().join("home/repo/.git/HEAD");
    std::fs::write(head, "ref: refs/heads/main\n").unwrap();
    let home = std::fs::canonicalize(dir.path().join("home")).unwrap();
    let mut session = Session::unbound(Author::Claude);
    session.dir = Some(home.join("repo"));
    World {
        t: open(),
        desk: Desk::at(Some(home.clone()), Some(home.join(".claude"))),
        dir,
        session,
    }
}

/// A world with a project of the person's, not linked.
fn mine() -> (World, ProjectId) {
    let mut w = world();
    let p = w.s().create_project("Harbour", "", H).unwrap();
    w.session.project = Some(p);
    (w, p)
}

impl World {
    fn s(&mut self) -> &mut Store {
        &mut self.t.store
    }

    fn repo(&self) -> PathBuf {
        std::fs::canonicalize(self.dir.path().join("home/repo")).unwrap()
    }

    fn settings(&self) -> PathBuf {
        self.repo().join(LOCAL_SETTINGS)
    }

    fn call(&mut self, a: FillArgs) -> crate::agent::fill::Filled {
        let mut agent = Agent {
            store: &mut self.t.store,
            session: &mut self.session,
        };
        self.desk.call(&mut agent, a, 1_000)
    }

    fn part(&mut self, outline: &str, batch: Option<ImportId>) -> ImportId {
        let dry = self.call(FillArgs {
            outline: Some(outline.into()),
            batch: batch.map(|b| b.to_string()),
            ..FillArgs::default()
        });
        let code = dry.code.unwrap_or_else(|| panic!("{:?}", dry.reply));
        let done = self.call(FillArgs {
            confirm: Some(code),
            ..FillArgs::default()
        });
        done.reply.unwrap();
        self.s().imports(None).unwrap()[0].id
    }

    fn fill(&mut self, outline: &str) -> ImportId {
        self.part(outline, None)
    }

    fn dry(&mut self, outline: &str) -> String {
        let f = self.call(FillArgs {
            outline: Some(outline.into()),
            ..FillArgs::default()
        });
        f.reply.unwrap_or_else(|e| e)
    }

    fn preview(&mut self, id: ImportId) -> UndoPreview {
        self.s().undo_import_preview(id).unwrap()
    }

    /// Undoes as the person who read the numbers just now.
    fn undo(&mut self, id: ImportId) -> UndoPreview {
        let p = self.preview(id);
        assert_eq!(p.blocked, None);
        let done = self.s().undo_import(id, &p, H).unwrap();
        assert_eq!(
            done,
            UndoOutcome::Undone {
                settings_left: false
            }
        );
        let foreign: i64 = self.rows("SELECT count(*) FROM pragma_foreign_key_check");
        assert_eq!(foreign, 0);
        p
    }

    fn rows(&mut self, sql: &str) -> i64 {
        self.s().conn.query_row(sql, [], |r| r.get(0)).unwrap()
    }

    /// Every key: what it names, the import that holds it, its hashes.
    fn keys(&mut self) -> BTreeMap<String, (i64, i64, String)> {
        let mut stmt = self
            .t
            .store
            .conn
            .prepare("SELECT key, record_id, import_id, fields FROM import_keys")
            .unwrap();
        stmt.query_map([], |r| Ok((r.get(0)?, (r.get(1)?, r.get(2)?, r.get(3)?))))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap()
    }

    /// The delete batch of a record, `None` when it is live.
    fn batch(&mut self, table: &str, id: i64) -> Option<String> {
        self.s()
            .conn
            .query_row(
                &format!("SELECT deleted_batch FROM {table} WHERE id = ?1"),
                [id],
                |r| r.get(0),
            )
            .unwrap()
    }

    fn uuid(&mut self, id: ImportId) -> String {
        self.s().import_record(id).unwrap().uuid
    }

    fn patch(&mut self, t: i64, patch: TopicPatch) {
        self.s().update_topic(TopicId(t), patch, H).unwrap();
    }

    fn topic(&mut self, t: i64) -> Topic {
        self.s().topic(TopicId(t)).unwrap()
    }
}

fn title(t: &str) -> TopicPatch {
    TopicPatch {
        title: Some(t.into()),
        ..TopicPatch::default()
    }
}

fn topic_of(p: ProjectId, epic: Option<i64>, title: &str) -> NewTopic {
    NewTopic {
        project: p,
        epic: epic.map(EpicId),
        title: title.into(),
        description: String::new(),
        status: Status::Planned,
    }
}

const FIRST: &str = r#"project "Harbour" · link
contact "Marie Dubois" · Head of legal, Acme [csv:12]
epic "Storage" · due 2027-01-15 [notes:storage]
  topic "Encrypted database" · active · report Marie Dubois [todo:4]
    question "May backups leave the EU?" · asked Marie Dubois
    entry decision 2026-10-02: Raw 32-byte key (Alexandre)
topic "Release checklist" · draft
note "Ask Alexandre about the logo" [notes:3]
memory project "Clippy runs with -D warnings" [notes:4]
  summary: CI fails on any clippy warning.
  > The CI job runs cargo clippy with -D warnings.
"#;

/// The first import made the project from the folder.
fn first() -> (World, ImportId) {
    let mut w = world();
    let id = w.fill(FIRST);
    w.session.project = Some(w.t.store.import_record(id).unwrap().project);
    (w, id)
}

#[test]
fn a_first_fill_goes_whole_in_one_batch() {
    let (mut w, id) = first();
    assert!(w.settings().exists());
    let p = w.undo(id);
    assert_eq!(p.project, Some((ProjectId(1), "Harbour".into())));
    // Every record of the import, its folder and Acta's events aside.
    assert_eq!((p.records, p.added), (9, 0));
    assert_eq!((p.values, p.values_kept, p.contacts_kept), (0, 0, 0));
    let link = p.link.unwrap();
    assert!(link.unlinked && !link.shared && !link.unreachable);
    assert_eq!((link.settings, link.settings_kept), (1, 0));

    let uuid = w.uuid(id);
    for table in [
        "projects",
        "epics",
        "topics",
        "entries",
        "questions",
        "contacts",
        "notes",
        "kb_entries",
        "folders",
    ] {
        let other = w.rows(&format!(
            "SELECT count(*) FROM {table} WHERE deleted_batch IS NOT '{uuid}' OR deleted_by <> 'human'"
        ));
        assert_eq!(other, 0, "{table}");
    }
    assert!(w.keys().is_empty());
    // The file and its folder were Acta's: both are gone.
    assert!(!w.repo().join(".claude").exists());
    let repo = w.repo();
    assert_eq!(w.s().resolve_folder(&repo).unwrap(), None);
    let index = w.s().data_dir().join(crate::link_index::FILE);
    let index = std::fs::read_to_string(index).unwrap_or_default();
    assert!(!index.contains("repo"), "{index}");

    let i = w.s().import_record(id).unwrap();
    assert!(i.undone_at.is_some() && i.seen_at.is_some() && i.notice_closed_at.is_some());
    assert_eq!(i.undone_by, Some(H));
    // Kept for a restore: the records with their keys, and the link.
    assert_eq!(w.s().import_records(id).unwrap().len(), 9);
    assert!(i.folder.is_some() && i.folder_path.is_some());
    assert_eq!(i.settings, ["autoMemoryEnabled"]);
    assert!(
        w.s()
            .snapshots()
            .unwrap()
            .iter()
            .any(|s| s.kind == SnapshotKind::Restore)
    );
    // The one from before the import is still there too.
    assert!(
        w.s()
            .snapshots()
            .unwrap()
            .iter()
            .any(|s| s.kind == SnapshotKind::Import)
    );

    // The folder is free again: the same outline makes a new project.
    w.session.project = None;
    let again = w.fill(FIRST);
    assert_eq!(w.s().import_record(again).unwrap().project, ProjectId(2));
}

/// A restore binds the keys again from the items alone, and the batch
/// brings back every record.
#[test]
fn an_undone_import_keeps_what_a_restore_needs() {
    let (mut w, id) = first();
    let keys = w.keys();
    w.undo(id);
    let mut again = BTreeMap::new();
    for i in w.s().undo_items(id).unwrap() {
        assert!(i.bound && i.previous.is_none());
        let hashes: BTreeMap<_, _> = i.fields.iter().map(|(n, k)| (n, &k.wrote)).collect();
        let hashes = serde_json::to_string(&hashes).unwrap();
        again.insert(i.key.unwrap(), (i.id, id.0, hashes));
    }
    assert_eq!(again, keys);
    // Whole or not at all: none of its records comes back alone.
    let alone = w.s().restore(Record::Project(ProjectId(1)), H);
    assert!(alone.unwrap_err().to_string().starts_with("I-1 is in"));
    w.s().restore_many(&[id], H).unwrap();
    for t in ["topics", "entries", "kb_entries", "contacts", "folders"] {
        let gone = format!("SELECT count(*) FROM {t} WHERE deleted_at IS NOT NULL");
        assert_eq!(w.rows(&gone), 0, "{t}");
    }
}

#[test]
fn what_was_added_under_it_goes_and_is_counted() {
    let (mut w, p) = mine();
    w.fill("epic \"Docks\"\n  topic \"Lights\"\ntopic \"Gates\"");
    let id = ImportId(1);
    let t = w
        .s()
        .create_topic(topic_of(p, Some(1), "Added"), H)
        .unwrap();
    let e = NewEntry {
        kind: EntryKind::Progress,
        text: "Checked by Alexandre".into(),
        state: None,
        status: None,
    };
    let e = w.s().log(t, e, H).unwrap().id;
    let outside = w.s().create_topic(topic_of(p, None, "Outside"), H).unwrap();
    let u = w.undo(id);
    assert_eq!((u.records, u.added), (5, 2));
    assert_eq!((u.project, u.link), (None, None));
    let uuid = Some(w.uuid(id));
    assert_eq!(w.batch("topics", t.0), uuid);
    assert_eq!(w.batch("entries", e.0), uuid);
    assert!(w.s().topic(outside).is_ok() && w.s().project(p).is_ok());
}

#[test]
fn a_record_deleted_before_keeps_its_own_delete() {
    let (mut w, _) = mine();
    let id =
        w.fill("epic \"Docks\"\n  topic \"Lights\"\n    question \"How many?\"\ntopic \"Gates\"");
    w.s().delete(Record::Topic(TopicId(1)), H).unwrap();
    let (topic, question) = (w.batch("topics", 1), w.batch("questions", 1));
    let u = w.undo(id);
    assert_eq!((u.records, u.added), (2, 0));
    assert_eq!(w.batch("topics", 1), topic);
    assert_eq!(w.batch("questions", 1), question);
    assert_eq!(w.batch("epics", 1), Some(w.uuid(id)));
    // Its key goes with the others: nothing holds the outline back.
    assert!(w.keys().is_empty());
}

#[test]
fn a_rerun_undone_is_the_first_import_again() {
    let (mut w, _) = first();
    let (keys, one) = (w.keys(), w.topic(1));
    // The project's own line is only for the import that makes it.
    let source = FIRST.split_once('\n').unwrap().1;
    let next = source
        .replace(
            "\"Encrypted database\" · active · report Marie Dubois",
            "\"The database\" · blocked · due 2027-02-01",
        )
        .replace("2027-01-15", "2027-03-01")
        .replace(
            "leave the EU?\" · asked Marie Dubois",
            "leave the EU?\" · due 2027-01-20",
        )
        .replace("about the logo", "about the colours")
        .replace("fails on any", "refuses any")
        + "topic \"New one\" [notes:9]\n  > What Alexandre added to the list.\n";
    let id = w.fill(&next);
    let changed = w.topic(1);
    assert_eq!(
        (changed.title.as_str(), changed.status),
        ("The database", Status::Blocked)
    );
    let u = w.undo(id);
    assert_eq!((u.records, u.added, u.values_kept), (1, 0, 0));
    assert!(u.values >= 6, "{u:?}");
    assert_eq!((u.project, u.link), (None, None));

    let back = w.topic(1);
    assert_eq!(
        (back.title, back.status, back.due_on, back.report.to),
        (one.title, one.status, one.due_on, one.report.to)
    );
    let epic = w.s().epic(EpicId(1)).unwrap();
    assert_eq!(epic.due_on.unwrap().to_string(), "2027-01-15");
    let q = w.s().question(QuestionId(1)).unwrap();
    assert_eq!(q.expected_on, None);
    assert!(w.s().note(NoteId(1)).unwrap().text.contains("logo"));
    assert!(
        w.s()
            .kb_entry(KbId(1))
            .unwrap()
            .summary
            .contains("fails on any")
    );
    // Keys and hashes as the first import left them, the link untouched.
    assert_eq!(w.keys(), keys);
    assert!(w.settings().exists());

    // So the third run changes nothing, then writes what the second did.
    let same = w.dry(source);
    assert!(
        same.contains("0 updated") && !same.contains("kept"),
        "{same}"
    );
    let id = w.fill(&next);
    assert_eq!(w.topic(1).title, "The database");
    let items = w.s().import_records(id).unwrap();
    assert!(items.iter().any(|i| i.action == ImportAction::Updated));
}

#[test]
fn a_value_changed_since_stays() {
    let (mut w, _) = mine();
    w.fill("topic \"Lights\" · planned [n:1]\n  > From the list.");
    w.fill("topic \"Dock lights\" · active [n:1]\n  > From the new list.");
    w.patch(1, title("The lights of Alexandre"));
    let u = w.undo(ImportId(2));
    assert_eq!((u.records, u.values, u.values_kept), (0, 2, 1));
    let t = w.topic(1);
    assert_eq!(t.title, "The lights of Alexandre");
    assert_eq!(
        (t.status, t.description.as_str()),
        (Status::Planned, "From the list.")
    );
    // The key compares with what the first import wrote: the title is the
    // person's from now on.
    let dry = w.dry("topic \"Dock lights\" · done [n:1]\n  > From the list.");
    assert!(dry.contains("1 updated, 1 field kept"), "{dry}");
}

#[test]
fn a_value_put_back_by_hand_is_not_counted() {
    let (mut w, _) = mine();
    w.fill("topic \"Lights\" [n:1]");
    let id = w.fill("topic \"Dock lights\" [n:1]");
    w.patch(1, title("Lights"));
    let u = w.undo(id);
    assert_eq!((u.values, u.values_kept), (0, 0));
}

#[test]
fn a_record_updated_then_deleted_is_left_in_the_trash() {
    let (mut w, _) = mine();
    w.fill("topic \"Lights\" [n:1]");
    let id = w.fill("topic \"Dock lights\" [n:1]");
    w.s().delete(Record::Topic(TopicId(1)), H).unwrap();
    let batch = w.batch("topics", 1);
    let u = w.undo(id);
    assert_eq!((u.records, u.values, u.values_kept), (0, 0, 1));
    assert_eq!(w.batch("topics", 1), batch);
    w.s().restore(Record::Topic(TopicId(1)), H).unwrap();
    assert_eq!(w.topic(1).title, "Dock lights");
}

#[test]
fn an_updated_topic_that_goes_leaves_nothing_live_behind() {
    let (mut w, _) = mine();
    w.fill("topic \"Lights\" · planned [n:1]");
    let id = w.fill("epic \"Docks\"\ntopic \"Lights\" · active [n:1]");
    // The person puts it under the import's epic.
    let patch = TopicPatch {
        epic: Some(Some(EpicId(1))),
        ..TopicPatch::default()
    };
    w.patch(1, patch);
    let u = w.undo(id);
    assert_eq!((u.records, u.added, u.values), (2, 1, 1));
    // The event of the value put back went too.
    assert_eq!(
        w.rows("SELECT count(*) FROM entries WHERE deleted_at IS NULL"),
        0
    );
}

#[test]
fn a_contact_named_from_outside_stays() {
    let (mut w, p) = mine();
    let mine = w.s().create_topic(topic_of(p, None, "Mine"), H).unwrap();
    let id = w.fill(
        "contact \"Marie Dubois\" [c:1]\ncontact \"Paul Morel\" [c:2]\n\
         topic \"Lights\" · report Paul Morel [n:1]",
    );
    w.s()
        .set_report_to(Record::Topic(mine), Some(ContactId(1)), H)
        .unwrap();
    // One is named by the import alone, the other by a topic of the person.
    let u = w.undo(id);
    assert_eq!((u.records, u.contacts_kept), (2, 1));
    assert!(w.s().contact(ContactId(1)).is_ok());
    assert_eq!(w.batch("contacts", 2), Some(w.uuid(id)));
    // Released with the rest, and found again by name.
    assert!(w.keys().is_empty());
    let dry = w.dry("contact \"Marie Dubois\" [c:1]\ntopic \"X\" · report Marie Dubois");
    assert!(dry.contains("1 existing: C-1"), "{dry}");
}

#[test]
fn a_contact_named_only_by_a_value_that_goes_back_does_not_stay() {
    let (mut w, _) = mine();
    w.fill("contact \"Alexandre\" [c:1]\ntopic \"Lights\" · report Alexandre [n:1]");
    let id = w.fill("contact \"Paul Morel\" [c:2]\ntopic \"Lights\" · report Paul Morel [n:1]");
    let u = w.undo(id);
    assert_eq!((u.records, u.values, u.contacts_kept), (1, 1, 0));
    let to = w.topic(1).report.to.unwrap();
    assert_eq!((to.id, to.in_trash), (ContactId(1), false));
}

#[test]
fn a_person_who_is_gone_is_not_named_again() {
    let (mut w, _) = mine();
    w.fill("contact \"Alexandre\" [c:1]\ntopic \"Lights\" · report Alexandre [n:1]");
    let id = w.fill("contact \"Paul Morel\" [c:2]\ntopic \"Lights\" · report Paul Morel [n:1]");
    w.s().delete(Record::Contact(ContactId(1)), H).unwrap();
    // Paul is then still named, by a topic that stays: he stays.
    let u = w.undo(id);
    assert_eq!(
        (u.records, u.values, u.values_kept, u.contacts_kept),
        (0, 0, 1, 1)
    );
    assert_eq!(w.topic(1).report.to.unwrap().id, ContactId(2));
}

#[test]
fn a_contact_the_person_merged_theirs_into_stays() {
    let (mut w, p) = mine();
    let theirs = w
        .s()
        .create_contact("M. Dubois", ContactLevel::Project(p), H)
        .unwrap();
    let id = w.fill("contact \"Marie Dubois\" [c:1]\ntopic \"Lights\"");
    let new = w.rows("SELECT max(id) FROM contacts");
    w.s().merge_contacts(theirs, ContactId(new), H).unwrap();
    let u = w.undo(id);
    assert_eq!((u.records, u.contacts_kept), (1, 1));
    assert!(w.s().contact(ContactId(new)).is_ok());
}

const RULE: &str = "memory project \"Clippy runs with -D warnings\" [m:1]\n  summary: CI fails on any clippy warning.\n  > The CI job runs cargo clippy with -D warnings.\n";
const NEWER: &str = "memory project \"The harbour opens at six\" · supersedes K-1 [m:2]\n  summary: Boats enter from six.\n  > The gates open at six every day.\n";

#[test]
fn a_superseded_memory_is_live_again_unless_changed() {
    let (mut w, _) = mine();
    w.fill(RULE);
    let id = w.fill(NEWER);
    assert_eq!(w.s().kb_entry(KbId(1)).unwrap().state, KbState::Superseded);
    let u = w.undo(id);
    assert_eq!((u.records, u.values, u.values_kept), (1, 1, 0));
    let k = w.s().kb_entry(KbId(1)).unwrap();
    assert_eq!((k.state, k.superseded_by), (KbState::Live, None));

    // Retired by the person since: it stays retired.
    let id = w.fill(NEWER);
    w.s().kb_make_live(KbId(1), H).unwrap();
    w.s()
        .kb_retire(
            KbId(1),
            None,
            "Alexandre says so",
            &KbWriteCtx::default(),
            H,
        )
        .unwrap();
    let u = w.undo(id);
    assert_eq!((u.values, u.values_kept), (0, 1));
    assert_eq!(w.s().kb_entry(KbId(1)).unwrap().state, KbState::Retired);
}

/// A memory of the person's, at project level.
fn written(w: &mut World, p: ProjectId, title: &str, body: &str) -> KbId {
    let new = NewKb {
        owner: Owner::Project(p),
        kind: KbKind::Memory,
        title: title.into(),
        summary: "By Alexandre.".into(),
        body: body.into(),
        from_file: false,
    };
    w.s().kb_create(new, H).unwrap()
}

/// The person's memories K-1 (merged) and K-2 (replaced) end in K-3 of the
/// import, which is returned.
fn ended_in_an_import(w: &mut World, p: ProjectId) -> ImportId {
    let tide = "Boats over ten metres wait for the tide at the outer wall.";
    let one = written(w, p, "Large boats wait for the tide", tide);
    let two = written(w, p, "Gates", "The gates open at seven.");
    let id = w.fill(&NEWER.replace(" · supersedes K-1", ""));
    w.s().kb_merge(KbId(3), one, H).unwrap();
    w.s().kb_replace_with(KbId(3), &[two], H).unwrap();
    id
}

#[test]
fn what_the_person_ended_in_an_imported_memory_is_live_again() {
    let (mut w, p) = mine();
    let id = ended_in_an_import(&mut w, p);
    let u = w.undo(id);
    assert_eq!((u.records, u.added, u.edited), (1, 0, 1));
    assert_eq!((u.values, u.values_kept), (2, 0));
    for k in [1, 2] {
        let k = w.s().kb_entry(KbId(k)).unwrap();
        assert_eq!((k.state, k.superseded_by), (KbState::Live, None));
    }
    // What was merged in is still in the one in the trash.
    let n = "SELECT count(*) FROM kb_entries WHERE id = 3 AND body LIKE '%outer wall%'";
    assert_eq!(w.rows(n), 1);
    assert_eq!(w.batch("kb_entries", 3), Some(w.uuid(id)));

    // A supersede of the import's own, taken over by a merge: once.
    let (mut w, _) = mine();
    w.fill(RULE);
    let id = w.fill(&format!(
        "{NEWER}memory project \"Boats dock on the left\"\n  summary: Port side.\n  > Always dock on the left.\n"
    ));
    w.s().kb_make_live(KbId(1), H).unwrap();
    w.s().kb_merge(KbId(3), KbId(1), H).unwrap();
    let u = w.undo(id);
    assert_eq!((u.records, u.values, u.values_kept), (2, 1, 0));
    assert_eq!(w.s().kb_entry(KbId(1)).unwrap().state, KbState::Live);
}

#[test]
fn what_the_person_settled_past_the_import_stays_settled() {
    let (mut w, p) = mine();
    let id = ended_in_an_import(&mut w, p);
    // The import's was merged into one that stays, with what it held.
    let last = written(&mut w, p, "Harbour rules", "Read them on the wall.");
    w.s().kb_merge(last, KbId(3), H).unwrap();
    let u = w.undo(id);
    assert_eq!((u.values, u.edited), (0, 1));
    assert_eq!(w.s().kb_entry(KbId(1)).unwrap().state, KbState::Superseded);
    assert!(w.s().kb_entry(last).unwrap().body.contains("outer wall"));

    // Retired by the person: so is what they put into it.
    let (mut w, p) = mine();
    let id = ended_in_an_import(&mut w, p);
    w.s()
        .kb_retire(KbId(3), None, "", &KbWriteCtx::default(), H)
        .unwrap();
    assert_eq!(w.undo(id).values, 0);
    assert_eq!(w.s().kb_entry(KbId(1)).unwrap().state, KbState::Superseded);
}

#[test]
fn a_record_settled_since_keeps_what_it_says() {
    let (mut w, _) = mine();
    w.fill(&format!(
        "topic \"Lights\" [t:1]\n  question \"How many?\" [q:1]\nnote \"Ask about the logo\" [n:1]\n{RULE}"
    ));
    let id = w.fill(&format!(
        "topic \"Lights\" [t:1]\n  question \"How many boats?\" [q:1]\nnote \"Ask Alexandre\" [n:1]\n{}",
        RULE.replace("fails on", "refuses")
    ));
    w.s()
        .answer(QuestionId(1), Some("Forty."), false, H)
        .unwrap();
    w.s().file_notes(&[NoteId(1)], TopicId(1), H).unwrap();
    w.s()
        .kb_retire(KbId(1), None, "", &KbWriteCtx::default(), H)
        .unwrap();
    let u = w.undo(id);
    assert_eq!((u.values, u.values_kept), (0, 3));
    assert_eq!(
        w.s().question(QuestionId(1)).unwrap().text,
        "How many boats?"
    );
    assert_eq!(w.s().note(NoteId(1)).unwrap().text, "Ask Alexandre");
    assert!(w.s().kb_entry(KbId(1)).unwrap().summary.contains("refuses"));
}

#[test]
fn a_memorys_verified_date_goes_back_with_its_text() {
    let (mut w, _) = mine();
    w.fill(RULE);
    let sql = "UPDATE kb_entries SET verified_at = 5000";
    w.s().conn.execute(sql, []).unwrap();
    let next = RULE.replace("runs cargo", "calls cargo");
    let id = w.fill(&next);
    let was = |w: &mut World| {
        let k = w.s().kb_entry(KbId(1)).unwrap();
        (k.verified_at, k.verified_by, k.body.contains("calls cargo"))
    };
    assert!(was(&mut w).0 > 5000);
    let u = w.undo(id);
    assert_eq!((u.values, u.values_kept), (1, 0));
    assert_eq!(was(&mut w), (5000, Author::Claude, false));

    // What the person vouched for was the import's text.
    let id = w.fill(&next);
    w.s()
        .kb_verify(KbId(1), None, &[], &KbWriteCtx::default(), H)
        .unwrap();
    let u = w.undo(id);
    assert_eq!((u.values, u.values_kept), (1, 0));
    assert_eq!(was(&mut w), (5000, Author::Claude, false));

    // Their own text is theirs, and so is its date.
    let id = w.fill(&next);
    let edit = KbUpdate {
        expected_rev: None,
        title: None,
        summary: None,
        edit: KbEdit::Body("Alexandre calls cargo clippy by hand.".into()),
    };
    w.s()
        .kb_update_with(KbId(1), edit, &KbWriteCtx::default(), H)
        .unwrap();
    let u = w.undo(id);
    assert_eq!((u.values, u.values_kept), (0, 1));
    assert_eq!((was(&mut w).1, was(&mut w).2), (H, true));
}

#[test]
fn records_changed_since_are_counted() {
    let (mut w, p) = mine();
    let id = w.fill(&format!(
        "contact \"Marie Dubois\" [c:1]\nepic \"Docks\" · report Marie Dubois\n  topic \"Lights\"\n    question \"How many?\"\n  topic \"Gates\"\nnote \"Ask about the logo\"\n{RULE}"
    ));
    // Not the person's: a later part of the same import.
    let id = w.part("epic \"Docks\" · due 2027-01-15", Some(id));
    assert_eq!(w.preview(id).edited, 0);
    let read = w.preview(id);
    let mut expect = 0;
    let mut one_more = |w: &mut World| {
        expect += 1;
        assert_eq!(w.preview(id).edited, expect);
    };
    w.patch(1, title("The lights"));
    one_more(&mut w);
    w.s()
        .answer(QuestionId(1), Some("Forty."), false, H)
        .unwrap();
    one_more(&mut w);
    w.s().file_notes(&[NoteId(1)], TopicId(1), H).unwrap();
    one_more(&mut w);
    w.s()
        .set_reported(Record::Epic(EpicId(1)), true, H)
        .unwrap();
    one_more(&mut w);
    w.s()
        .kb_retire(KbId(1), None, "", &KbWriteCtx::default(), H)
        .unwrap();
    one_more(&mut w);
    // One added is not one changed, and one deleted before does not go.
    let mine = w
        .s()
        .create_topic(topic_of(p, Some(1), "Added"), H)
        .unwrap();
    w.patch(mine.0, title("Added by Alexandre"));
    w.patch(2, title("The gates"));
    w.s().delete(Record::Topic(TopicId(2)), H).unwrap();
    let now = w.preview(id);
    assert_eq!((now.edited, now.added), (5, 1));
    // A confirmation read before is refused.
    let changed = w.s().undo_import(id, &read, H).unwrap();
    assert_eq!(changed, UndoOutcome::Changed(now));
    assert_eq!(w.undo(id).edited, 5);
}

#[test]
fn a_change_alone_moves_the_numbers() {
    let (mut w, p) = mine();
    let id = w.fill("contact \"Marie Dubois\" [c:1]\ntopic \"Lights\" · report Marie Dubois");
    let read = w.preview(id);
    // The same person under another contact is no change of the topic.
    let to = w
        .s()
        .create_contact("M. Dubois", ContactLevel::Project(p), H)
        .unwrap();
    w.s().merge_contacts(ContactId(1), to, H).unwrap();
    assert_eq!(w.preview(id).edited, 0);
    let (mut w, _) = mine();
    let id2 = w.fill("contact \"Marie Dubois\" [c:1]\ntopic \"Lights\" · report Marie Dubois");
    assert_eq!((id, &w.preview(id2)), (id2, &read));
    w.patch(1, title("The lights"));
    let UndoOutcome::Changed(now) = w.s().undo_import(id, &read, H).unwrap() else {
        panic!("undone on old numbers");
    };
    assert_eq!(now, UndoPreview { edited: 1, ..read });
}

#[test]
fn a_memory_updated_then_superseded_by_the_same_import_gets_both_back() {
    let (mut w, _) = mine();
    w.fill(RULE);
    let keys = w.keys();
    let id = w.fill(&RULE.replace("fails on", "refuses"));
    let last = w.part(NEWER, Some(id));
    assert_eq!(last, id);
    let u = w.undo(id);
    assert_eq!((u.records, u.values, u.values_kept), (1, 2, 0));
    let k = w.s().kb_entry(KbId(1)).unwrap();
    assert_eq!(k.state, KbState::Live);
    assert!(k.summary.contains("fails on"));
    assert_eq!(w.keys(), keys);
}

#[test]
fn an_import_in_parts_is_one_undo() {
    let (mut w, _) = mine();
    w.fill("topic \"Lights\" · planned [n:1]");
    let keys = w.keys();
    let id = w.fill("epic \"Docks\" [n:0]\ntopic \"Dock lights\" [n:1]");
    w.part(
        "epic \"The docks\" [n:0]\n  topic \"Gates\" [n:2]\ntopic \"All dock lights\" · active [n:1]",
        Some(id),
    );
    // Written twice: the value before the first part is the one to go to.
    let u = w.undo(id);
    assert_eq!((u.records, u.added, u.values, u.values_kept), (2, 0, 2, 0));
    let t = w.topic(1);
    assert_eq!((t.title.as_str(), t.status), ("Lights", Status::Planned));
    assert_eq!(w.keys(), keys);
    let e = w.s().import_next_part(id, ProjectId(1)).unwrap_err();
    assert!(e.to_string().contains("was undone"), "{e}");
}

#[test]
fn an_adopted_record_only_loses_its_key() {
    let (mut w, p) = mine();
    w.s().create_topic(topic_of(p, None, "Mine"), H).unwrap();
    let id = w.fill("topic = T-1 [gh#1]\ntopic \"New\"");
    assert_eq!(w.keys()["gh#1"].0, 1);
    let u = w.undo(id);
    assert_eq!((u.records, u.values), (1, 0));
    assert!(w.keys().is_empty());
    assert_eq!(w.topic(1).title, "Mine");
}

#[test]
fn only_the_newest_is_undone_and_once() {
    let (mut w, p) = mine();
    w.fill("topic \"One\" [n:1]");
    w.fill("topic \"Two\" [n:2]");
    w.fill("topic \"Three\" [n:3]");
    let blocked = |w: &mut World, id: i64| w.preview(ImportId(id)).blocked;
    assert_eq!(blocked(&mut w, 1), Some(UndoBlocked::Newer(ImportId(3))));
    let asked = w.preview(ImportId(1));
    let e = w.s().undo_import(ImportId(1), &asked, H).unwrap_err();
    assert!(e.to_string().contains("undo I-3 first"), "{e}");
    w.undo(ImportId(3));
    assert_eq!(blocked(&mut w, 3), Some(UndoBlocked::Undone));
    assert_eq!(blocked(&mut w, 1), Some(UndoBlocked::Newer(ImportId(2))));
    w.undo(ImportId(2));
    assert_eq!(blocked(&mut w, 1), None);
    // Another project's import holds nothing back.
    let other = w.s().create_project("Other", "", H).unwrap();
    w.session.project = Some(other);
    w.fill("topic \"Elsewhere\"");
    assert_eq!(blocked(&mut w, 1), None);
    w.s().delete(Record::Project(p), H).unwrap();
    assert_eq!(blocked(&mut w, 1), Some(UndoBlocked::ProjectInTrash(p)));
}

#[test]
fn numbers_that_moved_undo_nothing() {
    let (mut w, p) = mine();
    let id = w.fill("epic \"Docks\"");
    let read = w.preview(id);
    w.s()
        .create_topic(topic_of(p, Some(1), "Added"), H)
        .unwrap();
    let UndoOutcome::Changed(now) = w.s().undo_import(id, &read, H).unwrap() else {
        panic!("undone on old numbers");
    };
    assert_eq!((now.records, now.added), (2, 1));
    assert!(w.s().epic(EpicId(1)).is_ok());
    assert_eq!(w.s().import_record(id).unwrap().undone_at, None);
    // Under the lock too, when the write lands after the first check.
    let moved = w.s().atomically(|s| s.undo_in(id, &read, H)).unwrap();
    assert!(!moved);
    assert!(w.s().epic(EpicId(1)).is_ok());
}

#[test]
fn a_settings_key_changed_since_stays() {
    let (mut w, id) = first();
    std::fs::write(
        w.settings(),
        "{\"autoMemoryEnabled\": true, \"model\": \"opus\"}\n",
    )
    .unwrap();
    let u = w.undo(id);
    let link = u.link.unwrap();
    assert_eq!((link.settings, link.settings_kept), (0, 1));
    let text = std::fs::read_to_string(w.settings()).unwrap();
    assert!(text.contains("true") && text.contains("opus"), "{text}");
    let ledgers = w
        .s()
        .local_values(crate::claude_settings::LEDGER_PREFIX)
        .unwrap();
    assert!(ledgers.is_empty(), "{ledgers:?}");
}

#[test]
fn the_users_own_settings_stay_when_actas_go() {
    let mut w = world();
    std::fs::create_dir_all(w.repo().join(".claude")).unwrap();
    std::fs::write(w.settings(), "{\"model\": \"opus\"}\n").unwrap();
    let id = w.fill(FIRST);
    w.undo(id);
    let text = std::fs::read_to_string(w.settings()).unwrap();
    assert!(
        text.contains("opus") && !text.contains("autoMemory"),
        "{text}"
    );
}

#[test]
fn a_folder_attached_elsewhere_keeps_its_settings() {
    let (mut w, id) = first();
    let other = w.s().create_project("Other", "", H).unwrap();
    let repo = w.repo();
    w.s().add_folder(Owner::Project(other), &repo, H).unwrap();
    let link = w.undo(id).link.unwrap();
    assert!(link.unlinked && link.shared);
    assert_eq!((link.settings, link.settings_kept), (0, 0));
    assert!(w.settings().exists());
    assert_eq!(w.s().resolve_folder(&repo).unwrap().unwrap().project, other);
}

#[test]
fn a_folder_out_of_reach_is_unlinked_and_said() {
    let (mut w, id) = first();
    let (repo, away) = (w.repo(), w.dir.path().join("away"));
    std::fs::rename(&repo, &away).unwrap();
    let p = w.preview(id);
    let link = p.link.clone().unwrap();
    assert!(link.unlinked && link.unreachable);
    let done = w.s().undo_import(id, &p, H).unwrap();
    assert_eq!(
        done,
        UndoOutcome::Undone {
            settings_left: true
        }
    );
    // The ledger stays: the entries go when the folder is back.
    std::fs::rename(&away, &repo).unwrap();
    crate::claude_settings::sync_all(w.s()).unwrap();
    assert!(!w.settings().exists());
}

#[test]
fn a_folder_the_person_unlinked_before_is_not_counted() {
    let (mut w, id) = first();
    let folder = w.s().import_record(id).unwrap().folder.unwrap();
    w.s().delete(Record::Folder(folder), H).unwrap();
    let repo = w.repo();
    crate::claude_settings::remove(w.s(), &repo).unwrap();
    let batch = w.batch("folders", folder.0);
    let u = w.undo(id);
    assert_eq!((u.link, u.records), (None, 9));
    assert_eq!(w.batch("folders", folder.0), batch);
}

#[test]
fn claude_code_undoes_nothing() {
    let (mut w, _) = mine();
    let id = w.fill("topic \"One\"");
    let p = w.preview(id);
    assert!(w.s().undo_import(id, &p, Author::Claude).is_err());
    assert_eq!(w.preview(id), p);
}

#[test]
fn a_key_that_replaced_a_derived_one_goes_back() {
    let (mut w, _) = mine();
    let old = "epic \"Storage\"\n  topic \"A\"";
    w.fill(old);
    let keys = w.keys();
    // At once, or in a part after one that wrote the record.
    let id = w.fill("epic = E-1 [notes:storage]\n  topic \"B\"");
    assert!(w.keys().contains_key("notes:storage"));
    w.undo(id);
    assert_eq!(w.keys(), keys);
    let id = w.fill(&old.replace("\"Storage\"", "\"Storage\" · due 2027-01-01"));
    w.part("epic = E-1 [notes:storage]", Some(id));
    w.part("epic \"The storage\" [notes:storage]", Some(id));
    let u = w.undo(id);
    assert_eq!((u.records, u.values), (0, 2));
    assert_eq!(w.keys(), keys);
    assert!(w.dry(old).contains("nothing to write"));
}

#[test]
fn an_undone_import_purged_leaves_no_mark() {
    let (mut w, _) = mine();
    let o = "epic \"Docks\" [e]\n  topic \"Lights\"";
    let id = w.fill(o);
    w.undo(id);
    w.s().trash_purge_all().unwrap();
    assert_eq!(w.rows("SELECT count(*) FROM epics"), 0);
    assert_eq!(w.rows("SELECT count(*) FROM import_purged"), 0);
    assert!(w.dry(o).contains("code "));
}

#[test]
fn a_reported_mark_goes_back_with_its_person() {
    let two = "contact \"Alexandre\" [c:1]\ncontact \"Paul Morel\" [c:2]\n";
    let world = || {
        let (mut w, _) = mine();
        w.fill(&format!(
            "{two}epic \"Docks\" · report Alexandre [e:1]\ntopic \"Lights\" · report Alexandre [n:1]"
        ));
        for r in [Record::Epic(EpicId(1)), Record::Topic(TopicId(1))] {
            w.s().set_reported(r, true, Author::Claude).unwrap();
        }
        let sql = "UPDATE topics SET reported_at = 5000 WHERE id = 1";
        w.s().conn.execute(sql, []).unwrap();
        let (at, epic_at) = (w.topic(1).report, w.s().epic(EpicId(1)).unwrap().report);
        assert_eq!((at.at, at.by), (Some(5000), Some(Author::Claude)));
        let id = w.fill(
            "epic \"Docks\" · report Paul Morel [e:1]\ntopic \"Lights\" · report Paul Morel [n:1]",
        );
        assert_eq!(w.topic(1).report.at, None);
        (w, id, at, epic_at)
    };
    let (mut w, id, at, epic_at) = world();
    let u = w.undo(id);
    assert_eq!((u.values, u.values_kept), (4, 0));
    assert_eq!(w.topic(1).report, at);
    assert_eq!(w.s().epic(EpicId(1)).unwrap().report, epic_at);

    // Reported to the new person since: that is the person's, and stays.
    let (mut w, id, _, _) = world();
    w.s()
        .set_reported(Record::Topic(TopicId(1)), true, H)
        .unwrap();
    let u = w.undo(id);
    assert_eq!((u.values, u.values_kept), (2, 2));
    let r = w.topic(1).report;
    assert_eq!((r.to.unwrap().id, r.by), (ContactId(2), Some(H)));

    // A mark made between two parts was for the person of the first.
    let (mut w, _) = mine();
    w.fill(&format!("{two}topic \"Lights\" · report Alexandre [n:1]"));
    let id = w.fill("topic \"Lights\" · report Paul Morel [n:1]");
    w.s()
        .set_reported(Record::Topic(TopicId(1)), true, H)
        .unwrap();
    w.part(
        "topic \"Lights\" · report C-1 [n:1]\ntopic \"Gates\"",
        Some(id),
    );
    w.undo(id);
    let r = w.topic(1).report;
    assert_eq!((r.to.unwrap().id, r.at), (ContactId(1), None));
}

#[test]
fn a_memorys_file_version_goes_back() {
    let git = |w: &World, args: &[&str]| {
        let out = std::process::Command::new("git")
            .args([
                "-c",
                "user.name=Alexandre",
                "-c",
                "user.email=a@example.org",
            ])
            .args(["-c", "commit.gpgsign=false"])
            .args(args)
            .current_dir(w.repo())
            .output()
            .unwrap();
        assert!(out.status.success(), "{args:?}: {out:?}");
    };
    let mut w = world();
    std::fs::remove_dir_all(w.repo().join(".git")).unwrap();
    git(&w, &["init", "-q"]);
    let commit = |w: &World, text: &str| {
        std::fs::write(w.repo().join("RULES.md"), text).unwrap();
        git(w, &["add", "RULES.md"]);
        git(w, &["commit", "-q", "-m", "Rules"]);
    };
    commit(&w, "one\n");
    let rule =
        "memory project \"Clippy rules\" [file:RULES.md]\n  summary: One.\n  > Run clippy.\n";
    let id = w.fill(&format!("project \"Harbour\" · link keep-memory\n{rule}"));
    w.session.project = Some(w.t.store.import_record(id).unwrap().project);
    let blob = |w: &mut World| w.s().kb_links(KbId(1)).unwrap()[0].clone();
    let one = blob(&mut w);
    commit(&w, "two\n");
    let id = w.fill(&rule.replace("One.", "Two."));
    let two = blob(&mut w);
    assert_ne!(format!("{one:?}"), format!("{two:?}"));
    let u = w.undo(id);
    assert_eq!((u.values, u.values_kept), (2, 0));
    let sql = "SELECT count(DISTINCT blob) FROM kb_links";
    assert_eq!(w.rows(sql), 1);
    assert_eq!(blob(&mut w).target, one.target);

    // Verified against a newer version since: it stays.
    let id = w.fill(&rule.replace("One.", "Two."));
    let sql = "UPDATE kb_links SET blob = 'newer'";
    w.s().conn.execute(sql, []).unwrap();
    let u = w.undo(id);
    assert_eq!((u.values, u.values_kept), (1, 1));
    assert_eq!(
        w.rows("SELECT count(*) FROM kb_links WHERE blob = 'newer'"),
        1
    );
}

/// Deletes a record, then empties it from the trash.
fn purge(w: &mut World, r: Record) {
    w.s().delete(r, H).unwrap();
    w.s().trash_purge(&[r]).unwrap();
}

#[test]
fn what_was_deleted_for_good_is_not_imported_again() {
    let (mut w, p) = mine();
    let o = "contact \"Paul Morel\" [c:1]\nepic \"Secret plan\"\n  topic \"A\"\ntopic \"B\" [b] · x\ntopic \"C\" · report Paul Morel";
    let o = o.replace(" [b] · x", " [b]");
    w.fill(&o);
    purge(&mut w, Record::Epic(EpicId(1)));
    let dry = w.dry(&o);
    assert!(
        dry.contains("\n1 deleted for good in Acta: left out\n"),
        "{dry}"
    );
    assert!(
        dry.contains(
            "\nline 2: this epic was deleted for good; left out with the 1 under it\nnothing"
        ),
        "{dry}"
    );
    assert!(dry.ends_with("nothing to write"), "{dry}");
    purge(&mut w, Record::Topic(TopicId(2)));
    // By reference too, with what is under it.
    let dry = w.dry("topic = [b]\n  question \"Q?\"\ntopic \"New\"");
    assert!(
        dry.contains("\n1 deleted for good in Acta: left out\nline 1: this topic was deleted for good; left out with the 1 under it\ncode "),
        "{dry}"
    );
    // A person deleted for good is left out where they were named.
    purge(&mut w, Record::Topic(TopicId(3)));
    purge(&mut w, Record::Contact(ContactId(1)));
    let dry = w.dry("contact \"Paul Morel\" [c:1]\ntopic \"New\" · report Paul Morel");
    assert!(
        dry.contains("\nline 1: this contact was deleted for good; left out\nline 2: report not written: the contact of line 1 is left out\ncode "),
        "{dry}"
    );
    // Another key brings one back, when the user wants it.
    assert!(w.dry("topic \"B\" [b2]").contains("\ncode "));

    // Only hashes are kept, and they go with the project.
    let kept: Vec<String> = {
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
    assert_eq!(kept.len(), 5);
    assert!(
        kept.iter()
            .all(|h| h.len() == 32 && h.bytes().all(|b| b.is_ascii_hexdigit()))
    );
    let export = serde_json::to_string(&w.s().export(None).unwrap()).unwrap();
    assert!(!export.contains(&kept[0]) && !export.contains("import_purged"));
    purge(&mut w, Record::Project(p));
    let n: i64 = w
        .s()
        .conn
        .query_row("SELECT count(*) FROM import_purged", [], |r| r.get(0))
        .unwrap();
    assert_eq!(n, 0);
}

#[test]
fn a_merged_contact_purged_leaves_its_key_to_the_other() {
    let (mut w, p) = mine();
    w.fill("contact \"Marie Dubois\" [c:1]");
    let to = w
        .s()
        .create_contact("M. Dubois", ContactLevel::Project(p), H)
        .unwrap();
    w.s().merge_contacts(ContactId(1), to, H).unwrap();
    w.s().trash_purge(&[Record::Contact(ContactId(1))]).unwrap();
    let dry = w.dry("contact \"Marie Dubois\" [c:1]");
    assert!(dry.contains(&format!("1 existing: {to}")), "{dry}");
}

#[test]
fn a_merged_contact_purged_is_still_the_one_it_was_merged_into() {
    let two = "contact \"Marie Dubois\" [c:1]\ncontact \"M. Dubois\" [c:2]\n";
    let next = "contact \"Marie Dubois\" [c:1]\ntopic \"New\" · report Marie Dubois";
    let world = || {
        let (mut w, p) = mine();
        w.fill(two);
        w.s().merge_contacts(ContactId(1), ContactId(2), H).unwrap();
        (w, p)
    };
    let (mut w, _) = world();
    w.s().trash_purge(&[Record::Contact(ContactId(1))]).unwrap();
    let dry = w.dry(next);
    assert!(
        dry.contains("1 existing: C-2") && !dry.contains("for good"),
        "{dry}"
    );
    assert!(w.dry(two).ends_with("Acta already has all of it"));
    let dry = w.dry("contact = [c:1]\ntopic \"New\"");
    assert!(dry.contains("\ncode "), "{dry}");
    w.fill(next);
    assert_eq!(w.topic(1).report.to.unwrap().id, ContactId(2));
    assert_eq!(w.rows("SELECT count(*) FROM contacts"), 1);
    // In the trash, it is said by line; for good, both keys are.
    w.s()
        .set_report_to(Record::Topic(TopicId(1)), None, H)
        .unwrap();
    w.s().delete(Record::Contact(ContactId(2)), H).unwrap();
    let dry = w.dry(next);
    assert!(
        dry.contains("line 1: C-2 is in Acta's trash; left there")
            && dry.contains("line 2: report not written: the contact of line 1 is left out"),
        "{dry}"
    );
    w.s().trash_purge(&[Record::Contact(ContactId(2))]).unwrap();
    assert_eq!(
        w.dry(two).matches("contact was deleted for good").count(),
        2
    );

    // Merged on into a third: whatever goes first, or both at once.
    let both = [1, 2].map(|c| Record::Contact(ContactId(c)));
    for purges in [vec![&both[1..], &both[..1]], vec![&both[..]]] {
        let (mut w, p) = world();
        let to = w
            .s()
            .create_contact("Marie D.", ContactLevel::Project(p), H)
            .unwrap();
        w.s().merge_contacts(ContactId(2), to, H).unwrap();
        for ids in purges {
            assert!(w.s().trash_purge(ids).unwrap().skipped.is_empty());
        }
        assert_eq!(w.rows("SELECT count(*) FROM contacts"), 1);
        assert!(w.dry(two).ends_with("Acta already has all of it"));
    }
}

#[test]
fn what_was_deleted_for_good_names_its_line_and_what_has_its_title() {
    let (mut w, p) = mine();
    let o = "epic \"Docks\"\n  topic \"Lights\"\n    question \"How many?\"\nmemory project \"Tide\" [m:1]\n  summary: High.\n  > The tide is high at noon.\ncontact \"Paul Morel\" [c:1]\n";
    w.fill(o);
    purge(&mut w, Record::Epic(EpicId(1)));
    purge(&mut w, Record::Kb(KbId(1)));
    purge(&mut w, Record::Contact(ContactId(1)));
    w.s().create_epic(p, "docks", "", H).unwrap();
    written(&mut w, p, "TIDE", "Low at six.");
    w.s()
        .create_contact("Paul Morel", ContactLevel::Project(p), H)
        .unwrap();
    let dry = w.dry(o);
    for line in [
        "line 1: this epic was deleted for good; left out with the 2 under it. E-1 has the same title: write \"epic = E-1\" to use it",
        "line 4: this memory was deleted for good; left out. K-1 has the same title: write \"memory = K-1\" to use it",
        "line 7: this contact was deleted for good; left out. C-1 has the same name: write \"contact = C-1\" to use it",
        "3 deleted for good in Acta: left out",
    ] {
        assert!(dry.contains(&format!("\n{line}\n")), "{line}: {dry}");
    }
    // The person's own spelling of it is theirs, not shown.
    assert!(!dry.contains("docks") && !dry.contains("TIDE"), "{dry}");
    let dry = w.dry(&o.replace("epic \"Docks\"", "epic = E-1"));
    assert!(dry.contains("1 topic") && dry.contains("\ncode "), "{dry}");

    // Many of them stay inside the answer, and give their code.
    let (mut w, _) = mine();
    let mut o: String = (0..40)
        .map(|n| format!("epic \"Epic number {n}\" [e:{n}]\n  topic \"Topic {n}\" [t:{n}]\n"))
        .collect();
    w.fill(&o);
    for n in 1..=40 {
        purge(&mut w, Record::Epic(EpicId(n)));
        let title = format!("Epic number {}", n - 1);
        w.s().create_epic(ProjectId(1), &title, "", H).unwrap();
    }
    o.push_str("topic \"New\"\n");
    let dry = w.dry(&o);
    assert!(dry.chars().count() <= 1_200, "{dry}");
    assert!(dry.contains("\n+") && dry.contains("\ncode "), "{dry}");
}

/// Nothing Claude Code reaches calls it: neither the tools' logic nor the
/// MCP server.
#[test]
fn nothing_the_agent_reaches_can_undo() {
    let crates = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    let mut stack = vec![
        crates.join("acta-core/src/agent"),
        crates.join("acta-cli/src/mcp.rs"),
        crates.join("acta-cli/src/hook.rs"),
    ];
    let mut checked = 0;
    while let Some(path) = stack.pop() {
        if path.is_dir() {
            stack.extend(std::fs::read_dir(&path).unwrap().map(|e| e.unwrap().path()));
        } else if path.extension().is_some_and(|e| e == "rs") {
            let text = std::fs::read_to_string(&path).unwrap();
            assert!(!text.contains("undo_import"), "{}", path.display());
            checked += 1;
        }
    }
    assert!(checked > 5);
}
