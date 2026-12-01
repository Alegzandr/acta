//! "Open in another app" (ADR 0012, amendment 2026-11-25;
//! components-attachments.md 5): an attachment edited in another app like a
//! file on an FTP server in FileZilla. Acta writes a decrypted working copy
//! into `<data dir>/open/<random>/<file name>`, the window hands it to the
//! system's opener, and [`Copies::poll`] watches it: each save, once the
//! file has stopped changing for a poll and reads whole, is stored as a
//! new version of the attachment. Done, quitting and the next start (after
//! a crash) take a last save back and delete the copy; a copy whose save
//! back is refused is kept and listed for the human. Copies of an old
//! version or of a file an agent wrote are read-only, marked as coming
//! from the internet, and never saved back.
//!
//! Every copy is recorded in the encrypted database (`open_copies`): the
//! next start acts on those rows only, so a folder planted in
//! `<data dir>/open` is never saved into Acta. Nothing here is reachable
//! from the agent layer or the command line. No GPUI here: the window's
//! part is in `open_with_ui`.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use acta_core::Store;
use acta_core::model::{AttachOwner, AttachmentId, Author};
use acta_core::store::{AttachSource, stage_with};

/// How often the copies are looked at.
pub const POLL: std::time::Duration = std::time::Duration::from_secs(1);
/// Windows: polls another app must be seen holding a copy before its
/// letting go counts, and polls in a row with no holder that make it let go
/// (about 5 s).
pub const HELD_POLLS: u32 = 2;
pub const FREE_POLLS: u32 = 5;
/// The longest file name written, in bytes.
pub const NAME_BYTES: usize = 200;
/// Windows: the longest full path of a copy.
const PATH_MAX: usize = 240;
/// How long Done waits for a file another app is replacing by a rename.
const RENAME_WAIT: std::time::Duration = std::time::Duration::from_secs(2);

/// The folder of the copies, inside the data directory.
pub fn root_of(data_dir: &Path) -> PathBuf {
    data_dir.join(acta_core::paths::OPEN_COPIES)
}

/// What a save is recognised by: the size and the modification time.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Stamp {
    len: u64,
    modified: Option<SystemTime>,
}

fn stamp_of(path: &Path) -> io::Result<Stamp> {
    let meta = fs::metadata(path)?;
    Ok(Stamp {
        len: meta.len(),
        modified: meta.modified().ok(),
    })
}

/// One working copy.
#[derive(Debug)]
pub struct Copy {
    /// This session's key for the copy (the window's list and its bar).
    pub key: u64,
    pub attachment: AttachmentId,
    /// The old version it shows, if any.
    pub version: Option<i64>,
    /// The file name as the other app sees it.
    pub name: String,
    pub read_only: bool,
    /// Its last save back was refused: kept, listed as not saved back.
    pub refused: bool,
    /// The random folder name, as recorded in the database.
    dir_name: String,
    dir: PathBuf,
    path: PathBuf,
    /// The stamp of the content last saved back (or written).
    seen: Stamp,
    /// The stamp at the previous poll: a save is taken once it stopped
    /// changing.
    last: Option<Stamp>,
    /// Windows: polls another app was seen holding the file, and polls in
    /// a row since with no holder.
    held: u32,
    free: u32,
}

/// Why a copy was not opened.
#[derive(Debug)]
pub enum OpenError {
    /// The file would run as a program: never opened, Save as instead.
    Program,
    Store(acta_core::Error),
    Io(io::Error),
}

impl From<io::Error> for OpenError {
    fn from(e: io::Error) -> Self {
        OpenError::Io(e)
    }
}

impl From<acta_core::Error> for OpenError {
    fn from(e: acta_core::Error) -> Self {
        OpenError::Store(e)
    }
}

/// What a poll saw.
#[derive(Debug, PartialEq, Eq)]
pub enum Event {
    /// A save of the copy is now the attachment's content (a new version).
    Saved { key: u64, attachment: AttachmentId },
    /// A save could not be stored: over the limit, or the file is gone
    /// from Acta. The copy stays, listed as not saved back; the same save
    /// is not tried again.
    Failed {
        key: u64,
        name: String,
        reason: String,
    },
    /// Windows: the other app let go of the file; its copy is deleted.
    Released { key: u64 },
}

