//! "Hand over topics..." (ADR 0006, amendment 2026-12-16;
//! components-app.md 5, Hand over topics): what the dialog's tree of
//! checkboxes holds and what it hands over. No GPUI here: the dialog draws
//! it (`dialogs.rs`), the store writes it (`acta_core::store::Handover`).

use std::collections::HashSet;

use acta_core::model::{EpicId, ProjectId, ProjectTree, TopicId};
use acta_core::store::Handover;

use crate::i18n::{Arg, Key, Locale, tr};

/// One row of the tree: an epic and its topics, then the topics outside
/// any epic.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PickRow {
    Epic {
        id: EpicId,
        title: String,
        topics: Vec<TopicId>,
    },
    Topic {
        id: TopicId,
        title: String,
        /// Under an epic: drawn one step in.
        nested: bool,
    },
}

/// A checkbox's state: an epic is mixed while only some of its topics
/// are ticked.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tick {
    Off,
    Mixed,
    On,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Pick {
    pub rows: Vec<PickRow>,
    ticked: HashSet<TopicId>,
    /// Epics without topics, ticked for their own records.
    empty_epics: HashSet<EpicId>,
}

impl Pick {
    /// The project's epics and topics in the tree's order, nothing ticked.
    pub fn new(tree: &ProjectTree) -> Pick {
        let mut rows = Vec::new();
        for (epic, topics) in &tree.epics {
            rows.push(PickRow::Epic {
                id: epic.id,
                title: epic.title.clone(),
                topics: topics.iter().map(|t| t.id).collect(),
            });
            rows.extend(topics.iter().map(|t| PickRow::Topic {
                id: t.id,
                title: t.title.clone(),
                nested: true,
            }));
        }
        rows.extend(tree.loose_topics.iter().map(|t| PickRow::Topic {
            id: t.id,
            title: t.title.clone(),
            nested: false,
        }));
        Pick {
            rows,
            ..Pick::default()
        }
    }

    pub fn tick(&self, at: usize) -> Tick {
        match self.rows.get(at) {
            Some(PickRow::Topic { id, .. }) if self.ticked.contains(id) => Tick::On,
            Some(PickRow::Epic { id, topics, .. }) if topics.is_empty() => {
                if self.empty_epics.contains(id) {
                    Tick::On
                } else {
                    Tick::Off
                }
            }
            Some(PickRow::Epic { topics, .. }) => {
                let n = topics.iter().filter(|t| self.ticked.contains(t)).count();
                if n == topics.len() {
                    Tick::On
                } else if n > 0 {
                    Tick::Mixed
                } else {
                    Tick::Off
                }
            }
            _ => Tick::Off,
        }
    }

    /// Space or a click on row `at`: a topic flips; an epic ticks all its
    /// topics, or, when all are ticked, none.
    pub fn toggle(&mut self, at: usize) {
        let on = self.tick(at) == Tick::On;
        match self.rows.get(at) {
            Some(PickRow::Topic { id, .. }) => {
                if on {
                    self.ticked.remove(id);
                } else {
                    self.ticked.insert(*id);
                }
            }
            Some(PickRow::Epic { id, topics, .. }) => {
                if topics.is_empty() {
                    if on {
                        self.empty_epics.remove(id);
                    } else {
                        self.empty_epics.insert(*id);
                    }
                }
                for t in topics {
                    if on {
                        self.ticked.remove(t);
                    } else {
                        self.ticked.insert(*t);
                    }
                }
            }
            None => {}
        }
    }

    /// Ticks `topic`, or every topic of `epic` (the tree's menu opens the
    /// dialog on its row).
    pub fn preselect(&mut self, epic: Option<EpicId>, topic: Option<TopicId>) {
        let at = self.rows.iter().position(|r| match r {
            PickRow::Topic { id, .. } => Some(*id) == topic,
            PickRow::Epic { id, .. } => topic.is_none() && Some(*id) == epic,
        });
        if let Some(at) = at
            && self.tick(at) != Tick::On
        {
            self.toggle(at);
        }
    }

    /// Topics ticked.
    pub fn count(&self) -> usize {
        self.ticked.len()
    }

