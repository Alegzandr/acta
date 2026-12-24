//! Imports, parts, undos, restores, deletes, purges and edits by hand over a
//! small project, in random order (fixed seeds). After every step:
//!
//! - every undone import in the trash can still come back, by doing what its
//!   row says and nothing else (no purge);
//! - a purge does what its preview said;
//! - a value set by hand is never changed by an import, its undo or its
//!   restore;
//! - a key, or the derived one it stands for, names one record;
//! - a value Claude Code wrote is known as its own;
//! - what was deleted for good stays out of the imports it was of.

use std::collections::BTreeSet;

use super::*;
use crate::store::trash::{import_above, trashed_above};
use crate::store::trash_dates::is_trashed;

/// A value of a topic: the topic and the column.
type Cell = (i64, &'static str);

const COLUMNS: [&str; 3] = ["title", "status", "state"];
const STATUSES: [&str; 4] = ["planned", "active", "blocked", "done"];

struct Play {
    w: World,
    p: ProjectId,
    seed: u64,
    serial: usize,
    log: Vec<String>,
    /// What the person wrote last.
    hand: BTreeMap<Cell, String>,
    /// What each import wrote and no undo has found gone.
    wrote: BTreeMap<(i64, Cell), String>,
    /// Every value an import ever wrote.
    ever: BTreeSet<(Cell, String)>,
    /// What an undone import wrote and its undo had to leave.
    left: BTreeMap<Cell, (i64, String)>,
    /// The keys of topics deleted for good, by import.
    gone: BTreeSet<(i64, String)>,
    /// How often each action did something.
    done: BTreeMap<&'static str, usize>,
}

impl Play {
    fn new(seed: u64) -> Play {
        let (mut w, p) = mine();
        w.s().create_epic(p, "Mine", "", H).unwrap();
        w.s().create_topic(topic_of(p, None, "Mine"), H).unwrap();
        Play {
            w,
            p,
            seed: seed.wrapping_mul(0x9e37_79b9_7f4a_7c15) | 1,
            serial: 0,
            log: vec![format!("seed {seed}")],
            hand: BTreeMap::new(),
            wrote: BTreeMap::new(),
            ever: BTreeSet::new(),
            left: BTreeMap::new(),
            gone: BTreeSet::new(),
            done: BTreeMap::new(),
        }
    }

    /// Below `n` (xorshift).
    fn roll(&mut self, n: usize) -> usize {
        self.seed ^= self.seed << 13;
        self.seed ^= self.seed >> 7;
        self.seed ^= self.seed << 17;
        (self.seed >> 11) as usize % n
    }

    fn pick<T: Clone>(&mut self, of: &[T]) -> Option<T> {
        match of.len() {
            0 => None,
            n => Some(of[self.roll(n)].clone()),
        }
    }

    fn did(&mut self, action: &'static str, what: String) {
        *self.done.entry(action).or_default() += 1;
        self.log.push(format!("{action} {what}"));
    }

    fn check(&self, ok: bool, what: impl FnOnce() -> String) {
        assert!(ok, "{}\n{}", self.log.join("\n"), what());
    }

    fn ids(&mut self, sql: &str) -> Vec<i64> {
        let mut stmt = self.w.t.store.conn.prepare(sql).unwrap();
        stmt.query_map([], |r| r.get(0))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap()
    }

    /// Every topic's values, in the trash or not.
    fn cells(&mut self) -> BTreeMap<Cell, String> {
        let mut stmt = (self.w.t.store.conn)
            .prepare("SELECT id, title, status, state FROM topics")
            .unwrap();
        let rows = stmt
            .query_map([], |r| {
                let id: i64 = r.get(0)?;
                Ok([0, 1, 2].map(|c| ((id, COLUMNS[c]), r.get::<_, String>(c + 1).unwrap())))
            })
            .unwrap();
        rows.flat_map(rusqlite::Result::unwrap).collect()
    }

    fn imports(&mut self) -> Vec<Import> {
        let p = self.p;
        self.w.s().imports(Some(p)).unwrap()
    }

    // ---- actions ----

    fn topic_line(&mut self) -> String {
        // Few names, so that imports meet.
        let n = self.roll(3);
        let status = STATUSES[self.roll(4)];
        let mut line = match self.roll(3) {
            // Keyed by its title.
            0 => format!("topic \"Topic {n}\" · {status}"),
            1 => format!("topic \"Topic {n}\" · {status} [k:{n}]"),
            _ => format!("topic \"Name {}\" · {status} [k:{n}]", self.roll(3)),
        };
        if self.roll(3) == 0 {
            self.serial += 1;
            line.push_str(&format!("\n  state: State {}", self.serial));
        }
        line
    }

    /// Gives a topic without a key of its source one, if there is any.
    fn adoption(&mut self) -> Option<String> {
        let free = self.ids(
            "SELECT id FROM topics WHERE deleted_at IS NULL AND id NOT IN (
                 SELECT record_id FROM import_keys WHERE kind = 'topic' AND NOT derived)",
        );
        let t = self.pick(&free)?;
        Some(format!("topic = T-{t} [k:{}]", self.roll(3)))
    }

    fn outline(&mut self, part: bool) -> String {
        if part
            && self.roll(3) == 0
            && let Some(line) = self.adoption()
        {
            return line;
        }
        let mut out = Vec::new();
        for _ in 0..=self.roll(3) {
            let n = self.roll(2);
            let above = match self.roll(6) {
                0 => format!("epic \"Epic {n}\" [e:{n}]"),
                1 => format!("epic \"Epic {n}\""),
                2 => format!("epic = [e:{n}]"),
                3 => format!("epic = E-{} [e:{n}]", 1 + self.roll(3)),
                4 => {
                    out.extend(self.adoption());
                    continue;
                }
                _ => {
                    out.push(self.topic_line());
                    continue;
                }
            };
            out.push(above);
            if self.roll(4) > 0 {
                out.push(format!("  {}", self.topic_line().replace('\n', "\n  ")));
            }
        }
        out.join("\n")
    }

    /// A dry run and its write, for the first outline Acta takes.
    fn write(&mut self, batch: Option<ImportId>) {
        let before = self.cells();
        let taken = (0..8).find_map(|_| {
            let o = self.outline(batch.is_some());
            let dry = self.w.call(FillArgs {
                outline: Some(o.clone()),
                batch: batch.map(|b| b.to_string()),
                ..FillArgs::default()
            });
            Some((o, dry.code?))
        });
        let Some((o, code)) = taken else { return };
        let done = self.w.call(FillArgs {
            confirm: Some(code),
            ..FillArgs::default()
        });
        done.reply.unwrap();
        let id = batch.unwrap_or_else(|| self.imports()[0].id);
        let what = if batch.is_some() { "part" } else { "import" };
        self.did(what, format!("{id}:\n{o}"));
        for (cell, v) in self.cells() {
            if before.get(&cell) == Some(&v) {
                continue;
            }
            self.check(!self.hand.contains_key(&cell), || {
                format!("{cell:?} was set by hand, and is {v}")
            });
            self.left.remove(&cell);
            self.ever.insert((cell, v.clone()));
            self.wrote.insert((id.0, cell), v);
        }
    }

    fn undo(&mut self) {
        let live: Vec<ImportId> = (self.imports().iter())
            .filter(|i| i.undone_at.is_none())
            .map(|i| i.id)
            .collect();
        let Some(&id) = live.first() else { return };
        let live = self.ids("SELECT id FROM topics WHERE deleted_at IS NULL");
        let own = self.ids(&format!(
            "SELECT record_id FROM import_items
             WHERE import_id = {} AND kind = 'topic' AND action = 'created'",
            id.0
        ));
        let mine: Vec<Cell> = (self.wrote.keys())
            .filter(|(i, (t, _))| *i == id.0 && !own.contains(t))
            .map(|(_, cell)| *cell)
            .collect();
        for cell in mine {
            if live.contains(&cell.0) {
                self.wrote.remove(&(id.0, cell));
            } else {
                let v = self.wrote[&(id.0, cell)].clone();
                self.left.insert(cell, (id.0, v));
            }
        }
        // As the person does, without the snapshot.
        let done = self.w.s().atomically(|s| {
            let p = s.undo_import_preview(id)?;
            s.undo_in(id, &p, H)
        });
        self.check(done.unwrap(), || format!("{id} moved"));
        self.did("undo", id.to_string());
    }

    fn restore_row(&mut self) {
        let rows = self.w.trash_rows();
        let Some(row) = self.pick(&rows) else { return };
        let shown = self.w.item(row).blocked();
        let done = self.w.s().restore_many(&[row], H).unwrap();
        self.log.push(format!("restore {row}: {:?}", done.refused));
        self.check(shown.is_some() == done.restored.is_empty(), || {
            format!("{row} shows {shown:?}")
        });
        if done.restored.is_empty() {
            return;
        }
        self.did("restore", row.to_string());
        if let TrashRow::Import(i) = row {
            let now = self.cells();
            self.left
                .retain(|cell, (by, v)| *by != i.0 || now.get(cell) != Some(v));
        }
    }

    fn delete(&mut self) {
        let table = ["epics", "topics", "topics", "topics"][self.roll(4)];
        let mut ids = self.ids(&format!("SELECT id FROM {table} WHERE deleted_at IS NULL"));
        if table == "topics" && self.roll(2) == 0 {
            // One of the import that is undone next.
            ids = self.ids(
                "SELECT t.id FROM topics t JOIN import_items i
                   ON i.kind = 'topic' AND i.record_id = t.id
                 WHERE t.deleted_at IS NULL
                   AND i.import_id = (SELECT max(id) FROM imports WHERE undone_at IS NULL)",
            );
        }
        let Some(id) = self.pick(&ids) else { return };
        let r = if table == "epics" {
            epic(id)
        } else {
            topic(id)
        };
        self.w.delete(r);
        self.did("delete", r.to_string());
    }

    fn purge(&mut self) {
        let mut rows = self.w.trash_rows();
        if self.roll(4) > 0 {
            // An import purged leaves little to look at.
            rows.retain(|r| r.record().is_some());
        }
        let Some(row) = self.pick(&rows) else { return };
        let named: Vec<(i64, i64, String)> = {
            let mut stmt = (self.w.t.store.conn)
                .prepare("SELECT record_id, import_id, key FROM import_items WHERE kind = 'topic' AND key IS NOT NULL")
                .unwrap();
            stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
                .unwrap()
                .collect::<rusqlite::Result<_>>()
                .unwrap()
        };
        let goes = self.w.s().trash_purge_preview(Some(&[row])).unwrap();
        let done = self.w.s().trash_purge(&[row]).unwrap();
        self.check(goes.chosen.is_empty() == !done.skipped.is_empty(), || {
            format!("the preview of {row} said {goes:?}, the purge {done:?}")
        });
        if done.total() == 0 {
            return;
        }
        self.did("purge", row.to_string());
        let stay = self.ids("SELECT id FROM topics");
        let mine = |cell: &Cell| stay.contains(&cell.0);
        self.hand.retain(|c, _| mine(c));
        self.wrote.retain(|(_, c), _| mine(c));
        self.left.retain(|c, _| mine(c));
        for (t, import, key) in named {
            if !stay.contains(&t) {
                self.gone.insert((import, key));
            }
        }
    }

    /// A new value, or one an import had written that an undo took back.
    fn edit(&mut self) {
        let live = self.ids("SELECT id FROM topics WHERE deleted_at IS NULL");
        let Some(t) = self.pick(&live) else { return };
        let cell = (t, COLUMNS[self.roll(3)]);
        self.serial += 1;
        let mut values: Vec<String> = match cell.1 {
            "status" => STATUSES.map(String::from).into(),
            _ => vec![format!("By hand {}", self.serial)],
        };
        let known = self.ever.iter().filter(|(c, _)| *c == cell);
        values.extend(known.map(|(_, v)| v.clone()));
        let now = self.cells()[&cell].clone();
        // The same as an import wrote and still holds cannot be told from it.
        let its = |v: &String| self.wrote.iter().any(|((_, c), w)| *c == cell && w == v);
        values.retain(|v| *v != now && !its(v));
        let Some(v) = self.pick(&values) else { return };
        let mut patch = TopicPatch::default();
        match cell.1 {
            "title" => patch.title = Some(v.clone()),
            "state" => patch.state = Some(v.clone()),
            _ => patch.status = Status::parse(&v),
        }
        self.w.patch(t, patch);
        self.left.remove(&cell);
        self.did("edit", format!("{cell:?}: {v}"));
        self.hand.insert(cell, v);
    }

    fn move_topic(&mut self) {
        let topics = self.ids("SELECT id FROM topics WHERE deleted_at IS NULL");
        let epics = self.ids("SELECT id FROM epics WHERE deleted_at IS NULL");
        let (Some(t), Some(e)) = (self.pick(&topics), self.pick(&epics)) else {
            return;
        };
        let to = TopicPatch {
            epic: Some(Some(EpicId(e))),
            ..TopicPatch::default()
        };
        self.w.patch(t, to);
        self.did("move", format!("T-{t} to E-{e}"));
    }

    fn step(&mut self) {
        // Undos and restores come in runs, as with a wrong first fill.
        let again = self.roll(2) == 0;
        let last = self.log.last().map(|l| l.split(' ').next().unwrap_or(""));
        let action = match last {
            Some("undo") if again => 7,
            Some("restore") if again => 13,
            _ => self.roll(24),
        };
        match action {
            0..=3 => self.write(None),
            4..=6 => {
                // Any of them, for the refusals too; mostly one still there.
                let mut all = self.imports();
                if self.roll(4) > 0 {
                    all.retain(|i| i.undone_at.is_none());
                }
                if let Some(i) = self.pick(&all) {
                    self.write(Some(i.id));
                }
            }
            7..=12 => self.undo(),
            13..=16 => self.restore_row(),
            17..=18 => self.delete(),
            19..=20 => self.purge(),
            21..=22 => self.edit(),
            _ => self.move_topic(),
        }
    }

    // ---- what must hold ----

    fn holds(&mut self) {
        self.w.whole();
        let cells = self.cells();
        for (cell, v) in &self.hand {
            self.check(cells.get(cell) == Some(v), || {
                format!(
                    "{cell:?} was {v}, set by hand, and is {:?}",
                    cells.get(cell)
                )
            });
        }

        let p = self.p;
        let keys = self.w.s().import_keys(p).unwrap();
        let mut names = BTreeMap::new();
        for k in &keys {
            for name in [Some(&k.key), k.base.as_ref()].into_iter().flatten() {
                let of = names.insert(name, (k.kind, k.id));
                self.check(of.is_none_or(|of| of == (k.kind, k.id)), || {
                    format!("{name} is {of:?} and {:?}", (k.kind, k.id))
                });
            }
            if k.kind != ImportKind::Topic {
                continue;
            }
            for c in COLUMNS {
                let (cell, Some(hash)) = ((k.id, c), k.fields.get(c)) else {
                    continue;
                };
                let known = field_hash(&cells[&cell]) == *hash;
                let other = self.hand.contains_key(&cell) || self.left.contains_key(&cell);
                self.check(known || other, || {
                    format!("{cell:?} is {}, not known as Claude Code's", cells[&cell])
                });
            }
        }

        let marks = self.w.s().import_purged(p).unwrap();
        let imports = self.imports();
        for (import, key) in &self.gone {
            let live = |i: &Import| i.id.0 == *import && i.undone_at.is_none();
            let out = marks.contains(&field_hash(key)) || names.contains_key(key);
            self.check(out || !imports.iter().any(live), || {
                format!("{key} of I-{import} was deleted for good, and is not marked")
            });
        }

        for i in imports {
            if self.w.s().import_in_trash(i.id).unwrap() == ImportTrash::Waiting {
                let mut path = Vec::new();
                let back: Result<()> = self.w.s().atomically(|s| {
                    come_back(s, i.id.into(), &mut path);
                    Err(Error::Invalid("only tried".into()))
                });
                assert!(back.is_err());
                self.check(path.last().is_some_and(|p| p == "back"), || {
                    format!("{} cannot come back:\n{}", i.id, path.join("\n"))
                });
            }
        }
    }
}

