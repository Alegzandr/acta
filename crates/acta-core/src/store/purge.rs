//! Deleting from the trash for good, on the human's demand (data.md 11,
//! request 25; ADR 0006, amendment of 2026-11-22), and the removal itself,
//! which the daily maintenance shares (trash_dates.rs, request 30).
//!
//! A purge removes the chosen trashed records and everything under them in
//! one transaction, clears the references surviving rows hold to them,
//! then removes every file content no row names any more (ADR 0012, 4).
//! It is not undoable and not recorded in history. Only the app calls it:
//! there is no MCP tool and no agent CLI command for it.

use std::collections::{BTreeMap, BTreeSet};

use rusqlite::Connection;

use super::Store;
use super::kb_quality::{live_before_purge, replaced_by};
use super::people::follow_merges;
use super::trash::{TrashRow, cascade, import_counts, table_of, undone_with};
use super::trash_dates::{CONTACT_UNNAMED, drop_stale, is_trashed};
use crate::error::{Error, Result};
use crate::model::{ContactId, ImportId, KbId, ProjectId, Record};
use crate::time::now_ms;

/// What a purge removed.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct PurgeReport {
    /// Rows removed by kind (`project`, `epic`, `topic`, `entry`, `note`,
    /// `kb`, `folder`, `question`, `contact`, `attachment`, `transcript`,
    /// `vault_entry`), cascaded ones
    /// included; kinds with none are left out.
    pub counts: Vec<(&'static str, u64)>,
    /// Chosen rows that were not purged, and why.
    pub skipped: Vec<(TrashRow, Skipped)>,
    /// File contents removed, and their size.
    pub blobs: i64,
    pub bytes: i64,
}

/// Why a purge left a chosen record.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Skipped {
    /// No longer in the trash: restored meanwhile, or gone.
    NotInTrash,
    /// Something live is under it.
    HoldsLive,
    /// A contact a record that stays still names.
    Named,
    /// An undone import: a record under it was deleted on its own and was
    /// not chosen, or stays.
    HoldsSeparate,
}

/// What a purge would take, for its confirmation.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct PurgePreview {
    /// The chosen rows that would go, those that stay left out.
    pub chosen: Vec<TrashRow>,
    /// Records that would go with them: the other rows of the trash under
    /// one of them, an undone import there as the records of it that go.
    pub separate: u64,
    /// Chosen projects, and the topics and notes in the trash under them.
    pub projects: u64,
    pub topics: u64,
    pub notes: u64,
    /// Chosen undone imports, and their records that go, by kind as in
    /// [`super::TrashImport::counts`].
    pub imports: u64,
    pub import_counts: Vec<(&'static str, u64)>,
}

impl PurgeReport {
    /// Every row removed, all kinds together.
    pub fn total(&self) -> u64 {
        self.counts.iter().map(|(_, n)| n).sum()
    }
}

/// The kind name of a table, in the order of [`PurgeReport::counts`].
pub(super) const KINDS: [(&str, &str); 12] = [
    ("projects", "project"),
    ("epics", "epic"),
    ("topics", "topic"),
    ("entries", "entry"),
    ("notes", "note"),
    ("kb_entries", "kb"),
    ("folders", "folder"),
    ("questions", "question"),
    ("contacts", "contact"),
    ("attachments", "attachment"),
    ("transcripts", "transcript"),
    ("vault_entries", "vault_entry"),
];

/// Row ids by table.
pub(super) type Rows = BTreeMap<&'static str, BTreeSet<i64>>;

/// Rows removed, in the order of [`KINDS`].
#[derive(Clone, Debug, Default)]
pub(super) struct Counts([u64; KINDS.len()]);

impl Counts {
    pub(super) fn add(&mut self, other: &Counts) {
        for (a, b) in self.0.iter_mut().zip(other.0) {
            *a += b;
        }
    }

