//! Meeting transcripts for the agent (ADR 0016, 3 to 5): the `transcript`
//! tool. Read-only but for the processed mark: it lists a topic's or an
//! epic's transcripts (a summary line each), reads one by numbered lines
//! inside the data fence, and marks one processed with the records that
//! came out of it. Claude Code never adds, edits or deletes a transcript.

use super::args::TranscriptArgs;
use super::render::{self, Fence, Text, budget};
use super::session::parse_owner;
use super::tools::{Agent, Reply, err};
use crate::model::{
    ContactId, EpicId, KbId, Owner, QuestionId, Record, TopicId, Transcript, TranscriptId,
};

/// Transcripts one list shows: unprocessed first, then the newest.
const LIST_MAX: usize = 12;
/// Characters of a title in a list line.
const TITLE_IN_LIST: usize = 60;
/// Participants named in a list line.
const PEOPLE_IN_LIST: usize = 4;
/// Room kept under a read page for its footer line.
const FOOT_ROOM: usize = 120;
/// A line longer than this is shown cut, with how much is left.
const LINE_MAX: usize = 1_500;

/// `2026-11-28` or `undated`.
fn day(t: &Transcript) -> String {
    t.met_on.map_or("undated".into(), |d| d.to_string())
}

/// `not processed` or `processed 11-29`.
fn state(t: &Transcript) -> String {
    match t.processed_at {
        Some(at) => format!("processed {}", render::short_date(at)),
        None => "not processed".into(),
    }
}

/// `Alexandre Martin (C-4), Marie (C-5) +2`: stored names, so inside the
/// fence.
fn people(t: &Transcript, max: usize) -> String {
    let mut names: Vec<String> = t
        .participants
        .iter()
        .take(max)
        .map(|c| {
            format!(
                "{} ({})",
                render::clip(&render::one_line(&c.name), 40),
                c.id
            )
        })
        .collect();
    if t.participants.len() > max {
        names.push(format!("+{}", t.participants.len() - max));
    }
    names.join(", ")
}

/// The ids of what came out, entries as `T-12#14`.
fn output_ids(agent: &Agent<'_>, t: &Transcript) -> Vec<String> {
    t.outputs
        .iter()
        .filter_map(|o| o.record)
        .map(|r| match r {
            Record::Entry(e) => agent
                .store
                .entry(e)
                .ok()
                .and_then(|x| x.seq.map(|n| format!("{}#{n}", x.topic)))
                .unwrap_or_else(|| r.to_string()),
            other => other.to_string(),
        })
        .collect()
}

/// `1-120` into a 1-based inclusive range.
fn range(text: &str) -> Result<(usize, usize), String> {
    let t = text.trim();
    let (a, b) = t.split_once('-').unwrap_or((t, t));
    match (a.trim().parse::<usize>(), b.trim().parse::<usize>()) {
        (Ok(a), Ok(b)) if a >= 1 && a <= b => Ok((a, b)),
        _ => Err("lines must look like 1-120".into()),
    }
}

