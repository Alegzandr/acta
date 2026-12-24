//! `fill`: bulk loading from an agreed outline (ADR 0020). This module
//! parses the outline, plans it against the store, reports the plan as a
//! dry run and, given the code of that dry run, writes it through
//! `store::imports` in one transaction. The transports (the MCP tool, `acta
//! fill`) only pass text.
//!
//! The code is a staleness token, not consent: consent is the user's yes in
//! the conversation. Outlines and plans are held in memory only.

pub mod deny;
mod file;
mod parse;
mod plan;
mod secrets;

use std::collections::VecDeque;
use std::path::{Path, PathBuf};

use super::args::FillArgs;
use super::render::{self, budget};
use super::{Agent, Reply, git};
use crate::claude_settings::{self, Wanted};
use crate::folder_path;
use crate::model::{FolderId, ImportId, ProjectId, Record};
use crate::paths::{BaseDirs, Os};
use crate::snapshots::SnapshotKind;
use crate::store::{ImportCtx, ImportDone, ImportKind, Store};
use file::Reader;
use plan::{Env, Note, Planned};

pub use parse::{MAX_OUTLINE, MAX_RECORDS};

/// Dry runs a server keeps.
const HELD: usize = 3;
/// Files a server remembers the reported lines of.
const TOLD: usize = 200;
/// How long a code is good for.
const HELD_MS: i64 = 60 * 60 * 1_000;
/// The head of a dry run a write answers with instead.
const STALE: &str = "not written: something changed since that dry run. Now:";
/// Problems a dry run lists.
const MAX_PROBLEMS: usize = 8;

/// Longest folder a dry run names.
const MAX_ROOT: usize = 120;

/// A dry run waiting for its code.
struct Held {
    code: String,
    at: i64,
    outline: String,
    batch: Option<ImportId>,
    hash: [u8; 32],
    /// The files marked `secrets checked`, and the hash of each as the dry
    /// run read it: the mark holds for that text only.
    checked: Vec<(PathBuf, String)>,
}

/// A file whose lines were reported as secrets or marked checked.
struct Told {
    file: PathBuf,
    /// Of the text the user was told about.
    hash: String,
    /// It was marked checked, not only reported.
    checked: bool,
}

/// The answer of a call, and what the transport must do about it.
pub struct Filled {
    pub reply: Reply,
    /// The code the answer offers, for a transport that confirms itself.
    pub code: Option<String>,
    /// There is something to write and a line to settle first.
    pub blocked: bool,
    /// The call created and linked a project: the session must resolve
    /// again (ADR 0020, 3, Rebinding).
    pub rebind: bool,
}

impl Filled {
    fn plain(reply: Reply) -> Filled {
        Filled {
            reply,
            code: None,
            blocked: false,
            rebind: false,
        }
    }
}

/// The dry runs one process holds, and where Claude Code's settings are.
pub struct Desk {
    held: VecDeque<Held>,
    told: VecDeque<Told>,
    /// The user's home directory.
    pub home: Option<PathBuf>,
    /// Claude Code's configuration directory (`~/.claude`).
    pub config_dir: Option<PathBuf>,
    /// The managed settings of this machine.
    pub managed_dir: Option<PathBuf>,
}

impl Desk {
    pub fn from_env() -> Desk {
        let home = BaseDirs::from_env().home;
        Desk {
            held: VecDeque::new(),
            told: VecDeque::new(),
            config_dir: std::env::var_os("CLAUDE_CONFIG_DIR")
                .filter(|v| !v.is_empty())
                .map(PathBuf::from)
                .or_else(|| Some(home.as_ref()?.join(".claude"))),
            home,
            managed_dir: Some(deny::managed_dir(Os::CURRENT)),
        }
    }

    /// Settings looked for only where the caller says (tests).
    pub fn at(home: Option<PathBuf>, config_dir: Option<PathBuf>) -> Desk {
        Desk {
            held: VecDeque::new(),
            told: VecDeque::new(),
            home,
            config_dir,
            managed_dir: None,
        }
    }