/// [`TrashItem::blocked`], without listing the whole trash.
fn blocked(s: &Store, row: TrashRow) -> Option<RestoreBlocked> {
    let (above, rebound) = match row {
        TrashRow::Record(r) => (trashed_above(&s.conn, r).unwrap(), None),
        TrashRow::Import(i) => (import_above(s, i).unwrap(), s.import_rebound(i).unwrap()),
    };
    let first = above.last().copied().map(RestoreBlocked::First);
    first.or(rebound.map(RestoreBlocked::Rebound))
}

/// Restores a row by doing what it says, until nothing holds it back. The
/// path ends with `back`, or where it goes round in circles.
pub(super) fn come_back(s: &mut Store, row: TrashRow, path: &mut Vec<String>) {
    while path.len() < 60 {
        if !is_trashed(&s.conn, row).unwrap() {
            // Restored, maybe with another.
            path.push("back".into());
            return;
        }
        let blocked = blocked(s, row);
        path.push(format!("{row}: {blocked:?}"));
        match blocked {
            None => {
                let done = s.restore_many(&[row], H).unwrap();
                assert_eq!(done.restored, [row], "{path:?}");
            }
            Some(RestoreBlocked::First(other)) => come_back(s, other, path),
            Some(RestoreBlocked::Rebound(other)) => {
                let project = s.import_record(other).unwrap().project;
                for i in s.imports(Some(project)).unwrap() {
                    if i.undone_at.is_none() && i.id >= other {
                        let p = s.undo_import_preview(i.id).unwrap();
                        assert!(s.undo_in(i.id, &p, H).unwrap(), "{path:?}");
                        path.push(format!("undo {}", i.id));
                    }
                }
            }
        }
    }
    path.push("in circles".into());
}

/// Four of these seeds (2, 22, 28 and 31) each fail without one of the rules
/// this test was written for.
const SEEDS: [u64; 8] = [1, 2, 5, 7, 13, 22, 28, 31];

/// `ACTA_ORDER_SEEDS=100,900` runs those instead, for a longer search.
#[test]
fn any_order_keeps_every_import_restorable_and_the_persons_values() {
    let seeds: Vec<u64> = match std::env::var("ACTA_ORDER_SEEDS") {
        Ok(range) => {
            let (from, to) = range.split_once(',').unwrap();
            (from.parse().unwrap()..to.parse().unwrap()).collect()
        }
        Err(_) => SEEDS.to_vec(),
    };
    let mut done: BTreeMap<&str, usize> = BTreeMap::new();
    for seed in seeds {
        let mut play = Play::new(seed);
        for _ in 0..40 {
            play.step();
            play.holds();
        }
        for (action, n) in play.done {
            *done.entry(action).or_default() += n;
        }
    }
    // Every action took place.
    for action in [
        "import", "part", "undo", "restore", "delete", "purge", "edit", "move",
    ] {
        assert!(done.get(action).is_some_and(|n| *n > 2), "{done:?}");
    }
}
