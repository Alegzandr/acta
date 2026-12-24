//! Handing topics over to a colleague (ADR 0006, amendment 2026-12-16): a
//! backup payload restricted to ticked topics and whole epics of one
//! project. Same format, same version, same container and passphrase rules
//! as any backup: the colleague imports it with Import, which merges by
//! UUID, so a second handover of the same topics updates them.
//!
//! The payload is the project's export, filtered. It carries the selected
//! topics and their ancestors (the project, their epics) so the tree is
//! whole on import, and what belongs to those topics: timeline entries,
//! notes filed into them, questions, knowledge owned by them, created in
//! them or citing them, transcripts, attached files of those records, the
//! contacts these records name. A whole epic also brings its own
//! questions, knowledge, transcripts and files. It never carries the vault,
//! working folders (their paths, commit settings, or a pointer to one),
//! the trash, the profile, the project's own records, nor anything of an
//! unselected topic. A reference to something left out is dropped, except
//! a contact, which comes along whatever its state (the import needs it).

use std::collections::HashSet;

use rusqlite::OptionalExtension;

use super::Store;
use super::exchange::{ExportFile, MAX_IMPORT_BYTES, XStamp, blob_content};
use crate::error::{Error, Result};
use crate::model::{EpicId, KbLinkKind, ProjectId, TopicId};

/// What to hand over, of one project: topics, and epics whose own records
/// go too. The topics are exactly those listed, even in a whole epic: one
/// created after the choice was shown is not taken with it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Handover {
    pub project: ProjectId,
    pub epics: Vec<EpicId>,
    pub topics: Vec<TopicId>,
}

fn live(s: &XStamp) -> bool {
    s.deleted_at.is_none()
}

fn within(set: &HashSet<String>, uuid: &Option<String>) -> bool {
    uuid.as_ref().is_some_and(|u| set.contains(u))
}

/// `uuid` if `set` holds it, else nothing.
fn kept(set: &HashSet<String>, uuid: Option<String>) -> Option<String> {
    uuid.filter(|u| set.contains(u))
}

impl Store {
    /// The handover payload of `sel`, attached files' content included
    /// when `include_files`. Refuses an empty selection, and, with files,
    /// one an import could not read back ([`Error::ExportTooLarge`]).
    pub fn export_handover(&self, sel: &Handover, include_files: bool) -> Result<ExportFile> {
        self.export_handover_within(sel, include_files, MAX_IMPORT_BYTES)
    }

