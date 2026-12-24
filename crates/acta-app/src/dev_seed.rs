//! Sample data for captures and manual checks (debug builds only, with
//! `ACTA_DEV_SEED=1` and an empty database). Sample data uses the name
//! "Alexandre" (CLAUDE.md).

use std::path::Path;

use acta_core::Store;
use acta_core::model::{Author, EntryKind, KbKind, Owner, Status};
use acta_core::store::{NewEntry, NewKb, NewTopic, TopicPatch};

/// One empty project, "Acta", with `folder` as its working folder: no
/// topics, no notes (the "File with Claude Code" check).
pub fn bare(store: &mut Store, folder: &Path) -> acta_core::Result<()> {
    if !store.projects()?.is_empty() {
        return Ok(());
    }
    let acta = store.create_project("Acta", "", Author::Human)?;
    store.add_folder(Owner::Project(acta), folder, Author::Human)?;
    Ok(())
}

/// Fill an empty store. `folder` becomes the project's working folder.
pub fn seed(store: &mut Store, folder: &Path) -> acta_core::Result<()> {
    if !store.projects()?.is_empty() {
        return Ok(());
    }
    let me = Author::Human;
    let claude = Author::Claude;
    let acta = store.create_project(
        "Acta",
        "A project tracker for Alexandre and a structured memory for Claude Code.",
        me,
    )?;
    store.add_folder(Owner::Project(acta), folder, me)?;
    let topic = |store: &mut Store, epic, title: &str, status| {
        store.create_topic(
            NewTopic {
                project: acta,
                epic,
                title: title.into(),
                description: String::new(),
                status,
            },
            me,
        )
    };
    topic(store, None, "Naming", Status::Draft)?;
    let core = store.create_epic(acta, "Core UI", "The workbench: tree, pages, palette.", me)?;
    topic(store, Some(core), "App shell", Status::Done)?;
    topic(store, Some(core), "Sidebar tree", Status::Active)?;
    topic(store, Some(core), "Command palette", Status::Planned)?;
    let terminal = store.create_epic(
        acta,
        "Terminal",
        "Everything that runs Claude Code inside Acta.",
        me,
    )?;
    let embed = topic(
        store,
        Some(terminal),
        "Embed the terminal bound to the project",
        Status::Active,
    )?;
    topic(
        store,
        Some(terminal),
        "Terminal scrollback",
        Status::Blocked,
    )?;
    topic(
        store,
        Some(terminal),
        "Links in terminal output",
        Status::Planned,
    )?;
    topic(store, Some(terminal), "Terminal spike", Status::Done)?;
    store.update_topic(
        embed,
        TopicPatch {
            description: Some(
                "Run Claude Code inside Acta, in the project directory, so the tracker and the agent share one window."
                    .into(),
            ),
            ..TopicPatch::default()
        },
        me,
    )?;
    store.log(
        embed,
        NewEntry {
            kind: EntryKind::Decision,
            text: "One terminal session per project. Navigating never restarts it; **Restart here** does.".into(),
            state: None,
            status: None,
        },
        me,
    )?;
    store.log(
        embed,
        NewEntry {
            kind: EntryKind::Progress,
            text: "Resize now reflows the grid; the last row is still cut when the panel is under 12 rows.".into(),
            state: Some(
                "Rendering and input work on Windows. Resize still drops the last row; the fix is in progress."
                    .into(),
            ),
            status: None,
        },
        claude,
    )?;
    store.kb_create(
        NewKb {
            owner: Owner::Topic(embed),
            kind: KbKind::Document,
            title: "Resize protocol".into(),
            summary: "How the grid reflows; read before touching it".into(),
            body: "## Goals\n\nThe grid must reflow on every resize without losing the scrollback position.\n\n- Width shrinks: soft-wrapped lines rewrap.\n- Height shrinks: rows move into scrollback.\n\n## Sequence\n\n```\nresize(cols, rows) -> pty.resize -> grid.reflow\n```\n".into(),
            from_file: false,
        },
        claude,
    )?;
    store.kb_create(
        NewKb {
            owner: Owner::Topic(embed),
            kind: KbKind::Memory,
            title: "ConPTY minimum".into(),
            summary: "Needs Windows 10 1809 or later".into(),
            body: "ConPTY is missing before Windows 10 1809. Acta refuses to start the terminal there and says why.".into(),
            from_file: false,
        },
        claude,
    )?;
    store.kb_create(
        NewKb {
            owner: Owner::Project(acta),
            kind: KbKind::Memory,
            title: "Sample data".into(),
            summary: "Sample and test data uses the name Alexandre".into(),
            body: "Every sample and test uses the name Alexandre.".into(),
            from_file: false,
        },
        claude,
    )?;
    store.add_note(
        acta,
        "Terminal should remember its width per project, not globally.",
        me,
    )?;
    store.add_note(
        acta,
        "Idea: weekly digest of decisions across all topics.",
        me,
    )?;
    store.create_project("Atlas", "", me)?;
    Ok(())
}

