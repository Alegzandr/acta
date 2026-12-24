//! `--json` of the CLI's agent commands (ADR 0005, section 4): the same
//! reads and writes as the tools, as one JSON object for scripts.
//!
//! Stored text is whole and not fenced here, so the CLI refuses the reading
//! commands to Claude Code, which has the text forms. A write answers ids
//! and its text acknowledgement (`message`, fenced where it quotes stored
//! text), so it is safe for both. Times are milliseconds since 1970, dates
//! `YYYY-MM-DD`. `entries` and `kb` keep the tools' page sizes, with a
//! cursor; a brief gives totals.

use super::args::*;
use super::due;
use super::kbq::Flag;
use super::render::limit;
use super::tools::{
    Agent, Reply, check_len, entry_kind, err, files_json, kb_kind, line_range, parse_entry_ref,
    section_numbered, strip_marks,
};
use crate::error::Error;
use crate::model::{
    AttachOwner, Entry, EpicSummary, Owner, PageReq, Record, Report, Status, TopicSummary,
};
use crate::store::{EntryFilter, KbFilter, Store, TopicFilter};
use serde_json::{Value, json};

/// Topics listed in a brief.
const BRIEF_TOPICS: i64 = 50;

impl Agent<'_> {
    // ---- brief ----

    /// `acta brief --json`.
    pub fn brief_json(&mut self, a: BriefArgs) -> Reply {
        let o = self.brief_target(&a)?;
        let mut v = match o {
            Owner::Topic(id) => {
                let t = self.store.topic(id).map_err(err)?;
                let page = self
                    .store
                    .entries(id, &EntryFilter::default(), PageReq::first(3))
                    .map_err(err)?;
                let idle = self
                    .store
                    .topic_idle_days(id, self.session.today(), self.session.zone)
                    .map_err(err)?;
                let mut v = json!({
                    "kind": "topic",
                    "title": t.title,
                    "description": t.description,
                    "status": t.status.as_str(),
                    "epic": t.epic.map(|e| e.to_string()),
                    "state": t.state,
                    "state_updated_at": t.state_updated_at,
                    "state_updated_by": t.state_updated_by.map(|b| b.as_str()),
                    "idle_days": idle,
                    "entries": { "total": page.total, "latest": self.entries_list(&page.items)? },
                });
                self.dates(&mut v, t.due_on, t.status.is_open(), Some(&t.report));
                v
            }
            Owner::Epic(id) => {
                let e = self.store.epic(id).map_err(err)?;
                let s = self
                    .store
                    .epics(e.project)
                    .map_err(err)?
                    .into_iter()
                    .find(|s| s.id == id)
                    .ok_or_else(|| err(Error::NotFound(id.to_string())))?;
                let topics = self
                    .store
                    .topics(
                        &TopicFilter {
                            epic: Some(Some(id)),
                            ..TopicFilter::default()
                        },
                        PageReq::first(BRIEF_TOPICS),
                    )
                    .map_err(err)?;
                let mut v = json!({
                    "kind": "epic",
                    "title": e.title,
                    "description": e.description,
                    "state": e.state,
                    "done": s.progress.done,
                    "total": s.progress.total,
                    "topics": {
                        "total": topics.total,
                        "items": topics.items.iter().map(|t| self.topic_item(t)).collect::<Vec<_>>(),
                    },
                });
                self.dates(&mut v, e.due_on, s.progress.is_open(), Some(&e.report));
                v
            }
            Owner::Project(id) => {
                let p = self
                    .store
                    .projects()
                    .map_err(err)?
                    .into_iter()
                    .find(|p| p.id == id)
                    .ok_or_else(|| err(Error::NotFound(id.to_string())))?;
                let epics = self.store.epics(id).map_err(err)?;
                let loose = self
                    .store
                    .topics(
                        &TopicFilter {
                            project: Some(id),
                            epic: Some(None),
                            statuses: Status::ALL.into_iter().filter(|s| s.is_open()).collect(),
                            due_before: None,
                        },
                        PageReq::first(BRIEF_TOPICS),
                    )
                    .map_err(err)?;
                let mut v = json!({
                    "kind": "project",
                    "title": p.title,
                    "description": self.store.project(id).map_err(err)?.description,
                    "done": p.progress.done,
                    "total": p.progress.total,
                    "epics": epics.iter().map(|e| self.epic_item(e)).collect::<Vec<_>>(),
                    // Open topics in no epic.
                    "topics": {
                        "total": loose.total,
                        "items": loose.items.iter().map(|t| self.topic_item(t)).collect::<Vec<_>>(),
                    },
                });
                self.dates(&mut v, p.due_on, p.progress.is_open(), None);
                v
            }
        };
        let today = self.session.today();
        let project = self.project()?;
        let kb = self.store.kb_counts(o).map_err(err)?;
        let ids = self.store.unprocessed_transcript_ids(o).map_err(err)?;
        v["id"] = o.to_string().into();
        v["focus"] = (self.session.focus == Some(o)).into();
        v["questions"] = self
            .open_questions(o)?
            .iter()
            .map(|q| {
                json!({
                    "id": q.id.to_string(),
                    "text": q.text,
                    "asked_to": q.asked_to.as_ref().map(|c| &c.name),
                    "due": q.expected_on.map(|d| d.to_string()),
                    "overdue": due::is_overdue(q.expected_on, today, true),
                })
            })
            .collect();
        v["knowledge"] = json!({ "documents": kb.documents, "memories": kb.memories });
        v["inbox"] = self
            .store
            .inbox(project, PageReq::first(1))
            .map_err(err)?
            .total
            .into();
        v["transcripts_to_process"] = ids.iter().map(ToString::to_string).collect();
        Ok(v.to_string())
    }

    /// `due`, `overdue` and, on topics and epics, the report.
    fn dates(
        &self,
        v: &mut Value,
        due: Option<crate::date::Date>,
        open: bool,
        report: Option<&Report>,
    ) {
        v["due"] = due.map(|d| d.to_string()).into();
        v["overdue"] = due::is_overdue(due, self.session.today(), open).into();
        if let Some(r) = report {
            v["report_to"] = r.to.as_ref().map(|c| c.name.clone()).into();
            v["reported_at"] = r.at.into();
        }
    }

    fn topic_item(&self, t: &TopicSummary) -> Value {
        json!({
            "id": t.id.to_string(),
            "title": t.title,
            "status": t.status.as_str(),
            "due": t.due_on.map(|d| d.to_string()),
            "overdue": due::is_overdue(t.due_on, self.session.today(), t.status.is_open()),
        })
    }

    fn epic_item(&self, e: &EpicSummary) -> Value {
        json!({
            "id": e.id.to_string(),
            "title": e.title,
            "done": e.progress.done,
            "total": e.progress.total,
            "due": e.due_on.map(|d| d.to_string()),
            "overdue": due::is_overdue(e.due_on, self.session.today(), e.progress.is_open()),
        })
    }

    // ---- entries ----

    /// `acta entries --json`: a page of the timeline, or with `id` that
    /// entry alone. Texts are whole.
    pub fn entries_json(&mut self, a: EntriesArgs) -> Reply {
        self.project()?;
        if let Some(id) = a.id.as_deref() {
            let (topic, seq) =
                parse_entry_ref(id).ok_or("id must be an entry id such as T-42#14")?;
            self.owner_project(Owner::Topic(topic))?;
            let e = self.store.entry_by_seq(topic, seq).map_err(err)?;
            return Ok(self
                .entries_list(std::slice::from_ref(&e))?
                .remove(0)
                .to_string());
        }
        let topic = self.topic_arg(a.topic.as_deref())?;
        let filter = EntryFilter {
            kinds: a
                .kind
                .as_deref()
                .map(entry_kind)
                .transpose()?
                .into_iter()
                .collect(),
            include_system: false,
            before_seq: a.before,
        };
        let page = self
            .store
            .entries(
                topic,
                &filter,
                PageReq::first(a.limit.unwrap_or(5).clamp(1, 20)),
            )
            .map_err(err)?;
        let more = page.total > page.items.len() as i64;
        Ok(json!({
            "topic": topic.to_string(),
            "entries": self.entries_list(&page.items)?,
            // Older ones, with the same filter: --before this.
            "next_before": page.items.last().filter(|_| more).and_then(|e| e.seq),
        })
        .to_string())
    }

    fn entries_list(&self, entries: &[Entry]) -> Result<Vec<Value>, String> {
        let files = self.entry_files(entries)?;
        Ok(entries
            .iter()
            .map(|e| {
                json!({
                    "id": format!("{}#{}", e.topic, e.seq.unwrap_or(0)),
                    "type": e.kind.as_str(),
                    "author": e.author.as_str(),
                    "created_at": e.stamp.created_at,
                    "text": e.text,
                    "files": files
                        .get(&AttachOwner::Entry(e.id))
                        .map_or_else(|| json!([]), |l| files_json(l)),
                })
            })
            .collect())
    }

    // ---- writes ----

    /// `acta log --json`: the entry's id.
    pub fn log_json(&mut self, a: LogArgs) -> Reply {
        let (id, message) = self.log_entry(a)?;
        Ok(json!({ "id": id, "message": message }).to_string())
    }

    /// `acta create --json-output`: what was created, in the items' order,
    /// and the notes dismissed.
    pub fn create_json(&mut self, a: CreateArgs) -> Reply {
        let done = self.create_items(a)?;
        Ok(json!({
            "created": done.created.iter()
                .map(|(kind, id)| json!({ "kind": kind, "id": id }))
                .collect::<Vec<_>>(),
            "dismissed": done.dismissed.iter().map(ToString::to_string).collect::<Vec<_>>(),
            "message": done.ack,
        })
        .to_string())
    }

    /// `acta kb write --json` (and `verify`, `retire`): the entry and its
    /// new revision, which the next edit passes.
    pub fn kb_write_json(&mut self, a: KbWriteArgs) -> Reply {
        let message = self.kb_write(a)?;
        // Every write ends by recording the entry it left, newest first.
        let t = self.session.kb.touched.first();
        Ok(json!({
            "id": t.map(|t| t.id.to_string()),
            "rev": t.map(|t| t.rev),
            "message": message,
        })
        .to_string())
    }

    // ---- kb ----

    /// `acta kb --json`: the entries in scope, or the matches of a query.
    pub fn kb_json(&mut self, a: KbArgs) -> Reply {
        self.project()?;
        let scope = self.scope(a.id.as_deref())?;
        let kind = a.kind.as_deref().map(kb_kind).transpose()?;
        let offset = a.cursor.unwrap_or(0).max(0);
        let query = a.query.as_deref().map(str::trim).filter(|q| !q.is_empty());
        // Each entry with its excerpt, when it was searched for.
        let (found, total) = if let Some(q) = query {
            check_len("query", q, limit::QUERY)?;
            let page = self
                .store
                .kb_search(scope, q, kind, PageReq { offset, limit: 5 })
                .map_err(err)?;
            let found = page
                .items
                .into_iter()
                .filter_map(|h| match h.record {
                    Record::Kb(id) => Some((id, Some(strip_marks(&h.snippet)))),
                    _ => None,
                })
                .collect::<Vec<_>>();
            (found, page.total)
        } else {
            let filter = KbFilter {
                kind,
                place: Some(self.kb_place()),
                ..KbFilter::default()
            };
            let page = self
                .store
                .kb_scope(scope, &filter, PageReq { offset, limit: 10 })
                .map_err(err)?;
            (
                page.items.iter().map(|k| (k.id, None)).collect(),
                page.total,
            )
        };
        let ids: Vec<_> = found.iter().map(|(id, _)| *id).collect();
        let flags = self.flags(&ids);
        let mut entries = Vec::with_capacity(found.len());
        for (id, excerpt) in found {
            let mut v = self.kb_item(&self.store.kb_entry(id).map_err(err)?);
            v["flags"] = flags
                .iter()
                .find(|(f, _)| *f == id)
                .map_or_else(|| json!([]), |(_, f)| flags_json(f));
            if let Some(x) = excerpt {
                v["excerpt"] = x.into();
            }
            entries.push(v);
        }
        let end = offset + entries.len() as i64;
        Ok(json!({
            "scope": scope.to_string(),
            "entries": entries,
            "total": total,
            "next_cursor": (end < total).then_some(end),
        })
        .to_string())
    }

    /// `acta kb read --json`: the entry with its body, whole or the section
    /// or lines asked for. A script's read is not counted in the memory
    /// quality log, which measures what the agent relied on.
    pub fn kb_read_json(&mut self, a: KbReadArgs) -> Reply {
        self.project()?;
        let id = self.kb_owned(&a.id)?;
        let e = self.store.kb_entry(id).map_err(err)?;
        let flags = self.flags(&[id]);
        let mut v = self.kb_item(&e);
        v["flags"] = flags
            .first()
            .map_or_else(|| json!([]), |(_, f)| flags_json(f));
        v["verified_by"] = e.verified_by.as_str().into();
        v["superseded_by"] = e.superseded_by.map(|k| k.to_string()).into();
        v["body"] = if let Some(n) = a.section.as_deref() {
            let s = section_numbered(&e, n.trim())?;
            let lines: Vec<&str> = e.body.lines().collect();
            lines[s.start..s.end].join("\n").into()
        } else if let Some(range) = a.lines.as_deref() {
            // The document's own lines: the text form also counts the parts
            // it cuts a very long line into.
            let lines: Vec<&str> = e.body.lines().collect();
            let (from, to) = line_range(id, range, lines.len())?;
            lines[from - 1..to].join("\n").into()
        } else {
            e.body.into()
        };
        Ok(v.to_string())
    }

    fn kb_item(&self, e: &crate::model::KbEntry) -> Value {
        json!({
            "id": e.id.to_string(),
            "kind": e.kind.as_str(),
            "owner": e.owner.to_string(),
            "title": e.title,
            "summary": e.summary,
            "rev": e.rev,
            // A branch memory holds on that branch only.
            "branch": e.context_branch,
            "status": e.state.as_str(),
            "updated_at": e.stamp.updated_at,
            "verified_at": e.verified_at,
        })
    }
}

/// `old 140d`, `conflict K-9`: the text form's markers.
fn flags_json(flags: &[Flag]) -> Value {
    flags
        .iter()
        .map(|f| f.marker().trim_start_matches('?').to_owned())
        .collect()
}

/// `acta sessions --json`.
pub fn sessions_json(store: &Store, now: i64) -> crate::Result<String> {
    let live = store.presence()?.live(now)?;
    let sessions: Vec<Value> = live
        .iter()
        .map(|s| {
            json!({
                "project": s.project.to_string(),
                "focus": s.focus.map(|f| f.to_string()),
                "state": s.state.as_str(),
                "started_at": s.started_at,
                "activity_at": s.activity_at,
                "tool": s.tool,
                "activity": s.activity,
                "in_acta": s.launch.is_some(),
                "instance": s.instance,
            })
        })
        .collect();
    Ok(json!({ "sessions": sessions }).to_string())
}
