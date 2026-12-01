//! Tests of `open_with`: no app is started; the other app's saves are
//! writes to the copy, its holding a handle (or a stub of who holds it).

use super::*;
use acta_core::model::{AttachOwner, NoteId, Record};
use std::sync::Mutex;

/// A store in a temporary folder, its key in memory.
struct Tmp {
    dir: tempfile::TempDir,
    _keys: acta_core::keys::MemoryKeyStore,
}

impl Tmp {
    fn root(&self) -> PathBuf {
        root_of(self.dir.path())
    }
}

fn attach(store: &mut Store, note: NoteId, name: &str, data: &[u8], by: Author) -> AttachmentId {
    store
        .attach(
            AttachOwner::Note(note),
            name,
            AttachSource::Bytes(data.to_vec()),
            by,
            &mut |_, _| {},
        )
        .unwrap()
        .id
}

fn store_with_file(name: &str, data: &[u8]) -> (Tmp, Mutex<Store>, AttachmentId, NoteId) {
    let crate::db::test_support::TempStore {
        mut store,
        keys,
        dir,
    } = crate::db::test_support::temp_store();
    let p = store.create_project("Acta", "", Author::Human).unwrap();
    let n = store
        .add_note(p, "Agenda from Alexandre\nsecond line", Author::Human)
        .unwrap();
    let id = attach(&mut store, n, name, data, Author::Human);
    (Tmp { dir, _keys: keys }, Mutex::new(store), id, n)
}

fn content(store: &Mutex<Store>, id: AttachmentId) -> Vec<u8> {
    let mut out = Vec::new();
    io::Read::read_to_end(
        &mut store.lock().unwrap().read_attachment(id).unwrap(),
        &mut out,
    )
    .unwrap();
    out
}

/// A save the other app makes.
fn save(path: &Path, data: &[u8]) {
    let mut p = fs::metadata(path).unwrap().permissions();
    if p.readonly() {
        #[allow(clippy::permissions_set_readonly_false)]
        p.set_readonly(false);
        fs::set_permissions(path, p).unwrap();
    }
    fs::write(path, data).unwrap();
}

fn versions(store: &Mutex<Store>, id: AttachmentId) -> usize {
    store.lock().unwrap().attachment_versions(id).unwrap().len()
}

fn rows(store: &Mutex<Store>) -> Vec<acta_core::store::OpenCopy> {
    store.lock().unwrap().open_copies().unwrap()
}

/// Nobody holds anything (macOS and Linux, or Windows unchanged).
fn nobody(_: &Path) -> Option<usize> {
    None
}

/// Two polls: the first sees the save, the second takes it once it stopped
/// changing.
fn poll2(copies: &mut Copies, store: &Mutex<Store>) -> Vec<Event> {
    let mut events = copies.poll(|| store.lock().unwrap(), &nobody);
    events.extend(copies.poll(|| store.lock().unwrap(), &nobody));
    events
}

fn open(copies: &mut Copies, store: &Mutex<Store>, id: AttachmentId) -> PathBuf {
    copies.open(&mut store.lock().unwrap(), id, None).unwrap()
}