/// [`seed`] with due dates and an Overview to show (components-records.md
/// 5, screens.md 8.14 and 8.20), relative to today: overdue topics (one
/// also written by Claude Code, one blocked), one due today, one in 2 days,
/// one in 30 days, a done topic with a past date, epics with dates, an
/// active topic idle for 12 days, an inbox 12 days old, a memory not
/// updated for 100 days; and a calm project, "Field notes".
#[cfg(debug_assertions)]
pub fn due(store: &mut Store, folder: &Path) -> acta_core::Result<()> {
    use acta_core::date::Zone;
    use acta_core::model::Record;
    if !store.projects()?.is_empty() {
        return Ok(());
    }
    seed(store, folder)?;
    let me = Author::Human;
    let today = Zone::system().today();
    let tree = store.tree(store.projects()?[0].id)?;
    let acta = tree.project.id;
    let find = |title: &str| {
        tree.loose_topics
            .iter()
            .chain(tree.epics.iter().flat_map(|(_, t)| t))
            .find(|t| t.title == title)
            .map(|t| t.id)
    };
    let dates = [
        ("Naming", -3),
        ("Sidebar tree", 0),
        ("Command palette", 2),
        ("App shell", -10),
        ("Embed the terminal bound to the project", -3),
        ("Terminal scrollback", -1),
        ("Links in terminal output", 30),
    ];
    for (title, days) in dates {
        if let Some(id) = find(title) {
            // Claude Code dates the embed topic: it stays unread.
            let by = if title.starts_with("Embed") {
                Author::Claude
            } else {
                me
            };
            store.set_due(Owner::Topic(id), Some(today.add_days(days)), by)?;
        }
    }
    for (epic, _) in &tree.epics {
        let days = if epic.title == "Terminal" { 27 } else { -2 };
        store.set_due(Owner::Epic(epic.id), Some(today.add_days(days)), me)?;
    }
    let idle = store.create_topic(
        NewTopic {
            project: acta,
            epic: None,
            title: "Release checklist".into(),
            description: String::new(),
            status: Status::Active,
        },
        me,
    )?;
    store.dev_backdate(Record::Topic(idle), 12)?;
    let inbox = store
        .inbox(acta, acta_core::model::PageReq::first(10))?
        .items;
    for (n, note) in inbox.into_iter().enumerate() {
        store.dev_backdate(Record::Note(note.id), if n == 0 { 12 } else { 3 })?;
    }
    let memory = store.kb_create(
        NewKb {
            owner: Owner::Project(acta),
            kind: KbKind::Memory,
            title: "Old build note".into(),
            summary: "Builds used to need a native Perl".into(),
            body: "Alexandre's machine needs a native Perl for vendored OpenSSL.".into(),
            from_file: false,
        },
        Author::Claude,
    )?;
    store.dev_backdate(Record::Kb(memory), 100)?;
    let calm = store.create_project("Field notes", "", me)?;
    for title in ["Interview Alexandre's team", "Sort the photos"] {
        store.create_topic(
            NewTopic {
                project: calm,
                epic: None,
                title: title.into(),
                description: String::new(),
                status: Status::Planned,
            },
            me,
        )?;
    }
    Ok(())
}

/// [`seed`], then the long tree of docs/design/layout.md 4.2.1 (an empty
/// epic, a project of 140 topics with long titles) for captures of the tree.
pub fn long(store: &mut Store, folder: &Path) -> acta_core::Result<()> {
    if !store.projects()?.is_empty() {
        return Ok(());
    }
    seed(store, folder)?;
    let me = Author::Human;
    let acta = store.projects()?[0].id;
    store.create_epic(acta, "Storage", "", me)?;
    let archive = store.create_project("Archive of Alexandre's experiments", "", me)?;
    let epic = store.create_epic(
        archive,
        "Migrations and long-running background jobs",
        "",
        me,
    )?;
    let statuses = [
        Status::Planned,
        Status::Active,
        Status::Draft,
        Status::Blocked,
        Status::Done,
        Status::Dropped,
    ];
    for i in 0..140 {
        store.create_topic(
            NewTopic {
                project: archive,
                epic: (i % 2 == 0).then_some(epic),
                title: format!("Experiment {i}: measure the reflow of very long titles"),
                description: String::new(),
                status: statuses[i % statuses.len()],
            },
            me,
        )?;
    }
    Ok(())
}

/// [`seed`] with the folders of screens.md 8.11, built under `root` (a
/// scratch directory: it creates git repositories there): the project's
/// checkout `acta` (a clone one commit behind its remote, after a fetch)
/// and `acta-docs` (not found); the epic Terminal's `alacritty-fork` on
/// `acta-patches`; the topic "Embed the terminal" in its own worktree
/// `embed-terminal` on `topic/embed`, three files changed, Commit and
/// push, and a notes folder named "Design notes".
#[cfg(debug_assertions)]
pub fn folders(store: &mut Store, root: &Path) -> acta_core::Result<()> {
    use acta_core::model::CommitMode;
    if !store.projects()?.is_empty() {
        return Ok(());
    }
    let git = |dir: &Path, args: &[&str]| {
        let _ = acta_core::git_cmd::command(dir).args(args).output();
    };
    let identity = |dir: &Path| {
        git(dir, &["config", "user.name", "Alexandre"]);
        git(dir, &["config", "user.email", "alexandre@example.com"]);
        git(dir, &["config", "commit.gpgsign", "false"]);
    };
    let remote = root.join("remote.git");
    let seed_dir = root.join("seed");
    let acta = root.join("acta");
    for dir in [&remote, &seed_dir] {
        std::fs::create_dir_all(dir)?;
    }
    git(&remote, &["init", "--bare", "-q", "-b", "main"]);
    git(&seed_dir, &["init", "-q", "-b", "main"]);
    identity(&seed_dir);
    std::fs::write(seed_dir.join("README.md"), "Acta\n")?;
    git(&seed_dir, &["add", "README.md"]);
    git(&seed_dir, &["commit", "-q", "-m", "First"]);
    git(
        &seed_dir,
        &["remote", "add", "origin", &remote.to_string_lossy()],
    );
    git(&seed_dir, &["push", "-q", "-u", "origin", "main"]);
    git(root, &["clone", "-q", &remote.to_string_lossy(), "acta"]);
    identity(&acta);
    std::fs::write(seed_dir.join("NOTES.md"), "Later\n")?;
    git(&seed_dir, &["add", "NOTES.md"]);
    git(&seed_dir, &["commit", "-q", "-m", "Second"]);
    git(&seed_dir, &["push", "-q"]);
    git(&acta, &["fetch", "-q"]);
    let embed_dir = root.join("embed-terminal");
    git(
        &acta,
        &[
            "worktree",
            "add",
            "-q",
            "-b",
            "topic/embed",
            &embed_dir.to_string_lossy(),
        ],
    );
    for (file, text) in [("a.rs", "a\n"), ("b.rs", "b\n"), ("README.md", "Acta!\n")] {
        std::fs::write(embed_dir.join(file), text)?;
    }
    let fork = root.join("alacritty-fork");
    std::fs::create_dir_all(&fork)?;
    git(&fork, &["init", "-q", "-b", "acta-patches"]);
    identity(&fork);
    git(&fork, &["commit", "-q", "--allow-empty", "-m", "Fork"]);
    let notes = root.join("notes").join("terminal");
    let docs = root.join("acta-docs");
    std::fs::create_dir_all(&notes)?;
    std::fs::create_dir_all(&docs)?;

    seed(store, &acta)?;
    let me = Author::Human;
    let tree = store.tree(store.projects()?[0].id)?;
    let project = Owner::Project(tree.project.id);
    store.add_folder(project, &docs, me)?;
    std::fs::remove_dir(&docs)?;
    let (terminal, topics) = tree
        .epics
        .iter()
        .find(|(e, _)| e.title == "Terminal")
        .expect("the seed's epic");
    store.add_folder(Owner::Epic(terminal.id), &fork, me)?;
    let embed = topics
        .iter()
        .find(|t| t.title.starts_with("Embed"))
        .expect("the seed's topic")
        .id;
    let wt = store.add_folder(Owner::Topic(embed), &embed_dir, me)?;
    let n = store.add_folder(Owner::Topic(embed), &notes, me)?;
    store.set_folder_name(n, "Design notes", me)?;
    store.set_folder_icon(n, "book-open", me)?;
    // The same notes folder on another topic of the epic: "Also attached
    // to topic ..." (components-folders.md 5).
    if let Some(other) = topics.iter().find(|t| t.id != embed) {
        store.add_folder(Owner::Topic(other.id), &notes, me)?;
    }
    // `ACTA_DEV_SEED=folders-missing`: the project's active folder is the
    // one not found, so its terminal asks (Terminal launch).
    if std::env::var("ACTA_DEV_SEED").as_deref() == Ok("folders-missing")
        && let Some(gone) = store
            .folders(project)?
            .into_iter()
            .find(|f| f.path.ends_with("acta-docs"))
    {
        store.set_active_folder(project, Some(gone.id), me)?;
    }
    let _ =
        acta_core::claude_settings::set_commit(store, wt, CommitMode::Push, Some(true), false, me);
    Ok(())
}

