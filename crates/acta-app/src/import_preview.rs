//! The import preview's "Into" row and its "Show what changes" list
//! (components-app.md 5, Import): what they say and how they are drawn.
//! The dialog (`dialogs.rs`) holds their state; the store computes both
//! (`acta_core::store::{ImportPlaces, ImportChanges}`).

use acta_core::store::{Gains, ImportChange, ImportChanges, ImportInto, ImportPlaces};
use gpui::prelude::FluentBuilder as _;
use gpui::{
    AnyElement, Div, InteractiveElement, IntoElement, ParentElement, StatefulInteractiveElement,
    Styled, div,
};

use crate::i18n::{Arg, Key, Locale, text, tr};
use crate::icons::{Icon, icon};
use crate::theme::Tokens;
use crate::type_scale;
use crate::ui;
use crate::zoom::px;

/// The tallest the list gets; more rows scroll in it.
pub const LIST_MAX: f32 = 240.;
/// From this many rows the list is surely taller than [`LIST_MAX`], and
/// only the rows in sight are laid out.
pub const VIRTUAL_FROM: usize = 9;

/// The "Into" menu: the file's own project first, then the others.
pub fn into_items(locale: Locale, places: &ImportPlaces) -> Vec<String> {
    let own = if places.own_here.is_some() {
        Key::ImportIntoOwnHere
    } else {
        Key::ImportIntoOwn
    };
    let own = tr(locale, own, &[("project", Arg::Text(&places.own_title))]);
    std::iter::once(own)
        .chain(places.others.iter().map(|(_, title)| title.clone()))
        .collect()
}

/// What item `at` of [`into_items`] chooses.
pub fn into_at(places: &ImportPlaces, at: usize) -> ImportInto {
    match at.checked_sub(1).and_then(|i| places.others.get(i)) {
        Some((id, _)) => ImportInto::Project(*id),
        None => ImportInto::OwnProject,
    }
}

/// The item of [`into_items`] that `into` is.
pub fn into_index(places: &ImportPlaces, into: ImportInto) -> usize {
    match into {
        ImportInto::OwnProject => 0,
        ImportInto::Project(p) => places
            .others
            .iter()
            .position(|(id, _)| *id == p)
            .map_or(0, |i| i + 1),
    }
}

fn gains(locale: Locale, g: &Gains) -> Vec<String> {
    [
        (Key::ImportChangeEntries, g.entries),
        (Key::ImportChangeQuestions, g.questions),
        (Key::ImportChangeNotes, g.notes),
        (Key::ImportChangeKnowledge, g.knowledge),
        (Key::ImportChangeFiles, g.files),
        (Key::ImportChangeTranscripts, g.transcripts),
        (Key::ImportChangeContacts, g.contacts),
        (Key::ImportChangeEntriesChanged, g.entries_changed),
        (Key::ImportChangeQuestionsChanged, g.questions_changed),
        (Key::ImportChangeKnowledgeChanged, g.knowledge_changed),
    ]
    .into_iter()
    .filter(|(_, n)| *n > 0)
    .map(|(key, n)| tr(locale, key, &[("n", Arg::Count(n))]))
    .collect()
}

/// "renamed from Kitchen, now Blocked, 3 new entries".
pub fn facts(locale: Locale, c: &ImportChange) -> String {
    let mut out = Vec::new();
    if c.new {
        out.push(text(locale, Key::ImportChangeNew));
    }
    if let Some(old) = &c.renamed_from {
        out.push(tr(
            locale,
            Key::ImportChangeRenamed,
            &[("old", Arg::Text(old))],
        ));
    }
    if let Some(status) = c.status.filter(|_| c.status_changed) {
        let word = text(locale, ui::status_key(status));
        out.push(tr(
            locale,
            Key::ImportChangeStatus,
            &[("status", Arg::Text(&word))],
        ));
    }
    for (is, key) in [
        (c.state, Key::ImportChangeState),
        (c.description, Key::ImportChangeDescription),
        (c.due, Key::ImportChangeDue),
        (c.report, Key::ImportChangeReport),
    ] {
        if is {
            out.push(text(locale, key));
        }
    }
    out.extend(gains(locale, &c.gains));
    out.join(", ")
}

/// "Elsewhere in the project: 1 new contact", when there is any.
pub fn elsewhere(locale: Locale, changes: &ImportChanges) -> Option<String> {
    let facts = gains(locale, &changes.elsewhere);
    (!facts.is_empty()).then(|| {
        tr(
            locale,
            Key::ImportChangeElsewhere,
            &[("changes", Arg::Text(&facts.join(", ")))],
        )
    })
}

/// Rows of the list, the "Elsewhere" one included.
pub fn row_count(changes: &ImportChanges) -> usize {
    changes.rows.len() + usize::from(changes.elsewhere != Gains::default())
}

