//! Opening the encrypted database (ADR 0003): the open protocol, the
//! per-connection pragmas, the migration ladder with its pre-migration
//! snapshot and self-restore (ADR 0006), and change polling.

use crate::error::OpenError;
use crate::fsutil;
use crate::keys::{Key, KeyStore, KeyStores, MARKER_FILE};
use crate::snapshots::{self, SnapshotKind};
use rusqlite::{Connection, ErrorCode, OpenFlags, TransactionBehavior};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

/// File name of the database inside the data directory.
pub const DB_FILE: &str = "acta.db";
const LOCK_FILE: &str = "acta.init.lock";
/// The WAL is truncated back to this size after a checkpoint.
const JOURNAL_SIZE_LIMIT: i64 = 4 * 1024 * 1024;
const BUSY_TIMEOUT: Duration = Duration::from_secs(5);

/// How a connection is used.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Mode {
    /// The live database: WAL, foreign keys.
    Live { create: bool },
    /// A snapshot file: read only, its journal mode untouched.
    Snapshot,
}

/// Opens one connection with a raw key and applies the pragmas in the order
/// of ADR 0003. A key that does not decrypt the file is `KeyWrongOrCorrupt`.
pub(crate) fn connect(path: &Path, key: &Key, mode: Mode) -> Result<Connection, OpenError> {
    initialize_sqlite();
    let mut flags = OpenFlags::SQLITE_OPEN_NO_MUTEX;
    match mode {
        Mode::Live { create } => {
            flags |= OpenFlags::SQLITE_OPEN_READ_WRITE;
            if create {
                flags |= OpenFlags::SQLITE_OPEN_CREATE;
            }
        }
        Mode::Snapshot => flags |= OpenFlags::SQLITE_OPEN_READ_ONLY,
    }
    let conn = Connection::open_with_flags(path, flags)?;
    // SQLCipher logs decryption failures to stderr by default; we report them.
    conn.execute_batch("PRAGMA cipher_log_level = NONE;")?;
    // Raw key: no PBKDF2. Must be the first statement that touches the file.
    let sql = zeroize::Zeroizing::new(format!("PRAGMA key = \"x'{}'\";", key.to_hex().as_str()));
    conn.execute_batch(&sql)?;
    conn.busy_timeout(BUSY_TIMEOUT)?;
    // The first real read: where a wrong key surfaces as SQLITE_NOTADB.
    match conn.query_row("SELECT count(*) FROM sqlite_master", [], |r| {
        r.get::<_, i64>(0)
    }) {
        Ok(_) => {}
        Err(rusqlite::Error::SqliteFailure(e, _)) if e.code == ErrorCode::NotADatabase => {
            return Err(OpenError::KeyWrongOrCorrupt {
                db: path.to_path_buf(),
            });
        }
        Err(e) => return Err(e.into()),
    }
    // A new file starts with incremental auto-vacuum (ADR 0012, 4): set
    // before its first page is written, it needs no VACUUM.
    if let Mode::Live { create: true } = mode {
        let empty: i64 = conn.pragma_query_value(None, "page_count", |r| r.get(0))?;
        if empty == 0 {
            conn.execute_batch("PRAGMA auto_vacuum = INCREMENTAL;")?;
        }
    }
    if let Mode::Live { .. } = mode {
        conn.execute_batch(&format!(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = ON;
             PRAGMA journal_size_limit = {JOURNAL_SIZE_LIMIT};"
        ))?;
    }
    Ok(conn)
}

/// Initialises SQLite, and SQLCipher with it, once per process and before
/// any connection. SQLCipher sets up its crypto provider, mutexes and
/// private heap in `SQLITE_EXTRA_INIT` (`sqlcipher_extra_init`), which
/// `sqlite3_initialize` runs after it has already marked SQLite as
/// initialised and outside its init mutex. Two threads opening the first
/// connections of a process at the same moment could therefore have one
/// open before the provider existed, and fail with a database error (seen
/// on a loaded Linux CI runner). Here the first caller runs the whole
/// initialisation, extra step included, and every other caller waits for
/// it to finish.
pub(crate) fn initialize_sqlite() {
    static INIT: std::sync::Once = std::sync::Once::new();
    INIT.call_once(|| {
        // SAFETY: `sqlite3_initialize` may be called at any time and any
        // number of times; its result is checked by the first open.
        unsafe {
            rusqlite::ffi::sqlite3_initialize();
        }
    });
}