/// How a last save back went.
#[derive(Debug, PartialEq, Eq)]
pub enum Finish {
    /// Saved back if it changed, and deleted. `saved` says whether the
    /// last save was new content.
    Done { saved: bool },
    /// The file is locked or cannot be read now: nothing deleted.
    Busy,
    /// The save could not be stored (`reason`): the copy is kept, marked.
    Failed { reason: String },
}

/// The copies of this session.
pub struct Copies {
    root: PathBuf,
    list: Vec<Copy>,
    next: u64,
}

impl Copies {
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            list: Vec::new(),
            next: 1,
        }
    }

    pub fn list(&self) -> &[Copy] {
        &self.list
    }

    /// The copies a previous run kept (refused or locked), as recorded,
    /// whose file is still there: listed again so the human decides.
    pub fn resume(root: PathBuf, store: &Store) -> Self {
        let mut copies = Self::new(root);
        let budget = name_budget(&copies.root);
        for row in store.open_copies().unwrap_or_default() {
            let Ok(file) = store.attachment_any(row.attachment) else {
                // A purged file: its name is gone; the folder holds one.
                let dir = copies.root.join(&row.dir);
                let Some(path) = only_file(&dir) else {
                    continue;
                };
                let name = path
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_default();
                copies.push_row(row, name, dir, path);
                continue;
            };
            let name = safe_file_name(&file.name, budget);
            let dir = copies.root.join(&row.dir);
            let path = dir.join(&name);
            if path.is_file() {
                copies.push_row(row, name, dir, path);
            }
        }
        copies
    }

    fn push_row(
        &mut self,
        row: acta_core::store::OpenCopy,
        name: String,
        dir: PathBuf,
        path: PathBuf,
    ) {
        let Ok(seen) = stamp_of(&path) else { return };
        let key = self.next;
        self.next += 1;
        self.list.push(Copy {
            key,
            attachment: row.attachment,
            version: row.version,
            name,
            read_only: row.read_only,
            refused: row.refused,
            dir_name: row.dir,
            dir,
            path,
            seen,
            last: Some(seen),
            held: 0,
            free: 0,
        });
    }

    /// Writes the working copy of an attachment (or of one of its old
    /// versions) and returns its path, for the caller to hand to the
    /// system's opener. A copy of the same content already open is reused
    /// (its path is returned again). Refused before anything is written
    /// when the name would run as a program.
    pub fn open(
        &mut self,
        store: &mut Store,
        attachment: AttachmentId,
        version: Option<i64>,
    ) -> Result<PathBuf, OpenError> {
        let file = store.attachment(attachment)?;
        let name = safe_file_name(&file.name, name_budget(&self.root));
        if acta_core::repo::fs::name_runs_as_program(&name) {
            return Err(OpenError::Program);
        }
        if let Some(i) = self
            .list
            .iter()
            .position(|c| c.attachment == attachment && c.version == version)
        {
            if self.list[i].path.exists() {
                return Ok(self.list[i].path.clone());
            }
            // Its file is gone (deleted by hand): a new copy replaces it.
            let stale = self.list.remove(i);
            if remove_copy(&stale.dir).is_ok() {
                let _ = store.remove_open_copy(&stale.dir_name);
            }
        }
        // Old versions and files an agent wrote are for reading only.
        let read_only = version.is_some() || file.created_by != Author::Human;
        acta_core::fsutil::create_private_dir(&self.root)?;
        exclude_from_backup(&self.root);
        let random = acta_core::random_uuid()
            .ok_or_else(|| io::Error::other("no random source"))?
            .replace('-', "");
        store.add_open_copy(&random, attachment, version, read_only)?;
        let dir = self.root.join(&random);
        let path = dir.join(&name);
        let written = (|| -> Result<Stamp, OpenError> {
            create_dir_new_private(&dir)?;
            let mut out = acta_core::fsutil::create_new_private_file(&path)?;
            match version {
                Some(v) => io::copy(&mut store.read_attachment_version(attachment, v)?, &mut out)?,
                None => io::copy(&mut store.read_attachment(attachment)?, &mut out)?,
            };
            out.sync_all()?;
            drop(out);
            if read_only {
                mark_from_internet(&path);
                set_read_only(&path)?;
            }
            Ok(stamp_of(&path)?)
        })();
        let seen = match written {
            Ok(seen) => seen,
            Err(e) => {
                let _ = remove_copy(&dir);
                let _ = store.remove_open_copy(&random);
                return Err(e);
            }
        };
        let key = self.next;
        self.next += 1;
        self.list.push(Copy {
            key,
            attachment,
            version,
            name,
            read_only,
            refused: false,
            dir_name: random,
            path: path.clone(),
            dir,
            seen,
            last: Some(seen),
            held: 0,
            free: 0,
        });
        Ok(path)
    }

    /// Looks at every copy. A writable copy whose size or time changed is
    /// saved back once it is the same at two polls in a row and reads whole
    /// (a file being written, locked or changing while read is tried at the
    /// next poll). On Windows, a copy another app held for two polls is
    /// deleted once nothing has held it for five polls in a row (the app
    /// let go), after its last save back. `holders` says how many other
    /// processes hold a file open (`None`: unknown).
    pub fn poll<G: std::ops::DerefMut<Target = Store>>(
        &mut self,
        mut lock: impl FnMut() -> G,
        holders: &dyn Fn(&Path) -> Option<usize>,
    ) -> Vec<Event> {
        let mut events = Vec::new();
        let mut gone = Vec::new();
        for c in &mut self.list {
            let Ok(now) = stamp_of(&c.path) else {
                // Replaced by a rename mid-save, or deleted: next poll.
                c.last = None;
                continue;
            };
            let mut settled = now == c.seen;
            if !settled {
                if c.read_only {
                    // Never saved back, nothing to wait for.
                    c.seen = now;
                    settled = true;
                } else if c.last == Some(now) {
                    match save_back(&c.path, c.attachment, &mut lock) {
                        Saved::New => {
                            events.push(Event::Saved {
                                key: c.key,
                                attachment: c.attachment,
                            });
                            settled = true;
                        }
                        Saved::Same => settled = true,
                        Saved::Retry => {}
                        Saved::Refused(reason) => {
                            events.push(Event::Failed {
                                key: c.key,
                                name: c.name.clone(),
                                reason,
                            });
                            // Not tried again until it changes again.
                            c.seen = now;
                            if !c.refused {
                                c.refused = true;
                                let _ = lock().set_open_copy_refused(&c.dir_name, true);
                            }
                        }
                    }
                    if settled {
                        match stamp_of(&c.path) {
                            // A save that landed while this one was read is
                            // the next poll's.
                            Ok(after) if after == now => {
                                c.seen = now;
                                if c.refused {
                                    c.refused = false;
                                    let _ = lock().set_open_copy_refused(&c.dir_name, false);
                                }
                            }
                            _ => settled = false,
                        }
                    }
                }
            }
            c.last = Some(now);
            match holders(&c.path) {
                Some(0) if c.held >= HELD_POLLS => {
                    c.free += 1;
                    if c.free >= FREE_POLLS && settled && !c.refused {
                        gone.push(c.key);
                    }
                }
                Some(0) | None => {}
                Some(_) => {
                    c.held += 1;
                    c.free = 0;
                }
            }
        }
        for key in gone {
            if let Some(i) = self.list.iter().position(|c| c.key == key)
                && remove_copy(&self.list[i].dir).is_ok()
            {
                let c = self.list.remove(i);
                let _ = lock().remove_open_copy(&c.dir_name);
                events.push(Event::Released { key });
            }
        }
        events
    }

    /// Done, or quitting: the last save back of a writable copy, then its
    /// folder is deleted. A file another app is replacing by a rename is
    /// waited for (2 s at most). Locked or refused: the copy stays (a
    /// refusal marks it).
    pub fn finish<G: std::ops::DerefMut<Target = Store>>(
        &mut self,
        key: u64,
        mut lock: impl FnMut() -> G,
    ) -> Finish {
        let Some(i) = self.list.iter().position(|c| c.key == key) else {
            return Finish::Done { saved: false };
        };
        let mut saved = false;
        if !self.list[i].read_only {
            let path = self.list[i].path.clone();
            let since = std::time::Instant::now();
            while !path.exists() && since.elapsed() < RENAME_WAIT {
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
            if path.exists() {
                match save_back(&path, self.list[i].attachment, &mut lock) {
                    Saved::New => saved = true,
                    Saved::Same => {}
                    Saved::Retry => return Finish::Busy,
                    Saved::Refused(reason) => {
                        let c = &mut self.list[i];
                        c.refused = true;
                        let _ = lock().set_open_copy_refused(&c.dir_name, true);
                        return Finish::Failed { reason };
                    }
                }
            }
        }
        self.delete(i, &mut lock, saved)
    }

    /// "Delete the copy" of a copy whose save back was refused: deleted
    /// without saving (the human chose so).
    pub fn discard<G: std::ops::DerefMut<Target = Store>>(
        &mut self,
        key: u64,
        mut lock: impl FnMut() -> G,
    ) -> Finish {
        match self.list.iter().position(|c| c.key == key) {
            Some(i) => self.delete(i, &mut lock, false),
            None => Finish::Done { saved: false },
        }
    }

    fn delete<G: std::ops::DerefMut<Target = Store>>(
        &mut self,
        i: usize,
        lock: &mut impl FnMut() -> G,
        saved: bool,
    ) -> Finish {
        match remove_copy(&self.list[i].dir) {
            Ok(()) => {
                let c = self.list.remove(i);
                let _ = lock().remove_open_copy(&c.dir_name);
                Finish::Done { saved }
            }
            Err(_) => Finish::Busy,
        }
    }

    /// Quitting: every copy saved back if it changed, then deleted. A copy
    /// that is locked or refused stays for the next start, which lists it.
    /// Returns how many were saved back and how many stay.
    pub fn finish_all<G: std::ops::DerefMut<Target = Store>>(
        &mut self,
        mut lock: impl FnMut() -> G,
    ) -> (usize, usize) {
        let keys: Vec<u64> = self.list.iter().map(|c| c.key).collect();
        let mut saved = 0;
        for key in keys {
            if let Finish::Done { saved: true } = self.finish(key, &mut lock) {
                saved += 1;
            }
        }
        // The folder itself when nothing is left in it.
        let _ = fs::remove_dir(&self.root);
        (saved, self.list.len())
    }

    /// The path of a copy (Show in folder for one not saved back).
    pub fn path_of(&self, key: u64) -> Option<PathBuf> {
        self.list
            .iter()
            .find(|c| c.key == key)
            .map(|c| c.path.clone())
    }
}