/// Questions, Report to, contacts and the profile (screens.md 8.21 to
/// 8.24, 8.28 to 8.30), on the sample data: two Maries at nested levels
/// and one in another project, a contact in the trash still named, an
/// overdue question, a 300-character one, a French "le service RH", a
/// done topic not reported, a note with a person, a 500-character address
/// note.
#[cfg(debug_assertions)]
pub fn questions(store: &mut Store, folder: &Path) -> acta_core::Result<()> {
    use acta_core::date::Zone;
    use acta_core::model::{ContactLevel, Record};
    use acta_core::store::{ContactPatch, NewQuestion};
    if !store.projects()?.is_empty() {
        return Ok(());
    }
    seed(store, folder)?;
    let me = Author::Human;
    let claude = Author::Claude;
    let today = Zone::system().today();
    store.set_profile(Some("Alexandre"), Some("Product designer"))?;
    let tree = store.tree(store.projects()?[0].id)?;
    let acta = tree.project.id;
    let find = |title: &str| {
        tree.loose_topics
            .iter()
            .chain(tree.epics.iter().flat_map(|(_, t)| t))
            .find(|t| t.title == title)
            .map(|t| t.id)
    };
    let terminal = tree
        .epics
        .iter()
        .find(|(e, _)| e.title == "Terminal")
        .map(|(e, _)| e.id);
    let atlas = match store.projects()?.into_iter().find(|p| p.title == "Atlas") {
        Some(p) => p.id,
        None => store.create_project("Atlas", "", me)?,
    };
    let project = ContactLevel::Project(acta);
    let detail = |store: &mut Store, id, job: Option<&str>, company: Option<&str>| {
        store.update_contact(
            id,
            ContactPatch {
                job_title: job.map(|j| Some(j.to_owned())),
                company: company.map(|c| Some(c.to_owned())),
                ..ContactPatch::default()
            },
            me,
        )
    };
    let marie = store.create_contact("Marie", project, claude)?;
    detail(store, marie, Some("Head of legal"), Some("Acme"))?;
    store.update_contact(
        marie,
        ContactPatch {
            address_note: Some(Some(
                "Vouvoiement. Madame Dubois in writing, Marie in person. Short messages, no \
                 attachments; she reads on her phone between meetings, so put the question in \
                 the first line and the context after it. She prefers one message with three \
                 questions to three messages. Never before 9:00 or after 18:00, and not on \
                 Wednesdays, when she is at the other office. If something is urgent, say so in \
                 the subject and call the legal desk. Copy the legal team \
                 on anything about contracts or data leaving the EU."
                    .into(),
            )),
            ..ContactPatch::default()
        },
        me,
    )?;
    let marie_city = store.create_contact("Marie", ContactLevel::All, me)?;
    detail(store, marie_city, Some("Head of legal"), Some("City hall"))?;
    store.create_contact("Marie", ContactLevel::Project(atlas), me)?;
    let legal = store.create_contact("Legal team", project, me)?;
    let marius = store.create_contact("Marius", project, me)?;
    detail(store, marius, Some("Accounting"), None)?;
    let rh = store.create_contact("le service RH", project, me)?;
    let accountant =
        store.create_contact("Alexandre\u{2019}s accountant", ContactLevel::All, me)?;
    store.create_contact("Paul", project, claude)?;
    let (design, sami) = match terminal {
        Some(e) => {
            let design =
                store.create_contact("Design review group", ContactLevel::Epic(acta, e), me)?;
            let sami = store.create_contact("Sami", ContactLevel::Epic(acta, e), me)?;
            detail(store, sami, Some("Windows packaging"), None)?;
            (Some(design), Some(sami))
        }
        None => (None, None),
    };
    let supplier = store.create_contact("Old supplier", project, me)?;
    let embed = find("Embed the terminal bound to the project");
    let ask = |store: &mut Store, owner, text: &str, to, days: Option<i64>, by| {
        store.ask(
            NewQuestion {
                owner,
                text: text.into(),
                asked_to: to,
                expected_on: days.map(|d| today.add_days(d)),
            },
            by,
        )
    };
    if let Some(t) = embed {
        let owner = Owner::Topic(t);
        ask(
            store,
            owner,
            "Can we keep the v1 export format until March, or must both formats ship together?",
            Some(marie),
            Some(-3),
            me,
        )?;
        ask(
            store,
            owner,
            "Which Windows versions must the installer support, given that the terminal relies on \
             ConPTY, that some users are still on older builds of Windows 10 at work, and that \
             packaging would rather test fewer versions well than many badly; can the docs \
             state Windows 10 1809 as the floor for everyone?",
            Some(legal),
            None,
            claude,
        )?;
        let eu = ask(
            store,
            owner,
            "Can the export file leave the EU?",
            Some(legal),
            None,
            me,
        )?;
        store.answer(
            eu,
            Some("Inside the EEA only; ask again for anything else."),
            true,
            me,
        )?;
        let key = ask(
            store,
            owner,
            "Do we need a second signing key?",
            None,
            None,
            claude,
        )?;
        store.drop_question(key, claude)?;
        ask(
            store,
            owner,
            "Is the HR onboarding checklist final?",
            Some(rh),
            Some(2),
            me,
        )?;
        store.set_report_to(Record::Topic(t), Some(marie), me)?;
    }
    if let Some(e) = terminal {
        ask(
            store,
            Owner::Epic(e),
            "Who reviews the terminal colours for contrast?",
            design,
            None,
            me,
        )?;
        ask(
            store,
            Owner::Epic(e),
            "Is ConPTY acceptable as the minimum on Windows?",
            sami,
            Some(-1),
            claude,
        )?;
        store.set_report_to(Record::Epic(e), Some(legal), me)?;
    }
    ask(
        store,
        Owner::Project(acta),
        "Do we keep a free tier on the website?",
        Some(accountant),
        Some(13),
        me,
    )?;
    if let Some(t) = find("Terminal spike") {
        store.set_report_to(Record::Topic(t), Some(marie), me)?;
    }
    if let Some(t) = find("App shell") {
        store.set_report_to(Record::Topic(t), Some(marie_city), me)?;
        store.set_reported(Record::Topic(t), true, me)?;
    }
    if let Some(t) = find("Sidebar tree") {
        store.set_report_to(Record::Topic(t), Some(supplier), me)?;
    }
    store.delete(Record::Contact(supplier), me)?;
    let note = store.add_note(acta, "Ask about the review room for Thursday", me)?;
    store.set_report_to(Record::Note(note), Some(marie), me)?;
    // Filed notes, for the inbox's Filed region.
    for (text, title) in [
        (
            "Check the ConPTY minimum before the release",
            "Embed the terminal bound to the project",
        ),
        (
            "Scrollback should survive a restart, and a long line should wrap \
             to the new width instead of being cut",
            "Terminal scrollback",
        ),
        ("Colour review for the terminal palette", "Command palette"),
    ] {
        if let Some(t) = find(title) {
            let n = store.add_note(acta, text, me)?;
            store.note_to_entry(n, t, Author::Claude)?;
        }
    }
    let n = store.add_note(acta, "Rename the Notes epic?", me)?;
    store.dismiss_notes(&[n], me)?;
    // `ACTA_DEV_SEED=people`: nine more notes, each for someone else, so
    // the inbox's Report to filter has its search (over 8 contacts).
    if std::env::var("ACTA_DEV_SEED").as_deref() == Ok("people") {
        for name in [
            "Alexandre",
            "Bruno",
            "Chloé",
            "Dominique",
            "Élodie",
            "Fatou",
            "Gaspard",
            "Hélène",
            "Inès",
        ] {
            let c = store.create_contact(name, project, me)?;
            let n = store.add_note(acta, &format!("Tell {name} where the export stands"), me)?;
            store.set_report_to(Record::Note(n), Some(c), me)?;
        }
    }
    Ok(())
}

