//! Restoring an undone import from the trash as a whole (ADR 0020, 5;
//! data.md 11, requests 29 and 30): its records, its keys and its link. The
//! values the undo put back stay: the trash restores records, not edits.

use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

use rusqlite::{Connection, OptionalExtension, params};

use super::imports::{Field, ImportAction, ImportFacts, field_hash, marks_back};
use super::imports_undo::{Item, save_fields};
use super::kb_quality::live_without_successor;
use super::people::lift_out_of_scope;
use super::purge::KINDS;
use super::timeline::system_event;
use super::trash::{Refused, import_above, import_counts, undone_with};
use super::trash_dates::{drop_stale, forget_near_dates, is_trashed};
use super::{Import, Store};
use crate::claude_settings::{self, Wanted};
use crate::error::{Error, Result};
use crate::folder_path;
use crate::model::{Author, EventKind, FolderId, ImportId, KbId, ProjectId, Record, TopicId};
use crate::paths::Os;
use crate::time::now_ms;

/// An import back from the trash, and what did not come back with it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RestoredImport {
    pub import: ImportId,
    /// As its trash row counted them.
    pub records: u64,
    /// Its folder stays unlinked: it belongs to this project now.
    pub unlinked: Option<ProjectId>,
    /// Values the undo put back, which stay as they are.
    pub values: usize,
    /// Claude Code's auto memory stays on in the folder: its settings file
    /// could not be written.
    pub settings_left: bool,
}

/// A restored import whose folder still needs its settings.
pub(super) struct ImportBack {
    done: RestoredImport,
    /// The folder, where it is now.
    link: Option<String>,
}

/// The binding a key went back to at the undo: the import that holds it and
/// the name it has there.
type Holder = (i64, String);