/// What the next start did with the copies the last run left.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Recovered {
    /// Copies whose changes were saved back as new versions.
    pub saved: usize,
    /// Copies deleted.
    pub removed: usize,
    /// Copies kept: locked, missing their file, or refused (then marked).
    pub kept: usize,
}

/// The next start: each copy recorded in the database is saved back if it
/// is a writable copy of a file the human added, of its current content,
/// and differs from it; then deleted. Kept (and listed by
/// [`Copies::resume`]) when its save back is refused, when it cannot be
/// read now, or when its file is not where it was written. Anything in
/// `root` the database does not record is left alone. Nothing happens when
/// the store is read-only.
pub fn recover(root: &Path, store: &mut Store) -> Recovered {
    let mut done = Recovered::default();
    if !store.is_writable() {
        return done;
    }
    let Ok(rows) = store.open_copies() else {
        return done;
    };
    let budget = name_budget(root);
    let cell = std::cell::RefCell::new(store);
    let mut lock = || std::cell::RefMut::map(cell.borrow_mut(), |s| &mut **s);
    for row in rows {
        let dir = root.join(&row.dir);
        if !dir.exists() {
            let _ = lock().remove_open_copy(&row.dir);
            continue;
        }
        let file = lock().attachment_any(row.attachment);
        let Ok(file) = file else {
            // Purged meanwhile: nowhere to save it back.
            let _ = lock().set_open_copy_refused(&row.dir, true);
            done.kept += 1;
            continue;
        };
        let path = dir.join(safe_file_name(&file.name, budget));
        if !path.is_file() {
            done.kept += 1;
            continue;
        }
        let writable = !row.read_only && row.version.is_none() && file.created_by == Author::Human;
        if writable {
            match save_back(&path, row.attachment, &mut lock) {
                Saved::New => done.saved += 1,
                Saved::Same => {}
                Saved::Retry => {
                    done.kept += 1;
                    continue;
                }
                Saved::Refused(_) => {
                    let _ = lock().set_open_copy_refused(&row.dir, true);
                    done.kept += 1;
                    continue;
                }
            }
        }
        match remove_copy(&dir) {
            Ok(()) => {
                let _ = lock().remove_open_copy(&row.dir);
                done.removed += 1;
            }
            Err(_) => done.kept += 1,
        }
    }
    let _ = fs::remove_dir(root);
    done
}