    pub(crate) fn export_handover_within(
        &self,
        sel: &Handover,
        include_files: bool,
        limit: u64,
    ) -> Result<ExportFile> {
        let uuid_of = |table: &str, id: i64| -> Result<Option<String>> {
            Ok(self
                .conn
                .query_row(
                    &format!(
                        "SELECT uuid FROM {table} WHERE id = ?1 AND project_id = ?2 AND deleted_at IS NULL"
                    ),
                    [id, sel.project.0],
                    |r| r.get(0),
                )
                .optional()?)
        };
        let mut whole_epics = HashSet::new();
        for e in &sel.epics {
            whole_epics.extend(uuid_of("epics", e.0)?);
        }
        let mut chosen = HashSet::new();
        for t in &sel.topics {
            chosen.extend(uuid_of("topics", t.0)?);
        }
        let mut f = self.export_within(Some(sel.project), false, u64::MAX)?;

        // The tree: the topics, then the epics they sit in.
        f.topics
            .retain(|t| live(&t.stamp) && chosen.contains(&t.stamp.uuid));
        if f.topics.is_empty() && whole_epics.is_empty() {
            return Err(Error::Invalid("nothing is selected to hand over".into()));
        }
        let topics: HashSet<String> = f.topics.iter().map(|t| t.stamp.uuid.clone()).collect();
        let mut epics = whole_epics.clone();
        epics.extend(f.topics.iter().filter_map(|t| t.epic.clone()));
        f.epics.retain(|e| epics.contains(&e.stamp.uuid));
        // Folders stay on this computer: none goes, nor a pointer to one.
        f.folders.clear();
        for p in &mut f.projects {
            p.active_folder = None;
        }
        for e in &mut f.epics {
            e.active_folder = None;
        }
        for t in &mut f.topics {
            t.active_folder = None;
        }

        // An epic's own record goes with the whole epic only.
        let owned = |epic: &Option<String>, topic: &Option<String>| match topic {
            Some(t) => topics.contains(t),
            None => within(&whole_epics, epic),
        };

        f.entries
            .retain(|e| live(&e.stamp) && topics.contains(&e.topic));
        let entries: HashSet<String> = f.entries.iter().map(|e| e.stamp.uuid.clone()).collect();

        f.questions
            .retain(|q| live(&q.stamp) && owned(&q.epic, &q.topic));
        for q in &mut f.questions {
            q.epic = kept(&epics, q.epic.take());
            q.decision_entry = kept(&entries, q.decision_entry.take());
        }
        let questions: HashSet<String> = f.questions.iter().map(|q| q.stamp.uuid.clone()).collect();

        f.notes.retain(|n| {
            live(&n.stamp)
                && match &n.filed_topic {
                    Some(t) => topics.contains(t),
                    None => within(&whole_epics, &n.filed_epic),
                }
        });
        for n in &mut f.notes {
            n.filed_epic = kept(&epics, n.filed_epic.take());
            n.filed_entry = kept(&entries, n.filed_entry.take());
            n.answers = kept(&questions, n.answers.take());
            n.filed_question = kept(&questions, n.filed_question.take());
        }
        let notes: HashSet<String> = f.notes.iter().map(|n| n.stamp.uuid.clone()).collect();

        f.transcripts
            .retain(|x| live(&x.stamp) && owned(&x.epic, &x.topic));
        for x in &mut f.transcripts {
            if x.topic.is_some() {
                x.epic = kept(&epics, x.epic.take());
            }
        }

        // Knowledge: owned by the selection, or written at the project's
        // or a carried epic's level from a selected topic, or citing one
        // of its topics or entries.
        let cites = |links: &[super::XKbLink]| {
            links
                .iter()
                .any(|l| within(&topics, &l.target_uuid) || within(&entries, &l.target_uuid))
        };
        f.knowledge.retain(|k| {
            live(&k.stamp)
                && (owned(&k.epic, &k.topic)
                    || (k.topic.is_none()
                        && (k.epic.is_none() || within(&epics, &k.epic))
                        && (within(&topics, &k.created_topic) || cites(&k.links))))
        });
        let kb: HashSet<String> = f.knowledge.iter().map(|k| k.stamp.uuid.clone()).collect();
        let transcripts: HashSet<String> =
            f.transcripts.iter().map(|x| x.stamp.uuid.clone()).collect();
        let carried = |u: &Option<String>| {
            [&topics, &entries, &questions, &notes, &kb, &transcripts]
                .iter()
                .any(|set| within(set, u))
        };
        for k in &mut f.knowledge {
            k.created_topic = kept(&topics, k.created_topic.take());
            k.superseded_by = kept(&kb, k.superseded_by.take());
            k.context_folder = None;
            k.context_branch = None;
            // A branch names this computer's work, as a folder does.
            for r in &mut k.revisions {
                r.branch = None;
            }
            // A file source names a path in a folder: it stays here, as
            // does a source that is a record left out.
            k.links.retain(|l| {
                l.kind != KbLinkKind::File
                    && l.folder.is_none()
                    && (l.target_uuid.is_none() || carried(&l.target_uuid))
            });
        }
        f.kb_pairs
            .retain(|p| kb.contains(&p.a) && kb.contains(&p.b));
        // What a transcript was turned into, as far as it is carried.
        for x in &mut f.transcripts {
            x.outputs.retain(|o| carried(&Some(o.uuid.clone())));
        }

        f.attachments.retain(|a| {
            live(&a.stamp)
                && (within(&notes, &a.note)
                    || within(&entries, &a.entry)
                    || within(&topics, &a.topic)
                    || within(&whole_epics, &a.epic))
        });
        for a in &mut f.attachments {
            a.moved_from_note = kept(&notes, a.moved_from_note.take());
        }
        let hashes: HashSet<&str> = f.attachments.iter().map(|a| a.blob.as_str()).collect();
        f.blobs.retain(|b| hashes.contains(b.hash.as_str()));

        // The contacts the carried records name, and those they were
        // merged into.
        let mut named: HashSet<String> = HashSet::new();
        named.extend(f.epics.iter().filter_map(|e| e.report.report_to.clone()));
        named.extend(f.topics.iter().filter_map(|t| t.report.report_to.clone()));
        named.extend(f.notes.iter().filter_map(|n| n.report_to.clone()));
        named.extend(f.questions.iter().filter_map(|q| q.asked_to.clone()));
        named.extend(
            f.transcripts
                .iter()
                .flat_map(|x| x.participants.iter().cloned()),
        );
        loop {
            let more: Vec<String> = f
                .contacts
                .iter()
                .filter(|c| named.contains(&c.stamp.uuid))
                .filter_map(|c| c.merged_into.clone())
                .filter(|m| !named.contains(m))
                .collect();
            if more.is_empty() {
                break;
            }
            named.extend(more);
        }
        f.contacts.retain(|c| named.contains(&c.stamp.uuid));
        for c in &mut f.contacts {
            c.epic = kept(&epics, c.epic.take());
        }

        f.vault = None;
        f.profile = None;

        if include_files {
            let bytes: u64 = f.blobs.iter().map(|b| b.size.max(0) as u64).sum();
            let size = bytes.div_ceil(3) * 4;
            if size + limit / 64 > limit {
                return Err(Error::ExportTooLarge { size, limit });
            }
            for b in &mut f.blobs {
                let id: Option<i64> = self
                    .conn
                    .query_row(
                        "SELECT id FROM attachment_blobs WHERE hash = ?1 AND complete = 1",
                        [&b.hash],
                        |r| r.get(0),
                    )
                    .optional()?;
                if let Some(id) = id {
                    b.content = Some(blob_content(&self.conn, id, b.size)?);
                }
            }
        }
        Ok(f)
    }
}

#[cfg(test)]
#[path = "handover_tests.rs"]
mod tests;
