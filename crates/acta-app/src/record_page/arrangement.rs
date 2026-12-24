//! Where a record page's sections are drawn when it is fitted
//! (docs/design/layout.md 4.2.2, Arrangement of each page), and the reading
//! order that follows. Pure: [`super::RecordPage`] draws from it, and
//! `Up` / `Down` step through the page in its order.

use crate::fold::{Kind, Section};
use crate::ui::fitted::{RegionKey, Shape};

/// A part of a record page that takes a region.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Place {
    Properties,
    /// A topic's current state.
    State,
    /// A foldable section; [`Section::Overview`] on an epic is its Needs
    /// attention.
    Section(Section),
}

/// The regions of a fitted page as groups, in reading order: its columns
/// left to right, except an epic or a project in three columns, whose
/// groups are A, the two cells of the row above (B and C), then what is
/// below across both.
pub fn groups(kind: Kind, three: bool) -> Vec<Vec<(Place, Shape)>> {
    use Place::{Properties, State};
    let section = Place::Section;
    let props = (Properties, Shape::CONTENT);
    let flex = |s: Section| (section(s), Shape::FLEX);
    let capped = |s: Section, share: f32| (section(s), Shape::capped(share));
    let prose = |s: Section, share: f32| (section(s), Shape::capped(share).prose());
    let state = |share: f32| (State, Shape::capped(share).prose());
    match (kind, three) {
        (Kind::Topic, false) => vec![
            vec![
                state(0.40),
                prose(Section::Description, 0.25),
                flex(Section::Timeline),
            ],
            vec![
                props,
                capped(Section::Questions, 0.40),
                capped(Section::Transcripts, 0.25),
                flex(Section::Knowledge),
            ],
        ],
        (Kind::Topic, true) => vec![
            vec![
                state(0.45),
                prose(Section::Description, 0.30),
                flex(Section::Questions),
            ],
            vec![flex(Section::Timeline)],
            vec![
                props,
                capped(Section::Transcripts, 0.30),
                flex(Section::Knowledge),
            ],
        ],
        (Kind::Epic, false) => vec![
            vec![
                props,
                capped(Section::Overview, 0.30),
                prose(Section::Description, 0.25),
                capped(Section::Transcripts, 0.20),
                flex(Section::Knowledge),
            ],
            vec![capped(Section::Questions, 0.35), flex(Section::Topics)],
        ],
        (Kind::Project, false) => vec![
            vec![
                props,
                capped(Section::Overview, 0.40),
                prose(Section::Description, 0.25),
                flex(Section::Knowledge),
            ],
            vec![capped(Section::Questions, 0.35), flex(Section::Topics)],
        ],
        (Kind::Epic | Kind::Project, true) => {
            let mut beside = vec![flex(Section::Knowledge)];
            if kind == Kind::Epic {
                beside.insert(0, capped(Section::Transcripts, 0.40));
            }
            vec![
                vec![
                    props,
                    capped(Section::Overview, 0.35),
                    (section(Section::Description), Shape::FLEX.prose()),
                ],
                vec![(section(Section::Questions), Shape::CONTENT)],
                beside,
                vec![flex(Section::Topics)],
            ]
        }
        // A contact page has its own arrangement (`contact_page.rs`).
        (Kind::Contact | Kind::Inbox, _) => Vec::new(),
    }
}

/// The parts of a page in reading order: its regions column by column on a
/// fitted page of `columns` columns, the order of 4.2 when stacked (0).
pub fn reading_order(kind: Kind, columns: usize) -> Vec<Place> {
    if columns > 0 {
        return groups(kind, columns == 3)
            .into_iter()
            .flatten()
            .map(|(place, _)| place)
            .collect();
    }
    let mut out = vec![Place::Properties];
    if kind == Kind::Topic {
        out.push(Place::State);
    }
    out.extend(kind.sections().iter().copied().map(Place::Section));
    out
}