impl Agent<'_> {
    /// `transcript(id?, lines?, processed?)`.
    pub fn transcript(&mut self, a: TranscriptArgs) -> Reply {
        self.project()?;
        let id = a.id.as_deref().map(str::trim).filter(|s| !s.is_empty());
        let reading = id.and_then(|s| {
            TranscriptId::parse(s).filter(|_| s.to_ascii_uppercase().starts_with("R-"))
        });
        match (reading, a.processed.as_deref()) {
            (Some(r), Some(list)) => {
                if a.lines.is_some() {
                    return Err("pass lines or processed, not both".into());
                }
                self.transcript_processed(r, list)
            }
            (Some(r), None) => self.transcript_read(r, a.lines.as_deref()),
            (None, Some(_)) => Err("processed needs id=\"R-n\"".into()),
            (None, None) => {
                if a.lines.is_some() {
                    return Err("lines needs id=\"R-n\"".into());
                }
                let owner = match id {
                    Some(s) => {
                        let o = parse_owner(s).ok_or("id must be R-n, or T-n or E-n to list")?;
                        self.owner_project(o)?;
                        o
                    }
                    None => self.scope(None)?,
                };
                self.transcript_list(owner)
            }
        }
    }

    fn transcript_of(&self, id: TranscriptId) -> Result<Transcript, String> {
        let t = self.store.transcript(id).map_err(err)?;
        self.check_project(t.project, &id.to_string())?;
        Ok(t)
    }

    fn transcript_list(&self, owner: Owner) -> Reply {
        let mut all = self.store.transcripts_under(owner).map_err(err)?;
        // Not processed first; each group keeps the store's order (the
        // newest meeting first).
        all.sort_by_key(|t| t.is_processed());
        let open = all.iter().filter(|t| !t.is_processed()).count();
        if all.is_empty() {
            return Ok(format!(
                "No transcripts in {owner}. The user adds them in Acta (Add a transcript)."
            ));
        }
        let head = format!(
            "{} in {owner} · {open} not processed",
            super::tools::plural(all.len() as i64, "transcript", "transcripts")
        );
        let foot = if all.len() > LIST_MAX {
            format!(
                "{} of {} shown. Read one with transcript(id=\"R-n\").",
                LIST_MAX,
                all.len()
            )
        } else {
            "Read one with transcript(id=\"R-n\"); lines pages it.".to_owned()
        };
        let mut out = Text::new(budget::FIND.saturating_sub(render::chars(&foot) + 1));
        out.line(head);
        out.open_fence(&Fence::new());
        for t in all.iter().take(LIST_MAX) {
            let where_ = if t.owner == owner {
                String::new()
            } else {
                format!(" · on {}", t.owner)
            };
            let with = if t.participants.is_empty() {
                String::new()
            } else {
                format!(" · with {}", people(t, PEOPLE_IN_LIST))
            };
            let line = format!(
                "{} · {} · {} · {} lines {}{where_} · {}{with}",
                t.id,
                day(t),
                state(t),
                t.lines,
                render::token_label(t.chars as usize),
                render::clip(&render::one_line(&t.title), TITLE_IN_LIST),
            );
            if !out.line(&line) {
                out.line_clipped(line);
                break;
            }
        }
        let mut s = out.finish();
        s.push('\n');
        s.push_str(&foot);
        Ok(s)
    }

    fn transcript_read(&self, id: TranscriptId, lines: Option<&str>) -> Reply {
        let t = self.transcript_of(id)?;
        let text = self.store.transcript_text(id).map_err(err)?;
        let all: Vec<&str> = text.lines().collect();
        let total = all.len();
        let (from, to) = match lines {
            Some(r) => range(r)?,
            None => (1, total.max(1)),
        };
        if from > total {
            return Err(format!("{id} has {total} lines"));
        }
        let to = to.min(total);
        let mut out = Text::new(budget::KB_READ - FOOT_ROOM);
        out.line(format!(
            "{id} · on {} · {} · {} · {total} lines {}",
            t.owner,
            day(&t),
            state(&t),
            render::token_label(t.chars as usize)
        ));
        out.open_fence(&Fence::new());
        if from == 1 {
            out.line_clipped(format!("Title: {}", render::one_line(&t.title)));
            if !t.participants.is_empty() {
                out.line_clipped(format!("With: {}", people(&t, 12)));
            }
            if !t.source.is_empty() {
                out.line_clipped(format!("From the file: {}", render::one_line(&t.source)));
            }
        }
        let mut last = from - 1;
        for (i, l) in all.iter().enumerate().take(to).skip(from - 1) {
            let n = i + 1;
            let shown = if render::chars(l) > LINE_MAX {
                format!(
                    "{n} {} [+{} chars]",
                    render::clip(l, LINE_MAX),
                    render::chars(l) - LINE_MAX
                )
            } else {
                format!("{n} {l}")
            };
            if !out.line(&shown) {
                if n == from {
                    // A first line over the page: shown cut, so paging
                    // always moves on.
                    out.line_clipped(&shown);
                    last = n;
                }
                break;
            }
            last = n;
        }
        let mut s = out.finish();
        let outputs = output_ids(self, &t);
        let foot = if last < to || (lines.is_none() && last < total) {
            let end = if lines.is_some() { to } else { total };
            format!(
                "[lines {from}-{last} of {total}: more with lines=\"{}-{end}\"]",
                last + 1
            )
        } else if t.is_processed() {
            if outputs.is_empty() {
                "Processed; nothing was filed from it.".to_owned()
            } else {
                render::clip(
                    &format!("Processed into {}.", outputs.join(", ")),
                    FOOT_ROOM - 2,
                )
            }
        } else {
            format!("End. When filed: transcript(id=\"{id}\", processed=\"T-12#14, Q-3, ...\").")
        };
        s.push('\n');
        s.push_str(&foot);
        Ok(render::finish(s, budget::KB_READ))
    }

    fn transcript_processed(&mut self, id: TranscriptId, list: &str) -> Reply {
        self.transcript_of(id)?;
        let mut records = Vec::new();
        for item in list.split(',').map(str::trim).filter(|s| !s.is_empty()) {
            records.push(self.output_ref(item)?);
        }
        self.store
            .mark_transcript_processed(id, &records, self.session.author)
            .map_err(err)?;
        let ack = if records.is_empty() {
            format!("{id} marked processed, with nothing filed.")
        } else {
            let ids: Vec<String> = list
                .split(',')
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_owned)
                .collect();
            format!(
                "{id} marked processed: {}.",
                render::clip(&ids.join(", "), budget::ACK - 40)
            )
        };
        Ok(render::finish(ack, budget::ACK))
    }

    /// One item of `processed`: `T-12#14`, `T-n`, `E-n`, `Q-n`, `C-n`, `K-n`.
    fn output_ref(&self, item: &str) -> Result<Record, String> {
        let upper = item.to_ascii_uppercase();
        let bad = || {
            format!(
                "{} is not an output: use T-12#14, T-n, E-n, Q-n, C-n or K-n",
                render::clip(item, 20)
            )
        };
        if let Some((t, n)) = item.split_once('#') {
            let t = TopicId::parse(t)
                .filter(|_| upper.starts_with("T-"))
                .ok_or_else(bad)?;
            let n: i64 = n.trim().parse().map_err(|_| bad())?;
            let e = self
                .store
                .entry_by_seq(t, n)
                .map_err(|_| format!("no entry {t}#{n}"))?;
            return Ok(Record::Entry(e.id));
        }
        let prefix = upper.split('-').next().unwrap_or("");
        Ok(match prefix {
            "T" => Record::Topic(TopicId::parse(item).ok_or_else(bad)?),
            "E" => Record::Epic(EpicId::parse(item).ok_or_else(bad)?),
            "Q" => Record::Question(QuestionId::parse(item).ok_or_else(bad)?),
            "C" => Record::Contact(ContactId::parse(item).ok_or_else(bad)?),
            "K" => Record::Kb(KbId::parse(item).ok_or_else(bad)?),
            _ => return Err(bad()),
        })
    }
}