    /// The titles of the epics that go whole (every topic ticked, or an
    /// empty epic ticked), in the tree's order.
    pub fn whole_epics(&self) -> Vec<&str> {
        self.rows
            .iter()
            .enumerate()
            .filter_map(|(at, row)| match row {
                PickRow::Epic { title, .. } if self.tick(at) == Tick::On => Some(title.as_str()),
                _ => None,
            })
            .collect()
    }

    /// Something is ticked: the file may be saved.
    pub fn any(&self) -> bool {
        !self.ticked.is_empty() || !self.empty_epics.is_empty()
    }

    /// What the store hands over: the ticked topics, and as whole epics
    /// (their own records too) those whose every topic is ticked.
    pub fn selection(&self, project: ProjectId) -> Handover {
        let mut epics = Vec::new();
        let mut topics = Vec::new();
        for (at, row) in self.rows.iter().enumerate() {
            match row {
                PickRow::Epic { id, .. } if self.tick(at) == Tick::On => epics.push(*id),
                PickRow::Topic { id, .. } if self.ticked.contains(id) => topics.push(*id),
                _ => {}
            }
        }
        Handover {
            project,
            epics,
            topics,
        }
    }
}

/// The line under the tree: the topics ticked, and the epics that go
/// whole with their own records; only epics when no topic is ticked.
pub fn count_line(locale: Locale, pick: &Pick) -> String {
    let whole = pick.whole_epics();
    if pick.count() == 0 && !whole.is_empty() {
        return tr(
            locale,
            Key::HandoverCountEpics,
            &[("n", Arg::Count(whole.len() as u64))],
        );
    }
    let count = tr(
        locale,
        Key::HandoverCount,
        &[("n", Arg::Count(pick.count() as u64))],
    );
    match whole.as_slice() {
        [] => count,
        [epic] => tr(
            locale,
            Key::HandoverWholeOne,
            &[("count", Arg::Text(&count)), ("epic", Arg::Text(epic))],
        ),
        many => tr(
            locale,
            Key::HandoverWholeMany,
            &[
                ("count", Arg::Text(&count)),
                ("n", Arg::Text(&many.len().to_string())),
            ],
        ),
    }
}

/// The toast once saved: the topics handed over, or the epics when the
/// file holds only empty ones.
pub fn done_line(locale: Locale, topics: usize, epics: usize, file: &str) -> String {
    let (key, n) = if topics == 0 && epics > 0 {
        (Key::HandoverDoneEpics, epics)
    } else {
        (Key::HandoverDone, topics)
    };
    tr(
        locale,
        key,
        &[("n", Arg::Count(n as u64)), ("file", Arg::Text(file))],
    )
}

