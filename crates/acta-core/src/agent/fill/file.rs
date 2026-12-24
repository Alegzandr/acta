//! `doc ... · file <path>` (ADR 0020, 2): Acta reads the body itself, so
//! the path must not be a way around Claude Code's own limits. The checks
//! run on what is read: the file is opened first, never through a link,
//! then checked on the open handle and read from it only. A refusal names
//! the rule, never the content.

use std::fs::{self, File};
use std::io::Read;
use std::path::{Component, Path, PathBuf};

use super::deny::Rules;
use crate::agent::render::limit;

/// Where files may be read from, and what decides it.
pub struct Reader {
    /// The repository root, canonical.
    pub root: PathBuf,
    /// Acta's data directory, canonical.
    pub data_dir: PathBuf,
    pub home: Option<PathBuf>,
    pub rules: Rules,
    /// The identity of every file in the data directory, once needed.
    kept: std::cell::OnceCell<Option<Vec<FileId>>>,
}

/// A file accepted and read.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Body {
    pub text: String,
    /// The file, canonical.
    pub path: PathBuf,
    /// Lines that look like secrets.
    pub secrets: Vec<usize>,
}

/// Device and inode; on Windows the volume serial and the file index.
type FileId = (u64, u64);

impl Reader {
    pub fn new(root: PathBuf, data_dir: PathBuf, home: Option<PathBuf>, rules: Rules) -> Reader {
        Reader {
            root,
            data_dir,
            home,
            rules,
            kept: std::cell::OnceCell::new(),
        }
    }

    /// Reads `path` (relative to the root, or absolute), or says which
    /// rule it breaks.
    pub fn read(&self, path: &str) -> Result<Body, String> {
        let asked = self.root.join(path);
        let real = fs::canonicalize(&asked).map_err(|_| "no such file".to_owned())?;
        self.allowed(&asked, &real)?;
        // Before opening: Windows opens no directory this way, and the
        // answer is the same on every system. Asked again on the handle.
        if !fs::symlink_metadata(&real).is_ok_and(|m| m.is_file()) {
            return Err("not a regular file".into());
        }
        let mut file = open(&real).map_err(|_| "it cannot be opened".to_owned())?;
        // A link or a directory swapped in since the checks above would
        // lead elsewhere: the path must still lead to the file held open.
        let (id, links) = identity(&file).ok_or("its identity cannot be read")?;
        let meta = file
            .metadata()
            .map_err(|_| "it cannot be read".to_owned())?;
        if !meta.is_file() {
            return Err("not a regular file".into());
        }
        let still = fs::canonicalize(&asked).ok().filter(|p| *p == real);
        let same = still
            .and_then(|p| open(&p).ok())
            .and_then(|f| identity(&f))
            .is_some_and(|(now, _)| now == id);
        if !same {
            return Err("it changed while it was checked; try again".into());
        }
        if links != 1 {
            return Err("it has several hard links, so it may be another file".into());
        }
        match self.kept.get_or_init(|| identities(&self.data_dir)) {
            None => return Err("Acta's data directory cannot be checked".into()),
            Some(ids) if ids.contains(&id) => return Err("it is a file of Acta's data".into()),
            Some(_) => {}
        }
        // At most four bytes a character, and one more to know it is over.
        let most = limit::DOCUMENT_WRITE * 4 + 4;
        let mut bytes = Vec::new();
        file.by_ref()
            .take(most as u64)
            .read_to_end(&mut bytes)
            .map_err(|_| "it cannot be read".to_owned())?;
        if bytes.contains(&0) {
            return Err("not a text file".into());
        }
        if bytes.len() >= most {
            return Err(format!("longer than {} chars", limit::DOCUMENT_WRITE));
        }
        let text = String::from_utf8(bytes).map_err(|_| "not UTF-8 text".to_owned())?;
        let whole = text.trim_start_matches('\u{feff}');
        let text = whole.trim();
        let n = text.chars().count();
        if n > limit::DOCUMENT_WRITE {
            return Err(format!("{n} chars; the limit is {}", limit::DOCUMENT_WRITE));
        }
        if text.is_empty() {
            return Err("it is empty".into());
        }
        Ok(Body {
            // Of the whole file, so the numbers are its own.
            secrets: super::secrets::suspicious_lines(whole),
            text: text.to_owned(),
            path: real,
        })
    }

