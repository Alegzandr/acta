//! `acta transcript`: meeting transcripts (ADR 0016). Listing, reading and
//! the processed mark go through the agent layer, as the MCP tool does;
//! adding, editing and deleting are the user's and refused when Claude Code
//! runs them. Titles and transcript text come from stdin or a file, never
//! from arguments.

use acta_core::agent::args::TranscriptArgs;
use acta_core::agent::{Agent, Session};
use acta_core::date::Date;
use acta_core::model::{Author, ContactId, Owner, Record, TranscriptId};
use acta_core::store::{NewTranscript, Store, TranscriptPatch};
use acta_core::transcript;
use clap::Subcommand;
use std::path::PathBuf;

#[derive(Subcommand)]
pub enum TranscriptAction {
    /// The transcripts of a topic or an epic (default: the focus)
    List {
        /// T-n or E-n
        id: Option<String>,
    },
    /// Read a transcript by lines
    Read {
        /// R-n
        id: String,
        /// e.g. 1-150
        #[arg(long)]
        lines: Option<String>,
    },
    /// Mark a transcript processed with what came out of it
    Processed {
        /// R-n
        id: String,
        /// Comma-separated: T-12#14, Q-3, K-4, T-9 (none: nothing filed)
        #[arg(long, default_value = "")]
        outputs: String,
    },
    /// Add a transcript (you only): pasted text on stdin, or --file
    /// (.vtt, .srt, .txt, .md, .docx)
    Add {
        /// T-n or E-n (default: the focus)
        #[arg(long)]
        owner: Option<String>,
        /// The meeting date, YYYY-MM-DD (default: today)
        #[arg(long, value_name = "DATE")]
        date: Option<String>,
        /// Comma-separated contact ids: C-1,C-4
        #[arg(long, value_name = "C-n,...")]
        participants: Option<String>,
        /// The first line of stdin is the title (default: the file's name,
        /// or "Meeting" and the date)
        #[arg(long)]
        title: bool,
        /// Import this file instead of reading pasted text from stdin
        #[arg(long, value_name = "PATH")]
        file: Option<PathBuf>,
    },
    /// Change a transcript's title (from stdin), date or participants (you only)
    Edit {
        /// R-n
        id: String,
        /// Read the new title from stdin
        #[arg(long)]
        title: bool,
        /// YYYY-MM-DD, or "" to clear
        #[arg(long, value_name = "DATE")]
        date: Option<String>,
        /// Comma-separated contact ids, or "" for none
        #[arg(long, value_name = "C-n,...")]
        participants: Option<String>,
    },
    /// Move a transcript to the trash (you only)
    Delete {
        /// R-n
        id: String,
    },
}

const HUMAN_ONLY: &str = "Adding, editing and deleting transcripts is for you to do, not Claude Code; Claude Code reads them and marks them processed.";

fn transcript_id(text: &str) -> Result<TranscriptId, String> {
    TranscriptId::parse(text)
        .filter(|_| text.trim().to_ascii_uppercase().starts_with("R-"))
        .ok_or_else(|| "a transcript id looks like R-3".to_owned())
}

fn day(text: &str) -> Result<Date, String> {
    Date::parse_iso(text.trim()).ok_or_else(|| "a date looks like 2026-11-28".to_owned())
}

fn people(text: &str) -> Result<Vec<ContactId>, String> {
    text.split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| {
            ContactId::parse(s)
                .filter(|_| s.to_ascii_uppercase().starts_with("C-"))
                .ok_or_else(|| format!("{s} is not a contact id (C-n)"))
        })
        .collect()
}