    /// As [`PurgeReport::counts`]: kinds with none are left out.
    pub(super) fn by_kind(&self) -> Vec<(&'static str, u64)> {
        KINDS
            .iter()
            .zip(self.0)
            .filter(|(_, n)| *n > 0)
            .map(|((_, kind), n)| (*kind, n))
            .collect()
    }
}

/// `id IN (...)` for a set of row ids (integers only, so inlined).
fn list(ids: &BTreeSet<i64>) -> String {
    let parts: Vec<String> = ids.iter().map(i64::to_string).collect();
    parts.join(",")
}

pub(super) fn set(rows: &Rows, table: &str) -> String {
    rows.get(table).map(list).unwrap_or_default()
}

/// The trashed rows at and under `ids`.
pub(super) fn rows_under(tx: &Connection, ids: &[TrashRow]) -> Result<Rows> {
    let mut rows = Rows::new();
    for &record in ids {
        for (t, cond) in cascade(record) {
            let mut stmt = tx.prepare(&format!(
                "SELECT id FROM {t} WHERE ({cond}) AND deleted_at IS NOT NULL"
            ))?;
            let found = stmt
                .query_map([], |r| r.get::<_, i64>(0))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            rows.entry(t).or_default().extend(found);
        }
    }
    Ok(rows)
}

/// How many records, live or trashed, name a contact, `rows` left out.
pub(super) fn named_outside(tx: &Connection, contact: i64, rows: &Rows) -> Result<u64> {
    let n: i64 = tx.query_row(
        &format!(
            "SELECT (SELECT count(*) FROM questions WHERE asked_contact_id = ?1 AND id NOT IN ({q}))
                  + (SELECT count(*) FROM topics WHERE report_contact_id = ?1 AND id NOT IN ({t}))
                  + (SELECT count(*) FROM epics WHERE report_contact_id = ?1 AND id NOT IN ({e}))
                  + (SELECT count(*) FROM notes WHERE report_contact_id = ?1 AND id NOT IN ({n}))
                  + (SELECT count(*) FROM transcript_people WHERE contact_id = ?1
                       AND transcript_id NOT IN ({r}))",
            q = set(rows, "questions"),
            t = set(rows, "topics"),
            e = set(rows, "epics"),
            n = set(rows, "notes"),
            r = set(rows, "transcripts"),
        ),
        [contact],
        |r| r.get(0),
    )?;
    Ok(n as u64)
}

/// Whether anything live is under a row.
fn holds_live(tx: &Connection, record: TrashRow) -> Result<bool> {
    for (t, cond) in cascade(record) {
        let live: bool = tx.query_row(
            &format!("SELECT EXISTS (SELECT 1 FROM {t} WHERE ({cond}) AND deleted_at IS NULL)"),
            [],
            |r| r.get(0),
        )?;
        if live {
            return Ok(true);
        }
    }
    Ok(false)
}

