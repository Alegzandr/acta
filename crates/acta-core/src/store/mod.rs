//! The store: one open, encrypted database and the typed queries and commands
//! the app, the CLI and the MCP server share.
//!
//! A `Store` owns one connection. It is `Send`, not `Sync`: the GUI keeps it
//! on a background executor and never calls it from the UI thread. Each
//! command is one `BEGIN IMMEDIATE` transaction (ADR 0003); no read
//! transaction is held between calls. List calls return summaries and pages
//! (ADR 0005); bodies are read one record at a time.

mod attachments;
mod backup;
mod exchange;
mod folders;
mod handover;
mod imports;
mod imports_people;
mod imports_restore;
mod imports_undo;
mod kb;
mod kb_quality;
mod overview;
mod people;
mod purge;
mod questions;
mod records;
mod search;
mod seen;
mod timeline;
mod transcripts;
mod trash;
mod trash_dates;
pub(crate) mod vault;

pub use attachments::{
    AttachSource, AttachmentReader, AttachmentVersion, CHUNK_BYTES, FileTotals, LARGE_FILE_BYTES,
    MAX_FILE_BYTES, MAX_FILES_PER_OWNER, NAME_MAX, OpenCopy, Purged, Staged, VERSIONS_KEPT,
    VERSIONS_KEPT_MS, clean_name, stage_with,
};
pub use backup::{
    BACKUP_EXTENSION, MIN_PASSPHRASE_CHARS, Passphrase, Strength, check_backup_file, is_backup,
    strength,
};
pub use exchange::{
    ExportFile, FORMAT_NAME, FORMAT_VERSION, ImportCounts, ImportReport, MAX_IMPORT_BYTES,
    OLDEST_FORMAT_VERSION, XAttachment, XBlob, XContact, XEntry, XEpic, XFolder, XKb, XKbLink,
    XKbPair, XNote, XProfile, XProject, XQuestion, XReport, XRevision, XStamp, XTopic, XTranscript,
    XTranscriptOutput,
};
pub use folders::{AUTO_MEMORY_PREFIX, FolderResolution, VisibleFolder, VisibleFolders};
pub use handover::Handover;
pub use imports::{
    CreatePlan, Field, Import, ImportAction, ImportCtx, ImportDone, ImportFacts, ImportItem,
    ImportKey, ImportKind, ImportLink, ImportOrigin, ImportPart, ImportPlan, KbSettled, Known,
    MAX_IMPORT_PARTS, PART_WINDOW_MS, Parent, PlanAction, PlanItem, PlanValue, SOURCE_LABEL_MAX,
    Target, field_hash,
};
pub use imports_restore::RestoredImport;
pub use imports_undo::{UndoBlocked, UndoLink, UndoOutcome, UndoPreview};
pub use kb::{
    KbCounts, KbEdit, KbFilter, KbPlace, KbRevisionSummary, KbStates, KbUpdate, KbWriteCtx, NewKb,
};
pub use kb_quality::{
    CANDIDATES, KbBranchTrace, KbCandidate, KbFinding, KbLink, KbLinkTarget, KbLogRow,
    KbMergeTrace, KbPair, KbQualityReport, KbSource, KbStateTrace, KbSuccessor, KbVerifyTrace,
    MAX_SUPERSEDES, QUALITY_LOG_DAYS, RETIRE_REASON_MAX, SCAN_PAGE, SOURCE_TEXT_MAX, ScanPage,
    UNMERGE_WINDOW_MS,
};
pub use overview::{
    IDLE_DAYS, INBOX_DAYS, Overview, OverviewEpic, OverviewFilter, OverviewItem, STALE_MEMORY_DAYS,
    Scope, WEEK_DAYS,
};
pub use people::{
    ADDRESS_MAX, ContactPatch, ContactSummary, DETAIL_MAX, MergeTrace, ReportTargets, level_name,
};
pub use purge::{PurgePreview, PurgeReport, Skipped};
pub use questions::{ANSWER_MAX, NewQuestion, QUESTION_MAX, QuestionFilter, decision_body};
pub use records::{EpicPatch, NewTopic, ProjectPatch, TopicFilter, TopicPatch};
pub use search::{SNIPPET_CLOSE, SNIPPET_OPEN, SearchHit, SearchKind, SearchQuery};
pub use seen::Unread;
pub use timeline::{EntryFilter, NewEntry};
pub use transcripts::{
    NewTranscript, TRANSCRIPT_OUTPUTS_MAX, TRANSCRIPT_PEOPLE_MAX, TRANSCRIPT_SOURCE_MAX,
    TRANSCRIPT_TITLE_MAX, TranscriptPatch,
};
pub use trash::{
    ImportTrash, Refused, RestoreBlocked, RestoredMany, TRASH_RETENTION_MS, TrashImport, TrashItem,
    TrashRow,
};
pub use trash_dates::{Leaves, TRASH_NOTICE_MS, TrashMaintenance};
pub use vault::{VaultImport, XVault, XVaultEntry, XVaultField, XVaultKey, XVaultSecret};