enum Saved {
    New,
    Same,
    /// Locked, mid-save, changed while read, or the database busy or
    /// read-only: tried again later.
    Retry,
    Refused(String),
}

fn retry(e: &acta_core::Error) -> bool {
    matches!(
        e,
        acta_core::Error::Io(_)
            | acta_core::Error::Db(_)
            | acta_core::Error::ReadOnly
            | acta_core::Error::StagedGone
    )
}

/// Stores the copy's content as the attachment's (live or in the trash),
/// if it differs.
fn save_back<G: std::ops::DerefMut<Target = Store>>(
    path: &Path,
    attachment: AttachmentId,
    lock: &mut impl FnMut() -> G,
) -> Saved {
    let source = AttachSource::Path(path.to_path_buf());
    let staged = match stage_with(&mut *lock, &source, &mut |_, _| {}) {
        Ok(s) => s,
        Err(e) if retry(&e) => return Saved::Retry,
        Err(e) => return Saved::Refused(e.to_string()),
    };
    let mut store = lock();
    match store.replace_attachment_content(attachment, &staged, Author::Human) {
        Ok(true) => Saved::New,
        Ok(false) => Saved::Same,
        Err(e) => {
            let _ = store.discard_staged(&staged);
            if retry(&e) {
                Saved::Retry
            } else {
                Saved::Refused(e.to_string())
            }
        }
    }
}