/// A PNG drawn in memory: a whiteboard (light, with coloured marks) or a
/// photo-like gradient, for the attachments captures.
#[cfg(debug_assertions)]
pub fn sample_png(w: u32, h: u32, whiteboard: bool) -> Vec<u8> {
    let img = image::RgbImage::from_fn(w, h, |x, y| {
        if whiteboard {
            let mark = (x / 40 + y / 60) % 7 == 0 && (y % 60) < 8;
            let frame = x < 12 || y < 12 || x > w - 13 || y > h - 13;
            match (frame, mark) {
                (true, _) => image::Rgb([90, 96, 110]),
                (_, true) => image::Rgb([40, 110, 200]),
                _ => image::Rgb([244, 244, 238]),
            }
        } else {
            let r = (x * 255 / w.max(1)) as u8;
            let g = (y * 255 / h.max(1)) as u8;
            image::Rgb([r, g, 160])
        }
    });
    let mut out = Vec::new();
    image::DynamicImage::ImageRgb8(img)
        .write_to(&mut std::io::Cursor::new(&mut out), image::ImageFormat::Png)
        .expect("a PNG encodes in memory");
    out
}

/// Notes, entries and descriptions with files (components-attachments.md
/// 5, screens.md 8.25): images, a PDF, text files (one over 1 MB), a
/// filed note whose files moved, and a removed file in the trash.
#[cfg(debug_assertions)]
pub fn attachments(store: &mut Store, folder: &Path) -> acta_core::Result<()> {
    use acta_core::model::AttachOwner;
    use acta_core::store::AttachSource;
    if !store.projects()?.is_empty() {
        return Ok(());
    }
    let me = Author::Human;
    let acta = store.create_project("Acta", "", me)?;
    store.add_folder(Owner::Project(acta), folder, me)?;
    let add = |store: &mut Store, owner, name: &str, bytes: Vec<u8>| {
        store.attach(owner, name, AttachSource::Bytes(bytes), me, &mut |_, _| {})
    };
    let pdf = b"%PDF-1.4\n% Quote for Alexandre\n".repeat(70_000);
    let notes_md = "# Review notes\n\n- Alexandre: keep the export dialog short\n".repeat(60);
    // An older note filed into a topic: its files moved there.
    let filed = store.add_note(acta, "Export: the dialog should say what files add.", me)?;
    add(
        store,
        AttachOwner::Note(filed),
        "export-dialog.png",
        sample_png(900, 600, true),
    )?;
    add(
        store,
        AttachOwner::Note(filed),
        "export-log.txt",
        "export started\n".repeat(400).into_bytes(),
    )?;
    let topic = store.note_to_topic(
        filed,
        NewTopic {
            project: acta,
            epic: None,
            title: "Export dialog".into(),
            description: "Export: the dialog should say what files add.".into(),
            status: Status::Active,
        },
        me,
    )?;
    let log = "2026-11-21 14:05:09 INFO export started for Alexandre\n".repeat(22_000);
    add(
        store,
        AttachOwner::Topic(topic),
        "server.log",
        log.into_bytes(),
    )?;
    let entry = store.log(
        topic,
        NewEntry {
            kind: EntryKind::Decision,
            text: "Export keeps files by default; the checkbox says what they add.".into(),
            state: None,
            status: None,
        },
        Author::Claude,
    )?;
    add(
        store,
        AttachOwner::Entry(entry.id),
        "mockup-export.png",
        sample_png(1200, 800, true),
    )?;
    add(
        store,
        AttachOwner::Entry(entry.id),
        "decision.md",
        notes_md.clone().into_bytes(),
    )?;
    // A removed file waits in the trash.
    let gone = add(
        store,
        AttachOwner::Topic(topic),
        "old-draft.txt",
        b"draft".to_vec(),
    )?;
    store.delete(acta_core::model::Record::Attachment(gone.id), me)?;
    // The open note of 8.25: two images, a PDF and a text file.
    let note = store.add_note(
        acta,
        "Whiteboard from the review, and the vendor's quote.",
        me,
    )?;
    add(
        store,
        AttachOwner::Note(note),
        "whiteboard.png",
        sample_png(1600, 1200, true),
    )?;
    add(
        store,
        AttachOwner::Note(note),
        "IMG_2041.jpg.png",
        sample_png(1512, 2016, false),
    )?;
    add(
        store,
        AttachOwner::Note(note),
        "Quote-Q4-vendor-final-signed.pdf",
        pdf,
    )?;
    add(
        store,
        AttachOwner::Note(note),
        "notes.md",
        notes_md.into_bytes(),
    )?;
    store.add_note(acta, "Ask Alexandre about the snapshot retention.", me)?;
    Ok(())
}

