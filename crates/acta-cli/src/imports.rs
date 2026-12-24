//! `acta imports` and `acta imports undo I-n` (ADR 0020, 4): the imports by
//! Claude Code, and the undo of the newest one after a question on the
//! terminal. The user's own command: Claude Code undoes nothing.

use acta_core::Store;
use acta_core::agent::render;
use acta_core::model::{Author, ImportId};
use acta_core::store::{Import, ImportKind, UndoOutcome, UndoPreview};
use acta_core::time;
use clap::Subcommand;
use std::io::{IsTerminal as _, Write as _};

/// Imports listed without `--all`.
const LISTED: usize = 20;

#[derive(Subcommand)]
pub enum ImportsAction {
    /// Take back a project's newest import: its records go to the trash,
    /// the values it changed go back, its folder is unlinked
    Undo {
        /// I-n
        id: String,
        /// Undo without asking
        #[arg(long)]
        yes: bool,
    },
}

pub fn run(
    store: &mut Store,
    action: Option<ImportsAction>,
    all: bool,
    author: Author,
) -> Result<String, String> {
    if author == Author::Claude {
        return Err("Imports are for you to list and undo, not Claude Code.".into());
    }
    match action {
        None => list(store, all),
        Some(ImportsAction::Undo { id, yes }) => {
            let id = ImportId::parse(&id).ok_or("undo takes an import id such as I-3")?;
            undo(store, id, yes, author)
        }
    }
}

/// Stored text on one line of a terminal: no control characters, which
/// could rewrite the numbers the person is about to agree to.
fn one_line(text: &str) -> String {
    render::one_line(text)
        .chars()
        .filter(|c| !c.is_control())
        .collect()
}

/// `2026-12-16 14:05 UTC`.
fn stamp(ms: i64) -> String {
    let (y, m, d) = time::civil_from_days(time::day_number(ms));
    let minutes = ms.rem_euclid(time::MS_PER_DAY) / 60_000;
    format!(
        "{y}-{m:02}-{d:02} {:02}:{:02} UTC",
        minutes / 60,
        minutes % 60
    )
}

fn counted(n: usize, one: &str, many: &str) -> String {
    format!("{n} {}", if n == 1 { one } else { many })
}

fn total(counts: Vec<(ImportKind, usize)>) -> usize {
    counts.into_iter().map(|(_, n)| n).sum()
}

fn line(store: &Store, i: &Import) -> String {
    let mut s = vec![
        i.id.to_string(),
        stamp(i.created_at),
        match store.project(i.project) {
            Ok(p) => format!("{} {}", p.id, one_line(&p.title)),
            Err(_) => format!("{} in the trash", i.project),
        },
        one_line(&i.sources().join(", ")),
        format!(
            "{} created, {} updated",
            total(i.created()),
            total(i.updated())
        ),
    ];
    if i.parts.len() > 1 {
        s.push(format!("{} parts", i.parts.len()));
    }
    if let Some(at) = i.undone_at {
        s.push(format!("undone {}", stamp(at)));
    }
    s.join(" · ")
}

fn list(store: &Store, all: bool) -> Result<String, String> {
    let imports = store.imports(None).map_err(|e| e.to_string())?;
    if imports.is_empty() {
        return Ok("no imports yet".into());
    }
    let most = if all { imports.len() } else { LISTED };
    let mut out: Vec<String> = imports.iter().take(most).map(|i| line(store, i)).collect();
    if imports.len() > most {
        out.push(format!("+{} older; --all lists them", imports.len() - most));
    }
    Ok(out.join("\n"))
}

/// What the undo does, one line per fact, as the app's dialog says it.
fn facts(p: &UndoPreview) -> Vec<String> {
    let mut out = Vec::new();
    if let Some((id, title)) = &p.project {
        out.push(format!(
            "The project {id} {} goes to the trash, with everything in it.",
            one_line(title)
        ));
    }
    if p.records > 0 {
        let mut s = counted(
            p.records,
            "record goes to the trash",
            "records go to the trash",
        );
        if p.added > 0 {
            s += &format!(", {} of them added since the import", p.added);
        }
        out.push(s + ".");
    }
    if p.edited > 0 {
        out.push(counted(
            p.edited,
            "of the import's records was changed since it was written.",
            "of the import's records were changed since they were written.",
        ));
    }
    if p.values > 0 {
        out.push(counted(
            p.values,
            "value goes back to what it was before the import.",
            "values go back to what they were before the import.",
        ));
    }
    if p.values_kept > 0 {
        out.push(counted(
            p.values_kept,
            "value stays: it was changed since.",
            "values stay: they were changed since.",
        ));
    }
    if p.contacts_kept > 0 {
        out.push(counted(
            p.contacts_kept,
            "contact stays: it is named elsewhere.",
            "contacts stay: they are named elsewhere.",
        ));
    }
    if let Some(l) = &p.link {
        let path = one_line(&l.path);
        if l.unlinked {
            out.push(format!("{path} is no longer linked to this project."));
        }
        if l.shared {
            out.push("It stays linked elsewhere in Acta, with its settings.".into());
        } else if l.unreachable {
            out.push(
                "The folder's settings for Claude Code cannot be reached now; it keeps them."
                    .into(),
            );
        } else if l.settings > 0 {
            out.push("Acta's settings for Claude Code are removed from it.".into());
        }
        if l.settings_kept > 0 {
            out.push(counted(
                l.settings_kept,
                "setting stays: it was changed since.",
                "settings stay: they were changed since.",
            ));
        }
    }
    if out.is_empty() {
        out.push("Nothing of it is left to take back; it is marked undone.".into());
    }
    out
}

fn undo(store: &mut Store, id: ImportId, yes: bool, author: Author) -> Result<String, String> {
    if !yes && !std::io::stdin().is_terminal() {
        return Err("no terminal to ask on; pass --yes to undo without asking".into());
    }
    let preview = store.undo_import_preview(id).map_err(|e| e.to_string())?;
    if let Some(b) = preview.blocked {
        return Err(b.reason(id));
    }
    println!("{}", facts(&preview).join("\n"));
    if !yes {
        eprint!("Undo import {id}? [y/N] ");
        let _ = std::io::stderr().flush();
        let mut answer = String::new();
        std::io::stdin()
            .read_line(&mut answer)
            .map_err(|e| format!("cannot read the answer: {}", e.kind()))?;
        if !matches!(answer.trim().to_ascii_lowercase().as_str(), "y" | "yes") {
            return Ok("nothing undone".into());
        }
    }
    match store
        .undo_import(id, &preview, author)
        .map_err(|e| e.to_string())?
    {
        UndoOutcome::Undone { settings_left } => Ok(format!(
            "ok {id} undone{}",
            if settings_left {
                "; the folder could not be reached: it keeps Acta's settings for Claude Code"
            } else {
                ""
            }
        )),
        UndoOutcome::Changed(now) => Err(format!(
            "nothing undone: this changed meanwhile. Now:\n{}\nRun it again to undo.",
            match now.blocked {
                Some(b) => b.reason(id),
                None => facts(&now).join("\n"),
            }
        )),
    }
}
