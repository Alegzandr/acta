//! When trashed records leave the trash (data.md 11, request 30; ADR 0006,
//! amendment of 2026-12-24).
//!
//! `trash_dates` holds the date the app shows for each trashed record. The
//! app's daily maintenance assigns the missing ones, moves the ones the user
//! had no time to see, and deletes for good what is due, all in one
//! transaction. A container (project, epic, topic, and a note or an entry
//! for its files) goes at the latest date at or under it, and never while
//! something live is under it. A contact deleted on its own has a date only
//! while nothing names it.

use rusqlite::{Connection, OptionalExtension, params};

use super::purge::{self, KINDS, Rows};
use super::trash::{BATCH, TRASH_RETENTION_MS, cascade, rank, table_of, trashed_above};
use super::{Store, snapshots};
use crate::error::{Error, Result};
use crate::model::{ContactId, Record};
use crate::snapshots::SnapshotKind;
use crate::time::MS_PER_DAY;

/// The least time between giving or moving a date and that date.
pub const TRASH_NOTICE_MS: i64 = 7 * MS_PER_DAY;
/// Two maintenances further apart than this leave a notice: the user may
/// not have opened Acta in between.
const GAP_MS: i64 = 2 * MS_PER_DAY;
/// `meta` key of the time of the last maintenance. In the database, so a
/// restored snapshot brings back its own.
const META_LAST: &str = "trash_maintenance_at";

/// When a row of the trash goes for good.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Leaves {
    /// At the first daily maintenance from this time on.
    On(i64),
    /// Never while something live is under it.
    HoldsLive,
    /// A contact: never while this many records name it, live or trashed.
    Named(u64),
}

/// What a maintenance did to the trash.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct TrashMaintenance {
    /// Rows removed by kind, as in [`super::PurgeReport::counts`].
    pub counts: Vec<(&'static str, u64)>,
    /// What was due and could not go, with the reason (table names, never
    /// content). Tried again at the next maintenance.
    pub failed: Vec<(Record, String)>,
}

/// The date a record deleted at `deleted_at` gets now: 30 days after its
/// delete, or from now when that is past; at least 7 days from now, at most
/// 30. SQL on `x.deleted_at`, with now as `?1`.
fn assigned() -> String {
    format!(
        "min(max(CASE WHEN x.deleted_at > ?1 - {R} THEN x.deleted_at + {R} ELSE ?1 + {R} END,
                 ?1 + {TRASH_NOTICE_MS}), ?1 + {R})",
        R = TRASH_RETENTION_MS
    )
}

/// The date of row `x` as shown: its line's while that line is about this
/// delete, else `fresh`. SQL over `x LEFT JOIN trash_dates d`.
fn shown(fresh: &str) -> String {
    format!(
        "CASE WHEN d.deleted_at IS x.deleted_at THEN min(d.purge_on, ?1 + {TRASH_RETENTION_MS})
              ELSE {fresh} END"
    )
}

/// SQL: contact `x` is a row of the trash, not one that went with its
/// project or epic.
const CONTACT_ALONE: &str = "(CASE
    WHEN x.epic_id IS NOT NULL THEN
        (SELECT coalesce(o.deleted_batch, CAST(o.deleted_at AS TEXT)) FROM epics o WHERE o.id = x.epic_id)
    WHEN x.project_id IS NOT NULL THEN
        (SELECT coalesce(o.deleted_batch, CAST(o.deleted_at AS TEXT)) FROM projects o WHERE o.id = x.project_id)
    END) IS NOT coalesce(x.deleted_batch, CAST(x.deleted_at AS TEXT))";

/// SQL: no record, live or trashed, names contact `x`.
const CONTACT_UNNAMED: &str = "NOT EXISTS (SELECT 1 FROM questions WHERE asked_contact_id = x.id)
    AND NOT EXISTS (SELECT 1 FROM topics WHERE report_contact_id = x.id)
    AND NOT EXISTS (SELECT 1 FROM epics WHERE report_contact_id = x.id)
    AND NOT EXISTS (SELECT 1 FROM notes WHERE report_contact_id = x.id)
    AND NOT EXISTS (SELECT 1 FROM transcript_people WHERE contact_id = x.id)";

fn kind_of(table: &str) -> &'static str {
    KINDS
        .iter()
        .find(|(t, _)| *t == table)
        .map_or("", |(_, kind)| kind)
}

/// Drops the dates of records restored, deleted again or gone, and of
/// contacts that may not have one.
pub(super) fn drop_stale(tx: &Connection) -> rusqlite::Result<()> {
    for (table, kind) in KINDS {
        let extra = if table == "contacts" {
            format!(" AND {CONTACT_ALONE} AND {CONTACT_UNNAMED}")
        } else {
            String::new()
        };
        tx.execute(
            &format!(
                "DELETE FROM trash_dates WHERE kind = '{kind}' AND NOT EXISTS (
                     SELECT 1 FROM {table} x WHERE x.id = trash_dates.record_id
                       AND x.deleted_at = trash_dates.deleted_at{extra})"
            ),
            [],
        )?;
    }
    Ok(())
}