/// Row `at`: the glyph, the id and title, then what changes, under the
/// title when it does not fit beside it. A line of facts more is 16 more.
pub fn row(locale: Locale, changes: &ImportChanges, at: usize, t: &Tokens) -> AnyElement {
    let line = || -> Div {
        div()
            .w_full()
            .flex()
            .flex_row()
            .items_start()
            .flex_shrink_0()
            .gap(px(8.))
            .min_h(px(28.))
            .px(px(8.))
            .py(px(4.))
    };
    let small = |s: String| {
        type_scale::SMALL
            .el()
            .max_w_full()
            .py(px(2.))
            .text_color(t.text_secondary)
            .child(s)
    };
    let Some(c) = changes.rows.get(at) else {
        return line()
            .children(elsewhere(locale, changes).map(|s| small(s).flex_1().min_w_0()))
            .into_any_element();
    };
    let glyph = match c.status {
        Some(status) => icon(
            ui::status_icon(status),
            14.,
            crate::shell::tree_status_color(status, t),
        ),
        None => icon(Icon::Layers, 14., t.text_secondary),
    };
    line()
        .child(
            div()
                .flex_shrink_0()
                .h(px(20.))
                .flex()
                .items_center()
                .child(glyph),
        )
        .child(
            type_scale::CODE_SMALL
                .el()
                .flex_shrink_0()
                .py(px(2.))
                .font_features(type_scale::tabular())
                .text_color(t.text_tertiary)
                .child(c.record.to_string()),
        )
        .child(
            div()
                .flex_1()
                .min_w_0()
                .flex()
                .flex_row()
                .flex_wrap()
                .gap_x(px(8.))
                .child(
                    type_scale::UI
                        .el()
                        .id(("import-change", at))
                        .max_w(px(280.))
                        .truncate()
                        .text_color(t.text_primary)
                        .child(c.title.clone())
                        .tooltip(ui::tip(c.title.clone())),
                )
                .child(small(facts(locale, c))),
        )
        .into_any_element()
}

/// The menu under the "Into" button: `choose` is told the item's index.
pub fn into_menu(
    items: Vec<String>,
    selected: usize,
    highlighted: usize,
    scroll: &gpui::ScrollHandle,
    choose: impl Fn(usize, &mut gpui::App) + Clone + 'static,
    t: &Tokens,
) -> gpui::Stateful<Div> {
    let alone = items.len() < 2;
    let rows = items.into_iter().enumerate().flat_map(|(i, label)| {
        let choose = choose.clone();
        let item = crate::menu::item(
            ("import-into-item", i),
            None,
            label,
            (i == selected).then(|| crate::menu::check(t)),
            i == highlighted,
            t,
        )
        .flex_shrink_0()
        .on_click(move |_, _, cx| choose(i, cx))
        .into_any_element();
        let line = (i == 0 && !alone)
            .then(|| crate::menu::separator(t).flex_shrink_0().into_any_element());
        std::iter::once(item).chain(line)
    });
    crate::menu::panel("import-into-menu", t)
        .max_h(px(280.))
        .overflow_y_scroll()
        .track_scroll(scroll)
        .when(!alone, |d| d.min_w(px(240.)))
        .children(rows)
}

/// The child of [`into_menu`] that shows item `at`: the separator counts.
pub fn into_child(at: usize) -> usize {
    if at == 0 { 0 } else { at + 1 }
}

#[cfg(test)]
mod tests {
    use super::*;
    use acta_core::model::{EpicId, ProjectId, Record, Status, TopicId};

    fn change(record: Record) -> ImportChange {
        ImportChange {
            record,
            title: "Tiles".into(),
            status: None,
            new: false,
            renamed_from: None,
            status_changed: false,
            state: false,
            description: false,
            due: false,
            report: false,
            gains: Gains::default(),
        }
    }

    #[test]
    fn a_row_says_what_changes_in_the_spec_s_order() {
        let mut c = change(Record::Topic(TopicId(4)));
        c.status = Some(Status::Blocked);
        c.gains.entries = 3;
        c.gains.entries_changed = 1;
        c.gains.files = 1;
        c.state = true;
        assert_eq!(
            facts(Locale::En, &c),
            "current state updated, 3 new entries, 1 new file, 1 entry changed"
        );
        c.renamed_from = Some("Floor".into());
        c.status_changed = true;
        c.report = true;
        assert_eq!(
            facts(Locale::En, &c),
            "renamed from Floor, now Blocked, current state updated, Report to changed, \
             3 new entries, 1 new file, 1 entry changed"
        );
        let mut c = change(Record::Epic(EpicId(1)));
        c.new = true;
        c.gains.notes = 2;
        assert_eq!(facts(Locale::En, &c), "new, 2 new notes");
        assert_eq!(facts(Locale::Fr, &c), "nouveau, 2 nouvelles notes");
    }

    #[test]
    fn what_is_outside_topics_and_epics_closes_the_list_in_one_row() {
        let mut changes = ImportChanges {
            rows: vec![change(Record::Topic(TopicId(4)))],
            ..Default::default()
        };
        assert_eq!(elsewhere(Locale::En, &changes), None);
        assert_eq!(row_count(&changes), 1);
        changes.elsewhere.contacts = 1;
        changes.elsewhere.knowledge_changed = 2;
        assert_eq!(
            elsewhere(Locale::En, &changes).as_deref(),
            Some("Elsewhere in the project: 1 new contact, 2 documents or memories changed")
        );
        assert_eq!(row_count(&changes), 2);
    }

    #[test]
    fn the_into_menu_starts_with_the_file_s_project() {
        let mut places = ImportPlaces {
            own_title: "Kitchen renovation".into(),
            own_here: None,
            others: vec![(ProjectId(3), "Building site".into())],
            default: ImportInto::OwnProject,
        };
        assert_eq!(
            into_items(Locale::En, &places),
            ["Its own project, Kitchen renovation", "Building site"]
        );
        places.own_here = Some(ProjectId(1));
        assert_eq!(
            into_items(Locale::En, &places)[0],
            "Kitchen renovation, already here"
        );
        for at in 0..2 {
            assert_eq!(into_index(&places, into_at(&places, at)), at);
        }
        assert_eq!(into_at(&places, 1), ImportInto::Project(ProjectId(3)));
        assert_eq!(into_child(1), 2);
    }
}