/// What [`open_or_init`] found.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Opened {
    Created,
    Existing,
}

/// The open protocol of ADR 0003. The only code allowed to create a key or a
/// database; it never creates either over an existing database file.
///
/// | database | key | result |
/// |---|---|---|
/// | absent | absent | generate, store, read back, create |
/// | absent | present | create with that key |
/// | present | absent | `KeyMissing`, nothing touched |
/// | present | does not decrypt | `KeyWrongOrCorrupt`, nothing touched |
///
/// Returns the init lock still held: the caller keeps it until migrations
/// are done, so two processes never migrate or restore at the same time.
pub(crate) fn open_or_init(
    dir: &Path,
    stores: &KeyStores,
) -> Result<(Connection, Key, Opened, InitLock), OpenError> {
    fsutil::create_private_dir(dir)?;
    let lock = InitLock::acquire(dir)?;
    let (conn, key, opened) = open_locked(dir, stores)?;
    Ok((conn, key, opened, lock))
}

/// Exclusive lock on `acta.init.lock`: serialises first runs, migrations and
/// snapshot restores between processes (GUI and MCP starting together).
/// Released when dropped.
pub(crate) struct InitLock(fs::File);

impl InitLock {
    pub(crate) fn acquire(dir: &Path) -> std::io::Result<InitLock> {
        let file = fs::File::create(dir.join(LOCK_FILE))?;
        file.lock()?;
        Ok(InitLock(file))
    }
}

impl Drop for InitLock {
    fn drop(&mut self) {
        let _ = self.0.unlock();
    }
}

fn open_locked(dir: &Path, stores: &KeyStores) -> Result<(Connection, Key, Opened), OpenError> {
    let db = dir.join(DB_FILE);
    let marker = read_marker(dir)?;
    let store_err = |e: crate::keys::KeyStoreError| OpenError::KeyStore(e.0);

    if db.exists() {
        let mut checked = None;
        let key = match &marker {
            Some(name) => {
                let store = named_store(stores, name)?;
                checked = Some(store.name());
                store.load().map_err(store_err)?
            }
            // No marker: look in every store, and record the one that has it.
            None => {
                let mut found = None;
                let mut last_err = None;
                for store in &stores.0 {
                    match store.load() {
                        Ok(Some(key)) => {
                            found = Some((key, store.name()));
                            break;
                        }
                        Ok(None) => {}
                        Err(e) => last_err = Some(e),
                    }
                }
                match (found, last_err) {
                    (Some((key, name)), _) => {
                        write_marker(dir, name)?;
                        Some(key)
                    }
                    (None, Some(e)) => return Err(store_err(e)),
                    (None, None) => None,
                }
            }
        };
        let key = key.ok_or(OpenError::KeyMissing {
            db: db.clone(),
            store: checked,
        })?;
        let conn = connect(&db, &key, Mode::Live { create: false })?;
        return Ok((conn, key, Opened::Existing));
    }

    let (key, name) = match &marker {
        Some(name) => {
            let store = named_store(stores, name)?;
            (
                key_for_new_db(store.as_ref()).map_err(store_err)?,
                store.name(),
            )
        }
        None => {
            let mut chosen = None;
            let mut last_err = None;
            for store in &stores.0 {
                match key_for_new_db(store.as_ref()) {
                    Ok(key) => {
                        chosen = Some((key, store.name()));
                        break;
                    }
                    Err(e) => last_err = Some(e),
                }
            }
            match chosen {
                Some(c) => c,
                None => {
                    return Err(OpenError::KeyStore(
                        last_err.map_or_else(|| "no key store".into(), |e| e.0),
                    ));
                }
            }
        }
    };
    if marker.is_none() {
        write_marker(dir, name)?;
    }
    let conn = connect(&db, &key, Mode::Live { create: true })?;
    for suffix in ["", "-wal", "-shm"] {
        fsutil::make_private(&PathBuf::from(format!("{}{suffix}", db.display())))?;
    }
    Ok((conn, key, Opened::Created))
}