/// Steps 1 and 2: a date for every trashed record, and a notice after a
/// gap. `restored`: the database came back from a snapshot since `last`.
fn assign(tx: &Connection, now: i64, last: Option<i64>, restored: bool) -> rusqlite::Result<()> {
    drop_stale(tx)?;
    for (table, kind) in KINDS {
        // A contact's 30 days start when a maintenance first sees it unnamed.
        let (date, extra) = if table == "contacts" {
            (
                format!("?1 + {TRASH_RETENTION_MS}"),
                format!(" AND {CONTACT_ALONE} AND {CONTACT_UNNAMED}"),
            )
        } else {
            (assigned(), String::new())
        };
        tx.execute(
            &format!(
                "INSERT OR IGNORE INTO trash_dates (kind, record_id, deleted_at, purge_on)
                 SELECT '{kind}', x.id, x.deleted_at, {date} FROM {table} x
                 WHERE x.deleted_at IS NOT NULL{extra}"
            ),
            [now],
        )?;
    }
    if restored {
        tx.execute("UPDATE trash_dates SET noticed = 0", [])?;
    }
    let gap = restored || last.is_some_and(|last| last > now || now - last > GAP_MS);
    if gap {
        // A wrong clock may have cut a date short: never earlier than 30
        // days after the delete. A delete in the future (another computer's
        // clock) keeps its date, or it would move at every gap.
        tx.execute(
            "UPDATE trash_dates SET purge_on = max(purge_on, deleted_at + ?1) WHERE deleted_at <= ?2",
            [TRASH_RETENTION_MS, now],
        )?;
    }
    // A date cut short here (the clock was set back) is not the one that was
    // announced: it gets its notice again.
    tx.execute(
        "UPDATE trash_dates SET purge_on = ?1, noticed = 0 WHERE purge_on > ?1",
        [now + TRASH_RETENTION_MS],
    )?;
    if gap {
        tx.execute(
            "UPDATE trash_dates SET purge_on = ?1, noticed = 1 WHERE noticed = 0 AND purge_on < ?1",
            [now + TRASH_NOTICE_MS],
        )?;
    }
    Ok(())
}