use crate::db::{self, ChangeWatcher, Mode, Opened};
use crate::error::{Error, OpenError, Result};
use crate::keys::{Key, KeyStores};
use crate::model::{Author, EpicId, Owner, ProjectId, Stamp, TopicId};
use crate::paths::{self, BaseDirs, Os};
use crate::schema;
use crate::snapshots::{self, Snapshot, SnapshotKind};
use rusqlite::{Connection, OptionalExtension, Row, Savepoint, Transaction, TransactionBehavior};
use std::path::{Path, PathBuf};

pub use crate::db::DB_FILE;

/// Where the database is and how its key is found. Tests pass a temporary
/// directory and a [`crate::keys::MemoryKeyStore`].
#[derive(Clone)]
pub struct StoreConfig {
    pub data_dir: PathBuf,
    pub keys: KeyStores,
}

impl StoreConfig {
    /// The real location and the OS key stores (ADR 0003). `None` when the
    /// base directories are not known.
    pub fn os_default() -> Option<StoreConfig> {
        let data_dir = paths::data_dir(Os::CURRENT, &BaseDirs::from_env())?;
        let keys = KeyStores::os_default(&data_dir);
        Some(StoreConfig { data_dir, keys })
    }
}

/// What [`Store::snapshot_if_due`] did.
#[derive(Clone, Debug)]
pub struct Daily {
    pub snapshot: Snapshot,
    pub trash: TrashMaintenance,
}

pub struct Store {
    pub(crate) conn: Connection,
    key: Key,
    data_dir: PathBuf,
    opened: Opened,
    /// Cleared for good once a newer Acta raised the minimum compatible
    /// schema above this build's, at open or later (ADR 0004).
    writable: std::cell::Cell<bool>,
    /// `PRAGMA data_version` when the minimum was last read: another
    /// connection's commit changes it, so a write re-reads the minimum only
    /// then.
    data_version: std::cell::Cell<i64>,
    /// Set when the last rewrite of the hooks' pre-check file failed.
    link_index_failed: std::cell::Cell<bool>,
    /// Contacts lifted by moves since the last [`Store::take_lifts`].
    lifts: std::cell::RefCell<Vec<crate::model::Lift>>,
    /// Pending blobs this process staged for an open editor: the purge
    /// leaves them alone, however old (ADR 0012, 4).
    held: std::collections::HashSet<i64>,
}

/// `meta` key raised by the second release of a two-step destructive change
/// (ADR 0003); a build whose schema is older refuses to write.
const META_MIN_COMPATIBLE: &str = "min_compatible_version";
/// Page cache of the main connection, in KiB (16 MiB; SQLite's default is
/// 2,000 KiB). `presence.db` keeps the default.
const PAGE_CACHE_KIB: i64 = 16_384;
/// When the user last exported (data model request 5). Local, not exported.
const META_LAST_EXPORT: &str = "last_export_at";

impl Store {
    /// Opens the database, creating it and its key on first run, and brings
    /// the schema up to date. See [`OpenError`] for the cases the UI turns
    /// into key-loss recovery.
    pub fn open(config: &StoreConfig) -> Result<Store, OpenError> {
        Self::open_with(config, schema::MIGRATIONS)
    }

