//! Errors. Messages name records by short id and never quote user text or
//! key material, so they are safe to log and to show to an agent.

use std::fmt;
use std::path::PathBuf;

/// Why the database could not be opened. The first three are the key-loss
/// and damage cases of ADR 0006: the file is left untouched and the UI offers
/// recovery (import an export, or restore a snapshot).
#[derive(Debug)]
pub enum OpenError {
    /// The database exists but its key is in none of the stores.
    KeyMissing {
        db: PathBuf,
        /// The store the key should be in (`keychain` or `file`), or `None`
        /// when no store had it and none was recorded.
        store: Option<&'static str>,
    },
    /// The database exists, a key was found, and it does not decrypt it (or
    /// the file is not a database).
    KeyWrongOrCorrupt {
        db: PathBuf,
    },
    /// The marker names a store this build does not offer, or that store
    /// failed. Never a reason to make a new key.
    KeyStore(String),
    /// A migration failed; the pre-migration snapshot was restored.
    MigrationFailed {
        message: String,
        restored_from: Option<PathBuf>,
    },
    Io(std::io::Error),
    Db(rusqlite::Error),
}

impl fmt::Display for OpenError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            OpenError::KeyMissing { db, store } => {
                let where_ = match store {
                    Some("keychain") => "its key is not in the keychain",
                    Some("file") => "its key file (acta.key) is missing",
                    _ => "its key was not found",
                };
                write!(f, "the database {} exists but {where_}", db.display())
            }
            OpenError::KeyWrongOrCorrupt { db } => write!(
                f,
                "the key does not open the database {} (wrong key or damaged file)",
                db.display()
            ),
            OpenError::KeyStore(e) => write!(f, "key store: {e}"),
            OpenError::MigrationFailed {
                message,
                restored_from,
            } => match restored_from {
                Some(p) => write!(
                    f,
                    "database upgrade failed ({message}); restored the snapshot {}",
                    p.display()
                ),
                None => write!(f, "database upgrade failed ({message})"),
            },
            OpenError::Io(e) => write!(f, "{e}"),
            OpenError::Db(e) => write!(f, "{e}"),
        }
    }
}

impl std::error::Error for OpenError {}

impl From<std::io::Error> for OpenError {
    fn from(e: std::io::Error) -> Self {
        OpenError::Io(e)
    }
}

impl From<rusqlite::Error> for OpenError {
    fn from(e: rusqlite::Error) -> Self {
        OpenError::Db(e)
    }
}