/// `acta-handover-alexandre-s-renovation-2026-12-16.acta-backup`: the
/// file's default name, the project's title in lower case with anything
/// but letters and digits as single hyphens, at most 40 characters.
pub fn file_name(project: &str, now_ms: i64) -> String {
    let mut slug = String::new();
    for c in project.chars().flat_map(char::to_lowercase) {
        if c.is_alphanumeric() {
            slug.push(c);
        } else if !slug.is_empty() && !slug.ends_with('-') {
            slug.push('-');
        }
    }
    let mut slug: String = slug.chars().take(40).collect();
    while slug.ends_with('-') {
        slug.pop();
    }
    if slug.is_empty() {
        slug.push_str("project");
    }
    let day = acta_core::time::day_number(now_ms);
    let (y, m, d) = acta_core::time::civil_from_days(day);
    format!(
        "acta-handover-{slug}-{y:04}-{m:02}-{d:02}.{}",
        acta_core::store::BACKUP_EXTENSION
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pick() -> Pick {
        // Kitchen (Tiles, Sink), Garden (no topic), then Budget.
        Pick {
            rows: vec![
                PickRow::Epic {
                    id: EpicId(1),
                    title: "Kitchen".into(),
                    topics: vec![TopicId(10), TopicId(11)],
                },
                PickRow::Topic {
                    id: TopicId(10),
                    title: "Tiles".into(),
                    nested: true,
                },
                PickRow::Topic {
                    id: TopicId(11),
                    title: "Sink".into(),
                    nested: true,
                },
                PickRow::Epic {
                    id: EpicId(2),
                    title: "Garden".into(),
                    topics: Vec::new(),
                },
                PickRow::Topic {
                    id: TopicId(12),
                    title: "Budget".into(),
                    nested: false,
                },
            ],
            ..Pick::default()
        }
    }

    #[test]
    fn an_epic_box_ticks_its_topics_and_shows_a_partial_choice() {
        let mut p = pick();
        assert!(!p.any());
        p.toggle(1);
        assert_eq!(p.tick(0), Tick::Mixed);
        assert_eq!(p.count(), 1);
        // A mixed epic ticks the rest; a full one clears.
        p.toggle(0);
        assert_eq!(
            (p.tick(0), p.tick(1), p.tick(2)),
            (Tick::On, Tick::On, Tick::On)
        );
        p.toggle(0);
        assert_eq!((p.tick(0), p.count()), (Tick::Off, 0));
        // An epic without topics ticks for its own records.
        p.toggle(3);
        assert_eq!(p.tick(3), Tick::On);
        assert!(p.any());
        assert_eq!(p.count(), 0);
    }

    #[test]
    fn a_full_epic_goes_whole_and_a_partial_one_as_its_topics() {
        let mut p = pick();
        p.toggle(1);
        p.toggle(4);
        let sel = p.selection(ProjectId(7));
        assert_eq!(sel.project, ProjectId(7));
        assert!(sel.epics.is_empty());
        assert_eq!(sel.topics, [TopicId(10), TopicId(12)]);
        p.toggle(2);
        let sel = p.selection(ProjectId(7));
        assert_eq!(sel.epics, [EpicId(1)]);
        assert_eq!(sel.topics, [TopicId(10), TopicId(11), TopicId(12)]);
    }

    #[test]
    fn the_tree_menu_preselects_its_row() {
        let mut p = pick();
        p.preselect(Some(EpicId(1)), Some(TopicId(11)));
        assert_eq!((p.tick(0), p.tick(2)), (Tick::Mixed, Tick::On));
        let mut p = pick();
        p.preselect(Some(EpicId(1)), None);
        assert_eq!(p.tick(0), Tick::On);
        // Again: nothing flips back.
        p.preselect(Some(EpicId(1)), None);
        assert_eq!(p.tick(0), Tick::On);
    }

    #[test]
    fn the_count_line_says_when_an_epic_goes_whole() {
        let en = Locale::En;
        let mut p = pick();
        p.toggle(1);
        assert_eq!(count_line(en, &p), "1 topic selected");
        p.toggle(2);
        assert_eq!(
            count_line(en, &p),
            "2 topics selected, with Kitchen as a whole: its own notes, questions, knowledge and files too"
        );
        p.toggle(3);
        p.toggle(4);
        assert_eq!(
            count_line(en, &p),
            "3 topics selected, with 2 epics as a whole: their own notes, questions, knowledge and files too"
        );
        assert!(
            count_line(Locale::Fr, &p).starts_with("3 sujets sélectionnés, avec 2 epics en entier")
        );
        // Only an empty epic: never "0 topics".
        let mut p = pick();
        p.toggle(3);
        assert_eq!(count_line(en, &p), "1 epic selected");
        assert_eq!(
            done_line(en, 0, 1, "a.acta-backup"),
            "Saved the handover of 1 epic to a.acta-backup."
        );
        assert_eq!(
            done_line(en, 2, 1, "a.acta-backup"),
            "Saved the handover of 2 topics to a.acta-backup."
        );
    }

    #[test]
    fn the_file_is_named_after_the_project_and_the_day() {
        // 2026-12-16T12:00:00Z
        let at = 1_797_422_400_000;
        assert_eq!(
            file_name("Alexandre's renovation", at),
            "acta-handover-alexandre-s-renovation-2026-12-16.acta-backup"
        );
        assert_eq!(
            file_name("  Été / 2027 ", at),
            "acta-handover-été-2027-2026-12-16.acta-backup"
        );
        assert_eq!(
            file_name("///", at),
            "acta-handover-project-2026-12-16.acta-backup"
        );
        assert!(file_name(&"x".repeat(90), at).len() < 90);
    }
}