    pub(crate) fn open_with(config: &StoreConfig, steps: &[&str]) -> Result<Store, OpenError> {
        let (mut conn, key, opened, lock) = db::open_or_init(&config.data_dir, &config.keys)?;
        db::migrate(&mut conn, &config.data_dir, &key, steps)?;
        drop(lock);
        // A cap, filled only as pages are read; decrypted pages stay in
        // memory (ADR 0003 changelog). Sized for the Overview's budget.
        conn.execute_batch(&format!("PRAGMA cache_size = -{PAGE_CACHE_KIB};"))?;
        let data_version = data_version(&conn)?;
        let writable = schema_is_compatible(&conn);
        Ok(Store {
            conn,
            key,
            data_dir: config.data_dir.clone(),
            opened,
            writable: std::cell::Cell::new(writable),
            data_version: std::cell::Cell::new(data_version),
            link_index_failed: std::cell::Cell::new(false),
            lifts: std::cell::RefCell::new(Vec::new()),
            held: std::collections::HashSet::new(),
        })
    }

    /// Whether this open created the database.
    pub fn was_created(&self) -> bool {
        self.opened == Opened::Created
    }

    /// `false` when a newer Acta raised the minimum compatible schema.
    pub fn is_writable(&self) -> bool {
        self.writable.get()
    }

    /// Behaves from now on as a database a newer Acta made read-only: for
    /// tests in other crates of what happens then.
    #[doc(hidden)]
    pub fn force_read_only(&mut self) {
        self.writable.set(false);
    }

    pub fn data_dir(&self) -> &Path {
        &self.data_dir
    }

    pub fn db_path(&self) -> PathBuf {
        self.data_dir.join(DB_FILE)
    }

    /// A watcher on its own connection; see [`ChangeWatcher`].
    pub fn watcher(&self) -> Result<ChangeWatcher> {
        let conn = db::connect(&self.db_path(), &self.key, Mode::Live { create: false })
            .map_err(open_to_error)?;
        Ok(ChangeWatcher::new(conn)?)
    }

    /// `PRAGMA cipher_version` and `cipher_provider`: a CI test asserts them
    /// so a build that links a plain SQLite fails (ADR 0003).
    pub fn cipher_info(&self) -> Result<(String, String)> {
        let version = self
            .conn
            .query_row("PRAGMA cipher_version", [], |r| r.get(0))?;
        let provider = self
            .conn
            .query_row("PRAGMA cipher_provider", [], |r| r.get(0))?;
        Ok((version, provider))
    }

    /// A 32-byte secret for another purpose, derived from the database key:
    /// `HMAC-SHA256(key, label)`. Every process that can open the database
    /// derives the same value, so nothing new is stored (ADR 0010: the agent
    /// browser's pipe key, label `acta agent-browser ipc v1`). The key
    /// itself never leaves the store; the result is wiped when dropped.
    pub fn derive_secret(&self, label: &[u8]) -> zeroize::Zeroizing<[u8; 32]> {
        self.key.derive(label)
    }

    // ---- snapshots (ADR 0006) ----

    pub fn snapshot(&self, kind: SnapshotKind) -> Result<Snapshot> {
        snapshots::take(&self.conn, &self.data_dir, kind)
    }

    /// Takes the daily snapshot if none was taken today (UTC), then purges
    /// what is due: the trash (data.md 11, request 30), old versions of files
    /// and unnamed blobs (ADR 0012, 4). Without the snapshot nothing is
    /// purged, so it still holds what went. The app calls this on a
    /// background thread after start and once a day; hooks, the CLI and the
    /// MCP server do not.
    pub fn snapshot_if_due(&mut self) -> Result<Option<Daily>> {
        // The one-time switch to incremental auto-vacuum after the schema 6
        // upgrade: here, so only the app runs it (see
        // [`Store::enable_incremental_vacuum`]).
        if self.writable.get() {
            self.enable_incremental_vacuum()?;
        }
        let all = snapshots::list(&self.data_dir)?;
        let now = crate::time::now_ms();
        if snapshots::daily_due(&all, now) {
            let snapshot = self.snapshot(SnapshotKind::Daily)?;
            let mut trash = TrashMaintenance::default();
            if self.writable.get() {
                let done = self.trash_maintenance(now);
                self.purge_attachments(now)?;
                trash = done?;
            }
            Ok(Some(Daily { snapshot, trash }))
        } else {
            Ok(None)
        }
    }

    /// Switches a database upgraded to schema 6 to incremental
    /// auto-vacuum with one `VACUUM` (ADR 0012, 4). The app's background
    /// maintenance and `acta setup` call it; it gives up at once when
    /// another connection is busy (`Ok(false)`), to be tried later.
    pub fn enable_incremental_vacuum(&mut self) -> Result<bool> {
        self.check_writable()?;
        if !self.conn.is_autocommit() {
            return Ok(false);
        }
        Ok(db::enable_incremental_vacuum(&self.conn)?)
    }