pub fn run(
    store: &mut Store,
    session: &mut Session,
    action: TranscriptAction,
    stdin: impl FnOnce() -> Result<String, String>,
) -> Result<String, String> {
    let author = session.author;
    let human = || {
        if author == Author::Claude {
            Err(HUMAN_ONLY.to_owned())
        } else {
            Ok(())
        }
    };
    match action {
        TranscriptAction::List { id } => Agent { store, session }.transcript(TranscriptArgs {
            id,
            ..TranscriptArgs::default()
        }),
        TranscriptAction::Read { id, lines } => {
            transcript_id(&id)?;
            Agent { store, session }.transcript(TranscriptArgs {
                id: Some(id),
                lines,
                processed: None,
            })
        }
        TranscriptAction::Processed { id, outputs } => {
            transcript_id(&id)?;
            Agent { store, session }.transcript(TranscriptArgs {
                id: Some(id),
                lines: None,
                processed: Some(outputs),
            })
        }
        TranscriptAction::Add {
            owner,
            date,
            participants,
            title,
            file,
        } => {
            human()?;
            let project = session
                .project
                .ok_or(acta_core::agent::NOT_LINKED.to_owned())?;
            let owner = match owner.as_deref() {
                Some(o) => match acta_core::agent::parse_owner(o) {
                    Some(o @ (Owner::Topic(_) | Owner::Epic(_))) => o,
                    _ => return Err("--owner takes T-n or E-n".into()),
                },
                None => match session.focus {
                    Some(o @ (Owner::Topic(_) | Owner::Epic(_))) => o,
                    _ => return Err("no focus topic or epic here: pass --owner T-n or E-n".into()),
                },
            };
            let owner_project = match owner {
                Owner::Topic(t) => store.topic(t).map(|t| t.project),
                Owner::Epic(e) => store.epic(e).map(|e| e.project),
                Owner::Project(p) => Ok(p),
            }
            .map_err(|e| e.to_string())?;
            if owner_project != project {
                return Err(format!("{owner} is in another project than this folder's"));
            }
            let met_on = match date.as_deref() {
                Some(d) => day(d)?,
                None => session.today(),
            };
            let participants = participants.as_deref().map(people).transpose()?;
            let (title_line, pasted) = if title || file.is_none() {
                let input = stdin()?;
                if title {
                    let (t, rest) = input.split_once('\n').unwrap_or((&input, ""));
                    (Some(t.trim().to_owned()), rest.to_owned())
                } else {
                    (None, input)
                }
            } else {
                (None, String::new())
            };
            let (parsed, source) = match &file {
                Some(path) => {
                    let name = path
                        .file_name()
                        .map(|n| n.to_string_lossy().into_owned())
                        .unwrap_or_default();
                    let size = std::fs::metadata(path)
                        .map_err(|e| format!("cannot read the file: {}", e.kind()))?
                        .len();
                    if size > transcript::MAX_FILE_BYTES as u64 {
                        return Err(transcript::ParseError::TooLarge {
                            bytes: size as usize,
                            limit: transcript::MAX_FILE_BYTES,
                        }
                        .to_string());
                    }
                    let bytes = std::fs::read(path)
                        .map_err(|e| format!("cannot read the file: {}", e.kind()))?;
                    (
                        transcript::parse_file(&name, &bytes).map_err(|e| e.to_string())?,
                        name,
                    )
                }
                None => (
                    transcript::parse_pasted(&pasted).map_err(|e| e.to_string())?,
                    String::new(),
                ),
            };
            let title = title_line.filter(|t| !t.is_empty()).unwrap_or_else(|| {
                match source.rsplit_once('.') {
                    Some((stem, _)) if !stem.trim().is_empty() => stem.trim().to_owned(),
                    _ => format!("Meeting {met_on}"),
                }
            });
            let id = store
                .add_transcript(
                    NewTranscript {
                        owner,
                        title,
                        met_on: Some(met_on),
                        participants: participants.unwrap_or_default(),
                        source,
                        text: parsed.text,
                    },
                    author,
                )
                .map_err(|e| e.to_string())?;
            let mut out = format!(
                "ok {id} · {} lines · on {owner} · not processed",
                parsed.lines
            );
            if !parsed.speakers.is_empty() {
                // Names are the file's: shown to the user, never to Claude
                // Code (this command is refused there).
                let shown: Vec<&str> = parsed.speakers.iter().take(8).map(String::as_str).collect();
                out.push_str(&format!("\nspeakers: {}", shown.join(", ")));
            }
            Ok(out)
        }
        TranscriptAction::Edit {
            id,
            title,
            date,
            participants,
        } => {
            human()?;
            let id = transcript_id(&id)?;
            check_project(store, session, id)?;
            let title = if title {
                Some(stdin()?.trim().to_owned())
            } else {
                None
            };
            let met_on = match date.as_deref() {
                None => None,
                Some(d) if d.trim().is_empty() => Some(None),
                Some(d) => Some(Some(day(d)?)),
            };
            let participants = participants.as_deref().map(people).transpose()?;
            store
                .edit_transcript(
                    id,
                    TranscriptPatch {
                        title,
                        met_on,
                        participants,
                    },
                    author,
                )
                .map_err(|e| e.to_string())?;
            Ok(format!("ok {id}"))
        }
        TranscriptAction::Delete { id } => {
            human()?;
            let id = transcript_id(&id)?;
            check_project(store, session, id)?;
            store
                .delete(Record::Transcript(id), author)
                .map_err(|e| e.to_string())?;
            Ok(format!("ok {id} · in the trash"))
        }
    }
}

/// The transcript is in this folder's project.
fn check_project(store: &Store, session: &Session, id: TranscriptId) -> Result<(), String> {
    let project = session
        .project
        .ok_or(acta_core::agent::NOT_LINKED.to_owned())?;
    let t = store.transcript(id).map_err(|e| e.to_string())?;
    if t.project != project {
        return Err(format!("{id} is in another project than this folder's"));
    }
    Ok(())
}
