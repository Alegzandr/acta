//! `acta fill --file <outline>` (ADR 0020, 4): the dry run, a question on
//! the terminal and the write, in one process. The user's own command:
//! Claude Code has the `fill` tool, where the conversation is the consent.

use acta_core::Store;
use acta_core::agent::args::FillArgs;
use acta_core::agent::fill::{Desk, Filled, MAX_OUTLINE};
use acta_core::agent::{Agent, Session};
use acta_core::model::Author;
use acta_core::time::now_ms;
use std::io::{IsTerminal as _, Read as _, Write as _};
use std::path::Path;

pub fn run(
    store: &mut Store,
    session: &mut Session,
    file: &Path,
    yes: bool,
) -> Result<String, String> {
    if session.author == Author::Claude {
        return Err("Fill is for you to run, not Claude Code: it has /acta:init.".into());
    }
    if !yes && !std::io::stdin().is_terminal() {
        return Err("no terminal to ask on; pass --yes to write without asking".into());
    }
    let outline = read(file).map_err(|e| format!("cannot read the outline: {}", e.kind()))?;
    let mut desk = Desk::from_env();
    let mut agent = Agent { store, session };
    let dry = desk.call(
        &mut agent,
        FillArgs {
            outline: Some(outline),
            ..FillArgs::default()
        },
        now_ms(),
    );
    let Filled {
        reply: Ok(text),
        code: Some(code),
        ..
    } = dry
    else {
        // What must be settled first is a failure, for a script too;
        // nothing to write is not.
        return match dry.reply {
            Ok(text) if dry.blocked => Err(text),
            reply => reply,
        };
    };
    println!("{text}");
    if !yes {
        eprint!("Write this? [y/N] ");
        let _ = std::io::stderr().flush();
        let mut answer = String::new();
        std::io::stdin()
            .read_line(&mut answer)
            .map_err(|e| format!("cannot read the answer: {}", e.kind()))?;
        if !matches!(answer.trim().to_ascii_lowercase().as_str(), "y" | "yes") {
            return Ok("nothing written".into());
        }
    }
    desk.call(
        &mut agent,
        FillArgs {
            confirm: Some(code),
            ..FillArgs::default()
        },
        now_ms(),
    )
    .reply
}

/// The outline, no more of it than says it is too long.
fn read(file: &Path) -> std::io::Result<String> {
    let mut text = String::new();
    std::fs::File::open(file)?
        .take(MAX_OUTLINE as u64 * 4 + 4)
        .read_to_string(&mut text)?;
    Ok(text)
}