    /// One call of the tool.
    pub fn call(&mut self, agent: &mut Agent<'_>, a: FillArgs, now: i64) -> Filled {
        let given = |v: Option<String>| v.filter(|t| !t.trim().is_empty());
        match (given(a.outline), given(a.confirm), given(a.batch)) {
            (Some(_), Some(_), _) => Filled::plain(Err(
                "outline or confirm, not both: the code writes the outline of its dry run".into(),
            )),
            (None, Some(_), Some(_)) => Filled::plain(Err(
                "batch goes with the outline: its dry run's code already holds it".into(),
            )),
            (Some(outline), None, batch) => {
                let batch = match batch.as_deref().map(ImportId::parse) {
                    Some(None) => {
                        return Filled::plain(Err("batch takes an import id such as I-3".into()));
                    }
                    Some(b) => b,
                    None => None,
                };
                self.dry_run(agent, outline, batch, now)
            }
            (None, Some(code), None) => self.write(agent, code.trim(), now),
            (None, None, _) => {
                Filled::plain(Err("pass outline (a dry run) or confirm (its code)".into()))
            }
        }
    }

    fn dry_run(
        &mut self,
        agent: &mut Agent<'_>,
        outline: String,
        batch: Option<ImportId>,
        now: i64,
    ) -> Filled {
        let planned = Place::of(self, agent)
            .and_then(|place| place.plan(agent.store, agent.session.project, &outline, batch));
        match planned {
            Ok(p) => self.offer(p, outline, batch, now, None),
            Err(e) => Filled::plain(Err(e)),
        }
    }

    /// The lines each `secrets checked` lets through, told every time; a
    /// file that changed since the user was told of it says so, until it is
    /// written.
    fn tell(&mut self, p: &mut Planned) {
        for r in &p.reads {
            let at = self.told.iter().position(|t| t.file == r.file);
            if !r.checked {
                // Told afresh, by the problem of its line.
                if let Some(at) = at {
                    self.told.remove(at);
                }
            } else {
                let since = at.map(|at| &self.told[at]).filter(|t| t.hash != r.hash);
                let lines = plan::line_list(&r.secrets);
                let looks = plan::look_like(&r.secrets);
                let text = match (since, r.secrets.is_empty()) {
                    (None, true) => None,
                    (None, false) => Some(format!("{} {lines} {looks}, marked checked", r.shown)),
                    (Some(t), none) => Some(format!(
                        "{} changed since {}; now {}",
                        r.shown,
                        if t.checked {
                            "it was marked checked"
                        } else {
                            "its lines were reported"
                        },
                        if none {
                            "no line looks like a secret".to_owned()
                        } else {
                            let mark = if t.checked { "" } else { ", marked checked" };
                            format!("{lines} {looks}{mark}")
                        }
                    )),
                };
                p.waived.extend(text.map(|text| Note {
                    line: r.line,
                    text,
                    blocking: false,
                }));
                if at.is_some() {
                    continue;
                }
            }
            self.told.push_back(Told {
                file: r.file.clone(),
                hash: r.hash.clone(),
                checked: r.checked,
            });
            while self.told.len() > TOLD {
                self.told.pop_front();
            }
        }
    }

