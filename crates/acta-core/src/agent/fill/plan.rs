//! From a parsed outline to what a write would do (ADR 0020, 2 and 3):
//! keys, people, duplicates and files resolved against the store, nothing
//! written. The dry run and the write compute the same plan, so comparing
//! their hashes says whether anything moved in between.

use std::collections::{BTreeSet, HashMap};
use std::path::PathBuf;

use sha2::{Digest, Sha256};

use super::file::Reader;
use super::parse::{DERIVED, Head, Line, Problem, word};
use crate::agent::kbq::GitCache;
use crate::agent::render::{self, Fence};
use crate::kb_quality::{self, Text as Draft, Verdict};
use crate::model::{
    ContactId, FolderId, ImportId, KbId, KbKind, KbPairKind, KbState, Level, Owner, PageReq, Place,
    ProjectId, Status, visible,
};
use crate::person::person_key;
use crate::store::{
    CreatePlan, Field, ImportFacts, ImportKey, ImportKind, ImportLink, ImportPlan, KbFilter,
    KbSettled, Parent, PlanAction, PlanItem, PlanValue, QuestionFilter, SOURCE_LABEL_MAX, Store,
    Target, field_hash,
};

/// Where a plan is made from.
pub struct Env<'a> {
    pub store: &'a Store,
    /// The bound project; `None` in a session bound to none.
    pub project: Option<ProjectId>,
    /// The attached folder `file:` keys belong to.
    pub folder: Option<FolderId>,
    /// The repository root, in stored form.
    pub root: String,
    /// The checkout whose `HEAD` gives the blobs of `file:` keys.
    pub checkout: PathBuf,
    pub reader: &'a Reader,
}

/// A problem of the dry run. A blocking one keeps the plan from being
/// written.
#[derive(Clone, Debug)]
pub struct Note {
    pub line: usize,
    pub text: String,
    pub blocking: bool,
}

/// A repository file read for a document, in which lines look like secrets
/// or whose line says `secrets checked`.
#[derive(Clone, Debug)]
pub struct Read {
    pub line: usize,
    /// The file, canonical, and as the outline names it.
    pub file: PathBuf,
    pub shown: String,
    pub hash: String,
    /// The lines that look like secrets. Never what they hold.
    pub secrets: Vec<usize>,
    pub checked: bool,
}

/// `line 4`, `lines 4, 9-12`: every one of them.
pub fn line_list(lines: &[usize]) -> String {
    let mut runs: Vec<(usize, usize)> = Vec::new();
    for &n in lines {
        match runs.last_mut() {
            Some((_, end)) if *end + 1 == n => *end = n,
            _ => runs.push((n, n)),
        }
    }
    let runs: Vec<String> = runs
        .iter()
        .map(|&(a, b)| match b - a {
            0 => a.to_string(),
            _ => format!("{a}-{b}"),
        })
        .collect();
    let s = if lines.len() == 1 { "" } else { "s" };
    format!("line{s} {}", runs.join(", "))
}

pub fn look_like(lines: &[usize]) -> &'static str {
    match lines.len() {
        1 => "looks like a secret",
        _ => "look like secrets",
    }
}

/// The plan and what the dry run says about it.
pub struct Planned {
    pub plan: ImportPlan,
    pub notes: Vec<Note>,
    /// Record lines, `= ...` lines aside, per kind.
    pub counts: Vec<(ImportKind, usize)>,
    pub existing_contacts: Vec<ContactId>,
    /// The newest import that wrote a record this outline names again.
    pub rerun_of: Option<ImportId>,
    pub unchanged: usize,
    pub updated: usize,
    pub kept: usize,
    /// Keys of the project this outline does not name.
    pub other_keys: usize,
    /// Lines whose record was deleted for good, left out with what is under
    /// them.
    pub purged: usize,
    /// The files whose lines look like secrets, or are said not to be.
    pub reads: Vec<Read>,
    /// What `secrets checked` lets through, for the answer to say.
    pub waived: Vec<Note>,
    /// The main checkout, when documents are read there and the session
    /// works in another worktree.
    pub read_from: Option<String>,
}

impl Planned {
    pub fn blocked(&self) -> bool {
        self.notes.iter().any(|n| n.blocking)
    }

    /// Whether a write would do anything.
    pub fn writes(&self) -> bool {
        self.plan
            .items
            .iter()
            .any(|i| !matches!(i.action, PlanAction::Unchanged { .. } | PlanAction::Skip))
    }

    /// Everything the write would do, every value and file body included.
    pub fn hash(&self) -> [u8; 32] {
        let mut h = Sha256::new();
        h.update(format!("{:?}", self.plan).as_bytes());
        h.finalize().into()
    }
}

/// An owner: of the store, or the new record of a line.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Node {
    Item(usize),
    Is(Owner),
}

struct Planner<'a> {
    env: &'a Env<'a>,
    lines: &'a [Line],
    /// Bound keys, by key.
    keys: HashMap<String, ImportKey>,
    /// The hashes of the keys whose records were deleted for good.
    gone: BTreeSet<String>,
    /// The lines left out for that, those under them aside.
    purged: Vec<bool>,
    reads: Vec<Read>,
    items: Vec<PlanItem>,
    notes: Vec<Note>,
    /// Outline contacts by person key.
    people: HashMap<String, usize>,
    /// The key each line has or stands for, for the keys under it.
    line_keys: Vec<String>,
    /// What the derived keys under each line are made from: its key, or the
    /// derived one that key replaced.
    bases: Vec<String>,
    rerun_of: Option<ImportId>,
}

type Fail = String;

fn sha(text: &str) -> String {
    let d = Sha256::digest(text.as_bytes());
    d.iter().take(16).map(|b| format!("{b:02x}")).collect()
}

fn normal(title: &str) -> String {
    render::one_line(title).to_lowercase()
}