/// What is in the trash under an undone import and did not go with it. A
/// contact something still names cannot be chosen and holds nothing back.
fn separate_under(tx: &Connection, id: ImportId) -> Result<Rows> {
    let mut rows = Rows::new();
    for (t, cond) in cascade(id) {
        let extra = if t == "contacts" {
            format!(" AND {CONTACT_UNNAMED}")
        } else {
            String::new()
        };
        let found: BTreeSet<i64> = tx
            .prepare(&format!(
                "SELECT x.id FROM (SELECT * FROM {t} WHERE {cond}) x
                 WHERE x.deleted_at IS NOT NULL
                   AND x.deleted_batch IS NOT (SELECT uuid FROM imports WHERE id = ?1){extra}"
            ))?
            .query_map([id.0], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        if !found.is_empty() {
            rows.insert(t, found);
        }
    }
    Ok(rows)
}

/// The same as rows of the trash: those of `all` that hold them.
pub(super) fn separate_rows(
    tx: &Connection,
    id: ImportId,
    all: impl Iterator<Item = TrashRow>,
) -> Result<Vec<TrashRow>> {
    let under = separate_under(tx, id)?;
    if under.is_empty() {
        return Ok(Vec::new());
    }
    let mut imports: BTreeSet<ImportId> = BTreeSet::new();
    for (t, ids) in &under {
        let found: Vec<i64> = tx
            .prepare(&format!(
                "SELECT DISTINCT i.id FROM {t} x JOIN imports i ON i.uuid = x.deleted_batch
                 WHERE i.undone_at IS NOT NULL AND x.id IN ({})",
                list(ids)
            ))?
            .query_map([], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        imports.extend(found.into_iter().map(ImportId));
    }
    Ok(all
        .filter(|row| match row {
            TrashRow::Record(r) => {
                let (table, id) = table_of(*r);
                under.get(table).is_some_and(|ids| ids.contains(&id))
            }
            TrashRow::Import(i) => imports.contains(i),
        })
        .collect())
}

/// What went to the trash with an undone import.
fn batch_of(tx: &Connection, id: ImportId) -> Result<Rows> {
    let mut rows = Rows::new();
    for (t, _) in KINDS {
        let ids = tx
            .prepare(&format!(
                "SELECT id FROM {t} WHERE deleted_batch = (SELECT uuid FROM imports WHERE id = ?1)"
            ))?
            .query_map([id.0], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        rows.insert(t, ids);
    }
    Ok(rows)
}

/// Takes out of `chosen` the undone imports that hold something deleted on
/// its own which was not chosen: neither a record with all under it, nor
/// what went with another import. Again until none is left.
fn skip_incomplete(
    tx: &Connection,
    chosen: &mut Vec<TrashRow>,
    skipped: &mut Vec<(TrashRow, Skipped)>,
) -> Result<()> {
    let mut waiting = Vec::new();
    for &row in chosen.iter() {
        if let TrashRow::Import(i) = row {
            let under = separate_under(tx, i)?;
            if !under.is_empty() {
                waiting.push((row, under));
            }
        }
    }
    let mut at = 0;
    while let Some((row, under)) = waiting.get(at) {
        let others: Vec<TrashRow> = chosen.iter().copied().filter(|r| r != row).collect();
        let mut taken = Rows::new();
        for other in &others {
            let more = match other {
                TrashRow::Record(_) => rows_under(tx, &[*other])?,
                TrashRow::Import(i) => batch_of(tx, *i)?,
            };
            for (t, ids) in more {
                taken.entry(t).or_default().extend(ids);
            }
        }
        let whole = under
            .iter()
            .all(|(t, ids)| taken.get(t).is_some_and(|all| ids.is_subset(all)));
        if whole {
            at += 1;
        } else {
            skipped.push((*row, Skipped::HoldsSeparate));
            *chosen = others;
            waiting.remove(at);
            // One it held may have been what completed another.
            at = 0;
        }
    }
    Ok(())
}

/// Who asked for a purge.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum By {
    /// The person: an undone import does not take what was deleted on its
    /// own under it unless that was chosen too.
    Hand,
    /// Its date, which waited for everything under it.
    Date,
}

/// What a purge of some rows takes, and what it leaves.
struct Taken {
    /// The rows that go, but for contacts left out below.
    chosen: Vec<TrashRow>,
    rows: Rows,
    skipped: Vec<(TrashRow, Skipped)>,
    /// Contacts of a purged project or epic that a record that stays names:
    /// they go to all projects instead.
    lifted: BTreeSet<i64>,
    /// Contacts of an undone import that a record that stays names: they
    /// stay at their level.
    stays: BTreeSet<i64>,
}

/// What purging `ids` takes, judged together. Changes nothing.
fn taken(tx: &Connection, ids: &[TrashRow], by: By) -> Result<Taken> {
    let mut skipped = Vec::new();
    let mut chosen = Vec::new();
    for &record in ids {
        if !is_trashed(tx, record)? {
            skipped.push((record, Skipped::NotInTrash));
        } else if holds_live(tx, record)? {
            skipped.push((record, Skipped::HoldsLive));
        } else {
            chosen.push(record);
        }
    }
    if by == By::Hand {
        skip_incomplete(tx, &mut chosen, &mut skipped)?;
    }
    let mut rows = rows_under(tx, &chosen)?;

    // A contact still named by a row that stays is kept: skipped when
    // chosen on its own, lifted to all projects when its project or
    // epic goes.
    let contacts: Vec<i64> = rows
        .get("contacts")
        .map(|c| c.iter().copied().collect())
        .unwrap_or_default();
    let (mut lifted, mut stays) = (BTreeSet::new(), BTreeSet::new());
    for c in contacts {
        if named_outside(tx, c, &rows)? == 0 {
            continue;
        }
        if let Some(set) = rows.get_mut("contacts") {
            set.remove(&c);
        }
        let in_purged_level: bool = tx.query_row(
            &format!(
                "SELECT count(*) FROM contacts WHERE id = ?1
                   AND (project_id IN ({p}) OR epic_id IN ({e}))",
                p = set(&rows, "projects"),
                e = set(&rows, "epics"),
            ),
            [c],
            |r| r.get::<_, i64>(0).map(|n| n > 0),
        )?;
        if in_purged_level {
            lifted.insert(c);
        } else if chosen.contains(&Record::Contact(ContactId(c)).into()) {
            skipped.push((Record::Contact(ContactId(c)).into(), Skipped::Named));
        } else {
            // It went with an undone import; its level stays.
            stays.insert(c);
        }
    }
    Ok(Taken {
        chosen,
        rows,
        skipped,
        lifted,
        stays,
    })
}

/// Removes `ids` and everything trashed under them, judged together, inside
/// the caller's transaction (deferred keys). The file contents, the search
/// index and the links are the caller's, once for all its records.
pub(super) fn purge_rows(
    tx: &Connection,
    ids: &[TrashRow],
    by: By,
) -> Result<(Counts, Vec<(TrashRow, Skipped)>)> {
    let Taken {
        chosen,
        rows,
        skipped,
        lifted,
        stays,
    } = taken(tx, ids, by)?;
    // From now on a contact deleted on its own: a delete of its own, so no
    // other record's restore brings it back.
    for c in &lifted {
        tx.execute(
            "UPDATE contacts SET project_id = NULL, epic_id = NULL, deleted_batch = ?2 WHERE id = ?1",
            rusqlite::params![c, super::new_uuid()],
        )?;
    }
    for c in &stays {
        tx.execute(
            "UPDATE contacts SET deleted_batch = ?2 WHERE id = ?1",
            rusqlite::params![c, super::new_uuid()],
        )?;
    }

    // Who a purged contact was merged into is who the ones merged into it
    // are: the chain goes on without it.
    if let Some(contacts) = rows.get("contacts") {
        for &c in contacts {
            let to = follow_merges(tx, c)?;
            if to != c && !contacts.contains(&to) {
                tx.execute(
                    "UPDATE contacts SET merged_into = ?2 WHERE merged_into = ?1",
                    [c, to],
                )?;
            }
        }
    }

    // The same for a memory purged with an undone import: what ended in it
    // may still be live again. One the person deleted ended it for good.
    if let Some(kb) = rows.get("kb_entries") {
        live_before_purge(tx, kb, now_ms())?;
        for &k in kb {
            if undone_with(tx, Record::Kb(KbId(k)))?.is_none() {
                continue;
            }
            let chain = replaced_by(tx, Some(KbId(k)))?;
            if let Some(to) = chain.iter().find(|x| !kb.contains(&x.0)) {
                tx.execute(
                    "UPDATE kb_entries SET superseded_by = ?2 WHERE superseded_by = ?1 AND id <> ?2",
                    [k, to.0],
                )?;
            }
        }
    }

    // References surviving rows hold to purged ones.
    let nulls: [(&str, &str, &str); 17] = [
        ("notes", "answers", "questions"),
        ("notes", "filed_question_id", "questions"),
        ("notes", "filed_topic_id", "topics"),
        ("notes", "filed_epic_id", "epics"),
        ("notes", "filed_entry_id", "entries"),
        ("projects", "active_folder_id", "folders"),
        ("epics", "active_folder_id", "folders"),
        ("topics", "active_folder_id", "folders"),
        ("kb_entries", "superseded_by", "kb_entries"),
        ("kb_entries", "context_folder_id", "folders"),
        ("kb_entries", "created_topic_id", "topics"),
        ("kb_links", "folder_id", "folders"),
        ("imports", "folder_id", "folders"),
        ("attachments", "moved_from_note_id", "notes"),
        ("contacts", "merged_into", "contacts"),
        ("questions", "decision_entry_id", "entries"),
        ("questions", "asked_contact_id", "contacts"),
    ];
    for (table, col, target) in nulls {
        let ids = set(&rows, target);
        if ids.is_empty() {
            continue;
        }
        tx.execute(
            &format!("UPDATE {table} SET {col} = NULL WHERE {col} IN ({ids})"),
            [],
        )?;
    }
    let reports = set(&rows, "contacts");
    if !reports.is_empty() {
        for table in ["topics", "epics", "notes"] {
            tx.execute(
                &format!(
                    "UPDATE {table} SET report_contact_id = NULL WHERE report_contact_id IN ({reports})"
                ),
                [],
            )?;
        }
    }

    // Rows that only exist for a purged one.
    let kb = set(&rows, "kb_entries");
    let contacts = set(&rows, "contacts");
    let dependents = [
        format!(
            "DELETE FROM attachment_versions WHERE attachment_id IN ({})",
            set(&rows, "attachments")
        ),
        format!("DELETE FROM kb_revisions WHERE entry_id IN ({kb})"),
        format!("DELETE FROM kb_links WHERE entry_id IN ({kb})"),
        format!("DELETE FROM kb_pairs WHERE a IN ({kb}) OR b IN ({kb})"),
        format!("DELETE FROM contact_distinct WHERE a IN ({contacts}) OR b IN ({contacts})"),
        format!(
            "DELETE FROM transcript_people WHERE transcript_id IN ({})",
            set(&rows, "transcripts")
        ),
        // A vault entry's custom fields, sealed values and activity.
        format!(
            "DELETE FROM vault_fields WHERE entry_id IN ({v})",
            v = set(&rows, "vault_entries")
        ),
        format!(
            "DELETE FROM vault_secrets WHERE entry_id IN ({v})",
            v = set(&rows, "vault_entries")
        ),
        format!(
            "DELETE FROM vault_activity WHERE entry_id IN ({v})",
            v = set(&rows, "vault_entries")
        ),
        format!(
            "DELETE FROM read_markers WHERE (kind = 'topic' AND record_id IN ({}))
                OR (kind = 'kb' AND record_id IN ({kb}))",
            set(&rows, "topics")
        ),
        format!(
            "DELETE FROM record_markers WHERE (kind = 'question' AND record_id IN ({}))
                OR (kind = 'contact' AND record_id IN ({contacts}))",
            set(&rows, "questions")
        ),
    ];
    for sql in dependents {
        tx.execute(&sql, [])?;
    }
    mark_imports(tx, &chosen, &rows)?;
    super::imports::forget_purged(tx, &rows)?;
    // Commit choices per page (ADR 0011 addendum 2026-11-23) of a
    // purged folder or page: local values keyed by their ids.
    let prefix = format!("local.{}", crate::claude_settings::page::PAGE_PREFIX);
    let mut globs = Vec::new();
    for (table, kind) in [
        ("folders", ""),
        ("projects", "p"),
        ("epics", "e"),
        ("topics", "t"),
    ] {
        for id in rows.get(table).into_iter().flatten() {
            globs.push(if kind.is_empty() {
                format!("{prefix}*.{id}")
            } else {
                format!("{prefix}{kind}{id}.*")
            });
        }
    }
    // What the app keeps per page in local values (interaction.md 6.6):
    // drafts (`draft.T-42.state`), the agent browsers' addresses and
    // the chats' list. Content, so it goes with its record.
    for (table, prefix) in [("projects", "P"), ("epics", "E"), ("topics", "T")] {
        for id in rows.get(table).into_iter().flatten() {
            let route = format!("{prefix}-{id}");
            globs.push(format!("local.draft.{route}.*"));
            globs.push(format!("local.browser.addresses.{route}"));
            globs.push(format!("local.chat.instances.{route}"));
        }
    }
    for (table, prefix) in [("contacts", "C"), ("kb_entries", "K")] {
        for id in rows.get(table).into_iter().flatten() {
            globs.push(format!("local.draft.{prefix}-{id}.*"));
        }
    }
    for g in globs {
        tx.execute("DELETE FROM meta WHERE key GLOB ?1", [g])?;
    }

    let mut counts = Counts::default();
    for (i, (table, _)) in KINDS.iter().enumerate() {
        let ids = set(&rows, table);
        if ids.is_empty() {
            continue;
        }
        counts.0[i] = tx.execute(
            &format!("DELETE FROM {table} WHERE id IN ({ids}) AND deleted_at IS NOT NULL"),
            [],
        )? as u64;
    }
    super::imports::drop_waiting_marks(tx)?;
    Ok((counts, skipped))
}

/// Notes on the undone imports that something of them is deleted for good:
/// those chosen, and those `rows` holds records of.
fn mark_imports(tx: &Connection, chosen: &[TrashRow], rows: &Rows) -> Result<()> {
    for row in chosen {
        if let TrashRow::Import(i) = row {
            tx.execute("UPDATE imports SET purged = 1 WHERE id = ?1", [i.0])?;
        }
    }
    for (t, ids) in rows {
        tx.execute(
            &format!(
                "UPDATE imports SET purged = 1 WHERE undone_at IS NOT NULL
                   AND uuid IN (SELECT deleted_batch FROM {t} WHERE id IN ({}))",
                list(ids)
            ),
            [],
        )?;
    }
    Ok(())
}

/// A reference to a missing row: its table, row id, target table and key.
pub(super) type Broken = BTreeSet<(String, Option<i64>, String, i64)>;

/// Every reference to a missing row, from `PRAGMA foreign_key_check`
/// (deferred keys are not yet checked). Reads the whole database.
pub(super) fn broken_references(tx: &Connection) -> Result<Broken> {
    let mut stmt = tx.prepare("PRAGMA foreign_key_check")?;
    let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// Refuses a purge that would leave a reference to a missing row that was
/// not in `before`: the commit would fail with no name, this says which
/// tables hold it (table names only, never values).
pub(super) fn check_references(tx: &Connection, before: &Broken) -> Result<()> {
    let after = broken_references(tx)?;
    let tables: BTreeSet<&str> = after
        .difference(before)
        .map(|(table, ..)| table.as_str())
        .collect();
    if tables.is_empty() {
        return Ok(());
    }
    let tables: Vec<&str> = tables.into_iter().collect();
    Err(Error::Invalid(format!(
        "a purge would leave references in {}",
        tables.join(", ")
    )))
}

impl Store {
    /// Deletes the given rows and what is in the trash under them, for good
    /// (data.md 11, requests 25 and 30).
    pub fn trash_purge<R: Into<TrashRow> + Copy>(&mut self, ids: &[R]) -> Result<PurgeReport> {
        self.purge_chosen(|_| Ok(ids.iter().map(|r| (*r).into()).collect()))
    }

    /// Empties the trash: [`Store::trash_purge`] of every row.
    pub fn trash_purge_all(&mut self) -> Result<PurgeReport> {
        self.purge_chosen(|tx| {
            let roots = super::trash::roots(tx)?;
            Ok(roots.into_iter().map(|(record, _)| record).collect())
        })
    }

    /// What [`Store::trash_purge`] of `ids`, or of every row of the trash,
    /// would take. Changes nothing.
    pub fn trash_purge_preview(&self, ids: Option<&[TrashRow]>) -> Result<PurgePreview> {
        let roots: Vec<TrashRow> = super::trash::roots(&self.conn)?
            .into_iter()
            .map(|(row, _)| row)
            .collect();
        let ids = ids.unwrap_or(&roots);
        let Taken { chosen, rows, .. } = taken(&self.conn, ids, By::Hand)?;
        let goes = |record: Record| {
            let (table, id) = table_of(record);
            rows.get(table).is_some_and(|ids| ids.contains(&id))
        };
        let mut preview = PurgePreview {
            chosen: chosen
                .into_iter()
                .filter(|row| row.record().is_none_or(goes))
                .collect(),
            ..PurgePreview::default()
        };
        for row in roots.iter().filter(|r| !preview.chosen.contains(r)) {
            preview.separate += match *row {
                TrashRow::Record(r) => u64::from(goes(r)),
                TrashRow::Import(i) => import_counts(&self.conn, i, Some(&rows))?
                    .iter()
                    .map(|(_, n)| n)
                    .sum(),
            };
        }
        for row in &preview.chosen {
            match *row {
                TrashRow::Record(Record::Project(id)) => {
                    let (topics, notes) = self.trash_project_content(id)?;
                    preview.projects += 1;
                    preview.topics += topics;
                    preview.notes += notes;
                }
                TrashRow::Record(_) => {}
                TrashRow::Import(i) => {
                    preview.imports += 1;
                    for (kind, n) in import_counts(&self.conn, i, Some(&rows))? {
                        match preview.import_counts.iter_mut().find(|(k, _)| *k == kind) {
                            Some((_, all)) => *all += n,
                            None => preview.import_counts.push((kind, n)),
                        }
                    }
                }
            }
        }
        Ok(preview)
    }

    fn purge_chosen(
        &mut self,
        ids: impl FnOnce(&Connection) -> Result<Vec<TrashRow>>,
    ) -> Result<PurgeReport> {
        let now = now_ms();
        let held = self.held.clone();
        let tx = self.write()?;
        // Deferred: rows go in any order; the keys are checked at commit.
        tx.execute_batch("PRAGMA defer_foreign_keys = ON")?;
        let before = broken_references(&tx)?;
        let ids = ids(&tx)?;
        let (counts, skipped) = purge_rows(&tx, &ids, By::Hand)?;
        let (blobs, bytes) = super::attachments::sweep_blobs(&tx, now, &held)?;
        check_references(&tx, &before)?;
        drop_stale(&tx)?;
        tx.commit()?;
        let counts = counts.by_kind();
        if !counts.is_empty() || blobs > 0 {
            self.after_purge();
        }
        Ok(PurgeReport {
            counts,
            skipped,
            blobs,
            bytes,
        })
    }

    /// After a purge committed: the freed pages go back to the file system
    /// and the hooks' pre-check file forgets the folders that went. Nothing
    /// to undo if either fails.
    pub(super) fn after_purge(&mut self) {
        if self.conn.is_autocommit() {
            // The search index of files keeps deleted rows' segments until
            // merged.
            let _ = self
                .conn
                .execute_batch("INSERT INTO attachments_fts(attachments_fts) VALUES ('optimize');");
            let _ = super::attachments::incremental_vacuum(&self.conn);
        }
        let _ = self.refresh_link_index();
    }

    /// A trashed project's content as its trash row and the purge
    /// confirmation count it: (topics, notes) in the trash under it.
    pub fn trash_project_content(&self, id: ProjectId) -> Result<(u64, u64)> {
        Ok(self.conn.query_row(
            "SELECT (SELECT count(*) FROM topics WHERE project_id = ?1 AND deleted_at IS NOT NULL),
                    (SELECT count(*) FROM notes WHERE project_id = ?1 AND deleted_at IS NOT NULL)",
            [id.0],
            |r| Ok((r.get::<_, i64>(0)? as u64, r.get::<_, i64>(1)? as u64)),
        )?)
    }
}