/// The one file of a copy's folder (a purged attachment's copy, whose
/// name is not known any more): `None` when there is not exactly one.
fn only_file(dir: &Path) -> Option<PathBuf> {
    let files: Vec<PathBuf> = fs::read_dir(dir)
        .ok()?
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_file())
        .collect();
    match files.as_slice() {
        [one] => Some(one.clone()),
        _ => None,
    }
}

/// Windows: how many processes hold the file open, from the Restart
/// Manager, not counting the scanners and indexers that open every file
/// for a moment. The file itself is never opened. `None` when it cannot be
/// told, and on other systems (their apps do not lock files: a copy waits
/// for Done, quitting or the next start).
#[cfg(windows)]
pub fn holders(path: &Path) -> Option<usize> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Foundation::{CloseHandle, ERROR_MORE_DATA};
    use windows_sys::Win32::System::RestartManager::{
        CCH_RM_SESSION_KEY, RM_PROCESS_INFO, RmEndSession, RmGetList, RmRegisterResources,
        RmStartSession,
    };
    use windows_sys::Win32::System::Threading::{
        OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW,
    };

    const IGNORED: [&str; 3] = ["msmpeng.exe", "searchprotocolhost.exe", "searchindexer.exe"];
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
    let mut session = 0u32;
    let mut key = [0u16; CCH_RM_SESSION_KEY as usize + 1];
    // SAFETY: the out pointers live for the calls; the session is ended
    // below on every path.
    unsafe {
        if RmStartSession(&mut session, 0, key.as_mut_ptr()) != 0 {
            return None;
        }
        let names = [wide.as_ptr()];
        let result = (|| {
            if RmRegisterResources(
                session,
                1,
                names.as_ptr(),
                0,
                std::ptr::null(),
                0,
                std::ptr::null(),
            ) != 0
            {
                return None;
            }
            let mut list: Vec<RM_PROCESS_INFO> = Vec::new();
            loop {
                let (mut needed, mut n, mut reasons) = (0u32, list.len() as u32, 0u32);
                let err = RmGetList(
                    session,
                    &mut needed,
                    &mut n,
                    list.as_mut_ptr(),
                    &mut reasons,
                );
                if err == ERROR_MORE_DATA {
                    list = Vec::with_capacity(needed as usize);
                    list.resize_with(needed as usize, || std::mem::zeroed());
                    continue;
                }
                if err != 0 {
                    return None;
                }
                list.truncate(n as usize);
                break;
            }
            let count = list
                .iter()
                .filter(|p| {
                    let handle =
                        OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, p.Process.dwProcessId);
                    if handle.is_null() {
                        return true;
                    }
                    let mut buf = [0u16; 1024];
                    let mut len = buf.len() as u32;
                    let ok = QueryFullProcessImageNameW(handle, 0, buf.as_mut_ptr(), &mut len);
                    CloseHandle(handle);
                    if ok == 0 {
                        return true;
                    }
                    let image = String::from_utf16_lossy(&buf[..len as usize]).to_ascii_lowercase();
                    let exe = image.rsplit(['\\', '/']).next().unwrap_or("");
                    !IGNORED.contains(&exe)
                })
                .count();
            Some(count)
        })();
        RmEndSession(session);
        result
    }
}