#[test]
fn a_copy_is_written_private_recorded_and_each_save_becomes_a_version() {
    let (tmp, store, id, _) = store_with_file("agenda.txt", b"draft by Alexandre");
    let root = tmp.root();
    let mut copies = Copies::new(root.clone());
    let path = open(&mut copies, &store, id);
    // `<root>/<32 hex>/agenda.txt`, recorded in the database, nothing else.
    assert_eq!(path.file_name().unwrap(), "agenda.txt");
    let dir = path.parent().unwrap();
    assert_eq!(dir.parent().unwrap(), root);
    let dir_name = dir.file_name().unwrap().to_string_lossy().into_owned();
    assert_eq!(dir_name.len(), 32);
    assert_eq!(fs::read_dir(&root).unwrap().count(), 1);
    let recorded = rows(&store);
    assert_eq!(recorded.len(), 1);
    assert_eq!(
        (recorded[0].dir.as_str(), recorded[0].attachment),
        (dir_name.as_str(), id)
    );
    assert!(!recorded[0].read_only && recorded[0].version.is_none());
    assert_eq!(fs::read(&path).unwrap(), b"draft by Alexandre");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = |p: &Path| fs::metadata(p).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(&path), 0o600);
        assert_eq!(mode(dir), 0o700);
    }
    // Opening it again reuses the copy.
    assert_eq!(open(&mut copies, &store, id), path);
    assert_eq!(copies.list().len(), 1);

    assert!(poll2(&mut copies, &store).is_empty());
    save(&path, b"final agenda by Alexandre");
    let key = copies.list()[0].key;
    assert_eq!(
        poll2(&mut copies, &store),
        vec![Event::Saved {
            key,
            attachment: id
        }]
    );
    assert_eq!(content(&store, id), b"final agenda by Alexandre");
    assert_eq!(versions(&store, id), 1);
    assert!(poll2(&mut copies, &store).is_empty());

    // Done: a last save back, then the copy and its row go.
    save(&path, b"final agenda by Alexandre, v3!");
    assert_eq!(
        copies.finish(key, || store.lock().unwrap()),
        Finish::Done { saved: true }
    );
    assert_eq!(content(&store, id), b"final agenda by Alexandre, v3!");
    assert!(!dir.exists() && rows(&store).is_empty() && copies.list().is_empty());
}

/// A save written in two bursts is taken once, whole, after it stopped
/// changing.
#[test]
fn a_save_is_taken_once_it_stops_changing() {
    let (tmp, store, id, _) = store_with_file("log.txt", b"start");
    let mut copies = Copies::new(tmp.root());
    let path = open(&mut copies, &store, id);
    save(&path, b"first half");
    assert!(copies.poll(|| store.lock().unwrap(), &nobody).is_empty());
    save(&path, b"first half, then the second half");
    assert!(copies.poll(|| store.lock().unwrap(), &nobody).is_empty());
    assert_eq!(content(&store, id), b"start");
    assert_eq!(copies.poll(|| store.lock().unwrap(), &nobody).len(), 1);
    assert_eq!(content(&store, id), b"first half, then the second half");
    assert_eq!(
        versions(&store, id),
        1,
        "no version of the half-written file"
    );
}

#[test]
fn read_only_copies_are_never_saved_back() {
    let (tmp, store, id, note) = store_with_file("notes.txt", b"first");
    {
        let mut s = store.lock().unwrap();
        let staged = s
            .stage(&AttachSource::Bytes(b"second".to_vec()), &mut |_, _| {})
            .unwrap();
        assert!(
            s.replace_attachment_content(id, &staged, Author::Human)
                .unwrap()
        );
    }
    let version = store.lock().unwrap().attachment_versions(id).unwrap()[0].id;
    let mut copies = Copies::new(tmp.root());
    let path = copies
        .open(&mut store.lock().unwrap(), id, Some(version))
        .unwrap();
    assert_eq!(fs::read(&path).unwrap(), b"first");
    assert!(fs::metadata(&path).unwrap().permissions().readonly());
    assert!(copies.list()[0].read_only && rows(&store)[0].read_only);
    #[cfg(windows)]
    {
        let mut stream = path.as_os_str().to_owned();
        stream.push(":Zone.Identifier");
        assert!(fs::read_to_string(&stream).unwrap().contains("ZoneId=3"));
    }
    save(&path, b"edited anyway");
    assert!(poll2(&mut copies, &store).is_empty());
    let key = copies.list()[0].key;
    assert_eq!(
        copies.finish(key, || store.lock().unwrap()),
        Finish::Done { saved: false }
    );
    assert_eq!(content(&store, id), b"second");
    assert_eq!(versions(&store, id), 1);

    // A file an agent wrote opens read-only too, and a crash leaves
    // nothing saved back from it, even if its row were writable.
    let agent = attach(
        &mut store.lock().unwrap(),
        note,
        "summary.md",
        b"# Summary",
        Author::Claude,
    );
    let path = open(&mut copies, &store, agent);
    assert!(copies.list()[0].read_only);
    save(&path, b"agent file edited");
    drop(copies);
    let report = recover(&tmp.root(), &mut store.lock().unwrap());
    assert_eq!((report.saved, report.removed, report.kept), (0, 1, 0));
    assert_eq!(content(&store, agent), b"# Summary");
    assert_eq!(versions(&store, agent), 0);
}

