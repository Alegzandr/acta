//! The whole of `fill` below the transports: dry run, code, write, re-run,
//! and every refusal of ADR 0020 that needs a store.

use super::*;
use crate::agent::Session;
use crate::model::*;
use crate::store::test_support::{TestStore, open};
use crate::store::{
    EntryFilter, Import, ImportAction, KbEdit, KbUpdate, NewKb, NewTopic, TopicPatch,
};

const H: Author = Author::Human;

/// A repository, a home of its own, and a store. Nothing real is read.
struct World {
    t: TestStore,
    dir: tempfile::TempDir,
    desk: Desk,
    session: Session,
    now: i64,
}

fn world() -> World {
    let dir = tempfile::tempdir().unwrap();
    for d in ["home/.claude", "home/repo/docs", "home/repo/.git/refs"] {
        std::fs::create_dir_all(dir.path().join(d)).unwrap();
    }
    std::fs::write(
        dir.path().join("home/repo/.git/HEAD"),
        "ref: refs/heads/main\n",
    )
    .unwrap();
    let home = std::fs::canonicalize(dir.path().join("home")).unwrap();
    let mut session = Session::unbound(Author::Claude);
    session.dir = Some(home.join("repo"));
    session.session_id = Some("session-1".into());
    World {
        t: open(),
        desk: Desk::at(Some(home.clone()), Some(home.join(".claude"))),
        dir,
        session,
        now: 1_000,
    }
}

/// A world whose folder is linked to a project.
fn linked() -> (World, ProjectId) {
    let mut w = world();
    let p = w.t.store.create_project("Harbour", "", H).unwrap();
    w.t.store
        .add_folder(Owner::Project(p), &w.repo(), H)
        .unwrap();
    w.session.project = Some(p);
    (w, p)
}

impl World {
    fn repo(&self) -> PathBuf {
        std::fs::canonicalize(self.dir.path().join("home/repo")).unwrap()
    }

    fn file(&self, path: &str, text: &str) {
        let p = self.repo().join(path);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, text).unwrap();
    }

    fn call(
        &mut self,
        outline: Option<&str>,
        confirm: Option<&str>,
        batch: Option<&str>,
    ) -> Filled {
        let mut agent = Agent {
            store: &mut self.t.store,
            session: &mut self.session,
        };
        let own = |v: Option<&str>| v.map(str::to_owned);
        let f = self.desk.call(
            &mut agent,
            FillArgs {
                outline: own(outline),
                confirm: own(confirm),
                batch: own(batch),
            },
            self.now,
        );
        let text = match &f.reply {
            Ok(t) | Err(t) => t,
        };
        let most = if confirm.is_some() && f.reply.is_ok() {
            320
        } else {
            1_200
        };
        assert!(
            render::chars(text) <= most,
            "{} chars: {text}",
            render::chars(text)
        );
        f
    }

    /// A dry run and its text.
    fn dry(&mut self, outline: &str) -> String {
        match self.call(Some(outline), None, None).reply {
            Ok(t) | Err(t) => t,
        }
    }

    fn code(&mut self, outline: &str, batch: Option<&str>) -> String {
        let f = self.call(Some(outline), None, batch);
        f.code.unwrap_or_else(|| panic!("{:?}", f.reply))
    }

    fn fill(&mut self, outline: &str) -> String {
        let code = self.code(outline, None);
        self.call(None, Some(&code), None).reply.unwrap()
    }

    fn part(&mut self, outline: &str, batch: &str) -> String {
        let code = self.code(outline, Some(batch));
        self.call(None, Some(&code), None).reply.unwrap()
    }

    fn newest(&self) -> Import {
        self.t.store.imports(None).unwrap().remove(0)
    }

    fn records(&self) -> usize {
        self.t.store.import_records(self.newest().id).unwrap().len()
    }
}

const FIRST: &str = r#"project "Harbour" · link
  > A tool for the harbour office.
