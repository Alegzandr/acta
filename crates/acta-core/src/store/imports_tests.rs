//! `store::imports` on plans made by hand: what it writes, and what goes
//! when its records do. The rules of the outline are tested in
//! `agent::fill`.

use super::test_support::{TestStore, open};
use super::*;
use crate::model::*;

const H: Author = Author::Human;
const C: Author = Author::Claude;

fn text(t: &str) -> PlanValue {
    PlanValue::Text(t.into())
}

fn item(kind: ImportKind, key: &str, parent: Parent, fields: Vec<(Field, PlanValue)>) -> PlanItem {
    PlanItem {
        line: 1,
        kind,
        key: Some((key.into(), false)),
        base: None,
        parent,
        action: PlanAction::Create(CreatePlan {
            fields,
            ..CreatePlan::default()
        }),
        kept: 0,
    }
}

/// A new project linked to `root`: a contact, a topic reporting to them
/// with a question, a memory.
fn plan(root: &std::path::Path) -> ImportPlan {
    ImportPlan {
        batch: None,
        target: Target::New,
        link: Some(ImportLink {
            root: crate::folder_path::canonical(root).unwrap(),
            keep_memory: false,
        }),
        folder: None,
        source: "notes.md".into(),
        items: vec![
            item(
                ImportKind::Project,
                "p",
                Parent::Project,
                vec![(Field::Title, text("Harbour"))],
            ),
            item(
                ImportKind::Contact,
                "c",
                Parent::Project,
                vec![(Field::Title, text("Alexandre")), (Field::Job, text("CTO"))],
            ),
            item(
                ImportKind::Topic,
                "t",
                Parent::Project,
                vec![
                    (Field::Title, text("Snapshots")),
                    (Field::Status, text("active")),
                    (Field::Report, PlanValue::Contact(1)),
                ],
            ),
            item(
                ImportKind::Question,
                "q",
                Parent::Item(2),
                vec![(Field::Text, text("How many?"))],
            ),
            item(
                ImportKind::Memory,
                "m",
                Parent::Item(2),
                vec![
                    (Field::Title, text("Daily")),
                    (Field::Summary, text("One a day.")),
                    (Field::Body, text("One snapshot a day.")),
                ],
            ),
        ],
    }
}

fn written() -> (TestStore, tempfile::TempDir, ImportDone) {
    let mut t = open();
    let dir = tempfile::tempdir().unwrap();
    let done = t
        .store
        .import_write(&plan(dir.path()), &ImportCtx::default(), C)
        .unwrap();
    (t, dir, done)
}

fn count(t: &TestStore, table: &str) -> i64 {
    t.store
        .conn
        .query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
        .unwrap()
}

#[test]
fn a_plan_is_written_with_its_people_and_parents() {
    let (t, _dir, done) = written();
    assert_eq!(done.created[&ImportKind::Topic], [1]);
    let topic = t.store.topic(TopicId(1)).unwrap();
    assert_eq!(topic.report.to.unwrap().name, "Alexandre");
    assert_eq!(
        t.store.question(QuestionId(1)).unwrap().owner,
        Owner::Topic(TopicId(1))
    );
    let keys = t.store.import_keys(done.project).unwrap();
    assert_eq!(keys.len(), 5);
    let k = keys.iter().find(|k| k.key == "t").unwrap();
    assert_eq!(k.fields["status"], field_hash("active"));
    assert_eq!(
        t.store.import_record(done.import).unwrap().folder,
        done.folder
    );
}

#[test]
fn purging_leaves_nothing_dangling() {
    let (mut t, _dir, done) = written();
    let s = &mut t.store;
    s.delete(Record::Topic(TopicId(1)), H).unwrap();
    s.trash_purge(&[Record::Topic(TopicId(1))]).unwrap();
    // The project and the contact are left.
    assert_eq!(
        (count(&t, "import_items"), count(&t, "import_keys")),
        (2, 2)
    );
    let s = &mut t.store;
    let folder = done.folder.unwrap();
    s.delete(Record::Folder(folder), H).unwrap();
    s.trash_purge(&[Record::Folder(folder)]).unwrap();
    assert_eq!(s.import_record(done.import).unwrap().folder, None);
    s.delete(Record::Project(done.project), H).unwrap();
    s.trash_purge(&[Record::Project(done.project)]).unwrap();
    for table in [
        "imports",
        "import_parts",
        "import_items",
        "import_keys",
        "import_purged",
        "import_merged",
    ] {
        assert_eq!(count(&t, table), 0, "{table}");
    }
}

#[test]
fn a_key_follows_a_merged_contact() {
    let (mut t, _dir, done) = written();
    let level = ContactLevel::Project(done.project);
    let to = t.store.create_contact("Alexandre M.", level, H).unwrap();
    t.store.merge_contacts(ContactId(1), to, H).unwrap();
    let keys = t.store.import_keys(done.project).unwrap();
    let c = keys.iter().find(|k| k.key == "c").unwrap();
    assert_eq!(c.id, to.0);
}

#[test]
fn a_failed_write_leaves_nothing() {
    let mut t = open();
    let dir = tempfile::tempdir().unwrap();
    let mut p = plan(dir.path());
    // The last item is refused by the store's own rule.
    p.items.push(item(
        ImportKind::Entry,
        "e",
        Parent::Project,
        vec![(Field::Text, text("x"))],
    ));
    assert!(t.store.import_write(&p, &ImportCtx::default(), C).is_err());
    assert_eq!(
        count(&t, "projects") + count(&t, "imports") + count(&t, "contacts"),
        0
    );
}
