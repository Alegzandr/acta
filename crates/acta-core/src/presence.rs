//! Session presence (docs/design/data.md request 2, ADR 0005 amendment): which
//! Claude Code sessions are live, where they are focused and what they are
//! doing, so the app can show it.
//!
//! Presence lives in its own encrypted database, `presence.db`, next to the
//! main one and opened with the same key. It is local and ephemeral: never
//! exported, never in a snapshot, deleted and recreated when it cannot be
//! read. Keeping it apart means the heartbeats of running sessions never wake
//! the app's watcher on the main database (every commit there reloads every
//! page), and the app watches this file on its own.
//!
//! One row per Claude Code session, written only by that session's `acta mcp`
//! process (at start, on a heartbeat, on Acta's `mcp_tool` hooks and when the
//! agent writes to Acta). What a row may hold is fixed: the opaque session id,
//! the focus ids, an opaque launch token, its instance number, times, a coarse state, the name of
//! the last tool, and a one-line activity taken from what the agent itself
//! wrote to Acta (a `log` text, a knowledge title). Never prompt text, tool
//! input or output, or file content.

use crate::db::{self, ChangeWatcher, Mode};
use crate::error::{OpenError, Result};
use crate::keys::Key;
use crate::model::{EpicId, KbId, Owner, ProjectId, TopicId};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

pub const PRESENCE_FILE: &str = "presence.db";

/// A live session writes `alive_at` this often.
pub const HEARTBEAT_MS: i64 = 30_000;
/// A session whose heartbeat is older than this is gone (crashed, killed,
/// machine asleep): three missed beats.
pub const STALE_MS: i64 = 3 * HEARTBEAT_MS;
/// Rows that ended or went stale are deleted after this.
const PRUNE_MS: i64 = crate::time::MS_PER_DAY;
/// State changes are written at once; the same state again (a run of tool
/// calls) at most this often.
pub const THROTTLE_MS: i64 = 15_000;
/// How long an open starts over while the file is busy.
const OPEN_RETRY: Duration = Duration::from_secs(5);
/// The activity line is cut to this many characters.
pub const ACTIVITY_CHARS: usize = 100;

/// Columns added since the first `presence.db`, for files made before them:
/// the knowledge entries the session last touched (ADR 0015, 6: ids,
/// revisions and times only), its number on its page ("Claude 2"), and the
/// record its agent works on when that is not the focus (`-` for none).
const ADDED: [(&str, &str); 3] = [
    ("kb_recent", "TEXT"),
    ("instance", "INTEGER"),
    ("works_on", "TEXT"),
];

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    project_id INTEGER NOT NULL,
    focus TEXT,
    launch TEXT,
    started_at INTEGER NOT NULL,
    activity_at INTEGER NOT NULL,
    alive_at INTEGER NOT NULL,
    state TEXT NOT NULL,
    tool TEXT,
    activity TEXT,
    ended_at INTEGER
) STRICT;
";

/// What a session is doing, coarse on purpose.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum SessionState {
    /// A prompt was submitted, a tool ran or a subagent started.
    Working,
    /// Blocked on the human: a permission prompt or a question.
    Waiting,
    /// The turn ended; nothing runs.
    Idle,
    Ended,
}

impl SessionState {
    pub fn as_str(self) -> &'static str {
        match self {
            SessionState::Working => "working",
            SessionState::Waiting => "waiting",
            SessionState::Idle => "idle",
            SessionState::Ended => "ended",
        }
    }

    pub fn parse(s: &str) -> Option<SessionState> {
        Some(match s {
            "working" => SessionState::Working,
            "waiting" => SessionState::Waiting,
            "idle" => SessionState::Idle,
            "ended" => SessionState::Ended,
            _ => return None,
        })
    }
}