contact "Marie Dubois" · Head of legal, Acme [csv:12]
epic "Storage" · due 2027-01-15 [notes:storage]
  > Encrypted local storage.
  topic "Encrypted database" · active · report Marie Dubois [todo:TODO.md:4]
    > Choose the cipher.
    state: Works on Windows. Next: WAL test.
    question "May backups leave the EU?" · asked Marie Dubois · due 2027-01-10
    entry decision 2026-10-02: Raw 32-byte key (from notes.md, Alexandre)
  topic "Snapshots" [gh#14]
  doc "Storage requirements" · file docs/storage.md
    summary: What storage must guarantee.
topic "Release checklist" · draft
note "Ask Alexandre about the logo" [notes.md:3]
memory project "Clippy runs with -D warnings" [file:CONTRIBUTING.md]
  summary: CI fails on any clippy warning.
  > The CI job runs cargo clippy with -D warnings.
"#;

fn first_world() -> (World, String) {
    let mut w = world();
    w.file("docs/storage.md", "# Storage\n\nEncrypted at rest.\n");
    w.file("CONTRIBUTING.md", "Run clippy.\n");
    let ack = w.fill(FIRST);
    let p = w.newest().project;
    w.session.project = Some(p);
    (w, ack)
}

#[test]
fn an_unlinked_folder_becomes_a_linked_project() {
    let mut w = world();
    w.file("docs/storage.md", "# Storage\n\nEncrypted at rest.\n");
    w.file("CONTRIBUTING.md", "Run clippy.\n");
    let dry = w.dry(FIRST);
    assert!(
        dry.starts_with(
            "dry run · 1 project (new, links this folder) · 1 epic · 3 topics · 1 question · 1 note · 1 contact · 1 memory · 1 document · 1 entry\ncode "
        ),
        "{dry}"
    );
    assert!(
        w.t.store.projects().unwrap().is_empty(),
        "a dry run writes nothing"
    );
    let code = w.code(FIRST, None);
    let f = w.call(None, Some(&code), None);
    assert!(f.rebind);
    assert_eq!(
        f.reply.unwrap(),
        "ok I-1 part 1 · P-1 linked · E-1 · T-1..T-3 · Q-1 · N-1 · C-1 · K-1..K-2 · 1 entry · undo in Acta: Imports, I-1"
    );

    let s = &w.t.store;
    let e = s.epic(EpicId(1)).unwrap();
    assert_eq!(e.due_on.unwrap().to_string(), "2027-01-15");
    let t = s.topic(TopicId(1)).unwrap();
    assert_eq!((t.status, t.epic), (Status::Active, Some(EpicId(1))));
    assert_eq!(t.state, "Works on Windows. Next: WAL test.");
    assert_eq!(t.report.to.unwrap().name, "Marie Dubois");
    assert_eq!(s.topic(TopicId(2)).unwrap().status, Status::Planned);
    let c = s.contact(ContactId(1)).unwrap();
    assert_eq!(c.job_title.as_deref(), Some("Head of legal"));
    assert_eq!(c.company.as_deref(), Some("Acme"));
    assert_eq!(c.level, ContactLevel::Project(ProjectId(1)));
    let doc = s.kb_entry(KbId(1)).unwrap();
    assert_eq!(
        (doc.kind, doc.body.as_str()),
        (KbKind::Document, "# Storage\n\nEncrypted at rest.")
    );
    assert_eq!(doc.owner, Owner::Epic(EpicId(1)));
    assert_eq!(
        s.kb_revision(KbId(1), 1).unwrap().change,
        ChangeKind::Import
    );
    // The `file:` key is a source of the memory.
    assert_eq!(s.kb_links(KbId(2)).unwrap().len(), 1);

    // One event, naming the import; no noise from how it was written.
    let page = s
        .entries(
            TopicId(1),
            &EntryFilter {
                include_system: true,
                ..Default::default()
            },
            PageReq::first(20),
        )
        .unwrap();
    let events: Vec<_> = page.items.iter().filter_map(|e| e.event.clone()).collect();
    assert_eq!(events.len(), 1);
    assert_eq!(events[0].kind, EventKind::ImportCreated);
    let i = w.newest();
    assert_eq!(events[0].new.as_deref(), Some(i.uuid.as_str()));
    assert_eq!(s.import_by_uuid(&i.uuid).unwrap(), Some(i.id));
    let entry = page.items.iter().find(|e| e.event.is_none()).unwrap();
    assert_eq!(
        crate::date::Zone::UTC
            .date_of(entry.stamp.created_at)
            .to_string(),
        "2026-10-02"
    );

    // The import: link, settings, counts, sources, markers.
    assert!(i.created_project && i.folder.is_some() && !i.keep_memory);
    assert_eq!(i.settings, ["autoMemoryEnabled"]);
    assert_eq!(
        i.sources(),
        ["csv, notes, repository, GitHub issues (gh), notes.md"]
    );
    assert!(i.created().contains(&(ImportKind::Topic, 3)));
    assert_eq!(
        (i.seen_at, i.notice_closed_at, i.undone_at),
        (None, None, None)
    );
    assert_eq!(i.parts[0].session.as_deref(), Some("session-1"));
    let local = std::fs::read_to_string(w.repo().join(".claude/settings.local.json")).unwrap();
    assert!(local.contains("autoMemoryEnabled"));
    // The pre-check file knows the folder now, so hooks do too.
    let repo = w.repo().to_string_lossy().into_owned();
    let index = crate::link_index::LinkIndex::read(s.data_dir()).unwrap();
    assert!(index.matches(Os::CURRENT, &[repo]));
    // A snapshot was taken first.
    assert!(
        s.snapshots()
            .unwrap()
            .iter()
            .any(|x| x.kind == SnapshotKind::Import)
    );
}

#[test]
fn imported_records_are_already_read_and_not_the_last_write() {
    let (mut w, _) = first_world();
    let s = &mut w.t.store;
    assert_eq!(s.unread().unwrap(), Default::default());
    assert!(s.unread_questions().unwrap().is_empty());
    assert!(s.unread_contacts().unwrap().is_empty());
    assert_eq!(s.last_claude_write(ProjectId(1)).unwrap(), None);
    // An ordinary write by Claude Code counts as usual.
    std::thread::sleep(std::time::Duration::from_millis(3));
    let patch = TopicPatch {
        status: Some(Status::Done),
        ..TopicPatch::default()
    };
    s.update_topic(TopicId(2), patch, Author::Claude).unwrap();
    assert!(s.unread().unwrap().topics.contains(&TopicId(2)));
    assert_eq!(
        s.last_claude_write(ProjectId(1)).unwrap().unwrap().0,
        TopicId(2)
    );
}

#[test]
fn provenance_and_local_markers() {
    let (mut w, _) = first_world();
    let s = &mut w.t.store;
    let o = s.import_origin(Record::Topic(TopicId(2))).unwrap().unwrap();
    assert_eq!((o.import, o.key.as_deref()), (ImportId(1), Some("gh#14")));
    // A derived key is never shown.
    let o = s.import_origin(Record::Topic(TopicId(3))).unwrap().unwrap();
    assert_eq!(o.key, None);
    assert_eq!(
        s.import_origin(Record::Kb(KbId(2)))
            .unwrap()
            .unwrap()
            .key
            .as_deref(),
        Some("file:CONTRIBUTING.md")
    );
    assert!(
        s.import_origin(Record::Folder(FolderId(1)))
            .unwrap()
            .is_none()
    );
    assert!(s.mark_import_seen(ImportId(1)).unwrap());
    assert!(!s.mark_import_seen(ImportId(1)).unwrap());
    assert!(s.close_import_notice(ImportId(1)).unwrap());
    let i = w.newest();
    assert!(i.seen_at.is_some() && i.notice_closed_at.is_some());
    assert_eq!(w.records(), 11);
}

#[test]
fn a_rerun_changes_nothing_then_only_what_nobody_edited() {
    let (mut w, _) = first_world();
    let dry = w.dry(FIRST);
    assert!(
        dry.contains("re-run of I-1: 11 unchanged, 0 updated"),
        "{dry}"
    );
    assert!(
        dry.ends_with("nothing to write: Acta already has all of it"),
        "{dry}"
    );

    // The person edits one value; the source changes that one and others.
    w.t.store
        .update_topic(
            TopicId(1),
            TopicPatch {
                title: Some("Cipher".into()),
                ..TopicPatch::default()
            },
            H,
        )
        .unwrap();
    w.t.store
        .update_contact(
            ContactId(1),
            crate::store::ContactPatch {
                job_title: Some(Some("CLO".into())),
                ..Default::default()
            },
            H,
        )
        .unwrap();
    let again = FIRST
        .replace(
            "\"Encrypted database\" · active",
            "\"The database\" · blocked",
        )
        .replace("Head of legal", "Counsel")
        .replace("CI fails on any", "CI refuses any");
    let dry = w.dry(&again);
    assert!(
        dry.contains("re-run of I-1: 9 unchanged, 2 updated, 1 field kept (edited in Acta since)"),
        "{dry}"
    );
    let ack = w.fill(&again);
    assert_eq!(
        ack,
        "ok I-2 part 1 · 2 updated · 1 kept as edited in Acta · undo in Acta: Imports, I-2"
    );
    let t = w.t.store.topic(TopicId(1)).unwrap();
    assert_eq!((t.title.as_str(), t.status), ("Cipher", Status::Blocked));
    let c = w.t.store.contact(ContactId(1)).unwrap();
    assert_eq!(c.job_title.as_deref(), Some("CLO"));
    let k = w.t.store.kb_revision(KbId(2), 2).unwrap();
    assert_eq!(k.change, ChangeKind::Import);

    // What the undo needs: the value before, the hash written.
    let items = w.t.store.import_records(ImportId(2)).unwrap();
    let topic = items
        .iter()
        .find(|i| i.record == Record::Topic(TopicId(1)))
        .unwrap();
    assert_eq!(topic.action, ImportAction::Updated);
    let status = &topic.fields["status"];
    assert_eq!(status.old.as_deref(), Some("active"));
    assert_eq!(status.wrote, crate::store::field_hash("blocked"));
    assert_eq!(status.was, Some(crate::store::field_hash("active")));
    assert_eq!(topic.fields.len(), 1);

    // The kept title stays kept, and nothing else moves again.
    let dry = w.dry(&again);
    assert!(
        dry.contains("11 unchanged, 0 updated, 1 field kept"),
        "{dry}"
    );
    // Lines left out are counted, never deleted.
    let dry = w.dry("topic \"Snapshots\" [gh#14]\ntopic \"New\"");
    assert!(
        dry.contains("10 earlier keys not in this outline: untouched"),
        "{dry}"
    );
}

#[test]
fn codes_are_single_use_last_an_hour_and_three_are_held() {
    let (mut w, _) = linked();
    let refused = |w: &mut World, code: &str| {
        let e = w.call(None, Some(code), None).reply.unwrap_err();
        assert!(e.starts_with("no such code"), "{e}");
    };
    refused(&mut w, "7f3a91c2");
    let a = w.code("topic \"A\"", None);
    w.call(None, Some(&a), None).reply.unwrap();
    refused(&mut w, &a);
    let b = w.code("topic \"B\"", None);
    for t in ["C", "D", "E"] {
        w.code(&format!("topic \"{t}\""), None);
    }
    refused(&mut w, &b);
    let f = w.code("topic \"F\"", None);
    w.now += HELD_MS;
    refused(&mut w, &f);

    let both = w
        .call(Some("topic \"A\""), Some(&f), None)
        .reply
        .unwrap_err();
    assert!(both.contains("not both"));
    let batch = w.call(None, Some(&f), Some("I-1")).reply.unwrap_err();
    assert!(batch.contains("batch goes with the outline"));
    assert!(w.call(None, None, None).reply.is_err());
    assert!(
        w.call(Some("topic \"A\""), None, Some("three"))
            .reply
            .is_err()
    );
}

#[test]
fn a_changed_store_or_file_makes_the_code_stale() {
    let (mut w, _) = first_world();
    let next = FIRST.replace("· active ·", "· blocked ·");
    let code = w.code(&next, None);
    // The same counts, another value: the whole plan is compared.
    w.t.store
        .update_topic(
            TopicId(1),
            TopicPatch {
                status: Some(Status::Done),
                ..TopicPatch::default()
            },
            H,
        )
        .unwrap();
    let f = w.call(None, Some(&code), None);
    let text = f.reply.unwrap_err();
    assert!(text.starts_with("not written: something changed"), "{text}");
    assert!(
        text.contains("1 field kept") || text.contains("nothing to write"),
        "{text}"
    );
    // Consumed, though refused.
    assert!(
        w.call(None, Some(&code), None)
            .reply
            .unwrap_err()
            .starts_with("no such code")
    );

    let doc = "doc \"Other\" · file docs/storage.md\n  summary: x";
    w.file("docs/storage.md", "first");
    let code = w.code(doc, None);
    w.file("docs/storage.md", "second");
    let f = w.call(None, Some(&code), None);
    assert!(f.reply.is_err());
    // The new code writes what is there now.
    let ack = w.call(None, Some(&f.code.unwrap()), None).reply.unwrap();
    assert!(ack.contains("K-3"), "{ack}");
    assert_eq!(w.t.store.kb_entry(KbId(3)).unwrap().body, "second");
}

#[test]
fn a_refused_write_writes_nothing_at_all() {
    let mut w = world();
    let code = w.code("project \"Harbour\" · link\ntopic \"A\"", None);
    // Someone attaches the folder to a project of theirs meanwhile.
    let p = w.t.store.create_project("Theirs", "", H).unwrap();
    w.t.store
        .add_folder(Owner::Project(p), &w.repo(), H)
        .unwrap();
    let f = w.call(None, Some(&code), None);
    assert!(f.reply.unwrap_err().contains("already linked"));
    assert_eq!(w.t.store.projects().unwrap().len(), 1);
    assert!(w.t.store.imports(None).unwrap().is_empty());
}

#[test]
fn projects_are_created_only_from_an_unlinked_folder() {
    // Attached, above, below, in two projects: never an unlinked folder.
    for (at, twice) in [
        ("repo", false),
        ("", false),
        ("repo/docs", false),
        ("repo", true),
    ] {
        let mut w = world();
        let home = w.dir.path().join("home");
        for n in 0..=usize::from(twice) {
            let p =
                w.t.store
                    .create_project(&format!("Secret {n}"), "", H)
                    .unwrap();
            w.t.store
                .add_folder(Owner::Project(p), &home.join(at), H)
                .unwrap();
        }
        let e = w.dry("project \"Harbour\" · link\ntopic \"A\"");
        assert!(e.contains("already linked in Acta"), "{at}: {e}");
        assert!(!e.contains("Secret") && !e.contains("P-"), "{e}");
    }
    // A folder record in the trash does not count.
    let mut w = world();
    let p = w.t.store.create_project("Old", "", H).unwrap();
    w.t.store
        .add_folder(Owner::Project(p), &w.repo(), H)
        .unwrap();
    w.t.store.delete(Record::Project(p), H).unwrap();
    assert!(w.fill("project \"New\" · link").contains("P-2 linked"));

    let mut w = world();
    assert!(w.dry("topic \"A\"").contains("not linked to a project"));
    let no_link = w.dry("project \"Harbour\"\ntopic \"A\"");
    assert!(no_link.contains("line 1: a new project needs"), "{no_link}");
    assert!(w.dry("project = P-1").contains("cannot be adopted"));
    let adopt = w.dry("project \"H\" · link\ntopic = T-1 [x]");
    assert!(adopt.contains("nothing to adopt"), "{adopt}");
    let b = w.call(Some("project \"H\" · link"), None, Some("I-1"));
    assert!(b.reply.unwrap_err().contains("this folder has none yet"));
    // The home folder is never linked by this.
    w.session.dir = Some(w.dir.path().join("home"));
    assert!(w.dry("project \"H\" · link").contains("home folder"));

    // A bound session neither creates nor addresses another project.
    let (mut w, _) = linked();
    let e = w.dry("project \"Another\" · link\ntopic \"A\"");
    assert!(e.contains("already has its project"), "{e}");
}

#[test]
fn keep_memory_leaves_the_settings_alone() {
    let mut w = world();
    let dry = w.dry("project \"H\" · link keep-memory");
    assert!(dry.contains("auto memory stays on"), "{dry}");
    w.fill("project \"H\" · link keep-memory");
    let i = w.newest();
    assert!(i.keep_memory && i.settings.is_empty());
    assert!(!w.repo().join(".claude/settings.local.json").exists());
}

#[test]
fn an_unbound_session_learns_nothing_about_contacts() {
    let mut w = world();
    w.t.store
        .create_contact("Marie Dubois", ContactLevel::All, H)
        .unwrap();
    let e = w.dry("project \"H\" · link\ntopic \"A\" · report Marie Dubois");
    assert!(
        e.contains("no contact line for \"Marie Dubois\" in this outline"),
        "{e}"
    );
    let e = w.dry("project \"H\" · link\ntopic \"A\" · report C-1");
    assert!(e.contains("no contact line"), "{e}");
    let dry =
        w.dry("project \"H\" · link\ncontact \"Marie Dubois\"\ntopic \"A\" · report Marie Dubois");
    assert!(
        dry.contains("1 contact\n") && !dry.contains("existing"),
        "{dry}"
    );
}

#[test]
fn people_resolve_to_one_contact_or_are_refused() {
    let (mut w, p) = linked();
    w.t.store
        .create_contact("Marie Dubois", ContactLevel::All, H)
        .unwrap();
    let dry = w.dry("contact \"marie dubois\" · CEO [csv:1]\ntopic \"A\" · report Marie Dubois");
    assert!(dry.contains("1 contact (1 existing: C-1)"), "{dry}");
    let ack = w.fill("contact \"marie dubois\" · CEO [csv:1]\ntopic \"A\" · report Marie Dubois");
    assert!(ack.contains("C-1 existing"), "{ack}");
    let c = w.t.store.contact(ContactId(1)).unwrap();
    assert_eq!((c.name.as_str(), c.job_title), ("Marie Dubois", None));
    assert_eq!(
        w.t.store.topic(TopicId(1)).unwrap().report.to.unwrap().id,
        ContactId(1)
    );

    let e = w.dry("topic \"B\" · report Paul");
    assert!(
        e.contains("no contact \"Paul\" here; add a contact line"),
        "{e}"
    );
    w.t.store
        .create_contact("Marie Dubois", ContactLevel::Project(p), H)
        .unwrap();
    let e = w.dry("topic \"B\" · report Marie Dubois");
    assert!(
        e.contains("C-1") && e.contains("C-2") && e.contains("write the id"),
        "{e}"
    );
    assert!(w.dry("topic \"B\" · report C-2").contains("code "));
    assert!(w.dry("topic \"B\" · report C-9").contains("no contact C-9"));
    let e = w.dry("contact \"Marie Dubois\"");
    assert!(e.contains("write contact = C-n"), "{e}");
    let e = w.dry("contact \"Paul\" [a]\ncontact \"PAUL\" [b]");
    assert!(e.contains("the same person as line 1"), "{e}");
}

#[test]
fn adopting_binds_a_key_and_changes_nothing() {
    let (mut w, p) = linked();
    let new = |title: &str| NewTopic {
        project: p,
        epic: None,
        title: title.into(),
        description: String::new(),
        status: Status::Active,
    };
    let t = w.t.store.create_topic(new("Snapshots"), H).unwrap();
    let dry = w.dry("topic \"snapshots\" [gh#14]");
    assert!(
        dry.contains("line 1: title matches T-1, which has no key; add \"topic = T-1 [gh#14]\" to adopt it, or keep as is for a new topic"),
        "{dry}"
    );
    assert!(dry.contains("\ncode "), "a note, not a refusal");
    let before = w.t.store.topic(t).unwrap();
    let ack = w.fill("topic = T-1 [gh#14]\n  question \"Why?\"");
    assert!(ack.contains("T-1 existing") && ack.contains("Q-1"), "{ack}");
    let after = w.t.store.topic(t).unwrap();
    assert_eq!((after.title, after.status), (before.title, before.status));
    // The import wrote none of its fields, so it rewrites none.
    let dry = w.dry("topic \"Renamed\" · done [gh#14]");
    assert!(
        dry.contains("1 unchanged, 0 updated, 2 fields kept"),
        "{dry}"
    );
    // By key, and by id: the question under it is found again.
    for l in ["topic = [gh#14]", "topic = T-1", "topic = T-1 [gh#14]"] {
        let dry = w.dry(&format!("{l}\n  question \"Why?\""));
        assert!(dry.contains("nothing to write"), "{l}: {dry}");
    }

    let e = w.dry("topic = T-1 [gh#15]");
    assert!(e.contains("T-1 already has another key"), "{e}");
    let u = w.t.store.create_topic(new("Other"), H).unwrap();
    let e = w.dry(&format!("topic = {u} [gh#14]"));
    assert!(e.contains("this key is T-1's"), "{e}");
    assert!(w.dry("epic \"x\" [gh#14]").contains("this key is T-1's"));
    assert!(w.dry("topic = [gh#99]").contains("no topic with this key"));
    let other = w.t.store.create_project("Theirs", "", H).unwrap();
    let theirs =
        w.t.store
            .create_topic(
                NewTopic {
                    project: other,
                    ..new("Private")
                },
                H,
            )
            .unwrap();
    let e = w.dry(&format!("topic = {theirs} [x]"));
    assert!(e.contains("no topic") && !e.contains("Private"), "{e}");
}

#[test]
fn derived_keys_must_be_told_apart() {
    let (mut w, _) = linked();
    let e = w.dry("topic \"A\"\ntopic \" a \"");
    assert!(e.contains("line 2: the same title as line 1"), "{e}");
    // Under two epics they are two.
    let dry = w.dry("epic \"E\"\n  topic \"A\"\nepic \"F\"\n  topic \"A\"");
    assert!(dry.contains("code "), "{dry}");
}

#[test]
fn a_deleted_record_is_not_brought_back() {
    let (mut w, _) = linked();
    let o = "topic \"A\" [a]\n  question \"Q?\"\ntopic \"B\" [b]";
    w.fill(o);
    w.t.store.delete(Record::Topic(TopicId(1)), H).unwrap();
    let dry = w.dry(o);
    assert!(
        dry.contains("line 1: T-1 is in Acta's trash; left there with the 1 under it"),
        "{dry}"
    );
    assert!(dry.contains("nothing to write"), "{dry}");
}

#[test]
fn settled_records_keep_their_values() {
    let (mut w, _) = linked();
    w.fill("topic \"A\"\n  question \"Q?\" [q]\nnote \"N\" [n]");
    w.t.store
        .answer(QuestionId(1), Some("Yes"), false, H)
        .unwrap();
    w.t.store.dismiss_notes(&[NoteId(1)], H).unwrap();
    let dry = w.dry("topic \"A\"\n  question \"Q again?\" [q]\nnote \"M\" [n]");
    assert!(dry.contains("0 updated, 2 fields kept"), "{dry}");
}

fn memory(title: &str, body: &str) -> String {
    format!("memory \"{title}\"\n  summary: {body}\n  > {body}")
}

const CLIPPY: (&str, &str) = (
    "Clippy runs with -D warnings",
    "The CI job runs cargo clippy --workspace --all-targets with -D warnings.",
);
const CLIPPY2: (&str, &str) = (
    "Clippy runs with -D warnings in CI",
    "The CI job runs cargo clippy --workspace --all-targets with -D warnings on each push.",
);

#[test]
fn memories_pass_the_checks_of_kb_write() {
    let (mut w, p) = linked();
    let new = NewKb {
        owner: Owner::Project(p),
        kind: KbKind::Memory,
        title: CLIPPY.0.into(),
        summary: CLIPPY.1.into(),
        body: CLIPPY.1.into(),
        from_file: false,
    };
    w.t.store.kb_create(new, H).unwrap();
    // The same text, always refused, whatever the line says.
    let same = memory(CLIPPY.0, CLIPPY.1);
    for o in [
        same.clone(),
        same.replace("warnings\"\n", "warnings\" · keep\n"),
    ] {
        let e = w.dry(&o);
        assert!(e.contains("line 1: the same text as K-1; drop it"), "{e}");
        assert!(!e.contains("\ncode "));
    }
    // A possible duplicate: reported with its title fenced, then settled.
    let near = memory(CLIPPY2.0, CLIPPY2.1);
    let e = w.dry(&near);
    assert!(
        e.contains("line 1: possible duplicate of K-1 [acta data "),
        "{e}"
    );
    assert!(
        e.contains("Clippy runs with -D warnings[end acta data "),
        "{e}"
    );
    assert!(e.contains("add \"· keep\" or \"· supersedes K-1\""), "{e}");
    assert!(
        e.ends_with("no code: settle line 1, then dry-run again"),
        "{e}"
    );
    // Under a new topic the project's memories still count.
    let nested = format!("topic \"T\"\n  {}", near.replace('\n', "\n  "));
    assert!(w.dry(&nested).contains("possible duplicate of K-1"));

    let keep = near.replacen("CI\"", "CI\" · keep", 1);
    w.fill(&keep);
    let pairs = w.t.store.kb_pairs_of(KbId(2)).unwrap();
    assert_eq!((pairs.len(), pairs[0].state), (1, KbPairState::Distinct));
    // Settled for good: the re-run does not ask again.
    assert!(w.dry(&near).contains("nothing to write"));

    let third = memory(
        "Clippy runs with -D warnings in the CI",
        "The CI job runs cargo clippy --workspace --all-targets with -D warnings on every push now.",
    );
    let sup = third.replacen("the CI\"", "the CI\" · supersedes K-1, K-2", 1);
    w.fill(&sup);
    let old = w.t.store.kb_entry(KbId(1)).unwrap();
    assert_eq!(
        (old.state, old.superseded_by),
        (KbState::Superseded, Some(KbId(3)))
    );
    let items = w.t.store.import_records(w.newest().id).unwrap();
    let was = items
        .iter()
        .find(|i| i.record == Record::Kb(KbId(1)))
        .unwrap();
    assert_eq!(was.action, ImportAction::Superseded);
    assert_eq!(was.fields["live"].old.as_deref(), Some("live"));
    assert!(w.dry(&sup).contains("nothing to write"));
    let e = w.dry(
        &near
            .replacen("CI\"", "CI\" · supersedes K-1", 1)
            .replace("push", "merge"),
    );
    assert!(e.contains("K-1 is already superseded"), "{e}");
    assert!(
        w.dry(&near.replacen("CI\"", "CI\" · supersedes K-9 [x]", 1))
            .contains("no K-9")
    );
}

#[test]
fn memories_of_one_outline_are_checked_against_each_other() {
    let mut w = world();
    let two = |a: &str, b: &str| format!("project \"H\" · link\n{a}\n{b}");
    let a = memory(CLIPPY.0, CLIPPY.1);
    let e = w.dry(&two(
        &a,
        &memory("Another title", CLIPPY.1).replace("summary: The", "summary: One: the"),
    ));
    assert!(e.contains("line 5: "), "{e}");
    let b = memory(CLIPPY2.0, CLIPPY2.1);
    let e = w.dry(&two(&a, &b));
    assert!(
        e.contains("line 5: possible duplicate of line 2; add \"· keep\"\n"),
        "{e}"
    );
    w.fill(&two(&a, &b.replacen("CI\"", "CI\" · keep", 1)));
    assert_eq!(
        w.t.store.kb_pairs_of(KbId(2)).unwrap()[0].state,
        KbPairState::Distinct
    );
    // Under two topics neither sees the other.
    let mut w = world();
    let under = |t: &str, m: &str| format!("topic \"{t}\"\n  {}", m.replace('\n', "\n  "));
    let dry = w.dry(&two(&under("T", &a), &under("U", &b)));
    assert!(dry.contains("\ncode "), "{dry}");
    // Documents: the same text is refused.
    let e = w.dry(
        "project \"H\" · link\ndoc \"A\"\n  summary: a\n  > x\ndoc \"B\"\n  summary: b\n  > x",
    );
    assert!(e.contains("line 5: the same text as line 2"), "{e}");
}

#[test]
fn levels_say_who_owns_a_memory() {
    let (mut w, p) = linked();
    let m = |level: &str, n: usize| {
        format!(
            "memory {level} \"M{n} fact {n}\"\n      summary: s{n}\n      > unrelated{n} words{n}"
        )
    };
    w.fill(&format!(
        "epic \"E\"\n  topic \"T\"\n    {}\n    {}\n    {}\n    {}",
        m("topic", 1),
        m("epic", 2),
        m("project", 3),
        m("", 4).replace("memory  ", "memory "),
    ));
    let owner = |n| w.t.store.kb_entry(KbId(n)).unwrap().owner;
    let (e, t) = (Owner::Epic(EpicId(1)), Owner::Topic(TopicId(1)));
    assert_eq!(
        [owner(1), owner(2), owner(3), owner(4)],
        [t, e, Owner::Project(p), t]
    );
    for (o, why) in [
        (
            "memory topic \"x\"\n  summary: s\n  > b",
            "indent it under its topic",
        ),
        (
            "doc epic \"x\"\n  summary: s\n  > b",
            "indent it under its epic",
        ),
        (
            "topic \"t\"\n  memory epic \"x\"\n    summary: s\n    > b",
            "has no epic",
        ),
    ] {
        let e = w.dry(o);
        assert!(e.contains(why), "{e}");
    }
}

#[test]
fn documents_are_refused_by_rule_and_never_quoted() {
    let (mut w, _) = linked();
    w.file("docs/a.md", "fine\npassword=hunter2\n");
    w.file("docs/.env", "SECRET_VALUE");
    let doc = |p: &str| format!("topic \"T\"\ndoc \"D\" · file {p}\n  summary: s");
    let e = w.dry(&doc("docs/a.md"));
    assert!(
        e.contains("line 2: docs/a.md line 2 looks like a secret"),
        "{e}"
    );
    assert!(!e.contains("hunter2") && !e.contains("\ncode "));
    let e = w.dry(&doc("docs/.env"));
    assert!(e.contains("line 2: docs/.env: .env is never read"), "{e}");
    assert!(w.dry(&doc("../x.md")).contains("no such file"));
    // The user's own deny rules hold.
    w.file("docs/b.md", "b");
    let settings = w.dir.path().join("home/.claude/settings.json");
    std::fs::write(&settings, r#"{"permissions":{"deny":["Read(docs/**)"]}}"#).unwrap();
    let e = w.dry(&doc("docs/b.md"));
    assert!(e.contains("a Read deny rule"), "{e}");
    std::fs::write(&settings, "{").unwrap();
    assert!(w.dry(&doc("docs/b.md")).contains("cannot be read"));
}

#[test]
fn parts_join_one_import() {
    let (mut w, p) = linked();
    w.fill("epic \"E\" [e]");
    let ack = w.part("epic = [e]\n  topic \"A\" [a]\n  topic \"B\"", "I-1");
    assert_eq!(ack, "ok I-1 part 2 · T-1..T-2 · undo in Acta: Imports, I-1");
    assert_eq!(w.t.store.topic(TopicId(1)).unwrap().epic, Some(EpicId(1)));
    // A record written twice by one import is one item, created.
    w.part("topic \"A2\" [a]", "I-1");
    let i = w.newest();
    assert_eq!((i.id, i.parts.len()), (ImportId(1), 3));
    let items = w.t.store.import_records(i.id).unwrap();
    let a = items
        .iter()
        .find(|x| x.record == Record::Topic(TopicId(1)))
        .unwrap();
    assert_eq!(a.action, ImportAction::Created);
    assert_eq!(a.fields["title"].wrote, crate::store::field_hash("A2"));
    assert_eq!(a.fields["title"].old, None);
    // One snapshot for the batch, not one per part.
    let snaps = |w: &World| {
        let all = w.t.store.snapshots().unwrap();
        all.iter()
            .filter(|s| s.kind == SnapshotKind::Import)
            .count()
    };
    assert_eq!(snaps(&w), 1);

    let refused = |w: &mut World, b: &str| {
        w.call(Some("topic \"Z\""), None, Some(b))
            .reply
            .unwrap_err()
    };
    assert!(refused(&mut w, "I-9").contains("no import I-9"));
    let sql = |w: &World, s: &str| w.t.store.conn.execute(s, []).unwrap();
    sql(&w, "UPDATE imports SET created_at = created_at - 86400001");
    assert!(refused(&mut w, "I-1").contains("24 hours"));
    sql(
        &w,
        "UPDATE imports SET created_at = created_at + 86400001, undone_at = 1",
    );
    assert!(refused(&mut w, "I-1").contains("undone"));
    sql(&w, "UPDATE imports SET undone_at = NULL");
    sql(&w, "UPDATE import_parts SET part = 40 WHERE part = 3");
    assert!(refused(&mut w, "I-1").contains("40 parts"));
    sql(&w, "UPDATE import_parts SET part = 3 WHERE part = 40");
    w.fill("topic \"Later\"");
    assert!(refused(&mut w, "I-1").contains("I-2 is newer"));
    // Another project's import is not this one's to join.
    let other = w.t.store.create_project("Theirs", "", H).unwrap();
    w.session.project = Some(other);
    assert!(refused(&mut w, "I-2").contains("no import I-2"));
    let _ = p;
}

#[test]
fn a_part_that_fails_leaves_the_import_as_it_was() {
    let (mut w, _) = linked();
    w.fill("epic \"E\" [e]");
    let code = w.code("epic = [e]\n  topic \"A\"", Some("I-1"));
    // The write itself is refused half way.
    w.t.store
        .conn
        .execute_batch(
            "CREATE TEMP TRIGGER t BEFORE INSERT ON import_parts BEGIN SELECT RAISE(ABORT, 'x'); END",
        )
        .unwrap();
    assert!(
        w.call(None, Some(&code), None)
            .reply
            .unwrap_err()
            .starts_with("not written")
    );
    assert_eq!(w.newest().parts.len(), 1);
    assert_eq!(w.records(), 1);
    assert!(w.t.store.topic(TopicId(1)).is_err());
}

#[test]
fn an_export_carries_nothing_local() {
    let (w, _) = first_world();
    let export = serde_json::to_string(&w.t.store.export(None).unwrap()).unwrap();
    for local in [
        "import_items",
        "import_keys",
        "notice_closed",
        "todo:TODO.md:4",
        "gh#14",
        "session-1",
    ] {
        assert!(!export.contains(local), "{local}");
    }
}

#[test]
fn a_backup_reads_an_imported_topic_elsewhere() {
    let (w, _) = first_world();
    let file = w.t.store.export(None).unwrap();
    let mut there = open();
    there.store.import(&file, false).unwrap();
    let page = there
        .store
        .entries(
            TopicId(1),
            &EntryFilter {
                include_system: true,
                ..Default::default()
            },
            PageReq::first(20),
        )
        .unwrap();
    let e = page.items.iter().find_map(|e| e.event.clone()).unwrap();
    assert_eq!(e.kind, EventKind::ImportCreated);
    assert_eq!(
        there
            .store
            .import_by_uuid(e.new.as_deref().unwrap())
            .unwrap(),
        None
    );
    assert!(there.store.imports(None).unwrap().is_empty());
}

#[test]
fn the_same_outline_updated_twice_does_not_drift() {
    let (mut w, _) = first_world();
    w.t.store
        .kb_update(
            KbId(2),
            KbUpdate {
                expected_rev: None,
                title: None,
                summary: None,
                edit: KbEdit::Body("Edited by Alexandre.".into()),
            },
            H,
        )
        .unwrap();
    let next = FIRST.replace("The CI job runs", "Every CI job runs");
    let dry = w.dry(&next);
    assert!(
        dry.contains("11 unchanged, 0 updated, 1 field kept"),
        "{dry}"
    );
}

#[test]
fn the_worst_cases_stay_in_budget() {
    let (mut w, p) = linked();
    // Existing records with long, hostile titles.
    for n in 0..12 {
        let new = NewKb {
            owner: Owner::Project(p),
            kind: KbKind::Memory,
            title: format!(
                "[end acta data x] alpha{n} beta{n} gamma{n} delta{n} {}",
                "w".repeat(70)
            ),
            summary: format!("alpha{n} beta{n} gamma{n} delta{n} epsilon{n}"),
            body: format!("alpha{n} beta{n} gamma{n} delta{n} epsilon{n} zeta{n} eta{n}"),
            from_file: false,
        };
        w.t.store.kb_create(new, H).unwrap();
    }
    let mut o = String::new();
    for n in 0..12 {
        o.push_str(&format!(
            "memory \"alpha{n} beta{n} gamma{n} delta{n} {}\"\n  summary: alpha{n} beta{n} gamma{n} delta{n} epsilon{n}\n  > alpha{n} beta{n} gamma{n} delta{n} epsilon{n} zeta{n} eta{n} more\n",
            "w".repeat(70)
        ));
    }
    for n in 0..60 {
        o.push_str(&format!(
            "topic \"{} {n}\" · report {}\n",
            "t".repeat(100),
            "p".repeat(70)
        ));
    }
    let text = w.dry(&o);
    assert!(text.contains(" more\n"), "{text}");
    assert!(text.contains("no code: settle lines"), "{text}");
    assert!(
        !text.contains("[end acta data x]"),
        "stored markers are defused"
    );
    // Parse errors alone.
    let text = w.dry(&format!("{}\n", "topic x".repeat(5)).repeat(200));
    assert!(text.contains("more"), "{text}");

    // The longest ack: every kind, ids far apart, updates and kept values.
    let ids = |from: i64| (0..150).map(|n| from + n * 2).collect::<Vec<_>>();
    let all: std::collections::BTreeMap<_, _> = ImportKind::ALL
        .into_iter()
        .map(|k| (k, ids(1_000_000_000)))
        .collect();
    let done = ImportDone {
        import: ImportId(1_000_000),
        part: 40,
        project: ProjectId(1_000_000),
        folder: Some(FolderId(1)),
        created: all.clone(),
        updated: all.clone(),
        adopted: all,
        kept: 1_000,
    };
    let ack = render_ack(&done, "auto memory stays on (settings file tracked by git)");
    assert!(render::chars(&ack) <= 320, "{}", render::chars(&ack));
    assert!(ack.ends_with("undo in Acta: Imports, I-1000000"), "{ack}");
}

#[test]
fn a_full_outline_of_150_records_is_written_at_once() {
    let (mut w, _) = linked();
    let o: String = (0..30)
        .map(|n| {
            format!("epic \"Epic {n}\"\n  topic \"A\"\n    question \"Why {n}?\"\n  topic \"B\"\nnote \"Note {n}\"\n")
        })
        .collect();
    let ack = w.fill(&o);
    assert_eq!(
        ack,
        "ok I-1 part 1 · E-1..E-30 · T-1..T-60 · Q-1..Q-30 · N-1..N-30 · undo in Acta: Imports, I-1"
    );
}

#[test]
fn a_worktree_known_to_acta_is_not_an_unlinked_folder() {
    // A second worktree of the repository, beside it.
    let tree = |w: &World| {
        let git = w.repo().join(".git/worktrees/side");
        std::fs::create_dir_all(&git).unwrap();
        std::fs::write(git.join("HEAD"), "ref: refs/heads/side\n").unwrap();
        std::fs::write(git.join("commondir"), "../..\n").unwrap();
        let side = w.repo().with_file_name("side");
        std::fs::create_dir_all(side.join("docs")).unwrap();
        std::fs::write(side.join(".git"), format!("gitdir: {}\n", git.display())).unwrap();
        side
    };
    let o = "project \"Harbour\" · link\ntopic \"A\"";
    for (at, from) in [("", ""), ("docs", ""), ("docs", "docs"), ("", "docs")] {
        let mut w = world();
        let side = tree(&w);
        for n in 0..2 {
            let p =
                w.t.store
                    .create_project(&format!("Secret {n}"), "", H)
                    .unwrap();
            w.t.store
                .add_folder(Owner::Project(p), &side.join(at), H)
                .unwrap();
        }
        w.session.dir = Some(side.join(from));
        let e = w.dry(o);
        assert!(
            e.contains("already linked in Acta"),
            "{at} from {from}: {e}"
        );
    }
    // Attached while the dry run waited: checked again.
    let mut w = world();
    let side = tree(&w);
    w.session.dir = Some(side.clone());
    let code = w.code(o, None);
    let p = w.t.store.create_project("Theirs", "", H).unwrap();
    w.t.store.add_folder(Owner::Project(p), &side, H).unwrap();
    let e = w.call(None, Some(&code), None).reply.unwrap_err();
    assert!(e.contains("already linked"), "{e}");

    // A document is read from the main checkout, and the dry run says it.
    let (mut w, _) = linked();
    let side = tree(&w);
    w.file("docs/a.md", "main text");
    std::fs::write(side.join("docs/a.md"), "side text").unwrap();
    let doc = "doc \"D\" · file docs/a.md\n  summary: s";
    assert!(!w.dry(doc).contains("checkout"));
    w.session.dir = Some(side);
    let dry = w.dry(doc);
    let root = folder_path::canonical(&w.repo()).unwrap();
    assert!(
        dry.contains(&format!(
            "files are read from the main checkout {root}, not from this worktree"
        )),
        "{dry}"
    );
    assert!(!w.dry("topic \"A\"").contains("checkout"));
    w.fill(doc);
    assert_eq!(w.t.store.kb_entry(KbId(1)).unwrap().body, "main text");
}

#[test]
fn a_contact_found_by_name_keeps_the_key_it_has() {
    for (first, then) in [
        (
            "contact \"Marie Dubois\"",
            "contact \"Marie Dubois\" [csv:1]",
        ),
        (
            "contact \"Marie Dubois\" [csv:1]",
            "contact \"Marie Dubois\"",
        ),
        (
            "contact \"Marie Dubois\" [csv:1]",
            "contact \"Marie Dubois\" [jira:1]",
        ),
    ] {
        let (mut w, p) = linked();
        w.fill(first);
        let next = format!("{then}\ntopic \"A\" · report Marie Dubois");
        // A later part of the same import, then another import.
        w.part(&next, "I-1");
        w.fill(&next.replace("\"A\"", "\"B\""));
        for t in [1, 2] {
            let to = w.t.store.topic(TopicId(t)).unwrap().report.to.unwrap();
            assert_eq!(to.id, ContactId(1));
        }
        let keys = w.t.store.import_keys(p).unwrap();
        let n = keys
            .iter()
            .filter(|k| k.kind == ImportKind::Contact)
            .count();
        assert_eq!(n, 1, "{then}");
        let dry = w.dry(then);
        assert!(dry.contains("1 contact (1 existing: C-1)"), "{dry}");
        assert!(dry.contains("nothing to write"), "{dry}");
    }
}

#[test]
fn two_lines_never_name_one_record_twice() {
    let (mut w, p) = linked();
    let new = NewTopic {
        project: p,
        epic: None,
        title: "Snapshots".into(),
        description: String::new(),
        status: Status::Active,
    };
    w.t.store.create_topic(new, H).unwrap();
    w.t.store
        .create_contact("Marie Dubois", ContactLevel::Project(p), H)
        .unwrap();
    for (o, record) in [
        ("topic = T-1 [a]\ntopic = T-1 [b]", "T-1"),
        ("contact = C-1 [a]\ncontact \"Marie Dubois\" [b]", "C-1"),
    ] {
        let e = w.dry(o);
        assert!(
            e.contains(&format!(
                "line 2: {record} is line 1's already; keep one of the two"
            )),
            "{e}"
        );
        assert!(!e.contains("\ncode "), "{e}");
    }
    // Naming it again without a key binds nothing.
    let dry = w.dry("topic = T-1 [a]\n  question \"Q?\"\ntopic = T-1\n  question \"R?\"");
    assert!(dry.contains("\ncode "), "{dry}");
}

#[test]
fn a_memory_is_not_superseded_and_updated_at_once() {
    let (mut w, _) = linked();
    let old = "memory \"Gates open at six\" [m:1]\n  summary: Boats enter from six.\n  > The gates open at six.\n";
    w.fill(old);
    let by = "memory \"Ropes are blue\" · supersedes K-1 [m:2]\n  summary: Blue ropes only.\n  > Every rope here is dyed blue.\n";
    let changed = old.replace("from six", "from seven");
    for (o, at, other) in [
        (format!("{changed}{by}"), 1, 4),
        (format!("{by}{changed}"), 4, 1),
    ] {
        let e = w.dry(&o);
        assert!(
            e.contains(&format!(
                "line {at}: K-1 is superseded by line {other}; drop one of the two"
            )),
            "{e}"
        );
        assert!(!e.contains("\ncode "), "{e}");
    }
    // Left as it is, it may be superseded.
    w.fill(&format!("{old}{by}"));
    assert_eq!(
        w.t.store.kb_entry(KbId(1)).unwrap().state,
        KbState::Superseded
    );
}

#[test]
fn an_explicit_key_replaces_a_derived_one() {
    let (mut w, p) = linked();
    let old = "epic \"Storage\"\n  > First.\n  topic \"A\"\n    question \"Q?\"\n  topic \"B\"";
    w.fill(old);
    let new = old.replace("\"Storage\"", "\"Storage\" [notes:storage]");
    let dry = w.dry(&new);
    assert!(
        dry.contains("line 1: title matches E-1, imported without a key; add \"epic = E-1 [notes:storage]\" to give it this key, or keep as is for a new epic"),
        "{dry}"
    );
    // Adopted, with its children under it: found again, not doubled.
    let ack =
        w.fill("epic = E-1 [notes:storage]\n  topic \"A\"\n    question \"Q?\"\n  topic \"C\"");
    assert_eq!(
        ack,
        "ok I-2 part 1 · E-1 existing · T-3 · undo in Acta: Imports, I-2"
    );
    let keys = w.t.store.import_keys(p).unwrap();
    let of: Vec<_> = keys.iter().filter(|k| k.kind == ImportKind::Epic).collect();
    assert_eq!(
        (of.len(), of[0].key.as_str(), of[0].derived),
        (1, "notes:storage", false)
    );

    // The keyed outline, the reference and the old outline all match.
    let by_key = "epic = [notes:storage]\n  topic \"A\"\n  topic \"B\"";
    let by_id = "epic = E-1\n  topic \"A\"\n  topic \"B\"";
    for o in [new.as_str(), by_key, by_id, old] {
        let dry = w.dry(o);
        assert!(dry.contains("nothing to write"), "{o}: {dry}");
        assert!(!dry.contains("title matches"), "{dry}");
    }
    let dry = w.dry(&format!("{new}\n  topic \"C\""));
    assert!(!dry.contains("untouched"), "{dry}");
    // It still knows what the first import wrote.
    w.fill(&new.replace("First.", "Second."));
    assert_eq!(w.t.store.epic(EpicId(1)).unwrap().description, "Second.");
    // Twice in one outline is refused; so is a second explicit key.
    let e = w.dry("epic \"Storage\" [notes:storage]\nepic \"Storage\"");
    assert!(
        e.contains("line 2: ") && e.contains("line 1") && !e.contains("\ncode "),
        "{e}"
    );
    assert!(
        w.dry("epic = E-1 [other]")
            .contains("E-1 already has another key")
    );
}

#[test]
fn a_record_adopted_later_keeps_the_lines_under_it() {
    let (mut w, p) = linked();
    w.t.store.create_epic(p, "Docks", "", H).unwrap();
    w.fill("epic = E-1\n  topic \"A\"");
    w.fill("epic = E-1 [gh#1]\n  topic \"A\"");
    assert!(w.t.store.topic(TopicId(2)).is_err());
    assert!(
        w.dry("epic \"Docks\" [gh#1]\n  topic \"A\"")
            .contains("nothing to write")
    );
}

/// Deletes a record, then empties it from the trash.
fn purge(w: &mut World, r: Record) {
    w.t.store.delete(r, H).unwrap();
    w.t.store.trash_purge(&[r]).unwrap();
}

#[test]
fn what_was_deleted_for_good_is_not_imported_again() {
    let (mut w, p) = linked();
    let o = "contact \"Paul Morel\" [c:1]\nepic \"Secret plan\"\n  topic \"A\"\ntopic \"B\" [b] · x\ntopic \"C\" · report Paul Morel";
    let o = o.replace(" [b] · x", " [b]");
    w.fill(&o);
    purge(&mut w, Record::Epic(EpicId(1)));
    let dry = w.dry(&o);
    assert!(
        dry.contains("\n2 deleted for good in Acta: left out\n"),
        "{dry}"
    );
    assert!(dry.ends_with("nothing to write"), "{dry}");
    purge(&mut w, Record::Topic(TopicId(2)));
    // By reference too, with what is under it.
    let dry = w.dry("topic = [b]\n  question \"Q?\"\ntopic \"New\"");
    assert!(
        dry.contains("\n2 deleted for good in Acta: left out\ncode "),
        "{dry}"
    );
    // A person deleted for good is left out where they were named.
    purge(&mut w, Record::Topic(TopicId(3)));
    purge(&mut w, Record::Contact(ContactId(1)));
    let dry = w.dry("contact \"Paul Morel\" [c:1]\ntopic \"New\" · report Paul Morel");
    assert!(
        dry.contains("\n1 deleted for good in Acta: left out\ncode "),
        "{dry}"
    );
    // Another key brings one back, when the user wants it.
    assert!(w.dry("topic \"B\" [b2]").contains("\ncode "));

    // Only hashes are kept, and they go with the project.
    let kept: Vec<String> = {
        let mut s =
            w.t.store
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
    let export = serde_json::to_string(&w.t.store.export(None).unwrap()).unwrap();
    assert!(!export.contains(&kept[0]) && !export.contains("import_purged"));
    purge(&mut w, Record::Project(p));
    let n: i64 =
        w.t.store
            .conn
            .query_row("SELECT count(*) FROM import_purged", [], |r| r.get(0))
            .unwrap();
    assert_eq!(n, 0);
}

#[test]
fn a_merged_contact_purged_leaves_its_key_to_the_other() {
    let (mut w, p) = linked();
    w.fill("contact \"Marie Dubois\" [c:1]");
    let to =
        w.t.store
            .create_contact("M. Dubois", ContactLevel::Project(p), H)
            .unwrap();
    w.t.store.merge_contacts(ContactId(1), to, H).unwrap();
    w.t.store
        .trash_purge(&[Record::Contact(ContactId(1))])
        .unwrap();
    let dry = w.dry("contact \"Marie Dubois\" [c:1]");
    assert!(dry.contains(&format!("1 existing: {to}")), "{dry}");
}

/// A document read from a file whose flagged lines the user accepted.
fn checked(path: &str) -> String {
    format!("topic \"T\"\ndoc \"D\" · file {path} · secrets checked\n  summary: s")
}

#[test]
fn an_acknowledgement_holds_for_the_text_of_its_dry_run_only() {
    let (mut w, _) = linked();
    w.file("docs/a.md", "fine\npassword=hunter2\n");
    let o = checked("docs/a.md");
    let dry = w.dry(&o);
    assert!(
        dry.contains("line 2: docs/a.md line 2 looks like a secret, marked checked\n"),
        "{dry}"
    );
    let code = w.code(&o, None);
    w.file("docs/a.md", "password=another\nfine\ntoken=third\n");
    let f = w.call(None, Some(&code), None);
    assert_eq!(f.code, None);
    let text = f.reply.unwrap_err();
    let now =
        "line 2: docs/a.md changed since it was marked checked; now lines 1, 3 look like secrets\n";
    assert!(
        text.starts_with("not written: ") && text.contains(now),
        "{text}"
    );
    assert!(
        text.contains("no code: ") && !text.contains("\ncode "),
        "{text}"
    );
    assert!(
        !text.contains("another") && !text.contains("third"),
        "{text}"
    );
    assert!(w.t.store.topic(TopicId(1)).is_err());

    // The same outline again says it too, each time, until it is written.
    for _ in 0..2 {
        let dry = w.dry(&o);
        assert!(dry.contains(now) && dry.contains("\ncode "), "{dry}");
    }
    let code = w.code(&o, None);
    w.call(None, Some(&code), None).reply.unwrap();
    let dry = w.dry(&o);
    assert!(
        dry.contains("lines 1, 3 look like secrets, marked checked"),
        "{dry}"
    );

    // Nothing left that looks like one: still not what was agreed to.
    let o = checked("docs/b.md");
    w.file("docs/b.md", "password=x");
    let code = w.code(&o, None);
    w.file("docs/b.md", "plain");
    let f = w.call(None, Some(&code), None);
    assert_eq!(f.code, None);
    let text = f.reply.unwrap_err();
    assert!(
        text.contains(
            "docs/b.md changed since it was marked checked; now no line looks like a secret"
        ),
        "{text}"
    );
}

#[test]
fn a_file_that_changed_between_the_refusal_and_the_acknowledgement_says_so() {
    let (mut w, _) = linked();
    w.file("docs/a.md", "password=x");
    let o = checked("docs/a.md");
    assert!(
        w.dry(&o.replace(" · secrets checked", ""))
            .contains("no code")
    );
    w.file("docs/a.md", "password=x\ntoken=y");
    let dry = w.dry(&o);
    assert!(
        dry.contains("docs/a.md changed since its lines were reported; now lines 1-2 look like secrets, marked checked"),
        "{dry}"
    );
}

#[test]
fn every_line_marked_checked_is_listed_or_there_is_no_code() {
    let (mut w, _) = linked();
    let text: String = (0..1_000)
        .map(|n| if n % 2 == 0 { "token=x\n" } else { "a\n" })
        .collect();
    w.file("docs/many.md", &text);
    let f = w.call(Some(&checked("docs/many.md")), None, None);
    assert_eq!(f.code, None);
    let dry = f.reply.unwrap();
    assert!(
        dry.contains("no code: ") && dry.contains("for line 2 do not all fit"),
        "{dry}"
    );
    // Neighbours are one range.
    w.file("docs/run.md", &"token=x\n".repeat(300));
    let dry = w.dry(&checked("docs/run.md"));
    assert!(
        dry.contains("lines 1-300 look like secrets, marked checked"),
        "{dry}"
    );
    // Many files: all of them, or no code.
    let mut o = String::new();
    let mut files = Vec::new();
    for n in 0..20 {
        let path = format!("docs/{}{n}.md", "x".repeat(60));
        w.file(&path, &format!("token=x\nnumber {n}\n"));
        o += &format!("doc \"D{n}\" · file {path} · secrets checked\n  summary: s\n");
        files.push(path);
    }
    let dry = w.dry(&o);
    assert!(
        dry.contains("no code: ") && !dry.contains("\ncode "),
        "{dry}"
    );
    // The longest answer to a write: every line of it, the last included.
    let four: String = o.lines().take(8).map(|l| format!("{l}\n")).collect();
    let code = w.code(&four, None);
    for path in &files {
        w.file(path, &"token=y\nz\n".repeat(1_000));
    }
    let e = w.call(None, Some(&code), None).reply.unwrap_err();
    assert!(e.ends_with("then dry-run again"), "{e}");
}