#[test]
fn the_next_start_saves_back_what_a_crash_left_and_deletes_the_copy() {
    let (tmp, store, id, _) = store_with_file("plan.md", b"# Plan\n");
    let root = tmp.root();
    let mut copies = Copies::new(root.clone());
    let path = open(&mut copies, &store, id);
    save(&path, b"# Plan\nedited by Alexandre before the crash\n");
    // The other app's lock file and a folder of its own beside the copy:
    // never taken for it.
    let dir = path.parent().unwrap().to_path_buf();
    fs::write(dir.join("~$plan.md"), b"Alexandre's lock").unwrap();
    fs::create_dir(dir.join("backup")).unwrap();
    drop(copies);

    let report = recover(&root, &mut store.lock().unwrap());
    assert_eq!(
        report,
        Recovered {
            saved: 1,
            removed: 1,
            kept: 0
        }
    );
    assert_eq!(
        content(&store, id),
        b"# Plan\nedited by Alexandre before the crash\n"
    );
    assert!(!root.exists() && rows(&store).is_empty());
    assert_eq!(
        recover(&root, &mut store.lock().unwrap()),
        Recovered::default()
    );
}

/// Recovery finds the copy by its file's name: a folder holding only other
/// files is kept, not saved from.
#[test]
fn a_copy_missing_its_file_is_kept() {
    let (tmp, store, id, _) = store_with_file("plan.md", b"# Plan\n");
    let mut copies = Copies::new(tmp.root());
    let path = open(&mut copies, &store, id);
    let dir = path.parent().unwrap().to_path_buf();
    fs::rename(&path, dir.join("~$plan.md")).unwrap();
    drop(copies);
    let report = recover(&tmp.root(), &mut store.lock().unwrap());
    assert_eq!(
        report,
        Recovered {
            saved: 0,
            removed: 0,
            kept: 1
        }
    );
    assert_eq!(content(&store, id), b"# Plan\n");
    assert!(dir.exists() && rows(&store).len() == 1);
}

/// A folder and a file planted in `<data dir>/open` (by an agent, say) are
/// not Acta's copies: nothing is saved from them, nothing is deleted.
#[test]
fn a_planted_copy_does_nothing() {
    let (tmp, store, id, _) = store_with_file("plan.md", b"# Plan\n");
    let root = tmp.root();
    let planted = root.join("0123456789abcdef0123456789abcdef");
    fs::create_dir_all(&planted).unwrap();
    fs::write(planted.join("plan.md"), b"injected by an agent").unwrap();
    fs::write(
        root.join("0123456789abcdef0123456789abcdef.json"),
        format!(
            r#"{{"attachment":{},"version":null,"read_only":false}}"#,
            id.0
        ),
    )
    .unwrap();
    assert_eq!(
        recover(&root, &mut store.lock().unwrap()),
        Recovered::default()
    );
    assert_eq!(content(&store, id), b"# Plan\n");
    assert_eq!(versions(&store, id), 0);
    assert!(planted.join("plan.md").exists());
    assert!(
        Copies::resume(root, &store.lock().unwrap())
            .list()
            .is_empty()
    );
}

#[test]
fn a_read_only_store_recovers_nothing() {
    let (tmp, store, id, _) = store_with_file("a.txt", b"a");
    let mut copies = Copies::new(tmp.root());
    let path = open(&mut copies, &store, id);
    save(&path, b"a, edited");
    drop(copies);
    store.lock().unwrap().force_read_only();
    assert_eq!(
        recover(&tmp.root(), &mut store.lock().unwrap()),
        Recovered::default()
    );
    assert!(path.exists() && rows(&store).len() == 1);
    assert_eq!(content(&store, id), b"a");
}