#[cfg(not(windows))]
pub fn holders(_: &Path) -> Option<usize> {
    None
}

/// Marks a read-only copy (an old version, a file an agent wrote) as
/// coming from the internet, so the other app opens it with its
/// protections: the `Zone.Identifier` stream with zone 3 on Windows, the
/// quarantine attribute on macOS. Best effort.
fn mark_from_internet(path: &Path) {
    #[cfg(windows)]
    {
        let mut stream = path.as_os_str().to_owned();
        stream.push(":Zone.Identifier");
        let _ = fs::write(&stream, b"[ZoneTransfer]\r\nZoneId=3\r\n");
    }
    #[cfg(target_os = "macos")]
    {
        let secs = SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let value = format!("0081;{secs:08x};Acta;");
        set_xattr(path, "com.apple.quarantine", value.as_bytes());
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    let _ = path;
}

/// macOS: the copies are never in a Time Machine backup (the attribute
/// `tmutil addexclusion` sets, a binary plist of "com.apple.backupd").
/// Best effort; nothing elsewhere.
fn exclude_from_backup(root: &Path) {
    #[cfg(target_os = "macos")]
    {
        const PLIST: &[u8] = b"bplist00_\x10\x11com.apple.backupd\x08\
            \x00\x00\x00\x00\x00\x00\x01\x01\
            \x00\x00\x00\x00\x00\x00\x00\x01\
            \x00\x00\x00\x00\x00\x00\x00\x00\
            \x00\x00\x00\x00\x00\x00\x00\x1c";
        set_xattr(
            root,
            "com.apple.metadata:com_apple_backup_excludeItem",
            PLIST,
        );
    }
    #[cfg(not(target_os = "macos"))]
    let _ = root;
}

#[cfg(target_os = "macos")]
fn set_xattr(path: &Path, name: &str, value: &[u8]) {
    use std::os::unix::ffi::OsStrExt;
    let (Ok(p), Ok(n)) = (
        std::ffi::CString::new(path.as_os_str().as_bytes()),
        std::ffi::CString::new(name),
    ) else {
        return;
    };
    // SAFETY: both strings are NUL-terminated and live for the call.
    unsafe {
        libc::setxattr(
            p.as_ptr(),
            n.as_ptr(),
            value.as_ptr().cast(),
            value.len(),
            0,
            0,
        );
    }
}

/// Creates a new folder (never one already there) readable by the user
/// only.
fn create_dir_new_private(dir: &Path) -> io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        fs::DirBuilder::new().mode(0o700).create(dir)
    }
    #[cfg(not(unix))]
    {
        fs::create_dir(dir)
    }
}

/// Read-only for every app: mode 0400, or the read-only attribute.
fn set_read_only(path: &Path) -> io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o400))
    }
    #[cfg(not(unix))]
    {
        let mut p = fs::metadata(path)?.permissions();
        p.set_readonly(true);
        fs::set_permissions(path, p)
    }
}