/// [`seed`] with memory quality to show (components-knowledge.md 5,
/// screens.md 8.31 to 8.33): a duplicate pair whose newer side names a
/// topic, a commit and two files (one changed since, one gone), a conflict
/// pair, a memory not checked for 140 days, one of a done topic, a branch
/// memory, a superseded one and a retired one with its reason. Claude
/// Code's writes carry a session, a focus topic and a branch.
#[cfg(debug_assertions)]
pub fn quality(store: &mut Store, folder: &Path) -> acta_core::Result<()> {
    use acta_core::model::{KbPairKind, Record};
    use acta_core::store::{KbEdit, KbSource, KbUpdate, KbWriteCtx};
    if !store.projects()?.is_empty() {
        return Ok(());
    }
    seed(store, folder)?;
    let (me, claude) = (Author::Human, Author::Claude);
    let tree = store.tree(store.projects()?[0].id)?;
    let acta = tree.project.id;
    let topics: Vec<_> = tree
        .loose_topics
        .iter()
        .chain(tree.epics.iter().flat_map(|(_, t)| t))
        .cloned()
        .collect();
    let find = |title: &str| {
        topics
            .iter()
            .find(|t| t.title.starts_with(title))
            .map(|t| t.id)
    };
    let Some(embed) = find("Embed the terminal") else {
        return Ok(());
    };
    let other_topic = find("Sidebar tree").unwrap_or(embed);
    let folder_id = store.all_folders()?.first().map(|f| f.id);
    let memory = |owner: Owner, title: &str, summary: &str, body: &str| NewKb {
        owner,
        kind: KbKind::Memory,
        title: title.into(),
        summary: summary.into(),
        body: body.into(),
        from_file: false,
    };
    let session = |topic| KbWriteCtx {
        session: Some("seed-session".into()),
        topic: Some(topic),
        branch: Some("feature/terminal".into()),
        ..KbWriteCtx::default()
    };
    // A duplicate pair: the older survives a merge.
    let older = store.kb_create_with(
        memory(
            Owner::Topic(embed),
            "Shell detection",
            "Use COMSPEC on Windows, SHELL elsewhere",
            "COMSPEC names cmd.exe on every Windows install; read it before falling back to powershell.exe.",
        ),
        &session(embed),
        claude,
    )?;
    let mut sources = vec![
        KbSource::Record(Record::Topic(embed)),
        KbSource::Commit("9e92ba4c1d7f".into()),
    ];
    if let Some(f) = folder_id {
        for path in ["src/terminal/shell.rs", "src/terminal/conpty.rs"] {
            sources.push(KbSource::File {
                folder: f,
                path: path.into(),
                blob: None,
            });
        }
    }
    let newer = store.kb_create_with(
        memory(
            Owner::Topic(embed),
            "Shell detection on Windows",
            "Read COMSPEC first on Windows",
            "On Windows, COMSPEC names cmd.exe; read it before falling back to powershell.exe.",
        ),
        &KbWriteCtx {
            links: sources,
            ..session(other_topic)
        },
        claude,
    )?;
    store.kb_update(
        newer,
        KbUpdate {
            expected_rev: None,
            title: None,
            summary: None,
            edit: KbEdit::Body(
                "On Windows, COMSPEC names cmd.exe; read it before falling back to powershell.exe. Alexandre's machine sets it to cmd.exe.".into(),
            ),
        },
        me,
    )?;
    store.kb_record_pair(older, newer, KbPairKind::Duplicate, 0.62, claude)?;
    // One source changed since it was checked (outside git: modified after
    // the verified date); the other was never there.
    let dir = folder.join("src").join("terminal");
    if std::fs::create_dir_all(&dir).is_ok() {
        let _ = std::fs::write(dir.join("shell.rs"), "// Alexandre's shell detection\n");
    }
    // A conflict pair, one side also not checked for 140 days.
    let parallel = store.kb_create_with(
        memory(
            Owner::Project(acta),
            "Tests in parallel",
            "cargo test runs all tests concurrently",
            "cargo test runs every test of the workspace concurrently.",
        ),
        &session(embed),
        claude,
    )?;
    let serial = store.kb_create(
        memory(
            Owner::Topic(embed),
            "Store tests run serially",
            "Never run the store tests in parallel",
            "They share one key store; run them with --test-threads=1.",
        ),
        claude,
    )?;
    store.kb_record_pair(parallel, serial, KbPairKind::Conflict, 0.41, claude)?;
    store.dev_backdate(Record::Kb(parallel), 140)?;
    let old = store.kb_create(
        memory(
            Owner::Project(acta),
            "Credential entry",
            "Credential Manager entry name",
            "The database key is the Credential Manager entry Acta / database-key-v1.",
        ),
        claude,
    )?;
    store.dev_backdate(Record::Kb(old), 140)?;
    // A memory of a done topic.
    if let Some(done) = find("App shell") {
        store.kb_create(
            memory(
                Owner::Topic(done),
                "Window chrome",
                "The titlebar is drawn by Acta on Windows",
                "Acta draws its own titlebar on Windows and Linux.",
            ),
            claude,
        )?;
    }
    // A branch memory.
    store.kb_create_with(
        memory(
            Owner::Topic(embed),
            "Schema at V7",
            "On this branch the schema is V7",
            "The migration to V7 lives on this branch only.",
        ),
        &KbWriteCtx {
            context_folder: folder_id,
            context_branch: Some("feature/kb".into()),
            ..session(embed)
        },
        claude,
    )?;
    // Superseded and retired.
    let path_old = store.kb_create(
        memory(
            Owner::Project(acta),
            "Store path",
            "Data lives under APPDATA",
            "The database lives under the roaming APPDATA folder.",
        ),
        claude,
    )?;
    let path_new = store.kb_create(
        memory(
            Owner::Project(acta),
            "Data directory",
            "Data lives under LOCALAPPDATA, in ActaData",
            "The database lives under LOCALAPPDATA in ActaData, outside the Velopack root.",
        ),
        claude,
    )?;
    store.kb_replace_with(path_new, &[path_old], claude)?;
    let gone = store.kb_create(
        memory(
            Owner::Project(acta),
            "Schema 6 columns",
            "kb_entries has no state column",
            "Schema 6 has no state column on kb_entries.",
        ),
        claude,
    )?;
    store.kb_retire(
        gone,
        None,
        "The store moved to schema 7; this no longer applies.",
        &KbWriteCtx::default(),
        claude,
    )?;
    Ok(())
}