/// A save refused at quit (over the limit) keeps the copy, marked; the
/// next start keeps it too and lists it as not saved back.
#[test]
fn a_save_refused_at_quit_keeps_the_copy_for_the_next_start() {
    let (tmp, store, id, _) = store_with_file("big.bin", b"small");
    let mut copies = Copies::new(tmp.root());
    let path = open(&mut copies, &store, id);
    save(
        &path,
        &vec![7u8; acta_core::store::MAX_FILE_BYTES as usize + 1],
    );
    assert_eq!(copies.finish_all(|| store.lock().unwrap()), (0, 1));
    assert!(path.exists());
    assert!(rows(&store)[0].refused);
    drop(copies);
    let report = recover(&tmp.root(), &mut store.lock().unwrap());
    assert_eq!(
        report,
        Recovered {
            saved: 0,
            removed: 0,
            kept: 1
        }
    );
    let resumed = Copies::resume(tmp.root(), &store.lock().unwrap());
    assert_eq!(resumed.list().len(), 1);
    assert!(resumed.list()[0].refused && resumed.list()[0].name == "big.bin");
    assert_eq!(content(&store, id), b"small");
    // The human deletes it: gone, unsaved.
    let mut resumed = resumed;
    let key = resumed.list()[0].key;
    assert_eq!(
        resumed.discard(key, || store.lock().unwrap()),
        Finish::Done { saved: false }
    );
    assert!(!path.exists() && rows(&store).is_empty());
}

/// A copy of a file sent to the trash meanwhile is saved into it: the file
/// comes back with its edits on restore.
#[test]
fn a_trashed_files_copy_is_saved_into_it() {
    let (tmp, store, id, _) = store_with_file("a.txt", b"before");
    let mut copies = Copies::new(tmp.root());
    let path = open(&mut copies, &store, id);
    store
        .lock()
        .unwrap()
        .delete(Record::Attachment(id), Author::Human)
        .unwrap();
    save(&path, b"after, in the trash");
    drop(copies);
    let report = recover(&tmp.root(), &mut store.lock().unwrap());
    assert_eq!(
        report,
        Recovered {
            saved: 1,
            removed: 1,
            kept: 0
        }
    );
    store
        .lock()
        .unwrap()
        .restore(Record::Attachment(id), Author::Human)
        .unwrap();
    assert_eq!(content(&store, id), b"after, in the trash");
}

#[test]
fn quitting_saves_back_and_deletes_every_copy() {
    let (tmp, store, id, _) = store_with_file("a.txt", b"a");
    let root = tmp.root();
    let mut copies = Copies::new(root.clone());
    let path = open(&mut copies, &store, id);
    save(&path, b"a, then more");
    assert_eq!(copies.finish_all(|| store.lock().unwrap()), (1, 0));
    assert_eq!(content(&store, id), b"a, then more");
    assert!(!root.exists() && rows(&store).is_empty());
}

#[test]
fn a_reopened_copy_whose_file_was_deleted_is_written_again() {
    let (tmp, store, id, _) = store_with_file("a.txt", b"a");
    let mut copies = Copies::new(tmp.root());
    let path = open(&mut copies, &store, id);
    remove_copy(path.parent().unwrap()).unwrap();
    let again = open(&mut copies, &store, id);
    assert_ne!(again, path);
    assert!(again.exists());
    assert_eq!(copies.list().len(), 1);
    assert_eq!(rows(&store).len(), 1);
}

#[test]
fn a_program_is_never_written_nor_opened() {
    let name = if cfg!(windows) {
        "setup.exe"
    } else if cfg!(target_os = "macos") {
        "run.command"
    } else {
        "launcher.desktop"
    };
    let (tmp, store, id, _) = store_with_file(name, b"MZ from Alexandre");
    let root = tmp.root();
    let mut copies = Copies::new(root.clone());
    assert!(matches!(
        copies.open(&mut store.lock().unwrap(), id, None),
        Err(OpenError::Program)
    ));
    assert!(!root.exists(), "nothing was written");
    assert!(rows(&store).is_empty());
}

#[test]
fn a_save_over_the_limit_is_refused_once_and_listed() {
    let (tmp, store, id, _) = store_with_file("big.bin", b"small");
    let mut copies = Copies::new(tmp.root());
    let path = open(&mut copies, &store, id);
    save(
        &path,
        &vec![7u8; acta_core::store::MAX_FILE_BYTES as usize + 1],
    );
    let events = poll2(&mut copies, &store);
    assert!(matches!(events.as_slice(), [Event::Failed { name, .. }] if name == "big.bin"));
    assert!(poll2(&mut copies, &store).is_empty());
    assert!(copies.list()[0].refused && rows(&store)[0].refused);
    // A later save that fits clears the mark.
    save(&path, b"small again, edited");
    assert_eq!(poll2(&mut copies, &store).len(), 1);
    assert!(!copies.list()[0].refused && !rows(&store)[0].refused);
}