/// When `record`, a row of the trash, goes.
pub(super) fn leaves(tx: &Connection, record: Record, now: i64) -> Result<Leaves> {
    if let Record::Contact(c) = record {
        return contact_leaves(tx, c, now);
    }
    let mut latest: Option<i64> = None;
    for (table, cond) in cascade(record) {
        // A contact that has no date of its own holds nothing back.
        let date = if table == "contacts" {
            format!(
                "CASE WHEN {CONTACT_ALONE} AND {CONTACT_UNNAMED} THEN {} END",
                shown(&format!("?1 + {TRASH_RETENTION_MS}"))
            )
        } else {
            shown(&assigned())
        };
        let (live, on): (i64, Option<i64>) = tx.query_row(
            &format!(
                "SELECT count(*) FILTER (WHERE x.deleted_at IS NULL),
                        max(CASE WHEN x.deleted_at IS NOT NULL THEN {date} END)
                 FROM (SELECT * FROM {table} WHERE {cond}) x
                 LEFT JOIN trash_dates d ON d.kind = '{kind}' AND d.record_id = x.id
                 WHERE ?1 IS NOT NULL",
                kind = kind_of(table)
            ),
            [now],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        if live > 0 {
            return Ok(Leaves::HoldsLive);
        }
        latest = latest.max(on);
    }
    latest
        .map(Leaves::On)
        .ok_or_else(|| Error::NotFound(record.to_string()))
}

fn contact_leaves(tx: &Connection, c: ContactId, now: i64) -> Result<Leaves> {
    let named = purge::named_outside(tx, c.0, &Rows::new())?;
    if named == 0 {
        let on = tx.query_row(
            &format!(
                "SELECT {} FROM contacts x
                 LEFT JOIN trash_dates d ON d.kind = 'contact' AND d.record_id = x.id
                 WHERE x.id = ?2",
                shown(&format!("?1 + {TRASH_RETENTION_MS}"))
            ),
            params![now, c.0],
            |r| r.get(0),
        )?;
        return Ok(Leaves::On(on));
    }
    // Named only by what goes with its project or epic: it goes with it.
    for above in trashed_above(tx, Record::Contact(c))? {
        if purge::named_outside(tx, c.0, &purge::rows_under(tx, &[above])?)? == 0
            && let Leaves::On(on) = leaves(tx, above, now)?
        {
            return Ok(Leaves::On(on));
        }
    }
    Ok(Leaves::Named(named))
}

/// Drops the dates under `container`, itself included, that leave less than
/// the notice: they passed or came close unseen, while something held it.
/// The next maintenance gives them new ones.
pub(super) fn forget_near_dates(tx: &Connection, container: Record, now: i64) -> Result<()> {
    for (table, cond) in cascade(container) {
        tx.execute(
            &format!(
                "DELETE FROM trash_dates WHERE kind = '{kind}' AND purge_on < ?1
                   AND record_id IN (SELECT id FROM {table} WHERE {cond})",
                kind = kind_of(table)
            ),
            [now + TRASH_NOTICE_MS],
        )?;
    }
    Ok(())
}

impl Store {
    /// Dates the trash, then deletes for good what is due. The app calls it
    /// through [`Store::snapshot_if_due`], once the daily snapshot is taken;
    /// nothing else does.
    pub(super) fn trash_maintenance(&mut self, now: i64) -> Result<TrashMaintenance> {
        let restores: Vec<i64> = snapshots::list(&self.data_dir)?
            .into_iter()
            .filter(|s| s.kind == SnapshotKind::Restore && s.taken_at <= now)
            .map(|s| s.taken_at)
            .collect();
        let tx = self.write()?;
        // Rows go in any order; the keys are checked before the commit.
        tx.execute_batch("PRAGMA defer_foreign_keys = ON")?;
        let last: Option<i64> = tx
            .query_row("SELECT value FROM meta WHERE key = ?1", [META_LAST], |r| {
                r.get::<_, String>(0)
            })
            .optional()?
            .and_then(|v| v.parse().ok());
        // Restoring takes a "before restore" snapshot first: one newer than
        // the last maintenance this database knows means it was restored.
        let restored = last.is_some_and(|last| restores.iter().any(|at| *at > last));
        assign(&tx, now, last, restored)?;

        let (mut due, mut held) = (Vec::new(), Vec::new());
        for (record, _) in super::trash::roots(&tx)? {
            match leaves(&tx, record, now)? {
                Leaves::On(on) if on <= now => due.push(record),
                // It shows no date: once nothing live holds it, it gets one.
                Leaves::HoldsLive => held.push(record),
                // The date shown is a promise: a container keeps the latest
                // one under it even if what had it leaves first.
                Leaves::On(on) => {
                    let (table, id) = table_of(record);
                    tx.execute(
                        "UPDATE trash_dates SET purge_on = ?3, noticed = 0
                         WHERE kind = ?1 AND record_id = ?2 AND purge_on < ?3",
                        params![kind_of(table), id, on],
                    )?;
                }
                _ => {}
            }
        }
        // Contents first: one that cannot go does not hold the others.
        due.sort_by_key(|r| std::cmp::Reverse(rank(*r)));
        let done = purge_each(&tx, &due)?;
        for record in held {
            let (table, id) = table_of(record);
            tx.execute(
                "DELETE FROM trash_dates WHERE kind = ?1 AND record_id = ?2",
                params![kind_of(table), id],
            )?;
        }
        if !done.counts.is_empty() {
            drop_stale(&tx)?;
        }
        tx.execute(
            "INSERT INTO meta (key, value) VALUES (?1, ?2)
             ON CONFLICT (key) DO UPDATE SET value = excluded.value",
            params![META_LAST, now.to_string()],
        )?;
        tx.commit()?;
        if !done.counts.is_empty() {
            self.after_purge();
        }
        Ok(done)
    }
}

/// Purges each record in a savepoint of its own. The references left are
/// checked once for all (it reads every table), and one by one only when
/// something is wrong.
fn purge_each(tx: &Connection, due: &[Record]) -> Result<TrashMaintenance> {
    if due.is_empty() {
        return Ok(TrashMaintenance::default());
    }
    // What is broken already is not this purge's.
    let before = purge::broken_references(tx)?;
    tx.execute_batch("SAVEPOINT purge_all")?;
    let done = purge_roots(tx, due, None)?;
    if purge::check_references(tx, &before).is_ok() {
        tx.execute_batch("RELEASE purge_all")?;
        return Ok(done);
    }
    tx.execute_batch("ROLLBACK TO purge_all; RELEASE purge_all")?;
    purge_roots(tx, due, Some(&before))
}

fn purge_roots(
    tx: &Connection,
    due: &[Record],
    check: Option<&purge::Broken>,
) -> Result<TrashMaintenance> {
    let mut rows = purge::Counts::default();
    let mut failed = Vec::new();
    for &record in due {
        tx.execute_batch("SAVEPOINT purge_root")?;
        let one = purge::purge_rows(tx, &[record]).and_then(|(counts, _)| {
            if let Some(before) = check {
                purge::check_references(tx, before)?;
            }
            Ok(counts)
        });
        match one {
            Ok(counts) => {
                tx.execute_batch("RELEASE purge_root")?;
                rows.add(&counts);
            }
            Err(e) => {
                tx.execute_batch("ROLLBACK TO purge_root; RELEASE purge_root")?;
                failed.push((record, e.to_string()));
            }
        }
    }
    Ok(TrashMaintenance {
        counts: rows.by_kind(),
        failed,
    })
}

/// Whether `record` is in the trash.
pub(super) fn is_trashed(tx: &Connection, record: Record) -> Result<bool> {
    let (table, id) = table_of(record);
    Ok(tx
        .query_row(
            &format!("SELECT {BATCH} IS NOT NULL FROM {table} WHERE id = ?1"),
            [id],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or(false))
}