/// The Markdown corpus of the renderer's conformance suite
/// (components-editor.md 5): a topic whose description is Claude Code
/// output (a short surface) and a document holding the whole corpus.
#[cfg(debug_assertions)]
pub fn markdown(store: &mut Store, folder: &Path) -> acta_core::Result<()> {
    if !store.projects()?.is_empty() {
        return Ok(());
    }
    const CORPUS: [&str; 6] = [
        include_str!("markdown_view/testdata/corpus/spec-table-br.md"),
        include_str!("markdown_view/testdata/corpus/nested-lists.md"),
        include_str!("markdown_view/testdata/corpus/alerts-quotes.md"),
        include_str!("markdown_view/testdata/corpus/code-long.md"),
        include_str!("markdown_view/testdata/corpus/html-links-images.md"),
        include_str!("markdown_view/testdata/corpus/front-matter-footnotes.md"),
    ];
    let me = Author::Human;
    let acta = store.create_project("Acta", "", me)?;
    store.add_folder(Owner::Project(acta), folder, me)?;
    store.create_topic(
        NewTopic {
            project: acta,
            epic: None,
            title: "Markdown corpus".into(),
            description: format!("{}\n{}", CORPUS[0], CORPUS[4]),
            status: Status::Active,
        },
        me,
    )?;
    store.kb_create(
        NewKb {
            owner: Owner::Project(acta),
            kind: KbKind::Document,
            title: "Markdown corpus".into(),
            summary: "Every case of the renderer's corpus".into(),
            body: CORPUS[1..3].join("\n"),
            from_file: false,
        },
        Author::Claude,
    )?;
    store.kb_create(
        NewKb {
            owner: Owner::Project(acta),
            kind: KbKind::Document,
            title: "Code blocks".into(),
            summary: "Highlighting, diff, long lines".into(),
            body: CORPUS[3].into(),
            from_file: false,
        },
        Author::Claude,
    )?;
    store.kb_create(
        NewKb {
            owner: Owner::Project(acta),
            kind: KbKind::Document,
            title: "Encrypted storage".into(),
            summary: "Front matter and footnotes".into(),
            body: CORPUS[5].into(),
            from_file: false,
        },
        Author::Claude,
    )?;
    Ok(())
}

/// A Teams-shaped transcript, for the "Add a transcript" dialog's capture
/// and the seed below.
#[cfg(debug_assertions)]
pub const SAMPLE_TRANSCRIPT: &str = "WEBVTT

00:00:03.120 --> 00:00:05.480
<v Alexandre Martin>Good morning. Shall we start with the terminal?</v>

00:00:06.000 --> 00:00:11.200
<v Alexandre Martin>Resize still drops the last row under twelve rows.</v>

00:00:12.000 --> 00:00:19.900
<v Marie Dubois>Then we ship with the panel at fourteen rows by default and fix the cut after the release.</v>

00:00:20.400 --> 00:00:24.000
<v Alexandre Lefevre>Agreed. I will check the ConPTY minimum on the old laptop.</v>

00:00:25.000 --> 00:00:31.000
<v Alexandre Martin>Decision then: one session per project, and Restart here is the only way to restart it.</v>

00:00:31.500 --> 00:00:36.000
<v Marie Dubois>Can legal see the scrollback export before Friday?</v>

00:00:36.500 --> 00:00:40.000
<v Alexandre Martin>Yes, I will send it on Thursday.</v>

00:00:41.000 --> 00:00:44.000
<v Alexandre Lefevre>Then that is all for today.</v>

00:00:45.000 --> 00:00:47.000
<v Alexandre Martin>Thanks everyone.</v>
";