    /// Answers a dry run, holding it when it can be written. With the plan
    /// it was to be, the refusal of a write that went stale.
    fn offer(
        &mut self,
        mut p: Planned,
        outline: String,
        batch: Option<ImportId>,
        now: i64,
        stale: Option<&Held>,
    ) -> Filled {
        self.tell(&mut p);
        // What was marked checked was the text of that dry run. No code for
        // another text before a dry run that is about it.
        let unseen: Vec<usize> = p
            .reads
            .iter()
            .filter(|r| {
                r.checked
                    && stale.is_some_and(|h| {
                        !h.checked.iter().any(|(f, x)| *f == r.file && *x == r.hash)
                    })
            })
            .map(|r| r.line)
            .collect();
        let writes = p.writes();
        let code = (!p.blocked() && writes && unseen.is_empty()).then(new_code);
        let head = if stale.is_some() { STALE } else { "" };
        let (text, code) = render_plan(&p, code, &unseen, head);
        if let Some(code) = &code {
            self.held.push_back(Held {
                code: code.clone(),
                at: now,
                outline,
                batch,
                hash: p.hash(),
                checked: p
                    .reads
                    .iter()
                    .filter(|r| r.checked)
                    .map(|r| (r.file.clone(), r.hash.clone()))
                    .collect(),
            });
            while self.held.len() > HELD {
                self.held.pop_front();
            }
        }
        Filled {
            // A stale write is a refusal; a dry run, whatever it found, is
            // an answer.
            reply: if head.is_empty() { Ok(text) } else { Err(text) },
            blocked: code.is_none() && (p.blocked() || writes),
            code,
            rebind: false,
        }
    }

    fn write(&mut self, agent: &mut Agent<'_>, code: &str, now: i64) -> Filled {
        self.held.retain(|h| (0..HELD_MS).contains(&(now - h.at)));
        let Some(at) = self.held.iter().position(|h| h.code == code) else {
            return Filled::plain(Err(
                "no such code: codes last an hour, serve once, and only the last three dry runs are kept. Run the outline again without confirm."
                    .into(),
            ));
        };
        // Consumed whatever comes of it.
        let held = self.held.remove(at).expect("found above");
        let project = agent.session.project;
        let place = match Place::of(self, agent) {
            Ok(p) => p,
            Err(e) => return Filled::plain(Err(e)),
        };
        let fresh = |p: &Planned| !p.blocked() && p.writes() && p.hash() == held.hash;
        match place.plan(agent.store, project, &held.outline, held.batch) {
            Err(e) => return Filled::plain(Err(format!("not written: {e}"))),
            Ok(p) if !fresh(&p) => {
                return self.offer(p, held.outline.clone(), held.batch, now, Some(&held));
            }
            Ok(_) => {}
        }
        // Before the first part of every import, as before any import
        // (ADR 0006).
        if held.batch.is_none()
            && let Err(e) = agent.store.snapshot(SnapshotKind::Import)
        {
            return Filled::plain(Err(format!(
                "not written: no snapshot could be taken ({e})"
            )));
        }
        let ctx = ImportCtx {
            session: agent.session.session_id.clone(),
            branch: place.branch.clone(),
        };
        let author = agent.author();
        // Planned once more under the write lock: what is written is what
        // was checked, whatever another process did meanwhile.
        let mut stale = None;
        let done = agent.store.atomically(|s| {
            let invalid = |e: String| crate::Error::Invalid(e);
            let p = place
                .plan(s, project, &held.outline, held.batch)
                .map_err(invalid)?;
            if !fresh(&p) {
                stale = Some(p);
                return Err(invalid("stale".into()));
            }
            let link = p.plan.link.clone();
            Ok((s.import_write(&p.plan, &ctx, author)?, link))
        });
        // The folder's line in the pre-check file was written inside the
        // transaction: once more from what was committed, or not.
        let _ = agent.store.refresh_link_index();
        if let Some(p) = stale {
            return self.offer(p, held.outline.clone(), held.batch, now, Some(&held));
        }
        let (done, link) = match done {
            Ok(d) => d,
            Err(e) => return Filled::plain(Err(format!("not written: {e}"))),
        };
        // Written: what the user was told of these files is what is there.
        for (file, hash) in held.checked {
            self.told.retain(|t| t.file != file);
            self.told.push_back(Told {
                file,
                hash,
                checked: true,
            });
        }
        let mut memory = "";
        if let Some(link) = link.filter(|l| !l.keep_memory) {
            // As `acta link`, after the commit: a settings file cannot
            // roll back with the database.
            let wanted = Wanted {
                auto_memory_off: Some(true),
                commit: None,
            };
            match claude_settings::apply(agent.store, Path::new(&link.root), wanted) {
                Ok(o) => {
                    let _ = agent.store.import_settings(done.import, &o.added);
                    if o.tracked {
                        memory = "auto memory stays on (settings file tracked by git)";
                    }
                }
                Err(_) => memory = "auto memory stays on (settings file not written)",
            }
        }
        Filled {
            reply: Ok(render_ack(&done, memory)),
            code: None,
            blocked: false,
            rebind: done.folder.is_some(),
        }
    }
}