    /// The checks on the path, before anything is opened.
    fn allowed(&self, asked: &Path, real: &Path) -> Result<(), String> {
        let Ok(inside) = real.strip_prefix(&self.root) else {
            return Err("outside the repository".into());
        };
        if inside.as_os_str().is_empty() {
            return Err("not a regular file".into());
        }
        if real.starts_with(&self.data_dir) {
            return Err("inside Acta's data directory".into());
        }
        if let Some(home) = &self.home {
            let real_home = fs::canonicalize(home).unwrap_or_else(|_| home.clone());
            for dir in [".ssh", ".gnupg", ".aws"] {
                for h in [home, &real_home] {
                    let secret = h.join(dir);
                    let led = fs::canonicalize(&secret).unwrap_or_else(|_| secret.clone());
                    if real.starts_with(&secret) || real.starts_with(&led) {
                        return Err(format!("under ~/{dir}"));
                    }
                }
            }
        }
        // As asked and as resolved: an innocent link and a telling name
        // are both refused.
        let given = asked.strip_prefix(&self.root).unwrap_or(asked);
        for p in [inside, given] {
            if let Some(rule) = reserved(p) {
                return Err(format!("{rule} is never read"));
            }
        }
        self.rules
            .check(&[real, asked])
            .map_err(|r| r.text().to_owned())
    }
}

/// The name or path patterns never read, whatever the settings say.
fn reserved(path: &Path) -> Option<&'static str> {
    let parts: Vec<String> = path
        .components()
        .filter_map(|c| match c {
            Component::Normal(s) => Some(s.to_string_lossy().to_lowercase()),
            _ => None,
        })
        .collect();
    let (name, dirs) = parts.split_last()?;
    for (dir, rule) in [
        (".git", ".git/**"),
        ("open", "open/**"),
        ("snapshots", "snapshots/**"),
        (".ssh", ".ssh/**"),
        (".gnupg", ".gnupg/**"),
        (".aws", ".aws/**"),
    ] {
        if dirs.iter().any(|d| d == dir) {
            return Some(rule);
        }
    }
    // A stream of a Windows file, `x.md:y`, and trailing dots and spaces
    // Windows drops, would hide the name from the checks below.
    if cfg!(windows) && (name.contains(':') || name.ends_with(['.', ' '])) {
        return Some("such a name");
    }
    let is = |suffix: &str| name.ends_with(suffix);
    if name == "acta.key" {
        Some("acta.key")
    } else if is(".db") || is(".db-wal") || is(".db-shm") {
        Some("*.db")
    } else if name == ".env" || name.starts_with(".env.") {
        Some(".env")
    } else if is(".pem") {
        Some("*.pem")
    } else if is(".key") {
        Some("*.key")
    } else if name.starts_with("id_rsa") {
        Some("id_rsa*")
    } else if name.starts_with("id_ed25519") {
        Some("id_ed25519*")
    } else {
        None
    }
}

/// Opens a file without following a link in its last component, and
/// without waiting on a pipe.
#[cfg(unix)]
fn open(path: &Path) -> std::io::Result<File> {
    use std::os::unix::fs::OpenOptionsExt;
    fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC)
        .open(path)
}

#[cfg(windows)]
fn open(path: &Path) -> std::io::Result<File> {
    use std::os::windows::fs::OpenOptionsExt;
    use windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT;
    // A link opens as itself and then fails the regular file check.
    fs::OpenOptions::new()
        .read(true)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)
}

/// The file behind an open handle, and its number of hard links.
#[cfg(unix)]
fn identity(file: &File) -> Option<(FileId, u64)> {
    use std::os::unix::fs::MetadataExt;
    let m = file.metadata().ok()?;
    #[allow(clippy::unnecessary_cast)] // u16 on some systems
    Some(((m.dev(), m.ino()), m.nlink() as u64))
}

#[cfg(windows)]
fn identity(file: &File) -> Option<(FileId, u64)> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{
        BY_HANDLE_FILE_INFORMATION, GetFileInformationByHandle,
    };
    // SAFETY: the handle is open for the call, and `info` is a plain
    // struct the call fills.
    let info = unsafe {
        let mut info: BY_HANDLE_FILE_INFORMATION = std::mem::zeroed();
        if GetFileInformationByHandle(file.as_raw_handle(), &mut info) == 0 {
            return None;
        }
        info
    };
    let index = (u64::from(info.nFileIndexHigh) << 32) | u64::from(info.nFileIndexLow);
    Some((
        (u64::from(info.dwVolumeSerialNumber), index),
        u64::from(info.nNumberOfLinks),
    ))
}

