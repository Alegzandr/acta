//! Who the import tables name (ADR 0020). A contact's local id is free once
//! it is deleted for good and SQLite gives it to the next one, so values name
//! people by UUID. A contact merged into another is that one from then on,
//! also once it is deleted for good itself: what the imports hold of it then
//! hangs on a row of `import_merged`, by the negative of that row's id, as if
//! it were still in the trash.

use std::collections::BTreeSet;

use rusqlite::{Connection, OptionalExtension};

use super::people::follow_merges;
use crate::error::Result;
use crate::model::ContactId;

/// The contact a contact of the import tables is now: itself, or the one it
/// was merged into.
pub(super) fn person(conn: &Connection, id: i64) -> Result<i64> {
    let at: Option<i64> = conn
        .query_row(
            "SELECT contact_id FROM import_merged WHERE id = -?1",
            [id],
            |r| r.get(0),
        )
        .optional()?;
    follow_merges(conn, at.unwrap_or(id))
}

/// The contact a value names by UUID, followed through merges; `None` when
/// it was deleted for good and nobody stands for it.
pub(super) fn person_named(conn: &Connection, uuid: &str) -> Result<Option<ContactId>> {
    let at: Option<i64> = conn
        .query_row(
            "SELECT id FROM contacts WHERE uuid = ?1
             UNION ALL SELECT contact_id FROM (
                 SELECT contact_id FROM import_merged WHERE uuid = ?1 ORDER BY id DESC)
             LIMIT 1",
            [uuid],
            |r| r.get(0),
        )
        .optional()?;
    at.map(|id| Ok(ContactId(follow_merges(conn, id)?)))
        .transpose()
}

/// The contacts merged into another, in the trash or deleted for good: their
/// id in the import tables and their UUID.
pub(super) fn merged_people(conn: &Connection) -> Result<Vec<(i64, String)>> {
    Ok(conn
        .prepare(
            "SELECT id, uuid FROM contacts WHERE merged_into IS NOT NULL
             UNION ALL SELECT -id, uuid FROM import_merged",
        )?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?)
}

/// Inside a purge, before the contacts go: those merged into one that stays
/// live on in `import_merged`. Returns the ids of the import tables whose
/// person is gone.
pub(super) fn keep_merged(tx: &Connection, purged: &BTreeSet<i64>) -> Result<BTreeSet<i64>> {
    let mut gone = BTreeSet::new();
    for &c in purged {
        let to = follow_merges(tx, c)?;
        if to == c || purged.contains(&to) {
            gone.insert(c);
            let with: Vec<i64> = tx
                .prepare("DELETE FROM import_merged WHERE contact_id = ?1 RETURNING -id")?
                .query_map([c], |r| r.get(0))?
                .collect::<rusqlite::Result<_>>()?;
            gone.extend(with);
            continue;
        }
        tx.execute(
            "UPDATE import_merged SET contact_id = ?2 WHERE contact_id = ?1",
            [c, to],
        )?;
        let kept = tx.execute(
            "INSERT INTO import_merged (uuid, contact_id)
             SELECT uuid, ?2 FROM contacts WHERE id = ?1 AND EXISTS (SELECT 1 FROM imports)",
            [c, to],
        )?;
        if kept == 0 {
            continue;
        }
        let id = -tx.last_insert_rowid();
        for table in ["import_items", "import_keys"] {
            tx.execute(
                &format!(
                    "UPDATE {table} SET record_id = ?2 WHERE kind = 'contact' AND record_id = ?1"
                ),
                [c, id],
            )?;
        }
    }
    Ok(gone)
}