/// The part's source label, from its keys: `notes.md`, `GitHub issues
/// (gh)`, `repository`.
fn source_label(lines: &[Line]) -> String {
    let mut out: Vec<String> = Vec::new();
    for l in lines {
        let label = match l.key.as_deref().filter(|_| matches!(l.head, Head::New(_))) {
            None if l.file.is_some() => "repository".to_owned(),
            None => continue,
            Some(k) => {
                let end = k.find([':', '#']).unwrap_or(k.len());
                match k[..end].trim() {
                    "" => continue,
                    "gh" => "GitHub issues (gh)".into(),
                    "todo" | "file" | "repo" | "readme" | "changelog" => "repository".into(),
                    p => p.to_owned(),
                }
            }
        };
        if !out.contains(&label) {
            out.push(label);
        }
    }
    if out.is_empty() {
        out.push("repository".into());
    }
    render::clip(&render::one_line(&out.join(", ")), SOURCE_LABEL_MAX)
}

/// Computes the plan of `lines`.
pub fn plan(env: &Env<'_>, lines: &[Line], batch: Option<ImportId>) -> Result<Planned, String> {
    let keys = match env.project {
        Some(p) => env.store.import_keys(p).map_err(err)?,
        None => Vec::new(),
    };
    let gone = match env.project {
        Some(p) => env.store.import_purged(p).map_err(err)?,
        None => BTreeSet::new(),
    };
    let total_keys = keys.len();
    let mut p = Planner {
        env,
        lines,
        keys: keys.into_iter().map(|k| (k.key.clone(), k)).collect(),
        gone,
        purged: vec![false; lines.len()],
        reads: Vec::new(),
        items: Vec::new(),
        notes: Vec::new(),
        people: HashMap::new(),
        line_keys: Vec::new(),
        bases: Vec::new(),
        rerun_of: None,
    };
    if let Some(b) = batch {
        let Some(project) = env.project else {
            return Err("batch joins an import of this project; this folder has none yet".into());
        };
        env.store.import_next_part(b, project).map_err(err)?;
    }
    p.derive_keys();
    // Contacts first: a line may name one written further down.
    for (i, l) in lines.iter().enumerate() {
        p.items.push(PlanItem {
            line: l.line,
            kind: l.kind,
            key: None,
            base: None,
            parent: Parent::Project,
            action: PlanAction::Skip,
            kept: 0,
        });
        if l.kind == ImportKind::Contact {
            p.one(i);
        }
    }
    for (i, l) in lines.iter().enumerate() {
        if l.kind != ImportKind::Contact {
            p.one(i);
        }
    }
    p.named_twice();
    p.knowledge()?;
    p.superseded_and_updated();
    p.title_matches()?;
    p.deleted_lines()?;
    p.file_blobs();

    let named: std::collections::HashSet<&str> = p
        .line_keys
        .iter()
        .chain(&p.bases)
        .map(String::as_str)
        .collect();
    let mut other_keys = 0;
    if total_keys > 0 {
        other_keys = p
            .keys
            .values()
            .filter(|k| !named.contains(k.key.as_str()) && Some(k.import) != batch)
            .count();
    }
    let mut counts: Vec<(ImportKind, usize)> = Vec::new();
    let mut existing_contacts = Vec::new();
    let (mut unchanged, mut updated, mut kept) = (0, 0, 0);
    for (item, l) in p.items.iter().zip(lines) {
        if !matches!(l.head, Head::New(_)) {
            continue;
        }
        match counts.iter_mut().find(|(k, _)| *k == item.kind) {
            Some((_, n)) => *n += 1,
            None => counts.push((item.kind, 1)),
        }
        kept += item.kept;
        match item.action {
            PlanAction::Update { .. } => updated += 1,
            PlanAction::Unchanged { id } | PlanAction::Adopt { id } => {
                if item.kind == ImportKind::Contact {
                    existing_contacts.push(ContactId(id));
                }
                unchanged += usize::from(matches!(item.action, PlanAction::Unchanged { .. }));
            }
            _ => {}
        }
    }
    counts.sort();
    let link = lines
        .first()
        .filter(|l| l.link && env.project.is_none())
        .map(|l| ImportLink {
            root: env.root.clone(),
            keep_memory: l.keep_memory,
        });
    p.notes.sort_by_key(|n| (!n.blocking, n.line));
    Ok(Planned {
        plan: ImportPlan {
            batch,
            target: env.project.map_or(Target::New, Target::Project),
            link,
            folder: env.folder,
            source: source_label(lines),
            items: p.items,
        },
        notes: p.notes,
        counts,
        existing_contacts,
        rerun_of: p.rerun_of.filter(|r| Some(*r) != batch),
        unchanged,
        updated,
        kept,
        other_keys,
        purged: p.purged.iter().filter(|x| **x).count(),
        reads: p.reads,
        waived: Vec::new(),
        read_from: None,
    })
}

fn err(e: crate::Error) -> String {
    e.to_string()
}