/// What the undo of an import did with the key of one record: the undone
/// imports it went through, then who holds it now, if anyone.
fn given_back(conn: &Connection, i: &Item) -> Result<(Vec<ImportId>, Option<Holder>)> {
    let mut through = Vec::new();
    let mut at = i.previous.filter(|_| !i.bound);
    let mut name = i.base.clone().or(i.key.clone()).unwrap_or_default();
    while let Some(import) = at {
        let undone: Option<bool> = conn
            .query_row(
                "SELECT undone_at IS NOT NULL FROM imports WHERE id = ?1",
                [import],
                |r| r.get(0),
            )
            .optional()?;
        match undone {
            None => return Ok((through, None)),
            Some(false) => return Ok((through, Some((import, name)))),
            Some(true) => through.push(ImportId(import)),
        }
        // Undone after this one: it handed the key on in its turn.
        let next: Option<(Option<i64>, Option<String>)> = conn
            .query_row(
                "SELECT CASE WHEN bound THEN NULL ELSE previous_import END, base FROM import_items
                 WHERE import_id = ?1 AND kind = ?2 AND record_id = ?3",
                params![import, i.kind.as_str(), i.id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let (previous, base) = next.unwrap_or_default();
        at = previous.filter(|p| *p != import);
        name = base.unwrap_or(name);
    }
    Ok((through, None))
}

/// The undone imports in the trash whose keys `id` took over: it adds to
/// what they wrote, so they come back first.
pub(super) fn undone_before(store: &Store, id: ImportId) -> Result<BTreeSet<ImportId>> {
    let mut found = BTreeSet::new();
    for i in store.undo_items(id)? {
        found.extend(given_back(&store.conn, &i)?.0);
    }
    let mut out = BTreeSet::new();
    for i in found {
        if is_trashed(&store.conn, i)? {
            out.insert(i);
        }
    }
    Ok(out)
}

impl Store {
    /// The import that holds a key of an undone one now, or gave another
    /// key to one of its records: the newest, as it is undone first.
    pub(super) fn import_rebound(&self, id: ImportId) -> Result<Option<ImportId>> {
        let project = self.import_record(id)?.project;
        let mut rebound: Option<i64> = None;
        for i in self.undo_items(id)? {
            let Some(key) = &i.key else { continue };
            let kind = i.kind.as_str();
            let holder = given_back(&self.conn, &i)?.1;
            let of_record: Option<(i64, String)> = self
                .conn
                .query_row(
                    "SELECT import_id, key FROM import_keys
                     WHERE project_id = ?1 AND kind = ?2 AND record_id = ?3",
                    params![project.0, kind, i.id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?;
            if let Some(now) = &of_record
                && of_record != holder
            {
                rebound = rebound.max(Some(now.0));
            }
            // Its name, or the derived one that stands for it: an outline must
            // find one record by either.
            let of_key: Option<i64> = self.conn.query_row(
                "SELECT max(import_id) FROM import_keys
                 WHERE project_id = ?1 AND (key IN (?2, ?5) OR base IN (?2, ?5))
                   AND NOT (kind = ?3 AND record_id = ?4)",
                params![project.0, key, kind, i.id, i.base],
                |r| r.get(0),
            )?;
            rebound = rebound.max(of_key);
        }
        Ok(rebound.map(ImportId))
    }

    /// Inside the caller's transaction: brings back what the undo of an
    /// import trashed, or says why it cannot. `None`: it is not undone.
    pub(super) fn restore_import_in(
        &mut self,
        id: ImportId,
        author: Author,
    ) -> Result<std::result::Result<Option<ImportBack>, Refused>> {
        if author == Author::Claude {
            return Err(Error::Invalid("only the user restores an import".into()));
        }
        let import = match self.import_record(id) {
            Ok(i) => i,
            Err(Error::NotFound(_)) => return Ok(Err(Refused::Gone)),
            Err(e) => return Err(e),
        };
        if import.undone_at.is_none() {
            return Ok(Ok(None));
        }
        if !is_trashed(&self.conn, id)? {
            return Ok(Err(Refused::Gone));
        }
        if !import_above(self, id)?.is_empty() {
            return Ok(Err(Refused::ParentInTrash));
        }
        if let Some(other) = self.import_rebound(id)? {
            return Ok(Err(Refused::Rebound(other)));
        }

        let records = import_counts(&self.conn, id, None)?
            .iter()
            .map(|(_, n)| n)
            .sum();
        let mut items = self.undo_items(id)?;
        // One attached elsewhere in Acta since stays in the trash; one the
        // person removed before the undo is not of this batch.
        let mut elsewhere = None;
        let mut path = None;
        if let Some(f) = import.folder {
            let (now, _) = self.folder_row(f)?;
            if undone_with(&self.conn, Record::Folder(f))? == Some(id) {
                elsewhere = self
                    .all_folders()?
                    .into_iter()
                    .find(|o| folder_path::same(Os::CURRENT, &o.path, &now))
                    .map(|o| o.project);
            }
            path = Some(now);
        }
        let left: Option<FolderId> = import.folder.filter(|_| elsewhere.is_some());
        let made_live = live_since_undo(&self.conn, &import)?;

        let tx = self.write()?;
        let now = now_ms();
        let of_batch = |table: &str| -> Result<Vec<i64>> {
            Ok(tx
                .prepare(&format!(
                    "SELECT id FROM {table} WHERE deleted_batch = ?1 ORDER BY id"
                ))?
                .query_map([&import.uuid], |r| r.get(0))?
                .collect::<rusqlite::Result<_>>()?)
        };
        let (topics, knowledge) = (of_batch("topics")?, of_batch("kb_entries")?);
        for (table, _) in KINDS {
            let but = match (table, left) {
                ("folders", Some(f)) => format!(" AND id <> {}", f.0),
                _ => String::new(),
            };
            tx.execute(
                &format!(
                    "UPDATE {table} SET deleted_at = NULL, deleted_by = NULL, deleted_batch = NULL,
                            updated_at = ?2, updated_by = ?3
                     WHERE deleted_batch = ?1{but}"
                ),
                params![import.uuid, now, author],
            )?;
        }
        for t in topics {
            system_event(
                &tx,
                TopicId(t),
                EventKind::Restored,
                None,
                None,
                author,
                now,
            )?;
        }
        marks_back(&tx, id)?;
        tx.execute(
            "UPDATE imports SET undone_at = NULL, undone_by = NULL WHERE id = ?1",
            [id.0],
        )?;
        live_without_successor(&tx, &knowledge, author, now)?;
        drop_stale(&tx)?;
        if let Some(f) = left {
            // A row of its own from now on, whose date nobody has seen.
            forget_near_dates(&tx, Record::Folder(f), now)?;
        }
        let lifts = lift_out_of_scope(&tx, author, now)?;
        tx.commit()?;
        self.lifts.borrow_mut().extend(lifts);

        let mut values = 0;
        for i in &mut items {
            // Changed while the import was undone: the person's.
            if let Some(fields) = self.no_longer_its(i)? {
                save_fields(&self.conn, id, i, &fields)?;
                i.fields = fields;
            }
            bind_again(&self.conn, import.project, id, i)?;
            values += self.values_back(i)?;
        }
        // Those the undo made live stay live beside what had replaced them.
        for &k in &made_live {
            let counted = items.iter().any(|i| {
                i.record() == Record::Kb(k) && i.fields.contains_key(Field::Live.as_str())
            });
            values += usize::from(!counted);
            // The same text in both, as a merge leaves it, is a pair to settle.
            self.kb_recheck(k, author)?;
        }
        let live = match import.folder {
            Some(f) => self.folder_row(f)?.1,
            None => false,
        };
        Ok(Ok(Some(ImportBack {
            done: RestoredImport {
                import: id,
                records,
                unlinked: elsewhere.filter(|p| *p != import.project),
                values,
                settings_left: false,
            },
            link: path.filter(|_| live && !import.keep_memory),
        })))
    }

    /// Turns Claude Code's auto memory off again in the folder of a restored
    /// import, once the restore is committed: a file cannot roll back.
    pub(super) fn import_link_again(&mut self, back: ImportBack) -> RestoredImport {
        let ImportBack { mut done, link } = back;
        if let Some(path) = link {
            if !self.conn.is_autocommit() {
                done.settings_left = true;
                return done;
            }
            let wanted = Wanted {
                auto_memory_off: Some(true),
                commit: None,
            };
            let applied = claude_settings::apply(self, Path::new(&path), wanted);
            done.settings_left = applied.as_ref().map_or(true, |o| o.tracked);
            // Only for the record: the ledger knows what the file holds, and
            // the import is back whatever happens here.
            let added = applied.map(|o| o.added).unwrap_or_default();
            let _ = self.import_settings(done.import, &added);
        }
        done
    }

    /// The values of a record the import changed that are what they were
    /// before it. The undo keeps no count; one the person had put back by
    /// hand reads the same.
    fn values_back(&self, i: &Item) -> Result<usize> {
        if i.action == ImportAction::Created {
            return Ok(0);
        }
        let Some(facts) = self.import_facts(i.kind, i.id)? else {
            return Ok(0);
        };
        let mut n = 0;
        for (name, k) in &i.fields {
            if let (Some(field), Some(old)) = (Field::parse(name), &k.old)
                && k.wrote != field_hash(old)
                && !(field == Field::Reported && old.is_empty())
                && self.holds(i, &facts, field, old)?
            {
                n += 1;
            }
        }
        Ok(n)
    }

    /// Whether a field holds `old` now. The date a text was verified goes
    /// with it, uncounted.
    fn holds(&self, i: &Item, facts: &ImportFacts, field: Field, old: &str) -> Result<bool> {
        if field == Field::Verified {
            return Ok(false);
        }
        let old = self.as_now(field, old.to_owned())?;
        Ok(self.value_now(i, facts, field, &old)? == Some(old))
    }
}

/// The live entries that something of an undone import had superseded until
/// its undo.
fn live_since_undo(conn: &Connection, import: &Import) -> Result<Vec<KbId>> {
    Ok(conn
        .prepare(
            "SELECT k.id FROM kb_entries k
             WHERE k.project_id = ?1 AND k.deleted_at IS NULL AND k.state = 'live'
               AND EXISTS (SELECT 1 FROM kb_revisions was JOIN kb_revisions now
                             ON now.entry_id = was.entry_id AND now.rev > was.rev
                           WHERE was.entry_id = k.id AND was.change = 'superseded'
                             AND now.change = 'made_live' AND now.created_at >= ?2
                             AND EXISTS (SELECT 1 FROM kb_entries x
                                         WHERE x.deleted_batch = ?3 AND was.section = 'K-' || x.id
                                           AND was.created_at >= x.created_at))
             ORDER BY k.id",
        )?
        .query_map(
            params![import.project.0, import.undone_at, import.uuid],
            |r| Ok(KbId(r.get(0)?)),
        )?
        .collect::<rusqlite::Result<_>>()?)
}

/// Gives a record its key back, as the import had bound it. Nothing else
/// holds it ([`Store::import_rebound`]). A record purged since has no item
/// left, so no key.
fn bind_again(conn: &Connection, project: ProjectId, id: ImportId, i: &Item) -> Result<()> {
    let Some(key) = &i.key else {
        return Ok(());
    };
    let kind = i.kind.as_str();
    let holder = given_back(conn, i)?.1;
    if let Some((from, name)) = &holder {
        // The name it had is what the keys of the lines under it are made
        // from.
        let held: Option<String> = conn
            .query_row(
                "UPDATE import_keys SET import_id = ?3, key = ?4,
                        derived = CASE WHEN key = ?4 THEN derived ELSE 0 END,
                        base = CASE WHEN key = ?4 THEN base ELSE key END
                 WHERE project_id = ?1 AND key = ?2 AND import_id = ?5 RETURNING fields",
                params![project.0, name, id.0, key, from],
                |r| r.get(0),
            )
            .optional()?;
        if let Some(held) = held {
            // The hashes stay those of the import that held it, whose values
            // the records have; but for a value the undo left, still this
            // import's.
            let mut hashes: BTreeMap<String, String> =
                serde_json::from_str(&held).unwrap_or_default();
            for (f, k) in &i.fields {
                if !k.wrote.is_empty() {
                    hashes.insert(f.clone(), k.wrote.clone());
                }
            }
            conn.execute(
                "UPDATE import_keys SET fields = ?3 WHERE project_id = ?1 AND key = ?2",
                params![
                    project.0,
                    key,
                    serde_json::to_string(&hashes).expect("json")
                ],
            )?;
            if i.previous != Some(*from) {
                // An undone import between the two is gone: the next undo
                // hands the key back to the one that holds it now.
                conn.execute(
                    "UPDATE import_items SET previous_import = ?4, base = ?5
                     WHERE import_id = ?1 AND kind = ?2 AND record_id = ?3",
                    params![id.0, kind, i.id, from, Some(name).filter(|n| *n != key)],
                )?;
            }
            return Ok(());
        }
    }
    let hashes: BTreeMap<&str, &str> = (i.fields.iter())
        .filter_map(|(f, k)| {
            let hash = match k.wrote.as_str() {
                // The value is the one from before, so its hash is too.
                "" => k.was.as_deref()?,
                wrote => wrote,
            };
            Some((f.as_str(), hash))
        })
        .collect();
    conn.execute(
        "INSERT INTO import_keys (project_id, key, derived, kind, record_id, import_id, base, fields)
         SELECT ?4, key, derived, kind, record_id, import_id, base, ?5 FROM import_items
         WHERE import_id = ?1 AND kind = ?2 AND record_id = ?3",
        params![
            id.0,
            kind,
            i.id,
            project.0,
            serde_json::to_string(&hashes).expect("json")
        ],
    )?;
    if !i.bound {
        conn.execute(
            "UPDATE import_items SET bound = 1
             WHERE import_id = ?1 AND kind = ?2 AND record_id = ?3",
            params![id.0, kind, i.id],
        )?;
    }
    Ok(())
}