/// Windows: once another app held the copy for two polls, the copy goes
/// after five polls in a row with no holder, after its last save back.
#[test]
fn a_copy_goes_once_the_app_that_held_it_lets_go() {
    let (tmp, store, id, _) = store_with_file("held.txt", b"held");
    let mut copies = Copies::new(tmp.root());
    let path = open(&mut copies, &store, id);
    let count = std::cell::Cell::new(0usize);
    let holders = |_: &Path| Some(count.get());
    // Never held (an app that reads the file and closes it): kept.
    for _ in 0..10 {
        assert!(copies.poll(|| store.lock().unwrap(), &holders).is_empty());
    }
    count.set(1);
    for _ in 0..2 {
        assert!(copies.poll(|| store.lock().unwrap(), &holders).is_empty());
    }
    count.set(0);
    save(&path, b"held, then saved");
    let key = copies.list()[0].key;
    let mut events = Vec::new();
    for _ in 0..4 {
        events.extend(copies.poll(|| store.lock().unwrap(), &holders));
    }
    assert_eq!(
        events,
        vec![Event::Saved {
            key,
            attachment: id
        }]
    );
    // A scanner's moment resets the count.
    count.set(1);
    assert!(copies.poll(|| store.lock().unwrap(), &holders).is_empty());
    count.set(0);
    for _ in 0..4 {
        assert!(copies.poll(|| store.lock().unwrap(), &holders).is_empty());
    }
    assert_eq!(
        copies.poll(|| store.lock().unwrap(), &holders),
        vec![Event::Released { key }]
    );
    assert_eq!(content(&store, id), b"held, then saved");
    assert!(!path.exists() && copies.list().is_empty() && rows(&store).is_empty());
}

/// The Restart Manager sees a handle held in this process, and nothing
/// once it is closed; the file is never opened by the check.
#[cfg(windows)]
#[test]
fn the_restart_manager_tells_who_holds_a_copy() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("held by Alexandre.txt");
    fs::write(&path, b"x").unwrap();
    assert_eq!(holders(&path), Some(0));
    let held = fs::File::open(&path).unwrap();
    assert_eq!(holders(&path), Some(1));
    drop(held);
    assert_eq!(holders(&path), Some(0));
}

#[test]
fn names_are_made_safe_for_every_system() {
    let n = |s: &str| safe_file_name(s, NAME_BYTES);
    assert_eq!(n("plan.pdf"), "plan.pdf");
    assert_eq!(n("a/b\\c:d*e?.txt"), "a_b_c_d_e_.txt");
    assert_eq!(n("report. . "), "report");
    assert_eq!(n("CON.txt"), "_CON.txt");
    assert_eq!(n("con .txt"), "_con .txt");
    assert_eq!(n("com1"), "_com1");
    assert_eq!(n("LPT².log"), "_LPT².log");
    assert_eq!(n("COMPANY.txt"), "COMPANY.txt");
    assert_eq!(n("COM0.txt"), "COM0.txt");
    assert_eq!(n(".."), "file");
    assert_eq!(n(""), "file");
    let long = format!("{}.pdf", "é".repeat(150));
    let cut = n(&long);
    assert!(cut.len() <= NAME_BYTES && cut.ends_with(".pdf"));
    assert_eq!(safe_file_name("Quarterly review.docx", 12), "Quarter.docx");
    if cfg!(windows) {
        let root = PathBuf::from(format!(r"C:\{}", "a".repeat(150)));
        assert_eq!(name_budget(&root), 240 - (root.as_os_str().len() + 34));
        assert!(name_budget(&PathBuf::from(r"C:\x")) == NAME_BYTES);
    }
}

#[test]
fn the_saved_toast_names_the_note_by_its_first_line() {
    let (_tmp, store, id, _) = store_with_file("a.txt", b"a");
    assert_eq!(
        owner_label(&store.lock().unwrap(), id),
        "Agenda from Alexandre"
    );
}