impl Planner<'_> {
    fn note(&mut self, line: usize, blocking: bool, text: String) {
        self.notes.push(Note {
            line,
            text,
            blocking,
        });
    }

    /// `[key]`, else one derived from the kind, the parent's key and the
    /// normalised title, so the same outline finds its records again.
    fn derive_keys(&mut self) {
        for l in self.lines {
            let parent = l.parent.map_or("", |p| self.bases[p].as_str());
            // The key a named record holds, or the one it is known by.
            let held = match l.head {
                Head::Id(id) => Some(match self.own_key(l.kind, id) {
                    Some(k) => (k.key.clone(), k.base.clone()),
                    // Not by its id, which is another's once it is purged.
                    None => {
                        let uuid = self.env.store.import_uuid(l.kind.record(id));
                        let uuid = uuid.unwrap_or_default();
                        (format!("{DERIVED}{} {uuid}", word(l.kind)), None)
                    }
                }),
                _ => None,
            };
            let mut key = match (&l.head, &l.key) {
                (_, Some(k)) => k.clone(),
                // Its own key, so what is under it derives the same ones.
                (Head::Id(_), None) => held.as_ref().map(|h| h.0.clone()).unwrap_or_default(),
                (Head::Key, None) => String::new(),
                (Head::New(t), None) => {
                    let title = match l.entry {
                        Some((k, d)) => format!("{} {d} {}", k.as_str(), normal(t)),
                        None if l.kind == ImportKind::Contact => person_key(t),
                        None => normal(t),
                    };
                    let level = l.level.map_or("", Level::as_str);
                    let of = format!("{}\n{parent}\n{level}\n{title}", word(l.kind));
                    format!("{DERIVED}{}", sha(&of))
                }
            };
            if key.starts_with(DERIVED)
                && matches!(l.head, Head::New(_))
                && let Some(n) = self.line_keys.iter().position(|k| *k == key)
            {
                let other = self.lines[n].line;
                self.note(
                    l.line,
                    true,
                    format!("the same title as line {other}; add a [key] or merge them"),
                );
            }
            // A line without the key its record was given since.
            if let Some(k) = self
                .keys
                .values()
                .find(|k| k.base.as_deref() == Some(key.as_str()))
            {
                key = k.key.clone();
            }
            self.bases.push(match held {
                Some((key, base)) => base.unwrap_or(key),
                None => match self.keys.get(&key).and_then(|k| k.base.clone()) {
                    Some(base) => base,
                    None => key.clone(),
                },
            });
            self.line_keys.push(key);
        }
    }

    fn one(&mut self, i: usize) {
        let l = &self.lines[i];
        // Under a line that is left alone, everything is.
        if let Some(p) = l.parent
            && matches!(self.items[p].action, PlanAction::Skip)
        {
            return;
        }
        match self.resolve(i) {
            Ok(item) => self.items[i] = item,
            Err(text) => self.note(l.line, true, text),
        }
        if l.kind == ImportKind::Contact && matches!(l.head, Head::New(_)) {
            let key = person_key(l.title());
            if let Some(other) = self.people.insert(key, i) {
                let other = self.lines[other].line;
                self.note(l.line, true, format!("the same person as line {other}"));
            }
        }
    }

    fn resolve(&mut self, i: usize) -> Result<PlanItem, Fail> {
        let l = &self.lines[i];
        let mut item = PlanItem {
            line: l.line,
            kind: l.kind,
            key: None,
            base: None,
            parent: self.parent(i)?,
            action: PlanAction::Skip,
            kept: 0,
        };
        match l.head {
            Head::Id(id) => self.adopt(i, id, &mut item)?,
            Head::Key if self.deleted_for_good(i) => self.purged[i] = true,
            Head::Key => {
                let key = l.key.as_deref().unwrap_or_default();
                let k = self
                    .keys
                    .get(key)
                    .filter(|k| k.kind == l.kind)
                    .cloned()
                    .ok_or_else(|| {
                        format!("no {} with this key was imported here", word(l.kind))
                    })?;
                if self.facts(k.kind, k.id)?.is_none() {
                    self.trashed(i, k.id);
                } else {
                    item.action = PlanAction::Unchanged { id: k.id };
                }
            }
            Head::New(_) => self.record(i, &mut item)?,
        }
        Ok(item)
    }

    /// The key a record holds. A merged contact may stand for several: the
    /// source's own first.
    fn key_of(&self, kind: ImportKind, id: i64) -> Option<&ImportKey> {
        self.keys
            .values()
            .filter(|k| k.kind == kind && k.id == id)
            .min_by_key(|k| (k.derived, &k.key))
    }

    /// The key bound to the record itself, not to a contact merged into it: a
    /// merge can be taken back, and each then has its own.
    fn own_key(&self, kind: ImportKind, id: i64) -> Option<&ImportKey> {
        let mut keys = self.keys.values();
        keys.find(|k| k.kind == kind && k.bound == id)
    }

    /// Two lines that both bind or rewrite one record would undo each
    /// other's key; only `= X-n` and `= [key]` may name one again.
    fn named_twice(&mut self) {
        let mut seen: HashMap<(ImportKind, i64), usize> = HashMap::new();
        for i in 0..self.items.len() {
            let x = &self.items[i];
            let id = match x.action {
                PlanAction::Update { id, .. }
                | PlanAction::Adopt { id }
                | PlanAction::Unchanged { id } => id,
                _ => continue,
            };
            if x.key.is_none() {
                continue;
            }
            let (kind, line) = (x.kind, x.line);
            let Some(first) = seen.insert((kind, id), i) else {
                continue;
            };
            // Contacts merged in Acta: two keys of one person, both bound.
            let adopts = |n: usize| matches!(self.items[n].action, PlanAction::Adopt { .. });
            if kind == ImportKind::Contact && !adopts(first) && !adopts(i) {
                continue;
            }
            let other = self.items[first].line;
            self.note(
                line,
                true,
                format!(
                    "{} is line {other}'s already; keep one of the two",
                    kind.record(id)
                ),
            );
        }
    }

    /// A memory one line rewrites and another supersedes would end both.
    fn superseded_and_updated(&mut self) {
        let mut by: HashMap<i64, usize> = HashMap::new();
        for x in &self.items {
            if let PlanAction::Create(c) | PlanAction::Update { write: c, .. } = &x.action {
                by.extend(c.supersedes.iter().map(|k| (k.0, x.line)));
            }
        }
        for i in 0..self.items.len() {
            let x = &self.items[i];
            let knowledge = matches!(x.kind, ImportKind::Memory | ImportKind::Document);
            let PlanAction::Update { id, .. } = x.action else {
                continue;
            };
            if let Some(other) = by.get(&id).filter(|_| knowledge) {
                let text = format!(
                    "{} is superseded by line {other}; drop one of the two",
                    KbId(id)
                );
                self.note(x.line, true, text);
            }
        }
    }

    fn facts(&self, kind: ImportKind, id: i64) -> Result<Option<ImportFacts>, Fail> {
        self.env.store.import_facts(kind, id).map_err(err)
    }

    /// Whether the record of this line's key was deleted from the trash for
    /// good; a key bound since is that record's.
    fn deleted_for_good(&self, i: usize) -> bool {
        let key = &self.line_keys[i];
        !self.keys.contains_key(key) && self.gone.contains(&field_hash(key))
    }

    /// ` with the 2 under it`, or nothing.
    fn with_under(&self, i: usize) -> String {
        let mut under = 0;
        let mut inside = vec![i];
        for (n, x) in self.lines.iter().enumerate().skip(i + 1) {
            if x.parent.is_some_and(|p| inside.contains(&p)) {
                inside.push(n);
                under += 1;
            }
        }
        match under {
            0 => String::new(),
            n => format!(" with the {n} under it"),
        }
    }

    /// A keyed record someone deleted stays deleted.
    fn trashed(&mut self, i: usize, id: i64) {
        let l = &self.lines[i];
        let with = self.with_under(i);
        self.note(
            l.line,
            false,
            format!("{} is in Acta's trash; left there{with}", l.kind.record(id)),
        );
    }

    /// `kind = X-n [key]`.
    fn adopt(&mut self, i: usize, id: i64, item: &mut PlanItem) -> Result<(), Fail> {
        let l = &self.lines[i];
        let record = l.kind.record(id);
        let Some(project) = self.env.project else {
            return Err("a new project has nothing to adopt".into());
        };
        let none = || format!("no {} {record} in this project", word(l.kind));
        let facts = self.facts(l.kind, id)?.ok_or_else(none)?;
        let here = match l.kind {
            ImportKind::Contact => {
                let level = self.env.store.contact(ContactId(id)).map_err(err)?.level;
                visible(
                    level,
                    Place {
                        project,
                        epic: None,
                    },
                )
            }
            ImportKind::Memory | ImportKind::Document => {
                let kind = self.env.store.kb_entry(KbId(id)).map_err(err)?.kind;
                facts.project == project
                    && (kind == KbKind::Memory) == (l.kind == ImportKind::Memory)
            }
            _ => facts.project == project,
        };
        if !here {
            return Err(none());
        }
        let has = self.own_key(l.kind, id);
        let base = self.bases[i].clone();
        item.action = match (&l.key, has) {
            (None, _) => PlanAction::Unchanged { id },
            (Some(key), _)
                if (self.keys.get(key)).is_some_and(|k| k.kind == l.kind && k.id == id) =>
            {
                PlanAction::Unchanged { id }
            }
            (Some(_), Some(k)) if !k.derived => {
                return Err(format!("{record} already has another key"));
            }
            // It has none, or one derived from its title, which this one
            // replaces.
            (Some(key), _) => {
                if let Some(k) = self.keys.get(key) {
                    return Err(format!("this key is {}'s", k.kind.record(k.id)));
                }
                item.key = Some((key.clone(), false));
                item.base = Some(base);
                PlanAction::Adopt { id }
            }
        };
        Ok(())
    }

    /// What a line stands for: a record of the store, or a new one.
    fn node(&self, i: usize) -> Node {
        let kind = self.lines[i].kind;
        match self.items[i].action {
            PlanAction::Update { id, .. }
            | PlanAction::Adopt { id }
            | PlanAction::Unchanged { id } => Node::Is(match kind {
                ImportKind::Epic => Owner::Epic(crate::model::EpicId(id)),
                ImportKind::Topic => Owner::Topic(crate::model::TopicId(id)),
                _ => Owner::Project(ProjectId(id)),
            }),
            _ => Node::Item(i),
        }
    }

    /// The epic a topic line's topic is in.
    fn epic_of(&self, i: usize) -> Result<Option<Node>, Fail> {
        if let Node::Is(owner @ Owner::Topic(t)) = self.node(i) {
            debug_assert_eq!(owner, Owner::Topic(t));
            let epic = self.env.store.topic(t).map_err(err)?.epic;
            return Ok(epic.map(|e| Node::Is(Owner::Epic(e))));
        }
        Ok(match self.items[i].parent {
            Parent::Project => None,
            Parent::Existing(o) => Some(Node::Is(o)),
            Parent::Item(n) => Some(Node::Item(n)),
        })
    }

    /// Where the record of line `i` goes: under the line above it, or for
    /// knowledge at the level it names.
    fn parent(&self, i: usize) -> Result<Parent, Fail> {
        let l = &self.lines[i];
        let above = l.parent.map(|p| (self.lines[p].kind, p));
        let node = match (l.level, above) {
            (None, None) | (Some(Level::Project), _) => None,
            (None, Some((_, p))) => Some(self.node(p)),
            (Some(Level::Topic), Some((ImportKind::Topic, p)))
            | (Some(Level::Epic), Some((ImportKind::Epic, p))) => Some(self.node(p)),
            (Some(Level::Epic), Some((ImportKind::Topic, p))) => {
                Some(self.epic_of(p)?.ok_or("the topic above it has no epic")?)
            }
            (Some(level), _) => {
                return Err(format!("indent it under its {}", level.as_str()));
            }
        };
        Ok(match node {
            None => Parent::Project,
            Some(Node::Item(n)) => Parent::Item(n),
            Some(Node::Is(o)) => Parent::Existing(o),
        })
    }

    /// `kind "title" ...`: a new record, or one its key finds again.
    fn record(&mut self, i: usize, item: &mut PlanItem) -> Result<(), Fail> {
        let l = &self.lines[i];
        let key = self.line_keys[i].clone();
        if self.deleted_for_good(i) {
            self.purged[i] = true;
            return Ok(());
        }
        let known = self.keys.get(&key).cloned();
        let derived = known.as_ref().map_or(l.key.is_none(), |k| k.derived);
        item.key = Some((key.clone(), derived));
        if let Some(k) = &known
            && k.kind != l.kind
        {
            return Err(format!("this key is {}'s", k.kind.record(k.id)));
        }
        if l.kind == ImportKind::Project {
            match (self.env.project, &known) {
                (None, _) if !l.link => {
                    return Err("a new project needs \"· link\"".into());
                }
                (Some(p), Some(k)) if k.id == p.0 => {}
                (Some(_), _) => {
                    return Err("this folder already has its project; drop this line".into());
                }
                _ => {}
            }
        }
        if let Some(k) = known {
            let Some(facts) = self.facts(k.kind, k.id)? else {
                self.trashed(i, k.id);
                item.key = None;
                return Ok(());
            };
            self.rerun_of = self.rerun_of.max(Some(k.import));
            if l.kind == ImportKind::Contact {
                // Its details are the person's after creation.
                item.action = PlanAction::Unchanged { id: k.id };
                return Ok(());
            }
            let stands = match item.parent {
                Parent::Project => Some(Owner::Project(facts.project)),
                Parent::Existing(o) => Some(o),
                Parent::Item(_) => None,
            };
            if stands != Some(facts.parent) && l.kind != ImportKind::Project {
                self.note(
                    l.line,
                    false,
                    format!(
                        "{} is under {} in Acta; not moved",
                        k.kind.record(k.id),
                        facts.parent
                    ),
                );
            }
            let write = self.values(i, item.parent)?;
            self.compare(&k, &facts, write, item);
            return Ok(());
        }
        if l.kind == ImportKind::Contact
            && let Some(id) = self.contact_named(l.title())?
        {
            item.action = match self.key_of(l.kind, id.0) {
                // One record, one key: it keeps the one it has.
                Some(k) => {
                    self.line_keys[i] = k.key.clone();
                    item.key = None;
                    PlanAction::Unchanged { id: id.0 }
                }
                None => PlanAction::Adopt { id: id.0 },
            };
            return Ok(());
        }
        let mut write = self.values(i, item.parent)?;
        if l.kind == ImportKind::Topic && l.status.is_none() {
            let planned = PlanValue::Text(Status::Planned.as_str().into());
            write.fields.push((Field::Status, planned));
        }
        item.action = PlanAction::Create(write);
        Ok(())
    }

    /// The one contact of the project with this name, if any.
    fn contact_named(&self, name: &str) -> Result<Option<ContactId>, Fail> {
        let Some(project) = self.env.project else {
            return Ok(None);
        };
        let place = Place {
            project,
            epic: None,
        };
        let found = self.contacts(name, place)?;
        match found.as_slice() {
            [] => Ok(None),
            [one] => Ok(Some(*one)),
            many => Err(format!(
                "{} contacts have this name ({}); write contact = C-n",
                many.len(),
                ids(many)
            )),
        }
    }

    fn contacts(&self, name: &str, place: Place) -> Result<Vec<ContactId>, Fail> {
        let key = person_key(name);
        Ok(self
            .env
            .store
            .contacts_visible(place)
            .map_err(err)?
            .iter()
            .filter(|c| person_key(&c.contact.name) == key)
            .map(|c| c.contact.id)
            .collect())
    }

    /// `report` or `asked`: a contact line of the outline, else exactly one
    /// visible contact. Never a new one, and in a session bound to no
    /// project nothing about the contacts that exist.
    fn person(&self, name: &str, parent: Parent) -> Result<PlanValue, Fail> {
        let shown = render::defuse(&render::clip(&render::one_line(name), 40));
        if let Some(&n) = self.people.get(&person_key(name)) {
            match self.items[n].action {
                PlanAction::Create(_) => return Ok(PlanValue::Contact(n)),
                PlanAction::Adopt { id } | PlanAction::Unchanged { id } => {
                    return self.named(ContactId(id));
                }
                _ => {}
            }
        }
        let Some(project) = self.env.project else {
            return Err(format!("no contact line for \"{shown}\" in this outline"));
        };
        let place = Place {
            project,
            epic: match parent {
                Parent::Existing(Owner::Epic(e)) => Some(e),
                _ => None,
            },
        };
        if let Some(id) = ContactId::parse(name).filter(|_| name.contains('-')) {
            let seen = self
                .env
                .store
                .contact(id)
                .is_ok_and(|c| visible(c.level, place));
            return if seen {
                self.named(id)
            } else {
                Err(format!("no contact {id} here"))
            };
        }
        let found = self.contacts(name, place)?;
        match found.as_slice() {
            [one] => self.named(*one),
            [] => Err(format!(
                "no contact \"{shown}\" here; add a contact line for them"
            )),
            many => Err(format!(
                "{} contacts are \"{shown}\": {}; write the id",
                many.len(),
                ids(many)
            )),
        }
    }

    /// A contact as a value names them.
    fn named(&self, c: ContactId) -> Result<PlanValue, Fail> {
        let uuid = self.env.store.import_uuid(crate::model::Record::Contact(c));
        uuid.map(PlanValue::Text).map_err(err)
    }

    /// The outline's line for this person, when it is left alone and nobody
    /// here has the name.
    fn left_out(&self, name: &str) -> Option<usize> {
        let n = *self.people.get(&person_key(name))?;
        let line = self.lines[n].line;
        let place = Place {
            project: self.env.project?,
            epic: None,
        };
        (matches!(self.items[n].action, PlanAction::Skip)
            && !self.notes.iter().any(|x| x.blocking && x.line == line)
            && self.contacts(name, place).is_ok_and(|c| c.is_empty()))
        .then_some(line)
    }

    /// The values a line gives, and nothing it leaves out.
    fn values(&mut self, i: usize, parent: Parent) -> Result<CreatePlan, Fail> {
        let l = &self.lines[i];
        let mut out = CreatePlan::default();
        let mut put = |field, v: Option<String>| {
            if let Some(v) = v {
                out.fields.push((field, PlanValue::Text(v)));
            }
        };
        let title = l.title().to_owned();
        match l.kind {
            ImportKind::Question => put(Field::Text, Some(title)),
            ImportKind::Note => put(
                Field::Text,
                Some(match &l.body {
                    Some(b) => format!("{title}\n{b}"),
                    None => title,
                }),
            ),
            ImportKind::Entry => {
                let (kind, _) = l.entry.expect("parsed");
                put(Field::Type, Some(kind.as_str().into()));
                put(Field::Text, Some(title));
            }
            ImportKind::Memory | ImportKind::Document => {
                put(Field::Title, Some(title));
                put(Field::Summary, l.summary.clone());
                let body = match &l.file {
                    None => l.body.clone(),
                    Some(path) => Some(self.document(l.line, path, l.secrets_checked)?),
                };
                put(Field::Body, body);
            }
            _ => {
                put(Field::Title, Some(title));
                put(Field::Description, l.body.clone());
                put(Field::State, l.state.clone());
                put(Field::Status, l.status.map(|s| s.as_str().into()));
                put(Field::Job, l.job.clone());
                put(Field::Company, l.company.clone());
            }
        }
        put(Field::Due, l.due.map(|d| d.to_string()));
        if let Some((_, d)) = l.entry {
            // Tomorrow is today somewhere.
            if d > crate::date::Zone::system().today().add_days(1) {
                return Err("an entry cannot be dated in the future".into());
            }
            out.date = Some(d);
        }
        if let Some(name) = &l.person {
            let field = match l.kind {
                ImportKind::Question => Field::Asked,
                _ => Field::Report,
            };
            // A question under a topic sees what the topic sees.
            let place = match (l.kind, l.parent) {
                (ImportKind::Question, Some(p)) if self.lines[p].kind == ImportKind::Topic => {
                    match self.epic_of(p)? {
                        Some(Node::Is(o)) => Parent::Existing(o),
                        _ => Parent::Project,
                    }
                }
                _ => parent,
            };
            match self.person(name, place) {
                Ok(v) => out.fields.push((field, v)),
                // Their own line is left out, as they were deleted: so is
                // their name.
                Err(e) => match self.left_out(name) {
                    Some(line) => {
                        let what = field.as_str();
                        let text =
                            format!("{what} not written: the contact of line {line} is left out");
                        self.note(l.line, false, text);
                    }
                    None => return Err(e),
                },
            }
        }
        Ok(out)
    }

    /// The body of a document read from the repository.
    fn document(&mut self, line: usize, path: &str, checked: bool) -> Result<String, Fail> {
        let shown = render::defuse(&render::clip(&render::one_line(path), 60));
        let body = self
            .env
            .reader
            .read(path)
            .map_err(|e| format!("{shown}: {e}"))?;
        if checked || !body.secrets.is_empty() {
            self.reads.push(Read {
                line,
                file: body.path,
                shown: shown.clone(),
                hash: field_hash(&body.text),
                secrets: body.secrets.clone(),
                checked,
            });
        }
        if !body.secrets.is_empty() && !checked {
            let lines = render::clip(&line_list(&body.secrets), 60);
            let looks = look_like(&body.secrets);
            return Err(format!("{shown} {lines} {looks}"));
        }
        Ok(body.text)
    }

    /// Re-run: a value is rewritten only while the store still holds what
    /// the last import wrote.
    fn compare(
        &mut self,
        k: &ImportKey,
        facts: &ImportFacts,
        write: CreatePlan,
        item: &mut PlanItem,
    ) {
        let mut before = Vec::new();
        let mut fields = Vec::new();
        for (field, value) in write.fields {
            let now = facts.get(field).unwrap_or_default();
            if matches!(&value, PlanValue::Text(t) if t == now) {
                continue;
            }
            let ours = k.fields.get(field.as_str()) == Some(&field_hash(now));
            if facts.locked || !ours {
                item.kept += 1;
                continue;
            }
            before.push((field, now.to_owned()));
            fields.push((field, value));
        }
        item.action = if fields.is_empty() {
            PlanAction::Unchanged { id: k.id }
        } else {
            PlanAction::Update {
                id: k.id,
                write: CreatePlan { fields, ..write },
                before,
            }
        };
    }

    /// The memory quality checks of `kb_write` (ADR 0015) on every
    /// knowledge line that writes text: against the store, then against
    /// the lines above it.
    fn knowledge(&mut self) -> Result<(), Fail> {
        // Text of the lines checked so far, with where each will stand.
        let mut seen: Vec<(usize, Vec<Node>, KbKind, String, kb_quality::Profile)> = Vec::new();
        for i in 0..self.lines.len() {
            let l = &self.lines[i];
            let kind = match l.kind {
                ImportKind::Memory => KbKind::Memory,
                ImportKind::Document => KbKind::Document,
                _ => continue,
            };
            let (id, fields) = match &self.items[i].action {
                PlanAction::Create(c) => (None, c.fields.clone()),
                PlanAction::Update { id, write, .. } => (Some(*id), write.fields.clone()),
                PlanAction::Unchanged { id } if !l.supersedes.is_empty() => (Some(*id), Vec::new()),
                _ => continue,
            };
            let old = match id {
                Some(id) => self.facts(l.kind, id)?,
                None => None,
            };
            let get = |f: Field| -> String {
                fields
                    .iter()
                    .find(|(x, _)| *x == f)
                    .and_then(|(_, v)| match v {
                        PlanValue::Text(t) => Some(t.clone()),
                        PlanValue::Contact(_) => None,
                    })
                    .or_else(|| old.as_ref()?.get(f).map(str::to_owned))
                    .unwrap_or_default()
            };
            let (title, summary, body) = (get(Field::Title), get(Field::Summary), get(Field::Body));
            let olds = match self.superseded(i, id) {
                Ok(o) => o,
                Err(e) => {
                    self.note(l.line, true, e);
                    continue;
                }
            };
            if let (Some(id), Some(first)) = (id, olds.first())
                && old.as_ref().is_some_and(|f| f.locked)
            {
                let me = KbId(id);
                let state = self.env.store.kb_entry(me).map_err(err)?;
                let how = match state.superseded_by {
                    Some(by) => format!("was superseded by {by}"),
                    None => format!("is {}", state.state.as_str()),
                };
                let text = format!(
                    "{me} {how} in Acta, so it cannot supersede {first}; drop \"· supersedes\""
                );
                self.note(l.line, true, text);
                continue;
            }
            if id.is_some() && fields.is_empty() && olds.is_empty() {
                continue;
            }
            let draft = Draft {
                title: &title,
                summary: &summary,
                body: &body,
            };
            let me = id.map(KbId);
            let path = self.path(i, old.as_ref().map(|f| f.parent))?;
            let mut keep: Vec<(KbSettled, KbPairKind)> = Vec::new();
            // What stands in the way, best first: a phrase and the pair.
            let mut found: Vec<(String, KbSettled, KbPairKind)> = Vec::new();
            let mut same: Option<String> = None;

            if let Some(project) = self.env.project {
                if kind == KbKind::Document {
                    same = self
                        .env
                        .store
                        .document_with_body(project, &body, me)
                        .map_err(err)?
                        .filter(|k| !olds.contains(k))
                        .map(|k| k.to_string());
                } else {
                    let fence = Fence::new();
                    // The nearest owner that exists. When it is not the
                    // memory's own, what hangs under it is out of scope.
                    let (owner, own) = match path.last() {
                        Some(Node::Is(o)) => (*o, true),
                        _ => (
                            path.iter()
                                .rev()
                                .find_map(|n| match n {
                                    Node::Is(o) => Some(*o),
                                    Node::Item(_) => None,
                                })
                                .unwrap_or(Owner::Project(project)),
                            false,
                        ),
                    };
                    for f in self.env.store.kb_check(owner, &draft, me).map_err(err)? {
                        let c = &f.candidate;
                        let above = path.contains(&Node::Is(c.owner));
                        // Rewritten by this outline: its new text counts.
                        let rewritten = self.items.iter().any(|x| {
                            matches!(&x.action, PlanAction::Update { id, .. } if *id == c.id.0)
                                && x.kind == ImportKind::Memory
                        });
                        if olds.contains(&c.id) || rewritten || !(own || above) {
                            continue;
                        }
                        let (what, pair) = match f.comparison.verdict {
                            Verdict::Same => {
                                same = Some(c.id.to_string());
                                break;
                            }
                            Verdict::Conflict => ("conflict with", KbPairKind::Conflict),
                            Verdict::Duplicate => ("duplicate of", KbPairKind::Duplicate),
                            _ => continue,
                        };
                        let title = render::defuse(&render::clip(&render::one_line(&c.title), 40));
                        found.push((
                            format!("{what} {} {}{title}{}", c.id, fence.open(), fence.close()),
                            KbSettled::Existing(c.id),
                            pair,
                        ));
                    }
                }
            }
            let profile = kb_quality::profile(&draft);
            for (n, other, k, text, theirs) in &seen {
                if *k != kind || !(path.starts_with(other) || other.starts_with(&path)) {
                    continue;
                }
                let line = self.lines[*n].line;
                if kind == KbKind::Document {
                    if *text == body {
                        same = same.or(Some(format!("line {line}")));
                    }
                    continue;
                }
                match kb_quality::compare(&profile, theirs).verdict {
                    Verdict::Same => same = same.or(Some(format!("line {line}"))),
                    v @ (Verdict::Conflict | Verdict::Duplicate) => {
                        let (what, pair) = if v == Verdict::Conflict {
                            ("conflict with", KbPairKind::Conflict)
                        } else {
                            ("duplicate of", KbPairKind::Duplicate)
                        };
                        found.push((format!("{what} line {line}"), KbSettled::Item(*n), pair));
                    }
                    _ => {}
                }
            }
            seen.push((i, path, kind, body.clone(), profile));
            if let Some(what) = same {
                self.note(l.line, true, format!("the same text as {what}; drop it"));
                continue;
            }
            if l.keep {
                keep.extend(found.iter().map(|(_, k, p)| (*k, *p)));
            } else if let Some((_, first, _)) = found.first() {
                let list: Vec<&str> = found.iter().take(2).map(|(t, _, _)| t.as_str()).collect();
                let or = match first {
                    KbSettled::Existing(k) => format!(" or \"· supersedes {k}\""),
                    KbSettled::Item(_) => String::new(),
                };
                self.note(
                    l.line,
                    true,
                    format!("possible {}; add \"· keep\"{or}", list.join(" and ")),
                );
                continue;
            }
            let item = &mut self.items[i];
            if let PlanAction::Unchanged { id } = item.action {
                item.action = PlanAction::Update {
                    id,
                    write: CreatePlan::default(),
                    before: Vec::new(),
                };
            }
            if let PlanAction::Create(c) | PlanAction::Update { write: c, .. } = &mut item.action {
                c.keep = keep;
                c.supersedes = olds;
            }
        }
        Ok(())
    }

    /// The live entries a line supersedes; those it superseded before are
    /// settled.
    fn superseded(&self, i: usize, me: Option<i64>) -> Result<Vec<KbId>, Fail> {
        let l = &self.lines[i];
        let mut out = Vec::new();
        for id in &l.supersedes {
            let id = KbId(*id);
            let e = self
                .env
                .store
                .kb_entry(id)
                .ok()
                .filter(|e| Some(e.project) == self.env.project)
                .ok_or_else(|| format!("no {id} in this project to supersede"))?;
            if e.state != KbState::Live {
                if e.superseded_by.is_some_and(|by| Some(by.0) == me) {
                    continue;
                }
                return Err(format!("{id} is already {}", e.state.as_str()));
            }
            if Some(id.0) == me {
                return Err(format!("{id} is this line's own entry"));
            }
            let twice = self.items.iter().any(|x| {
                matches!(&x.action, PlanAction::Create(c) | PlanAction::Update { write: c, .. }
                    if c.supersedes.contains(&id))
            });
            if twice {
                return Err(format!("{id} is superseded by another line already"));
            }
            out.push(id);
        }
        Ok(out)
    }

    /// The owners of an item from the project down to its own.
    fn path(&self, i: usize, stands: Option<Owner>) -> Result<Vec<Node>, Fail> {
        let mut out = vec![match self.env.project {
            Some(p) => Node::Is(Owner::Project(p)),
            None => Node::Item(0),
        }];
        let own = match (stands, self.items[i].parent) {
            (Some(o), _) => Node::Is(o),
            (None, Parent::Project) => return Ok(out),
            (None, Parent::Existing(o)) => Node::Is(o),
            (None, Parent::Item(n)) => Node::Item(n),
        };
        let epic = match own {
            Node::Is(Owner::Project(_)) => return Ok(out),
            Node::Is(Owner::Topic(t)) => self
                .env
                .store
                .topic(t)
                .map_err(err)?
                .epic
                .map(|e| Node::Is(Owner::Epic(e))),
            Node::Item(n) if self.lines[n].kind == ImportKind::Topic => self.epic_of(n)?,
            _ => None,
        };
        out.extend(epic);
        out.push(own);
        Ok(out)
    }

    /// A new record titled as one that exists: the agent may mean that one.
    fn title_matches(&mut self) -> Result<(), Fail> {
        let Some(project) = self.env.project else {
            return Ok(());
        };
        let news: Vec<(usize, ImportKind, String)> = self
            .items
            .iter()
            .enumerate()
            .filter(|(_, x)| matches!(x.action, PlanAction::Create(_)))
            .filter(|(_, x)| {
                matches!(
                    x.kind,
                    ImportKind::Epic | ImportKind::Topic | ImportKind::Question
                )
            })
            .map(|(i, x)| (i, x.kind, normal(self.lines[i].title())))
            .collect();
        if news.is_empty() {
            return Ok(());
        }
        let there = self.titles(project)?;
        for (i, kind, title) in news {
            let Some(&id) = there.get(&(kind, title)) else {
                continue;
            };
            let l = &self.lines[i];
            let (record, w) = (kind.record(id), word(kind));
            let held = self.key_of(kind, id).map(|k| k.derived);
            let text = if held == Some(false) || (held.is_some() && l.key.is_none()) {
                format!("title matches {record}, imported under another key; kept as a new {w}")
            } else {
                let key = l
                    .key
                    .as_deref()
                    .map_or("key".to_owned(), |k| render::defuse(&render::clip(k, 24)));
                let (had, to) = match held {
                    Some(_) => ("imported without a key", "give it this key"),
                    None => ("which has no key", "adopt it"),
                };
                format!(
                    "title matches {record}, {had}; add \"{w} = {record} [{key}]\" to {to}, or keep as is for a new {w}"
                )
            };
            self.note(l.line, false, text);
        }
        Ok(())
    }

    /// Each line whose record was deleted for good, and the record that has
    /// its title now: the agent may mean that one.
    fn deleted_lines(&mut self) -> Result<(), Fail> {
        let Some(project) = self.env.project.filter(|_| self.purged.contains(&true)) else {
            return Ok(());
        };
        let there = self.titles(project)?;
        for i in 0..self.lines.len() {
            if !self.purged[i] {
                continue;
            }
            let l = &self.lines[i];
            let w = word(l.kind);
            let mut text = format!(
                "this {w} was deleted for good; left out{}",
                self.with_under(i)
            );
            let id = match l.kind {
                _ if l.title().is_empty() => None,
                ImportKind::Contact => {
                    let place = Place {
                        project,
                        epic: None,
                    };
                    self.contacts(l.title(), place)?.first().map(|c| c.0)
                }
                ImportKind::Memory => self.kb_titled(project, KbKind::Memory, l.title())?,
                ImportKind::Document => self.kb_titled(project, KbKind::Document, l.title())?,
                k => there.get(&(k, normal(l.title()))).copied(),
            };
            if let Some(id) = id {
                let record = l.kind.record(id);
                let same = match l.kind {
                    ImportKind::Contact => "name",
                    ImportKind::Question => "text",
                    _ => "title",
                };
                text.push_str(&format!(
                    ". {record} has the same {same}: write \"{w} = {record}\" to use it"
                ));
            }
            self.note(l.line, false, text);
        }
        Ok(())
    }

    /// The first live entry of the project with this title.
    fn kb_titled(
        &self,
        project: ProjectId,
        kind: KbKind,
        title: &str,
    ) -> Result<Option<i64>, Fail> {
        let title = normal(title);
        let filter = KbFilter {
            kind: Some(kind),
            ..KbFilter::default()
        };
        let mut page = PageReq::first(PageReq::MAX_LIMIT);
        loop {
            let found = self
                .env
                .store
                .kb_rollup(Owner::Project(project), &filter, page)
                .map_err(err)?;
            if let Some(k) = found.items.iter().find(|k| normal(&k.title) == title) {
                return Ok(Some(k.id.0));
            }
            page.offset += found.items.len() as i64;
            if found.items.is_empty() || page.offset >= found.total {
                return Ok(None);
            }
        }
    }

    /// The epics, topics and questions of the project by title.
    fn titles(&self, project: ProjectId) -> Result<HashMap<(ImportKind, String), i64>, Fail> {
        let tree = self.env.store.tree(project).map_err(err)?;
        let mut there: HashMap<(ImportKind, String), i64> = HashMap::new();
        for (e, topics) in &tree.epics {
            there
                .entry((ImportKind::Epic, normal(&e.title)))
                .or_insert(e.id.0);
            for t in topics {
                there
                    .entry((ImportKind::Topic, normal(&t.title)))
                    .or_insert(t.id.0);
            }
        }
        for t in &tree.loose_topics {
            there
                .entry((ImportKind::Topic, normal(&t.title)))
                .or_insert(t.id.0);
        }
        let all = QuestionFilter::default();
        for q in self.env.store.find_questions(project, &all).map_err(err)? {
            there
                .entry((ImportKind::Question, normal(&q.text)))
                .or_insert(q.id.0);
        }
        Ok(there)
    }

    /// A `file:` key is a reference to that file (ADR 0015, 5): its blob at
    /// `HEAD` is kept, so a change flags the memory.
    fn file_blobs(&mut self) {
        let mut paths: Vec<(usize, String)> = Vec::new();
        for (i, l) in self.lines.iter().enumerate() {
            let knowledge = matches!(l.kind, ImportKind::Memory | ImportKind::Document);
            let writes = matches!(
                self.items[i].action,
                PlanAction::Create(_) | PlanAction::Update { .. }
            );
            if !knowledge || !writes || (self.env.project.is_some() && self.env.folder.is_none()) {
                continue;
            }
            let Some(p) = l.key.as_deref().and_then(|k| k.strip_prefix("file:")) else {
                continue;
            };
            // `file:src/lib.rs:88` names a line of it.
            let p = match p.rsplit_once(':') {
                Some((f, n)) if n.bytes().all(|b| b.is_ascii_digit()) => f,
                _ => p,
            };
            match crate::agent::kbq::clean_path(p) {
                Some(p) if self.env.checkout.join(&p).is_file() => paths.push((i, p)),
                _ => {
                    let line = l.line;
                    self.note(
                        line,
                        false,
                        "no such file in the repository; written without a reference".into(),
                    );
                }
            }
        }
        if paths.is_empty() {
            return;
        }
        let names: Vec<String> = paths.iter().map(|(_, p)| p.clone()).collect();
        let blobs = GitCache::default()
            .blobs(&self.env.checkout, &names)
            .unwrap_or_default();
        for (i, path) in paths {
            let blob = blobs.get(&path).cloned().flatten();
            if let PlanAction::Create(c) | PlanAction::Update { write: c, .. } =
                &mut self.items[i].action
            {
                c.file = Some((path, blob));
            }
        }
    }
}

fn ids(list: &[ContactId]) -> String {
    let mut out: Vec<String> = list.iter().take(4).map(ContactId::to_string).collect();
    if list.len() > 4 {
        out.push("...".into());
    }
    out.join(", ")
}

/// A problem as a note that blocks.
impl From<Problem> for Note {
    fn from(p: Problem) -> Note {
        Note {
            line: p.line,
            text: p.text,
            blocking: true,
        }
    }
}