/// The key a new database gets from a store: the one already there, or a new
/// one, stored and read back before any data is written with it.
fn key_for_new_db(store: &dyn KeyStore) -> Result<Key, crate::keys::KeyStoreError> {
    if let Some(key) = store.load()? {
        return Ok(key);
    }
    let key = Key::generate().map_err(|e| crate::keys::KeyStoreError(e.to_string()))?;
    store.save(&key)?;
    if store.load()?.as_ref() != Some(&key) {
        return Err(crate::keys::KeyStoreError(
            "the key store did not return the key it was given".into(),
        ));
    }
    Ok(key)
}

/// The key the marker names, if its store holds one (Reset Acta). `None`
/// when there is no marker, no such store or no key: nothing to check with.
pub(crate) fn marked_key(dir: &Path, stores: &KeyStores) -> Option<(Key, Arc<dyn KeyStore>)> {
    let name = read_marker(dir).ok()??;
    let store = stores.by_name(&name)?.clone();
    let key = store.load().ok()??;
    Some((key, store))
}

/// What [`probe_alone`] found.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Probe {
    /// No other connection has the database open; the meta value asked
    /// for, if any.
    Alone(Option<String>),
    /// Another connection has it open (another process, or this one).
    Busy,
    /// The key does not open it.
    Unreadable,
}

/// Whether any other connection has the database open, and the meta value
/// `meta_key`, read on the same connection (Reset Acta). In WAL mode every
/// open connection holds a shared lock on the database file for as long
/// as it is open; a connection in exclusive locking mode needs an
/// exclusive lock at its first read, so it fails at once while any other
/// is open, on every system. The lock is released when this returns.
pub(crate) fn probe_alone(dir: &Path, key: &Key, meta_key: &str) -> Result<Probe, OpenError> {
    initialize_sqlite();
    let path = dir.join(DB_FILE);
    let conn = Connection::open_with_flags(
        &path,
        OpenFlags::SQLITE_OPEN_NO_MUTEX | OpenFlags::SQLITE_OPEN_READ_WRITE,
    )?;
    conn.execute_batch("PRAGMA cipher_log_level = NONE;")?;
    let sql = zeroize::Zeroizing::new(format!("PRAGMA key = \"x'{}'\";", key.to_hex().as_str()));
    conn.execute_batch(&sql)?;
    conn.busy_timeout(Duration::ZERO)?;
    conn.execute_batch("PRAGMA locking_mode = EXCLUSIVE;")?;
    let first = conn.query_row("SELECT count(*) FROM sqlite_master", [], |r| {
        r.get::<_, i64>(0)
    });
    match first {
        Ok(_) => {}
        Err(rusqlite::Error::SqliteFailure(e, _)) if e.code == ErrorCode::NotADatabase => {
            return Ok(Probe::Unreadable);
        }
        Err(rusqlite::Error::SqliteFailure(e, _))
            if matches!(e.code, ErrorCode::DatabaseBusy | ErrorCode::DatabaseLocked) =>
        {
            return Ok(Probe::Busy);
        }
        Err(e) => return Err(e.into()),
    }
    // A write lock too: in rollback mode the read above took a shared lock
    // only.
    match conn.execute_batch("BEGIN EXCLUSIVE; COMMIT;") {
        Ok(()) => {}
        Err(rusqlite::Error::SqliteFailure(e, _))
            if matches!(e.code, ErrorCode::DatabaseBusy | ErrorCode::DatabaseLocked) =>
        {
            return Ok(Probe::Busy);
        }
        Err(e) => return Err(e.into()),
    }
    let value = conn
        .query_row("SELECT value FROM meta WHERE key = ?1", [meta_key], |r| {
            r.get::<_, String>(0)
        })
        .ok();
    Ok(Probe::Alone(value))
}

fn named_store<'a>(stores: &'a KeyStores, name: &str) -> Result<&'a Arc<dyn KeyStore>, OpenError> {
    stores.by_name(name).ok_or_else(|| {
        OpenError::KeyStore(format!(
            "the database's key is kept in `{name}`, which this build does not offer"
        ))
    })
}