/// One session as stored.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LiveSession {
    /// Claude Code's session id: opaque, compared only.
    pub id: String,
    pub project: ProjectId,
    /// Where the session is shown: a topic or an epic; `None` is the
    /// project itself.
    pub focus: Option<Owner>,
    /// The record its agent works on: `focus`, unless a session of Acta's
    /// terminal turned to another one than its page.
    pub works_on: Option<Owner>,
    /// The token of the Acta terminal that started it (`ACTA_LAUNCH`).
    pub launch: Option<String>,
    /// Its number among its page's sessions in Acta ("Claude 2").
    pub instance: Option<u32>,
    pub started_at: i64,
    pub activity_at: i64,
    pub alive_at: i64,
    pub state: SessionState,
    /// Short name of the last tool (`Bash`, `Edit`, `acta log`).
    pub tool: Option<String>,
    /// One line from what the agent wrote to Acta.
    pub activity: Option<String>,
}

impl LiveSession {
    /// Whether the session counts as running at `now`.
    pub fn is_live(&self, now: i64) -> bool {
        self.state != SessionState::Ended && now - self.alive_at < STALE_MS
    }

    /// Its number, when another of Acta's sessions among `live` is on its
    /// page: only then is it named "Claude 2" (layout.md 4.5.1). One of the
    /// same number does not count: a `claude -p` it ran inherits its own.
    pub fn number_among(&self, live: &[LiveSession]) -> Option<u32> {
        self.instance.filter(|n| {
            live.iter().any(|l| {
                l.instance.is_some_and(|m| m != *n)
                    && (l.project, l.focus) == (self.project, self.focus)
            })
        })
    }
}

/// What a session registers with when it starts.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NewSession {
    pub id: String,
    pub project: ProjectId,
    pub focus: Option<Owner>,
    pub works_on: Option<Owner>,
    pub launch: Option<String>,
    pub instance: Option<u32>,
}

/// A connection to `presence.db`.
pub struct Presence {
    conn: Connection,
    path: PathBuf,
    key: Key,
}

impl Presence {
    /// Opens `presence.db` in `data_dir` with the database key, creating it.
    /// A file the key does not open (left by an earlier key) is deleted and
    /// created again: presence is rebuilt by the sessions within a minute.
    ///
    /// While another process creates the file, SQLite refuses the switch to
    /// WAL at once instead of waiting (it would have to upgrade its lock),
    /// so a busy open starts over; no attempt starts after [`OPEN_RETRY`].
    pub(crate) fn open(data_dir: &Path, key: &Key) -> Result<Presence, OpenError> {
        let path = data_dir.join(PRESENCE_FILE);
        let start = Instant::now();
        let conn = loop {
            match connect(&path, key) {
                Err(OpenError::Db(e)) if db::is_busy(&e) && start.elapsed() < OPEN_RETRY => {
                    std::thread::sleep(Duration::from_millis(10));
                }
                done => break done?,
            }
        };
        Ok(Presence {
            conn,
            path,
            key: key.clone(),
        })
    }

    /// A watcher on its own connection, for the app.
    pub fn watcher(&self) -> Result<ChangeWatcher> {
        let conn = db::connect(&self.path, &self.key, Mode::Live { create: false })
            .map_err(crate::store::open_to_error)?;
        Ok(ChangeWatcher::new(conn)?)
    }