/// The region of `place`, among the fixed keys of layout.md 4.7.
pub fn region_key(kind: Kind, place: Place) -> RegionKey {
    use Section as S;
    match (kind, place) {
        (Kind::Topic, Place::Properties) => "topic.properties",
        (Kind::Topic, Place::Section(S::Description)) => "topic.description",
        (Kind::Topic, Place::Section(S::Questions)) => "topic.questions",
        (Kind::Topic, Place::Section(S::Transcripts)) => "topic.transcripts",
        (Kind::Topic, Place::Section(S::Knowledge)) => "topic.knowledge",
        (Kind::Topic, Place::Section(S::Timeline)) => "topic.timeline",
        (_, Place::State) => "topic.state",
        (Kind::Epic, Place::Properties) => "epic.properties",
        (Kind::Epic, Place::Section(S::Overview)) => "epic.attention",
        (Kind::Epic, Place::Section(S::Description)) => "epic.description",
        (Kind::Epic, Place::Section(S::Questions)) => "epic.questions",
        (Kind::Epic, Place::Section(S::Transcripts)) => "epic.transcripts",
        (Kind::Epic, Place::Section(S::Knowledge)) => "epic.knowledge",
        (Kind::Epic, Place::Section(S::Topics)) => "epic.topics",
        (_, Place::Properties) => "project.properties",
        (_, Place::Section(S::Overview)) => "project.overview",
        (_, Place::Section(S::Description)) => "project.description",
        (_, Place::Section(S::Questions)) => "project.questions",
        (_, Place::Section(S::Knowledge)) => "project.knowledge",
        (_, Place::Section(_)) => "project.topics",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The regions of each group by the last part of their key.
    fn names(kind: Kind, three: bool) -> Vec<Vec<&'static str>> {
        groups(kind, three)
            .iter()
            .map(|g| {
                g.iter()
                    .map(|(p, _)| region_key(kind, *p).split_once('.').unwrap().1)
                    .collect()
            })
            .collect()
    }

    #[test]
    fn the_record_pages_take_the_arrangement_of_the_table() {
        assert_eq!(
            names(Kind::Topic, false),
            [
                vec!["state", "description", "timeline"],
                vec!["properties", "questions", "transcripts", "knowledge"],
            ]
        );
        assert_eq!(
            names(Kind::Topic, true),
            [
                vec!["state", "description", "questions"],
                vec!["timeline"],
                vec!["properties", "transcripts", "knowledge"],
            ]
        );
        assert_eq!(
            names(Kind::Epic, false),
            [
                vec![
                    "properties",
                    "attention",
                    "description",
                    "transcripts",
                    "knowledge"
                ],
                vec!["questions", "topics"],
            ]
        );
        assert_eq!(
            names(Kind::Epic, true),
            [
                vec!["properties", "attention", "description"],
                vec!["questions"],
                vec!["transcripts", "knowledge"],
                vec!["topics"],
            ]
        );
        assert_eq!(
            names(Kind::Project, false),
            [
                vec!["properties", "overview", "description", "knowledge"],
                vec!["questions", "topics"],
            ]
        );
    }

    #[test]
    fn every_arrangement_draws_every_section_once() {
        for kind in [Kind::Topic, Kind::Epic, Kind::Project] {
            let mut stacked = reading_order(kind, 0);
            // Needs attention folds per epic, outside `sections`.
            if kind == Kind::Epic {
                stacked.push(Place::Section(Section::Overview));
            }
            for columns in [2, 3] {
                let fitted = reading_order(kind, columns);
                assert_eq!(fitted.len(), stacked.len(), "{kind:?} {columns}");
                assert!(stacked.iter().all(|p| fitted.contains(p)), "{kind:?}");
            }
        }
    }

    #[test]
    fn a_group_has_at_most_one_flexible_region() {
        for kind in [Kind::Topic, Kind::Epic, Kind::Project] {
            for three in [false, true] {
                for group in groups(kind, three) {
                    assert!(group.iter().filter(|(_, s)| s.flex).count() <= 1);
                }
            }
        }
    }
}