    pub fn snapshots(&self) -> Result<Vec<Snapshot>> {
        snapshots::list(&self.data_dir)
    }

    /// Replaces the live database with a snapshot, after taking a `restore`
    /// snapshot of the current state. Other processes see an ordinary commit.
    pub fn restore_snapshot(&mut self, snapshot: &Path) -> Result<()> {
        self.check_writable()?;
        let _lock = db::InitLock::acquire(&self.data_dir)?;
        // Open the source first, and keep it out of retention: restoring a
        // `restore` snapshot must not delete it by taking the next one.
        let src = db::connect(snapshot, &self.key, db::Mode::Snapshot).map_err(open_to_error)?;
        snapshots::take_protecting(
            &self.conn,
            &self.data_dir,
            SnapshotKind::Restore,
            Some(snapshot),
        )?;
        db::restore_from(&mut self.conn, &src).map_err(open_to_error)?;
        drop(src);
        db::migrate(
            &mut self.conn,
            &self.data_dir,
            &self.key,
            schema::MIGRATIONS,
        )
        .map_err(open_to_error)?;
        let _ = self.refresh_link_index();
        Ok(())
    }

    // ---- session presence ----

    /// A connection to the presence database beside this one, opened with
    /// the same key (see [`crate::presence`]).
    pub fn presence(&self) -> Result<crate::presence::Presence> {
        crate::presence::Presence::open(&self.data_dir, &self.key).map_err(open_to_error)
    }

    // ---- local values ----

    /// A value of this installation, kept in the encrypted database and never
    /// exported: the agent focus per session and per worktree (ADR 0005).
    pub fn local_value(&self, key: &str) -> Result<Option<String>> {
        Ok(self
            .conn
            .query_row(
                "SELECT value FROM meta WHERE key = ?1",
                [format!("local.{key}")],
                |r| r.get(0),
            )
            .optional()?)
    }

    /// Sets (`Some`) or removes (`None`) a local value.
    pub fn set_local_value(&mut self, key: &str, value: Option<&str>) -> Result<()> {
        let key = format!("local.{key}");
        let tx = self.write()?;
        match value {
            Some(v) => tx.execute(
                "INSERT INTO meta (key, value) VALUES (?1, ?2)
                 ON CONFLICT (key) DO UPDATE SET value = excluded.value",
                rusqlite::params![key, v],
            )?,
            None => tx.execute("DELETE FROM meta WHERE key = ?1", [key])?,
        };
        tx.commit()?;
        Ok(())
    }