    /// Starts (or restarts, for the same id) a session.
    pub fn register(&mut self, s: &NewSession, now: i64) -> Result<()> {
        self.conn.execute(
            "INSERT INTO sessions (id, project_id, focus, launch, started_at, activity_at,
                 alive_at, state, instance, works_on)
             VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?5, 'idle', ?6, ?7)
             ON CONFLICT (id) DO UPDATE SET project_id = excluded.project_id,
                 focus = excluded.focus, works_on = excluded.works_on, launch = coalesce(excluded.launch, launch),
                 instance = iif(excluded.launch IS NULL, instance, excluded.instance),
                 alive_at = excluded.alive_at, state = 'idle', ended_at = NULL",
            rusqlite::params![
                s.id,
                s.project.0,
                s.focus.map(|f| f.to_string()),
                s.launch,
                now,
                s.instance,
                works_on_text(s.focus, s.works_on)
            ],
        )?;
        Ok(())
    }

    pub fn heartbeat(&mut self, id: &str, now: i64) -> Result<()> {
        self.conn.execute(
            "UPDATE sessions SET alive_at = ?2 WHERE id = ?1 AND ended_at IS NULL",
            rusqlite::params![id, now],
        )?;
        Ok(())
    }

    /// A new state; `tool` replaces the last tool name when given.
    pub fn set_state(
        &mut self,
        id: &str,
        state: SessionState,
        tool: Option<&str>,
        now: i64,
    ) -> Result<()> {
        let ended = (state == SessionState::Ended).then_some(now);
        self.conn.execute(
            "UPDATE sessions SET state = ?2, tool = coalesce(?3, tool), activity_at = ?4,
                 alive_at = ?4, ended_at = ?5
             WHERE id = ?1",
            rusqlite::params![id, state.as_str(), tool, now, ended],
        )?;
        Ok(())
    }

    /// The activity line, cut to one line of [`ACTIVITY_CHARS`].
    pub fn set_activity(&mut self, id: &str, text: &str, now: i64) -> Result<()> {
        let line = activity_line(text);
        if line.is_empty() {
            return Ok(());
        }
        self.conn.execute(
            "UPDATE sessions SET activity = ?2, activity_at = ?3, alive_at = ?3 WHERE id = ?1",
            rusqlite::params![id, line, now],
        )?;
        Ok(())
    }

    /// Where the session is shown, and what its agent works on.
    pub fn set_focus(
        &mut self,
        id: &str,
        project: ProjectId,
        focus: Option<Owner>,
        works_on: Option<Owner>,
    ) -> Result<()> {
        self.conn.execute(
            "UPDATE sessions SET project_id = ?2, focus = ?3, works_on = ?4 WHERE id = ?1",
            rusqlite::params![
                id,
                project.0,
                focus.map(|f| f.to_string()),
                works_on_text(focus, works_on)
            ],
        )?;
        Ok(())
    }

    /// Claude Code gave the same process a new session id (`/clear`).
    pub fn rename(&mut self, old: &str, new: &str) -> Result<()> {
        if old == new {
            return Ok(());
        }
        let tx = self.conn.transaction()?;
        tx.execute("DELETE FROM sessions WHERE id = ?1", [new])?;
        tx.execute(
            "UPDATE sessions SET id = ?2 WHERE id = ?1",
            rusqlite::params![old, new],
        )?;
        tx.commit()?;
        Ok(())
    }

    /// The knowledge entries this session last read or wrote (ADR 0015, 6):
    /// at most [`KB_RECENT`], newest first.
    pub fn set_kb_recent(&mut self, id: &str, touched: &[KbTouch]) -> Result<()> {
        let text: Vec<String> = touched
            .iter()
            .take(KB_RECENT)
            .map(|t| format!("{}:{}:{}", t.id.0, t.rev, t.at))
            .collect();
        self.conn.execute(
            "UPDATE sessions SET kb_recent = ?2 WHERE id = ?1",
            rusqlite::params![id, text.join(",")],
        )?;
        Ok(())
    }

    /// Other live sessions that touched `entry` since `since`: what they
    /// work on and when (newest first).
    pub fn kb_touched_elsewhere(
        &mut self,
        me: Option<&str>,
        entry: KbId,
        since: i64,
        now: i64,
    ) -> Result<Vec<(Option<Owner>, i64)>> {
        Ok(self
            .kb_touches_elsewhere(me, entry, since, now)?
            .into_iter()
            .map(|(_, on, at)| (on, at))
            .collect())
    }

    /// [`Presence::kb_touched_elsewhere`] with each session's id, so a
    /// reader can tell a write (a revision of that session) from a read.
    pub fn kb_touches_elsewhere(
        &mut self,
        me: Option<&str>,
        entry: KbId,
        since: i64,
        now: i64,
    ) -> Result<Vec<(String, Option<Owner>, i64)>> {
        let recent: Vec<(String, Option<String>)> = {
            let mut stmt = self
                .conn
                .prepare("SELECT id, kb_recent FROM sessions WHERE kb_recent IS NOT NULL")?;
            stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<rusqlite::Result<_>>()?
        };
        let live = self.live(now)?;
        let mut out = Vec::new();
        for (id, text) in recent {
            if Some(id.as_str()) == me {
                continue;
            }
            let Some(s) = live.iter().find(|l| l.id == id) else {
                continue;
            };
            let at = parse_kb_recent(text.as_deref().unwrap_or(""))
                .into_iter()
                .filter(|t| t.id == entry && t.at >= since)
                .map(|t| t.at)
                .max();
            if let Some(at) = at {
                out.push((id, s.works_on, at));
            }
        }
        out.sort_by_key(|x| std::cmp::Reverse(x.2));
        Ok(out)
    }

    pub fn get(&self, id: &str) -> Result<Option<LiveSession>> {
        Ok(self
            .conn
            .query_row(&format!("{SELECT} WHERE id = ?1"), [id], row)
            .optional()?)
    }

    /// The live sessions, newest activity first. Rows ended or stale for
    /// a day are deleted on the way.
    pub fn live(&mut self, now: i64) -> Result<Vec<LiveSession>> {
        self.conn.execute(
            "DELETE FROM sessions WHERE coalesce(ended_at, alive_at) < ?1",
            [now - PRUNE_MS],
        )?;
        let mut stmt = self
            .conn
            .prepare(&format!("{SELECT} ORDER BY activity_at DESC, id"))?;
        let rows = stmt.query_map([], row)?;
        let mut out = Vec::new();
        for r in rows {
            let r = r?;
            if r.is_live(now) {
                out.push(r);
            }
        }
        Ok(out)
    }
}