/// The identity of every file under `dir`; `None` when one of its
/// directories cannot be read. Links in it are not followed.
fn identities(dir: &Path) -> Option<Vec<FileId>> {
    let mut out = Vec::new();
    let mut todo = vec![dir.to_path_buf()];
    while let Some(d) = todo.pop() {
        for entry in fs::read_dir(&d).ok()? {
            let entry = entry.ok()?;
            let kind = entry.file_type().ok()?;
            if kind.is_dir() {
                todo.push(entry.path());
            } else if kind.is_file() {
                match entry_identity(&entry) {
                    Some(id) => out.push(id),
                    // Gone since it was listed (a WAL): nothing to match.
                    None if !entry.path().exists() => {}
                    None => return None,
                }
            }
        }
    }
    Some(out)
}

#[cfg(unix)]
fn entry_identity(entry: &fs::DirEntry) -> Option<FileId> {
    use std::os::unix::fs::MetadataExt;
    let m = entry.metadata().ok()?;
    Some((m.dev(), m.ino()))
}

/// Opened for its attributes only, so a file another process holds (the
/// database, a web view's profile) still answers.
#[cfg(windows)]
fn entry_identity(entry: &fs::DirEntry) -> Option<FileId> {
    use std::os::windows::fs::OpenOptionsExt;
    let f = fs::OpenOptions::new()
        .access_mode(windows_sys::Win32::Storage::FileSystem::FILE_READ_ATTRIBUTES)
        .custom_flags(windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT)
        .open(entry.path())
        .ok()?;
    identity(&f).map(|(id, _)| id)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct T {
        _dir: tempfile::TempDir,
        base: PathBuf,
        reader: Reader,
    }

    fn t() -> T {
        let dir = tempfile::tempdir().unwrap();
        let base = fs::canonicalize(dir.path()).unwrap();
        for d in ["repo/docs", "repo/.git", "data", "home/.ssh"] {
            fs::create_dir_all(base.join(d)).unwrap();
        }
        fs::write(base.join("data/acta.db"), "sqlite").unwrap();
        fs::write(base.join("home/.ssh/config"), "Host x").unwrap();
        fs::write(base.join("repo/docs/a.md"), "# A\n\nAlexandre's notes.\n").unwrap();
        let rules = Rules::load(&[], None, vec![]);
        let reader = Reader::new(
            base.join("repo"),
            base.join("data"),
            Some(base.join("home")),
            rules,
        );
        T {
            _dir: dir,
            base,
            reader,
        }
    }

    impl T {
        fn put(&self, path: &str, bytes: &[u8]) {
            let p = self.base.join("repo").join(path);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(p, bytes).unwrap();
        }

        fn refused(&self, path: &str) -> String {
            self.reader.read(path).unwrap_err()
        }
    }

    #[test]
    fn a_plain_file_of_the_repository_is_read() {
        let t = t();
        let b = t.reader.read("docs/a.md").unwrap();
        assert_eq!(b.text, "# A\n\nAlexandre's notes.");
        assert!(b.secrets.is_empty());
        assert!(t.reader.read("docs/../docs/a.md").is_ok());
        let abs = t.base.join("repo/docs/a.md");
        assert!(t.reader.read(abs.to_str().unwrap()).is_ok());
        t.put("docs/b.md", "\u{feff}x\npassword=hunter2".as_bytes());
        assert_eq!(t.reader.read("docs/b.md").unwrap().secrets, [2]);
    }

    #[test]
    fn a_path_outside_the_repository_is_refused() {
        let t = t();
        assert_eq!(t.refused("docs/none.md"), "no such file");
        assert_eq!(t.refused("../home/.ssh/config"), "outside the repository");
        assert_eq!(t.refused("docs"), "not a regular file");
        assert_eq!(t.refused("."), "not a regular file");
        let abs = t.base.join("data/acta.db");
        assert_eq!(t.refused(abs.to_str().unwrap()), "outside the repository");
    }

    #[test]
    fn a_data_directory_inside_the_repository_is_refused() {
        let mut t = t();
        t.put("state/notes.md", b"x");
        t.reader.data_dir = t.base.join("repo/state");
        assert_eq!(t.refused("state/notes.md"), "inside Acta's data directory");
    }

    #[test]
    fn reserved_names_are_refused_in_any_case() {
        let t = t();
        for p in [
            "acta.key",
            "x/Acta.KEY",
            "x.db",
            "x.db-wal",
            "x.db-shm",
            "open/a.md",
            "x/open/a.md",
            "snapshots/a.md",
            ".git/config",
            "sub/.git/config",
            ".env",
            "sub/.ENV",
            ".env.local",
            "cert.pem",
            "server.key",
            "id_rsa",
            "id_rsa.pub",
            "id_ed25519_work",
            "x/.ssh/a.md",
        ] {
            t.put(p, b"x");
            assert!(t.refused(p).ends_with("is never read"), "{p}");
        }
        t.put("docs/keyboard.md", b"x");
        assert!(t.reader.read("docs/keyboard.md").is_ok());
    }

    #[test]
    fn only_text_of_the_right_size_is_read() {
        let t = t();
        t.put("a.md", b"a\0b");
        assert_eq!(t.refused("a.md"), "not a text file");
        t.put("a.md", &[0xff, 0xfe, 0x41]);
        assert_eq!(t.refused("a.md"), "not UTF-8 text");
        t.put("a.md", b" \n");
        assert_eq!(t.refused("a.md"), "it is empty");
        t.put("a.md", "é".repeat(16_000).as_bytes());
        assert!(t.reader.read("a.md").is_ok());
        t.put("a.md", "é".repeat(16_001).as_bytes());
        assert_eq!(t.refused("a.md"), "16001 chars; the limit is 16000");
        t.put("a.md", "é".repeat(60_000).as_bytes());
        assert_eq!(t.refused("a.md"), "longer than 16000 chars");
    }

    #[test]
    fn a_hard_link_is_refused() {
        let t = t();
        fs::hard_link(
            t.base.join("data/acta.db"),
            t.base.join("repo/docs/innocent.md"),
        )
        .unwrap();
        assert!(t.refused("docs/innocent.md").contains("hard links"));
        // The identity alone catches it too, whatever the count says.
        let f = open(&t.base.join("repo/docs/innocent.md")).unwrap();
        let ids = identities(&t.base.join("data")).unwrap();
        assert!(ids.contains(&identity(&f).unwrap().0));
    }

    #[cfg(unix)]
    #[test]
    fn links_are_judged_by_where_they_lead() {
        use std::os::unix::fs::symlink;
        let t = t();
        let repo = t.base.join("repo");
        symlink(t.base.join("home/.ssh"), repo.join("docs/ssh")).unwrap();
        assert_eq!(t.refused("docs/ssh/config"), "outside the repository");
        symlink(repo.join(".git"), repo.join("meta")).unwrap();
        t.put(".git/config", b"x");
        assert_eq!(t.refused("meta/config"), ".git/** is never read");
        // A link to a plain file of the repository is that file.
        symlink(repo.join("docs/a.md"), repo.join("a-link.md")).unwrap();
        assert!(t.reader.read("a-link.md").is_ok());
        // Opening never follows a link swapped in after the path checks.
        assert!(open(&repo.join("a-link.md")).is_err());
        // A pipe neither blocks nor passes.
        let fifo = std::ffi::CString::new(repo.join("pipe").to_str().unwrap()).unwrap();
        // SAFETY: a valid path and mode.
        assert_eq!(unsafe { libc::mkfifo(fifo.as_ptr(), 0o600) }, 0);
        assert_eq!(t.refused("pipe"), "not a regular file");
    }

    #[cfg(unix)]
    #[test]
    fn a_home_inside_the_repository_keeps_its_secret_folders() {
        let mut t = t();
        t.reader.root = t.base.clone();
        assert_eq!(t.refused("home/.ssh/config"), "under ~/.ssh");
    }

    #[test]
    fn a_deny_rule_refuses_the_file() {
        let mut t = t();
        let root = t.base.join("repo");
        fs::create_dir_all(root.join(".claude")).unwrap();
        fs::write(
            root.join(".claude/settings.json"),
            r#"{"permissions":{"deny":["Read(docs/**)"]}}"#,
        )
        .unwrap();
        let dirs = vec![root];
        t.reader.rules = Rules::load(&super::super::deny::sources(None, None, &dirs), None, dirs);
        assert!(t.refused("docs/a.md").contains("deny rule"));
    }
}