/// `ACTA_DEV_SEED=transcripts`: the sample project with meeting
/// transcripts (ADR 0016): two on the "Embed the terminal" topic (one
/// processed by Claude Code with what came out of it), one on the
/// Terminal epic, and contacts named after their speakers.
#[cfg(debug_assertions)]
pub fn transcripts(store: &mut Store, folder: &Path) -> acta_core::Result<()> {
    use acta_core::model::{ContactLevel, Record};
    use acta_core::store::NewTranscript;
    if !store.projects()?.is_empty() {
        return Ok(());
    }
    seed(store, folder)?;
    let me = Author::Human;
    let claude = Author::Claude;
    let tree = store.tree(store.projects()?[0].id)?;
    let acta = tree.project.id;
    let (terminal, topics) = tree
        .epics
        .iter()
        .find(|(e, _)| e.title == "Terminal")
        .map(|(e, t)| (e.id, t.clone()))
        .ok_or_else(|| acta_core::Error::NotFound("Terminal".into()))?;
    let embed = topics
        .iter()
        .find(|t| t.title.starts_with("Embed"))
        .map(|t| t.id)
        .ok_or_else(|| acta_core::Error::NotFound("Embed".into()))?;
    let scrollback = topics
        .iter()
        .find(|t| t.title == "Terminal scrollback")
        .map(|t| t.id)
        .unwrap_or(embed);
    let level = ContactLevel::Project(acta);
    let martin = store.create_contact("Alexandre Martin", level, me)?;
    let lefevre = store.create_contact("Alexandre Lefevre", level, me)?;
    let parsed = acta_core::transcript::parse_file("Weekly sync.vtt", SAMPLE_TRANSCRIPT.as_bytes())
        .map_err(|e| acta_core::Error::Invalid(e.to_string()))?;
    let today = acta_core::date::Zone::system().today();
    let weekly = store.add_transcript(
        NewTranscript {
            owner: Owner::Topic(embed),
            title: "Weekly sync".into(),
            met_on: Some(today.add_days(-2)),
            participants: vec![martin, lefevre],
            source: "Weekly sync.vtt".into(),
            text: parsed.text.clone(),
        },
        me,
    )?;
    let decision = store.log(
        embed,
        NewEntry {
            kind: EntryKind::Decision,
            text: "Ship with the panel at fourteen rows by default; fix the cut after the release (from R-1).".into(),
            state: None,
            status: None,
        },
        claude,
    )?;
    store.mark_transcript_processed(
        weekly,
        &[Record::Entry(decision.id), Record::Topic(scrollback)],
        claude,
    )?;
    let pasted = acta_core::transcript::parse_pasted(
        "Alexandre Martin: The scrollback export is ready.\nMarie Dubois: Thanks, legal will read it on Friday.\nAlexandre Martin: Then we close the topic next week.",
    )
    .map_err(|e| acta_core::Error::Invalid(e.to_string()))?;
    store.add_transcript(
        NewTranscript {
            owner: Owner::Topic(embed),
            title: "Call with legal".into(),
            met_on: Some(today),
            participants: vec![martin],
            source: String::new(),
            text: pasted.text,
        },
        me,
    )?;
    store.add_transcript(
        NewTranscript {
            owner: Owner::Epic(terminal),
            title: "Terminal planning".into(),
            met_on: Some(today.add_days(-7)),
            participants: vec![lefevre],
            source: "Terminal planning.vtt".into(),
            text: parsed.text,
        },
        me,
    )?;
    Ok(())
}