/// Deletes a copy's folder and what is in it (the other app's lock or
/// backup files too). The read-only attribute is lifted first (Windows
/// refuses to delete such a file).
fn remove_copy(dir: &Path) -> io::Result<()> {
    if let Ok(entries) = fs::read_dir(dir) {
        for e in entries.flatten() {
            let path = e.path();
            #[cfg(windows)]
            if let Ok(meta) = fs::metadata(&path)
                && meta.permissions().readonly()
            {
                let mut p = meta.permissions();
                #[allow(clippy::permissions_set_readonly_false)]
                p.set_readonly(false);
                let _ = fs::set_permissions(&path, p);
            }
            if path.is_dir() {
                fs::remove_dir_all(&path)?;
            } else {
                fs::remove_file(&path)?;
            }
        }
    }
    match fs::remove_dir(dir) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

/// The longest name a copy under `root` may take: [`NAME_BYTES`], and on
/// Windows what keeps its full path under 240 characters.
pub fn name_budget(root: &Path) -> usize {
    if cfg!(windows) {
        let base = root.as_os_str().len() + 1 + 32 + 1;
        PATH_MAX.saturating_sub(base).clamp(12, NAME_BYTES)
    } else {
        NAME_BYTES
    }
}

/// A stored name made safe as a file name on every system: separators,
/// the characters Windows refuses and control characters become `_`;
/// trailing dots and spaces go; a reserved device name (`CON`, `NUL`,
/// `COM1`, `LPT¹`..., also with spaces before the dot) is prefixed with `_`;
/// at most `max` bytes, the extension kept; never empty.
pub fn safe_file_name(name: &str, max: usize) -> String {
    let mut out: String = name
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();
    out = trim_name(&out);
    if out.is_empty() || out.chars().all(|c| c == '.') {
        out = "file".into();
    }
    let stem = out
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_uppercase();
    let numbered = |prefix: &str| {
        stem.strip_prefix(prefix).is_some_and(|rest| {
            let mut chars = rest.chars();
            matches!(
                (chars.next(), chars.next()),
                (Some('1'..='9' | '¹' | '²' | '³'), None)
            )
        })
    };
    if matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL") || numbered("COM") || numbered("LPT")
    {
        out = format!("_{out}");
    }
    if out.len() > max {
        let (stem, ext) = match out.rfind('.') {
            Some(i) if i > 0 && out.len() - i <= 16 => (&out[..i], &out[i..]),
            _ => (out.as_str(), ""),
        };
        let mut cut = max.saturating_sub(ext.len());
        while cut > 0 && !stem.is_char_boundary(cut) {
            cut -= 1;
        }
        let stem = trim_name(&stem[..cut]);
        let stem = if stem.is_empty() {
            "file".to_owned()
        } else {
            stem
        };
        out = format!("{stem}{ext}");
    }
    out
}

fn trim_name(name: &str) -> String {
    name.trim_start().trim_end_matches(['.', ' ']).to_owned()
}

/// Where a file lives, as "Saved back to {note}." names it: the first line
/// of its note (at most 40 characters), or the title of its topic or epic
/// (an entry's: its topic's).
pub fn owner_label(store: &Store, attachment: AttachmentId) -> String {
    let Ok(file) = store.attachment_any(attachment) else {
        return String::new();
    };
    let label = match file.owner {
        AttachOwner::Note(n) => store.note(n).map(|n| {
            let line = n.text.lines().find(|l| !l.trim().is_empty()).unwrap_or("");
            let line = line.trim();
            if line.chars().count() > 40 {
                let cut: String = line.chars().take(39).collect();
                format!("{}\u{2026}", cut.trim_end())
            } else {
                line.to_owned()
            }
        }),
        AttachOwner::Entry(e) => store
            .entry(e)
            .and_then(|e| store.topic(e.topic))
            .map(|t| t.title),
        AttachOwner::Topic(t) => store.topic(t).map(|t| t.title),
        AttachOwner::Epic(e) => store.epic(e).map(|e| e.title),
    };
    label.unwrap_or_default()
}

#[cfg(test)]
#[path = "open_with_tests.rs"]
mod tests;