/// Error of a query or command on an open store.
#[derive(Debug)]
pub enum Error {
    /// No live record with this id (or it is in the trash).
    NotFound(String),
    /// The request breaks a rule: empty title, wrong level, cross-project move.
    Invalid(String),
    /// A knowledge write named a revision that is no longer current.
    StaleRevision {
        current: i64,
    },
    /// The record cannot be restored while its parent is in the trash.
    ParentDeleted(String),
    /// The database was written by a newer Acta whose changes this build must
    /// not overwrite (`min_compatible_version`); restart after the update.
    ReadOnly,
    /// A contact cannot move to a level that some of its uses would not
    /// see (data.md request 22): the places naming it outside, as short
    /// ids with the field.
    ContactInUse {
        contact: String,
        level: String,
        places: Vec<(String, &'static str)>,
    },
    /// A reference to a contact the record cannot see.
    OutOfScope {
        contact: String,
        record: String,
        level: String,
    },
    /// A backup of a newer format than this build reads.
    FormatTooNew {
        found: i64,
        supported: i64,
    },
    /// A payload older than the first one a backup held: a plaintext
    /// export of Acta 0.3 to 0.6, which no Acta imports any more.
    FormatTooOld {
        found: i64,
        oldest: i64,
    },
    /// The passphrase does not open the backup (or the part of the file
    /// that checks it is damaged: the two cannot be told apart).
    WrongPassphrase,
    /// The backup opened with its passphrase but is cut short or altered
    /// further on. Nothing was imported.
    BackupDamaged,
    /// A new backup's passphrase is shorter than the minimum, in
    /// characters.
    PassphraseTooShort {
        min: usize,
    },
    /// A file larger than an import reads; sizes in bytes.
    FileTooLarge {
        size: u64,
        limit: u64,
    },
    /// A file over the attachment limit (ADR 0012, 2); sizes in bytes.
    AttachmentTooLarge {
        size: u64,
        limit: u64,
    },
    /// The owner already holds the most files it may (ADR 0012, 2).
    TooManyFiles {
        limit: i64,
    },
    /// A file an editor stored ahead of its row is no longer there (a purge
    /// took it while the editor was open).
    StagedGone,
    /// An export with files would be larger than an import reads (ADR
    /// 0012, 9); sizes in bytes. The export without files works.
    ExportTooLarge {
        size: u64,
        limit: u64,
    },
    /// The vault (ADR 0018) does not exist yet.
    NoVault,
    /// The vault exists already: there is one per database.
    VaultExists,
    /// A new master password is shorter than the minimum, in characters.
    MasterPasswordTooShort {
        min: usize,
    },
    /// The master password does not unwrap the vault key (or the part of
    /// the key record that checks it is damaged).
    WrongMasterPassword,
    /// The recovery key does not unwrap the vault key: a valid key of
    /// another vault (ADR 0018, amendment).
    WrongRecoveryKey,
    /// The vault has no recovery key yet (made on macOS or Linux).
    NoRecoveryKey,
    /// The vault has no master password (made on Windows: it opens with
    /// Windows Hello or its recovery key).
    NoMasterPassword,
    /// Windows Hello is not set up for the vault on this computer.
    NoHelloWrap,
    /// Windows Hello signed, but its signature does not open the vault:
    /// Windows Hello was reset, the TPM cleared, or this is another
    /// computer.
    HelloMismatch,
    /// The vault's key record cannot be read at all: the vault cannot be
    /// unlocked; public fields are intact.
    VaultKeyDamaged,
    /// A sealed value of this entry does not open under the vault key: it
    /// was altered or damaged.
    SecretDamaged(String),
    /// This entry's secrets are sealed under a backup's key and wait for
    /// that backup's passphrase or its vault's own key (ADR 0018, 9).
    FromBackup(String),
    Io(std::io::Error),
    Json(serde_json::Error),
    Db(rusqlite::Error),
}

impl Error {
    /// The write named a record that is no longer there: it would fail the
    /// same way each time, unlike a busy database.
    pub fn is_broken_reference(&self) -> bool {
        matches!(self, Error::Db(rusqlite::Error::SqliteFailure(e, _))
            if e.extended_code == rusqlite::ffi::SQLITE_CONSTRAINT_FOREIGNKEY)
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::NotFound(what) => write!(f, "{what} not found"),
            Error::Invalid(why) => f.write_str(why),
            Error::StaleRevision { current } => {
                write!(f, "stale revision: the current revision is {current}")
            }
            Error::ParentDeleted(what) => write!(f, "{what} is in the trash; restore it first"),
            Error::ContactInUse {
                contact,
                level,
                places,
            } => {
                let shown: Vec<String> = places
                    .iter()
                    .take(3)
                    .map(|(id, field)| format!("{id} ({field})"))
                    .collect();
                let more = if places.len() > 3 {
                    format!(" +{}", places.len() - 3)
                } else {
                    String::new()
                };
                write!(
                    f,
                    "{contact} is named outside {level}: {}{more}; change those first",
                    shown.join(", ")
                )
            }
            Error::OutOfScope {
                contact,
                record,
                level,
            } => write!(
                f,
                "{contact} is not visible from {record} (it belongs to {level})"
            ),
            Error::ReadOnly => f.write_str(
                "the database was upgraded by a newer Acta; restart Acta, or the Claude Code session, to finish the update",
            ),
            Error::FormatTooNew { found, supported } => write!(
                f,
                "this file is format {found}; this Acta reads up to format {supported}. Update Acta."
            ),
            Error::FormatTooOld { found, oldest } => write!(
                f,
                "this file is format {found}, a plaintext export from before backups; Acta imports backups (format {oldest} and later) only"
            ),
            Error::WrongPassphrase => f.write_str("wrong passphrase"),
            Error::BackupDamaged => {
                f.write_str("the backup is damaged or incomplete; nothing was imported")
            }
            Error::PassphraseTooShort { min } => {
                write!(f, "a passphrase needs at least {min} characters")
            }
            Error::FileTooLarge { size, limit } => {
                let mib = |b: &u64| b.div_ceil(1024 * 1024);
                write!(
                    f,
                    "the file is too large to import ({} MiB; the limit is {} MiB)",
                    mib(size),
                    mib(limit)
                )
            }
            Error::AttachmentTooLarge { size, limit } => {
                write!(
                    f,
                    "the file is {}; the limit is {} per file",
                    crate::files::size_label(*size as i64),
                    crate::files::size_label(*limit as i64)
                )
            }
            Error::ExportTooLarge { size, limit } => write!(
                f,
                "with its files this backup would be about {}, over the {} an import reads; back up without files (acta export --no-files): names and sizes stay",
                crate::files::size_label(*size as i64),
                crate::files::size_label(*limit as i64)
            ),
            Error::StagedGone => write!(
                f,
                "the file was removed while the editor was open; add it again"
            ),
            Error::TooManyFiles { limit } => write!(
                f,
                "{limit} files is the most a note, an entry or a description can hold"
            ),
            Error::NoVault => f.write_str("there is no vault yet; create it in Acta"),
            Error::VaultExists => f.write_str("the vault exists already"),
            Error::MasterPasswordTooShort { min } => {
                write!(f, "a master password needs at least {min} characters")
            }
            Error::WrongMasterPassword => f.write_str("wrong master password"),
            Error::WrongRecoveryKey => f.write_str("this is not the recovery key of this vault"),
            Error::NoRecoveryKey => f.write_str("the vault has no recovery key yet"),
            Error::NoMasterPassword => {
                f.write_str("the vault has no master password; open it with its recovery key")
            }
            Error::NoHelloWrap => {
                f.write_str("Windows Hello is not set up for the vault on this computer")
            }
            Error::HelloMismatch => {
                f.write_str("Windows Hello no longer opens the vault on this computer")
            }
            Error::VaultKeyDamaged => f.write_str(
                "the vault's key record is damaged, so the vault cannot be unlocked; titles, usernames and sites are intact",
            ),
            Error::SecretDamaged(entry) => {
                write!(f, "some values of {entry} could not be decrypted; they may be damaged")
            }
            Error::FromBackup(entry) => write!(
                f,
                "{entry} came from another vault's backup; its secrets open with that backup's passphrase or that vault's own key"
            ),
            Error::Io(e) => write!(f, "{e}"),
            Error::Json(e) => write!(f, "{e}"),
            Error::Db(e) => write!(f, "{e}"),
        }
    }
}

impl std::error::Error for Error {}

impl From<std::io::Error> for Error {
    fn from(e: std::io::Error) -> Self {
        Error::Io(e)
    }
}

impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        Error::Db(e)
    }
}

impl From<serde_json::Error> for Error {
    fn from(e: serde_json::Error) -> Self {
        Error::Json(e)
    }
}

pub type Result<T, E = Error> = std::result::Result<T, E>;