/// Where a call reads from: the repository, the attached folder, the rules.
struct Place {
    root: String,
    /// The folders a project may not know yet, for the session to be in an
    /// unlinked one: the root, the worktree's and where it was started.
    known: Vec<String>,
    /// The main checkout, where files are read from, when the session
    /// works in another worktree.
    elsewhere: bool,
    checkout: PathBuf,
    folder: Option<FolderId>,
    branch: Option<String>,
    reader: Reader,
}

impl Place {
    fn of(desk: &Desk, agent: &Agent<'_>) -> Result<Place, String> {
        let lost = "this session's folder cannot be read".to_owned();
        let dir = match &agent.session.dir {
            Some(d) => d.clone(),
            None => std::env::current_dir().map_err(|_| lost.clone())?,
        };
        let info = git::inspect(&dir);
        // One folder record for a repository and its worktrees: the main
        // checkout (ADR 0005, 5).
        let root = match &info {
            Some(i) => i.main_root.clone().unwrap_or_else(|| i.root.clone()),
            None => dir.clone(),
        };
        let real = std::fs::canonicalize(&root).map_err(|_| lost.clone())?;
        let root = folder_path::canonical(&root).map_err(|_| lost)?;
        let mut known = vec![root.clone()];
        for d in [info.as_ref().map(|i| &i.root), Some(&dir)] {
            if let Some(d) = d.and_then(|d| folder_path::canonical(d).ok())
                && !known.contains(&d)
            {
                known.push(d);
            }
        }
        if agent.session.project.is_none() {
            unlinked(agent.store, &known, desk.home.as_deref())?;
        }
        let elsewhere = info.as_ref().is_some_and(|i| {
            i.is_linked_worktree() && std::fs::canonicalize(&i.root).is_ok_and(|r| r != real)
        });
        let here = agent.place();
        let checkout = match (&here, &info) {
            (Some(p), _) => p.root.clone(),
            (None, Some(i)) => i.root.clone(),
            (None, None) => real.clone(),
        };
        let mut dirs = vec![dir];
        for d in [&checkout, &real] {
            if !dirs.contains(d) {
                dirs.push(d.clone());
            }
        }
        let sources = deny::sources(
            desk.config_dir.as_deref(),
            desk.managed_dir.as_deref(),
            &dirs,
        );
        let rules = deny::Rules::load(&sources, desk.home.clone(), dirs);
        let data = agent.store.data_dir();
        let data = std::fs::canonicalize(data).unwrap_or_else(|_| data.to_path_buf());
        Ok(Place {
            root,
            known,
            elsewhere,
            checkout,
            folder: here.map(|p| p.folder),
            branch: info.and_then(|i| i.branch),
            reader: Reader::new(real, data, desk.home.clone(), rules),
        })
    }

    fn plan(
        &self,
        store: &Store,
        project: Option<ProjectId>,
        outline: &str,
        batch: Option<ImportId>,
    ) -> Result<Planned, String> {
        // Again here: a folder may have been attached meanwhile.
        if project.is_none() {
            unlinked(store, &self.known, self.reader.home.as_deref())?;
        }
        let lines = parse::parse(outline).map_err(|p| {
            let notes: Vec<Note> = p.into_iter().map(Note::from).collect();
            let mut out = vec!["the outline has problems; nothing was checked further:".to_owned()];
            list(&mut out, &notes, budget::FILL_DRY_RUN, 0);
            render::finish(out.join("\n"), budget::FILL_DRY_RUN)
        })?;
        if project.is_none() && lines[0].kind != ImportKind::Project {
            return Err(
                "this folder is not linked to a project: start the outline with project \"...\" · link"
                    .into(),
            );
        }
        let env = Env {
            store,
            project,
            folder: self.folder,
            root: self.root.clone(),
            checkout: self.checkout.clone(),
            reader: &self.reader,
        };
        let mut p = plan::plan(&env, &lines, batch)?;
        if self.elsewhere && lines.iter().any(|l| l.file.is_some()) {
            p.read_from = Some(self.root.clone());
        }
        Ok(p)
    }
}

