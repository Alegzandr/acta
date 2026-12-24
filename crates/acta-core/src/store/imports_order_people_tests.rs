//! The same as `imports_order_tests.rs`, over contacts, questions and
//! memories: merges, adoption, supersedes, purges that free ids, settled
//! questions, open pairs and the daily maintenance, in random order (fixed
//! seeds). What the test knows is kept by UUID, which no purge gives again.
//! After every step:
//!
//! - every row of the trash can come back by doing what it says, purge aside,
//!   and none is held back by an import that is undone;
//! - a person, a text or an answer set by hand is as it was set, or names who
//!   that person became;
//! - an undo does what its preview said, and every person it names is the one
//!   named before the import, or who they became; a restore changes no value;
//! - the person's contacts and memories stay unless the person ended them;
//! - no memory is replaced by what is in the trash of an undone import, and
//!   none replaces what replaced it;
//! - the import tables name the records they were written for.

use std::collections::BTreeSet;

use super::order::come_back;
use super::*;
use crate::store::MergeTrace;
use crate::store::imports_people::person_named;
use crate::store::purge::KINDS;

/// A value: the UUID of its record and the column.
type Cell = (String, &'static str);

const NAMES: [&str; 3] = ["Ann", "Bob", "Cid"];
const WORDS: [&str; 6] = [
    "harbour opening gates morning",
    "lantern battery replaced yearly",
    "anchor chain length metres",
    "crane operator certificate",
    "fuel barge schedule monday",
    "tide table printed office",
];

/// A merge as the app's undo keeps it.
struct Merged {
    from: ContactId,
    before: Contact,
    uses: Vec<Record>,
    trace: MergeTrace,
}

struct Play {
    w: World,
    p: ProjectId,
    seed: u64,
    serial: usize,
    log: Vec<String>,
    /// How far the maintenance is ahead of the clock, in days.
    ahead: i64,
    /// What the person set; people by UUID.
    hand: BTreeMap<Cell, String>,
    /// What each import wrote over, and what it wrote there.
    before: BTreeMap<(i64, Cell), String>,
    wrote: BTreeMap<(i64, Cell), String>,
    /// Who each merged contact was merged into.
    became: BTreeMap<String, String>,
    /// The contacts and memories of the person's that nobody ended.
    people: BTreeSet<String>,
    memories: BTreeSet<String>,
    /// The record each line of the import tables was written for.
    lines: BTreeMap<(i64, String, i64), String>,
    merges: Vec<Merged>,
    done: BTreeMap<&'static str, usize>,
}

impl Drop for Play {
    fn drop(&mut self) {
        if std::thread::panicking() {
            eprintln!("{}", self.log.join("\n"));
        }
    }
}

/// Every value: live or not, by cell; and the live records.
type Values = (BTreeMap<Cell, String>, BTreeSet<String>);

impl Play {
    fn new(seed: u64) -> Play {
        let (mut w, p) = mine();
        w.s().create_epic(p, "Mine", "", H).unwrap();
        Play {
            w,
            p,
            seed: (seed + 1).wrapping_mul(0x9e37_79b9_7f4a_7c15) | 1,
            serial: 0,
            log: vec![format!("seed {seed}")],
            ahead: 0,
            hand: BTreeMap::new(),
            before: BTreeMap::new(),
            wrote: BTreeMap::new(),
            became: BTreeMap::new(),
            people: BTreeSet::new(),
            memories: BTreeSet::new(),
            lines: BTreeMap::new(),
            merges: Vec::new(),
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

    fn next(&mut self) -> usize {
        self.serial += 1;
        self.serial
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
        assert!(ok, "{}", what());
    }

    fn ids(&mut self, sql: &str) -> Vec<i64> {
        let mut stmt = self.w.t.store.conn.prepare(sql).unwrap();
        stmt.query_map([], |r| r.get(0))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap()
    }

    /// One live row of a table, by local id.
    fn one(&mut self, table: &str, cond: &str) -> Option<i64> {
        let ids = self.ids(&format!(
            "SELECT id FROM {table} WHERE deleted_at IS NULL AND {cond}"
        ));
        self.pick(&ids)
    }

    fn uuid(&mut self, r: impl Into<TrashRow>) -> String {
        match r.into() {
            TrashRow::Record(r) => self.w.s().import_uuid(r).unwrap(),
            TrashRow::Import(i) => self.w.uuid(i),
        }
    }

    /// Who a person is now, through every merge.
    fn now(&self, uuid: &str) -> String {
        let mut at = uuid;
        while let Some(to) = self.became.get(at) {
            at = to;
        }
        at.to_owned()
    }

    fn values(&mut self) -> Values {
        let mut cells = BTreeMap::new();
        let mut live = BTreeSet::new();
        for (table, columns) in [
            (
                "topics",
                &["title", "report", "epic_id", "status"] as &[&'static str],
            ),
            ("questions", &["text", "asked", "status", "answer"]),
            ("kb_entries", &["title", "summary", "body", "state", "by"]),
            ("contacts", &["name", "job_title"]),
        ] {
            let sql: Vec<String> = columns
                .iter()
                .map(|c| match *c {
                    "report" => {
                        "(SELECT uuid FROM contacts c WHERE c.id = x.report_contact_id)".into()
                    }
                    "asked" => {
                        "(SELECT uuid FROM contacts c WHERE c.id = x.asked_contact_id)".into()
                    }
                    "by" => "(SELECT uuid FROM kb_entries k WHERE k.id = x.superseded_by)".into(),
                    c => format!("CAST(x.{c} AS TEXT)"),
                })
                .collect();
            let mut stmt = (self.w.t.store.conn)
                .prepare(&format!(
                    "SELECT x.uuid, x.deleted_at IS NULL, {} FROM {table} x",
                    sql.join(", ")
                ))
                .unwrap();
            let mut rows = stmt.query([]).unwrap();
            while let Some(r) = rows.next().unwrap() {
                let uuid: String = r.get(0).unwrap();
                if r.get(1).unwrap() {
                    live.insert(uuid.clone());
                }
                for (i, c) in columns.iter().enumerate() {
                    let v: Option<String> = r.get(i + 2).unwrap();
                    cells.insert((uuid.clone(), *c), v.unwrap_or_default());
                }
            }
        }
        (cells, live)
    }

    fn imports(&mut self) -> Vec<Import> {
        let p = self.p;
        self.w.s().imports(Some(p)).unwrap()
    }

    // ---- imports ----

    fn person_of(&mut self, what: &str, named: &[usize]) -> String {
        match self.pick(named) {
            Some(n) if self.roll(3) > 0 => format!(" · {what} {}", NAMES[n]),
            _ => String::new(),
        }
    }

    fn memory_lines(&mut self, head: &str, key: usize) -> String {
        let (n, words) = (self.next(), WORDS[self.roll(WORDS.len())]);
        let old = self.one("kb_entries", "state = 'live'");
        let how = match old {
            Some(k) if self.roll(2) == 0 => format!("supersedes K-{k}"),
            _ => "keep".into(),
        };
        format!(
            "{head} \"{words} {n}\" · {how} [m:{key}]\n  summary: S{n}.\n  > {words} number {n} zz{}.",
            n * 7919
        )
    }

    fn outline(&mut self) -> String {
        let mut out = Vec::new();
        let mut named = Vec::new();
        for (n, name) in NAMES.iter().enumerate() {
            match self.roll(5) {
                0 | 1 => out.push(format!("contact \"{name}\" [c:{n}]")),
                2 => out.push(format!("contact \"{name}\"")),
                _ => continue,
            }
            named.push(n);
        }
        if self.roll(4) == 0
            && let Some(c) = self.one("contacts", "true")
        {
            out.push(format!("contact = C-{c} [c:{}]", self.roll(5)));
        }
        let mut indent = "";
        if self.roll(4) == 0 {
            out.push("epic \"Epic\" [e:1]".into());
            indent = "  ";
        }
        for _ in 0..=self.roll(2) {
            let n = self.roll(3);
            let who = self.person_of("report", &named);
            let key = ["", &format!(" [t:{n}]")][self.roll(2)].to_owned();
            out.push(format!("{indent}topic \"Topic {n}\"{who}{key}"));
            if self.roll(2) == 0 {
                let who = self.person_of("asked", &named);
                let text = ["How many?".into(), format!("How many {}?", self.next())];
                let text = &text[self.roll(2)];
                out.push(format!("{indent}  question \"{text}\"{who} [q:{n}]"));
            }
            if self.roll(5) == 0 {
                let memory = self.memory_lines("memory", 4 + n);
                out.extend(memory.lines().map(|l| format!("{indent}  {l}")));
            }
        }
        for _ in 0..self.roll(3) {
            let key = self.roll(4);
            out.push(self.memory_lines("memory project", key));
        }
        out.join("\n")
    }

    /// A dry run and its write, for the first outline Acta takes.
    fn write(&mut self, batch: Option<ImportId>) {
        let (before, _) = self.values();
        let taken = (0..8).find_map(|_| {
            let o = self.outline();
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
        self.did(
            if batch.is_some() { "part" } else { "import" },
            format!("{batch:?}:\n{o}"),
        );
        self.check(done.reply.is_ok(), || format!("{:?}", done.reply));
        let id = batch.unwrap_or_else(|| self.imports()[0].id);
        self.log.push(format!("= {id}"));
        let (after, _) = self.values();
        for (cell, v) in after {
            let old = before.get(&cell);
            if old == Some(&v) {
                continue;
            }
            // The outline names the one it replaces: that ends it.
            if cell.1 == "state" {
                self.memories.remove(&cell.0);
            }
            let at = (id.0, cell);
            if let Some(old) = old {
                self.before.entry(at.clone()).or_insert(old.clone());
            }
            self.wrote.insert(at, v);
        }
    }

    fn undo(&mut self) {
        let live = |i: &&Import| i.undone_at.is_none();
        let Some(id) = self.imports().iter().find(live).map(|i| i.id) else {
            return;
        };
        let (before, was_live) = self.values();
        let created = self.ids(&format!(
            "SELECT record_id FROM import_items
             WHERE import_id = {} AND kind = 'contact' AND action = 'created' AND record_id IN
                 (SELECT id FROM contacts WHERE deleted_at IS NULL)",
            id.0
        ));
        // As the person does, without the snapshot.
        let shown = self.w.preview(id);
        self.did("undo", format!("{id}: {shown:?}"));
        let done = self.w.s().atomically(|s| s.undo_in(id, &shown, H));
        self.check(done.as_ref().is_ok_and(|d| *d), || format!("{done:?}"));

        // What it said is what it did.
        let batch = self.w.uuid(id);
        let mut gone = 0;
        for (table, _) in KINDS {
            let but = ["", " AND kind <> 'system'"][usize::from(table == "entries")];
            let sql = format!("SELECT count(*) FROM {table} WHERE deleted_batch = '{batch}'{but}");
            gone += self.w.rows(&sql) as usize;
        }
        self.check(gone == shown.records, || format!("{gone} went"));
        let stay = |c: &&i64| self.w.t.store.contact(ContactId(**c)).is_ok();
        let stay = created.iter().filter(stay).count();
        self.check(stay == shown.contacts_kept, || format!("{stay} stay"));
        let (after, live) = self.values();
        self.check(live.is_subset(&was_live), || "an undo restored".into());
        let mut changed = Vec::new();
        for (cell, v) in &after {
            // One on a record that goes too went back first, and counts.
            if before[cell] == *v {
                continue;
            }
            self.check(was_live.contains(&cell.0), || format!("{cell:?} moved"));
            let first = self.before.get(&(id.0, cell.clone()));
            let ok = match cell.1 {
                "by" => continue,
                "state" => v == "live",
                "report" | "asked" => first.is_some_and(|f| self.now(f) == *v),
                _ => first == Some(v),
            };
            self.check(ok, || {
                format!("{cell:?} was {first:?} before {id}, and is {v}")
            });
            changed.push(cell);
        }
        self.check(changed.len() == shown.values, || {
            format!("values: {changed:?}")
        });
        // One written under a topic of the import went with it.
        self.memories.retain(|m| live.contains(m));
        // A record that is not here still holds what the import wrote.
        self.wrote
            .retain(|(i, c), _| *i != id.0 || !live.contains(&c.0));
    }

    fn restore_row(&mut self) {
        let rows = self.w.trash_rows();
        let Some(row) = self.pick(&rows) else { return };
        let shown = self.w.item(row).blocked();
        let (before, was_live) = self.values();
        let done = self.w.s().restore_many(&[row], H);
        self.check(done.is_ok(), || format!("restore {row}: {done:?}"));
        let done = done.unwrap();
        self.log.push(format!("restore {row}: {:?}", done.refused));
        let merged = matches!(done.refused[..], [(_, Refused::Merged)]);
        self.check(
            merged || shown.is_some() == !done.refused.is_empty(),
            || format!("{row} shows {shown:?}"),
        );
        if done.restored.is_empty() {
            return;
        }
        self.did("restore", row.to_string());
        let (after, live) = self.values();
        for (cell, v) in &after {
            let same = before[cell] == *v || (cell.1 == "by" && v.is_empty());
            let again = cell.1 == "state" && v == "live" && !was_live.contains(&cell.0);
            self.check(same || again, || format!("{cell:?} is {v}"));
        }
        for uuid in live.difference(&was_live) {
            let theirs = |t: &str| {
                format!("SELECT id FROM {t} WHERE uuid = '{uuid}' AND created_by = 'human'")
            };
            if !self.ids(&theirs("contacts")).is_empty() {
                self.people.insert(uuid.clone());
            }
            if after
                .get(&(uuid.clone(), "state"))
                .is_some_and(|s| s == "live")
                && !self.ids(&theirs("kb_entries")).is_empty()
            {
                self.memories.insert(uuid.clone());
            }
        }
    }

    // ---- by hand ----

    /// The memories that ended in this one are the person's doing with it.
    fn end_with(&mut self, uuid: &str) {
        let (cells, _) = self.values();
        for m in self.memories.clone() {
            let mut at = m.clone();
            let mut seen = BTreeSet::new();
            while !at.is_empty() && seen.insert(at.clone()) {
                if at == uuid {
                    self.memories.remove(&m);
                }
                at = cells[&(at, "by")].clone();
            }
        }
    }

    fn delete(&mut self) {
        let table = ["contacts", "topics", "questions", "kb_entries", "epics"][self.roll(5)];
        let Some(id) = self.one(table, "true") else {
            return;
        };
        let r = match table {
            "contacts" => Record::Contact(ContactId(id)),
            "topics" => topic(id),
            "questions" => Record::Question(QuestionId(id)),
            "kb_entries" => Record::Kb(KbId(id)),
            _ => epic(id),
        };
        let uuid = self.uuid(r);
        let (_, was_live) = self.values();
        self.w.delete(r);
        let (cells, live) = self.values();
        for gone in was_live.difference(&live) {
            if cells.contains_key(&(gone.clone(), "by")) {
                self.end_with(gone);
            }
        }
        let gone: Vec<String> = self
            .people
            .iter()
            .filter(|p| self.now(p) == uuid)
            .cloned()
            .collect();
        for p in gone {
            self.people.remove(&p);
        }
        self.did("delete", r.to_string());
    }

    /// After a purge: what the test knew of what is gone.
    fn forget(&mut self) {
        let (cells, _) = self.values();
        let here = |c: &Cell| cells.contains_key(c);
        self.hand.retain(|c, _| here(c));
        self.before.retain(|(_, c), _| here(c));
        self.wrote.retain(|(_, c), _| here(c));
        self.merges.clear();
        // Who a contact became is gone when that one is.
        let ends: Vec<String> = self.became.keys().map(|c| self.now(c)).collect();
        for end in ends {
            if !cells.contains_key(&(end.clone(), "name")) {
                self.became.retain(|_, to| *to != end);
            }
        }
    }

    fn purge(&mut self) {
        let mut rows = self.w.trash_rows();
        match self.roll(4) {
            0 => {}
            1 | 2 => rows.retain(|r| r.record().is_some()),
            _ => rows.retain(|r| matches!(r.record(), Some(Record::Contact(_)))),
        }
        let Some(row) = self.pick(&rows) else { return };
        let goes = self.w.s().trash_purge_preview(Some(&[row])).unwrap();
        let done = self.w.s().trash_purge(&[row]);
        self.check(done.is_ok(), || format!("purge {row}: {done:?}"));
        let done = done.unwrap();
        self.check(goes.chosen.is_empty() == !done.skipped.is_empty(), || {
            format!("the preview of {row} said {goes:?}, the purge {done:?}")
        });
        if done.total() > 0 {
            self.did("purge", row.to_string());
            self.forget();
        }
    }

    fn days(&mut self) {
        self.ahead += 3 + self.roll(20) as i64;
        self.did("days", self.ahead.to_string());
        self.w.daily(now_ms() + self.ahead * DAY);
        self.forget();
    }

    fn merge(&mut self) {
        let ids = self.ids("SELECT id FROM contacts WHERE deleted_at IS NULL");
        let (Some(a), Some(b)) = (self.pick(&ids), self.pick(&ids)) else {
            return;
        };
        if a == b {
            return;
        }
        let (from, into) = (ContactId(a), ContactId(b));
        let before = self.w.s().contact(into).unwrap();
        let uses = self.w.s().contact_uses(from).unwrap();
        let uses = uses.into_iter().map(|u| u.record).collect();
        let trace = self.w.s().merge_contacts(from, into, H).unwrap();
        self.merges.push(Merged {
            from,
            before,
            uses,
            trace,
        });
        let [a, b] = [from, into].map(|c| self.uuid(Record::Contact(c)));
        self.became.insert(a, b);
        self.did("merge", format!("{from} into {into}"));
        self.same_as_written();
    }

    /// A person set by hand who is now the one an import wrote there cannot
    /// be told from it.
    fn same_as_written(&mut self) {
        let (cells, _) = self.values();
        let its = |c: &Cell| {
            let v = &cells[c];
            (self.wrote.iter()).any(|((_, x), w)| x == c && w == v)
        };
        let same: Vec<Cell> = self.hand.keys().filter(|c| its(c)).cloned().collect();
        for c in same {
            self.hand.remove(&c);
        }
    }

    /// `Mod+Z` of the last merge.
    fn unmerge(&mut self) {
        let Some(m) = self.merges.pop() else { return };
        let into = m.before.id;
        if self.w.s().contact(into).is_err() {
            return;
        }
        let done = (self.w.s()).unmerge_contacts(m.from, &m.before, &m.uses, &m.trace, H);
        if done.is_err() {
            return;
        }
        let from = self.uuid(Record::Contact(m.from));
        self.became.remove(&from);
        // A record in the trash meanwhile keeps the other: read again.
        let (cells, _) = self.values();
        for (c, v) in &mut self.hand {
            if *v == from {
                *v = cells[c].clone();
            }
        }
        self.did("unmerge", format!("{} from {into}", m.from));
        self.same_as_written();
    }

    fn add(&mut self) {
        let (n, p) = (self.next(), self.p);
        if self.roll(2) == 0 {
            let level = ContactLevel::Project(p);
            let name = [NAMES[n % 3].to_owned(), format!("Person {n}")][self.roll(2)].clone();
            let c = self.w.s().create_contact(&name, level, H).unwrap();
            let uuid = self.uuid(Record::Contact(c));
            self.people.insert(uuid);
            self.did("person", format!("{c} {name}"));
            return;
        }
        let words = WORDS[self.roll(WORDS.len())];
        let topic = self.one("topics", "true").filter(|_| self.roll(4) == 0);
        let new = NewKb {
            owner: topic.map_or(Owner::Project(p), |t| Owner::Topic(TopicId(t))),
            kind: KbKind::Memory,
            title: words.into(),
            summary: "By Alexandre.".into(),
            body: format!("{words} by hand."),
            from_file: false,
        };
        let k = self.w.s().kb_create(new, H).unwrap();
        self.w.s().kb_recheck(k, H).unwrap();
        let uuid = self.uuid(Record::Kb(k));
        self.memories.insert(uuid);
        self.did("memory", k.to_string());
    }

    fn end_memory(&mut self) {
        let live =
            self.ids("SELECT id FROM kb_entries WHERE deleted_at IS NULL AND state = 'live'");
        let (Some(a), Some(b)) = (self.pick(&live), self.pick(&live)) else {
            return;
        };
        let (a, b) = (KbId(a), KbId(b));
        match self.roll(5) {
            0 => {
                let uuid = self.uuid(Record::Kb(a));
                self.end_with(&uuid);
                (self.w.s().kb_retire(a, None, "", &KbWriteCtx::default(), H)).unwrap();
                self.did("retire", a.to_string());
            }
            1 => {
                if let Some(k) = self.one("kb_entries", "state <> 'live'") {
                    self.w.s().kb_make_live(KbId(k), H).unwrap();
                    self.did("live", format!("K-{k}"));
                }
            }
            _ if a == b => {}
            2 | 3 => {
                self.w.s().kb_merge(a, b, H).unwrap();
                self.did("absorb", format!("{b} into {a}"));
                let uuid = self.uuid(Record::Kb(a));
                let (cells, _) = self.values();
                let c = (uuid, "body");
                self.hand.insert(c.clone(), cells[&c].clone());
                self.same_as_written();
            }
            _ => {
                self.w.s().kb_replace_with(a, &[b], H).unwrap();
                self.did("replace", format!("{b} by {a}"));
            }
        }
    }

    fn settle(&mut self) {
        let Some(q) = self.one("questions", "true") else {
            return;
        };
        let q = QuestionId(q);
        let status = self.w.s().question(q).unwrap().status;
        match (status, self.roll(4)) {
            (QuestionStatus::Open, 0) => self.w.s().drop_question(q, H).unwrap(),
            (QuestionStatus::Open, n) => {
                let text = format!("Answer {}", self.next());
                // Refused when it is logged already.
                if self.w.s().answer(q, Some(&text), n == 1, H).is_err() {
                    return;
                }
            }
            _ => self.w.s().reopen_question(q, H).unwrap(),
        }
        self.did("settle", q.to_string());
        let (uuid, (cells, _)) = (self.uuid(Record::Question(q)), self.values());
        for c in ["status", "answer"] {
            let c = (uuid.clone(), c);
            self.hand.insert(c.clone(), cells[&c].clone());
        }
    }

    /// Names somebody else, or nobody; or rewrites a question or a memory.
    fn edit(&mut self) {
        let table = ["topics", "topics", "questions", "kb_entries"][self.roll(4)];
        let cond = match table {
            "questions" => "status = 'open'",
            "kb_entries" => "state = 'live'",
            _ => "true",
        };
        let Some(id) = self.one(table, cond) else {
            return;
        };
        let who = match self.roll(4) {
            0 => None,
            _ => self.one("contacts", "true").map(ContactId),
        };
        let name = match who {
            Some(c) => self.uuid(Record::Contact(c)),
            None => String::new(),
        };
        let text = format!("By hand {}", self.next());
        let (r, column, value) = match table {
            "topics" => (topic(id), "report", name),
            "kb_entries" => (Record::Kb(KbId(id)), "body", text),
            _ if self.roll(2) == 0 => (Record::Question(QuestionId(id)), "text", text),
            _ => (Record::Question(QuestionId(id)), "asked", name),
        };
        let cell = (self.uuid(r), column);
        let (cells, _) = self.values();
        let its = |((_, c), v): (&(i64, Cell), &String)| *c == cell && *v == value;
        if cells[&cell] == value || self.wrote.iter().any(its) {
            // Nothing changes, or it could not be told from an import's.
            return;
        }
        let s = self.w.s();
        match (r, column) {
            (Record::Kb(k), _) => {
                let update = KbUpdate {
                    expected_rev: None,
                    title: None,
                    summary: None,
                    edit: KbEdit::Body(value.clone()),
                };
                s.kb_update(k, update, H).unwrap();
                s.kb_recheck(k, H).unwrap();
            }
            (Record::Question(q), "text") => s.edit_question(q, Some(&value), None, H).unwrap(),
            (Record::Question(q), _) => s.edit_question(q, None, Some(who), H).unwrap(),
            _ => {
                s.set_report_to(r, who, H).unwrap();
            }
        }
        self.did("edit", format!("{r} {column}: {who:?}"));
        self.hand.insert(cell, value);
    }

    fn step(&mut self) {
        let again = self.roll(2) == 0;
        let last = self
            .log
            .last()
            .map(|l| l.split([' ', ':']).next().unwrap_or(""));
        let action = match last {
            Some("undo") if again => 6,
            Some("restore") if again => 11,
            _ => self.roll(34),
        };
        match action {
            0..=4 => self.write(None),
            5 => {
                let open = self.imports().into_iter().find(|i| i.undone_at.is_none());
                if let Some(i) = open {
                    self.write(Some(i.id));
                }
            }
            6..=10 => self.undo(),
            11..=14 => self.restore_row(),
            15..=16 => self.delete(),
            17..=19 => self.purge(),
            20..=22 => self.merge(),
            23 => self.unmerge(),
            24..=25 => self.add(),
            26..=28 => self.end_memory(),
            29 => self.settle(),
            30..=32 => self.edit(),
            _ => self.days(),
        }
    }

    // ---- what must hold ----

    fn holds(&mut self) {
        self.w.whole();
        let (cells, live) = self.values();
        for (cell, v) in &self.hand {
            let v = match cell.1 {
                "report" | "asked" => self.now(v),
                _ => v.clone(),
            };
            self.check(cells[cell] == v, || {
                format!("{cell:?} was {v} by hand, and is {}", cells[cell])
            });
        }
        for c in &self.people {
            self.check(live.contains(&self.now(c)), || format!("{c} is not live"));
        }
        self.memories_hold(&cells, &live);
        self.tables_hold();

        for i in self.imports() {
            let id = i.id;
            if self.w.s().import_in_trash(id).unwrap() == ImportTrash::Waiting {
                self.comes_back(id.into());
            }
        }
        let rows = self.w.trash_rows();
        if let Some(row) = self.pick(&rows) {
            let merged = match row {
                TrashRow::Record(Record::Contact(c)) => {
                    self.w.s().contact_any(c).unwrap().merged_into.is_some()
                }
                _ => false,
            };
            if !merged {
                self.comes_back(row);
            }
        }
    }

    fn comes_back(&mut self, row: TrashRow) {
        let mut path = Vec::new();
        let tried = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let back: Result<()> = self.w.s().atomically(|s| {
                come_back(s, row, &mut path);
                Err(Error::Invalid("only tried".into()))
            });
            assert!(back.is_err());
        }));
        self.check(
            tried.is_ok() && path.last().is_some_and(|p| p == "back"),
            || format!("{row} cannot come back:\n{}", path.join("\n")),
        );
    }

    fn memories_hold(&self, cells: &BTreeMap<Cell, String>, live: &BTreeSet<String>) {
        let undone: BTreeSet<String> = {
            let s = &self.w.t.store;
            let mut stmt = (s.conn)
                .prepare(
                    "SELECT k.uuid FROM kb_entries k JOIN imports i ON i.uuid = k.deleted_batch
                     WHERE i.undone_at IS NOT NULL",
                )
                .unwrap();
            let rows = stmt.query_map([], |r| r.get(0)).unwrap();
            rows.collect::<rusqlite::Result<_>>().unwrap()
        };
        let by = |k: &String| cells[&(k.clone(), "by")].clone();
        let state = |k: &String| cells[&(k.clone(), "state")].as_str();
        for (k, column) in cells.keys() {
            if *column != "by" {
                continue;
            }
            let mut chain = vec![k.clone()];
            while let Some(next) = Some(by(chain.last().unwrap())).filter(|n| !n.is_empty()) {
                self.check(!chain.contains(&next), || {
                    format!("{chain:?} replace each other")
                });
                chain.push(next);
            }
            let after = &chain[1..];
            let waits = after.iter().take_while(|k| undone.contains(*k));
            if live.contains(k) {
                self.check(waits.clone().all(|k| state(k) != "live"), || {
                    format!("{k} was replaced by what an undo took: {chain:?}")
                });
            }
            if self.memories.contains(k) {
                let end = chain.iter().any(|k| live.contains(k) && state(k) == "live");
                self.check(end, || {
                    format!("the person's {k} is live nowhere: {chain:?}")
                });
            }
        }
    }

    /// The import tables: each line of them for the record it was written
    /// for, or who that became.
    fn tables_hold(&mut self) {
        let rows: Vec<(i64, String, i64)> = {
            let mut stmt = (self.w.t.store.conn)
                .prepare(
                    "SELECT import_id, kind, record_id FROM import_items
                     UNION SELECT import_id, kind, record_id FROM import_keys",
                )
                .unwrap();
            stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
                .unwrap()
                .collect::<rusqlite::Result<_>>()
                .unwrap()
        };
        let mut lines = BTreeMap::new();
        for (import, kind, id) in rows {
            let uuid = if id < 0 {
                let sql = format!("SELECT count(*) FROM import_merged WHERE id = {}", -id);
                self.check(
                    self.w.t.store.conn.query_row(&sql, [], |r| r.get(0)) == Ok(1i64),
                    || format!("nobody is {id}"),
                );
                let sql = format!("SELECT uuid FROM import_merged WHERE id = {}", -id);
                let conn = &self.w.t.store.conn;
                conn.query_row(&sql, [], |r| r.get(0)).unwrap()
            } else {
                let r = ImportKind::parse(&kind).unwrap().record(id);
                self.uuid(r)
            };
            self.check(!uuid.is_empty(), || {
                format!("{kind} {id} of {import} is gone")
            });
            if kind == "contact" {
                let s = &self.w.t.store;
                let now = person_named(&s.conn, &uuid).unwrap().unwrap();
                let now = s.import_uuid(Record::Contact(now)).unwrap();
                self.check(now == self.now(&uuid), || format!("{uuid} is {now}"));
            }
            let at = (import, kind, id);
            if let Some(was) = self.lines.get(&at) {
                self.check(*was == uuid, || format!("{at:?} was {was}, and is {uuid}"));
            }
            lines.insert(at, uuid);
        }
        self.lines = lines;

        let undone = "SELECT count(*) FROM import_keys k JOIN imports i ON i.id = k.import_id
                      WHERE i.undone_at IS NOT NULL";
        let held = self.w.rows(undone);
        self.check(held == 0, || format!("{held} keys of undone imports"));
        let p = self.p;
        let mut names = BTreeMap::new();
        for k in self.w.s().import_keys(p).unwrap() {
            for name in [Some(k.key), k.base].into_iter().flatten() {
                let of = names.insert(name.clone(), (k.kind, k.id));
                self.check(of.is_none_or(|of| of == (k.kind, k.id)), || {
                    format!("{name} is {of:?} and {:?}", (k.kind, k.id))
                });
            }
        }
    }

    /// Half a year later only what something live holds is left.
    fn at_last(&mut self) {
        for _ in 0..8 {
            self.ahead += 32;
            self.w.daily(now_ms() + self.ahead * DAY);
        }
        self.log.push("half a year".into());
        let left = self.w.trash();
        let ok = |i: &TrashItem| i.named > 0 || matches!(i.leaves, Leaves::HoldsLive);
        self.check(left.iter().all(ok), || format!("left: {left:?}"));
    }
}

/// Each fails without one of the rules this test was written for.
const SEEDS: [u64; 7] = [10, 24, 25, 57, 73, 101, 1359];

/// `ACTA_ORDER_SEEDS=100,900` runs those instead, for a longer search.
#[test]
fn any_order_keeps_people_and_memories() {
    let range = std::env::var("ACTA_ORDER_SEEDS");
    let seeds: Vec<u64> = match &range {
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
        play.at_last();
        for (action, n) in &play.done {
            *done.entry(action).or_default() += n;
        }
    }
    if range.is_ok() {
        return;
    }
    // Every action took place.
    for action in [
        "import", "part", "undo", "restore", "delete", "purge", "days", "merge", "unmerge",
        "person", "memory", "retire", "live", "absorb", "replace", "settle", "edit",
    ] {
        assert!(done.get(action).is_some_and(|n| *n > 0), "{done:?}");
    }
}