/// Entries a session remembers in its row.
pub const KB_RECENT: usize = 3;

/// A knowledge entry a session read or wrote, at a revision.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct KbTouch {
    pub id: KbId,
    pub rev: i64,
    pub at: i64,
}

/// `4:3:1700000000000,9:1:...` (ids, revisions, times; nothing else).
pub fn parse_kb_recent(text: &str) -> Vec<KbTouch> {
    text.split(',')
        .filter_map(|item| {
            let mut p = item.split(':');
            Some(KbTouch {
                id: KbId(p.next()?.trim().parse().ok()?),
                rev: p.next()?.trim().parse().ok()?,
                at: p.next()?.trim().parse().ok()?,
            })
        })
        .collect()
}

const SELECT: &str = "SELECT id, project_id, focus, launch, started_at, activity_at, alive_at,
    state, tool, activity, instance, works_on FROM sessions";

fn missing_columns(conn: &Connection) -> rusqlite::Result<Vec<(&'static str, &'static str)>> {
    let mut stmt = conn.prepare("SELECT name FROM pragma_table_info('sessions')")?;
    let have: Vec<String> = stmt
        .query_map([], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    Ok(ADDED
        .into_iter()
        .filter(|(name, _)| !have.iter().any(|h| h == name))
        .collect())
}

/// One attempt of [`Presence::open`].
fn connect(path: &Path, key: &Key) -> Result<Connection, OpenError> {
    let mut conn = match db::connect(path, key, Mode::Live { create: true }) {
        Err(OpenError::KeyWrongOrCorrupt { .. }) => {
            for suffix in ["", "-wal", "-shm"] {
                let mut p = path.to_path_buf().into_os_string();
                p.push(suffix);
                let _ = std::fs::remove_file(PathBuf::from(p));
            }
            db::connect(path, key, Mode::Live { create: true })?
        }
        other => other?,
    };
    prepare(&mut conn)?;
    Ok(conn)
}

/// Creates the table and its later columns. Several processes make the
/// first open at the same moment (a session starting while the app or
/// `acta sessions` reads), so what is missing is looked up again under the
/// write lock: the second one finds it done instead of failing.
fn prepare(conn: &mut Connection) -> rusqlite::Result<()> {
    if missing_columns(conn)?.is_empty() {
        return Ok(());
    }
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    tx.execute_batch(SCHEMA)?;
    for (name, kind) in missing_columns(&tx)? {
        tx.execute_batch(&format!("ALTER TABLE sessions ADD COLUMN {name} {kind}"))?;
    }
    tx.commit()
}

fn row(r: &rusqlite::Row<'_>) -> rusqlite::Result<LiveSession> {
    let focus: Option<String> = r.get(2)?;
    let focus = focus.as_deref().and_then(parse_focus);
    let state: String = r.get(7)?;
    let works_on: Option<String> = r.get(11)?;
    Ok(LiveSession {
        id: r.get(0)?,
        project: ProjectId(r.get(1)?),
        focus,
        // Absent when it is the focus.
        works_on: works_on.map_or(focus, |w| parse_focus(&w)),
        launch: r.get(3)?,
        started_at: r.get(4)?,
        activity_at: r.get(5)?,
        alive_at: r.get(6)?,
        state: SessionState::parse(&state).unwrap_or(SessionState::Idle),
        tool: r.get(8)?,
        activity: r.get(9)?,
        instance: r.get(10)?,
    })
}

/// Written only when it differs from the focus, so an older Acta that moves
/// the focus of the row alone leaves nothing out of date here.
fn works_on_text(focus: Option<Owner>, works_on: Option<Owner>) -> Option<String> {
    (works_on != focus).then(|| works_on.map_or_else(|| "-".to_owned(), |o| o.to_string()))
}

fn parse_focus(s: &str) -> Option<Owner> {
    if let Some(t) = TopicId::parse(s) {
        return Some(Owner::Topic(t));
    }
    EpicId::parse(s).map(Owner::Epic)
}

/// The first non-empty line of `text`, whitespace collapsed, cut at
/// [`ACTIVITY_CHARS`] with an ellipsis.
pub fn activity_line(text: &str) -> String {
    let line = text
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .unwrap_or("");
    let line: String = line.split_whitespace().collect::<Vec<_>>().join(" ");
    if line.chars().count() <= ACTIVITY_CHARS {
        return line;
    }
    let mut cut: String = line.chars().take(ACTIVITY_CHARS - 1).collect();
    cut.push('\u{2026}');
    cut
}

/// A tool name as people read it: `mcp__plugin_acta_acta__log` is
/// `acta log`, `mcp__github__create_issue` is `github create_issue`, a
/// built-in tool keeps its name. At most 40 characters, no control
/// characters (the name comes from the hook payload).
pub fn short_tool(name: &str) -> Option<String> {
    let name = name.trim();
    if name.is_empty() || name.starts_with("${") {
        return None;
    }
    let short = match name.strip_prefix("mcp__") {
        Some(rest) => {
            let (server, tool) = rest.split_once("__").unwrap_or((rest, ""));
            let server = server
                .strip_prefix("plugin_")
                .map(|s| s.split_once('_').map_or(s, |(_, srv)| srv))
                .unwrap_or(server);
            format!("{server} {tool}").trim().to_owned()
        }
        None => name.to_owned(),
    };
    let clean: String = short.chars().filter(|c| !c.is_control()).take(40).collect();
    (!clean.is_empty()).then_some(clean)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::keys::Key;

    fn open() -> (tempfile::TempDir, Presence) {
        let dir = tempfile::tempdir().unwrap();
        let key = Key::generate().unwrap();
        let p = Presence::open(dir.path(), &key).unwrap();
        (dir, p)
    }

    fn new(id: &str) -> NewSession {
        NewSession {
            id: id.into(),
            project: ProjectId(1),
            focus: Some(Owner::Topic(TopicId(12))),
            works_on: Some(Owner::Topic(TopicId(12))),
            launch: Some("launch-a".into()),
            instance: Some(2),
        }
    }

    #[test]
    fn a_session_lives_while_it_beats_and_ends_or_goes_stale() {
        let (_d, mut p) = open();
        p.register(&new("s1"), 1_000).unwrap();
        let live = p.live(1_000).unwrap();
        assert_eq!(live.len(), 1);
        assert_eq!(live[0].state, SessionState::Idle);
        assert_eq!(live[0].focus, Some(Owner::Topic(TopicId(12))));
        assert_eq!(live[0].launch.as_deref(), Some("launch-a"));
        assert_eq!(live[0].instance, Some(2));

        // No beat for STALE_MS: gone from the live list, row kept.
        assert!(p.live(1_000 + STALE_MS).unwrap().is_empty());
        assert!(p.get("s1").unwrap().is_some());
        // A beat brings it back.
        p.heartbeat("s1", 1_000 + STALE_MS).unwrap();
        assert_eq!(p.live(1_000 + STALE_MS).unwrap().len(), 1);

        p.set_state("s1", SessionState::Ended, None, 2_000 + STALE_MS)
            .unwrap();
        assert!(p.live(2_000 + STALE_MS).unwrap().is_empty());
        // Ended rows ignore beats, and are pruned after a day.
        p.heartbeat("s1", 3_000 + STALE_MS).unwrap();
        assert!(p.live(3_000 + STALE_MS).unwrap().is_empty());
        p.live(3_000 + STALE_MS + PRUNE_MS).unwrap();
        assert!(p.get("s1").unwrap().is_none());
    }

    #[test]
    fn states_tools_activity_focus_and_rename() {
        let (_d, mut p) = open();
        p.register(&new("s1"), 0).unwrap();
        p.set_state("s1", SessionState::Working, Some("Bash"), 10)
            .unwrap();
        p.set_state("s1", SessionState::Waiting, None, 20).unwrap();
        p.set_activity("s1", "\n  WAL on;   GUI and CLI write\nsecond line", 30)
            .unwrap();
        p.set_focus("s1", ProjectId(1), Some(Owner::Epic(EpicId(3))), None)
            .unwrap();
        p.rename("s1", "s2").unwrap();
        assert!(p.get("s1").unwrap().is_none());
        let s = p.get("s2").unwrap().unwrap();
        assert_eq!(s.state, SessionState::Waiting);
        assert_eq!(s.tool.as_deref(), Some("Bash"));
        assert_eq!(s.activity.as_deref(), Some("WAL on; GUI and CLI write"));
        assert_eq!(s.focus, Some(Owner::Epic(EpicId(3))));
        assert_eq!(s.works_on, None);
        assert_eq!(s.activity_at, 30);
        // A restart with the same id comes back idle, launch kept.
        p.register(
            &NewSession {
                launch: None,
                instance: None,
                ..new("s2")
            },
            40,
        )
        .unwrap();
        let s = p.get("s2").unwrap().unwrap();
        assert_eq!(s.state, SessionState::Idle);
        assert_eq!(s.launch.as_deref(), Some("launch-a"));
        assert_eq!(s.instance, Some(2));
        // Resumed in another terminal of Acta: its launch and its number.
        p.register(
            &NewSession {
                launch: Some("launch-b".into()),
                instance: Some(1),
                ..new("s2")
            },
            50,
        )
        .unwrap();
        let s = p.get("s2").unwrap().unwrap();
        assert_eq!(
            (s.launch.as_deref(), s.instance),
            (Some("launch-b"), Some(1))
        );
    }

    #[test]
    fn a_session_is_numbered_only_beside_another_on_its_page() {
        let (_d, mut p) = open();
        p.register(&new("s2"), 0).unwrap();
        let outside = NewSession {
            launch: None,
            instance: None,
            ..new("outside")
        };
        p.register(&outside, 0).unwrap();
        let other_page = NewSession {
            focus: Some(Owner::Topic(TopicId(51))),
            instance: Some(1),
            ..new("elsewhere")
        };
        p.register(&other_page, 0).unwrap();
        let number = |p: &mut Presence, id: &str| {
            let live = p.live(0).unwrap();
            live.iter()
                .find(|s| s.id == id)
                .unwrap()
                .number_among(&live)
        };
        assert_eq!(number(&mut p, "s2"), None);
        // One it started inherits its number: still one instance.
        p.register(&new("child"), 0).unwrap();
        assert_eq!(number(&mut p, "s2"), None);
        let first = NewSession {
            instance: Some(1),
            ..new("s1")
        };
        p.register(&first, 0).unwrap();
        assert_eq!(number(&mut p, "s1"), Some(1));
        assert_eq!(number(&mut p, "s2"), Some(2));
        assert_eq!(number(&mut p, "outside"), None);
        assert_eq!(number(&mut p, "elsewhere"), None);
    }

    #[test]
    fn a_file_from_an_earlier_version_gains_its_columns() {
        let dir = tempfile::tempdir().unwrap();
        let key = Key::generate().unwrap();
        let conn = db::connect(
            &dir.path().join(PRESENCE_FILE),
            &key,
            Mode::Live { create: true },
        )
        .unwrap();
        conn.execute_batch(SCHEMA).unwrap();
        conn.execute_batch(
            "INSERT INTO sessions (id, project_id, focus, started_at, activity_at, alive_at, state)
             VALUES ('old', 1, 'T-12', 0, 0, 0, 'idle')",
        )
        .unwrap();
        drop(conn);
        let mut p = Presence::open(dir.path(), &key).unwrap();
        p.register(&new("s1"), 0).unwrap();
        let live = p.live(0).unwrap();
        assert_eq!(live.len(), 2);
        let old = p.get("old").unwrap().unwrap();
        assert_eq!(old.instance, None);
        assert_eq!(old.works_on, Some(Owner::Topic(TopicId(12))));
        assert_eq!(p.get("s1").unwrap().unwrap().instance, Some(2));
    }

    /// A session registering while another process makes the same first
    /// open (`acta sessions`, the app, a second session): none may fail, or
    /// its session would show only at the next heartbeat.
    #[test]
    fn first_opens_at_the_same_moment_all_register() {
        for _ in 0..20 {
            let dir = tempfile::tempdir().unwrap();
            let key = Key::generate().unwrap();
            let gate = std::sync::Barrier::new(6);
            std::thread::scope(|s| {
                for i in 0..6 {
                    let (dir, key, gate) = (dir.path(), &key, &gate);
                    s.spawn(move || {
                        gate.wait();
                        let mut p = Presence::open(dir, key).unwrap();
                        p.register(&new(&format!("s{i}")), 0).unwrap();
                    });
                }
            });
            let mut p = Presence::open(dir.path(), &key).unwrap();
            assert_eq!(p.live(0).unwrap().len(), 6);
        }
    }

    /// The same, held still: SQLite refuses the switch to WAL at once while
    /// another connection writes the new file.
    #[test]
    fn an_open_waits_for_the_process_creating_the_file() {
        let dir = tempfile::tempdir().unwrap();
        let key = Key::generate().unwrap();
        db::initialize_sqlite();
        let other = Connection::open(dir.path().join(PRESENCE_FILE)).unwrap();
        other
            .execute_batch(&format!(
                "PRAGMA key = \"x'{}'\"; BEGIN IMMEDIATE;",
                key.to_hex().as_str()
            ))
            .unwrap();
        std::thread::scope(|s| {
            let open = s.spawn(|| Presence::open(dir.path(), &key).map(|_| ()));
            std::thread::sleep(Duration::from_millis(200));
            assert!(!open.is_finished());
            other.execute_batch("ROLLBACK").unwrap();
            open.join().unwrap().unwrap();
        });
    }

    #[test]
    fn a_file_from_another_key_is_replaced() {
        let dir = tempfile::tempdir().unwrap();
        let mut p = Presence::open(dir.path(), &Key::generate().unwrap()).unwrap();
        p.register(&new("s1"), 0).unwrap();
        drop(p);
        let mut p = Presence::open(dir.path(), &Key::generate().unwrap()).unwrap();
        assert!(p.live(0).unwrap().is_empty());
    }

    #[test]
    fn activity_and_tool_names_are_short_and_plain() {
        let long = "x".repeat(300);
        assert_eq!(activity_line(&long).chars().count(), ACTIVITY_CHARS);
        assert_eq!(activity_line("  \n\n"), "");
        assert_eq!(
            short_tool("mcp__plugin_acta_acta__log").as_deref(),
            Some("acta log")
        );
        assert_eq!(
            short_tool("mcp__plugin_acta_browser__open").as_deref(),
            Some("browser open")
        );
        assert_eq!(
            short_tool("mcp__github__create_issue").as_deref(),
            Some("github create_issue")
        );
        assert_eq!(short_tool("Bash").as_deref(), Some("Bash"));
        assert_eq!(short_tool("${tool_name}"), None);
        assert_eq!(short_tool(""), None);
        assert_eq!(short_tool("a\u{7}b").as_deref(), Some("ab"));
    }
}