/// A project is created only from a folder no project knows: none of any
/// project's folders is one of `known` (the repository root first), above
/// it or below it. Says nothing about which (ADR 0020, 3).
fn unlinked(store: &Store, known: &[String], home: Option<&Path>) -> Result<(), String> {
    let os = Os::CURRENT;
    for f in store.all_folders().map_err(|e| e.to_string())? {
        if known.iter().any(|k| {
            folder_path::contains(os, &f.path, k).is_some()
                || folder_path::contains(os, k, &f.path).is_some()
        }) {
            return Err(
                "this folder, or one above or below it, is already linked in Acta, but this session is in no project. The user can link it: in Acta, or with ! acta link."
                    .into(),
            );
        }
    }
    // Linking the home folder or a whole disk would claim every folder in
    // it, and let any file there be read as a document.
    let Some(root) = known.first() else {
        return Ok(());
    };
    let wide = Path::new(root).parent().is_none()
        || home
            .and_then(|h| folder_path::canonical(h).ok())
            .is_some_and(|h| folder_path::contains(os, root, &h).is_some());
    if wide {
        return Err(
            "this folder holds the user's home folder; start Claude Code in the project's own folder"
                .into(),
        );
    }
    Ok(())
}

fn new_code() -> String {
    let mut b = [0u8; 4];
    if getrandom::fill(&mut b).is_err() {
        b = crate::time::now_ms().to_le_bytes()[..4]
            .try_into()
            .expect("four bytes");
    }
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn counted(kind: ImportKind, n: usize) -> String {
    let word = match (kind, n) {
        (k, 1) => return format!("1 {}", k.as_str()),
        (ImportKind::Memory, _) => "memories".into(),
        (ImportKind::Entry, _) => "entries".into(),
        (k, _) => format!("{}s", k.as_str()),
    };
    format!("{n} {word}")
}

/// Adds the problems that fit in `budget`, `reserve` chars held back, at
/// most [`MAX_PROBLEMS`], then how many more there are. Returns how many
/// it listed.
fn list(out: &mut Vec<String>, notes: &[Note], budget: usize, reserve: usize) -> usize {
    const MORE: usize = "+1000 more".len() + 1;
    let mut used: usize = out.iter().map(|l| render::chars(l) + 1).sum();
    for (i, n) in notes.iter().enumerate() {
        let line = if n.line == 0 {
            n.text.clone()
        } else {
            format!("line {}: {}", n.line, n.text)
        };
        let size = render::chars(&line) + 1;
        if i >= MAX_PROBLEMS || used + size + reserve + MORE > budget {
            out.push(format!("+{} more", notes.len() - i));
            return i;
        }
        used += size;
        out.push(line);
    }
    notes.len()
}

/// The answer, and the code it gives: none when a line marked checked has
/// no room in it. `unseen`: the outline lines whose file was marked checked
/// with another text.
fn render_plan(
    p: &Planned,
    code: Option<String>,
    unseen: &[usize],
    head: &str,
) -> (String, Option<String>) {
    let mut out: Vec<String> = Vec::new();
    if !head.is_empty() {
        out.push(head.to_owned());
    }
    let mut first = vec![match p.plan.batch {
        Some(b) => format!("dry run for {b}"),
        None => "dry run".to_owned(),
    }];
    // In the order an outline reads; notes after questions, as in the app.
    for (kind, n) in &p.counts {
        let mut s = counted(*kind, *n);
        match kind {
            ImportKind::Project if p.plan.link.as_ref().is_some_and(|l| l.keep_memory) => {
                s.push_str(" (new, links this folder, auto memory stays on)");
            }
            ImportKind::Project if p.plan.link.is_some() => {
                s.push_str(" (new, links this folder)");
            }
            ImportKind::Contact if !p.existing_contacts.is_empty() => {
                let e = &p.existing_contacts;
                let mut ids: Vec<String> = e.iter().take(3).map(|c| c.to_string()).collect();
                if e.len() > 3 {
                    ids.push("...".into());
                }
                s.push_str(&format!(" ({} existing: {})", e.len(), ids.join(", ")));
            }
            _ => {}
        }
        first.push(s);
    }
    out.push(first.join(" · "));
    if p.rerun_of.is_some() || p.unchanged > 0 {
        let mut l = match p.rerun_of {
            Some(r) => format!("re-run of {r}: "),
            None => String::new(),
        };
        l.push_str(&format!("{} unchanged, {} updated", p.unchanged, p.updated));
        if p.kept > 0 {
            let s = if p.kept == 1 { "" } else { "s" };
            l.push_str(&format!(
                ", {} field{s} kept (edited in Acta since)",
                p.kept
            ));
        }
        out.push(l);
    }
    if p.other_keys > 0 {
        let s = if p.other_keys == 1 { "" } else { "s" };
        out.push(format!(
            "{} earlier key{s} not in this outline: untouched",
            p.other_keys
        ));
    }
    if p.purged > 0 {
        out.push(format!("{} deleted for good in Acta: left out", p.purged));
    }
    if let Some(root) = &p.read_from {
        // Its end names it best.
        let root = render::defuse(&render::one_line(root));
        let cut = render::chars(&root).saturating_sub(MAX_ROOT);
        let root = match cut {
            0 => root,
            n => format!("...{}", root.chars().skip(n + 3).collect::<String>()),
        };
        out.push(format!(
            "files are read from the main checkout {root}, not from this worktree"
        ));
    }
    let mut blocking: Vec<usize> = p
        .notes
        .iter()
        .filter(|n| n.blocking)
        .map(|n| n.line)
        .collect();
    blocking.dedup();
    let last = match &code {
        Some(c) => format!("code {c}"),
        None if !unseen.is_empty() => format!(
            "no code: the file of {} is not the one marked checked; tell the user what it says now, then dry-run again",
            render::clip(&plan::line_list(unseen), 60)
        ),
        None if !blocking.is_empty() => {
            let shown: Vec<String> = blocking.iter().take(8).map(usize::to_string).collect();
            let more = match blocking.len() - shown.len() {
                0 => String::new(),
                n => format!(" and {n} more"),
            };
            let s = if blocking.len() == 1 { "" } else { "s" };
            format!(
                "no code: settle line{s} {}{more}, then dry-run again",
                shown.join(", ")
            )
        }
        None if p.purged > 0 => "nothing to write".into(),
        None => "nothing to write: Acta already has all of it".into(),
    };
    // A mark whose lines have no room here is not told, so gives no code.
    let hidden = |line: usize| {
        format!(
            "no code: the lines marked checked for line {line} do not all fit here; write fewer of these files in one part, or leave it out"
        )
    };
    let waives = !p.waived.is_empty();
    let reserve = render::chars(&last).max(if waives {
        hidden(MAX_RECORDS * 100).len()
    } else {
        0
    }) + 1;
    // What the user must see first. A changed file before anything else,
    // then what blocks, then what an acknowledgement lets through.
    let (first, then): (Vec<&Note>, Vec<&Note>) =
        p.waived.iter().partition(|n| unseen.contains(&n.line));
    let (blocks, others): (Vec<&Note>, Vec<&Note>) = p.notes.iter().partition(|n| n.blocking);
    let must = first.len() + blocks.len() + then.len();
    let notes: Vec<Note> = [first, blocks, then, others]
        .into_iter()
        .flatten()
        .cloned()
        .collect();
    let shown = list(&mut out, &notes, budget::FILL_DRY_RUN, reserve);
    let untold = notes[..must].get(shown).filter(|_| code.is_some());
    out.push(untold.map_or(last, |n| hidden(n.line)));
    let code = code.filter(|_| untold.is_none());
    (render::finish(out.join("\n"), budget::FILL_DRY_RUN), code)
}

/// `T-40..T-80, T-90`; `None` when it takes more than `most` runs.
fn ranges(records: &[Record], ids: &[i64], most: usize) -> Option<String> {
    let mut runs: Vec<(usize, usize)> = Vec::new();
    for i in 0..ids.len() {
        match runs.last_mut() {
            Some((_, end)) if ids[*end] + 1 == ids[i] => *end = i,
            _ => runs.push((i, i)),
        }
    }
    (runs.len() <= most).then(|| {
        runs.iter()
            .map(|&(a, b)| {
                if a == b {
                    records[a].to_string()
                } else {
                    format!("{}..{}", records[a], records[b])
                }
            })
            .collect::<Vec<_>>()
            .join(", ")
    })
}

fn render_ack(d: &ImportDone, memory: &str) -> String {
    let of = |kinds: &[ImportKind], m: &std::collections::BTreeMap<ImportKind, Vec<i64>>| {
        let mut all: Vec<(i64, Record)> = kinds
            .iter()
            .flat_map(|k| {
                m.get(k)
                    .into_iter()
                    .flatten()
                    .map(|id| (*id, k.record(*id)))
            })
            .collect();
        all.sort_by_key(|(id, _)| *id);
        all.into_iter().unzip::<i64, Record, Vec<_>, Vec<_>>()
    };
    // With ids, then with counts alone if that is too long.
    let mut text = String::new();
    for most in [4, 1, 0] {
        let mut s = vec![format!("ok {} part {}", d.import, d.part)];
        if d.folder.is_some() {
            s.push(format!("{} linked", d.project));
        }
        for (kinds, word) in [
            (&[ImportKind::Epic][..], ImportKind::Epic),
            (&[ImportKind::Topic], ImportKind::Topic),
            (&[ImportKind::Question], ImportKind::Question),
            (&[ImportKind::Note], ImportKind::Note),
            (&[ImportKind::Contact], ImportKind::Contact),
            (
                &[ImportKind::Memory, ImportKind::Document],
                ImportKind::Memory,
            ),
        ] {
            let mut parts = Vec::new();
            let (ids, records) = of(kinds, &d.created);
            if !ids.is_empty() {
                parts.push(ranges(&records, &ids, most).unwrap_or_else(|| {
                    if kinds.len() > 1 {
                        format!("{} knowledge entries", ids.len())
                    } else {
                        counted(word, ids.len())
                    }
                }));
            }
            let (ids, records) = of(kinds, &d.adopted);
            if !ids.is_empty() && most > 0 {
                parts.push(match ranges(&records, &ids, most) {
                    Some(r) => format!("{r} existing"),
                    None => format!("{} existing", ids.len()),
                });
            }
            if !parts.is_empty() {
                s.push(parts.join(", "));
            }
        }
        if let Some(e) = d.created.get(&ImportKind::Entry) {
            s.push(counted(ImportKind::Entry, e.len()));
        }
        let adopted: usize = d.adopted.values().map(Vec::len).sum();
        if adopted > 0 && most == 0 {
            s.push(format!("{adopted} existing"));
        }
        let updated: usize = d.updated.values().map(Vec::len).sum();
        if updated > 0 {
            s.push(format!("{updated} updated"));
        }
        if d.kept > 0 {
            s.push(format!("{} kept as edited in Acta", d.kept));
        }
        if !memory.is_empty() {
            s.push(memory.into());
        }
        s.push(format!("undo in Acta: Imports, {}", d.import));
        text = s.join(" · ");
        if render::chars(&text) <= budget::FILL_ACK {
            break;
        }
    }
    render::finish(text, budget::FILL_ACK)
}

#[cfg(test)]
mod tests;