fn read_marker(dir: &Path) -> Result<Option<String>, OpenError> {
    match fs::read_to_string(dir.join(MARKER_FILE)) {
        Ok(text) => Ok(Some(text.trim().to_owned()).filter(|t| !t.is_empty())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}

fn write_marker(dir: &Path, name: &str) -> Result<(), OpenError> {
    let mut file = fsutil::create_new_private_file(&dir.join(MARKER_FILE))?;
    file.write_all(name.as_bytes())?;
    file.sync_all()?;
    Ok(())
}

pub(crate) fn user_version(conn: &Connection) -> rusqlite::Result<i64> {
    conn.pragma_query_value(None, "user_version", |r| r.get(0))
}

/// Runs the ladder up to the end of `steps`, under the [`InitLock`]. A
/// database that is behind gets a migration snapshot first. If one of this
/// process's own steps fails (not a busy or locked database) and the
/// database is still behind afterwards, that snapshot is restored into the
/// live database and the error says so. A database ahead of this build is
/// left alone (ADR 0003: an older binary keeps working).
pub(crate) fn migrate(
    conn: &mut Connection,
    dir: &Path,
    key: &Key,
    steps: &[&str],
) -> Result<(), OpenError> {
    let start = user_version(conn)?;
    if start >= steps.len() as i64 {
        return Ok(());
    }
    let snapshot = if start > 0 {
        Some(
            snapshots::take(conn, dir, SnapshotKind::Migration).map_err(|e| match e {
                crate::Error::Io(e) => OpenError::Io(e),
                crate::Error::Db(e) => OpenError::Db(e),
                other => OpenError::Io(std::io::Error::other(other.to_string())),
            })?,
        )
    } else {
        None
    };
    let failure = match run_steps(conn, steps) {
        Ok(()) => return Ok(()),
        Err(f) => f,
    };
    let message = failure.error.to_string();
    let behind = user_version(conn).map_or(true, |v| v < steps.len() as i64);
    match snapshot {
        Some(snap) if failure.own_step && !is_busy(&failure.error) && behind => {
            restore_into(conn, &snap.path, key)?;
            Err(OpenError::MigrationFailed {
                message,
                restored_from: Some(snap.path),
            })
        }
        _ => Err(OpenError::MigrationFailed {
            message,
            restored_from: None,
        }),
    }
}

/// From the attachments schema on, freed pages go back to the file system
/// on a purge (`PRAGMA incremental_vacuum`, ADR 0012, 4). Switching a
/// database made before it takes one `VACUUM`, which rewrites the whole
/// file: only the app (its background maintenance) and `acta setup` run it,
/// never a hook, `acta mcp` or another CLI command, and with a short busy
/// timeout, so it waits for nobody and is tried again later when the
/// database is in use. The migration snapshot was taken before (at open).
/// SQLCipher builds keep temporary data in memory (`SQLITE_TEMP_STORE=2`),
/// so the copy `VACUUM` makes never touches the disk in plaintext. Returns
/// whether the database now runs incrementally.
pub(crate) fn enable_incremental_vacuum(conn: &Connection) -> rusqlite::Result<bool> {
    if user_version(conn)? < crate::schema::INCREMENTAL_VACUUM_FROM {
        return Ok(false);
    }
    if auto_vacuum_mode(conn)? == 2 {
        return Ok(true);
    }
    conn.busy_timeout(VACUUM_BUSY)?;
    let done = conn.execute_batch("PRAGMA auto_vacuum = INCREMENTAL; VACUUM;");
    conn.busy_timeout(BUSY_TIMEOUT)?;
    match done {
        Ok(()) => Ok(auto_vacuum_mode(conn)? == 2),
        Err(e) if is_busy(&e) => Ok(false),
        Err(e) => Err(e),
    }
}

/// How long the one-time `VACUUM` waits for other connections.
const VACUUM_BUSY: Duration = Duration::from_millis(250);

/// `PRAGMA auto_vacuum`: 0 none, 1 full, 2 incremental.
pub(crate) fn auto_vacuum_mode(conn: &Connection) -> rusqlite::Result<i64> {
    conn.pragma_query_value(None, "auto_vacuum", |r| r.get(0))
}

struct StepFailure {
    error: rusqlite::Error,
    /// The error came from executing a step's own SQL, not from waiting for
    /// the write lock or reading the version.
    own_step: bool,
}

pub(crate) fn is_busy(e: &rusqlite::Error) -> bool {
    matches!(
        e,
        rusqlite::Error::SqliteFailure(f, _)
            if matches!(f.code, ErrorCode::DatabaseBusy | ErrorCode::DatabaseLocked)
    )
}

fn run_steps(conn: &mut Connection, steps: &[&str]) -> Result<(), StepFailure> {
    let outside = |error| StepFailure {
        error,
        own_step: false,
    };
    for (i, sql) in steps.iter().enumerate() {
        let to = i as i64 + 1;
        // IMMEDIATE and a re-read: two processes cannot both apply a step.
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(outside)?;
        if user_version(&tx).map_err(outside)? >= to {
            continue;
        }
        let applied = tx
            .execute_batch(sql)
            .and_then(|_| tx.pragma_update(None, "user_version", to));
        if let Err(error) = applied {
            return Err(StepFailure {
                error,
                own_step: true,
            });
        }
        tx.commit().map_err(outside)?;
    }
    Ok(())
}

/// Copies a snapshot over the live database with the backup API, so other
/// processes see it as an ordinary commit (ADR 0003).
pub(crate) fn restore_into(
    conn: &mut Connection,
    snapshot: &Path,
    key: &Key,
) -> Result<(), OpenError> {
    let src = connect(snapshot, key, Mode::Snapshot)?;
    restore_from(conn, &src)
}

/// [`restore_into`] from a snapshot connection already open.
pub(crate) fn restore_from(conn: &mut Connection, src: &Connection) -> Result<(), OpenError> {
    let backup = rusqlite::backup::Backup::new(src, conn)?;
    backup.run_to_completion(256, Duration::from_millis(5), None)?;
    Ok(())
}

/// Detects commits made by other connections, in this process or another,
/// with `PRAGMA data_version` (ADR 0003). Poll it from a background thread
/// (the GUI does every 100 ms while a window is visible) and reload what is
/// shown when it returns `true`. It holds its own connection, so commits made
/// through the [`crate::Store`] are seen too.
pub struct ChangeWatcher {
    conn: Connection,
    last: i64,
}

impl ChangeWatcher {
    pub(crate) fn new(conn: Connection) -> rusqlite::Result<Self> {
        let last = data_version(&conn)?;
        Ok(Self { conn, last })
    }

    /// `true` once for every batch of commits since the previous call.
    pub fn changed(&mut self) -> rusqlite::Result<bool> {
        let now = data_version(&self.conn)?;
        let changed = now != self.last;
        self.last = now;
        Ok(changed)
    }
}

fn data_version(conn: &Connection) -> rusqlite::Result<i64> {
    conn.pragma_query_value(None, "data_version", |r| r.get(0))
}

/// The name an unreadable database is kept under, stamped to the second
/// in UTC: `acta.unreadable-2026-11-21-063012.db`. The key-loss screen
/// computes it once when it opens and shows it, and [`set_aside_unreadable`]
/// uses that same name.
pub fn unreadable_name(ms: i64) -> String {
    let stamp = crate::time::file_stamp(ms);
    format!(
        "acta.unreadable-{}-{}-{}-{}.db",
        &stamp[0..4],
        &stamp[4..6],
        &stamp[6..8],
        &stamp[9..15]
    )
}

/// Key-loss recovery (ADR 0006): moves an unreadable database aside, with
/// its WAL and shared-memory files, so a new one can be created next to it
/// and an export imported into it. Nothing is deleted; the returned path is
/// the database file kept aside. Only on an explicit user action.
pub fn set_aside_unreadable(data_dir: &Path, name: &str) -> std::io::Result<PathBuf> {
    let db = data_dir.join(DB_FILE);
    let aside = data_dir.join(name);
    // Never over a file kept earlier (`rename` replaces it on Unix).
    if aside.exists() {
        return Err(std::io::ErrorKind::AlreadyExists.into());
    }
    fs::rename(&db, &aside)?;
    for suffix in ["-wal", "-shm"] {
        let from = PathBuf::from(format!("{}{suffix}", db.display()));
        if from.exists() {
            fs::rename(&from, PathBuf::from(format!("{}{suffix}", aside.display())))?;
        }
    }
    Ok(aside)
}