    /// Every local value whose key starts with `prefix`, keys as passed to
    /// [`Store::set_local_value`].
    pub fn local_values(&self, prefix: &str) -> Result<Vec<(String, String)>> {
        let mut stmt = self
            .conn
            .prepare("SELECT key, value FROM meta WHERE substr(key, 1, ?2) = ?1 ORDER BY key")?;
        let full = format!("local.{prefix}");
        let rows = stmt.query_map(rusqlite::params![full, full.chars().count() as i64], |r| {
            let k: String = r.get(0)?;
            Ok((k["local.".len()..].to_owned(), r.get(1)?))
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    // ---- export history (request 5) ----

    /// Records that the user saved an export now.
    pub fn record_export(&mut self) -> Result<()> {
        let tx = self.write()?;
        tx.execute(
            "INSERT INTO meta (key, value) VALUES (?1, ?2)
             ON CONFLICT (key) DO UPDATE SET value = excluded.value",
            rusqlite::params![META_LAST_EXPORT, crate::time::now_ms().to_string()],
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn last_export_at(&self) -> Result<Option<i64>> {
        let v: Option<String> = self
            .conn
            .query_row(
                "SELECT value FROM meta WHERE key = ?1",
                [META_LAST_EXPORT],
                |r| r.get(0),
            )
            .ok();
        Ok(v.and_then(|v| v.parse().ok()))
    }

    // ---- helpers ----

    /// Refuses once a newer Acta raised the minimum compatible schema, also
    /// while this process runs (a long-lived `acta mcp`, ADR 0004). Outside
    /// a transaction this is a cheap pre-test: [`Store::write`] and
    /// [`Store::atomically`] check again once they hold the write lock.
    pub(crate) fn check_writable(&self) -> Result<()> {
        check_compatible(&self.conn, &self.writable, &self.data_version)
    }

    /// A write transaction (`BEGIN IMMEDIATE`), or a savepoint inside the
    /// transaction of [`Store::atomically`]. The minimum schema is checked
    /// again under the lock, so a newer Acta's migration that committed
    /// while this waited is seen; a refusal rolls back.
    pub(crate) fn write(&mut self) -> Result<Write<'_>> {
        self.check_writable()?;
        if self.conn.is_autocommit() {
            let tx = self
                .conn
                .transaction_with_behavior(TransactionBehavior::Immediate)?;
            check_compatible(&tx, &self.writable, &self.data_version)?;
            Ok(Write::Tx(tx))
        } else {
            Ok(Write::Nested(self.conn.savepoint()?))
        }
    }

    /// Runs `f` in one `BEGIN IMMEDIATE` transaction: every command it calls
    /// commits with it or not at all, and what `f` reads cannot change under
    /// it (other processes wait). `f` returning an error rolls everything
    /// back. This is how the app checks a value and writes in one step (the
    /// undo of the app compares the current value first).
    pub fn atomically<R>(&mut self, f: impl FnOnce(&mut Store) -> Result<R>) -> Result<R> {
        self.check_writable()?;
        if !self.conn.is_autocommit() {
            return f(self);
        }
        self.conn.execute_batch("BEGIN IMMEDIATE")?;
        // The guard rolls back when it is dropped without a successful
        // COMMIT: an error from `f`, a failed COMMIT, or a panic in `f`.
        let mut guard = TxGuard {
            store: self,
            committed: false,
        };
        // Again under the lock: a newer Acta may have committed meanwhile.
        guard.store.check_writable()?;
        let value = f(guard.store)?;
        guard.store.conn.execute_batch("COMMIT")?;
        guard.committed = true;
        Ok(value)
    }
}

/// The check of [`Store::check_writable`], on `conn` (the store's, or its
/// open transaction). The minimum is re-read only when another connection
/// committed since the last check, so the usual cost is one
/// `PRAGMA data_version`; once too old, the store stays read-only.
fn check_compatible(
    conn: &Connection,
    writable: &std::cell::Cell<bool>,
    last_version: &std::cell::Cell<i64>,
) -> Result<()> {
    if !writable.get() {
        return Err(Error::ReadOnly);
    }
    let version = data_version(conn)?;
    if version != last_version.get() {
        last_version.set(version);
        if !schema_is_compatible(conn) {
            writable.set(false);
            return Err(Error::ReadOnly);
        }
    }
    Ok(())
}

/// Changes whenever another connection commits to the database.
fn data_version(conn: &Connection) -> rusqlite::Result<i64> {
    conn.query_row("PRAGMA data_version", [], |r| r.get(0))
}

/// Whether no newer Acta raised `meta.min_compatible_version` above this
/// build's schema.
fn schema_is_compatible(conn: &Connection) -> bool {
    let min: Option<i64> = conn
        .query_row(
            "SELECT value FROM meta WHERE key = ?1",
            [META_MIN_COMPATIBLE],
            |r| r.get::<_, String>(0),
        )
        .ok()
        .and_then(|v| v.parse().ok());
    min.is_none_or(|min| min <= schema::SCHEMA_VERSION)
}

/// Rolls back the transaction of [`Store::atomically`] unless it committed.
struct TxGuard<'a> {
    store: &'a mut Store,
    committed: bool,
}

impl Drop for TxGuard<'_> {
    fn drop(&mut self) {
        if !self.committed && !self.store.conn.is_autocommit() {
            let _ = self.store.conn.execute_batch("ROLLBACK");
        }
    }
}

/// The transaction of one command: its own, or a savepoint when the command
/// runs inside [`Store::atomically`].
pub(crate) enum Write<'a> {
    Tx(Transaction<'a>),
    Nested(Savepoint<'a>),
}

impl Write<'_> {
    pub(crate) fn commit(self) -> rusqlite::Result<()> {
        match self {
            Write::Tx(tx) => tx.commit(),
            Write::Nested(sp) => sp.commit(),
        }
    }
}

impl std::ops::Deref for Write<'_> {
    type Target = Connection;

    fn deref(&self) -> &Connection {
        match self {
            Write::Tx(tx) => tx,
            Write::Nested(sp) => sp,
        }
    }
}

pub(crate) fn open_to_error(e: OpenError) -> Error {
    match e {
        OpenError::Io(e) => Error::Io(e),
        OpenError::Db(e) => Error::Db(e),
        other => Error::Io(std::io::Error::other(other.to_string())),
    }
}

pub(crate) fn new_uuid() -> String {
    uuid::Uuid::now_v7().to_string()
}

/// The common columns, in the order [`stamp`] reads them.
pub(crate) const STAMP_COLS: &str =
    "uuid, created_at, updated_at, updated_by, deleted_at, deleted_by";

/// Reads [`STAMP_COLS`] starting at column `at`.
pub(crate) fn stamp(row: &Row<'_>, at: usize) -> rusqlite::Result<Stamp> {
    Ok(Stamp {
        uuid: row.get(at)?,
        created_at: row.get(at + 1)?,
        updated_at: row.get(at + 2)?,
        updated_by: row.get::<_, Author>(at + 3)?,
        deleted_at: row.get(at + 4)?,
        deleted_by: row.get(at + 5)?,
    })
}

/// The owner columns of a live owner: project, epic, topic.
pub(crate) fn owner_ids(
    conn: &Connection,
    owner: Owner,
) -> Result<(i64, Option<i64>, Option<i64>)> {
    use records::{read_epic, read_project, read_topic};
    Ok(match owner {
        Owner::Project(id) => (read_project(conn, id)?.id.0, None, None),
        Owner::Epic(id) => (read_epic(conn, id)?.project.0, Some(id.0), None),
        Owner::Topic(id) => (read_topic(conn, id)?.project.0, None, Some(id.0)),
    })
}

/// Reads an owner from `project_id, epic_id, topic_id` columns at `at`.
pub(crate) fn owner_at(row: &Row<'_>, at: usize) -> rusqlite::Result<Owner> {
    let project: i64 = row.get(at)?;
    let epic: Option<i64> = row.get(at + 1)?;
    let topic: Option<i64> = row.get(at + 2)?;
    Ok(match (epic, topic) {
        (_, Some(t)) => Owner::Topic(TopicId(t)),
        (Some(e), None) => Owner::Epic(EpicId(e)),
        (None, None) => Owner::Project(ProjectId(project)),
    })
}

/// SQL condition selecting rows owned exactly by `owner` (no alias).
pub(crate) fn owner_condition(owner: Owner) -> String {
    match owner {
        Owner::Project(id) => {
            format!(
                "project_id = {} AND epic_id IS NULL AND topic_id IS NULL",
                id.0
            )
        }
        Owner::Epic(id) => format!("epic_id = {}", id.0),
        Owner::Topic(id) => format!("topic_id = {}", id.0),
    }
}

/// A title or text that must not be blank.
pub(crate) fn required(field: &str, value: &str) -> Result<String> {
    let v = value.trim();
    if v.is_empty() {
        Err(Error::Invalid(format!("{field} must not be empty")))
    } else {
        Ok(v.to_owned())
    }
}

#[cfg(test)]
pub(crate) mod test_support {
    use super::*;
    use crate::keys::MemoryKeyStore;

    pub struct TestStore {
        pub store: Store,
        pub keys: MemoryKeyStore,
        pub dir: tempfile::TempDir,
    }

    impl TestStore {
        pub fn config(&self) -> StoreConfig {
            StoreConfig {
                data_dir: self.dir.path().to_path_buf(),
                keys: self.keys.stores(),
            }
        }
    }

    pub fn open() -> TestStore {
        let dir = tempfile::tempdir().unwrap();
        let keys = MemoryKeyStore::new();
        let config = StoreConfig {
            data_dir: dir.path().to_path_buf(),
            keys: keys.stores(),
        };
        let store = Store::open(&config).unwrap();
        TestStore { store, keys, dir }
    }
}

#[cfg(test)]
mod attachments_tests;
#[cfg(test)]
mod imports_tests;
#[cfg(test)]
mod imports_undo_tests;
#[cfg(test)]
mod kb_quality_tests;
#[cfg(test)]
mod purge_tests;
#[cfg(test)]
mod questions_tests;
#[cfg(test)]
mod search_tests;
#[cfg(test)]
mod tests;
#[cfg(test)]
mod transcripts_tests;
#[cfg(test)]
mod trash_dates_tests;