/// `ACTA_DEV_SEED=vault`: the sample project and a vault (ADR 0018) with
/// one entry of each kind, every value obviously fake. On Windows the
/// vault opens with the debug Windows Hello (`ACTA_DEV_HELLO=ok`); with
/// `ACTA_DEV_VAULT_PLATFORM=other` its master password is
/// `alexandre-dev-password`.
#[cfg(debug_assertions)]
pub fn vault(store: &mut Store, folder: &Path) -> acta_core::Result<()> {
    use acta_core::model::ContactLevel;
    use acta_core::vault::{
        HelloSignature, MasterPassword, RecoveryKey, SecretField, SecretValue, UnlockedVault,
        VaultEntryPatch, VaultKind,
        file::{CertInfo, FileType, VaultFile},
        hello_challenge, new_vault_uuid,
    };
    if !store.projects()?.is_empty() {
        return Ok(());
    }
    seed(store, folder)?;
    let me = Author::Human;
    let acta = store.projects()?[0].id;
    let key = if crate::vault_dialog::windows() {
        let uuid = new_vault_uuid();
        let signature: HelloSignature = crate::vault_hello::dev_sign(&hello_challenge(&uuid));
        UnlockedVault::create_with_recovery(
            store,
            &uuid,
            &RecoveryKey::generate()?,
            Some(&signature),
        )?
    } else {
        UnlockedVault::create(store, &MasterPassword::new("alexandre-dev-password".into()))?
    };
    let secret = |s: &str| SecretValue::new(s.to_owned());
    let project = ContactLevel::Project(acta);

    let github = store.create_vault_entry("GitHub", VaultKind::Login, ContactLevel::All, me)?;
    store.update_vault_entry(
        github,
        VaultEntryPatch {
            username: Some(Some("alexandre".into())),
            sites: Some(vec!["https://github.com".into()]),
            ..Default::default()
        },
        me,
    )?;
    key.set_secret(
        store,
        github,
        &SecretField::Password,
        Some(&secret("fake-Pa55word-for-Alexandre")),
        me,
    )?;
    key.set_secret(
        store,
        github,
        &SecretField::Totp,
        Some(&secret("JBSWY3DPEHPK3PXP")),
        me,
    )?;
    store.record_vault_use(github, me)?;
    // Shared with Claude Code, with a few of its requests.
    store.set_vault_access(
        github,
        &acta_core::vault::VaultAccess {
            on: true,
            sign_in: true,
            ..Default::default()
        },
    )?;
    let page = crate::workspace::load_trees(store)?
        .into_iter()
        .flat_map(|t| t.epics.into_iter().flat_map(|(_, topics)| topics))
        .next()
        .map(|t| store.topic(t.id).map(|t| t.stamp.uuid))
        .transpose()?;
    {
        use acta_core::vault::{NewVaultActivity, VaultAction, VaultOutcome as O};
        let asked = [
            (180, O::WrongSite),
            (120, O::Denied),
            (60, O::TimedOut),
            (30, O::AllowedSession),
            (30, O::AllowedEarlier),
            (2, O::Allowed),
        ];
        for (minutes, outcome) in asked {
            store.add_vault_activity(
                github,
                &NewVaultActivity {
                    at: acta_core::time::now_ms() - minutes * 60_000,
                    actor: Author::Claude,
                    action: VaultAction::SignIn,
                    outcome: Some(outcome),
                    session: Some("dev".into()),
                    page: page.clone(),
                    instance: Some(1),
                    target: Some("github.com".into()),
                },
            )?;
        }
    }

    let staging = store.create_vault_entry("Staging server", VaultKind::Server, project, me)?;
    store.update_vault_entry(
        staging,
        VaultEntryPatch {
            username: Some(Some("deploy".into())),
            ..Default::default()
        },
        me,
    )?;
    store.add_vault_field(staging, acta_core::vault::PROP_PROTOCOL, "ssh", me)?;
    store.add_vault_field(
        staging,
        acta_core::vault::PROP_HOST,
        "staging.example.test",
        me,
    )?;
    key.set_secret(
        store,
        staging,
        &SecretField::Password,
        Some(&secret("fake-staging-password")),
        me,
    )?;

    let db = store.create_vault_entry("Acta database", VaultKind::Database, project, me)?;
    store.update_vault_entry(
        db,
        VaultEntryPatch {
            username: Some(Some("acta_app".into())),
            ..Default::default()
        },
        me,
    )?;
    store.add_vault_field(db, acta_core::vault::PROP_ENGINE, "postgresql", me)?;
    store.add_vault_field(db, acta_core::vault::PROP_HOST, "db.example.test", me)?;
    store.add_vault_field(db, acta_core::vault::PROP_PORT, "5432", me)?;
    store.add_vault_field(db, acta_core::vault::PROP_DATABASE, "acta", me)?;
    key.set_secret(
        store,
        db,
        &SecretField::Password,
        Some(&secret("fake-db-password")),
        me,
    )?;

    let api = store.create_vault_entry("Mail service API key", VaultKind::ApiToken, project, me)?;
    key.set_secret(
        store,
        api,
        &SecretField::Password,
        Some(&secret("sk-fake-0000-0000-0000-alexandre")),
        me,
    )?;

    let env = store.create_vault_entry("Acta .env", VaultKind::EnvVars, project, me)?;
    for (name, value) in [
        (
            "DATABASE_URL",
            "postgres://acta_app:fake@db.example.test/acta",
        ),
        ("MAIL_API_KEY", "sk-fake-0000-0000-0000-alexandre"),
        ("SENTRY_DSN", "https://fake@example.test/1"),
    ] {
        key.add_secret_field(store, env, name, &secret(value), me)?;
    }

    let cert = store.create_vault_entry("Client VPN", VaultKind::Certificate, project, me)?;
    let day = acta_core::time::MS_PER_DAY;
    let now = acta_core::time::now_ms();
    key.set_file(
        store,
        cert,
        &VaultFile {
            name: "client-acme.p12".into(),
            kind: FileType::Pkcs12,
            size: 4300,
            cert: Some(CertInfo {
                subject: "CN=vpn.client-acme.test, O=Client Acme SA, C=FR".into(),
                issuer: "CN=Acme Internal CA, O=Client Acme SA, C=FR".into(),
                serial: "0a:1b:2c:3d:4e:5f".into(),
                fingerprint: ["7f", "3a", "c0", "91"].repeat(8).join(":"),
                valid_from: now - 353 * day,
                valid_until: now + 12 * day,
            }),
            chain: None,
            sealed: Some(vec![0xff; 4300].into()),
            private_key: None,
            password: Some(secret("fake-bundle-password")),
        },
        me,
    )?;
    store.create_vault_entry("Signing certificate", VaultKind::Certificate, project, me)?;
    let note = store.create_vault_entry(
        "Wi-Fi at the office",
        VaultKind::SecretNote,
        ContactLevel::All,
        me,
    )?;
    key.set_secret(
        store,
        note,
        &SecretField::Note,
        Some(&secret(
            "Network: Alexandre-Office\nPassword: fake-wifi-password",
        )),
        me,
    )?;
    Ok(())
}

/// `ACTA_DEV_SEED=trash`: the sample project with a trash that shows each
/// kind of row: a topic whose epic is in the trash too, a project with its
/// content, a merged contact and one still named.
#[cfg(debug_assertions)]
pub fn trash(store: &mut Store, folder: &Path) -> acta_core::Result<()> {
    use acta_core::model::{ContactLevel, Record};
    if !store.projects()?.is_empty() {
        return Ok(());
    }
    seed(store, folder)?;
    let me = Author::Human;
    let acta = store.projects()?[0].id;
    let topic = |store: &mut Store, project, epic, title: &str| {
        store.create_topic(
            NewTopic {
                project,
                epic,
                title: title.into(),
                description: String::new(),
                status: Status::Active,
            },
            me,
        )
    };
    let kitchen = store.create_epic(acta, "Kitchen", "", me)?;
    let tiles = topic(store, acta, Some(kitchen), "Choose the tiles")?;
    let paint = topic(store, acta, Some(kitchen), "Paint the ceiling")?;
    topic(store, acta, Some(kitchen), "Order the oven")?;
    store.delete(Record::Topic(tiles), me)?;
    store.delete(Record::Topic(paint), Author::Claude)?;
    store.delete(Record::Epic(kitchen), me)?;
    let house = store.create_project("House", "", me)?;
    topic(store, house, None, "Insulate the roof")?;
    store.add_note(house, "Ask Alexandre about the roof.", me)?;
    store.delete(Record::Project(house), me)?;
    let level = ContactLevel::Project(acta);
    let short = store.create_contact("Alex Martin", level, me)?;
    let full = store.create_contact("Alexandre Martin", level, me)?;
    store.merge_contacts(short, full, me)?;
    let note = store.add_note(acta, "Call the plumber back.", me)?;
    store.delete(Record::Note(note), me)
}
